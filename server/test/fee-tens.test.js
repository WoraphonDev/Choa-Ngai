/* The booking fee in tens of baht (KickRent spec 3.1, the owner's word of 26 December 2026; 0115_fee_round_to.sql): base × rate is
   rounded once to the nearest 10, halfway up, and then the minimum. The setting is for new bookings; every booking keeps the round it
   was made with, and those from before have 1. The amounts are typed from the spec and the test cases, never worked out here. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { feeOf } from '../../src/data/booking-fee.js';
import { render } from '../messages.js';
import { day, SKIP, world } from './hold-world.js';
import { rides } from './riding.js';

const TERMS = { rate: 0.12, min: 3000, round: 10, repeatDiscount: 0.5, vatRegistered: false }, KEY = 'booking_fee.round_to', REASON = 'โทรยืนยันกับลูกค้าแล้ว';
test('the table: 54 is 50, 79.20 is 80, 45 is 50, 44.88 and 44.60 are 40, never to a baht first; half the rate the same way', () => {
  for (const [base, fee] of [[20000, 30], [28000, 30], [29000, 30], [37167, 40], [37400, 40], [37500, 50], [45000, 50], [66000, 80], [75000, 90], [112000, 130], [174000, 210], [250000, 300], [330000, 400]]) assert.equal(feeOf(base, TERMS).fee, fee * 100, String(base));
  for (const [base, fee] of [[28000, 30], [50000, 30], [57500, 30], [58500, 40], [75000, 50], [112000, 70], [125000, 80], [250000, 150]]) assert.equal(feeOf(base, TERMS, true).fee, fee * 100, `again ${base}`);
  assert.deepEqual([feeOf(20000, { ...TERMS, min: 3500 }).fee, feeOf(30000, { ...TERMS, min: 3500 }).fee], [3500, 4000], 'the minimum is as it is set, not a ten');
  const vat = feeOf(112000, { ...TERMS, vatRegistered: true }); assert.deepEqual([vat.fee, vat.vat, vat.net], [13000, 850, 12150]);
});

let w, R;
before(async () => { if (!SKIP) { w = await world(); R = rides(w); } });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const post = (path, who, body = {}, init = {}) => w.api(path, { token: who.token, method: 'POST', body, ...init });
const withRound = async (n, fn) => { const was = await w.set(KEY, n); try { return await fn(); } finally { await w.set(KEY, was); } };
const each = (shop, from, prices) => Promise.all(prices.map((p, i) => w.owner`update shop.inventory_days set price_per_day = ${p * 100} where fleet_line_id = ${shop.line} and day = ${day(from + i)}`));
/** a paid booking from day 30 at these prices a day · old: as one made before 0115, in whole baht */
const booked = async (prices, { old = false, shop, who, pay = true } = {}) => {
  shop ??= await R.shopAt(1, 250); who ??= await w.newUser('tens'); await each(shop, 30, prices);
  const make = async () => { const h = await w.hold(shop, who, { to: day(30 + prices.length) }); if (pay) assert.equal((await w.pay(h.refNo, who)).status, 200); return { shop, who, ref: h.refNo, id: h.id, made: h }; };
  return old ? withRound(1, make) : make();
};
const at = (from, n) => ({ from: day(from), to: day(from + n), pick: '10:00', drop: '10:00' });
const look = async (b, to) => (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token })).json;
const change = async (b, to) => { const { totalAmount, due, freeEnds, keep } = await look(b, to); return post(`/bookings/${b.ref}/change-dates`, b.who, { ...to, expected: { totalAmount, due, freeEnds, keep } }); };
const payDue = (b, r) => post(`/bookings/${b.ref}/change-dates/simulate-payment`, b.who, { id: r.json.booking.dateChange.id });
const cancel = async (b) => { const { refund, fee } = (await w.read(b.ref, b.who)).cancelNow; return post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund, fee } }); };
const refund = async (id) => Number((await w.owner`select amount from booking.fee_refunds where booking_id = ${id}`)[0]?.amount ?? 0);
const row = async (id) => (await w.owner`select * from booking.booking_fees where booking_id = ${id}`)[0];
const cant = (b) => R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' });
const line = (to) => ({ shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] });
const moved = async (b, to, team) => { await cant(b); const r = team ? await w.adm(`/bookings/${b.ref}/move`, { method: 'POST', body: { ...line(to), agreed: true, reason: REASON } }) : await post(`/bookings/${b.ref}/move`, b.who, line(to)); assert.equal(r.status, 201, r.text); return { shop: to, who: b.who, ref: r.json.booking.refNo, id: r.json.booking.id }; };

/* ---------- one formula, in two places ---------- */
T('the database and the pages: every base from 1 to 20,000 baht, both rates, tens and whole baht, are the same to the satang; so is the table’s own check', async () => {
  const [{ def }] = await w.owner`select pg_get_expr(conbin, conrelid) as def from pg_constraint where conname = 'booking_fees_amount'`;
  for (const round of [10, 1]) for (const [rate, again] of [['0.12', false], ['0.06', true]]) for (const min of [3000, 3550]) {
    const rows = await w.owner`select array_agg(booking.fee_of(b * 100, ${rate}::numeric, ${min}, ${round}) order by b) as fees from generate_series(1, 20000) b`, off = [];
    rows[0].fees.forEach((f, i) => { if (Number(f) !== feeOf((i + 1) * 100, { ...TERMS, round, min }, again).fee) off.push(i + 1); }); assert.deepEqual([rows[0].fees.length, off], [20000, []], `${round} ${rate} ${min}`);
    const [{ n }] = await w.owner.unsafe(`select count(*)::int as n from (select b::bigint * 37 + 11 as base_amount, ${rate}::numeric as applied_rate, ${min}::bigint as min_amount, ${round} as round_baht, booking.fee_of(b::bigint * 37 + 11, ${rate}, ${min}, ${round}) as fee_amount from generate_series(1, 20000) b) x where not (${def})`); assert.equal(n, 0);
  }
});
T('in whole baht it is the formula of before for any base and any minimum, so no booking there is becomes another amount', async () => {
  for (const min of [0, 1, 49, 50, 3000, 3049, 3050, 9999]) { const [{ n }] = await w.owner`select count(*)::int as n from generate_series(0, 60000) b, unnest(array[0.12, 0.06, 0.011, 1]::numeric[]) r where booking.fee_of(b * 7, r, ${min}, 1) <> floor(greatest(b * 7 * r, ${min}) / 100 + 0.5) * 100`; assert.equal(n, 0, String(min)); }
  const [{ d, n }] = await w.owner`select column_default as d, is_nullable as n from information_schema.columns where table_schema = 'booking' and table_name = 'booking_fees' and column_name = 'round_baht'`; assert.deepEqual([d, n], ['1', 'NO']);
});

/* ---------- the setting ---------- */
T('10 to start with; 0, less, a part of a baht and too much are refused by the server and by the database; only an admin, with the change in the history', async () => {
  const get = async () => (await w.adm('/settings')).json.settings.find((s) => s.key === KEY), s = await get(); assert.deepEqual([s.value, s.defaultValue, s.minValue, s.unitTh, s.nameTh], [10, 10, 1, 'บาท', 'ปัดค่าจองเป็นหลัก (บาท)']);
  const put = (value, init = {}) => w.adm(`/settings/${KEY}`, { method: 'PUT', body: { value, reason: 'ทดสอบหลักที่ปัด', rowVersion: s.rowVersion }, ...init });
  for (const v of [0, -1, 0.5, 1.5, 1001, '10', null]) { const r = await put(v); assert.equal(r.status, 422, `${v} ${r.text}`); }
  for (const v of ['0', '-1', '0.5', '10.5', '"10"', 'null', 'true']) await assert.rejects(w.owner`update sys.settings set value = ${v}::text::jsonb where key = ${KEY}`, { code: v === 'null' ? /^23/ : '23514' }, v);
  assert.equal((await get()).value, 10); assert.equal((await booked([250, 250, 250])).made.bookingFee.amount, 9000);
  await withRound(1, async () => { const [log] = await w.owner`select before, after, reason, actor_user_id from sys.audit_log where action = 'setting.change' and entity_id = ${KEY} order by created_at desc limit 1`; assert.deepEqual([log.before.value, log.after.value, !!log.reason, !!log.actorUserId], [10, 1, true, true]);
    assert.equal((await booked([280, 280, 280, 280])).made.bookingFee.amount, 13400); });
  const support = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: 'support@example.com' } })).json.token, no = await put(1, { token: support }); assert.deepEqual([no.status, no.json.error], [403, 'admin_only']); assert.equal((await get()).value, 10);
  assert.ok(!JSON.stringify((await w.api('/settings')).json).includes('booking_fee'), 'not one of the settings anyone may read');
});
T('a changed setting is for new bookings; one made in tens stays in tens; a minimum of 35 is 35', async () => {
  const b = await booked([250, 250, 250]); await each(b.shop, 40, [330, 330, 335]);
  await withRound(1, async () => { const p = await look(b, at(40, 3)); assert.deepEqual([p.totalAmount, p.due], [99500, 3000], '119.40 is 120, not 119'); });
  const was = await w.set('booking_fee.min_amount', 3500); try { assert.deepEqual([(await booked([200])).made.bookingFee.amount, (await booked([300])).made.bookingFee.amount], [3500, 4000]); } finally { await w.set('booking_fee.min_amount', was); }
});

/* ---------- where it is shown ---------- */
T('a bike at 300 is 340 for a day in the list, on the shop’s page, in the search, in the price asked for and booked', async () => {
  const shop = await R.shopAt(1, 300), who = await w.newUser('day'), q = `from=${day(30)}&to=${day(31)}&pick=10:00&drop=10:00`;
  const list = (await w.api('/shops')).json.shops.find((s) => s.slug === shop.slug).lines[0].oneDay, page = (await w.api(`/shops/${shop.slug}`)).json.lines[0].oneDay, found = (await w.api(`/search?${q}&city=cnx`)).json.results.find((s) => s.slug === shop.slug).cheapest, dated = (await w.api(`/shops/${shop.slug}?${q}`)).json.lines[0].plans[0], asked = (await post('/bookings/quote', who, w.want(shop, who))).json.quote;
  for (const p of [list, page, found, dated, asked, (await w.hold(shop, who)).payTotal === 34000 ? asked : null]) assert.deepEqual([p.bookingFee.amount, p.payTotal], [4000, 34000]);
  const { dayPrices } = await import('../lib/offers.js'); assert.equal((await dayPrices(w.owner, [shop.id]))[0].price, 34000, 'what the pages for search engines read');
});
T('several bikes: a card says one bike; the sum is rounded once from all of them, to the payment: 6 × 290 is 1,740 + 210, and 3,300 is 400', async () => {
  const shop = await R.shopAt(6, 290), who = await w.newUser('six'), lines = [{ model: shop.model, plan: 'flex', qty: 6 }], card = (await w.api(`/shops/${shop.slug}?from=${day(30)}&to=${day(31)}&pick=10:00&drop=10:00`)).json.lines[0].plans[0]; assert.equal(card.payTotal, 32000);
  const q = (await post('/bookings/quote', who, { ...w.want(shop, who), lines })).json.quote, h = await w.hold(shop, who, { lines }); for (const x of [q, h]) assert.deepEqual([x.totalAmount, x.bookingFee.amount, x.payTotal], [174000, 21000, 195000]); assert.equal(h.feePayment.amount, 21000);
  const three = await R.shopAt(2, 250); for (const [code, baht] of [['click125', 200], ['pcx160', 400]]) { const [l] = await w.owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${three.id}, id, 1, ${baht * 100} from catalog.bike_models where code = ${code} returning id`; assert.ok(l, code); await w.owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${three.id}, ${l.id}, d::date, 1 from generate_series(current_date, current_date + 60, interval '1 day') d`; }
  const all = { to: day(33), lines: [{ model: three.model, plan: 'flex', qty: 2 }, { model: 'click125', plan: 'flex', qty: 1 }, { model: 'pcx160', plan: 'flex', qty: 1 }] }, cards = (await w.api(`/shops/${three.slug}?from=${day(30)}&to=${day(33)}&pick=10:00&drop=10:00`)).json.lines.map((l) => l.plans[0].payTotal).sort((a, b) => a - b);
  const p = (await post('/bookings/quote', who, w.want(three, who, all))).json.quote, b = await w.hold(three, await w.newUser('three'), all); assert.deepEqual([cards, p.totalAmount, p.bookingFee.amount, p.payTotal, b.payTotal, b.feePayment.amount], [[67000, 84000, 134000], 330000, 40000, 370000, 370000, 40000]);
});
T('renting again: 800 with 40 off, 640 with 30 off, 1,430 for both; the same fee either way says nothing of a discount', async () => {
  const shop = await R.shopAt(1, 250), who = await w.newUser('again'); const [l] = await w.owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${shop.id}, id, 1, 20000 from catalog.bike_models where code = 'click125' returning id`; await w.owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${shop.id}, ${l.id}, d::date, 1 from generate_series(current_date, current_date + 60, interval '1 day') d`;
  const one = await booked([250], { shop, who }); await w.owner`update booking.bookings set status = 'returned', returned_at = now() where id = ${one.id}`; await each(shop, 30, [250, 250, 250]);
  const cards = (await w.api(`/shops/${shop.slug}?from=${day(40)}&to=${day(43)}&pick=10:00&drop=10:00`, { token: who.token })).json.lines.map((x) => [x.plans[0].payTotal, x.plans[0].bookingFee.saved]).sort((a, b) => b[0] - a[0]); assert.deepEqual(cards, [[80000, 4000], [64000, 3000]]);
  const both = (await post('/bookings/quote', who, w.want(shop, who, { from: day(40), to: day(43), lines: [{ model: shop.model, plan: 'flex', qty: 1 }, { model: 'click125', plan: 'flex', qty: 1 }] }))).json.quote; assert.equal(both.payTotal, 143000);
  await each(shop, 50, [290]); const same = (await post('/bookings/quote', who, w.want(shop, who, { from: day(50), to: day(51) }))).json.quote; assert.deepEqual([same.bookingFee.amount, same.bookingFee.saved], [3000, 0]);
});
T('a page left open from before is shown the new price and asked again; nothing is booked by the old one', async () => {
  const shop = await R.shopAt(1, 280), who = await w.newUser('open'), body = { ...w.want(shop, who), to: day(34) }, r = await post('/bookings', who, { ...body, expected: { totalAmount: 112000, bookingFee: 13400 } });
  assert.deepEqual([r.status, r.json.error, r.json.bookingFee.amount, r.json.payTotal], [409, 'price_changed', 13000, 125000]); assert.equal((await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${who.id}`)[0].n, 0);
  assert.equal((await post('/bookings', who, { ...body, expected: { totalAmount: 112000, bookingFee: r.json.bookingFee.amount } })).status, 201);
});
T('a refused change of dates 10 less; 735 for 750 is 90 as before and asks nothing', async () => {
  const b = await booked([250, 250, 250]); await each(b.shop, 40, [245, 245, 245]); const p = await look(b, at(40, 3)); assert.deepEqual([p.keep, p.feeLower, p.totalAmount], [0, false, 73500]); assert.equal((await change(b, at(40, 3))).status, 200); assert.equal((await row(b.id)).paidAmount, 9000);
});
T('days past the free ones: 575 is 30, never 40; on a booking of before they are in tens, and its own fee stays', async () => {
  const shop = await R.shopAt(1, 575), b = await R.riding({ shop, free: false }); assert.deepEqual((({ totalAmount, bookingFee }) => [totalAmount, bookingFee.amount])((await R.look(b, R.at(b, 1))).over), [57500, 3000]);
  const old = await withRound(1, () => R.riding({ days: 1, free: false })), p = await R.paid(old, 5); assert.deepEqual([(await row(old.id)).roundBaht, (await row(old.id)).paidAmount, (await row(p.id)).roundBaht, (await row(p.id)).paidAmount], [1, 3000, 10, 8000]);
});

/* ---------- bookings of before ---------- */
T('134 stays 134 on every page, by email, by number and PIN, and for our team with its VAT; its shop still sees none of it', async () => {
  const vat = await w.set('booking_fee.vat_registered', true); let b; try { b = await booked([280, 280, 280, 280], { old: true }); } finally { await w.set('booking_fee.vat_registered', vat); }
  const mine = await w.read(b.ref, b.who), list = (await w.api('/me/bookings?tab=all', { token: b.who.token })).json.bookings[0], [mail] = (await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_confirmed'), found = (await w.api('/bookings/find', { method: 'POST', body: { ref: b.ref, pin: mail.payload.pin } })).json.booking, team = (await w.adm(`/bookings/${b.ref}`)).json.bookingFee;
  assert.deepEqual([mine.bookingFee.amount, mine.payTotal, list.bookingFeeAmount, found.bookingFee.amount, found.payTotal, team.feeAmount, team.vatAmount, team.netAmount, team.roundBaht], [13400, 125400, 13400, 13400, 125400, 13400, 877, 12523, 1]); assert.match(render(mail.eventType, mail.payload, { siteUrl: 'https://example.test' }).text, /฿134/);
  assert.doesNotMatch(JSON.stringify([(await w.shopApi(b.shop, `/bookings/${b.ref}`)).json, mine]), /roundBaht|round_to/); assert.doesNotMatch(JSON.stringify((await w.shopApi(b.shop, `/bookings/${b.ref}`)).json), /13400|bookingFee/);
  assert.equal((await cancel(b)).status, 200); assert.equal(await refund(b.id), 13400); assert.equal((await booked([280, 280, 280, 280], { shop: b.shop, who: b.who })).made.bookingFee.amount, 13000);
});
T('waiting to be paid as the formula changes: the 134 it was shown, and a difference of 48 already asked for', async () => {
  const b = await booked([280, 280, 280, 280], { old: true, pay: false }), r = await w.pay(b.ref, b.who); assert.deepEqual([r.status, r.json.booking.bookingFee.amount], [200, 13400]);
  const c = await booked([250, 250, 250], { old: true }); await each(c.shop, 40, [380, 380, 390]); const ask = await withRound(1, () => change(c, at(40, 3))); assert.deepEqual([ask.status, ask.json.booking.dateChange.due], [202, 4800]); assert.equal((await payDue(c, ask)).status, 200); assert.equal((await row(c.id)).paidAmount, 13800);
});
T('its new dates are in whole baht too: 29 more is not collected, 48 is 48, the same price asks nothing', async () => {
  const b = await booked([250, 250, 250], { old: true }); await each(b.shop, 40, [330, 330, 335]); await each(b.shop, 50, [380, 380, 390]); assert.equal((await look(b, at(40, 3))).due, 0); assert.equal((await change(b, at(40, 3))).status, 200); assert.deepEqual([(await row(b.id)).feeAmount, (await row(b.id)).paidAmount], [11900, 9000]);
  const r = await change(b, at(50, 3)); assert.deepEqual([r.status, r.json.booking.dateChange.due], [202, 4800]); await payDue(b, r); assert.deepEqual([(await row(b.id)).paidAmount, (await row(b.id)).roundBaht], [13800, 1]);
  const c = await booked([400, 400, 400], { old: true }); await each(c.shop, 40, [400, 400, 400]); const p = await look(c, at(40, 3)); assert.deepEqual([p.keep, p.feeLower, p.due], [0, false, 0]); assert.equal((await change(c, at(40, 3))).status, 200); assert.equal((await row(c.id)).paidAmount, 14400);
});
T('to cheaper days, each way says its own: 56 not given back by the old round, or 144 back and 90 for a new booking', async () => {
  const b = await booked([400, 400, 400], { old: true }); await each(b.shop, 40, [245, 245, 245]); const p = await look(b, at(40, 3)); assert.deepEqual([p.keep, p.feePaid, p.again.bookingFee.amount, p.totalAmount], [5600, 14400, 9000, 73500]);
  assert.equal((await change(b, at(40, 3))).status, 200); const [k] = await w.owner`select paid_amount, fee_amount, kept_amount from booking.fee_kept where booking_id = ${b.id}`; assert.deepEqual([k.paidAmount, k.feeAmount, k.keptAmount, (await row(b.id)).paidAmount], [14400, 8800, 5600, 14400]);
  const two = await booked([250, 250, 250], { old: true }); await each(two.shop, 40, [245, 245, 245]); assert.equal((await look(two, at(40, 3))).keep, 200, '88 of 90');
});
T('moved by the traveller or our team it takes its round along: 134, then as many days ask nothing, six are 68 more, and the shop’s cancelling owes 134', async () => {
  for (const team of [false, true]) {
    const b = await booked([280, 280, 280, 280], { old: true }), to = await R.shopAt(1, 280), n = await moved(b, to, team), f = await row(n.id); assert.deepEqual([f.roundBaht, f.feeAmount, f.paidAmount, f.movedDifference], [1, 13400, 13400, 0]);
    const p = await look(n, at(40, 4)); assert.deepEqual([p.due, p.keep, (await change(n, at(40, 4))).status], [0, 0, 200]); assert.equal((await look(n, at(40, 6))).due, 6800);
    assert.equal((await w.adm(`/bookings/${n.ref}/cancel`, { method: 'POST', body: { who: 'shop', reason: 'no_bike', fee: 'terms' } })).status, 200); assert.equal(await refund(n.id), 13400);
    const ten = await booked([280, 280, 280, 280]), m = await row((await moved(ten, await R.shopAt(1, 280), team)).id); assert.deepEqual([m.roundBaht, m.feeAmount, m.paidAmount], [10, 13000, 13000]);
  }
});
T('a month with both is the money that came in: 134 and 130 are 264, on 2,240 of rent', async () => {
  const sum = async () => { const { totals: t } = (await w.adm('/reports?range=3')).json; return [t.fees.net, t.value]; }, was = await sum(); await booked([280, 280, 280, 280], { old: true }); await booked([280, 280, 280, 280]); const now = await sum(); assert.deepEqual([now[0] - was[0], now[1] - was[1]], [264, 2240]);
});
T('the rent is never rounded with it: 7 days at 250 less 10% are 1,575 at the shop, 190 to us', async () => {
  const shop = await R.shopAt(1, 250), who = await w.newUser('week'); await w.owner`insert into shop.long_stay_discounts (shop_id, min_days, discount_pct, label_th) values (${shop.id}, 7, 10, 'รายสัปดาห์')`; await w.owner`update shop.shops set commission_rate = 0 where id = ${shop.id}`;
  const h = await w.hold(shop, who, { to: day(37) }); assert.deepEqual([h.totalAmount, h.bookingFee.amount], [157500, 19000]); await w.pay(h.refNo, who); const s = (await w.shopApi(shop, `/bookings/${h.refNo}`)).json.booking; assert.deepEqual([s.payAtShopAmount, s.totalAmount - s.commissionAmount], [157500, 157500]);
});

/* ---------- the code of before on this database ---------- */
T('the older code writes new dates in whole baht: kept as the booking’s own round, and no other amount gets in', async () => {
  const b = await booked([250, 250, 250]), write = (base, fee) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${b.who.id}, true)`; await tx`update booking.booking_fees set base_amount = ${base}, fee_amount = ${fee}, vat_amount = 0, net_amount = ${fee} where booking_id = ${b.id}`; });
  await write(95000, 11400); let f = await row(b.id); assert.deepEqual([f.baseAmount, f.feeAmount, f.netAmount, f.paidAmount, f.roundBaht], [95000, 11000, 11000, 9000, 10]); await write(75000, 9000); f = await row(b.id); assert.equal(f.feeAmount, 9000);
  for (const fee of [11300, 12000, 0]) await assert.rejects(write(95000, fee), { code: '23514' }); const old = await booked([250, 250, 250], { old: true }); await assert.rejects(w.owner`update booking.booking_fees set base_amount = 95000, fee_amount = 11000, net_amount = 11000 where booking_id = ${old.id}`, { code: '23514' });
  await assert.rejects(w.owner`update booking.booking_fees set round_baht = 0 where booking_id = ${old.id}`, { code: '23514' }); await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${b.who.id}, true)`; await tx`update booking.booking_fees set round_baht = 1 where booking_id = ${b.id}`; }), { code: '42501' });
});
