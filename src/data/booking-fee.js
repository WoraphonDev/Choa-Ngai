/* The booking fee's formula (KickRent spec 3.1), in one place: the server works out every real fee with it
   (server/lib/booking-fee.js), and the sample data without a server uses the same (src/store.js). On the API no page works
   out a fee: they show what the server answered.
     fee = the greater of (base × rate) and the minimum, rounded once to whole baht, half a baht up */
const SCALE = 10000;   // a rate to four decimals: 0.1234 = 12.34%
export const parts = (x) => Math.round(Number(x) * SCALE);
const roundDiv = (a, b) => (2n * a + b) / (2n * b);   // half up, for a ≥ 0

/** an amount as a fee is split: { fee, vat, net }, all in satang */
export const paidOf = (fee, vatRegistered) => { const vat = vatRegistered ? Number(roundDiv(BigInt(fee) * 7n, 107n)) : 0; return { fee, vat, net: fee - vat }; };

/** base in satang, terms { rate, min, repeatDiscount, vatRegistered }, repeat: the traveller rented here before →
    { fee, full (without the discount), appliedRate, vat, net }. Whole numbers throughout: 525 × 6% is 31.50 exactly, never 31.49999 */
export function feeOf(base, terms, repeat = false) {
  const amount = (off) => {
    const exact = BigInt(base) * BigInt(parts(terms.rate)) * BigInt(SCALE - off), least = BigInt(terms.min) * BigInt(SCALE * SCALE);
    return Number(roundDiv(exact > least ? exact : least, BigInt(SCALE * SCALE) * 100n)) * 100;
  };
  const off = repeat ? parts(terms.repeatDiscount) : 0, fee = amount(off);
  return { ...paidOf(fee, terms.vatRegistered), full: off ? amount(0) : fee, appliedRate: (parts(terms.rate) * (SCALE - off)) / (SCALE * SCALE) };
}

/** a price per day beside a total: whole baht (satang in, satang out) */
export const perDayOf = (total, days) => Math.round(total / days / 100) * 100;
