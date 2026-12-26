/* Ending a booking that was confirmed (KickRent spec 3.3; 0093_cancel_and_refunds.sql): what cancelling costs and gives back,
   a shop that cannot give the bike, and a traveller who never came.
     the shop's fee      none on a booking made since 0093. An older one keeps the terms it was booked with (lib/pricing.js)
     the booking fee     back in full when cancelled in the free time (its last moment included), or when the shop or the team
                         ended it; not when late. The database writes what is owed (booking.fee_refunds, one a booking, from
                         what was really paid) as the booking is cancelled, whoever does it. Owed, not sent: there is no transfer yet
     no bike to give     the shop says so ("จัดรถให้ไม่ได้"), or missed its time to settle an overbooking: the traveller moves to
                         another shop or cancels, both as the shop's doing. Said by the shop and not answered by the pick-up
                         time, it is cancelled here
   Times are the database's, read after the row is locked: bookingDetail's readAt. */
import { bookingDetail, queueBookingMail } from '../routes/customer.js';
import { cancelPackageTrip } from '../routes/tours.js';
import { queueAfterChange } from '../pms/queue.js';
import { fail } from './errors.js';

/** a setting straight from the table: the cache is a minute old, and these are judged by what is set at that moment */
export const settingNow = async (tx, key, fallback) => (await tx`select value from sys.settings where key = ${key} and archived_at is null`)[0]?.value ?? fallback;

/** may this be recorded as a no-show yet? booking.no_show_hours after the pick-up time, exactly then included (b: bookingDetail) */
export async function checkNoShow(tx, b) {
  const hours = await settingNow(tx, 'booking.no_show_hours', 2), from = new Date(new Date(b.pickAt).getTime() + hours * 36e5);
  if (new Date(b.readAt) < from) fail(409, 'pickup_time_not_reached', { hours, from });
  if (b.overbooking?.late) fail(409, 'shop_cannot_supply');   // the shop had no bike: not the traveller's absence
}

/** end booking b (bookingDetail, locked) because the shop had no bike: cancelled as the shop's doing, everything given back.
    by: who the history says did it ('shop', 'system') · bell: false when it is the traveller's own page that says so */
export async function cancelForShop(tx, b, { reason, by, kind = 'cancelled', after = {} }) {
  await tx`update booking.bookings set status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = 'shop', cancel_reason = ${reason}, cancel_fee = 0,
             pms_status = case when pms_status = 'conflict' then 'resolved' else pms_status end where id = ${b.id}`;
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
           values (${b.shopId}, ${b.id}, ${kind}, ${by}, ${tx.json({ status: b.status })}, ${tx.json({ status: 'cancelled', cancelFee: 0, ...after })}, ${-b.totalAmount})`;
  await tx`select booking.release_inventory(${b.id})`;
  const tripsGone = await cancelPackageTrip(tx, b.id, { by: 'shop', reason });   // a package's trip goes with its bike (0027)
  await queueAfterChange(tx, b.id, 'cancel');
  return tripsGone;
}

/** bookings the shop could not supply whose traveller had not chosen by the pick-up time (worker connection) → how many.
    One at a time, each in its own transaction: run again, or on two copies of the API, each is cancelled and told once */
export async function cancelUnanswered(worker, { log = console } = {}) {
  const due = await worker`select id, customer_id from booking.bookings where status = 'confirmed' and cannot_supply_at is not null and pick_at <= now() order by pick_at limit 50`;
  let n = 0;
  for (const { id, customerId } of due) {
    try {
      n += await worker.begin(async (tx) => {
        await tx`select set_config('app.user_id', ${customerId}, true), set_config('timezone', 'Asia/Bangkok', true)`;   // the emails and the bell go the traveller's way
        const [mine] = await tx`select id from booking.bookings where id = ${id} and status = 'confirmed' and cannot_supply_at is not null and pick_at <= clock_timestamp() for update skip locked`;
        if (!mine) return 0;
        const b = await bookingDetail(tx, tx`b.id = ${id}`), reason = 'ร้านจัดรถให้ไม่ได้ และถึงเวลารับรถแล้ว';
        const tripsGone = await cancelForShop(tx, b, { reason, by: 'system', after: { how: 'not_answered' } });
        await tx`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
                 values (${b.shopId}, 'booking.cancel', 'booking.bookings', ${id}, 'risky', ${tx.json({ status: 'confirmed' })}, ${tx.json({ status: 'cancelled', how: 'not_answered' })}, ${reason}, 'worker:cannot-supply')`;
        await queueBookingMail(tx, 'cancelled', id, { cancelFee: 0, tripsGone, cannotSupply: true, unanswered: true });
        return 1;
      });
    } catch (e) { log.error?.(`cannot-supply ${id}:`, e.message); }
  }
  return n;
}
