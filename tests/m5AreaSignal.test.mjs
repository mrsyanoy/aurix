import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateM5AreaSignal } from '../src/m5AreaSignal.ts';

const M5 = 5 * 60_000;
const H1 = 60 * 60_000;
const T0 = Date.UTC(2026, 11, 15, 7, 0);

function makeH1Trend(dir) {
  return Array.from({ length: 240 }, (_, i) => {
    const close = dir === 'BULL' ? 3500 + i * 0.8 : 3700 - i * 0.8;
    const open = close - (dir === 'BULL' ? 0.5 : -0.5);
    return {
      time: T0 - (240 - i) * H1,
      open,
      high: Math.max(open, close) + 0.4,
      low: Math.min(open, close) - 0.4,
      close,
      volume: 100,
    };
  });
}

/** Build an M5 series that forms a pivot high, breaks it upward off a bearish OB, then retests & rejects the OB. */
function makeBullRetestSeries() {
  const bars = [];
  let t = T0;
  const push = (open, high, low, close) => {
    bars.push({ time: t, open, high, low, close, volume: 50 });
    t += M5;
  };
  // Warmup trending up for ADX >= 20
  for (let i = 0; i < 30; i++) {
    const o = 3600 + i * 0.9;
    push(o, o + 1.2, o - 0.3, o + 0.9);
  }
  // Form a clear pivot high at index 33 (3 bars left & right lower)
  push(3627, 3629, 3626.5, 3628.5);
  push(3628.5, 3630.5, 3628, 3630);
  push(3630, 3632, 3629.5, 3631.5);
  push(3631.5, 3635.0, 3631.0, 3633.5); // Pivot High = 3635.0
  push(3633.5, 3634.0, 3631.0, 3631.5);
  push(3631.5, 3632.5, 3630.0, 3630.5);
  push(3630.5, 3631.5, 3629.0, 3629.5); // Pivot confirmed here (3 bars after 33)
  // Bearish OB candle right before breakout: open=3631.0, low=3628.5, close=3629.2
  push(3631.0, 3631.2, 3628.5, 3629.2);
  // Bullish breakout candle closes above 3635.0 -> creates Demand OB [3628.5, 3631.0]
  push(3629.2, 3637.5, 3629.0, 3636.8);
  // Retest & rejection candle: low dips to 3630.2 (<= 3631.0), closes above at 3633.2 (> 3631.0)
  push(3636.8, 3637.0, 3630.2, 3633.2);
  // Follow-up bar also dipping into OB must NOT fire a second BUY (already used)
  push(3633.2, 3635.0, 3630.0, 3634.0);
  return bars;
}

test('M5 Area Signal fires BUY on OB retest+rejection once, with 1:1 TP1 and 1:2 TP2', () => {
  const m5 = makeBullRetestSeries();
  const h1Bull = makeH1Trend('BULL');
  const res = evaluateM5AreaSignal(m5, h1Bull);

  assert.equal(res.structure, 'BULL');
  assert.equal(res.htfBias, 'BULLISH');
  assert.equal(res.signals.length, 1);
  const sig = res.signals[0];
  assert.equal(sig.direction, 'BUY');
  assert.equal(sig.entry, 3633.2);
  assert.equal(sig.zoneBottom, 3628.5);
  assert.equal(sig.zoneTop, 3631.0);
  assert.ok(sig.sl < sig.zoneBottom, 'SL must be below OB bottom');
  assert.ok(sig.slPips >= 15, 'SL respects minimum buffer');
  assert.ok(Math.abs((sig.tp1 - sig.entry) - (sig.entry - sig.sl)) < 0.02, 'TP1 is 1:1 R:R');
  assert.ok(Math.abs((sig.tp2 - sig.entry) - 2 * (sig.entry - sig.sl)) < 0.02, 'TP2 is 1:2 R:R');
  assert.equal(sig.htfAligned, true);
  assert.equal(sig.qualified, true);
  assert.equal(res.latestQualifiedSignal?.id, sig.id);
});

test('optional HTF alignment filter disqualifies counter-trend M5 BUY when enabled, default allows it', () => {
  const m5 = makeBullRetestSeries();
  const h1Bear = makeH1Trend('BEAR');
  // Default (Pine script behavior): fires regardless of H1 bias
  const def = evaluateM5AreaSignal(m5, h1Bear);
  assert.equal(def.htfBias, 'BEARISH');
  assert.equal(def.signals.length, 1);
  assert.equal(def.signals[0].qualified, true);

  // With requireHtfAlignment: true -> counter-trend BUY is disqualified
  const strict = evaluateM5AreaSignal(m5, h1Bear, { requireHtfAlignment: true });
  assert.equal(strict.signals[0].htfAligned, false);
  assert.equal(strict.signals[0].qualified, false);
  assert.equal(strict.latestQualifiedSignal, null);
});

test('non-repainting: appending future M5 candles never alters earlier M5 Area signals', () => {
  const m5 = makeBullRetestSeries();
  const h1Bull = makeH1Trend('BULL');
  const base = evaluateM5AreaSignal(m5.slice(0, -1), h1Bull);
  const full = evaluateM5AreaSignal(m5, h1Bull);
  assert.equal(base.signals.length, 1);
  assert.deepEqual(full.signals[0], base.signals[0]);
});
