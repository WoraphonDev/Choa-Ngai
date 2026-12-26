/* The booking fee is paid: the held booking is confirmed (lib/holds.js, 0088). confirmPaid is what every way of paying ends in.
   The only one so far is a pretend payment for a test machine, POST /api/bookings/:ref/simulate-payment, a route that does
   not exist anywhere else (feeProvider: FEE_PAYMENTS=simulate, and never on a real site). */
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { body, parse, ref, userId, uuid } from '../lib/http.js';
import { feeProvider } from '../lib/holds.js';
import { hashPin } from '../lib/pin.js';
import { newPin } from '../lib/pricing.js';
import { queueDeliver } from '../pms/queue.js';
import { bookingDetail, queueBookingMail, travellerDetail } from './customer.js';
import { tellDatesChanged } from '../lib/date-change.js';
import { feeOfBooking } from '../lib/booking-fee.js';
import { isPart } from '../lib/rental-parts.js';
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
    const b = await bookingDetail(tx, tx`b.id = ${bookingId}`);
    if (isPart(b)) { await tellPart(tx, b); return { state, tourBookings: [] }; }   // the rental goes on: no PIN, no hand-over, no "new booking"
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

/** days past the free ones are paid for (0100): both hear that the return time has moved, by the first booking's number */
async function tellPart(tx, b) {
  const lines = [...b.items.map((i) => ({ kind: 'bike', name: i.modelName, qty: i.quantity, amount: i.lineAmount })), ...b.addons.map((a) => ({ kind: 'addon', name: a.name, qty: a.quantity, amount: a.lineAmount }))];
  const first = await bookingDetail(tx, tx`b.id = ${b.rentalId}`), fee = (await feeOfBooking(tx, b)).feePayment?.paidAmount ?? 0;
  await queueBookingMail(tx, 'part_added', b.rentalId, { result: 'part', guestOnly: { partFee: fee },
    extension: { days: b.rentalDays, was: b.pickAt, returnAt: b.returnAt, amount: b.totalAmount, lines, partRef: b.refNo, collect: Number(first.totalAmount) + first.extension.amount + first.added.amount } });
}

/** `amount` (satang) came in for new dates (booking.date_changes) → 'paid', or why nothing changed: 'already', 'amount_mismatch', 'unknown',
    'payment_expired', 'cancelled'. In one transaction with what the new dates set off, as confirmPaid */
export async function datesPaid(worker, { changeId, bookingId, customerId, amount, via }) {
  return withCtx(worker, { userId: customerId }, async (tx) => {
    await tx`select id from booking.bookings where id = ${bookingId} for update`;   // as it is just before
    const was = await bookingDetail(tx, tx`b.id = ${bookingId}`), [{ state }] = await tx`select booking.pay_dates(${changeId}, ${amount}, ${via}) as state`;
    if (state !== 'paid') return state;
    const now = await bookingDetail(tx, tx`b.id = ${bookingId}`), dates = (b) => ({ pickAt: b.pickAt, returnAt: b.returnAt, rentalDays: b.rentalDays, totalAmount: b.totalAmount });
    await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, program_name)
             values (${was.shopId}, ${customerId}, 'booking.change_dates', 'booking.bookings', ${bookingId}, 'normal', ${tx.json(dates(was))}, ${tx.json(dates(now))}, 'api:customer')`;
    await tellDatesChanged(tx, was, { topUp: amount });
    return state;
  });
}

export function mountFeePayments(app, { sql, worker, env, onQueued = () => {} }) {
  if (feeProvider(env) !== 'simulate') return;
  /* the difference for new dates, pretended the same way. id: the request the page showed, so a page left open pays for no other */
  app.post('/api/bookings/:ref/change-dates/simulate-payment', async (c) => {
    const uid = userId(c), refNo = parse(ref, c.req.param('ref')), { id } = parse(z.object({ id: uuid }), await body(c));
    const [r] = await withCtx(sql, { userId: uid }, (tx) => tx`select d.booking_id, d.due_amount from booking.date_changes d join booking.bookings b on b.id = d.booking_id
      where d.id = ${id} and b.ref_no = ${refNo} and b.customer_id = ${uid}`);
    if (!r) fail(404, 'unknown_booking');
    const state = await datesPaid(worker, { changeId: id, bookingId: r.bookingId, customerId: uid, amount: r.dueAmount, via: 'simulated' });
    if (state === 'payment_expired') fail(409, 'change_expired');
    if (state !== 'paid') fail(409, 'payment_not_needed', { status: state });
    onQueued();
    return c.json({ booking: await withCtx(sql, { userId: uid }, (tx) => travellerDetail(tx, tx`b.id = ${r.bookingId}`)) });
  });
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
    if (isPart(detail)) return c.json({ booking: detail, tourBookings: [], emailedTo: detail.guest.email, note: 'the same rental goes on: no new PIN' });
    return c.json({ booking: { ...detail, pin: paid.pin }, tourBookings: paid.tourBookings, emailedTo: detail.guest.email,
      note: 'pin is shown once here, and in the confirmation email; only its hash is kept' });
  });
}
