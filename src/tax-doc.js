/* The full tax invoice of a booking (Revenue Code s.86/4) as a sheet to read and print, for the traveller, the shop, and
   whoever has the link in the email. The server says what is on it (server/lib/tax-invoice.js docOf, satang).
   The sheet is always in Thai, it is a Thai tax paper; the words around it follow the page's language.
   Until the shop issues it, it is stamped "ตัวอย่าง" and has no number. */
import * as C from '@gecko-ui-kit/components';
import { modal, reader } from '@gecko-ui-kit/overlays';
import { addressLine } from './data/address.js';
import { bahtText, taxIdText } from './data/tax-invoice.js';
import { T } from './i18n.js';
import { pdfView } from './pdf-view.js';
import { esc, icon } from './ui.js';
import { BRAND } from './data/brand.js';

const n2 = (satang) => (satang / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const thDay = (at, month = 'long') => new Date(at).toLocaleDateString('th-TH', { day: 'numeric', month, year: 'numeric', timeZone: 'Asia/Bangkok' });
/* the seller always says which of its places it is, a person too: every one registered for VAT must (ประกาศอธิบดีฯ VAT ฉบับที่ 199 ข้อ 8).
   A buyer who is a person has given no branch */
const branch = (p, seller) => (p.type !== 'company' && !seller ? '' : p.branchCode === '00000' ? 'สำนักงานใหญ่' : `สาขาที่ ${p.branchCode}`);
const blank = '<i class="cn-tx__blank">ยังไม่ได้กรอก</i>';
const partyHTML = (p, seller = false) => `<b>${esc(p.name) || blank}</b><p>${esc(addressLine(p.address)) || blank}</p>
  ${p.taxId || p.type === 'company' ? `<p>เลขประจำตัวผู้เสียภาษี ${esc(taxIdText(p.taxId)) || blank}</p>` : ''}${branch(p, seller) ? `<p>${esc(branch(p, seller))}</p>` : ''}`;

/** copy: the one the shop keeps */
export const taxDocHTML = (d, { copy = false } = {}) => {
  const span = (p) => `${thDay(p.from, 'short')} – ${thDay(p.to, 'short')} · ${p.days} วัน`, when = span(d.booked ?? d.period);
  const lineOf = { bike: (i) => [`ค่าเช่ารถจักรยานยนต์ ${i.name}`, when, `${i.qty} คัน`], addon: (i) => [i.name, '', String(i.qty)],
    bike_more: (i) => [`ค่าเช่ารถจักรยานยนต์ส่วนต่อ ${i.name}`, span(i.period), `${i.qty} คัน`], addon_more: (i) => [`${i.name} (ส่วนต่อ)`, span(i.period), String(i.qty)],
    rent: () => ['ค่าเช่ารถจักรยานยนต์และบริการเสริม', when, '1'] };
  return `<article class="cn-tx" lang="th">${d.issued ? '' : '<div class="cn-tx__stamp" aria-hidden="true">ตัวอย่าง</div>'}
    <header class="cn-tx__top"><div class="cn-tx__shop"><span>${icon('moto')}</span><b>${esc(d.shopName)}<small>จองผ่าน ${BRAND}</small></b></div>
      <div class="cn-tx__title"><h2>ใบกำกับภาษี / ใบเสร็จรับเงิน</h2><small>TAX INVOICE / RECEIPT</small><em>${copy ? 'สำเนา' : 'ต้นฉบับ'} · เอกสารออกเป็นชุด</em></div></header>
    <dl class="cn-tx__meta"><div><dt>เลขที่</dt><dd>${esc(d.docNo) || 'ร้านเป็นผู้ออกเลขที่'}</dd></div><div><dt>วันที่ออก</dt><dd>${d.issuedOn ? thDay(d.issuedOn) : '–'}</dd></div>
      <div><dt>เลขการจอง</dt><dd>${esc(d.ref) || '–'}</dd></div></dl>
    <div class="cn-tx__parties"><section><h3>ผู้ขาย</h3>${d.seller ? partyHTML(d.seller, true) : `<b>${esc(d.shopName)}</b><p>ชื่อจดทะเบียน ที่อยู่ และเลขประจำตัวผู้เสียภาษีของร้านจะขึ้นเมื่อร้านออกเอกสาร</p>`}</section>
      <section><h3>ผู้ซื้อ</h3>${partyHTML(d.buyer)}</section></div>
    <table class="cn-tx__items"><thead><tr><th>#</th><th>รายการ</th><th>จำนวน</th><th>ราคา/หน่วย</th><th>จำนวนเงิน</th></tr></thead>
      <tbody>${d.items.map((i, n) => { const [name, sub, qty] = lineOf[i.kind](i); return `<tr><td>${n + 1}</td><td>${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</td><td>${esc(qty)}</td><td>${n2(i.price)}</td><td>${n2(i.amount)}</td></tr>`; }).join('')}</tbody></table>
    <div class="cn-tx__sum"><p class="cn-tx__words"><small>จำนวนเงินตัวอักษร</small><b>${bahtText(d.total)}</b></p>
      <dl>${d.discount ? `<div><dt>ส่วนลด</dt><dd>−${n2(d.discount)}</dd></div>` : ''}<div><dt>มูลค่าก่อนภาษี</dt><dd>${n2(d.base)}</dd></div><div><dt>ภาษีมูลค่าเพิ่ม 7%</dt><dd>${n2(d.vat)}</dd></div>
        <div class="is-total"><dt>รวมทั้งสิ้น (บาท)</dt><dd>${n2(d.total)}</dd></div></dl></div>
    <p class="cn-tx__note">ราคาต่อหน่วยรวมภาษีมูลค่าเพิ่มแล้ว · ${d.paid.by === 'online' ? 'ชำระออนไลน์' : 'ชำระที่ร้าน'}${d.paid.on ? ` ${thDay(d.paid.on)}` : ''}${d.deposit ? `<br>เงินมัดจำ ${n2(d.deposit)} บาท เป็นเงินที่คืนให้ผู้เช่า จึงไม่รวมในเอกสารนี้` : ''}</p>
    <footer class="cn-tx__sign"><div><i></i>ผู้รับเงิน</div><div><i></i>ผู้มีอำนาจลงนาม</div></footer></article>`;
};

/** the browser's print box with the sheet alone (print, or save as PDF): no new window, which a phone may block · copy: the shop's copy after the original */
export const printTaxDoc = (d, { copy = false } = {}) => {
  document.querySelector('.cn-txprint')?.remove();
  const box = document.createElement('div'), root = document.documentElement, title = document.title;
  box.className = 'cn-txprint';
  box.innerHTML = taxDocHTML(d) + (copy ? taxDocHTML(d, { copy: true }) : '');
  document.body.append(box); root.classList.add('cn-txprinting');
  document.title = `ใบกำกับภาษี ${d.docNo || d.ref || 'ตัวอย่าง'}`;   // the name a saved PDF starts with
  addEventListener('afterprint', () => { box.remove(); root.classList.remove('cn-txprinting'); document.title = title; }, { once: true });
  print();
};

/** a PDF in a dialog over the page · url: a blob's, given back when it closes */
export const showPdf = (url, { title, name, sub = name, anchor }) => modal({ title, sub, size: 'lg', anchor,
  body: C.raw(pdfView(url, name)),
  foot: C.raw(`<a class="gk-btn" href="${url}" download="${esc(name)}">${icon('download')}<span>${T('ดาวน์โหลด')}</span></a>${C.btn(T('ปิด'), { variant: 'primary', attrs: 'data-close' })}`),
  onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000) });

/** the paper over the page · file: () → the shop's own PDF, as a promise of a blob · copy: printed with the shop's copy */
export async function openTaxDoc(d, { anchor, file, copy = false } = {}) {
  if (d.issued && d.file && file) return showPdf(URL.createObjectURL(await file()), { title: T('ใบกำกับภาษีเต็มรูปแบบ'), name: d.file.name, sub: `${d.docNo} · ${C.formatBytes(d.file.size)}`, anchor });
  return reader({ title: T('ใบกำกับภาษีเต็มรูปแบบ'), sub: d.issued ? d.docNo : T('ตัวอย่างก่อนออกจริง'), anchor, body: C.raw(taxDocHTML(d)),
    footer: C.raw(`${C.btn(T('ปิด'), { attrs: 'data-close' })}${C.btn(T('พิมพ์ / บันทึก PDF'), { icon: 'printer', variant: 'primary', attrs: 'data-taxprint' })}`),
    onMount: (body) => body.closest('.gk-modal')?.querySelector('[data-taxprint]')?.addEventListener('click', () => printTaxDoc(d, { copy })) });
}
