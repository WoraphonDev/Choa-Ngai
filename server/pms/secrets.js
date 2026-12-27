/* The shop's PMS API key and webhook signing secret, kept encrypted in pms.connections (api_key_ref, webhook_secret_ref):
   AES-256-GCM with PMS_SECRET_KEY (32 bytes, base64, in .env and never in the database) → 'enc:v1:<base64 of iv|tag|ciphertext>'.
   A copy of the database alone does not give away any shop's key. Changing PMS_SECRET_KEY means shops connect again. */
import { createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'enc:v1:';

/** the master key from env (name: which one, server/pay/payout-secret.js has its own); a dev default only outside production, so local work needs no setup */
export function secretKey(env = process.env, name = 'PMS_SECRET_KEY', dev = 7) {
  const raw = env[name];
  if (!raw) {
    if (env.NODE_ENV === 'production') throw new Error(`${name} must be set (32 bytes, base64): openssl rand -base64 32`);
    return Buffer.alloc(32, dev);   // dev only: fixed, so a restart can still read what was saved
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes in base64 (openssl rand -base64 32)`);
  return key;
}

export function seal(text, key = secretKey()) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function open(sealed, key = secretKey()) {
  if (!String(sealed).startsWith(PREFIX)) throw new Error('not a sealed secret');
  const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64');
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

/** a new webhook signing secret for a shop */
export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('hex')}`;

/** HMAC-SHA256 (hex) of "<timestamp>.<raw body>": the X-ChouNgang-Signature header, with the time it was sent (unix
    seconds) in X-ChouNgang-Timestamp (docs/PMS-API.md). The time is signed too, so a request caught on the way cannot be
    sent again later: one older than 5 minutes is refused (QA L13); event ids catch a repeat within them */
export const WEBHOOK_TOLERANCE = 300;
export const sign = (secret, body, timestamp) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
export function verify(secret, body, header, timestamp, now = Date.now()) {
  const ts = Number(timestamp);
  if (!/^\d{9,11}$/.test(String(timestamp || '')) || Math.abs(now / 1000 - ts) > WEBHOOK_TOLERANCE) return false;
  const want = Buffer.from(sign(secret, body, ts), 'hex');
  const got = Buffer.from(String(header || '').replace(/^sha256=/, ''), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}
