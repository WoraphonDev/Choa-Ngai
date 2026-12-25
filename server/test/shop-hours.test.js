/* เวลาเปิดปิดรายวัน วันหยุดพิเศษ และส่วนเสริมที่ร้านตั้งเอง (0056, routes/partner-hours.js, lib/hours.js):
   a traveller cannot pick up or return on a day the shop is closed or outside its hours, may rent across a closed day,
   the shop sees the bookings a change touches, and its add-on prices (free from n days) are what bookings charge.
   Against a real database with the demo seed, like api.test.js; skipped without one. Leaves nimman-wheels as it found it. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const wd = (d) => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return n === 0 ? 7 : n; };
/** the first day from n days ahead that falls on ISO weekday w */
const next = (n, w) => { for (let k = n; ; k++) if (wd(day(k)) === w) return k; };

describe('shop hours, closures and add-ons', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, auth, app, owner, traveller, shopId, was;
  const made = [];
  const call = paying(async (path, { token = owner, shop = shopId, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, token: null, shop: null })).json.token;
  const book = async (from, to, { pick = '10:00', drop = '10:00', addons = [] } = {}) => {
    const r = await call('/bookings', { token: traveller, shop: null, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, pick, drop, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], addons,
      ...(addons.includes('delivery') && { deliveryAddress: 'Nimman Soi 7, Chiang Mai' }),
      guest: { firstName: 'Hours', lastName: 'Tester', email: 'hours@example.com', phone: '+66800000013', countryCode: 'AU', licenceType: 'idp' },
    } });
    if (r.status === 201) made.push(r.json.booking.refNo);
    return r;
  };
  const week = (over = {}) => was.week.map((d) => ({ open: d.open, from: d.from, to: d.to, ...over[d.weekday] }));

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    owner = await login('demo@example.com');
    const email = `hours-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Hours T.', 'Hours')`;
    traveller = await login(email);
    shopId = (await call('/me', { shop: null })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
    was = (await call('/partner/hours')).json;
  });
  after(async () => {
    if (app && was) {
      for (const ref of made) await call(`/bookings/${ref}/cancel`, { token: traveller, shop: null, method: 'POST', body: { reason: 'test' } }).catch(() => {});
      await call('/partner/hours', { method: 'PUT', body: { week: week() } });
      const now = (await call('/partner/hours')).json;
      for (const k of now.closures.filter((x) => !was.closures.some((y) => y.id === x.id))) await call(`/partner/closures/${k.id}`, { method: 'DELETE' });
      for (const a of now.addons.filter((x) => x.custom && !was.addons.some((y) => y.code === x.code))) await call(`/partner/addons/${a.code}`, { method: 'DELETE' });
      const d = was.addons.find((a) => a.code === 'delivery');
      if (d) await call('/partner/addons/delivery', { method: 'PUT', body: { active: d.active, nameTh: d.nameTh, nameEn: d.nameEn, price: d.price, chargePer: d.chargePer, freeFromDays: d.freeFromDays, noteTh: d.noteTh, noteEn: d.noteEn } });
    }
    await sql?.end(); await worker?.end(); await auth?.close?.();
  });

  it('closes a weekday: no pick-up or return that day, renting across it is fine, and the shop sees who it touches', async () => {
    assert.equal(was.week.length, 7);
    assert.ok(was.addons.some((a) => a.code === 'delivery'));
    const wed = next(260, 3);
    const early = await book(day(wed), day(wed + 2));   // made before the shop closes Wednesdays
    assert.equal(early.status, 201, JSON.stringify(early.json));

    assert.equal((await call('/partner/hours', { method: 'PUT', body: { week: week({ 3: { open: false, from: null, to: null } }).map((d, i) => (i === 6 ? { open: true, from: '09:00', to: '17:00' } : d)) } })).status, 200);
    const r = await call('/partner/hours');
    assert.equal(r.json.week[2].open, false);
    assert.equal(r.json.week[6].from, '09:00');
    assert.equal((await call('/partner/hours', { method: 'PUT', body: { week: week({ 3: { open: false, from: null, to: null } }) } })).json.conflicts.some((x) => x.ref === early.json.booking.refNo && x.at === 'pick'), true);
    assert.equal((await call('/partner/hours', { method: 'PUT', body: { week: week().map(() => ({ open: false })) } })).status, 422);   // never open
    assert.equal((await call('/partner/hours', { method: 'PUT', body: { week: week({ 1: { open: true, from: '18:00', to: '08:00' } }) } })).status, 422);

    const shut = await book(day(wed + 7), day(wed + 9));
    assert.equal(shut.status, 422);
    assert.equal(shut.json.error, 'shop_closed');
    assert.equal((await book(day(wed + 6), day(wed + 8))).status, 201);   // Tuesday to Thursday, across the closed Wednesday
    const search = await call(`/search?city=cnx&from=${day(wed + 7)}&to=${day(wed + 9)}`, { token: null, shop: null });
    const shop = search.json.results.find((s) => s.slug === 'nimman-wheels');
    assert.equal(shop.closed.code, 'shop_closed');
    assert.equal(shop.soldOut, true);
    assert.equal(shop.hours[2].open, false);
  });

  it('turns away times outside the day’s hours', async () => {
    await call('/partner/hours', { method: 'PUT', body: { week: week({ 7: { open: true, from: '09:00', to: '17:00' } }) } });
    const sun = next(280, 7);
    const late = await book(day(sun - 2), day(sun), { drop: '18:00' });
    assert.equal(late.status, 422);
    assert.equal(late.json.error, 'outside_hours');
    assert.equal((await book(day(sun - 2), day(sun), { drop: '16:30' })).status, 201);
  });

  it('adds and takes away a closure, with the bookings inside it', async () => {
    const from = day(300), to = day(302);
    const inside = await book(day(298), day(301));   // returns on a day that will be closed
    assert.equal(inside.status, 201, JSON.stringify(inside.json));
    assert.equal((await call('/partner/closures', { method: 'POST', body: { from: to, to: from, reason: 'กลับกัน' } })).status, 422);
    const add = await call('/partner/closures', { method: 'POST', body: { from, to, reason: 'หยุดทำบุญร้าน' } });
    assert.equal(add.status, 200, JSON.stringify(add.json));
    assert.ok(add.json.conflicts.some((x) => x.ref === inside.json.booking.refNo && x.at === 'drop'));
    const k = add.json.closures.find((x) => x.from === from);
    const refused = await book(day(301), day(305));
    assert.equal(refused.json.error, 'shop_closed');
    assert.equal(refused.json.reason, 'หยุดทำบุญร้าน');
    const page = await call(`/shops/nimman-wheels?from=${day(301)}&to=${day(305)}`, { token: null, shop: null });
    assert.equal(page.json.closed.code, 'shop_closed');
    assert.ok(page.json.closures.some((x) => x.id === k.id));
    assert.equal((await call(`/partner/closures/${k.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await book(day(301), day(305))).status, 201);
  });

  it('prices add-ons as the shop sets them, delivery free from n days, and a shop’s own add-on', async () => {
    const d = was.addons.find((a) => a.code === 'delivery');
    const set = await call('/partner/addons/delivery', { method: 'PUT', body: { active: true, nameTh: d.nameTh, nameEn: d.nameEn, price: 20000, chargePer: 'rental', freeFromDays: 4, noteTh: 'ในตัวเมือง', noteEn: 'In town' } });
    assert.equal(set.status, 200, JSON.stringify(set.json));
    const short = await book(day(320), day(322), { addons: ['delivery'] });
    assert.equal(short.json.booking.addonsAmount, 20000);
    const long = await book(day(330), day(335), { addons: ['delivery'] });
    assert.equal(long.json.booking.addonsAmount, 0);   // 5 days: free

    const made = await call('/partner/addons', { method: 'POST', body: { nameTh: 'กล้องติดหมวก', nameEn: 'Helmet camera', price: 15000, chargePer: 'day' } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const page = await call('/shops/nimman-wheels', { token: null, shop: null });
    assert.ok(page.json.addons.some((a) => a.code === made.json.code && a.price === 15000));
    assert.equal(page.json.addons.find((a) => a.code === 'delivery').noteEn, 'In town');
    assert.equal((await call('/partner/addons/delivery', { method: 'DELETE' })).json.error, 'standard_addon');
    assert.equal((await call(`/partner/addons/${made.json.code}`, { method: 'DELETE' })).status, 200);
    assert.ok(!(await call('/shops/nimman-wheels', { token: null, shop: null })).json.addons.some((a) => a.code === made.json.code));
  });
});
