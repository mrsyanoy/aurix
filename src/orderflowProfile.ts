import { roundPrice, type Candle, type ChartTimeframe, type SignalDirection } from './engine.ts';

/**
 * Port of ATAS (.NET 10 / ATAS.Indicators 8.0.14) orderflow indicators:
 *   1. "HVN Profile" (@Nobel_Fx — ATAS.Indicators.Technical.HVNVolumeProfile)
 *   2. "Heavy Absorption" (@Nobel_Fx — HeavyAbsorption.HeavyAbsorptionIndicator)
 *
 * Adapted faithfully to AURIX's closed OHLCV + real exchange volume candles
 * (strictly non-repainting on closed bars).
 */

export interface HvnProfileSettings {
  periodMinutes?: number; // Auto-selected from chart timeframe if omitted (ATAS default: 30m/60m)
  tickSize?: number; // Price bin step (ATAS fallback default: 0.25 on XAU)
  hvnThresholdPct: number; // Default 70 (% of POC smoothed volume to seed HVN cluster)
  dropOffPct: number; // Default 80 (% of seed raw volume to expand cluster outward)
  minClusterTicks: number; // Default 5
  gapToleranceTicks: number; // Default 3
  touchGraceBars: number; // Default 5 (bars after period ends before a touch terminates HVN)
  smoothingPasses: number; // Default 1 (3-tick neighbor average)
  extendPoc: boolean; // Default true
  profileWidthBars: number; // Default 10
  maxPeriods: number; // Default 18 recent periods for fast rendering
}

export const DEFAULT_HVN_SETTINGS: HvnProfileSettings = {
  hvnThresholdPct: 70,
  dropOffPct: 80,
  minClusterTicks: 5,
  gapToleranceTicks: 3,
  touchGraceBars: 5,
  smoothingPasses: 1,
  extendPoc: true,
  profileWidthBars: 10,
  maxPeriods: 18,
};

export interface HvnHistogramBin {
  price: number;
  volume: number;
  ratio: number; // 0..1 relative to period max
  isPoc: boolean;
}

export interface HvnClusterZone {
  id: string;
  periodStartMs: number;
  startIndex: number;
  startTime: number;
  endIndex: number; // Period end index (or last bar if developing)
  bottom: number;
  top: number;
  midpoint: number;
  pocPrice: number | null;
  peakVolume: number;
  askVolume: number;
  bidVolume: number;
  dominantSide: SignalDirection; // BUY if askVolume >= bidVolume else SELL
  dominantPct: number; // 50..100
  isPoc: boolean;
  isDeveloping: boolean;
  touched: boolean;
  touchedIndex: number | null;
  touchedTime: number | null;
}

export interface HvnPeriodProfile {
  periodStartMs: number;
  startIndex: number;
  endIndex: number;
  startTime: number;
  endTime: number;
  isDeveloping: boolean;
  tickSize: number;
  pocPrice: number;
  maxVolume: number;
  bins: HvnHistogramBin[];
  clusters: HvnClusterZone[];
}

export interface HvnProfileResult {
  periodMinutes: number;
  tickSize: number;
  periods: HvnPeriodProfile[];
  activeZones: HvnClusterZone[]; // Untouched completed HVN/POC zones + developing POC/HVNs
  nearestActivePoc: HvnClusterZone | null;
  nearestSupportHvn: HvnClusterZone | null;
  nearestResistanceHvn: HvnClusterZone | null;
}

export interface HeavyAbsorptionSettings {
  lookback: number; // Default 100 bars (exact ATAS default)
  stdevMultiplier: number; // Default 2.0 (exact ATAS default)
  minWickRatio: number; // Default 0.18 (ATAS _bigTradeCandleRatio = 0.15 + wick-only filter)
  minVolumeFilterEnabled: boolean; // Default false
  minVolume: number; // Default 150
}

export const DEFAULT_ABSORPTION_SETTINGS: HeavyAbsorptionSettings = {
  lookback: 100,
  stdevMultiplier: 2.0,
  minWickRatio: 0.18,
  minVolumeFilterEnabled: false,
  minVolume: 150,
};

export interface AbsorptionEvent {
  id: string;
  index: number;
  time: number;
  /** Reversal / defence bias after absorption: BUY = lower-wick sell absorbed; SELL = upper-wick buy absorbed */
  side: SignalDirection;
  /** Aggressive side trapped in the wick ('SELL' on lower wick, 'BUY' on upper wick — matches ATAS alert) */
  trappedSide: SignalDirection;
  price: number;
  wickVolume: number;
  barVolume: number;
  threshold: number;
  zScore: number;
  radiusPx: number;
  volumeLabel: string;
}

export interface HeavyAbsorptionResult {
  events: AbsorptionEvent[];
  latestEvent: AbsorptionEvent | null;
  maxWickVolume: number;
}

export interface OrderflowConfluenceSummary {
  hvn: HvnProfileResult;
  absorption: HeavyAbsorptionResult;
  atActiveHvn: HvnClusterZone | null;
  recentAbsorption: AbsorptionEvent | null;
}

export function formatCompactVolume(vol: number): string {
  const v = Math.abs(vol);
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  if (v >= 10) return `${Math.round(v)}`;
  return v.toFixed(1).replace(/\.0$/, '');
}

export function autoProfilePeriodMinutes(tf: ChartTimeframe): number {
  switch (tf) {
    case 'M5':
      return 60; // 1H session profile (12 x M5 bars)
    case 'M15':
      return 240; // 4H profile (16 x M15 bars)
    case 'M30':
      return 240; // 4H profile (8 x M30 bars)
    case 'H1':
      return 1440; // Daily profile (24 x H1 bars)
    case 'H4':
      return 10080; // Weekly profile
    default:
      return 60;
  }
}

function autoTickSize(candles: Candle[]): number {
  if (candles.length === 0) return 0.25;
  const sample = candles.slice(-80);
  const ranges = sample
    .map((c) => Math.max(0, c.high - c.low))
    .filter((r) => r > 0)
    .sort((a, b) => a - b);
  const med = ranges.length > 0 ? ranges[Math.floor(ranges.length / 2)] : 2.0;
  const lastPx = candles[candles.length - 1].close;
  // NAS100 (~18,000-25,000) vs XAUUSD (~2,500-4,000)
  if (lastPx > 8000) {
    if (med > 80) return 10;
    if (med > 35) return 5;
    return 2.5;
  }
  if (med > 18) return 1.0;
  if (med > 7) return 0.5;
  return 0.25; // Exact ATAS OnInitialize fallback tickSize (0.25)
}

function snapTick(price: number, step: number): number {
  return Math.round(Math.round(price / step) * step * 10000) / 10000;
}

function periodBucketStartMs(timeMs: number, periodMinutes: number): number {
  const periodMs = periodMinutes * 60_000;
  if (periodMinutes < 1440) {
    return timeMs - (timeMs % periodMs);
  }
  if (periodMinutes === 1440) {
    const dayMs = 86_400_000;
    return timeMs - (timeMs % dayMs);
  }
  // Weekly bucket anchored to Monday 2000-01-03 00:00 UTC (exact ATAS d3 anchor!)
  const anchor = Date.UTC(2000, 0, 3, 0, 0, 0);
  const spanMs = periodMinutes * 60_000;
  const diff = Math.max(0, timeMs - anchor);
  return anchor + Math.floor(diff / spanMs) * spanMs;
}

/**
 * Evaluate ATAS HVN Volume Profile on closed (plus optional current) OHLCV candles.
 */
export function evaluateHvnProfile(
  candles: Candle[],
  timeframe: ChartTimeframe = 'M5',
  partial: Partial<HvnProfileSettings> = {},
): HvnProfileResult {
  const periodMinutes = partial.periodMinutes ?? autoProfilePeriodMinutes(timeframe);
  const tickSize = partial.tickSize && partial.tickSize > 0 ? partial.tickSize : autoTickSize(candles);
  const s: HvnProfileSettings = {
    ...DEFAULT_HVN_SETTINGS,
    ...partial,
    periodMinutes,
    tickSize,
  };

  if (candles.length < 4) {
    return {
      periodMinutes,
      tickSize,
      periods: [],
      activeZones: [],
      nearestActivePoc: null,
      nearestSupportHvn: null,
      nearestResistanceHvn: null,
    };
  }

  // 1. Group bars into period buckets (method d3 + OnCalculate)
  const rawGroups: Array<{ periodStartMs: number; startIndex: number; endIndex: number }> = [];
  for (let i = 0; i < candles.length; i++) {
    const bStart = periodBucketStartMs(candles[i].time, periodMinutes);
    const prev = rawGroups[rawGroups.length - 1];
    if (prev && prev.periodStartMs === bStart) {
      prev.endIndex = i;
    } else {
      rawGroups.push({ periodStartMs: bStart, startIndex: i, endIndex: i });
    }
  }

  const keptGroups = rawGroups.slice(-Math.max(2, s.maxPeriods));
  const periods: HvnPeriodProfile[] = [];

  for (let gIdx = 0; gIdx < keptGroups.length; gIdx++) {
    const grp = keptGroups[gIdx];
    const isDeveloping = gIdx === keptGroups.length - 1;

    // 2. Accumulate volume, askMap, bidMap across price steps (method d8)
    const rawMap = new Map<number, number>();
    const askMap = new Map<number, number>();
    const bidMap = new Map<number, number>();

    for (let i = grp.startIndex; i <= grp.endIndex; i++) {
      const c = candles[i];
      const vol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 1;
      const lo = Math.floor(c.low / tickSize) * tickSize;
      const hi = Math.floor(c.high / tickSize) * tickSize;
      const range = Math.max(c.high - c.low, tickSize);
      const bullShare = Math.min(0.88, Math.max(0.12, (c.close - c.low) / range));
      const typical = (c.high + c.low + 2 * c.close) / 4;

      const stepsCount = Math.min(240, Math.max(1, Math.round((hi - lo) / tickSize) + 1));
      const effStep = stepsCount >= 240 ? (c.high - c.low) / 200 : tickSize;

      const weights: Array<{ price: number; w: number }> = [];
      let wSum = 0;
      for (let p = lo; p <= hi + effStep * 0.25; p += effStep) {
        const snapped = snapTick(p, tickSize);
        const dist = Math.abs(snapped - typical) / (range * 0.65 + tickSize);
        const w = 1 / (1 + dist * dist);
        weights.push({ price: snapped, w });
        wSum += w;
      }
      if (wSum <= 0) continue;

      for (const item of weights) {
        const sliceVol = (vol * item.w) / wSum;
        rawMap.set(item.price, (rawMap.get(item.price) ?? 0) + sliceVol);
        askMap.set(item.price, (askMap.get(item.price) ?? 0) + sliceVol * bullShare);
        bidMap.set(item.price, (bidMap.get(item.price) ?? 0) + sliceVol * (1 - bullShare));
      }
    }

    if (rawMap.size === 0) continue;

    // Find raw POC (highest raw volume price level — method d6)
    let pocPrice = 0;
    let maxRawVol = -1;
    for (const [px, v] of rawMap.entries()) {
      if (v > maxRawVol) {
        maxRawVol = v;
        pocPrice = px;
      }
    }

    // 3. Optional 3-tick smoothing passes (method d6)
    let smoothMap = new Map<number, number>(rawMap);
    for (let pass = 0; pass < s.smoothingPasses; pass++) {
      const next = new Map<number, number>();
      for (const [px, v] of smoothMap.entries()) {
        const down = smoothMap.get(snapTick(px - tickSize, tickSize)) ?? 0;
        const up = smoothMap.get(snapTick(px + tickSize, tickSize)) ?? 0;
        const count = 1 + (down > 0 ? 1 : 0) + (up > 0 ? 1 : 0);
        next.set(px, (v + down + up) / count);
      }
      smoothMap = next;
    }

    let maxSmoothVol = 0;
    for (const v of smoothMap.values()) {
      if (v > maxSmoothVol) maxSmoothVol = v;
    }
    if (maxSmoothVol <= 0) continue;

    // 4. Seed local HVN peaks >= HvnThresholdPct % of POC (method d6 + h2)
    const seedCutoff = maxSmoothVol * (s.hvnThresholdPct / 100);
    const seeds: number[] = [];
    for (const [px, sv] of smoothMap.entries()) {
      if (sv < seedCutoff) continue;
      const up = smoothMap.get(snapTick(px + tickSize, tickSize));
      const dn = smoothMap.get(snapTick(px - tickSize, tickSize));
      const geUp = up === undefined || sv >= up;
      const geDn = dn === undefined || sv >= dn;
      if (geUp && geDn) seeds.push(px);
    }
    if (!seeds.includes(pocPrice)) seeds.push(pocPrice);

    // 5. Expand each seed outward while raw volume >= DropOffPct % of seed raw volume (method d6)
    const rawClusters: Array<{ bot: number; top: number; peakVol: number; isPoc: boolean }> = [];
    for (const seed of seeds) {
      const seedVol = rawMap.get(seed) ?? 0;
      const dropCutoff = seedVol * (s.dropOffPct / 100);
      let bot = seed;
      let top = seed;

      for (let step = 1; step <= 80; step++) {
        const p = snapTick(seed - step * tickSize, tickSize);
        const v = rawMap.get(p);
        if (v === undefined || v < dropCutoff) break;
        bot = p;
      }
      for (let step = 1; step <= 80; step++) {
        const p = snapTick(seed + step * tickSize, tickSize);
        const v = rawMap.get(p);
        if (v === undefined || v < dropCutoff) break;
        top = p;
      }

      const tickSpan = Math.round((top - bot) / tickSize) + 1;
      if (tickSpan < s.minClusterTicks) {
        const pad = s.minClusterTicks - tickSpan;
        const padTop = Math.floor(pad / 2);
        const padBot = pad - padTop;
        top = snapTick(top + padTop * tickSize, tickSize);
        bot = snapTick(bot - padBot * tickSize, tickSize);
      }

      rawClusters.push({
        bot: roundPrice(bot),
        top: roundPrice(top),
        peakVol: seedVol,
        isPoc: Math.abs(seed - pocPrice) < tickSize * 0.25,
      });
    }

    // 6. Merge overlapping / nearby clusters within GapToleranceTicks (method h3)
    rawClusters.sort((a, b) => a.bot - b.bot);
    const mergedClusters: typeof rawClusters = [];
    const maxGap = s.gapToleranceTicks * tickSize;
    for (const cl of rawClusters) {
      const last = mergedClusters[mergedClusters.length - 1];
      if (last && cl.bot <= last.top + maxGap + 1e-6) {
        last.bot = Math.min(last.bot, cl.bot);
        last.top = Math.max(last.top, cl.top);
        last.peakVol = Math.max(last.peakVol, cl.peakVol);
        last.isPoc = last.isPoc || cl.isPoc;
      } else {
        mergedClusters.push({ ...cl });
      }
    }

    // Ensure exactly one POC cluster (containing pocPrice with highest peakVol)
    let pocMarked = false;
    const byPeak = [...mergedClusters].sort((a, b) => b.peakVol - a.peakVol);
    for (const cl of byPeak) {
      if (!pocMarked && pocPrice >= cl.bot - 1e-6 && pocPrice <= cl.top + 1e-6) {
        cl.isPoc = true;
        pocMarked = true;
      } else {
        cl.isPoc = false;
      }
    }

    // 7. Build clusters & run Extend-Until-Touched check across future bars (method d9)
    const clusters: HvnClusterZone[] = mergedClusters.map((cl, idx) => {
      let askSum = 0;
      let bidSum = 0;
      for (let p = cl.bot; p <= cl.top + tickSize * 0.25; p += tickSize) {
        const sp = snapTick(p, tickSize);
        askSum += askMap.get(sp) ?? 0;
        bidSum += bidMap.get(sp) ?? 0;
      }
      const tot = askSum + bidSum;
      const dominantSide: SignalDirection = askSum >= bidSum ? 'BUY' : 'SELL';
      const dominantPct = tot > 0 ? Math.round((Math.max(askSum, bidSum) / tot) * 100) : 50;

      let touched = false;
      let touchedIndex: number | null = null;
      let touchedTime: number | null = null;

      if (!isDeveloping) {
        const checkStart = grp.endIndex + s.touchGraceBars + 1;
        for (let k = checkStart; k < candles.length; k++) {
          if (candles[k].high >= cl.bot && candles[k].low <= cl.top) {
            touched = true;
            touchedIndex = k;
            touchedTime = candles[k].time;
            break;
          }
        }
      }

      return {
        id: `HVN-${grp.periodStartMs}-${idx}`,
        periodStartMs: grp.periodStartMs,
        startIndex: grp.startIndex,
        startTime: candles[grp.startIndex].time,
        endIndex: grp.endIndex,
        bottom: roundPrice(cl.bot),
        top: roundPrice(cl.top),
        midpoint: roundPrice((cl.bot + cl.top) / 2),
        pocPrice: cl.isPoc ? roundPrice(pocPrice) : null,
        peakVolume: cl.peakVol,
        askVolume: askSum,
        bidVolume: bidSum,
        dominantSide,
        dominantPct,
        isPoc: cl.isPoc,
        isDeveloping,
        touched,
        touchedIndex,
        touchedTime,
      };
    });

    // Histogram bins sorted by price for compact period rendering (method j4)
    const bins: HvnHistogramBin[] = Array.from(smoothMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([price, volume]) => ({
        price: roundPrice(price),
        volume,
        ratio: Math.min(1, volume / maxSmoothVol),
        isPoc: Math.abs(price - pocPrice) < tickSize * 0.25,
      }));

    periods.push({
      periodStartMs: grp.periodStartMs,
      startIndex: grp.startIndex,
      endIndex: grp.endIndex,
      startTime: candles[grp.startIndex].time,
      endTime: candles[grp.endIndex].time,
      isDeveloping,
      tickSize,
      pocPrice: roundPrice(pocPrice),
      maxVolume: maxSmoothVol,
      bins,
      clusters,
    });
  }

  const lastClose = candles[candles.length - 1].close;
  const activeZones = periods
    .flatMap((p) => p.clusters)
    .filter((z) => !z.touched);

  const activePocs = activeZones.filter((z) => z.isPoc && !z.isDeveloping);
  const nearestActivePoc =
    activePocs.sort((a, b) => Math.abs((a.pocPrice ?? a.midpoint) - lastClose) - Math.abs((b.pocPrice ?? b.midpoint) - lastClose))[0] ??
    activeZones.find((z) => z.isPoc) ??
    null;

  const supports = activeZones
    .filter((z) => z.midpoint <= lastClose)
    .sort((a, b) => lastClose - a.midpoint - (lastClose - b.midpoint));
  const resistances = activeZones
    .filter((z) => z.midpoint > lastClose)
    .sort((a, b) => a.midpoint - lastClose - (b.midpoint - lastClose));

  return {
    periodMinutes,
    tickSize,
    periods,
    activeZones,
    nearestActivePoc,
    nearestSupportHvn: supports[0] ?? null,
    nearestResistanceHvn: resistances[0] ?? null,
  };
}

/**
 * Evaluate ATAS Heavy Absorption on closed OHLCV + Volume candles.
 * Detects >= mean + k*stdev wick-absorbed volume bursts (Lookback=100, StdevMultiplier=2.0).
 */
export function evaluateHeavyAbsorption(
  closedCandles: Candle[],
  partial: Partial<HeavyAbsorptionSettings> = {},
): HeavyAbsorptionResult {
  const s: HeavyAbsorptionSettings = { ...DEFAULT_ABSORPTION_SETTINGS, ...partial };
  const n = closedCandles.length;
  if (n < 20) {
    return { events: [], latestEvent: null, maxWickVolume: 0 };
  }

  const minRange = autoTickSize(closedCandles) * 0.5;
  const upperWickVols = new Array<number>(n).fill(0);
  const lowerWickVols = new Array<number>(n).fill(0);
  const upperPrices = new Array<number>(n).fill(0);
  const lowerPrices = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const c = closedCandles[i];
    const vol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    const range = Math.max(c.high - c.low, minRange);
    const bodyTop = Math.max(c.open, c.close);
    const bodyBot = Math.min(c.open, c.close);
    const upperWick = Math.max(0, c.high - bodyTop);
    const lowerWick = Math.max(0, bodyBot - c.low);
    const upperRatio = upperWick / range;
    const lowerRatio = lowerWick / range;

    if (upperRatio >= s.minWickRatio) {
      upperWickVols[i] = vol * upperRatio;
      upperPrices[i] = roundPrice(c.high - upperWick * 0.3);
    }
    if (lowerRatio >= s.minWickRatio) {
      lowerWickVols[i] = vol * lowerRatio;
      lowerPrices[i] = roundPrice(c.low + lowerWick * 0.3);
    }
  }

  const rawEvents: Omit<AbsorptionEvent, 'radiusPx'>[] = [];
  const minWarmup = Math.min(s.lookback, 30);

  for (let i = minWarmup; i < n; i++) {
    const start = Math.max(0, i - s.lookback + 1);
    const samples: number[] = [];
    for (let j = start; j <= i; j++) {
      if (upperWickVols[j] > 0) samples.push(upperWickVols[j]);
      if (lowerWickVols[j] > 0) samples.push(lowerWickVols[j]);
    }
    if (samples.length < 10) continue;

    let sum = 0;
    for (const v of samples) sum += v;
    const mean = sum / samples.length;
    let sq = 0;
    for (const v of samples) {
      const d = v - mean;
      sq += d * d;
    }
    const stdev = Math.sqrt(sq / samples.length);
    if (stdev <= 0) continue;

    const threshold = mean + s.stdevMultiplier * stdev;
    const c = closedCandles[i];

    // Lower wick absorption: aggressive SELL (Bid) volume absorbed at lows -> Bullish defence (BUY)
    const loVol = lowerWickVols[i];
    if (loVol >= threshold && (!s.minVolumeFilterEnabled || loVol >= s.minVolume)) {
      rawEvents.push({
        id: `ABS-BUY-${c.time}`,
        index: i,
        time: c.time,
        side: 'BUY',
        trappedSide: 'SELL',
        price: lowerPrices[i],
        wickVolume: loVol,
        barVolume: c.volume,
        threshold,
        zScore: Math.round(((loVol - mean) / stdev) * 10) / 10,
        volumeLabel: formatCompactVolume(loVol),
      });
    }

    // Upper wick absorption: aggressive BUY (Ask) volume absorbed at highs -> Bearish defence (SELL)
    const hiVol = upperWickVols[i];
    if (hiVol >= threshold && (!s.minVolumeFilterEnabled || hiVol >= s.minVolume)) {
      rawEvents.push({
        id: `ABS-SELL-${c.time}`,
        index: i,
        time: c.time,
        side: 'SELL',
        trappedSide: 'BUY',
        price: upperPrices[i],
        wickVolume: hiVol,
        barVolume: c.volume,
        threshold,
        zScore: Math.round(((hiVol - mean) / stdev) * 10) / 10,
        volumeLabel: formatCompactVolume(hiVol),
      });
    }
  }

  let maxWickVolume = 0;
  for (const ev of rawEvents) {
    if (ev.wickVolume > maxWickVolume) maxWickVolume = ev.wickVolume;
  }

  // ComputeRadius (ATAS sqrt(vol)/sqrt(maxVol) formula scaled cleanly to 8..15px web canvas radius)
  const events: AbsorptionEvent[] = rawEvents.map((ev) => {
    const ratio =
      maxWickVolume > 0
        ? Math.min(1, Math.max(0.15, Math.sqrt(ev.wickVolume) / Math.sqrt(maxWickVolume)))
        : 0.5;
    const radiusPx = Math.round(7 + ratio * 8);
    return { ...ev, radiusPx };
  });

  return {
    events,
    latestEvent: events.length > 0 ? events[events.length - 1] : null,
    maxWickVolume,
  };
}

/** Check whether a price/direction aligns with an active HVN/POC zone or recent Heavy Absorption. */
export function summarizeOrderflowConfluence(
  candles: Candle[],
  closedCandles: Candle[],
  timeframe: ChartTimeframe,
  currentPrice: number,
  toleranceUsd = 1.5,
): OrderflowConfluenceSummary {
  const hvn = evaluateHvnProfile(candles, timeframe);
  const absorption = evaluateHeavyAbsorption(closedCandles);

  const atActiveHvn =
    hvn.activeZones.find(
      (z) => currentPrice >= z.bottom - toleranceUsd && currentPrice <= z.top + toleranceUsd,
    ) ?? null;

  const lastIdx = closedCandles.length - 1;
  const recentEvents = absorption.events.filter((e) => lastIdx - e.index <= 3);
  const recentAbsorption = recentEvents.length > 0 ? recentEvents[recentEvents.length - 1] : null;

  return {
    hvn,
    absorption,
    atActiveHvn,
    recentAbsorption,
  };
}
