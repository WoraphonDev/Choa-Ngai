/* What a shop receives from a price, the way it is billed (server/admin/charge-drafts.js): the price the traveller pays, less
   the commission (the price × the shop's rate) and the 7% VAT the platform adds to it. At 0% it is the price itself
   (KickRent 3.4, 3.14 no. 14).
   A shop registered for VAT has VAT inside its price and hands it on. That is its own to do with the tax office, so it is
   told beside what it receives, never taken off it: 7/107 of the price, less the VAT it paid on the commission.
   Baht in, baht out, to the satang. An accountant has still to confirm this (docs/FINANCE-PLAN.md). */
export const VAT_RATE = 0.07;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** the VAT inside a price that has it: 7/107 of it */
export const vatIn = (price) => r2(price - price / (1 + VAT_RATE));

/** the VAT a registered shop hands on from a price, the VAT on the commission taken off */
export const vatDue = (price, fee = 0) => Math.max(0, r2(vatIn(price) - r2(fee * VAT_RATE)));

/** → { price, fee, feeVat, left, vat } · rate: 0.12 is 12% · left: what the shop receives · vat: to hand on, 0 when not registered */
export const shopShare = (price, { rate, registered }) => {
  const fee = r2(price * rate), feeVat = r2(fee * VAT_RATE);
  return { price, fee, feeVat, left: r2(price - fee - feeVat), vat: registered ? vatDue(price, fee) : 0 };
};

/** What a traveller pays a day for the price a shop set: whole steps of pricing.round_to (server/lib/pricing.js quote), in baht */
export const chargedPrice = (price, step = 1) => Math.round(price / step) * step;

/** The other way round: the lowest price that leaves the shop at least `left`, in steps the site charges, never under
    `min`. null when the commission leaves nothing of any price */
export const priceToGet = (left, { rate, step = 1, min = 1 }) => {
  const keeps = 1 - rate * (1 + VAT_RATE);   // of each baht
  if (!(keeps > 0)) return null;
  let price = Math.max(Math.ceil(min / step), Math.floor(left / keeps / step) - 1, 1) * step;
  while (shopShare(price, { rate }).left < left) price += step;
  return price;
};
