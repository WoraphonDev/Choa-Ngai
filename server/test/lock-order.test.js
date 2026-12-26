/* Taking money in and giving it back lock the same rows, in one order (0126, pay.lock_money): the bookings, what is owed back, the links, the payments, the refunds.
   Each function is stopped at each of these, one after another, and must have nothing yet of what comes later. Then the real thing: a payment told of again and again
   while it is planned, sent and replaced, two hundred times each, with no deadlock in the database's own count and every payment out of the pretend Beam once. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { again, clashed } from '../lib/db-again.js';
import { createRefunds, planRefunds } from '../pay/refunds.js';
import { settle } from '../pay/settle.js';
import { SKIP, today } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, holder, a, b2;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); const { connect } = await import('../db.js'); db = connect(process.env.DATABASE_ADMIN_URL, { max: 4 }); holder = connect(w.owner.options.host ? `postgres://postgres@${w.owner.options.host[0]}:${w.owner.options.port[0]}/${w.owner.options.database}` : '', { max: 2 });
  await R.past((tx) => tx`delete from core.platform_owner`); const team = async () => { const u = await w.newUser('order'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; }; a = await team(); b2 = await team(); });
after(async () => { if (SKIP) return; await R.past((tx) => tx`delete from core.platform_owner`); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await Promise.all([db.end(), holder.end()]); await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await fn(); });
const as = (u, fn) => db.begin(async (tx) => { await tx`select set_config('app.user_id', ${u.id}, true)`; return fn(tx); });
const last = async (b) => (await R.sends(b)).at(-1), plan = (b) => w.owner`select pay.plan_refund(id) from booking.fee_refunds where booking_id = ${b.id}`;
const past = (id, set) => R.past((tx) => tx`update pay.fee_refund_sends set ${tx(set)} where id = ${id}`);
const chargeOf = async (b) => (await w.owner`select c.* from pay.fee_charges c where c.charge_id = ${b.chargeId}`)[0];
/** what goes under the cap is counted on its day (pay.reserve_refund): given back from there when it fails */
const counted = (day, amount) => R.past((tx) => tx`insert into pay.refund_days (mode, day, auto_amount) values ('mock', ${day}, ${amount}) on conflict (mode, day) do update set auto_amount = pay.refund_days.auto_amount + ${amount}`);
/** a refund of its own in this state */
const send = (set) => async () => { const b = await R.owed(); await plan(b); const s = await last(b); const to = typeof set === 'function' ? set(b) : set; if (to) await past(s.id, to); if (to?.cap_day) await counted(to.cap_day, s.amount); return { b, id: s.id }; };
const waiting = send({ status: 'needs_approval', queued_at: new Date() }), sending = send(() => ({ status: 'sending', attempts: 1, doubt: true, doubt_try: 1, authorised_via: 'cap', authorised_at: new Date(), cap_day: today(), first_sent_at: new Date() }));
const stopped = send({ stop_reason: 'failed_three' }), old = async () => { const x = await send()(); await R.paidDaysAgo(x.b, 90); return x; };
const review = async () => { const b = await R.booking(), id = await R.opened(b); b.chargeId = mock.pay(id); const [m] = mock.take(); await R.send(mock.sign('charge.succeeded', JSON.stringify({ ...JSON.parse(m.body), amount: 2900 }))); await R.runner.runOnce(); assert.equal((await chargeOf(b)).outcome, 'review'); return { b }; };
const late = async () => { const b = await R.paid(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b); return { b }; };
const owned = async () => { const x = await waiting(); await R.past(async (tx) => { await tx`delete from core.platform_owner`; await tx`insert into core.platform_owner (user_id, dev_sign_in, owner_since) values (${a.id}, true, now() - interval '30 days')`; });
  const [k] = await as(a, (tx) => tx`select * from pay.ask_alone(${tx.json([{ id: x.id, amount: 3000 }])})`); a.token = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: a.email } })).json.token; const [s] = await w.owner`select token from auth.session where "userId" = ${a.id} order by "createdAt" desc limit 1`; return { ...x, ask: k.id, session: s.token }; };
/** a number of the provider's for its refund */
const no = (b) => `rf${b.ref.replace(/\W/g, '')}`;
const WHY = 'ตรวจกับผู้ให้บริการแล้ว';
/** what is done, how it comes to that, and by whom */
const DOES = {
  begin_refund: [send(), (x) => w.worker`select * from pay.begin_refund(${x.id})`],
  reserve_refund: [send(), (x) => w.worker`select pay.reserve_refund(${x.id})`],
  refund_again: [sending, (x) => w.worker`select pay.refund_again(${x.id}, 'failed', ${no(x.b)}, 1)`],
  refund_answered: [sending, (x) => w.worker`select pay.refund_answered(${x.id}, 1, false, 'no_answer', 60)`],
  plan_refund: [async () => ({ b: await R.owed() }), (x) => w.worker`select pay.plan_refund(id) from booking.fee_refunds where booking_id = ${x.b.id}`],
  plan_refunds: [async () => ({ b: await R.owed() }), () => w.worker`select pay.plan_refunds()`],
  refund_too_old: [old, (x) => w.worker`select pay.refund_too_old(${x.id})`],
  note_dispute: [send(), async (x) => w.worker`select pay.note_dispute(${(await chargeOf(x.b)).id}, 'x|1|3000')`],
  'the answer of the provider': [sending, async (x) => createRefunds({ worker: w.worker, pay: { ...R.pay, readRefund: async () => ({ providerRefundId: no(x.b), status: 'PENDING', chargeId: x.b.chargeId, amount: 3000, refundId: x.id }) } }).follow({ ...await last(x.b), providerRefundId: no(x.b) })],
  'a refund not of ours': [send(), (x) => createRefunds({ worker: w.worker, pay: R.pay }).hear({ id: null, resourceId: no(x.b), resourceStatus: 'SUCCEEDED', sourceId: x.b.chargeId, amount: 3000, referenceId: '00000000-0000-7000-8000-000000000001' }, false)],
  'the traveller is told': [send((b) => ({ status: 'succeeded', authorised_via: 'cap', authorised_at: new Date(), cap_day: today(), first_sent_at: new Date(), finished_at: new Date(), provider_refund_id: no(b) })), () => createRefunds({ worker: w.worker, pay: R.pay }).tell()],
  approve_refund: [waiting, (x) => as(b2, (tx) => tx`select pay.approve_refund(${x.id}, ${WHY})`)],
  approve_alone: [owned, (x) => as(a, (tx) => tx`select pay.approve_alone(${x.ask}, ${x.session}, ${WHY})`)],
  refund_review: [review, async (x) => { const c = await chargeOf(x.b); return as(b2, (tx) => tx`select pay.refund_review(${c.id}, ${c.amount}, ${WHY})`); }],
  refund_off_rule: [late, (x) => as(b2, (tx) => tx`select pay.refund_off_rule(${x.b.ref}, 3000, ${WHY})`)],
  try_again: [stopped, (x) => as(b2, (tx) => tx`select pay.try_again(${x.id}, ${WHY})`)],
};
const LEVELS = ['booking', 'owed', 'link', 'payment', 'refund'];
const take = (tx, level, x) => ({
  booking: () => tx`select 1 from booking.bookings where id = ${x.b.id} for update nowait`,
  owed: () => tx`select 1 from booking.fee_refunds where booking_id = ${x.b.id} for update nowait`,
  link: () => tx`select 1 from pay.fee_links where booking_id = ${x.b.id} for update nowait`,
  payment: () => tx`select 1 from pay.fee_charges where charge_id = ${x.b.chargeId} for update nowait`,
  refund: () => tx`select 1 from pay.fee_refund_sends where booking_id = ${x.b.id} for update nowait`,
})[level]();
const blockedBy = async (pid) => (await w.owner`select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`)[0].n;

for (const [name, [make, does]] of Object.entries(DOES)) T(`${name}: stopped at any row, it holds none of those that come after it`, async () => {
  for (const [i, level] of LEVELS.entries()) {
    const x = await make(); let going, over = false, stood = false;
    await holder.begin(async (tx) => {
      const [{ pid }] = await tx`select pg_backend_pid() as pid`, held = await take(tx, level, x); if (!held.length) return;   // no such row in this case
      going = does(x).then((r) => { over = true; return r; }, (e) => { over = true; return e; });
      for (let n = 0; n < 200 && !over && !stood; n++) { stood = await blockedBy(pid) > 0; if (!stood) await new Promise((ok) => { setTimeout(ok, 5); }); }
      if (stood) for (const l of LEVELS.slice(i + 1)) await take(tx, l, x).catch((e) => assert.fail(`${name}, stopped at the ${level}, holds the ${l} already (${e.message})`));
      else assert.ok(!(['booking', 'payment'].includes(level)), `${name} does not wait for the ${level}`);
    });
    const r = await going; assert.ok(!(r instanceof Error), `${name}: ${r?.message}`);
  }
});

T('several at once: the bookings first, all of them, whatever order they are given in; two who approve the same list from both ends do not meet', async () => {
  await R.past((tx) => tx`delete from core.platform_owner`);
  const three = [await waiting(), await waiting(), await waiting()], [first, middle, end] = three; let going;
  await holder.begin(async (tx) => {
    const [{ pid }] = await tx`select pg_backend_pid() as pid`; await take(tx, 'booking', middle); going = w.worker`select pay.lock_money(${[end.id, middle.id, first.id]}::uuid[])`.then((r) => r); for (let n = 0; n < 200 && !await blockedBy(pid); n++) await new Promise((ok) => { setTimeout(ok, 5); });
    await tx.savepoint((sp) => take(sp, 'booking', first)).then(() => assert.fail('the first of them is taken by now'), (e) => assert.equal(e.code, '55P03')); await take(tx, 'booking', end); for (const x of three) for (const l of LEVELS.slice(1)) await take(tx, l, x);
  }); await going;
  for (let round = 0; round < 10; round++) {
    const xs = [await waiting(), await waiting(), await waiting()], list = xs.map((x) => ({ id: x.id, amount: 3000 })), yes = (u, items) => w.adm('/approvals', { method: 'POST', token: u.token, body: { items, reason: WHY } });
    const got = await Promise.all([yes(a, list), yes(b2, [...list].reverse())]); assert.deepEqual(got.map((r) => r.status), [200, 200], got.map((r) => r.text).join());
    for (const x of xs) assert.equal((await last(x.b)).status, 'ready');
  }
});

T('two who give the same money back outside the rules at the same moment: one does, the other is told that nothing is left', async () => {
  for (let round = 0; round < 6; round++) {
    const { b } = await late(), ask = (u) => w.adm(`/money/bookings/${b.ref}/refund`, { method: 'POST', token: u.token, body: { amount: 3000, reason: WHY } }), got = await Promise.all([ask(a), ask(b2), ask(a)]);
    assert.deepEqual(got.map((r) => r.json.error ?? 'done').sort(), ['done', 'no_real_money', 'no_real_money']); assert.equal((await R.sends(b)).length, 1);
  }
});

T('the money settings are read in the order they are written in: a list of them saved while refunds begin', async () => {
  const x = await send()(); let going;
  await holder.begin(async (tx) => {
    const [{ pid }] = await tx`select pg_backend_pid() as pid`; await tx`select 1 from sys.settings where key = 'money.refund_day_cap' for update`;
    going = w.worker`select * from pay.begin_refund(${x.id})`.then((r) => r); for (let n = 0; n < 200 && !await blockedBy(pid); n++) await new Promise((ok) => { setTimeout(ok, 5); });
    await tx`select 1 from sys.settings where key = 'money.send_on' for update nowait`; await tx`select 1 from pay.refund_days for update nowait`;
  });
  assert.equal((await going)[0].step, 'go');
});

T('told of the same payment again: nothing is locked, and nothing waited for', async () => {
  const b = await R.owed(), c = await chargeOf(b), told = { chargeId: c.chargeId, amount: Number(c.amount), method: c.method, paidAt: c.paidAt, reference: c.linkId, linkId: null };
  await holder.begin(async (tx) => { for (const l of LEVELS) await take(tx, l, { b }); assert.equal(await Promise.race([settle({ worker: w.worker, pay: R.pay }, told), new Promise((ok) => { setTimeout(ok, 3000, 'waits'); })]), 'decided'); });
});

const ROUNDS = 200, AT_ONCE = 8;
T(`the same payment told of again while it is planned, sent and replaced, ${ROUNDS} times each: no deadlock, and out of Beam once`, async () => {
  const count = async () => (await w.owner`select deadlocks::int as n from pg_stat_database where datname = current_database()`)[0].n, was = await count();
  const { connect } = await import('../db.js'), pools = [0, 1, 2].map(() => connect(process.env.DATABASE_WORKER_URL, { max: 8 })), [one, two, three] = pools;
  const all = []; while (all.length < ROUNDS) all.push(...await Promise.all(Array.from({ length: AT_ONCE }, async () => { const b = await R.booking(); b.linkNo = await R.opened(b); return b; })));
  for (const b of all) b.chargeId = mock.pay(b.linkNo); mock.take(); for (const b of all) await R.askNow(b);
  for (let i = 0; i < 60 && (await w.owner`select 1 from booking.bookings where id in ${w.owner(all.map((b) => b.id))} and status <> 'confirmed'`).length; i++) await R.runner.runOnce();
  await Promise.all(all.map(async (b) => { b.c = await chargeOf(b); await R.cancel(b); }));
  const tell = (b, sql) => settle({ worker: sql, pay: R.pay }, { chargeId: b.chargeId, amount: 3000, method: b.c.method, paidAt: b.c.paidAt, reference: b.c.linkId, linkId: null });
  /** while told of again by two copies, and by one that looked before it was decided: that one goes on to lock */
  const blind = (sql) => new Proxy(sql, { apply: (f, self, args) => (args[0]?.raw && /outcome <> 'pending'/.test(args[0].join('')) ? Promise.resolve([]) : Reflect.apply(f, self, args)) });
  const lots = async (fn) => { const left = [...all]; await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let b = left.pop(); b; b = left.pop()) { const got = await Promise.all([fn(b), tell(b, two), tell(b, blind(three)), tell(b, blind(two))]); assert.deepEqual(got.slice(1), ['decided', 'decided', 'decided']); } })); };
  const X = createRefunds({ worker: one, pay: R.pay });
  await lots((b) => one`select pay.plan_refund(id) from booking.fee_refunds where booking_id = ${b.id}`);
  mock.always(null); await lots(async (b) => X.send(await last(b)));
  for (const b of all) { assert.deepEqual(await R.states(b), ['sent']); await R.end(b, false); }
  await lots(async (b) => X.follow(await last(b)));   // failed: another in its place
  for (const b of all) assert.deepEqual(await R.states(b), ['failed', 'planned']);
  await lots(async (b) => X.send(await last(b))); for (const b of all) await R.end(b); await lots(async (b) => X.follow(await last(b)));
  for (const b of all) { assert.deepEqual(await R.states(b), ['failed', 'succeeded']); assert.equal(await R.out(b.chargeId), 3000); }
  await Promise.all(pools.map((p) => p.end())); await new Promise((ok) => { setTimeout(ok, 200); }); assert.equal(await count() - was, 0, 'deadlocks');
});

T(`the day's books say that a payment and a refund of it are missing, and let go of what was stopped for it, while its refunds are at work, ${ROUNDS} times: no deadlock`, async () => {
  await R.foreign(); const count = async () => (await w.owner`select deadlocks::int as n from pg_stat_database where datname = current_database()`)[0].n, was = await count(), { connect } = await import('../db.js'), pool = connect(process.env.DATABASE_WORKER_URL, { max: 12 }), all = [];
  /* each payment has a refund that went through, which the books do not have, and another that is stopped */
  for (let i = 0; i < 5; i++) { const b = await R.owed(); await plan(b); const s = await last(b), c = await chargeOf(b); await R.past(async (tx) => { await tx`update pay.fee_charges set paid_at = now() - interval '3 hours', created_at = now() - interval '3 hours' where id = ${c.id}`; await tx`update pay.fee_refund_sends set status = 'succeeded', amount = 1000, authorised_via = 'cap', authorised_at = now(), cap_day = pay.today(), first_sent_at = now() - interval '3 hours', finished_at = now() - interval '2 hours', provider_refund_id = ${no(b)} where id = ${s.id}`;
      const [n] = await tx`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, reason, amount) values (${s.provider}, ${s.mode}, ${c.id}, ${b.id}, 'cancelled', 2000) returning id`; all.push({ b, c: c.id, id: n.id }); }); }
  for (let round = 0; round < ROUNDS; round++) {
    const day = `${1000 + round}-01-01`, [run] = await R.past((tx) => tx`insert into pay.book_runs (provider, mode, day, status) values ('beam', 'mock', ${day}, 'matching') returning id`); await R.past(async (tx) => { await tx`delete from pay.book_diffs`; await tx`update pay.fee_refund_sends set status = 'planned', stop_reason = ${round % 2 ? 'not_received' : null}, authorised_via = null, authorised_at = null, cap_day = null, first_sent_at = null, attempts = 0, doubt = false, doubt_try = null, updated_at = now() - interval '1 day' where id = any(${all.map((x) => x.id)})`; });
    const got = await Promise.all([pool`select pay.match_books(${run.id}, '{}')`, pool`select pay.release_received('beam', 'mock')`, ...all.flatMap((x, i) => [pool`select * from pay.begin_refund(${x.id})`, i % 2 ? pool`select pay.note_dispute(${x.c}, ${`x${round}|${i}|1`})` : pool`select pay.refund_too_old(${x.id})`])]); assert.ok(got.length);
  }
  await pool.end(); await new Promise((ok) => { setTimeout(ok, 200); }); assert.equal(await count() - was, 0, 'deadlocks');
});

/* ---------- when two meet all the same ---------- */
const clash = (code = '40P01') => Object.assign(new Error('deadlock detected'), { code });
test('again: at once, three times at most, and only for one that the database took back; a broken connection is not that', async () => {
  for (const code of ['40P01', '40001']) { let n = 0; assert.equal(await again(async () => { if (n++ < 3) throw clash(code); return 'done'; }), 'done'); assert.equal(n, 4); }
  const stale = Object.assign(new Error('cached plan must not change result type'), { code: '0A000', routine: 'RevalidateCachedQuery' }); let old = 0; assert.equal(await again(async () => { if (!old++) throw stale; return 'done'; }), 'done');
  let n = 0; await assert.rejects(again(async () => { n++; throw clash(); }), { code: '40P01' }); assert.equal(n, 4);
  for (const code of ['CONNECTION_CLOSED', '23514', null]) { n = 0; await assert.rejects(again(async () => { n++; throw clash(code); }), /deadlock/); assert.equal(n, 1); assert.equal(clashed(clash(code)), false); }
});
/** the worker's connection, where what matches fails as if it had met another, `times` times */
const meets = (re, times) => { let left = times; const cut = (args) => Array.isArray(args[0]) && args[0].raw && re.test(args[0].join('?')) && left-- > 0; const wrap = (sql) => new Proxy(sql, { apply: (f, self, args) => (cut(args) ? Promise.reject(clash()) : Reflect.apply(f, self, args)), get: (f, k) => (k === 'begin' ? (fn) => f.begin((tx) => fn(wrap(tx))) : f[k]) }); return wrap(w.worker); };
const lease = async (b) => (await w.owner`select extract(epoch from lease_until - clock_timestamp())::float as s from pay.fee_refund_sends where booking_id = ${b.id} order by id desc limit 1`)[0].s;

T('met before Beam is asked: tried again at once; still so, its turn is given back within seconds, and Beam was not asked', async () => {
  const x = await send()(); await createRefunds({ worker: meets(/begin_refund/, 3), pay: R.pay }).send(await last(x.b)); assert.deepEqual(await R.states(x.b), ['sent']); assert.equal(R.asked(x.b).length, 1);
  const y = await send()(); await past(y.id, { lease_until: new Date(Date.now() + 120_000) }); await createRefunds({ worker: meets(/begin_refund/, 99), pay: R.pay }).send(await last(y.b)); assert.equal(R.asked(y.b).length, 0); assert.ok(await lease(y.b) < 3, 'not two minutes'); assert.deepEqual(await R.states(y.b), ['planned']);
});
T('met after Beam said yes: only the writing down is done again, Beam is not asked twice', async () => {
  const x = await send()(); await createRefunds({ worker: meets(/lock_money/, 3), pay: R.pay }).send(await last(x.b)); assert.equal(R.asked(x.b).length, 1); assert.deepEqual(await R.states(x.b), ['sent']);
});
T('planned each in a transaction of its own: one that cannot be holds up no other, and what is done stays done', async () => {
  const [p, q, r] = await R.owedMany(3), [bad] = await w.owner`select id from booking.fee_refunds where booking_id = ${q.id}`; let seen = null;
  const odd = new Proxy(w.worker, { apply: (f, self, args) => (args[0]?.raw && /plan_refund\(/.test(args[0].join('?')) && args[1] === bad.id ? (async () => { seen = await R.states(p); throw new Error('no'); })() : Reflect.apply(f, self, args)) });
  assert.equal(await planRefunds(odd, { error() {} }), 2); assert.deepEqual(seen, ['planned'], 'the first is there for all to see before the second'); assert.deepEqual([(await R.sends(q)).length, await R.states(r)], [0, ['planned']]); assert.equal(await planRefunds(w.worker), 1); await R.whole();
});
T('a column added while the servers run: the traveller who presses pay next, and the next refund, do not notice', async () => {
  const pool = (await import('../db.js')).connect(process.env.DATABASE_WORKER_URL, { max: 1 }), runner = R.runnerWith({ worker: pool }), ask = (b) => runner.links.prepare({ customerId: b.who.id, bookingId: b.id });
  const x = await R.booking(), y = await R.booking(), old = await send()(), more = await send()(), X = createRefunds({ worker: pool, pay: R.pay });
  assert.equal((await ask(x)).state, 'make'); await X.send(await last(old.b));
  for (const t of ['fee_links', 'fee_charges', 'fee_refund_sends']) await w.owner`alter table ${w.owner(`pay.${t}`)} add column added_in_a_test int`;
  try { assert.equal((await ask(y)).state, 'make'); await X.send(await last(more.b)); assert.deepEqual(await R.states(more.b), ['sent']); assert.equal(R.asked(more.b).length, 1); }
  finally { for (const t of ['fee_links', 'fee_charges', 'fee_refund_sends']) await w.owner`alter table ${w.owner(`pay.${t}`)} drop column added_in_a_test`; await pool.end(); }
});
