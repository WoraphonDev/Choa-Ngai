/* The booking fee is paid: the held booking is confirmed (lib/holds.js, 0088). confirmPaid is what every way of paying ends in.
   The only one so far is a pretend payment for a test machine, POST /api/bookings/:ref/simulate-payment, a route that does
   not exist anywhere else (feeProvider: FEE_PAYMENTS=simulate, and never on a real site). */
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { parse, ref, userId } from '../lib/http.js';
import { feeProvider } from '../lib/holds.js';
import { hashPin } from '../lib/pin.js';
import { newPin } from '../lib/pricing.js';
import { queueDeliver } from '../pms/queue.js';
import { queueBookingMail, travellerDetail } from './customer.js';
import { tellTourBooked } from './tours.js';

/** `amount` (satang) came in for this booking → { state: 'confirmed', booking, pin, tourBookings: [{ ref, pin }] }, or only the state
    when it changed nothing: 'already', 'amount_mismatch', 'unknown', or how the booking ended ('payment_expired',
    'cancelled'). On the worker's connection, as the traveller: the database lets only this confirm a held booking. The
    PINs, the emails, the shop's notice and its own system all start here, in the same transaction */
export async function confirmPaid(worker, { bookingId, customerId, amount, via }) {
  return withCtx(worker, { userId: customerId }, async (tx) => {
    const pin = newPin();
    const [{ state }] = await tx`select booking.confirm_paid(${bookingId}, ${amount}, ${via}, ${hashPin(pin)}) as state`;
    if (state !== 'confirmed') return { state };
    await queueDeliver(tx, bookingId);
    const tourBookings = [];
    for (const { id } of await tx`select id from tour.bookings where bike_booking_id = ${bookingId} and status = 'confirmed' order by id`) {
      const tripPin = newPin();
      await tx`update tour.bookings set pin_hash = ${hashPin(tripPin)} where id = ${id}`;
      const b = await tellTourBooked(tx, id, tripPin);
      tourBookings.push({ ref: b.refNo, pin: tripPin });
    }
    await queueBookingMail(tx, 'confirmed', bookingId, { pin });
    return { state, pin, tourBookings };
  });
}

export function mountFeePayments(app, { sql, worker, env, onQueued = () => {} }) {
  if (feeProvider(env) !== 'simulate') return;
  app.post('/api/bookings/:ref/simulate-payment', async (c) => {
    const uid = userId(c), refNo = parse(ref, c.req.param('ref'));
    const [b] = await withCtx(sql, { userId: uid }, (tx) => tx`select b.id, f.fee_amount from booking.bookings b join booking.booking_fees f on f.booking_id = b.id
      where b.ref_no = ${refNo} and b.customer_id = ${uid}`);
    if (!b) fail(404, 'unknown_booking');
    const paid = await confirmPaid(worker, { bookingId: b.id, customerId: uid, amount: b.feeAmount, via: 'simulated' });
    if (paid.state === 'payment_expired') fail(409, 'payment_expired');
    if (paid.state !== 'confirmed') fail(409, 'payment_not_needed', { status: paid.state });
    onQueued();
    const detail = await withCtx(sql, { userId: uid }, (tx) => travellerDetail(tx, tx`b.id = ${b.id}`));
    return c.json({ booking: { ...detail, pin: paid.pin }, tourBookings: paid.tourBookings, emailedTo: detail.guest.email,
      note: 'pin is shown once here, and in the confirmation email; only its hash is kept' });
  });
}
