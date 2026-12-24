/* MOCKUP, not part of the product: the shop's side of "every price has the VAT in it" (decided 23 Dec 2026).
   1. ธุรกิจและบัญชีรับเงิน: is the shop registered, its ภ.พ.20 and the day it started, checked by the team on its own, so
      the payouts are not held up while they look. The rest of the real page needs the server and is not drawn here.
   2. รุ่นรถและราคา: what is left of each price after the VAT, and what to set to be left with a given amount.
   Nothing is sent and no file is kept, only its name. */
import * as C from '@gecko-ui-kit/components';
import { popover, confirm, toast } from '@gecko-ui-kit/overlays';
import { store } from '/src/store.js';
import { baht, icon, esc } from '/src/ui.js';
import { MODELS } from '/src/data/catalog.js';
import { splitVat } from './tax-doc.js';
import { vatState, setVat, onVat } from './vat.js';
import { look, onLook } from './look.js';
import { drawBiz as drawLook, forget } from './biz.js';
import { share, priceToGet, linesHTML, amt as money, rate } from './share.js';

const $ = (s, r = document) => r.querySelector(s);
const amt = (n) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const long = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
const fleet = () => store.shop('nimman-wheels').fleet;
const inPrice = () => vatState().s !== 'no';   // registered is registered: the VAT is in the price from the day the shop says so

/* ---------- ธุรกิจและบัญชีรับเงิน ---------- */
const TAG = { no: ['ไม่ได้จด VAT', 'plain'], wait: ['รอทีมงานตรวจ', 'warn'], fix: ['ทีมงานขอให้แก้', 'bad'], yes: ['จด VAT แล้ว', 'good'] };
let draws = 0, pick = null, file = null, from = '', editing = false;   // what is on the form and not sent yet
const example = () => { const l = fleet()[0], { base, vat } = splitVat(l.price); return { name: MODELS[l.model].name, price: l.price, base, vat }; };
const effect = (yes) => { const x = example(); return `<div class="sv-eff"><b>${esc(x.name)} ตั้งราคา ${baht(x.price)}/วัน</b><dl class="sh-sum">
  <div><dt>ลูกค้าจ่าย</dt><dd>${amt(x.price)}</dd></div>${yes ? `<div class="is-sub"><dt>VAT 7% ที่ร้านนำส่ง</dt><dd>−${amt(x.vat)}</dd></div>` : ''}
  <div class="is-total"><dt>เหลือก่อนหักค่าคอมมิชชัน</dt><dd>${amt(yes ? x.base : x.price)}</dd></div></dl></div>`; };
const DONE = {
  yes: (v) => ['good', 'ลูกค้าขอใบกำกับภาษีได้แล้ว', `เริ่มจด ${long(v.from)} · ${esc(v.file)}`],
  wait: (v) => ['info', 'ทีมงานกำลังตรวจ ภ.พ.20', `${esc(v.file)} · ระหว่างนี้ร้านรับจองและรับเงินได้ตามปกติ แต่ลูกค้ายังขอใบกำกับภาษีไม่ได้`],
};
const cardHTML = () => {
  const v = vatState(), yes = pick === 'yes', done = DONE[v.s] && yes && !editing;
  return `<section class="gk-card cn-biz__card sv-card"><div class="sh-booking__head"><h2 class="cn-h3">ภาษีมูลค่าเพิ่ม (VAT)</h2>${C.tag(...(yes === (v.s !== 'no') ? TAG[v.s] : ['ยังไม่ได้บันทึก', 'plain']))}</div>
    <div data-sv-pick></div>
    ${v.s === 'fix' && yes ? '<div data-sv-note></div>' : ''}
    ${done ? `<div data-sv-note></div><div>${C.btn('เปลี่ยนไฟล์หรือวันที่', { size: 'sm', attrs: 'data-sv="edit"' })}</div>`
    : yes ? `<form class="sv-form" data-sv-form novalidate><div class="sv-two">${C.field('วันที่เริ่มจด (ตาม ภ.พ.20)', C.input({ type: 'date', value: from, a: `name="from" required max="${today()}"` }))}
        <div class="gk-field"><span>ใบทะเบียน ภ.พ.20</span><div data-sv-drop></div></div></div><p class="mk-err" data-sv-err role="alert"></p>
        <div class="sh-acts">${C.btn('ส่งให้ทีมงานตรวจ', { variant: 'primary', icon: 'check', type: 'submit' })}${editing ? C.btn('ยกเลิก', { attrs: 'data-sv="back"' }) : ''}</div></form>`
    : v.s !== 'no' ? `<div class="sh-acts">${C.btn('บันทึกว่าไม่ได้จด VAT', { variant: 'primary', attrs: 'data-sv="off"' })}</div>` : ''}
    ${effect(yes)}
    <p class="cn-muted sv-foot">${yes ? 'ทุกราคาในร้านนับว่ารวม VAT แล้ว ลูกค้าจ่ายเท่าเดิม <button type="button" class="sv-link" data-sv="all">ดูยอดของทุกรุ่น</button>' : 'รายรับเกิน 1.8 ล้านบาทต่อปี ต้องยื่นจด VAT ภายใน 30 วัน'}</p>
    ${v.s === 'wait' && !editing ? `<div class="sv-sim"><b>จำลอง (เฉพาะ mockup)</b>${C.btn('ทีมงานอนุมัติ', { size: 'sm', attrs: 'data-sv="ok"' })}${C.btn('ทีมงานขอให้แก้', { size: 'sm', attrs: 'data-sv="bad"' })}</div>` : ''}</section>
  <p class="cn-muted sv-rest">mockup แสดงเฉพาะส่วน VAT · ข้อมูลผู้ประกอบการและบัญชีรับเงินในหน้านี้เหมือนเดิม</p>`;
};
const drawCard = () => {
  const box = $('.sv-page'); if (!box) return;
  const v = vatState(); pick ??= v.s === 'no' ? 'no' : 'yes';
  box.innerHTML = cardHTML();
  C.radioCards($('[data-sv-pick]', box), { label: 'ร้านจด VAT หรือยัง', hideLabel: true, layout: 'grid', min: 220, name: `sv-vat-${++draws}`, value: pick,
    options: [{ value: 'no', title: 'ยังไม่ได้จด', desc: 'ไม่มี VAT ในราคา ออกใบกำกับภาษีไม่ได้' }, { value: 'yes', title: 'จดแล้ว', desc: 'ราคารวม VAT แล้ว ลูกค้าขอใบกำกับภาษีได้' }],
    /* drawn again once the click is over, each drawing with its own radio group: a list being replaced cannot take the tick */
    onChange: (x) => { const to = typeof x === 'string' ? x : x?.value; if (to === pick) return; pick = to; editing = false; setTimeout(() => { drawCard(); $(`.sv-page input[value="${to}"]`)?.focus({ preventScroll: true }); }); } });
  const note = $('[data-sv-note]', box);
  if (note) { const [tone, title, body] = v.s === 'fix' ? ['warn', 'ทีมงานขอให้แก้', esc(v.why)] : DONE[v.s](v); C.alert(note, { tone, title, body }); }
  const f = $('[data-sv-form]', box); if (!f) return;
  const err = (t, name) => { $('[data-sv-err]', f).textContent = t; if (name) f.elements[name].focus({ preventScroll: true }); };
  C.fileDrop($('[data-sv-drop]', f), { accept: '.pdf,application/pdf,image/jpeg,image/png', multiple: false, maxSize: 10 * 1024 * 1024, compact: true, words: { title: 'วางไฟล์หรือเลือกไฟล์', hint: 'PDF, JPG หรือ PNG ไม่เกิน 10 MB' },
    onChange: (files) => { const x = [...(files || [])].at(-1); file = x?.name || x?.file?.name || null; if (file) err(''); } });
  f.addEventListener('input', (e) => { if (e.target.name === 'from') { from = e.target.value; err(''); } });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!from || from > today()) return err(from ? 'วันที่เริ่มจดต้องไม่เกินวันนี้' : 'ใส่วันที่เริ่มจด', 'from');
    if (!file) return err('แนบใบ ภ.พ.20 ก่อน');
    setVat({ s: 'wait', was: vatState().was, file, from }); editing = false; file = null; drawCard(); toast('ส่ง ภ.พ.20 ให้ทีมงานตรวจแล้ว', { icon: 'check' });
  });
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-sv]'); if (!b) return;
  const act = b.dataset.sv, v = vatState();
  if (act === 'calc') return calc(b);
  if (act === 'all') return every(b);
  if (act === 'edit') { editing = true; from = v.from; file = null; }
  if (act === 'back') editing = false;
  if (act === 'ok') { setVat({ ...v, s: 'yes', was: true }); toast('ทีมงานอนุมัติแล้ว ลูกค้าขอใบกำกับภาษีได้', { icon: 'check' }); }
  if (act === 'bad') { from = v.from; setVat({ ...v, s: 'fix', why: 'รูปไม่ชัด อ่านเลขทะเบียนไม่ออก' }); }
  if (act === 'off') {
    if (!(await confirm({ title: 'เปลี่ยนเป็นไม่ได้จด VAT?', body: 'ลูกค้าใหม่จะขอใบกำกับภาษีไม่ได้ คำขอที่รอออกอยู่ร้านยังต้องออกให้ครบ', ok: 'เปลี่ยน', cancel: 'ไม่เปลี่ยน', anchor: b }))) return;
    setVat({ s: 'no', was: v.was }); toast('บันทึกแล้ว', { icon: 'check' });
  }
  drawCard();
});
const drawBiz = () => {
  if (location.hash !== '#/business') { pick = null; editing = false; return; }
  const body = $('main .page .page__body'), want = look() === 'old' ? 'sv-page' : 'lk-page'; if (!body || $(`.${want}`, body)) return;
  body.innerHTML = `<div class="${want}"></div>`; if (look() === 'old') drawCard(); else drawLook($('.lk-page', body));
};

/* ---------- รุ่นรถและราคา ---------- */
const STEP = 'ราคาในระบบเป็นบาทเต็ม จึงปัดขึ้น';
/** the lowest whole-baht price that leaves at least this much after the VAT */
export const priceFor = (left) => { let p = Math.ceil(Math.round(left * 107) / 100); while (splitVat(p).base < left) p++; while (p > 1 && splitVat(p - 1).base >= left) p--; return p; };
const calc = (btn) => popover(btn, C.raw(`<div class="sv-calc"><h3 class="cn-h3">อยากเหลือเท่าไรหลังหัก VAT</h3>
    <label class="cn-rates__row"><span class="cn-rates__baht">฿</span><input class="gk-input cn-rates__num" inputmode="numeric" maxlength="5" value="${fleet()[0].price}" aria-label="ยอดที่อยากเหลือต่อวัน"><span class="cn-muted">ต่อวัน</span></label>
    <div data-out aria-live="polite"></div></div>`), { align: 'end', label: 'คำนวณราคา', bind: false, onMount: (p) => {
  const i = $('input', p), show = () => { const n = /^\d{1,5}$/.test(i.value.trim()) ? +i.value : 0; if (!n) { $('[data-out]', p).innerHTML = '<p class="cn-bad">ใส่ตัวเลข 1 บาทขึ้นไป</p>'; return; }
    const set = priceFor(n), { base, vat } = splitVat(set); $('[data-out]', p).innerHTML = `<p class="sv-calc__set">ตั้งราคา <b>${baht(set)}</b></p><p class="cn-muted">เหลือ ${amt(base)} · VAT ${amt(vat)}</p><p class="cn-muted">${STEP}</p>`; };
  i.addEventListener('input', show); show(); i.focus({ preventScroll: true }); i.select();
} });
/* every model's amount, over the page: the form being filled in stays as it is */
const every = (btn) => popover(btn, C.raw(`<div class="sv-calc"><h3 class="cn-h3">เหลือหลังหัก VAT ต่อวัน</h3><dl class="sv-all">${fleet().map((l) => `<div><dt>${esc(MODELS[l.model].name)}<small>ลูกค้าจ่าย ${baht(l.price)}</small></dt><dd>${amt(splitVat(l.price).base)}</dd></div>`).join('')}</dl></div>`), { align: 'start', label: 'ยอดหลังหัก VAT ของทุกรุ่น', bind: false });
const setNet = (cell, price) => {
  let el = $('.sv-net', cell); const want = inPrice() && price ? `หลังหัก VAT ${amt(splitVat(price).base)}` : '';
  if (!want) { el?.remove(); return; }
  if (!el) { el = document.createElement('small'); el.className = 'sv-net'; cell.append(el); }
  if (el.textContent !== want) el.textContent = want;
};
/* A: one figure under each price, its breakdown and "what should I ask" on a tap · B: the whole sum under each model */
const line = (model) => fleet().find((l) => l.model === model);
const getHTML = (price) => `ร้านได้ <b>${money(share(price, inPrice()).got)}</b>${icon('down')}`;
const sumHTML = (price) => { const s = share(price, inPrice()), reg = inPrice(); return `<dl><div class="is-got"><dt>ร้านได้</dt><dd>${money(s.got)}</dd></div><div class="is-fee"><dt>ค่าคอมฯ ${+(rate() * 100).toFixed(2)}%</dt><dd>${money(s.fee)}</dd></div><div class="is-vat"><dt>${reg ? 'VAT 7%' : 'VAT ค่าคอมฯ'}</dt><dd>${money(reg ? s.vat : s.feeVat)}</dd></div></dl>`; };
const drawLooks = (list) => {
  const b = look() === 'b', key = `${look()}${inPrice()}`;
  if (list.dataset.lk !== key) { list.dataset.lk = key; document.querySelectorAll('.sv-strip, .sv-net, .lk-get, .lk-split, .lk-strip').forEach((e) => e.remove()); }
  if (!$('.lk-strip')) list.insertAdjacentHTML('beforebegin', `<div class="lk-strip"><p>${inPrice() ? 'ราคาที่ตั้ง<b>รวม VAT แล้ว</b> ลูกค้าจ่ายเท่านี้' : 'ร้านไม่ได้จด VAT ลูกค้าจ่ายเท่าราคาที่ตั้ง'}</p>${b ? C.btn('คำนวณราคา', { size: 'sm', attrs: 'data-lk-calc' }) : ''}</div>`);
  list.querySelectorAll('.cn-fleet__row').forEach((row) => {
    const cell = $('.cn-fleet__price', row)?.parentElement, l = line(row.dataset.model); if (!cell || !l) return;
    if (document.activeElement && cell.contains(document.activeElement) && document.activeElement.matches('input')) return;
    showShare(row, cell, l.price);
  });
};
const showShare = (row, cell, price) => {
  const b = look() === 'b', key = String(price || ''); let el = $(b ? '.lk-split' : '.lk-get', row);
  if (!el) { el = document.createElement(b ? 'div' : 'button'); el.className = b ? 'lk-split' : 'lk-get'; if (!b) { el.type = 'button'; el.dataset.lkGet = row.dataset.model; } (b ? row : cell).append(el); }
  if (el.dataset.price === key) return; el.dataset.price = key; el.hidden = !price; if (price) el.innerHTML = b ? sumHTML(price) : getHTML(price);
};
/* the breakdown, and the other way round: what to ask to be left with an amount; "use" types it into the row's own price */
const setPrice = (model, price) => {
  const cell = $(`.cn-fleet__row[data-model="${model}"] [data-price]`), btn = cell && ($('button', cell) || cell.firstElementChild); btn?.click();
  const i = cell && $('input', cell); if (!i) return;
  i.value = String(price); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
};
const askHTML = (start) => `<label class="lk-ask"><span>อยากได้</span><span class="cn-rates__baht">฿</span><input class="gk-input" inputmode="numeric" maxlength="5" value="${start}" aria-label="ยอดที่ร้านอยากได้ต่อวัน"><span data-ask aria-live="polite"></span></label>`;
const openShare = (btn, model) => { const l = line(model || fleet()[0].model), reg = inPrice(); let layer = null;
  layer = popover(btn, C.raw(`<div class="lk-pop"><h3 class="cn-h3">${esc(model ? MODELS[l.model].name : 'คำนวณราคา')}</h3>${model ? linesHTML(l.price, reg) : ''}${askHTML(model ? Math.floor(share(l.price, reg).got) : 250)}<div data-use></div></div>`), { align: model ? 'start' : 'end', label: 'ร้านได้เท่าไร', bind: false, onMount: (p, close) => {
    const i = $('.lk-ask input', p), show = () => { const n = /^\d{1,5}$/.test(i.value.trim()) ? +i.value : 0, set = n ? priceToGet(n, reg) : 0;
      $('[data-ask]', p).innerHTML = n ? `ตั้ง <b>${baht(set)}</b>` : ''; $('[data-use]', p).innerHTML = !n ? '<p class="cn-bad">ใส่ตัวเลข 1 บาทขึ้นไป</p>' : model ? (set === l.price ? '' : set >= 50 && set <= 99999 ? C.btn(`ใช้ราคา ${baht(set)}`, { size: 'sm', variant: 'primary', icon: 'check', attrs: `data-set="${set}"` }) : '') : linesHTML(set, reg); };
    i.addEventListener('input', show); show(); setTimeout(() => i.select());
    p.addEventListener('click', (e) => { const b = e.target.closest('[data-set]'); if (b) { close(); setPrice(model, +b.dataset.set); } });
  } }); return layer; };
document.addEventListener('click', (e) => { const g = e.target.closest?.('[data-lk-get]'), c = e.target.closest?.('[data-lk-calc]'); if (g) openShare(g, g.dataset.lkGet); if (c) openShare(c, ''); });
const drawFleet = () => {
  if (location.hash !== '#/fleet') return;
  const list = $('main .cn-fleet'); if (!list) return;
  if (look() !== 'old') return drawLooks(list);
  if (list.dataset.lk) { delete list.dataset.lk; document.querySelectorAll('.lk-get, .lk-split, .lk-strip').forEach((e) => e.remove()); }
  const had = $('.sv-strip'), on = inPrice();
  if (had && !on) had.remove();
  if (on && !had) list.insertAdjacentHTML('beforebegin', `<div class="sv-strip"><p>${icon('info')}<span><b>ราคาที่ตั้งรวม VAT 7% แล้ว</b> ลูกค้าจ่ายเท่านี้ ขอใบกำกับภาษีหรือไม่ก็เท่ากัน</span></p>${C.btn('คำนวณราคา', { size: 'sm', attrs: 'data-sv="calc"' })}</div>`);
  list.querySelectorAll('.cn-fleet__row').forEach((row) => {
    const cell = $('.cn-fleet__price', row)?.parentElement, typing = cell && $('input', cell); if (!cell) return;
    if (typing && document.activeElement === typing) return;   // the line follows the typing below
    setNet(cell, fleet().find((l) => l.model === row.dataset.model)?.price);
  });
};
document.addEventListener('input', (e) => {   // while a price is being typed, the amount left follows it
  const cell = e.target.closest?.('.cn-fleet__price')?.parentElement; if (!cell) return;
  const n = /^\d{2,5}$/.test(e.target.value.trim()) ? +e.target.value : 0; if (look() === 'old') setNet(cell, n); else showShare(cell.closest('.cn-fleet__row'), cell, n);
});

let queued = false;
const tick = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; drawBiz(); drawFleet(); }); };
new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
addEventListener('hashchange', tick); onVat(() => { drawCard(); const p = $('.lk-page'); if (p) { forget(); drawLook(p); } tick(); }); onLook(() => { forget(); const p = $('.lk-page'); if (p && look() !== 'old') drawLook(p); tick(); });   // between A and B the page is drawn again in place; to and from the old one it is replaced
tick();
