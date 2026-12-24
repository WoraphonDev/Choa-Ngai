/* MOCKUP, not part of the product: whether the sample shop is VAT-registered, kept in this browser so the shop's side and
   the customer's side follow each other. Decided 23 Dec 2026: every price has the VAT in it already, and the customer pays
   the same with or without a tax invoice. So the status changes the words and the choices, never the price.
   ?vat=0 on any page starts as a shop that is not registered; nothing is kept until its form is sent. */
import { store } from '/src/store.js';
import * as C from '@gecko-ui-kit/components';
import { popover } from '@gecko-ui-kit/overlays';
import { icon } from '/src/ui.js';
import { splitVat } from './tax-doc.js';
import { look } from './look.js';

const KEY = 'mk-shop-vat', SHOP = 'nimman-wheels';
const YES = { s: 'yes', was: true, file: 'pp20-ตัวอย่าง.pdf', from: '2025-01-01' };
const OTHERS = ['doi-bigbike', 'patong-moto-hub', 'sukhumvit-scoot', 'jomtien-wheels'];   // sample: the other shops that are registered
let forced = new URLSearchParams(location.search).get('vat') === '0';

/** s: no · wait (the team is checking the ภ.พ.20) · fix (sent back, why) · yes · was: has been approved before */
export const vatState = () => { if (forced) return { s: 'no' }; try { return JSON.parse(localStorage.getItem(KEY)) || YES; } catch { return YES; } };
export const setVat = (v) => {
  localStorage.setItem(KEY, JSON.stringify(v));
  if (!forced) return;
  forced = false; const q = new URLSearchParams(location.search); q.delete('vat'); history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
};
/** customers can ask for a tax invoice only once the team has seen the ภ.พ.20 */
export const hasVat = (id = SHOP) => (id === SHOP ? vatState().s === 'yes' : OTHERS.includes(id));
export const onVat = (f) => addEventListener('storage', (e) => { if (e.key === KEY) f(); });

/* the words beside every price on the customer's side, by the shop it belongs to */
const shopOf = (el) => {
  const near = el.closest('.cn-res')?.querySelector('a[href*="#/search/"]')?.getAttribute('href') || location.hash;
  const trip = near.match(/#\/trips\/([\d.]+)/)?.[1];
  return trip ? store.booking(trip)?.shopId : near.match(/#\/search\/([a-z-]+)/)?.[1];
};
const WORDS = /รวมภาษีและค่าธรรมเนียม(แล้ว)?|รวม VAT แล้ว|ราคาสุทธิ/;
const word = (yes) => (yes ? 'รวม VAT แล้ว' : 'ราคาสุทธิ');
/* old: the words on every price · A: said once per page (above the models, and at the total), the prices stay bare ·
   B: on every price, and a tap shows what is in it. The line's own text is kept, so it can change with the shop or the layout.
   Writes only on a change: this runs on every change to the page */
export const fixWords = () => {
  document.querySelectorAll('#app small').forEach((el) => {
    if (!el.dataset.mkw && (el.children.length || !WORDS.test(el.textContent))) return;
    if (!el.dataset.mkw) el.dataset.mkText = el.textContent;
    const yes = hasVat(shopOf(el) || SHOP), total = !!el.closest('.cn-money__total'), key = `${look()}${yes}`;
    if (el.dataset.mkw === key) return;
    el.dataset.mkw = key; el.hidden = false;
    const full = el.dataset.mkText.replace(WORDS, word(yes)), bare = el.dataset.mkText.replace(WORDS, '').replace(/\s*·\s*$/, '');
    if (look() === 'a' && !total) { el.textContent = bare; el.hidden = !bare; return; }
    if (look() !== 'b') { el.textContent = full; return; }
    el.textContent = bare ? `${bare} · ` : ''; el.insertAdjacentHTML('beforeend', `<button type="button" class="mk-why" data-mk-why aria-label="${word(yes)} ดูรายละเอียด">${word(yes)}${icon('info')}</button>`);
  });
  /* A: one line above the models, and one more fact in the results (what a company looks for) */
  const list = document.querySelector('.cn-av .cn-bks'), yes = hasVat(shopOf(document.body) || SHOP), say = yes ? 'ทุกราคารวม VAT แล้ว · ออกใบกำกับภาษีได้' : 'ทุกราคาเป็นราคาสุทธิ'; let one = document.querySelector('.mk-once');
  if (one && (look() !== 'a' || !list)) { one.remove(); one = null; }
  if (list && look() === 'a') { if (!one) { list.insertAdjacentHTML('beforebegin', '<p class="mk-once"></p>'); one = document.querySelector('.mk-once'); } if (one.textContent !== say) one.textContent = say; }
  document.querySelectorAll('.cn-res').forEach((r) => {
    const facs = r.querySelector('.cn-res__facs'), want = look() === 'a' && hasVat(shopOf(r)), had = facs?.querySelector('.mk-can');
    if (had && !want) had.remove(); else if (facs && want && !had) facs.insertAdjacentHTML('beforeend', '<span class="mk-can"> · ออกใบกำกับภาษีได้</span>');
  });
};
/* B: what is in the price. At the total the page itself knows more (the payment fee), so it can say it */
let atTotal = null; export const sayTotal = (f) => { atTotal = f; };
const amt = (n) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const vatHTML = (rent, yes, fee = 0) => { const { base, vat } = splitVat(rent); return `<dl class="sh-sum lk-sum">${yes ? `<div><dt>ค่าเช่าก่อน VAT</dt><dd>${amt(base)}</dd></div><div><dt>VAT 7%</dt><dd>${amt(vat)}</dd></div>` : `<div><dt>ค่าเช่า</dt><dd>${amt(rent)}</dd></div>`}${fee ? `<div><dt>ค่าธรรมเนียมการชำระเงิน</dt><dd>${amt(fee)}</dd></div>` : ''}<div class="is-total"><dt>จ่ายจริง</dt><dd>${amt(rent + fee)}</dd></div></dl>`; };
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-mk-why]'); if (!b) return;
  const yes = hasVat(shopOf(b) || SHOP), total = b.closest('.cn-money__total') && atTotal?.(), near = b.closest('.cn-res__price, .cn-bk__price, .cn-reserve__in, .cn-money__total'), shown = [...(near?.querySelectorAll('.cn-reserve__total, b') || [])].map((x) => x.textContent).filter((x) => x.includes('฿')).at(-1) || '';
  const rent = total ? total.rent : +shown.replace(/[^\d.]/g, ''); if (!rent) return;
  popover(b, C.raw(`<div class="lk-pop">${vatHTML(rent, yes, total ? total.fee : 0)}<p class="cn-muted">${yes ? 'ขอใบกำกับภาษีได้ตอนชำระเงิน ราคาเท่าเดิม' : 'ร้านนี้ไม่ได้จด VAT ขอใบเสร็จจากร้านได้ แต่ออกใบกำกับภาษีไม่ได้'}</p></div>`), { align: 'end', label: 'รายละเอียดราคา', bind: false });
});
