/* What the shop is left with from a price: under every model on รุ่นรถและราคา, and "คำนวณราคา", the other way round (what
   to ask to be left with an amount). ธุรกิจและภาษี shows the same sum. The VAT a registered shop hands on
   is a line of its own after what it receives (src/shop-share.js). The figures are of the price the traveller
   pays: a price set between two of the site's steps (pricing.round_to, ฿5) is charged at the nearest one.
   Mockup B in mockups/payment-method (shop-vat.js). */
import * as C from '@gecko-ui-kit/components';
import { config, modal, popover, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { baht, bahtSatang, icon } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { COMMISSION, PREFERRED_COMMISSION, SETTINGS } from '../../../config.js';
import { chargedPrice, priceToGet, shopShare } from '../../../shop-share.js';

/** the shop's commission on a booking made now. On sample data the platform's (a Preferred shop pays more). On the API the
    shop's own, or null when it could not be loaded: then no sum is shown, as one at another shop's rate would mislead */
export const rate = () => { const p = store.promo(); return p.commissionRate ?? (store.remote ? null : p.preferred ? PREFERRED_COMMISSION : COMMISSION); };
const pct = () => `${+(rate() * 100).toFixed(2)}%`;
const step = () => (SETTINGS['pricing.round_to'] || 500) / 100;
const PRICE_MIN = 50, PRICE_MAX = 99999;   // what the price field on รุ่นรถและราคา takes

/** what a traveller pays a day for the price set */
export const charged = (price) => chargedPrice(price, step());

/** in place of the sums while the commission is not known */
const noRate = () => `<div class="cn-busy cn-norate">${icon('alert')}<span>${T('โหลดค่าคอมมิชชันของร้านไม่สำเร็จ ยอดที่ร้านได้จึงยังไม่แสดง')}</span>${C.btn(T('ลองอีกครั้ง'), { size: 'sm', attrs: 'data-rate-again' })}</div>`;
/** its "ลองอีกครั้ง" inside el: asks for the commission again, then done() */
export const rateAgain = (el, done) => el.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rate-again]'); if (!b) return;
  b.disabled = true;
  try { await store.loadPromo(); } catch { b.disabled = false; toast(T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); return; }
  if (el.isConnected) done();
});

/** from what the customer pays to what the shop gets, one line each · registered: the shop says it is registered for VAT */
export const shareLines = (price, registered) => {
  if (rate() == null) return noRate();
  const s = shopShare(price, { rate: rate(), registered });
  const rows = [[T('ค่าเช่าที่ลูกค้าจ่าย'), s.price], s.fee && [T('ค่าคอมมิชชัน {pct}', { pct: pct() }), -s.fee], s.fee && [T('VAT ของค่าคอมมิชชัน'), -s.feeVat],
    [T('ร้านได้รับ'), s.left, 'is-total'], registered && [T('VAT ที่ร้านต้องนำส่ง'), s.vat]].filter(Boolean);
  return `<dl class="cn-sums">${rows.map(([k, n, cls = '']) => `<div class="${cls}"><dt>${k}</dt><dd>${bahtSatang(n)}</dd></div>`).join('')}</dl>`;
};

/** the same in one strip, under a model */
export const splitHTML = (price, registered) => {
  if (!charged(price) || rate() == null) return '';   // a model from the PMS with no price yet · no commission: priceBar says so once
  const s = shopShare(charged(price), { rate: rate(), registered });
  return `<dl><div class="is-left"><dt>${T('ร้านได้รับ')}</dt><dd>${bahtSatang(s.left)}</dd></div>${s.fee ? `<div><dt>${T('ค่าคอมฯ {pct}', { pct: pct() })}</dt><dd>${bahtSatang(s.fee)}</dd></div><div><dt>${T('VAT ค่าคอมฯ')}</dt><dd>${bahtSatang(s.feeVat)}</dd></div>` : ''}${registered ? `<div><dt>${T('VAT ที่ร้านต้องนำส่ง')}</dt><dd>${bahtSatang(s.vat)}</dd></div>` : ''}</dl>`;
};

/** the line above the list: what a price here means, and the calculator for whoever sets prices */
export const priceBar = (registered, canEdit) => `<div class="cn-pricebar"><p>${registered ? T('ราคาที่ตั้ง<b>รวม VAT แล้ว</b> ลูกค้าจ่ายค่าเช่าที่ร้านเท่านี้') : T('ร้านไม่ได้จด VAT ลูกค้าจ่ายค่าเช่าที่ร้านเท่าราคาที่ตั้ง')} · ${T('ราคาบนเว็บสูงกว่านี้ เพราะรวมค่าจองที่ลูกค้าจ่ายให้เว็บ')}</p>
  ${canEdit ? (rate() == null ? noRate() : C.btn(T('คำนวณราคา'), { size: 'sm', attrs: 'data-calc aria-haspopup="dialog"' })) : ''}</div>`;

/** "คำนวณราคา": type what the shop wants to be left with, read what to ask. A pop-over by the button; where the keyboard is
    on the screen a dialog (a sheet from the bottom on a phone): some Android browsers make the page smaller to fit the
    keyboard, and a pop-over closes when the page changes size */
export const openCalc = (btn, { start, registered }) => {
  const onScreenKeys = innerWidth <= (config.mobile || 760) || matchMedia('(pointer: coarse)').matches;
  const html = `<div class="cn-calc" ${onScreenKeys ? 'tabindex="-1" data-autofocus' /* the answer first, not the keyboard over it */ : ''}>${onScreenKeys ? '' : `<h3 class="cn-h3">${T('คำนวณราคา')}</h3>`}
    <div class="cn-calc__ask"><label><span>${T('อยากได้')}</span><b>฿</b><input class="gk-input" inputmode="numeric" maxlength="5" value="${Number(start) || 250}" aria-label="${T('ยอดที่ร้านอยากได้ต่อวัน')}"></label><span data-ask aria-live="polite"></span></div>
    <div data-lines></div></div>`;
  const onMount = (p) => {
    const field = p.querySelector('.cn-calc input'), ask = p.querySelector('[data-ask]'), lines = p.querySelector('[data-lines]');
    const show = () => {
      const want = /^\d{1,5}$/.test(field.value.trim()) ? +field.value : 0;
      const price = want ? priceToGet(want, { rate: rate(), step: step(), min: PRICE_MIN }) : 0;
      const bad = !want ? T('ใส่ตัวเลข 1 บาทขึ้นไป') : !price || price > PRICE_MAX ? T('ใส่ยอดที่น้อยกว่านี้') : '';
      ask.innerHTML = bad ? '' : T('ตั้ง <b>{price}</b>', { price: baht(price) });
      lines.innerHTML = bad ? `<p class="cn-bad">${icon('alert')}${bad}</p>` : shareLines(price, registered);
    };
    field.addEventListener('input', show);
    show();
    if (!onScreenKeys) { field.focus({ preventScroll: true }); field.select(); return; }
    /* the tap that opens the keyboard selects the number, to type over it; the next one places the cursor */
    let typing = false;
    field.addEventListener('click', () => { if (!typing) field.select(); typing = true; });
    field.addEventListener('blur', () => { typing = false; });
  };
  if (onScreenKeys) modal({ title: T('คำนวณราคา'), body: C.raw(html), size: 'sm', anchor: btn, onMount });
  else popover(btn, C.raw(html), { align: 'end', label: T('คำนวณราคา'), bind: false, onMount });
};
