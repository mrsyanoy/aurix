import test from 'node:test';
import assert from 'node:assert/strict';
import { tick, readFeed } from '../worker/book.ts';
import { d1KvGet, d1KvPut } from '../worker/d1kv.ts';
import { DEFAULT_CONFIG } from '../src/engine.ts';
import { bars } from '../worker/market.ts';
import worker from '../worker/index.js';
import { snapshot, closeMs, minute } from './fixture.mjs';
import { makeDB, mockEnv, request } from './db.mjs';

const market = {
  marketSnapshot: async t => snapshot(1, 12.75, t),
  // Raw high 2324 + offset 12.75 = 2336.75 (>= TP2 2335.5), raw low 2314 = 2326.75 (> SL 2323.5)
  bars: async (_tf, period, until, n) => Array.from({length:n}, (_,i) =>
    ({time:until - (n-i)*period, high:2324, low:2314})),
};

test('customer and admin see identical, frozen records before and after settlement', async () => {
  const env = mockEnv();
  const admin = {adminKey:env.ADMIN_KEY};
  const client = {key:'GOLD-TEST-ONLY',deviceId:'client-one'};
  const post = (body, path) => worker.fetch(request(body, path), env);
  assert.equal((await post(admin)).status, 503);
  assert.equal((await post({...admin,customKey:client.key}, '/admin/create')).status,200);
  assert.equal((await post(client)).status,403);
  assert.equal((await post(client,'/verify')).status,200);
  assert.equal((await post({...client,deviceId:'other'})).status,403);
  assert.equal((await post({key:client.key})).status,403);
  await tick(env.SIGNALS, closeMs, market, undefined, DEFAULT_CONFIG);
  const read = async auth => {
    const result = await post(auth);
    assert.equal(result.status,200);
    assert.match(result.headers.get('Cache-Control'),/no-store/);
    const {feed,history} = await result.json();
    return {feed,history};
  };
  const first = await read(client);
  assert.deepEqual(first, await read(admin));
  assert.equal(first.history.length,0);
  assert.equal(first.feed.active.entryPrice,2329.5);
  await tick(env.SIGNALS,closeMs + minute,market,undefined,DEFAULT_CONFIG);
  const second = await read(client);
  assert.deepEqual(second, await read(admin));
  assert.equal(second.feed.active,null);
  assert.equal(second.feed.ai.status,'WAIT');
  assert.equal(second.history.length,1);
  assert.equal(second.history[0].outcome,'TP2 Hit');
  assert.equal(second.history[0].pips,60);
  assert.deepEqual(second.history[0].levels,first.feed.active.levels);
  assert.equal((await post({...admin, key:client.key,action:'revoke'},'/admin/action')).status,200);
  assert.equal((await post(client)).status,403);
});

test('duplicate cron calls and retries append exactly one result, with incremental reads', async () => {
  const db = makeDB();
  for (const now of [closeMs,closeMs+minute]) {
    await Promise.all([tick(db,now,market,undefined,DEFAULT_CONFIG), tick(db,now,market,undefined,DEFAULT_CONFIG)]);
    await tick(db,now+900,market,undefined,DEFAULT_CONFIG);
  }
  const {feed,history} = await readFeed(db);
  assert.equal(history.length,1);
  const fresh = await readFeed(db,feed.historyVersion,feed.snapshot.updatedAtMs);
  assert.equal(fresh.history,undefined);
  assert.equal(fresh.feed.snapshot,undefined);
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM signal_log').get().n,1);
});

test('ambiguous bars, failures and missed publication times never turn into performance', async () => {
  const db = makeDB();
  await tick(db,closeMs,market,undefined,DEFAULT_CONFIG);
  await assert.rejects(tick(db,closeMs+minute,{...market,bars:async()=>{throw Error('no data')}},undefined,DEFAULT_CONFIG));
  assert.ok((await readFeed(db)).feed.active);
  await tick(db,closeMs+minute,{...market,bars:async()=>[{time:closeMs,low:2290,high:2330}]},undefined,DEFAULT_CONFIG);
  const {feed,history} = await readFeed(db);
  assert.equal(feed.active,null);
  assert.equal(feed.ambiguous,1);
  assert.equal(history.length,0);
  assert.equal(db.sql.prepare('SELECT state FROM signal_log').get().state,'ambiguous');
  const late = makeDB();
  await tick(late,closeMs+minute*2,market,undefined,DEFAULT_CONFIG);
  assert.equal((await readFeed(late)).feed.active,null);
});

test('a delayed settlement replays all missing closed minutes exactly once',async () => {
  const db=makeDB();
  await tick(db,closeMs,market,undefined,DEFAULT_CONFIG);
  const calls=[];
  const end=closeMs+1010*minute;
  const slow={...market,bars: async (tf, step, until, n)=>{
    calls.push(n);
    return (await market.bars(tf,step,until,n)).map(c=>({...c,high:c.time>=end-minute?2325:2316}));
  }};
  await tick(db,end,slow,undefined,DEFAULT_CONFIG);
  assert.equal((await readFeed(db)).feed.updatedAtMs,closeMs);
  await tick(db,end,slow,undefined,DEFAULT_CONFIG);
  assert.deepEqual(calls,[1000,10]);
  assert.equal((await readFeed(db)).history[0].closedAtMs,end);
});

test('unexpected candle gaps fail closed', async t => {
  t.mock.method(globalThis,'fetch',async()=>Response.json([[0,'12','13','11','12','4',59999]]));
  await assert.rejects(bars('1m',minute,2*minute,1),/Invalid/);
  await assert.rejects(bars('1m',minute,2*minute,2),/Missing/);
});

test('a hit that might predate publication is never counted as a win', async () => {
  const db = makeDB();
  await tick(db, closeMs + 12000, market, undefined, DEFAULT_CONFIG);
  await tick(db, closeMs + minute, market, undefined, DEFAULT_CONFIG);
  const {feed, history} = await readFeed(db);
  assert.equal(feed.ambiguous, 1);
  assert.equal(history.length, 0);
  assert.equal(feed.active, null);
});

test('health confirms an initialized, fresh feed without revealing signal or account data', async () => {
  const env = mockEnv();
  const health = async () => (await worker.fetch(new Request('http://localhost/health'), env)).json();
  assert.equal((await health()).signalsReady, false);
  const now=Date.now();
  await tick(env.SIGNALS,now,market);
  const status=await health();
  assert.equal(status.signalsReady,true);
  assert.equal(status.feed,undefined);
  assert.equal(status.adminKey,undefined);
});

test('tick persists Breakeven arming across minutes and settles pullback at 0 pips', async () => {
  const db = makeDB();
  await tick(db, closeMs, market, undefined, DEFAULT_CONFIG);
  // Minute 1: touch BE trigger (+45p = 2334.0 -> raw 2321.25) without touching TP2 (2335.5 -> raw 2322.75)
  const beTriggerOnly = { ...market, bars: async (_tf, period, until, n) => Array.from({ length: n }, (_, i) => ({ time: until - (n - i) * period, high: 2321.5, low: 2317 })) };
  await tick(db, closeMs + minute, beTriggerOnly, undefined, DEFAULT_CONFIG);
  const mid = await readFeed(db);
  assert.ok(mid.feed.active);
  assert.equal(mid.feed.active.breakevenArmed, true);
  assert.equal(mid.history.length, 0);
  // Minute 2: pull back to entry (2329.5 -> raw 2316.75) -> closes as Breakeven (0p)
  const pullback = { ...market, bars: async (_tf, period, until, n) => Array.from({ length: n }, (_, i) => ({ time: until - (n - i) * period, high: 2319, low: 2316.5 })) };
  await tick(db, closeMs + 2 * minute, pullback, undefined, DEFAULT_CONFIG);
  const done = await readFeed(db);
  assert.equal(done.feed.active, null);
  assert.equal(done.history.length, 1);
  assert.equal(done.history[0].outcome, 'Breakeven');
  assert.equal(done.history[0].pips, 0);
});

test('weekend auto-close and admin engine switch halt new signals and weekend settlement', async () => {
  const db = makeDB();
  // Saturday 2026-12-19 15:00 MYT (07:00 UTC) -> weekend closed
  const satMs = Date.UTC(2026, 11, 19, 7, 0);
  let barCalls = 0;
  const wkMarket = {
    marketSnapshot: async t => snapshot(1, 12.75, t),
    bars: async () => { barCalls++; return []; },
  };
  await tick(db, satMs, wkMarket, undefined, DEFAULT_CONFIG);
  const wk = await readFeed(db);
  assert.equal(wk.feed.active, null);
  assert.equal(wk.feed.ai.status, 'WAIT');
  assert.match(wk.feed.snapshot.providerName, /Market Closed/i);
  assert.equal(barCalls, 0);

  // Admin manual OFF switch halts weekday trading via /admin/engine and engineControl
  const env = mockEnv();
  const admin = { adminKey: env.ADMIN_KEY };
  assert.equal((await worker.fetch(request({ action: 'set', paused: true }, '/admin/engine'), env)).status, 401);
  const setOff = await (await worker.fetch(request({ ...admin, action: 'set', paused: true, reason: 'Cuti Umum' }, '/admin/engine'), env)).json();
  assert.equal(setOff.ok, true);
  assert.equal(setOff.control.paused, true);
  assert.equal(setOff.control.reason, 'Cuti Umum');

  await tick(env.SIGNALS, closeMs, market, undefined, DEFAULT_CONFIG, setOff.control);
  const pausedFeed = await readFeed(env.SIGNALS);
  assert.equal(pausedFeed.feed.active, null);
  assert.equal(pausedFeed.feed.ai.status, 'WAIT');
  assert.match(pausedFeed.feed.snapshot.providerName, /Paused/i);
  assert.match(pausedFeed.feed.ai.biasSummary, /Cuti Umum/);

  const health = await (await worker.fetch(new Request('http://localhost/health'), env)).json();
  assert.equal(health.enginePaused, true);
  assert.equal(typeof health.xauMarketOpen, 'boolean');
});

test('circuit breaker pauses entries after 2 consecutive Stop Losses until next Killzone', async () => {
  const db = makeDB();
  const m15 = 15 * minute;
  // SL-triggering 1m bar (raw low 2310 + 12.75 = 2322.75 <= SL 2323.5, high 2317 < BE trigger)
  const slMarket = {
    marketSnapshot: async t => snapshot(1, 12.75, t),
    bars: async (_tf, period, until, n) => Array.from({ length: n }, (_, i) => ({ time: until - (n - i) * period, high: 2317, low: 2310 })),
  };
  // Loss #1 at 15:15 MYT -> settles at 15:16 MYT
  await tick(db, closeMs, slMarket, undefined, DEFAULT_CONFIG);
  await tick(db, closeMs + minute, slMarket, undefined, DEFAULT_CONFIG);
  let state = await readFeed(db);
  assert.equal(state.feed.consecutiveLosses, 1);
  assert.equal(state.feed.cooldownUntilMs, 0);

  // Loss #2 at 15:30 MYT -> settles at 15:31 MYT -> activates Circuit Breaker until 21:00 MYT
  await tick(db, closeMs + m15, slMarket, undefined, DEFAULT_CONFIG);
  await tick(db, closeMs + m15 + minute, slMarket, undefined, DEFAULT_CONFIG);
  state = await readFeed(db);
  assert.equal(state.feed.consecutiveLosses, 2);
  assert.ok(state.feed.cooldownUntilMs > closeMs + m15 + minute);

  // Next M15 boundary at 15:45 MYT is blocked by Circuit Breaker
  await tick(db, closeMs + 2 * m15, slMarket, undefined, DEFAULT_CONFIG);
  state = await readFeed(db);
  assert.equal(state.feed.active, null);
  assert.equal(state.feed.ai.status, 'WAIT');
  assert.match(state.feed.ai.biasSummary, /Circuit Breaker/);

  // Once next Killzone arrives (21:00 MYT), Circuit Breaker resets and allows a new signal
  const nextKz = state.feed.cooldownUntilMs;
  await tick(db, nextKz, market, undefined, DEFAULT_CONFIG);
  state = await readFeed(db);
  assert.equal(state.feed.consecutiveLosses, 0);
  assert.equal(state.feed.cooldownUntilMs, 0);
  assert.ok(state.feed.active);
});

test('d1KvGet and d1KvPut persist and overwrite keys in D1 without touching KV', async () => {
  const db = makeDB();
  assert.equal(await d1KvGet(db, 'asset:NAS100:state'), null);
  await d1KvPut(db, 'asset:NAS100:state', JSON.stringify({ v: 1 }));
  assert.equal(await d1KvGet(db, 'asset:NAS100:state'), JSON.stringify({ v: 1 }));
  await d1KvPut(db, 'asset:NAS100:state', JSON.stringify({ v: 2 }));
  assert.equal(await d1KvGet(db, 'asset:NAS100:state'), JSON.stringify({ v: 2 }));
});

test('cron jitter up to <2m after boundary still publishes signal instead of dropping it', async () => {
  const db = makeDB();
  // Simulated 1-minute retry (75s after boundary) still publishes cleanly
  await tick(db, closeMs + 75_000, market, undefined, DEFAULT_CONFIG);
  const res = await readFeed(db);
  assert.ok(res.feed.active, 'signal must publish within <2m grace window');
  assert.equal(res.feed.checkedMs, closeMs + minute);
});

test('tick defaults to THIRD_EYE_M5_CONFIG and keeps legacy non-retest fixtures in WAIT', async () => {
  const db = makeDB();
  await tick(db, closeMs, market);
  const { feed } = await readFeed(db);
  assert.equal(feed.active, null);
  assert.equal(feed.ai.status, 'WAIT');
  assert.match(feed.ai.biasSummary, /Third Eye M5/);
});

test('intra-M5 1m refresh updates live lastPrice and forming M5 candle without 5m freeze', async () => {
  const db = makeDB();
  const liveLikeMarket = {
    marketSnapshot: async t => snapshot(1, 10, t),
    bars: async (_tf, period, until, n) =>
      Array.from({ length: n }, (_, i) => ({
        time: until - (n - i) * period,
        open: 2320,
        high: 2326,
        low: 2319,
        close: 2325,
        volume: 42,
      })),
  };
  await tick(db, closeMs, liveLikeMarket);
  await tick(db, closeMs + 2 * minute, liveLikeMarket);
  const { feed } = await readFeed(db);
  assert.equal(feed.snapshot.updatedAtMs, closeMs + 2 * minute);
  assert.equal(feed.snapshot.lastPrice, 2335); // 2325 + basis 10
  const lastM5 = feed.snapshot.candlesByTf.M5.at(-1);
  assert.equal(lastM5.time, closeMs);
  assert.equal(lastM5.close, 2335);
  assert.equal(lastM5.volume, 84);
});

test('/admin/reset purges ambiguous clutter in refresh mode and clears history in full mode while keeping Access Keys', async () => {
  const env = mockEnv();
  const admin = { adminKey: env.ADMIN_KEY };
  const post = (body, path) => worker.fetch(request(body, path), env);

  // Create a customer Access Key that must survive both refresh and full resets
  assert.equal((await post({ ...admin, customKey: 'GOLD-KEEP-SAFE' }, '/admin/create')).status, 200);

  // Produce 1 closed trade + 1 ambiguous trade
  await tick(env.SIGNALS, closeMs, market, undefined, DEFAULT_CONFIG);
  await tick(env.SIGNALS, closeMs + minute, market, undefined, DEFAULT_CONFIG);
  const nextClose = closeMs + 15 * minute;
  await tick(env.SIGNALS, nextClose + 12_000, market, undefined, DEFAULT_CONFIG);
  await tick(env.SIGNALS, nextClose + minute, market, undefined, DEFAULT_CONFIG);

  // Unauthorized reset rejected
  assert.equal((await post({ mode: 'refresh' }, '/admin/reset')).status, 401);

  const statsBefore = await (await post({ ...admin, action: 'stats' }, '/admin/reset')).json();
  assert.equal(statsBefore.stats.xauClosedRows, 1);
  assert.equal(statsBefore.stats.xauAmbiguousRows, 1);

  // Refresh mode: deletes ambiguous row, keeps closed history & customer key
  const refRes = await (await post({ ...admin, mode: 'refresh', skipLiveTick: true }, '/admin/reset')).json();
  assert.equal(refRes.ok, true);
  assert.equal(refRes.after.xauClosedRows, 1);
  assert.equal(refRes.after.xauAmbiguousRows, 0);
  const readAfterRefresh = await readFeed(env.SIGNALS);
  assert.equal(readAfterRefresh.history.length, 1);

  // Full mode: clears closed history too, still keeps customer Access Key intact
  const fullRes = await (await post({ ...admin, mode: 'full', skipLiveTick: true }, '/admin/reset')).json();
  assert.equal(fullRes.ok, true);
  assert.equal(fullRes.after.xauClosedRows, 0);
  assert.equal(fullRes.after.xauAmbiguousRows, 0);

  const verifyKey = await (await post({ key: 'GOLD-KEEP-SAFE', deviceId: 'dev-1' }, '/verify')).json();
  assert.equal(verifyKey.ok, true);
});
