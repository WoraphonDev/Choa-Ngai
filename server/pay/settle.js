/* A payment that came in is decided on, once (pay.fee_charges; KickRent spec 3.3, 3.13, 3.15): used for what it was paid for, given back in full,
   or left for a person. How we came to know of it (a message, or by asking: runner.js) makes no difference. The payment, what it does to
   the booking, the PINs, the emails and what is to be given back are one transaction: all of it or nothing, and then it is done again.
     applied   in time and the right amount, as every way of paying (booking.confirm_paid, booking.pay_dates) · or late, when all that is
               asked of a late one holds: booking.confirm_late, the account's limits, and the shop open on those days
     refund    booking over, paid twice, too late, no bikes, or the account closed since. pay.fee_refund_sends has all of it as `planned`: nothing is sent from here, and the
               traveller hears that the money came in and is on its way back, never that it was sent
     review    another amount than asked for, or no link of ours: nothing is confirmed and nothing goes back by itself */
import { withCtx } from '../db.js';
import { again } from '../lib/db-again.js';
import { confirmLate, datesPaid, confirmPaid } from '../routes/fee-payment.js';
import { queueFeeChecking, queueFeeReturning } from '../routes/customer.js';
import { lockDue, tellTeam } from './links.js';

/** the link a payment is of, by our reference and the provider's number: both when both are there. Null: none, or they disagree */
export async function linkOf(worker, pay, { reference, linkId }) {
  const rows = await worker`select * from pay.fee_links where provider = ${pay.provider} and mode = ${pay.mode} and (id = ${reference ?? null}::uuid or provider_link_id = ${linkId ?? null})`;
  const [l] = rows;
  return rows.length === 1 && (!reference || l.id === reference) && (!linkId || !l.providerLinkId || l.providerLinkId === linkId) ? l : null;
}

const OVER = { already: 'duplicate', cancelled: 'cancelled', payment_expired: 'change_over' };
class Again extends Error {}

/** charge: { chargeId, amount, method, paidAt, reference, linkId } → 'applied', 'refund', 'review', or 'decided' when it was before */
export async function settle({ worker, pay, env = process.env }, charge) {
  /* told again of one that is decided: nothing to lock. Not decided here yet: asked once more below, with the locks */
  if ((await worker`select 1 from pay.fee_charges where provider = ${pay.provider} and mode = ${pay.mode} and charge_id = ${charge.chargeId} and outcome <> 'pending'`).length) {
    await again(() => worker`select pay.payment_came(${pay.provider}, ${pay.mode}, ${charge.chargeId})`);   // a refund of it that was closed because the provider never had it (0152)
    return 'decided';
  }
  const link = await linkOf(worker, pay, charge);
  if (!link) return again(() => worker.begin((tx) => decide(tx, null, async () => ({ outcome: 'review', reason: 'no_link' }))));
  const [{ customerId }] = await worker`select customer_id from booking.bookings where id = ${link.bookingId}`;
  for (let i = 0; ; i++) {
    try {
      return await again(() => withCtx(worker, { userId: customerId }, async (tx) => {   // locks: the order of 0126
        const b = await lockDue(tx, link.bookingId, link.changeId);
        await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${customerId}, 0))`;
        await tx`select 1 from pay.fee_links where id = ${link.id} for update`;
        return decide(tx, b, () => use(tx, b));
      }));
    } catch (e) { if (!(e instanceof Again) || i >= 3) throw e; }   // the time ran out between withCtx's look and ours: withCtx lets it go first
  }

  /** what this payment does, all of it done but the payment's own row */
  async function use(tx, b) {
    if (charge.amount !== link.amount) return { outcome: 'review', reason: 'amount_mismatch' };
    /* nobody could open the booking or cancel it. The account's lock is held, and closing it takes the same one (routes/account.js) */
    if (!(await tx`select 1 from core.users where id = ${customerId} and archived_at is null`).length) return { outcome: 'refund', reason: 'account_closed' };
    const paid = { bookingId: link.bookingId, amount: charge.amount, via: pay.provider };
    if (link.changeId) {
      const state = await datesPaid(tx, { ...paid, changeId: link.changeId, customerId });
      return state === 'paid' ? { outcome: 'applied' } : OVER[state] ? { outcome: 'refund', reason: state === 'cancelled' ? 'change_over' : OVER[state] } : { outcome: 'review', reason: state };
    }
    const { state } = await confirmPaid(tx, paid);
    if (state === 'confirmed') return { outcome: 'applied' };
    if (state !== 'payment_expired') return OVER[state] ? { outcome: 'refund', reason: OVER[state] } : { outcome: 'review', reason: state };
    if (b.status === 'awaiting_payment') throw new Again('the time ran out just now');
    const late = await confirmLate(tx, { ...paid, customerId, paidAt: charge.paidAt, env });
    return late === 'confirmed' ? { outcome: 'applied', reason: 'late' } : { outcome: 'refund', reason: late };
  }

  async function decide(tx, b, how) {
    const mode = pay.mode, provider = pay.provider;
    await tx`insert into pay.fee_charges (provider, mode, link_id, charge_id, amount, method, paid_at) values (${provider}, ${mode}, ${link?.id ?? null}, ${charge.chargeId}, ${charge.amount}, ${charge.method}, ${charge.paidAt})
      on conflict (provider, mode, charge_id) do nothing`;
    const [c] = await tx`select * from pay.fee_charges where provider = ${provider} and mode = ${mode} and charge_id = ${charge.chargeId} for no key update`;
    if (c.outcome !== 'pending') return 'decided';
    if (link) {   // paid, whatever is decided: before the booking changes, which would have it closed
      await tx`update pay.fee_links set status = 'paid', last_error = null where id = ${link.id} and status <> 'paid'`;
      if (charge.linkId) await tx`update pay.fee_links set provider_link_id = ${charge.linkId} where id = ${link.id} and provider_link_id is null`;
    }
    const { outcome, reason = null } = await how();
    await tx`update pay.fee_charges set outcome = ${outcome}, outcome_reason = ${reason} where id = ${c.id}`;
    const about = { entityType: 'pay.fee_charges', entityId: c.id, after: { outcome, reason, amount: Number(c.amount), booking: b?.refNo ?? null, mode } };
    if (outcome === 'refund') {
      await tx`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, reason, amount) values (${provider}, ${mode}, ${c.id}, ${link.bookingId}, ${reason}, ${c.amount})`;
      await queueFeeReturning(tx, link.bookingId, { amount: Number(c.amount), kind: link.kind, reason });
      await tellTeam(tx, { ...about, action: 'payment.refund_planned', risk: 'normal', reason: 'เงินที่เข้ามาใช้กับการจองไม่ได้ จดไว้ว่าต้องคืนเต็มจำนวน' });
    }
    if (outcome === 'review' && link) await queueFeeChecking(tx, link.bookingId);   // whose it is, is known: they need not pay again
    if (outcome === 'review') await tellTeam(tx, { ...about, action: 'payment.review', reason: 'เงินเข้ามาแล้วแต่ยอดไม่ตรงหรือจับคู่กับลิงก์ไม่ได้ ระบบไม่ยืนยันและไม่คืนเอง ต้องให้คนตรวจ' });
    return outcome;
  }
}
