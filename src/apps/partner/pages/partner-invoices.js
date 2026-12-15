/* Codex: owners and managers can download the original PDF for their shop. */
import { api } from '../../../remote.js';
import { store } from '../../../store.js';
import { esc } from '../../../ui.js';
import { T } from '../../../i18n.js';

const money = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });

export default {
  head: () => ({ title: T('ใบแจ้งหนี้') }),
  body: () => `<section class="gk-card cn-setup__card">
    <div data-invoices aria-live="polite"></div>
    <p data-download-status role="status"></p>
    <button class="gk-btn" type="button" data-prev hidden>${T('ก่อนหน้า')}</button>
    <button class="gk-btn" type="button" data-next hidden>${T('ถัดไป')}</button>
  </section>`,
  mount(el) {
    const shop = store.me()?.shops?.[0]?.shopId;
    const out = el.querySelector('[data-invoices]'), status = el.querySelector('[data-download-status]');
    const prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
    let offset = 0;
    let active = true;
    const load = async () => {
      out.textContent = T('กำลังโหลด…');
      prev.hidden = next.hidden = true;
      try {
        const { invoices, hasMore, checkoutEnabled } = await api(`/partner/invoices?offset=${offset}`, { shop });
        if (!active) return;
        out.innerHTML = invoices.length ? `<div class="gk-table-wrap"><table class="gk-table"><thead><tr>
          <th>${T('เลขที่ใบแจ้งหนี้')}</th><th>${T('เดือน')}</th><th>${T('วันครบกำหนด')}</th><th>${T('ยอดตามใบแจ้งหนี้')}</th><th>${T('ยอดคงเหลือ')}</th><th>${T('เอกสาร')}</th>
          </tr></thead><tbody>${invoices.map((invoice) => `<tr><td>${esc(invoice.number)}</td><td>${esc(invoice.periodMonth.slice(0, 7))}</td>
          <td>${esc(invoice.dueOn)}</td><td>${money.format((invoice.subtotal + invoice.vat) / 100)}</td>
          <td>${money.format(invoice.balance / 100)}
          <small>${T(invoice.balance === 0 ? 'ชำระครบ' : invoice.pastDue ? 'เกินกำหนด' : 'รอชำระ')}</small></td>
          <td>${checkoutEnabled && invoice.balance > 0 ? `<button type="button" class="gk-btn gk-btn--primary" data-checkout="${esc(invoice.id)}">${T('ชำระออนไลน์')}</button>` : ''}
          <button type="button" class="gk-btn" data-pdf="${esc(invoice.id)}" data-number="${esc(invoice.number)}">${T('ดาวน์โหลด PDF')}</button>
          <details data-receipts="${esc(invoice.id)}"><summary>${T('ใบเสร็จรับเงิน')}</summary>
            <ul data-receipt-list></ul><p data-receipt-status role="status"></p>
            <button type="button" class="gk-btn gk-btn--sm" data-more-receipts hidden>${T('ดูเพิ่ม')}</button>
          </details></td></tr>`).join('')}</tbody></table></div>`
          : T('ยังไม่มีใบแจ้งหนี้');
        next.hidden = !hasMore;
      } catch {
        if (active) out.textContent = T('โหลดใบแจ้งหนี้ไม่สำเร็จ');
      }
      if (active) prev.hidden = offset === 0;
    };
    // Codex: load receipt pages only after opening the invoice's receipt list.
    const loadReceipts = async (details) => {
      const list = details.querySelector('[data-receipt-list]');
      const note = details.querySelector('[data-receipt-status]');
      const more = details.querySelector('[data-more-receipts]');
      const offset = list.children.length;
      if (more.disabled) return;
      more.disabled = true;
      note.textContent = T('กำลังโหลด…');
      try {
        const invoice = details.dataset.receipts;
        const { receipts, hasMore } = await api(`/partner/invoices/${invoice}/receipts?offset=${offset}`, { shop });
        list.insertAdjacentHTML('beforeend', receipts.map((receipt) => `<li>
          ${esc(receipt.paidOn)} · ${money.format(receipt.amount / 100)}
          <button type="button" class="gk-btn gk-btn--sm" data-pdf="${esc(invoice)}" data-receipt="${esc(receipt.id)}"
            data-number="${esc(receipt.number)}">${esc(receipt.number)} · PDF</button></li>`).join(''));
        note.textContent = offset === 0 && receipts.length === 0 ? T('ยังไม่มีใบเสร็จรับเงิน') : '';
        details.dataset.loaded = 'true';
        more.hidden = !hasMore;
      } catch {
        note.textContent = T('โหลดใบเสร็จรับเงินไม่สำเร็จ');
        more.hidden = false;
      } finally { more.disabled = false; }
    };
    out.addEventListener('toggle', (event) => {
      const details = event.target;
      if (details.matches('[data-receipts]') && details.open && !details.dataset.loaded) loadReceipts(details);
    }, true);
    out.addEventListener('click', async (event) => {
      const checkout = event.target.closest('[data-checkout]');
      if (checkout) {
        checkout.disabled = true;
        status.textContent = '';
        try {
          const { url } = await api(`/partner/invoices/${checkout.dataset.checkout}/checkout`, { method: 'POST', shop });
          location.assign(url);
        } catch (err) {
          status.textContent = T(err.code === 'checkout_pending' ? 'รอยืนยันสถานะการชำระก่อนเริ่มรายการใหม่' : 'เริ่มชำระออนไลน์ไม่สำเร็จ');
          checkout.disabled = false;
        }
        return;
      }
      const more = event.target.closest('[data-more-receipts]');
      if (more) { loadReceipts(more.closest('[data-receipts]')); return; }
      const button = event.target.closest('[data-pdf]');
      if (!button) return;
      button.disabled = true;
      status.textContent = '';
      try {
        const receipt = button.dataset.receipt;
        const suffix = receipt ? `/receipts/${encodeURIComponent(receipt)}/pdf` : '/pdf';
        const response = await fetch(`/api/partner/invoices/${encodeURIComponent(button.dataset.pdf)}${suffix}`, {
          credentials: 'same-origin', headers: { 'x-shop-id': shop },
        });
        if (!response.ok) throw new Error('download failed');
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = button.dataset.number + '.pdf';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        status.textContent = button.dataset.receipt ? T('ดาวน์โหลดใบเสร็จรับเงินไม่สำเร็จ') : T('ดาวน์โหลดใบแจ้งหนี้ไม่สำเร็จ');
      } finally {
        button.disabled = false;
      }
    });
    prev.addEventListener('click', () => { offset -= 50; load(); });
    next.addEventListener('click', () => { offset += 50; load(); });
    load();
    return () => { active = false; };
  },
};
