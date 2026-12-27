/* The ledger of the booking fees that go through a payment provider (KickRent round 2, spec 3.13 and 3.15; 0120_fee_ledger.sql).
   Nothing in the site writes to it yet, so these tests write as the roles that will: the worker, a team member, a traveller, a
   shop. What they ask of is the database: each rule holds whoever writes. The numbers and ids are made up. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { withCtx } from '../db.js';
import { day, SKIP, world } from './hold-world.js';
import { rides } from './riding.js';

let w, R, shop, was = {};
before(async () => { if (SKIP) return; w = await world(); R = rides(w); shop = await R.shopAt(90, 250); for (const k of ['money.collect_on', 'money.send_on']) was[k] = await w.set(k, true); was['money.refund_day_cap'] = await w.set('money.refund_day_cap', 10000000); });
after(async () => { for (const [k, v] of Object.entries(was)) await w.set(k, v);
  /* the decisions made up here are nobody's debts: left behind, they would fill the team's list, which other files read */
  await w?.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; const ids = (await tx`select id from booking.fee_refunds where amount = ${ROOM}`).map((x) => x.id);
    await tx`delete from pay.fee_refund_plans where fee_refund_id = any(${ids})`; 
    await tx`with recursive line as (select id, id as root from pay.fee_refund_sends where fee_refund_id = any(${ids}) and retry_of is null union all select s.id, l.root from line l join pay.fee_refund_sends s on s.retry_of = l.id)
      update pay.fee_refund_sends s set fee_refund_id = null, debt_id = l.root from line l where s.id = l.id`;
    await tx`delete from booking.fee_refunds where id = any(${ids})`; });
  await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);

const num = (p) => `${p}_${randomBytes(12).toString('hex')}`, one = async (q) => (await q)[0];
const TABLES = ['fee_links', 'fee_charges', 'provider_events', 'refund_days', 'fee_refund_sends', 'fee_refund_approvals', 'provider_transactions'];
const held = async (who) => { who ??= await w.newUser('ledger'); const h = await w.hold(shop, who); return { who, id: h.id, ref: h.refNo }; };
const until = (id) => one(w.owner`select fee_amount as amount, expires_at from booking.booking_fees where booking_id = ${id}`);
/** a link as the worker will write one · over: what is different about it */
const link = async (b, over = {}, on = w.worker) => { const f = await until(b.id); return one(on`insert into pay.fee_links ${on({ provider: 'beam', mode: 'mock', bookingId: b.id, kind: 'booking', amount: f.amount, expiresAt: f.expiresAt, ...over })} returning *`); };
const charge = (l, over = {}, on = w.worker) => one(on`insert into pay.fee_charges ${on({ provider: 'beam', mode: l?.mode ?? 'mock', linkId: l?.id ?? null, chargeId: num('ch'), amount: l?.amount ?? 3000, method: 'CARD', paidAt: new Date(), ...over })} returning *`);
const decide = (c, outcome, reason = null, on = w.worker) => on`update pay.fee_charges set outcome = ${outcome}, outcome_reason = ${reason} where id = ${c.id}`;
/** money used for a booking goes back for a decision written down (0155): one with room for whatever the test sends, or that of the refund it is sent again for */
const ROOM = 1000000;
const decision = async (c, bookingId, { feeRefundId, retryOf }) => {
  if (feeRefundId) return { feeRefundId }; if (retryOf) return { feeRefundId: (await one(w.owner`select fee_refund_id from pay.fee_refund_sends where id = ${retryOf}`)).feeRefundId };
  if (!(await w.owner`select 1 from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where c.id = ${c.id} and c.outcome = 'applied' and l.booking_id = ${bookingId}`).length) return {};
  const there = async () => (await w.owner`select id from booking.fee_refunds where booking_id = ${bookingId}`)[0]?.id;
  return { feeRefundId: await there() ?? ((await w.owner`insert into booking.fee_refunds (booking_id, amount, reason) values (${bookingId}, ${ROOM}, 'shop') on conflict do nothing`), await there()) };
};
const send = async (c, bookingId, over = {}, on = w.worker) => { const by = await decision(c, bookingId, over); return one(on`insert into pay.fee_refund_sends ${on({ provider: 'beam', mode: c.mode, feeChargeId: c.id, bookingId, reason: 'cancelled', amount: c.amount, ...over, ...by })} returning *`); };
const reserve = async (s, on = w.worker) => (await one(on`select pay.reserve_refund(${s.id}) as r`)).r;
const step = (s, status, more = {}, on = w.worker) => on`update pay.fee_refund_sends set ${on({ status, ...more })} where id = ${s.id}`;
const now = (s) => one(w.owner`select * from pay.fee_refund_sends where id = ${s.id}`), chargeNow = (c) => one(w.owner`select * from pay.fee_charges where id = ${c.id}`);
const used = async (mode = 'mock') => Number((await one(w.owner`select auto_amount from pay.refund_days where mode = ${mode} and day = pay.today()`))?.autoAmount ?? 0);
/** a booking with money that came in and was used for it */
const paid = async (over = {}) => { const b = await held(over.who), l = await link(b, over.link), c = await charge(l, over.charge); await decide(c, 'applied'); return { b, l, c: await chargeNow(c) }; };
const code = (c, message) => (e) => (assert.equal(e.code, c, `${e.code} ${e.message}`), message && assert.match(`${e.message} ${e.constraint_name ?? ''}`, message), true);
const RULE = '23514', FIXED = '42501', TWICE = '23505';

/* ---------- 1, 2: never more than came in, never nothing ---------- */
T('what goes back of one payment is never more than it: not in one, not in parts, and not in two at the same moment', async () => {
  const { b, c } = await paid({}), half = c.amount / 2 + 100;
  await assert.rejects(send(c, b.id, { amount: c.amount + 1 }), code(RULE, /refund_within/));
  const both = await Promise.allSettled([1, 2].map(() => w.worker.begin(async (tx) => { const s = await send(c, b.id, { amount: half }, tx); await tx`select pg_sleep(0.3)`; return s; })));
  assert.deepEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']); code(RULE, /refund_within/)(both.find((x) => x.status === 'rejected').reason);
  assert.equal((await chargeNow(c)).refundAmount, half);
  const strict = await Promise.allSettled([1, 2].map(() => w.worker.begin('isolation level repeatable read', async (tx) => { await tx`select 1 from pay.fee_charges limit 1`; await tx`select pg_sleep(0.2)`; return send(c, b.id, { amount: c.amount - half }, tx); })));
  assert.equal(strict.filter((x) => x.status === 'fulfilled').length, 1, 'whatever the isolation'); assert.equal((await chargeNow(c)).refundAmount, c.amount);
  await assert.rejects(send(c, b.id, { amount: 1 }), code(RULE, /refund_within/));
});
T('failed for certain or called off is not counted, so it can be sent again; not known is', async () => {
  const { b, c } = await paid({}), s = await send(c, b.id); assert.equal(await reserve(s), 'ready'); await step(s, 'sending'); await step(s, 'unknown');
  await assert.rejects(send(c, b.id), code(RULE, /refund_within/)); await assert.rejects(step(s, 'failed'), code(FIXED, /status_order/), 'nobody but a function of the database says that one failed');
  await w.owner`update pay.fee_refund_sends set status = 'failed' where id = ${s.id}`; assert.equal((await chargeNow(c)).refundAmount, 0);
  await assert.rejects(send(c, b.id, { retryOf: s.id, amount: c.amount - 100 }), code(RULE, /refund_retry/)); const again = await send(c, b.id, { retryOf: s.id });
  assert.notEqual(again.idemKey, s.idemKey); await assert.rejects(send(c, b.id, { retryOf: s.id }), (e) => [TWICE, RULE].includes(e.code)); await step(again, 'cancelled'); assert.equal((await chargeNow(c)).refundAmount, 0);
});
T('an amount of nothing, or less, is never sent', async () => {
  const { b, c } = await paid({}); await send(c, b.id, { amount: 200 }); for (const amount of [0, -100]) await assert.rejects(send(c, b.id, { amount }), code(RULE, /sends_amount/)); await assert.rejects(send(c, b.id, { amount: null }), code('23502')); assert.equal((await chargeNow(c)).refundAmount, 200);
});

/* ---------- 3: the day's cap ---------- */
T('the cap of the day holds when many ask at once; what is over it waits for the team, and a small one after it still goes', async () => {
  const many = []; for (let i = 0; i < 8; i++) { const { b, c } = await paid({}); many.push(await send(c, b.id)); }
  const fee = many[0].amount, before = await used(); await w.set('money.refund_day_cap', before + fee * 3 + 100);
  try {
    const said = await Promise.all(many.map((s) => w.worker.begin(async (tx) => { const r = await reserve(s, tx); await tx`select pg_sleep(0.05)`; return r; })));
    assert.deepEqual([said.filter((x) => x === 'ready').length, said.filter((x) => x === 'needs_approval').length], [3, 5]); assert.equal(await used(), before + fee * 3);
    const { b, c } = await paid({}), small = await send(c, b.id, { amount: 100 }); assert.equal(await reserve(small), 'ready'); assert.equal(await used(), before + fee * 3 + 100);
    const sent = many[said.indexOf('ready')], waits = many[said.indexOf('needs_approval')]; assert.equal(await reserve(sent), 'ready'); assert.equal(await reserve(waits), 'needs_approval'); assert.equal(await used(), before + fee * 3 + 100, 'asked again: counted once');
    await step(sent, 'sending'); await step(sent, 'failed'); assert.equal(await used(), before + fee * 2 + 100, 'failed for certain: not of the day any more');
    assert.equal(await reserve(waits), 'needs_approval', 'one that waits for the team is not let out by the day having room');
    await w.set('money.refund_day_cap', 0); const p = await paid({}), none = await send(p.c, p.b.id, { amount: 1 }); assert.equal(await reserve(none), 'needs_approval');
  } finally { await w.set('money.refund_day_cap', 10000000); }
});
T('counted on the day it is sent: held over from yesterday it is counted anew, and test money never uses up the real day', async () => {
  const { b, c } = await paid({}), s = await send(c, b.id); await reserve(s); const today = await used();
  await w.owner.begin(async (tx) => { await tx`insert into pay.refund_days (mode, day, auto_amount) values ('mock', pay.today() - 1, ${s.amount}) on conflict (mode, day) do update set auto_amount = pay.refund_days.auto_amount + ${s.amount}`;
    await tx`update pay.refund_days set auto_amount = auto_amount - ${s.amount} where mode = 'mock' and day = pay.today()`; await tx`update pay.fee_refund_sends set cap_day = pay.today() - 1 where id = ${s.id}`; });
  await assert.rejects(step(s, 'sending'), code('P0001', /refund_day_over/)); assert.equal(await reserve(s), 'ready'); assert.equal(await used(), today); assert.equal(Number((await one(w.owner`select auto_amount from pay.refund_days where mode = 'mock' and day = pay.today() - 1`)).autoAmount), 0);
  await step(s, 'sending'); const live = await used('live'), other = await paid({ link: { mode: 'live' } }), o = await send(other.c, other.b.id); await reserve(o); assert.deepEqual([await used('live'), await used()], [live + o.amount, today]); await step(o, 'cancelled'); assert.equal(await used('live'), live);
  assert.equal(await reserve({ id: randomUUID() }), null);
});
T('the day is Thailand’s, whatever the clock of the connection says', async () => {
  for (const zone of ['UTC', 'Pacific/Auckland', 'America/Los_Angeles']) await w.owner.begin(async (tx) => { await tx`select set_config('timezone', ${zone}, true)`; const r = await one(tx`select pay.today()::text as day, to_char(clock_timestamp() at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as th`); assert.equal(r.day, r.th); });
});

/* ---------- 4: once each, and test money apart from real ---------- */
T('a payment and a message are written down once, test and real apart, and rows of the two are never tied', async () => {
  const a = await held(), l = await link(a), c = await charge(l); await assert.rejects(charge(l, { chargeId: c.chargeId }), code(TWICE)); await assert.rejects(charge(l, { mode: 'live' }), code('23503', /fee_charges_link/));
  const free = await charge(null, { chargeId: c.chargeId, mode: 'live' }); assert.equal(free.linkId, null, 'the same number at the other one is another payment');
  await decide(c, 'applied'); await assert.rejects(send(await chargeNow(c), a.id, { mode: 'live' }), code('23503', /sends_charge/));
  const tx = { provider: 'beam', mode: 'live', transactionId: c.chargeId, type: 'PAYMENT', grossAmount: c.amount, feeAmount: 97, vatAmount: 7, netAmount: c.amount - 104, transactionAt: new Date() };
  await assert.rejects(w.worker`insert into pay.provider_transactions ${w.worker({ ...tx, feeChargeId: c.id })}`, code('23503')); await w.worker`insert into pay.provider_transactions ${w.worker({ ...tx, mode: 'mock', feeChargeId: c.id })}`;
  await assert.rejects(w.worker`insert into pay.provider_transactions ${w.worker({ ...tx, mode: 'mock' })}`, code(TWICE)); await w.worker`insert into pay.provider_transactions ${w.worker({ ...tx, mode: 'mock', type: 'CHARGEBACK' })}`;
  const event = (over) => w.worker`insert into pay.provider_events ${w.worker({ provider: 'beam', mode: 'mock', event: 'charge.succeeded', resourceId: c.chargeId, bodySha256: 'a'.repeat(64), ...over })} on conflict (provider, mode, event, resource_id) do nothing returning id`;
  const got = await Promise.all([event(), event(), event({ bodySha256: 'b'.repeat(64) })]); assert.equal(got.flat().length, 1); assert.equal((await event({ mode: 'live' })).length, 1); assert.equal((await event({ event: 'transaction.created' })).length, 1);
});

/* ---------- 5: one link at a time ---------- */
T('one live link for a booking, and one for a change of dates; another only when that one is over', async () => {
  const b = await held(), two = await Promise.allSettled([link(b), link(b)]); assert.deepEqual(two.map((x) => x.status).sort(), ['fulfilled', 'rejected']); code(TWICE, /one_booking/)(two.find((x) => x.status === 'rejected').reason);
  const l = two.find((x) => x.status === 'fulfilled').value, set = (status, more = {}) => w.worker`update pay.fee_links set ${w.worker({ status, ...more })} where id = ${l.id}`;
  await assert.rejects(set('open'), code(RULE, /fee_links_open/)); await set('open', { providerLinkId: num('pl'), url: 'https://pay.example.com/m/x1' }); await assert.rejects(link(b), code(TWICE)); await set('closing'); await assert.rejects(link(b), code(TWICE)); await set('disabled'); await link(b);
  const p = await held(), r = await w.pay(p.ref, p.who); assert.equal(r.status, 200, r.text);
  const to = { from: day(60), to: day(64), pick: '10:00', drop: '10:00' }, q = new URLSearchParams(to), seen = (await w.api(`/bookings/${p.ref}/change-dates?${q}`, { token: p.who.token })).json, { totalAmount, due, freeEnds, keep } = seen;
  const asked = await w.api(`/bookings/${p.ref}/change-dates`, { token: p.who.token, method: 'POST', body: { ...to, expected: { totalAmount, due, freeEnds, keep } } }); assert.equal(asked.status, 202, asked.text);
  const ch = asked.json.booking.dateChange, d = { kind: 'dates', changeId: ch.id, amount: due, expiresAt: ch.expiresAt }; await link(p, d); await assert.rejects(link(p, d), code(TWICE, /one_change/)); await assert.rejects(link(p, { ...d, changeId: null }), code('P0001', /nothing_due/)); await assert.rejects(link(b, d), code('P0001', /nothing_due/), 'a change of another booking');
});
T('a link asks for what is owed and no longer than there is to pay; days past the free ones are a link of their own kind', async () => {
  const b = await held(), f = await until(b.id);
  await assert.rejects(link(b, { amount: f.amount + 100 }), code(RULE, /link_amount/)); await assert.rejects(link(b, { expiresAt: new Date(new Date(f.expiresAt).getTime() + 1000) }), code(RULE, /link_too_long/)); await assert.rejects(link(b, { kind: 'part' }), code('P0001', /nothing_due/));
  const p = await R.held(await R.riding({ free: false }), 2); assert.equal((await link(p, { kind: 'part' })).kind, 'part'); await assert.rejects(link(p), code('P0001', /nothing_due/));
});

/* ---------- 6: every payment ends somewhere ---------- */
T('a payment is used, given back or looked at by a person; what is not decided is found, and "given back" needs all of it planned', async () => {
  const b = await held(), l = await link(b), c = await charge(l), open = async () => (await w.worker`select id from pay.fee_charges where outcome in ('pending', 'review')`).map((x) => x.id);
  assert.ok((await open()).includes(c.id)); await assert.rejects(send(c, b.id), code(RULE, /charge_undecided/)); await decide(c, 'review', 'amount_mismatch'); assert.ok((await open()).includes(c.id)); await assert.rejects(send(c, b.id), code(RULE, /charge_undecided/));
  await assert.rejects(decide(c, 'refund', 'late'), code(RULE, /refund_not_planned/)); await assert.rejects(w.worker.begin(async (tx) => { await decide(c, 'refund', 'late', tx); await send(c, b.id, { reason: 'late', amount: c.amount - 1 }, tx); }), code(RULE, /refund_not_planned/));
  await w.worker.begin(async (tx) => { await decide(c, 'refund', 'late', tx); await send(c, b.id, { reason: 'late' }, tx); }); const n = await chargeNow(c); assert.deepEqual([n.outcome, n.refundAmount, !!n.decidedAt], ['refund', n.amount, true]); assert.ok(!(await open()).includes(c.id));
  for (const to of ['applied', 'review', 'pending']) await assert.rejects(decide(c, to), code(FIXED, /status_order/), to);
  const e = await held(), other = await link(e), first = await charge(other), second = await charge(other); await decide(first, 'applied'); await assert.rejects(decide(second, 'applied'), code(TWICE, /one_applied/), 'paid twice: one is used');
  const wrong = await charge(other, { amount: other.amount + 100 }); await assert.rejects(decide(wrong, 'applied'), code(RULE, /charge_amount/)); const lost = await charge(null); await assert.rejects(decide(lost, 'applied'), code(RULE, /charge_amount|fee_charges_applied/)); await decide(lost, 'review', 'no_link');
});
T('what is owed for a cancelled booking is planned from its own payments, moved shops along, and never past what is owed', async () => {
  const a = await paid({}), z = await paid({}); await assert.rejects(send(a.c, z.b.id), code(RULE, /other_booking/)); await assert.rejects(send(a.c, null), code(RULE, /other_booking/));
  await w.owner`update booking.bookings set moved_to_booking_id = ${z.b.id} where id = ${a.b.id}`; const owed = await one(w.owner`insert into booking.fee_refunds (booking_id, amount, reason) values (${z.b.id}, ${a.c.amount}, 'shop') returning *`);
  await assert.rejects(send(a.c, a.b.id, { feeRefundId: owed.id }), code(RULE, /over_owed/), 'the decision is of the booking it was moved to'); await send(a.c, z.b.id, { feeRefundId: owed.id, reason: 'shop' }); await assert.rejects(send(z.c, z.b.id, { feeRefundId: owed.id, amount: 1 }), code(RULE, /over_owed/));
});

const asked = async (b, from = 60) => {   // new dates that cost more: a request waiting for the difference
  const to = { from: day(from), to: day(from + 4), pick: '10:00', drop: '10:00' }, { totalAmount, due, freeEnds, keep } = (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token })).json;
  const r = await w.api(`/bookings/${b.ref}/change-dates`, { token: b.who.token, method: 'POST', body: { ...to, expected: { totalAmount, due, freeEnds, keep } } }); assert.equal(r.status, 202, r.text); const ch = r.json.booking.dateChange; return { kind: 'dates', changeId: ch.id, amount: due, expiresAt: ch.expiresAt };
};
/** two links one after the other for the same thing, each paid */
const paidTwice = async (b, over) => { const one1 = await link(b, over); await w.worker`update pay.fee_links set status = 'expired' where id = ${one1.id}`; const two = await link(b, over); return [await charge(one1), await charge(two)]; };
T('paid on two links of one booking, or of one change of dates: the first decided is used, the other cannot be, and goes back whole', async () => {
  const p = await held(); const first = await paidTwice(p); assert.equal((await w.pay(p.ref, p.who)).status, 200); const change = await asked(p);
  for (const [a, b] of [first, await paidTwice(p, change)]) { await decide(b, 'applied'); await assert.rejects(decide(a, 'applied'), code(TWICE, /one_applied/)); await w.worker.begin(async (tx) => { await decide(a, 'refund', 'duplicate', tx); await send(a, p.id, { reason: 'duplicate' }, tx); }); assert.deepEqual([(await chargeNow(a)).outcome, (await chargeNow(b)).outcome], ['refund', 'applied']); }
  const used2 = await w.owner`select target_id from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where l.booking_id = ${p.id} and outcome = 'applied'`; assert.deepEqual(used2.map((x) => x.targetId).sort(), [p.id, change.changeId].sort(), 'the fee and the difference of one booking are both used');
  await assert.rejects(w.worker`insert into pay.fee_charges ${w.worker({ provider: 'beam', mode: 'mock', linkId: first[0].linkId, targetId: randomUUID(), chargeId: num('ch'), amount: 1, method: 'CARD', paidAt: new Date() })}`, code(FIXED)); assert.equal((await charge({ ...(await one(w.owner`select * from pay.fee_links where id = ${first[0].linkId}`)) }, { targetId: randomUUID() }, w.owner)).targetId, p.id, 'what it was for is the database’s to say');
});
T('the two decided at the same moment, on two connections: one is used', async () => {
  const p = await held(), first = await paidTwice(p); assert.equal((await w.pay(p.ref, p.who)).status, 200);
  for (const two of [first, await paidTwice(p, await asked(p))]) { const r = await Promise.allSettled(two.map((c) => w.worker.begin(async (tx) => { await decide(c, 'applied', null, tx); await tx`select pg_sleep(0.3)`; }))); assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']); code(TWICE, /one_applied/)(r.find((x) => x.status === 'rejected').reason); }
});
T('money said to go back always has all of it on its way: called off or failed, another takes its place in the same transaction', async () => {
  const back = async () => { const b = await held(), c = await charge(await link(b)); let s; await w.worker.begin(async (tx) => { await decide(c, 'refund', 'late', tx); s = await send(c, b.id, { reason: 'late' }, tx); }); return { b, c, s }; };
  const { b, c, s } = await back(); await assert.rejects(step(s, 'cancelled'), code(RULE, /refund_not_planned/)); assert.equal((await now(s)).status, 'planned');
  let next; await w.worker.begin(async (tx) => { await step(s, 'cancelled', {}, tx); next = await send(c, b.id, { reason: 'late' }, tx); }); assert.deepEqual([(await now(s)).status, (await chargeNow(c)).refundAmount], ['cancelled', c.amount]);
  await assert.rejects(w.worker.begin(async (tx) => { await step(next, 'cancelled', {}, tx); await send(c, b.id, { reason: 'late', amount: c.amount - 1 }, tx); }), code(RULE, /refund_not_planned/), 'and all of it');
  await reserve(next); await step(next, 'sending'); await assert.rejects(step(next, 'failed'), code(RULE, /refund_not_planned/)); await w.worker.begin(async (tx) => { await step(next, 'failed', {}, tx); await send(c, b.id, { reason: 'late', retryOf: next.id }, tx); });
  const [again] = await w.owner`select * from pay.fee_refund_sends where retry_of = ${next.id}`; await assert.rejects(step(again, 'cancelled'), code(RULE, /refund_not_planned/), 'the one that failed does not stand for it'); assert.equal((await chargeNow(c)).refundAmount, c.amount);
  const x = await back(); await w.worker`update pay.fee_charges set charged_back_at = now() where id = ${x.c.id}`; await step(x.s, 'cancelled'); assert.deepEqual([(await now(x.s)).status, (await chargeNow(x.c)).refundAmount], ['cancelled', 0], 'taken back through the bank: nothing more to send');
});

/* ---------- 7: pretended payments ---------- */
T('a pretended payment has nothing here to give back: no link can be made for it, and nothing sent without a payment', async () => {
  const b = await held(); assert.equal((await w.pay(b.ref, b.who)).status, 200); assert.equal((await w.row(b.ref)).paidVia, 'simulated'); await assert.rejects(link(b), code('P0001', /nothing_due/)); await assert.rejects(link(b, { mode: 'live' }, w.owner), code('P0001', /nothing_due/));
  const { refund, fee } = (await w.read(b.ref, b.who)).cancelNow; assert.equal((await w.api(`/bookings/${b.ref}/cancel`, { token: b.who.token, method: 'POST', body: { expected: { refund, fee } } })).status, 200); const owed = await one(w.owner`select * from booking.fee_refunds where booking_id = ${b.id}`); assert.ok(owed.amount > 0);
  const fake = { id: randomUUID(), mode: 'live', amount: owed.amount }; await assert.rejects(send(fake, b.id, { feeRefundId: owed.id })); const { c } = await paid({}); await assert.rejects(send(c, b.id, { feeRefundId: owed.id }), code(RULE, /other_booking/), 'nor from another booking’s money');
  assert.equal((await one(w.owner`select count(*)::int as n from pay.fee_refund_sends where booking_id = ${b.id}`)).n, 0);
});

/* ---------- 8: who says yes ---------- */
T('over the cap two admins say yes, each as who is signed in and once; one is not enough, and support is none', async () => {
  const first = (await w.owner`select user_id from core.platform_staff p join core.users u on u.id = p.user_id where u.email = 'admin@example.com'`)[0].userId, support = (await w.owner`select id from core.users where email = 'support@example.com'`)[0].id, second = await w.newUser('admin2'), left = await w.newUser('admin3');
  await w.owner`insert into core.platform_staff (user_id, role) values (${second.id}, 'admin'), (${left.id}, 'admin')`; for (const id of [first, second.id, left.id]) await w.adminFor(id);   // 0122: a new one cannot approve yet
  const db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
  const yes = (s, user, on = db) => on.begin(async (tx) => { await w.signedIn(tx, user); return (await one(tx`select pay.approve_refund(${s.id}) as r`)).r; });
  try {
    await w.set('money.refund_day_cap', 0); const wait = async () => { const { b, c } = await paid({}), s = await send(c, b.id); assert.equal(await reserve(s), 'needs_approval'); assert.ok((await now(s)).queuedAt); return s; }, s = await wait();
    await assert.rejects(step(s, 'ready'), code(FIXED, /status_order/)); await assert.rejects(yes(s, support), code(FIXED)); await assert.rejects(yes(s, null), code(FIXED)); await assert.rejects(yes(s, first, w.worker), code(FIXED));
    assert.equal(await yes(s, first), 'needs_approval'); await assert.rejects(yes(s, first), code('P0001', /already_approved/)); await assert.rejects(step(s, 'sending'), code(FIXED, /status_order/));
    assert.equal(await yes(s, second.id), 'ready'); const n = await now(s); assert.deepEqual([n.authorisedVia, n.capDay], ['two_people', null]); assert.deepEqual((await w.owner`select user_id from pay.fee_refund_approvals where send_id = ${s.id} order by created_at`).map((x) => x.userId), [first, second.id]); await assert.rejects(yes(s, left.id), code('P0001', /not_waiting/));
    const g = await wait(); await yes(g, left.id); await w.owner`update core.platform_staff set archived_at = now() where user_id = ${left.id}`; assert.equal(await yes(g, first), 'needs_approval', 'one who left the team since does not count');
    for (const on of [db, w.worker]) await assert.rejects(on.begin(async (tx) => { await tx`select set_config('app.user_id', ${first}, true)`; await tx`insert into pay.fee_refund_approvals (send_id, user_id) values (${g.id}, ${second.id})`; }), code(FIXED));
    await assert.rejects(w.owner.begin(async (tx) => { await tx`select set_config('app.user_id', ${first}, true)`; await tx`insert into pay.fee_refund_approvals (send_id, user_id) values (${g.id}, ${second.id})`; }), code(FIXED, /approver/), 'not even past the grants');
    /* failed after two said yes: the same money again is what they said yes to */
    const before = await used(); await step(s, 'sending'); await step(s, 'failed'); const row = await now(s), again = await send({ id: row.feeChargeId, mode: row.mode, amount: row.amount }, row.bookingId, { retryOf: s.id }); assert.equal(await reserve(again), 'ready'); assert.equal((await now(again)).authorisedVia, 'two_people'); assert.equal(await used(), before);
    /* one admin and a wait is written down with the same columns: who said yes when, and since when it waits */
    await w.owner`update pay.fee_refund_sends set status = 'ready', authorised_via = 'wait', authorised_at = clock_timestamp() where id = ${g.id}`; assert.equal((await now(g)).status, 'ready');
  } finally { await w.set('money.refund_day_cap', 10000000); await w.owner`update core.platform_staff set archived_at = now() where user_id in (${second.id}, ${left.id}) and archived_at is null`; await db.end(); }
});

/* ---------- 9: kept as written ---------- */
T('a row of money is never deleted, and its amount and numbers never change, not even by the owner of the database', async () => {
  const { b, l, c } = await paid({}), s = await send(c, b.id); await reserve(s); await step(s, 'sending'); await step(s, 'sent', { providerRefundId: num('re') });
  await w.worker`insert into pay.provider_events ${w.worker({ provider: 'beam', mode: 'mock', event: 'refund.succeeded', resourceId: num('re'), bodySha256: 'd'.repeat(64) })}`; await w.worker`insert into pay.provider_transactions ${w.worker({ provider: 'beam', mode: 'mock', transactionId: num('ch'), type: 'PAYMENT', grossAmount: 1, feeAmount: 0, vatAmount: 0, netAmount: 1, transactionAt: new Date() })}`;
  const boss = (await one(w.owner`select p.user_id from core.platform_staff p join core.users u on u.id = p.user_id where u.email = 'admin@example.com'`)).userId; await w.adminFor(boss);
  await w.owner.begin(async (tx) => { await w.signedIn(tx, boss); await tx`insert into pay.fee_refund_approvals (send_id) values (${s.id})`; });   // a row in every table: a delete of none says nothing
  for (const t of TABLES) for (const on of [w.worker, w.owner]) { await assert.rejects(on`delete from pay.${on(t)}`, code(FIXED), t); await assert.rejects(on.unsafe(`truncate pay.${t} cascade`), code(FIXED), t); }
  const change = [['fee_links', l, { amount: 1 }], ['fee_links', l, { bookingId: s.bookingId, expiresAt: new Date(0) }], ['fee_links', l, { idemKey: randomUUID() }], ['fee_charges', c, { amount: 1 }], ['fee_charges', c, { chargeId: num('ch') }], ['fee_charges', c, { paidAt: new Date(0) }], ['fee_charges', c, { outcomeReason: 'changed' }],
    ['fee_refund_sends', s, { amount: 1 }], ['fee_refund_sends', s, { providerRefundId: num('re') }], ['fee_refund_sends', s, { idemKey: randomUUID() }], ['fee_refund_sends', s, { feeChargeId: randomUUID() }], ['fee_refund_sends', s, { firstSentAt: new Date(0) }]];
  for (const [t, row, x] of change) for (const on of [w.worker, w.owner]) await assert.rejects(on`update pay.${on(t)} set ${on(x)} where id = ${row.id}`, code(FIXED), `${t} ${Object.keys(x)}`);
  for (const x of [{ refundAmount: 0 }]) await assert.rejects(w.worker`update pay.fee_charges set ${w.worker(x)} where id = ${c.id}`, code(FIXED)); for (const x of [{ authorisedVia: 'two_people' }, { capDay: '2026-01-01' }]) await assert.rejects(w.worker`update pay.fee_refund_sends set ${w.worker(x)} where id = ${s.id}`, code(FIXED));
  await assert.rejects(w.worker`update pay.refund_days set auto_amount = 0`, code(FIXED)); await step(s, 'succeeded'); for (const to of ['failed', 'planned', 'ready', 'sending', 'cancelled', 'unknown']) for (const on of [w.worker, w.owner]) await assert.rejects(step(s, to, {}, on), code(FIXED, /status_order/), to);
  assert.deepEqual([(await now(s)).status, (await chargeNow(c)).refundAmount], ['succeeded', c.amount]);
});
T('a row starts at the start: none is written as sent, used or approved', async () => {
  const { b, l, c } = await paid({}); await assert.rejects(charge(l, { outcome: 'applied', decidedAt: new Date() }, w.owner), code(FIXED, /first_status/)); await assert.rejects(charge(l, { refundAmount: 5 }, w.owner), code(FIXED, /first_status/));
  await assert.rejects(send(c, b.id, { status: 'ready', authorisedVia: 'two_people', authorisedAt: new Date() }, w.owner), code(FIXED, /first_status/)); await assert.rejects(send(c, b.id, { status: 'ready' }), code(FIXED)); await assert.rejects(link(await held(), { status: 'paid' }, w.owner), code(FIXED, /first_status/));
});

/* ---------- the two stops and the settings ---------- */
T('both stops are read at that moment: no new link, nothing sent, not even what two people approved; what came in is still written down', async () => {
  const { b, c } = await paid({}), s = await send(c, b.id), x = await held(), l = await link(x); await reserve(s);
  try {
    await w.set('money.collect_on', false); await w.set('money.send_on', false); await assert.rejects(link(await held()), code('P0001', /collecting_stopped/)); await assert.rejects(step(s, 'sending'), code('P0001', /sending_stopped/)); assert.equal((await now(s)).firstSentAt, null);
    const late = await charge(l); await decide(late, 'applied'); const e = await one(w.worker`insert into pay.provider_events ${w.worker({ provider: 'beam', mode: 'mock', event: 'charge.succeeded', resourceId: late.chargeId, bodySha256: 'c'.repeat(64) })} returning id`); assert.ok(e.id); await send(await chargeNow(late), x.id);
  } finally { await w.set('money.collect_on', true); await w.set('money.send_on', true); }
  await step(s, 'sending'); assert.ok((await now(s)).firstSentAt);
});
T('pressed while one is being sent: the stop waits for it, and nothing starts after the stop is saved', async () => {
  const { b, c } = await paid({}), s = await send(c, b.id); await reserve(s); let stopped = false, stop;
  try { await w.worker.begin(async (tx) => { await step(s, 'sending', {}, tx); stop = w.set('money.send_on', false).then(() => { stopped = true; }); await new Promise((ok) => { setTimeout(ok, 400); }); assert.equal(stopped, false); }); await stop; assert.equal(stopped, true); assert.equal((await now(s)).status, 'sending'); } finally { await stop; await w.set('money.send_on', true); }
});
T('stopped to start with; never below nothing, only by an admin just signed in, with the change in the history, and not told to the site', async () => {
  const all = async () => Object.fromEntries((await w.adm('/settings')).json.settings.filter((s) => s.key.startsWith('money.')).map((s) => [s.key, s])), s = await all();
  assert.deepEqual(Object.values(s).map((x) => [x.key, x.defaultValue, x.minValue]).sort(), [['money.collect_on', false, null], ['money.late_minutes', 60, 0], ['money.refund_day_cap', 300000, 0], ['money.refund_days', 60, 1], ['money.send_on', false, null]]);
  const put = (key, value, init = {}) => w.adm(`/settings/${key}`, { method: 'PUT', body: { value, reason: 'ทดสอบค่าของเงิน', rowVersion: s[key].rowVersion }, ...init });
  for (const [key, bad] of [['money.refund_day_cap', [-1, 0.5, '300000', 10000001, null]], ['money.late_minutes', [-1, 1.5, 1441, 'x']], ['money.collect_on', ['true', 1, null]], ['money.send_on', [0]]]) for (const v of bad) { const r = await put(key, v); assert.equal(r.status, 422, `${key} ${v} ${r.text}`); }
  for (const [key, v] of [['money.refund_day_cap', '-1'], ['money.refund_day_cap', '1.5'], ['money.late_minutes', '-5'], ['money.send_on', '"true"'], ['money.collect_on', '1']]) await assert.rejects(w.owner`update sys.settings set value = ${v}::text::jsonb where key = ${key}`, code(RULE), `${key} ${v}`);
  const support = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: 'support@example.com' } })).json.token; assert.equal((await put('money.late_minutes', 30, { token: support })).json.error, 'admin_only');
  const old = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: 'admin@example.com' } })).json.token; await w.owner`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]}`; for (const key of Object.keys(s)) assert.equal((await put(key, s[key].valueType === 'boolean' ? !s[key].value : 30, { token: old })).json.error, 'reauth_required', key);
  const was30 = await w.set('money.late_minutes', 30); try { const log = await one(w.owner`select before, after, reason, actor_user_id from sys.audit_log where action = 'setting.change' and entity_id = 'money.late_minutes' order by created_at desc limit 1`); assert.deepEqual([log.before.value, log.after.value, !!log.reason, !!log.actorUserId], [was30, 30, true, true]); } finally { await w.set('money.late_minutes', was30); }
  assert.doesNotMatch(JSON.stringify((await w.api('/settings')).json), /money\./);
});

/* ---------- who sees what ---------- */
T('a traveller sees their own link and refund, and little of them; a shop, another traveller and nobody signed in see nothing', async () => {
  const me = await w.newUser('mine'), { b, l, c } = await paid({ who: me }), s = await send(c, b.id), other = await w.newUser('other');
  const as = (userId, fn, shopId = null) => withCtx(w.sql, { userId, shopId }, fn), links = (tx) => tx`select id, amount, status, url, expires_at from pay.fee_links where booking_id = ${b.id}`, sends = (tx) => tx`select id, amount, status from pay.fee_refund_sends where booking_id = ${b.id}`;
  assert.deepEqual((await as(me.id, links)).map((x) => x.id), [l.id]); assert.deepEqual((await as(me.id, sends)).map((x) => x.id), [s.id]);
  for (const [id, sh] of [[other.id, null], [null, null], [w.boss.id, shop.id], [me.id, shop.id]]) { assert.equal((await as(id, links, sh)).length, 0); assert.equal((await as(id, sends, sh)).length, 0); }
  for (const col of ['idem_key', 'provider_link_id']) await assert.rejects(as(me.id, (tx) => tx`select ${tx(col)} from pay.fee_links`), code(FIXED), col); for (const col of ['reason', 'authorised_via', 'provider_refund_id', 'last_error', 'fee_charge_id']) await assert.rejects(as(me.id, (tx) => tx`select ${tx(col)} from pay.fee_refund_sends`), code(FIXED), col);
  for (const t of TABLES.filter((x) => !['fee_links', 'fee_refund_sends'].includes(x))) for (const sh of [null, shop.id]) await assert.rejects(as(w.boss.id, (tx) => tx`select 1 from pay.${tx(t)}`, sh), code(FIXED), t);
  const rights = await w.owner`select c.relname, r.rolname, p.priv from pg_class c join pg_namespace n on n.oid = c.relnamespace, (values ('chounngang_app'), ('chounngang_admin'), ('chounngang_worker')) r (rolname), (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p (priv)
    where n.nspname = 'pay' and c.relname = any(${TABLES}) and (has_table_privilege(r.rolname, c.oid, p.priv) or (p.priv in ('INSERT', 'UPDATE') and has_any_column_privilege(r.rolname, c.oid, p.priv)))`;
  assert.deepEqual([...new Set(rights.map((x) => `${x.rolname} ${x.relname}`))].sort(), ['fee_charges', 'fee_links', 'fee_refund_sends', 'provider_events', 'provider_transactions'].map((x) => `chounngang_worker ${x}`)); assert.ok(rights.every((x) => ['INSERT', 'UPDATE'].includes(x.priv)));
  assert.equal((await w.owner`select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pay' and c.relname = any(${TABLES}) and c.relrowsecurity`).length, TABLES.length);
  for (const f of ['reserve_refund(uuid)', 'approve_refund(uuid)', 'switch_on(text)']) assert.equal((await one(w.owner`select has_function_privilege('chounngang_app', ${`pay.${f}`}, 'execute') as ok`)).ok, false, f);
});
T('no place for a name, a phone, an email or a card: the numbers and codes refuse them', async () => {
  const b = await held(), l = await link(b); for (const bad of ['somchai@example.com', '+66 89 000 0000', 'Somchai Jaidee']) { await assert.rejects(charge(l, { chargeId: bad }), code(RULE)); await assert.rejects(charge(l, { method: bad }), code(RULE));
    await assert.rejects(w.worker`insert into pay.provider_events ${w.worker({ provider: 'beam', mode: 'mock', event: 'charge.failed', resourceId: num('ch'), bodySha256: 'a'.repeat(64), sourceId: bad })}`, code(RULE)); }
  const cols = (await w.owner`select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'pay' and table_name = any(${TABLES}) and (data_type in ('json', 'jsonb') or column_name ~ '(name|phone|mail|address|last4|card|payer|body|payload)')`).map((x) => x.c); assert.deepEqual(cols, ['provider_events.body_sha256']);
});
T('a payment the customer took back through their bank is not given back by us as well', async () => {
  const { b, c } = await paid({}), s = await send(c, b.id, { amount: 100 }); await reserve(s); await w.worker`update pay.fee_charges set charged_back_at = now() where id = ${c.id}`; await assert.rejects(step(s, 'sending'), code(RULE, /charged_back/)); await assert.rejects(send(c, b.id, { amount: 100 }), code(RULE, /charged_back/)); await step(s, 'cancelled');
});
T('nothing of a booking changes with a pretended payment: the ledger stays empty, and "beam" is a way of paying the tables know', async () => {
  const b = await held(); await w.pay(b.ref, b.who); for (const t of ['fee_links', 'fee_refund_sends']) assert.equal((await w.owner`select 1 from pay.${w.owner(t)} where booking_id = ${b.id}`).length, 0);
  await w.owner.begin(async (tx) => { await tx`update booking.booking_fees set paid_via = 'beam' where booking_id = ${b.id}`; await assert.rejects(tx.savepoint((sp) => sp`update booking.booking_fees set paid_via = 'cash' where booking_id = ${b.id}`), code(RULE)); throw new Error('undo'); }).catch((e) => { if (e.message !== 'undo') throw e; });
});
