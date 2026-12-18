import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Chess } from 'chess.js';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { ChessBoard } from '../components/ChessBoard';
import { ChessGame, TimeControlCategory } from '../types/chess';
import {
  Clock,
  Flag,
  Handshake,
  RotateCw,
  ChevronsLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Swords,
  Search,
  AlertCircle,
  BookOpen,
} from 'lucide-react';
import { playCaptureSound, playCheckSound, playGameEndSound, playMoveSound } from '../lib/sound';

const TIME_PRESETS: Array<{
  label: string;
  category: TimeControlCategory;
  initialSeconds: number;
  incrementSeconds: number;
}> = [
  { label: '3+2 Blitz', category: 'blitz', initialSeconds: 180, incrementSeconds: 2 },
  { label: '5+0 Blitz', category: 'blitz', initialSeconds: 300, incrementSeconds: 0 },
  { label: '10+0 Rapid', category: 'rapid', initialSeconds: 600, incrementSeconds: 0 },
  { label: '15+10 Rapid', category: 'rapid', initialSeconds: 900, incrementSeconds: 10 },
  { label: '30+0 Classical', category: 'classical', initialSeconds: 1800, incrementSeconds: 0 },
];

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const PlayArenaView: React.FC<{ initialGameId?: string | null }> = ({ initialGameId }) => {
  const { firebaseUser, playerProfile, boardTheme, soundEnabled } = useAuth();
  const {
    connected,
    onlinePlayers,
    inQueue,
    queueLabel,
    activeGame,
    iamError,
    socketError,
    joinQueue,
    leaveQueue,
    joinGameRoom,
    clearActiveGame,
    sendMove,
    resignGame,
    offerDraw,
    acceptDraw,
    declineDraw,
  } = useSocket();

  const [selectedPresetIdx, setSelectedPresetIdx] = useState(1);
  const [waitingGames, setWaitingGames] = useState<ChessGame[]>([]);
  const [recentGames, setRecentGames] = useState<ChessGame[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [reviewGame, setReviewGame] = useState<ChessGame | null>(null);
  const [reviewPly, setReviewPly] = useState<number>(0);

  // Local Pass & Play / Analysis Board (explicitly separated from online multiplayer)
  const [localMode, setLocalMode] = useState(false);
  const [localChess, setLocalChess] = useState(() => new Chess());
  const [localMoves, setLocalMoves] = useState<string[]>([]);
  const [localLastMove, setLocalLastMove] = useState<{ from: string; to: string } | null>(null);

  // Live clock display interpolation
  const [displayWhiteMs, setDisplayWhiteMs] = useState(300000);
  const [displayBlackMs, setDisplayBlackMs] = useState(300000);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Load initialGameId if navigated from invitation/tournament
  useEffect(() => {
    if (initialGameId && firebaseUser?.emailVerified) {
      joinGameRoom(initialGameId);
    }
  }, [initialGameId, firebaseUser?.emailVerified]);

  // Listen to open waiting games in Firestore
  useEffect(() => {
    const q = query(
      collection(db, 'games'),
      where('status', '==', 'waiting'),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ChessGame)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          .slice(0, 15);
        setWaitingGames(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'games');
      }
    );
    return unsub;
  }, []);

  // Load recent completed games for Game Review
  useEffect(() => {
    let active = true;
    async function loadRecent() {
      try {
        const q = query(
          collection(db, 'games'),
          where('status', '==', 'completed'),
          limit(20)
        );
        const snap = await getDocs(q);
        if (active) {
          const list = snap.docs
            .map((d) => d.data() as ChessGame)
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
            .slice(0, 12);
          setRecentGames(list);
        }
      } catch {
        // Empty state if unavailable
      }
    }
    loadRecent();
    return () => {
      active = false;
    };
  }, [activeGame?.status]);

  // Sync local display clocks from server game state
  useEffect(() => {
    if (!activeGame) return;
    setDisplayWhiteMs(activeGame.whiteTimeMs);
    setDisplayBlackMs(activeGame.blackTimeMs);
  }, [activeGame]);

  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active' || (activeGame.moves?.length || 0) === 0) return;
    const timer = setInterval(() => {
      if (activeGame.turn === 'w') {
        setDisplayWhiteMs((prev) => Math.max(0, prev - 1000));
      } else {
        setDisplayBlackMs((prev) => Math.max(0, prev - 1000));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeGame?.id, activeGame?.status, activeGame?.turn, activeGame?.moves?.length]);

  const myColor: 'w' | 'b' | null = useMemo(() => {
    if (!activeGame || !firebaseUser) return null;
    if (activeGame.whiteId === firebaseUser.uid) return 'w';
    if (activeGame.blackId === firebaseUser.uid) return 'b';
    return null;
  }, [activeGame, firebaseUser]);

  const orientation: 'w' | 'b' = useMemo(() => {
    const base = myColor === 'b' ? 'b' : 'w';
    if (!flipped) return base;
    return base === 'w' ? 'b' : 'w';
  }, [myColor, flipped]);

  // Review board FEN computation
  const reviewedPosition = useMemo(() => {
    const target = reviewGame || (activeGame?.status === 'completed' ? activeGame : null);
    if (!target) return null;
    const c = new Chess();
    const moves = target.moves || [];
    const maxPly = Math.min(reviewPly, moves.length);
    let last: { from: string; to: string } | null = null;
    for (let i = 0; i < maxPly; i++) {
      const m = c.move(moves[i]);
      if (m) last = { from: m.from, to: m.to };
    }
    return { fen: c.fen(), lastMove: last, totalMoves: moves.length, moves };
  }, [reviewGame, activeGame, reviewPly]);

  useEffect(() => {
    if (activeGame?.status === 'completed') {
      setReviewPly(activeGame.moves?.length || 0);
    }
  }, [activeGame?.status, activeGame?.moves?.length]);

  const handleCreateOpenChallenge = async () => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setActionError('Sign in with a verified email account to create an open match.');
      return;
    }
    setActionError(null);
    const preset = TIME_PRESETS[selectedPresetIdx];
    const gameId = `g_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const chess = new Chess();

    const newGame: ChessGame = {
      id: gameId,
      whiteId: firebaseUser.uid,
      whiteUsername: playerProfile.username,
      whiteRating: playerProfile.rating,
      blackId: '',
      blackUsername: '',
      timeControl: preset.category,
      initialSeconds: preset.initialSeconds,
      incrementSeconds: preset.incrementSeconds,
      fen: chess.fen(),
      pgn: '',
      moves: [],
      turn: 'w',
      status: 'waiting',
      result: '*',
      winnerId: '',
      termination: '',
      whiteTimeMs: preset.initialSeconds * 1000,
      blackTimeMs: preset.initialSeconds * 1000,
      drawOfferBy: '',
      rewardsProcessed: false,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'games', gameId), newGame);
      joinGameRoom(gameId, newGame);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `games/${gameId}`);
    }
  };

  const handleJoinOpenGame = async (game: ChessGame) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setActionError('Sign in with a verified email account to join a match.');
      return;
    }
    if (game.whiteId === firebaseUser.uid) {
      joinGameRoom(game.id, game);
      return;
    }
    setActionError(null);
    const now = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'games', game.id), {
        blackId: firebaseUser.uid,
        blackUsername: playerProfile.username,
        blackRating: playerProfile.rating,
        status: 'active',
        updatedAt: now,
      });
      joinGameRoom(game.id, {
        ...game,
        blackId: firebaseUser.uid,
        blackUsername: playerProfile.username,
        blackRating: playerProfile.rating,
        status: 'active',
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `games/${game.id}`);
    }
  };

  const handleChallengePlayer = async (targetUid: string, targetUsername: string) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setActionError('Sign in with a verified email account to challenge players.');
      return;
    }
    if (targetUid === firebaseUser.uid) return;
    setActionError(null);
    setActionNotice(null);
    const preset = TIME_PRESETS[selectedPresetIdx];
    const inviteId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'match_invitations', inviteId), {
        id: inviteId,
        type: 'match',
        fromUid: firebaseUser.uid,
        fromUsername: playerProfile.username,
        toUid: targetUid,
        toUsername: targetUsername,
        timeControl: preset.category,
        initialSeconds: preset.initialSeconds,
        incrementSeconds: preset.incrementSeconds,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      const notifId = `notif_${inviteId}`;
      await setDoc(doc(db, 'notifications', notifId), {
        id: notifId,
        uid: targetUid,
        type: 'match_invite',
        title: `Match Challenge from ${playerProfile.username}`,
        message: `${playerProfile.username} challenged you to ${preset.label}.`,
        linkTab: 'social',
        referenceId: inviteId,
        read: false,
        createdAt: now,
      });
      setActionNotice(`Match challenge (${preset.label}) sent to ${targetUsername}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `match_invitations/${inviteId}`);
    }
  };

  // Handle local practice move
  const handleLocalMove = (from: string, to: string, promotion?: string) => {
    const next = new Chess(localChess.fen());
    const m = next.move({ from, to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    if (!m) return;
    setLocalChess(next);
    setLocalMoves((prev) => [...prev, m.san]);
    setLocalLastMove({ from: m.from, to: m.to });
    if (next.isGameOver()) playGameEndSound(soundEnabled);
    else if (next.inCheck()) playCheckSound(soundEnabled);
    else if (m.captured) playCaptureSound(soundEnabled);
    else playMoveSound(soundEnabled);
  };

  // Determine which board view is active
  const showingLiveGame = Boolean(activeGame);
  const showingReview = !showingLiveGame && Boolean(reviewGame);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {(iamError || socketError || actionError) && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex items-start gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">{iamError || socketError || actionError}</p>
            {iamError && (
              <p className="text-xs mt-1 opacity-85">
                Live match gameplay continues on the server, while saving permanent ratings and Blitz rewards requires Cloud IAM role roles/datastore.user on your Firebase project.
              </p>
            )}
          </div>
        </div>
      )}

      {actionNotice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
          {actionNotice}
        </div>
      )}

      {/* Active Game / Review / Local Board Layout */}
      {(showingLiveGame || showingReview || localMode) ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Board Column */}
          <div className="lg:col-span-7 space-y-3">
            {showingLiveGame && activeGame && (
              <>
                {/* Top Player Bar */}
                <div className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {orientation === 'w' ? (activeGame.blackUsername || 'Waiting for opponent...') : activeGame.whiteUsername}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                      Rating {orientation === 'w' ? (activeGame.blackRating || '—') : (activeGame.whiteRating || '—')}
                    </p>
                  </div>
                  <div
                    className={`px-3 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums ${
                      activeGame.status === 'active' && activeGame.turn === (orientation === 'w' ? 'b' : 'w')
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200'
                    }`}
                  >
                    {formatClock(orientation === 'w' ? displayBlackMs : displayWhiteMs)}
                  </div>
                </div>

                {/* Chessboard */}
                <ChessBoard
                  fen={
                    activeGame.status === 'completed' && reviewedPosition
                      ? reviewedPosition.fen
                      : activeGame.fen
                  }
                  orientation={orientation}
                  interactive={activeGame.status === 'active' && Boolean(myColor)}
                  allowedColor={myColor}
                  boardTheme={boardTheme}
                  lastMove={activeGame.status === 'completed' && reviewedPosition ? reviewedPosition.lastMove : null}
                  onMove={(from, to, promotion) => sendMove(activeGame.id, from, to, promotion)}
                />

                {/* Bottom Player Bar */}
                <div className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {orientation === 'w' ? activeGame.whiteUsername : (activeGame.blackUsername || 'Waiting for opponent...')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                      Rating {orientation === 'w' ? (activeGame.whiteRating || '—') : (activeGame.blackRating || '—')}
                    </p>
                  </div>
                  <div
                    className={`px-3 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums ${
                      activeGame.status === 'active' && activeGame.turn === orientation
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200'
                    }`}
                  >
                    {formatClock(orientation === 'w' ? displayWhiteMs : displayBlackMs)}
                  </div>
                </div>
              </>
            )}

            {showingReview && reviewGame && reviewedPosition && (
              <>
                <div className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <div className="text-sm font-semibold">
                    Review: {reviewGame.whiteUsername} vs {reviewGame.blackUsername}
                  </div>
                  <span className="text-xs font-mono text-amber-600 dark:text-amber-500">
                    Result: {reviewGame.result} ({reviewGame.termination})
                  </span>
                </div>
                <ChessBoard
                  fen={reviewedPosition.fen}
                  orientation={flipped ? 'b' : 'w'}
                  interactive={false}
                  boardTheme={boardTheme}
                  lastMove={reviewedPosition.lastMove}
                />
              </>
            )}

            {localMode && !showingLiveGame && !showingReview && (
              <>
                <div className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      Local Analysis & Pass-and-Play Board
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      Offline practice board — does not affect ratings or rewards
                    </p>
                  </div>
                  <span className="text-xs font-mono px-2.5 py-1 rounded bg-slate-100 dark:bg-zinc-800">
                    {localChess.isCheckmate()
                      ? 'Checkmate'
                      : localChess.isStalemate()
                        ? 'Stalemate'
                        : localChess.isDraw()
                          ? 'Draw'
                          : localChess.turn() === 'w'
                            ? 'White to move'
                            : 'Black to move'}
                  </span>
                </div>
                <ChessBoard
                  fen={localChess.fen()}
                  orientation={flipped ? 'b' : 'w'}
                  interactive={!localChess.isGameOver()}
                  allowedColor="both"
                  boardTheme={boardTheme}
                  lastMove={localLastMove}
                  onMove={handleLocalMove}
                />
              </>
            )}
          </div>

          {/* Side Panel: Controls & Move History */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
                  {showingLiveGame
                    ? `${activeGame?.timeControl.toUpperCase()} Match`
                    : showingReview
                      ? 'Game Review'
                      : 'Local Analysis Board'}
                </h2>
                {showingLiveGame && activeGame && (
                  <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
                    {Math.floor(activeGame.initialSeconds / 60)}+{activeGame.incrementSeconds} · {activeGame.status}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
                  title="Flip board"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearActiveGame();
                    setReviewGame(null);
                    setLocalMode(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium"
                >
                  Back to Lobby
                </button>
              </div>
            </div>

            {/* Live Game Status Banner */}
            {showingLiveGame && activeGame?.status === 'completed' && (
              <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30">
                <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Match Complete · {activeGame.result}
                </p>
                <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1">
                  Termination: {(activeGame.termination || 'completed').replace(/_/g, ' ')}
                  {activeGame.winnerId
                    ? ` · Winner: ${activeGame.winnerId === activeGame.whiteId ? activeGame.whiteUsername : activeGame.blackUsername}`
                    : ' · Drawn game'}
                </p>
              </div>
            )}

            {/* Incoming Draw Offer */}
            {showingLiveGame &&
              activeGame?.status === 'active' &&
              activeGame.drawOfferBy &&
              firebaseUser &&
              activeGame.drawOfferBy !== firebaseUser.uid &&
              myColor && (
                <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                    Opponent offered a draw.
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => acceptDraw(activeGame.id)}
                      className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => declineDraw(activeGame.id)}
                      className="px-3 py-1.5 rounded border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              )}

            {/* Move History */}
            <div>
              <h3 className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">
                Move History
              </h3>
              <div className="h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 font-mono text-xs tabular-nums">
                {(() => {
                  const moves = showingLiveGame
                    ? activeGame?.moves || []
                    : showingReview
                      ? reviewGame?.moves || []
                      : localMoves;
                  if (moves.length === 0) {
                    return (
                      <p className="text-slate-400 dark:text-zinc-500 font-sans">
                        No moves played yet.
                      </p>
                    );
                  }
                  const pairs: Array<{ num: number; w: string; b?: string; wIdx: number; bIdx?: number }> = [];
                  for (let i = 0; i < moves.length; i += 2) {
                    pairs.push({
                      num: Math.floor(i / 2) + 1,
                      w: moves[i],
                      b: moves[i + 1],
                      wIdx: i + 1,
                      bIdx: moves[i + 1] ? i + 2 : undefined,
                    });
                  }
                  return (
                    <div className="space-y-1">
                      {pairs.map((row) => (
                        <div key={row.num} className="grid grid-cols-12 gap-2 py-0.5">
                          <span className="col-span-2 text-slate-400 dark:text-zinc-500">{row.num}.</span>
                          <button
                            type="button"
                            onClick={() => (showingReview || activeGame?.status === 'completed') && setReviewPly(row.wIdx)}
                            className={`col-span-5 text-left px-1 rounded ${
                              (showingReview || activeGame?.status === 'completed') && reviewPly === row.wIdx
                                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 font-semibold'
                                : ''
                            }`}
                          >
                            {row.w}
                          </button>
                          {row.b && (
                            <button
                              type="button"
                              onClick={() => (showingReview || activeGame?.status === 'completed') && row.bIdx && setReviewPly(row.bIdx)}
                              className={`col-span-5 text-left px-1 rounded ${
                                (showingReview || activeGame?.status === 'completed') && reviewPly === row.bIdx
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 font-semibold'
                                  : ''
                              }`}
                            >
                              {row.b}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Review Navigation */}
            {(showingReview || activeGame?.status === 'completed') && reviewedPosition && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setReviewPly(0)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  title="Start position"
                >
                  <ChevronsLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setReviewPly((p) => Math.max(0, p - 1))}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  title="Previous move"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-3 text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                  {reviewPly} / {reviewedPosition.totalMoves}
                </span>
                <button
                  type="button"
                  onClick={() => setReviewPly((p) => Math.min(reviewedPosition.totalMoves, p + 1))}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  title="Next move"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setReviewPly(reviewedPosition.totalMoves)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  title="Final position"
                >
                  <ChevronsRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Action Buttons */}
            {showingLiveGame && activeGame?.status === 'active' && myColor && (
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => offerDraw(activeGame.id)}
                  disabled={activeGame.drawOfferBy === firebaseUser?.uid}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium disabled:opacity-50"
                >
                  <Handshake className="w-4 h-4" />
                  {activeGame.drawOfferBy === firebaseUser?.uid ? 'Draw Offered' : 'Offer Draw'}
                </button>
                <button
                  type="button"
                  onClick={() => resignGame(activeGame.id)}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium"
                >
                  <Flag className="w-4 h-4" />
                  Resign
                </button>
              </div>
            )}

            {localMode && !showingLiveGame && !showingReview && (
              <button
                type="button"
                onClick={() => {
                  setLocalChess(new Chess());
                  setLocalMoves([]);
                  setLocalLastMove(null);
                }}
                className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
              >
                Reset Analysis Board
              </button>
            )}
          </div>
        </div>
      ) : (
        /* Play Lobby */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Matchmaking & Time Controls */}
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900 dark:text-zinc-100">
                    Play Chess Online
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
                    Select a time control to enter matchmaking or create an open challenge for real players.
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                  {connected ? 'Live server connected' : firebaseUser ? 'Connecting to arena...' : 'Sign in to play online'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {TIME_PRESETS.map((preset, idx) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setSelectedPresetIdx(idx)}
                    className={`p-4 rounded-xl border text-left transition-colors ${
                      selectedPresetIdx === idx
                        ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-zinc-100'
                        : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-amber-600 dark:text-amber-500 mb-1">
                      <Clock className="w-4 h-4" />
                      <span className="text-xs font-medium capitalize">{preset.category}</span>
                    </div>
                    <p className="text-base font-mono font-semibold tabular-nums">{preset.label}</p>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-3 pt-2">
                {!inQueue ? (
                  <button
                    type="button"
                    disabled={!firebaseUser || !firebaseUser.emailVerified || !connected}
                    onClick={() => {
                      const p = TIME_PRESETS[selectedPresetIdx];
                      joinQueue(p.category, p.initialSeconds, p.incrementSeconds);
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
                  >
                    <Search className="w-4 h-4" />
                    Find Online Opponent
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={leaveQueue}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium transition-colors"
                  >
                    Searching ({queueLabel}) · Cancel
                  </button>
                )}

                <button
                  type="button"
                  disabled={!firebaseUser || !firebaseUser.emailVerified}
                  onClick={handleCreateOpenChallenge}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-medium transition-colors disabled:opacity-50"
                >
                  <Swords className="w-4 h-4" />
                  Create Open Table
                </button>

                <button
                  type="button"
                  onClick={() => setLocalMode(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-medium transition-colors"
                >
                  <BookOpen className="w-4 h-4" />
                  Local Analysis Board
                </button>
              </div>
            </div>

            {/* Open Waiting Games */}
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                Open Match Tables
              </h2>
              {waitingGames.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-zinc-400">
                  No open match tables right now. Create one above or join matchmaking to pair with an online player.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {waitingGames.map((g) => (
                    <div key={g.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                          {g.whiteUsername} <span className="text-xs font-mono text-slate-500">({g.whiteRating || 1200})</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                          {g.timeControl} · {Math.floor(g.initialSeconds / 60)}+{g.incrementSeconds}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleJoinOpenGame(g)}
                        className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                      >
                        {g.whiteId === firebaseUser?.uid ? 'Enter Table' : 'Join Match'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Real Connected Players & Recent Games for Review */}
          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                  Online Players
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                  {onlinePlayers.length} connected
                </span>
              </div>
              {onlinePlayers.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-zinc-400">
                  No other players are currently connected.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {onlinePlayers.map((p) => (
                    <div key={p.uid} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                          {p.username}
                          {p.uid === firebaseUser?.uid && (
                            <span className="ml-2 text-xs text-slate-400">(You)</span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                          {p.rating} · {p.status.replace('_', ' ')}
                        </p>
                      </div>
                      {firebaseUser && p.uid !== firebaseUser.uid && p.status === 'idle' && (
                        <button
                          type="button"
                          onClick={() => handleChallengePlayer(p.uid, p.username)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:border-amber-500 text-xs font-medium"
                        >
                          Challenge
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                Completed Matches (Game Review)
              </h2>
              {recentGames.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-zinc-400">
                  No completed matches have been recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {recentGames.map((g) => (
                    <div key={g.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                          {g.whiteUsername} vs {g.blackUsername}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                          {g.result} · {g.timeControl} · {g.moves?.length || 0} moves
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReviewGame(g);
                          setReviewPly(g.moves?.length || 0);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:border-amber-500 text-xs font-medium"
                      >
                        Review
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
