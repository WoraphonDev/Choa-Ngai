/* Codex: resume card checkout and show the booking and refund status after returning. */
import { api } from '../../../remote.js';
import { esc } from '../../../ui.js';
import { T } from '../../../i18n.js';

const money = new Intl.NumberFormat('th-TH', { style:'currency', currency:'THB' });

export default {
  head: () => ({ title: T('ชำระเงินค่าจองรถ') }),
  body: () => '<section class="gk-card cn-setup__card" data-booking-payment aria-live="polite"></section>',
  mount(el, sub, app, route) {
    const ref = encodeURIComponent(route.params.id);
    const out = el.querySelector('[data-booking-payment]');
    let open = true;
    const load = async () => {
      out.textContent = T('กำลังโหลด…');
      try {
        const data = await api(`/bookings/${ref}/payment`);
        if (!open) return;
        const amount = money.format(data.amount / 100);
        const pending = data.status === 'awaiting_payment';
        out.innerHTML = `<h2>${esc(data.refNo)}</h2><p>${T(pending ? 'รอยืนยันการชำระเงิน' :
          data.status === 'cancelled' ? 'การจองถูกยกเลิก' : 'ชำระเงินแล้ว')} · ${amount}</p>
          ${data.refundAmount ? `<p>${T({succeeded:'คืนเงินแล้ว',failed:'คืนเงินไม่สำเร็จ',pending:'กำลังคืนเงิน'}[data.refundStatus] || 'รอดำเนินการคืนเงิน')} · ${money.format(data.refundAmount / 100)}</p>` : ''}
          ${pending ? `<button type="button" class="gk-btn gk-btn--primary" data-pay-booking>${T('ไปหน้าชำระเงิน')}</button>
            <button type="button" class="gk-btn" data-refresh-payment>${T('ตรวจสถานะอีกครั้ง')}</button>`
            : `<a class="gk-btn" href="#/trips/${ref}">${T('ดูการจอง')}</a>`}
          <p data-payment-message role="status"></p>`;
      } catch {
        if (open) out.textContent = T('โหลดสถานะการชำระเงินไม่สำเร็จ');
      }
    };
    out.addEventListener('click', async (event) => {
      if (event.target.closest('[data-refresh-payment]')) { load(); return; }
      const button = event.target.closest('[data-pay-booking]');
      if (!button) return;
      button.disabled = true;
      try {
        const { url } = await api(`/bookings/${ref}/checkout`,{method:'POST'});
        location.assign(url);
      } catch {
        out.querySelector('[data-payment-message]').textContent = T('เปิดหน้าชำระเงินไม่สำเร็จ กรุณาตรวจสถานะอีกครั้ง');
        button.disabled = false;
      }
    });
    load();
    return () => { open = false; };
  },
};
