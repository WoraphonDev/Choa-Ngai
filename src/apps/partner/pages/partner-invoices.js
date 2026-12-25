/* The shop's invoices from Easy Rent (owners and managers). "To pay" shows each unpaid invoice as a card with how it adds
   up and the pay button first, "history" lists the paid ones with their PDFs and receipts. A wide page shows the two side
   by side; a narrow one shows them as two tabs (styles.css switches on the width of .cn-invs). */
import { api } from '../../../remote.js';
import { store } from '../../../store.js';
import { esc } from '../../../ui.js';
import { T, LOCALE } from '../../../i18n.js';
import * as C from '@gecko-ui-kit/components';
import { errorText } from '../../../error-words.js';

const baht = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'THB' });
const money = (satang) => baht.format(satang / 100);
const day = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const date = (iso) => day.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
const period = (iso) => monthName.format(new Date(iso.slice(0, 7) + '-01T00:00:00Z'));

const total = (inv) => inv.subtotal + inv.vat;
const paid = (inv) => total(inv) - inv.balance;

/** the tag on an unpaid invoice: overdue, due today, due in n days */
const dueTag = (inv) => {
  if (inv.pastDue) return `<span class="gk-tag gk-tag--bad">${T('เกินกำหนด {n} วัน', { n: -inv.daysToDue })}</span>`;
  if (inv.daysToDue === 0) return `<span class="gk-tag gk-tag--warn">${T('ครบกำหนดวันนี้')}</span>`;
  return `<span class="gk-tag">${T('ครบกำหนดในอีก {n} วัน', { n: inv.daysToDue })}</span>`;
};

const receipts = (inv) => `<details class="cn-inv__receipts" data-receipts="${esc(inv.id)}"><summary>${T('ใบเสร็จรับเงิน')}</summary>
  <ul data-receipt-list></ul><p class="cn-muted" data-receipt-status role="status"></p>
  <button type="button" class="gk-btn gk-btn--sm" data-more-receipts hidden>${T('ดูเพิ่ม')}</button></details>`;

const pdfButton = (inv, cls = '') => `<button type="button" class="gk-btn ${cls}" data-pdf="${esc(inv.id)}" data-number="${esc(inv.number)}">
  ${C.icon('download')}<span>${T('ดาวน์โหลดใบแจ้งหนี้ PDF')}</span></button>`;

const dueCard = (inv, checkout) => `<article class="gk-card cn-inv${inv.pastDue ? ' cn-inv--late' : ''}">
  <header class="cn-inv__head"><h2 class="cn-inv__month">${T('รอบบริการ {month}', { month: period(inv.periodMonth) })}</h2>${dueTag(inv)}</header>
  <p class="cn-inv__amount">${money(inv.balance)}</p>
  <dl class="cn-inv__lines">
    ${inv.commission || !inv.plusFee ? `<div><dt>${T('ค่าคอมมิชชัน {n} การจอง', { n: inv.bookingCount })}</dt><dd>${money(inv.commission)}</dd></div>` : ''}
    ${inv.plusFee ? `<div><dt>${T('ค่าร้านแนะนำพลัส')}</dt><dd>${money(inv.plusFee)}</dd></div>` : ''}
    <div><dt>${T('ค่าโฆษณา')}</dt><dd>${money(inv.advertising)}</dd></div>
    <div><dt>${T('ภาษีมูลค่าเพิ่ม')}</dt><dd>${money(inv.vat)}</dd></div>
    ${paid(inv) > 0 ? `<div><dt>${T('ชำระแล้ว')}</dt><dd>−${money(paid(inv))}</dd></div>` : ''}
  </dl>
  <p class="cn-inv__meta">${esc(inv.number)} · ${T('ออก {date}', { date: date(inv.issuedOn) })} · ${T('ครบกำหนด {date}', { date: date(inv.dueOn) })}</p>
  <div class="cn-inv__actions">
    ${checkout ? `<button type="button" class="gk-btn gk-btn--primary" data-checkout="${esc(inv.id)}">${C.icon('qr')}<span>${T('ชำระด้วยพร้อมเพย์ / บัตร')}</span></button>` : ''}
    ${pdfButton(inv)}
  </div>
  ${paid(inv) > 0 ? receipts(inv) : ''}
</article>`;

/* paying by bank transfer: where to, from the back office's settings, or whom to ask while they are not set */
const payHow = (t) => `<section class="gk-card cn-inv__pay"><h3 class="cn-h4">${T('วิธีชำระ: โอนเงิน')}</h3>${t ? `<dl class="cn-inv__lines">
    <div><dt>${T('ธนาคาร')}</dt><dd>${esc(t.bank)}</dd></div><div><dt>${T('ชื่อบัญชี')}</dt><dd>${esc(t.name)}</dd></div><div><dt>${T('เลขบัญชี')}</dt><dd>${esc(t.no)}</dd></div></dl>
  <p class="cn-muted">${T('โอนตามยอดในใบแจ้งหนี้ แล้วส่งหลักฐานพร้อมเลขที่ใบแจ้งหนี้ให้ทีมงาน ใบเสร็จจะขึ้นในประวัติเมื่อทีมงานบันทึกแล้ว')}</p>`
  : `<p class="cn-muted">${T('ติดต่อทีมงานเพื่อขอเลขบัญชีสำหรับโอน พร้อมแจ้งเลขที่ใบแจ้งหนี้')}</p>`}</section>`;

const historyRow = (inv) => `<li class="cn-inv__row">
  <div class="cn-inv__row-main">
    <div class="cn-inv__head"><b>${esc(period(inv.periodMonth))}</b><span class="gk-tag gk-tag--good">${T('ชำระครบ')}</span></div>
    <p class="cn-inv__meta">${esc(inv.number)} · ${money(total(inv))}</p>
  </div>
  <div class="cn-inv__row-actions">
    <button type="button" class="gk-btn gk-btn--sm" data-pdf="${esc(inv.id)}" data-number="${esc(inv.number)}">${C.icon('download')}<span>PDF</span></button>
  </div>
  ${receipts(inv)}
</li>`;

export default {
  head: () => ({ title: T('ใบแจ้งหนี้') }),
  body: () => `<div class="cn-invs" data-tab="due">
    <div data-tabs></div>
    <div data-invoices aria-live="polite"><p class="cn-muted">${T('กำลังโหลด…')}</p></div>
    <p data-download-status role="status" class="cn-muted"></p>
  </div>`,
  mount(el) {
    const shop = store.me()?.shops?.[0]?.shopId;
    const out = el.querySelector('[data-invoices]'), tabs = el.querySelector('[data-tabs]');
    const status = el.querySelector('[data-download-status]');
    let invoices = [], hasMore = false, checkout = false, transfer = null, tab = null, active = true;

    const root = el.querySelector('.cn-invs');
    const draw = () => {
      const due = invoices.filter((inv) => inv.balance > 0);
      const done = invoices.filter((inv) => inv.balance === 0);
      tab ??= due.length ? 'due' : 'history';
      root.dataset.tab = tab;
      tabs.innerHTML = C.seg('tab', [['due', T('ต้องชำระ'), '', due.length || ''], ['history', T('ประวัติ')]], tab);
      C.bindSeg(tabs, (name, value) => { tab = value; root.dataset.tab = value; status.textContent = ''; });
      out.innerHTML = `<section class="cn-invs__pane cn-invs__pane--due">
          <h2 class="cn-invs__label">${due.length ? T('ต้องชำระ · {n} ใบ', { n: due.length }) : T('ต้องชำระ')}</h2>
          ${due.length
            ? `<div class="cn-invs__due">${due.map((inv) => dueCard(inv, checkout)).join('')}</div>
              ${payHow(transfer)}`
            : `<div class="gk-card">${C.empty('check', T('ไม่มียอดค้างชำระ'), T('ใบแจ้งหนี้ที่ชำระแล้วอยู่ในประวัติ'))}</div>`}
        </section>
        <section class="cn-invs__pane cn-invs__pane--history">
          <h2 class="cn-invs__label">${T('ประวัติ')}</h2>
          ${done.length || hasMore
            ? `<ul class="gk-card cn-invs__history">${done.map(historyRow).join('')}</ul>
              ${hasMore ? `<button type="button" class="gk-btn" data-more-invoices>${T('ดูเพิ่ม')}</button>` : ''}`
            : `<div class="gk-card">${C.empty('file', T('ยังไม่มีใบแจ้งหนี้ที่ชำระแล้ว'))}</div>`}
        </section>`;
    };

    const load = async () => {
      try {
        const page = await api(`/partner/invoices?offset=${invoices.length}`, { shop });
        if (!active) return;
        invoices = invoices.concat(page.invoices);
        hasMore = page.hasMore;
        checkout = page.checkoutEnabled; transfer = page.transfer;
        draw();
      } catch {
        if (active) out.innerHTML = `<p class="cn-muted">${T('โหลดใบแจ้งหนี้ไม่สำเร็จ')}</p>`;
      }
    };

    // receipts load only when their list is opened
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
        const page = await api(`/partner/invoices/${invoice}/receipts?offset=${offset}`, { shop });
        list.insertAdjacentHTML('beforeend', page.receipts.map((receipt) => `<li>
          <span>${esc(date(receipt.paidOn))} · ${money(receipt.amount)}</span>
          <button type="button" class="gk-btn gk-btn--sm" data-pdf="${esc(invoice)}" data-receipt="${esc(receipt.id)}"
            data-number="${esc(receipt.number)}">${C.icon('download')}<span>${esc(receipt.number)}</span></button></li>`).join(''));
        note.textContent = offset === 0 && page.receipts.length === 0 ? T('ยังไม่มีใบเสร็จรับเงิน') : '';
        details.dataset.loaded = 'true';
        more.hidden = !page.hasMore;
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
      const more = event.target.closest('[data-more-invoices]');
      if (more) { more.disabled = true; await load(); return; }
      const pay = event.target.closest('[data-checkout]');
      if (pay) {
        pay.disabled = true;
        status.textContent = '';
        try {
          const { url } = await api(`/partner/invoices/${pay.dataset.checkout}/checkout`, { method: 'POST', shop });
          location.assign(url);
        } catch (err) {
          status.textContent = T(err.code === 'checkout_pending' ? 'รอยืนยันสถานะการชำระก่อนเริ่มรายการใหม่' : errorText(err) || 'เริ่มชำระออนไลน์ไม่สำเร็จ');
          pay.disabled = false;
        }
        return;
      }
      const moreReceipts = event.target.closest('[data-more-receipts]');
      if (moreReceipts) { loadReceipts(moreReceipts.closest('[data-receipts]')); return; }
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
    load();
    return () => { active = false; };
  },
};
