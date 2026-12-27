/* The work on money that nobody waits for on a page (server/pay/runner.js, pay/db.js, pay/alerts.js; 0138; KickRent spec 3.13): each kind in rounds of its own, so
   that one that is slow or held up keeps no other waiting, none that waits for a row for long, and the team told of one that is silent. And whose a link, a
   payment and a message are. With the pretend Beam. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { createAlerts, tellAdmins } from '../pay/alerts.js';
import { LIMITS, moneyDb } from '../pay/db.js';
import { LEASE } from '../pay/links.js';
import { linkOf } from '../pay/settle.js';
import { beamWorld } from './beam-world.js';
import { SKIP } from './hold-world.js';

let B, w, mock; const open = [];
before(async () => { if (SKIP) return; B = await beamWorld(); ({ w, mock } = B); });
after(async () => { await Promise.all(open.map((d) => d.end())); await B?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
/** ms until it is so, or null */
const until = async (fn, ms = 8000) => { const from = performance.now(); while (performance.now() - from < ms) { if (await fn()) return Math.round(performance.now() - from); await pause(20); } return null; };
const db = (limits = { ...LIMITS, lock_timeout: 300 }, max = 3) => { const d = moneyDb(process.env.DATABASE_WORKER_URL, { max, limits }); open.push(d); return d; };
/** at work as a server's own: rounds by themselves */
const working = async (over, fn) => { const run = B.runnerWith({ worker: db(undefined, 6), front: db(), every: 60, ...over }); run.start(); try { return await fn(run); } finally { mock.always(null); await run.stop(); } };
/** somebody has this row in hand until let go */
const holding = async (q) => { let go; const gate = new Promise((ok) => { go = ok; }); let has; const got = new Promise((ok) => { has = ok; }); const done = w.owner.begin(async (tx) => { await q(tx); has(); await gate; }); await got; return async () => { go(); await done; }; };
const paid = async (b) => { mock.pay((await B.link(b)).providerLinkId); await B.hear(); };
const confirmed = (b) => async () => (await B.state(b)) === 'confirmed';

T('the kinds of work are the ones the database watches; two minutes for what a traveller waits for, ten for the rest', async () => {
  const lanes = await w.worker`select lane, extract(epoch from quiet_after)::int as secs from pay.runner_lanes()`; assert.deepEqual(lanes.map((l) => l.lane).sort(), [...B.runnerWith().jobs].sort());
  for (const l of lanes) assert.equal(l.secs, ['told', 'stop'].includes(l.lane) ? 120 : 600, l.lane);
});
T('its connections wait for no row, and for no answer, as long as a turn lasts', async () => {
  assert.ok(LIMITS.lock_timeout < LIMITS.statement_timeout && LIMITS.statement_timeout < LEASE * 1000); const [s] = await db(LIMITS, 1)`select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement, current_setting('idle_in_transaction_session_timeout') as idle, current_user as who`;
  assert.deepEqual({ ...s }, { lock: '3s', statement: '12s', idle: '30s', who: 'chounngang_worker' });
});

/* ---------- one keeps no other waiting ---------- */
T('the provider slow about twelve links: a payment that comes in is confirmed at once, and the stop closes what is open', async () => {
  const slow = []; for (let i = 0; i < 12; i++) { const b = await B.booking(); await B.opened(b); slow.push(b); } const x = await B.booking(), y = await B.booking(); await B.opened(x); await B.opened(y);
  try { await working({}, async (run) => {
    mock.always('slow', { on: 'charges' }); for (const b of slow) await B.askNow(b); run.nudge(); await pause(100);
    await paid(x); run.nudge(); const took = await until(confirmed(x)); assert.ok(took !== null && took < 1500, `confirmed after ${took} ms`);
    await w.set('money.collect_on', false); run.nudge(); const shut = await until(async () => !['open', 'creating'].includes((await B.link(y)).status)); assert.ok(shut !== null && shut < 1500, `closing after ${shut} ms`);
    const id = (await B.link(y)).providerLinkId, told = await until(async () => mock.requests.some((r) => r.method !== 'GET' && r.path.includes(id))); assert.ok(told !== null && told < 1500, `the provider was asked to close it after ${told} ms`);
    assert.ok((await Promise.all(slow.map((b) => B.link(b)))).some((l) => l.answeredAt === null), 'the slow ones were still being asked about');
  }); } finally { await w.set('money.collect_on', true); }
});
for (const late of [false, true]) T(`a booking that somebody holds${late ? ', its time over' : ''}: the money of another is used all the same, and its own once it is let go`, async () => {
  const a = await B.booking(), b = await B.booking(); await B.opened(a); await B.opened(b); await paid(a); await paid(b); if (late) await B.over(a, 5);
  const free = await holding((tx) => tx`select 1 from booking.bookings where id = ${a.id} for update`);
  try { await working({}, async (run) => {
    const took = await until(confirmed(b)); assert.ok(took !== null && took < 2500, `confirmed after ${took} ms`); assert.equal(await B.state(a), 'awaiting_payment');
    const said = await until(async () => (await w.owner`select 1 from pay.provider_events where source_id = ${(await B.link(a)).providerLinkId} and last_error = 'db_55P03'`).length > 0, 3000); assert.notEqual(said, null, 'it let go, and waits for its turn');
    await free(); await B.due(); run.nudge(); assert.notEqual(await until(confirmed(a)), null);
  }); } finally { await free(); }
  assert.deepEqual([await B.outcome(a), await B.outcome(b)], [[late ? 'applied late' : 'applied'], ['applied']]); await B.sane(a); await B.sane(b);
});
T('the books that get no answer, and an alert that cannot be sent: money is used all the same', async () => {
  const never = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, transactions: () => pause(4000).then(() => { throw new Error('no answer'); }) };
  await w.owner`insert into pay.team_alerts (kind, what, key) values ('stuck', 'stuck', ${crypto.randomUUID()})`; const free = await holding((tx) => tx`select 1 from pay.team_alerts where sent_at is null for update`);
  try { const b = await B.booking(); await B.opened(b); await paid(b); await working({ pay: never }, async () => { const took = await until(confirmed(b)); assert.ok(took !== null && took < 1500, `confirmed after ${took} ms`); }); } finally { await free(); }
});
T('money that came in and cannot be dealt with: the team hears of it in time, whatever else is slow or held', async () => {
  const b = await B.booking(), gone = await B.booking(); await B.opened(b); await B.opened(gone); await paid(b); const free = await holding((tx) => tx`select 1 from booking.bookings where id = ${b.id} for update`), slow = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, transactions: () => pause(4000).then(() => { throw new Error('no answer'); }) };
  const about = (await w.owner`select resource_id as id from pay.provider_events where source_id = ${(await B.link(b)).providerLinkId} and event = 'charge.succeeded'`)[0].id, undecided = async () => (await w.owner`select * from pay.undecided where about = ${about}`)[0], watch = createAlerts({ worker: db(undefined, 1), pay: B.pay, every: 60 });
  try { await working({ pay: slow }, async (run) => {
    mock.always('slow', { on: 'charges' }); await B.askNow(gone); run.nudge(); assert.notEqual(await until(async () => !!(await undecided()), 4000), null, 'written down though its booking is held'); watch.start();
    await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.undecided set created_at = created_at - interval '2 minutes' where about = ${about}`; await tx`update pay.team_alerts set sent_at = sent_at - interval '2 minutes' where kind = 'money_in'`; });
    const took = await until(async () => (await w.owner`select sent_at from pay.team_alerts where kind = 'money_in' and key = ${(await undecided()).id}::text`)[0]?.sentAt, 4000); assert.ok(took !== null && took < 1500, `told after ${took} ms`);
  }); } finally { await watch.stop(); await free(); }
});
T('a press while somebody has the booking in hand: being prepared, not an error, and the link a moment later', async () => {
  const b = await B.booking(), app = B.appWith(B.runnerWith({ worker: db() })), free = await holding((tx) => tx`select 1 from booking.bookings where id = ${b.id} for update`); let r;
  try { r = await B.press(b, app); } finally { await free(); } assert.deepEqual([r.status, r.json], [202, { state: 'preparing' }], r.text); assert.equal((await B.press(b, app)).status, 200);
});

/* ---------- silence ---------- */
const quiet = (lanes, min) => w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.runner_beats set beat_at = clock_timestamp() - make_interval(mins => ${min}) where mode = 'mock' and lane = any(${lanes})`; await tx`update pay.runner_watch set up_since = up_since - make_interval(mins => ${min}) where mode = 'mock'`; });   // silent with the system up all the while (0156)
const alerts = async () => (await w.owner`select what from pay.team_alerts where kind = 'stuck' and what like 'runner%' order by created_at, id`).map((x) => x.what);
T('told of within two minutes for messages and the stop, ten for the rest, once for each time, and by a watch that needs no runner', async () => {
  const { jobs } = B.runnerWith(), rest = jobs.filter((j) => !['told', 'stop'].includes(j)); await B.runner.runOnce(); await tellAdmins(w.worker, B.pay); const from = (await alerts()).length, since = async () => (await alerts()).slice(from), watch = createAlerts({ worker: db(undefined, 1), pay: B.pay });
  await quiet(jobs, 1); await watch.runOnce(); assert.deepEqual(await since(), []); await quiet(rest, 9); await quiet(['told'], 3); for (let i = 0; i < 3; i++) await watch.runOnce(); assert.deepEqual(await since(), ['runner_told']);
  await quiet(['stop'], 3); await watch.runOnce(); assert.deepEqual(await since(), ['runner_told', 'runner_stop']); await quiet(rest, 11); for (let i = 0; i < 3; i++) await watch.runOnce(); assert.deepEqual(await since(), ['runner_told', 'runner_stop', 'runner']);
  await B.runner.runOnce(); assert.equal((await w.worker`select pay.runner_quiet('mock') as q`)[0].q, false); await quiet(['told'], 5); await watch.runOnce(); assert.deepEqual((await since()).at(-1), 'runner_told'); assert.equal((await since()).length, 4); await B.runner.runOnce();
});
T('one that cannot even ask what there is to do has no round to its name; the others have', async () => {
  await B.runner.runOnce(); const { jobs } = B.runnerWith(); await quiet(jobs, 5); const broken = new Proxy(w.worker, { apply: (f, self, args) => (args[0].raw?.[0].includes('update pay.provider_events') ? Promise.reject(new Error('no')) : Reflect.apply(f, self, args)), get: (f, k) => (typeof f[k] === 'function' ? f[k].bind(f) : f[k]) });
  await B.runnerWith({ front: broken }).runOnce(); const old = (await w.owner`select lane from pay.runner_beats where mode = 'mock' and beat_at < clock_timestamp() - interval '1 minute'`).map((x) => x.lane); assert.deepEqual(old, ['told']); await B.runner.runOnce();
});

/* ---------- whose it is ---------- */
T('a link made by another system than the one that takes money now is handed to nobody, open or not', async () => {
  for (const status of ['open', 'creating']) {
    const b = await B.booking(); await B.opened(b); const l = await B.link(b);
    await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.fee_links set mode = 'playground', status = ${status}, work_at = now() - interval '1 minute' where id = ${l.id}`; });
    const r = await B.press(b); assert.deepEqual([r.status, r.json.error], [503, 'payment_unavailable'], status); assert.ok(!r.text.includes(l.url)); assert.equal((await B.links(b)).length, 1);
  }
});
T('a payment or a message of another system fits no link of ours', async () => {
  const b = await B.booking(); await B.opened(b); const l = await B.link(b), at = { reference: l.id, linkId: l.providerLinkId };
  assert.equal((await linkOf(w.worker, B.pay, at))?.id, l.id); for (const o of [{ mode: 'playground' }, { mode: 'live' }, { provider: 'another' }]) for (const of of [at, { reference: l.id }, { linkId: l.providerLinkId }]) assert.equal(await linkOf(w.worker, { provider: B.pay.provider, mode: B.pay.mode, ...o }, of), null, JSON.stringify([o, of]));
});
T('another amount, and late as well: a person looks at it; it is neither used nor given back by itself', async () => {
  for (const kind of ['booking', 'dates', 'part']) {
    const b = await B[kind](), id = await B.opened(b); await B.expired(b, 60); mock.pay(id); const [m] = mock.take(), body = JSON.parse(m.body); await B.send(mock.sign('charge.succeeded', JSON.stringify({ ...body, amount: body.amount - 100 }))); await w.owner`update pay.fee_links set ask_at = null where provider_link_id = ${id}`;   // by the message alone: asked too, the provider would say the right amount
    await B.runner.runOnce();
    const [c] = await B.charges(b); assert.deepEqual([c.outcome, c.outcomeReason, c.sends.length], ['review', 'amount_mismatch', 0], kind); assert.notEqual(await B.state(b), 'confirmed');
  }
});
T('paying for a booking is its traveller’s own, by the route as well as by the rows they may read', async () => {
  const b = await B.booking(), d = await B.dates(), other = await B.person(), bare = createApp({ sql: w.worker, worker: w.worker, auth: w.auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error() {} }, env: B.env, pay: B.pay, money: { links: B.runner.links, nudge() {} } });   // no row-level security here: only the route is left to say no
  for (const app of [B.app, bare]) {
    for (const [m, path, body] of [['POST', `/bookings/${b.ref}/pay`, {}], ['POST', `/bookings/${d.ref}/pay`, { change: d.change }], ['POST', `/bookings/${b.ref}/pay/check`, {}], ['GET', `/bookings/${b.ref}/pay`]]) { const r = await w.call(app, `/api${path}`, { token: other.token, method: m, ...(body && { body }) }); assert.deepEqual([r.status, r.json.error], [404, 'unknown_booking'], `${m} ${path}`); }
    assert.equal((await w.call(app, `/api/bookings/${b.ref}/pay`, { token: b.who.token })).status, 200);
  }
  assert.equal((await B.links(b)).length, 0);
});
T('what became of the money is told to its traveller alone: another traveller and the shop read nothing', async () => {
  const b = await B.booking(); await B.opened(b); await B.expired(b, 60); const other = await B.person(), as = (user, shop) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${user}, true), set_config('app.shop_id', ${shop ?? ''}, true)`; return (await tx`select pay.fee_money(${b.id}) as m`)[0].m; });
  assert.equal((await as(b.who.id)).checking, true); assert.equal(await as(other.id), null); assert.equal(await as(w.boss.id, b.shop.id), null); assert.equal(await as(b.who.id, b.shop.id), null); assert.equal(await as(''), null);
});
