/* What a shop is left with from a price, the way it is billed (server/admin/charge-drafts.js): the commission is the price
   the traveller pays × the shop's rate, and the platform adds 7% VAT to the commission.
     registered for VAT   the price has VAT in it, which the shop hands on; the VAT on the commission comes off that, so it
                          is left with price ÷ 1.07 − commission
     not registered       no VAT in the price; the VAT on the commission is the shop's own cost: price − commission × 1.07
   Baht in, baht out, to the satang. An accountant has still to confirm this (docs/FINANCE-PLAN.md). */
export const VAT_RATE = 0.07;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** the VAT inside a price that has it: 7/107 of it */
export const vatIn = (price) => r2(price - price / (1 + VAT_RATE));

/** → { price, fee, feeVat, vat, left } · rate: 0.12 is 12% · vat: the VAT inside the price, 0 when not registered */
export const shopShare = (price, { rate, registered }) => {
  const fee = r2(price * rate), feeVat = r2(fee * VAT_RATE), vat = registered ? vatIn(price) : 0;
  return { price, fee, feeVat, vat, left: r2(price - fee - (registered ? vat : feeVat)) };
};

/** What a traveller pays a day for the price a shop set: whole steps of pricing.round_to (server/lib/pricing.js quote), in baht */
export const chargedPrice = (price, step = 1) => Math.round(price / step) * step;

/** The other way round: the lowest price that leaves the shop at least `left`, in steps the site charges, never under
    `min`. null when the commission leaves nothing of any price */
export const priceToGet = (left, { rate, registered, step = 1, min = 1 }) => {
  const keeps = (registered ? 1 / (1 + VAT_RATE) : 1) - rate * (registered ? 1 : 1 + VAT_RATE);   // of each baht
  if (!(keeps > 0)) return null;
  let price = Math.max(Math.ceil(min / step), Math.floor(left / keeps / step) - 1, 1) * step;
  while (shopShare(price, { rate, registered }).left < left) price += step;
  return price;
};
