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
    if (!firebaseUser || !firebaseUser.emailVerified) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled) return;
      try {
        const token = await firebaseUser.getIdToken();
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          setConnected(true);
          setSocketError(null);
          ws.send(
            JSON.stringify({
              type: 'auth',
              token,
              username: playerProfile?.username || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Player',
              rating: playerProfile?.rating || 1200,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data));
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
              setSocketError(msg.error);
            }
          } catch {
            // Ignore malformed socket message
          }
        };

        ws.onclose = () => {
          setConnected(false);
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, 3000);
          }
        };
      } catch {
        if (!cancelled) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [firebaseUser, playerProfile?.username, playerProfile?.rating]);

  const sendPayload = useCallback((payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    } else {
      setSocketError('Real-time match connection is reconnecting. Please try again in a moment.');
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
