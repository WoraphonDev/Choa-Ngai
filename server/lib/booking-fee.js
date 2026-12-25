/* The booking fee (KickRent spec 2 and 3.1; booking.booking_fees, 0085): what the traveller pays the platform on top of
   the rent paid at the shop, before the booking is confirmed (lib/holds.js: how long there is to pay it, and who takes it).
     fee = the greater of (base × rate) and the minimum, rounded once to whole baht, half a baht up
   base: the booking's total_amount (rent + add-ons − the package's discount; no trips, no deposit) when it was made, for the
   whole booking whatever the number of bikes. Add-ons added later are not in it. A traveller who rented from the shop before (and it took the bikes back) gets
   repeat_discount off the rate. A booking keeps the terms it was made with. One with no row is from before the fee
   existed and never gets one.
   Changing the dates (3.3, 0094, 0095): the fee is worked out again from the new base, on the kept terms, and compared with what was
   really paid (paid_amount), never with the last amount worked out (fee_amount): booking.fee_change says what is due. Less than
   change_threshold is not collected; from it on the change waits for the payment (lib/date-change.js).
   Shops never see it (RLS), and nobody outside the team sees a rate: answers carry baht only (feeOut).
   Money is in satang. The table's CHECKs hold the same formula, so an amount that disagrees cannot be saved. */

import { feePaymentOf } from './holds.js';

export const FEE_SETTING = /^booking_fee\./;
const DEFAULTS = { rate: 0.12, min: 3000, repeatDiscount: 0.5, vatRegistered: false, threshold: 3000 };   // as 0085 and 0094, should a row be missing

const SCALE = 10000;   // a rate to four decimals: 0.1234 = 12.34%
const parts = (x) => Math.round(Number(x) * SCALE);
const roundDiv = (a, b) => (2n * a + b) / (2n * b);   // half up, for a ≥ 0

/** terms { rate, min, repeatDiscount, vatRegistered }, repeat: the traveller rented here before →
    { fee, full (without the discount), appliedRate, vat, net }. Whole numbers throughout: 525 × 6% is 31.50 exactly, never 31.49999 */
export function feeOf(base, terms, repeat = false) {
  const amount = (off) => {
    const exact = BigInt(base) * BigInt(parts(terms.rate)) * BigInt(SCALE - off), least = BigInt(terms.min) * BigInt(SCALE * SCALE);
    return Number(roundDiv(exact > least ? exact : least, BigInt(SCALE * SCALE) * 100n)) * 100;
  };
  const off = repeat ? parts(terms.repeatDiscount) : 0, fee = amount(off);
  const vat = terms.vatRegistered ? Number(roundDiv(BigInt(fee) * 7n, 107n)) : 0;
  return { fee, full: amount(0), appliedRate: (parts(terms.rate) * (SCALE - off)) / (SCALE * SCALE), vat, net: fee - vat };
}

/** the terms now, straight from the table: the settings' cache is a minute old, and a booking keeps these for good */
export async function feeTerms(tx) {
  const rows = await tx`select key, value from sys.settings where key like 'booking\_fee.%' and archived_at is null`;
  const v = Object.fromEntries(rows.map((r) => [r.key.slice('booking_fee.'.length), r.value]));
  return { rate: parts(v.rate ?? DEFAULTS.rate) / SCALE, min: v.min_amount ?? DEFAULTS.min,
    repeatDiscount: parts(v.repeat_discount ?? DEFAULTS.repeatDiscount) / SCALE, vatRegistered: v.vat_registered ?? DEFAULTS.vatRegistered, threshold: v.change_threshold ?? DEFAULTS.threshold };
}

/** the shops this account rented from through the site and brought the bikes back to → Set of shop ids */
export async function repeatShops(tx, userId) {
  if (!userId) return new Set();
  return new Set((await tx`select distinct shop_id from booking.bookings where customer_id = ${userId} and status = 'returned'`).map((x) => x.shopId));
}

/** (shopId, base) → what an answer says of the fee there for this person (null: not signed in) */
export async function feeQuoter(tx, userId) {
  const [terms, repeat] = await Promise.all([feeTerms(tx), repeatShops(tx, userId)]);
  return (shopId, base) => feeOut(base, feeOf(base, terms, repeat.has(shopId)), terms.vatRegistered);
}

/** a fee as the traveller may see it: baht amounts, no rate, and nothing about VAT while the platform is not registered.
    saved: what renting here again took off · payTotal: the rent (at the shop) and the fee together */
export const feeOut = (total, { fee, full, vat, net }, vatRegistered) => ({
  bookingFee: { amount: fee, saved: full - fee, ...(vatRegistered ? { vatAmount: vat, netAmount: net } : {}) }, payTotal: Number(total) + fee });

const termsOf = (row) => ({ rate: row.rate, min: row.minAmount, repeatDiscount: row.repeatDiscount, vatRegistered: row.vatRegistered });
/** an amount paid, split as a fee is */
export const paidOf = (fee, vatRegistered) => { const vat = vatRegistered ? Number(roundDiv(BigInt(fee) * 7n, 107n)) : 0; return { fee, vat, net: fee - vat }; };
/** the fee with a new base against what was paid → { fee, paid, due, lower }, or null for a booking without one (booking.fee_change, 0094) */
export const feeChange = async (tx, bookingId, base) => (await tx`select fee, paid, due, lower from booking.fee_change(${bookingId}, ${base})`)[0] ?? null;
const COLUMNS = (tx) => tx`base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
  expires_at, paid_at, paid_amount, paid_via, greatest(0, extract(epoch from expires_at - clock_timestamp()))::float8 as left_seconds`;

/** a booking's fee row, or null (made before the fee, or asked for by a shop: RLS) */
export const feeRow = async (tx, bookingId) => (await tx`select ${COLUMNS(tx)} from booking.booking_fees where booking_id = ${bookingId}`)[0] ?? null;

/** the same for the traveller's answers: {} for a booking with none */
export async function feeOfBooking(tx, b) {
  const row = await feeRow(tx, b.id);
  if (!row) return {};
  const { full } = feeOf(row.baseAmount, termsOf(row));
  /* once paid, the fee is what was paid: a change of dates may have worked out a little more that is not collected (C-0604) */
  const shown = row.paidAt ? paidOf(row.paidAmount, row.vatRegistered) : { fee: row.feeAmount, vat: row.vatAmount, net: row.netAmount };
  const feePayment = feePaymentOf(b, row);   // paid, or how long there is to pay it (0088)
  /* cancelled after it was paid: what is owed back (0093), 0 for a late cancellation. Owed: nothing has been sent */
  const ended = ['cancelled', 'no_show'].includes(b.status) && row.paidAt && !b.movedToBookingId;
  const [back] = ended ? await tx`select amount from booking.fee_refunds where booking_id = ${b.id}` : [];
  return { ...feeOut(b.totalAmount, { ...shown, full: shown.fee + full - row.feeAmount }, row.vatRegistered), ...(feePayment && { feePayment }),
    ...(ended && { feeRefund: { amount: back?.amount ?? 0 } }) };
}

/** keep the fee of a booking just made (the traveller's own session), and until when it can be paid: `minutes` from now,
    set here once and for good (lib/holds.js) */
export async function saveFee(tx, bookingId, base, terms, repeat, minutes) {
  const f = feeOf(base, terms, repeat);
  await tx`insert into booking.booking_fees (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, change_threshold, expires_at)
           values (${bookingId}, ${base}, ${terms.rate}, ${terms.min}, ${terms.repeatDiscount}, ${repeat ? 'repeat' : null}, ${terms.rate}::numeric * (1 - ${repeat ? terms.repeatDiscount : 0}::numeric),
                   ${f.fee}, ${terms.vatRegistered}, ${f.vat}, ${f.net}, ${terms.threshold}, now() + make_interval(mins => ${minutes}))`;
}

/** the booking moved to another shop because the first had no bike: the fee goes along as it was, terms, payment and all; none
    stays none (0088: only the database writes that a fee is paid) */
export const copyFee = (tx, fromId, toId) => tx`select booking.move_fee(${fromId}, ${toId})`;

/** what the fee would be on a new total, on the terms the booking was made with (never today's, and whether they rented
    here before is not asked again) → { fee, full, vat, net, vatRegistered }, or null for a booking with none */
export async function refee(tx, bookingId, base) {
  const row = await feeRow(tx, bookingId);
  return row && { ...feeOf(base, termsOf(row), row.discountReason === 'repeat'), vatRegistered: row.vatRegistered };
}
export const updateFee = (tx, bookingId, base, f) => tx`
  update booking.booking_fees set base_amount = ${base}, fee_amount = ${f.fee}, vat_amount = ${f.vat}, net_amount = ${f.net} where booking_id = ${bookingId}`;
