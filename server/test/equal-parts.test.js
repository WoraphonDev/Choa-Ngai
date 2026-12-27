/* A refund that is split because a part of it had gone back by hand (KickRent spec 3.15; 0163, 0168), and the parts are of the same amount: what is left is money of its own.
   Whatever becomes of its transfer, the traveller has the 120 that was owed, once, and nothing is left waiting. And a refund outside the rules that is a part of the full one
   (0153): gone through after all once the full one is transferred, they have that much beyond it, and no more. With the pretend Beam; 120 paid 61 days ago. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createStorage } from '../lib/storage.js';
import { createRefunds } from '../pay/refunds.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, dir, a, b2;
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'equal-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
  const admin = async () => { const u = await w.newUser('equal'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin(); await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
});
after(async () => { if (SKIP) return; await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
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
  const s = send ?? await last(b), f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: s.id, amount: Number(s.amount) }], total: Number(s.amount), account: to ?? (await account(b)).id, bankRef: `T${randomUUID()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', ...over })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' }));
  const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${who.token}` }, body: f }), text = await x.text(); return { status: x.status, text, json: JSON.parse(text) };
};
const failed = async (b, transfer, to) => adm(`/money/transfers/${(await last(b)).id}/failed`, { account: to ?? (await account(b)).id, ...(transfer && { transfer }) }), openings = async (b) => (await w.adm('/money/transfers?opened=1', { token: a.token })).json.items.filter((x) => x.ref === b.ref);
/** the traveller has 120, once, by every count; nothing waits, and nobody is told that they have it twice */
const exact = async (b, what) => {
  const hand = Number((await R.one(w.owner`select coalesce(sum(t.amount), 0) as n from pay.hand_transfers t join pay.fee_refund_sends s on s.id = t.send_id where s.booking_id = ${b.id} and t.status = 'done' and t.bounced_at is null`)).n); assert.equal(await R.out(b.chargeId) + hand, 12000, what);
  const l = (await w.adm('/money/transfers', { token: a.token })).json; assert.deepEqual([l.twice, l.items].map((x) => x.filter((i) => i.ref === b.ref).length), [0, 0], what); const items = await R.items(b); assert.ok(items.every((i) => i.state === 'done'), what); assert.equal(items.reduce((n, i) => n + Number(i.amount), 0), 12000);
  const f = (await R.get(`/bookings/${b.ref}`, b.who)).json.booking.feeRefund; assert.deepEqual([f.amount, f.sent + f.handed, f.hand, f.held], [12000, 12000, 0, 0], what); const over = new Set((await R.sends(b)).filter((s) => s.status === 'cancelled').map((s) => s.id));   // one that was split since: its parts are what is done
  for (const x of (await openings(b)).filter((o) => o.outcome === 'sent')) assert.ok(x.state === 'done' || (x.state === 'cancelled' && over.has(x.send)), `${what} ${x.state}`); await R.whole();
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

/* ---------- a part of the full refund that went through late ---------- */
/** 120 paid and not picked up; so much given outside the rules, each refused as far as we hear; then all of it is owed, and the team is to transfer it → [the booking, what Beam has of them] */
const late = async (...amounts) => {
  const b = await R.paid({}, { extra: at(4) }), theirs = []; await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.past((tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`); const rest = () => R.past((tx) => tx`update pay.fee_refund_sends set lease_until = now() + interval '1 hour' where booking_id = ${b.id} and status = 'planned'`);
  for (const amount of amounts) {
    const had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)), id = ok(await adm(`/money/bookings/${b.ref}/refund`, { amount })).json.sends[0].id; ok(await adm('/approvals', { items: [{ id, amount }] }, b2)); await R.past((tx) => tx`update pay.fee_refund_sends set lease_until = null where id = ${id}`); await R.runner.runOnce();
    const r = mock.refundsOf(b.chargeId).find((x) => !had.has(x.refundId)); assert.ok(r); mock.finishRefund(r.refundId, false); await R.hear(); await R.runner.runOnce(); assert.equal((await R.sends(b)).find((s) => s.id === id).status, 'failed'); await rest(); theirs.push({ id, amount, number: r.refundId });
  }
  await R.past((tx) => tx`update booking.bookings set status = 'confirmed', no_show_at = null where id = ${b.id}`); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = 'x', cancel_fee = 0 where id = ${b.id}`; await R.paidDaysAgo(b, 61); for (let i = 0; i < 2; i++) await w.worker`select pay.plan_refunds()`.then(() => R.run(b));
  const s = await last(b); assert.deepEqual([s.status, Number(s.amount)], ['manual', 12000], `${s.stopReason}`); return [b, theirs];
};
/** it goes through after all, and we hear of it */
const goes = (x) => { mock.goesAfterAll(x.number); mock.take(); }, hears = (b, x, status = 'SUCCEEDED') => { goes(x); return hear1(b, x, status); }, hear1 = (b, x, status) => createRefunds({ worker: w.worker, pay: R.pay }).hear({ id: null, resourceId: x.number, resourceStatus: status, sourceId: b.chargeId, amount: x.amount, referenceId: x.id }, false);
/** opened when nothing of it was known: the answer of a moment ago was that it may go */
const opened = async (b) => { await ready(b); const s = await last(b); await R.past((tx) => tx`insert into pay.money_checks (send_id, reason, for_transfer, status, outcome, result, checked_at) values (${s.id}, 'ระบบถามก่อนเปิดเลขบัญชีไปโอน', true, 'done', 'clear', '{}', clock_timestamp())`); ok(await open(b)); };
const twice = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref), told = async (b) => (await w.owner`select amount from pay.team_alerts where booking_ref = ${b.ref} and what = 'refund_twice' order by created_at`).map((x) => Number(x.amount));
/** closed by the amount that is seen, or by this one */
const closes = async (b, id, amount) => adm(`/money/transfers/twice/${id}/done`, { amount: amount ?? Number((await twice(b))[0]?.amount ?? 1) });

T('the full one transferred, and then a part of it went through after all: they have that part beyond it, heard once or more; closed as any other', async () => {
  const [b, [x]] = await late(3000); await opened(b); const { transfer } = ok(await done(b)).json; assert.deepEqual(await twice(b), []); for (let i = 0; i < 3; i++) await hears(b, x); const [t, ...more] = await twice(b); assert.deepEqual([more.length, t.transfer, Number(t.amount), Number(t.transferred), t.refund, !!t.heardAt], [0, transfer, 3000, 12000, x.number, true]); assert.deepEqual(await told(b), [3000]);
  assert.equal((await last(b)).status, 'transferred'); ok(await closes(b, transfer)); assert.deepEqual(await twice(b), []); assert.equal((await closes(b, transfer)).json.error, 'not_waiting'); await hears(b, x); assert.deepEqual([await twice(b), await told(b)], [[], [3000]]); await R.whole();
  assert.equal((await R.one(w.owner`select after from sys.audit_log where action = 'payment.decided' and after ->> 'what' = 'twice_done' and entity_id = ${(await last(b)).id}`)).after.amount, 3000);
});
T('two parts, one after the other: 50 in all; and one that comes once the first was closed is said by itself', async () => {
  const [b, [x, y]] = await late(3000, 2000); await opened(b); const { transfer } = ok(await done(b)).json; await hears(b, x); await hears(b, y); await hears(b, x); assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [5000]); assert.deepEqual(await told(b), [3000, 2000]); ok(await closes(b, transfer)); assert.deepEqual(await twice(b), []);
  const [c, [p, q]] = await late(3000, 2000); await opened(c); const z = ok(await done(c)).json.transfer; await hears(c, p); ok(await closes(c, z)); await hears(c, q); assert.deepEqual((await twice(c)).map((t) => [Number(t.amount), t.refund]), [[2000, q.number]]); ok(await closes(c, z)); assert.deepEqual(await twice(c), []); await R.whole();
});
T('closed by the amount that was seen: another by now, and nothing is closed; the amount is always said', async () => {
  const [b, [x, y]] = await late(3000, 2000); await opened(b); const { transfer } = ok(await done(b)).json; await hears(b, x); const [seen] = await twice(b); await hears(b, y); for (const n of [Number(seen.amount), 2000, 12000]) assert.equal((await closes(b, transfer, n)).json.error, 'items_changed'); assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [5000]);
  for (const body of [{}, { amount: null }, { amount: '5000' }, { amount: 0 }, { amount: 50.5 }]) assert.equal((await adm(`/money/transfers/twice/${transfer}/done`, body)).status, 422); assert.equal((await adm(`/money/transfers/twice/${transfer}/done`, { amount: 5000, reason: '' })).status, 422); assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [5000]); ok(await closes(b, transfer, 5000)); assert.deepEqual(await twice(b), []); assert.equal((await closes(b, transfer, 5000)).json.error, 'not_waiting');
});
T('one more is heard of at the moment it is closed: whichever is first, what was not seen is not closed', async () => {
  const pause = () => new Promise((ok1) => { setTimeout(ok1, 150); }), start = async () => { const [b, [x, y]] = await late(3000, 2000); await opened(b); const { transfer } = ok(await done(b)).json; await hears(b, x); return [b, y, transfer]; };
  /* heard first, and not yet written for good */
  const [b, y, t] = await start(); let closing; await w.worker.begin(async (tx) => { assert.equal((await tx`select pay.refunded_after_all(${y.id}, ${y.number}, 'SUCCEEDED') as r`)[0].r, 'twice'); closing = closes(b, t, 3000); await pause(); }); assert.equal((await closing).json.error, 'items_changed'); assert.deepEqual((await twice(b)).map((z) => Number(z.amount)), [5000]);
  /* closed first */
  const [c, q, u] = await start(); let hearing; await db.begin(async (tx) => { await w.signedIn(tx, a.id); await tx`select pay.twice_done(${u}, 3000, 'ลูกค้าโอนคืนแล้ว')`; hearing = hears(c, q); await pause(); }); await hearing; assert.deepEqual((await twice(c)).map((z) => [Number(z.amount), z.refund]), [[2000, q.number]]); assert.deepEqual(await told(c), [3000, 2000]);
});
T('with all of the transfer beyond what was owed as well: both are counted, neither in place of the other', async () => {
  const [b, [x]] = await late(3000); await opened(b); const id = (await R.one(w.owner`select id from pay.fee_charges where charge_id = ${b.chargeId}`)).id; await w.worker`select pay.note_dispute(${id}, ${`${b.chargeId}|2026-01-01T00:00:00.000Z|12000`})`; const why = (await done(b)).json.why; assert.deepEqual(why, ['disputed']); const { transfer } = ok(await done(b, { confirmed: why })).json;
  assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [12000]); await hears(b, x); assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [15000]); ok(await closes(b, transfer)); assert.deepEqual(await twice(b), []);
});
T('heard while the number is open: asked about when it is written down, and it is that part beyond, not all of it', async () => {
  const [b, [x]] = await late(3000); await opened(b); await hears(b, x); assert.equal((await last(b)).stopReason, 'mismatch'); assert.deepEqual(await twice(b), []); const r = await done(b); assert.deepEqual([r.json.error, r.json.why], ['confirm_needed', ['refunded']]); ok(await done(b, { confirmed: r.json.why })); assert.deepEqual((await twice(b)).map((t) => [Number(t.amount), t.refund]), [[3000, x.number]]); assert.deepEqual(await told(b), [3000]); await R.whole();
});
T('the transfer comes back: they have the part alone, so the full one stops for its number, and only what is left is transferred: 120', async () => {
  const [b, [x]] = await late(3000); await opened(b); const { transfer } = ok(await done(b)).json; await hears(b, x); ok(await failed(b, transfer)); assert.deepEqual([await twice(b), (await last(b)).stopReason, await state(b)], [[], 'mismatch', 'held']);
  const k = await adm(`/money/sends/${(await last(b)).id}/check`, { number: x.number }); assert.equal(k.status, 202, k.text); await R.runner.runOnce(); assert.equal((await w.adm(`/money/checks/${k.json.check}`, { token: a.token })).json.outcome, 'part'); assert.equal(Number((await last(b)).amount), 9000); await ready(b, '222-2-22222-2'); ok(await open(b)); ok(await done(b)); await exact(b);
});
T('its message lost, and the day’s books say it: the same', async () => {
  const [b, [x]] = await late(3000); await opened(b); ok(await done(b)); goes(x); const [run] = await R.past((tx) => tx`insert into pay.book_runs (provider, mode, day, status, finished_at) values ('beam', 'mock', '1998-01-01', 'done', now()) returning id`), s = (await R.sends(b)).find((y) => y.id === x.id);
  await R.past((tx) => tx`insert into pay.book_diffs (provider, mode, kind, about, type, ours, theirs, fee_charge_id, send_id, last_run_id) values ('beam', 'mock', 'state', ${x.number}, 'REFUND', 3000, 3000, ${s.feeChargeId}, ${s.id}, ${run.id})`); for (let i = 0; i < 2; i++) await w.worker`select pay.close_refunded()`; assert.deepEqual((await twice(b)).map((t) => Number(t.amount)), [3000]); assert.deepEqual(await told(b), [3000]); await R.past((tx) => tx`update pay.book_diffs set resolved_at = now() where send_id = ${s.id}`);
});
T('past the API: there is no way to close it without the amount', async () => {
  assert.deepEqual((await w.owner`select pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'pay' and p.proname = 'twice_done'`).map((x) => x.args), ['p_transfer uuid, p_amount bigint, p_reason text']);
  const [b, [x]] = await late(3000); await opened(b); const { transfer } = ok(await done(b)).json; await hears(b, x); await assert.rejects(db.begin(async (tx) => { await w.signedIn(tx, a.id); await tx`select pay.twice_done(${transfer}, null, 'ลูกค้าโอนคืนแล้ว')`; }), /items_changed/); for (const on of [w.sql, w.worker]) await assert.rejects(on`select pay.twice_done(${transfer}, 3000, 'ลูกค้าโอนคืนแล้ว')`, /permission denied/); assert.equal((await twice(b)).length, 1);
});
T('past the API: nobody writes such a row, and none is taken away', async () => {
  for (const on of [w.sql, w.worker]) for (const q of [() => on`select * from pay.late_refunds`, () => on`update pay.late_refunds set amount = 1`]) await assert.rejects(q(), /permission denied/); await assert.rejects(w.owner`delete from pay.late_refunds`); await assert.rejects(w.owner`update pay.late_refunds set amount = 1 where id = (select id from pay.late_refunds limit 1)`, /money_row_fixed/);
});
