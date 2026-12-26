/* The shop this page shows, for someone in the teams of two or more (รล-01): its name in the top bar on every page (a row of its
   own under it on phones), and a list of their shops with their role in each. Choosing one loads the page again as that shop's
   (src/shop-choice.js), so nothing of the shop that was open stays behind. With one shop there is no button. */
import * as C from '@gecko-ui-kit/components';
import { confirm, popover, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { T } from '../../i18n.js';
import { esc } from '../../ui.js';
import { chooseShop, linkedShop, pageAfterSwitch, withoutShop } from '../../shop-choice.js';
import { hasUnsaved, watchUnsaved } from '../../unsaved.js';

const ROLE = { owner: T('เจ้าของ'), manager: T('ผู้จัดการ'), staff: T('พนักงาน') };
const STATE = { pending: T('ยังตั้งค่าไม่เสร็จ'), suspended: T('ถูกระงับชั่วคราว'), closing: T('กำลังปิด'), closed: T('ปิดแล้ว') };
const shops = () => (store.remote && store.me()?.shops) || [];

/** as another of their shops from now on. to: the page to open there (else the same section) */
export async function switchShop(shop, { anchor, to } = {}) {
  if (!shop || shop.shopId === shops()[0]?.shopId) return;
  if (hasUnsaved() && !(await confirm({ title: T('เปลี่ยนไปร้าน {shop}?', { shop: shop.nameTh }), body: T('ข้อมูลที่กรอกค้างไว้ในหน้านี้ยังไม่ได้บันทึก และจะหายไป'),
    ok: T('เปลี่ยนร้าน'), cancel: T('อยู่หน้านี้ต่อ'), anchor }))) return;
  chooseShop(store.me().user.id, shop);
  history.replaceState(null, '', location.pathname + withoutShop(location.search) + (to || pageAfterSwitch(location.hash)));
  location.reload();
}

const rows = () => shops().map((s, i) => `<button type="button" role="option" class="cn-pick__item${i ? '' : ' is-on'}" aria-selected="${!i}" data-shop="${esc(s.shopId)}">
  <span><b>${esc(s.nameTh)}</b><small>${ROLE[s.role] || ''}${STATE[s.status] ? ` · ${STATE[s.status]}` : ''}</small></span>${i ? '' : C.icon('check')}</button>`).join('');

/** the button for the top bar, '' with one shop */
export function shopButton() {
  if (shops().length < 2) return '';
  watchUnsaved();
  document.documentElement.classList.add('cn-manyshops');
  let pop = null;
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-pick="shop"]'), row = e.target.closest('.cn-shops [data-shop]');
    if (open) {
      pop = popover(open, () => C.raw(`<div class="cn-pickpop cn-shops"><h3>${T('เลือกร้านที่จะดู')}</h3><div class="cn-pick" role="listbox" aria-label="${T('เลือกร้านที่จะดู')}">${rows()}</div></div>`),
        { align: 'start', label: T('เลือกร้านที่จะดู'), className: 'cn-pickwrap', onMount: (el) => el.querySelector('.is-on')?.focus() });
    } else if (row) {
      const shop = shops().find((s) => s.shopId === row.dataset.shop);
      pop?.close(); pop = null;
      switchShop(shop, { anchor: document.querySelector('[data-pick="shop"]') });
    }
  });
  const s = shops()[0];
  return `<button type="button" class="gk-btn gk-btn--sm cn-shopbtn" data-pick="shop" aria-haspopup="dialog" aria-label="${esc(T('กำลังดูร้าน {shop} กดเพื่อเปลี่ยนร้าน', { shop: s.nameTh }))}">
    ${C.icon('store')}<span class="cn-shopbtn__txt"><b>${esc(s.nameTh)}</b><small>${ROLE[s.role] || ''}</small></span><i class="cn-shopbtn__more" aria-hidden="true">${C.icon('chevR')}</i></button>`;
}

/** after the shell is drawn: a link from an email about another of their shops, and a shop they are not in any more */
export function shopNotes() {
  const here = shops()[0], other = linkedShop(location.search, shops());
  if (store.me()?.shopGone != null && here) toast(store.me().shopGone ? T('คุณไม่ได้อยู่ในทีมของร้าน {gone} แล้ว ตอนนี้แสดงร้าน {shop}', { gone: store.me().shopGone, shop: here.nameTh }) : T('ตอนนี้แสดงร้าน {shop}', { shop: here.nameTh }), { warn: true });
  if (!other) return;
  const box = document.createElement('div');
  box.className = 'cn-suspended cn-otherbar';
  document.querySelector('.gk-t-main > .gk-top')?.after(box);
  const bar = C.alert(box, { tone: 'info', icon: 'store', look: 'banner', title: T('ลิงก์นี้เป็นของร้าน {shop}', { shop: esc(other.nameTh) }),
    body: `${T('ตอนนี้คุณกำลังดูร้าน {shop}', { shop: esc(here.nameTh) })} ${C.btn(T('เปลี่ยนไปร้าน {shop}', { shop: esc(other.nameTh) }), { size: 'sm', variant: 'primary', attrs: 'data-toshop' })}`,
    dismissible: true, onClose: () => { history.replaceState(null, '', location.pathname + withoutShop(location.search) + location.hash); box.remove(); } });
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-toshop]'); if (b) switchShop(other, { anchor: b, to: location.hash }); });
  return bar;
}
