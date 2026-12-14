import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_LSR_SETTINGS,
  calculateRSI,
  evaluateLSR,
  mergeLsrSettings,
} from '../src/lsrEngine.ts';
import { TF_DURATION_MS } from '../src/engine.ts';

const M15 = TF_DURATION_MS.M15;
const BASE_TIME = Date.UTC(2026, 0, 5, 0, 0, 0);

function bar(idx, open, high, low, close, volume = 100) {
  return {
    time: BASE_TIME + idx * M15,
    open,
    high,
    low,
    close,
    volume,
  };
}

/**
 * Generates flat neutral candles centered at `mid` with a small oscillation
 * so no accidental pivots form unless explicitly injected.
 */
function flatSeries(count, mid = 2300, halfRange = 1) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = i % 2 === 0 ? mid - 0.1 : mid + 0.1;
    const c = i % 2 === 0 ? mid + 0.1 : mid - 0.1;
    out.push(bar(i, o, mid + halfRange, mid - halfRange, c));
  }
  return out;
}

/**
 * Builds a series with one clean confirmed BSL swing high at index `pivotIdx`
 * and optionally one clean confirmed SSL swing low at `lowPivotIdx`.
 */
function buildSwingHighSeries({ swingLen = 3, pivotPrice = 2320, base = 2300, total = 20 }) {
  const candles = flatSeries(total, base, 1);
  const pivotIdx = swingLen + 2;
  candles[pivotIdx] = bar(pivotIdx, base, pivotPrice, base - 1, base + 0.5);
  return { candles, pivotIdx, pivotPrice };
}

function buildSwingLowSeries({ swingLen = 3, pivotPrice = 2280, base = 2300, total = 20 }) {
  const candles = flatSeries(total, base, 1);
  const pivotIdx = swingLen + 2;
  candles[pivotIdx] = bar(pivotIdx, base, base + 1, pivotPrice, base - 0.5);
  return { candles, pivotIdx, pivotPrice };
}

test('mergeLsrSettings returns safe defaults and clamps out-of-range values', () => {
  assert.deepEqual(mergeLsrSettings(null), DEFAULT_LSR_SETTINGS);
  assert.equal(DEFAULT_LSR_SETTINGS.swingLen, 8);
  assert.equal(DEFAULT_LSR_SETTINGS.maxLevels, 12);
  assert.equal(DEFAULT_LSR_SETTINGS.confirmationMode, 'engulfing_or_rejection');
  assert.equal(DEFAULT_LSR_SETTINGS.cooldownBars, 5);
  assert.equal(DEFAULT_LSR_SETTINGS.enableSNR, false);
  assert.equal(DEFAULT_LSR_SETTINGS.showSNRZones, false);

  const merged = mergeLsrSettings({
    swingLen: 999,
    maxLevels: 0,
    confirmationMode: 'invalid_mode',
    useEMA: true,
    enableSNR: true,
  });
  assert.equal(merged.swingLen, 50);
  assert.equal(merged.maxLevels, 1);
  assert.equal(merged.confirmationMode, 'engulfing_or_rejection');
  assert.equal(merged.useEMA, true);
  assert.equal(merged.enableSNR, true);
});

test('calculateRSI returns Wilder series aligned to candles', () => {
  const up = Array.from({ length: 20 }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100.5 + i));
  const rsiUp = calculateRSI(up, 14);
  assert.equal(rsiUp.length, up.length);
  assert.equal(rsiUp[0], 50);
  assert.equal(rsiUp[13], 50);
  assert.equal(rsiUp[19], 100);

  const down = Array.from({ length: 20 }, (_, i) => bar(i, 200 - i, 201 - i, 199 - i, 199.5 - i));
  const rsiDown = calculateRSI(down, 14);
  assert.equal(rsiDown[19], 0);
});

test('detects confirmed BSL/SSL pivots and prunes active pools to maxLevels', () => {
  const swingLen = 2;
  const candles = flatSeries(40, 2300, 1);
  // Inject 4 well-separated descending swing highs and ascending swing lows
  // so subsequent pivots do not sweep earlier ones before pruning is tested
  const highIdxs = [4, 10, 16, 22];
  const lowIdxs = [7, 13, 19, 25];
  highIdxs.forEach((idx, k) => {
    candles[idx] = bar(idx, 2300, 2325 - k, 2299, 2300.5);
  });
  lowIdxs.forEach((idx, k) => {
    candles[idx] = bar(idx, 2300, 2301, 2275 + k, 2299.5);
  });

  const res = evaluateLSR(candles, { swingLen, maxLevels: 2 });
  assert.equal(res.activeBSL.length, 2);
  assert.equal(res.activeSSL.length, 2);
  assert.equal(res.activeBslCount, 2);
  assert.equal(res.activeSslCount, 2);
  // Oldest 2 pruned; latest 2 kept
  assert.deepEqual(
    res.activeBSL.map((l) => l.price),
    [2323, 2322],
  );
  assert.deepEqual(
    res.activeSSL.map((l) => l.price),
    [2277, 2278],
  );
  // Each pivot becomes active strictly AFTER `swingLen` right bars close
  for (const lvl of res.allLevels) {
    assert.equal(lvl.createdAtIndex, lvl.pivotIndex + swingLen);
  }
});

test('clean break invalidates BSL/SSL so later wick cannot trigger a false sweep', () => {
  const swingLen = 3;
  // BSL clean break case
  const bsl = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 16 });
  // Bar 10 closes ABOVE 2320 -> BROKEN
  bsl.candles[10] = bar(10, 2310, 2325, 2309, 2322);
  // Bar 12 spikes above 2320 and closes below with bearish rejection -> MUST NOT signal
  bsl.candles[12] = bar(12, 2319, 2326, 2315, 2316);

  const bslRes = evaluateLSR(bsl.candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    cooldownBars: 0,
  });
  assert.equal(bslRes.brokenLevels.length, 1);
  assert.equal(bslRes.brokenLevels[0].side, 'BSL');
  assert.equal(bslRes.brokenLevels[0].endedAtIndex, 10);
  assert.equal(bslRes.sweptLevels.length, 0);
  assert.equal(bslRes.signals.length, 0);

  // SSL clean break case
  const ssl = buildSwingLowSeries({ swingLen, pivotPrice: 2280, base: 2300, total: 16 });
  // Bar 10 closes BELOW 2280 -> BROKEN
  ssl.candles[10] = bar(10, 2290, 2291, 2275, 2278);
  // Bar 12 dips below 2280 and closes above -> MUST NOT signal
  ssl.candles[12] = bar(12, 2281, 2286, 2274, 2285);

  const sslRes = evaluateLSR(ssl.candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    cooldownBars: 0,
  });
  assert.equal(sslRes.brokenLevels.length, 1);
  assert.equal(sslRes.brokenLevels[0].side, 'SSL');
  assert.equal(sslRes.brokenLevels[0].endedAtIndex, 10);
  assert.equal(sslRes.sweptLevels.length, 0);
  assert.equal(sslRes.signals.length, 0);
});

test('BSL Sweep SELL and SSL Sweep BUY honor all 4 confirmation modes', () => {
  const swingLen = 3;

  // --- SELL: Bearish engulfing sweep of BSL at 2320 ---
  const sellEngulf = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 14 });
  // Prev bar (bar 10): bullish 2314 -> 2319
  sellEngulf.candles[10] = bar(10, 2314, 2319.5, 2313, 2319);
  // Bar 11: sweeps 2320 (high 2323), bearish engulfing (open 2319.5 >= 2319, close 2312 <= 2314), small upper wick
  sellEngulf.candles[11] = bar(11, 2319.5, 2323, 2311.5, 2312);

  assert.equal(
    evaluateLSR(sellEngulf.candles, { swingLen, confirmationMode: 'engulfing' }).signals[0]
      ?.confirmationType,
    'Engulfing',
  );
  assert.equal(
    evaluateLSR(sellEngulf.candles, { swingLen, confirmationMode: 'engulfing' }).signals[0]
      ?.direction,
    'SELL',
  );
  assert.equal(
    evaluateLSR(sellEngulf.candles, { swingLen, confirmationMode: 'rejection' }).signals.length,
    0,
  );
  assert.equal(
    evaluateLSR(sellEngulf.candles, { swingLen, confirmationMode: 'engulfing_or_rejection' })
      .signals[0]?.confirmationType,
    'Engulfing',
  );
  assert.equal(
    evaluateLSR(sellEngulf.candles, { swingLen, confirmationMode: 'reclaim_only' }).signals[0]
      ?.confirmationType,
    'Reclaim',
  );

  // --- SELL: Bearish rejection wick sweep of BSL at 2320 ---
  const sellRej = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 14 });
  // Prev bar (bar 10): bearish so NOT engulfing
  sellRej.candles[10] = bar(10, 2315, 2316, 2310, 2311);
  // Bar 11: body = 2 (2316 -> 2314), upperWick = 2323 - 2316 = 7 >= 2 * 1.5
  sellRej.candles[11] = bar(11, 2316, 2323, 2313.5, 2314);

  assert.equal(
    evaluateLSR(sellRej.candles, { swingLen, confirmationMode: 'engulfing' }).signals.length,
    0,
  );
  assert.equal(
    evaluateLSR(sellRej.candles, { swingLen, confirmationMode: 'rejection' }).signals[0]
      ?.confirmationType,
    'Rejection',
  );
  assert.equal(
    evaluateLSR(sellRej.candles, { swingLen, confirmationMode: 'engulfing_or_rejection' })
      .signals[0]?.confirmationType,
    'Rejection',
  );

  // --- BUY: Bullish engulfing sweep of SSL at 2280 ---
  const buyEngulf = buildSwingLowSeries({ swingLen, pivotPrice: 2280, base: 2300, total: 14 });
  // Prev bar (bar 10): bearish 2286 -> 2281
  buyEngulf.candles[10] = bar(10, 2286, 2287, 2280.5, 2281);
  // Bar 11: sweeps 2280 (low 2277), bullish engulfing (open 2280.5 <= 2281, close 2288 >= 2286)
  buyEngulf.candles[11] = bar(11, 2280.5, 2288.5, 2277, 2288);

  const buyEngulfRes = evaluateLSR(buyEngulf.candles, { swingLen, confirmationMode: 'engulfing' });
  assert.equal(buyEngulfRes.signals.length, 1);
  assert.equal(buyEngulfRes.signals[0].direction, 'BUY');
  assert.equal(buyEngulfRes.signals[0].confirmationType, 'Engulfing');
  assert.equal(buyEngulfRes.signals[0].setupType, 'SSL Sweep BUY');

  // --- BUY: Bullish rejection wick sweep of SSL at 2280 ---
  const buyRej = buildSwingLowSeries({ swingLen, pivotPrice: 2280, base: 2300, total: 14 });
  // Prev bar (bar 10): bullish so NOT engulfing
  buyRej.candles[10] = bar(10, 2285, 2289, 2284, 2288);
  // Bar 11: body = 2 (2284 -> 2286), lowerWick = 2284 - 2277 = 7 >= 2 * 1.5
  buyRej.candles[11] = bar(11, 2284, 2286.5, 2277, 2286);

  assert.equal(
    evaluateLSR(buyRej.candles, { swingLen, confirmationMode: 'engulfing' }).signals.length,
    0,
  );
  assert.equal(
    evaluateLSR(buyRej.candles, { swingLen, confirmationMode: 'rejection' }).signals[0]
      ?.confirmationType,
    'Rejection',
  );
  assert.equal(
    evaluateLSR(buyRej.candles, { swingLen, confirmationMode: 'reclaim_only' }).signals[0]
      ?.confirmationType,
    'Reclaim',
  );

  // --- Reclaim-only accepts plain sweep close back inside ---
  const plainSweep = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 13 });
  plainSweep.candles[11] = bar(11, 2317, 2321, 2316, 2319);
  assert.equal(
    evaluateLSR(plainSweep.candles, { swingLen, confirmationMode: 'engulfing_or_rejection' })
      .signals.length,
    0,
  );
  const reclaimRes = evaluateLSR(plainSweep.candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
  });
  assert.equal(reclaimRes.signals.length, 1);
  assert.equal(reclaimRes.signals[0].setupType, 'BSL Sweep SELL');
});

test('cooldownBars blocks stacked signals within cooldown window', () => {
  const swingLen = 2;
  const candles = flatSeries(22, 2300, 1);
  // Two distinct BSL swing highs confirmed before sweep bars (descending so pivot 2 does not sweep pivot 1)
  candles[4] = bar(4, 2300, 2318, 2299, 2300.5);
  candles[9] = bar(9, 2300, 2315, 2299, 2300.5);
  // First sweep at bar 12 (sweeps 2315)
  candles[12] = bar(12, 2312, 2316, 2311, 2311.5);
  // Second sweep at bar 14 (2 bars later, sweeps 2318)
  candles[14] = bar(14, 2314, 2319, 2313, 2313.5);

  const noCooldown = evaluateLSR(candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    cooldownBars: 0,
  });
  assert.equal(noCooldown.signals.length, 2);

  const withCooldown = evaluateLSR(candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    cooldownBars: 5,
  });
  assert.equal(withCooldown.signals.length, 1);
  assert.equal(withCooldown.signals[0].barIndex, 12);
});

test('optional useEMA and useRSI filters gate signals cleanly', () => {
  const swingLen = 3;
  // BSL sweep SELL at bar 11 with close ABOVE EMA (~2300) and RSI > 50
  const { candles } = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 20 });
  // Drift slightly upward leading into bar 11
  candles[10] = bar(10, 2310, 2319, 2309, 2318);
  candles[11] = bar(11, 2318, 2323, 2314, 2315); // close 2315 > EMA (~2302)

  const unfiltered = evaluateLSR(candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    rsiLen: 5,
    useEMA: false,
    useRSI: false,
  });
  assert.equal(unfiltered.signals.length, 1);
  assert.ok(unfiltered.signals[0].rsi > 50);

  const emaFiltered = evaluateLSR(candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    useEMA: true,
    emaLen: 10,
  });
  assert.equal(emaFiltered.signals.length, 0);

  const rsiFiltered = evaluateLSR(candles, {
    swingLen,
    confirmationMode: 'reclaim_only',
    useRSI: true,
    rsiLen: 5,
    rsiSellMax: 45,
  });
  assert.equal(rsiFiltered.signals.length, 0);
});

test('enableSNR tags LSR + SNR Confluence and boosts confidence vs pure LSR', () => {
  const swingLen = 3;
  const { candles } = buildSwingLowSeries({ swingLen, pivotPrice: 2280, base: 2300, total: 14 });
  candles[10] = bar(10, 2286, 2287, 2280.5, 2281);
  candles[11] = bar(11, 2280.5, 2288.5, 2277, 2288);

  const snrZones = [
    {
      id: 'zone-buy-1',
      type: 'SnR Support',
      side: 'BUY',
      priceLow: 2278,
      priceHigh: 2282,
      midpoint: 2280,
      touches: 3,
      originTime: BASE_TIME,
      source: 'H1 Swing',
      active: true,
    },
  ];

  const pure = evaluateLSR(
    candles,
    { swingLen, confirmationMode: 'engulfing', enableSNR: false },
    { snrZones, symbol: 'XAUUSD' },
  );
  const confluence = evaluateLSR(
    candles,
    { swingLen, confirmationMode: 'engulfing', enableSNR: true },
    { snrZones, symbol: 'XAUUSD' },
  );

  assert.equal(pure.snrLayerOn, false);
  assert.equal(pure.signals[0].hasSnrConfluence, false);
  assert.equal(pure.signals[0].setupType, 'SSL Sweep BUY');

  assert.equal(confluence.snrLayerOn, true);
  assert.equal(confluence.signals[0].hasSnrConfluence, true);
  assert.equal(confluence.signals[0].setupType, 'LSR + SNR Confluence');
  assert.equal(confluence.signals[0].matchedZoneLabel, 'SnR Support');
  assert.ok(confluence.signals[0].confidence > pure.signals[0].confidence);
});

test('evalCloseMs strictly ignores unclosed forming candle (non-repainting)', () => {
  const swingLen = 3;
  const { candles } = buildSwingHighSeries({ swingLen, pivotPrice: 2320, base: 2300, total: 12 });
  // Bar 11 is the forming candle attempting a sweep
  candles[11] = bar(11, 2317, 2325, 2315, 2316);
  const closeBeforeBar11 = candles[10].time + M15;

  const beforeClose = evaluateLSR(
    candles,
    { swingLen, confirmationMode: 'reclaim_only' },
    { timeframe: 'M15', evalCloseMs: closeBeforeBar11 },
  );
  assert.equal(beforeClose.lastClosedBarTime, candles[10].time);
  assert.equal(beforeClose.signals.length, 0);
  assert.equal(beforeClose.status, 'WAIT');

  // Mutating the unclosed bar 11 must produce identical output
  const mutated = candles.slice();
  mutated[11] = bar(11, 2317, 2400, 2200, 2210);
  const afterMutation = evaluateLSR(
    mutated,
    { swingLen, confirmationMode: 'reclaim_only' },
    { timeframe: 'M15', evalCloseMs: closeBeforeBar11 },
  );
  assert.deepEqual(afterMutation, beforeClose);

  // Once bar 11 closes, the sweep SELL triggers and status becomes SELL
  const afterClose = evaluateLSR(
    candles,
    { swingLen, confirmationMode: 'reclaim_only' },
    { timeframe: 'M15', evalCloseMs: candles[11].time + M15 },
  );
  assert.equal(afterClose.lastClosedBarTime, candles[11].time);
  assert.equal(afterClose.signals.length, 1);
  assert.equal(afterClose.status, 'SELL');
});
