/* Codex: monitor unpaid and overdue invoices from one back-office list. */
import { adm } from '../lib.js';
import { esc } from '../../../ui.js';

const money = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });

export default {
  head: () => ({ title: 'ใบแจ้งหนี้ค้างชำระ' }),
  body: () => `<section class="gk-card cn-setup__card">
    <label>สถานะ <select class="gk-input" data-filter><option value="all">ค้างชำระทั้งหมด</option><option value="overdue">เกินกำหนด</option></select></label>
    <div data-outstanding aria-live="polite"></div>
    <button type="button" class="gk-btn" data-prev hidden>ก่อนหน้า</button>
    <button type="button" class="gk-btn" data-next hidden>ถัดไป</button>
  </section>`,
  mount(el) {
    const out = el.querySelector('[data-outstanding]'), filter = el.querySelector('[data-filter]');
    const prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
    let offset = 0, sequence = 0;
    const load = async () => {
      const request = ++sequence;
      out.textContent = 'กำลังโหลด…';
      prev.hidden = next.hidden = true;
      try {
        const { rows, hasMore } = await adm(`/invoices/outstanding?offset=${offset}&filter=${filter.value}`);
        if (request !== sequence) return;
        out.innerHTML = rows.length ? `<div class="gk-table-wrap"><table class="gk-table">
          <thead><tr><th>ร้าน</th><th>ใบแจ้งหนี้</th><th>วันครบกำหนด</th><th>ยอดคงเหลือ</th><th>สถานะ</th></tr></thead>
          <tbody>${rows.map((row) => `<tr><td>${esc(row.nameTh)}</td><td>${esc(row.number)}</td><td>${esc(row.dueOn)}</td>
          <td>${money.format(row.balance / 100)}</td><td>${row.overdue ? 'เกินกำหนด' : 'รอชำระ'}
          ${row.checkoutPending ? ' · รอผลชำระออนไลน์' : ''}</td></tr>`).join('')}</tbody></table></div>`
          : 'ไม่มีใบแจ้งหนี้ตามสถานะที่เลือก';
        next.hidden = !hasMore;
      } catch {
        if (request === sequence) out.textContent = 'โหลดรายการไม่สำเร็จ';
      }
      if (request === sequence) prev.hidden = offset === 0;
    };
    filter.addEventListener('change', () => { offset = 0; load(); });
    prev.addEventListener('click', () => { offset -= 50; load(); });
    next.addEventListener('click', () => { offset += 50; load(); });
    load();
    return () => { sequence++; };
  },
};
