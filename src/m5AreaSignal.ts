import {
  roundPrice,
  type AIEngineResult,
  type Candle,
  type PriceZone,
  type SignalDirection,
} from './engine.ts';
import { computeHtfBias, type XauHtfBias } from './xauMaster.ts';

/**
 * Port of Pine v6 indicator "XAU Area Signal M5 v1" (Third Eye M5 OB Retest).
 * Pure & strictly non-repainting: evaluates CLOSED candles only.
 */

export interface M5AreaSettings {
  pivotLen: number; // Default 3 (left & right)
  adxLen: number; // Default 14
  minAdx: number; // Default 20 (skip flat/dead market)
  minSlPips: number; // Default 15 ($1.50 on XAU) to avoid spread sweeps on tiny OBs
  usdPerPip: number; // Default 0.10 for XAUUSD
  requireHtfAlignment: boolean; // Default true (Option 1: aligned with H1 EMA50/200 bias)
}

export const DEFAULT_M5_AREA_SETTINGS: M5AreaSettings = {
  pivotLen: 3,
  adxLen: 14,
  minAdx: 0,
  minSlPips: 15,
  usdPerPip: 0.1,
  requireHtfAlignment: false,
};

export interface M5AreaZone {
  side: SignalDirection;
  top: number;
  bottom: number;
  midpoint: number;
  originTime: number;
  originIndex: number;
  used: boolean;
}

export interface M5AreaSignalEvent {
  id: string;
  direction: SignalDirection;
  time: number; // Open time of confirming closed M5 candle
  index: number;
  entry: number;
  sl: number;
  tp1: number; // 1:1 R:R
  tp2: number; // 1:2 R:R
  slPips: number;
  zoneTop: number;
  zoneBottom: number;
  zoneMid: number;
  adx: number;
  htfBias: XauHtfBias;
  htfAligned: boolean;
  qualified: boolean;
}

export interface M5AreaResult {
  structure: 'BULL' | 'BEAR' | 'NEUTRAL';
  adx: number;
  adxLabel: 'Lemah' | 'Sederhana' | 'Kuat';
  htfBias: XauHtfBias;
  demandZone: M5AreaZone | null;
  supplyZone: M5AreaZone | null;
  signals: M5AreaSignalEvent[];
  latestSignal: M5AreaSignalEvent | null;
  latestQualifiedSignal: M5AreaSignalEvent | null;
  lastBarTime: number | null;
}

function rmaSeries(values: number[], len: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  let start = -1;
  for (let i = 0; i + len <= values.length; i++) {
    let ok = true;
    for (let k = 0; k < len; k++) {
      if (!Number.isFinite(values[i + k])) {
        ok = false;
        break;
      }
    }
    if (ok) {
      start = i;
      break;
    }
  }
  if (start < 0) return out;
  let sum = 0;
  for (let k = 0; k < len; k++) sum += values[start + k];
  let prev = sum / len;
  out[start + len - 1] = prev;
  for (let i = start + len; i < values.length; i++) {
    prev = (prev * (len - 1) + values[i]) / len;
    out[i] = prev;
  }
  return out;
}

function computeAdxSeries(c: Candle[], len: number): number[] {
  const n = c.length;
  const tr = c.map((bar, i) =>
    i === 0
      ? bar.high - bar.low
      : Math.max(
          bar.high - bar.low,
          Math.abs(bar.high - c[i - 1].close),
          Math.abs(bar.low - c[i - 1].close),
        ),
  );
  const plusDM = new Array<number>(n).fill(0);
  const minusDM = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = c[i].high - c[i - 1].high;
    const down = c[i - 1].low - c[i].low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const sTr = rmaSeries(tr, len);
  const sPlus = rmaSeries(plusDM, len);
  const sMinus = rmaSeries(minusDM, len);
  const dx = sTr.map((v, i) => {
    if (!Number.isFinite(v) || v === 0 || !Number.isFinite(sPlus[i]) || !Number.isFinite(sMinus[i])) {
      return Number.NaN;
    }
    const p = (100 * sPlus[i]) / v;
    const m = (100 * sMinus[i]) / v;
    const sum = p + m;
    return Math.abs(p - m) / (sum === 0 ? 1 : sum);
  });
  return rmaSeries(dx, len).map((v) => 100 * v);
}

export function evaluateM5AreaSignal(
  m5Candles: Candle[],
  h1Candles: Candle[] = [],
  partial: Partial<M5AreaSettings> = {},
): M5AreaResult {
  const s: M5AreaSettings = { ...DEFAULT_M5_AREA_SETTINGS, ...partial };
  const n = m5Candles.length;
  const htfBias = computeHtfBias(h1Candles);
  if (n < s.pivotLen * 2 + 2) {
    return {
      structure: 'NEUTRAL',
      adx: 0,
      adxLabel: 'Lemah',
      htfBias,
      demandZone: null,
      supplyZone: null,
      signals: [],
      latestSignal: null,
      latestQualifiedSignal: null,
      lastBarTime: n > 0 ? m5Candles[n - 1].time : null,
    };
  }

  const adxArr = computeAdxSeries(m5Candles, s.adxLen);
  const L = s.pivotLen;

  let h = Number.NaN;
  let l = Number.NaN;
  let dir = 0; // 1 = bull, -1 = bear, 0 = neutral
  let demand: M5AreaZone | null = null;
  let supply: M5AreaZone | null = null;
  const signals: M5AreaSignalEvent[] = [];

  for (let i = 0; i < n; i++) {
    // Pivot centered at c = i - L becomes confirmed when bar i closes
    const c = i - L;
    if (c >= L) {
      let isHigh = true;
      let isLow = true;
      for (let k = 1; k <= L; k++) {
        if (!(m5Candles[c].high > m5Candles[c - k].high) || !(m5Candles[c].high >= m5Candles[c + k].high)) {
          isHigh = false;
        }
        if (!(m5Candles[c].low < m5Candles[c - k].low) || !(m5Candles[c].low <= m5Candles[c + k].low)) {
          isLow = false;
        }
      }
      if (isHigh) h = m5Candles[c].high;
      if (isLow) l = m5Candles[c].low;
    }

    const bar = m5Candles[i];
    const bull = Number.isFinite(h) && bar.close > h;
    const bear = Number.isFinite(l) && bar.close < l;

    if (bull || bear) {
      dir = bull ? 1 : -1;
      if (bull) h = Number.NaN;
      else l = Number.NaN;

      // Locate last opposing candle within 100 bars to form OB Demand / Supply zone
      const maxBack = Math.min(100, i);
      for (let k = 1; k <= maxBack; k++) {
        const ob = m5Candles[i - k];
        if (bull && ob.close < ob.open) {
          const top = roundPrice(ob.open);
          const bottom = roundPrice(ob.low);
          demand = {
            side: 'BUY',
            top,
            bottom,
            midpoint: roundPrice((top + bottom) / 2),
            originTime: bar.time,
            originIndex: i,
            used: false,
          };
          break;
        }
        if (bear && ob.close > ob.open) {
          const top = roundPrice(ob.high);
          const bottom = roundPrice(ob.open);
          supply = {
            side: 'SELL',
            top,
            bottom,
            midpoint: roundPrice((top + bottom) / 2),
            originTime: bar.time,
            originIndex: i,
            used: false,
          };
          break;
        }
      }
    }

    // Invalidate broken zones
    if (supply && bar.close > supply.top) supply = null;
    if (demand && bar.close < demand.bottom) demand = null;

    // Retest + rejection entry (once per zone)
    const buy =
      dir === 1 &&
      demand !== null &&
      !demand.used &&
      i > demand.originIndex &&
      bar.low <= demand.top &&
      bar.close > demand.top;

    const sell =
      dir === -1 &&
      supply !== null &&
      !supply.used &&
      i > supply.originIndex &&
      bar.high >= supply.bottom &&
      bar.close < supply.bottom;

    if (buy || sell) {
      const zone = buy ? demand! : supply!;
      zone.used = true;
      const entry = roundPrice(bar.close);
      const rawSl = buy ? zone.bottom - 0.01 : zone.top + 0.01;
      const minRiskUsd = s.minSlPips * s.usdPerPip;
      const riskUsd = Math.max(Math.abs(entry - rawSl), minRiskUsd);
      const sl = roundPrice(buy ? entry - riskUsd : entry + riskUsd);
      const tp1 = roundPrice(buy ? entry + riskUsd : entry - riskUsd);
      const tp2 = roundPrice(buy ? entry + 2 * riskUsd : entry - 2 * riskUsd);
      const slPips = Math.round((riskUsd / s.usdPerPip) * 10) / 10;
      const barAdx = Number.isFinite(adxArr[i]) ? Math.round(adxArr[i] * 10) / 10 : 0;
      const direction: SignalDirection = buy ? 'BUY' : 'SELL';
      const htfAligned =
        (direction === 'BUY' && htfBias === 'BULLISH') ||
        (direction === 'SELL' && htfBias === 'BEARISH');
      const qualified = barAdx >= s.minAdx && (!s.requireHtfAlignment || htfAligned);

      signals.push({
        id: `M5-AREA-${direction}-${bar.time}`,
        direction,
        time: bar.time,
        index: i,
        entry,
        sl,
        tp1,
        tp2,
        slPips,
        zoneTop: zone.top,
        zoneBottom: zone.bottom,
        zoneMid: zone.midpoint,
        adx: barAdx,
        htfBias,
        htfAligned,
        qualified,
      });
    }
  }

  const lastAdx = Number.isFinite(adxArr[n - 1]) ? Math.round(adxArr[n - 1] * 10) / 10 : 0;
  const adxLabel: M5AreaResult['adxLabel'] = lastAdx < 20 ? 'Lemah' : lastAdx < 25 ? 'Sederhana' : 'Kuat';
  const latestSignal = signals.length > 0 ? signals[signals.length - 1] : null;
  const qualifiedSignals = signals.filter((sig) => sig.qualified);
  const latestQualifiedSignal =
    qualifiedSignals.length > 0 ? qualifiedSignals[qualifiedSignals.length - 1] : null;

  return {
    structure: dir === 1 ? 'BULL' : dir === -1 ? 'BEAR' : 'NEUTRAL',
    adx: lastAdx,
    adxLabel,
    htfBias,
    demandZone: demand,
    supplyZone: supply,
    signals,
    latestSignal,
    latestQualifiedSignal,
    lastBarTime: m5Candles[n - 1].time,
  };
}

/** Convert active Third Eye M5 Demand & Supply OB zones into dashboard PriceZone[] items. */
export function m5AreaZonesToPriceZones(res: M5AreaResult): PriceZone[] {
  const out: PriceZone[] = [];
  if (res.supplyZone) {
    out.push({
      id: `TE5-SELL-${res.supplyZone.originTime}`,
      type: 'SBR',
      side: 'SELL',
      priceLow: res.supplyZone.bottom,
      priceHigh: res.supplyZone.top,
      midpoint: res.supplyZone.midpoint,
      touches: res.supplyZone.used ? 2 : 1,
      originTime: res.supplyZone.originTime,
      source: 'Area Signal',
      active: !res.supplyZone.used,
    });
  }
  if (res.demandZone) {
    out.push({
      id: `TE5-BUY-${res.demandZone.originTime}`,
      type: 'RBS',
      side: 'BUY',
      priceLow: res.demandZone.bottom,
      priceHigh: res.demandZone.top,
      midpoint: res.demandZone.midpoint,
      touches: res.demandZone.used ? 2 : 1,
      originTime: res.demandZone.originTime,
      source: 'Area Signal',
      active: !res.demandZone.used,
    });
  }
  return out;
}

/** Turn generic confluence AI result into Third Eye M5 OB Retest decision on the closed M5 bar. */
export function applyThirdEyeM5Decision(
  ai: AIEngineResult,
  m5: M5AreaResult,
  lastBarTime: number,
): { ai: AIEngineResult; signal: M5AreaSignalEvent | null } {
  const sig = m5.signals.find((s) => s.time === lastBarTime && s.qualified) ?? null;
  const blocked = Boolean(ai.volatility?.signalBlocked);

  if (!sig || blocked) {
    const areas: string[] = [];
    if (m5.demandZone) areas.push(`BUY ${m5.demandZone.midpoint.toFixed(2)}`);
    if (m5.supplyZone) areas.push(`SELL ${m5.supplyZone.midpoint.toFixed(2)}`);
    const structBm = m5.structure === 'BULL' ? 'Naik' : m5.structure === 'BEAR' ? 'Turun' : 'Neutral';
    return {
      signal: null,
      ai: {
        ...ai,
        status: 'WAIT',
        candidateDirection: sig?.direction ?? (m5.structure === 'BULL' ? 'BUY' : m5.structure === 'BEAR' ? 'SELL' : ai.candidateDirection),
        biasSummary: blocked
          ? ai.biasSummary
          : `Third Eye M5: menunggu retest Area Signal${areas.length ? ` (${areas.join(' · ')})` : ''} · Struktur ${structBm} · ADX ${m5.adx.toFixed(1)}.`,
      },
    };
  }

  const entryZone: PriceZone = {
    id: sig.id,
    type: sig.direction === 'BUY' ? 'RBS' : 'SBR',
    side: sig.direction,
    priceLow: sig.zoneBottom,
    priceHigh: sig.zoneTop,
    midpoint: sig.zoneMid,
    touches: 1,
    originTime: sig.time,
    source: 'Area Signal',
    active: true,
  };

  const score = Math.min(
    100,
    72 + (sig.htfAligned ? 14 : 0) + (sig.adx >= 25 ? 10 : sig.adx >= 20 ? 6 : 0),
  );

  return {
    signal: sig,
    ai: {
      ...ai,
      status: sig.direction,
      candidateDirection: sig.direction,
      confluenceScore: score,
      nearestZone: entryZone,
      biasSummary: `Third Eye M5 ${sig.direction}: Retest Area Signal ${sig.zoneMid.toFixed(2)} · SL ${sig.sl.toFixed(2)} (${sig.slPips}p) · TP1 ${sig.tp1.toFixed(2)} (1:1 BE) · TP2 ${sig.tp2.toFixed(2)} (1:2) · ADX ${sig.adx.toFixed(1)}.`,
    },
  };
}
