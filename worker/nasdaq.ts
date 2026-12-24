import {
  MYT_OFFSET_MS,
  TF_DURATION_MS,
  computeMTFTrends,
  evaluateM15Confluence,
  getNextKillzoneStartMs,
  roundPrice,
  toMytDate,
  type AIEngineResult,
  type Candle,
  type FeedSnapshot,
  type SignalRecord,
  type TrendTimeframe,
} from '../src/engine.ts';
import { NAS100_CONFIG, type EngineControlState, type SignalFeed } from '../src/feedTypes.ts';
import type { VetoCheck } from './book.ts';
import { evaluateClosed, settle, type LiveSignal } from './strategy.ts';
import { resolveStructures, resolveZones } from '../src/xauMaster.ts';
import { d1KvDelete, d1KvGet, d1KvPut } from './d1kv.ts';

const MINUTE_MS = 60_000;
const M15_MS = TF_DURATION_MS.M15;
const NAS_STATE_KEY = 'asset:NAS100:state';
const NAS_HISTORY_KEY = 'asset:NAS100:history';

const YAHOO_HOSTS = [
  'https://query1.finance.yahoo.com/v8/finance/chart/NQ%3DF',
  'https://query2.finance.yahoo.com/v8/finance/chart/NQ%3DF',
];

const REQ_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

async function fetchYahoo(interval: string, range: string): Promise<{ candles: Candle[]; metaPrice?: number; prevClose?: number }> {
  let lastErr: unknown = new Error('Yahoo Finance NQ=F unavailable');
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `${host}?interval=${interval}&range=${range}&includePrePost=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(9000), headers: REQ_HEADERS });
      if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
      const json = (await res.json()) as YahooChartResponse;
      const result = json?.chart?.result?.[0];
      const timestamps = result?.timestamp;
      const quote = result?.indicators?.quote?.[0];
      if (!Array.isArray(timestamps) || !quote) throw new Error(`Empty Yahoo ${interval} payload`);

      const out: Candle[] = [];
      for (let i = 0; i < timestamps.length; i++) {
        const ts = Number(timestamps[i]);
        const open = Number(quote.open?.[i]);
        const high = Number(quote.high?.[i]);
        const low = Number(quote.low?.[i]);
        const close = Number(quote.close?.[i]);
        const volume = Number(quote.volume?.[i] ?? 0);
        if (
          !Number.isFinite(ts) ||
          ![open, high, low, close].every(Number.isFinite) ||
          low <= 0 ||
          high < Math.max(open, close) ||
          low > Math.min(open, close)
        ) {
          continue;
        }
        out.push({
          time: ts * 1000,
          open: roundPrice(open),
          high: roundPrice(high),
          low: roundPrice(low),
          close: roundPrice(close),
          volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
        });
      }
      if (out.length === 0) throw new Error(`No valid Yahoo ${interval} candles`);
      return {
        candles: out,
        metaPrice: Number.isFinite(Number(result?.meta?.regularMarketPrice))
          ? roundPrice(Number(result?.meta?.regularMarketPrice))
          : undefined,
        prevClose: Number.isFinite(Number(result?.meta?.chartPreviousClose))
          ? roundPrice(Number(result?.meta?.chartPreviousClose))
          : undefined,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function aggregateH4(h1: Candle[]): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const c of h1) {
    const bucketTime = Math.floor(c.time / TF_DURATION_MS.H4) * TF_DURATION_MS.H4;
    const prev = buckets.get(bucketTime);
    if (!prev) {
      buckets.set(bucketTime, { ...c, time: bucketTime });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values())
    .sort((a, b) => a.time - b.time)
    .slice(-80);
}

export async function nasdaqSnapshot(now: number): Promise<{ snapshot: FeedSnapshot; marketOpen: boolean; lastM15CloseMs: number }> {
  const end = now - (now % MINUTE_MS);
  const [m5Res, m15Res, m30Res, h1Res] = await Promise.all([
    fetchYahoo('5m', '5d'),
    fetchYahoo('15m', '5d'),
    fetchYahoo('30m', '1mo'),
    fetchYahoo('1h', '1mo'),
  ]);

  const filterClosed = (arr: Candle[], dur: number, limit: number) =>
    arr.filter((c) => c.time + dur <= end).slice(-limit);

  const m5 = filterClosed(m5Res.candles, TF_DURATION_MS.M5, 140);
  const m15 = filterClosed(m15Res.candles, TF_DURATION_MS.M15, 140);
  const m30 = filterClosed(m30Res.candles, TF_DURATION_MS.M30, 140);
  const h1 = filterClosed(h1Res.candles, TF_DURATION_MS.H1, 140);
  const h4 = aggregateH4(h1);

  if (m5.length < 20 || m15.length < 20 || h1.length < 20) {
    throw new Error('Insufficient NAS100 historical candles');
  }

  const lastM15 = m15[m15.length - 1];
  const lastM15CloseMs = lastM15.time + M15_MS;
  const marketOpen = end - lastM15CloseMs <= 25 * MINUTE_MS;

  const lastPrice = m5Res.metaPrice ?? m5[m5.length - 1].close;
  const dayStart = Math.floor((end + MYT_OFFSET_MS) / 86_400_000) * 86_400_000 - MYT_OFFSET_MS;
  const dailyOpen = h1.find((c) => c.time >= dayStart)?.open ?? m5Res.prevClose ?? lastPrice;

  const candlesByTf: Record<TrendTimeframe, Candle[]> = { M5: m5, M15: m15, M30: m30, H1: h1, H4: h4 };
  const snapshot: FeedSnapshot = {
    symbol: 'NAS100',
    providerName: marketOpen ? 'Yahoo Finance NQ=F · Live Futures' : 'Yahoo Finance NQ=F · Market Closed',
    isDemo: false,
    candlesByTf,
    lastPrice,
    updatedAtMs: end,
    dailyOpen,
    basisOffsetUsd: 0,
    bid: roundPrice(lastPrice - 0.5),
    ask: roundPrice(lastPrice + 0.5),
  };

  return { snapshot, marketOpen, lastM15CloseMs };
}

const waitingNas = (ai: AIEngineResult, closedMarket: boolean, customReason?: string): AIEngineResult => ({
  ...ai,
  status: 'WAIT',
  biasSummary: customReason
    ? customReason
    : closedMarket
      ? 'Pasaran Nasdaq 100 (NQ=F) sedang tutup · Menunggu pembukaan sesi.'
      : 'Menunggu pengesahan baharu selepas penutupan M15.',
});

async function readNasKey(kv: KVNamespace, db: D1Database | undefined, key: string): Promise<string | null> {
  if (db) {
    const fromD1 = await d1KvGet(db, key).catch(() => null);
    if (fromD1 !== null) return fromD1;
    // One-time transparent migration from legacy KV storage
    const fromKv = await kv.get(key).catch(() => null);
    if (fromKv !== null) {
      await d1KvPut(db, key, fromKv).catch(() => {});
      return fromKv;
    }
    return null;
  }
  return kv.get(key);
}

async function writeNasKey(kv: KVNamespace, db: D1Database | undefined, key: string, value: string): Promise<void> {
  if (db) {
    await d1KvPut(db, key, value);
    return;
  }
  await kv.put(key, value);
}

export async function tickNasdaq(
  kv: KVNamespace,
  now: number,
  vetoCheck?: VetoCheck,
  engineControl?: Pick<EngineControlState, 'paused' | 'reason'>,
  db?: D1Database,
): Promise<SignalFeed | null> {
  const end = now - (now % MINUTE_MS);
  const prevRaw = await readNasKey(kv, db, NAS_STATE_KEY);
  const prev: SignalFeed | null = prevRaw ? JSON.parse(prevRaw) : null;
  if (prev && end <= prev.updatedAtMs) return prev;

  const boundary = end - (end % M15_MS);
  const pausedByAdmin = Boolean(engineControl?.paused);
  const pauseReason = pausedByAdmin
    ? `Enjin NAS100 dijeda secara manual oleh Admin.${engineControl?.reason ? ` (${engineControl.reason})` : ''}`
    : undefined;
  let active: LiveSignal | null = prev?.active ? { ...prev.active } : null;
  let ai: AIEngineResult | undefined = prev?.ai;
  let checked = prev?.checkedMs ?? end;
  let historyVersion = prev?.historyVersion ?? 0;
  let ambiguous = prev?.ambiguous ?? 0;
  let consecutiveLosses = prev?.consecutiveLosses ?? 0;
  let cooldownUntilMs = prev?.cooldownUntilMs ?? 0;
  if (cooldownUntilMs > 0 && now >= cooldownUntilMs) {
    consecutiveLosses = 0;
    cooldownUntilMs = 0;
  }
  let closedRecord: SignalRecord | null = null;

  // Settle any active NAS100 signal using closed 1m Yahoo bars
  if (pausedByAdmin) {
    checked = end;
  } else if (active && checked < end) {
    try {
      const m1Res = await fetchYahoo('1m', '1d');
      const closedM1 = m1Res.candles.filter((c) => c.time >= checked && c.time + MINUTE_MS <= end);
      if (closedM1.length > 0) {
        const result = settle(active, closedM1);
        checked = end;
        if (result) {
          if (result === 'ambiguous') {
            ambiguous++;
          } else {
            closedRecord = result;
            historyVersion++;
            if (result.outcome === 'Stop Loss') {
              consecutiveLosses += 1;
              if (consecutiveLosses >= 2) cooldownUntilMs = getNextKillzoneStartMs(now);
            } else if (result.outcome !== 'Breakeven') {
              consecutiveLosses = 0;
              cooldownUntilMs = 0;
            }
          }
          active = null;
          if (ai) ai = waitingNas(ai, false);
        }
      }
    } catch {
      // Keep active position intact if 1m fetch temporarily fails
    }
  }

  let snapshot = prev?.snapshot;
  let marketOpen = true;
  let lastM15CloseMs = boundary;
  const newBoundary = !prev || boundary > prev.evaluatedMs;

  if (!snapshot || newBoundary || end - snapshot.updatedAtMs >= TF_DURATION_MS.M5) {
    const fresh = await nasdaqSnapshot(now);
    snapshot = fresh.snapshot;
    marketOpen = fresh.marketOpen;
    lastM15CloseMs = fresh.lastM15CloseMs;
  }
  if (pausedByAdmin && snapshot) {
    snapshot = { ...snapshot, providerName: 'Yahoo Finance NQ=F · Engine Paused (Admin)' };
  }

  const inCircuitBreaker = cooldownUntilMs > now;
  const cbReason = inCircuitBreaker
    ? (() => {
        const d = toMytDate(cooldownUntilMs);
        const hhmm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
        return `🛡️ Circuit Breaker NAS100 (${consecutiveLosses} SL berturut-turut) — jeda sehingga ${hhmm} MYT.`;
      })()
    : undefined;

  if (!active && (newBoundary || !ai || inCircuitBreaker)) {
    if (!pausedByAdmin && !inCircuitBreaker && marketOpen && lastM15CloseMs === boundary) {
      const decision = evaluateClosed(snapshot, boundary, NAS100_CONFIG);
      ai = decision.ai;
      const publishedAtMs = Date.now();
      if (decision.active && publishedAtMs - boundary < 2 * MINUTE_MS && !closedRecord) {
        const veto = vetoCheck?.(snapshot, decision.ai, now);
        if (veto?.vetoed) {
          ai = {
            ...decision.ai,
            status: 'WAIT',
            biasSummary: veto.reason || 'Isyarat NAS100 ditahan oleh VETO Majlis 5 Ejen.',
          };
        } else {
          active = { ...decision.active, id: `NAS-${boundary}`, publishedAtMs };
          checked = end;
        }
      } else if (decision.active) {
        ai = waitingNas(ai, false);
      }
    } else {
      // Market closed (weekend / daily break) or Admin paused: compute zones & MTF trends for display, stay WAIT
      const zones = resolveZones(snapshot.candlesByTf, snapshot.lastPrice, NAS100_CONFIG);
      const structures = resolveStructures(snapshot.candlesByTf, NAS100_CONFIG);
      const computed = evaluateM15Confluence(
        snapshot.candlesByTf,
        zones,
        structures,
        computeMTFTrends(snapshot.candlesByTf),
        NAS100_CONFIG,
        lastM15CloseMs,
      );
      computed.m15CloseTime = lastM15CloseMs;
      ai = waitingNas(computed, !marketOpen, pauseReason ?? cbReason);
    }
  }

  if (!ai) throw new Error('No NAS100 M15 evaluation');

  const feed: SignalFeed = {
    updatedAtMs: end,
    evaluatedMs: boundary,
    checkedMs: checked,
    active,
    ai,
    snapshot,
    historyVersion,
    ambiguous,
    consecutiveLosses,
    cooldownUntilMs,
  };

  if (closedRecord) {
    const histRaw = await readNasKey(kv, db, NAS_HISTORY_KEY);
    const hist: SignalRecord[] = histRaw ? JSON.parse(histRaw) : [];
    const nextHist = [closedRecord, ...hist.filter((r) => r.id !== closedRecord!.id)].slice(0, 200);
    feed.historyVersion = nextHist.length;
    await writeNasKey(kv, db, NAS_HISTORY_KEY, JSON.stringify(nextHist));
  }

  await writeNasKey(kv, db, NAS_STATE_KEY, JSON.stringify(feed));
  return feed;
}

export async function readNasdaqFeed(kv: KVNamespace, knownVersion: unknown, knownSnapshot: unknown, now: number, db?: D1Database) {
  let raw = await readNasKey(kv, db, NAS_STATE_KEY);
  if (!raw) {
    // Lazy initial populate on first request before cron runs
    await tickNasdaq(kv, now, undefined, undefined, db);
    raw = await readNasKey(kv, db, NAS_STATE_KEY);
  }
  if (!raw) return null;
  const feed: SignalFeed = JSON.parse(raw);
  const version = Number.isSafeInteger(knownVersion) ? Number(knownVersion) : -1;
  let history: SignalRecord[] | undefined;
  if (feed.historyVersion !== version) {
    const histRaw = await readNasKey(kv, db, NAS_HISTORY_KEY);
    history = histRaw ? JSON.parse(histRaw) : [];
  }
  return {
    feed: { ...feed, snapshot: knownSnapshot === feed.snapshot.updatedAtMs ? undefined : feed.snapshot },
    history,
  };
}

export async function isNasdaqReady(kv: KVNamespace, now: number, db?: D1Database): Promise<boolean> {
  try {
    const raw = await readNasKey(kv, db, NAS_STATE_KEY);
    if (!raw) return false;
    const feed: SignalFeed = JSON.parse(raw);
    return Number.isFinite(feed.updatedAtMs) && now >= feed.updatedAtMs && now - feed.updatedAtMs <= 180_000;
  } catch {
    return false;
  }
}

export async function resetNasdaqStorage(
  kv: KVNamespace | undefined,
  db: D1Database | undefined,
  clearHistory: boolean,
): Promise<{ nasHistoryRows: number }> {
  if (clearHistory) {
    if (db) {
      await d1KvDelete(db, NAS_STATE_KEY).catch(() => {});
      await d1KvDelete(db, NAS_HISTORY_KEY).catch(() => {});
    }
    if (typeof kv?.delete === 'function') {
      await kv.delete(NAS_STATE_KEY).catch(() => {});
      await kv.delete(NAS_HISTORY_KEY).catch(() => {});
    }
    return { nasHistoryRows: 0 };
  }

  let hist: SignalRecord[] = [];
  if (kv) {
    const histRaw = await readNasKey(kv, db, NAS_HISTORY_KEY).catch(() => null);
    if (histRaw) {
      try {
        hist = (JSON.parse(histRaw) as SignalRecord[]).slice(0, 200);
      } catch {
        hist = [];
      }
    }
    await writeNasKey(kv, db, NAS_HISTORY_KEY, JSON.stringify(hist));
    const prevRaw = await readNasKey(kv, db, NAS_STATE_KEY).catch(() => null);
    if (prevRaw) {
      try {
        const prev = JSON.parse(prevRaw) as SignalFeed;
        if (prev.active) {
          const kept: SignalFeed = {
            ...prev,
            updatedAtMs: 0,
            historyVersion: hist.length,
            ambiguous: 0,
            consecutiveLosses: 0,
            cooldownUntilMs: 0,
          };
          await writeNasKey(kv, db, NAS_STATE_KEY, JSON.stringify(kept));
          return { nasHistoryRows: hist.length };
        }
      } catch {
        // Fall through to clean state reset
      }
    }
  }
  if (db) await d1KvDelete(db, NAS_STATE_KEY).catch(() => {});
  if (typeof kv?.delete === 'function') await kv.delete(NAS_STATE_KEY).catch(() => {});
  return { nasHistoryRows: hist.length };
}
