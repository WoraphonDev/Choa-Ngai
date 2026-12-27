/* The red bar a suspended shop sees on every page of its site (/partner/), under the top bar: one line, and
   "ดูรายละเอียด" opens a window over the page (a sheet on phones) with when and why, as the team typed it when
   suspending in the back office (0039 app.my_shops: suspendedAt, suspendedReason), what the shop can still do and what
   stops. The shop keeps its whole site: bookings it already has go on as usual. Opened again by the team only. */
import * as C from '@gecko-ui-kit/components';
import { store } from '../../store.js';
import { modal } from '@gecko-ui-kit/overlays';
import { COMPANY } from '../../config.js';
import { T } from '../../i18n.js';
import { esc, LOCALE } from '../../ui.js';

const when = (iso) => new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });

function details(shop, anchor) {
  const contactHTML = [COMPANY.email && `<a href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a>`, COMPANY.phone && `<a href="tel:${esc(COMPANY.phone.replace(/\s/g, ''))}">${esc(COMPANY.phone)}</a>`].filter(Boolean);
  modal({
    anchor,
    title: T('ร้านถูกระงับชั่วคราว'),
    sub: shop.suspendedAt ? T('ตั้งแต่ {when}', { when: when(shop.suspendedAt) }) : '',
    body: C.raw(`<div class="cn-susp">
      ${shop.suspendedReason ? `<p class="cn-susp__why"><small>${T('เหตุผลจากทีมงาน')}</small>${esc(shop.suspendedReason)}</p>` : ''}
      <div class="cn-susp__lists">
        <div class="is-ok"><b>${C.icon('check')} ${T('ยังทำได้ตามปกติ')}</b><ul>
          <li>${T('ดูแลการจองที่มีอยู่: ส่งมอบรถ รับรถคืน แจ้งเมื่อจัดรถให้ไม่ได้')}</li>
          <li>${T('ตอบข้อความ รีวิว และคำถามของลูกค้า')}</li>
          <li>${T('แก้รุ่นรถ ราคา และข้อมูลร้าน')}</li></ul></div>
        <div class="is-no"><b>${C.icon('close')} ${T('ระหว่างถูกระงับ')}</b><ul>
          <li>${T('ร้านไม่ขึ้นในผลค้นหา และเปิดหน้าร้านไม่ได้')}</li>
          <li>${T('ลูกค้าจองใหม่ไม่ได้')}</li>
          <li>${T('โฆษณาและป้ายร้านแนะนำไม่แสดง')}</li></ul></div>
      </div>
      <p class="cn-muted">${contactHTML.length ? T('ติดต่อทีมงาน: {contact}', { contact: contactHTML.join(' · ') }) + ' · ' : ''}${T('ทีมงานเปิดร้านให้อีกครั้งเมื่อเรื่องนี้เรียบร้อย ทีมร้านได้รับแจ้งทางกระดิ่ง และเจ้าของร้านได้อีเมล')}</p>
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

/* ปิดร้านถาวร (0059): a shop the team is closing (status 'closing': no new bookings, it closes by itself after the
   last one on closesOn) or has closed sees an orange bar the same way, with the reason and what it can still do */
const onDay = (iso) => new Date(`${iso}T12:00:00+07:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

/* a closed shop's bikes rented at the counter that are not back yet (0160): the one thing it still has to do */
const outAtCounter = () => store.walkIns().filter((w) => w.status === 'out').reduce((n, w) => n + w.open, 0);

function closingDetails(shop, anchor) {
  const closing = shop.status === 'closing', out = closing ? 0 : outAtCounter();
  const contactHTML = [COMPANY.email && `<a href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a>`, COMPANY.phone && `<a href="tel:${esc(COMPANY.phone.replace(/\s/g, ''))}">${esc(COMPANY.phone)}</a>`].filter(Boolean);
  modal({
    anchor,
    title: closing ? T('ร้านกำลังปิด') : T('ร้านปิดแล้ว'),
    sub: closing ? T('ปิดวันที่ {day} หลังคืนรถคันสุดท้าย', { day: onDay(shop.closesOn) }) : shop.closedAt ? T('ตั้งแต่ {when}', { when: when(shop.closedAt) }) : '',
    body: C.raw(`<div class="cn-susp">
      ${shop.closeReason ? `<p class="cn-susp__why"><small>${T('เหตุผลจากทีมงาน')}</small>${esc(shop.closeReason)}</p>` : ''}
      <div class="cn-susp__lists">
        <div class="is-ok"><b>${C.icon('check')} ${T('ยังทำได้')}</b><ul>
          ${closing ? `<li>${T('ดูแลการจองที่มีอยู่: ส่งมอบรถ รับรถคืน แจ้งเมื่อจัดรถให้ไม่ได้')}</li><li>${T('ตอบข้อความของลูกค้าที่จองไว้')}</li>` : ''}
          ${out ? `<li><a href="#/calendar" data-close>${T('รับคืนรถเช่าหน้าร้านที่ยังไม่กลับ {n} คัน ในปฏิทินรถ', { n: Number(out) })}</a></li>` : ''}
          <li>${T('ดูการจองเก่าและรายงาน')}</li></ul></div>
        <div class="is-no"><b>${C.icon('close')} ${closing ? T('ระหว่างกำลังปิด') : T('หลังปิดร้าน')}</b><ul>
          <li>${T('ร้านไม่ขึ้นในผลค้นหา และเปิดหน้าร้านไม่ได้')}</li>
          <li>${T('ลูกค้าจองใหม่ไม่ได้')}</li>
          ${closing ? `<li>${T('ถ้าการจองที่เหลือถูกยกเลิกหมด ร้านปิดเร็วขึ้น')}</li>` : ''}</ul></div>
      </div>
      <p class="cn-muted">${contactHTML.length ? T('ติดต่อทีมงาน: {contact}', { contact: contactHTML.join(' · ') }) + ' · ' : ''}${T('อยากให้ร้านเปิดต่อ ติดต่อทีมงานได้ ทีมงานยกเลิกการปิดหรือเปิดร้านให้อีกครั้งได้')}</p>
    </div>`),
  });
}

/** shop: one of app.my_shops() whose status is 'closing' or 'closed'. Put once, after the shell is drawn. */
export function closingBar(shop) {
  const top = document.querySelector('.gk-t-main > .gk-top');
  if (!top || document.querySelector('.cn-suspended')) return;
  const box = document.createElement('div');
  box.className = 'cn-suspended';
  top.after(box);
  const closing = shop.status === 'closing';
  let said = -1;
  const draw = () => {   // again when a bike comes back
    const out = closing ? 0 : outAtCounter(); if (out === said) return; said = out;
    box.replaceChildren();
    C.alert(box, { tone: closing ? 'warn' : 'bad', icon: 'lock', look: 'banner',
    title: closing ? T('ร้านกำลังปิด · {day}', { day: onDay(shop.closesOn) }) : T('ร้านปิดแล้ว'),
    body: `${closing ? T('ไม่รับจองใหม่แล้ว การจองที่มีอยู่ดูแลได้ตามปกติจนคืนรถคันสุดท้าย') : out ? T('ร้านไม่อยู่ในผลค้นหาและรับจองไม่ได้ ยังมีรถเช่าหน้าร้านไม่กลับ {n} คัน กดรับคืนได้ในปฏิทินรถ', { n: Number(out) }) : T('ร้านไม่อยู่ในผลค้นหาและรับจองไม่ได้ ยังดูการจองเก่าและรายงานได้')} ${C.btn(T('ดูรายละเอียด'), { size: 'sm', variant: 'primary', attrs: 'data-susp-more' })}` });
  };
  draw(); store.on(draw);
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-susp-more]'); if (b) closingDetails(shop, b); });
}
