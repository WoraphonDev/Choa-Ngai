/* What the provider says of a payment is not always all of it, and somebody may have given a part back by hand there (KickRent spec 3.15; 0163), with the pretend
   Beam. An answer that is short of what it says there is decides nothing: it is asked again. A part that went back by hand is written down by its number, and what
   is left goes on as a refund of its own once it is approved. What counts is what went out of that Beam. 250 baht a day: 3 days are a fee of 90. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createBooks } from '../pay/books.js';
import { render } from '../messages.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, a, b2;
before(async () => {
  if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); await R.past((tx) => tx`delete from core.platform_owner`); await R.foreign(); await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`);
  const admin = async () => { const u = await w.newUser('part'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin();
});
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

const why = { reason: 'ตรวจกับผู้ให้บริการแล้ว' }, post = (path, body, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { ...why, ...body } }), at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' });
const same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over }), last = async (b) => (await R.sends(b)).at(-1), rows = async (b) => (await R.sends(b)).map((s) => [s.status, s.stopReason, Number(s.amount)]);
/** as `check` of the page: asked, and what came of it · pay: a provider that says something else */
const check = async (id, body = {}, pay = null) => { const r = await post(`/money/sends/${id}/check`, body); if (r.status !== 202) return { error: r.json.error }; await (pay ? R.runnerWith({ pay }) : R.runner).runOnce(); const k = (await w.adm(`/money/checks/${r.json.check}`, { token: a.token })).json; return { id: r.json.check, ...k }; };
const yes = async (id, who) => { const [s] = await w.owner`select amount from pay.fee_refund_sends where id = ${id}`, r = await post('/approvals', { items: [{ id, amount: Number(s.amount) }] }, who); return r.status === 200 ? r.json.items[0].status : r.json.error; };
const approved = async (id) => { assert.equal(await yes(id, a), 'needs_approval', 'one is not enough'); assert.equal(await yes(id, b2), 'ready'); };
const finish = async (b, n = 3) => { for (let i = 0; i < n; i++) { await R.run(b); await R.end(b); mock.take(); } await R.run(b); await R.runner.runOnce(); };
/** given back by hand on the provider's own page, and done → its number · heard: with a message of it */
const byHand = async (b, amount, { heard = false } = {}) => { const had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)); await R.pay.refund({ chargeId: b.chargeId, amount, refundId: randomUUID(), key: randomUUID() }); const { refundId } = mock.refundsOf(b.chargeId).find((r) => !had.has(r.refundId)); mock.finishRefund(refundId); if (heard) { await R.hear(); await R.runner.runOnce(); } else mock.take(); return refundId; };
const ninety = (over = {}) => R.paid({}, { extra: at(3), ...over }), mine = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking;
/** the traveller has the whole of it, once, in every place that says so */
const all90 = async (b, n = 9000) => { assert.equal(await R.out(b.chargeId), n); const f = (await mine(b)).feeRefund; assert.deepEqual([f.amount, f.sent, f.going, f.held], [n, n, 0, 0]); assert.equal((await R.told(b)).reduce((x, m) => x + Number(m.payload.amount), 0), n); assert.equal((await R.items(b)).reduce((x, i) => x + Number(i.amount), 0), n); await R.whole(); };

/* ---------- not all of it ---------- */
/** the provider says how many there are, and leaves those of this kind out */
const short = (type) => same({ transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, rows: p.rows.filter((r) => r.type !== type) }; } });
T('an answer short of what it says there is: nothing is sent, whatever is left out; and it goes by itself once the answer is whole', async () => {
  for (const type of ['REFUND', 'CHARGEBACK', 'PAYMENT']) {
    const b = await R.owed(); if (type === 'REFUND') await byHand(b, 1000); if (type === 'CHARGEBACK') mock.chargeback(b.chargeId);
    for (let i = 0; i < 3; i++) await R.run(b, R.runnerWith({ pay: short(type) })); const s = await last(b); assert.deepEqual([R.asked(b).filter((r) => r.body.refundId === s.id || r.body.amount === 3000).length, s.status, s.stopReason, s.lastError], [0, 'planned', null, 'unread_rows'], type); assert.ok((await R.history(b, 'payment.doubtful')).length, 'the team hears of it');
    await finish(b); const t = await last(b); if (type === 'PAYMENT') await all90(b, 3000); else assert.equal(t.stopReason, type === 'REFUND' ? 'mismatch' : 'disputed', 'now it is seen');
  }
});
T('the same over more than one page, and with none at all', async () => {
  const b = await R.owed(), real = R.pay.transactions, says = (f) => same({ transactions: async (o) => f(await real({ ...o, offset: 0 }), o) }), left = async () => { await R.run(b, R.runnerWith({ pay: says(now) })); const s = await last(b); return [s.status, s.lastError, R.asked(b).length]; };
  let now = (p, o) => (o.offset ? { rows: [], total: 101, unread: 0 } : { ...p, total: 101 }); assert.deepEqual(await left(), ['planned', 'unread_rows', 0]); now = (p) => ({ rows: [], total: p.total, unread: 0 }); assert.deepEqual(await left(), ['planned', 'unread_rows', 0]);
  await finish(b); await all90(b, 3000);
});
T('no person decides by such an answer: not to send again, not to go on after a dispute, not to close money that never came', async () => {
  /* sent, no answer: unknown */
  const x = await R.owed(); mock.trouble('after', { on: 'refunds' }); await R.run(x); await R.hoursLater(x, 13); await R.run(x); await R.run(x); await R.end(x); mock.take(); let s = await last(x); assert.equal(s.status, 'unknown');
  let k = await check(s.id, {}, same({ transactions: short('REFUND').transactions, readRefund: async () => { throw new Error('no answer'); } })); assert.equal(k.unread, 1); assert.equal((await post(`/money/sends/${s.id}/not-refunded`, { check: k.id })).json.error, 'check_unclear'); assert.equal(await R.out(x.chargeId), 3000); assert.equal((await R.sends(x)).length, 1);
  await R.run(x); await R.run(x); assert.deepEqual(await R.states(x), ['succeeded'], 'found once it is whole'); await R.clear();
  /* disputed */
  for (const type of ['CHARGEBACK', 'REFUND']) { const d = await R.paid(); mock.chargeback(d.chargeId); await R.cancel(d); await R.run(d); await R.run(d); s = await last(d); assert.equal(s.stopReason, 'disputed'); if (type === 'REFUND') await byHand(d, 1000);
    k = await check(s.id, {}, short(type)); assert.equal(k.unread, 1, type); for (const what of ['refund-anyway']) assert.equal((await post(`/money/sends/${s.id}/${what}`, { check: k.id })).json.error, 'check_unclear', type); assert.equal((await last(d)).id, s.id); k = await check(s.id); assert.equal(k.unread, 0); }
  /* never came, by its number: and the list has something it does not show */
  await R.clear(); const n = await R.owed(); await R.past((tx) => tx`update pay.fee_charges set paid_at = paid_at - interval '2 hours', created_at = created_at - interval '2 hours' where charge_id = ${n.chargeId}`); const back = mock.forget(n.chargeId); await R.run(n); s = await last(n); assert.equal(s.stopReason, 'not_received');
  await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null`; await tx`update pay.book_runs set status = 'done', finished_at = coalesce(finished_at, now()), day = day - 2000 - (select count(*) from pay.book_runs)::int where day > current_date - 900`; }); const books = createBooks({ worker: w.worker, pay: R.pay, hour: 0, take: async () => 'decided' });
  for (let i = 0; i < 40; i++) { await books.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); if ((await R.one(w.owner`select status from pay.book_runs where day > current_date - 900`))?.status === 'done') break; }
  k = await check(s.id, {}, same({ transactions: async () => ({ rows: [], total: 1, unread: 0 }) })); assert.equal(k.unread, 1); assert.notEqual((await post(`/money/sends/${s.id}/never-came`, { check: k.id })).status, 200); assert.equal((await last(n)).stopReason, 'not_received');
  k = await check(s.id); assert.equal((await post(`/money/sends/${s.id}/never-came`, { check: k.id })).status, 200); back();
});

/* ---------- a part by hand ---------- */
T('90 to go back, 30 of it went by hand: its number makes two of it, and the 60 that is left goes once two have said yes; 90 in all', async () => {
  for (const heard of [false, true]) {
    const b = await ninety(); await R.cancel(b); if (heard) await w.worker`select pay.plan_refunds()`; const id = await byHand(b, 3000, { heard }); await R.run(b); const s = await last(b); assert.deepEqual([s.stopReason, Number(s.amount)], ['mismatch', 9000]);
    const k = await check(s.id, { number: id }); assert.deepEqual([k.outcome, k.part.back, k.part.left], ['part', 3000, 6000]); assert.deepEqual(await rows(b), [['cancelled', null, 9000], ['succeeded', null, 3000], ['needs_approval', null, 6000]]); const [, done, left] = await R.sends(b);
    assert.deepEqual([k.part.send, left.id, done.providerRefundId, done.authorisedVia, left.needsPeople], [left.id, left.id, id, 'outside', 'split']); assert.ok([done, left].every((x) => x.debtId === s.debtId && x.splitOf === s.id && x.feeRefundId === s.feeRefundId));
    const f = (await mine(b)).feeRefund; assert.deepEqual([f.amount, f.sent, f.sent + f.going + f.held], [9000, 3000, 9000]); await R.whole(); await finish(b); assert.equal(await R.out(b.chargeId), 3000, 'nobody has said yes'); const [log] = await R.history(b, 'payment.refund_split'); assert.deepEqual([log.actorUserId, log.after.back, log.after.left], [a.id, 3000, 6000]);
    const cap = async () => Number((await R.one(w.owner`select auto_amount as n from pay.refund_days where mode = 'mock' and day = pay.today()`))?.n ?? 0), was = await cap(); await approved(left.id); await finish(b); await all90(b); assert.equal(await cap(), was, 'none of it is in the cap of the day: people said yes'); assert.deepEqual((await R.told(b)).map((m) => Number(m.payload.amount)).sort(), [3000, 6000]);
    assert.equal((await check(done.id, { number: id })).error, 'not_waiting');
  }
});
T('one number after another until all of it is found; a number twice, or more than is left, changes nothing', async () => {
  const b = await ninety(); await R.cancel(b); const ids = []; for (const n of [3000, 2000, 4000]) ids.push(await byHand(b, n)); await R.run(b); let s = await last(b); assert.equal((await check(s.id, { number: ids[0] })).outcome, 'part'); s = await last(b); assert.deepEqual([s.status, s.stopReason, Number(s.amount)], ['needs_approval', 'mismatch', 6000], 'the others are seen at once');
  assert.notEqual(await yes(s.id, a), 'ready'); for (const [number, no] of [[ids[0], 'used'], ['rf-nobody-1', 'not_this']]) assert.equal((await check(s.id, { number })).outcome, no); assert.equal((await check(s.id, { number: ids[2] })).outcome, 'part'); s = await last(b); assert.deepEqual([s.stopReason, Number(s.amount)], ['mismatch', 2000]);
  assert.equal((await check(s.id, { number: ids[2] })).outcome, 'amount', 'more than is left'); assert.equal((await check(s.id, { number: ids[1] })).outcome, 'found'); assert.equal((await R.sends(b)).filter((x) => !['succeeded', 'cancelled'].includes(x.status)).length, 0); await finish(b); await all90(b); assert.equal(R.asked(b).filter((r) => r.body.amount === 9000).length, 0);
  const c = await ninety(); await R.cancel(c); const [x, y] = [await byHand(c, 5000), await byHand(c, 4000)]; await R.run(c); assert.equal((await check((await last(c)).id, { number: x })).outcome, 'part'); assert.equal((await check((await last(c)).id, { number: y })).outcome, 'found'); await finish(c); await all90(c);
});
T('another is found by hand after two said yes to what is left: it stops again, and still 90 in all', async () => {
  const b = await ninety(); await R.cancel(b); const id = await byHand(b, 3000); await R.run(b); assert.equal((await check((await last(b)).id, { number: id })).outcome, 'part'); await approved((await last(b)).id); const more = await byHand(b, 1000); await finish(b); let s = await last(b); assert.deepEqual([s.stopReason, Number(s.amount), await R.out(b.chargeId)], ['mismatch', 6000, 4000]);
  assert.equal((await check(s.id, { number: more })).outcome, 'part'); s = await last(b); assert.equal(Number(s.amount), 5000); assert.equal(s.status, 'needs_approval', 'another amount than they said yes to'); await approved(s.id); await finish(b); await all90(b);
});
T('not of one that was sent already, or of another payment, or not done, or more than ours: said why, and nothing changes', async () => {
  const b = await ninety(); await R.cancel(b); mock.trouble('before', { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 13); await R.run(b); await R.run(b); const id = await byHand(b, 3000); const s = await last(b); assert.equal(s.status, 'unknown'); assert.equal((await check(s.id, { number: id })).outcome, 'amount'); assert.equal((await R.sends(b)).length, 1);
  const d = await ninety(), c = await R.owed(); await R.cancel(d); const theirs = await byHand(c, 1000); await byHand(d, 3000); await R.run(d); const t = await last(d); assert.equal((await check(t.id, { number: theirs })).outcome, 'not_this'); await R.pay.refund({ chargeId: d.chargeId, amount: 1000, refundId: randomUUID(), key: randomUUID() }); assert.equal((await check(t.id, { number: mock.refundsOf(d.chargeId).find((r) => r.status === 'PENDING').refundId })).outcome, 'not_done');
  await R.past((tx) => tx`update pay.fee_refund_sends set amount = 2000 where id = ${t.id}`); const [n] = mock.refundsOf(d.chargeId); assert.equal((await check(t.id, { number: n.refundId })).outcome, 'amount'); assert.equal((await R.sends(d)).length, 1); await R.past((tx) => tx`update pay.fee_refund_sends set amount = 9000 where id = ${t.id}`);
  for (const on of [w.sql, w.worker]) await assert.rejects(on`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, split_of, reason, amount) values (${t.provider}, ${t.mode}, ${t.feeChargeId}, ${t.bookingId}, ${t.feeRefundId}, ${t.id}, ${t.reason}, 1000)`, /permission denied/); await assert.rejects(w.sql`select * from pay.refund_part_found(${t.id}, 1000)`, /permission denied/);
  await assert.rejects(w.owner`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, split_of, reason, amount) values (${t.provider}, ${t.mode}, ${t.feeChargeId}, ${t.bookingId}, ${t.feeRefundId}, ${t.id}, ${t.reason}, 1000)`, /refund_split/, 'of one that is still waiting');
});
T('what is left has no answer, and then a person says that it did not go: the part that went by hand is no reason to doubt it; only what is left goes again', async () => {
  const b = await ninety(); await R.cancel(b); const id = await byHand(b, 3000); await R.run(b); await check((await last(b)).id, { number: id }); await approved((await last(b)).id); await R.run(b, R.runnerWith({ pay: same({ refund: async () => { throw new Error('no answer'); } }) })); await R.hoursLater(b, 13); await R.run(b); await R.run(b); const s = await last(b); assert.equal(s.status, 'unknown');
  const k = await check(s.id), r = await post(`/money/sends/${s.id}/not-refunded`, { check: k.id }); assert.equal(r.status, 200, r.text); await yes(r.json.send, b2); await finish(b); await all90(b);
});
T('outside the rules: the part that went by hand is found before or after all of it is owed; 90 in all', async () => {
  for (const [first, agreed] of [[true, true], [true, false], [false, true], [false, false]]) {
    const b = await ninety(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.past((tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`); const r = await post(`/money/bookings/${b.ref}/refund`, { amount: 3000 }); assert.equal(r.status, 200, r.text); const send = r.json.sends[0].id; if (agreed) assert.equal(await yes(send, b2), 'ready');
    const id = await byHand(b, 3000, { heard: true }), what = `${first ? 'before' : 'after'}, ${agreed ? 'agreed' : 'not agreed'}`; assert.equal((await last(b)).stopReason, 'mismatch', what); if (first) assert.equal((await check(send, { number: id })).outcome, 'found', what);
    await R.past((tx) => tx`update booking.bookings set status = 'confirmed', no_show_at = null where id = ${b.id}`); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = 'x', cancel_fee = 0 where id = ${b.id}`; await finish(b);
    if (!first) { const s = await last(b); assert.deepEqual([s.stopReason, Number(s.amount)], ['mismatch', 9000], what); assert.equal((await check(s.id, { number: id })).outcome, 'part', what); await approved((await last(b)).id); await finish(b); } await all90(b);
  }
});
T('a part of one outside the rules: the traveller sees what went back, and what is left only once it is agreed', async () => {
  const b = await ninety(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b); const r = await post(`/money/bookings/${b.ref}/refund`, { amount: 5000 }), send = r.json.sends[0].id, id = await byHand(b, 2000, { heard: true }); assert.equal((await mine(b)).feeGiven, undefined);
  assert.equal((await check(send, { number: id })).outcome, 'part'); let g = (await mine(b)).feeGiven; assert.deepEqual([g.amount, g.sent], [2000, 2000]); const s = await last(b); assert.deepEqual([...new Set((await R.sends(b)).map((x) => x.debtId))], [send], 'one debt, whatever it is split into'); assert.equal(s.needsPeople, 'off_rule'); await approved(s.id); g = (await mine(b)).feeGiven; assert.deepEqual([g.amount, g.sent, g.going], [5000, 2000, 3000]); await finish(b); assert.equal(await R.out(b.chargeId), 5000); await R.whole();
});
T('the difference of new dates, and one that the team transfers: what is left stays what it was', async () => {
  const b = await R.paid({}, { extra: at(5) }), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q; assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200); const id = await byHand(b, 2000); await R.run(b);
  assert.equal((await check((await last(b)).id, { number: id })).outcome, 'part'); const [, x, y] = await R.sends(b); assert.ok(x.partRefundId && x.partRefundId === y.partRefundId); await approved(y.id); await finish(b); assert.equal(await R.out(b.chargeId), 6000); assert.equal((await mine(b)).feePartRefunds[0].sent, 6000); await R.whole();
  const c = await ninety(); await R.paidDaysAgo(c, 61); await R.cancel(c); await R.run(c); assert.equal((await last(c)).status, 'manual'); const n = await byHand(c, 3000, { heard: true }); assert.deepEqual([(await last(c)).status, (await last(c)).stopReason], ['manual', 'mismatch']); assert.equal((await check((await last(c)).id, { number: n })).outcome, 'part'); const z = await last(c); assert.deepEqual([z.status, z.stopReason, Number(z.amount)], ['manual', 'over_days', 6000]); assert.equal((await R.one(w.owner`select pay.hand_state(${z.id}) as s`)).s, 'account');
  const v = (await mine(c)).feeRefund; assert.deepEqual([v.amount, v.sent, v.hand], [9000, 3000, 6000]); await finish(c); assert.equal(await R.out(c.chargeId), 3000, 'the provider is not asked for it'); await R.whole();
});
T('one the provider will not take back, which the team transfers though it is not old: what is left is theirs too', async () => {
  const b = await ninety(); await R.cancel(b); await w.worker`select pay.plan_refunds()`; const { id } = await last(b); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'manual', stop_reason = 'cannot', cannot_at = now(), cannot_by = ${a.id}, manual_at = now() where id = ${id}`); const number = await byHand(b, 3000, { heard: true }); assert.equal((await check(id, { number })).outcome, 'part');
  const s = await last(b); assert.deepEqual([s.status, s.stopReason, Number(s.amount), s.cannotBy], ['manual', 'cannot', 6000, a.id]); await finish(b); assert.equal(await R.out(b.chargeId), 3000); await R.whole();
});
T('the database splits only what is stopped for it at that moment, whatever was so when the provider was asked', async () => {
  const b = await ninety(); await R.cancel(b); await w.worker`select pay.plan_refunds()`; const s = await last(b), [k] = await w.owner`insert into pay.money_checks (send_id, number, reason, created_by) values (${s.id}, 're_made-up-1', 'ตรวจกับผู้ให้บริการแล้ว', ${a.id}) returning id`, split = async () => (await w.worker`select outcome from pay.refund_part_found(${k.id}, 3000)`)[0].outcome;
  assert.equal(await split(), 'changed'); assert.equal((await R.sends(b)).length, 1); await R.past((tx) => tx`update pay.fee_refund_sends set stop_reason = 'mismatch', needs_people = 'close' where id = ${s.id}`); assert.equal(await split(), 'changed'); await R.past((tx) => tx`update pay.fee_refund_sends set needs_people = null, status = 'cancelled', finished_at = now() where id = ${s.id}`); assert.equal(await split(), 'changed');
  await R.past((tx) => tx`update pay.fee_refund_sends set status = 'planned', stop_reason = null, finished_at = null where id = ${s.id}`); await w.owner`update pay.money_checks set status = 'done', result = '{}', outcome = 'changed', checked_at = now() where id = ${k.id}`; await finish(b); await all90(b);
});
T('the same number put in twice at once is one part', async () => {
  for (let i = 0; i < 4; i++) { const b = await ninety(); await R.cancel(b); const id = await byHand(b, 3000); await R.run(b); const s = await last(b), asks = await Promise.all([1, 2].map(() => post(`/money/sends/${s.id}/check`, { number: id }))); assert.ok(asks.every((r) => r.status === 202)); const runners = [R.runner, R.runnerWith({})]; await Promise.all(runners.map((r) => r.runOnce())); await R.runner.runOnce();
    const said = await Promise.all(asks.map(async (r) => (await w.adm(`/money/checks/${r.json.check}`, { token: a.token })).json.outcome)); assert.equal(said.filter((o) => o === 'part').length, 1, said.join()); assert.deepEqual((await rows(b)).map((r) => r[2]), [9000, 3000, 6000]); await R.whole(); }
});

/* ---------- outside the rules, failed, and gone back after all ---------- */
/** paid 90 and not picked up; n given outside the rules and sent; we are told that it failed; then all 90 is owed and planned. The provider still has it on its way → its number there */
const failedThenOwed = async (b, n = 3000) => {
  await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.past((tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`); const had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)), r = await post(`/money/bookings/${b.ref}/refund`, { amount: n }), id = r.json.sends[0].id; assert.equal(await yes(id, b2), 'ready');
  await R.run(b); const theirs = mock.refundsOf(b.chargeId).find((x) => !had.has(x.refundId)); assert.ok(theirs); await R.send(mock.sign('refund.failed', JSON.stringify({ ...theirs, status: 'FAILED', failureCode: 'RE_PROCESSING_FAILED' }))); await R.past((tx) => tx`update pay.fee_refund_sends set lease_until = now() + interval '1 hour' where booking_id = ${b.id}`); await R.runner.runOnce();
  const x = (await R.sends(b)).find((s) => s.id === id); assert.equal(x.status, 'failed'); await R.past((tx) => tx`update booking.bookings set status = 'confirmed', no_show_at = null where id = ${b.id}`); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = 'x', cancel_fee = 0 where id = ${b.id}`;
  await w.worker`select pay.plan_refunds()`; await R.past((tx) => tx`update pay.fee_refund_sends set lease_until = now() + interval '1 hour' where booking_id = ${b.id} and status = 'planned'`); const full = (await R.sends(b)).find((s) => s.feeRefundId && s.status === 'planned'); assert.equal(Number(full.amount), 9000); return { id, number: theirs.refundId, full: full.id };
};
const itWent = async (o, heard) => { mock.finishRefund(o.number); if (heard) { await R.hear(); await R.runner.runOnce(); } else mock.take(); };
const now = (id) => R.one(w.owner`select * from pay.fee_refund_sends where id = ${id}`);
/** the number is put in, the rest is approved: 90 in all, and it is all of the one refund that is owed */
const settled = async (b, o, full = o.full) => { const k = await check(full, { number: o.number }); assert.deepEqual([k.outcome, k.part.back, k.part.left], ['part', 3000, 6000]); const x = await now(o.id), left = await now(k.part.send); assert.deepEqual([x.status, x.feeRefundId, (await now(full)).status], ['succeeded', left.feeRefundId, 'cancelled']); return left; };
T('given outside the rules and failed, all of it owed since, and then it went back after all: what is owed in full stops before it is sent, told of it or not; 90 in all', async () => {
  for (const heard of [true, false]) { const b = await ninety(), o = await failedThenOwed(b); await itWent(o, heard); await R.run(b); const f = await now(o.full); assert.deepEqual([f.status, f.stopReason], ['planned', 'mismatch'], `heard ${heard}`); assert.equal(R.asked(b).filter((r) => r.body.amount === 9000).length, 0);
    const left = await settled(b, o); await finish(b); assert.equal(await R.out(b.chargeId), 3000); await approved(left.id); await finish(b); await all90(b); }
});
T('the same once the provider has refused all of it, or the team is to transfer it', async () => {
  const b = await ninety(), o = await failedThenOwed(b); mock.finishRefund(o.number); const kept = mock.take(), hides = same({ transactions: async (x) => { const p = await R.pay.transactions(x), rows = p.rows.filter((r) => r.type !== 'REFUND'); return { ...p, rows, total: p.total - (p.rows.length - rows.length) }; } });
  for (let i = 0; i < 6; i++) { await R.clear(); await R.run(b, R.runnerWith({ pay: hides })); } const f = (await R.sends(b)).filter((s) => s.feeRefundId).at(-1); assert.ok(['failed_three', 'cannot'].includes(f.stopReason), f.stopReason); assert.equal(await R.out(b.chargeId), 3000); await R.clear(); for (const m of kept) await R.send(m); await R.runner.runOnce(); assert.equal((await now(f.id)).stopReason, 'mismatch');
  const left = await settled(b, o, f.id); await approved(left.id); await finish(b); await all90(b);
  const c = await ninety(), q = await failedThenOwed(c); await R.paidDaysAgo(c, 61); await R.run(c); assert.equal((await now(q.full)).status, 'manual'); await itWent(q, true); assert.deepEqual([(await now(q.full)).status, (await now(q.full)).stopReason], ['manual', 'mismatch'], 'nobody transfers 90'); const rest = await settled(c, q); assert.deepEqual([rest.status, rest.stopReason, Number(rest.amount)], ['manual', 'over_days', 6000]);
  const v = (await mine(c)).feeRefund; assert.deepEqual([v.amount, v.sent, v.hand], [9000, 3000, 6000]); await finish(c); assert.equal(await R.out(c.chargeId), 3000); await R.whole();
});
T('all of it was given outside the rules: its number is the whole refund', async () => {
  const b = await ninety(), o = await failedThenOwed(b, 9000); await itWent(o, true); assert.equal((await now(o.full)).stopReason, 'mismatch'); assert.equal((await check(o.full, { number: o.number })).outcome, 'found'); assert.deepEqual([(await now(o.full)).status, (await now(o.id)).status], ['cancelled', 'succeeded']); await finish(b); await all90(b);
});
T('the difference of new dates of the same payment is owed as well: it does not stop for it', async () => {
  const b = await R.paid({}, { extra: at(5) }), cap = await w.set('money.refund_day_cap', 0); try {
    const { totalAmount, due, freeEnds, refund, keep } = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json; assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200); await R.run(b); const [part] = await R.sends(b); assert.deepEqual([part.status, Number(part.amount)], ['needs_approval', 6000]);
    const o = await failedThenOwed(b); await itWent(o, true); assert.deepEqual([(await now(part.id)).status, (await now(part.id)).stopReason, (await now(o.full)).stopReason], ['needs_approval', null, 'mismatch']); await approved(part.id); await finish(b); assert.equal((await now(part.id)).status, 'succeeded', 'looked at before it went, and sent');
    const left = await settled(b, o); await approved(left.id); await finish(b);
  } finally { await w.set('money.refund_day_cap', cap); } assert.equal(await R.out(b.chargeId), 15000); const z = await mine(b); assert.deepEqual([z.feeRefund.sent, z.feePartRefunds[0].sent], [9000, 6000]); await R.whole();
});
T('the email of what was sent says what is still to come, in both languages; and the one of the last of it says nothing more', async () => {
  const b = await ninety(); await R.cancel(b); const id = await byHand(b, 3000); await R.run(b); assert.equal((await check((await last(b)).id, { number: id })).outcome, 'part'); await R.run(b);
  const say = (m, lang) => render(m.eventType, { ...m.payload, lang }, { siteUrl: 'https://example.test' }).text, one = (await R.told(b)).at(-1); assert.deepEqual([Number(one.payload.amount), Number(one.payload.rest)], [3000, 6000]); assert.match(say(one, 'th'), /฿30 [\s\S]*ยังเหลืออีก ฿60/); assert.match(say(one, 'en'), /฿30 [\s\S]*฿60 is still to come/);
  await approved((await last(b)).id); await finish(b); await R.run(b); const end = (await R.told(b)).at(-1); assert.notEqual(end.payload, one.payload); assert.deepEqual([Number(end.payload.amount), end.payload.rest], [6000, undefined]); for (const lang of ['th', 'en']) assert.doesNotMatch(say(end, lang), /เหลือ|to come|undefined/);
});
