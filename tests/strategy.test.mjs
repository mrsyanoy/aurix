import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSignalsByPeriod, computePerformanceStats, evaluateVolatilityShield, getNextKillzoneStartMs, getXauMarketStatus, isXauMarketOpen, DEFAULT_CONFIG, TF_DURATION_MS } from '../src/engine.ts';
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

test('a BUY ignores earlier bars, arms Breakeven at +45p (not +30p), and settles at TP2 or Breakeven', () => {
  const feed = snapshot(1);
  const { active } = evaluateClosed(feed, closeMs);
  feed.basisOffsetUsd = 100;
  // entry=2329.5, offset=12.75 => raw entry=2316.75, TP1(+30p)=2319.75, BE(+45p)=2321.25, TP2(+60p)=2322.75, SL=2310.75
  const earlier = rawBar(-1, 2200, 2400);
  const inside = rawBar(0, 2310.76, 2319.74);
  assert.equal(settle({ ...active }, [earlier, inside]), null);

  // Reaching +30p (TP1) alone does NOT prematurely arm Breakeven
  const tp1OnlyBar = rawBar(1, 2316, 2320.0);
  const notYetBe = { ...active };
  assert.equal(settle(notYetBe, [earlier, inside, tp1OnlyBar]), null);
  assert.equal(Boolean(notYetBe.breakevenArmed), false);

  // Reaching +45p arms Breakeven (stays open), then pulling back to entry closes as Breakeven (0p)
  const beTriggerBar = rawBar(1, 2316, 2321.25);
  const beCopy = { ...active };
  assert.equal(settle(beCopy, [earlier, inside, beTriggerBar]), null);
  assert.equal(beCopy.breakevenArmed, true);
  const pullbackToEntry = rawBar(2, 2316.75, 2319);
  assert.deepEqual(settle(beCopy, [pullbackToEntry]), {
    ...beCopy, outcome: 'Breakeven', pips: 0, closedAtMs: closeMs + 3 * minute,
  });

  // Continuing from +45p to TP2 settles as TP2 Hit (+60p)
  const tp2Bar = rawBar(2, 2318, 2322.75);
  const sl = rawBar(3, 2310.75, 2316);
  const tpCopy = { ...active };
  assert.deepEqual(settle(tpCopy, [sl, earlier, inside, beTriggerBar, tp2Bar]), {
    ...tpCopy, breakevenArmed: true, breakevenArmedAtMs: closeMs + 2 * minute, outcome: 'TP2 Hit', pips: 60, closedAtMs: closeMs + 3 * minute,
  });
  assert.equal(settle({ ...active }, [sl]).pips, -60);
});

test('SELL uses inverted levels and a negative basis, arming BE at +45p and settling at TP2 or SL', () => {
  const { active } = evaluateClosed(snapshot(-1, -5), closeMs);
  assert.equal(active.direction, 'SELL');
  assert.equal(active.entryPrice, 2270.5);
  // basis=-5 => raw entry=2275.5, BE(+45p)=2271.0, TP2(+60p)=2269.5, SL=2281.5
  const stop = rawBar(0, 2275, 2281.5);
  const beTrigger = rawBar(1, 2271.0, 2275);
  const tp2 = rawBar(2, 2269.5, 2273);
  assert.deepEqual(settle({ ...active }, [stop, beTrigger]), {
    ...active, outcome: 'Stop Loss', pips: -60, closedAtMs: closeMs + minute,
  });
  const sCopy = { ...active };
  assert.equal(settle(sCopy, [beTrigger]), null);
  assert.equal(sCopy.breakevenArmed, true);
  assert.deepEqual(settle(sCopy, [tp2]), {
    ...sCopy, outcome: 'TP2 Hit', pips: 60, closedAtMs: closeMs + 3 * minute,
  });
});

test('a candle hitting both levels has no inferred win or loss in either direction', () => {
  for (const sign of [1, -1]) {
    const { active } = evaluateClosed(snapshot(sign), closeMs);
    assert.equal(settle({ ...active }, [rawBar(0, 2200, 2400), rawBar(1, 2100, 2200)]), 'ambiguous');
    assert.equal(settle({ ...active, breakevenArmed: true }, [rawBar(0, 2200, 2400)]), 'ambiguous');
  }
});

test('performance tracks TP2 wins, Breakeven (0p) and Stop Loss accurately', () => {
  const { active } = evaluateClosed(snapshot(1, 0), closeMs);
  const win = settle({ ...active }, [rawBar(0, 2328, 2350)]);
  const be = settle({ ...active, id: 'be-1', breakevenArmed: true }, [rawBar(0, 2329.5, 2331)]);
  const loss = settle({ ...active, id: 'another' }, [rawBar(0, 2320, 2330)]);
  const stats = computePerformanceStats([win, be, loss]);
  assert.equal(stats.totalSignals, 3);
  assert.equal(stats.tpHitCount, 1);
  assert.equal(stats.breakevenCount, 1);
  assert.equal(stats.stopLossCount, 1);
  assert.equal(stats.netPips, 0);
});

test('XAU market hours automatically close on weekends in New York time (winter & summer DST)', () => {
  // Winter (EST = UTC-5): Fri 16:59 ET = Fri 21:59 UTC (OPEN), Fri 17:00 ET = Fri 22:00 UTC (CLOSED)
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 18, 21, 59)), true);
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 18, 22, 0)), false);
  // Saturday & Sunday midday MYT -> CLOSED
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 19, 10, 0)), false);
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 20, 12, 0)), false);
  // Winter reopen: Sun 18:00 ET = Sun 23:00 UTC (Mon 07:00 MYT) -> OPEN
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 20, 22, 59)), false);
  assert.equal(isXauMarketOpen(Date.UTC(2026, 11, 20, 23, 0)), true);
  // Summer DST (EDT = UTC-4): Fri 17:00 EDT = Fri 21:00 UTC (Sat 05:00 MYT) -> CLOSED
  assert.equal(isXauMarketOpen(Date.UTC(2026, 6, 17, 20, 59)), true);
  assert.equal(isXauMarketOpen(Date.UTC(2026, 6, 17, 21, 0)), false);
  // Summer reopen: Sun 18:00 EDT = Sun 22:00 UTC (Mon 06:00 MYT) -> OPEN
  assert.equal(isXauMarketOpen(Date.UTC(2026, 6, 19, 21, 59)), false);
  assert.equal(isXauMarketOpen(Date.UTC(2026, 6, 19, 22, 0)), true);
  assert.match(getXauMarketStatus(Date.UTC(2026, 11, 20, 12, 0)).reasonBm, /hujung minggu/i);
});

test('getNextKillzoneStartMs jumps cleanly to the next MYT Killzone window', () => {
  const MYT = 8 * 3600_000;
  // 15:30 MYT (London) -> 21:00 MYT (NY)
  assert.equal(getNextKillzoneStartMs(Date.UTC(2026, 11, 10, 15, 30) - MYT), Date.UTC(2026, 11, 10, 21, 0) - MYT);
  // 22:00 MYT (NY) -> next day 08:00 MYT (Asia)
  assert.equal(getNextKillzoneStartMs(Date.UTC(2026, 11, 10, 22, 0) - MYT), Date.UTC(2026, 11, 11, 8, 0) - MYT);
  // 09:00 MYT (Asia) -> 15:00 MYT (London)
  assert.equal(getNextKillzoneStartMs(Date.UTC(2026, 11, 10, 9, 0) - MYT), Date.UTC(2026, 11, 10, 15, 0) - MYT);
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
