/* รถแต่ละคัน (shop.bikes) และบันทึกส่งมอบ/รับคืน (booking.booking_handovers, handover_bikes, handover_photos), 0054.
   Travellers still book "model × count"; the shop picks the actual bikes at hand-over. A bike is out while a hand-over of
   it has not come back (in_fuel is null, and the team has not closed it: closed_at, 0087): the database lets a bike be out on one booking at a time. A bike in repair, or
   whose insurance (พ.ร.บ.) or road tax has run out, cannot be handed over. */
import { z } from 'zod';
import { fail } from './errors.js';
import { todayTh } from './http.js';
import { mustChoose } from './choices.js';

export const FUEL = 4;   // 0 empty … 4 full
export const SIDES = ['front', 'back', 'left', 'right'];
/* the papers a shop checks: catalog.choices 'handover_doc' (0062, หลังบ้าน › รายการตัวเลือก) */

const text = (min, max) => z.string().trim().min(min).max(max);
const opt = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const km = z.number().int().min(0).max(2_000_000);
const satang = z.number().int().min(0).max(100_000_000);

export const BikeIn = z.object({
  fleetLineId: z.string().uuid(),
  plateNo: text(2, 20).transform((v) => v.replace(/\s+/g, ' ')),
  plateProvince: text(2, 40),
  modelYear: z.number().int().min(1990).max(2100).nullish().transform((v) => v ?? null),
  color: opt(30),
  odometerKm: km.default(0),
  insuranceExpiresOn: date,
  taxExpiresOn: date,
  status: z.enum(['ready', 'repair']).default('ready'),
  statusNote: opt(200),
  rowVersion: z.number().int().optional(),
});

/** the shop's bikes, in use first by model then plate · outRef: the booking a bike is out on, outWalkIn: or the rental at the counter (0160) · km: its latest odometer */
export const bikesOf = (tx, shopId, where = tx`true`) => tx`
  select k.id, k.fleet_line_id, m.code as model, m.name as model_name, k.plate_no, k.plate_province, k.model_year, k.color,
         greatest(k.odometer_km, coalesce((select max(greatest(hb.out_odometer_km, coalesce(hb.in_odometer_km, 0))) from booking.handover_bikes hb
                                           where hb.bike_id = k.id and hb.archived_at is null), 0)) as km,
         k.odometer_km, k.insurance_expires_on::text, k.tax_expires_on::text, k.status, k.status_note, k.row_version,
         o.ref_no as out_ref, o.walk_in_id as out_walk_in
  from shop.bikes k join shop.fleet_lines f on f.id = k.fleet_line_id join catalog.bike_models m on m.id = f.bike_model_id
    left join lateral (select b.ref_no, h.walk_in_id from booking.handover_bikes hb join booking.booking_handovers h on h.id = hb.handover_id left join booking.bookings b on b.id = h.booking_id
      where hb.bike_id = k.id and hb.in_fuel is null and hb.closed_at is null and hb.archived_at is null limit 1) o on true
  where k.shop_id = ${shopId} and k.archived_at is null and ${where}
  order by m.name, k.plate_no`;

/** why a bike cannot go out today, or null */
export const notReady = (k, today = todayTh()) => {
  if (k.outRef || k.outWalkIn) return 'bike_out';
  if (k.status !== 'ready') return 'bike_in_repair';
  if (k.insuranceExpiresOn && k.insuranceExpiresOn < today) return 'insurance_expired';
  if (k.taxExpiresOn && k.taxExpiresOn < today) return 'tax_expired';
  return null;
};

/* ---------- hand-over: the shop gives the bikes ---------- */
const BikeOut = z.object({ slot: z.number().int().min(0).max(49), bikeId: z.string().uuid().nullish(), odometerKm: km,
  fuel: z.number().int().min(0).max(FUEL), marks: opt(300) });
export const PickupIn = z.object({
  docs: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,29}$/)).min(1).max(10).transform((a) => [...new Set(a)]),
  depositMethod: z.enum(['cash', 'transfer', 'passport', 'none']),
  depositAmount: satang,
  bikes: z.array(BikeOut).min(1).max(50),
});
const BikeIn2 = z.object({ slot: z.number().int().min(0).max(49), odometerKm: km, fuel: z.number().int().min(0).max(FUEL), damage: opt(300) });
export const ReturnIn = z.object({
  bikes: z.array(BikeIn2).min(1).max(50),
  fuelCharge: satang.default(0), lateCharge: satang.default(0), damageCharge: satang.default(0),
  depositReturned: satang, note: opt(500),
});

const slotsOk = (list, n) => list.length === n && new Set(list.map((x) => x.slot)).size === n && list.every((x) => x.slot < n);

/* whose hand-over it is: a booking's (booking_id) or a rental at the counter's (walk_in_id, 0160) */
/** the photos taken so far (in use): [{ id, stage, slot, side }] */
export const photosOf = (tx, id, of = 'booking_id') => tx`
  select id, stage, slot, side from booking.handover_photos where ${tx(of)} = ${id} and archived_at is null order by stage desc, slot, side`;

/** record the hand-over of booking b ({ id, shopId, bikeCount, depositAmount }) in the caller's transaction → plates handed over
    b.walkIn: a rental at the counter ({ id, shopId, bikeCount, fleetLineId, walkIn: true }), the same record, but no booked deposit to keep under */
export async function recordPickup(tx, b, h) {
  if (!slotsOk(h.bikes, b.bikeCount)) fail(422, 'bike_count', { bikes: b.bikeCount });
  if (h.depositAmount > 0 && ['passport', 'none'].includes(h.depositMethod)) fail(422, 'deposit_method');
  /* the deposit taken is at most the one the traveller booked with (deposit per bike × bikes): not any amount (FIX-07) */
  if (!b.walkIn && h.depositAmount > Number(b.depositAmount)) fail(422, 'deposit_over_booking', { deposit: Number(b.depositAmount) });
  await mustChoose(tx, 'handover_doc', h.docs);
  /* the four sides of every bike, taken before saving */
  const of = b.walkIn ? 'walk_in_id' : 'booking_id', shots = await photosOf(tx, b.id, of);
  const missing = h.bikes.flatMap(({ slot }) => SIDES.filter((s) => !shots.some((p) => p.stage === 'out' && p.slot === slot && p.side === s)).map((side) => ({ slot, side })));
  if (missing.length) fail(422, 'photos_missing', { missing });
  const ids = h.bikes.map((x) => x.bikeId).filter(Boolean);
  if (new Set(ids).size !== ids.length) fail(422, 'same_bike_twice');
  const known = ids.length ? await bikesOf(tx, b.shopId, tx`k.id = any(${ids}::uuid[])`) : [];
  for (const id of ids) {
    const k = known.find((x) => x.id === id);
    if (!k) fail(422, 'unknown_bike', { bikeId: id });
    const why = notReady(k);
    if (why) fail(409, why, { bikeId: id, plate: `${k.plateNo} ${k.plateProvince}`, ref: k.outRef ?? undefined });
  }
  /* the models booked, as many of each as booked: another model would be out of stock it was never counted against
     (QA L3). A bike not on record (no bikeId) is the shop's word, as before */
  const booked = b.walkIn ? new Map([[b.fleetLineId, b.bikeCount]]) : new Map((await tx`select fleet_line_id, sum(quantity)::int as n from booking.booking_items where booking_id = ${b.id} group by fleet_line_id`)
    .map((x) => [x.fleetLineId, x.n]));
  for (const k of known) {
    const left = booked.get(k.fleetLineId) ?? 0;
    if (left < 1) fail(422, 'wrong_model', { bikeId: k.id, plate: `${k.plateNo} ${k.plateProvince}`, model: k.modelName });
    booked.set(k.fleetLineId, left - 1);
  }
  const [row] = await tx`insert into booking.booking_handovers (shop_id, ${tx(of)}, docs_checked, deposit_method, deposit_amount)
    values (${b.shopId}, ${b.id}, ${h.docs}, ${h.depositMethod}, ${h.depositAmount}) returning id`;
  for (const x of h.bikes) {
    const k = known.find((y) => y.id === x.bikeId);
    await tx`insert into booking.handover_bikes (shop_id, handover_id, slot, bike_id, plate, out_odometer_km, out_fuel, out_marks)
      values (${b.shopId}, ${row.id}, ${x.slot}, ${x.bikeId ?? null}, ${k ? `${k.plateNo} ${k.plateProvince}` : null}, ${x.odometerKm}, ${x.fuel}, ${x.marks})`;
  }
  return handoverOf(tx, b.id, of);
}

/** record the return of booking b in the caller's transaction (its hand-over must be on record) */
export async function recordReturn(tx, b, r) {
  const [h] = await tx`select id, deposit_amount from booking.booking_handovers where booking_id = ${b.id} and archived_at is null for update`;
  if (!h) fail(409, 'no_handover');
  const rows = await tx`select id, slot, out_odometer_km from booking.handover_bikes where handover_id = ${h.id} and archived_at is null`;
  if (!slotsOk(r.bikes, rows.length)) fail(422, 'bike_count', { bikes: rows.length });
  if (r.depositReturned > Number(h.depositAmount)) fail(422, 'deposit_back_too_much', { deposit: Number(h.depositAmount) });
  /* what the shop keeps of the deposit is what it charges, fuel + late + damage on record: never more, and never all
     of it with no charge at all (FIX-07) */
  const kept = Number(h.depositAmount) - r.depositReturned, charges = r.fuelCharge + r.lateCharge + r.damageCharge;
  if (kept > charges) fail(422, 'deposit_kept_without_charge', { kept, charges });
  for (const x of r.bikes) {
    const row = rows.find((y) => y.slot === x.slot);
    if (x.odometerKm < row.outOdometerKm) fail(422, 'odometer_back', { slot: x.slot, out: row.outOdometerKm });
    await tx`update booking.handover_bikes set in_odometer_km = ${x.odometerKm}, in_fuel = ${x.fuel}, in_damage = ${x.damage} where id = ${row.id}`;
  }
  await tx`update booking.booking_handovers set in_at = now(), in_by = app.user_id(), fuel_charge = ${r.fuelCharge}, late_charge = ${r.lateCharge},
           damage_charge = ${r.damageCharge}, deposit_returned = ${r.depositReturned}, return_note = ${r.note} where id = ${h.id}`;
  return handoverOf(tx, b.id);
}

/** a booking's hand-over as the pages and emails show it, or null */
export async function handoverOf(tx, id, of = 'booking_id') {
  const [h] = await tx`
    select h.id, h.docs_checked, h.deposit_method, h.deposit_amount, h.out_at, h.in_at, h.fuel_charge, h.late_charge, h.damage_charge,
           h.deposit_returned, h.return_note, h.closed_at, ou.display_name as out_by_name, iu.display_name as in_by_name
    from booking.booking_handovers h left join core.users ou on ou.id = h.out_by left join core.users iu on iu.id = h.in_by
    where h.${tx(of)} = ${id} and h.archived_at is null`;
  if (!h) return null;
  const bikes = await tx`
    select hb.slot, hb.bike_id, hb.plate, m.name as model_name, hb.out_odometer_km, hb.out_fuel, hb.out_marks, hb.in_odometer_km, hb.in_fuel, hb.in_damage
    from booking.handover_bikes hb left join shop.bikes k on k.id = hb.bike_id left join shop.fleet_lines f on f.id = k.fleet_line_id
      left join catalog.bike_models m on m.id = f.bike_model_id
    where hb.handover_id = ${h.id} and hb.archived_at is null order by hb.slot`;
  const num = (v) => (v == null ? null : Number(v));
  return { docsChecked: h.docsChecked, depositMethod: h.depositMethod, depositAmount: num(h.depositAmount), outAt: h.outAt, outBy: h.outByName ?? null,
    inAt: h.inAt, inBy: h.inByName ?? null, closedAt: h.closedAt,   // closedAt: the team recorded the return, no figures (0087)
    fuelCharge: num(h.fuelCharge), lateCharge: num(h.lateCharge), damageCharge: num(h.damageCharge),
    depositReturned: num(h.depositReturned), returnNote: h.returnNote,
    bikes: bikes.map((x) => ({ slot: x.slot, bikeId: x.bikeId, plate: x.plate, model: x.modelName ?? null, outKm: x.outOdometerKm, outFuel: x.outFuel,
      outMarks: x.outMarks, inKm: x.inOdometerKm, inFuel: x.inFuel, inDamage: x.inDamage })) };
}

/** what the booking's history and the audit log keep of a hand-over step: the numbers, not the photos */
export const handoverLog = (h, to) => (to === 'picked_up'
  ? { docs: h.docsChecked, deposit: [h.depositMethod, h.depositAmount], bikes: h.bikes.map((x) => [x.plate, x.outKm, x.outFuel]) }
  : { charges: [h.fuelCharge, h.lateCharge, h.damageCharge], depositReturned: h.depositReturned, bikes: h.bikes.map((x) => [x.plate, x.inKm, x.inFuel, x.inDamage]) });
