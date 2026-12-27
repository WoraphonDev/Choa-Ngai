/* Which debt a refund is of (KickRent spec 3.13, 3.15; 0145): several may go back from one payment, each for a reason of its own. The one that is over says nothing
   of the others; one tried again is of the same debt as the one before. As in money.test.js, what counts is what went out of the pretend Beam. 3 days are a fee of 90. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, ta, tb, ids;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); await R.past((tx) => tx`delete from core.platform_owner`);
  const team = async () => { const u = await w.newUser('debt'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; const a = await team(), b = await team(); [ta, tb, ids] = [a.token, b.token, [a.id, b.id]]; });
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner(ids)}`; await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await fn(); });
const post = (path, body, token = ta) => w.adm(path, { method: 'POST', token, body: { reason: 'ตรวจกับผู้ให้บริการแล้ว', ...body } });
const at = (days) => ({ from: day(30), to: day(30 + days), pick: '10:00', drop: '10:00' });
const row = async (id) => R.one(w.owner`select * from pay.fee_refund_sends where id = ${id}`), rows = (b) => R.sends(b);
/** cancelled too late for the fee to be owed back */
const late = async (b) => { await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b); return b; };
const over = async (days = 3) => late(await R.paid({}, { extra: at(days) }));
const yes = async (id) => { const r = await post('/approvals', { items: [{ id, amount: Number((await row(id)).amount) }] }, tb); assert.equal(r.json.items?.[0].status, 'ready', r.text); };
/** asked for outside the rules, and approved → its id */
const extra = async (b, baht) => { const r = await post(`/money/bookings/${b.ref}/refund`, { amount: baht * 100 }); assert.equal(r.status, 200, r.text); assert.equal(r.json.sends.length, 1); const { id } = r.json.sends[0]; await yes(id); return id; };
const check = async (id, body = {}) => { const r = await post(`/money/sends/${id}/check`, body); assert.equal(r.status, 202, r.text); await R.runner.runOnce(); return { id: r.json.check, ...(await w.adm(`/money/checks/${r.json.check}`, { token: ta })).json }; };
const number = (b, ours) => mock.refundsOf(b.chargeId).find((r) => r.refundReason.includes(ours))?.refundId;
/** only this one's turn */
const turn = async (id) => { await w.owner`update pay.fee_refund_sends set lease_until = 'infinity' where booking_id = (select booking_id from pay.fee_refund_sends where id = ${id}) and status not in ('succeeded', 'failed', 'cancelled')`; await w.owner`update pay.fee_refund_sends set lease_until = null where id = ${id}`; await R.runner.runOnce(); };
const finish = async (b) => { for (let i = 0; i < 5; i++) { await R.run(b); await R.end(b); mock.take(); } await R.run(b); };
/** sent, its answer lost, thirteen hours gone · how: 'before' it never got there, 'after' it did */
const lost = async (b, id, how) => { mock.trouble(how, { on: 'refunds' }); await turn(id); await R.hoursLater(b, 13); await turn(id); await turn(id); assert.equal((await row(id)).status, 'unknown'); };
const done = async (b, ...amounts) => { assert.deepEqual((await rows(b)).filter((s) => !['failed', 'cancelled'].includes(s.status)).map((s) => [s.status, s.amount]), amounts.map((n) => ['succeeded', n])); assert.equal(await R.out(b.chargeId), amounts.reduce((x, y) => x + y, 0)); await R.whole(); };

T('60 and then 30 of a payment of 90, approved together: the first is over at the provider before we hear of it, and the second goes by itself', async () => {
  const b = await over(), one = await extra(b, 60), two = await extra(b, 30); await turn(one); assert.equal((await row(one)).status, 'sent');
  await R.end(b); mock.take(); await turn(two); const s = await row(two); assert.equal(s.stopReason, null); assert.equal((await row(one)).status, 'succeeded'); await finish(b); await done(b, 6000, 3000);
  assert.deepEqual((await R.told(b)).map((m) => m.payload.amount).sort(), [3000, 6000]);
});
T('two of the same amount: both go, and the number of the first closes the first alone', async () => {
  const b = await over(), one = await extra(b, 30), two = await extra(b, 30); await turn(one); await R.end(b); mock.take(); await turn(two); await finish(b); await done(b, 3000, 3000);
  /* neither has its answer; what is there is the first's */
  for (const known of [false, true]) {
    const c = await over(), x = await extra(c, 30), y = await extra(c, 30); await lost(c, x, 'after'); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'unknown', first_sent_at = now() - interval '13 hours', attempts = 1, doubt = true, doubt_try = 1 where id = ${y}`);
    await R.end(c); mock.take(); const n = number(c, x); assert.ok(n); if (known) { assert.equal((await check(x, { number: n })).outcome, 'found'); }
    assert.equal((await check(y, { number: n })).outcome, 'used'); assert.deepEqual([(await row(x)).status, (await row(x)).providerRefundId, (await row(y)).status, (await row(y)).providerRefundId], ['succeeded', n, 'unknown', null]);
    /* and it does not keep the second from being said not to have gone back */
    const k = await check(y), r = await post(`/money/sends/${y}/not-refunded`, { check: k.id }); assert.equal(r.status, 200, r.text); const again = await row(r.json.send); assert.equal(again.debtId, y); await yes(again.id); await finish(c); await done(c, 3000, 3000);
  }
});
T('a difference of new dates, the fee of the cancelling, and one outside the rules: each is a debt of its own', async () => {
  const b = await R.paid({}, { extra: at(4) }), look = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = look;
  const z = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } }); assert.equal(z.status, 200, z.text); await late(b); const more = await extra(b, 30), [part] = await rows(b); assert.equal(part.debtId, part.partRefundId);
  await turn(part.id); await R.end(b); mock.take(); await turn(more); assert.equal((await row(more)).stopReason, null); await finish(b); await done(b, 3000, 3000);
  const c = await R.owed({}, { extra: at(3) }); await R.run(c); const [s] = await rows(c); assert.equal(s.debtId, s.feeRefundId); await finish(c); await done(c, 9000);
});
T('the other way round at the provider: the second is over before the first, whose answer was lost; each is written down on its own', async () => {
  const b = await over(), one = await extra(b, 60), two = await extra(b, 30); mock.trouble('after', { on: 'refunds' }); await turn(one); assert.equal((await row(one)).status, 'sending');
  await R.hoursLater(b, 13); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'unknown' where id = ${one}`); await R.end(b); const [first] = mock.take(); await turn(two); await R.end(b); mock.take(); await turn(two);
  assert.equal((await row(two)).status, 'succeeded'); if (first) await R.send(first); await finish(b); await done(b, 6000, 3000);
});
T('the machine stops half-way: with the first heard of and the second not begun, or the second sent and its answer not written down', async () => {
  const b = await over(), one = await extra(b, 60), two = await extra(b, 30); await turn(one); await R.end(b); mock.take();
  const died = { ...R.pay, provider: R.pay.provider, mode: R.pay.mode, refund: async (x) => { await R.pay.refund(x); throw new Error('gone'); } };
  const { createRefunds } = await import('../pay/refunds.js'), half = createRefunds({ worker: w.worker, pay: died }); await half.send(await row(two)); assert.equal((await row(two)).status, 'sending'); assert.equal((await row(one)).status, 'succeeded');
  await finish(b); await done(b, 6000, 3000); assert.equal(mock.refundsOf(b.chargeId).length, 2);
});
T('one tried again is of the same debt; what went back by the one before keeps it from going out, and leaves the other alone', async () => {
  const b = await over(), one = await extra(b, 30), two = await extra(b, 30); await lost(b, one, 'before'); const k = await check(one), r = await post(`/money/sends/${one}/not-refunded`, { check: k.id }); assert.equal(r.status, 200, r.text);
  const next = await row(r.json.send); assert.deepEqual([next.retryOf, next.debtId, (await row(two)).debtId], [one, one, two]);
  /* it had gone back after all, says the provider */
  await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: one, key: randomUUID() }); await R.end(b); await R.hear(); await R.runner.runOnce();
  assert.equal((await row(next.id)).stopReason, 'mismatch'); assert.equal((await row(two)).stopReason, null); assert.equal((await check(next.id, { number: number(b, one) })).outcome, 'found'); await finish(b); await done(b, 3000, 3000);
});
T('one that is not ours is still noticed, whatever else goes back from that payment', async () => {
  const b = await over(), one = await extra(b, 30), two = await extra(b, 30); await turn(one); await R.end(b); await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: randomUUID(), key: randomUUID() }); await R.end(b); mock.take();
  await turn(two); assert.equal((await row(two)).stopReason, 'mismatch'); const k = await check(two), r = await post(`/money/sends/${two}/not-refunded`, { check: k.id }); assert.equal(r.json.error, 'refund_exists'); assert.equal(await R.out(b.chargeId), 6000);
});
T('the database writes it, whoever asks: never empty, never another, never changed', async () => {
  const b = await over(), id = await extra(b, 30), s = await row(id); assert.equal(s.debtId, id); await assert.rejects(w.owner`update pay.fee_refund_sends set debt_id = ${randomUUID()} where id = ${id}`, /money_row_fixed/);
  for (const by of [w.worker, w.sql]) await assert.rejects(by`update pay.fee_refund_sends set debt_id = ${randomUUID()} where id = ${id}`, /permission denied/);
  await assert.rejects(R.past((tx) => tx`update pay.fee_refund_sends set debt_id = null where id = ${id}`), /null value/);
  let made; await assert.rejects(w.owner.begin(async (tx) => { [made] = await tx`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, reason, amount, needs_people, debt_id) values (${s.provider}, ${s.mode}, ${s.feeChargeId}, ${s.bookingId}, 'off_rule', 100, 'off_rule', ${randomUUID()}) returning id, debt_id`; throw new Error('back'); }), /back/); assert.equal(made.debtId, made.id);
  assert.equal((await R.one(w.owner`select count(*)::int as n from pay.fee_refund_sends s left join pay.fee_refund_sends o on o.id = coalesce(s.retry_of, s.split_of) where s.debt_id <> coalesce(s.fee_refund_id, s.part_refund_id, o.debt_id, s.id)
    and not (s.reason = 'off_rule' and s.fee_refund_id is not null and s.debt_id = coalesce(o.debt_id, s.id))`)).n, 0);   // outside the rules, and then a part of what is owed in full: still a debt of its own (0153)
});
