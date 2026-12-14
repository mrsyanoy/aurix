import type { EconomicRelease } from '../worker/news';
import type { AgentCouncilResult } from './council';
import type { PriceZone } from './engine';
import type { AssetId } from './feedTypes';

export type NewsCategory = 'PPI' | 'CPI' | 'RETAIL' | 'FOMC' | 'NFP' | 'JOBS' | 'GDP' | 'PMI' | 'USD';
export type NewsBiasLean = 'BUY' | 'SELL' | 'NEUTRAL';
export type NewsCountdownState = 'UPCOMING_DAYS' | 'UPCOMING_HOURS' | 'SOON' | 'RELEASED';
export type ConfluenceFactorState = 'ALIGNED' | 'CONFLICT' | 'NEUTRAL';
export type ConfluenceOverallState = 'STRONG' | 'MODERATE' | 'CONFLICT';

export interface NewsConfluenceFactor {
  id: 'forecast' | 'ema50' | 'zone' | 'council';
  labelEn: string;
  labelBm: string;
  detailEn: string;
  detailBm: string;
  state: ConfluenceFactorState;
}

export interface NewsConfluenceSummary {
  score: number;
  total: number;
  status: ConfluenceOverallState;
  badgeEn: string;
  badgeBm: string;
  factors: NewsConfluenceFactor[];
}

export interface NextNewsBadge {
  category: NewsCategory;
  title: string;
  hoursLeft: number;
  labelEn: string;
  labelBm: string;
  isSoon: boolean;
}

export interface NewsScenarioBox {
  conditionEn: string;
  conditionBm: string;
  reactionEn: string;
  reactionBm: string;
  direction: 'BUY' | 'SELL';
  planEn: string;
  planBm: string;
}

export interface NewsPlaybook {
  id: string;
  title: string;
  category: NewsCategory;
  impact: EconomicRelease['impact'];
  dateUtc: string;
  mytTimestamp: string;
  countdownState: NewsCountdownState;
  countdownEn: string;
  countdownBm: string;
  countdownShortEn: string;
  countdownShortBm: string;
  previousDisplay: string;
  estimateDisplay: string;
  actualDisplay: string;
  isInverse: boolean;
  lean: NewsBiasLean;
  confidencePct: number;
  directionLabel: string;
  confluence: NewsConfluenceSummary;
  sellRange: string;
  buyRange: string;
  scenarioAbove: NewsScenarioBox;
  scenarioBelow: NewsScenarioBox;
  contextEn: string;
  contextBm: string;
  source: EconomicRelease['source'];
}

export interface BuildNewsPlaybooksInput {
  events: EconomicRelease[];
  nearestSellZone: PriceZone | null;
  nearestBuyZone: PriceZone | null;
  lastPrice: number;
  h1Ema50: number | null;
  dailyDeltaPct: number;
  asset: AssetId;
  council?: AgentCouncilResult | null;
  nowMs?: number;
}

const MYT_OFFSET_MS = 8 * 60 * 60_000;
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function detectNewsCategory(title: string): NewsCategory {
  const t = title.toLowerCase();
  if (/\bppi\b|producer price/.test(t)) return 'PPI';
  if (/\bcpi\b|consumer price|\bpce\b|inflation/.test(t)) return 'CPI';
  if (/retail/.test(t)) return 'RETAIL';
  if (/fomc|\bfed\b|powell|interest rate|federal funds/.test(t)) return 'FOMC';
  if (/non-?farm|\bnfp\b|payroll/.test(t)) return 'NFP';
  if (/jobless|unemployment|claims|jolts|\badp\b|employment/.test(t)) return 'JOBS';
  if (/\bgdp\b|gross domestic/.test(t)) return 'GDP';
  if (/\bpmi\b|\bism\b|manufacturing|services/.test(t)) return 'PMI';
  return 'USD';
}

export function isInverseUsdIndicator(title: string): boolean {
  return /unemployment|jobless|claims/i.test(title);
}

export function parseNumericValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = raw.trim().replace(/,/g, '').replace(/%/g, '').replace(/\$/g, '').replace(/\s+/g, '');
  if (!cleaned) return null;

  const match = cleaned.match(/^([+-]?\d*\.?\d+)([kmbt])?$/i);
  if (!match) return null;
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) return null;

  const suffix = (match[2] || '').toUpperCase();
  const mult =
    suffix === 'K' ? 1e3 :
    suffix === 'M' ? 1e6 :
    suffix === 'B' ? 1e9 :
    suffix === 'T' ? 1e12 : 1;

  const result = base * mult;
  return Number.isFinite(result) ? result : null;
}

function formatMetricDisplay(raw: string | number | null | undefined, unit: string | null): string {
  if (raw === null || raw === undefined) return '—';
  const text = String(raw).trim();
  if (!text) return '—';
  if (!unit) return text;
  const cleanUnit = unit.trim();
  if (!cleanUnit) return text;
  if (text.toLowerCase().endsWith(cleanUnit.toLowerCase())) return text;
  return `${text}${cleanUnit}`;
}

export function formatMytPlaybookTime(dateUtc: string): string {
  const parsedMs = Date.parse(dateUtc);
  if (!Number.isFinite(parsedMs)) return '—';
  const d = new Date(parsedMs + MYT_OFFSET_MS);
  const dayName = DAYS_EN[d.getUTCDay()];
  const dayNum = String(d.getUTCDate()).padStart(2, '0');
  const monthName = MONTHS_EN[d.getUTCMonth()];
  const rawHour = d.getUTCHours();
  const ampm = rawHour >= 12 ? 'pm' : 'am';
  const hour12 = rawHour % 12 === 0 ? 12 : rawHour % 12;
  const hourStr = String(hour12).padStart(2, '0');
  const minStr = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dayName}, ${dayNum} ${monthName}, ${hourStr}:${minStr} ${ampm} MYT`;
}

export function computeCountdown(eventMs: number, nowMs: number): {
  state: NewsCountdownState;
  en: string;
  bm: string;
  shortEn: string;
  shortBm: string;
  hoursLeft: number;
} {
  if (!Number.isFinite(eventMs)) {
    return { state: 'SOON', en: 'SOON', bm: 'SEBENTAR LAGI', shortEn: 'SOON', shortBm: 'SEGERA', hoursLeft: 0 };
  }
  const diffMs = eventMs - nowMs;
  if (diffMs <= 0) {
    return { state: 'RELEASED', en: 'RELEASED', bm: 'DIKELUARKAN', shortEn: 'LIVE', shortBm: 'KELUAR', hoursLeft: 0 };
  }
  if (diffMs < 60 * 60_000) {
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    return {
      state: 'SOON',
      en: mins <= 1 ? 'SOON' : `IN ${mins}M`,
      bm: mins <= 1 ? 'SEBENTAR LAGI' : `${mins} MIN LAGI`,
      shortEn: `${mins}m`,
      shortBm: `${mins}m`,
      hoursLeft: 0,
    };
  }
  if (diffMs < 48 * 60 * 60_000) {
    const hours = Math.max(1, Math.round(diffMs / (60 * 60_000)));
    return {
      state: 'UPCOMING_HOURS',
      en: `IN ${hours} ${hours === 1 ? 'HOUR' : 'HOURS'}`,
      bm: `${hours} JAM LAGI`,
      shortEn: `${hours}h`,
      shortBm: `${hours}j`,
      hoursLeft: hours,
    };
  }
  const days = Math.max(2, Math.round(diffMs / (24 * 60 * 60_000)));
  const hours = Math.round(diffMs / (60 * 60_000));
  return {
    state: 'UPCOMING_DAYS',
    en: `IN ${days} DAYS`,
    bm: `${days} HARI LAGI`,
    shortEn: `${days}d`,
    shortBm: `${days}hr`,
    hoursLeft: hours,
  };
}

export function getNextUpcomingNewsBadge(
  events: EconomicRelease[],
  nowMs: number = Date.now()
): NextNewsBadge | null {
  if (!Array.isArray(events) || events.length === 0) return null;
  const upcoming = events
    .filter(
      (ev) =>
        (ev.impact === 'High' || ev.impact === 'Medium') &&
        (!ev.currency || ev.currency.toUpperCase() === 'USD') &&
        Date.parse(ev.dateUtc) > nowMs
    )
    .slice()
    .sort((a, b) => Date.parse(a.dateUtc) - Date.parse(b.dateUtc));

  if (upcoming.length === 0) return null;
  const next = upcoming.find((ev) => ev.impact === 'High') ?? upcoming[0];
  const category = detectNewsCategory(next.title);
  const cd = computeCountdown(Date.parse(next.dateUtc), nowMs);
  return {
    category,
    title: next.title,
    hoursLeft: cd.hoursLeft,
    labelEn: `${category} ${cd.shortEn}`,
    labelBm: `${category} ${cd.shortBm}`,
    isSoon: cd.state === 'SOON' || cd.hoursLeft <= 6,
  };
}

function formatZoneRange(zone: PriceZone | null, fallbackLow: number, fallbackHigh: number): string {
  if (zone && Number.isFinite(zone.priceLow) && Number.isFinite(zone.priceHigh)) {
    return `${zone.priceLow.toFixed(2)}–${zone.priceHigh.toFixed(2)}`;
  }
  if (Number.isFinite(fallbackLow) && Number.isFinite(fallbackHigh) && fallbackLow > 0 && fallbackHigh > 0) {
    return `${fallbackLow.toFixed(2)}–${fallbackHigh.toFixed(2)}`;
  }
  return 'N/A';
}

export function buildNewsPlaybooks(input: BuildNewsPlaybooksInput): NewsPlaybook[] {
  const {
    events,
    nearestSellZone,
    nearestBuyZone,
    lastPrice,
    h1Ema50,
    dailyDeltaPct,
    asset,
    council = null,
    nowMs = Date.now(),
  } = input;

  if (!Array.isArray(events) || events.length === 0) return [];

  const assetCode = asset === 'NAS100' ? 'NAS100' : 'XAUUSD';
  const assetWordEn = asset === 'NAS100' ? 'NAS100' : 'gold';
  const assetWordBm = asset === 'NAS100' ? 'NAS100' : 'emas';
  const pad = asset === 'NAS100' ? 45 : 12;

  const sellRange = formatZoneRange(
    nearestSellZone,
    lastPrice > 0 ? lastPrice + pad : 0,
    lastPrice > 0 ? lastPrice + pad * 1.4 : 0
  );
  const buyRange = formatZoneRange(
    nearestBuyZone,
    lastPrice > 0 ? lastPrice - pad * 1.4 : 0,
    lastPrice > 0 ? lastPrice - pad : 0
  );

  const safeDeltaPct = Number.isFinite(dailyDeltaPct) ? dailyDeltaPct : 0;
  const deltaSign = safeDeltaPct >= 0 ? '+' : '';
  const emaPosEn =
    h1Ema50 !== null && Number.isFinite(h1Ema50) && lastPrice > 0
      ? `Price (${lastPrice.toFixed(2)}) is trading ${lastPrice >= h1Ema50 ? 'above' : 'below'} H1 50 EMA (${h1Ema50.toFixed(2)}) with a ${deltaSign}${safeDeltaPct.toFixed(2)}% daily move.`
      : `Daily change is ${deltaSign}${safeDeltaPct.toFixed(2)}%.`;
  const emaPosBm =
    h1Ema50 !== null && Number.isFinite(h1Ema50) && lastPrice > 0
      ? `Harga (${lastPrice.toFixed(2)}) sedang didagangkan di ${lastPrice >= h1Ema50 ? 'atas' : 'bawah'} H1 50 EMA (${h1Ema50.toFixed(2)}) dengan perubahan harian ${deltaSign}${safeDeltaPct.toFixed(2)}%.`
      : `Perubahan harian ialah ${deltaSign}${safeDeltaPct.toFixed(2)}%.`;

  const filtered = events
    .filter(
      (ev) =>
        (ev.impact === 'High' || ev.impact === 'Medium') &&
        (!ev.currency || ev.currency.toUpperCase() === 'USD')
    )
    .slice()
    .sort((a, b) => Date.parse(a.dateUtc) - Date.parse(b.dateUtc));

  return filtered.map((ev) => {
    const category = detectNewsCategory(ev.title);
    const inverse = isInverseUsdIndicator(ev.title);
    const prevNum = parseNumericValue(ev.previous);
    const estNum = parseNumericValue(ev.estimate);
    const previousDisplay = formatMetricDisplay(ev.previous, ev.unit);
    const estimateDisplay = formatMetricDisplay(ev.estimate, ev.unit);
    const actualDisplay = formatMetricDisplay(ev.actual, ev.unit);

    let lean: NewsBiasLean = 'NEUTRAL';
    let confidencePct = 50;

    if (prevNum !== null && estNum !== null && prevNum !== estNum) {
      const delta = estNum - prevNum;
      // Positive usdBias => stronger USD => SELL gold/NAS100
      const usdBias = inverse ? -delta : delta;
      lean = usdBias < 0 ? 'BUY' : 'SELL';
      const denom = Math.max(Math.abs(prevNum), Math.abs(estNum), 0.1);
      const relMove = Math.abs(delta) / denom;
      const boost = Math.min(16, Math.round(relMove * 18));
      confidencePct = Math.min(68, Math.max(52, 52 + boost));
    }

    const directionLabel =
      lean === 'BUY'
        ? `▲ ${assetCode} BUY`
        : lean === 'SELL'
          ? `▼ ${assetCode} SELL`
          : `◆ ${assetCode} NEUTRAL`;

    const aboveDir: 'BUY' | 'SELL' = inverse ? 'BUY' : 'SELL';
    const belowDir: 'BUY' | 'SELL' = inverse ? 'SELL' : 'BUY';

    const scenarioAbove: NewsScenarioBox = {
      conditionEn: 'Actual > Forecast',
      conditionBm: 'Sebenar > Ramalan',
      reactionEn: aboveDir === 'SELL' ? `USD up, ${assetWordEn} down` : `USD down, ${assetWordEn} up`,
      reactionBm: aboveDir === 'SELL' ? `USD naik, ${assetWordBm} turun` : `USD lemah, ${assetWordBm} naik`,
      direction: aboveDir,
      planEn:
        aboveDir === 'SELL'
          ? `Look for rejection at Sell Zone ${sellRange} or breakdown below Buy Zone ${buyRange} for short continuation.`
          : `Look for pullback retest into Buy Zone ${buyRange} or clean breakout above Sell Zone ${sellRange} for longs.`,
      planBm:
        aboveDir === 'SELL'
          ? `Perhati tolakan di Zon Sell ${sellRange} atau tembus bawah Zon Buy ${buyRange} untuk sambungan turun.`
          : `Cari retest masuk Zon Buy ${buyRange} atau breakout bersih atas Zon Sell ${sellRange} untuk posisi buy.`,
    };

    const scenarioBelow: NewsScenarioBox = {
      conditionEn: 'Actual < Forecast',
      conditionBm: 'Sebenar < Ramalan',
      reactionEn: belowDir === 'BUY' ? `USD down, ${assetWordEn} up` : `USD up, ${assetWordEn} down`,
      reactionBm: belowDir === 'BUY' ? `USD lemah, ${assetWordBm} naik` : `USD naik, ${assetWordBm} turun`,
      direction: belowDir,
      planEn:
        belowDir === 'BUY'
          ? `Look for pullback retest into Buy Zone ${buyRange} or clean breakout above Sell Zone ${sellRange} for longs.`
          : `Look for rejection at Sell Zone ${sellRange} or breakdown below Buy Zone ${buyRange} for short continuation.`,
      planBm:
        belowDir === 'BUY'
          ? `Cari retest masuk Zon Buy ${buyRange} atau breakout bersih atas Zon Sell ${sellRange} untuk posisi buy.`
          : `Perhati tolakan di Zon Sell ${sellRange} atau tembus bawah Zon Buy ${buyRange} untuk sambungan turun.`,
    };

    const forecastDescEn =
      lean === 'NEUTRAL'
        ? `Forecast (${estimateDisplay}) vs previous (${previousDisplay}) shows no directional edge before release.`
        : lean === 'BUY'
          ? `Forecast (${estimateDisplay}) vs previous (${previousDisplay}) leans USD-soft, giving ${assetCode} a ${confidencePct}% pre-release BUY tilt.`
          : `Forecast (${estimateDisplay}) vs previous (${previousDisplay}) leans USD-firm, giving ${assetCode} a ${confidencePct}% pre-release SELL tilt.`;

    const forecastDescBm =
      lean === 'NEUTRAL'
        ? `Ramalan (${estimateDisplay}) berbanding sebelum (${previousDisplay}) tiada kelebihan arah sebelum berita keluar.`
        : lean === 'BUY'
          ? `Ramalan (${estimateDisplay}) berbanding sebelum (${previousDisplay}) cenderung melemahkan USD, memberi bias awal BUY ${confidencePct}% untuk ${assetCode}.`
          : `Ramalan (${estimateDisplay}) berbanding sebelum (${previousDisplay}) cenderung mengukuhkan USD, memberi bias awal SELL ${confidencePct}% untuk ${assetCode}.`;

    const contextEn = `${forecastDescEn} ${emaPosEn} Wait for the first 5-minute / 15-minute candle after release to close before entering.`;
    const contextBm = `${forecastDescBm} ${emaPosBm} Tunggu lilin pertama 5-minit / 15-minit selepas keluaran ditutup dahulu sebelum membuat entry.`;

    const eventMs = Date.parse(ev.dateUtc);
    const countdown = computeCountdown(eventMs, nowMs);

    // Build 4-factor Confluence summary (Forecast + H1 EMA50 + H1 SnR Zone + Council/Trend)
    const forecastFactor: NewsConfluenceFactor =
      lean === 'NEUTRAL'
        ? {
            id: 'forecast',
            labelEn: 'Forecast Bias',
            labelBm: 'Bias Ramalan',
            detailEn: 'Neutral (no edge)',
            detailBm: 'Neutral (tiada kelebihan)',
            state: 'NEUTRAL',
          }
        : {
            id: 'forecast',
            labelEn: 'Forecast Bias',
            labelBm: 'Bias Ramalan',
            detailEn: `${lean} (${confidencePct}%)`,
            detailBm: `${lean} (${confidencePct}%)`,
            state: 'ALIGNED',
          };

    let emaFactor: NewsConfluenceFactor;
    if (h1Ema50 !== null && Number.isFinite(h1Ema50) && lastPrice > 0) {
      const aboveEma = lastPrice >= h1Ema50;
      const emaAligned =
        lean === 'NEUTRAL' ? 'NEUTRAL' : (lean === 'BUY' && aboveEma) || (lean === 'SELL' && !aboveEma) ? 'ALIGNED' : 'CONFLICT';
      emaFactor = {
        id: 'ema50',
        labelEn: 'H1 50 EMA',
        labelBm: 'H1 50 EMA',
        detailEn: `${aboveEma ? 'Above' : 'Below'} (${h1Ema50.toFixed(2)})`,
        detailBm: `${aboveEma ? 'Atas' : 'Bawah'} (${h1Ema50.toFixed(2)})`,
        state: emaAligned,
      };
    } else {
      emaFactor = {
        id: 'ema50',
        labelEn: 'H1 50 EMA',
        labelBm: 'H1 50 EMA',
        detailEn: 'Waiting H1 data',
        detailBm: 'Menunggu data H1',
        state: 'NEUTRAL',
      };
    }

    const targetZone = lean === 'BUY' ? nearestBuyZone : lean === 'SELL' ? nearestSellZone : nearestBuyZone ?? nearestSellZone;
    const zoneThreshold = asset === 'NAS100' ? 160 : 35;
    let zoneFactor: NewsConfluenceFactor;
    if (targetZone && lastPrice > 0) {
      const dist = Math.abs(lastPrice - targetZone.midpoint);
      const zoneState: ConfluenceFactorState =
        lean === 'NEUTRAL' ? 'NEUTRAL' : dist <= zoneThreshold ? 'ALIGNED' : 'NEUTRAL';
      zoneFactor = {
        id: 'zone',
        labelEn: 'H1 SnR Zone',
        labelBm: 'Zon SnR H1',
        detailEn: `${targetZone.side} ${dist.toFixed(1)} pts away`,
        detailBm: `${targetZone.side} jarak ${dist.toFixed(1)} pts`,
        state: zoneState,
      };
    } else {
      zoneFactor = {
        id: 'zone',
        labelEn: 'H1 SnR Zone',
        labelBm: 'Zon SnR H1',
        detailEn: 'Fallback range',
        detailBm: 'Julat anggaran',
        state: 'NEUTRAL',
      };
    }

    let councilFactor: NewsConfluenceFactor;
    if (council) {
      const passCount = council.agents.filter((a) => a.verdict === 'PASS').length;
      const totalAgents = council.agents.length || 5;
      const isVeto = council.decision === 'VETO';
      councilFactor = {
        id: 'council',
        labelEn: '5-Agent Council',
        labelBm: 'Majlis 5 Ejen',
        detailEn: isVeto ? `VETO (${council.vetoedBy.join(', ')})` : `${passCount}/${totalAgents} PASS`,
        detailBm: isVeto ? `VETO (${council.vetoedBy.join(', ')})` : `${passCount}/${totalAgents} LULUS`,
        state: isVeto ? 'CONFLICT' : passCount >= 3 ? 'ALIGNED' : 'NEUTRAL',
      };
    } else {
      const trendUp = safeDeltaPct >= 0;
      const trendState: ConfluenceFactorState =
        lean === 'NEUTRAL' ? 'NEUTRAL' : (lean === 'BUY' && trendUp) || (lean === 'SELL' && !trendUp) ? 'ALIGNED' : 'CONFLICT';
      councilFactor = {
        id: 'council',
        labelEn: 'Daily Momentum',
        labelBm: 'Momentum Harian',
        detailEn: `${deltaSign}${safeDeltaPct.toFixed(2)}% today`,
        detailBm: `${deltaSign}${safeDeltaPct.toFixed(2)}% hari ini`,
        state: trendState,
      };
    }

    const factors: NewsConfluenceFactor[] = [forecastFactor, emaFactor, zoneFactor, councilFactor];
    const alignedCount = factors.filter((f) => f.state === 'ALIGNED').length;
    const conflictCount = factors.filter((f) => f.state === 'CONFLICT').length;
    const confluenceStatus: ConfluenceOverallState =
      alignedCount >= 3 && conflictCount === 0
        ? 'STRONG'
        : alignedCount >= 2 && conflictCount <= 1
          ? 'MODERATE'
          : 'CONFLICT';

    const confluence: NewsConfluenceSummary = {
      score: alignedCount,
      total: factors.length,
      status: confluenceStatus,
      badgeEn:
        confluenceStatus === 'STRONG'
          ? `STRONG CONFLUENCE ${alignedCount}/${factors.length}`
          : confluenceStatus === 'MODERATE'
            ? `MODERATE CONFLUENCE ${alignedCount}/${factors.length}`
            : `CAUTION / CONFLICT ${alignedCount}/${factors.length}`,
      badgeBm:
        confluenceStatus === 'STRONG'
          ? `CONFLUENCE KUAT ${alignedCount}/${factors.length}`
          : confluenceStatus === 'MODERATE'
            ? `CONFLUENCE SEDERHANA ${alignedCount}/${factors.length}`
            : `BERHATI-HATI / KONFLIK ${alignedCount}/${factors.length}`,
      factors,
    };

    return {
      id: ev.id,
      title: ev.title,
      category,
      impact: ev.impact,
      dateUtc: ev.dateUtc,
      mytTimestamp: formatMytPlaybookTime(ev.dateUtc),
      countdownState: countdown.state,
      countdownEn: countdown.en,
      countdownBm: countdown.bm,
      countdownShortEn: countdown.shortEn,
      countdownShortBm: countdown.shortBm,
      previousDisplay,
      estimateDisplay,
      actualDisplay,
      isInverse: inverse,
      lean,
      confidencePct,
      directionLabel,
      confluence,
      sellRange,
      buyRange,
      scenarioAbove,
      scenarioBelow,
      contextEn,
      contextBm,
      source: ev.source,
    };
  });
}
