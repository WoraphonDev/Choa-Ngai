/* New dates that make the booking fee less, paid by card (KickRent spec 3.3, 3.15; 0143): the difference goes back to the card, written down with the
   new dates or not at all, and never twice. As in refunds.test.js, what counts is what went out of the pretend Beam. 250 baht a day: 3 days are a fee of 90,
   4 are 120, 5 are 150, 2 are 60. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PART_REFUND_TIME, REFUND_TIME } from '../../src/data/refund-time.js';
import { render } from '../messages.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); });
after(async () => { await R?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await fn(); });
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const PROMPTPAY = { method: 'QR_PROMPT_PAY' };

const at = (days, from = 30) => ({ from: day(from), to: day(from + days), pick: '10:00', drop: '10:00' });
const booked = (days, how = {}, over = {}) => R.paid(how, { extra: at(days), ...over });
const look = async (b, to) => (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, b.who)).json;
const terms = ({ totalAmount, due, freeEnds, refund, keep }) => ({ totalAmount, due, freeEnds, refund, keep });
const send = (b, to, expected, on) => R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...to, ...(expected && { expected }) }, on);
/** as the page does it: looked at, then pressed */
const change = async (b, to) => send(b, to, terms(await look(b, to)));
const changed = async (b, to) => { const r = await change(b, to); assert.equal(r.status, 200, r.text); return r.json.booking; };
/** more days, and the difference paid at Beam → its charge */
const longer = async (b, to, how = {}) => { const r = await change(b, to); assert.equal(r.status, 202, r.text); const d = { ...b, change: r.json.booking.dateChange.id }, id = mock.pay(await R.opened(d), how); await R.WAYS.message(d); assert.equal(await R.state(d), 'paid'); return id; };
const row = (b) => w.row(b.ref);
const days = async (b) => (await R.one(w.owner`select rental_days as n from booking.bookings where id = ${b.id}`)).n;
const parts = (b) => w.owner`select * from booking.fee_part_refunds where booking_id = ${b.id} order by created_at, id`;
const price = (b, baht) => w.owner`update shop.fleet_lines set base_price_per_day = ${baht * 100} where id = ${b.shop.line}`;
const mine = (b) => R.get(`/bookings/${b.ref}`, b.who).then((r) => r.json.booking);
/** every refund of these payments ends, one after another, until nothing moves */
const all = async (b, ...more) => { for (let i = 0; i < 5; i++) { await R.run(b); for (const id of [b.chargeId, ...more]) await R.end({ chargeId: id }); mock.take(); } await R.run(b); await R.runner.runOnce(); };
const sums = (b) => R.sends(b).then((s) => s.filter((x) => !['failed', 'cancelled'].includes(x.status)).map((x) => x.amount).sort((x, y) => x - y));
const move = async (b, baht) => { const other = await R.shopAt(1, baht); assert.equal((await R.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200); const m = await R.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] }); assert.equal(m.status, 201, m.text); return { ...b, shop: other, ref: m.json.booking.refNo, id: m.json.booking.id }; };

/* ---------- how much, and from which payment ---------- */
T('C-0638: 120 by card, a day less: the page says 90 and 30 back, the dates change, 30 goes to the same card, still confirmed', async () => {
  const b = await booked(4), p = await look(b, at(3)); assert.deepEqual([p.available, p.feePaid, p.refund, p.keep, p.due, p.bookingFee.amount, p.payTotal, p.again], [true, 12000, 3000, 0, 0, 9000, 84000, undefined]);
  const z = await changed(b, at(3)); assert.deepEqual([z.status, z.rentalDays, z.bookingFee.amount, z.payTotal, z.cancelNow.refund], ['confirmed', 3, 9000, 84000, 9000]);
  assert.deepEqual(z.feePartRefunds.map(({ at: _, ...x }) => x), [{ amount: 3000, sent: 0, going: 3000, held: 0 }]); assert.equal(z.feeMoney, undefined, 'it is not money that was not used');
  const f = await row(b); assert.deepEqual([f.feeAmount, f.paidAmount], [9000, 9000]);
  await all(b); assert.equal(await R.out(b.chargeId), 3000); assert.deepEqual(R.asked(b).map((r) => r.body.amount), [3000]); assert.deepEqual((await mine(b)).feePartRefunds.map((x) => [x.amount, x.sent, x.going, x.held]), [[3000, 3000, 0, 0]]);
  assert.deepEqual((await R.told(b)).map((m) => m.payload.amount), [3000]); await R.whole();
});
T('C-0639: the same by PromptPay: the dates cannot be changed, nothing is written down', async () => {
  const b = await booked(4, PROMPTPAY), p = await look(b, at(3)); assert.deepEqual([p.available, p.refund, p.keep, p.feeLower, p.again.bookingFee.amount], [false, 0, 0, true, 9000]);
  const r = await change(b, at(3)); assert.deepEqual([r.status, r.json.error], [409, 'fee_lower'], r.text); assert.deepEqual([(await parts(b)).length, await R.states(b), await days(b)], [0, [], 4]);
});
T('C-0640: 90 by PromptPay and 60 by card, 90 to give back: not enough by card, so none of it', async () => {
  const b = await booked(3, PROMPTPAY); await longer(b, at(5)); const p = await look(b, at(2)); assert.deepEqual([p.available, p.refund, p.feePaid], [false, 0, 15000]);
  const r = await change(b, at(2)); assert.deepEqual([r.status, r.json.error], [409, 'fee_lower']); assert.deepEqual([await R.states(b), await days(b)], [[], 5]);
});
T('C-0722: 30 went back for new dates, then it is cancelled: the 90 that is left, 120 in all and no more', async () => {
  const b = await booked(4); await changed(b, at(3)); await all(b); await R.cancel(b); await all(b);
  assert.deepEqual([await R.out(b.chargeId), await sums(b), await R.where(b)], [12000, [3000, 9000], ['done 3000', 'done 9000']]); assert.deepEqual((await R.told(b)).map((m) => m.payload.amount), [3000, 9000]); await R.whole();
  const z = await mine(b); assert.deepEqual([z.feeRefund.amount, z.feeRefund.sent, z.feePartRefunds[0].sent], [9000, 9000, 3000]);
});
T('C-1246 and C-1247: as many days at a lower price: by card 50 goes back with nothing to choose; by PromptPay the two ways, as before', async () => {
  for (const [how, refund, keep] of [[{}, 5000, 0], [PROMPTPAY, 0, 5000]]) {
    const b = await booked(3, how, { shop: await R.shopAt(1, 400) }); assert.equal((await row(b)).paidAmount, 14000); await price(b, 250);
    const p = await look(b, at(3, 40)); assert.deepEqual([p.available, p.refund, p.keep, p.feePaid], [true, refund, keep, 14000]); const z = await changed(b, at(3, 40));
    assert.equal(z.cancelNow.refund, 14000 - refund); await all(b); assert.equal(await R.out(b.chargeId), refund); assert.equal((await parts(b)).length, refund ? 1 : 0);
  }
});
T('C-1338, C-1339, C-1340: the newest card payment first, the one before when that is not enough, PromptPay never', async () => {
  for (const [first, second, n, want] of [[{}, {}, 3, [0, 6000]], [{}, {}, 2, [3000, 6000]], [{}, PROMPTPAY, 3, [6000, 0]]]) {
    const b = await booked(3, first), late = await longer(b, at(5), second), p = await look(b, at(n)); assert.equal(p.refund, want[0] + want[1]); await changed(b, at(n)); await all(b, late);
    assert.deepEqual([await R.out(b.chargeId), await R.out(late)], want); assert.deepEqual((await R.told(b)).map((m) => m.payload.amount), [want[0] + want[1]], 'one email for the one time, however many payments');
    await R.cancel(b); await all(b, late); assert.equal(await R.out(b.chargeId, late), 15000); await R.whole();
  }
});
T('three times for one booking, then the rules for when it cannot go back by itself; a move to another shop does not start them again', async () => {
  const b = await booked(5); await changed(b, at(4)); await changed(b, at(3)); const z = await move(b, 250); await changed(z, at(2));
  await longer(z, at(4)); const p = await look(z, at(3)); assert.deepEqual([p.available, p.refund, p.keep], [false, 0, 0]); const r = await change(z, at(3)); assert.deepEqual([r.status, r.json.error], [409, 'fee_lower']);
  await price(z, 220); const same = await look(z, at(4, 40)); assert.deepEqual([same.refund, same.keep > 0], [0, true]);
});
T('a payment they took back through their bank, or one a person has yet to look at, is not there to be given back', async () => {
  const b = await booked(4); await w.worker`select pay.note_dispute(${(await R.charges(b))[0].id}, 'mark')`; const p = await look(b, at(3)); assert.deepEqual([p.available, p.refund], [false, 0]); assert.equal((await change(b, at(3))).json.error, 'fee_lower');
  /* the older one is sound, and enough */
  const c = await booked(3), late = await longer(c, at(5)); const [x] = await w.owner`select id from pay.fee_charges where charge_id = ${late}`; await w.worker`select pay.note_dispute(${x.id}, 'mark')`; await changed(c, at(3)); await all(c, late); assert.deepEqual([await R.out(c.chargeId), await R.out(late)], [6000, 0]);
  await R.cancel(c); await all(c, late); assert.deepEqual([await R.out(c.chargeId), await R.out(late)], [9000, 0], 'the disputed one waits for a person'); assert.deepEqual((await R.where(c)).filter((s) => s.startsWith('stuck')), ['stuck disputed 6000']);
  /* what we have on the way and what came in no longer add up: nothing goes by itself */
  const d = await booked(4); await R.past((tx) => tx`update booking.booking_fees set paid_amount = 13000 where booking_id = ${d.id}`); assert.equal((await look(d, at(3))).refund, 0); await R.past((tx) => tx`update booking.booking_fees set paid_amount = 12000 where booking_id = ${d.id}`);
});
T('a payment that the provider does not have in its books is not there to be given back: the older one instead, or none, until it is found', async () => {
  const gone = async (id) => { const [c] = await w.owner`select id from pay.fee_charges where charge_id = ${id}`, [r] = await w.owner`insert into pay.book_diffs (provider, mode, kind, about, type, ours, fee_charge_id, last_run_id) select 'beam', 'mock', 'not_there', ${id}, 'PAYMENT', amount, id, (select id from pay.book_runs order by created_at desc limit 1) from pay.fee_charges where id = ${c.id} returning id`; return r.id; };
  if (!(await w.owner`select 1 from pay.book_runs limit 1`).length) await w.owner`insert into pay.book_runs (provider, mode, day) values ('beam', 'mock', '2020-01-01')`;
  const b = await booked(4), diff = await gone(b.chargeId), p = await look(b, at(3)); assert.deepEqual([p.available, p.refund], [false, 0]); assert.equal((await change(b, at(3))).json.error, 'fee_lower'); assert.deepEqual([(await row(b)).paidAmount, await R.states(b)], [12000, []], 'the fee is not made less for money that would wait for good');
  await w.owner`update pay.book_diffs set resolved_at = clock_timestamp() where id = ${diff}`; assert.equal((await look(b, at(3))).refund, 3000);
  const c = await booked(3), late = await longer(c, at(5)), other = await gone(late); await changed(c, at(3)); await all(c, late); assert.deepEqual([await R.out(c.chargeId), await R.out(late)], [6000, 0]); await w.owner`update pay.book_diffs set resolved_at = clock_timestamp() where id = ${other}`;
});
T('moved to another shop first: back only when the dates make it less, and then what is really too much', async () => {
  /* 4 days at 250 paid 120, moved to 150 a day: worked out at 70, nothing back. New dates as dear: still nothing. Fewer: all of what is too much */
  const b = await move(await booked(4), 150); assert.deepEqual([(await row(b)).paidAmount, (await look(b, at(4, 40))).refund], [12000, 0]); await changed(b, at(4, 40)); assert.equal((await parts(b)).length, 0);
  const p = await look(b, at(3)); assert.deepEqual([p.refund, p.bookingFee.amount], [7000, 5000]); await changed(b, at(3)); await all(b); assert.equal(await R.out(b.chargeId), 7000);
  const less = await look(b, at(2)); assert.equal(less.refund, 1000, 'the next is held against the new amount'); await R.cancel(b); await all(b); assert.equal(await R.out(b.chargeId), 12000);
});
T('30 back, then more days and 60 more paid, then cancelled: all that was really kept goes back', async () => {
  const b = await booked(4); await changed(b, at(3)); await all(b); const late = await longer(b, at(5)); assert.equal((await row(b)).paidAmount, 15000);
  await R.cancel(b); await all(b, late); assert.deepEqual([await R.out(b.chargeId), await R.out(late)], [12000, 6000]); await R.whole();
});

/* ---------- written down whole, or not at all ---------- */
T('a page left open from before says nothing of what goes back: 409 with the amount, and nothing is changed; nor with another amount', async () => {
  const b = await booked(4), p = await look(b, at(3)), { refund, ...old } = terms(p);
  for (const said of [old, undefined, { ...old, refund: 2900 }, { ...old, refund: 12000 }, { ...old, keep: 3000 }]) { const r = await send(b, at(3), said); assert.deepEqual([r.status, r.json.error, r.json.refund], [409, 'change_terms', 3000], r.text); }
  assert.deepEqual([await days(b), (await parts(b)).length, await R.states(b)], [4, 0, []]); assert.equal(refund, 3000);
});
T('pressed twice, and by two at once with different keys: once', async () => {
  const b = await booked(4), said = terms(await look(b, at(3))), key = randomUUID(), go = (k) => w.call(R.app, `/api/bookings/${b.ref}/change-dates`, { token: b.who.token, method: 'POST', key: k, body: { ...at(3), expected: said } });
  const rs = await Promise.all([go(key), go(key), go(randomUUID()), go(randomUUID())]); assert.equal(rs.filter((r) => r.status === 200).length >= 1, true, rs.map((r) => r.text).join()); assert.ok(rs.every((r) => [200, 409, 422].includes(r.status)), rs.map((r) => r.status).join());
  assert.deepEqual([(await parts(b)).length, (await R.sends(b)).length, (await row(b)).paidAmount], [1, 1, 9000]); await all(b); assert.equal(await R.out(b.chargeId), 3000);
});
T('A-0668: a day less and cancelled at the same moment, twenty times: 120 in all, whichever came first', async () => {
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const b = await booked(4), said = terms(await look(b, at(3))), c = (await mine(b)).cancelNow, cancel = () => R.post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund: c.refund, fee: c.fee } });
    const jobs = [() => send(b, at(3), said), cancel], rs = await Promise.all((i % 2 ? jobs.reverse() : jobs).map((j) => j())); assert.ok(rs.every((r) => [200, 409, 422].includes(r.status)), rs.map((r) => r.text).join());
    seen.add((await parts(b)).length); await all(b); let out = await R.out(b.chargeId), state = await R.state(b); assert.ok(out <= 12000); assert.equal(out, state === 'cancelled' ? 12000 : 3000);
    if (state !== 'cancelled') { await R.cancel(b); await all(b); out = await R.out(b.chargeId); assert.equal(out, 12000); }
  }
  assert.ok(seen.size >= 1);
});
T('the database alone: not without the dates’ owner, not another amount, not to a shop; what is written down must have its refunds', async () => {
  const b = await booked(4), as = (who, fn, shop = '') => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${who.id}, true), set_config('app.shop_id', ${shop}, true)`; return fn(tx); });
  const ask = (n) => (tx) => tx`select booking.refund_part(${b.id}, 75000, ${n}, ${`${day(30)} 10:00+07`}::timestamptz, ${`${day(33)} 10:00+07`}::timestamptz)`;
  await assert.rejects(as(await R.person(), ask(3000)), /forbidden/); await assert.rejects(as(b.who, ask(3000), b.shop.id), /forbidden/); for (const n of [2900, 12000, 0, -1]) await assert.rejects(as(b.who, ask(n)), /fee_lower/);
  await assert.rejects(as(b.who, (tx) => tx`insert into booking.fee_part_refunds (booking_id, paid_amount, fee_amount, amount, pick_was, return_was, pick_at, return_at) values (${b.id}, 12000, 9000, 3000, now(), now() + interval '1 day', now(), now() + interval '1 day')`), /permission denied/);
  await assert.rejects(w.owner`insert into booking.fee_part_refunds (booking_id, paid_amount, fee_amount, amount, pick_was, return_was, pick_at, return_at) values (${b.id}, 12000, 9000, 3000, now(), now() + interval '1 day', now(), now() + interval '1 day')`, /refund_not_planned/);
  assert.deepEqual([(await parts(b)).length, (await row(b)).paidAmount], [0, 12000]);
});
T('S-0665: the shop sees the new days and the rent, and nothing of the fee or of what goes back: its pages, its history, its email and bell', async () => {
  const shop = await R.shopAt(1); await w.owner`update shop.shops set commission_rate = 0.1 where id = ${shop.id}`;   // else what the platform takes of the rent is 90 too
  const b = await booked(4, {}, { shop }); await changed(b, at(3)); await all(b); const r = await w.shopApi(b.shop, `/bookings/${b.ref}`), text = r.text; assert.deepEqual([r.json.booking.rentalDays, r.json.booking.totalAmount], [3, 75000]);
  assert.doesNotMatch(text, /feePart|feeRefund|refund|bookingFee|feePayment|"(9000|3000|12000)"|:(9000|3000|12000)\b/i, text);
  const events = await w.owner`select before, after, amount_change from booking.booking_events where booking_id = ${b.id}`; assert.doesNotMatch(JSON.stringify([...events]), /\b(9000|3000|12000)\b|fee|refund/i);
  const m = (await w.mails(b.id)).filter((x) => x.eventType === 'email.shop_booking_dates_changed'); assert.ok(m.length); for (const x of m) { assert.doesNotMatch(JSON.stringify(x.payload), /feeBack|bookingFee|refund/i); assert.doesNotMatch(render(x.eventType, x.payload, SITE).text, /ค่าจอง|฿(30|90|120)\b/); }
  const bells = await w.owner`select title, body from core.notifications where shop_id = ${b.shop.id}`; assert.doesNotMatch(JSON.stringify([...bells]), /ค่าจอง|฿(30|90|120)\b/);
  const seen = await w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${b.shop.id}, true)`; return [(await tx`select 1 from booking.fee_part_refunds`).length, (await tx`select pay.part_state(${b.id}) as s, booking.part_refund(${b.id}, 50000) as n`)[0]]; }); assert.deepEqual([seen[0], seen[1].s, Number(seen[1].n)], [0, null, 0]);
});
T('the traveller’s email and bell say the new fee and what is on its way; sent, the words as ever with this time’s amount', async () => {
  const b = await booked(4); await changed(b, at(3)); const m = (await w.mails(b.id)).find((x) => x.eventType === 'email.booking_dates_changed');
  const th = render(m.eventType, m.payload, SITE).text, en = render(m.eventType, { ...m.payload, lang: 'en' }, SITE).text;
  assert.match(th, /ค่าจอง: วันใหม่ ฿90 เรากำลังคืนส่วนต่าง ฿30 เข้าบัตรที่คุณจ่าย/); assert.match(th, /฿1,120 → ฿840 \(ลด ฿280\)/); assert.match(en, /฿90 for the new dates\. We are refunding the ฿30 difference to the card you paid with/);
  assert.ok((await R.bells(b)).some((x) => /ค่าจองใหม่ ฿90 กำลังคืน ฿30 เข้าบัตร$/.test(x))); await all(b);
  const [s] = await R.told(b); assert.match(render(s.eventType, s.payload, SITE).text, /ส่งเงินคืน ฿30 เข้าช่องทางเดิมแล้ว ธนาคารกำลังดำเนินการ/); assert.equal((await R.bells(b)).filter((x) => x.includes('฿30 · ธนาคารกำลังดำเนินการ')).length, 1);
  /* when they have it: what holds for a part, and nothing of PromptPay or of the day they paid; all of it, the words for all of it */
  const says = (x, time, not) => { for (const lang of ['th', 'en']) { const text = render(x.eventType, { ...x.payload, lang }, SITE).text; assert.ok(text.includes(time[lang]), text); assert.ok(!text.includes(not[lang]), text); if (time === PART_REFUND_TIME) assert.doesNotMatch(text, /พร้อมเพย์: |PromptPay: |20:00/); } };
  says(m, PART_REFUND_TIME, REFUND_TIME); says(s, PART_REFUND_TIME, REFUND_TIME); await R.cancel(b); await all(b); says((await R.told(b))[1], REFUND_TIME, PART_REFUND_TIME);
});

/* ---------- going out ---------- */
T('30 is still on its way when it is cancelled: the 90 waits its turn, as Beam takes one at a time, and both go out once', async () => {
  const b = await booked(4); await changed(b, at(3)); await R.run(b); assert.deepEqual(await R.states(b), ['sent']); await R.cancel(b); for (let i = 0; i < 3; i++) await R.run(b);
  assert.deepEqual([(await R.states(b)).sort(), R.asked(b).length], [['planned', 'sent'], 1], 'not asked for in vain'); assert.deepEqual((await mine(b)).feeRefund, { amount: 9000, sent: 0, going: 9000, held: 0 }); await all(b); assert.equal(await R.out(b.chargeId), 12000); assert.equal(R.asked(b).length, 2);
});
T('30 done at Beam and not heard of yet when the 90 goes: it is written down, and does not stop the 90', async () => {
  const b = await booked(4); mock.trouble('after', { on: 'refunds' }); await changed(b, at(3)); await R.run(b); await R.end(b); mock.take(); await R.hoursLater(b, 13); const [s] = await R.sends(b); await w.worker`select pay.begin_refund(${s.id})`; assert.deepEqual(await R.states(b), ['unknown']);
  await R.cancel(b); await R.runner.runOnce(); await w.owner`update pay.fee_refund_sends set lease_until = null where booking_id = ${b.id} and status = 'planned'`; await R.runner.runOnce(); await all(b); assert.equal(await R.out(b.chargeId), 12000); assert.deepEqual(await R.states(b), ['succeeded', 'succeeded']); assert.equal(mock.refundsOf(b.chargeId).length, 2);
});
T('no answer for thirteen hours: never sent again by itself, 30 or nothing out; the 90 of a cancellation goes meanwhile, and in all never more than came in', async () => {
  for (const [kind, out] of [['before', 0], ['after', 3000]]) {
    const b = await booked(4); await changed(b, at(3)); mock.trouble(kind, { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 13); for (let i = 0; i < 4; i++) await R.run(b); assert.deepEqual([await R.states(b), R.asked(b).length, await R.out(b.chargeId)], [['unknown'], 1, out], kind);
    await R.end(b); mock.take(); await R.cancel(b); await all(b); assert.equal(await R.out(b.chargeId), 9000 + out); assert.equal(mock.refundsOf(b.chargeId).filter((r) => r.amount === 3000).length, out / 3000);
  }
});
T('a person says that the 30 never went out: the 90 that did is no reason to doubt it; one of its own number is', async () => {
  const b = await booked(4); await changed(b, at(3)); mock.trouble('before', { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 13); await R.run(b); await R.cancel(b); await all(b); assert.equal(await R.out(b.chargeId), 9000);
  const s = (await R.sends(b)).find((x) => x.status === 'unknown');
  const known = mock.refundsOf(b.chargeId).map((r) => ({ id: r.refundId, status: r.status, amount: r.amount }));
  const { connect } = await import('../db.js'), admin = connect(process.env.DATABASE_ADMIN_URL, { max: 1 }), decide = async (refunds) => { const [k] = await w.owner`insert into pay.money_checks (send_id, reason) values (${s.id}, 'ตรวจกับผู้ให้บริการ') returning id`; await w.owner`update pay.money_checks set status = 'done', checked_at = clock_timestamp(), result = ${w.owner.json({ disputes: [], refunds, unread: 0, seen: true })} where id = ${k.id}`;
    return admin.begin(async (tx) => { await tx`select set_config('app.user_id', (select id::text from core.users where email = 'admin@example.com'), true)`; return tx`select pay.not_refunded(${s.id}, ${k.id}, 'ตรวจกับผู้ให้บริการแล้ว')`; }); };
  await assert.rejects(decide([...known, { id: 're_somebody_elses', status: 'SUCCEEDED', amount: 3000 }]), /refund_exists/); await decide(known); await admin.end(); assert.deepEqual((await sums(b)), [3000, 9000]); const n = (await R.sends(b)).find((x) => x.retryOf === s.id); assert.deepEqual([n.amount, n.status, n.partRefundId === s.partRefundId, n.partRefundId != null], [3000, 'needs_approval', true, true]);
});
T('the number of one 30 is not taken for another 30 of the same payment', async () => {
  const b = await booked(5); await changed(b, at(4)); await all(b); await changed(b, at(3)); await R.run(b, R.runnerWith({ pay: { ...R.pay, provider: R.pay.provider, mode: R.pay.mode, refund: async () => { throw new TypeError('no answer'); } } })); await R.hoursLater(b, 13); await R.run(b); const [one, two] = await R.sends(b); assert.deepEqual([one.status, two.status, one.amount, two.amount], ['succeeded', 'unknown', 3000, 3000]);
  const found = await w.owner.begin(async (tx) => { const [k] = await tx`insert into pay.money_checks (send_id, number, reason) values (${two.id}, ${one.providerRefundId}, 'ตรวจกับผู้ให้บริการ') returning id`; return (await tx`select pay.refund_found(${k.id}) as x`)[0].x; }); assert.equal(found, 'used'); assert.equal((await R.sends(b))[1].status, 'unknown');
});
T('it fails for certain three times: the new dates stay, the team has it, and the traveller is told that it is being checked', async () => {
  const b = await booked(4, { refundEnds: 'fails' }); await changed(b, at(3)); for (let i = 0; i < 6; i++) await R.run(b);
  assert.deepEqual([await days(b), (await row(b)).paidAmount, await R.where(b)], [3, 9000, ['stuck failed_three 3000']]); assert.deepEqual((await mine(b)).feePartRefunds.map((x) => [x.going, x.held]), [[0, 3000]]); assert.ok((await R.sends(b)).every((s) => s.partRefundId)); await R.cancel(b); for (let i = 0; i < 6; i++) await R.run(b); assert.deepEqual(await R.where(b), ['stuck failed_three 3000', 'stuck failed_three 9000']); await R.whole();
});
T('sixty-one days: the team gives it back, as all of it; the cap of the day holds for a part as for a whole', async () => {
  const b = await booked(4); await R.paidDaysAgo(b, 61); assert.equal((await look(b, at(3))).refund, 3000); await changed(b, at(3)); await R.run(b); assert.deepEqual([await R.where(b), R.asked(b).length], [['stuck over_days 3000'], 0]);
  const c = await booked(4), was = await R.set('money.refund_day_cap', 0); try { await changed(c, at(3)); await R.run(c); assert.deepEqual([await R.states(c), R.asked(c).length], [['needs_approval'], 0]); } finally { await w.set('money.refund_day_cap', was); }
});
const dying = (n) => { let left = n; const cut = (args) => { if (Array.isArray(args[0]) && args[0].raw && --left < 0) throw new Error('died'); }, wrap = (tx) => new Proxy(tx, { apply: (f, self, args) => { cut(args); return Reflect.apply(f, self, args); }, get: (f, k) => (k === 'savepoint' ? (fn) => f.savepoint((sp) => fn(wrap(sp))) : f[k]) });
  return { db: new Proxy(w.worker, { apply: (f, self, args) => { cut(args); return Reflect.apply(f, self, args); }, get: (f, k) => (k === 'begin' ? (fn) => f.begin((tx) => fn(wrap(tx))) : typeof f[k] === 'function' ? f[k].bind(f) : f[k]) }), dead: () => left < 0 }; };
T('gone at any step of sending a part, back in an hour or after thirteen, and then cancelled: the part at most once, and never more than came in', async () => {
  const { createRefunds } = await import('../pay/refunds.js'); let deaths = 0;
  for (const hours of [1, 13]) for (let n = 0; ; n++) {
    await R.clear(); const b = await booked(4); await changed(b, at(3)); await R.turn(b); const d = dying(n), x = createRefunds({ worker: d.db, pay: R.pay }), [s] = await R.sends(b); try { await x.send(s); } catch (e) { assert.equal(e.message, 'died'); } if (!d.dead()) break; deaths++;
    await R.end(b); mock.take(); await R.hoursLater(b, hours); for (let i = 0; i < 3; i++) await R.run(b); await R.end(b); await R.run(b); const out = await R.out(b.chargeId), said = (await R.states(b)).at(-1); assert.ok(out === 3000 || (out === 0 && said === 'unknown'), `${hours} h, step ${n}: ${out} ${said}`); assert.equal(mock.refundsOf(b.chargeId).length, out / 3000);
    await R.cancel(b); await all(b); assert.equal(await R.out(b.chargeId), 9000 + out, `${hours} h, step ${n}`); await R.whole();
  }
  assert.ok(deaths >= 10, String(deaths));
});
T('many copies at the same parts: each asked for once', async () => {
  const list = []; for (let i = 0; i < 6; i++) list.push(await booked(4)); for (const b of list) await changed(b, at(3)); for (const b of list) await R.turn(b); await Promise.all(Array.from({ length: 4 }, () => R.runnerWith().runOnce())); for (const b of list) { assert.equal(R.asked(b).length, 1); assert.equal(await R.out(b.chargeId), 3000); }
});
T('the pretend Beam: a part of a card payment alone, never more than is left of it, and one at a time', async () => {
  const b = await booked(4), q = await booked(4, PROMPTPAY), ask = (id, amount) => R.pay.refund({ chargeId: id, amount, refundId: randomUUID(), key: randomUUID(), asked: Date.now() }), no = (code) => (e) => e.code === code || assert.fail(`${e.code} ${e.message}`);
  await assert.rejects(ask(q.chargeId, 3000)); await ask(b.chargeId, 3000); await assert.rejects(ask(b.chargeId, 3000), no('REFUND_PENDING')); await R.end(b); await assert.rejects(ask(b.chargeId, 9100), no('API_VALIDATION_ERROR')); await ask(b.chargeId, 9000); await R.end(b); await assert.rejects(ask(b.chargeId, 100)); assert.equal(await R.out(b.chargeId), 12000);
});
T('A-0719: paid last month, 30 back this month: last month keeps its 120, and the books agree', async () => {
  const report = async () => { const r = await w.adm('/reports?range=3'); assert.equal(r.status, 200, r.text); return r.json.months.map((m) => [m.fees.collected, m.fees.refunds]); }, was = await report(), b = await booked(4);
  await R.past((tx) => tx`update booking.booking_fees set paid_at = paid_at - interval '1 month' where booking_id = ${b.id}`); const grew = async () => (await report()).map(([c, r], i) => [Math.round(c - was[i][0]), Math.round(r - was[i][1])]); const before = await grew(); assert.equal(before.reduce((n, [c]) => n + c, 0), 120);
  await changed(b, at(3)); await all(b); const now = await grew(); assert.deepEqual(now.map(([c]) => c), before.map(([c]) => c)); assert.deepEqual(now.at(-1)[1], 30);
  const [books] = await w.owner`select (select sum(amount) from pay.fee_charges where target_id = ${b.id}) as paid, (select sum(amount) from pay.fee_refund_sends where booking_id = ${b.id} and status = 'succeeded') as back`; assert.deepEqual([Number(books.paid), Number(books.back)], [12000, 3000]);
  const s = (await w.adm(`/bookings/${b.ref}`)).json; assert.deepEqual(s.feePartRefunds.map((x) => [x.paidAmount, x.feeAmount, x.amount, x.parts]), [[12000, 9000, 3000, [{ state: 'done', reason: null, amount: 3000 }]]]);
});
