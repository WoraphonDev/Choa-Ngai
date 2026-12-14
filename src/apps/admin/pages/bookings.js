/* หลังบ้าน › การจอง — every shop's bookings: find one by its number, the traveller's email, phone or name (the rider's too),
   and (#/bookings/<ref>) one in full with its history, to help a traveller or a shop on the phone. Read only for now:
   cancelling or changing for someone is still done by the traveller or the shop. */
import * as C from '@gecko-ui-kit/components';
import { adm, satang, when, day, tagOf, BOOKING, pager, note } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';

const FILTERS = [['all', 'ทั้งหมด'], ['confirmed', 'รอรับรถ'], ['overdue', 'เลยเวลารับรถ'], ['overbooked', 'จองซ้อน'], ['picked_up', 'กำลังเช่า'], ['returned', 'คืนแล้ว'], ['cancelled', 'ยกเลิก'], ['no_show', 'ไม่มา']];
const EVENT = { created: 'จอง', cancelled: 'ยกเลิก', dates_changed: 'เปลี่ยนวัน', picked_up: 'ส่งมอบรถ', returned: 'คืนรถ', no_show: 'บันทึกว่าไม่มารับรถ',
  pms_sent: 'ส่งเข้า PMS ของร้าน', pms_conflict: 'จองซ้อน: PMS ไม่มีรถว่าง', conflict_settled: 'ร้านจัดการจองซ้อน', conflict_escalated: 'จองซ้อนเกินเวลา แจ้งลูกค้าแล้ว', moved: 'ลูกค้าย้ายไปร้านอื่น' };
const LICENCE = { th: 'ใบขับขี่รถจักรยานยนต์ไทย', idp: 'ใบขับขี่สากล (IDP) ประเภท A', none: '<b>ยังไม่มีใบขับขี่</b>' };
const ACTOR = { guest: 'ลูกค้า', shop: 'ร้าน', platform: 'เช่าง่าย', system: 'ระบบ' };

const rowHTML = (b) => `<a class="gk-card cn-adm__item cn-adm__link" href="#/bookings/${esc(b.refNo)}">
  <div class="cn-adm__row cn-adm__booking-head"><span><b>${esc(b.refNo)}</b> <small class="cn-muted">${esc(b.shop)}</small></span><span class="cn-adm__booking-tags">${b.pmsStatus === 'conflict' && b.status === 'confirmed'
    ? C.tag(b.overbookingEscalatedAt ? 'จองซ้อน เกินเวลา' : 'จองซ้อน', b.overbookingEscalatedAt ? 'bad' : 'warn') : ''}${tagOf(BOOKING, b.status)}</span></div>
  ${b.pmsStatus === 'conflict' && b.status === 'confirmed' ? `<div class="cn-adm__stats"><span>ร้านต้องจัดการก่อน <b>${when(b.overbookingDeadline)}</b></span>${b.shopPhone ? `<span>โทรร้าน ${esc(b.shopPhone)}</span>` : ''}</div>` : ''}
  <div class="cn-adm__stats"><span>${esc(b.rider ? `${b.rider} (จองโดย ${b.guest})` : b.guest || '—')}</span><span>${esc(b.email || '')}</span><span>${esc(b.phone || '')}</span></div>
  <div class="cn-adm__stats"><span>รับรถ <b>${when(b.pickAt)}</b></span><span>${b.rentalDays} วัน</span><span><b>${satang(b.totalAmount)}</b></span><span class="cn-muted">จองเมื่อ ${day(b.createdAt)}</span></div>
</a>`;

export const bookingsPage = {
  head: (sub, app, route) => ({ eyebrow: 'หลังบ้าน', title: 'การจองทุกร้าน', sub: route?.query?.get('shop') ? `เฉพาะร้าน ${esc(route.query.get('shop'))} · <a href="#/bookings">ดูทุกร้าน</a>` : 'ค้นด้วยหมายเลขการจอง อีเมล เบอร์โทร หรือชื่อลูกค้า (ชื่อผู้ขับขี่ก็ได้)' }),
  body: (sub, app, route) => `<div class="cn-prevbar cn-adm__bar">
      <form class="cn-adm__search" role="search"><input class="gk-input" type="search" name="q" value="${esc(route?.query?.get('q') || '')}" placeholder="เช่น 4495.577.808, leon@…, 0812345678" aria-label="ค้นหาการจอง"></form></div>
    <div class="cn-prevbar cn-adm__filters">${C.seg('status', FILTERS, route?.query?.get('status') || 'all', { size: 'sm' })}</div>
    <p class="cn-busy cn-busy--info" data-state hidden></p><div class="cn-adm__list" data-list></div>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`,
  mount(el, sub, app, route) {
    let q = route?.query?.get('q') || '', status = route?.query?.get('status') || 'all';
    const shop = route?.query?.get('shop') || '';
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => {
        const r = await adm(`/bookings?q=${encodeURIComponent(q)}&status=${status}${shop ? `&shop=${encodeURIComponent(shop)}` : ''}&offset=${offset}&limit=25`);
        return { rows: r.bookings, total: r.total };
      },
      draw: (rows, total) => { list.innerHTML = rows.map(rowHTML).join(''); say(rows.length ? `${total.toLocaleString('th-TH')} รายการ` : 'ไม่พบการจอง'); },
      onError: () => say('โหลดการจองไม่ได้ ลองใหม่อีกครั้ง'),
    });
    const form = el.querySelector('.cn-adm__search');
    form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); p.load(true); });
    form.q.addEventListener('search', () => { q = form.q.value.trim(); p.load(true); });
    C.bindSeg(el.querySelector('.cn-adm__filters'), (k, v) => { status = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    p.load(true);
  },
};

const kv = (rows) => `<dl class="cn-kv">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

export const bookingPage = {
  head: (sub, app, route) => ({ eyebrow: 'หลังบ้าน › การจอง', title: `การจอง ${esc(route?.params?.ref || '')}`, sub: '<a href="#/bookings">กลับไปค้นหา</a>' }),
  body: () => '<div data-booking><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el, sub, app, route) {
    const box = el.querySelector('[data-booking]');
    adm(`/bookings/${encodeURIComponent(route.params.ref)}`).then(({ booking: b, events, account }) => {
      const g = b.guest || {};
      box.innerHTML = `<div class="cn-pbk__status">${tagOf(BOOKING, b.status)}<span>จองเมื่อ ${when(b.createdAt)}</span></div>
      <div class="cn-adm__cols">
        <section class="gk-card"><h2 class="cn-h3">วันและรถ</h2>${kv([
          ['ร้าน', `<a href="${linkTo('customer', `search/${b.shopSlug}`)}" target="_blank" rel="noopener">${esc(b.shopName)}</a> · <a href="tel:${esc(b.shopPhone)}">${esc(b.shopPhone)}</a>`],
          ['รับรถ', when(b.pickAt)], ['คืนรถ', `${when(b.returnAt)} · ${b.rentalDays} วัน`],
          ...b.items.map((i) => ['รถ', `${i.quantity} × ${esc(i.modelName)} <small class="cn-muted">(${esc(i.planName)})</small>`]),
          ...b.addons.map((a) => ['บริการเสริม', `${esc(a.name)} · ${satang(a.lineAmount)}`]),
          b.deliveryAddress && ['ส่งรถที่', esc(b.deliveryAddress)], b.specialRequest && ['คำขอพิเศษ', esc(b.specialRequest)],
          b.status === 'cancelled' && ['ยกเลิกโดย', `${ACTOR[b.cancelledBy] || esc(b.cancelledBy || '—')} · ${when(b.cancelledAt)}${b.cancelReason ? ` · ${esc(b.cancelReason)}` : ''}`],
        ])}</section>
        <section class="gk-card"><h2 class="cn-h3">ลูกค้า</h2>${kv([
          g.riderFirstName && ['ผู้ขับขี่ (มารับรถ)', `<b>${esc(g.riderFirstName)} ${esc(g.riderLastName)}</b>`],
          [g.riderFirstName ? 'จองโดย' : 'ชื่อ', `${esc(g.firstName || '')} ${esc(g.lastName || '')}`],
          ['อีเมลในการจอง', g.email ? `<a href="mailto:${esc(g.email)}">${esc(g.email)}</a>` : '—'], ['โทร', g.phone ? `<a href="tel:${esc(g.phone)}">${esc(g.phone)}</a>` : '—'],
          ['ใบขับขี่', LICENCE[g.licenceType] || esc(g.licenceType || '—')], ['ประเทศ', esc(g.countryCode || '—')],
          account && ['บัญชีที่จอง', `${esc(account.displayName)} · ${esc(account.email || account.phone || '')}${account.closed ? ' · <b>ปิดบัญชีแล้ว</b>' : ''}`],
        ])}</section>
        <section class="gk-card"><h2 class="cn-h3">เงิน</h2>${kv([
          ['ค่าเช่า', satang(b.rentAmount)], b.addonsAmount && ['บริการเสริม', satang(b.addonsAmount)], b.discountAmount && ['ส่วนลด', `−${satang(b.discountAmount)}`],
          ['รวม', `<b>${satang(b.totalAmount)}</b>`], ['ชำระที่ร้าน', satang(b.payAtShopAmount)], ['มัดจำที่ร้าน', satang(b.depositAmount)],
          ['ค่าคอมมิชชัน', `${satang(b.commissionAmount)} (${Math.round(Number(b.commissionRate) * 100)}%)`],
          b.cancelFee != null && b.status === 'cancelled' && ['ค่ายกเลิก', satang(b.cancelFee)],
          b.freeCancelUntil && ['ยกเลิกฟรีถึง', when(b.freeCancelUntil)],
        ])}</section>
        <section class="gk-card"><h2 class="cn-h3">ประวัติ</h2><ol class="cn-adm__events">${events.map((e) => `<li><b>${EVENT[e.kind] || esc(e.kind)}</b> · ${ACTOR[e.actorType] || esc(e.actorType)}<small>${when(e.createdAt)}</small></li>`).join('')}</ol>
          ${b.review ? `<p class="cn-adm__note">${icon('star')}<span>รีวิว ${b.review.score}/10 ${b.review.status === 'hidden' ? '(ซ่อนอยู่)' : ''}${b.review.body ? ` · ${esc(b.review.body)}` : ''}</span></p>` : ''}</section>
      </div>`;
    }).catch((e) => { box.innerHTML = e.code === 'not_found' ? C.empty('search', 'ไม่พบการจองนี้', 'หมายเลขการจองอาจพิมพ์ผิด', '<a class="gk-btn" href="#/bookings">กลับไปค้นหา</a>') : note('โหลดการจองไม่ได้ ลองใหม่อีกครั้ง', 'warn'); });
  },
};
