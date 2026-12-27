/* What the tests of holds and repeated bookings stand on: the two servers on the test database, travellers of their own, and a
   shop of its own (open day and night, one model at ฿250 a day, a trip and a package) whose bikes a test counts. */
import assert from 'node:assert/strict';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { unnamed } from '../../src/apps/admin/audit-words.js';

export const ready = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
export const SKIP = !ready && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL';
/* counted from when the test file began: one still running as midnight passes checks the day it booked, not the next one */
const BEGAN = Date.now();
/** today in Thailand as this is asked, and not as the file began: what the database calls today (pay.today) */
export const today = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
export const day = (n) => new Date(BEGAN + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const SECRET = 'test-secret-'.padEnd(40, 'x');
const quiet = { error: process.env.SHOW_ERRORS ? console.error : () => {}, info: () => {}, log: () => {} };
/* the limits as they are set, not the raised ones of the suite */
export const REAL_LIMITS = { BOOKING_MAX_OPEN: '', BOOKING_MAX_OPEN_BIKES: '', BOOKING_MAX_OPEN_BIKES_PER_SHOP: '' };

export async function world({ storage } = {}) {
  const sql = connect(process.env.DATABASE_URL, { max: 12 }), worker = connect(process.env.DATABASE_WORKER_URL, { max: 8 }), adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
  const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = '';
  const owner = connect(u.href, { max: 4 });
  /* how often two pieces of work waited for each other for good in this database, ever (a session tells of it when it ends): none may in a test, tried again or not */
  const clashes = async () => (await owner`select deadlocks::int as n from pg_stat_database where datname = current_database()`)[0].n, clashesBefore = await clashes();
  const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
  const make = (env = {}, more = {}) => createApp({ ...more, sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: quiet, ...(storage && { storage }), env: { ...process.env, ...env } });
  const app = make(), limited = make(REAL_LIMITS), admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: quiet, ...(storage && { storage }) });
  const call = async (a, path, { token, shop, key, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }), ...(key && { 'idempotency-key': key }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, text, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = (path, init) => call(app, `/api${path}`, init);
  const login = async (email) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  let n = 0;
  const newUser = async (tag = 'hold', { name = `${tag} T.`, language = 'th' } = {}) => {
    const email = `${tag}-${Date.now()}-${++n}@example.com`;
    const [{ id }] = await worker`insert into core.users (email, display_name, first_name, language) values (${email}, ${name}, ${tag}, ${language}) returning id`;
    return { id, email, token: await login(email) };
  };
  const staff = await login('admin@example.com'), boss = await newUser('boss');
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const shops = [];
  const newShop = async ({ units = 1, model = 'scoopy' } = {}) => {
    const slug = `hold-${Date.now().toString(36)}-${++n}`;
    const [s] = await owner`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, email, open_time, close_time, deposit_per_bike, commission_rate, status)
      select ${slug}, ${`ร้าน ${slug}`}, ${slug}, city_id, area_name, location, '0899999999', ${`${slug}@example.com`}, '00:00', '23:59', 200000, 0.12, 'active' from shop.shops where slug = 'nimman-wheels' returning id, city_id`;
    await owner`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days) values (${s.id}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', 24, 1)`;
    const [{ id: line }] = await owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${s.id}, id, ${units}, 25000 from catalog.bike_models where code = ${model} returning id`;
    await owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${s.id}, ${line}, d::date, ${units} from generate_series(current_date - 1, current_date + 200, interval '1 day') d`;
    await owner`insert into shop.shop_members (shop_id, user_id, role) values (${s.id}, ${boss.id}, 'owner')`;
    shops.push(s.id);
    return { id: s.id, slug, line, cityId: s.cityId, model };
  };
  /** a trip of the shop leaving every day at 09:00, and a package of it with the shop's bike */
  const newTrip = async (shop, { seats = 4 } = {}) => {
    const slug = `t-${shop.slug}-${++n}`;
    const [t] = await owner`insert into tour.trips (shop_id, city_id, slug, category, title_th, title_en, pricing, adult_price, seats, duration_minutes, meeting_point_th, cancel_hours, status, verified_at, verified_by)
      values (${shop.id}, ${shop.cityId}, ${slug}, 'land', 'ทริปทดสอบกันที่นั่ง', 'Held seats trip', 'person', 50000, ${seats}, 120, 'หน้าร้าน', 24, 'published', now(), ${boss.id}) returning id`;
    const [d] = await owner`insert into tour.departures (trip_id, shop_id, start_time) values (${t.id}, ${shop.id}, '09:00') returning id`;
    const [p] = await owner`insert into tour.packages (shop_id, slug, trip_id, bike_model_id, min_days, discount_type, discount_value, status, verified_at, verified_by)
      select ${shop.id}, ${`p-${slug}`}, ${t.id}, id, 1, 'baht', 10000, 'published', now(), ${boss.id} from catalog.bike_models where code = ${shop.model} returning id`;
    return { id: t.id, slug, departureId: d.id, packageId: p.id };
  };
  const guest = (who, extra = {}) => ({ firstName: 'สมชาย', lastName: 'ใจดีมาก', email: who.email, phone: '0898765432', countryCode: 'TH', licenceType: 'th', ...extra });
  const want = (shop, who, extra = {}) => ({ shop: shop.slug, from: day(30), to: day(31), pick: '10:00', drop: '10:00', lines: [{ model: shop.model, plan: 'flex', qty: 1 }], guest: guest(who), ...extra });
  /** POST /bookings as this traveller · on: another app (the real limits), key: Idempotency-Key */
  const book = (shop, who, extra, { on = app, key } = {}) => call(on, '/api/bookings', { token: who.token, method: 'POST', key, body: want(shop, who, extra) });
  const hold = async (shop, who, extra, how) => { const r = await book(shop, who, extra, how); assert.equal(r.status, 201, r.text); assert.equal(r.json.booking.status, 'awaiting_payment'); return r.json.booking; };
  const pay = (ref, who, on = app) => call(on, `/api/bookings/${ref}/simulate-payment`, { token: who.token, method: 'POST', body: {} });
  const read = async (ref, who) => (await api(`/bookings/${ref}`, { token: who.token })).json.booking;
  const bookTrip = (trip, who, extra = {}, { key } = {}) => call(app, '/api/tour-bookings', { token: who.token, method: 'POST', key, body: { city: 'cnx', trip: trip.slug, departureId: trip.departureId, day: day(30), adults: 1,
    guest: { firstName: 'สมชาย', lastName: 'ใจดีมาก', email: who.email, phone: '0898765432' }, ...extra } });
  /** the hold's time: `seconds` from now by the database's clock (0 or less: it has run out) */
  const endsIn = (ref, seconds) => owner`update booking.booking_fees set expires_at = clock_timestamp() + make_interval(secs => ${seconds}) where booking_id = (select id from booking.bookings where ref_no = ${ref})`;
  /* straight from the tables, past the API: what is there with nothing having asked for it to be released */
  const row = async (ref) => (await owner`select b.*, f.expires_at, f.paid_at, f.paid_amount, f.paid_via, f.fee_amount from booking.bookings b left join booking.booking_fees f on f.booking_id = b.id where b.ref_no = ${ref}`)[0];
  const sold = async (shop, d = day(30)) => (await owner`select units_sold from shop.inventory_days where fleet_line_id = ${shop.line} and day = ${d}`)[0].unitsSold;
  const seats = async (trip, d = day(30)) => (await owner`select seats_sold from tour.departure_days where departure_id = ${trip.departureId} and day = ${d}`)[0]?.seatsSold ?? 0;
  const mails = (id) => owner`select event_type, payload from sys.outbox where aggregate_id = ${id} order by id`;
  /** bikes free as the shop's page and the search say */
  const free = async (shop, period = {}) => { const q = new URLSearchParams({ from: day(30), to: day(31), pick: '10:00', drop: '10:00', ...period }); return (await api(`/shops/${shop.slug}?${q}`)).json.lines[0].left; };
  const shopApi = (shop, path, init) => api(`/partner${path}`, { token: boss.token, shop: shop.id, ...init });
  const set = async (key, value) => {
    const s = (await adm('/settings')).json.settings.find((x) => x.key === key);
    if (s.value !== value) { const r = await adm(`/settings/${key}`, { method: 'PUT', body: { value, reason: 'ทดสอบการกันรถ', rowVersion: s.rowVersion } }); assert.equal(r.status, 200, r.text);
      if (r.json.setting.next) await owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update sys.settings set value = next_value, next_at = null, next_value = null, next_by = null where key = ${key}`; }); }   // raised money settings count a day later (0123): the day is over
    return s.value;
  };
  /** this admin has been one for `days` (0122: only the database sets it, so it is moved past its triggers) */
  /** the transaction goes on as this user, just signed in (0155: an approval of money going out is checked against the sign-in) */
  const signedIn = async (tx, id, { method = 'dev', minutes = 0, app: site = 'admin' } = {}) => { const token = crypto.randomUUID();
    if (id) await owner`insert into auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") select id::text, coalesce(display_name, email), email, true, now(), now() from core.users where id = ${id} on conflict do nothing`;   // one of the sample data has never signed in
    if (id) await owner`insert into auth.session (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "signInMethod", "signInApp") values (${crypto.randomUUID()}, ${id}, ${token}, now() + interval '1 day', now() - make_interval(mins => ${minutes}), now(), ${method}, ${site})`;
    await tx`select set_config('app.user_id', ${id ?? ''}, true), set_config('app.session', ${id ? token : ''}, true)`; return token; };
  const adminFor = (id, days = 30) => owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update core.platform_staff set admin_since = clock_timestamp() - make_interval(secs => ${days * 86400}) where user_id = ${id} and admin_since is not null`; });
  /* what the history shows of all the tests did so far is in Thai: a name with no word goes into src/apps/admin/audit-words.js */
  const close = async () => {
    const nameless = unnamed(await owner`select distinct action, before, after, program_name from sys.audit_log`);
    if (shops.length) await owner`update shop.shops set status = 'closed', closed_at = now() where id = any(${shops}::uuid[])`;
    await Promise.all([sql.end(), worker.end(), adminDb.end()]);
    await auth.close();
    await new Promise((ok) => { setTimeout(ok, 200); });
    const clashed = await clashes() - clashesBefore; await owner.end();
    assert.deepEqual(nameless, [], 'in sys.audit_log with no word in src/apps/admin/audit-words.js');
    assert.equal(clashed, 0, 'deadlocks: see the order of locks in db/migrations/0126_one_lock_order.sql');
  };
  return { sql, worker, owner, auth, app, limited, admin, make, call, api, adm, staff, boss, newUser, newShop, newTrip, guest, want, book, hold, pay, read, bookTrip, endsIn, row, sold, seats, mails, free, shopApi, set, adminFor, signedIn, close };
}
