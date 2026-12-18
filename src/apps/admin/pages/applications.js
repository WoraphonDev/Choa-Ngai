/* หลังบ้าน › ร้านที่สมัคร — shops that sent the "ลงทะเบียนร้านเช่า" form on the customer site. The team calls them, checks
   their papers and bikes, then approves or turns them down. Approving makes the shop (not open yet, 0014): the owner sets it up on the shop site, then the team checks and opens it in ร้านเช่า (shops.js).
   The papers the applicant sent on the join page (0021) open in place: a photo in the kit lightbox, a PDF in a dialog.
   The server logs every opening in the change history; approving without the required ones asks first.
   ผลการตรวจ (0058, mockup A7 C, server/admin/shop-page.js): send it back with what to fix (it stays open; the applicant
   fixes and sends it again from the join page within 14 or 30 days, then it closes by itself), or turn it down with
   reasons. Either way the applicant gets an email, shown beside the form as they will read it. */
import * as C from '@gecko-ui-kit/components';
import { toast, modal, lightbox, confirm } from '@gecko-ui-kit/overlays';
import { adm, day, when, tagOf, APPLICATION, pager, problem, note, askReason } from '../lib.js';
import { esc, icon } from '../../../ui.js';

let filter = 'open';

/* the papers: kind → [name, required] (lib/documents.js KINDS) */
const DOCS = { id: ['บัตรประชาชนเจ้าของร้าน', true], business: ['ทะเบียนพาณิชย์ หรือหนังสือรับรองบริษัท', true], insurance: ['ตัวอย่างประกันภัยรถ', false] };
const docsTag = (a) => (a.documentsComplete ? C.tag('เอกสารครบ', 'good') : C.tag('เอกสารยังไม่ครบ', 'warn'));
const docsHTML = (a) => `<p class="cn-adm__docshead">เอกสาร</p>
  <ul class="cn-adm__docs">${Object.entries(DOCS).map(([kind, [name, required]]) => {
    const d = (a.documents || []).find((x) => x.kind === kind);
    return d
      ? `<li><span><b>${name}</b><small>${d.mime === 'application/pdf' ? 'PDF' : d.mime === 'image/png' ? 'PNG' : 'JPG'} · ${C.formatBytes(d.byteSize)} · ส่งเมื่อ ${when(d.createdAt)}</small></span>
          ${C.btn('เปิดดู', { size: 'sm', icon: 'eye', attrs: `data-doc="${esc(d.id)}"` })}</li>`
      : `<li class="is-missing"><span><b>${name}</b><small>ยังไม่ได้ส่ง</small></span>${required ? C.tag('จำเป็น', 'warn') : C.tag('ถ้ามี')}</li>`;
  }).join('')}</ul>`;

/** open a paper in place: the bytes come once (each fetch is one logged view), shown from a blob: address */
async function openDoc(a, d, btn) {
  btn.disabled = true;
  let url;
  try {
    const r = await fetch(`/api/admin/applications/${a.id}/documents/${d.id}/file`, { credentials: 'same-origin' });
    if (!r.ok) throw Object.assign(new Error('fetch'), { code: (await r.json().catch(() => ({}))).error });
    url = URL.createObjectURL(await r.blob());
  } catch (err) {
    toast({ file_missing: 'ไฟล์นี้ถูกลบไปแล้ว (พ้นกำหนดเก็บหรือผู้สมัครเอาออก)', not_found: 'ไม่พบเอกสารนี้แล้ว โหลดรายการใหม่' }[err.code] || problem(err), { warn: true });
    return;
  } finally { btn.disabled = false; }
  const [name] = DOCS[d.kind];
  const free = () => setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (d.mime !== 'application/pdf') {
    lightbox([{ src: url, alt: `${name} ของ ${a.shopName}`, caption: `${name} · ${a.shopName}`, from: btn }], { onClose: free });
    return;
  }
  const file = `${d.kind}-${a.shopName}.pdf`.replace(/[\\/:*?"<>|]+/g, '-');
  modal({
    title: name, sub: `${a.shopName} · ${C.formatBytes(d.byteSize)}`, size: 'lg', anchor: btn,
    body: C.raw(`<object class="cn-pdfview" data="${url}" type="application/pdf" aria-label="${esc(name)}">
        <div class="cn-pdfview__alt"><p>เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้ ดาวน์โหลดไปเปิดแทน</p></div></object>`),
    foot: C.raw(`<a class="gk-btn" href="${url}" download="${esc(file)}">${C.icon('download')}<span>ดาวน์โหลด</span></a>${C.btn('ปิด', { variant: 'primary', attrs: 'data-close' })}`),
    onClose: free,
  });
}

/* what the team sent the applicant, and where it stands */
const reviewLine = (a) => {
  if (a.status === 'needs_fix') {
    const late = new Date(a.fixDueAt) < new Date();
    return `<div class="cn-adm__note ${late ? '' : 'is-wait'}">${icon(late ? 'clock' : 'send')}<span><b>${late ? 'เลยกำหนดแก้แล้ว ใบสมัครปิดเอง' : `ส่งกลับให้แก้ รอผู้สมัครถึง ${day(a.fixDueAt)}`}</b>
      <ul>${(a.fixItems || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${a.reviewMessage ? `<small>ข้อความ: ${esc(a.reviewMessage)}</small>` : ''}</span></div>`;
  }
  if (a.status === 'rejected' && a.rejectReasons?.length) {
    return `<div class="cn-adm__note">${icon('close')}<span><b>เหตุผลที่ส่งให้ผู้สมัคร</b><ul>${a.rejectReasonTexts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${a.reviewMessage ? `<small>ข้อความ: ${esc(a.reviewMessage)}</small>` : ''}</span></div>`;
  }
  if (a.resentAt && a.fixItems?.length) return `<div class="cn-adm__note is-wait">${icon('check')}<span><b>ผู้สมัครแก้แล้วส่งกลับมาเมื่อ ${when(a.resentAt)}</b><small>สิ่งที่ขอให้แก้: ${a.fixItems.map(esc).join(' · ')}</small></span></div>`;
  return '';
};

const cardHTML = (a) => `<li class="gk-card cn-adm__item" data-id="${esc(a.id)}">
  <div class="cn-adm__row"><b>${esc(a.shopName)}</b><span class="cn-adm__tags">${docsTag(a)}${tagOf(APPLICATION, a.status)}</span></div>
  <dl class="cn-kv">
    <div><dt>เมือง</dt><dd>${esc(a.city)} · รถ ${a.bikeCount} คัน</dd></div>
    <div><dt>เบอร์ร้าน</dt><dd><a href="tel:${esc(a.phone)}">${esc(a.phone)}</a></dd></div>
    <div><dt>ผู้สมัคร</dt><dd>${esc(a.applicant)} · ${esc(a.applicantEmail || '—')}</dd></div>
    <div><dt>ส่งเมื่อ</dt><dd>${when(a.createdAt)}</dd></div>
  </dl>
  ${docsHTML(a)}
  ${reviewLine(a)}
  ${a.staffNote ? `<p class="cn-adm__note">${icon('edit')}<span>${esc(a.staffNote)}<small>${esc(a.handledBy || '')} · ${day(a.handledAt)}</small></span></p>` : ''}
  <div class="cn-prev__acts">
    ${a.status !== 'contacted' && a.status !== 'approved' ? C.btn('ติดต่อแล้ว', { size: 'sm', icon: 'phone', attrs: 'data-to="contacted"' }) : ''}
    ${a.status !== 'approved' ? C.btn('อนุมัติ', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-to="approved"' }) : '<a class="gk-btn gk-btn--sm" href="#/shops?status=pending">ดูร้านที่สร้างให้</a>'}
    ${['new', 'contacted'].includes(a.status) ? C.btn('ส่งกลับให้แก้ / ไม่อนุมัติ', { size: 'sm', icon: 'send', attrs: 'data-review' }) : ''}
    ${a.status !== 'approved' ? C.btn('สแปม', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-spam' }) : ''}
  </div>
</li>`;

const SAYS = { approved: '<p>ระบบสร้างร้าน (ยังไม่เปิด) ให้ผู้สมัครเป็นเจ้าของ และส่งอีเมลให้ไปตั้งค่าร้าน</p>', rejected: '<p>ผู้สมัครได้อีเมลแจ้งว่ายังรับเข้าร่วมไม่ได้ (ไม่มีบันทึกของทีมในอีเมล) ควรโทรแจ้งเหตุผลด้วย</p>' };
const TITLE = { contacted: 'บันทึกว่าติดต่อแล้ว', approved: 'อนุมัติร้านนี้?', rejected: 'ไม่อนุมัติร้านนี้?' };
const HINT = { contacted: 'เช่น โทรคุยแล้ว นัดดูร้านวันศุกร์ ขอทะเบียนพาณิชย์', approved: 'เช่น เอกสารครบ รถ 12 คันสภาพดี',
  rejected: 'เช่น ไม่มีทะเบียนพาณิชย์ รถไม่มีประกัน (ผู้สมัครยังไม่ได้รับแจ้งอัตโนมัติ ให้โทรแจ้ง)' };

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ร้านที่สมัคร', sub: 'จากปุ่ม "ลงทะเบียนร้านเช่า" บนเว็บลูกค้า โทรกลับภายใน 1 วันทำการตามที่บอกผู้สมัครไว้' }),
  body: () => `<div class="cn-prevbar">${C.seg('filter', [['open', 'รอดำเนินการ'], ['needs_fix', 'ส่งกลับให้แก้'], ['approved', 'อนุมัติแล้ว'], ['rejected', 'ไม่อนุมัติ'], ['all', 'ทั้งหมด']], filter, { size: 'sm' })}</div>
    ${note('อนุมัติ = สร้างร้าน (ยังไม่เปิด) ให้ผู้สมัครเป็นเจ้าของ ผู้สมัครได้อีเมลให้ไปตั้งค่าร้านในเว็บร้าน แล้วส่งกลับมาให้ทีมตรวจที่ "ร้านเช่า › รอเปิด"')}
    <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`,
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    let reasons = {};   // REJECT_REASONS from the server: code → [title, line]
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/applications?status=${filter}&offset=${offset}&limit=20`); reasons = r.rejectReasons || reasons; minBikes = r.minBikes ?? minBikes; return { rows: r.applications, total: r.total }; },
      draw: (rows) => { list.innerHTML = rows.map(cardHTML).join(''); say(rows.length ? '' : filter === 'open' ? 'ไม่มีใบสมัครที่รอดำเนินการ' : 'ไม่มีใบสมัครในกลุ่มนี้'); },
      onError: () => say('โหลดใบสมัครไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', async (e) => {
      const rv = e.target.closest('[data-review]');
      if (rv) return review(p.rows.find((x) => x.id === rv.closest('[data-id]').dataset.id), reasons, () => p.load(true));
      const doc = e.target.closest('[data-doc]');
      if (doc) {
        const a = p.rows.find((x) => x.id === doc.closest('[data-id]').dataset.id);
        const d = a?.documents.find((x) => x.id === doc.dataset.doc);
        if (d) openDoc(a, d, doc);
        return;
      }
      const s = e.target.closest('[data-spam]');
      if (s) {
        const a = p.rows.find((x) => x.id === s.closest('[data-id]').dataset.id);
        const why = await askReason({ title: `เอา ${a.shopName} ออกจากรายการ?`, ok: 'เอาออก', danger: true, placeholder: 'เช่น สแปม สมัครซ้ำ เบอร์โทรไม่มีจริง',
          body: C.raw('<p>ใช้กับใบสมัครที่ไม่ใช่ร้านจริงหรือส่งซ้ำ ใบสมัครยังเก็บไว้ในระบบ แต่ไม่แสดงในทุกรายการ</p>') });
        if (!why) return;
        try { await adm(`/applications/${a.id}`, { method: 'DELETE', body: { reason: why } }); toast('เอาออกแล้ว', { icon: 'check' }); p.load(true); }
        catch (err) { toast(problem(err), { warn: true }); }
        return;
      }
      const b = e.target.closest('[data-to]'); if (!b) return;
      const li = b.closest('[data-id]'), a = p.rows.find((x) => x.id === li.dataset.id), to = b.dataset.to;
      /* approving without the required papers is allowed (seen at the shop, say), after a question; the history says so */
      if (to === 'approved' && !a.documentsComplete && !(await confirm({
        title: 'เอกสารที่จำเป็นยังไม่ครบ อนุมัติต่อไหม?', anchor: b, ok: 'อนุมัติต่อ',
        body: `ยังขาด: ${a.documentsMissing.map((k) => DOCS[k][0]).join(', ')} · ใช้เมื่อทีมเห็นเอกสารตัวจริงแล้ว เช่น ตอนไปตรวจร้าน ระบบจะบันทึกในประวัติการแก้ไขว่าอนุมัติโดยเอกสารยังไม่ครบ`,
      }))) return;
      modal({
        title: TITLE[to], sub: a.shopName,
        body: C.raw(`${SAYS[to] || ''}<label class="gk-field"><span>บันทึกของทีม (ผู้สมัครไม่เห็น)</span><textarea class="gk-input" rows="3" maxlength="1000" placeholder="${HINT[to]}">${esc(a.staffNote || '')}</textarea></label>`),
        foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn(TITLE[to].replace('?', ''), { variant: 'primary', attrs: 'data-ok' })}`),
        onMount: (box, close) => box.querySelector('[data-ok]').addEventListener('click', async (ev) => {
          ev.currentTarget.disabled = true;
          try {
            await adm(`/applications/${a.id}`, { method: 'PUT', body: { status: to, note: box.querySelector('textarea').value.trim() } });
            close(); toast('บันทึกแล้ว', { icon: 'check' }); p.load(true);
          } catch (err) { ev.currentTarget.disabled = false; toast(problem(err), { warn: true }); }
        }),
      });
    });
    p.load(true);
  },
};

/* ---------- ผลการตรวจ (A7 C): send back to fix, or turn down; the email beside the form ---------- */
const DUE = [['14', '14 วัน'], ['30', '30 วัน']];
let minBikes = 5;   // ค่าตั้งค่ากลาง › ค่าเริ่มต้นร้านใหม่ new_shop.min_bikes (0066), from the list's response
const initials = (name) => esc([...(name || '?').replace(/\s+/g, '')].slice(0, 2).join(''));
function review(a, reasons, after) {
  const missing = new Set(a.documentsMissing || []);
  const docs = a.documents || [];
  let mode = 'fix', due = '30';
  const items = [
    { text: docs.some((d) => d.kind === 'id') ? 'ส่งบัตรประชาชนเจ้าของร้านใหม่ (รูปเดิมไม่ชัด)' : 'ส่งบัตรประชาชนเจ้าของร้าน', on: missing.has('id') },
    { text: 'แนบทะเบียนพาณิชย์หรือหนังสือรับรองบริษัท', on: missing.has('business') },
    { text: `เพิ่มรถพร้อมให้เช่าให้ครบ ${minBikes} คัน`, on: a.bikeCount < minBikes },
    { text: 'แนบตัวอย่างประกันภัยรถ', on: false },
  ];
  const picked = new Set(Object.keys(reasons).filter((k) => (k === 'docs' && missing.size) || (k === 'fleet' && a.bikeCount < minBikes)));
  const name = (a.applicant || '').trim().split(/\s+/)[0] || 'ผู้สมัคร';
  const mailHTML = (msg) => {
    const fix = mode === 'fix';
    const lines = fix ? items.filter((x) => x.on).map((x) => x.text) : [...picked].map((k) => (k === 'other' ? reasons[k][0] : `${reasons[k][0]}: ${reasons[k][1]}`));
    const until = new Date(Date.now() + Number(due) * 864e5);
    return `<div class="cn-rv__mail"><header><b>เรื่อง: ${fix ? `${esc(a.shopName)}: ขอให้แก้ใบสมัครอีกนิด` : `ผลการสมัครของ ${esc(a.shopName)}`}</b><small>ถึง ${esc(a.applicantEmail || '—')}</small></header>
      <div><span class="cn-rv__brand">${icon('bike')} เช่าง่าย</span><b>${fix ? 'ขอให้แก้ใบสมัครอีกนิดก่อนอนุมัติ' : 'ยังรับร้านของคุณเข้าร่วมไม่ได้ในตอนนี้'}</b>
      <span>${fix ? `ขอบคุณที่สมัคร ${esc(a.shopName)} กับเช่าง่าย ทีมงานตรวจแล้ว ขอให้แก้ตามรายการนี้` : `ขอบคุณที่สนใจร่วมกับเช่าง่าย ทีมงานพิจารณาใบสมัครของ ${esc(a.shopName)} แล้ว และยังรับเข้าร่วมไม่ได้ในตอนนี้${lines.length ? ' เพราะ' : ''}`}</span>
      ${lines.length ? `<ul>${lines.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<span class="cn-muted">${fix ? 'ยังไม่ได้เลือกสิ่งที่ต้องแก้' : 'ยังไม่ได้เลือกเหตุผล'}</span>`}
      ${msg ? `<p class="cn-rv__msg"><small>ข้อความจากทีมงาน</small>${esc(msg)}</p>` : ''}
      ${fix ? `<span>แก้แล้วกดส่งใบสมัครอีกครั้งได้ภายใน <b>${until.toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })}</b> ถ้าเกินวันนี้ใบสมัครจะปิดเอง</span><span class="cn-rv__cta">แก้ใบสมัคร</span>`
        : '<span>ถ้ามีคำถามหรืออยากสมัครใหม่เมื่อพร้อม ตอบกลับอีเมลนี้ได้เลย</span>'}</div></div>`;
  };
  const opt = (k, title, sub) => `<button type="button" class="cn-rv__opt ${mode === k ? 'is-on' : ''}" data-mode="${k}" aria-pressed="${mode === k}"><span class="cn-rv__radio"></span><span><b>${title}</b><small>${sub}</small></span></button>`;
  const formHTML = () => mode === 'fix'
    ? `<div class="cn-rv__fix"><b>สิ่งที่ต้องแก้</b>${items.map((x, i) => `<label>${C.chk(x.on, x.text, `data-item="${i}"`)}<span>${esc(x.text)}</span></label>`).join('')}
        <div class="cn-rv__add"><input class="gk-input" name="extra" maxlength="200" placeholder="เพิ่มรายการอื่น เช่น ส่งรูปหน้าร้าน" aria-label="เพิ่มสิ่งที่ต้องแก้">${C.btn('เพิ่ม', { size: 'sm', icon: 'plus', attrs: 'data-add' })}</div></div>
      <label class="gk-field"><span>ข้อความเพิ่ม (ไม่บังคับ ส่งในอีเมลตามนี้ทุกคำ)</span><textarea class="gk-input" name="message" rows="2" maxlength="1000" placeholder="เช่น แก้ครบแล้วกดลิงก์ในอีเมลเพื่อส่งใหม่ ทีมงานจะตรวจภายใน 2 วันทำการ"></textarea></label>
      <div class="gk-field"><span>ตอบภายใน</span>${C.seg('due', DUE, due, { size: 'sm' })}<small class="cn-muted">เกินกำหนดแล้วใบสมัครปิดเอง ผู้สมัครสมัครใหม่ได้</small></div>`
    : `<div class="cn-rv__fix"><b>เหตุผล (เลือกได้หลายข้อ ผู้สมัครเห็นทุกข้อ)</b>${Object.entries(reasons).map(([k, [t, line]]) => `<label>${C.chk(picked.has(k), t, `data-reason="${k}"`)}<span><b>${esc(t)}</b><small>${esc(line)}</small></span></label>`).join('')}</div>
      <label class="gk-field"><span>ข้อความถึงผู้สมัคร ${picked.has('other') ? '(ต้องใส่ เมื่อเลือกเหตุผลอื่น)' : '(ไม่บังคับ)'}</span><textarea class="gk-input" name="message" rows="2" maxlength="1000" placeholder="เช่น ถ้ามีรถครบ 5 คันแล้ว สมัครใหม่ได้เลย"></textarea></label>`;
  const bodyHTML = () => `<div class="cn-rv">
    <div class="cn-rv__who"><span class="cn-rv__logo">${initials(a.shopName)}</span><span><b>${esc(a.shopName)}</b><small>${esc(a.applicant || '')} · ${esc(a.city)} · สมัคร ${day(a.createdAt)} · ${a.bikeCount} คัน</small></span>${docsTag(a)}</div>
    <div class="cn-rv__opts">${opt('fix', 'ส่งกลับให้แก้', 'ใบสมัครยังเปิดอยู่ ผู้สมัครแก้ตามรายการแล้วส่งใหม่จากลิงก์ในอีเมล')}${opt('reject', 'ไม่อนุมัติ', 'ปิดใบสมัคร ส่งเหตุผลให้ผู้สมัคร')}</div>
    <div class="cn-rv__split"><form class="cn-rv__form" novalidate>${formHTML()}
      <label class="gk-field"><span>บันทึกภายใน (ผู้สมัครไม่เห็น)</span><input class="gk-input" name="note" maxlength="1000" value="${esc(a.staffNote || '')}" placeholder="เช่น โทรคุยแล้ว ตอนนี้มี 3 คัน ตั้งใจซื้อเพิ่มต้นปี"></label>
      <p class="cn-bad" data-err hidden></p></form>
      <div class="cn-rv__preview"><small class="cn-muted">ตัวอย่างอีเมลที่ผู้สมัครได้รับ</small><div data-mail>${mailHTML('')}</div></div></div></div>`;
  const footHTML = () => `${C.btn('ยกเลิก', { attrs: 'data-close' })}${mode === 'fix'
    ? C.btn('ส่งกลับให้แก้', { variant: 'primary', icon: 'send', attrs: 'data-send' }) : C.btn('ไม่อนุมัติและส่งอีเมล', { variant: 'danger', icon: 'send', attrs: 'data-send' })}`;

  modal({
    title: `ผลการตรวจ ${esc(a.shopName)}`, sub: 'เลือกว่าให้แก้แล้วส่งใหม่ หรือไม่อนุมัติ', size: 'lg',
    body: C.raw(bodyHTML()), foot: C.raw(footHTML()),
    onMount: (box, close) => {
      const root = box.querySelector('.cn-rv').parentElement, foot = box.querySelector('[data-send]').parentElement;
      const msg = () => root.querySelector('[name="message"]')?.value.trim() || '';
      const mail = () => { root.querySelector('[data-mail]').innerHTML = mailHTML(msg()); };
      const err = (m) => { const p = root.querySelector('[data-err]'); p.textContent = m || ''; p.hidden = !m; };
      const bind = () => {
        root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
          if (mode === b.dataset.mode) return;
          const note = root.querySelector('[name="note"]').value;
          mode = b.dataset.mode; root.innerHTML = bodyHTML(); root.querySelector('[name="note"]').value = note;
          foot.innerHTML = footHTML(); bindFoot(); bind();
        }));
        C.bindChecks(root);
        root.querySelectorAll('[data-item]').forEach((c) => c.addEventListener('click', () => { items[+c.dataset.item].on = c.getAttribute('aria-checked') === 'true'; mail(); }));
        root.querySelectorAll('[data-reason]').forEach((c) => c.addEventListener('click', () => {
          const k = c.dataset.reason; if (c.getAttribute('aria-checked') === 'true') picked.add(k); else picked.delete(k);
          mail(); const lab = root.querySelector('[name="message"]')?.closest('label')?.querySelector('span');
          if (lab) lab.textContent = `ข้อความถึงผู้สมัคร ${picked.has('other') ? '(ต้องใส่ เมื่อเลือกเหตุผลอื่น)' : '(ไม่บังคับ)'}`;
        }));
        root.querySelector('[name="message"]')?.addEventListener('input', mail);
        C.bindSeg(root, (n, v) => { due = v; mail(); });
        const add = () => {
          const f = root.querySelector('[name="extra"]'), t = f.value.trim();
          if (t.length < 3) { f.focus(); return; }
          if (items.length >= 10) { err('ใส่ได้ไม่เกิน 10 รายการ'); return; }
          const keep = msg(), note = root.querySelector('[name="note"]').value;
          items.push({ text: t, on: true }); root.innerHTML = bodyHTML();
          root.querySelector('[name="message"]').value = keep; root.querySelector('[name="note"]').value = note; mail(); bind();
          root.querySelector('[name="extra"]').focus();
        };
        root.querySelector('[data-add]')?.addEventListener('click', add);
        root.querySelector('[name="extra"]')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        root.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
      };
      const bindFoot = () => foot.querySelector('[data-send]').addEventListener('click', async (e) => {
        const btn = e.currentTarget, message = msg(), note = root.querySelector('[name="note"]').value.trim();
        const body = mode === 'fix'
          ? { outcome: 'fix', items: items.filter((x) => x.on).map((x) => x.text), dueDays: Number(due), ...(message && { message }), ...(note && { note }) }
          : { outcome: 'reject', reasons: [...picked], ...(message && { message }), ...(note && { note }) };
        if (mode === 'fix' && !body.items.length) return err('เลือกหรือเพิ่มสิ่งที่ต้องแก้อย่างน้อย 1 ข้อ');
        if (mode === 'reject' && !body.reasons.length) return err('เลือกเหตุผลอย่างน้อย 1 ข้อ');
        if (mode === 'reject' && picked.has('other') && !message) { root.querySelector('[name="message"]').focus(); return err('เลือก "เหตุผลอื่น" ต้องเขียนข้อความถึงผู้สมัคร'); }
        err(''); btn.disabled = true;
        try {
          await adm(`/applications/${a.id}/review`, { method: 'POST', body });
          close(); toast(mode === 'fix' ? 'ส่งกลับให้แก้แล้ว ผู้สมัครได้อีเมลพร้อมลิงก์' : 'ไม่อนุมัติแล้ว ผู้สมัครได้อีเมลพร้อมเหตุผล', { icon: 'check' }); after?.();
        } catch (x) { btn.disabled = false; err(x.code === 'not_open' ? 'ใบสมัครนี้ถูกจัดการไปแล้ว โหลดรายการใหม่' : problem(x)); }
      });
      bind(); bindFoot();
    },
  });
}
