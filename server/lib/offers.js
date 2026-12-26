/* What a shop can rent for some days, at what price: its fleet lines × its rate plans, from the calendar
   (shop.inventory_days). Shared by the search, the shop page and booking, so all three always agree. */
import { perDayOf } from '../../src/data/booking-fee.js';
import { quote } from './pricing.js';
import { settingsOf } from './settings.js';
import { plansOpen } from './switches.js';
import { bookingStripe, shopDestination } from './booking-online.js';
import { feeQuoter } from './booking-fee.js';
import { todayTh } from './http.js';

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

/** the booking fee on every plan of loadOffers' lines, for one bike on it for `days` days (0085): plan.bookingFee,
    plan.payTotal, plan.payPerDay (payTotal over the days, in whole baht) and plan.payWas (what it would be in all without the
    shop's discount, with the fee on that price; 0 for none), for the person feeQuoter was made for, and each
    line's oneDay. Fees of several bikes do not add up: the minimum is per booking (POST /bookings/quote) */
export function addFees(offers, feeAt, days, settings) {
  for (const [shopId, lines] of offers) for (const l of lines) {
    l.oneDay = oneDayOf(shopId, l, feeAt, settings);
    l.plans = l.plans.map((p) => { const f = feeAt(shopId, p.quote.total); return { ...p, ...f, payPerDay: perDayOf(f.payTotal, days), payWas: p.quote.was ? feeAt(shopId, p.quote.was).payTotal : 0 }; });
  }
  return offers;
}

/** one bike of a line for one day at its base price, on its cheapest plan, fee included: what a page without dates can say.
    null: the shop sells no plan of it */
export const oneDayOf = (shopId, l, feeAt, settings) => atBase(shopId, l, 1, [], feeAt, settings);
function atBase(shopId, l, days, deals, feeAt, settings) {
  const totals = l.plans.map((p) => quote({ basePricePerDay: l.basePricePerDay, engineCc: l.engineCc }, p, Array(days).fill(null), deals, settings).total);
  if (!totals.length) return null;
  const totalAmount = Math.min(...totals);
  return { totalAmount, ...feeAt(shopId, totalAmount) };
}
/** the same for a week with the shop's long-stay deals [{ minDays, pct }], as a price per day (satang): the destination pages */
export function weekPerDay(shopId, l, deals, feeAt, settings) {
  const w = atBase(shopId, l, 7, deals.map((d) => ({ minDays: d.minDays, discountPct: d.pct })), feeAt, settings);
  return w && perDayOf(w.payTotal, 7);
}

/** every line on sale at these shops with what one bike of it costs for one day, fee included, for someone not signed in:
    the pages search engines read (server/seo.js). → [{ shopId, model, type, units, price (satang) }] */
export async function dayPrices(tx, shopIds) {
  const [offers, feeAt, settings] = await Promise.all([loadOffers(tx, shopIds, [todayTh()]), feeQuoter(tx, null), settingsOf(tx)]);
  return [...offers].flatMap(([shopId, lines]) => lines.map((l) => ({ shopId, model: l.model, type: l.type, units: l.units, price: oneDayOf(shopId, l, feeAt, settings)?.payTotal ?? null })));
}
