// XAU Confluence Desk — Cloudflare Workers + KV Access Key Server
// Bindings required in Cloudflare Dashboard:
//   1. KV Namespace binding: ACCESS_KEYS
//   2. Secret / Environment variable: ADMIN_KEY  (your private admin password)
// Optional Environment variable:
//   - ALLOWED_ORIGIN (defaults to "*")

import { readFeed, tick } from './book.ts';
import { d1KvDelete, d1KvGet, d1KvPut } from './d1kv.ts';
import { isNasdaqReady, readNasdaqFeed, resetNasdaqStorage, tickNasdaq } from './nasdaq.ts';
import { economicCalendar } from './news.ts';
import { evaluateAgentCouncil } from '../src/council.ts';
import { TF_DURATION_MS, getKillzoneStatus, getXauMarketStatus, isXauMarketOpen } from '../src/engine.ts';
import { evaluateM5AreaSignal } from '../src/m5AreaSignal.ts';
import { evaluateDolPro, isDolSniperAligned } from '../src/dolPro.ts';
import {
  PUSH_LAST_NAS_KEY,
  PUSH_LAST_XAU_KEY,
  PUSH_LAST_XAU_M5_KEY,
  PUSH_SUB_PREFIX,
  endpointId,
  sendWebPush,
} from './push.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_PREFIX = 'key:';
const ENGINE_CONTROL_KEY = 'engine:control';

async function readEngineControl(env) {
  if (!env?.ACCESS_KEYS) return { paused: false, reason: '', updatedAtMs: 0 };
  try {
    const raw = await env.ACCESS_KEYS.get(ENGINE_CONTROL_KEY);
    if (!raw) return { paused: false, reason: '', updatedAtMs: 0 };
    const parsed = JSON.parse(raw);
    return {
      paused: Boolean(parsed?.paused),
      reason: String(parsed?.reason || ''),
      updatedAtMs: Number(parsed?.updatedAtMs || 0),
    };
  } catch {
    return { paused: false, reason: '', updatedAtMs: 0 };
  }
}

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

async function authenticateCaller(body, request, env, now) {
  const deviceId = String((body && body.deviceId) || '').trim().slice(0, 128);
  if (checkAdmin(body, request, env).ok) {
    return { ok: true, ownerRole: 'admin', ownerKey: 'ADMIN', deviceId };
  }
  const key = normalizeKey(body && body.key);
  const raw = key && (await env.ACCESS_KEYS.get(KEY_PREFIX + key));
  const rec = raw && JSON.parse(raw);
  if (
    !rec ||
    computeStatus(rec, now) !== 'ACTIVE' ||
    !rec.expiresAt ||
    rec.expiresAt <= now ||
    (rec.lockDevice && (!deviceId || rec.deviceId !== deviceId))
  ) {
    return { ok: false, error: 'Akses tidak sah atau telah tamat.' };
  }
  return { ok: true, ownerRole: 'user', ownerKey: key, deviceId };
}

function sanitizeSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String(sub.keys?.p256dh || '').trim();
  const auth = String(sub.keys?.auth || '').trim();
  if (!endpoint.startsWith('https://') || !p256dh || !auth) return null;
  return { endpoint, keys: { p256dh, auth } };
}

function sanitizeAlerts(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim().slice(0, 64);
    const asset = String(item.asset || 'XAUUSD').toUpperCase() === 'NAS100' ? 'NAS100' : 'XAUUSD';
    const condition = item.condition === 'below' ? 'below' : 'above';
    const targetPrice = Number(item.targetPrice);
    if (!id || !Number.isFinite(targetPrice) || targetPrice <= 0) continue;
    out.push({ id, asset, condition, targetPrice, triggered: Boolean(item.triggered) });
  }
  return out;
}

function buildSignalPushPayload(assetLabel, active, dolPro = null) {
  const grade = active.confluenceScore >= 80 ? 'A+' : active.confluenceScore >= 68 ? 'A' : 'B+';
  const zRange = `${active.zoneLow.toFixed(2)} - ${active.zoneHigh.toFixed(2)}`;
  const sniper = assetLabel === 'GOLD' && isDolSniperAligned(active.direction, dolPro);
  const title = sniper
    ? `◆ SNIPER ${assetLabel} ${active.direction} [DOL ${dolPro.grade}]`
    : `${assetLabel} ${active.direction} NOW [${grade}]`;
  const dolLine =
    assetLabel === 'GOLD' && dolPro?.target
      ? `\nDOL Target: ${dolPro.kind} ${dolPro.target.toFixed(2)} (${dolPro.grade}${sniper ? ' · SELARI' : ''})`
      : '';
  return {
    title,
    body: `ENTRY: ${active.entryPrice.toFixed(2)} | ZONE: ${zRange}\nSL: ${active.levels.slPrice.toFixed(2)} (${active.levels.slPips}p)\nTP1 (BE): ${active.levels.tp1Price.toFixed(2)}\nTP2: ${active.levels.tp2Price.toFixed(2)}${dolLine}`,
    url: './',
    tag: `aurix-${assetLabel.toLowerCase()}-signal`,
  };
}

function computeXauDolPro(snapshot, now) {
  const tf = snapshot?.candlesByTf;
  if (!tf || !Array.isArray(tf.M5) || tf.M5.length < 20) return null;
  const closed = {
    M5: tf.M5.filter((c) => c.time + TF_DURATION_MS.M5 <= now),
    H1: Array.isArray(tf.H1) ? tf.H1.filter((c) => c.time + TF_DURATION_MS.H1 <= now) : [],
    H4: Array.isArray(tf.H4) ? tf.H4.filter((c) => c.time + TF_DURATION_MS.H4 <= now) : [],
  };
  if (closed.M5.length < 20) return null;
  return evaluateDolPro(closed);
}

function buildM5SniperPushPayload(sig) {
  return {
    title: `🎯 XAU M5 SNIPER ${sig.direction} [HTF ${sig.htfBias}]`,
    body: `ENTRY: ${sig.entry.toFixed(2)}\nSL: ${sig.sl.toFixed(2)} (${sig.slPips}p)\nTP1 (1:1): ${sig.tp1.toFixed(2)}\nTP2 (1:2): ${sig.tp2.toFixed(2)}\nArea Signal Retest · ADX ${sig.adx.toFixed(1)}`,
    url: './',
    tag: 'aurix-xau-m5-sniper',
  };
}

function computeXauM5Sniper(snapshot, now) {
  const m5Raw = snapshot?.candlesByTf?.M5;
  const h1Raw = snapshot?.candlesByTf?.H1;
  if (!Array.isArray(m5Raw) || m5Raw.length < 10) return null;
  const closedM5 = m5Raw.filter((c) => c.time + TF_DURATION_MS.M5 <= now);
  const closedH1 = Array.isArray(h1Raw) ? h1Raw.filter((c) => c.time + TF_DURATION_MS.H1 <= now) : [];
  if (closedM5.length < 10) return null;
  return evaluateM5AreaSignal(closedM5, closedH1);
}

async function getPushMeta(env, key) {
  if (env.SIGNALS) {
    const v = await d1KvGet(env.SIGNALS, key).catch(() => null);
    if (v !== null) return v;
  }
  return env.ACCESS_KEYS ? env.ACCESS_KEYS.get(key).catch(() => null) : null;
}

async function setPushMeta(env, key, value) {
  if (env.SIGNALS) {
    await d1KvPut(env.SIGNALS, key, value);
    return;
  }
  if (env.ACCESS_KEYS) await env.ACCESS_KEYS.put(key, value);
}

async function dispatchCronPushes(env, xauFeed, nasFeed, now, newsEvents = [], engineControl = { paused: false }) {
  const pub = String(env.VAPID_PUBLIC_KEY || '').trim();
  const priv = String(env.VAPID_PRIVATE_KEY || '').trim();
  if (!pub || !priv || !env.ACCESS_KEYS) return;
  const subject = String(env.VAPID_SUBJECT || 'mailto:alerts@aurix.app').trim();

  const signalPayloads = [];
  if (!engineControl?.paused && isXauMarketOpen(now) && xauFeed?.active?.id) {
    const xauCouncil = xauFeed.snapshot && xauFeed.ai
      ? evaluateAgentCouncil({ snapshot: xauFeed.snapshot, ai: xauFeed.ai, newsEvents, nowMs: now, asset: 'XAUUSD' })
      : null;
    if (!xauCouncil || xauCouncil.decision !== 'VETO') {
      const lastId = await getPushMeta(env, PUSH_LAST_XAU_KEY);
      if (lastId !== xauFeed.active.id) {
        await setPushMeta(env, PUSH_LAST_XAU_KEY, xauFeed.active.id);
        const dolPro = computeXauDolPro(xauFeed.snapshot, now);
        signalPayloads.push(buildSignalPushPayload('GOLD', xauFeed.active, dolPro));
      }
    }
  }
  if (!engineControl?.paused && nasFeed?.active?.id) {
    const nasCouncil = nasFeed.snapshot && nasFeed.ai
      ? evaluateAgentCouncil({ snapshot: nasFeed.snapshot, ai: nasFeed.ai, newsEvents, nowMs: now, asset: 'NAS100' })
      : null;
    if (!nasCouncil || nasCouncil.decision !== 'VETO') {
      const lastId = await getPushMeta(env, PUSH_LAST_NAS_KEY);
      if (lastId !== nasFeed.active.id) {
        await setPushMeta(env, PUSH_LAST_NAS_KEY, nasFeed.active.id);
        signalPayloads.push(buildSignalPushPayload('NAS100', nasFeed.active));
      }
    }
  }

  // Throttle KV.list() to stay well below Cloudflare KV's 1,000 lists/day free tier:
  // list immediately whenever a live signal fires, or once every 5 minutes (~288/day) for custom price alerts.
  const checkPriceAlertsNow = Math.floor(now / 60_000) % 5 === 0;
  if (signalPayloads.length === 0 && !checkPriceAlertsNow) return;

  const xauPrice = Number(xauFeed?.snapshot?.lastPrice);
  const nasPrice = Number(nasFeed?.snapshot?.lastPrice);

  const listed = await env.ACCESS_KEYS.list({ prefix: PUSH_SUB_PREFIX, limit: 200 });
  if (!listed.keys.length) return;

  for (const entry of listed.keys) {
    const raw = await env.ACCESS_KEYS.get(entry.name);
    if (!raw) continue;
    let subRec;
    try {
      subRec = JSON.parse(raw);
    } catch {
      continue;
    }

    // Verify user Access Key is still active (stop pushing automatically once expired or revoked)
    if (subRec.ownerRole === 'user') {
      const keyRaw = await env.ACCESS_KEYS.get(KEY_PREFIX + subRec.ownerKey);
      const keyRec = keyRaw ? JSON.parse(keyRaw) : null;
      if (!keyRec || computeStatus(keyRec, now) !== 'ACTIVE' || !keyRec.expiresAt || keyRec.expiresAt <= now) {
        continue;
      }
    }

    const toSend = [...signalPayloads];
    let alertsDirty = false;
    if (Array.isArray(subRec.priceAlerts) && subRec.priceAlerts.length > 0) {
      for (const a of subRec.priceAlerts) {
        if (a.triggered) continue;
        const spot = a.asset === 'NAS100' ? nasPrice : xauPrice;
        if (!Number.isFinite(spot) || spot <= 0) continue;
        const crossed =
          (a.condition === 'above' && spot >= a.targetPrice) ||
          (a.condition === 'below' && spot <= a.targetPrice);
        if (crossed) {
          a.triggered = true;
          alertsDirty = true;
          const label = a.asset === 'NAS100' ? 'NAS100' : 'XAU/USD';
          toSend.push({
            title: `Amaran Harga ${label}`,
            body: `${label} ${a.condition === 'above' ? '≥' : '≤'} ${a.targetPrice.toFixed(2)} (Spot ${spot.toFixed(2)})`,
            url: './',
            tag: `aurix-price-${a.id}`,
          });
        }
      }
    }

    let gone = false;
    for (const payload of toSend) {
      try {
        const res = await sendWebPush(subRec.subscription, payload, pub, priv, subject);
        if (res.gone) {
          gone = true;
          break;
        }
      } catch (err) {
        console.error('Auto Web Push error:', err instanceof Error ? err.message : String(err));
      }
    }

    if (gone) {
      await env.ACCESS_KEYS.delete(entry.name);
    } else if (alertsDirty) {
      subRec.updatedAt = now;
      await env.ACCESS_KEYS.put(entry.name, JSON.stringify(subRec));
    }
  }
}

async function readStorageStats(env) {
  let xauClosedRows = 0;
  let xauAmbiguousRows = 0;
  let xauOpenRows = 0;
  let lastUpdatedMs = null;
  let xauPrice = null;
  if (env.SIGNALS) {
    const [countsRes, stateRes] = await env.SIGNALS.batch([
      env.SIGNALS.prepare('SELECT state, COUNT(*) AS n FROM signal_log GROUP BY state'),
      env.SIGNALS.prepare('SELECT payload FROM signal_state WHERE id=1'),
    ]).catch(() => [{ results: [] }, { results: [] }]);
    for (const r of countsRes?.results || []) {
      const n = Number(r.n || 0);
      if (r.state === 'closed') xauClosedRows = n;
      else if (r.state === 'ambiguous') xauAmbiguousRows = n;
      else if (r.state === 'open') xauOpenRows = n;
    }
    const st = stateRes?.results?.[0];
    if (st?.payload) {
      try {
        const parsed = JSON.parse(st.payload);
        lastUpdatedMs = Number(parsed?.updatedAtMs || 0) || null;
        xauPrice = Number(parsed?.snapshot?.lastPrice || 0) || null;
      } catch {
        // ignore malformed state
      }
    }
  }
  let nasHistoryRows = 0;
  if (env.SIGNALS) {
    const nasHistRaw = await d1KvGet(env.SIGNALS, 'asset:NAS100:history').catch(() => null);
    if (nasHistRaw) {
      try {
        nasHistoryRows = JSON.parse(nasHistRaw).length || 0;
      } catch {
        nasHistoryRows = 0;
      }
    }
  }
  return {
    xauClosedRows,
    xauAmbiguousRows,
    xauOpenRows,
    nasHistoryRows,
    lastUpdatedMs,
    xauPrice,
  };
}

export default {
  async scheduled(_controller, env) {
    const now = Date.now();
    // Auto-prune dead ambiguous rows once per hour so D1 never accumulates clutter
    if (env.SIGNALS && Math.floor(now / 60_000) % 60 === 0) {
      await env.SIGNALS.batch([
        env.SIGNALS.prepare("DELETE FROM signal_log WHERE state = 'ambiguous'"),
      ]).catch(() => {});
    }
    const cal = await economicCalendar(env, now).catch(() => ({ events: [] }));
    const newsEvents = Array.isArray(cal?.events) ? cal.events : [];
    const makeVetoCheck = (asset) => (snapshot, ai, ts) => {
      const res = evaluateAgentCouncil({ snapshot, ai, newsEvents, nowMs: ts, asset });
      return res.decision === 'VETO' ? { vetoed: true, reason: res.headlineBm } : { vetoed: false };
    };
    const control = await readEngineControl(env);
    await tick(env.SIGNALS, now, undefined, makeVetoCheck('XAUUSD'), undefined, control);
    let nasFeed = null;
    if (env.ACCESS_KEYS) {
      nasFeed = await tickNasdaq(env.ACCESS_KEYS, now, makeVetoCheck('NAS100'), control, env.SIGNALS).catch((err) => {
        console.error('NAS100 tick error:', err instanceof Error ? err.message : String(err));
        return null;
      });
    }
    let xauFeed = null;
    if (env.SIGNALS) {
      const row = await env.SIGNALS.prepare('SELECT payload FROM signal_state WHERE id=1')
        .first()
        .catch(() => null);
      if (row?.payload) {
        try {
          xauFeed = JSON.parse(row.payload);
        } catch {
          xauFeed = null;
        }
      }
    }
    await dispatchCronPushes(env, xauFeed, nasFeed, now, newsEvents, control).catch((err) => {
      console.error('Cron push dispatch error:', err instanceof Error ? err.message : String(err));
    });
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
      const nas100Ready = env.ACCESS_KEYS ? await isNasdaqReady(env.ACCESS_KEYS, now, env.SIGNALS) : false;
      const control = await readEngineControl(env);
      const xauMarket = getXauMarketStatus(now);
      return jsonResp(
        {
          ok: true,
          service: 'XAU Confluence Desk Access Key API',
          kvBound: Boolean(env.ACCESS_KEYS),
          adminConfigured: Boolean(env.ADMIN_KEY),
          signalsBound: Boolean(env.SIGNALS),
          signalsReady: Number.isFinite(lastUpdate) && now >= lastUpdate && now - lastUpdate <= 150000,
          nas100Ready,
          enginePaused: control.paused,
          xauMarketOpen: xauMarket.isOpen,
          pushConfigured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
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
          ? await readNasdaqFeed(env.ACCESS_KEYS, body.historyVersion, body.snapshotMs, now, env.SIGNALS)
          : env.SIGNALS && (await readFeed(env.SIGNALS, body.historyVersion, body.snapshotMs));
      if (!result) return jsonResp({ok:false, error:'Menunggu data pelayan.'}, 503, request, env);
      const news = await economicCalendar(env, now);
      const control = await readEngineControl(env);
      const xauMarket = getXauMarketStatus(now);
      const providerName = String(result.feed?.snapshot?.providerName || '');
      const marketOpen =
        asset === 'NAS100'
          ? !/closed|paused/i.test(providerName)
          : xauMarket.isOpen;
      const engineControl = {
        ...control,
        marketOpen,
        ...(asset === 'XAUUSD' && !xauMarket.isOpen ? { marketClosedReason: xauMarket.reasonBm } : {}),
      };
      const council =
        result.feed?.snapshot && result.feed?.ai
          ? evaluateAgentCouncil({
              snapshot: result.feed.snapshot,
              ai: result.feed.ai,
              newsEvents: news?.events ?? [],
              nowMs: now,
              asset,
            })
          : undefined;
      const m5Sniper =
        asset === 'XAUUSD' && result.feed?.snapshot
          ? computeXauM5Sniper(result.feed.snapshot, now)
          : undefined;
      const dolPro =
        asset === 'XAUUSD' && result.feed?.snapshot
          ? computeXauDolPro(result.feed.snapshot, now)
          : undefined;
      return jsonResp(
        {
          ok: true,
          asset,
          serverTime: now,
          ...result,
          news,
          engineControl,
          ...(council ? { council } : {}),
          ...(m5Sniper ? { m5Sniper } : {}),
          ...(dolPro ? { dolPro } : {}),
        },
        200,
        request,
        env
      );
    }

    // Auto Web Push 24/7 endpoints (no manual GitHub Secrets per user!)
    if (path === '/push/subscribe') {
      const auth = await authenticateCaller(body, request, env, now);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 403, request, env);
      const sub = sanitizeSubscription(body.subscription);
      if (!sub) return jsonResp({ ok: false, error: 'Langganan Push tidak sah.' }, 400, request, env);
      const id = await endpointId(sub.endpoint);
      const existingRaw = await env.ACCESS_KEYS.get(PUSH_SUB_PREFIX + id);
      const existing = existingRaw ? JSON.parse(existingRaw) : null;
      const priceAlerts = Array.isArray(body.priceAlerts)
        ? sanitizeAlerts(body.priceAlerts)
        : existing?.priceAlerts || [];
      const record = {
        id,
        subscription: sub,
        ownerRole: auth.ownerRole,
        ownerKey: auth.ownerKey,
        deviceId: auth.deviceId,
        priceAlerts,
        updatedAt: now,
      };
      await env.ACCESS_KEYS.put(PUSH_SUB_PREFIX + id, JSON.stringify(record));

      let testResult = null;
      if (body.test && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
        testResult = await sendWebPush(
          sub,
          {
            title: 'AURIX Push 24/7 Aktif!',
            body: 'Peranti anda kini menerima isyarat XAU/USD, NAS100 & Amaran Harga walaupun skrin dikunci.',
            url: './',
            tag: 'aurix-welcome-push',
          },
          String(env.VAPID_PUBLIC_KEY).trim(),
          String(env.VAPID_PRIVATE_KEY).trim(),
          String(env.VAPID_SUBJECT || 'mailto:alerts@aurix.app').trim()
        ).catch((err) => ({ ok: false, status: 0, error: err instanceof Error ? err.message : String(err) }));
      }
      return jsonResp({ ok: true, id, testResult, serverTime: now }, 200, request, env);
    }

    if (path === '/push/alerts') {
      const auth = await authenticateCaller(body, request, env, now);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 403, request, env);
      const sub = sanitizeSubscription(body.subscription);
      if (!sub) return jsonResp({ ok: false, error: 'Peranti belum didaftarkan untuk Push 24/7.' }, 400, request, env);
      const id = await endpointId(sub.endpoint);
      const existingRaw = await env.ACCESS_KEYS.get(PUSH_SUB_PREFIX + id);
      const existing = existingRaw ? JSON.parse(existingRaw) : null;
      const record = {
        id,
        subscription: sub,
        ownerRole: auth.ownerRole,
        ownerKey: auth.ownerKey,
        deviceId: auth.deviceId,
        priceAlerts: sanitizeAlerts(body.priceAlerts),
        updatedAt: now,
      };
      await env.ACCESS_KEYS.put(PUSH_SUB_PREFIX + id, JSON.stringify(record));
      return jsonResp({ ok: true, id, count: record.priceAlerts.length, updated: Boolean(existing) }, 200, request, env);
    }

    if (path === '/push/test') {
      const auth = await authenticateCaller(body, request, env, now);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 403, request, env);
      const sub = sanitizeSubscription(body.subscription);
      if (!sub) return jsonResp({ ok: false, error: 'Sila aktifkan Push 24/7 dahulu.' }, 400, request, env);
      const pub = String(env.VAPID_PUBLIC_KEY || '').trim();
      const priv = String(env.VAPID_PRIVATE_KEY || '').trim();
      if (!pub || !priv) {
        return jsonResp({ ok: false, error: 'VAPID keys belum ditetapkan di Cloudflare Worker.' }, 500, request, env);
      }
      const res = await sendWebPush(
        sub,
        {
          title: 'Ujian Push 24/7 · AURIX',
          body: 'Sambungan pelayan Cloudflare Push berjaya! Isyarat XAU/USD, NAS100 & Amaran Harga akan masuk terus ke peranti ini.',
          url: './',
          tag: 'aurix-test-push',
        },
        pub,
        priv,
        String(env.VAPID_SUBJECT || 'mailto:alerts@aurix.app').trim()
      );
      if (!res.ok) {
        return jsonResp({ ok: false, status: res.status, error: res.error || `Push HTTP ${res.status}` }, 502, request, env);
      }
      return jsonResp({ ok: true, status: res.status }, 200, request, env);
    }

    if (path === '/push/unsubscribe') {
      const auth = await authenticateCaller(body, request, env, now);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 403, request, env);
      const endpoint = String(body.endpoint || body.subscription?.endpoint || '').trim();
      if (!endpoint) return jsonResp({ ok: false, error: 'Endpoint diperlukan.' }, 400, request, env);
      const id = await endpointId(endpoint);
      await env.ACCESS_KEYS.delete(PUSH_SUB_PREFIX + id);
      return jsonResp({ ok: true, deleted: id }, 200, request, env);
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

    // 2b. Admin Engine ON/OFF control (manual override on top of automatic weekend close)
    if (path === '/admin/engine') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);
      const xauMarket = getXauMarketStatus(now);
      if (body.action === 'set') {
        const next = {
          paused: Boolean(body.paused),
          reason: String(body.reason || '').trim().slice(0, 140),
          updatedAtMs: now,
        };
        await env.ACCESS_KEYS.put(ENGINE_CONTROL_KEY, JSON.stringify(next));
        return jsonResp({ ok: true, control: next, xauMarket, serverTime: now }, 200, request, env);
      }
      const control = await readEngineControl(env);
      return jsonResp({ ok: true, control, xauMarket, serverTime: now }, 200, request, env);
    }

    // 2c. Admin Cloudflare Storage Reset & Instant Live Re-Sync (preserves customer Access Keys!)
    if (path === '/admin/reset') {
      const auth = checkAdmin(body, request, env);
      if (!auth.ok) return jsonResp({ ok: false, error: auth.error }, 401, request, env);
      if (!env.SIGNALS) {
        return jsonResp({ ok: false, error: 'D1 database SIGNALS belum disambungkan.' }, 500, request, env);
      }

      if (body.action === 'stats') {
        const stats = await readStorageStats(env);
        return jsonResp({ ok: true, stats, serverTime: now }, 200, request, env);
      }

      const mode = body.mode === 'full' ? 'full' : 'refresh';
      const before = await readStorageStats(env);

      if (mode === 'full') {
        // Full signal wipe + fresh re-fetch (customer Access Keys & Push devices remain untouched)
        await env.SIGNALS.batch([
          env.SIGNALS.prepare('DELETE FROM signal_log'),
          env.SIGNALS.prepare('UPDATE signal_state SET revision = revision + 1, payload = NULL WHERE id = 1'),
        ]);
        await resetNasdaqStorage(env.ACCESS_KEYS, env.SIGNALS, true);
        for (const k of [PUSH_LAST_XAU_KEY, PUSH_LAST_NAS_KEY, PUSH_LAST_XAU_M5_KEY]) {
          await d1KvDelete(env.SIGNALS, k).catch(() => {});
          if (env.ACCESS_KEYS) await env.ACCESS_KEYS.delete(k).catch(() => {});
        }
      } else {
        // Refresh mode: purge ambiguous clutter, cap closed history <= 300, reset stale snapshot/cooldown, keep closed history & active trade
        const stRow = await env.SIGNALS.prepare('SELECT revision, payload FROM signal_state WHERE id=1')
          .first()
          .catch(() => null);
        let prevFeed = null;
        if (stRow?.payload) {
          try {
            prevFeed = JSON.parse(stRow.payload);
          } catch {
            prevFeed = null;
          }
        }
        const hasActive = Boolean(prevFeed?.active?.id);
        const pruneStmts = [
          env.SIGNALS.prepare("DELETE FROM signal_log WHERE state = 'ambiguous'"),
          ...(hasActive ? [] : [env.SIGNALS.prepare("DELETE FROM signal_log WHERE state = 'open'")]),
          env.SIGNALS.prepare(
            `DELETE FROM signal_log WHERE state = 'closed' AND id NOT IN (
               SELECT id FROM signal_log WHERE state = 'closed' ORDER BY issued_ms DESC LIMIT 300
             )`
          ),
        ];
        await env.SIGNALS.batch(pruneStmts);

        const closedRow = await env.SIGNALS.prepare(
          "SELECT COUNT(*) AS n FROM signal_log WHERE state = 'closed'"
        ).first();
        const exactClosedCount = Number(closedRow?.n || 0);

        if (prevFeed) {
          const prevMinute = Math.max(0, now - (now % 60_000) - 60_000);
          const cleanedFeed = {
            ...prevFeed,
            updatedAtMs: prevMinute,
            evaluatedMs: hasActive ? prevFeed.evaluatedMs : 0,
            historyVersion: exactClosedCount,
            ambiguous: 0,
            consecutiveLosses: 0,
            cooldownUntilMs: 0,
          };
          await env.SIGNALS.batch([
            env.SIGNALS.prepare(
              'UPDATE signal_state SET revision = revision + 1, payload = ? WHERE id = 1'
            ).bind(JSON.stringify(cleanedFeed)),
          ]);
        } else {
          await env.SIGNALS.batch([
            env.SIGNALS.prepare(
              'UPDATE signal_state SET revision = revision + 1, payload = NULL WHERE id = 1'
            ),
          ]);
        }
        await resetNasdaqStorage(env.ACCESS_KEYS, env.SIGNALS, false);
      }

      // Immediately pull fresh live market candles & prices right now so there is 0 delay
      const cal = await economicCalendar(env, now).catch(() => ({ events: [] }));
      const newsEvents = Array.isArray(cal?.events) ? cal.events : [];
      const makeVetoCheck = (asset) => (snapshot, ai, ts) => {
        const res = evaluateAgentCouncil({ snapshot, ai, newsEvents, nowMs: ts, asset });
        return res.decision === 'VETO' ? { vetoed: true, reason: res.headlineBm } : { vetoed: false };
      };
      const control = await readEngineControl(env);

      let xauSyncErr = null;
      if (body.skipLiveTick !== true) {
        await tick(env.SIGNALS, now, undefined, makeVetoCheck('XAUUSD'), undefined, control).catch((err) => {
          xauSyncErr = err instanceof Error ? err.message : String(err);
        });
        if (env.ACCESS_KEYS) {
          await tickNasdaq(env.ACCESS_KEYS, now, makeVetoCheck('NAS100'), control, env.SIGNALS).catch(() => null);
        }
      }

      const after = await readStorageStats(env);
      const removedRows =
        before.xauAmbiguousRows -
        after.xauAmbiguousRows +
        Math.max(0, before.xauClosedRows - after.xauClosedRows);

      return jsonResp(
        {
          ok: true,
          mode,
          removedRows,
          before,
          after,
          xauSyncErr,
          serverTime: now,
        },
        200,
        request,
        env
      );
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
