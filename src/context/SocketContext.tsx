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
  joinQueue: (timeControl: TimeControlCategory, initialSeconds: number, incrementSeconds: number) => void;
  leaveQueue: () => void;
  joinGameRoom: (gameId: string, gameInit?: ChessGame) => void;
  clearActiveGame: () => void;
  sendMove: (gameId: string, from: string, to: string, promotion?: string) => void;
  resignGame: (gameId: string) => void;
  offerDraw: (gameId: string) => void;
  acceptDraw: (gameId: string) => void;
  declineDraw: (gameId: string) => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, playerProfile, soundEnabled } = useAuth();
  const wsRef = useRef<WebSocket | null>(null);
  const authenticatedRef = useRef(false);
  const pendingPayloadsRef = useRef<unknown[]>([]);
  const pendingErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const verifiedUid = firebaseUser?.emailVerified ? firebaseUser.uid : null;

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
      pendingPayloadsRef.current = [];
      if (pendingErrorTimerRef.current) {
        clearTimeout(pendingErrorTimerRef.current);
        pendingErrorTimerRef.current = null;
      }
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
    let connecting = false;
    let backoffMs = 1000;

    const clearPendingErrorTimer = () => {
      if (pendingErrorTimerRef.current) {
        clearTimeout(pendingErrorTimerRef.current);
        pendingErrorTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer) return;
      const delay = backoffMs;
      backoffMs = Math.min(5000, backoffMs + 1000);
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
            const msg = JSON.parse(String(event.data));
            if (msg.type === 'pong') return;

            if (msg.type === 'authenticated') {
              authenticatedRef.current = true;
              backoffMs = 1000;
              clearPendingErrorTimer();
              setConnected(true);
              setSocketError(null);

              const currentActive = activeGameRef.current;
              if (currentActive && currentActive.status !== 'completed') {
                const alreadyQueuedJoin = pendingPayloadsRef.current.some(
                  (p) =>
                    typeof p === 'object' &&
                    p !== null &&
                    (p as { type?: string; gameId?: string }).type === 'join_game' &&
                    (p as { gameId?: string }).gameId === currentActive.id
                );
                if (!alreadyQueuedJoin && ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({
                      type: 'join_game',
                      gameId: currentActive.id,
                      gameInit: currentActive,
                    })
                  );
                }
              }

              if (pendingPayloadsRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
                const queued = pendingPayloadsRef.current.splice(0, pendingPayloadsRef.current.length);
                for (const item of queued) {
                  ws.send(JSON.stringify(item));
                }
              }
              return;
            }

            if (msg.type === 'online_players') {
              setOnlinePlayers(msg.players || []);
            } else if (msg.type === 'queue_joined') {
              setInQueue(true);
              setQueueLabel(`${msg.timeControl.toUpperCase()} ${Math.floor(msg.initialSeconds / 60)}+${msg.incrementSeconds}`);
            } else if (msg.type === 'queue_left') {
              setInQueue(false);
              setQueueLabel(null);
            } else if (msg.type === 'match_found' || msg.type === 'game_state') {
              if (msg.type === 'match_found') {
                setInQueue(false);
                setQueueLabel(null);
              }
              const g = msg.game as ChessGame;
              const prevLen = prevMovesLenRef.current;
              const nextLen = g.moves?.length || 0;
              if (nextLen > prevLen) {
                const lastSan = g.moves[nextLen - 1] || '';
                const c = new Chess(g.fen);
                if (g.status === 'completed') {
                  playGameEndSound(soundEnabledRef.current);
                } else if (c.inCheck()) {
                  playCheckSound(soundEnabledRef.current);
                } else if (lastSan.includes('x')) {
                  playCaptureSound(soundEnabledRef.current);
                } else {
                  playMoveSound(soundEnabledRef.current);
                }
              } else if (g.status === 'completed' && prevLen > 0) {
                playGameEndSound(soundEnabledRef.current);
              }
              prevMovesLenRef.current = nextLen;
              setActiveGame(g);
            } else if (msg.type === 'game_persistence_error') {
              if (msg.iamError) {
                setIamError(msg.error);
              } else {
                setSocketError(msg.error);
              }
            } else if (msg.type === 'error') {
              if (msg.error === 'Authenticate socket first.') {
                authenticatedRef.current = false;
                setConnected(false);
                return;
              }
              setSocketError(msg.error);
            }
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
          setConnected(false);
          if (!cancelled) {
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
      backoffMs = 1000;
      void connect();
    };

    ensureConnectedRef.current = ensureConnected;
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
      }
    };

    window.addEventListener('focus', handleWakeup);
    window.addEventListener('online', handleWakeup);
    document.addEventListener('visibilitychange', handleWakeup);

    return () => {
      cancelled = true;
      ensureConnectedRef.current = null;
      authenticatedRef.current = false;
      clearPendingErrorTimer();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      window.removeEventListener('focus', handleWakeup);
      window.removeEventListener('online', handleWakeup);
      document.removeEventListener('visibilitychange', handleWakeup);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [verifiedUid]);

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

  const sendPayload = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && authenticatedRef.current) {
      setSocketError(null);
      ws.send(JSON.stringify(payload));
      return;
    }

    if (pendingPayloadsRef.current.length >= 20) {
      pendingPayloadsRef.current.shift();
    }
    pendingPayloadsRef.current.push(payload);
    setSocketError(null);
    ensureConnectedRef.current?.();

    if (!pendingErrorTimerRef.current) {
      pendingErrorTimerRef.current = setTimeout(() => {
        pendingErrorTimerRef.current = null;
        if (pendingPayloadsRef.current.length > 0 && !authenticatedRef.current) {
          setSocketError('Real-time match connection is reconnecting. Please try again in a moment.');
        }
      }, 6000);
    }
  }, []);

  const joinQueue = (timeControl: TimeControlCategory, initialSeconds: number, incrementSeconds: number) => {
    sendPayload({ type: 'join_queue', timeControl, initialSeconds, incrementSeconds });
  };

  const leaveQueue = () => {
    setInQueue(false);
    setQueueLabel(null);
    sendPayload({ type: 'leave_queue' });
  };

  const joinGameRoom = (gameId: string, gameInit?: ChessGame) => {
    prevMovesLenRef.current = gameInit?.moves?.length || 0;
    if (gameInit) setActiveGame(gameInit);
    sendPayload({ type: 'join_game', gameId, gameInit });
  };

  const clearActiveGame = () => {
    prevMovesLenRef.current = 0;
    setActiveGame(null);
  };

  const sendMove = (gameId: string, from: string, to: string, promotion?: string) => {
    sendPayload({ type: 'move', gameId, from, to, promotion });
  };

  const resignGame = (gameId: string) => sendPayload({ type: 'resign', gameId });
  const offerDraw = (gameId: string) => sendPayload({ type: 'offer_draw', gameId });
  const acceptDraw = (gameId: string) => sendPayload({ type: 'accept_draw', gameId });
  const declineDraw = (gameId: string) => sendPayload({ type: 'decline_draw', gameId });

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
        joinQueue,
        leaveQueue,
        joinGameRoom,
        clearActiveGame,
        sendMove,
        resignGame,
        offerDraw,
        acceptDraw,
        declineDraw,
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
