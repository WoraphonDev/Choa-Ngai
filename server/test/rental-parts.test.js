/* Days past the free ones (KickRent spec 3.1; 0100, 0101, 0107, lib/rental-parts.js): a booking of its own that is the same rental.
   What it costs, what holds a bike and when, one return for all of it, one of everything that is counted, and what cannot be done to it. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { withCtx } from '../db.js';
import { clearOldRequests } from '../lib/tax-invoice.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { day, SKIP, world } from './hold-world.js';
import { rides } from './riding.js';
import { bookingDetail, mailOf } from '../routes/customer.js';

let w, R;
before(async () => { if (!SKIP) { w = await world(); R = rides(w); } });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const REASON = 'โทรยืนยันกับลูกค้าแล้ว', flip = (n, a, b) => (n % 2 ? [a, b] : [b, a]);
const team = (ref, what, body) => w.adm(`/bookings/${ref}/${what}`, { method: 'POST', body });
const states = async (b) => (await w.owner`select status from booking.bookings where rental_id = ${b.firstId ?? b.id} order by created_at`).map((x) => x.status).join(' ');
const priceOf = (shop, baht) => w.owner`update shop.fleet_lines set base_price_per_day = ${baht * 100} where id = ${shop.line}`;
const feeRow = async (id) => (await w.owner`select * from booking.booking_fees where booking_id = ${id}`)[0];
const owed = async (id) => (await w.owner`select amount from booking.fee_refunds where booking_id = ${id}`)[0]?.amount ?? 0;
const run = () => createReminders({ worker: w.worker, log: { error() {} } }).runOnce();

/* ---------- what it costs ---------- */
T('the table of the spec: 3 days then 4 more are 90 + 30, 1 day then 6 more are 30 + 80, 3 then 2 cost nothing more', async () => {
  for (const [days, more, freeDays, overDays, first, over] of [[3, 2, 2, 0, 9000, 0], [3, 4, 3, 1, 9000, 3000], [1, 6, 1, 5, 3000, 8000]]) {
    const b = await R.riding({ days }), p = await R.look(b, R.at(b, more)), f = p.free ?? p;
    assert.deepEqual([f.days, p.over?.days ?? 0, (await feeRow(b.id)).paidAmount, p.over?.bookingFee.amount ?? 0], [freeDays, overDays, first, over]);
    if (over) assert.deepEqual([p.over.totalAmount, p.over.bookingFee.saved, 'rate' in p.over, first + over], [overDays * 25000, 0, false, days === 3 ? 12000 : 11000]);
  }
});
T('half the rate once: 80 on 1,250 (75) for someone who rented here before too, never 40; the reason is kept apart, and only a part may have it', async () => {
  const b = await R.riding({ free: false }); await w.owner`update booking.bookings set status = 'returned', returned_at = now() where id = ${b.id}`;
  const again = await R.riding({ shop: b.shop, who: b.who, free: false }); assert.equal((await feeRow(again.id)).discountReason, 'repeat');
  const p = await R.held(again, 5), f = await feeRow(p.id); assert.deepEqual([f.baseAmount, f.feeAmount, f.discountReason, Number(f.appliedRate)], [125000, 8000, 'extension', 0.06]);
  await assert.rejects(w.owner`update booking.booking_fees set discount_reason = 'extension' where booking_id = ${again.id}`, { code: '42501' }); await assert.rejects(w.owner`update booking.booking_fees set discount_reason = 'repeat' where booking_id = ${p.id}`, { code: '42501' });
});
T('the shop’s price now for the bikes, the booked one for add-ons by the day, none for those paid once; no least number of days', async () => {
  const shop = await R.shopAt(); await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${shop.id}, 'phone', 'ที่จับมือถือ', 'Phone holder', 5000, 'day'), (${shop.id}, 'box', 'กล่องท้าย', 'Box', 10000, 'rental')`;
  const b = await R.riding({ shop, free: false, extra: { addons: ['phone', 'box'] } }); assert.deepEqual((({ totalAmount, bookingFee }) => [totalAmount, bookingFee.amount])((await R.look(b, R.at(b, 5))).over), [150000, 9000]);
  await priceOf(shop, 300); await w.owner`update shop.addons set price = 8000 where shop_id = ${shop.id}`; await w.owner`update shop.inventory_days set min_rental_days = 3 where fleet_line_id = ${shop.line}`;
  assert.deepEqual((({ totalAmount, bookingFee }) => [totalAmount, bookingFee.amount])((await R.look(b, R.at(b, 2))).over), [70000, 4000]);
  const one = await R.held(b, 1); assert.deepEqual([one.booking.totalAmount, one.booking.bookingFee.amount, one.booking.addons.map((a) => a.lineAmount)], [35000, 3000, [5000]]);
  const plain = await R.riding({ free: false }); await priceOf(plain.shop, 300); assert.deepEqual((({ totalAmount, bookingFee }) => [totalAmount, bookingFee.amount])((await R.look(plain, R.at(plain, 2))).over), [60000, 4000]);
  R.code(await R.post(`/bookings/${plain.ref}/parts`, plain.who, { ...R.at(plain, 2), expected: { days: 2, totalAmount: 50000, bookingFee: 3000 } }), 409, 'price_changed'); assert.equal(await states(plain), '');
});

/* ---------- one request, then the payment ---------- */
T('asked once: the shop says yes to the free 3, the 4th is held only from the press, for 15 minutes from then', async () => {
  const b = await R.riding(), r = await R.ask(b, R.at(b, 4)); assert.equal(r.status, 201, r.text);
  const wait = r.json.booking.extension.waiting; assert.deepEqual([wait.days, wait.overDays, r.json.booking.partOffer], [3, 1, null]);
  R.code(await R.press(b, R.at(b, 4)), 409, 'extension_waiting');
  const seen = (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking; assert.deepEqual([seen.extension.waiting.days, seen.extension.waiting.overDays], [3, 1]); assert.ok(!/bookingFee|"fee|payTotal/i.test(JSON.stringify(seen.extension)));
  assert.equal((await R.answer(b, wait.id)).status, 200); const now = await R.read(b); assert.deepEqual([await R.back(b), now.partOffer.days, now.extension.freeLeft, await R.out(b.shop, 5)], [R.is(b, 3), 1, 0, '11100']);
  assert.equal(await w.free(b.shop, { from: day(4), to: day(5) }), 1, 'someone else could still have it');
  const p = await R.held(b, 4), f = await feeRow(p.id); assert.equal(Math.round((f.expiresAt - Date.now()) / 6e4), 15); assert.deepEqual([await R.back(b), await R.out(b.shop, 5), (await R.read(b)).partWaiting.refNo], [R.is(b, 3), '11110', p.ref]);
  R.code(await w.book(b.shop, await w.newUser('late'), { from: day(4), to: day(5) }), 409, 'sold_out');
  assert.equal((await w.pay(p.ref, b.who)).status, 200); const d = await R.read(b); assert.deepEqual([await R.back(b), d.parts.map((x) => [x.refNo, x.status, x.rentalDays]), d.partOffer, d.rentalDays, d.totalAmount, d.bookingFee.amount], [R.is(b, 4), [[p.ref, 'confirmed', 1]], null, 3, 75000, 9000]);
  const x = await R.row(p); assert.deepEqual([x.pickAt.getTime(), x.continuesId, x.rentalId, x.bikeCount], [new Date(`${R.is(b, 3)}:00+07:00`).getTime(), b.id, b.id, 1]); assert.notEqual(p.ref, b.ref); await R.stock(b.shop);
  R.code(await R.post(`/bookings/${b.ref}/extension`, b.who, { ...R.at(b, 5), expected: { days: 1, totalAmount: 25000 } }), 409, 'extension_over_free'); R.code(await R.post(`/bookings/${p.ref}/extension`, b.who, { ...R.at(b, 5), expected: { days: 1, totalAmount: 25000 } }), 409, 'part_fixed'); assert.equal((await R.look(b)).freeLeft, 0);
});
T('no answer, a no, or saying it is all free: nothing past the free days is booked', async () => {
  const b = await R.riding(), id = (await R.ask(b, R.at(b, 4))).json.booking.extension.waiting.id; await R.answer(b, id, false); assert.deepEqual([(await R.read(b)).partOffer, await states(b), await R.back(b)], [null, '', R.is(b, 0)]);
  R.code(await R.press(b, R.at(b, 4)), 409, 'part_free_first'); R.code(await R.post(`/bookings/${b.ref}/extension`, b.who, { ...R.at(b, 4), expected: { days: 4, totalAmount: 100000 } }), 409, 'extension_over_free'); assert.equal((await R.read(b)).extension.freeLeft, 3);
  await assert.rejects(withCtx(w.sql, { userId: b.who.id }, (tx) => tx`select booking.ask_extension(${b.id}, ${`${day(5)} 10:00+07`}, 4, 100000)`), /extension_over_free/);
});
T('the free days used, no shop is asked; run out it is let go, the rest stays, and it can be pressed again', async () => {
  const b = await R.riding({ free: false }), p = await R.held(b, 1); assert.deepEqual([p.booking.status, p.booking.feePayment.status, (await w.owner`select count(*)::int as n from booking.extensions where booking_id = ${b.id}`)[0].n], ['awaiting_payment', 'awaiting', 0]);
  await w.endsIn(p.ref, 0); const d = await R.read(b); assert.deepEqual([await states(b), await R.back(b), d.partWaiting, await R.out(b.shop, 3)], ['payment_expired', R.is(b, 0), null, '000']);
  R.code(await w.pay(p.ref, b.who), 409, 'payment_expired'); const [m, ...more] = await R.mails(b, 'email.booking_extension'); assert.deepEqual([m.payload.result, m.payload.ref, more.length], ['part_expired', b.ref, 0]); assert.match(render(m.eventType, m.payload, SITE).text, /การเช่าส่วนที่เหลือเหมือนเดิม/);
  await R.paid(b, 1); assert.equal(await R.back(b), R.is(b, 1)); await R.stock(b.shop);
});
T('someone booked the day before the press: refused, nothing to pay, the return as it was', async () => {
  const b = await R.riding({ free: false }); await w.hold(b.shop, await w.newUser('next'), { from: day(1), to: day(2) });
  R.code(await R.press(b, R.at(b, 1)), 409, 'sold_out'); assert.deepEqual([await states(b), await R.back(b), (await R.look(b)).maxAll], ['', R.is(b, 0), 0]);
});
T('with 30 minutes left, past the limits of new bookings, and those limits as they were for others', async () => {
  const shops = await Promise.all([1, 2, 3].map(() => R.shopAt())), b = await R.riding({ free: false }); for (const [i, s] of shops.entries()) await w.hold(s, b.who, { from: day(50 + i), to: day(51 + i) });
  await R.startsIn(b, 1800); await w.owner`update shop.inventory_days set units_sold = 0 where fleet_line_id = ${b.shop.line}`; const { returnAt } = await R.row(b), th = new Date(returnAt.getTime() + 864e5 + 7 * 36e5).toISOString(), to = { to: th.slice(0, 10), drop: th.slice(11, 16) };
  await w.owner`update booking.bookings set return_at = date_trunc('minute', return_at) where id = ${b.id}`; const seen = await R.look(b, to), o = seen.over; assert.ok(o, JSON.stringify([to, seen]));
  const r = await w.call(w.limited, `/api/bookings/${b.ref}/parts`, { token: b.who.token, method: 'POST', body: { ...to, expected: { days: o.days, totalAmount: o.totalAmount, bookingFee: o.bookingFee.amount } } }); assert.equal(r.status, 201, r.text);
  assert.equal((await w.book(shops[0], b.who, { from: day(60), to: day(61) }, { on: w.limited })).json.error, 'too_many_open_bookings'); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest' where customer_id = ${b.who.id} and shop_id = ${shops[0].id}`;
  assert.equal((await w.book(shops[0], b.who, { from: day(60), to: day(61) }, { on: w.limited })).status, 201, 'a part is none of the three');
});
T('let run out five times in a day it stops for this rental alone: new bookings go on, and holds elsewhere never stop someone riding', async () => {
  const b = await R.riding({ free: false }); for (let i = 0; i < 5; i++) { const p = await R.held(b, 1); await w.endsIn(p.ref, -1); await R.read(b); }
  const r = await R.press(b, R.at(b, 1)); R.code(r, 409, 'too_many_expired_holds'); assert.ok(new Date(r.json.until) > new Date()); assert.equal((await w.book(await R.shopAt(), b.who)).status, 201);
  const c = await R.riding({ free: false }); for (let i = 0; i < 5; i++) { const h = await w.hold(await R.shopAt(), c.who, { from: day(60 + i), to: day(61 + i) }); await w.endsIn(h.refNo, -1); await R.read(c); }
  R.code(await w.book(await R.shopAt(), c.who), 409, 'too_many_expired_holds'); assert.equal((await R.press(c, R.at(c, 1))).status, 201);
});
T('sent again with the same key: one booking; pressed in two tabs: one', async () => {
  const b = await R.riding({ free: false }), key = crypto.randomUUID(), [x, y] = await Promise.all([R.press(b, R.at(b, 2), { key }), R.press(b, R.at(b, 2), { key })]); assert.deepEqual([x.status, y.status].sort(), [200, 201]); assert.equal(x.json.booking.refNo, y.json.booking.refNo);
  for (let i = 0; i < 5; i++) { const c = await R.riding({ free: false }), r = await R.race(c.id, () => R.press(c, R.at(c, 2)), () => R.press(c, R.at(c, 2))); assert.deepEqual(r.map((z) => z.status).sort(), [201, 409]); assert.equal(await states(c), 'awaiting_payment'); await R.stock(c.shop); }
});

/* ---------- the same rental ---------- */
T('its time comes with nobody pressing: riding, not late, not told to bring it back; no PIN, no hand-over, no pick-up to make', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 5); assert.equal((await R.row(p)).status, 'confirmed');
  assert.deepEqual((({ pickupsToday, soon, returnsDue }) => [pickupsToday, soon, returnsDue].map((l) => l.map((x) => x.refNo)))((await w.shopApi(b.shop, '/overview')).json), [[], [], []]);
  await R.startsIn(b, -60); assert.equal((await R.read(b)).status, 'picked_up'); assert.equal((await R.row(p)).status, 'picked_up', 'by the database, before this very answer');
  await run(); const types = (await w.mails(b.id)).map((m) => m.eventType).concat((await w.mails(p.id)).map((m) => m.eventType)); assert.ok(!types.some((t) => /reminder|overdue|booking_new|booking_confirmed/.test(t) && !['email.booking_confirmed', 'email.shop_booking_new'].includes(t)), types.join()); assert.equal((await w.mails(p.id)).length, 0);
  assert.equal((await w.adm('/bookings?status=return_overdue&limit=100')).json.bookings.some((x) => [b.ref, p.ref].includes(x.refNo)), false);
  const list = (await w.api('/me/bookings?tab=all&detail=1', { token: b.who.token })).json.bookings; assert.deepEqual(list.map((x) => [x.refNo, x.parts.map((y) => y.refNo)]), [[b.ref, [p.ref]]]);
  const shop = (await w.shopApi(b.shop, '/bookings?detail=1')).json; assert.deepEqual([shop.bookings.map((x) => x.refNo), shop.counts.all, shop.counts.riding], [[b.ref], 1, 1]); assert.equal(JSON.stringify(shop).match(/"pin"/), null);
  R.code(await R.step(p, 'pickup'), 409, 'part_fixed'); R.code(await R.step(p, 'no-show'), 409, 'part_fixed');
});
T('told once, as the same rental: the traveller with the fee, the shop with the old and the new return and no fee at all', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 1), [g, ...again] = await R.mails(b, 'email.booking_extension'), shop = await R.mails(b, 'email.shop_extended'); assert.equal(again.length, 0); assert.equal(shop.length, new Set(shop.map((m) => m.payload.to)).size); assert.ok(shop.length > 0);
  const mine = render(g.eventType, g.payload, SITE).text; assert.match(mine, /ไม่มี PIN ใหม่/); assert.match(mine, /ค่าจองที่จ่ายแล้ว: ฿30/); assert.ok(mine.includes(p.ref));
  const theirs = render('email.shop_extended', shop[0].payload, SITE).text; assert.match(theirs, /วันคืนเดิม[\s\S]*วันคืนใหม่/); assert.match(theirs, /เก็บที่ร้านเพิ่ม ฿250 รวมทั้งหมด ฿1,000/); assert.ok(!/ค่าจอง|฿30\b/.test(theirs)); assert.ok(!/partFee|bookingFee|3000\b/.test(JSON.stringify(shop[0].payload)), JSON.stringify(shop[0].payload));
  for (const lang of ['en']) for (const m of [g, shop[0]]) assert.ok(!/[ก-ฺเ-๙]/.test(render(m.eventType, { ...m.payload, lang, name: 'Lin', shop: { ...m.payload.shop, name: 'Shop' }, guest: { name: 'Lin' } }, SITE).text));
  const seen = (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking, own = (await w.shopApi(b.shop, `/bookings/${p.ref}`)).json.booking; assert.ok(!/bookingFee|feePayment|payTotal|discountReason|partFees/.test(JSON.stringify([seen, own]))); assert.equal((await R.read(b)).partFees, 3000, 'their traveller sees it in what they paid'); assert.equal(own.partOf.ref, b.ref);
  const ev = JSON.stringify(await w.owner`select before, after, amount_change from booking.booking_events where booking_id in (${b.id}, ${p.id})`); assert.ok(!/fee|3000\b/i.test(ev), ev);
  assert.equal((await w.owner`select count(*)::int as n from core.notifications where shop_id = ${b.shop.id} and event = 'booking_extension'`)[0].n, 1);
});
T('while it is being paid the shop has the bikes, the days and the first number, and the contacts of the rental stay', async () => {
  const b = await R.riding({ free: false }), p = await R.held(b, 1); const [h, ...more] = (await w.shopApi(b.shop, '/bookings')).json.holds; assert.deepEqual([h.continuesRef, h.status, more.length], [b.ref, 'awaiting_payment', 0]); assert.ok(!JSON.stringify(h).includes(p.ref)); assert.ok(!/amount|fee|phone|email/i.test(Object.keys(h).join()));
  assert.equal((await w.shopApi(b.shop, `/bookings/${p.ref}`)).json.booking.limited, true); assert.ok((await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking.guest.phone); assert.ok((await R.read(b)).shopPhone);
  assert.equal((await withCtx(w.sql, { userId: w.boss.id, shopId: b.shop.id }, (tx) => tx`select id from booking.bookings where id = ${p.id}`)).length, 0);
});
T('one review for all of it: asked for once, taken from either number, and not twice', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 1); await R.step(b, 'return'); await w.owner`update booking.bookings set returned_at = now() - interval '2 days' where returned_at is not null and (id = ${b.id} or rental_id = ${b.id})`; await run();
  assert.equal((await w.mails(b.id)).concat(await w.mails(p.id)).filter((m) => m.eventType === 'email.review_request').length, 1);
  assert.equal((await R.post(`/bookings/${p.ref}/review`, b.who, { score: 9 })).status, 201); R.code(await R.post(`/bookings/${b.ref}/review`, b.who, { score: 9 }), 409, 'already_reviewed'); assert.deepEqual((await w.owner`select booking_id from booking.reviews where shop_id = ${b.shop.id}`).map((x) => x.bookingId), [b.id]);
  await assert.rejects(w.owner`insert into booking.reviews (shop_id, booking_id, customer_id, score) values (${b.shop.id}, ${p.id}, ${b.who.id}, 9)`, /part_fixed/);
});

/* ---------- one return ---------- */
T('returned once by the shop or our team, before a part begins, during it, or at its end: all of it is over, and the days left are free once', async () => {
  for (const [when, how] of [['before', 'shop'], ['during', 'shop'], ['during', 'team'], ['end', 'team']]) {
    const b = await R.riding({ free: false, back: 1 }), p = await R.paid(b, 3); if (when === 'during') await R.startsIn(b, -3600); if (when === 'end') await R.startsIn(b, -4 * 86400);
    if (how === 'team' && when === 'during') { R.code(await team(p.ref, 'return', { reason: REASON }), 409, 'return_time_not_reached'); await R.step(b, 'return'); } else if (how === 'team') { const r = await team(p.ref, 'return', { reason: REASON }); assert.equal(r.status, 200, r.text); } else assert.equal((await R.step(when === 'during' ? p : b, 'return')).status, 200);
    const [x, y] = [await R.row(b), await R.row(p)]; assert.deepEqual([x.status, y.status, !!y.returnedAt], ['returned', 'returned', when !== 'before'], `${when} ${how}`); assert.equal(await R.out(b.shop), '0000000', `${when} ${how}`);
    assert.deepEqual([await owed(b.id), await owed(p.id), y.cancelledAt], [0, 0, null], 'not cancelled, so nothing is owed back'); R.code(await R.step(b, 'return'), 409, 'wrong_status'); assert.equal(await R.out(b.shop), '0000000');
    for (const { ref } of [b, p]) assert.equal((await w.adm(`/bookings/${ref}`)).json.returnedByTeam, how === 'team' && when === 'end', `${ref} ${when} ${how}: the back office says who recorded it on either number`);
  }
});
T('returned while a part waits for its payment: it is over too, and money that comes after confirms nothing', async () => {
  const b = await R.riding({ free: false }), one = await R.paid(b, 1), two = await R.held(b, 2); assert.equal((await R.row(two)).continuesId, one.id); assert.equal((await R.step(b, 'return')).status, 200);
  assert.deepEqual([await states(b), await R.out(b.shop)], ['returned payment_expired', '0000000']); R.code(await w.pay(two.ref, b.who), 409, 'payment_expired'); assert.equal((await feeRow(two.id)).paidAt, null); assert.equal((await R.row(two)).status, 'payment_expired');
  R.code(await R.press(b, R.at(b, 2)), 409, 'extension_not_riding');
});
T('a part after a part: one line, whose latest return is everybody’s, in one place', async () => {
  const b = await R.riding({ free: false }), one = await R.paid(b, 2), two = await R.paid(b, 3), three = await R.paid(b, 5); await R.stock(b.shop); assert.equal(await R.out(b.shop), '1111100');
  for (const id of [b.id, one.id, two.id, three.id]) { const [t] = await w.owner`select * from booking.rental_of(${id})`; assert.deepEqual([t.rootId, t.parts, t.lastId, t.waitingId, t.returnAt.getTime()], [b.id, [b.id, one.id, two.id, three.id], three.id, null, Date.parse(`${R.is(b, 5)}:00+07:00`)]); assert.equal(t.ownEnd.getTime(), Date.parse(`${R.is(b, 0)}:00+07:00`)); }
  const chain = await w.owner`select continues_id from booking.bookings where rental_id = ${b.id} order by pick_at`; assert.deepEqual(chain.map((x) => x.continuesId), [b.id, one.id, two.id]);
  await assert.rejects(w.owner`update booking.bookings set continues_id = ${three.id} where id = ${one.id}`, { code: '42501' }); await assert.rejects(w.owner`update booking.bookings set rental_id = ${b.id}, continues_id = ${b.id}, held_days = '{2030-01-01}' where id = ${b.id}`, (e) => ['42501', '23514'].includes(e.code));
  await R.step(b, 'return'); assert.deepEqual([await states(b), await R.out(b.shop)], ['returned returned returned', '0000000']);
});

/* ---------- at the same moment ---------- */
T('paid and returned at once, by the shop and by our team: paid before the return or not at all, never a part left open', async () => {
  const seen = new Set();
  for (let i = 0; i < 10; i++) { const b = await R.riding({ free: false }), p = await R.held(b, 2), late = i % 2; if (late) await R.startsIn(b, -5);
    const [a] = await R.race(b.id, ...flip(i >> 1, () => w.pay(p.ref, b.who), () => (late ? team(b.ref, 'return', { reason: REASON }) : R.step(b, 'return')))).then((x) => flip(i >> 1, ...x)); let x = await R.row(b);
    if (x.status !== 'returned') { assert.ok(late, 'our team may not record a return before the new time'); assert.equal((await R.step(b, 'return')).status, 200); x = await R.row(b); }
    const y = await R.row(p), f = await feeRow(p.id); seen.add(y.status); assert.deepEqual([x.status, y.status, !!f.paidAt], ['returned', a.status === 200 ? 'returned' : 'payment_expired', a.status === 200], a.text); assert.equal(await R.out(b.shop), '0000000'); }
  assert.equal(seen.size, 2, 'both orders happened');
});
T('pressed and the last bike booked by someone else at once, twenty times: one has it', async () => {
  for (let i = 0; i < 20; i++) { const b = await R.riding({ free: false }), next = await w.newUser('next'); await R.look(b, R.at(b, 2));
    const [a, o] = await Promise.all(i % 2 ? [R.press(b, R.at(b, 2)), w.book(b.shop, next, { from: day(1), to: day(3) })] : [new Promise((r) => setTimeout(r, 4)).then(() => R.press(b, R.at(b, 2))), w.book(b.shop, next, { from: day(1), to: day(3) })]);
    assert.deepEqual([a.status, o.status].sort(), [201, 409], `${a.text} ${o.text}`); assert.equal(await R.out(b.shop, 3), '110'); await R.stock(b.shop); }
});
T('pressed or paid as the return time comes, a part cancelled by our team as it begins or as the bikes come back: one outcome each', async () => {
  for (let i = 0; i < 6; i++) { const b = await R.riding({ free: false }), p = await R.held(b, 1); await R.startsIn(b, 0.1); await new Promise((r) => setTimeout(r, 40 * i)); const r = await w.pay(p.ref, b.who); assert.equal(r.status, 200, r.text); await new Promise((z) => setTimeout(z, 120)); await R.read(b); assert.deepEqual([(await R.row(p)).status, (await R.row(b)).status], ['picked_up', 'picked_up']); }
  const seen = new Set(); let why = '';
  for (let i = 0; i < 6; i++) { const b = await R.riding({ free: false }), p = await R.paid(b, 2), [c, r] = await R.race(b.id, ...flip(i, () => team(p.ref, 'cancel', { who: 'shop', reason: 'no_bike', detail: REASON, fee: 'waive', waiveReason: REASON }), () => R.step(b, 'return'))).then((x) => flip(i, ...x)); assert.equal(r.status, 200, r.text);
    const y = (await R.row(p)).status; assert.ok(['cancelled', 'returned'].includes(y), `${y} ${c.text}`); seen.add(y); why = c.text.slice(0, 200); assert.equal(await owed(p.id), y === 'cancelled' ? 3000 : 0); assert.equal(await R.out(b.shop), '0000000'); }
  assert.equal(seen.size, 2, `both orders happened ${why}`);
  for (let i = 0; i < 5; i++) { const b = await R.riding(), id = (await R.ask(b, R.at(b, 4))).json.booking.extension.waiting.id; await w.owner`update booking.extensions set from_at = n.at, return_at = n.at + interval '3 days', over_return_at = n.at + interval '4 days' from (select clock_timestamp() + interval '0.1 seconds' offset 0) n(at) where id = ${id}`; await w.owner`update booking.bookings set return_at = (select from_at from booking.extensions where id = ${id}) where id = ${b.id}`;
    const release = await R.holding(b.id), all = [R.answer(b, id), w.worker`select booking.expire_due()`]; await new Promise((r) => setTimeout(r, 60 + i * 20)); await release(); await Promise.all(all); await new Promise((r) => setTimeout(r, 80)); const d = await R.read(b); assert.equal(!!d.partOffer, d.extension.usedDays === 3); await R.stock(b.shop); }
});

/* ---------- what cannot be done to it ---------- */
T('cancelled, moved, given a trip, more add-ons or free days, not picked up, no bike to give: refused by the routes and by the database', async () => {
  const shop = await R.shopAt(), trip = await w.newTrip(shop), b = await R.riding({ shop, free: false }), p = await R.paid(b, 3), was = await R.row(p);
  R.code(await R.post(`/bookings/${p.ref}/cancel`, b.who, { expected: { refund: 0, fee: 0 } }), 409, 'part_fixed'); assert.deepEqual([(await R.row(p)).status, await owed(p.id)], ['confirmed', 0]);
  R.code(await w.api(`/bookings/${p.ref}/change-dates?${new URLSearchParams({ from: day(9), to: day(10), pick: '10:00', drop: '10:00' })}`, { token: b.who.token }), 409, 'part_fixed'); R.code(await R.post(`/bookings/${p.ref}/addons`, b.who, { addons: ['x'] }), 409, 'part_fixed'); R.code(await R.post(`/bookings/${p.ref}/parts`, b.who, { ...R.at(b, 5), expected: { days: 1, totalAmount: 1, bookingFee: 1 } }), 409, 'part_fixed');
  const trek = (bikeRef, d) => w.bookTrip(trip, b.who, { day: d, bikeRef });   // a trip goes with the rental's first booking, on a day of the part too
  R.code(await trek(p.ref, day(2)), 409, 'part_fixed'); R.code(await trek(b.ref, day(5)), 422, 'trip_outside_rental'); assert.equal((await trek(b.ref, day(2))).status, 201);
  R.code(await R.step(p, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' }), 409, 'part_fixed'); R.code(await team(p.ref, 'no-show', { who: 'shop', reason: REASON }), 409, 'part_fixed');
  const no = (q) => assert.rejects(w.owner.begin((tx) => q(tx)), /part_fixed/);
  for (const q of [(tx) => tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest' where id = ${p.id}`, (tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${p.id}`, (tx) => tx`update booking.bookings set return_at = return_at + interval '1 day' where id = ${p.id}`,
    (tx) => tx`update booking.bookings set status = 'returned', returned_at = now() where id = ${p.id}`, (tx) => tx`update booking.bookings set status = 'picked_up' where id = ${p.id}`, (tx) => tx`update booking.bookings set cannot_supply_at = now(), cannot_supply_reason = 'รถเสียก่อนวันรับ' where id = ${p.id}`, (tx) => tx`update booking.bookings set total_amount = 1 where id = ${p.id}`,
    (tx) => tx`insert into booking.date_changes (booking_id, pick_at, return_at, rental_days, held_days, prices, total_amount, free_cancel_until, fee_base, due_amount, expires_at) values (${p.id}, now(), now() + interval '1 day', 1, '{2030-01-01}', '{}', 1, now(), 1, 1, now())`,
    (tx) => tx`insert into booking.extensions (shop_id, booking_id, from_at, return_at, days, held_days, lines, rent_amount, addons_amount, total_amount) values (${shop.id}, ${p.id}, now(), now() + interval '1 day', 1, '{2030-01-01}', '[]', 0, 0, 0)`,
    (tx) => tx`insert into tour.bookings (trip_id, departure_id, shop_id, customer_id, bike_booking_id, ref_no, pin_hash, day, start_at, adults, children, units, total_amount, first_name, last_name, email, phone) values (${trip.id}, ${trip.departureId}, ${shop.id}, ${b.who.id}, ${p.id}, '1.1', 'x', current_date, now(), 1, 0, 1, 1, 'ก', 'ข', 'a@b.co', '0800000000')`]) await no(q);
  const now = await R.row(p); assert.deepEqual([now.status, now.returnAt, now.totalAmount], [was.status, was.returnAt, was.totalAmount]);
});
T('nobody can call a booking a part of a rental it is not: not another’s, not one not riding, not by a flag in the request', async () => {
  const b = await R.riding({ free: false }), conf = await w.hold(await R.shopAt(), b.who), x = await w.newUser('else');
  R.code(await R.post(`/bookings/${b.ref}/parts`, x, { ...R.at(b, 1), expected: { days: 1, totalAmount: 25000, bookingFee: 3000 } }), 404, 'unknown_booking');
  const r = await w.book(await R.shopAt(), b.who, { rentalId: b.id, rental_id: b.id, continues: b.ref }); assert.equal(r.status, 201); const [n] = await w.owner`select rental_id from booking.bookings where ref_no = ${r.json.booking.refNo}`; assert.equal(n.rentalId, null); assert.equal((await w.row(r.json.booking.refNo)).feeAmount, 3000);
  const make = (ctx, root, more = {}) => withCtx(w.sql, ctx, (tx) => tx`insert into booking.bookings ${tx({ rentalId: root, shopId: b.shop.id, customerId: ctx.userId, refNo: '1111.111.111', pinHash: 'x', pickAt: new Date(), returnAt: new Date(Date.parse(`${R.is(b, 1)}:00+07:00`)), rentalDays: 1, bikeCount: 1, rentAmount: 1, totalAmount: 1, payAtShopAmount: 1, status: 'awaiting_payment', unconfirmed: true, ...more })}`);
  await assert.rejects(make({ userId: x.id }, b.id), { code: '42501' }); await assert.rejects(make({ userId: b.who.id }, conf.id), { code: '42501' }); await assert.rejects(make({ userId: b.who.id }, b.id, { status: 'confirmed', unconfirmed: false }), { code: '42501' }); await assert.rejects(make({ userId: b.who.id }, b.id, { bikeCount: 2 }), { code: '42501' }); await assert.rejects(make({ userId: w.boss.id, shopId: b.shop.id }, b.id), (e) => e.code === '42501');
  const p = await R.held(b, 1); await assert.rejects(make({ userId: b.who.id }, p.id), { code: '42501' }); await assert.rejects(make({ userId: b.who.id }, b.id), /part_waiting/);
  const open = await w.owner`select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'booking' and has_function_privilege('public', p.oid, 'execute') and p.proname in ('rental_of', 'rental_held', 'free_left', 'new_part', 'guard_part', 'not_a_part', 'part_moved', 'drop_next', 'shop_holds', 'fee_reason', 'ask_extension', 'part_offer', 'part_expired', 'part_open', 'confirm_paid', 'expire_one', 'extension_plan')`; assert.deepEqual([...open], []);
});
T('our team cancels one that has not begun: its fee is owed, the rental goes on to when it would have started; not once begun, nor from the middle', async () => {
  const b = await R.riding({ free: false }), one = await R.paid(b, 1), two = await R.paid(b, 2), by = { who: 'shop', reason: 'no_bike', detail: REASON, fee: 'waive', waiveReason: REASON };
  R.code(await team(one.ref, 'cancel', by), 409, 'part_has_next'); assert.equal(await R.back(b), R.is(b, 2)); const wait = await R.held(b, 3); const r = await team(two.ref, 'cancel', by); assert.equal(r.status, 200, r.text);
  assert.deepEqual([await states(b), await R.back(b), (await R.row(b)).status, await owed(two.id), await owed(b.id)], ['confirmed cancelled payment_expired', R.is(b, 1), 'picked_up', 3000, 0]); assert.equal((await feeRow(wait.id)).paidAt, null); await R.stock(b.shop); assert.equal(await R.out(b.shop, 4), '1000');
  const m = (await R.mails(b, 'email.booking_extension')).at(-1); assert.equal(m.payload.result, 'part_cancelled'); assert.match(render(m.eventType, m.payload, SITE).text, /ค่าจองที่คืนให้คุณ: ฿30 \(จำลอง ไม่มีเงินจริง\)/); const s = (await R.mails(b, 'email.shop_extended')).at(-1); assert.ok(!/ค่าจอง|฿30\b|partRefund/.test(render(s.eventType, s.payload, SITE).text + JSON.stringify(s.payload)));
  await R.startsIn(b, -3600); R.code(await team(one.ref, 'cancel', by), 409, 'not_cancellable'); assert.deepEqual([(await R.row(one)).status, await owed(one.id)], ['picked_up', 0]);
  const c = await R.riding({ free: false }), q = await R.paid(c, 1); assert.equal((await team(q.ref, 'cancel', { who: 'guest', reason: 'flight', detail: REASON, fee: 'terms' })).status, 200); assert.equal(await owed(q.id), 0, 'asked for by the traveller: not refunded, as for any late cancellation'); assert.equal((await R.read(c)).partFees, 3000);
});
T('switched off: nothing new past the free days, but what the shop agreed to already can be paid, and a paid part stays', async () => {
  const b = await R.riding(), c = await R.riding({ free: false }), d = await R.riding({ free: false }), p = await R.paid(d, 1); await R.answer(b, (await R.ask(b, R.at(b, 4))).json.booking.extension.waiting.id); const was = JSON.stringify([await R.row(p), await R.row(d)]); await w.set('booking.extend_open', false);
  try { R.code(await R.press(c, R.at(c, 1)), 409, 'extension_off'); R.code(await R.press(b, R.at(b, 5)), 409, 'extension_off'); assert.equal((await R.press(b, R.at(b, 4))).status, 201); assert.equal(JSON.stringify([await R.row(p), await R.row(d)]), was); } finally { await w.set('booking.extend_open', true); }
});

/* ---------- where a new booking would be refused (0110) ---------- */
/** the part put straight in the table, as code that asks nothing first would */
const straight = (b, n) => withCtx(w.sql, { userId: b.who.id }, (tx) => tx`insert into booking.bookings ${tx({ rentalId: b.id, shopId: b.shop.id, customerId: b.who.id, refNo: '1111.111.111', pinHash: 'x', pickAt: new Date(), returnAt: new Date(Date.parse(`${R.is(b, n)}:00+07:00`)), rentalDays: n, bikeCount: 1, rentAmount: 1, totalAmount: 1, payAtShopAmount: 1, status: 'awaiting_payment', unconfirmed: true })}`);
const shopIs = (shop, status, closesOn = null) => w.owner`update shop.shops set status = ${status}, closes_on = ${closesOn} where id = ${shop.id}`;
const block = (who) => w.owner`insert into core.customer_blocks (user_id, reason) values (${who.id}, 'ทดสอบเช่าต่อ')`;

T('a suspended shop, or a traveller our team blocked: no day past the free ones, by the page or by the database, and it is said before anything is pressed; the free days stay the shop’s to give', async () => {
  for (const [code, status, stop] of [['part_shop_off', 409, (b) => shopIs(b.shop, 'suspended')], ['customer_blocked', 403, (b) => block(b.who)]]) {
    const b = await R.riding({ free: false }), f = await R.riding(), waits = await R.riding({ free: false }), held = await R.held(waits, 2);
    const terms = await R.look(b, R.at(b, 5)); assert.ok(terms.over);
    for (const x of [b, f, waits]) await stop(x);
    assert.deepEqual([(await R.look(b)).partStop, (await R.read(b)).extendStop], [code, { part: code, last: null }]);
    const now = await R.look(b, R.at(b, 5)); assert.deepEqual([now.stopped, now.over], [{ code }, undefined]);
    R.code(await R.post(`/bookings/${b.ref}/parts`, b.who, { ...R.at(b, 5), expected: { days: terms.over.days, totalAmount: terms.over.totalAmount, bookingFee: terms.over.bookingFee.amount } }), status, code);
    await assert.rejects(straight(b, 5), new RegExp(code)); await R.stock(b.shop);
    /* the free 3 can be asked for and agreed to, a day past them in the same request cannot */
    assert.equal((await R.look(f, R.at(f, 3))).stopped, null); R.code(await R.ask(f, R.at(f, 4)), status, code);
    const asked = await R.ask(f, R.at(f, 3)); assert.equal(asked.status, 201, asked.text); const said = await R.answer(f, asked.json.booking.extension.waiting.id); assert.equal(said.status, 200, said.text); assert.equal(await R.back(f), R.is(f, 3));
    /* pressed before it changed: paid as any booking */
    const paid = await w.pay(held.ref, waits.who); assert.equal(paid.status, 200, paid.text); assert.equal(await R.back(waits), R.is(waits, 2));
  }
});
T('a shop closing for good: free days and days past them end by the day it closes, or the day the bikes come back already; the day is said', async () => {
  const b = await R.riding({ free: false }), f = await R.riding(), last = day(4), waits = await R.riding({ free: false }), held = await R.held(waits, 6);
  for (const x of [b, f, waits]) await shopIs(x.shop, 'closing', last);
  const far = await R.look(b, R.at(b, 4)); assert.deepEqual([(await R.read(b)).extendStop, far.lastDay, far.partStop, far.stopped], [{ part: null, last }, last, null, { code: 'shop_closes', last }]);
  const no = await R.press(b, R.at(b, 4)); assert.deepEqual([no.status, no.json.error, no.json.last], [409, 'shop_closes', last], no.text); await assert.rejects(straight(b, 4), /shop_closes/);
  const ok = await R.paid(b, 3); assert.equal(ok.booking.rentalDays, 3); assert.equal(await R.back(b), R.is(b, 3));
  /* the free days: 3 from tomorrow is the 4th day from now */
  await shopIs(f.shop, 'closing', day(3)); const free = await R.ask(f, R.at(f, 3)); assert.deepEqual([free.status, free.json.error, free.json.last], [409, 'shop_closes', day(3)], free.text);
  await assert.rejects(withCtx(w.sql, { userId: f.who.id }, (tx) => tx`select booking.ask_extension(${f.id}, ${`${day(4)} 10:00:00+07`}, 3, 75000)`), /shop_closes/);
  assert.equal((await R.ask(f, R.at(f, 2))).status, 201);
  /* closing before the bikes are due back: that day stays, and nothing later */
  const c = await R.riding({ free: false, back: 3 }); await shopIs(c.shop, 'closing', day(1)); assert.equal((await R.look(c, R.at(c, 1))).stopped.last, day(3)); assert.equal((await R.look(c, R.at(c, 0, '15:00'))).stopped, null);
  assert.equal((await w.pay(held.ref, waits.who)).status, 200); assert.equal(await R.back(waits), R.is(waits, 6));
  const open = await w.owner`select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'booking' and has_function_privilege('public', p.oid, 'execute') and p.proname in ('extend_stop', 'extension_limits', 'new_part', 'part_on_paper', 'money_on', 'find_booking_added')`; assert.deepEqual([...open], []);
});

/* ---------- counted once, and the money ---------- */
T('one rental everywhere it is counted; its money is all there', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 5); await R.startsIn(b, -3600);
  const stats = async () => { const page = (await w.adm(`/shops/${b.shop.id}/page`)).json.kpi, me = (await w.adm(`/bookings/${b.ref}`)).json.customer, o = (await w.shopApi(b.shop, '/overview')).json, badge = (await w.adm(`/shops/${b.shop.id}/badge`)).json.numbers, slug = (await w.owner`select booking.shop_recent_bookings(${b.shop.id}) as n`)[0].n;
    return [page.bookings, me.bookings, o.bookings30d, badge.confirmed, slug]; };
  assert.deepEqual(await stats(), [1, 1, 1, 1, 1]); const o = (await w.shopApi(b.shop, '/overview')).json; assert.equal(Number(o.revenue30d), 200000);
  await R.step(b, 'return'); assert.deepEqual(await stats(), [1, 1, 1, 1, 1]); const n = (await w.adm(`/shops/${b.shop.id}/badge`)).json.numbers; assert.deepEqual([n.rentals, n.returnsDue, n.returnsOk], [1, 1, 1], 'A-0521, A-0522');
  const r = (await w.shopApi(b.shop, `/commission-report?month=${day(0).slice(0, 7)}`)).json.rows[0]; assert.deepEqual([r.bookings, r.commission], [1, 9000 + 15000]); void p;
});
T('commission and plus of a part are its own, as of a new booking; none when the bikes came back before it began', async () => {
  const last = new Date(Date.now() + 7 * 36e5); last.setUTCDate(0); const month = last.toISOString().slice(0, 7);
  for (const [began, commission, plus] of [[true, 24000, 6000], [false, 9000, 2250]]) {
    const b = await R.riding({ free: false }), p = await R.paid(b, 5); await w.owner`insert into booking.plus_terms (shop_id, booking_id, rate, base_amount) select shop_id, id, 0.03, total_amount from booking.bookings where id = ${b.id} or rental_id = ${b.id} on conflict (booking_id) do update set rate = 0.03`; if (began) await R.startsIn(b, -3600); const first = await R.row(b); await R.step(b, 'return');
    assert.equal(!!(await R.row(p)).returnedAt, began); assert.deepEqual([(await R.row(b)).totalAmount, (await R.row(b)).commissionAmount], [first.totalAmount, first.commissionAmount]);
    await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set returned_at = date_trunc('month', now()) - interval '3 days' where returned_at is not null and (id = ${b.id} or rental_id = ${b.id})`; });
    const d = await w.adm('/charge-drafts', { method: 'POST', body: { shopId: b.shop.id, month } }); assert.equal(d.status, 201, d.text); const [bill] = await w.owner`select commission, plus_fee from pay.shop_charge_drafts where id = ${d.json.id}`; assert.deepEqual([bill.commission, bill.plusFee], [commission, plus]);
    const seen = (await R.read(b)).parts[0]; assert.equal(seen.unused, !began);
  }
});
T('in plus, a part is charged on what it costs itself, kept when it was booked; one that never began shows none', async () => {
  for (const began of [true, false]) {
    const shop = await R.shopAt(); await w.owner`update shop.shops set is_recommended = true, in_plus = true where id = ${shop.id}`;
    const b = await R.riding({ shop, free: false }), p = await R.paid(b, 5), base = async (x) => (await w.owner`select base_amount from booking.plus_terms where booking_id = ${x.id}`)[0].baseAmount; assert.deepEqual([await base(b), await base(p)], [75000, 125000]);
    if (began) await R.startsIn(b, -3600); await R.step(b, 'return');
    const one = (await w.shopApi(shop, `/bookings/${b.ref}`)).json.booking, own = (await w.shopApi(shop, `/bookings/${p.ref}`)).json.booking, due = began ? 3750 : undefined;
    assert.deepEqual([one.plus.amount, one.parts[0].plus?.amount, own.plus?.amount], [2250, due, due]);
    assert.equal((await w.shopApi(shop, `/commission-report?month=${day(0).slice(0, 7)}`)).json.rows[0].plus, 2250 + (due ?? 0));
  }
});
T('the shop reads the traveller’s contacts until 7 days after the bikes really came back, by either number, also when the added days never began', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 5), said = await R.post('/me/threads', b.who, { shop: b.shop.slug, booking: b.ref, body: 'โทร 081-234-5678' }); assert.equal(said.status, 201, said.text);
  const seen = async () => { const all = await Promise.all([b.ref, p.ref].map((ref) => w.shopApi(b.shop, `/bookings/${ref}`))), chat = (await w.shopApi(b.shop, '/threads?messages=1')).json.threads.find((t) => t.id === said.json.threadId);
    for (const x of all) assert.doesNotMatch(x.text, /rentalId|continuesId/); return [...all.map((x) => !x.json.booking.guest.contactHidden && !!x.json.booking.guest.phone), chat.open, /081-234-5678/.test(JSON.stringify(chat))]; };
  const ago = (days) => w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set returned_at = now() - make_interval(days => ${days}) where id = ${b.id}`; });
  assert.deepEqual(await seen(), [true, true, true, true]); assert.equal((await R.step(b, 'return')).status, 200);
  const x = await R.row(p); assert.deepEqual([x.status, x.returnedAt, x.returnAt > new Date()], ['returned', null, true]);
  await ago(6); assert.deepEqual(await seen(), [true, true, true, true]); await ago(8); assert.deepEqual(await seen(), [false, false, false, false]);
});
T('days the shop asked the team to cancel are no booking the shop cancelled: not for the badge, nor in the back office', async () => {
  const b = await R.riding({ free: false }), p = await R.paid(b, 5);
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set status = 'cancelled', cancelled_by = 'shop', cancelled_at = now() where id = ${p.id}`; });
  const list = (await w.adm(`/shops?q=${b.shop.slug}&status=all`)).json.shops.find((s) => s.id === b.shop.id);
  assert.deepEqual([(await w.adm(`/shops/${b.shop.id}/badge`)).json.numbers.cancels, list.shopCancels30d, (await w.adm(`/shops/${b.shop.id}/page`)).json.kpi.shopCancels], [0, 0, 0]);
});
T('the back office’s report has the fee of a part once: the two bookings’ fees together are the total', async () => {
  const sum = async () => { const r = (await w.adm('/reports?range=3')).json; return [r.totals, r.fees ?? r.totals.fees].reduce((o, x) => Object.assign(o, x), {}); }, was = await sum(); const b = await R.riding({ free: false }); await R.paid(b, 5); const now = await sum();
  assert.equal(now.collected - was.collected, 90 + 80); assert.equal(now.bookings - was.bookings, 1); assert.equal(now.value - was.value, 750 + 1250);
});
const vatShop = async () => {
  const shop = await R.shopAt(); await w.owner`insert into shop.business_profiles (shop_id, entity_type, legal_name, tax_id, branch_code, house_no, subdistrict, district, province, postcode) values (${shop.id}, 'company', 'บริษัท ร้านต่อ จำกัด', '0105556012341', '00000', '12', 'สุเทพ', 'เมืองเชียงใหม่', 'เชียงใหม่', '50200')`;
  await w.owner`insert into shop.vat_registrations (shop_id, registered_on, status, doc_key, doc_name, doc_mime, doc_size, doc_sha256, submitted_at, verified_by, verified_at) values (${shop.id}, ${day(-300)}, 'approved', ${`private/shops/${shop.id}/${crypto.randomUUID()}.pdf`}, 'vat.pdf', 'application/pdf', 1, repeat('a', 64), now(), ${w.boss.id}, now())`;
  return shop;
};
const askTax = async (b, x) => { const buyer = { type: 'person', name: 'สมชาย ใจดี', taxId: '', email: 'tax@example.com', address: { houseNo: '99', province: 'กรุงเทพมหานคร', district: 'ปทุมวัน', subdistrict: 'ปทุมวัน', postcode: '10330' } }, r = await w.api(`/bookings/${x.ref}/tax-invoice`, { token: b.who.token, method: 'PUT', body: buyer }); assert.equal(r.status, 200, r.text); return r.json; };
const papers = async (shop) => (await w.shopApi(shop, '/tax-invoices')).json.items;
const issue = async (shop, id, data = {}) => { const t = (await w.shopApi(shop, `/tax-invoices/${id}`)).json, form = new FormData(); form.append('data', JSON.stringify({ docNo: `P-${id.slice(-8)}`, issuedOn: day(0), rowVersion: t.rowVersion, ...data }));
  const r = await w.app.request(`/api/partner/tax-invoices/${id}/issue`, { method: 'POST', body: form, headers: { authorization: `Bearer ${w.boss.token}`, 'x-shop-id': shop.id } }); return { status: r.status, json: await r.json() }; };
T('a tax invoice of a part: asked for from when it is booked, the shop’s to issue once the part begins, dated from then; the first booking’s paper keeps to its own days', async () => {
  const shop = await vatShop();
  const buyer = { type: 'person', name: 'สมชาย ใจดี', taxId: '', email: 'tax@example.com', address: { houseNo: '99', province: 'กรุงเทพมหานคร', district: 'ปทุมวัน', subdistrict: 'ปทุมวัน', postcode: '10330' } }, b = await R.riding({ shop, free: false }), p = await R.paid(b, 2);
  const ask = async (x) => { const r = await w.api(`/bookings/${x.ref}/tax-invoice`, { token: b.who.token, method: 'PUT', body: buyer }); assert.equal(r.status, 200, r.text); return r.json; };
  const [one, two] = [await ask(b), await ask(p)]; assert.deepEqual([one.doc.total, one.doc.period.days, one.request.state, two.doc.total, two.doc.period.days, two.request.state, two.doc.deposit], [75000, 3, 'todo', 50000, 2, 'later', 0]); assert.equal(new Date(one.doc.period.to).getTime(), Date.parse(`${R.is(b, 0)}:00+07:00`));
  const list = (await w.shopApi(shop, '/tax-invoices')).json.items; assert.deepEqual(list.map((x) => [x.refNo, Number(x.total)]).sort(), [[b.ref, 75000], [p.ref, 50000]].sort());
  /* paid for, not begun: not on the shop's list of things to do, and refused */
  const mine = async () => (await papers(shop)).find((x) => x.refNo === p.ref), todo = async () => (await w.shopApi(shop, '/overview')).json.taxTodo, { id } = await mine();
  assert.deepEqual([(await mine()).state, await todo()], ['later', 1]); const early = await issue(shop, id); assert.deepEqual([early.status, early.json.error, early.json.state], [409, 'tax_invoice_not_open', 'later']);
  await assert.rejects(withCtx(w.sql, { userId: w.boss.id, shopId: shop.id }, (tx) => tx`update booking.tax_invoices set status = 'issued' where id = ${id}`), /tax_invoice_not_open/);
  const mail = (await w.mails(p.id)).find((m) => m.eventType === 'email.shop_tax_invoice'); assert.match(render(mail.eventType, mail.payload, SITE).text, /เมื่อวันที่ต่อเริ่มแล้ว/);
  /* begun a day ago: the money was received then */
  await R.startsIn(b, -86400); await w.owner`select booking.expire_due()`; const x = (await w.shopApi(shop, `/tax-invoices/${id}`)).json; assert.deepEqual([x.state, x.booking.paidOn, x.minOn, await todo()], ['todo', day(-1), day(-1), 2]);
  assert.equal((await issue(shop, id, { issuedOn: day(-2) })).json.error, 'before_payment'); const done = await issue(shop, id); assert.equal(done.status, 200, JSON.stringify(done.json)); assert.deepEqual([done.json.state, done.json.doc.total, done.json.doc.paid.on], ['done', 50000, day(-1)]);
});
T('the bikes back before a part begins: nothing to issue, off the shop’s list and refused; the buyer’s details go 90 days after the return, as for the rest', async () => {
  const shop = await vatShop(), b = await R.riding({ shop, free: false }), p = await R.paid(b, 5); await askTax(b, p); await R.step(b, 'return');
  const [t] = await papers(shop); assert.deepEqual([t.refNo, t.state, t.unused, (await w.shopApi(shop, '/overview')).json.taxTodo], [p.ref, 'gone', true, 0]);
  const no = await issue(shop, t.id); assert.deepEqual([no.status, no.json.error, no.json.state], [409, 'tax_invoice_not_open', 'gone']);
  assert.equal((await w.shopApi(shop, `/tax-invoices/${t.id}`)).json.buyer.email, null); const own = await w.read(p.ref, b.who); assert.equal(own.taxInvoice.status, 'requested');
  assert.equal((await w.api(`/bookings/${p.ref}/tax-invoice`, { token: b.who.token })).json.request.state, 'gone');
  const back = (days) => w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set returned_at = now() - make_interval(days => ${days}) where id = ${b.id}`; }), kept = async () => (await w.owner`select buyer_name from booking.tax_invoices where id = ${t.id}`)[0].buyerName;
  await back(89); await w.worker.begin((tx) => clearOldRequests(tx)); assert.ok(await kept()); await back(91); await w.worker.begin((tx) => clearOldRequests(tx)); assert.equal(await kept(), null);
});
T('found by its number and PIN, a rental has every day, the rent and the fees of the days past the free ones, as its own page has', async () => {
  const pin = '4321', set = (b) => w.owner`update booking.bookings set pin_hash = encode(sha256(${pin}::bytea), 'hex') where id = ${b.id}`, find = async (b) => { const r = await w.api('/bookings/find', { method: 'POST', body: { ref: b.ref, pin } }); assert.equal(r.status, 200, r.text); return r.json.booking; };
  const b = await R.riding(), ask = await R.ask(b, R.at(b, 3)); await R.answer(b, ask.json.booking.extension.waiting.id); await set(b); assert.equal((await find(b)).added, undefined);
  await R.held(b, 5); assert.equal((await find(b)).added, undefined, 'not paid for: not theirs yet');
  const own0 = await R.read(b); assert.equal((await w.pay(own0.partWaiting.refNo, b.who)).status, 200);
  const x = await find(b), own = await R.read(b); assert.deepEqual([x.added, x.extended, x.rentalDays], [{ days: 2, amount: 50000, fees: 3000 }, { days: 3, amount: 75000 }, 3]); assert.deepEqual([own.added, own.partFees], [{ days: 2, amount: 50000 }, 3000]);
  assert.equal(x.returnAt.slice(0, 16), R.is(b, 5));
  /* back before they began: no rent for them, and the fee paid is still paid */
  await R.step(b, 'return'); const y = await find(b), after = await R.read(b); assert.deepEqual(y.added, { days: 0, amount: 0, fees: 3000 }); assert.deepEqual([after.added, after.partFees], [{ days: 0, amount: 0 }, 3000]);
  const shop = await withCtx(w.sql, { userId: w.boss.id, shopId: b.shop.id }, (tx) => tx`select booking.find_booking_added(${b.ref}, encode(sha256(${pin}::bytea), 'hex')) as a`); assert.equal(shop[0].a.fees, null, 'a shop is never told the fee');
});
T('a booking with none of this: back early its days are free again too (0114), and its row says nothing of parts', async () => {
  const b = await R.riding({ back: 3 }); assert.equal(await R.out(b.shop), '1100000'); await R.step(b, 'return'); assert.equal(await R.out(b.shop), '0000000'); const x = await R.row(b); assert.deepEqual([x.continuesId, x.rentalId, x.heldDays, (await R.read(b)).parts.length], [null, null, null, 0]);
});
T('every place says the same money: the booking’s page, the emails after pick-up and the shop’s side; "total" is only said with the fees in it', async () => {
  const b = await R.riding({ days: 1 }), id = (await R.ask(b, R.at(b, 1))).json.booking.extension.waiting.id; assert.equal((await R.answer(b, id)).status, 200);
  const p = await R.paid(b, 6), x = await R.read(b), rent = x.totalAmount + x.extension.amount + x.added.amount, all = rent + x.bookingFee.amount + x.partFees;
  assert.deepEqual([rent, x.bookingFee.amount, x.partFees, all], [175000, 3000, 8000, 186000]);
  const s = (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking; assert.equal(s.totalAmount + s.extension.amount + s.added.amount, rent);
  const part = await R.read(p); assert.deepEqual([part.totalAmount, part.bookingFee.amount, part.payTotal], [x.added.amount, x.partFees, 133000]);
  const detail = await bookingDetail(w.owner, w.owner`b.id = ${b.id}`), handover = { bikes: [], docsChecked: [], depositAmount: 200000, depositReturned: 200000, depositType: 'cash', fuelCharge: 0, lateCharge: 0, damageCharge: 0 };
  for (const lang of ['th', 'en']) for (const kind of ['reminder_return', 'return_summary', 'returned_by_team']) {
    const m = render(`email.booking_${kind}`, { ...mailOf({ ...detail, customerLanguage: lang }, {}), handover }, SITE);
    assert.match(m.text, lang === 'th' ? /^รวมค่าเช่า ฿1,750/m : /^Rental total ฿1,750/m, kind); assert.match(m.html, lang === 'th' ? />รวมค่าเช่า</ : />Rental total</);
    assert.doesNotMatch(m.text, lang === 'th' ? /^รวม ฿/m : /^Total ฿/m, `${kind}: "total" is ฿1,860 on the page`);
  }
  const [made] = await R.mails(b, 'email.booking_confirmed'); assert.match(render('email.booking_confirmed', made.payload, SITE).text, /^รวม ฿280/m);
});
