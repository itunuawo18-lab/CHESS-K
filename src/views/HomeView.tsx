import React, { useEffect, useState } from 'react';
import { collection, getCountFromServer, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { AppView } from '../types/chess';
import { ArrowRight, Trophy, Users, Shield, Zap } from 'lucide-react';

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
  const { firebaseUser } = useAuth();
  const { onlinePlayers } = useSocket();
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [imgError, setImgError] = useState(false);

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-16">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
          <div className="text-xs font-medium text-amber-600 dark:text-amber-500">
            International Online Chess Arena · Live Rated Matches
          </div>
          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 dark:text-zinc-50 leading-[1.1] [text-wrap:balance]">
            Competitive chess built on verified players and real results.
          </h1>
          <p className="text-base text-slate-600 dark:text-zinc-400 leading-relaxed max-w-xl">
            Play live Blitz, Rapid, and Classical chess with server-validated rules and clocks. Build clubs, compete in seasonal leagues, enter tournaments, and earn Blitz rewards from genuine victories.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => onNavigate(firebaseUser ? 'play' : 'auth')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Enter Play Arena' : 'Create Player Account'}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tournaments')}
              className="px-5 py-3 rounded-lg border border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-900 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              Explore Tournaments
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative h-full min-h-[280px] sm:min-h-[360px] rounded-xl overflow-hidden border border-slate-200 dark:border-zinc-800 bg-zinc-900">
            {!imgError ? (
              <img
                src="/src/assets/images/chess_hero_board_1797530323514.jpg"
                alt="Handcrafted Staunton walnut chessboard prepared for tournament play"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-900 to-zinc-800 text-zinc-400 text-sm">
                Chess Kingdom Tournament Board
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent pointer-events-none" />
            <div className="absolute bottom-5 left-5 right-5 flex items-center justify-between text-xs text-zinc-200">
              <span>Standard Staunton Arena</span>
              <span className="font-mono tabular-nums">Blitz · Rapid · Classical</span>
            </div>
          </div>
        </div>
      </section>

      {/* Real Database Counters Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4 border-y border-slate-200 dark:border-zinc-800 py-8">
        <div>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mb-1">Online Now</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {onlinePlayers.length}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mb-1">Registered Players</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {stats ? stats.players : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mb-1">Recorded Matches</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {stats ? stats.games : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mb-1">Active Clubs</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {stats ? stats.clubs : '—'}
          </p>
        </div>
        <div className="col-span-2 lg:col-span-1">
          <p className="text-xs text-slate-500 dark:text-zinc-400 mb-1">Tournaments</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {stats ? stats.tournaments : '—'}
          </p>
        </div>
      </section>

      {/* Core Pillars */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <button
          type="button"
          onClick={() => onNavigate('play')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500/60 transition-colors"
        >
          <Zap className="w-5 h-5 text-amber-600 dark:text-amber-500 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100 mb-2">
            Authoritative Live Play
          </h3>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
            Real-time WebSocket matchmaking, legal move validation, castling, en passant, promotion, and server-synced game clocks.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('clubs')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500/60 transition-colors"
        >
          <Users className="w-5 h-5 text-amber-600 dark:text-amber-500 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100 mb-2">
            Chess Clubs & Discussions
          </h3>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
            Found your own club, assign moderators, publish club announcements, host club matches, and track member leaderboards.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('leagues')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500/60 transition-colors"
        >
          <Trophy className="w-5 h-5 text-amber-600 dark:text-amber-500 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100 mb-2">
            Leagues & Tournaments
          </h3>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
            Compete in Swiss, Round-Robin, and Knockout brackets or climb seasonal league divisions with promotion and relegation rules.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('awards')}
          className="text-left p-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500/60 transition-colors"
        >
          <Shield className="w-5 h-5 text-amber-600 dark:text-amber-500 mb-4" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100 mb-2">
            Verified Blitz Rewards
          </h3>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
            Earn Blitz reward points and achievement badges exclusively from validated, completed matches with transparent ledger history.
          </p>
        </button>
      </section>
    </div>
  );
};
