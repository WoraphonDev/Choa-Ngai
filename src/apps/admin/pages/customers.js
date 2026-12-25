/* หลังบ้าน › ลูกค้า (0055, server/admin/customers.js, docs/CONTENT-AUDIT.md A2): everyone with an account, their bookings at
   every shop, no-shows and cancellations. A row opens the customer in a drawer (a bottom sheet on phones): their latest
   bookings, complaints, the team's notes, and blocking them from new bookings with a reason, or lifting it. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { adm, satang, when, day, tagOf, BOOKING, askReason, problem, pager, who } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const FILTERS = [['all', 'ทั้งหมด'], ['noshow', 'เคยไม่มา'], ['case', 'มีเรื่องเปิด'], ['blocked', 'ถูกบล็อก']];
const CASE = { new: ['เปิดใหม่', 'accent'], in_review: ['กำลังดู', 'warn'], waiting_shop: ['รอร้านตอบ', ''], waiting_customer: ['รอลูกค้าตอบ', ''], closed: ['ปิดแล้ว', 'good'] };
const LICENCE = { th: 'ใบขับขี่ไทย', idp: 'ใบขับขี่สากล (IDP)', none: 'ยังไม่มีใบขับขี่' };
const n = (x) => Number(x || 0).toLocaleString('th-TH');
export const flag = (cc) => (/^[A-Z]{2}$/.test(cc || '') ? String.fromCodePoint(...[...cc].map((ch) => 0x1f1a5 + ch.charCodeAt(0))) : '');
export const avatar = (name) => `<span class="cn-cav" aria-hidden="true">${esc([...(name || '?').trim()][0] || '?')}</span>`;
const nameOf = (c) => c.displayName || [c.firstName, c.lastName].filter(Boolean).join(' ') || c.email || 'ไม่มีชื่อ';

const stateTag = (c) => (c.blocked ? C.tag('บล็อกแล้ว', 'bad') : c.openCases ? C.tag('มีเรื่องเปิด', 'warn') : c.noShows >= 2 ? C.tag(`ไม่มา ${c.noShows} ครั้ง`, 'warn') : '');
const rowHTML = (c) => `<tr data-id="${esc(c.id)}">
  <td><button type="button" class="cn-cust__open" data-open="${esc(c.id)}"><span class="cn-person">${avatar(nameOf(c))}<span><b>${esc(nameOf(c))}</b> ${flag(c.countryCode)}<small>${esc(c.email || c.phone || '')}</small></span></span></button></td>
  <td class="cn-num" data-label="การจอง">${n(c.bookings)}</td>
  <td class="cn-num ${c.noShows ? 'cn-bad' : ''}" data-label="ไม่มา">${n(c.noShows)}</td>
  <td class="cn-num" data-label="ยกเลิก">${n(c.cancelled)}</td>
  <td class="cn-num" data-label="ยอดใช้จ่าย">${satang(c.spent)}</td>
  <td data-label="จองล่าสุด">${c.lastPickAt ? day(c.lastPickAt) : '<span class="cn-muted">ยังไม่เคยจอง</span>'}</td>
  <td class="cn-cust__state">${stateTag(c)}</td></tr>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ลูกค้า', sub: 'ทุกคนที่สมัครบัญชี ค้นหา ดูประวัติการจองรวมทุกร้าน และบล็อกคนที่ไม่มารับรถซ้ำๆ' }),
  body: (sub, app, route) => `<div class="cn-cust">
    <div class="gk-kpis" data-kpis>${C.kpi('ลูกค้าทั้งหมด', '…')}${C.kpi('จองซ้ำ 2 ครั้งขึ้นไป', '…')}${C.kpi('ไม่มารับรถใน 90 วัน', '…')}${C.kpi('ถูกบล็อก', '…')}</div>
    <div class="cn-cust__bar"><form class="cn-cust__search" role="search"><input class="gk-input" type="search" name="q" value="${esc(route?.query?.get('q') || '')}" placeholder="ค้นชื่อ อีเมล เบอร์โทร หรือเลขการจอง" aria-label="ค้นหาลูกค้า"></form>
      <div data-filters>${C.chips(FILTERS, 'all', { name: 'filter' })}</div></div>
    <div class="gk-card cn-cust__card"><table class="gk-table cn-cust__table"><thead><tr><th>ลูกค้า</th><th class="cn-num">การจอง</th><th class="cn-num">ไม่มา</th><th class="cn-num">ยกเลิก</th><th class="cn-num">ยอดใช้จ่าย</th><th>จองล่าสุด</th><th><span class="cn-sr">สถานะ</span></th></tr></thead>
      <tbody data-list><tr><td colspan="7" class="cn-muted">กำลังโหลด…</td></tr></tbody></table></div>
    <p class="cn-muted cn-cust__count" data-state></p>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button></div>`,
  mount(el, sub, app, route) {
    let q = route?.query?.get('q') || '', filter = 'all';
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]'), kpis = el.querySelector('[data-kpis]');
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => {
        const r = await adm(`/customers?q=${encodeURIComponent(q)}&filter=${filter}&offset=${offset}&limit=25`);
        if (r.kpi) {
          const k = r.kpi;
          kpis.innerHTML = C.kpi('ลูกค้าทั้งหมด', n(k.customers), `+${n(k.new30)} ใน 30 วัน`)
            + C.kpi('จองซ้ำ 2 ครั้งขึ้นไป', n(k.repeat), k.customers ? `${Math.round((k.repeat / k.customers) * 100)}% ของลูกค้า` : '')
            + C.kpi(`ไม่มารับรถใน ${k.noShowDays ?? 90} วัน`, n(k.noShow90), `${n(k.noShowTwice)} คนไม่มา 2 ครั้งขึ้นไป`, k.noShow90 ? 'cn-kpi--warn' : '')
            + C.kpi('ถูกบล็อก', n(k.blocked), 'จองใหม่ไม่ได้', k.blocked ? 'cn-kpi--bad' : '');
        }
        return { rows: r.customers, total: r.total };
      },
      draw: (rows, total) => {
        list.innerHTML = rows.length ? rows.map(rowHTML).join('') : `<tr><td colspan="7">${C.empty('search', 'ไม่พบลูกค้า', q ? 'ลองค้นด้วยอีเมล เบอร์โทร หรือเลขการจอง' : '')}</td></tr>`;
        state.textContent = rows.length ? `แสดง ${n(rows.length)} จาก ${n(total)} คน` : '';
      },
      onError: () => { list.innerHTML = `<tr><td colspan="7" class="cn-muted">โหลดรายชื่อลูกค้าไม่ได้ ลองใหม่อีกครั้ง</td></tr>`; },
    });
    const form = el.querySelector('.cn-cust__search');
    form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); p.load(true); });
    form.q.addEventListener('search', () => { q = form.q.value.trim(); p.load(true); });
    C.bindChips(el.querySelector('[data-filters]'), (name, v) => { filter = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (tr) openCustomer(tr.dataset.id, () => p.load(true));
    });
    p.load(true);
  },
};

/* ---------- one customer, in a drawer ---------- */
const bookingRow = (b) => `<li><span><b>${day(b.pickAt)}</b> · ${esc(b.shop)}${b.models ? ` · ${esc(b.models)}` : ''}<small>${esc(b.refNo)} · ${b.rentalDays} วัน · ${satang(b.totalAmount)}</small></span>${tagOf(BOOKING, b.status)}</li>`;
const caseRow = (x) => `<li><span><b>${esc(x.title)}</b><small>${esc(x.refNo)} · ${esc(x.shop)} · ${day(x.createdAt)}</small></span>${tagOf(CASE, x.status)}</li>`;
const noteRow = (x) => `<li><span><b>${esc(x.author || 'ทีมงาน')}</b> ${esc(x.body)}<small>${when(x.createdAt)}</small></span></li>`;

/* how someone of a shop signs in to the shop site, and clearing it for them (0084): an admin's, checked by the server too */
const ROLE = { owner: 'เจ้าของ', manager: 'ผู้จัดการ', staff: 'พนักงาน' };
const shopSignInHTML = (s) => `<section><h3 class="cn-draft__h">การเข้าเว็บร้าน</h3>
      <ul class="cn-lines">${s.shops.map((x) => `<li><span>${esc(ROLE[x.role] || x.role)} · ${esc(x.name)}</span></li>`).join('')}<li><span><b>${s.set ? [s.passkeys && `passkey ${n(s.passkeys)} อัน`, s.app && 'แอปยืนยัน'].filter(Boolean).join(' และ ') || 'เหลือแต่รหัสสำรอง' : 'ยังไม่ได้ตั้ง'}</b>
        <small>${s.set ? 'รหัสทางอีเมลอย่างเดียวเข้าเว็บร้านไม่ได้' : 'ครั้งต่อไปที่เข้าเว็บร้าน ระบบจะให้ตั้ง passkey หรือแอปยืนยันก่อน'}</small></span>${
        s.set && who.role === 'admin' ? C.btn('ล้างให้ตั้งใหม่', { size: 'sm', icon: 'refresh', attrs: 'data-shop-reset' }) : ''}</li></ul></section>`;

const customerHTML = ({ customer: c, bookings, blocks, notes, complaints, shopSignIn }) => {
  const block = blocks.find((k) => !k.liftedAt);
  const lifted = blocks.filter((k) => k.liftedAt);
  return `<div class="cn-cust__detail">
    ${block ? `<p class="cn-alert cn-alert--bad">${icon('lock')}<span><b>บล็อกเมื่อ ${day(block.blockedAt)} โดย ${esc(block.blockedBy || 'ทีมงาน')}</b><br>${esc(block.reason)}<br><small>จองใหม่ไม่ได้ทั้งเว็บ การจองเดิมยังอยู่ตามปกติ</small></span></p>` : ''}
    <dl class="cn-cust__kv">
      <div><dt>อีเมล</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd></div>
      <div><dt>โทร</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</dd></div>
      <div><dt>ใบขับขี่</dt><dd>${esc(LICENCE[c.licenceType] || '—')}</dd></div>
      <div><dt>สมัคร</dt><dd>${day(c.createdAt)} · ภาษา${c.language === 'en' ? 'อังกฤษ' : 'ไทย'}</dd></div></dl>
    <div class="cn-cust__mini"><div><small>การจอง</small><b>${n(c.bookings)}</b></div><div><small>ไม่มารับรถ</small><b class="${c.noShows ? 'cn-bad' : ''}">${n(c.noShows)}</b></div>
      <div><small>ยกเลิก</small><b>${n(c.cancelled)}</b></div><div><small>ยอดใช้จ่าย</small><b>${satang(c.spent)}</b></div></div>
    <section><h3 class="cn-draft__h">การจองล่าสุด${c.bookings > bookings.length ? ` <small>(${bookings.length} จาก ${n(c.bookings)})</small>` : ''}</h3>
      ${bookings.length ? `<ul class="cn-lines">${bookings.map(bookingRow).join('')}</ul>` : '<p class="cn-muted">ยังไม่เคยจอง</p>'}</section>
    ${shopSignIn ? shopSignInHTML(shopSignIn) : ''}
    ${complaints.length ? `<section><h3 class="cn-draft__h">เรื่องร้องเรียน</h3><ul class="cn-lines">${complaints.map(caseRow).join('')}</ul></section>` : ''}
    <section><h3 class="cn-draft__h">บันทึกทีมงาน <small>(ลูกค้าไม่เห็น)</small></h3>
      <form class="cn-cust__note" data-note><textarea class="gk-input" name="body" rows="2" maxlength="1000" required placeholder="เช่น โทรคุยแล้ว ลูกค้าแจ้งว่าเที่ยวบินเลื่อน"></textarea>${C.btn('บันทึก', { size: 'sm', type: 'submit' })}</form>
      <ul class="cn-tl" data-notes>${notes.map(noteRow).join('')}${lifted.map((k) => `<li><span><b>${esc(k.liftedBy || 'ทีมงาน')}</b> ปลดบล็อก: ${esc(k.liftReason)}<small>${when(k.liftedAt)} · เคยบล็อกเพราะ ${esc(k.reason)}</small></span></li>`).join('')}</ul></section>
  </div>`;
};

export function openCustomer(id, changed) {
  drawer({
    title: 'ลูกค้า',
    body: C.raw('<p class="cn-muted">กำลังโหลด…</p>'),
    foot: C.raw('<div class="cn-cust__foot" data-foot></div>'),
    onMount(box) {
      const body = box.querySelector('.gk-drawer__body') || box;
      const title = box.querySelector('.gk-drawer__title h3');
      const foot = box.querySelector('[data-foot]');
      const load = async () => {
        let r;
        try { r = await adm(`/customers/${id}`); } catch (e) { body.innerHTML = `<p class="cn-muted">${problem(e)}</p>`; return; }
        const c = r.customer, blocked = r.blocks.some((k) => !k.liftedAt);
        if (title) title.innerHTML = `<span class="cn-person">${avatar(nameOf(c))}<span>${esc(nameOf(c))} ${flag(c.countryCode)}</span></span>`;
        body.innerHTML = customerHTML(r);
        foot.innerHTML = `${c.email ? `<a class="gk-btn gk-btn--sm" href="mailto:${esc(c.email)}">${icon('mail')}<span>ส่งอีเมล</span></a>` : ''}
          ${blocked ? C.btn('ปลดบล็อก', { icon: 'check', variant: 'primary', size: 'sm', attrs: 'data-unblock' }) : C.btn('บล็อกการจอง', { icon: 'lock', variant: 'danger', size: 'sm', attrs: 'data-block' })}`;
        body.querySelector('[data-note]').addEventListener('submit', async (e) => {
          e.preventDefault();
          const text = e.currentTarget.body.value.trim();
          if (!text) return;
          try {
            await adm(`/customers/${id}/notes`, { method: 'POST', body: { body: text } });
            toast('บันทึกแล้ว', { tone: 'good', icon: 'check' });
            load();
          } catch (err) { toast(problem(err), { tone: 'bad' }); }
        });
        body.querySelector('[data-shop-reset]')?.addEventListener('click', async () => {
          const why = await askReason({ title: `ล้างวิธีเข้าเว็บร้านของ ${nameOf(c)}`, ok: 'ล้างให้ตั้งใหม่', danger: true,
            body: 'ใช้เมื่อเจ้าของบัญชีไม่เหลือทั้งมือถือและรหัสสำรอง ตรวจให้แน่ใจก่อนว่าเป็นเจ้าของบัญชีจริง หลังล้าง คนที่เข้าอีเมลของบัญชีนี้ได้จะตั้งวิธีเข้าเว็บร้านใหม่ได้ ระบบจะออกจากเว็บร้านทุกเครื่องและส่งอีเมลแจ้งเจ้าของบัญชี',
            placeholder: 'เช่น โทรกลับเบอร์ร้านและตรวจบัตรประชาชนแล้ว มือถือหาย', label: 'เหตุผลและวิธีที่ตรวจตัวตน (บันทึกในประวัติการแก้ไข)' });
          if (!why) return;
          try { await adm(`/customers/${id}/shop-sign-in/reset`, { method: 'POST', body: { reason: why } }); toast('ล้างแล้ว และส่งอีเมลแจ้งเจ้าของบัญชีแล้ว', { tone: 'good', icon: 'check' }); load(); } catch (err) { toast(problem(err), { tone: 'bad' }); }
        });
        foot.querySelector('[data-block]')?.addEventListener('click', async () => {
          const why = await askReason({ title: `บล็อก ${nameOf(c)}`, ok: 'บล็อก', danger: true,
            body: 'ลูกค้าจะจองใหม่ไม่ได้ทั้งเว็บจนกว่าจะปลดบล็อก การจองที่มีอยู่ยังอยู่ตามปกติ ลูกค้าไม่เห็นเหตุผลนี้',
            placeholder: 'เช่น ไม่มารับรถ 3 ครั้งใน 60 วัน', label: 'เหตุผล (ทีมงานเห็น บันทึกในประวัติการแก้ไข)' });
          if (!why) return;
          try { await adm(`/customers/${id}/block`, { method: 'POST', body: { reason: why } }); toast('บล็อกแล้ว', { icon: 'lock' }); load(); changed?.(); } catch (err) { toast(problem(err), { tone: 'bad' }); }
        });
        foot.querySelector('[data-unblock]')?.addEventListener('click', async () => {
          const why = await askReason({ title: `ปลดบล็อก ${nameOf(c)}`, ok: 'ปลดบล็อก', body: 'ลูกค้าจะจองได้อีกครั้งทันที', placeholder: 'เช่น ลูกค้าอธิบายแล้ว ให้โอกาสอีกครั้ง' });
          if (!why) return;
          try { await adm(`/customers/${id}/unblock`, { method: 'POST', body: { reason: why } }); toast('ปลดบล็อกแล้ว', { tone: 'good', icon: 'check' }); load(); changed?.(); } catch (err) { toast(problem(err), { tone: 'bad' }); }
        });
      };
      load();
    },
  });
}
