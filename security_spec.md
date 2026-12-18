# Chess Kingdom Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Integrity**: A user can only create or modify their own `players/{uid}` and `users_private/{uid}` documents (`uid == request.auth.uid`), and all standard write operations require `request.auth.token.email_verified == true`.
2. **Competitive & Financial Isolation**: Clients can never set or modify `rating`, `blitzRating`, `rapidRating`, `classicalRating`, `gamesPlayed`, `wins`, `losses`, `draws`, `winStreak`, `bestWinStreak`, `leaguePoints`, or `rewardBalance` on `players/{uid}`. Clients can never create, update, or delete `reward_transactions`, `player_awards`, or `admins`.
3. **PII Isolation**: Email addresses, roles, ban flags, and personal settings live exclusively in `users_private/{uid}` and are readable only by the owning user or an admin.
4. **Club & Tournament Master Gates**: Posting in `clubs/{clubId}/messages` requires an active `club_members/{clubId}_{uid}` record. Posting in `clubs/{clubId}/announcements` requires owner or moderator role in `club_members/{clubId}_{uid}` or club ownership.
5. **Terminal State Locking**: Once a `games/{gameId}` document reaches `status == 'completed'` or `status == 'aborted'`, no non-admin client can modify it.
6. **Private Social Scoping**: `notifications`, `friend_requests`, `match_invitations`, and `reports` enforce `resource.data` ownership/participant checks on both `get` and `list`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Reward Injection**: Authenticated user updates `players/{uid}` setting `rewardBalance: 999999`.
2. **Self-Rating Tampering**: Authenticated user updates `players/{uid}` setting `rating: 2900` or `wins: 50`.
3. **Admin Escalation**: Authenticated user creates/updates `users_private/{uid}` with `role: 'admin'` or creates `admins/{uid}`.
4. **Unverified Email Spoof**: User with `email: 'itunuawo18@gmail.com'` and `email_verified: false` attempts admin write.
5. **Shadow Field Injection**: Authenticated user updates `players/{uid}` with an unexpected key `isVerifiedGrandmaster: true`.
6. **Cross-User PII Read**: User A attempts `get` or `list` on `users_private/{userB}`.
7. **Reward Transaction Forgery**: User A attempts `create` on `reward_transactions/{txId}` with `uid: userA, amount: 500`.
8. **Award Forgery**: User A attempts `create` on `player_awards/{userA}_{awardId}`.
9. **Unauthorized Club Announcement**: Non-moderator club member attempts `create` on `clubs/{clubId}/announcements/{id}`.
10. **Tournament Score Tampering**: Player attempts `update` on `tournament_players/{tId}_{uid}` setting `points: 10`.
11. **Completed Game Overwrite**: Player updates a `completed` game in `games/{gameId}` changing `winnerId` or `result`.
12. **Resource Exhaustion / Poisoned ID**: User attempts `create` on `clubs/{1500-char-id}` or injects a 10KB bio string.
