/* The provider is asked before a bank account is opened to transfer a refund to, every time (KickRent spec 3.15; 0165; server/admin/transfers.js, pay/refunds.js), with
   the pretend Beam. What it says stops a refund for the reasons a sending stops for; no clear answer of the last ten minutes, no number. A fee of 120, paid 61 days ago. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { ASKING } from '../admin/transfers.js';
import { createStorage } from '../lib/storage.js';
import { PayError } from '../pay/errors.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, dir, a, b2, slip; const usual = { ...ASKING };
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'asked-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 2 }); ASKING.every = 20;
  const admin = async () => { const u = await w.newUser('asked'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin(); slip = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
  await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
});
after(async () => { if (SKIP) return; Object.assign(ASKING, usual); await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); ASKING.wait = usual.wait; await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

const at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' }), adm = (path, body = {}, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { reason: 'ตรวจชื่อและบัญชีแล้ว', ...body } }), last = async (b) => (await R.sends(b)).at(-1);
const account = (b) => R.one(w.owner`select * from pay.payout_accounts where booking_id = pay.payout_home(${b.id}) and replaced_at is null`), state = async (s) => (await R.one(w.owner`select pay.hand_state(${s.id}) as s`)).s;
/** its account given a day ago, and two admins have said yes to all that waits for it */
const ready = async (b) => {
  if (!await account(b)) { const r = await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true }); assert.equal(r.status, 200, r.text); await R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - interval '25 hours' where booking_id = ${b.id}`); }
  const { id } = await account(b); for (const s of (await R.sends(b)).filter((x) => x.status === 'manual')) for (const u of [a, b2]) { const r = await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount), account: id }] }, u); assert.equal(r.status, 200, r.text); } return b;
};
const paid = async (how = {}) => { const b = await R.paid(how, { extra: at(4) }); await R.paidDaysAgo(b, 61); return b; }, waiting = async (how) => { const b = await paid(how); await R.cancel(b); await R.run(b); await ready(b); assert.equal(await state(await last(b)), 'transfer'); return b; };
const open = async (b, { who = a, again, ...o } = {}) => { const { id } = await account(b); return R.answering(() => adm(`/money/payout-accounts/${id}/open`, again ? { again } : {}, who), o); };
const same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over });
const asks = async (b) => w.owner`select k.* from pay.money_checks k join pay.fee_refund_sends s on s.id = k.send_id where s.booking_id = ${b.id} order by k.created_at`, openings = async (b) => (await w.owner`select o.* from pay.hand_openings o join pay.fee_refund_sends s on s.id = o.send_id where s.booking_id = ${b.id}`).length;
/** no number, and nothing written down of having opened it */
const shut = async (b, r, status, code, before = 0) => { assert.deepEqual([r.status, r.json.error], [status, code], r.text); assert.doesNotMatch(r.text, /7314826578|enc:v1/); assert.equal(await openings(b), before); assert.equal((await account(b)).openedAt === null, before === 0); };
const opens = async (b, o) => { const r = await open(b, o); assert.equal(r.status, 200, r.text); assert.equal(r.json.number, '7314826578'); return r; };
const by = async (b, amount) => { await R.pay.refund({ chargeId: b.chargeId, amount, refundId: randomUUID(), key: randomUUID() }); mock.finishRefund(mock.refundsOf(b.chargeId).at(-1).refundId); mock.take(); };
const books = (b) => w.owner`insert into pay.provider_transactions (provider, mode, transaction_id, type, gross_amount, fee_amount, vat_amount, net_amount, transaction_at) values ('beam', 'mock', ${b.chargeId}, 'PAYMENT', 12000, 0, 0, 12000, now() - interval '61 days')`;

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
  await shut(b, await asked, 503, 'provider_no_answer'); assert.ok(Date.now() - from < 3000); await opens(b); assert.equal((await asks(b)).length, 1);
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
    if (how === 'done') { const put = async (confirmed) => { const f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: s.id, amount: 12000 }], total: 12000, account: id, bankRef: `T${Date.now()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', confirmed })); f.set('file', new File([slip], 'slip.png', { type: 'image/png' })); const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }); return { status: x.status, json: await x.json() }; }; r = await put([]); assert.equal(r.json.error, 'confirm_needed'); r = await put(r.json.why); }
    else r = how === 'failed' ? await adm(`/money/transfers/${s.id}/failed`, { account: id }) : await adm(`/money/payout-accounts/${id}/not-sent`); assert.equal(r.status, 200, `${how} ${JSON.stringify(r.json)}`); assert.equal((await asks(b)).length, n, how);
  }
});
