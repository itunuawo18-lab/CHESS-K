import React, { useEffect, useState } from 'react';
import { collection, doc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { League, LeagueMember } from '../types/chess';
import { ArrowUpRight, ArrowDownRight, Medal } from 'lucide-react';

export const LeaguesView: React.FC = () => {
  const { firebaseUser, playerProfile } = useAuth();
  const [leagues, setLeagues] = useState<League[]>([]);
  const [selectedLeague, setSelectedLeague] = useState<League | null>(null);
  const [standings, setStandings] = useState<LeagueMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeagues = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'leagues'), where('status', 'in', ['upcoming', 'active', 'completed']), limit(40))
      );
      const list = snap.docs
        .map((d) => d.data() as League)
        .sort((a, b) => a.tierOrder - b.tierOrder || b.createdAt.localeCompare(a.createdAt));
      setLeagues(list);
      if (list.length > 0 && !selectedLeague) {
        loadStandings(list[0]);
      }
    } catch {
      setLeagues([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeagues();
  }, []);

  const loadStandings = async (league: League) => {
    setSelectedLeague(league);
    setError(null);
    try {
      const snap = await getDocs(query(collection(db, 'league_members'), where('leagueId', '==', league.id), limit(100)));
      const rows = snap.docs
        .map((d) => d.data() as LeagueMember)
        .sort((a, b) => b.matchPoints - a.matchPoints || b.wins - a.wins || b.rating - a.rating);
      setStandings(rows);
    } catch {
      setStandings([]);
    }
  };

  const isMember = Boolean(firebaseUser && standings.some((s) => s.uid === firebaseUser.uid));

  const handleJoinLeague = async () => {
    if (!selectedLeague || !firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to enter a league division.');
      return;
    }
    const id = `${selectedLeague.id}_${firebaseUser.uid}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'league_members', id), {
        id,
        leagueId: selectedLeague.id,
        uid: firebaseUser.uid,
        username: playerProfile.username,
        rating: playerProfile.rating,
        matchPoints: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gamesPlayed: 0,
        joinedAt: now,
        updatedAt: now,
      });
      await loadStandings(selectedLeague);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join league.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold">Leagues & Divisions</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
          Seasonal competitive divisions calculated strictly from recorded match points (3 pts win, 1 pt draw) — separate from Elo rating and Blitz rewards.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">Loading league divisions...</p>
      ) : leagues.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center space-y-2">
          <Medal className="w-8 h-8 text-amber-600 dark:text-amber-500 mx-auto" />
          <h2 className="text-lg font-semibold">No leagues scheduled yet</h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
            Administrators can create seasonal Bronze, Silver, Gold, Diamond, and Grandmaster league divisions from the Admin Dashboard.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-2">
            {leagues.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => loadStandings(l)}
                className={`w-full text-left p-4 rounded-xl border transition-colors ${
                  selectedLeague?.id === l.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{l.name}</span>
                  <span className="text-xs font-mono capitalize text-slate-500">{l.status}</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  {l.division} Division · {l.season}
                </p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8">
            {selectedLeague && (
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-4">
                  <div>
                    <h2 className="text-xl font-semibold">
                      {selectedLeague.name} — {selectedLeague.division} Division
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                      {selectedLeague.season} · Top {selectedLeague.promotionCount} promoted · Bottom {selectedLeague.relegationCount} relegated
                    </p>
                  </div>
                  {selectedLeague.status === 'active' && !isMember && (
                    <button
                      type="button"
                      onClick={handleJoinLeague}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                    >
                      Join Division
                    </button>
                  )}
                </div>

                {standings.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-zinc-400">
                    No players have entered this league division yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                        <tr>
                          <th className="py-2.5 px-3">Rank</th>
                          <th className="py-2.5 px-3">Player</th>
                          <th className="py-2.5 px-3 text-right">Played</th>
                          <th className="py-2.5 px-3 text-right">W / D / L</th>
                          <th className="py-2.5 px-3 text-right">Match Points</th>
                          <th className="py-2.5 px-3 text-right">Zone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-zinc-800 font-mono tabular-nums">
                        {standings.map((m, idx) => {
                          const isPromo = idx < selectedLeague.promotionCount;
                          const isReleg =
                            standings.length > selectedLeague.promotionCount + selectedLeague.relegationCount &&
                            idx >= standings.length - selectedLeague.relegationCount;
                          return (
                            <tr key={m.id}>
                              <td className="py-2.5 px-3">{idx + 1}</td>
                              <td className="py-2.5 px-3 font-sans font-medium">{m.username}</td>
                              <td className="py-2.5 px-3 text-right">{m.gamesPlayed}</td>
                              <td className="py-2.5 px-3 text-right">{m.wins}/{m.draws}/{m.losses}</td>
                              <td className="py-2.5 px-3 text-right font-semibold">{m.matchPoints}</td>
                              <td className="py-2.5 px-3 text-right font-sans">
                                {isPromo ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                    <ArrowUpRight className="w-3.5 h-3.5" /> Promotion
                                  </span>
                                ) : isReleg ? (
                                  <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                                    <ArrowDownRight className="w-3.5 h-3.5" /> Relegation
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Safe</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
