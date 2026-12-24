/* MOCKUP, not part of the product: what a shop is left with from a price, the way the real system bills it today
   (server/admin/charge-drafts.js): commission = the price × the shop's rate, then 7% VAT on the commission.
   A registered shop hands on the VAT in its price and takes the VAT on the commission off it, so it is left with
   price ÷ 1.07 − commission. A shop that is not registered has no VAT in its price and carries the VAT on the commission.
   An accountant has still to confirm this. */
import { store } from '/src/store.js';
import { COMMISSION, PREFERRED_COMMISSION } from '/src/config.js';
import { splitVat } from './tax-doc.js';

export const rate = () => store.promo().commissionRate ?? (store.promo().preferred ? PREFERRED_COMMISSION : COMMISSION);
export const amt = (n) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n) => Math.round(n * 100) / 100;
/** → { price, fee, feeVat, vat, got } in baht · registered: the shop is VAT-registered */
export const share = (price, registered) => {
  const fee = r2(price * rate()), feeVat = r2(fee * 0.07), vat = registered ? splitVat(price).vat : 0;
  return { price, fee, feeVat, vat, got: r2(price - fee - (registered ? vat : feeVat)) };
};
/** the lowest whole-baht price that leaves at least `left` */
export const priceToGet = (left, registered) => { let p = Math.max(1, Math.floor(left)); while (share(p, registered).got < left) p++; return p; };
const pct = () => `${+(rate() * 100).toFixed(2)}%`;
/** the lines from the price to what is left, the same words everywhere */
export const lines = (s, registered) => [['ลูกค้าจ่าย', s.price], [`ค่าคอมมิชชัน ${pct()}`, -s.fee], registered ? ['VAT 7% ที่ร้านนำส่ง', -s.vat] : ['VAT ของค่าคอมมิชชัน', -s.feeVat], ['ร้านได้', s.got]];
export const signed = (n) => (n < 0 ? `−${amt(-n)}` : amt(n));
export const linesHTML = (price, registered) => { const s = share(price, registered), all = lines(s, registered); return `<dl class="sh-sum lk-sum">${all.map(([l, n], i) => `<div class="${i === 3 ? 'is-total' : i ? 'is-sub' : ''}"><dt>${l}</dt><dd>${signed(n)}</dd></div>`).join('')}</dl>`; };
