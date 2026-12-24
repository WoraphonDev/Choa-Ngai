/* MOCKUP, not part of the product: the discount code and the tax invoice, under the ways of paying. The codes are samples;
   nothing is checked against a server. Each opens in place, and its row says what is set once it is closed. */
import * as C from '@gecko-ui-kit/components';
import { icon, esc, baht } from '/src/ui.js';
import { store } from '/src/store.js';
import { modal, reader, toast } from '@gecko-ui-kit/overlays';
import { ADDRESS_KEYS, addressChecks, addressFields, bindAddress, cleanAddress, emptyAddress } from './address.js';
import { taxDocHTML, printTaxDoc } from './tax-doc.js';

/** the invoice over the page (a full sheet on phones) */
let shownDoc = null;
export const showTaxDoc = (docs, anchor) => { shownDoc = docs; return reader({ title: 'ใบกำกับภาษีเต็มรูปแบบ', sub: docs[1] ? '2 ใบ: ค่าเช่าจากร้าน และค่าธรรมเนียมจากเช่าง่าย' : docs[0].no || 'ตัวอย่างก่อนออกจริง', anchor, body: C.raw(`<div class="tx-stack">${docs.map(taxDocHTML).join('')}</div>`),
  footer: C.raw(`${C.btn('ปิด', { attrs: 'data-close' })}${C.btn('พิมพ์ / บันทึก PDF', { icon: 'download', variant: 'primary', attrs: 'data-tax-print' })}`) }); };
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-tax-print]') && shownDoc) printTaxDoc(shownDoc); });


/* sample codes: baht or a share with a ceiling, from a rent of `min` */
const CODES = {
  EASY100: { baht: 100, min: 1000, say: 'ลด ฿100' },
  RIDE10: { share: 0.1, max: 150, min: 0, say: 'ลด 10% สูงสุด ฿150' },
  WEEK300: { baht: 300, min: 3000, say: 'ลด ฿300' },
  OLD50: { baht: 50, min: 0, ended: true },
};
/** what a code takes off this rent, or why it cannot be used */
export const codeOff = (code, rent) => {
  const c = CODES[code];
  if (!c) return { off: 0, why: 'ไม่พบโค้ดนี้ ตรวจตัวสะกดอีกครั้ง' };
  if (c.ended) return { off: 0, why: 'โค้ดนี้หมดอายุแล้ว' };
  if (rent < c.min) return { off: 0, why: `ใช้ได้เมื่อค่าเช่า ${baht(c.min)} ขึ้นไป` };
  return { off: Math.min(rent, c.baht || Math.min(c.max, Math.round(rent * c.share))) };
};
/* the 13th digit checks the other twelve (the same rule as server/lib/business.js) */
const digits = (v) => String(v || '').replace(/\D/g, '');
export const goodTaxId = (v) => { const d = digits(v); return d.length === 13 && (11 - [...d.slice(0, 12)].reduce((n, x, i) => n + x * (13 - i), 0) % 11) % 10 === +d[12]; };
const spaced = (d) => d.replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/, '$1-$2-$3-$4-$5');

const goodCodes = (rent) => Object.entries(CODES).filter(([k, c]) => c.say && codeOff(k, rent).off);
const codeBody = (st, m) => {
  if (m.code) return `<div class="mk-applied">${icon('check')}<span><b>${esc(st.code)}</b><small>ลดค่าเช่า ${baht(m.code)}</small></span>${C.btn('เอาออก', { size: 'sm', variant: 'ghost', attrs: 'data-code-off' })}</div>`;
  const good = goodCodes(m.rent);
  return `<form class="mk-code" data-code>${C.input({ placeholder: 'กรอกโค้ด', a: 'name="code" aria-label="โค้ดส่วนลด" autocomplete="off" autocapitalize="characters" maxlength="20"' })}${C.btn('ใช้โค้ด', { variant: 'primary', type: 'submit' })}</form>
    <p class="mk-err" data-code-err role="alert"></p>
    <div class="mk-codes"><small>โค้ดที่ใช้ได้</small>${good.map(([k, c]) => `<button type="button" data-code-pick="${k}"><b>${k}</b> ${c.say}</button>`).join('')}</div>`;
};
const taxBody = (d, short = false) => `<form class="mk-tax" data-tax novalidate>
  <div class="mk-tax__top">${C.seg('taxkind', [['person', 'บุคคลธรรมดา'], ['company', 'นิติบุคคล']], d.kind, { size: 'sm' })}${C.btn('กรอกตัวอย่าง', { size: 'sm', variant: 'ghost', attrs: 'data-tax-fill' })}</div>
  <div class="cn-form">
    <div class="cn-form__2">${C.field(d.kind === 'company' ? 'ชื่อบริษัท' : 'ชื่อ-นามสกุล', C.input({ value: d.name, a: 'name="name" required maxlength="200" autocomplete="off"' }))}
      ${C.field(`เลขผู้เสียภาษี 13 หลัก${d.kind === 'company' ? '' : ' (ถ้ามี)'}`, C.input({ value: d.id, a: 'name="id" inputmode="numeric" maxlength="17" autocomplete="off"' }))}</div>
    ${addressFields(d.address)}
    <div class="cn-form__2">${d.kind === 'company' ? C.field('รหัสสาขา', C.input({ value: d.branch, a: 'name="branch" inputmode="numeric" maxlength="5" autocomplete="off"' }), '00000 คือสำนักงานใหญ่') : ''}
      ${C.field('อีเมลรับเอกสาร', C.input({ type: 'email', value: d.email, a: 'name="email" required autocomplete="off"' }))}</div>
  </div>
  ${short ? '' : `<p class="mk-tax__by">${icon('info')}ร้านเป็นผู้ออกใบค่าเช่า ส่วนค่าธรรมเนียมชำระเงิน (ถ้ามี) เช่าง่ายออกแยกให้</p>`}
  <div class="mk-tax__act">${C.btn('บันทึก', { variant: 'primary', type: 'submit' })}${short ? '' : `${C.btn('ดูตัวอย่างเอกสาร', { icon: 'file', attrs: 'data-tax-see' })}${C.btn('ไม่รับ', { variant: 'ghost', attrs: 'data-tax-off' })}`}</div></form>`;

/** the form's checks and its values, one per field → onSave(tax) */
const bindTaxForm = (f, d, onSave) => {
  f.addEventListener('input', (e) => { const k = e.target.name; if (k) { (ADDRESS_KEYS.includes(k) ? d.address : d)[k] = e.target.value; d.dirty = true; } });
  bindAddress(f, d.address);
  C.form(f, {
    checks: { name: (v) => !String(v || '').trim() && 'กรอกชื่อที่จะออกในเอกสาร', id: (v) => (d.kind === 'company' || digits(v)) && !goodTaxId(v) && 'เลขไม่ถูกต้อง ตรวจให้ครบ 13 หลัก', ...addressChecks,
      branch: (v) => d.kind === 'company' && !/^\d{5}$/.test(v || '') && 'รหัสสาขามี 5 หลัก' },
    submit: async () => true,
    onSuccess: () => onSave({ kind: d.kind, name: d.name.trim(), id: spaced(digits(d.id)), address: cleanAddress(d.address), branch: d.branch, email: d.email.trim() }),
  });
};
/** the shop asked for a correction: the same form over the page, with what was sent before */
export const fixTax = (tax, why, anchor, onSave) => {
  const d = { ...tax, address: { ...tax.address } };
  const layer = modal({ title: 'แก้ข้อมูลใบกำกับภาษี', sub: `ร้านแจ้งว่า: ${why}`, size: 'lg', anchor, body: C.raw('<div class="mk-extra" data-fix-tax></div>'), onMount: (el) => {
    const box = el.querySelector('[data-fix-tax]');
    const draw = () => { box.innerHTML = taxBody(d, true); box.querySelector('[data-tax-fill]')?.remove(); C.bindSeg(box, (n, v) => { if (n === 'taxkind') { d.kind = v; draw(); } }); bindTaxForm(box.querySelector('[data-tax]'), d, (t) => { layer.close(); onSave(t); }); };
    draw();
  } });
};

/* A and B: the same two forms, each over the page, so the page keeps its length and its place */
const taxDraft = (st) => (st.taxDraft ||= { kind: 'person', name: '', id: '', address: emptyAddress(), branch: '00000', email: store.guest()?.email || document.querySelector('.cn-book__rider dd a, #cn-form [name=email]')?.value || '', ...st.tax });
const FILL = { house_no: '99/1', building: 'อาคารตัวอย่าง', moo: '4', soi: 'ตัวอย่าง 5', road: 'ตัวอย่าง', subdistrict: 'สุเทพ', district: 'เมืองเชียงใหม่', province: 'เชียงใหม่', postcode: '50200' };
const openTax = (st, btn, done, docOf) => {
  const d = taxDraft(st); let layer = null;
  layer = modal({ title: 'ใบกำกับภาษีเต็มรูปแบบ', sub: 'ร้านเป็นผู้ออกให้ · ราคาเท่าเดิม', size: 'lg', anchor: btn, body: C.raw('<div class="mk-extra" data-over></div>'), onMount: (el) => {
    const box = el.querySelector('[data-over]');
    const draw = () => { box.innerHTML = taxBody(d); C.bindSeg(box, (n, v) => { if (n === 'taxkind' && d.kind !== v) { d.kind = v; draw(); } }); bindTaxForm(box.querySelector('[data-tax]'), d, (tax) => { st.tax = tax; st.taxDraft = null; layer.close(); done('ใส่ข้อมูลใบกำกับภาษีแล้ว'); }); };
    draw();
    box.addEventListener('click', (e) => { const t = e.target.closest('button'); if (!t) return;
      if ('taxSee' in t.dataset) showTaxDoc(docOf({ ...d, id: goodTaxId(d.id) ? spaced(digits(d.id)) : d.id }), t);
      if ('taxOff' in t.dataset) { st.tax = null; st.taxDraft = null; layer.close(); done(''); }
      if ('taxFill' in t.dataset) { Object.assign(d, d.kind === 'company' ? { name: 'บริษัท ตัวอย่าง จำกัด' } : { name: 'สมชาย ใจดี' }, { id: '0-0000-00000-01-9', address: { ...FILL }, email: d.email || 'somchai@example.com' }); draw(); } });
  } });
};
const bindCode = (box, st, m, done) => {
  const apply = (raw) => { const code = String(raw).trim().toUpperCase(), r = codeOff(code, m.rent), err = box.querySelector('[data-code-err]');
    if (!code || r.why) { err.textContent = code ? r.why : 'กรอกโค้ดก่อน'; box.querySelector('[name=code]').focus({ preventScroll: true }); return; } st.code = code; done(`ใช้โค้ด ${code} แล้ว`); };
  box.querySelector('[data-code]')?.addEventListener('submit', (e) => { e.preventDefault(); apply(e.target.elements.code.value); });
  box.addEventListener('click', (e) => { const t = e.target.closest('button'); if (t?.dataset.codePick) apply(t.dataset.codePick); if (t && 'codeOff' in t.dataset) { st.code = ''; done(''); } });
};
const openCode = (st, m, btn, done) => { let layer = null; layer = modal({ title: 'โค้ดส่วนลด', size: 'sm', anchor: btn, body: C.raw('<div class="mk-extra" data-over></div>'), onMount: (el) => { const box = el.querySelector('[data-over]'); box.innerHTML = codeBody(st, m); bindCode(box, st, m, (t) => { layer.close(); done(t); }); } }); };
/** full: B, the code typed on the page and the invoice's card saying what is in it · otherwise A, two plain rows */
export const mountMore = (el, st, m, paint, docOf, full, vatLine) => {
  /* drawn again without moving what was pressed */
  const done = (say) => { const box = el.closest('.mk-pay'), top = el.getBoundingClientRect().top, root = document.documentElement; root.style.overflowAnchor = 'none';   // the browser would move the page as well
    box.style.minHeight = `${box.offsetHeight}px`; paint(); box.style.minHeight = ''; const now = box.querySelector('.mk-more').getBoundingClientRect().top; if (Math.abs(now - top) > 1) window.scrollBy({ top: now - top, behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(() => { root.style.overflowAnchor = ''; })); if (say) toast(say, { icon: 'check' }); };
  const why = st.code && !m.code ? codeOff(st.code, m.rent).why : '', no = !st.vat;
  if (!full) {
    const row = (id, ic, title, sub, act, set, off) => `<div class="mk-row${set ? ' is-set' : ''}${off ? ' is-off' : ''}">${icon(ic)}<span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${off ? '' : C.btn(act, { size: 'sm', attrs: `data-more="${id}"` })}</div>`;
    el.innerHTML = row('code', 'tag', 'โค้ดส่วนลด', m.code ? `${esc(st.code)} · ลด ${baht(m.code)}` : why || (vatLine ? `มี ${goodCodes(m.rent).length} โค้ดที่ใช้ได้` : ''), m.code ? 'เปลี่ยน' : 'ใส่โค้ด', !!m.code) + row('tax', 'file', 'ใบกำกับภาษี', no ? 'ร้านนี้ออกให้ไม่ได้ เพราะไม่ได้จด VAT' : st.tax ? esc(st.tax.name) : vatLine || '', st.tax ? 'แก้' : 'ขอใบ', !!st.tax, no);
  } else {
    el.innerHTML = `<section class="mk-card"><h3>${icon('tag')}โค้ดส่วนลด</h3><div class="mk-extra" data-code-box>${codeBody(st, m)}</div></section>
      <section class="mk-card${no ? ' is-off' : ''}"><h3>${icon('file')}ใบกำกับภาษีเต็มรูปแบบ</h3>${no ? '<p class="cn-muted">ร้านนี้ออกให้ไม่ได้ เพราะไม่ได้จด VAT ขอใบเสร็จจากร้านได้</p>' : `${st.tax ? `<p class="mk-applied">${icon('check')}<span><b>${esc(st.tax.name)}</b><small>ส่งไปที่ ${esc(st.tax.email)}</small></span></p>` : '<p class="cn-muted">ร้านเป็นผู้ออกให้ ราคาเท่าเดิม</p>'}<p class="mk-in">${vatLine}</p><div class="mk-tax__act">${C.btn(st.tax ? 'แก้ข้อมูล' : 'ขอใบกำกับภาษี', { size: 'sm', attrs: 'data-more="tax"' })}${C.btn('ดูตัวอย่าง', { size: 'sm', variant: 'ghost', attrs: 'data-more="see"' })}</div>`}</section>`;
    bindCode(el.querySelector('[data-code-box]'), st, m, done);
  }
  el.onclick = (e) => { const t = e.target.closest('[data-more]'); if (!t) return; if (t.dataset.more === 'code') openCode(st, m, t, done); if (t.dataset.more === 'tax') openTax(st, t, done, docOf); if (t.dataset.more === 'see') showTaxDoc(docOf(st.tax || taxDraft(st)), t); };
};

/** the two rows in el · st: the mockup's state · m: money() · paint: draws the section again (the prices change with a code) */
export const mountExtras = (el, st, m, paint, docOf) => {
  const d = st.taxDraft ||= { kind: 'person', name: '', id: '', address: emptyAddress(), branch: '00000', email: store.guest()?.email || document.querySelector('.cn-book__rider dd a, #cn-form [name=email]')?.value || '', ...st.tax };
  const why = st.code && !m.code ? codeOff(st.code, m.rent).why : '';
  /* the section is drawn again (the prices change), but what was pressed stays where it is on the screen: its height is
     held while the row grows open, and any shift above it is taken back */
  const redraw = (open, focus) => {
    const box = el.closest('.mk-pay'), top = el.getBoundingClientRect().top;
    st.open = open; box.style.minHeight = `${box.offsetHeight}px`; paint();
    const now = box.querySelector('.mk-extra').getBoundingClientRect().top;
    if (Math.abs(now - top) > 1) window.scrollBy({ top: now - top, behavior: 'instant' });
    if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
    setTimeout(() => { box.style.minHeight = ''; }, 600);
  };
  const items = [
    { id: 'code', icon: 'tag', title: 'ส่วนลด', sub: m.code ? `${st.code} · ลด ${baht(m.code)}` : why || 'มีโค้ดไหม กรอกที่นี่', body: codeBody(st, m), open: st.open === 'code' },
    { id: 'tax', icon: 'file', title: 'ใบกำกับภาษีเต็มรูปแบบ', sub: !st.vat ? 'ร้านนี้ออกให้ไม่ได้ เพราะไม่ได้จด VAT' : st.tax ? st.tax.name : 'ร้านเป็นผู้ออกให้ · ราคาเท่าเดิม', body: taxBody(d), open: st.vat && st.open === 'tax', disabled: !st.vat },
  ];
  el.innerHTML = '<div class="mk-group__head">' + icon('plus') + '<b>เพิ่มเติม</b><small>ไม่บังคับ</small></div><div data-acc></div>';
  const acc = C.accordion(el.querySelector('[data-acc]'), { look: 'lines', items, onToggle: (id, open) => { st.open = open ? id : st.open === id ? '' : st.open; } });
  const rows = el.querySelectorAll('.gk-acc__item');
  rows[0]?.classList.toggle('is-set', !!m.code); rows[1]?.classList.toggle('is-set', !!st.tax);
  C.bindSeg(el, (name, value) => { if (name === 'taxkind') { d.kind = value; redraw('tax'); } });

  const apply = (raw) => {
    const code = String(raw).trim().toUpperCase(), r = codeOff(code, m.rent), err = el.querySelector('[data-code-err]');
    if (!code || r.why) { err.textContent = code ? r.why : 'กรอกโค้ดก่อน'; el.querySelector('[name=code]').focus({ preventScroll: true }); return; }
    st.code = code; redraw('code', '[data-code-off]');
  };
  el.querySelector('[data-code]')?.addEventListener('submit', (e) => { e.preventDefault(); apply(e.target.elements.code.value); });
  el.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.codePick) apply(t.dataset.codePick);
    if ('codeOff' in t.dataset) { st.code = ''; redraw('code', '[name=code]'); }
    if ('taxSee' in t.dataset) showTaxDoc(docOf({ ...d, id: goodTaxId(d.id) ? spaced(digits(d.id)) : d.id }), t);
    if ('taxOff' in t.dataset) { st.tax = null; st.taxDraft = null; redraw(''); }
    if ('taxFill' in t.dataset) { Object.assign(d, d.kind === 'company' ? { name: 'บริษัท ตัวอย่าง จำกัด', id: '0-0000-00000-01-9' } : { name: 'สมชาย ใจดี', id: '0-0000-00000-01-9' }, { address: { house_no: '99/1', building: 'อาคารตัวอย่าง', moo: '4', soi: 'ตัวอย่าง 5', road: 'ตัวอย่าง', subdistrict: 'สุเทพ', district: 'เมืองเชียงใหม่', province: 'เชียงใหม่', postcode: '50200' }, branch: '00000', email: 'somchai@example.com', dirty: true }); redraw('tax'); }
  }, { signal: (st.extrasOff?.abort(), st.extrasOff = new AbortController()).signal });
  bindTaxForm(el.querySelector('[data-tax]'), d, (tax) => { st.tax = tax; st.taxDraft = null; redraw(''); document.querySelectorAll('.mk-extra .gk-acc__btn')[1]?.focus({ preventScroll: true }); });
  return acc;
};
