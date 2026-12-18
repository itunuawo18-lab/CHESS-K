import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { ChessGame, OnlinePlayer, TimeControlCategory } from '../types/chess';
import { playCaptureSound, playCheckSound, playGameEndSound, playMoveSound } from '../lib/sound';
import { Chess } from 'chess.js';

interface SocketContextValue {
  connected: boolean;
  onlinePlayers: OnlinePlayer[];
  inQueue: boolean;
  queueLabel: string | null;
  activeGame: ChessGame | null;
  iamError: string | null;
  socketError: string | null;
  clearSocketError: () => void;
  joinQueue: (timeControl: TimeControlCategory, initialSeconds: number, incrementSeconds: number) => void;
  leaveQueue: () => void;
  joinGameRoom: (gameId: string, gameInit?: ChessGame) => void;
  clearActiveGame: () => void;
  sendMove: (gameId: string, from: string, to: string, promotion?: string) => void;
  resignGame: (gameId: string) => void;
  offerDraw: (gameId: string) => void;
  acceptDraw: (gameId: string) => void;
  declineDraw: (gameId: string) => void;
  sendChatMessage: (gameId: string, text: string) => void;
  acceptMatchInvite: (invite: {
    id: string;
    fromUid: string;
    fromUsername: string;
    timeControl?: TimeControlCategory;
    initialSeconds?: number;
    incrementSeconds?: number;
  }) => Promise<ChessGame | null>;
}

const SocketContext = createContext<SocketContextValue | null>(null);

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, playerProfile, soundEnabled } = useAuth();
  const wsRef = useRef<WebSocket | null>(null);
  const authenticatedRef = useRef(false);
  const ensureConnectedRef = useRef<(() => void) | null>(null);

  const [connected, setConnected] = useState(false);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayer[]>([]);
  const [inQueue, setInQueue] = useState(false);
  const [queueLabel, setQueueLabel] = useState<string | null>(null);
  const [activeGame, setActiveGame] = useState<ChessGame | null>(null);
  const [iamError, setIamError] = useState<string | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);

  const prevMovesLenRef = useRef<number>(0);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const firebaseUserRef = useRef(firebaseUser);
  firebaseUserRef.current = firebaseUser;
  const playerProfileRef = useRef(playerProfile);
  playerProfileRef.current = playerProfile;
  const activeGameRef = useRef(activeGame);
  activeGameRef.current = activeGame;
  const inQueueRef = useRef(inQueue);
  inQueueRef.current = inQueue;
  const dismissedGameIdsRef = useRef<Set<string>>(new Set());

  const verifiedUid = firebaseUser?.emailVerified ? firebaseUser.uid : null;

  const applyGameUpdate = useCallback((g: ChessGame, isMatchFound = false) => {
    const current = activeGameRef.current;
    if (
      current &&
      current.id === g.id &&
      current.status === 'completed' &&
      g.status !== 'completed'
    ) {
      return;
    }
    if (
      current &&
      current.id === g.id &&
      current.status !== 'completed' &&
      g.status !== 'completed' &&
      (g.moves?.length || 0) < (current.moves?.length || 0)
    ) {
      return;
    }

    if (isMatchFound) {
      setInQueue(false);
      setQueueLabel(null);
    }

    if (
      current?.id === g.id &&
      current.status === 'waiting' &&
      g.status === 'active'
    ) {
      playMoveSound(soundEnabledRef.current);
    }

    const prevLen = current?.id === g.id ? prevMovesLenRef.current : (g.moves?.length || 0);
    const nextLen = g.moves?.length || 0;
    if (current?.id === g.id) {
      if (nextLen > prevLen) {
        const lastSan = g.moves[nextLen - 1] || '';
        let inCheck = false;
        try {
          inCheck = new Chess(g.fen).inCheck();
        } catch {
          inCheck = false;
        }
        if (g.status === 'completed') {
          playGameEndSound(soundEnabledRef.current);
        } else if (inCheck) {
          playCheckSound(soundEnabledRef.current);
        } else if (lastSan.includes('x')) {
          playCaptureSound(soundEnabledRef.current);
        } else {
          playMoveSound(soundEnabledRef.current);
        }
      } else if (g.status === 'completed' && current.status !== 'completed') {
        playGameEndSound(soundEnabledRef.current);
      }
    }
    prevMovesLenRef.current = nextLen;
    setActiveGame(g);
  }, []);

  const applyServerMessage = useCallback(
    (msg: Record<string, unknown>) => {
      const type = String(msg.type || '');
      if (type === 'online_players') {
        setOnlinePlayers((msg.players as OnlinePlayer[]) || []);
      } else if (type === 'queue_joined') {
        setInQueue(true);
        const tc = String(msg.timeControl || 'blitz').toUpperCase();
        const mins = Math.floor(Number(msg.initialSeconds || 300) / 60);
        const inc = Number(msg.incrementSeconds || 0);
        setQueueLabel(`${tc} ${mins}+${inc}`);
      } else if (type === 'queue_left') {
        setInQueue(false);
        setQueueLabel(null);
      } else if (type === 'match_found' || type === 'game_state') {
        if (msg.game) {
          applyGameUpdate(msg.game as ChessGame, type === 'match_found');
        }
      } else if (type === 'game_persistence_error') {
        if (msg.iamError) {
          setIamError(String(msg.error || ''));
        } else {
          setSocketError(String(msg.error || 'Failed to persist match results.'));
        }
      } else if (type === 'error') {
        const errMsg = String(msg.error || 'Match error.');
        if (errMsg === 'Authenticate socket first.') {
          authenticatedRef.current = false;
          return;
        }
        setSocketError(errMsg);
      }
    },
    [applyGameUpdate]
  );

  // Load initial online players via REST even when guest
  useEffect(() => {
    fetch('/api/online-players')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.players) setOnlinePlayers(data.players);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!verifiedUid) {
      authenticatedRef.current = false;
      ensureConnectedRef.current = null;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnected(false);
      setInQueue(false);
      setQueueLabel(null);
      setSocketError(null);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let connecting = false;
    let backoffMs = 1500;
    let httpHealthy = false;

    const updateConnectedState = () => {
      if (cancelled) return;
      setConnected(authenticatedRef.current || httpHealthy);
    };

    const syncViaHttp = async (forceRefreshToken = false): Promise<void> => {
      if (cancelled) return;
      const currentUser = firebaseUserRef.current;
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        const token = await currentUser.getIdToken(forceRefreshToken);
        if (cancelled) return;
        const profile = playerProfileRef.current;
        const username =
          profile?.username || currentUser.displayName || currentUser.email?.split('@')[0] || 'Player';
        const rating = profile?.rating || 1200;
        const params = new URLSearchParams({
          username,
          rating: String(rating),
        });
        const currentGame = activeGameRef.current;
        if (currentGame?.id) {
          params.set('gameId', currentGame.id);
        }
        const res = await fetch(`/api/realtime/sync?${params.toString()}`, {
          credentials: 'same-origin',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.status === 401 && !forceRefreshToken) {
          return syncViaHttp(true);
        }
        if (!res.ok) {
          httpHealthy = false;
          updateConnectedState();
          return;
        }
        const data = await res.json().catch(() => null);
        if (cancelled || !data?.ok) {
          httpHealthy = false;
          updateConnectedState();
          return;
        }

        httpHealthy = true;
        setSocketError(null);
        updateConnectedState();

        if (Array.isArray(data.players)) {
          setOnlinePlayers(data.players);
        }
        if (typeof data.inQueue === 'boolean') {
          setInQueue(data.inQueue);
          setQueueLabel(data.queueLabel || null);
        }
        if (data.game) {
          const incoming = data.game as ChessGame;
          const hadGame = Boolean(activeGameRef.current && activeGameRef.current.id === incoming.id);
          const matchedFromQueue = Boolean(inQueueRef.current && incoming.status === 'active');
          const newlyActive = Boolean(
            !activeGameRef.current &&
              incoming.status === 'active' &&
              !dismissedGameIdsRef.current.has(incoming.id)
          );
          if (hadGame || matchedFromQueue || newlyActive) {
            applyGameUpdate(incoming, matchedFromQueue || newlyActive);
          }
        }
        if (data.persistenceError) {
          if (data.persistenceError.iamError) {
            setIamError(data.persistenceError.error);
          } else if (data.persistenceError.error) {
            setSocketError(data.persistenceError.error);
          }
        }
      } catch {
        httpHealthy = false;
        updateConnectedState();
      }
    };

    const scheduleHttpSync = (immediate = false) => {
      if (cancelled) return;
      if (syncTimer) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
      const nextDelay = immediate
        ? 50
        : authenticatedRef.current
          ? 12000
          : inQueueRef.current || (activeGameRef.current && activeGameRef.current.status !== 'completed')
            ? 1000
            : 4000;

      syncTimer = setTimeout(async () => {
        syncTimer = null;
        if (cancelled) return;
        if (!authenticatedRef.current) {
          await syncViaHttp();
        }
        scheduleHttpSync(false);
      }, nextDelay);
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer) return;
      const delay = backoffMs;
      backoffMs = Math.min(10000, backoffMs + 1500);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (cancelled || connecting) return;
      const currentWs = wsRef.current;
      if (
        currentWs &&
        (currentWs.readyState === WebSocket.OPEN || currentWs.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      const currentUser = firebaseUserRef.current;
      if (!currentUser || !currentUser.emailVerified) return;

      connecting = true;
      try {
        const token = await currentUser.getIdToken();
        if (cancelled) {
          connecting = false;
          return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;
        authenticatedRef.current = false;

        ws.onopen = () => {
          connecting = false;
          if (cancelled || wsRef.current !== ws) {
            ws.close();
            return;
          }
          const profile = playerProfileRef.current;
          const user = firebaseUserRef.current;
          ws.send(
            JSON.stringify({
              type: 'auth',
              token,
              username: profile?.username || user?.displayName || user?.email?.split('@')[0] || 'Player',
              rating: profile?.rating || 1200,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
            if (msg.type === 'pong') return;

            if (msg.type === 'authenticated') {
              authenticatedRef.current = true;
              backoffMs = 1500;
              setSocketError(null);
              updateConnectedState();

              const currentActive = activeGameRef.current;
              if (currentActive && currentActive.status !== 'completed' && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: 'join_game',
                    gameId: currentActive.id,
                    gameInit: currentActive,
                  })
                );
              }
              return;
            }

            applyServerMessage(msg);
          } catch {
            // Ignore malformed socket message
          }
        };

        ws.onerror = () => {
          connecting = false;
        };

        ws.onclose = () => {
          connecting = false;
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          authenticatedRef.current = false;
          updateConnectedState();
          if (!cancelled) {
            scheduleHttpSync(true);
            scheduleReconnect();
          }
        };
      } catch {
        connecting = false;
        if (!cancelled) {
          scheduleReconnect();
        }
      }
    };

    const ensureConnected = () => {
      if (cancelled) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      backoffMs = 1500;
      void connect();
    };

    ensureConnectedRef.current = ensureConnected;
    void syncViaHttp();
    scheduleHttpSync(false);
    void connect();

    heartbeatTimer = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20000);

    const handleWakeup = () => {
      if (document.visibilityState === 'hidden') return;
      const currentWs = wsRef.current;
      if (!currentWs || currentWs.readyState === WebSocket.CLOSED || currentWs.readyState === WebSocket.CLOSING) {
        ensureConnected();
        void syncViaHttp();
      }
    };

    window.addEventListener('focus', handleWakeup);
    window.addEventListener('online', handleWakeup);
    document.addEventListener('visibilitychange', handleWakeup);

    return () => {
      cancelled = true;
      ensureConnectedRef.current = null;
      authenticatedRef.current = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener('focus', handleWakeup);
      window.removeEventListener('online', handleWakeup);
      document.removeEventListener('visibilitychange', handleWakeup);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [verifiedUid, applyGameUpdate, applyServerMessage]);

  // Keep live presence synced when profile loads or rating updates without tearing down socket
  useEffect(() => {
    if (!playerProfile) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && authenticatedRef.current) {
      ws.send(
        JSON.stringify({
          type: 'update_presence',
          username: playerProfile.username,
          rating: playerProfile.rating,
        })
      );
    }
  }, [playerProfile?.username, playerProfile?.rating]);

  const postRealtimeAction = useCallback(
    async (
      payload: Record<string, unknown>,
      attempt = 0,
      forceRefreshToken = false
    ): Promise<Record<string, unknown>> => {
      const currentUser = firebaseUserRef.current;
      if (!currentUser || !currentUser.emailVerified) {
        throw new Error('Sign in with a verified email account to play online.');
      }

      const token = await currentUser.getIdToken(forceRefreshToken);
      const profile = playerProfileRef.current;

      let res: Response;
      try {
        res = await fetch('/api/realtime/action', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            ...payload,
            username:
              profile?.username || currentUser.displayName || currentUser.email?.split('@')[0] || 'Player',
            rating: profile?.rating || 1200,
          }),
        });
      } catch {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          return postRealtimeAction(payload, attempt + 1, forceRefreshToken);
        }
        throw new Error('Unable to reach match server. Please check your connection and try again.');
      }

      if (res.status === 401 && !forceRefreshToken) {
        return postRealtimeAction(payload, attempt, true);
      }

      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text().catch(() => '');
      let data: Record<string, unknown> | null = null;
      if (rawText && contentType.includes('application/json')) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = null;
        }
      } else if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = null;
        }
      }

      if (!res.ok || !data) {
        if (attempt < 2 && (res.status >= 500 || res.status === 404 || !data)) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          return postRealtimeAction(payload, attempt + 1, forceRefreshToken);
        }
        if (res.redirected || (!data && contentType.includes('text/html'))) {
          throw new Error(
            `Match server returned a login/HTML page (HTTP ${res.status}). If using the Shared URL or another browser, open the Development App URL with an active session.`
          );
        }
        throw new Error(
          (data?.error as string) || `Unable to reach match server (HTTP ${res.status}). Please try again.`
        );
      }

      return data;
    },
    []
  );

  const sendPayload = useCallback(
    (payload: Record<string, unknown>) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && authenticatedRef.current) {
        setSocketError(null);
        ws.send(JSON.stringify(payload));
        return;
      }

      const currentUser = firebaseUserRef.current;
      if (!currentUser || !currentUser.emailVerified) {
        setSocketError('Sign in with a verified email account to play online.');
        return;
      }

      setSocketError(null);
      ensureConnectedRef.current?.();

      void (async () => {
        try {
          const data = await postRealtimeAction(payload);
          setConnected(true);
          if (Array.isArray(data.players)) {
            setOnlinePlayers(data.players as OnlinePlayer[]);
          }
          if (typeof data.inQueue === 'boolean') {
            setInQueue(data.inQueue);
            setQueueLabel((data.queueLabel as string) || null);
          }
          if (Array.isArray(data.events)) {
            for (const evt of data.events) {
              applyServerMessage(evt as Record<string, unknown>);
            }
          } else if (data.game) {
            applyGameUpdate(data.game as ChessGame, false);
          }
        } catch (err) {
          setSocketError(err instanceof Error ? err.message : 'Unable to reach match server. Please try again.');
        }
      })();
    },
    [applyGameUpdate, applyServerMessage, postRealtimeAction]
  );

  const joinQueue = (timeControl: TimeControlCategory, initialSeconds: number, incrementSeconds: number) => {
    sendPayload({ type: 'join_queue', timeControl, initialSeconds, incrementSeconds });
  };

  const leaveQueue = () => {
    setInQueue(false);
    setQueueLabel(null);
    sendPayload({ type: 'leave_queue' });
  };

  const joinGameRoom = (gameId: string, gameInit?: ChessGame) => {
    dismissedGameIdsRef.current.delete(gameId);
    prevMovesLenRef.current = gameInit?.moves?.length || 0;
    if (gameInit) setActiveGame(gameInit);
    sendPayload({ type: 'join_game', gameId, gameInit });
  };

  const clearActiveGame = () => {
    const prevId = activeGameRef.current?.id;
    if (prevId && activeGameRef.current?.status !== 'waiting') {
      dismissedGameIdsRef.current.add(prevId);
    }
    prevMovesLenRef.current = 0;
    setActiveGame(null);
    if (prevId && firebaseUserRef.current?.emailVerified) {
      sendPayload({ type: 'leave_game', gameId: prevId });
    }
  };

  const sendMove = (gameId: string, from: string, to: string, promotion?: string) => {
    sendPayload({ type: 'move', gameId, from, to, promotion });
  };

  const resignGame = (gameId: string) => sendPayload({ type: 'resign', gameId });
  const offerDraw = (gameId: string) => sendPayload({ type: 'offer_draw', gameId });
  const acceptDraw = (gameId: string) => sendPayload({ type: 'accept_draw', gameId });
  const declineDraw = (gameId: string) => sendPayload({ type: 'decline_draw', gameId });
  const sendChatMessage = (gameId: string, text: string) => sendPayload({ type: 'chat_message', gameId, text });

  const acceptMatchInvite = async (invite: {
    id: string;
    fromUid: string;
    fromUsername: string;
    timeControl?: TimeControlCategory;
    initialSeconds?: number;
    incrementSeconds?: number;
  }): Promise<ChessGame | null> => {
    const currentUser = firebaseUserRef.current;
    if (!currentUser || !currentUser.emailVerified) return null;
    const data = await postRealtimeAction({
      type: 'accept_match_invite',
      inviteId: invite.id,
      fromUid: invite.fromUid,
      fromUsername: invite.fromUsername,
      timeControl: invite.timeControl || 'blitz',
      initialSeconds: invite.initialSeconds || 300,
      incrementSeconds: invite.incrementSeconds || 2,
    });
    if (!data?.game) {
      throw new Error((data?.error as string) || 'Unable to start invited match.');
    }
    const createdGame = data.game as ChessGame;
    dismissedGameIdsRef.current.delete(createdGame.id);
    applyGameUpdate(createdGame, true);
    return createdGame;
  };

  const clearSocketError = useCallback(() => {
    setSocketError(null);
  }, []);

  return (
    <SocketContext.Provider
      value={{
        connected,
        onlinePlayers,
        inQueue,
        queueLabel,
        activeGame,
        iamError,
        socketError,
        clearSocketError,
        joinQueue,
        leaveQueue,
        joinGameRoom,
        clearActiveGame,
        sendMove,
        resignGame,
        offerDraw,
        acceptDraw,
        declineDraw,
        sendChatMessage,
        acceptMatchInvite,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
};

export function useSocket(): SocketContextValue {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
