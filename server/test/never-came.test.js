/* A refund that stopped because the provider never had the payment (KickRent spec 3.13, 3.15; 0152): an admin closes it with nothing given back, once the provider has just said so
   by the payment's own number and the last whole round of the books lacks it too. Found later, by the books or by a message, it opens by itself, once, and every admin hears.
   What counts is what went out of the pretend Beam. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { tellAdmins } from '../pay/alerts.js';
import { createBooks } from '../pay/books.js';
import { settle } from '../pay/settle.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, a, sup;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 4 }); await R.foreign();
  await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`);   // rounds other files began, some of them hours from now: over before any refund of this file is stopped
  const team = async (role) => { const u = await w.newUser('never'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, ${role})`; if (role === 'admin') await w.adminFor(u.id, 30); return u; }; a = await team('admin'); sup = await team('support'); });
after(async () => { if (SKIP) return; await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, sup.id])}`; await db.end(); await R.close(); });
const quiet = () => R.past((tx) => tx`update pay.team_alerts set sent_at = clock_timestamp() - interval '2 hours'`), T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); mock.take(); await quiet(); await fn(); });
const WHY = 'ผู้ให้บริการยืนยันว่าไม่มีรายการนี้', SITE = { siteUrl: 'https://example.test' }, same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over });
const post = (path, body, u = a) => w.adm(path, { method: 'POST', token: u.token, body: { reason: WHY, ...body } }), last = async (b) => (await R.sends(b)).at(-1), stop = async (b) => (await last(b)).stopReason;
/** the provider is asked, as a person has it asked → the number of the asking */
const ask = async (b, pay) => { const r = await post(`/money/sends/${(await last(b)).id}/check`); assert.equal(r.status, 202, r.text); await (pay ? R.runnerWith({ pay }) : R.runner).runOnce(); return r.json.check; };
const close = async (b, check, body = {}, u = a) => { const r = await post(`/money/sends/${(await last(b)).id}/never-came`, { check, ...body }, u); return r.status === 200 ? r.json.status : r.json.error; };
/** a round of the books, whole unless `pay` reads less of it */
const books = async (pay = R.pay) => { await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null`; await tx`update pay.book_runs set status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where status <> 'done'`; await tx`update pay.book_runs set day = day - 1000 - (select count(*) from pay.book_runs)::int where day > current_date - 900`; });
  const x = createBooks({ worker: w.worker, pay, hour: 0, take: (c) => settle({ worker: w.worker, pay: R.pay, env: R.env }, c) }); for (let i = 0; i < 40; i++) { await x.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); if ((await R.one(w.owner`select status from pay.book_runs where day > current_date - 900`))?.status === 'done') { await x.step(); return; } } assert.fail('the round does not end'); };
const partly = () => same({ transactions: async (o) => { const p = await R.pay.transactions(o); return o.offset ? p : { ...p, rows: p.rows.slice(1), unread: 1 }; } });
const old = (b) => R.past((tx) => tx`update pay.fee_charges set paid_at = paid_at - interval '2 hours', created_at = created_at - interval '2 hours' where charge_id = ${b.chargeId}`);
/** owed, and the provider has no such payment: stopped → { b, back }: back() and it has it again */
const stopped = async (b) => { b ??= await R.owed(); await old(b); const back = mock.forget(b.chargeId); await R.run(b); assert.equal(await stop(b), 'not_received'); return { b, back }; };
const closed = async (b) => { const x = await stopped(b); await books(); assert.equal(await close(x.b, await ask(x.b)), 'closed'); assert.equal(await stop(x.b), 'never_came'); return x; };
const mark = async () => (await R.one(w.owner`select clock_timestamp() as t`)).t, admins = async () => (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null order by 1`).map((x) => x.email);
/** what every admin was sent since about this booking: [kind, what] */
const told = async (from, b) => { await tellAdmins(w.worker); const all = await admins(), m = await w.owner`select payload from sys.outbox where event_type = 'email.staff_money_alert' and created_at >= ${from} order by created_at, id`, out = []; for (const x of m) for (const i of x.payload.items) if (i.ref === b.ref) out.push([x.payload.kind, i.what, x.payload.to]); for (const x of m) { const t = render('email.staff_money_alert', x.payload, SITE); assert.doesNotMatch(t.subject + t.text, /undefined|null|\b[a-z]+_[a-z]+\b/); }
  const kinds = [...new Set(out.map(([k, x]) => `${k} ${x}`))]; for (const k of kinds) assert.deepEqual(out.filter(([y, x]) => `${y} ${x}` === k).map((x) => x[2]).sort(), all, `${k}: every admin, once`); return kinds; };
const opened = (b) => R.history(b, 'payment.refund_reopened'), page = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking, end = async (b) => { for (let i = 0; i < 3; i++) { await R.run(b); await R.end(b); } await R.run(b); };
const shown = async (b) => { const d = (await w.adm(`/refunds?q=${b.ref}`, { token: a.token })).json; return d.items.map((i) => [i.state, i.reason, i.neverCame, i.booksLack, i.can]); };

T('closed with nothing given back when all of it holds; each of them missing, and it is not', async () => {
  const { b, back } = await stopped(), send = (await last(b)).id, nothing = '00000000-0000-7000-8000-000000000001'; assert.deepEqual(await shown(b), [['stuck', 'not_received', false, false, ['check', 'never-came']]]);
  assert.equal(await close(b, nothing), 'check_first'); let k = await ask(b); assert.deepEqual((({ status, seen, there, unread, refunds, disputes }) => ({ status, seen, there, unread, refunds, disputes }))((await w.adm(`/money/checks/${k}`, { token: a.token })).json), { status: 'done', seen: false, there: false, unread: 0, refunds: [], disputes: [] });
  assert.equal(await close(b, k), 'books_first', 'no round since'); await books(partly()); assert.equal(await close(b, k), 'books_first', 'a round that could not read it all says nothing'); await books(); assert.deepEqual((await shown(b))[0][3], true);
  await books(partly()); assert.deepEqual((await shown(b))[0][3], true, 'nor does it take back what a whole one said');
  assert.equal(await close(b, k, {}, sup), 'admin_only'); for (const reason of ['', 'สั้น', undefined]) assert.equal((await post(`/money/sends/${send}/never-came`, { check: k, reason })).status, 422);
  await R.past((tx) => tx`update pay.money_checks set checked_at = checked_at - interval '601 seconds' where id = ${k}`); assert.equal(await close(b, k), 'check_first', 'asked too long ago');
  /* what it answered, one thing at a time */
  k = await ask(b); const [{ result }] = await w.owner`select result from pay.money_checks where id = ${k}`, says = async (over) => { const r = { ...result, ...over }; for (const [x, v] of Object.entries(over)) if (v === undefined) delete r[x]; await R.past((tx) => tx`update pay.money_checks set result = ${tx.json(r)} where id = ${k}`); return close(b, k); };
  for (const [over, no] of [[{ there: true }, 'payment_there'], [{ there: undefined }, 'payment_there'], [{ seen: true }, 'payment_there'], [{ seen: undefined }, 'payment_there'], [{ unread: 1 }, 'check_unclear'], [{ unread: undefined }, 'check_unclear'], [{ refunds: [{ id: 'x', status: 'FAILED', amount: 1 }] }, 'check_unclear'], [{ refunds: undefined }, 'check_unclear'], [{ disputes: [{ mark: 'x', amount: 1 }] }, 'check_unclear'], [{ disputes: undefined }, 'check_unclear']]) assert.equal(await says(over), no, JSON.stringify(over));
  await says({}).then((s) => assert.equal(s, 'closed')); assert.equal(await close(b, k), 'not_waiting', 'once'); assert.equal(await R.out(b.chargeId), 0); back();
  /* not in the list yet, and there by its number: it came */
  const y = await stopped(); await books(); y.back(); const late = await ask(y.b, same({ transactions: async (o) => { const p = await R.pay.transactions(o), rows = p.rows.filter((t) => t.transactionId !== y.b.chargeId); return { ...p, rows, total: p.total - (p.rows.length - rows.length) }; } })); assert.equal(await close(y.b, late), 'payment_there');
  /* the last whole round has it, whatever an earlier one said */
  const z = await stopped(); await books(); const no = await ask(z.b); await R.past((tx) => tx`update pay.book_diffs set resolved_at = now() where fee_charge_id = (select id from pay.fee_charges where charge_id = ${z.b.chargeId})`); assert.equal(await close(z.b, no), 'books_first'); z.back();
  /* only one that stopped for this */
  const d = await R.owed(); await R.run(d); assert.equal((await post(`/money/sends/${(await last(d)).id}/never-came`, { check: no })).json.error, 'not_waiting');
});
T('while it is closed: nothing goes out, it is not owed any more, the traveller is never told that it went back; in the history with why, and every admin hears', async () => {
  const { b, back } = await stopped(), before = await page(b), totals = async () => (await w.adm('/refunds', { token: a.token })).json.totals, was = await totals(); assert.deepEqual([before.feeRefund.sent, before.feeRefund.held], [0, 3000]); await books(); await tellAdmins(w.worker); await quiet(); const from = await mark();
  assert.equal(await close(b, await ask(b)), 'closed'); const now = await totals(); assert.deepEqual([was.stuck - now.stuck, now.closed - was.closed, now.done - was.done], [3000, 3000, 0]); await R.whole();
  assert.deepEqual([await R.states(b), await R.where(b), await shown(b)], [['planned never_came'], ['closed 3000'], [['closed', null, true, null, []]]]); assert.ok(!(await w.adm('/refunds?show=waiting', { token: a.token })).json.items.some((i) => i.ref === b.ref), 'nothing for a person to do'); for (let i = 0; i < 3; i++) await R.run(b); await books(); await books(partly()); assert.deepEqual([await stop(b), R.asked(b).length, (await opened(b)).length], ['never_came', 0, 0]);
  const p = await page(b); assert.deepEqual([p.feeRefund.sent, p.feeRefund.going, p.feeRefund.held], [0, 0, 0]); assert.deepEqual(await R.told(b), []); const h = (await R.history(b, 'payment.decided')).at(-1); assert.deepEqual([h.after.what, h.reason, h.actorUserId], ['never_came', WHY, a.id]); assert.deepEqual(await told(from, b), ['decided decided_never_came']);
  back();
});
T('money that was not used for the booking, paid twice: closed, and the page no longer says that it is on its way, nor that it went back', async () => {
  const b = await R.booking(), id = await R.opened(b); await w.set('money.send_on', false); const later = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); mock.pay(id); await R.hear(); await R.runner.runOnce(); assert.equal(await R.state(b), 'confirmed'); const x = { ...b, chargeId: later }; mock.settle(later); await R.hear(); await R.past((tx) => tx`update pay.fee_refund_sends set lease_until = 'infinity' where booking_id = ${b.id}`); await R.runner.runOnce(); assert.equal((await page(b)).feeMoney.returning, 3000); await w.set('money.send_on', true);
  const { back } = await stopped(x); assert.deepEqual((({ returning, held, returned }) => [returning, held, returned])((await page(b)).feeMoney), [3000, 3000, 0]); await books(); assert.equal(await close(x, await ask(x)), 'closed'); assert.equal((await page(b)).feeMoney, undefined); assert.deepEqual(await R.told(b), []); await R.whole();
  back(); await books(); assert.equal((await page(b)).feeMoney.returning, 3000); await end(x); assert.equal((await page(b)).feeMoney.returned, 3000);
});
T('found by a later round: open again once, all of it, under the cap or waiting for people; every admin hears once', async () => {
  for (const cap of [10_000_000, 0]) {
    const { b, back } = await closed(); await tellAdmins(w.worker); await quiet(); const from = await mark(), was = await w.set('money.refund_day_cap', cap); back(); await books(partly()); assert.equal(await stop(b), 'never_came', 'read in part: nothing is opened'); await books(); assert.deepEqual(await R.states(b), ['planned']); await books(); assert.equal((await opened(b)).length, 1); assert.deepEqual(await told(from, b), ['came_late came_late']);
    await R.run(b); if (cap) { await end(b); assert.equal(await R.out(b.chargeId), 3000); assert.equal((await R.told(b)).length, 1); } else { assert.deepEqual([await R.states(b), await R.out(b.chargeId)], [['needs_approval'], 0]); } await w.set('money.refund_day_cap', was); await R.whole(); assert.equal((await opened(b)).length, 1);
  }
});
T('found by a message, or by asking about its link: open again once, and it goes out; told of one that is not closed, nothing changes', async () => {
  for (const way of ['message', 'asked']) {
    const { b, back } = await closed(); back(); const c = await R.one(w.owner`select c.*, l.id as link, l.provider_link_id from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where c.charge_id = ${b.chargeId}`), charge = { chargeId: b.chargeId, amount: Number(c.amount), method: c.method, paidAt: c.paidAt, reference: c.link, linkId: c.providerLinkId }, hear = () => (way === 'message' ? settle({ worker: w.worker, pay: R.pay, env: R.env }, charge) : R.askNow(b).then(() => R.runner.runOnce()));
    await hear(); assert.notEqual(await stop(b), 'never_came', way); await hear(); assert.equal((await opened(b)).length, 1); await books(); await end(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId), (await opened(b)).length], [['succeeded'], 3000, 1]);
  }
  const { b, back } = await stopped(); await books(); assert.equal(await R.one(w.worker`select pay.payment_came('beam', 'mock', ${b.chargeId}) as n`).then((x) => x.n), 0); assert.equal(await stop(b), 'not_received'); back();
});
T('a part of a payment, for new dates that cost less: closed and opened by itself, all of that part; what else is owed of the payment is another matter', async () => {
  const at = (days) => ({ from: day(30), to: day(30 + days), pick: '10:00', drop: '10:00' }), b = await R.paid({}, { extra: at(4) }), l = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = l;
  assert.equal(refund, 3000); assert.equal((await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } })).status, 200); const { back } = await closed(b); const part = async () => (({ sent, going, held }) => [sent, going, held])((await page(b)).feePartRefunds[0]); assert.deepEqual(await part(), [0, 0, 0]); assert.equal((await page(b)).feeMoney, undefined); assert.deepEqual(await R.told(b), []); await R.whole();
  await R.cancel(b); await R.run(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId)], [['planned never_came', 'planned not_received'], 0]); assert.equal(await close(b, await ask(b)), 'closed'); await R.whole();
  back(); await books(); await end(b); await end(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId), (await opened(b)).length], [['succeeded', 'succeeded'], 12000, 2]); assert.deepEqual(await part(), [3000, 0, 0]); await R.whole();
});
T('closed by a person while the books or a message find it, many times: whichever is first, it does not stay closed, it opens at most once, and it goes out once', async () => {
  let shut = 0; const turn = () => createBooks({ worker: w.worker, pay: R.pay, hour: 25, take: async () => {} }).step();
  for (let i = 0; i < 16; i++) {
    const { b, back } = await stopped(); await books(); const k = await ask(b); back(); const [run] = await R.past((tx) => tx`insert into pay.book_runs (provider, mode, day, status) values ('beam', 'mock', ${`${1200 + i}-01-01`}, 'matching') returning id`);
    const finds = i % 2 ? () => w.worker`select pay.match_books(${run.id}, array(select id from pay.fee_charges))` : () => w.worker`select pay.payment_came('beam', 'mock', ${b.chargeId})`, [r] = await Promise.all([close(b, k), finds(), turn()]); assert.ok(['closed', 'books_first', 'not_waiting'].includes(r), r); if (r === 'closed') shut++;
    await w.worker`select pay.match_books(${run.id}, array(select id from pay.fee_charges))`; await turn(); await turn(); assert.notEqual(await stop(b), 'never_came', `${i}: ${r}`); assert.equal((await opened(b)).length, r === 'closed' ? 1 : 0); await books(); await end(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId)], [['succeeded'], 3000]);
  }
  assert.ok(shut > 0, 'some were closed first');
});
T('only the back office closes, only an admin of it, and only the payment’s worker opens', async () => {
  const { b, back } = await stopped(); await books(); const k = await ask(b), id = (await last(b)).id; for (const on of [w.worker, w.sql]) await assert.rejects(on`select pay.close_never_came(${id}, ${k}, ${WHY})`, /permission denied/); await assert.rejects(db`select pay.payment_came('beam', 'mock', ${b.chargeId})`, /permission denied/); await assert.rejects(db`select pay.reopen_came(array[${id}]::uuid[])`, /permission denied/);
  await assert.rejects(db.begin(async (tx) => { await tx`select set_config('app.user_id', ${sup.id}, true)`; await tx`select pay.close_never_came(${id}, ${k}, ${WHY})`; }), /forbidden/); assert.equal(await stop(b), 'not_received'); back();
});
