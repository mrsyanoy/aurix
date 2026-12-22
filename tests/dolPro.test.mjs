import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDolPro, isDolSniperAligned } from '../src/dolPro.ts';

const M5 = 5 * 60_000;
const H1 = 60 * 60_000;
const H4 = 4 * H1;
const T0 = Date.UTC(2026, 11, 15, 0, 0);

function makeSeries() {
  const m5 = [];
  let px = 3600;
  for (let i = 0; i < 140; i++) {
    // Create swing high peak around bar 40 (3625), pullback to 3595, then rally to 3610
    const target = i < 40 ? 3600 + i * 0.6 : i < 90 ? 3624 - (i - 40) * 0.55 : 3596.5 + (i - 90) * 0.25;
    const open = px;
    const close = target;
    const high = Math.max(open, close) + 0.7;
    const low = Math.min(open, close) - 0.7;
    m5.push({ time: T0 + i * M5, open, high, low, close, volume: 100 });
    px = close;
  }
  const h1 = Array.from({ length: 40 }, (_, i) => ({
    time: T0 - (30 - i) * H1,
    open: 3580 + i * 0.7,
    high: 3582 + i * 0.7,
    low: 3578 + i * 0.7,
    close: 3581 + i * 0.7,
    volume: 500,
  }));
  const h4 = Array.from({ length: 20 }, (_, i) => ({
    time: T0 - (15 - i) * H4,
    open: 3560 + i * 2,
    high: 3565 + i * 2,
    low: 3558 + i * 2,
    close: 3563 + i * 2,
    volume: 2000,
  }));
  return { M5: m5, H1: h1, H4: h4 };
}

test('evaluateDolPro identifies an external liquidity draw outside the recent 12-bar range', () => {
  const series = makeSeries();
  const res = evaluateDolPro(series);
  assert.ok(res.target !== null, 'must find an external target');
  assert.ok(res.side === 1 || res.side === -1);
  assert.ok(['A+', 'A', 'B', 'C'].includes(res.grade));
  assert.ok(res.bandHigh !== null && res.bandLow !== null && res.bandHigh > res.bandLow);
  const recent12 = series.M5.slice(-12);
  const ceil = Math.max(...recent12.map((c) => c.high));
  const flr = Math.min(...recent12.map((c) => c.low));
  if (res.side === 1) assert.ok(res.target > ceil, 'bullish draw must be above recent 12-bar ceiling');
  else assert.ok(res.target < flr, 'bearish draw must be below recent 12-bar floor');
});

test('isDolSniperAligned only returns true for matching direction with Grade A or A+', () => {
  const base = {
    side: 1,
    target: 3625,
    bandHigh: 3626,
    bandLow: 3624,
    kind: 'LON-H',
    frame: 'SESSION',
    grade: 'A+',
    merged: 2,
    netVotes: 3,
    v5m: 1,
    v1h: 1,
    v4h: 1,
    sesVote: 0,
    pattern: '—',
    pot: 55,
    potSamples: 100,
    originTime: T0,
  };
  assert.equal(isDolSniperAligned('BUY', base), true);
  assert.equal(isDolSniperAligned('SELL', base), false);
  assert.equal(isDolSniperAligned('BUY', { ...base, grade: 'A' }), true);
  assert.equal(isDolSniperAligned('BUY', { ...base, grade: 'B' }), false);
  assert.equal(isDolSniperAligned('BUY', { ...base, grade: 'C' }), false);
  assert.equal(isDolSniperAligned('BUY', null), false);
});
