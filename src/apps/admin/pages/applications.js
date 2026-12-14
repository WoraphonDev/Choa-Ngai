/* หลังบ้าน › ร้านที่สมัคร — shops that sent the "ลงทะเบียนร้านเช่า" form on the customer site. The team calls them, checks
   their papers and bikes, then approves or turns them down. Approving makes the shop (not open yet, 0014): the owner sets it up on the shop site, then the team checks and opens it in ร้านเช่า (shops.js).
   The papers the applicant sent on the join page (0021) open in place: a photo in the kit lightbox, a PDF in a dialog.
   The server logs every opening in the change history; approving without the required ones asks first. */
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

const cardHTML = (a) => `<li class="gk-card cn-adm__item" data-id="${esc(a.id)}">
  <div class="cn-adm__row"><b>${esc(a.shopName)}</b><span class="cn-adm__tags">${docsTag(a)}${tagOf(APPLICATION, a.status)}</span></div>
  <dl class="cn-kv">
    <div><dt>เมือง</dt><dd>${esc(a.city)} · รถ ${a.bikeCount} คัน</dd></div>
    <div><dt>เบอร์ร้าน</dt><dd><a href="tel:${esc(a.phone)}">${esc(a.phone)}</a></dd></div>
    <div><dt>ผู้สมัคร</dt><dd>${esc(a.applicant)} · ${esc(a.applicantEmail || '—')}</dd></div>
    <div><dt>ส่งเมื่อ</dt><dd>${when(a.createdAt)}</dd></div>
  </dl>
  ${docsHTML(a)}
  ${a.staffNote ? `<p class="cn-adm__note">${icon('edit')}<span>${esc(a.staffNote)}<small>${esc(a.handledBy || '')} · ${day(a.handledAt)}</small></span></p>` : ''}
  <div class="cn-prev__acts">
    ${a.status !== 'contacted' && a.status !== 'approved' ? C.btn('ติดต่อแล้ว', { size: 'sm', icon: 'phone', attrs: 'data-to="contacted"' }) : ''}
    ${a.status !== 'approved' ? C.btn('อนุมัติ', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-to="approved"' }) : '<a class="gk-btn gk-btn--sm" href="#/shops?status=pending">ดูร้านที่สร้างให้</a>'}
    ${a.status !== 'rejected' && a.status !== 'approved' ? C.btn('ไม่อนุมัติ', { size: 'sm', variant: 'ghost', attrs: 'data-to="rejected"' }) : ''}
    ${a.status !== 'approved' ? C.btn('สแปม', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-spam' }) : ''}
  </div>
</li>`;

const SAYS = { approved: '<p>ระบบสร้างร้าน (ยังไม่เปิด) ให้ผู้สมัครเป็นเจ้าของ และส่งอีเมลให้ไปตั้งค่าร้าน</p>', rejected: '<p>ผู้สมัครได้อีเมลแจ้งว่ายังรับเข้าร่วมไม่ได้ (ไม่มีบันทึกของทีมในอีเมล) ควรโทรแจ้งเหตุผลด้วย</p>' };
const TITLE = { contacted: 'บันทึกว่าติดต่อแล้ว', approved: 'อนุมัติร้านนี้?', rejected: 'ไม่อนุมัติร้านนี้?' };
const HINT = { contacted: 'เช่น โทรคุยแล้ว นัดดูร้านวันศุกร์ ขอทะเบียนพาณิชย์', approved: 'เช่น เอกสารครบ รถ 12 คันสภาพดี',
  rejected: 'เช่น ไม่มีทะเบียนพาณิชย์ รถไม่มีประกัน (ผู้สมัครยังไม่ได้รับแจ้งอัตโนมัติ ให้โทรแจ้ง)' };

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ร้านที่สมัคร', sub: 'จากปุ่ม "ลงทะเบียนร้านเช่า" บนเว็บลูกค้า โทรกลับภายใน 1 วันทำการตามที่บอกผู้สมัครไว้' }),
  body: () => `<div class="cn-prevbar">${C.seg('filter', [['open', 'รอดำเนินการ'], ['approved', 'อนุมัติแล้ว'], ['rejected', 'ไม่อนุมัติ'], ['all', 'ทั้งหมด']], filter, { size: 'sm' })}</div>
    ${note('อนุมัติ = สร้างร้าน (ยังไม่เปิด) ให้ผู้สมัครเป็นเจ้าของ ผู้สมัครได้อีเมลให้ไปตั้งค่าร้านในเว็บร้าน แล้วส่งกลับมาให้ทีมตรวจที่ "ร้านเช่า › รอเปิด"')}
    <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`,
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/applications?status=${filter}&offset=${offset}&limit=20`); return { rows: r.applications, total: r.total }; },
      draw: (rows) => { list.innerHTML = rows.map(cardHTML).join(''); say(rows.length ? '' : filter === 'open' ? 'ไม่มีใบสมัครที่รอดำเนินการ' : 'ไม่มีใบสมัครในกลุ่มนี้'); },
      onError: () => say('โหลดใบสมัครไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', async (e) => {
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
