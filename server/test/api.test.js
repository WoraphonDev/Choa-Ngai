/* The API end to end against a real database with the demo seed (scripts/db/local-db.sh start).
   Skipped when DATABASE_URL or DATABASE_WORKER_URL is not set. Each run books its own dates far ahead and
   cancels or returns what it made, so it can run again on the same database. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays } from '../lib/pricing.js';
import { createReminders } from '../reminders.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createHmac } from 'node:crypto';
import { paying } from './pay.js';

process.env.SELL_PLANS = 'full,nonref';   // closed for the launch (lib/switches.js): these tests book a plan with insurance

/** a test photo: w×h of one colour (each colour a different file, so a different hash) */
const jpeg = (w, h, background = '#3a7') => sharp({ create: { width: w, height: h, channels: 3, background } }).withExif({ IFD0: { Copyright: 'owner name' } }).jpeg().toBuffer();

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('API', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, uploads;
  const offset = 120 + Math.floor(Math.random() * 40);   // a few days somewhere 4–5 months ahead
  const from = addDays(todayTh(), offset), to = addDays(from, 3);
  const call = paying(async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  let demo, other, nimman, oldcity, booking, promos = [];

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    uploads = await mkdtemp(join(tmpdir(), 'cn-uploads-'));
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage: createStorage({ dir: uploads }) });
    demo = await login('demo@example.com');
    other = await login('reviewer1@example.com');
    /* the sample accounts' languages as the seed has them (using the site in English switches an account to English) */
    await worker`update core.users set language = 'th' where email in ('demo@example.com', 'reviewer1@example.com')`;
    /* sponsored places as the seed has them (only oldcity-riders), whatever a shop set on its promote page while trying
       the site on this machine; put back exactly at the end */
    promos = await worker`select shop_id, ads_enabled, bid_per_click, daily_budget from ads.shop_promotions`;
    await worker`update ads.shop_promotions p set ads_enabled = (s.slug = 'oldcity-riders'),
                   bid_per_click = case when s.slug = 'oldcity-riders' and p.bid_per_click = 0 then 300 else p.bid_per_click end
                 from shop.shops s where s.id = p.shop_id`;
  });
  /* a booking returned early keeps its later days sold (as it should for a real shop); the tests' own bookings give
     theirs back at the end, so the test days (months ahead) stay free for the next run on the same database */
  const started = new Date();
  after(async () => {
    for (const p of promos) {
      await worker`update ads.shop_promotions set ads_enabled = ${p.adsEnabled}, bid_per_click = ${p.bidPerClick}, daily_budget = ${p.dailyBudget}
                   where shop_id = ${p.shopId}`.catch(() => {});
    }
    if (worker) await worker`with it as (
        select i.fleet_line_id, b.pick_at, b.rental_days, sum(i.quantity)::int as qty
        from booking.bookings b join booking.booking_items i on i.booking_id = b.id
        where b.created_at >= ${started} and b.status in ('returned', 'no_show') and b.pick_at > now() + interval '30 days'
        group by 1, 2, 3)
      update shop.inventory_days d set units_sold = greatest(0, d.units_sold - it.qty) from it
       where d.fleet_line_id = it.fleet_line_id and d.day in (select booking.rental_dates(it.pick_at, it.rental_days))`.catch(() => {});
    await sql?.end(); await worker?.end(); await auth?.close();
    if (uploads) await rm(uploads, { recursive: true, force: true });
  });

  it('anyone sees destinations and the bike catalog', async () => {
    const cities = await call('/cities');
    assert.equal(cities.status, 200);
    assert.equal(cities.json.cities.length, 8);
    assert.equal(cities.json.cities.find((c) => c.code === 'cnx').shops, 3);
    const models = await call('/models');
    assert.equal(models.json.models.length, 18);
  });

  it('search lists the city’s shops with prices for the dates, nearest and cheapest as asked', async () => {
    const r = await call(`/search?city=cnx&from=${from}&to=${to}&sort=near`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.search.days, 3);
    assert.deepEqual(r.json.results.map((s) => s.slug), ['oldcity-riders', 'doi-bigbike', 'nimman-wheels']);
    const old = r.json.results[0];
    assert.ok(old.cheapest.quote.total > 0 && old.cover.startsWith('/photos/'));
    assert.deepEqual(r.json.sponsored, ['oldcity-riders']);
    nimman = r.json.results.find((s) => s.slug === 'nimman-wheels').id;
    oldcity = old.id;
    const cheap = await call(`/search?city=cnx&from=${from}&to=${to}&sort=price`);
    const totals = cheap.json.results.filter((s) => !s.soldOut).map((s) => s.cheapest.quote.total);
    assert.deepEqual(totals, [...totals].sort((a, b) => a - b));
    assert.equal((await call(`/search?city=cnx&from=2020-01-01&to=2020-01-03`)).json.error, 'past_date');
    assert.equal((await call(`/search?city=xyz&from=${from}&to=${to}`)).status, 404);
  });

  it('a shop page has its lines and plans with prices, photos with credits, and reviews', async () => {
    const r = await call(`/shops/nimman-wheels?from=${from}&to=${to}`);
    assert.equal(r.status, 200);
    const click = r.json.lines.find((l) => l.model === 'click125');
    assert.equal(click.plans.find((p) => p.code === 'full').quote.perDay, 33000);   // ฿250 + ฿80 insurance, as in the demo
    assert.ok(r.json.photos[0].author);
    assert.equal(r.json.reviews.length, 8);
    assert.equal(r.json.reviewAspects.length, 5);
    assert.ok(Number.isInteger(r.json.bookedLast24h) && r.json.bookedLast24h >= 0);
    assert.equal((await call('/shops/nope')).status, 404);
  });

  it("all of a shop's reviews: sorted, by score band and language, a page at a time, with counts for the filters", async () => {
    const get = async (q) => (await call(`/shops/patong-moto-hub/reviews?${q}`)).json;
    const all = await get('limit=50');
    assert.equal(all.reviews.length, all.total);
    assert.equal(Object.values(all.counts.band).reduce((n, x) => n + x, 0), all.total);
    const dates = all.reviews.map((x) => x.publishedAt);
    assert.deepEqual(dates, [...dates].sort().reverse());   // newest first by default
    const scores = (await get('limit=50&sort=low')).reviews.map((x) => Number(x.score));
    assert.deepEqual(scores, [...scores].sort((a, b) => a - b));
    assert.deepEqual((await get('limit=50&sort=high')).reviews.map((x) => Number(x.score)), [...scores].reverse());
    for (const band of ['great', 'good', 'okay', 'poor']) {
      const b = await get(`limit=50&band=${band}`);
      assert.equal(b.total, all.counts.band[band]);
      assert.equal(b.reviews.length, b.total);
    }
    const [lang] = Object.keys(all.counts.lang);
    assert.equal((await get(`lang=${lang}`)).total, all.counts.lang[lang]);
    const page = await get('limit=3&offset=3');
    assert.deepEqual(page.reviews.map((x) => x.id), all.reviews.slice(3, 6).map((x) => x.id));
    assert.equal((await call('/shops/patong-moto-hub/reviews?band=bad')).status, 422);
  });

  it("a shop's reviews by topic: only those whose text has one of the topic's words", async () => {
    const { REVIEW_TOPICS } = await import('../../src/config.js');
    const get = async (q) => (await call(`/shops/patong-moto-hub/reviews?${q}`)).json;
    const all = await get('limit=50');
    const page = (await call('/shops/patong-moto-hub')).json;
    for (const [topic, words] of Object.entries(REVIEW_TOPICS)) {
      const has = (x) => words.some((w) => (x.body || '').toLowerCase().includes(w.toLowerCase()));
      const r = await get(`limit=50&topic=${topic}`);
      assert.deepEqual(r.reviews.map((x) => x.id), all.reviews.filter(has).map((x) => x.id), topic);
      assert.equal(r.total, r.reviews.length);
      assert.equal(Object.values(r.counts.band).reduce((n, x) => n + x, 0), r.total);
      assert.equal(page.reviewTopics[topic], r.total, `${topic} on the shop page`);
    }
    assert.equal((await call('/shops/patong-moto-hub/reviews?topic=nope')).status, 422);
  });

  it('booking needs a signed-in user', async () => {
    assert.equal((await call('/me/bookings')).status, 401);
    const me = await call('/me', { token: demo });
    assert.equal(me.json.user.email, 'demo@example.com');
    assert.deepEqual(me.json.shops.map((s) => [s.slug, s.role]), [['nimman-wheels', 'owner']]);
  });

  it('offers no plan paid at booking while online payment is off, and refuses pay_now', async () => {
    const r = await call(`/shops/nimman-wheels?from=${from}&to=${to}`);
    const codes = new Set(r.json.lines.flatMap((l) => l.plans.map((p) => p.code ?? p.id)));
    assert.ok(codes.size > 0);
    assert.ok(![...codes].includes('nonref'), JSON.stringify([...codes]));
    assert.equal((await call('/config')).json.payments, false);
    const pay = await call('/bookings', { token: demo, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], paymentMode: 'pay_now',
      guest: { firstName: 'A', lastName: 'B', email: 'demo@example.com', phone: '+66812345678', countryCode: 'TH', licenceType: 'th' } } });
    assert.equal(pay.status, 422);
    assert.equal(pay.json.error, 'payments_not_ready');
  });

  it('books: priced on the server, bikes taken for every day', async () => {
    const before = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'click125').left;
    const r = await call('/bookings', { token: demo, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'click125', plan: 'full', qty: 2 }], addons: ['helmet2', 'box'],
      guest: { firstName: 'ผู้ใช้', lastName: 'ทดลอง', email: 'demo@example.com', phone: '+66812345678', countryCode: 'TH', licenceType: 'th' },
    } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    booking = r.json.booking;
    assert.match(booking.refNo, /^\d{4}\.\d{3}\.\d{3}$/);
    assert.match(booking.pin, /^\d{4}$/);
    assert.equal(booking.rentAmount, 2 * 3 * 33000);
    assert.equal(booking.addonsAmount, 3 * 5000);                    // top box ฿50 a day; the helmet is free at this shop
    assert.equal(booking.totalAmount, booking.rentAmount + booking.addonsAmount);
    assert.equal(booking.depositAmount, 2 * 200000);
    assert.equal(booking.items[0].quantity, 2);
    const left = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'click125').left;
    assert.equal(left, before - 2);
    /* the confirmation email is queued with the booking, for the address on it, with what the day needs */
    assert.equal(r.json.emailedTo, 'demo@example.com');
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_confirmed' and aggregate_id = ${booking.id}`;
    assert.ok(mail, 'queued');
    assert.equal(mail.payload.to, 'demo@example.com');
    assert.equal(mail.payload.ref, booking.refNo);
    assert.equal(mail.payload.pin, booking.pin);
    assert.equal(mail.payload.total, booking.totalAmount);
    assert.equal(mail.payload.items[0].qty, 2);
    assert.equal(mail.payload.shop.name, 'นิมมาน วีลส์');
    assert.ok(mail.payload.shop.phone);
    /* and the shop's, to its owner (the shop itself has no email in the sample data), with how to reach the traveller */
    const shopMails = await worker`select payload from sys.outbox where event_type = 'email.shop_booking_new' and aggregate_id = ${booking.id}`;
    assert.deepEqual(shopMails.map((m) => m.payload.to), ['demo@example.com']);
    assert.equal(shopMails[0].payload.guest.phone, '+66812345678');
    assert.equal(shopMails[0].payload.guest.licence, 'th');
    const [cm] = await worker`select commission_amount from booking.bookings where id = ${booking.id}`;   // not in the traveller's answer (QA L24)
    assert.equal(shopMails[0].payload.commission, cm.commissionAmount);
    for (const k of ['commissionAmount', 'commissionRate', 'createdBy', 'updatedBy', 'pinFailedCount', 'remark']) assert.ok(!(k in booking), k);
    assert.equal(shopMails[0].payload.pin, undefined);
  });

  it('only the booking’s traveller or the shop’s staff can email the shop, and only shop emails', async () => {
    const [stranger] = await worker`select id from core.users where email = 'reviewer1@example.com'`;
    await assert.rejects(withCtx(sql, { userId: stranger.id }, (tx) => tx`select booking.queue_shop_mail(${booking.id}, 'email.shop_booking_new', '{}'::jsonb)`),
      (e) => e.code === '42501');
    const [demoUser] = await worker`select id from core.users where email = 'demo@example.com'`;
    await assert.rejects(withCtx(sql, { userId: demoUser.id }, (tx) => tx`select booking.queue_shop_mail(${booking.id}, 'email.booking_confirmed', '{}'::jsonb)`),
      (e) => e.code === '22023');
    /* the traveller's session never sees the addresses: the function answers with a count */
    const [r] = await withCtx(sql, { userId: demoUser.id }, (tx) => tx`select booking.queue_shop_mail(${booking.id}, 'email.shop_test', '{}'::jsonb) as n`);
    assert.equal(r.n, 1);
  });

  it('cannot book more bikes than are free', async () => {
    const left = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'xmax300').left;
    const r = await call('/bookings', { token: demo, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'xmax300', plan: 'flex', qty: left + 1 }],
      guest: { firstName: 'A', lastName: 'B', email: 'a@example.com', phone: '+66800000000', countryCode: 'TH', licenceType: 'th' },
    } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'sold_out');
    const [n] = await worker`select count(*)::int as n from sys.outbox where event_type = 'email.booking_confirmed' and payload->>'to' = 'a@example.com'`;
    assert.equal(n.n, 0);   // no booking, no email
  });

  it('books for someone else: the rider is who the shop expects, the booker gets the email and PIN', async () => {
    const body = (rider) => ({ shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], ...(rider && { rider }),
      guest: { firstName: 'Leon', lastName: 'M.', email: 'reviewer1@example.com', phone: '+66811111111', countryCode: 'DE', licenceType: 'idp' } });
    assert.equal((await call('/bookings', { token: other, method: 'POST', body: body({ firstName: 'Anna', lastName: ' ' }) })).status, 422);   // a name, not blanks
    const r = await call('/bookings', { token: other, method: 'POST', body: body({ firstName: ' Anna ', lastName: 'Schmidt' }) });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const { refNo, id } = r.json.booking;
    assert.deepEqual([r.json.booking.guest.riderFirstName, r.json.booking.guest.riderLastName, r.json.booking.guest.firstName], ['Anna', 'Schmidt', 'Leon']);
    assert.equal(r.json.emailedTo, 'reviewer1@example.com');
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_confirmed' and aggregate_id = ${id}`;
    assert.equal(mail.payload.rider, 'Anna Schmidt');
    assert.equal(mail.payload.to, 'reviewer1@example.com');
    const [shopMail] = await worker`select payload from sys.outbox where event_type = 'email.shop_booking_new' and aggregate_id = ${id}`;
    assert.equal(shopMail.payload.rider, 'Anna Schmidt');
    assert.equal(shopMail.payload.guest.name, 'Leon M.');   // who booked, and how to reach them
    /* the shop's lists name who comes for the bike */
    const list = await call(`/partner/bookings?from=${from}&to=${to}&limit=200`, { token: demo, shop: nimman });
    assert.equal(list.json.bookings.find((b) => b.refNo === refNo)?.guest, 'Anna Schmidt');
    assert.equal((await call(`/partner/bookings/${refNo}`, { token: demo, shop: nimman })).json.booking.guest.riderLastName, 'Schmidt');
    /* booking for yourself leaves the rider empty */
    assert.equal((await call(`/bookings/${booking.refNo}`, { token: demo })).json.booking.guest.riderFirstName, null);
    assert.equal((await call(`/bookings/${refNo}/cancel`, { token: other, method: 'POST', body: { reason: 'test' } })).status, 200);   // the bike goes back
  });

  it('a traveller sees only their own bookings', async () => {
    const mine = await call('/me/bookings', { token: demo });
    assert.ok(mine.json.bookings.some((b) => b.refNo === booking.refNo));
    assert.equal((await call(`/bookings/${booking.refNo}`, { token: demo })).json.booking.refNo, booking.refNo);
    assert.equal((await call(`/bookings/${booking.refNo}`, { token: other })).status, 404);
  });

  it('only the shop’s staff reach its side', async () => {
    assert.equal((await call('/partner/overview', { token: other, shop: nimman })).json.error, 'not_a_member');
    assert.equal((await call('/partner/overview', { token: demo, shop: oldcity })).json.error, 'not_a_member');
    const o = await call('/partner/overview', { token: demo, shop: nimman });
    assert.equal(o.status, 200, JSON.stringify(o.json));
    assert.ok(o.json.fleetToday.units > 0);
    const list = await call(`/partner/bookings?from=${from}&to=${to}&limit=200`, { token: demo, shop: nimman });   // the test days only: earlier runs leave theirs months ahead too
    assert.ok(list.json.bookings.some((b) => b.refNo === booking.refNo && b.guest === 'ผู้ใช้ ทดลอง'));
  });

  it('the shop sets a price for a day and the search shows it; a stale edit is refused', async () => {
    const put = await call('/partner/inventory', { token: demo, shop: nimman, method: 'PUT', body: { model: 'scoopy', from, to: from, pricePerDay: 40000 } });
    assert.deepEqual(put.json, { updated: 1 });
    const line = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'scoopy');
    assert.equal(line.plans.find((p) => p.code === 'flex').quote.total, 40000 + 2 * 22000);
    await call('/partner/inventory', { token: demo, shop: nimman, method: 'PUT', body: { model: 'scoopy', from, to: from, pricePerDay: null } });
    const fleet = (await call('/partner/fleet', { token: demo, shop: nimman })).json.lines.find((l) => l.model === 'scoopy');
    const stale = await call('/partner/fleet/scoopy', { token: demo, shop: nimman, method: 'PATCH', body: { basePricePerDay: 23000, rowVersion: fleet.rowVersion - 1 } });
    assert.equal(stale.json.error, 'changed_by_someone_else');
    const done = await call('/partner/fleet/scoopy', { token: demo, shop: nimman, method: 'PATCH', body: { basePricePerDay: fleet.basePricePerDay, rowVersion: fleet.rowVersion } });
    assert.equal(done.json.line.rowVersion, fleet.rowVersion + 1);
  });

  it('chat: the traveller writes, the shop sees it unread with the name, replies', async () => {
    const w = await call('/me/threads', { token: other, method: 'POST', body: { shop: 'nimman-wheels', body: 'มีหมวกเด็กไหมครับ' } });
    assert.equal(w.status, 201, JSON.stringify(w.json));
    const inbox = (await call('/partner/threads', { token: demo, shop: nimman })).json.threads.find((t) => t.id === w.json.threadId);
    assert.ok(inbox.unread >= 1);
    assert.equal(inbox.customer, inbox.open ? 'Leon M.' : 'Leon');   // the seed's booking came back 7 days ago: over by the afternoon (0108)
    await call(`/partner/threads/${w.json.threadId}/messages`, { token: demo, shop: nimman, method: 'POST', body: { body: 'มีครับ' } });
    const mine = (await call('/me/threads', { token: other })).json.threads.find((t) => t.id === w.json.threadId);
    assert.equal(mine.unread, 1);
    const msgs = (await call(`/me/threads/${w.json.threadId}`, { token: other })).json.messages;
    assert.deepEqual(msgs.slice(-2).map((m) => m.senderType), ['guest', 'shop']);
  });

  it('saved shops', async () => {
    assert.equal((await call('/me/saved/doi-bigbike', { token: other, method: 'PUT' })).json.saved, true);
    assert.ok((await call('/me/saved', { token: other })).json.shops.some((s) => s.slug === 'doi-bigbike'));
    await call('/me/saved/doi-bigbike', { token: other, method: 'DELETE' });
    assert.ok(!(await call('/me/saved', { token: other })).json.shops.some((s) => s.slug === 'doi-bigbike'));
  });

  it('finds a booking by its number and PIN without signing in, and stops guessing after a few wrong PINs', async () => {
    await worker`delete from sys.rate_counters where key like 'find:%'`;   // counted in Postgres (0034): earlier runs' tries would carry over
    const r = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from: addDays(from, 9), to: addDays(from, 11), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Leon', lastName: 'M.', email: 'reviewer1@example.com', phone: '+66800000001', countryCode: 'FR', licenceType: 'idp' },
    } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const { refNo, pin } = r.json.booking, find = (body) => call('/bookings/find', { method: 'POST', body });
    const ok = await find({ ref: refNo.replace(/\./g, ''), pin });   // typed without the dots
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.booking.refNo, refNo);
    assert.equal(ok.json.booking.shop.slug, 'nimman-wheels');
    assert.equal(ok.json.booking.account, 'r•••@example.com');   // enough to recognise, not the address
    assert.ok(!JSON.stringify(ok.json).includes('reviewer1'));
    assert.ok(!('pinHash' in ok.json.booking) && !('guest' in ok.json.booking));
    const wrong = pin === '0000' ? '1111' : '0000';
    assert.equal((await find({ ref: '9999.999.999', pin })).json.error, 'not_found');   // an unknown number answers like a wrong PIN
    for (let i = 0; i < 5; i++) assert.equal((await find({ ref: refNo, pin: wrong })).status, 404);
    const locked = await find({ ref: refNo, pin });
    assert.equal(locked.status, 429);
    assert.equal(locked.json.error, 'too_many_tries');
    assert.equal((await find({ ref: refNo, pin: '12' })).status, 422);
    assert.equal((await call(`/bookings/${refNo}/cancel`, { token: other, method: 'POST', body: { reason: 'test' } })).status, 200);   // the bike goes back
  });

  it('refuses a change sent with the session cookie from another site, and sends the security headers', async () => {
    const send = (headers) => app.request('/api/me/saved/nimman-wheels', { method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
    const cookie = 'chounngang.session_token=x';
    for (const h of [{ cookie, origin: 'https://evil.example' }, { cookie, origin: 'null' }, { cookie, 'sec-fetch-site': 'cross-site' }, { cookie, 'sec-fetch-site': 'same-site' }]) {   // same-site: another subdomain (QA-10)
      const r = await send(h);
      assert.equal(r.status, 403, JSON.stringify(h));
      assert.equal((await r.json()).error, 'bad_origin');
    }
    for (const h of [{ cookie, origin: 'http://localhost:5192' }, { cookie, 'sec-fetch-site': 'same-origin' }, { authorization: 'Bearer x', origin: 'https://evil.example' }, { origin: 'https://evil.example' }]) {
      assert.notEqual((await (await send(h)).json().catch(() => ({}))).error, 'bad_origin', JSON.stringify(h));
    }
    const g = await app.request('/api/shops/nimman-wheels', { headers: { cookie, origin: 'https://evil.example' } });   // reading is not guarded
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(g.headers.get('x-frame-options'), 'DENY');
    assert.match(g.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await app.request('/api/settings')).headers.get('cache-control'), 'public, max-age=60');   // a route's own cache rule stays
    assert.equal((await app.request('/api/me')).headers.get('cache-control'), 'no-store');
  });

  it('keeps the PIN as a keyed hash and locks it after 5 wrong tries at the shop', async () => {
    const r = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from: addDays(from, 8), to: addDays(from, 9), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Pin', lastName: 'T.', email: 'pin-test@example.com', phone: '+66800000009', countryCode: 'TH', licenceType: 'th' },
    } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const ref = r.json.booking.refNo, pin = r.json.booking.pin, wrong = pin === '0000' ? '1111' : '0000';
    const row = async () => (await worker`select pin_hash, pin_failed_count from booking.bookings where ref_no = ${ref}`)[0];
    assert.match((await row()).pinHash, /^h1:[0-9a-f]{64}$/);   // HMAC with the server key, not a plain SHA-256 of 4 digits
    const check = (p) => call(`/partner/bookings/${ref}/check-pin`, { token: demo, shop: nimman, method: 'POST', body: { pin: p } });
    for (let i = 1; i <= 4; i++) {
      const w = await check(wrong);
      assert.equal(w.json.ok, false);
      assert.equal(w.json.triesLeft, 5 - i);
    }
    const fifth = await call(`/partner/bookings/${ref}/pickup`, { token: demo, shop: nimman, method: 'POST', body: { pin: wrong } });
    assert.equal(fifth.status, 429);   // the 5th wrong one locks it, and the count stuck although the hand-over failed
    assert.equal(fifth.json.error, 'pin_locked');
    assert.ok(fifth.json.retryAt);
    assert.equal((await check(pin)).json.error, 'pin_locked');   // locked: even the right PIN waits
    assert.equal((await row()).pinFailedCount, 5);
    await worker`update booking.bookings set pin_last_failed_at = now() - interval '16 minutes' where ref_no = ${ref}`;   // the 15 minutes pass
    assert.equal((await check(pin)).json.ok, true);
    assert.equal((await row()).pinFailedCount, 0);
    /* a booking made before 0031 has a plain SHA-256: still accepted, and rewritten as the keyed hash */
    await worker`update booking.bookings set pin_hash = encode(sha256(convert_to(${pin}, 'UTF8')), 'hex') where ref_no = ${ref}`;
    assert.equal((await check(pin)).json.ok, true);
    assert.match((await row()).pinHash, /^h1:/);
    assert.equal((await call(`/bookings/${ref}/cancel`, { token: other, method: 'POST', body: { reason: 'test' } })).status, 200);
  });

  it('pick-up, return, then the traveller reviews', async () => {
    const r2 = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from: addDays(from, 5), to: addDays(from, 6), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Leon', lastName: 'M.', email: 'reviewer1@example.com', phone: '+66800000001', countryCode: 'FR', licenceType: 'idp' },
    } });
    assert.equal(r2.status, 201, JSON.stringify(r2.json));
    const ref = r2.json.booking.refNo;
    assert.equal((await call(`/bookings/${ref}/review`, { token: other, method: 'POST', body: { score: 9 } })).json.error, 'not_returned_yet');
    assert.equal((await call(`/partner/bookings/${ref}/return`, { token: demo, shop: nimman, method: 'POST' })).json.error, 'wrong_status');
    /* the shop checks the PIN the traveller tells them; a wrong one stops the hand-over */
    const pin = r2.json.booking.pin, wrong = pin === '0000' ? '1111' : '0000';
    await worker`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${ref}`;   // a bike goes out from a day before (QA M10)
    assert.equal((await call(`/partner/bookings/${ref}/check-pin`, { token: demo, shop: nimman, method: 'POST', body: { pin } })).json.ok, true);
    assert.equal((await call(`/partner/bookings/${ref}/check-pin`, { token: demo, shop: nimman, method: 'POST', body: { pin: wrong } })).json.ok, false);
    assert.equal((await call(`/partner/bookings/${ref}/check-pin`, { token: other, shop: nimman, method: 'POST', body: { pin } })).json.error, 'not_a_member');
    assert.equal((await call(`/partner/bookings/${ref}/pickup`, { token: demo, shop: nimman, method: 'POST', body: { pin: wrong } })).json.error, 'wrong_pin');
    assert.equal((await call(`/partner/bookings/${ref}/pickup`, { token: demo, shop: nimman, method: 'POST', body: { pin } })).json.booking.status, 'picked_up');
    const [ev] = await worker`select e.after from booking.booking_events e join booking.bookings b on b.id = e.booking_id where b.ref_no = ${ref} and e.kind = 'picked_up'`;
    assert.equal(ev.after.pinChecked, true);
    assert.equal((await call(`/partner/bookings/${ref}/return`, { token: demo, shop: nimman, method: 'POST' })).json.booking.status, 'returned');
    const card = async () => (await call('/shops/nimman-wheels')).json.shop;
    const was = await card();
    const rv = await call(`/bookings/${ref}/review`, { token: other, method: 'POST', body: { aspects: { bike: 9, clean: 10, staff: 9, value: 8, handover: 9 }, body: 'ดีมาก' } });
    assert.equal(rv.status, 201, JSON.stringify(rv.json));
    assert.equal(rv.json.review.score, 9);
    assert.equal((await call(`/bookings/${ref}/review`, { token: other, method: 'POST', body: { score: 9 } })).json.error, 'already_reviewed');

    /* the shop's score and count follow its reviews: the earlier ones (review_base_*) plus every published review */
    const sum = async () => { const [s] = await worker`select s.review_base_count + count(r.id) as n, s.review_base_sum + coalesce(sum(r.score), 0) as total
      from shop.shops s left join booking.reviews r on r.shop_id = s.id and r.status = 'published' where s.slug = 'nimman-wheels' group by s.id`; return s; };
    const now = await card(), t = await sum();
    assert.equal(now.reviewCount, was.reviewCount + 1);
    assert.equal(now.reviewCount, Number(t.n));
    assert.equal(Number(now.reviewScore), Math.round((Number(t.total) / Number(t.n)) * 10) / 10);
    /* hiding a review takes it out again */
    await worker`update booking.reviews set status = 'hidden' where id = ${rv.json.review.id}`;
    const hidden = await card();
    assert.equal(hidden.reviewCount, was.reviewCount);
    assert.equal(Number(hidden.reviewScore), Number(was.reviewScore));
    await worker`update booking.reviews set status = 'published' where id = ${rv.json.review.id}`;
    assert.equal((await card()).reviewCount, now.reviewCount);

    /* the shop replies: it shows under the review for everyone, the traveller's bell says so once, and it can be taken away */
    const id = rv.json.review.id, path = `/partner/reviews/${id}/reply`;
    const open = (await call('/partner/reviews?filter=unanswered&limit=100', { token: demo, shop: nimman })).json;
    assert.ok(open.reviews.some((x) => x.id === id));
    assert.equal(open.reviews.find((x) => x.id === id).reviewer, 'Leon M.');
    assert.equal((await call(path, { token: other, shop: nimman, method: 'PUT', body: { body: 'hi' } })).json.error, 'not_a_member');
    const bell = async () => (await worker`select count(*)::int as n from core.notifications n join core.users u on u.id = n.user_id
      where u.email = 'reviewer1@example.com' and n.kind = 'review' and n.title like '%ตอบรีวิวของคุณ'`)[0].n;
    const rang = await bell();
    const rep = await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: 'ขอบคุณครับ' } });
    assert.equal(rep.status, 200, JSON.stringify(rep.json));
    assert.equal(rep.json.review.shopReply, 'ขอบคุณครับ');
    assert.equal(await bell(), rang + 1);
    await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: 'ขอบคุณมากครับ' } });   // an edit: no second note
    assert.equal(await bell(), rang + 1);
    const pub = (await call('/shops/nimman-wheels/reviews?limit=50')).json.reviews.find((x) => x.id === id);
    assert.equal(pub.shopReply, 'ขอบคุณมากครับ');
    /* the traveller's own copy (the same detail /me/bookings?detail=1 gives; asked by number, because that list keeps
       only the latest 200 and the sample traveller collects a booking on every run) */
    const mine = (await call(`/bookings/${ref}`, { token: other })).json.booking;
    assert.equal(mine.review.shopReply, 'ขอบคุณมากครับ');   // the traveller's "my reviews" shows it too
    assert.equal(mine.review.status, 'published');
    const after = (await call('/partner/reviews?filter=unanswered&limit=100', { token: demo, shop: nimman })).json;
    assert.equal(after.unanswered, open.unanswered - 1);
    assert.equal((await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: '' } })).json.review.shopReply, null);
    await worker`update booking.reviews set status = 'hidden' where id = ${id}`;
    assert.equal((await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: 'x' } })).json.error, 'review_hidden');
    await worker`update booking.reviews set status = 'published' where id = ${id}`;
  });

  it('a rental can be reviewed for 30 days after the return, not later', async () => {
    const r = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from: addDays(from, 14), to: addDays(from, 15), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Leon', lastName: 'M.', email: 'reviewer1@example.com', phone: '+66800000001', countryCode: 'FR', licenceType: 'idp' } } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const { refNo, id } = r.json.booking;
    await worker`update booking.bookings set status = 'returned', picked_up_at = now() - interval '33 days', returned_at = now() - interval '31 days' where id = ${id}`;
    const late = await call(`/bookings/${refNo}/review`, { token: other, method: 'POST', body: { score: 8 } });
    assert.equal(late.status, 409);
    assert.equal(late.json.error, 'review_closed');
    await worker`update booking.bookings set returned_at = now() - interval '29 days' where id = ${id}`;
    const ok = await call(`/bookings/${refNo}/review`, { token: other, method: 'POST', body: { score: 8 } });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    await worker`update booking.reviews set status = 'hidden' where id = ${ok.json.review.id}`;   // out of the shop's score again
  });

  it('changes dates: a preview, then the bikes move to the new days at the new days’ prices', async () => {
    const shop = (f, t) => call(`/shops/nimman-wheels?from=${f}&to=${t}`);
    const leftOn = async (d) => (await shop(d, addDays(d, 1))).json.lines.find((l) => l.model === 'click125').left;   // that one day
    const nf = addDays(from, 1), nt = addDays(to, 5);   // overlaps the old days, and 7 days long: the weekly deal
    const oldLeft = await leftOn(from), newOnly = await leftOn(addDays(to, 4));
    const peek = await call(`/bookings/${booking.refNo}/change-dates?from=${nf}&to=${nt}`, { token: demo });
    assert.equal(peek.status, 200, JSON.stringify(peek.json));
    assert.equal(peek.json.available, true);
    assert.equal(peek.json.days, 7);
    const weekly = 2 * 7 * Math.round((25000 * 0.9 + 8000) / 500) * 500 + 7 * 5000;   // ฿250 −10% + ฿80 insurance, 2 bikes, top box ฿50/day
    assert.equal(peek.json.totalAmount, weekly);
    assert.equal((await call(`/bookings/${booking.refNo}/change-dates?from=${from}&to=${to}`, { token: demo })).json.same, true);
    const done = await call(`/bookings/${booking.refNo}/change-dates`, { token: demo, method: 'POST', body: { from: nf, to: nt } });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.booking.rentalDays, 7);
    assert.equal(done.json.booking.totalAmount, weekly);
    assert.equal(done.json.booking.items[0].dealCode, 'weekly');
    assert.equal(await leftOn(from), oldLeft + 2);                                  // the first old day is free again
    assert.equal(await leftOn(addDays(to, 4)), newOnly - 2);              // a new day is taken
    assert.equal((await call(`/bookings/${booking.refNo}/change-dates`, { token: other, method: 'POST', body: { from, to } })).status, 404);
    const back = await call(`/bookings/${booking.refNo}/change-dates`, { token: demo, method: 'POST', body: { from, to } });
    /* fewer days than the booking fee was paid for: cancelled and booked again instead (KickRent 3.3, 0095) */
    assert.deepEqual([back.status, back.json.error, (await call(`/bookings/${booking.refNo}`, { token: demo })).json.booking.rentalDays], [409, 'fee_lower', 7]);
    const again = await call(`/bookings/${booking.refNo}/change-dates`, { token: demo, method: 'POST', body: { from, to: addDays(from, 7) } });   // as many days, from the first day
    assert.deepEqual([again.json.booking?.rentalDays, again.json.booking?.totalAmount], [7, weekly], JSON.stringify(again.json));
    /* each change is emailed: old and new dates and prices; a refused change (another user) is not */
    const mails = await worker`select payload from sys.outbox where event_type = 'email.booking_dates_changed' and aggregate_id = ${booking.id} order by id`;
    assert.equal(mails.length, 2);
    assert.equal(mails[0].payload.before.days, 3);
    assert.equal(mails[0].payload.days, 7);
    assert.equal(mails[0].payload.before.total, booking.totalAmount);
    assert.equal(mails[0].payload.total, weekly);
    assert.equal(mails[0].payload.pin, undefined);   // never stored, so never in a later email
    assert.equal(mails[1].payload.days, 7);
    const [shopMoves] = await worker`select count(*)::int as n from sys.outbox where event_type = 'email.shop_booking_dates_changed' and aggregate_id = ${booking.id}`;
    assert.equal(shopMoves.n, 2);
  });

  it('cannot move to days without enough bikes', async () => {
    const units = (await call('/partner/fleet', { token: demo, shop: nimman })).json.lines.find((l) => l.model === 'click125').units;
    const far = addDays(to, 10);
    await call('/partner/inventory', { token: demo, shop: nimman, method: 'PUT', body: { model: 'click125', from: far, to: far, stopSell: true } });
    const r = await call(`/bookings/${booking.refNo}/change-dates`, { token: demo, method: 'POST', body: { from: far, to: addDays(far, 1) } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'sold_out');
    assert.equal((await call(`/bookings/${booking.refNo}`, { token: demo })).json.booking.rentalDays, 7);   // unchanged
    await call('/partner/inventory', { token: demo, shop: nimman, method: 'PUT', body: { model: 'click125', from: far, to: far, stopSell: false } });
    assert.ok(units > 0);
  });

  it('cancelling far ahead is free and puts the bikes back', async () => {
    const before = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'click125').left;
    const r = await call(`/bookings/${booking.refNo}/cancel`, { token: demo, method: 'POST', body: { reason: 'เปลี่ยนแผน' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.booking.status, 'cancelled');
    assert.equal(r.json.booking.cancelFee, 0);
    const left = (await call(`/shops/nimman-wheels?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'click125').left;
    assert.equal(left, before + 2);
    assert.equal((await call(`/bookings/${booking.refNo}/cancel`, { token: demo, method: 'POST' })).json.error, 'not_cancellable');
    const mails = await worker`select payload from sys.outbox where event_type = 'email.booking_cancelled' and aggregate_id = ${booking.id}`;
    assert.equal(mails.length, 1);   // the refused second cancel sent nothing
    assert.equal(mails[0].payload.to, 'demo@example.com');
    assert.equal(mails[0].payload.cancelFee, 0);
    const [shopMail] = await worker`select payload from sys.outbox where event_type = 'email.shop_booking_cancelled' and aggregate_id = ${booking.id}`;
    assert.equal(shopMail.payload.cancelReason, 'เปลี่ยนแผน');
  });

  it('signs in with a code sent by email: the same user, the same bookings', async () => {
    const email = 'reviewer3@example.com';
    const sent = await call('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' } });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const { code } = (await call(`/dev/last-code?email=${encodeURIComponent(email)}`)).json;
    assert.match(code, /^\d{6}$/);
    assert.equal((await call('/auth/sign-in/email-otp', { method: 'POST', body: { email, otp: '000000' === code ? '111111' : '000000' } })).status >= 400, true);   // a wrong code
    const res = await app.request('/api/auth/sign-in/email-otp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp: code }) });
    assert.equal(res.status, 200, await res.clone().text());
    const token = res.headers.get('set-auth-token');
    assert.ok(token);
    const me = await call('/me', { token });
    assert.equal(me.json.user.email, email);
    const [known] = await worker`select id from core.users where email = ${email}`;
    assert.equal(me.json.user.id, known.id);   // the sample user keeps their id, so their bookings stay theirs
    assert.ok((await call('/me/bookings?tab=past', { token })).json.bookings.length > 0);
  });

  it('a new email becomes a new user', async () => {
    const email = `new-${Date.now()}@example.com`;
    await call('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' } });
    const { code } = (await call(`/dev/last-code?email=${encodeURIComponent(email)}`)).json;
    const res = await app.request('/api/auth/sign-in/email-otp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp: code }) });
    const me = await call('/me', { token: res.headers.get('set-auth-token') });
    assert.equal(me.json.user.email, email);
    assert.equal(me.json.shops.length, 0);
  });

  it('signing out ends the session', async () => {
    const t = await login('reviewer2@example.com');
    assert.equal((await call('/me', { token: t })).json.user.email, 'reviewer2@example.com');
    const out = await call('/auth/sign-out', { token: t, method: 'POST', body: {} });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.equal((await call('/me', { token: t })).json.user, null);
  });

  /* the SMS code flow: send (one a minute per number), read the code the way a phone would, verify */
  const smsSignIn = async (phone) => {
    await worker`update sys.outbox set created_at = created_at - interval '2 minutes' where event_type = 'sms.sign_in_code' and payload->>'to' = ${phone}`;   // the one-a-minute limit, across test runs
    const sent = await call('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: phone } });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const { code } = (await call(`/dev/last-code?phone=${encodeURIComponent(phone)}`)).json;
    const res = await app.request('/api/auth/phone-number/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phoneNumber: phone, code }) });
    assert.equal(res.status, 200, await res.clone().text());
    return res.headers.get('set-auth-token');
  };
  const idOf = async (email) => (await worker`select id from core.users where email = ${email}`)[0].id;

  it('signs in with a code sent by SMS: a new number becomes a user with no email', async () => {
    const phone = `+6691${String(Date.now()).slice(-7)}`;
    const me = await call('/me', { token: await smsSignIn(phone) });
    assert.equal(me.json.user.phone, phone);
    assert.equal(me.json.user.email, null);
    assert.match(me.json.user.displayName, /\d{4}$/);
    assert.equal((await call('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: '0812345678' } })).status, 400);   // E.164 only
  });

  it('one SMS a minute per number, and asking again too soon keeps the code already sent', async () => {
    const phone = `+6692${String(Date.now()).slice(-7)}`;
    await call('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: phone } });
    const { code } = (await call(`/dev/last-code?phone=${encodeURIComponent(phone)}`)).json;
    const again = await call('/auth/phone-number/send-otp', { method: 'POST', body: { phoneNumber: phone } });
    assert.equal(again.status, 429);
    assert.equal(again.json.code, 'WAIT_BEFORE_RESEND');
    const res = await call('/auth/phone-number/verify', { method: 'POST', body: { phoneNumber: phone, code } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
  });

  it('a phone already in core.users reaches that account, whichever way they signed in first', async () => {
    /* reviewer2 already has a Better Auth row from an email sign-in, with no phone in it */
    assert.equal((await call('/me', { token: await smsSignIn('+66800000002') })).json.user.id, await idOf('reviewer2@example.com'));
    /* reviewer5 signs in by phone first, then by email: one account */
    const byPhone = (await call('/me', { token: await smsSignIn('+66800000005') })).json.user;
    assert.equal(byPhone.id, await idOf('reviewer5@example.com'));
    assert.equal(byPhone.email, 'reviewer5@example.com');
    const email = 'reviewer5@example.com';
    await call('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' } });
    const { code } = (await call(`/dev/last-code?email=${encodeURIComponent(email)}`)).json;
    const res = await app.request('/api/auth/sign-in/email-otp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp: code }) });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal((await call('/me', { token: res.headers.get('set-auth-token') })).json.user.id, byPhone.id);
  });

  it('says which ways to sign in it offers', async () => {
    const m = (await call('/sign-in-methods')).json;
    assert.equal(m.email, true);
    assert.equal(m.passkey, true);
    assert.equal(m.phone, true);
  });

  it('hides signing in by phone where no SMS can go out (production with no SMS provider yet)', async () => {
    const prod = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), log: { info: () => {} } });
    try {
      assert.equal(prod.methods.phone, false);
      assert.equal(prod.methods.email, true);
      const res = await prod.handler(new Request('http://localhost:5192/api/auth/phone-number/send-otp', {
        method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5192' }, body: JSON.stringify({ phoneNumber: '+66800000777' }) }));
      assert.equal(res.status, 404, await res.clone().text());
      assert.equal((await worker`select 1 from sys.outbox where event_type = 'sms.sign_in_code' and payload->>'to' = '+66800000777'`).length, 0);
    } finally { await prod.close(); }
  });

  it('questions on a shop page: asked signed in, public once the shop answers, the asker told once', async () => {
    const ask = (token, text) => call('/shops/nimman-wheels/questions', { token, method: 'POST', body: { body: text } });
    /* the asker: an account of its own for this run, never one of the sample travellers people sign in with to try
       the site (the questions it leaves, hidden at the end, would show under "your questions" on Nimman Wheels) */
    const who = { email: `qa-${Date.now()}@example.com` };
    await worker`insert into core.users (email, display_name, first_name) values (${who.email}, 'ผู้ถามทดสอบ', 'QA')`;
    const other = await login(who.email);
    assert.equal((await ask(null, 'รับรถที่สนามบินได้ไหม')).status, 401);
    assert.equal((await ask(other, 'สั้น')).status, 422);   // under 5 characters
    const q = await ask(other, 'มีหมวกกันน็อกเด็กไหมครับ');
    assert.equal(q.status, 201, JSON.stringify(q.json));
    const id = q.json.question.id, path = `/partner/questions/${id}/answer`;
    assert.equal(q.json.question.status, 'open');
    const pub = async () => (await call('/shops/nimman-wheels/questions?limit=50')).json.questions.find((x) => x.id === id);
    assert.equal(await pub(), undefined);   // not public before the answer
    assert.ok((await call('/me/questions?shop=nimman-wheels', { token: other })).json.questions.some((x) => x.id === id && x.status === 'open'));
    assert.ok(!(await call('/me/questions', { token: demo })).json.questions.some((x) => x.id === id));   // someone else's
    const open = (await call('/partner/questions?filter=open&limit=100', { token: demo, shop: nimman })).json;
    assert.ok(open.questions.some((x) => x.id === id));
    assert.ok(!JSON.stringify(open).includes(who.email.split('@')[0]));   // no names or emails for the shop either
    assert.equal((await call(path, { token: other, shop: nimman, method: 'PUT', body: { body: 'มีครับ' } })).json.error, 'not_a_member');

    /* staff can't change the table themselves: answering goes through shop.answer_question() */
    const [u] = await worker`select id from core.users where email = 'demo@example.com'`;
    const direct = await sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${u.id}, true), set_config('app.shop_id', ${nimman}, true)`;
      await tx`update shop.questions set body = 'แก้คำถามของลูกค้า' where id = ${id}`;
      return 'changed';
    }).catch((e) => e.code);
    assert.equal(direct, '42501');

    const bell = async () => (await worker`select count(*)::int as n from core.notifications n join core.users u on u.id = n.user_id
      where u.email = ${who.email} and n.kind = 'question' and n.link like ${`%q=${id}`}`)[0].n;
    const ans = await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: 'มีครับ ไซซ์ S และ M' } });
    assert.equal(ans.status, 200, JSON.stringify(ans.json));
    assert.equal(ans.json.question.status, 'answered');
    assert.equal((await pub()).answer, 'มีครับ ไซซ์ S และ M');
    assert.equal(await bell(), 1);
    await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: 'มีครับ ไซซ์ S, M และ L' } });   // an edit: no second note
    assert.equal(await bell(), 1);
    const [audit] = await worker`select action from sys.audit_log where entity_id = ${id} order by created_at desc limit 1`;
    assert.equal(audit.action, 'question.answer');
    assert.equal((await call(path, { token: demo, shop: nimman, method: 'PUT', body: { body: '' } })).json.question.status, 'open');   // back to waiting
    assert.equal(await pub(), undefined);

    /* three open questions per shop at a time */
    const more = [await ask(other, 'ส่งรถที่โรงแรมได้ไหมครับ'), await ask(other, 'มีที่วางมือถือไหมครับ')];
    assert.ok(more.every((x) => x.status === 201));
    assert.equal((await ask(other, 'ข้อที่สี่ครับ ถามได้ไหม')).json.error, 'too_many_questions');
    /* hidden: not public, and no longer counts as waiting */
    for (const x of [id, ...more.map((m) => m.json.question.id)]) {
      const h = await call(`/partner/questions/${x}/answer`, { token: demo, shop: nimman, method: 'PUT', body: { hide: true } });
      assert.equal(h.json.question.status, 'hidden');
    }
    assert.equal(await pub(), undefined);
  });

  it('the bell: my own booking, replies from the shop (one row per conversation), marking read', async () => {
    await call('/me/notifications/read', { token: other, method: 'POST', body: {} });   // start from a read bell
    const b = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Leon', lastName: 'M', email: 'reviewer1@example.com', phone: '+66800000001', countryCode: 'DE', licenceType: 'idp' } } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    let bell = (await call('/me/notifications', { token: other })).json;
    const mine = bell.items.find((n) => n.link === `#/trips/${b.json.booking.refNo}`);
    assert.ok(mine && /ยืนยันการจอง/.test(mine.title), JSON.stringify(bell.items[0]));
    const unread0 = bell.unread;

    const w = await call('/me/threads', { token: other, method: 'POST', body: { shop: 'nimman-wheels', booking: b.json.booking.refNo, body: 'รับรถกี่โมง' } });
    await call(`/partner/threads/${w.json.threadId}/messages`, { token: demo, shop: nimman, method: 'POST', body: { body: 'สิบโมงครับ' } });
    await call(`/partner/threads/${w.json.threadId}/messages`, { token: demo, shop: nimman, method: 'POST', body: { body: 'มีหมวกให้สองใบ' } });
    bell = (await call('/me/notifications', { token: other })).json;
    const replies = bell.items.filter((n) => n.kind === 'message' && n.link === '#/messages/nimman-wheels' && !n.readAt);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].body, 'มีหมวกให้สองใบ');
    assert.equal(bell.unread, unread0 + 1);

    /* a shop can only reach its own customers; a traveller cannot use it at all */
    const [me] = await worker`select id from core.users where email = 'reviewer1@example.com'`;
    await assert.rejects(withCtx(sql, { userId: me.id }, (tx) => tx`select core.notify_customer(${booking.id}, null, 'booking', 'x', 'y')`), (e) => e.code === '42501');

    assert.equal((await call('/me/notifications/read', { token: other, method: 'POST', body: { ids: [mine.id] } })).json.marked, 1);
    assert.equal((await call('/me/notifications', { token: other })).json.unread, unread0);
    await call('/me/notifications/read', { token: other, method: 'POST', body: {} });
    assert.equal((await call('/me/notifications', { token: other })).json.unread, 0);
    await call(`/bookings/${b.json.booking.refNo}/cancel`, { token: other, method: 'POST', body: {} });
  });

  it('reminders: the day before pick-up, once; a review request only to those who want it', async () => {
    const b = await call('/bookings', { token: other, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Leon', lastName: 'M', email: 'reviewer1@example.com', phone: '+66800000001', countryCode: 'DE', licenceType: 'idp' } } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    const id = b.json.booking.id;
    /* moved to tomorrow by hand below: its days go back on sale first, as booking.change_dates would do */
    await worker`update shop.inventory_days d set units_sold = greatest(0, d.units_sold - i.quantity)
      from booking.booking_items i join booking.bookings b on b.id = i.booking_id
      where i.booking_id = ${id} and d.fleet_line_id = i.fleet_line_id and d.day in (select booking.rental_dates(b.pick_at, b.rental_days))`;
    await worker`update booking.bookings set pick_at = now() + interval '20 hours', return_at = now() + interval '68 hours', created_at = now() - interval '3 days' where id = ${id}`;
    const r = createReminders({ worker, log: { error: () => {} } });
    await r.runOnce();
    const sent = () => worker`select event_type from sys.outbox where aggregate_id = ${id} and event_type like 'email.booking_reminder%' or (aggregate_id = ${id} and event_type = 'email.review_request')`;
    assert.deepEqual((await sent()).map((x) => x.eventType), ['email.booking_reminder_pickup']);
    await r.runOnce();
    assert.equal((await sent()).length, 1);   // once
    const bell = (await call('/me/notifications', { token: other })).json.items;
    assert.ok(bell.some((n) => n.link === `#/trips/${b.json.booking.refNo}` && /(วันนี้|พรุ่งนี้)รับรถ/.test(n.title)));   // 20 hours ahead is today just after midnight

    /* turned off: marked done, no email */
    await call('/me/profile', { token: other, method: 'PATCH', body: { emailReviewRequests: false } });
    await worker`update booking.bookings set status = 'returned', picked_up_at = now() - interval '3 days', returned_at = now() - interval '1 day' where id = ${id}`;
    await r.runOnce();
    assert.equal((await sent()).length, 1);
    assert.ok((await worker`select review_asked_at from booking.bookings where id = ${id}`)[0].reviewAskedAt);
    await call('/me/profile', { token: other, method: 'PATCH', body: { emailReviewRequests: true } });
  });

  it('my account: details and email preferences, a copy of my data, closing the account', async () => {
    const got = await call('/me/profile', { token: other });
    assert.equal(got.status, 200);
    assert.equal(got.json.profile.emailReminders, true);
    const put = await call('/me/profile', { token: other, method: 'PATCH', body: { firstName: 'Leon', licenceType: 'idp', emailReminders: false, language: 'en' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal(put.json.profile.licenceType, 'idp');
    assert.equal(put.json.profile.emailReminders, false);
    assert.equal((await call('/me/profile', { token: other, method: 'PATCH', body: { email: 'x@example.com' } })).status, 422);   // not here
    assert.equal((await call('/me', { token: other })).json.user.licenceType, 'idp');
    await call('/me/profile', { token: other, method: 'PATCH', body: { emailReminders: true, language: 'th' } });

    const dump = await call('/me/export', { token: demo });
    assert.equal(dump.status, 200);
    assert.equal(dump.json.profile.email, 'demo@example.com');
    assert.ok(dump.json.bookings.length > 0);
    assert.equal((await call('/me/export')).status, 401);

    /* closing: not while a booking is still on, not while working for a shop */
    const nope = await call('/me/delete', { token: demo, method: 'POST', body: { confirm: 'DELETE' } });
    assert.equal(nope.status, 409);
    assert.ok(['active_bookings', 'shop_member'].includes(nope.json.error));
    const email = `close-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ปิดบัญชี', 'Close')`;
    const t = await login(email);
    assert.equal((await call('/me/delete', { token: t, method: 'POST', body: {} })).status, 422);   // must say DELETE
    const bye = await call('/me/delete', { token: t, method: 'POST', body: { confirm: 'DELETE' } });
    assert.equal(bye.status, 200, JSON.stringify(bye.json));
    assert.equal((await call('/me', { token: t })).json.user, null);   // signed out everywhere
    const [gone] = await worker`select email, first_name, archived_at from core.users where email like 'deleted-%' order by archived_at desc limit 1`;
    assert.ok(gone.archivedAt);
    assert.equal(gone.firstName, null);
    assert.equal((await worker`select count(*)::int as n from auth."user" where email = ${email}`)[0].n, 0);
  });

  /* ---------- the back office (server/admin/): its own server and database role ---------- */
  /* a shop's own photos (0015): cleaned on the way in, in order, the first is the cover; only its own staff */
  const upload = async (token, shop, bytes, name = 'p.jpg') => {
    const fd = new FormData(); fd.append('file', new Blob([bytes], { type: 'image/jpeg' }), name);
    const res = await app.request('/api/partner/photos', { method: 'POST', body: fd, headers: { authorization: `Bearer ${token}`, 'x-shop-id': shop } });
    return { status: res.status, json: await res.json() };
  };
  it('lets a shop add, order and remove its photos, with the metadata stripped', async () => {
    assert.equal((await upload(demo, nimman, Buffer.from('not a picture'))).json.error, 'not_an_image');
    assert.equal((await upload(demo, nimman, await jpeg(300, 300))).json.error, 'image_too_small');
    assert.equal((await upload(other, nimman, await jpeg(800, 600))).status, 403);
    const big = await jpeg(3000, 2000, '#a37');
    const up = await upload(demo, nimman, big);
    assert.equal(up.status, 201, JSON.stringify(up.json));
    const p = up.json.photo;
    assert.deepEqual([p.width, p.height], [1600, 1067]);
    assert.match(p.src, new RegExp(`^/uploads/shops/${nimman}/[0-9a-f-]{36}\\.jpg$`));
    try {
      const served = await app.request(p.src);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('content-type'), 'image/jpeg');
      const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
      assert.equal(meta.exif, undefined);                                    // nothing of the original file's data
      assert.equal((await upload(demo, nimman, big)).json.error, 'duplicate_photo');
      assert.equal((await readdir(join(uploads, 'shops', nimman))).length, 1);   // the refused copy is not kept
      assert.equal((await app.request('/uploads/shops/../../etc/passwd')).status, 404);

      const P = (path, init = {}) => call(`/partner${path}`, { token: demo, shop: nimman, ...init });
      const ids = (await P('/photos')).json.photos.map((x) => x.id);
      const order = [p.id, ...ids.filter((x) => x !== p.id)];
      assert.equal((await P('/photos/order', { method: 'PUT', body: { ids: order.slice(1) } })).json.error, 'photos_changed');
      assert.deepEqual((await P('/photos/order', { method: 'PUT', body: { ids: order } })).json.photos.map((x) => x.id), order);
      assert.equal((await call('/shops/nimman-wheels')).json.photos[0].src, p.src);   // the cover now
      assert.equal((await P(`/photos/${p.id}`, { method: 'PATCH', body: { caption: 'หน้าร้าน' } })).status, 200);
      assert.equal((await P('/photos/order', { method: 'PUT', body: { ids } })).status, 200);   // as it was
    } finally {
      assert.equal((await call(`/partner/photos/${p.id}`, { token: demo, shop: nimman, method: 'DELETE' })).status, 200);
    }
    assert.equal((await readdir(join(uploads, 'shops', nimman))).length, 0);      // the file goes with the last use
    assert.ok(!(await call('/shops/nimman-wheels')).json.photos.some((x) => x.src === p.src));
  });

  describe('back office', { skip: !process.env.DATABASE_ADMIN_URL && 'set DATABASE_ADMIN_URL' }, () => {
    let adminDb, admin, strict, staff;
    const SECRET = 'test-secret-'.padEnd(40, 'x');
    const adm = async (path, { token, app: a = admin, ...init } = {}) => {
      const res = await a.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
      return { status: res.status, json: await res.json() };
    };
    before(async () => {
      adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
      admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
      strict = createAdminApp({ db: adminDb, secret: SECRET, devLogin: false, log: { error: () => {} } });   // production: passkey only
      staff = await login('admin@example.com');
    });
    /* shops a test approves: the back office archives them (as it would a real one), and no app role may delete a shop,
       so at the end the database owner removes them for good; otherwise each run leaves one more behind. The owner is
       DATABASE_OWNER_URL, or postgres on a local database (scripts/db/local-db.sh signs in without a password). */
    const madeShops = [];
    const ownerUrl = () => {
      if (process.env.DATABASE_OWNER_URL) return process.env.DATABASE_OWNER_URL;
      const u = new URL(process.env.DATABASE_URL);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
      u.username = 'postgres'; u.password = '';
      return u.href;
    };
    after(async () => {
      await adminDb?.end();
      const url = madeShops.length && ownerUrl();
      if (!url) return;
      const owner = connect(url, { max: 1 });
      try {
        await owner.begin(async (tx) => {
          const ids = (await tx`select id from shop.shops where id = any(${madeShops}::uuid[]) and archived_at is not null
            and not exists (select 1 from booking.bookings b where b.shop_id = shops.id)`).map((r) => r.id);
          if (!ids.length) return;
          for (const t of ['shop.inventory_days', 'shop.rate_plans', 'shop.fleet_lines', 'shop.shop_members', 'shop.applications', 'msg.quick_replies', 'shop.shop_rules', 'sys.audit_log', 'core.notifications']) {
            await tx`delete from ${tx(t)} where shop_id = any(${ids}::uuid[])`;
          }
          await tx`delete from shop.shops where id = any(${ids}::uuid[])`;
        });
      } finally { await owner.end(); }
    });

    it('lets in only the team, signed in with a passkey or a code plus the app', async () => {
      assert.equal((await adm('/me')).json.error, 'not_signed_in');
      assert.equal((await adm('/me', { token: other })).json.error, 'not_staff');
      assert.equal((await adm('/me', { token: demo })).status, 403);   // a shop owner is not the platform's team
      const me = await adm('/me', { token: staff });
      assert.equal(me.status, 200);
      assert.equal(me.json.role, 'admin');
      assert.equal(me.json.signInMethod, 'dev');
      const strictly = await adm('/me', { token: staff, app: strict });   // a sample sign-in is not a passkey
      assert.equal(strictly.status, 403);
      assert.equal(strictly.json.error, 'strong_sign_in_required');
      const o = await adm('/overview', { token: staff });
      assert.equal(o.status, 200);
      assert.ok(o.json.counts.shopsActive >= 10);
      /* the customer API has no back office */
      assert.equal((await call('/admin/overview', { token: staff })).status, 404);
    });

    it('QA M9 L7 · support may not approve a shop\'s payout account, an application or open a shop; an admin needs a sign-in from the last 10 minutes', async () => {
      const support = await login('support@example.com');
      const id = '00000000-0000-4000-8000-000000000000';
      for (const part of ['identity', 'vat', 'payout']) assert.equal((await adm(`/shops/${id}/business/review`, { token: support, method: 'PUT', body: { part, decision: 'approve', note: 'ดูเอกสารแล้ว', version: 1 } })).json.error, 'admin_only', part);
      assert.equal((await adm(`/applications/${id}`, { token: support, method: 'PUT', body: { status: 'approved' } })).json.error, 'admin_only');
      assert.equal((await adm(`/shops/${id}/open`, { token: support, method: 'PUT', body: { reason: 'โทรคุยกับเจ้าของแล้ว' } })).json.error, 'admin_only');
      assert.equal((await adm(`/shops/${id}/business/review`, { token: support, method: 'PUT', body: { part: 'payout', decision: 'reject', note: 'สมุดบัญชีไม่ชัด', version: 1 } })).json.error, 'not_found');   // sending back stays theirs
      /* an admin whose sign-in is older than 10 minutes is asked again; reading is not */
      const old = await login('admin@example.com');
      await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]}`;
      const r = await adm(`/shops/${id}/open`, { token: old, method: 'PUT', body: { reason: 'โทรคุยกับเจ้าของแล้ว' } });
      assert.deepEqual([r.status, r.json.error], [403, 'reauth_required']);
      assert.equal((await adm('/staff', { token: old })).status, 200);
      assert.equal((await adm('/staff', { token: old, method: 'POST', body: { email: 'nobody@example.test', role: 'support' } })).json.error, 'reauth_required');
      assert.equal((await adm(`/shops/${id}/open`, { token: staff, method: 'PUT', body: { reason: 'โทรคุยกับเจ้าของแล้ว' } })).json.error, 'not_found');   // fresh: on to the shop
    });

    it('QA audit M3 L4 · money settings, a shop\'s commission, waiving a fee and blocking a customer ask for a recent sign-in', async () => {
      const old = await login('admin@example.com');
      await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]}`;
      const id = '00000000-0000-4000-8000-000000000000', reason = 'ทดสอบการยืนยันตัวตนซ้ำ';
      const [rate] = await worker`select row_version from sys.settings where key = 'commission.rate'`;
      assert.equal((await adm('/settings/commission.rate', { token: old, method: 'PUT', body: { value: 0.11, rowVersion: rate.rowVersion, reason } })).json.error, 'reauth_required');
      assert.equal((await adm('/settings', { token: old, method: 'PUT', body: { reason, changes: [{ key: 'insurance.small_per_day', value: 5000, rowVersion: 1 }] } })).json.error, 'reauth_required');
      assert.equal((await adm(`/shops/${id}/commission`, { token: old, method: 'PUT', body: { rate: 0.01, reason } })).json.error, 'reauth_required');
      assert.equal((await adm(`/shops/${id}/commission-deals`, { token: old, method: 'POST', body: {} })).json.error, 'reauth_required');
      assert.equal((await adm(`/customers/${id}/block`, { token: old, method: 'POST', body: { reason } })).json.error, 'reauth_required');
      /* what reaches a price, a fee, a deposit or an invoice by another road (FIX-11), one at a time and in one go */
      const { settingNeedsFresh } = await import('../admin/master.js');
      const all = await worker`select key, value, row_version from sys.settings where archived_at is null order by key`;
      const asks = all.filter((s) => settingNeedsFresh(s.key)).map((s) => s.key);
      assert.deepEqual(all.filter((s) => !settingNeedsFresh(s.key)).map((s) => s.key.replace(/\..*/, '')).filter((g, i, a) => a.indexOf(g) === i).sort(), ['admin', 'booking', 'legal', 'new_shop', 'reminder', 'review', 'seo', 'shop_closing', 'site', 'support']);
      for (const key of ['booking.late_day_minutes', 'new_shop.deposit', 'new_shop.free_cancel_hours', 'company.name', 'company.reg_no', 'company.address']) assert.ok(asks.includes(key), key);
      for (const s of all.filter((x) => asks.includes(x.key))) {
        const body = { value: s.value, rowVersion: s.rowVersion, reason };
        assert.deepEqual([s.key, (await adm(`/settings/${s.key}`, { token: old, method: 'PUT', body })).json.error], [s.key, 'reauth_required']);
        assert.equal((await adm('/settings', { token: old, method: 'PUT', body: { reason, changes: [{ key: s.key, value: s.value, rowVersion: s.rowVersion }] } })).json.error, 'reauth_required', s.key);
      }
      /* the same changes from a new sign-in go through, and back */
      for (const [key, next] of [['booking.late_day_minutes', 90], ['company.reg_no', '0105500000000']]) {
        const was = all.find((s) => s.key === key), put = (value, rowVersion) => adm(`/settings/${key}`, { token: staff, method: 'PUT', body: { value, rowVersion, reason } });
        const r = await put(next, was.rowVersion);
        assert.equal(r.status, 200, `${key} ${JSON.stringify(r.json)}`);
        assert.equal((await put(was.value, r.json.setting.rowVersion)).status, 200, key);
      }
      /* a setting that is not money is not asked again (the reason is too short: it got past the sign-in check) */
      const [days] = await worker`select row_version from sys.settings where key = 'review.days'`;
      assert.notEqual((await adm('/settings/review.days', { token: old, method: 'PUT', body: { value: 31, rowVersion: days.rowVersion, reason: 'x' } })).json.error, 'reauth_required');
    });

    it('cannot touch money, or a booking\'s price, dates or bikes (it may only cancel or mark a no-show, 0057)', async () => {
      await assert.rejects(adminDb`select 1 from pay.payments limit 1`, { code: '42501' });
      await assert.rejects(adminDb`select 1 from pay.payouts limit 1`, { code: '42501' });
      await assert.rejects(adminDb`update booking.bookings set total_amount = total_amount where false`, { code: '42501' });
      await assert.rejects(adminDb`update booking.bookings set pick_at = pick_at where false`, { code: '42501' });
      await assert.rejects(adminDb`update booking.booking_items set quantity = quantity where false`, { code: '42501' });
      await assert.rejects(adminDb`update core.users set email = email where false`, { code: '42501' });
    });

    it('on its own address (ADMIN_URL), takes only sessions signed in there (0040)', async () => {
      const ADMIN = 'http://admin.localhost:5192';
      const own = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, adminUrl: ADMIN, log: { error: () => {} } });
      const env = { ADMIN_URL: ADMIN, PASSKEY_RP_ID: 'localhost' };
      assert.throws(() => createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, env: { ADMIN_URL: 'https://admin.other.test' } }), /PASSKEY_RP_ID/);
      const auth2 = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, env, log: { info: () => {} } });
      try {
        const signIn = async (origin) => {
          const res = await auth2.handler(new Request('http://localhost:5192/api/auth/dev/sign-in', { method: 'POST',
            headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email: 'admin@example.com' }) }));
          return (await res.json()).token;
        };
        const site = await signIn('http://localhost:5192'), here = await signIn(ADMIN);
        const [a, b] = await worker`select "signInApp" as app from auth.session where token in (${site}, ${here}) order by token = ${here}`;
        assert.deepEqual([a.app, b.app], ['site', 'admin']);
        assert.deepEqual(await adm('/me', { token: site, app: own }), { status: 403, json: { error: 'admin_sign_in_required' } });
        assert.equal((await adm('/me', { token: staff, app: own })).status, 403);   // the sample sign-in has no Origin: not the back office's
        const me = await adm('/me', { token: here, app: own });
        assert.deepEqual([me.status, me.json.role], [200, 'admin']);
        assert.equal((await adm('/me', { token: site })).status, 200);   // without ADMIN_URL: one site, as before
        /* a change sent with the session cookie from a page of the main site is refused; from the back office's own page it goes */
        const signed = `${here}.${createHmac('sha256', SECRET).update(here).digest('base64')}`;   // as Better Auth signs its cookie
        const cookie = { cookie: `chounngang.session_token=${encodeURIComponent(signed)}` };
        const put = (origin) => own.request('/api/admin/settings/x', { method: 'PUT', headers: { ...cookie, origin, 'content-type': 'application/json' }, body: '{}' });
        assert.deepEqual(await (await put('https://www.example.test')).json(), { error: 'bad_origin' });   // (any localhost page passes on a test machine)
        const ok = await put(ADMIN);
        assert.ok(![401, 403].includes(ok.status), `${ok.status} ${JSON.stringify(await ok.json())}`);
      } finally {
        await auth2.close?.();
      }
    });

    it('a back office session lasts 12 hours from signing in (ADMIN_SESSION_HOURS), then needs a new sign-in; the site keeps it', async () => {
      const t = await login('support@example.com');
      const me = await adm('/me', { token: t });
      assert.equal(me.status, 200);
      const ends = new Date(me.json.sessionEndsAt).getTime();
      assert.ok(Math.abs(ends - (Date.now() + 12 * 3600e3)) < 60e3, 'ends 12 hours after signing in');
      await worker`update auth.session set "createdAt" = now() - interval '12 hours 1 minute' where token = ${t.split('.')[0]}`;
      const old = await adm('/me', { token: t });
      assert.deepEqual([old.status, old.json.error, old.json.hours], [401, 'admin_session_expired', 12]);
      assert.equal((await adm('/me', { token: t, app: strict })).json.error, 'admin_session_expired');   // checked before the passkey rule too
      assert.equal((await call('/me', { token: t })).json.user?.email, 'support@example.com');   // the same session still opens the customer site
      const short = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, sessionHours: 24, log: { error: () => {} } });
      assert.equal((await adm('/me', { token: t, app: short })).status, 200);   // a longer ADMIN_SESSION_HOURS lets it in
      assert.equal((await adm('/me', { token: await login('support@example.com') })).status, 200);   // signing in again: in
    });

    /* two-step sign-in (0043): an email code, then a number from an authenticator app. The number is made here the way
       the app makes it (RFC 6238: HMAC-SHA1 over 30-second steps of the base32 secret in the QR code's otpauth:// link) */
    const totp = (uri, step = 0) => {
      const b32 = new URL(uri).searchParams.get('secret').replace(/=+$/, '');
      let bits = '';
      for (const ch of b32.toUpperCase()) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0');
      const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
      const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30e3) + step));
      const h = createHmac('sha1', key).update(counter).digest(), o = h[19] & 15;
      return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
    };
    /* the browser's way: cookies kept between requests (the second step lives in a signed cookie, not the response) */
    const browser = () => {
      const jar = new Map();
      const send = async (path, body, extra = {}) => {
        const res = await app.request(`/api${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
          headers: { 'content-type': 'application/json', origin: 'http://localhost:5192', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...extra } });
        for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'), i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/max-age=0/i.test(c) || !v) jar.delete(k); else jar.set(k, v); }
        return { status: res.status, json: await res.json().catch(() => null), token: res.headers.get('set-auth-token') };
      };
      const codeSignIn = async (email) => {
        /* one code a minute per address (better-auth.js): the codes asked for earlier in this test count as long ago */
        await worker`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code' and lower(payload->>'to') = lower(${email})`;
        await send('/auth/email-otp/send-verification-otp', { email, type: 'sign-in' });
        const { json } = await send(`/dev/last-code?email=${encodeURIComponent(email)}`);
        return send('/auth/sign-in/email-otp', { email, otp: json.code });
      };
      return { send, codeSignIn, jar };
    };
    const methodOf = async (token) => (await worker`select "signInMethod" as m from auth.session where token = ${token}`)[0]?.m;
    const sessionToken = (b) => decodeURIComponent(b.jar.get('chounngang.session_token') || '').split('.')[0] || null;
    /** the app's next number: each works once (0131), so as if the 30 seconds of the last one had gone by */
    const next30 = async (uri) => { await worker`update auth."twoFactor" set "lastUsedStep" = null`; return totp(uri); };
    const offTwoStep = (email) => worker`with u as (select a.id from auth."user" a where a.email = ${email})
      , d as (delete from auth."twoFactor" t using u where t."userId" = u.id) update auth."user" a set "twoFactorEnabled" = false from u where a.id = u.id`;

    it('two-step sign-in: anyone turns it on; then an email code needs the app (or a backup code); the back office takes it, a code alone not', async () => {
      const EMAIL = 'support@example.com';
      const [u] = await worker`select id from core.users where email = ${EMAIL}`;
      const since = new Date();
      const [{ last }] = await worker`select coalesce(max(id), 0) as last from sys.outbox`;
      await offTwoStep(EMAIL);
      try {
        /* off: an email code signs in at once, as before, and is not enough for the back office */
        const plain = browser();
        const first = await plain.codeSignIn(EMAIL);
        assert.equal(first.status, 200, JSON.stringify(first.json));
        assert.equal(first.json.twoFactorRedirect, undefined);
        const codeOnly = sessionToken(plain);
        assert.equal(await methodOf(codeOnly), 'email');
        assert.deepEqual(await adm('/me', { token: codeOnly, app: strict }), { status: 403, json: { error: 'strong_sign_in_required', method: 'email' } });

        /* turning it on: no password here, so none is asked; it is on only once the app's first number is right */
        const on = await plain.send('/auth/two-factor/enable', {});
        assert.equal(on.status, 200, JSON.stringify(on.json));
        assert.match(on.json.totpURI, /^otpauth:\/\/totp\//);
        assert.equal(on.json.backupCodes.length, 10);
        assert.equal((await worker`select "twoFactorEnabled" as on from auth."user" where id = ${u.id}`)[0].on, false);
        assert.equal((await plain.send('/auth/two-factor/verify-totp', { code: '000000' === totp(on.json.totpURI) ? '111111' : '000000' })).status, 401);
        const ok = await plain.send('/auth/two-factor/verify-totp', { code: await next30(on.json.totpURI) });
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
        assert.equal((await worker`select "twoFactorEnabled" as on from auth."user" where id = ${u.id}`)[0].on, true);
        /* turning it on swaps the session, which keeps the way it was signed in: setting up the app is not a sign-in with it */
        const swapped = sessionToken(plain);
        assert.notEqual(swapped, codeOnly);
        assert.equal(await methodOf(swapped), 'email');
        assert.equal((await adm('/me', { token: swapped, app: strict })).json.error, 'strong_sign_in_required');
        /* a team member: the change is in the team's history and emailed */
        const [log] = await worker`select action, reason from sys.audit_log where entity_type = 'core.platform_staff' and entity_id = ${u.id} and created_at >= ${since} order by id desc limit 1`;
        assert.equal(log?.action, 'staff.two_factor_on');
        const [mail] = await worker`select payload from sys.outbox where id > ${last} and event_type = 'email.staff_two_factor'`;
        assert.deepEqual([mail?.payload.to, mail?.payload.on], [EMAIL, true]);

        /* on: the email code alone makes no session, only the second step */
        const next = browser();
        const step = await next.codeSignIn(EMAIL);
        assert.equal(step.json.twoFactorRedirect, true, JSON.stringify(step.json));
        assert.deepEqual(step.json.twoFactorMethods, ['totp']);
        assert.equal(sessionToken(next), null);
        assert.equal((await next.send('/auth/two-factor/verify-totp', { code: '12345' })).status, 401);   // a wrong number: no session
        const done = await next.send('/auth/two-factor/verify-totp', { code: await next30(on.json.totpURI), trustDevice: true });
        assert.equal(done.status, 200, JSON.stringify(done.json));
        const strong = sessionToken(next);
        assert.equal(await methodOf(strong), 'totp');
        const me = await adm('/me', { token: strong, app: strict });   // production rules: the back office takes it
        assert.deepEqual([me.status, me.json.signInMethod], [200, 'totp']);
        /* risky work: never by a code alone, however new; by code and app while the sign-in is new, and again after it is asked for (src/reauth.js) */
        const risky = async (token) => (await adm(`/customers/${u.id}/block`, { token, app: strict, method: 'POST', body: { reason: 'ลองยืนยันตัว' } })).json.error;
        const single = browser(); await worker`update auth."user" set "twoFactorEnabled" = false where id = ${u.id}`;
        assert.equal((await single.codeSignIn(EMAIL)).status, 200); await worker`update auth."user" set "twoFactorEnabled" = true where id = ${u.id}`;
        assert.equal(await risky(sessionToken(single)), 'strong_sign_in_required');
        assert.notEqual(await risky(strong), 'reauth_required');
        await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${strong}`; assert.equal(await risky(strong), 'reauth_required');
        await next.codeSignIn(EMAIL); assert.equal((await next.send('/auth/two-factor/verify-totp', { code: await next30(on.json.totpURI) })).status, 200);
        assert.ok(!['reauth_required', 'strong_sign_in_required'].includes(await risky(sessionToken(next))));

        /* "remember this device" does not skip the app for the team: the next code sign-in on this browser asks again */
        assert.ok([...next.jar.keys()].some((k) => /trust_device/.test(k)), 'the device was remembered');
        await next.send('/auth/sign-out', {});
        assert.equal((await next.codeSignIn(EMAIL)).json.twoFactorRedirect, true);

        /* a backup code instead of the app, once */
        const lost = browser();
        await lost.codeSignIn(EMAIL);
        const backup = await lost.send('/auth/two-factor/verify-backup-code', { code: on.json.backupCodes[0] });
        assert.equal(backup.status, 200, JSON.stringify(backup.json));
        assert.equal(await methodOf(sessionToken(lost)), 'backup_code');
        const again = browser();
        await again.codeSignIn(EMAIL);
        assert.equal((await again.send('/auth/two-factor/verify-backup-code', { code: on.json.backupCodes[0] })).status, 401);

        /* turning it off, or new backup codes, needs a sign-in the back office takes: a code-only session cannot */
        const blocked = await plain.send('/auth/two-factor/disable', {});
        assert.deepEqual([blocked.status, blocked.json.code], [403, 'PASSKEY_SESSION_REQUIRED']);
        assert.equal((await plain.send('/auth/two-factor/generate-backup-codes', {})).status, 403);
        /* signed in with a backup code: allowed, but never the last way in (0130). With a passkey beside it, it goes */
        const last1 = await lost.send('/auth/two-factor/disable', {});
        assert.deepEqual([last1.status, last1.json.code], [409, 'LAST_SIGN_IN_METHOD']);
        await worker`insert into auth.passkey (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt") values ('beside-the-app', 'test', 'x', ${u.id}, 'beside-the-app', 0, 'singleDevice', false, now())`;
        const off = await lost.send('/auth/two-factor/disable', {});
        assert.equal(off.status, 200, JSON.stringify(off.json));
        assert.equal((await worker`select "twoFactorEnabled" as on from auth."user" where id = ${u.id}`)[0].on, false);
        const [offLog] = await worker`select action from sys.audit_log where entity_type = 'core.platform_staff' and entity_id = ${u.id} and created_at >= ${since} order by id desc limit 1`;
        assert.equal(offLog?.action, 'staff.two_factor_off');
      } finally {
        await worker`delete from auth.passkey where id = 'beside-the-app'`;
        await offTwoStep(EMAIL);
      }
    });

    it('a customer (not on the team) keeps "remember this device", and Google sessions are told apart from LINE', async () => {
      const EMAIL = 'reviewer3@example.com';
      await offTwoStep(EMAIL);
      try {
        const b = browser();
        await b.codeSignIn(EMAIL);
        const on = await b.send('/auth/two-factor/enable', {});
        assert.equal((await b.send('/auth/two-factor/verify-totp', { code: await next30(on.json.totpURI) })).status, 200);
        const c = browser();
        assert.equal((await c.codeSignIn(EMAIL)).json.twoFactorRedirect, true);
        assert.equal((await c.send('/auth/two-factor/verify-totp', { code: await next30(on.json.totpURI), trustDevice: true })).status, 200);
        await c.send('/auth/sign-out', {});
        const remembered = await c.codeSignIn(EMAIL);   // remembered for 30 days: straight in
        assert.equal(remembered.json.twoFactorRedirect, undefined, JSON.stringify(remembered.json));
        assert.equal(await methodOf(sessionToken(c)), 'email');
      } finally {
        await offTwoStep(EMAIL);
      }
      const { signInMethodOf } = await import('../better-auth.js');
      assert.equal(signInMethodOf('/callback/:id', { params: { id: 'google' } }), 'google');
      assert.equal(signInMethodOf('/callback/:id', { params: { id: 'line' } }), 'line');
      assert.equal(signInMethodOf('/sign-in/social', { body: { provider: 'google' } }), 'google');
      assert.equal(signInMethodOf('/two-factor/verify-totp'), 'totp');
      assert.equal(signInMethodOf('/sign-in/email-otp'), 'email');
    });

    it('a team member who has a passkey adds or removes one only from a passkey sign-in; each change is in the history and emailed', async () => {
      const t = await login('support@example.com');
      const [u] = await worker`select id from core.users where email = 'support@example.com'`;
      const [o] = await worker`select id from core.users where email = 'reviewer1@example.com'`;
      const KEY = `test-passkey-${Date.now()}`, OTHER = `${KEY}-other`, LAST = `${KEY}-last`;
      const key = (id, userId) => worker`insert into auth.passkey (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt")
                                         values (${id}, 'test', 'x', ${userId}, ${id}, 0, 'singleDevice', false, now())`;
      const options = (token) => call('/auth/passkey/generate-register-options', { token });
      const remove = (token, id) => call('/auth/passkey/delete-passkey', { method: 'POST', token, body: { id } });
      const [{ last }] = await worker`select coalesce(max(id), 0) as last from sys.outbox`;
      const since = new Date();
      try {
        const first = await options(t);   // no passkey yet: a new member's first one comes from a code sign-in
        assert.equal(first.status, 200, JSON.stringify(first.json));
        await key(KEY, u.id);
        const blocked = await options(t);   // now one exists: a code (here a sample) sign-in cannot add another…
        assert.equal(blocked.status, 403);
        assert.equal(blocked.json.code, 'PASSKEY_SESSION_REQUIRED');
        assert.equal((await remove(t, KEY)).status, 403);   // …nor remove it to start over
        await key(OTHER, o.id);   // someone not on the team keeps the usual way back in: a code sign-in, a new passkey
        assert.equal((await options(other)).status, 200);
        await worker`update auth.session set "signInMethod" = 'passkey' where token = ${t.split('.')[0]}`;
        const only = await remove(t, KEY);   // signed in with a passkey, but it is the last way in: it stays (0130)
        assert.deepEqual([only.status, only.json.code], [409, 'LAST_SIGN_IN_METHOD']);
        await key(LAST, u.id);
        const gone = await remove(t, KEY);   // one of two: allowed, and the team and the person hear about it
        assert.equal(gone.status, 200, JSON.stringify(gone.json));
        const [log] = await worker`select action, after, program_name from sys.audit_log where entity_type = 'core.platform_staff'
                                   and entity_id = ${u.id} and created_at >= ${since} order by id desc limit 1`;
        assert.deepEqual([log?.action, log?.after?.passkeys, log?.programName], ['staff.passkey_remove', 1, 'api:auth']);
        const [mail] = await worker`select payload from sys.outbox where id > ${last} and event_type = 'email.staff_passkey'`;
        assert.deepEqual([mail?.payload.to, mail?.payload.added], ['support@example.com', false]);
        const team = await adm('/audit?who=team', { token: staff });   // on the change history's team list
        assert.ok(team.json.entries.some((e) => e.action === 'staff.passkey_remove'));
      } finally {
        await worker`delete from auth.passkey where id in (${KEY}, ${OTHER}, ${LAST})`;
      }
    });

    it('the team page: admins add, change and remove people with a reason, never themselves; out means out at once (0041)', async () => {
      const EMAIL = 'reviewer2@example.com';
      const [u] = await adminDb`select id from core.users where email = ${EMAIL}`;
      const why = 'ทดสอบอัตโนมัติ หน้าทีมงาน';
      const [{ last }] = await worker`select coalesce(max(id), 0) as last from sys.outbox`;
      try {
        assert.equal((await adm('/staff', { token: staff, method: 'POST', body: { email: EMAIL, role: 'support', reason: 'x' } })).status, 422);   // a reason is required
        assert.deepEqual((await adm('/staff', { token: staff, method: 'POST', body: { email: 'nobody@example.com', role: 'support', reason: why } })).json, { error: 'no_account' });
        const made = await adm('/staff', { token: staff, method: 'POST', body: { email: ` ${EMAIL.toUpperCase()} `, role: 'support', note: 'กะเช้า', reason: why } });
        assert.deepEqual([made.status, made.json.member.role, made.json.member.note], [201, 'support', 'กะเช้า']);
        assert.deepEqual((await adm('/staff', { token: staff, method: 'POST', body: { email: EMAIL, role: 'admin', reason: why } })).json, { error: 'already_staff' });

        /* support reads the page, and nothing more */
        const sup = await login(EMAIL);
        const seen = await adm('/staff', { token: sup });
        assert.equal(seen.status, 200);
        const row = seen.json.staff.find((s) => s.userId === u.id);
        assert.deepEqual([row.role, row.archivedAt, typeof row.passkeys], ['support', null, 'number']);
        assert.ok(seen.json.staff.some((s) => s.email === 'admin@example.com' && s.role === 'admin'));
        assert.equal((await adm('/staff', { token: sup, method: 'POST', body: { email: 'reviewer3@example.com', role: 'support', reason: why } })).json.error, 'admin_only');

        /* never your own role; a stale page is refused; a change with nothing new too */
        const me = seen.json.staff.find((s) => s.email === 'admin@example.com');
        assert.deepEqual((await adm(`/staff/${me.userId}`, { token: staff, method: 'PUT', body: { role: 'support', note: null, reason: why, rowVersion: me.rowVersion } })).json, { error: 'self' });
        assert.equal((await adm(`/staff/${me.userId}`, { token: staff, method: 'DELETE', body: { reason: why, rowVersion: me.rowVersion } })).json.error, 'self');
        assert.equal((await adm(`/staff/${u.id}`, { token: staff, method: 'PUT', body: { role: 'admin', note: 'กะเช้า', reason: why, rowVersion: row.rowVersion + 5 } })).json.error, 'changed');
        const up = await adm(`/staff/${u.id}`, { token: staff, method: 'PUT', body: { role: 'admin', note: 'กะเช้า', reason: why, rowVersion: row.rowVersion } });
        assert.deepEqual([up.status, up.json.member.role], [200, 'admin']);
        assert.equal((await adm(`/staff/${u.id}`, { token: staff, method: 'PUT', body: { role: 'admin', note: 'กะเช้า', reason: why, rowVersion: up.json.member.rowVersion } })).json.error, 'unchanged');
        assert.equal((await adm('/me', { token: sup })).json.role, 'admin');

        /* removed: out of the back office on the next request, the row kept, every step in the history with its reason */
        const out = await adm(`/staff/${u.id}`, { token: staff, method: 'DELETE', body: { reason: why, rowVersion: up.json.member.rowVersion } });
        assert.ok(out.json.member.archivedAt);
        assert.deepEqual((await adm('/me', { token: sup })).json, { error: 'not_staff' });
        const { history } = (await adm('/staff', { token: staff })).json;
        const mine = history.filter((a) => a.userId === u.id).slice(0, 3).map((a) => [a.action, a.reason, a.actor]);
        assert.deepEqual(mine.map((m) => m[0]), ['staff.remove', 'staff.change', 'staff.add']);
        assert.ok(mine.every((m) => m[1] === why && m[2]));
        /* the person heard about each change of access by email, with the reason; the note-free role change too */
        const sent = await worker`select event_type, payload from sys.outbox where id > ${last} and aggregate_id = ${u.id} and event_type like 'email.staff_%' order by id`;
        assert.deepEqual(sent.map((m) => m.eventType), ['email.staff_added', 'email.staff_role_changed', 'email.staff_removed']);
        assert.deepEqual([sent[0].payload.to, sent[0].payload.role, sent[0].payload.note, sent[0].payload.by], [EMAIL, 'support', why, 'ทีมงาน KickRent']);
        assert.deepEqual([sent[1].payload.fromRole, sent[1].payload.role], ['support', 'admin']);
      } finally {
        await adminDb`update core.platform_staff set archived_at = now() where user_id = ${u.id} and archived_at is null`;   // never left on the team
      }
    });

    it('suspends a shop (gone from search and its page, with the reason in the history) and opens it again', async () => {
      const [shop] = await adminDb`select id, slug from shop.shops where slug = 'doi-bigbike'`;
      /* a member for the test (the sample shop has none): it sees the reason in its red bar (0039) and gets the bell */
      assert.equal((await adm(`/shops/${shop.id}/status`, { token: staff, method: 'PUT', body: { status: 'suspended', reason: 'x' } })).status, 422);   // a reason is required
      const [u] = await worker`select id from core.users where email = 'reviewer1@example.com'`;
      const [member] = await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${u.id}, 'staff')
                                      on conflict (shop_id, user_id) do update set archived_at = null, role = 'staff' returning id`;
      const mine = async () => (await call('/me', { token: other })).json.shops.find((s) => s.slug === shop.slug);
      const off = await adm(`/shops/${shop.id}/status`, { token: staff, method: 'PUT', body: { status: 'suspended', reason: 'ทดสอบอัตโนมัติ ระงับชั่วคราว' } });
      try {
        assert.equal(off.status, 200, JSON.stringify(off.json));
        assert.equal((await call(`/shops/${shop.slug}`)).status, 404);
        const list = await adm('/shops?status=suspended', { token: staff });
        assert.ok(list.json.shops.some((s) => s.slug === shop.slug));
        const [log] = await adminDb`select action, reason, risk, program_name from sys.audit_log where entity_id = ${shop.id} order by id desc limit 1`;
        assert.deepEqual([log.action, log.risk, log.programName], ['shop.suspend', 'risky', 'api:admin']);
        const s = await mine();
        assert.deepEqual([s.status, s.suspendedReason, typeof s.suspendedAt], ['suspended', 'ทดสอบอัตโนมัติ ระงับชั่วคราว', 'string']);
        const bell = await call('/partner/notifications', { token: other, shop: shop.id });
        assert.ok(bell.json.items.some((x) => x.title.endsWith('ถูกระงับชั่วคราว') && x.body === 'ทดสอบอัตโนมัติ ระงับชั่วคราว' && x.link === '/partner/#/overview'));
      } finally {
        const on = await adm(`/shops/${shop.id}/status`, { token: staff, method: 'PUT', body: { status: 'active', reason: 'ทดสอบอัตโนมัติ เปิดคืน' } });
        assert.equal(on.status, 200);
        const s = await mine().catch(() => null);
        await worker`update core.notifications set read_at = now() where shop_id = ${shop.id} and user_id = ${u.id} and read_at is null`;   // nobody deletes bell rows
        await worker`update shop.shop_members set archived_at = now() where id = ${member.id}`;   // out of the team again (rows are kept, not deleted)
        assert.deepEqual(s && [s.status, s.suspendedReason, s.suspendedAt], ['active', null, null]);   // open again: no reason left
      }
      assert.equal((await call(`/shops/${shop.slug}`)).status, 200);
    });

    it('hides a review (out of the shop’s score) and shows it again', async () => {
      const [r] = await adminDb`select r.id, r.shop_id from booking.reviews r where r.status = 'published' and r.body is not null order by r.created_at desc limit 1`;   // the newest: first in the hidden list once hidden (the sample data already hides over 100)
      const count = async () => (await adminDb`select review_count from shop.shops where id = ${r.shopId}`)[0].reviewCount;
      const n = await count();
      const hide = await adm(`/reviews/${r.id}/status`, { token: staff, method: 'PUT', body: { status: 'hidden', reason: 'ทดสอบอัตโนมัติ ซ่อนรีวิว' } });
      try {
        assert.equal(hide.status, 200, JSON.stringify(hide.json));
        assert.equal(await count(), n - 1);
        assert.ok((await adm('/reviews?filter=hidden&limit=100', { token: staff })).json.reviews.some((x) => x.id === r.id));
      } finally {
        await adm(`/reviews/${r.id}/status`, { token: staff, method: 'PUT', body: { status: 'published', reason: 'ทดสอบอัตโนมัติ แสดงคืน' } });
      }
      assert.equal(await count(), n);
    });

    it('takes a shop’s application from the customer site to the team', async () => {
      assert.equal((await call('/shop-applications', { method: 'POST', body: { shopName: 'ร้านทดสอบ', city: 'cnx', bikes: 5, phone: '0812345678' } })).status, 401);
      const email = `apply-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ผู้สมัครทดสอบ', 'Apply')`;
      const t = await login(email);
      const input = { shopName: 'ร้านทดสอบอัตโนมัติ', city: 'cnx', bikes: 5, phone: '0812345678' };
      assert.equal((await call('/shop-applications', { token: t, method: 'POST', body: { ...input, city: 'zzz' } })).status, 422);
      const sent = await call('/shop-applications', { token: t, method: 'POST', body: input });
      assert.equal(sent.status, 201, JSON.stringify(sent.json));
      const id = sent.json.application.id;
      try {
        assert.equal((await call('/shop-applications', { token: t, method: 'POST', body: input })).json.error, 'already_applied');
        assert.equal((await call('/me/shop-applications', { token: t })).json.applications.length, 1);
        assert.equal((await call('/me/shop-applications', { token: other })).json.applications.some((a) => a.id === id), false);   // one's own only
        const open = await adm('/applications?status=open&limit=100', { token: staff });
        assert.ok(open.json.applications.some((a) => a.id === id && a.applicantEmail === email));
        const done = await adm(`/applications/${id}`, { token: staff, method: 'PUT', body: { status: 'contacted', note: 'ทดสอบ โทรแล้ว' } });
        assert.equal(done.status, 200);
        assert.equal(done.json.application.status, 'contacted');
        const [row] = await adminDb`select verified_by, remark from shop.applications where id = ${id}`;
        assert.equal(row.remark, 'ทดสอบ โทรแล้ว');
        assert.ok(row.verifiedBy);
      } finally {
        assert.equal((await adm(`/applications/${id}`, { token: staff, method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ เอาออก' } })).status, 200);
      }
      assert.equal((await adm('/applications?status=all&limit=100', { token: staff })).json.applications.some((a) => a.id === id), false);
    });

    it('turns an approved application into a shop the owner sets up and the team opens', async () => {
      const email = `newshop-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ร้านใหม่ทดสอบ', 'New')`;
      const t = await login(email);
      const sent = await call('/shop-applications', { token: t, method: 'POST', body: { shopName: 'ร้านใหม่ทดสอบอัตโนมัติ', city: 'cnx', bikes: 3, phone: '0812223344' } });
      const ok = await adm(`/applications/${sent.json.application.id}`, { token: staff, method: 'PUT', body: { status: 'approved' } });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      const shop = ok.json.application.shopId;
      assert.ok(shop);
      madeShops.push(shop);
      try {
        assert.equal((await adm(`/applications/${sent.json.application.id}`, { token: staff, method: 'PUT', body: { status: 'rejected' } })).json.error, 'already_approved');
        const mine = await call('/partner/shops', { token: t });
        assert.equal(mine.json.shops[0].status, 'pending');
        assert.equal(mine.json.shops[0].role, 'owner');
        const P = (path, init = {}) => call(`/partner${path}`, { token: t, shop, ...init });

        /* setting it up */
        let st = await P('/setup');
        assert.equal(st.json.ready, false);
        assert.equal((await P('/setup/submit', { method: 'POST' })).json.error, 'not_ready');
        assert.equal((await call('/partner/setup', { token: other, shop })).status, 403);   // not their shop
        const profile = { nameTh: 'ร้านใหม่ทดสอบอัตโนมัติ', nameEn: `Auto Test Bikes ${Date.now() % 100000}`, areaName: 'นิมมาน', address: '1 ถนนทดสอบ ซอย 2',
          lat: 18.7991, lng: 98.9672, phone: '0812223344', openTime: '08:00', closeTime: '19:00', depositPerBike: 100000 };
        assert.equal((await P('/profile', { method: 'PUT', body: { ...profile, nameEn: 'ร้านภาษาไทย' } })).status, 422);
        assert.equal((await P('/profile', { method: 'PUT', body: { ...profile, closeTime: '07:00' } })).json.error, 'close_before_open');
        st = await P('/profile', { method: 'PUT', body: profile });
        assert.equal(st.status, 200, JSON.stringify(st.json));
        assert.match(st.json.shop.slug, /^auto-test-bikes-\d+$/);
        assert.deepEqual(st.json.steps.map((x) => x.done), [true, true, false]);
        assert.equal((await P('/fleet', { method: 'POST', body: { model: 'scoopy', units: 2, basePricePerDay: 25000 } })).status, 201);
        assert.equal((await P('/fleet', { method: 'POST', body: { model: 'scoopy', units: 2, basePricePerDay: 25000 } })).json.error, 'model_exists');
        const slug = st.json.shop.slug;
        assert.equal((await call(`/shops/${slug}`)).status, 404);   // not open yet

        /* the API role can change the shop's details, not its status */
        await assert.rejects(withCtx(sql, { userId: (await worker`select id from core.users where email = ${email}`)[0].id, shopId: shop },
          (tx) => tx`update shop.shops set status = 'active' where id = ${shop}`), { code: '42501' });

        /* sent, sent back with a note, sent again, opened */
        assert.ok((await P('/setup/submit', { method: 'POST' })).json.shop.openRequestedAt);
        assert.ok((await adm('/shops?status=pending&limit=100', { token: staff })).json.shops.some((s) => s.id === shop && s.openRequestedAt));
        assert.equal((await adm(`/shops/${shop}/return`, { token: staff, method: 'PUT', body: { note: 'ขอแก้ชื่อย่านให้ชัดขึ้น' } })).status, 200);
        st = await P('/setup');
        assert.equal(st.json.shop.reviewNote, 'ขอแก้ชื่อย่านให้ชัดขึ้น');
        assert.equal(st.json.shop.openRequestedAt, null);
        await P('/setup/submit', { method: 'POST' });
        const opened = await adm(`/shops/${shop}/open`, { token: staff, method: 'PUT', body: { reason: 'ทดสอบอัตโนมัติ ตรวจครบ' } });
        assert.equal(opened.status, 200, JSON.stringify(opened.json));
        const page = await call(`/shops/${slug}`);
        assert.equal(page.status, 200);
        assert.equal(page.json.shop.nameEn, profile.nameEn);
        assert.equal((await P('/profile', { method: 'PUT', body: profile })).json.error, 'shop_open');
        const mails = (await worker`select event_type from sys.outbox where payload->>'to' = ${email} order by id`).map((r) => r.eventType);
        assert.deepEqual(mails, ['email.shop_application_approved', 'email.shop_returned', 'email.shop_opened']);
      } finally {
        const gone = await adm(`/shops/${shop}`, { token: staff, method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ เอาออก' } });
        assert.equal(gone.status, 200, JSON.stringify(gone.json));
      }
      assert.equal((await call('/partner/shops', { token: t })).json.shops.length, 0);
    });

    it('lets an open shop change its phone at once, and its name or place only through the team', async () => {
      const P = (path, init = {}) => call(`/partner${path}`, { token: demo, shop: nimman, ...init });
      const since = new Date();
      const { shop: s } = (await P('/details')).json;
      const keep = { phone: s.phone, email: s.email || '', openTime: s.openTime.slice(0, 5), closeTime: s.closeTime.slice(0, 5), depositPerBike: s.depositPerBike,
        descriptionTh: s.descriptionTh || '', descriptionEn: s.descriptionEn || '', establishedYear: s.establishedYear ?? null };
      try {
        assert.equal((await P('/details', { method: 'PUT', body: { ...keep, closeTime: '07:00' } })).json.error, 'close_before_open');
        assert.equal((await P('/details', { method: 'PUT', body: { ...keep, phone: '0899999999' } })).json.shop.phone, '0899999999');
        assert.ok(!('phone' in (await call('/shops/nimman-wheels')).json.shop));   // not for everyone: once a booking is confirmed (KickRent 3.5)
      } finally { await P('/details', { method: 'PUT', body: keep }); }

      assert.equal((await P('/details/change', { method: 'POST', body: { nameEn: s.nameEn } })).json.error, 'no_change');
      const asked = await P('/details/change', { method: 'POST', body: { address: 'ทดสอบ ที่อยู่ใหม่ 99' } });
      assert.equal(asked.status, 201, JSON.stringify(asked.json));
      assert.equal((await P('/details/change', { method: 'POST', body: { areaName: 'ทดสอบ' } })).json.error, 'change_pending');
      assert.equal((await call('/shops/nimman-wheels')).json.shop.address, s.address);   // not yet
      const id = asked.json.change.id;
      assert.ok((await adm('/changes', { token: staff })).json.changes.some((x) => x.id === id));
      assert.equal((await adm(`/changes/${id}`, { token: staff, method: 'PUT', body: { decision: 'rejected' } })).json.error, 'note_required');
      assert.equal((await adm(`/changes/${id}`, { token: staff, method: 'PUT', body: { decision: 'rejected', note: 'ทดสอบ ที่อยู่ไม่ครบ' } })).status, 200);
      assert.equal((await adm(`/changes/${id}`, { token: staff, method: 'PUT', body: { decision: 'approved' } })).json.error, 'not_pending');
      assert.equal((await P('/details')).json.lastChange.staffNote, 'ทดสอบ ที่อยู่ไม่ครบ');

      const move = { areaName: 'ทดสอบย่านใหม่', lat: +(+s.lat + 0.001).toFixed(6), lng: +s.lng };
      const again = await P('/details/change', { method: 'POST', body: move });
      try {
        assert.equal((await adm(`/changes/${again.json.change.id}`, { token: staff, method: 'PUT', body: { decision: 'approved', note: 'ทดสอบ โทรคุยแล้ว' } })).status, 200);
        const page = (await call('/shops/nimman-wheels')).json.shop;
        assert.equal(page.areaName, move.areaName);
        assert.equal(page.slug ?? 'nimman-wheels', 'nimman-wheels');
        const [{ lat }] = await worker`select st_y(location::geometry) as lat from shop.shops where id = ${nimman}`;
        assert.ok(Math.abs(lat - move.lat) < 1e-6);
      } finally {
        const back = await P('/details/change', { method: 'POST', body: { areaName: s.areaName, lat: +s.lat, lng: +s.lng } });
        await adm(`/changes/${back.json.change.id}`, { token: staff, method: 'PUT', body: { decision: 'approved', note: 'ทดสอบ คืนค่าเดิม' } });
      }
      assert.equal((await call('/shops/nimman-wheels')).json.shop.areaName, s.areaName);
      const mails = (await worker`select event_type from sys.outbox where created_at >= ${since} and payload->>'to' = 'demo@example.com' and event_type like 'email.shop_change%' order by id`).map((r) => r.eventType);
      assert.deepEqual(mails, ['email.shop_change_rejected', 'email.shop_change_approved', 'email.shop_change_approved']);
    });

    it('hides a photo that should not be shown', async () => {
      const up = await upload(demo, nimman, await jpeg(900, 700, '#37a'));
      assert.equal(up.status, 201);
      try {
        assert.ok((await adm(`/shops/${nimman}/setup`, { token: staff })).json.photos.some((x) => x.id === up.json.photo.id));
        assert.equal((await adm(`/shops/${nimman}/photos/${up.json.photo.id}`, { token: staff, method: 'DELETE', body: {} })).status, 422);   // a reason
        assert.equal((await adm(`/shops/${nimman}/photos/${up.json.photo.id}`, { token: staff, method: 'DELETE', body: { reason: 'ทดสอบ รูปไม่เหมาะสม' } })).status, 200);
        assert.ok(!(await call('/shops/nimman-wheels')).json.photos.some((x) => x.src === up.json.photo.src));
      } finally {
        await worker`delete from shop.shop_photos where id = ${up.json.photo.id}`.catch(() => {});
      }
    });

    it('finds a booking by its number, email or phone, and shows it with its history', async () => {
      const [b] = await adminDb`select b.ref_no, g.email, g.phone from booking.bookings b join booking.booking_guests g on g.booking_id = b.id order by b.created_at desc limit 1`;
      for (const q of [b.refNo, b.email, b.phone.slice(-6)]) {
        const found = await adm(`/bookings?q=${encodeURIComponent(q)}&limit=100`, { token: staff });
        assert.ok(found.json.bookings.some((x) => x.refNo === b.refNo), q);
      }
      const one = await adm(`/bookings/${b.refNo}`, { token: staff });
      assert.equal(one.status, 200);
      assert.ok(one.json.events.length >= 1);
      assert.equal(one.json.booking.pinHash, undefined);
      assert.equal((await adm('/bookings/0000.000.000', { token: staff })).status, 404);
    });
  });
});
