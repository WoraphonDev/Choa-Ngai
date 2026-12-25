/* Trips and activities (0024_tours.sql): a shop adds a trip, the team checks it (server/admin/tours.js), travellers book
   a departure and pay the organiser on the day, and the shop checks them in or closes a departure for the weather
   (server/routes/tours.js). Against the local database with the demo seed, as api.test.js. The trip this run adds is
   withdrawn at the end and its bookings end cancelled or attended, so the pages look the same after a run. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { render } from '../messages.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const TEMPLATE = () => '<!doctype html><html lang="th"><head><title>KickRent</title></head><body><div id="app"></div></body></html>';
const thDay = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('trips and activities', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, auth, app, admin, demo, other, staff, nimman, trip;
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await a.request(path, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null, text };
  };
  const api = (path, init) => call(app, `/api${path}`, init);
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const shopApi = (path, init = {}) => api(`/partner${path}`, { token: demo, shop: nimman, ...init });
  const stamp = Date.now().toString(36);
  const form = (extra = {}) => ({
    category: 'land', titleTh: `ทริปทดสอบ ${stamp} ปั่นเที่ยวคูเมือง`, titleEn: `Test trip ${stamp} old city ride`, summaryTh: 'ทดสอบ',
    itinerary: [{ time: '09:00', th: 'เจอกันที่ร้าน', en: 'Meet at the shop' }], includesTh: 'ไกด์', pricing: 'person', adultPrice: 500, childPrice: 300, childMinAge: 6, childMaxAge: 11,
    seats: 4, minutes: 180, meetingTh: 'หน้าร้านนิมมาน วีลส์', pickup: false, cancelHours: 24, departures: [{ start: '09:00', end: '12:00', days: [0, 1, 2, 3, 4, 5, 6] }], ...extra,
  });
  const guest = { firstName: 'ทดสอบ', lastName: 'ทริป', email: 'tour-test@example.com', phone: '0812345678', countryCode: 'TH' };
  const book = (extra = {}) => api('/tour-bookings', { token: other, method: 'POST', body: { city: 'cnx', trip: trip.id, departureId: trip.departures[0].id, day: thDay(3), adults: 2, children: 0, guest, ...extra } });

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
    if (trip?.uuid) {
      const mine = await api('/me/tour-bookings', { token: other });
      for (const b of mine.json?.bookings || []) if (b.trip.id === trip.id && b.status === 'confirmed') await api(`/tour-bookings/${b.ref}/cancel`, { token: other, method: 'POST', body: {} });
      await shopApi(`/tours/${trip.uuid}/status`, { method: 'POST', body: { status: 'withdrawn' } });
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('anyone sees the published trips of a destination and a shop, never the waiting ones', async () => {
    const r = await api('/tours?city=cnx');
    assert.equal(r.status, 200);
    const ids = r.json.tours.map((t) => t.id);
    assert.ok(ids.includes('chiang-mai-mon-jam-ride'));
    assert.ok(!ids.includes('chiang-mai-doi-suthep-trail'));   // waiting for the team in the seed
    const t = r.json.tours.find((x) => x.id === 'chiang-mai-mon-jam-ride');
    assert.equal(t.adultPrice, 90000);
    assert.equal(t.status, undefined);
    assert.deepEqual(t.departures[0].days, [0, 6]);
    assert.ok(Number.isInteger(t.bookedWeek) && t.bookedWeek >= 0);   // bookings in the last 7 days: the activities page's "popular now"
    assert.ok((await api('/tours?shop=sairee-moto')).json.tours.every((x) => x.shopId === 'sairee-moto'));
    assert.equal((await api('/tours')).status, 422);
    const days = await api('/tours/chiang-mai/chiang-mai-mon-jam-ride/days');
    assert.equal(days.status, 200);
    for (const d of Object.keys(days.json.days)) assert.ok([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), d);   // weekends only
  });

  it('a shop adds a trip; it waits for the team, and an edit sends it back', async () => {
    const r = await shopApi('/tours', { method: 'POST', body: form() });
    assert.equal(r.status, 201, r.text);
    trip = r.json.tour;
    assert.equal(trip.status, 'pending');
    assert.equal(trip.adultPrice, 50000);
    assert.ok(!(await api('/tours?city=cnx')).json.tours.some((t) => t.id === trip.id));
    assert.equal((await shopApi('/tours', { method: 'POST', body: form({ pricing: 'group' }) })).status, 422);   // a group price needs its size

    const list = await adm('/tours?status=pending');
    assert.ok(list.json.tours.some((t) => t.id === trip.uuid));
    assert.equal((await adm(`/tours/${trip.uuid}`, { method: 'PUT', body: { decision: 'rejected' } })).status, 422);   // say why
    assert.equal((await adm(`/tours/${trip.uuid}`, { method: 'PUT', body: { decision: 'published' } })).status, 200);
    assert.ok((await api('/tours?city=cnx')).json.tours.some((t) => t.id === trip.id));

    const edited = await shopApi(`/tours/${trip.uuid}`, { method: 'PUT', body: form({ titleTh: `${form().titleTh} รอบเช้า`, departures: [{ id: trip.departures[0].id, start: '09:00', end: '12:00', days: [0, 1, 2, 3, 4, 5, 6] }] }) });
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.json.tour.status, 'pending');
    const price = await shopApi(`/tours/${trip.uuid}`, { method: 'PUT', body: form({ titleTh: `${form().titleTh} รอบเช้า`, adultPrice: 550, departures: edited.json.tour.departures.map((d) => ({ id: d.id, start: d.start, end: d.end, days: d.days })) }) });
    assert.equal(price.json.tour.status, 'pending');
    assert.equal((await shopApi(`/tours/${trip.uuid}/status`, { method: 'POST', body: { status: 'published' } })).status, 409);   // only the team publishes
    await adm(`/tours/${trip.uuid}`, { method: 'PUT', body: { decision: 'published' } });
    trip = (await shopApi('/tours')).json.tours.find((t) => t.uuid === trip.uuid);
    assert.equal(trip.status, 'published');
    assert.equal(trip.departures.length, 1);
  });

  it('a traveller books, priced on the server, and both sides get an email', async () => {
    assert.equal((await book({ adults: 0, children: 1 })).status, 422);   // a child needs an adult
    const r = await book({ children: 1 });
    assert.equal(r.status, 201, r.text);
    const b = r.json.booking;
    assert.match(b.pin, /^\d{4}$/);
    assert.equal(b.total, 2 * 55000 + 30000);
    assert.equal(b.status, 'confirmed');
    const mails = await worker`select event_type, payload from sys.outbox where aggregate_type = 'tour.bookings' and aggregate_id = (select id from tour.bookings where ref_no = ${b.ref}) order by id`;
    assert.ok(mails.some((m) => m.eventType === 'email.tour_booked' && m.payload.pin === b.pin && m.payload.to === guest.email));
    assert.ok(mails.some((m) => m.eventType === 'email.shop_tour_booked' && !m.payload.pin && m.payload.guest.phone === guest.phone));
    for (const m of mails) assert.ok(render(m.eventType, m.payload).subject);
    const days = await api(`/tours/cnx/${trip.id}/days?from=${thDay(3)}&to=${thDay(3)}`);
    assert.equal(days.json.days[thDay(3)][0].left, 1);   // 4 seats, 3 taken
    assert.equal((await book({ adults: 2 })).status, 409);   // sold_out: one seat left

    const shop = await shopApi(`/tour-bookings?day=${thDay(3)}`);
    const dep = shop.json.departures.find((d) => d.id === trip.departures[0].id);
    assert.equal(dep.sold, 3);
    assert.ok(dep.bookings.some((x) => x.ref === b.ref && x.guest.phone === guest.phone));
    assert.equal((await shopApi(`/tour-bookings/${b.ref}/check-pin`, { method: 'POST', body: { pin: b.pin === '1111' ? '2222' : '1111' } })).json.ok, false);
    assert.equal((await shopApi(`/tour-bookings/${b.ref}/check-pin`, { method: 'POST', body: { pin: b.pin } })).json.ok, true);

    const mine = await api('/me/tour-bookings', { token: other });
    assert.ok(mine.json.bookings.some((x) => x.ref === b.ref));
    assert.equal((await api(`/tour-bookings/${b.ref}`, { token: demo })).status, 404);   // someone else's

    const cancelled = await api(`/tour-bookings/${b.ref}/cancel`, { token: other, method: 'POST', body: {} });
    assert.equal(cancelled.json.booking.status, 'cancelled');
    assert.equal((await api(`/tours/cnx/${trip.id}/days?from=${thDay(3)}&to=${thDay(3)}`)).json.days[thDay(3)][0].left, 4);
  });

  it('the shop checks a traveller in, and closes a departure for the weather', async (t) => {
    /* the bell is in the account's language, and other files switch this account's: said here, and put back after */
    const [{ language: was }] = await worker`select language from core.users where email = 'reviewer1@example.com'`;
    t.after(() => worker`update core.users set language = ${was} where email = 'reviewer1@example.com'`);
    await worker`update core.users set language = 'en' where email = 'reviewer1@example.com'`;
    const a = (await book({ day: thDay(4), adults: 1 })).json.booking;
    assert.equal((await shopApi(`/tour-bookings/${a.ref}/attended`, { method: 'POST', body: { pin: a.pin } })).json.booking.status, 'attended');
    assert.equal((await api(`/tour-bookings/${a.ref}/cancel`, { token: other, method: 'POST', body: {} })).status, 409);

    const b = (await book({ day: thDay(5), adults: 1 })).json.booking;
    const closed = await shopApi(`/tour-departures/${trip.departures[0].id}/close`, { method: 'POST', body: { day: thDay(5), reason: 'คลื่นลมแรง' } });
    assert.equal(closed.status, 200, closed.text);
    assert.equal(closed.json.cancelled, 1);
    const after = (await api(`/tour-bookings/${b.ref}`, { token: other })).json.booking;
    assert.equal(after.status, 'cancelled');
    assert.equal(after.cancelledBy, 'shop');
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.tour_cancelled' and aggregate_id = (select id from tour.bookings where ref_no = ${b.ref})`;
    assert.equal(mail.payload.cancelReason, 'คลื่นลมแรง');
    const [bell] = await worker`select title from core.notifications where link = ${`#/tours/booking/${b.ref}`} order by id desc limit 1`;
    assert.match(bell.title, /^The organiser cancelled /);   // this account reads English, like its email (ลค-10)
    assert.equal((await book({ day: thDay(5), adults: 1 })).status, 409);   // departure_closed
    assert.equal((await shopApi(`/tour-departures/${trip.departures[0].id}/open`, { method: 'POST', body: { day: thDay(5) } })).status, 200);

    assert.equal((await shopApi(`/tours/${trip.uuid}/status`, { method: 'POST', body: { status: 'paused' } })).status, 200);
    assert.ok(!(await api('/tours?city=cnx')).json.tours.some((t) => t.id === trip.id));
    assert.equal((await book({ day: thDay(6), adults: 1 })).status, 404);
    assert.equal((await shopApi(`/tours/${trip.uuid}/status`, { method: 'POST', body: { status: 'published' } })).status, 200);
  });
});
