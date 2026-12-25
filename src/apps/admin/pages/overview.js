/* หลังบ้าน › ภาพรวม — what needs the team today, each number a link to the list behind it, and the team's latest changes. */
import { adm, when, note } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const ACTION = { 'shop.contact_text_told': 'แจ้งร้านให้แก้ข้อความ', 'shop.signal_talk': 'คุยกับร้านเรื่องสัญญาณ', 'shop.signal_warn': 'เตือนร้าน', 'shop.badge_given': 'ให้ป้ายร้านแนะนำ', 'shop.badge_warned': 'เตือนเรื่องป้าย', 'shop.badge_cleared': 'ล้างคำเตือนเรื่องป้าย', 'shop.badge_ended': 'ถอดป้ายตามเกณฑ์', 'shop.badge_removed': 'ทีมงานถอดป้าย', 'shop.badge_allowed': 'ยกเลิกการถอดป้าย', 'booking.return_for_shop': 'กดคืนรถแทนร้าน', 'shop.suspend': 'ระงับร้าน', 'shop.reinstate': 'เปิดร้านอีกครั้ง', 'review.hide': 'ซ่อนรีวิว', 'review.show': 'แสดงรีวิวอีกครั้ง',
  'question.hide': 'ซ่อนคำถาม', 'question.show': 'แสดงคำถามอีกครั้ง', 'application.contacted': 'ติดต่อผู้สมัครแล้ว', 'application.approved': 'อนุมัติใบสมัคร',
  'application.rejected': 'ไม่อนุมัติใบสมัคร', 'application.new': 'ย้อนใบสมัครเป็นใหม่', 'application.archive': 'เอาใบสมัครออก (สแปม)',
  'shop.create': 'สร้างร้านจากใบสมัคร', 'shop.open': 'เปิดร้านใหม่', 'shop.return': 'ส่งร้านกลับให้แก้', 'shop.archive': 'ยกเลิกร้านที่ยังไม่เปิด',
  'shop.profile': 'ร้านแก้ข้อมูลร้าน', 'shop.request_open': 'ร้านส่งให้ทีมตรวจ', 'fleet.add': 'ร้านเพิ่มรุ่นรถ', 'fleet.remove': 'ร้านเอารุ่นรถออก', 'fleet.update': 'ร้านแก้รุ่นรถและราคา',
  'shop.details': 'ร้านแก้เบอร์ เวลา หรือมัดจำ', 'shop.change_request': 'ร้านขอแก้ชื่อหรือที่ตั้ง', 'shop.change_withdraw': 'ร้านยกเลิกคำขอแก้ข้อมูล',
  'shop.change_approve': 'อนุมัติการแก้ข้อมูลร้าน', 'shop.change_reject': 'ไม่อนุมัติการแก้ข้อมูลร้าน', 'photo.add': 'ร้านเพิ่มรูป', 'photo.remove': 'ร้านลบรูป',
  'photo.order': 'ร้านเรียงรูปใหม่', 'photo.hide': 'ซ่อนรูปร้าน',
  'application.document.view': 'เปิดดูเอกสารผู้สมัคร', 'booking.overbooking_escalated': 'จองซ้อนเกินเวลา แจ้งลูกค้าแล้ว',
  'booking.overbooking': 'ร้านจัดการจองซ้อน', 'booking.move': 'ลูกค้าย้ายการจองไปร้านอื่น', 'pms.connect': 'ร้านเชื่อมต่อ PMS', 'pms.disconnect': 'ร้านเลิกเชื่อมต่อ PMS', 'application.document.add': 'ผู้สมัครส่งเอกสาร', 'application.document.remove': 'ผู้สมัครเอาเอกสารออก' };
export const actionLabel = (a) => ACTION[a] || a;

const tile = (href, label, value, sub, warn) => `<a class="gk-card cn-adm__tile ${warn && value ? 'is-warn' : ''}" href="${href}">
  <small>${label}</small><b>${value.toLocaleString('th-TH')}</b><span>${sub}</span></a>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ภาพรวม', sub: 'สิ่งที่รอทีมงานวันนี้ กดตัวเลขเพื่อดูรายการ' }),
  body: () => `<div class="cn-adm__tiles" data-tiles><p class="cn-loading">กำลังโหลด…</p></div>
    <section class="gk-card cn-adm__recent"><h2 class="cn-h3">ทีมงานทำอะไรล่าสุด</h2><ul class="cn-adm__log" data-recent></ul>
      <a class="cn-adm__more" href="#/audit">ดูประวัติการแก้ไขทั้งหมด ${icon('arrowR')}</a></section>`,
  mount(el) {
    adm('/overview').then(({ counts: n, recent, lines: L = { overdueHours: 3, lowScore: 5, waitingDays: 2 } }) => {   // the lines from ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน
      el.querySelector('[data-tiles]').innerHTML = [
        tile('#/applications', 'ร้านที่สมัครใหม่', n.applicationsNew, 'รอทีมโทรกลับ', true),
        tile('#/shops?status=pending', 'ร้านใหม่รอเปิด', n.shopsToOpen, 'ร้านตั้งค่าเสร็จ ส่งให้ทีมตรวจแล้ว', true),
        tile('#/changes', 'คำขอแก้ข้อมูลร้าน', n.changesToReview, 'ร้านขอเปลี่ยนชื่อ ที่อยู่ หรือตำแหน่ง', true),
        tile('#/bookings?status=overbooked', 'จองซ้อนที่ร้านยังไม่จัดการ', n.overbooked, n.overbookedLate ? `<b>เกินเวลาแล้ว ${n.overbookedLate} รายการ</b> โทรหาร้าน` : 'PMS ของร้านไม่มีรถว่างให้', true),
        tile('#/bookings?status=overdue', `รับรถเลยเวลา ${L.overdueHours} ชม.`, n.pickupsOverdue, 'ร้านยังไม่กดส่งมอบรถ หรือลูกค้าไม่มา', true),
        tile('#/bookings?status=return_overdue', `ร้านยังไม่กดคืนรถเกิน ${L.returnDays ?? 3} วัน`, n.returnsOverdue ?? 0, 'โทรถามร้าน แล้วกดคืนรถแทนได้', true),
        tile('#/reviews', `รีวิวคะแนนต่ำกว่า ${L.lowScore}`, n.lowReviews, 'ใน 30 วัน ดูว่ามีปัญหาที่ร้านไหม', true),
        tile('#/questions?filter=open', `คำถามรอร้านตอบเกิน ${L.waitingDays} วัน`, n.questionsWaiting, 'ร้านอาจไม่ได้ดูหน้า "คำถาม"', true),
        tile('#/bookings', 'การจองใน 7 วัน', n.bookingsWeek, `ยกเลิก ${n.cancelledWeek.toLocaleString('th-TH')} · รับรถวันนี้ ${n.pickupsToday}`),
        tile('#/shops', 'ร้านที่เปิดอยู่', n.shopsActive, n.shopsSuspended ? `ระงับอยู่ ${n.shopsSuspended} ร้าน` : 'ไม่มีร้านที่ถูกระงับ'),
      ].join('');
      el.querySelector('[data-recent]').innerHTML = recent.length ? recent.map((a) => `<li><b>${esc(actionLabel(a.action))}</b>${a.shop ? ` · ${esc(a.shop)}` : ''}
        <small>${esc(a.actor || '—')} · ${when(a.createdAt)}${a.reason ? ` · ${esc(a.reason)}` : ''}</small></li>`).join('')
        : '<li class="cn-muted">ยังไม่มีการแก้ไขจากหลังบ้าน</li>';
    }).catch(() => { el.querySelector('[data-tiles]').innerHTML = note('โหลดภาพรวมไม่ได้ ลองใหม่อีกครั้ง', 'warn'); });
  },
};
