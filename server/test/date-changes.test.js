/* Changing the dates of a booking, and the booking fee that comes with it (KickRent spec 3.3; 0094, 0095, lib/date-change.js):
   compared with what was really paid, waited for with only the added days held, and one end to every request. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { withCtx } from '../db.js';
import { cancelUnanswered } from '../lib/cancel.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { day, SKIP, world } from './hold-world.js';

let w;
before(async () => { if (!SKIP) w = await world(); });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const REASON = 'โทรยืนยันกับลูกค้าแล้ว';

const priced = (shop, baht, days = null) => (days ? w.owner`update shop.inventory_days set price_per_day = ${baht * 100} where fleet_line_id = ${shop.line} and day = any(${days}::date[])` : w.owner`update shop.fleet_lines set base_price_per_day = ${baht * 100} where id = ${shop.line}`);
const shopAt = async (baht = 250, units = 1) => { const s = await w.newShop({ units }); await priced(s, baht); return s; };
/** a paid booking from day 30 for `days` */
const booked = async ({ shop, who, days = 3, baht = 250, units = 1, extra = {} } = {}) => {
  shop ??= await shopAt(baht, units); who ??= await w.newUser('dates');
  const b = await w.hold(shop, who, { to: day(30 + days), ...extra }), r = await w.pay(b.refNo, who); assert.equal(r.status, 200, r.text);
  return { shop, who, ref: b.refNo, id: b.id };
};
const post = (path, who, body = {}, init = {}) => w.api(path, { token: who.token, method: 'POST', body, ...init });
const at = (from, days, more = {}) => ({ from: day(from), to: day(from + days), pick: '10:00', drop: '10:00', ...more });
const look = async (b, to) => (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token })).json;
const yesTo = ({ totalAmount, due, freeEnds }) => ({ totalAmount, due, freeEnds });
/** asked and agreed to as the page does it */
const change = async (b, to, init) => { const p = await look(b, to); return post(`/bookings/${b.ref}/change-dates`, b.who, { ...to, ...(p.totalAmount !== undefined && { expected: yesTo(p) }) }, init); };
const pay = (b, id) => post(`/bookings/${b.ref}/change-dates/simulate-payment`, b.who, { id });
const waiting = async (b) => (await w.read(b.ref, b.who)).dateChange;
const cancel = async (b) => { const { refund, fee } = (await w.read(b.ref, b.who)).cancelNow; return post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund, fee } }); };
const refund = async (b) => (await w.owner`select amount from booking.fee_refunds where booking_id = ${b.id}`)[0]?.amount ?? null;
const step = (b, name, body = {}) => w.shopApi(b.shop, `/bookings/${b.ref}/${name}`, { method: 'POST', body });
const cant = (b) => step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' });
const team = (b, what, body) => w.adm(`/bookings/${b.ref}/${what}`, { method: 'POST', body });
/** bikes out on days 30, 31, … */
const out = async (shop, n = 8, from = 30) => { const o = []; for (let i = 0; i < n; i++) o.push(await w.sold(shop, day(from + i))); return o.join(''); };
const mails = async (b, type) => (await w.mails(b.id)).filter((m) => m.eventType === type);
const endsIn = (b, secs) => w.owner`update booking.date_changes set expires_at = clock_timestamp() + make_interval(secs => ${secs}) where booking_id = ${b.id} and status = 'awaiting_payment'`;
const states = async (b) => (await w.owner`select status from booking.date_changes where booking_id = ${b.id} order by created_at`).map((x) => x.status).join(' ');
/** the booking's own days moved in the tables, with the bikes: pick-up `secs` from now */
const redate = (b, secs, days = 1) => w.owner.begin(async (tx) => {
  const units = (n) => tx`update shop.inventory_days d set units_sold = units_sold + ${n}::int from booking.bookings x where x.id = ${b.id} and d.fleet_line_id = ${b.shop.line} and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
  await units(-1); await tx`update booking.bookings set pick_at = clock_timestamp() + make_interval(secs => ${secs}), return_at = clock_timestamp() + make_interval(secs => ${secs + days * 86400}), rental_days = ${days} where id = ${b.id}`; await units(1);
});
const freeIn = (b, secs) => w.owner`update booking.bookings set free_cancel_until = clock_timestamp() + make_interval(secs => ${secs}) where id = ${b.id}`;
const holding = async (id) => { let go; const gate = new Promise((r) => { go = r; }); let locked; const got = new Promise((r) => { locked = r; });
  const done = w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${id} for update`; locked(); await gate; }); await got; return async () => { go(); await done; }; };
const race = async (id, ...jobs) => { const release = await holding(id); const all = jobs.map((j) => j()); await new Promise((r) => setTimeout(r, 150)); await release(); return Promise.all(all); };

T('what it costs now is said with the new price, as the booking itself has it: a page left open compares with that', async () => {
  const b = await booked(); const r = await look(b, { from: day(60), to: day(66), pick: '23:50', drop: '23:50' }), { booking } = (await w.api(`/bookings/${b.ref}`, { token: b.who.token })).json; assert.equal(r.now, booking.payTotal); assert.ok(r.now > booking.totalAmount, 'with its booking fee');
});
T('a shop closing for good: no later than the day it closes, or than the booking ends already; the page says which', async () => {
  const b = await booked(), closing = (n) => w.owner`update shop.shops set status = 'closing', closes_on = ${day(n)} where id = ${b.shop.id}`;
  const ask = (to) => w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token }), send = (to) => post(`/bookings/${b.ref}/change-dates`, b.who, to);
  await closing(40);
  for (const r of [await ask(at(38, 3)), await send(at(38, 3))]) assert.deepEqual([r.status, r.json.error, r.json.last], [409, 'shop_closes', day(40)], r.text);
  { const x = (await ask(at(37, 3))).json; assert.equal(x.available, true, JSON.stringify(x)); }
  await closing(31);   // it ends on day 33 already
  assert.equal((await ask(at(31, 3))).json.last, day(33)); assert.equal((await ask(at(30, 3, { pick: '11:00', drop: '11:00' }))).json.available, true);
  const r = await change(b, at(29, 3)); assert.equal(r.status, 200, r.text);
  await w.owner`update shop.shops set status = 'active', closes_on = null where id = ${b.shop.id}`; assert.equal((await ask(at(60, 3))).json.available, true);
});

/* ---------- 1) how much ---------- */
T('paid 90: to 110 nothing is collected, then to 140 it is 50, and cancelling owes 140 back; without that, 90', async () => {
  const b = await booked();   // 3 × 250: a fee of 90
  const base = async (total) => { await w.owner`update shop.inventory_days set price_per_day = null where fleet_line_id = ${b.shop.line}`; const n = total / 50; await priced(b.shop, 50); await priced(b.shop, (n - 2) * 50, [day(30), day(40)]); };
  await base(950);
  const p = await look(b, at(40, 3)); assert.deepEqual([p.totalAmount, p.feePaid, p.due, p.bookingFee.amount, p.payTotal], [95000, 9000, 0, 9000, 104000]);
  const one = await change(b, at(40, 3)); assert.equal(one.status, 200, one.text);
  let x = await w.row(b.ref); assert.deepEqual([x.feeAmount, x.paidAmount, one.json.booking.bookingFee.amount, one.json.booking.payTotal, one.json.booking.cancelNow.refund], [11000, 9000, 9000, 104000, 9000]);
  const twin = await booked(); await priced(twin.shop, 50); await priced(twin.shop, 850, [day(40)]); await change(twin, at(40, 3)); await cancel(twin); assert.equal(await refund(twin), 9000);
  await base(1150);
  const two = await change(b, at(30, 3)); assert.deepEqual([two.status, two.json.booking.dateChange.due], [202, 5000], two.text);
  assert.equal((await pay(b, two.json.booking.dateChange.id)).status, 200);
  x = await w.row(b.ref); assert.deepEqual([x.feeAmount, x.paidAmount], [14000, 14000]);
  await cancel(b); assert.equal(await refund(b), 14000);
});
T('the rent goes up and the fee is not collected: before, after and the difference are what they really pay, on the page and in the email', async () => {
  const b = await booked(), was = await w.read(b.ref, b.who); await priced(b.shop, 50); await priced(b.shop, 850, [day(40)]);   // 750 → 950: a fee of 110 worked out, 90 paid
  const p = await look(b, at(40, 3)), done = (await change(b, at(40, 3))).json.booking;
  assert.deepEqual([was.payTotal, p.payTotal, done.payTotal, p.bookingFee.amount, done.bookingFee.amount, p.due], [84000, 104000, 104000, 9000, 9000, 0]);
  assert.equal(p.payTotal - was.payTotal, p.difference, 'only the rent went up');
  assert.equal((await w.api('/me/bookings?detail=1&tab=all', { token: b.who.token })).json.bookings.find((x) => x.refNo === b.ref).payTotal, 104000);
  assert.equal((await w.api('/me/bookings?tab=all', { token: b.who.token })).json.bookings.find((x) => x.refNo === b.ref).bookingFeeAmount, 9000);
  const { pin } = (await mails(b, 'email.booking_confirmed'))[0].payload, found = await w.api('/bookings/find', { method: 'POST', body: { ref: b.ref, pin } });
  assert.deepEqual([found.json.booking?.bookingFee?.amount, found.json.booking?.payTotal], [9000, 104000], found.text);
  const [m] = await mails(b, 'email.booking_dates_changed'), text = render(m.eventType, m.payload, SITE).text;
  assert.match(text, /฿840 → ฿1,040 \(เพิ่ม ฿200\)/); assert.match(text, /ค่าจอง \(จ่ายแล้ว\): ฿90/); assert.match(text, /รวม ฿1,040/);
  for (const x of await mails(b, 'email.shop_booking_dates_changed')) { const said = render(x.eventType, x.payload, SITE).text; assert.match(said, /฿750 → ฿950/); assert.doesNotMatch(said, /ค่าจอง|฿90\b|฿1,040/); assert.doesNotMatch(JSON.stringify(x.payload), /booking_?fee|topUp/i); }
  /* with a difference paid: 840 → 1,400 */
  const c = await booked(), r = await change(c, at(30, 5)); assert.equal((await look(b, at(40, 3))).same, true);
  assert.equal(r.json.booking.payTotal, 84000); await pay(c, r.json.booking.dateChange.id); assert.equal((await w.read(c.ref, c.who)).payTotal, 140000);
  const [n] = await mails(c, 'email.booking_dates_changed'); assert.match(render(n.eventType, n.payload, SITE).text, /฿840 → ฿1,400 \(เพิ่ม ฿560\)/);
});
T('20 is not collected and 30 is; a repeat customer keeps the half rate; the threshold is the one booked with', async () => {
  /* base 750 → 958 or 959: 114.96 or 115.08, a fee of 110 or 120, 20 or 30 more (29 and 30: fee-tens.test.js, a booking of before). In the database, as a day's price has no 1 baht steps */
  const b = await booked(), due = async (base, id = b.id) => (await w.owner`select fee, due, lower from booking.fee_change(${id}, ${base * 100})`)[0];
  assert.deepEqual([{ ...await due(958) }, { ...await due(959) }], [{ fee: 11000, due: 0, lower: false }, { fee: 12000, due: 3000, lower: false }]);
  const half = await booked(); await w.owner`update booking.booking_fees set discount_reason = 'repeat', applied_rate = rate * 0.5, fee_amount = 5000, net_amount = 5000, paid_amount = 5000 where booking_id = ${half.id}`;
  assert.deepEqual([(await due(1000, half.id)).due, (await due(1250, half.id)).due], [0, 3000]);
  const was = await w.set('booking_fee.change_threshold', 5000);
  try {
    const later = await booked(); assert.deepEqual([(await look(later, at(30, 4))).due, (await look(b, at(30, 4))).due], [0, 3000]);
    assert.equal((await change(later, at(30, 4))).status, 200);
  } finally { await w.set('booking_fee.change_threshold', was); }
  const s = (await w.adm('/settings')).json.settings.find((k) => k.key === 'booking_fee.change_threshold');
  assert.deepEqual([s.value, (await w.adm('/settings/booking_fee.change_threshold', { method: 'PUT', body: { value: -100, reason: REASON, rowVersion: s.rowVersion } })).status], [3000, 422]);
});
T('a lower fee is refused with what to do; not when it only came back to what was paid, nor when the minimum keeps it', async () => {
  const b = await booked({ days: 4 });   // 1,000: 120
  const p = await look(b, at(30, 3)); assert.deepEqual([p.available, p.feeLower, p.feePaid], [false, true, 12000]);
  const no = await post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(30, 3), expected: yesTo(p) });
  assert.deepEqual([no.status, no.json.error, no.json.paid, no.json.fee, await out(b.shop, 5)], [409, 'fee_lower', 12000, 9000, '11110']);
  const back = await booked(); await priced(back.shop, 50); await priced(back.shop, 850, [day(40)]);
  await change(back, at(40, 3)); assert.equal((await w.row(back.ref)).feeAmount, 11000);
  await w.owner`update shop.inventory_days set price_per_day = null where fleet_line_id = ${back.shop.line}`; await priced(back.shop, 250);
  const same = await change(back, at(30, 3)); assert.deepEqual([same.status, (await w.row(back.ref)).feeAmount, (await w.row(back.ref)).paidAmount], [200, 9000, 9000], same.text);
  const least = await booked({ baht: 100, days: 2 });   // ฿24 of 200: the minimum, 30
  const short = await change(least, at(30, 1)); assert.deepEqual([short.status, (await w.row(least.ref)).paidAmount, await out(least.shop, 3)], [200, 3000, '100'], short.text);
});
T('add-ons added since are out of the base; a package\'s trip dropped costs nothing until the dates change; an old booking pays no fee', async () => {
  const shop = await shopAt(); await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${shop.id}, 'topbox', 'กล่อง', 'Box', 20000, 'rental')`;
  const b = await booked({ shop });
  assert.equal((await post(`/bookings/${b.ref}/addons`, b.who, { addons: ['topbox'] })).status, 200);
  const p = await look(b, at(30, 4)); assert.deepEqual([p.totalAmount, p.due], [120000, 3000]);   // of 1,000, not 1,200
  const old = await booked(); await w.owner`delete from booking.booking_fees where booking_id = ${old.id}`; await w.owner`update booking.bookings set commission_rate = 0.15 where id = ${old.id}`;
  const r = await change(old, at(30, 5)); assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.booking.bookingFee, (await w.row(old.ref)).commissionAmount], [undefined, 18750]);
  /* C-1096, C-1097: 250 × 3 − 50, a fee of 80; the trip gone, 4 days are 1,000: 120, 40 more */
  const s2 = await shopAt(), trip = await w.newTrip(s2); await w.owner`update tour.packages set discount_value = 5000 where id = ${trip.packageId}`;
  const k = await booked({ shop: s2, extra: { package: { id: trip.packageId, departureId: trip.departureId, day: day(31), adults: 1 } } });
  assert.equal((await w.row(k.ref)).paidAmount, 8000);
  const [{ refNo }] = await w.owner`select ref_no from tour.bookings where bike_booking_id = ${k.id}`;
  assert.equal((await post(`/tour-bookings/${refNo}/cancel`, k.who)).status, 200);
  const now = await w.read(k.ref, k.who); assert.deepEqual([now.totalAmount, now.bookingFee.amount, now.dateChange], [75000, 8000, null]);
  assert.equal((await look(k, at(30, 4))).due, 4000);
});
T('moved to another shop, then new dates: the new shop\'s price is not the traveller\'s to pay, the days they add are', async () => {
  for (const by of ['traveller', 'team']) for (const [baht, plusDay] of [[350, 4000], [200, 0]]) {
    const b = await booked(), to = await shopAt(baht); await cant(b);
    const line = { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] };
    const r = by === 'team' ? await team(b, 'move', { ...line, agreed: true, reason: REASON }) : await post(`/bookings/${b.ref}/move`, b.who, line);
    assert.equal(r.status, 201, r.text);
    const n = { ref: r.json.booking.refNo, id: r.json.booking.id, shop: to, who: b.who };
    const same = await look(n, at(40, 3)); assert.deepEqual([same.due, same.feeLower, same.feePaid], [0, false, 9000], `${by} ${baht}`);
    assert.equal((await look(n, at(30, 4))).due, plusDay, `${by} ${baht} one more day`);   // 350: 1,400 → 170, less the 40 the move brought, less 90
    assert.equal((await look(n, at(30, 1))).feeLower, true);
    const ok = await change(n, at(40, 3)); assert.equal(ok.status, 200, ok.text); assert.equal((await w.row(n.ref)).paidAmount, 9000);
    await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${to.id}, 'topbox', 'กล่อง', 'Box', 90000, 'rental')`;
    await post(`/bookings/${n.ref}/addons`, n.who, { addons: ['topbox'] });
    assert.equal((await look(n, at(50, 3))).due, 0, 'added after the move: still not in the base');
  }
});

/* ---------- 2) waiting ---------- */
T('while the difference is waited for the booking is as it was, only the added days are held, and nobody else hears of it', async () => {
  const b = await booked(), other = await w.newUser();
  await w.owner`update booking.bookings set reminded_pickup_at = now() where id = ${b.id}`;
  const r = await change(b, at(30, 5)), c = r.json.booking.dateChange;
  assert.deepEqual([r.status, r.json.booking.rentalDays, r.json.booking.totalAmount, r.json.booking.status, r.json.booking.bookingFee.amount], [202, 3, 75000, 'confirmed', 9000], r.text);
  assert.deepEqual([c.due, c.rentalDays, c.totalAmount, c.leftSeconds > 880 && c.leftSeconds <= 900], [6000, 5, 125000, true]);
  assert.equal(await out(b.shop, 6), '111110');
  assert.equal((await w.book(b.shop, other, { from: day(33), to: day(34) })).json.error, 'sold_out');
  /* a price of the shop's that changes now is not the one agreed */
  await priced(b.shop, 900);
  assert.ok(r.json.booking.shopPhone, 'still confirmed: the shop\'s number stays');
  /* the shop: three days, no request, no amount */
  const shop = await w.shopApi(b.shop, `/bookings/${b.ref}`); assert.equal(shop.json.booking.rentalDays, 3);
  for (const p of [`/bookings/${b.ref}`, '/bookings?detail=1', '/overview', '/notifications']) assert.doesNotMatch((await w.shopApi(b.shop, p)).text, /dateChange|date_change|due_?amount|\b6000\b|125000/i, p);
  assert.equal((await withCtx(w.sql, { userId: w.boss.id, shopId: b.shop.id }, (tx) => tx`select 1 from booking.date_changes`)).length, 0);
  assert.equal((await withCtx(w.sql, { userId: other.id }, (tx) => tx`select 1 from booking.date_changes`)).length, 0);
  assert.deepEqual([(await mails(b, 'email.booking_dates_changed')).length, (await mails(b, 'email.shop_booking_dates_changed')).length, !!(await w.row(b.ref)).remindedPickupAt], [0, 0, true]);
  assert.equal((await w.owner`select 1 from booking.booking_events where booking_id = ${b.id} and kind = 'dates_changed'`).length, 0);
  assert.equal((await w.adm(`/bookings/${b.ref}`)).json.dateChanges[0].dueAmount, 6000);
  for (const [path, body] of [['change-dates', at(50, 3)], ['addons', { addons: ['x'] }]]) assert.equal((await post(`/bookings/${b.ref}/${path}`, b.who, body)).json.error, 'change_waiting');
  /* paid: as it was agreed, told once to each, and the PIN is the same */
  const pin = (await w.row(b.ref)).pinHash, done = await pay(b, c.id); assert.equal(done.status, 200, done.text);
  const now = done.json.booking; assert.deepEqual([now.rentalDays, now.totalAmount, now.payAtShopAmount, now.bookingFee.amount, now.payTotal, now.dateChange, now.items[0].lineAmount], [5, 125000, 125000, 15000, 140000, null, 125000]);
  assert.deepEqual([await out(b.shop, 6), (await w.row(b.ref)).pinHash === pin, (await w.row(b.ref)).remindedPickupAt === null], ['111110', true, false]);   // the same pick-up: reminded of already
  assert.deepEqual([(await pay(b, c.id)).json.error, (await w.row(b.ref)).paidAmount, await out(b.shop, 6)], ['payment_not_needed', 15000, '111110']);
  const [m] = await mails(b, 'email.booking_dates_changed'), shopMails = await mails(b, 'email.shop_booking_dates_changed');
  assert.match(render(m.eventType, m.payload, SITE).text, /จ่ายส่วนต่างแล้ว ฿60/);
  assert.equal(new Set(shopMails.map((x) => x.payload.to)).size, shopMails.length);
  for (const x of shopMails) assert.doesNotMatch(render(x.eventType, x.payload, SITE).text, /฿60\b|ค่าจอง/);
  assert.doesNotMatch(JSON.stringify(await w.owner`select before, after from booking.booking_events where booking_id = ${b.id}`), /\b(6000|15000|9000)\b/);
  assert.equal((await w.owner`select count(*)::int as n from core.notifications where user_id = ${b.who.id} and title like 'เปลี่ยนวันที่การจองแล้ว%'`)[0].n, 1);
});
T('the days given up come back only once it is paid, and other days altogether are held whole', async () => {
  const b = await booked(), r = await change(b, at(32, 5));   // days 32–36 for 30–32
  assert.deepEqual([r.status, await out(b.shop, 8)], [202, '11111110']);
  await pay(b, r.json.booking.dateChange.id); assert.equal(await out(b.shop, 8), '00111110');
});
T('the time runs out: the added days are free at the next request, once, the booking as it was; an old page pays for nothing', async () => {
  const b = await booked(), r = await change(b, at(30, 5)), id = r.json.booking.dateChange.id;
  await endsIn(b, 0);
  assert.equal((await pay(b, id)).json.error, 'change_expired');
  await Promise.all(Array.from({ length: 6 }, () => w.api('/settings'))); await w.worker`select booking.expire_due()`;
  assert.deepEqual([await out(b.shop, 6), await states(b), await waiting(b), (await w.row(b.ref)).rentalDays, (await w.row(b.ref)).paidAmount, (await w.row(b.ref)).status], ['111000', 'expired', null, 3, 9000, 'confirmed']);
  assert.equal((await w.owner`select count(*)::int as n from core.notifications where user_id = ${b.who.id} and title = 'ยังไม่ได้เปลี่ยนวัน'`)[0].n, 1);
  assert.equal((await w.book(b.shop, await w.newUser(), { from: day(33), to: day(34) })).status, 201);
  /* exactly at the end it is over */
  const c = await booked(), q = await change(c, at(30, 5));
  const [{ end }] = await w.owner`update booking.date_changes set expires_at = clock_timestamp() where booking_id = ${c.id} returning expires_at as end`; assert.ok(end);
  assert.equal((await pay(c, q.json.booking.dateChange.id)).status, 409);
});
T('given up by the traveller: free at once, asked again as often as they like, and it counts to no limit of theirs', async () => {
  const b = await booked();
  for (let i = 0; i < 6; i++) {
    const r = await change(b, at(30, 5)); assert.equal(r.status, 202, r.text);
    if (i % 2) { await endsIn(b, 0); await w.worker`select booking.expire_due()`; } else assert.equal((await post(`/bookings/${b.ref}/change-dates/cancel`, b.who)).json.booking.dateChange, null);
    assert.equal(await out(b.shop, 6), '111000');
  }
  assert.equal((await post(`/bookings/${b.ref}/change-dates/cancel`, await w.newUser())).status, 404);
  assert.equal((await w.book(await shopAt(), b.who)).status, 201);
});

/* ---------- 3) what else can happen to the booking meanwhile ---------- */
T('cancelled, without a bike, handed over, a no-show, cancelled by the team: the request is over and no bike stays out', async () => {
  const ends = {
    cancelled: [async (b) => { assert.equal((await cancel(b)).status, 200); assert.equal(await refund(b), 9000); }, '000000'],
    'no bike': [async (b) => { assert.equal((await cant(b)).status, 200); }, '111000'],
    'picked up': [async (b) => { await redate(b, 3600, 3); assert.equal((await step(b, 'pickup')).status, 200); }, null],
    'no show': [async (b) => { await redate(b, -7300, 3); assert.equal((await step(b, 'no-show')).status, 200); }, null],
    team: [async (b) => { assert.equal((await team(b, 'cancel', { who: 'team', reason: 'weather', fee: 'terms' })).status, 200); assert.equal(await refund(b), 9000); }, '000000'],
  };
  for (const [name, [fn, left]] of Object.entries(ends)) {
    const b = await booked(), r = await change(b, at(30, 5)); assert.equal(r.status, 202);
    await fn(b);
    assert.deepEqual([await states(b), await out(b.shop, 6)], ['cancelled', left ?? '000000'], name);
    assert.equal((await pay(b, r.json.booking.dateChange.id)).json.error, 'payment_not_needed', name);
    assert.equal((await w.row(b.ref)).paidAmount, 9000);
    const [{ total }] = await w.owner`select coalesce(sum(units_sold), 0)::int as total from shop.inventory_days where fleet_line_id = ${b.shop.line}`;
    assert.equal(total, ['confirmed', 'picked_up'].includes((await w.row(b.ref)).status) ? 3 : 0, `${name}: every day of the calendar`);
  }
});
T('there is never time to pay past the old pick-up, nor past when the new one can still be booked', async () => {
  const b = await booked({ days: 1 }); await redate(b, 300); await freeIn(b, 299);
  await w.owner`update booking.bookings set free_cancel_until = pick_at where id = ${b.id}`;
  const r = await change(b, at(30, 3)); assert.equal(r.status, 202, r.text);
  assert.ok(r.json.booking.dateChange.leftSeconds <= 300);
  const early = await booked({ days: 1, baht: 500 });   // an earlier pick-up: its own hour ahead bounds it
  const [{ soon }] = await w.owner`select to_char((now() + interval '66 minutes') at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') as soon`, [d, t] = soon.split(' ');
  const q = { from: d, to: day(9), pick: t, drop: t }, e = await change(early, q);
  assert.equal(e.status, 202, e.text); assert.ok(e.json.booking.dateChange.leftSeconds <= 6 * 60, String(e.json.booking.dateChange.leftSeconds));
  const [{ late }] = await w.owner`select to_char((now() + interval '50 minutes') at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') as late`, [d2, t2] = late.split(' ');
  const no = await booked(); assert.equal((await post(`/bookings/${no.ref}/change-dates`, no.who, { from: d2, to: day(5), pick: t2, drop: t2 })).json.error, 'too_soon');
});
T('free cancellation ends while they pay: the dates still change, and the booking fee does not become refundable again', async () => {
  const b = await booked(), r = await change(b, at(60, 5)); assert.equal(r.status, 202);
  await freeIn(b, -1);
  const done = await pay(b, r.json.booking.dateChange.id);
  assert.deepEqual([done.status, done.json.booking.rentalDays, done.json.booking.cancelNow], [200, 5, { paid: 15000, refund: 0, fee: 0 }], done.text);
  assert.equal((await look(b, at(90, 5))).reason, 'late', 'nor movable again');
  await cancel(b); assert.equal(await refund(b), null);
  /* asked after it ended: refused, as before */
  const late = await booked(); await freeIn(late, -1); assert.equal((await post(`/bookings/${late.ref}/change-dates`, late.who, at(60, 5))).json.reason, 'late');
});
T('the free time follows the new dates: back and forth inside it is still the booking\'s own notice; gone at once, it is said first', async () => {
  const b = await booked();
  for (const d of [60, 30, 45]) { const r = await change(b, at(d, 3)); assert.equal(r.status, 200, r.text); assert.equal(new Date(r.json.booking.freeCancelUntil).getTime(), new Date(r.json.booking.pickAt).getTime() - 24 * 36e5); }
  /* the next half hour at least 3 hours away: inside the 24 hours of notice and past the hour a shop needs, whatever time the test runs */
  const soon = new Date(Math.ceil((Date.now() + 3 * 36e5) / 18e5) * 18e5 + 7 * 36e5).toISOString(), clock = soon.slice(11, 16), first = Math.round((Date.parse(soon.slice(0, 10)) - Date.parse(day(0))) / 864e5);
  const next = { ...at(first, 3), pick: clock, drop: clock }, p = await look(b, next);
  assert.equal(p.freeEnds, true);
  const quiet = await post(`/bookings/${b.ref}/change-dates`, b.who, next); assert.deepEqual([quiet.status, quiet.json.error, quiet.json.freeEnds], [409, 'change_terms', true]);
  const yes = await change(b, next); assert.deepEqual([yes.status, yes.json.booking.cancelNow.refund], [200, 0], yes.text);
});

/* ---------- 4) agreed to, and sent twice ---------- */
T('not what the page showed any more: the amounts now, and nothing changed; the same request again changes nothing twice', async () => {
  const b = await booked(), p = await look(b, at(30, 5));
  await priced(b.shop, 300);
  const no = await post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(30, 5), expected: yesTo(p) });
  assert.deepEqual([no.status, no.json.error, no.json.totalAmount, no.json.due, await out(b.shop, 6)], [409, 'change_terms', 150000, 9000, '111000']);
  const quiet = await post(`/bookings/${b.ref}/change-dates`, b.who, at(30, 5)); assert.equal(quiet.json.error, 'change_terms');
  const key = crypto.randomUUID(), body = { ...at(30, 5), expected: yesTo(no.json) }, send = () => post(`/bookings/${b.ref}/change-dates`, b.who, body, { key });
  const all = await Promise.all([send(), send(), send()]);
  assert.deepEqual([all.map((x) => x.status).sort().join(' '), await states(b), await out(b.shop, 6)], ['200 200 202', 'awaiting_payment', '111110'], all.map((x) => x.text).join('\n'));
  await pay(b, (await waiting(b)).id);
  assert.deepEqual([(await send()).json.booking.rentalDays, await states(b)], [5, 'paid']);
  assert.equal((await post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(50, 5) }, { key })).json.error, 'request_key_used');
});
T('shorter than the shop rents from that day: how many days, not "sold out"', async () => {
  const b = await booked({ baht: 100 }); await w.owner`update shop.inventory_days set min_rental_days = 3 where fleet_line_id = ${b.shop.line} and day >= ${day(40)}`;
  const p = await look(b, at(40, 2)); assert.deepEqual([p.available, p.minDays, p.short], [false, 3, []]);
  const r = await post(`/bookings/${b.ref}/change-dates`, b.who, at(40, 2)); assert.deepEqual([r.status, r.json.error, r.json.minDays], [422, 'rental_too_short', 3]);
});
T('the limits of one account count the days it is about to have', async () => {
  const shop = await shopAt(250, 9), who = await w.newUser(), on = { on: w.limited };
  const first = await booked({ shop, who, extra: { lines: [{ model: shop.model, plan: 'flex', qty: 4 }] } });
  const second = await booked({ shop, who, extra: { from: day(60), to: day(63), lines: [{ model: shop.model, plan: 'flex', qty: 3 }] } });
  const send = (b, to, p) => w.call(w.limited, `/api/bookings/${b.ref}/change-dates`, { token: who.token, method: 'POST', body: { ...to, expected: yesTo(p) } });
  const no = await send(second, at(31, 3), await look(second, at(31, 3))); assert.equal(no.json.error, 'too_many_open_bikes_at_shop');
  /* waiting for days 60–64 with four bikes; the three on 60–62 move away first, and a new booking of three there is one too many */
  await change(second, at(80, 3)); const r = await send(first, at(60, 4), await look(first, at(60, 4))); assert.equal(r.status, 202, r.text);
  const more = await w.book(shop, who, { from: day(61), to: day(62), lines: [{ model: shop.model, plan: 'flex', qty: 3 }] }, on); assert.equal(more.json.error, 'too_many_open_bikes_at_shop', more.text);
  assert.equal((await pay(first, r.json.booking.dateChange.id)).status, 200);
});
T('ลค-17 · reminded again about the new dates; the old reminder still in the queue never goes out', async () => {
  const b = await booked(), run = () => createReminders({ worker: w.worker, log: { error: () => {} } }).runOnce();
  await redate(b, 20 * 3600, 3); await w.owner`update booking.bookings set created_at = now() - interval '3 days', free_cancel_until = pick_at where id = ${b.id}`;
  await run(); assert.equal((await mails(b, 'email.booking_reminder_pickup')).length, 1);
  const r = await change(b, at(35, 3)); assert.equal(r.status, 200, r.text);
  assert.deepEqual([(await mails(b, 'email.booking_reminder_pickup')).length, (await w.row(b.ref)).remindedPickupAt], [0, null]);
  await redate(b, 20 * 3600, 3); await run(); await run();
  const [again, ...rest] = await mails(b, 'email.booking_reminder_pickup'); assert.equal(rest.length, 0);
  assert.equal(new Date(again.payload.pickAt).getTime(), (await w.row(b.ref)).pickAt.getTime());
  /* one that went out already stays: it was sent */
  await w.owner`update sys.outbox set published_at = now() where aggregate_id = ${b.id}`; await freeIn(b, 3600);
  await change(b, at(45, 3)); assert.equal((await mails(b, 'email.booking_reminder_pickup')).length, 1);
});
T('a real site has no way to pretend a payment, and the database lets nobody but the worker make a request real', async () => {
  const b = await booked(), r = await change(b, at(30, 5)), id = r.json.booking.dateChange.id;
  const real = w.make({ NODE_ENV: 'production', FEE_PAYMENTS: 'simulate' });
  assert.equal((await w.call(real, `/api/bookings/${b.ref}/change-dates/simulate-payment`, { token: b.who.token, method: 'POST', body: { id } })).status, 404);
  const as = (fn) => withCtx(w.sql, { userId: b.who.id }, fn);
  for (const q of [(tx) => tx`select booking.pay_dates(${id}, 6000, 'simulated')`, (tx) => tx`update booking.date_changes set status = 'paid'`, (tx) => tx`insert into booking.date_changes (booking_id) values (${b.id})`, (tx) => tx`select booking.end_change(${b.id}, 'expired')`,
    (tx) => tx`select booking.take_these(${b.id}, '{}')`, (tx) => tx`update booking.booking_fees set paid_amount = 99999, moved_difference = 99999`]) await assert.rejects(as(q), { code: '42501' });
  assert.equal((await pay({ ...b, who: await w.newUser() }, id)).status, 404);
  const [{ s }] = await w.worker`select booking.pay_dates(${id}, 5900, 'simulated') as s`; assert.equal(s, 'amount_mismatch');
  assert.equal((await waiting(b)).due, 6000);
});

/* ---------- two at once, each on a connection of its own ---------- */
T('paid as something else ends the booking or the time: one outcome, no bike left out, no money without its days', async () => {
  const against = { cancel: (b, said) => post(`/bookings/${b.ref}/cancel`, b.who, said), 'no bike': (b) => cant(b), 'gave up': (b) => post(`/bookings/${b.ref}/change-dates/cancel`, b.who), expiry: async () => ({ status: (await w.worker`select booking.expire_due()`, 0) }),
    'team cancels': (b) => team(b, 'cancel', { who: 'team', reason: 'weather', fee: 'terms' }) };
  for (const [name, other] of Object.entries(against)) for (let i = 0; i < 2; i++) {
    const b = await booked(), r = await change(b, at(30, 5)), id = r.json.booking.dateChange.id, { cancelNow } = r.json.booking, said = { expected: { refund: cancelNow.refund, fee: 0 } };
    if (name === 'expiry') await endsIn(b, 0.1);
    const jobs = [() => pay(b, id), () => other(b, said)], [p] = i ? await race(b.id, ...jobs) : (await race(b.id, ...jobs.reverse())).reverse();
    await w.worker`select booking.expire_due()`;   // as before the next request
    const x = await w.row(b.ref);
    const paidIt = p.status === 200; assert.equal(x.paidAmount, paidIt ? 15000 : 9000, name);
    const [{ total }] = await w.owner`select sum(units_sold)::int as total from shop.inventory_days where fleet_line_id = ${b.shop.line}`;
    assert.equal(total, x.status === 'confirmed' ? x.rentalDays : 0, `${name} ${p.text}`);
    assert.equal(await refund(b), x.status === 'cancelled' ? x.paidAmount : null, name);
    assert.notEqual(await states(b), 'awaiting_payment');
  }
});
T('two changes at once leave one; the last bike of an added day goes to one of two', async () => {
  for (let i = 0; i < 3; i++) {
    const b = await booked(), [p, q] = [await look(b, at(40, 5)), await look(b, at(50, 5))];
    const both = await race(b.id, () => post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(40, 5), expected: yesTo(p) }), () => post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(50, 5), expected: yesTo(q) }));
    assert.deepEqual([both.map((x) => x.status).sort().join(' '), await states(b)], ['202 409', 'awaiting_payment']);
    const c = await booked(), u = await w.newUser(), z = await look(c, at(30, 5)), [r, n] = await Promise.all([post(`/bookings/${c.ref}/change-dates`, c.who, { ...at(30, 5), expected: yesTo(z) }), w.book(c.shop, u, { from: day(34), to: day(35) })]);
    assert.deepEqual([r.status === 202, n.status === 201].sort(), [false, true], `${r.text} ${n.text}`); assert.equal(await w.sold(c.shop, day(34)), 1);
  }
});
T('many travellers change, pay, give up, cancel and book one shop\'s bikes at once: what is out is what is booked or waited for', async () => {
  const shop = await shopAt(250, 5), all = [];
  for (let i = 0; i < 5; i++) all.push(await booked({ shop, extra: { from: day(30 + i), to: day(33 + i) } }));
  const asked = await Promise.all(all.map((b, i) => change(b, at(28 + i * 2, 5))));
  const fresh = await Promise.all(Array.from({ length: 6 }, () => w.newUser()));
  const res = await Promise.all([...all.map((b, i) => { const id = asked[i].json.booking?.dateChange?.id; return i === 3 ? cancel(b) : i === 4 ? post(`/bookings/${b.ref}/change-dates/cancel`, b.who) : id ? pay(b, id) : change(b, at(45, 5)); }), ...fresh.map((u, i) => w.book(shop, u, { from: day(29 + i), to: day(33 + i) }))]);
  assert.ok(res.every((x) => x.status < 500), res.filter((x) => x.status >= 500).map((x) => x.text).join());
  const wrong = await w.owner`select d.day, d.units_sold, x.n from shop.inventory_days d, lateral (
      select (select coalesce(sum(b.bike_count), 0) from booking.bookings b where b.shop_id = ${shop.id} and b.status in ('confirmed', 'awaiting_payment') and d.day in (select booking.rental_dates(b.pick_at, b.rental_days)))
           + (select coalesce(sum(b.bike_count), 0) from booking.date_changes c join booking.bookings b on b.id = c.booking_id where b.shop_id = ${shop.id} and c.status = 'awaiting_payment' and d.day = any(c.held_days)) as n) x
    where d.fleet_line_id = ${shop.line} and (d.units_sold <> x.n or d.units_sold > d.units_total)`;
  assert.deepEqual([...wrong], []);
});
T('it cancels itself at the pick-up time with new dates given up before: one refund of what was paid in all', async () => {
  const b = await booked(), r = await change(b, at(30, 5)); await pay(b, r.json.booking.dateChange.id);
  await change(b, at(30, 7)); await cant(b); await redate(b, 0, 5); await cancelUnanswered(w.worker);
  assert.deepEqual([(await w.row(b.ref)).status, await refund(b), await states(b)], ['cancelled', 15000, 'paid cancelled']);
});
T('C-0583 · the English email of a cancellation says what is refunded, and what is not', async () => {
  for (const [late, said] of [[false, /Booking fee refund: ฿90 \(pretended, no real money\)/], [true, /Booking fee: ฿90, not refunded/]]) {
    const b = await booked({ who: await w.newUser('en', { language: 'en' }) }); if (late) await freeIn(b, -1);
    assert.equal((await cancel(b)).status, 200);
    const [m] = await mails(b, 'email.booking_cancelled'), text = render(m.eventType, m.payload, SITE).text;
    assert.match(text, said); assert.doesNotMatch(text, /[\u0e01-\u0e3a]{4,}.*(คืน|ค่าจอง)/);
  }
});
