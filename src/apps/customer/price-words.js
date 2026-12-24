/* The words beside a price: "รวม VAT แล้ว" at a shop registered for VAT (our team has checked its ภ.พ.20, 0081), "ราคาสุทธิ"
   at any other. To the traveller both mean the same: this is all there is to pay. A shop not checked yet may well be
   registered, so "ราคาสุทธิ" never says it cannot issue a tax invoice. A tap says what is in the price, right there. Mockup B in mockups/payment-method (vat.js). */
import * as C from '@gecko-ui-kit/components';
import { popover } from '@gecko-ui-kit/overlays';
import { bahtSatang, icon } from '../../ui.js';
import { vatIn } from '../../shop-share.js';
import { T } from '../../i18n.js';

/** shop: whose price it is; a shop only known from a booking (closed since) does not say, so neither do we · total: in baht */
export const priceWords = (shop, total) => {
  if (shop?.vat == null) return T('ราคาสุทธิ');
  const word = shop.vat ? T('รวม VAT แล้ว') : T('ราคาสุทธิ');
  return `<button type="button" class="cn-vatwhy" data-vatwhy="${Number(total)}" data-vat="${shop.vat ? 1 : 0}" aria-haspopup="dialog" aria-label="${word} · ${T('รายละเอียดราคา')}">${word}${icon('info')}</button>`;
};

/* always in baht and to the satang: it is the shop's price, whatever currency the page shows */
const insideHTML = (total, vat) => `<div class="cn-vatpop">
  <dl class="cn-sums">${vat ? `<div><dt>${T('ราคาก่อน VAT')}</dt><dd>${bahtSatang(total - vatIn(total))}</dd></div><div><dt>VAT 7%</dt><dd>${bahtSatang(vatIn(total))}</dd></div>` : ''}
    <div class="is-total"><dt>${T('จ่ายจริง')}</dt><dd>${bahtSatang(total)}</dd></div></dl>
  <p class="cn-muted">${vat ? T('ขอใบกำกับภาษีจากร้านได้ ราคาเท่าเดิม') : T('ไม่มี VAT บวกเพิ่ม ถ้าต้องการใบเสร็จหรือใบกำกับภาษี สอบถามร้านได้')}</p></div>`;

/** opens it for every price inside el; returns what takes the listener off again */
export const bindPriceWords = (el) => {
  const open = (e) => {
    const b = e.target.closest('[data-vatwhy]'); if (!b) return;
    popover(b, C.raw(insideHTML(Number(b.dataset.vatwhy), b.dataset.vat === '1')), { align: b.getBoundingClientRect().left < innerWidth / 2 ? 'start' : 'end' /* towards the wider side */, label: T('รายละเอียดราคา'), bind: false });
  };
  el.addEventListener('click', open);
  return () => el.removeEventListener('click', open);
};
