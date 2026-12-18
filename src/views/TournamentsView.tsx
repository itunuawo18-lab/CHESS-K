import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { AppView, TimeControlCategory, Tournament, TournamentPairing, TournamentPlayer } from '../types/chess';
import { Trophy, Plus, Play, CheckCircle2 } from 'lucide-react';

interface TournamentsViewProps {
  onNavigate: (view: AppView, gameId?: string) => void;
}

export const TournamentsView: React.FC<TournamentsViewProps> = ({ onNavigate }) => {
  const { firebaseUser, playerProfile, isAdmin, authFetch } = useAuth();
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selected, setSelected] = useState<Tournament | null>(null);
  const [players, setPlayers] = useState<TournamentPlayer[]>([]);
  const [pairings, setPairings] = useState<TournamentPairing[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [format, setFormat] = useState<'swiss' | 'round_robin' | 'knockout'>('swiss');
  const [timeControl, setTimeControl] = useState<TimeControlCategory>('blitz');
  const [maxPlayers, setMaxPlayers] = useState(16);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [endDate, setEndDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadTournaments = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'tournaments'), where('status', 'in', ['upcoming', 'active', 'completed']), limit(40))
      );
      const list = snap.docs
        .map((d) => d.data() as Tournament)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setTournaments(list);
    } catch {
      setTournaments([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTournaments();
  }, []);

  const loadDetails = async (t: Tournament) => {
    setSelected(t);
    setError(null);
    setStatusMsg(null);
    try {
      const [pSnap, prSnap] = await Promise.all([
        getDocs(query(collection(db, 'tournament_players'), where('tournamentId', '==', t.id), limit(100))),
        getDocs(query(collection(db, 'tournaments', t.id, 'pairings'), where('tournamentId', '==', t.id), limit(100))),
      ]);
      const pList = pSnap.docs
        .map((d) => d.data() as TournamentPlayer)
        .sort((a, b) => b.points - a.points || b.wins - a.wins || b.rating - a.rating);
      setPlayers(pList);
      setPairings(
        prSnap.docs
          .map((d) => d.data() as TournamentPairing)
          .sort((a, b) => a.round - b.round)
      );
    } catch {
      setPlayers([]);
      setPairings([]);
    }
  };

  const isRegistered = Boolean(firebaseUser && players.some((p) => p.uid === firebaseUser.uid));
  const canManage = Boolean(selected && firebaseUser && (selected.createdBy === firebaseUser.uid || isAdmin));

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to create a tournament.');
      return;
    }
    setError(null);
    const id = `t_${Date.now()}`;
    const now = new Date().toISOString();
    const initialSeconds = timeControl === 'blitz' ? 300 : timeControl === 'rapid' ? 600 : 1800;
    const incrementSeconds = timeControl === 'blitz' ? 2 : timeControl === 'rapid' ? 5 : 10;

    const docData: Tournament = {
      id,
      title: title.trim().slice(0, 80),
      description: description.trim().slice(0, 600),
      format,
      timeControl,
      initialSeconds,
      incrementSeconds,
      maxPlayers: Math.min(256, Math.max(2, Number(maxPlayers))),
      playerCount: 0,
      status: 'upcoming',
      startDate: new Date(startDate).toISOString(),
      endDate: new Date(endDate).toISOString(),
      createdBy: firebaseUser.uid,
      creatorUsername: playerProfile.username,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'tournaments', id), docData);
      setShowCreate(false);
      setTitle('');
      setDescription('');
      await loadTournaments();
      await loadDetails(docData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tournament.');
    }
  };

  const handleRegister = async (t: Tournament) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to register.');
      return;
    }
    if (t.playerCount >= t.maxPlayers) {
      setError('This tournament is full.');
      return;
    }
    const tpId = `${t.id}_${firebaseUser.uid}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'tournament_players', tpId), {
        id: tpId,
        tournamentId: t.id,
        uid: firebaseUser.uid,
        username: playerProfile.username,
        rating: playerProfile.rating,
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        joinedAt: now,
      });
      await updateDoc(doc(db, 'tournaments', t.id), {
        playerCount: t.playerCount + 1,
        updatedAt: now,
      });
      await setDoc(doc(db, 'notifications', `notif_reg_${tpId}`), {
        id: `notif_reg_${tpId}`,
        uid: firebaseUser.uid,
        type: 'tournament',
        title: `Registered: ${t.title}`.slice(0, 100),
        message: `You are registered for ${t.title} (${t.format.replace('_', ' ')}).`,
        linkTab: 'tournaments',
        referenceId: t.id,
        read: false,
        createdAt: now,
      });
      const updated = { ...t, playerCount: t.playerCount + 1 };
      await loadTournaments();
      await loadDetails(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register for tournament.');
    }
  };

  const handleWithdraw = async (t: Tournament) => {
    if (!firebaseUser || t.status !== 'upcoming') return;
    const tpId = `${t.id}_${firebaseUser.uid}`;
    const now = new Date().toISOString();
    try {
      await deleteDoc(doc(db, 'tournament_players', tpId));
      await updateDoc(doc(db, 'tournaments', t.id), {
        playerCount: Math.max(0, t.playerCount - 1),
        updatedAt: now,
      });
      const updated = { ...t, playerCount: Math.max(0, t.playerCount - 1) };
      await loadTournaments();
      await loadDetails(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to withdraw.');
    }
  };

  const handleGenerateRound = async () => {
    if (!selected) return;
    setError(null);
    setStatusMsg(null);
    try {
      const res = await authFetch(`/api/tournaments/${selected.id}/generate-round`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.error || `Failed to generate pairings (HTTP ${res.status}).`);
      }
      setStatusMsg(`Round ${data.round} pairings generated (${data.pairings.length} matches).`);
      await loadTournaments();
      await loadDetails({ ...selected, status: 'active' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate round.');
    }
  };

  const handleCompleteTournament = async () => {
    if (!selected) return;
    setError(null);
    setStatusMsg(null);
    try {
      const res = await authFetch(`/api/tournaments/${selected.id}/complete`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.error || `Failed to complete tournament (HTTP ${res.status}).`);
      }
      setStatusMsg(
        data.winner
          ? `Tournament completed. Champion: ${data.winner.username} (+100 Blitz Points)`
          : 'Tournament completed.'
      );
      await loadTournaments();
      await loadDetails({
        ...selected,
        status: 'completed',
        winnerId: data.winner?.uid || '',
        winnerUsername: data.winner?.username || '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to complete tournament.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold">Tournaments</h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
            Official Swiss, Round-Robin, and Knockout brackets with live pairings and verified prize awards.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((s) => !s)}
          disabled={!firebaseUser || !firebaseUser.emailVerified}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          Create Tournament
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-600 dark:text-emerald-400">
          {statusMsg}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateTournament}
          className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4"
        >
          <h2 className="text-lg font-semibold">Schedule New Tournament</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Title</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Kingdom Blitz Open"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as 'swiss' | 'round_robin' | 'knockout')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              >
                <option value="swiss">Swiss</option>
                <option value="round_robin">Round Robin</option>
                <option value="knockout">Knockout</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Time Control</label>
              <select
                value={timeControl}
                onChange={(e) => setTimeControl(e.target.value as TimeControlCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              >
                <option value="blitz">Blitz (5+2)</option>
                <option value="rapid">Rapid (10+5)</option>
                <option value="classical">Classical (30+10)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Max Players</label>
              <input
                type="number"
                min={2}
                max={256}
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Start Date</label>
              <input
                type="datetime-local"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">End Date</label>
              <input
                type="datetime-local"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Rules, schedule, and eligibility..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
            />
          </div>
          <div className="flex gap-3">
            <button type="submit" className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium">
              Publish Tournament
            </button>
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-sm text-slate-500">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Tournament List */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
          <h2 className="text-base font-semibold">Events ({tournaments.length})</h2>
          {loading ? (
            <p className="text-sm text-slate-500">Loading tournaments...</p>
          ) : tournaments.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-zinc-400">
              No tournaments exist in the database yet. Create one to open registration.
            </p>
          ) : (
            <div className="space-y-2">
              {tournaments.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => loadDetails(t)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                    selected?.id === t.id
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <p className="text-sm font-semibold">{t.title}</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 font-mono tabular-nums capitalize">
                    {t.status} · {t.format.replace('_', ' ')} · {t.playerCount}/{t.maxPlayers}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Tournament Details */}
        <div className="lg:col-span-8">
          {!selected ? (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
              Select a tournament to inspect registrations, pairings, and live standings.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-5">
                <div>
                  <h2 className="text-xl font-semibold">{selected.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 capitalize">
                    {selected.format.replace('_', ' ')} · {selected.timeControl} · {selected.status} · Organized by {selected.creatorUsername}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                    {new Date(selected.startDate).toLocaleDateString()} – {new Date(selected.endDate).toLocaleDateString()}
                  </p>
                  {selected.description && (
                    <p className="text-sm text-slate-600 dark:text-zinc-300 mt-3">{selected.description}</p>
                  )}
                  {selected.winnerUsername && (
                    <div className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-500">
                      <Trophy className="w-4 h-4" />
                      Champion: {selected.winnerUsername}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {selected.status === 'upcoming' && !isRegistered && (
                    <button
                      type="button"
                      onClick={() => handleRegister(selected)}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                    >
                      Register
                    </button>
                  )}
                  {selected.status === 'upcoming' && isRegistered && (
                    <button
                      type="button"
                      onClick={() => handleWithdraw(selected)}
                      className="px-4 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                    >
                      Withdraw
                    </button>
                  )}
                  {canManage && selected.status !== 'completed' && (
                    <>
                      <button
                        type="button"
                        onClick={handleGenerateRound}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Generate Round
                      </button>
                      <button
                        type="button"
                        onClick={handleCompleteTournament}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Finalize Winner
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Standings Table */}
              <div>
                <h3 className="text-sm font-semibold mb-3">Registered Players & Standings ({players.length})</h3>
                {players.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">No players registered yet.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                        <tr>
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">Player</th>
                          <th className="py-2.5 px-3 text-right">Rating</th>
                          <th className="py-2.5 px-3 text-right">W / D / L</th>
                          <th className="py-2.5 px-3 text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-zinc-800 font-mono tabular-nums">
                        {players.map((p, i) => (
                          <tr key={p.id}>
                            <td className="py-2.5 px-3">{i + 1}</td>
                            <td className="py-2.5 px-3 font-sans font-medium">{p.username}</td>
                            <td className="py-2.5 px-3 text-right">{p.rating}</td>
                            <td className="py-2.5 px-3 text-right">{p.wins}/{p.draws}/{p.losses}</td>
                            <td className="py-2.5 px-3 text-right font-semibold">{p.points}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Pairings */}
              <div>
                <h3 className="text-sm font-semibold mb-3">Pairings & Match Results ({pairings.length})</h3>
                {pairings.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    No rounds generated yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg px-4">
                    {pairings.map((pr) => (
                      <div key={pr.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-mono text-slate-400 mr-2">R{pr.round}</span>
                          <span className="font-medium">{pr.whiteUsername}</span>
                          <span className="mx-2 text-slate-400">vs</span>
                          <span className="font-medium">{pr.blackUsername}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono tabular-nums">{pr.result}</span>
                          {pr.gameId && (pr.whiteId === firebaseUser?.uid || pr.blackId === firebaseUser?.uid) && (
                            <button
                              type="button"
                              onClick={() => onNavigate('play', pr.gameId)}
                              className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-medium"
                            >
                              Play Match
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
