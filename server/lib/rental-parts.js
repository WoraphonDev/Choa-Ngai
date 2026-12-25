/* Days past the free ones (KickRent spec 3.1; 0100, 0101): a booking of its own, made on to the rental the traveller is riding.
   A rental is its first booking and these parts after it, one after another. What everyone sees is the first booking:
     its returnAt is the latest return of the whole rental (the database moves it when a part is paid for or cancelled)
     its parts are what was added, each with its own number, days, amounts, booking fee and tax invoice
   booking.rental_of is the one place that says what belongs together, and the database refuses what cannot be done to a part
   (cancelled by the traveller, moved, not picked up, reviewed, a trip of its own), whichever code asks.
     the price    the shop's price now for the bikes, the first booking's for its add-ons by the day
     the fee      half the rate, as for renting again and never on top of it; the reason kept is 'extension'
     the bikes    held from the press, booking.hold_minutes to pay. Not before, and the page says so
     the shop     is not asked (the free days are what it says yes to): it hears once this is paid
     the return   recorded once, on the first booking, closes them all (booking.rental_over) */
import { feeOf, feeTerms, feeOut, saveFee } from './booking-fee.js';
import { settingNow } from './cancel.js';
import { fail } from './errors.js';
import { holdTerms } from './holds.js';
import { loadOffers } from './offers.js';
import { hashPin } from './pin.js';
import { addDays, newPin, newRef } from './pricing.js';

export const isPart = (b) => !!b.rentalId;
/** for a route that has nothing to do with a part */
export const notAPart = (b) => { if (isPart(b)) fail(409, 'part_fixed'); };
/** where a number leads: the booking to act on is the rental's first one */
export const FIRST = (tx, cond) => tx`(select coalesce(x.rental_id, x.id) from booking.bookings x where ${cond})`;

/** what `days` days from `start` (the first calendar day not held yet) cost as a part of rental b (bookingDetail of its first
    booking). The shop's least number of days is for a new rental, so it is not asked here. Not sold any more: null */
export async function pricePart(tx, b, { start, days }) {
  const list = Array.from({ length: days }, (_, i) => addDays(start, i));
  const own = await tx`select i.fleet_line_id, i.bike_model_id, i.rate_plan_id, i.rate_plan_code, i.quantity, m.name from booking.booking_items i join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = ${b.id} order by i.id`;
  const lines = (await loadOffers(tx, [b.shopId], list, { keep: own.map((i) => i.ratePlanCode) })).get(b.shopId);
  const items = own.map((i) => ({ ...i, q: lines.find((l) => l.id === i.fleetLineId)?.plans.find((p) => p.id === i.ratePlanId)?.quote }));
  if (items.some((i) => !i.q)) return null;
  const addons = (await tx`select a.addon_id, a.name_snapshot as name, coalesce(ad.name_en, a.name_snapshot) as name_en, a.unit_price, a.quantity from booking.booking_addons a left join shop.addons ad on ad.id = a.addon_id
    where a.booking_id = ${b.id} and a.charge_per = 'day' and a.line_amount > 0 order by a.id`).map((a) => ({ ...a, amount: a.unitPrice * a.quantity * days }));
  const rent = items.reduce((n, i) => n + i.q.total * i.quantity, 0), addonsAmount = addons.reduce((n, a) => n + a.amount, 0), total = rent + addonsAmount;
  const terms = await feeTerms(tx), fee = feeOf(total, terms, true);
  return { days, items, addons, rent, addonsAmount, total, terms, fee,
    lines: [...items.map((i) => ({ kind: 'bike', name: i.name, nameEn: i.name, qty: i.quantity, perDay: i.q.perDay, amount: i.q.total * i.quantity })), ...addons.map((a) => ({ kind: 'addon', name: a.name, nameEn: a.nameEn, qty: a.quantity, perDay: a.unitPrice, amount: a.amount }))] };
}
/** as the traveller sees it, before it is booked: satang, no rate */
export const partOut = (p, { from, returnAt }) => ({ days: p.days, from, returnAt, lines: p.lines, rentAmount: p.rent, addonsAmount: p.addonsAmount, totalAmount: p.total, ...feeOut(p.total, { ...p.fee, full: p.fee.fee }, p.terms.vatRegistered) });

/** when a rental that let too many of these run out unpaid may try again, or null: counted for this rental alone, so other
    bookings' holds never stop someone who has the bike with them, and theirs never stop a new booking */
export async function partsBlocked(tx, rootId) {
  const max = await settingNow(tx, 'booking.max_expired_holds', 5), ran = await tx`select e as at from booking.part_expired(${rootId}) e`;
  return ran.length >= max ? { max, until: new Date(ran[max - 1].at.getTime() + 24 * 36e5) } : null;
}

/** make the part and hold its bikes, in the caller's transaction with the first booking's row locked → its id. The database
    fills in what it follows, when it starts and which days it holds, and checks all of it (booking.new_part) */
export async function createPart(tx, uid, b, p, returnAt) {
  let made;
  for (let attempt = 0; !made && attempt < 5; attempt++) {
    [made] = await tx`
      insert into booking.bookings (rental_id, shop_id, customer_id, ref_no, pin_hash, pick_at, return_at, rental_days, bike_count, rent_amount, addons_amount, discount_amount, total_amount,
        pay_now_amount, pay_at_shop_amount, deposit_amount, payment_mode, delivery_address, commission_rate, commission_amount, package_discount, shop_rules, status, unconfirmed)
      select b.id, b.shop_id, ${uid}, ${newRef()}, ${hashPin(newPin())}, b.return_at, ${returnAt}::timestamptz, ${p.days}, b.bike_count, ${p.rent}, ${p.addonsAmount}, ${p.items.reduce((n, i) => n + i.q.save * i.quantity, 0)}, ${p.total},
        0, ${p.total}, 0, 'at_shop', b.delivery_address, r.rate, round(${p.total}::bigint * r.rate), 0, b.shop_rules, 'awaiting_payment', true
      from booking.bookings b, lateral (select shop.commission_now(b.shop_id) as rate) r where b.id = ${b.id}
      on conflict (ref_no) do nothing returning id, ref_no`;   // its PIN is never told: the bikes were handed over once
  }
  if (!made) fail(503, 'try_again');
  await saveFee(tx, made.id, p.total, p.terms, 'extension', (await holdTerms(tx)).minutes);
  for (const i of p.items) {
    await tx`insert into booking.booking_items (shop_id, booking_id, fleet_line_id, bike_model_id, rate_plan_id, rate_plan_code, quantity, price_per_day, was_amount, line_amount, deal_code, insurance_per_day)
      values (${b.shopId}, ${made.id}, ${i.fleetLineId}, ${i.bikeModelId}, ${i.ratePlanId}, ${i.ratePlanCode}, ${i.quantity}, ${i.q.perDay}, ${i.q.was ? i.q.was * i.quantity : null}, ${i.q.total * i.quantity},
        ${i.q.deal ? (i.q.deal.minDays >= 28 ? 'monthly' : 'weekly') : null}, ${i.q.insurancePerDay})`;
  }
  for (const a of p.addons) await tx`insert into booking.booking_addons (shop_id, booking_id, addon_id, name_snapshot, unit_price, charge_per, quantity, line_amount) values (${b.shopId}, ${made.id}, ${a.addonId}, ${a.name}, ${a.unitPrice}, 'day', ${a.quantity}, ${a.amount})`;
  await tx`insert into booking.booking_guests (shop_id, booking_id, first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name)
    select shop_id, ${made.id}, first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name from booking.booking_guests where booking_id = ${b.id}`;
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after) values (${b.shopId}, ${made.id}, 'created', 'guest', ${tx.json({ refNo: made.refNo, total: p.total, continues: b.refNo })})`;
  await tx`select booking.take_inventory(${made.id})`;   // every day for every bike, or sold_out and none of this happened
  return made.id;
}
