/* หลังบ้าน › เรื่องร้องเรียน (0055, server/admin/customers.js, docs/CONTENT-AUDIT.md A3): a complaint about a booking (the
   deposit, damage, a shop with no bike, an extra charge), raised by the traveller or the shop and opened here by the team.
   Like an inbox: the list on the left, the whole case on the right, with the booking's hand-over and return record as its
   evidence, its timeline, messages to either side by email, and the outcome. When the page is narrow, a case opens in a
   drawer (a bottom sheet on phones). An outcome is recorded only: money goes back on คืนเงินและโอนให้ร้าน. */
import * as C from '@gecko-ui-kit/components';
import { drawer, modal, toast, lightbox } from '@gecko-ui-kit/overlays';
import * as M from '@gecko-ui-kit/motion';
import { adm, satang, when, day, problem, pager, who, askReason } from '../lib.js';
import { esc, icon } from '../../../ui.js';
import { flag, avatar, openCustomer } from './customers.js';
import { choicesOf, choiceOf, choiceName, choiceDetail } from '../../../data/choices.js';

const FILTERS = [['open', 'เปิดอยู่'], ['mine', 'ของฉัน'], ['unassigned', 'ยังไม่มีคนรับ'], ['closed', 'ปิดแล้ว']];
export const STATUS = { new: ['เปิดใหม่', 'accent'], in_review: ['กำลังดู', 'warn'], waiting_shop: ['รอร้านตอบ', ''], waiting_customer: ['รอลูกค้าตอบ', ''], closed: ['ปิดแล้ว', 'good'] };
/* kinds and outcomes: catalog.choices 'case_kind' / 'case_outcome' (0062, หลังบ้าน › รายการตัวเลือก) */
const KIND = new Proxy({}, { get: (_, k) => choiceName('case_kind', k) });
const OUTCOME = new Proxy({}, { get: (_, k) => (choiceOf('case_outcome', k) ? [choiceName('case_outcome', k), choiceDetail('case_outcome', k)] : undefined) });
const WITH_AMOUNT = ['partial_refund', 'full_refund', 'customer_pays'];
const RAISED = { customer: 'ลูกค้า', shop: 'ร้าน' };
const FUEL = ['หมด', '1/4', '1/2', '3/4', 'เต็ม'];
const DEPOSIT = { cash: 'เงินสด', transfer: 'โอน', passport: 'ยึดพาสปอร์ต', none: 'ไม่เก็บ' };
const SIDE = { front: 'หน้า', back: 'หลัง', left: 'ซ้าย', right: 'ขวา' };
const tagOf = (k) => C.tag(...(STATUS[k] || [k, '']));
const n = (x) => Number(x || 0).toLocaleString('th-TH');
const km = (x) => (x == null ? '—' : `${n(x)} กม.`);
const ago = (d) => {
  const h = (Date.now() - new Date(d)) / 36e5;
  return h < 1 ? 'เมื่อสักครู่' : h < 24 ? `${Math.floor(h)} ชม.` : `${Math.floor(h / 24)} วัน`;
};
const dueText = (x) => (x.status === 'closed' ? `ปิด ${day(x.closedAt)}` : new Date(x.dueAt) < new Date() ? `<b class="cn-bad">เกินกำหนด ${day(x.dueAt)}</b>` : `ครบกำหนด ${day(x.dueAt)}`);

const itemHTML = (x, on) => `<li><button type="button" class="cn-case__item${on ? ' is-on' : ''}" data-ref="${esc(x.refNo)}" aria-current="${on}">
  ${avatar(x.customer)}<b>${esc(x.title)}</b><small class="cn-case__age">${x.status === 'closed' ? day(x.closedAt) : ago(x.createdAt)}</small>
  <small class="cn-case__meta">${esc(x.refNo)} · ${esc(x.customer || '—')} · ${esc(x.shop)}${x.amount != null ? ` · ${satang(x.amount)}` : ''}</small>
  <span class="cn-case__tag">${tagOf(x.status)}</span>
  <small class="cn-case__due">${x.assignee ? esc(x.assignee) : '<span class="cn-bad">ยังไม่มีคนรับ</span>'} · ${dueText(x)}</small></button></li>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'เรื่องร้องเรียน', sub: 'มัดจำ ความเสียหาย ร้านไม่มีรถ ค่าใช้จ่ายเพิ่ม ผูกกับการจองและบันทึกส่งมอบ ทีมงานรับเรื่อง ตัดสิน และบันทึกผล',
    actions: C.btn('เปิดเรื่องใหม่', { icon: 'plus', variant: 'primary', attrs: 'data-new-case' }) }),
  headMount: (el) => el.querySelector('[data-new-case]')?.addEventListener('click', (e) => openNew(e.currentTarget)),
  body: () => `<div class="cn-cases">
    <div class="gk-kpis" data-kpis>${C.kpi('เรื่องเปิดอยู่', '…')}${C.kpi('เกินกำหนดตอบ', '…')}${C.kpi('ปิดใน 30 วัน', '…')}${C.kpi('ตัดสินคืนลูกค้า', '…')}</div>
    <div class="gk-card cn-cases__split">
      <aside class="cn-cases__list">
        <div class="cn-cases__tools"><form class="cn-cust__search" role="search"><input class="gk-input" type="search" name="q" placeholder="ค้นเลขเรื่อง เลขการจอง ลูกค้า หรือร้าน" aria-label="ค้นหาเรื่องร้องเรียน"></form>
          <div data-filters>${C.chips(FILTERS, 'open', { name: 'filter' })}</div></div>
        <ul class="cn-cases__items" data-list><li class="cn-muted cn-cases__empty">กำลังโหลด…</li></ul>
        <button type="button" class="gk-btn gk-btn--sm cn-cases__more" data-more hidden>ดูเพิ่ม</button>
      </aside>
      <section class="cn-cases__detail" data-detail aria-live="polite"></section>
    </div></div>`,
  mount(el, sub, app) {
    let q = '', filter = 'open', current = null;
    const list = el.querySelector('[data-list]'), detail = el.querySelector('[data-detail]'), split = el.querySelector('.cn-cases__split'), kpis = el.querySelector('[data-kpis]');
    const wide = () => split.clientWidth >= 860;
    const mark = () => list.querySelectorAll('[data-ref]').forEach((b) => { const on = b.dataset.ref === current; b.classList.toggle('is-on', on); b.setAttribute('aria-current', on); });
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => {
        const r = await adm(`/complaints?q=${encodeURIComponent(q)}&filter=${filter}&offset=${offset}&limit=30`);
        if (r.kpi) {
          const k = r.kpi;
          kpis.innerHTML = C.kpi('เรื่องเปิดอยู่', n(k.open), k.unassigned ? `${n(k.unassigned)} เรื่องยังไม่มีคนรับ` : `ของฉัน ${n(k.mine)} เรื่อง`, k.unassigned ? 'cn-kpi--warn' : '')
            + C.kpi('เกินกำหนดตอบ', n(k.overdue), `ตอบภายใน ${k.dueDays ?? 2} วัน`, k.overdue ? 'cn-kpi--bad' : '')
            + C.kpi('ปิดใน 30 วัน', n(k.closed30), k.closed30 ? (k.days30 < 1 ? 'เฉลี่ยไม่ถึงวัน' : `เฉลี่ย ${k.days30.toFixed(1)} วัน`) : '')
            + C.kpi('ตัดสินคืนลูกค้า', satang(k.refunded30), '30 วันล่าสุด');
        }
        return { rows: r.complaints, total: r.total };
      },
      draw: (rows) => {
        list.innerHTML = rows.length ? rows.map((x) => itemHTML(x, x.refNo === current)).join('')
          : `<li class="cn-cases__empty">${C.empty('check', filter === 'closed' ? 'ยังไม่มีเรื่องที่ปิด' : 'ไม่มีเรื่องค้าง', q ? 'ลองค้นด้วยเลขการจองหรืออีเมลลูกค้า' : '')}</li>`;
        /* the first case opens by itself on a wide page; the one being worked on stays open even when it leaves this list */
        if (wide() && !current && rows[0]) show(rows[0].refNo);
      },
      onError: () => { list.innerHTML = '<li class="cn-muted cn-cases__empty">โหลดเรื่องร้องเรียนไม่ได้ ลองใหม่อีกครั้ง</li>'; },
    });
    const refresh = () => p.load(true);
    const show = (ref) => {
      current = ref; mark();
      if (wide()) { if (!detail.firstElementChild) detail.innerHTML = '<p class="cn-muted">กำลังโหลด…</p>'; renderCase(detail, ref, { refresh, inline: true }); }
      else drawer({ title: ref, body: C.raw('<p class="cn-muted">กำลังโหลด…</p>'), onMount: (box) => renderCase(box.querySelector('.gk-drawer__body'), ref, { refresh, titleEl: box.querySelector('.gk-drawer__title h3') }) });
    };
    el.addEventListener('cn-case-opened', (e) => { current = e.detail; filter = 'open'; refresh(); });
    const form = el.querySelector('.cn-cust__search');
    form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); refresh(); });
    form.q.addEventListener('search', () => { q = form.q.value.trim(); refresh(); });
    C.bindChips(el.querySelector('[data-filters]'), (name, v) => { filter = v; refresh(); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-ref]'); if (b) show(b.dataset.ref); });
    /* the page grew wide enough for the side-by-side view (the sidebar folded, the window widened): fill the right side */
    new ResizeObserver(() => {
      if (wide() && !detail.firstElementChild && (current || p.rows[0])) show(current || p.rows[0].refNo);
    }).observe(split);
    pageEl = el;
    refresh();
  },
};
let pageEl = null;

/* ---------- one case ---------- */
let photoUrls = [];
const freePhotos = () => { photoUrls.forEach((u) => URL.revokeObjectURL(u)); photoUrls = []; };

const stageHTML = (h, stage, photos) => {
  const out = stage === 'out';
  if (!h || (!out && !h.inAt)) return `<section class="cn-ev"><b>${out ? 'ส่งมอบ' : 'รับคืน'}</b><span class="cn-muted">${out ? 'การจองนี้ไม่มีบันทึกส่งมอบ' : h?.closedAt ? `ทีมงานกดคืนรถแทนร้าน ${when(h.closedAt)} · ไม่ได้บันทึกเลขไมล์ น้ำมัน และมัดจำ` : 'ยังไม่ได้รับรถคืน'}</span></section>`;
  const bikes = h.bikes.map((b) => out
    ? `<span>${esc(b.plate || b.model || `คันที่ ${b.slot + 1}`)} · ไมล์ ${km(b.outKm)} · น้ำมัน ${FUEL[b.outFuel] ?? '—'}${b.outMarks ? `<br><small>รอยเดิม: “${esc(b.outMarks)}”</small>` : ''}</span>`
    : `<span>${esc(b.plate || b.model || `คันที่ ${b.slot + 1}`)} · ไมล์ ${km(b.inKm)} · น้ำมัน ${FUEL[b.inFuel] ?? '—'}${b.inDamage ? `<br><small class="cn-bad">ความเสียหาย: ${esc(b.inDamage)}</small>` : ''}</span>`).join('');
  const charges = out ? `<span class="cn-muted">${Number(h.depositAmount) > 0 ? `มัดจำ${DEPOSIT[h.depositMethod] || ''} ${satang(h.depositAmount)}` : h.depositMethod === 'passport' ? `มัดจำ${DEPOSIT.passport || ''}` : 'ไม่เก็บมัดจำ'}</span>`
    : `<span class="cn-muted">${Number(h.depositAmount) > 0 ? `คืนมัดจำ ${satang(h.depositReturned)}` : 'ไม่มีมัดจำ'}${[h.damageCharge && `ค่าเสียหาย ${satang(h.damageCharge)}`, h.fuelCharge && `ค่าน้ำมัน ${satang(h.fuelCharge)}`, h.lateCharge && `คืนช้า ${satang(h.lateCharge)}`].filter(Boolean).map((t) => ` · ${t}`).join('')}</span>
       ${h.returnNote ? `<small>“${esc(h.returnNote)}”</small>` : ''}`;
  const mine = photos.filter((x) => x.stage === stage);
  return `<section class="cn-ev"><b>${out ? 'ส่งมอบ' : 'รับคืน'} ${when(out ? h.outAt : h.inAt)}</b>${bikes}${charges}
    ${mine.length ? `<div class="cn-ev__photos">${mine.map((x) => `<button type="button" class="cn-ev__photo" data-photo="${esc(x.id)}" aria-label="รูป${SIDE[x.side] || ''} คันที่ ${x.slot + 1}"><span class="cn-muted">${SIDE[x.side] || ''}</span></button>`).join('')}</div>` : `<small class="cn-muted">ไม่มีรูป${out ? '' : 'ตอนรับคืน'}</small>`}</section>`;
};

const eventHTML = (e, staff) => {
  const name = (id) => staff.find((s) => s.id === id)?.name || 'ไม่มีคนรับ';
  const text = {
    opened: () => `เปิดเรื่อง${e.after?.raisedBy ? `แทน${RAISED[e.after.raisedBy]}` : ''}`,
    note: () => `บันทึก: ${esc(e.body)}`,
    message: () => `ส่งถึง${e.audience === 'shop' ? 'ร้าน' : 'ลูกค้า'}: “${esc(e.body)}”`,
    status: () => `เปลี่ยนสถานะเป็น ${STATUS[e.after?.status]?.[0] || esc(e.after?.status)}`,
    assign: () => `มอบให้ ${esc(name(e.after?.assigneeId))}`,
    closed: () => `ปิดเรื่อง: <b>${OUTCOME[e.after?.outcome]?.[0] || ''}</b>${e.after?.amount != null ? ` ${satang(e.after.amount)}` : ''} · ${esc(e.body)}`,
    reopened: () => `เปิดเรื่องอีกครั้ง: ${esc(e.body)}`,
  }[e.kind]?.() || esc(e.kind);
  return `<li class="${e.kind === 'message' ? 'is-out' : ''}"><span><b>${esc(e.author || 'ระบบ')}</b> ${text}<small>${when(e.createdAt)}${e.kind === 'message' ? ' · ส่งอีเมลแล้ว' : ''}</small></span></li>`;
};

const caseHTML = ({ complaint: x, handover: h, photos, events, staff }, inline) => {
  const open = x.status !== 'closed';
  const others = x.otherCases ? ` · <span class="cn-bad">มีเรื่องอื่นอีก ${x.otherCases}</span>` : '';
  return `<div class="cn-case">
    <header class="cn-case__head"><div>
      <p class="cn-muted">${esc(x.refNo)} · ${KIND[x.kind]} · เปิดแทน${RAISED[x.raisedBy]} · ${when(x.createdAt)}</p>
      ${inline ? `<h2 class="cn-case__title">${esc(x.title)}${x.amount != null ? ` ${satang(x.amount)}` : ''}</h2>` : `<p class="cn-case__title">${x.amount != null ? `ยอดที่โต้แย้ง ${satang(x.amount)}` : ''}</p>`}
      <p class="cn-muted"><button type="button" class="cn-linkbtn" data-customer="${esc(x.customerId)}">${esc(x.customer || 'ลูกค้า')} ${flag(x.countryCode)}</button>${others} · ${esc(x.shop)}${x.shopPhone ? ` <a href="tel:${esc(x.shopPhone)}">${esc(x.shopPhone)}</a>` : ''} · การจอง <b>${esc(x.bookingRef)}</b> · ${day(x.pickAt)}–${day(x.returnAt)}</p>
    </div></header>
    <div class="cn-case__controls">${open ? '' : tagOf(x.status)}
      ${open ? `<label class="cn-case__ctl"><span>สถานะ</span><select class="gk-input gk-input--sm" data-status>${['in_review', 'waiting_shop', 'waiting_customer'].map((s) => `<option value="${s}"${s === x.status ? ' selected' : ''}>${STATUS[s][0]}</option>`).join('')}${x.status === 'new' ? '<option value="new" selected disabled>เปิดใหม่</option>' : ''}</select></label>
      <label class="cn-case__ctl"><span>ผู้รับผิดชอบ</span><select class="gk-input gk-input--sm" data-assignee><option value="">ยังไม่มีคนรับ</option>${staff.map((s) => `<option value="${esc(s.id)}"${s.id === x.assigneeId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      ${x.assigneeId !== who.user?.id ? C.btn('รับเรื่องนี้', { size: 'sm', attrs: 'data-take' }) : ''}
      <span class="cn-muted">${dueText(x)}</span>` : `<span class="cn-muted">ผู้รับผิดชอบ ${esc(x.assignee || '—')}</span>`}</div>
    <blockquote class="cn-case__quote">${esc(x.detail)}</blockquote>
    <div class="cn-case__ev">${stageHTML(h, 'out', photos)}${stageHTML(h, 'in', photos)}</div>
    <section><h3 class="cn-draft__h">ความเคลื่อนไหว</h3>
      <form class="cn-case__reply" data-reply><textarea class="gk-input" name="body" rows="2" maxlength="2000" required placeholder="ตอบหรือเพิ่มบันทึก"></textarea>
        <div class="cn-case__replybar"><select class="gk-input gk-input--sm" name="audience" aria-label="ส่งถึง"><option value="team">บันทึกภายใน (ทีมงานเท่านั้น)</option><option value="customer">ส่งถึงลูกค้า (อีเมล)</option><option value="shop">ส่งถึงร้าน (อีเมล)</option></select>
        ${C.btn('ส่ง', { size: 'sm', icon: 'send', type: 'submit' })}</div></form>
      <ul class="cn-tl">${events.map((e) => eventHTML(e, staff)).join('')}</ul></section>
    ${open ? `<form class="cn-case__decide" data-decide><b>ผลสรุป</b>
      <div class="cn-opts" role="radiogroup" aria-label="ผลสรุป">${choicesOf('case_outcome').map(({ code: k, nameTh: t, detailTh: s }) => `<label class="cn-opt"><input type="radio" name="outcome" value="${k}" required><b>${t}</b><small>${s}</small></label>`).join('')}</div>
      <label class="gk-field" data-amount hidden><span>ยอด (บาท)</span><input class="gk-input" type="number" name="amount" min="0" max="1000000" step="1" inputmode="numeric"></label>
      <label class="gk-field"><span>เหตุผล (ส่งถึงลูกค้าและร้านในอีเมลปิดเรื่อง)</span><textarea class="gk-input" name="note" rows="2" minlength="5" maxlength="500" required placeholder="เช่น รูปแยกรอยเดิมกับรอยใหม่ไม่ชัด แบ่งกันคนละครึ่ง"></textarea></label>
      <p class="cn-muted cn-case__hint">${icon('info')}<span>บันทึกผลอย่างเดียว เงินคืนทำที่หน้า “คืนเงินและโอนให้ร้าน” ตามขั้นตอนการเงินเดิม</span></p>
      <div class="cn-case__btns">${C.btn('ปิดเรื่องพร้อมผลนี้', { variant: 'primary', icon: 'check', size: 'sm', type: 'submit' })}</div></form>`
    : `<div class="cn-case__closed"><p class="cn-alert cn-alert--good">${icon('check')}<span><b>ปิดเรื่อง ${day(x.closedAt)}: ${OUTCOME[x.outcome]?.[0] || ''}${x.outcomeAmount != null ? ` ${satang(x.outcomeAmount)}` : ''}</b><br>${esc(x.outcomeNote || '')}</span></p>
      <div class="cn-case__btns">${C.btn('เปิดเรื่องอีกครั้ง', { size: 'sm', icon: 'refresh', attrs: 'data-reopen' })}</div></div>`}
  </div>`;
};

/* one complaint in a drawer (a sheet on phones), from elsewhere in the back office, e.g. the shop page */
export const openCase = (ref, refresh) => drawer({ title: ref, body: C.raw('<p class="cn-muted">กำลังโหลด…</p>'),
  onMount: (box) => renderCase(box.querySelector('.gk-drawer__body'), ref, { refresh, titleEl: box.querySelector('.gk-drawer__title h3') }) });
async function renderCase(box, ref, { refresh, inline = false, titleEl } = {}) {
  if (!box) return;
  let r;
  try { r = await adm(`/complaints/${encodeURIComponent(ref)}`); } catch (e) { box.innerHTML = `<p class="cn-muted">${problem(e)}</p>`; return; }
  const x = r.complaint;
  freePhotos();
  box.innerHTML = caseHTML(r, inline);
  if (titleEl) titleEl.textContent = `${x.title}`;
  const again = () => { renderCase(box, ref, { refresh, inline, titleEl }); refresh?.(); };
  const fail = (e) => toast(problem(e), { tone: 'bad' });
  const put = async (change) => {
    try { await adm(`/complaints/${encodeURIComponent(ref)}`, { method: 'PUT', body: { ...change, rowVersion: x.rowVersion } }); again(); } catch (e) { fail(e); again(); }
  };

  /* the hand-over photos: private, fetched with the team's session, shown from blob: addresses */
  const shots = [];
  box.querySelectorAll('[data-photo]').forEach(async (b) => {
    try {
      const res = await fetch(`/api/admin/complaints/${encodeURIComponent(ref)}/photos/${b.dataset.photo}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('photo');
      const url = URL.createObjectURL(await res.blob());
      photoUrls.push(url);
      b.style.backgroundImage = `url("${url}")`;
      b.classList.add('is-loaded');
      shots.push({ id: b.dataset.photo, url, label: b.getAttribute('aria-label') });
    } catch { b.classList.add('is-missing'); }
  });
  box.querySelectorAll('[data-photo]').forEach((b) => b.addEventListener('click', () => {
    const items = [...box.querySelectorAll('[data-photo].is-loaded')].map((p) => shots.find((s) => s.id === p.dataset.photo)).filter(Boolean);
    const at = items.findIndex((s) => s.id === b.dataset.photo);
    if (at >= 0) lightbox(items.map((s) => ({ src: s.url, alt: s.label, caption: `${x.refNo} · ${s.label}`, from: b })), { start: at });
  }));

  box.querySelector('[data-customer]')?.addEventListener('click', () => openCustomer(x.customerId));
  box.querySelector('[data-status]')?.addEventListener('change', (e) => put({ status: e.target.value }));
  box.querySelector('[data-assignee]')?.addEventListener('change', (e) => put({ assigneeId: e.target.value || null }));
  box.querySelector('[data-take]')?.addEventListener('click', () => put({ assigneeId: who.user?.id }));

  const reply = box.querySelector('[data-reply]');
  reply.addEventListener('submit', async (e) => {
    e.preventDefault();
    const audience = reply.audience.value, body = reply.body.value.trim();
    if (!body) return;
    try {
      await adm(`/complaints/${encodeURIComponent(ref)}/events`, { method: 'POST', body: { kind: audience === 'team' ? 'note' : 'message', audience, body } });
      toast(audience === 'team' ? 'บันทึกแล้ว' : `ส่งอีเมลถึง${audience === 'shop' ? 'ร้าน' : 'ลูกค้า'}แล้ว`, { tone: 'good', icon: audience === 'team' ? 'check' : 'mail' });
      again();
    } catch (err) { fail(err); }
  });

  const decide = box.querySelector('[data-decide]');
  if (decide) {
    const amountBox = decide.querySelector('[data-amount]'), amount = decide.amount;
    decide.addEventListener('change', (e) => {
      if (e.target.name !== 'outcome') return;
      const k = e.target.value, need = WITH_AMOUNT.includes(k);
      amountBox.hidden = !need; amount.required = need;
      decide.querySelectorAll('.cn-opt').forEach((o) => o.classList.toggle('is-on', o.querySelector('input').checked));
      if (need && !amount.value && x.amount != null) amount.value = Math.round((k === 'partial_refund' ? x.amount / 2 : x.amount) / 100);
    });
    decide.addEventListener('submit', async (e) => {
      e.preventDefault();
      const outcome = decide.outcome.value;
      if (!outcome) { M.shake(decide.querySelector('.cn-opts')); return; }
      const need = WITH_AMOUNT.includes(outcome);
      try {
        await adm(`/complaints/${encodeURIComponent(ref)}/close`, { method: 'POST', body: { outcome, outcomeAmount: need ? Math.round(Number(amount.value) * 100) : null, outcomeNote: decide.note.value.trim() } });
        toast('ปิดเรื่องแล้ว ส่งอีเมลถึงลูกค้าและร้านแล้ว', { tone: 'good', icon: 'check' });
        again();
      } catch (err) { M.shake(decide); fail(err); }
    });
  }
  box.querySelector('[data-reopen]')?.addEventListener('click', async () => {
    const why = await askReason({ title: `เปิดเรื่อง ${x.refNo} อีกครั้ง`, ok: 'เปิดอีกครั้ง', placeholder: 'เช่น ร้านส่งรูปใหม่มา' });
    if (!why) return;
    try { await adm(`/complaints/${encodeURIComponent(ref)}/reopen`, { method: 'POST', body: { reason: why } }); again(); } catch (err) { fail(err); }
  });
}

/* ---------- open a case for someone who called, emailed or wrote on LINE ---------- */
function openNew(anchor) {
  modal({
    title: 'เปิดเรื่องร้องเรียน',
    sub: 'เปิดแทนลูกค้าหรือร้านที่ติดต่อมาทางโทรศัพท์ อีเมล หรือแชต เรื่องจะอยู่ในชื่อคุณ',
    anchor,
    body: C.raw(`<form class="cn-newcase" data-form novalidate>
      <label class="gk-field"><span>เลขการจอง</span><input class="gk-input" name="bookingRef" required pattern="\\d{4}\\.\\d{3}\\.\\d{3}" placeholder="เช่น 1903.757.952" inputmode="decimal" autocomplete="off"></label>
      <div class="gk-field"><span>ใครแจ้ง</span>${C.seg('raisedBy', [['customer', 'ลูกค้า'], ['shop', 'ร้าน']], 'customer', { size: 'sm' })}</div>
      <label class="gk-field"><span>เรื่อง</span><select class="gk-input" name="kind">${choicesOf('case_kind').map(({ code: k, nameTh: v }) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></label>
      <label class="gk-field"><span>หัวเรื่อง</span><input class="gk-input" name="title" required minlength="3" maxlength="120" placeholder="เช่น หักมัดจำค่ารอยขีดข่วน"></label>
      <label class="gk-field"><span>สิ่งที่ผู้แจ้งเล่า</span><textarea class="gk-input" name="detail" rows="4" required minlength="5" maxlength="2000"></textarea></label>
      <label class="gk-field"><span>ยอดที่โต้แย้ง (บาท ไม่บังคับ)</span><input class="gk-input" type="number" name="amount" min="0" max="1000000" step="1" inputmode="numeric"></label>
      <p class="cn-muted" data-err role="alert"></p></form>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('เปิดเรื่อง', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount(box, close) {
      const f = box.querySelector('[data-form]'), err = box.querySelector('[data-err]');
      let raisedBy = 'customer';
      C.bindSeg(f, (k, v) => { raisedBy = v; });
      const go = async () => {
        if (!f.checkValidity()) { f.reportValidity(); M.shake(f); return; }
        const amount = f.amount.value === '' ? null : Math.round(Number(f.amount.value) * 100);
        try {
          const r = await adm('/complaints', { method: 'POST', body: { bookingRef: f.bookingRef.value.trim(), raisedBy, kind: f.kind.value, title: f.title.value.trim(), detail: f.detail.value.trim(), amount } });
          close();
          toast(`เปิดเรื่อง ${r.complaint.refNo} แล้ว`, { tone: 'good', icon: 'check' });
          pageEl?.dispatchEvent(new CustomEvent('cn-case-opened', { detail: r.complaint.refNo }));
        } catch (e) {
          err.textContent = e.code === 'booking_not_found' ? 'ไม่พบการจองนี้ ตรวจเลขการจองอีกครั้ง' : problem(e);
          M.shake(f);
        }
      };
      box.querySelector('[data-ok]').addEventListener('click', go);
      f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
    },
  });
}
