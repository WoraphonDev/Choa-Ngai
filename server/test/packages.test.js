/* Packages, a bike + a trip of the same shop at a discount the shop gives (0026_packages.sql): the shop adds one, the team
   checks it (or it shows at once when ตั้งค่า says so), and a traveller books the bike and the trip in one transaction,
   both or nothing (server/routes/packages.js, server/routes/customer.js). Against the local database with the demo seed,
   as api.test.js. What this run adds is withdrawn or cancelled at the end, so the pages look the same after a run. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { forgetSettings } from '../lib/settings.js';
import { packageOff } from '../../src/data/tours.js';
import { createPmsEngine } from '../pms/engine.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const TEMPLATE = () => '<!doctype html><html lang="th"><head><title>เช่าง่าย</title></head><body><div id="app"></div></body></html>';
const thDay = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
/** the first Saturday at least `from` days ahead (the Mon Jam ride leaves on weekends) */
const saturday = (from = 3) => { for (let n = from; ; n++) if (new Date(`${thDay(n)}T00:00:00Z`).getUTCDay() === 6) return n; };

describe('packages: a bike + a trip', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, auth, app, admin, demo, other, staff, nimman;
  const made = [], bikeRefs = [];
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await a.request(path, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null, text };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const shopApi = (path, init = {}) => api(`/partner${path}`, { token: demo, shop: nimman, ...init });
  const guest = { firstName: 'ทดสอบ', lastName: 'แพ็กเกจ', email: 'package-test@example.com', phone: '0812345678', countryCode: 'TH', licenceType: 'th' };
  let pkg;   // adv160-mon-jam from the seed: ADV 160 at Nimman Wheels for 2 days or more + the Mon Jam ride, 8% off
  const sat = saturday(), next = saturday(sat + 1), third = saturday(next + 1);   // the second week: the first booking holds an ADV 160 on the first
  const bookPack = (extra = {}, pack = {}, at = sat) => api('/bookings', { token: other, method: 'POST', body: {
    shop: 'nimman-wheels', from: thDay(at), to: thDay(at + 2), pick: '10:00', drop: '10:00', lines: [{ model: 'adv160', plan: 'flex', qty: 1 }], guest,
    package: { id: pkg.uuid, departureId: pkg.trip.departures[0].id, day: thDay(at), adults: 2, ...pack }, ...extra } });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, template: TEMPLATE });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    demo = await login('demo@example.com');
    other = await login('reviewer1@example.com');
    staff = await login('admin@example.com');
    [{ id: nimman }] = await adminDb`select id from shop.shops where slug = 'nimman-wheels'`;
  });
  after(async () => {
    for (const ref of bikeRefs) await api(`/bookings/${ref}/cancel`, { token: other, method: 'POST', body: {} });
    const mine = await api('/me/tour-bookings', { token: other });
    for (const b of mine.json?.bookings || []) if (b.bikeRef && bikeRefs.includes(b.bikeRef) && b.status === 'confirmed') await api(`/tour-bookings/${b.ref}/cancel`, { token: other, method: 'POST', body: {} });
    for (const id of made) await shopApi(`/packages/${id}/status`, { method: 'POST', body: { status: 'withdrawn' } });
    await adminDb`update sys.settings set value = 'true'::jsonb where key = 'review.packages'`;
    forgetSettings();
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('anyone sees the published packages with their trip and bike', async () => {
    const r = await api('/packages?city=cnx');
    assert.equal(r.status, 200);
    pkg = r.json.packages.find((p) => p.id === 'adv160-mon-jam');
    assert.ok(pkg, 'the seed package');
    assert.equal(pkg.model, 'adv160');
    assert.equal(pkg.minDays, 2);
    assert.deepEqual(pkg.off, { type: 'percent', value: 8 });
    assert.equal(pkg.trip.id, 'chiang-mai-mon-jam-ride');
    assert.ok(pkg.trip.departures.length && pkg.perDay > 0);
    assert.equal(pkg.status, undefined);   // the shop's own fields stay out
    assert.ok((await api('/packages?shop=maehaad-bikes')).json.packages.every((p) => p.shopId === 'maehaad-bikes'));
  });

  it('a traveller books the bike and the trip at once, the discount off the rent', async () => {
    const r = await bookPack();
    assert.equal(r.status, 201, r.text);
    const b = r.json.booking;
    bikeRefs.push(b.refNo);
    const rent = b.items[0].lineAmount;
    const off = packageOff({ type: 'percent', value: 8 }, rent, 2 * 90000, 100);
    assert.equal(Number(b.packageDiscount), off);
    assert.equal(b.packageId, pkg.uuid);
    assert.equal(Number(b.totalAmount), rent - off);
    assert.equal(Number(b.payAtShopAmount), rent - off);
    const [cm] = await worker`select commission_amount, commission_rate from booking.bookings where ref_no = ${b.refNo}`;   // not in the traveller's answer (QA L24)
    assert.equal(Number(cm.commissionAmount), Math.round((rent - off) * Number(cm.commissionRate)));
    assert.equal(off % 100, 0);   // whole baht, as the page shows it
    assert.match(r.json.tourBooking.ref, /^\d{4}\.\d{3}\.\d{3}$/);
    const t = await api(`/tour-bookings/${r.json.tourBooking.ref}`, { token: other });
    assert.equal(t.json.booking.bikeRef, b.refNo);
    assert.equal(t.json.booking.total, 180000);   // the trip at its full price, paid on the day
    const change = await api(`/bookings/${b.refNo}/change-dates?from=${thDay(sat)}&to=${thDay(sat + 3)}&pick=10:00&drop=10:00`, { token: other });
    assert.equal(change.status, 409);   // its trip is on one of these days: cancel and book again
  });

  it('cancelling the trip takes the discount away; the bike stays booked', async () => {
    const ref = bikeRefs[0];
    const trips = (await api('/me/tour-bookings', { token: other })).json.bookings.filter((x) => x.bikeRef === ref);
    const before = (await api(`/bookings/${ref}`, { token: other })).json.booking;
    const r = await api(`/tour-bookings/${trips[0].ref}/cancel`, { token: other, method: 'POST', body: {} });
    assert.equal(r.status, 200, r.text);
    const now = (await api(`/bookings/${ref}`, { token: other })).json.booking;
    assert.equal(now.status, 'confirmed');
    assert.equal(Number(now.packageDiscount), 0);
    assert.equal(Number(now.totalAmount), Number(before.totalAmount) + Number(before.packageDiscount));
  });

  it('too few days, or a trip day that cannot be booked: nothing is booked at all', async () => {
    const count = async () => (await api('/me/bookings?tab=all', { token: other })).json.bookings.length;
    const n = await count();
    const short = await bookPack({ to: thDay(next + 1) }, {}, next);
    assert.equal(short.status, 422, short.text);
    assert.equal(short.json.error, 'package_too_short');
    const off = await bookPack({}, { day: thDay(next + 2) }, next);   // a Monday: no departure that day
    assert.equal(off.json.error, 'no_departure', off.text);
    const outside = await bookPack({}, { day: thDay(next + 5) }, next);
    assert.equal(outside.json.error, 'package_day_outside');
    const noBike = await bookPack({ lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }] }, {}, next);
    assert.equal(noBike.json.error, 'package_bike_missing');
    assert.equal(await count(), n);
  });

  it('cancelling the bike cancels the package trip too, frees its seats and tells the traveller why', async () => {
    const b = await bookPack({}, {}, next);
    assert.equal(b.status, 201, b.text);
    bikeRefs.push(b.json.booking.refNo);
    const tripRef = b.json.tourBooking.ref;
    const seats = async () => Number((await adminDb`select d.seats_sold from tour.departure_days d join tour.bookings tb on tb.departure_id = d.departure_id and tb.day = d.day where tb.ref_no = ${tripRef}`)[0].seatsSold);
    const held = await seats();
    const r = await api(`/bookings/${b.json.booking.refNo}/cancel`, { token: other, method: 'POST', body: {} });
    assert.equal(r.status, 200, r.text);
    const [trip] = await adminDb`select id, status, cancelled_by, cancel_reason from tour.bookings where ref_no = ${tripRef}`;
    assert.equal(trip.status, 'cancelled');
    assert.equal(trip.cancelledBy, 'guest');
    assert.equal(await seats(), held - 2);
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.tour_cancelled' and aggregate_id = ${trip.id}`;
    assert.equal(mail?.payload.withBike, true);
  });

  it("the shop's system cancelling the bike (as the worker, not as staff) cancels the package trip and rings the bell", async () => {
    const b = await bookPack({}, {}, third);
    assert.equal(b.status, 201, b.text);
    bikeRefs.push(b.json.booking.refNo);
    const [bike] = await adminDb`select id, customer_id from booking.bookings where ref_no = ${b.json.booking.refNo}`;
    const pms = createPmsEngine({ worker, log: { warn: () => {}, error: () => {} } });
    await worker.begin((tx) => pms.cancelByShop(tx, bike.id, 'ร้านยกเลิกในระบบหลังร้าน (PMS)'));   // what a reservation.cancelled event does
    const [now] = await adminDb`select status, cancelled_by from booking.bookings where id = ${bike.id}`;
    assert.deepEqual({ ...now }, { status: 'cancelled', cancelledBy: 'shop' });
    const [trip] = await adminDb`select id, status, cancelled_by from tour.bookings where ref_no = ${b.json.tourBooking.ref}`;
    assert.equal(trip.status, 'cancelled');
    assert.equal(trip.cancelledBy, 'shop');
    const bell = await worker`select title from core.notifications where user_id = ${bike.customerId} and link = ${`#/tours/booking/${b.json.tourBooking.ref}`} and title like '%ถูกยกเลิกพร้อมการจองรถ'`;   // besides its "trip booked" row
    assert.equal(bell.length, 1);
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.tour_cancelled' and aggregate_id = ${trip.id}`;
    assert.equal(mail?.payload.withBike, true);
  });

  it('nobody else can cancel a package trip through the function', async () => {
    const b = await bookPack({}, {}, third);
    assert.equal(b.status, 201, b.text);
    bikeRefs.push(b.json.booking.refNo);
    const [bike] = await adminDb`select id from booking.bookings where ref_no = ${b.json.booking.refNo}`;
    const [{ id: stranger }] = await adminDb`select id from core.users where email = 'admin@example.com'`;   // not the traveller, not Nimman's staff
    await assert.rejects(sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${stranger}, true)`;
      await tx`select tour.cancel_package_trip(${bike.id}, 'guest', null)`;
    }), /forbidden/);
    const [trip] = await adminDb`select status from tour.bookings where ref_no = ${b.json.tourBooking.ref}`;
    assert.equal(trip.status, 'confirmed');
  });

  it('a shop adds a package: checked against its bikes, trips and the biggest discount; it waits for the team', async () => {
    const opts = await shopApi('/packages');
    assert.equal(opts.status, 200);
    assert.equal(opts.json.needsReview, true);
    const mon = opts.json.trips.find((t) => t.id === 'chiang-mai-mon-jam-ride');
    assert.ok(opts.json.bikes.some((b) => b.model === 'scoopy'));
    assert.equal((await shopApi('/packages', { method: 'POST', body: { trip: mon.uuid, model: 'adv160', minDays: 2, offType: 'baht', offValue: 50 } })).json.error, 'package_exists');
    assert.equal((await shopApi('/packages', { method: 'POST', body: { trip: mon.uuid, model: 'scoopy', minDays: 2, offType: 'percent', offValue: 80 } })).json.error, 'discount_too_big');
    assert.equal((await shopApi('/packages', { method: 'POST', body: { trip: mon.uuid, model: 'ninja400', minDays: 2, offType: 'baht', offValue: 50 } })).json.error, 'unknown_model');
    const r = await shopApi('/packages', { method: 'POST', body: { trip: mon.uuid, model: 'scoopy', minDays: 3, offType: 'baht', offValue: 120 } });
    assert.equal(r.status, 201, r.text);
    made.push(r.json.package.uuid);
    assert.equal(r.json.package.status, 'pending');
    assert.equal(r.json.package.off.value, 12000);
    assert.ok(!(await api('/packages?shop=nimman-wheels')).json.packages.some((p) => p.uuid === r.json.package.uuid));
    const queue = await adm('/packages');
    assert.ok(queue.json.packages.some((p) => p.id === r.json.package.uuid));
    assert.equal((await adm(`/packages/${r.json.package.uuid}`, { method: 'PUT', body: { decision: 'rejected' } })).status, 422);   // a reason for the shop
    const pub = await adm(`/packages/${r.json.package.uuid}`, { method: 'PUT', body: { decision: 'published' } });
    assert.equal(pub.status, 200, pub.text);
    assert.ok((await api('/packages?shop=nimman-wheels')).json.packages.some((p) => p.uuid === r.json.package.uuid));
    const [log] = await adminDb`select action from sys.audit_log where entity_type = 'tour.packages' and entity_id = ${r.json.package.uuid} order by id desc limit 1`;
    assert.equal(log.action, 'package.publish');
    const edit = await shopApi(`/packages/${r.json.package.uuid}`, { method: 'PUT', body: { trip: mon.uuid, model: 'scoopy', minDays: 3, offType: 'baht', offValue: 150 } });
    assert.equal(edit.json.package.status, 'pending');   // a changed discount goes back to the team
    assert.equal((await shopApi(`/packages/${r.json.package.uuid}/status`, { method: 'POST', body: { status: 'paused' } })).status, 409);   // only a published one pauses
  });

  it('with the check off in ตั้งค่า, a new package shows at once', async () => {
    await adminDb`update sys.settings set value = 'false'::jsonb where key = 'review.packages'`;
    forgetSettings();
    const mon = (await shopApi('/packages')).json.trips.find((t) => t.id === 'chiang-mai-mon-jam-ride');
    const r = await shopApi('/packages', { method: 'POST', body: { trip: mon.uuid, model: 'click160', minDays: 2, offType: 'percent', offValue: 5 } });
    assert.equal(r.status, 201, r.text);
    made.push(r.json.package.uuid);
    assert.equal(r.json.package.status, 'published');
    assert.ok((await api('/packages?shop=nimman-wheels')).json.packages.some((p) => p.uuid === r.json.package.uuid));
    assert.equal((await shopApi(`/packages/${r.json.package.uuid}/status`, { method: 'POST', body: { status: 'paused' } })).status, 200);
  });
});
