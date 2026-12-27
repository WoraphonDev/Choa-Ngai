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
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, dir, a, b2;
before(async () => {
  if (SKIP) return; dir = mkdtempSync(join(tmpdir(), 'never-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R);
  const admin = async () => { const u = await w.newUser('never'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await admin(); b2 = await admin(); await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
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
const quiet = (b) => R.past((tx) => tx`update pay.fee_refund_sends set lease_until = now() + interval '1 hour' where booking_id = ${b.id}`), tick = async (b) => { await R.run(b); await quiet(b); };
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
const open = async (b, who = a) => { await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '11 minutes' where for_transfer and send_id in (select id from pay.fee_refund_sends where booking_id = ${b.id})`); const { id } = await account(b); return R.answering(() => adm(`/money/payout-accounts/${id}/open`, {}, who)); };
/** the transfer of these written down, once what is asked was seen */
const done = async (b, items, to) => {
  const post = async (confirmed) => { const f = new FormData(); f.set('data', JSON.stringify({ items: items.map((s) => ({ send: s.send ?? s.id, amount: Number(s.amount) })), total: items.reduce((n, s) => n + Number(s.amount), 0), account: to ?? (await account(b)).id, bankRef: `T${randomUUID()}`, at: new Date().toISOString(), reason: 'โอนตามสลิปแล้ว', confirmed })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' }));
    const x = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }), text = await x.text(); return { status: x.status, text, json: JSON.parse(text) }; }; const r = await post([]); return r.json.error === 'confirm_needed' ? post(r.json.why) : r;
};
const notSent = async (b) => adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`), failed = async (b, send, transfer, to) => adm(`/money/transfers/${send}/failed`, { account: to ?? (await account(b)).id, ...(transfer && { transfer }) });
const twice = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref), closes = async (b, x) => adm(`/money/transfers/twice/${x.transfer}/done`, { amount: Number(x.amount) }), alerts = async (b, what) => (await w.owner`select what, amount from pay.team_alerts where booking_ref = ${b.ref} order by created_at`).filter((x) => !what || x.what === what);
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
T('its message lost: it is seen when the number is to be opened, or before it is sent', async () => {
  const [b, id] = await leftFailed(); await old(b); await ready(b); assert.ok(await after1(b, id, false)); await over(b, await open(b), 7000); const [c, x] = await leftFailed(); assert.ok(await after1(c, x, false)); const n = R.asked(c).length; await tick(c); assert.equal(R.asked(c).length, n); assert.equal((await last(c)).stopReason, 'mismatch');
});
T('the database asks for itself, at both ways out, with nothing said by the provider', async () => {
  const [b, id] = await leftFailed(), f = (await rows(b)).find((s) => s.providerRefundId === id), s = await last(b); await R.past((tx) => tx`insert into pay.late_refunds (send_id, refund_id, amount) values (${f.id}, ${id}, 3000)`); assert.equal((await w.worker`select step from pay.begin_refund(${s.id})`)[0].step, 'held'); assert.equal((await last(b)).stopReason, 'mismatch'); for (const on of [w.sql, w.worker]) await assert.rejects(on`select pay.over_by(array[${s.id}]::uuid[], array[${s.id}]::uuid[])`, /permission denied/);
  const [c, y] = await leftFailed(), g = (await rows(c)).find((q) => q.providerRefundId === y); await old(c); await ready(c); const { id: acc } = await account(c), z = await last(c); await R.past((tx) => tx`insert into pay.late_refunds (send_id, refund_id, amount) values (${g.id}, ${y}, 3000)`); await R.past((tx) => tx`insert into pay.money_checks (send_id, reason, for_transfer, status, outcome, result, checked_at) values (${z.id}, 'ระบบถามก่อนเปิดเลขบัญชีไปโอน', true, 'done', 'clear', '{}', clock_timestamp())`); await over(c, await adm(`/money/payout-accounts/${acc}/open`), 7000); assert.equal((await last(c)).stopReason, 'mismatch', 'and it is kept');
});

/* ---------- in any order ---------- */
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** what is owed by now, by the decisions alone */
const owes = async (b) => Number((await R.one(w.owner`select coalesce((select sum(amount) from booking.fee_part_refunds where booking_id = ${b.id}), 0) + coalesce((select amount from booking.fee_refunds where booking_id = ${b.id}), (select coalesce(sum(s.amount), 0) from pay.fee_refund_sends s where s.booking_id = ${b.id} and s.reason = 'off_rule' and s.id = s.debt_id), 0) as n`)).n);
const story = async (seed) => {
  const rand = rng(seed), pick = (l) => l[Math.floor(rand() * l.length)], b = await paid(pick([4, 5])), steps = [], S = { opened: [], bank: [], back: 0, told: new Set(), failed: [], over: false, noShow: false, owed: false, old: false, disputed: false };
  /** what has gone out, as the provider would say and as the team has said: no word yet of a number that was opened is as good as gone */
  const out = async (but = []) => (await beam(b)) + S.bank.filter((t) => t.alive).reduce((n, t) => n + t.amount, 0) - S.back + S.opened.filter((o) => !but.includes(o.send)).reduce((n, o) => n + o.amount, 0);
  const may = async (n, but, what) => { const gone = await out(but), most = Math.min(b.fee, await owes(b)); assert.ok(gone + n <= most, `${what}: ${gone} is out, ${n} more, and the most is ${most}`); };
  const ops = {
    fewer: async () => { if (S.noShow || S.owed || S.fewer) return null; S.fewer = true; return (await fewer(b, 3)).status; },
    cancel: async () => { if (S.owed || S.noShow) return null; S.owed = true; await R.cancel(b); await w.worker`select pay.plan_refunds()`; await quiet(b); return 'owed'; },
    outside: async () => { if (S.owed) return null; if (!S.noShow) { await noShow(b); S.noShow = true; } return (await outside(b, pick([2000, 3000, 5000]))).json.error ?? 'asked'; },
    allOwed: async () => { if (!S.noShow || S.owed) return null; S.owed = true; await allOwed(b); await quiet(b); return 'owed'; },
    send: async () => { const before = R.asked(b).length, had = new Set(mock.refundsOf(b.chargeId).map((r) => r.refundId)), gone = await out(); await tick(b); const more = R.asked(b).slice(before), made = mock.refundsOf(b.chargeId).filter((r) => !had.has(r.refundId)); if (!more.length) return 'nothing'; assert.equal(more.length, 1); const n = more[0].body.amount, most = Math.min(b.fee, await owes(b)); assert.ok(gone + n <= most, `sent: ${gone} is out, ${n} more, and the most is ${most}`); return `${n} ${made.length ? 'taken' : 'refused'}`; },
    ends: async () => { const good = rand() < 0.45, id = await ends(b, good, rand() < 0.7); if (id && !good) S.failed.push(id); return id && (good ? 'went' : 'failed'); },
    late: async () => { const id = pick(S.failed); return id ? after1(b, id, rand() < 0.6) : null; },
    byHand: async () => (await byHand(b, pick([1000, 2000, 3000]), rand() < 0.6)) && 'by hand',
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
  const names = [...Object.keys(ops), 'send', 'send', 'ends', 'ends', 'late', 'late', 'open', 'sent', 'number', 'yes'];
  try {
    await ops[pick(['fewer', 'outside', 'cancel'])](); for (let i = 0; i < 30 && steps.length < 10 + (seed % 6); i++) {
      const name = pick(names), r = await ops[name](); if (r === null || r === false) continue; steps.push(`${name}: ${r}`);
      /* more than was owed, and we have been told so: the team was told as well */
      const has = (await beam(b)) + S.bank.filter((t) => t.alive).reduce((n, t) => n + t.amount, 0) - S.back; if (has > await owes(b)) { await R.run(b, R.runner); await quiet(b); await w.worker`select pay.plan_refunds()`; const l = await alerts(b); S.over ||= l.some((x) => ['refund_twice', 'refund_conflict', 'mismatch', 'refund_not_ours', 'refund_mismatch'].includes(x.what)); if (!S.over) S.quiet = `${name}: they have ${has} of ${await owes(b)}, and nobody was told: ${l.map((x) => x.what)}`; else S.quiet = null; }
    }
    /* told by the day's books at the latest: whatever is seen at the provider now */
    if (S.quiet) { for (const r of mock.refundsOf(b.chargeId)) if (r.status === 'SUCCEEDED') await R.send(mock.sign('refund.succeeded', JSON.stringify(r))); await R.runner.runOnce(); assert.ok((await alerts(b)).some((x) => ['refund_twice', 'refund_conflict', 'mismatch', 'refund_not_ours'].includes(x.what)), S.quiet); }
    assert.equal((await R.items(b)).reduce((n, i) => n + Number(i.amount), 0), await owes(b), 'every baht owed is in one place, once');
  } catch (e) { e.message = `seed ${seed}\n  ${steps.join('\n  ')}\n  rows: ${(await shows(b)).join(', ')}\n${e.message}`; throw e; }
  return steps.length;
};
for (let k = 0; k < 10; k++) T(`in any order, seeds ${k * 20 + 1} to ${k * 20 + 20}: nothing goes out beyond what came in or what is owed, and what they have beyond by other ways is told`, async () => { const bad = []; for (let seed = k * 20 + 1; seed <= k * 20 + 20; seed++) try { await story(seed); } catch (e) { bad.push(e.message.slice(0, 1500)); } assert.equal(bad.length, 0, bad.join('\n----\n')); });
