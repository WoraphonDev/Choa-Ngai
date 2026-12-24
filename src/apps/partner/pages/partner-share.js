/* What the shop is left with from a price: under every model on รุ่นรถและราคา, and "คำนวณราคา", the other way round (what
   to ask to be left with an amount). ธุรกิจและบัญชีรับเงิน shows the same sum. The figures are of the price the traveller
   pays: a price set between two of the site's steps (pricing.round_to, ฿5) is charged at the nearest one.
   Mockup B in mockups/payment-method (shop-vat.js). */
import * as C from '@gecko-ui-kit/components';
import { popover } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { baht, bahtSatang, icon } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { COMMISSION, PREFERRED_COMMISSION, SETTINGS } from '../../../config.js';
import { chargedPrice, priceToGet, shopShare } from '../../../shop-share.js';

/** the shop's commission: its own on the API, else the platform's (a Preferred shop pays more) */
export const rate = () => store.promo().commissionRate ?? (store.promo().preferred ? PREFERRED_COMMISSION : COMMISSION);
const pct = () => `${+(rate() * 100).toFixed(2)}%`;
const step = () => (SETTINGS['pricing.round_to'] || 500) / 100;
const PRICE_MIN = 50, PRICE_MAX = 99999;   // what the price field on รุ่นรถและราคา takes

/** what a traveller pays a day for the price set */
export const charged = (price) => chargedPrice(price, step());

/** from what the customer pays to what the shop gets, one line each · registered: the shop says it is registered for VAT */
export const shareLines = (price, registered) => {
  const s = shopShare(price, { rate: rate(), registered });
  const rows = [[T('ลูกค้าจ่าย'), s.price], [T('ค่าคอมมิชชัน {pct}', { pct: pct() }), -s.fee],
    registered ? [T('VAT 7% ที่ร้านนำส่ง'), -s.vat] : [T('VAT ของค่าคอมมิชชัน'), -s.feeVat], [T('ร้านได้'), s.left]];
  return `<dl class="cn-sums">${rows.map(([k, n], i) => `<div class="${i === rows.length - 1 ? 'is-total' : ''}"><dt>${k}</dt><dd>${bahtSatang(n)}</dd></div>`).join('')}</dl>`;
};

/** the same in one strip, under a model */
export const splitHTML = (price, registered) => {
  if (!charged(price)) return '';   // a model from the PMS with no price yet
  const s = shopShare(charged(price), { rate: rate(), registered });
  return `<dl><div class="is-left"><dt>${T('ร้านได้')}</dt><dd>${bahtSatang(s.left)}</dd></div><div><dt>${T('ค่าคอมฯ {pct}', { pct: pct() })}</dt><dd>${bahtSatang(s.fee)}</dd></div>
    <div><dt>${registered ? 'VAT 7%' : T('VAT ค่าคอมฯ')}</dt><dd>${bahtSatang(registered ? s.vat : s.feeVat)}</dd></div></dl>`;
};

/** the line above the list: what a price here means, and the calculator for whoever sets prices */
export const priceBar = (registered, canEdit) => `<div class="cn-pricebar"><p>${registered ? T('ราคาที่ตั้ง<b>รวม VAT แล้ว</b> ลูกค้าจ่ายเท่านี้') : T('ร้านไม่ได้จด VAT ลูกค้าจ่ายเท่าราคาที่ตั้ง')}</p>
  ${canEdit ? C.btn(T('คำนวณราคา'), { size: 'sm', attrs: 'data-calc aria-haspopup="dialog"' }) : ''}</div>`;

/** "คำนวณราคา": type what the shop wants to be left with, read what to ask */
export const openCalc = (btn, { start, registered }) => popover(btn, C.raw(`<div class="cn-calc"><h3 class="cn-h3">${T('คำนวณราคา')}</h3>
    <div class="cn-calc__ask"><label><span>${T('อยากได้')}</span><b>฿</b><input class="gk-input" inputmode="numeric" maxlength="5" value="${Number(start) || 250}" aria-label="${T('ยอดที่ร้านอยากได้ต่อวัน')}"></label><span data-ask aria-live="polite"></span></div>
    <div data-lines></div></div>`), { align: 'end', label: T('คำนวณราคา'), bind: false, onMount: (p) => {
  const field = p.querySelector('input'), ask = p.querySelector('[data-ask]'), lines = p.querySelector('[data-lines]');
  const show = () => {
    const want = /^\d{1,5}$/.test(field.value.trim()) ? +field.value : 0;
    const price = want ? priceToGet(want, { rate: rate(), registered, step: step(), min: PRICE_MIN }) : 0;
    const bad = !want ? T('ใส่ตัวเลข 1 บาทขึ้นไป') : !price || price > PRICE_MAX ? T('ใส่ยอดที่น้อยกว่านี้') : '';
    ask.innerHTML = bad ? '' : T('ตั้ง <b>{price}</b>', { price: baht(price) });
    lines.innerHTML = bad ? `<p class="cn-bad">${icon('alert')}${bad}</p>` : shareLines(price, registered);
  };
  field.addEventListener('input', show);
  show(); field.focus({ preventScroll: true }); field.select();
} });
