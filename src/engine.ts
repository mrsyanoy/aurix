export type ChartTimeframe = 'M5' | 'M15' | 'M30' | 'H1' | 'H4';
export type TrendTimeframe = 'M5' | 'M15' | 'M30' | 'H1' | 'H4';
export type TrendStatus = 'BULL' | 'BEAR' | 'RANGE';
export type SignalStatus = 'WAIT' | 'BUY' | 'SELL';
export type SignalDirection = 'BUY' | 'SELL';
export type ZoneType = 'SnR Support' | 'SnR Resistance' | 'RBS' | 'SBR';
export type StructureType = 'BOS' | 'CHoCH';
export type BreakoutType = 'SBO' | 'RBO';
export type SignalOutcome = 'TP1 Hit' | 'TP2 Hit' | 'TP3 Hit' | 'Breakeven' | 'Stop Loss';
export type HistoryPeriodFilter = 'Hari' | 'Minggu' | 'Bulan' | 'Semua';
export type VolatilityRegime = 'NORMAL' | 'HIGH_VOLATILITY' | 'WHIPSAW' | 'MONDAY_OPEN' | 'MARKET_CLOSED';

export interface XauMarketStatus {
  isOpen: boolean;
  reasonBm: string;
  reasonEn: string;
}

const NY_PARTS_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  hour12: false,
});

/**
 * Official CME/Spot XAU/USD market hours in America/New_York (auto-adjusts for US DST):
 * Closed Friday 17:00 ET through Sunday 18:00 ET (Saturday ~05:00/06:00 MYT to Monday ~06:00/07:00 MYT).
 */
export function getXauMarketStatus(nowUtcMs: number): XauMarketStatus {
  let weekday = '';
  let hour = 0;
  try {
    const parts = NY_PARTS_FMT.formatToParts(new Date(nowUtcMs));
    for (const p of parts) {
      if (p.type === 'weekday') weekday = p.value;
      else if (p.type === 'hour') hour = Number(p.value) % 24;
    }
  } catch {
    // Fallback to MYT (UTC+8): Saturday 06:00 -> Monday 06:00
    const myt = toMytDate(nowUtcMs);
    const d = myt.getUTCDay();
    const h = myt.getUTCHours();
    const closedFallback = (d === 6 && h >= 6) || d === 0 || (d === 1 && h < 6);
    if (closedFallback) {
      return {
        isOpen: false,
        reasonBm: 'Pasaran XAU/USD tutup hujung minggu (Sabtu–Ahad). Enjin dijeda automatik sehingga Isnin.',
        reasonEn: 'XAU/USD market is closed for the weekend (Sat–Sun). Engine is automatically paused until Monday.',
      };
    }
    return { isOpen: true, reasonBm: 'Pasaran XAU/USD dibuka.', reasonEn: 'XAU/USD market is open.' };
  }

  const closed =
    (weekday === 'Fri' && hour >= 17) ||
    weekday === 'Sat' ||
    (weekday === 'Sun' && hour < 18);

  if (closed) {
    return {
      isOpen: false,
      reasonBm: 'Pasaran XAU/USD tutup hujung minggu (Jumaat 17:00 ET – Ahad 18:00 ET). Signal & settlement dijeda automatik.',
      reasonEn: 'XAU/USD market is closed for the weekend (Fri 17:00 ET – Sun 18:00 ET). Signals & settlement are paused automatically.',
    };
  }
  return { isOpen: true, reasonBm: 'Pasaran XAU/USD dibuka.', reasonEn: 'XAU/USD market is open.' };
}

export function isXauMarketOpen(nowUtcMs: number): boolean {
  return getXauMarketStatus(nowUtcMs).isOpen;
}

export interface VolatilityShield {
  regime: VolatilityRegime;
  atr14: number;
  baselineAtr: number;
  atrRatio: number;
  defenseMode: boolean;
  mondayCooldown: boolean;
  whipsawDetected: boolean;
  signalBlocked: boolean;
  recommendedSlPips: number;
  lotScale: number;
  label: string;
  reason: string;
}

export interface Candle {
  time: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PriceZone {
  id: string;
  type: ZoneType;
  side: SignalDirection; // BUY = Blue, SELL = Red
  priceLow: number;
  priceHigh: number;
  midpoint: number;
  touches: number;
  originTime: number;
  source: 'H1 Swing' | 'H1 Base S/D' | 'Target Signal' | 'Area Signal';
  active: boolean;
}

export interface StructureEvent {
  id: string;
  type: StructureType;
  direction: SignalDirection;
  price: number;
  breakTime: number;
  originTime: number;
  candleIndex: number;
}

export interface BreakoutMarker {
  id: string;
  type: BreakoutType; // SBO = Support Breakout (orange down), RBO = Resistance Breakout (green up)
  time: number;
  price: number;
  candleIndex: number;
}

export interface ChartEntryMarker {
  id: string;
  time: number;
  price: number;
  direction: SignalDirection;
  label: string;
  score: number;
}

export interface MTFStatus {
  timeframe: TrendTimeframe;
  status: TrendStatus;
  tfScore: number; // Signed score (-10 to +10)
  structureLabel: 'HH/HL' | 'LH/LL' | 'RANGE';
  ema20: number;
  ema50: number;
  atr14: number;
  rsi14: number;
  adx14: number;
  nearestS: number;
  nearestR: number;
  slope: number;
  reasons: string[];
}

export interface ConfluenceFactor {
  label: string;
  passed: boolean;
  points: number;
  maxPoints: number;
  detail: string;
}

export interface CandlePatternSignal {
  name: 'Bullish engulfing' | 'Bearish engulfing' | 'Bullish pin bar' | 'Bearish pin bar';
  direction: SignalDirection;
  timeframe: 'M15';
  candleTime: number;
}

export interface AIEngineResult {
  status: SignalStatus;
  candidateDirection: SignalDirection | null;
  confluenceScore: number; // 0 - 100
  threshold: number;
  biasSummary: string;
  alignmentBadge: 'SELARI' | 'CAMPURAN';
  alignmentHeadline: string;
  nearestZone: PriceZone | null;
  nearestBuyZone: PriceZone | null;
  nearestSellZone: PriceZone | null;
  distanceToNearestZonePips: number;
  distanceToBuyZonePips: number;
  distanceToSellZonePips: number;
  checks: {
    zoneRetest: boolean;
    directionalStructureBreak: boolean;
    mtfBiasAligned: boolean;
  };
  factors: ConfluenceFactor[];
  volatility?: VolatilityShield;
  m15CloseTime: number;
  m15ClosePrice: number;
}

export interface TradeLevels {
  direction: SignalDirection;
  isPreview: boolean;
  entryPrice: number;
  slPrice: number;
  slPips: number;
  lotScale?: number;
  tp1Price: number;
  tp1Pips: number;
  tp2Price: number;
  tp2Pips: number;
  tp3Price: number;
  tp3Pips: number;
  beTriggerPrice?: number;
  beTriggerPips?: number;
  usdPerPip: number;
}

export interface KillzoneWindow {
  id: 'asia' | 'london' | 'newyork';
  shortTag: 'ASIA' | 'LDN' | 'US';
  name: 'Asia' | 'London' | 'New York';
  startHour: number; // MYT 24h
  endHour: number; // MYT 24h (24 = 00:00)
  label: string;
  isActive: boolean;
}

export interface SignalRecord {
  id: string;
  direction: SignalDirection;
  timestampMs: number;
  entryPrice: number;
  zoneLabel: ZoneType;
  structureLabel: StructureType;
  confluenceScore: number;
  levels?: TradeLevels;
  closedAtMs?: number;
  publishedAtMs?: number;
  zoneLow?: number;
  zoneHigh?: number;
  outcome: SignalOutcome;
  pips: number;
  session: 'Asia' | 'London' | 'New York' | 'Off-Session';
}

export interface PerformanceMetrics {
  winRate: number;
  totalSignals: number;
  netPips: number;
  tpHitCount: number;
  breakevenCount: number;
  stopLossCount: number;
  tpHitPct: number;
  breakevenPct: number;
  stopLossPct: number;
}

export interface EngineConfig {
  zoneWidthPips: number; // Default 30
  usdPerPip: number; // Default 0.10
  confluenceThreshold: number; // Default 60
  /** 'legacy' = SNR Klasik zones. 'xauMaster' = XAU Master Confluence. 'thirdEyeM5' = Third Eye M5 OB Retest. */
  zoneEngine?: 'legacy' | 'xauMaster' | 'thirdEyeM5';
  brokerOffsetUsd: number;
  slPips: number; // Fixed 60
  tp1Pips: number; // Fixed 30
  tp2Pips: number; // Fixed 60
  tp3Pips: number; // Fixed 100
  /** Pips in profit required before moving SL to Breakeven (entryPrice). Default 45. */
  beTriggerPips?: number;
}

export interface FeedSnapshot {
  symbol: string;
  isDemo: boolean;
  providerName: string;
  lastPrice: number;
  bid: number;
  ask: number;
  dailyOpen: number;
  updatedAtMs: number;
  basisOffsetUsd: number;
  candlesByTf: Record<TrendTimeframe, Candle[]>;
}

export interface IPriceFeedProvider {
  readonly id: string;
  readonly name: string;
  readonly isDemo: boolean;
  getSnapshot(): FeedSnapshot;
  stepTick(): FeedSnapshot;
  stepM15CandleClose(): FeedSnapshot;
  reset(): FeedSnapshot;
}

export const DEFAULT_CONFIG: EngineConfig = {
  zoneWidthPips: 30,
  usdPerPip: 0.1,
  confluenceThreshold: 60,
  brokerOffsetUsd: 0,
  slPips: 60,
  tp1Pips: 30,
  tp2Pips: 60,
  tp3Pips: 100,
  beTriggerPips: 45,
};

/** Live configuration: XAU Master Confluence zones, structure and signals. Rollback = use DEFAULT_CONFIG. */
export const XAU_MASTER_CONFIG: EngineConfig = { ...DEFAULT_CONFIG, zoneEngine: 'xauMaster' };

/** Primary XAUUSD live configuration: Third Eye M5 Area Signal (OB Retest + Rejection, 1:1 BE / 1:2 TP2). */
export const THIRD_EYE_M5_CONFIG: EngineConfig = { ...DEFAULT_CONFIG, zoneEngine: 'thirdEyeM5' };

export const KILLZONE_DEFINITIONS: Omit<KillzoneWindow, 'isActive'>[] = [
  { id: 'asia' as const, shortTag: 'ASIA' as const, name: 'Asia', startHour: 8, endHour: 11, label: '08:00–11:00 MYT' },
  { id: 'london' as const, shortTag: 'LDN' as const, name: 'London', startHour: 15, endHour: 18, label: '15:00–18:00 MYT' },
  { id: 'newyork' as const, shortTag: 'US' as const, name: 'New York', startHour: 21, endHour: 24, label: '21:00–00:00 MYT' },
];

export const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function toMytDate(utcMs: number): Date {
  return new Date(utcMs + MYT_OFFSET_MS);
}

export function roundPrice(val: number): number {
  return Math.round(val * 100) / 100;
}

export function getSignalGrade(score: number): 'A+' | 'A' | 'B' {
  if (score >= 80) return 'A+';
  if (score >= 70) return 'A';
  return 'B';
}

export function formatZoneBadgeLabel(z: PriceZone): string {
  if (z.source === 'Target Signal') return z.side === 'SELL' ? 'Target Signal SELL' : 'Target Signal BUY';
  if (z.source === 'Area Signal') return 'Area Signal';
  if (z.type === 'SBR') return `SBR · S→R`;
  if (z.type === 'RBS') return `RBS · R→S`;
  return `${z.type} ×${z.touches}`;
}

export const TF_DURATION_MS: Record<TrendTimeframe, number> = {
  M5: 5 * 60 * 1000,
  M15: 15 * 60 * 1000,
  M30: 30 * 60 * 1000,
  H1: 60 * 60 * 1000,
  H4: 240 * 60 * 1000,
};

export const BINANCE_INTERVAL_MAP: Record<TrendTimeframe, string> = {
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H4: '4h',
};

export function aggregateCandles(m5Candles: Candle[], targetTf: TrendTimeframe): Candle[] {
  const stepMs = TF_DURATION_MS[targetTf];
  const buckets = new Map<number, Candle>();

  for (const c of m5Candles) {
    const bucketTime = Math.floor(c.time / stepMs) * stepMs;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

// Confluence scoring and performance metrics
export function calculateEMA(candles: Candle[], period = 20): number[] {
  if (candles.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [candles[0].close];
  for (let i = 1; i < candles.length; i++) {
    ema.push(candles[i].close * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

export function calculateRSI(candles: Candle[], period = 14): number {
  if (candles.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Math.round((100 - 100 / (1 + rs)) * 10) / 10;
}

export function calculateATR(candles: Candle[], period = 14): number {
  if (candles.length <= period) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i];
  atr /= period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return roundPrice(atr);
}

export function calculateMACD(candles: Candle[]): {
  hist: number;
  prevHist: number;
  macd: number;
} {
  if (candles.length < 30) return { hist: 0, prevHist: 0, macd: 0 };
  const ema12 = calculateEMA(candles, 12);
  const ema26 = calculateEMA(candles, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const k = 2 / (9 + 1);
  const sigLine: number[] = [macdLine[0]];
  for (let i = 1; i < macdLine.length; i++) {
    sigLine.push(macdLine[i] * k + sigLine[i - 1] * (1 - k));
  }
  const n = macdLine.length - 1;
  return {
    macd: macdLine[n],
    hist: macdLine[n] - sigLine[n],
    prevHist: macdLine[n - 1] - sigLine[n - 1],
  };
}

export function calculateADX(candles: Candle[], period = 14): number {
  if (candles.length < period * 2 + 2) return 18;
  const trs: number[] = [];
  const plusDMs: number[] = [];
  const minusDMs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const up = cur.high - prev.high;
    const down = prev.low - cur.low;
    plusDMs.push(up > down && up > 0 ? up : 0);
    minusDMs.push(down > up && down > 0 ? down : 0);
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }
  let smTR = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 0; i < period; i++) {
    smTR += trs[i];
    smPlus += plusDMs[i];
    smMinus += minusDMs[i];
  }
  const dxs: number[] = [];
  for (let i = period; i < trs.length; i++) {
    smTR = smTR - smTR / period + trs[i];
    smPlus = smPlus - smPlus / period + plusDMs[i];
    smMinus = smMinus - smMinus / period + minusDMs[i];
    const pdi = smTR > 0 ? (100 * smPlus) / smTR : 0;
    const mdi = smTR > 0 ? (100 * smMinus) / smTR : 0;
    const sum = pdi + mdi;
    dxs.push(sum > 0 ? (100 * Math.abs(pdi - mdi)) / sum : 0);
  }
  if (dxs.length < period) return 20;
  let adx = 0;
  for (let i = 0; i < period; i++) adx += dxs[i];
  adx /= period;
  for (let i = period; i < dxs.length; i++) {
    adx = (adx * (period - 1) + dxs[i]) / period;
  }
  return Math.round(adx * 10) / 10;
}

/**
 * Full per-timeframe technical analysis (signed score, HH/HL vs LH/LL,
 * EMA20/EMA50, ATR, RSI, MACD, ADX, local S/R, and Malay bullet reasons).
 */
export function computeTrendForCandles(candles: Candle[], timeframe: TrendTimeframe): MTFStatus {
  if (candles.length < 15) {
    const p = candles[candles.length - 1]?.close ?? 0;
    return {
      timeframe,
      status: 'RANGE',
      tfScore: 0,
      structureLabel: 'RANGE',
      ema20: p,
      ema50: p,
      atr14: 0,
      rsi14: 50,
      adx14: 15,
      nearestS: p,
      nearestR: p,
      slope: 0,
      reasons: ['Data lilin belum mencukupi untuk analisis penuh.'],
    };
  }

  const ema20Arr = calculateEMA(candles, 20);
  const ema50Arr = calculateEMA(candles, Math.min(50, candles.length - 1));
  const lastIdx = candles.length - 1;
  const lastClose = candles[lastIdx].close;
  const ema20 = roundPrice(ema20Arr[lastIdx]);
  const ema50 = roundPrice(ema50Arr[lastIdx]);
  const prevEma50 = ema50Arr[Math.max(0, lastIdx - 5)];
  const ema50Slope = ema50 - prevEma50;
  const ema20Slope = ema20Arr[lastIdx] - ema20Arr[Math.max(0, lastIdx - 5)];

  const rsi14 = calculateRSI(candles, 14);
  const atr14 = calculateATR(candles, 14);
  const adx14 = calculateADX(candles, 14);
  const macd = calculateMACD(candles);

  // Recent swing HH/HL vs LH/LL detection
  const recent = candles.slice(-24);
  const firstHalf = recent.slice(0, 12);
  const secondHalf = recent.slice(12);
  const h1 = Math.max(...firstHalf.map((c) => c.high));
  const l1 = Math.min(...firstHalf.map((c) => c.low));
  const h2 = Math.max(...secondHalf.map((c) => c.high));
  const l2 = Math.min(...secondHalf.map((c) => c.low));

  let structureLabel: 'HH/HL' | 'LH/LL' | 'RANGE' = 'RANGE';
  let tfScore = 0;
  const reasons: string[] = [];

  if (h2 > h1 && l2 > l1) {
    structureLabel = 'HH/HL';
    tfScore += 2;
    reasons.push('Struktur HH/HL (naik)');
  } else if (h2 < h1 && l2 < l1) {
    structureLabel = 'LH/LL';
    tfScore -= 2;
    reasons.push('Struktur LH/LL (turun)');
  } else {
    reasons.push('Struktur konsolidasi (RANGE)');
  }

  // EMA20 / EMA50 alignment
  if (lastClose > ema20 && ema20 > ema50) {
    tfScore += 3;
    reasons.push('Harga > EMA20 > EMA50');
  } else if (lastClose < ema20 && ema20 < ema50) {
    tfScore -= 3;
    reasons.push('Harga < EMA20 < EMA50');
  } else if (lastClose > ema50) {
    tfScore += 1;
    reasons.push('Harga di atas EMA50 (bercampur dengan EMA20)');
  } else {
    tfScore -= 1;
    reasons.push('Harga di bawah EMA50 (bercampur dengan EMA20)');
  }

  // EMA50 slope
  if (ema50Slope > 0.25) {
    tfScore += 1;
    reasons.push('EMA50 sedang naik');
  } else if (ema50Slope < -0.25) {
    tfScore -= 1;
    reasons.push('EMA50 sedang turun');
  } else {
    reasons.push('EMA50 mendatar');
  }

  // MACD momentum
  if (macd.hist >= 0) {
    if (macd.hist >= macd.prevHist) {
      tfScore += 2;
      reasons.push('MACD positif & menguat');
    } else {
      tfScore += 1;
      reasons.push('MACD positif tapi melemah');
    }
  } else {
    if (macd.hist <= macd.prevHist) {
      tfScore -= 2;
      reasons.push('MACD negatif & menguat');
    } else {
      tfScore -= 1;
      reasons.push('MACD negatif tapi melemah');
    }
  }

  // RSI
  if (rsi14 > 55) tfScore += 1;
  else if (rsi14 < 45) tfScore -= 1;
  const rsiNote =
    rsi14 >= 70 ? ' (overbought)' : rsi14 <= 30 ? ' (oversold)' : '';
  reasons.push(`RSI ${rsi14.toFixed(1)}${rsiNote}`);

  // ADX
  const adxLabel =
    adx14 >= 35 ? 'trend kuat' : adx14 >= 20 ? 'trend wujud' : 'trend lemah / julat';
  reasons.push(`ADX ${adx14.toFixed(1)} – ${adxLabel}`);

  // Final BULL / BEAR / RANGE classification
  let status: TrendStatus = 'RANGE';
  if (tfScore >= 3) status = 'BULL';
  else if (tfScore <= -3) status = 'BEAR';

  const nearestS = roundPrice(Math.min(...candles.slice(-16).map((c) => c.low)));
  const nearestR = roundPrice(Math.max(...candles.slice(-16).map((c) => c.high)));

  return {
    timeframe,
    status,
    tfScore,
    structureLabel,
    ema20,
    ema50,
    atr14,
    rsi14,
    adx14,
    nearestS,
    nearestR,
    slope: roundPrice(ema20Slope),
    reasons,
  };
}

export function computeMTFTrends(candlesByTf: Record<TrendTimeframe, Candle[]>): MTFStatus[] {
  const order: TrendTimeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4'];
  return order.map((tf) => computeTrendForCandles(candlesByTf[tf], tf));
}

export function detectH1Zones(
  h1Candles: Candle[],
  currentPrice: number,
  config: EngineConfig,
  m15Candles: Candle[] = []
): PriceZone[] {
  if (h1Candles.length < 15) return [];

  const zoneHeight = Math.max(0.5, config.zoneWidthPips * config.usdPerPip);
  const halfHeight = zoneHeight / 2;

  interface WickPivot {
    wickPrice: number; // Exact candle wick high (SELL) or wick low (BUY)
    origSide: SignalDirection;
    originTime: number;
    weight: number;
    source: 'H1 Swing' | 'H1 Base S/D' | 'Target Signal' | 'Area Signal';
  }

  const pivots: WickPivot[] = [];

  // Helper to extract exact wick-anchored swing pivots from any timeframe
  const scanCandles = (bars: Candle[], majorSpan: number, localSpan: number, baseWeight: number) => {
    if (bars.length < localSpan * 2 + 3) return;
    for (let i = localSpan; i < bars.length - localSpan; i++) {
      const c = bars[i];
      let isLocalHigh = true;
      let isLocalLow = true;
      for (let j = 1; j <= localSpan; j++) {
        if (bars[i - j].high >= c.high || bars[i + j].high > c.high) isLocalHigh = false;
        if (bars[i - j].low <= c.low || bars[i + j].low < c.low) isLocalLow = false;
      }

      let isMajorHigh = isLocalHigh && i >= majorSpan && i < bars.length - majorSpan;
      let isMajorLow = isLocalLow && i >= majorSpan && i < bars.length - majorSpan;
      if (isMajorHigh || isMajorLow) {
        for (let j = localSpan + 1; j <= majorSpan; j++) {
          if (isMajorHigh && (bars[i - j].high >= c.high || bars[i + j].high > c.high)) {
            isMajorHigh = false;
          }
          if (isMajorLow && (bars[i - j].low <= c.low || bars[i + j].low < c.low)) {
            isMajorLow = false;
          }
        }
      }

      if (isLocalHigh) {
        const nextClose = bars[Math.min(bars.length - 1, i + 2)].close;
        const impulse = c.high - nextClose;
        pivots.push({
          wickPrice: roundPrice(c.high),
          origSide: 'SELL',
          originTime: c.time,
          weight: baseWeight * (isMajorHigh ? 2.2 : 1.0),
          source: impulse > zoneHeight * 0.9 ? 'H1 Base S/D' : 'H1 Swing',
        });
      }

      if (isLocalLow) {
        const nextClose = bars[Math.min(bars.length - 1, i + 2)].close;
        const impulse = nextClose - c.low;
        pivots.push({
          wickPrice: roundPrice(c.low),
          origSide: 'BUY',
          originTime: c.time,
          weight: baseWeight * (isMajorLow ? 2.2 : 1.0),
          source: impulse > zoneHeight * 0.9 ? 'H1 Base S/D' : 'H1 Swing',
        });
      }
    }
  };

  // Pass 1A: Macro H1 swings (24–72h structure + SBR/RBS)
  scanCandles(h1Candles, 4, 2, 1.35);

  // Pass 1B: Recent M15 intraday swings (catches fresh live SnR Support x3 / Resistance right under/above price!)
  if (m15Candles.length >= 12) {
    scanCandles(m15Candles.slice(-96), 4, 2, 1.15);
  }

  // Pass 2: Cluster exact wick levels into wick-anchored bands (priceLow = wickLow for BUY, priceHigh = wickHigh for SELL)
  interface ZoneCluster {
    anchorLow: number;
    anchorHigh: number;
    midpoint: number;
    totalWeight: number;
    hadBuyPivot: boolean;
    hadSellPivot: boolean;
    originTime: number;
    source: 'H1 Swing' | 'H1 Base S/D' | 'Target Signal' | 'Area Signal';
    pivotCount: number;
  }

  const clusters: ZoneCluster[] = [];
  const clusterTol = Math.max(zoneHeight * 0.9, 2.5);

  for (const p of pivots) {
    // Exact wick-anchored band for this pivot
    const pLow = p.origSide === 'BUY' ? p.wickPrice : roundPrice(p.wickPrice - zoneHeight);
    const pHigh = p.origSide === 'BUY' ? roundPrice(p.wickPrice + zoneHeight) : p.wickPrice;
    const pMid = roundPrice((pLow + pHigh) / 2);

    let bestCluster: ZoneCluster | null = null;
    let bestDist = Infinity;
    for (const cl of clusters) {
      const d = Math.abs(cl.midpoint - pMid);
      if (d <= clusterTol && d < bestDist) {
        bestDist = d;
        bestCluster = cl;
      }
    }

    if (bestCluster) {
      // Refine wick edge toward exact candle extreme while keeping tight zoneHeight
      if (p.origSide === 'BUY') {
        const refinedLow = roundPrice((bestCluster.anchorLow * bestCluster.totalWeight + p.wickPrice * p.weight) / (bestCluster.totalWeight + p.weight));
        bestCluster.anchorLow = refinedLow;
        bestCluster.anchorHigh = roundPrice(refinedLow + zoneHeight);
      } else {
        const refinedHigh = roundPrice((bestCluster.anchorHigh * bestCluster.totalWeight + p.wickPrice * p.weight) / (bestCluster.totalWeight + p.weight));
        bestCluster.anchorHigh = refinedHigh;
        bestCluster.anchorLow = roundPrice(refinedHigh - zoneHeight);
      }
      bestCluster.midpoint = roundPrice((bestCluster.anchorLow + bestCluster.anchorHigh) / 2);
      bestCluster.totalWeight += p.weight;
      bestCluster.hadBuyPivot = bestCluster.hadBuyPivot || p.origSide === 'BUY';
      bestCluster.hadSellPivot = bestCluster.hadSellPivot || p.origSide === 'SELL';
      bestCluster.originTime = Math.min(bestCluster.originTime, p.originTime);
      bestCluster.pivotCount += 1;
      if (p.source === 'H1 Base S/D') bestCluster.source = 'H1 Base S/D';
    } else {
      clusters.push({
        anchorLow: pLow,
        anchorHigh: pHigh,
        midpoint: pMid,
        totalWeight: p.weight,
        hadBuyPivot: p.origSide === 'BUY',
        hadSellPivot: p.origSide === 'SELL',
        originTime: p.originTime,
        source: p.source,
        pivotCount: 1,
      });
    }
  }

  // Pass 3: Count true distinct candle touches & role-reversals on M15 (finer precision) + H1
  const touchBars = m15Candles.length >= 24 ? m15Candles : h1Candles;
  const touchTol = Math.max(0.25, zoneHeight * 0.12);

  interface ScoredZone extends PriceZone {
    rankScore: number;
  }

  const allScored: ScoredZone[] = clusters.map((cl, idx) => {
    const priceLow = roundPrice(cl.anchorLow);
    const priceHigh = roundPrice(cl.anchorHigh);
    const midpoint = roundPrice((priceLow + priceHigh) / 2);

    // Zone side strictly follows midpoint vs currentPrice (never flips prematurely on a wick)
    const currentSide: SignalDirection = currentPrice >= midpoint ? 'BUY' : 'SELL';

    let touches = 0;
    let inTouch = false;
    let closedAboveBefore = false;
    let closedBelowBefore = false;

    for (let i = 0; i < touchBars.length; i++) {
      const bar = touchBars[i];
      const wickHits = bar.low <= priceHigh + touchTol && bar.high >= priceLow - touchTol;
      if (wickHits && !inTouch) {
        touches += 1;
        inTouch = true;
      } else if (!wickHits) {
        inTouch = false;
      }
      if (bar.close > priceHigh + halfHeight * 0.3) closedAboveBefore = true;
      if (bar.close < priceLow - halfHeight * 0.3) closedBelowBefore = true;
    }

    let type: ZoneType;
    if (currentSide === 'BUY') {
      type = cl.hadSellPivot && closedBelowBefore ? 'RBS' : 'SnR Support';
    } else {
      type = cl.hadBuyPivot || closedAboveBefore ? 'SBR' : 'SnR Resistance';
    }

    const distUsd = Math.abs(currentPrice - midpoint);
    const proximityBonus = Math.max(0, 12 - distUsd * 0.18);
    const rankScore = cl.totalWeight + Math.min(touches, 6) * 1.45 + proximityBonus;

    return {
      id: `H1-Z-${idx + 1}`,
      type,
      side: currentSide,
      priceLow,
      priceHigh,
      midpoint,
      touches: Math.max(1, touches),
      originTime: cl.originTime,
      source: cl.source,
      active: true,
      rankScore,
    };
  });

  // Pass 4: Deduplicate overlapping bands keeping the highest-touch / sharpest wick-anchored band
  const minSeparation = Math.max(zoneHeight * 1.05, 3.15);
  const deduped: ScoredZone[] = [];
  for (const z of [...allScored].sort((a, b) => b.rankScore - a.rankScore)) {
    const clash = deduped.some((d) => Math.abs(d.midpoint - z.midpoint) < minSeparation);
    if (!clash) deduped.push(z);
  }

  const buyZones = deduped
    .filter((z) => z.side === 'BUY')
    .sort((a, b) => Math.abs(currentPrice - a.midpoint) - Math.abs(currentPrice - b.midpoint))
    .slice(0, 3);
  const sellZones = deduped
    .filter((z) => z.side === 'SELL')
    .sort((a, b) => Math.abs(currentPrice - a.midpoint) - Math.abs(currentPrice - b.midpoint))
    .slice(0, 5);

  return [...sellZones, ...buyZones]
    .sort((a, b) => b.midpoint - a.midpoint)
    .map(({ rankScore: _r, ...rest }) => rest);
}

export function detectMarketStructure(candles: Candle[]): StructureEvent[] {
  if (candles.length < 20) return [];
  const events: StructureEvent[] = [];
  const pivotSpan = 4;

  let lastSwingHigh: { price: number; time: number; broken: boolean } | null = null;
  let lastSwingLow: { price: number; time: number; broken: boolean } | null = null;
  let structureBias: SignalDirection | null = null;

  for (let i = pivotSpan; i < candles.length; i++) {
    const pivotIdx = i - pivotSpan;
    if (pivotIdx >= pivotSpan) {
      const p = candles[pivotIdx];
      let isHigh = true;
      let isLow = true;
      for (let k = 1; k <= pivotSpan; k++) {
        if (candles[pivotIdx - k].high >= p.high || candles[pivotIdx + k].high > p.high) isHigh = false;
        if (candles[pivotIdx - k].low <= p.low || candles[pivotIdx + k].low < p.low) isLow = false;
      }
      if (isHigh) lastSwingHigh = { price: p.high, time: p.time, broken: false };
      if (isLow) lastSwingLow = { price: p.low, time: p.time, broken: false };
    }

    const curr = candles[i];
    if (lastSwingHigh && !lastSwingHigh.broken && curr.close > lastSwingHigh.price) {
      const type: StructureType = structureBias === 'SELL' ? 'CHoCH' : 'BOS';
      events.push({
        id: `STR-${i}-B`,
        type,
        direction: 'BUY',
        price: lastSwingHigh.price,
        breakTime: curr.time,
        originTime: lastSwingHigh.time,
        candleIndex: i,
      });
      lastSwingHigh.broken = true;
      structureBias = 'BUY';
    }

    if (lastSwingLow && !lastSwingLow.broken && curr.close < lastSwingLow.price) {
      const type: StructureType = structureBias === 'BUY' ? 'CHoCH' : 'BOS';
      events.push({
        id: `STR-${i}-S`,
        type,
        direction: 'SELL',
        price: lastSwingLow.price,
        breakTime: curr.time,
        originTime: lastSwingLow.time,
        candleIndex: i,
      });
      lastSwingLow.broken = true;
      structureBias = 'SELL';
    }
  }

  return events.slice(-6);
}

/**
 * Detects SBO (Support Breakout — bearish candle breaking local low / rejection down)
 * and RBO (Resistance Breakout — bullish candle breaking local high / rejection up).
 */
export function detectBreakoutMarkers(candles: Candle[]): BreakoutMarker[] {
  if (candles.length < 12) return [];
  const markers: BreakoutMarker[] = [];
  const lookback = 5;

  for (let i = lookback; i < candles.length; i++) {
    const c = candles[i];
    const prevSlice = candles.slice(i - lookback, i);
    const prevHigh = Math.max(...prevSlice.map((x) => x.high));
    const prevLow = Math.min(...prevSlice.map((x) => x.low));
    const body = Math.abs(c.close - c.open);
    const range = Math.max(0.01, c.high - c.low);

    // RBO: strong bullish close above recent resistance or engulfing rejection off low
    if (c.close > c.open && c.close > prevHigh && body / range >= 0.45) {
      markers.push({
        id: `RBO-${i}`,
        type: 'RBO',
        time: c.time,
        price: c.low,
        candleIndex: i,
      });
    } else if (c.close < c.open && c.close < prevLow && body / range >= 0.45) {
      // SBO: strong bearish close below recent support
      markers.push({
        id: `SBO-${i}`,
        type: 'SBO',
        time: c.time,
        price: c.high,
        candleIndex: i,
      });
    }
  }

  // Keep well-spaced recent markers so labels stay crisp
  const spaced: BreakoutMarker[] = [];
  for (const m of markers) {
    const prev = spaced[spaced.length - 1];
    if (!prev || m.candleIndex - prev.candleIndex >= 4) {
      spaced.push(m);
    }
  }
  return spaced.slice(-6);
}

/** Detect simple, closed-candle M15 reversal patterns. Use as context, not a standalone entry. */
export function detectM15CandlePattern(candles: Candle[]): CandlePatternSignal | null {
  if (candles.length < 2) return null;
  const previous = candles[candles.length - 2];
  const last = candles[candles.length - 1];
  const body = Math.abs(last.close - last.open);
  const range = last.high - last.low;
  if (!(range > 0)) return null;
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;

  if (previous.close < previous.open && last.close > last.open &&
      last.open <= previous.close && last.close >= previous.open) {
    return { name: 'Bullish engulfing', direction: 'BUY', timeframe: 'M15', candleTime: last.time };
  }
  if (previous.close > previous.open && last.close < last.open &&
      last.open >= previous.close && last.close <= previous.open) {
    return { name: 'Bearish engulfing', direction: 'SELL', timeframe: 'M15', candleTime: last.time };
  }
  if (body > 0 && lowerWick >= body * 2 && upperWick <= body &&
      (Math.max(last.open, last.close) - last.low) / range >= 0.65) {
    return { name: 'Bullish pin bar', direction: 'BUY', timeframe: 'M15', candleTime: last.time };
  }
  if (body > 0 && upperWick >= body * 2 && lowerWick <= body &&
      (last.high - Math.min(last.open, last.close)) / range >= 0.65) {
    return { name: 'Bearish pin bar', direction: 'SELL', timeframe: 'M15', candleTime: last.time };
  }
  return null;
}

export function getKillzoneStatus(nowUtcMs: number): {
  windows: KillzoneWindow[];
  activeWindow: KillzoneWindow | null;
  mytHourDecimal: number;
} {
  const myt = toMytDate(nowUtcMs);
  const hour = myt.getUTCHours();
  const min = myt.getUTCMinutes();
  const mytHourDecimal = hour + min / 60;

  const windows: KillzoneWindow[] = KILLZONE_DEFINITIONS.map((w) => ({
    ...w,
    isActive: hour >= w.startHour && hour < w.endHour,
  }));

  const activeWindow = windows.find((w) => w.isActive) ?? null;
  return { windows, activeWindow, mytHourDecimal };
}

/**
 * Returns the UTC timestamp (ms) of the next MYT Killzone start (08:00, 15:00, or 21:00 MYT)
 * strictly after nowUtcMs. Used by the 2-SL Circuit Breaker to pause entries until the next session.
 */
export function getNextKillzoneStartMs(nowUtcMs: number): number {
  const startHours = KILLZONE_DEFINITIONS.map((d) => d.startHour).sort((a, b) => a - b);
  const myt = toMytDate(nowUtcMs);
  const y = myt.getUTCFullYear();
  const m = myt.getUTCMonth();
  const day = myt.getUTCDate();
  const curHour = myt.getUTCHours();

  for (const h of startHours) {
    if (h > curHour) {
      return Date.UTC(y, m, day, h, 0, 0) - MYT_OFFSET_MS;
    }
  }
  return Date.UTC(y, m, day + 1, startHours[0], 0, 0) - MYT_OFFSET_MS;
}

/**
 * Evaluates XAU/USD Monday-open gap risk, ATR volatility expansion, and two-sided
 * whipsaw wicks on closed M15 candles to protect against volatile SL sweeps.
 */
export function evaluateVolatilityShield(
  m15Candles: Candle[],
  config: EngineConfig,
  nowUtcMs: number
): VolatilityShield {
  const marketStatus = getXauMarketStatus(nowUtcMs);
  const myt = toMytDate(nowUtcMs);
  const mytDay = myt.getUTCDay(); // 1 = Monday
  const mytHour = myt.getUTCHours();
  const mondayCooldown = marketStatus.isOpen && mytDay === 1 && mytHour >= 6 && mytHour < 9;

  const atr14 = calculateATR(m15Candles, 14);
  const trs: number[] = [];
  for (let i = 1; i < m15Candles.length; i++) {
    const c = m15Candles[i];
    const prevClose = m15Candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  // Baseline ATR over prior 48 M15 candles (~12h) excluding the most recent 6 candles
  const baselineSlice = trs.length > 18 ? trs.slice(Math.max(0, trs.length - 54), trs.length - 6) : trs;
  const baselineAtr =
    baselineSlice.length > 0
      ? roundPrice(baselineSlice.reduce((sum, v) => sum + v, 0) / baselineSlice.length)
      : atr14;
  const atrRatio = baselineAtr > 0 && atr14 > 0 ? Math.round((atr14 / baselineAtr) * 100) / 100 : 1;

  // Detect 3 consecutive M15 candles with heavy two-sided wicks (stop-hunt / whipsaw)
  const lastThree = m15Candles.slice(-3);
  const whipsawWicks =
    lastThree.length === 3 &&
    atr14 > 0 &&
    lastThree.every((c) => {
      const range = c.high - c.low;
      if (range < atr14 * 0.9 || range <= 0) return false;
      const body = Math.abs(c.close - c.open);
      const upperWick = c.high - Math.max(c.open, c.close);
      const lowerWick = Math.min(c.open, c.close) - c.low;
      const wickRatio = (range - body) / range;
      return wickRatio >= 0.65 && upperWick >= range * 0.25 && lowerWick >= range * 0.25;
    });

  const whipsawDetected = atrRatio >= 2.2 || whipsawWicks;
  const highVolatility = atrRatio >= 1.8;

  let regime: VolatilityRegime = 'NORMAL';
  if (!marketStatus.isOpen) regime = 'MARKET_CLOSED';
  else if (mondayCooldown) regime = 'MONDAY_OPEN';
  else if (whipsawDetected) regime = 'WHIPSAW';
  else if (highVolatility) regime = 'HIGH_VOLATILITY';

  const defenseMode = regime !== 'NORMAL';
  const atrDynamicPips =
    atr14 > 0 && config.usdPerPip > 0 ? Math.round((atr14 * 1.8) / config.usdPerPip) : config.slPips;
  const recommendedSlPips = defenseMode
    ? Math.min(120, Math.max(config.slPips, atrDynamicPips))
    : config.slPips;
  const lotScale =
    recommendedSlPips > config.slPips
      ? Math.round((config.slPips / recommendedSlPips) * 100) / 100
      : 1;

  let label = `Normal · ATR ${atrRatio.toFixed(1)}×`;
  let reason = `Volatiliti terkawal (ATR M15 $${atr14.toFixed(2)}, ${atrRatio.toFixed(1)}× purata).`;

  if (regime === 'MARKET_CLOSED') {
    label = 'Pasaran Tutup · Hujung Minggu';
    reason = marketStatus.reasonBm;
  } else if (regime === 'MONDAY_OPEN') {
    label = `Isnin Pagi · Cooldown`;
    reason = `Tetingkap pembukaan Isnin (06:00–09:00 MYT) — risiko gap & stop-hunt tinggi. Signal ditahan sementara.`;
  } else if (regime === 'WHIPSAW') {
    label = `Whipsaw · ATR ${atrRatio.toFixed(1)}×`;
    reason =
      atrRatio >= 2.5
        ? `Volatiliti ekstrem (${atrRatio.toFixed(1)}× purata) — Mod Pertahanan aktif, semua signal ditahan.`
        : `Pasaran whipsaw / wick liar (${atrRatio.toFixed(1)}× purata) — hanya Setup A+ (skor ≥ 80) dibenarkan dengan SL ${recommendedSlPips}p & lot ${lotScale.toFixed(2)}×.`;
  } else if (regime === 'HIGH_VOLATILITY') {
    label = `Volatiliti Tinggi · ${atrRatio.toFixed(1)}×`;
    reason = `ATR M15 melonjak ${atrRatio.toFixed(1)}× purata — SL dinamik dilebarkan ke ${recommendedSlPips} pip & cadangan lot ${lotScale.toFixed(2)}×.`;
  }

  return {
    regime,
    atr14,
    baselineAtr,
    atrRatio,
    defenseMode,
    mondayCooldown,
    whipsawDetected,
    signalBlocked: !marketStatus.isOpen,
    recommendedSlPips,
    lotScale,
    label,
    reason,
  };
}

export function evaluateM15Confluence(
  candlesByTf: Record<TrendTimeframe, Candle[]>,
  h1Zones: PriceZone[],
  m15Structures: StructureEvent[],
  mtfTrends: MTFStatus[],
  config: EngineConfig,
  nowUtcMs: number
): AIEngineResult {
  const m15 = candlesByTf.M15;
  const lastClosedM15 = m15[m15.length - 1];
  const recentM15 = m15.slice(-4);
  const price = lastClosedM15.close;

  const calcDistUsd = (z: PriceZone) => {
    if (price < z.priceLow) return z.priceLow - price;
    if (price > z.priceHigh) return price - z.priceHigh;
    return 0;
  };

  let nearestZone: PriceZone | null = null;
  let minDistUsd = Number.POSITIVE_INFINITY;
  let nearestBuyZone: PriceZone | null = null;
  let minBuyDistUsd = Number.POSITIVE_INFINITY;
  let nearestSellZone: PriceZone | null = null;
  let minSellDistUsd = Number.POSITIVE_INFINITY;

  for (const z of h1Zones) {
    const d = calcDistUsd(z);
    if (d < minDistUsd) {
      minDistUsd = d;
      nearestZone = z;
    }
    if (z.side === 'BUY' && d < minBuyDistUsd) {
      minBuyDistUsd = d;
      nearestBuyZone = z;
    }
    if (z.side === 'SELL' && d < minSellDistUsd) {
      minSellDistUsd = d;
      nearestSellZone = z;
    }
  }

  const toPips = (usd: number) =>
    usd === Number.POSITIVE_INFINITY ? 0 : Math.round((usd / config.usdPerPip) * 10) / 10;

  const distanceToNearestZonePips = toPips(minDistUsd);
  const distanceToBuyZonePips = toPips(minBuyDistUsd);
  const distanceToSellZonePips = toPips(minSellDistUsd);

  const latestStruct = m15Structures[m15Structures.length - 1] ?? null;
  const candlePattern = detectM15CandlePattern(m15);
  const candidateDirection: SignalDirection | null = nearestZone
    ? nearestZone.side
    : latestStruct
      ? latestStruct.direction
      : null;

  const retestBuffer = config.usdPerPip * 12;
  const zoneRetest = Boolean(
    nearestZone &&
      recentM15.some(
        (c) => c.low <= nearestZone!.priceHigh + retestBuffer && c.high >= nearestZone!.priceLow - retestBuffer
      )
  );

  const directionalStructureBreak = Boolean(
    candidateDirection && m15Structures.slice(-2).some((s) => s.direction === candidateDirection)
  );

  const bullCount = mtfTrends.filter((t) => t.status === 'BULL').length;
  const bearCount = mtfTrends.filter((t) => t.status === 'BEAR').length;
  const alignedCount =
    candidateDirection === 'BUY' ? bullCount : candidateDirection === 'SELL' ? bearCount : Math.max(bullCount, bearCount);

  const mtfBiasAligned = alignedCount >= 3;
  const { activeWindow } = getKillzoneStatus(nowUtcMs);

  const zonePts = zoneRetest ? 30 : Math.max(0, Math.round(18 - distanceToNearestZonePips * 0.25));
  const structPts = directionalStructureBreak ? 28 : latestStruct ? 10 : 0;
  const mtfPts = Math.round((alignedCount / 5) * 30);
  const kzPts = activeWindow ? 12 : 4;

  const patternAligned = Boolean(candlePattern && candidateDirection === candlePattern.direction);
  // Keep this contextual while strategy impact is measured against recorded outcomes.
  const patternPts = 0;
  const confluenceScore = Math.min(100, Math.max(0, zonePts + structPts + mtfPts + kzPts + patternPts));
  const volatility = evaluateVolatilityShield(m15, config, nowUtcMs);

  const factors: ConfluenceFactor[] = [
    {
      label: 'Retest Zon H1',
      passed: zoneRetest,
      points: zonePts,
      maxPoints: 30,
      detail: nearestZone
        ? zoneRetest
          ? `Lilin M15 menguji ${formatZoneBadgeLabel(nearestZone)}`
          : `${distanceToNearestZonePips.toFixed(1)} pip dari ${nearestZone.type}`
        : 'Tiada zon aktif',
    },
    {
      label: 'Pecahan Struktur Searah',
      passed: directionalStructureBreak,
      points: structPts,
      maxPoints: 28,
      detail:
        directionalStructureBreak && latestStruct
          ? `${latestStruct.type} ${latestStruct.direction} disahkan pada M15`
          : 'Menunggu BOS/CHoCH searah',
    },
    {
      label: 'Keselarasan Bias MTF',
      passed: mtfBiasAligned,
      points: mtfPts,
      maxPoints: 30,
      detail: `${alignedCount}/5 timeframe selari (${bullCount} BULL · ${bearCount} BEAR)`,
    },
    {
      label: 'Sesi Killzone MYT',
      passed: Boolean(activeWindow),
      points: kzPts,
      maxPoints: 12,
      detail: activeWindow ? `${activeWindow.name} aktif (${activeWindow.label})` : 'Luar tetingkap Killzone',
    },
    {
      label: 'Pengesahan candlestick M15',
      passed: patternAligned,
      points: patternPts,
      maxPoints: 0,
      detail: candlePattern
        ? `${candlePattern.name}${patternAligned ? ' selari dengan bias' : ' bercanggah dengan bias'}`
        : 'Tiada pola reversal yang disahkan',
    },
    {
      label: 'Perisai Volatiliti & Isnin',
      passed: !volatility.defenseMode,
      points: 0,
      maxPoints: 0,
      detail: volatility.reason,
    },
  ];

  let status: SignalStatus = 'WAIT';
  const rawQualified =
    Boolean(candidateDirection) &&
    zoneRetest &&
    directionalStructureBreak &&
    mtfBiasAligned &&
    confluenceScore >= config.confluenceThreshold;

  // Always flag hard-block regimes on volatility so downstream engines (e.g. XAU Master) respect them too.
  if (
    volatility.regime === 'MARKET_CLOSED' ||
    volatility.mondayCooldown ||
    (volatility.regime === 'WHIPSAW' && volatility.atrRatio >= 2.5)
  ) {
    volatility.signalBlocked = true;
  }

  if (rawQualified && candidateDirection) {
    const blockedByMarket = volatility.regime === 'MARKET_CLOSED';
    const blockedByMonday = volatility.mondayCooldown;
    const blockedByWhipsaw =
      volatility.regime === 'WHIPSAW' && (volatility.atrRatio >= 2.5 || confluenceScore < 80);
    if (blockedByMarket || blockedByMonday || blockedByWhipsaw) {
      volatility.signalBlocked = true;
      status = 'WAIT';
    } else {
      status = candidateDirection;
    }
  }

  // SELARI / CAMPURAN headline (matching reference guidance strip)
  const dominantDir: SignalDirection | null =
    bullCount >= 3 ? 'BUY' : bearCount >= 3 ? 'SELL' : null;
  const alignmentBadge: 'SELARI' | 'CAMPURAN' = dominantDir ? 'SELARI' : 'CAMPURAN';
  const alignmentHeadline =
    dominantDir === 'BUY'
      ? 'M15 dan timeframe besar selari BUY. Ikut arah BUY; entry terbaik di zon pullback, bukan kejar harga.'
      : dominantDir === 'SELL'
        ? 'M15 dan timeframe besar selari SELL. Ikut arah SELL; entry terbaik di zon pullback, bukan kejar harga.'
        : 'Isyarat timeframe bercampur (RANGE). Tunggu retest zon H1 dan pecahan struktur M15 sebelum entry.';

  let biasSummary = '';
  if (status === 'BUY') {
    biasSummary = `Bias menaik disahkan pada tutup lilin M15. Harga menguji zon ${nearestZone?.type ?? 'BUY'} dengan pecahan struktur menaik dan ${bullCount}/5 trend MTF BULL.${volatility.defenseMode ? ` 🛡️ Mod Pertahanan: SL dinamik ${volatility.recommendedSlPips} pip · Lot ${volatility.lotScale.toFixed(2)}×.` : ''}`;
  } else if (status === 'SELL') {
    biasSummary = `Bias menurun disahkan pada tutup lilin M15. Harga menolak zon ${nearestZone?.type ?? 'SELL'} dengan pecahan struktur menurun dan ${bearCount}/5 trend MTF BEAR.${volatility.defenseMode ? ` 🛡️ Mod Pertahanan: SL dinamik ${volatility.recommendedSlPips} pip · Lot ${volatility.lotScale.toFixed(2)}×.` : ''}`;
  } else if (volatility.signalBlocked) {
    biasSummary = `🛡️ Mod Pertahanan Aktif — signal ditahan. ${volatility.reason}`;
  } else {
    const missing: string[] = [];
    if (!zoneRetest) missing.push('retest zon H1');
    if (!directionalStructureBreak) missing.push('BOS/CHoCH searah');
    if (!mtfBiasAligned) missing.push('keselarasan MTF');
    if (confluenceScore < config.confluenceThreshold) missing.push(`skor >= ${config.confluenceThreshold}`);
    biasSummary = `Mod WAIT aktif (${bullCount} BULL / ${bearCount} BEAR). Menunggu pengesahan tutup lilin M15 untuk: ${missing.join(', ')}.`;
  }

  return {
    status,
    candidateDirection,
    confluenceScore,
    threshold: config.confluenceThreshold,
    biasSummary,
    alignmentBadge,
    alignmentHeadline,
    nearestZone,
    nearestBuyZone,
    nearestSellZone,
    distanceToNearestZonePips,
    distanceToBuyZonePips,
    distanceToSellZonePips,
    checks: {
      zoneRetest,
      directionalStructureBreak,
      mtfBiasAligned,
    },
    factors,
    volatility,
    m15CloseTime: lastClosedM15.time,
    m15ClosePrice: lastClosedM15.close,
  };
}

export function computeTradeLevels(
  aiState: AIEngineResult,
  currentPrice: number,
  config: EngineConfig
): TradeLevels {
  const direction: SignalDirection =
    aiState.status !== 'WAIT' ? aiState.status : aiState.candidateDirection ?? 'BUY';

  const isPreview = aiState.status === 'WAIT';
  const entryPrice = isPreview && aiState.nearestZone ? aiState.nearestZone.midpoint : currentPrice;
  const mult = direction === 'BUY' ? 1 : -1;
  const effectiveSlPips = aiState.volatility?.defenseMode
    ? aiState.volatility.recommendedSlPips
    : config.slPips;
  const lotScale = aiState.volatility?.lotScale ?? 1;

  const rawSlPrice = entryPrice - mult * effectiveSlPips * config.usdPerPip;
  const zoneBuffer = 15 * config.usdPerPip;
  // Never let a zone drag the stop further than 2.5x the base stop distance.
  const maxClampUsd = 2.5 * effectiveSlPips * config.usdPerPip;
  let slPrice = rawSlPrice;
  if (aiState.nearestZone && aiState.nearestZone.side === direction) {
    if (direction === 'BUY') {
      const outerBuySl = aiState.nearestZone.priceLow - zoneBuffer;
      if (slPrice > outerBuySl && entryPrice - outerBuySl <= maxClampUsd) slPrice = outerBuySl;
    } else {
      const outerSellSl = aiState.nearestZone.priceHigh + zoneBuffer;
      if (slPrice < outerSellSl && outerSellSl - entryPrice <= maxClampUsd) slPrice = outerSellSl;
    }
  }
  const actualSlPips = Math.max(
    effectiveSlPips,
    Math.round((Math.abs(entryPrice - slPrice) / config.usdPerPip) * 10) / 10
  );

  const bePips = config.beTriggerPips ?? 45;
  return {
    direction,
    isPreview,
    entryPrice: roundPrice(entryPrice),
    slPrice: roundPrice(slPrice),
    slPips: actualSlPips,
    lotScale,
    tp1Price: roundPrice(entryPrice + mult * config.tp1Pips * config.usdPerPip),
    tp1Pips: config.tp1Pips,
    tp2Price: roundPrice(entryPrice + mult * config.tp2Pips * config.usdPerPip),
    tp2Pips: config.tp2Pips,
    tp3Price: roundPrice(entryPrice + mult * config.tp3Pips * config.usdPerPip),
    tp3Pips: config.tp3Pips,
    beTriggerPrice: roundPrice(entryPrice + mult * bePips * config.usdPerPip),
    beTriggerPips: bePips,
    usdPerPip: config.usdPerPip,
  };
}

export function filterSignalsByPeriod(
  signals: SignalRecord[],
  period: HistoryPeriodFilter,
  nowUtcMs: number
): SignalRecord[] {
  if (period === 'Semua') return signals;

  const nowMyt = toMytDate(nowUtcMs);
  const startOfTodayUtc =
    Date.UTC(nowMyt.getUTCFullYear(), nowMyt.getUTCMonth(), nowMyt.getUTCDate(), 0, 0, 0) -
    MYT_OFFSET_MS;

  if (period === 'Hari') {
    return signals.filter((s) => (s.closedAtMs ?? s.timestampMs) >= startOfTodayUtc);
  }
  if (period === 'Minggu') {
    return signals.filter((s) => (s.closedAtMs ?? s.timestampMs) >= startOfTodayUtc - 6 * 24 * 60 * 60 * 1000);
  }
  return signals.filter((s) => (s.closedAtMs ?? s.timestampMs) >= startOfTodayUtc - 29 * 24 * 60 * 60 * 1000);
}

export function computePerformanceStats(records: SignalRecord[]): PerformanceMetrics {
  const totalSignals = records.length;
  if (totalSignals === 0) {
    return {
      winRate: 0,
      totalSignals: 0,
      netPips: 0,
      tpHitCount: 0,
      breakevenCount: 0,
      stopLossCount: 0,
      tpHitPct: 0,
      breakevenPct: 0,
      stopLossPct: 0,
    };
  }

  let tpHitCount = 0;
  let breakevenCount = 0;
  let stopLossCount = 0;
  let netPips = 0;

  for (const r of records) {
    netPips += r.pips;
    if (r.outcome === 'TP1 Hit' || r.outcome === 'TP2 Hit' || r.outcome === 'TP3 Hit') {
      tpHitCount += 1;
    } else if (r.outcome === 'Breakeven') {
      breakevenCount += 1;
    } else {
      stopLossCount += 1;
    }
  }

  return {
    winRate: Math.round((tpHitCount / totalSignals) * 1000) / 10,
    totalSignals,
    netPips,
    tpHitCount,
    breakevenCount,
    stopLossCount,
    tpHitPct: Math.round((tpHitCount / totalSignals) * 1000) / 10,
    breakevenPct: Math.round((breakevenCount / totalSignals) * 1000) / 10,
    stopLossPct: Math.round((stopLossCount / totalSignals) * 1000) / 10,
  };
}
