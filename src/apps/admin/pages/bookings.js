/* หลังบ้าน › การจอง — every shop's bookings: find one by its number, the traveller's email, phone or name (the rider's too),
   and (#/bookings/<ref>) one in full with its history, to help a traveller or a shop on the phone.
   The side column จัดการการจอง (0057, server/admin/booking-actions.js, mockup A4 B): set a no-show once the pick-up time
   has passed, record the return for a shop that forgot (0087), cancel for the traveller or the shop, and look at their chat with a reason. Each opens in place in the
   column; the chat opens in a drawer. Since 0093 also: take a no-show back, move the booking when the shop has no bike, and
   close one nobody recorded anything of. บันทึกทีมงาน: notes the traveller and the shop never see. The history mixes the
   booking's events with the team's notes and looks at the chat (orange). Money is not moved here: what was paid online
   goes back on คืนเงินและโอนให้ร้าน (booking-money.js). */
import * as C from '@gecko-ui-kit/components';
import { toast, drawer } from '@gecko-ui-kit/overlays';
import { adm, satang, when, day, tagOf, BOOKING, pager, note } from '../lib.js';
import { REASONS } from './refunds.js';
import { moneyIn } from '../money-in-booking.js';
import { linkTo } from '../../shell.js';
import { BRAND, esc, icon } from '../../../ui.js';
import { openCustomer } from './customers.js';
import { errorText } from '../../../error-words.js';

const FILTERS = [['all', 'ทั้งหมด'], ['awaiting_payment', 'รอจ่าย'], ['payment_expired', 'หมดเวลาจ่าย'], ['confirmed', 'รอรับรถ'], ['overdue', 'เลยเวลารับรถ'], ['overbooked', 'ร้านไม่มีรถให้'], ['picked_up', 'กำลังเช่า'], ['return_overdue', 'เลยวันคืน ร้านไม่บันทึก'], ['returned', 'คืนแล้ว'], ['cancelled', 'ยกเลิก'], ['no_show', 'ไม่มา']];
/* how a request for more days stands (0099) */
const EXT = { waiting: 'รอร้านตอบ', accepted: 'ร้านยืนยัน', declined: 'ร้านไม่รับ', sold_out: 'รถไม่พอตอนร้านยืนยัน', withdrawn: 'ลูกค้าถอน', expired: 'ร้านไม่ตอบจนถึงเวลาคืน', closed: 'คืนรถก่อน' };
const EVENT = { part_added: 'จ่ายค่าจองวันที่ต่อแล้ว', part_removed: 'ยกเลิกวันที่ต่อ', extension_asked: 'ขอเช่าต่อ', extension_ended: 'คำขอเช่าต่อ', created: 'จอง', payment_confirmed: 'จ่ายค่าจองแล้ว ยืนยันการจอง', payment_expired: 'หมดเวลาจ่าย ปล่อยรถ', cancelled: 'ยกเลิก', dates_changed: 'เปลี่ยนวัน', picked_up: 'ส่งมอบรถ', returned: 'คืนรถ', no_show: 'บันทึกว่าไม่มารับรถ',
  pms_sent: 'ส่งเข้า PMS ของร้าน', pms_conflict: 'จองซ้อน: PMS ไม่มีรถว่าง', conflict_settled: 'ร้านจัดการจองซ้อน', conflict_escalated: 'จองซ้อนเกินเวลา แจ้งลูกค้าแล้ว', moved: 'ย้ายไปร้านอื่น', cannot_supply: 'ร้านแจ้งว่าจัดรถให้ไม่ได้', no_show_undone: 'แก้ไม่มารับ กลับเป็นยืนยันแล้ว' };
const LICENCE = { th: 'ใบขับขี่รถจักรยานยนต์ไทย', idp: 'ใบขับขี่สากล (IDP) ประเภท A', none: '<b>ยังไม่มีใบขับขี่</b>' };
const ACTOR = { guest: 'ลูกค้า', shop: 'ร้าน', platform: BRAND, system: 'ระบบ' };

/* whole days past the return time while the shop has not recorded the return (0087) */
const lateDays = (b) => (['picked_up', 'confirmed'].includes(b.status) ? Math.floor((Date.now() - new Date(b.returnAt)) / 864e5) : 0);

const rowHTML = (b) => `<a class="gk-card cn-adm__item cn-adm__link" href="#/bookings/${esc(b.refNo)}">
  <div class="cn-adm__row cn-adm__booking-head"><span><b>${esc(b.refNo)}</b> <small class="cn-muted">${esc(b.shop)}${b.partOf ? ` · วันที่ต่อของ ${esc(b.partOf)}` : ''}</small></span><span class="cn-adm__booking-tags">${b.pmsStatus === 'conflict' && b.status === 'confirmed'
    ? C.tag(b.cannotSupplyAt ? 'ร้านจัดรถให้ไม่ได้' : b.overbookingEscalatedAt ? 'จองซ้อน เกินเวลา' : 'จองซ้อน', b.overbookingEscalatedAt ? 'bad' : 'warn') : ''}${tagOf(BOOKING, b.status)}</span></div>
  ${b.pmsStatus === 'conflict' && b.status === 'confirmed' ? `<div class="cn-adm__stats"><span>${b.cannotSupplyAt ? `ลูกค้าต้องเลือกก่อน <b>${when(b.pickAt)}</b>` : `ร้านต้องจัดการก่อน <b>${when(b.overbookingDeadline)}</b>`}</span>${b.shopPhone ? `<span>โทรร้าน ${esc(b.shopPhone)}</span>` : ''}</div>` : ''}
  ${lateDays(b) >= 1 ? `<div class="cn-adm__stats"><span>กำหนดคืน <b>${when(b.returnAt)}</b> เลยมา ${lateDays(b)} วัน</span>${b.shopPhone ? `<span>โทรร้าน ${esc(b.shopPhone)}</span>` : ''}</div>` : ''}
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
const WHO = [['guest', 'ลูกค้าขอ'], ['shop', 'ร้านขอ'], ['team', 'ทีมงานตัดสิน']];
/* the cancel reasons the server sent ({ code, name, audiences } in order): those the side asking may give */
const reasonsFor = (reasons = [], who) => reasons.filter((r) => !r.audiences || r.audiences.includes(who)).map((r) => [r.code, r.name]);
/* a booking the API cancelled by itself keeps a code (routes/booking-payment-webhook.js) */
const BY_ITSELF = { checkout_expired: 'หมดเวลาชำระเงิน', payment_received_after_pickup: 'เงินเข้าหลังเวลารับรถ ต้องคืนเงินลูกค้า' };
const WHO_TEXT = { guest: 'ตามที่ลูกค้าขอ', shop: 'ตามที่ร้านขอ', team: 'ทีมงานตัดสิน' };
const SAY = { not_cancellable: 'การจองนี้ยกเลิกไม่ได้แล้ว (สถานะเปลี่ยนไป) โหลดหน้าใหม่', wrong_status: 'สถานะของการจองเปลี่ยนไปแล้ว โหลดหน้าใหม่',
  pickup_time_not_reached: 'ยังไม่ครบเวลาที่กดไม่มารับได้', sold_out: 'รถไม่ว่างครบทุกวันแล้ว ยังไม่ได้เปลี่ยนอะไร', not_overbooked: 'การจองนี้ลูกค้าหรือร้านจัดการไปแล้ว โหลดหน้าใหม่', return_time_not_reached: 'ยังไม่เลยเวลาคืนรถ', reauth_cancelled: 'ยังไม่ได้ยืนยันตัว จึงยังไม่ได้บันทึก', not_found: 'ไม่พบการจองนี้' };
const problem = (e) => SAY[e.code] || (e.body?.issues ? 'ข้อมูลบางช่องไม่ครบ' : errorText(e) || 'บันทึกไม่สำเร็จ ลองอีกครั้ง');

/* one line of the history: an event (who did it, and the team's reason) or a team note / look at the chat */
const eventLine = (e) => {
  const a = e.after || {};
  const byTeam = e.actorType === 'platform';
  const what = `${byTeam && e.kind === 'returned' ? 'กดคืนรถแทนร้าน' : EVENT[e.kind] || esc(e.kind)}${e.kind === 'extension_ended' ? `: ${EXT[a.status] || esc(a.status)}` : ''}${e.kind.startsWith('part_') && a.ref ? ` ${esc(a.ref)}` : ''}${/^(extension|part)_/.test(e.kind) && a.days ? ` ${Number(a.days)} วัน` : ''}${byTeam && a.who ? ` · ${WHO_TEXT[a.who] || ''}` : ''}${(byTeam || e.kind === 'cannot_supply') && a.reason ? ` · ${esc(a.reason)}` : ''}${a.movedTo ? ` · การจองใหม่ ${esc(a.movedTo)}` : ''}${a.how === 'not_answered' ? ' · ลูกค้าไม่ได้เลือกจนถึงเวลารับรถ' : ''}${a.handover === 'not_recorded' ? ' · ไม่ได้บันทึกเลขไมล์ น้ำมัน และมัดจำ' : ''}${a.waived ? ` · ยกเว้นค่ายกเลิก ${satang(a.waived)} (${esc(a.waiveReason || '')})` : ''}`;
  return { at: e.createdAt, team: byTeam, html: `${what}<small>${byTeam && e.staff ? `${esc(e.staff)} (ทีมงาน)` : ACTOR[e.actorType] || esc(e.actorType)} · ${when(e.createdAt)}</small>` };
};
const noteLine = (n) => ({ at: n.createdAt, team: true,
  html: `${n.kind === 'chat_view' ? `เปิดดูแชต · เหตุผล: ${esc(n.body)}` : `บันทึก: ${esc(n.body)}`}<small>${esc(n.staff)} (ทีมงาน) · ${when(n.createdAt)}</small>` });
/* new dates with a lower booking fee, taken without the difference (0114): the shop has no such line */
const keptLine = (k) => ({ at: k.createdAt, team: false, html: `เลื่อนวันโดยไม่รับส่วนต่างค่าจอง ${satang(k.keptAmount)}<small>${when(k.pickWas)} – ${when(k.returnWas)} → ${when(k.pickAt)} – ${when(k.returnAt)} · จ่ายแล้ว ${satang(k.paidAmount)} คงเดิม · ค่าจองของวันใหม่ ${satang(k.feeAmount)} · ลูกค้าเลือกเอง ร้านไม่เห็น · ${when(k.createdAt)}</small>` });
/** where a refund of this booking is by now (pay.refund_items): the amounts are for the team, the reasons too */
const refundParts = (r, one = false) => `<small class="cn-muted">${(r.parts?.length ? r.parts : [{ state: 'going', amount: r.amount }]).map((x) => `${{ done: 'ส่งคืนแล้ว', going: 'กำลังคืน', pretend: 'จ่ายจำลอง ไม่มีเงินจริง', closed: 'ปิดเรื่องแล้ว ไม่คืน' }[x.state] ?? `ยังส่งไม่ได้: ${REASONS[x.reason]?.[0] ?? 'ต้องให้คนตรวจ'}`}${one ? '' : ` ${satang(x.amount)}`}`).join(' · ')}</small>`;
const historyHTML = (events, notes, kept = []) => [...events.map(eventLine), ...kept.map(keptLine), ...notes.map(noteLine)]
  .sort((x, y) => new Date(x.at) - new Date(y.at))
  .map((l) => `<li class="${l.team ? 'is-team' : ''}"><i aria-hidden="true"></i><div>${l.html}</div></li>`).join('');

export const bookingPage = {
  head: (sub, app, route) => ({ eyebrow: 'หลังบ้าน › การจอง', title: `การจอง ${route?.params?.ref || ''}`, sub: '<a href="#/bookings">กลับไปค้นหา</a>' }),
  body: () => '<div data-booking><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el, sub, app, route) {
    const box = el.querySelector('[data-booking]');
    const ref = route.params.ref;
    let s = null;          // what GET /bookings/:ref answered
    let panel = '';        // the side column's open part: '' | 'noshow' | 'return' | 'cancel' | 'chat'
    let gone = false, paid = null;

    const sideHTML = () => {
      const b = s.booking, isPart = !!b.partOf, open = b.status === 'confirmed', noShowAt = new Date(new Date(b.pickAt).getTime() + (s.noShowHours ?? 2) * 36e5), choosing = open && !!b.overbooking?.late, due = noShowAt <= new Date(s.now) && !choosing;
      const out = b.status === 'picked_up', late = (out || (open && !choosing)) && new Date(b.returnAt) < new Date(s.now), never = open && late;   // never: the shop recorded neither a hand-over nor a no-show
      const paidOnline = Number(b.payNowAmount) || 0;
      const part = panel === 'noshow' ? `<form class="cn-bkact__box" data-form="noshow" novalidate>
          <b>ตั้งเป็น "ไม่มารับรถ"?</b><small class="cn-muted">ใช้ได้ตั้งแต่ ${when(noShowAt)} · ไม่คืนค่าจอง · คืนรถเข้าปฏิทิน · อีเมลถึงลูกค้าและร้าน</small>
          <div class="gk-field"><span>ใครแจ้ง</span>${C.seg('who', WHO, 'shop', { size: 'sm' })}</div>
          <label class="gk-field"><span>เหตุผล</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น ร้านโทรหาลูกค้า 3 ครั้ง ไม่รับสาย"></label>
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ทำ', { size: 'sm', attrs: 'data-close' })}${C.btn('ยืนยัน ไม่มา', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-submit' })}</div></form>`
        : panel === 'return' ? `<form class="cn-bkact__box" data-form="return" novalidate>
          <b>${never ? 'รับและคืนรถแล้ว' : 'กดคืนรถแทนร้าน'}</b><small class="cn-muted">กำหนดคืน ${when(b.returnAt)} · เลขไมล์ น้ำมัน และมัดจำจะขึ้นว่าไม่ได้บันทึก · นับว่าร้านกดคืนรถช้า · แจ้งลูกค้าและร้าน</small>
          <label class="gk-field"><span>เหตุผล (ร้านเห็น)</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น โทรยืนยันกับร้านแล้ว"></label>
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ทำ', { size: 'sm', attrs: 'data-close' })}${C.btn('ยืนยัน คืนรถแล้ว', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-submit' })}</div></form>`
        : panel === 'undo' ? `<form class="cn-bkact__box" data-form="undo" novalidate>
          <b>แก้กลับเป็นยืนยันแล้ว</b><small class="cn-muted">ทำได้เมื่อรถยังว่างครบทุกคันทุกวัน · อีเมลถึงลูกค้าและร้าน</small>
          <label class="gk-field"><span>เหตุผล (ร้านเห็น)</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น ลูกค้ามาถึงแล้ว ร้านกดผิด"></label>
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ทำ', { size: 'sm', attrs: 'data-close' })}${C.btn('ยืนยัน แก้กลับ', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-submit' })}</div></form>`
        : panel === 'move' ? `<form class="cn-bkact__box" data-form="move" novalidate>
          <b>ย้ายร้านให้ลูกค้า</b><small class="cn-muted">${esc(b.shopName)} ${b.cannotSupplyReason ? `แจ้งว่า "${esc(b.cannotSupplyReason)}"` : 'จัดรถให้ไม่ได้'} · จองไว้ ${b.bikeCount} คัน · ลูกค้าไม่เสียค่าจองเพิ่ม จ่ายค่าเช่าตามราคาร้านใหม่</small>
          <div data-shops><p class="cn-loading">กำลังหาร้านที่มีรถว่าง…</p></div>
          <label class="gk-field"><span>เหตุผล</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น โทรคุยกับลูกค้าแล้ว เลือกร้านนี้"></label>
          <label class="cn-bkact__agree">${C.chk(false, 'ลูกค้าตกลงแล้ว', 'data-agreed')}<span>คุยกับลูกค้าแล้ว ลูกค้าตกลงย้ายไปร้านนี้ในราคานี้</span></label>
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ทำ', { size: 'sm', attrs: 'data-close' })}${C.btn('ย้ายไปร้านนี้', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-submit disabled' })}</div></form>`
        : panel === 'cancel' ? `<form class="cn-bkact__box" data-form="cancel" novalidate>
          <b>ยกเลิกการจองแทน</b><small class="cn-muted">${esc(b.refNo)} · ${esc(`${b.guest?.firstName || ''} ${b.guest?.lastName || ''}`.trim())}</small>
          <div class="gk-field"><span>ใครขอยกเลิก</span>${C.seg('who', WHO, 'guest', { size: 'sm' })}</div>
          <label class="gk-field"><span>เหตุผล (ลูกค้าและร้านเห็นในอีเมล)</span>${C.select(reasonsFor(s.reasons, 'guest'), '', 'name="reason"')}</label>
          <input class="gk-input" name="detail" maxlength="300" placeholder="รายละเอียดเพิ่ม เช่น เที่ยวบิน TG 102 ถูกยกเลิก" aria-label="รายละเอียดเหตุผล">
          <div class="gk-field" data-feebox ${Number(b.cancelFeeNow) ? '' : 'hidden'}><span>ค่ายกเลิกของร้าน (การจองเดิม)</span>${C.seg('fee', [['terms', 'ตามเงื่อนไข'], ['waive', 'ยกเว้น']], 'terms', { size: 'sm' })}
            <small class="cn-muted" data-fee-hint></small>
            <input class="gk-input" name="waiveReason" maxlength="300" placeholder="เหตุผลที่ยกเว้น เช่น เหตุสุดวิสัย พายุเข้า" aria-label="เหตุผลที่ยกเว้นค่ายกเลิก" hidden></div>
          <div class="cn-bkact__sum" data-sum></div>
          <small class="cn-muted">อีเมลและกระดิ่งถึงลูกค้าและร้านทุกครั้ง</small>
          ${paidOnline ? `<small class="cn-muted">${icon('info')} เงินที่ต้องคืน ทำต่อที่หน้า <a href="#/booking-money">คืนเงินและโอนให้ร้าน</a></small>` : ''}
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ยกเลิก', { size: 'sm', attrs: 'data-close' })}${C.btn('ยกเลิกการจองนี้', { size: 'sm', variant: 'primary', icon: 'close', attrs: 'data-submit' })}</div></form>`
        : panel === 'chat' ? `<form class="cn-bkact__box" data-form="chat" novalidate>
          <b>${icon('lock')} แชตระหว่างลูกค้ากับร้านเป็นเรื่องส่วนตัว</b>
          <small class="cn-muted">เปิดดูได้เมื่อมีเหตุผล อ่านอย่างเดียว ทุกครั้งบันทึกชื่อของคุณและเหตุผลไว้ในประวัติของการจองนี้</small>
          <label class="gk-field"><span>เหตุผล</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น ร้องเรียน C-1042 ขอดูว่าร้านแจ้งค่าส่งไว้อย่างไร"></label>
          <p class="cn-bad" data-err hidden></p>
          <div class="cn-bkact__acts">${C.btn('ไม่ดู', { size: 'sm', attrs: 'data-close' })}${C.btn('เปิดดูแชต', { size: 'sm', variant: 'primary', icon: 'chat', attrs: 'data-submit' })}</div></form>` : '';
      return `<section class="gk-card cn-bkact"><h2 class="cn-h3">จัดการการจอง</h2>
        ${open || out ? '' : `<p class="cn-muted">${b.status === 'awaiting_payment' ? 'รอลูกค้าจ่ายค่าจอง ถ้าไม่จ่ายทันเวลา ระบบปล่อยรถเอง'
          : b.status === 'payment_expired' ? 'ลูกค้าไม่ได้จ่ายค่าจองทันเวลา ระบบปล่อยรถแล้ว' : `การจองนี้${(BOOKING[b.status]?.[0] || esc(b.status)).replace(/แล้ว$/, '')}แล้ว`} ${b.status === 'no_show' ? 'ถ้าบันทึกผิด แก้กลับได้ถ้ารถยังว่าง' : 'ไม่มีอะไรให้ยกเลิกหรือตั้งเป็นไม่มา'}</p>`}
        ${choosing ? `<p class="cn-busy">${icon('alert')}<span>ร้านจัดรถให้ไม่ได้ ลูกค้าย้ายร้านหรือยกเลิกเองได้${b.cannotSupplyAt ? ` ถ้าไม่เลือกก่อน ${when(b.pickAt)} ระบบจะยกเลิกให้` : ''}</span></p>` : ''}
        ${part}
        <div class="cn-bkact__btns">
          ${choosing && panel !== 'move' ? C.btn('ย้ายร้านให้ลูกค้า', { icon: 'store', variant: 'primary', attrs: 'data-open="move"' }) : ''}
          ${b.status === 'no_show' && panel !== 'undo' ? C.btn('แก้กลับเป็นยืนยันแล้ว', { icon: 'refresh', attrs: 'data-open="undo"' }) : ''}
          ${open && !isPart && !choosing && panel !== 'noshow' ? C.btn('ตั้งเป็นไม่มารับรถ', { icon: 'alert', attrs: `data-open="noshow" ${due ? '' : 'disabled'}` }) : ''}
          ${open && !isPart && !choosing && !due && panel !== 'noshow' ? `<small class="cn-muted">ตั้งเป็นไม่มาได้ตั้งแต่ ${when(noShowAt)}</small>` : ''}
          ${(out || never) && !isPart && panel !== 'return' ? C.btn(never ? 'รับและคืนรถแล้ว' : 'กดคืนรถแทนร้าน', { icon: 'check', attrs: `data-open="return" ${late ? '' : 'disabled aria-describedby="cn-returnfrom"'}` }) : ''}
          ${out && !isPart && !late ? `<small class="cn-muted" id="cn-returnfrom">กดคืนรถแทนร้านได้ตั้งแต่ ${when(b.returnAt)}</small>` : ''}
          ${open && panel !== 'cancel' ? C.btn('ยกเลิกแทน', { icon: 'close', attrs: 'data-open="cancel"' }) : ''}
          ${panel !== 'chat' ? C.btn(`เปิดดูแชต (ต้องใส่เหตุผล)${s.chatMessages ? ` · ${s.chatMessages}` : ''}`, { icon: 'chat', attrs: `data-open="chat" ${s.chatMessages ? '' : 'disabled'}` }) : ''}
          ${s.chatMessages ? '' : '<small class="cn-muted">ลูกค้ากับร้านยังไม่ได้คุยกัน</small>'}
        </div>`;
    };
    const notesHTML = `<section class="gk-card cn-bkact"><h2 class="cn-h3">บันทึกทีมงาน</h2><small class="cn-muted">ลูกค้าและร้านไม่เห็น</small>
        <form class="cn-bkact__note" data-form="note" novalidate><textarea class="gk-input" name="body" rows="3" maxlength="1000" required placeholder="เช่น โทรคุยกับร้านแล้ว ร้านเตรียมรถสำรองไว้" aria-label="บันทึกทีมงาน"></textarea>
          <div class="cn-bkact__acts">${C.btn('บันทึก', { size: 'sm', variant: 'primary', attrs: 'data-submit' })}</div></form></section>`;

    const draw = () => {
      const { booking: b, events, account, notes, customer } = s;
      const g = b.guest || {};
      /* when the bike came back, beside when it was due: as the shop, or the team for it, recorded it. Days past the free ones come back with their rental */
      const backAt = b.status === 'returned' ? b.returnedAt || b.partOf?.returnedAt : null, backBy = s.returnedByTeam;
      const byTeam = [...events].reverse().find((e) => e.kind === 'cancelled' && e.actorType === 'platform' && e.after?.who);   // the team cancelled it for someone
      box.innerHTML = `<div class="cn-pbk__status">${tagOf(BOOKING, b.status)}<span>${esc(b.refNo)} · จองเมื่อ ${when(b.createdAt)} · ${esc(b.shopName)}</span></div>
      <div class="cn-bk3"><div class="cn-bk3__main">
        <section class="gk-card cn-bk3__trip"><h2 class="cn-h3">วันและรถ</h2>${kv([
          ['ร้าน', `<a href="${linkTo('customer', `search/${b.shopSlug}`)}" target="_blank" rel="noopener">${esc(b.shopName)}</a> · <a href="tel:${esc(b.shopPhone)}">${esc(b.shopPhone)}</a>`],
          ['รับรถ', when(b.pickAt)], ['กำหนดคืน', `${when(b.returnAt)} · ${b.rentalDays + b.extension.usedDays + b.added.days} วัน${b.extension.returnWas ? ` <small class="cn-muted">(จอง ${b.rentalDays} วัน เดิม ${when(b.extension.returnWas)} เช่าต่อ ${b.extension.usedDays} วัน)</small>` : ''}`],
          backAt && ['คืนจริง', `${when(backAt)}${backBy ? ' <small class="cn-muted">(เวลาที่ทีมงานกดแทนร้าน)</small>' : ''}`],
          b.partOf && ['เป็นวันที่ต่อของ', `<a href="#/bookings/${esc(b.partOf.ref)}">${esc(b.partOf.ref)}</a> <small class="cn-muted">การเช่าเดียวกัน กดคืนรถที่การจองนั้น</small>`],
          ...[...b.parts, ...(b.partWaiting ? [b.partWaiting] : []), ...b.partsOff].map((p) => ['ส่วนที่เกินวันฟรี', `<a href="#/bookings/${esc(p.refNo)}">${esc(p.refNo)}</a> ${tagOf(BOOKING, p.status)} <small class="cn-muted">${p.rentalDays} วัน ถึง ${when(p.returnAt)} · ${satang(p.totalAmount)}${p.unused ? ' · คืนรถก่อนเริ่ม ไม่เก็บค่าเช่าและค่าคอมส่วนนี้' : ''}</small>`]),
          !b.partOf && ['picked_up', 'returned'].includes(b.status) && ['วันต่อฟรี', `ใช้ ${b.extension.usedDays} จาก ${b.extension.freeDays} วัน`],
          ...b.items.map((i) => ['รถ', `${i.quantity} × ${esc(i.modelName)} <small class="cn-muted">(${esc(i.planName)})</small>`]),
          ...b.addons.map((a) => ['บริการเสริม', `${esc(a.name)} · ${satang(a.lineAmount)}`]),
          b.deliveryAddress && ['ส่งรถที่', esc(b.deliveryAddress)], b.specialRequest && ['คำขอพิเศษ', esc(b.specialRequest)],
          b.status === 'cancelled' && ['ยกเลิกโดย', `${byTeam ? `ทีมงาน (${WHO_TEXT[byTeam.after.who] || ''})` : ACTOR[b.cancelledBy] || esc(b.cancelledBy || '—')} · ${when(b.cancelledAt)}${b.cancelReason ? ` · ${esc(BY_ITSELF[b.cancelReason] || b.cancelReason)}` : ''}`],
        ])}</section>
        <section class="gk-card cn-bk3__guest"><h2 class="cn-h3">ลูกค้า</h2>${kv([
          g.riderFirstName && ['ผู้ขับขี่ (มารับรถ)', `<b>${esc(g.riderFirstName)} ${esc(g.riderLastName)}</b>`],
          [g.riderFirstName ? 'จองโดย' : 'ชื่อ', `${esc(g.firstName || '')} ${esc(g.lastName || '')}`],
          ['อีเมลในการจอง', g.email ? `<a href="mailto:${esc(g.email)}">${esc(g.email)}</a>` : '—'], ['โทร', g.phone ? `<a href="tel:${esc(g.phone)}">${esc(g.phone)}</a>` : '—'],
          ['ใบขับขี่', LICENCE[g.licenceType] || esc(g.licenceType || '—')], ['ประเทศ', esc(g.countryCode || '—')],
          account && ['บัญชีที่จอง', `${esc(account.displayName)} · ${esc(account.email || account.phone || '')}${account.closed ? ' · <b>ปิดบัญชีแล้ว</b>' : ''}`],
          customer && ['ประวัติ', `${customer.bookings} การจอง${customer.noShows ? ` · ไม่มา ${customer.noShows} ครั้ง` : ''} · <button type="button" class="cn-linkbtn" data-customer>ดูหน้าลูกค้า</button>`],
        ])}</section>
        <section class="gk-card cn-bk3__money"><h2 class="cn-h3">เงิน</h2>${kv([
          ['ค่าเช่า', satang(b.rentAmount)], b.addonsAmount && ['บริการเสริม', satang(b.addonsAmount)], b.discountAmount && ['ส่วนลด', `−${satang(b.discountAmount)}`],
          ['รวม', `<b>${satang(b.totalAmount)}</b>`], Number(b.payNowAmount) > 0 && ['จ่ายออนไลน์', satang(b.payNowAmount)], ['ชำระที่ร้าน', satang(b.payAtShopAmount)], Number(b.depositAmount) > 0 && ['มัดจำที่ร้าน', satang(b.depositAmount)],
          b.extension.usedDays > 0 && ['ค่าเช่าส่วนต่อ (ที่ร้าน)', `<b>${satang(b.extension.amount)}</b> <small class="cn-muted">แยกจากยอดรวม ไม่คิดค่าคอม</small>`],
          b.added.days > 0 && ['ค่าเช่าส่วนที่เกินวันฟรี (ที่ร้าน)', `<b>${satang(b.added.amount)}</b> <small class="cn-muted">แยกจากยอดรวม ค่าจองและค่าคอมอยู่ในการจองของส่วนนั้น</small>`],
          ['ค่าคอมมิชชัน', `${satang(b.commissionAmount)} (${Math.round(Number(b.commissionRate) * 100)}%)`],
          b.cancelFee != null && b.status === 'cancelled' && ['ค่ายกเลิกของร้าน', satang(b.cancelFee)],
          /* held for its booking fee: how much, and until when · never paid: nothing to give back */
          b.unconfirmed && s.bookingFee && ['ค่าจอง', b.status === 'awaiting_payment'
            ? `<b>${satang(s.bookingFee.feeAmount)}</b> <small class="cn-muted">ยังไม่ได้จ่าย${s.bookingFee.expiresAt ? ` · จ่ายก่อน ${when(s.bookingFee.expiresAt)}` : ''}</small>`
            : `${satang(s.bookingFee.feeAmount)} <small class="cn-muted">ไม่ได้จ่าย ไม่มียอดที่ต้องคืน</small>`],
          s.bookingFee?.paidAt && ['ค่าจองที่จ่ายแล้ว', satang(s.bookingFee.paidAmount)],
          ...(s.feeKept || []).map((k) => ['ไม่รับส่วนต่าง', `${satang(k.keptAmount)} <small class="cn-muted">เลื่อนจาก ${when(k.pickWas)} เป็น ${when(k.pickAt)} ค่าจองคง ${satang(k.paidAmount)}</small>`]),
          ...(s.feePartRefunds || []).map((k) => ['คืนส่วนต่างเพราะเปลี่ยนวัน', `<b>${satang(k.amount)}</b> ${refundParts({ parts: k.parts ?? [] }, k.parts?.length === 1)}<br><small class="cn-muted">${day(k.pickWas)} – ${day(k.returnWas)} เปลี่ยนเป็น ${day(k.pickAt)} – ${day(k.returnAt)}<br>ค่าจอง ${satang(k.paidAmount)} เหลือ ${satang(k.feeAmount)}</small>`]),
          ...(s.dateChanges || []).map((d) => [{ awaiting_payment: 'รอจ่ายส่วนต่าง', paid: 'จ่ายส่วนต่างแล้ว', expired: 'ส่วนต่างหมดเวลา', cancelled: 'เลิกขอเปลี่ยนวัน' }[d.status],
            `${satang(d.dueAmount)} <small class="cn-muted">เปลี่ยนเป็น ${when(d.pickAt)} – ${when(d.returnAt)}${d.status === 'awaiting_payment' ? ` · จ่ายก่อน ${when(d.expiresAt)} วันเดิมยังมีผล` : ''}</small>`]),
          ...(s.extensions || []).map((x) => ['คำขอเช่าต่อ', `${EXT[x.status]} · ${satang(x.totalAmount)} <small class="cn-muted">ต่อ ${x.days} วัน${x.overDays ? ` + เกินวันฟรี ${x.overDays} วัน` : ''} กำหนดคืน ${when(x.returnAt)} (เดิม ${when(x.fromAt)}) · ขอเมื่อ ${when(x.createdAt)}${x.endedAt ? ` · จบ ${when(x.endedAt)}` : ''}</small>`]),
          s.bookingFee?.paidAt && ['cancelled', 'no_show'].includes(b.status) && ['ค่าจองที่ต้องคืน', b.movedToBookingId ? 'ไปกับการจองใหม่' : s.feeRefund ? `<b>${satang(s.feeRefund.amount)}</b> ${refundParts(s.feeRefund)}` : 'ไม่คืน'],
          b.freeCancelUntil && ['ยกเลิกฟรีถึง', when(b.freeCancelUntil)],
        ])}</section>
        <section class="gk-card cn-bk3__paid" data-paid><h2 class="cn-h3">เงินที่เข้า</h2><p class="cn-loading">กำลังโหลด…</p></section>
        <section class="gk-card cn-bk3__hist"><h2 class="cn-h3">ประวัติและบันทึกทีมงาน</h2><ol class="cn-bkhist" data-hist>${historyHTML(events, notes, s.feeKept)}</ol>
          ${b.review ? `<p class="cn-adm__note">${icon('star')}<span>รีวิว ${b.review.score}/10 ${b.review.status === 'hidden' ? '(ซ่อนอยู่)' : ''}${b.review.body ? ` · ${esc(b.review.body)}` : ''}</span></p>` : ''}</section>
      </div><aside class="cn-bk3__side"><div data-side>${sideHTML()}</div>${notesHTML}</aside></div>`;
      bindSide();
      bindForm(box.querySelector('[data-form="note"]'));
      box.querySelector('[data-customer]')?.addEventListener('click', () => openCustomer(s.booking.customerId));
      paid?.(); paid = moneyIn(box.querySelector('[data-paid]'), ref);
    };

    const load = () => adm(`/bookings/${encodeURIComponent(ref)}`).then((r) => { if (!gone) { s = r; draw(); } });
    const redrawSide = (focus) => {
      const side = box.querySelector('[data-side]');
      side.innerHTML = sideHTML();
      bindSide();
      if (focus) side.querySelector('[data-form] input:not([type=hidden]), [data-form] select')?.focus();
    };
    const redrawHistory = () => { box.querySelector('[data-hist]').innerHTML = historyHTML(s.events, s.notes, s.feeKept); };

    /* the chat, read only, in a drawer (a sheet on phones) */
    const showChat = (messages) => drawer({
      title: 'แชตระหว่างลูกค้ากับร้าน', sub: `${s.booking.refNo} · อ่านอย่างเดียว`,
      body: C.raw(`<p class="cn-busy">${icon('alert')}<span>บันทึกแล้วว่าคุณเปิดดูแชตนี้ พร้อมเหตุผล · ทีมงานส่งข้อความในห้องนี้ไม่ได้</span></p>
        <div class="cn-bkchat">${messages.length ? messages.map((m) => `<div class="cn-bkchat__m ${m.senderType === 'guest' ? '' : 'is-shop'}">${m.image ? `<span data-chat-pic="${esc(m.id)}">รูป</span>` : esc(m.body)}
          <small>${m.hidden ? 'ร้านและลูกค้าไม่เห็นช่องทางติดต่อในข้อความนี้ · ' : ''}${m.senderType === 'guest' ? 'ลูกค้า' : m.senderType === 'shop' ? esc(s.booking.shopName) : m.senderType === 'auto_reply' ? 'ตอบอัตโนมัติ' : 'ระบบ'} · ${when(m.createdAt)}</small></div>`).join('')
          : '<p class="cn-muted">ยังไม่มีข้อความ</p>'}</div>`),
      onMount: (d) => d.querySelectorAll('[data-chat-pic]').forEach(async (x) => {
        try {
          const r = await fetch(`/api/admin/bookings/${encodeURIComponent(s.booking.refNo)}/chat/images/${x.dataset.chatPic}`, { credentials: 'same-origin' });
          if (!r.ok) throw new Error('picture');
          x.innerHTML = `<img class="cn-bkchat__pic" src="${URL.createObjectURL(await r.blob())}" alt="รูปในแชต">`;
        } catch { x.textContent = 'เปิดรูปไม่ได้'; }
      }),
    });

    function bindSide() {
      const side = box.querySelector('[data-side]');
      side.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { panel = b.dataset.open; redrawSide(true); }));
      side.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { panel = ''; redrawSide(); }));
      const form = side.querySelector('[data-form]:not([data-form="note"])');
      let who = form?.dataset.form === 'noshow' ? 'shop' : 'guest', fee = 'terms';
      if (form) {
        C.bindSeg(form, (name, v) => {
          if (name === 'who') {
            who = v;
            /* the reasons that side may give (audiences in หลังบ้าน › รายการตัวเลือก): keep the one picked if it still fits */
            const sel = form.querySelector('select[name="reason"]');
            if (sel) { const was = sel.value; sel.innerHTML = reasonsFor(s.reasons, v).map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join(''); if ([...sel.options].some((o) => o.value === was)) sel.value = was; }
          } else fee = v;
          sum();
        });
        C.bindChecks(form);
        if (form.dataset.form === 'move') shopsFor(form);
        form.querySelectorAll('select').forEach((x) => x.addEventListener('change', sum));
      }
      /* the cancel form's summary: the fee by the plan's terms (none when the shop asked), what the shop gets, any refund */
      function sum() {
        if (form?.dataset.form !== 'cancel') return;
        const b = s.booking, terms = who === 'shop' ? 0 : Number(b.cancelFeeNow) || 0, f = fee === 'waive' ? 0 : terms, paid = Number(b.payNowAmount) || 0;
        const had = Number(s.bookingFee?.paidAmount) || 0, back = who !== 'guest' || b.cancelFree ? had : 0;   // of the booking fee (lib/cancel.js)
        form.querySelector('[data-fee-hint]').textContent = who === 'shop' ? 'ร้านขอยกเลิก ลูกค้าไม่เสียค่ายกเลิก'
          : fee === 'waive' ? 'ใช้เมื่อเป็นเหตุสุดวิสัย ต้องใส่เหตุผล' : terms ? `ตามเงื่อนไขของแพ็กเกจ = ${satang(terms)}` : b.freeCancelUntil ? `ยกเลิกก่อน ${when(b.freeCancelUntil)} = ฟรี` : 'ตามเงื่อนไข = ฟรี';
        form.waiveReason.hidden = fee !== 'waive' || who === 'shop';
        form.querySelector('[data-feebox] .gk-seg').hidden = who === 'shop';
        form.querySelector('[data-sum]').innerHTML = `${terms ? `<span>ค่ายกเลิกของร้าน</span><b>${satang(f)}</b>` : ''}<span>ค่าจองที่ต้องคืนลูกค้า</span><b>${!had ? 'ไม่มีค่าจอง' : back ? satang(back) : `ไม่คืน <small class="cn-muted">(พ้นเวลายกเลิกฟรี)</small>`}</b>
          ${paid ? `<span>คืนเงินที่จ่ายออนไลน์</span><b>${satang(Math.max(0, paid - f))} <small class="cn-muted">(ที่หน้าคืนเงิน)</small></b>` : ''}`;
      }
      sum();
      if (form) bindForm(form, () => ({ who, fee }));
    }

    /* the shops with bikes free on the booking's days, and how many of which to take there: the same bikes to start with */
    async function shopsFor(f) {
      const slot = f.querySelector('[data-shops]'), go = f.querySelector('[data-submit]'), bikes = s.booking.bikeCount;
      let shops;
      try { ({ shops } = await adm(`/bookings/${encodeURIComponent(ref)}/alternatives`)); } catch (x) { slot.innerHTML = ''; err(f, problem(x)); return; }
      if (!slot.isConnected) return;
      if (!shops.length) { slot.innerHTML = '<p class="cn-muted">ไม่พบร้านอื่นในเมืองนี้ที่มีรถว่างวันเดียวกัน</p>'; return; }
      slot.innerHTML = `<label class="gk-field"><span>ร้านใหม่</span>${C.select(shops.map((x) => [x.slug, `${x.nameTh} · ~${x.awayKm} กม.${x.sameBikes ? ' · รุ่นเดียวกัน' : ''}`]), shops[0].slug, 'name="shop"')}</label><div data-lines></div>`;
      const box2 = slot.querySelector('[data-lines]'), picked = () => shops.find((x) => x.slug === f.shop.value);
      const total = () => {
        const all = [...box2.querySelectorAll('[data-model]')], n = all.reduce((t, i) => t + (Number(i.value) || 0), 0), sum = all.reduce((t, i) => t + (Number(i.value) || 0) * Number(i.dataset.total), 0);
        box2.querySelector('[data-both]').innerHTML = `<span>${n} จาก ${bikes} คัน</span><b>${satang(sum)}</b>`;
        go.disabled = n < 1 || n > bikes;
      };
      const lines = () => {
        const x = picked(); let left = bikes;
        box2.innerHTML = `${x.lines.map((l) => { const p = l.plans.find((k) => k.code === 'flex') || l.plans[0], q = Math.min(left, l.left, x.sameBikes ? l.wanted : left); left -= q;
          return `<label class="gk-field"><span>${esc(l.modelName)} · ${satang(p.total)}/คัน · ว่าง ${l.left}</span><input class="gk-input" type="number" min="0" max="${Math.min(l.left, bikes)}" value="${q}" data-model="${esc(l.model)}" data-plan="${esc(p.code)}" data-total="${p.total}"></label>`; }).join('')}<div class="cn-bkact__sum" data-both></div>`;
        const plans = x.lines.map((l) => l.plans.find((k) => k.code === 'flex') || l.plans[0]).filter((k) => k.freeCancelUntil), p = plans[0];   // one time for the shop's plans of this kind
        if (p && s.bookingFee?.paidAt) box2.insertAdjacentHTML('beforeend', p.freeCancelOver ? `<p class="cn-busy" data-freeover>${icon('alert')}<span>เลยเวลายกเลิกฟรีแล้วแม้ใช้ของร้านที่ดีกว่า ย้ายแล้วถ้าลูกค้ายกเลิกทีหลังจะไม่ได้ค่าจองคืน บอกลูกค้าก่อน ตอนนี้ยังยกเลิกโดยได้คืนเต็มได้</span></p>` : `<small class="cn-muted">ย้ายแล้วลูกค้ายกเลิกฟรีได้ถึง ${when(p.freeCancelUntil)}</small>`);
        box2.querySelectorAll('input').forEach((i) => i.addEventListener('input', total)); total();
      };
      f.shop.addEventListener('change', lines); lines();
    }

    const err = (f, m) => { const p = f.querySelector('[data-err]'); if (p) { p.textContent = m || ''; p.hidden = !m; } };
    /* a form of the side column: its button or Enter sends it */
    function bindForm(f, state = () => ({})) {
      const send = async () => {
        const { who, fee } = state();
        const kind = f.dataset.form, btn = f.querySelector('[data-submit]');
        if (btn.disabled) return;
        err(f, '');
        try {
          if (kind === 'note') {
            const text = f.body.value.trim();
            if (!text) { f.body.focus(); return; }
            btn.disabled = true;
            const r = await adm(`/bookings/${encodeURIComponent(ref)}/notes`, { method: 'POST', body: { body: text } });
            s.notes = r.notes; f.body.value = ''; btn.disabled = false; redrawHistory(); toast('บันทึกแล้ว', { icon: 'check' });
          } else if (kind === 'chat' || kind === 'noshow' || kind === 'return' || kind === 'undo' || kind === 'move') {
            const reason = f.reason.value.trim();
            if (reason.length < 5) { err(f, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร'); f.reason.focus(); return; }
            btn.disabled = true;
            if (kind === 'chat') {
              const r = await adm(`/bookings/${encodeURIComponent(ref)}/chat`, { method: 'POST', body: { reason } });
              s.notes = r.notes; panel = ''; redrawSide(); redrawHistory(); showChat(r.messages);
            } else if (kind === 'undo') {
              await adm(`/bookings/${encodeURIComponent(ref)}/undo-no-show`, { method: 'POST', body: { reason } });
              panel = ''; toast('แก้กลับแล้ว อีเมลถึงลูกค้าและร้านแล้ว', { icon: 'check' }); await load();
            } else if (kind === 'move') {
              if (f.querySelector('[data-agreed]').getAttribute('aria-checked') !== 'true') { err(f, 'ต้องให้ลูกค้าตกลงก่อน'); btn.disabled = false; return; }
              const lines = [...f.querySelectorAll('[data-model]')].map((i) => ({ model: i.dataset.model, plan: i.dataset.plan, qty: Number(i.value) || 0 })).filter((x) => x.qty > 0);
              const r = await adm(`/bookings/${encodeURIComponent(ref)}/move`, { method: 'POST', body: { shop: f.shop.value, lines, agreed: true, reason } });
              panel = ''; toast(`ย้ายไป ${r.booking.shopName} แล้ว การจองใหม่ ${r.booking.refNo}`, { icon: 'check' }); await load();
            } else if (kind === 'return') {
              await adm(`/bookings/${encodeURIComponent(ref)}/return`, { method: 'POST', body: { reason } });
              panel = ''; toast('กดคืนรถแทนร้านแล้ว แจ้งลูกค้าและร้านแล้ว', { icon: 'check' }); await load();
            } else {
              await adm(`/bookings/${encodeURIComponent(ref)}/no-show`, { method: 'POST', body: { who, reason } });
              panel = ''; toast('ตั้งเป็นไม่มารับรถแล้ว รถกลับเข้าปฏิทินของร้าน', { icon: 'check' }); await load();
            }
          } else if (kind === 'cancel') {
            const detail = f.detail.value.trim(), reason = f.reason.value, waive = fee === 'waive' && who !== 'shop';
            if (reason === 'other' && detail.length < 5) { err(f, 'เลือก "เหตุผลอื่น" ต้องใส่รายละเอียดอย่างน้อย 5 ตัวอักษร'); f.detail.focus(); return; }
            if (waive && f.waiveReason.value.trim().length < 5) { err(f, 'ใส่เหตุผลที่ยกเว้นค่ายกเลิกอย่างน้อย 5 ตัวอักษร'); f.waiveReason.focus(); return; }
            btn.disabled = true;
            await adm(`/bookings/${encodeURIComponent(ref)}/cancel`, { method: 'POST', body: { who, reason, ...(detail ? { detail } : {}),
              fee: waive ? 'waive' : 'terms', ...(waive ? { waiveReason: f.waiveReason.value.trim() } : {}) } });
            panel = ''; toast('ยกเลิกการจองแล้ว', { icon: 'check' }); await load();
          }
        } catch (x) { err(f, problem(x)); if (kind === 'note') toast(problem(x), { tone: 'bad' }); btn.disabled = false; }
      };
      f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
      f.querySelector('[data-submit]').addEventListener('click', send);
    }

    load().catch((e) => { box.innerHTML = e.code === 'not_found' ? C.empty('search', 'ไม่พบการจองนี้', 'หมายเลขการจองอาจพิมพ์ผิด', '<a class="gk-btn" href="#/bookings">กลับไปค้นหา</a>') : note('โหลดการจองไม่ได้ ลองใหม่อีกครั้ง', 'warn'); });
    return () => { gone = true; };
  },
};
