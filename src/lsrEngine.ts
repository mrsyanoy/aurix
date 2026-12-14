import { calculateEMA, roundPrice, TF_DURATION_MS } from './engine.ts';
import type {
  Candle,
  ChartTimeframe,
  PriceZone,
  SignalDirection,
  SignalStatus,
  TrendStatus,
} from './engine.ts';

export type LsrConfirmationMode =
  | 'engulfing'
  | 'rejection'
  | 'engulfing_or_rejection'
  | 'reclaim_only';

export type LsrConfirmationType = 'Engulfing' | 'Rejection' | 'Reclaim';
export type LsrLevelSide = 'BSL' | 'SSL';
export type LsrLevelStatus = 'ACTIVE' | 'SWEPT' | 'BROKEN';
export type LsrSetupType = 'SSL Sweep BUY' | 'BSL Sweep SELL' | 'LSR + SNR Confluence';

export interface LsrSettings {
  swingLen: number;
  maxLevels: number;
  confirmationMode: LsrConfirmationMode;
  cooldownBars: number;
  useEMA: boolean;
  emaLen: number;
  useRSI: boolean;
  rsiLen: number;
  rsiBuyMin: number;
  rsiSellMax: number;
  enableBuy: boolean;
  enableSell: boolean;
  showBSL: boolean;
  showSSL: boolean;
  enableSNR: boolean;
  showSNRZones: boolean;
}

export const DEFAULT_LSR_SETTINGS: LsrSettings = {
  swingLen: 8,
  maxLevels: 12,
  confirmationMode: 'engulfing_or_rejection',
  cooldownBars: 5,
  useEMA: false,
  emaLen: 50,
  useRSI: false,
  rsiLen: 14,
  rsiBuyMin: 50,
  rsiSellMax: 50,
  enableBuy: true,
  enableSell: true,
  showBSL: true,
  showSSL: true,
  enableSNR: false,
  showSNRZones: false,
};

export interface LsrLevel {
  id: string;
  side: LsrLevelSide;
  status: LsrLevelStatus;
  price: number;
  pivotIndex: number;
  pivotTime: number;
  createdAtIndex: number;
  createdAtTime: number;
  endedAtIndex?: number;
  endedTime?: number;
}

export interface LsrSignal {
  id: string;
  time: number;
  barIndex: number;
  direction: SignalDirection;
  price: number;
  sweptLevelPrice: number;
  sweptLevelSide: LsrLevelSide;
  confirmationType: LsrConfirmationType;
  setupType: LsrSetupType;
  hasSnrConfluence: boolean;
  matchedZone?: PriceZone;
  matchedZoneLabel?: string;
  confidence: number;
  rsi: number;
  ema: number;
  trend: TrendStatus;
  htfAligned?: boolean;
}

export interface LsrEvaluateOptions {
  timeframe?: ChartTimeframe;
  evalCloseMs?: number;
  htfTrend?: TrendStatus;
  snrZones?: PriceZone[];
  symbol?: string;
}

export interface LsrResult {
  activeBSL: LsrLevel[];
  activeSSL: LsrLevel[];
  sweptLevels: LsrLevel[];
  brokenLevels: LsrLevel[];
  allLevels: LsrLevel[];
  signals: LsrSignal[];
  latestSignal: LsrSignal | null;
  status: SignalStatus;
  activeBslCount: number;
  activeSslCount: number;
  trend: TrendStatus;
  ema: number;
  rsi: number;
  snrLayerOn: boolean;
  lastClosedBarTime: number | null;
}

const VALID_CONFIRMATION_MODES: readonly LsrConfirmationMode[] = [
  'engulfing',
  'rejection',
  'engulfing_or_rejection',
  'reclaim_only',
];

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function mergeLsrSettings(partial?: Partial<LsrSettings> | null): LsrSettings {
  if (!partial || typeof partial !== 'object') {
    return { ...DEFAULT_LSR_SETTINGS };
  }
  const confirmationMode = VALID_CONFIRMATION_MODES.includes(
    partial.confirmationMode as LsrConfirmationMode,
  )
    ? (partial.confirmationMode as LsrConfirmationMode)
    : DEFAULT_LSR_SETTINGS.confirmationMode;

  return {
    swingLen: clampInt(partial.swingLen, DEFAULT_LSR_SETTINGS.swingLen, 2, 50),
    maxLevels: clampInt(partial.maxLevels, DEFAULT_LSR_SETTINGS.maxLevels, 1, 50),
    confirmationMode,
    cooldownBars: clampInt(partial.cooldownBars, DEFAULT_LSR_SETTINGS.cooldownBars, 0, 100),
    useEMA: typeof partial.useEMA === 'boolean' ? partial.useEMA : DEFAULT_LSR_SETTINGS.useEMA,
    emaLen: clampInt(partial.emaLen, DEFAULT_LSR_SETTINGS.emaLen, 5, 400),
    useRSI: typeof partial.useRSI === 'boolean' ? partial.useRSI : DEFAULT_LSR_SETTINGS.useRSI,
    rsiLen: clampInt(partial.rsiLen, DEFAULT_LSR_SETTINGS.rsiLen, 2, 100),
    rsiBuyMin: clampNum(partial.rsiBuyMin, DEFAULT_LSR_SETTINGS.rsiBuyMin, 0, 100),
    rsiSellMax: clampNum(partial.rsiSellMax, DEFAULT_LSR_SETTINGS.rsiSellMax, 0, 100),
    enableBuy:
      typeof partial.enableBuy === 'boolean' ? partial.enableBuy : DEFAULT_LSR_SETTINGS.enableBuy,
    enableSell:
      typeof partial.enableSell === 'boolean'
        ? partial.enableSell
        : DEFAULT_LSR_SETTINGS.enableSell,
    showBSL: typeof partial.showBSL === 'boolean' ? partial.showBSL : DEFAULT_LSR_SETTINGS.showBSL,
    showSSL: typeof partial.showSSL === 'boolean' ? partial.showSSL : DEFAULT_LSR_SETTINGS.showSSL,
    enableSNR:
      typeof partial.enableSNR === 'boolean' ? partial.enableSNR : DEFAULT_LSR_SETTINGS.enableSNR,
    showSNRZones:
      typeof partial.showSNRZones === 'boolean'
        ? partial.showSNRZones
        : DEFAULT_LSR_SETTINGS.showSNRZones,
  };
}

/**
 * Standard Wilder's RSI series aligned 1:1 with the input candles array.
 * Returns 50 for warmup bars (index < period) when insufficient history exists.
 */
export function calculateRSI(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  if (n === 0) return [];
  const p = Math.max(1, Math.round(period));
  const rsi = new Array<number>(n).fill(50);
  if (n <= p) return rsi;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;
  rsi[p] = avgLoss === 0 ? 100 : Math.round((100 - 100 / (1 + avgGain / avgLoss)) * 10) / 10;

  for (let i = p + 1; i < n; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    if (avgLoss === 0) {
      rsi[i] = avgGain === 0 ? 50 : 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = Math.round((100 - 100 / (1 + rs)) * 10) / 10;
    }
  }

  return rsi;
}

function classifyTrend(close: number, ema: number, rsi: number): TrendStatus {
  if (close > ema && rsi >= 50) return 'BULL';
  if (close < ema && rsi <= 50) return 'BEAR';
  return 'RANGE';
}

function detectConfirmation(
  direction: SignalDirection,
  bar: Candle,
  prev: Candle | undefined,
  mode: LsrConfirmationMode,
): LsrConfirmationType | null {
  const isBullEngulfing =
    prev !== undefined &&
    bar.close > bar.open &&
    prev.close < prev.open &&
    bar.open <= prev.close &&
    bar.close >= prev.open;

  const isBearEngulfing =
    prev !== undefined &&
    bar.close < bar.open &&
    prev.close > prev.open &&
    bar.open >= prev.close &&
    bar.close <= prev.open;

  const bullBody = bar.close - bar.open;
  const lowerWick = Math.min(bar.open, bar.close) - bar.low;
  const isBullRejection = bar.close > bar.open && bullBody > 0 && lowerWick >= bullBody * 1.5;

  const bearBody = bar.open - bar.close;
  const upperWick = bar.high - Math.max(bar.open, bar.close);
  const isBearRejection = bar.close < bar.open && bearBody > 0 && upperWick >= bearBody * 1.5;

  const isEngulfing = direction === 'BUY' ? isBullEngulfing : isBearEngulfing;
  const isRejection = direction === 'BUY' ? isBullRejection : isBearRejection;

  switch (mode) {
    case 'engulfing':
      return isEngulfing ? 'Engulfing' : null;
    case 'rejection':
      return isRejection ? 'Rejection' : null;
    case 'engulfing_or_rejection':
      if (isEngulfing) return 'Engulfing';
      if (isRejection) return 'Rejection';
      return null;
    case 'reclaim_only':
      return 'Reclaim';
  }
}

function isNasSymbol(symbol?: string): boolean {
  if (!symbol) return false;
  const s = symbol.toUpperCase();
  return s.includes('NAS') || s.includes('US100') || s.includes('NDX') || s.includes('USTEC');
}

function findMatchingSnrZone(
  direction: SignalDirection,
  bar: Candle,
  sweptLevelPrice: number,
  zones: PriceZone[] | undefined,
  symbol?: string,
): PriceZone | undefined {
  if (!zones || zones.length === 0) return undefined;
  const minTol = isNasSymbol(symbol) ? 15 : 2.5;

  let best: PriceZone | undefined;
  let bestDist = Infinity;

  for (const zone of zones) {
    if (!zone.active || zone.side !== direction) continue;
    const zoneHeight = Math.max(0, zone.priceHigh - zone.priceLow);
    const tol = Math.max(zoneHeight * 0.5, minTol);

    const overlaps =
      direction === 'BUY'
        ? bar.low <= zone.priceHigh + tol && Math.max(bar.close, sweptLevelPrice) >= zone.priceLow - tol
        : bar.high >= zone.priceLow - tol && Math.min(bar.close, sweptLevelPrice) <= zone.priceHigh + tol;

    if (!overlaps) continue;
    const dist = Math.abs(sweptLevelPrice - zone.midpoint);
    if (dist < bestDist) {
      bestDist = dist;
      best = zone;
    }
  }

  return best;
}

function computeConfidence(
  direction: SignalDirection,
  confirmationType: LsrConfirmationType,
  barClose: number,
  barEma: number,
  barRsi: number,
  htfTrend: TrendStatus | undefined,
  hasSnrConfluence: boolean,
): number {
  let score = 55;
  if (confirmationType === 'Engulfing') score += 12;
  else if (confirmationType === 'Rejection') score += 10;
  else score += 4;

  const emaAligned = direction === 'BUY' ? barClose > barEma : barClose < barEma;
  if (emaAligned) score += 8;

  const rsiFavorable = direction === 'BUY' ? barRsi >= 50 : barRsi <= 50;
  if (rsiFavorable) score += 5;

  if (htfTrend && htfTrend === directionToTrend(direction)) {
    score += 5;
  }

  if (hasSnrConfluence) {
    score += 15;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

function directionToTrend(direction: SignalDirection): TrendStatus {
  return direction === 'BUY' ? 'BULL' : 'BEAR';
}

function isConfirmedSwingHigh(candles: Candle[], p: number, swingLen: number): boolean {
  const high = candles[p].high;
  for (let j = p - swingLen; j < p; j++) {
    if (candles[j].high >= high) return false;
  }
  for (let j = p + 1; j <= p + swingLen; j++) {
    if (candles[j].high > high) return false;
  }
  return true;
}

function isConfirmedSwingLow(candles: Candle[], p: number, swingLen: number): boolean {
  const low = candles[p].low;
  for (let j = p - swingLen; j < p; j++) {
    if (candles[j].low <= low) return false;
  }
  for (let j = p + 1; j <= p + swingLen; j++) {
    if (candles[j].low < low) return false;
  }
  return true;
}

/**
 * Evaluates Liquidity Sweep Reversal (BSL/SSL Sweep) strictly on closed candles.
 * Non-repainting: confirmed pivots only activate after `swingLen` right-side bars close,
 * and breaks/sweeps are evaluated solely on candle close.
 */
export function evaluateLSR(
  candles: Candle[],
  settings?: Partial<LsrSettings>,
  options?: LsrEvaluateOptions,
): LsrResult {
  const cfg = mergeLsrSettings(settings);
  const tf: ChartTimeframe = options?.timeframe ?? 'M15';
  const tfMs = TF_DURATION_MS[tf] ?? TF_DURATION_MS.M15;
  const evalCloseMs = options?.evalCloseMs;

  const closed: Candle[] =
    typeof evalCloseMs === 'number' && Number.isFinite(evalCloseMs)
      ? candles.filter((c) => c.time + tfMs <= evalCloseMs)
      : candles.slice();

  if (closed.length === 0) {
    return {
      activeBSL: [],
      activeSSL: [],
      sweptLevels: [],
      brokenLevels: [],
      allLevels: [],
      signals: [],
      latestSignal: null,
      status: 'WAIT',
      activeBslCount: 0,
      activeSslCount: 0,
      trend: 'RANGE',
      ema: 0,
      rsi: 50,
      snrLayerOn: cfg.enableSNR,
      lastClosedBarTime: null,
    };
  }

  const emaSeries = calculateEMA(closed, cfg.emaLen);
  const rsiSeries = calculateRSI(closed, cfg.rsiLen);

  const activeBSL: LsrLevel[] = [];
  const activeSSL: LsrLevel[] = [];
  const sweptLevels: LsrLevel[] = [];
  const brokenLevels: LsrLevel[] = [];
  const allLevels: LsrLevel[] = [];
  const signals: LsrSignal[] = [];

  let lastSignalIdx = -1;

  for (let i = 0; i < closed.length; i++) {
    const bar = closed[i];
    const prev = i > 0 ? closed[i - 1] : undefined;
    const barEma = emaSeries[i];
    const barRsi = rsiSeries[i];
    const barTrend = classifyTrend(bar.close, barEma, barRsi);

    // 1. Evaluate existing active BSL levels against bar close (sweep vs clean break)
    let sweptBsl: LsrLevel | null = null;
    for (let k = activeBSL.length - 1; k >= 0; k--) {
      const lvl = activeBSL[k];
      if (bar.close >= lvl.price) {
        lvl.status = 'BROKEN';
        lvl.endedAtIndex = i;
        lvl.endedTime = bar.time;
        brokenLevels.push(lvl);
        activeBSL.splice(k, 1);
      } else if (bar.high > lvl.price && bar.close < lvl.price) {
        lvl.status = 'SWEPT';
        lvl.endedAtIndex = i;
        lvl.endedTime = bar.time;
        sweptLevels.push(lvl);
        activeBSL.splice(k, 1);
        if (!sweptBsl || lvl.price > sweptBsl.price) {
          sweptBsl = lvl;
        }
      }
    }

    // 2. Evaluate existing active SSL levels against bar close (sweep vs clean break)
    let sweptSsl: LsrLevel | null = null;
    for (let k = activeSSL.length - 1; k >= 0; k--) {
      const lvl = activeSSL[k];
      if (bar.close <= lvl.price) {
        lvl.status = 'BROKEN';
        lvl.endedAtIndex = i;
        lvl.endedTime = bar.time;
        brokenLevels.push(lvl);
        activeSSL.splice(k, 1);
      } else if (bar.low < lvl.price && bar.close > lvl.price) {
        lvl.status = 'SWEPT';
        lvl.endedAtIndex = i;
        lvl.endedTime = bar.time;
        sweptLevels.push(lvl);
        activeSSL.splice(k, 1);
        if (!sweptSsl || lvl.price < sweptSsl.price) {
          sweptSsl = lvl;
        }
      }
    }

    // 3. Evaluate entry confirmation for swept levels on this closed bar
    const candidates: Array<{ direction: SignalDirection; level: LsrLevel }> = [];
    if (sweptSsl && cfg.enableBuy) {
      candidates.push({ direction: 'BUY', level: sweptSsl });
    }
    if (sweptBsl && cfg.enableSell) {
      candidates.push({ direction: 'SELL', level: sweptBsl });
    }

    const inCooldown = lastSignalIdx >= 0 && i - lastSignalIdx < cfg.cooldownBars;
    if (!inCooldown && candidates.length > 0) {
      // Pick the first valid confirmed candidate on this bar
      for (const candidate of candidates) {
        const { direction, level } = candidate;
        const confirmationType = detectConfirmation(direction, bar, prev, cfg.confirmationMode);
        if (!confirmationType) continue;

        if (cfg.useEMA) {
          if (direction === 'BUY' && !(bar.close > barEma)) continue;
          if (direction === 'SELL' && !(bar.close < barEma)) continue;
        }

        if (cfg.useRSI) {
          if (direction === 'BUY' && !(barRsi >= cfg.rsiBuyMin)) continue;
          if (direction === 'SELL' && !(barRsi <= cfg.rsiSellMax)) continue;
        }

        const matchedZone = cfg.enableSNR
          ? findMatchingSnrZone(direction, bar, level.price, options?.snrZones, options?.symbol)
          : undefined;
        const hasSnrConfluence = matchedZone !== undefined;

        const setupType: LsrSetupType = hasSnrConfluence
          ? 'LSR + SNR Confluence'
          : direction === 'BUY'
            ? 'SSL Sweep BUY'
            : 'BSL Sweep SELL';

        const confidence = computeConfidence(
          direction,
          confirmationType,
          bar.close,
          barEma,
          barRsi,
          options?.htfTrend,
          hasSnrConfluence,
        );

        const htfAligned =
          options?.htfTrend !== undefined
            ? options.htfTrend === directionToTrend(direction)
            : undefined;

        signals.push({
          id: `LSR-${direction}-${bar.time}`,
          time: bar.time,
          barIndex: i,
          direction,
          price: roundPrice(bar.close),
          sweptLevelPrice: roundPrice(level.price),
          sweptLevelSide: level.side,
          confirmationType,
          setupType,
          hasSnrConfluence,
          matchedZone,
          matchedZoneLabel: matchedZone ? matchedZone.type : undefined,
          confidence,
          rsi: barRsi,
          ema: roundPrice(barEma),
          trend: barTrend,
          htfAligned,
        });
        lastSignalIdx = i;
        break;
      }
    }

    // 4. Register newly confirmed pivots at p = i - swingLen (active on subsequent bars only)
    if (i >= cfg.swingLen * 2) {
      const p = i - cfg.swingLen;
      const pivotBar = closed[p];

      if (isConfirmedSwingHigh(closed, p, cfg.swingLen)) {
        const bsl: LsrLevel = {
          id: `BSL-${pivotBar.time}`,
          side: 'BSL',
          status: 'ACTIVE',
          price: roundPrice(pivotBar.high),
          pivotIndex: p,
          pivotTime: pivotBar.time,
          createdAtIndex: i,
          createdAtTime: bar.time,
        };
        activeBSL.push(bsl);
        allLevels.push(bsl);
        while (activeBSL.length > cfg.maxLevels) {
          activeBSL.shift();
        }
      }

      if (isConfirmedSwingLow(closed, p, cfg.swingLen)) {
        const ssl: LsrLevel = {
          id: `SSL-${pivotBar.time}`,
          side: 'SSL',
          status: 'ACTIVE',
          price: roundPrice(pivotBar.low),
          pivotIndex: p,
          pivotTime: pivotBar.time,
          createdAtIndex: i,
          createdAtTime: bar.time,
        };
        activeSSL.push(ssl);
        allLevels.push(ssl);
        while (activeSSL.length > cfg.maxLevels) {
          activeSSL.shift();
        }
      }
    }
  }

  const lastIdx = closed.length - 1;
  const lastBar = closed[lastIdx];
  const lastEma = roundPrice(emaSeries[lastIdx]);
  const lastRsi = rsiSeries[lastIdx];
  const lastTrend = classifyTrend(lastBar.close, emaSeries[lastIdx], lastRsi);
  const latestSignal = signals.length > 0 ? signals[signals.length - 1] : null;
  const status: SignalStatus =
    latestSignal && latestSignal.barIndex === lastIdx ? latestSignal.direction : 'WAIT';

  return {
    activeBSL,
    activeSSL,
    sweptLevels,
    brokenLevels,
    allLevels,
    signals,
    latestSignal,
    status,
    activeBslCount: activeBSL.length,
    activeSslCount: activeSSL.length,
    trend: lastTrend,
    ema: lastEma,
    rsi: lastRsi,
    snrLayerOn: cfg.enableSNR,
    lastClosedBarTime: lastBar.time,
  };
}
