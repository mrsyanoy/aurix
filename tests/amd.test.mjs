import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeAMD } from '../src/amd.ts';

const M15 = 15 * 60_000;
const DAY = Date.UTC(2026, 11, 22, 0, 0); // 2026-12-22 00:00 UTC

function buildDayCandles(postAsiaBars) {
  const out = [];
  // Asia session: 00:00–05:45 UTC (24 x M15 bars) ranging 3600..3610
  for (let i = 0; i < 24; i++) {
    out.push({
      time: DAY + i * M15,
      open: 3605,
      high: i === 10 ? 3610 : 3608,
      low: i === 15 ? 3600 : 3602,
      close: 3605,
      volume: 100,
    });
  }
  for (let i = 0; i < postAsiaBars.length; i++) {
    out.push({
      time: DAY + (24 + i) * M15,
      volume: 120,
      ...postAsiaBars[i],
    });
  }
  return out;
}

test('analyzeAMD detects Asia High sweep -> Bearish MSS DISTRIBUTION SELL', () => {
  const candles = buildDayCandles([
    { open: 3606, high: 3612.5, low: 3604, close: 3607 }, // sweeps Asia High (3610)
    { open: 3607, high: 3608, low: 3601, close: 3601.5 }, // closes below local swing low (3602) -> MSS SELL
  ]);
  const res = analyzeAMD(candles);
  assert.equal(res.phase, 'DISTRIBUTION');
  assert.equal(res.signal, 'SELL');
  assert.equal(res.asiaHigh, 3610);
  assert.equal(res.asiaLow, 3600);
  assert.ok(res.mssLevel !== null);
});

test('analyzeAMD detects INVALID_CHOP when both Asia High and Asia Low are swept', () => {
  const candles = buildDayCandles([
    { open: 3606, high: 3612.5, low: 3604, close: 3607 },
    { open: 3607, high: 3608, low: 3598.5, close: 3601 },
  ]);
  const res = analyzeAMD(candles);
  assert.equal(res.phase, 'INVALID_CHOP');
  assert.equal(res.signal, 'NEUTRAL');
});

test('analyzeAMD does not mix same day-of-month from previous month', () => {
  const prevMonthDay = Date.UTC(2026, 10, 22, 2, 0); // Nov 22 (same UTC date=22!)
  const candles = [
    { time: prevMonthDay, open: 3900, high: 3950, low: 3890, close: 3920, volume: 100 },
    ...buildDayCandles([{ open: 3605, high: 3609, low: 3601, close: 3606 }]),
  ];
  const res = analyzeAMD(candles);
  assert.equal(res.asiaHigh, 3610, 'must ignore Nov 22 high 3950');
  assert.equal(res.phase, 'WAITING_MANIPULATION');
});
