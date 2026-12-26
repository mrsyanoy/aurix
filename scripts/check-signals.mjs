// XAU Confluence Desk — 24/7 Background Signal Monitor (GitHub Actions Cron)
// A notification relay only. The Worker owns the M15 decision.

const FORCE_TEST = process.env.FORCE_TEST === 'true' || process.env.FORCE_TEST === '1';

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:alerts@xauconfluencedesk.local').trim();
const WEB_PUSH_SUBSCRIPTION = (process.env.WEB_PUSH_SUBSCRIPTION || '').trim();

async function sendNotifications(title, body, tag) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !WEB_PUSH_SUBSCRIPTION) {
    console.log('Web Push secrets not configured yet. Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, WEB_PUSH_SUBSCRIPTION.');
    return;
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  let subs = [];
  try {
    const parsed = JSON.parse(WEB_PUSH_SUBSCRIPTION);
    subs = Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    console.error('Invalid WEB_PUSH_SUBSCRIPTION JSON:', err.message);
    return;
  }
  const payload = JSON.stringify({
    title,
    body,
    url: './',
    tag,
  });
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, payload);
      console.log('Native Web Push sent successfully to device endpoint.');
    } catch (err) {
      console.error('Web Push delivery error:', err.statusCode || '', err.message);
    }
  }
}


const base = 'https://flat-art-7e0c.mohamadsyafiqrozi1103.workers.dev';
const key = process.env.AURIX_MONITOR_KEY?.trim();
async function poll(path) {
  const response = await fetch(base + path, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({key, deviceId:'aurix-monitor'}),
  });
  if (!response.ok) throw new Error('Monitor HTTP ' + response.status);
  return response.json();
}

if (!WEB_PUSH_SUBSCRIPTION || !VAPID_PRIVATE_KEY || !VAPID_PUBLIC_KEY) {
  console.log('Push is not configured. Skipping delivery.');
} else if (FORCE_TEST) {
  await sendNotifications('AURIX · TEST', 'Ujian notifikasi sahaja.', 'aurix-test');
} else if (key) {
  if (!(await poll('/verify')).ok) throw new Error('Monitor access unavailable');
  const {feed, serverTime} = await poll('/signals');
  const signal = feed?.active;
  if (signal && serverTime >= feed.updatedAtMs && serverTime - feed.updatedAtMs < 150000 &&
    serverTime >= signal.timestampMs && serverTime - signal.timestampMs < 900000) {
    await sendNotifications('AURIX · ' + signal.direction + ' @ ' + signal.entryPrice.toFixed(2),
      'SL ' + signal.levels.slPrice.toFixed(2) + ' · TP1 ' + signal.levels.tp1Price.toFixed(2), signal.id);
  }
} else {
  console.log('AURIX_MONITOR_KEY is not configured. Skipping delivery.');
}
