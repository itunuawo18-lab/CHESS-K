import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { useAuth } from '../context/AuthContext';
import { ChessBoard } from '../components/ChessBoard';
import { TACTICAL_PUZZLES, ChessPuzzle } from '../lib/puzzles';
import { playCaptureSound, playCheckSound, playGameEndSound, playMoveSound } from '../lib/sound';
import { Lightbulb, RotateCcw, ArrowRight, CheckCircle2, XCircle, Target } from 'lucide-react';

interface PuzzleStats {
  rating: number;
  streak: number;
  bestStreak: number;
  solvedIds: string[];
}

const STORAGE_KEY = 'ck_puzzle_stats';

function loadStats(): PuzzleStats {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        rating: Number(parsed.rating || 1000),
        streak: Number(parsed.streak || 0),
        bestStreak: Number(parsed.bestStreak || 0),
        solvedIds: Array.isArray(parsed.solvedIds) ? parsed.solvedIds : [],
      };
    }
  } catch {
    // Fallback to initial stats
  }
  return { rating: 1000, streak: 0, bestStreak: 0, solvedIds: [] };
}

export const PuzzlesView: React.FC = () => {
  const { boardTheme, soundEnabled } = useAuth();
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | ChessPuzzle['difficulty']>('All');
  const [puzzleIdx, setPuzzleIdx] = useState(0);
  const [stats, setStats] = useState<PuzzleStats>(() => loadStats());

  const filteredPuzzles = useMemo(() => {
    if (difficultyFilter === 'All') return TACTICAL_PUZZLES;
    return TACTICAL_PUZZLES.filter((p) => p.difficulty === difficultyFilter);
  }, [difficultyFilter]);

  const currentPuzzle = filteredPuzzles[puzzleIdx % filteredPuzzles.length] || TACTICAL_PUZZLES[0];

  const [fen, setFen] = useState(currentPuzzle.fen);
  const [stepIdx, setStepIdx] = useState(0);
  const [status, setStatus] = useState<'playing' | 'wrong' | 'solved'>('playing');
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const replyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (replyTimerRef.current) {
      clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setFen(currentPuzzle.fen);
    setStepIdx(0);
    setStatus('playing');
    setLastMove(null);
    setHintLevel(0);
    return () => {
      if (replyTimerRef.current) {
        clearTimeout(replyTimerRef.current);
        replyTimerRef.current = null;
      }
    };
  }, [currentPuzzle.id]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
    } catch {
      // Ignore storage quota errors
    }
  }, [stats]);

  const sideToMove = useMemo(() => {
    try {
      return new Chess(currentPuzzle.fen).turn();
    } catch {
      return 'w' as const;
    }
  }, [currentPuzzle.fen]);

  const handlePuzzleMove = (from: string, to: string, promotion?: string) => {
    if (status !== 'playing') return;
    const expectedUci = currentPuzzle.solution[stepIdx];
    const playedUci = `${from}${to}${promotion || ''}`.toLowerCase();

    const chess = new Chess(fen);
    const played = chess.move({ from, to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    if (!played) return;

    // Check against expected move (or checkmate if it's an immediate checkmate!)
    const isExactMatch = playedUci === expectedUci.toLowerCase();
    const isAltCheckmate = chess.isCheckmate() && stepIdx === currentPuzzle.solution.length - 1;

    if (!isExactMatch && !isAltCheckmate) {
      setStatus('wrong');
      setStats((prev) => ({
        ...prev,
        rating: Math.max(400, prev.rating - 14),
        streak: 0,
      }));
      return;
    }

    setFen(chess.fen());
    setLastMove({ from, to });
    setHintLevel(0);

    if (chess.isCheckmate()) {
      playGameEndSound(soundEnabled);
    } else if (chess.inCheck()) {
      playCheckSound(soundEnabled);
    } else if (played.captured) {
      playCaptureSound(soundEnabled);
    } else {
      playMoveSound(soundEnabled);
    }

    const nextStep = stepIdx + 1;
    if (nextStep >= currentPuzzle.solution.length || chess.isCheckmate()) {
      setStatus('solved');
      const alreadySolved = stats.solvedIds.includes(currentPuzzle.id);
      setStats((prev) => {
        const nextStreak = prev.streak + 1;
        return {
          rating: alreadySolved ? prev.rating : prev.rating + 18,
          streak: nextStreak,
          bestStreak: Math.max(prev.bestStreak, nextStreak),
          solvedIds: alreadySolved ? prev.solvedIds : [...prev.solvedIds, currentPuzzle.id],
        };
      });
      return;
    }

    // Play automatic opponent reply after realistic pause
    const replyUci = currentPuzzle.solution[nextStep];
    setStepIdx(nextStep);
    if (replyTimerRef.current) clearTimeout(replyTimerRef.current);
    replyTimerRef.current = setTimeout(() => {
      replyTimerRef.current = null;
      const nextChess = new Chess(chess.fen());
      const replyMove = nextChess.move({
        from: replyUci.slice(0, 2),
        to: replyUci.slice(2, 4),
        promotion: replyUci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (replyMove) {
        setFen(nextChess.fen());
        setLastMove({ from: replyMove.from, to: replyMove.to });
        setStepIdx(nextStep + 1);
        if (nextChess.inCheck()) playCheckSound(soundEnabled);
        else if (replyMove.captured) playCaptureSound(soundEnabled);
        else playMoveSound(soundEnabled);
      }
    }, 450);
  };

  const resetCurrentPuzzle = () => {
    if (replyTimerRef.current) {
      clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setFen(currentPuzzle.fen);
    setStepIdx(0);
    setStatus('playing');
    setLastMove(null);
    setHintLevel(0);
  };

  const nextPuzzle = () => {
    setPuzzleIdx((idx) => (idx + 1) % filteredPuzzles.length);
  };

  const activeTargetUci = currentPuzzle.solution[stepIdx] || '';
  const hintSquare = hintLevel >= 1 && activeTargetUci ? activeTargetUci.slice(0, 2) : null;
  const suggestedMove =
    hintLevel >= 2 && activeTargetUci
      ? { from: activeTargetUci.slice(0, 2), to: activeTargetUci.slice(2, 4) }
      : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-stone-100">
            Tactical Puzzles
          </h1>
          <p className="text-sm text-slate-600 dark:text-stone-400 mt-1">
            Sharpen pattern recognition with forced checkmates, forks, skewers, and endgame tactics.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
          {(['All', 'Beginner', 'Intermediate', 'Advanced'] as const).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => {
                setDifficultyFilter(level);
                setPuzzleIdx(0);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                difficultyFilter === level
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                  : 'text-slate-600 dark:text-stone-400 hover:text-slate-900 dark:hover:text-stone-100'
              }`}
            >
              {level}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split: Board & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18]">
            <div className="flex items-center gap-2.5">
              <Target className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                {sideToMove === 'w' ? 'White to move' : 'Black to move'}
              </span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
              {currentPuzzle.theme} · Rated {currentPuzzle.rating}
            </div>
          </div>

          <ChessBoard
            fen={fen}
            orientation={sideToMove}
            interactive={status === 'playing'}
            allowedColor={sideToMove}
            boardTheme={boardTheme}
            lastMove={lastMove}
            hintSquare={hintSquare}
            suggestedMove={suggestedMove}
            onMove={handlePuzzleMove}
          />
        </div>

        <div className="lg:col-span-5 space-y-5">
          {/* Puzzle Performance Card */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-5">
            <div className="grid grid-cols-3 gap-4 border-b border-slate-200 dark:border-zinc-800 pb-5">
              <div>
                <p className="text-xs text-slate-500 dark:text-stone-400">Puzzle Rating</p>
                <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
                  {stats.rating}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-stone-400">Current Streak</p>
                <p className="text-2xl font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {stats.streak}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-stone-400">Solved</p>
                <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
                  {stats.solvedIds.length}/{TACTICAL_PUZZLES.length}
                </p>
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-stone-400 mb-1">
                {currentPuzzle.difficulty} · Puzzle {(puzzleIdx % filteredPuzzles.length) + 1} of {filteredPuzzles.length}
              </div>
              <h2 className="text-xl font-semibold text-slate-900 dark:text-stone-100">
                {currentPuzzle.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-stone-400 mt-1">
                Find the strongest tactical continuation. Drag and drop or click squares to move.
              </p>
            </div>

            {status === 'solved' && (
              <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4" />
                  Puzzle Solved
                </div>
                <p className="text-xs text-slate-700 dark:text-stone-300 leading-relaxed">
                  {currentPuzzle.explanation}
                </p>
              </div>
            )}

            {status === 'wrong' && (
              <div className="p-4 rounded-lg border border-rose-500/30 bg-rose-500/10 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
                  <XCircle className="w-4 h-4" />
                  Not the sharpest continuation
                </div>
                <p className="text-xs text-slate-700 dark:text-stone-300">
                  Look for forcing checks, captures, or undefended pieces, then try again.
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              {status === 'playing' && (
                <button
                  type="button"
                  onClick={() => setHintLevel((h) => (h < 2 ? ((h + 1) as 0 | 1 | 2) : 2))}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium whitespace-nowrap"
                >
                  <Lightbulb className="w-4 h-4 text-amber-500" />
                  {hintLevel === 0 ? 'Hint Piece' : hintLevel === 1 ? 'Show Arrow' : 'Hint Shown'}
                </button>
              )}
              <button
                type="button"
                onClick={resetCurrentPuzzle}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-medium whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Retry
              </button>
              <button
                type="button"
                onClick={nextPuzzle}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                Next Puzzle
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Puzzle Selector List */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-stone-100">
              Puzzle Set ({filteredPuzzles.length})
            </h3>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-zinc-800">
              {filteredPuzzles.map((p, idx) => {
                const isSolved = stats.solvedIds.includes(p.id);
                const isActive = p.id === currentPuzzle.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPuzzleIdx(idx)}
                    className={`w-full py-2.5 px-2 flex items-center justify-between text-left transition-colors rounded ${
                      isActive
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'hover:bg-slate-100 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{p.title}</p>
                      <p className="text-[11px] text-slate-500 dark:text-stone-400">
                        {p.theme} · {p.difficulty}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                      <span>{p.rating}</span>
                      {isSolved && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
