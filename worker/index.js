// XAU Confluence Desk — Cloudflare Workers + KV Access Key Server
// Bindings required in Cloudflare Dashboard:
//   1. KV Namespace binding: ACCESS_KEYS
//   2. Secret / Environment variable: ADMIN_KEY  (your private admin password)
// Optional Environment variable:
//   - ALLOWED_ORIGIN (defaults to "*")

import { readFeed, tick } from './book.ts';
import { isNasdaqReady, readNasdaqFeed, tickNasdaq } from './nasdaq.ts';
import { economicCalendar } from './news.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_PREFIX = 'key:';

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const allowed = (env.ALLOWED_ORIGIN || '*').trim();
  const allowOrigin =
    allowed === '*'
      ? origin === 'null'
        ? '*'
        : origin
      : origin === allowed
        ? origin
        : allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key',
    'Access-Control-Max-Age': '86400',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
  };
}

function jsonResp(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request, env),
  });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function normalizeKey(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function generateAccessKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) part1 += alphabet[bytes[i] % alphabet.length];
  for (let i = 4; i < 8; i++) part2 += alphabet[bytes[i] % alphabet.length];
  return `GOLD-${part1}-${part2}`;
}

function computeStatus(rec, now) {
  if (rec.revoked) return 'REVOKED';
  if (!rec.activatedAt) return 'UNUSED';
  if (rec.expiresAt && now > rec.expiresAt) return 'EXPIRED';
  return 'ACTIVE';
}

function formatRecord(rec, now) {
  const status = computeStatus(rec, now);
  const remainingMs =
    rec.expiresAt && now < rec.expiresAt ? rec.expiresAt - now : 0;
  return {
    key: rec.key,
    label: rec.label || '',
    durationDays: rec.durationDays,
    lockDevice: Boolean(rec.lockDevice),
    deviceId: rec.deviceId || null,
    createdAt: rec.createdAt,
    activatedAt: rec.activatedAt || null,
    expiresAt: rec.expiresAt || null,
    revoked: Boolean(rec.revoked),
    status,
    remainingDays: Math.floor(remainingMs / DAY_MS),
    remainingHours: Math.ceil(remainingMs / (60 * 60 * 1000)),
  };
}

function checkAdmin(body, request, env) {
  const expected = String(env.ADMIN_KEY || '').trim();
  if (!expected) return { ok: false, error: 'ADMIN_KEY secret belum ditetapkan di Cloudflare Worker.' };
  const provided = String(
    request.headers.get('X-Admin-Key') || (body && body.adminKey) || ''
  ).trim();
  if (!safeEqual(provided, expected)) {
    return { ok: false, error: 'Admin Key tidak sah.' };
  }
  return { ok: true };
}

export default {
  async scheduled(_controller, env) {
    const now = Date.now();
    await tick(env.SIGNALS, now);
    if (env.ACCESS_KEYS) {
      await tickNasdaq(env.ACCESS_KEYS, now).catch((err) => {
        console.error('NAS100 tick error:', err instanceof Error ? err.message : String(err));
      });
    }
  },
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const now = Date.now();

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      let lastUpdate = null;
      if (env.SIGNALS) {
        const row = await env.SIGNALS.prepare("SELECT json_extract(payload, '$.updatedAtMs') AS updated FROM signal_state WHERE id=1")
          .first().catch(() => null);
        lastUpdate = row?.updated;
      }
      const nas100Ready = env.ACCESS_KEYS ? await isNasdaqReady(env.ACCESS_KEYS, now) : false;
      return jsonResp(
        {
          ok: true,
          service: 'XAU Confluence Desk Access Key API',
          kvBound: Boolean(env.ACCESS_KEYS),
          adminConfigured: Boolean(env.ADMIN_KEY),
          signalsBound: Boolean(env.SIGNALS),
          signalsReady: Number.isFinite(lastUpdate) && now >= lastUpdate && now - lastUpdate <= 150000,
          nas100Ready,
          serverTime: now,
        },
        200,
        request,
        env
      );
    }

    if (!env.ACCESS_KEYS) {
      return jsonResp(
        { ok: false, error: 'KV namespace binding ACCESS_KEYS belum disambungkan.' },
        500,
        request,
        env
      );
    }

    if (request.method !== 'POST') {
      return jsonResp({ ok: false, error: 'Method not allowed' }, 405, request, env);
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResp({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
    }

    if (path === '/signals') {
      if (!body || typeof body !== 'object') return jsonResp({ok:false}, 400, request, env);
      // Read only. No activation, device binding or access-key changes on polling.
      if (!checkAdmin(body, request, env).ok) {
        const key = normalizeKey(body.key);
        const device = String(body.deviceId || '').trim();
        const raw = key && await env.ACCESS_KEYS.get(KEY_PREFIX + key);
        const rec = raw && JSON.parse(raw);
        if (!rec || computeStatus(rec, now) !== 'ACTIVE' || !rec.expiresAt || rec.expiresAt <= now ||
            (rec.lockDevice && (!device || rec.deviceId !== device))) {
          return jsonResp({ok:false, error:'Akses tidak sah atau telah tamat.'}, 403, request, env);
        }
      }
      const asset = String(body.asset || 'XAUUSD').toUpperCase();
      const result =
        asset === 'NAS100'
          ? await readNasdaqFeed(env.ACCESS_KEYS, body.historyVersion, body.snapshotMs, now)
          : env.SIGNALS && (await readFeed(env.SIGNALS, body.historyVersion, body.snapshotMs));
      if (!result) return jsonResp({ok:false, error:'Menunggu data pelayan.'}, 503, request, env);
      const news = await economicCalendar(env, now);
      return jsonResp({ok:true, asset, serverTime:now, ...result, news}, 200, request, env);
    }

    // 1. Public endpoint: Verify / Activate Access Key
    if (path === '/verify') {
      const key = normalizeKey(body.key);
      const deviceId = String(body.deviceId || '').trim().slice(0, 128);
      if (!key) {
        return jsonResp({ ok: false, reason: 'EMPTY_KEY', error: 'Sila masukkan Access Key.' }, 400, request, env);
      }

      const raw = await env.ACCESS_KEYS.get(KEY_PREFIX + key);
      if (!raw) {
        return jsonResp({ ok: false, reason: 'INVALID', error: 'Access Key tidak sah atau tidak wujud.' }, 401, request, env);
      }

      const rec = JSON.parse(raw);

      if (rec.revoked) {
        return jsonResp(
          { ok: false, reason: 'REVOKED', error: 'Access Key ini telah disekat oleh Admin.' },
          403,
          request,
          env
        );
      }

      // First activation: start countdown from first login!
      let dirty = false;
      if (!rec.activatedAt) {
        rec.activatedAt = now;
        rec.expiresAt = now + Math.max(1, Number(rec.durationDays || 14)) * DAY_MS;
        if (deviceId) rec.deviceId = deviceId;
        dirty = true;
      }

      if (rec.expiresAt && now > rec.expiresAt) {
        if (dirty) await env.ACCESS_KEYS.put(KEY_PREFIX + key, JSON.stringify(rec));
        return jsonResp(
          {
            ok: false,
            reason: 'EXPIRED',
            expiresAt: rec.expiresAt,
            error: 'Tempoh Access Key anda telah tamat. Sila hubungi Admin untuk pembaharuan.',
          },
          403,
          request,
          env
        );
      }

      if (rec.lockDevice) {
        if (!rec.deviceId && deviceId) {
          rec.deviceId = deviceId;
          dirty = true;
        } else if (rec.deviceId && deviceId && rec.deviceId !== deviceId) {
          return jsonResp(
            {
              ok: false,
              reason: 'DEVICE_LOCKED',
              error: 'Access Key ini sudah didaftarkan pada peranti lain (had 1 peranti). Hubungi Admin untuk reset peranti.',
            },
            403,
            request,
            env
          );
        }
      }

      if (dirty) {
        await env.ACCESS_KEYS.put(KEY_PREFIX + key, JSON.stringify(rec));
      }

      return jsonResp({ ok: true, ...formatRecord(rec, now), serverTime: now }, 200, request, env);
    }

    // 2. Admin login check
    if (path === '/admin/login') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);
      return jsonResp({ ok: true, serverTime: now }, 200, request, env);
    }

    // 3. Admin create key (default 14 days = 2 weeks)
    if (path === '/admin/create') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);

      const durationDays = Math.min(3650, Math.max(1, Math.round(Number(body.durationDays || 14))));
      const label = String(body.label || '').trim().slice(0, 60);
      const lockDevice = body.lockDevice !== false;
      const startImmediately = Boolean(body.startImmediately);

      let key = body.customKey ? normalizeKey(body.customKey) : generateAccessKey();
      if (key.length < 4) {
        return jsonResp({ ok: false, error: 'Key mestilah sekurang-kurangnya 4 aksara.' }, 400, request, env);
      }

      const existing = await env.ACCESS_KEYS.get(KEY_PREFIX + key);
      if (existing) {
        if (body.customKey) {
          return jsonResp({ ok: false, error: `Key ${key} sudah wujud.` }, 409, request, env);
        }
        key = generateAccessKey();
      }

      const rec = {
        key,
        label,
        durationDays,
        lockDevice,
        deviceId: null,
        createdAt: now,
        activatedAt: startImmediately ? now : null,
        expiresAt: startImmediately ? now + durationDays * DAY_MS : null,
        revoked: false,
      };

      await env.ACCESS_KEYS.put(KEY_PREFIX + key, JSON.stringify(rec));
      return jsonResp({ ok: true, record: formatRecord(rec, now) }, 200, request, env);
    }

    // 4. Admin list all keys
    if (path === '/admin/list') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);

      const listed = await env.ACCESS_KEYS.list({ prefix: KEY_PREFIX, limit: 1000 });
      const items = await Promise.all(
        listed.keys.map(async (entry) => {
          const raw = await env.ACCESS_KEYS.get(entry.name);
          if (!raw) return null;
          try {
            return formatRecord(JSON.parse(raw), now);
          } catch {
            return null;
          }
        })
      );
      const records = items
        .filter(Boolean)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      return jsonResp({ ok: true, records, serverTime: now }, 200, request, env);
    }

    // 5. Admin actions: revoke, unrevoke, extend, reset_device, delete
    if (path === '/admin/action') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);

      const key = normalizeKey(body.key);
      const action = String(body.action || '').trim();
      if (!key) return jsonResp({ ok: false, error: 'Key diperlukan.' }, 400, request, env);

      if (action === 'delete') {
        await env.ACCESS_KEYS.delete(KEY_PREFIX + key);
        return jsonResp({ ok: true, deleted: key }, 200, request, env);
      }

      const raw = await env.ACCESS_KEYS.get(KEY_PREFIX + key);
      if (!raw) return jsonResp({ ok: false, error: 'Key tidak dijumpai.' }, 404, request, env);
      const rec = JSON.parse(raw);

      if (action === 'revoke') {
        rec.revoked = true;
      } else if (action === 'unrevoke') {
        rec.revoked = false;
      } else if (action === 'reset_device') {
        rec.deviceId = null;
      } else if (action === 'toggle_lock') {
        rec.lockDevice = !rec.lockDevice;
      } else if (action === 'extend') {
        const extraDays = Math.min(365, Math.max(1, Math.round(Number(body.extraDays || 14))));
        if (!rec.activatedAt) {
          rec.durationDays = Number(rec.durationDays || 14) + extraDays;
        } else {
          const base = Math.max(now, Number(rec.expiresAt || now));
          rec.expiresAt = base + extraDays * DAY_MS;
          rec.durationDays = Number(rec.durationDays || 14) + extraDays;
        }
        rec.revoked = false;
      } else {
        return jsonResp({ ok: false, error: `Tindakan tidak dikenali: ${action}` }, 400, request, env);
      }

      await env.ACCESS_KEYS.put(KEY_PREFIX + key, JSON.stringify(rec));
      return jsonResp({ ok: true, record: formatRecord(rec, now) }, 200, request, env);
    }

    return jsonResp({ ok: false, error: 'Not found' }, 404, request, env);
  },
};
