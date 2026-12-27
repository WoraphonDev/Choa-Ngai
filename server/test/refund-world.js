/* What the tests of giving money back stand on: beamWorld() with the stop lifted and a high cap, bookings paid at the pretend Beam and then cancelled, and
   what went out of that Beam, which is what counts, whatever our own tables say. */
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import { createRefunds } from '../pay/refunds.js';
import { beamWorld } from './beam-world.js';

export async function refundWorld(o) {
  const B = await beamWorld(o), { w, mock } = B, was = {}; let ahead = 0;
  const set = async (key, value) => { const before = await w.set(key, value); was[key] ??= before; return before; };
  await set('money.send_on', true); await set('money.refund_day_cap', 10_000_000);
  /* what earlier files left to be given back in this database is not this pretend Beam's */
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.fee_refund_sends set lease_until = 'infinity'`; await tx`delete from pay.refund_pauses`; });
  const one = async (q) => (await q)[0];
  const cancel = async (b) => { const { refund, fee } = (await B.get(`/bookings/${b.ref}`, b.who)).json.booking.cancelNow, r = await B.post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund, fee } }); assert.equal(r.status, 200, r.text); return r.json.booking; };
  /** paid at Beam and confirmed · how: mock.pay's */
  const paid = async (how = {}, over = {}) => { mock.advance(-ahead); ahead = 0; const b = await B.booking(over), id = await B.opened(b); b.chargeId = mock.pay(id, how); mock.take(); await B.askNow(b); await B.runner.runOnce(); assert.equal(await B.state(b), 'confirmed'); return b; };
  /** and cancelled in the free time: owed in full */
  const owed = async (how, over) => { const b = await paid(how, over); await cancel(b); return b; };
  /** n of them, all paid before the first is cancelled: paying runs the runner, which would send what is owed already */
  const owedMany = async (n) => { const all = []; for (let i = 0; i < n; i++) all.push(await paid()); for (const b of all) await cancel(b); return all; };
  const sends = (b) => w.owner`select s.* from pay.fee_refund_sends s where s.booking_id = ${b.id} order by s.id`;
  const states = async (b) => (await sends(b)).map((s) => `${s.status}${s.stopReason ? ` ${s.stopReason}` : ''}`);
  /** what the pretend Beam was asked to give back for these payments, and what of it is out or on its way (satang) */
  const asked = (b) => mock.requests.filter((r) => r.method === 'POST' && r.path === 'refunds' && r.body.chargeId === b.chargeId);
  const out = async (...ids) => { let n = 0; for (const id of ids) for (const r of mock.refundsOf(id)) if (r.status !== 'FAILED') n += r.amount; return n; };
  /** every refund of this booking may be looked at now */
  const turn = (b) => w.owner`update pay.fee_refund_sends set lease_until = null where booking_id = ${b.id} and status in ('planned', 'ready', 'sending', 'sent', 'unknown')`;
  const run = async (b, runner = B.runner) => { if (b) await turn(b); await runner.runOnce(); };
  /** the refunds on their way end, and Beam says so */
  const end = async (b, ok = true) => { for (const r of mock.refundsOf(b.chargeId)) if (r.status === 'PENDING') mock.finishRefund(r.refundId, ok); };
  const past = (fn) => w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; return fn(tx); });
  /** first sent `h` hours ago, by our clock and by Beam's (its own forgets a key after twelve) */
  const hoursLater = async (b, h) => { await past((tx) => tx`update pay.fee_refund_sends set first_sent_at = first_sent_at - make_interval(secs => ${h * 3600}) where booking_id = ${b.id} and first_sent_at is not null`); mock.advance(h * 3600_000); ahead += h * 3600_000; };
  const paidDaysAgo = (b, days) => past((tx) => tx`update pay.fee_charges set paid_at = clock_timestamp() - make_interval(days => ${days}) where charge_id = ${b.chargeId}`);
  const items = (b) => w.owner`select * from pay.refund_items where booking_id = ${b.id} order by amount, id`;
  const where = async (b) => (await items(b)).map((i) => `${i.state}${i.reason ? ` ${i.reason}` : ''} ${i.amount}`);
  const told = async (b) => (await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_refund_sent');
  const history = async (b, action) => { const ids = (await sends(b)).map((s) => s.id); return w.owner`select * from sys.audit_log where action = ${action} and entity_id = any(${ids})`; };
  /** no pause left over from the test before, and its refunds left alone: asked about in the next one, they would take the trouble meant for it */
  const clear = () => past(async (tx) => { await tx`delete from pay.refund_pauses`; await tx`update pay.fee_refund_sends set lease_until = 'infinity' where status not in ('succeeded', 'failed', 'cancelled')`; });
  /** every baht owed is somewhere, and only there: what is owed by the decisions against what the one view says */
  const whole = async () => { const r = await one(w.owner`select (select coalesce(sum(amount), 0) from booking.fee_refunds) + (select coalesce(sum(amount), 0) from booking.fee_part_refunds) + (select coalesce(sum(amount), 0) from pay.fee_charges where outcome in ('refund', 'review'))
      + (select coalesce(sum(s.amount), 0) from pay.fee_refund_sends s join pay.fee_charges c on c.id = s.fee_charge_id where s.fee_refund_id is null and s.part_refund_id is null and c.outcome = 'applied' and s.status not in ('failed', 'cancelled')) as owed, (select coalesce(sum(amount), 0) from pay.refund_items) as placed,
      (select count(*) from pay.refund_items where state not in ('done', 'going', 'stuck', 'pretend', 'closed') or amount <= 0 or (state = 'stuck') <> (reason is not null))::int as odd`); assert.equal(Number(r.placed), Number(r.owed), 'every baht owed is in one place'); assert.equal(r.odd, 0); };
  /** what other test files left in this database is of another pretend Beam: out of the books' sight, as another mode's */
  const foreign = () => past(async (tx) => { await tx`update pay.fee_charges set mode = 'playground' where mode = 'mock' and not (charge_id = any(${mock.chargeIds()}))`; await tx`update pay.fee_refund_sends s set mode = c.mode from pay.fee_charges c where c.id = s.fee_charge_id and c.mode <> s.mode`; await tx`update pay.provider_transactions set mode = 'playground' where mode = 'mock' and not (transaction_id = any(${mock.moves()}))`; });
  /** what is left waiting here is over when the file is: the list of what waits shows 200, and the files after this one look for their own in it */
  const over = () => past((tx) => tx`update pay.fee_refund_sends s set status = 'succeeded', stop_reason = null, finished_at = clock_timestamp(), told_at = coalesce(told_at, clock_timestamp()), first_sent_at = coalesce(first_sent_at, clock_timestamp()), provider_refund_id = coalesce(provider_refund_id, 're_over_' || s.id),
      authorised_via = coalesce(authorised_via, 'outside'), authorised_at = coalesce(authorised_at, clock_timestamp()) from pay.fee_charges c where c.id = s.fee_charge_id and c.charge_id = any(${mock.chargeIds()}) and s.status not in ('succeeded', 'failed', 'cancelled', 'transferred')`);
  /** the runner's part of a request that waits for the provider's answer (0165): only what the team asks for is seen to, as often as it takes · pay: a provider that says something else */
  const answering = async (fn, { pay = B.pay, late = 0 } = {}) => {
    const { toCheck, check } = createRefunds({ worker: w.worker, pay }); let over = false; const work = (async () => { if (late) await new Promise((ok) => { setTimeout(ok, late); }); while (!over) { for (const k of await toCheck()) await check(k); await new Promise((ok) => { setTimeout(ok, 25); }); } })();
    try { return await fn(); } finally { over = true; await work; }
  };
  /** a slip of its own: the same file again is asked about (0166) */
  const newSlip = () => sharp(randomBytes(40 * 60 * 3), { raw: { width: 40, height: 60, channels: 3 } }).png().toBuffer();
  const close = async () => { await over(); for (const [k, v] of Object.entries(was)) await w.set(k, v); await B.close(); };
  return { ...B, set, one, cancel, paid, owed, owedMany, sends, states, asked, out, turn, run, end, past, hoursLater, paidDaysAgo, items, where, told, history, clear, whole, foreign, answering, newSlip, close };
}
