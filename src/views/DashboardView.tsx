import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import {
  AppView,
  ChessGame,
  ClubMember,
  NotificationItem,
  PlayerAward,
  RewardTransaction,
  TournamentPlayer,
} from '../types/chess';
import { Award, Coins, Trophy, Users, Bell, ArrowRight } from 'lucide-react';

interface DashboardViewProps {
  onNavigate: (view: AppView, gameId?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const { firebaseUser, playerProfile } = useAuth();
  const [recentGames, setRecentGames] = useState<ChessGame[]>([]);
  const [awards, setAwards] = useState<PlayerAward[]>([]);
  const [clubs, setClubs] = useState<ClubMember[]>([]);
  const [tournaments, setTournaments] = useState<TournamentPlayer[]>([]);
  const [transactions, setTransactions] = useState<RewardTransaction[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    const uid = firebaseUser.uid;
    let active = true;

    async function loadDashboard() {
      setLoading(true);
      try {
        const [wSnap, bSnap, awSnap, clSnap, trSnap, txSnap, nfSnap] = await Promise.all([
          getDocs(query(collection(db, 'games'), where('whiteId', '==', uid), limit(10))),
          getDocs(query(collection(db, 'games'), where('blackId', '==', uid), limit(10))),
          getDocs(query(collection(db, 'player_awards'), where('uid', '==', uid), limit(20))),
          getDocs(query(collection(db, 'club_members'), where('uid', '==', uid), limit(20))),
          getDocs(query(collection(db, 'tournament_players'), where('uid', '==', uid), limit(20))),
          getDocs(query(collection(db, 'reward_transactions'), where('uid', '==', uid), limit(25))),
          getDocs(query(collection(db, 'notifications'), where('uid', '==', uid), limit(20))),
        ]);

        if (!active) return;

        const mergedGames = new Map<string, ChessGame>();
        wSnap.docs.forEach((d) => mergedGames.set(d.id, d.data() as ChessGame));
        bSnap.docs.forEach((d) => mergedGames.set(d.id, d.data() as ChessGame));
        const sortedGames = Array.from(mergedGames.values()).sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt)
        );

        const sortedTx = txSnap.docs
          .map((d) => d.data() as RewardTransaction)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 15);
        const sortedNotifs = nfSnap.docs
          .map((d) => d.data() as NotificationItem)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 10);

        setRecentGames(sortedGames.slice(0, 10));
        setAwards(awSnap.docs.map((d) => d.data() as PlayerAward));
        setClubs(clSnap.docs.map((d) => d.data() as ClubMember));
        setTournaments(trSnap.docs.map((d) => d.data() as TournamentPlayer));
        setTransactions(sortedTx);
        setNotifications(sortedNotifs);
      } catch {
        // Empty states remain if no records or composite index pending
      } finally {
        if (active) setLoading(false);
      }
    }

    loadDashboard();
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  if (!firebaseUser) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-semibold">Sign in to view your Player Dashboard</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400">
          Your ratings, match records, Blitz rewards, clubs, and tournament standings are tied to your verified account.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium"
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-zinc-100">
            {playerProfile?.username || firebaseUser.displayName || 'Player'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
            {playerProfile?.country ? `${playerProfile.country} · ` : ''}
            Joined {playerProfile?.joinedAt ? new Date(playerProfile.joinedAt).toLocaleDateString() : 'recently'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('play')}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium"
        >
          Play Match
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">Overall Rating</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{playerProfile?.rating ?? 1200}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">Blitz / Rapid / Classical</p>
          <p className="text-sm font-mono font-semibold tabular-nums mt-2">
            {playerProfile?.blitzRating ?? 1200} / {playerProfile?.rapidRating ?? 1200} / {playerProfile?.classicalRating ?? 1200}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">Wins / Draws / Losses</p>
          <p className="text-xl font-mono font-semibold tabular-nums mt-1">
            {playerProfile?.wins ?? 0} / {playerProfile?.draws ?? 0} / {playerProfile?.losses ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">Win Streak (Best)</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">
            {playerProfile?.winStreak ?? 0} <span className="text-xs text-slate-400">({playerProfile?.bestWinStreak ?? 0})</span>
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">League Points</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{playerProfile?.leaguePoints ?? 0}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <p className="text-xs text-slate-500 dark:text-zinc-400">Blitz Reward Balance</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-500 mt-1">
            {playerProfile?.rewardBalance ?? 0}
          </p>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Matches */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
          <h2 className="text-base font-semibold">Recent Matches</h2>
          {loading ? (
            <p className="text-sm text-slate-500">Loading match history...</p>
          ) : recentGames.length === 0 ? (
            <div className="py-6 text-sm text-slate-500 dark:text-zinc-400">
              You have not played any official matches yet. Enter the Play Arena to start your first match.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-zinc-800">
              {recentGames.map((g) => (
                <div key={g.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium">
                      {g.whiteUsername} vs {g.blackUsername || 'Open Seat'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                      {g.timeControl} · {g.status} · Result: {g.result}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('play', g.id)}
                    className="text-xs font-medium text-amber-600 dark:text-amber-500 hover:underline"
                  >
                    Open in Arena
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Reward Ledger & Notifications */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600 dark:text-amber-500" />
                <h2 className="text-base font-semibold">Blitz Reward History</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('awards')}
                className="text-xs text-amber-600 dark:text-amber-500 hover:underline"
              >
                View all
              </button>
            </div>
            {transactions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-zinc-400">
                No Blitz reward transactions yet. Win or draw verified matches to earn rewards.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                {transactions.slice(0, 5).map((tx) => (
                  <div key={tx.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-700 dark:text-zinc-300 truncate">{tx.reason}</span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                      +{tx.amount}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600 dark:text-amber-500" />
              <h2 className="text-base font-semibold">Recent Notifications</h2>
            </div>
            {notifications.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-zinc-400">No notifications yet.</p>
            ) : (
              <div className="space-y-2">
                {notifications.slice(0, 5).map((n) => (
                  <div key={n.id} className="text-xs border-b border-slate-100 dark:border-zinc-800 pb-2 last:border-none">
                    <p className="font-medium text-slate-900 dark:text-zinc-100">{n.title}</p>
                    <p className="text-slate-500 dark:text-zinc-400 mt-0.5">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Summary Row: Clubs, Tournaments, Awards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600 dark:text-amber-500" />
              <h3 className="text-sm font-semibold">Clubs Joined ({clubs.length})</h3>
            </div>
            <button type="button" onClick={() => onNavigate('clubs')} className="text-xs text-amber-600 hover:underline">
              Browse
            </button>
          </div>
          {clubs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400">You have not joined any chess clubs yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {clubs.map((c) => (
                <li key={c.id} className="flex justify-between">
                  <span>{c.clubId}</span>
                  <span className="capitalize text-slate-500">{c.role}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-600 dark:text-amber-500" />
              <h3 className="text-sm font-semibold">Tournaments ({tournaments.length})</h3>
            </div>
            <button type="button" onClick={() => onNavigate('tournaments')} className="text-xs text-amber-600 hover:underline">
              Browse
            </button>
          </div>
          {tournaments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400">No active tournament registrations.</p>
          ) : (
            <ul className="space-y-1.5 text-xs font-mono tabular-nums">
              {tournaments.map((t) => (
                <li key={t.id} className="flex justify-between">
                  <span className="font-sans truncate">{t.tournamentId}</span>
                  <span>{t.points} pts</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-600 dark:text-amber-500" />
              <h3 className="text-sm font-semibold">Earned Awards ({awards.length})</h3>
            </div>
            <button type="button" onClick={() => onNavigate('awards')} className="text-xs text-amber-600 hover:underline">
              View
            </button>
          </div>
          {awards.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400">No awards earned yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {awards.map((a) => (
                <li key={a.id} className="font-medium text-slate-800 dark:text-zinc-200">
                  {a.title}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
