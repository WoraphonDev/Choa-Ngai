/* MOCKUP, not part of the product: the shop's side of the tax invoice. The real partner app (sample data) with one page
   added, "ใบกำกับภาษี", and a card on the booking. The requests are the ones made in flow.html in this browser, plus four
   made-up ones so the list has every case. The shop issues the document itself (decided 23 Dec 2026): on our form with its
   own number, or by attaching the file from its own accounting. Nothing is sent. */
import * as C from '@gecko-ui-kit/components';
import { drawer, confirm, toast } from '@gecko-ui-kit/overlays';
import { store } from '/src/store.js';
import { baht, icon, esc } from '/src/ui.js';
import { splitVat } from './tax-doc.js';
import { showTaxDoc } from './extras.js';
import { addressLine } from './address.js';
import { vatState, hasVat, onVat } from './vat.js';

const PAGE = '#/tax-invoices', FLOW = 'mk-flow-paid', SAMPLES = 'mk-shop-samples', DAY = 864e5;
const ever = () => hasVat() || !!vatState().was;   // a shop that was registered keeps its list: what it sold then still needs its papers
const $ = (s, r = document) => r.querySelector(s);
const amt = (n) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dm = (at) => new Date(at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const iso = (at) => { const d = new Date(at); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

/* ---------- the requests ---------- */
const place = (house_no, road, subdistrict, district, province, postcode, more = {}) => ({ house_no, building: '', moo: '', soi: '', road, subdistrict, district, province, postcode, ...more });
const sample = (ref, ago, now, tax, model, days, per, more = {}) => {
  const at = Date.now() - ago * DAY, total = days * per;
  return { k: now ? 'qr' : 'shop', now, at, rent: total, full: total, off: 0, tax, ...more,
    docs: [{ by: 'shop', ref, no: '', at: 0, way: now ? 'QR พร้อมเพย์' : 'จ่ายที่ร้าน', tax, off: 0, code: '', total, deposit: 2000,
      items: [{ name: `ค่าเช่ารถจักรยานยนต์ ${model}`, sub: `${dm(at + 2 * DAY)} – ${dm(at + (2 + days) * DAY)}`, qty: days, unit: 'วัน', price: per, total }], ...more.doc }] };
};
const samples = () => {
  const kept = read(SAMPLES); if (kept) return kept;
  const made = {
    '5120.448.301': sample('5120.448.301', 1, true, { kind: 'company', name: 'บริษัท ทดสอบทราเวล จำกัด', id: '0-0000-00000-04-3', branch: '00001', email: 'account@example.com', address: place('88', 'ตัวอย่าง', 'คลองเตย', 'คลองเตย', 'กรุงเทพมหานคร', '10110', { building: 'อาคารทดสอบ ชั้น 9', soi: 'ตัวอย่าง 21' }) }, 'Honda ADV 160', 4, 480),
    '7702.913.655': sample('7702.913.655', 0, false, { kind: 'person', name: 'ทดสอบ ใจเย็น', id: '', branch: '00000', email: 'person@example.com', address: place('12/3', 'ตัวอย่าง', 'ช้างคลาน', 'เมืองเชียงใหม่', 'เชียงใหม่', '50100', { moo: '2' }) }, 'Honda Click 125', 2, 250),
    '3018.227.940': sample('3018.227.940', 6, true, { kind: 'company', name: 'หจก. ตัวอย่างการช่าง', id: '0-0000-00000-05-1', branch: '00000', email: 'office@example.com', address: place('45', 'ตัวอย่าง', 'หายยา', 'เมืองเชียงใหม่', 'เชียงใหม่', '50100') }, 'Honda PCX 160', 5, 420, { doc: { no: `NW-${new Date().getFullYear() + 543}-0041`, at: Date.now() - 5 * DAY } }),
    '9945.106.772': sample('9945.106.772', 3, true, { kind: 'company', name: 'บริษัท ลองดู จำกัด', id: '0-0000-00000-06-0', branch: '00000', email: 'hello@example.com', address: place('7', '', 'สุเทพ', 'เมืองเชียงใหม่', 'เชียงใหม่', '50200') }, 'Honda Scoopy i', 3, 220, { fix: { why: 'ที่อยู่ไม่ครบ', at: Date.now() - 2 * DAY } }),
  };
  localStorage.setItem(SAMPLES, JSON.stringify(made)); return made;
};
const all = () => [...Object.entries(read(FLOW) || {}).filter(([ref, p]) => p.docs && store.booking(ref)).map(([ref, p]) => ({ ref, p, from: FLOW })), ...Object.entries(samples()).map(([ref, p]) => ({ ref, p, from: SAMPLES }))]
  .sort((a, b) => b.p.at - a.p.at);
const save = (r, change) => { const box = read(r.from), p = box[r.ref]; change(p); localStorage.setItem(r.from, JSON.stringify(box)); draw(); };

/* todo: can be issued now · later: paid at the shop, not collected yet · fix: back with the customer · done · credit: cancelled after it was issued · gone */
const stateOf = ({ ref, p }) => {
  const b = store.booking(ref);
  if (b?.status === 'cancelled') return p.docs[0].no ? 'credit' : 'gone';
  if (p.docs[0].no) return 'done';
  if (p.fix) return 'fix';
  return p.now || ['riding', 'done'].includes(b?.status) ? 'todo' : 'later';
};
const SAY = { todo: ['รอออก', 'warn'], later: ['ออกได้เมื่อรับเงิน', 'plain'], fix: ['รอลูกค้าแก้ข้อมูล', 'plain'], done: ['ออกแล้ว', 'good'], credit: ['ลูกค้ายกเลิกหลังออก', 'bad'], gone: ['ลูกค้ายกเลิก', 'plain'] };
const TABS = [['todo', 'รอออก', ['todo']], ['wait', 'ยังออกไม่ได้', ['later', 'fix']], ['past', 'ประวัติ', ['done', 'credit', 'gone']]];
const tag = (r) => C.tag(...SAY[stateOf(r)]);
const nextNo = () => { const y = new Date().getFullYear() + 543, n = Math.max(0, ...all().map(({ p }) => +(p.docs[0].no.match(new RegExp(`^NW-${y}-(\\d+)$`))?.[1] || 0))); return `NW-${y}-${String(n + 1).padStart(4, '0')}`; };

/* ---------- the page ---------- */
let tab = 'todo';
const row = (r) => {
  const { ref, p } = r, d = p.docs[0], s = stateOf(r);
  return `<li class="sh-row"><div class="sh-row__who"><b>${esc(p.tax.name)}</b><small>${esc(ref)} · ${esc(d.items[0].name.replace('ค่าเช่ารถจักรยานยนต์ ', ''))} · ${p.now ? 'จ่ายออนไลน์' : 'จ่ายที่ร้าน'}</small>
      <small>${d.no ? `เลขที่ ${esc(d.no)} · ${dm(d.at)}` : s === 'fix' ? `ขอให้แก้: ${esc(p.fix.why)}` : `ขอเมื่อ ${dm(p.at)}`}</small></div>
    <div class="sh-row__sum"><b>${amt(d.total)}</b>${tag(r)}</div>
    ${C.btn(s === 'todo' ? 'ออกเอกสาร' : 'ดู', { size: 'sm', variant: s === 'todo' ? 'primary' : '', attrs: `data-sh-open="${esc(ref)}" aria-label="${s === 'todo' ? 'ออกเอกสาร' : 'ดู'} ${esc(p.tax.name)}"` })}</li>`;
};
const pageHTML = () => {
  if (!ever()) { const s = vatState().s; return `<div class="gk-card">${C.empty('file', s === 'no' ? 'ร้านยังไม่ได้จด VAT' : s === 'wait' ? 'ทีมงานกำลังตรวจ ภ.พ.20' : 'ทีมงานขอให้แก้ ภ.พ.20', `ออกใบกำกับภาษีได้เมื่อ${s === 'no' ? 'ร้านจด VAT' : 'ตรวจผ่าน'}แล้ว ระหว่างนี้ลูกค้ายังขอไม่ได้`, '<a class="gk-btn" href="#/business">ไปที่ข้อมูลธุรกิจ</a>')}</div>`; }
  const list = all(), of = (t) => list.filter((r) => t[2].includes(stateOf(r))), now = TABS.find((t) => t[0] === tab), rows = of(now);
  return `<div class="sh-page">${C.tabs(TABS.map((t) => [t[0], t[1], of(t).length]), tab, { name: 'sh' })}
    ${rows.length ? `<ul class="gk-card sh-list">${rows.map(row).join('')}</ul>` : `<div class="gk-card">${C.empty('check', tab === 'todo' ? 'ไม่มีเอกสารที่ต้องออก' : 'ยังไม่มีรายการ', tab === 'todo' ? 'คำขอใหม่จากลูกค้าจะขึ้นที่นี่' : '')}</div>`}</div>`;
};
const HEAD = `<header class="gk-phead"><div class="gk-phead__text"><p class="gk-phead__eyebrow">พาร์ตเนอร์ร้านเช่า</p><h1>ใบกำกับภาษี</h1><p class="gk-phead__sub">คำขอจากลูกค้า ร้านเป็นผู้ออกเอกสารค่าเช่า</p></div></header>`;
const drawPage = (again) => {
  if (location.hash !== PAGE) return;
  const page = $('main .page'); if (!page || (page.dataset.sh && !again)) return;
  page.dataset.sh = '1'; page.classList.remove('page--404');
  page.innerHTML = `${HEAD}<div class="page__body">${pageHTML()}</div>`;
  C.bindTabs(page, (name, value) => { if (name === 'sh' && value !== tab) { tab = value; drawPage(true); $(`[data-tabs="sh"] [aria-selected="true"], .sh-page [aria-selected="true"]`)?.focus({ preventScroll: true }); } });
  document.title = 'ใบกำกับภาษี · เช่าง่าย';
};
/* the menu: a copy of a neighbour, with its own words, icon and count */
const drawNav = () => {
  const near = $('.gk-side a[href="#/policy"]'); if (!near) return;
  let link = $(`.gk-side a[href="${PAGE}"]`);
  const n = ever() ? all().filter((r) => stateOf(r) === 'todo').length : 0, here = location.hash === PAGE;
  if (!link) {   // its own class: the shell counts, highlights and animates every .gk-snav__item, and knows only its own pages
    link = document.createElement('a'); link.href = PAGE; link.className = 'sh-link'; link.setAttribute('aria-label', 'ใบกำกับภาษี');
    link.innerHTML = `${icon('file')}<span>ใบกำกับภาษี</span>`;
    (near.closest('.gk-snav__wrap') || near).after(link);
  }
  let badge = $('.sh-count', link);
  if (!badge) { badge = document.createElement('span'); badge.className = 'sh-count'; link.append(badge); }
  if (badge.textContent !== String(n || '')) badge.textContent = n || '';
  if (badge.hidden !== !n) badge.hidden = !n;
  document.documentElement.classList.toggle('sh-here', here);
  const crumb = $('.gk-crumbs b, .gk-crumbs > :last-child'); if (here && crumb && crumb.textContent !== 'ใบกำกับภาษี') crumb.textContent = 'ใบกำกับภาษี';
  if (here !== (link.getAttribute('aria-current') === 'page')) { if (here) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); }
};
/* the booking's own page: the request beside the customer's details */
const drawBooking = () => {
  const ref = location.hash.match(/^#\/bookings\/([\d.]+)/)?.[1], r = ref && ever() && all().find((x) => x.ref === ref), main = $('.cn-book__main'); if (!r || !main) return;
  const key = `${stateOf(r)}|${r.p.docs[0].no}`, had = $('.sh-booking', main); if (had?.dataset.key === key) return;
  had?.remove(); const s = document.createElement('section'); s.className = 'gk-card sh-booking'; s.dataset.key = key;
  s.innerHTML = `<div class="sh-booking__head"><h2 class="cn-h3">ใบกำกับภาษี</h2>${tag(r)}</div><p class="cn-muted">${esc(r.p.tax.name)}${r.p.docs[0].no ? ` · ${esc(r.p.docs[0].no)}` : ''}</p>${C.btn(stateOf(r) === 'todo' ? 'ออกเอกสาร' : 'ดูคำขอ', { variant: stateOf(r) === 'todo' ? 'primary' : '', icon: 'file', attrs: `data-sh-open="${esc(ref)}"` })}`;
  main.append(s);
};
const draw = () => { drawPage(true); drawNav(); drawBooking(); };

/* ---------- one request, in a panel over the page ---------- */
const line = (label, value, copy = value) => `<div><dt>${label}</dt><dd>${esc(value) || '–'}</dd>${copy ? C.copyBtn(copy, { iconOnly: true, variant: 'ghost', label: `คัดลอก${label}` }) : '<span></span>'}</div>`;
const PARTS = { house_no: 'บ้านเลขที่', building: 'อาคาร / หมู่บ้าน', moo: 'หมู่ที่', soi: 'ซอย', road: 'ถนน', subdistrict: 'ตำบล / แขวง', district: 'อำเภอ / เขต', province: 'จังหวัด', postcode: 'รหัสไปรษณีย์' };
const buyerHTML = (t) => `<section><h3>ผู้ซื้อ</h3><dl class="sh-kv">${line(t.kind === 'company' ? 'ชื่อบริษัท' : 'ชื่อ-นามสกุล', t.name)}${t.id ? line('เลขผู้เสียภาษี', t.id, t.id.replace(/\D/g, '')) : ''}
    ${t.kind === 'company' ? line('สาขา', t.branch === '00000' ? 'สำนักงานใหญ่ (00000)' : t.branch, t.branch) : ''}${line('ที่อยู่', addressLine(t.address))}${line('อีเมล', t.email)}</dl>
  <details class="sh-parts"><summary>ที่อยู่แยกช่อง</summary><dl class="sh-kv">${Object.entries(PARTS).filter(([k]) => t.address[k]).map(([k, l]) => line(l, t.address[k])).join('')}</dl></details></section>`;
const sumHTML = (d) => { const { base, vat } = splitVat(d.total); return `<section><h3>ยอดในเอกสาร</h3><dl class="sh-sum">${d.items.map((i) => `<div><dt>${esc(i.name)}<small>${esc(i.sub)} · ${i.qty} ${i.unit}</small></dt><dd>${amt(i.total)}</dd></div>`).join('')}
  ${d.off ? `<div><dt>ส่วนลด<small>โค้ด ${esc(d.code)}</small></dt><dd>−${amt(d.off)}</dd></div>` : ''}<div class="is-sub"><dt>มูลค่าก่อนภาษี</dt><dd>${amt(base)}</dd></div><div class="is-sub"><dt>VAT 7%</dt><dd>${amt(vat)}</dd></div><div class="is-total"><dt>รวม</dt><dd>${amt(d.total)}</dd></div></dl></section>`; };
const WHYS = ['เลขผู้เสียภาษีไม่ถูกต้อง', 'ชื่อไม่ตรงกับทะเบียน', 'ที่อยู่ไม่ครบ'];

const openRequest = (ref) => {
  const r = all().find((x) => x.ref === ref); if (!r) return;
  const { p } = r, d = p.docs[0], s = stateOf(r), form = { how: 'form', no: nextNo(), date: iso(Date.now()), file: null };
  const NOTE = { later: ['info', 'ออกได้หลังรับเงินจากลูกค้า', 'เมื่อกดส่งมอบรถแล้ว คำขอนี้จะย้ายไปที่ "รอออก"'], fix: ['warn', 'รอลูกค้าแก้ข้อมูล', esc(p.fix?.why || '')], done: ['good', `ออกแล้ว ${esc(d.no)}`, `วันที่ ${dm(d.at)} · ส่งไปที่ ${esc(p.tax.email)}`],
    credit: ['warn', 'ลูกค้ายกเลิกหลังออกเอกสาร', 'ตรวจกับนักบัญชีว่าต้องออกใบลดหนี้หรือไม่'], gone: ['info', 'ลูกค้ายกเลิกการจอง', 'ไม่ต้องออกเอกสาร'] }[s];
  let layer = null; const close = () => layer?.close?.();
  const issueHTML = () => `<form class="sh-issue" data-sh-form novalidate><h3>ออกเอกสาร</h3>${C.seg('how', [['form', 'ใช้แบบฟอร์มนี้'], ['file', 'แนบไฟล์ของร้าน']], form.how)}
    <div class="sh-two">${C.field('เลขที่เอกสาร', C.input({ value: form.no, a: 'name="no" required maxlength="30" autocomplete="off"' }))}${C.field('วันที่ออก', C.input({ type: 'date', value: form.date, a: `name="date" required min="${iso(p.now ? p.at : Date.now())}" max="${iso(Date.now())}"` }))}</div>
    ${form.how === 'file' ? '<div data-sh-drop></div>' : ''}<p class="mk-err" data-sh-err role="alert"></p>
    <div class="sh-acts">${C.btn('ออกและส่งให้ลูกค้า', { variant: 'primary', icon: 'check', type: 'submit' })}${form.how === 'form' ? C.btn('ดูตัวอย่าง', { icon: 'eye', attrs: 'data-sh-see' }) : ''}</div></form>
    <details class="sh-fix"><summary>ข้อมูลผู้ซื้อไม่ถูกต้อง</summary><div class="sh-whys">${WHYS.map((w, i) => `<label><input type="radio" name="why" value="${w}"${i ? '' : ' checked'}><span>${w}</span></label>`).join('')}</div>${C.btn('ส่งให้ลูกค้าแก้', { size: 'sm', attrs: 'data-sh-fix' })}</details>`;
  const doc = () => ({ ...d, no: form.no.trim(), at: new Date(`${form.date}T12:00:00`).getTime() });
  layer = drawer({ title: 'คำขอใบกำกับภาษี', sub: `การจอง ${ref} · ${p.now ? `จ่ายแล้ว ${dm(p.at)}` : 'จ่ายที่ร้าน'}`, body: C.raw(`<div class="sh-panel">${NOTE ? '<div data-sh-note></div>' : ''}${buyerHTML(p.tax)}${sumHTML(d)}<div data-sh-issue></div></div>`),
    onMount: (el) => {
      const root = $('.sh-panel', el) || el, box = $('[data-sh-issue]', root);
      if (NOTE) C.alert($('[data-sh-note]', root), { tone: NOTE[0], title: NOTE[1], body: NOTE[2] });
      C.bindCopies(root);
      if (s === 'done' || s === 'credit') box.innerHTML = d.file ? `<p class="sh-file">${icon('file')}<span>${esc(d.file)}<small>ไฟล์ที่ร้านแนบ</small></span></p>` : C.btn('เปิดเอกสาร', { icon: 'file', attrs: 'data-sh-show' });
      const err = (t, name) => { $('[data-sh-err]', root).textContent = t; if (name) $(`[name=${name}]`, root).focus({ preventScroll: true }); };
      const paint = () => {
        box.innerHTML = issueHTML();
        C.bindSeg(box, (n, v) => { if (n === 'how') { form.how = v; form.file = null; paint(); } });
        const f = $('[data-sh-form]', box);
        f.addEventListener('input', (e) => { if (e.target.name in form) form[e.target.name] = e.target.value; });
        const drop = $('[data-sh-drop]', box);
        if (drop) C.fileDrop(drop, { accept: '.pdf,application/pdf', multiple: false, maxSize: 5 * 1024 * 1024, compact: true, words: { title: 'วางไฟล์ PDF หรือเลือกไฟล์', hint: 'PDF ไม่เกิน 5 MB' }, onChange: (files) => { const x = [...(files || [])].at(-1); form.file = x?.name || x?.file?.name || null; if (form.file) err(''); } });
        f.addEventListener('submit', async (e) => {
          e.preventDefault(); const no = form.no.trim();
          if (!no) return err('กรอกเลขที่เอกสาร', 'no');
          if (all().some((x) => x.ref !== ref && x.p.docs[0].no.toLowerCase() === no.toLowerCase())) return err('เลขที่นี้ใช้ไปแล้ว', 'no');
          if (!form.date || form.date > iso(Date.now())) return err('วันที่ออกต้องไม่เกินวันนี้', 'date');
          if (p.now && form.date < iso(p.at)) return err('วันที่ออกต้องไม่ก่อนวันที่ลูกค้าจ่าย', 'date');
          if (form.how === 'file' && !form.file) return err('แนบไฟล์ PDF ก่อน');
          err('');
          if (!(await confirm({ title: `ออกเอกสาร ${no}?`, body: `ส่งให้ ${p.tax.name} ยอด ${amt(d.total)} ออกแล้วแก้ไม่ได้`, ok: 'ออกและส่ง', cancel: 'กลับไปตรวจ', anchor: $('[type=submit]', f) }))) return;
          save(r, (x) => { Object.assign(x.docs[0], { no, at: doc().at, file: form.file || '' }); delete x.fix; });
          close(); toast(`ออก ${no} และส่งให้ลูกค้าแล้ว`, { icon: 'check' });
        });
      };
      if (s === 'todo') paint();
      root.addEventListener('click', (e) => {
        const t = e.target.closest('button'); if (!t) return;
        if ('shSee' in t.dataset) showTaxDoc([{ ...doc(), draft: true }], t);
        if ('shShow' in t.dataset) showTaxDoc([d], t);
        if ('shFix' in t.dataset) { const why = $('[name=why]:checked', root).value; save(r, (x) => { x.fix = { why, at: Date.now() }; }); close(); toast('ส่งให้ลูกค้าแก้ข้อมูลแล้ว', { icon: 'check' }); }
      });
    } });
};
document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-sh-open]'); if (b) openRequest(b.dataset.shOpen); });

let queued = false;
const tick = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; drawPage(); drawNav(); drawBooking(); }); };
new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
addEventListener('hashchange', tick); onVat(draw);
addEventListener('storage', (e) => { if ([FLOW, SAMPLES].includes(e.key)) draw(); });   // the customer's walk open in another tab
tick();
