/* A row that the provider had in its books and has not any more (KickRent spec 3.15; 0164, pay/books.js), with the pretend Beam. It is asked for by its number; gone for
   good, it is said which one, once, and the rounds go on being whole: what they find of other payments, let go and allow is as ever. No refund is sent by any of it. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createBooks } from '../pay/books.js';
import { PayError } from '../pay/errors.js';
import { SKIP } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, a, ago = 0;
const asleep = () => R.past((tx) => tx`delete from pay.provider_transactions where mode = 'mock'`);   // what a test before this one had in its list is not in this one's
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); await R.past((tx) => tx`delete from core.platform_owner`); await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`);
  a = await w.newUser('gone'); await w.owner`insert into core.platform_staff (user_id, role) values (${a.id}, 'admin')`; await w.adminFor(a.id, 30); });
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id = ${a.id}`; await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await R.foreign(); await asleep(); await R.past((tx) => tx`delete from pay.book_diffs`); await R.past((tx) => tx`delete from pay.team_alerts`); await R.past((tx) => tx`update pay.fee_charges set mode = 'playground' where mode = 'mock'`.then(() => tx`update pay.fee_refund_sends set mode = 'playground' where mode = 'mock'`)); await fn(); });

const same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over }), noSuch = () => { throw new PayError('refused', 'NOT_FOUND_ERROR', { command: 'read', status: 404 }); }, silent = async () => { throw new PayError('retry', 'timeout', { command: 'read' }); };
/** the provider without these rows · keep: it says that there are as many as before all the same */
const without = (out, { keep = false, ...over } = {}, pay = R.pay) => same({ transactions: async (o) => { const p = await pay.transactions(o), rows = p.rows.filter((r) => !out(r)); return { ...p, rows, total: keep ? p.total : p.total - (p.rows.length - rows.length) }; }, ...over });
/** a day's round, to its end. The one before is of a day of long ago */
const round = async (pay = R.pay) => {
  ago++; const d = `19${40 + Math.floor(ago / 28)}-03-${String(1 + (ago % 28)).padStart(2, '0')}`; await R.past((tx) => tx`update pay.book_runs set day = ${d}, status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where day = pay.today() and mode = 'mock'`);
  const books = createBooks({ worker: w.worker, pay, take: async () => 'decided', hour: 0 }), at = () => R.one(w.owner`select id, status, unread, pass from pay.book_runs where mode = 'mock' and day = pay.today()`); for (let i = 0; i < 14; i++) { await books.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null where mode = 'mock'`); if ((await at())?.status === 'done') break; }
  const r = await at(); await books.step(); assert.equal(r.status, 'done'); return r;   // once more: what the round lets go
};
const old = (...all) => R.past(async (tx) => { const ids = all.map((b) => b.chargeId); await tx`update pay.fee_charges set paid_at = paid_at - interval '3 hours', created_at = created_at - interval '3 hours' where charge_id = any(${ids})`; await tx`update pay.fee_refund_sends s set finished_at = s.finished_at - interval '3 hours' from pay.fee_charges c where c.id = s.fee_charge_id and s.finished_at is not null and c.charge_id = any(${ids})`; });
const open = async () => (await w.owner`select kind, about, type, ours::int as ours from pay.book_diffs where resolved_at is null order by about`).map((d) => ({ ...d })), told = async () => (await w.owner`select what, booking_ref, amount::int as amount from pay.team_alerts where kind = 'books' order by created_at`).map((x) => [x.what, x.bookingRef, x.amount]);
const rowsGone = async () => (await w.owner`select transaction_id as id from pay.provider_transactions where mode = 'mock' and gone_at is not null order by 1`).map((r) => r.id), paid = async (over) => { const b = await R.paid({}, over); await old(b); return b; }, last = async (b) => (await R.sends(b)).at(-1);
const whole = async () => { const r = await round(); assert.equal(r.unread, 0); return r; };

/* ---------- asked for by its number ---------- */
T('a payment that is gone for good: said once and which one it is, and every round after it is whole', async () => {
  const [c, b] = [await paid(), await paid()]; await whole(); assert.deepEqual(await open(), []);   // c: one before it, for the oldest of a list may drop out of it (0156)
  mock.forget(b.chargeId); for (let i = 0; i < 3; i++) { const r = await round(); assert.equal(r.unread, 0, `round ${i + 1}`); assert.deepEqual(await open(), [{ kind: 'not_there', about: b.chargeId, type: 'PAYMENT', ours: 3000 }]); }
  assert.deepEqual(await rowsGone(), [b.chargeId]); assert.deepEqual(await told(), [['not_there_used', b.ref, 3000]]); assert.equal(await R.state(b), 'confirmed', 'the booking is as it was'); assert.equal(await R.state(c), 'confirmed');
});
T('a refund that is gone for good, and the payment it was of is there', async () => {
  const b = await paid(); await R.cancel(b); await R.run(b); await R.end(b); await R.run(b); await old(b); const { providerRefundId: id } = await last(b); await whole(); const lost = without((r) => r.transactionId === id, { readRefund: async (x) => (x === id ? noSuch() : R.pay.readRefund(x)) });
  for (let i = 0; i < 2; i++) { assert.equal((await round(lost)).unread, 0); assert.deepEqual((await open()).map((d) => [d.kind, d.about, d.type]), [['not_there', id, 'REFUND']]); } assert.deepEqual(await rowsGone(), [id]); assert.deepEqual(await R.states(b), ['succeeded']); assert.equal(R.asked(b).length, 1, 'nothing is sent again');
});
T('it is there by its number, or the provider does not say: missing as before, and nothing is said of any payment', async () => {
  const b = await paid(); await whole(); const hidden = (r) => r.transactionId === b.chargeId; for (const [what, over] of [['there', {}], ['no answer', { readCharge: silent }]]) { const r = await round(without(hidden, over)); assert.ok(r.unread === 1 && r.pass > 1, what); assert.deepEqual((await open()).map((d) => d.kind), ['unread'], what); assert.deepEqual(await rowsGone(), []); }
  /* rounds that stayed so before this was there, too: the next one that gets an answer is whole */
  mock.forget(b.chargeId); assert.equal((await round()).unread, 0); assert.deepEqual((await open()).map((d) => [d.kind, d.about]), [['not_there', b.chargeId]]);
});
T('no answer to three of them: the others wait for the next round, and none is taken for gone', async () => {
  const all = []; for (let i = 0; i < 5; i++) all.push(await paid()); await whole(); let asked = 0; const ids = all.map((b) => b.chargeId), r = await round(without((x) => ids.includes(x.transactionId), { readCharge: async () => { asked++; return silent(); } })); assert.deepEqual([asked, r.unread, await rowsGone()], [3, 5, []]);
});
T('gone, and there again: no longer gone, what was said of it is over, and it is missed again if it goes', async () => {
  const b = await paid(); await whole(); const back = mock.forget(b.chargeId); await round(); assert.deepEqual(await rowsGone(), [b.chargeId]); back(); await whole(); assert.deepEqual([await rowsGone(), await open()], [[], []]); mock.forget(b.chargeId); await round(); assert.deepEqual(await rowsGone(), [b.chargeId]);
});

/* ---------- not to be concluded from ---------- */
T('fewer rows than the provider says there are: none of them is gone, though it has no such number', async () => {
  const b = await paid(); await whole(); const r = await round(without((x) => x.transactionId === b.chargeId, { keep: true, readCharge: noSuch })); assert.ok(r.unread >= 1); assert.deepEqual([await rowsGone(), (await open()).map((d) => d.kind)], [[], ['unread']]);
});
T('twenty at once are asked for; twenty-one are trouble of the provider’s, and nobody is asked', async () => {
  const b = await paid(), ids = Array.from({ length: 21 }, () => `ch_${randomBytes(10).toString('hex')}`), rows = ids.map((transactionId) => ({ transactionId, type: 'PAYMENT', gross: 100, fee: 3, vat: 0, net: 97, reference: null, linkId: null, at: new Date() })); let asked = 0;
  const having = (n) => same({ transactions: async (o) => { const p = await R.pay.transactions(o), more = o.offset ? [] : rows.slice(0, n); return { ...p, rows: [...p.rows, ...more], total: p.total + n }; }, readCharge: async (id) => { if (!ids.includes(id)) return R.pay.readCharge(id); asked++; return noSuch(); } });
  assert.equal((await round(having(21))).unread, 0); assert.equal(b.kind, 'booking'); let r = await round(having(0)); assert.deepEqual([r.unread, asked, await rowsGone()], [21, 0, []]); r = await round(having(1)); assert.deepEqual([r.unread, asked], [0, 20]); assert.equal((await rowsGone()).length, 20);
});

/* ---------- a dispute has no number to ask by ---------- */
T('a dispute that is not shown any more: missing for a day, gone the next, told of with its booking; what we know of the dispute stays for a person', async () => {
  const b = await paid(); mock.chargeback(b.chargeId); await whole(); const state = () => R.one(w.owner`select c.charged_back_at is not null as back, c.disputes, (select array_agg(d.status order by d.id) from pay.disputes d where d.fee_charge_id = c.id) as said from pay.fee_charges c where c.charge_id = ${b.chargeId}`), was = await state(); assert.equal(was.back, true); assert.deepEqual(was.said, ['open']);
  const hidden = without((r) => r.type === 'CHARGEBACK' && r.transactionId === b.chargeId); let r = await round(hidden); assert.deepEqual([r.unread, await rowsGone(), (await open()).map((d) => d.kind)], [1, [], ['unread']]); r = await round(hidden); assert.deepEqual([r.unread, await rowsGone()], [0, [b.chargeId]]); assert.deepEqual(await open(), [{ kind: 'not_there', about: `${b.chargeId}:CHARGEBACK`, type: 'CHARGEBACK', ours: 3000 }]);
  assert.ok((await told()).some((x) => x[0] === 'not_there' && x[1] === b.ref && x[2] === 3000)); await round(hidden); assert.equal((await told()).filter((x) => x[0] === 'not_there').length, 1, 'once'); assert.deepEqual(await state(), was);
  await whole(); assert.deepEqual([await rowsGone(), await open()], [[], []], 'shown again');
});
T('what is said of a dispute that is gone is over after thirty days, and not said again; of a payment it stays until somebody has seen to it', async () => {
  const [b, c] = [await paid(), await paid()]; mock.chargeback(b.chargeId); await whole(); mock.forget(c.chargeId); const hidden = without((r) => r.type === 'CHARGEBACK' && r.transactionId === b.chargeId); await round(hidden); await round(hidden); const both = [`${b.chargeId}:CHARGEBACK`, c.chargeId].sort(), about = async () => (await open()).map((d) => d.about).sort(); assert.deepEqual(await about(), both); const was = (await told()).length;
  const later = (days) => R.past((tx) => tx`update pay.provider_transactions set gone_at = now() - make_interval(days => ${days}) where mode = 'mock' and gone_at is not null`); await later(29); assert.equal((await round(hidden)).unread, 0); assert.deepEqual(await about(), both); await later(31); for (let i = 0; i < 2; i++) { assert.equal((await round(hidden)).unread, 0); assert.deepEqual(await about(), [c.chargeId]); }
  assert.equal((await told()).length, was, 'nobody is told again'); assert.deepEqual((await w.owner`select d.status from pay.disputes d join pay.fee_charges x on x.id = d.fee_charge_id where x.charge_id = ${b.chargeId}`).map((d) => d.status), ['open']);
});
T('missing one day, shown the next and missing again: not two in a row', async () => {
  const b = await paid(); mock.chargeback(b.chargeId); await whole(); const hidden = without((r) => r.type === 'CHARGEBACK' && r.transactionId === b.chargeId); await round(hidden); await whole(); const r = await round(hidden); assert.deepEqual([r.unread, await rowsGone()], [1, []]);
});

/* ---------- the other payments ---------- */
T('with one gone for good, the rounds do for the others what they always did: say that one is not there, let go the refund of one that is, and allow one that never came to be closed', async () => {
  const [b, c, d] = [await paid(), await paid(), await paid()]; await whole(); mock.forget(b.chargeId);
  for (const x of [c, d]) { await R.cancel(x); x.back = mock.forget(x.chargeId); await R.run(x); assert.equal((await last(x)).stopReason, 'not_received'); } await round(); assert.deepEqual((await open()).map((x) => x.about), [b, c, d].map((x) => x.chargeId).sort());
  c.back(); assert.equal((await round()).unread, 0); assert.equal((await last(c)).stopReason, null, 'let go'); assert.equal((await last(d)).stopReason, 'not_received');
  const id = (await last(d)).id, ask = await w.adm(`/money/sends/${id}/check`, { method: 'POST', token: a.token, body: { reason: 'ตรวจกับผู้ให้บริการแล้ว' } }); assert.equal(ask.status, 202, ask.text); await R.runner.runOnce(); const r = await w.adm(`/money/sends/${id}/never-came`, { method: 'POST', token: a.token, body: { reason: 'ผู้ให้บริการยืนยันว่าไม่มีรายการนี้', check: ask.json.check } }); assert.equal(r.status, 200, r.text);
  await R.run(c); await R.end(c); await R.run(c); assert.deepEqual([await R.out(c.chargeId), await R.out(d.chargeId)], [3000, 0]);
});
T('only the worker writes it down, and only of a round that is being matched', async () => {
  const r = await whole(); for (const f of [(on) => on`select pay.books_gone(${r.id})`, (on) => on`select * from pay.books_absent(${r.id})`]) await assert.rejects(f(w.sql), /permission denied/); for (const q of [(on) => on`update pay.provider_transactions set gone_at = now()`, (on) => on`select pay.books_lost_rows(${r.id}, 1)`]) await assert.rejects(q(w.worker), /permission denied/); assert.equal((await R.one(w.worker`select pay.books_gone(${r.id}) as n`)).n, null);
});
