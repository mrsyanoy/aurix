import {
  calculateEMA,
  detectH1Zones,
  detectMarketStructure,
  roundPrice,
  type AIEngineResult,
  type Candle,
  type EngineConfig,
  type PriceZone,
  type SignalDirection,
  type StructureEvent,
  type TrendTimeframe,
} from './engine.ts';
import { evaluateM5AreaSignal, m5AreaZonesToPriceZones } from './m5AreaSignal.ts';

/**
 * XAU Master Confluence — port of the Pine v6 indicator
 * "XAU Master Confluence [Video Style + AI Ready]".
 *
 * Every function here is pure and works on CLOSED candles only, so nothing
 * repaints: the caller must pass candles whose close time has already passed.
 * A bar is never evaluated before it closes, and appending newer candles never
 * changes an earlier result.
 */

export interface XauMasterSettings {
  srLength: number; // Lookback for the Target Signal zones
  atrLen: number; // ATR length used for the zone band (Pine: 200)
  pivLen: number; // Internal pivot length for i-BoS / i-CHoCH
  maxAreaSignals: number; // Max active Area Signals kept
  regLen: number; // Trend channel length
  regMult: number; // Trend channel deviation multiplier
  adxLen: number; // ADX length for Trend Strength
  useHtfFilter: boolean; // Filter signals with the H1 bias (Pine default: off)
  smcEnabled: boolean; // i-BoS / i-CHoCH only run below H4 in the Pine script
}

export const DEFAULT_XAU_MASTER_SETTINGS: XauMasterSettings = {
  srLength: 130,
  atrLen: 200,
  pivLen: 5,
  maxAreaSignals: 3,
  regLen: 65,
  regMult: 2.0,
  adxLen: 14,
  useHtfFilter: false,
  smcEnabled: true,
};

export type XauHtfBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type XauTrendStrength = 'Strong' | 'Moderately Strong' | 'Weak';

export interface XauStructureTag {
  type: 'i-BoS' | 'i-CHoCH';
  direction: SignalDirection;
  price: number;
  originTime: number;
  breakTime: number;
  breakIndex: number;
}

export interface XauAreaSignal {
  id: string;
  direction: SignalDirection;
  top: number;
  bottom: number;
  price: number; // Midpoint, shown as "Area Signal : <price>"
  createdTime: number;
  createdIndex: number;
}

export interface XauChannel {
  startTime: number;
  endTime: number;
  startIndex: number;
  endIndex: number;
  midStart: number;
  midEnd: number;
  deviation: number;
}

export interface XauMasterSignal {
  id: string;
  direction: SignalDirection;
  time: number; // Open time of the confirming (closed) candle
  index: number;
  price: number; // Close of the confirming candle
  kind: 'i-CHoCH' | 'i-BoS';
  nearZone: boolean;
  areaSignalPrice: number | null;
  htfBias: XauHtfBias;
  trendStrength: XauTrendStrength;
}

export interface XauMasterResult {
  sellZone: PriceZone | null;
  buyZone: PriceZone | null;
  zones: PriceZone[];
  structures: StructureEvent[];
  tags: XauStructureTag[];
  areaSignals: XauAreaSignal[];
  channel: XauChannel | null;
  adx: number;
  trendStrength: XauTrendStrength;
  htfBias: XauHtfBias;
  signals: XauMasterSignal[];
  latestSignal: XauMasterSignal | null;
  lastBarTime: number | null;
}

const EMPTY_RESULT: XauMasterResult = {
  sellZone: null,
  buyZone: null,
  zones: [],
  structures: [],
  tags: [],
  areaSignals: [],
  channel: null,
  adx: 0,
  trendStrength: 'Weak',
  htfBias: 'NEUTRAL',
  signals: [],
  latestSignal: null,
  lastBarTime: null,
};

/** Wilder / RMA smoothing, seeded with the SMA of the first `len` finite values (as Pine's ta.rma). */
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

function trueRanges(c: Candle[]): number[] {
  return c.map((bar, i) =>
    i === 0 ? bar.high - bar.low : Math.max(bar.high - bar.low, Math.abs(bar.high - c[i - 1].close), Math.abs(bar.low - c[i - 1].close)),
  );
}

/** ta.dmi → ADX value series (Wilder smoothing). */
function adxSeries(c: Candle[], len: number): number[] {
  const n = c.length;
  const plusDM = new Array<number>(n).fill(0);
  const minusDM = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = c[i].high - c[i - 1].high;
    const down = c[i - 1].low - c[i].low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const sTr = rmaSeries(trueRanges(c), len);
  const sPlus = rmaSeries(plusDM, len);
  const sMinus = rmaSeries(minusDM, len);
  const dx = sTr.map((tr, i) => {
    if (!Number.isFinite(tr) || tr === 0 || !Number.isFinite(sPlus[i]) || !Number.isFinite(sMinus[i])) return Number.NaN;
    const plus = (100 * sPlus[i]) / tr;
    const minus = (100 * sMinus[i]) / tr;
    const sum = plus + minus;
    return Math.abs(plus - minus) / (sum === 0 ? 1 : sum);
  });
  return rmaSeries(dx, len).map((v) => 100 * v);
}

export function classifyTrendStrength(adx: number): XauTrendStrength {
  return adx >= 35 ? 'Strong' : adx >= 20 ? 'Moderately Strong' : 'Weak';
}

/** H1 bias exactly as the Pine script: close > EMA50 > EMA200 bullish, mirror bearish. */
export function computeHtfBias(htf: Candle[]): XauHtfBias {
  if (htf.length < 2) return 'NEUTRAL';
  const ema50 = calculateEMA(htf, 50);
  const ema200 = calculateEMA(htf, 200);
  const close = htf[htf.length - 1].close;
  const e50 = ema50[ema50.length - 1];
  const e200 = ema200[ema200.length - 1];
  if (close > e50 && e50 > e200) return 'BULLISH';
  if (close < e50 && e50 < e200) return 'BEARISH';
  return 'NEUTRAL';
}

function biasSeriesAt(htf: Candle[], htfTfMs: number): (closeMs: number) => XauHtfBias {
  const ema50 = calculateEMA(htf, 50);
  const ema200 = calculateEMA(htf, 200);
  return (closeMs: number) => {
    // Last HTF bar that is fully closed by the time the LTF bar closes.
    let idx = -1;
    for (let i = htf.length - 1; i >= 0; i--) {
      if (htf[i].time + htfTfMs <= closeMs) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return 'NEUTRAL';
    const close = htf[idx].close;
    if (close > ema50[idx] && ema50[idx] > ema200[idx]) return 'BULLISH';
    if (close < ema50[idx] && ema50[idx] < ema200[idx]) return 'BEARISH';
    return 'NEUTRAL';
  };
}

export interface EvaluateXauMasterOptions {
  /** Duration of the execution candles in ms (default M15). */
  tfMs?: number;
  /** Duration of the HTF candles in ms (default H1). */
  htfTfMs?: number;
}

export function evaluateXauMaster(
  candles: Candle[],
  htfCandles: Candle[] = [],
  partial: Partial<XauMasterSettings> = {},
  options: EvaluateXauMasterOptions = {},
): XauMasterResult {
  const s: XauMasterSettings = { ...DEFAULT_XAU_MASTER_SETTINGS, ...partial };
  const n = candles.length;
  if (n < 20) return EMPTY_RESULT;

  const tfMs = options.tfMs ?? 15 * 60_000;
  const htfTfMs = options.htfTfMs ?? 60 * 60_000;
  const biasAt = biasSeriesAt(htfCandles, htfTfMs);
  const htfBias = computeHtfBias(htfCandles);

  // --- ATR (RMA) -> atrHalf; falls back to a shorter length on short histories
  const effAtrLen = Math.max(2, Math.min(s.atrLen, n - 1));
  const atr = rmaSeries(trueRanges(candles), effAtrLen);
  const atrHalfAt = (i: number) => atr[i] * 0.65;

  // --- Rolling highest / lowest (valid once a full window exists)
  const win = Math.min(s.srLength, n);
  const rollHigh = new Array<number>(n).fill(Number.NaN);
  const rollLow = new Array<number>(n).fill(Number.NaN);
  for (let i = win - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - win + 1; k <= i; k++) {
      if (candles[k].high > hi) hi = candles[k].high;
      if (candles[k].low < lo) lo = candles[k].low;
    }
    rollHigh[i] = hi;
    rollLow[i] = lo;
  }

  // --- Target Signal zones (evaluated on the last closed bar)
  const last = n - 1;
  let sellZone: PriceZone | null = null;
  let buyZone: PriceZone | null = null;
  const atrHalfLast = atrHalfAt(last);
  if (Number.isFinite(atrHalfLast) && Number.isFinite(rollHigh[last])) {
    let hiIdx = last;
    let loIdx = last;
    for (let k = last - win + 1; k <= last; k++) {
      if (candles[k].high >= candles[hiIdx].high && candles[k].high === rollHigh[last]) hiIdx = k;
      if (candles[k].low <= candles[loIdx].low && candles[k].low === rollLow[last]) loIdx = k;
    }
    const sellLow = roundPrice(rollHigh[last] - atrHalfLast);
    const sellHigh = roundPrice(rollHigh[last] + atrHalfLast * 0.4);
    const buyLow = roundPrice(rollLow[last] - atrHalfLast * 0.4);
    const buyHigh = roundPrice(rollLow[last] + atrHalfLast);
    sellZone = {
      id: `XM-SELL-${candles[hiIdx].time}`,
      type: 'SnR Resistance',
      side: 'SELL',
      priceLow: sellLow,
      priceHigh: sellHigh,
      midpoint: roundPrice((sellLow + sellHigh) / 2),
      touches: 1,
      originTime: candles[hiIdx].time,
      source: 'Target Signal',
      active: true,
    };
    buyZone = {
      id: `XM-BUY-${candles[loIdx].time}`,
      type: 'SnR Support',
      side: 'BUY',
      priceLow: buyLow,
      priceHigh: buyHigh,
      midpoint: roundPrice((buyLow + buyHigh) / 2),
      touches: 1,
      originTime: candles[loIdx].time,
      source: 'Target Signal',
      active: true,
    };
  }
  const zones = [sellZone, buyZone].filter((z): z is PriceZone => z !== null);

  // --- ADX / Trend Strength
  const adxArr = adxSeries(candles, s.adxLen);
  const adx = Number.isFinite(adxArr[last]) ? adxArr[last] : 0;
  const trendStrength = classifyTrendStrength(adx);

  // --- Internal SMC (i-BoS / i-CHoCH), Area Signals and signals
  const tags: XauStructureTag[] = [];
  const structures: StructureEvent[] = [];
  const areaAll: XauAreaSignal[] = [];
  const signals: XauMasterSignal[] = [];
  const L = s.pivLen;

  if (s.smcEnabled) {
    let lastHigh = Number.NaN;
    let lastHighIdx = -1;
    let lastLow = Number.NaN;
    let lastLowIdx = -1;
    let prevHigh = Number.NaN;
    let prevLow = Number.NaN;
    let trend = 0;

    for (let i = 0; i < n; i++) {
      // A pivot centred at i-L only becomes known once bar i has closed.
      const c = i - L;
      if (c >= L) {
        let isHigh = true;
        let isLow = true;
        for (let k = 1; k <= L; k++) {
          if (!(candles[c].high > candles[c - k].high) || !(candles[c].high >= candles[c + k].high)) isHigh = false;
          if (!(candles[c].low < candles[c - k].low) || !(candles[c].low <= candles[c + k].low)) isLow = false;
        }
        if (isHigh) {
          lastHigh = candles[c].high;
          lastHighIdx = c;
        }
        if (isLow) {
          lastLow = candles[c].low;
          lastLowIdx = c;
        }
      }

      const bar = candles[i];
      const prev = i > 0 ? candles[i - 1] : null;
      const bullBreak = prev !== null && Number.isFinite(lastHigh) && Number.isFinite(prevHigh) && bar.close > lastHigh && prev.close <= prevHigh;
      const bearBreak = prev !== null && Number.isFinite(lastLow) && Number.isFinite(prevLow) && bar.close < lastLow && prev.close >= prevLow;
      const isBullCHoCH = bullBreak && trend === -1;
      const isBullBoS = bullBreak && trend !== -1;
      const isBearCHoCH = bearBreak && trend === 1;
      const isBearBoS = bearBreak && trend !== 1;

      const halfAtr = atrHalfAt(i);
      const nearSupport = Number.isFinite(halfAtr) && Number.isFinite(rollLow[i]) && bar.low <= rollLow[i] + halfAtr * 1.5;
      const nearResistance = Number.isFinite(halfAtr) && Number.isFinite(rollHigh[i]) && bar.high >= rollHigh[i] - halfAtr * 1.5;
      const biasHere = biasAt(bar.time + tfMs);
      const htfBuyOk = !s.useHtfFilter || biasHere !== 'BEARISH';
      const htfSellOk = !s.useHtfFilter || biasHere !== 'BULLISH';

      if (bullBreak && prev) {
        const kind = isBullCHoCH ? 'i-CHoCH' : 'i-BoS';
        tags.push({ type: kind, direction: 'BUY', price: roundPrice(lastHigh), originTime: candles[lastHighIdx].time, breakTime: bar.time, breakIndex: i });
        structures.push({
          id: `XM-${kind}-${bar.time}`,
          type: isBullCHoCH ? 'CHoCH' : 'BOS',
          direction: 'BUY',
          price: roundPrice(lastHigh),
          breakTime: bar.time,
          originTime: candles[lastHighIdx].time,
          candleIndex: i,
        });
        const top = Math.max(prev.open, prev.close);
        const bottom = prev.low;
        areaAll.push({
          id: `XM-AREA-${bar.time}`,
          direction: 'BUY',
          top: roundPrice(top),
          bottom: roundPrice(bottom),
          price: roundPrice((top + bottom) / 2),
          createdTime: bar.time,
          createdIndex: i,
        });
        if (isBullCHoCH || (isBullBoS && nearSupport)) {
          if (htfBuyOk) {
            signals.push({
              id: `XM-BUY-${bar.time}`,
              direction: 'BUY',
              time: bar.time,
              index: i,
              price: bar.close,
              kind: isBullCHoCH ? 'i-CHoCH' : 'i-BoS',
              nearZone: nearSupport,
              areaSignalPrice: areaAll[areaAll.length - 1].price,
              htfBias: biasHere,
              trendStrength: classifyTrendStrength(Number.isFinite(adxArr[i]) ? adxArr[i] : 0),
            });
          }
        }
        trend = 1;
        lastHigh = Number.NaN;
      }

      if (bearBreak && prev) {
        const kind = isBearCHoCH ? 'i-CHoCH' : 'i-BoS';
        tags.push({ type: kind, direction: 'SELL', price: roundPrice(lastLow), originTime: candles[lastLowIdx].time, breakTime: bar.time, breakIndex: i });
        structures.push({
          id: `XM-${kind}-${bar.time}`,
          type: isBearCHoCH ? 'CHoCH' : 'BOS',
          direction: 'SELL',
          price: roundPrice(lastLow),
          breakTime: bar.time,
          originTime: candles[lastLowIdx].time,
          candleIndex: i,
        });
        const top = prev.high;
        const bottom = Math.min(prev.open, prev.close);
        areaAll.push({
          id: `XM-AREA-${bar.time}`,
          direction: 'SELL',
          top: roundPrice(top),
          bottom: roundPrice(bottom),
          price: roundPrice((top + bottom) / 2),
          createdTime: bar.time,
          createdIndex: i,
        });
        if (isBearCHoCH || (isBearBoS && nearResistance)) {
          if (htfSellOk) {
            signals.push({
              id: `XM-SELL-${bar.time}`,
              direction: 'SELL',
              time: bar.time,
              index: i,
              price: bar.close,
              kind: isBearCHoCH ? 'i-CHoCH' : 'i-BoS',
              nearZone: nearResistance,
              areaSignalPrice: areaAll[areaAll.length - 1].price,
              htfBias: biasHere,
              trendStrength: classifyTrendStrength(Number.isFinite(adxArr[i]) ? adxArr[i] : 0),
            });
          }
        }
        trend = -1;
        lastLow = Number.NaN;
      }

      prevHigh = lastHigh;
      prevLow = lastLow;
    }
  }

  // --- Shaded trend channel (linear regression of closes, Pine ta.linreg + ta.stdev)
  let channel: XauChannel | null = null;
  const m = Math.min(s.regLen, n);
  if (m >= 10) {
    const startIdx = n - m;
    let sx = 0;
    let sy = 0;
    let sxy = 0;
    let sxx = 0;
    for (let k = 0; k < m; k++) {
      const y = candles[startIdx + k].close;
      sx += k;
      sy += y;
      sxy += k * y;
      sxx += k * k;
    }
    const denom = m * sxx - sx * sx;
    const slope = denom !== 0 ? (m * sxy - sx * sy) / denom : 0;
    const intercept = (sy - slope * sx) / m;
    const mean = sy / m;
    let varSum = 0;
    for (let k = 0; k < m; k++) varSum += (candles[startIdx + k].close - mean) ** 2;
    const deviation = Math.sqrt(varSum / m) * s.regMult;
    channel = {
      startTime: candles[startIdx].time,
      endTime: candles[last].time,
      startIndex: startIdx,
      endIndex: last,
      midStart: roundPrice(intercept),
      midEnd: roundPrice(intercept + slope * (m - 1)),
      deviation: roundPrice(deviation),
    };
  }

  const areaSignals = areaAll.slice(-s.maxAreaSignals);

  return {
    sellZone,
    buyZone,
    zones,
    structures,
    tags,
    areaSignals,
    channel,
    adx: Math.round(adx * 10) / 10,
    trendStrength,
    htfBias,
    signals,
    latestSignal: signals.length ? signals[signals.length - 1] : null,
    lastBarTime: candles[last].time,
  };
}

/** True once the engine should use this module instead of the legacy SNR zones. */
export function usesXauMaster(config: Pick<EngineConfig, 'zoneEngine'>): boolean {
  return config.zoneEngine === 'xauMaster';
}

type CandlesByTf = Record<TrendTimeframe, Candle[]>;

/** Single entry point for the zone list: Third Eye M5, XAU Master Target Signal, or legacy SNR zones. */
export function resolveZones(candlesByTf: CandlesByTf, price: number, config: EngineConfig): PriceZone[] {
  if (config.zoneEngine === 'thirdEyeM5') {
    const m5Zones = m5AreaZonesToPriceZones(evaluateM5AreaSignal(candlesByTf.M5, candlesByTf.H1));
    if (m5Zones.length > 0) return m5Zones;
    return evaluateXauMaster(candlesByTf.M15, candlesByTf.H1).zones;
  }
  if (usesXauMaster(config)) {
    return evaluateXauMaster(candlesByTf.M15, candlesByTf.H1).zones;
  }
  return detectH1Zones(candlesByTf.H1, price, config, candlesByTf.M15);
}

/** Single entry point for the M15 structure list. */
export function resolveStructures(candlesByTf: CandlesByTf, config: EngineConfig): StructureEvent[] {
  if (usesXauMaster(config)) {
    return evaluateXauMaster(candlesByTf.M15, candlesByTf.H1).structures;
  }
  return detectMarketStructure(candlesByTf.M15);
}

/**
 * Turns the generic confluence result into the XAU Master decision:
 * BUY / SELL only when the Pine rules fire on the bar that just closed and the
 * volatility shield is not blocking; otherwise WAIT. The entry zone becomes the
 * Area Signal box that the breaking candle created.
 */
export function applyXauMasterDecision(ai: AIEngineResult, xm: XauMasterResult, lastBarTime: number): AIEngineResult {
  const signal = xm.signals.find((sig) => sig.time === lastBarTime) ?? null;
  const blocked = Boolean(ai.volatility?.signalBlocked);

  if (!signal || blocked) {
    return {
      ...ai,
      status: 'WAIT',
      candidateDirection: signal?.direction ?? ai.candidateDirection,
      biasSummary: blocked
        ? ai.biasSummary
        : `XAU Master: menunggu i-CHoCH / i-BoS yang disahkan. Trend ${xm.trendStrength} · HTF ${xm.htfBias}.`,
    };
  }

  const area = xm.areaSignals.find((a) => a.createdTime === signal.time) ?? null;
  const entryZone: PriceZone | null = area
    ? {
        id: area.id,
        type: signal.direction === 'BUY' ? 'SnR Support' : 'SnR Resistance',
        side: signal.direction,
        priceLow: area.bottom,
        priceHigh: area.top,
        midpoint: area.price,
        touches: 1,
        originTime: area.createdTime,
        source: 'Area Signal',
        active: true,
      }
    : null;

  const htfAligned = (signal.direction === 'BUY' && signal.htfBias === 'BULLISH') || (signal.direction === 'SELL' && signal.htfBias === 'BEARISH');
  const score = Math.min(
    100,
    60 + (signal.kind === 'i-CHoCH' ? 15 : 8) + (signal.nearZone ? 12 : 0) + (htfAligned ? 8 : 0) + (signal.trendStrength !== 'Weak' ? 5 : 0),
  );

  return {
    ...ai,
    status: signal.direction,
    candidateDirection: signal.direction,
    confluenceScore: score,
    nearestZone: entryZone ?? ai.nearestZone,
    biasSummary: `XAU Master ${signal.direction}: ${signal.kind}${signal.nearZone ? ' di zon Target Signal' : ''} · Area Signal ${signal.areaSignalPrice?.toFixed(2) ?? '-'} · HTF ${signal.htfBias} · Trend ${signal.trendStrength}.`,
  };
}
