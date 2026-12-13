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
  source: 'Financial Modeling Prep';
};

type FmpEvent = {
  date?: unknown; country?: unknown; event?: unknown; currency?: unknown;
  impact?: unknown; previous?: unknown; estimate?: unknown; actual?: unknown; unit?: unknown;
};

let cache: { expiresAt: number; events: EconomicRelease[] } | undefined;

function value(raw: unknown): string | number | null {
  return typeof raw === 'string' || typeof raw === 'number' ? raw : null;
}

/** Cache upstream economic-calendar results for five minutes per Worker isolate. */
export async function economicCalendar(env: { FMP_API_KEY?: string }, now: number) {
  if (cache && now < cache.expiresAt) return { events: cache.events, updatedAtMs: cache.expiresAt - 5 * 60_000, source: 'Financial Modeling Prep' };
  const key = String(env.FMP_API_KEY || '').trim();
  if (!key) return { events: [], updatedAtMs: null, source: null, unavailable: 'provider_not_configured' };

  const from = new Date(now - 24 * 60 * 60_000).toISOString().slice(0, 10);
  const to = new Date(now + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const url = new URL('https://financialmodelingprep.com/stable/economic-calendar');
  url.searchParams.set('country', 'US');
  url.searchParams.set('from', from);
  url.searchParams.set('to', to);
  url.searchParams.set('apikey', key);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Economic calendar provider returned HTTP ' + response.status);
    const rows = await response.json() as FmpEvent[];
    if (!Array.isArray(rows)) throw new Error('Economic calendar response was invalid');
    const events = rows.filter(row => row.country === 'US' && row.currency === 'USD' && typeof row.date === 'string' && typeof row.event === 'string')
      .slice(0, 120).map(row => ({
        id: `${row.date}:${row.event}`,
        title: String(row.event), dateUtc: String(row.date), country: 'US', currency: 'USD',
        impact: (row.impact === 'High' || row.impact === 'Medium' ? row.impact : 'Low') as EconomicRelease['impact'],
        previous: value(row.previous), estimate: value(row.estimate), actual: value(row.actual),
        unit: typeof row.unit === 'string' ? row.unit : null,
        source: 'Financial Modeling Prep' as const,
      }));
    cache = { expiresAt: now + 5 * 60_000, events };
    return { events, updatedAtMs: now, source: 'Financial Modeling Prep' };
  } catch {
    return { events: cache?.events ?? [], updatedAtMs: cache ? cache.expiresAt - 5 * 60_000 : null,
      source: cache ? 'Financial Modeling Prep' : null, unavailable: 'provider_unavailable' };
  }
}
