/* ตามร้านที่ลืมกดคืนรถ (0087, KickRent spec 4.7). Reviews and what a shop is measured on wait for the shop to record the
   return, so a forgotten one is chased:
     a day past the return time    the shop is told once, by the bell and emails its people chose (shop.notify_prefs)
     three days past               it is on the back office's list (ภาพรวม and การจอง › เลยเวลาคืนรถ) until someone records it
     any time past it              the team can record the return for the shop, with a reason
   The same for a booking nobody recorded anything of, neither a hand-over nor a no-show (0093): the shop is told, then the
   team finds out and sets it as a no-show or as picked up and returned.
   Nothing here changes a booking by itself: a person at the shop or on the team does.
   "Told" belongs to the return time it was about (booking.return_reminders), so a new return time is told about again. */
import { bookingDetail, queueTeamMail } from '../routes/customer.js';
import { fail } from './errors.js';
import { shortName } from './shop-bell.js';
import { shownName } from './shop-text.js';
import { when } from './notify.js';

export const TELL_SHOP_HOURS = 24;
export const TEAM_LIST_DAYS = 3;

/** the bookings (b) on the back office's list */
const OPEN = (tx) => tx`b.rental_id is null and (b.status = 'picked_up' or (b.status = 'confirmed' and b.cannot_supply_at is null))`;
export const onTeamList = (tx) => tx`${OPEN(tx)} and b.return_at <= now() - make_interval(days => ${TEAM_LIST_DAYS})`;

/** one pass (worker connection): tell each shop about the bikes it has not marked as back → how many emails were queued */
export async function lateReturnReminders(tx, batch = 50) {
  const due = await tx`
    select b.id from booking.bookings b
    where ${OPEN(tx)} and b.return_at <= now() - make_interval(hours => ${TELL_SHOP_HOURS})
      and not exists (select 1 from booking.return_reminders r where r.booking_id = b.id and r.due_at = b.return_at)
    order by b.return_at, b.id limit ${batch} for update of b skip locked`;
  let n = 0;
  for (const { id } of due) {
    const [told] = await tx`insert into booking.return_reminders (booking_id, due_at, reminded_at) select id, return_at, now() from booking.bookings where id = ${id}
                            on conflict (booking_id, due_at) do nothing returning id`;
    if (!told) continue;
    const b = await bookingDetail(tx, tx`b.id = ${id}`);
    const never = b.status === 'confirmed';   // neither picked up nor a no-show, as far as anyone wrote down
    await tx`select shop.notify_team(${b.shopId}, 'booking', ${`${never ? 'ยังไม่ได้บันทึกการรับรถ' : 'ยังไม่ได้กดคืนรถ'} ${b.refNo}`},
             ${`${shortName(b.guest?.firstName, b.guest?.lastName)} · ครบกำหนดคืน ${when(b.returnAt)} · ${never ? 'ลูกค้ามารับรถ กดรับรถแล้วกดคืนรถ ถ้าไม่ได้มา กดไม่มารับ' : 'ได้รถคืนแล้วกดรับรถคืน ถ้ายังไม่ได้คืน ติดต่อลูกค้า'}`},
             ${`/partner/#/bookings/${b.refNo}`}, false, 'return_overdue')`;
    n += await queueTeamMail(tx, 'return_overdue', id, { neverPicked: never });
  }
  return n;
}

/** the team records the return of booking b (bookingDetail, locked by the caller) for the shop. The hand-over is closed so
    its bikes can go out again; the odometer, fuel, charges and deposit stay empty: nobody at the shop wrote them down */
export async function returnAsTeam(tx, c, audit, b, reason) {
  const never = b.status === 'confirmed';   // nobody recorded the hand-over either: "รับและคืนรถแล้ว" (0093)
  if (b.status !== 'picked_up' && !never) fail(409, 'wrong_status', { status: b.status });
  if (never && b.overbooking?.cannotSupply) fail(409, 'shop_cannot_supply');
  const [late] = await tx`select 1 from booking.bookings where id = ${b.id} and return_at < now()`;
  if (!late) fail(409, 'return_time_not_reached', { returnAt: b.returnAt });
  if (never) await tx`select booking.team_close_unrecorded(${b.id}, ${reason})`;   // the back office's role may not write picked_up_at itself
  else await tx`update booking.bookings set status = 'returned', returned_at = now() where id = ${b.id}`;
  await tx`insert into booking.team_returns (shop_id, booking_id, due_at, reason) select shop_id, id, return_at, ${reason} from booking.bookings where id = ${b.id}`;
  const [h] = await tx`update booking.booking_handovers set closed_at = now() where booking_id = ${b.id} and in_at is null and archived_at is null returning id`;
  if (h) await tx`update booking.handover_bikes set closed_at = now() where handover_id = ${h.id} and in_fuel is null and archived_at is null`;
  const after = { status: 'returned', reason, dueAt: b.returnAt, ...(h || never ? { handover: 'not_recorded' } : {}) };
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
           values (${b.shopId}, ${b.id}, 'returned', 'platform', ${tx.json({ status: b.status })}, ${tx.json(after)})`;
  await audit(tx, c, { shopId: b.shopId, action: 'booking.return_for_shop', entityType: 'booking.bookings', entityId: b.id, before: { status: b.status }, after, why: reason, risky: true });
  const en = b.customerLanguage === 'en';
  /* no shop_id: a row with one is the shop's bell, and the traveller's leaves it out (0037) */
  await tx`insert into core.notifications (user_id, kind, title, body, link)
           values (${b.customerId}, 'review', ${en ? `Our team recorded your return to ${shownName(b, true)}` : `ทีมงานบันทึกว่าคืนรถที่ ${shownName(b)} แล้ว`},
                   ${en ? 'You can review the shop now. If your deposit has not come back, message the shop from this booking' : 'ให้คะแนนร้านได้แล้ว · ถ้ายังไม่ได้มัดจำคืน ส่งข้อความถึงร้านจากหน้าการจองนี้'}, ${`#/trips/${b.refNo}`})`;
  await tx`select shop.notify_team(${b.shopId}, 'booking', ${`ทีมงานกดคืนรถ ${b.refNo} แทนร้าน`}, ${reason}, ${`/partner/#/bookings/${b.refNo}`}, false)`;
  await queueTeamMail(tx, 'returned_by_team', b.id, { teamReason: reason });
}

/** the team's return of a booking as the shop sees it, or null: when and why, not who on the team */
export const teamReturnOf = async (tx, bookingId) =>
  (await tx`select created_at as at, reason from booking.team_returns where booking_id = ${bookingId} and archived_at is null`)[0] ?? null;
