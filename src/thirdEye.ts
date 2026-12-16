import {
  calculateATR,
  calculateEMA,
  roundPrice,
  type Candle,
  type PriceZone,
  type SignalDirection,
} from './engine.ts';

export interface ThirdEyeStructureTag {
  type: 'I-BoS' | 'I-CHoCH';
  direction: SignalDirection;
  price: number;
  originTime: number;
  breakTime: number;
}

export interface ThirdEyeAreaSignal {
  price: number;
  direction: SignalDirection;
  label: string;
}

export interface ThirdEyeChannel {
  startTime: number;
  endTime: number;
  upperStart: number;
  upperEnd: number;
  lowerStart: number;
  lowerEnd: number;
  slopeDir: 'UP' | 'DOWN' | 'FLAT';
}

export interface ThirdEyeOverlay {
  targetSellZone: PriceZone | null;
  targetBuyZone: PriceZone | null;
  internalStructures: ThirdEyeStructureTag[];
  areaSignals: ThirdEyeAreaSignal[];
  channel: ThirdEyeChannel | null;
  trendStrengthLabel: 'Strong' | 'Moderately Strong' | 'Moderate' | 'Weak';
  trendDirection: 'BULL' | 'BEAR' | 'RANGE';
}

/**
 * Computes non-repainting ThirdEyeChart-style SMC overlays:
 * - Target HH = SELL (highest supply/resistance zone)
 * - Target Signal BUY (lowest demand/support zone)
 * - Internal structure tags (I-BoS / I-CHoCH)
 * - Area Signal retest levels
 * - Parallel Trend Channel & Trend Strength meter
 */
export function computeThirdEyeOverlay(
  candles: Candle[],
  zones: PriceZone[],
  assetDecimals: number = 2
): ThirdEyeOverlay {
  if (!Array.isArray(candles) || candles.length < 16) {
    return {
      targetSellZone: null,
      targetBuyZone: null,
      internalStructures: [],
      areaSignals: [],
      channel: null,
      trendStrengthLabel: 'Weak',
      trendDirection: 'RANGE',
    };
  }

  // 1. Target HH = SELL & Target Signal BUY from active H1 zones
  const sellZones = zones.filter((z) => z.side === 'SELL');
  const buyZones = zones.filter((z) => z.side === 'BUY');

  const targetSellZone = sellZones.length
    ? sellZones.slice().sort((a, b) => b.priceHigh - a.priceHigh)[0]
    : null;
  const targetBuyZone = buyZones.length
    ? buyZones.slice().sort((a, b) => a.priceLow - b.priceLow)[0]
    : null;

  // 2. Internal Swing Pivots (len = 3 on closed bars) for I-BoS / I-CHoCH
  const swingLookback = 3;
  const recentStart = Math.max(0, candles.length - 120);
  const swingHighs: Array<{ idx: number; price: number; time: number }> = [];
  const swingLows: Array<{ idx: number; price: number; time: number }> = [];

  for (let i = recentStart + swingLookback; i < candles.length - swingLookback; i++) {
    const bar = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= swingLookback; k++) {
      if (candles[i - k].high >= bar.high || candles[i + k].high > bar.high) isHigh = false;
      if (candles[i - k].low <= bar.low || candles[i + k].low < bar.low) isLow = false;
    }
    if (isHigh) swingHighs.push({ idx: i, price: bar.high, time: bar.time });
    if (isLow) swingLows.push({ idx: i, price: bar.low, time: bar.time });
  }

  // 3. Detect Internal BoS & CHoCH on bar close (non-repainting)
  const internalStructures: ThirdEyeStructureTag[] = [];
  let internalBias: SignalDirection | null = null;
  let lastHIdx = 0;
  let lastLIdx = 0;
  let activeHigh: { idx: number; price: number; time: number } | null = null;
  let activeLow: { idx: number; price: number; time: number } | null = null;

  for (let i = recentStart; i < candles.length; i++) {
    while (lastHIdx < swingHighs.length && swingHighs[lastHIdx].idx + swingLookback <= i) {
      activeHigh = swingHighs[lastHIdx];
      lastHIdx++;
    }
    while (lastLIdx < swingLows.length && swingLows[lastLIdx].idx + swingLookback <= i) {
      activeLow = swingLows[lastLIdx];
      lastLIdx++;
    }

    const bar = candles[i];
    if (activeHigh && bar.close > activeHigh.price) {
      const tagType: 'I-BoS' | 'I-CHoCH' = internalBias === 'SELL' ? 'I-CHoCH' : 'I-BoS';
      internalStructures.push({
        type: tagType,
        direction: 'BUY',
        price: roundPrice(activeHigh.price),
        originTime: activeHigh.time,
        breakTime: bar.time,
      });
      internalBias = 'BUY';
      activeHigh = null;
    } else if (activeLow && bar.close < activeLow.price) {
      const tagType: 'I-BoS' | 'I-CHoCH' = internalBias === 'BUY' ? 'I-CHoCH' : 'I-BoS';
      internalStructures.push({
        type: tagType,
        direction: 'SELL',
        price: roundPrice(activeLow.price),
        originTime: activeLow.time,
        breakTime: bar.time,
      });
      internalBias = 'SELL';
      activeLow = null;
    }
  }

  const trimmedStructures = internalStructures.slice(-5);

  // 4. Area Signal callout levels (from latest internal break retest levels)
  const areaSignals: ThirdEyeAreaSignal[] = [];
  const seenPrices = new Set<string>();
  for (let i = trimmedStructures.length - 1; i >= 0 && areaSignals.length < 2; i--) {
    const st = trimmedStructures[i];
    const key = st.price.toFixed(assetDecimals);
    if (seenPrices.has(key)) continue;
    seenPrices.add(key);
    areaSignals.push({
      price: st.price,
      direction: st.direction,
      label: `Area Signal : ${st.price.toFixed(assetDecimals)}`,
    });
  }

  // 5. Parallel Trend Channel across last ~48 bars using linear regression + max residual
  const winLen = Math.min(48, candles.length);
  const win = candles.slice(-winLen);
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < win.length; i++) {
    const mid = (win[i].high + win[i].low) / 2;
    sumX += i;
    sumY += mid;
    sumXY += i * mid;
    sumXX += i * i;
  }
  const denom = win.length * sumXX - sumX * sumX;
  const slope = denom !== 0 ? (win.length * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slope * sumX) / win.length;

  let maxUpperDev = 0;
  let maxLowerDev = 0;
  for (let i = 0; i < win.length; i++) {
    const lineVal = intercept + slope * i;
    maxUpperDev = Math.max(maxUpperDev, win[i].high - lineVal);
    maxLowerDev = Math.max(maxLowerDev, lineVal - win[i].low);
  }

  const upperStart = roundPrice(intercept + maxUpperDev);
  const upperEnd = roundPrice(intercept + slope * (win.length - 1) + maxUpperDev);
  const lowerStart = roundPrice(intercept - maxLowerDev);
  const lowerEnd = roundPrice(intercept + slope * (win.length - 1) - maxLowerDev);
  const atr = calculateATR(candles, 14) || 1;
  const totalMove = slope * (win.length - 1);
  const normStrength = Math.abs(totalMove) / atr;

  const slopeDir: ThirdEyeChannel['slopeDir'] =
    normStrength < 0.45 ? 'FLAT' : totalMove > 0 ? 'UP' : 'DOWN';

  const channel: ThirdEyeChannel = {
    startTime: win[0].time,
    endTime: win[win.length - 1].time,
    upperStart,
    upperEnd,
    lowerStart,
    lowerEnd,
    slopeDir,
  };

  // 6. Trend Strength label (EMA20 vs EMA50 + normalized channel slope)
  const ema20 = calculateEMA(candles, 20);
  const ema50 = calculateEMA(candles, 50);
  const lastEma20 = ema20[ema20.length - 1] ?? candles[candles.length - 1].close;
  const lastEma50 = ema50[ema50.length - 1] ?? lastEma20;
  const lastClose = candles[candles.length - 1].close;

  const trendDirection: ThirdEyeOverlay['trendDirection'] =
    slopeDir === 'FLAT'
      ? 'RANGE'
      : lastClose >= lastEma20 && lastEma20 >= lastEma50
        ? 'BULL'
        : lastClose <= lastEma20 && lastEma20 <= lastEma50
          ? 'BEAR'
          : slopeDir === 'UP'
            ? 'BULL'
            : 'BEAR';

  const trendStrengthLabel: ThirdEyeOverlay['trendStrengthLabel'] =
    normStrength >= 2.2
      ? 'Strong'
      : normStrength >= 1.25
        ? 'Moderately Strong'
        : normStrength >= 0.55
          ? 'Moderate'
          : 'Weak';

  return {
    targetSellZone,
    targetBuyZone,
    internalStructures: trimmedStructures,
    areaSignals,
    channel,
    trendStrengthLabel,
    trendDirection,
  };
}
