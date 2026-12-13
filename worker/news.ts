export type EconomicRelease = {
  id: string;
  title: string;
  dateUtc: string;
  country: string;
  currency: string;
  impact: 'High' | 'Medium' | 'Low';
  previous: string | number | null;
  estimate: string | number | null;
  actual: string | number | null;
  unit: string | null;
  source: 'Financial Modeling Prep' | 'TradingView Calendar' | 'ForexFactory (Public)';
};

type FmpEvent = {
  date?: unknown; country?: unknown; event?: unknown; currency?: unknown;
  impact?: unknown; previous?: unknown; estimate?: unknown; actual?: unknown; unit?: unknown;
};

type TvEvent = {
  id?: unknown; title?: unknown; country?: unknown; currency?: unknown; date?: unknown;
  importance?: unknown; actual?: unknown; forecast?: unknown; previous?: unknown; unit?: unknown; scale?: unknown;
};

type FfEvent = {
  title?: unknown; country?: unknown; date?: unknown; impact?: unknown;
  forecast?: unknown; previous?: unknown; actual?: unknown;
};

const REQ_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

let cache: { expiresAt: number; updatedAtMs: number; source: EconomicRelease['source']; events: EconomicRelease[] } | undefined;

function value(raw: unknown): string | number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const t = raw.trim();
    return t ? t : null;
  }
  return null;
}

async function fetchTradingViewCalendar(now: number): Promise<EconomicRelease[]> {
  const from = new Date(now - 24 * 60 * 60_000).toISOString();
  const to = new Date(now + 7 * 24 * 60 * 60_000).toISOString();
  const url = new URL('https://economic-calendar.tradingview.com/events');
  url.searchParams.set('from', from);
  url.searchParams.set('to', to);
  url.searchParams.set('countries', 'US');

  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: {
      ...REQ_HEADERS,
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
    },
  });
  if (!res.ok) throw new Error('TV Calendar HTTP ' + res.status);
  const json = (await res.json()) as { result?: TvEvent[] };
  const rows = Array.isArray(json?.result) ? json.result : [];

  const out: EconomicRelease[] = [];
  for (const row of rows) {
    if (String(row.country || '').toUpperCase() !== 'US') continue;
    const title = String(row.title || '').trim();
    const rawDate = String(row.date || '').trim();
    if (!title || !rawDate) continue;
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) continue;
    const dateUtc = parsed.toISOString();
    const imp = Number(row.importance);
    const impact: EconomicRelease['impact'] =
      imp >= 1 ? 'High' : imp === 0 ? 'Medium' : 'Low';
    const unitStr = [row.scale, row.unit]
      .filter((x) => typeof x === 'string' && x.trim().length > 0)
      .map((x) => String(x).trim())
      .join('');
    out.push({
      id: String(row.id || `${dateUtc}:${title}`),
      title,
      dateUtc,
      country: 'US',
      currency: String(row.currency || 'USD').toUpperCase(),
      impact,
      previous: value(row.previous),
      estimate: value(row.forecast),
      actual: value(row.actual),
      unit: unitStr || null,
      source: 'TradingView Calendar',
    });
  }
  out.sort((a, b) => Date.parse(a.dateUtc) - Date.parse(b.dateUtc));
  if (out.length === 0) throw new Error('No US TradingView calendar events found');
  return out.slice(0, 120);
}

async function fetchForexFactoryCalendar(): Promise<EconomicRelease[]> {
  const urls = [
    'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
    'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
  ];
  const results = await Promise.allSettled(
    urls.map(async (u) => {
      const res = await fetch(u, { signal: AbortSignal.timeout(8000), headers: REQ_HEADERS });
      if (!res.ok) throw new Error('FF HTTP ' + res.status);
      const data = await res.json();
      return Array.isArray(data) ? (data as FfEvent[]) : [];
    })
  );

  const seen = new Set<string>();
  const out: EconomicRelease[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const row of r.value) {
      if (String(row.country || '').toUpperCase() !== 'USD') continue;
      const title = String(row.title || '').trim();
      const rawDate = String(row.date || '').trim();
      if (!title || !rawDate) continue;
      const parsed = new Date(rawDate);
      if (Number.isNaN(parsed.getTime())) continue;
      const dateUtc = parsed.toISOString();
      const id = `${dateUtc}:${title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const rawImpact = String(row.impact || '').trim();
      const impact: EconomicRelease['impact'] =
        rawImpact === 'High' ? 'High' : rawImpact === 'Medium' ? 'Medium' : 'Low';
      out.push({
        id,
        title,
        dateUtc,
        country: 'US',
        currency: 'USD',
        impact,
        previous: value(row.previous),
        estimate: value(row.forecast),
        actual: value(row.actual),
        unit: null,
        source: 'ForexFactory (Public)',
      });
    }
  }
  out.sort((a, b) => Date.parse(a.dateUtc) - Date.parse(b.dateUtc));
  if (out.length === 0) throw new Error('No USD calendar events found');
  return out.slice(0, 120);
}

/** Cache upstream economic-calendar results per Worker isolate. */
export async function economicCalendar(env: { FMP_API_KEY?: string }, now: number) {
  if (cache && now < cache.expiresAt) {
    return { events: cache.events, updatedAtMs: cache.updatedAtMs, source: cache.source };
  }

  const key = String(env.FMP_API_KEY || '').trim();
  if (key) {
    const from = new Date(now - 24 * 60 * 60_000).toISOString().slice(0, 10);
    const to = new Date(now + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const url = new URL('https://financialmodelingprep.com/stable/economic-calendar');
    url.searchParams.set('country', 'US');
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    url.searchParams.set('apikey', key);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000), headers: REQ_HEADERS });
      if (!response.ok) throw new Error('Economic calendar provider returned HTTP ' + response.status);
      const rows = (await response.json()) as FmpEvent[];
      if (!Array.isArray(rows)) throw new Error('Economic calendar response was invalid');
      const events = rows
        .filter(
          (row) =>
            row.country === 'US' &&
            row.currency === 'USD' &&
            typeof row.date === 'string' &&
            typeof row.event === 'string'
        )
        .slice(0, 120)
        .map((row) => ({
          id: `${row.date}:${row.event}`,
          title: String(row.event),
          dateUtc: String(row.date),
          country: 'US',
          currency: 'USD',
          impact: (row.impact === 'High' || row.impact === 'Medium' ? row.impact : 'Low') as EconomicRelease['impact'],
          previous: value(row.previous),
          estimate: value(row.estimate),
          actual: value(row.actual),
          unit: typeof row.unit === 'string' ? row.unit : null,
          source: 'Financial Modeling Prep' as const,
        }));
      cache = { expiresAt: now + 5 * 60_000, updatedAtMs: now, source: 'Financial Modeling Prep', events };
      return { events, updatedAtMs: now, source: 'Financial Modeling Prep' };
    } catch {
      // Fall through to free TradingView / ForexFactory calendars
    }
  }

  try {
    const events = await fetchTradingViewCalendar(now);
    cache = { expiresAt: now + 10 * 60_000, updatedAtMs: now, source: 'TradingView Calendar', events };
    return { events, updatedAtMs: now, source: 'TradingView Calendar' };
  } catch {
    // Fall through to ForexFactory
  }

  try {
    const events = await fetchForexFactoryCalendar();
    cache = { expiresAt: now + 15 * 60_000, updatedAtMs: now, source: 'ForexFactory (Public)', events };
    return { events, updatedAtMs: now, source: 'ForexFactory (Public)' };
  } catch {
    return {
      events: cache?.events ?? [],
      updatedAtMs: cache ? cache.updatedAtMs : null,
      source: cache ? cache.source : null,
      unavailable: 'provider_unavailable',
    };
  }
}
