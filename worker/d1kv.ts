// Lightweight key-value storage backed by D1 (5 GB / 100,000 writes/day free tier)
// so high-frequency cron writes never exhaust Cloudflare KV's 1,000 writes/day free limit.

const initialized = new WeakSet<object>();

async function ensureAppKv(db: D1Database): Promise<void> {
  if (initialized.has(db)) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS app_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
  ]);
  initialized.add(db);
}

export async function d1KvGet(db: D1Database, key: string): Promise<string | null> {
  await ensureAppKv(db);
  const row = await db.prepare('SELECT v FROM app_kv WHERE k = ?').bind(key).first<{ v: string }>();
  return row?.v ?? null;
}

export async function d1KvPut(db: D1Database, key: string, value: string): Promise<void> {
  await ensureAppKv(db);
  await db.batch([
    db.prepare('INSERT INTO app_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
      .bind(key, value),
  ]);
}

export async function d1KvDelete(db: D1Database, key: string): Promise<void> {
  await ensureAppKv(db);
  await db.batch([
    db.prepare('DELETE FROM app_kv WHERE k = ?').bind(key),
  ]);
}
