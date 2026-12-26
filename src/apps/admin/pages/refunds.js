/* หลังบ้าน › เงินที่ต้องคืน (server/admin/refunds.js): how much is owed back, and what of it cannot go by itself, with why and since when.
   For admins, as the other pages about money. It only shows: the buttons come with the work that decides (approving, transferring by hand). */
import * as C from '@gecko-ui-kit/components';
import { adm, problem, satang, when } from '../lib.js';
import { esc, icon } from '../../../ui.js';

export const REASONS = {
  stopped: ['หยุดเงินออก', 'ปุ่มคืนเงินในค่าตั้งค่ากลางปิดอยู่ เปิดแล้วระบบส่งต่อเอง', 'warn'],
  over_cap: ['เกินเพดานของวัน', 'รอ admin 2 คนอนุมัติ ขึ้นวันใหม่ไม่ส่งเอง', 'warn'],
  paused: ['พักการส่ง', 'ผู้ให้บริการไม่รับหลายรายการติดกัน อาจเป็นเพราะยอดคงเหลือไม่พอ ระบบจะลองใหม่เอง', 'warn'],
  no_answer: ['ส่งแล้วยังไม่ได้คำตอบ', 'ลองมาแล้วอย่างน้อย 3 ครั้ง อาจเป็นเพราะยอดคงเหลือไม่พอ ระบบยังลองต่อ', 'warn'],
  unknown: ['ไม่รู้ผล', 'เกิน 11 ชั่วโมงแล้ว ระบบไม่ส่งซ้ำ ตรวจกับผู้ให้บริการว่าคืนไปแล้วหรือยัง', 'bad'],
  approval: ['รออนุมัติ', 'คนสั่งคืนแล้ว รอเจ้าของ หรือ admin ครบ 2 คน', 'warn'],
  failed_three: ['ไม่ผ่านครบ 3 ครั้ง', 'ผู้ให้บริการแจ้งว่าคืนไม่ผ่าน ระบบหยุดลองแล้ว', 'bad'],
  not_received: ['ไม่พบเงินก้อนนี้', 'ผู้ให้บริการไม่มีรายการจ่ายนี้ ระบบไม่คืนจนกว่าจะพบ', 'bad'],
  over_days: ['รอทีมงานโอนเอง', 'จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้', 'bad'],
  cannot: ['ผู้ให้บริการไม่ให้คืน', 'ถูกปฏิเสธครบ 3 ครั้ง อาจเป็นเพราะยอดคงเหลือไม่พอ ตรวจกับผู้ให้บริการก่อนโอนเอง', 'bad'],
  disputed: ['ลูกค้าโต้แย้งกับธนาคาร', 'หยุดไว้เพื่อไม่ให้จ่ายสองต่อ', 'bad'],
  mismatch: ['ผลไม่ตรงกับที่ส่ง', 'ยอดหรือเลขไม่ตรง หรือมีการคืนที่ไม่ได้มาจากระบบ', 'bad'],
  amount: ['ยอดไม่ตรง', 'เงินที่เข้าไม่เท่ากับยอดที่ต้องคืน ระบบจึงไม่ส่ง', 'bad'],
  review: ['เงินเข้ารอตรวจ', 'ยอดไม่ตรงหรือไม่รู้ว่าเป็นของการจองไหน ยังไม่ตัดสินว่าต้องคืน', 'bad'],
  late: ['ค้างนานผิดปกติ', 'ยังไม่จบเกินเวลาที่ควร ดูประวัติการแก้ไข', 'warn'],
  not_planned: ['ยังไม่ได้เตรียมส่ง', 'ระบบยังแตกรายการคืนไม่สำเร็จ ดูประวัติการแก้ไข', 'bad'],
  missing: ['ไม่มีรายการคืน', 'ต้องคืนแต่ไม่มีรายการที่จะส่ง แจ้งผู้พัฒนา', 'bad'],
};
const CLOSED = ['ปิดเรื่องแล้ว', 'ลูกค้าได้เงินคืนจากธนาคาร เราไม่คืนอีก', ''];
const PRETEND = ['จ่ายจำลอง', 'ไม่มีเงินจริง จึงไม่มีอะไรให้คืน', ''];
const age = (d) => { const h = (Date.now() - new Date(d)) / 36e5; return h < 1 ? 'ไม่ถึง 1 ชม.' : h < 48 ? `${Math.floor(h)} ชม.` : `${Math.floor(h / 24)} วัน`; };

const whole = (t) => esc(t).replaceAll(' ', '\u00a0');   // on one line, on a phone too

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'เงินที่ต้องคืน', sub: 'ค่าจองที่ต้องคืนลูกค้า และรายการที่ระบบส่งเองไม่ได้' }),
  body: () => '<div class="cn-drafts" data-refunds><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el) {
    const out = el.querySelector('[data-refunds]'); let open = true;
    const load = async () => {
      let d; try { d = await adm('/refunds'); } catch (e) { if (open) out.innerHTML = C.empty('alert', 'โหลดรายการไม่สำเร็จ', problem(e), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return; }
      if (!open) return;
      const t = d.totals, row = (x) => { const [label, why, tone] = x.state === 'pretend' ? PRETEND : x.state === 'closed' ? CLOSED : REASONS[x.reason] ?? [x.reason, '', 'bad'];
        return `<tr><td>${C.tag(label, tone)}<br><small class="cn-muted">${esc(why)}</small></td>
          <td><b>${satang(x.amount)}</b><br>${x.ref ? `<a href="#/bookings/${esc(x.ref)}" class="cn-mono">${esc(x.ref)}</a><br><small class="cn-muted">${esc(x.shop)}</small>` : '<span class="cn-muted">ไม่รู้ว่าเป็นของการจองไหน</span>'}</td>
          <td>${whole(age(x.since))}<br><small class="cn-muted">${whole(when(x.since))}</small></td></tr>`; };
      out.innerHTML = `<div class="gk-kpis">${C.kpi('ต้องคืนทั้งหมด', satang(t.owed))}${C.kpi('คืนแล้ว', satang(t.done))}${C.kpi('กำลังคืน', satang(t.going))}${C.kpi('ยังส่งไม่ได้', satang(t.stuck))}</div>
        ${d.sending ? '' : `<div class="cn-warnbox">${icon('alert')}<span><b>หยุดเงินออกอยู่</b> รายการที่ต้องคืนยังจดไว้ครบแต่ไม่ถูกส่ง · เปิดได้ที่ <a href="#/settings">ค่าตั้งค่ากลาง</a></span></div>`}
        <section class="gk-card"><h2 class="cn-h3">ยังส่งไม่ได้</h2>${d.items.length ? `<div class="gk-table-wrap"><table class="gk-table"><thead><tr><th>เหตุผล</th><th>ยอดและการจอง</th><th>ค้างมา</th></tr></thead><tbody>${d.items.map(row).join('')}</tbody></table></div>`
          : C.empty('check', 'ไม่มีรายการค้าง', 'เงินที่ต้องคืนถูกส่งแล้วหรือกำลังส่ง')}
        ${d.more ? `<p class="cn-muted">ยังมีอีก ${d.more} รายการ แสดงที่ค้างนานสุดก่อน</p>` : ''}${t.pretend ? `<p class="cn-muted">ในยอดที่ต้องคืนทั้งหมดมีที่จ่ายจำลอง ${satang(t.pretend)} ไม่มีเงินจริง</p>` : ''}</section>`;
    };
    out.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) load(); });
    load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000);
    return () => { open = false; clearInterval(timer); };
  },
};
