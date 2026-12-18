/* หลังบ้าน › ร้านเช่า — every shop with what tells the team how it is doing (bookings and the shop's own cancellations
   in 30 days, score), suspending one (admins only), and new shops (รอเปิด): an approved applicant sets theirs up on
   /partner/ and sends it here; the team checks it (details, map, bikes and prices, the owner), then opens it or sends it
   back with a note the shop sees. A suspended shop leaves the search and its page and takes no new bookings; the
   bookings it already has stay, so the team calls the travellers. */
import * as C from '@gecko-ui-kit/components';
import { toast, modal, lightbox } from '@gecko-ui-kit/overlays';
import { adm, tagOf, SHOP, pager, problem, askReason, who, when, satang } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';

let status = 'all', q = '';
const STEP = { profile: 'ข้อมูลร้าน', location: 'ที่อยู่และแผนที่', bikes: 'รุ่นรถและราคา' };
/* ธุรกิจและบัญชีรับเงิน (0053): what the shop's owner sent, for the team to check before any money goes to it */
export const BUSINESS = { none: ['บัญชีรับเงิน: ยังไม่กรอก', 'plain'], draft: ['บัญชีรับเงิน: ร้านกำลังกรอก', 'plain'], submitted: ['บัญชีรับเงิน: รอตรวจ', 'warn'],
  approved: ['บัญชีรับเงิน: ผ่านแล้ว', 'good'], rejected: ['บัญชีรับเงิน: ส่งกลับแล้ว', 'bad'] };
const STATUS_TH = { draft: 'ร่าง', submitted: 'รอตรวจ', approved: 'ผ่านแล้ว', rejected: 'ส่งกลับแล้ว' };
const ACTION_TH = { 'business.save': 'ร้านบันทึก', 'business.submit': 'ร้านส่งให้ตรวจ', 'business.book': 'ร้านแนบหน้าสมุดบัญชี', 'business.approve': 'ทีมงานอนุมัติ', 'business.reject': 'ทีมงานส่งกลับ' };
const NEED_TH = { legalName: 'ชื่อตามทะเบียน', taxId: 'เลขผู้เสียภาษี', registeredAddress: 'ที่อยู่ตามทะเบียน', promptpayId: 'พร้อมเพย์', bankAccountNo: 'เลขบัญชี', accountName: 'ชื่อบัญชี', book: 'หน้าสมุดบัญชี' };
const group = (s, sizes) => { let i = 0; return sizes.map((n) => s.slice(i, (i += n))).filter(Boolean).join('-'); };
const taxShown = (t) => (t ? group(t, [1, 4, 5, 2, 1]) : '—');

const pendingLine = (s) => s.openRequestedAt
  ? `<span class="is-warn">${icon('send')} ส่งให้ทีมตรวจ <b>${when(s.openRequestedAt)}</b></span>`
  : `<span>${s.reviewNote ? 'ส่งกลับให้แก้แล้ว รอร้านแก้' : 'ร้านกำลังตั้งค่า'} · สร้างเมื่อ ${when(s.createdAt)}</span>`;

const rowHTML = (s) => `<li class="gk-card cn-adm__item ${s.openRequestedAt ? 'is-ask' : ''}" data-id="${esc(s.id)}">
  <div class="cn-adm__row"><span><a class="cn-adm__name" href="#/shops/${esc(s.id)}"><b>${esc(s.nameTh)}</b></a> <small class="cn-muted">${esc(s.nameEn || '')} · ${esc(s.city)}</small></span>${tagOf(SHOP, s.status)}</div>
  <div class="cn-adm__stats">${s.status === 'pending' ? pendingLine(s) : `
    <span>คะแนน <b>${s.reviewScore == null ? '–' : Number(s.reviewScore).toFixed(1)}</b> (${s.reviewCount})</span>
    <span>จอง 30 วัน <b>${s.bookings30d}</b></span>
    <span class="${s.shopCancels30d ? 'is-warn' : ''}">ร้านยกเลิก 30 วัน <b>${s.shopCancels30d}</b></span>
    <span>จองที่รอรับรถ <b>${s.upcoming}</b></span>
    ${s.isPreferred ? `<span>${icon('star')} ร้านแนะนำ</span>` : ''}`}
    <span>${tagOf(BUSINESS, s.businessStatus || 'none')}</span>
  </div>
  <div class="cn-prev__acts">
    <small class="cn-muted">${esc(s.phone || '')}${s.ownerEmail ? ` · เจ้าของ ${esc(s.ownerEmail)}` : ''}</small>
    ${s.status === 'pending' ? C.btn(s.openRequestedAt ? 'ตรวจและเปิดร้าน' : 'ดูข้อมูลร้าน', { size: 'sm', variant: s.openRequestedAt ? 'primary' : '', icon: 'eye', attrs: 'data-review' }) : `
    <a class="gk-btn gk-btn--sm" href="#/shops/${esc(s.id)}">${icon('store')}<span>เปิดหน้าร้านในหลังบ้าน</span></a>
    <a class="gk-btn gk-btn--sm gk-btn--ghost" href="${linkTo('customer', `search/${s.slug}`)}" target="_blank" rel="noopener">${icon('eye')}<span>หน้าร้าน</span></a>
    <a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/bookings?shop=${esc(s.slug)}">${icon('book')}<span>การจอง</span></a>
    ${C.btn('ข้อมูลและรูป', { size: 'sm', variant: 'ghost', icon: 'image', attrs: 'data-review' })}`}
    ${C.btn(s.businessStatus === 'submitted' ? 'ตรวจบัญชีรับเงิน' : 'บัญชีรับเงิน', { size: 'sm', variant: s.businessStatus === 'submitted' ? 'primary' : 'ghost', icon: 'wallet', attrs: 'data-business' })}
    ${who.role === 'admin' && s.status === 'active' ? C.btn('ระงับร้าน', { size: 'sm', variant: 'danger', attrs: 'data-suspend' }) : ''}
    ${who.role === 'admin' && s.status === 'suspended' ? C.btn('เปิดร้านอีกครั้ง', { size: 'sm', variant: 'primary', attrs: 'data-reinstate' }) : ''}
  </div>
</li>`;

export const kv = (rows) => `<dl class="cn-kv">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const photosHTML = (photos) => photos.length
  ? `<ul class="cn-adm__photos">${photos.map((p) => `<li><a href="${esc(p.src)}" target="_blank" rel="noopener"><img src="${esc(p.src)}" alt="${esc(p.caption || '')}" loading="lazy"></a>
      <button type="button" class="gk-btn gk-btn--sm" data-hide="${esc(p.id)}" title="ซ่อนรูปนี้" aria-label="ซ่อนรูปนี้">${icon('close')}</button></li>`).join('')}</ul>`
  : '<b>ยังไม่มีรูป</b>';
export const reviewHTML = ({ shop: s, steps, ready, lines, owners, photos }) => `
  ${s.status === 'pending' ? `<ul class="cn-adm__checks">${steps.map((x) => `<li class="${x.done ? 'is-done' : ''}">${icon(x.done ? 'check' : 'close')} ${STEP[x.key]}</li>`).join('')}</ul>` : ''}
  ${s.reviewNote ? `<p class="cn-adm__note">${icon('edit')}<span><b>ส่งกลับครั้งก่อน</b> ${esc(s.reviewNote)}</span></p>` : ''}
  ${kv([
    ['ชื่อ', `${esc(s.nameTh)} · ${esc(s.nameEn || '—')}`], ['ลิงก์ร้าน', `/shop/${esc(s.slug)}`],
    ['ย่าน', `${esc(s.areaName || '—')} · ${esc(s.cityName)}`], ['ที่อยู่', esc(s.address || '—')],
    ['แผนที่', s.located ? `<a href="https://www.google.com/maps?q=${s.lat},${s.lng}" target="_blank" rel="noopener">${(+s.lat).toFixed(5)}, ${(+s.lng).toFixed(5)}</a>` : '<b>ยังไม่ได้ปักหมุด</b>'],
    ['โทร', `<a href="tel:${esc(s.phone)}">${esc(s.phone)}</a>${s.email ? ` · ${esc(s.email)}` : ''}`],
    ['เวลา', `${esc(s.openTime?.slice(0, 5))}–${esc(s.closeTime?.slice(0, 5))} · มัดจำ ${satang(s.depositPerBike)}/คัน`],
    s.descriptionTh && ['เกี่ยวกับร้าน', esc(s.descriptionTh)],
    ['รถ', lines.length ? lines.map((l) => `${esc(l.modelName)} · ${l.units} คัน · ${satang(l.basePricePerDay)}/วัน`).join('<br>') : '<b>ยังไม่มี</b>'],
    ['เจ้าของ', owners.map((o) => `${esc(o.displayName)} · ${esc(o.email || o.phone || '')}`).join('<br>') || '—'],
    ['รูป', photosHTML(photos || [])],
  ])}
  ${s.status !== 'pending' ? '' : `<p class="cn-muted">${ready ? 'ก่อนเปิด: โทรหาเจ้าของ ดูเอกสาร (ทะเบียนพาณิชย์ ทะเบียนรถ ประกัน) และดูว่าราคาสมเหตุสมผล' : 'ยังเปิดไม่ได้จนกว่าร้านจะกรอกครบ'}</p>`}`;

/* the shop's business and payout details as the team checks them (the shops list's modal and the shop page's tab) */
export const businessBody = (d) => { const b = d.profile, waits = b?.status === 'submitted'; return !b ? '<p class="cn-muted">เจ้าของร้านยังไม่ได้กรอกข้อมูลผู้ประกอบการและบัญชีรับเงิน ระหว่างนี้ยังโอนเงินให้ร้านไม่ได้</p>' : `
          ${b.status === 'rejected' && b.reviewNote ? `<p class="cn-adm__note">${icon('edit')}<span><b>ส่งกลับครั้งก่อน</b> ${esc(b.reviewNote)}</span></p>` : ''}
          ${d.missing.length ? `<p class="cn-adm__note">${icon('info')}<span><b>ยังขาด</b> ${d.missing.map((k) => NEED_TH[k] || k).join(', ')}</span></p>` : ''}
          ${kv([
            ['ประเภท', b.entityType === 'company' ? 'นิติบุคคล' : 'บุคคลธรรมดา'],
            ['ชื่อตามทะเบียน', `<b>${esc(b.legalName || '—')}</b>`],
            ['เลขผู้เสียภาษี', `${taxShown(b.taxId)} · สาขา ${esc(b.branchCode)}${b.branchCode === '00000' ? ' (สำนักงานใหญ่)' : ''}`],
            ['VAT', b.vatRegistered ? 'จดแล้ว' : 'ยังไม่ได้จด'],
            ['ที่อยู่ตามทะเบียน', esc(b.registeredAddress || '—')],
            ['ช่องทางหลัก', b.payoutMethod === 'bank' ? 'บัญชีธนาคาร' : `พร้อมเพย์ <b>${esc(b.promptpayId || '—')}</b>`],
            ['บัญชีธนาคาร', b.bankAccountNo ? `${esc(d.bankName || b.bankCode)} · <b>${esc(group(b.bankAccountNo, [3, 1, 5, 6]))}</b>${b.payoutMethod === 'bank' ? '' : ' (สำรอง)'}` : '—'],
            ['ชื่อบัญชี', `<b>${esc(b.accountName || '—')}</b>`],
            ['หน้าสมุดบัญชี', b.book ? `${esc(b.book.name)} · ${C.formatBytes(b.book.size)} ${C.btn('เปิดดู', { size: 'sm', icon: 'eye', attrs: 'data-book' })}` : '<b>ยังไม่ได้แนบ</b>'],
            ['เจ้าของร้าน', d.owners.map((o) => `${esc(o.displayName)} · ${esc(o.email || o.phone || '')}`).join('<br>') || '—'],
          ])}
          ${waits ? '<p class="cn-muted">ตรวจ: ชื่อบัญชีในหน้าสมุดตรงกับชื่อตามทะเบียน · เลขบัญชีตรงกัน · เลขผู้เสียภาษีตรงกับทะเบียนพาณิชย์ที่แนบตอนสมัคร</p>' : ''}
          ${d.history.length ? `<details class="cn-adm__hist"><summary>ประวัติล่าสุด</summary><ul>${d.history.map((h) => `<li><b>${ACTION_TH[h.action] || h.action}</b> · ${esc(h.actor || 'ระบบ')} · ${when(h.createdAt)}${h.reason ? `<br><small class="cn-muted">${esc(h.reason)}</small>` : ''}</li>`).join('')}</ul></details>` : ''}`; };
/* the page of the bank book, opened in place (each look is logged by the server) */
export const openBook = async (s, b, btn) => {
  btn.disabled = true;
  let url;
  try {
    const r = await fetch(`/api/admin/shops/${s.id}/business/book`, { credentials: 'same-origin' });
    if (!r.ok) throw Object.assign(new Error('fetch'), { code: (await r.json().catch(() => ({}))).error });
    url = URL.createObjectURL(await r.blob());
  } catch (err) { toast(err.code === 'file_missing' ? 'ไม่พบไฟล์ใน storage ขอให้ร้านแนบใหม่' : problem(err), { warn: true }); return; } finally { btn.disabled = false; }
  const free = () => setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (b.book.mime !== 'application/pdf') { lightbox([{ src: url, alt: `หน้าสมุดบัญชี ${s.nameTh}`, caption: `หน้าสมุดบัญชี · ${s.nameTh}`, from: btn }], { onClose: free }); return; }
  modal({ title: 'หน้าสมุดบัญชี', sub: `${esc(s.nameTh)} · ${C.formatBytes(b.book.size)}`, size: 'lg', anchor: btn,
    body: C.raw(`<object class="cn-pdfview" data="${url}" type="application/pdf" aria-label="หน้าสมุดบัญชี"><div class="cn-pdfview__alt"><p>เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้</p></div></object>`),
    foot: C.raw(C.btn('ปิด', { variant: 'primary', attrs: 'data-close' })), onClose: free });
};
/* approve the payout details (what was checked) or send them back (what to fix, the shop sees it) */
export const decideBusiness = async (s, b, approve, after) => {
  const text = approve
    ? await askReason({ title: `อนุมัติบัญชีรับเงินของ ${s.nameTh}?`, ok: 'อนุมัติ', label: 'ตรวจอะไรแล้วบ้าง (บันทึกในประวัติการแก้ไข)',
      placeholder: 'เช่น ชื่อบัญชีในหน้าสมุดตรงกับชื่อบริษัท เลขผู้เสียภาษีตรงกับหนังสือรับรอง',
      body: C.raw('<p>เงินค่าเช่าที่ลูกค้าจ่ายออนไลน์จะโอนเข้าบัญชีนี้ในรอบโอนถัดไป เจ้าของร้านได้อีเมลแจ้ง</p>') })
    : await askReason({ title: `ส่งบัญชีรับเงินของ ${s.nameTh} กลับให้แก้`, ok: 'ส่งกลับ', label: 'ข้อความถึงร้าน (ร้านเห็นในเว็บร้านและในอีเมล)', max: 1000,
      placeholder: 'เช่น ชื่อบัญชีไม่ตรงกับชื่อบริษัท หน้าสมุดบัญชีไม่ชัด อ่านเลขบัญชีไม่ได้' });
  if (!text) return;
  try {
    await adm(`/shops/${s.id}/business/review`, { method: 'PUT', body: { decision: approve ? 'approve' : 'reject', note: text, version: b.rowVersion } });
    toast(approve ? 'อนุมัติบัญชีรับเงินแล้ว' : 'ส่งกลับแล้ว ร้านได้อีเมลแจ้ง', { icon: 'check' });
    after?.();
  } catch (err) { toast(err.code === 'changed' ? 'ร้านเพิ่งแก้ข้อมูล เปิดดูใหม่อีกครั้ง' : err.code === 'not_submitted' ? 'รายการนี้ไม่ได้รอตรวจแล้ว' : problem(err), { warn: true }); }
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ร้านเช่า', sub: who.role === 'admin' ? 'ตรวจและเปิดร้านใหม่ ระงับร้านเมื่อมีเหตุจำเป็น ทุกครั้งต้องใส่เหตุผล' : 'ตรวจและเปิดร้านใหม่ได้ การระงับร้านทำได้เฉพาะทีมงานระดับ admin' }),
  body: (sub, app, route) => { status = route?.query?.get('status') || status; return `<div class="cn-prevbar cn-adm__bar">
      <form class="cn-adm__search" role="search"><input class="gk-input" type="search" name="q" value="${esc(q)}" placeholder="ชื่อร้าน ชื่ออังกฤษ หรือเบอร์โทร" aria-label="ค้นหาร้าน"></form>
      ${C.seg('status', [['all', 'ทั้งหมด'], ['pending', 'รอเปิด'], ['active', 'เปิดอยู่'], ['suspended', 'ระงับ'], ['closing', 'กำลังปิด'], ['business', 'รอตรวจบัญชี']], status, { size: 'sm' })}</div>
    <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`; },
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    let waiting = 0;
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/shops?${status === 'business' ? 'status=all&business=submitted' : `status=${status}`}&q=${encodeURIComponent(q)}&offset=${offset}&limit=30`); waiting = r.businessWaiting; return { rows: r.shops, total: r.total }; },
      draw: (rows) => { list.innerHTML = rows.map(rowHTML).join(''); say(rows.length ? (status !== 'business' && waiting ? `บัญชีรับเงินรอตรวจ ${waiting} ร้าน · เลือก "รอตรวจบัญชี" เพื่อดูเฉพาะร้านเหล่านี้` : '') : status === 'pending' ? 'ไม่มีร้านที่รอเปิด' : status === 'business' ? 'ไม่มีบัญชีรับเงินที่รอตรวจ' : 'ไม่พบร้าน'); },
      onError: () => say('โหลดรายชื่อร้านไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-adm__bar'), (k, v) => { status = v; p.load(true); });
    const form = el.querySelector('.cn-adm__search');
    form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); p.load(true); });
    form.q.addEventListener('search', () => { q = form.q.value.trim(); p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));

    /* a new shop: everything it will show, then open it, send it back, or (admins) cancel it */
    const review = async (s) => {
      let st;
      try { st = await adm(`/shops/${s.id}/setup`); } catch (err) { toast(problem(err), { warn: true }); return; }
      const run = async (fn) => { try { await fn(); p.load(true); } catch (err) { toast(problem(err), { warn: true }); } };
      modal({
        title: s.nameTh, sub: s.status !== 'pending' ? `/shop/${s.slug}` : s.openRequestedAt ? `ส่งให้ทีมตรวจเมื่อ ${when(s.openRequestedAt)}` : 'ร้านยังไม่ได้ส่งให้ทีมตรวจ',
        body: C.raw(reviewHTML(st)),
        foot: C.raw(s.status !== 'pending' ? C.btn('ปิด', { attrs: 'data-close' }) : `${who.role === 'admin' ? C.btn('ยกเลิกร้านนี้', { variant: 'ghost', attrs: 'data-drop' }) : ''}
          ${C.btn('ส่งกลับให้แก้', { attrs: 'data-back' })}${C.btn('เปิดร้าน', { variant: 'primary', icon: 'check', attrs: `data-open ${st.ready ? '' : 'disabled'}` })}`),
        onMount: (box, close) => {
          /* a photo that should not be shown: hidden from the shop's page (kept, with the reason) */
          box.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', async () => {
            close();
            const why = await askReason({ title: 'ซ่อนรูปนี้?', ok: 'ซ่อนรูป', danger: true, placeholder: 'เช่น มีหน้าคนชัดเจน เป็นรูปร้านอื่น มีเบอร์โทรหรือโฆษณา',
              body: C.raw('<p>รูปจะหายจากหน้าร้านทันที ร้านเห็นว่ารูปหายไปแต่ไม่ได้รับแจ้ง ถ้าจำเป็นให้โทรบอกร้าน</p>') });
            if (why) { try { await adm(`/shops/${s.id}/photos/${b.dataset.hide}`, { method: 'DELETE', body: { reason: why } }); toast('ซ่อนรูปแล้ว', { icon: 'check' }); } catch (err) { toast(problem(err), { warn: true }); } }
            review(s);
          }));
          if (s.status !== 'pending') return;
          box.querySelector('[data-open]').addEventListener('click', async () => {
            close();
            const why = await askReason({ title: `เปิด ${s.nameTh}?`, ok: 'เปิดร้าน', label: 'ตรวจอะไรแล้วบ้าง (บันทึกในประวัติการแก้ไข)',
              placeholder: 'เช่น โทรคุยเจ้าของแล้ว เห็นทะเบียนพาณิชย์และทะเบียนรถ ราคาใกล้ร้านแถวนั้น',
              body: C.raw('<p>ร้านจะขึ้นในผลค้นหาและรับจองได้ทันที เจ้าของได้อีเมลแจ้ง</p>') });
            if (why) run(async () => { await adm(`/shops/${s.id}/open`, { method: 'PUT', body: { reason: why } }); toast('เปิดร้านแล้ว', { icon: 'check' }); });
          });
          box.querySelector('[data-back]').addEventListener('click', async () => {
            close();
            const note = await askReason({ title: `ส่ง ${s.nameTh} กลับให้แก้`, ok: 'ส่งกลับ', label: 'ข้อความถึงร้าน (ร้านเห็นในเว็บร้านและในอีเมล)', max: 1000,
              placeholder: 'เช่น ชื่อภาษาอังกฤษสะกดผิด ปักหมุดผิดที่ ราคา PCX ต่ำผิดปกติ' });
            if (note) run(async () => { await adm(`/shops/${s.id}/return`, { method: 'PUT', body: { note } }); toast('ส่งกลับแล้ว ร้านได้อีเมลแจ้ง', { icon: 'check' }); });
          });
          box.querySelector('[data-drop]')?.addEventListener('click', async () => {
            close();
            const why = await askReason({ title: `ยกเลิก ${s.nameTh}?`, ok: 'ยกเลิกร้าน', danger: true, placeholder: 'เช่น เจ้าของแจ้งว่าไม่เปิดแล้ว',
              body: C.raw('<p>ใช้เมื่อร้านจะไม่เปิดแล้ว ร้านและสิทธิ์ของเจ้าของจะหายจากทุกรายการ (เก็บไว้ในระบบ) ทำได้เฉพาะร้านที่ยังไม่มีการจอง</p>') });
            if (why) run(async () => { await adm(`/shops/${s.id}`, { method: 'DELETE', body: { reason: why } }); toast('ยกเลิกร้านแล้ว', { icon: 'check' }); });
          });
        },
      });
    };

    /* the shop's business and payout details: every field, the bank book opened in place (each look is logged), the
       last changes, and when it waits for the team, approve (what was checked) or send back (what to fix, the shop sees it) */
    const business = async (s) => {
      let d;
      try { d = await adm(`/shops/${s.id}/business`); } catch (err) { toast(problem(err), { warn: true }); return; }
      const b = d.profile, waits = b?.status === 'submitted';
      modal({
        title: `บัญชีรับเงิน · ${s.nameTh}`, size: 'lg',
        sub: !b ? 'ร้านยังไม่ได้กรอก' : b.status === 'submitted' ? `ร้านส่งให้ตรวจเมื่อ ${when(b.submittedAt)}` : `สถานะ: ${STATUS_TH[b.status]}${b.verifiedAt ? ` · ตรวจเมื่อ ${when(b.verifiedAt)}` : ''}`,
        body: C.raw(businessBody(d)),
        foot: C.raw(waits ? `${C.btn('ส่งกลับให้แก้', { attrs: 'data-reject' })}${C.btn('อนุมัติบัญชี', { variant: 'primary', icon: 'check', attrs: 'data-approve' })}` : C.btn('ปิด', { attrs: 'data-close' })),
        onMount: (box, close) => {
          box.querySelector('[data-book]')?.addEventListener('click', (e) => openBook(s, b, e.currentTarget));
          if (!waits) return;
          box.querySelector('[data-approve]').addEventListener('click', () => { close(); decideBusiness(s, b, true, p.load.bind(p, true)); });
          box.querySelector('[data-reject]').addEventListener('click', () => { close(); decideBusiness(s, b, false, p.load.bind(p, true)); });
        },
      });
    };

    list.addEventListener('click', async (e) => {
      const bz = e.target.closest('[data-business]');
      if (bz) return business(p.rows.find((x) => x.id === bz.closest('[data-id]').dataset.id));
      const r = e.target.closest('[data-review]');
      if (r) return review(p.rows.find((x) => x.id === r.closest('[data-id]').dataset.id));
      const b = e.target.closest('[data-suspend], [data-reinstate]'); if (!b) return;
      const s = p.rows.find((x) => x.id === b.closest('[data-id]').dataset.id), off = b.matches('[data-suspend]');
      const why = await askReason(off ? {
        title: `ระงับ ${s.nameTh}?`, ok: 'ระงับร้าน', danger: true, placeholder: 'เช่น ยกเลิกการจองซ้ำหลายครั้ง ลูกค้าร้องเรียนเรื่องมัดจำ',
        body: C.raw(`<p>ร้านจะหายจากผลค้นหาและหน้าร้าน และรับการจองใหม่ไม่ได้ ${s.upcoming ? `<b>การจองที่รอรับรถ ${s.upcoming} รายการยังอยู่</b> ทีมควรโทรแจ้งลูกค้าและร้าน` : 'ตอนนี้ไม่มีการจองที่รอรับรถ'}</p>
          <p><b>ร้านจะเห็นเหตุผลนี้ตามที่พิมพ์</b> ในแถบแจ้งของเว็บร้าน กระดิ่งของทีมร้าน และอีเมลถึงเจ้าของร้าน</p>`),
      } : { title: `เปิด ${s.nameTh} อีกครั้ง?`, ok: 'เปิดร้าน', placeholder: 'เช่น ร้านแก้ไขแล้ว ตรวจเอกสารใหม่ผ่าน',
        body: C.raw('<p>ร้านจะกลับมาอยู่ในผลค้นหาและรับการจองได้ทันที ทีมร้านได้รับแจ้งทางกระดิ่ง และเจ้าของร้านได้อีเมล</p>') });
      if (!why) return;
      try {
        await adm(`/shops/${s.id}/status`, { method: 'PUT', body: { status: off ? 'suspended' : 'active', reason: why } });
        toast(off ? 'ระงับร้านแล้ว' : 'เปิดร้านแล้ว', { icon: 'check' }); p.load(true);
      } catch (err) { toast(problem(err), { warn: true }); }
    });
    p.load(true);
  },
};
