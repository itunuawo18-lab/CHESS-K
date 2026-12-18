import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { AwardDefinition, PlayerAward, RewardTransaction } from '../types/chess';
import { Award, Coins, ShieldCheck } from 'lucide-react';

const STANDARD_CRITERIA: Array<{ id: string; title: string; description: string; rewardPoints: number }> = [
  { id: 'first_victory', title: 'First Victory', description: 'Win your first official rated match on Chess Kingdom.', rewardPoints: 50 },
  { id: 'blitz_champion', title: 'Blitz Champion', description: 'Win 10 official matches with Blitz mastery.', rewardPoints: 150 },
  { id: 'winning_streak', title: 'Winning Streak', description: 'Achieve 3 consecutive official match victories.', rewardPoints: 100 },
  { id: 'consistent_player', title: 'Consistent Player', description: 'Complete 20 official rated matches.', rewardPoints: 120 },
  { id: 'tournament_winner', title: 'Tournament Winner', description: 'Finish first in an official Chess Kingdom tournament.', rewardPoints: 250 },
  { id: 'club_champion', title: 'Club Champion', description: 'Win 5 club-affiliated matches for your club.', rewardPoints: 150 },
];

export const AwardsRewardsView: React.FC = () => {
  const { firebaseUser, playerProfile } = useAuth();
  const [catalog, setCatalog] = useState<AwardDefinition[]>([]);
  const [earned, setEarned] = useState<PlayerAward[]>([]);
  const [transactions, setTransactions] = useState<RewardTransaction[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const awSnap = await getDocs(query(collection(db, 'awards'), where('threshold', '>=', 1), limit(50)));
        if (active) setCatalog(awSnap.docs.map((d) => d.data() as AwardDefinition));

        if (firebaseUser) {
          const [paSnap, txSnap] = await Promise.all([
            getDocs(query(collection(db, 'player_awards'), where('uid', '==', firebaseUser.uid), limit(50))),
            getDocs(query(collection(db, 'reward_transactions'), where('uid', '==', firebaseUser.uid), limit(50))),
          ]);
          if (active) {
            setEarned(paSnap.docs.map((d) => d.data() as PlayerAward));
            setTransactions(
              txSnap.docs
                .map((d) => d.data() as RewardTransaction)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 30)
            );
          }
        }
      } catch {
        // Fallback if empty
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const displayCatalog = catalog.length > 0 ? catalog : STANDARD_CRITERIA;
  const earnedIds = new Set(earned.map((e) => e.awardId));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold">Awards & Blitz Rewards</h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
            Achievements and Blitz points are granted solely by server-verified match completion and tournament results.
          </p>
        </div>
        {firebaseUser && (
          <div className="px-5 py-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center gap-3">
            <Coins className="w-5 h-5 text-amber-600 dark:text-amber-500" />
            <div>
              <p className="text-xs text-slate-500 dark:text-zinc-400">Your Blitz Reward Balance</p>
              <p className="text-xl font-mono font-semibold tabular-nums">{playerProfile?.rewardBalance ?? 0} pts</p>
            </div>
          </div>
        )}
      </div>

      {/* Reward Rules */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 flex items-start gap-4">
        <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-500 shrink-0 mt-0.5" />
        <div className="text-sm text-slate-600 dark:text-zinc-300 space-y-1">
          <p className="font-semibold text-slate-900 dark:text-zinc-100">Fair Play & Non-Wagering Policy</p>
          <p>
            Official rated victories grant <span className="font-mono font-semibold">+25</span> Blitz Points and draws grant <span className="font-mono font-semibold">+10</span> Blitz Points after server validation. Blitz rewards are strictly non-monetary community points separate from Elo rating and league match points.
          </p>
        </div>
      </div>

      {/* Awards Grid */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Achievements ({earned.length} / {displayCatalog.length} Earned)</h2>
        {loading ? (
          <p className="text-sm text-slate-500">Loading awards...</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayCatalog.map((aw) => {
              const isUnlocked = earnedIds.has(aw.id);
              const earnedRecord = earned.find((e) => e.awardId === aw.id);
              return (
                <div
                  key={aw.id}
                  className={`p-5 rounded-xl border ${
                    isUnlocked
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <Award className={`w-5 h-5 ${isUnlocked ? 'text-amber-600 dark:text-amber-500' : 'text-slate-400'}`} />
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                      +{aw.rewardPoints} Blitz pts
                    </span>
                  </div>
                  <h3 className="text-base font-semibold">{aw.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">{aw.description}</p>
                  <p className="text-[11px] font-medium mt-3">
                    {isUnlocked && earnedRecord
                      ? `Earned ${new Date(earnedRecord.awardedAt).toLocaleDateString()}`
                      : 'Locked — complete criteria in official play'}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Ledger */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <h2 className="text-lg font-semibold">Blitz Reward Transaction History</h2>
        {!firebaseUser ? (
          <p className="text-sm text-slate-500 dark:text-zinc-400">Sign in to view your Blitz reward transactions.</p>
        ) : transactions.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            No reward transactions recorded yet. Complete an official match to earn your first Blitz points.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                <tr>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Reason</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500">
                      {new Date(tx.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 capitalize">{tx.type.replace('_', ' ')}</td>
                    <td className="py-2.5 px-3">{tx.reason}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      +{tx.amount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
