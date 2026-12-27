/* One payment goes back no further than what came in (KickRent spec 3.15; 0170; pay.over_by), whatever goes back by the provider and by the team's own transfers together, and no
   further than what is owed of each thing it is owed for. Asked before every sending and before every number that is shown. What stops for it has a way on. First one by one, and
   then many orders of all that can happen, from fixed seeds: a run that fails says its seed and its steps. With the pretend Beam: 30 a day, 5 days are a fee of 150. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createStorage } from '../lib/storage.js';
import { createBooks } from '../pay/books.js';
import { PayError } from '../pay/errors.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, dir, a, b2;
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'never-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R);
  const admin = async () => { const u = await w.newUser('never'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin(); await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`); await R.foreign(); await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`);
});
after(async () => { if (SKIP) return; await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await R.past((tx) => tx`delete from core.platform_owner`); await fn(); });

/* ---------- what can happen ---------- */
const adm = (path, body = {}, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { reason: 'ตรวจกับผู้ให้บริการแล้ว', ...body } }), ok = (r) => { assert.ok(r.status < 300, r.text); return r; }, at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' });
const rows = (b) => R.sends(b), last = async (b) => (await rows(b)).at(-1), waiting = async (b) => (await rows(b)).filter((s) => ['planned', 'needs_approval', 'ready', 'manual'].includes(s.status) && !['closed', 'never_came'].includes(s.stopReason)), shows = async (b) => (await rows(b)).map((s) => `${s.status}${s.stopReason ? ` ${s.stopReason}` : ''} ${s.amount}`);
const account = (b) => R.one(w.owner`select * from pay.payout_accounts where booking_id = ${b.id} order by created_at desc limit 1`), stateOf = async (s) => (await R.one(w.owner`select pay.hand_state(${s.id}) as s`)).s;
const paid = async (days = 5) => { const b = await R.paid({}, { extra: at(days) }); b.fee = days * 3000; return b; };
const fewer = async (b, days) => { const q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(days))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q; return R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(days), expected: { totalAmount, due, freeEnds, refund, keep } }); };
/** not picked up, too late for the fee: a part may be given outside the rules · and then the shop calls it off, and all of it is owed */
const noShow = async (b) => { await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.past((tx) => tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`); };
const allOwed = async (b) => { await R.past((tx) => tx`update booking.bookings set status = 'confirmed', no_show_at = null where id = ${b.id}`); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = 'x', cancel_fee = 0 where id = ${b.id}`; await w.worker`select pay.plan_refunds()`; };
const outside = async (b, amount) => { const r = await adm(`/money/bookings/${b.ref}/refund`, { amount }); if (r.status === 200) for (const s of r.json.sends) await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount ?? amount) }] }, b2); return r; };
const quiet = (b) => R.past((tx) => tx`update pay.fee_refund_sends set lease_until = now() + interval '1 hour' where booking_id = ${b.id}`), tick = async (b, pay) => { await R.past((tx) => tx`delete from pay.refund_pauses`); await R.run(b, pay ? R.runnerWith({ pay }) : R.runner); await quiet(b); };
/** asked, and no answer comes · there: it was done all the same */
const silent = (there) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, refund: async (x) => { if (there) await R.pay.refund(x); throw new PayError('unknown', 'timeout', { command: 'refund' }); } });
/** a day's round of the books, to its end */
const books = async (b) => { await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null where mode = 'mock'`; await tx`update pay.book_runs set status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where status <> 'done'`; await tx`update pay.book_runs set day = day - 1000 - (select count(*) from pay.book_runs)::int where day > current_date - 900`; });
  const x = createBooks({ worker: w.worker, pay: R.pay, hour: 0, take: async () => 'decided' }); for (let i = 0; i < 60; i++) { await x.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); if ((await R.one(w.owner`select status from pay.book_runs where day > current_date - 900`))?.status === 'done') { await x.step(); await w.worker`select pay.close_refunded()`; await quiet(b); return; } } assert.fail('the round does not end'); };
/** what is on its way at the provider ends · heard: with its message */
const ends = async (b, good, heard = true) => { const p = mock.refundsOf(b.chargeId).find((r) => r.status === 'PENDING'); if (!p) return null; mock.finishRefund(p.refundId, good); if (heard) await R.hear(); else mock.take(); await R.runner.runOnce(); await quiet(b); return p.refundId; };
/** one that had failed goes through after all */
const after1 = async (b, id, heard = true) => { if (!mock.goesAfterAll(id)) return false; if (heard) await R.hear(); else mock.take(); await R.runner.runOnce(); await quiet(b); return true; };
const byHand = async (b, amount, heard = true) => { const had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)); try { await R.pay.refund({ chargeId: b.chargeId, amount, refundId: randomUUID(), key: randomUUID() }); } catch { return null; } const { refundId } = mock.refundsOf(b.chargeId).find((r) => !had.has(r.refundId)); mock.finishRefund(refundId); if (heard) await R.hear(); else mock.take(); await R.runner.runOnce(); await quiet(b); return refundId; };
const check = async (b, id, body = {}) => { const r = await adm(`/money/sends/${id}/check`, body); if (r.status !== 202) return { error: r.json.error }; await R.runner.runOnce(); await quiet(b); return { id: r.json.check, ...(await w.adm(`/money/checks/${r.json.check}`, { token: a.token })).json }; };
const old = async (b) => { await R.paidDaysAgo(b, 61); for (let i = 0; i < 2; i++) await tick(b); };
/** an account they gave a day ago, and two have said yes to all that waits for it */
const ready = async (b) => {
  if (!(await account(b)) || (await account(b)).replacedAt) { const r = await R.post(`/bookings/${b.ref}/payout-account`, b.who, { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true }); if (r.status !== 200) return r; await R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - interval '25 hours' where booking_id = ${b.id}`); }
  const { id } = await account(b); for (const s of await waiting(b)) if (s.status === 'manual' && await stateOf(s) === 'approve') for (const u of [a, b2]) await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount), account: id }] }, u); return null;
};
/** fresh: by an answer of a moment ago, if there is one */
const open = async (b, { fresh = false } = {}) => { if (!fresh) await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '11 minutes' where for_transfer and send_id in (select id from pay.fee_refund_sends where booking_id = ${b.id})`); const { id } = await account(b); return R.answering(() => adm(`/money/payout-accounts/${id}/open`)); };
/** the transfer of these written down, once what is asked was seen */
const done = async (b, items, to) => {
  const post = async (confirmed) => { const f = new FormData(); f.set('data', JSON.stringify({ items: items.map((s) => ({ send: s.send ?? s.id, amount: Number(s.amount) })), total: items.reduce((n, s) => n + Number(s.amount), 0), account: to ?? (await account(b)).id, bankRef: `T${randomUUID()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', confirmed })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' }));
    const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }), text = await x.text(); return { status: x.status, text, json: JSON.parse(text) }; }; const r = await post([]); return r.json.error === 'confirm_needed' ? post(r.json.why) : r;
};
const notSent = async (b) => adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`), failed = async (b, send, transfer, to) => adm(`/money/transfers/${send}/failed`, { account: to ?? (await account(b)).id, ...(transfer && { transfer }) });
const twice = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref), closes = async (b, x) => adm(`/money/transfers/twice/${x.id}/done`, { amount: Number(x.amount) }), alerts = async (b, what) => (await w.owner`select what, amount from pay.team_alerts where booking_ref = ${b.ref} order by created_at`).filter((x) => !what || x.what === what);
/** out at the provider, and by our own bank */
const beam = (b) => R.out(b.chargeId), bank = async (b) => Number((await R.one(w.owner`select coalesce(sum(t.amount), 0) as n from pay.hand_transfers t join pay.fee_refund_sends s on s.id = t.send_id where s.booking_id = ${b.id} and t.status = 'done' and t.bounced_at is null`)).n);
const over = async (b, r, amount) => { assert.deepEqual([r.status, r.json.error, r.json.items?.map((i) => [Number(i.amount), i.why])], [409, 'refund_stopped', [[amount, 'over']]], `${r.text} ${await shows(b)}`); };

/* ---------- one by one ---------- */
/** 90 paid; 50 outside the rules, 20 of it by hand; the 30 that is left failed, and then all of it is owed: 70 waits → what failed */
const leftFailed = async () => { const b = await paid(3); await noShow(b); ok(await adm(`/money/bookings/${b.ref}/refund`, { amount: 5000 })); const n = await byHand(b, 2000); assert.equal((await check(b, (await last(b)).id, { number: n })).outcome, 'part'); const s = await last(b); for (const u of [a, b2]) await adm('/approvals', { items: [{ id: s.id, amount: 3000 }] }, u); await tick(b); const id = await ends(b, false); assert.ok(id, String(await shows(b))); await allOwed(b); await quiet(b); assert.equal(Number((await last(b)).amount), 7000); return [b, id]; };
T('a part of what is outside the rules goes through late, when all of it is owed: what waits stops at once, by Beam or by the team; its number, and what is left goes: 90', async () => {
  for (const by of ['beam', 'team']) {
    const [b, id] = await leftFailed(); if (by === 'team') { await old(b); await ready(b); assert.equal(await stateOf(await last(b)), 'transfer'); } assert.ok(await after1(b, id)); const s = await last(b); assert.equal(s.stopReason, 'mismatch', `${by} ${await shows(b)}`); if (by === 'team') assert.equal((await open(b)).json.error, 'open_after_yes'); await tick(b); assert.equal(await beam(b), 5000);
    const k = await check(b, s.id, { number: id }); assert.deepEqual([k.outcome, k.part?.left], ['part', 4000], `${by} ${JSON.stringify(k)}`); const l = await last(b); if (by === 'team') { await ready(b); const o = ok(await open(b)); assert.equal(o.json.total, 4000); ok(await done(b, o.json.items)); } else { for (const u of [a, b2]) await adm('/approvals', { items: [{ id: l.id, amount: 4000 }] }, u); await tick(b); await ends(b, true); }
    assert.equal(await beam(b) + await bank(b), 9000, by); assert.deepEqual(await waiting(b), []); await R.whole();
  }
});
T('said not to be sent, split since, and it had been sent: what is left is not opened until the 120 was seen to, and then it is', async () => {
  const b = await paid(4); await R.cancel(b); await old(b); await ready(b); const o = ok(await open(b)); ok(await notSent(b)); const n = await byHand(b, 5000); assert.equal((await check(b, (await last(b)).id, { number: n })).outcome, 'part'); await ready(b); const [rest] = await waiting(b); assert.equal(Number(rest.amount), 7000); assert.equal(await stateOf(rest), 'transfer');
  ok(await done(b, o.json.items)); assert.equal((await waiting(b))[0].stopReason, 'mismatch'); assert.equal((await open(b)).json.error, 'open_after_yes'); const [t] = await twice(b); assert.equal(Number(t.amount), 12000); ok(await closes(b, t)); const [free] = await waiting(b); assert.deepEqual([free.id, free.stopReason, await stateOf(free)], [rest.id, 'over_days', 'transfer']); const z = ok(await open(b)); assert.equal(z.json.total, 7000); ok(await done(b, z.json.items)); assert.deepEqual(await twice(b), []); await R.whole();
});
/** 150 paid, and 2 days fewer: 60 to go back; each asking of it fails so often · then all that is left is owed as well */
const partFails = async (times) => { const b = await paid(5); ok(await fewer(b, 3)); const ids = []; for (let i = 0; i < times; i++) { await tick(b); ids.push(await ends(b, false)); assert.ok(ids.at(-1), String(await shows(b))); } return [b, ids]; };
T('more came in than is to go back, a part of it by hand, and the first asking goes through late: what is left stops, though its amount is another; its number closes it, and the team hears how much is beyond', async () => {
  const [b, [id]] = await partFails(1); await old(b); const n = await byHand(b, 2000); assert.equal((await check(b, (await last(b)).id, { number: n })).outcome, 'part'); await ready(b); assert.equal(await stateOf(await last(b)), 'transfer'); assert.ok(await after1(b, id)); const s = await last(b); assert.deepEqual([s.stopReason, Number(s.amount)], ['mismatch', 4000]); assert.equal((await open(b)).json.error, 'open_after_yes');
  const k = await check(b, s.id, { number: id }); assert.deepEqual([k.outcome, k.over], ['found', 2000], JSON.stringify(k)); assert.deepEqual(await waiting(b), []); assert.ok((await alerts(b, 'refund_twice')).some((x) => Number(x.amount) === 2000)); await R.whole();
});
T('the first failed and the second went, and the first goes through late while all the rest waits: of the new dates, or outside the rules', async () => {
  const go = async (x, first, full, left) => { const s = await last(x); assert.deepEqual([s.stopReason, Number(s.amount)], ['mismatch', full], String(await shows(x))); const k = await check(x, s.id, { number: first }); assert.deepEqual([k.outcome, k.part?.left], ['part', left], JSON.stringify(k)); const l = await last(x); for (const u of [a, b2]) await adm('/approvals', { items: [{ id: l.id, amount: left }] }, u); await tick(x); await ends(x, true); assert.equal(await beam(x), x.fee); assert.deepEqual(await waiting(x), []); await R.whole(); };
  const [held, [first]] = await partFails(1); await tick(held); assert.ok(await ends(held, true)); await R.cancel(held); await w.worker`select pay.plan_refunds()`; await quiet(held); assert.ok(await after1(held, first)); await go(held, first, 9000, 3000);
  const c = await paid(3); await noShow(c); ok(await outside(c, 3000)); await tick(c); const f = await ends(c, false); await tick(c); assert.ok(await ends(c, true), String(await shows(c))); await allOwed(c); await quiet(c); assert.ok(await after1(c, f)); await go(c, f, 6000, 3000);
});
T('what was beyond has been given back by them, and then the transfer comes back: all of it may be transferred anew', async () => {
  const b = await paid(4); await noShow(b); ok(await outside(b, 3000)); await tick(b); const id = await ends(b, false); await allOwed(b); await old(b); await ready(b); const o = ok(await open(b)); const { transfer } = ok(await done(b, o.json.items)).json; assert.ok(await after1(b, id)); const [t] = await twice(b); assert.equal(Number(t.amount), 3000); ok(await closes(b, t));
  ok(await failed(b, o.json.items[0].send, transfer)); assert.equal((await last(b)).stopReason, 'over_days', String(await shows(b))); await ready(b); const z = ok(await open(b)); assert.equal(z.json.total, 12000); ok(await done(b, z.json.items)); assert.deepEqual(await twice(b), []);
});
T('more by hand at the provider than waits: its number closes what waits, the team hears how much is beyond, and that much less is given back later', async () => {
  const why = async (b) => (await w.adm(`/refunds?q=${b.ref}`, { token: a.token })).json.items.filter((i) => i.state === 'stuck').map((i) => [i.reason, i.why]), b = await paid(5); ok(await fewer(b, 3)); await w.worker`select pay.plan_refunds()`; await quiet(b); const n = await byHand(b, 9000), s = await last(b); assert.equal(s.stopReason, 'mismatch', String(await shows(b))); assert.deepEqual(await why(b), [['mismatch', null]]);
  const k = await check(b, s.id, { number: n }); assert.deepEqual([k.outcome, k.over], ['found', 3000], JSON.stringify(k)); assert.deepEqual(await waiting(b), []); assert.deepEqual((await alerts(b, 'refund_twice')).map((x) => Number(x.amount)), [3000]); await R.whole();
  await R.cancel(b); await tick(b); await tick(b); assert.equal(await beam(b), 9000); assert.deepEqual(await why(b), [['mismatch', 'over']], String(await shows(b))); const z = await check(b, (await last(b)).id, { number: n }); assert.deepEqual([z.outcome, z.part?.back, z.part?.left], ['part', 3000, 6000], JSON.stringify(z)); const l = await last(b); for (const u of [a, b2]) await adm('/approvals', { items: [{ id: l.id, amount: 6000 }] }, u); await tick(b); await ends(b, true); assert.equal(await beam(b), 15000); assert.deepEqual(await waiting(b), []); await R.whole();
  await books(b); assert.deepEqual((await w.owner`select d.kind from pay.book_diffs d where d.about = ${n} and d.resolved_at is null`).map((d) => d.kind), [], 'the books have nothing to say of it');
});
T('beyond what waited, with no transfer of ours: in the list, closed by the amount that is seen, or gone once a later refund has taken it', async () => {
  /** 120 paid, a day fewer: 30 to go back, and somebody gives 50 at the provider */
  const beyond = async () => { const b = await paid(4); ok(await fewer(b, 3)); await w.worker`select pay.plan_refunds()`; await quiet(b); const n = await byHand(b, 5000); assert.equal((await check(b, (await last(b)).id, { number: n })).outcome, 'found'); const l = await twice(b); assert.deepEqual(l.map((t) => [Number(t.amount), t.transfer, t.transferred, t.at, t.refund, t.ref]), [[2000, null, null, null, n, b.ref]]); return [b, n, l[0]]; };
  /* another day fewer: its 30 goes by itself, and what is beyond stays */
  const [a1, , x] = await beyond(); ok(await fewer(a1, 2)); await tick(a1); await ends(a1, true); assert.equal(await beam(a1), 8000, String(await shows(a1))); assert.deepEqual((await twice(a1)).map((t) => t.id), [x.id]);
  /* called off: all that is left would be too much; by the same number it is 70 */
  const [b, n] = await beyond(); await R.cancel(b); await tick(b); assert.equal((await last(b)).stopReason, 'mismatch'); const k = await check(b, (await last(b)).id, { number: n }); assert.deepEqual([k.outcome, k.part?.back, k.part?.left], ['part', 2000, 7000]); assert.deepEqual(await twice(b), []); const l = await last(b); for (const u of [a, b2]) await adm('/approvals', { items: [{ id: l.id, amount: 7000 }] }, u); await tick(b); await ends(b, true); assert.equal(await beam(b), 12000);
  /* given back by them and closed, and then called off: all of the 90 */
  const [c, , y] = await beyond(); assert.equal((await adm(`/money/transfers/twice/${y.id}/done`, { amount: 3000 })).json.error, 'items_changed'); ok(await closes(c, y)); assert.deepEqual(await twice(c), []); assert.equal((await closes(c, y)).json.error, 'not_waiting'); await R.cancel(c); await tick(c); await ends(c, true); assert.equal(await beam(c), 14000); assert.deepEqual(await waiting(c), []); assert.equal((await R.one(w.owner`select count(*)::int as n from sys.audit_log where action = 'payment.decided' and after ->> 'what' = 'twice_done' and after ->> 'booking' = ${c.ref}`)).n, 1); await R.whole();
});
T('one of ours that had failed and went through: in the list only when there is too much, and stopped rows go on once it is closed', async () => {
  const [b, [first]] = await partFails(1); await tick(b); assert.ok(await ends(b, true)); assert.ok(await after1(b, first)); const [t] = await twice(b); assert.deepEqual([Number(t.amount), t.transfer, t.refund], [6000, null, first]); await R.cancel(b); await tick(b); assert.equal((await last(b)).stopReason, 'mismatch'); ok(await closes(b, t)); assert.equal((await last(b)).stopReason, null, String(await shows(b))); 
  const [c, id] = await leftFailed(); assert.ok(await after1(c, id)); assert.deepEqual(await twice(c), [], 'its number is for what waits'); assert.equal((await last(c)).stopReason, 'mismatch');
});
T('found by the day’s books alone, while the number is open: asked about when the transfer is written down, and they have that part beyond', async () => {
  const [b, id] = await leftFailed(); await old(b); await ready(b); const o = ok(await open(b)); assert.ok(await after1(b, id, false)); await books(b); assert.equal((await last(b)).stopReason, 'mismatch', String(await shows(b))); const { transfer } = ok(await done(b, o.json.items)).json; assert.deepEqual((await R.one(w.owner`select confirmed from pay.hand_transfers where id = ${transfer}`)).confirmed, ['refunded']); assert.deepEqual((await twice(b)).map((t) => [Number(t.amount), Number(t.transferred)]), [[3000, 7000]]);
});
T('its message lost: it is seen when the number is to be opened, or before it is sent', async () => {
  const [b, id] = await leftFailed(); await old(b); await ready(b); assert.ok(await after1(b, id, false)); await over(b, await open(b), 7000); const [c, x] = await leftFailed(); assert.ok(await after1(c, x, false)); const n = R.asked(c).length; await tick(c); assert.equal(R.asked(c).length, n); assert.equal((await last(c)).stopReason, 'mismatch');
});
T('the database asks for itself, at both ways out, with nothing said by the provider', async () => {
  const [b, id] = await leftFailed(), f = (await rows(b)).find((s) => s.providerRefundId === id), s = await last(b); await R.past((tx) => tx`insert into pay.late_refunds (send_id, refund_id, amount) values (${f.id}, ${id}, 3000)`); assert.equal((await w.worker`select step from pay.begin_refund(${s.id})`)[0].step, 'held'); assert.equal((await last(b)).stopReason, 'mismatch'); for (const on of [w.sql, w.worker]) await assert.rejects(on`select pay.over_by(array[${s.id}]::uuid[], array[${s.id}]::uuid[])`, /permission denied/);
  const [c, y] = await leftFailed(), g = (await rows(c)).find((q) => q.providerRefundId === y); await old(c); await ready(c); const { id: acc } = await account(c), z = await last(c); await R.past((tx) => tx`insert into pay.late_refunds (send_id, refund_id, amount) values (${g.id}, ${y}, 3000)`); await R.past((tx) => tx`insert into pay.money_checks (send_id, reason, for_transfer, status, outcome, result, checked_at) values (${z.id}, 'ระบบถามก่อนเปิดเลขบัญชีไปโอน', true, 'done', 'clear', '{}', clock_timestamp())`); await over(c, await adm(`/money/payout-accounts/${acc}/open`), 7000); assert.equal((await last(c)).stopReason, 'mismatch', 'and it is kept');
});

T('the answer of a moment ago does not do once the day’s books have found something since: asked anew; with nothing found it does', async () => {
  const asks = async (b) => (await w.owner`select 1 from pay.money_checks k join pay.fee_refund_sends s on s.id = k.send_id where s.booking_id = ${b.id} and k.for_transfer`).length, b = await paid(4); await R.cancel(b); await old(b); await ready(b); ok(await open(b)); ok(await notSent(b)); await books(b); ok(await open(b, { fresh: true })); assert.equal(await asks(b), 1); ok(await notSent(b));
  assert.ok(await byHand(b, 3000, false)); await books(b); const r = await open(b, { fresh: true }); assert.deepEqual([r.json.error, r.json.items?.[0].why], ['refund_stopped', 'mismatch'], r.text); assert.equal(await asks(b), 2);
  /* and it counts as gone out, whatever the provider says by then */
  const c = await paid(4); await R.cancel(c); await old(c); await ready(c); assert.ok(await byHand(c, 3000, false)); await books(c); const s = await last(c); await R.past((tx) => tx`insert into pay.money_checks (send_id, reason, for_transfer, status, outcome, result, checked_at) values (${s.id}, 'ระบบถามก่อนเปิดเลขบัญชีไปโอน', true, 'done', 'clear', '{}', clock_timestamp())`); await over(c, await open(c, { fresh: true }), 12000);
});
/** 90 owed, and 30 of it is on its way by hand at the provider when ours is asked for */
const crossed = async () => { const b = await paid(3); await R.cancel(b); await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: randomUUID(), key: randomUUID() }); mock.take(); return [b, mock.refundsOf(b.chargeId)[0].refundId]; }, rest = async (b, number) => { const s = await last(b), k = await check(b, s.id, { number }); assert.deepEqual([k.outcome, k.part?.left], ['part', 6000], `${JSON.stringify(k)} ${await shows(b)}`); const l = await last(b); for (const u of [a, b2]) await adm('/approvals', { items: [{ id: l.id, amount: 6000 }] }, u); await tick(b); await ends(b, true); assert.equal(await beam(b), 9000); assert.deepEqual(await waiting(b), []); await R.whole(); };
T('a part goes by hand while ours is asked for, and ours is refused, once or three times: its number, and the rest goes: 90', async () => {
  for (const times of [1, 3]) { const [b, n] = await crossed(); for (let i = 0; i < times; i++) await tick(b); assert.ok(R.asked(b).length > times); mock.finishRefund(n); await R.hear(); await R.runner.runOnce(); await quiet(b); assert.equal((await last(b)).stopReason, 'mismatch', String(await shows(b))); await rest(b, n); }
});
T('the same, and one asking had no answer: not split until eleven hours are over and it is not to be found; and if it had gone, it is found', async () => {
  const b = await paid(3); await R.cancel(b); await tick(b, silent(false)); assert.equal((await last(b)).status, 'sending', String(await shows(b))); const n = await byHand(b, 3000); assert.equal((await last(b)).stopReason, 'mismatch'); assert.equal((await check(b, (await last(b)).id, { number: n })).outcome, 'amount'); assert.equal((await rows(b)).length, 1); await R.hoursLater(b, 12); await rest(b, n);
  /* no word of the part, and nobody looks: the search says so */
  const c = await paid(3); await R.cancel(c); await tick(c, silent(false)); const m = await byHand(c, 3000, false); await R.hoursLater(c, 12); for (let i = 0; i < 2; i++) await tick(c); assert.deepEqual(await shows(c), ['unknown mismatch 9000']); await rest(c, m);
});

/* ---------- in any order ---------- */
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** what is owed by now, by the decisions alone */
const owes = async (b) => Number((await R.one(w.owner`select coalesce((select sum(amount) from booking.fee_part_refunds where booking_id = ${b.id}), 0) + coalesce((select amount from booking.fee_refunds where booking_id = ${b.id}), (select coalesce(sum(s.amount), 0) from pay.fee_refund_sends s where s.booking_id = ${b.id} and s.reason = 'off_rule' and s.id = s.debt_id), 0) as n`)).n);
const story = async (seed) => {
  const rand = rng(seed), pick = (l) => l[Math.floor(rand() * l.length)], b = await paid(pick([4, 5])), steps = [], S = { opened: [], bank: [], back: 0, failed: [], hand: new Set(), over: false, noShow: false, owed: false, old: false, disputed: false };
  /** what has gone out, as the provider would say and as the team has said: no word yet of a number that was opened is as good as gone */
  const out = async (but = []) => (await beam(b)) - mock.refundsOf(b.chargeId).filter((x) => x.status === 'PENDING' && S.hand.has(x.refundId)).reduce((n, x) => n + x.amount, 0) + S.bank.filter((t) => t.alive).reduce((n, t) => n + t.amount, 0) - S.back + S.opened.filter((o) => !but.includes(o.send)).reduce((n, o) => n + o.amount, 0);
  const may = async (n, but, what) => { const gone = await out(but), most = Math.min(b.fee, await owes(b)); assert.ok(gone + n <= most, `${what}: ${gone} is out, ${n} more, and the most is ${most}`); };
  const sends = async (pay) => { const before = R.asked(b).length, had = new Set(mock.refundsOf(b.chargeId).map((x) => x.refundId)), gone = await out(), was = (await rows(b)).filter((x) => ['sending', 'unknown'].includes(x.status)).map((x) => x.id); await tick(b, pay); const made = mock.refundsOf(b.chargeId).filter((x) => !had.has(x.refundId)), most = Math.min(b.fee, await owes(b));
    if (made.length) assert.ok(gone + made[0].amount <= most, `sent: ${gone} is out, ${made[0].amount} more, and the most is ${most}`); assert.ok(made.length < 2); return made.length ? made[0].amount : R.asked(b).length > before ? `asked${was.length ? ' again' : ''}` : 'nothing'; };
  const ops = {
    fewer: async () => { if (S.noShow || S.owed || S.fewer) return null; S.fewer = true; return (await fewer(b, 3)).status; },
    cancel: async () => { if (S.owed || S.noShow) return null; S.owed = true; await R.cancel(b); await w.worker`select pay.plan_refunds()`; await quiet(b); return 'owed'; },
    outside: async () => { if (S.owed) return null; if (!S.noShow) { await noShow(b); S.noShow = true; } return (await outside(b, pick([2000, 3000, 5000]))).json.error ?? 'asked'; },
    allOwed: async () => { if (!S.noShow || S.owed) return null; S.owed = true; await allOwed(b); await quiet(b); return 'owed'; },
    send: () => sends(), silent: async () => (rand() < 0.5 ? sends(silent(rand() < 0.5)) : null),
    ends: async () => { const good = rand() < 0.45, id = await ends(b, good, rand() < 0.7); if (id && !good) S.failed.push(id); return id && (good ? 'went' : 'failed'); },
    late: async () => { const id = pick(S.failed); return id ? after1(b, id, rand() < 0.6) : null; },
    byHand: async () => (await byHand(b, pick([1000, 2000, 3000, 7000, 9000]), rand() < 0.6)) && 'by hand',
    handBegins: async () => { const had = new Set(mock.refundsOf(b.chargeId).map((x) => x.refundId)); try { await R.pay.refund({ chargeId: b.chargeId, amount: pick([1000, 3000, 9000]), refundId: randomUUID(), key: randomUUID() }); } catch { return null; } S.hand.add(mock.refundsOf(b.chargeId).find((x) => !had.has(x.refundId)).refundId); return 'on its way by hand'; },
    books: async () => { if (rand() < 0.5) return null; await books(b); return 'a round'; },
    hours: async () => { if (!(await rows(b)).some((x) => ['sending', 'unknown'].includes(x.status))) return null; await R.hoursLater(b, 12); await tick(b); return 'twelve hours'; },
    number: async () => { const s = (await waiting(b)).find((x) => x.stopReason === 'mismatch'), id = pick(mock.refundsOf(b.chargeId).filter((r) => r.status === 'SUCCEEDED'))?.refundId; if (!s || !id) return null; const k = await check(b, s.id, { number: id }); return k.error ?? k.outcome; },
    yes: async () => { for (const s of await waiting(b)) if (s.status === 'needs_approval') for (const u of [a, b2]) await adm('/approvals', { items: [{ id: s.id, amount: Number(s.amount) }] }, u); if (S.old) await ready(b); return 'yes'; },
    old: async () => { if (S.old) return null; S.old = true; await old(b); await ready(b); return 'old'; },
    open: async () => { if (!S.old || !await account(b)) return null; await ready(b); if (!await account(b)) return null; const r = await open(b); if (r.status !== 200) return r.json.error; const mine = r.json.items.map((i) => i.send); await may(r.json.items.reduce((n, i) => n + i.amount, 0), mine, 'opened'); const { id } = await account(b); for (const i of r.json.items) if (!S.opened.some((o) => o.send === i.send)) S.opened.push({ ...i, account: id }); S.seen = [...(S.seen ?? []), ...r.json.items.map((i) => ({ ...i, account: id }))]; return r.json.total; },
    sent: async () => { const l = S.opened.length ? S.opened : rand() < 0.4 && S.seen?.length ? [pick(S.seen)] : []; if (!l.length) return null; const to = l[0].account, r = await done(b, l.filter((x) => x.account === to), to); if (r.status !== 200) return r.json.error; for (const x of l.filter((y) => y.account === to)) S.bank.push({ ...x, id: r.json.transfer, alive: true }); S.opened = S.opened.filter((x) => x.account !== to); return 'written down'; },
    notSent: async () => { if (!S.opened.length) return null; const r = rand() < 0.5 ? await notSent(b) : await failed(b, S.opened[0].send); if (r.status === 200) S.opened = []; return r.json.error ?? 'said'; },
    bounce: async () => { const t = pick(S.bank.filter((x) => x.alive)); if (!t) return null; const r = await failed(b, t.send, t.id, t.account); if (r.status === 200) for (const x of S.bank) if (x.id === t.id) x.alive = false; return r.json.error ?? 'came back'; },
    closes: async () => { const [t] = await twice(b); if (!t) return null; const r = await closes(b, t); if (r.status === 200) S.back += Number(t.amount); return r.json.error ?? Number(t.amount); },
    dispute: async () => { if (S.disputed || rand() < 0.6) return null; S.disputed = true; mock.chargeback(b.chargeId, 1000); mock.take(); return 'disputed'; },
    decide: async () => { const s = (await waiting(b)).find((x) => x.stopReason === 'disputed'); if (!s) return null; const k = await check(b, s.id); if (k.error) return k.error; const r = await adm(`/money/sends/${s.id}/refund-anyway`, { check: k.id }); return r.json.error ?? r.json.status; },
  };
  /** all that waits for somebody has a button that is not refused before it is pressed, or a step of the team's own */
  const ways = async () => { for (const i of (await w.adm(`/refunds?q=${b.ref}`, { token: a.token })).json.items) if (i.state === 'stuck') assert.ok(i.can.length || ['account', 'wait', 'approve', 'transfer'].includes(i.hand) || ['approval', 'over_cap', 'no_answer', 'paused', 'late'].includes(i.reason), `no way on: ${i.reason} ${i.hand} ${i.step} ${i.amount}`); };
  /** a person goes on with all that is left, by what the page has, until nothing waits */
  const LIVE = ['planned', 'needs_approval', 'ready', 'sending', 'sent', 'unknown', 'manual'], finish = async () => {
    const live = async () => (await rows(b)).filter((x) => LIVE.includes(x.status) && x.stopReason !== 'closed');
    for (let k = 0; k < 16 && (await live()).length; k++) {
      if (S.opened.length) { await notSent(b); S.opened = []; } await ends(b, true); if ((await live()).some((x) => ['sending', 'unknown'].includes(x.status))) await R.hoursLater(b, 12); await tick(b); await ends(b, true); for (const t of await twice(b)) { const r = await closes(b, t); if (r.status === 200) S.back += Number(t.amount); }
      for (const x of await live()) {
        if (x.stopReason === 'disputed') { const c = await check(b, x.id); steps.push(`. disputed: ${c.error ?? (await adm(`/money/sends/${x.id}/refund-anyway`, { check: c.id })).json.error ?? 'goes on'}`); }
        else if (x.stopReason === 'mismatch' || (x.status === 'unknown' && !x.stopReason)) { let did = null; for (const m of mock.refundsOf(b.chargeId).filter((y) => y.status === 'SUCCEEDED')) { const c = await check(b, x.id, { number: m.refundId }); if (['found', 'part'].includes(c.outcome)) { did = c.outcome; break; } did = c.outcome ?? c.error; } if (!['found', 'part'].includes(did)) { const c = await check(b, x.id); did = `${did}, ${c.error ?? (await adm(`/money/sends/${x.id}/not-refunded`, { check: c.id })).json.error ?? 'not refunded'}`; } steps.push(`. number: ${did}`); }
        else if (x.status === 'planned' && x.stopReason) for (const what of ['cannot', 'manual']) await adm(`/money/sends/${x.id}/${what}`);
      }
      await ops.yes(); const l = await waiting(b); if (l.some((x) => x.status === 'manual')) { S.old = true; await ready(b); if (await account(b)) { steps.push(`. open: ${await ops.open()}`); if (S.opened.length) steps.push(`. sent: ${await ops.sent()}`); } }
    }
    assert.deepEqual((await live()).map((x) => `${x.status} ${x.stopReason} ${x.amount}`), [], 'what waits could not be brought to an end'); const has = (await beam(b)) + S.bank.filter((t) => t.alive).reduce((n, t) => n + t.amount, 0) - S.back; assert.ok(has >= await owes(b), `they have ${has} of ${await owes(b)}`);
  };
  const names = [...Object.keys(ops), 'send', 'send', 'ends', 'ends', 'late', 'late', 'open', 'sent', 'number', 'yes'];
  try {
    await ops[pick(['fewer', 'outside', 'cancel'])](); for (let i = 0; i < 30 && steps.length < 10 + (seed % 6); i++) {
      const name = pick(names), r = await ops[name](); if (r === null || r === false) continue; steps.push(`${name}: ${r}`); await ways();
      /* more than was owed, and we have been told so: the team was told as well */
      const has = (await beam(b)) + S.bank.filter((t) => t.alive).reduce((n, t) => n + t.amount, 0) - S.back; if (has > await owes(b)) { await R.run(b, R.runner); await quiet(b); await w.worker`select pay.plan_refunds()`; const l = await alerts(b); S.over ||= l.some((x) => ['refund_twice', 'refund_conflict', 'mismatch', 'refund_not_ours', 'refund_mismatch'].includes(x.what)); if (!S.over) S.quiet = `${name}: they have ${has} of ${await owes(b)}, and nobody was told: ${l.map((x) => x.what)}`; else S.quiet = null; }
    }
    /* told by the day's books at the latest: whatever is seen at the provider now */
    if (S.quiet) { for (const r of mock.refundsOf(b.chargeId)) if (r.status === 'SUCCEEDED') await R.send(mock.sign('refund.succeeded', JSON.stringify(r))); await R.runner.runOnce(); assert.ok((await alerts(b)).some((x) => ['refund_twice', 'refund_conflict', 'mismatch', 'refund_not_ours'].includes(x.what)), S.quiet); }
    await finish(); assert.equal((await R.items(b)).reduce((n, i) => n + Number(i.amount), 0), await owes(b), 'every baht owed is in one place, once');
  } catch (e) { e.message = `seed ${seed}\n  ${steps.join('\n  ')}\n  rows: ${(await shows(b)).join(', ')}\n${e.message}`; throw e; }
  return steps.length;
};
for (let k = 0; k < 10; k++) T(`in any order, seeds ${k * 20 + 1} to ${k * 20 + 20}: nothing goes out beyond what came in or what is owed, and what they have beyond by other ways is told`, async () => { const bad = []; for (let seed = k * 20 + 1; seed <= k * 20 + 20; seed++) try { await story(seed); } catch (e) { bad.push(e.message.slice(0, 1500)); } assert.equal(bad.length, 0, bad.join('\n----\n')); });
