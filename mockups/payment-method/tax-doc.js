/* MOCKUP, not part of the product: the full tax invoice (Revenue Code s.86/4) for a booking, as a sheet to look at and print.
   Every name and number of the seller is made up, and the sheet is stamped "sample". Prices on the site include VAT, so the
   value and the VAT are worked back from what is paid. The deposit is given back, so it is not on it. */
import { icon, esc } from '/src/ui.js';
import { addressLine } from './address.js';

const VAT = 0.07;
const n2 = (n) => n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (at) => new Date(at).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
/** what is paid (VAT in it) → { base, vat }, to the satang, adding up exactly */
export const splitVat = (total) => { const s = Math.round(total * 100), base = Math.round(s / (1 + VAT)); return { base: base / 100, vat: (s - base) / 100 }; };

/** 1152.71 → หนึ่งพันหนึ่งร้อยห้าสิบสองบาทเจ็ดสิบเอ็ดสตางค์ */
export const bahtText = (total) => {
  const D = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const six = (n, more) => { const s = String(n); return [...s].map((c, i) => { const p = s.length - 1 - i, d = +c;
    if (!d) return ''; if (p === 1) return (d === 1 ? '' : d === 2 ? 'ยี่' : D[d]) + 'สิบ'; if (!p && d === 1 && (n > 10 || more)) return 'เอ็ด'; return D[d] + P[p]; }).join(''); };
  const read = (n) => (n >= 1e6 ? `${read(Math.floor(n / 1e6))}ล้าน${n % 1e6 ? six(n % 1e6, true) : ''}` : six(n));
  const st = Math.round(total * 100), b = Math.floor(st / 100), s = st % 100;
  return `${b ? `${read(b)}บาท` : s ? '' : 'ศูนย์บาท'}${s ? `${read(s)}สตางค์` : 'ถ้วน'}`;
};

/* the shop issues the rent's invoice itself; ours covers the payment fee only. Made-up companies and numbers */
const PLATFORM = { name: 'บริษัท เช่าง่าย (ตัวอย่าง) จำกัด', id: '0-0000-00000-02-7', branch: 'สำนักงานใหญ่', address: '1 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพมหานคร 10000' };
const SHOP = { name: 'บริษัท นิมมาน วีลส์ (ตัวอย่าง) จำกัด', id: '0-0000-00000-03-5', branch: 'สำนักงานใหญ่', address: '2 ถนนตัวอย่าง ตำบลสุเทพ อำเภอเมือง จังหวัดเชียงใหม่ 50200' };
const blank = '<i class="tx-blank">ยังไม่ได้กรอก</i>';

/** doc: { by: 'shop' | 'platform', ref, no, at, way, items: [{ name, sub, qty, unit, price, total }], off, code, total, deposit, tax } */
export const taxDocHTML = (d) => {
  const { base, vat } = splitVat(d.total), t = d.tax, ours = d.by === 'platform', seller = ours ? PLATFORM : SHOP, rows = d.items;
  return `<article class="tx" lang="th"><div class="tx-stamp" aria-hidden="true">ตัวอย่าง</div>
    <header class="tx-top"><div class="tx-brand">${ours ? `<span>${icon('moto')}</span><b>เช่าง่าย<small>Easy Rent</small></b>` : `<span>${icon('moto')}</span><b>นิมมาน วีลส์<small>จองผ่านเช่าง่าย</small></b>`}</div>
      <div class="tx-title"><h2>ใบกำกับภาษี / ใบเสร็จรับเงิน</h2><small>TAX INVOICE / RECEIPT</small><em>ต้นฉบับ · เอกสารออกเป็นชุด</em></div></header>
    <dl class="tx-meta"><div><dt>เลขที่</dt><dd>${d.no ? esc(d.no) + (d.draft ? ' (ร่าง)' : '') : ours ? 'ออกให้หลังชำระเงิน' : 'ร้านเป็นผู้ออกเลขที่'}</dd></div><div><dt>วันที่ออก</dt><dd>${d.no ? day(d.at) : '–'}</dd></div><div><dt>เลขการจอง</dt><dd>${esc(d.ref)}</dd></div></dl>
    <div class="tx-parties"><section><h3>ผู้ขาย</h3><b>${seller.name}</b><p>${seller.address}</p><p>เลขประจำตัวผู้เสียภาษี ${seller.id}</p><p>${seller.branch}</p></section>
      <section><h3>ผู้ซื้อ</h3><b>${esc(t.name) || blank}</b><p>${esc(addressLine(t.address)) || blank}</p>${t.id || t.kind === 'company' ? `<p>เลขประจำตัวผู้เสียภาษี ${esc(t.id) || blank}</p>` : ''}${t.kind === 'company' ? `<p>${t.branch === '00000' ? 'สำนักงานใหญ่' : `สาขาที่ ${esc(t.branch)}`}</p>` : ''}</section></div>
    <table class="tx-items"><thead><tr><th>#</th><th>รายการ</th><th>จำนวน</th><th>ราคา/หน่วย</th><th>จำนวนเงิน</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</td><td>${r.qty} ${r.unit}</td><td>${n2(r.price)}</td><td>${n2(r.total)}</td></tr>`).join('')}</tbody></table>
    <div class="tx-sum"><p class="tx-words"><small>จำนวนเงินตัวอักษร</small><b>${bahtText(d.total)}</b></p>
      <dl>${d.off ? `<div><dt>ส่วนลด (โค้ด ${esc(d.code)})</dt><dd>−${n2(d.off)}</dd></div>` : ''}<div><dt>มูลค่าก่อนภาษี</dt><dd>${n2(base)}</dd></div><div><dt>ภาษีมูลค่าเพิ่ม 7%</dt><dd>${n2(vat)}</dd></div><div class="is-total"><dt>รวมทั้งสิ้น (บาท)</dt><dd>${n2(d.total)}</dd></div></dl></div>
    <p class="tx-note">ราคาต่อหน่วยรวมภาษีมูลค่าเพิ่มแล้ว · ชำระโดย ${esc(d.way)}${ours ? '' : `<br>เงินมัดจำ ${n2(d.deposit)} บาท เป็นเงินที่คืนให้ผู้เช่า จึงไม่รวมในเอกสารนี้`}</p>
    <footer class="tx-sign"><div><i></i>ผู้รับเงิน</div><div><i></i>ผู้มีอำนาจลงนาม</div></footer></article>`;
};

/** the same sheets alone in a window, for the browser's print box (print, or save as PDF) */
export const printTaxDoc = (docs) => {
  const d = docs[0];
  const w = window.open('', '_blank'); if (!w) return false;
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>ใบกำกับภาษี ${esc(d.no || d.ref)} (ตัวอย่าง)</title><base href="${location.origin}/mockups/payment-method/"><link rel="stylesheet" href="/src/fonts.css"><link rel="stylesheet" href="tax-doc.css"></head><body class="tx-page">${docs.map(taxDocHTML).join('')}</body></html>`);
  w.document.close(); w.addEventListener('load', () => w.print()); return true;
};
