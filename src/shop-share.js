/* What a shop is left with from a price, the way it is billed (server/admin/charge-drafts.js): the commission is the price
   the traveller pays × the shop's rate, and the platform adds 7% VAT to the commission.
     registered for VAT   the price has VAT in it, which the shop hands on; the VAT on the commission comes off that, so it
                          is left with price ÷ 1.07 − commission
     not registered       no VAT in the price; the VAT on the commission is the shop's own cost: price − commission × 1.07
   Baht in, baht out, to the satang. An accountant has still to confirm this (docs/FINANCE-PLAN.md). */
export const VAT_RATE = 0.07;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** → { price, fee, feeVat, vat, left } · rate: 0.12 is 12% · vat: the VAT inside the price, 0 when not registered */
export const shopShare = (price, { rate, registered }) => {
  const fee = r2(price * rate), feeVat = r2(fee * VAT_RATE), vat = registered ? r2(price - price / (1 + VAT_RATE)) : 0;
  return { price, fee, feeVat, vat, left: r2(price - fee - (registered ? vat : feeVat)) };
};
