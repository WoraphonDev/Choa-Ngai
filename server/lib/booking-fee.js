/* The booking fee (KickRent spec 2 and 3.1; booking.booking_fees, 0085): what the traveller pays the platform on top of
   the rent paid at the shop, before the booking is confirmed (lib/holds.js: how long there is to pay it, and who takes it).
     fee = the greater of (base × rate, rounded once to the nearest round_to baht, halfway up) and the minimum
   base: the booking's total_amount (rent + add-ons − the package's discount; no trips, no deposit) when it was made, for the
   whole booking whatever the number of bikes. Add-ons added later are not in it. A traveller who rented from the shop before (and it took the bikes back) gets
   repeat_discount off the rate. A booking keeps the terms it was made with. One with no row is from before the fee
   existed and never gets one.
   Changing the dates (3.3, 0094, 0095): the fee is worked out again from the new base, on the kept terms, and compared with what was
   really paid (paid_amount), never with the last amount worked out (fee_amount): booking.fee_change says what is due. Less than
   change_threshold is not collected; from it on the change waits for the payment (lib/date-change.js). Less than was paid: the difference
   goes back to the card it was paid with (partRefund; booking.refund_part, 0143), and the fee is the new one. Not enough of it was paid by card,
   or three times already: for as many days or more the traveller may take the new dates and leave the difference (spare; booking.keep_fee, 0114). What was paid stays the fee.
   Shops never see it (RLS), and nobody outside the team sees a rate: answers carry baht only (feeOut).
   Money is in satang. The formula is in src/data/booking-fee.js (the sample data uses the same file). The table's CHECKs hold the same formula, so an amount that disagrees cannot be saved. */

import { feePaymentOf } from './holds.js';
import { feeOf, paidOf, parts } from '../../src/data/booking-fee.js';

export { feeOf, paidOf };

export const FEE_SETTING = /^booking_fee\./;
const DEFAULTS = { rate: 0.12, min: 3000, round: 10, repeatDiscount: 0.5, vatRegistered: false, threshold: 3000 };   // as 0085, 0094 and 0115, should a row be missing

const SCALE = 10000;   // rates to four decimals, as the formula reads them
/** the terms now, straight from the table: the settings' cache is a minute old, and a booking keeps these for good */
export async function feeTerms(tx) {
  const rows = await tx`select key, value from sys.settings where key like 'booking\_fee.%' and archived_at is null`;
  const v = Object.fromEntries(rows.map((r) => [r.key.slice('booking_fee.'.length), r.value]));
  return { rate: parts(v.rate ?? DEFAULTS.rate) / SCALE, min: v.min_amount ?? DEFAULTS.min, round: v.round_to ?? DEFAULTS.round,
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

const termsOf = (row) => ({ rate: row.rate, min: row.minAmount, round: row.roundBaht, repeatDiscount: row.repeatDiscount, vatRegistered: row.vatRegistered });
/** the fee with a new base against what was paid → { fee, paid, due, lower, spare }, or null for a booking without one (booking.fee_change,
    0094). spare: what is not given back of it if they take the dates as they are, 0 when there is
    no choice to make (0114). A booking moved to a cheaper shop has one only when the dates make it lower still */
export const feeChange = async (tx, bookingId, base) => (await tx`select fee, paid, due, lower, spare from booking.fee_change(${bookingId}, ${base})`)[0] ?? null;
/** how much of what was paid goes back to the card for a new base (satang). 0: not lower, or part of it cannot be given back (booking.part_refund, 0143) */
export const partRefund = async (tx, bookingId, base) => Number((await tx`select booking.part_refund(${bookingId}, ${base}) as n`)[0].n);
/** which way what is owed back goes: { hand, pretend } (satang), the rest through the provider. hand: paid too long ago, the team transfers it (0148) ·
    part: only this much of it goes back, for new dates */
export const waysOf = async (tx, bookingId, part = null) => { const [{ w }] = await tx`select pay.ways_for_me(${bookingId}, ${part}) as w`; return { hand: Number(w?.hand ?? 0), pretend: Number(w?.pretend ?? 0) }; };
const COLUMNS = (tx) => tx`base_amount, rate, min_amount, round_baht, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
  expires_at, paid_at, paid_amount, paid_via, greatest(0, extract(epoch from expires_at - clock_timestamp()))::float8 as left_seconds`;

/** a fee row as it is shown or added up: once paid, the fee is what was paid. A change of dates may have worked out a little more
    that is not collected (C-0604), and the row's own fee, VAT and net are of that (its CHECKs hold the formula) */
export const collected = (row) => {
  if (!row?.paidAt) return row;
  const { fee, vat, net } = paidOf(row.paidAmount, row.vatRegistered);
  return { ...row, feeAmount: fee, vatAmount: vat, netAmount: net };
};

/** a booking's fee row, or null (made before the fee, or asked for by a shop: RLS) */
export const feeRow = async (tx, bookingId) => (await tx`select ${COLUMNS(tx)} from booking.booking_fees where booking_id = ${bookingId}`)[0] ?? null;

/** the same for the traveller's answers: {} for a booking with none */
export async function feeOfBooking(tx, b) {
  const row = await feeRow(tx, b.id);
  if (!row) return {};
  const { full } = feeOf(row.baseAmount, termsOf(row));
  const { feeAmount: fee, vatAmount: vat, netAmount: net } = collected(row), shown = { fee, vat, net };
  const feePayment = feePaymentOf(b, row);   // paid, or how long there is to pay it (0088)
  /* cancelled after it was paid: what is owed back (0093), 0 for a late cancellation, and where it is (0122): sent, going, or held by the team. No state: it was only pretended */
  const ended = ['cancelled', 'no_show'].includes(b.status) && row.paidAt && !b.movedToBookingId;
  const [back] = ended ? await tx`select amount, pay.refund_state(${b.id}) as state from booking.fee_refunds where booking_id = ${b.id}` : [];
  const [{ given, payout }] = await tx`select pay.part_state(${b.id}) as given, pay.payout_of(${b.id}) as payout`;   // given back for new dates that cost less, each time by itself (0143)
  const [{ money, linked, kind }] = await tx`select (select jsonb_build_object('checking', bool_or((m ->> 'checking')::boolean), 'returning', sum((m ->> 'returning')::bigint), 'returned', sum((m ->> 'returned')::bigint), 'held', sum((m ->> 'held')::bigint), 'hand', sum((m ->> 'hand')::bigint), 'handed', sum((m ->> 'handed')::bigint))
      from (select pay.fee_money(x.id) as m from booking.bookings x where x.id = ${b.id} or x.rental_id = ${b.id}) s where m is not null having count(*) > 0) as money, exists (select 1 from pay.fee_links where booking_id = ${b.id} and change_id is null and status <> 'failed') as linked,
      (select jsonb_build_object('amount', sum((g ->> 'amount')::bigint), 'sent', sum((g ->> 'sent')::bigint), 'going', sum((g ->> 'going')::bigint), 'held', sum((g ->> 'held')::bigint), 'hand', coalesce(sum((g ->> 'hand')::bigint), 0), 'handed', coalesce(sum((g ->> 'handed')::bigint), 0))
      from (select pay.given_back(x.id) as g from booking.bookings x where x.id = ${b.id} or x.rental_id = ${b.id}) s where g is not null having count(*) > 0) as kind`;   // money that came in and is not used for this booking (0121), or for days added to it: the bell and the email tell of those by this number
  if (linked && feePayment) feePayment.linked = true;   // they were given a way to pay: "nothing was charged" is not ours to say any more
  return { ...feeOut(b.totalAmount, { ...shown, full: shown.fee + full - row.feeAmount }, row.vatRegistered), ...(feePayment && { feePayment }), ...(money && { feeMoney: money }), ...(given && { feePartRefunds: given }), ...(payout && { payout }), ...(kind && { feeGiven: kind }),   // feeGiven: given back though the rules did not ask for it, once it is agreed (0153) · payout: what the team transfers itself, and the account it goes to (0148)
   
    ...(ended && { feeRefund: { amount: back?.amount ?? 0, ...back?.state } }) };
}

/** keep the fee of a booking just made (the traveller's own session) with why it is less ('repeat', 'extension' or null: one of them, so never
    both), and until when it can be paid: `minutes` from now,
    set here once and for good (lib/holds.js) */
export async function saveFee(tx, bookingId, base, terms, reason, minutes) {
  const repeat = !!reason, f = feeOf(base, terms, repeat);
  await tx`insert into booking.booking_fees (booking_id, base_amount, rate, min_amount, round_baht, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, change_threshold, expires_at)
           values (${bookingId}, ${base}, ${terms.rate}, ${terms.min}, ${terms.round}, ${terms.repeatDiscount}, ${reason || null}, ${terms.rate}::numeric * (1 - ${repeat ? terms.repeatDiscount : 0}::numeric),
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
