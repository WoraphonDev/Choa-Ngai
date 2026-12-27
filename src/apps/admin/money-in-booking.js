/* หน้าการจอง › เงินที่เข้า (server/admin/money.js GET /bookings/:ref/money): every payment that came in for a rental, what it was used for, and where what goes back is. For
   all who may open the booking; giving money back outside the rules is an admin's (the server says when: offRule). */
import * as C from '@gecko-ui-kit/components';
import { adm, problem, satang, when, who } from './lib.js';
import { because, offRule, refLink } from './money-acts.js';
import { REASONS } from './pages/refunds.js';
import { valueName } from './audit-words.js';
import { methodName } from '../../data/money-words.js';
import { esc } from '../../ui.js';

const FOR = { booking: 'ค่าจอง', dates: 'ส่วนต่างเปลี่ยนวัน', part: 'ค่าจองของวันที่ต่อ' };
const STATE = { done: ['คืนแล้ว', 'good'], going: ['กำลังคืน', 'accent'], closed: ['ปิดเรื่อง ไม่คืน', ''] };
const payHTML = (p) => {
  const [used, tone] = p.pretend ? ['จ่ายจำลอง ไม่มีเงินจริง', ''] : p.used === 'applied' ? ['ใช้กับการจองแล้ว', 'good'] : p.used === 'review' ? ['รอคนตรวจ', 'bad'] : ['ไม่ได้ใช้ ต้องคืน', 'warn'];
  return `<li><div class="cn-adm__row"><span><b>${satang(p.amount)}</b> ${FOR[p.for] ?? 'เงินเข้า'}${p.partRef ? ` <small>${refLink(p.partRef)}</small>` : ''}</span>${C.tag(used, tone)}</div>
    <small class="cn-muted">${[when(p.paidAt), methodName(p.method), p.used !== 'applied' && p.why && esc(valueName(p.why, 'outcome_reason') ?? ''), p.movedFrom && `จ่ายไว้กับการจองเดิม ${refLink(p.movedFrom)}`, p.disputed && 'ลูกค้าโต้แย้งกับธนาคาร'].filter(Boolean).join(' · ')}</small>
    ${p.refunds.length ? `<ul class="cn-mny__back">${p.refunds.map((r) => { const [label, t] = STATE[r.state] ?? (REASONS[r.reason] ? [REASONS[r.reason][0], REASONS[r.reason][2]] : ['ต้องให้คนตรวจ', 'bad']); return `<li>${C.tag(label, t)} ${satang(r.amount)} ${because(r.because)} <small class="cn-muted">${when(r.at)}</small></li>`; }).join('')}</ul>` : ''}</li>`;
};
export function moneyIn(box, ref) {
  let open = true;
  const load = async () => {
    let d; try { d = await adm(`/bookings/${encodeURIComponent(ref)}/money`); } catch (e) { if (open) box.innerHTML = `<h2 class="cn-h3">เงินที่เข้า</h2>${C.empty('alert', 'โหลดไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { size: 'sm', attrs: 'data-again' }))}`; return; }
    if (!open) return;
    const back = who.role === 'admin' && d.payments.some((p) => p.refunds.length);
    box.innerHTML = `<h2 class="cn-h3">เงินที่เข้า</h2>${d.payments.length ? `<ul class="cn-mny__in">${d.payments.map(payHTML).join('')}</ul>` : '<p class="cn-muted">ยังไม่มีเงินเข้า</p>'}
      ${back || d.offRule ? `<div class="cn-prev__acts">${back ? `<a class="gk-btn gk-btn--sm" href="#/refunds?q=${encodeURIComponent(ref)}"><span>ดูที่เงินที่ต้องคืน</span></a>` : ''}${d.offRule ? C.btn('คืนเงินนอกกติกา', { size: 'sm', attrs: 'data-off' }) : ''}</div>` : ''}`;
    box.querySelector('[data-off]')?.addEventListener('click', async () => { if (await offRule(ref, d.offRule)) load(); });
  };
  box.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) load(); });
  load(); return () => { open = false; };
}
