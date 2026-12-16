import assert from 'node:assert/strict';
import test from 'node:test';
import { computeTradeLevels, DEFAULT_CONFIG } from '../src/engine.ts';
import { computeThirdEyeOverlay } from '../src/thirdEye.ts';

function makeTrendCandles(count = 60, start = 3700, step = -0.8) {
  const candles = [];
  const baseTime = Date.parse('2026-12-16T00:00:00Z');
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.7) * 2.2;
    const open = start + i * step + wave;
    const close = open + step * 0.6 + (i % 4 === 0 ? -step * 1.4 : 0);
    const high = Math.max(open, close) + 1.1;
    const low = Math.min(open, close) - 1.1;
    candles.push({
      time: baseTime + i * 5 * 60_000,
      open,
      high,
      low,
      close,
      volume: 100,
    });
  }
  return candles;
}

test('computeThirdEyeOverlay detects Target zones, internal structures, Area Signals, channel and Trend Strength', () => {
  const candles = makeTrendCandles(70, 3750, -0.75);
  const zones = [
    {
      id: 'SELL-TOP',
      type: 'SBR',
      side: 'SELL',
      priceLow: 3748,
      priceHigh: 3752,
      midpoint: 3750,
      touches: 3,
      originTime: candles[0].time,
      source: 'H1 Swing',
      active: true,
    },
    {
      id: 'BUY-BOT',
      type: 'RBS',
      side: 'BUY',
      priceLow: 3695,
      priceHigh: 3699,
      midpoint: 3697,
      touches: 2,
      originTime: candles[0].time,
      source: 'H1 Swing',
      active: true,
    },
  ];

  const overlay = computeThirdEyeOverlay(candles, zones);
  assert.equal(overlay.targetSellZone?.id, 'SELL-TOP');
  assert.equal(overlay.targetBuyZone?.id, 'BUY-BOT');
  assert.ok(overlay.channel !== null);
  assert.equal(overlay.channel.slopeDir, 'DOWN');
  assert.equal(overlay.trendDirection, 'BEAR');
  assert.ok(overlay.internalStructures.length > 0);
  assert.ok(overlay.areaSignals.length > 0);
  assert.match(overlay.areaSignals[0].label, /^Area Signal : /);
});

test('computeTradeLevels places SL strictly outside nearestZone with buffer (never inside Entry Zone)', () => {
  const sellZone = {
    id: 'SELL-1',
    type: 'SBR',
    side: 'SELL',
    priceLow: 3634.85,
    priceHigh: 3637.85,
    midpoint: 3636.35,
    touches: 2,
    originTime: 0,
    source: 'H1 Swing',
    active: true,
  };

  const aiMock = {
    status: 'SELL',
    candidateDirection: 'SELL',
    confluenceScore: 100,
    threshold: 60,
    biasSummary: 'SELL',
    alignmentBadge: 'ALIGNED',
    alignmentHeadline: 'BEAR',
    nearestZone: sellZone,
    nearestBuyZone: null,
    nearestSellZone: sellZone,
    distanceToBuyPips: null,
    distanceToSellPips: 36,
    checks: {
      zoneRetest: true,
      directionalStructureBreak: true,
      mtfBiasAligned: true,
      sessionActive: true,
      candleConfirmed: true,
      volatilitySafe: true,
    },
    factors: [],
    m15CloseTime: 0,
    m15ClosePrice: 3631.24,
  };

  const levels = computeTradeLevels(aiMock, 3631.24, DEFAULT_CONFIG);
  assert.ok(
    levels.slPrice > sellZone.priceHigh,
    `Expected SL (${levels.slPrice}) strictly above Sell Zone high (${sellZone.priceHigh})`
  );
  assert.ok(levels.slPips > 60);
});
