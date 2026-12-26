/* A payment the customer took back through their bank (A-0714; 0127, pay/disputes.js): known at once when the provider says so and by the next round of the books when it
   does not, whatever has become of our refund; one matter however it is heard of; a person decides, and nothing more goes back. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { createBooks } from '../pay/books.js';
import { settle } from '../pay/settle.js';
import { SKIP } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, a, ta, sup;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); a = await w.newUser('dispute'); sup = await w.newUser('dispute'); await w.owner`insert into core.platform_staff (user_id, role) values (${a.id}, 'admin'), (${sup.id}, 'support')`; await w.adminFor(a.id, 30); ta = a.token; });
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, sup.id])}`; await R.close(); });
/* the day's round has nothing to say between tests, and what they left is told of */
const quiet = async () => { await R.past(async (tx) => { await tx`update pay.team_alerts set sent_at = clock_timestamp() - interval '2 hours' where sent_at is null or sent_at > clock_timestamp() - interval '2 hours'`; }); };
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); mock.take(); await quiet(); await fn(); });
/** the books of a day of their own, read through to the end */
const round = async () => { await R.foreign(); await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null`; await tx`delete from pay.book_diffs`; await tx`delete from pay.book_runs`; }); const x = createBooks({ worker: w.worker, pay: R.pay, hour: 0, take: (c) => settle({ worker: w.worker, pay: R.pay, env: R.env }, c) }); for (let i = 0; i < 40; i++) { await x.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); if ((await w.owner`select 1 from pay.book_runs where status = 'done'`).length) return; } assert.fail('the round does not end'); };
const heard = async () => { await R.hear(); await R.runner.runOnce(); }, rows = (b) => w.owner`select d.* from pay.disputes d join pay.fee_charges c on c.id = d.fee_charge_id where c.charge_id = ${b.chargeId} order by d.happened_at`;
const page = async () => (await w.adm('/refunds', { token: ta })).json, item = async (b) => (await page()).disputes.filter((d) => d.ref === b.ref), alerts = () => w.owner`select kind, what, booking_ref as ref from pay.team_alerts where kind in ('dispute', 'books') and created_at > clock_timestamp() - interval '1 minute' and sent_at is distinct from null and sent_at > clock_timestamp() - interval '1 hour'`;
const of = async (b) => (await alerts()).filter((x) => x.ref === b.ref).map((x) => x.what), history = async (b) => w.owner`select after from sys.audit_log where action = 'payment.disputed' and entity_type = 'pay.fee_charges' and entity_id = (select id::text from pay.fee_charges where charge_id = ${b.chargeId})`;
const done = (id, body = { reason: 'ส่งหลักฐานการคืนให้ธนาคารแล้ว' }, token = ta) => w.adm(`/money/disputes/${id}/done`, { method: 'POST', token, body });
const refunded = async () => { const b = await R.owed(); await R.run(b); await R.end(b); await R.run(b); mock.take(); assert.deepEqual(await R.states(b), ['succeeded']); return b; };

T('after it went back: known as soon as the provider says so, with when, how much and what went back; in the history, told to every admin; nothing more goes, and the traveller is not blocked', async () => {
  const b = await refunded(), was = (await page()).totals, from = (await w.owner`select clock_timestamp() as t`)[0].t; mock.chargeback(b.chargeId, 2000, { tell: true }); await heard();
  const [d, ...more] = await item(b); assert.equal(more.length, 0); assert.deepEqual([d.amount, d.payment, d.refunded, d.going, d.heardBy, d.refundWaits, d.can], [2000, 3000, 3000, 0, 'message', false, ['done']]); assert.ok(new Date(d.heardAt) >= from && d.happenedAt && d.shop);
  const [{ after: h }, ...twice] = await history(b); assert.equal(twice.length, 0); assert.deepEqual([h.amount, h.payment, h.refunded, h.returned, h.booking], [2000, 3000, 3000, 3000, b.ref]); assert.ok(h.heard); assert.deepEqual(await of(b), ['after_refund']);
  const mails = await w.owner`select payload from sys.outbox where event_type = 'email.staff_money_alert' and created_at >= ${from} and payload->>'kind' = 'dispute'`, admins = await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null`; assert.deepEqual(mails.map((m) => m.payload.to).sort(), admins.map((x) => x.email).sort()); assert.match(render('email.staff_money_alert', mails[0].payload, { siteUrl: 'https://example.test' }).text, new RegExp(`${b.ref.replace(/\./g, '\\.')}`));
  assert.deepEqual((await page()).totals, was, 'no baht counted twice'); await R.whole(); await R.run(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await R.get(`/bookings/${b.ref}`, b.who)).status, 200); assert.equal((await w.owner`select 1 from core.customer_blocks where user_id = ${b.who.id}`).length, 0);
});
T('no message comes: the day’s books find it, with the same outcome; heard of both ways, in any order, or many times at once: one row, one telling', async () => {
  const says = async (b) => { const [d] = await item(b); return [d.amount, d.refunded, d.can, await of(b), (await history(b)).length, (await rows(b)).length]; }, whole = [3000, 3000, ['done'], ['after_refund'], 1, 1];
  const quietly = await refunded(); mock.chargeback(quietly.chargeId); await round(); await R.runner.runOnce(); assert.deepEqual(await says(quietly), whole); await round(); assert.deepEqual(await says(quietly), whole);
  await quiet(); const first = await refunded(); mock.chargeback(first.chargeId, null, { tell: true }); await heard(); await round(); await R.runner.runOnce(); assert.deepEqual(await says(first), whole);
  await quiet(); const later = await refunded(); mock.chargeback(later.chargeId, null, { tell: true }); await round(); await R.runner.runOnce(); await R.hear({ twice: true }); await R.runner.runOnce(); assert.deepEqual(await says(later), whole);
  await quiet(); const both = await refunded(); mock.chargeback(both.chargeId, null, { tell: true }); await R.hear({ twice: true, shuffle: true }); await Promise.all([round(), R.runner.runOnce(), R.runnerWith().runOnce(), R.runnerWith().runOnce()]); await R.runner.runOnce(); assert.deepEqual(await says(both), whole);
});
T('while it is on its way: told of, and the one on its way is followed to its end; before it was sent: stopped, and decided there', async () => {
  const b = await R.owed(); await R.run(b); assert.deepEqual(await R.states(b), ['sent']); mock.chargeback(b.chargeId, null, { tell: true }); await heard(); let [d] = await item(b); assert.deepEqual([d.refunded, d.going, d.can], [0, 3000, ['done']]); assert.deepEqual(await of(b), ['after_refund']);
  await R.end(b); await R.run(b); [d] = await item(b); assert.deepEqual([d.refunded, d.going], [3000, 0]); assert.deepEqual(await R.states(b), ['succeeded']);
  await quiet(); const cap = await w.set('money.refund_day_cap', 0); let x; try { x = await R.owed(); await R.runner.runOnce(); } finally { await w.set('money.refund_day_cap', cap); } mock.chargeback(x.chargeId, null, { tell: true }); await heard(); [d] = await item(x);
  assert.deepEqual([d.refundWaits, d.can, d.refunded], [true, [], 0]); assert.deepEqual(await R.where(x), ['stuck disputed 3000']); assert.deepEqual(await of(x), ['before_refund']); assert.equal((await done(d.id)).json.error, 'refund_waits'); const [s] = await R.sends(x);
  const k = await w.adm(`/money/sends/${s.id}/check`, { method: 'POST', token: ta, body: { reason: 'ถามผู้ให้บริการ' } }); await R.runner.runOnce(); assert.equal((await w.adm(`/money/sends/${s.id}/close`, { method: 'POST', token: ta, body: { check: k.json.check, reason: 'ธนาคารคืนให้แล้ว' } })).json.status, 'closed'); assert.deepEqual(await item(x), [], 'decided with the refund'); await R.whole();
});
T('found just before the refund is sent, then told of: still one', async () => {
  const b = await R.paid(); mock.chargeback(b.chargeId, null, { tell: true }); await R.cancel(b); await R.run(b); await R.run(b); assert.deepEqual(await R.states(b), ['planned disputed']); const [r] = await rows(b); assert.equal(r.heardBy, 'look'); await heard(); await round(); await R.runner.runOnce(); assert.deepEqual([(await rows(b)).length, await of(b)], [1, ['before_refund']]); assert.equal(R.asked(b).length, 0);
});
T('used for a booking that goes on: told of, the booking stays as it is; taken back a second time is another matter', async () => {
  const b = await R.paid(); mock.chargeback(b.chargeId, 1000, { tell: true }); await heard(); assert.equal(await R.state(b), 'confirmed'); assert.deepEqual((await item(b)).map((d) => [d.amount, d.refunded, d.can]), [[1000, 0, ['done']]]); assert.deepEqual(await of(b), ['disputed']);
  mock.advance(1000); mock.chargeback(b.chargeId, 500, { tell: true }); await heard(); assert.deepEqual((await item(b)).map((d) => d.amount).sort(), [1000, 500]);
});
T('of no payment of ours: told of all the same, once; matched later, it is the same matter', async () => {
  const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(), n = Date.now().toString(36), send = async () => { const m = mock.sign('transaction.created', JSON.stringify({ transactionId: `ch_no${n}`, merchantId: mock.settings.merchantId, referenceId: '', transactionType: 'CHARGEBACK', chargeSource: 'API', sourceId: '', currency: 'THB', grossAmount: 4200, feeAmount: 0, vatAmount: 0, netAmount: 4200, createdAt: at, transactionTime: at })); await R.send(m); };
  await send(); await R.runner.runOnce(); await send(); await R.runner.runOnce(); const all = (await page()).disputes.filter((d) => d.amount === 4200 && d.ref === null); assert.equal(all.length, 1); assert.deepEqual([all[0].payment, all[0].refunded, all[0].can], [null, 0, ['done']]); assert.equal((await alerts()).filter((x) => x.what === 'unknown_payment').length, 1);
  const b = await refunded(), c = await R.one(w.owner`select id from pay.fee_charges where charge_id = ${b.chargeId}`), [{ mark }] = await w.owner`select mark from pay.disputes where id = ${all[0].id}`; await quiet(); assert.equal((await w.worker`select pay.hear_dispute('beam', 'mock', ${c.id}, ${mark}, 'books') as r`)[0].r, false); await R.runner.runOnce(); assert.deepEqual((await item(b)).map((d) => d.id), [all[0].id]); assert.deepEqual(await of(b), [], 'told of once');
});
T('seen to by an admin with a reason, once, and in the history; not by support, not without a reason, and not straight in the table', async () => {
  const b = await refunded(); mock.chargeback(b.chargeId, null, { tell: true }); await heard(); const [d] = await item(b); assert.equal((await done(d.id, undefined, sup.token)).json.error, 'admin_only'); assert.equal((await done(d.id, { reason: ' ' })).status, 422);
  const got = await Promise.all([done(d.id), done(d.id)]); assert.deepEqual(got.map((r) => r.json.error ?? 'done').sort(), ['done', 'not_waiting']); assert.deepEqual(await item(b), []); const [r] = await rows(b); assert.deepEqual([r.status, r.decidedBy, r.decidedReason], ['decided', a.id, 'ส่งหลักฐานการคืนให้ธนาคารแล้ว']); assert.equal((await w.owner`select 1 from sys.audit_log where action = 'payment.decided' and entity_id = ${d.id}`).length, 1);
  await round(); await R.runner.runOnce(); assert.deepEqual(await item(b), [], 'the books do not bring it back'); assert.equal(await R.out(b.chargeId), 3000);
  for (const db of [w.worker, w.sql]) { await assert.rejects(db`update pay.disputes set status = 'open' where id = ${d.id}`, /permission denied/); await assert.rejects(db`insert into pay.disputes (provider, mode, mark, transaction_id, amount, happened_at, heard_by) values ('beam', 'mock', 'x', 'xxxx', 1, now(), 'books')`, /permission denied/); }
  await assert.rejects(w.sql`select 1 from pay.disputes`, /permission denied/); await assert.rejects(w.owner`delete from pay.disputes where id = ${d.id}`, /money_row_kept/); await assert.rejects(w.owner`update pay.disputes set amount = 1 where id = ${d.id}`, /money_row_fixed/);
});
