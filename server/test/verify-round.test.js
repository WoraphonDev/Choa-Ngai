/* The re-check of the back end on 2026-12-22 (after PR #19–#23): each thing it found, tried the way it was found.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { addDays } from '../lib/pricing.js';

const SECRET = 'verify-round-secret-'.padEnd(40, 'x');
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const guest = { firstName: 'Verify', lastName: 'Round', email: 'verify@example.com', phone: '+66800000088', countryCode: 'DE', licenceType: 'idp' };
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;

describe('back-end re-check 2026-12-22', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, auth, app;
  const quiet = { info: () => {}, error: () => {} };
  /* an API with other settings than the suite's (scripts/db/test-api.sh raises some limits) */
  const appWith = (change = {}) => {
    const env = { ...process.env, ...change };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    return createApp({ sql, worker, auth, devLogin: true, env, log: quiet });
  };
  const callOn = async (on, path, { token, headers = {}, ...init } = {}) => {
    const res = await on.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const call = (path, init) => callOn(app, path, init);
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: quiet });
    app = appWith();
  });
  after(async () => { await auth?.close?.(); await sql?.end(); await worker?.end(); });

  describe('1 · the limit on open pay-at-shop bookings', () => {
    it('does not count a booking whose return day has passed, though the shop never marked it', async () => {
      const strict = appWith({ BOOKING_MAX_OPEN: undefined, BOOKING_MAX_OPEN_BIKES: undefined });   // the real limits (0072): 3 bookings
      const who = 'reviewer8@example.com', token = await login(who), made = [];
      const book = async (n) => {
        const from = addDays(todayTh(), 120 + n * 4);
        const r = await callOn(strict, '/bookings', { token, method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'click125', plan: 'flex', qty: 1 }], guest: { ...guest, email: who }, from, to: addDays(from, 2), pick: '10:00', drop: '10:00' } });
        if (r.status === 201) made.push(r.json.booking.refNo);
        return r;
      };
      const move = (refs, by) => worker`update booking.bookings set pick_at = pick_at + ${by}::interval, return_at = return_at + ${by}::interval where ref_no = any(${refs}::text[])`;
      for (let i = 0; i < 3; i += 1) assert.equal((await book(i)).status, 201, `booking ${i + 1}`);
      const fourth = await book(3);
      assert.deepEqual([fourth.status, fourth.json?.error], [409, 'too_many_open_bookings']);   // three still ahead: refused, as before
      const old = [...made];
      await move(old, '-160 days');   // all three were last month; the shop pressed neither "picked up" nor "no-show"
      try {
        const later = await book(3);
        assert.equal(later.status, 201, JSON.stringify(later.json));
        /* and the limit still holds for the ones ahead: two more fit, the next does not */
        assert.equal((await book(4)).status, 201);
        assert.equal((await book(5)).status, 201);
        const over = await book(6);
        assert.deepEqual([over.status, over.json?.error, over.json?.open], [409, 'too_many_open_bookings', 3]);
      } finally {
        await move(old, '160 days');
        for (const r of made) await call(`/bookings/${r}/cancel`, { token, method: 'POST', body: { reason: 'test' } });
      }
    });
  });
});
