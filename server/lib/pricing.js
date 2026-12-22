/* Pricing and rental rules, as pure functions (no database). Money is in satang, days are 'YYYY-MM-DD'.
   The same rules as the demo (src/data/catalog.js quote / rentalDays, src/store.js price / cancelFee), with what the
   database adds: a price per day from the shop's calendar, and each shop's own rate plans and long-stay discounts. */

import { randomInt } from 'node:crypto';
import { SETTINGS, insuranceKey } from '../../src/config.js';
import { settingNow } from './settings.js';

const DAY = 864e5;
const parseDay = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s, n) => isoDay(parseDay(s) + n * DAY);
export const diffDays = (a, b) => Math.round((parseDay(b) - parseDay(a)) / DAY);
const minutes = (t) => { const [h, m] = String(t || '10:00').split(':').map(Number); return h * 60 + m; };

/** Rental days are 24-hour blocks from the pickup time; returning later in the day than the pickup by more than
    booking.late_day_minutes (sys.settings 0066, 60 by default) adds one. The same rule as src/data/catalog.js, which
    reads the same setting: a route that prices a new period reads the settings first (settingsOf), so this is fresh. */
export const rentalDays = (from, to, pick = '10:00', drop = '10:00') =>
  Math.max(1, diffDays(from, to) + (minutes(drop) - minutes(pick) > settingNow('booking.late_day_minutes') ? 1 : 0));
/** The calendar days a rental keeps a bike off the shelf. */
export const daysOf = (from, to, pick, drop) => Array.from({ length: rentalDays(from, to, pick, drop) }, (_, i) => addDays(from, i));

/** Insurance per bike per day on a plan that includes it, by engine size: the back office sets the three prices
    (sys.settings insurance.*, server/lib/settings.js); without them, the defaults in src/config.js. */
export const insurancePerDay = (cc, settings = SETTINGS) => settings[insuranceKey(cc)];

/** One add-on on a booking of n days: per day or once, free from free_from_days days on (0056, e.g. delivery free from 7 days) */
export const addonAmount = (a, n) => (a.freeFromDays && n >= a.freeFromDays ? 0 : a.chargePer === 'day' ? a.price * n : a.price);

/** The best long-stay discount for a number of days: discounts [{ minDays, discountPct, labelTh }] → one of them or null. */
export const longStay = (days, discounts = []) =>
  discounts.filter((d) => days >= d.minDays).sort((a, b) => b.minDays - a.minDays)[0] || null;

/** a price per day rounds to whole steps of pricing.round_to (sys.settings 0066, ฿5 by default) */
const roundTo = (satang, step) => Math.round(satang / step) * step;

/**
 * The price of one bike of a fleet line on a rate plan.
 * line: { basePricePerDay, engineCc } · plan: { code, discountPct, includesInsurance }
 * dayPrices: the calendar's price for each rental day (null = the base price) · discounts: the shop's long-stay discounts
 * settings: the platform's settings (server/lib/settings.js) for the insurance price
 * → { perDay, total, was (price before any discount, or 0), save, deal (the long-stay discount used, or null), insurancePerDay }
 */
export function quote(line, plan, dayPrices, discounts = [], settings = SETTINGS) {
  const days = dayPrices.length;
  const deal = longStay(days, discounts);
  const off = (1 - (Number(deal?.discountPct) || 0) / 100) * (1 - (Number(plan.discountPct) || 0) / 100);
  const ins = plan.includesInsurance ? insurancePerDay(line.engineCc, settings) : 0;
  const step = settings['pricing.round_to'] || 500;
  let total = 0, exact = 0, full = 0;
  for (const p of dayPrices) {
    const base = p ?? line.basePricePerDay;
    total += roundTo(base * off + ins, step);
    exact += base * off + ins;
    full += base + ins;
  }
  /* a discount is rounded once, on the whole rental: rounding each day (฿198 → ฿200 for 7 days) gave 9.1% for a deal
     that says 10% (QA-03). Without one, each day's price is already whole steps and nothing changes */
  if (off < 1) total = roundTo(exact, step);
  return { perDay: Math.round(total / days), total, was: full > total ? full : 0, save: Math.max(0, full - total), deal, insurancePerDay: ins };
}

/**
 * What cancelling now costs. items: [{ lineAmount, pricePerDay, quantity, freeCancelHours (null = non-refundable), lateCancelFeeDays (null = the whole rental) }]
 * Non-refundable items cost their full amount; the others are free until their notice before pickup, then some days each.
 */
export function cancelFee(items, pickAt, now = new Date()) {
  return items.reduce((fee, it) => {
    if (it.freeCancelHours == null) return fee + it.lineAmount;
    const late = now.getTime() > new Date(pickAt).getTime() - it.freeCancelHours * 36e5;
    if (!late) return fee;
    return fee + (it.lateCancelFeeDays === null ? it.lineAmount : Math.min(it.lineAmount, it.pricePerDay * it.quantity * (it.lateCancelFeeDays ?? 1)));   // null: the whole rental
  }, 0);
}

/**
 * What cancelling a booking costs now: the fee of its items after the package discount, never more than the booking's
 * total. The package discount (booking.package_discount) comes off one bike of the package's model when it is booked,
 * but the items keep their price before it, so the fee was worked out on money the traveller never owed: a booking
 * that cost ฿0 after its discount was charged ฿480 to cancel (FIX-08).
 * b: { packageDiscount, packageModel, totalAmount, pickAt } · items as cancelFee takes them, with `model`
 */
export function bookingCancelFee(b, items, now = new Date()) {
  let off = Number(b.packageDiscount) || 0;
  let list = items;
  if (off > 0 && items.length) {
    /* the package's bike first, then the others, largest line first, until the discount is used up */
    const order = [...items].sort((x, y) => (y.model === b.packageModel) - (x.model === b.packageModel) || Number(y.lineAmount) - Number(x.lineAmount));
    const less = new Map();
    for (const it of order) { const cut = Math.min(off, Number(it.lineAmount)); less.set(it, cut); off -= cut; if (off <= 0) break; }
    list = items.map((it) => {
      const cut = less.get(it) || 0, line = Number(it.lineAmount);
      return cut ? { ...it, lineAmount: line - cut, pricePerDay: line ? Math.round(Number(it.pricePerDay) * (line - cut) / line) : 0 } : it;
    });
  }
  return Math.max(0, Math.min(cancelFee(list, b.pickAt, now), Number(b.totalAmount)));
}

/** "1234.567.890": the booking number travellers see. */
/* from the system's secure random source (crypto), not a plain pseudo-random one whose next values can be worked out from earlier ones (QA-02) */
export const newRef = () => { const n = String(randomInt(1e9, 1e10)); return `${n.slice(0, 4)}.${n.slice(4, 7)}.${n.slice(7)}`; };
export const newPin = () => String(randomInt(1000, 10000));

/** the least a bike may cost a day, in satang (฿10): a ฿0 price would sell bikes for nothing and top every search (QA M8).
    Shops type it (server/routes/partner.js, partner-rates.js) and a PMS sends it (server/pms/engine.js) */
export const MIN_DAY_PRICE = 1000;
