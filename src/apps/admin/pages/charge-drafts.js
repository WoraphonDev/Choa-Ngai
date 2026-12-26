/* Charge drafts (platform admins): one month at a time, a table of every shop's draft first; a row opens its details
   in a drawer (in place, no page change) with how it adds up, its bookings, and the next step: issue the invoice,
   record a payment, or void the draft. A new draft is made from the header's button. */
import { adm, askReason } from '../lib.js';
import { modal, drawer, toast } from '@gecko-ui-kit/overlays';
import * as C from '@gecko-ui-kit/components';
import { esc, monthOptions } from '../../../ui.js';
import { errorText } from '../../../error-words.js';

const LOCALE = 'th-TH-u-ca-gregory';
const baht = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'THB' });
const money = (satang) => baht.format(satang / 100);
const percent = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 4 });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const day = (iso) => dayFmt.format(new Date(String(iso).slice(0, 10) + 'T00:00:00Z'));
const monthName = (ym) => monthFmt.format(new Date(ym + '-01T00:00:00Z'));
const stamp = (t) => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(new Date(t));
const bangkokToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);

const previousMonth = () => {
  const now = new Date(Date.now() + 7 * 3600000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
};
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/* the page's month and a way for the header button to reach the list */
let month = previousMonth();
let reload = null;

const subtotal = (d) => d.commission + d.advertising + d.plusFee;
/** the draft's state: [label, tag tone] */
const stateOf = (d) => {
  if (d.status === 'void') return ['ยกเลิก', 'plain'];
  if (!d.invoiceNumber) return ['รอตรวจ', 'plain'];
  if (d.balance === 0) return ['ชำระครบ', 'good'];
  if (d.pastDue) return ['เกินกำหนด', 'bad'];
  if (d.balance < d.invoiceTotal) return ['ชำระบางส่วน', 'warn'];
  return ['รอชำระ', 'accent'];
};
const subLine = (d) => {
  if (d.status === 'void') return esc(d.voidReason || '');
  if (d.invoiceNumber) return `${esc(d.invoiceNumber)} · ${d.balance === 0 ? 'ชำระครบ' : `คงเหลือ ${money(d.balance)}`}`;
  return '';
};

/* what needs a hand first: overdue, part paid, unpaid, waiting for review, then paid and voided; larger amounts first */
const URGENCY = ['เกินกำหนด', 'ชำระบางส่วน', 'รอชำระ', 'รอตรวจ', 'ชำระครบ', 'ยกเลิก'];
const byUrgency = (a, b) => URGENCY.indexOf(stateOf(a)[0]) - URGENCY.indexOf(stateOf(b)[0]) || subtotal(b) - subtotal(a);

const ISSUE_ERRORS = {
  invoice_not_configured: 'ยังตั้งค่าผู้ออกใบแจ้งหนี้ไม่ครบ',
  missing_shop_billing_address: 'กรุณาเพิ่มที่อยู่ร้านก่อนออกใบแจ้งหนี้',
  bad_invoice_due_date: 'วันครบกำหนดต้องตรงกับหรือหลังวันที่ออกใบแจ้งหนี้',
  invoice_already_issued: 'ร่างนี้มีใบแจ้งหนี้แล้ว',
  draft_not_active: 'ร่างนี้ถูกยกเลิกแล้ว',
  draft_booking_snapshot_missing: 'ร่างนี้ไม่มีรายละเอียดรายจอง ให้ยกเลิกแล้วสร้างร่างใหม่ก่อนออกใบแจ้งหนี้',
};

// record an externally confirmed payment in baht without rounding the entered amount
function openPayment(invoice, onRecorded) {
  modal({
    title: 'บันทึกรับชำระ',
    body: C.raw(`<form class="cn-form" data-payment-form>
      <p>ใบแจ้งหนี้ ${esc(invoice.number)} · ยอดคงเหลือ ${money(invoice.balance)}</p>
      <label class="gk-field"><span>ยอดรับ (บาท)</span><input name="amount" class="gk-input" inputmode="decimal" required></label>
      <label class="gk-field"><span>วันที่รับเงิน</span><input name="paidOn" class="gk-input" type="date" min="${esc(invoice.invoiceDate)}" max="${bangkokToday()}" required></label>
      <label class="gk-field"><span>ช่องทาง</span><select name="channel" class="gk-input"><option value="transfer">โอนเงิน</option><option value="cash">เงินสด</option></select></label>
      <label class="gk-field"><span>เลขอ้างอิงรายการรับเงิน</span><input name="reference" class="gk-input" maxlength="100" required></label>
      <p role="status" data-payment-status></p>
      <button type="submit" class="gk-btn gk-btn--primary">บันทึกและออกใบเสร็จ</button>
    </form>`),
    onMount(box, close) {
      const form = box.querySelector('[data-payment-form]');
      const button = form.querySelector('[type=submit]');
      const status = box.querySelector('[data-payment-status]');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        button.disabled = true;
        try {
          const result = await adm(`/invoices/${invoice.id}/receipts`, { method: 'POST', body: Object.fromEntries(new FormData(form)) });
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
          }[err.code] || errorText(err) || 'บันทึกรับชำระไม่สำเร็จ';
          button.disabled = false;
        }
      });
    },
  });
}

// a new draft for one shop and a closed month
function openCreate(anchor) {
  modal({
    title: 'สร้างร่างยอดเรียกเก็บ',
    sub: 'ระบบรวมค่าคอมมิชชันจ่ายที่ร้าน ค่าร้านแนะนำพลัส และค่าโฆษณาของร้านในเดือนที่เลือก',
    anchor,
    body: C.raw(`<form class="cn-form" data-create>
      <label class="gk-field"><span>ร้าน</span><select class="gk-input" name="shop" required><option value="">กำลังโหลดรายชื่อร้าน…</option></select></label>
      <label class="gk-field"><span>เดือน</span><select class="gk-input" name="month" required>${monthOptions(previousMonth(), month)}</select></label>
      <p role="status" data-create-status></p>
      <button class="gk-btn gk-btn--primary" type="submit">สร้างร่าง</button>
    </form>`),
    onMount(box, close) {
      const form = box.querySelector('[data-create]'), status = box.querySelector('[data-create-status]');
      const select = form.elements.shop;
      adm('/charge-drafts/shops').then(({ shops }) => {
        select.innerHTML = '<option value="">เลือกร้าน</option>' + shops.map((s) => `<option value="${esc(s.id)}">${esc(s.nameTh)}</option>`).join('');
      }).catch(() => { status.textContent = 'โหลดรายชื่อร้านไม่สำเร็จ'; });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = form.querySelector('[type=submit]');
        button.disabled = true;
        try {
          await adm('/charge-drafts', { method: 'POST', body: { shopId: select.value, month: form.elements.month.value } });
          close();
          month = form.elements.month.value;
          toast('สร้างร่างแล้ว', { icon: 'check' });
          await reload?.();
        } catch (err) {
          status.textContent = err.code === 'empty_or_duplicate_draft' ? 'ไม่มียอดเรียกเก็บ หรือมีร่างเดือนนี้อยู่แล้ว'
            : err.code === 'closed_month_required' ? 'เลือกเดือนที่สิ้นสุดแล้ว' : errorText(err) || 'สร้างร่างไม่สำเร็จ';
          button.disabled = false;
        }
      });
    },
  });
}

/* ---------- the drawer ---------- */

const lines = (d, vatBps) => {
  const vat = d.invoiceNumber ? d.invoiceVat : vatBps == null ? null : Math.round(subtotal(d) * vatBps / 10000);
  const vatLabel = vatBps == null ? 'ภาษีมูลค่าเพิ่ม' : `ภาษีมูลค่าเพิ่ม ${vatBps / 100}%`;
  return `<dl class="cn-draft__lines">
    <div><dt>ค่าคอมมิชชัน ${d.bookingCount} การจอง</dt><dd>${money(d.commission)}</dd></div>
    ${d.plusFee ? `<div><dt>ค่าร้านแนะนำพลัส</dt><dd>${money(d.plusFee)}</dd></div>` : ''}
    <div><dt>ค่าโฆษณา</dt><dd>${money(d.advertising)}</dd></div>
    <div><dt>${vatLabel}</dt><dd>${vat == null ? '<span class="cn-muted">คิดตอนออกใบแจ้งหนี้</span>' : money(vat)}</dd></div>
    <div class="cn-draft__total"><dt>${d.invoiceNumber ? 'ยอดตามใบแจ้งหนี้' : vat == null ? 'ยอดก่อน VAT' : 'ยอดที่จะเรียกเก็บ'}</dt><dd>${vat == null ? money(subtotal(d)) : money(subtotal(d) + vat)}</dd></div>
  </dl>`;
};

const nextStep = (d, vatBps) => {
  if (d.status === 'void') return `<p class="cn-busy">${C.icon('info')}<span><b>ยกเลิกร่างนี้แล้ว</b> ${esc(d.voidReason || '')}</span></p>`;
  if (d.invoiceNumber) {
    const facts = `<dl class="cn-draft__lines">
      <div><dt>ใบแจ้งหนี้</dt><dd>${esc(d.invoiceNumber)}</dd></div>
      <div><dt>ออกเมื่อ</dt><dd>${day(d.invoiceDate)}</dd></div>
      <div><dt>ครบกำหนด</dt><dd>${day(d.dueOn)}</dd></div>
      <div class="cn-draft__total"><dt>คงเหลือ</dt><dd>${money(d.balance)}</dd></div></dl>`;
    return facts + (d.balance > 0 ? `<button type="button" class="gk-btn gk-btn--primary cn-draft__wide" data-payment>บันทึกรับชำระ</button>` : '');
  }
  const total = vatBps == null ? '' : ` ${money(subtotal(d) + Math.round(subtotal(d) * vatBps / 10000))}`;
  return `<form class="cn-form" data-issue>
    <label class="gk-field"><span>วันครบกำหนด</span><input class="gk-input" type="date" name="dueOn" min="${bangkokToday()}" value="${plusDays(bangkokToday(), 30)}" required></label>
    <label class="cn-draft__check"><input type="checkbox" name="reviewed" required> ตรวจยอดและรายการจองแล้ว</label>
    <p role="status" data-issue-status></p>
    <button class="gk-btn gk-btn--primary cn-draft__wide" type="submit">ออกใบแจ้งหนี้${total}</button>
    <button class="gk-btn cn-draft__wide" type="button" data-void>ยกเลิกร่างนี้</button>
  </form>`;
};

function openDraft(d, vatBps) {
  const [label, tone] = stateOf(d);
  drawer({
    title: d.nameTh,
    sub: C.raw(`<span class="cn-draft__sub">${C.tag(label, tone)} รอบบริการ ${monthName(String(d.periodMonth).slice(0, 7))} · ร่างเมื่อ ${stamp(d.createdAt)}</span>`),
    body: C.raw(`<div class="cn-draft">
      ${lines(d, vatBps)}
      <section><h3 class="cn-draft__h">การจองในร่างนี้</h3><div data-bookings aria-live="polite"><p class="cn-muted">กำลังโหลด…</p></div>
        <button class="gk-btn gk-btn--sm" type="button" data-more hidden>ดูเพิ่ม</button></section>
      <section class="cn-draft__next">${nextStep(d, vatBps)}</section>
    </div>`),
    onMount(box, close) {
      const list = box.querySelector('[data-bookings]'), more = box.querySelector('[data-more]');
      let offset = 0;
      const loadBookings = async () => {
        more.disabled = true;
        try {
          const { rows, hasBookingSnapshot, bookingCount } = await adm(`/charge-drafts/${d.id}/bookings?offset=${offset}`);
          if (!hasBookingSnapshot || bookingCount === 0) {
            list.innerHTML = `<p class="cn-muted">${hasBookingSnapshot ? 'ร่างนี้ไม่มีรายการจอง' : 'ร่างนี้สร้างก่อนระบบบันทึกรายละเอียดรายจอง'}</p>`;
            return;
          }
          if (offset === 0) list.innerHTML = '<ul class="cn-draft__bookings"></ul>';
          list.querySelector('ul').insertAdjacentHTML('beforeend', rows.map((b) => `<li><span>${esc(b.bookingRef)}</span>
            <span class="cn-muted">${money(b.totalAmount)} × ${percent.format(b.commissionRate)} = <b>${money(b.commissionAmount)}</b>${b.plusRate == null ? '' : `<br>พลัส ${money(b.plusBase)} × ${percent.format(b.plusRate)} = <b>${money(b.plusAmount)}</b>`}</span></li>`).join(''));
          offset += rows.length;
          more.hidden = rows.length === 0 || offset >= bookingCount;
          more.textContent = 'ดูเพิ่ม';
        } catch {
          if (offset === 0) list.innerHTML = '<p class="cn-muted">โหลดรายการจองไม่สำเร็จ</p>';
          more.hidden = false;
          more.textContent = 'ลองอีกครั้ง';
        } finally { more.disabled = false; }
      };
      more.addEventListener('click', loadBookings);
      loadBookings();

      const done = async (text) => { close(); toast(text, { icon: 'check' }); await reload?.(); };
      box.querySelector('[data-payment]')?.addEventListener('click', () => openPayment(
        { id: d.invoiceId, number: d.invoiceNumber, balance: d.balance, invoiceDate: d.invoiceDate },
        (result) => done(`บันทึกรับชำระแล้ว · ใบเสร็จ ${result.number}`)));
      const form = box.querySelector('[data-issue]');
      if (!form) return;
      const status = form.querySelector('[data-issue-status]');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = form.querySelector('[type=submit]');
        button.disabled = true;
        try {
          const invoice = await adm(`/charge-drafts/${d.id}/invoice`, { method: 'POST',
            body: { dueOn: form.elements.dueOn.value, reviewed: form.elements.reviewed.checked } });
          await done(`ออกใบแจ้งหนี้ ${invoice.number} แล้ว`);
        } catch (err) {
          status.textContent = ISSUE_ERRORS[err.code] || errorText(err) || 'ออกใบแจ้งหนี้ไม่สำเร็จ';
          button.disabled = false;
        }
      });
      form.querySelector('[data-void]').addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const reason = await askReason({ title: 'ยกเลิกร่างยอดเรียกเก็บ', ok: 'ยกเลิกร่าง', danger: true });
        if (!reason) return;
        button.disabled = true;
        try { await adm(`/charge-drafts/${d.id}/void`, { method: 'POST', body: { reason } }); await done('ยกเลิกร่างแล้ว'); }
        catch { status.textContent = 'ยกเลิกร่างไม่สำเร็จ'; button.disabled = false; }
      });
    },
  });
}

/* ---------- the page ---------- */

const kpis = (drafts) => {
  const waiting = drafts.filter((d) => d.status !== 'void' && !d.invoiceNumber);
  const issued = drafts.filter((d) => d.invoiceNumber);
  const owing = issued.filter((d) => d.balance > 0);
  const late = owing.filter((d) => d.pastDue).length;
  const sum = (rows, f) => rows.reduce((n, d) => n + f(d), 0);
  return `<div class="gk-kpis">
    <div class="gk-kpi"><small>รอตรวจ</small><b>${waiting.length} ร้าน</b><span class="gk-kpi__sub">${money(sum(waiting, subtotal))} ก่อน VAT</span></div>
    <div class="gk-kpi"><small>ออกใบแจ้งหนี้แล้ว</small><b>${issued.length} ใบ</b><span class="gk-kpi__sub">${money(sum(issued, (d) => d.invoiceTotal))}</span></div>
    <div class="gk-kpi${late ? ' gk-kpi--bad' : ''}"><small>ค้างชำระ</small><b>${money(sum(owing, (d) => d.balance))}</b><span class="gk-kpi__sub">${owing.length} ใบ${late ? ` · เกินกำหนด ${late}` : ''}</span></div>
    <div class="gk-kpi"><small>ยกเลิก</small><b>${drafts.filter((d) => d.status === 'void').length}</b><span class="gk-kpi__sub">ในเดือนนี้</span></div>
  </div>`;
};

const table = (drafts) => `<div class="gk-card cn-drafts__card"><div class="gk-table-wrap"><table class="gk-table cn-drafts__table">
  <thead><tr><th>ร้าน</th><th class="cn-num cn-drafts__count">การจอง</th><th class="cn-num">ยอดก่อน VAT</th><th>สถานะ</th></tr></thead>
  <tbody>${drafts.map((d) => { const [label, tone] = stateOf(d); return `<tr data-row="${esc(d.id)}">
    <td><button type="button" class="cn-drafts__open" data-open="${esc(d.id)}">${esc(d.nameTh)}</button>${subLine(d) ? `<small class="cn-drafts__sub">${subLine(d)}</small>` : ''}</td>
    <td class="cn-num cn-drafts__count">${d.bookingCount}</td><td class="cn-num">${money(subtotal(d))}</td><td>${C.tag(label, tone)}</td></tr>`; }).join('')}</tbody>
</table></div></div>`;

export default {
  head: () => ({ title: 'ร่างยอดเรียกเก็บ', sub: 'ค่าคอมมิชชันจ่ายที่ร้าน ค่าร้านแนะนำพลัส และค่าโฆษณาของเดือนที่ปิดแล้ว ตรวจแล้วออกใบแจ้งหนี้',
    actions: C.btn('สร้างร่าง', { variant: 'primary', icon: 'plus', attrs: 'data-create-draft' }) }),
  headMount: (el) => el.querySelector('[data-create-draft]')?.addEventListener('click', (e) => openCreate(e.currentTarget)),
  body: () => `<div class="cn-drafts">
    <div class="cn-drafts__bar">
      <label class="gk-field cn-drafts__month"><span>เดือน</span><select class="gk-input" data-month aria-label="เดือน">${monthOptions(previousMonth(), month)}</select></label>
    </div>
    <div data-kpis></div>
    <div data-list aria-live="polite"><p class="cn-muted">กำลังโหลด…</p></div>
    <button class="gk-btn" type="button" data-next hidden>ดูเพิ่ม</button>
  </div>`,
  mount(el) {
    const list = el.querySelector('[data-list]'), kpiBox = el.querySelector('[data-kpis]');
    const monthInput = el.querySelector('[data-month]'), next = el.querySelector('[data-next]');
    let drafts = [], vatBps = null, live = true, sequence = 0;
    const draw = () => {
      kpiBox.innerHTML = drafts.length ? kpis(drafts) : '';
      list.innerHTML = drafts.length ? table(drafts)
        : `<div class="gk-card">${C.empty('file', `ยังไม่มีร่างของ${monthName(month)}`, 'กดสร้างร่างที่มุมขวาบนเพื่อรวมยอดของร้าน')}</div>`;
    };
    const load = async (append = false) => {
      const seq = ++sequence;
      if (!append) { drafts = []; list.innerHTML = '<p class="cn-muted">กำลังโหลด…</p>'; kpiBox.innerHTML = ''; }
      next.hidden = true;
      try {
        const page = await adm(`/charge-drafts?month=${month}&offset=${drafts.length}`);
        if (!live || seq !== sequence) return;
        vatBps = page.vatBps;
        drafts = drafts.concat(page.drafts.slice(0, 100)).sort(byUrgency);
        next.hidden = page.drafts.length <= 100;
        draw();
      } catch { if (live && seq === sequence) list.innerHTML = '<p class="cn-muted">โหลดรายการไม่สำเร็จ</p>'; }
    };
    reload = () => { if (![...monthInput.options].some((o) => o.value === month)) monthInput.innerHTML = monthOptions(previousMonth(), month);
      monthInput.value = month; monthInput.__dd?.sync(); return load(); };
    monthInput.addEventListener('change', () => { if (!monthInput.value) return; month = monthInput.value; load(); });
    list.addEventListener('click', (event) => {
      const row = event.target.closest('[data-row]');
      if (!row) return;
      const d = drafts.find((x) => x.id === row.dataset.row);
      if (d) openDraft(d, vatBps);
    });
    next.addEventListener('click', () => load(true));
    load();
    return () => { live = false; reload = null; };
  },
};
