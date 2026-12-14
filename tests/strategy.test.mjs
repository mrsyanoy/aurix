import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSignalsByPeriod, computePerformanceStats, evaluateVolatilityShield, DEFAULT_CONFIG, TF_DURATION_MS } from '../src/engine.ts';
import { evaluateClosed, settle } from '../worker/strategy.ts';

import { snapshot, closeMs, minute } from './fixture.mjs';

function rawBar(index, low, high) {
  return { time: closeMs + index * minute, low, high, open: low, close: high, volume: 1 };
}

test('the same completed candles yield one stable ID, entry, zone and session despite later quotes', () => {
  const feed = snapshot(1);
  const result = evaluateClosed(feed, closeMs);
  const { ai, active } = result;
  assert.equal(ai.m15CloseTime, closeMs);
  assert.equal(ai.status, 'BUY');
  assert.equal(active.id, `LIVE-${closeMs}`);
  assert.equal(active.timestampMs, closeMs);
  assert.equal(active.entryPrice, 2329.5);
  assert.equal(active.levels.entryPrice, active.entryPrice);
  assert.equal(active.levels.tp1Price, 2332.5);
  assert.equal(active.levels.slPrice, 2323.5);
  assert.equal(active.zoneLow, 2326.35);
  assert.equal(active.zoneHigh, 2329.35);
  assert.equal(active.zoneLabel, 'RBS');
  assert.equal(active.structureLabel, 'BOS');
  assert.equal(active.session, 'London');
  assert.equal(active.basisOffsetUsd, 12.75);
  assert.equal('outcome' in active, false);
  assert.equal('pips' in active, false);

  for (const [tf, bars] of Object.entries(feed.candlesByTf)) {
    const time = bars.at(-1).time + TF_DURATION_MS[tf];
    bars.push({ time, open: 2300, high: 2310, low: 900, close: 950, volume: 2 });
  }
  feed.lastPrice = 950;
  feed.updatedAtMs += minute;
  assert.deepEqual(evaluateClosed(feed, closeMs), result);
});

test('WAIT never produces a position or performance record', () => {
  const { ai, active } = evaluateClosed(snapshot(0), closeMs);
  assert.equal(ai.status, 'WAIT');
  assert.equal(active, null);
});

test('refuse demo, missing calibration, misaligned times and stale M15 data', () => {
  const feed = snapshot(1);
  assert.throws(() => evaluateClosed({ ...feed, isDemo: true }, closeMs), /live snapshot/);
  assert.throws(() => evaluateClosed({ ...feed, basisOffsetUsd: NaN }, closeMs), /live snapshot/);
  assert.throws(() => evaluateClosed(feed, closeMs + 1), /close time/);
  feed.candlesByTf.M15.pop();
  assert.throws(() => evaluateClosed(feed, closeMs), /Missing M15/);
});

test('a BUY ignores earlier bars, uses its initial offset and stops at the first TP1 touch', () => {
  const feed = snapshot(1);
  const { active } = evaluateClosed(feed, closeMs);
  feed.basisOffsetUsd = 100;
  const earlier = rawBar(-1, 2200, 2400);
  const inside = rawBar(0, 2310.76, 2319.74);
  assert.equal(settle(active, [earlier, inside]), null);

  const tp = rawBar(1, 2316, 2319.75);
  const sl = rawBar(2, 2310.75, 2316);
  assert.deepEqual(settle(active, [sl, earlier, inside, tp]), {
    ...active, outcome: 'TP1 Hit', pips: 30, closedAtMs: closeMs + 2 * minute,
  });
  assert.equal(settle(active, [sl]).pips, -60);
});

test('SELL uses inverted levels and a negative basis, recording only the first reached level', () => {
  const { active } = evaluateClosed(snapshot(-1, -5), closeMs);
  assert.equal(active.direction, 'SELL');
  assert.equal(active.entryPrice, 2270.5);
  const stop = rawBar(0, 2275, 2281.5);
  const target = rawBar(1, 2272.5, 2275);
  assert.deepEqual(settle(active, [stop, target]), {
    ...active, outcome: 'Stop Loss', pips: -60, closedAtMs: closeMs + minute,
  });
  assert.deepEqual(settle(active, [target]), {
    ...active, outcome: 'TP1 Hit', pips: 30, closedAtMs: closeMs + 2 * minute,
  });
});

test('a candle hitting both levels has no inferred win or loss in either direction', () => {
  for (const sign of [1, -1]) {
    const { active } = evaluateClosed(snapshot(sign), closeMs);
    assert.equal(settle(active, [rawBar(0, 2200, 2400), rawBar(1, 2100, 2200)]), 'ambiguous');
  }
});

test('performance includes only settled outcomes and no additional credit for TP2 or TP3', () => {
  const { active } = evaluateClosed(snapshot(1, 0), closeMs);
  const win = settle(active, [rawBar(0, 2328, 2350)]);
  const loss = settle({ ...active, id: 'another' }, [rawBar(0, 2320, 2330)]);
  const stats = computePerformanceStats([win, loss]);
  assert.equal(stats.totalSignals, 2);
  assert.equal(stats.netPips, -30);
  assert.equal(stats.winRate, 50);
});

test('performance follows the close date in MYT, even when opened the previous day', () => {
  const midnight = Date.UTC(2026,11,10,16);
  const today = { timestampMs: midnight - 20*minute, closedAtMs: midnight + minute };
  const older = { timestampMs: midnight - 29*minute, closedAtMs: midnight - minute };
  assert.deepEqual(filterSignalsByPeriod([today, older], 'Hari', midnight + minute), [today]);
});

test('volatility shield activates Monday open cooldown and expands dynamic SL on ATR spikes', () => {
  const feed = snapshot(1);
  // Monday 07:00 MYT = Sunday 23:00 UTC (2026-12-14 is Monday)
  const mondayOpenUtc = Date.UTC(2026, 11, 13, 23, 0, 0);
  const mondayShield = evaluateVolatilityShield(feed.candlesByTf.M15, DEFAULT_CONFIG, mondayOpenUtc);
  assert.equal(mondayShield.regime, 'MONDAY_OPEN');
  assert.equal(mondayShield.mondayCooldown, true);
  assert.equal(mondayShield.defenseMode, true);

  // Spike recent M15 candles to >2.2x baseline ATR on a normal Tuesday London session
  const spiked = feed.candlesByTf.M15.map((c, idx, arr) =>
    idx >= arr.length - 10
      ? { ...c, high: c.close + 5.5, low: c.close - 5.5 }
      : c
  );
  const tuesdayLondonUtc = Date.UTC(2026, 11, 15, 8, 0, 0);
  const spikeShield = evaluateVolatilityShield(spiked, DEFAULT_CONFIG, tuesdayLondonUtc);
  assert.equal(spikeShield.defenseMode, true);
  assert.ok(spikeShield.atrRatio >= 1.8);
  assert.ok(spikeShield.recommendedSlPips > DEFAULT_CONFIG.slPips);
  assert.ok(spikeShield.lotScale < 1);
});
