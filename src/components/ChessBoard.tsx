import React, { useMemo, useState } from 'react';
import { Chess, Square } from 'chess.js';
import { BoardTheme } from '../types/chess';
import { ChessPieceSvg } from './ChessPieceSvg';

interface ChessBoardProps {
  fen: string;
  orientation?: 'w' | 'b';
  interactive?: boolean;
  allowedColor?: 'w' | 'b' | 'both' | null;
  boardTheme?: BoardTheme;
  lastMove?: { from: string; to: string } | null;
  onMove?: (from: string, to: string, promotion?: string) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

const THEME_PALETTES: Record<BoardTheme, { light: string; dark: string; lightText: string; darkText: string }> = {
  walnut: {
    light: 'bg-[#EED9B7]',
    dark: 'bg-[#9E6B43]',
    lightText: 'text-[#7B4F2B]',
    darkText: 'text-[#F6E6CA]',
  },
  slate: {
    light: 'bg-slate-200',
    dark: 'bg-slate-600',
    lightText: 'text-slate-600',
    darkText: 'text-slate-200',
  },
  emerald: {
    light: 'bg-[#ECECD0]',
    dark: 'bg-[#4E7A51]',
    lightText: 'text-[#3B623E]',
    darkText: 'text-[#ECECD0]',
  },
};

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation = 'w',
  interactive = true,
  allowedColor = 'both',
  boardTheme = 'walnut',
  lastMove = null,
  onMove,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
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
  const palette = THEME_PALETTES[boardTheme];

  const canSelectColor = (color: 'w' | 'b') => {
    if (!interactive) return false;
    if (chess.turn() !== color) return false;
    if (allowedColor === 'both') return true;
    return allowedColor === color;
  };

  const handleSquareClick = (sq: Square) => {
    if (!interactive || !onMove) return;

    if (selectedSquare && legalDestinations.has(sq)) {
      const movingPiece = chess.get(selectedSquare);
      const isPromotion =
        movingPiece?.type === 'p' &&
        ((movingPiece.color === 'w' && sq[1] === '8') || (movingPiece.color === 'b' && sq[1] === '1'));
      if (isPromotion) {
        setPendingPromotion({ from: selectedSquare, to: sq });
        return;
      }
      onMove(selectedSquare, sq);
      setSelectedSquare(null);
      return;
    }

    const piece = chess.get(sq);
    if (piece && canSelectColor(piece.color)) {
      setSelectedSquare(selectedSquare === sq ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const confirmPromotion = (piece: 'q' | 'r' | 'b' | 'n') => {
    if (!pendingPromotion || !onMove) return;
    onMove(pendingPromotion.from, pendingPromotion.to, piece);
    setPendingPromotion(null);
    setSelectedSquare(null);
  };

  return (
    <div className="relative select-none w-full max-w-[560px] mx-auto">
      <div className="aspect-square w-full grid grid-cols-8 grid-rows-8 rounded-lg overflow-hidden border border-slate-300 dark:border-zinc-700 shadow-sm">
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
            const isCheck = checkedKingSquare === sq;

            return (
              <button
                key={sq}
                type="button"
                onClick={() => handleSquareClick(sq)}
                aria-label={`Square ${sq}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : ''}`}
                className={`relative flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  isLight ? palette.light : palette.dark
                }`}
              >
                {isLast && (
                  <span className="absolute inset-0 bg-amber-400/30 pointer-events-none" />
                )}
                {isSelected && (
                  <span className="absolute inset-0 bg-amber-500/45 pointer-events-none" />
                )}
                {isCheck && (
                  <span className="absolute inset-0 bg-rose-600/55 pointer-events-none" />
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
                  <span className="absolute inset-1 rounded-full border-4 border-zinc-900/30 pointer-events-none z-10" />
                )}

                {piece && (
                  <div className="relative z-20 w-full h-full flex items-center justify-center transition-transform duration-150">
                    <ChessPieceSvg color={piece.color} type={piece.type} />
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>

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
                  className="w-14 h-14 rounded-lg border border-slate-200 dark:border-zinc-700 hover:border-amber-500 bg-slate-50 dark:bg-zinc-800 flex items-center justify-center transition-colors"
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
