import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Chess } from 'chess.js';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Club, ClubAnnouncement, ClubMember, ClubMessage, AppView } from '../types/chess';
import { Plus, Users, MessageSquare, Megaphone, Swords, Shield, LogOut } from 'lucide-react';

interface ClubsViewProps {
  onNavigate: (view: AppView) => void;
}

export const ClubsView: React.FC<ClubsViewProps> = ({ onNavigate }) => {
  const { firebaseUser, playerProfile } = useAuth();
  const { joinGameRoom } = useSocket();
  const [clubs, setClubs] = useState<Club[]>([]);
  const [selectedClub, setSelectedClub] = useState<Club | null>(null);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [messages, setMessages] = useState<ClubMessage[]>([]);
  const [announcements, setAnnouncements] = useState<ClubAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [isPublic, setIsPublic] = useState(true);

  const [msgText, setMsgText] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState(false);

  const loadClubs = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'clubs'), where('isPublic', '==', true), limit(50)));
      const list = snap.docs
        .map((d) => d.data() as Club)
        .sort((a, b) => (b.clubPoints || 0) - (a.clubPoints || 0))
        .slice(0, 40);
      setClubs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load clubs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClubs();
  }, []);

  const loadClubDetails = async (club: Club) => {
    setSelectedClub(club);
    setError(null);
    try {
      const [mSnap, aSnap] = await Promise.all([
        getDocs(query(collection(db, 'club_members'), where('clubId', '==', club.id), limit(100))),
        getDocs(query(collection(db, 'clubs', club.id, 'announcements'), where('clubId', '==', club.id), limit(25))),
      ]);
      const mems = mSnap.docs.map((d) => d.data() as ClubMember).sort((a, b) => (b.rating || 1200) - (a.rating || 1200));
      setMembers(mems);
      setAnnouncements(
        aSnap.docs
          .map((d) => d.data() as ClubAnnouncement)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 20)
      );

      const isMem = Boolean(firebaseUser && mems.some((m) => m.uid === firebaseUser.uid));
      if (isMem && firebaseUser?.emailVerified) {
        const msgSnap = await getDocs(query(collection(db, 'clubs', club.id, 'messages'), orderBy('createdAt', 'desc'), limit(40)));
        setMessages(msgSnap.docs.map((d) => d.data() as ClubMessage).reverse());
      } else {
        setMessages([]);
      }
    } catch {
      setMessages([]);
    }
  };

  const myMembership = firebaseUser ? members.find((m) => m.uid === firebaseUser.uid) : undefined;
  const canModerate = myMembership?.role === 'owner' || myMembership?.role === 'moderator';

  const handleCreateClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to create a chess club.');
      return;
    }
    setError(null);
    const clubId = `club_${Date.now()}`;
    const now = new Date().toISOString();
    const clubDoc: Club = {
      id: clubId,
      name: name.trim().slice(0, 64),
      nameLower: name.trim().toLowerCase().slice(0, 64),
      description: description.trim().slice(0, 600),
      logoUrl: logoUrl.trim().slice(0, 500),
      ownerId: firebaseUser.uid,
      ownerUsername: playerProfile.username,
      memberCount: 1,
      clubPoints: 0,
      isPublic,
      createdAt: now,
      updatedAt: now,
    };
    const memberId = `${clubId}_${firebaseUser.uid}`;
    try {
      await setDoc(doc(db, 'clubs', clubId), clubDoc);
      await setDoc(doc(db, 'club_members', memberId), {
        id: memberId,
        clubId,
        uid: firebaseUser.uid,
        username: playerProfile.username,
        rating: playerProfile.rating,
        role: 'owner',
        joinedAt: now,
      });
      setShowCreate(false);
      setName('');
      setDescription('');
      setLogoUrl('');
      await loadClubs();
      await loadClubDetails(clubDoc);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create club.');
    }
  };

  const handleJoinClub = async (club: Club) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !playerProfile) {
      setError('Sign in with a verified email account to join a club.');
      return;
    }
    const memberId = `${club.id}_${firebaseUser.uid}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'club_members', memberId), {
        id: memberId,
        clubId: club.id,
        uid: firebaseUser.uid,
        username: playerProfile.username,
        rating: playerProfile.rating,
        role: 'member',
        joinedAt: now,
      });
      await updateDoc(doc(db, 'clubs', club.id), {
        memberCount: club.memberCount + 1,
        updatedAt: now,
      });
      const updated = { ...club, memberCount: club.memberCount + 1 };
      await loadClubs();
      await loadClubDetails(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join club.');
    }
  };

  const handleLeaveClub = async (club: Club) => {
    if (!firebaseUser || myMembership?.role === 'owner') return;
    const memberId = `${club.id}_${firebaseUser.uid}`;
    const now = new Date().toISOString();
    try {
      await deleteDoc(doc(db, 'club_members', memberId));
      await updateDoc(doc(db, 'clubs', club.id), {
        memberCount: Math.max(1, club.memberCount - 1),
        updatedAt: now,
      });
      const updated = { ...club, memberCount: Math.max(1, club.memberCount - 1) };
      await loadClubs();
      await loadClubDetails(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave club.');
    }
  };

  const handlePostMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClub || !firebaseUser || !playerProfile || !msgText.trim()) return;
    const msgId = `m_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'clubs', selectedClub.id, 'messages', msgId), {
        id: msgId,
        clubId: selectedClub.id,
        authorId: firebaseUser.uid,
        authorUsername: playerProfile.username,
        content: msgText.trim().slice(0, 1000),
        createdAt: now,
      });
      setMsgText('');
      await loadClubDetails(selectedClub);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post message.');
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClub || !firebaseUser || !playerProfile || !annTitle.trim() || !annBody.trim()) return;
    const annId = `a_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, 'clubs', selectedClub.id, 'announcements', annId), {
        id: annId,
        clubId: selectedClub.id,
        authorId: firebaseUser.uid,
        authorUsername: playerProfile.username,
        title: annTitle.trim().slice(0, 120),
        body: annBody.trim().slice(0, 1500),
        createdAt: now,
      });
      // Notify club members
      for (const mem of members.slice(0, 20)) {
        if (mem.uid !== firebaseUser.uid) {
          const notifId = `notif_${annId}_${mem.uid}`;
          await setDoc(doc(db, 'notifications', notifId), {
            id: notifId,
            uid: mem.uid,
            type: 'club_announcement',
            title: `${selectedClub.name}: ${annTitle.trim()}`.slice(0, 100),
            message: annBody.trim().slice(0, 200),
            linkTab: 'clubs',
            referenceId: selectedClub.id,
            read: false,
            createdAt: now,
          });
        }
      }
      setAnnTitle('');
      setAnnBody('');
      await loadClubDetails(selectedClub);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish announcement.');
    }
  };

  const handleToggleModerator = async (member: ClubMember) => {
    if (!selectedClub || myMembership?.role !== 'owner' || member.role === 'owner') return;
    const nextRole = member.role === 'moderator' ? 'member' : 'moderator';
    try {
      await updateDoc(doc(db, 'club_members', member.id), { role: nextRole });
      await loadClubDetails(selectedClub);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update member role.');
    }
  };

  const handleStartClubMatch = async () => {
    if (!selectedClub || !firebaseUser || !firebaseUser.emailVerified || !playerProfile) return;
    const gameId = `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const chess = new Chess();
    const gameObj = {
      id: gameId,
      whiteId: firebaseUser.uid,
      whiteUsername: playerProfile.username,
      whiteRating: playerProfile.rating,
      blackId: '',
      blackUsername: '',
      timeControl: 'rapid' as const,
      initialSeconds: 600,
      incrementSeconds: 5,
      fen: chess.fen(),
      pgn: '',
      moves: [],
      turn: 'w' as const,
      status: 'waiting' as const,
      result: '*' as const,
      winnerId: '',
      termination: '',
      whiteTimeMs: 600000,
      blackTimeMs: 600000,
      drawOfferBy: '',
      rewardsProcessed: false,
      clubId: selectedClub.id,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await setDoc(doc(db, 'games', gameId), gameObj);
      joinGameRoom(gameId, gameObj);
      onNavigate('play');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start club match.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 flex flex-col justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-zinc-100">
              Chess Clubs
            </h1>
            <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2 leading-relaxed">
              Join an international chess club or found your own community with member leaderboards, moderated discussions, club announcements, and club-rated matches.
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={() => setShowCreate((s) => !s)}
              disabled={!firebaseUser || !firebaseUser.emailVerified}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Create Chess Club
            </button>
          </div>
        </div>
        <div className="lg:col-span-5 rounded-xl overflow-hidden border border-slate-200 dark:border-zinc-800 min-h-[180px] bg-zinc-900">
          {!imgErr ? (
            <img
              src="/src/assets/images/chess_club_hall_1797530323707.jpg"
              alt="Modern chess club hall with walnut tables"
              referrerPolicy="no-referrer"
              onError={() => setImgErr(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-sm text-zinc-400">
              Chess Kingdom Club Hall
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      {/* Create Club Form */}
      {showCreate && (
        <form
          onSubmit={handleCreateClub}
          className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4"
        >
          <h2 className="text-lg font-semibold">Found a New Chess Club</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Club Name</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="London Royal Knights"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Logo URL (optional)</label>
              <input
                type="url"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Description</label>
            <textarea
              required
              rows={3}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe your club's focus, weekly matches, and community rules..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs">
            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
            Publicly listed club
          </label>
          <div className="flex gap-3">
            <button type="submit" className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium">
              Publish Club
            </button>
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-sm text-slate-500">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Club Directory + Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
          <h2 className="text-base font-semibold">Registered Clubs ({clubs.length})</h2>
          {loading ? (
            <p className="text-sm text-slate-500">Loading clubs...</p>
          ) : clubs.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-zinc-400">
              No clubs have been founded yet. Create the first Chess Kingdom club above.
            </p>
          ) : (
            <div className="space-y-2">
              {clubs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => loadClubDetails(c)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                    selectedClub?.id === c.id
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{c.name}</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                    {c.memberCount} members · {c.clubPoints} pts
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8">
          {!selectedClub ? (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
              Select a club from the directory to view its leaderboard, announcements, and discussions.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-5">
                <div>
                  <h2 className="text-xl font-semibold">{selectedClub.name}</h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Founded by {selectedClub.ownerUsername} · {selectedClub.memberCount} members · {selectedClub.clubPoints} club points
                  </p>
                  <p className="text-sm text-slate-600 dark:text-zinc-300 mt-3">{selectedClub.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!myMembership ? (
                    <button
                      type="button"
                      onClick={() => handleJoinClub(selectedClub)}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                    >
                      Join Club
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleStartClubMatch}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium"
                      >
                        <Swords className="w-3.5 h-3.5" />
                        Host Club Match
                      </button>
                      {myMembership.role !== 'owner' && (
                        <button
                          type="button"
                          onClick={() => handleLeaveClub(selectedClub)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-medium"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Leave
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Club Announcements */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-amber-600 dark:text-amber-500" />
                  <h3 className="text-sm font-semibold">Club Announcements</h3>
                </div>
                {announcements.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">No announcements published yet.</p>
                ) : (
                  <div className="space-y-2">
                    {announcements.map((a) => (
                      <div key={a.id} className="p-3.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                        <p className="text-sm font-medium">{a.title}</p>
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">{a.body}</p>
                        <p className="text-[11px] text-slate-400 mt-1.5">
                          By {a.authorUsername} · {new Date(a.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {canModerate && (
                  <form onSubmit={handlePostAnnouncement} className="pt-2 space-y-2">
                    <input
                      type="text"
                      placeholder="Announcement title"
                      value={annTitle}
                      onChange={(e) => setAnnTitle(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Announcement message for members..."
                        value={annBody}
                        onChange={(e) => setAnnBody(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                      />
                      <button type="submit" className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium">
                        Announce
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Members & Club Leaderboard */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-amber-600 dark:text-amber-500" />
                    <h3 className="text-sm font-semibold">Members & Club Leaderboard</h3>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg px-3">
                    {members.map((m, idx) => (
                      <div key={m.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono text-slate-400 mr-2">#{idx + 1}</span>
                          <span className="font-medium">{m.username}</span>
                          <span className="ml-2 text-slate-500 capitalize">({m.role})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums">{m.rating || 1200}</span>
                          {myMembership?.role === 'owner' && m.role !== 'owner' && (
                            <button
                              type="button"
                              onClick={() => handleToggleModerator(m)}
                              className="p-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-amber-500"
                              title={m.role === 'moderator' ? 'Demote to member' : 'Promote to moderator'}
                            >
                              <Shield className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Club Discussions */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-amber-600 dark:text-amber-500" />
                    <h3 className="text-sm font-semibold">Club Discussion</h3>
                  </div>
                  {!myMembership ? (
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      Join this club to read and participate in club discussions.
                    </p>
                  ) : (
                    <>
                      <div className="h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3 space-y-2">
                        {messages.length === 0 ? (
                          <p className="text-xs text-slate-400">No messages yet.</p>
                        ) : (
                          messages.map((m) => (
                            <div key={m.id} className="text-xs">
                              <span className="font-semibold">{m.authorUsername}: </span>
                              <span className="text-slate-700 dark:text-zinc-300">{m.content}</span>
                            </div>
                          ))
                        )}
                      </div>
                      <form onSubmit={handlePostMessage} className="flex gap-2">
                        <input
                          type="text"
                          value={msgText}
                          onChange={(e) => setMsgText(e.target.value)}
                          placeholder="Write a message to club members..."
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs"
                        />
                        <button type="submit" className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium">
                          Send
                        </button>
                      </form>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
