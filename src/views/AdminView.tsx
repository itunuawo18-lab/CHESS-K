import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ModerationReport, PlayerProfile, UserPrivate } from '../types/chess';
import { ShieldAlert, Users, Award, Medal, CheckCircle, AlertTriangle } from 'lucide-react';

interface AdminOverview {
  stats: {
    totalPlayers: number;
    totalGames: number;
    totalClubs: number;
    totalTournaments: number;
    totalLeagues: number;
    openReports: number;
    onlineNow: number;
  };
  players: PlayerProfile[];
  usersPrivate: UserPrivate[];
  reports: ModerationReport[];
}

export const AdminView: React.FC = () => {
  const { isAdmin, authFetch } = useAuth();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [iamRequired, setIamRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create League Form
  const [leagueName, setLeagueName] = useState('');
  const [leagueSeason, setLeagueSeason] = useState('Season 1');
  const [leagueDiv, setLeagueDiv] = useState<'Bronze' | 'Silver' | 'Gold' | 'Diamond' | 'Grandmaster'>('Bronze');

  // Create Award Form
  const [awardCode, setAwardCode] = useState('');
  const [awardTitle, setAwardTitle] = useState('');
  const [awardDesc, setAwardDesc] = useState('');
  const [awardCriteria, setAwardCriteria] = useState('wins');
  const [awardThreshold, setAwardThreshold] = useState(5);
  const [awardPoints, setAwardPoints] = useState(75);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    setIamRequired(false);
    try {
      const res = await authFetch('/api/admin/overview');
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        if (data?.code === 'FIRESTORE_IAM_REQUIRED') {
          setIamRequired(true);
        }
        throw new Error(data?.error || `Failed to load admin overview (HTTP ${res.status}).`);
      }
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch admin overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) loadOverview();
    else setLoading(false);
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
        <h1 className="text-2xl font-semibold">Administrator Access Restricted</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400">
          Administrator permissions are verified securely on the server. Sign in with an authorized administrator account to access platform management tools.
        </p>
      </div>
    );
  }

  const handleBootstrap = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/bootstrap', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        if (data?.code === 'FIRESTORE_IAM_REQUIRED') setIamRequired(true);
        throw new Error(data?.error || `Bootstrap failed (HTTP ${res.status}).`);
      }
      setNotice('Admin record and standard award definitions verified in Firestore.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bootstrap failed.');
    }
  };

  const handleCreateLeague = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const tierMap = { Bronze: 1, Silver: 2, Gold: 3, Diamond: 4, Grandmaster: 5 };
    try {
      const res = await authFetch('/api/admin/leagues', {
        method: 'POST',
        body: JSON.stringify({
          name: leagueName,
          season: leagueSeason,
          division: leagueDiv,
          tierOrder: tierMap[leagueDiv],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || `Failed to create league (HTTP ${res.status}).`);
      setLeagueName('');
      setNotice(`League "${data.league.name}" created.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create league.');
    }
  };

  const handleCreateAward = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/awards', {
        method: 'POST',
        body: JSON.stringify({
          code: awardCode,
          title: awardTitle,
          description: awardDesc,
          criteriaType: awardCriteria,
          threshold: Number(awardThreshold),
          rewardPoints: Number(awardPoints),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || `Failed to create award (HTTP ${res.status}).`);
      setAwardCode('');
      setAwardTitle('');
      setAwardDesc('');
      setNotice(`Award "${data.award.title}" saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create award.');
    }
  };

  const handleRoleChange = async (uid: string, role: string) => {
    try {
      const res = await authFetch(`/api/admin/users/${uid}/role`, {
        method: 'POST',
        body: JSON.stringify({ role }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Role update failed (HTTP ${res.status}).`);
      setNotice(`Updated role for ${uid} to ${role}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  };

  const handleBanToggle = async (uid: string, banned: boolean) => {
    try {
      const res = await authFetch(`/api/admin/users/${uid}/ban`, {
        method: 'POST',
        body: JSON.stringify({ banned }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Ban update failed (HTTP ${res.status}).`);
      setNotice(`User ${uid} ${banned ? 'banned' : 'unbanned'}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ban update failed.');
    }
  };

  const handleResolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    try {
      const res = await authFetch(`/api/admin/reports/${reportId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Failed to resolve report (HTTP ${res.status}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve report.');
    }
  };

  const privByUid = new Map((overview?.usersPrivate || []).map((u) => [u.uid, u]));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold">Admin Dashboard</h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
            Server-verified platform moderation, user management, leagues, awards, and reports.
          </p>
        </div>
        <button
          type="button"
          onClick={handleBootstrap}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
        >
          <CheckCircle className="w-4 h-4" />
          Sync Admin & Default Awards
        </button>
      </div>

      {iamRequired && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-5 space-y-2 text-sm">
          <div className="flex items-center gap-2 font-semibold text-amber-600 dark:text-amber-400">
            <AlertTriangle className="w-5 h-5" />
            <span>Cloud IAM Permission Required for Server-Side Firestore</span>
          </div>
          <p className="text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">
            Your preview server runs on Cloud Run as <span className="font-mono">ais-sandbox@ais-europe-west2-27129717a0ad4.iam.gserviceaccount.com</span>. Grant it the <span className="font-mono">Cloud Datastore User</span> (<span className="font-mono">roles/datastore.user</span>) role in Google Cloud IAM on project <span className="font-mono">chess-arena-faf35</span> so server-side admin operations, reward grants, and match persistence succeed.
          </p>
        </div>
      )}

      {error && !iamRequired && <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-500">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-500">{notice}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading platform statistics...</p>
      ) : overview && (
        <>
          {/* Platform Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Players', val: overview.stats.totalPlayers },
              { label: 'Online', val: overview.stats.onlineNow },
              { label: 'Games', val: overview.stats.totalGames },
              { label: 'Clubs', val: overview.stats.totalClubs },
              { label: 'Tournaments', val: overview.stats.totalTournaments },
              { label: 'Leagues', val: overview.stats.totalLeagues },
              { label: 'Open Reports', val: overview.stats.openReports },
            ].map((s) => (
              <div key={s.label} className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <p className="text-xs text-slate-500 dark:text-zinc-400">{s.label}</p>
                <p className="text-xl font-mono font-semibold tabular-nums mt-1">{s.val}</p>
              </div>
            ))}
          </div>

          {/* League & Award Management */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleCreateLeague} className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Medal className="w-4 h-4 text-amber-500" />
                <h2 className="text-base font-semibold">Create League Division</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="League name"
                  value={leagueName}
                  onChange={(e) => setLeagueName(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Season (e.g., Season 1)"
                  value={leagueSeason}
                  onChange={(e) => setLeagueSeason(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
                <select
                  value={leagueDiv}
                  onChange={(e) => setLeagueDiv(e.target.value as typeof leagueDiv)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                >
                  <option value="Bronze">Bronze</option>
                  <option value="Silver">Silver</option>
                  <option value="Gold">Gold</option>
                  <option value="Diamond">Diamond</option>
                  <option value="Grandmaster">Grandmaster</option>
                </select>
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium">
                Launch League Division
              </button>
            </form>

            <form onSubmit={handleCreateAward} className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-500" />
                <h2 className="text-base font-semibold">Create Award Definition</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. TACTICIAN)"
                  value={awardCode}
                  onChange={(e) => setAwardCode(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Title"
                  value={awardTitle}
                  onChange={(e) => setAwardTitle(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Description"
                value={awardDesc}
                onChange={(e) => setAwardDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
              />
              <div className="grid grid-cols-3 gap-3">
                <select
                  value={awardCriteria}
                  onChange={(e) => setAwardCriteria(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                >
                  <option value="wins">Wins</option>
                  <option value="blitz_wins">Blitz Wins</option>
                  <option value="win_streak">Win Streak</option>
                  <option value="games_played">Games Played</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={awardThreshold}
                  onChange={(e) => setAwardThreshold(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  value={awardPoints}
                  onChange={(e) => setAwardPoints(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium">
                Save Award
              </button>
            </form>
          </div>

          {/* User Management */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-500" />
              <h2 className="text-base font-semibold">User Management ({overview.players.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 dark:border-zinc-800 text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Player</th>
                    <th className="py-2 px-3">Rating</th>
                    <th className="py-2 px-3">Role</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {overview.players.map((p) => {
                    const priv = privByUid.get(p.uid);
                    return (
                      <tr key={p.uid}>
                        <td className="py-2.5 px-3 font-medium">{p.username}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">{p.rating}</td>
                        <td className="py-2.5 px-3 capitalize">{priv?.role || 'player'}</td>
                        <td className="py-2.5 px-3">{priv?.banned ? 'Banned' : 'Active'}</td>
                        <td className="py-2.5 px-3 text-right space-x-2">
                          <select
                            value={priv?.role || 'player'}
                            onChange={(e) => handleRoleChange(p.uid, e.target.value)}
                            className="px-2 py-1 rounded border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                          >
                            <option value="player">Player</option>
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleBanToggle(p.uid, !priv?.banned)}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-zinc-700 hover:border-rose-500"
                          >
                            {priv?.banned ? 'Unban' : 'Ban'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Moderation Reports */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
            <h2 className="text-base font-semibold">Moderation Reports ({overview.reports.length})</h2>
            {overview.reports.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">No moderation reports submitted.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                {overview.reports.map((r) => (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <p className="font-semibold">{r.reason} · <span className="capitalize">{r.status}</span></p>
                      <p className="text-slate-500">Reporter: {r.reporterUsername} · Target: {r.targetType} ({r.targetId})</p>
                    </div>
                    {r.status === 'open' && (
                      <div className="flex gap-2">
                        <button type="button" onClick={() => handleResolveReport(r.id, 'resolved')} className="px-3 py-1 rounded bg-emerald-600 text-white">
                          Resolve
                        </button>
                        <button type="button" onClick={() => handleResolveReport(r.id, 'dismissed')} className="px-3 py-1 rounded border border-slate-300 dark:border-zinc-700">
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
