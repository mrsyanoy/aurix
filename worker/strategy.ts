import {
  DEFAULT_CONFIG,
  TF_DURATION_MS,
  computeMTFTrends,
  computeTradeLevels,
  evaluateM15Confluence,
  getKillzoneStatus,
  roundPrice,
  type AIEngineResult,
  type Candle,
  type EngineConfig,
  type FeedSnapshot,
  type SignalRecord,
  type TradeLevels,
  type TrendTimeframe,
} from '../src/engine.ts';
import {
  applyXauMasterDecision,
  evaluateXauMaster,
  resolveStructures,
  resolveZones,
  usesXauMaster,
} from '../src/xauMaster.ts';

export type LiveSignal = Omit<SignalRecord, 'outcome' | 'pips' | 'closedAtMs'> & {
  levels: TradeLevels;
  basisOffsetUsd: number;
  zoneLow: number;
  zoneHigh: number;
};

const sessions = { asia: 'Asia', london: 'London', newyork: 'New York' } as const;

/** Evaluate one M15 boundary. Snapshot prices already include the feed's calibration. */
export function evaluateClosed(
  snapshot: FeedSnapshot,
  closeMs: number,
  config: EngineConfig = DEFAULT_CONFIG,
): { ai: AIEngineResult; active: LiveSignal | null } {
  if (snapshot.isDemo || !Number.isFinite(snapshot.basisOffsetUsd)) {
    throw new Error('A calibrated live snapshot is required');
  }
  if (!Number.isSafeInteger(closeMs) || closeMs % TF_DURATION_MS.M15 !== 0) {
    throw new Error('Invalid M15 close time');
  }

  // Binance timestamps are candle opens. Higher timeframes can still be forming.
  const closed = {} as FeedSnapshot['candlesByTf'];
  for (const tf of Object.keys(TF_DURATION_MS) as TrendTimeframe[]) {
    closed[tf] = snapshot.candlesByTf[tf].filter(bar => bar.time + TF_DURATION_MS[tf] <= closeMs);
  }
  const last = closed.M15[closed.M15.length - 1];
  if (!last || last.time + TF_DURATION_MS.M15 !== closeMs || !Number.isFinite(last.close)) {
    throw new Error('Missing M15 candle for the requested close');
  }

  const zones = resolveZones(closed, last.close, config);
  const structures = resolveStructures(closed, config);
  let ai = evaluateM15Confluence(
    closed, zones, structures, computeMTFTrends(closed), config, closeMs,
  );
  if (usesXauMaster(config)) {
    ai = applyXauMasterDecision(ai, evaluateXauMaster(closed.M15, closed.H1), last.time);
  }
  ai.m15CloseTime = closeMs;
  if (ai.status === 'WAIT') return { ai, active: null };

  // Match the same directional break that satisfied the engine's last-two-events check.
  const structure = structures.slice(-2).reverse().find(event => event.direction === ai.status);
  if (!ai.nearestZone || !structure) throw new Error('Missing confirmed signal evidence');
  const levels = computeTradeLevels(ai, last.close, config);
  const { activeWindow } = getKillzoneStatus(closeMs);
  return {
    ai,
    active: {
      id: `LIVE-${closeMs}`,
      timestampMs: closeMs,
      direction: ai.status,
      entryPrice: levels.entryPrice,
      levels,
      basisOffsetUsd: snapshot.basisOffsetUsd,
      zoneLabel: ai.nearestZone.type,
      zoneLow: ai.nearestZone.priceLow,
      zoneHigh: ai.nearestZone.priceHigh,
      structureLabel: structure.type,
      confluenceScore: ai.confluenceScore,
      session: activeWindow ? sessions[activeWindow.id] : 'Off-Session',
    },
  };
}

/** The caller supplies gap-checked, fully closed, unadjusted one-minute candles. */
export function settle(signal: LiveSignal, bars: Candle[]): SignalRecord | 'ambiguous' | null {
  const { levels, basisOffsetUsd, direction } = signal;
  for (const bar of [...bars].sort((a, b) => a.time - b.time)) {
    if (bar.time < signal.timestampMs) continue;
    const high = roundPrice(bar.high + basisOffsetUsd);
    const low = roundPrice(bar.low + basisOffsetUsd);
    const target = direction === 'BUY' ? high >= levels.tp1Price : low <= levels.tp1Price;
    const stopped = direction === 'BUY' ? low <= levels.slPrice : high >= levels.slPrice;
    // If the first hit was in a candle which straddles publication, its
    // high/low may predate the signal. Never count that as a win or loss.
    if ((target || stopped) && bar.time < (signal.publishedAtMs ?? signal.timestampMs)) return 'ambiguous';
    if (target && stopped) return 'ambiguous';
    if (target || stopped) {
      return {
        ...signal,
        closedAtMs: bar.time + 60_000,
        outcome: target ? 'TP1 Hit' : 'Stop Loss',
        pips: target ? levels.tp1Pips : -levels.slPips,
      };
    }
  }
  return null;
}
