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
import { applyThirdEyeM5Decision, evaluateM5AreaSignal } from '../src/m5AreaSignal.ts';

export type LiveSignal = Omit<SignalRecord, 'outcome' | 'pips' | 'closedAtMs'> & {
  levels: TradeLevels;
  basisOffsetUsd: number;
  zoneLow: number;
  zoneHigh: number;
  /** Once price reaches TP1, stop moves to entry (Breakeven) for subsequent bars. */
  breakevenArmed?: boolean;
  breakevenArmedAtMs?: number;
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
  const isThirdEyeM5 = config.zoneEngine === 'thirdEyeM5';
  const stepMs = isThirdEyeM5 ? TF_DURATION_MS.M5 : TF_DURATION_MS.M15;
  if (!Number.isSafeInteger(closeMs) || closeMs % stepMs !== 0) {
    throw new Error(isThirdEyeM5 ? 'Invalid M5 close time' : 'Invalid M15 close time');
  }

  // Binance timestamps are candle opens. Higher timeframes can still be forming.
  const closed = {} as FeedSnapshot['candlesByTf'];
  for (const tf of Object.keys(TF_DURATION_MS) as TrendTimeframe[]) {
    closed[tf] = snapshot.candlesByTf[tf].filter(bar => bar.time + TF_DURATION_MS[tf] <= closeMs);
  }

  if (isThirdEyeM5) {
    const lastM5 = closed.M5[closed.M5.length - 1];
    if (!lastM5 || lastM5.time + TF_DURATION_MS.M5 !== closeMs || !Number.isFinite(lastM5.close)) {
      throw new Error('Missing M5 candle for the requested close');
    }
    const m5Res = evaluateM5AreaSignal(closed.M5, closed.H1, { usdPerPip: config.usdPerPip });
    const zones = resolveZones(closed, lastM5.close, config);
    const structures = resolveStructures(closed, config);
    const baseAi = evaluateM15Confluence(
      closed, zones, structures, computeMTFTrends(closed), config, closeMs,
    );
    const { ai, signal: m5Sig } = applyThirdEyeM5Decision(baseAi, m5Res, lastM5.time);
    ai.m15CloseTime = closeMs;
    ai.m15ClosePrice = lastM5.close;
    if (ai.status === 'WAIT' || !m5Sig) return { ai, active: null };

    const riskUsd = Math.abs(m5Sig.entry - m5Sig.sl);
    const mult = m5Sig.direction === 'BUY' ? 1 : -1;
    const levels: TradeLevels = {
      direction: m5Sig.direction,
      isPreview: false,
      entryPrice: m5Sig.entry,
      slPrice: m5Sig.sl,
      slPips: m5Sig.slPips,
      lotScale: ai.volatility?.lotScale ?? 1,
      tp1Price: m5Sig.tp1,
      tp1Pips: m5Sig.slPips,
      tp2Price: m5Sig.tp2,
      tp2Pips: Math.round(m5Sig.slPips * 2 * 10) / 10,
      tp3Price: roundPrice(m5Sig.entry + mult * 3 * riskUsd),
      tp3Pips: Math.round(m5Sig.slPips * 3 * 10) / 10,
      beTriggerPrice: m5Sig.tp1,
      beTriggerPips: m5Sig.slPips,
      usdPerPip: config.usdPerPip,
    };
    const { activeWindow } = getKillzoneStatus(closeMs);
    return {
      ai,
      active: {
        id: `LIVE-${closeMs}`,
        timestampMs: closeMs,
        direction: m5Sig.direction,
        entryPrice: levels.entryPrice,
        levels,
        basisOffsetUsd: snapshot.basisOffsetUsd,
        zoneLabel: m5Sig.direction === 'BUY' ? 'RBS' : 'SBR',
        zoneLow: m5Sig.zoneBottom,
        zoneHigh: m5Sig.zoneTop,
        structureLabel: 'BOS',
        confluenceScore: ai.confluenceScore,
        session: activeWindow ? sessions[activeWindow.id] : 'Off-Session',
      },
    };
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

/**
 * The caller supplies gap-checked, fully closed, unadjusted one-minute candles.
 * Risk management rule:
 * - Before BE trigger (+45p default) is touched: TP2 closes as 'TP2 Hit' (+tp2Pips); SL closes as 'Stop Loss' (-slPips);
 *   touching beTriggerPrice arms Breakeven (SL moves to entryPrice starting on the next 1m bar).
 * - After Breakeven is armed: TP2 closes as 'TP2 Hit' (+tp2Pips); returning to entryPrice closes as 'Breakeven' (0 pips).
 */
export function settle(signal: LiveSignal, bars: Candle[]): SignalRecord | 'ambiguous' | null {
  const { levels, basisOffsetUsd, direction } = signal;
  const beTriggerPrice = levels.beTriggerPrice ?? levels.tp1Price;
  let armed = Boolean(signal.breakevenArmed);

  for (const bar of [...bars].sort((a, b) => a.time - b.time)) {
    if (bar.time < signal.timestampMs) continue;
    const high = roundPrice(bar.high + basisOffsetUsd);
    const low = roundPrice(bar.low + basisOffsetUsd);
    // Allow normal 0..9s cron/HTTP execution latency at minute open; only treat the bar
    // as predating publication when publication happened >= 10s into (or after) the bar.
    const predatesPublish = (signal.publishedAtMs ?? signal.timestampMs) - bar.time >= 10_000;

    const hitTp2 = direction === 'BUY' ? high >= levels.tp2Price : low <= levels.tp2Price;

    if (!armed) {
      const hitBeTrigger = direction === 'BUY' ? high >= beTriggerPrice : low <= beTriggerPrice;
      const hitSl = direction === 'BUY' ? low <= levels.slPrice : high >= levels.slPrice;
      // If the first hit was in a candle which straddles publication, its
      // high/low may predate the signal. Never count that as a win or loss.
      if ((hitBeTrigger || hitTp2 || hitSl) && predatesPublish) return 'ambiguous';
      if ((hitBeTrigger || hitTp2) && hitSl) return 'ambiguous';
      if (hitTp2) {
        signal.breakevenArmed = true;
        signal.breakevenArmedAtMs = signal.breakevenArmedAtMs ?? bar.time + 60_000;
        return {
          ...signal,
          closedAtMs: bar.time + 60_000,
          outcome: 'TP2 Hit',
          pips: levels.tp2Pips,
        };
      }
      if (hitSl) {
        return {
          ...signal,
          closedAtMs: bar.time + 60_000,
          outcome: 'Stop Loss',
          pips: -levels.slPips,
        };
      }
      if (hitBeTrigger) {
        armed = true;
        signal.breakevenArmed = true;
        signal.breakevenArmedAtMs = bar.time + 60_000;
      }
    } else {
      const hitBe = direction === 'BUY' ? low <= levels.entryPrice : high >= levels.entryPrice;
      if ((hitTp2 || hitBe) && predatesPublish) return 'ambiguous';
      if (hitTp2 && hitBe) return 'ambiguous';
      if (hitTp2) {
        return {
          ...signal,
          closedAtMs: bar.time + 60_000,
          outcome: 'TP2 Hit',
          pips: levels.tp2Pips,
        };
      }
      if (hitBe) {
        return {
          ...signal,
          closedAtMs: bar.time + 60_000,
          outcome: 'Breakeven',
          pips: 0,
        };
      }
    }
  }
  return null;
}
