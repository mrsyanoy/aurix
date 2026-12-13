import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  b64UrlDecode,
  b64UrlEncode,
  createVapidAuthHeader,
  encryptWebPushPayload,
} from '../worker/push.ts';

test('VAPID JWT header signs and verifies with P-256 public key', async () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  let priv = ecdh.getPrivateKey();
  if (priv.length < 32) priv = Buffer.concat([Buffer.alloc(32 - priv.length), priv]);
  const pubB64 = b64UrlEncode(new Uint8Array(ecdh.getPublicKey()));
  const privB64 = b64UrlEncode(new Uint8Array(priv));

  const auth = await createVapidAuthHeader(
    'https://fcm.googleapis.com/fcm/send/test-token',
    pubB64,
    privB64,
    'mailto:alerts@aurix.app'
  );
  assert.ok(auth.startsWith('vapid t='));
  assert.ok(auth.includes(`, k=${pubB64}`));

  const jwt = auth.slice('vapid t='.length, auth.indexOf(', k='));
  const [h, p, s] = jwt.split('.');
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  assert.equal(payload.aud, 'https://fcm.googleapis.com');
  assert.equal(payload.sub, 'mailto:alerts@aurix.app');
  assert.equal(b64UrlDecode(s).length, 64);

  const pubBytes = b64UrlDecode(pubB64);
  const verifyKey = await globalThis.crypto.subtle.importKey(
    'raw',
    pubBytes,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const valid = await globalThis.crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    b64UrlDecode(s),
    new TextEncoder().encode(`${h}.${p}`)
  );
  assert.equal(valid, true);
});

test('RFC 8291 aes128gcm payload encrypts with valid header and ciphertext', async () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const sub = {
    endpoint: 'https://web.push.apple.com/test',
    keys: {
      p256dh: b64UrlEncode(new Uint8Array(ua.getPublicKey())),
      auth: b64UrlEncode(new Uint8Array(authSecret)),
    },
  };
  const payload = JSON.stringify({ title: 'AURIX TEST', body: 'GOLD BUY NOW' });
  const encrypted = await encryptWebPushPayload(sub, payload);
  // Header is 16 (salt) + 4 (rs) + 1 (idlen=65) + 65 (as_pub) = 86 bytes
  assert.ok(encrypted.length > 86 + payload.length + 16);
  assert.equal(encrypted[20], 65);
  assert.equal(encrypted[21], 0x04);
});
