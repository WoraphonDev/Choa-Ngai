/* What a person does about money that waits for them (server/admin/money.js, approvals.js): the same boxes from "เงินที่ต้องคืน" and from a booking's page. The server
   decides whether it may be done, on the row as it is then; here it is only said what will happen, asked why, and sent once. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, askReason, problem, satang, when } from './lib.js';
import { valueName } from './audit-words.js';
import { methodName } from '../../data/money-words.js';
import { esc, icon } from '../../ui.js';

export const kv = (rows) => `<dl class="cn-kv">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
export const warn = (html, tone = '') => `<div class="cn-warnbox ${tone}">${icon('alert')}<span>${html}</span></div>`;
const WHY = { label: 'เหตุผล (อยู่ในประวัติการแก้ไข)' };
/** a button that cannot be pressed twice while it is at work */
const once = async (b, fn) => { if (b.disabled) return; b.disabled = true; b.classList.add('gk-is-busy'); try { await fn(); } finally { b.disabled = false; b.classList.remove('gk-is-busy'); } };
/** what became of it, in a word */
const said = (r) => toast(r?.status === 'needs_approval' ? 'ส่งไปรออนุมัติแล้ว' : r?.status === 'ready' ? 'อนุมัติครบแล้ว ระบบกำลังส่ง' : r?.status === 'closed' ? 'ปิดเรื่องแล้ว' : r?.status === 'cancelled' ? 'ถอนคำขอแล้ว' : 'บันทึกแล้ว', { icon: 'check' });
/** somebody has an account's number open to transfer this very refund, and has not said what came of it: that is said first, on the page of the team's own transfers */
export const answerFirstHTML = ({ by, at } = {}) => `${warn(`${by ? `<b>${esc(by)}</b> ` : 'มีคน'}เปิดเลขบัญชีไปโอนแล้ว${at ? `เมื่อ ${when(at)} น.` : ''} และยังไม่บอกผล`)}<p>เงินอาจออกจากธนาคารไปแล้ว บอกก่อนว่าโอนแล้ว โอนไม่สำเร็จ หรือยังไม่ได้โอน แล้วค่อยกลับมาทำรายการนี้</p>`;
export const answerFirst = (e) => modal({
  title: 'ต้องบอกผลการโอนก่อน', body: C.raw(answerFirstHTML(e.body)),
  foot: C.raw(`${C.btn('ปิด', { attrs: 'data-close' })}<a class="gk-btn gk-btn--primary" href="#/refunds?show=opened" data-close><span>ไปบอกผลการโอน</span></a>`),
});
const refused = (e) => (e.code === 'answer_first' ? answerFirst(e) : toast(problem(e), { warn: true }));
const send = async (path, body) => { try { const r = await adm(path, { method: 'POST', body }); said(r); return true; } catch (e) { refused(e); return false; } };

/** what it is given back for, in a word (pay.fee_refund_sends.reason) · '' when the team's own list of names has it, or nobody knows */
export const because = (code) => (code ? esc(code === 'cancelled' ? 'ยกเลิกการจอง' : valueName(code, 'outcome_reason') ?? '') : '');
/** a booking's number, that opens its page · beside: in another tab, from a box that is being filled in */
export const refLink = (ref, beside = false) => `<a href="#/bookings/${esc(ref)}" class="cn-mono cn-mny__ref"${beside ? ' target="_blank" rel="noopener"' : ''}>${esc(ref)}</a>`;
/** what is known of it, to decide by */
export const facts = (x) => kv([['ยอด', `<b>${satang(x.amount)}</b>`], x.ref ? ['การจอง', `${refLink(x.ref, true)}${x.shop ? ` <small class="cn-muted">${esc(x.shop)}</small>` : ''}`] : ['การจอง', 'ไม่รู้ว่าเป็นของการจองไหน'],
  x.paidAt && ['จ่ายเมื่อ', `${when(x.paidAt)}${x.method ? ` · ${methodName(x.method)}` : ''}`], x.sentAt && ['ส่งคืนครั้งแรก', when(x.sentAt)], x.attempts > 1 && ['ส่งไปแล้ว', `${x.attempts} ครั้ง`], x.number && ['เลขที่ผู้ให้บริการ', `<span class="cn-mono">${esc(x.number)}</span>`]]);

/* ---------- those that need no answer from the provider ---------- */
const PLAIN = {
  retry: { btn: 'ลองคืนใหม่', title: 'ลองคืนใหม่อีก 1 ครั้ง', body: 'ต้องอนุมัติก่อนส่ง', ok: 'ส่งไปรออนุมัติ', placeholder: 'เช่น เติมยอดคงเหลือแล้ว' },
  cannot: { btn: 'ยืนยันว่าคืนไม่ได้', title: 'ผู้ให้บริการคืนให้ไม่ได้จริง', body: 'กดเมื่อถามผู้ให้บริการแล้ว จากนั้นจึงย้ายไปรอทีมงานโอนเองได้', ok: 'ยืนยันว่าคืนไม่ได้', placeholder: 'เช่น ผู้ให้บริการตอบอีเมลว่าบัตรใบนี้ปิดแล้ว' },
  manual: { btn: 'ย้ายไปโอนเอง', title: 'ย้ายไปรอทีมงานโอนเอง', body: 'ย้ายแล้วส่งผ่านผู้ให้บริการไม่ได้อีก และยังไม่มีเงินออกตอนนี้', ok: 'ย้ายไปโอนเอง', placeholder: 'เช่น ผู้ให้บริการยืนยันว่าคืนไม่ได้', more: (x) => (x.ref ? 'ลูกค้าที่ยังไม่ได้ใส่บัญชี จะได้อีเมลให้ใส่บัญชีธนาคารในหน้าการจอง' : 'ไม่รู้ว่าเป็นของการจองไหน จึงไม่มีอีเมลถึงลูกค้า') },
  reopen: { btn: 'เปิดเรื่องอีกครั้ง', title: 'เปิดเรื่องโต้แย้งอีกครั้ง', body: 'กลับไปรอตัดสิน ยังไม่มีเงินออก', ok: 'เปิดเรื่อง', placeholder: 'เช่น ธนาคารแจ้งว่าไม่ได้คืนให้ลูกค้า' },
};
const plain = async (kind, x) => { const p = PLAIN[kind], reason = await askReason({ ...WHY, title: p.title, body: C.raw(`${facts(x)}<p class="cn-muted">${p.body}</p>${p.more ? `<p>${p.more(x)}</p>` : ''}`), ok: p.ok, placeholder: p.placeholder }); return reason ? send(`/money/sends/${x.id}/${kind}`, { reason }) : false; };
const review = async (x) => { const reason = await askReason({ ...WHY, title: 'คืนเงินก้อนนี้เต็มจำนวน', body: C.raw(`${facts(x)}<p class="cn-muted">ต้องอนุมัติก่อนส่ง การจองไม่เปลี่ยน</p>`), ok: 'ส่งไปรออนุมัติ', placeholder: 'เช่น โทรคุยกับลูกค้าแล้ว จ่ายผิดยอด' }); return reason ? send(`/money/reviews/${x.id}/refund`, { amount: x.amount, reason }) : false; };
/** a refund outside the rules is called off before any money went, and it may be asked for again · seen: the traveller has been told of it and asked for an account */
export const withdraw = async (x, seen = false) => { const reason = await askReason({ ...WHY, title: 'ถอนคำขอคืนนอกกติกา', body: C.raw(`${facts(x)}${seen ? warn('<b>ลูกค้าเห็นแล้วว่าจะได้เงินคืน</b> ถอนแล้วต้องแจ้งลูกค้าเอง') : ''}<p class="cn-muted">ยังไม่มีเงินออก ถอนแล้วขอใหม่ได้จากหน้าการจอง</p>`), ok: 'ถอนคำขอ', placeholder: 'เช่น ใส่ยอดผิด' }); return reason ? send(`/money/sends/${x.id}/withdraw`, { reason }) : false; };
export const disputeDone = async (d) => { const reason = await askReason({ ...WHY, title: 'จบเรื่องโต้แย้งนี้', body: C.raw(`${facts({ ...d, amount: d.amount })}<p class="cn-muted">ไม่มีเงินขยับ ${d.refunded ? 'ส่งหลักฐานการคืนให้ผู้ให้บริการก่อนกด' : ''}</p>`), ok: 'จบเรื่อง', placeholder: 'เช่น ส่งหลักฐานการคืนให้ผู้ให้บริการแล้ว' }); return reason ? send(`/money/disputes/${d.id}/done`, { reason }) : false; };

/* ---------- those decided by what the provider says now ---------- */
const REFUND = { SUCCEEDED: 'คืนสำเร็จ', PENDING: 'กำลังคืน', FAILED: 'คืนไม่ผ่าน' };
/** asks the provider and waits for the answer: { id, ... } or null when none came in a minute */
async function answerOf(id, body) {
  const { check } = await adm(`/money/sends/${id}/check`, { method: 'POST', body: { reason: 'ถามผู้ให้บริการก่อนตัดสิน', ...body } });
  for (let i = 0; i < 40; i++) { const k = await adm(`/money/checks/${check}`); if (k.status !== 'waiting') return { id: check, ...k }; await new Promise((ok) => { setTimeout(ok, 1500); }); }
  return null;
}
/** from when it can be decided: the time alone when it is today */
export const from = (d) => { const t = new Date(d), day = (x) => new Date(x).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }); return `ตั้งแต่ ${day(t) === day(Date.now()) ? t.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : when(t)} น.`; };
const NUMBER = { found: null, not_this: 'เลขนี้ไม่ใช่การคืนของเงินก้อนนี้', not_done: 'การคืนนี้ยังไม่สำเร็จ', amount: 'ยอดของการคืนนี้ไม่เท่ากับรายการ', used: 'เลขนี้ใช้กับรายการอื่นแล้ว', changed: 'รายการนี้เปลี่ยนไปแล้ว โหลดหน้าใหม่' };
/** a refund's number, to be looked for at the provider: pressed, or Enter */
export const numberForm = (id = '') => `<form class="cn-mny__number" novalidate><label class="gk-field"><span>พบว่าคืนไปแล้ว ใส่เลขการคืน</span><input class="gk-input cn-mono" name="number" maxlength="100" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(id)}" placeholder="เลขการคืนจากผู้ให้บริการ"></label>${C.btn('ตรวจเลขนี้', { type: 'submit', attrs: 'data-number' })}</form><p class="cn-bad" data-err hidden></p>`;
/** what a number that was looked for came to, when something was written down: all of it had gone back, or a part, and what is left is a refund of its own that waits for a yes (0163). The amounts are the
    server's. '' = nothing was written down: NUMBER says why */
export const numberSay = (k) => (k?.outcome === 'found' ? 'บันทึกว่าคืนแล้ว' : k?.outcome === 'part' && k.part ? `คืนไปแล้ว ${satang(k.part.back)} เหลือ ${satang(k.part.left)} รออนุมัติ` : '');
/** the box for a refund with no sure end, or one that the customer disputes. Resolves true when something was decided */
const decide = (x) => new Promise((resolve) => {
  const disputed = x.reason === 'disputed', missing = x.can.includes('never-came'); let done = false, k = null;
  const reasonBox = `<label class="gk-field"><span>${WHY.label}</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="${disputed ? 'เช่น ธนาคารคืนให้ลูกค้าแล้ว' : missing ? 'เช่น ผู้ให้บริการยืนยันว่าไม่มีรายการนี้' : 'เช่น ผู้ให้บริการยืนยันว่าไม่มีรายการคืน'}"></textarea></label>`;
  const byNumber = (going) => (x.can.includes('number') ? numberForm(going[0]?.id) : '');
  const answer = () => {
    if (!k) return '';
    if (k.status !== 'done') return warn('ผู้ให้บริการไม่ตอบ ลองถามใหม่อีกครั้ง');
    if (missing) {
      const said = `<div class="cn-mny__said"><b>ผู้ให้บริการตอบเมื่อ ${when(k.checkedAt)}</b><p class="cn-muted">${k.there ? 'มีเงินก้อนนี้' : 'ไม่มีเงินก้อนนี้'}</p></div>`;
      if (k.there) return said + warn('เงินก้อนนี้เข้าแล้ว จึงปิดเรื่องไม่ได้ ระบบส่งคืนต่อเองหลังเทียบยอดรอบถัดไป');
      if (k.unread || k.refunds.length || k.disputes.length) return said + warn('คำตอบไม่ครบ ยังตัดสินจากคำตอบนี้ไม่ได้ ลองถามใหม่อีกครั้ง');
      if (!x.booksLack) return said + warn('ต้องรอเทียบยอดรอบถัดไปที่อ่านครบก่อน (ทุกวันหลังตี 4) ถ้ารอบนั้นไม่พบเงินก้อนนี้ จึงปิดเรื่องได้');
      return `${said}${reasonBox}<div class="cn-mny__ways"><div class="cn-mny__way"><b>ปิดเรื่อง ไม่คืน</b><small class="cn-muted">รอบเทียบยอดล่าสุดก็ไม่พบ · ถ้าพบภายหลัง ระบบเปิดเรื่องเองและแจ้ง admin ทุกคน</small>${C.btn('ปิดเรื่อง ไม่คืน', { variant: 'primary', attrs: 'data-do="never-came"' })}</div></div>`;
    }
    const clear = k.seen && !k.unread, going = k.refunds.filter((r) => r.status !== 'FAILED'), list = [...k.refunds.map((r) => `<li>${REFUND[r.status] ?? 'ไม่รู้ผล'} ${satang(r.amount)} <small class="cn-mono">${esc(r.id)}</small></li>`), ...k.disputes.map((d) => `<li>ลูกค้าโต้แย้ง ${satang(Math.abs(d.amount))} <small class="cn-muted">${when(d.at)}</small></li>`)];
    const none = k.refunds.length ? '' : `<p class="cn-muted">${disputed && !k.disputes.length ? 'ไม่พบการคืนที่จบแล้ว และไม่พบการโต้แย้ง' : 'ไม่พบการคืนที่จบแล้ว'} รายการที่ยังไม่จบอาจไม่ขึ้น${disputed ? '' : ' ระบบตรวจซ้ำอีกครั้งก่อนส่ง'}</p>`;   // the provider lists a refund only once it is over
    const facts2 = `<div class="cn-mny__said"><b>ผู้ให้บริการตอบเมื่อ ${when(k.checkedAt)}</b>${list.length ? `<ul>${list.join('')}</ul>` : ''}${none}</div>`;
    if (!clear) return facts2 + warn('คำตอบไม่ครบ ยังตัดสินจากคำตอบนี้ไม่ได้ ลองถามใหม่อีกครั้ง');
    if (disputed && !x.can.includes('refund-anyway')) return `${facts2}${x.decideFrom && new Date(x.decideFrom) > Date.now() ? warn(`ส่งคำขอคืนไปแล้ว ตัดสินได้${from(x.decideFrom)}`) : warn(going.length ? 'มีการคืนที่อาจเป็นของรายการนี้ จึงยังปิดเรื่องหรือคืนต่อไม่ได้' : 'ส่งคำขอคืนไปแล้ว ระบบกำลังถามผลให้ ยังตัดสินไม่ได้')}${byNumber(going)}`;
    if (disputed) {
      const twice = k.disputes.length > 0;
      return `${facts2}${reasonBox}<div class="cn-mny__ways"><div class="cn-mny__way"><b>ปิดเรื่อง ไม่คืน</b><small class="cn-muted">ธนาคารคืนให้ลูกค้าแล้ว${twice ? '' : ' · ผู้ให้บริการไม่แสดงการโต้แย้ง จึงต้องอนุมัติก่อน'}</small>${C.btn('ปิดเรื่อง ไม่คืน', { attrs: 'data-do="close"' })}</div>
        <div class="cn-mny__way"><b>คืนเงินต่อ</b><small class="cn-muted">ลูกค้าถอนเรื่องหรือธนาคารไม่คืนให้ · ต้องอนุมัติก่อนส่ง</small>
        ${twice ? `${warn('<b>อาจจ่ายสองครั้ง</b> ผู้ให้บริการยังแสดงว่าลูกค้าโต้แย้งอยู่ ธนาคารอาจคืนเงินให้ลูกค้าไปแล้ว', 'is-bad')}<label class="cn-bkact__agree">${C.chk(false, 'เข้าใจว่าอาจจ่ายสองครั้ง', 'data-twice')}<span>เข้าใจว่าลูกค้าอาจได้เงินสองครั้ง</span></label>` : ''}
        ${C.btn('คืนเงินต่อ', { variant: twice ? 'danger' : 'primary', attrs: `data-do="refund-anyway" ${twice ? 'disabled' : ''}` })}</div></div>`;
    }
    return `${facts2}${going.length ? warn('มีการคืนที่สำเร็จหรือกำลังรออยู่ จึงส่งใหม่ไม่ได้ ถ้าเป็นของรายการนี้ ใส่เลขด้านล่าง') : `${reasonBox}<div class="cn-mny__ways"><div class="cn-mny__way"><b>ยังไม่ได้คืน ส่งใหม่</b><small class="cn-muted">ต้องอนุมัติก่อนส่ง และระบบตรวจซ้ำอีกครั้งก่อนส่งจริง</small>${C.btn('ยังไม่ได้คืน ส่งใหม่', { variant: 'primary', attrs: 'data-do="not-refunded"' })}</div></div>`}${byNumber(going)}`;
  };
  modal({
    title: disputed ? 'ลูกค้าโต้แย้งกับธนาคาร' : missing ? 'ตรวจว่าเงินเข้าจริงไหม' : 'ตรวจว่าคืนไปแล้วหรือยัง',
    body: C.raw(`${facts(x)}<div class="cn-mny__ask">${C.btn('ถามผู้ให้บริการ', { variant: 'primary', icon: 'refresh', attrs: 'data-ask' })}<small class="cn-muted">ตัดสินได้หลังถาม ภายใน 10 นาที</small></div><div data-answer aria-live="polite"></div>`),
    onMount: (box, close) => {
      const out = box.querySelector('[data-answer]'), ask = box.querySelector('[data-ask]'), draw = () => { out.innerHTML = answer(); C.bindChecks(out, (b, on) => { out.querySelector('[data-do="refund-anyway"]').disabled = !on; }); }, finish = () => { done = true; close(); };
      ask.addEventListener('click', () => once(ask, async () => {
        out.innerHTML = '<p class="cn-loading">กำลังถามผู้ให้บริการ…</p>';
        try { k = await answerOf(x.id) ?? { status: 'no_answer' }; if (x.decideFrom && x.ref) { const now = (await adm(`/refunds?q=${encodeURIComponent(x.ref)}`)).items.find((i) => i.id === x.id); if (now) Object.assign(x, { can: now.can, decideFrom: now.decideFrom, reason: now.reason }); } draw(); ask.classList.remove('gk-btn--primary'); ask.querySelector('span').textContent = 'ถามใหม่'; } catch (e) { out.innerHTML = warn(esc(problem(e))); }
      }));
      out.addEventListener('input', (e) => e.target.setCustomValidity?.(''));
      out.addEventListener('click', (e) => {
        const b = e.target.closest('[data-do]'); if (!b) return;
        const why = out.querySelector('[name="why"]'), reason = why.value.trim(); if (reason.length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        once(b, async () => { if (await send(`/money/sends/${x.id}/${b.dataset.do}`, { check: k.id, reason })) finish(); });
      });
      out.addEventListener('submit', (e) => {
        e.preventDefault(); const f = e.target, number = f.elements.number.value.trim(), err = out.querySelector('[data-err]'), b = f.querySelector('[data-number]'); err.hidden = true;
        if (!/^[A-Za-z0-9_-]{4,100}$/.test(number)) { f.elements.number.setCustomValidity('ใส่เลขการคืนให้ครบ'); f.elements.number.reportValidity(); return; }
        once(b, async () => { try { const r = await answerOf(x.id, { number, reason: 'ใส่เลขการคืนที่พบ' }); const told = numberSay(r); if (told) { toast(told, { icon: 'check' }); finish(); return; } err.textContent = NUMBER[r?.outcome] ?? 'ผู้ให้บริการไม่ตอบ ลองใหม่อีกครั้ง'; } catch (e2) { if (e2.code === 'answer_first') { answerFirst(e2); return; } err.textContent = problem(e2); } err.hidden = false; });
      });
    },
    onClose: () => resolve(done),
  });
});

/** the buttons for what may be done about it (`can`, from the server) */
export function buttons(x) {
  const out = [], b = (label, act, o = {}) => out.push(C.btn(label, { size: 'sm', attrs: `data-act="${act}" data-id="${esc(x.id)}"`, ...o }));
  if (x.can.includes('refund')) b('คืนเงินก้อนนี้', 'refund', { variant: 'primary' });
  if (x.can.includes('approve')) out.push('<a class="gk-btn gk-btn--sm gk-btn--primary" href="#/approvals"><span>ไปหน้ารออนุมัติ</span></a>');
  if (x.can.includes('check')) b('ตรวจและตัดสิน', 'decide', { variant: 'primary' });
  for (const kind of Object.keys(PLAIN)) if (x.can.includes(kind)) b(PLAIN[kind].btn, kind);
  if (x.can.includes('done')) b('จบเรื่อง', 'done');
  return out.join('');
}
/** does it → true when something changed */
export const act = (kind, x) => (kind === 'refund' ? review(x) : kind === 'decide' ? decide(x) : kind === 'done' ? disputeDone(x) : plain(kind, x));

/** money given back outside the rules, from a booking's page · left: what may still go back · card: a part of it may */
export const offRule = (ref, { left, card }) => new Promise((resolve) => {
  let done = false;
  modal({
    title: 'คืนเงินนอกกติกา',
    body: C.raw(`${kv([['การจอง', `<span class="cn-mono">${esc(ref)}</span>`], ['คืนได้ไม่เกิน', `<b>${satang(left)}</b>`]])}<p class="cn-muted">การจองนี้จบแล้วและลูกค้าไม่มีสิทธิ์ได้คืน ใช้เมื่อทีมงานตัดสินว่าควรคืน · ต้องอนุมัติก่อนส่ง</p>
      <form class="cn-mny__form" novalidate><label class="gk-field"><span>ยอดที่คืน (บาท)</span><input class="gk-input" name="baht" type="number" inputmode="decimal" min="1" max="${left / 100}" step="any" value="${left / 100}"><small class="cn-muted">${card ? 'เงินที่จ่ายด้วยบัตรคืนบางส่วนได้ วิธีอื่นคืนได้เฉพาะเต็มก้อน' : 'คืนได้เฉพาะเต็มก้อน'}</small></label>
      <label class="gk-field"><span>${WHY.label}</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น ลูกค้าประสบอุบัติเหตุ มีใบรับรองแพทย์"></textarea></label></form>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('ส่งไปรออนุมัติ', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const { baht, why } = box.querySelector('form').elements, ok = box.querySelector('[data-ok]'); box.querySelector('form').addEventListener('submit', (e) => e.preventDefault()); for (const i of [baht, why]) i.addEventListener('input', () => i.setCustomValidity(''));
      ok.addEventListener('click', () => {
        const amount = Math.round(Number(baht.value) * 100), reason = why.value.trim();
        if (!(amount >= 1 && amount <= left)) { baht.setCustomValidity(`ใส่ยอดไม่เกิน ${satang(left)}`); baht.reportValidity(); return; }
        if (reason.length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; }
        once(ok, async () => { if (await send(`/money/bookings/${encodeURIComponent(ref)}/refund`, { amount, reason })) { done = true; close(); } });
      });
    },
    onClose: () => resolve(done),
  });
});
