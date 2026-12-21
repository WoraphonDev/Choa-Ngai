/* Codex: shared weekly report. All monetary values are satang from the API. */
import { esc, dDM, dDMY } from '../ui.js';

const currency = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });
const money = (n) => currency.format(n / 100);
const states = {
  not_prepared:'รอสร้างรายการ', review:'รออนุมัติ', approved:'อนุมัติแล้ว', unconfirmed:'รอกระทบยอด',
  pending:'รอผล', succeeded:'โอนเข้า Connect แล้ว', failed:'โอนไม่สำเร็จ', reversed:'มีการกลับรายการ',
};

export function weeklyBookingTransfersPage({ loadReport, showShop = false, t = (str) => str }) {
  return {
    head: () => ({ title: t('รายงานรอบจ่ายรายสัปดาห์') }),
    body: () => `<section class="gk-card cn-setup__card">
      <label class="gk-field"><span>${t('เลือกวันที่ในสัปดาห์')}</span><input class="gk-input" type="date" data-week required></label>
      <p data-range></p><p class="cn-muted">${t('จัดเข้ารอบตามวันที่คืนรถ เวลาไทย ยอดโอนแสดงยอดเข้า Stripe Connect')}</p>
      <div data-week-results aria-live="polite"></div>
      <button class="gk-btn" type="button" data-prev hidden>${t('ก่อนหน้า')}</button>
      <button class="gk-btn" type="button" data-next hidden>${t('ถัดไป')}</button>
    </section>`,
    mount(el) {
      const picker = el.querySelector('[data-week]'), range = el.querySelector('[data-range]');
      const out = el.querySelector('[data-week-results]'), prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
      let offset = 0, sequence = 0;
      const load = async () => {
        const request = ++sequence;
        out.textContent = t('กำลังโหลด…');
        prev.hidden = next.hidden = true;
        try {
          let week = picker.value;
          if (week) {
            const date = new Date(week + 'T00:00:00Z');
            date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
            week = date.toISOString().slice(0, 10);
          }
          const report = await loadReport({ week, offset });
          if (request !== sequence) return;
          range.textContent = `${dDM(report.week)} – ${dDMY(report.through)}`;   // Thai days, as on the other pages (SYSTEM-CHECK ข้อ 7)
          if (!picker.value) picker.value = report.week;
          out.innerHTML = report.totals.length ? `
            <div class="gk-table-wrap"><table class="gk-table">
              <caption>${t('สรุปยอดตามรอบ')}</caption><thead><tr>${showShop ? `<th>${t('ร้าน')}</th>` : ''}
              <th>${t('จำนวนการจอง')}</th><th>${t('ยอดลูกค้าชำระ')}</th><th>${t('ค่าคอมมิชชัน')}</th>
              <th>${t('ยอดสุทธิของร้าน')}</th><th>${t('โอนเข้า Connect')}</th><th>${t('กลับรายการแล้ว')}</th></tr></thead>
              <tbody>${report.totals.map(row => `<tr>${showShop ? `<td>${esc(row.shopName)}</td>` : ''}
              <td>${row.bookings}</td><td>${money(row.gross)}</td><td>${money(row.commission)}</td>
              <td>${money(row.net)}</td><td>${money(row.transferred)}</td><td>${money(row.reversed)}</td></tr>`).join('')}</tbody></table></div>
            <div class="gk-table-wrap"><table class="gk-table">
              <caption>${t('รายละเอียดรายจอง')}</caption><thead><tr>${showShop ? `<th>${t('ร้าน')}</th>` : ''}
              <th>${t('หมายเลขการจอง')}</th><th>${t('คืนรถ')}</th><th>${t('ยอดลูกค้าชำระ')}</th><th>${t('ค่าคอมมิชชัน')}</th>
              <th>${t('ยอดสุทธิของร้าน')}</th><th>${t('สถานะ')}</th></tr></thead>
              <tbody>${report.rows.map(row => `<tr>${showShop ? `<td>${esc(row.shopName)}</td>` : ''}
              <td>${esc(row.bookingRef)}</td><td>${esc(row.returnDay ? dDMY(String(row.returnDay).slice(0, 10)) : '—')}</td><td>${money(row.gross)}</td>
              <td>${money(row.commission)}</td><td>${money(row.net)}</td><td>${t(states[row.state] || 'รอตรวจสอบ')}</td></tr>`).join('')}</tbody></table></div>`
            : t('ยังไม่มีรายการจองที่เข้าเงื่อนไขในสัปดาห์นี้');
          next.hidden = !report.hasMore;
        } catch {
          if (request === sequence) { range.textContent = ''; out.textContent = t('โหลดรายงานรอบจ่ายไม่สำเร็จ'); }
        }
        if (request === sequence) prev.hidden = offset === 0;
      };
      picker.addEventListener('change', () => { if (picker.validity.valid) { offset = 0; load(); } });
      prev.addEventListener('click', () => { offset -= 50; load(); });
      next.addEventListener('click', () => { offset += 50; load(); });
      load();
      return () => { sequence++; };
    },
  };
}

export const weeklyTransfersQuery = ({ week, offset }) => new URLSearchParams({ ...(week && { week }), offset }).toString();
