import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Chess } from 'chess.js';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import {
  AppView,
  Club,
  FriendRequest,
  MatchInvitation,
  NotificationItem,
  PlayerAward,
  PlayerProfile,
} from '../types/chess';
import { Search, UserPlus, Check, X, Swords, Bell, Flag } from 'lucide-react';

interface SocialViewProps {
  onNavigate: (view: AppView, gameId?: string) => void;
}

export const SocialView: React.FC<SocialViewProps> = ({ onNavigate }) => {
  const { firebaseUser, playerProfile } = useAuth();
  const { onlinePlayers, joinGameRoom } = useSocket();

  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<PlayerProfile[]>([]);
  const [selectedProfile, setSelectedProfile] = useState<PlayerProfile | null>(null);
  const [selectedAwards, setSelectedAwards] = useState<PlayerAward[]>([]);
  const [myClubs, setMyClubs] = useState<Club[]>([]);

  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [invitations, setInvitations] = useState<MatchInvitation[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [reportReason, setReportReason] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onlineSet = new Set(onlinePlayers.map((p) => p.uid));

  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;

    const unsubFriends = onSnapshot(
      query(collection(db, 'friend_requests'), where('participants', 'array-contains', uid), limit(50)),
      (snap) => setFriendRequests(snap.docs.map((d) => d.data() as FriendRequest)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'friend_requests')
    );

    const unsubInvsTo = onSnapshot(
      query(collection(db, 'match_invitations'), where('toUid', '==', uid), limit(30)),
      (snap) => setInvitations(snap.docs.map((d) => d.data() as MatchInvitation)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'match_invitations')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('uid', '==', uid), limit(40)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as NotificationItem)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    getDocs(query(collection(db, 'clubs'), where('ownerId', '==', uid), limit(10)))
      .then((snap) => setMyClubs(snap.docs.map((d) => d.data() as Club)))
      .catch(() => {});

    return () => {
      unsubFriends();
      unsubInvsTo();
      unsubNotifs();
    };
  }, [firebaseUser]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const term = searchTerm.trim().toLowerCase();
    try {
      const snap = await getDocs(query(collection(db, 'players'), where('rating', '>=', 100), limit(50)));
      const all = snap.docs.map((d) => d.data() as PlayerProfile);
      const filtered = term
        ? all.filter((p) => p.usernameLower.includes(term) || (p.country || '').toLowerCase().includes(term))
        : all;
      setSearchResults(filtered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Player search failed.');
    }
  };

  useEffect(() => {
    // Load initial directory of real players
    getDocs(query(collection(db, 'players'), limit(20)))
      .then((snap) => setSearchResults(snap.docs.map((d) => d.data() as PlayerProfile)))
      .catch(() => {});
  }, []);

  const openProfile = async (p: PlayerProfile) => {
    setSelectedProfile(p);
    setFeedback(null);
    try {
      const aw = await getDocs(query(collection(db, 'player_awards'), where('uid', '==', p.uid), limit(20)));
      setSelectedAwards(aw.docs.map((d) => d.data() as PlayerAward));
    } catch {
      setSelectedAwards([]);
    }
  };

  const sendFriendRequest = async (target: PlayerProfile) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to send friend requests.');
      return;
    }
    if (target.uid === firebaseUser.uid) return;
    const sortedIds = [firebaseUser.uid, target.uid].sort();
    const reqId = `${sortedIds[0]}_${sortedIds[1]}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'friend_requests', reqId), {
        id: reqId,
        fromUid: firebaseUser.uid,
        fromUsername: playerProfile.username,
        toUid: target.uid,
        toUsername: target.username,
        status: 'pending',
        participants: [firebaseUser.uid, target.uid],
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'notifications', `notif_fr_${reqId}`), {
        id: `notif_fr_${reqId}`,
        uid: target.uid,
        type: 'friend_request',
        title: `Friend Request from ${playerProfile.username}`,
        message: `${playerProfile.username} wants to add you as a friend.`,
        linkTab: 'social',
        referenceId: reqId,
        read: false,
        createdAt: now,
      });
      setFeedback(`Friend request sent to ${target.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send friend request.');
    }
  };

  const respondFriend = async (req: FriendRequest, status: 'accepted' | 'declined') => {
    try {
      await updateDoc(doc(db, 'friend_requests', req.id), {
        status,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to friend request.');
    }
  };

  const sendMatchInvite = async (target: PlayerProfile) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) return;
    const invId = `inv_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'match_invitations', invId), {
        id: invId,
        type: 'match',
        fromUid: firebaseUser.uid,
        fromUsername: playerProfile.username,
        toUid: target.uid,
        toUsername: target.username,
        timeControl: 'blitz',
        initialSeconds: 300,
        incrementSeconds: 2,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'notifications', `notif_${invId}`), {
        id: `notif_${invId}`,
        uid: target.uid,
        type: 'match_invite',
        title: `Match Invitation from ${playerProfile.username}`,
        message: `${playerProfile.username} invited you to a 5+2 Blitz match.`,
        linkTab: 'social',
        referenceId: invId,
        read: false,
        createdAt: now,
      });
      setFeedback(`Match invitation sent to ${target.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send match invitation.');
    }
  };

  const sendClubInvite = async (target: PlayerProfile, club: Club) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) return;
    const invId = `cinv_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'match_invitations', invId), {
        id: invId,
        type: 'club',
        fromUid: firebaseUser.uid,
        fromUsername: playerProfile.username,
        toUid: target.uid,
        toUsername: target.username,
        clubId: club.id,
        clubName: club.name,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'notifications', `notif_${invId}`), {
        id: `notif_${invId}`,
        uid: target.uid,
        type: 'club_invite',
        title: `Club Invitation: ${club.name}`,
        message: `${playerProfile.username} invited you to join ${club.name}.`,
        linkTab: 'social',
        referenceId: invId,
        read: false,
        createdAt: now,
      });
      setFeedback(`Club invitation to ${club.name} sent to ${target.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send club invitation.');
    }
  };

  const acceptInvitation = async (inv: MatchInvitation) => {
    if (!firebaseUser || !playerProfile) return;
    const now = new Date().toISOString();
    try {
      if (inv.type === 'match') {
        const gameId = `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const chess = new Chess();
        const gameObj = {
          id: gameId,
          whiteId: inv.fromUid,
          whiteUsername: inv.fromUsername,
          blackId: firebaseUser.uid,
          blackUsername: playerProfile.username,
          blackRating: playerProfile.rating,
          timeControl: inv.timeControl || ('blitz' as const),
          initialSeconds: inv.initialSeconds || 300,
          incrementSeconds: inv.incrementSeconds || 2,
          fen: chess.fen(),
          pgn: '',
          moves: [],
          turn: 'w' as const,
          status: 'active' as const,
          result: '*' as const,
          winnerId: '',
          termination: '',
          whiteTimeMs: (inv.initialSeconds || 300) * 1000,
          blackTimeMs: (inv.initialSeconds || 300) * 1000,
          drawOfferBy: '',
          rewardsProcessed: false,
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(doc(db, 'games', gameId), {
          ...gameObj,
          blackId: '',
          blackUsername: '',
          status: 'waiting',
        });
        await updateDoc(doc(db, 'games', gameId), {
          blackId: firebaseUser.uid,
          blackUsername: playerProfile.username,
          blackRating: playerProfile.rating,
          status: 'active',
          updatedAt: now,
        });
        await updateDoc(doc(db, 'match_invitations', inv.id), {
          status: 'accepted',
          gameId,
          updatedAt: now,
        });
        joinGameRoom(gameId, gameObj);
        onNavigate('play', gameId);
      } else if (inv.type === 'club' && inv.clubId) {
        const memberId = `${inv.clubId}_${firebaseUser.uid}`;
        await setDoc(doc(db, 'club_members', memberId), {
          id: memberId,
          clubId: inv.clubId,
          uid: firebaseUser.uid,
          username: playerProfile.username,
          rating: playerProfile.rating,
          role: 'member',
          joinedAt: now,
        });
        await updateDoc(doc(db, 'match_invitations', inv.id), {
          status: 'accepted',
          updatedAt: now,
        });
        onNavigate('clubs');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept invitation.');
    }
  };

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfile || !firebaseUser || !playerProfile || !reportReason.trim()) return;
    const reportId = `rep_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'reports', reportId), {
        id: reportId,
        reporterId: firebaseUser.uid,
        reporterUsername: playerProfile.username,
        targetType: 'player',
        targetId: selectedProfile.uid,
        reason: reportReason.trim().slice(0, 80),
        details: reportDetails.trim().slice(0, 600),
        status: 'open',
        createdAt: now,
        updatedAt: now,
      });
      setReportReason('');
      setReportDetails('');
      setFeedback('Moderation report submitted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    }
  };

  const friends = friendRequests.filter((f) => f.status === 'accepted');
  const incomingRequests = friendRequests.filter((f) => f.status === 'pending' && f.toUid === firebaseUser?.uid);
  const pendingInvites = invitations.filter((i) => i.status === 'pending');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold">Community, Friends & Notifications</h1>
        <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
          Search verified players, manage friend requests, respond to invitations, and inspect live online presence.
        </p>
      </div>

      {error && <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-500">{error}</div>}
      {feedback && <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-sm text-emerald-500">{feedback}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Player Search & Directory */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
            <form onSubmit={handleSearch} className="flex gap-2">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search players by username or country..."
                className="flex-1 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
              <button type="submit" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium">
                <Search className="w-4 h-4" />
                Search
              </button>
            </form>

            {searchResults.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-zinc-400">No matching players found.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                {searchResults.map((p) => {
                  const isConnected = onlineSet.has(p.uid);
                  return (
                    <div key={p.uid} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <button
                          type="button"
                          onClick={() => openProfile(p)}
                          className="text-sm font-semibold hover:text-amber-600 dark:hover:text-amber-500 text-left"
                        >
                          {p.username}
                        </button>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                          Rating {p.rating} · {isConnected ? 'Online now' : 'Offline'}
                          {p.country ? ` · ${p.country}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openProfile(p)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                      >
                        View Profile
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Public Player Profile */}
          {selectedProfile && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold">{selectedProfile.username}</h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    {selectedProfile.country || 'International'} · {onlineSet.has(selectedProfile.uid) ? 'Online now' : 'Offline'} · Joined {new Date(selectedProfile.joinedAt).toLocaleDateString()}
                  </p>
                  {selectedProfile.bio && (
                    <p className="text-sm text-slate-600 dark:text-zinc-300 mt-3">{selectedProfile.bio}</p>
                  )}
                </div>
                {firebaseUser && selectedProfile.uid !== firebaseUser.uid && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => sendFriendRequest(selectedProfile)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Add Friend
                    </button>
                    <button
                      type="button"
                      onClick={() => sendMatchInvite(selectedProfile)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                    >
                      <Swords className="w-3.5 h-3.5" />
                      Invite to Match
                    </button>
                    {myClubs.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => sendClubInvite(selectedProfile, c)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                      >
                        Invite to {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs font-mono tabular-nums pt-2">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-950">
                  <span className="text-slate-500 block font-sans">Rating</span>
                  <span className="text-base font-semibold">{selectedProfile.rating}</span>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-950">
                  <span className="text-slate-500 block font-sans">W / D / L</span>
                  <span className="text-base font-semibold">{selectedProfile.wins}/{selectedProfile.draws}/{selectedProfile.losses}</span>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-950">
                  <span className="text-slate-500 block font-sans">Awards</span>
                  <span className="text-base font-semibold">{selectedAwards.length}</span>
                </div>
              </div>

              {firebaseUser && selectedProfile.uid !== firebaseUser.uid && (
                <form onSubmit={submitReport} className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-2">
                  <p className="text-xs font-medium flex items-center gap-1.5 text-slate-500">
                    <Flag className="w-3.5 h-3.5" /> Report Player
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Reason (e.g., Unsportsmanlike conduct)"
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                    />
                    <button type="submit" className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium">
                      Submit Report
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Right: Friends, Invitations, Notifications */}
        <div className="lg:col-span-5 space-y-6">
          {/* Friends & Requests */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
            <h2 className="text-base font-semibold">Friends ({friends.length})</h2>
            {!firebaseUser ? (
              <p className="text-xs text-slate-500">Sign in to manage friends and invitations.</p>
            ) : (
              <>
                {incomingRequests.length > 0 && (
                  <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-zinc-800">
                    <p className="text-xs font-medium text-amber-600 dark:text-amber-500">Incoming Requests</p>
                    {incomingRequests.map((r) => (
                      <div key={r.id} className="flex items-center justify-between text-xs">
                        <span className="font-medium">{r.fromUsername}</span>
                        <div className="flex gap-1.5">
                          <button type="button" onClick={() => respondFriend(r, 'accepted')} className="p-1.5 rounded bg-emerald-600 text-white">
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" onClick={() => respondFriend(r, 'declined')} className="p-1.5 rounded bg-rose-600 text-white">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {friends.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">No friends added yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                    {friends.map((f) => {
                      const friendUid = f.fromUid === firebaseUser.uid ? f.toUid : f.fromUid;
                      const friendName = f.fromUid === firebaseUser.uid ? f.toUsername : f.fromUsername;
                      const isConnected = onlineSet.has(friendUid);
                      return (
                        <div key={f.id} className="py-2 flex items-center justify-between text-xs">
                          <span className="font-medium">{friendName}</span>
                          <span className={isConnected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                            {isConnected ? 'Online' : 'Offline'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Pending Match / Club Invitations */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
            <h2 className="text-base font-semibold">Pending Invitations ({pendingInvites.length})</h2>
            {pendingInvites.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">No pending match or club invitations.</p>
            ) : (
              <div className="space-y-2">
                {pendingInvites.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-medium">
                        {inv.type === 'match' ? `Match vs ${inv.fromUsername}` : `Join ${inv.clubName}`}
                      </p>
                      <p className="text-slate-500">From {inv.fromUsername}</p>
                    </div>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => acceptInvitation(inv)} className="px-2.5 py-1 rounded bg-emerald-600 text-white">
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => updateDoc(doc(db, 'match_invitations', inv.id), { status: 'declined', updatedAt: new Date().toISOString() })}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-zinc-700"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Notification Center */}
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600 dark:text-amber-500" />
              <h2 className="text-base font-semibold">Notifications ({notifications.length})</h2>
            </div>
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">No notifications yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3 rounded-lg border text-xs ${
                      n.read
                        ? 'border-slate-200 dark:border-zinc-800 opacity-75'
                        : 'border-amber-500/40 bg-amber-500/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold">{n.title}</p>
                      <div className="flex gap-2 shrink-0">
                        {!n.read && (
                          <button
                            type="button"
                            onClick={() => updateDoc(doc(db, 'notifications', n.id), { read: true })}
                            className="text-amber-600 hover:underline"
                          >
                            Mark read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteDoc(doc(db, 'notifications', n.id))}
                          className="text-slate-400 hover:text-rose-500"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-600 dark:text-zinc-400 mt-1">{n.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
