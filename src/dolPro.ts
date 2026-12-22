import {
  TF_DURATION_MS,
  roundPrice,
  type Candle,
  type SignalDirection,
  type TrendTimeframe,
} from './engine.ts';

/**
 * Non-repainting TypeScript port of Pine v6 "XAU DOL Pro | External Liquidity"
 * (Scalp 5m profile with 5m · 1H · 4H MTF votes and Tokyo/London/NY session liquidity).
 */

export type DolGrade = 'A+' | 'A' | 'B' | 'C' | '';

export interface DolProResult {
  side: 1 | -1 | 0; // 1 = UP (BSL/High), -1 = DOWN (SSL/Low), 0 = none
  target: number | null;
  bandHigh: number | null;
  bandLow: number | null;
  kind: string; // LON-H, PDH, EQH, BSL, FVG, etc.
  frame: string; // SESSION, 1D, 4H, 1H, 5m
  grade: DolGrade;
  merged: number;
  netVotes: number;
  v5m: -1 | 0 | 1;
  v1h: -1 | 0 | 1;
  v4h: -1 | 0 | 1;
  sesVote: number;
  pattern: string; // e.g. "▲ Judas LON-L", "▼ Cont. AS-L", or "—"
  pot: number | null; // Historical 24-bar touch %
  potSamples: number;
  originTime: number | null;
}

const EMPTY_DOL: DolProResult = {
  side: 0,
  target: null,
  bandHigh: null,
  bandLow: null,
  kind: '',
  frame: '',
  grade: '',
  merged: 0,
  netVotes: 0,
  v5m: 0,
  v1h: 0,
  v4h: 0,
  sesVote: 0,
  pattern: '—',
  pot: null,
  potSamples: 0,
  originTime: null,
};

const M5_MS = TF_DURATION_MS.M5;
const H1_MS = TF_DURATION_MS.H1;
const H4_MS = TF_DURATION_MS.H4;
const D1_MS = 24 * H1_MS;

function makeHourGetter(timeZone: string): (ms: number) => number {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hour12: false });
    return (ms: number) => Number(fmt.format(new Date(ms))) % 24;
  } catch {
    return (ms: number) => new Date(ms).getUTCHours();
  }
}

const getTokyoH = makeHourGetter('Asia/Tokyo');
const getLondonH = makeHourGetter('Europe/London');
const getNyH = makeHourGetter('America/New_York');

function aggregateDaily(h1: Candle[]): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of h1) {
    const day = c.time - (c.time % D1_MS);
    const prev = map.get(day);
    if (!prev) {
      map.set(day, { time: day, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

function rmaAtr(candles: Candle[], len = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(Number.NaN);
  if (n < len) return out;
  const tr = candles.map((b, i) =>
    i === 0
      ? b.high - b.low
      : Math.max(
          b.high - b.low,
          Math.abs(b.high - candles[i - 1].close),
          Math.abs(b.low - candles[i - 1].close),
        ),
  );
  let prev = tr.slice(0, len).reduce((s, v) => s + v, 0) / len;
  out[len - 1] = prev;
  for (let i = len; i < n; i++) {
    prev = (prev * (len - 1) + tr[i]) / len;
    out[i] = prev;
  }
  return out;
}

function biasOf(close: number, high: number, low: number): -1 | 0 | 1 {
  const mid = (high + low) / 2;
  return close > mid ? 1 : close < mid ? -1 : 0;
}

export function evaluateDolPro(candlesByTf: Pick<Record<TrendTimeframe, Candle[]>, 'M5' | 'H1' | 'H4'>): DolProResult {
  const m5 = candlesByTf.M5 ?? [];
  const h1 = candlesByTf.H1 ?? [];
  const h4 = candlesByTf.H4 ?? [];
  const n = m5.length;
  if (n < 20) return EMPTY_DOL;

  const d1 = aggregateDaily(h1);
  const depth = 12;
  const span = 3;
  const tol = 0.22;
  const gapMin = 0.45;
  const horizon = 24;
  const atr = rmaAtr(m5, 14);

  const makeLookup = (arr: Candle[], step: number) => {
    let ptr = -1;
    return (tClose: number): { bar: Candle; prev2: Candle | null } | null => {
      while (ptr + 1 < arr.length && arr[ptr + 1].time + step <= tClose) ptr++;
      if (ptr < 0) return null;
      return { bar: arr[ptr], prev2: ptr >= 2 ? arr[ptr - 2] : null };
    };
  };
  const h1At = makeLookup(h1, H1_MS);
  const h4At = makeLookup(h4, H4_MS);
  const d1At = makeLookup(d1, D1_MS);
  const h1Atr = rmaAtr(h1, 14);
  const h4Atr = rmaAtr(h4, 14);
  const h1IdxByTime = new Map(h1.map((c, idx) => [c.time, idx]));
  const h4IdxByTime = new Map(h4.map((c, idx) => [c.time, idx]));

  interface Level {
    px: number;
    side: 1 | -1;
    kind: string;
    frame: string;
    born: number;
    bornTime: number;
    weight: number;
  }
  const book: Level[] = [];
  const addLvl = (px: number, side: 1 | -1, kind: string, frame: string, born: number, bornTime: number, weight: number) => {
    if (!Number.isFinite(px)) return;
    book.push({ px: roundPrice(px), side, kind, frame, born, bornTime, weight });
    if (book.length > 80) book.shift();
  };
  const clearKind = (k: string) => {
    for (let i = book.length - 1; i >= 0; i--) {
      if (book[i].kind === k) book.splice(i, 1);
    }
  };
  const setExtremes = (tag: string, frame: string, hi: number, lo: number, w: number, idx: number, t: number) => {
    clearKind(tag + 'H');
    clearKind(tag + 'L');
    addLvl(hi, 1, tag + 'H', frame, idx, t, w);
    addLvl(lo, -1, tag + 'L', frame, idx, t, w);
  };
  const addGap = (hi: number, lo: number, oldHi: number, oldLo: number, vol: number, frame: string, w: number, idx: number, t: number) => {
    if (!Number.isFinite(vol) || vol <= 0) return;
    if (lo - oldHi >= gapMin * vol && lo > oldHi) addLvl(lo, -1, 'FVG', frame, idx, t, w);
    if (oldLo - hi >= gapMin * vol && oldLo > hi) addLvl(hi, 1, 'FVG', frame, idx, t, w);
  };

  const sessState: Record<string, { in: boolean; hi: number; lo: number; ok: boolean }> = {
    'AS-': { in: false, hi: Number.NaN, lo: Number.NaN, ok: false },
    'LON-': { in: false, hi: Number.NaN, lo: Number.NaN, ok: false },
    'NY-': { in: false, hi: Number.NaN, lo: Number.NaN, ok: false },
  };

  let lastH1Time = -1;
  let lastH4Time = -1;
  let lastD1Time = -1;
  let priorH = Number.NaN;
  let priorL = Number.NaN;
  let priorHiAt = -1;
  let priorLoAt = -1;
  let sesVote = 0;
  let eventBar = -999;
  let pattern = '—';

  let v5m: -1 | 0 | 1 = 0;
  let v1h: -1 | 0 | 1 = 0;
  let v4h: -1 | 0 | 1 = 0;
  let netVotes = 0;
  let target: number | null = null;
  let bandHigh: number | null = null;
  let bandLow: number | null = null;
  let side: 1 | -1 | 0 = 0;
  let kind = '';
  let frame = '';
  let grade: DolGrade = '';
  let merged = 0;
  let originTime: number | null = null;
  let lastVol = 1;

  for (let i = 0; i < n; i++) {
    const b = m5[i];
    const vol = Math.max(0.01, Number.isFinite(atr[i]) ? atr[i] : b.high - b.low);
    lastVol = vol;

    // Session High/Low tracking
    const hTok = getTokyoH(b.time);
    const hLon = getLondonH(b.time);
    const hNy = getNyH(b.time);
    const sessChecks: Array<[string, boolean]> = [
      ['AS-', hTok >= 9 && hTok < 15],
      ['LON-', hLon >= 8 && hLon < 13],
      ['NY-', hNy >= 8 && hNy < 16],
    ];
    for (const [tag, inside] of sessChecks) {
      const s = sessState[tag];
      if (inside) {
        if (!s.in) {
          s.ok = i > 0;
          s.hi = b.high;
          s.lo = b.low;
        } else {
          s.hi = Math.max(s.hi, b.high);
          s.lo = Math.min(s.lo, b.low);
        }
      } else if (s.in && s.ok) {
        setExtremes(tag, 'SESSION', s.hi, s.lo, 3.6, i, b.time);
        s.ok = false;
      }
      s.in = inside;
    }

    // Closed HTF FVG & PDH/PDL
    const h1Info = h1At(b.time + M5_MS);
    if (h1Info && h1Info.bar.time !== lastH1Time) {
      lastH1Time = h1Info.bar.time;
      if (h1Info.prev2) {
        const hiIdx = h1IdxByTime.get(h1Info.bar.time) ?? -1;
        const vH1 = hiIdx >= 0 ? h1Atr[hiIdx] : vol * 2;
        addGap(h1Info.bar.high, h1Info.bar.low, h1Info.prev2.high, h1Info.prev2.low, vH1, '1H', 3.3, i, b.time);
      }
    }
    const h4Info = h4At(b.time + M5_MS);
    if (h4Info && h4Info.bar.time !== lastH4Time) {
      lastH4Time = h4Info.bar.time;
      if (h4Info.prev2) {
        const fIdx = h4IdxByTime.get(h4Info.bar.time) ?? -1;
        const vH4 = fIdx >= 0 ? h4Atr[fIdx] : vol * 4;
        addGap(h4Info.bar.high, h4Info.bar.low, h4Info.prev2.high, h4Info.prev2.low, vH4, '4H', 3.9, i, b.time);
      }
    }
    const d1Info = d1At(b.time + M5_MS);
    if (d1Info && d1Info.bar.time !== lastD1Time) {
      lastD1Time = d1Info.bar.time;
      setExtremes('PD', '1D', d1Info.bar.high, d1Info.bar.low, 4.5, i, b.time);
    }

    // Retire touched levels & detect Judas Sweep vs Continuation
    let testDir = 0;
    let rejection = 0;
    let sessionKey = '';
    let bothRejected = false;
    for (let j = book.length - 1; j >= 0; j--) {
      const p = book[j];
      if (p.kind === 'FVG' && i - p.born > 700) {
        book.splice(j, 1);
        continue;
      }
      if (p.side === 1 ? b.high >= p.px : b.low <= p.px) {
        if (p.frame === 'SESSION') {
          const taken = p.side === 1 ? b.high > p.px : b.low < p.px;
          if (taken && (b.close - p.px) * p.side < 0) {
            bothRejected = bothRejected || rejection === p.side;
            rejection = -p.side;
            sessionKey = p.kind;
          } else if ((b.close - p.px) * p.side > 0 && rejection === 0) {
            testDir = p.side;
            sessionKey = p.kind;
          }
        }
        book.splice(j, 1);
      }
    }
    if (bothRejected || i - eventBar >= depth) {
      sesVote = 0;
      pattern = '—';
    }
    if (!bothRejected && (rejection !== 0 || testDir !== 0)) {
      sesVote = rejection !== 0 ? 2 * rejection : testDir;
      const isJudas = rejection !== 0;
      pattern = `${sesVote > 0 ? '▲' : '▼'} ${isJudas ? 'Judas' : 'Cont.'} ${sessionKey}`;
      eventBar = i;
    }

    // Confirmed 5m pivots (span = 3)
    const c = i - span;
    if (c >= span) {
      let isH = true;
      let isL = true;
      for (let k = 1; k <= span; k++) {
        if (!(m5[c].high > m5[c - k].high) || !(m5[c].high >= m5[c + k].high)) isH = false;
        if (!(m5[c].low < m5[c - k].low) || !(m5[c].low <= m5[c + k].low)) isL = false;
      }
      const rHi = Math.max(...m5.slice(Math.max(0, i - span + 1), i + 1).map((x) => x.high));
      const rLo = Math.min(...m5.slice(Math.max(0, i - span + 1), i + 1).map((x) => x.low));
      if (isH && m5[c].high > rHi) {
        const eq = Number.isFinite(priorH) && Math.abs(m5[c].high - priorH) <= tol * vol && i - priorHiAt <= 180;
        addLvl(eq ? Math.max(m5[c].high, priorH) : m5[c].high, 1, eq ? 'EQH' : 'BSL', '5m', c, m5[c].time, eq ? 4.0 : 1.9);
        priorH = m5[c].high;
        priorHiAt = i;
      }
      if (isL && m5[c].low < rLo) {
        const eq = Number.isFinite(priorL) && Math.abs(m5[c].low - priorL) <= tol * vol && i - priorLoAt <= 180;
        addLvl(eq ? Math.min(m5[c].low, priorL) : m5[c].low, -1, eq ? 'EQL' : 'SSL', '5m', c, m5[c].time, eq ? 4.0 : 1.9);
        priorL = m5[c].low;
        priorLoAt = i;
      }
    }
    if (i >= 2 && Number.isFinite(atr[i])) {
      addGap(b.high, b.low, m5[i - 2].high, m5[i - 2].low, atr[i], '5m', 2.9, i, b.time);
    }

    // Evaluate final ranking on the latest closed bar
    if (i === n - 1) {
      const recent = m5.slice(Math.max(0, i - depth + 1), i + 1);
      const ceil = Math.max(...recent.map((x) => x.high));
      const flr = Math.min(...recent.map((x) => x.low));
      v5m = biasOf(b.close, ceil, flr);
      v1h = h1Info ? biasOf(h1Info.bar.close, h1Info.bar.high, h1Info.bar.low) : 0;
      v4h = h4Info ? biasOf(h4Info.bar.close, h4Info.bar.high, h4Info.bar.low) : 0;
      netVotes = v5m + v1h + v4h + sesVote;

      let best = -Infinity;
      for (const p of book) {
        if (p.side === 1 ? p.px > ceil : p.px < flr) {
          const dist = Math.abs(p.px - b.close) / vol;
          const rank = p.weight + 1.05 * p.side * netVotes - 1.45 * Math.log(1 + dist);
          if (rank > best) {
            best = rank;
            target = p.px;
            kind = p.kind;
            frame = p.frame;
            side = p.side;
            originTime = p.bornTime;
          }
        }
      }

      if (target !== null && side !== 0) {
        let peak = target;
        let basePx = target;
        for (const p of book) {
          const outside = side === 1 ? p.px > ceil : p.px < flr;
          if (outside && p.side === side && Math.abs(p.px - target) <= tol * vol) {
            peak = Math.max(peak, p.px);
            basePx = Math.min(basePx, p.px);
            merged += 1;
            if (originTime === null || p.bornTime < originTime) originTime = p.bornTime;
          }
        }
        bandHigh = roundPrice(peak + vol * 0.17);
        bandLow = roundPrice(basePx - vol * 0.17);
        const quality = best + Math.min(2, Math.max(0, merged - 1)) * 0.75;
        grade = quality >= 5 ? 'A+' : quality >= 3.5 ? 'A' : quality >= 1.5 ? 'B' : 'C';
      }
    }
  }

  // Historical PoT (completed 24-bar windows only)
  let pot: number | null = null;
  let potSamples = 0;
  if (target !== null && side !== 0 && n > horizon + 20) {
    const needed = Math.abs(target - m5[n - 1].close) / lastVol;
    let hits = 0;
    for (let start = 14; start + horizon < n; start++) {
      const a = atr[start];
      if (!Number.isFinite(a) || a <= 0) continue;
      let ext = side === 1 ? -Infinity : Infinity;
      for (let k = start + 1; k <= start + horizon; k++) {
        if (side === 1) ext = Math.max(ext, m5[k].high);
        else ext = Math.min(ext, m5[k].low);
      }
      const travel = side === 1 ? (ext - m5[start].close) / a : (m5[start].close - ext) / a;
      potSamples += 1;
      if (travel >= needed) hits += 1;
    }
    if (potSamples >= 20) {
      pot = Math.round((100 * hits) / potSamples * 10) / 10;
    }
  }

  return {
    side,
    target,
    bandHigh,
    bandLow,
    kind,
    frame,
    grade,
    merged,
    netVotes,
    v5m,
    v1h,
    v4h,
    sesVote,
    pattern,
    pot,
    potSamples,
    originTime,
  };
}

/** True when a Third Eye M5 signal aligns with a high-conviction DOL Pro Grade A or A+ draw. */
export function isDolSniperAligned(direction: SignalDirection, dol: DolProResult | null | undefined): boolean {
  if (!dol || dol.target === null) return false;
  if (dol.grade !== 'A+' && dol.grade !== 'A') return false;
  return (direction === 'BUY' && dol.side === 1) || (direction === 'SELL' && dol.side === -1);
}
