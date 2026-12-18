/* What phases 1–4 left (docs/DATA-SOURCE-AUDIT.md section 10): the tabs of the shop's การจอง counted by the server
   over every booking (D23), and the values that were still written into the code, now in ค่าตั้งค่ากลาง (0066):
   minutes late that add a rental day, the step a price per day rounds to, the days to answer a complaint, the shops'
   cancel line and the bikes an application needs. Every value it changes it puts back. Unit tests always run; the
   rest needs DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { forgetSettings, settingsOf } from '../lib/settings.js';
import { addDays, quote, rentalDays } from '../lib/pricing.js';
import { SETTINGS } from '../../src/config.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('rental days and rounding from the settings (0066)', () => {
  /* settingsOf over a stand-in database that has only these rows */
  const withRows = async (rows) => { forgetSettings(); await settingsOf(async () => rows); };
  after(() => forgetSettings());

  it('counts a day more only past booking.late_day_minutes', async () => {
    assert.equal(SETTINGS['booking.late_day_minutes'], 60);
    assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '11:00'), 3);
    assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '11:30'), 4);
    await withRows([{ key: 'booking.late_day_minutes', value: 120 }]);
    assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '11:30'), 3);
    assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '12:30'), 4);
    await withRows([{ key: 'booking.late_day_minutes', value: 0 }]);
    assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '10:01'), 4);
    forgetSettings();
  });

  it('rounds a price per day to steps of pricing.round_to', () => {
    const line = { basePricePerDay: 30260, engineCc: 125 }, plan = { includesInsurance: false };
    assert.equal(quote(line, plan, [null]).total, 30500);   // ฿5 by default
    assert.equal(quote(line, plan, [null], [], { ...SETTINGS, 'pricing.round_to': 1000 }).total, 30000);
    assert.equal(quote(line, plan, [null], [], { ...SETTINGS, 'pricing.round_to': 100 }).total, 30300);
  });
});

describe('what phases 1–4 left', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, demo, nimman;
  const changed = new Map();   // key → the value to put back
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await a.request(path, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = (path, init = {}) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const set = async (key, value) => {
    const s = (await adm('/settings')).json.settings.find((x) => x.key === key);
    assert.ok(s, `${key} is in sys.settings (0066)`);
    if (s.value === value) return;   // the back office refuses an unchanged value
    if (!changed.has(key)) changed.set(key, s.value);
    const r = await adm(`/settings/${key}`, { method: 'PUT', body: { value, reason: 'ทดสอบค่าที่ค้างจากเฟส 1–4', rowVersion: s.rowVersion } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    forgetSettings();
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    demo = await login('demo@example.com');
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
  });
  after(async () => {
    for (const [key, value] of changed) await set(key, value).catch((e) => console.error(`${key} not put back`, e.message));
    forgetSettings();
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('counts every tab of การจอง on the server, however few bookings are loaded (D23)', async () => {
    const r = await call(app, '/api/partner/bookings?detail=1&limit=1', { token: demo, shop: nimman });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.bookings.length <= 1);
    const [want] = await adminDb`with b as (select status, (pick_at at time zone 'Asia/Bangkok')::date as f, (return_at at time zone 'Asia/Bangkok')::date as t,
                                                   (now() at time zone 'Asia/Bangkok')::date as d
                                            from booking.bookings where shop_id = ${nimman} and status <> 'awaiting_payment')
      select count(*) filter (where status = 'confirmed')::int as upcoming,
             count(*) filter (where (status = 'confirmed' and f <= d) or (status = 'picked_up' and t <= d))::int as today,
             count(*) filter (where status = 'picked_up')::int as riding, count(*) filter (where status in ('returned', 'no_show'))::int as past,
             count(*) filter (where status = 'cancelled')::int as cancelled, count(*)::int as all from b`;
    assert.deepEqual(r.json.counts, want);
    assert.ok(want.all > 1, 'the demo shop has more bookings than this page loads');
    /* the next page is the next booking, not the same one */
    const next = await call(app, '/api/partner/bookings?detail=1&limit=1&offset=1', { token: demo, shop: nimman });
    assert.notEqual(next.json.bookings[0]?.refNo, r.json.bookings[0]?.refNo);
    /* another shop's member gets nothing of nimman's */
    const other = await login('reviewer1@example.com');
    assert.notEqual((await call(app, '/api/partner/bookings?detail=1&limit=1', { token: other, shop: nimman })).status, 200);
  });

  it('prices a period with the late-day minutes the team set', async () => {
    const from = addDays(todayTh(), 60), to = addDays(from, 3);
    const days = async () => {
      const r = await call(app, `/api/shops/nimman-wheels?from=${from}&to=${to}&pick=10:00&drop=11:30`);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const q = r.json.lines.flatMap((l) => l.plans).find((p) => p.quote)?.quote;
      return Math.round(q.total / q.perDay);
    };
    await set('booking.late_day_minutes', 60);
    assert.equal(await days(), 4);
    await set('booking.late_day_minutes', 120);
    assert.equal(await days(), 3);
  });

  it('gives a complaint the days to answer the team set, and the back office its lines', async () => {
    await set('admin.complaint_due_days', 5);
    const [b] = await adminDb`select ref_no from booking.bookings where status <> 'awaiting_payment' order by created_at desc limit 1`;
    const opened = await adm('/complaints', { method: 'POST', body: { bookingRef: b.refNo, raisedBy: 'customer', kind: 'service', title: 'ทดสอบกำหนดตอบ', detail: 'ทดสอบกำหนดตอบจากค่าตั้งค่า' } });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    const ref = opened.json.complaint.refNo;
    const [x] = await adminDb`select extract(epoch from due_at - created_at) / 86400 as days from booking.complaints where ref_no = ${ref}`;
    assert.ok(Math.abs(Number(x.days) - 5) < 0.01, `due in ${x.days} days`);
    assert.equal((await adm('/complaints?filter=all')).json.kpi.dueDays, 5);
    assert.equal((await adm(`/complaints/${ref}/close`, { method: 'POST', body: { outcome: 'withdrawn', outcomeNote: 'ปิดหลังทดสอบ' } })).status, 200);

    await set('admin.shop_cancel_max', 0.05);
    assert.equal((await adm(`/shops/${nimman}/page`)).json.kpi.cancelMax, 0.05);
    await set('new_shop.min_bikes', 8);
    assert.equal((await adm('/applications?status=all&limit=1')).json.minBikes, 8);
  });

  it('keeps the settings in their ranges', async () => {
    for (const [key, bad] of [['booking.late_day_minutes', 600], ['pricing.round_to', 50], ['new_shop.min_bikes', 0], ['admin.shop_cancel_max', 0.9]]) {
      const s = (await adm('/settings')).json.settings.find((x) => x.key === key);
      const r = await adm(`/settings/${key}`, { method: 'PUT', body: { value: bad, reason: 'ทดสอบช่วงค่า', rowVersion: s.rowVersion } });
      assert.equal(r.json.error, 'out_of_range', key);
    }
  });
});
