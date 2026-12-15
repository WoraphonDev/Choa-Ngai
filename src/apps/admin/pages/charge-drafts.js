/* Codex: internal charge drafts for platform admins. */
import { adm, askReason } from '../lib.js';
import { modal } from '@gecko-ui-kit/overlays';
import { raw } from '@gecko-ui-kit/components';
import { esc } from '../../../ui.js';

const baht = new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' });
const money = (satang) => baht.format(satang / 100);

const percent = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 4 });

function openBookings(id) {
  modal({
    title: 'ที่มาของค่าคอมมิชชัน',
    body: raw('<div data-bookings aria-live="polite"></div><button class="gk-btn" type="button" data-more hidden>ดูเพิ่ม</button>'),
    onMount(box) {
      const list = box.querySelector('[data-bookings]');
      const more = box.querySelector('[data-more]');
      let offset = 0;
      const load = async () => {
        more.disabled = true;
        if (offset === 0) list.textContent = 'กำลังโหลด…';
        try {
          const { rows, hasBookingSnapshot, bookingCount } = await adm(`/charge-drafts/${id}/bookings?offset=${offset}`);
          if (!hasBookingSnapshot || bookingCount === 0) {
            list.textContent = hasBookingSnapshot ? 'ร่างนี้ไม่มีรายการจอง' : 'ร่างนี้สร้างก่อนระบบบันทึกรายละเอียดรายจอง';
            return;
          }
          if (offset === 0) list.innerHTML = '<div class="gk-table-wrap"><table class="gk-table"><thead><tr><th>เลขจอง</th><th>ฐานคำนวณ</th><th>อัตรา</th><th>ค่าคอมมิชชัน</th></tr></thead><tbody></tbody></table></div>';
          list.querySelector('tbody').insertAdjacentHTML('beforeend', rows.map((booking) =>
            `<tr><td>${esc(booking.bookingRef)}</td><td>${money(booking.totalAmount)}</td><td>${percent.format(booking.commissionRate)}</td><td>${money(booking.commissionAmount)}</td></tr>`).join(''));
          offset += rows.length;
          more.hidden = rows.length === 0 || offset >= bookingCount;
        } catch {
          if (offset === 0) list.textContent = 'โหลดรายละเอียดไม่สำเร็จ';
          more.hidden = false;
          more.textContent = 'ลองอีกครั้ง';
        } finally {
          more.disabled = false;
        }
      };
      more.addEventListener('click', () => { more.textContent = 'ดูเพิ่ม'; load(); });
      load();
    },
  });
}

// Codex: confirm review and set a due date before issuing a permanent invoice.
function openIssuance(id, onIssued) {
  modal({
    title: 'ตรวจร่างและออกใบแจ้งหนี้',
    body: raw(`<form data-issue-form class="cn-form">
      <label class="gk-field"><span>วันครบกำหนด</span><input class="gk-input" type="date" name="dueOn" required></label>
      <label><input type="checkbox" name="reviewed" required> ตรวจรายการและยอดในร่างแล้ว</label>
      <p role="status" data-issue-status></p>
      <button class="gk-btn gk-btn--primary" type="submit">ยืนยันออกใบแจ้งหนี้</button>
    </form>`),
    onMount(box, close) {
      const form = box.querySelector('[data-issue-form]');
      const button = form.querySelector('button');
      const status = form.querySelector('[data-issue-status]');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        button.disabled = true;
        try {
          const invoice = await adm(`/charge-drafts/${id}/invoice`, { method: 'POST',
            body: { dueOn: form.elements.dueOn.value, reviewed: form.elements.reviewed.checked } });
          close();
          await onIssued(invoice.number);
        } catch (err) {
          status.textContent = {
            invoice_not_configured: 'ยังตั้งค่าผู้ออกใบแจ้งหนี้ไม่ครบ',
            missing_shop_billing_address: 'กรุณาเพิ่มที่อยู่ร้านก่อนออกใบแจ้งหนี้',
            bad_invoice_due_date: 'วันครบกำหนดต้องตรงกับหรือหลังวันที่ออกใบแจ้งหนี้',
            invoice_already_issued: 'ร่างนี้มีใบแจ้งหนี้แล้ว',
            draft_not_active: 'ร่างนี้ถูกยกเลิกแล้ว',
            draft_booking_snapshot_missing: 'ร่างนี้ไม่มีรายละเอียดรายจอง ให้ยกเลิกแล้วสร้างร่างใหม่ก่อนออกใบแจ้งหนี้',
          }[err.code] || 'ออกใบแจ้งหนี้ไม่สำเร็จ';
          button.disabled = false;
        }
      });
    },
  });
}

// Codex: record an externally confirmed payment in baht without rounding the entered amount.
function openPayment(invoice, onRecorded) {
  modal({
    title: 'บันทึกรับชำระ',
    body: raw(`<form class="cn-form" data-payment-form>
      <p>ใบแจ้งหนี้ ${esc(invoice.number)} · ยอดคงเหลือ ${money(invoice.balance)}</p>
      <label class="gk-field"><span>ยอดรับ (บาท)</span><input name="amount" class="gk-input" inputmode="decimal" required></label>
      <label class="gk-field"><span>วันที่รับเงิน</span><input name="paidOn" class="gk-input" type="date" min="${esc(invoice.invoiceDate)}" required></label>
      <label class="gk-field"><span>ช่องทาง</span><select name="channel" class="gk-input"><option value="transfer">โอนเงิน</option><option value="cash">เงินสด</option></select></label>
      <label class="gk-field"><span>เลขอ้างอิงรายการรับเงิน</span><input name="reference" class="gk-input" maxlength="100" required></label>
      <p role="status" data-payment-status></p>
      <button type="submit" class="gk-btn gk-btn--primary">บันทึกและออกใบเสร็จ</button>
    </form>`),
    onMount(box, close) {
      const form = box.querySelector('[data-payment-form]');
      const button = form.querySelector('button');
      const status = box.querySelector('[data-payment-status]');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        button.disabled = true;
        try {
          const result = await adm(`/invoices/${invoice.id}/receipts`, { method: 'POST',
            body: Object.fromEntries(new FormData(form)) });
          close();
          await onRecorded(result);
        } catch (err) {
          status.textContent = {
            payment_reference_in_use: 'เลขอ้างอิงนี้ใช้กับรายการอื่นแล้ว',
            checkout_pending: 'รายการนี้รอผลชำระออนไลน์',
            payment_exceeds_balance: 'ยอดรับเกินยอดคงเหลือ',
            bad_payment_date: 'วันที่รับเงินต้องอยู่ตั้งแต่วันออกใบแจ้งหนี้จนถึงวันนี้',
            invalid_payment_amount: 'ยอดรับต้องมากกว่าศูนย์',
            invalid: 'ตรวจจำนวนเงิน ทศนิยม และเลขอ้างอิงแล้วลองอีกครั้ง',
            invoice_not_configured: 'ยังตั้งค่าผู้ออกใบเสร็จไม่ครบ',
          }[err.code] || 'บันทึกรับชำระไม่สำเร็จ';
          button.disabled = false;
        }
      });
    },
  });
}

const draftStatus = (draft) => {
  if (draft.invoiceNumber) return `<b>${esc(draft.invoiceNumber)}</b> · ${draft.balance === 0 ? 'ชำระครบ' : 'ยอดคงเหลือ'} ${money(draft.balance)}
    ${draft.balance > 0 ? `<button type="button" class="gk-btn gk-btn--sm" data-payment="${esc(draft.invoiceId)}"
      data-number="${esc(draft.invoiceNumber)}" data-balance="${draft.balance}" data-invoice-date="${esc(draft.invoiceDate)}">บันทึกรับชำระ</button>` : ''}`;
  if (draft.status === 'void') return `ยกเลิกแล้ว <small>${esc(draft.voidReason || '')}</small>`;
  return `ร่าง <button type="button" class="gk-btn gk-btn--sm" data-issue="${esc(draft.id)}">ออกใบแจ้งหนี้</button>
    <button type="button" class="gk-btn gk-btn--sm" data-void="${esc(draft.id)}">ยกเลิก</button>`;
};

const previousMonth = () => {
  const now = new Date(Date.now() + 7 * 3600000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
};

export default {
  head: () => ({ title: 'ร่างยอดเรียกเก็บ', sub: 'ยอดค่าคอมมิชชันจ่ายที่ร้านและค่าโฆษณาของเดือนที่สิ้นสุดแล้ว' }),
  body: () => `<section class="gk-card cn-setup__card">
    <p class="cn-muted">ตรวจรายการจองและยอดของร้านก่อนยืนยันออกใบแจ้งหนี้</p>
    <form data-create class="cn-form">
      <label class="gk-field"><span>ร้าน</span><select class="gk-input" name="shop" required><option value="">เลือกร้าน</option></select></label>
      <label class="gk-field"><span>เดือน</span><input class="gk-input" type="month" name="month" min="2000-01" max="${previousMonth()}" value="${previousMonth()}" required></label>
      <button class="gk-btn gk-btn--primary" type="submit">สร้างร่าง</button>
    </form>
    <p data-message role="status"></p>
  </section>
  <section class="gk-card cn-setup__card"><h2 class="cn-h3">รายการร่าง</h2><div data-list></div>
    <button class="gk-btn" data-prev hidden>ก่อนหน้า</button><button class="gk-btn" data-next hidden>ถัดไป</button>
  </section>`,
  mount(el) {
    const form = el.querySelector('[data-create]'), msg = el.querySelector('[data-message]'), list = el.querySelector('[data-list]');
    const prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
    let offset = 0, live = true, sequence = 0;
    const load = async () => {
      const seq = ++sequence;
      list.textContent = 'กำลังโหลด…'; prev.hidden = next.hidden = true;
      try {
        const { drafts } = await adm(`/charge-drafts?offset=${offset}`);
        if (!live || seq !== sequence) return;
        list.innerHTML = drafts.length ? `<div class="gk-table-wrap"><table class="gk-table">
          <thead><tr><th>ร้าน</th><th>เดือน</th><th>คอมมิชชัน</th><th>โฆษณา</th><th>รวม</th><th>สถานะ</th></tr></thead>
          <tbody>${drafts.slice(0, 100).map((d) => `<tr><td>${esc(d.nameTh)}</td><td>${esc(String(d.periodMonth).slice(0, 7))}</td>
          <td>${money(d.commission)} <button type="button" class="gk-btn gk-btn--sm" data-booking-draft="${esc(d.id)}">ดูรายการจอง</button></td><td>${money(d.advertising)}</td><td>${money(d.commission + d.advertising)}</td>
          <td>${draftStatus(d)}</td></tr>`).join('')}</tbody></table></div>` : 'ยังไม่มีรายการ';
        prev.hidden = offset === 0; next.hidden = drafts.length <= 100;
      } catch { if (live && seq === sequence) list.textContent = 'โหลดรายการไม่สำเร็จ'; }
    };
    adm('/charge-drafts/shops').then(({ shops }) => {
      if (live) form.elements.shop.insertAdjacentHTML('beforeend', shops.map((s) => `<option value="${esc(s.id)}">${esc(s.nameTh)}</option>`).join(''));
    }).catch(() => { if (live) msg.textContent = 'โหลดรายชื่อร้านไม่สำเร็จ'; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button'); btn.disabled = true;
      try {
        await adm('/charge-drafts', { method: 'POST', body: { shopId: form.elements.shop.value, month: form.elements.month.value } });
        msg.textContent = 'สร้างร่างแล้ว'; offset = 0; await load();
      } catch (err) {
        msg.textContent = err.code === 'empty_or_duplicate_draft' ? 'ไม่มียอดเรียกเก็บ หรือมีร่างเดือนนี้อยู่แล้ว'
          : err.code === 'closed_month_required' ? 'เลือกเดือนที่สิ้นสุดแล้ว' : 'สร้างร่างไม่สำเร็จ';
      } finally { btn.disabled = false; }
    });
    list.addEventListener('click', async (e) => {
      const details = e.target.closest('[data-booking-draft]');
      if (details) { openBookings(details.dataset.bookingDraft); return; }
      const payment = e.target.closest('[data-payment]');
      if (payment) {
        const { payment: id, number, balance, invoiceDate } = payment.dataset;
        openPayment({ id, number, balance: Number(balance), invoiceDate }, (result) => {
          msg.textContent = `บันทึกรับชำระแล้ว · ใบเสร็จ ${result.number}`;
          return load();
        });
        return;
      }
      const issue = e.target.closest('[data-issue]');
      if (issue) {
        openIssuance(issue.dataset.issue, (number) => {
          msg.textContent = `ออกใบแจ้งหนี้ ${number} แล้ว`;
          return load();
        });
        return;
      }
      const btn = e.target.closest('[data-void]'); if (!btn) return;
      const reason = await askReason({ title: 'ยกเลิกร่างยอดเรียกเก็บ', ok: 'ยกเลิกร่าง', danger: true });
      if (!reason) return;
      btn.disabled = true;
      try { await adm(`/charge-drafts/${btn.dataset.void}/void`, { method: 'POST', body: { reason } }); await load(); }
      catch { msg.textContent = 'ยกเลิกร่างไม่สำเร็จ'; btn.disabled = false; }
    });
    prev.addEventListener('click', () => { offset = Math.max(0, offset - 100); load(); });
    next.addEventListener('click', () => { offset += 100; load(); });
    load();
    return () => { live = false; };
  },
};
