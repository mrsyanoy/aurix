import { evaluateClosed, settle, type LiveSignal } from './strategy.ts';
import {
  TF_DURATION_MS,
  THIRD_EYE_M5_CONFIG,
  computeMTFTrends,
  evaluateM15Confluence,
  getNextKillzoneStartMs,
  getXauMarketStatus,
  roundPrice,
  toMytDate,
  type AIEngineResult,
  type EngineConfig,
  type FeedSnapshot,
  type SignalRecord,
} from '../src/engine.ts';
import { resolveStructures, resolveZones } from '../src/xauMaster.ts';
import { bars, marketSnapshot, minute } from './market.ts';

import type { EngineControlState, SignalFeed } from '../src/feedTypes.ts';

export type VetoCheck = (
  snapshot: FeedSnapshot,
  ai: AIEngineResult,
  now: number,
) => { vetoed: boolean; reason?: string } | null;

type Closure = { state: 'ambiguous' | 'closed'; record: SignalRecord | LiveSignal };
type Change = { feed: SignalFeed, closure?: Closure, opened?: LiveSignal };
const m15 = TF_DURATION_MS.M15;
const liveMarket = {bars, marketSnapshot};
const waiting = (ai: AIEngineResult, reason?: string): AIEngineResult => ({
  ...ai, status: 'WAIT', biasSummary: reason || 'Menunggu pengesahan baharu selepas penutupan M15.'
});

function formatMytClock(utcMs: number): string {
  const d = toMytDate(utcMs);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

// Cron is the only writer. A missed run may settle an already issued signal,
// but cannot manufacture trades or wins for an earlier, unpublished setup.
export async function advance(prev: SignalFeed | null, now: number,
  market = liveMarket, vetoCheck?: VetoCheck, config: EngineConfig = THIRD_EYE_M5_CONFIG,
  engineControl?: Pick<EngineControlState, 'paused' | 'reason'>): Promise<Change | null> {
  const end = now - now % minute;
  if (prev && end <= prev.updatedAtMs) return null;
  const evalStep = config.zoneEngine === 'thirdEyeM5' ? TF_DURATION_MS.M5 : m15;
  const boundary = end - end % evalStep;
  const marketStatus = getXauMarketStatus(now);
  const pausedByAdmin = Boolean(engineControl?.paused);
  const halted = pausedByAdmin || !marketStatus.isOpen;
  const haltReason = pausedByAdmin
    ? `Enjin dijeda secara manual oleh Admin.${engineControl?.reason ? ` (${engineControl.reason})` : ''}`
    : marketStatus.reasonBm;

  let active = prev?.active ? { ...prev.active } : null;
  let ai = prev?.ai;
  let checked = prev?.checkedMs ?? end;
  let historyVersion = prev?.historyVersion ?? 0;
  let ambiguous = prev?.ambiguous ?? 0;
  let consecutiveLosses = prev?.consecutiveLosses ?? 0;
  let cooldownUntilMs = prev?.cooldownUntilMs ?? 0;
  if (cooldownUntilMs > 0 && now >= cooldownUntilMs) {
    consecutiveLosses = 0;
    cooldownUntilMs = 0;
  }
  let closure: Closure | undefined;
  let opened: LiveSignal | undefined;
  if (halted) {
    // Freeze settlement while weekend-closed or manually paused so thin crypto
    // weekend bars are never replayed when the broker market reopens.
    checked = end;
  } else if (active && checked < end) {
    const count = Math.min(1000, (end - checked) / minute);
    const until = checked + count * minute;
    const result = settle(active, await market.bars('1m', minute, until, count));
    checked = until;
    if (result) {
      if (result === 'ambiguous') {
        closure = {state: 'ambiguous', record: active};
        ambiguous++;
      } else {
        closure = {state: 'closed', record: result};
        historyVersion++;
        if (result.outcome === 'Stop Loss') {
          consecutiveLosses += 1;
          if (consecutiveLosses >= 2) {
            cooldownUntilMs = getNextKillzoneStartMs(now);
          }
        } else if (result.outcome !== 'Breakeven') {
          consecutiveLosses = 0;
          cooldownUntilMs = 0;
        }
      }
      active = null;
      ai = waiting(ai!);
    } else if (checked < end) {
      // Mark a delayed book stale until all missing minutes have been processed.
      return {feed: {...prev!, active, checkedMs: checked, consecutiveLosses, cooldownUntilMs}};
    }
  }

  let snapshot = prev?.snapshot;
  const newBoundary = !prev || boundary > prev.evaluatedMs;
  const m5Boundary = end - end % TF_DURATION_MS.M5;
  if (!snapshot || newBoundary || snapshot.updatedAtMs < m5Boundary) {
    snapshot = await market.marketSnapshot(m5Boundary, active?.basisOffsetUsd ??
      (newBoundary ? undefined : prev?.snapshot.basisOffsetUsd));
  }
  // Eliminate 5-minute intra-candle freeze: on minutes :01..:04, fold closed 1m bars
  // into the forming M5 candle and refresh lastPrice/bid/ask every 60 seconds.
  if (!halted && snapshot && end > m5Boundary && end > snapshot.updatedAtMs) {
    try {
      const mins = Math.min(4, Math.floor((end - m5Boundary) / minute));
      if (mins >= 1) {
        const m1 = await market.bars('1m', minute, end, mins);
        if (m1.length > 0 && Number.isFinite(m1[0].open) && Number.isFinite(m1[0].close)) {
          const offset = snapshot.basisOffsetUsd;
          const formingOpen = roundPrice(m1[0].open + offset);
          const formingClose = roundPrice(m1[m1.length - 1].close + offset);
          let formingHigh = formingOpen;
          let formingLow = formingOpen;
          let formingVol = 0;
          for (const b of m1) {
            const bh = roundPrice(b.high + offset);
            const bl = roundPrice(b.low + offset);
            if (bh > formingHigh) formingHigh = bh;
            if (bl < formingLow) formingLow = bl;
            if (Number.isFinite(b.volume)) formingVol += b.volume;
          }
          const nextM5 = snapshot.candlesByTf.M5.filter((c) => c.time < m5Boundary);
          nextM5.push({
            time: m5Boundary,
            open: formingOpen,
            high: formingHigh,
            low: formingLow,
            close: formingClose,
            volume: formingVol,
          });
          snapshot = {
            ...snapshot,
            candlesByTf: { ...snapshot.candlesByTf, M5: nextM5 },
            lastPrice: formingClose,
            updatedAtMs: end,
            bid: roundPrice(formingClose - 0.15),
            ask: roundPrice(formingClose + 0.15),
          };
        }
      }
    } catch {
      // Keep last confirmed M5 snapshot if 1m intra-bar refresh temporarily fails
    }
  }
  if (halted && snapshot) {
    snapshot = {
      ...snapshot,
      providerName: pausedByAdmin ? 'Gold Spot · Engine Paused (Admin)' : 'Gold Spot · Market Closed (Weekend)',
    };
  }

  const inCircuitBreaker = cooldownUntilMs > now;
  if (halted || inCircuitBreaker) {
    const blockMsg = halted
      ? haltReason
      : `🛡️ Circuit Breaker Aktif (${consecutiveLosses} SL berturut-turut) — entry dijeda automatik sehingga Killzone seterusnya (${formatMytClock(cooldownUntilMs)} MYT).`;
    if (!active && (newBoundary || !ai)) {
      const zones = resolveZones(snapshot.candlesByTf, snapshot.lastPrice, config);
      const structures = resolveStructures(snapshot.candlesByTf, config);
      const computed = evaluateM15Confluence(
        snapshot.candlesByTf, zones, structures, computeMTFTrends(snapshot.candlesByTf), config, boundary,
      );
      computed.m15CloseTime = boundary;
      ai = waiting(computed, blockMsg);
    } else if (!active && ai && inCircuitBreaker) {
      ai = waiting(ai, blockMsg);
    }
  } else if (!active && newBoundary) {
    const decision = evaluateClosed(snapshot, boundary, config);
    ai = decision.ai;
    // Publish on a fresh boundary (< 2m grace for cron jitter & exchange candle finalization).
    // No retroactive trades on startup.
    const publishedAtMs = market === liveMarket ? Date.now() : now;
    if (decision.active && publishedAtMs - boundary < 2 * minute && !closure) {
      const veto = vetoCheck?.(snapshot, decision.ai, now);
      if (veto?.vetoed) {
        ai = {
          ...decision.ai,
          status: 'WAIT',
          biasSummary: veto.reason || 'Isyarat ditahan oleh VETO Majlis 5 Ejen.',
        };
      } else {
        active = opened = {...decision.active, publishedAtMs};
        checked = end;
      }
    } else if (decision.active) {
      ai = waiting(ai);
    }
  }
  if (!ai) throw new Error('No closed M15 decision');
  return {feed: {updatedAtMs: end, evaluatedMs: boundary, checkedMs: checked,
    active, ai, snapshot, historyVersion, ambiguous, consecutiveLosses, cooldownUntilMs}, closure, opened};
}

// D1 batches are atomic. Guard all writes by the same previous revision so
// two concurrent cron runs cannot overwrite one another or double-count a win.
export async function tick(db: D1Database, now: number, market?: Parameters<typeof advance>[2], vetoCheck?: VetoCheck, config: EngineConfig = THIRD_EYE_M5_CONFIG, engineControl?: Pick<EngineControlState, 'paused' | 'reason'>) {
  const row = await db.prepare('SELECT revision,payload FROM signal_state WHERE id=1')
    .first<{revision: number, payload: string | null}>();
  if (!row) throw new Error('Apply worker/schema.sql first');
  const change = await advance(row.payload ? JSON.parse(row.payload) : null, now, market, vetoCheck, config, engineControl);
  if (!change) return;
  const guard = ' AND (SELECT revision FROM signal_state WHERE id=1)=?';
  const batch = [];
  if (change.closure) {
    const {state, record} = change.closure;
    batch.push(db.prepare("UPDATE signal_log SET state=?, record=? WHERE id=? AND state='open'" + guard)
      .bind(state, JSON.stringify(record), record.id, row.revision));
  }
  if (change.opened) {
    const s = change.opened;
    batch.push(db.prepare("INSERT INTO signal_log (id,issued_ms,state,record) SELECT ?,?,'open',? WHERE 1" + guard)
      .bind(s.id, s.timestampMs, JSON.stringify(s), row.revision));
  }
  batch.push(db.prepare('UPDATE signal_state SET revision=revision+1, payload=? WHERE id=1 AND revision=?')
    .bind(JSON.stringify(change.feed), row.revision));
  await db.batch(batch);
}

export async function readFeed(db: D1Database, knownVersion: unknown, knownSnapshot: unknown) {
  // One D1 batch keeps the published state and history at the same revision.
  const version = Number.isSafeInteger(knownVersion) ? Number(knownVersion) : -1;
  const [state, records] = await db.batch<{payload: string}>([
    db.prepare('SELECT payload FROM signal_state WHERE id=1'),
    db.prepare(`SELECT record AS payload FROM signal_log WHERE state='closed'
      AND (SELECT json_extract(payload,'$.historyVersion') FROM signal_state WHERE id=1) <> ?
      ORDER BY issued_ms DESC`).bind(version),
  ]);
  const payload = state.results[0]?.payload;
  if (!payload) return null;
  const feed: SignalFeed = JSON.parse(payload);
  const history = feed.historyVersion === version ? undefined : records.results.map(r => JSON.parse(r.payload));
  if (history && history.length !== feed.historyVersion) throw new Error('History is incomplete');
  return {feed: {...feed, snapshot: knownSnapshot === feed.snapshot.updatedAtMs ? undefined : feed.snapshot}, history};
}
