/* MOCKUP, not part of the product: ธุรกิจและบัญชีรับเงิน, the whole page on sample data (the real one needs the server).
   A: three rows that say what is set; each opens its own short form over the page. B: every field on the page, and beside it
   the checks and what the shop is left with. Three parts, each checked by the team on its own: a new ภ.พ.20 does not stop
   the payouts. The address is one value per field. Nothing is sent. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '/src/store.js';
import { baht, icon, esc } from '/src/ui.js';
import { MODELS } from '/src/data/catalog.js';
import { choicePairs, choiceName } from '/src/data/choices.js';
import { look } from './look.js';
import { vatState, setVat } from './vat.js';
import { goodTaxId } from './extras.js';
import { addressChecks, addressFields, addressLine, bindAddress, cleanAddress, ADDRESS_KEYS } from './address.js';
import { linesHTML, share, amt } from './share.js';

const KEY = 'mk-shop-biz', $ = (s, r = document) => r.querySelector(s);
const START = { who: { s: 'yes', kind: 'company', name: 'บริษัท นิมมาน วีลส์ (ตัวอย่าง) จำกัด', id: '0-0000-00000-03-5', branch: '00000', address: { house_no: '2', building: '', moo: '', soi: '', road: 'ตัวอย่าง', subdistrict: 'สุเทพ', district: 'เมืองเชียงใหม่', province: 'เชียงใหม่', postcode: '50200' } },
  bank: { s: 'yes', method: 'promptpay', pp: '0-0000-00000-03-5', bank: 'kbank', acc: '0000000000', holder: 'บริษัท นิมมาน วีลส์ (ตัวอย่าง) จำกัด', file: 'หน้าสมุดบัญชี-ตัวอย่าง.pdf' } };
const biz = () => { try { return JSON.parse(localStorage.getItem(KEY)) || START; } catch { return START; } };
const put = (part, v) => localStorage.setItem(KEY, JSON.stringify({ ...biz(), [part]: v }));
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const digits = (v) => String(v || '').replace(/\D/g, '');
const tail = (v) => `•••• ${digits(v).slice(-4)}`;
export const registered = () => vatState().s !== 'no';

/* ---------- the three parts: the words when closed, the form, its checks ---------- */
const TAGS = { yes: ['ตรวจแล้ว', 'good'], wait: ['รอทีมงานตรวจ', 'warn'], fix: ['ขอให้แก้', 'bad'], no: ['ไม่ได้จด', 'plain'] };
const inp = (name, value, more = '') => C.input({ value: value || '', a: `name="${name}" autocomplete="off" ${more}` });
const PARTS = {
  who: { icon: 'store', title: 'ผู้ประกอบการ', get: () => biz().who,
    say: (v) => [v.name, `เลขผู้เสียภาษี ${v.id}`], more: (v) => addressLine(v.address),
    form: (v) => `${C.seg('kind', [['person', 'บุคคลธรรมดา'], ['company', 'นิติบุคคล']], v.kind, { size: 'sm' })}
      <div class="lk-grid">${C.field(v.kind === 'company' ? 'ชื่อบริษัท' : 'ชื่อ-นามสกุล', inp('name', v.name, 'maxlength="200"'))}${C.field('เลขผู้เสียภาษี 13 หลัก', inp('id', v.id, 'inputmode="numeric" maxlength="17"'))}${v.kind === 'company' ? C.field('รหัสสาขา', inp('branch', v.branch, 'inputmode="numeric" maxlength="5"')) : ''}</div>
      <div class="mk-extra lk-addr">${addressFields(v.address)}</div>`,
    bind: (f, v) => bindAddress(f, v.address),
    checks: (v) => ({ name: (x) => !String(x || '').trim() && 'กรอกชื่อตามทะเบียน', id: (x) => !goodTaxId(x) && 'เลขไม่ถูกต้อง ตรวจให้ครบ 13 หลัก', branch: (x) => v.kind === 'company' && !/^\d{5}$/.test(x || '') && 'รหัสสาขามี 5 หลัก', ...addressChecks }) },
  vat: { icon: 'file', title: 'ภาษีมูลค่าเพิ่ม (VAT)', get: () => { const v = vatState(); return { ...v, reg: v.s === 'no' ? 'no' : 'yes' }; },
    say: (v) => ({ no: ['ราคาไม่มี VAT', 'ลูกค้าขอใบกำกับภาษีไม่ได้'], wait: ['ส่ง ภ.พ.20 แล้ว', 'ลูกค้าขอใบกำกับภาษีได้เมื่อตรวจผ่าน'], fix: [v.why, 'แนบ ภ.พ.20 ใหม่'], yes: [`จดแล้ว ตั้งแต่ ${v.from ? day(v.from) : ''}`, 'ลูกค้าขอใบกำกับภาษีได้'] })[v.s], more: (v) => v.file || '',
    form: (v) => `${C.seg('reg', [['no', 'ยังไม่ได้จด'], ['yes', 'จดแล้ว']], v.reg, { size: 'sm' })}
      ${v.reg === 'yes' ? `<div class="lk-grid">${C.field('วันที่เริ่มจด', C.input({ type: 'date', value: v.from || '', a: `name="from" max="${today()}"` }))}<div class="gk-field"><span>ใบ ภ.พ.20</span>${fileHTML(v)}</div></div>` : '<p class="cn-muted">รายรับเกิน 1.8 ล้านบาทต่อปี ต้องยื่นจดภายใน 30 วัน</p>'}`,
    checks: (v) => (v.reg === 'yes' ? { from: (x) => (!x ? 'ใส่วันที่เริ่มจด' : x > today() && 'ต้องไม่เกินวันนี้') } : {}) },
  bank: { icon: 'wallet', title: 'บัญชีรับเงิน', get: () => biz().bank,
    say: (v) => [v.method === 'promptpay' ? `พร้อมเพย์ ${tail(v.pp)}` : `${choiceName('bank', v.bank, 'th')} ${tail(v.acc)}`, v.holder], more: () => 'โอนค่าเช่าให้ร้านทุกสัปดาห์',
    form: (v) => `${C.seg('method', [['promptpay', 'พร้อมเพย์'], ['bank', 'บัญชีธนาคาร']], v.method, { size: 'sm' })}
      <div class="lk-grid">${v.method === 'promptpay' ? C.field('เลขพร้อมเพย์', inp('pp', v.pp, 'inputmode="numeric" maxlength="17"')) : `${C.field('ธนาคาร', C.select(choicePairs('bank', 'th'), v.bank, 'name="bank"'))}${C.field('เลขบัญชี', inp('acc', v.acc, 'inputmode="numeric" maxlength="20"'))}`}
      ${C.field('ชื่อบัญชี', inp('holder', v.holder, 'maxlength="200"'))}<div class="gk-field"><span>หน้าสมุดบัญชี</span>${fileHTML(v)}</div></div>`,
    checks: (v) => ({ holder: (x) => !String(x || '').trim() && 'กรอกชื่อบัญชี', ...(v.method === 'promptpay' ? { pp: (x) => !(/^0\d{9}$/.test(digits(x)) || goodTaxId(x)) && 'ใช้เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก' } : { acc: (x) => !/^\d{10,15}$/.test(digits(x)) && 'เลขบัญชีมี 10–15 หลัก' }) }) },
};
const fileHTML = (v) => (v.file && !v.again ? `<div class="lk-file">${icon('file')}<span>${esc(v.file)}</span>${C.btn('เปลี่ยน', { size: 'sm', variant: 'ghost', attrs: 'data-lk-again' })}</div>` : '<div data-lk-drop></div>');
const vatRow = (v) => v.s === 'no';

/** one part's form in `box`; `v` holds what is typed, also while it is drawn again · after(): saved */
const mountForm = (box, key, v, after, extra = '') => {
  const p = PARTS[key], draw = (focus) => {
    const was = p.get(), leaving = key === 'vat' && v.reg === 'no', same = key === 'vat' && leaving && was.s === 'no';
    box.innerHTML = `<form class="lk-form" data-lk-form="${key}" novalidate>${p.form(v)}<p class="mk-err" data-lk-err role="alert"></p>
      ${same ? '' : `<div class="sh-acts" data-lk-acts>${C.btn(leaving ? 'บันทึก' : 'ส่งให้ทีมงานตรวจ', { variant: 'primary', icon: 'check', type: 'submit' })}${extra}</div>`}</form>`;
    const f = $('form', box), err = $('[data-lk-err]', f), acts = $('[data-lk-acts]', f), start = JSON.stringify(was);
    const changed = () => { if (acts) acts.hidden = JSON.stringify(v) === start; }; changed();
    C.bindSeg(f, (n, x) => { if (v[n] === x) return; v[n] = x; draw(`[data-seg="${n}"] [aria-pressed="true"]`); after.redrawn?.(v); });
    if (focus) $(focus, box)?.focus({ preventScroll: true });
    f.addEventListener('input', (e) => { const k = e.target.name; if (!k) return; (ADDRESS_KEYS.includes(k) ? v.address : v)[k] = e.target.value; err.textContent = ''; changed(); });
    f.addEventListener('change', () => setTimeout(changed));
    f.addEventListener('click', (e) => { if (e.target.closest('[data-lk-again]')) { v.again = true; draw(); } });
    p.bind?.(f, v);
    const drop = $('[data-lk-drop]', f);
    if (drop) C.fileDrop(drop, { accept: '.pdf,application/pdf,image/jpeg,image/png', multiple: false, maxSize: 10 * 1024 * 1024, compact: true, words: { title: 'วางไฟล์หรือเลือกไฟล์', hint: 'PDF, JPG, PNG ไม่เกิน 10 MB' },
      onChange: (files) => { const x = [...(files || [])].at(-1); v.next = x?.name || x?.file?.name || ''; if (v.next) err.textContent = ''; } });
    C.form(f, { checks: p.checks(v), submit: async () => true, onSuccess: async () => {
      const file = v.again || !v.file ? v.next : v.file;
      if (key !== 'who' && !leaving && !file) { err.textContent = key === 'vat' ? 'แนบใบ ภ.พ.20' : 'แนบหน้าสมุดบัญชี'; return; }
      if (key === 'vat') {
        if (leaving && !(await confirm({ title: 'เปลี่ยนเป็นไม่ได้จด VAT?', body: 'ลูกค้าใหม่จะขอใบกำกับภาษีไม่ได้ คำขอที่รอออกอยู่ร้านยังต้องออกให้ครบ', ok: 'เปลี่ยน', cancel: 'ไม่เปลี่ยน', anchor: $('[type=submit]', f) }))) return;
        setVat(leaving ? { s: 'no', was: was.was } : { s: 'wait', was: was.was, file, from: v.from });
      } else if (key === 'who') put('who', { ...v, s: 'wait', address: cleanAddress(v.address) });
      else { const { again, next, ...keep } = v; put('bank', { ...keep, file, s: 'wait' }); }
      after(); toast(leaving ? 'บันทึกแล้ว' : 'ส่งให้ทีมงานตรวจแล้ว', { icon: 'check' });
    } });
  };
  draw();
};
const fresh = (key) => { const v = structuredClone(PARTS[key].get()); if (v.s === 'fix') v.again = true; return v; };   // sent back: a new file is what is asked for
const simHTML = () => { const waiting = Object.keys(PARTS).filter((k) => PARTS[k].get().s === 'wait'); return waiting.length ? `<div class="sv-sim"><b>จำลอง (เฉพาะ mockup)</b>${C.btn('ทีมงานอนุมัติ', { size: 'sm', attrs: 'data-lk="ok"' })}${waiting.includes('vat') ? C.btn('ขอให้แก้ ภ.พ.20', { size: 'sm', attrs: 'data-lk="bad"' }) : ''}</div>` : ''; };

/* ---------- A: three rows ---------- */
const rowHTML = (key) => { const p = PARTS[key], v = p.get(), [one, two] = p.say(v); return `<li class="lk-row"><span class="lk-row__icon">${icon(p.icon)}</span>
  <div class="lk-row__text"><span class="lk-row__top"><b>${p.title}</b>${C.tag(...TAGS[v.s])}</span><span>${esc(one)}</span><small>${esc(two)}</small></div>
  ${C.btn(key === 'vat' && vatRow(v) ? 'แจ้งจด VAT' : 'แก้', { size: 'sm', variant: v.s === 'fix' ? 'primary' : '', attrs: `data-lk-edit="${key}" aria-label="แก้${p.title}"` })}</li>`; };
const drawA = (page) => { page.innerHTML = `<ul class="gk-card lk-rows">${Object.keys(PARTS).map(rowHTML).join('')}</ul><p class="cn-muted lk-foot">${icon('lock')}เห็นเฉพาะเจ้าของร้านและทีมงานเช่าง่าย</p>${simHTML()}`; };
const openEdit = (key) => {
  const p = PARTS[key], v = fresh(key); let layer = null;
  layer = drawer({ title: p.title, sub: key === 'bank' ? 'แก้แล้วทีมงานตรวจก่อนโอนรอบถัดไป' : '', body: C.raw('<div class="lk-panel" data-lk-panel></div>'), onMount: (el) => {
    const box = $('[data-lk-panel]', el), eff = document.createElement('div'), form = document.createElement('div'); box.append(form); if (key === 'vat') box.append(eff);
    const effect = (x) => { if (key === 'vat') eff.innerHTML = effectHTML(x.reg === 'yes'); };
    const after = () => { layer.close(); redraw(); }; after.redrawn = effect; mountForm(form, key, v, after); effect(v);
  } });
};

/* ---------- B: everything on the page ---------- */
let model = '';
const effectHTML = (reg, pick = false) => { const fl = store.shop('nimman-wheels').fleet, l = fl.find((x) => x.model === model) || fl.find((x) => x.model === 'click125') || fl[0];
  return `<div class="lk-eff"><div class="lk-eff__head"><b>ร้านได้เท่าไร</b>${pick ? C.select(fl.map((x) => [x.model, MODELS[x.model].name]), l.model, 'data-lk-model aria-label="รุ่นรถ"') : `<small>${esc(MODELS[l.model].name)} ต่อวัน</small>`}</div>${linesHTML(l.price, reg)}</div>`; };
const typed = {};   // B keeps what is typed when the page is drawn again
const drawB = (page) => {
  page.innerHTML = `<div class="lk-cols"><div class="lk-main">${Object.entries(PARTS).map(([k, p]) => `<section class="gk-card lk-card"><header><span class="lk-row__icon">${icon(p.icon)}</span><h2 class="cn-h3">${p.title}</h2>${C.tag(...TAGS[p.get().s])}</header>${p.get().s === 'fix' ? `<p class="lk-why">${icon('alert')}${esc(p.get().why)}</p>` : ''}<div data-lk-part="${k}"></div></section>`).join('')}</div>
    <aside class="lk-side"><section class="gk-card lk-card lk-status"><h2 class="cn-h3">การตรวจของทีมงาน</h2><ul class="lk-checks">${Object.values(PARTS).map((p) => { const s = p.get().s; return `<li class="is-${s}">${icon({ yes: 'check', wait: 'clock', fix: 'alert', no: 'minus' }[s])}<span>${p.title}</span><small>${TAGS[s][0]}</small></li>`; }).join('')}</ul><p class="cn-muted">ตรวจแยกกันภายใน 1 วันทำการ แจ้งผลทางอีเมล</p></section>${simHTML()}
      <section class="gk-card lk-card" data-lk-eff></section>
      <p class="cn-muted lk-foot">${icon('lock')}เห็นเฉพาะเจ้าของร้านและทีมงานเช่าง่าย</p></aside></div>`;
  const eff = (reg) => { $('[data-lk-eff]', page).innerHTML = effectHTML(reg, true); };
  Object.keys(PARTS).forEach((k) => { const v = (typed[k] ||= fresh(k)), after = () => { delete typed[k]; redraw(); }; if (k === 'vat') after.redrawn = (x) => eff(x.reg === 'yes'); mountForm($(`[data-lk-part="${k}"]`, page), k, v, after); });
  eff(typed.vat.reg === 'yes');
};
document.addEventListener('change', (e) => { if (!e.target.matches?.('[data-lk-model]')) return; model = e.target.value; const box = e.target.closest('[data-lk-eff]'); box.innerHTML = effectHTML(typed.vat?.reg === 'yes', true); $('[data-lk-model]', box).focus({ preventScroll: true }); });

/** the page's body in the layout chosen */
export const drawBiz = (page) => (look() === 'a' ? drawA : drawB)(page);
const redraw = () => { const page = $('.lk-page'); if (page) drawBiz(page); };
export const forget = () => Object.keys(typed).forEach((k) => delete typed[k]);
document.addEventListener('click', (e) => {
  const edit = e.target.closest?.('[data-lk-edit]'), sim = e.target.closest?.('[data-lk]')?.dataset.lk;
  if (edit) openEdit(edit.dataset.lkEdit);
  if (sim === 'ok') { const b = biz(); ['who', 'bank'].forEach((k) => { if (b[k].s === 'wait') put(k, { ...biz()[k], s: 'yes' }); }); if (vatState().s === 'wait') setVat({ ...vatState(), s: 'yes', was: true }); forget(); redraw(); toast('ทีมงานอนุมัติแล้ว', { icon: 'check' }); }
  if (sim === 'bad') { setVat({ ...vatState(), s: 'fix', why: 'รูปไม่ชัด อ่านเลขทะเบียนไม่ออก' }); forget(); redraw(); }
});
