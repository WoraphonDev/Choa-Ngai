/* Work for a shop's PMS, queued in the same transaction as the change that needs it (a booking made, cancelled, moved
   to other dates), as a sys.outbox row 'pms.<action>' that the worker sends (server/pms/engine.js sender). So the
   traveller never waits on the shop's system, and nothing is lost when it is down: the outbox tries again later.
   Runs as whoever made the change (RLS): it reads only the booking and its shop's lines, which they can see.
   While PMS links are closed (lib/switches.js) nothing is queued. */

import { pmsOpen } from '../lib/switches.js';

/** a booking with bikes on a line the PMS runs: pms_status 'pending' and delivery queued → whether it was */
export async function queueDeliver(tx, bookingId) {
  if (!pmsOpen()) return false;
  const [b] = await tx`
    update booking.bookings b set pms_status = 'pending'
    where b.id = ${bookingId} and exists (select 1 from booking.booking_items i join shop.fleet_lines f on f.id = i.fleet_line_id
                                          where i.booking_id = b.id and f.source = 'pms')
    returning b.id`;
  if (!b) return false;
  await put(tx, 'deliver', bookingId);
  return true;
}

/** a booking the team moved to another shop: the back office's role may not write pms_status, so the delivery sets it all */
export async function queueMoved(tx, bookingId) {
  if (!pmsOpen()) return false;
  const [b] = await tx`select 1 from booking.booking_items i join shop.fleet_lines f on f.id = i.fleet_line_id where i.booking_id = ${bookingId} and f.source = 'pms' limit 1`;
  if (b) await put(tx, 'deliver', bookingId);
  return !!b;
}

/** the booking's reservations in the PMS go (cancelled) or are made again (dates changed), when it has any */
export async function queueAfterChange(tx, bookingId, action /* 'cancel' | 'redeliver' */) {
  if (!pmsOpen()) return false;
  const [b] = await tx`select pms_status from booking.bookings where id = ${bookingId}`;
  if (!b || b.pmsStatus === 'not_required') return false;
  await put(tx, action, bookingId);
  return true;
}

const put = (tx, action, bookingId) => tx`
  insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${`pms.${action}`}, 'booking.bookings', ${bookingId}, ${tx.json({ bookingId })})`;
