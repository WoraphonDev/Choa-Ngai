/* What the back office pages share: its API (/api/admin, a server of its own: server/admin/), money in satang, the
   "why" every change asks for (it goes into the change history), and a list that loads a page at a time. */
import * as C from '@gecko-ui-kit/components';
import { modal } from '@gecko-ui-kit/overlays';
import { api } from '../../remote.js';
import { thb, thbSatang } from '../../currency.js';
import { icon } from '../../ui.js';
import { mountSignIn } from '../../login.js';
import { errorText } from '../../error-words.js';

export const adm = async (path, opts) => {
  try { return await api(`/admin${path}`, opts); } catch (e) { if (e?.code === 'admin_session_expired' && who.role) signInAgain(e.body?.hours); throw e; }
};
/* the back office session ran out while the page was open (server/admin/session.js, ADMIN_SESSION_HOURS): ask for a
   sign-in again over the page, where the team member is; signing in reloads the same page */
let asking = false;
const signInAgain = (hours = 12) => {
  if (asking) return;
  asking = true;
  modal({
    title: 'เข้าสู่ระบบอีกครั้ง',
    sub: `เข้าหลังบ้านครบ ${hours} ชั่วโมงแล้ว ยืนยันตัวตนอีกครั้งเพื่อทำงานต่อ`,
    body: C.raw('<div data-form><p class="cn-loading">กำลังโหลด…</p></div>'),
    onMount: (box) => mountSignIn(box.querySelector('[data-form]'), { next: location.hash || '#/overview', admin: true }),
    onClose: () => { asking = false; },
  });
};
/** satang → "฿1,234", or "฿1,234.50" when it is not whole baht: what is paid, given back or transferred is never rounded */
export const satang = (n) => { const x = Number(n) || 0; return (x % 100 ? thbSatang : thb)(x / 100); };
export const when = (d) => (d ? new Date(d).toLocaleString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const day = (d) => (d ? new Date(d).toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export const BOOKING = { awaiting_payment: ['รอจ่ายค่าจอง', 'warn'], payment_expired: ['หมดเวลาจ่าย', ''], confirmed: ['ยืนยันแล้ว', 'accent'], picked_up: ['รับรถแล้ว', 'indigo'], returned: ['คืนรถแล้ว', 'good'], cancelled: ['ยกเลิก', ''], no_show: ['ไม่มารับรถ', 'warn'] };
export const SHOP = { active: ['เปิดอยู่', 'good'], suspended: ['ระงับ', 'warn'], pending: ['รอเปิด', ''], closing: ['กำลังปิด', 'warn'], closed: ['ปิดแล้ว', ''] };
export const APPLICATION = { new: ['ใหม่', 'accent'], contacted: ['ติดต่อแล้ว', 'indigo'], needs_fix: ['รอผู้สมัครแก้', 'warn'], approved: ['อนุมัติ', 'good'], rejected: ['ไม่อนุมัติ', ''] };
export const tagOf = (map, k) => { const [label, tone] = map[k] || [k, '']; return C.tag(label, tone); };

/** Ask why (5–300 characters, kept in the change history). Resolves the text, or null when cancelled. */
export const askReason = ({ title, body = '', ok = 'ยืนยัน', danger = false, placeholder = 'เช่น ข้อความหยาบคาย มีเบอร์โทรส่วนตัว ร้านขอให้ตรวจ', label = 'เหตุผล (บันทึกในประวัติการแก้ไข)', min = 5, max = 300 }) => new Promise((resolve) => {
  let done = false;
  modal({
    title,
    body: C.html`${body}<label class="gk-field cn-adm__why"><span>${label}</span>
      <textarea class="gk-input" rows="3" maxlength="${max}" placeholder="${placeholder}"></textarea></label>`,
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn(ok, { variant: danger ? 'danger' : 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const ta = box.querySelector('textarea'); ta.focus();
      box.querySelector('[data-ok]').addEventListener('click', () => {
        const v = ta.value.trim();
        if (v.length < min) { ta.setCustomValidity(`อย่างน้อย ${min} ตัวอักษร`); ta.reportValidity(); return; }
        done = true; close(); resolve(v);
      });
      ta.addEventListener('input', () => ta.setCustomValidity(''));
    },
    onClose: () => { if (!done) resolve(null); },
  });
});

/** What a failed call says to the team member */
export const problem = (e) => ({ admin_only: 'เฉพาะผู้ดูแลระดับ admin', not_found: 'ไม่พบรายการนี้แล้ว', not_changeable: 'สถานะนี้เปลี่ยนจากหลังบ้านไม่ได้',
  invalid: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง', strong_sign_in_required: 'ต้องเข้าสู่ระบบด้วย passkey หรือรหัสทางอีเมลคู่กับแอป', admin_sign_in_required: 'เข้าสู่ระบบที่หน้าหลังบ้านอีกครั้ง', not_staff: 'บัญชีนี้ไม่ใช่ทีมงาน',
  not_ready: 'ร้านยังกรอกข้อมูลไม่ครบ', not_pending: 'ร้านนี้เปิดไปแล้ว', has_bookings: 'ร้านนี้มีการจองแล้ว ใช้การระงับร้านแทน', already_approved: 'อนุมัติแล้ว ร้านถูกสร้างไปแล้ว',
  shop_sign_in_not_set: 'คนนี้ยังไม่ได้ตั้งวิธีเข้าเว็บร้าน จึงไม่มีอะไรให้ล้าง', self: 'ล้างของตัวเองไม่ได้ ให้ admin อีกคนทำให้',
  nothing_to_fix: 'ร้านนี้แก้แล้ว ไม่มีช่องที่ต้องแจ้ง', badge_already_removed: 'ทีมงานถอดป้ายร้านนี้ไปแล้ว', badge_not_removed: 'ร้านนี้ไม่ได้ถูกถอดป้ายอยู่',
  no_owner: 'ร้านนี้ไม่มีเจ้าของในระบบให้แจ้ง',
  owner_protected: 'บัญชีนี้เป็นเจ้าของ แก้จากหลังบ้านไม่ได้ ต้องเปลี่ยนเจ้าของบนเครื่องเซิร์ฟเวอร์ก่อน', not_owner: 'เฉพาะเจ้าของ', owner_waits: 'วิธีเข้าของเจ้าของเพิ่งถูกล้างหรือเพิ่งเพิ่มใหม่ อนุมัติคนเดียวได้เมื่อครบ 24 ชั่วโมง ระหว่างนี้ให้ admin อื่น 2 คนอนุมัติแทน', owner_needs_proof: 'เจ้าของต้องยืนยันตัวใหม่ก่อนอนุมัติ', approver_too_new: 'เป็น admin ยังไม่ครบ 7 วัน จึงอนุมัติเงินออกไม่ได้',
  approver_waits: 'วิธีเข้าของคุณเพิ่งเพิ่มใหม่ นับเป็นคนอนุมัติได้เมื่อครบ 24 ชั่วโมง ระหว่างนี้ให้ admin คนอื่นอนุมัติ',
  proof_sign_in_required: 'รหัสสำรองใช้อนุมัติเงินออกไม่ได้ ออกแล้วเข้าใหม่ด้วย passkey หรือเลขจากแอป',
  not_waiting: 'รายการนี้ไม่ได้รออนุมัติแล้ว โหลดหน้าใหม่', items_changed: 'รายการหรือยอดเปลี่ยนไปแล้ว ยังไม่ได้อนุมัติรายการไหน ตรวจแล้วกดใหม่', ask_over: 'คำขออนุมัตินี้ใช้ไปแล้วหรือหมดเวลา กดอนุมัติใหม่', fresh_sign_in_required: 'ต้องยืนยันตัวใหม่ด้วย passkey หรือแอป',
  nothing_waits: 'ไม่มีค่าที่รอมีผลแล้ว', answer_waits: 'ส่งคำขอคืนไปแล้วและยังไม่ครบ 11 ชั่วโมง ระบบกำลังถามผลให้ รอครบเวลาแล้วค่อยตัดสิน', check_first: 'ให้ระบบถามผู้ให้บริการก่อน แล้วตัดสินภายใน 10 นาที', payment_there: 'ผู้ให้บริการมีเงินก้อนนี้ จึงปิดเรื่องไม่ได้', books_first: 'รอเทียบยอดรอบถัดไปที่อ่านครบก่อน แล้วปิดเรื่องได้ถ้ายังไม่พบเงินก้อนนี้', check_unclear: 'คำตอบของผู้ให้บริการมีส่วนที่อ่านไม่ออก หรือไม่เห็นรายการจ่ายนี้ จึงยังตัดสินไม่ได้', refund_exists: 'ผู้ให้บริการมีการคืนของก้อนนี้อยู่แล้ว ใส่เลขการคืนแทน',
  confirm_first: 'บันทึกก่อนว่ายืนยันกับผู้ให้บริการแล้วว่าคืนไม่ได้', no_booking: 'ไม่พบการจองนี้', booking_not_over: 'การจองนี้ยังไม่จบ ยกเลิกหรือรอให้คืนรถก่อน', already_owed: 'การจองนี้มียอดที่ต้องคืนตามกติกาอยู่แล้ว', charge_disputed: 'ลูกค้าโต้แย้งเงินก้อนนี้กับธนาคารอยู่',
  no_real_money: 'การจองนี้ไม่มีเงินจริงเหลือให้คืน', more_than_paid: 'มากกว่าเงินจริงที่เหลือของการจองนี้', cannot_split: 'คืนบางส่วนได้เฉพาะที่จ่ายด้วยบัตร',
  note_required: 'ใส่เหตุผลให้ร้านอย่างน้อย 5 ตัวอักษร' }[e?.code] || errorText(e) || 'ทำไม่สำเร็จ ลองอีกครั้ง');

/** A list that loads `limit` at a time: { load(fresh), rows } — fetch(offset) → { rows, total }; draw(rows, total) */
export const pager = ({ fetch, draw, onError, more }) => {
  let rows = [], total = 0, busy = false;
  const load = async (fresh = true) => {
    if (busy) return; busy = true; if (more) more.disabled = true;
    try {
      const r = await fetch(fresh ? 0 : rows.length);
      rows = fresh ? r.rows : [...rows, ...r.rows]; total = r.total ?? rows.length;
      draw(rows, total);
      if (more) more.hidden = rows.length >= total;
    } catch (e) { onError?.(e); } finally { busy = false; if (more) more.disabled = false; }
  };
  return { load, get rows() { return rows; } };
};

export const note = (text, tone = 'info') => `<p class="cn-busy ${tone === 'info' ? 'cn-busy--info' : ''}">${icon('info')}<span>${text}</span></p>`;

/** the signed-in team member (main.js fills it from /api/admin/me): { user, role: support | admin } */
export const who = { user: null, role: null };
