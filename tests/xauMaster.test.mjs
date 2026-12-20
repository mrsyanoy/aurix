import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG, XAU_MASTER_CONFIG, computeTradeLevels } from '../src/engine.ts';
import {
  applyXauMasterDecision,
  classifyTrendStrength,
  computeHtfBias,
  evaluateXauMaster,
  resolveZones,
} from '../src/xauMaster.ts';

const T0 = Date.parse('2026-12-14T00:00:00Z');
const M15 = 15 * 60_000;

/** Candles built from a close path: open = previous close, wicks +/-0.5. */
function fromCloses(closes, tfMs = M15, start = closes[0]) {
  let prev = start;
  return closes.map((close, i) => {
    const open = prev;
    prev = close;
    return {
      time: T0 + i * tfMs,
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.5,
      close,
      volume: 10,
    };
  });
}

const SMALL = { srLength: 12, atrLen: 6, pivLen: 2, regLen: 12, adxLen: 5 };

// Down leg, bearish break, then a rally that breaks the lower high: a bullish CHoCH.
const CLOSES = [
  110, 108, 106, 104, 102, 100, 98, 96, 98, 100, 102, 100, 98, 96, 94, 92, 90, 92, 94, 96, 98, 100, 102, 104, 106,
];

test('Target Signal zones follow the Pine band: highest high / lowest low +- ATR*0.65', () => {
  const candles = fromCloses(CLOSES);
  const xm = evaluateXauMaster(candles, [], SMALL);
  const window = candles.slice(-SMALL.srLength);
  const hi = Math.max(...window.map((c) => c.high));
  const lo = Math.min(...window.map((c) => c.low));
  assert.ok(xm.sellZone && xm.buyZone);
  assert.equal(xm.sellZone.side, 'SELL');
  assert.equal(xm.buyZone.side, 'BUY');
  assert.equal(xm.sellZone.source, 'Target Signal');
  const half = (xm.sellZone.priceHigh - xm.sellZone.priceLow) / 1.4; // 0.4 above + 1.0 below
  assert.ok(Math.abs(xm.sellZone.priceLow - (hi - half)) < 0.02);
  assert.ok(Math.abs(xm.sellZone.priceHigh - (hi + half * 0.4)) < 0.02);
  assert.ok(Math.abs(xm.buyZone.priceHigh - (lo + half)) < 0.02);
  assert.ok(Math.abs(xm.buyZone.priceLow - (lo - half * 0.4)) < 0.02);
});

test('i-CHoCH fires when a bullish break follows a bearish trend, i-BoS when it continues', () => {
  const xm = evaluateXauMaster(fromCloses(CLOSES), [], SMALL);
  const tags = xm.tags.map((t) => [t.type, t.direction]);
  assert.deepEqual(tags, [['i-BoS', 'SELL'], ['i-CHoCH', 'BUY']]);
  assert.equal(xm.structures.length, 2);
  assert.deepEqual(xm.structures.map((s) => s.type), ['BOS', 'CHoCH']);
  assert.equal(xm.signals.length, 1);
  assert.equal(xm.signals[0].direction, 'BUY');
  assert.equal(xm.signals[0].kind, 'i-CHoCH');
  assert.equal(xm.latestSignal.id, xm.signals[0].id);
});

test('non-repainting: adding a later candle never changes earlier signals or structure tags', () => {
  const candles = fromCloses(CLOSES);
  const base = evaluateXauMaster(candles.slice(0, -3), [], SMALL);
  const full = evaluateXauMaster(candles, [], SMALL);
  const keep = (list) => list.map((x) => x.id ?? `${x.type}-${x.breakTime}`);
  const fullTagIds = new Set(keep(full.tags));
  for (const id of keep(base.tags)) assert.ok(fullTagIds.has(id), `tag ${id} changed after new candles`);
  const fullSignalIds = new Set(full.signals.map((s) => s.id));
  for (const s of base.signals) assert.ok(fullSignalIds.has(s.id), `signal ${s.id} changed after new candles`);
});

test('an unconfirmed last pivot is never used: pivots need pivLen closed bars after them', () => {
  const candles = fromCloses([100, 101, 102, 103, 104, 105, 106, 105, 104]);
  const xm = evaluateXauMaster(candles, [], { ...SMALL, srLength: 8, atrLen: 4 });
  // The only possible pivot (bar 6) needs 2 bars after it; a break needs a later close above it.
  assert.equal(xm.signals.length, 0);
});

test('trend channel is a linear regression of closes with population stdev * multiplier', () => {
  const closes = Array.from({ length: 20 }, (_, i) => 100 + i * 2);
  const xm = evaluateXauMaster(fromCloses(closes), [], { ...SMALL, regLen: 12 });
  assert.ok(xm.channel);
  assert.equal(xm.channel.endIndex - xm.channel.startIndex, 11);
  assert.ok(Math.abs(xm.channel.midEnd - closes[closes.length - 1]) < 0.02, 'regression end sits on a perfect line');
  assert.ok(Math.abs(xm.channel.midEnd - xm.channel.midStart - 22) < 0.02);
  // stdev of 12 evenly spaced steps of 2: 2 * sqrt((12^2 - 1) / 12) = 6.8905...; x2.0 default
  assert.ok(Math.abs(xm.channel.deviation - 13.78) < 0.05);
});

test('Trend Strength labels use the ADX thresholds 20 and 35', () => {
  assert.equal(classifyTrendStrength(36), 'Strong');
  assert.equal(classifyTrendStrength(35), 'Strong');
  assert.equal(classifyTrendStrength(20), 'Moderately Strong');
  assert.equal(classifyTrendStrength(19.9), 'Weak');
});

test('H1 bias: bullish only when close > EMA50 > EMA200, bearish for the mirror', () => {
  const H = 60 * 60_000;
  const up = fromCloses(Array.from({ length: 260 }, (_, i) => 2000 + i), H);
  const down = fromCloses(Array.from({ length: 260 }, (_, i) => 3000 - i), H);
  assert.equal(computeHtfBias(up), 'BULLISH');
  assert.equal(computeHtfBias(down), 'BEARISH');
  assert.equal(computeHtfBias([]), 'NEUTRAL');
});

test('HTF filter blocks counter-bias signals only when enabled', () => {
  const candles = fromCloses(CLOSES);
  const H = 60 * 60_000;
  const bearHtf = fromCloses(Array.from({ length: 260 }, (_, i) => 3000 - i), H);
  const off = evaluateXauMaster(candles, bearHtf, { ...SMALL, useHtfFilter: false });
  const on = evaluateXauMaster(candles, bearHtf, { ...SMALL, useHtfFilter: true });
  assert.ok(on.signals.every((s) => s.direction === 'SELL' || s.htfBias !== 'BEARISH'));
  assert.ok(off.signals.length >= on.signals.length);
});

test('resolveZones only switches to Target Signal zones when zoneEngine is xauMaster', () => {
  const candles = fromCloses(Array.from({ length: 160 }, (_, i) => 2300 + Math.sin(i / 5) * 12));
  const byTf = { M5: candles, M15: candles, M30: candles, H1: candles, H4: candles };
  const legacy = resolveZones(byTf, 2300, DEFAULT_CONFIG);
  const master = resolveZones(byTf, 2300, XAU_MASTER_CONFIG);
  assert.ok(master.length === 2 && master.every((z) => z.source === 'Target Signal'));
  assert.ok(legacy.every((z) => z.source !== 'Target Signal'));
});

test('applyXauMasterDecision stays WAIT without a signal on the closed bar and respects the volatility shield', () => {
  const candles = fromCloses(CLOSES);
  const xm = evaluateXauMaster(candles, [], SMALL);
  const ai = {
    status: 'BUY',
    candidateDirection: 'BUY',
    confluenceScore: 90,
    threshold: 60,
    biasSummary: 'legacy',
    alignmentBadge: 'SELARI',
    alignmentHeadline: '',
    nearestZone: null,
    nearestBuyZone: null,
    nearestSellZone: null,
    distanceToNearestZonePips: 0,
    distanceToBuyZonePips: 0,
    distanceToSellZonePips: 0,
    checks: { zoneRetest: false, directionalStructureBreak: false, mtfBiasAligned: false },
    factors: [],
    m15CloseTime: 0,
    m15ClosePrice: 0,
  };
  assert.equal(applyXauMasterDecision(ai, xm, 123).status, 'WAIT');

  const sig = xm.signals[0];
  assert.ok(sig, 'scenario must produce a signal');
  const fired = applyXauMasterDecision(ai, xm, sig.time);
  assert.equal(fired.status, sig.direction);
  assert.ok(fired.confluenceScore >= 60 && fired.confluenceScore <= 100);
  assert.equal(fired.nearestZone?.source, 'Area Signal');
  const blocked = applyXauMasterDecision({ ...ai, volatility: { signalBlocked: true } }, xm, sig.time);
  assert.equal(blocked.status, 'WAIT');
});

test('SL is clamped outside a nearby entry zone but never dragged to a far-away zone', () => {
  const base = {
    status: 'SELL',
    candidateDirection: 'SELL',
    confluenceScore: 100,
    threshold: 60,
    biasSummary: '',
    alignmentBadge: 'SELARI',
    alignmentHeadline: '',
    nearestBuyZone: null,
    distanceToNearestZonePips: 0,
    distanceToBuyZonePips: 0,
    distanceToSellZonePips: 0,
    checks: { zoneRetest: true, directionalStructureBreak: true, mtfBiasAligned: true },
    factors: [],
    m15CloseTime: 0,
    m15ClosePrice: 3631.24,
  };
  const zone = (low, high) => ({
    id: 'Z', type: 'SnR Resistance', side: 'SELL', priceLow: low, priceHigh: high,
    midpoint: (low + high) / 2, touches: 1, originTime: 0, source: 'Area Signal', active: true,
  });

  const near = zone(3634.85, 3637.85);
  const levelsNear = computeTradeLevels({ ...base, nearestZone: near, nearestSellZone: near }, 3631.24, DEFAULT_CONFIG);
  assert.ok(levelsNear.slPrice > near.priceHigh, 'SL must sit above the sell zone');

  const far = zone(3700, 3705);
  const levelsFar = computeTradeLevels({ ...base, nearestZone: far, nearestSellZone: far }, 3631.24, DEFAULT_CONFIG);
  assert.equal(levelsFar.slPips, DEFAULT_CONFIG.slPips, 'a far zone must not inflate the stop');
});
