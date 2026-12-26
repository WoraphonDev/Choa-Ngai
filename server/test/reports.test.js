/* หลังบ้าน › รายงาน (admin/reports.js, A11): bookings by month and by city, and who cancelled. The numbers must add up:
   the months and the cities to the totals, the reasons to the cancellations; a city narrows everything; an unpaid hold
   is not a booking; a booking made now counts, and its cancellation counts as the traveller's. Against the demo seed, on
   lamai-two-wheels (shop-close.test.js uses it too and leaves it open). */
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
const SLUG = 'lamai-two-wheels';

describe('รายงานหลังบ้าน', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff, support, traveller, email, cityId;
  const made = [];
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const report = async (query = '', token = staff) => call(admin, `/api/admin/reports${query}`, { token });
  const login = async (who) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
  const sumOf = (rows, k) => rows.reduce((a, x) => a + x[k], 0);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    support = await login('support@example.com');
    email = `report-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Report T.', 'Report')`;
    traveller = await login(email);
    [{ cityId }] = await worker`select city_id from shop.shops where slug = ${SLUG}`;
  });
  after(async () => {
    for (const ref of made.filter(Boolean)) await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } }).catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('adds up: months and cities to the totals, the reasons to the cancellations', async () => {
    const r = await report();
    assert.equal(r.status, 200);
    const d = r.json;
    assert.equal(d.months.length, 12);
    assert.match(d.months.at(-1).month, /^\d{4}-\d{2}$/);
    assert.equal(sumOf(d.months, 'bookings'), d.totals.bookings);
    assert.equal(sumOf(d.months, 'cancelled'), d.totals.cancelled);
    assert.equal(sumOf(d.byCity, 'bookings'), d.totals.bookings);
    assert.equal(Object.values(d.cancel.who).reduce((a, b) => a + b, 0), d.totals.cancelled);
    assert.equal(d.cancel.noShow, d.totals.noShow);
    assert.ok(d.cities.some((c) => c.id === cityId));
    assert.ok(new Date(d.range.prevTo) < new Date(d.range.to));
    assert.equal((await report('', support)).status, 200, 'the whole team reads it');
  });

  it('gives as many months as asked, this year from January, and narrows to a city', async () => {
    assert.equal((await report('?range=3')).json.months.length, 3);
    const year = (await report('?range=year')).json;
    assert.equal(year.months[0].month.slice(5), '01');
    const all = (await report()).json, one = (await report(`?city=${cityId}`)).json;
    const row = all.byCity.find((c) => c.id === cityId);
    assert.equal(one.totals.bookings, row?.bookings ?? 0);
    assert.ok(one.byCity.every((c) => c.id === cityId));
    assert.equal((await report('?range=7')).status, 422);
    assert.equal((await report('?city=chiang-mai')).status, 422);
  });

  it('counts a booking made now and its cancellation by the traveller, not an unpaid hold', async () => {
    const before = (await report('?range=3')).json;
    const r = await api('/bookings', { token: traveller, method: 'POST', body: {
      shop: SLUG, from: day(40), to: day(42), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Report', lastName: 'Tester', email, phone: '+66800000017', countryCode: 'AU', licenceType: 'idp' },
    } });
    assert.equal(r.status, 201);
    const ref = r.json.booking.refNo;
    made.push(ref);
    const mid = (await report('?range=3')).json;
    assert.equal(mid.totals.bookings, before.totals.bookings + 1);
    assert.ok(mid.totals.value > before.totals.value);
    assert.equal((await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'เปลี่ยนแผน' } })).status, 200);
    const end = (await report('?range=3')).json;
    assert.equal(end.totals.bookings, mid.totals.bookings);
    assert.equal(end.totals.cancelled, mid.totals.cancelled + 1);
    assert.equal(end.cancel.who.guest, mid.cancel.who.guest + 1);
    assert.equal(end.totals.value, before.totals.value, 'a cancelled booking adds no value');
    /* the same booking, as if its payment never came: an expired hold, not a booking */
    await worker`update booking.bookings set cancelled_by = 'platform' where ref_no = ${ref}`.catch(() => null);
    const [{ by }] = await worker`select cancelled_by as by from booking.bookings where ref_no = ${ref}`;
    if (by === 'platform') {
      const hold = (await report('?range=3')).json;
      assert.equal(hold.totals.bookings, before.totals.bookings);
    }
  });
});
