/* เช่าหน้าร้าน (shop.walk_ins, 0160, KickRent spec 3.16): a bike rented at the counter, written down so the site does not sell it too.
     booked → out (handed over, the same record as a booking's: lib/handover.js) → returned (one bike at a time, or all) · cancelled until it is out
   The calendar's numbers are the database's: shop.walk_in_* are the only writers and take the days the way a booking does, and
   shop.units_free is what is left, with a bike past its return time held for today and tomorrow, worked out each time it is asked.
   No name, phone or rent of the customer is kept, and nothing here reaches the money, the reviews or the badge. */
import { z } from 'zod';
import { fail } from './errors.js';
import { note } from './http.js';
import { FUEL, handoverOf, recordPickup } from './handover.js';
import { shortName, teamBell } from './shop-bell.js';
import { inShopsLanguage } from './shop-lang.js';
import { when } from './notify.js';

const satang = z.number().int().min(0).max(100_000_000);
export const WalkInBack = z.object({
  bikes: z.array(z.object({ slot: z.number().int().min(0).max(49), odometerKm: z.number().int().min(0).max(2_000_000), fuel: z.number().int().min(0).max(FUEL),
    damage: note(300).nullish().transform((v) => v || null) })).min(1).max(50),
  fuelCharge: satang.default(0), lateCharge: satang.default(0), damageCharge: satang.default(0),
  depositReturned: satang, note: note(500).nullish().transform((v) => v || null),
});

/** the rentals the shop looks after now, and those that came back in the last week (their bars in the calendar) · where: one of them */
export async function walkInsOf(tx, shopId, where = tx`(w.status in ('booked', 'out') or (w.status = 'returned' and w.returned_at > now() - interval '7 days'))`) {
  const rows = await tx`
    select w.id, w.fleet_line_id, m.code as model, m.name as model_name, w.quantity, w.from_day::text, w.to_day::text, w.status, w.note, w.out_at, w.return_at, w.returned_at,
           w.created_at, w.row_version, u.display_name as created_by, (w.status = 'out' and w.return_at <= now()) as late,
           h.out_by, coalesce(h.bikes, '[]'::jsonb) as bikes
    from shop.walk_ins w join shop.fleet_lines f on f.id = w.fleet_line_id join catalog.bike_models m on m.id = f.bike_model_id left join core.users u on u.id = w.created_by
      left join lateral (select ou.display_name as out_by, (select jsonb_agg(jsonb_build_object('slot', hb.slot, 'bikeId', hb.bike_id, 'plate', hb.plate, 'back', hb.in_fuel is not null) order by hb.slot)
                                  from booking.handover_bikes hb where hb.handover_id = x.id and hb.archived_at is null) as bikes
                           from booking.booking_handovers x left join core.users ou on ou.id = x.out_by where x.walk_in_id = w.id and x.archived_at is null) h on true
    where w.shop_id = ${shopId} and w.archived_at is null and ${where}
    order by (w.status = 'out' and w.return_at <= now()) desc, w.from_day, w.created_at limit 500`;
  const clashes = new Map();
  for (const id of new Set(rows.filter((w) => w.late).map((w) => w.fleetLineId))) clashes.set(id, await clashOf(tx, shopId, id));
  return rows.map(({ fleetLineId, ...w }) => ({ ...w, open: w.status === 'booked' ? w.quantity : w.bikes.filter((k) => !k.back).length, clash: w.late ? clashes.get(fleetLineId) : null }));
}

/** more bikes of a model promised than there are, on these days (today and tomorrow unless said): the days, and the paid bookings waiting for a bike on
    them, soonest first. null: there are enough. Which of the bookings goes without is the shop's to decide */
export async function clashOf(tx, shopId, fleetLineId, days = null) {
  const over = await tx`select i.day::text as day, -shop.units_free(i) as missing from shop.inventory_days i
    where i.shop_id = ${shopId} and i.fleet_line_id = ${fleetLineId} and i.archived_at is null
      and ${days ? tx`i.day = any(${days}::date[])` : tx`i.day - (now() at time zone 'Asia/Bangkok')::date in (0, 1) and shop.units_free(i) < 0`} order by i.day`;
  if (!over.length) return null;
  const at = over.map((x) => x.day);
  const bookings = await tx`
    select b.ref_no, b.pick_at, g.first_name, g.last_name, g.rider_first_name, g.rider_last_name
    from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
    where b.shop_id = ${shopId} and b.rental_id is null and b.status = 'confirmed' and not b.unconfirmed
      and exists (select 1 from booking.booking_items i where i.booking_id = b.id and i.fleet_line_id = ${fleetLineId})
      and exists (select 1 from booking.held_dates(b.id) d where d = any(${at}::date[]))
    order by b.pick_at, b.id limit 10`;
  return { days: at, bookings: bookings.map((b) => ({ refNo: b.refNo, pickAt: b.pickAt, guest: shortName(b.riderFirstName ?? b.firstName, b.riderFirstName ? b.riderLastName : b.lastName) })) };
}

/** how many of each model are free on each day of [from, to) */
export async function freeOf(tx, shopId, from, to) {
  const rows = await tx`
    select f.id, m.code as model, m.name as model_name, f.units, coalesce(jsonb_agg(jsonb_build_object('day', i.day::text, 'left', greatest(0, shop.units_free(i))) order by i.day) filter (where i.id is not null), '[]') as days
    from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
      left join shop.inventory_days i on i.fleet_line_id = f.id and i.day >= ${from}::date and i.day < ${to}::date and i.archived_at is null
    where f.shop_id = ${shopId} and f.archived_at is null group by f.id, m.id order by f.base_price_per_day, m.name`;
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  return rows.map((l) => ({ ...l, left: l.days.length === n ? Math.min(...l.days.map((d) => d.left)) : 0 }));
}

/** hand the bikes over: the record, then the rental is out */
export async function handOut(tx, shopId, w, record) {
  await recordPickup(tx, { id: w.id, shopId, bikeCount: w.quantity, fleetLineId: w.fleetLineId, walkIn: true }, record);
  await tx`select shop.walk_in_out(${w.id})`;
  return handoverOf(tx, w.id, 'walk_in_id');
}

/** take back the bikes in r.bikes, one or all → is every bike back */
export async function takeBack(tx, w, r) {
  const slots = r.bikes.map((x) => x.slot);
  if (new Set(slots).size !== slots.length) fail(422, 'bike_count');
  const rows = await tx`select hb.id, hb.slot, hb.out_odometer_km from booking.handover_bikes hb join booking.booking_handovers h on h.id = hb.handover_id
    where h.walk_in_id = ${w.id} and h.archived_at is null and hb.archived_at is null and hb.in_fuel is null`;
  for (const x of r.bikes) {
    const row = rows.find((y) => y.slot === x.slot);
    if (!row) fail(409, 'bike_back_already', { slot: x.slot });
    if (x.odometerKm < row.outOdometerKm) fail(422, 'odometer_back', { slot: x.slot, out: row.outOdometerKm });
    await tx`update booking.handover_bikes set in_odometer_km = ${x.odometerKm}, in_fuel = ${x.fuel}, in_damage = ${x.damage} where id = ${row.id}`;
  }
  const [{ done }] = await tx`select shop.walk_in_back(${w.id}, ${slots}::smallint[], ${r.fuelCharge}, ${r.lateCharge}, ${r.damageCharge}, ${r.depositReturned}, ${r.note}) as done`;
  return done;
}

/** the deposit taken and what went back so far, and each return */
export const returnsOf = (tx, id) => tx`select r.slots, r.fuel_charge, r.late_charge, r.damage_charge, r.deposit_returned, r.note, r.created_at as at, u.display_name as by
  from shop.walk_in_returns r left join core.users u on u.id = r.created_by where r.walk_in_id = ${id} order by r.created_at, r.id`;

/** one pass (worker connection): the shop's bell about bikes at the counter, once a Thai day each while it lasts
      out and past its return time     take it back or extend it
      written down, its day has passed and it was never handed over     hand it over or cancel it (the days it was written for only)
    From 08:00 on, except the first word on a bike that has just run over. Nothing about what is free depends on this → how many were told */
export async function walkInReminders(tx, batch = 200) {
  const due = await tx`
    with t as (select (now() at time zone 'Asia/Bangkok')::date as day, extract(hour from now() at time zone 'Asia/Bangkok') >= 8 as awake)
    select w.id, w.shop_id, w.status, w.return_at, w.from_day::text, m.name as model, s.language,
           (select string_agg(hb.plate, ', ' order by hb.slot) from booking.booking_handovers h join booking.handover_bikes hb on hb.handover_id = h.id
             where h.walk_in_id = w.id and h.archived_at is null and hb.archived_at is null and hb.in_fuel is null) as plates
    from shop.walk_ins w join t on true join shop.shops s on s.id = w.shop_id join shop.fleet_lines f on f.id = w.fleet_line_id join catalog.bike_models m on m.id = f.bike_model_id
    where w.archived_at is null and s.archived_at is null and w.reminded_on is distinct from t.day
      and ((w.status = 'out' and w.return_at <= now() and (t.awake or w.reminded_on is null)) or (w.status = 'booked' and w.from_day < t.day and w.to_day >= t.day and t.awake))
    order by w.id limit ${batch} for update of w skip locked`;
  for (const w of due) {
    await tx`update shop.walk_ins set reminded_on = (now() at time zone 'Asia/Bangkok')::date where id = ${w.id}`;
    const what = [w.model, w.plates].filter(Boolean).join(' · '), out = w.status === 'out';
    const title = inShopsLanguage(w, out ? { th: `เลยกำหนดคืน ${what}`, en: `Overdue: ${what}` } : { th: `ยังไม่ได้ส่งรถ ${w.model}`, en: `Not handed over: ${w.model}` });
    const text = inShopsLanguage(w, out
      ? { th: `เช่าหน้าร้าน กำหนดคืน ${when(w.returnAt)} · รถยังไม่ว่างจนกว่าจะกดรับคืนหรือเช่าต่อ`, en: `Walk-in rental, due back ${when(w.returnAt, true)} · Held until you record the return or extend it` }
      : { th: 'เช่าหน้าร้านที่จดไว้เลยวันรับแล้ว · ลูกค้ามารับ กดส่งรถ ถ้าไม่มา กดยกเลิก', en: 'A walk-in rental is past its pick-up day · Hand the bike over, or cancel it if nobody came' });
    await teamBell(tx, w.shopId, 'booking', title, text, `/partner/#/calendar/${w.id}`, { event: 'return_overdue' });
  }
  return due.length;
}
