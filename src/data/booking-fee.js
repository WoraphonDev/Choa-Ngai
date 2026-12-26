/* The booking fee's formula (KickRent spec 3.1), in one place: the server works out every real fee with it
   (server/lib/booking-fee.js), and the sample data without a server uses the same (src/store.js). On the API no page works
   out a fee: they show what the server answered.
     fee = the greater of (base × rate, rounded once to the nearest `round` baht, halfway up) and the minimum (whole baht, never
     rounded to `round`). 54 is 50, 79.20 is 80, 45 is 50, 44.60 is 40: never to a baht first. A booking keeps the round it was made
     with; those from before 0115 have 1. The same as booking.fee_of and the table's CHECK (0115) */
const SCALE = 10000;   // a rate to four decimals: 0.1234 = 12.34%
export const parts = (x) => Math.round(Number(x) * SCALE);
const roundDiv = (a, b) => (2n * a + b) / (2n * b);   // half up, for a ≥ 0

/** an amount as a fee is split: { fee, vat, net }, all in satang */
export const paidOf = (fee, vatRegistered) => { const vat = vatRegistered ? Number(roundDiv(BigInt(fee) * 7n, 107n)) : 0; return { fee, vat, net: fee - vat }; };

/** base in satang, terms { rate, min, round (baht), repeatDiscount, vatRegistered }, repeat: the traveller rented here before →
    { fee, full (without the discount), appliedRate, vat, net }. Whole numbers throughout: 525 × 6% is 31.50 exactly, never 31.49999 */
export function feeOf(base, terms, repeat = false) {
  const amount = (off) => {
    const step = BigInt(terms.round) * 100n, exact = BigInt(base) * BigInt(parts(terms.rate)) * BigInt(SCALE - off);
    const share = roundDiv(exact, BigInt(SCALE * SCALE) * step) * step, least = roundDiv(BigInt(terms.min), 100n) * 100n;
    return Number(share > least ? share : least);
  };
  const off = repeat ? parts(terms.repeatDiscount) : 0, fee = amount(off);
  return { ...paidOf(fee, terms.vatRegistered), full: off ? amount(0) : fee, appliedRate: (parts(terms.rate) * (SCALE - off)) / (SCALE * SCALE) };
}

/** a price per day beside a total: whole baht (satang in, satang out) */
export const perDayOf = (total, days) => Math.round(total / days / 100) * 100;
