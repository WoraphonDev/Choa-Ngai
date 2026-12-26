/* A booking sent twice is made once (0089; bug ลค-08): the page sends a random key with each press of the button
   (Idempotency-Key), and sends the same one again when the answer never came. The key belongs to the account: with someone
   else's key you make a booking of your own and learn nothing. A request that was refused keeps no key. */
import { createHash } from 'node:crypto';
import { fail } from './errors.js';
import { parse, uuid } from './http.js';

/** the key a request came with, or null (an older page sends none) */
export const keyOf = (c) => { const k = c.req.header('idempotency-key'); return k ? parse(uuid, k).toLowerCase() : null; };
const hashOf = (input) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** what this key made before: { bookingId, tourBookingId }, or null for a new one. The same account's requests with a key
    take turns, so the second waits for the first to be saved */
export async function madeBefore(tx, uid, key, input) {
  if (!key) return null;
  await tx`select pg_advisory_xact_lock(hashtextextended('request:' || ${uid}, 0))`;
  const [row] = await tx`select body_hash, booking_id, tour_booking_id from booking.request_keys where customer_id = ${uid} and request_key = ${key}`;
  if (row && row.bodyHash !== hashOf(input)) fail(409, 'request_key_used');
  return row ?? null;
}
/** what the request with this key made, for the page that never got its answer: { bookingId, tourBookingId }, or null when it made nothing.
    Only the account that sent it is told. It waits for one still being saved, so "nothing" is not said too early */
export async function madeWith(tx, uid, key) {
  await tx`select pg_advisory_xact_lock(hashtextextended('request:' || ${uid}, 0))`;
  const [row] = await tx`select booking_id, tour_booking_id from booking.request_keys where customer_id = ${uid} and request_key = ${key}`;
  return row ?? null;
}
export const keepKey = (tx, uid, key, input, { bookingId = null, tourBookingId = null }) => key && tx`
  insert into booking.request_keys (customer_id, request_key, body_hash, booking_id, tour_booking_id) values (${uid}, ${key}, ${hashOf(input)}, ${bookingId}, ${tourBookingId})`;

export const KEEP_DAYS = 30;
/** keys past any retry (server/reminders.js, on the worker) */
export const clearOldKeys = (tx, days = KEEP_DAYS) => tx`delete from booking.request_keys where created_at < now() - make_interval(days => ${days})`;
