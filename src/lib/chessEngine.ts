import { Chess, Move, PieceSymbol, Color } from 'chess.js';

export interface EngineMoveResult {
  from: string;
  to: string;
  promotion?: string;
  san: string;
  evalCp: number; // Always from White's perspective (+ means White advantage)
  mateIn?: number | null; // Positive = White mates in N, Negative = Black mates in N
}

export interface MaterialInfo {
  whiteCaptured: PieceSymbol[]; // Black pieces captured by White
  blackCaptured: PieceSymbol[]; // White pieces captured by Black
  whiteAdvantage: number; // Positive = White ahead, Negative = Black ahead
}

export interface MoveQualityEntry {
  ply: number;
  san: string;
  color: Color;
  evalBeforeCp: number;
  evalAfterCp: number;
  cpLoss: number;
  classification: 'Best' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder';
}

export interface GameAccuracyReport {
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteCounts: Record<MoveQualityEntry['classification'], number>;
  blackCounts: Record<MoveQualityEntry['classification'], number>;
  entries: MoveQualityEntry[];
}

export interface BotProfile {
  id: string;
  name: string;
  title: string;
  rating: number;
  depth: number;
  randomnessCp: number;
  tagline: string;
}

export const CHESS_BOTS: BotProfile[] = [
  {
    id: 'squire',
    name: 'Squire Rowan',
    title: 'Novice Guard',
    rating: 800,
    depth: 1,
    randomnessCp: 130,
    tagline: 'Plays natural developing moves with occasional tactical oversights.',
  },
  {
    id: 'knight',
    name: 'Sir Cedric',
    title: 'Club Tactician',
    rating: 1200,
    depth: 2,
    randomnessCp: 45,
    tagline: 'Spots captures, simple forks, and punishes hanging pieces.',
  },
  {
    id: 'valkyrie',
    name: 'Elena Vance',
    title: 'FIDE Candidate',
    rating: 1650,
    depth: 3,
    randomnessCp: 12,
    tagline: 'Balances center control, king safety, and crisp tactical calculation.',
  },
  {
    id: 'sovereign',
    name: 'Kingdom Master',
    title: 'Arena Grandmaster',
    rating: 2050,
    depth: 3,
    randomnessCp: 0,
    tagline: 'Uncompromising positional calculation with zero artificial blunders.',
  },
];

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// Piece-square tables from White's perspective (rank 8 at index 0 -> rank 1 at index 7)
const PAWN_PST = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [50, 50, 50, 50, 50, 50, 50, 50],
  [10, 10, 20, 30, 30, 20, 10, 10],
  [5, 5, 10, 27, 27, 10, 5, 5],
  [0, 0, 0, 24, 24, 0, 0, 0],
  [5, -5, -10, 0, 0, -10, -5, 5],
  [5, 10, 10, -22, -22, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

const KNIGHT_PST = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 10, 15, 15, 10, 0, -30],
  [-30, 5, 15, 20, 20, 15, 5, -30],
  [-30, 0, 15, 20, 20, 15, 0, -30],
  [-30, 5, 10, 15, 15, 10, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50],
];

const BISHOP_PST = [
  [-20, -10, -10, -10, -10, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 10, 10, 5, 0, -10],
  [-10, 5, 5, 10, 10, 5, 5, -10],
  [-10, 0, 10, 10, 10, 10, 0, -10],
  [-10, 10, 10, 10, 10, 10, 10, -10],
  [-10, 5, 0, 0, 0, 0, 5, -10],
  [-20, -10, -10, -10, -10, -10, -10, -20],
];

const ROOK_PST = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [5, 12, 12, 12, 12, 12, 12, 5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [0, 0, 0, 5, 5, 0, 0, 0],
];

const QUEEN_PST = [
  [-20, -10, -10, -5, -5, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 5, 5, 5, 0, -10],
  [-5, 0, 5, 5, 5, 5, 0, -5],
  [0, 0, 5, 5, 5, 5, 0, -5],
  [-10, 5, 5, 5, 5, 5, 0, -10],
  [-10, 0, 5, 0, 0, 0, 0, -10],
  [-20, -10, -10, -5, -5, -10, -10, -20],
];

const KING_MID_PST = [
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-20, -30, -30, -40, -40, -30, -30, -20],
  [-10, -20, -20, -20, -20, -20, -20, -10],
  [20, 20, 0, 0, 0, 0, 20, 20],
  [20, 30, 10, 0, 0, 10, 30, 20],
];

const KING_END_PST = [
  [-50, -40, -30, -20, -20, -30, -40, -50],
  [-30, -20, -10, 0, 0, -10, -20, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -30, 0, 0, 0, 0, -30, -30],
  [-50, -30, -30, -30, -30, -30, -30, -50],
];

function getPstValue(type: PieceSymbol, color: Color, row: number, col: number, isEndgame: boolean): number {
  const r = color === 'w' ? row : 7 - row;
  switch (type) {
    case 'p':
      return PAWN_PST[r][col];
    case 'n':
      return KNIGHT_PST[r][col];
    case 'b':
      return BISHOP_PST[r][col];
    case 'r':
      return ROOK_PST[r][col];
    case 'q':
      return QUEEN_PST[r][col];
    case 'k':
      return isEndgame ? KING_END_PST[r][col] : KING_MID_PST[r][col];
  }
}

/** Static board evaluation from White's perspective in centipawns. */
export function evaluatePositionCp(chess: Chess): number {
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? -99000 : 99000;
  }
  if (chess.isDraw() || chess.isStalemate() || chess.isThreefoldRepetition() || chess.isInsufficientMaterial()) {
    return 0;
  }

  const board = chess.board();
  let nonKingMaterial = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq && sq.type !== 'k') {
        nonKingMaterial += PIECE_VALUES[sq.type];
      }
    }
  }
  const isEndgame = nonKingMaterial <= 2600;

  let score = 0;
  let wBishops = 0;
  let bBishops = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (!piece) continue;
      if (piece.type === 'b') {
        if (piece.color === 'w') wBishops++;
        else bBishops++;
      }
      const val = PIECE_VALUES[piece.type] + getPstValue(piece.type, piece.color, r, c, isEndgame);
      score += piece.color === 'w' ? val : -val;
    }
  }

  if (wBishops >= 2) score += 30;
  if (bBishops >= 2) score -= 30;

  // Small tempo bonus
  score += chess.turn() === 'w' ? 12 : -12;
  return score;
}

function orderMoves(moves: Move[]): Move[] {
  return moves.sort((a, b) => {
    let scoreA = 0;
    let scoreB = 0;
    if (a.captured) scoreA += 10 * PIECE_VALUES[a.captured] - PIECE_VALUES[a.piece];
    if (b.captured) scoreB += 10 * PIECE_VALUES[b.captured] - PIECE_VALUES[b.piece];
    if (a.promotion) scoreA += PIECE_VALUES[a.promotion];
    if (b.promotion) scoreB += PIECE_VALUES[b.promotion];
    if (a.san.includes('+')) scoreA += 45;
    if (b.san.includes('+')) scoreB += 45;
    if (a.san === 'O-O' || a.san === 'O-O-O') scoreA += 35;
    if (b.san === 'O-O' || b.san === 'O-O-O') scoreB += 35;
    return scoreB - scoreA;
  });
}

function quiescence(
  chess: Chess,
  alpha: number,
  beta: number,
  maximizing: boolean,
  qDepth: number,
  ctx: { nodes: number; maxNodes: number }
): number {
  ctx.nodes++;
  const standPat = evaluatePositionCp(chess);
  if (qDepth <= 0 || ctx.nodes >= ctx.maxNodes || chess.isGameOver()) return standPat;

  if (maximizing) {
    if (standPat >= beta) return beta;
    if (alpha < standPat) alpha = standPat;
    const captures = orderMoves(chess.moves({ verbose: true }).filter((m) => Boolean(m.captured || m.promotion)));
    for (const m of captures) {
      chess.move(m);
      const score = quiescence(chess, alpha, beta, false, qDepth - 1, ctx);
      chess.undo();
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
      if (ctx.nodes >= ctx.maxNodes) break;
    }
    return alpha;
  } else {
    if (standPat <= alpha) return alpha;
    if (beta > standPat) beta = standPat;
    const captures = orderMoves(chess.moves({ verbose: true }).filter((m) => Boolean(m.captured || m.promotion)));
    for (const m of captures) {
      chess.move(m);
      const score = quiescence(chess, alpha, beta, true, qDepth - 1, ctx);
      chess.undo();
      if (score <= alpha) return alpha;
      if (score < beta) beta = score;
      if (ctx.nodes >= ctx.maxNodes) break;
    }
    return beta;
  }
}

function alphaBeta(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean,
  ctx: { nodes: number; maxNodes: number }
): number {
  ctx.nodes++;
  if (chess.isCheckmate()) {
    // Prefer faster checkmates
    return maximizing ? -99000 - depth * 100 : 99000 + depth * 100;
  }
  if (chess.isGameOver()) return 0;
  if (depth <= 0 || ctx.nodes >= ctx.maxNodes) {
    return quiescence(chess, alpha, beta, maximizing, 1, ctx);
  }

  const moves = orderMoves(chess.moves({ verbose: true }));
  if (maximizing) {
    let best = -Infinity;
    for (const m of moves) {
      chess.move(m);
      const val = alphaBeta(chess, depth - 1, alpha, beta, false, ctx);
      chess.undo();
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (alpha >= beta || ctx.nodes >= ctx.maxNodes) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      chess.move(m);
      const val = alphaBeta(chess, depth - 1, alpha, beta, true, ctx);
      chess.undo();
      if (val < best) best = val;
      if (beta > best) beta = best;
      if (alpha >= beta || ctx.nodes >= ctx.maxNodes) break;
    }
    return best;
  }
}

/** Find best move + evaluation score for a FEN position. */
export function findBestMove(
  fen: string,
  depth = 2,
  randomnessCp = 0,
  maxNodes = 4500
): EngineMoveResult | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isGameOver()) return null;

  const safeDepth = Math.max(1, Math.min(3, Math.round(depth)));
  const legalMoves = orderMoves(chess.moves({ verbose: true }));
  if (legalMoves.length === 0) return null;

  const maximizing = chess.turn() === 'w';
  const scored: Array<{ move: Move; evalCp: number }> = [];
  const ctx = { nodes: 0, maxNodes: Math.max(200, maxNodes) };

  let alpha = -Infinity;
  let beta = Infinity;

  for (const m of legalMoves) {
    chess.move(m);
    const val = alphaBeta(chess, Math.max(0, safeDepth - 1), alpha, beta, !maximizing, ctx);
    chess.undo();
    scored.push({ move: m, evalCp: val });
    if (randomnessCp === 0) {
      if (maximizing && val > alpha) alpha = val;
      if (!maximizing && val < beta) beta = val;
    }
  }

  scored.sort((a, b) => (maximizing ? b.evalCp - a.evalCp : a.evalCp - b.evalCp));

  let chosen = scored[0];
  if (randomnessCp > 0 && scored.length > 1) {
    const topEval = scored[0].evalCp;
    const pool = scored.filter((item) => Math.abs(item.evalCp - topEval) <= randomnessCp);
    chosen = pool[Math.floor(Math.random() * pool.length)] || scored[0];
  }

  let mateIn: number | null = null;
  if (Math.abs(chosen.evalCp) >= 90000) {
    const sign = chosen.evalCp > 0 ? 1 : -1;
    const pliesLeft = Math.max(1, Math.round((99000 + depth * 100 - Math.abs(chosen.evalCp)) / 100));
    mateIn = sign * Math.max(1, Math.ceil(pliesLeft / 2));
  }

  return {
    from: chosen.move.from,
    to: chosen.move.to,
    promotion: chosen.move.promotion,
    san: chosen.move.san,
    evalCp: chosen.evalCp,
    mateIn,
  };
}

/** Format centipawn score for the evaluation bar and UI badges. */
export function formatEvalLabel(evalCp: number, mateIn?: number | null): string {
  if (mateIn && mateIn !== 0) {
    return `${mateIn > 0 ? '+' : '-'}M${Math.abs(mateIn)}`;
  }
  if (Math.abs(evalCp) >= 90000) {
    return evalCp > 0 ? '+M' : '-M';
  }
  const pawns = evalCp / 100;
  const sign = pawns > 0.05 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}

/** Convert centipawn score to White bar percentage [5..95]. */
export function evalToWhitePercent(evalCp: number, mateIn?: number | null): number {
  if (mateIn && mateIn !== 0) return mateIn > 0 ? 97 : 3;
  if (Math.abs(evalCp) >= 90000) return evalCp > 0 ? 97 : 3;
  // Smooth logistic curve (~400cp -> ~80%)
  const clamped = Math.max(-1200, Math.min(1200, evalCp));
  const pct = 50 + 46 * (2 / (1 + Math.exp(-0.004 * clamped)) - 1);
  return Math.max(4, Math.min(96, Math.round(pct)));
}

/** Compute captured pieces and material advantage from a FEN string. */
export function computeMaterialInfo(fen: string): MaterialInfo {
  const startCounts: Record<'w' | 'b', Record<'q' | 'r' | 'b' | 'n' | 'p', number>> = {
    w: { q: 1, r: 2, b: 2, n: 2, p: 8 },
    b: { q: 1, r: 2, b: 2, n: 2, p: 8 },
  };
  const currentCounts: Record<'w' | 'b', Record<'q' | 'r' | 'b' | 'n' | 'p', number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0 },
  };

  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    chess = new Chess();
  }

  let wPoints = 0;
  let bPoints = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (!piece || piece.type === 'k') continue;
      currentCounts[piece.color][piece.type]++;
      const pts = piece.type === 'q' ? 9 : piece.type === 'r' ? 5 : piece.type === 'b' || piece.type === 'n' ? 3 : 1;
      if (piece.color === 'w') wPoints += pts;
      else bPoints += pts;
    }
  }

  const order: Array<'q' | 'r' | 'b' | 'n' | 'p'> = ['q', 'r', 'b', 'n', 'p'];
  const whiteCaptured: PieceSymbol[] = [];
  const blackCaptured: PieceSymbol[] = [];

  for (const t of order) {
    const blackMissing = Math.max(0, startCounts.b[t] - currentCounts.b[t]);
    for (let i = 0; i < blackMissing; i++) whiteCaptured.push(t);

    const whiteMissing = Math.max(0, startCounts.w[t] - currentCounts.w[t]);
    for (let i = 0; i < whiteMissing; i++) blackCaptured.push(t);
  }

  return {
    whiteCaptured,
    blackCaptured,
    whiteAdvantage: wPoints - bPoints,
  };
}

const OPENING_BOOK: Array<{ moves: string[]; eco: string; name: string }> = [
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], eco: 'C70', name: 'Ruy Lopez: Morphy Defense' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], eco: 'C60', name: 'Ruy Lopez' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], eco: 'C50', name: 'Italian Game: Giuoco Piano' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'], eco: 'C55', name: 'Italian Game: Two Knights Defense' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], eco: 'C50', name: 'Italian Game' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'], eco: 'C44', name: 'Scotch Game' },
  { moves: ['e4', 'e5', 'Nf3', 'Nf6'], eco: 'C42', name: "Petrov's Defense" },
  { moves: ['e4', 'e5', 'f4'], eco: 'C30', name: "King's Gambit" },
  { moves: ['e4', 'e5', 'Nc3'], eco: 'C25', name: 'Vienna Game' },
  { moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'], eco: 'B90', name: 'Sicilian Defense: Najdorf Variation' },
  { moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6'], eco: 'B70', name: 'Sicilian Defense: Dragon Variation' },
  { moves: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5'], eco: 'B30', name: 'Sicilian Defense: Rossolimo' },
  { moves: ['e4', 'c5', 'c3'], eco: 'B22', name: 'Sicilian Defense: Alapin Variation' },
  { moves: ['e4', 'c5'], eco: 'B20', name: 'Sicilian Defense' },
  { moves: ['e4', 'e6', 'd4', 'd5', 'Nc3'], eco: 'C11', name: 'French Defense: Classical' },
  { moves: ['e4', 'e6', 'd4', 'd5', 'e5'], eco: 'C02', name: 'French Defense: Advance Variation' },
  { moves: ['e4', 'e6'], eco: 'C00', name: 'French Defense' },
  { moves: ['e4', 'c6', 'd4', 'd5', 'Nc3'], eco: 'B18', name: 'Caro-Kann Defense' },
  { moves: ['e4', 'c6'], eco: 'B10', name: 'Caro-Kann Defense' },
  { moves: ['e4', 'd5'], eco: 'B01', name: 'Scandinavian Defense' },
  { moves: ['e4', 'd6'], eco: 'B07', name: 'Pirc Defense' },
  { moves: ['e4', 'Nf6'], eco: 'B02', name: "Alekhine's Defense" },
  { moves: ['d4', 'd5', 'c4', 'e6'], eco: 'D30', name: "Queen's Gambit Declined" },
  { moves: ['d4', 'd5', 'c4', 'c6'], eco: 'D10', name: 'Slav Defense' },
  { moves: ['d4', 'd5', 'c4', 'dxc4'], eco: 'D20', name: "Queen's Gambit Accepted" },
  { moves: ['d4', 'd5', 'c4'], eco: 'D06', name: "Queen's Gambit" },
  { moves: ['d4', 'd5', 'Bf4'], eco: 'D00', name: 'London System' },
  { moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'], eco: 'E60', name: "King's Indian Defense" },
  { moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'], eco: 'E20', name: 'Nimzo-Indian Defense' },
  { moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'], eco: 'D80', name: 'Grünfeld Defense' },
  { moves: ['d4', 'Nf6', 'Bf4'], eco: 'A45', name: 'London System' },
  { moves: ['d4', 'f5'], eco: 'A80', name: 'Dutch Defense' },
  { moves: ['c4', 'e5'], eco: 'A20', name: 'English Opening: Reversed Sicilian' },
  { moves: ['c4'], eco: 'A10', name: 'English Opening' },
  { moves: ['Nf3', 'd5'], eco: 'A06', name: 'Réti Opening' },
  { moves: ['e4'], eco: 'B00', name: "King's Pawn Opening" },
  { moves: ['d4'], eco: 'A40', name: "Queen's Pawn Opening" },
];

export function detectOpening(moves: string[]): { eco: string; name: string } | null {
  if (!moves || moves.length === 0) return null;
  let best: { eco: string; name: string; len: number } | null = null;
  for (const entry of OPENING_BOOK) {
    if (moves.length >= entry.moves.length) {
      let matches = true;
      for (let i = 0; i < entry.moves.length; i++) {
        if (moves[i] !== entry.moves[i]) {
          matches = false;
          break;
        }
      }
      if (matches && (!best || entry.moves.length > best.len)) {
        best = { eco: entry.eco, name: entry.name, len: entry.moves.length };
      }
    }
  }
  return best ? { eco: best.eco, name: best.name } : null;
}

/** Compute Chess.com-style post-game move accuracy report using consistent root evaluations. */
export function analyzeGameMoves(moves: string[]): GameAccuracyReport {
  const chess = new Chess();
  const entries: MoveQualityEntry[] = [];
  const whiteCounts: Record<MoveQualityEntry['classification'], number> = {
    Best: 0,
    Good: 0,
    Inaccuracy: 0,
    Mistake: 0,
    Blunder: 0,
  };
  const blackCounts: Record<MoveQualityEntry['classification'], number> = {
    Best: 0,
    Good: 0,
    Inaccuracy: 0,
    Mistake: 0,
    Blunder: 0,
  };

  let whiteLossSum = 0;
  let whiteMoves = 0;
  let blackLossSum = 0;
  let blackMoves = 0;

  const maxAnalyzedPlies = Math.min(moves.length, 80);

  for (let i = 0; i < maxAnalyzedPlies; i++) {
    const color = chess.turn();
    const maximizing = color === 'w';
    const legalMoves = orderMoves(chess.moves({ verbose: true }));
    const targetSan = moves[i];

    // Evaluate all legal moves at depth 1 (+ quiescence 1) from this exact position
    let bestEval = maximizing ? -Infinity : Infinity;
    let playedEval: number | null = null;
    const ctx = { nodes: 0, maxNodes: 6000 };

    for (const m of legalMoves) {
      chess.move(m);
      const val = alphaBeta(chess, 1, -Infinity, Infinity, !maximizing, ctx);
      chess.undo();
      if (maximizing ? val > bestEval : val < bestEval) {
        bestEval = val;
      }
      if (m.san === targetSan) {
        playedEval = val;
      }
    }

    const played = chess.move(targetSan);
    if (!played) break;

    const evalBefore = Number.isFinite(bestEval) ? bestEval : evaluatePositionCp(chess);
    const evalAfter = playedEval !== null ? playedEval : evaluatePositionCp(chess);

    const rawLoss = maximizing ? evalBefore - evalAfter : evalAfter - evalBefore;
    const cpLoss = Math.max(0, Math.min(600, Math.round(rawLoss)));

    let classification: MoveQualityEntry['classification'] = 'Best';
    if (cpLoss > 220) classification = 'Blunder';
    else if (cpLoss > 110) classification = 'Mistake';
    else if (cpLoss > 50) classification = 'Inaccuracy';
    else if (cpLoss > 18) classification = 'Good';

    if (color === 'w') {
      whiteCounts[classification]++;
      whiteLossSum += cpLoss;
      whiteMoves++;
    } else {
      blackCounts[classification]++;
      blackLossSum += cpLoss;
      blackMoves++;
    }

    entries.push({
      ply: i + 1,
      san: played.san,
      color,
      evalBeforeCp: evalBefore,
      evalAfterCp: evalAfter,
      cpLoss,
      classification,
    });
  }

  const calcAccuracy = (lossSum: number, count: number) => {
    if (count === 0) return 100;
    const avgLoss = lossSum / count;
    return Math.max(12, Math.min(99.6, Number((100 * Math.exp(-0.0065 * avgLoss)).toFixed(1))));
  };

  return {
    whiteAccuracy: calcAccuracy(whiteLossSum, whiteMoves),
    blackAccuracy: calcAccuracy(blackLossSum, blackMoves),
    whiteCounts,
    blackCounts,
    entries,
  };
}
