/* Read-only commission report shared by the shop and platform. Codex, 2026-12-15. */
import { esc, monthOptions } from '../ui.js';

const monthNow = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
const money = (amount, currency) => new Intl.NumberFormat('th-TH', { style: 'currency', currency: currency.trim() }).format(amount / 100);

export function commissionPage({ fetchReport, t = (s) => s, allShops = false }) {
  return {
    head: () => ({ title: t('รายงานค่าคอมมิชชัน'), sub: t('ยอดจากการจองที่คืนรถแล้วตามเดือนที่คืนรถ') }),
    body: () => `<section class="gk-card cn-setup__card">
      <form data-filter><label>${t('เดือน')} <select class="gk-input" name="month" required>${monthOptions(monthNow())}</select></label>
      <button class="gk-btn gk-btn--primary" type="submit">${t('แสดงรายงาน')}</button></form>
      <p class="cn-muted">${t('รายงานเพื่อดูยอดเท่านั้น ยังไม่ใช่ใบแจ้งหนี้ และไม่รวมค่าธรรมเนียมยกเลิกหรือค่าโฆษณา')}</p>
      <div data-report aria-live="polite"></div>
      <button class="gk-btn" data-prev hidden>${t('ก่อนหน้า')}</button>
      <button class="gk-btn" data-next hidden>${t('ถัดไป')}</button>
    </section>`,
    mount(el) {
      const form = el.querySelector('[data-filter]'), out = el.querySelector('[data-report]');
      const prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
      let offset = 0, activeMonth = monthNow(), sequence = 0;
      const load = async () => {
        const id = ++sequence;
        out.textContent = t('กำลังโหลด…'); prev.hidden = next.hidden = true;
        try {
          const r = await fetchReport(activeMonth, offset);
          if (id !== sequence) return;
          out.innerHTML = r.rows.length ? `<div class="gk-table-wrap"><table class="gk-table"><thead><tr>
            ${allShops ? `<th>${t('ร้าน')}</th>` : ''}<th>${t('การจอง')}</th><th>${t('ค่าคอมมิชชัน')}</th><th>${t('ค่าร้านแนะนำพลัส')}</th><th>${t('ค่าเช่าส่วนต่อ (ไม่คิดค่าคอม)')}</th>
            </tr></thead><tbody>${r.rows.map((row) => `<tr>${allShops ? `<td>${esc(row.nameTh)}</td>` : ''}
            <td>${row.bookings}</td><td>${esc(money(row.commission, row.currency))}</td><td>${esc(money(row.plus, row.currency))}</td><td>${esc(money(Number(row.extended || 0), row.currency))}</td></tr>`).join('')}</tbody></table></div>`
            : `<p class="cn-muted">${t('ไม่มีการคืนรถในเดือนนี้')}</p>`;
          prev.hidden = offset === 0; next.hidden = offset + r.rows.length >= r.total;
        } catch {
          if (id === sequence) { out.textContent = t('โหลดรายงานไม่สำเร็จ ลองอีกครั้ง'); prev.hidden = offset === 0; }
        }
      };
      form.addEventListener('submit', (e) => { e.preventDefault(); activeMonth = form.elements.month.value; offset = 0; load(); });
      prev.addEventListener('click', () => { offset = Math.max(0, offset - 100); load(); });
      next.addEventListener('click', () => { offset += 100; load(); });
      load();
      return () => { sequence++; };
    },
  };
}
