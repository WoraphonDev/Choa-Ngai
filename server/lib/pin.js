/* The 4-digit PIN a traveller tells the shop at hand-over (bike bookings and trips).
   Only a hash is kept. A PIN has 10,000 values, so a plain SHA-256 of it can be reversed by trying them all;
   the hash is therefore an HMAC with a key that lives only on the server (PIN_HASH_KEY), stored as "h1:<hex>".
   Bookings made before this keep their old SHA-256 hash: pinMatches still accepts it, and a right PIN
   upgrades the row (upgradeHash). Wrong tries are capped per booking in the database (0031). */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const DEV_KEY = Buffer.alloc(32, 11);   // dev only: fixed, so PINs made before a restart still match

export function pinKey(env = process.env) {
  const raw = env.PIN_HASH_KEY;
  if (!raw) {
    if (env.NODE_ENV === 'production') throw new Error('PIN_HASH_KEY must be set (32 bytes, base64): openssl rand -base64 32');
    return DEV_KEY;
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('PIN_HASH_KEY must be 32 bytes in base64 (openssl rand -base64 32)');
  return key;
}

let cached;
const key = () => (cached ??= pinKey());

export const hashPin = (pin) => `h1:${createHmac('sha256', key()).update(String(pin)).digest('hex')}`;
export const legacyHash = (pin) => createHash('sha256').update(String(pin)).digest('hex');

const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b || ''); return x.length === y.length && timingSafeEqual(x, y); };

/** does this PIN match the stored hash (new "h1:" or a booking's old SHA-256)? */
export const pinMatches = (pin, stored) => (String(stored || '').startsWith('h1:') ? same(hashPin(pin), stored) : same(legacyHash(pin), stored));

/** the hash to write back after a right PIN, or null when the row already has the new kind */
export const upgradeHash = (pin, stored) => (String(stored || '').startsWith('h1:') ? null : hashPin(pin));

/* wrong tries: 5 in a row lock the PIN for 15 minutes from the last wrong one (booking.bookings / tour.bookings, 0031) */
export const PIN_MAX_TRIES = 5;
export const PIN_LOCK_MINUTES = 15;

/* how a try is written. A shop may write tour.bookings only to settle one (RLS, 0024), so there it goes through
   tour.pin_tried, which touches nothing but the PIN columns (0031). Either way the count goes up in one statement */
const WRITE = {
  'booking.bookings': (tx, id, ok, hash) => tx`
    update booking.bookings set
      pin_failed_count = case when ${ok} then 0 when pin_last_failed_at > now() - make_interval(mins => ${PIN_LOCK_MINUTES}) then pin_failed_count + 1 else 1 end,
      pin_last_failed_at = case when ${ok} then null else now() end,
      pin_hash = coalesce(${hash}, pin_hash)
    where id = ${id}
    returning pin_failed_count, pin_last_failed_at + make_interval(mins => ${PIN_LOCK_MINUTES}) as unlock_at`,
  'tour.bookings': (tx, id, ok, hash) => tx`select * from tour.pin_tried(${id}, ${ok}, ${hash}, ${PIN_LOCK_MINUTES})`,
};

/** a PIN typed at the shop, for one booking row of `table` ('booking.bookings' or 'tour.bookings') picked by `where`.
    Run it in a transaction of its own and commit, so a wrong try is counted even when the request then fails.
    → null (no such booking) · { ok: true, id } · { ok: false, triesLeft, locked?, retryAt? } */
export async function tryPin(tx, table, where, pin) {
  const [b] = await tx`select id, pin_hash, pin_failed_count,
                              (pin_last_failed_at > now() - make_interval(mins => ${PIN_LOCK_MINUTES})) as recent,
                              pin_last_failed_at + make_interval(mins => ${PIN_LOCK_MINUTES}) as unlock_at
                       from ${tx(table)} where ${where}`;
  if (!b) return null;
  if (b.recent && b.pinFailedCount >= PIN_MAX_TRIES) return { ok: false, locked: true, triesLeft: 0, retryAt: b.unlockAt };
  const write = WRITE[table];
  if (pinMatches(pin, b.pinHash)) {
    const up = upgradeHash(pin, b.pinHash);
    if (up || b.pinFailedCount) await write(tx, b.id, true, up);
    return { ok: true, id: b.id };
  }
  const [w] = await write(tx, b.id, false, null);
  const n = w.pinFailedCount;
  return { ok: false, triesLeft: Math.max(0, PIN_MAX_TRIES - n), ...(n >= PIN_MAX_TRIES ? { locked: true, retryAt: w.unlockAt } : {}) };
}

/** the answer for a PIN that did not pass: 429 pin_locked (with when it opens again) or 422 wrong_pin (with tries left) */
export function pinError(v, fail) {
  if (v.locked && v.triesLeft === 0 && v.retryAt) fail(429, 'pin_locked', { retryAt: v.retryAt });
  fail(422, 'wrong_pin', { triesLeft: v.triesLeft });
}
