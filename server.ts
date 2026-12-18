import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { Chess } from 'chess.js';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase config safely from firebase-applet-config.json
const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(configPath)
  ? JSON.parse(fs.readFileSync(configPath, 'utf-8'))
  : { projectId: '', firestoreDatabaseId: '' };

const BOOTSTRAP_ADMIN_EMAIL = 'itunuawo18@gmail.com';

const adminApp = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig.projectId ? { projectId: firebaseConfig.projectId } : undefined);

const adminAuth = getAuth(adminApp);
const adminDb: Firestore =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(adminApp);

// --- Helper: Detect Firestore IAM / Permission Errors ---
function isIamPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: unknown; message?: unknown; details?: unknown };
  const msg = `${anyErr.message || ''} ${anyErr.details || ''}`.toLowerCase();
  return (
    anyErr.code === 7 ||
    anyErr.code === 'permission-denied' ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('datastore.user') ||
    msg.includes('iam')
  );
}

function sendServerError(res: Response, err: unknown, fallbackMessage: string) {
  if (isIamPermissionError(err)) {
    return res.status(503).json({
      error:
        'Server-side Firestore operations require Cloud IAM role roles/datastore.user on your Firebase project for the runtime service account.',
      code: 'FIRESTORE_IAM_REQUIRED',
      requiredRole: 'roles/datastore.user',
      projectId: firebaseConfig.projectId,
    });
  }
  const message = err instanceof Error ? err.message : fallbackMessage;
  return res.status(500).json({ error: message || fallbackMessage });
}

// --- Express Auth Middleware ---
interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
    }
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) {
      return res.status(403).json({ error: 'Please verify your email address before performing this action.' });
    }
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

async function checkIsAdmin(decoded: DecodedIdToken): Promise<boolean> {
  if (decoded.email && decoded.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && decoded.email_verified) {
    return true;
  }
  try {
    const snap = await adminDb.collection('admins').doc(decoded.uid).get();
    return snap.exists;
  } catch {
    return false;
  }
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const allowed = await checkIsAdmin(req.user);
  if (!allowed) {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  return next();
}

// --- Default Awards Catalog ---
const DEFAULT_AWARDS = [
  {
    id: 'first_victory',
    code: 'FIRST_VICTORY',
    title: 'First Victory',
    description: 'Win your first official rated match on Chess Kingdom.',
    criteriaType: 'wins',
    threshold: 1,
    rewardPoints: 50,
  },
  {
    id: 'blitz_champion',
    code: 'BLITZ_CHAMPION',
    title: 'Blitz Champion',
    description: 'Win 10 official Blitz matches.',
    criteriaType: 'blitz_wins',
    threshold: 10,
    rewardPoints: 150,
  },
  {
    id: 'winning_streak',
    code: 'WINNING_STREAK',
    title: 'Winning Streak',
    description: 'Achieve a streak of 3 consecutive match victories.',
    criteriaType: 'win_streak',
    threshold: 3,
    rewardPoints: 100,
  },
  {
    id: 'consistent_player',
    code: 'CONSISTENT_PLAYER',
    title: 'Consistent Player',
    description: 'Complete 20 official rated matches.',
    criteriaType: 'games_played',
    threshold: 20,
    rewardPoints: 120,
  },
  {
    id: 'tournament_winner',
    code: 'TOURNAMENT_WINNER',
    title: 'Tournament Winner',
    description: 'Finish first in an official Chess Kingdom tournament.',
    criteriaType: 'tournament_wins',
    threshold: 1,
    rewardPoints: 250,
  },
  {
    id: 'club_champion',
    code: 'CLUB_CHAMPION',
    title: 'Club Champion',
    description: 'Win 5 club-affiliated matches for your chess club.',
    criteriaType: 'club_champion',
    threshold: 5,
    rewardPoints: 150,
  },
];

// --- Elo Rating Helper ---
function computeEloDelta(ratingA: number, ratingB: number, scoreA: number, k = 32): number {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  return Math.round(k * (scoreA - expectedA));
}

// --- Authoritative Game State (Live In-Memory Room + Firestore Sync) ---
interface LiveGameRoom {
  id: string;
  chess: Chess;
  whiteId: string;
  whiteUsername: string;
  whiteRating: number;
  blackId: string;
  blackUsername: string;
  blackRating: number;
  timeControl: 'blitz' | 'rapid' | 'classical';
  initialSeconds: number;
  incrementSeconds: number;
  whiteTimeMs: number;
  blackTimeMs: number;
  lastTickAt: number;
  moves: string[];
  status: 'waiting' | 'active' | 'completed' | 'aborted';
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  winnerId: string;
  termination: string;
  drawOfferBy: string;
  rewardsProcessed: boolean;
  tournamentId?: string;
  clubId?: string;
  createdAt: string;
  updatedAt: string;
  sockets: Set<WebSocket>;
}

interface OnlinePlayerSession {
  uid: string;
  username: string;
  rating: number;
  status: 'idle' | 'searching' | 'in_game';
  activeGameId?: string;
  sockets: Set<WebSocket>;
  connectedAt: string;
}

interface QueueEntry {
  uid: string;
  username: string;
  rating: number;
  timeControl: 'blitz' | 'rapid' | 'classical';
  initialSeconds: number;
  incrementSeconds: number;
  joinedAt: number;
}

const liveGames = new Map<string, LiveGameRoom>();
const onlinePlayers = new Map<string, OnlinePlayerSession>();
const socketToUid = new Map<WebSocket, string>();
const matchmakingQueue: QueueEntry[] = [];

function serializeLiveGame(room: LiveGameRoom) {
  return {
    id: room.id,
    whiteId: room.whiteId,
    whiteUsername: room.whiteUsername,
    whiteRating: room.whiteRating,
    blackId: room.blackId,
    blackUsername: room.blackUsername,
    blackRating: room.blackRating,
    timeControl: room.timeControl,
    initialSeconds: room.initialSeconds,
    incrementSeconds: room.incrementSeconds,
    fen: room.chess.fen(),
    pgn: room.chess.pgn(),
    moves: room.moves,
    turn: room.chess.turn(),
    status: room.status,
    result: room.result,
    winnerId: room.winnerId,
    termination: room.termination,
    whiteTimeMs: Math.max(0, Math.round(room.whiteTimeMs)),
    blackTimeMs: Math.max(0, Math.round(room.blackTimeMs)),
    drawOfferBy: room.drawOfferBy,
    rewardsProcessed: room.rewardsProcessed,
    tournamentId: room.tournamentId || '',
    clubId: room.clubId || '',
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function broadcastToRoom(room: LiveGameRoom, payload: unknown) {
  const raw = JSON.stringify(payload);
  for (const sock of room.sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(raw);
    }
  }
}

function broadcastOnlinePlayers() {
  const list = Array.from(onlinePlayers.values()).map((p) => ({
    uid: p.uid,
    username: p.username,
    rating: p.rating,
    status: p.status,
    activeGameId: p.activeGameId || null,
    connectedAt: p.connectedAt,
  }));
  const raw = JSON.stringify({ type: 'online_players', players: list });
  for (const session of onlinePlayers.values()) {
    for (const sock of session.sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(raw);
      }
    }
  }
}

function sendToUser(uid: string, payload: unknown) {
  const session = onlinePlayers.get(uid);
  if (!session) return;
  const raw = JSON.stringify(payload);
  for (const sock of session.sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(raw);
    }
  }
}

// --- Authoritative Firestore Persistence + Reward Granting ---
async function persistCompletedGameAndRewards(gameSnapshot: ReturnType<typeof serializeLiveGame>): Promise<{ ok: boolean; iamError?: boolean; error?: string }> {
  try {
    await adminDb.runTransaction(async (tx) => {
      const gameRef = adminDb.collection('games').doc(gameSnapshot.id);
      const gameDoc = await tx.get(gameRef);

      if (gameDoc.exists && gameDoc.data()?.rewardsProcessed === true) {
        return; // Strictly idempotent: never grant rewards twice
      }

      const whiteRef = adminDb.collection('players').doc(gameSnapshot.whiteId);
      const blackRef = gameSnapshot.blackId ? adminDb.collection('players').doc(gameSnapshot.blackId) : null;

      const whiteSnap = await tx.get(whiteRef);
      const blackSnap = blackRef ? await tx.get(blackRef) : null;

      const now = new Date().toISOString();

      // Save completed game record
      tx.set(
        gameRef,
        {
          ...gameSnapshot,
          rewardsProcessed: true,
          updatedAt: now,
        },
        { merge: true }
      );

      if (!whiteSnap.exists || !blackSnap || !blackSnap.exists) {
        return;
      }

      const wData = whiteSnap.data()!;
      const bData = blackSnap.data()!;

      const ratingField =
        gameSnapshot.timeControl === 'blitz'
          ? 'blitzRating'
          : gameSnapshot.timeControl === 'rapid'
            ? 'rapidRating'
            : 'classicalRating';

      const wScore = gameSnapshot.result === '1-0' ? 1 : gameSnapshot.result === '1/2-1/2' ? 0.5 : 0;
      const bScore = 1 - wScore;

      const wOverallDelta = computeEloDelta(wData.rating || 1200, bData.rating || 1200, wScore);
      const bOverallDelta = computeEloDelta(bData.rating || 1200, wData.rating || 1200, bScore);

      const wModeRating = wData[ratingField] || 1200;
      const bModeRating = bData[ratingField] || 1200;
      const wModeDelta = computeEloDelta(wModeRating, bModeRating, wScore);
      const bModeDelta = computeEloDelta(bModeRating, wModeRating, bScore);

      const wWinStreak = wScore === 1 ? (wData.winStreak || 0) + 1 : 0;
      const bWinStreak = bScore === 1 ? (bData.winStreak || 0) + 1 : 0;

      const wReward = wScore === 1 ? 25 : wScore === 0.5 ? 10 : 0;
      const bReward = bScore === 1 ? 25 : bScore === 0.5 ? 10 : 0;

      const wNextWins = (wData.wins || 0) + (wScore === 1 ? 1 : 0);
      const bNextWins = (bData.wins || 0) + (bScore === 1 ? 1 : 0);
      const wNextGames = (wData.gamesPlayed || 0) + 1;
      const bNextGames = (bData.gamesPlayed || 0) + 1;

      tx.update(whiteRef, {
        rating: Math.max(100, (wData.rating || 1200) + wOverallDelta),
        [ratingField]: Math.max(100, wModeRating + wModeDelta),
        gamesPlayed: wNextGames,
        wins: wNextWins,
        losses: (wData.losses || 0) + (wScore === 0 ? 1 : 0),
        draws: (wData.draws || 0) + (wScore === 0.5 ? 1 : 0),
        winStreak: wWinStreak,
        bestWinStreak: Math.max(wData.bestWinStreak || 0, wWinStreak),
        rewardBalance: (wData.rewardBalance || 0) + wReward,
        updatedAt: now,
      });

      tx.update(blackRef!, {
        rating: Math.max(100, (bData.rating || 1200) + bOverallDelta),
        [ratingField]: Math.max(100, bModeRating + bModeDelta),
        gamesPlayed: bNextGames,
        wins: bNextWins,
        losses: (bData.losses || 0) + (bScore === 0 ? 1 : 0),
        draws: (bData.draws || 0) + (bScore === 0.5 ? 1 : 0),
        winStreak: bWinStreak,
        bestWinStreak: Math.max(bData.bestWinStreak || 0, bWinStreak),
        rewardBalance: (bData.rewardBalance || 0) + bReward,
        updatedAt: now,
      });

      // Immutable reward transactions
      if (wReward > 0) {
        const txId = `game_${gameSnapshot.id}_${gameSnapshot.whiteId}`;
        tx.set(adminDb.collection('reward_transactions').doc(txId), {
          id: txId,
          uid: gameSnapshot.whiteId,
          gameId: gameSnapshot.id,
          amount: wReward,
          reason:
            wScore === 1
              ? `Victory vs ${gameSnapshot.blackUsername} (${gameSnapshot.timeControl})`
              : `Draw vs ${gameSnapshot.blackUsername} (${gameSnapshot.timeControl})`,
          type: wScore === 1 ? 'match_win' : 'match_draw',
          createdAt: now,
        });
      }

      if (bReward > 0) {
        const txId = `game_${gameSnapshot.id}_${gameSnapshot.blackId}`;
        tx.set(adminDb.collection('reward_transactions').doc(txId), {
          id: txId,
          uid: gameSnapshot.blackId,
          gameId: gameSnapshot.id,
          amount: bReward,
          reason:
            bScore === 1
              ? `Victory vs ${gameSnapshot.whiteUsername} (${gameSnapshot.timeControl})`
              : `Draw vs ${gameSnapshot.whiteUsername} (${gameSnapshot.timeControl})`,
          type: bScore === 1 ? 'match_win' : 'match_draw',
          createdAt: now,
        });
      }

      // Check and grant real earned awards
      const checkAwardsForPlayer = async (
        uid: string,
        nextWins: number,
        nextStreak: number,
        nextGames: number,
        wonMatch: boolean
      ) => {
        const candidates: Array<{ id: string; code: string; title: string; description: string; bonus: number }> = [];
        if (nextWins >= 1) {
          candidates.push({
            id: 'first_victory',
            code: 'FIRST_VICTORY',
            title: 'First Victory',
            description: 'Won your first official rated match on Chess Kingdom.',
            bonus: 50,
          });
        }
        if (nextStreak >= 3) {
          candidates.push({
            id: 'winning_streak',
            code: 'WINNING_STREAK',
            title: 'Winning Streak',
            description: 'Achieved 3 consecutive official match victories.',
            bonus: 100,
          });
        }
        if (nextGames >= 20) {
          candidates.push({
            id: 'consistent_player',
            code: 'CONSISTENT_PLAYER',
            title: 'Consistent Player',
            description: 'Completed 20 official rated matches.',
            bonus: 120,
          });
        }
        if (wonMatch && gameSnapshot.timeControl === 'blitz' && nextWins >= 10) {
          candidates.push({
            id: 'blitz_champion',
            code: 'BLITZ_CHAMPION',
            title: 'Blitz Champion',
            description: 'Reached 10 victories with Blitz mastery.',
            bonus: 150,
          });
        }

        for (const cand of candidates) {
          const paId = `${uid}_${cand.id}`;
          const paRef = adminDb.collection('player_awards').doc(paId);
          const paSnap = await tx.get(paRef);
          if (!paSnap.exists) {
            tx.set(paRef, {
              id: paId,
              uid,
              awardId: cand.id,
              code: cand.code,
              title: cand.title,
              description: cand.description,
              awardedAt: now,
            });
            const bonusTxId = `award_${paId}`;
            tx.set(adminDb.collection('reward_transactions').doc(bonusTxId), {
              id: bonusTxId,
              uid,
              awardId: cand.id,
              amount: cand.bonus,
              reason: `Award unlocked: ${cand.title}`,
              type: 'award_bonus',
              createdAt: now,
            });
            tx.update(adminDb.collection('players').doc(uid), {
              rewardBalance:
                (uid === gameSnapshot.whiteId ? (wData.rewardBalance || 0) + wReward : (bData.rewardBalance || 0) + bReward) +
                cand.bonus,
            });
            const notifId = `notif_award_${paId}`;
            tx.set(adminDb.collection('notifications').doc(notifId), {
              id: notifId,
              uid,
              type: 'award',
              title: `Award Earned: ${cand.title}`,
              message: `${cand.description} (+${cand.bonus} Blitz Points)`,
              linkTab: 'awards',
              referenceId: cand.id,
              read: false,
              createdAt: now,
            });
          }
        }
      };

      await checkAwardsForPlayer(gameSnapshot.whiteId, wNextWins, wWinStreak, wNextGames, wScore === 1);
      await checkAwardsForPlayer(gameSnapshot.blackId, bNextWins, bWinStreak, bNextGames, bScore === 1);
    });

    // Outside transaction: update active league_members if players belong to active leagues
    const updateLeagueStandingsFor = async (uid: string, score: number) => {
      const lmSnap = await adminDb.collection('league_members').where('uid', '==', uid).limit(10).get();
      if (lmSnap.empty) return;
      const now = new Date().toISOString();
      const matchPts = score === 1 ? 3 : score === 0.5 ? 1 : 0;
      for (const docSnap of lmSnap.docs) {
        const leagueSnap = await adminDb.collection('leagues').doc(docSnap.data().leagueId).get();
        if (leagueSnap.exists && leagueSnap.data()?.status === 'active') {
          const d = docSnap.data();
          await docSnap.ref.update({
            matchPoints: (d.matchPoints || 0) + matchPts,
            wins: (d.wins || 0) + (score === 1 ? 1 : 0),
            draws: (d.draws || 0) + (score === 0.5 ? 1 : 0),
            losses: (d.losses || 0) + (score === 0 ? 1 : 0),
            gamesPlayed: (d.gamesPlayed || 0) + 1,
            updatedAt: now,
          });
          if (matchPts > 0) {
            const pRef = adminDb.collection('players').doc(uid);
            const pSnap = await pRef.get();
            if (pSnap.exists) {
              await pRef.update({
                leaguePoints: (pSnap.data()?.leaguePoints || 0) + matchPts,
                updatedAt: now,
              });
            }
          }
        }
      }
    };

    const wScore = gameSnapshot.result === '1-0' ? 1 : gameSnapshot.result === '1/2-1/2' ? 0.5 : 0;
    if (gameSnapshot.whiteId) await updateLeagueStandingsFor(gameSnapshot.whiteId, wScore);
    if (gameSnapshot.blackId) await updateLeagueStandingsFor(gameSnapshot.blackId, 1 - wScore);

    // Update club points if club match
    if (gameSnapshot.clubId) {
      const clubRef = adminDb.collection('clubs').doc(gameSnapshot.clubId);
      const clubSnap = await clubRef.get();
      if (clubSnap.exists) {
        await clubRef.update({
          clubPoints: (clubSnap.data()?.clubPoints || 0) + 10,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    // Update tournament standings if tournament match
    if (gameSnapshot.tournamentId && gameSnapshot.blackId) {
      const tId = gameSnapshot.tournamentId;
      const wTpRef = adminDb.collection('tournament_players').doc(`${tId}_${gameSnapshot.whiteId}`);
      const bTpRef = adminDb.collection('tournament_players').doc(`${tId}_${gameSnapshot.blackId}`);
      const [wTp, bTp] = await Promise.all([wTpRef.get(), bTpRef.get()]);
      if (wTp.exists) {
        const wd = wTp.data()!;
        await wTpRef.update({
          points: (wd.points || 0) + wScore,
          wins: (wd.wins || 0) + (wScore === 1 ? 1 : 0),
          draws: (wd.draws || 0) + (wScore === 0.5 ? 1 : 0),
          losses: (wd.losses || 0) + (wScore === 0 ? 1 : 0),
        });
      }
      if (bTp.exists) {
        const bd = bTp.data()!;
        const bs = 1 - wScore;
        await bTpRef.update({
          points: (bd.points || 0) + bs,
          wins: (bd.wins || 0) + (bs === 1 ? 1 : 0),
          draws: (bd.draws || 0) + (bs === 0.5 ? 1 : 0),
          losses: (bd.losses || 0) + (bs === 0 ? 1 : 0),
        });
      }
    }

    return { ok: true };
  } catch (err) {
    if (isIamPermissionError(err)) {
      return {
        ok: false,
        iamError: true,
        error:
          'Server-side Firestore operations require Cloud IAM role roles/datastore.user on your Firebase project for the runtime service account.',
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to persist match results.',
    };
  }
}

async function finishLiveGame(
  room: LiveGameRoom,
  result: '1-0' | '0-1' | '1/2-1/2',
  winnerId: string,
  termination: string
) {
  if (room.status === 'completed' || room.status === 'aborted') return;
  room.status = 'completed';
  room.result = result;
  room.winnerId = winnerId;
  room.termination = termination;
  room.drawOfferBy = '';
  room.updatedAt = new Date().toISOString();

  // Reset online status back to idle
  for (const uid of [room.whiteId, room.blackId]) {
    const sess = onlinePlayers.get(uid);
    if (sess && sess.activeGameId === room.id) {
      sess.status = 'idle';
      sess.activeGameId = undefined;
    }
  }
  broadcastOnlinePlayers();

  const snapshot = serializeLiveGame(room);
  broadcastToRoom(room, { type: 'game_state', game: snapshot });

  const persistence = await persistCompletedGameAndRewards(snapshot);
  if (persistence.ok) {
    room.rewardsProcessed = true;
    broadcastToRoom(room, { type: 'game_persisted', gameId: room.id, rewardsProcessed: true });
  } else {
    broadcastToRoom(room, {
      type: 'game_persistence_error',
      gameId: room.id,
      iamError: Boolean(persistence.iamError),
      error: persistence.error,
    });
  }
}

// --- Express App & HTTP/WebSocket Server ---
async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      projectId: firebaseConfig.projectId || null,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || null,
      runtime: process.env.K_SERVICE ? 'cloud-run' : 'node',
    });
  });

  // Real online players currently connected via WebSocket
  app.get('/api/online-players', (_req, res) => {
    const players = Array.from(onlinePlayers.values()).map((p) => ({
      uid: p.uid,
      username: p.username,
      rating: p.rating,
      status: p.status,
      activeGameId: p.activeGameId || null,
      connectedAt: p.connectedAt,
    }));
    res.json({ players });
  });

  // Server-authoritative game completion fallback (e.g. if completed via REST or re-sync)
  app.post('/api/games/:gameId/complete', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { gameId } = req.params;
      const room = liveGames.get(gameId);
      if (!room) {
        return res.status(404).json({ error: 'Active live game room not found on server.' });
      }
      if (room.whiteId !== req.user!.uid && room.blackId !== req.user!.uid) {
        return res.status(403).json({ error: 'Only game participants can finalize this game.' });
      }
      if (room.status !== 'completed') {
        return res.status(400).json({ error: 'Game is not yet completed.' });
      }
      const outcome = await persistCompletedGameAndRewards(serializeLiveGame(room));
      if (!outcome.ok) {
        if (outcome.iamError) {
          return res.status(503).json({
            error: outcome.error,
            code: 'FIRESTORE_IAM_REQUIRED',
            requiredRole: 'roles/datastore.user',
            projectId: firebaseConfig.projectId,
          });
        }
        return res.status(500).json({ error: outcome.error });
      }
      return res.json({ ok: true, rewardsProcessed: true });
    } catch (err) {
      return sendServerError(res, err, 'Failed to finalize match.');
    }
  });

  // Tournament Round Generation (Creator or Admin)
  app.post('/api/tournaments/:tournamentId/generate-round', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { tournamentId } = req.params;
      const tRef = adminDb.collection('tournaments').doc(tournamentId);
      const tSnap = await tRef.get();
      if (!tSnap.exists) {
        return res.status(404).json({ error: 'Tournament not found.' });
      }
      const tData = tSnap.data()!;
      const isAdminUser = await checkIsAdmin(req.user!);
      if (tData.createdBy !== req.user!.uid && !isAdminUser) {
        return res.status(403).json({ error: 'Only the tournament organizer or an admin can generate rounds.' });
      }

      const playersSnap = await adminDb
        .collection('tournament_players')
        .where('tournamentId', '==', tournamentId)
        .get();

      const participants = playersSnap.docs
        .map((d) => d.data())
        .sort((a, b) => (b.points || 0) - (a.points || 0) || (b.rating || 1200) - (a.rating || 1200));

      if (participants.length < 2) {
        return res.status(400).json({ error: 'At least 2 registered players are required to generate pairings.' });
      }

      const existingPairingsSnap = await tRef.collection('pairings').get();
      const maxRound = existingPairingsSnap.docs.reduce((max, d) => Math.max(max, d.data().round || 0), 0);
      const nextRound = maxRound + 1;
      const now = new Date().toISOString();

      const createdPairings: Array<Record<string, unknown>> = [];
      for (let i = 0; i + 1 < participants.length; i += 2) {
        const white = participants[i];
        const black = participants[i + 1];
        const gameId = `t_${tournamentId}_r${nextRound}_${i}`;
        const pairingId = `r${nextRound}_m${i}`;

        const chess = new Chess();
        const gameDoc = {
          id: gameId,
          whiteId: white.uid,
          whiteUsername: white.username,
          whiteRating: white.rating || 1200,
          blackId: black.uid,
          blackUsername: black.username,
          blackRating: black.rating || 1200,
          timeControl: tData.timeControl,
          initialSeconds: tData.initialSeconds,
          incrementSeconds: tData.incrementSeconds,
          fen: chess.fen(),
          pgn: '',
          moves: [],
          turn: 'w',
          status: 'active',
          result: '*',
          winnerId: '',
          termination: '',
          whiteTimeMs: tData.initialSeconds * 1000,
          blackTimeMs: tData.initialSeconds * 1000,
          drawOfferBy: '',
          rewardsProcessed: false,
          tournamentId,
          createdAt: now,
          updatedAt: now,
        };

        await adminDb.collection('games').doc(gameId).set(gameDoc);

        const pairingDoc = {
          id: pairingId,
          tournamentId,
          round: nextRound,
          whiteId: white.uid,
          whiteUsername: white.username,
          blackId: black.uid,
          blackUsername: black.username,
          gameId,
          result: '*',
          createdAt: now,
        };
        await tRef.collection('pairings').doc(pairingId).set(pairingDoc);
        createdPairings.push(pairingDoc);

        // Notify both players
        for (const player of [white, black]) {
          const opp = player.uid === white.uid ? black : white;
          const notifId = `notif_t_${pairingId}_${player.uid}`;
          await adminDb.collection('notifications').doc(notifId).set({
            id: notifId,
            uid: player.uid,
            type: 'tournament',
            title: `Round ${nextRound} Pairing Ready`,
            message: `Your match vs ${opp.username} in ${tData.title} is ready to play.`,
            linkTab: 'play',
            referenceId: gameId,
            read: false,
            createdAt: now,
          });
        }
      }

      if (tData.status === 'upcoming') {
        await tRef.update({ status: 'active', updatedAt: now });
      }

      return res.json({ round: nextRound, pairings: createdPairings });
    } catch (err) {
      return sendServerError(res, err, 'Failed to generate tournament pairings.');
    }
  });

  // Complete Tournament & Award Winner
  app.post('/api/tournaments/:tournamentId/complete', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { tournamentId } = req.params;
      const tRef = adminDb.collection('tournaments').doc(tournamentId);
      const tSnap = await tRef.get();
      if (!tSnap.exists) return res.status(404).json({ error: 'Tournament not found.' });
      const tData = tSnap.data()!;
      const isAdminUser = await checkIsAdmin(req.user!);
      if (tData.createdBy !== req.user!.uid && !isAdminUser) {
        return res.status(403).json({ error: 'Only the tournament organizer or an admin can complete this tournament.' });
      }
      if (tData.status === 'completed') {
        return res.status(400).json({ error: 'Tournament is already completed.' });
      }

      const playersSnap = await adminDb
        .collection('tournament_players')
        .where('tournamentId', '==', tournamentId)
        .get();
      const sorted = playersSnap.docs
        .map((d) => d.data())
        .sort((a, b) => (b.points || 0) - (a.points || 0) || (b.wins || 0) - (a.wins || 0) || (b.rating || 0) - (a.rating || 0));

      const winner = sorted[0] || null;
      const now = new Date().toISOString();

      await tRef.update({
        status: 'completed',
        winnerId: winner ? winner.uid : '',
        winnerUsername: winner ? winner.username : '',
        updatedAt: now,
      });

      if (winner) {
        const prizeAmount = 100;
        const txId = `tournament_${tournamentId}_${winner.uid}`;
        const txRef = adminDb.collection('reward_transactions').doc(txId);
        const existingTx = await txRef.get();
        if (!existingTx.exists) {
          await txRef.set({
            id: txId,
            uid: winner.uid,
            amount: prizeAmount,
            reason: `1st Place in ${tData.title}`,
            type: 'tournament_prize',
            createdAt: now,
          });
          const pRef = adminDb.collection('players').doc(winner.uid);
          const pSnap = await pRef.get();
          if (pSnap.exists) {
            await pRef.update({
              rewardBalance: (pSnap.data()?.rewardBalance || 0) + prizeAmount,
              updatedAt: now,
            });
          }
          const paId = `${winner.uid}_tournament_winner`;
          const paRef = adminDb.collection('player_awards').doc(paId);
          if (!(await paRef.get()).exists) {
            await paRef.set({
              id: paId,
              uid: winner.uid,
              awardId: 'tournament_winner',
              code: 'TOURNAMENT_WINNER',
              title: 'Tournament Winner',
              description: 'Finished first in an official Chess Kingdom tournament.',
              awardedAt: now,
            });
          }
          const notifId = `notif_t_win_${tournamentId}`;
          await adminDb.collection('notifications').doc(notifId).set({
            id: notifId,
            uid: winner.uid,
            type: 'tournament',
            title: `Tournament Champion: ${tData.title}`,
            message: `Congratulations on winning ${tData.title}! You earned +${prizeAmount} Blitz Points.`,
            linkTab: 'tournaments',
            referenceId: tournamentId,
            read: false,
            createdAt: now,
          });
        }
      }

      return res.json({ ok: true, winner });
    } catch (err) {
      return sendServerError(res, err, 'Failed to complete tournament.');
    }
  });

  // --- Admin Endpoints ---
  app.post('/api/admin/bootstrap', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const now = new Date().toISOString();
      await adminDb.collection('admins').doc(req.user!.uid).set(
        {
          uid: req.user!.uid,
          email: req.user!.email || '',
          grantedAt: now,
        },
        { merge: true }
      );
      await adminDb.collection('users_private').doc(req.user!.uid).set(
        {
          role: 'admin',
          updatedAt: now,
        },
        { merge: true }
      );

      for (const award of DEFAULT_AWARDS) {
        const ref = adminDb.collection('awards').doc(award.id);
        const snap = await ref.get();
        if (!snap.exists) {
          await ref.set({ ...award, createdAt: now });
        }
      }

      return res.json({ ok: true, adminUid: req.user!.uid });
    } catch (err) {
      return sendServerError(res, err, 'Failed to bootstrap admin record.');
    }
  });

  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
    try {
      const [playersSnap, gamesSnap, clubsSnap, tournamentsSnap, leaguesSnap, reportsSnap, privateSnap] =
        await Promise.all([
          adminDb.collection('players').limit(100).get(),
          adminDb.collection('games').limit(100).get(),
          adminDb.collection('clubs').limit(100).get(),
          adminDb.collection('tournaments').limit(100).get(),
          adminDb.collection('leagues').limit(50).get(),
          adminDb.collection('reports').limit(50).get(),
          adminDb.collection('users_private').limit(100).get(),
        ]);

      return res.json({
        stats: {
          totalPlayers: playersSnap.size,
          totalGames: gamesSnap.size,
          totalClubs: clubsSnap.size,
          totalTournaments: tournamentsSnap.size,
          totalLeagues: leaguesSnap.size,
          openReports: reportsSnap.docs.filter((d) => d.data().status === 'open').length,
          onlineNow: onlinePlayers.size,
        },
        players: playersSnap.docs.map((d) => d.data()),
        usersPrivate: privateSnap.docs.map((d) => d.data()),
        reports: reportsSnap.docs.map((d) => d.data()),
      });
    } catch (err) {
      return sendServerError(res, err, 'Failed to load admin overview.');
    }
  });

  app.post('/api/admin/users/:uid/role', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { uid } = req.params;
      const { role } = req.body as { role?: string };
      if (!role || !['player', 'moderator', 'admin'].includes(role)) {
        return res.status(400).json({ error: 'Invalid role specified.' });
      }
      const now = new Date().toISOString();
      await adminDb.collection('users_private').doc(uid).set({ role, updatedAt: now }, { merge: true });
      if (role === 'admin') {
        const priv = await adminDb.collection('users_private').doc(uid).get();
        await adminDb.collection('admins').doc(uid).set({
          uid,
          email: priv.data()?.email || '',
          grantedAt: now,
        });
      } else {
        await adminDb.collection('admins').doc(uid).delete();
      }
      return res.json({ ok: true, uid, role });
    } catch (err) {
      return sendServerError(res, err, 'Failed to update user role.');
    }
  });

  app.post('/api/admin/users/:uid/ban', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { uid } = req.params;
      const { banned } = req.body as { banned?: boolean };
      if (uid === req.user!.uid) {
        return res.status(400).json({ error: 'You cannot ban your own administrator account.' });
      }
      await adminDb.collection('users_private').doc(uid).set(
        { banned: Boolean(banned), updatedAt: new Date().toISOString() },
        { merge: true }
      );
      return res.json({ ok: true, uid, banned: Boolean(banned) });
    } catch (err) {
      return sendServerError(res, err, 'Failed to update user ban status.');
    }
  });

  app.post('/api/admin/awards', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { code, title, description, criteriaType, threshold, rewardPoints } = req.body;
      if (!code || !title || !criteriaType || typeof threshold !== 'number') {
        return res.status(400).json({ error: 'Missing required award fields.' });
      }
      const id = String(code).toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const now = new Date().toISOString();
      const doc = {
        id,
        code: String(code).toUpperCase().slice(0, 48),
        title: String(title).slice(0, 64),
        description: String(description || '').slice(0, 240),
        criteriaType,
        threshold: Math.max(1, Number(threshold)),
        rewardPoints: Math.max(0, Number(rewardPoints || 0)),
        createdAt: now,
      };
      await adminDb.collection('awards').doc(id).set(doc);
      return res.json({ award: doc });
    } catch (err) {
      return sendServerError(res, err, 'Failed to create award.');
    }
  });

  app.post('/api/admin/leagues', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { name, season, division, tierOrder, promotionCount, relegationCount, startDate, endDate } = req.body;
      if (!name || !season || !division) {
        return res.status(400).json({ error: 'League name, season, and division are required.' });
      }
      const id = `league_${Date.now()}`;
      const now = new Date().toISOString();
      const leagueDoc = {
        id,
        name: String(name).slice(0, 64),
        season: String(season).slice(0, 32),
        division,
        tierOrder: Number(tierOrder || 1),
        promotionCount: Number(promotionCount ?? 2),
        relegationCount: Number(relegationCount ?? 2),
        status: 'active',
        startDate: startDate || now,
        endDate: endDate || new Date(Date.now() + 30 * 86400000).toISOString(),
        createdBy: req.user!.uid,
        createdAt: now,
        updatedAt: now,
      };
      await adminDb.collection('leagues').doc(id).set(leagueDoc);
      return res.json({ league: leagueDoc });
    } catch (err) {
      return sendServerError(res, err, 'Failed to create league.');
    }
  });

  app.post('/api/admin/leagues/:leagueId/process-season', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { leagueId } = req.params;
      const lRef = adminDb.collection('leagues').doc(leagueId);
      const lSnap = await lRef.get();
      if (!lSnap.exists) return res.status(404).json({ error: 'League not found.' });
      const lData = lSnap.data()!;
      const membersSnap = await adminDb.collection('league_members').where('leagueId', '==', leagueId).get();
      const sorted = membersSnap.docs
        .map((d) => d.data())
        .sort((a, b) => (b.matchPoints || 0) - (a.matchPoints || 0) || (b.rating || 0) - (a.rating || 0));

      const now = new Date().toISOString();
      await lRef.update({ status: 'completed', updatedAt: now });

      const promoted = sorted.slice(0, lData.promotionCount || 0).map((m) => m.uid);
      const relegated =
        sorted.length > (lData.relegationCount || 0)
          ? sorted.slice(-(lData.relegationCount || 0)).map((m) => m.uid)
          : [];

      for (const m of sorted) {
        const isPromo = promoted.includes(m.uid);
        const isReleg = !isPromo && relegated.includes(m.uid);
        const statusMsg = isPromo
          ? `Promoted from ${lData.name} (${lData.season})!`
          : isReleg
            ? `Relegated from ${lData.name} (${lData.season}).`
            : `Completed ${lData.name} (${lData.season}) with ${m.matchPoints} pts.`;
        const notifId = `notif_league_${leagueId}_${m.uid}`;
        await adminDb.collection('notifications').doc(notifId).set({
          id: notifId,
          uid: m.uid,
          type: 'league',
          title: 'League Season Completed',
          message: statusMsg,
          linkTab: 'leagues',
          referenceId: leagueId,
          read: false,
          createdAt: now,
        });
      }

      return res.json({ ok: true, promoted, relegated });
    } catch (err) {
      return sendServerError(res, err, 'Failed to process league season.');
    }
  });

  app.post('/api/admin/reports/:reportId/resolve', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const { reportId } = req.params;
      const { status } = req.body as { status?: string };
      if (!status || !['resolved', 'dismissed'].includes(status)) {
        return res.status(400).json({ error: 'Invalid report resolution status.' });
      }
      await adminDb.collection('reports').doc(reportId).update({
        status,
        resolvedBy: req.user!.uid,
        updatedAt: new Date().toISOString(),
      });
      return res.json({ ok: true });
    } catch (err) {
      return sendServerError(res, err, 'Failed to resolve report.');
    }
  });

  // --- Mount Vite or Static Frontend ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    const trackedWs = ws as WebSocket & { isAlive?: boolean };
    trackedWs.isAlive = true;

    ws.on('pong', () => {
      trackedWs.isAlive = true;
    });

    ws.on('message', async (raw) => {
      trackedWs.isAlive = true;
      try {
        const msg = JSON.parse(String(raw));

        if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
          return;
        }

        // 1. Authenticate Socket
        if (msg.type === 'auth') {
          const decoded = await adminAuth.verifyIdToken(String(msg.token || ''));
          if (!decoded.email_verified) {
            ws.send(JSON.stringify({ type: 'error', error: 'Email verification required for online play.' }));
            return;
          }
          const uid = decoded.uid;
          let username = String(msg.username || decoded.name || decoded.email?.split('@')[0] || 'Player').slice(0, 32);
          let rating = Number(msg.rating || 1200);

          try {
            const pSnap = await adminDb.collection('players').doc(uid).get();
            if (pSnap.exists) {
              username = pSnap.data()?.username || username;
              rating = pSnap.data()?.rating || rating;
              await pSnap.ref.update({ isOnline: true, lastActiveAt: new Date().toISOString() });
            }
          } catch {
            // Non-blocking if Firestore IAM isn't configured yet
          }

          socketToUid.set(ws, uid);
          let session = onlinePlayers.get(uid);
          if (!session) {
            session = {
              uid,
              username,
              rating,
              status: 'idle',
              sockets: new Set([ws]),
              connectedAt: new Date().toISOString(),
            };
            onlinePlayers.set(uid, session);
          } else {
            session.username = username;
            session.rating = rating;
            session.sockets.add(ws);
          }

          ws.send(JSON.stringify({ type: 'authenticated', uid, username, rating }));
          broadcastOnlinePlayers();
          return;
        }

        const uid = socketToUid.get(ws);
        if (!uid) {
          ws.send(JSON.stringify({ type: 'error', error: 'Authenticate socket first.' }));
          return;
        }
        const session = onlinePlayers.get(uid);
        if (!session) return;

        if (msg.type === 'update_presence') {
          const nextUsername = String(msg.username || '').trim().slice(0, 32);
          const nextRating = Number(msg.rating);
          let changed = false;
          if (nextUsername && nextUsername !== session.username) {
            session.username = nextUsername;
            changed = true;
          }
          if (Number.isFinite(nextRating) && nextRating > 0 && nextRating !== session.rating) {
            session.rating = nextRating;
            changed = true;
          }
          if (changed) broadcastOnlinePlayers();
          return;
        }

        // 2. Matchmaking Queue
        if (msg.type === 'join_queue') {
          const timeControl = (['blitz', 'rapid', 'classical'].includes(msg.timeControl)
            ? msg.timeControl
            : 'blitz') as 'blitz' | 'rapid' | 'classical';
          const initialSeconds = Number(msg.initialSeconds || 300);
          const incrementSeconds = Number(msg.incrementSeconds || 0);

          // Remove any existing queue entry for this user
          const existingIdx = matchmakingQueue.findIndex((q) => q.uid === uid);
          if (existingIdx !== -1) matchmakingQueue.splice(existingIdx, 1);

          // Look for a real opponent in the same time control
          const matchIdx = matchmakingQueue.findIndex(
            (q) =>
              q.uid !== uid &&
              q.timeControl === timeControl &&
              q.initialSeconds === initialSeconds &&
              q.incrementSeconds === incrementSeconds
          );

          if (matchIdx !== -1) {
            const opponent = matchmakingQueue.splice(matchIdx, 1)[0];
            const whiteFirst = Math.random() >= 0.5;
            const white = whiteFirst
              ? { uid: session.uid, username: session.username, rating: session.rating }
              : { uid: opponent.uid, username: opponent.username, rating: opponent.rating };
            const black = whiteFirst
              ? { uid: opponent.uid, username: opponent.username, rating: opponent.rating }
              : { uid: session.uid, username: session.username, rating: session.rating };

            const gameId = `g_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const now = new Date().toISOString();
            const chess = new Chess();

            const room: LiveGameRoom = {
              id: gameId,
              chess,
              whiteId: white.uid,
              whiteUsername: white.username,
              whiteRating: white.rating,
              blackId: black.uid,
              blackUsername: black.username,
              blackRating: black.rating,
              timeControl,
              initialSeconds,
              incrementSeconds,
              whiteTimeMs: initialSeconds * 1000,
              blackTimeMs: initialSeconds * 1000,
              lastTickAt: Date.now(),
              moves: [],
              status: 'active',
              result: '*',
              winnerId: '',
              termination: '',
              drawOfferBy: '',
              rewardsProcessed: false,
              createdAt: now,
              updatedAt: now,
              sockets: new Set(),
            };

            liveGames.set(gameId, room);

            const whiteSess = onlinePlayers.get(white.uid);
            const blackSess = onlinePlayers.get(black.uid);
            if (whiteSess) {
              whiteSess.status = 'in_game';
              whiteSess.activeGameId = gameId;
              whiteSess.sockets.forEach((s) => room.sockets.add(s));
            }
            if (blackSess) {
              blackSess.status = 'in_game';
              blackSess.activeGameId = gameId;
              blackSess.sockets.forEach((s) => room.sockets.add(s));
            }

            const serialized = serializeLiveGame(room);
            try {
              await adminDb.collection('games').doc(gameId).set(serialized);
            } catch {
              // Live game proceeds even if Firestore IAM is pending
            }

            sendToUser(white.uid, { type: 'match_found', game: serialized });
            sendToUser(black.uid, { type: 'match_found', game: serialized });
            broadcastOnlinePlayers();
          } else {
            matchmakingQueue.push({
              uid,
              username: session.username,
              rating: session.rating,
              timeControl,
              initialSeconds,
              incrementSeconds,
              joinedAt: Date.now(),
            });
            session.status = 'searching';
            ws.send(JSON.stringify({ type: 'queue_joined', timeControl, initialSeconds, incrementSeconds }));
            broadcastOnlinePlayers();
          }
          return;
        }

        if (msg.type === 'leave_queue') {
          const idx = matchmakingQueue.findIndex((q) => q.uid === uid);
          if (idx !== -1) matchmakingQueue.splice(idx, 1);
          if (session.status === 'searching') session.status = 'idle';
          ws.send(JSON.stringify({ type: 'queue_left' }));
          broadcastOnlinePlayers();
          return;
        }

        // 3. Join or Load Game Room
        if (msg.type === 'join_game') {
          const gameId = String(msg.gameId || '');
          if (!gameId) return;

          let room = liveGames.get(gameId);
          if (!room) {
            try {
              const gSnap = await adminDb.collection('games').doc(gameId).get();
              if (gSnap.exists) {
                const d = gSnap.data()!;
                const chess = new Chess();
                if (Array.isArray(d.moves)) {
                  for (const m of d.moves) {
                    chess.move(m);
                  }
                } else if (d.fen) {
                  chess.load(d.fen);
                }
                room = {
                  id: gameId,
                  chess,
                  whiteId: d.whiteId,
                  whiteUsername: d.whiteUsername,
                  whiteRating: d.whiteRating || 1200,
                  blackId: d.blackId || '',
                  blackUsername: d.blackUsername || '',
                  blackRating: d.blackRating || 1200,
                  timeControl: d.timeControl || 'blitz',
                  initialSeconds: d.initialSeconds || 300,
                  incrementSeconds: d.incrementSeconds || 0,
                  whiteTimeMs: d.whiteTimeMs ?? (d.initialSeconds || 300) * 1000,
                  blackTimeMs: d.blackTimeMs ?? (d.initialSeconds || 300) * 1000,
                  lastTickAt: Date.now(),
                  moves: d.moves || [],
                  status: d.status || 'waiting',
                  result: d.result || '*',
                  winnerId: d.winnerId || '',
                  termination: d.termination || '',
                  drawOfferBy: d.drawOfferBy || '',
                  rewardsProcessed: Boolean(d.rewardsProcessed),
                  tournamentId: d.tournamentId || '',
                  clubId: d.clubId || '',
                  createdAt: d.createdAt || new Date().toISOString(),
                  updatedAt: d.updatedAt || new Date().toISOString(),
                  sockets: new Set(),
                };
                liveGames.set(gameId, room);
              }
            } catch {
              // Ignore if Firestore IAM pending
            }
          }

          if (!room) {
            // If game passed inline from client (when created client-side in Firestore)
            if (msg.gameInit && msg.gameInit.id === gameId) {
              const d = msg.gameInit;
              const chess = new Chess();
              if (Array.isArray(d.moves)) {
                for (const m of d.moves) {
                  try {
                    chess.move(m);
                  } catch {
                    break;
                  }
                }
              }
              room = {
                id: gameId,
                chess,
                whiteId: d.whiteId,
                whiteUsername: d.whiteUsername,
                whiteRating: d.whiteRating || 1200,
                blackId: d.blackId || '',
                blackUsername: d.blackUsername || '',
                blackRating: d.blackRating || 1200,
                timeControl: d.timeControl || 'blitz',
                initialSeconds: d.initialSeconds || 300,
                incrementSeconds: d.incrementSeconds || 0,
                whiteTimeMs: d.whiteTimeMs ?? (d.initialSeconds || 300) * 1000,
                blackTimeMs: d.blackTimeMs ?? (d.initialSeconds || 300) * 1000,
                lastTickAt: Date.now(),
                moves: d.moves || [],
                status: d.status || 'waiting',
                result: d.result || '*',
                winnerId: d.winnerId || '',
                termination: d.termination || '',
                drawOfferBy: d.drawOfferBy || '',
                rewardsProcessed: Boolean(d.rewardsProcessed),
                tournamentId: d.tournamentId || '',
                clubId: d.clubId || '',
                createdAt: d.createdAt || new Date().toISOString(),
                updatedAt: d.updatedAt || new Date().toISOString(),
                sockets: new Set(),
              };
              liveGames.set(gameId, room);
            } else {
              ws.send(JSON.stringify({ type: 'error', error: 'Game room not found.' }));
              return;
            }
          }

          // If room was waiting and another player joins
          if (room.status === 'waiting' && !room.blackId && uid !== room.whiteId) {
            room.blackId = uid;
            room.blackUsername = session.username;
            room.blackRating = session.rating;
            room.status = 'active';
            room.lastTickAt = Date.now();
            room.updatedAt = new Date().toISOString();
          }

          room.sockets.add(ws);
          if (room.status === 'active' && (uid === room.whiteId || uid === room.blackId)) {
            session.status = 'in_game';
            session.activeGameId = gameId;
            broadcastOnlinePlayers();
          }
          broadcastToRoom(room, { type: 'game_state', game: serializeLiveGame(room) });
          return;
        }

        // 4. Make Authoritative Move
        if (msg.type === 'move') {
          const room = liveGames.get(String(msg.gameId || ''));
          if (!room || room.status !== 'active') return;

          const turn = room.chess.turn();
          if ((turn === 'w' && uid !== room.whiteId) || (turn === 'b' && uid !== room.blackId)) {
            ws.send(JSON.stringify({ type: 'error', error: 'Not your turn.' }));
            return;
          }

          const nowMs = Date.now();
          const elapsed = room.moves.length > 0 ? Math.max(0, nowMs - room.lastTickAt) : 0;
          if (turn === 'w') {
            room.whiteTimeMs -= elapsed;
            if (room.whiteTimeMs <= 0) {
              room.whiteTimeMs = 0;
              await finishLiveGame(room, '0-1', room.blackId, 'timeout');
              return;
            }
          } else {
            room.blackTimeMs -= elapsed;
            if (room.blackTimeMs <= 0) {
              room.blackTimeMs = 0;
              await finishLiveGame(room, '1-0', room.whiteId, 'timeout');
              return;
            }
          }

          const moveObj = room.chess.move({
            from: String(msg.from || ''),
            to: String(msg.to || ''),
            promotion: msg.promotion ? String(msg.promotion) : undefined,
          });
          if (!moveObj) {
            ws.send(JSON.stringify({ type: 'error', error: 'Illegal chess move.' }));
            return;
          }

          // Add increment after valid move
          if (turn === 'w') {
            room.whiteTimeMs += room.incrementSeconds * 1000;
          } else {
            room.blackTimeMs += room.incrementSeconds * 1000;
          }

          room.moves.push(moveObj.san);
          room.lastTickAt = nowMs;
          room.drawOfferBy = '';
          room.updatedAt = new Date().toISOString();

          if (room.chess.isCheckmate()) {
            const winResult = turn === 'w' ? '1-0' : '0-1';
            const winId = turn === 'w' ? room.whiteId : room.blackId;
            await finishLiveGame(room, winResult, winId, 'checkmate');
            return;
          }
          if (room.chess.isStalemate()) {
            await finishLiveGame(room, '1/2-1/2', '', 'stalemate');
            return;
          }
          if (room.chess.isThreefoldRepetition()) {
            await finishLiveGame(room, '1/2-1/2', '', 'threefold_repetition');
            return;
          }
          if (room.chess.isInsufficientMaterial()) {
            await finishLiveGame(room, '1/2-1/2', '', 'insufficient_material');
            return;
          }
          if (room.chess.isDraw()) {
            await finishLiveGame(room, '1/2-1/2', '', 'fifty_move');
            return;
          }

          const serialized = serializeLiveGame(room);
          broadcastToRoom(room, { type: 'game_state', game: serialized });

          try {
            await adminDb.collection('games').doc(room.id).set(serialized, { merge: true });
          } catch {
            // Live WebSocket remains authoritative even before IAM is added
          }
          return;
        }

        // 5. Resign / Draw Offer / Accept Draw / Decline Draw
        if (msg.type === 'resign') {
          const room = liveGames.get(String(msg.gameId || ''));
          if (!room || room.status !== 'active') return;
          if (uid !== room.whiteId && uid !== room.blackId) return;
          const result = uid === room.whiteId ? '0-1' : '1-0';
          const winnerId = uid === room.whiteId ? room.blackId : room.whiteId;
          await finishLiveGame(room, result, winnerId, 'resignation');
          return;
        }

        if (msg.type === 'offer_draw') {
          const room = liveGames.get(String(msg.gameId || ''));
          if (!room || room.status !== 'active') return;
          if (uid !== room.whiteId && uid !== room.blackId) return;
          room.drawOfferBy = uid;
          room.updatedAt = new Date().toISOString();
          broadcastToRoom(room, { type: 'game_state', game: serializeLiveGame(room) });
          return;
        }

        if (msg.type === 'accept_draw') {
          const room = liveGames.get(String(msg.gameId || ''));
          if (!room || room.status !== 'active') return;
          if ((uid !== room.whiteId && uid !== room.blackId) || !room.drawOfferBy || room.drawOfferBy === uid) return;
          await finishLiveGame(room, '1/2-1/2', '', 'draw_agreement');
          return;
        }

        if (msg.type === 'decline_draw') {
          const room = liveGames.get(String(msg.gameId || ''));
          if (!room || room.status !== 'active') return;
          if (uid !== room.whiteId && uid !== room.blackId) return;
          room.drawOfferBy = '';
          broadcastToRoom(room, { type: 'game_state', game: serializeLiveGame(room) });
        }
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', error: err instanceof Error ? err.message : 'Invalid socket payload.' }));
      }
    });

    ws.on('close', async () => {
      const uid = socketToUid.get(ws);
      socketToUid.delete(ws);
      for (const room of liveGames.values()) {
        room.sockets.delete(ws);
      }
      if (!uid) return;
      const session = onlinePlayers.get(uid);
      if (!session) return;
      session.sockets.delete(ws);
      if (session.sockets.size === 0) {
        onlinePlayers.delete(uid);
        const qIdx = matchmakingQueue.findIndex((q) => q.uid === uid);
        if (qIdx !== -1) matchmakingQueue.splice(qIdx, 1);
        try {
          await adminDb.collection('players').doc(uid).update({
            isOnline: false,
            lastActiveAt: new Date().toISOString(),
          });
        } catch {
          // Ignore if IAM not yet granted
        }
        broadcastOnlinePlayers();
      }
    });
  });

  // 25s WebSocket keepalive heartbeat so proxies do not close idle match connections
  const wsHeartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const tracked = client as WebSocket & { isAlive?: boolean };
      if (tracked.isAlive === false) {
        client.terminate();
        continue;
      }
      tracked.isAlive = false;
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(wsHeartbeat);
  });

  // Authoritative 1-second clock checker only when active rooms exist
  setInterval(async () => {
    const now = Date.now();
    for (const room of liveGames.values()) {
      if (room.status !== 'active' || room.moves.length === 0) continue;
      const turn = room.chess.turn();
      const elapsed = now - room.lastTickAt;
      const remaining = turn === 'w' ? room.whiteTimeMs - elapsed : room.blackTimeMs - elapsed;
      if (remaining <= 0) {
        if (turn === 'w') {
          room.whiteTimeMs = 0;
          await finishLiveGame(room, '0-1', room.blackId, 'timeout');
        } else {
          room.blackTimeMs = 0;
          await finishLiveGame(room, '1-0', room.whiteId, 'timeout');
        }
      }
    }
  }, 1000);

  server.listen(3000, '0.0.0.0', () => {
    console.log('Chess Kingdom server listening on port 3000');
  });
}

startServer().catch((err) => {
  console.error('Failed to start Chess Kingdom server:', err);
  process.exit(1);
});
