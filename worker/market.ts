import { TF_DURATION_MS, BINANCE_INTERVAL_MAP, MYT_OFFSET_MS, roundPrice,
  type TrendTimeframe, type Candle, type FeedSnapshot } from '../src/engine.ts';

export const minute = 60_000;
const BINANCE_BASE = 'https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT';
const MEXC_BASE = 'https://api.mexc.com/api/v3/klines?symbol=PAXGUSDT';
const GATE_BASE = 'https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=PAXG_USDT';
const OKX_BASE = 'https://www.okx.com/api/v5/market/candles?instId=XAUT-USDT';
const OKX_HIST_BASE = 'https://www.okx.com/api/v5/market/history-candles?instId=XAUT-USDT';

const REQ_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (compatible; AURIX-Monitor/1.0)',
};

async function get(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(9000), headers: REQ_HEADERS });
  if (!res.ok) throw new Error('Market provider HTTP ' + res.status);
  return res.json();
}

function validateBars(candles: Candle[], interval: string, duration: number, start: number, count: number): Candle[] {
  if (!Array.isArray(candles) || candles.length !== count) {
    throw new Error('Missing ' + interval + ' candles');
  }
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (
      c.time !== start + i * duration ||
      ![c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) ||
      c.low <= 0 ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close)
    ) {
      throw new Error('Invalid ' + interval + ' candle');
    }
  }
  return candles;
}

async function fetchBinanceBars(interval: string, duration: number, start: number, end: number, count: number): Promise<Candle[]> {
  const data = await get(
    BINANCE_BASE + '&interval=' + interval + '&startTime=' + start + '&endTime=' + (end - 1) + '&limit=' + count
  );
  if (!Array.isArray(data) || data.length !== count) throw new Error('Missing ' + interval + ' candles');
  const out = data.map((row) => {
    const [time, open, high, low, close, volume, through] = row.map(Number);
    if (through !== time + duration - 1) throw new Error('Invalid ' + interval + ' candle');
    return { time, open, high, low, close, volume };
  });
  return validateBars(out, interval, duration, start, count);
}

async function fetchMexcBars(interval: string, duration: number, start: number, end: number, count: number): Promise<Candle[]> {
  const mexcInterval = interval === '1h' ? '60m' : interval;
  const data = await get(
    MEXC_BASE + '&interval=' + mexcInterval + '&startTime=' + start + '&endTime=' + (end - 1) + '&limit=' + count
  );
  if (!Array.isArray(data)) throw new Error('Missing ' + interval + ' candles');
  const map = new Map<number, Candle>();
  for (const row of data) {
    const [time, open, high, low, close, volume] = row.map(Number);
    if (time >= start && time < end) {
      map.set(time, { time, open, high, low, close, volume });
    }
  }
  const out = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return validateBars(out, interval, duration, start, count);
}

async function fetchGateBars(interval: string, duration: number, start: number, end: number, count: number): Promise<Candle[]> {
  const fromSec = Math.floor(start / 1000);
  const toSec = Math.floor((end - 1) / 1000);
  const data = await get(
    GATE_BASE + '&interval=' + interval + '&from=' + fromSec + '&to=' + toSec
  );
  if (!Array.isArray(data)) throw new Error('Missing ' + interval + ' candles');
  const map = new Map<number, Candle>();
  for (const row of data) {
    // Gate.io format: [tsSec, quoteVol, close, high, low, open, baseVol, isClosed]
    const time = Number(row[0]) * 1000;
    const close = Number(row[2]);
    const high = Number(row[3]);
    const low = Number(row[4]);
    const open = Number(row[5]);
    const volume = Number(row[6] ?? row[1] ?? 0);
    if (time >= start && time < end) {
      map.set(time, { time, open, high, low, close, volume });
    }
  }
  const out = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return validateBars(out, interval, duration, start, count);
}

async function fetchOkxBars(interval: string, duration: number, start: number, end: number, count: number): Promise<Candle[]> {
  const okxBar = interval === '1h' ? '1H' : interval === '4h' ? '4H' : interval;
  const map = new Map<number, Candle>();
  let cursor = end + duration;
  const pageLimit = Math.min(300, Math.max(100, count + 5));
  for (let page = 0; page < 3 && map.size < count; page++) {
    const endpoint = page === 0 ? OKX_BASE : OKX_HIST_BASE;
    const afterParam = page === 0 ? '' : '&after=' + cursor;
    const json = (await get(endpoint + '&bar=' + okxBar + afterParam + '&limit=' + pageLimit)) as {
      data?: string[][];
    };
    const rows = Array.isArray(json?.data) ? json.data : [];
    if (rows.length === 0) break;
    let oldest = cursor;
    for (const row of rows) {
      const time = Number(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5] ?? 0);
      if (time < oldest) oldest = time;
      if (time >= start && time < end) {
        map.set(time, { time, open, high, low, close, volume });
      }
    }
    if (oldest <= start || oldest === cursor) break;
    cursor = oldest;
  }
  const out = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return validateBars(out, interval, duration, start, count);
}

async function fetchSpotGoldPrice(): Promise<number> {
  // Primary 1: gold-api.com spot XAU
  try {
    const spot = (await get('https://api.gold-api.com/price/XAU')) as { price?: number };
    const price = Number(spot?.price);
    if (Number.isFinite(price) && price > 0) return price;
  } catch {
    // Fall through to institutional Swissquote XAU/USD feed
  }
  // Primary 2: Swissquote Bank live BBO XAU/USD feed
  const sq = (await get(
    'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD'
  )) as Array<{ spreadProfilePrices?: Array<{ bid?: number; ask?: number }> }>;
  const quote = sq?.[0]?.spreadProfilePrices?.find((p) => Number.isFinite(p.bid) && Number.isFinite(p.ask));
  if (quote && Number.isFinite(quote.bid) && Number.isFinite(quote.ask)) {
    const mid = ((quote.bid as number) + (quote.ask as number)) / 2;
    if (mid > 0) return roundPrice(mid);
  }
  throw new Error('Missing gold calibration');
}

// Candles are keyed by open time. Never fill a gap with synthetic prices.
// Prefer high-liquidity Binance PAXGUSDT and OKX XAUT-USDT before thinner Gate/MEXC fallbacks.
export async function bars(interval: string, duration: number, end: number, count: number): Promise<Candle[]> {
  const start = end - duration * count;
  const providers = [
    () => fetchBinanceBars(interval, duration, start, end, count),
    () => fetchOkxBars(interval, duration, start, end, count),
    () => fetchGateBars(interval, duration, start, end, count),
    () => fetchMexcBars(interval, duration, start, end, count),
  ];
  let lastErr: unknown = new Error('No market provider available');
  for (const run of providers) {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Invalid ')) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

export async function marketSnapshot(end: number, fixedBasis?: number): Promise<FeedSnapshot> {
  const frames = Object.keys(TF_DURATION_MS) as TrendTimeframe[];
  const candlesByTf = {} as FeedSnapshot['candlesByTf'];
  await Promise.all(frames.map(async tf => {
    const step = TF_DURATION_MS[tf];
    const barCount = tf === 'H4' ? 80 : tf === 'M5' ? 180 : 140;
    candlesByTf[tf] = await bars(BINANCE_INTERVAL_MAP[tf], step, end - end % step, barCount);
  }));
  const last = candlesByTf.M5.at(-1)!;
  let basis = fixedBasis;
  if (basis == null) {
    const price = await fetchSpotGoldPrice();
    basis = roundPrice(price - last.close);
  }
  const offset = basis;
  for (const tf of frames) {
    for (const c of candlesByTf[tf]) {
      for (const k of ['open', 'high', 'low', 'close'] as const) c[k] = roundPrice(c[k] + offset);
    }
  }
  const dayStart = Math.floor((end + MYT_OFFSET_MS) / 86400000) * 86400000 - MYT_OFFSET_MS;
  const dailyOpen = candlesByTf.H1.find(c => c.time >= dayStart)?.open ?? last.close;
  return { symbol: 'XAU/USD', providerName: 'Gold Spot · Multi-Exchange Feed', isDemo: false,
    candlesByTf, lastPrice: last.close, updatedAtMs: end, dailyOpen, basisOffsetUsd: offset,
    bid: roundPrice(last.close - 0.15), ask: roundPrice(last.close + 0.15) };
}
