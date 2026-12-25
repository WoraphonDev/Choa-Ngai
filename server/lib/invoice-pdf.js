/* Codex: generate a standalone PDF using the deployment's Chromium executable and Thai fonts. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { BRAND } from '../../src/data/brand.js';

const run = promisify(execFile);
const currencies = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 4 });
const money = (satang) => currencies.format(satang / 100);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function invoiceConfig(env) {
  const { INVOICE_CHROMIUM, INVOICE_ISSUER_NAME, INVOICE_ISSUER_ADDRESS, INVOICE_ISSUER_TAX_ID, INVOICE_VAT_BPS } = env;
  if (!INVOICE_CHROMIUM?.trim() || !INVOICE_ISSUER_NAME?.trim() || !INVOICE_ISSUER_ADDRESS?.trim()
      || !/^\d{13}$/.test(INVOICE_ISSUER_TAX_ID || '') || !/^\d{1,4}$/.test(INVOICE_VAT_BPS || '')) return null;
  return {
    chromium: INVOICE_CHROMIUM,
    issuerName: INVOICE_ISSUER_NAME.trim(),
    issuerAddress: INVOICE_ISSUER_ADDRESS.trim(),
    issuerTaxId: INVOICE_ISSUER_TAX_ID,
    vatBps: Number(INVOICE_VAT_BPS),
  };
}

const document = (body) => `<!doctype html><html lang="th"><meta charset="utf-8">
<style>
@page{size:A4;margin:18mm}body{font:14px/1.6 "Noto Sans Thai","Sukhumvit Set","Thonburi",sans-serif;color:#173630}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #197263;margin-bottom:22px}
h1,h2{margin:0 0 8px}h1{font-size:28px}h2{font-size:18px}.parties{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0}
section{padding:12px;border:1px solid #b9cdc7;overflow-wrap:anywhere;white-space:pre-line}table{border-collapse:collapse;width:100%}
td,th{text-align:left;padding:10px;border-bottom:1px solid #d4e2de}td:last-child,th:last-child{text-align:right}
th,tfoot{background:#e4eeea}.balance{font-weight:bold}.notes{margin-top:20px}
</style>
${body}</html>`;

async function renderPdf(markup, chromium) {
  const dir = await mkdtemp(join(tmpdir(), 'choungang-billing-'));
  const html = join(dir, 'document.html'), pdf = join(dir, 'document.pdf');
  try {
    await writeFile(html, document(markup));
    await run(chromium, ['--headless=new', '--disable-background-networking', '--no-first-run',
      '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'profile')}`, `--print-to-pdf=${pdf}`, pathToFileURL(html).href],
    { timeout: 20000, maxBuffer: 256 * 1024 });
    const bytes = await readFile(pdf);
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Billing renderer produced an invalid PDF');
    return bytes;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}


export function invoicePdf(invoice, config) {
  const commissionRows = invoice.commissionLines.map((line) => `<tr>
<td>ค่าคอมมิชชันการจอง · ${line.bookings} รายการ<br><small>ฐาน ${money(line.basis)} บาท · อัตรา ${percent.format(line.rate)}</small></td>
<td>${money(line.amount)}</td></tr>`).join('');
  const plusRows = (invoice.plusLines ?? []).map((line) => `<tr>
<td>ค่าร้านแนะนำพลัส · ${line.bookings} รายการ<br><small>ฐาน ${money(line.basis)} บาท · อัตรา ${percent.format(line.rate)} คิดเป็นรายการจอง</small></td>
<td>${money(line.amount)}</td></tr>`).join('');
  return renderPdf(`<header><span>${BRAND}</span><h1>ใบแจ้งหนี้</h1></header>
<div>เลขที่ <strong>${escape(invoice.number)}</strong> · รอบบริการ ${escape(invoice.month)}</div>
<div>วันที่ออก ${escape(invoice.issuedOn)} · ครบกำหนด ${escape(invoice.dueOn)}</div>
<div class="parties"><section><h2>ผู้ออกใบแจ้งหนี้</h2>${escape(config.issuerName)}<br>${escape(config.issuerAddress)}<br>เลขผู้เสียภาษี ${escape(config.issuerTaxId)}</section>
<section><h2>ผู้รับใบแจ้งหนี้</h2>${escape(invoice.shopName)}<br>${escape(invoice.shopAddress)}</section></div>
<table><thead><tr><th>รายการ</th><th>บาท</th></tr></thead><tbody>
${commissionRows}${plusRows}
<tr><td>ค่าโฆษณา</td><td>${money(invoice.advertising)}</td></tr>
<tr><td>รวมค่าบริการ</td><td>${money(invoice.subtotal)}</td></tr>
<tr><td>ภาษีมูลค่าเพิ่ม ${config.vatBps / 100}%</td><td>${money(invoice.vat)}</td></tr></tbody>
<tfoot><tr class="balance"><td>ยอดที่ต้องชำระ</td><td>${money(invoice.subtotal + invoice.vat)}</td></tr></tfoot></table>
<p class="notes">เอกสารเรียกเก็บค่าบริการของแพลตฟอร์ม · อ้างอิงเลขที่ใบแจ้งหนี้เมื่อติดต่อเรื่องการชำระ</p>`, config.chromium);
}

export function receiptPdf(receipt, config) {
  const channel = { transfer: 'โอนเงิน', cash: 'เงินสด', stripe: 'Stripe Checkout' }[receipt.channel];
  return renderPdf(`<header><span>${BRAND}</span><h1>ใบเสร็จรับเงิน</h1></header>
<div>เลขที่ <strong>${escape(receipt.number)}</strong> · ใบแจ้งหนี้ ${escape(receipt.invoiceNumber)}</div>
<div>วันที่ออก ${escape(receipt.issuedOn)} · วันที่รับเงิน ${escape(receipt.paidOn)}</div>
<div class="parties"><section><h2>ผู้รับเงิน</h2>${escape(config.issuerName)}<br>${escape(config.issuerAddress)}<br>เลขผู้เสียภาษี ${escape(config.issuerTaxId)}</section>
<section><h2>ผู้ชำระเงิน</h2>${escape(receipt.shopName)}<br>${escape(receipt.shopAddress)}</section></div>
<p>ช่องทาง ${channel} · เลขอ้างอิง ${escape(receipt.reference)}</p>
<table><thead><tr><th>รายการ</th><th>บาท</th></tr></thead><tbody>
<tr><td>ยอดตามใบแจ้งหนี้</td><td>${money(receipt.total)}</td></tr>
<tr><td>ยอดที่รับก่อนหน้านี้</td><td>${money(receipt.total - receipt.amount - receipt.balanceAfter)}</td></tr>
<tr><td>ยอดรับครั้งนี้</td><td>${money(receipt.amount)}</td></tr></tbody>
<tfoot><tr class="balance"><td>ยอดคงเหลือหลังรับชำระ</td><td>${money(receipt.balanceAfter)}</td></tr></tfoot></table>`, config.chromium);
}
