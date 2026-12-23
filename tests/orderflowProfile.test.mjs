import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateHeavyAbsorption,
  evaluateHvnProfile,
  formatCompactVolume,
} from '../src/orderflowProfile.ts';

const M5 = 5 * 60_000;
const T0 = Date.UTC(2026, 11, 20, 8, 0); // 08:00 UTC aligned on hour boundary

function buildProfileCandles() {
  const candles = [];
  // Period 1 (08:00 - 08:55 UTC, 12 M5 bars): heavy volume clustered around 3610.00, then moves up to 3622
  for (let i = 0; i < 12; i++) {
    const aroundPoc = i < 9;
    const base = aroundPoc ? 3610.0 : 3616.0 + (i - 9) * 2.0;
    candles.push({
      time: T0 + i * M5,
      open: base - 0.3,
      high: base + 0.6,
      low: base - 0.6,
      close: base + 0.25,
      volume: aroundPoc ? 900 : 120,
    });
  }
  // Period 2 (09:00 - 09:55 UTC, 12 M5 bars): trades higher around 3624..3628 WITHOUT revisiting 3610 POC
  for (let i = 12; i < 24; i++) {
    const base = 3625.0 + ((i % 3) - 1) * 0.5;
    candles.push({
      time: T0 + i * M5,
      open: base - 0.4,
      high: base + 0.8,
      low: base - 0.8,
      close: base + 0.3,
      volume: 250,
    });
  }
  return candles;
}

test('evaluateHvnProfile detects POC & keeps untouched completed HVN zones active until touched', () => {
  const candles = buildProfileCandles();
  const res = evaluateHvnProfile(candles, 'M5');

  assert.equal(res.periodMinutes, 60);
  assert.equal(res.periods.length, 2);
  const p1 = res.periods[0];
  assert.equal(p1.isDeveloping, false);
  assert.ok(Math.abs(p1.pocPrice - 3610) <= 1.0, `expected POC near 3610, got ${p1.pocPrice}`);

  const pocZone = p1.clusters.find((c) => c.isPoc);
  assert.ok(pocZone, 'period 1 must produce a POC cluster');
  assert.equal(pocZone.touched, false, 'untouched POC must remain active');
  assert.ok(res.activeZones.some((z) => z.id === pocZone.id));

  // Add future bar after grace period that dips down to touch 3610.00 -> should mark POC touched
  const withTouch = [
    ...candles,
    {
      time: T0 + 24 * M5,
      open: 3624,
      high: 3624.5,
      low: 3609.8,
      close: 3615,
      volume: 600,
    },
  ];
  const resAfterTouch = evaluateHvnProfile(withTouch, 'M5');
  const p1After = resAfterTouch.periods[0].clusters.find((c) => c.isPoc);
  assert.ok(p1After);
  assert.equal(p1After.touched, true, 'POC must terminate once price revisits the zone after grace bars');
  assert.equal(p1After.touchedIndex, 24);
});

test('evaluateHeavyAbsorption flags >= +2 stdev wick-absorbed volume bursts cleanly', () => {
  const candles = [];
  for (let i = 0; i < 60; i++) {
    candles.push({
      time: T0 + i * M5,
      open: 3600,
      high: 3601.0,
      low: 3599.0,
      close: 3600.4,
      volume: 100 + (i % 5) * 10,
    });
  }
  // Bar 60: massive lower-wick absorption (sellers slammed 3594 with 1,800 volume, closed back at 3600.5)
  candles.push({
    time: T0 + 60 * M5,
    open: 3600.2,
    high: 3600.8,
    low: 3594.0,
    close: 3600.5,
    volume: 1800,
  });

  const res = evaluateHeavyAbsorption(candles);
  assert.ok(res.events.length >= 1, 'must detect the heavy lower-wick absorption');
  assert.ok(res.latestEvent);
  assert.equal(res.latestEvent.index, 60);
  assert.equal(res.latestEvent.side, 'BUY');
  assert.equal(res.latestEvent.trappedSide, 'SELL');
  assert.ok(res.latestEvent.zScore >= 2.0);
  assert.ok(res.latestEvent.radiusPx >= 8 && res.latestEvent.radiusPx <= 15);
  assert.equal(formatCompactVolume(1800), '1.8K');
});
