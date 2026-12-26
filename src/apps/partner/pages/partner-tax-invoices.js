/* ใบกำกับภาษี (/partner/#/tax-invoices, 0082): the full tax invoices customers ask for. The shop issues each one itself: on
   our form with its own number, or by attaching the PDF from its own accounting. One request opens in a panel over the page,
   here and on the booking's page. The owner and managers only (server/routes/tax-invoices.js). Mockup: mockups/payment-method/shop.js */
import * as C from '@gecko-ui-kit/components';
import { confirm, drawer, toast } from '@gecko-ui-kit/overlays';
import { ADDRESS_KEYS, BANGKOK, addressLine } from '../../../data/address.js';
import { FIX_REASONS, MAX_DOC_NO, MAX_TAX_PDF, taxIdText } from '../../../data/tax-invoice.js';
import { errorText } from '../../../error-words.js';
import { T } from '../../../i18n.js';
import { api, quiet } from '../../../remote.js';
import { store } from '../../../store.js';
import { openTaxDoc } from '../../../tax-doc.js';
import { LOCALE, bahtSatang, esc, icon } from '../../../ui.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const isOwner = () => store.me()?.shops?.[0]?.role === 'owner';
const call = (path = '', opts = {}) => api(`/partner/tax-invoices${path}`, { ...opts, shop: shopId() });
const amount = (satang) => bahtSatang(satang / 100);
const date = (at) => new Date(at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' });

/* todo: can be issued now · later: not paid yet · fix: back with the customer · done · credit: cancelled after it was issued · gone ·
   unable: paid on a day the shop was not registered for VAT, so it never can */
const STATE = { todo: [T('รอออก'), 'warn'], later: [T('ออกได้เมื่อรับเงิน'), 'plain'], fix: [T('รอลูกค้าแก้ข้อมูล'), 'plain'], done: [T('ออกแล้ว'), 'good'],
  credit: [T('ลูกค้ายกเลิกหลังออก'), 'bad'], gone: [T('ลูกค้ายกเลิก'), 'plain'], unable: [T('ออกให้ไม่ได้'), 'plain'] };
/* unused: added days whose bikes came back before they began (0110) */
const stateOf = (t) => (t.unused && t.state === 'gone' ? [T('ไม่ต้องออก'), 'plain'] : STATE[t.state]);
const TABS = [['todo', T('รอออก'), ['todo']], ['wait', T('ยังออกไม่ได้'), ['later', 'fix']], ['past', T('ประวัติ·tax'), ['done', 'credit', 'gone', 'unable']]];
const WHY = { tax_id: T('เลขผู้เสียภาษีไม่ถูกต้อง'), name: T('ชื่อไม่ตรงกับทะเบียน'), address: T('ที่อยู่ไม่ครบ') };
const SAY = { doc_no_missing: T('กรอกเลขที่เอกสาร'), doc_no_taken: T('เลขที่นี้ใช้ไปแล้ว'), before_payment: T('วันที่ออกต้องไม่ก่อนวันที่ลูกค้าจ่าย'), after_today: T('วันที่ออกต้องไม่เกินวันนี้'),
  pdf_only: T('ใช้ได้เฉพาะไฟล์ PDF'), file_too_large: T('ไฟล์ใหญ่เกิน 5 MB'), not_vat_registered: T('ออกให้ยอดนี้ไม่ได้ เพราะวันที่รับเงินไม่อยู่ในช่วงที่ร้านจด VAT หรือยังตรวจ ภ.พ.20 ไม่เสร็จ'),
  seller_incomplete: T('กรอกข้อมูลผู้ประกอบการในหน้า "ธุรกิจและภาษี" ให้ครบก่อน'), manager_only: T('เฉพาะเจ้าของร้านและผู้จัดการ'),
  tax_invoice_not_open: T('คำขอนี้เปลี่ยนไปแล้ว โหลดข้อมูลล่าสุดให้แล้ว'), changed: T('ลูกค้าเพิ่งแก้ข้อมูล โหลดข้อมูลล่าสุดให้แล้ว ตรวจอีกครั้ง'), no_storage: T('ตอนนี้แนบไฟล์ไม่ได้ ใช้แบบฟอร์มของเราแทน') };
const sayOf = (err) => SAY[err.code] || SAY[err.body?.issues?.[0]?.message] || errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง');
/** the shop's tax invoice of a booking, for its page: null for staff and for a booking nobody asked one for */
export const taxTag = (t) => C.tag(...stateOf(t));

/* ---------- one request, in a panel over the page ---------- */
const line = (label, shown, copy = shown) => `<div><dt>${label}</dt><dd>${esc(shown) || '–'}</dd>${copy ? C.copyBtn(copy, { iconOnly: true, variant: 'ghost', label: T('คัดลอก{what}', { what: label }) }) : ''}</div>`;
const partName = (k, a) => { const bkk = a.province === BANGKOK; return { houseNo: T('บ้านเลขที่'), moo: T('หมู่ที่'), building: T('อาคาร / หมู่บ้าน'), soi: T('ซอย'), road: T('ถนน'), province: T('จังหวัด'),
  district: bkk ? T('เขต') : T('อำเภอ'), subdistrict: bkk ? T('แขวง') : T('ตำบล'), postcode: T('รหัสไปรษณีย์') }[k]; };
const buyerHTML = (b) => `<section><h3>${T('ผู้ซื้อ')}</h3>
  <dl class="cn-txr__kv">${line(b.type === 'company' ? T('ชื่อบริษัท') : T('ชื่อ-นามสกุล'), b.name)}${b.taxId ? line(T('เลขผู้เสียภาษี'), taxIdText(b.taxId), b.taxId) : ''}
    ${b.type === 'company' ? line(T('สาขา'), b.branchCode === '00000' ? T('สำนักงานใหญ่ (00000)') : b.branchCode, b.branchCode) : ''}${line(T('ที่อยู่'), addressLine(b.address))}${line(T('อีเมล'), b.email)}</dl>
  <details class="cn-txr__more"><summary>${T('ที่อยู่แยกช่อง')}</summary><dl class="cn-txr__kv">${ADDRESS_KEYS.filter((k) => b.address[k]).map((k) => line(partName(k, b.address), b.address[k])).join('')}</dl></details></section>`;
const sumHTML = (d) => `<section><h3>${T('ยอดในเอกสาร')}</h3><dl class="cn-sums cn-txr__sum">
  ${d.items.map((i) => `<div><dt>${i.kind === 'bike' ? `${T('ค่าเช่ารถ')} ${esc(i.name)}<small>${date((d.booked ?? d.period).from)} – ${date((d.booked ?? d.period).to)} · ${T('{n} คัน', { n: Number(i.qty) })}</small>` : i.kind.endsWith('_more') ? `${i.kind === 'bike_more' ? T('ค่าเช่าส่วนต่อ') : T('บริการเสริมส่วนต่อ')} ${esc(i.name)}<small>${date(i.period.from)} – ${date(i.period.to)}</small>` : i.kind === 'rent' ? T('ค่าเช่ารถและบริการเสริม') : esc(i.name)}</dt><dd>${amount(i.amount)}</dd></div>`).join('')}
  ${d.discount ? `<div><dt>${T('ส่วนลดแพ็กเกจ')}</dt><dd>−${amount(d.discount)}</dd></div>` : ''}
  <div class="is-sub"><dt>${T('ราคาก่อน VAT')}</dt><dd>${amount(d.base)}</dd></div><div class="is-sub"><dt>VAT 7%</dt><dd>${amount(d.vat)}</dd></div><div class="is-total"><dt>${T('รวม')}</dt><dd>${amount(d.total)}</dd></div></dl></section>`;
const noteOf = (r) => {
  const t = r.doc;
  return { later: { tone: 'info', title: T('ออกได้หลังรับเงินจากลูกค้า'), body: r.booking.starts ? T('วันที่ลูกค้าจองต่อเริ่ม {date} แล้วคำขอนี้จะย้ายไปที่ "รอออก"', { date: date(r.booking.starts) }) : T('เมื่อกดส่งมอบรถแล้ว คำขอนี้จะย้ายไปที่ "รอออก"') },
    fix: { tone: 'warn', title: T('รอลูกค้าแก้ข้อมูล'), body: WHY[r.fixReason] || '' },
    done: { tone: 'good', title: T('ออกแล้ว {no}', { no: t.docNo }), body: t.issuedOn ? T('วันที่ {date} · ส่งไปที่ {email}', { date: date(t.issuedOn), email: r.buyer.email }) : '' },
    credit: { tone: 'warn', title: T('ลูกค้ายกเลิกหลังออกเอกสาร'), body: T('ตรวจกับนักบัญชีว่าต้องออกใบลดหนี้หรือไม่') },
    gone: { tone: 'info', title: r.unused ? T('คืนรถก่อนวันที่ต่อเริ่ม') : T('ลูกค้ายกเลิกการจอง'), body: T('ไม่ต้องออกเอกสาร') },
    unable: { tone: 'info', title: T('ออกให้ยอดนี้ไม่ได้'), body: T('ยอดนี้ไม่ได้อยู่ในช่วงที่ร้านจด VAT · ลูกค้าเห็นข้อความนี้ในหน้าการจองแล้ว') },
    todo: r.mayIssue === false ? { tone: 'warn', title: T('ยังออกไม่ได้'), body: T('ออกได้เมื่อทีมงานตรวจ ภ.พ.20 ของร้านผ่านแล้ว') } : null }[r.state];
};

/** id: the request · onChange: it was issued or sent back (the page under the panel redraws) */
export async function openTaxRequest(id, { anchor, onChange = () => {} } = {}) {
  let r;
  if (anchor) anchor.disabled = true;
  try { r = await call(`/${id}`); } catch (err) { toast(err.code === 'unknown_tax_invoice' ? T('ไม่พบคำขอนี้ ลูกค้าอาจยกเลิกคำขอแล้ว') : sayOf(err), { warn: true }); onChange(); return; } finally { if (anchor) anchor.disabled = false; }
  let wired = null, drop = null, alert = null;
  const paid = r.booking.paidOn ? (r.booking.paymentMode === 'pay_now' ? T('จ่ายออนไลน์ {date}', { date: date(r.booking.paidOn) }) : T('จ่ายที่ร้าน {date}', { date: date(r.booking.paidOn) })) : T('จ่ายที่ร้าน');
  drawer({ title: T('คำขอใบกำกับภาษี'), sub: `${T('การจอง {id}', { id: r.booking.ref })} · ${paid}`, anchor, body: C.raw('<div class="cn-txr" data-txr></div>'),
    onMount: (el, close) => {
      const root = el.querySelector('[data-txr]'), $ = (s) => root.querySelector(s);
      /* what is typed stays when the way of issuing changes */
      const form = { how: 'form', docNo: '', issuedOn: '', file: null };
      const file = async () => {
        const res = await fetch(`/api/partner/tax-invoices/${id}/file`, { credentials: 'same-origin', headers: { 'x-shop-id': shopId() } });
        if (!res.ok) throw new Error('file');
        return res.blob();
      };
      const reload = async () => { try { r = await call(`/${id}`); draw(); } catch { close(); } onChange(); };
      const after = (err) => { toast(sayOf(err), { warn: true }); if (['changed', 'tax_invoice_not_open', 'not_vat_registered', 'unknown_tax_invoice'].includes(err.code)) reload(); };

      const issueHTML = () => `<form class="cn-txr__issue" novalidate><h3>${T('ออกเอกสาร')}</h3>
        ${C.seg('how', [['form', T('ใช้แบบฟอร์มนี้')], ['file', T('แนบไฟล์ของร้าน')]], form.how, { size: 'sm' })}
        ${form.how === 'form' && !r.sellerReady ? `<p class="cn-biz__old">${icon('info')}<span>${T('แบบฟอร์มนี้ใช้ชื่อ เลขผู้เสียภาษี และที่อยู่ของร้าน')} ${isOwner() ? `<a href="#/business">${T('กรอกให้ครบก่อน')}</a>` : T('ให้เจ้าของร้านกรอกในหน้า "ธุรกิจและภาษี" ก่อน')}</span></p>` : `
        <div class="cn-txr__two">${C.field(T('เลขที่เอกสาร'), C.input({ value: form.docNo, a: `name="docNo" aria-required="true" maxlength="${MAX_DOC_NO}" autocomplete="off"` }))}
          ${C.field(T('วันที่ออก'), C.input({ type: 'date', value: form.issuedOn, a: `name="issuedOn" aria-required="true" min="${r.minOn}" max="${r.maxOn}"` }))}</div>
        ${form.how === 'file' ? `<div class="gk-field" data-filebox><span>${T('ไฟล์ใบกำกับภาษี')}</span><div data-drop></div></div>` : ''}
        <div class="cn-txr__acts">${C.btn(T('ออกและส่งให้ลูกค้า'), { variant: 'primary', icon: 'check', type: 'submit' })}${form.how === 'form' ? C.btn(T('ดูตัวอย่าง'), { icon: 'eye', attrs: 'data-see' }) : ''}</div>`}</form>`;
      const drawIssue = (focus) => {
        const host = $('[data-issue]'); if (!host) return;
        wired?.destroy(); drop?.destroy(); wired = drop = null;
        host.innerHTML = issueHTML();
        C.bindSeg(host, (_, how) => { if (form.how !== how) { form.how = how; drawIssue('[data-seg="how"] [aria-pressed="true"]'); } });
        if (focus) $(focus)?.focus({ preventScroll: true });
        const f = $('.cn-txr__issue'); if (!f.elements.docNo) return;
        const fileSays = (say) => { const at = $('[data-filebox]'); if (!at) return; at.querySelector('.gk-field__err')?.remove(); at.classList.toggle('gk-is-bad', !!say); if (say) at.insertAdjacentHTML('beforeend', `<small class="gk-field__hint gk-field__err" role="alert">${esc(say)}</small>`); };
        if ($('[data-drop]')) {
          drop = C.fileDrop($('[data-drop]'), { accept: 'application/pdf', multiple: false, maxSize: MAX_TAX_PDF, compact: true, words: { hint: T('PDF ไม่เกิน 5 MB') },
            onChange: (files) => { form.file = files.find((x) => x.status === 'done')?.file || null; if (form.file) fileSays(''); } });
          if (form.file) drop.add([form.file]);
        }
        const noFile = () => form.how === 'file' && !form.file;
        f.addEventListener('input', (e) => { if (e.target.name in form) form[e.target.name] = e.target.value; });
        wired = C.form(f, { words: { min: () => SAY.before_payment, max: () => SAY.after_today },
          checks: { docNo: (v) => !String(v || '').trim() && SAY.doc_no_missing, issuedOn: (v) => (!v ? T('เลือกวันที่ออก') : v < r.minOn ? SAY.before_payment : v > r.maxOn ? SAY.after_today : '') },
          onInvalid: () => { if (noFile()) fileSays(T('แนบไฟล์ PDF ก่อน')); },
          submit: async (_, { submitter }) => {
            if (noFile()) { fileSays(T('แนบไฟล์ PDF ก่อน')); return false; }
            const docNo = form.docNo.trim();
            if (!(await confirm({ title: T('ออกเอกสาร {no}?', { no: docNo }), body: T('ส่งให้ {name} ยอด {amount} ออกแล้วแก้ไม่ได้', { name: r.buyer.name, amount: amount(r.doc.total) }), ok: T('ออกและส่ง'), cancel: T('กลับไปตรวจ'), anchor: submitter }))) return { stopped: true };
            const fd = new FormData();
            fd.append('data', JSON.stringify({ docNo, issuedOn: form.issuedOn, rowVersion: r.rowVersion, total: r.doc.total }));
            if (form.how === 'file') fd.append('file', form.file);
            try { return await call(`/${id}/issue`, { method: 'POST', body: fd }); } catch (err) {
              if (quiet(err)) return { stopped: true };
              if (err.code === 'doc_no_taken') return { errors: { docNo: SAY.doc_no_taken } };
              if (err.code === 'before_payment' || err.code === 'after_today') return { errors: { issuedOn: SAY[err.code] } };
              if (err.code === 'pdf_only' || err.code === 'file_too_large') { fileSays(SAY[err.code]); return false; }
              after(err); return { stopped: true };
            }
          },
          onSuccess: (done) => { if (!done || done.stopped) return; close(); toast(T('ออก {no} และส่งให้ลูกค้าแล้ว', { no: done.doc.docNo }), { icon: 'check' }); onChange(); } });
      };
      const draw = () => {
        const s = r.state, note = noteOf(r), issued = s === 'done' || s === 'credit';
        wired?.destroy(); drop?.destroy(); alert?.destroy?.(); wired = drop = alert = null;
        Object.assign(form, { docNo: form.docNo || r.suggestedNo || '', issuedOn: form.issuedOn || r.maxOn || '' });
        root.innerHTML = `${note ? '<div data-note></div>' : ''}${issued ? `<div class="cn-txr__acts">${C.btn(T('เปิดเอกสาร'), { variant: 'primary', icon: 'file', attrs: 'data-open' })}</div>` : ''}
          ${buyerHTML(r.buyer)}${sumHTML(r.doc)}${s === 'todo' && r.mayIssue ? '<div data-issue></div>' : ''}
          ${s === 'todo' || s === 'later' ? `<details class="cn-txr__more"><summary>${T('ข้อมูลผู้ซื้อไม่ถูกต้อง')}</summary>
            <div class="cn-txr__whys">${FIX_REASONS.map((w, i) => `<label><input type="radio" name="why" value="${w}"${i ? '' : ' checked'}><span>${WHY[w]}</span></label>`).join('')}</div>
            ${C.btn(T('ส่งให้ลูกค้าแก้'), { size: 'sm', icon: 'send', attrs: 'data-fix' })}</details>` : ''}`;
        if (note) alert = C.alert($('[data-note]'), note);
        C.bindCopies(root);
        drawIssue();
      };
      root.addEventListener('click', async (e) => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.matches('[data-see]')) openTaxDoc({ ...r.doc, docNo: form.docNo.trim(), issuedOn: form.issuedOn || null }, { anchor: t });
        else if (t.matches('[data-open]')) openTaxDoc(r.doc, { anchor: t, file, copy: true }).catch(() => toast(T('เปิดไฟล์ไม่ได้ ลองอีกครั้ง'), { warn: true }));
        else if (t.matches('[data-fix]')) {
          t.disabled = true;
          try { await call(`/${id}/fix`, { method: 'POST', body: { reason: root.querySelector('[name="why"]:checked').value, rowVersion: r.rowVersion } }); close(); toast(T('ส่งให้ลูกค้าแก้ข้อมูลแล้ว'), { icon: 'check' }); onChange(); }
          catch (err) { t.disabled = false; if (!quiet(err)) after(err); }
        }
      });
      draw();
    },
    onClose: () => { wired?.destroy(); drop?.destroy(); alert?.destroy?.(); } });
}

/* ---------- the page ---------- */
let tab = 'todo';
const rowHTML = (r) => {
  const [say, tone] = stateOf(r), todo = r.state === 'todo';
  return `<li class="cn-txs__row"><div class="cn-txs__who"><b>${esc(r.buyerName)}</b><small>${esc(r.refNo)} · ${esc(r.bikes)} · ${r.paymentMode === 'pay_now' ? T('จ่ายออนไลน์') : T('จ่ายที่ร้าน')}</small>
      <small>${r.docNo ? T('เลขที่ {no} · {date}', { no: esc(r.docNo), date: date(r.issuedOn) }) : r.state === 'fix' ? T('ขอให้แก้: {why}', { why: `${WHY[r.fixReason]}` }) : T('ขอเมื่อ {date}', { date: date(r.requestedAt) })}</small></div>
    <div class="cn-txs__sum"><b>${amount(r.total)}</b>${C.tag(say, tone)}</div>
    ${C.btn(todo ? T('ออกเอกสาร') : T('ดู'), { size: 'sm', variant: todo ? 'primary' : '', attrs: `data-request="${esc(r.id)}" aria-haspopup="dialog" aria-label="${todo ? T('ออกเอกสาร') : T('ดู')} ${esc(r.buyerName)}"` })}</li>`;
};
const toBusiness = () => (isOwner() ? `<a class="gk-btn" href="#/business">${T('ไปที่ข้อมูลธุรกิจ')}</a>` : '');

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('ใบกำกับภาษี'), sub: T('คำขอจากลูกค้า ร้านเป็นผู้ออกเอกสารค่าเช่า') }),
  body: () => (store.remote ? `<div class="cn-txs" data-txs><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`
    : C.empty('file', T('ใช้ได้เมื่อต่อกับเซิร์ฟเวอร์'), T('หน้านี้แสดงคำขอใบกำกับภาษีจริงของร้าน'))),
  mount(el, sub, app, route) {
    const box = el.querySelector('[data-txs]'); if (!box) return;
    let d = null, gone = false;
    const of = ([, , states]) => d.items.filter((r) => states.includes(r.state));
    const list = () => {
      const now = TABS.find(([id]) => id === tab), rows = of(now);
      box.querySelector('[data-list]').innerHTML = rows.length ? `<ul class="gk-card cn-txs__list">${rows.map(rowHTML).join('')}</ul>`
        : `<div class="gk-card">${C.empty('check', tab === 'todo' ? T('ไม่มีเอกสารที่ต้องออก') : T('ยังไม่มีรายการ'), tab === 'todo' ? T('คำขอใหม่จากลูกค้าจะขึ้นที่นี่') : '')}</div>`;
    };
    const paint = () => {
      /* a shop that was registered keeps its list: what it sold then still needs its papers */
      if (!d.items.length && !d.vat.registered) {
        box.innerHTML = `<div class="gk-card">${d.vat.declared ? C.empty('clock', T('ภ.พ.20 ยังไม่ผ่านการตรวจ'), T('ออกใบกำกับภาษีได้เมื่อทีมงานตรวจผ่านแล้ว ระหว่างนี้ลูกค้ายังขอไม่ได้'), toBusiness())
          : C.empty('file', T('ร้านยังไม่ได้แจ้งว่าจด VAT'), T('ร้านที่จด VAT ออกใบกำกับภาษีให้ลูกค้าได้ที่นี่ ร้านที่ไม่ได้จดออกไม่ได้'), toBusiness())}</div>`;
        return;
      }
      box.innerHTML = `${C.tabs(TABS.map((t) => [t[0], t[1], of(t).length]), tab, { name: 'tax' })}<div data-list></div>`;
      C.bindTabs(box, (_, v) => { if (v !== tab) { tab = v; list(); } });
      list();
    };
    const load = async () => {
      const x = await call();
      if (gone) return;
      d = x; store.setTaxTodo(d.items.filter((r) => r.state === 'todo').length); paint();
    };
    const open = (id, anchor) => openTaxRequest(id, { anchor, onChange: () => load().catch(() => {}) });
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-request]'); if (b) open(b.dataset.request, b); });
    load().then(() => {
      /* from an email or the bell: ?ref=<booking> opens that request over the list, once */
      const ref = !gone && route.query.get('ref'), r = ref && /[?&]ref=/.test(location.hash) && d.items.find((x) => x.refNo === ref);
      if (ref) history.replaceState(null, '', '#/tax-invoices');
      if (r) { tab = TABS.find(([, , s]) => s.includes(r.state))[0]; paint(); open(r.id, box.querySelector(`[data-request="${CSS.escape(r.id)}"]`)); }
    }).catch((err) => { if (!gone) box.innerHTML = err.code === 'manager_only' ? C.empty('lock', T('เฉพาะเจ้าของร้านและผู้จัดการ'), '') : `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { gone = true; };
  },
};
