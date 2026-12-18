import React from 'react';
import { evalToWhitePercent, formatEvalLabel } from '../lib/chessEngine';

interface EvalBarProps {
  evalCp: number;
  mateIn?: number | null;
  orientation?: 'w' | 'b';
}

export const EvalBar: React.FC<EvalBarProps> = ({ evalCp, mateIn = null, orientation = 'w' }) => {
  const whitePct = evalToWhitePercent(evalCp, mateIn);
  const label = formatEvalLabel(evalCp, mateIn);
  const whiteAhead = mateIn ? mateIn > 0 : evalCp >= 0;

  // When oriented as White, White's bar fills from the bottom. When Black, White's bar fills from top.
  const whiteStyle =
    orientation === 'w'
      ? { height: `${whitePct}%`, bottom: 0 }
      : { height: `${whitePct}%`, top: 0 };

  return (
    <div
      className="relative w-7 shrink-0 rounded-md overflow-hidden border border-slate-300 dark:border-zinc-700 bg-zinc-900 select-none self-stretch min-h-[260px]"
      title={`Engine evaluation: ${label}`}
      aria-label={`Engine evaluation ${label}`}
    >
      {/* White advantage fill */}
      <div
        className="absolute left-0 right-0 bg-[#F4F1EA] transition-[height] duration-300 ease-out"
        style={whiteStyle}
      />

      {/* Numeric score pinned inside winning side */}
      <span
        className={`absolute left-0 right-0 text-center text-[10px] font-mono font-semibold tabular-nums px-0.5 pointer-events-none ${
          whiteAhead
            ? orientation === 'w'
              ? 'bottom-1.5 text-zinc-900'
              : 'top-1.5 text-zinc-900'
            : orientation === 'w'
              ? 'top-1.5 text-zinc-100'
              : 'bottom-1.5 text-zinc-100'
        }`}
      >
        {label}
      </span>
    </div>
  );
};
