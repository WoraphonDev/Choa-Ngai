/* ค่าจอง (KickRent รอบ 1 ชุดที่ 1; lib/booking-fee.js, 0085_booking_fees.sql): the amounts of the spec's tables (ข้อ 5), who
   gets the lower fee for renting again, that a booking keeps its terms, that bookings from before have none, and that no
   shop sees a fee and no traveller a rate. The amounts expected here are typed from the spec, never worked out with the
   code under test. A shop of its own, so any total can be made; its rows stay in the test database, the shop closed.
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect, withCtx } from '../db.js';
import { feeOf } from '../lib/booking-fee.js';
import { forgetSettings } from '../lib/settings.js';
import { paying } from './pay.js';

const TERMS = { rate: 0.12, min: 3000, round: 10, repeatDiscount: 0.5, vatRegistered: false };
/* baht: [base, fee] · spec ข้อ 5, and SRV-3.1-02 around the minimum and the rounding */
const FIRST = [[200, 30], [280, 30], [750, 90], [1120, 130], [2500, 300], [3000, 360], [250, 30], [291, 30], [292, 40], [374, 40], [375, 50], [450, 50], [525, 60], [575, 70], [660, 80]];
/* renting again · 750 → 45 is halfway, up · 575 → 34.50 is 30, not 40 (rounded once, never to a baht first) */
const AGAIN = [[280, 30], [500, 30], [575, 30], [583, 30], [584, 40], [585, 40], [749, 40], [750, 50], [1120, 70], [2500, 150]];

describe('the booking fee, as the spec\'s tables have it', () => {
  it('a first rental', () => { for (const [base, fee] of FIRST) assert.equal(feeOf(base * 100, TERMS).fee, fee * 100, String(base)); });
  it('renting from the shop again: half, never under the minimum, rounded once', () => {
    for (const [base, fee] of AGAIN) assert.equal(feeOf(base * 100, TERMS, true).fee, fee * 100, String(base));
    assert.equal(feeOf(75000, TERMS, true).full, 9000);
  });
  it('the VAT inside it, once the platform is registered', () => {
    for (const [base, fee, vat, net] of [[200, 3000, 196, 2804], [750, 9000, 589, 8411], [1120, 13000, 850, 12150], [2500, 30000, 1963, 28037]]) {
      const f = feeOf(base * 100, { ...TERMS, vatRegistered: true });
      assert.deepEqual([f.fee, f.vat, f.net], [fee, vat, net], String(base));
    }
    assert.deepEqual([feeOf(75000, TERMS).vat, feeOf(75000, TERMS).net], [0, 9000]);
  });
  it('rates of 0 and 100%, a rate of two decimals, a total of nothing', () => {
    assert.equal(feeOf(75000, { ...TERMS, rate: 0 }).fee, 3000);
    assert.equal(feeOf(75000, { ...TERMS, rate: 1 }).fee, 75000);
    assert.equal(feeOf(1000000, { ...TERMS, rate: 0.011 }).fee, 11000);
    assert.equal(feeOf(0, TERMS).fee, 3000);
  });
});

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('the booking fee in bookings', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, owner, auth, app, admin, staff, boss, A, B;
  const settings = new Map();
  let n = 0;
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const newUser = async (tag = 'fee') => {
    const email = `${tag}-${Date.now()}-${++n}@example.com`;
    const [{ id }] = await worker`insert into core.users (email, display_name, first_name) values (${email}, ${`${tag} T.`}, ${tag}) returning id`;
    return { id, email, token: await login(email) };
  };
  const guest = (u) => ({ firstName: 'Fee', lastName: 'Tester', email: u.email, phone: '+66800000021', countryCode: 'DE', licenceType: 'idp' });
  /* a shop with one model at ฿250 a day (999 bikes) and an add-on, with plans as an approved shop gets them */
  const newShop = async (slug) => {
    const [{ id }] = await owner`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, open_time, close_time, deposit_per_bike, commission_rate, status)
      select ${slug}, ${`ร้าน ${slug}`}, ${slug}, city_id, area_name, location, '0800000000', '00:00', '23:59', 200000, 0.12, 'active' from shop.shops where slug = 'nimman-wheels' returning id`;
    await owner`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days) values (${id}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', 24, 1)`;
    const [{ id: line }] = await owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${id}, id, 999, 25000 from catalog.bike_models where code = 'scoopy' returning id`;
    await owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${id}, ${line}, d::date, 999 from generate_series(current_date, current_date + 200, interval '1 day') d`;
    await owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${id}, 'extra', 'ของเสริม', 'Extra', 0, 'rental')`;
    await owner`insert into shop.shop_members (shop_id, user_id, role) values (${id}, ${boss.id}, 'owner')`;
    return { id, slug, line };
  };
  /* a rental of exactly `base` baht: the bike at a price the site charges as it is (steps of ฿5), the rest an add-on */
  const priced = async (shop, base) => {
    const rent = Math.floor(base / 5) * 5;
    await owner`update shop.fleet_lines set base_price_per_day = ${rent * 100} where id = ${shop.line}`;
    await owner`update shop.addons set price = ${(base - rent) * 100} where shop_id = ${shop.id} and code = 'extra'`;
  };
  const wanted = (shop, extra = {}) => { const from = 20 + (n++ % 150); return { shop: shop.slug, from: day(from), to: day(from + 1), pick: '10:00', drop: '10:00', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], addons: ['extra'], ...extra }; };
  const book = async (u, shop, extra) => {
    const r = await api('/bookings', { token: u.token, method: 'POST', body: { ...wanted(shop, extra), guest: guest(u) } });
    assert.equal(r.status, 201, r.text);
    return r.json.booking;
  };
  const row = async (ref) => (await worker`select f.* from booking.booking_fees f join booking.bookings b on b.id = f.booking_id where b.ref_no = ${ref}`)[0] ?? null;
  const setTo = (ref, status) => worker`update booking.bookings set status = ${status}, ${status === 'cancelled' ? worker`cancelled_at = now(), cancelled_by = 'guest'` : status === 'returned' ? worker`picked_up_at = now(), returned_at = now()` : worker`picked_up_at = now()`} where ref_no = ${ref}`;
  /** someone who rented from the shop before and brought the bike back */
  const regular = async (shop) => { const u = await newUser('again'); await setTo((await book(u, shop)).refNo, 'returned'); return u; };
  const set = async (key, value) => {
    const s = (await adm('/settings')).json.settings.find((x) => x.key === key);
    if (s.value === value) return;
    if (!settings.has(key)) settings.set(key, s.value);
    const r = await adm(`/settings/${key}`, { method: 'PUT', body: { value, reason: 'ทดสอบค่าจอง', rowVersion: s.rowVersion } });
    assert.equal(r.status, 200, r.text);
  };
  const putBack = async () => { for (const [k, v] of settings) await set(k, v); };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = '';
    owner = connect(u.href, { max: 1 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    boss = await newUser('boss');
    A = await newShop(`fee-shop-a-${Date.now()}`); B = await newShop(`fee-shop-b-${Date.now()}`);
  });
  after(async () => {
    if (admin) await putBack();
    forgetSettings();
    if (owner && A) await owner`update shop.shops set status = 'suspended' where id = any(${[A.id, B?.id].filter(Boolean)}::uuid[])`;
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end(), owner?.end()]);
    await auth?.close();
  });

  it('SRV-2-01 · starts with the spec\'s values', async () => {
    const all = Object.fromEntries((await adm('/settings')).json.settings.map((s) => [s.key, [s.value, s.defaultValue]]));
    assert.deepEqual([all['booking_fee.rate'], all['booking_fee.min_amount'], all['booking_fee.repeat_discount'], all['booking_fee.vat_registered'], all['new_shop.commission_rate']],
      [[0.12, 0.12], [3000, 3000], [0.5, 0.5], [false, false], [0, 0]]);
    assert.deepEqual(all['commission.rate'], [0.12, 0.12]);   // the older shops' stays until the launch command
  });

  it('SRV-3.1-01, 02, 08 · books at the amounts of the table, the fee apart from the total', async () => {
    for (const [base, fee] of FIRST) {
      await priced(A, base);
      const u = await newUser(), b = await book(u, A), f = await row(b.refNo);
      assert.deepEqual([b.totalAmount, b.payAtShopAmount, b.bookingFee, b.payTotal], [base * 100, base * 100, { amount: fee * 100, saved: 0 }, (base + fee) * 100], String(base));
      assert.deepEqual([f.baseAmount, f.rate, f.appliedRate, f.minAmount, f.discountReason, f.feeAmount, f.vatRegistered], [base * 100, 0.12, 0.12, 3000, null, fee * 100, false]);
    }
  });

  it('SRV-3.1-03, 04 · half for renting again', async () => {
    await priced(A, 750);
    const u = await regular(A);
    for (const [base, fee] of AGAIN) {
      await priced(A, base);
      const b = await book(u, A), f = await row(b.refNo);
      assert.deepEqual([b.bookingFee.amount, b.payTotal, f.appliedRate, f.discountReason], [fee * 100, (base + fee) * 100, 0.06, 'repeat'], String(base));
    }
    await priced(A, 750);
    assert.equal((await book(u, A)).bookingFee.saved, 4000);   // "ลดค่าจองลูกค้าเดิม 40 บาท"
  });

  it('SRV-3.1-05, 06 · only a rental at this shop, on this account, brought back', async () => {
    await priced(A, 750); await priced(B, 750);
    const after = async (shop, status) => { const u = await newUser(); await setTo((await book(u, shop)).refNo, status); return u; };
    for (const [who, u, fee] of [['returned here', await after(A, 'returned'), 5000], ['never rented', await newUser(), 9000], ['cancelled', await after(A, 'cancelled'), 9000],
      ['did not come', await after(A, 'no_show'), 9000], ['out now', await after(A, 'picked_up'), 9000], ['another shop', await after(B, 'returned'), 9000]]) {
      assert.equal((await book(u, A)).bookingFee.amount, fee, who);
    }
    const u = await newUser(), first = await book(u, A);
    await setTo(first.refNo, 'picked_up');
    const second = await book(u, A);
    await setTo(first.refNo, 'returned');
    assert.equal((await api(`/bookings/${second.refNo}`, { token: u.token })).json.booking.bookingFee.amount, 9000);
    assert.equal((await book(u, A)).bookingFee.amount, 5000);
  });

  it('several bikes in one booking: one fee on them all (4 bikes, 3 days, ฿250 → ฿360), the minimum once', async () => {
    await priced(A, 250);
    const from = day(30), to = day(33), u = await newUser();
    const b = await book(u, A, { from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 4 }] });
    assert.deepEqual([b.totalAmount, b.bookingFee.amount, b.payTotal], [300000, 36000, 336000]);
    await priced(A, 100);
    assert.equal((await book(await newUser(), A, { lines: [{ model: 'scoopy', plan: 'flex', qty: 2 }] })).bookingFee.amount, 3000);
  });

  it('SRV-3.1-07 · on rent, add-ons and the package\'s discount; a long-stay discount counts once; never the trip or the deposit', async () => {
    await owner`update shop.fleet_lines set base_price_per_day = 60000 where id = ${A.line}`;
    await owner`update shop.addons set price = 15000 where shop_id = ${A.id}`;
    const b = await book(await newUser(), A);
    assert.deepEqual([b.rentAmount, b.addonsAmount, b.depositAmount, b.bookingFee.amount], [60000, 15000, 200000, 9000]);
    /* ฿100 × 10 days less 25% = ฿750: discount_amount says ฿250 was taken off, already gone from the total */
    await priced(A, 100);
    const [deal] = await owner`insert into shop.long_stay_discounts (shop_id, min_days, discount_pct, label_th) values (${A.id}, 7, 25, 'ดีล') returning id`;
    const long = await book(await newUser(), A, { from: day(40), to: day(50) });
    assert.deepEqual([long.totalAmount, long.discountAmount, long.bookingFee.amount], [75000, 25000, 9000]);
    await owner`update shop.long_stay_discounts set archived_at = now() where id = ${deal.id}`;
    /* a package: ฿800 of rent − ฿50, with a trip of ฿1,000 beside it */
    const [trip] = await owner`select t.id, s.id as shop_id from tour.trips t join shop.shops s on s.id = t.shop_id where t.slug = 'chiang-mai-mon-jam-ride'`;
    const [old] = await owner`select adult_price, pricing from tour.trips where id = ${trip.id}`;
    const [pkg] = await owner`select p.id, p.discount_type, p.discount_value, p.min_days, m.code from tour.packages p join catalog.bike_models m on m.id = p.bike_model_id where p.slug = 'adv160-mon-jam'`;
    const [dep] = await owner`select id from tour.departures where trip_id = ${trip.id} and archived_at is null limit 1`;
    let at = 60; while (new Date(`${day(at)}T00:00:00Z`).getUTCDay() !== 6) at++;
    await owner`alter table tour.packages disable trigger user`; await owner`alter table tour.trips disable trigger user`;
    try {
      await owner`update tour.packages set discount_type = 'baht', discount_value = 5000 where id = ${pkg.id}`;
      await owner`update tour.trips set adult_price = 100000 where id = ${trip.id}`;
      await owner`update shop.inventory_days i set price_per_day = 40000 from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
        where f.id = i.fleet_line_id and f.shop_id = ${trip.shopId} and m.code = 'adv160' and i.day between ${day(at)}::date and ${day(at + 1)}::date`;
      const body = { shop: 'nimman-wheels', from: day(at), to: day(at + 2), pick: '10:00', drop: '10:00', lines: [{ model: 'adv160', plan: 'flex', qty: 1 }], addons: [],
        package: { id: pkg.id, departureId: dep.id, day: day(at), adults: 1 } };
      const u = await newUser(), q = await api('/bookings/quote', { method: 'POST', body });
      assert.deepEqual([q.json.quote?.rentAmount, q.json.quote?.packageDiscount, q.json.quote?.totalAmount, q.json.quote?.bookingFee.amount], [80000, 5000, 75000, 9000], q.text);
      const made = await api('/bookings', { token: u.token, method: 'POST', body: { ...body, guest: guest(u) } });
      assert.deepEqual([made.json.booking?.totalAmount, made.json.booking?.bookingFee.amount], [75000, 9000], made.text);
      /* the trip goes and the discount with it: the rent is ฿800 again, the fee stays (สเปก 3.14 ข้อ 3) */
      const gone = await api(`/tour-bookings/${made.json.tourBooking.ref}/cancel`, { token: u.token, method: 'POST', body: {} });
      assert.equal(gone.status, 200, gone.text);
      const now = (await api(`/bookings/${made.json.booking.refNo}`, { token: u.token })).json.booking;
      assert.deepEqual([now.totalAmount, now.bookingFee.amount, now.payTotal], [80000, 9000, 89000]);
      await api(`/bookings/${made.json.booking.refNo}/cancel`, { token: u.token, method: 'POST', body: {} });
    } finally {
      await owner`update tour.packages set discount_type = ${pkg.discountType}, discount_value = ${pkg.discountValue} where id = ${pkg.id}`;
      await owner`update tour.trips set adult_price = ${old.adultPrice} where id = ${trip.id}`;
      await owner`update shop.inventory_days i set price_per_day = null from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
        where f.id = i.fleet_line_id and f.shop_id = ${trip.shopId} and m.code = 'adv160' and i.day between ${day(at)}::date and ${day(at + 1)}::date`;
      await owner`alter table tour.packages enable trigger user`; await owner`alter table tour.trips enable trigger user`;
    }
  });

  it('SRV-3.1-09 · amounts sent with the request change nothing', async () => {
    await priced(A, 750);
    const b = await book(await newUser(), A, { bookingFee: 100, feeAmount: 100, rate: 0, repeat: true, discountReason: 'repeat' });
    assert.equal(b.bookingFee.amount, 9000);
  });

  it('SRV-3.1-10 · the same price in the search, on the shop\'s page, in the summary and booked, for each person', async () => {
    await priced(A, 750);
    const again = await regular(A), first = await newUser();
    for (const [u, fee, total] of [[again, 5000, 80000], [first, 9000, 84000], [null, 9000, 84000]]) {
      const want = wanted(A), q = `from=${want.from}&to=${want.to}&pick=10:00&drop=10:00`, token = u?.token;
      const found = (await api(`/search?${q}&city=cnx`, { token })).json.results.find((s) => s.slug === A.slug);
      const page = (await api(`/shops/${A.slug}?${q}`, { token })).json.lines[0].plans[0];
      const quoted = (await api('/bookings/quote', { token, method: 'POST', body: want })).json.quote;
      for (const p of [found.cheapest, found.offers[0].plans[0], page, quoted]) assert.deepEqual([p.bookingFee.amount, p.payTotal], [fee, total]);
      /* no dates: one day at the base price */
      const one = (await api('/shops', { token })).json.shops.find((s) => s.slug === A.slug).lines[0].oneDay, on = (await api(`/shops/${A.slug}`, { token })).json.lines[0].oneDay;
      for (const p of [one, on]) assert.deepEqual([p.totalAmount, p.bookingFee.amount, p.payTotal], [75000, fee, total]);
      if (u) assert.deepEqual([(await book(u, A)).payTotal], [total]);
    }
  });

  it('sorts by price with the fee in it', async () => {
    await priced(A, 1000); await priced(B, 990);
    const u = await regular(A), w = wanted(A);
    const order = async (token) => (await api(`/search?from=${w.from}&to=${w.to}&city=cnx&sort=price`, { token })).json.results.map((s) => s.slug).filter((s) => [A.slug, B.slug].includes(s));
    assert.deepEqual(await order(u.token), [A.slug, B.slug]);   // 1,000 + 60 before 990 + 119
    assert.deepEqual(await order(), [B.slug, A.slug]);
  });

  it('one person\'s prices are kept for nobody else', async () => {
    const u = await regular(A), w = wanted(A);
    for (const path of ['/shops', `/shops/${A.slug}`, `/search?from=${w.from}&to=${w.to}&city=cnx`]) {
      const mine = await api(path, { token: u.token }), any = await api(path);
      assert.equal(mine.headers.get('cache-control'), 'no-store', path);
      assert.match(any.headers.get('cache-control'), /no-store|private/, path);
      for (const r of [mine, any]) assert.match(r.headers.get('vary') || '', /Cookie, Authorization/, path);
    }
  });

  it('a price that moved since the page showed it is confirmed again, and nothing is booked meanwhile', async () => {
    await priced(A, 750);
    const u = await newUser(), body = { ...wanted(A), guest: guest(u) };
    const send = (expected) => api('/bookings', { token: u.token, method: 'POST', body: { ...body, expected } });
    for (const old of [{ totalAmount: 70000, bookingFee: 9000 }, { totalAmount: 75000, bookingFee: 8000 }]) {
      const r = await send(old);
      assert.deepEqual([r.status, r.json], [409, { error: 'price_changed', totalAmount: 75000, bookingFee: { amount: 9000, saved: 0 }, payTotal: 84000 }]);
    }
    assert.equal((await api('/me/bookings?tab=all', { token: u.token })).json.bookings.length, 0);
    assert.equal((await send({ totalAmount: 75000, bookingFee: 9000 })).status, 201);
    const [short] = (await api('/me/bookings?tab=all', { token: u.token })).json.bookings;
    assert.deepEqual([short.totalAmount, short.bookingFeeAmount], [75000, 9000]);
  });

  it('SRV-2-02, 04 · new terms are for new bookings, at once; SRV-2-03 · a change of dates uses the ones it was booked with', async () => {
    await priced(A, 750);
    const u = await newUser(), again = await regular(A), a = await book(u, A), r = await book(again, A);
    await set('booking_fee.rate', 0.1);
    assert.equal((await book(await newUser(), A)).bookingFee.amount, 8000);
    await priced(A, 1000);
    const from = day(100), q = { from, to: day(101), pick: '10:00', drop: '10:00' };
    const peek = await api(`/bookings/${a.refNo}/change-dates?${new URLSearchParams(q)}`, { token: u.token });
    assert.deepEqual([peek.json.totalAmount, peek.json.bookingFee, peek.json.payTotal], [100000, { amount: 12000, saved: 0 }, 112000]);
    assert.equal((await row(a.refNo)).feeAmount, 9000);   // asking changes nothing
    const moved = await api(`/bookings/${a.refNo}/change-dates`, { token: u.token, method: 'POST', body: q });
    assert.deepEqual([moved.json.booking?.totalAmount, moved.json.booking?.bookingFee.amount], [100000, 12000], moved.text);
    assert.deepEqual([(await row(a.refNo)).rate, (await row(a.refNo)).baseAmount], [0.12, 100000]);
    await set('booking_fee.rate', 0.12); await set('booking_fee.min_amount', 5000); await set('booking_fee.repeat_discount', 0);
    assert.equal((await api(`/bookings/${r.refNo}`, { token: again.token })).json.booking.bookingFee.amount, 5000);
    await priced(A, 750);
    assert.equal((await book(again, A)).bookingFee.amount, 9000);
    await priced(A, 200);
    assert.equal((await book(await newUser(), A)).bookingFee.amount, 5000);
    await putBack();
  });

  it('SRV-2-06, 07 · refuses values that make no sense, and anyone but an admin; keeps who, why and the old value', async () => {
    const get = async (key) => (await adm('/settings')).json.settings.find((s) => s.key === key);
    const put = async (key, value, init = {}) => adm(`/settings/${key}`, { method: 'PUT', body: { value, reason: 'ทดสอบค่าที่ไม่รับ', rowVersion: (await get(key)).rowVersion }, ...init });
    for (const [key, bad] of [['booking_fee.rate', [-0.01, 1.01, 'abc', '', null, 0.01123]], ['booking_fee.min_amount', [-3000, 30.5, '', 'abc']], ['booking_fee.repeat_discount', [-0.1, 1.5, 0.12345]],
      ['booking_fee.vat_registered', ['true', 1]], ['new_shop.commission_rate', [-0.01, 0.51, 0.01123]]]) {
      const before = (await get(key)).value;
      for (const v of bad) assert.equal((await put(key, v)).status, 422, `${key} ${v}`);
      assert.deepEqual((await get(key)).value, before);
    }
    for (const v of [0.011, 0.023]) for (const key of ['booking_fee.rate', 'new_shop.commission_rate']) await set(key, v);   // 1.1% and 2.3% (รล-07)
    await putBack();
    const [log] = await worker`select before, after, reason, actor_user_id, risk from sys.audit_log where action = 'setting.change' and entity_id = 'booking_fee.rate' order by id desc limit 1`;
    assert.deepEqual([log.before, log.after, log.reason, !!log.actorUserId, log.risk], [{ value: 0.023 }, { value: 0.12 }, 'ทดสอบค่าจอง', true, 'risky']);
    const support = await login('support@example.com'), traveller = await newUser();
    assert.equal((await put('booking_fee.rate', 0, { token: support })).json.error, 'admin_only');
    for (const token of [undefined, traveller.token, boss.token]) assert.ok([401, 403].includes((await put('booking_fee.rate', 0, { token })).status));
    assert.equal((await get('booking_fee.rate')).value, 0.12);
  });

  it('SRV-3.1-11, 12, 13 · VAT comes out of the same fee once registered; a booking keeps what it was made under', async () => {
    await priced(A, 750);
    const u = await newUser(), off = await book(u, A);
    assert.deepEqual(Object.keys(off.bookingFee).sort(), ['amount', 'saved']);
    await set('booking_fee.vat_registered', true);
    for (const [base, fee, vat, net] of [[200, 3000, 196, 2804], [750, 9000, 589, 8411], [1120, 13000, 850, 12150], [2500, 30000, 1963, 28037]]) {
      await priced(A, base);
      assert.deepEqual((await book(await newUser(), A)).bookingFee, { amount: fee, saved: 0, vatAmount: vat, netAmount: net });
    }
    await priced(A, 750);
    const v = await newUser(), on = await book(v, A);
    assert.deepEqual((await api(`/bookings/${off.refNo}`, { token: u.token })).json.booking.bookingFee, { amount: 9000, saved: 0 });
    await putBack();
    assert.deepEqual((await api(`/bookings/${on.refNo}`, { token: v.token })).json.booking.bookingFee, { amount: 9000, saved: 0, vatAmount: 589, netAmount: 8411 });
  });

  it('สเปก 3.3 · add-ons after booking never raise the fee, not by a later change of dates either; the ones booked with it do', async () => {
    await owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${A.id}, 'daily', 'รายวัน', 'Daily', 10000, 'day')`;
    await priced(A, 750); await owner`update shop.addons set price = 30000 where shop_id = ${A.id} and code = 'extra'`;
    const u = await newUser(), b = await book(u, A, { addons: [] });
    const r = await api(`/bookings/${b.refNo}/addons`, { token: u.token, method: 'POST', body: { addons: ['extra'] } });
    assert.deepEqual([r.json.booking?.totalAmount, r.json.booking?.payAtShopAmount, r.json.booking?.bookingFee.amount, r.json.booking?.payTotal], [105000, 105000, 9000, 114000], r.text);
    const with2 = await book(u, A, { addons: ['daily'] });   // 750 + 100
    assert.equal(with2.bookingFee.amount, 10000);
    const q = { from: day(150), to: day(152), pick: '10:00', drop: '10:00' };   // two days
    for (const [ref, total, fee] of [[b.refNo, 180000, 18000], [with2.refNo, 170000, 20000]]) {   // 1,500 of 1,800 · 1,700 of 1,700
      const peek = (await api(`/bookings/${ref}/change-dates?${new URLSearchParams(q)}`, { token: u.token })).json, done = (await api(`/bookings/${ref}/change-dates`, { token: u.token, method: 'POST', body: q })).json.booking;
      for (const x of [peek, done]) assert.deepEqual([x.totalAmount, x.bookingFee.amount, x.payTotal], [total, fee, total + fee]);
    }
    await owner`update shop.addons set archived_at = now() where shop_id = ${A.id} and code = 'daily'`;
  });

  it('a booking from before the fee has none, whatever happens to it, and keeps its commission rate', async () => {
    await priced(A, 750);
    const u = await newUser(), b = await book(u, A), old = await book(u, A);
    await owner`delete from booking.booking_fees f using booking.bookings b where b.id = f.booking_id and b.ref_no = ${old.refNo}`;
    await owner`update shop.shops set commission_rate = 0 where id = ${A.id}`;
    const none = (x) => assert.ok(!('bookingFee' in x) && !('payTotal' in x), JSON.stringify(x).slice(0, 200));
    const q = { from: day(120), to: day(122), pick: '10:00', drop: '10:00' };
    none((await api(`/bookings/${old.refNo}`, { token: u.token })).json.booking);
    none((await api(`/bookings/${old.refNo}/change-dates?${new URLSearchParams(q)}`, { token: u.token })).json);
    const moved = await api(`/bookings/${old.refNo}/change-dates`, { token: u.token, method: 'POST', body: q });
    none(moved.json.booking); assert.equal(moved.json.booking.totalAmount, 150000);
    const [kept] = await worker`select commission_rate, commission_amount from booking.bookings where ref_no = ${old.refNo}`;
    assert.deepEqual([kept.commissionRate, kept.commissionAmount], [0.12, 18000]);
    assert.equal(await row(old.refNo), null);
    assert.equal((await adm(`/bookings/${old.refNo}`)).json.bookingFee, null);
    /* the traveller's own file: one with, one without, in baht */
    const file = (await api('/me/export', { token: u.token })).json.bookings;
    assert.deepEqual(file.map((x) => x.bookingFee?.amount ?? null), [9000, null]);
    assert.equal(file[0].refNo, b.refNo);
    await owner`update shop.shops set commission_rate = 0.12 where id = ${A.id}`;
  });

  it('moved to another shop: the fee goes along as it was; none stays none', async () => {
    await priced(A, 750); await priced(B, 2500);
    const u = await newUser();
    for (const had of [true, false]) {
      const b = await book(u, A);
      if (!had) await owner`delete from booking.booking_fees f using booking.bookings b where b.id = f.booking_id and b.ref_no = ${b.refNo}`;
      await worker`update booking.bookings set pms_status = 'conflict', overbooked_at = now() - interval '1 day', overbooking_deadline = now() - interval '1 hour', overbooking_escalated_at = now() where ref_no = ${b.refNo}`;
      assert.equal((await api(`/bookings/${b.refNo}/alternatives`, { token: u.token })).json.bookingFee?.amount, had ? 9000 : undefined);
      const r = await api(`/bookings/${b.refNo}/move`, { token: u.token, method: 'POST', body: { shop: B.slug, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }] } });
      assert.equal(r.status, 201, r.text);
      assert.deepEqual([r.json.booking.totalAmount, r.json.booking.bookingFee?.amount, r.json.booking.payTotal], [250000, had ? 9000 : undefined, had ? 259000 : undefined]);
    }
  });

  it('no shop sees a fee: not in any answer, email, bell or history of the shop, nor in the database under its staff', async () => {
    await priced(A, 750); await owner`update shop.addons set price = 100 where shop_id = ${A.id}`;
    const u = await regular(A), b = await book(u, A);   // ฿751 of rent, a fee of ฿45
    const q = { from: day(130), to: day(133), pick: '10:00', drop: '10:00' };
    assert.equal((await api(`/bookings/${b.refNo}/change-dates`, { token: u.token, method: 'POST', body: q })).status, 200);   // ฿2,251 → ฿135
    const FEE = /fee_?amount|booking_?fee|pay_?total|applied_?rate|repeat_?discount|discount_?reason|net_?amount/i;
    const shop = { token: boss.token, shop: A.id };
    const month = day(0).slice(0, 7);
    const paths = ['/bookings', '/bookings?detail=1', `/bookings/${b.refNo}`, '/overview', `/commission-report?month=${month}`, '/invoices', '/threads?messages=1', '/notifications', '/fleet', '/promote', '/details', '/setup',
      '/packages', '/tax-invoices', '/reviews', '/rules', '/policy', '/team', `/inventory?from=${day(0)}&to=${day(60)}`, `/pms/calendar?from=${day(0)}&to=${day(14)}`];
    let seen = 0;
    for (const p of paths) { const r = await api(`/partner${p}`, shop); if (r.status === 200) seen++; assert.doesNotMatch(r.text, FEE, p); }
    assert.ok(seen >= 15, `${seen} of ${paths.length} answered`);
    const one = (await api(`/partner/bookings/${b.refNo}`, shop)).json.booking;
    assert.deepEqual([one.totalAmount, one.payAtShopAmount, one.commissionAmount], [225100, 225100, 27012]);
    const [{ id }] = await worker`select id from booking.bookings where ref_no = ${b.refNo}`;
    const mails = await worker`select event_type, payload from sys.outbox where aggregate_id = ${id}`;
    assert.ok(mails.some((m) => m.eventType.startsWith('email.shop_')));
    const kept = await worker`select to_jsonb(e) as x from booking.booking_events e where booking_id = ${id} union all select to_jsonb(a) from sys.audit_log a where entity_id = ${id}::text
      union all select to_jsonb(n) from core.notifications n where shop_id = ${A.id}`;
    assert.ok(kept.length >= 4);
    /* the traveller's own confirmation and change of dates name it since 3.4 (price-with-fee.test.js, date-changes.test.js); every other email and row stays without */
    for (const x of [...mails.filter((m) => !['email.booking_confirmed', 'email.booking_dates_changed'].includes(m.eventType)), ...kept]) { const s = JSON.stringify(x); assert.doesNotMatch(s, FEE); assert.doesNotMatch(s, /\b(14000|5000|239000)\b/); }
    /* handed over and back: what the shop's steps answer */
    await worker`update booking.bookings set pick_at = now() - interval '3 hours' where id = ${id}`;
    for (const step of ['pickup', 'return']) { const r = await api(`/partner/bookings/${b.refNo}/${step}`, { ...shop, method: 'POST', body: {} }); assert.equal(r.status, 200, r.text); assert.doesNotMatch(r.text, FEE); }
    /* the database itself: with the shop open nothing, not even to staff who are the traveller; and no writing */
    const mine = await book(boss, A), count = (ctx) => withCtx(sql, ctx, (tx) => tx`select count(*)::int as n from booking.booking_fees`).then(([x]) => x.n);
    assert.equal(await count({ userId: boss.id, shopId: A.id }), 0);
    assert.equal(await count({ userId: boss.id }), 1);
    assert.equal(await count({ userId: (await newUser()).id }), 0);
    assert.equal(await count({}), 0);
    assert.equal(await withCtx(sql, { userId: boss.id, shopId: A.id }, (tx) => tx`update booking.booking_fees set fee_amount = 0`).then((r) => r.count), 0);
    await assert.rejects(withCtx(sql, { userId: boss.id }, (tx) => tx`update booking.booking_fees set rate = 0`), { code: '42501' });   // the terms never change
    await assert.rejects(withCtx(sql, { userId: boss.id }, (tx) => tx`update booking.booking_fees set fee_amount = 100, net_amount = 100`), { code: '23514' });   // nor an amount that is not theirs
    await assert.rejects(withCtx(sql, { userId: boss.id }, (tx) => tx`delete from booking.booking_fees`), { code: '42501' });
    assert.equal((await row(mine.refNo)).feeAmount, 9000);
  });

  it('what the shop is billed and its tax invoice stay on the rent', async () => {
    await priced(A, 750);
    const b = await book(await newUser(), A);
    await setTo(b.refNo, 'returned');
    const [x] = await worker`select total_amount, commission_amount, payment_mode, pay_now_amount from booking.bookings where ref_no = ${b.refNo}`;
    assert.deepEqual([x.totalAmount, x.commissionAmount, x.paymentMode, x.payNowAmount], [75000, 9000, 'at_shop', 0]);
    const { linesOf } = await import('../lib/tax-invoice.js'), { bookingDetail } = await import('../routes/customer.js');
    const lines = linesOf(await worker.begin((tx) => bookingDetail(tx, tx`b.ref_no = ${b.refNo}`)));
    assert.equal(lines.items.reduce((sum, i) => sum + i.amount, 0) - lines.discount, 75000);
  });

  it('nobody outside the team is told a rate', async () => {
    await priced(A, 750);
    const u = await regular(A), b = await book(u, A), w = wanted(A), RATE = /booking_fee\.|applied_?rate|repeat_?discount|discount_?reason|min_?amount|"rate":0\.(12|06)\b/i;
    for (const token of [undefined, u.token]) for (const p of ['/settings', '/shops', `/shops/${A.slug}`, `/shops/${A.slug}?from=${w.from}&to=${w.to}`, `/search?from=${w.from}&to=${w.to}&city=cnx&all=1`,
      ...(token ? [`/bookings/${b.refNo}`, '/me/bookings', '/me/bookings?detail=1&tab=all', '/me/export', `/bookings/${b.refNo}/change-dates?from=${day(140)}&to=${day(141)}`] : [])]) {
      const r = await api(p, { token });
      assert.equal(r.status, 200, p); assert.doesNotMatch(r.text, RATE, p);
    }
    assert.doesNotMatch((await api('/bookings/quote', { token: u.token, method: 'POST', body: w })).text, RATE);
    assert.ok('commission.rate' in (await api('/settings')).json.settings);   // the rest is as it was
    assert.deepEqual([(await adm(`/bookings/${b.refNo}`)).json.bookingFee.appliedRate, (await adm(`/bookings/${b.refNo}`)).json.bookingFee.feeAmount], [0.06, 5000]);   // the team is
  });

  it('SRV-3.1-15 · a shop approved now starts at 0%, the shops here keep theirs', async () => {
    const u = await newUser('applicant');
    const a = await api('/shop-applications', { token: u.token, method: 'POST', body: { shopName: 'ร้านใหม่ค่าคอมศูนย์', city: 'cnx', bikes: 6, phone: '0811111111' } });
    assert.equal(a.status, 201, a.text);
    const r = await adm(`/applications/${a.json.application.id}`, { method: 'PUT', body: { status: 'approved', note: 'เห็นเอกสารตัวจริงแล้ว' } });
    assert.equal(r.status, 200, r.text);
    const [s] = await worker`select s.id, s.commission_rate from shop.shops s join shop.applications a on a.shop_id = s.id where a.id = ${a.json.application.id}`;
    assert.equal(s.commissionRate, 0);
    assert.equal((await worker`select commission_rate from shop.shops where id = ${B.id}`)[0].commissionRate, 0.12);
    await owner`update shop.shops set status = 'closed', archived_at = now() where id = ${s.id}`;
  });
});
