/* A refund that was sent, and nobody knows whether it went (KickRent spec 3.15; 0154): the traveller disputes the payment meanwhile, or the day ends before it is sent again.
   As in money.test.js, what counts is what went out of the pretend Beam, and it is never more than what was owed. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PayError } from '../pay/errors.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, ta, tb, ids;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); await R.past((tx) => tx`delete from core.platform_owner`);
  const team = async () => { const u = await w.newUser('noans'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; const a = await team(), b = await team(); [ta, tb, ids] = [a.token, b.token, [a.id, b.id]]; });
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner(ids)}`; await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); mock.take(); await fn(); });
const post = (path, body = {}, token = ta) => w.adm(path, { method: 'POST', token, body: { reason: 'ตรวจกับผู้ให้บริการแล้ว', ...body } }), says = (r) => [r.status, r.json.error ?? r.json.status];
const last = async (b) => (await R.sends(b)).at(-1), item = async (b) => { const s = await last(b); return (await w.adm(`/refunds?q=${b.ref}`, { token: ta })).json.items.find((i) => i.id === s.id); };
const yes = async (id) => { const [s] = await w.owner`select amount from pay.fee_refund_sends where id = ${id}`; const r = await post('/approvals', { items: [{ id, amount: Number(s.amount) }] }, tb); assert.equal(r.json.items?.[0].status, 'ready', r.text); };
const check = async (b, body = {}) => { const r = await post(`/money/sends/${(await last(b)).id}/check`, body); assert.equal(r.status, 202, r.text); await R.runner.runOnce(); return { id: r.json.check, ...(await w.adm(`/money/checks/${r.json.check}`, { token: ta })).json }; };
const alerts = async (b) => (await w.owner`select what from pay.team_alerts where booking_ref = ${b.ref} and kind = 'dispute' order by created_at`).map((x) => x.what);
/** sent, its answer lost, and then disputed · how: 'before' it never got there, 'after' it did · unknown: its eleven hours were over first */
const lift = () => R.past((tx) => tx`delete from pay.refund_pauses`);   // several without an answer, and all of them would wait: not what is asked here
const disputed = async (how, { unknown = false } = {}) => { await lift(); const b = await R.owed(); mock.trouble(how, { on: 'refunds' }); await R.run(b); assert.deepEqual(await R.states(b), ['sending']); if (unknown) { await R.hoursLater(b, 12); await R.run(b); await R.run(b); assert.deepEqual(await R.states(b), ['unknown']); } mock.chargeback(b.chargeId); await R.run(b); assert.deepEqual(await R.states(b), [unknown ? 'unknown disputed' : 'sending disputed']); return b; };
const DECIDE = ['close', 'refund-anyway'], decide = async (b, what, k) => post(`/money/sends/${(await last(b)).id}/${what}`, { check: k.id });

T('disputed while on its way: never sent again, asked about until eleven hours are over, and then a person may close it or give it back all the same', async () => {
  for (const what of DECIDE) {
    const b = await disputed('before'), n = R.asked(b).length; for (let i = 0; i < 4; i++) await R.run(b); assert.equal(R.asked(b).length, n, 'not sent again'); let i = await item(b); assert.deepEqual([i.reason, i.can], ['disputed', ['check', 'number']]); const s = await last(b); assert.equal(new Date(i.decideFrom) - s.firstSentAt, 11 * 3600_000);
    const early = await check(b); for (const x of DECIDE) assert.deepEqual(says(await decide(b, x, early)), [409, 'answer_waits']); 
    await R.past((tx) => tx`update pay.fee_refund_sends set first_sent_at = clock_timestamp() - interval '11 hours' + interval '2 seconds' where id = ${s.id}`); const just = await check(b); assert.deepEqual(says(await decide(b, what, just)), [409, 'answer_waits']); await new Promise((ok) => { setTimeout(ok, 2100); }); assert.deepEqual(says(await decide(b, what, just)), [409, 'check_first'], 'asked before the time was over');
    await R.run(b); assert.deepEqual(await R.states(b), ['unknown disputed']); i = await item(b); assert.deepEqual(i.can, ['check', 'number', ...DECIDE]); assert.equal(R.asked(b).length, n);
    const k = await check(b), r = await decide(b, what, k); if (what === 'close') { assert.deepEqual(says(r), [200, 'closed'], r.text); await R.run(b); assert.equal(await R.out(b.chargeId), 0); assert.deepEqual((await item(b)).can, ['reopen']); }
    else { assert.deepEqual(says(r), [200, 'needs_approval'], r.text); await R.run(b); assert.equal(await R.out(b.chargeId), 0, 'one is not enough'); await yes(r.json.send); for (let j = 0; j < 3; j++) { await R.run(b); await R.end(b); } await R.run(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await last(b)).status, 'succeeded'); }
    await R.whole();
  }
});
T('the same while it is still `sending` as we have it, and for one that was unknown before the dispute', async () => {
  const b = await disputed('before'); await R.hoursLater(b, 12); const [q] = await w.owner`select id from pay.fee_refund_sends where booking_id = ${b.id}`; await w.owner`update pay.fee_refund_sends set lease_until = 'infinity' where id = ${q.id}`; const k = await check(b); assert.deepEqual(await R.states(b), ['sending disputed']); assert.deepEqual(says(await decide(b, 'close', k)), [200, 'closed']);
  const x = await disputed('before', { unknown: true }); assert.deepEqual((await item(x)).can, ['check', 'number', ...DECIDE]); const r = await decide(x, 'refund-anyway', await check(x)); assert.deepEqual(says(r), [200, 'needs_approval'], r.text); await R.whole();
});
T('it had gone back after all: written down as it is, by asking alone, by a message, by the check, or by its number, and the team hears that it was disputed after', async () => {
  const over = async (b, by) => { assert.deepEqual(await R.states(b), ['succeeded'], by); assert.deepEqual(await alerts(b), ['before_refund', 'after_refund'], by); assert.equal(await R.out(b.chargeId), 3000); assert.equal(R.asked(b).length, 1); await R.runner.runOnce(); assert.equal((await R.told(b)).length, 1); await R.whole(); };
  const a = await disputed('after'); await R.end(a); mock.take(); await R.run(a); await over(a, 'asking'); const late = await disputed('after'); await R.hoursLater(late, 13); await R.run(late); await R.end(late); mock.take(); await R.run(late); await over(late, 'after eleven hours');
  const m = await disputed('after'); await R.end(m); await R.hear(); await R.runner.runOnce(); await over(m, 'a message'); const quiet = (b) => w.owner`update pay.fee_refund_sends set lease_until = 'infinity' where booking_id = ${b.id}`;
  const c = await disputed('after'); await R.end(c); mock.take(); await quiet(c); await check(c); await over(c, 'the check'); const n = await disputed('after'), number = mock.refundsOf(n.chargeId)[0].refundId; await quiet(n); assert.equal((await check(n, { number })).outcome, 'not_done'); await R.end(n); mock.take(); assert.equal((await check(n, { number })).outcome, 'found'); await over(n, 'its number');
});
T('given back by hand at the provider, or a list that cannot be read: nobody may close it or send it anew by that', async () => {
  const b = await disputed('before'); await R.hoursLater(b, 12); await R.run(b); await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: crypto.randomUUID(), key: crypto.randomUUID() }); await R.end(b); mock.take(); const k = await check(b); for (const x of DECIDE) assert.deepEqual(says(await decide(b, x, k)), [409, 'refund_exists']); assert.deepEqual((await item(b)).can, ['check', 'number'], 'nor is it offered');
  const c = await disputed('before'); await R.hoursLater(c, 12); await R.run(c); for (const [set, error] of [['{"unread": 1}', 'check_unclear'], ['{"seen": false}', 'check_unclear'], ['{"refunds": null}', 'refund_exists']]) { const j = await check(c); await R.past((tx) => tx`update pay.money_checks set result = result || ${set}::text::jsonb where id = ${j.id}`); for (const x of DECIDE) assert.deepEqual(says(await decide(c, x, j)), [409, error], set); }
  assert.equal(await R.out(b.chargeId, c.chargeId), 3000);
});
T('to be given back all the same, and only then the first one is heard of: it does not go twice', async () => {
  const b = await disputed('after', { unknown: true }), r = await decide(b, 'refund-anyway', await check(b)); assert.deepEqual(says(r), [200, 'needs_approval'], r.text); await R.end(b); mock.take(); await yes(r.json.send); for (let i = 0; i < 3; i++) await R.run(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal(R.asked(b).length, 1); assert.deepEqual((await R.states(b)).at(-1), 'ready mismatch'); assert.equal((await check(b, { number: mock.refundsOf(b.chargeId)[0].refundId })).outcome, 'found'); assert.deepEqual((await R.sends(b)).map((s) => s.status), ['succeeded', 'cancelled']); assert.equal(await R.out(b.chargeId), 3000);
});

/* ---------- the number of the one before ---------- */
/** nobody knows whether it went, disputed since or not */
const unsure = async (what) => { if (what === 'refund-anyway') return disputed('before', { unknown: true }); await lift(); const b = await R.owed(); mock.trouble('before', { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 12); await R.run(b); await R.run(b); assert.deepEqual(await R.states(b), ['unknown']); return b; };
/** of such a one a person said that it had not, or to give it back all the same, and two said yes: the second is ready. The first had this number → [the booking, how often Beam was asked] */
const numbered = async (what, number) => {
  const b = await unsure(what), first = await last(b), r = await decide(b, what, await check(b)); assert.deepEqual(says(r), [200, 'needs_approval'], r.text); await yes(r.json.send); const id = await number(b, first); await R.past((tx) => tx`update pay.fee_refund_sends set provider_refund_id = ${id} where id = ${first.id}`); return [b, R.asked(b).length];
};
const none = async () => `re_none${crypto.randomUUID().slice(0, 8)}`, pending = async (b, first) => { await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: first.id, key: crypto.randomUUID() }); return mock.refundsOf(b.chargeId).at(-1).refundId; };
const says1 = (kind, code) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, readRefund: async () => { throw new PayError(kind, code, { command: 'readRefund' }); } });
T('Beam has nothing of the number of the one before: it did not go by it, and the second is sent, once', async () => {
  for (const what of ['not-refunded', 'refund-anyway']) { const [b, n] = await numbered(what, none); for (let i = 0; i < 3; i++) { await R.run(b); await R.end(b); } await R.run(b); assert.equal(R.asked(b).length, n + 1, what); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await last(b)).status, 'succeeded'); await R.whole(); }
});
T('the one before is on its way there: the second is not sent, and stops for a person', async () => {
  for (const what of ['not-refunded', 'refund-anyway']) { const [b, n] = await numbered(what, pending); for (let i = 0; i < 2; i++) await R.run(b); assert.equal(R.asked(b).length, n, what); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await R.states(b)).at(-1), 'ready mismatch'); }
});
T('no answer about the one before, or a refusal that says something else: not sent, and asked about again', async () => {
  for (const what of ['not-refunded', 'refund-anyway']) { const [b, n] = await numbered(what, none); for (const pay of [says1('retry', 'timeout'), says1('refused', 'UNAUTHORIZED_ERROR'), says1('unknown', 'NOT_FOUND_ERROR')]) { await R.run(b, R.runnerWith({ pay })); assert.equal(R.asked(b).length, n, what); assert.equal((await R.states(b)).at(-1), 'ready'); } assert.equal(await R.out(b.chargeId), 0); await R.run(b); assert.equal(R.asked(b).length, n + 1); }
});

T('asked about by a person, and Beam has nothing of the number that we have: it can be decided on, and the money goes once', async () => {
  for (const what of ['not-refunded', 'refund-anyway']) {
    const b = await unsure(what), s = await last(b), id = await none(), n = R.asked(b).length; await R.past((tx) => tx`update pay.fee_refund_sends set provider_refund_id = ${id} where id = ${s.id}`);
    /* no answer, a refusal that says something else, or a number of their own list that they do not have: not by that */
    const by = async (pay) => { const r = await post(`/money/sends/${s.id}/check`); await R.past((tx) => tx`update pay.fee_refund_sends set lease_until = 'infinity' where id = ${s.id}`); await R.runnerWith({ pay }).runOnce(); return decide(b, what, { id: r.json.check }); };
    assert.deepEqual(says(await by(says1('retry', 'timeout'))), [409, 'check_first'], what); assert.deepEqual(says(await by(says1('refused', 'UNAUTHORIZED_ERROR'))), [409, 'check_unclear'], what);
    const listed = { ...says1('refused', 'NOT_FOUND_ERROR'), transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, rows: [...p.rows, { transactionId: id, type: 'REFUND', gross: 3000, fee: 0, vat: 0, net: 3000, reference: o.reference, linkId: null, at: new Date() }], total: p.total + 1 }; } }; assert.deepEqual(says(await by(listed)), [409, 'check_unclear'], what);
    const k = await check(b); assert.deepEqual([k.unread, k.refunds], [0, []]); const r = await decide(b, what, k); assert.deepEqual(says(r), [200, 'needs_approval'], r.text); await yes(r.json.send); for (let i = 0; i < 3; i++) { await R.run(b); await R.end(b); } await R.run(b); assert.equal(R.asked(b).length, n + 1, what); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await last(b)).status, 'succeeded'); await R.whole();
  }
});

/** to be given back all the same, two said so, and by then it is one for the team to transfer (0148) */
const byHand = async () => { const b = await disputed('after', { unknown: true }), r = await decide(b, 'refund-anyway', await check(b)); await yes(r.json.send); await R.paidDaysAgo(b, 61); await R.run(b); await R.run(b); assert.equal((await last(b)).status, 'manual'); return b; };
T('given back all the same, and it is the team that is to transfer it: the first one is heard of after all, and there is nothing left to transfer', async () => {
  const b = await byHand(); assert.deepEqual((await item(b)).can, []); assert.equal((await item(b)).decideFrom, null); await R.end(b); await R.hear(); await R.runner.runOnce(); assert.deepEqual((await R.sends(b)).map((s) => s.status), ['succeeded', 'cancelled']); assert.equal(await R.out(b.chargeId), 3000); assert.equal(R.asked(b).length, 1); await R.whole();
});
T('disputed while the team is to transfer it: that is decided on as before, with no hours to wait for', async () => {
  const b = await R.owed({}, {}); await R.paidDaysAgo(b, 61); await R.run(b); await R.run(b); assert.equal((await last(b)).status, 'manual'); mock.chargeback(b.chargeId, null, { tell: true }); await R.hear(); await R.runner.runOnce(); const i = await item(b); assert.deepEqual([i.reason, i.can, i.decideFrom], ['disputed', ['check', ...DECIDE], null]); const r = await decide(b, 'close', await check(b)); assert.deepEqual(says(r), [200, 'closed'], r.text); assert.equal(await R.out(b.chargeId), 0);
});

/* ---------- the day's cap ---------- */
const cap = async (n, fn) => { const was = await R.set('money.refund_day_cap', n); await R.past((tx) => tx`delete from pay.refund_days`); try { await fn(); } finally { await w.set('money.refund_day_cap', was); } };
const days = async () => (await w.owner`select pay.today() - day as ago, auto_amount from pay.refund_days where mode = 'mock' order by day`).map((d) => [d.ago, Number(d.autoAmount)]);
const yesterday = (b) => R.past(async (tx) => { await tx`update pay.refund_days set day = day - 1`; await tx`update pay.fee_refund_sends set cap_day = cap_day - 1, first_sent_at = first_sent_at - interval '1 hour' where booking_id = ${b.id}`; });
const unsent = async () => { const b = await R.owed(); mock.trouble('before', { on: 'refunds' }); await R.run(b); assert.deepEqual(await R.states(b), ['sending']); return b; };
T('sent again after midnight: it counts in the cap of the day it goes, and no more than that goes in a day', () => cap(3000, async () => {
  const b = await unsent(); await yesterday(b); assert.deepEqual(await days(), [[1, 3000]]); await R.run(b); assert.deepEqual(await R.states(b), ['sent']); assert.deepEqual(await days(), [[1, 0], [0, 3000]]); const x = await R.owed(); await R.run(x); assert.deepEqual(await R.states(x), ['needs_approval'], 'the cap is reached'); assert.equal(await R.out(b.chargeId, x.chargeId), 3000);
  await R.end(b, false); await R.run(b); assert.deepEqual((await days())[0], [1, 0], 'one that failed is taken from the day it counted in');
}));
T('the new day is full already: it waits, and goes when there is room, or is looked for when its eleven hours are over', () => cap(3000, async () => {
  const b = await unsent(); await yesterday(b); const x = await R.owed(); await R.run(x); assert.deepEqual(await R.states(x), ['sent']); const n = R.asked(b).length; await R.run(b); await R.run(b); assert.equal(R.asked(b).length, n); const s = await last(b); assert.deepEqual([s.status, s.lastError], ['sending', 'day_full']); assert.deepEqual(await days(), [[1, 3000], [0, 3000]]);
  await R.set('money.refund_day_cap', 6000); await R.run(b); assert.deepEqual(await R.states(b), ['sent']); assert.deepEqual(await days(), [[1, 0], [0, 6000]]); await R.set('money.refund_day_cap', 3000);
  await R.past((tx) => tx`delete from pay.refund_days`); await R.set('money.refund_day_cap', 3000); const c = await unsent(); await yesterday(c); const y = await R.owed(); await R.run(y); await R.run(c); await R.hoursLater(c, 11); await R.run(c); assert.deepEqual(await R.states(c), ['unknown']); assert.equal(await R.out(c.chargeId), 0);
}));
T('many at once after midnight, more than the cap: never more than the cap goes, and the days add up', () => cap(12_000, async () => {
  const all = await R.owedMany(4); mock.always('before', { on: 'refunds' }); for (const b of all) { await lift(); await R.run(b); } mock.always(null); await lift(); assert.deepEqual((await Promise.all(all.map(R.states))).flat(), Array(4).fill('sending')); await R.past((tx) => tx`update pay.refund_days set day = day - 1`); await R.past((tx) => tx`update pay.fee_refund_sends set cap_day = cap_day - 1, first_sent_at = first_sent_at - interval '1 hour' where booking_id = any(${all.map((b) => b.id)}::uuid[])`);
  await R.set('money.refund_day_cap', 6000); await w.owner`update pay.fee_refund_sends set lease_until = null where booking_id = any(${all.map((b) => b.id)}::uuid[])`; await Promise.all([R.runner.runOnce(), R.runnerWith().runOnce(), R.runnerWith().runOnce()]); for (const b of all) await R.run(b); assert.equal(await R.out(...all.map((b) => b.chargeId)), 6000); assert.deepEqual(await days(), [[1, 6000], [0, 6000]]);
}));
T('one that people approved is in no day’s cap, sent again or not', () => cap(0, async () => {
  const b = await R.owed(); await R.run(b); const s = await last(b); const [{ amount }] = await w.owner`select amount from pay.fee_refund_sends where id = ${s.id}`; await post('/approvals', { items: [{ id: s.id, amount: Number(amount) }] }); await yes(s.id); mock.trouble('before', { on: 'refunds' }); await R.run(b); assert.deepEqual(await R.states(b), ['sending']); await R.past((tx) => tx`update pay.fee_refund_sends set first_sent_at = first_sent_at - interval '1 hour' where id = ${s.id}`); await R.run(b); assert.deepEqual(await R.states(b), ['sent']); assert.equal((await days()).reduce((n, [, x]) => n + x, 0), 0);
}));

/* ---------- never more than what is owed ---------- */
T('a refund that would make more than what is owed is refused by the database as it is written, whatever the payment has room for', async () => {
  const at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' }), b = await R.paid({}, { extra: at(4) }), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q; assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200);
  const more = (s, over) => w.owner`insert into pay.fee_refund_sends ${w.owner({ provider: s.provider, mode: s.mode, fee_charge_id: s.feeChargeId, booking_id: s.bookingId, reason: s.reason, amount: 100, ...over })}`; const [p] = await R.sends(b); await assert.rejects(more(p, { part_refund_id: p.partRefundId }), /refund_over_owed/);
  const c = await R.owed(); await w.worker`select pay.plan_refunds()`; const [f] = await R.sends(c); await R.past((tx) => tx`update pay.fee_charges set amount = amount + 5000 where id = ${f.feeChargeId}`); await assert.rejects(more(f, { fee_refund_id: f.feeRefundId }), /refund_over_owed/); await R.past((tx) => tx`update pay.fee_charges set amount = amount - 5000 where id = ${f.feeChargeId}`);
});
