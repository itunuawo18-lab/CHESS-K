import React, { useEffect, useState } from 'react';
import { collection, getCountFromServer, query, where } from 'firebase/firestore';
import { Chess } from 'chess.js';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { AppView } from '../types/chess';
import { ChessBoard } from '../components/ChessBoard';
import { TACTICAL_PUZZLES } from '../lib/puzzles';
import { playCaptureSound, playCheckSound, playGameEndSound, playMoveSound } from '../lib/sound';
import { ArrowRight, Trophy, Users, Target, Zap, CheckCircle2, RotateCcw } from 'lucide-react';

interface HomeViewProps {
  onNavigate: (view: AppView) => void;
}

interface LiveStats {
  players: number;
  games: number;
  clubs: number;
  tournaments: number;
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigate }) => {
  const { firebaseUser, boardTheme, soundEnabled } = useAuth();
  const { onlinePlayers } = useSocket();
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [heroTab, setHeroTab] = useState<'tactic' | 'arena'>('tactic');
  const [heroImgError, setHeroImgError] = useState(false);

  // Interactive Daily Tactic right in the Hero
  const dailyPuzzle = TACTICAL_PUZZLES[5]; // Damiano's Wedge (Mate in 2)
  const [tacticFen, setTacticFen] = useState(dailyPuzzle.fen);
  const [tacticStep, setTacticStep] = useState(0);
  const [tacticStatus, setTacticStatus] = useState<'playing' | 'wrong' | 'solved'>('playing');
  const [tacticLastMove, setTacticLastMove] = useState<{ from: string; to: string } | null>(null);
  const replyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (replyTimerRef.current) clearTimeout(replyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadRealCounts() {
      try {
        const [pSnap, gSnap, cSnap, tSnap] = await Promise.all([
          getCountFromServer(query(collection(db, 'players'), where('rating', '>=', 100))),
          getCountFromServer(query(collection(db, 'games'), where('status', 'in', ['active', 'completed']))),
          getCountFromServer(query(collection(db, 'clubs'), where('isPublic', '==', true))),
          getCountFromServer(query(collection(db, 'tournaments'), where('status', 'in', ['upcoming', 'active', 'completed']))),
        ]);
        if (!active) return;
        setStats({
          players: pSnap.data().count,
          games: gSnap.data().count,
          clubs: cSnap.data().count,
          tournaments: tSnap.data().count,
        });
      } catch {
        if (active) setStats({ players: 0, games: 0, clubs: 0, tournaments: 0 });
      }
    }
    loadRealCounts();
    return () => {
      active = false;
    };
  }, []);

  const handleDailyMove = (from: string, to: string, promotion?: string) => {
    if (tacticStatus !== 'playing') return;
    const expected = dailyPuzzle.solution[tacticStep];
    const playedUci = `${from}${to}${promotion || ''}`.toLowerCase();
    const chess = new Chess(tacticFen);
    const played = chess.move({ from, to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    if (!played) return;

    if (playedUci !== expected && !(chess.isCheckmate() && tacticStep === dailyPuzzle.solution.length - 1)) {
      setTacticStatus('wrong');
      return;
    }

    setTacticFen(chess.fen());
    setTacticLastMove({ from, to });

    if (chess.isCheckmate()) playGameEndSound(soundEnabled);
    else if (chess.inCheck()) playCheckSound(soundEnabled);
    else if (played.captured) playCaptureSound(soundEnabled);
    else playMoveSound(soundEnabled);

    const nextStep = tacticStep + 1;
    if (nextStep >= dailyPuzzle.solution.length || chess.isCheckmate()) {
      setTacticStatus('solved');
      return;
    }

    const replyUci = dailyPuzzle.solution[nextStep];
    setTacticStep(nextStep);
    if (replyTimerRef.current) clearTimeout(replyTimerRef.current);
    replyTimerRef.current = setTimeout(() => {
      replyTimerRef.current = null;
      const replyChess = new Chess(chess.fen());
      const rm = replyChess.move({
        from: replyUci.slice(0, 2),
        to: replyUci.slice(2, 4),
        promotion: replyUci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (rm) {
        setTacticFen(replyChess.fen());
        setTacticLastMove({ from: rm.from, to: rm.to });
        setTacticStep(nextStep + 1);
        if (replyChess.inCheck()) playCheckSound(soundEnabled);
        else playMoveSound(soundEnabled);
      }
    }, 420);
  };

  const resetDailyTactic = () => {
    if (replyTimerRef.current) {
      clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setTacticFen(dailyPuzzle.fen);
    setTacticStep(0);
    setTacticStatus('playing');
    setTacticLastMove(null);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-16">
      {/* Hero Split: Editorial Copy + Interactive Daily Board */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Live Rated Play · Built-In Engine · Tactical Puzzles · Post-Game Accuracy
          </div>
          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 dark:text-stone-50 leading-[1.08] [text-wrap:balance]">
            Play sharper chess, analyze every move, win with precision.
          </h1>
          <p className="text-base text-slate-600 dark:text-stone-400 leading-relaxed max-w-xl">
            Challenge verified players with premoves and synchronized clocks, spar against four engine personalities, inspect instant move accuracy reports, and sharpen tactics in one fast arena.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('play')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Enter Play Arena' : 'Play Online or vs Bot'}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('puzzles')}
              className="px-5 py-3 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-stone-200 hover:bg-slate-100 dark:hover:bg-zinc-900 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              Solve Tactical Puzzles
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => setHeroTab('tactic')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                    heroTab === 'tactic'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                      : 'text-slate-600 dark:text-stone-400'
                  }`}
                >
                  Daily Tactic
                </button>
                <button
                  type="button"
                  onClick={() => setHeroTab('arena')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                    heroTab === 'arena'
                      ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-stone-100 shadow-xs'
                      : 'text-slate-600 dark:text-stone-400'
                  }`}
                >
                  Tournament Hall
                </button>
              </div>
              {heroTab === 'tactic' ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-stone-400 font-mono tabular-nums">
                  <span>{dailyPuzzle.theme}</span>
                  <button
                    type="button"
                    onClick={resetDailyTactic}
                    aria-label="Reset daily tactic"
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-stone-400">
                  Blitz · Rapid · Classical
                </span>
              )}
            </div>

            {heroTab === 'tactic' ? (
              <div className="space-y-3">
                <div className="max-w-[380px] mx-auto">
                  <ChessBoard
                    fen={tacticFen}
                    orientation="w"
                    interactive={tacticStatus === 'playing'}
                    allowedColor="w"
                    boardTheme={boardTheme}
                    lastMove={tacticLastMove}
                    onMove={handleDailyMove}
                  />
                </div>
                <div className="flex items-center justify-between text-xs pt-1">
                  {tacticStatus === 'solved' ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      Solved! {dailyPuzzle.explanation}
                    </span>
                  ) : tacticStatus === 'wrong' ? (
                    <span className="text-rose-600 dark:text-rose-400 font-medium">
                      Not quite — click reset to try White to mate in 2.
                    </span>
                  ) : (
                    <span className="text-slate-600 dark:text-stone-400">
                      {dailyPuzzle.title} · White to play and force checkmate
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('puzzles')}
                    className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline whitespace-nowrap shrink-0 ml-2"
                  >
                    More puzzles
                  </button>
                </div>
              </div>
            ) : (
              <div className="relative h-[340px] sm:h-[380px] rounded-lg overflow-hidden bg-zinc-900">
                {!heroImgError ? (
                  <img
                    src="/src/assets/images/chess_hero_board_1797530323514.jpg"
                    alt="Handcrafted Staunton walnut chessboard prepared for tournament play"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-zinc-400 text-sm">
                    Chess Kingdom Tournament Board
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
                <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between text-xs text-stone-200">
                  <span>Standard Staunton Arena</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('play')}
                    className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    Launch Match
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Real Database Counters Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4 border-y border-slate-200 dark:border-zinc-800 py-8">
        <div>
          <p className="text-xs text-slate-500 dark:text-stone-400 mb-1">Online Now</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
            {onlinePlayers.length}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-stone-400 mb-1">Registered Players</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
            {stats ? stats.players : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-stone-400 mb-1">Recorded Matches</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
            {stats ? stats.games : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-stone-400 mb-1">Active Clubs</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
            {stats ? stats.clubs : '—'}
          </p>
        </div>
        <div className="col-span-2 lg:col-span-1">
          <p className="text-xs text-slate-500 dark:text-stone-400 mb-1">Tournaments</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-stone-100">
            {stats ? stats.tournaments : '—'}
          </p>
        </div>
      </section>

      {/* Core Pillars */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <button
          type="button"
          onClick={() => onNavigate('play')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] hover:border-emerald-500/60 transition-colors"
        >
          <Zap className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-stone-100 mb-2">
            Premoves, Bots & Review
          </h3>
          <p className="text-sm text-slate-600 dark:text-stone-400 leading-relaxed">
            Drag-and-drop live matches with premoves, right-click arrows, 4 engine bots, live evaluation bar, and post-game accuracy grading.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('puzzles')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] hover:border-emerald-500/60 transition-colors"
        >
          <Target className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-stone-100 mb-2">
            Tactical Puzzle Trainer
          </h3>
          <p className="text-sm text-slate-600 dark:text-stone-400 leading-relaxed">
            Build calculation speed across forks, skewers, smothered mates, and decisive promotions with live puzzle rating and streak tracking.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('tournaments')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] hover:border-emerald-500/60 transition-colors"
        >
          <Trophy className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-stone-100 mb-2">
            Leagues & Tournaments
          </h3>
          <p className="text-sm text-slate-600 dark:text-stone-400 leading-relaxed">
            Compete in Swiss, Round-Robin, and Knockout brackets or climb seasonal league divisions with Blitz reward trophies.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('clubs')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#1C1B18] hover:border-emerald-500/60 transition-colors"
        >
          <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-stone-100 mb-2">
            Chess Clubs & Community
          </h3>
          <p className="text-sm text-slate-600 dark:text-stone-400 leading-relaxed">
            Found your own club, assign moderators, host club matches, chat in live games, and follow player leaderboards.
          </p>
        </button>
      </section>
    </div>
  );
};
