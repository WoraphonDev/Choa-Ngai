/* หลังบ้าน › เงินที่ต้องคืน (server/admin/refunds.js): how much is owed back, what of it cannot go by itself, with why and since when, and what a person may do about it
   (money-acts.js); what is on its way; and all there is of one booking. For admins, as the other pages about money. */
import * as C from '@gecko-ui-kit/components';
import { adm, problem, satang, when } from '../lib.js';
import { VIEWS, countUnsaid, handTransfers, unsaid } from '../hand-transfers.js';
import { act, because, buttons, from, refLink } from '../money-acts.js';
import { valueName } from '../audit-words.js';
import { methodName } from '../../../data/money-words.js';
import { esc, icon } from '../../../ui.js';

export const REASONS = {
  stopped: ['หยุดเงินออก', 'ปุ่มคืนเงินในค่าตั้งค่ากลางปิดอยู่ เปิดแล้วระบบส่งต่อเอง', 'warn'],
  over_cap: ['เกินเพดานของวัน', 'รอเจ้าของ หรือ admin ครบ 2 คน ขึ้นวันใหม่ไม่ส่งเอง', 'warn'],
  paused: ['พักการส่ง', 'ผู้ให้บริการไม่รับหลายรายการติดกัน อาจเป็นเพราะยอดคงเหลือไม่พอ ระบบจะลองใหม่เอง', 'warn'],
  no_answer: ['ส่งแล้วยังไม่ได้คำตอบ', 'ลองมาแล้วอย่างน้อย 3 ครั้ง อาจเป็นเพราะยอดคงเหลือไม่พอ ระบบยังลองต่อ', 'warn'],
  unknown: ['ไม่รู้ผล', 'เกิน 11 ชั่วโมงแล้ว ระบบไม่ส่งซ้ำ ตรวจกับผู้ให้บริการว่าคืนไปแล้วหรือยัง', 'bad'],
  approval: ['รออนุมัติ', 'คนสั่งคืนแล้ว รอเจ้าของ หรือ admin ครบ 2 คน', 'warn'],
  failed_three: ['ไม่ผ่านครบ 3 ครั้ง', 'ผู้ให้บริการแจ้งว่าคืนไม่ผ่าน ระบบหยุดลองแล้ว', 'bad'],
  not_received: ['ไม่พบเงินก้อนนี้', 'ผู้ให้บริการไม่มีรายการจ่ายนี้ ระบบไม่คืนจนกว่าจะพบ ถ้าผู้ให้บริการยืนยันว่าไม่มี ปิดเรื่องได้', 'bad'],
  over_days: ['รอทีมงานโอนเอง', 'จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้', 'bad'],
  cannot: ['ผู้ให้บริการไม่ให้คืน', 'ถูกปฏิเสธครบ 3 ครั้ง อาจเป็นเพราะยอดคงเหลือไม่พอ ตรวจกับผู้ให้บริการก่อนโอนเอง', 'bad'],
  disputed: ['ลูกค้าโต้แย้งกับธนาคาร', 'หยุดไว้เพื่อไม่ให้จ่ายสองต่อ', 'bad'],
  mismatch: ['ผลไม่ตรงกับที่ส่ง', 'ยอดหรือเลขไม่ตรง หรือมีการคืนที่ไม่ได้มาจากระบบ', 'bad'],
  amount: ['ยอดไม่ตรง', 'เงินที่เข้าไม่เท่ากับยอดที่ต้องคืน ระบบจึงไม่ส่ง', 'bad'],
  review: ['เงินเข้ารอตรวจ', 'ยอดไม่ตรงหรือไม่รู้ว่าเป็นของการจองไหน ยังไม่ตัดสินว่าต้องคืน', 'bad'],
  late: ['ค้างนานผิดปกติ', 'ยังไม่จบเกินเวลาที่ควร ดูประวัติการแก้ไข', 'warn'],
  not_planned: ['ยังไม่ได้เตรียมส่ง', 'ระบบยังแตกรายการคืนไม่สำเร็จ ดูประวัติการแก้ไข', 'bad'],
  missing: ['ไม่มีรายการคืน', 'ต้องคืนแต่ไม่มีรายการที่จะส่ง แจ้งผู้พัฒนา', 'bad'],
};
const CLOSED = ['ปิดเรื่องแล้ว', 'ลูกค้าได้เงินคืนจากธนาคาร เราไม่คืนอีก', ''];
const NEVER = ['ปิดเรื่องแล้ว ไม่คืน', 'ผู้ให้บริการไม่เคยได้รับเงินก้อนนี้ ถ้าพบภายหลัง ระบบเปิดเรื่องเอง', ''];
const PRETEND = ['จ่ายจำลอง', 'ไม่มีเงินจริง จึงไม่มีอะไรให้คืน', ''];
const age = (d) => { const h = (Date.now() - new Date(d)) / 36e5; return `รอมา${h < 1 ? 'ไม่ถึง 1 ชม.' : h < 48 ? ` ${Math.floor(h)} ชม.` : ` ${Math.floor(h / 24)} วัน`}`; };

const whole = (t) => esc(t).replaceAll(' ', '\u00a0');   // on one line, on a phone too

/* where one on its way is */
const STEP = { planned: 'รอส่ง', ready: 'รอส่ง', sending: 'กำลังส่ง', sent: 'ผู้ให้บริการรับแล้ว รอผล' };
/* one that the team transfers itself: at which step it is (server/admin/transfers.js) */
const HAND = { account: 'รอลูกค้าใส่บัญชี', wait: 'ลูกค้าใส่บัญชีแล้ว รอครบ 24 ชั่วโมง', approve: 'รออนุมัติการโอน', transfer: 'อนุมัติครบแล้ว รอโอน', held: 'หยุดไว้ ต้องตรวจก่อน', no_booking: 'ไม่รู้ว่าเป็นของการจองไหน' };
const HEARD = { message: 'ผู้ให้บริการแจ้ง', books: 'เทียบยอดรายวัน', look: 'ตรวจก่อนส่งคืน' };
const labelOf = (x) => (x.state === 'pretend' ? PRETEND : x.state === 'closed' ? (x.neverCame ? NEVER : CLOSED) : x.state === 'done' ? [x.step === 'transferred' ? 'ทีมงานโอนคืนแล้ว' : 'คืนแล้ว', '', 'good'] : x.state === 'going' ? [STEP[x.step] ?? 'กำลังคืน', '', 'accent'] : x.hand && !['mismatch', 'disputed', 'not_received'].includes(x.reason) ? ['รอทีมงานโอนเอง', HAND[x.hand] ?? '', 'warn', true] : REASONS[x.reason] ?? ['ต้องให้คนตรวจ', '', 'bad']);

/* sent already when it was disputed: from when it can be decided, in place of a button that the server refuses */
const todo = (x) => (x.reason === 'disputed' && x.decideFrom && new Date(x.decideFrom) > Date.now() ? `<span class="cn-muted">ตัดสินได้${from(x.decideFrom)}</span>` : buttons(x));
const itemHTML = (x) => {
  const [label, why, tone, byHand] = labelOf(x), acts = byHand ? `<button type="button" class="gk-btn gk-btn--sm" data-tohand><span>ไปที่โอนเอง</span></button>` : todo(x);
  return `<li class="gk-card cn-adm__item" data-id="${esc(x.id)}">
    <div class="cn-adm__row"><span><b>${satang(x.amount)}</b> ${C.tag(label, tone)}<br>${x.ref ? `${refLink(x.ref)} <small class="cn-muted">${esc(x.shop ?? '')}</small>` : '<small class="cn-muted">ไม่รู้ว่าเป็นของการจองไหน</small>'}</span>
      <small class="cn-muted cn-mny__age">${['stuck', 'going'].includes(x.state) ? `${whole(age(x.since))}<br>` : ''}${whole(when(x.since))}</small></div>
    ${x.because ? `<p>${because(x.because)}</p>` : ''}${why ? `<p class="cn-muted">${esc(why)}</p>` : ''}
    ${x.reason === 'review' ? `<p class="cn-adm__note">${icon('info')}<span>${esc(valueName(x.why, 'outcome_reason') ?? 'ต้องให้คนตรวจ')}${x.asked != null ? ` · ขอเก็บ ${satang(x.asked)} เข้ามา ${satang(x.amount)}` : ''}<small>${[x.method && methodName(x.method), x.paidAt && when(x.paidAt)].filter(Boolean).join(' · ')}</small></span></p>` : ''}
    ${acts ? `<div class="cn-prev__acts">${acts}</div>` : ''}</li>`;
};
/* sent: the refunds of it that wait, decided here and not once more in the list */
const disputeHTML = (d, sent) => `<li class="gk-card cn-adm__item" data-id="${esc(d.id)}">
    <div class="cn-adm__row"><span><b>${satang(d.amount)}</b> ${C.tag('ลูกค้าโต้แย้ง', 'bad')}<br>${d.ref ? `${refLink(d.ref)} <small class="cn-muted">${esc(d.shop ?? '')}</small>` : '<small class="cn-muted">จับคู่กับเงินของเราไม่ได้ ตรวจกับผู้ให้บริการ</small>'}</span>
      <small class="cn-muted cn-mny__age">รู้เมื่อ<br>${whole(when(d.heardAt))}</small></div>
    <p>${d.payment == null ? '' : d.refunded ? `เราคืนไปแล้ว <b>${satang(d.refunded)}</b> จาก ${satang(d.payment)}` : d.going ? `กำลังคืน <b>${satang(d.going)}</b> จาก ${satang(d.payment)}` : `ยังไม่ได้คืน จากที่จ่ายมา ${satang(d.payment)}`}</p>
    <small class="cn-muted">${HEARD[d.heardBy]}${sent.some((i) => i.decideFrom) ? ' · ส่งคำขอคืนไปแล้ว ยังไม่รู้ผล ระบบถามให้อยู่' : sent.length ? ' · หยุดคืนไว้เพื่อไม่ให้จ่ายสองต่อ' : d.refundWaits ? ' · ค้นด้วยเลขการจองเพื่อตัดสินรายการคืน' : d.refunded ? ' · ส่งหลักฐานการคืนให้ผู้ให้บริการ ระบบไม่คืนเพิ่ม' : ''}</small>
    ${sent.map((i) => `<div class="cn-prev__acts">${sent.length > 1 ? `<span>${satang(i.amount)}</span>` : ''}${todo(i)}</div>`).join('')}${d.can.length && !sent.length ? `<div class="cn-prev__acts">${buttons(d)}</div>` : ''}</li>`;

/** how many more at a time, of any list about money (server/admin/refunds.js LIMIT) */
export const STEP_OF = 200, MOST = 5000;
/** what is not shown is said, with the way to it */
export const moreHTML = (n, what, how) => `<div class="cn-mny__more"><p class="cn-muted">ยังมีอีก ${n.toLocaleString('th-TH')} ${what} · ${how}</p>${C.btn('ดูต่อ', { size: 'sm', attrs: 'data-more' })}</div>`;

const tabOf = (route) => { const v = route?.query?.get('show'); return VIEWS[v] ? 'hand' : v === 'going' ? v : 'waiting'; };
const handTab = () => `โอนเอง${unsaid.left ? ` (รอบอกผล ${unsaid.left})` : ''}`;
const tabs = (on) => C.seg('show', [['waiting', 'ต้องให้คนทำ'], ['going', 'กำลังส่ง'], ['hand', handTab()]], on, { size: 'sm' });

export default {
  head: () => ({ eyebrow: 'การเงิน', title: 'เงินที่ต้องคืน', sub: 'ค่าจองที่ต้องคืนลูกค้า และรายการที่ต้องให้คนตัดสิน' }),
  body: (sub, app, route) => `<div class="cn-drafts"><div data-top></div>
    <div class="cn-prevbar cn-adm__bar"><form class="cn-adm__search" role="search"><input class="gk-input" type="search" name="q" inputmode="numeric" maxlength="20" value="${esc(route?.query?.get('q') || '')}" placeholder="หมายเลขการจอง เช่น 4495.577.808" aria-label="ค้นหาด้วยหมายเลขการจอง"></form>
      <div data-show>${tabs(tabOf(route))}</div></div>
    <div data-refunds aria-live="polite"><p class="cn-loading">กำลังโหลด…</p></div></div>`,
  mount(el, sub, app, route) {
    const top = el.querySelector('[data-top]'), out = el.querySelector('[data-refunds]'), form = el.querySelector('.cn-adm__search'); let open = true, q = route?.query?.get('q') || '', show = tabOf(route), d = null, turn = 0, size = STEP_OF, hand = null, view = VIEWS[route?.query?.get('show')] ?? 'now';
    const draw = () => {
      const t = d.totals, found = !!q.replace(/\D/g, '');
      top.innerHTML = `<div class="gk-kpis">${C.kpi('ต้องคืนทั้งหมด', satang(t.owed - t.closed))}${C.kpi('คืนแล้ว', satang(t.done))}${C.kpi('กำลังคืน', satang(t.going))}${C.kpi('ยังส่งไม่ได้', satang(t.stuck))}</div>
        ${d.sending ? '' : `<div class="cn-warnbox">${icon('alert')}<span><b>หยุดเงินออกอยู่</b> รายการที่ต้องคืนยังจดไว้ครบแต่ไม่ถูกส่ง · เปิดได้ที่ <a href="#/settings">ค่าตั้งค่ากลาง</a></span></div>`}`;
      el.querySelector('[data-show]').hidden = found;
      const withDispute = new Map(), left = new Map(d.items.map((i) => [i.id, i])); for (const x of d.disputes) withDispute.set(x.id, (x.sends ?? []).filter((id) => left.has(id)).map((id) => { const i = left.get(id); left.delete(id); return i; }));
      const list = show === 'going' && !found ? d.items : [...left.values()], yes = d.approvals, none = found ? ['search', 'ไม่พบเงินที่ต้องคืนของการจองนี้', 'ตรวจหมายเลขการจองอีกครั้ง หรือการจองนี้ไม่มีเงินที่ต้องคืน'] : show === 'going' ? ['check', 'ไม่มีรายการที่กำลังส่ง', ''] : ['check', 'ไม่มีเรื่องที่ต้องตัดสิน', ''];
      out.innerHTML = `${yes.count && !found && show === 'waiting' ? `<div class="gk-card cn-mny__yes"><span>รออนุมัติ <b>${yes.count.toLocaleString('th-TH')} รายการ</b> รวม <b>${satang(yes.total)}</b></span><a class="gk-btn gk-btn--sm gk-btn--primary" href="#/approvals"><span>ไปหน้ารออนุมัติ</span></a></div>` : ''}${d.disputes.length && (found || show === 'waiting') ? `<h2 class="cn-h3">ลูกค้าโต้แย้งกับธนาคาร</h2><ul class="cn-adm__list" data-kind="disputes">${d.disputes.map((x) => disputeHTML(x, withDispute.get(x.id))).join('')}</ul>${d.moreDisputes ? moreHTML(d.moreDisputes, 'เรื่องโต้แย้ง', 'แสดงที่รู้ล่าสุดก่อน') : ''}${list.length || !found ? '<h2 class="cn-h3">รายการคืน</h2>' : ''}` : ''}
        ${list.length ? `<ul class="cn-adm__list" data-kind="items">${list.map(itemHTML).join('')}</ul>` : found && d.disputes.length ? '' : C.empty(...none)}
        ${d.more ? moreHTML(d.more, 'รายการ', show === 'waiting' && !found ? 'แสดงที่ต้องตัดสินก่อน เรียงจากที่ค้างนานสุด' : 'แสดงที่ค้างนานสุดก่อน') : ''}${t.pretend && !found ? `<p class="cn-muted">ในยอดที่ต้องคืนทั้งหมดมีที่จ่ายจำลอง ${satang(t.pretend)} ไม่มีเงินจริง</p>` : ''}${t.closed && !found ? `<p class="cn-muted">ปิดเรื่องโดยไม่คืนแล้ว ${satang(t.closed)} ไม่นับในยอดที่ต้องคืน</p>` : ''}`;
    };
    const load = async (quiet = false) => {
      if (show === 'hand' && !q.replace(/\D/g, '')) { ++turn; if (hand) hand.load(quiet); else { top.innerHTML = ''; el.querySelector('[data-show]').hidden = false; hand = handTransfers(out, app, view); } return; }
      hand?.close(); hand = null; const n = ++turn; let r; try { r = await adm(`/refunds?q=${encodeURIComponent(q.replace(/[^\d. ]/g, ''))}&show=${show}&limit=${size}`); } catch (e) { if (open && n === turn && !quiet) out.innerHTML = C.empty('alert', 'โหลดรายการไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return; }
      if (open && n === turn) { d = r; draw(); }
    };
    const fresh = () => { size = STEP_OF; hand?.close(); hand = null; out.innerHTML = '<p class="cn-loading">กำลังโหลด…</p>'; load(); };
    form.addEventListener('submit', (e) => { e.preventDefault(); q = form.q.value.trim(); fresh(); }); form.q.addEventListener('search', () => { if (q !== form.q.value.trim()) { q = form.q.value.trim(); fresh(); } });
    C.bindSeg(el.querySelector('[data-show]'), (k, v) => { show = v; view = 'now'; history.replaceState(history.state, '', `#/refunds${v === 'waiting' ? '' : `?show=${v}`}`); fresh(); });
    out.addEventListener('click', async (e) => {
      if (e.target.closest('[data-again]')) { fresh(); return; }
      if (hand) return;
      if (e.target.closest('[data-tohand]')) { q = ''; form.q.value = ''; el.querySelector('[data-show]').hidden = false; el.querySelectorAll('[data-show] button')[2].click(); return; }
      const m = e.target.closest('[data-more]'); if (m) { m.disabled = true; size += STEP_OF; await load(); return; }
      const b = e.target.closest('[data-act]'); if (!b) return; const x = [...d.items, ...d.disputes].find((i) => i.id === b.dataset.id); if (x && await act(b.dataset.act, x)) load();
    });
    const onTab = () => { const b = el.querySelectorAll('[data-show] button')[2]; if (b) (b.querySelector('span') ?? b).textContent = handTab(); }; document.addEventListener('cn-unsaid', onTab); countUnsaid(app);
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('[role="dialog"]')) load(true); }, 30_000);
    return () => { open = false; hand?.close(); document.removeEventListener('cn-unsaid', onTab); clearInterval(timer); };
  },
};
