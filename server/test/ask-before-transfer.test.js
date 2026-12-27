/* The provider is asked before a bank account is opened to transfer a refund to, every time (KickRent spec 3.15; 0165; server/admin/transfers.js, pay/refunds.js), with
   the pretend Beam. What it says stops a refund for the reasons a sending stops for; no clear answer of the last ten minutes, no number. A fee of 120, paid 61 days ago. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ASKING } from '../admin/transfers.js';
import { createBooks } from '../pay/books.js';
import { planRefunds } from '../pay/refunds.js';
import { settle } from '../pay/settle.js';
import { createStorage } from '../lib/storage.js';
import { PayError } from '../pay/errors.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, dir, a, b2; const usual = { ...ASKING };
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'asked-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 2 }); ASKING.every = 20;
  const admin = async () => { const u = await w.newUser('asked'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin();
  await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`); await R.foreign(); await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`);
});
after(async () => { if (SKIP) return; Object.assign(ASKING, usual); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); ASKING.wait = usual.wait; await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

const at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' }), adm = (path, body = {}, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { reason: 'ตรวจชื่อและบัญชีแล้ว', ...body } }), last = async (b) => (await R.sends(b)).at(-1);
const account = (b) => R.one(w.owner`select * from pay.payout_accounts where booking_id = pay.payout_home(${b.id}) and replaced_at is null`), state = async (s) => (await R.one(w.owner`select pay.hand_state(${s.id}) as s`)).s;
/** its account given a day ago, and two admins have said yes to all that waits for it */
const given = async (b) => { const r = await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true }); assert.equal(r.status, 200, r.text); await older(b); }, older = (b) => R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - interval '25 hours' where booking_id = ${b.id}`);
const ready = async (b) => {
  if (!await account(b)) await given(b); const { id } = await account(b); for (const s of (await R.sends(b)).filter((x) => x.status === 'manual')) for (const u of [a, b2]) { const r = await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount), account: id }] }, u); assert.equal(r.status, 200, r.text); } return b;
};
/** closed as a payment that never came in: asked anew, and what the answer was */
const never = async (b) => { const { id } = await last(b), k = await adm(`/money/sends/${id}/check`); assert.equal(k.status, 202, k.text); await R.answering(async () => { for (let i = 0; i < 100; i++) { if ((await R.one(w.owner`select status from pay.money_checks where id = ${k.json.check}`)).status !== 'waiting') return; await new Promise((ok) => { setTimeout(ok, 30); }); } }); const r = await adm(`/money/sends/${id}/never-came`, { check: k.json.check }); return r.json.status ?? r.json.error; };
const paid = async (how = {}) => { const b = await R.paid(how, { extra: at(4) }); await R.paidDaysAgo(b, 61); return b; }, waiting = async (how) => { const b = await paid(how); await R.cancel(b); await R.run(b); await ready(b); assert.equal(await state(await last(b)), 'transfer'); return b; };
const open = async (b, { who = a, again, ...o } = {}) => { const { id } = await account(b); return R.answering(() => adm(`/money/payout-accounts/${id}/open`, again ? { again } : {}, who), o); };
const same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over });
const asks = async (b) => w.owner`select k.* from pay.money_checks k join pay.fee_refund_sends s on s.id = k.send_id where s.booking_id = ${b.id} order by k.created_at`, openings = async (b) => (await w.owner`select o.* from pay.hand_openings o join pay.fee_refund_sends s on s.id = o.send_id where s.booking_id = ${b.id}`).length;
/** no number, and nothing written down of having opened it */
const shut = async (b, r, status, code, before = 0) => { assert.deepEqual([r.status, r.json.error], [status, code], r.text); assert.doesNotMatch(r.text, /7314826578|enc:v1/); assert.equal(await openings(b), before); assert.equal((await account(b)).openedAt === null, before === 0); };
const opens = async (b, o) => { const r = await open(b, o); assert.equal(r.status, 200, r.text); assert.equal(r.json.number, '7314826578'); return r; };
const by = async (b, amount) => { await R.pay.refund({ chargeId: b.chargeId, amount, refundId: randomUUID(), key: randomUUID() }); mock.finishRefund(mock.refundsOf(b.chargeId).at(-1).refundId); mock.take(); };
const books = (b) => w.owner`insert into pay.provider_transactions (provider, mode, transaction_id, type, gross_amount, fee_amount, vat_amount, net_amount, transaction_at) values ('beam', 'mock', ${b.chargeId}, 'PAYMENT', 12000, 0, 0, 12000, now() - interval '61 days')`;

/** written down as transferred, with its slip */
const done = async (b, over = {}) => { const s = await last(b), f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: s.id, amount: Number(s.amount) }], total: Number(s.amount), account: (await account(b)).id, bankRef: `T${randomUUID()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', ...over })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' }));
  const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }), text = await x.text(); return { status: x.status, text, json: JSON.parse(text) }; };
/** a day's round of the books, to its end, and what it lets go after */
const round = async () => { await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null`; await tx`update pay.book_runs set status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where status <> 'done'`; await tx`update pay.book_runs set day = day - 1000 - (select count(*) from pay.book_runs)::int where day > current_date - 900`; });
  const x = createBooks({ worker: w.worker, pay: R.pay, hour: 0, take: (c) => settle({ worker: w.worker, pay: R.pay, env: R.env }, c) }); for (let i = 0; i < 40; i++) { await x.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); if ((await R.one(w.owner`select status from pay.book_runs where day > current_date - 900`))?.status === 'done') { await x.step(); return; } } assert.fail('the round does not end'); };
/** paid long enough ago for a round to miss it */
const old = (b) => R.past((tx) => tx`update pay.fee_charges set created_at = created_at - interval '2 hours' where charge_id = ${b.chargeId}`);
/** what may have happened there with no message of it → why it is asked about when a transfer is written down */
const LOST = { disputed: (b) => mock.chargeback(b.chargeId), refunded: (b) => by(b, 12000), not_received: (b) => mock.forget(b.chargeId) };
const shown = async (b) => (await w.adm(`/refunds?q=${b.ref}`, { token: a.token })).json.items.map((i) => [i.state, i.reason, i.hand, i.neverCame, i.can]);

/* ---------- it may be transferred ---------- */
T('nothing in the way: the number in the one request; asked once for it and again after ten minutes, and it is no decision of anybody’s', async () => {
  const b = await waiting(), mark = (await R.one(w.owner`select coalesce(max(id), 0)::text as id from sys.outbox`)).id; await opens(b); let k = await asks(b); assert.deepEqual(k.map((x) => [x.status, x.outcome, x.forTransfer, x.createdBy]), [['done', 'clear', true, a.id]]); await opens(b); assert.equal((await asks(b)).length, 1, 'an answer of a moment ago does');
  assert.deepEqual([...await w.owner`select action from sys.audit_log where entity_id = ${k[0].sendId} and action = 'payment.decided'`], []); assert.equal((await w.owner`select 1 from sys.outbox where event_type = 'email.staff_money_alert' and id > ${mark}::bigint`).length, 0);
  const older = (m) => R.past((tx) => tx`update pay.money_checks set checked_at = clock_timestamp() - make_interval(mins => ${m}) where id = ${k[0].id}`); await older(9); await opens(b); assert.equal((await asks(b)).length, 1); await older(11); await opens(b); k = await asks(b); assert.equal(k.length, 2);
});
T('a payment of long ago that the provider does not show any more: our books have seen it, so it is no reason to stop; never seen, or missed by them now, it is', async () => {
  const b = await waiting(); mock.forget(b.chargeId); await books(b); await opens(b); const c = await waiting(); mock.forget(c.chargeId); let r = await open(c); await shut(c, r, 409, 'refund_stopped'); assert.equal(r.json.items[0].why, 'not_received'); assert.equal((await last(c)).stopReason, 'not_received');
  const d = await waiting(); mock.forget(d.chargeId); await books(d); await w.owner`insert into pay.book_diffs (provider, mode, kind, about, type, ours, fee_charge_id, last_run_id) select 'beam', 'mock', 'not_there', ${d.chargeId}, 'PAYMENT', 12000, c.id, (select id from pay.book_runs limit 1) from pay.fee_charges c where c.charge_id = ${d.chargeId}`.catch(async () => {
    await w.owner`insert into pay.book_runs (provider, mode, day, status, finished_at) values ('beam', 'mock', '1950-01-01', 'done', now())`; await w.owner`insert into pay.book_diffs (provider, mode, kind, about, type, ours, fee_charge_id, last_run_id) select 'beam', 'mock', 'not_there', ${d.chargeId}, 'PAYMENT', 12000, c.id, (select id from pay.book_runs limit 1) from pay.fee_charges c where c.charge_id = ${d.chargeId}`; }); r = await open(d); await shut(d, r, 409, 'refund_stopped'); assert.equal(r.json.items[0].why, 'not_received');
});
T('a dispute that an admin has decided on, to give it back all the same: it opens', async () => {
  const b = await waiting(); mock.chargeback(b.chargeId); await shut(b, await open(b), 409, 'refund_stopped'); const s = await last(b), k = await adm(`/money/sends/${s.id}/check`); await R.runner.runOnce(); const r = await adm(`/money/sends/${s.id}/refund-anyway`, { check: k.json.check }); assert.equal(r.status, 200, r.text);
  assert.equal((await adm('/approvals', { items: [{ id: r.json.send, amount: 12000 }] }, b2)).status, 200); await R.run(b); assert.equal((await last(b)).status, 'manual'); await ready(b); await opens(b); assert.equal(await R.out(b.chargeId), 0);
});

/** to be given back all the same after a dispute, and the refund before it had this number */
const anyway = async (number) => {
  const b = await waiting(); mock.chargeback(b.chargeId); await shut(b, await open(b), 409, 'refund_stopped'); const s = await last(b), k = await adm(`/money/sends/${s.id}/check`); await R.runner.runOnce(); const r = await adm(`/money/sends/${s.id}/refund-anyway`, { check: k.json.check }); assert.equal(r.status, 200, r.text); assert.equal((await adm('/approvals', { items: [{ id: r.json.send, amount: 12000 }] }, b2)).status, 200); await R.run(b); await ready(b);
  const id = await number(b, s); await R.past((tx) => tx`update pay.fee_refund_sends set provider_refund_id = ${id} where id = ${s.id}`); return b;
};
const none = async () => `re_none${randomUUID().slice(0, 8)}`;
T('the number of a refund before it: not there, it opens; on its way, it stops; no answer, or a refusal that says something else, and it is asked about again', async () => {
  await opens(await anyway(none)); const p = await anyway(async (b, s) => { await R.pay.refund({ chargeId: b.chargeId, amount: 12000, refundId: s.id, key: randomUUID() }); return mock.refundsOf(b.chargeId).at(-1).refundId; }), r = await open(p); await shut(p, r, 409, 'refund_stopped'); assert.equal(r.json.items[0].why, 'mismatch');
  const b = await anyway(none); for (const [kind, code] of [['retry', 'timeout'], ['refused', 'UNAUTHORIZED_ERROR'], ['unknown', 'NOT_FOUND_ERROR']]) { await shut(b, await open(b, { pay: same({ readRefund: async () => { throw new PayError(kind, code, { command: 'readRefund' }); } }) }), 503, 'provider_no_answer'); assert.equal(await state(await last(b)), 'transfer'); } await opens(b);
});

/* ---------- it may not ---------- */
T('disputed, or given back at the provider, all of it or a part, and no message came: no number; it stops for a person, and they are told why', async () => {
  for (const [what, why] of [[(b) => mock.chargeback(b.chargeId), 'disputed'], [(b) => by(b, 12000), 'mismatch'], [(b) => by(b, 3000), 'mismatch']]) {
    const b = await waiting(); await what(b); mock.take(); const s = await last(b), r = await open(b); await shut(b, r, 409, 'refund_stopped'); assert.deepEqual(r.json.items, [{ send: s.id, amount: 12000, why }]); const now = await last(b); assert.deepEqual([now.status, now.stopReason, await state(now)], ['manual', why, 'held']);
    assert.equal((await w.owner`select 1 from pay.team_alerts where booking_ref = ${b.ref} and what in ('mismatch', 'manual', 'before_refund') and created_at > now() - interval '1 minute'`).length > 0, true, 'the team hears of it as ever'); await shut(b, await open(b), 409, 'open_after_yes'); assert.equal((await asks(b)).length, 1);
  }
});
T('two refunds in one transfer, and one of them may not go: no number, and it says which; pressed again it is for the other alone', async () => {
  const b = await R.paid({}, { extra: at(4) }), old = await R.one(w.owner`select id from booking.bookings where id = ${b.id}`); assert.ok(old); await R.paidDaysAgo(b, 61); const q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q; assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200); await R.run(b); await R.cancel(b); await R.run(b); await ready(b);
  const [x, y] = (await R.sends(b)).filter((s) => s.status === 'manual'); assert.ok(x && y); const late = same({ transactions: async (o) => R.pay.transactions(o) }), hold = `${y.id}`; await R.past((tx) => tx`update pay.fee_refund_sends set disputes_ok = '{}' where id = ${x.id}`); await R.past((tx) => tx`update pay.fee_charges set disputes = '{}' where charge_id = ${b.chargeId}`);
  /* the provider has a refund that is the other's */
  await R.pay.refund({ chargeId: b.chargeId, amount: Number(y.amount), refundId: hold, key: randomUUID() }); mock.finishRefund(mock.refundsOf(b.chargeId).at(-1).refundId); mock.take(); const r = await open(b, { pay: late }); await shut(b, r, 409, 'refund_stopped'); assert.ok(r.json.items.some((i) => i.send === y.id && i.why === 'mismatch')); assert.equal((await asks(b)).length, 2, 'each was asked about');
  if (await state(x) === 'transfer') { await opens(b); assert.equal((await w.owner`select send_id from pay.hand_openings where send_id in ${w.owner([x.id, y.id])}`).length, 1); }
});

/* ---------- no clear answer ---------- */
T('no answer, one that is not whole, or none in time: not opened, nothing has changed, and it can be tried again', async () => {
  const b = await waiting(), was = await last(b), as = async (o, wait) => { ASKING.wait = wait ?? usual.wait; await shut(b, await open(b, o), 503, 'provider_no_answer'); const s = await last(b); assert.deepEqual([s.status, s.stopReason], [was.status, was.stopReason]); assert.equal(await state(s), 'transfer'); };
  await as({ pay: same({ transactions: async () => { throw new PayError('retry', 'timeout', { command: 'transactions' }); } }) }); await as({ pay: same({ transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, total: p.total + 1 }; } }) }); await as({ pay: same({ transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, unread: 1, total: p.total + 1 }; } }) });
  await as({ pay: same({ transactions: async () => ({ rows: [], total: 0, unread: 0 }), readCharge: async () => { throw new PayError('retry', 'timeout', { command: 'readCharge' }); } }) }); assert.deepEqual((await asks(b)).map((k) => [k.status, k.outcome === 'clear']), Array(4).fill(['no_answer', false]));
  await as({ late: 700 }, 200); ASKING.wait = usual.wait; const n = (await asks(b)).length; await opens(b); assert.equal((await asks(b)).length, n, 'the answer that came late does for the next');
});
T('nobody there to ask it: the request ends in its time, and holds nothing meanwhile', async () => {
  const b = await waiting(); ASKING.wait = 500; const { id } = await account(b), from = Date.now(), asked = adm(`/money/payout-accounts/${id}/open`); await new Promise((ok) => { setTimeout(ok, 200); }); await w.owner.begin(async (tx) => { await tx`set local lock_timeout = '100ms'`; await tx`select 1 from pay.fee_refund_sends where booking_id = ${b.id} for update`; await tx`select 1 from booking.bookings where id = ${b.id} for update`; });
  await shut(b, await asked, 503, 'provider_no_answer'); assert.ok(Date.now() - from < 3000); await opens(b); assert.deepEqual((await asks(b)).map((k) => [k.status, k.outcome]), [['done', 'clear']]);
});
T('two press at once: asked once, one of them has the number, and the other is told who', async () => {
  for (let i = 0; i < 3; i++) { const b = await waiting(), { id } = await account(b), rs = await R.answering(() => Promise.all([a, b2].map((who) => adm(`/money/payout-accounts/${id}/open`, {}, who))), { late: 100 }); assert.deepEqual(rs.map((r) => r.json.error ?? 'opened').sort(), ['being_transferred', 'opened'], rs.map((r) => r.text).join()); assert.equal((await asks(b)).length, 1); }
});

/* ---------- past the page ---------- */
T('straight to the database as the back office: no number without the answer, and no answer of one’s own', async () => {
  const b = await waiting(), { id } = await account(b), s = await last(b), as = (fn) => db.begin(async (tx) => { await w.signedIn(tx, a.id); return fn(tx); }); for (const again of [false, true]) { const [{ o }] = await as((tx) => tx`select pay.open_payout_account(${id}, ${again}) as o`); assert.deepEqual(o, { ask: [s.id] }); } assert.equal(await openings(b), 0);
  await assert.rejects(as((tx) => tx`insert into pay.money_checks (send_id, reason, for_transfer, status, outcome, result, checked_at) values (${s.id}, 'xxxxx', true, 'done', 'clear', '{}', now())`), /permission denied/); await assert.rejects(as((tx) => tx`select pay.to_ask(${b.id})`), /permission denied/); const [{ ids }] = await as((tx) => tx`select pay.ask_before_transfer(${id}) as ids`); assert.equal(ids.length, 1); await assert.rejects(as((tx) => tx`update pay.money_checks set status = 'done'`), /permission denied/);
  /* an answer to a question a person asked is not this one */
  await R.past((tx) => tx`update pay.money_checks set for_transfer = false, status = 'done', outcome = 'clear', result = '{}', checked_at = now() where id = ${ids[0]}`); assert.deepEqual((await as((tx) => tx`select pay.open_payout_account(${id}, false) as o`))[0].o, { ask: [s.id] });
});
T('opened, and then it stops: what came of the transfer can be written down all the same, with nothing asked', async () => {
  for (const how of ['done', 'failed', 'not-sent']) {
    const b = await waiting(), { id } = await account(b), s = await last(b); await opens(b); mock.chargeback(b.chargeId); mock.take(); await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '11 minutes' where send_id = ${s.id}`); await shut(b, await open(b), 409, 'refund_stopped', 1); assert.equal((await last(b)).stopReason, 'disputed'); const n = (await asks(b)).length; let r;
    if (how === 'done') { r = await done(b); assert.equal(r.json.error, 'confirm_needed'); r = await done(b, { confirmed: r.json.why }); }
    else r = how === 'failed' ? await adm(`/money/transfers/${s.id}/failed`, { account: id }) : await adm(`/money/payout-accounts/${id}/not-sent`); assert.equal(r.status, 200, `${how} ${JSON.stringify(r.json)}`); assert.equal((await asks(b)).length, n, how);
  }
});

/* ---------- opened first, always ---------- */
T('approved, and the number never opened: it cannot be written down as transferred; opened, it can, by the time on the slip, from when it was approved', async () => {
  const b = await waiting(), s = await last(b); for (const confirmed of [[], ['not_received']]) { const r = await done(b, { confirmed }); assert.deepEqual([r.status, r.json.error], [409, 'open_first'], r.text); } assert.equal((await last(b)).status, 'manual'); assert.equal((await w.owner`select 1 from pay.hand_transfers where send_id = ${s.id}`).length, 0);
  await assert.rejects(w.owner`insert into pay.hand_transfers (send_id, account_id, amount, status, bank_ref, slip_key, slip_sha256, transferred_at, reason) values (${s.id}, ${(await account(b)).id}, 12000, 'done', ${`T${randomUUID()}`}, ${`private/slips/${s.id}/${s.id}.png`}, ${'a'.repeat(64)}, now(), 'ทดสอบ')`, /transfer_not_approved/); await opens(b);
  await R.past((tx) => tx`update pay.hand_approvals set created_at = created_at - interval '30 minutes' where send_id = ${s.id}`); const ago = (m) => new Date(Date.now() - m * 60_000).toISOString(); assert.equal((await done(b, { at: ago(40) })).json.error, 'transfer_time'); const r = await done(b, { at: ago(20) }); assert.equal(r.status, 200, r.text); assert.equal((await last(b)).status, 'transferred');
});

/* ---------- the day's books, with every message lost ---------- */
T('a round of the books before it is approved: no number, whichever of them it was', async () => {
  for (const [why, what] of Object.entries(LOST)) {
    const b = await paid(); await old(b); await R.cancel(b); await R.run(b); await what(b); mock.take(); await round(); assert.equal((await last(b)).status, 'manual', why); assert.equal((await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true })).status, why === 'disputed' ? 409 : 200, why); if (why === 'disputed') continue;
    await older(b); await ready(b); await shut(b, await open(b), 409, 'refund_stopped'); assert.equal((await last(b)).stopReason, why === 'refunded' ? 'mismatch' : why);
  }
  /* the account given before the round heard of the dispute */
  const b = await paid(); await old(b); await R.cancel(b); await R.run(b); await given(b); await LOST.disputed(b); mock.take(); await round(); const { id } = await account(b), s = await last(b); assert.equal((await adm('/approvals', { items: [{ id: s.id, amount: 12000, account: id }] })).status, 409); await shut(b, await open(b), 409, 'open_after_yes');
});
T('a round of the books after the number was opened: what it found is asked about before the transfer is written down, and then it can be', async () => {
  for (const [why, what] of Object.entries(LOST)) {
    const b = await waiting(); await old(b); await opens(b); await what(b); mock.take(); await round(); const r = await done(b); assert.deepEqual([r.status, r.json.error, r.json.why], [409, 'confirm_needed', [why]], r.text); assert.equal((await last(b)).status, 'manual');
    const x = await done(b, { confirmed: r.json.why }); assert.equal(x.status, 200, x.text); assert.equal((await last(b)).status, 'transferred'); assert.deepEqual((await R.one(w.owner`select confirmed from pay.hand_transfers where id = ${x.json.transfer}`)).confirmed, [why]); await round(); assert.equal((await last(b)).status, 'transferred');
  }
  const b = await waiting(); await old(b); await opens(b); await round(); assert.equal((await done(b)).status, 200, 'nothing found: nothing asked');
});
T('moved to those the team transfers before the provider was ever looked at: it stops when the number is to be opened', async () => {
  for (const [why, what] of Object.entries(LOST)) { if (why === 'disputed') continue; const b = await paid(); await what(b); mock.take(); await R.cancel(b); for (let i = 0; i < 2; i++) await planRefunds(w.worker); assert.deepEqual([(await last(b)).status, (await last(b)).stopReason, (await last(b)).attempts], ['manual', 'over_days', 0], why); await ready(b); await shut(b, await open(b), 409, 'refund_stopped'); }
});

/* ---------- the provider does not have the payment ---------- */
T('stopped for that, and the payment is found by the books: it waits for the team again for the reason it had, and opens', async () => {
  for (const [why, closed] of [['over_days', false], ['cannot', false], ['over_days', true], ['cannot', true]]) {
    const b = await waiting(), s = await last(b); await old(b); if (why === 'cannot') await R.past((tx) => tx`update pay.fee_refund_sends set stop_reason = 'cannot', cannot_at = clock_timestamp() where id = ${s.id}`); const back = mock.forget(b.chargeId); await shut(b, await open(b), 409, 'refund_stopped'); assert.deepEqual(await shown(b), [['stuck', 'not_received', 'held', false, ['check', 'never-came']]]);
    if (closed) { await round(); assert.equal(await never(b), 'closed'); assert.deepEqual([(await last(b)).stopReason, await state(s), await shown(b)], ['never_came', null, [['closed', null, null, true, []]]]); assert.ok(!(await w.adm('/money/transfers', { token: a.token })).json.items.some((i) => i.send === s.id)); }
    back(); await round(); const now = await last(b); assert.deepEqual([now.status, now.stopReason, await state(now)], ['manual', why, 'transfer']); await opens(b); assert.equal((await asks(b)).filter((k) => k.forTransfer).length, 2, 'asked anew: the answer of a moment ago was that it may not go');
  }
});
T('it cannot be closed while somebody has the number open and has not said what came of it', async () => {
  const b = await waiting(), { id } = await account(b); await old(b); await opens(b); mock.forget(b.chargeId); const s = await last(b); await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '11 minutes' where send_id = ${s.id}`); await shut(b, await open(b), 409, 'refund_stopped', 1); await round(); assert.equal(await never(b), 'answer_first'); assert.equal((await adm(`/money/payout-accounts/${id}/not-sent`)).status, 200); assert.equal(await never(b), 'closed');
});
T('a payment with no link of ours that is not shown there any more: our books have seen it, and it opens; they have not, and it stops', async () => {
  for (const seen of [true, false]) {
    const b = await waiting(), c = await R.one(w.owner`select link_id, target_id, outcome, outcome_reason from pay.fee_charges where charge_id = ${b.chargeId}`); await R.past((tx) => tx`update pay.fee_charges set link_id = null, target_id = null, outcome = 'refund', outcome_reason = 'after_review' where charge_id = ${b.chargeId}`); mock.forget(b.chargeId);
    try { if (seen) { await books(b); await opens(b); } else { const r = await open(b); await shut(b, r, 409, 'refund_stopped'); assert.equal(r.json.items[0].why, 'not_received'); } } finally { await R.past((tx) => tx`update pay.fee_charges set ${tx(c, 'linkId', 'targetId', 'outcome', 'outcomeReason')} where charge_id = ${b.chargeId}`); }   // as it was: the files after this one count every baht
  }
});
T('it ends while the provider is asked, for the first asking had gone back after all: no number, and nobody is told that something is wrong with it', async () => {
  const b = await R.paid({ refundEnds: 'fails' }, { extra: at(4) }); await R.cancel(b); for (let i = 0; i < 6; i++) { await R.run(b); await R.hear(); } for (const x of ['cannot', 'manual']) assert.equal((await adm(`/money/sends/${(await last(b)).id}/${x}`)).status, 200); await ready(b); const [first] = await R.sends(b), s = await last(b);
  const pay = same({ transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, rows: [...p.rows, { transactionId: first.providerRefundId, type: 'REFUND', gross: 12000, fee: 0, vat: 0, net: 12000, reference: o.reference, linkId: null, at: new Date() }], total: p.total + 1 }; }, readRefund: async (id) => { const r = await R.pay.readRefund(id); return id === first.providerRefundId ? { ...r, status: 'SUCCEEDED' } : r; } });
  await shut(b, await open(b, { pay }), 409, 'refund_stopped'); assert.deepEqual([(await last(b)).status, (await R.sends(b))[0].status], ['cancelled', 'succeeded']); assert.equal((await w.owner`select 1 from sys.audit_log where action = 'payment.refund_mismatch' and entity_id = ${s.id}`).length, 0); assert.equal((await w.owner`select 1 from pay.team_alerts where booking_ref = ${b.ref} and what = 'mismatch'`).length, 0);
});

/* ---------- who may open it (0169) ---------- */
/** the newest way in of this one is so many hours old */
const way = (u, hours) => R.past((tx) => tx`insert into core.newest_ways (user_id, added_at) values (${u.id}, clock_timestamp() - make_interval(secs => ${hours * 3600})) on conflict (user_id) do update set added_at = excluded.added_at`), noWay = (u) => R.past((tx) => tx`delete from core.newest_ways where user_id = ${u.id}`);
/** refused, with from when they may; nobody was asked and nothing written down */
const early = async (b, who, code, from, before = 0) => { const n = (await asks(b)).length, log = async () => (await w.owner`select 1 from sys.audit_log where action = 'payment.payout_opened' and entity_id = ${(await account(b)).id}`).length, was = await log(), r = await open(b, { who }); await shut(b, r, 409, code, before); assert.ok(Math.abs(new Date(r.json.from) - Date.now() - from * 3600_000) < 60_000, r.json.from); assert.deepEqual([(await asks(b)).length, await log()], [n, was]); };
/** one more admin, who has said yes to nothing: their days may change and no yes with them */
const third = async (fn) => { const c = await w.newUser('asked'); await w.owner`insert into core.platform_staff (user_id, role) values (${c.id}, 'admin')`; await w.adminFor(c.id, 30); try { await fn(c); } finally { await w.owner`update core.platform_staff set archived_at = now() where user_id = ${c.id}`; } };
T('an admin who may not approve yet may not open a number: of 6 days, or with a way in of today; once they may, they can', () => third(async (c) => {
  const b = await waiting(); await w.adminFor(c.id, 6); await early(b, c, 'approver_too_new', 24); await w.adminFor(c.id, 30); await way(c, 1); await early(b, c, 'approver_waits', 23); await way(c, 25); await opens(b, { who: c });
}));
T('the owner: by the time of an owner, whatever days they were an admin', () => third(async (c) => {
  const b = await waiting(); await R.past((tx) => tx`insert into core.platform_owner (user_id, owner_since) values (${c.id}, clock_timestamp() - interval '30 days')`); try { await way(c, 2); await early(b, c, 'owner_waits', 22); await w.adminFor(c.id, 6); await way(c, 25); await opens(b, { who: c }); } finally { await R.past((tx) => tx`delete from core.platform_owner`); }
}));
T('opened before, and a way in added since: each of the three answers can be given, and it cannot be opened again', async () => {
  for (const how of ['done', 'failed', 'not-sent']) { const b = await waiting(), { id } = await account(b), s = await last(b); await opens(b); try { await way(a, 0); await early(b, a, 'approver_waits', 24, 1); const r = how === 'done' ? await done(b) : how === 'failed' ? await adm(`/money/transfers/${s.id}/failed`, { account: id }) : await adm(`/money/payout-accounts/${id}/not-sent`); assert.equal(r.status, 200, `${how} ${JSON.stringify(r.json)}`); } finally { await noWay(a); } }
});
T('past the API: the database refuses it as well, with the answer of the provider there or not', async () => {
  const b = await waiting(), { id } = await account(b), as = (again) => db.begin(async (tx) => { await w.signedIn(tx, b2.id); return (await tx`select pay.open_payout_account(${id}, ${again}) as o`)[0].o; }); await opens(b); await adm(`/money/payout-accounts/${id}/not-sent`); const n = await openings(b);
  try { await way(b2, 1); for (const again of [false, true]) { const o = await as(again); assert.deepEqual([Object.keys(o), o.wait.why], [['wait'], 'approver_waits']); } assert.equal(await openings(b), n); await way(b2, 25); assert.ok((await as(false)).sealed); } finally { await noWay(b2); }
});

/* ---------- how much, with the number ---------- */
/** 120 paid: 30 to go back for fewer days, and the 90 that is left for a cancellation → both waiting to be transferred to the one account */
const fewer = async (b) => { const { totalAmount, due, freeEnds, refund, keep } = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json; assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200); await R.run(b); };
const yesTo = async (b, list) => { const { id } = await account(b); for (const s of list) for (const u of [a, b2]) { const r = await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount), account: id }] }, u); assert.equal(r.status, 200, r.text); } }, manual = async (b) => (await R.sends(b)).filter((s) => s.status === 'manual');
const twoOf = async () => { const b = await paid(); await fewer(b); await R.cancel(b); await R.run(b); await ready(b); const l = await manual(b); assert.deepEqual(l.map((s) => Number(s.amount)).sort(), [3000, 9000]); return { b, small: l.find((s) => Number(s.amount) === 3000), big: l.find((s) => Number(s.amount) === 9000) }; };
const says = (r) => [r.json.items.map((i) => [i.send, i.amount, i.ref]).sort(), r.json.total, r.json.apart.map((i) => [i.send, i.amount, i.state, i.why])], stale = (b) => R.past((tx) => tx`update pay.money_checks set checked_at = clock_timestamp() - interval '11 minutes' where for_transfer and send_id in (select id from pay.fee_refund_sends where booking_id = ${b.id})`);
const unanswered = async (b, who = a) => (await w.adm('/money/transfers?opened=1', { token: who.token })).json.items.filter((x) => x.ref === b.ref && !x.outcome).map((x) => x.send).sort();
T('the number comes with the refunds and the amount to be transferred: each of them, and the total', async () => {
  const { b, small, big } = await twoOf(), both = [[small.id, 3000, b.ref], [big.id, 9000, b.ref]].sort(); for (let i = 0; i < 2; i++) assert.deepEqual(says(await opens(b)), [both, 12000, []]);
  const c = await waiting(); assert.deepEqual(says(await opens(c)), [[[(await last(c)).id, 12000, c.ref]], 12000, []]);
});
T('the refunds and the amount that come with the number are those of that moment: with a refund at the provider', async () => {
  const { b, small, big } = await twoOf(); await opens(b); await stale(b); await R.pay.refund({ chargeId: b.chargeId, amount: 9000, refundId: big.id, key: randomUUID() }); mock.finishRefund(mock.refundsOf(b.chargeId).at(-1).refundId); mock.take();
  const r = await open(b); assert.deepEqual([r.status, r.json.error, r.json.items.map((i) => i.send)], [409, 'refund_stopped', [big.id]], r.text); assert.doesNotMatch(r.text, /7314826578/); assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref]], 3000, [[big.id, 9000, 'held', 'mismatch']]]); assert.deepEqual(await unanswered(b), [small.id, big.id].sort());
});
T('the refunds and the amount that come with the number are those of that moment: with a dispute', async () => {
  const { b, small, big } = await twoOf(); await opens(b); await stale(b); mock.chargeback(b.chargeId); const r = await open(b); assert.deepEqual([r.status, r.json.error], [409, 'refund_stopped'], r.text);
  await R.past((tx) => tx`update pay.fee_refund_sends s set stop_reason = 'over_days', disputes_ok = c.disputes from pay.fee_charges c where c.id = s.fee_charge_id and s.id = ${small.id}`); assert.deepEqual([await state(small), await state(big)], ['transfer', 'held']);
  assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref]], 3000, [[big.id, 9000, 'held', 'disputed']]]);
});
T('the refunds and the amount that come with the number are those of that moment: with another approved', async () => {
  const b = await paid(); await fewer(b); await ready(b); const [small] = await manual(b); assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref]], 3000, []]); await R.cancel(b); await R.run(b); const big = (await manual(b)).find((s) => s.id !== small.id); assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref]], 3000, []], 'not before it is approved'); await yesTo(b, [big]); assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref], [big.id, 9000, b.ref]].sort(), 12000, []]);
});
T('the refunds and the amount that come with the number are of who asks for it', async () => {
  const { b, small, big } = await twoOf(); await opens(b); await stale(b); await R.pay.refund({ chargeId: b.chargeId, amount: 9000, refundId: big.id, key: randomUUID() }); mock.finishRefund(mock.refundsOf(b.chargeId).at(-1).refundId); mock.take(); await open(b);
  assert.deepEqual(says(await opens(b, { who: b2, again: true })), [[[small.id, 3000, b.ref]], 3000, []]); assert.deepEqual(says(await opens(b)), [[[small.id, 3000, b.ref]], 3000, [[big.id, 9000, 'held', 'mismatch']]]);
});
T('an answer is of the refunds and the amounts that it names: any other set or amount is refused, and nothing is written down', async () => {
  const { b, small, big } = await twoOf(), { id } = await account(b), both = [small.id, big.id].sort(); await opens(b); const no = (sends) => adm(`/money/payout-accounts/${id}/not-sent`, { sends }), failed = (sends) => adm(`/money/transfers/${small.id}/failed`, { account: id, sends });
  for (const f of [no, failed]) for (const sends of [[small.id], [big.id], [...both, randomUUID()]]) { const r = await f(sends); assert.deepEqual([r.status, r.json.error], [409, 'items_changed'], r.text); assert.deepEqual(await unanswered(b), both); } assert.equal((await w.owner`select 1 from pay.hand_transfers where send_id in ${w.owner(both)}`).length, 0); assert.equal((await no([])).status, 422);
  const items = (x, y) => [{ send: small.id, amount: x }, { send: big.id, amount: y }]; for (const [o, code] of [[{ items: items(3000, 12000), total: 15000 }, 'items_changed'], [{ items: items(3000, 9000), total: 18000 }, 'wrong_total']]) { const r = await done(b, o); assert.deepEqual([r.status, r.json.error], [409, code], r.text); }
  assert.equal((await no(both)).status, 200); assert.deepEqual(await unanswered(b), []); await opens(b); assert.equal((await done(b, { items: [{ send: small.id, amount: 3000 }], total: 3000 })).status, 200); assert.deepEqual(await unanswered(b), [big.id], 'each is answered by itself');
});
