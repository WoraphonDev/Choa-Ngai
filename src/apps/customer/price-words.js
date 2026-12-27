/* The words beside a price: "รวม VAT แล้ว" at a shop registered for VAT (our team has checked its ภ.พ.20, 0081), "ราคาสุทธิ"
   at any other. To the traveller both mean the same: this is all there is to pay. A shop not checked yet may well be
   registered, so "ราคาสุทธิ" never says it cannot issue a tax invoice. A tap says what is in the price, right there: the rent,
   and the booking fee when it has one (KickRent 3.4). Mockup B in mockups/payment-method (vat.js). */
import * as C from '@gecko-ui-kit/components';
import { popover } from '@gecko-ui-kit/overlays';
import { baht, bahtSatang, bahtSum, icon } from '../../ui.js';
import { CUR } from '../../currency.js';
import { vatIn } from '../../shop-share.js';
import { T } from '../../i18n.js';

/* what is off the booking fee, as an amount and never a rate (KickRent 3.4): for a traveller who rented from the shop before, or, part,
   for days past the free ones of a rental (0100), which are less whoever rents and so never say "returning customer" */
export const savedWords = (saved, part = false) => (!saved ? '' : part ? (CUR === 'THB' ? T('ลดค่าจองวันที่ต่อ {n} บาท', { n: Math.round(saved).toLocaleString('en-US') }) : T('ลดค่าจองวันที่ต่อ {amount}', { amount: baht(saved) }))
  : CUR === 'THB' ? T('ลดค่าจองลูกค้าเดิม {n} บาท', { n: Math.round(saved).toLocaleString('en-US') }) : T('ลดค่าจองลูกค้าเดิม {amount}', { amount: baht(saved) }));
export const savedTag = (saved) => (saved ? C.tag(savedWords(saved), 'good') : '');
export const RENT_AT_SHOP = () => T('ค่าเช่า (จ่ายที่ร้าน)');
export const feeLabel = (paid = false) => (paid ? T('ค่าจอง (จ่ายแล้ว)') : T('ค่าจอง (จ่ายตอนนี้)'));
/** what was paid here for the days past the free ones (0100), a row of its own beside the first booking's fee: the page and the box say it alike */
export const partFeeRow = (fees, money = bahtSum) => (fees ? `<div><dt>${T('ค่าจองของวันที่จองต่อ (จ่ายแล้ว)')}</dt><dd>${money(fees)}</dd></div>` : '');
/** the rent and the booking fee as the rows of a <dl>, before the total; q: { total (the rent), fee, feeSaved, part } */
export const feeRows = (q, { paid = false, rent = RENT_AT_SHOP(), feeWord = feeLabel(paid), money = bahtSum } = {}) => `<div><dt>${rent}</dt><dd>${money(q.total)}</dd></div>
  <div><dt>${feeWord}${q.feeSaved ? `<small class="cn-saved">${savedWords(q.feeSaved, q.part)}</small>` : ''}</dt><dd>${money(q.fee)}</dd></div>`;

/** shop: whose price it is; a shop only known from a booking (closed since) does not say, so neither do we · rent: in baht ·
    q: { fee, feeSaved, part, paid, partFees } when the price beside it has booking fees in it (the VAT is the rent's alone) */
export const priceWords = (shop, rent, q = null) => {
  if (shop?.vat == null) return T('ราคาสุทธิ');
  const fees = q?.fee || q?.partFees, word = !shop.vat ? T('ราคาสุทธิ') : fees ? T('ค่าเช่ารวม VAT แล้ว') : T('รวม VAT แล้ว');
  return `<button type="button" class="cn-vatwhy" data-vatwhy="${Number(rent)}" data-vat="${shop.vat ? 1 : 0}" ${fees ? `data-fee="${Number(q.fee) || 0}" data-saved="${Number(q.feeSaved) || 0}" data-part="${q.part ? 1 : 0}" data-paid="${q.paid ? 1 : 0}" data-partfees="${Number(q.partFees) || 0}"` : ''} aria-haspopup="dialog" aria-label="${word} · ${T('รายละเอียดราคา')}">${word}${icon('info')}</button>`;
};

/* always in baht and to the satang: it is the shop's price, whatever currency the page shows. Before it is paid the rows say when each part is, not what it is called */
const insideHTML = (rent, vat, q) => `<div class="cn-vatpop">
  <dl class="cn-sums">${vat ? `<div><dt>${q ? T('ค่าเช่าก่อน VAT') : T('ราคาก่อน VAT')}</dt><dd>${bahtSatang(rent - vatIn(rent))}</dd></div><div><dt>VAT 7%</dt><dd>${bahtSatang(vatIn(rent))}</dd></div>` : ''}
    ${!q ? '' : q.fee ? feeRows({ total: rent, ...q }, { money: bahtSatang, ...(q.paid ? { paid: true } : { rent: T('จ่ายที่ร้านตอนรับรถ'), feeWord: T('จ่ายตอนจอง') }) }) : `<div><dt>${RENT_AT_SHOP()}</dt><dd>${bahtSatang(rent)}</dd></div>`}${partFeeRow(q?.partFees, bahtSatang)}
    <div class="is-total"><dt>${T('รวม')}</dt><dd>${bahtSatang(rent + (q?.fee || 0) + (q?.partFees || 0))}</dd></div></dl>
  <p class="cn-muted">${vat ? T('ขอใบกำกับภาษีจากร้านได้ ราคาเท่าเดิม') : T('ไม่มี VAT บวกเพิ่ม ถ้าต้องการใบเสร็จหรือใบกำกับภาษี สอบถามร้านได้')}</p></div>`;

/** what the box of one price says, from the data of its button */
export const insideOf = (d) => insideHTML(Number(d.vatwhy), d.vat === '1', d.fee != null ? { fee: Number(d.fee), feeSaved: Number(d.saved), part: d.part === '1', paid: d.paid === '1', partFees: Number(d.partfees) } : null);
/** opens it for every price inside el; returns what takes the listener off again */
export const bindPriceWords = (el) => {
  const open = (e) => {
    const b = e.target.closest('[data-vatwhy]'); if (!b) return;
    popover(b, C.raw(insideOf(b.dataset)), { align: b.getBoundingClientRect().left < innerWidth / 2 ? 'start' : 'end' /* towards the wider side */, label: T('รายละเอียดราคา'), bind: false });
  };
  el.addEventListener('click', open);
  return () => el.removeEventListener('click', open);
};
