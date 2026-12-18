import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, Square } from 'chess.js';
import { BoardTheme } from '../types/chess';
import { ChessPieceSvg } from './ChessPieceSvg';

export interface BoardArrow {
  from: string;
  to: string;
  color?: 'emerald' | 'amber' | 'rose';
}

interface ChessBoardProps {
  fen: string;
  orientation?: 'w' | 'b';
  interactive?: boolean;
  allowedColor?: 'w' | 'b' | 'both' | null;
  allowPremove?: boolean;
  boardTheme?: BoardTheme;
  lastMove?: { from: string; to: string } | null;
  suggestedMove?: { from: string; to: string } | null;
  hintSquare?: string | null;
  onMove?: (from: string, to: string, promotion?: string) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

const THEME_PALETTES: Record<
  BoardTheme,
  { light: string; dark: string; lightText: string; darkText: string }
> = {
  walnut: {
    light: 'bg-[#EED9B7]',
    dark: 'bg-[#A16F46]',
    lightText: 'text-[#734925]',
    darkText: 'text-[#F6E6CA]',
  },
  slate: {
    light: 'bg-slate-200',
    dark: 'bg-slate-600',
    lightText: 'text-slate-600',
    darkText: 'text-slate-200',
  },
  emerald: {
    light: 'bg-[#EEEED2]',
    dark: 'bg-[#769656]',
    lightText: 'text-[#55713B]',
    darkText: 'text-[#EEEED2]',
  },
};

function squareToPercent(sq: string, orientation: 'w' | 'b'): { x: number; y: number } | null {
  const f = FILES.indexOf(sq[0]);
  const r = RANKS.indexOf(sq[1]);
  if (f === -1 || r === -1) return null;
  const col = orientation === 'w' ? f : 7 - f;
  const row = orientation === 'w' ? r : 7 - r;
  return { x: col * 12.5 + 6.25, y: row * 12.5 + 6.25 };
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation = 'w',
  interactive = true,
  allowedColor = 'both',
  allowPremove = false,
  boardTheme = 'emerald',
  lastMove = null,
  suggestedMove = null,
  hintSquare = null,
  onMove,
}) => {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [premove, setPremove] = useState<{ from: Square; to: Square } | null>(null);
  const [markedSquares, setMarkedSquares] = useState<Record<string, boolean>>({});
  const [drawnArrows, setDrawnArrows] = useState<BoardArrow[]>([]);
  const rightDragStartRef = useRef<Square | null>(null);

  // Pointer drag state
  const [dragState, setDragState] = useState<{
    from: Square;
    pieceColor: 'w' | 'b';
    pieceType: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
    clientX: number;
    clientY: number;
    hoverSquare: Square | null;
    moved: boolean;
  } | null>(null);
  const dragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  // Clear selection/annotations when FEN changes, and auto-execute queued premove if legal
  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromotion(null);
    if (!premove || !interactive || !onMove) return;

    const myTurnColor = allowedColor === 'w' || allowedColor === 'b' ? allowedColor : null;
    if (!myTurnColor || chess.turn() !== myTurnColor) return;

    const legal = chess.moves({ square: premove.from, verbose: true });
    const match = legal.find((m) => m.to === premove.to);
    setPremove(null);
    if (match) {
      const piece = chess.get(premove.from);
      const isPromo =
        piece?.type === 'p' &&
        ((piece.color === 'w' && premove.to[1] === '8') || (piece.color === 'b' && premove.to[1] === '1'));
      onMove(premove.from, premove.to, isPromo ? 'q' : undefined);
    }
  }, [fen]);

  const legalDestinations = useMemo(() => {
    if (!selectedSquare) return new Map<string, boolean>();
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    const map = new Map<string, boolean>();
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, selectedSquare]);

  const checkedKingSquare = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    const board = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = board[r][c];
        if (piece && piece.type === 'k' && piece.color === turn) {
          return `${FILES[c]}${RANKS[r]}`;
        }
      }
    }
    return null;
  }, [chess]);

  const filesOrder = orientation === 'w' ? FILES : [...FILES].reverse();
  const ranksOrder = orientation === 'w' ? RANKS : [...RANKS].reverse();
  const palette = THEME_PALETTES[boardTheme] || THEME_PALETTES.emerald;

  const canSelectForTurn = (color: 'w' | 'b') => {
    if (!interactive) return false;
    if (chess.turn() !== color) return false;
    if (allowedColor === 'both') return true;
    return allowedColor === color;
  };

  const canSelectForPremove = (color: 'w' | 'b') => {
    if (!interactive || !allowPremove) return false;
    if (allowedColor !== 'w' && allowedColor !== 'b') return false;
    return color === allowedColor && chess.turn() !== allowedColor;
  };

  const pointToSquare = (clientX: number, clientY: number): Square | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    const colIdx = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const rowIdx = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    return `${filesOrder[colIdx]}${ranksOrder[rowIdx]}` as Square;
  };

  const executeOrQueueMove = (from: Square, to: Square) => {
    if (!interactive || !onMove || from === to) return false;

    const piece = chess.get(from);
    if (!piece) return false;

    // Live turn move
    if (canSelectForTurn(piece.color)) {
      const legal = chess.moves({ square: from, verbose: true });
      const found = legal.find((m) => m.to === to);
      if (!found) return false;

      const isPromotion =
        piece.type === 'p' &&
        ((piece.color === 'w' && to[1] === '8') || (piece.color === 'b' && to[1] === '1'));
      if (isPromotion) {
        setPendingPromotion({ from, to });
        return true;
      }
      onMove(from, to);
      setSelectedSquare(null);
      return true;
    }

    // Premove on opponent's turn
    if (canSelectForPremove(piece.color)) {
      setPremove({ from, to });
      setSelectedSquare(null);
      return true;
    }

    return false;
  };

  // Global pointer move/up listeners while dragging a piece
  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const start = dragStartPosRef.current;
      const dist = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) : 10;
      const hoverSquare = pointToSquare(e.clientX, e.clientY);
      setDragState((prev) =>
        prev
          ? {
              ...prev,
              clientX: e.clientX,
              clientY: e.clientY,
              hoverSquare,
              moved: prev.moved || dist > 5,
            }
          : null
      );
    };

    const handleUp = (e: PointerEvent) => {
      const dropSquare = pointToSquare(e.clientX, e.clientY);
      if (dragState.moved && dropSquare && dropSquare !== dragState.from) {
        executeOrQueueMove(dragState.from, dropSquare);
        suppressNextClickRef.current = true;
      }
      dragStartPosRef.current = null;
      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragState, fen, orientation, interactive, allowedColor, allowPremove]);

  const handleSquarePointerDown = (e: React.PointerEvent, sq: Square) => {
    if (e.button === 2) {
      rightDragStartRef.current = sq;
      return;
    }
    if (e.button !== 0) return;

    // Clear right-click annotations on left click
    if (Object.keys(markedSquares).length > 0 || drawnArrows.length > 0) {
      setMarkedSquares({});
      setDrawnArrows([]);
    }

    if (!interactive || !onMove) return;
    const piece = chess.get(sq);
    if (piece && (canSelectForTurn(piece.color) || canSelectForPremove(piece.color))) {
      dragStartPosRef.current = { x: e.clientX, y: e.clientY };
      setSelectedSquare(sq);
      setDragState({
        from: sq,
        pieceColor: piece.color,
        pieceType: piece.type,
        clientX: e.clientX,
        clientY: e.clientY,
        hoverSquare: sq,
        moved: false,
      });
    }
  };

  const handleSquarePointerUp = (e: React.PointerEvent, sq: Square) => {
    if (e.button === 2 && rightDragStartRef.current) {
      const start = rightDragStartRef.current;
      rightDragStartRef.current = null;
      if (start === sq) {
        setMarkedSquares((prev) => {
          const next = { ...prev };
          if (next[sq]) delete next[sq];
          else next[sq] = true;
          return next;
        });
      } else {
        setDrawnArrows((prev) => {
          const exists = prev.some((a) => a.from === start && a.to === sq);
          if (exists) return prev.filter((a) => !(a.from === start && a.to === sq));
          return [...prev, { from: start, to: sq, color: 'emerald' }];
        });
      }
    }
  };

  const handleSquareClick = (sq: Square) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (!interactive || !onMove) return;

    if (selectedSquare && selectedSquare !== sq) {
      if (executeOrQueueMove(selectedSquare, sq)) {
        return;
      }
    }

    const piece = chess.get(sq);
    if (piece && (canSelectForTurn(piece.color) || canSelectForPremove(piece.color))) {
      setSelectedSquare(selectedSquare === sq ? null : sq);
      return;
    }

    setSelectedSquare(null);
    if (premove) setPremove(null);
  };

  const confirmPromotion = (piece: 'q' | 'r' | 'b' | 'n') => {
    if (!pendingPromotion || !onMove) return;
    onMove(pendingPromotion.from, pendingPromotion.to, piece);
    setPendingPromotion(null);
    setSelectedSquare(null);
  };

  const allArrows: BoardArrow[] = useMemo(() => {
    const list = [...drawnArrows];
    if (suggestedMove) {
      list.push({ from: suggestedMove.from, to: suggestedMove.to, color: 'emerald' });
    }
    return list;
  }, [drawnArrows, suggestedMove]);

  return (
    <div className="relative select-none w-full max-w-[580px] mx-auto">
      <div
        ref={boardRef}
        onContextMenu={(e) => {
          e.preventDefault();
          if (premove) setPremove(null);
        }}
        className="relative aspect-square w-full grid grid-cols-8 grid-rows-8 rounded-lg overflow-hidden border border-slate-300 dark:border-zinc-700/80 shadow-md touch-none"
      >
        {ranksOrder.map((rank, rIdx) =>
          filesOrder.map((file, fIdx) => {
            const sq = `${file}${rank}` as Square;
            const fileIndex = FILES.indexOf(file);
            const rankIndex = RANKS.indexOf(rank);
            const isLight = (fileIndex + rankIndex) % 2 === 0;
            const piece = chess.get(sq);
            const isSelected = selectedSquare === sq;
            const isDest = legalDestinations.has(sq);
            const isCapture = legalDestinations.get(sq);
            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isPremoveSq = premove && (premove.from === sq || premove.to === sq);
            const isCheck = checkedKingSquare === sq;
            const isMarked = Boolean(markedSquares[sq]);
            const isHint = hintSquare === sq;
            const isDragTarget = dragState?.moved && dragState.hoverSquare === sq;
            const isDraggedOrigin = dragState?.moved && dragState.from === sq;

            return (
              <button
                key={sq}
                type="button"
                onPointerDown={(e) => handleSquarePointerDown(e, sq)}
                onPointerUp={(e) => handleSquarePointerUp(e, sq)}
                onClick={() => handleSquareClick(sq)}
                aria-label={`Square ${sq}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : ''}`}
                className={`relative flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isLight ? palette.light : palette.dark
                }`}
              >
                {isLast && (
                  <span className="absolute inset-0 bg-amber-400/35 pointer-events-none" />
                )}
                {isSelected && (
                  <span className="absolute inset-0 bg-amber-400/45 pointer-events-none" />
                )}
                {isPremoveSq && (
                  <span className="absolute inset-0 bg-sky-500/45 pointer-events-none" />
                )}
                {isHint && (
                  <span className="absolute inset-0 bg-emerald-400/45 pointer-events-none" />
                )}
                {isMarked && (
                  <span className="absolute inset-0 bg-rose-500/45 pointer-events-none" />
                )}
                {isCheck && (
                  <span
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(225,29,72,0.85) 0%, rgba(225,29,72,0.45) 55%, transparent 78%)',
                    }}
                  />
                )}
                {isDragTarget && (
                  <span className="absolute inset-0 ring-3 ring-inset ring-white/75 pointer-events-none z-10" />
                )}

                {/* Rank coordinate on left column */}
                {fIdx === 0 && (
                  <span
                    className={`absolute top-0.5 left-1 text-[10px] font-mono font-semibold pointer-events-none ${
                      isLight ? palette.lightText : palette.darkText
                    }`}
                  >
                    {rank}
                  </span>
                )}
                {/* File coordinate on bottom row */}
                {rIdx === 7 && (
                  <span
                    className={`absolute bottom-0.5 right-1 text-[10px] font-mono font-semibold pointer-events-none ${
                      isLight ? palette.lightText : palette.darkText
                    }`}
                  >
                    {file}
                  </span>
                )}

                {/* Legal move dot or capture ring */}
                {isDest && !isCapture && (
                  <span className="w-3.5 h-3.5 rounded-full bg-zinc-900/25 pointer-events-none z-10" />
                )}
                {isDest && isCapture && (
                  <span className="absolute inset-1 rounded-full border-[5px] border-zinc-900/28 pointer-events-none z-10" />
                )}

                {piece && !isDraggedOrigin && (
                  <div className="relative z-20 w-full h-full flex items-center justify-center">
                    <ChessPieceSvg color={piece.color} type={piece.type} />
                  </div>
                )}
              </button>
            );
          })
        )}

        {/* SVG Tactical & Engine Suggestion Arrows Overlay */}
        {allArrows.length > 0 && (
          <svg
            viewBox="0 0 100 100"
            className="absolute inset-0 w-full h-full pointer-events-none z-25"
          >
            <defs>
              <marker id="ck-arrow-emerald" markerWidth="4" markerHeight="4" refX="2.3" refY="2" orient="auto">
                <path d="M0,0.4 L3.2,2 L0,3.6 Z" fill="#10B981" />
              </marker>
              <marker id="ck-arrow-amber" markerWidth="4" markerHeight="4" refX="2.3" refY="2" orient="auto">
                <path d="M0,0.4 L3.2,2 L0,3.6 Z" fill="#F59E0B" />
              </marker>
              <marker id="ck-arrow-rose" markerWidth="4" markerHeight="4" refX="2.3" refY="2" orient="auto">
                <path d="M0,0.4 L3.2,2 L0,3.6 Z" fill="#F43F5E" />
              </marker>
            </defs>
            {allArrows.map((arrow, idx) => {
              const p1 = squareToPercent(arrow.from, orientation);
              const p2 = squareToPercent(arrow.to, orientation);
              if (!p1 || !p2) return null;
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len = Math.hypot(dx, dy) || 1;
              const shorten = 2.6;
              const ex = p2.x - (dx / len) * shorten;
              const ey = p2.y - (dy / len) * shorten;
              const strokeColor =
                arrow.color === 'rose'
                  ? 'rgba(244,63,94,0.82)'
                  : arrow.color === 'amber'
                    ? 'rgba(245,158,11,0.85)'
                    : 'rgba(16,185,129,0.85)';
              const markerId =
                arrow.color === 'rose'
                  ? 'url(#ck-arrow-rose)'
                  : arrow.color === 'amber'
                    ? 'url(#ck-arrow-amber)'
                    : 'url(#ck-arrow-emerald)';
              return (
                <line
                  key={`${arrow.from}-${arrow.to}-${idx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={ex}
                  y2={ey}
                  stroke={strokeColor}
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  markerEnd={markerId}
                />
              );
            })}
          </svg>
        )}
      </div>

      {/* Floating dragged piece ghost */}
      {dragState?.moved && (
        <div
          className="fixed z-50 pointer-events-none w-16 h-16 -translate-x-1/2 -translate-y-1/2 drop-shadow-lg"
          style={{ left: dragState.clientX, top: dragState.clientY }}
        >
          <ChessPieceSvg color={dragState.pieceColor} type={dragState.pieceType} className="w-full h-full" />
        </div>
      )}

      {/* Pawn Promotion Overlay */}
      {pendingPromotion && (
        <div className="absolute inset-0 z-30 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center rounded-lg">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl p-4 shadow-lg">
            <p className="text-xs font-medium text-slate-600 dark:text-zinc-300 mb-3 text-center">
              Promote pawn to
            </p>
            <div className="flex items-center gap-2">
              {(['q', 'r', 'b', 'n'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => confirmPromotion(p)}
                  className="w-14 h-14 rounded-lg border border-slate-200 dark:border-zinc-700 hover:border-emerald-500 bg-slate-50 dark:bg-zinc-800 flex items-center justify-center transition-colors"
                >
                  <ChessPieceSvg color={chess.turn()} type={p} className="w-10 h-10" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPendingPromotion(null)}
              className="mt-3 w-full text-xs text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 py-1"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
