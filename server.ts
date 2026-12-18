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
  persistenceError?: { iamError: boolean; error: string };
  chatMessages?: Array<{ id: string; uid: string; username: string; text: string; createdAt: string }>;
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
  httpLastSeen?: number;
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
  let whiteTimeMs = room.whiteTimeMs;
  let blackTimeMs = room.blackTimeMs;
  if (room.status === 'active' && room.moves.length > 0 && room.lastTickAt > 0) {
    const elapsed = Math.max(0, Date.now() - room.lastTickAt);
    if (room.chess.turn() === 'w') {
      whiteTimeMs -= elapsed;
    } else {
      blackTimeMs -= elapsed;
    }
  }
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
    whiteTimeMs: Math.max(0, Math.round(whiteTimeMs)),
    blackTimeMs: Math.max(0, Math.round(blackTimeMs)),
    drawOfferBy: room.drawOfferBy,
    chatMessages: room.chatMessages || [],
    rewardsProcessed: room.rewardsProcessed,
    tournamentId: room.tournamentId || '',
    clubId: room.clubId || '',
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function toFirestoreGameRecord(serialized: ReturnType<typeof serializeLiveGame>) {
  const { chatMessages: _chat, ...firestoreDoc } = serialized;
  return firestoreDoc;
}

function broadcastToRoom(room: LiveGameRoom, payload: unknown) {
  const raw = JSON.stringify(payload);
  for (const sock of room.sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(raw);
    }
  }
}

function getOnlinePlayersSnapshot() {
  return Array.from(onlinePlayers.values()).map((p) => ({
    uid: p.uid,
    username: p.username,
    rating: p.rating,
    status: p.status,
    activeGameId: p.activeGameId || null,
    connectedAt: p.connectedAt,
  }));
}

function broadcastOnlinePlayers() {
  const list = getOnlinePlayersSnapshot();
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
          ...toFirestoreGameRecord(gameSnapshot),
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
    room.persistenceError = {
      iamError: Boolean(persistence.iamError),
      error: persistence.error || 'Failed to persist match results.',
    };
    broadcastToRoom(room, {
      type: 'game_persistence_error',
      gameId: room.id,
      iamError: Boolean(persistence.iamError),
      error: persistence.error,
    });
  }
}

async function ensureOnlineSession(
  uid: string,
  fallbackUsername: string,
  fallbackRating: number,
  options: { ws?: WebSocket; viaHttp?: boolean } = {}
): Promise<OnlinePlayerSession> {
  let session = onlinePlayers.get(uid);
  const sanitizedName = String(fallbackUsername || 'Player').trim().slice(0, 32) || 'Player';
  const safeRating = Number.isFinite(fallbackRating) && fallbackRating > 0 ? fallbackRating : 1200;

  if (!session) {
    let username = sanitizedName;
    let rating = safeRating;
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

    session = {
      uid,
      username,
      rating,
      status: 'idle',
      sockets: new Set(),
      connectedAt: new Date().toISOString(),
    };
    onlinePlayers.set(uid, session);
  }

  if (options.ws) {
    session.sockets.add(options.ws);
  }
  if (options.viaHttp) {
    session.httpLastSeen = Date.now();
  }
  return session;
}

async function loadOrGetRoom(
  gameId: string,
  gameInit?: Record<string, unknown>
): Promise<LiveGameRoom | null> {
  let room = liveGames.get(gameId) || null;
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

  if (!room && gameInit && gameInit.id === gameId) {
    const d = gameInit as Record<string, unknown>;
    const chess = new Chess();
    if (Array.isArray(d.moves)) {
      for (const m of d.moves) {
        try {
          chess.move(String(m));
        } catch {
          break;
        }
      }
    }
    const initSeconds = Number(d.initialSeconds || 300);
    room = {
      id: gameId,
      chess,
      whiteId: String(d.whiteId || ''),
      whiteUsername: String(d.whiteUsername || 'Player'),
      whiteRating: Number(d.whiteRating || 1200),
      blackId: String(d.blackId || ''),
      blackUsername: String(d.blackUsername || ''),
      blackRating: Number(d.blackRating || 1200),
      timeControl: (['blitz', 'rapid', 'classical'].includes(String(d.timeControl))
        ? String(d.timeControl)
        : 'blitz') as 'blitz' | 'rapid' | 'classical',
      initialSeconds: initSeconds,
      incrementSeconds: Number(d.incrementSeconds || 0),
      whiteTimeMs: Number(d.whiteTimeMs ?? initSeconds * 1000),
      blackTimeMs: Number(d.blackTimeMs ?? initSeconds * 1000),
      lastTickAt: Date.now(),
      moves: Array.isArray(d.moves) ? d.moves.map(String) : [],
      status: (['waiting', 'active', 'completed', 'aborted'].includes(String(d.status))
        ? String(d.status)
        : 'waiting') as LiveGameRoom['status'],
      result: (['1-0', '0-1', '1/2-1/2', '*'].includes(String(d.result))
        ? String(d.result)
        : '*') as LiveGameRoom['result'],
      winnerId: String(d.winnerId || ''),
      termination: String(d.termination || ''),
      drawOfferBy: String(d.drawOfferBy || ''),
      rewardsProcessed: Boolean(d.rewardsProcessed),
      tournamentId: String(d.tournamentId || ''),
      clubId: String(d.clubId || ''),
      createdAt: String(d.createdAt || new Date().toISOString()),
      updatedAt: String(d.updatedAt || new Date().toISOString()),
      sockets: new Set(),
    };
    liveGames.set(gameId, room);
  }

  return room;
}

async function processPlayerRealtimeMessage(
  uid: string,
  msg: Record<string, unknown>,
  senderWs?: WebSocket
): Promise<{ events: Array<Record<string, unknown>>; game?: ReturnType<typeof serializeLiveGame> | null }> {
  const session = onlinePlayers.get(uid);
  if (!session) {
    return { events: [{ type: 'error', error: 'Player session not initialized.' }] };
  }

  const events: Array<Record<string, unknown>> = [];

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
    return { events };
  }

  if (msg.type === 'join_queue') {
    const timeControl = (['blitz', 'rapid', 'classical'].includes(String(msg.timeControl))
      ? String(msg.timeControl)
      : 'blitz') as 'blitz' | 'rapid' | 'classical';
    const initialSeconds = Number(msg.initialSeconds || 300);
    const incrementSeconds = Number(msg.incrementSeconds || 0);

    const existingIdx = matchmakingQueue.findIndex((q) => q.uid === uid);
    if (existingIdx !== -1) matchmakingQueue.splice(existingIdx, 1);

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
        await adminDb.collection('games').doc(gameId).set(toFirestoreGameRecord(serialized));
      } catch {
        // Live game proceeds even if Firestore IAM is pending
      }

      const matchPayload = { type: 'match_found', game: serialized };
      sendToUser(white.uid, matchPayload);
      sendToUser(black.uid, matchPayload);
      broadcastOnlinePlayers();
      events.push(matchPayload);
      return { events, game: serialized };
    }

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
    const queueEvt = { type: 'queue_joined', timeControl, initialSeconds, incrementSeconds };
    if (senderWs && senderWs.readyState === WebSocket.OPEN) {
      senderWs.send(JSON.stringify(queueEvt));
    }
    broadcastOnlinePlayers();
    events.push(queueEvt);
    return { events };
  }

  if (msg.type === 'leave_queue') {
    const idx = matchmakingQueue.findIndex((q) => q.uid === uid);
    if (idx !== -1) matchmakingQueue.splice(idx, 1);
    if (session.status === 'searching') session.status = 'idle';
    const leftEvt = { type: 'queue_left' };
    if (senderWs && senderWs.readyState === WebSocket.OPEN) {
      senderWs.send(JSON.stringify(leftEvt));
    }
    broadcastOnlinePlayers();
    events.push(leftEvt);
    return { events };
  }

  if (msg.type === 'join_game') {
    const gameId = String(msg.gameId || '');
    if (!gameId) return { events };

    const room = await loadOrGetRoom(
      gameId,
      msg.gameInit && typeof msg.gameInit === 'object' ? (msg.gameInit as Record<string, unknown>) : undefined
    );
    if (!room) {
      const errEvt = { type: 'error', error: 'Game room not found.' };
      if (senderWs && senderWs.readyState === WebSocket.OPEN) {
        senderWs.send(JSON.stringify(errEvt));
      }
      events.push(errEvt);
      return { events };
    }

    let becameActive = false;
    if (room.status === 'waiting' && !room.blackId && uid !== room.whiteId) {
      room.blackId = uid;
      room.blackUsername = session.username;
      room.blackRating = session.rating;
      room.status = 'active';
      room.lastTickAt = Date.now();
      room.updatedAt = new Date().toISOString();
      becameActive = true;

      adminDb
        .collection('games')
        .doc(gameId)
        .update({
          blackId: room.blackId,
          blackUsername: room.blackUsername,
          blackRating: room.blackRating,
          status: 'active',
          updatedAt: room.updatedAt,
        })
        .catch(() => {});
    } else if (
      room.status === 'waiting' &&
      msg.gameInit &&
      typeof msg.gameInit === 'object' &&
      (msg.gameInit as Record<string, unknown>).status === 'active' &&
      (msg.gameInit as Record<string, unknown>).blackId
    ) {
      const initObj = msg.gameInit as Record<string, unknown>;
      room.blackId = String(initObj.blackId || '');
      room.blackUsername = String(initObj.blackUsername || session.username);
      room.blackRating = Number(initObj.blackRating || session.rating);
      room.status = 'active';
      room.lastTickAt = Date.now();
      room.updatedAt = new Date().toISOString();
      becameActive = true;
    }

    if (senderWs) {
      room.sockets.add(senderWs);
    }

    if (uid === room.whiteId || uid === room.blackId) {
      session.activeGameId = gameId;
      if (room.status === 'active') {
        session.status = 'in_game';
      }
    }

    if (room.status === 'active') {
      const whiteSess = onlinePlayers.get(room.whiteId);
      if (whiteSess) {
        whiteSess.status = 'in_game';
        whiteSess.activeGameId = gameId;
        for (const ws of whiteSess.sockets) room.sockets.add(ws);
      }
      const blackSess = room.blackId ? onlinePlayers.get(room.blackId) : undefined;
      if (blackSess) {
        blackSess.status = 'in_game';
        blackSess.activeGameId = gameId;
        for (const ws of blackSess.sockets) room.sockets.add(ws);
      }
      broadcastOnlinePlayers();
    }

    const serialized = serializeLiveGame(room);
    const stateEvt = { type: becameActive ? 'match_found' : 'game_state', game: serialized };
    broadcastToRoom(room, stateEvt);
    events.push(stateEvt);
    return { events, game: serialized };
  }

  if (msg.type === 'leave_game') {
    const targetId = String(msg.gameId || '');
    if (!targetId || session.activeGameId === targetId) {
      session.activeGameId = undefined;
      if (session.status === 'in_game') {
        session.status = 'idle';
      }
      broadcastOnlinePlayers();
    }
    if (targetId && senderWs) {
      const room = liveGames.get(targetId);
      room?.sockets.delete(senderWs);
    }
    return { events };
  }

  if (msg.type === 'move') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room || room.status !== 'active') {
      const errEvt = {
        type: 'error',
        error: !room ? 'Match room not found on server.' : `Match is currently ${room.status}.`,
      };
      if (senderWs && senderWs.readyState === WebSocket.OPEN) {
        senderWs.send(JSON.stringify(errEvt));
      }
      events.push(errEvt);
      return { events };
    }
    if (senderWs) room.sockets.add(senderWs);
    if (uid === room.whiteId || uid === room.blackId) {
      session.activeGameId = room.id;
      session.status = 'in_game';
    }

    const turn = room.chess.turn();
    if ((turn === 'w' && uid !== room.whiteId) || (turn === 'b' && uid !== room.blackId)) {
      const errEvt = { type: 'error', error: 'Not your turn.' };
      if (senderWs && senderWs.readyState === WebSocket.OPEN) {
        senderWs.send(JSON.stringify(errEvt));
      }
      events.push(errEvt);
      return { events };
    }

    const nowMs = Date.now();
    const elapsed = room.moves.length > 0 ? Math.max(0, nowMs - room.lastTickAt) : 0;
    if (turn === 'w') {
      room.whiteTimeMs -= elapsed;
      if (room.whiteTimeMs <= 0) {
        room.whiteTimeMs = 0;
        await finishLiveGame(room, '0-1', room.blackId, 'timeout');
        const snap = serializeLiveGame(room);
        events.push({ type: 'game_state', game: snap });
        return { events, game: snap };
      }
    } else {
      room.blackTimeMs -= elapsed;
      if (room.blackTimeMs <= 0) {
        room.blackTimeMs = 0;
        await finishLiveGame(room, '1-0', room.whiteId, 'timeout');
        const snap = serializeLiveGame(room);
        events.push({ type: 'game_state', game: snap });
        return { events, game: snap };
      }
    }

    const moveObj = room.chess.move({
      from: String(msg.from || ''),
      to: String(msg.to || ''),
      promotion: msg.promotion ? String(msg.promotion) : undefined,
    });
    if (!moveObj) {
      const errEvt = { type: 'error', error: 'Illegal chess move.' };
      if (senderWs && senderWs.readyState === WebSocket.OPEN) {
        senderWs.send(JSON.stringify(errEvt));
      }
      events.push(errEvt);
      return { events };
    }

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
      const snap = serializeLiveGame(room);
      events.push({ type: 'game_state', game: snap });
      return { events, game: snap };
    }
    if (room.chess.isStalemate()) {
      await finishLiveGame(room, '1/2-1/2', '', 'stalemate');
      const snap = serializeLiveGame(room);
      events.push({ type: 'game_state', game: snap });
      return { events, game: snap };
    }
    if (room.chess.isThreefoldRepetition()) {
      await finishLiveGame(room, '1/2-1/2', '', 'threefold_repetition');
      const snap = serializeLiveGame(room);
      events.push({ type: 'game_state', game: snap });
      return { events, game: snap };
    }
    if (room.chess.isInsufficientMaterial()) {
      await finishLiveGame(room, '1/2-1/2', '', 'insufficient_material');
      const snap = serializeLiveGame(room);
      events.push({ type: 'game_state', game: snap });
      return { events, game: snap };
    }
    if (room.chess.isDraw()) {
      await finishLiveGame(room, '1/2-1/2', '', 'fifty_move');
      const snap = serializeLiveGame(room);
      events.push({ type: 'game_state', game: snap });
      return { events, game: snap };
    }

    const serialized = serializeLiveGame(room);
    broadcastToRoom(room, { type: 'game_state', game: serialized });

    try {
      await adminDb.collection('games').doc(room.id).set(toFirestoreGameRecord(serialized), { merge: true });
    } catch {
      // Live server remains authoritative even before IAM is added
    }

    events.push({ type: 'game_state', game: serialized });
    return { events, game: serialized };
  }

  if (msg.type === 'resign') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room || room.status !== 'active') return { events };
    if (uid !== room.whiteId && uid !== room.blackId) return { events };
    const result = uid === room.whiteId ? '0-1' : '1-0';
    const winnerId = uid === room.whiteId ? room.blackId : room.whiteId;
    await finishLiveGame(room, result, winnerId, 'resignation');
    const snap = serializeLiveGame(room);
    events.push({ type: 'game_state', game: snap });
    return { events, game: snap };
  }

  if (msg.type === 'offer_draw') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room || room.status !== 'active') return { events };
    if (uid !== room.whiteId && uid !== room.blackId) return { events };
    room.drawOfferBy = uid;
    room.updatedAt = new Date().toISOString();
    const snap = serializeLiveGame(room);
    broadcastToRoom(room, { type: 'game_state', game: snap });
    events.push({ type: 'game_state', game: snap });
    return { events, game: snap };
  }

  if (msg.type === 'accept_draw') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room || room.status !== 'active') return { events };
    if ((uid !== room.whiteId && uid !== room.blackId) || !room.drawOfferBy || room.drawOfferBy === uid) {
      return { events };
    }
    await finishLiveGame(room, '1/2-1/2', '', 'draw_agreement');
    const snap = serializeLiveGame(room);
    events.push({ type: 'game_state', game: snap });
    return { events, game: snap };
  }

  if (msg.type === 'decline_draw') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room || room.status !== 'active') return { events };
    if (uid !== room.whiteId && uid !== room.blackId) return { events };
    room.drawOfferBy = '';
    const snap = serializeLiveGame(room);
    broadcastToRoom(room, { type: 'game_state', game: snap });
    events.push({ type: 'game_state', game: snap });
    return { events, game: snap };
  }

  if (msg.type === 'chat_message') {
    const room = await loadOrGetRoom(String(msg.gameId || ''));
    if (!room) return { events };
    if (uid !== room.whiteId && uid !== room.blackId) return { events };
    const cleanText = String(msg.text || '').trim().slice(0, 220);
    if (!cleanText) return { events };
    if (!room.chatMessages) room.chatMessages = [];
    room.chatMessages.push({
      id: `cm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      uid,
      username: session.username,
      text: cleanText,
      createdAt: new Date().toISOString(),
    });
    if (room.chatMessages.length > 50) {
      room.chatMessages = room.chatMessages.slice(-50);
    }
    const snap = serializeLiveGame(room);
    broadcastToRoom(room, { type: 'game_state', game: snap });
    events.push({ type: 'game_state', game: snap });
    return { events, game: snap };
  }

  if (msg.type === 'accept_match_invite') {
    const inviteId = String(msg.inviteId || '').trim();
    const fromUid = String(msg.fromUid || '').trim();
    const fromUsername = String(msg.fromUsername || 'Player').slice(0, 32);
    const timeControl = (['blitz', 'rapid', 'classical'].includes(String(msg.timeControl))
      ? String(msg.timeControl)
      : 'blitz') as 'blitz' | 'rapid' | 'classical';
    const initialSeconds = Math.max(60, Math.min(7200, Number(msg.initialSeconds || 300)));
    const incrementSeconds = Math.max(0, Math.min(60, Number(msg.incrementSeconds || 2)));

    if (!inviteId || !fromUid || fromUid === uid) {
      const errEvt = { type: 'error', error: 'Invalid match invitation.' };
      events.push(errEvt);
      return { events };
    }

    let whiteRating = 1200;
    try {
      const wSnap = await adminDb.collection('players').doc(fromUid).get();
      if (wSnap.exists) whiteRating = Number(wSnap.data()?.rating || 1200);
    } catch {
      // Non-blocking fallback
    }

    const gameId = `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const room: LiveGameRoom = {
      id: gameId,
      chess: new Chess(),
      whiteId: fromUid,
      whiteUsername: fromUsername,
      whiteRating,
      blackId: uid,
      blackUsername: session.username,
      blackRating: session.rating || 1200,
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
      chatMessages: [],
      rewardsProcessed: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      sockets: new Set(),
    };

    const whiteSess = onlinePlayers.get(fromUid);
    if (whiteSess) {
      whiteSess.status = 'in_game';
      whiteSess.activeGameId = gameId;
      for (const ws of whiteSess.sockets) room.sockets.add(ws);
    }
    session.status = 'in_game';
    session.activeGameId = gameId;
    if (senderWs) room.sockets.add(senderWs);
    for (const ws of session.sockets) room.sockets.add(ws);

    liveGames.set(gameId, room);
    const serialized = serializeLiveGame(room);

    try {
      await adminDb.collection('games').doc(gameId).set(toFirestoreGameRecord(serialized));
      await adminDb.collection('match_invitations').doc(inviteId).update({
        status: 'accepted',
        gameId,
        updatedAt: nowIso,
      });
    } catch {
      // Non-blocking if Admin SDK IAM is pending
    }

    const evt = { type: 'match_found', game: serialized };
    broadcastToRoom(room, evt);
    broadcastOnlinePlayers();
    events.push(evt);
    return { events, game: serialized };
  }

  return { events };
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

  // Real online players currently connected (WebSocket or active HTTP sync)
  app.get('/api/online-players', (_req, res) => {
    res.json({ players: getOnlinePlayersSnapshot() });
  });

  // HTTP Realtime Sync fallback (works reliably even when WebSockets are blocked by proxies/iframes)
  app.get('/api/realtime/sync', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const uid = req.user!.uid;
      const fallbackName = String(req.query.username || req.user!.name || req.user!.email?.split('@')[0] || 'Player');
      const fallbackRating = Number(req.query.rating || 1200);
      const session = await ensureOnlineSession(uid, fallbackName, fallbackRating, { viaHttp: true });

      const requestedGameId = typeof req.query.gameId === 'string' ? req.query.gameId.trim() : '';
      const targetGameId = requestedGameId || session.activeGameId || '';
      const room = targetGameId ? await loadOrGetRoom(targetGameId) : null;

      let gameSnapshot = room ? serializeLiveGame(room) : null;
      if (room && room.status === 'active' && room.moves.length > 0 && gameSnapshot) {
        const elapsed = Math.max(0, Date.now() - room.lastTickAt);
        if (room.chess.turn() === 'w') {
          gameSnapshot = { ...gameSnapshot, whiteTimeMs: Math.max(0, Math.round(room.whiteTimeMs - elapsed)) };
        } else {
          gameSnapshot = { ...gameSnapshot, blackTimeMs: Math.max(0, Math.round(room.blackTimeMs - elapsed)) };
        }
      }

      const queueEntry = matchmakingQueue.find((q) => q.uid === uid);
      const queueLabel = queueEntry
        ? `${queueEntry.timeControl.toUpperCase()} ${Math.floor(queueEntry.initialSeconds / 60)}+${queueEntry.incrementSeconds}`
        : null;

      return res.json({
        ok: true,
        players: getOnlinePlayersSnapshot(),
        inQueue: Boolean(queueEntry),
        queueLabel,
        game: gameSnapshot,
        persistenceError: room?.persistenceError || null,
      });
    } catch (err) {
      return sendServerError(res, err, 'Failed to synchronize real-time state.');
    }
  });

  // HTTP Realtime Action fallback (same server-authoritative handler as WebSocket)
  app.post('/api/realtime/action', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const fallbackName = String(body.username || req.user!.name || req.user!.email?.split('@')[0] || 'Player');
      const fallbackRating = Number(body.rating || 1200);
      await ensureOnlineSession(uid, fallbackName, fallbackRating, { viaHttp: true });

      const result = await processPlayerRealtimeMessage(uid, body);
      const queueEntry = matchmakingQueue.find((q) => q.uid === uid);
      const queueLabel = queueEntry
        ? `${queueEntry.timeControl.toUpperCase()} ${Math.floor(queueEntry.initialSeconds / 60)}+${queueEntry.incrementSeconds}`
        : null;

      return res.json({
        ok: true,
        events: result.events,
        game: result.game || null,
        players: getOnlinePlayersSnapshot(),
        inQueue: Boolean(queueEntry),
        queueLabel,
      });
    } catch (err) {
      return sendServerError(res, err, 'Failed to process match action.');
    }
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

  // Ensure unmatched /api/* routes and Express middleware errors always return JSON (never HTML)
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      return sendServerError(res, err, 'Match server request failed.');
    }
    return next(err);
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
          const fallbackName = String(msg.username || decoded.name || decoded.email?.split('@')[0] || 'Player').slice(0, 32);
          const fallbackRating = Number(msg.rating || 1200);

          socketToUid.set(ws, uid);
          const session = await ensureOnlineSession(uid, fallbackName, fallbackRating, { ws });

          ws.send(JSON.stringify({ type: 'authenticated', uid, username: session.username, rating: session.rating }));
          broadcastOnlinePlayers();
          return;
        }

        const uid = socketToUid.get(ws);
        if (!uid) {
          ws.send(JSON.stringify({ type: 'error', error: 'Authenticate socket first.' }));
          return;
        }
        if (!onlinePlayers.has(uid)) return;

        await processPlayerRealtimeMessage(uid, msg, ws);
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
      const hasRecentHttp = Boolean(session.httpLastSeen && Date.now() - session.httpLastSeen < 35000);
      if (session.sockets.size === 0 && !hasRecentHttp) {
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

  // 25s WebSocket keepalive + stale HTTP session reaper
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

    const now = Date.now();
    let pruned = false;
    for (const [uid, sess] of onlinePlayers.entries()) {
      if (sess.sockets.size === 0 && (!sess.httpLastSeen || now - sess.httpLastSeen > 35000)) {
        onlinePlayers.delete(uid);
        const qIdx = matchmakingQueue.findIndex((q) => q.uid === uid);
        if (qIdx !== -1) matchmakingQueue.splice(qIdx, 1);
        pruned = true;
      }
    }
    if (pruned) {
      broadcastOnlinePlayers();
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
