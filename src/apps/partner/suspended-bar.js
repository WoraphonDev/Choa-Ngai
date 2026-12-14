/* The red bar a suspended shop sees on every page of its site (/partner/), under the top bar: one line, and
   "ดูรายละเอียด" opens a window over the page (a sheet on phones) with when and why, as the team typed it when
   suspending in the back office (0039 app.my_shops: suspendedAt, suspendedReason), what the shop can still do and what
   stops. The shop keeps its whole site: bookings it already has go on as usual. Opened again by the team only. */
import * as C from '@gecko-ui-kit/components';
import { modal } from '@gecko-ui-kit/overlays';
import { COMPANY } from '../../config.js';
import { T } from '../../i18n.js';
import { esc, LOCALE } from '../../ui.js';

const when = (iso) => new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });

function details(shop, anchor) {
  const contact = [COMPANY.email && `<a href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a>`, COMPANY.phone && `<a href="tel:${esc(COMPANY.phone.replace(/\s/g, ''))}">${esc(COMPANY.phone)}</a>`].filter(Boolean);
  modal({
    anchor,
    title: T('ร้านถูกระงับชั่วคราว'),
    sub: shop.suspendedAt ? T('ตั้งแต่ {when}', { when: when(shop.suspendedAt) }) : '',
    body: C.raw(`<div class="cn-susp">
      ${shop.suspendedReason ? `<p class="cn-susp__why"><small>${T('เหตุผลจากทีมงาน')}</small>${esc(shop.suspendedReason)}</p>` : ''}
      <div class="cn-susp__lists">
        <div class="is-ok"><b>${C.icon('check')} ${T('ยังทำได้ตามปกติ')}</b><ul>
          <li>${T('ดูแลการจองที่มีอยู่: ส่งมอบรถ รับรถคืน ยกเลิก')}</li>
          <li>${T('ตอบข้อความ รีวิว และคำถามของลูกค้า')}</li>
          <li>${T('แก้รุ่นรถ ราคา และข้อมูลร้าน')}</li></ul></div>
        <div class="is-no"><b>${C.icon('close')} ${T('ระหว่างถูกระงับ')}</b><ul>
          <li>${T('ร้านไม่ขึ้นในผลค้นหา และเปิดหน้าร้านไม่ได้')}</li>
          <li>${T('ลูกค้าจองใหม่ไม่ได้')}</li>
          <li>${T('โฆษณาและโปรแกรมร้านแนะนำไม่แสดง')}</li></ul></div>
      </div>
      <p class="cn-muted">${contact.length ? T('ติดต่อทีมงาน: {contact}', { contact: contact.join(' · ') }) + ' · ' : ''}${T('ทีมงานเปิดร้านให้อีกครั้งเมื่อเรื่องนี้เรียบร้อย ทีมร้านได้รับแจ้งทางกระดิ่ง และเจ้าของร้านได้อีเมล')}</p>
    </div>`),
  });
}

/** shop: the suspended one of app.my_shops() (status 'suspended'). Put once, after the shell is drawn. */
export function suspendedBar(shop) {
  const top = document.querySelector('.gk-t-main > .gk-top');
  if (!top || document.querySelector('.cn-suspended')) return;
  const box = document.createElement('div');
  box.className = 'cn-suspended';
  top.after(box);
  C.alert(box, { tone: 'bad', icon: 'alert', look: 'banner', title: T('ร้านถูกระงับชั่วคราว'),
    body: `${T('ลูกค้าค้นหาและจองร้านใหม่ไม่ได้ การจองที่มีอยู่ยังดูแลได้ตามปกติ')} ${C.btn(T('ดูรายละเอียด'), { size: 'sm', variant: 'primary', attrs: 'data-susp-more' })}` });
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-susp-more]'); if (b) details(shop, b); });
}
