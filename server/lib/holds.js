/* Bikes held while the booking fee is paid (KickRent spec 3.2; 0088_payment_holds.sql). A traveller who confirms gets the
   bikes, and any trip seats chosen with them, for booking.hold_minutes. Paid in that time the booking is confirmed; at the
   minute it ends, or after, it is payment_expired and everything is free again. The database decides, on its own clock
   and with the booking's row locked, so a payment and the end of the time that meet have one outcome.
     who releases   booking.expire_due(), before every request (db.js withCtx, the back office's transactions): nothing
                    reads the calendar or the seats before what has run out is given back, whatever the background does
     and emails     the same function writes the one email about it; createHoldSweep runs it on a quiet site too
     who confirms   booking.confirm_paid, on the worker's connection (routes/fee-payment.js). Nothing else can */
import { fail } from './errors.js';
import { payProblems } from '../pay/provider.js';
import { checkSiteKind, siteKind } from './site-kind.js';

/* ---------- who takes the booking fee ----------
   FEE_PAYMENTS names it. "simulate" pretends a payment and "beam-mock" a whole provider, both for a developer's machine; the
   names in REAL take money, and there is none yet: put one there the day it may. No name, one that may not run here, or one whose
   settings are wrong (pay/provider.js): null, and nothing can be booked. real: for the tests, which must know what happens on that day */
const REAL = [];
/** Beam's trial system (Playground), where no money is real: on a trial machine (SITE_KIND=trial) and on a developer's (scripts/beam-playground). Never on
    the real site, and never with BEAM_MODE=live */
const onTrial = (name, env) => name === 'beam' && String(env.BEAM_MODE || '').trim() === 'playground' && ['trial', 'dev'].includes(siteKind(env));
/** a machine set up as the one real customers use, a trial one included (lib/site-kind.js): nothing is pretended there */
export const realSite = (env = process.env) => siteKind(env) !== 'dev';
export function feeProvider(env = process.env, real = REAL) {
  const name = String(env.FEE_PAYMENTS || '').trim();
  if (name === 'simulate') return realSite(env) ? null : 'simulate';
  return (name === 'beam-mock' || real.includes(name) || onTrial(name, env)) && !payProblems(env).length ? name : null;
}
/** is what is paid here paid in the provider's trial system? The page says so beside the button */
export const trialPay = (env = process.env) => feeProvider(env) === 'beam' && String(env.BEAM_MODE || '').trim() === 'playground';
/** can a booking fee be asked for this minute? Asked before any bike is held: with the provider away or the team's stop pressed
    (money.collect_on) nobody could pay for it. pay: the provider as it was opened at start */
export async function mayCollect(tx, { env = process.env, pay = null } = {}) {
  const name = feeProvider(env);
  if (name === 'simulate') return true;
  return !!name && !!pay && (await tx`select pay.collecting() as is_on`)[0].isOn;
}
/** at start: a real site with nobody to take the fee must not open. It could only hold bikes nobody can pay for, or give
    bookings away. Nor one whose provider is set wrong: a developer's machine alone goes on, and takes no fee */
export function feePaymentsFrom(env = process.env, real = REAL) {
  checkSiteKind(env);
  if (realSite(env) && String(env.BOOKING_ONLINE || '').trim().toLowerCase() === 'on') {
    throw new Error('BOOKING_ONLINE=on is the older way of paying online, which takes no booking fee and does not follow the stop in the back office: the API does not start on a real or a trial site with it. Set BOOKING_ONLINE=off');
  }
  const wrong = payProblems(env), name = feeProvider(env, real);
  if (wrong.length && realSite(env)) throw new Error(`The payment provider is set wrong: the API does not start on a real or a trial site so. ${wrong.join(' · ')}`);
  if (!name && realSite(env)) {
    throw new Error('No payment provider for the booking fee: the API does not start on a real site without one, because no booking could be paid. '
      + `FEE_PAYMENTS ${String(env.FEE_PAYMENTS || '').trim() === 'simulate' ? 'is "simulate", which only a test machine may use' : 'names none that is ready'}. Round 1 opens with Beam (deploy/README.md)`);
  }
  return name;
}

/* ---------- the time ---------- */
/** is this pick-up too close to book now? lead: booking.lead_hours. Exactly that far ahead is still fine */
export const tooSoon = (pickAt, now, lead) => new Date(pickAt).getTime() - new Date(now).getTime() < lead * 36e5;
/** the settings a booking keeps or is judged by, straight from the table: the cache is a minute old */
export async function holdTerms(tx) {
  const rows = await tx`select key, value from sys.settings where key in ('booking.hold_minutes', 'booking.lead_hours') and archived_at is null`;
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { minutes: v['booking.hold_minutes'] ?? 15, lead: v['booking.lead_hours'] ?? 1 };
}
/** refuse a pick-up less than booking.lead_hours away, by the database's clock: whatever a phone says */
export async function checkLead(tx, pickAt) {
  const { lead } = await holdTerms(tx);
  const [{ now, at }] = await tx`select now() as now, ${pickAt}::timestamptz as at`;
  if (tooSoon(at, now, lead)) fail(422, 'too_soon', { hours: lead });
}

/* ---------- what the traveller's answers say of it ---------- */
/** a booking's payment (row: status, unconfirmed, and its fee's expires_at, paid_at, paid_amount, fee_amount) in satang;
    null: from before the holds. leftSeconds: by the server's clock, for a page that counts down on one of its own */
export function feePaymentOf(b, f) {
  if (!f?.expiresAt) return null;
  const status = f.paidAt ? 'paid' : b.status === 'awaiting_payment' ? 'awaiting' : b.status === 'payment_expired' ? 'expired' : 'unpaid';
  return { status, amount: f.feeAmount, paidAmount: f.paidAmount ?? 0, paidAt: f.paidAt, expiresAt: f.expiresAt, leftSeconds: status === 'awaiting' ? Math.max(0, Number(f.leftSeconds)) : 0 };
}

/* ---------- releasing ---------- */
export const expireDue = async (db) => (await db`select booking.expire_due() as n`)[0].n;
/** on every API copy, always: a site nobody is looking at still tells the traveller that the time ran out */
/* also: other work of the same kind, ends of time the database decides (lib/cancel.js cancelUnanswered) → how many emails' worth it did */
export function createHoldSweep({ worker, every = 15_000, log = console, onQueued = () => {}, also = [] }) {
  let timer = null, running = null;
  const one = (job) => job().then((n) => { if (n) onQueued(); return n; }, (e) => { log.error?.('holds:', e.message); return 0; });
  const all = async () => { const n = await one(() => expireDue(worker)); for (const job of also) await one(job); return n; };
  const runOnce = () => (running ??= all().finally(() => { running = null; }));
  return { runOnce, start() { timer = setInterval(runOnce, every); timer.unref?.(); }, async stop() { clearInterval(timer); await running; } };
}
