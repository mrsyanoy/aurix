import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNewsPlaybooks, getNextUpcomingNewsBadge } from '../src/newsPlaybook.ts';

const SELL_ZONE = {
  id: 'H1-SELL-1',
  type: 'SnR Resistance',
  side: 'SELL',
  priceLow: 3340.5,
  priceHigh: 3348.0,
  midpoint: 3344.25,
  touches: 3,
  originTime: 0,
  source: 'H1 Swing',
  active: true,
};

const BUY_ZONE = {
  id: 'H1-BUY-1',
  type: 'SnR Support',
  side: 'BUY',
  priceLow: 3295.0,
  priceHigh: 3302.5,
  midpoint: 3298.75,
  touches: 2,
  originTime: 0,
  source: 'H1 Swing',
  active: true,
};

// Fixed reference time: 2026-12-13T13:30:00Z (Sun, 13 Dec, 09:30 pm MYT)
const NOW_MS = Date.parse('2026-12-13T13:30:00Z');

test('Core PPI (prev 0.3%, est 0.2%) produces BUY lean (>50%), PPI tag, and two scenario boxes with live zones', () => {
  const events = [
    {
      id: 'ppi-1',
      title: 'US Core PPI MoM',
      dateUtc: '2026-12-15T13:30:00Z', // Tue, 15 Dec, 09:30 pm MYT
      country: 'US',
      currency: 'USD',
      impact: 'High',
      previous: '0.3%',
      estimate: '0.2%',
      actual: null,
      unit: '%',
      source: 'TradingView Calendar',
    },
  ];

  const playbooks = buildNewsPlaybooks({
    events,
    nearestSellZone: SELL_ZONE,
    nearestBuyZone: BUY_ZONE,
    lastPrice: 3320.0,
    h1Ema50: 3310.0,
    dailyDeltaPct: 0.45,
    asset: 'XAUUSD',
    nowMs: NOW_MS,
  });

  assert.equal(playbooks.length, 1);
  const pb = playbooks[0];
  assert.equal(pb.category, 'PPI');
  assert.equal(pb.lean, 'BUY');
  assert.ok(pb.confidencePct > 50 && pb.confidencePct <= 68, `expected 52-68, got ${pb.confidencePct}`);
  assert.equal(pb.directionLabel, '▲ XAUUSD BUY');
  assert.equal(pb.mytTimestamp, 'Tue, 15 Dec, 09:30 pm MYT');
  assert.equal(pb.countdownEn, 'IN 2 DAYS');
  assert.equal(pb.countdownBm, '2 HARI LAGI');
  assert.equal(pb.actualDisplay, '—');

  // Two scenario boxes with live zones
  assert.equal(pb.scenarioAbove.direction, 'SELL');
  assert.match(pb.scenarioAbove.planEn, /3340\.50–3348\.00/);
  assert.match(pb.scenarioAbove.planEn, /3295\.00–3302\.50/);

  assert.equal(pb.scenarioBelow.direction, 'BUY');
  assert.match(pb.scenarioBelow.planEn, /3295\.00–3302\.50/);
  assert.match(pb.scenarioBelow.planEn, /3340\.50–3348\.00/);

  assert.match(pb.contextEn, /above H1 50 EMA/);
  assert.match(pb.contextEn, /5-minute \/ 15-minute candle/);
});

test('Retail Sales (prev 0.6%, est -0.1%) produces BUY lean and RETAIL tag', () => {
  const events = [
    {
      id: 'retail-1',
      title: 'US Retail Sales MoM',
      dateUtc: '2026-12-13T18:30:00Z', // 5 hours later
      country: 'US',
      currency: 'USD',
      impact: 'High',
      previous: '0.6%',
      estimate: '-0.1%',
      actual: null,
      unit: '%',
      source: 'ForexFactory (Public)',
    },
  ];

  const playbooks = buildNewsPlaybooks({
    events,
    nearestSellZone: SELL_ZONE,
    nearestBuyZone: BUY_ZONE,
    lastPrice: 3320.0,
    h1Ema50: 3330.0,
    dailyDeltaPct: -0.32,
    asset: 'XAUUSD',
    nowMs: NOW_MS,
  });

  assert.equal(playbooks.length, 1);
  const pb = playbooks[0];
  assert.equal(pb.category, 'RETAIL');
  assert.equal(pb.lean, 'BUY');
  assert.ok(pb.confidencePct >= 52 && pb.confidencePct <= 68);
  assert.equal(pb.directionLabel, '▲ XAUUSD BUY');
  assert.equal(pb.countdownEn, 'IN 5 HOURS');
  assert.equal(pb.countdownBm, '5 JAM LAGI');
  assert.match(pb.contextEn, /below H1 50 EMA/);
});

test('Inverse indicator (Initial Jobless Claims prev 220K, est 235K) flips correctly to BUY lean', () => {
  const events = [
    {
      id: 'claims-1',
      title: 'Initial Jobless Claims',
      dateUtc: '2026-12-13T14:00:00Z', // 30 minutes later -> SOON
      country: 'US',
      currency: 'USD',
      impact: 'Medium',
      previous: '220K',
      estimate: '235K',
      actual: null,
      unit: null,
      source: 'TradingView Calendar',
    },
  ];

  const playbooks = buildNewsPlaybooks({
    events,
    nearestSellZone: SELL_ZONE,
    nearestBuyZone: BUY_ZONE,
    lastPrice: 3320.0,
    h1Ema50: 3310.0,
    dailyDeltaPct: 0.15,
    asset: 'XAUUSD',
    nowMs: NOW_MS,
  });

  assert.equal(playbooks.length, 1);
  const pb = playbooks[0];
  assert.equal(pb.category, 'JOBS');
  assert.equal(pb.isInverse, true);
  assert.equal(pb.lean, 'BUY');
  assert.ok(pb.confidencePct >= 52 && pb.confidencePct <= 68);
  assert.equal(pb.countdownEn, 'IN 30M');
  assert.equal(pb.countdownBm, '30 MIN LAGI');

  // Inverse scenario check: Actual > Forecast = higher claims = USD down = gold up (BUY)
  assert.equal(pb.scenarioAbove.direction, 'BUY');
  assert.match(pb.scenarioAbove.reactionEn, /USD down, gold up/i);
  assert.equal(pb.scenarioBelow.direction, 'SELL');
  assert.match(pb.scenarioBelow.reactionEn, /USD up, gold down/i);
});

test('Missing estimate/previous falls back safely to NEUTRAL (50%) with no NaN', () => {
  const events = [
    {
      id: 'fomc-1',
      title: 'FOMC Press Conference',
      dateUtc: '2026-12-13T12:00:00Z', // in the past -> RELEASED
      country: 'US',
      currency: 'USD',
      impact: 'High',
      previous: null,
      estimate: null,
      actual: null,
      unit: null,
      source: 'Financial Modeling Prep',
    },
    {
      id: 'low-1',
      title: 'Minor USD Auction',
      dateUtc: '2026-12-14T12:00:00Z',
      country: 'US',
      currency: 'USD',
      impact: 'Low',
      previous: '1.0%',
      estimate: '1.2%',
      actual: null,
      unit: '%',
      source: 'Financial Modeling Prep',
    },
  ];

  const playbooks = buildNewsPlaybooks({
    events,
    nearestSellZone: null,
    nearestBuyZone: null,
    lastPrice: 3320.0,
    h1Ema50: null,
    dailyDeltaPct: Number.NaN,
    asset: 'XAUUSD',
    nowMs: NOW_MS,
  });

  // Low impact event should be filtered out
  assert.equal(playbooks.length, 1);
  const pb = playbooks[0];
  assert.equal(pb.category, 'FOMC');
  assert.equal(pb.lean, 'NEUTRAL');
  assert.equal(pb.confidencePct, 50);
  assert.equal(Number.isNaN(pb.confidencePct), false);
  assert.equal(pb.previousDisplay, '—');
  assert.equal(pb.estimateDisplay, '—');
  assert.equal(pb.actualDisplay, '—');
  assert.equal(pb.countdownEn, 'RELEASED');
  assert.equal(pb.countdownBm, 'DIKELUARKAN');
  assert.doesNotMatch(pb.contextEn, /NaN/);
  assert.doesNotMatch(pb.contextBm, /NaN/);
});

test('22-hour countdown badge and 4-factor Confluence summary compute cleanly', () => {
  const events = [
    {
      id: 'ppi-22h',
      title: 'US Core PPI MoM',
      dateUtc: new Date(NOW_MS + 22 * 60 * 60_000).toISOString(), // 22 hours ahead
      country: 'US',
      currency: 'USD',
      impact: 'High',
      previous: '0.3%',
      estimate: '0.2%',
      actual: null,
      unit: '%',
      source: 'TradingView Calendar',
    },
  ];

  const badge = getNextUpcomingNewsBadge(events, NOW_MS);
  assert.ok(badge);
  assert.equal(badge.category, 'PPI');
  assert.equal(badge.hoursLeft, 22);
  assert.equal(badge.labelEn, 'PPI 22h');
  assert.equal(badge.labelBm, 'PPI 22j');

  const playbooks = buildNewsPlaybooks({
    events,
    nearestSellZone: SELL_ZONE,
    nearestBuyZone: BUY_ZONE,
    lastPrice: 3315.0,
    h1Ema50: 3305.0,
    dailyDeltaPct: 0.4,
    asset: 'XAUUSD',
    council: {
      decision: 'ALLOW',
      vetoedBy: [],
      headlineBm: 'Lulus',
      headlineEn: 'Allow',
      evaluatedAtMs: NOW_MS,
      agents: [
        { id: 'structure', nameBm: 'Struktur', nameEn: 'Structure', verdict: 'PASS', reasonBm: '', reasonEn: '' },
        { id: 'trend', nameBm: 'Trend', nameEn: 'Trend', verdict: 'PASS', reasonBm: '', reasonEn: '' },
        { id: 'news', nameBm: 'Berita', nameEn: 'News', verdict: 'PASS', reasonBm: '', reasonEn: '' },
        { id: 'volatility', nameBm: 'Volatiliti', nameEn: 'Volatility', verdict: 'PASS', reasonBm: '', reasonEn: '' },
        { id: 'session', nameBm: 'Sesi', nameEn: 'Session', verdict: 'CAUTION', reasonBm: '', reasonEn: '' },
      ],
    },
    nowMs: NOW_MS,
  });

  const pb = playbooks[0];
  assert.equal(pb.countdownState, 'UPCOMING_HOURS');
  assert.equal(pb.countdownEn, 'IN 22 HOURS');
  assert.equal(pb.countdownBm, '22 JAM LAGI');
  assert.equal(pb.countdownShortBm, '22j');
  assert.equal(pb.confluence.status, 'STRONG');
  assert.equal(pb.confluence.score, 4);
  assert.equal(pb.confluence.total, 4);
  assert.equal(pb.confluence.factors.length, 4);
});
