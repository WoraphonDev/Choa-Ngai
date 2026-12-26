/* A change of dates that costs more booking fee (KickRent spec 3.3; 0095_date_changes.sql). The booking stays as it is, days,
   price and all, while the difference is waited for: booking.hold_minutes, never past the old pick-up time nor past when the new
   one can still be booked. Only the added days are held. Paid, the request takes effect as it was asked; run out, given up,
   or the booking itself over or without a bike, the added days are free again, by the database and once (0095).
   Nobody but the traveller hears of a request: the shop, the emails and the reminders follow the dates once they are real. */
import { queueAfterChange } from '../pms/queue.js';
import { queueBookingMail } from '../routes/customer.js';
import { feeProvider, mayCollect, trialPay } from './holds.js';

/** the request a booking is waiting on, as its traveller sees it, or null. laterFree: paid after the free time they have now is
    over, the new dates bring no free cancellation back */
export async function waitingChange(tx, b) {
  const [r] = await tx`select id, pick_at, return_at, rental_days, total_amount, due_amount as due, expires_at, free_cancel_until, greatest(0, extract(epoch from expires_at - clock_timestamp()))::float8 as left_seconds,
      exists (select 1 from pay.fee_links l where l.change_id = date_changes.id and l.status <> 'failed') as linked
    from booking.date_changes where booking_id = ${b.id} and status = 'awaiting_payment'`;
  return r ? { ...r, freeUntilNow: b.freeCancelUntil, simulate: feeProvider() === 'simulate', ...(trialPay() && { trial: true }), payHere: await mayCollect(tx, { pay: true }) } : null;   // payHere: it can be paid this minute · linked: they were given a way to pay, so they may have paid
}

/** the new dates are real: the shop's system, both emails and bells · before: the booking as it was · topUp: what was paid for it ·
    back: { amount, fee } when the fee came out lower and the difference goes back to their card (0143) · kept: { paid, spare } when the fee came out lower and they chose not to have the difference back (0114). All are for the traveller alone */
export async function tellDatesChanged(tx, b, { topUp = 0, kept = null, back = null } = {}) {
  await queueAfterChange(tx, b.id, 'redeliver');
  await queueBookingMail(tx, 'dates_changed', b.id, { before: { pickAt: b.pickAt, returnAt: b.returnAt, days: b.rentalDays, total: b.totalAmount }, guestOnly: { ...(topUp && { topUp }), ...(kept && { feeKept: kept }), ...(back && { feeBack: back }) } });
}
