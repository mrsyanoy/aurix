import { roundPrice, type Candle, type FeedSnapshot } from './engine.ts';

/**
 * ICT Power of 3 — AMD (Accumulation, Manipulation, Distribution) analyzer.
 * Bug-fixed & adapted for AURIX multi-timeframe snapshots:
 *  - Uses full UTC day key (YYYY-MM-DD via Math.floor(time / 86_400_000)) instead of getUTCDate().
 *  - Computes Asia session (00:00–06:00 UTC) range from M15/H1 so NY session never loses Asia range.
 *  - Computes local 5-bar MSS swing from todayCandles (including late Asia) so index-0 sweeps never truncate.
 *  - Preserves confirmed DISTRIBUTION once MSS closes past the swing unless both Asia sides are swept (INVALID_CHOP).
 */

export type AmdPhase =
  | 'INSUFFICIENT_DATA'
  | 'WAITING_ASIA'
  | 'ACCUMULATION'
  | 'WAITING_MANIPULATION'
  | 'MANIPULATION'
  | 'DISTRIBUTION'
  | 'INVALID_CHOP';

export type AmdSignal =
  | 'BUY'
  | 'SELL'
  | 'WAIT_BULLISH_MSS'
  | 'WAIT_BEARISH_MSS'
  | 'NEUTRAL';

export interface AmdAnalysisResult {
  phase: AmdPhase;
  signal: AmdSignal;
  asiaHigh: number | null;
  asiaLow: number | null;
  asiaRange: number | null;
  mssLevel: number | null;
  watchLevel: number | null;
  shortBadge: string;
  reasonBm: string;
  reasonEn: string;
}

const DAY_MS = 86_400_000;

function utcDayKey(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/**
 * Analyze AMD phase from execution candles (M5/M15) plus optional higher-coverage
 * candles (M15/H1) for guaranteed full Asia session (00:00–06:00 UTC) coverage.
 */
export function analyzeAMD(
  execCandles: Candle[],
  asiaSourceCandles?: Candle[],
): AmdAnalysisResult {
  if (!Array.isArray(execCandles) || execCandles.length < 10) {
    return {
      phase: 'INSUFFICIENT_DATA',
      signal: 'NEUTRAL',
      asiaHigh: null,
      asiaLow: null,
      asiaRange: null,
      mssLevel: null,
      watchLevel: null,
      shortBadge: 'AMD: WAIT',
      reasonBm: 'Data lilin belum mencukupi untuk analisis AMD.',
      reasonEn: 'Insufficient candle history for AMD analysis.',
    };
  }

  const latestCandle = execCandles[execCandles.length - 1];
  const currentDay = utcDayKey(latestCandle.time);
  const currentHourUTC = new Date(latestCandle.time).getUTCHours();

  // 1. Asia Accumulation range (00:00–06:00 UTC) from wider M15/H1 source when available
  const rangePool =
    Array.isArray(asiaSourceCandles) && asiaSourceCandles.length >= 10
      ? asiaSourceCandles
      : execCandles;

  const asiaCandles = rangePool.filter((c) => {
    if (utcDayKey(c.time) !== currentDay) return false;
    const h = new Date(c.time).getUTCHours();
    return h >= 0 && h < 6;
  });

  if (asiaCandles.length === 0) {
    return {
      phase: 'WAITING_ASIA',
      signal: 'NEUTRAL',
      asiaHigh: null,
      asiaLow: null,
      asiaRange: null,
      mssLevel: null,
      watchLevel: null,
      shortBadge: 'AMD: ASIA',
      reasonBm: 'Menunggu data sesi Asia (08:00–14:00 MYT).',
      reasonEn: 'Waiting for Asia session (00:00–06:00 UTC) data.',
    };
  }

  const asiaHigh = roundPrice(Math.max(...asiaCandles.map((c) => c.high)));
  const asiaLow = roundPrice(Math.min(...asiaCandles.map((c) => c.low)));
  const asiaRange = roundPrice(asiaHigh - asiaLow);

  if (currentHourUTC < 6) {
    return {
      phase: 'ACCUMULATION',
      signal: 'NEUTRAL',
      asiaHigh,
      asiaLow,
      asiaRange,
      mssLevel: null,
      watchLevel: null,
      shortBadge: 'AMD: ACCUM',
      reasonBm: `Fasa Accumulation: julat Asia sedang dibentuk (${asiaLow.toFixed(2)}–${asiaHigh.toFixed(2)}).`,
      reasonEn: `Accumulation phase: Asia range forming (${asiaLow.toFixed(2)}–${asiaHigh.toFixed(2)}).`,
    };
  }

  // 2. Post-Asia Manipulation scan (after 06:00 UTC)
  // Prefer execCandles if they cover back to 06:00 UTC; otherwise fall back to rangePool for full post-Asia visibility
  const todayExec = execCandles.filter((c) => utcDayKey(c.time) === currentDay);
  const todayRange = rangePool.filter((c) => utcDayKey(c.time) === currentDay);
  const execCovers06 =
    todayExec.length > 0 && new Date(todayExec[0].time).getUTCHours() <= 6;
  const todayCandles = execCovers06 ? todayExec : todayRange;

  let sweptHighIdx = -1;
  let sweptLowIdx = -1;

  for (let i = 0; i < todayCandles.length; i++) {
    const c = todayCandles[i];
    if (new Date(c.time).getUTCHours() < 6) continue;
    if (sweptHighIdx === -1 && c.high > asiaHigh) sweptHighIdx = i;
    if (sweptLowIdx === -1 && c.low < asiaLow) sweptLowIdx = i;
  }

  if (sweptHighIdx !== -1 && sweptLowIdx !== -1) {
    return {
      phase: 'INVALID_CHOP',
      signal: 'NEUTRAL',
      asiaHigh,
      asiaLow,
      asiaRange,
      mssLevel: null,
      watchLevel: null,
      shortBadge: 'AMD: CHOP ⚠',
      reasonBm: 'Kedua-dua Asia High & Low disapu (pasaran chop/tidak menentu — elak kejar harga).',
      reasonEn: 'Both Asia High & Low swept (choppy session — avoid chasing).',
    };
  }

  if (sweptHighIdx === -1 && sweptLowIdx === -1) {
    return {
      phase: 'WAITING_MANIPULATION',
      signal: 'NEUTRAL',
      asiaHigh,
      asiaLow,
      asiaRange,
      mssLevel: null,
      watchLevel: null,
      shortBadge: 'AMD: WAIT SWEEP',
      reasonBm: `Harga masih di dalam julat Asia (${asiaLow.toFixed(2)}–${asiaHigh.toFixed(2)}). Menunggu sweep.`,
      reasonEn: `Price remains inside Asia range (${asiaLow.toFixed(2)}–${asiaHigh.toFixed(2)}). Waiting for sweep.`,
    };
  }

  // 3. Distribution check: MSS based on confirmed candle close past local 5-bar swing
  if (sweptHighIdx !== -1) {
    const win = todayCandles.slice(Math.max(0, sweptHighIdx - 5), sweptHighIdx + 1);
    const localSwingLow = roundPrice(Math.min(...win.map((c) => c.low)));
    // Check if any closed bar at/after sweep confirmed Bearish MSS
    let mssConfirmed = false;
    for (let i = sweptHighIdx; i < todayCandles.length; i++) {
      if (todayCandles[i].close < localSwingLow) {
        mssConfirmed = true;
        break;
      }
    }
    if (mssConfirmed) {
      return {
        phase: 'DISTRIBUTION',
        signal: 'SELL',
        asiaHigh,
        asiaLow,
        asiaRange,
        mssLevel: localSwingLow,
        watchLevel: null,
        shortBadge: 'AMD: DIST SELL',
        reasonBm: `Asia High (${asiaHigh.toFixed(2)}) disapu & MSS Bearish sah di bawah ${localSwingLow.toFixed(2)}.`,
        reasonEn: `Asia High (${asiaHigh.toFixed(2)}) swept & Bearish MSS confirmed below ${localSwingLow.toFixed(2)}.`,
      };
    }
    return {
      phase: 'MANIPULATION',
      signal: 'WAIT_BEARISH_MSS',
      asiaHigh,
      asiaLow,
      asiaRange,
      mssLevel: null,
      watchLevel: localSwingLow,
      shortBadge: 'AMD: MANIP ↑',
      reasonBm: `Asia High disapu. Tunggu tutup lilin di bawah ${localSwingLow.toFixed(2)} untuk sahkan SELL.`,
      reasonEn: `Asia High swept. Wait for candle close below ${localSwingLow.toFixed(2)} to confirm SELL.`,
    };
  }

  // Bullish case: Asia Low swept -> wait/confirm close above local 5-bar swing high
  const win = todayCandles.slice(Math.max(0, sweptLowIdx - 5), sweptLowIdx + 1);
  const localSwingHigh = roundPrice(Math.max(...win.map((c) => c.high)));
  let mssConfirmed = false;
  for (let i = sweptLowIdx; i < todayCandles.length; i++) {
    if (todayCandles[i].close > localSwingHigh) {
      mssConfirmed = true;
      break;
    }
  }
  if (mssConfirmed) {
    return {
      phase: 'DISTRIBUTION',
      signal: 'BUY',
      asiaHigh,
      asiaLow,
      asiaRange,
      mssLevel: localSwingHigh,
      watchLevel: null,
      shortBadge: 'AMD: DIST BUY',
      reasonBm: `Asia Low (${asiaLow.toFixed(2)}) disapu & MSS Bullish sah di atas ${localSwingHigh.toFixed(2)}.`,
      reasonEn: `Asia Low (${asiaLow.toFixed(2)}) swept & Bullish MSS confirmed above ${localSwingHigh.toFixed(2)}.`,
    };
  }

  return {
    phase: 'MANIPULATION',
    signal: 'WAIT_BULLISH_MSS',
    asiaHigh,
    asiaLow,
    asiaRange,
    mssLevel: null,
    watchLevel: localSwingHigh,
    shortBadge: 'AMD: MANIP ↓',
    reasonBm: `Asia Low disapu. Tunggu tutup lilin di atas ${localSwingHigh.toFixed(2)} untuk sahkan BUY.`,
    reasonEn: `Asia Low swept. Wait for candle close above ${localSwingHigh.toFixed(2)} to confirm BUY.`,
  };
}

/** Convenience helper for AURIX snapshots (uses closed M5 + M15 for full Asia coverage). */
export function analyzeAmdFromSnapshot(snapshot: FeedSnapshot, nowMs: number): AmdAnalysisResult {
  const m5 = (snapshot.candlesByTf?.M5 ?? []).filter((c) => c.time + 5 * 60_000 <= nowMs);
  const m15 = (snapshot.candlesByTf?.M15 ?? []).filter((c) => c.time + 15 * 60_000 <= nowMs);
  return analyzeAMD(m5.length >= 10 ? m5 : m15, m15.length >= 10 ? m15 : m5);
}
