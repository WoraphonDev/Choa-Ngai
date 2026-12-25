/* What a shop can rent for some days, at what price: its fleet lines × its rate plans, from the calendar
   (shop.inventory_days). Shared by the search, the shop page and booking, so all three always agree. */
import { quote } from './pricing.js';
import { settingsOf } from './settings.js';
import { plansOpen } from './switches.js';
import { bookingStripe, shopDestination } from './booking-online.js';

const num = (x) => (x == null ? null : Number(x));

/** Paying online when booking. Off until a payment provider is connected (docs/FINANCE-PLAN.md). Plans paid at booking
    are offered only where a booking can really be paid online (BOOKING_ONLINE=on and the shop has a Stripe account,
    lib/booking-online.js), so nobody is shown a plan that cannot be booked, and nobody books a "paid" booking that was
    never paid. PAYMENTS is what /api/config tells the pages; it no longer turns those plans on by itself. */
export const PAYMENTS = process.env.PAYMENTS === 'on';

/**
 * Lines of these shops with how many bikes are free on every one of the days, and the price for each plan.
 * Only the plans on sale (lib/switches.js plansOpen), and `keep`: those a booking already has, which may still move to other
 * days on them. A line with no plan to sell is not available, whatever bikes are free.
 * → Map shopId → [{ id, model, modelName, type, engineCc, gear, needsBigBikeLicence, photo, units, left, available, plans: [{ ...plan, quote }] }]
 */
export async function loadOffers(tx, shopIds, days, { models = null, keep = [] } = {}) {
  if (!shopIds.length) return new Map();
  const [lines, plans, discounts, settings] = await Promise.all([
    tx`
      select f.id, f.shop_id, f.base_price_per_day, f.units, m.code as model, m.name as model_name, m.engine_cc, m.gear,
             m.needs_big_bike_licence, t.code as type,
             (select md.storage_key from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
               where bp.bike_model_id = m.id and bp.archived_at is null and md.archived_at is null order by bp.sort_order, bp.created_at limit 1) as photo,
             count(i.day)::int as n_days,
             coalesce(min(i.units_total - i.units_sold - i.units_blocked), 0)::int as left,
             coalesce(bool_or(i.stop_sell), false) as closed,
             max(i.min_rental_days) filter (where i.day = ${days[0]}::date) as min_days,
             array_agg(i.price_per_day order by i.day) filter (where i.day is not null) as day_prices
      from shop.fleet_lines f
      join catalog.bike_models m on m.id = f.bike_model_id
      join catalog.bike_types t on t.id = m.bike_type_id
      left join shop.inventory_days i on i.fleet_line_id = f.id and i.day = any(${days}::date[]) and i.archived_at is null
      where f.shop_id = any(${shopIds}::uuid[]) and f.is_on_sale and f.archived_at is null
        ${models ? tx`and m.code = any(${models}::text[])` : tx``}
      group by f.id, m.id, t.code
      order by f.base_price_per_day, m.name`,
    tx`select p.id, p.shop_id, s.slug as shop_slug, p.code, p.name_th, p.name_en, p.payment_timing, p.free_cancel_hours, p.late_cancel_fee_days,
              p.discount_pct, p.includes_insurance
       from shop.rate_plans p join shop.shops s on s.id = p.shop_id
       where p.shop_id = any(${shopIds}::uuid[]) and p.is_active and p.archived_at is null order by p.discount_pct, p.code`,
    tx`select shop_id, min_days, discount_pct, label_th from shop.long_stay_discounts
       where shop_id = any(${shopIds}::uuid[]) and archived_at is null`,
    settingsOf(tx),
  ]);
  const out = new Map(shopIds.map((id) => [id, []]));
  const online = !!bookingStripe();
  const codes = new Set([...plansOpen(), ...keep]);
  const payable = (p) => codes.has(p.code) && (p.paymentTiming !== 'at_booking' || (online && !!shopDestination(p.shopSlug)));
  for (const l of lines) {
    const shopPlans = plans.filter((p) => p.shopId === l.shopId && payable(p));
    const shopDeals = discounts.filter((d) => d.shopId === l.shopId);
    const dayPrices = l.nDays === days.length ? (l.dayPrices || []).map(num) : days.map(() => null);
    const available = shopPlans.length > 0 && l.nDays === days.length && !l.closed && l.left > 0 && (l.minDays ?? 1) <= days.length;
    out.get(l.shopId).push({
      id: l.id, model: l.model, modelName: l.modelName, type: l.type, engineCc: l.engineCc, gear: l.gear,
      needsBigBikeLicence: l.needsBigBikeLicence, photo: l.photo, units: l.units, basePricePerDay: l.basePricePerDay,
      left: available ? l.left : 0, available, minRentalDays: l.minDays ?? null,
      plans: shopPlans.map((p) => ({
        id: p.id, code: p.code, nameTh: p.nameTh, nameEn: p.nameEn, paymentTiming: p.paymentTiming,
        freeCancelHours: p.freeCancelHours, lateCancelFeeDays: p.freeCancelHours === null ? p.lateCancelFeeDays : 0,   /* no shop takes a fee for a late cancellation (0093) */
         discountPct: p.discountPct, includesInsurance: p.includesInsurance,
        quote: quote({ basePricePerDay: l.basePricePerDay, engineCc: l.engineCc }, p, dayPrices, shopDeals, settings),
      })),
    });
  }
  return out;
}

/** The cheapest plan of a line. */
export const bestPlan = (line) => line.plans.reduce((a, p) => (!a || p.quote.total < a.quote.total ? p : a), null);

/** the booking fee on every plan of loadOffers' lines, for one bike on it (0085): plan.bookingFee and plan.payTotal, for the
    person feeQuoter was made for. Fees of several bikes do not add up: the minimum is per booking (POST /bookings/quote) */
export function addFees(offers, feeAt) {
  for (const [shopId, lines] of offers) for (const l of lines) l.plans = l.plans.map((p) => ({ ...p, ...feeAt(shopId, p.quote.total) }));
  return offers;
}

/** one bike of a line for one day at its base price, on its cheapest plan, fee included: what a page without dates can say.
    null: the shop sells no plan of it */
export function oneDayOf(shopId, l, feeAt, settings) {
  const totals = l.plans.map((p) => quote({ basePricePerDay: l.basePricePerDay, engineCc: l.engineCc }, p, [null], [], settings).total);
  if (!totals.length) return null;
  const totalAmount = Math.min(...totals);
  return { totalAmount, ...feeAt(shopId, totalAmount) };
}
