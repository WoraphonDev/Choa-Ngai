/* MOCKUP, not part of the product. The real customer app (sample data) walked through as a customer would: pick a bike,
   fill in the details, choose how to pay, pay, get the confirmation, cancel. The shop page, the form, the confirmation
   and the cancellation are the app's own pages; this file adds only what does not exist yet: the payment windows, the
   payment fee on the confirmation, and the refund without the fee. No money moves. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { st, SHOP, HOLD_MIN, way, rateOf, amt, money, qrHTML, hhmm, rentWord, taxDocs } from './mock.js';
import { fixTax, showTaxDoc } from './extras.js';
import { store, newId } from '/src/store.js';
import { baht, icon, esc } from '/src/ui.js';

const KEY = 'mk-flow-paid';   // booking → { k, fee, rent, at }: the app has no place for the payment fee yet
const paid = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const $ = (sel, root = document) => root.querySelector(sel);
const stamp = (at) => new Date(at).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

/* ---------- where the customer is ---------- */
const STEPS = ['เลือกรถ', 'กรอกข้อมูล', 'เลือกวิธีชำระเงิน', 'ชำระเงิน', 'ใบยืนยัน', 'ยกเลิกและคืนเงิน'];
const tripId = () => decodeURIComponent(location.hash.match(/^#\/trips\/([\d.]+)/)?.[1] || '');
const where = () => {
  const b = tripId() && store.booking(tripId());
  if (b) return b.status === 'cancelled' ? 5 : 4;
  if (/\/book/.test(location.hash)) return win ? 3 : $('#cn-pay') ? 2 : 1;
  return 0;
};
const SAY = [
  () => 'เลือกจำนวนรถในตาราง เช่น Honda PCX 160 แบบยืดหยุ่น 1 คัน แล้วกด "จองเลย"',
  () => 'กรอกชื่อ อีเมล โทรศัพท์ และใบขับขี่ แล้วกด "ถัดไป"',
  () => 'เลือกวิธีชำระเงิน ดูค่าธรรมเนียมและยอดรวม ติ๊กยอมรับเงื่อนไข แล้วกด "จองให้เสร็จสมบูรณ์"',
  () => 'จ่ายเงินตามวิธีที่เลือกในหน้าต่างที่เปิดขึ้น',
  () => 'ได้เลขการจอง PIN และยอดที่ชำระพร้อมค่าธรรมเนียม · ลองกด "ยกเลิกการจอง" เพื่อดูการคืนเงิน',
  () => (paid()[tripId()]?.now ? 'ได้ค่าเช่าคืน ค่าธรรมเนียมการชำระเงินไม่คืน' : 'จ่ายที่ร้าน จึงไม่มีเงินที่ต้องคืน'),
];
let drawn = '';
const guide = () => {
  const at = where(), box = $('#mk-guide'), key = `${at}|${tripId()}`;
  if (key === drawn) return;
  drawn = key;
  box.innerHTML = `<ol class="fl-steps">${STEPS.map((s, i) => `<li class="${i === at ? 'is-now' : i < at ? 'is-done' : ''}"${i === at ? ' aria-current="step"' : ''}>${i < at ? icon('check') : i + 1} ${s}</li>`).join('')}</ol>
    <div class="fl-say"><p><b>MOCKUP</b> · ${SAY[at]()}</p>
    ${at === 1 ? C.btn('กรอกข้อมูลตัวอย่าง', { size: 'sm', icon: 'edit', attrs: 'data-fl="fill"' }) : ''}
    ${at ? C.btn('เริ่มใหม่', { size: 'sm', variant: 'ghost', icon: 'refresh', attrs: 'data-fl="restart"' }) : ''}</div>`;
  const ol = $('.fl-steps', box), now = $('.is-now', ol);
  if (now) ol.scrollLeft = now.offsetLeft - ol.offsetLeft - 40;   // phones: the step you are on is in sight
};

/* ---------- step 4: the payment windows ---------- */
let win = null, end = 0, passing = false;
const breakdown = (m, k) => `<div class="mk-qr__top"><span class="mk-qr__amt"><small>ยอดที่ต้องชำระ</small><b>${amt(m.due[k])}</b>
  <small>${rentWord(m)} ${amt(m.total)} + ค่าธรรมเนียม ${rateOf(way(k), m)} ${amt(m.fee[k])}</small></span><span data-left></span></div>
  <dl class="cn-kv mk-qr__kv"><div><dt>ผู้รับเงิน</dt><dd>เช่าง่าย (Easy Rent)</dd></div><div><dt>เลขการจอง</dt><dd>${st.ref}</dd></div></dl>`;
const BANKS = [['kbank', 'K PLUS', 'ธนาคารกสิกรไทย'], ['scb', 'SCB Easy', 'ธนาคารไทยพาณิชย์'], ['ktb', 'Krungthai NEXT', 'ธนาคารกรุงไทย'], ['bbl', 'Bualuang', 'ธนาคารกรุงเทพ'], ['bay', 'KMA', 'ธนาคารกรุงศรีอยุธยา']];
const change = () => C.btn('เปลี่ยนวิธีชำระเงิน', { variant: 'ghost', size: 'sm', attrs: 'data-fl="change"' });
const lock = (label, value) => C.field(label, C.input({ placeholder: value, a: 'disabled' }));
const VIEW = {
  qr: (m) => qrHTML(m),
  bank: (m) => `<div class="fl-pay">${breakdown(m, 'bank')}<div data-banks></div>
    <div class="mk-qr__act">${C.btn('เปิดแอปธนาคาร', { variant: 'primary', icon: 'mobile', attrs: 'data-fl="ok"' })}${change()}</div></div>`,
  card: (m) => `<div class="fl-pay">${breakdown(m, 'card')}<div class="fl-fields">${lock('หมายเลขบัตร', '•••• •••• •••• ••••')}
    <div class="cn-form__2">${lock('วันหมดอายุ', 'ดด / ปป')}${lock('CVC', '•••')}</div>${lock('ชื่อบนบัตร', 'ตามที่พิมพ์บนบัตร')}</div>
    <p class="mk-qr__hint">${icon('lock')}เช่าง่ายไม่เห็นเลขบัตร · ตัวอย่างนี้ไม่ต้องกรอก</p>
    <div class="mk-qr__act">${C.btn(`ชำระ ${amt(m.due.card)}`, { variant: 'primary', icon: 'lock', attrs: 'data-fl="ok"' })}${change()}</div></div>`,
  wallet: (m, k) => `<div class="fl-pay">${breakdown(m, k)}<ol class="mk-steps"><li>เปิดแอป ${way(k).title} แล้วตรวจยอด</li><li>จ่ายแล้วไปหน้าใบยืนยันเอง</li></ol>
    <div class="mk-qr__act">${C.btn(`เปิด ${way(k).title}`, { variant: 'primary', icon: 'external', attrs: 'data-fl="ok"' })}${change()}</div></div>`,
};
const state = (tone, ic, title, text, act = '') => `<div class="fl-state ${tone}" role="status">${icon(ic)}<b>${title}</b><p>${text}</p><div>${act}</div></div>`;
const retry = (label) => C.btn(label, { variant: 'primary', size: 'sm', icon: 'refresh', attrs: 'data-fl="again"' });
const sim = `<div class="fl-sim"><b>จำลองผล (เฉพาะ mockup)</b>${C.btn('เงินเข้าแล้ว', { size: 'sm', attrs: 'data-fl="ok"' })}${C.btn('จ่ายไม่สำเร็จ', { size: 'sm', attrs: 'data-fl="fail"' })}${C.btn('หมดเวลา', { size: 'sm', attrs: 'data-fl="late"' })}</div>`;
const fillWin = (html, withSim = true) => {
  const box = $('[data-fl-win]'); if (!box) return;
  box.innerHTML = html + (withSim ? sim : '');
  const left = $('[data-left]', box), banks = $('[data-banks]', box);
  if (left) C.timeLeft(left, { start: end - HOLD_MIN * 60e3, end, size: 'sm', overtime: false, label: `กันรถไว้ถึง ${hhmm(new Date(end))} น.`, words: { left: 'เหลือ', ended: 'หมดเวลา', units: { d: 'ว', h: 'ชม', m: 'น', s: 'วิ' } } });
  if (banks) C.radioCards(banks, { label: 'เลือกธนาคาร', name: 'fl-bank', value: 'kbank', options: BANKS.map(([value, title, desc]) => ({ value, title, desc })) });
};
const view = () => (VIEW[st.pay] || VIEW.wallet)(money(), st.pay);
const TITLE = { qr: ['สแกนเพื่อชำระเงิน', 'การจองจะยืนยันทันทีที่เงินเข้า'], bank: ['ชำระผ่าน Mobile Banking', 'เลือกธนาคาร แล้วยืนยันในแอป'] };
const openWin = () => {
  if (win) return;
  if (end < Date.now()) end = Date.now() + HOLD_MIN * 60e3;   // closed and opened again: the same hold, the clock does not start over
  const [title, sub] = TITLE[st.pay] || [`ชำระด้วย ${way(st.pay).title}`, 'หน้าของผู้ให้บริการชำระเงิน (ตัวอย่าง)'];
  win = modal({ title, sub, body: C.raw('<div data-fl-win></div>'), anchor: $('#cn-done') || undefined,
    onMount: () => setTimeout(() => fillWin(view())), onClose: () => { win = null; holdNote(); guide(); } });
  guide();
};
const closeWin = () => { const w = win; win = null; w?.close?.(); guide(); };
/* closed without paying: what happens to the booking, beside the button that was pressed */
const holdNote = () => {
  const next = $('.cn-book__next'); if (!next || passing) return;
  $('.fl-hold', next)?.remove();
  if (end < Date.now()) return;
  const p = document.createElement('div'); p.className = 'fl-hold'; next.append(p);
  C.alert(p, { tone: 'warn', title: 'ยังไม่ได้ชำระเงิน', body: `กันรถไว้ถึง ${hhmm(new Date(end))} น. กดจองอีกครั้งเพื่อจ่ายต่อ` });
};
const settle = () => {   // paid: the app's own booking runs now, with the number shown while paying
  const m = money(), k = st.pay;
  fillWin(state('is-good', 'check', 'ได้รับเงินแล้ว', `${amt(m.due[k])} · กำลังออกใบยืนยัน`), false);
  setTimeout(() => {
    passing = true; end = 0;
    $(`#cn-pay input[value="${k === 'qr' ? 'promptpay' : 'card'}"]`)?.click();
    closeWin();
    $('#cn-done')?.click();
  }, 1100);
};
const book = store.book;
store.book = (args) => {
  const m = money(), all = paid();   // before the booking empties the cart
  all[st.ref] = { k: st.pay, now: st.pay !== 'shop', fee: m.fee[st.pay], rent: m.total, full: m.rent, off: m.code, code: m.code ? st.code : '', tax: st.tax || null, at: Date.now() };
  if (st.tax) all[st.ref].docs = taxDocs(m, st.pay, st.ref, st.tax).map((d) => (d.by === 'platform' ? { ...d, at: Date.now(), no: `ER-${new Date().getFullYear() + 543}${String(new Date().getMonth() + 1).padStart(2, '0')}-000128` } : d));   // ours is issued at once; the shop's when the shop does it
  localStorage.setItem(KEY, JSON.stringify(all));
  const b = book({ ...args, id: st.ref }); st.code = ''; st.tax = null; st.taxDraft = null; st.open = ''; st.ref = newId(); passing = false; return b; };

/* the button on the page: pay first (unless at the shop). The terms still have to be ticked: the page's own check says so */
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('#cn-done') || passing || !$('#cn-agree')?.checked) return;
  if (st.taxDraft?.dirty) {   // half filled in and not saved: it would be lost without a word
    e.preventDefault(); e.stopImmediatePropagation();
    toast('บันทึกใบกำกับภาษีก่อน หรือกด "ไม่รับ"', { warn: true }); return;
  }
  if (st.pay === 'shop') { $('#cn-pay input[value="shop"]')?.click(); return; }
  e.preventDefault(); e.stopImmediatePropagation();
  openWin();
}, true);

document.addEventListener('click', (e) => {
  const act = e.target.closest?.('[data-fl]')?.dataset.fl;
  if (!act) return;
  if (act === 'ok') settle();
  if (act === 'fail') fillWin(state('is-bad', 'close', 'ชำระเงินไม่สำเร็จ', `ยังไม่มีการตัดเงิน · กันรถไว้ถึง ${hhmm(new Date(end))} น.`, retry('ลองอีกครั้ง') + change()), false);
  if (act === 'late') { end = 0; fillWin(state('is-bad', 'clock', 'หมดเวลาชำระเงิน', 'ยังไม่มีการตัดเงิน · จองใหม่ได้ถ้ารถยังว่าง', retry('ลองใหม่')), false); }
  if (act === 'again') { if (end < Date.now()) end = Date.now() + HOLD_MIN * 60e3; fillWin(view()); }
  if (act === 'check') toast('ยังไม่ได้รับเงิน ถ้าเพิ่งโอน รอสักครู่แล้วตรวจอีกครั้ง');
  if (act === 'save') toast('ตัวอย่าง: ของจริงจะบันทึกรูป QR ลงเครื่อง', { icon: 'check' });
  if (act === 'change') closeWin();
  if (act === 'tax') { const p = paid()[tripId()], t = e.target.closest('button'); const d = p?.docs?.[+t.dataset.i]; if (d?.file) toast(`ไฟล์ของร้าน: ${esc(d.file)} (mockup ไม่ได้เก็บไฟล์จริง)`); else if (d) showTaxDoc([d], t); }
  if (act === 'fix') { const id = tripId(), p = paid()[id]; fixTax(p.tax, p.fix.why, e.target.closest('button'), (tax) => { const all = paid(); all[id].tax = tax; all[id].docs.forEach((d) => { if (!d.no) d.tax = tax; }); delete all[id].fix; localStorage.setItem(KEY, JSON.stringify(all)); tick(); toast('ส่งข้อมูลใหม่ให้ร้านแล้ว', { icon: 'check' }); }); }
  if (act === 'issue') { const all = paid(), d = all[tripId()].docs[0]; d.no = `NW-${new Date().getFullYear() + 543}-0042`; d.at = Date.now(); localStorage.setItem(KEY, JSON.stringify(all)); tick(); toast('ร้านออกใบกำกับภาษีแล้ว ส่งให้ทางอีเมล', { icon: 'check' }); }
  if (act === 'fill') {
    const f = $('#cn-form'); if (!f) return;
    Object.entries({ first: 'สมชาย', last: 'ใจดี', email: 'somchai@example.com', phone: '081 234 5678' }).forEach(([k, v]) => { const i = f.elements[k]; i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  if (act === 'restart') {
    Object.keys(paid()).forEach((id) => { if (store.booking(id)?.status === 'confirmed') store.updateBooking(id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: 0 }); });
    store.setCart(null); location.hash = `#/search/${SHOP}`; location.reload();
  }
});

/* ---------- steps 5 and 6: the fee on the confirmation, and the refund without it ---------- */
const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
const patchTrip = () => {
  const b = tripId() && store.booking(tripId()), p = b && paid()[b.id];
  if (!p) return;
  const box = $('.gk-card.cn-money'), all = p.rent + p.fee, name = way(p.k).title, back = Math.max(0, p.rent - (b.fee || 0));
  if (box && !$('[data-fl-fee]', box)) {
    $('.cn-money__total', box).insertAdjacentHTML('beforebegin', `<dl data-fl-fee><div><dt>ค่าเช่ารถ</dt><dd>${amt(p.full)}</dd></div>
      ${p.off ? `<div class="cn-money__off"><dt>ส่วนลด<small>โค้ด ${esc(p.code)}</small></dt><dd>−${amt(p.off)}</dd></div>` : ''}
      ${p.now ? `<div><dt>ค่าธรรมเนียมการชำระเงิน<small>${name} ${rateOf(way(p.k), { total: p.rent })} · ไม่คืนเมื่อยกเลิก</small></dt><dd>${amt(p.fee)}</dd></div>` : ''}</dl>`);
    setText($('.cn-money__total > b', box), amt(all));
    const dd = box.querySelectorAll('.cn-money__when dd');
    if (p.now) { $('.cn-money__when div:first-child dt', box).innerHTML = `ชำระแล้ว<small>${name} · ${stamp(p.at)} น.</small>`; setText(dd[0], amt(all)); } else setText(dd[1], amt(all));
  }
  /* the documents: the shop's waits for the shop, ours is there at once (and stays after a cancellation: the fee is not given back) */
  const gone = b.status === 'cancelled', docKey = p.docs ? `${gone}${p.docs.map((d) => d.no).join()}${p.fix?.at || ''}` : '', had = box && $('.fl-tax', box);
  if (had && had.dataset.key !== docKey) had.remove();
  if (box && docKey && !$('.fl-tax', box)) box.insertAdjacentHTML('beforeend', `<div class="fl-tax" data-key="${esc(docKey)}"><b>${icon('file')}ใบกำกับภาษีเต็มรูปแบบ</b><small>${esc(p.tax.name)} · ส่งไปที่ ${esc(p.tax.email)}</small>
    ${p.docs.map((d, i) => { const shop = d.by === 'shop'; return `<div class="fl-doc"><span><b>${shop ? 'ค่าเช่า' : 'ค่าธรรมเนียม'} ${amt(d.total)}</b><small>${shop ? 'ออกโดยร้าน' : 'ออกโดยเช่าง่าย'}${d.no ? ` · ${esc(d.no)}` : ''}</small>
      ${d.no ? C.tag('ออกแล้ว', 'good') : gone ? C.tag('ยกเลิกคำขอแล้ว', 'plain') : shop && p.fix ? C.tag('ร้านขอให้แก้ข้อมูล', 'bad') : C.tag(p.now ? 'รอร้านออก' : 'ร้านออกให้วันรับรถ', 'warn')}${shop && p.fix && !gone ? `<small>${esc(p.fix.why)}</small>` : ''}</span>
      ${gone && !d.no ? '' : shop && p.fix ? C.btn('แก้ข้อมูล', { size: 'sm', variant: 'primary', attrs: 'data-fl="fix"' }) : C.btn(d.no ? 'เปิดดู' : 'ดูตัวอย่าง', { size: 'sm', attrs: `data-fl="tax" data-i="${i}"` })}</div>`; }).join('')}
    ${gone || p.docs[0].no ? '' : `<div class="fl-sim"><b>จำลอง (เฉพาะ mockup)</b>${C.btn('ร้านออกเอกสารแล้ว', { size: 'sm', attrs: 'data-fl="issue"' })}<a class="gk-btn gk-btn--sm" href="./shop.html" target="_blank">เปิดฝั่งร้าน</a></div>`}</div>`);
  if (!p.now) {   // at the shop: the amount to bring is the one after the code
    const li = p.off && [...document.querySelectorAll('.cn-checks li span')].find((x) => x.textContent.includes(`ค่าเช่า ${baht(b.payAtShop)}`));
    if (li) li.textContent = li.textContent.replace(`ค่าเช่า ${baht(b.payAtShop)}`, `ค่าเช่า ${amt(p.rent)}`);
    return;
  }
  const thanks = $('.cn-done p');
  if (thanks && !thanks.dataset.fl) { thanks.dataset.fl = '1'; thanks.innerHTML = thanks.innerHTML.replace(`ชำระแล้ว ${baht(b.payNow)}`, `ชำระแล้ว ${amt(all)} (${name})`); }
  const terms = $('.cn-manage .cn-terms');
  if (terms && !$('[data-fl-t]', terms)) terms.insertAdjacentHTML('beforeend', `<li class="is-muted" data-fl-t>${icon('info')}<span>ค่าธรรมเนียมชำระเงิน ${amt(p.fee)} ไม่คืน</span></li>`);
  /* the question before cancelling */
  const free = [...document.querySelectorAll('body > :not(#app):not(#mk-guide) b')].find((x) => x.textContent === 'ยกเลิกฟรี' && !x.dataset.fl);
  if (free) {
    free.dataset.fl = '1';
    if (free.nextSibling?.nodeType === 3) free.nextSibling.textContent = ' ไม่คิดค่าเช่า';
    free.parentElement.insertAdjacentHTML('beforeend', `<dl class="fl-cancel"><div><dt>ยอดที่ชำระแล้ว</dt><dd>${amt(all)}</dd></div><div><dt>ค่าธรรมเนียมการชำระเงิน (ไม่คืน)</dt><dd>−${amt(p.fee)}</dd></div><div class="is-total"><dt><b>ยอดที่จะได้คืน</b></dt><dd><b>${amt(back)}</b></dd></div></dl>`);
  }
  const warn = $('.cn-warnbox.is-bad');
  if (b.status === 'cancelled' && warn && !$('.fl-refund')) {
    warn.insertAdjacentHTML('afterend', `<section class="gk-card fl-refund"><h2 class="cn-h3">การคืนเงิน</h2>
      <dl class="cn-kv cn-kv--money"><div><dt>ยอดที่ชำระแล้ว (${esc(name)})</dt><dd>${amt(all)}</dd></div>${b.fee ? `<div><dt>ค่าธรรมเนียมการยกเลิก</dt><dd>−${amt(b.fee)}</dd></div>` : ''}
      <div><dt>ค่าธรรมเนียมการชำระเงิน (ไม่คืน)</dt><dd>−${amt(p.fee)}</dd></div><div class="is-total"><dt><b>ยอดที่ได้คืน</b></dt><dd>${amt(back)}</dd></div></dl>
      <ul class="cn-terms"><li>${icon('clock')}<span>ทีมงานอนุมัติแล้ว เงินคืนเข้าช่องทางเดิม และแจ้งทางอีเมล</span></li></ul></section>`);
  }
  if (b.status !== 'cancelled') $('.fl-refund')?.remove();
};
const patchShop = () => {   // "no booking fees" is no longer the whole truth once a payment fee exists
  const li = [...document.querySelectorAll('.cn-reserve__why li')].find((x) => x.textContent.trim() === 'ไม่มีค่าธรรมเนียมการจอง');
  if (li) li.lastChild.textContent = 'ไม่มีค่าธรรมเนียมการจอง · จ่ายออนไลน์มีค่าธรรมเนียมตามช่องทาง';
};
let queued = false;
const tick = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; guide(); patchTrip(); patchShop(); }); };
new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
addEventListener('hashchange', tick);
addEventListener('storage', (e) => { if (e.key === KEY) tick(); });   // the shop's side open in another tab
tick();
