/* Refunds outside the rules (KickRent spec 3.15; 0153; server/admin/money.js, reports.js), with the pretend Beam: what the team gives one who has no right to it.
   Later owed in full, it adds up to what was paid; the traveller sees it once it is agreed, in one place; it can be called off; and the report counts it. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { createStorage } from '../lib/storage.js';
import { render } from '../messages.js';
import { SKIP } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, dir, a, b2, sup, slip;
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
before(async () => {
  if (SKIP) return;
  dir = mkdtempSync(join(tmpdir(), 'off-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); await R.past((tx) => tx`delete from core.platform_owner`);
  const team = async (role) => { const u = await w.newUser('off'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, ${role})`; if (role === 'admin') await w.adminFor(u.id, 30); return u; };
  a = await team('admin'); b2 = await team('admin'); sup = await team('support'); slip = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
});
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id, sup.id])}`; await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

const why = { reason: 'ลูกค้าป่วย มีใบรับรองแพทย์' }, adm = (path, body, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { ...why, ...body } }), code = (r, c) => assert.equal(r.json?.error, c, r.text);
/** paid 30 and not picked up: no right to it back */
const missed = async (how, over) => { const b = await R.paid(how, over); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.past((tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`); return b; };
/** asked for by a, who is the first of the two */
const ask = async (b, amount = 1000) => { const r = await adm(`/money/bookings/${b.ref}/refund`, { amount }); assert.equal(r.status, 200, r.text); return r.json.sends[0].id; };
const yes = async (id, who = b2) => { const [s] = await w.owner`select amount from pay.fee_refund_sends where id = ${id}`, r = await adm('/approvals', { items: [{ id, amount: Number(s.amount) }] }, who); assert.equal(r.status, 200, r.text); return r.json.items[0].status; };
const given = async (b, amount) => { const id = await ask(b, amount); assert.equal(await yes(id), 'ready'); return id; };
/** the no-show was a mistake, and then the team cancels: owed in full */
const owedNow = async (b) => { await R.past((tx) => tx`update booking.bookings set status = 'confirmed', no_show_at = null where id = ${b.id}`); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'platform', cancel_reason = 'x', cancel_fee = 0 where id = ${b.id}`; };
const settle = async (b, ok = true) => { for (let i = 0; i < 4; i++) { await R.run(b); await R.end(b, ok); await R.runner.runOnce(); } };
const mine = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking, plan = (b) => R.one(w.owner`select p.* from pay.fee_refund_plans p join booking.fee_refunds r on r.id = p.fee_refund_id where r.booking_id = ${b.id}`);
const sums = (x) => (x.sent ?? 0) + (x.going ?? 0) + (x.held ?? 0) + (x.hand ?? 0) + (x.handed ?? 0) + (x.pretend ?? 0);
const list = async () => (await w.adm('/refunds', { token: a.token })).json.items;

/* ---------- owed in full after all ---------- */
T('10 went back outside the rules, and then all of it is owed: the other 20 goes by itself, 30 in all, and page, list and email add up to it', async () => {
  const b = await missed(); await given(b); await settle(b); assert.equal(await R.out(b.chargeId), 1000); await owedNow(b); const early = (await mine(b)).feeRefund; assert.deepEqual([early.amount, early.sent, early.going, (await mine(b)).feeGiven], [3000, 1000, 2000, undefined], 'before it is planned too, and nothing else is said');
  await settle(b); assert.equal(await R.out(b.chargeId), 3000); assert.deepEqual([(await plan(b)).state, Number((await plan(b)).realAmount)], ['planned', 3000]); const z = await mine(b); assert.deepEqual([z.feeRefund.amount, z.feeRefund.sent, sums(z.feeRefund), z.feeGiven, z.feeMoney], [3000, 3000, 3000, undefined, undefined]);
  assert.deepEqual((await R.told(b)).map((m) => m.payload.amount).sort(), [1000, 2000]); assert.equal((await R.items(b)).reduce((n, i) => n + Number(i.amount), 0), 3000); await R.whole();
});
T('asked for or agreed and not sent yet: called off by itself and written down; what they paid goes back once', async () => {
  for (const agreed of [false, true]) { const b = await missed(), id = agreed ? await given(b) : await ask(b); await owedNow(b); await settle(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await R.sends(b)).find((s) => s.id === id).status, 'cancelled');
    const [log] = await w.owner`select * from sys.audit_log where action = 'payment.off_rule_over' and entity_id = ${id}`; assert.deepEqual([log.after.status, Number(log.after.amount)], ['cancelled', 1000]); assert.equal((await mine(b)).feeRefund.sent, 3000); await R.whole(); }
});
T('on its way as the rest is planned, and then it fails: it is sent again as any refund, with nobody asked; 30 in all, also when the split is in two halves', async () => {
  for (const n of [1000, 1500]) { const b = await missed(); await given(b, n); await R.run(b); assert.equal((await R.states(b))[0], 'sent'); await owedNow(b); await w.worker`select pay.plan_refunds()`; let z = (await mine(b)).feeRefund; assert.deepEqual([z.sent, z.going], [0, 3000]);
    await R.end(b, false); await R.runner.runOnce(); assert.equal(await R.out(b.chargeId), 0); assert.ok(!(await R.states(b)).some((s) => s.startsWith('needs_approval')), (await R.states(b)).join()); for (let i = 0; i < 3; i++) await settle(b); assert.equal(await R.out(b.chargeId), 3000); z = (await mine(b)).feeRefund; assert.deepEqual([z.sent, sums(z)], [3000, 3000]); await R.whole(); }
});
T('no answer to it as the rest is planned: neither lost nor sent twice', async () => {
  const b = await missed(); await given(b); mock.trouble('after', { on: 'refunds' }); await R.run(b); await owedNow(b); await settle(b); await settle(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal(sums((await mine(b)).feeRefund), 3000); await R.whole();
});
T('waiting for the team’s own transfer: it is a part of what is owed, and both are said', async () => {
  const b = await missed(), id = await given(b); await R.paidDaysAgo(b, 61); await R.run(b); await R.run(b); assert.equal((await R.states(b))[0], 'manual over_days'); await owedNow(b); await settle(b); const z = await mine(b); assert.deepEqual([z.feeRefund.hand, sums(z.feeRefund), z.payout.amount], [3000, 3000, 3000]); assert.equal(await R.out(b.chargeId), 0);
  const s = (await R.sends(b)).find((x) => x.id === id), r = await R.one(w.owner`select id from booking.fee_refunds where booking_id = ${b.id}`); assert.deepEqual([s.feeRefundId, s.debtId], [r.id, id]); await R.whole();
});
T('what does not add up for another reason still waits for a person, and nothing is called off', async () => {
  const b = await missed(), id = await ask(b); await owedNow(b); await R.past((tx) => tx`update booking.fee_refunds set amount = 3100 where booking_id = ${b.id}`); await R.run(b); assert.equal((await plan(b)).state, 'amount'); assert.equal((await R.sends(b)).find((s) => s.id === id).status, 'needs_approval'); assert.equal(await R.out(b.chargeId), 0);
  await R.past(async (tx) => { await tx`update booking.fee_refunds set amount = 3000 where booking_id = ${b.id}`; await tx`update pay.fee_refund_sends set status = 'cancelled', finished_at = now() where id = ${id}`; await tx`update pay.fee_charges set refund_amount = 0 where charge_id = ${b.chargeId}`; await tx`delete from pay.fee_refund_plans p using booking.fee_refunds r where r.id = p.fee_refund_id and r.booking_id = ${b.id}`; }); await settle(b); assert.equal(await R.out(b.chargeId), 3000);
});
T('some of it went back, and then what is owed does not add up: what is owed is said and nothing else, for as long as a person looks at it', async () => {
  const b = await missed(); await given(b); await settle(b); await owedNow(b); await R.past((tx) => tx`update booking.fee_refunds set amount = 3100 where booking_id = ${b.id}`); await R.run(b); assert.equal((await plan(b)).state, 'amount'); const z = await mine(b); assert.deepEqual([z.feeGiven, z.feeMoney, z.feeRefund.amount, z.feeRefund.held], [undefined, undefined, 3100, 3100]); assert.equal(await R.out(b.chargeId), 1000);
  await R.past(async (tx) => { await tx`update booking.fee_refunds set amount = 3000 where booking_id = ${b.id}`; await tx`delete from pay.fee_refund_plans p using booking.fee_refunds r where r.id = p.fee_refund_id and r.booking_id = ${b.id}`; }); await settle(b); assert.equal(await R.out(b.chargeId), 3000); await R.whole();
});
T('asked for, agreed, called off and owed in full, all at the same moment, over and over: 30 at the most, and what is owed is planned once', async () => {
  for (let i = 0; i < 8; i++) { const b = await missed(), id = await ask(b); await Promise.all([adm('/approvals', { items: [{ id, amount: 1000 }] }, b2), i % 2 ? adm(`/money/sends/${id}/withdraw`) : null, owedNow(b).then(() => w.worker`select pay.plan_refunds()`), R.run(b)]); await settle(b); await settle(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal(sums((await mine(b)).feeRefund), 3000); } await R.whole();
});
T('only the database moves it to what is owed: nobody else writes which debt a refund is of', async () => {
  const b = await missed(), id = await ask(b); for (const set of ['fee_refund_id = gen_random_uuid()', 'debt_id = gen_random_uuid()']) await assert.rejects(w.worker.unsafe(`update pay.fee_refund_sends set ${set} where id = '${id}'`), /permission denied|money_row_fixed/); for (const set of ['fee_refund_id = gen_random_uuid()', 'booking_id = null', 'debt_id = gen_random_uuid()']) await assert.rejects(w.owner.unsafe(`update pay.fee_refund_sends set ${set} where id = '${id}'`), /money_row_fixed/);
});

/* ---------- what the traveller sees ---------- */
T('until it is agreed the traveller sees nothing of it; then that the team gives 10 back, where it is, and in one place', async () => {
  const b = await missed(), id = await ask(b); let z = await mine(b); assert.deepEqual([z.feeGiven, z.feeMoney, z.feeRefund.amount], [undefined, undefined, 0]); await yes(id); z = await mine(b); assert.deepEqual([z.feeGiven.amount, z.feeGiven.going, z.feeMoney], [1000, 1000, undefined]);
  await settle(b); z = await mine(b); assert.deepEqual([z.feeGiven.sent, sums(z.feeGiven), z.feeMoney, z.feeRefund.amount], [1000, 1000, undefined, 0]); const [m] = await R.told(b); for (const lang of ['th', 'en']) { const t = render(m.eventType, { ...m.payload, lang }, SITE).text; assert.match(t, /฿10/); assert.doesNotMatch(t, /เต็มจำนวน|in full|full amount|ไม่คืนค่าจอง/); }
  const shop = await w.shopApi(b.shop, `/bookings/${b.ref}`); assert.doesNotMatch(shop.text, /feeGiven/); assert.equal((await R.get(`/bookings/${b.ref}`, await R.person())).status, 404); await R.whole();
});
T('paid 61 days ago: no account is asked for before it is agreed, and they may close their account here meanwhile; agreed, it is asked for', async () => {
  const b = await missed(); await R.paidDaysAgo(b, 61); const id = await ask(b); await R.run(b); await R.run(b); assert.equal((await R.one(w.worker`select pay.refund_too_old(${id}) as n`)).n, 0); assert.deepEqual([await R.states(b), (await mine(b)).payout], [['needs_approval'], undefined]); assert.equal(Number((await R.one(w.worker`select pay.payout_waiting(${b.who.id}) as n`)).n), 0); assert.equal((await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_payout_ask').length, 0);
  await yes(id); await R.run(b); await R.run(b); const z = await mine(b); assert.deepEqual([z.payout.state, z.payout.amount, z.feeGiven.hand, z.feeGiven.amount], ['account', 1000, 1000, 1000]);
});

/* ---------- called off ---------- */
T('any admin calls it off before the money goes, and says why: nothing goes, it is in the history, and it may be asked for again', async () => {
  for (const agreed of [false, true]) { const b = await missed(), id = agreed ? await given(b) : await ask(b), off = (body, who = b2) => adm(`/money/sends/${id}/withdraw`, body, who); assert.equal((await off({ reason: '' })).status, 422); code(await off({}, sup), 'admin_only'); const r = await off({ reason: 'ไม่เข้าเงื่อนไขที่ตกลงกัน' }); assert.deepEqual([r.status, r.json.status], [200, 'cancelled'], r.text);
    await settle(b); assert.equal(await R.out(b.chargeId), 0); assert.equal((await mine(b)).feeGiven, undefined); const log = (await R.history(b, 'payment.decided')).find((l) => l.after.what === 'off_rule_withdrawn'); assert.deepEqual([log.actorUserId, log.reason], [b2.id, 'ไม่เข้าเงื่อนไขที่ตกลงกัน']); code(await off({}), 'not_waiting');
    assert.ok(!(await list()).some((x) => x.id === id)); await given(b, 2000); await settle(b); assert.equal(await R.out(b.chargeId), 2000); await R.whole(); }
});
T('one the team transfers itself: among its transfers it is said what it is given back for, and that it may be called off; another refund may not', async () => {
  const b = await missed(), id = await given(b); await R.paidDaysAgo(b, 61); await R.run(b); await R.run(b); assert.equal((await R.states(b))[0], 'manual over_days'); const o = await R.owed(); await R.paidDaysAgo(o, 61); await R.run(o); await R.run(o);
  const all = async () => (await w.adm('/money/transfers?limit=5000', { token: a.token })).json.items, of = async (x) => (await all()).find((i) => i.ref === x.ref); const [x, y] = [await of(b), await of(o)]; assert.deepEqual([x.send, x.because, x.canWithdraw], [id, 'off_rule', true]); assert.equal(y.canWithdraw, false); assert.notEqual(y.because, 'off_rule');
  assert.equal((await adm(`/money/sends/${id}/withdraw`)).status, 200); assert.equal(await of(b), undefined); assert.equal((await adm(`/money/sends/${y.send}/withdraw`)).json.error, 'not_waiting');
});
T('not once it was sent, nor what is not outside the rules; at the same moment as it is sent: one or the other', async () => {
  const b = await missed(), id = await given(b); await R.run(b); code(await adm(`/money/sends/${id}/withdraw`), 'not_waiting'); await settle(b); code(await adm(`/money/sends/${id}/withdraw`), 'not_waiting'); const o = await R.owed(); await w.worker`select pay.plan_refunds()`; code(await adm(`/money/sends/${(await R.sends(o))[0].id}/withdraw`), 'not_waiting');
  for (let i = 0; i < 8; i++) { const x = await missed(), y = await given(x), [r] = await Promise.all([adm(`/money/sends/${y}/withdraw`), R.run(x)]); await settle(x); assert.equal(await R.out(x.chargeId), r.status === 200 ? 0 : 1000, r.text); }
});

/* ---------- the report ---------- */
const report = async () => { await new Promise((ok) => { setTimeout(ok, 5); }); /* it counts up to its own millisecond, and what was just written may be of the same one */ const r = await w.adm('/reports?range=3', { token: a.token }); assert.equal(r.status, 200, r.text); return r.json; }, B = (n) => Math.round(n * 100);
/** by how much the months grew since: [[collected, refunds, pulled] …], this month last */
const grew = async (was) => { const now = await report(); for (const k of ['collected', 'refunds', 'net']) assert.equal(B(now.months.reduce((n, m) => n + m.fees[k], 0)), B(now.totals.fees[k]), k); return now.months.map((m, i) => ['collected', 'refunds', 'pulled'].map((k) => B((m.fees[k] ?? 0) - (was.months[i].fees[k] ?? 0)))); };
const monthAgo = (q) => R.past((tx) => q(tx, tx`date_trunc('month', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok' - interval '10 days'`));
T('the report: what was given outside the rules counts the day it went; owed in full later, only the rest is added, and the month before stays as it was', async () => {
  const was = await report(), b = await missed(), id = await given(b); assert.deepEqual((await grew(was)).at(-1), [3000, 0, 0], 'not before it went'); await settle(b); assert.deepEqual((await grew(was)).at(-1), [3000, 1000, 0]);
  await monthAgo((tx, at) => tx`update pay.fee_refund_sends set finished_at = ${at} where id = ${id}`); assert.deepEqual((await grew(was)).slice(-2), [[0, 1000, 0], [3000, 0, 0]]); await owedNow(b); await settle(b); assert.deepEqual((await grew(was)).slice(-2), [[0, 1000, 0], [3000, 2000, 0]]);
});
T('the report: agreed, and owed in full before it went: 30, once', async () => { const was = await report(), b = await missed(); await given(b); await R.run(b); await owedNow(b); await settle(b); assert.deepEqual((await grew(was)).at(-1), [3000, 3000, 0]);
  await monthAgo((tx, at) => tx`update booking.fee_refunds set created_at = ${at} where booking_id = ${b.id}`); assert.deepEqual((await grew(was)).slice(-2), [[0, 3000, 0], [3000, 0, 0]], 'the day it was owed, wherever the money was by then'); });
T('the report: a bank took it back: the day we heard, said apart; the same money is not counted twice, but what truly went out twice is', async () => {
  const dispute = async (b, n = 3000) => { const c = await R.one(w.owner`select id from pay.fee_charges where charge_id = ${b.chargeId}`); assert.equal((await w.worker`select pay.note_dispute(${c.id}, ${`${b.chargeId}|2026-01-01T00:00:00.000Z|${n}`}) as x`)[0].x, true); return c.id; };
  let was = await report(); const kept = await missed(); await dispute(kept); assert.deepEqual((await grew(was)).at(-1), [3000, 3000, 3000]); was = await report(); const owed = await R.paid(); await R.cancel(owed); await w.worker`select pay.plan_refunds()`; await dispute(owed); assert.deepEqual((await grew(was)).at(-1), [3000, 3000, 0], 'owed and never sent: the bank did it');
  was = await report(); const sent = await R.owed(); await settle(sent); await dispute(sent); assert.deepEqual((await grew(was)).at(-1), [3000, 6000, 3000], 'sent back, and taken as well'); was = await report(); const half = await missed(); await dispute(half, 1000); await dispute(half, 9000); assert.deepEqual((await grew(was)).at(-1), [3000, 3000, 3000], 'never more than was paid');
  was = await report(); const old = await missed(), id = await dispute(old); await monthAgo((tx, at) => tx`update pay.charge_disputes set heard_at = ${at} where fee_charge_id = ${id}`); assert.deepEqual((await grew(was)).slice(-2), [[0, 3000, 3000], [3000, 0, 0]]); await owedNow(old); await R.run(old); assert.deepEqual((await grew(was)).slice(-2), [[0, 3000, 3000], [3000, 0, 0]], 'owed after the bank took it: the same 30');
});
T('the report: paid twice, and the second given back: never counted as collected, so not as given back, also once a bank takes the first', async () => {
  const was = await report(), b = await missed(), c = await R.one(w.owner`select * from pay.fee_charges where charge_id = ${b.chargeId}`), extra = `${b.chargeId}x`; await R.past(async (tx) => { const [x] = await tx`insert into pay.fee_charges (provider, mode, link_id, target_id, charge_id, amount, method, paid_at, outcome, outcome_reason, decided_at, refund_amount) values (${c.provider}, ${c.mode}, ${c.linkId}, ${c.targetId}, ${extra}, 3000, 'CARD', now(), 'refund', 'duplicate', now(), 3000) returning id`, [{ id }] = await tx`select uuidv7() as id`;
    await tx`insert into pay.fee_refund_sends (id, provider, mode, fee_charge_id, booking_id, reason, amount, status, authorised_via, authorised_at, cap_day, first_sent_at, finished_at, provider_refund_id, debt_id, told_at) values (${id}, ${c.provider}, ${c.mode}, ${x.id}, ${b.id}, 'duplicate', 3000, 'succeeded', 'cap', now(), current_date, now(), date_trunc('month', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok' - interval '10 days', ${`re_dup${Date.now()}`}, ${id}, now())`; });
  assert.deepEqual((await grew(was)).slice(-2), [[0, 0, 0], [3000, 0, 0]]); await w.worker`select pay.note_dispute(${c.id}, ${`${b.chargeId}|2026-01-01T00:00:00.000Z|3000`})`; assert.deepEqual((await grew(was)).slice(-2), [[0, 0, 0], [3000, 3000, 3000]], 'the month before does not change');
});
T('the report: the team’s own transfer outside the rules counts when it is written down, and back again when it returns', async () => {
  const was = await report(), b = await missed(), id = await given(b); await R.paidDaysAgo(b, 61); await R.run(b); await R.run(b); assert.equal((await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true })).status, 200); await R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - interval '25 hours' where booking_id = ${b.id}`);
  const acc = await R.one(w.owner`select id from pay.payout_accounts where booking_id = ${b.id}`); for (const u of [a, b2]) assert.equal((await adm('/approvals', { items: [{ id, amount: 1000, account: acc.id }] }, u)).status, 200); assert.equal((await R.answering(() => adm(`/money/payout-accounts/${acc.id}/open`))).status, 200); const f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: id, amount: 1000 }], total: 1000, account: acc.id, bankRef: `OFF${Date.now()}`, at: new Date().toISOString(), ...why })); f.set('file', new File([slip], 's.png', { type: 'image/png' }));
  const r = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }); assert.equal(r.status, 200, await r.text()); assert.deepEqual((await grew(was)).at(-1), [3000, 1000, 0]); await monthAgo((tx, at) => tx`update pay.hand_transfers set created_at = ${at} where send_id = ${id}`);
  assert.equal((await adm(`/money/transfers/${id}/failed`, { account: acc.id, transfer: (await R.one(w.owner`select batch_id as id from pay.hand_transfers where send_id = ${id}`)).id })).status, 200); assert.deepEqual((await grew(was)).slice(-2), [[0, 1000, 0], [3000, -1000, 0]]); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'cancelled', finished_at = now() where id = ${id}`);
});
