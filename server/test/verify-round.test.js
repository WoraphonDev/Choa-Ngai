/* The re-check of the back end on 2026-12-22 (after PR #19–#23): each thing it found, tried the way it was found.
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { addDays } from '../lib/pricing.js';
import { paying } from './pay.js';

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
  const call = paying((path, init) => callOn(app, path, init));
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
      const paths = ['/api/me/shop-applications/x/documents', '/api/partner/photos', '/api/partner/business/payout', '/api/partner/business/vat', '/api/partner/tax-invoices/x/issue', '/api/partner/bookings/1.2.3/photos', '/api/partner/tours/x/photos', '/api/me/threads/images', '/api/partner/threads/x/images',
        '/api/admin/sponsors/x/pictures/logo', '/api/admin/sponsors/x/pictures/image', '/api/admin/catalog/cities/x/photo', '/api/admin/catalog/bike-models/x/photos', '/api/admin/money/transfers/done'];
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
      const mounted = { 'routes/applications.js': '/api', 'routes/partner.js': '/api/partner', 'routes/partner-business.js': '/api/partner', 'routes/partner-bikes.js': '/api/partner', 'routes/partner-walk-ins.js': '/api/partner', 'routes/tax-invoices.js': '/api/partner', 'routes/tours.js': '/api', 'routes/chat.js': (at) => (at.startsWith('/me/') ? '/api' : '/api/partner'), 'admin/content.js': '/api/admin', 'admin/master.js': '/api/admin', 'admin/transfers.js': '/api/admin' };
      const dir = new URL('../', import.meta.url);
      let found = 0;
      for (const f of ['routes', 'admin'].flatMap((d) => readdirSync(new URL(d, dir)).filter((x) => x.endsWith('.js')).map((x) => `${d}/${x}`))) {
        const src = readFileSync(new URL(f, dir), 'utf8');
        /* a hand-over's photos are read in lib/handover-photos.js, for each base a route gives it */
        const routes = [...[...src.matchAll(/parseBody\(/g)].map((m) => [...src.slice(0, m.index).matchAll(/\br\.(?:post|put|patch)\('([^']+)'/g)].pop()[1]), ...[...src.matchAll(/\bphotoRoutes\(r, \{[^}]*?base: '([^']+)'/g)].map((m) => `${m[1]}/photos`)];
        for (const route of routes) {
          assert.ok(mounted[f], `${f} reads a form: say where it is mounted`);
          const path = (typeof mounted[f] === 'function' ? mounted[f](route) : mounted[f]) + route.replace(/:kind\{logo\|image\}/, 'logo').replace(/:\w+/g, 'x');
          assert.ok(UPLOADS.some((u) => u.test(path)), `${path} (${f}) is not in UPLOADS (lib/guard.js)`);
          found += 1;
        }
      }
      assert.equal(found, 14);
    });
  });

  describe('3 · a cancel fee let go needs a recent sign-in, whichever way it goes', () => {
    /* a booking of a new customer whose pick-up is in a few hours: past free cancellation, on the terms of a
       booking from before 0093 (spec 3.3: none is made with a fee of the shop's any more), so there is a fee */
    const late = async () => {
      const email = `late-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Late T.', 'Late')`;
      const from = addDays(todayTh(), 200 + Math.floor(Math.random() * 100));
      const r = await call('/bookings', { token: await login(email), method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest: { ...guest, email }, from, to: addDays(from, 2), pick: '10:00', drop: '10:00' } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const { refNo } = r.json.booking;
      await worker`update booking.bookings set pick_at = now() + interval '5 hours', return_at = now() + interval '53 hours', free_cancel_until = now() - interval '19 hours' where ref_no = ${refNo}`;
      await worker`update booking.booking_items set late_cancel_fee_days = 1 where booking_id = (select id from booking.bookings where ref_no = ${refNo})`;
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
      await worker`update booking.bookings set pick_at = now() + interval '30 days', return_at = now() + interval '32 days', free_cancel_until = now() + interval '29 days' where ref_no = ${free}`;
      const f = await cancel(old, free, { who: 'shop', reason: 'no_bike', fee: 'terms' });
      assert.deepEqual([f.status, f.json?.cancelFee], [200, 0], JSON.stringify(f.json));
      assert.equal((await historyOf(free)).risk, 'normal');
    });
  });

  describe('4 · paid ad clicks', () => {
    const shop = 'nimman-wheels';
    let shopId, was, started;
    before(async () => {
      if (!worker) return;
      [{ id: shopId }] = await worker`select id from shop.shops where slug = ${shop}`;
      [was] = await worker`select ads_enabled, bid_per_click, daily_budget from ads.shop_promotions where shop_id = ${shopId}`;
      [{ now: started }] = await worker`select now()`;
      await worker`insert into ads.shop_promotions (shop_id, ads_enabled, bid_per_click) values (${shopId}, true, 500)
                   on conflict (shop_id) do update set ads_enabled = true, bid_per_click = 500, daily_budget = null`;
    });
    after(async () => {
      if (!shopId) return;
      await adminDb`update sys.settings set value = default_value where key = 'ads.max_paid_clicks_hour'`;
      if (was) await worker`update ads.shop_promotions set ads_enabled = ${was.adsEnabled}, bid_per_click = ${was.bidPerClick}, daily_budget = ${was.dailyBudget} where shop_id = ${shopId}`;
      else await worker`update ads.shop_promotions set ads_enabled = false where shop_id = ${shopId}`;
    });
    /* a click from this address, as Caddy passes it on (TRUST_PROXY=1), with a token given 5 seconds ago and a new tab id */
    const click = async (ip) => {
      const { adToken } = await import('../lib/ad-token.js');
      const saved = process.env.TRUST_PROXY; process.env.TRUST_PROXY = '1';
      try {
        const r = await call('/ads/events', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: { shop, kind: 'click', placement: 'search_inline', session: `tab-${Math.random().toString(36).slice(2)}`.padEnd(20, 'x'), token: adToken(process.env.BETTER_AUTH_SECRET, shop, Date.now() - 5000) } });
        assert.equal(r.json?.ok, true, `${ip} ${JSON.stringify(r)}`);
      } finally { if (saved === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = saved; }
      return (await worker`select id, cost, session_hash from ads.ad_events where shop_id = ${shopId} and kind = 'click' and created_at >= ${started} order by id desc limit 1`)[0];
    };

    it('one network, one visitor: the address of an IPv6 click is its /64', async () => {
      const { networkOf } = await import('../lib/client-ip.js');
      assert.equal(networkOf('2001:db8:0:1::5'), '2001:db8:0:1::/64');
      assert.equal(networkOf('2001:0DB8:0000:0001:ffff:1:2:3'), '2001:db8:0:1::/64');
      assert.equal(networkOf('2001:db8:0:2::5'), '2001:db8:0:2::/64');
      assert.equal(networkOf('::1'), '0:0:0:0::/64');
      assert.equal(networkOf('fe80::1%en0'), 'fe80:0:0:0::/64');
      assert.equal(networkOf('::ffff:203.0.113.5'), '203.0.113.5');
      assert.equal(networkOf('203.0.113.5'), '203.0.113.5');
      assert.equal(networkOf('local'), 'local');
      const costs = [];
      for (const ip of ['2001:db8:aa:1::1', '2001:db8:aa:1::2', '2001:db8:aa:1:ffff:ffff:ffff:ffff', '2001:db8:aa:2::1', '198.51.100.21', '::ffff:198.51.100.21']) costs.push(Number((await click(ip)).cost));
      assert.deepEqual(costs, [500, 0, 0, 500, 500, 0]);   // the first of each network is paid for, once a day
    });

    it('what is stored cannot be turned back into the address by trying them all', async () => {
      const { createHash } = await import('node:crypto');
      const ip = '198.51.100.77', row = await click(ip);
      assert.match(row.sessionHash, /^[0-9a-f]{64}$/);
      for (const text of [`adclick:${ip}`, `click:${ip}`, ip]) assert.notEqual(row.sessionHash, createHash('sha256').update(text).digest('hex'));
      const { visitorHash } = await import('../lib/ad-token.js');
      assert.notEqual(visitorHash('another-secret', 'click', ip), row.sessionHash);   // it hangs on this server's secret
      assert.equal(visitorHash(process.env.BETTER_AUTH_SECRET, 'click', ip), row.sessionHash);
    });

    it('a shop pays for no more than ads.max_paid_clicks_hour clicks in an hour, from every address together', async () => {
      const paid = async () => (await worker`select count(*)::int as n from ads.ad_events where shop_id = ${shopId} and kind = 'click' and cost > 0 and created_at > now() - interval '1 hour'`)[0].n;
      const { SETTINGS } = await import('../../src/config.js');
      const [row] = await adminDb`select value, default_value, min_value from sys.settings where key = 'ads.max_paid_clicks_hour'`;
      assert.deepEqual([Number(row.value), Number(row.defaultValue), Number(row.minValue)], [SETTINGS['ads.max_paid_clicks_hour'], 60, 1]);
      const base = await paid();
      await adminDb`update sys.settings set value = ${adminDb.json(base + 2)} where key = 'ads.max_paid_clicks_hour'`;
      const costs = [];
      for (let i = 0; i < 4; i += 1) costs.push(Number((await click(`192.0.2.${10 + i}`)).cost));
      assert.deepEqual(costs, [500, 500, 0, 0]);   // the ones past the cap are kept, and cost the shop nothing
      assert.equal(await paid(), base + 2);
      await worker`update ads.ad_events set created_at = created_at - interval '61 minutes' where shop_id = ${shopId} and created_at >= ${started}`;
      started = new Date(new Date(started).getTime() - 62 * 60_000);
      assert.equal(Number((await click('192.0.2.50')).cost), 500);   // an hour later it charges again
    });
  });

  describe('5 · the API does not start in production without TRUST_PROXY', () => {
    it('a missing or wrong number stops it, with how to set it', async () => {
      const { proxyHops } = await import('../lib/client-ip.js');
      for (const v of [undefined, '', '0', '6', 'yes', '2.5', '-1']) assert.throws(() => proxyHops({ NODE_ENV: 'production', TRUST_PROXY: v }), /TRUST_PROXY must be set .*deploy\/\.env: TRUST_PROXY=2/, String(v));
      assert.equal(proxyHops({ NODE_ENV: 'production', TRUST_PROXY: ' 2 ' }), 2);
      assert.equal(proxyHops({}), 0);   // a developer's machine: no proxy, nothing to set
    });

    it('server/index.js itself stops there, before it opens anything', async () => {
      const { spawnSync } = await import('node:child_process');
      const { fileURLToPath } = await import('node:url');
      const start = (TRUST_PROXY) => spawnSync(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { encoding: 'utf8', timeout: 20000,
        env: { PATH: process.env.PATH, NODE_ENV: 'production', STORAGE: 's3', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', ...(TRUST_PROXY ? { TRUST_PROXY } : {}) } });   // STORAGE=s3 with nothing else set: the next check, so the second start ends too
      const no = start();
      assert.equal(no.status, 1);
      assert.match(no.stderr, /TRUST_PROXY must be set in production/);
      const yes = start('2');
      assert.doesNotMatch(yes.stderr, /TRUST_PROXY/);
      assert.match(yes.stderr, /S3_ENDPOINT/);
    });

    it('nor does the back office, which writes the address into the team\'s history', async () => {
      const { spawnSync } = await import('node:child_process');
      const { fileURLToPath } = await import('node:url');
      const start = (TRUST_PROXY) => spawnSync(process.execPath, [fileURLToPath(new URL('../admin/index.js', import.meta.url))], { encoding: 'utf8', timeout: 20000,
        env: { PATH: process.env.PATH, NODE_ENV: 'production', ADMIN_URL: 'https://admin.example.com', ...(TRUST_PROXY ? { TRUST_PROXY } : {}) } });   // no BETTER_AUTH_SECRET: the next check, so the second start ends too
      const no = start();
      assert.equal(no.status, 1);
      assert.match(no.stderr, /TRUST_PROXY must be set in production/);
      const yes = start('2');
      assert.doesNotMatch(yes.stderr, /TRUST_PROXY/);
      assert.match(yes.stderr, /BETTER_AUTH_SECRET/);
    });

    it('both containers are given the number', async () => {
      const { readFileSync } = await import('node:fs');
      const compose = readFileSync(new URL('../../deploy/docker-compose.yml', import.meta.url), 'utf8');
      for (const name of ['api', 'admin']) {
        const at = compose.indexOf(`\n  ${name}:\n`), block = compose.slice(at, compose.indexOf('\n\n', at));
        assert.match(block, /\n      TRUST_PROXY: \$\{TRUST_PROXY:-\}/, name);
      }
    });

    it('what a team member does is kept with their own address, not the proxy\'s nor one they made up', async () => {
      const token = await login('admin@example.com');
      const [s] = await worker`select key, value, row_version from sys.settings where key = 'review.days'`;
      const change = async (hops, forwarded, value, rowVersion) => {
        const saved = process.env.TRUST_PROXY;
        if (hops) process.env.TRUST_PROXY = hops; else delete process.env.TRUST_PROXY;
        try {
          const r = await callOn(admin, '/admin/settings/review.days', { token, method: 'PUT', headers: { 'x-forwarded-for': forwarded }, body: { value, rowVersion, reason: 'ทดสอบที่อยู่ของทีมงาน' } });
          assert.equal(r.status, 200, JSON.stringify(r.json));
          const [log] = await worker`select host(ip) as ip from sys.audit_log where action = 'setting.change' and entity_id = 'review.days' order by id desc limit 1`;
          return { ip: log.ip, rowVersion: r.json.setting.rowVersion };
        } finally { if (saved === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = saved; }
      };
      const forwarded = '6.6.6.6, 203.0.113.44, 172.18.0.4';   // made up by the visitor, added by Cloudflare, added by the tunnel
      const one = await change('2', forwarded, s.value + 1, s.rowVersion);
      assert.equal(one.ip, '203.0.113.44');
      const two = await change(null, forwarded, s.value, one.rowVersion);
      assert.notEqual(two.ip, '203.0.113.44');   // without the number it is not known: why the back office must have it
    });
  });

  describe('6 · money that arrives after the pick-up time', () => {
    const WEBHOOK = 'whsec_test_verify_round';
    let paying, session, bookingId, refNo, amount;
    const stripeFetch = async (url) => {
      const reply = (body) => ({ ok: true, json: async () => ({ livemode: false, ...body }) });
      if (url.endsWith('/checkout/sessions')) { session = `cs_test_${Date.now()}${Math.floor(Math.random() * 1e6)}`; return reply({ id: session, url: `https://checkout.stripe.com/c/pay/${session}` }); }
      return reply({ id: session, status: 'expired' });
    };
    /* Stripe's "paid" event for the booking, signed as Stripe signs it */
    const paid = async () => {
      const { createHmac } = await import('node:crypto');
      const raw = JSON.stringify({ livemode: false, type: 'checkout.session.completed', data: { object: { object: 'checkout.session', id: session, mode: 'payment', status: 'complete', payment_status: 'paid',
        currency: 'thb', amount_total: amount, payment_intent: `pi_${session.slice(8)}`, metadata: { easy_rent_booking_checkout: bookingId } } } });
      const t = Math.floor(Date.now() / 1000), v1 = createHmac('sha256', WEBHOOK).update(`${t}.${raw}`).digest('hex');
      return (await paying.request('/api/webhooks/stripe-bookings', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` }, body: raw })).status;
    };

    it('the traveller is told by email and on the bell that it goes back; the team sees it in the history and on the refund page', async () => {
      paying = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', stripeFetch, log: quiet, env: { ...process.env, BOOKING_ONLINE: 'on', STRIPE_BOOKING_MODE: 'test', STRIPE_BOOKING_CHECKOUT_KEY: 'sk_test_fixture',
        STRIPE_BOOKING_WEBHOOK_SECRET: WEBHOOK, STRIPE_BOOKING_SHOPS: JSON.stringify({ 'nimman-wheels': 'acct_test1' }) } });
      const email = `paidlate-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Paid L.', 'Paid')`;
      const token = await login(email), from = addDays(todayTh(), 210 + Math.floor(Math.random() * 60));
      const b = await callOn(paying, '/bookings', { token, method: 'POST', body: { shop: 'nimman-wheels', from, to: addDays(from, 2), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], paymentMode: 'pay_now', guest: { ...guest, email } } });
      assert.equal(b.status, 201, JSON.stringify(b.json));
      ({ refNo } = b.json.booking);
      assert.equal((await callOn(paying, `/bookings/${refNo}/checkout`, { token, method: 'POST' })).status, 200);
      const [row] = await worker`select b.id, p.amount from booking.bookings b join pay.booking_checkouts p on p.booking_id = b.id where b.ref_no = ${refNo}`;
      bookingId = row.id; amount = Number(row.amount);
      await worker`update booking.bookings set pick_at = now() - interval '1 hour', return_at = now() + interval '47 hours' where id = ${bookingId}`;

      assert.equal(await paid(), 200);
      assert.equal(await paid(), 200);   // Stripe sends an event again when it is not sure: nothing happens twice

      const [now] = await worker`select status, cancel_fee, cancel_reason from booking.bookings where id = ${bookingId}`;
      assert.deepEqual({ ...now }, { status: 'cancelled', cancelFee: 0, cancelReason: 'payment_received_after_pickup' });
      const mails = await worker`select event_type, payload from sys.outbox where aggregate_id = ${bookingId}`;
      assert.deepEqual(mails.map((m) => [m.eventType, m.payload.to, Number(m.payload.refund)]), [['email.booking_cancelled', email, amount]]);   // one, to the traveller; none to the shop
      const { render } = await import('../messages.js');
      const baht = (amount / 100).toLocaleString('th-TH');
      for (const [lang, says] of [['th', /คืนเงินเต็มจำนวน/], ['en', /refund the full amount/]]) {
        const m = render('email.booking_cancelled', { ...mails[0].payload, lang });
        assert.ok(m.subject.includes(baht), m.subject);
        assert.match(m.text, says);
      }
      assert.equal((await worker`select count(*)::int as n from core.notifications where link = ${`#/trips/${refNo}`}`)[0].n, 1);

      const log = await worker`select risk, reason, after from sys.audit_log where action = 'booking.paid_late' and entity_id = ${bookingId}::text`;
      assert.equal(log.length, 1);
      assert.equal(log[0].risk, 'risky');
      assert.ok(log[0].reason.includes(refNo) && log[0].reason.includes(baht));
      const staff = await login('admin@example.com');
      const queue = await callOn(admin, '/admin/booking-money', { token: staff });
      const item = queue.json.rows.find((r) => r.refNo === refNo);
      assert.deepEqual([item?.status, Number(item?.amount), item?.id ?? null], ['cancelled', amount, null]);   // waiting for the team: no money operation was made by itself
      const page = await callOn(admin, `/admin/bookings/${refNo}`, { token: staff });
      assert.ok(JSON.stringify(page.json).includes('payment_received_after_pickup'));   // and on the booking's own page
    });
  });

  describe('7 · the security page on a sign-in older than 10 minutes', () => {
    const passkeys = async (token) => Promise.all([
      call('/auth/passkey/generate-register-options', { token }),
      call('/auth/passkey/verify-registration', { token, method: 'POST', body: { response: {} } }),
      call('/auth/passkey/delete-passkey', { token, method: 'POST', body: { id: 'nope' } }),
    ]);

    it('lists the devices and signs them out on a 2-hour-old session; a passkey still needs a new sign-in', async () => {
      const email = `devices-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Devices', 'Devices')`;
      const [mine, phone] = [await login(email), await login(email)];
      await login(email);   // a third device
      await age(mine, '2 hours');
      const list = await call('/auth/list-sessions', { token: mine });
      assert.deepEqual([list.status, list.json?.length], [200, 3], JSON.stringify(list.json));
      for (const path of ['/auth/get-session', '/auth/list-accounts', '/auth/passkey/list-user-passkeys']) assert.equal((await call(path, { token: mine })).status, 200, path);   // the rest of what the page loads
      const [other] = await worker`select id from auth.session where token = ${phone.split('.')[0]}`;
      assert.equal((await call('/auth/revoke-session', { token: mine, method: 'POST', body: { token: other.id } })).status, 200);
      assert.equal((await call('/auth/list-sessions', { token: mine })).json.length, 2);
      assert.equal((await call('/auth/revoke-other-sessions', { token: mine, method: 'POST', body: {} })).status, 200);
      assert.equal((await call('/auth/list-sessions', { token: mine })).json.length, 1);
      for (const r of await passkeys(mine)) assert.deepEqual([r.status, r.json?.code], [403, 'REAUTH_REQUIRED']);   // the code the page answers with its "confirm it's you" box
    });

    it('the 10 minutes hold for a passkey: 11 minutes is too old, 5 is not; a month-old session still lists its devices', async () => {
      const token = await login('reviewer9@example.com');
      await age(token, '11 minutes');
      for (const r of await passkeys(token)) assert.equal(r.status, 403);
      await age(token, '5 minutes');
      const options = await call('/auth/passkey/generate-register-options', { token });
      assert.ok(options.status === 200 && options.json.challenge, JSON.stringify(options.json));
      await age(token, '20 days');
      assert.equal((await call('/auth/list-sessions', { token })).status, 200);
    });
  });

  describe('8 · the shop name on an application, which becomes the shop\'s name', () => {
    it('is checked as every other name a shop types: no markup, no invisible or direction marks', async () => {
      const email = `apply-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Apply', 'Apply')`;
      const token = await login(email);
      const apply = (shopName) => call('/shop-applications', { token, method: 'POST', body: { shopName, city: 'cnx', bikes: 5, phone: '+66812345678' } });
      for (const bad of ['<img src=x onerror=alert(1)>', 'ร้าน <b>ดี</b>', '\u200b\u200b', 'x']) assert.equal((await apply(bad)).status, 422, bad);
      const ok = await apply('  ร้าน\u202e ทดสอบ\u200b   มอเตอร์ไซค์ ');
      assert.equal(ok.status, 201, JSON.stringify(ok.json));
      const [row] = await worker`select shop_name from shop.applications where id = ${ok.json.application.id}`;
      assert.equal(row.shopName, 'ร้าน ทดสอบ มอเตอร์ไซค์');
    });
  });
});
