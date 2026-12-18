import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onIdTokenChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, onSnapshot } from 'firebase/firestore';
import { auth, db, googleProvider, testConnection, handleFirestoreError, OperationType } from '../lib/firebase';
import { BoardTheme, PlayerProfile, ThemeMode, UserPrivate } from '../types/chess';

interface AuthContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  playerProfile: PlayerProfile | null;
  userPrivate: UserPrivate | null;
  isAdmin: boolean;
  theme: ThemeMode;
  boardTheme: BoardTheme;
  soundEnabled: boolean;
  setTheme: (theme: ThemeMode) => Promise<void>;
  setBoardTheme: (boardTheme: BoardTheme) => Promise<void>;
  setSoundEnabled: (enabled: boolean) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (email: string, password: string, username: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  updatePlayerProfile: (patch: { username?: string; photoUrl?: string; country?: string; bio?: string }) => Promise<void>;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const BOOTSTRAP_ADMIN_EMAIL = 'itunuawo18@gmail.com';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [, setAuthVersion] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [playerProfile, setPlayerProfile] = useState<PlayerProfile | null>(null);
  const [userPrivate, setUserPrivate] = useState<UserPrivate | null>(null);
  const [isAdminDoc, setIsAdminDoc] = useState(false);
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('ck_theme');
      if (saved === 'light' || saved === 'dark') return saved;
    }
    return 'dark';
  });
  const [boardTheme, setBoardThemeState] = useState<BoardTheme>('walnut');
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(true);
  const themeRef = React.useRef<ThemeMode>(theme);
  themeRef.current = theme;

  useEffect(() => {
    testConnection();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('ck_theme', theme);
  }, [theme]);

  const ensureInFlightRef = React.useRef<Promise<void> | null>(null);

  const ensureUserRecords = useCallback(async (user: User, preferredUsername?: string) => {
    if (ensureInFlightRef.current) {
      await ensureInFlightRef.current;
    }

    const run = async () => {
      const now = new Date().toISOString();
      const privRef = doc(db, 'users_private', user.uid);
      try {
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid: user.uid,
            email: user.email || '',
            role: 'player',
            banned: false,
            theme: themeRef.current,
            boardTheme: 'walnut',
            soundEnabled: true,
            createdAt: now,
            updatedAt: now,
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users_private/${user.uid}`);
      }

      if (user.emailVerified) {
        const tokenResult = await user.getIdTokenResult();
        if (!tokenResult.claims.email_verified) {
          await user.getIdToken(true);
          await new Promise((resolve) => setTimeout(resolve, 350));
        }

        const playerRef = doc(db, 'players', user.uid);
        const cleaned = (preferredUsername || user.displayName || user.email?.split('@')[0] || 'Player')
          .replace(/[^a-zA-Z0-9_ -]/g, '')
          .trim()
          .slice(0, 24);
        const baseName = cleaned.length >= 2 ? cleaned : `Player_${user.uid.slice(0, 5)}`;

        const playerPayload = {
          uid: user.uid,
          username: baseName,
          usernameLower: baseName.toLowerCase(),
          photoUrl: (user.photoURL || '').slice(0, 500),
          country: '',
          bio: '',
          rating: 1200,
          blitzRating: 1200,
          rapidRating: 1200,
          classicalRating: 1200,
          gamesPlayed: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          winStreak: 0,
          bestWinStreak: 0,
          leaguePoints: 0,
          rewardBalance: 0,
          isOnline: true,
          lastActiveAt: now,
          joinedAt: now,
          updatedAt: now,
        };

        try {
          const playerSnap = await getDoc(playerRef);
          if (!playerSnap.exists()) {
            try {
              await setDoc(playerRef, playerPayload);
            } catch {
              // Force token refresh so Firestore's auth credential listener picks up email_verified: true
              await user.getIdToken(true);
              await new Promise((resolve) => setTimeout(resolve, 450));
              const recheckSnap = await getDoc(playerRef).catch(() => null);
              if (!recheckSnap || !recheckSnap.exists()) {
                await setDoc(playerRef, playerPayload);
              }
            }
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `players/${user.uid}`);
        }
      }
    };

    const p = run().finally(() => {
      if (ensureInFlightRef.current === p) {
        ensureInFlightRef.current = null;
      }
    });
    ensureInFlightRef.current = p;
    await p;
  }, []);

  useEffect(() => {
    const unsubAuth = onIdTokenChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthVersion((v) => v + 1);
      setAuthReady(true);
      if (user) {
        try {
          await ensureUserRecords(user);
        } catch (err) {
          console.error('Failed to initialize user records:', err);
        }
      } else {
        setPlayerProfile(null);
        setUserPrivate(null);
        setIsAdminDoc(false);
      }
    });
    return unsubAuth;
  }, [ensureUserRecords]);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;

    const unsubPriv = onSnapshot(
      doc(db, 'users_private', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserPrivate;
          setUserPrivate(data);
          if (data.theme === 'light' || data.theme === 'dark') setThemeState(data.theme);
          if (data.boardTheme) setBoardThemeState(data.boardTheme);
          if (typeof data.soundEnabled === 'boolean') setSoundEnabledState(data.soundEnabled);
        }
      },
      (err) => {
        console.error('Private user profile listener error:', err.message);
      }
    );

    const unsubPlayer = onSnapshot(
      doc(db, 'players', uid),
      (snap) => {
        if (snap.exists()) {
          setPlayerProfile(snap.data() as PlayerProfile);
        } else {
          setPlayerProfile(null);
        }
      },
      (err) => {
        console.error('Player profile listener error:', err.message);
      }
    );

    const unsubAdmin = onSnapshot(
      doc(db, 'admins', uid),
      (snap) => {
        setIsAdminDoc(snap.exists());
      },
      () => {
        setIsAdminDoc(false);
      }
    );

    return () => {
      unsubPriv();
      unsubPlayer();
      unsubAdmin();
    };
  }, [authReady, firebaseUser]);

  const isAdmin = Boolean(
    firebaseUser?.emailVerified &&
      (isAdminDoc ||
        userPrivate?.role === 'admin' ||
        firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL)
  );

  const setTheme = async (next: ThemeMode) => {
    setThemeState(next);
    if (firebaseUser) {
      try {
        await updateDoc(doc(db, 'users_private', firebaseUser.uid), {
          theme: next,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Local theme already applied
      }
    }
  };

  const setBoardTheme = async (next: BoardTheme) => {
    setBoardThemeState(next);
    if (firebaseUser) {
      try {
        await updateDoc(doc(db, 'users_private', firebaseUser.uid), {
          boardTheme: next,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Ignore if not yet created
      }
    }
  };

  const setSoundEnabled = async (enabled: boolean) => {
    setSoundEnabledState(enabled);
    if (firebaseUser) {
      try {
        await updateDoc(doc(db, 'users_private', firebaseUser.uid), {
          soundEnabled: enabled,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Ignore if not yet created
      }
    }
  };

  const loginWithGoogle = async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    await ensureUserRecords(cred.user);
  };

  const loginWithEmail = async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    await ensureUserRecords(cred.user);
  };

  const signupWithEmail = async (email: string, password: string, username: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (username.trim()) {
      await updateProfile(cred.user, { displayName: username.trim().slice(0, 32) });
    }
    await sendEmailVerification(cred.user);
    await ensureUserRecords(cred.user, username);
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  };

  const resendVerification = async () => {
    if (!auth.currentUser) throw new Error('Sign in first to verify your email.');
    await sendEmailVerification(auth.currentUser);
  };

  const refreshVerification = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified) {
      await auth.currentUser.getIdToken(true);
      setFirebaseUser(auth.currentUser);
      setAuthVersion((v) => v + 1);
      await ensureUserRecords(auth.currentUser);
      return true;
    }
    return false;
  };

  const logout = async () => {
    if (firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'players', firebaseUser.uid), {
          isOnline: false,
          lastActiveAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Proceed with sign out
      }
    }
    await signOut(auth);
  };

  const updatePlayerProfile = async (patch: { username?: string; photoUrl?: string; country?: string; bio?: string }) => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Verify your email address before updating your public profile.');
    }
    const now = new Date().toISOString();
    const cleanPatch: Record<string, unknown> = { updatedAt: now };
    if (patch.username !== undefined) {
      const trimmed = patch.username.trim().slice(0, 32);
      if (trimmed.length < 2) throw new Error('Username must be at least 2 characters.');
      cleanPatch.username = trimmed;
      cleanPatch.usernameLower = trimmed.toLowerCase();
    }
    if (patch.photoUrl !== undefined) {
      const url = patch.photoUrl.trim().slice(0, 500);
      if (url && !/^https?:\/\//i.test(url)) {
        throw new Error('Profile picture URL must begin with https:// or http://.');
      }
      cleanPatch.photoUrl = url;
    }
    if (patch.country !== undefined) cleanPatch.country = patch.country.trim().slice(0, 64);
    if (patch.bio !== undefined) cleanPatch.bio = patch.bio.trim().slice(0, 400);

    try {
      await updateDoc(doc(db, 'players', firebaseUser.uid), cleanPatch);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Unable to save profile changes.');
    }
  };

  const authFetch = useCallback(async (url: string, options: RequestInit = {}) => {
    if (!auth.currentUser) {
      throw new Error('Authentication required.');
    }
    const doFetch = async (forceRefresh: boolean) => {
      const token = await auth.currentUser!.getIdToken(forceRefresh);
      return fetch(url, {
        ...options,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}),
          Authorization: `Bearer ${token}`,
        },
      });
    };
    const res = await doFetch(false);
    if (res.status === 401) {
      return doFetch(true);
    }
    return res;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        authReady,
        playerProfile,
        userPrivate,
        isAdmin,
        theme,
        boardTheme,
        soundEnabled,
        setTheme,
        setBoardTheme,
        setSoundEnabled,
        loginWithGoogle,
        loginWithEmail,
        signupWithEmail,
        resetPassword,
        resendVerification,
        refreshVerification,
        logout,
        updatePlayerProfile,
        authFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
