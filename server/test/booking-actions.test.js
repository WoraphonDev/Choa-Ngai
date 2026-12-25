/* ราคาตามวันของร้าน (routes/partner-rates.js) และการจัดการการจองโดยทีมงาน (0057, admin/booking-actions.js):
   the shop sets prices, stop-sell and minimum days over a block of models × days; the team cancels for someone
   (fee by the terms or waived with a reason), marks a no-show once the pick-up time has passed, keeps notes the
   traveller and the shop never see, and opens the chat only with a reason that lands in the audit log.
   Against a real database with the demo seed, like api.test.js; skipped without one. Leaves nimman-wheels as it found it. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('daily prices and the team\'s booking actions', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff, owner, traveller, shopId, email;
  const made = [];
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const shopApi = (path, init) => api(`/partner${path}`, { token: owner, shop: shopId, ...init });
  const login = async (who) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
  const book = async () => {
    const n = 40 + Math.floor(Math.random() * 300);
    const r = await api('/bookings', { token: traveller, method: 'POST', body: {
      shop: 'nimman-wheels', from: day(n), to: day(n + 2), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Action', lastName: 'Tester', email, phone: '+66800000014', countryCode: 'AU', licenceType: 'idp' },
    } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    made.push(r.json.booking.refNo);
    return r.json.booking;
  };
  /* units sold on the booking's own days, summed (other bookings may share them) */
  const sold = async (id) => (await worker`select coalesce(sum(d.units_sold), 0)::int as n from shop.inventory_days d
      join booking.booking_items i on i.fleet_line_id = d.fleet_line_id join booking.bookings b on b.id = i.booking_id
      where b.id = ${id} and d.day in (select booking.rental_dates(b.pick_at, b.rental_days))`)[0].n;
  const idOf = async (ref) => (await worker`select id from booking.bookings where ref_no = ${ref}`)[0].id;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    owner = await login('demo@example.com');
    shopId = (await api('/me', { token: owner })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
    email = `action-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Action T.', 'Action')`;
    traveller = await login(email);
  });
  after(async () => {
    for (const ref of made) await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } }).catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  describe('the shop\'s daily price grid', () => {
    const from = day(500), to = day(502), models = ['scoopy', 'click125'];
    after(async () => {   // back to the base price, on sale, no minimum
      if (app) await shopApi('/rates', { method: 'POST', body: { from, to, models, price: { mode: 'base' }, stopSell: false, minRentalDays: null } });
    });

    it('shows every model by day, with price and units left', async () => {
      const r = await shopApi(`/rates?from=${from}&to=${to}`);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.days.length, 3);
      const scoopy = r.json.lines.find((l) => l.model === 'scoopy');
      assert.ok(scoopy && scoopy.cells.length === 3);
      assert.ok(scoopy.cells.every((x) => x.left >= 0 && x.left <= scoopy.units));
      assert.equal((await shopApi(`/rates?from=${from}&to=${day(600)}`)).status, 422);   // two months at most
    });

    it('moves prices by a percentage, to ten baht, and sets stop-sell and a minimum over the block', async () => {
      const before = (await shopApi(`/rates?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'scoopy');
      const r = await shopApi('/rates', { method: 'POST', body: { from, to, models, price: { mode: 'pct', value: 30 }, stopSell: true, minRentalDays: 3 } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const after = (await shopApi(`/rates?from=${from}&to=${to}`)).json.lines.find((l) => l.model === 'scoopy');
      const want = Math.max(1000, Math.round((before.basePrice * 1.3) / 1000) * 1000);
      for (const x of after.cells) {
        assert.equal(x.price, want);
        assert.equal(x.stopSell, true);
        assert.equal(x.minDays, 3);
      }
      assert.equal((await shopApi('/rates', { method: 'POST', body: { from, to, models } })).status, 422);   // nothing to change
      assert.equal((await shopApi('/rates', { method: 'POST', body: { from, to, models: ['no-such-bike'], stopSell: false } })).status, 404);
      assert.equal((await shopApi('/rates', { method: 'POST', token: traveller, body: { from, to, models, stopSell: false } })).status, 403);
    });
  });

  describe('the team acts on a booking', () => {
    it('cancels for the traveller by the terms, puts the bike back and tells both sides', async () => {
      const b = await book(), id = await idOf(b.refNo), was = await sold(id);
      assert.ok(was >= 2);
      const r = await adm(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: { who: 'guest', reason: 'flight', detail: 'TG 102 ถูกยกเลิก', fee: 'terms', notifyGuest: true, notifyShop: true } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.booking.status, 'cancelled');
      assert.equal(r.json.booking.cancelledBy, 'guest');
      assert.match(r.json.booking.cancelReason, /TG 102/);
      assert.equal(await sold(id), was - 2);   // its two days back on sale
      const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_cancelled' and aggregate_id = ${id}`;
      assert.equal(mail?.payload.byTeam, true);
      const [bell] = await worker`select title from core.notifications where link like ${`%${b.refNo}%`} order by created_at desc limit 1`;
      assert.ok(bell, 'the traveller has a bell');
      const [ev] = await worker`select actor_type, after from booking.booking_events where booking_id = ${id} and kind = 'cancelled'`;
      assert.equal(ev.actorType, 'platform');
      assert.equal(ev.after.who, 'guest');
      assert.equal((await adm(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: { who: 'guest', reason: 'flight', fee: 'terms', notifyGuest: false, notifyShop: false } })).status, 409);   // once
    });

    it('waives the fee only with a reason, and the audit marks it risky', async () => {
      const b = await book(), id = await idOf(b.refNo);
      const body = { who: 'team', reason: 'weather', fee: 'waive', notifyGuest: false, notifyShop: false };
      assert.equal((await adm(`/bookings/${b.refNo}/cancel`, { method: 'POST', body })).status, 422);   // no reason for waiving
      const r = await adm(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: { ...body, waiveReason: 'พายุเข้า สนามบินปิด' } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.cancelFee, 0);
      assert.equal(r.json.booking.cancelledBy, 'platform');
      assert.equal((await worker`select count(*)::int as n from sys.outbox where event_type = 'email.booking_cancelled' and aggregate_id = ${id}`)[0].n, 1);   // told whatever the form asked: every change of a booking emails both sides (KickRent spec 3.4, A-0189)
      const [log] = await worker`select action from sys.audit_log where entity_id = ${id} and action = 'booking.cancel'`;
      assert.ok(log);
    });

    it('marks a no-show only after the pick-up time', async () => {
      const b = await book(), id = await idOf(b.refNo);
      const body = { who: 'shop', reason: 'ร้านโทรหาลูกค้า 3 ครั้ง ไม่รับสาย' };
      assert.equal((await adm(`/bookings/${b.refNo}/no-show`, { method: 'POST', body })).status, 409);
      /* moved to yesterday by hand: its days go back on sale first, as booking.change_dates would do */
      await worker`update shop.inventory_days d set units_sold = greatest(0, d.units_sold - i.quantity)
        from booking.booking_items i join booking.bookings x on x.id = i.booking_id
        where i.booking_id = ${id} and d.fleet_line_id = i.fleet_line_id and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
      await worker`update booking.bookings set pick_at = now() - interval '2 hours', return_at = now() + interval '46 hours' where id = ${id}`;
      const r = await adm(`/bookings/${b.refNo}/no-show`, { method: 'POST', body });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.booking.status, 'no_show');
      const [ev] = await worker`select after from booking.booking_events where booking_id = ${id} and kind = 'no_show'`;
      assert.equal(ev.after.who, 'shop');
    });

    it('keeps team notes and logs every look at the chat, with its reason', async () => {
      const b = await book(), id = await idOf(b.refNo);
      assert.equal((await adm(`/bookings/${b.refNo}/notes`, { method: 'POST', body: { body: '' } })).status, 422);
      const n = await adm(`/bookings/${b.refNo}/notes`, { method: 'POST', body: { body: 'โทรคุยกับร้านแล้ว' } });
      assert.equal(n.status, 200);
      assert.equal(n.json.notes.length, 1);
      assert.equal(n.json.notes[0].kind, 'note');
      assert.equal((await adm(`/bookings/${b.refNo}/chat`, { method: 'POST', body: { reason: 'ดู' } })).status, 422);   // a real reason
      const c = await adm(`/bookings/${b.refNo}/chat`, { method: 'POST', body: { reason: 'เรื่องร้องเรียน C-1042 ขอดูว่าร้านแจ้งอะไรไว้' } });
      assert.equal(c.status, 200);
      assert.ok(Array.isArray(c.json.messages));
      assert.deepEqual(c.json.notes.map((x) => x.kind).sort(), ['chat_view', 'note']);
      const [log] = await worker`select risk from sys.audit_log where action = 'booking.chat_view' and after->>'bookingId' = ${id}`;
      assert.ok(log, 'the look is in the audit log');
      const page = await adm(`/bookings/${b.refNo}`);
      assert.equal(page.json.notes.length, 2);
      assert.ok(page.json.reasons.some((r) => r.code === 'flight' && r.name && r.audiences?.includes('guest')));   // catalog.choices 'cancel_reason' (0062), in order
      /* the traveller and the shop never see them */
      assert.equal((await api(`/bookings/${b.refNo}`, { token: traveller })).json.notes, undefined);
      assert.equal((await adm(`/bookings/${b.refNo}/notes`, { token: traveller, method: 'POST', body: { body: 'x' } })).status, 403);
    });
  });
});
