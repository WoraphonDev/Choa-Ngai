/* What a shop can rent for some days, at what price: its fleet lines × its rate plans, from the calendar
   (shop.inventory_days). Shared by the search, the shop page and booking, so all three always agree. */
import { quote } from './pricing.js';
import { settingsOf } from './settings.js';

const num = (x) => (x == null ? null : Number(x));

/** Paying online when booking. Off until a payment provider is connected (docs/FINANCE-PLAN.md): plans paid at booking
    are then not offered at all, so nobody books a "paid" booking that was never paid. PAYMENTS=on turns them back on. */
export const PAYMENTS = process.env.PAYMENTS === 'on';

/**
 * Lines of these shops with how many bikes are free on every one of the days, and the price for each plan.
 * → Map shopId → [{ id, model, modelName, type, engineCc, gear, needsBigBikeLicence, photo, units, left, available, plans: [{ ...plan, quote }] }]
 */
export async function loadOffers(tx, shopIds, days, { models = null } = {}) {
  if (!shopIds.length) return new Map();
  const [lines, plans, discounts, settings] = await Promise.all([
    tx`
      select f.id, f.shop_id, f.base_price_per_day, f.units, m.code as model, m.name as model_name, m.engine_cc, m.gear,
             m.needs_big_bike_licence, t.code as type,
             (select md.storage_key from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
               where bp.bike_model_id = m.id and bp.archived_at is null order by bp.sort_order limit 1) as photo,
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
    tx`select id, shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days, discount_pct, includes_insurance
       from shop.rate_plans where shop_id = any(${shopIds}::uuid[]) and is_active and archived_at is null order by discount_pct, code`,
    tx`select shop_id, min_days, discount_pct, label_th from shop.long_stay_discounts
       where shop_id = any(${shopIds}::uuid[]) and archived_at is null`,
    settingsOf(tx),
  ]);
  const out = new Map(shopIds.map((id) => [id, []]));
  for (const l of lines) {
    const shopPlans = plans.filter((p) => p.shopId === l.shopId);
    const shopDeals = discounts.filter((d) => d.shopId === l.shopId);
    const dayPrices = l.nDays === days.length ? (l.dayPrices || []).map(num) : days.map(() => null);
    const available = l.nDays === days.length && !l.closed && l.left > 0 && (l.minDays ?? 1) <= days.length;
    out.get(l.shopId).push({
      id: l.id, model: l.model, modelName: l.modelName, type: l.type, engineCc: l.engineCc, gear: l.gear,
      needsBigBikeLicence: l.needsBigBikeLicence, photo: l.photo, units: l.units, basePricePerDay: l.basePricePerDay,
      left: available ? l.left : 0, available, minRentalDays: l.minDays ?? null,
      plans: shopPlans.filter((p) => PAYMENTS || p.paymentTiming !== 'at_booking').map((p) => ({
        id: p.id, code: p.code, nameTh: p.nameTh, nameEn: p.nameEn, paymentTiming: p.paymentTiming,
        freeCancelHours: p.freeCancelHours, lateCancelFeeDays: p.lateCancelFeeDays, discountPct: p.discountPct, includesInsurance: p.includesInsurance,
        quote: quote({ basePricePerDay: l.basePricePerDay, engineCc: l.engineCc }, p, dayPrices, shopDeals, settings),
      })),
    });
  }
  return out;
}

/** The cheapest plan of a line. */
export const bestPlan = (line) => line.plans.reduce((a, p) => (!a || p.quote.total < a.quote.total ? p : a), null);
