import React, { useMemo } from 'react';
import { CheckCircle2, Clock, Layers, Newspaper, ShieldAlert, TrendingDown, TrendingUp, AlertTriangle, MinusCircle } from 'lucide-react';
import type { EconomicRelease } from '../worker/news';
import type { AgentCouncilResult } from './council';
import type { PriceZone } from './engine';
import type { AssetId } from './feedTypes';
import {
  buildNewsPlaybooks,
  type ConfluenceFactorState,
  type ConfluenceOverallState,
  type NewsBiasLean,
  type NewsCategory,
  type NewsPlaybook,
  type NewsScenarioBox,
} from './newsPlaybook';

export {
  buildNewsPlaybooks,
  computeCountdown,
  detectNewsCategory,
  formatMytPlaybookTime,
  getNextUpcomingNewsBadge,
  isInverseUsdIndicator,
  parseNumericValue,
} from './newsPlaybook';
export type {
  BuildNewsPlaybooksInput,
  ConfluenceFactorState,
  ConfluenceOverallState,
  NewsBiasLean,
  NewsCategory,
  NewsConfluenceFactor,
  NewsConfluenceSummary,
  NewsCountdownState,
  NewsPlaybook,
  NewsScenarioBox,
  NextNewsBadge,
} from './newsPlaybook';

export interface NewsPlaybookPanelProps {
  events: EconomicRelease[];
  source?: string | null;
  updatedAtMs?: number | null;
  unavailable?: string;
  nearestSellZone: PriceZone | null;
  nearestBuyZone: PriceZone | null;
  lastPrice: number;
  h1Ema50: number | null;
  dailyDeltaPct: number;
  asset: AssetId;
  council?: AgentCouncilResult | null;
  lang: 'bm' | 'en' | string;
  nowMs?: number;
}

function getCategoryStyles(category: NewsCategory): string {
  switch (category) {
    case 'CPI':
    case 'PPI':
    case 'FOMC':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'NFP':
    case 'JOBS':
      return 'bg-violet-500/15 text-violet-300 border-violet-500/40';
    case 'RETAIL':
    case 'GDP':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
    case 'PMI':
      return 'bg-teal-500/15 text-teal-300 border-teal-500/40';
    default:
      return 'bg-slate-500/15 text-slate-300 border-slate-500/40';
  }
}

function getLeanStyles(lean: NewsBiasLean) {
  if (lean === 'BUY') {
    return {
      cardAccent:
        'border-l-4 border-l-[#00E676] shadow-[inset_4px_0_18px_-8px_rgba(0,230,118,0.45)]',
      bar: 'bg-gradient-to-r from-sky-500 to-[#00E676]',
      pill: 'bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/45',
      pctText: 'text-[#00E676]',
    };
  }
  if (lean === 'SELL') {
    return {
      cardAccent:
        'border-l-4 border-l-rose-500 shadow-[inset_4px_0_18px_-8px_rgba(244,63,94,0.45)]',
      bar: 'bg-gradient-to-r from-amber-500 to-rose-500',
      pill: 'bg-rose-500/15 text-rose-300 border border-rose-500/45',
      pctText: 'text-rose-400',
    };
  }
  return {
    cardAccent: 'border-l-4 border-l-slate-500',
    bar: 'bg-slate-500',
    pill: 'bg-slate-700/30 text-slate-300 border border-slate-600/50',
    pctText: 'text-slate-300',
  };
}

function getCountdownStyles(state: NewsPlaybook['countdownState']): string {
  switch (state) {
    case 'SOON':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/50';
    case 'UPCOMING_HOURS':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
    case 'UPCOMING_DAYS':
      return 'bg-[#121821] text-slate-300 border-[#243142]';
    case 'RELEASED':
      return 'bg-slate-800/70 text-slate-400 border-slate-700/60';
  }
}

const ScenarioBox: React.FC<{ box: NewsScenarioBox; isEn: boolean }> = ({ box, isEn }) => {
  const isBuy = box.direction === 'BUY';
  return (
    <div
      className={`rounded-lg border p-3 space-y-1.5 ${
        isBuy
          ? 'bg-[#00E676]/[0.04] border-[#00E676]/25'
          : 'bg-rose-500/[0.05] border-rose-500/25'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-white">
          {isEn ? box.conditionEn : box.conditionBm}
        </span>
        <span
          className={`inline-flex items-center gap-1 text-[10.5px] font-mono font-semibold px-2 py-0.5 rounded ${
            isBuy
              ? 'bg-[#00E676]/15 text-[#00E676]'
              : 'bg-rose-500/15 text-rose-300'
          }`}
        >
          {isBuy ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          {isEn ? box.reactionEn : box.reactionBm}
        </span>
      </div>
      <p className="text-xs leading-relaxed text-slate-300">
        {isEn ? box.planEn : box.planBm}
      </p>
    </div>
  );
};

function getConfluenceOverallStyles(status: ConfluenceOverallState): string {
  switch (status) {
    case 'STRONG':
      return 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
    case 'MODERATE':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'CONFLICT':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
  }
}

function getFactorStyles(state: ConfluenceFactorState): string {
  switch (state) {
    case 'ALIGNED':
      return 'bg-[#00E676]/[0.05] border-[#00E676]/25 text-slate-200';
    case 'CONFLICT':
      return 'bg-rose-500/[0.06] border-rose-500/25 text-slate-200';
    case 'NEUTRAL':
      return 'bg-[#0D131C] border-[#1B2430] text-slate-300';
  }
}

export const NewsPlaybookPanel: React.FC<NewsPlaybookPanelProps> = ({
  events,
  source,
  unavailable,
  nearestSellZone,
  nearestBuyZone,
  lastPrice,
  h1Ema50,
  dailyDeltaPct,
  asset,
  council = null,
  lang,
  nowMs,
}) => {
  const isEn = lang === 'en';
  const effectiveNowMs = nowMs ?? Date.now();

  const playbooks = useMemo(
    () =>
      buildNewsPlaybooks({
        events,
        nearestSellZone,
        nearestBuyZone,
        lastPrice,
        h1Ema50,
        dailyDeltaPct,
        asset,
        council,
        nowMs: effectiveNowMs,
      }),
    [events, nearestSellZone, nearestBuyZone, lastPrice, h1Ema50, dailyDeltaPct, asset, council, effectiveNowMs]
  );

  const assetCode = asset === 'NAS100' ? 'NAS100' : 'XAUUSD';

  return (
    <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#18202B] pb-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-[#00E676]" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-white">
              {isEn ? `NEWS AI PLAYBOOK · ${assetCode}` : `PLAYBOOK NEWS AI · ${assetCode}`}
            </h3>
          </div>
          <p className="text-xs text-slate-400">
            {isEn
              ? 'High & medium impact USD releases mapped directly to live AURIX H1 zones and scenario plans.'
              : 'Keluaran USD berimpak tinggi & sederhana dipetakan terus kepada zon H1 langsung AURIX dan pelan senario.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-mono">
          {nearestSellZone && (
            <span className="px-2 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300">
              SELL {nearestSellZone.priceLow.toFixed(2)}–{nearestSellZone.priceHigh.toFixed(2)}
            </span>
          )}
          {nearestBuyZone && (
            <span className="px-2 py-1 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
              BUY {nearestBuyZone.priceLow.toFixed(2)}–{nearestBuyZone.priceHigh.toFixed(2)}
            </span>
          )}
          {source && (
            <span className="px-2 py-1 rounded bg-[#080B0F] border border-[#1B2430] text-slate-400">
              {source}
            </span>
          )}
        </div>
      </div>

      {/* Empty / Unavailable state */}
      {playbooks.length === 0 ? (
        <div className="rounded-xl border border-[#1B2430] bg-[#080B0F] p-6 text-center space-y-2">
          <ShieldAlert className="w-6 h-6 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-white">
            {unavailable
              ? isEn
                ? 'Economic Calendar Unavailable'
                : 'Kalendar Ekonomi Belum Tersedia'
              : isEn
                ? 'No High or Medium Impact USD Releases'
                : 'Tiada Keluaran USD Berimpak Tinggi atau Sederhana'}
          </div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {unavailable === 'provider_not_configured'
              ? isEn
                ? 'Connect a calendar provider to populate live USD macro playbooks. No fabricated numbers are shown.'
                : 'Sambungkan sumber kalendar untuk memaparkan playbook makro USD langsung. Tiada angka rekaan dipaparkan.'
              : isEn
                ? 'No upcoming high or medium impact USD events in the current calendar window. Check back later.'
                : 'Tiada acara USD berimpak tinggi atau sederhana dalam tetingkap kalendar semasa. Semak semula nanti.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {playbooks.map((pb) => {
            const leanStyles = getLeanStyles(pb.lean);
            return (
              <article
                key={pb.id}
                className={`rounded-xl border border-[#1B2430] bg-[#080B0F] p-4 space-y-3.5 transition-colors hover:border-[#2A384A] ${leanStyles.cardAccent}`}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded border text-[10.5px] font-mono font-bold uppercase tracking-wider ${getCategoryStyles(pb.category)}`}
                    >
                      {pb.category}
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-white truncate">
                      {pb.title}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                        pb.impact === 'High'
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                      }`}
                    >
                      {pb.impact}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
                      <Clock className="w-3 h-3 text-slate-500" />
                      {pb.mytTimestamp}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10.5px] font-mono font-bold uppercase tracking-wider ${getCountdownStyles(pb.countdownState)}`}
                    >
                      {isEn ? pb.countdownEn : pb.countdownBm}
                    </span>
                  </div>
                </div>

                {/* Data Row: Event title + Tabular PREV / EST / ACT */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D131C] border border-[#182230] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      {isEn ? 'USD Macro Release' : 'Keluaran Makro USD'}
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                      {pb.title}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 font-mono tabular-nums text-right">
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">PREV</div>
                      <div className="text-xs font-bold text-slate-300">{pb.previousDisplay}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">EST</div>
                      <div className="text-xs font-bold text-amber-300">{pb.estimateDisplay}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">ACT</div>
                      <div className="text-xs font-bold text-white">{pb.actualDisplay}</div>
                    </div>
                  </div>
                </div>

                {/* Pre-Release Bias Row */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                        {isEn ? 'Pre-Release Bias' : 'Bias Pra-Keluaran'}
                      </span>
                      <span className={`text-xs font-mono font-bold ${leanStyles.pctText}`}>
                        {pb.confidencePct}% {isEn ? 'before release' : 'sebelum keluar'}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-mono font-bold tracking-wider ${leanStyles.pill}`}
                    >
                      {pb.directionLabel}
                    </span>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-[#151E2B] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${leanStyles.bar}`}
                      style={{ width: `${pb.confidencePct}%` }}
                    />
                  </div>
                </div>

                {/* Live Confluence Strip */}
                <div className="rounded-lg border border-[#182230] bg-[#0B1018] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-300">
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      {isEn ? 'News + Technical Confluence' : 'Confluence News + Teknikal'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase tracking-wider ${getConfluenceOverallStyles(pb.confluence.status)}`}
                    >
                      {isEn ? pb.confluence.badgeEn : pb.confluence.badgeBm}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {pb.confluence.factors.map((f) => (
                      <div
                        key={f.id}
                        className={`rounded-md border px-2.5 py-1.5 space-y-0.5 ${getFactorStyles(f.state)}`}
                      >
                        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          {f.state === 'ALIGNED' ? (
                            <CheckCircle2 className="w-3 h-3 text-[#00E676] shrink-0" />
                          ) : f.state === 'CONFLICT' ? (
                            <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
                          ) : (
                            <MinusCircle className="w-3 h-3 text-slate-500 shrink-0" />
                          )}
                          <span className="truncate">{isEn ? f.labelEn : f.labelBm}</span>
                        </div>
                        <div className="text-[11px] font-mono font-semibold text-white truncate">
                          {isEn ? f.detailEn : f.detailBm}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Two Scenario Playbook Boxes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <ScenarioBox box={pb.scenarioAbove} isEn={isEn} />
                  <ScenarioBox box={pb.scenarioBelow} isEn={isEn} />
                </div>

                {/* Context Summary Footer */}
                <p className="text-xs leading-relaxed text-slate-400 border-t border-[#151D27] pt-2.5">
                  {isEn ? pb.contextEn : pb.contextBm}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
