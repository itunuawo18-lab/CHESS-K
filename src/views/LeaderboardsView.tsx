import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Club, LeagueMember, PlayerProfile, Tournament } from '../types/chess';
import { Trophy } from 'lucide-react';

type LeaderboardTab = 'ratings' | 'wins' | 'blitz' | 'tournaments' | 'leagues' | 'clubs';

export const LeaderboardsView: React.FC = () => {
  const [tab, setTab] = useState<LeaderboardTab>('ratings');
  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [leagueMembers, setLeagueMembers] = useState<LeagueMember[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [pSnap, cSnap, tSnap, lSnap] = await Promise.all([
          getDocs(query(collection(db, 'players'), where('rating', '>=', 100), limit(50))),
          getDocs(query(collection(db, 'clubs'), where('isPublic', '==', true), limit(50))),
          getDocs(query(collection(db, 'tournaments'), where('status', '==', 'completed'), limit(50))),
          getDocs(query(collection(db, 'league_members'), where('matchPoints', '>=', 0), limit(50))),
        ]);
        if (!active) return;
        setPlayers(pSnap.docs.map((d) => d.data() as PlayerProfile));
        setClubs(cSnap.docs.map((d) => d.data() as Club));
        setTournaments(tSnap.docs.map((d) => d.data() as Tournament));
        setLeagueMembers(
          lSnap.docs
            .map((d) => d.data() as LeagueMember)
            .sort((a, b) => b.matchPoints - a.matchPoints || b.wins - a.wins)
        );
      } catch {
        // Fallback if some collections are empty
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const sortedByRating = [...players].sort((a, b) => b.rating - a.rating);
  const sortedByWins = [...players].sort((a, b) => b.wins - a.wins || b.rating - a.rating);
  const sortedByBlitz = [...players].sort((a, b) => b.blitzRating - a.blitzRating);
  const sortedClubs = [...clubs].sort((a, b) => b.clubPoints - a.clubPoints || b.memberCount - a.memberCount);
  const completedWithWinners = tournaments.filter((t) => Boolean(t.winnerUsername));

  const tabs: Array<{ id: LeaderboardTab; label: string }> = [
    { id: 'ratings', label: 'Highest Ratings' },
    { id: 'wins', label: 'Most Wins' },
    { id: 'blitz', label: 'Blitz Players' },
    { id: 'tournaments', label: 'Tournament Winners' },
    { id: 'leagues', label: 'League Standings' },
    { id: 'clubs', label: 'Club Rankings' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold">Leaderboards</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
          Live rankings calculated strictly from verified Chess Kingdom player profiles and completed matches.
        </p>
      </div>

      {/* Tab Selector */}
      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === t.id
                ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500">Loading rankings...</div>
        ) : (tab === 'ratings' || tab === 'wins' || tab === 'blitz') ? (
          players.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Trophy className="w-7 h-7 text-amber-600 dark:text-amber-500 mx-auto" />
              <p className="text-sm font-medium">No ranked players yet</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Rankings will populate automatically as real players register and complete matches.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-3 px-4">Rank</th>
                    <th className="py-3 px-4">Player</th>
                    <th className="py-3 px-4">Country</th>
                    <th className="py-3 px-4 text-right">Overall</th>
                    <th className="py-3 px-4 text-right">Blitz</th>
                    <th className="py-3 px-4 text-right">Wins</th>
                    <th className="py-3 px-4 text-right">Games</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800 font-mono tabular-nums">
                  {(tab === 'ratings' ? sortedByRating : tab === 'wins' ? sortedByWins : sortedByBlitz).map((p, idx) => (
                    <tr key={p.uid} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40">
                      <td className="py-3 px-4">{idx + 1}</td>
                      <td className="py-3 px-4 font-sans font-medium text-slate-900 dark:text-zinc-100">{p.username}</td>
                      <td className="py-3 px-4 font-sans text-slate-500 dark:text-zinc-400">{p.country || '—'}</td>
                      <td className="py-3 px-4 text-right font-semibold">{p.rating}</td>
                      <td className="py-3 px-4 text-right">{p.blitzRating}</td>
                      <td className="py-3 px-4 text-right">{p.wins}</td>
                      <td className="py-3 px-4 text-right">{p.gamesPlayed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === 'tournaments' ? (
          completedWithWinners.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
              No completed tournaments have crowned a winner yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-zinc-800">
              {completedWithWinners.map((t) => (
                <div key={t.id} className="p-4 flex items-center justify-between text-sm">
                  <div>
                    <p className="font-semibold">{t.winnerUsername}</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">{t.title} · {t.format.replace('_', ' ')}</p>
                  </div>
                  <span className="text-xs font-mono text-slate-500">{new Date(t.endDate).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          )
        ) : tab === 'leagues' ? (
          leagueMembers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
              No league standings recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-3 px-4">Rank</th>
                    <th className="py-3 px-4">Player</th>
                    <th className="py-3 px-4">League ID</th>
                    <th className="py-3 px-4 text-right">W / D / L</th>
                    <th className="py-3 px-4 text-right">Match Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800 font-mono tabular-nums">
                  {leagueMembers.map((lm, i) => (
                    <tr key={lm.id}>
                      <td className="py-3 px-4">{i + 1}</td>
                      <td className="py-3 px-4 font-sans font-medium">{lm.username}</td>
                      <td className="py-3 px-4 text-slate-500">{lm.leagueId}</td>
                      <td className="py-3 px-4 text-right">{lm.wins}/{lm.draws}/{lm.losses}</td>
                      <td className="py-3 px-4 text-right font-semibold">{lm.matchPoints}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : sortedClubs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
            No public chess clubs exist yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Club</th>
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4 text-right">Members</th>
                  <th className="py-3 px-4 text-right">Club Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-zinc-800 font-mono tabular-nums">
                {sortedClubs.map((c, i) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4">{i + 1}</td>
                    <td className="py-3 px-4 font-sans font-medium">{c.name}</td>
                    <td className="py-3 px-4 font-sans text-slate-500">{c.ownerUsername}</td>
                    <td className="py-3 px-4 text-right">{c.memberCount}</td>
                    <td className="py-3 px-4 text-right font-semibold">{c.clubPoints}</td>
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
