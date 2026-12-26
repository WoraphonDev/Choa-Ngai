/* Bikes held while the booking fee is paid (KickRent spec 3.2; 0088_payment_holds.sql). A traveller who confirms gets the
   bikes, and any trip seats chosen with them, for booking.hold_minutes. Paid in that time the booking is confirmed; at the
   minute it ends, or after, it is payment_expired and everything is free again. The database decides, on its own clock
   and with the booking's row locked, so a payment and the end of the time that meet have one outcome.
     who releases   booking.expire_due(), before every request (db.js withCtx, the back office's transactions): nothing
                    reads the calendar or the seats before what has run out is given back, whatever the background does
     and emails     the same function writes the one email about it; createHoldSweep runs it on a quiet site too
     who confirms   booking.confirm_paid, on the worker's connection (routes/fee-payment.js). Nothing else can */
import { fail } from './errors.js';

/* ---------- who takes the booking fee ----------
   FEE_PAYMENTS names it. "simulate" pretends a payment, for a test machine; there is no real one yet (Beam: round 1,
   part 5), and add its name to REAL when there is. No name, or one that may not run here: null, and nothing can be booked. */
const REAL = [];
/** a machine real customers use: said so by NODE_ENV, or known by its address should that be forgotten */
export const realSite = (env = process.env) => env.NODE_ENV === 'production'
  || ['PUBLIC_URL', 'BETTER_AUTH_URL', 'PARTNER_URL'].some((k) => { try { return /(^|\.)kickrent\.com$/i.test(new URL(env[k]).hostname); } catch { return false; } });
export function feeProvider(env = process.env) {
  const name = String(env.FEE_PAYMENTS || '').trim();
  if (name === 'simulate') return realSite(env) ? null : 'simulate';
  return REAL.includes(name) ? name : null;
}
/** at start: a real site with nobody to take the fee must not open. It could only hold bikes nobody can pay for, or give
    bookings away */
export function feePaymentsFrom(env = process.env) {
  const name = feeProvider(env);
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
