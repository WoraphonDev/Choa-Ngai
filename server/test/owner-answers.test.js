/* The owner's three answers of 26 December 2026 (KickRent spec 3.1 and 3.3; 0114_owner_answers.sql):
   new dates with a lower booking fee are the traveller's to choose, bikes brought back early are free again whatever the rental,
   and a booking moved to another shop keeps the better of the two free cancellation times. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { day, SKIP, world } from './hold-world.js';
import { rides } from './riding.js';

let w, R;
before(async () => { if (!SKIP) { w = await world(); R = rides(w); } });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const REASON = 'โทรยืนยันกับลูกค้าแล้ว';
const post = (path, who, body = {}, init = {}) => w.api(path, { token: who.token, method: 'POST', body, ...init });
const flip = (n, a, b) => (n % 2 ? [a, b] : [b, a]);

/* ---------- 1) a lower fee on new dates ---------- */
const days = (from, n) => Array.from({ length: n }, (_, i) => day(from + i));
const price = (shop, baht, list) => w.owner`update shop.inventory_days set price_per_day = ${baht * 100} where fleet_line_id = ${shop.line} and day = any(${list}::date[])`;
/** 3 days from day 30 at 400: 144 paid. From day 40 a day is 250, from day 50 it is 500 */
const booked = async ({ shop, who, n = 3 } = {}) => {
  shop ??= await R.shopAt(1, 400); who ??= await w.newUser('answers'); await price(shop, 250, days(40, 8)); await price(shop, 500, days(50, 8));
  const h = await w.hold(shop, who, { to: day(30 + n) }), r = await w.pay(h.refNo, who); assert.equal(r.status, 200, r.text); return { shop, who, ref: h.refNo, id: h.id };
};
const at = (from, n) => ({ from: day(from), to: day(from + n), pick: '10:00', drop: '10:00' });
const look = async (b, to) => (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token })).json;
const yes = ({ totalAmount, due, freeEnds, keep }) => ({ totalAmount, due, freeEnds, keep });
const send = (b, to, expected, init) => post(`/bookings/${b.ref}/change-dates`, b.who, { ...to, ...(expected && { expected }) }, init);
const change = async (b, to, init) => send(b, to, yes(await look(b, to)), init);
const kept = (b) => w.owner`select paid_amount, fee_amount, kept_amount from booking.fee_kept where booking_id = ${b.id} order by created_at`.then((r) => r.map((x) => [x.paidAmount, x.feeAmount, x.keptAmount]));
const cancel = async (b) => { const { refund, fee } = (await w.read(b.ref, b.who)).cancelNow; return post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund, fee } }); };
const refund = async (b) => (await w.owner`select amount from booking.fee_refunds where booking_id = ${b.id}`)[0]?.amount ?? null;
const same = async (b) => { const x = await w.row(b.ref); assert.deepEqual([R.th(x.pickAt), x.totalAmount, x.paidAmount, (await kept(b)).length], [`${day(30)}T10:00`, 120000, 14000, 0]); };

T('3 days at 400 to 3 at 250: 750 at the shop, 140 stays, 50 is not given back; or 140 back and 90 anew. Nothing without a yes to it', async () => {
  const b = await booked(), p = await look(b, at(40, 3));
  assert.deepEqual([p.available, p.feeLower, p.keep, p.totalAmount, p.feePaid, p.payTotal, p.again.bookingFee.amount, p.again.payTotal, p.due], [true, true, 5000, 75000, 14000, 89000, 9000, 84000, 0]);
  assert.ok(!/rate|0\.12/.test(JSON.stringify(p)));
  for (const expected of [null, { totalAmount: 75000, due: 0, freeEnds: false }, { ...yes(p), keep: 0 }]) { const r = await send(b, at(40, 3), expected); assert.deepEqual([r.status, r.json.error, r.json.paid, r.json.fee, r.json.keep, r.json.totalAmount], [409, 'fee_lower', 14000, 9000, 5000, 75000], r.text); await same(b); }
  const wrong = await send(b, at(40, 3), { ...yes(p), keep: 4900 }); assert.deepEqual([wrong.status, wrong.json.error, wrong.json.keep], [409, 'change_terms', 5000]); await same(b);
  await price(b.shop, 200, days(40, 8)); const moved = await send(b, at(40, 3), yes(p)); assert.deepEqual([moved.status, moved.json.error, moved.json.totalAmount, moved.json.keep], [409, 'change_terms', 60000, 7000], 'the price changed while they looked'); await same(b);
  await price(b.shop, 400, days(40, 8)); const dearer = await send(b, at(40, 3), yes(p)); assert.deepEqual([dearer.status, dearer.json.error, dearer.json.keep], [409, 'change_terms', 0]); await same(b);
  await price(b.shop, 250, days(40, 8)); const r = await send(b, at(40, 3), yes(p)); assert.equal(r.status, 200, r.text);
  const x = await w.row(b.ref); assert.deepEqual([x.totalAmount, x.paidAmount, x.feeAmount, r.json.booking.bookingFee.amount, r.json.booking.payTotal, r.json.booking.cancelNow.refund, await refund(b), await kept(b)], [75000, 14000, 9000, 14000, 89000, 14000, null, [[14000, 9000, 5000]]]);
});
T('after it: cancelled in time 140 comes back; back to 400 costs nothing; then to 500 it is 40', async () => {
  const a = await booked(); await change(a, at(40, 3)); assert.equal((await cancel(a)).status, 200); assert.equal(await refund(a), 14000);
  const b = await booked(); await change(b, at(40, 3)); const home = await change(b, at(30, 3)); assert.deepEqual([home.status, (await w.row(b.ref)).paidAmount, (await kept(b)).length], [200, 14000, 1], home.text);
  const up = await change(b, at(50, 3)); assert.deepEqual([up.status, up.json.booking.dateChange.due], [202, 4000], up.text);
  assert.equal((await post(`/bookings/${b.ref}/change-dates/simulate-payment`, b.who, { id: up.json.booking.dateChange.id })).status, 200); assert.equal((await w.row(b.ref)).paidAmount, 18000); await cancel(b); assert.equal(await refund(b), 18000);
  /* straight from 250 to 500: the same 36, never 90 */
  const c = await booked(); await change(c, at(40, 3)); assert.equal((await look(c, at(50, 3))).due, 4000);
});
T('cancelled and booked again: 140 back, 90 to pay; fewer days have only that way, whatever is sent; as many or more have the choice', async () => {
  const b = await booked(); await cancel(b); assert.equal(await refund(b), 14000); const h = await w.hold(b.shop, b.who, { from: day(40), to: day(43) }); assert.equal(h.bookingFee.amount, 9000);
  const c = await booked(), two = await look(c, at(30, 2)); assert.deepEqual([two.available, two.feeLower, two.keep, two.again.bookingFee.amount, two.again.payTotal], [false, true, 0, 10000, 90000]);
  for (const keep of [4000, 0]) { const r = await send(c, at(30, 2), { ...yes(two), keep }); assert.deepEqual([r.status, r.json.error, r.json.keep], [409, 'fee_lower', 0]); } await same(c);
  const four = await look(c, at(40, 4)); assert.deepEqual([four.keep, four.totalAmount, four.again.bookingFee.amount], [2000, 100000, 12000]); assert.equal((await change(c, at(40, 4))).status, 200); assert.deepEqual(await kept(c), [[14000, 12000, 2000]]);
});
T('the file of my data lists each time the difference was let go: which booking, what was paid, what was not taken, when; only mine', async () => {
  const mine = async (who) => (await w.api('/me/export', { token: who.token })).json.feeKept, b = await booked(), since = Date.now(); assert.deepEqual(await mine(b.who), []);
  assert.equal((await change(b, at(40, 3))).status, 200); const [x, ...more] = await mine(b.who);
  assert.deepEqual([Object.keys(x).sort(), x.refNo, x.paidAmount, x.keptAmount, more.length], [['chosenAt', 'keptAmount', 'paidAmount', 'refNo'], b.ref, 14000, 5000, 0]); assert.ok(Math.abs(new Date(x.chosenAt) - since) < 60_000);
  assert.deepEqual(await mine(await w.newUser('other')), []);
  await cancel(b); assert.equal((await mine(b.who)).length, 1);   // still what they chose, after the booking is cancelled
});
T('pressed in two tabs, or sent again: the dates move once and it is written down once', async () => {
  const b = await booked(), p = yes(await look(b, at(40, 3))), both = await R.race(b.id, () => send(b, at(40, 3), p), () => send(b, at(40, 3), p));
  assert.deepEqual(both.map((r) => [r.status, r.json.error]), [[200, undefined], [422, 'same_dates']]); assert.equal((await kept(b)).length, 1);
  const c = await booked(), key = crypto.randomUUID(), q = yes(await look(c, at(40, 3))); for (let i = 0; i < 2; i++) assert.equal((await send(c, at(40, 3), q, { key })).status, 200); assert.equal((await kept(c)).length, 1);
  assert.equal((await w.owner`select count(*)::int as n from booking.booking_events where booking_id = ${c.id} and kind = 'dates_changed'`)[0].n, 1);
});
T('the database works the difference out itself: not another amount, not for fewer days, not for someone else', async () => {
  const b = await booked(), other = await w.newUser('other'), keep = (who, spare, n = 3) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${who.id}, true)`; await tx`select booking.keep_fee(${b.id}, 75000, ${spare}, now(), now() + interval '3 days', ${n})`; });
  await assert.rejects(keep(b.who, 4900), /fee_lower/); await assert.rejects(keep(b.who, 5000, 2), /fee_lower/); await assert.rejects(keep(other, 5000), { code: '42501' }); assert.deepEqual(await kept(b), []);
});
T('moved from a dearer shop: its lower price is no choice to make, only what the days take off is', async () => {
  const a = await booked(), to = await R.shopAt(1, 250); await price(to, 200, days(60, 5)); await R.step(a, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' });
  const m = await post(`/bookings/${a.ref}/move`, a.who, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] }); assert.equal(m.status, 201, m.text); const b = { shop: to, who: a.who, ref: m.json.booking.refNo, id: m.json.booking.id };
  const p = await look(b, at(40, 3)); assert.deepEqual([p.feeLower, p.keep, p.available, p.payTotal], [false, 0, true, 89000]); assert.equal((await change(b, at(40, 3))).status, 200); assert.deepEqual(await kept(b), []);
  const less = await look(b, at(60, 3)); assert.deepEqual([less.feeLower, less.keep, less.again.bookingFee.amount], [true, 7000, 7000]);   // asked because the days made it less; the sums are the real ones
  assert.equal((await change(b, at(60, 3))).status, 200); assert.deepEqual([await kept(b), (await w.row(b.ref)).paidAmount], [[[14000, 7000, 7000]], 14000]);
});
T('paid 120, moved to 4 × 200 (100): as cheap there asks nothing, 4 × 150 (70) says 50 is not given back, or 120 back and 70 anew', async () => {
  const from = await R.shopAt(1, 250), who = await w.newUser('answers'), h = await w.hold(from, who, { to: day(34) }); await w.pay(h.refNo, who); const a = { shop: from, who, ref: h.refNo, id: h.id }; assert.equal((await w.row(a.ref)).paidAmount, 12000);
  const to = await R.shopAt(1, 200); await price(to, 150, days(60, 6)); await R.step(a, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' }); const m = await post(`/bookings/${a.ref}/move`, who, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] }), b = { shop: to, who, ref: m.json.booking.refNo, id: m.json.booking.id };
  assert.deepEqual([(await look(b, at(40, 4))).keep, (await change(b, at(40, 4))).status], [0, 200]); const p = await look(b, at(60, 4)); assert.deepEqual([p.keep, p.feePaid, p.again.bookingFee.amount, p.totalAmount], [5000, 12000, 7000, 60000]); assert.equal((await change(b, at(60, 4))).status, 200); assert.equal((await w.row(b.ref)).paidAmount, 12000);
});
T('ten baht less is asked about too, two are not less any more (fee-tens.test.js: before); the least fee is not; half the rate, two bikes, add-ons since and a difference paid before all go by what was paid', async () => {
  const odd = await R.shopAt(1, 250), who = await w.newUser('odd'), h = await w.hold(odd, who, { to: day(33) }); await w.pay(h.refNo, who); const b = { shop: odd, who, ref: h.refNo, id: h.id };
  await price(odd, 230, days(40, 3)); const p = await look(b, at(40, 3)); assert.deepEqual([p.keep, (await send(b, at(40, 3))).json.keep], [1000, 1000]);
  await price(odd, 300, days(50, 2)); await price(odd, 350, [day(52)]); assert.equal((await change(b, at(50, 3))).status, 200); assert.equal((await w.row(b.ref)).feeAmount, 11000); await price(odd, 250, [day(60), day(61)]); await price(odd, 300, [day(62)]); const down = await look(b, at(60, 3)); assert.deepEqual([down.keep, (await change(b, at(60, 3))).status], [0, 200]);   // 114 to 96, 90 paid
  const least = await R.shopAt(1, 250), l = await w.newUser('least'), k = await w.hold(least, l, { to: day(31) }); await w.pay(k.refNo, l); await price(least, 200, [day(40)]); assert.equal((await change({ shop: least, who: l, ref: k.refNo, id: k.id }, at(40, 1))).status, 200);
  const twin = await R.shopAt(2, 400), t = await w.newUser('twin'), g = await w.hold(twin, t, { to: day(33), lines: [{ model: twin.model, plan: 'flex', qty: 2 }] }); await w.pay(g.refNo, t); await price(twin, 250, days(40, 3)); assert.equal((await look({ who: t, ref: g.refNo }, at(40, 3))).keep, 11000);
  const half = await booked(); await w.owner`update booking.booking_fees set discount_reason = 'repeat', applied_rate = rate * 0.5, fee_amount = 7000, net_amount = 7000, paid_amount = 7000 where booking_id = ${half.id}`; assert.equal((await look(half, at(40, 3))).keep, 2000);
  const more = await booked(); await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${more.shop.id}, 'topbox', 'กล่อง', 'Box', 20000, 'rental')`; await post(`/bookings/${more.ref}/addons`, more.who, { addons: ['topbox'] }); const m = await look(more, at(40, 3)); assert.deepEqual([m.keep, m.totalAmount, m.again.bookingFee.amount, m.again.laterAddons], [5000, 95000, 11000, true]);   // 140 back and 110 to pay is 30, not 50: the page says the 110 counts what was added since
  assert.equal((await look(await booked(), at(40, 3))).again.laterAddons, false);
  const old = await booked(); await w.owner`delete from booking.booking_fees where booking_id = ${old.id}`; const o = await look(old, at(40, 3)); assert.deepEqual([o.keep, o.feeLower, o.again], [0, false, undefined]); assert.equal((await change(old, at(40, 3))).status, 200);
});
T('who hears of it: the traveller by email, our team in the history; the shop nowhere. VAT and the report go by the 140', async () => {
  const was = await w.set('booking_fee.vat_registered', true), sum = async () => (await w.owner`select coalesce(sum(paid_amount), 0)::bigint as n from booking.booking_fees where paid_at is not null`)[0].n;
  try {
    const b = await booked(), before = await sum(); await change(b, at(40, 3)); assert.equal(await sum(), before);
    const [mine] = (await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_dates_changed'), text = render(mine.eventType, mine.payload, SITE).text;
    assert.match(text, /ค่าจอง: จ่ายแล้ว ฿140 คงเดิม ไม่มีการคืนส่วนต่าง ฿50/); assert.match(text, /฿1,340 → ฿890/); assert.match(render(mine.eventType, { ...mine.payload, lang: 'en' }, SITE).text, /฿140 paid, unchanged\. The ฿50 difference is not refunded/);
    const theirs = (await w.mails(b.id)).filter((m) => m.eventType === 'email.shop_booking_dates_changed'); assert.ok(theirs.length); for (const m of theirs) { assert.doesNotMatch(JSON.stringify(m.payload), /kept|booking_?fee|\b(14000|5000)\b/i); assert.doesNotMatch(render(m.eventType, m.payload, SITE).text, /ค่าจอง|฿140|฿50\b/); }
    const seen = JSON.stringify([(await w.shopApi(b.shop, `/bookings/${b.ref}`)).json, (await w.shopApi(b.shop, '/bookings')).json, await w.owner`select before, after from booking.booking_events where booking_id = ${b.id}`, await w.owner`select before, after, reason from sys.audit_log where entity_id = ${b.id}`]);
    assert.doesNotMatch(seen, /feeKept|keptAmount|bookingFee|\b(14000|5000)\b/);
    assert.equal(await w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${b.shop.id}, true)`; return (await tx`select count(*)::int as n from booking.fee_kept`)[0].n; }), 0);
    const team = (await w.adm(`/bookings/${b.ref}`)).json; assert.deepEqual(team.feeKept.map((k) => [k.paidAmount, k.feeAmount, k.keptAmount]), [[14000, 9000, 5000]]); assert.deepEqual([team.bookingFee.feeAmount, team.bookingFee.vatAmount, team.bookingFee.netAmount], [14000, 916, 13084]);
  } finally { await w.set('booking_fee.vat_registered', was); }
});
T('a trip booked with the bikes stays on its day, and the page is told', async () => {
  const b = await booked(), trip = await w.newTrip(b.shop); assert.deepEqual((await look(b, at(40, 3))).trips, []); assert.equal((await w.bookTrip(trip, b.who, { day: day(31), bikeRef: b.ref })).status, 201);
  assert.deepEqual((await look(b, at(40, 3))).trips.map((x) => [x.titleEn, x.day]), [['Held seats trip', day(31)]]); await change(b, at(40, 3)); assert.equal((await w.owner`select day::text from tour.bookings where bike_booking_id = ${b.id}`)[0].day, day(31));
});

/* ---------- 2) brought back early ---------- */
const opens = async (b) => (await w.shopApi(b.shop, `/bookings/${b.ref}/handover`)).json.opens;
const deal = async (b) => { const x = await R.row(b); return [x.pickAt, x.returnAt, x.rentalDays, x.totalAmount, x.commissionAmount].map(String); };
T('booked until the 10th and back on the 8th, never extended: someone else has the 9th at once; the money and the days agreed are as they were', async () => {
  const b = await R.riding({ back: 2 }), was = await deal(b), next = await w.newUser('next'), on = { from: day(1), to: day(2) };
  assert.deepEqual([await R.out(b.shop, 3), await w.sold(b.shop, day(0)), await opens(b), await w.free(b.shop, on)], ['100', 1, [day(0), day(1)], 0]); R.code(await w.book(b.shop, next, on), 409, 'sold_out');
  const r = await R.step(b, 'return'); assert.equal(r.status, 200, r.text); assert.deepEqual([await w.sold(b.shop, day(0)), await w.sold(b.shop, day(-1)), await w.free(b.shop, { from: day(0), to: day(1), pick: '23:00', drop: '23:00' })], [0, 1, 1], 'today too, and not the day before');
  assert.deepEqual([await R.out(b.shop, 3), await w.free(b.shop, on), await deal(b), await refund(b), await opens(b)], ['000', 1, was, null, []]);
  await w.hold(b.shop, next, on); assert.equal(await R.out(b.shop, 3), '100');
});
T('several bikes and models all come back; a day the shop closed is not said to open', async () => {
  const b = await R.riding({ units: 3, qty: 2, back: 3 }); await w.owner`update shop.inventory_days set stop_sell = true where fleet_line_id = ${b.shop.line} and day = ${day(2)}`;
  assert.deepEqual([await R.out(b.shop, 3), await opens(b)], ['220', [day(0), day(1)]]); await R.step(b, 'return'); assert.equal(await R.out(b.shop, 3), '000');
});
T('back the day before, or on the day it went out: that day is free too', async () => {
  const b = await R.riding({ back: 1 }); assert.deepEqual(await opens(b), [day(0)]); await R.step(b, 'return'); assert.deepEqual([await w.sold(b.shop, day(0)), await w.sold(b.shop, day(-1))], [0, 1]);
  const same = await R.riding({ back: 3 }); assert.deepEqual(await opens(same), [day(0), day(1), day(2)]); await R.step(same, 'return'); assert.deepEqual([await w.sold(same.shop, day(0)), await R.out(same.shop, 3)], [0, '000']);
});
T('the day is Thailand’s: half past midnight there is still the evening before in London', async () => {
  const b = await R.riding({ back: 2 }), left = (at) => w.owner`select d::text as d from booking.days_left(${b.id}, ${at}::timestamptz) d`.then((r) => r.map((x) => x.d));
  assert.deepEqual(await left(`${day(0)} 23:59:59+07`), [day(0), day(1)]); assert.deepEqual(await left(`${day(1)} 00:30+07`), [day(1)]); assert.deepEqual(await left(`${day(2)} 00:00+07`), [], 'the day agreed: as it always was');
});
T('on the day agreed, or late: the calendar stays as it is; what opens is what being late held, today and tomorrow (0161), a return later in the day than the pick-up too', async () => {
  const drop = await R.riding({ back: 0 }); await w.owner.begin(async (tx) => { await tx`update booking.bookings set return_at = ${`${day(0)} 23:00+07`}, rental_days = 4 where id = ${drop.id}`; await tx`update shop.inventory_days set units_sold = 1 where fleet_line_id = ${drop.shop.line} and day = ${day(0)}`; });
  assert.deepEqual(await opens(drop), []); await R.step(drop, 'return'); assert.equal(await w.sold(drop.shop, day(0)), 1);
  for (const back of [0, -2]) {
    const b = await R.riding({ back }), all = () => w.owner`select day::text, units_sold from shop.inventory_days where fleet_line_id = ${b.shop.line} order by day`, was = await all();
    const late = (await R.row(b)).returnAt <= new Date(); assert.deepEqual(await opens(b), late ? [day(0), day(1)] : []); assert.equal((await R.step(b, 'return')).status, 200); assert.deepEqual(await all(), was, String(back));
  }
  const t = await R.riding({ back: -1 }), was = await R.out(t.shop); assert.equal((await w.adm(`/bookings/${t.ref}/return`, { method: 'POST', body: { reason: REASON } })).status, 200); assert.equal(await R.out(t.shop), was);
});
T('a booking from before the booking fee too: only its calendar, its commission stays; its tax invoice is for the same sum', async () => {
  const shop = await R.shopAt(); await w.owner`insert into shop.business_profiles (shop_id, entity_type, legal_name, tax_id, branch_code, house_no, subdistrict, district, province, postcode) values (${shop.id}, 'company', 'บริษัท ร้านคืนเร็ว จำกัด', '0105556012341', '00000', '12', 'สุเทพ', 'เมืองเชียงใหม่', 'เชียงใหม่', '50200')`;
  await w.owner`insert into shop.vat_registrations (shop_id, registered_on, status, doc_key, doc_name, doc_mime, doc_size, doc_sha256, submitted_at, verified_by, verified_at) values (${shop.id}, ${day(-300)}, 'approved', ${`private/shops/${shop.id}/${crypto.randomUUID()}.pdf`}, 'vat.pdf', 'application/pdf', 1, repeat('a', 64), now(), ${w.boss.id}, now())`;
  const b = await R.riding({ shop, back: 3 }); await w.owner`delete from booking.booking_fees where booking_id = ${b.id}`; await w.owner`update booking.bookings set commission_rate = 0.15, commission_amount = 11250 where id = ${b.id}`;
  const tax = () => w.api(`/bookings/${b.ref}/tax-invoice`, { token: b.who.token }).then((r) => [r.json.doc.total, r.json.doc.period.days]);
  assert.equal((await w.api(`/bookings/${b.ref}/tax-invoice`, { token: b.who.token, method: 'PUT', body: { type: 'person', name: 'สมชาย ใจดี', taxId: '', email: 'tax@example.com', address: { houseNo: '99', province: 'กรุงเทพมหานคร', district: 'ปทุมวัน', subdistrict: 'ปทุมวัน', postcode: '10330' } } })).status, 200);
  const was = [await deal(b), await tax()]; assert.deepEqual(was[1], [75000, 3]); assert.equal(await R.out(b.shop, 3), '110'); await R.step(b, 'return'); assert.deepEqual([await R.out(b.shop, 3), [await deal(b), await tax()], await refund(b)], ['000', was, null]);
});
T('the return pressed on two phones: the days come back once', async () => {
  for (let i = 0; i < 4; i++) {
    const shop = await R.shopAt(2), b = await R.riding({ shop, back: 3 }); await w.hold(shop, await w.newUser('beside'), { from: day(1), to: day(3) }); assert.equal(await R.out(shop, 3), '220');
    const both = await R.race(b.id, () => R.step(b, 'return'), () => R.step(b, 'return')); assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]); assert.equal(await R.out(shop, 3), '110');
  }
});
T('the return and someone booking the day it frees, at once: they have it or it is sold out, and the calendar counts right', async () => {
  const seen = new Set();
  for (let i = 0; i < 10; i++) {
    const b = await R.riding({ back: 3 }), next = await w.newUser('race'), [r, k] = await Promise.all(flip(i, () => R.step(b, 'return'), () => w.book(b.shop, next, { from: day(1), to: day(2) })).map((f) => f())).then((x) => flip(i, ...x));
    assert.equal(r.status, 200, r.text); assert.ok(k.status === 201 || k.json.error === 'sold_out', k.text); seen.add(k.status); assert.equal(await R.out(b.shop, 3), k.status === 201 ? '100' : '000'); await R.stock(b.shop);
  }
  assert.ok(seen.size);
  for (let i = 0; i < 6; i++) {   // five at once, and someone moving their dates there
    const b = await R.riding({ back: 3 }), who = await Promise.all([1, 2, 3, 4, 5].map(() => w.newUser('five'))), m = { who: await w.newUser('mover'), shop: b.shop }, h = await w.hold(b.shop, m.who, { from: day(20), to: day(21) }); await w.pay(h.refNo, m.who); m.ref = h.refNo;
    const to = { from: day(1), to: day(2), pick: '10:00', drop: '10:00' }, all = await Promise.all([R.step(b, 'return'), ...who.map((u) => w.book(b.shop, u, to)), post(`/bookings/${m.ref}/change-dates`, m.who, { ...to, expected: { totalAmount: 25000, due: 0, freeEnds: true } })]);
    assert.equal(all[0].status, 200, all[0].text); assert.ok(all.every((r) => r.status < 500), all.map((r) => r.text).join('\n')); assert.ok(all.slice(1).filter((r) => r.status < 300).length <= 1); await R.stock(b.shop);
  }
});
T('the return and the shop’s yes to more days, at once: over either way, and every day is free', async () => {
  for (let i = 0; i < 6; i++) {
    const b = await R.riding({ back: 3 }), a = await R.ask(b, R.at(b, 2)), id = a.json.booking.extension.waiting.id, [r, y] = await R.race(b.id, ...flip(i, () => R.step(b, 'return'), () => R.answer(b, id))).then((x) => flip(i, ...x));
    assert.equal(r.status, 200, r.text); assert.ok([200, 409].includes(y.status), y.text); assert.equal(await R.out(b.shop), '0000000'); assert.equal((await R.row(b)).status, 'returned');
  }
});

/* ---------- 3) free cancellation after a move ---------- */
const shopWith = async (hours) => { const s = await w.newShop(); await w.owner`update shop.rate_plans set free_cancel_hours = ${hours} where shop_id = ${s.id}`; return s; };
/** paid at a shop with this notice, picked up in 3 days at 10:00, and the shop has no bike */
const stuck = async (hours, { fee = true } = {}) => {
  const shop = await shopWith(hours), who = await w.newUser('moved'), h = await w.hold(shop, who); await w.pay(h.refNo, who); const b = { shop, who, ref: h.refNo, id: h.id };
  await w.owner.begin(async (tx) => { const u = (k) => tx`update shop.inventory_days d set units_sold = units_sold + ${k}::int from booking.bookings x where x.id = ${b.id} and d.fleet_line_id = ${shop.line} and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
    await u(-1); await tx`update booking.bookings set pick_at = ${`${day(3)} 10:00+07`}, return_at = ${`${day(4)} 10:00+07`}, free_cancel_until = ${`${day(3)} 10:00+07`}::timestamptz - make_interval(hours => ${hours}) where id = ${b.id}`; await u(1); });
  if (!fee) await w.owner`delete from booking.booking_fees where booking_id = ${b.id}`;
  assert.equal((await R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200); return b;
};
const lines = (to) => ({ shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] });
const MOVES = { traveller: (b, to) => post(`/bookings/${b.ref}/move`, b.who, { ...lines(to), expected: { freeEnds: true } }), team: (b, to) => w.adm(`/bookings/${b.ref}/move`, { method: 'POST', body: { ...lines(to), agreed: true, reason: REASON } }) };
const moved = async (b, to, by = 'traveller') => { const r = await MOVES[by](b, to); assert.equal(r.status, 201, r.text); return { shop: to, who: b.who, ref: r.json.booking.refNo, id: r.json.booking.id }; };
const noticeOf = (x) => (new Date(x.pickAt) - new Date(x.freeCancelUntil)) / 36e5;
/** what each side is told of this shop before the move; asked of the function, as the list keeps to the nearest 8 */
const told = async (b, to) => { await w.owner`update shop.shops set status = 'suspended' where slug like 'hold-%' and status = 'active' and id <> all(${[b.shop.id, to.id]}::uuid[])`; await w.owner`update shop.shops s set location = o.location from shop.shops o where s.id = ${to.id} and o.id = ${b.shop.id}`;
  const get = async (r) => { const p = r.json.shops.find((s) => s.slug === to.slug)?.lines[0].plans[0]; assert.ok(p, r.text.slice(0, 300)); return [R.th(p.freeCancelUntil), p.freeCancelOver]; };
  const mine = await get(await w.api(`/bookings/${b.ref}/alternatives`, { token: b.who.token })); assert.deepEqual(await get(await w.adm(`/bookings/${b.ref}/alternatives`)), mine); return mine; };
const until = (hours) => new Date(Date.parse(`${day(3)}T10:00:00Z`) - hours * 36e5).toISOString().slice(0, 16);

T('24 hours and 7 days, either way round, 3 days before: 24 hours, and all of the fee comes back; the same time on every page and in the email', async () => {
  for (const [from, to] of [[24, 168], [168, 24]]) for (const by of ['traveller', 'team']) {
    const a = await stuck(from), shop = await shopWith(to); assert.deepEqual(await told(a, shop), [until(24), false]);
    const b = await moved(a, shop, by), mine = await w.read(b.ref, b.who), theirs = (await w.shopApi(shop, `/bookings/${b.ref}`)).json.booking, team = (await w.adm(`/bookings/${b.ref}`)).json.booking, [mail] = (await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_confirmed');
    for (const t of [mine.freeCancelUntil, theirs.freeCancelUntil, team.freeCancelUntil, mail.payload.freeCancelUntil]) assert.equal(R.th(t), until(24), `${from} ${to} ${by}`);
    assert.deepEqual([mine.items[0].freeCancelHours, mine.cancelNow.refund, mine.cancelFree], [24, 3000, true]); assert.equal((await cancel(b)).status, 200); assert.equal(await refund(b), 3000);
  }
});
T('nothing free is left after the move: not moved until they say they know, also when the time ran out with the page open; the first shop’s refund is still there', async () => {
  for (const hours of [168, 24]) {
    const a = await stuck(hours), shop = await shopWith(hours); if (hours === 24) { assert.deepEqual(await told(a, shop), [until(24), false]);
      await w.owner`update booking.bookings set free_cancel_until = clock_timestamp() - interval '1 second' where id = ${a.id}`; await w.owner`update shop.rate_plans set free_cancel_hours = 168 where shop_id = ${shop.id}`; }
    for (const extra of [{}, { expected: { freeEnds: false } }]) { const r = await post(`/bookings/${a.ref}/move`, a.who, { ...lines(shop), ...extra }); assert.deepEqual([r.status, r.json.error, r.json.freeEnds, r.json.paid], [409, 'move_terms', true, 3000], r.text); }
    assert.deepEqual([(await w.row(a.ref)).status, (await w.owner`select count(*)::int as n from booking.bookings where shop_id = ${shop.id}`)[0].n, await w.sold(shop, day(3))], ['confirmed', 0, 0]); assert.equal((await cancel(a)).status, 200); assert.equal(await refund(a), 3000);
  }
});
T('7 days at both, 3 days before: over, said before the move, and nothing comes back after it; now it still does', async () => {
  for (const by of ['traveller', 'team']) {
    const a = await stuck(168), shop = await shopWith(168); assert.deepEqual(await told(a, shop), [until(168), true]); assert.equal((await w.read(a.ref, a.who)).cancelNow.refund, 3000);
    const b = await moved(a, shop, by), x = await w.read(b.ref, b.who); assert.deepEqual([x.cancelFree, x.cancelNow.refund, noticeOf(x)], [false, 0, 168]); assert.match(render('email.booking_confirmed', (await w.mails(b.id)).find((m) => m.eventType === 'email.booking_confirmed').payload, SITE).text, /พ้นเวลายกเลิกฟรีแล้ว ถ้ายกเลิกจะไม่ได้ค่าจองคืน/);
    assert.equal((await cancel(b)).status, 200); assert.equal(await refund(b), null);
  }
});
T('moved again and again: the best it ever had; new dates take it along; the shop’s settings of today change nothing', async () => {
  const seven = await stuck(168), mid = await moved(seven, await shopWith(24)); await R.step(mid, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' }); assert.equal(noticeOf(await w.read((await moved(mid, await shopWith(168))).ref, seven.who)), 24);   // the best was the one in between
  const a = await stuck(24); await w.owner`update shop.rate_plans set free_cancel_hours = 168 where shop_id = ${a.shop.id}`; const one = await shopWith(168), b = await moved(a, one); await R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' });
  const two = await shopWith(336), c = await moved(b, two, 'team'); assert.equal(noticeOf(await w.read(c.ref, c.who)), 24); await w.owner`update shop.rate_plans set free_cancel_hours = 720 where shop_id = ${two.id}`;
  const p = await look(c, at(20, 1)); assert.equal(p.freeEnds, false); assert.equal((await change(c, at(20, 1))).status, 200); const x = await w.read(c.ref, c.who); assert.deepEqual([noticeOf(x), R.th(x.pickAt)], [24, `${day(20)}T10:00`]);
  const better = await stuck(48), zero = await shopWith(0), d = await moved(better, zero); assert.equal(noticeOf(await w.read(d.ref, d.who)), 0);
});
T('a booking from before the booking fee keeps to the shop it is moved to, as it always did', async () => {
  for (const by of ['traveller', 'team']) { const a = await stuck(24, { fee: false }), shop = await shopWith(168); assert.deepEqual(await told(a, shop), [until(168), true]); assert.equal(noticeOf(await w.read((await moved(a, shop, by)).ref, a.who)), 168); }
});
