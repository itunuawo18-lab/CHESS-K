export type TimeControlCategory = 'blitz' | 'rapid' | 'classical';
export type UserRole = 'player' | 'moderator' | 'admin';
export type ThemeMode = 'dark' | 'light';
export type BoardTheme = 'walnut' | 'slate' | 'emerald';

export interface PlayerProfile {
  uid: string;
  username: string;
  usernameLower: string;
  photoUrl?: string;
  country?: string;
  bio?: string;
  rating: number;
  blitzRating: number;
  rapidRating: number;
  classicalRating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  winStreak: number;
  bestWinStreak: number;
  leaguePoints: number;
  rewardBalance: number;
  isOnline: boolean;
  lastActiveAt?: string;
  joinedAt: string;
  updatedAt: string;
}

export interface UserPrivate {
  uid: string;
  email: string;
  role: UserRole;
  banned: boolean;
  theme?: ThemeMode;
  boardTheme?: BoardTheme;
  soundEnabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GameChatMessage {
  id: string;
  uid: string;
  username: string;
  text: string;
  createdAt: string;
}

export interface ChessGame {
  id: string;
  whiteId: string;
  whiteUsername: string;
  whiteRating?: number;
  blackId?: string;
  blackUsername?: string;
  blackRating?: number;
  timeControl: TimeControlCategory;
  initialSeconds: number;
  incrementSeconds: number;
  fen: string;
  pgn?: string;
  moves: string[];
  turn: 'w' | 'b';
  status: 'waiting' | 'active' | 'completed' | 'aborted';
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  winnerId?: string;
  termination?: string;
  whiteTimeMs: number;
  blackTimeMs: number;
  drawOfferBy?: string;
  chatMessages?: GameChatMessage[];
  rewardsProcessed: boolean;
  tournamentId?: string;
  clubId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OnlinePlayer {
  uid: string;
  username: string;
  rating: number;
  status: 'idle' | 'searching' | 'in_game';
  activeGameId?: string | null;
  connectedAt: string;
}

export interface Club {
  id: string;
  name: string;
  nameLower: string;
  description: string;
  logoUrl?: string;
  ownerId: string;
  ownerUsername: string;
  memberCount: number;
  clubPoints: number;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClubMember {
  id: string;
  clubId: string;
  uid: string;
  username: string;
  rating?: number;
  role: 'owner' | 'moderator' | 'member';
  joinedAt: string;
}

export interface ClubMessage {
  id: string;
  clubId: string;
  authorId: string;
  authorUsername: string;
  content: string;
  createdAt: string;
}

export interface ClubAnnouncement {
  id: string;
  clubId: string;
  authorId: string;
  authorUsername: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface Tournament {
  id: string;
  title: string;
  description: string;
  format: 'swiss' | 'round_robin' | 'knockout';
  timeControl: TimeControlCategory;
  initialSeconds: number;
  incrementSeconds: number;
  maxPlayers: number;
  playerCount: number;
  status: 'upcoming' | 'active' | 'completed';
  startDate: string;
  endDate: string;
  createdBy: string;
  creatorUsername: string;
  winnerId?: string;
  winnerUsername?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TournamentPlayer {
  id: string;
  tournamentId: string;
  uid: string;
  username: string;
  rating: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  joinedAt: string;
}

export interface TournamentPairing {
  id: string;
  tournamentId: string;
  round: number;
  whiteId: string;
  whiteUsername: string;
  blackId: string;
  blackUsername: string;
  gameId?: string;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  createdAt: string;
}

export interface League {
  id: string;
  name: string;
  season: string;
  division: 'Bronze' | 'Silver' | 'Gold' | 'Diamond' | 'Grandmaster';
  tierOrder: number;
  promotionCount: number;
  relegationCount: number;
  status: 'upcoming' | 'active' | 'completed';
  startDate: string;
  endDate: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeagueMember {
  id: string;
  leagueId: string;
  uid: string;
  username: string;
  rating: number;
  matchPoints: number;
  wins: number;
  draws: number;
  losses: number;
  gamesPlayed: number;
  joinedAt: string;
  updatedAt: string;
}

export interface AwardDefinition {
  id: string;
  code: string;
  title: string;
  description: string;
  criteriaType: 'wins' | 'blitz_wins' | 'tournament_wins' | 'win_streak' | 'club_champion' | 'games_played';
  threshold: number;
  rewardPoints: number;
  createdAt: string;
}

export interface PlayerAward {
  id: string;
  uid: string;
  awardId: string;
  code: string;
  title: string;
  description: string;
  awardedAt: string;
}

export interface RewardTransaction {
  id: string;
  uid: string;
  gameId?: string;
  awardId?: string;
  amount: number;
  reason: string;
  type: 'match_win' | 'match_draw' | 'award_bonus' | 'tournament_prize' | 'admin_adjustment';
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  uid: string;
  type: 'friend_request' | 'match_invite' | 'tournament' | 'club_invite' | 'club_announcement' | 'award' | 'league';
  title: string;
  message: string;
  linkTab?: string;
  referenceId?: string;
  read: boolean;
  createdAt: string;
}

export interface FriendRequest {
  id: string;
  fromUid: string;
  fromUsername: string;
  toUid: string;
  toUsername: string;
  status: 'pending' | 'accepted' | 'declined';
  participants: [string, string];
  createdAt: string;
  updatedAt: string;
}

export interface MatchInvitation {
  id: string;
  type: 'match' | 'club';
  fromUid: string;
  fromUsername: string;
  toUid: string;
  toUsername: string;
  timeControl?: TimeControlCategory;
  initialSeconds?: number;
  incrementSeconds?: number;
  clubId?: string;
  clubName?: string;
  gameId?: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface ModerationReport {
  id: string;
  reporterId: string;
  reporterUsername: string;
  targetType: 'player' | 'club' | 'game';
  targetId: string;
  reason: string;
  details?: string;
  status: 'open' | 'resolved' | 'dismissed';
  resolvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type AppView =
  | 'home'
  | 'play'
  | 'puzzles'
  | 'dashboard'
  | 'clubs'
  | 'tournaments'
  | 'leagues'
  | 'leaderboards'
  | 'awards'
  | 'social'
  | 'settings'
  | 'admin'
  | 'auth';
