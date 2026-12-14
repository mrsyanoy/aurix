import React from 'react';
import type { ChartTimeframe } from './engine';
import type { LsrResult } from './lsrEngine';

interface LsrHudStripProps {
  result: LsrResult;
  timeframe: ChartTimeframe;
}

export const LsrHudStrip: React.FC<LsrHudStripProps> = ({ result, timeframe }) => {
  const sig = result.latestSignal;
  const statusColor =
    result.status === 'BUY'
      ? 'bg-[#00E676]/15 border-[#00E676]/45 text-[#00E676]'
      : result.status === 'SELL'
        ? 'bg-rose-500/15 border-rose-500/45 text-rose-300'
        : 'bg-[#121821] border-[#1E293B] text-slate-300';

  const trendColor =
    result.trend === 'BULL'
      ? 'text-[#00E676]'
      : result.trend === 'BEAR'
        ? 'text-rose-400'
        : 'text-amber-300';

  return (
    <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
        <span className="font-mono font-bold text-slate-200 tracking-wide shrink-0">
          LSR · {timeframe}
        </span>

        <span className="inline-flex items-center gap-1.5 text-slate-400 shrink-0">
          <span>Active BSL</span>
          <strong className="font-mono text-amber-300">{result.activeBslCount}</strong>
        </span>

        <span className="inline-flex items-center gap-1.5 text-slate-400 shrink-0">
          <span>Active SSL</span>
          <strong className="font-mono text-sky-300">{result.activeSslCount}</strong>
        </span>

        <span className="inline-flex items-center gap-1.5 text-slate-400 shrink-0">
          <span>Trend</span>
          <strong className={`font-mono ${trendColor}`}>{result.trend}</strong>
        </span>

        <span className="inline-flex items-center gap-1.5 text-slate-400 shrink-0">
          <span>RSI</span>
          <strong className="font-mono text-slate-100">{result.rsi.toFixed(1)}</strong>
        </span>

        <span className="inline-flex items-center gap-1.5 text-slate-400 shrink-0">
          <span>SNR Layer</span>
          <strong
            className={`font-mono ${result.snrLayerOn ? 'text-[#00E676]' : 'text-slate-500'}`}
          >
            {result.snrLayerOn ? 'ON' : 'OFF'}
          </strong>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
        <span className="text-slate-400 shrink-0">Latest Signal</span>
        <span className={`px-2 py-0.5 rounded border font-mono font-bold shrink-0 ${statusColor}`}>
          {result.status}
        </span>
        {sig && (
          <>
            <span
              className={`px-2 py-0.5 rounded border font-medium truncate max-w-full ${
                sig.hasSnrConfluence
                  ? 'bg-[#00E676]/10 border-[#00E676]/40 text-[#00E676]'
                  : sig.direction === 'BUY'
                    ? 'bg-sky-500/10 border-sky-400/40 text-sky-300'
                    : 'bg-rose-500/10 border-rose-400/40 text-rose-300'
              }`}
            >
              {sig.setupType}
            </span>
            <span className="font-mono text-slate-300 shrink-0">
              {sig.sweptLevelSide} {sig.sweptLevelPrice.toFixed(2)}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#121821] border border-[#1E293B] text-slate-300 font-medium shrink-0">
              {sig.confirmationType}
            </span>
          </>
        )}
      </div>
    </div>
  );
};
