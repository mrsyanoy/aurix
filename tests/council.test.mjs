import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAgentCouncil } from '../src/council.ts';
import { DEFAULT_CONFIG, MYT_OFFSET_MS, TF_DURATION_MS } from '../src/engine.ts';

function mytMs(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute, 0) - MYT_OFFSET_MS;
}

function makeBullCandles(count, stepMs, startMs, basePrice = 2300, step = 1.5, range = 2.0) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const open = basePrice + i * step;
    const close = open + step * 0.8;
    const high = close + (range - step * 0.8) / 2;
    const low = open - (range - step * 0.8) / 2;
    out.push({
      time: startMs + i * stepMs,
      open,
      high,
      low,
      close,
      volume: 100,
    });
  }
  return out;
}

function makeSnapshot(nowMs, overrides = {}) {
  const candlesByTf = {
    M5: makeBullCandles(60, TF_DURATION_MS.M5, nowMs - 60 * TF_DURATION_MS.M5),
    M15: makeBullCandles(60, TF_DURATION_MS.M15, nowMs - 60 * TF_DURATION_MS.M15),
    M30: makeBullCandles(60, TF_DURATION_MS.M30, nowMs - 60 * TF_DURATION_MS.M30),
    H1: makeBullCandles(60, TF_DURATION_MS.H1, nowMs - 60 * TF_DURATION_MS.H1),
    H4: makeBullCandles(60, TF_DURATION_MS.H4, nowMs - 60 * TF_DURATION_MS.H4),
  };
  return {
    symbol: 'XAUUSD',
    isDemo: false,
    providerName: 'TwelveData Live',
    lastPrice: 2390,
    bid: 2389.8,
    ask: 2390.2,
    dailyOpen: 2350,
    updatedAtMs: nowMs,
    basisOffsetUsd: 0,
    candlesByTf,
    ...overrides,
  };
}

function makeAi(overrides = {}) {
  return {
    status: 'BUY',
    candidateDirection: 'BUY',
    confluenceScore: 82,
    threshold: 60,
    biasSummary: 'Bias menaik disahkan.',
    alignmentBadge: 'SELARI',
    alignmentHeadline: 'Selari BUY',
    nearestZone: {
      id: 'H1-Z-1',
      type: 'RBS',
      side: 'BUY',
      priceLow: 2386,
      priceHigh: 2389,
      midpoint: 2387.5,
      touches: 3,
      originTime: 0,
      source: 'H1 Swing',
      active: true,
    },
    nearestBuyZone: null,
    nearestSellZone: null,
    distanceToNearestZonePips: 10,
    distanceToBuyZonePips: 10,
    distanceToSellZonePips: 50,
    checks: { zoneRetest: true, directionalStructureBreak: true, mtfBiasAligned: true },
    factors: [],
    m15CloseTime: 0,
    m15ClosePrice: 2390,
    ...overrides,
  };
}

// Tuesday 2026-04-14 16:00 MYT (London Killzone, non-Monday)
const NORMAL_TUESDAY_LONDON_MS = mytMs(2026, 4, 14, 16, 0);

test('normal ALLOW case: all 5 agents PASS during London Killzone with aligned MTF and no news', () => {
  const result = evaluateAgentCouncil({
    snapshot: makeSnapshot(NORMAL_TUESDAY_LONDON_MS),
    ai: makeAi(),
    newsEvents: [],
    nowMs: NORMAL_TUESDAY_LONDON_MS,
    asset: 'XAUUSD',
  });

  assert.equal(result.decision, 'ALLOW');
  assert.deepEqual(result.vetoedBy, []);
  assert.equal(result.evaluatedAtMs, NORMAL_TUESDAY_LONDON_MS);
  assert.equal(result.agents.length, 5);
  for (const agent of result.agents) {
    assert.equal(agent.verdict, 'PASS', `expected ${agent.id} to PASS, got ${agent.verdict}`);
  }
});

test('Monday open VETO: blocks entry between 06:00 and 10:00 MYT on Monday', () => {
  // Monday 2026-04-13 08:30 MYT
  const mondayMorningMs = mytMs(2026, 4, 13, 8, 30);
  const result = evaluateAgentCouncil({
    snapshot: makeSnapshot(mondayMorningMs),
    ai: makeAi(),
    newsEvents: [],
    nowMs: mondayMorningMs,
    asset: 'XAUUSD',
  });

  assert.equal(result.decision, 'VETO');
  assert.deepEqual(result.vetoedBy, ['volatility']);
  const vol = result.agents.find((a) => a.id === 'volatility');
  assert.equal(vol.verdict, 'VETO');
  assert.match(vol.reasonBm, /Isnin awal/i);
});

test('High USD news VETO: blocks within -30m/+15m and includes title & MYT time; CAUTION at +45m', () => {
  // Event 20 minutes after nowMs -> VETO
  const eventMs = NORMAL_TUESDAY_LONDON_MS + 20 * 60_000;
  const highUsdEvent = {
    id: 'ev-cpi',
    title: 'US CPI YoY',
    dateUtc: new Date(eventMs).toISOString(),
    country: 'US',
    currency: 'USD',
    impact: 'High',
    previous: '3.0%',
    estimate: '2.9%',
    actual: null,
    unit: '%',
    source: 'TradingView Calendar',
  };

  const vetoBefore = evaluateAgentCouncil({
    snapshot: makeSnapshot(NORMAL_TUESDAY_LONDON_MS),
    ai: makeAi(),
    newsEvents: [highUsdEvent],
    nowMs: NORMAL_TUESDAY_LONDON_MS,
    asset: 'XAUUSD',
  });
  assert.equal(vetoBefore.decision, 'VETO');
  assert.deepEqual(vetoBefore.vetoedBy, ['news']);
  const newsAgent = vetoBefore.agents.find((a) => a.id === 'news');
  assert.equal(newsAgent.verdict, 'VETO');
  assert.match(newsAgent.reasonBm, /US CPI YoY/);
  assert.match(newsAgent.reasonBm, /16:20 MYT/);

  // 10 minutes after event -> still VETO
  const after10m = eventMs + 10 * 60_000;
  const vetoAfter = evaluateAgentCouncil({
    snapshot: makeSnapshot(after10m),
    ai: makeAi(),
    newsEvents: [highUsdEvent],
    nowMs: after10m,
    asset: 'XAUUSD',
  });
  assert.equal(vetoAfter.decision, 'VETO');
  assert.deepEqual(vetoAfter.vetoedBy, ['news']);

  // 45 minutes before event -> CAUTION, overall ALLOW
  const before45m = eventMs - 45 * 60_000;
  const caution = evaluateAgentCouncil({
    snapshot: makeSnapshot(before45m),
    ai: makeAi(),
    newsEvents: [highUsdEvent],
    nowMs: before45m,
    asset: 'XAUUSD',
  });
  assert.equal(caution.decision, 'ALLOW');
  assert.equal(caution.agents.find((a) => a.id === 'news').verdict, 'CAUTION');
});

test('ATR spike VETO: latest M15 range > 2.2x ATR14 triggers volatility VETO', () => {
  const snap = makeSnapshot(NORMAL_TUESDAY_LONDON_MS);
  // Make M15 bars tight (range ~2.0), then latest candle spikes to range 12.0 (> 2.2 * ATR14)
  const m15 = makeBullCandles(40, TF_DURATION_MS.M15, NORMAL_TUESDAY_LONDON_MS - 40 * TF_DURATION_MS.M15, 2300, 0.5, 2.0);
  const last = m15[m15.length - 1];
  m15[m15.length - 1] = { ...last, high: last.low + 12.0 };
  snap.candlesByTf.M15 = m15;

  const result = evaluateAgentCouncil({
    snapshot: snap,
    ai: makeAi(),
    newsEvents: [],
    nowMs: NORMAL_TUESDAY_LONDON_MS,
    asset: 'XAUUSD',
  });

  assert.equal(result.decision, 'VETO');
  assert.deepEqual(result.vetoedBy, ['volatility']);
  const vol = result.agents.find((a) => a.id === 'volatility');
  assert.equal(vol.verdict, 'VETO');
  assert.match(vol.metric, /ATR/);
});

test('closed market VETO: providerName containing Closed triggers volatility VETO', () => {
  const snap = makeSnapshot(NORMAL_TUESDAY_LONDON_MS, {
    providerName: 'Market Closed (Weekend)',
  });
  const result = evaluateAgentCouncil({
    snapshot: snap,
    ai: makeAi(),
    newsEvents: [],
    nowMs: NORMAL_TUESDAY_LONDON_MS,
    asset: 'XAUUSD',
  });

  assert.equal(result.decision, 'VETO');
  assert.deepEqual(result.vetoedBy, ['volatility']);
  const vol = result.agents.find((a) => a.id === 'volatility');
  assert.equal(vol.verdict, 'VETO');
  assert.match(vol.reasonBm, /Pasaran sedang tutup/i);
});

test('weekend and admin-paused VETO: blocks XAUUSD on Saturday/Sunday and when paused', () => {
  // Saturday 2026-12-19 15:00 MYT
  const saturdayMs = mytMs(2026, 12, 19, 15, 0);
  const wk = evaluateAgentCouncil({
    snapshot: makeSnapshot(saturdayMs),
    ai: makeAi(),
    newsEvents: [],
    nowMs: saturdayMs,
    asset: 'XAUUSD',
  });
  assert.equal(wk.decision, 'VETO');
  assert.deepEqual(wk.vetoedBy, ['volatility']);
  assert.match(wk.agents.find((a) => a.id === 'volatility').reasonBm, /hujung minggu/i);

  const paused = evaluateAgentCouncil({
    snapshot: makeSnapshot(NORMAL_TUESDAY_LONDON_MS, { providerName: 'Gold Spot · Engine Paused (Admin)' }),
    ai: makeAi(),
    newsEvents: [],
    nowMs: NORMAL_TUESDAY_LONDON_MS,
    asset: 'XAUUSD',
  });
  assert.equal(paused.decision, 'VETO');
  assert.equal(paused.agents.find((a) => a.id === 'volatility').metric, 'PAUSED');
});

test('Off-Session VETO: blocks XAUUSD outside Killzones (e.g. 13:00 MYT) while NAS100 stays CAUTION', () => {
  // Tuesday 2026-04-14 13:00 MYT (between Asia 08-11 and London 15-18)
  const offSessionMs = mytMs(2026, 4, 14, 13, 0);
  const xau = evaluateAgentCouncil({
    snapshot: makeSnapshot(offSessionMs),
    ai: makeAi(),
    newsEvents: [],
    nowMs: offSessionMs,
    asset: 'XAUUSD',
  });
  assert.equal(xau.decision, 'VETO');
  assert.deepEqual(xau.vetoedBy, ['session']);
  assert.equal(xau.agents.find((a) => a.id === 'session').metric, 'OFF-SESSION');

  const nas = evaluateAgentCouncil({
    snapshot: makeSnapshot(offSessionMs, { symbol: 'NAS100' }),
    ai: makeAi(),
    newsEvents: [],
    nowMs: offSessionMs,
    asset: 'NAS100',
  });
  assert.equal(nas.decision, 'ALLOW');
  assert.equal(nas.agents.find((a) => a.id === 'session').verdict, 'CAUTION');
});

import { advance } from '../worker/book.ts';
import { closeMs as fixtureCloseMs, snapshot as makeFixtureSnapshot } from './fixture.mjs';

test('advance() blocks signal publication when council vetoCheck returns vetoed=true', async () => {
  const snap = makeFixtureSnapshot(1);
  const mockMarket = {
    bars: async () => [],
    marketSnapshot: async () => snap,
  };
  const change = await advance(null, fixtureCloseMs, mockMarket, () => ({
    vetoed: true,
    reason: 'VETO — Isnin awal terlalu volatile.',
  }), DEFAULT_CONFIG);
  assert.ok(change);
  assert.equal(change.opened, undefined);
  assert.equal(change.feed.active, null);
  assert.equal(change.feed.ai.status, 'WAIT');
  assert.match(change.feed.ai.biasSummary, /VETO/);
});
