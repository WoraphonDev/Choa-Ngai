/* A refund that is split because a part of it had gone back by hand (KickRent spec 3.15; 0163, 0168), and the parts are of the same amount: what is left is money of its own.
   Whatever becomes of its transfer, the traveller has the 120 that was owed, once, and nothing is left waiting. With the pretend Beam; 120 paid 61 days ago. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { createStorage } from '../lib/storage.js';
import { createRefunds } from '../pay/refunds.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, dir, a, b2, slip;
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'equal-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); slip = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
  const admin = async () => { const u = await w.newUser('equal'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin(); await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
});
after(async () => { if (SKIP) return; await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

const adm = (path, body = {}, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { reason: 'ตรวจกับผู้ให้บริการแล้ว', ...body } }), ok = (r) => { assert.equal(r.status, 200, r.text); return r; }, last = async (b) => (await R.sends(b)).at(-1), state = async (b) => (await R.one(w.owner`select pay.hand_state(${(await last(b)).id}) as s`)).s;
const account = (b) => R.one(w.owner`select * from pay.payout_accounts where booking_id = ${b.id} order by created_at desc limit 1`), at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' });
/** given back by hand on the provider's own page, heard of, and its number put in: a part of what waits */
const part = async (b, amount) => {
  const had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)); await R.pay.refund({ chargeId: b.chargeId, amount, refundId: randomUUID(), key: randomUUID() }); const number = mock.refundsOf(b.chargeId).find((r) => !had.has(r.refundId)).refundId; mock.finishRefund(number); await R.hear(); await R.runner.runOnce();
  const s = await last(b); assert.equal(s.stopReason, 'mismatch'); const k = await adm(`/money/sends/${s.id}/check`, { number }); assert.equal(k.status, 202, k.text); await R.runner.runOnce(); assert.equal((await w.adm(`/money/checks/${k.json.check}`, { token: a.token })).json.outcome, 'part'); return number;
};
/** 120 for the team to transfer, split into so many parts of the same amount: all but the last went back at the provider */
const SPLITS = { halves: [6000], thirds: [4000, 4000] }, left = { halves: 6000, thirds: 4000 };
const split = async (how) => { const b = await R.paid({}, { extra: at(4) }); await R.paidDaysAgo(b, 61); await R.cancel(b); await R.run(b); for (const n of SPLITS[how]) await part(b, n); const s = await last(b); assert.deepEqual([s.status, s.stopReason, Number(s.amount)], ['manual', 'over_days', left[how]]); return b; };
const ready = async (b, number = '731-4-82657-8') => {
  ok(await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number, accept: true })); await R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - interval '25 hours' where booking_id = ${b.id}`); await yes(b);
};
const yes = async (b) => { const { id } = await account(b), s = await last(b); for (const u of [a, b2]) ok(await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount), account: id }] }, u)); assert.equal(await state(b), 'transfer'); };
const open = async (b, who = a, body = {}) => { const { id } = await account(b); return R.answering(() => adm(`/money/payout-accounts/${id}/open`, body, who)); };
const done = async (b, { account: to, send, ...over } = {}, who = a) => {
  const s = send ?? await last(b), f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: s.id, amount: Number(s.amount) }], total: Number(s.amount), account: to ?? (await account(b)).id, bankRef: `T${randomUUID()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', ...over })); f.set('file', new File([slip, randomUUID()], 'slip.png', { type: 'image/png' }));
  const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${who.token}` }, body: f }), text = await x.text(); return { status: x.status, text, json: JSON.parse(text) };
};
const failed = async (b, transfer, to) => adm(`/money/transfers/${(await last(b)).id}/failed`, { account: to ?? (await account(b)).id, ...(transfer && { transfer }) }), openings = async (b) => (await w.adm('/money/transfers?opened=1', { token: a.token })).json.items.filter((x) => x.ref === b.ref);
/** the traveller has 120, once, by every count; nothing waits, and nobody is told that they have it twice */
const exact = async (b, what) => {
  const hand = Number((await R.one(w.owner`select coalesce(sum(t.amount), 0) as n from pay.hand_transfers t join pay.fee_refund_sends s on s.id = t.send_id where s.booking_id = ${b.id} and t.status = 'done' and t.bounced_at is null`)).n); assert.equal(await R.out(b.chargeId) + hand, 12000, what);
  const l = (await w.adm('/money/transfers', { token: a.token })).json; assert.deepEqual([l.twice, l.items].map((x) => x.filter((i) => i.ref === b.ref).length), [0, 0], what); const items = await R.items(b); assert.ok(items.every((i) => i.state === 'done'), what); assert.equal(items.reduce((n, i) => n + Number(i.amount), 0), 12000);
  const f = (await R.get(`/bookings/${b.ref}`, b.who)).json.booking.feeRefund; assert.deepEqual([f.amount, f.sent + f.handed, f.hand, f.held], [12000, 12000, 0, 0], what); assert.equal((await openings(b)).filter((x) => x.outcome === 'sent').every((x) => x.state === 'done'), true, what); await R.whole();
};
const each = async (fn) => { for (const how of Object.keys(SPLITS)) await fn(await split(how), how); };

T('what is left is transferred and written down: nothing is asked, it is over, and it cannot be opened or transferred again unasked', () => each(async (b, how) => {
  await ready(b); ok(await open(b)); ok(await done(b)); assert.equal((await last(b)).status, 'transferred'); await exact(b, how); assert.equal((await open(b)).json.error, 'open_after_yes'); assert.deepEqual((await done(b)).json.why, ['transferred']); await exact(b, how);
}));
T('the same with the part that went by hand in the day’s books', () => each(async (b, how) => {
  for (const s of (await R.sends(b)).filter((x) => x.status === 'succeeded')) await w.owner`insert into pay.provider_transactions (provider, mode, transaction_id, type, gross_amount, fee_amount, vat_amount, net_amount, reference_id, transaction_at) select 'beam', 'mock', ${s.providerRefundId}, 'REFUND', ${s.amount}, 0, 0, ${s.amount}, c.link_id, now() from pay.fee_charges c where c.id = ${s.feeChargeId}`;
  await ready(b); ok(await open(b)); ok(await done(b)); await exact(b, how);
}));
T('opened by one, and again by another: one transfers it, the other says that they did not', () => each(async (b, how) => {
  await ready(b); ok(await open(b)); assert.equal((await open(b, b2)).json.error, 'being_transferred'); ok(await open(b, b2, { again: true })); ok(await done(b)); ok(await adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`, {}, b2)); assert.deepEqual((await openings(b)).map((x) => x.state), ['done', 'done']); await exact(b, how);
}));
T('it comes back: that alone waits again, the list says that it came back, and another account is transferred to', () => each(async (b, how) => {
  await ready(b); ok(await open(b)); const r = ok(await done(b)); ok(await failed(b, r.json.transfer)); assert.equal(await state(b), 'account'); const [o] = await openings(b); assert.deepEqual([o.state, !!o.bounced], ['account', true]); assert.deepEqual((await R.sends(b)).filter((s) => s.status === 'manual').map((s) => Number(s.amount)), [left[how]]);
  await ready(b, '222-2-22222-2'); ok(await open(b)); ok(await done(b)); await exact(b, how);
}));
T('it does not go through, and another account is transferred to; or it had gone after all, and only that is asked about', () => each(async (b, how) => {
  await ready(b); ok(await open(b)); ok(await failed(b)); assert.deepEqual((await openings(b)).map((x) => [x.outcome, x.state]), [['failed', 'account']]); await ready(b, '222-2-22222-2'); ok(await open(b)); ok(await done(b)); await exact(b, how);
  const c = await split(how); await ready(c); ok(await open(c)); const { id } = await account(c); ok(await failed(c)); const r = await done(c, { account: id }); assert.deepEqual([r.json.error, r.json.why], ['confirm_needed', ['said_failed']]); ok(await done(c, { account: id, confirmed: r.json.why })); await exact(c, how);
}));
T('disputed after it was opened, and given back all the same: the one that takes its place stands for it, and the part that went by hand for neither', () => each(async (b, how) => {
  await ready(b); ok(await open(b)); ok(await adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`)); const s = await last(b); mock.chargeback(b.chargeId, 100); mock.take(); await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '11 minutes' where send_id = ${s.id}`); assert.equal((await open(b)).json.error, 'refund_stopped');
  const k = await adm(`/money/sends/${s.id}/check`); await R.runner.runOnce(); const r = ok(await adm(`/money/sends/${s.id}/refund-anyway`, { check: k.json.check })); ok(await adm('/approvals', { items: [{ id: r.json.send, amount: left[how] }] }, b2)); await R.run(b); const n = await last(b); assert.deepEqual([n.id, n.status, n.retryOf], [r.json.send, 'manual', s.id]);
  assert.deepEqual((await openings(b)).map((x) => x.state), ['approve'], 'the one opened is where the one in its place is'); await yes(b); ok(await done(b)); assert.equal((await last(b)).status, 'transferred'); await exact(b, how);
}));
T('sent through Beam, refused three times and moved to the team: Beam says that the first went after all, and it closes that one; or it is transferred, and then they do have it twice', async () => {
  const beam = async () => {
    const b = await R.paid({}, { extra: at(4) }); await R.cancel(b); await w.worker`select pay.plan_refunds()`; await part(b, 6000); const s = await last(b); ok(await adm('/approvals', { items: [{ id: s.id, amount: 6000 }] })); ok(await adm('/approvals', { items: [{ id: s.id, amount: 6000 }] }, b2));
    for (let i = 0; i < 6; i++) { await R.run(b); await R.end(b, false); await R.hear(); await R.runner.runOnce(); } for (const what of ['cannot', 'manual']) ok(await adm(`/money/sends/${(await last(b)).id}/${what}`)); return [b, (await R.sends(b)).find((x) => x.id === s.id)];
  }, says = (b, s) => createRefunds({ worker: w.worker, pay: R.pay }).hear({ id: null, resourceId: s.providerRefundId, resourceStatus: 'SUCCEEDED', sourceId: b.chargeId, amount: 6000, referenceId: s.id }, false), twice = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref).map((x) => Number(x.amount));
  const [b, s] = await beam(); await says(b, s); assert.deepEqual((await R.sends(b)).filter((x) => !['failed', 'cancelled'].includes(x.status)).map((x) => [x.status, Number(x.amount)]), [['succeeded', 6000], ['succeeded', 6000]]); assert.deepEqual(await twice(b), []); await R.whole();
  const [c, t] = await beam(); await ready(c); ok(await open(c)); const r = ok(await done(c)); await exact(c); await says(c, t); assert.deepEqual(await twice(c), [6000]); ok(await failed(c, r.json.transfer)); assert.deepEqual([await twice(c), (await R.sends(c)).filter((x) => x.status === 'succeeded').length, (await last(c)).status], [[], 2, 'cancelled'], 'it came back, and they have it from Beam'); await R.whole();
});
T('past the API: the function is for the back office alone, and says what stands for what', async () => {
  const b = await split('thirds'), all = await R.sends(b), of = async (id) => (await w.owner`select id from pay.stand_ins(${id})`).map((x) => x.id); for (const s of all) assert.deepEqual(await of(s.id), [s.id]); assert.equal(all.filter((s) => Number(s.amount) === 4000).length, 3); for (const on of [w.sql, w.worker]) await assert.rejects(on`select * from pay.stand_ins(${all[0].id})`, /permission denied/);
});
