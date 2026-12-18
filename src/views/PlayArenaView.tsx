import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { Chess, PieceSymbol } from 'chess.js';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { ChessBoard } from '../components/ChessBoard';
import { EvalBar } from '../components/EvalBar';
import { ChessGame, TimeControlCategory } from '../types/chess';
import {
  analyzeGameMoves,
  BotProfile,
  CHESS_BOTS,
  computeMaterialInfo,
  detectOpening,
  evaluatePositionCp,
  findBestMove,
  GameAccuracyReport,
} from '../lib/chessEngine';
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
  Cpu,
  MessageSquare,
  Lightbulb,
  Undo2,
  BarChart3,
  Copy,
  Check,
  RefreshCw,
} from 'lucide-react';
import { playCaptureSound, playCheckSound, playGameEndSound, playMoveSound } from '../lib/sound';

const TIME_PRESETS: Array<{
  label: string;
  category: TimeControlCategory;
  initialSeconds: number;
  incrementSeconds: number;
}> = [
  { label: '3+0 Blitz', category: 'blitz', initialSeconds: 180, incrementSeconds: 0 },
  { label: '3+2 Blitz', category: 'blitz', initialSeconds: 180, incrementSeconds: 2 },
  { label: '5+0 Blitz', category: 'blitz', initialSeconds: 300, incrementSeconds: 0 },
  { label: '10+0 Rapid', category: 'rapid', initialSeconds: 600, incrementSeconds: 0 },
  { label: '15+10 Rapid', category: 'rapid', initialSeconds: 900, incrementSeconds: 10 },
  { label: '30+0 Classical', category: 'classical', initialSeconds: 1800, incrementSeconds: 0 },
];

const PIECE_UNICODE: Record<PieceSymbol, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped > 0 && clamped < 20000) {
    const totalTenths = Math.floor(clamped / 100);
    const secs = Math.floor(totalTenths / 10);
    const tenths = totalTenths % 10;
    return `00:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  const totalSeconds = Math.max(0, Math.ceil(clamped / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getLastMoveFromHistory(moves: string[]): { from: string; to: string } | null {
  if (!moves || moves.length === 0) return null;
  const c = new Chess();
  let last: { from: string; to: string } | null = null;
  for (const san of moves) {
    try {
      const m = c.move(san);
      if (m) last = { from: m.from, to: m.to };
    } catch {
      break;
    }
  }
  return last;
}

const MaterialStrip: React.FC<{ captured: PieceSymbol[]; advantage: number }> = ({
  captured,
  advantage,
}) => {
  if (captured.length === 0 && advantage <= 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-stone-400">
      <span className="tracking-tighter leading-none">
        {captured.map((p, idx) => (
          <span key={`${p}-${idx}`}>{PIECE_UNICODE[p]}</span>
        ))}
      </span>
      {advantage > 0 && (
        <span className="font-mono font-semibold tabular-nums text-[11px] text-emerald-600 dark:text-emerald-400">
          +{advantage}
        </span>
      )}
    </span>
  );
};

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
    clearSocketError,
    joinQueue,
    leaveQueue,
    joinGameRoom,
    clearActiveGame,
    sendMove,
    resignGame,
    offerDraw,
    acceptDraw,
    declineDraw,
    sendChatMessage,
  } = useSocket();

  const [lobbyTab, setLobbyTab] = useState<'online' | 'bot' | 'analysis' | 'review'>('online');
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(2); // 5+0 Blitz default
  const [waitingGames, setWaitingGames] = useState<ChessGame[]>([]);
  const [recentGames, setRecentGames] = useState<ChessGame[]>([]);
  const [flipped, setFlipped] = useState(false);

  // Completed game review + accuracy analysis
  const [reviewGame, setReviewGame] = useState<ChessGame | null>(null);
  const [reviewPly, setReviewPly] = useState<number>(0);
  const [accuracyReport, setAccuracyReport] = useState<GameAccuracyReport | null>(null);
  const [analyzingReview, setAnalyzingReview] = useState(false);

  // Live Match Side Panel Tabs & Chat
  const [sideTab, setSideTab] = useState<'moves' | 'chat'>('moves');
  const [chatDraft, setChatDraft] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Play vs Engine Bot state
  const [selectedBot, setSelectedBot] = useState<BotProfile>(CHESS_BOTS[1]);
  const [botColorChoice, setBotColorChoice] = useState<'w' | 'b' | 'random'>('w');
  const [botActive, setBotActive] = useState(false);
  const [botUserColor, setBotUserColor] = useState<'w' | 'b'>('w');
  const [botChess, setBotChess] = useState(() => new Chess());
  const [botMoves, setBotMoves] = useState<string[]>([]);
  const [botLastMove, setBotLastMove] = useState<{ from: string; to: string } | null>(null);
  const [botStatusText, setBotStatusText] = useState<string | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [botHintArrow, setBotHintArrow] = useState<{ from: string; to: string } | null>(null);
  const [botWhiteMs, setBotWhiteMs] = useState(300000);
  const [botBlackMs, setBotBlackMs] = useState(300000);
  const [botIncrementSec, setBotIncrementSec] = useState(0);
  const botClockRef = useRef<{ whiteMs: number; blackMs: number; at: number }>({
    whiteMs: 300000,
    blackMs: 300000,
    at: Date.now(),
  });

  // Analysis Board state
  const [analysisMode, setAnalysisMode] = useState(false);
  const [analysisChess, setAnalysisChess] = useState(() => new Chess());
  const [analysisMoves, setAnalysisMoves] = useState<string[]>([]);
  const [analysisLastMove, setAnalysisLastMove] = useState<{ from: string; to: string } | null>(null);
  const [showBestMoveArrow, setShowBestMoveArrow] = useState(true);
  const [showEvalBar, setShowEvalBar] = useState(true);
  const [copiedType, setCopiedType] = useState<'fen' | 'pgn' | null>(null);

  // Live clock display interpolation (anchored to timestamp to prevent drift)
  const [displayWhiteMs, setDisplayWhiteMs] = useState(300000);
  const [displayBlackMs, setDisplayBlackMs] = useState(300000);
  const clockAnchorRef = useRef<{ whiteMs: number; blackMs: number; at: number }>({
    whiteMs: 300000,
    blackMs: 300000,
    at: Date.now(),
  });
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
    const q = query(collection(db, 'games'), where('status', '==', 'waiting'), limit(20));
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
        setActionError(err.message || 'Unable to sync open tables.');
      }
    );
    return unsub;
  }, []);

  // Watch waiting game doc in Firestore so host immediately detects when an opponent joins
  useEffect(() => {
    if (!activeGame || activeGame.status !== 'waiting') return;
    const unsub = onSnapshot(
      doc(db, 'games', activeGame.id),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as ChessGame;
        if (d.status === 'active' && d.blackId) {
          joinGameRoom(d.id, d);
        }
      },
      () => {}
    );
    return unsub;
  }, [activeGame?.id, activeGame?.status]);

  // Load recent completed games for Game Review
  useEffect(() => {
    let active = true;
    async function loadRecent() {
      try {
        const q = query(collection(db, 'games'), where('status', '==', 'completed'), limit(20));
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
    clockAnchorRef.current = {
      whiteMs: activeGame.whiteTimeMs,
      blackMs: activeGame.blackTimeMs,
      at: Date.now(),
    };
    setDisplayWhiteMs(activeGame.whiteTimeMs);
    setDisplayBlackMs(activeGame.blackTimeMs);
  }, [activeGame]);

  useEffect(() => {
    if (!activeGame || activeGame.status !== 'active' || (activeGame.moves?.length || 0) === 0) return;
    const timer = setInterval(() => {
      const elapsed = Math.max(0, Date.now() - clockAnchorRef.current.at);
      if (activeGame.turn === 'w') {
        setDisplayWhiteMs(Math.max(0, clockAnchorRef.current.whiteMs - elapsed));
        setDisplayBlackMs(clockAnchorRef.current.blackMs);
      } else {
        setDisplayWhiteMs(clockAnchorRef.current.whiteMs);
        setDisplayBlackMs(Math.max(0, clockAnchorRef.current.blackMs - elapsed));
      }
    }, 200);
    return () => clearInterval(timer);
  }, [activeGame?.id, activeGame?.status, activeGame?.turn, activeGame?.moves?.length]);

  // Bot match live countdown clock (ticks smoothly after Move 1)
  useEffect(() => {
    if (!botActive || botStatusText || botMoves.length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.max(0, now - botClockRef.current.at);
      const turn = botChess.turn();
      if (turn === 'w') {
        const rem = Math.max(0, botClockRef.current.whiteMs - elapsed);
        setBotWhiteMs(rem);
        if (rem <= 0) {
          playGameEndSound(soundEnabled);
          setBotStatusText(botUserColor === 'w' ? `${selectedBot.name} wins on time` : 'You win on time!');
        }
      } else {
        const rem = Math.max(0, botClockRef.current.blackMs - elapsed);
        setBotBlackMs(rem);
        if (rem <= 0) {
          playGameEndSound(soundEnabled);
          setBotStatusText(botUserColor === 'b' ? `${selectedBot.name} wins on time` : 'You win on time!');
        }
      }
    }, 200);
    return () => clearInterval(timer);
  }, [botActive, botStatusText, botMoves.length, botChess, botUserColor, selectedBot.name, soundEnabled]);

  useEffect(() => {
    if (sideTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeGame?.chatMessages?.length, sideTab]);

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

  // Keyboard navigation in Review / Analysis
  useEffect(() => {
    const showingReviewPanel = Boolean(reviewGame || activeGame?.status === 'completed');
    if (!showingReviewPanel) return;

    const handleKey = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      const total = reviewedPosition?.totalMoves || 0;
      if (e.key === 'ArrowLeft') setReviewPly((p) => Math.max(0, p - 1));
      else if (e.key === 'ArrowRight') setReviewPly((p) => Math.min(total, p + 1));
      else if (e.key === 'Home') setReviewPly(0);
      else if (e.key === 'End') setReviewPly(total);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [reviewGame, activeGame?.status, reviewedPosition?.totalMoves]);

  // Active FEN + Moves depending on mode
  const showingLiveGame = Boolean(activeGame);
  const showingReview = !showingLiveGame && Boolean(reviewGame);
  const showingBotGame = !showingLiveGame && !showingReview && botActive;
  const showingBoardWorkspace = showingLiveGame || showingReview || showingBotGame || analysisMode;

  const displayedMoves = useMemo(() => {
    if (showingLiveGame && activeGame) return activeGame.moves || [];
    if (showingReview && reviewGame) return reviewGame.moves || [];
    if (showingBotGame) return botMoves;
    return analysisMoves;
  }, [showingLiveGame, activeGame, showingReview, reviewGame, showingBotGame, botMoves, analysisMoves]);

  const displayedFen = useMemo(() => {
    if (showingLiveGame && activeGame) {
      return activeGame.status === 'completed' && reviewedPosition ? reviewedPosition.fen : activeGame.fen;
    }
    if (showingReview && reviewedPosition) return reviewedPosition.fen;
    if (showingBotGame) return botChess.fen();
    return analysisChess.fen();
  }, [showingLiveGame, activeGame, reviewedPosition, showingReview, showingBotGame, botChess, analysisChess]);

  const liveLastMove = useMemo(() => {
    if (!activeGame) return null;
    if (activeGame.status === 'completed' && reviewedPosition) return reviewedPosition.lastMove;
    return getLastMoveFromHistory(activeGame.moves || []);
  }, [activeGame, reviewedPosition]);

  const openingInfo = useMemo(() => detectOpening(displayedMoves), [displayedMoves]);
  const materialInfo = useMemo(() => computeMaterialInfo(displayedFen), [displayedFen]);

  // Engine evaluation for Analysis Lab & Review (depth-2 suggestion + live score)
  const engineEval = useMemo(() => {
    if (showingLiveGame && activeGame?.status !== 'completed') return null;
    if (!showingBoardWorkspace) return null;
    const c = new Chess(displayedFen);
    if (c.isGameOver()) {
      return {
        evalCp: evaluatePositionCp(c),
        mateIn: null,
        suggestion: null,
      };
    }
    if (analysisMode || showingReview || activeGame?.status === 'completed') {
      const best = findBestMove(displayedFen, 2, 0);
      return {
        evalCp: best ? best.evalCp : evaluatePositionCp(c),
        mateIn: best?.mateIn ?? null,
        suggestion: best ? { from: best.from, to: best.to } : null,
      };
    }
    return {
      evalCp: evaluatePositionCp(c),
      mateIn: null,
      suggestion: null,
    };
  }, [showingBoardWorkspace, showingLiveGame, activeGame?.status, analysisMode, showingReview, displayedFen]);

  // --- Bot Match Runner ---
  const triggerBotTurnIfNeeded = (nextChess: Chess, userSide: 'w' | 'b', bot: BotProfile) => {
    if (nextChess.isGameOver() || nextChess.turn() === userSide) return;
    setBotThinking(true);
    setTimeout(() => {
      const now = Date.now();
      const botColor = userSide === 'w' ? 'b' : 'w';
      const hadMoves = nextChess.history().length > 0;
      const elapsed = hadMoves ? Math.max(0, now - botClockRef.current.at) : 0;

      if (botColor === 'w') {
        const rem = Math.max(0, botClockRef.current.whiteMs - elapsed);
        if (hadMoves && rem <= 0) {
          botClockRef.current = { ...botClockRef.current, whiteMs: 0, at: now };
          setBotWhiteMs(0);
          playGameEndSound(soundEnabled);
          setBotStatusText('You win on time!');
          setBotThinking(false);
          return;
        }
        botClockRef.current = {
          whiteMs: rem + (hadMoves ? botIncrementSec * 1000 : 0),
          blackMs: botClockRef.current.blackMs,
          at: now,
        };
        setBotWhiteMs(botClockRef.current.whiteMs);
      } else {
        const rem = Math.max(0, botClockRef.current.blackMs - elapsed);
        if (hadMoves && rem <= 0) {
          botClockRef.current = { ...botClockRef.current, blackMs: 0, at: now };
          setBotBlackMs(0);
          playGameEndSound(soundEnabled);
          setBotStatusText('You win on time!');
          setBotThinking(false);
          return;
        }
        botClockRef.current = {
          whiteMs: botClockRef.current.whiteMs,
          blackMs: rem + (hadMoves ? botIncrementSec * 1000 : 0),
          at: now,
        };
        setBotBlackMs(botClockRef.current.blackMs);
      }

      const best = findBestMove(nextChess.fen(), bot.depth, bot.randomnessCp);
      if (!best) {
        setBotThinking(false);
        return;
      }
      const afterBot = new Chess(nextChess.fen());
      const m = afterBot.move({
        from: best.from,
        to: best.to,
        promotion: best.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (m) {
        setBotChess(afterBot);
        setBotMoves((prev) => [...prev, m.san]);
        setBotLastMove({ from: m.from, to: m.to });
        if (afterBot.isGameOver()) {
          playGameEndSound(soundEnabled);
          setBotStatusText(
            afterBot.isCheckmate()
              ? `${bot.name} wins by checkmate`
              : afterBot.isStalemate()
                ? 'Drawn by stalemate'
                : 'Game drawn'
          );
        } else if (afterBot.inCheck()) {
          playCheckSound(soundEnabled);
        } else if (m.captured) {
          playCaptureSound(soundEnabled);
        } else {
          playMoveSound(soundEnabled);
        }
      }
      setBotThinking(false);
    }, 520);
  };

  const startBotMatch = (bot: BotProfile = selectedBot) => {
    const resolvedSide: 'w' | 'b' =
      botColorChoice === 'random' ? (Math.random() >= 0.5 ? 'w' : 'b') : botColorChoice;
    const preset = TIME_PRESETS[selectedPresetIdx] || TIME_PRESETS[2];
    const startMs = preset.initialSeconds * 1000;
    const fresh = new Chess();
    setSelectedBot(bot);
    setBotUserColor(resolvedSide);
    setBotChess(fresh);
    setBotMoves([]);
    setBotLastMove(null);
    setBotStatusText(null);
    setBotHintArrow(null);
    setBotIncrementSec(preset.incrementSeconds);
    setBotWhiteMs(startMs);
    setBotBlackMs(startMs);
    botClockRef.current = { whiteMs: startMs, blackMs: startMs, at: Date.now() };
    setBotActive(true);
    setAnalysisMode(false);
    setReviewGame(null);
    setFlipped(false);
    if (resolvedSide === 'b') {
      triggerBotTurnIfNeeded(fresh, 'b', bot);
    }
  };

  const handleBotUserMove = (from: string, to: string, promotion?: string) => {
    if (!botActive || botThinking || botStatusText || botChess.turn() !== botUserColor) return;
    const next = new Chess(botChess.fen());
    const m = next.move({ from, to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    if (!m) return;

    const now = Date.now();
    const hadMoves = botMoves.length > 0;
    const elapsed = hadMoves ? Math.max(0, now - botClockRef.current.at) : 0;
    if (botUserColor === 'w') {
      const rem = Math.max(0, botClockRef.current.whiteMs - elapsed);
      if (hadMoves && rem <= 0) {
        botClockRef.current = { ...botClockRef.current, whiteMs: 0, at: now };
        setBotWhiteMs(0);
        playGameEndSound(soundEnabled);
        setBotStatusText(`${selectedBot.name} wins on time`);
        return;
      }
      const updated = rem + (hadMoves ? botIncrementSec * 1000 : 0);
      botClockRef.current = { whiteMs: updated, blackMs: botClockRef.current.blackMs, at: now };
      setBotWhiteMs(updated);
    } else {
      const rem = Math.max(0, botClockRef.current.blackMs - elapsed);
      if (rem <= 0) {
        botClockRef.current = { ...botClockRef.current, blackMs: 0, at: now };
        setBotBlackMs(0);
        playGameEndSound(soundEnabled);
        setBotStatusText(`${selectedBot.name} wins on time`);
        return;
      }
      const updated = rem + botIncrementSec * 1000;
      botClockRef.current = { whiteMs: botClockRef.current.whiteMs, blackMs: updated, at: now };
      setBotBlackMs(updated);
    }

    setBotChess(next);
    setBotMoves((prev) => [...prev, m.san]);
    setBotLastMove({ from: m.from, to: m.to });
    setBotHintArrow(null);

    if (next.isGameOver()) {
      playGameEndSound(soundEnabled);
      setBotStatusText(
        next.isCheckmate()
          ? 'You win by checkmate!'
          : next.isStalemate()
            ? 'Drawn by stalemate'
            : 'Game drawn'
      );
      return;
    }

    if (next.inCheck()) playCheckSound(soundEnabled);
    else if (m.captured) playCaptureSound(soundEnabled);
    else playMoveSound(soundEnabled);

    triggerBotTurnIfNeeded(next, botUserColor, selectedBot);
  };

  const handleBotTakeback = () => {
    if (botThinking || botMoves.length === 0) return;
    const stepsBack = botChess.turn() === botUserColor && botMoves.length >= 2 ? 2 : 1;
    const keptMoves = botMoves.slice(0, Math.max(0, botMoves.length - stepsBack));
    const rebuilt = new Chess();
    let last: { from: string; to: string } | null = null;
    for (const san of keptMoves) {
      const m = rebuilt.move(san);
      if (m) last = { from: m.from, to: m.to };
    }
    setBotChess(rebuilt);
    setBotMoves(keptMoves);
    setBotLastMove(last);
    setBotStatusText(null);
    setBotHintArrow(null);
  };

  const handleAnalysisMove = (from: string, to: string, promotion?: string) => {
    const next = new Chess(analysisChess.fen());
    const m = next.move({ from, to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    if (!m) return;
    setAnalysisChess(next);
    setAnalysisMoves((prev) => [...prev, m.san]);
    setAnalysisLastMove({ from: m.from, to: m.to });
    if (next.isGameOver()) playGameEndSound(soundEnabled);
    else if (next.inCheck()) playCheckSound(soundEnabled);
    else if (m.captured) playCaptureSound(soundEnabled);
    else playMoveSound(soundEnabled);
  };

  const openGameInAnalysis = (movesToLoad: string[]) => {
    const c = new Chess();
    let last: { from: string; to: string } | null = null;
    for (const san of movesToLoad) {
      try {
        const m = c.move(san);
        if (m) last = { from: m.from, to: m.to };
      } catch {
        break;
      }
    }
    clearActiveGame();
    setReviewGame(null);
    setBotActive(false);
    setAnalysisChess(c);
    setAnalysisMoves(movesToLoad);
    setAnalysisLastMove(last);
    setAnalysisMode(true);
  };

  const runAccuracyReview = (movesToAnalyze: string[]) => {
    if (movesToAnalyze.length === 0) return;
    setAnalyzingReview(true);
    setTimeout(() => {
      const report = analyzeGameMoves(movesToAnalyze);
      setAccuracyReport(report);
      setAnalyzingReview(false);
    }, 30);
  };

  // --- Online Lobby Actions ---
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
      setActionError(err instanceof Error ? err.message : 'Failed to create open match.');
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
    const activeCopy: ChessGame = {
      ...game,
      blackId: firebaseUser.uid,
      blackUsername: playerProfile.username,
      blackRating: playerProfile.rating,
      status: 'active',
      updatedAt: now,
    };

    try {
      await updateDoc(doc(db, 'games', game.id), {
        blackId: firebaseUser.uid,
        blackUsername: playerProfile.username,
        blackRating: playerProfile.rating,
        status: 'active',
        updatedAt: now,
      });
    } catch {
      // Server join_game will also validate and transition waiting -> active atomically
    }

    joinGameRoom(game.id, activeCopy);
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
      setActionError(err instanceof Error ? err.message : 'Failed to send match challenge.');
    }
  };

  const handleCopyText = (type: 'fen' | 'pgn') => {
    const val =
      type === 'fen'
        ? displayedFen
        : (() => {
            const c = new Chess();
            for (const m of displayedMoves) c.move(m);
            return c.pgn() || displayedMoves.join(' ');
          })();
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 1600);
    }).catch(() => {});
  };

  const exitBoardWorkspace = () => {
    clearActiveGame();
    setReviewGame(null);
    setAccuracyReport(null);
    setBotActive(false);
    setAnalysisMode(false);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {(iamError || socketError || actionError) && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex items-start justify-between gap-3 text-sm text-rose-700 dark:text-rose-300">
          <div className="flex items-start gap-3">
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
          {(socketError || actionError) && !iamError && (
            <button
              type="button"
              onClick={() => {
                clearSocketError();
                setActionError(null);
              }}
              className="text-xs font-medium px-2.5 py-1 rounded border border-rose-500/30 hover:bg-rose-500/15 shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {actionNotice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
          {actionNotice}
        </div>
      )}

      {showingBoardWorkspace ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Board + Eval Bar Column */}
          <div className="lg:col-span-7 space-y-3">
            {/* Top Player Bar */}
            {showingLiveGame && activeGame && (
              <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-stone-100 truncate">
                      {orientation === 'w'
                        ? activeGame.blackUsername || 'Waiting for opponent...'
                        : activeGame.whiteUsername}
                    </p>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                      ({orientation === 'w' ? activeGame.blackRating || '—' : activeGame.whiteRating || '—'})
                    </span>
                  </div>
                  <MaterialStrip
                    captured={orientation === 'w' ? materialInfo.blackCaptured : materialInfo.whiteCaptured}
                    advantage={orientation === 'w' ? -materialInfo.whiteAdvantage : materialInfo.whiteAdvantage}
                  />
                </div>
                <div
                  className={`px-3.5 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums transition-colors ${
                    activeGame.status === 'active' && activeGame.turn === (orientation === 'w' ? 'b' : 'w')
                      ? (orientation === 'w' ? displayBlackMs : displayWhiteMs) < 20000
                        ? 'bg-rose-600 text-white'
                        : 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-stone-300'
                  }`}
                >
                  {formatClock(orientation === 'w' ? displayBlackMs : displayWhiteMs)}
                </div>
              </div>
            )}

            {showingBotGame && (() => {
              const topBotColor: 'w' | 'b' = flipped ? botUserColor : botUserColor === 'w' ? 'b' : 'w';
              const topClockMs = topBotColor === 'w' ? botWhiteMs : botBlackMs;
              const topActive = !botStatusText && botMoves.length > 0 && botChess.turn() === topBotColor;
              return (
                <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                        {flipped ? (playerProfile?.username || 'You') : `${selectedBot.name} (${selectedBot.rating})`}
                      </span>
                      {botThinking && topBotColor !== botUserColor && (
                        <span className="text-xs text-slate-500 dark:text-stone-400">· thinking</span>
                      )}
                    </div>
                    <MaterialStrip
                      captured={topBotColor === 'w' ? materialInfo.whiteCaptured : materialInfo.blackCaptured}
                      advantage={topBotColor === 'w' ? materialInfo.whiteAdvantage : -materialInfo.whiteAdvantage}
                    />
                  </div>
                  <div
                    className={`px-3.5 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums transition-colors ${
                      topActive
                        ? topClockMs < 20000
                          ? 'bg-rose-600 text-white'
                          : 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-stone-300'
                    }`}
                  >
                    {formatClock(topClockMs)}
                  </div>
                </div>
              );
            })()}

            {(showingReview || (analysisMode && !showingBotGame && !showingLiveGame)) && (
              <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
                <div className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                  {showingReview && reviewGame
                    ? `${reviewGame.whiteUsername} vs ${reviewGame.blackUsername}`
                    : 'Interactive Analysis Board'}
                </div>
                <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {showingReview && reviewGame
                    ? `${reviewGame.result} · ${reviewGame.termination || 'completed'}`
                    : `${displayedMoves.length} plies`}
                </span>
              </div>
            )}

            {/* Eval Bar + Chessboard Row */}
            <div className="flex items-stretch justify-center gap-3">
              {showEvalBar && engineEval && (
                <EvalBar
                  evalCp={engineEval.evalCp}
                  mateIn={engineEval.mateIn}
                  orientation={showingBotGame ? (flipped ? (botUserColor === 'w' ? 'b' : 'w') : botUserColor) : orientation}
                />
              )}
              <div className="flex-1 min-w-0">
                {showingLiveGame && activeGame && (
                  <ChessBoard
                    fen={displayedFen}
                    orientation={orientation}
                    interactive={activeGame.status === 'active' && Boolean(myColor)}
                    allowedColor={myColor}
                    allowPremove={activeGame.status === 'active' && Boolean(myColor)}
                    boardTheme={boardTheme}
                    lastMove={liveLastMove}
                    suggestedMove={
                      activeGame.status === 'completed' && showBestMoveArrow ? engineEval?.suggestion : null
                    }
                    onMove={(from, to, promotion) => sendMove(activeGame.id, from, to, promotion)}
                  />
                )}

                {showingReview && reviewGame && reviewedPosition && (
                  <ChessBoard
                    fen={reviewedPosition.fen}
                    orientation={flipped ? 'b' : 'w'}
                    interactive={false}
                    boardTheme={boardTheme}
                    lastMove={reviewedPosition.lastMove}
                    suggestedMove={showBestMoveArrow ? engineEval?.suggestion : null}
                  />
                )}

                {showingBotGame && (
                  <ChessBoard
                    fen={botChess.fen()}
                    orientation={flipped ? (botUserColor === 'w' ? 'b' : 'w') : botUserColor}
                    interactive={!botThinking && !botStatusText}
                    allowedColor={botUserColor}
                    boardTheme={boardTheme}
                    lastMove={botLastMove}
                    suggestedMove={botHintArrow}
                    onMove={handleBotUserMove}
                  />
                )}

                {analysisMode && !showingLiveGame && !showingReview && !showingBotGame && (
                  <ChessBoard
                    fen={analysisChess.fen()}
                    orientation={flipped ? 'b' : 'w'}
                    interactive={!analysisChess.isGameOver()}
                    allowedColor="both"
                    boardTheme={boardTheme}
                    lastMove={analysisLastMove}
                    suggestedMove={showBestMoveArrow ? engineEval?.suggestion : null}
                    onMove={handleAnalysisMove}
                  />
                )}
              </div>
            </div>

            {/* Bottom Player Bar */}
            {showingLiveGame && activeGame && (
              <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-stone-100 truncate">
                      {orientation === 'w'
                        ? activeGame.whiteUsername
                        : activeGame.blackUsername || 'Waiting for opponent...'}
                    </p>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                      ({orientation === 'w' ? activeGame.whiteRating || '—' : activeGame.blackRating || '—'})
                    </span>
                  </div>
                  <MaterialStrip
                    captured={orientation === 'w' ? materialInfo.whiteCaptured : materialInfo.blackCaptured}
                    advantage={orientation === 'w' ? materialInfo.whiteAdvantage : -materialInfo.whiteAdvantage}
                  />
                </div>
                <div
                  className={`px-3.5 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums transition-colors ${
                    activeGame.status === 'active' && activeGame.turn === orientation
                      ? (orientation === 'w' ? displayWhiteMs : displayBlackMs) < 20000
                        ? 'bg-rose-600 text-white'
                        : 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-stone-300'
                  }`}
                >
                  {formatClock(orientation === 'w' ? displayWhiteMs : displayBlackMs)}
                </div>
              </div>
            )}

            {showingBotGame && (() => {
              const bottomBotColor: 'w' | 'b' = flipped ? (botUserColor === 'w' ? 'b' : 'w') : botUserColor;
              const bottomClockMs = bottomBotColor === 'w' ? botWhiteMs : botBlackMs;
              const bottomActive = !botStatusText && botMoves.length > 0 && botChess.turn() === bottomBotColor;
              return (
                <div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
                  <div className="space-y-0.5">
                    <span className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                      {flipped ? `${selectedBot.name} (${selectedBot.rating})` : (playerProfile?.username || 'You')}
                    </span>
                    <MaterialStrip
                      captured={bottomBotColor === 'w' ? materialInfo.whiteCaptured : materialInfo.blackCaptured}
                      advantage={bottomBotColor === 'w' ? materialInfo.whiteAdvantage : -materialInfo.whiteAdvantage}
                    />
                  </div>
                  <div
                    className={`px-3.5 py-1.5 rounded-lg font-mono text-lg font-semibold tabular-nums transition-colors ${
                      bottomActive
                        ? bottomClockMs < 20000
                          ? 'bg-rose-600 text-white'
                          : 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-stone-300'
                    }`}
                  >
                    {formatClock(bottomClockMs)}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Right Side Panel: Opening, Moves / Chat, Engine Review & Controls */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-stone-100 truncate">
                  {showingLiveGame
                    ? `${activeGame?.timeControl.toUpperCase()} ${Math.floor((activeGame?.initialSeconds || 300) / 60)}+${activeGame?.incrementSeconds || 0}`
                    : showingReview
                      ? 'Match Review'
                      : showingBotGame
                        ? `vs ${selectedBot.name}`
                        : 'Analysis Lab'}
                </h2>
                {openingInfo ? (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                    {openingInfo.eco} · {openingInfo.name}
                  </p>
                ) : ((showingLiveGame && activeGame?.status === 'active') || (showingBotGame && !botStatusText)) &&
                  displayedMoves.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-stone-400 mt-0.5">
                    Clock starts after White&apos;s first move
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {(analysisMode || showingReview || activeGame?.status === 'completed') && (
                  <button
                    type="button"
                    onClick={() => setShowBestMoveArrow((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
                      showBestMoveArrow
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-stone-400'
                    }`}
                    title="Toggle engine best-move arrow"
                  >
                    Arrow
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-stone-300"
                  title="Flip board"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={exitBoardWorkspace}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium whitespace-nowrap"
                >
                  Lobby
                </button>
              </div>
            </div>

            {/* Live Match Status & Turn Banner */}
            {showingLiveGame && activeGame && activeGame.status !== 'completed' && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
                  activeGame.status === 'waiting'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : myColor && activeGame.turn === myColor
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#141311] text-slate-600 dark:text-stone-300'
                }`}
              >
                <span>
                  {activeGame.status === 'waiting'
                    ? 'Waiting for an opponent to join this table...'
                    : (activeGame.moves?.length || 0) === 0
                      ? myColor === 'w'
                        ? 'Match live! Make White’s opening move to start the clock.'
                        : `Match live! Waiting for ${activeGame.whiteUsername} (White) to open.`
                      : myColor
                        ? activeGame.turn === myColor
                          ? 'Your turn to move'
                          : `Waiting for ${activeGame.turn === 'w' ? activeGame.whiteUsername : activeGame.blackUsername}`
                        : `${activeGame.turn === 'w' ? 'White' : 'Black'} to move`}
                </span>
                <span className="font-mono text-[11px] uppercase opacity-80">
                  {activeGame.status}
                </span>
              </div>
            )}

            {/* Completed Live Match / Bot Match Banner */}
            {showingLiveGame && activeGame?.status === 'completed' && (
              <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                    Match Complete · {activeGame.result}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-stone-300 mt-1">
                    {(activeGame.termination || 'completed').replace(/_/g, ' ')}
                    {activeGame.winnerId
                      ? ` · Winner: ${activeGame.winnerId === activeGame.whiteId ? activeGame.whiteUsername : activeGame.blackUsername}`
                      : ' · Drawn game'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearActiveGame();
                      joinQueue(activeGame.timeControl, activeGame.initialSeconds, activeGame.incrementSeconds);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    New Match
                  </button>
                  <button
                    type="button"
                    onClick={() => openGameInAnalysis(activeGame.moves || [])}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium whitespace-nowrap"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    Analyze Game
                  </button>
                </div>
              </div>
            )}

            {showingBotGame && botStatusText && (
              <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                  {botStatusText}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openGameInAnalysis(botMoves)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium whitespace-nowrap"
                  >
                    Analyze
                  </button>
                  <button
                    type="button"
                    onClick={() => startBotMatch(selectedBot)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Rematch
                  </button>
                </div>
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
                  <span className="text-xs font-medium text-slate-800 dark:text-stone-200">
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

            {/* Live Match Tab Switcher (Moves | Chat) */}
            {showingLiveGame && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setSideTab('moves')}
                  className={`flex-1 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    sideTab === 'moves'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                      : 'text-slate-600 dark:text-stone-400'
                  }`}
                >
                  Move List ({displayedMoves.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('chat')}
                  className={`flex-1 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                    sideTab === 'chat'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                      : 'text-slate-600 dark:text-stone-400'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Match Chat ({activeGame?.chatMessages?.length || 0})
                </button>
              </div>
            )}

            {/* Move History OR Match Chat */}
            {showingLiveGame && sideTab === 'chat' ? (
              <div className="space-y-3">
                <div className="h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#141311] p-3 space-y-2 text-xs">
                  {(!activeGame?.chatMessages || activeGame.chatMessages.length === 0) ? (
                    <p className="text-slate-400 dark:text-stone-500">
                      Say hello or send GG to your opponent.
                    </p>
                  ) : (
                    activeGame.chatMessages.map((cm) => (
                      <div key={cm.id} className="leading-relaxed">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          {cm.username}:{' '}
                        </span>
                        <span className="text-slate-700 dark:text-stone-200">{cm.text}</span>
                      </div>
                    ))
                  )}
                  <div ref={chatEndRef} />
                </div>

                {myColor && (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {['Good luck!', 'Nice move!', 'GG!'].map((phrase) => (
                        <button
                          key={phrase}
                          type="button"
                          onClick={() => activeGame && sendChatMessage(activeGame.id, phrase)}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-emerald-500 text-[11px] font-medium"
                        >
                          {phrase}
                        </button>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!activeGame || !chatDraft.trim()) return;
                        sendChatMessage(activeGame.id, chatDraft.trim());
                        setChatDraft('');
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                        placeholder="Send match message..."
                        maxLength={200}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-transparent text-xs focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="submit"
                        className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        Send
                      </button>
                    </form>
                  </>
                )}
              </div>
            ) : (
              <div>
                {!showingLiveGame && (
                  <h3 className="text-xs font-medium text-slate-500 dark:text-stone-400 mb-2">
                    Move History
                  </h3>
                )}
                <div className="h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#141311] p-3 font-mono text-xs tabular-nums">
                  {displayedMoves.length === 0 ? (
                    <p className="text-slate-400 dark:text-stone-500 font-sans">
                      No moves played yet.
                    </p>
                  ) : (
                    (() => {
                      const pairs: Array<{ num: number; w: string; b?: string; wIdx: number; bIdx?: number }> = [];
                      for (let i = 0; i < displayedMoves.length; i += 2) {
                        pairs.push({
                          num: Math.floor(i / 2) + 1,
                          w: displayedMoves[i],
                          b: displayedMoves[i + 1],
                          wIdx: i + 1,
                          bIdx: displayedMoves[i + 1] ? i + 2 : undefined,
                        });
                      }
                      return (
                        <div className="space-y-1">
                          {pairs.map((row) => (
                            <div key={row.num} className="grid grid-cols-12 gap-2 py-0.5">
                              <span className="col-span-2 text-slate-400 dark:text-stone-500">{row.num}.</span>
                              <button
                                type="button"
                                onClick={() =>
                                  (showingReview || activeGame?.status === 'completed') && setReviewPly(row.wIdx)
                                }
                                className={`col-span-5 text-left px-1 rounded ${
                                  (showingReview || activeGame?.status === 'completed') && reviewPly === row.wIdx
                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold'
                                    : ''
                                }`}
                              >
                                {row.w}
                              </button>
                              {row.b && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    (showingReview || activeGame?.status === 'completed') &&
                                    row.bIdx &&
                                    setReviewPly(row.bIdx)
                                  }
                                  className={`col-span-5 text-left px-1 rounded ${
                                    (showingReview || activeGame?.status === 'completed') && reviewPly === row.bIdx
                                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold'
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
                    })()
                  )}
                </div>
              </div>
            )}

            {/* Review Scrubber + Accuracy Analyzer */}
            {(showingReview || activeGame?.status === 'completed') && reviewedPosition && (
              <div className="space-y-4">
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
                    title="Previous move (Left Arrow)"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-3 text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                    {reviewPly} / {reviewedPosition.totalMoves}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReviewPly((p) => Math.min(reviewedPosition.totalMoves, p + 1))}
                    className="p-2 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    title="Next move (Right Arrow)"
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

                {!accuracyReport ? (
                  <button
                    type="button"
                    disabled={analyzingReview || reviewedPosition.totalMoves === 0}
                    onClick={() => runAccuracyReview(reviewedPosition.moves)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <BarChart3 className="w-4 h-4" />
                    {analyzingReview ? 'Evaluating moves...' : 'Run Engine Accuracy Report'}
                  </button>
                ) : (
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#141311] space-y-3">
                    <div className="grid grid-cols-2 gap-4 text-center">
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-stone-400">White Accuracy</p>
                        <p className="text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
                          {accuracyReport.whiteAccuracy}%
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-stone-400 mt-0.5 tabular-nums">
                          {accuracyReport.whiteCounts.Best} best · {accuracyReport.whiteCounts.Mistake} mistakes · {accuracyReport.whiteCounts.Blunder} blunders
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-stone-400">Black Accuracy</p>
                        <p className="text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
                          {accuracyReport.blackAccuracy}%
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-stone-400 mt-0.5 tabular-nums">
                          {accuracyReport.blackCounts.Best} best · {accuracyReport.blackCounts.Mistake} mistakes · {accuracyReport.blackCounts.Blunder} blunders
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Live Match Action Controls */}
            {showingLiveGame && activeGame?.status === 'waiting' && activeGame.whiteId === firebaseUser?.uid && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await updateDoc(doc(db, 'games', activeGame.id), {
                      status: 'aborted',
                      termination: 'aborted',
                      updatedAt: new Date().toISOString(),
                    });
                  } catch {
                    // Proceed back to lobby even if already aborted
                  }
                  clearActiveGame();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
              >
                Cancel Waiting Table
              </button>
            )}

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

            {/* Bot Match Action Controls */}
            {showingBotGame && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={botThinking || botMoves.length === 0}
                  onClick={handleBotTakeback}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium disabled:opacity-50"
                >
                  <Undo2 className="w-4 h-4" />
                  Takeback
                </button>
                <button
                  type="button"
                  disabled={botThinking || Boolean(botStatusText) || botChess.turn() !== botUserColor}
                  onClick={() => {
                    const best = findBestMove(botChess.fen(), 2, 0);
                    if (best) setBotHintArrow({ from: best.from, to: best.to });
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium disabled:opacity-50"
                >
                  <Lightbulb className="w-4 h-4 text-amber-500" />
                  Hint
                </button>
                {!botStatusText && (
                  <button
                    type="button"
                    onClick={() => {
                      playGameEndSound(soundEnabled);
                      setBotStatusText(`Resigned vs ${selectedBot.name}`);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium"
                  >
                    <Flag className="w-4 h-4" />
                    Resign
                  </button>
                )}
              </div>
            )}

            {/* Analysis Board Controls */}
            {analysisMode && !showingLiveGame && !showingReview && !showingBotGame && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={analysisMoves.length === 0}
                    onClick={() => {
                      const next = new Chess();
                      const kept = analysisMoves.slice(0, -1);
                      let last: { from: string; to: string } | null = null;
                      for (const san of kept) {
                        const m = next.move(san);
                        if (m) last = { from: m.from, to: m.to };
                      }
                      setAnalysisChess(next);
                      setAnalysisMoves(kept);
                      setAnalysisLastMove(last);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium disabled:opacity-50"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Step Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEvalBar((v) => !v)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    {showEvalBar ? 'Hide Eval' : 'Show Eval'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyText('fen')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium"
                  >
                    {copiedType === 'fen' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy FEN
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyText('pgn')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium"
                  >
                    {copiedType === 'pgn' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy PGN
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAnalysisChess(new Chess());
                    setAnalysisMoves([]);
                    setAnalysisLastMove(null);
                  }}
                  className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  Reset Board
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Arena Lobby Mode */
        <div className="space-y-6">
          {/* Lobby Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-stone-100">
                Play Arena
              </h1>
              <p className="text-sm text-slate-600 dark:text-stone-400 mt-1">
                Compete in rated matches, challenge engine opponents, or study variations with real-time evaluation.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              {(
                [
                  { id: 'online', label: 'Online Play' },
                  { id: 'bot', label: 'Play vs Engine' },
                  { id: 'analysis', label: 'Analysis Lab' },
                  { id: 'review', label: 'Game Review' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'analysis') {
                      setAnalysisMode(true);
                    } else {
                      setLobbyTab(tab.id);
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    lobbyTab === tab.id
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                      : 'text-slate-600 dark:text-stone-400 hover:text-slate-900 dark:hover:text-stone-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {lobbyTab === 'online' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left: Matchmaking & Open Tables */}
              <div className="lg:col-span-7 space-y-6">
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900 dark:text-stone-100">
                        Rated Matchmaking
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-stone-400 mt-0.5">
                        Supports drag-and-drop moves, premoves, live clocks, and in-match chat.
                      </p>
                    </div>
                    <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                      {connected
                        ? 'Live arena ready'
                        : firebaseUser
                          ? 'Connecting to arena...'
                          : 'Sign in to play rated'}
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
                            ? 'border-emerald-500 bg-emerald-500/10 text-slate-900 dark:text-stone-100'
                            : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 mb-1">
                          <Clock className="w-4 h-4" />
                          <span className="text-xs font-medium capitalize">{preset.category}</span>
                        </div>
                        <p className="text-base font-mono font-semibold tabular-nums">{preset.label}</p>
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-3 pt-1">
                    {!inQueue ? (
                      <button
                        type="button"
                        disabled={!firebaseUser || !firebaseUser.emailVerified || !connected}
                        onClick={() => {
                          const p = TIME_PRESETS[selectedPresetIdx];
                          joinQueue(p.category, p.initialSeconds, p.incrementSeconds);
                        }}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <Search className="w-4 h-4" />
                        Find Online Opponent
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={leaveQueue}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                      >
                        Searching ({queueLabel}) · Cancel
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={!firebaseUser || !firebaseUser.emailVerified}
                      onClick={handleCreateOpenChallenge}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Swords className="w-4 h-4" />
                      Create Open Table
                    </button>

                    <button
                      type="button"
                      onClick={() => setLobbyTab('bot')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <Cpu className="w-4 h-4" />
                      Play vs Engine
                    </button>
                  </div>
                </div>

                {/* Open Waiting Games */}
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-4">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-stone-100">
                    Open Match Tables
                  </h2>
                  {waitingGames.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-stone-400">
                      No open match tables right now. Create one above or challenge an online player on the right.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                      {waitingGames.map((g) => (
                        <div key={g.id} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-stone-100">
                              {g.whiteUsername}{' '}
                              <span className="text-xs font-mono tabular-nums text-slate-500">
                                ({g.whiteRating || 1200})
                              </span>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-stone-400 font-mono tabular-nums">
                              {g.timeControl} · {Math.floor(g.initialSeconds / 60)}+{g.incrementSeconds}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleJoinOpenGame(g)}
                            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                          >
                            {g.whiteId === firebaseUser?.uid ? 'Enter Table' : 'Join Match'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Connected Players & Quick Bot Card */}
              <div className="lg:col-span-5 space-y-6">
                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-stone-100">
                      Online Players
                    </h2>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                      {onlinePlayers.length} connected
                    </span>
                  </div>
                  {onlinePlayers.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-stone-400">
                      No other players are currently connected.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                      {onlinePlayers.map((p) => (
                        <div key={p.uid} className="py-2.5 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-stone-100">
                              {p.username}
                              {p.uid === firebaseUser?.uid && (
                                <span className="ml-2 text-xs text-slate-400">(You)</span>
                              )}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-stone-400 font-mono tabular-nums">
                              {p.rating} · {p.status.replace('_', ' ')}
                            </p>
                          </div>
                          {firebaseUser && p.uid !== firebaseUser.uid && p.status === 'idle' && (
                            <button
                              type="button"
                              onClick={() => handleChallengePlayer(p.uid, p.username)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:border-emerald-500 text-xs font-medium"
                            >
                              Challenge
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-stone-100">
                      Completed Matches
                    </h2>
                    <button
                      type="button"
                      onClick={() => setLobbyTab('review')}
                      className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                    >
                      Open Game Review
                    </button>
                  </div>
                  {recentGames.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-stone-400">
                      No completed matches have been recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                      {recentGames.slice(0, 5).map((g) => (
                        <div key={g.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-stone-100">
                              {g.whiteUsername} vs {g.blackUsername}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-stone-400 font-mono tabular-nums">
                              {g.result} · {g.timeControl} · {g.moves?.length || 0} moves
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewGame(g);
                              setAccuracyReport(null);
                              setReviewPly(g.moves?.length || 0);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:border-emerald-500 text-xs font-medium"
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

          {lobbyTab === 'bot' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {CHESS_BOTS.map((bot) => {
                  const active = selectedBot.id === bot.id;
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      onClick={() => setSelectedBot(bot)}
                      className={`p-5 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] hover:border-slate-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                          {bot.title}
                        </span>
                        <span className="text-xs font-mono font-semibold tabular-nums text-slate-600 dark:text-stone-300">
                          {bot.rating}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-stone-100">
                        {bot.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-stone-400 mt-2 leading-relaxed">
                        {bot.tagline}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-5">
                <div>
                  <p className="text-xs text-slate-500 dark:text-stone-400">Selected Engine</p>
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-stone-100 mt-0.5">
                    {selectedBot.name} · {selectedBot.rating}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-stone-400 mt-1">
                    {selectedBot.tagline}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-700 dark:text-stone-300 mb-2">
                    Play as
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'w', label: 'White' },
                        { id: 'random', label: 'Random' },
                        { id: 'b', label: 'Black' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBotColorChoice(opt.id)}
                        className={`py-2 rounded-lg border text-xs font-medium transition-colors ${
                          botColorChoice === opt.id
                            ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-zinc-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => startBotMatch(selectedBot)}
                  className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
                >
                  Start Engine Match
                </button>
                <p className="text-[11px] text-slate-500 dark:text-stone-400">
                  Practice games vs Engine include takebacks, tactical hints, and full post-game analysis without affecting human ratings.
                </p>
              </div>
            </div>
          )}

          {lobbyTab === 'review' && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-stone-100">
                    Completed Matches & Accuracy Review
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-stone-400">
                    Inspect any completed game move-by-move with engine evaluation and blunder detection.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAnalysisMode(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Open Empty Analysis Board
                </button>
              </div>

              {recentGames.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-stone-400 py-8 text-center">
                  No completed online matches have been recorded yet. Finish an online match or challenge an Engine opponent first.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {recentGames.map((g) => (
                    <div key={g.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                          {g.whiteUsername} vs {g.blackUsername}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-stone-400 font-mono tabular-nums mt-0.5">
                          Result: {g.result} · {g.timeControl} · {g.moves?.length || 0} moves
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReviewGame(g);
                          setAccuracyReport(null);
                          setReviewPly(g.moves?.length || 0);
                        }}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        Review Game
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
