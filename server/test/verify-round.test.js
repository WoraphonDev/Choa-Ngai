/* The re-check of the back end on 2026-12-22 (after PR #19–#23): each thing it found, tried the way it was found.
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { addDays } from '../lib/pricing.js';

const SECRET = 'verify-round-secret-'.padEnd(40, 'x');
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const guest = { firstName: 'Verify', lastName: 'Round', email: 'verify@example.com', phone: '+66800000088', countryCode: 'DE', licenceType: 'idp' };
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

describe('back-end re-check 2026-12-22', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin;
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

  /* a sign-in made that long ago (the token's part before the dot is the session's own) */
  const age = (token, interval) => worker`update auth.session set "createdAt" = now() - ${interval}::interval where token = ${token.split('.')[0]}`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: quiet });
    app = appWith();
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: quiet });
  });
  after(async () => { await auth?.close?.(); await sql?.end(); await worker?.end(); await adminDb?.end(); });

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

  describe('2 · the size limit goes by the route, not by the label the sender chose', () => {
    const send = (on, path, body, type) => on.request(path, { method: 'POST', headers: { 'content-type': type }, body });
    const big = JSON.stringify({ ref: '1234.567.890', pin: '1234', pad: 'x'.repeat(1024 * 1024) });

    it('1 MB of JSON is refused, also when it is labelled as a form', async () => {
      for (const type of ['application/json', 'multipart/form-data; boundary=zz', 'Multipart/Form-Data; boundary=zz', 'text/plain'])
        assert.equal((await send(app, '/api/bookings/find', big, type)).status, 413, type);
      assert.equal((await send(app, '/api/auth/email-otp/send-verification-otp', big, 'multipart/form-data; boundary=zz')).status, 413);
      /* the handlers that read JSON themselves, not through body() (lib/http.js) */
      assert.equal((await send(app, '/api/me/notifications/read', big, 'multipart/form-data; boundary=zz')).status, 413);
      /* a normal request still arrives: no such booking */
      assert.equal((await call('/bookings/find', { method: 'POST', body: { ref: '1234.567.890', pin: '1234' } })).status, 404);
    });

    it('every route that takes a file still takes a 2 MB one', async () => {
      const { Hono } = await import('hono');
      const { UPLOADS, sizeLimit } = await import('../lib/guard.js');
      const paths = ['/api/me/shop-applications/x/documents', '/api/partner/photos', '/api/partner/business/book', '/api/partner/bookings/1.2.3/photos', '/api/partner/tours/x/photos',
        '/api/admin/sponsors/x/pictures/logo', '/api/admin/sponsors/x/pictures/image'];
      const probe = new Hono(); probe.use('*', sizeLimit()); probe.post('*', async (c) => c.json({ size: (await c.req.parseBody()).file.size }));
      const form = () => { const f = new FormData(); f.append('file', new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'image/jpeg' }), 'a.jpg'); return f; };
      for (const p of paths) {
        const r = await probe.request(p, { method: 'POST', body: form() });
        assert.deepEqual([r.status, (await r.json()).size], [200, 2 * 1024 * 1024], p);
      }
      assert.equal((await probe.request('/api/partner/photos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: big })).status, 413);   // JSON to an upload route: the JSON limit
      assert.ok(UPLOADS.every((u) => paths.some((p) => u.test(p))));
    });

    it('a route that reads a form is in the list', async () => {
      const { readFileSync, readdirSync } = await import('node:fs');
      const { UPLOADS } = await import('../lib/guard.js');
      const mounted = { 'routes/applications.js': '/api', 'routes/partner.js': '/api/partner', 'routes/partner-business.js': '/api/partner', 'routes/partner-bikes.js': '/api/partner', 'routes/tours.js': '/api', 'admin/content.js': '/api/admin' };
      const dir = new URL('../', import.meta.url);
      let found = 0;
      for (const f of ['routes', 'admin'].flatMap((d) => readdirSync(new URL(d, dir)).filter((x) => x.endsWith('.js')).map((x) => `${d}/${x}`))) {
        const src = readFileSync(new URL(f, dir), 'utf8');
        for (const m of src.matchAll(/parseBody\(/g)) {
          const route = [...src.slice(0, m.index).matchAll(/\br\.(?:post|put|patch)\('([^']+)'/g)].pop()[1];
          assert.ok(mounted[f], `${f} reads a form: say where it is mounted`);
          const path = mounted[f] + route.replace(/:kind\{logo\|image\}/, 'logo').replace(/:\w+/g, 'x');
          assert.ok(UPLOADS.some((u) => u.test(path)), `${path} (${f}) is not in UPLOADS (lib/guard.js)`);
          found += 1;
        }
      }
      assert.equal(found, 6);
    });
  });

  describe('3 · a cancel fee let go needs a recent sign-in, whichever way it goes', () => {
    /* a booking of a new customer whose pick-up is in a few hours: past free cancellation, so there is a fee */
    const late = async () => {
      const email = `late-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Late T.', 'Late')`;
      const from = addDays(todayTh(), 200 + Math.floor(Math.random() * 100));
      const r = await call('/bookings', { token: await login(email), method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest: { ...guest, email }, from, to: addDays(from, 2), pick: '10:00', drop: '10:00' } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const { refNo } = r.json.booking;
      await worker`update booking.bookings set pick_at = now() + interval '5 hours', return_at = now() + interval '53 hours' where ref_no = ${refNo}`;
      return refNo;
    };
    const cancel = (token, refNo, body) => callOn(admin, `/admin/bookings/${refNo}/cancel`, { token, method: 'POST', body: { notifyGuest: false, notifyShop: false, ...body } });
    const historyOf = async (refNo) => (await worker`select a.risk, a.reason from sys.audit_log a join booking.bookings b on b.id::text = a.entity_id where b.ref_no = ${refNo} and a.action = 'booking.cancel'`)[0];

    for (const [way, body] of [
      ['the shop asked', { who: 'shop', reason: 'no_bike', fee: 'terms' }],
      ['waived', { who: 'guest', reason: 'flight', fee: 'waive', waiveReason: 'ทดสอบยกเว้นค่ายกเลิก' }],
    ]) it(`${way}: refused on a sign-in from 2 hours ago, done and marked risky on a new one`, async () => {
      const refNo = await late(), old = await login('support@example.com');
      await age(old, '2 hours');
      const no = await cancel(old, refNo, body);
      assert.deepEqual([no.status, no.json?.error], [403, 'reauth_required']);
      assert.equal((await worker`select status from booking.bookings where ref_no = ${refNo}`)[0].status, 'confirmed');   // nothing changed
      const yes = await cancel(await login('support@example.com'), refNo, body);
      assert.deepEqual([yes.status, yes.json?.cancelFee], [200, 0], JSON.stringify(yes.json));
      const log = await historyOf(refNo);
      assert.equal(log.risk, 'risky');
      assert.match(log.reason, way === 'waived' ? /ยกเว้นค่ายกเลิก: ทดสอบ/ : /ไม่คิดค่ายกเลิก ฿\d/);   // the money let go is in the history
    });

    it('nothing let go, nothing asked: the fee is charged, or there is none', async () => {
      const old = await login('support@example.com');
      await age(old, '2 hours');
      const charged = await late(), r = await cancel(old, charged, { who: 'guest', reason: 'flight', fee: 'terms' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.ok(r.json.cancelFee > 0);
      assert.equal((await historyOf(charged)).risk, 'normal');
      const free = await late();
      await worker`update booking.bookings set pick_at = now() + interval '30 days', return_at = now() + interval '32 days' where ref_no = ${free}`;
      const f = await cancel(old, free, { who: 'shop', reason: 'no_bike', fee: 'terms' });
      assert.deepEqual([f.status, f.json?.cancelFee], [200, 0], JSON.stringify(f.json));
      assert.equal((await historyOf(free)).risk, 'normal');
    });
  });
});
