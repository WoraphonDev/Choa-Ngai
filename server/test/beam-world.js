/* What the tests of money coming in stand on: world() with a pretend Beam (mock-beam/core.js), the runner in the test's own hands, and
   the three things a traveller pays for. Nothing runs by itself here: a test says when a message arrives, and when the runner looks. */
import assert from 'node:assert/strict';
import { createMockBeam } from '../../mock-beam/core.js';
import { payProvider } from '../pay/provider.js';
import { createMoneyRunner } from '../pay/runner.js';
import { PATH } from '../pay/webhook.js';
import { day, world } from './hold-world.js';
import { rides } from './riding.js';

/** pretend: the pretend provider with its pages (mock-beam/page.js), its Beam used here */
export async function beamWorld({ timeoutMs = 400, pretend = null, storage } = {}) {
  const w = await world({ storage }), R = rides(w), mock = pretend?.beam ?? createMockBeam(), said = [], log = Object.fromEntries(['log', 'info', 'warn', 'error'].map((k) => [k, (...a) => said.push(a.map((x) => x?.stack ?? String(x)).join(' '))]));
  const pay = await payProvider({ FEE_PAYMENTS: 'beam-mock' }, { mock, timeoutMs }), env = { ...process.env, FEE_PAYMENTS: 'beam-mock' }, nudged = [];
  /** over: another pay (one that fails), or another worker (one that dies) */
  const runnerWith = (over = {}) => createMoneyRunner({ worker: w.worker, pay, siteUrl: 'https://site.example', env, log, ...over });
  const appWith = (runner, over = {}) => w.make({ FEE_PAYMENTS: 'beam-mock' }, { pay, money: { links: runner.links, nudge: () => nudged.push(1) }, ...(pretend && { pretend }), ...over });
  /* two rounds: a link one lane has in its hands is passed over by another until the next */
  const one = runnerWith(), runner = { ...one, runOnce: async () => { await one.runOnce(); await one.runOnce(); } }, app = appWith(runner), was = await w.set('money.collect_on', true);
  /* what other test files left on the way in this database is not this file's pretend Beam's: out of the runner's sight */
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.fee_links set ask_at = null, work_at = 'infinity'`; await tx`update pay.provider_events set next_attempt_at = 'infinity' where processed_at is null`; });
  const post = (path, who, body = {}, on = app) => w.call(on, `/api${path}`, { token: who.token, method: 'POST', body });
  const get = (path, who, on = app) => w.call(on, `/api${path}`, { token: who.token });
  const press = (b, on = app) => post(`/bookings/${b.ref}/pay`, b.who, b.change ? { change: b.change } : {}, on);
  const links = (b) => (b.change ? w.owner`select * from pay.fee_links where change_id = ${b.change} order by created_at` : w.owner`select * from pay.fee_links where booking_id = ${b.id} and change_id is null order by created_at`);
  const link = async (b) => (await links(b)).at(-1);
  const charges = (b) => w.owner`select c.*, (select coalesce(json_agg(json_build_object('amount', s.amount, 'status', s.status, 'reason', s.reason, 'booking', s.booking_id)), '[]') from pay.fee_refund_sends s where s.fee_charge_id = c.id) as sends
    from pay.fee_charges c where c.target_id = ${b.change ?? b.id} order by c.created_at`;
  const bells = async (b) => (await w.owner`select title, body from core.notifications where user_id = ${b.who.id} order by created_at, id`).map((x) => `${x.title} | ${x.body}`);

  /* ---------- the three things paid for ---------- */
  const shopAt = R.shopAt, person = (tag = 'pay', o) => w.newUser(tag, o);
  const booking = async ({ shop, who, extra } = {}) => { shop ??= await shopAt(1); who ??= await person(); const h = await w.hold(shop, who, extra, { on: app }); return { kind: 'booking', shop, who, ref: h.refNo, id: h.id }; };
  /** a confirmed booking (its own fee pretended) with new dates, two days more, that wait for the difference */
  const dates = async ({ shop, who, baht = 2500 } = {}) => {
    shop ??= await shopAt(1, baht); who ??= await person();
    const h = await w.hold(shop, who), p = await w.pay(h.refNo, who), to = { from: day(30), to: day(33), pick: '10:00', drop: '10:00' }; assert.equal(p.status, 200, p.text);
    const q = (await get(`/bookings/${h.refNo}/change-dates?${new URLSearchParams(to)}`, who)).json, r = await post(`/bookings/${h.refNo}/change-dates`, who, { ...to, expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds } }); assert.equal(r.status, 202, r.text);
    return { kind: 'dates', shop, who, ref: h.refNo, id: h.id, change: r.json.booking.dateChange.id, due: q.due };
  };
  /** riding, the free days used, and days on top held until they are paid for */
  const part = async (o = {}) => { const b = await R.riding({ free: false, ...o }), p = await R.held(b, 2); return { ...p, kind: 'part' }; };
  const made = { booking, dates, part };

  /** pressed: the link is there → its number at the provider */
  const opened = async (b) => { const r = await press(b); assert.equal(r.status, 200, r.text); return (await link(b)).providerLinkId; };
  /** the time to pay ran out `secs` ago: the hold's and the link's. The provider's page still takes money, as a code scanned before does */
  const over = async (b, secs = 60) => { await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; const at = tx`clock_timestamp() - make_interval(secs => ${secs})`;
    if (b.change) await tx`update booking.date_changes set expires_at = ${at} where id = ${b.change}`; else await tx`update booking.booking_fees set expires_at = ${at} where booking_id = ${b.id}`;
    await tx`update pay.fee_links set expires_at = ${at}, ask_at = ${at} where ${b.change ? tx`change_id = ${b.change}` : tx`booking_id = ${b.id} and change_id is null`}`; }); };
  const expired = async (b, secs) => { await over(b, secs); await w.worker`select booking.expire_due()`; };
  const send = async (m, on = app) => { const r = await on.request(`http://site.example${PATH}`, { method: 'POST', body: m.body, headers: m.headers }); assert.equal(r.status, 200); };
  const hear = async (o, on = app) => { for (const m of mock.take(o)) await send(m, on); };
  const askNow = (b) => w.owner`update pay.fee_links set ask_at = clock_timestamp() - interval '1 second' where ${b.change ? w.owner`change_id = ${b.change}` : w.owner`booking_id = ${b.id} and change_id is null`}`;
  /** every turn comes up at once */
  const due = () => w.owner.begin(async (tx) => { await tx`update pay.fee_links set work_at = clock_timestamp() where status in ('creating', 'closing') and isfinite(work_at)`; await tx`update pay.provider_events set next_attempt_at = clock_timestamp() where processed_at is null and isfinite(next_attempt_at)`; });
  /** the money that came in is known: by its message, by asking with every message lost, or both at once by two copies */
  const WAYS = {
    message: async () => { await hear(); await runner.runOnce(); },
    asking: async (b) => { mock.take(); await askNow(b); await runner.runOnce(); },
    both: async (b) => { await hear({ twice: true, shuffle: true }); await askNow(b); await Promise.all([runner.runOnce(), runnerWith().runOnce(), runnerWith().runOnce()]); },
  };
  const outcome = async (b) => (await charges(b)).map((c) => `${c.outcome}${c.outcomeReason ? ` ${c.outcomeReason}` : ''}`);
  const state = async (b) => (b.change ? (await w.owner`select status from booking.date_changes where id = ${b.change}`)[0].status : (await w.row(b.ref)).status);
  /** what must hold whatever happened: no payment undecided or twice, all of a refund planned, nothing sent, nothing confirmed without money */
  const sane = async (b, { stock = true } = {}) => {
    const back = !b.change && (await w.owner`select 1 from booking.fee_refunds where booking_id = ${b.id}`).length > 0;   // used, and the booking cancelled since: planned too (0122)
    for (const c of await charges(b)) { assert.notEqual(c.outcome, 'pending'); assert.equal(c.sends.reduce((n, s) => n + s.amount, 0), c.outcome === 'refund' || (back && c.sends.length) ? c.amount : 0, 'all of it, or none'); assert.ok(c.sends.every((s) => s.status === 'planned')); }
    const [{ n }] = await w.owner`select count(*)::int as n from (select f.booking_id from booking.booking_fees f where f.paid_via = 'beam' and f.booking_id = ${b.id} and not exists (select 1 from pay.fee_charges c where c.target_id = f.booking_id and c.outcome = 'applied' and c.amount = f.paid_amount)) x`; assert.equal(n, 0, 'confirmed without money');
    if (stock) await R.stock(b.shop);
  };
  const close = async () => { await w.set('money.collect_on', was); await w.close(); };
  return { w, R, mock, pay, env, app, runner, runnerWith, appWith, said, nudged, post, get, press, links, link, charges, bells, shopAt, person, booking, dates, part, made, opened, over, expired, send, hear, askNow, due, WAYS, outcome, state, sane, close };
}
