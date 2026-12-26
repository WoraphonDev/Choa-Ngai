/* หลังบ้าน › ประวัติการแก้ไข — sys.audit_log, searched (0059, docs/CONTENT-AUDIT.md A9 B, mockup output/design/close-shop-audit-search):
   filters on the left with how many each would give (ร้าน ใคร เรื่อง ช่วงเวลา รายการเสี่ยง), a search over what the rows say,
   the filters that are on as chips, and the rows by day, newest first. A row opens in place to its before and after.
   Narrow screens: the filters move into a drawer behind "ตัวกรอง". Opened with ?shop=<id> from a shop's page. */
import * as C from '@gecko-ui-kit/components';
import { drawer } from '@gecko-ui-kit/overlays';
import { adm, day, problem } from '../lib.js';
import { actionLabel } from './overview.js';
import { esc, icon } from '../../../ui.js';

const WHO = { team: 'ทีมงาน', shop: 'ร้าน', customer: 'ลูกค้า', system: 'ระบบ' };
const KIND = { booking: 'การจอง', fleet: 'รถ ราคา และวันว่าง', shop: 'ข้อมูลร้าน', commission: 'ค่าคอม', status: 'สถานะร้าน', money: 'บัญชีและเงิน',
  complaint: 'ร้องเรียนและลูกค้า', content: 'รีวิว คำถาม และเคล็ดลับ', application: 'ใบสมัคร', team: 'ทีมงานและตั้งค่า' };
const SINCE = { today: 'วันนี้', 7: '7 วัน', 30: '30 วัน', all: 'ทั้งหมด' };
const SOURCE = { 'api:admin': 'หลังบ้าน', 'api:partner': 'เว็บร้าน', 'api:customer': 'เว็บลูกค้า', 'api:me': 'บัญชีผู้ใช้', 'api:account': 'บัญชีผู้ใช้',
  'api:auth': 'เข้าสู่ระบบ', 'worker:pms': 'ระบบ PMS', 'worker:payments': 'ระบบ (รับชำระเงิน)', 'worker:shops': 'ระบบ (อัตโนมัติ)' };
/* what each action is called here; the rest fall back to the overview's names, then to the action itself */
const LABEL = {
  'booking.cancel': 'ยกเลิกการจอง', 'booking.change_dates': 'เปลี่ยนวันเช่า', 'booking.picked_up': 'ส่งมอบรถ', 'booking.returned': 'รับรถคืน',
  'booking.extension_accepted': 'ยืนยันเช่าต่อ', 'booking.extension_declined': 'ไม่รับเช่าต่อ', 'booking.extension_sold_out': 'กดยืนยันเช่าต่อแต่รถไม่พอ',
  'booking.no_show': 'ลูกค้าไม่มารับรถ', 'booking.paid_late': 'เงินเข้าหลังเวลารับรถ ต้องคืนเงิน', 'booking.note': 'บันทึกในการจอง', 'booking.chat_view': 'เปิดดูแชตการจอง',
  'inventory.update': 'แก้วันว่างหรือราคารายวัน', 'inventory.bulk': 'แก้วันว่างหลายวัน', 'long_stay.update': 'แก้ราคาเช่ายาว', 'bike.create': 'เพิ่มรถ',
  'pms.update': 'แก้การเชื่อมต่อ PMS', 'pms.launch_close': 'ตัดการเชื่อมต่อ PMS ทุกร้าน (ก่อนเปิดใช้จริง)', 'pms.launch_close_undo': 'ย้อนการตัดการเชื่อมต่อ PMS', 'package.create': 'สร้างแพ็กเกจ', 'package.update': 'แก้แพ็กเกจ', 'package.publish': 'เปิดแพ็กเกจ',
  'package.paused': 'พักแพ็กเกจ', 'package.withdrawn': 'ถอนแพ็กเกจ', 'tour.create': 'สร้างทริป', 'tour.update': 'แก้ทริป', 'tour.publish': 'ส่งทริปให้ตรวจ',
  'tour.published': 'เปิดทริป', 'tour.paused': 'พักทริป', 'tour.withdrawn': 'ถอนทริป', 'tour.departure_open': 'เปิดรอบทริป', 'tour.departure_close': 'ปิดรอบทริป',
  'tour_booking.cancel': 'ยกเลิกการจองทริป', 'tour_booking.attended': 'ลูกค้ามาร่วมทริป',
  'shop.hours': 'ร้านแก้เวลาเปิดปิด', 'shop.language': 'ร้านเปลี่ยนภาษา', 'shop.auto_reply': 'ร้านตั้งข้อความตอบอัตโนมัติ', 'shop.cancel_policy': 'ร้านแก้นโยบายยกเลิก',
  'shop.addon': 'ร้านแก้ของเสริม', 'shop.closure_add': 'ร้านเพิ่มวันหยุด', 'shop.note': 'บันทึกการติดต่อร้าน', 'shop.promote': 'ตั้งเป็นร้านแนะนำ',
  'shop.team_invite': 'ร้านชวนคนเข้าทีม', 'shop.team_invite_revoke': 'ร้านยกเลิกคำชวน', 'shop.team_join': 'เข้าร่วมทีมร้าน', 'shop.team_remove': 'ร้านเอาคนออกจากทีม',
  'shop.team_role': 'ร้านเปลี่ยนบทบาทในทีม', 'shop.commission': 'เปลี่ยนค่าคอม', 'shop.commission_launch': 'ปรับค่าคอมทุกร้านเป็น 0% (วันเปิดใช้จริง)', 'shop.commission_launch_undo': 'ย้อนการปรับค่าคอมวันเปิดใช้จริง', 'shop.commission_deal': 'ตั้งค่าคอมโปร', 'shop.commission_deal_cancel': 'ยกเลิกค่าคอมโปร',
  'shop.closing': 'หยุดรับจองเพื่อปิดร้าน', 'shop.closing_cancel': 'ยกเลิกการปิดร้าน', 'shop.close': 'ปิดร้านถาวร', 'shop.reopen': 'เปิดร้านที่ปิดแล้ว',
  'complaint.open': 'เปิดเรื่องร้องเรียน', 'complaint.update': 'แก้เรื่องร้องเรียน', 'complaint.close': 'ปิดเรื่องร้องเรียน', 'complaint.reopen': 'เปิดเรื่องร้องเรียนอีกครั้ง',
  'shop.sign_in_reset': 'ล้างวิธีเข้าเว็บร้าน', 'customer.block': 'บล็อกลูกค้า', 'customer.unblock': 'เลิกบล็อกลูกค้า', 'review.reply': 'ร้านตอบรีวิว', 'review.reply_removed': 'ร้านลบคำตอบรีวิว',
  'question.answer': 'ร้านตอบคำถาม', 'question.answer_removed': 'ร้านลบคำตอบ', 'tip.create': 'ร้านเขียนเคล็ดลับ', 'tip.publish': 'เปิดเคล็ดลับ',
  'tip.unpublish': 'ซ่อนเคล็ดลับ', 'tip.withdraw': 'ร้านถอนเคล็ดลับ', 'application.needs_fix': 'ส่งใบสมัครกลับให้แก้',
  'catalog.create': 'เพิ่มในรายการกลาง', 'catalog.update': 'แก้รายการกลาง', 'catalog.archive': 'เอาออกจากรายการกลาง', 'catalog.restore': 'คืนในรายการกลาง', 'catalog.photo': 'เปลี่ยนรูปปกจุดหมาย', 'catalog.photo_reset': 'กลับไปใช้รูปเริ่มต้นของจุดหมาย',
  'catalog.model_photo': 'เพิ่มหรือเปลี่ยนรูปรุ่นรถ', 'catalog.model_photo_remove': 'ลบรูปรุ่นรถ', 'catalog.model_photo_reset': 'กลับไปใช้รูปเริ่มต้นของรุ่นรถ',
  'setting.change': 'เปลี่ยนการตั้งค่า', 'staff.add': 'เพิ่มทีมงาน', 'staff.change': 'เปลี่ยนสิทธิ์ทีมงาน', 'staff.remove': 'เอาทีมงานออก',
  'staff.passkey_remove': 'ลบพาสคีย์ทีมงาน', 'staff.setup_made': 'สร้างรหัสตั้งค่าทีมงาน', 'staff.setup_reset': 'ล้างวิธีเข้าทีมงาน', 'staff.setup_used': 'ใช้รหัสตั้งค่า', 'staff.setup_failed': 'ใส่รหัสตั้งค่าผิดครบ',
  'staff.two_factor_on': 'เปิดยืนยันสองขั้น', 'staff.two_factor_off': 'ปิดยืนยันสองขั้น', 'user.closed': 'ปิดบัญชีผู้ใช้',
  'business.approve': 'อนุมัติบัญชีรับเงิน', 'business.reject': 'ส่งบัญชีรับเงินกลับให้แก้', 'business.book.view': 'เปิดดูสมุดบัญชีร้าน', 'business.vat.view': 'เปิดดูใบ ภ.พ.20 ของร้าน',
  'business.identity.save': 'ร้านส่งข้อมูลผู้ประกอบการ', 'business.vat.save': 'ร้านส่งทะเบียน VAT', 'business.payout.save': 'ร้านส่งบัญชีรับเงิน', 'business.vat.end': 'ร้านแจ้งว่าไม่ได้จด VAT แล้ว',
  'business.vat.recheck': 'ทะเบียน VAT ต้องตรวจใหม่', 'business.payout.recheck': 'บัญชีรับเงินต้องตรวจใหม่',
  'business.identity.approve': 'อนุมัติผู้ประกอบการ', 'business.identity.reject': 'ส่งข้อมูลผู้ประกอบการกลับให้แก้', 'business.vat.approve': 'อนุมัติทะเบียน VAT', 'business.vat.reject': 'ส่งทะเบียน VAT กลับให้แก้',
  'invoice.issue': 'ออกใบแจ้งหนี้', 'invoice.record_payment': 'บันทึกรับชำระ', 'charge_draft.create': 'ร่างค่าธรรมเนียม', 'charge_draft.void': 'ยกเลิกร่างค่าธรรมเนียม',
  'payment.refund_not_planned': 'ยังวางการคืนเงินไม่ได้', 'payment.refund_mismatch': 'ผลการคืนไม่ตรงกับที่ส่ง', 'payment.refund_conflict': 'ผลการคืนที่จบแล้วเปลี่ยนไป', 'payment.refund_unknown': 'คืนเงินแล้วไม่รู้ผล', 'payment.refund_not_ours': 'มีการคืนเงินที่ไม่ได้มาจากระบบ', 'payment.disputed': 'ลูกค้าโต้แย้งรายการกับธนาคาร', 'payment.sending_paused': 'พักการส่งเงินคืน',
  'payment.review': 'เงินเข้าแล้วรอคนตรวจ', 'payment.refund_planned': 'จดว่าต้องคืนเงินเต็มจำนวน', 'payment.link_refused': 'ผู้ให้บริการไม่รับคำขอสร้างลิงก์จ่ายเงิน', 'payment.doubtful': 'รายการจ่ายที่อ่านไม่ออก', 'payment.stuck': 'งานเงินทำซ้ำแล้วยังไม่สำเร็จ',
  'payment.message_unread': 'ผู้ให้บริการรับเงินแจ้งเรื่องที่อ่านไม่ออก', 'payment.message_differs': 'ผู้ให้บริการรับเงินแจ้งเรื่องเดิมไม่ตรงกัน',
};
const labelOf = (a) => LABEL[a] || (actionLabel(a) !== a ? actionLabel(a) : a);
const FIELD = { status: 'สถานะ', rate: 'อัตรา', reason: 'เหตุผล', startsOn: 'ตั้งแต่', endsOn: 'ถึง', closesOn: 'วันปิด', price: 'ราคา', units: 'จำนวนคัน',
  cancelFee: 'ค่ายกเลิก', who: 'ใครขอ', bookings: 'การจอง', cancelled: 'ยกเลิก', notified: 'แจ้งแล้ว', name: 'ชื่อ', phone: 'เบอร์', value: 'ค่า', returnAt: 'กำหนดคืน', days: 'จำนวนวัน',
  why: 'อ่านไม่ออกที่', mode: 'โหมด', bodySha256: 'แฮชของเนื้อหา', resourceStatus: 'สถานะที่แจ้ง', referenceId: 'เลขอ้างอิงของเรา', sourceId: 'เลขลิงก์',
  nameTh: 'ชื่อไทย', nameEn: 'ชื่ออังกฤษ', titleTh: 'หัวข้อไทย', titleEn: 'หัวข้ออังกฤษ', title: 'หัวข้อ', areaName: 'ย่าน', address: 'ที่อยู่', lat: 'ละติจูด', lng: 'ลองจิจูด', email: 'อีเมล', language: 'ภาษา',
  amount: 'ยอดเงิน', total: 'ยอดรวม', deposit: 'มัดจำ', depositPerBike: 'มัดจำต่อคัน', dueAt: 'กำหนดจ่าย', issuedOn: 'วันที่ออก', docNo: 'เลขเอกสาร', from: 'จาก', to: 'ถึง', pickAt: 'เวลารับ', openTime: 'เวลาเปิด', closeTime: 'เวลาปิด',
  role: 'บทบาท', model: 'รุ่นรถ', plate: 'ทะเบียน', kind: 'ชนิด', code: 'รหัส', note: 'บันทึก', remark: 'หมายเหตุ', services: 'บริการ', rules: 'กฎของร้าน', plans: 'แพ็กเกจราคา', week: 'เวลาแต่ละวัน', deals: 'ราคาเช่ายาว',
  risky: 'รายการเสี่ยง', hidden: 'ซ่อน', archived: 'เอาออก', active: 'เปิดใช้', on: 'เปิด', enabled: 'เปิดใช้', channel: 'ช่องทาง', event: 'เรื่อง', source: 'ที่มา', refNo: 'เลขการจอง', bookingRef: 'เลขการจอง', ref: 'เลขอ้างอิง',
  cannotSupply: 'จัดรถให้ไม่ได้', pmsStatus: 'สถานะ PMS', reviewNote: 'เหตุผลที่ส่งกลับ', decision: 'ผลการตรวจ', pinChecked: 'ตรวจ PIN', handover: 'บันทึกส่งมอบ', signInMethod: 'วิธีเข้าสู่ระบบ', twoFactor: 'ยืนยันสองขั้น', passkeys: 'จำนวน passkey',
  blocked: 'บล็อก', shops: 'จำนวนร้าน', settings: 'ค่าที่ตั้ง', width: 'กว้าง', height: 'สูง', photo: 'รูป', bid: 'ราคาต่อคลิก', dailyBudget: 'งบต่อวัน', minDays: 'จำนวนวันขั้นต่ำ', openRequested: 'ขอเปิดร้าน' };
const bkk = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
const hhmm = (iso) => new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const n = (x) => Number(x || 0).toLocaleString('th-TH');
const VALUE = { active: 'เปิดอยู่', suspended: 'ระงับ', pending: 'รอเปิด', closing: 'กำลังปิด', closed: 'ปิดแล้ว', confirmed: 'ยืนยันแล้ว', picked_up: 'รับรถแล้ว',
  returned: 'คืนรถแล้ว', cancelled: 'ยกเลิก', no_show: 'ไม่มารับรถ', awaiting_payment: 'รอจ่ายเงิน', payment_expired: 'หมดเวลาจ่าย', new: 'ใหม่', contacted: 'ติดต่อแล้ว', approved: 'อนุมัติ',
  rejected: 'ไม่อนุมัติ', needs_fix: 'ส่งกลับให้แก้', open: 'เปิด', hidden: 'ซ่อน', published: 'เผยแพร่', shown: 'แสดง' };
const show = (v) => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && VALUE[v]) return VALUE[v];
  if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่';
  if (typeof v === 'object') return JSON.stringify(v).replace(/[{}"]/g, '').replace(/,/g, ', ').replace(/:/g, ': ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return day(`${v}T12:00:00+07:00`);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) return `${day(v)} ${hhmm(v)}`;
  return String(v);
};
/* a shop's request to change its details keeps all of them as they were, and only what was asked for after: the rest did not change */
export const changesOf = (a) => [...new Set([...(/^shop\.change_(approve|reject)$/.test(a.action) ? [] : Object.keys(a.before || {})), ...Object.keys(a.after || {})])]
  .filter((k) => JSON.stringify(a.before?.[k] ?? null) !== JSON.stringify(a.after?.[k] ?? null));
/* the line next to the action: what it was about */
const summaryOf = (a) => {
  const bits = [];
  if (a.bookingRef) bits.push(`การจอง ${a.bookingRef}`);
  if (a.caseRef) bits.push(`เรื่อง ${a.caseRef}`);
  if (a.action === 'setting.change' && a.entityId) bits.push(a.entityId);   // which setting
  const k = changesOf(a)[0];
  if (k) bits.push(`${FIELD[k] || k}: ${a.before?.[k] !== undefined ? `${show(a.before[k])} → ` : ''}${show(a.after?.[k])}`);
  return bits.map(esc).join(' · ');
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ประวัติการแก้ไข', sub: 'ทุกการแก้จากหลังบ้านบันทึกพร้อมเหตุผล แก้หรือลบประวัติไม่ได้' }),
  body: () => `<div class="cn-aud">
    <label class="cn-aud__search">${icon('search')}<input class="gk-input" type="search" data-q maxlength="80" placeholder="ค้นในผลด้านล่าง: เลขการจอง เลขเรื่อง เหตุผล ชื่อคน" aria-label="ค้นในประวัติ"></label>
    <div class="cn-aud__grid"><aside class="gk-card cn-aud__facets" data-facets aria-label="ตัวกรอง"></aside>
      <div class="cn-aud__list"><div class="cn-aud__bar">${C.btn('ตัวกรอง', { size: 'sm', icon: 'filter', attrs: 'data-open-filters' })}<span class="cn-aud__chips" data-chips></span><small class="cn-muted" data-total></small></div>
        <p class="cn-busy cn-busy--info" data-state hidden></p><div data-list><p class="cn-loading">กำลังโหลด…</p></div>
        <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button></div></div></div>`,
  mount(el, sub, app, route) {
    const f = { who: new Set(), kinds: new Set(), shops: new Set(), since: '30', risky: false, q: '' };
    const names = {};   // shop id → name, for chips of shops that drop out of the top list
    const qs = route?.query;
    if (qs?.get('shop')) { f.shops.add(qs.get('shop')); f.since = 'all'; }
    if (qs?.get('who') && WHO[qs.get('who')]) f.who.add(qs.get('who'));
    if (qs?.get('q')) f.q = qs.get('q').slice(0, 80);
    el.querySelector('[data-q]').value = f.q;
    let rows = [], total = 0, facets = null, open = new Set(), seq = 0, gone = false, picking = false, found = [];
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]'), more = el.querySelector('[data-more]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const query = (offset) => {
      const p = new URLSearchParams({ since: f.since, limit: '50', offset: String(offset) });
      if (f.who.size) p.set('who', [...f.who].join(','));
      if (f.kinds.size) p.set('kinds', [...f.kinds].join(','));
      if (f.shops.size) p.set('shops', [...f.shops].join(','));
      if (f.risky) p.set('risky', '1');
      if (f.q) p.set('q', f.q);
      return p.toString();
    };
    const count = () => f.who.size + f.kinds.size + f.shops.size + (f.since !== 'all' ? 1 : 0) + (f.risky ? 1 : 0);

    /* ---------- the filters (the left column, or the drawer) ---------- */
    const box = (group, key, label, num, on) => `<label class="cn-aud__opt">${C.chk(on, label, `data-f="${group}" data-k="${esc(key)}"`)}<span>${esc(label)}</span><span class="cn-aud__n">${num === '' ? '' : n(num)}</span></label>`;
    const facetsHTML = () => {
      const x = facets || { who: {}, kinds: {}, since: {}, risky: 0, shops: [] };
      x.shops.forEach((s) => { names[s.id] = s.name; });
      const shopRows = x.shops.map((s) => box('shops', s.id, s.name, s.n, f.shops.has(s.id)));
      for (const id of f.shops) if (!x.shops.some((s) => s.id === id)) shopRows.push(box('shops', id, names[id] || 'ร้านที่เลือก', 0, true));
      return `<div class="cn-aud__facet"><b>ร้าน</b>${shopRows.join('')}
          ${picking ? `<div class="cn-aud__pick"><input class="gk-input" data-shop-q maxlength="80" placeholder="ชื่อร้าน" aria-label="ค้นร้าน">
            <div data-shop-found>${found.map((s) => `<button type="button" data-pick="${esc(s.id)}" data-name="${esc(s.nameTh)}">${esc(s.nameTh)}<small>${esc(s.city || '')}</small></button>`).join('')}</div></div>`
          : `<button type="button" class="cn-aud__other" data-other>+ ร้านอื่น</button>`}</div>
        <div class="cn-aud__facet"><b>ใคร</b>${Object.entries(WHO).map(([k, l]) => box('who', k, l, x.who[k] || 0, f.who.has(k))).join('')}</div>
        <div class="cn-aud__facet"><b>เรื่อง</b>${Object.entries(KIND).filter(([k]) => x.kinds[k] || f.kinds.has(k)).map(([k, l]) => box('kinds', k, l, x.kinds[k] || 0, f.kinds.has(k))).join('') || '<small class="cn-muted">ไม่มี</small>'}</div>
        <div class="cn-aud__facet"><b>ช่วงเวลา</b>${['today', '7', '30'].map((k) => box('since', k, SINCE[k], x.since[k] ?? '', f.since === k)).join('')}</div>
        <div class="cn-aud__facet"><b>อื่นๆ</b>${box('risky', '1', 'เฉพาะรายการเสี่ยง', x.risky, f.risky)}</div>
        ${count() ? C.btn('ล้างตัวกรอง', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-clear' }) : ''}`;
    };
    const roots = () => [el.querySelector('[data-facets]'), document.querySelector('.cn-aud__drawer')].filter(Boolean);
    const drawFacets = () => roots().forEach((r) => { const keep = r.querySelector('[data-shop-q]')?.value; r.innerHTML = facetsHTML(); if (keep !== undefined && r.querySelector('[data-shop-q]')) r.querySelector('[data-shop-q]').value = keep; });
    const toggle = (group, key) => {
      if (group === 'since') f.since = f.since === key ? 'all' : key;
      else if (group === 'risky') f.risky = !f.risky;
      else if (f[group].has(key)) f[group].delete(key); else f[group].add(key);
      load(true);
    };
    let shopTimer;
    const onFacets = (r) => {
      /* capture: in the drawer the kit binds its own checks (bindAll); the filters draw them again from the answer */
      r.addEventListener('click', (e) => {
        const c = e.target.closest('[data-f]'); const lab = !c && e.target.closest('.cn-aud__opt');
        const chk = c || lab?.querySelector('[data-f]');
        if (chk) { e.preventDefault(); e.stopPropagation(); toggle(chk.dataset.f, chk.dataset.k); return; }
        if (e.target.closest('[data-clear]')) { f.who.clear(); f.kinds.clear(); f.shops.clear(); f.since = 'all'; f.risky = false; load(true); return; }
        if (e.target.closest('[data-other]')) { picking = true; found = []; drawFacets(); r.querySelector('[data-shop-q]')?.focus(); return; }
        const p = e.target.closest('[data-pick]');
        if (p) { names[p.dataset.pick] = p.dataset.name; f.shops.add(p.dataset.pick); picking = false; load(true); }
      }, true);
      r.addEventListener('input', (e) => {
        if (!e.target.matches('[data-shop-q]')) return;
        clearTimeout(shopTimer);
        const v = e.target.value.trim();
        shopTimer = setTimeout(async () => {
          found = v.length < 1 ? [] : (await adm(`/shops?q=${encodeURIComponent(v)}&limit=6`).catch(() => ({ shops: [] }))).shops || [];
          roots().forEach((x) => { const d = x.querySelector('[data-shop-found]'); if (d) d.innerHTML = found.map((s) => `<button type="button" data-pick="${esc(s.id)}" data-name="${esc(s.nameTh)}">${esc(s.nameTh)}<small>${esc(s.city || '')}</small></button>`).join('') || '<small class="cn-muted">ไม่พบร้าน</small>'; });
        }, 250);
      });
      r.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.matches('[data-shop-q]')) { picking = false; drawFacets(); } });
    };
    onFacets(el.querySelector('[data-facets]'));
    el.querySelector('[data-open-filters]').addEventListener('click', () => drawer({
      title: 'ตัวกรอง', sub: 'เลือกแล้วผลด้านหลังเปลี่ยนทันที', body: C.raw(`<div class="cn-aud__drawer">${facetsHTML()}</div>`),
      onMount: (d) => onFacets(d.querySelector('.cn-aud__drawer')),
    }));

    /* ---------- the chips, and the rows by day ---------- */
    const chip = (label, group, key) => `<span class="cn-aud__chip">${esc(label)}<button type="button" data-unchip="${group}" data-k="${esc(key)}" aria-label="เอาตัวกรอง ${esc(label)} ออก">×</button></span>`;
    const drawChips = () => {
      const c = [...[...f.shops].map((id) => chip(`ร้าน: ${names[id] || 'ร้านที่เลือก'}`, 'shops', id)), ...[...f.who].map((k) => chip(WHO[k], 'who', k)),
        ...[...f.kinds].map((k) => chip(KIND[k], 'kinds', k)), ...(f.since !== 'all' ? [chip(SINCE[f.since], 'since', f.since)] : []), ...(f.risky ? [chip('รายการเสี่ยง', 'risky', '1')] : [])];
      el.querySelector('[data-chips]').innerHTML = c.join('');
      el.querySelector('[data-open-filters]').querySelector('span:last-child').textContent = count() ? `ตัวกรอง · ${count()}` : 'ตัวกรอง';
      el.querySelector('[data-total]').textContent = `${n(total)} รายการ`;
    };
    el.querySelector('[data-chips]').addEventListener('click', (e) => { const b = e.target.closest('[data-unchip]'); if (b) toggle(b.dataset.unchip, b.dataset.k); });

    const today = bkk(new Date()), yesterday = bkk(new Date(Date.now() - 864e5));
    const dayHead = (d) => `${d === today ? 'วันนี้ · ' : d === yesterday ? 'เมื่อวาน · ' : ''}${day(`${d}T12:00:00+07:00`)}`;
    const detail = (a) => {
      const keys = changesOf(a);
      return `<div class="cn-aud__open">${keys.length ? `<div class="cn-aud__ba" role="table"><b role="columnheader">ช่อง</b><b role="columnheader">ก่อน</b><b role="columnheader">หลัง</b>
          ${keys.map((k) => `<span>${esc(FIELD[k] || k)}</span><s>${esc(show(a.before?.[k]))}</s><ins>${esc(show(a.after?.[k]))}</ins>`).join('')}</div>` : '<small class="cn-muted">ไม่มีค่าก่อนและหลังในรายการนี้</small>'}
        <small class="cn-muted">${esc(a.action)} · ${esc(a.entityType || '')}${a.entityId ? ` · ${esc(a.entityId)}` : ''} · ${hhmm(a.createdAt)} ${day(a.createdAt)}</small>
        <div class="cn-aud__acts">${a.shopId ? `<a class="gk-btn gk-btn--sm" href="#/shops/${esc(a.shopId)}">${icon('store')}<span>เปิดหน้าร้าน</span></a>` : ''}
          ${a.bookingRef ? `<a class="gk-btn gk-btn--sm" href="#/bookings/${esc(a.bookingRef)}">${icon('calendar')}<span>เปิดการจอง</span></a>` : ''}
          ${a.shopId && !(f.shops.size === 1 && f.shops.has(a.shopId)) ? C.btn('ประวัติของร้านนี้เท่านั้น', { size: 'sm', variant: 'ghost', attrs: `data-only="${esc(a.shopId)}" data-name="${esc(a.shop || '')}"` }) : ''}</div></div>`;
    };
    const rowHTML = (a) => {
      const on = open.has(a.id), sum = summaryOf(a), shop = f.shops.size === 1 ? '' : a.shop;
      return `<div class="cn-aud__row ${a.who === 'team' ? 'is-team' : ''} ${on ? 'is-open' : ''}" data-row="${a.id}">
        <button type="button" class="cn-aud__head" aria-expanded="${on}"><time>${hhmm(a.createdAt)}</time>
          <span><b>${esc(labelOf(a.action))}</b>${a.risk === 'risky' ? ` ${C.tag('เสี่ยง', 'warn')}` : ''}${shop ? ` · ${esc(shop)}` : ''}${sum ? ` · ${sum}` : ''}
          <small>${esc(a.actor || (a.who === 'system' ? 'ระบบ' : '—'))} · ${esc(SOURCE[a.programName] || a.programName || '')}${a.reason ? ` · "${esc(a.reason)}"` : ''}</small></span>
          ${icon(on ? 'down' : 'chevR')}</button>${on ? detail(a) : ''}</div>`;
    };
    const drawRows = () => {
      let last = '', html = '';
      for (const a of rows) { const d = bkk(a.createdAt); if (d !== last) { html += `<h3 class="cn-aud__day">${dayHead(d)}</h3>`; last = d; } html += rowHTML(a); }
      list.innerHTML = html;
      more.hidden = rows.length >= total;
      say(rows.length ? '' : f.q || count() ? 'ไม่พบรายการตามตัวกรองนี้ ลองเอาตัวกรองบางอันออก' : 'ยังไม่มีประวัติ');
    };
    list.addEventListener('click', (e) => {
      const only = e.target.closest('[data-only]');
      if (only) { names[only.dataset.only] = only.dataset.name; f.shops.clear(); f.shops.add(only.dataset.only); load(true); return; }
      const h = e.target.closest('.cn-aud__head'); if (!h) return;
      const row = h.closest('[data-row]'), id = Number(row.dataset.row), a = rows.find((x) => x.id === id);
      if (open.has(id)) open.delete(id); else open.add(id);
      row.outerHTML = rowHTML(a);
    });

    async function load(fresh) {
      const my = ++seq;
      if (fresh) { open = new Set(); more.hidden = true; }
      try {
        const r = await adm(`/audit?${query(fresh ? 0 : rows.length)}`);
        if (gone || my !== seq) return;
        rows = fresh ? r.entries : [...rows, ...r.entries]; total = r.total; facets = r.facets;
        drawRows(); drawFacets(); drawChips();
      } catch (x) { if (!gone && my === seq) say(`โหลดประวัติไม่ได้ ${problem(x)}`); }
    }
    let qTimer;
    el.querySelector('[data-q]').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { f.q = e.target.value.trim(); load(true); }, 300); });
    more.addEventListener('click', () => load(false));
    drawFacets(); load(true);
    return () => { gone = true; };
  },
};
