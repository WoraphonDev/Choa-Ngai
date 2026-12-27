/* หลังบ้าน › เงินที่ต้องคืน › โอนเอง (server/admin/transfers.js): refunds that the team transfers itself. Those of one booking to one account go in one transfer at the bank.
   An account's whole number is asked for when it is transferred, shown in the box alone and gone with it: never in the address, a log or the browser's storage. Whoever
   opened it says what became of it: transferred, it failed, or it was not done. An account the traveller gave before, not answered for yet, comes first. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, askReason, problem, satang, when } from './lib.js';
import { approveKept, approveMoney, reach } from './approve-money.js';
import { answerFirst, because, kv, refLink, warn, withdraw } from './money-acts.js';
import { TRANSFER_WHY, errorText } from '../../error-words.js';
import { MOST, STEP_OF, moreHTML } from './pages/refunds.js';
import { openPayout } from '../customer/payout.js';
import { esc, icon } from '../../ui.js';

const STATE = { account: ['รอลูกค้าใส่บัญชี', ''], wait: ['ลูกค้าใส่บัญชีแล้ว รอครบ 24 ชั่วโมง', 'warn'], approve: ['รออนุมัติการโอน', 'warn'], transfer: ['อนุมัติครบแล้ว รอโอน', 'accent'], held: ['หยุดไว้ ต้องตรวจก่อน', 'bad'], no_booking: ['ไม่รู้ว่าเป็นของการจองไหน', 'bad'], done: ['โอนแล้ว', 'good'],
  refunded: ['คืนผ่านผู้ให้บริการแล้ว', 'bad'], refunding: ['กำลังคืนผ่านผู้ให้บริการ', 'bad'], closed: ['ปิดเรื่องแล้ว ไม่คืน', ''], cancelled: ['ยกเลิกแล้ว', ''] };
const STOP = { refunded: 'คืนผ่านผู้ให้บริการแล้ว', refunding: 'กำลังคืนผ่านผู้ให้บริการ' };   // transferred as well, they would have it twice
/* on its way to being transferred, whatever its own step is: not to be taken for one that waits to be. What the provider gives back, and what is over or stopped, keeps its own words */
const OPEN = ['มีคนเปิดเลขไปโอน รอบอกผล', 'warn'], ON_THE_WAY = ['account', 'wait', 'approve', 'transfer'];
const stateOf = (state, open) => (open && ON_THE_WAY.includes(state) ? OPEN : STATE[state] ?? ['ต้องให้คนตรวจ', 'bad']);
const OUTCOME = { sent: ['โอนแล้ว', 'good'], failed: ['โอนไม่สำเร็จ', 'bad'], not_sent: ['ยังไม่ได้โอน', ''] }, BOUNCED = ['โอนแล้ว เงินเด้งกลับ', 'bad'];
/** ?show= of the page → which of the three lists */
export const VIEWS = { hand: 'now', opened: 'opened', transferred: 'done' };
/** how many openings wait for word, for the menu and the tab */
export const unsaid = { left: 0 };
const tellLeft = (n, app) => { unsaid.left = n; app?.refreshCounts?.(); document.dispatchEvent(new CustomEvent('cn-unsaid')); };
export const countUnsaid = (app) => adm('/money/transfers?opened=1').then((d) => tellLeft(d.unanswered, app)).catch(() => {});
const inThai = (d, o) => new Date(d).toLocaleString('th-TH-u-ca-gregory', { timeZone: 'Asia/Bangkok', ...o }), dayOf = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
/** the time alone when it is today */
const at = (d) => (dayOf(d) === dayOf(Date.now()) ? inThai(d, { hour: '2-digit', minute: '2-digit' }) : when(d));
const sum = (l) => l.reduce((n, x) => n + Number(x.amount), 0), whose = (a) => `${esc(a.bank)} · ${esc(a.name)} · ลงท้าย <b class="cn-mono">${esc(a.last4)}</b>`;
const openedBy = (o) => `${o.mine ? 'คุณ' : esc(o.by ?? 'ทีมงาน')}เปิดเลขไปโอนเมื่อ ${at(o.at)} ยังไม่ได้บอกผล`;
/** who has it open, all of them, and for whom an answer counts */
const openers = (l) => { const mine = l.some((o) => o.mine), more = l.length > 1; return `<p class="cn-warnline">${icon('clock')}<span>${l.map(openedBy).join('<br>')}${more ? '<br><b>เปิดไว้มากกว่า 1 คน ถามกันก่อน อย่าโอนซ้ำ</b>' : ''}<br><small>${mine ? (more ? 'คำตอบของคุณนับเฉพาะของคุณ คนอื่นต้องตอบเอง' : '') : 'คำตอบของคุณนับแทนทุกคนที่เปิดไว้ ถามเขาก่อนตอบ'}</small></span></p>`; };
const listOf = (o) => (o ? [o, ...(o.others ?? []).map((x) => ({ ...x, mine: false }))] : []);

/** what goes in one transfer: of one booking, to one account, at the same step */
export function together(items) {
  const out = new Map(); for (const x of items) { const key = x.account && ['approve', 'transfer'].includes(x.state) ? `${x.account.id} ${x.state} ${x.before?.id ?? ''} ${x.canWithdraw ? x.send : ''}` : x.send; if (out.has(key)) out.get(key).items.push(x); else out.set(key, { ...x, key, items: [x] }); }
  return [...out.values()];
}
const btn = (label, act, o = {}) => C.btn(label, { size: 'sm', attrs: `data-hand="${act}"`, ...o });
/* ---------- an account that is not taken ---------- */
const REFUSE = { name: 'ชื่อบัญชีไม่ตรงกับผู้จอง', not_theirs: 'ลูกค้าแจ้งว่าไม่ได้ใส่บัญชีนี้เอง', other: 'อื่นๆ' };
/** may be sent back: before anything is transferred to it, and with nobody at it */
const mayRefuse = (g) => !!g.account && !g.account.opened && ['wait', 'approve', 'transfer'].includes(g.state);
/** what is missing from it, by field */
export const refuseLacks = ({ why, reason }) => ({ ...(!REFUSE[why] && { why: 'เลือก 1 ข้อ' }), ...(String(reason ?? '').trim().length < 5 && { reason: 'อย่างน้อย 5 ตัวอักษร' }) });
/** → true when it was sent back, false when they did not. A refusal that is about the list, and not about what they filled in, is thrown */
const refuseBox = (g) => new Promise((resolve, reject) => {
  const a = g.account; let did = false, bad = null;
  modal({ title: 'ไม่รับบัญชีนี้', body: C.raw(`${kv([['บัญชี', whose(a)], ['ผู้จอง', esc(g.bookedName)], [g.items.length > 1 ? 'รายการที่ใช้บัญชีนี้' : 'ยอด', `<b>${g.items.map((x) => satang(x.amount)).join(' + ')}</b>`]])}
      <form class="cn-refuse" id="cn-refuseform" novalidate><fieldset><legend>เหตุผล</legend>${Object.entries(REFUSE).map(([k, t]) => `<label class="cn-refuse__opt"><input type="radio" name="why" value="${k}"><span>${t}</span></label>`).join('')}<p class="cn-bad" data-lacks="why" role="alert" hidden></p></fieldset>
      <label class="gk-field"><span>รายละเอียด (อยู่ในประวัติการแก้ไข ลูกค้าไม่เห็นข้อความนี้)</span><textarea class="gk-input" name="reason" rows="2" maxlength="300" placeholder="เช่น โทรถามแล้ว ลูกค้าใส่บัญชีของเพื่อน"></textarea></label><p class="cn-bad" data-lacks="reason" role="alert" hidden></p></form>
      <p class="cn-muted">ลูกค้าจะได้อีเมลขอบัญชีใหม่ บัญชีใหม่ต้องรอ 24 ชั่วโมงและอนุมัติใหม่</p>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('ไม่รับบัญชีนี้', { variant: 'primary', type: 'submit', attrs: 'form="cn-refuseform"' })}`),
    onMount: (box, close) => {
      const f = box.querySelector('#cn-refuseform'), send = box.querySelector('[form="cn-refuseform"]'), lacks = (l) => box.querySelectorAll('[data-lacks]').forEach((p) => { const t = l[p.dataset.lacks]; p.hidden = !t; p.textContent = t ?? ''; });
      f.addEventListener('input', () => lacks({}));
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); if (send.disabled) return; const x = { why: f.elements.why.value, reason: f.elements.reason.value.trim() }, l = refuseLacks(x); lacks(l); if (Object.keys(l).length) { (l.why ? f.querySelector('[name="why"]') : f.elements.reason).focus(); return; }
        send.disabled = true; send.classList.add('gk-is-busy');
        try { await adm(`/money/payout-accounts/${a.id}/refuse`, { method: 'POST', body: x }); did = true; toast('ไม่รับบัญชีนี้แล้ว ลูกค้าจะได้อีเมลขอบัญชีใหม่', { icon: 'check' }); close(); } catch (err) {
          if (['not_waiting', 'no_account'].includes(err.code)) { bad = { code: 'items_changed' }; close(); } else if (err.code === 'answer_first') { bad = err; close(); }
          else if (err.code !== 'reauth_cancelled') lacks({ [(err.body?.issues ?? []).some((i) => i.path === 'why') ? 'why' : 'reason']: err.status === 422 ? 'ตรวจช่องนี้อีกครั้ง' : problem(err) });
        }
        send.disabled = false; send.classList.remove('gk-is-busy');
      });
    },
    onClose: () => (bad ? reject(bad) : resolve(did)) });
});
/** what they are given back for, each once */
const whyOf = (items) => [...new Set(items.map((x) => because(x.because)).filter(Boolean))].join(' · ');
/** those of it that are not to be transferred: given back another way, or stopped for a person to check */
const stopHTML = (l) => {
  const k = [...new Set(l.map((x) => STOP[x.state]).filter(Boolean))];
  return `${k.length ? warn(`<b>อย่าโอนอีก</b> ${k.join(' และ ')} ถ้าโอนไปแล้ว ให้บันทึกว่าโอนแล้ว`, 'is-bad') : ''}${l.some((x) => x.state === 'held') ? warn('<b>อย่าเพิ่งโอน</b> รายการนี้หยุดรอคนตรวจ ถ้าโอนไปแล้ว ให้บันทึกว่าโอนแล้ว', 'is-bad') : ''}`;
};
/** the three answers, of this account and no other · open: who has it open. For another's transfer none of them stands out */
const answers = (old, open) => `<div class="cn-prev__acts" data-of="${old ? 'before' : 'now'}">${btn('โอนแล้ว', 'done', { variant: open.some((o) => o.mine) ? 'primary' : '' })}${btn('โอนไม่สำเร็จ', 'failed')}${btn('ยังไม่ได้โอน', 'not-sent')}</div>`;
export const groupHTML = (g, d) => {
  const a = g.account, missing = 2 - g.by.length, waits = !!g.before, opened = a?.opened, [label, tone] = stateOf(g.state, waits || !!opened);
  const step = waits ? '' : g.state === 'account' ? `<p class="cn-muted">${g.askedSteps.length ? `ส่งอีเมลขอบัญชีแล้ว ${g.askedSteps.length} ครั้ง` : 'ระบบกำลังส่งอีเมลขอบัญชีให้ลูกค้า'}</p>`
    : g.state === 'wait' ? `<p class="cn-muted">อนุมัติได้ตั้งแต่ ${when(a.readyAt)}</p>`
      : g.state === 'approve' ? `<p class="cn-muted">${g.by.length ? `อนุมัติแล้ว: ${g.by.map((p) => `${esc(p.name ?? 'ทีมงาน')} ${when(p.at)}`).join(', ')} · ขาดอีก ${missing} คน${d.owner.set ? ' หรือเจ้าของ' : ''}` : `ยังไม่มีใครอนุมัติ · ต้องการ${d.owner.set ? 'เจ้าของ หรือ' : ''} admin 2 คน`}</p>` : '';
  const cannot = waits || g.state !== 'approve' ? '' : a.mayApprove === false ? 'คุณเป็นคนใส่บัญชีนี้แทนลูกค้า ต้องให้ admin คนอื่นอนุมัติ' : d.from ? `คุณอนุมัติได้ตั้งแต่ ${when(d.from)}` : g.mine && !d.owner.me ? 'คุณอนุมัติแล้ว' : '';
  /* what may be done about it, in one row: the first of them alone stands out. The answers for an account from before are in a box of their own */
  const acts = [!waits && g.state === 'approve' && !cannot && btn('อนุมัติการโอน', 'approve', { variant: 'primary' }), !waits && g.state === 'transfer' && btn(opened ? 'เปิดเลขบัญชีอีกครั้ง' : 'เปิดเลขบัญชีไปโอน', 'open', { variant: opened ? '' : 'primary', icon: 'eye' }),
    !waits && !opened && g.canEnter && btn('ใส่บัญชีแทนลูกค้า', 'enter'), mayRefuse(g) && btn('ไม่รับบัญชีนี้', 'refuse'), !waits && !opened && g.canWithdraw && btn('ถอนคำขอ', 'withdraw')].filter(Boolean).join('');
  return `<li class="gk-card cn-adm__item" data-key="${esc(g.key)}"><div class="cn-adm__row"><span><b>${satang(sum(g.items))}</b> ${C.tag(label, tone)}<br>${g.ref ? `${refLink(g.ref)} <small class="cn-muted">${esc(g.shop ?? '')}</small>` : ''}${whyOf(g.items) ? `<br><small class="cn-muted">${whyOf(g.items)}</small>` : ''}</span>${g.since ? `<small class="cn-muted cn-mny__age">ย้ายมาเมื่อ<br>${when(g.since)}</small>` : ''}</div>
    ${g.items.length > 1 ? `<p class="cn-muted">รวม ${g.items.length} รายการ: ${g.items.map((x) => satang(x.amount)).join(' + ')} โอนครั้งเดียว</p>` : ''}
    ${g.before ? `<div class="cn-mny__before"><b>ตอบเรื่องบัญชีเดิมก่อน</b><p>${whose(g.before)}</p>${openers(listOf(g.before.opened))}<p>ปุ่ม 3 ปุ่มนี้เป็นของ<b>บัญชีเดิม</b> ตอบแล้วจึงเปิดเลขบัญชีใหม่ได้</p>${answers(true, listOf(g.before.opened))}</div>` : ''}
    ${a ? `<p>${waits ? 'บัญชีใหม่: ' : ''}${whose(a)}</p>` : ''}${a && !a.nameMatch ? warn(`ชื่อบัญชีไม่ตรงกับชื่อผู้จองทุกตัว ผู้จองชื่อ <b>${esc(g.bookedName)}</b> เทียบก่อนอนุมัติ`) : ''}${a?.enteredBy ? `<p class="cn-muted">${esc(a.enteredBy)} ใส่แทนลูกค้า: ${esc(a.enteredReason)}</p>` : ''}
    ${step}${opened && !waits ? `${stopHTML([g])}${openers(listOf(opened))}${answers(false, listOf(opened))}` : ''}${g.refused?.length ? `<p class="cn-muted">${g.refused.map((r) => `ไม่รับบัญชี ${when(r.at)}: ${REFUSE[r.why] ?? 'ไม่ได้บอกเหตุผล'}${r.reason ? ` · ${esc(r.reason)}` : ''}${r.by ? ` (${esc(r.by)})` : ''}`).join('<br>')}</p>` : ''}${g.failed.length ? `<p class="cn-muted">${g.failed.map((f) => `${f.bounced ? 'เงินเด้งกลับ' : 'โอนไม่สำเร็จ'} ${when(f.at)}: ${esc(f.reason)}`).join('<br>')}</p>` : ''}${cannot ? `<p class="cn-muted">${cannot}</p>` : ''}${acts ? `<div class="cn-prev__acts" data-acts>${acts}</div>` : ''}</li>`;
};

/* ---------- what the server asks to be sure of (409 confirm_needed): every reason, in words ---------- */
const TWICE = ['disputed', 'refunded', 'transferred'];
/** who wrote down that it did not go through, and when: from the openings, or null when it is not there */
const whoFailed = async (account, sends) => { try { const { items } = await adm('/money/transfers?opened=1'); return items.filter((x) => x.account.id === account && sends.includes(x.send) && x.outcome === 'failed' && x.endedAt).sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))[0] ?? null; } catch { return null; } };
/** said in red with words of their own, and not as one that they may have twice: the words are the server's (TRANSFER_WHY), or these until it has them */
const RED = { not_received: '', account_refused: 'บัญชีนี้ทีมงานไม่รับไปแล้ว', slip_used: 'สลิปไฟล์นี้เคยใช้กับการโอนอื่น' };
const wordOf = (w) => TRANSFER_WHY[w] || RED[w] || '';
/** what is asked: every reason once. The money may have gone twice, and what stands in red on its own, are both said when both are so */
export const sureHTML = (why, failed = null) => {
  const list = why.filter((w) => !(w in RED) || !wordOf(w)), red = why.filter((w) => w in RED && wordOf(w));
  return `${list.length ? `<p>รายการนี้เปลี่ยนไปจากตอนเปิดเลขบัญชี</p><ul class="cn-mny__why">${list.map((w) => `<li data-why="${esc(w)}">${esc(wordOf(w) || 'เปลี่ยนไปด้วยเหตุที่หน้านี้ยังไม่รู้จัก แจ้งผู้พัฒนาก่อนบันทึก')}${w === 'said_failed' && failed ? ` โดย ${esc(failed.endedBy ?? 'ทีมงาน')} เมื่อ ${when(failed.endedAt)}` : ''}</li>`).join('')}</ul>` : ''}
      ${why.some((w) => TWICE.includes(w)) ? warn('<b>ลูกค้าอาจได้เงินสองครั้ง</b> บันทึกแล้วรายการนี้จะขึ้นให้ติดตามขอเงินคืน', 'is-bad') : ''}${red.map((w) => warn(`<b data-why="${esc(w)}">${esc(wordOf(w))}</b>`, 'is-bad')).join('')}<p>เงินออกจากธนาคารไปแล้วจริงใช่ไหม ถ้าใช่ บันทึกได้ และ admin ทุกคนจะได้อีเมล</p>`;
};
/** why: what they are shown → that very list when they say yes to it, or null */
const sureOf = (why, failed) => new Promise((resolve) => {
  const known = why.length && why.every(wordOf); let out = null;
  modal({ title: 'ตรวจก่อนบันทึก', body: C.raw(sureHTML(why, failed)),
    foot: C.raw(`${C.btn('กลับไปตรวจ', { attrs: 'data-close' })}${known ? C.btn('โอนไปแล้วจริง บันทึก', { variant: 'danger', attrs: 'data-sure' }) : ''}`),
    onMount: (box, close) => box.querySelector('[data-sure]')?.addEventListener('click', () => { out = why; close(); }), onClose: () => resolve(out) });
});
/* ---------- answering for who has it open (409 answer_for { opened: [{ by, at }] }) ---------- */
/** the very list that the server gave, sent back as it came: never put together here */
const forOthers = (opened) => (opened ? { forOthers: opened } : {});
const sameOpeners = (a, b) => { const k = (l) => l.map((o) => `${o.by} ${new Date(o.at).getTime()}`).sort().join('|'); return k(a) === k(b); };
const ASKED = { done: ['ถามแล้ว เขาโอนรายการนี้ไปแล้ว', 'ถามครบทุกคนแล้ว มีคนโอนรายการนี้ไปแล้ว'], failed: ['ถามแล้ว เขาโอนไม่สำเร็จ', 'ถามครบทุกคนแล้วว่าโอนไม่สำเร็จ'], 'not-sent': ['ถามแล้ว เขายังไม่ได้โอน', 'ถามครบทุกคนแล้วว่ายังไม่ได้โอน'] };
/** what is ticked: of one, or of all of them */
export const askedSay = (kind, opened) => ASKED[kind][opened.length > 1 ? 1 : 0];
/** opened: everybody who has it open and has not answered · anew: the server named them, after the page did or in its place → that very list once it is ticked, or null */
const askFor = (kind, opened, anew = false) => new Promise((resolve) => {
  let out = null;
  modal({ title: 'ถามคนที่เปิดเลขไว้ก่อน', body: C.raw(`${anew ? '<p class="cn-mny__anew">รายชื่อคนที่เปิดเลขไว้เปลี่ยนไปหรือยังไม่ได้ยืนยัน ตรวจแล้วติ๊กใหม่</p>' : ''}${warn(esc(errorText({ code: 'answer_for', body: { opened } })))}
      <label class="cn-bkact__agree">${C.chk(false, askedSay(kind, opened), 'data-asked')}<span>${askedSay(kind, opened)}</span></label><p class="cn-muted">บันทึกแล้ว admin ทุกคนจะได้อีเมล</p>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('ต่อไป', { variant: 'primary', attrs: 'data-for disabled' })}`),
    onMount: (box, close) => { const ok = box.querySelector('[data-for]'); C.bindChecks(box, (b, on) => { ok.disabled = !on; }); ok.addEventListener('click', () => { out = opened; close(); }); }, onClose: () => resolve(out) });
});
/** send({ others, confirmed }), and asked again for as long as the server has something to be sure of. What was said yes to stays said; what was not is asked, and nothing is sent again by itself.
    seen: who was shown as having it open, and asked about, before it was sent: the server's own list is taken for that when it is the same, once · ask(opened), sure(why) → what was said yes to,
    or null: nothing is sent → what the server answered, or null */
export async function sendAsked(send, { seen = null, ask, sure = null }) {
  for (let confirmed = null, others = null; ;) {
    try { return await send({ others, confirmed }); } catch (e) {
      if (e.code === 'answer_for') { const now = [].concat(e.body?.opened ?? []); others = !others && seen && sameOpeners(seen, now) ? now : await ask(now); if (!others) return null; }
      else if (e.code === 'confirm_needed' && sure) { confirmed = await sure([].concat(e.body?.why ?? [])); if (!confirmed) return null; } else throw e;
    }
  }
}
const record = (body, file, seen) => sendAsked(({ others: o, confirmed }) => {
  const form = new FormData(); form.append('data', JSON.stringify({ ...body, ...(confirmed && { confirmed }), ...forOthers(o) })); form.append('file', file);
  return adm('/money/transfers/done', { method: 'POST', body: form });
}, { seen, ask: (l) => askFor('done', l, true), sure: async (why) => sureOf(why, why.includes('said_failed') ? await whoFailed(body.account, body.items.map((x) => x.send)) : null) });
/** the list is not as it was: it is read again, and said */
const STALE = ['items_changed', 'answer_first'];
const local = (d) => { const t = new Date(new Date(d).getTime() + 7 * 36e5).toISOString(); return t.slice(0, 16); };
const doneBox = (items, account, seen = null) => new Promise((resolve, reject) => {
  let failed = null;
  const many = items.length > 1, out = new Set(); let did = false; const inIt = () => items.filter((x) => !out.has(x.send));
  modal({ title: 'บันทึกว่าโอนแล้ว',
    body: C.raw(`${kv([['บัญชีที่โอนเข้า', whose(account)], ['ยอดที่โอนครั้งนี้', `<b data-total>${satang(sum(items))}</b>`]])}${many ? `<div class="cn-mny__in"><p class="cn-muted">การโอนครั้งนี้รวมรายการไหนบ้าง</p>${items.map((x) => `<label class="cn-bkact__agree">${C.chk(true, `รวม ${satang(x.amount)}`, `data-in="${esc(x.send)}"`)}<span>${satang(x.amount)}${STATE[x.state] && !ON_THE_WAY.includes(x.state) ? ` <small class="cn-muted">${STATE[x.state][0]}</small>` : ''}</span></label>`).join('')}</div>` : ''}<form class="cn-mny__form" novalidate>
      <label class="gk-field"><span>เลขอ้างอิงจากธนาคาร</span><input class="gk-input cn-mono" name="ref" maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
      <label class="gk-field"><span>โอนเมื่อ (เวลาไทย)</span><input class="gk-input" name="at" type="datetime-local" max="${local(Date.now() + 6e4)}" value="${local(Date.now())}"></label>
      <label class="gk-field"><span>สลิป (PDF, JPG หรือ PNG)</span><input class="gk-input" name="file" type="file" accept="application/pdf,image/jpeg,image/png"></label>
      <label class="gk-field"><span>หมายเหตุ (อยู่ในประวัติการแก้ไข)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น โอนจากบัญชีบริษัทแล้ว"></textarea></label><p class="cn-bad" role="alert" data-err hidden></p></form>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('บันทึกว่าโอนแล้ว', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const f = box.querySelector('form'), { ref, at: time, file, why } = f.elements, ok = box.querySelector('[data-ok]'), err = box.querySelector('[data-err]'); f.addEventListener('submit', (e) => e.preventDefault()); f.addEventListener('input', (e) => { e.target.setCustomValidity(''); err.hidden = true; });
      if (many) C.bindChecks(box, (b, on) => { if (on) out.delete(b.dataset.in); else out.add(b.dataset.in); box.querySelector('[data-total]').textContent = satang(sum(inIt())); ok.disabled = !inIt().length; });
      const no = (el, say) => { el.setCustomValidity(say); el.reportValidity(); return true; };
      ok.addEventListener('click', async () => {
        if (ok.disabled) return; const bank = ref.value.replace(/\s/g, '').toUpperCase(), reason = why.value.trim();
        if ((!/^[A-Z0-9][A-Z0-9/.:_+()-]{3,59}$/.test(bank) && no(ref, 'ใส่เลขอ้างอิงตามสลิป')) || (!time.value && no(time, 'ใส่เวลาที่โอน')) || (!file.files[0] && no(file, 'แนบสลิปก่อนบันทึก')) || (reason.length < 5 && no(why, 'อย่างน้อย 5 ตัวอักษร'))) return;
        ok.disabled = true; ok.classList.add('gk-is-busy');
        try { const r = await record({ items: inIt().map((x) => ({ send: x.send, amount: Number(x.amount) })), total: sum(inIt()), account: account.id, bankRef: bank, at: `${time.value}:00+07:00`, reason }, file.files[0], seen); if (r) { did = true; toast('บันทึกว่าโอนแล้ว ลูกค้าจะได้อีเมล', { icon: 'check' }); close(); } }
        catch (e) { if (STALE.includes(e.code)) { failed = e; close(); return; } err.textContent = problem(e); err.hidden = false; }
        ok.disabled = false; ok.classList.remove('gk-is-busy');
      });
    },
    onClose: () => (failed ? reject(failed) : resolve(did)) });
});
/** the bank would not take it, it was not done, or (transfer: the one) its money came back: with why → true when it was written down */
const say = async (kind, items, account, transfer = null, seen = null) => {
  const no = kind === 'not-sent', total = transfer ? transfer.total : sum(items), reason = await askReason({ title: no ? 'ยังไม่ได้โอน' : transfer ? 'เงินเด้งกลับ' : 'โอนไม่สำเร็จ', label: 'เหตุผล (อยู่ในประวัติการแก้ไข)',
    body: C.raw(`${kv([['บัญชี', whose(account)], ['ยอด', satang(total)], transfer && ['เลขอ้างอิง', `<span class="cn-mono">${esc(transfer.bankRef)}</span>`]])}<p class="cn-muted">${no ? 'กดเมื่อแน่ใจว่าเงินไม่ได้ออกจากธนาคาร คนอื่นทำต่อได้' : transfer ? 'กดเมื่อเงินกลับเข้าบัญชีเราแล้ว ทุกรายการในการโอนครั้งนี้กลับไปรอโอน และขอบัญชีใหม่จากลูกค้า' : 'ธนาคารไม่รับโอน เงินไม่ได้ออก ระบบจะขอบัญชีใหม่จากลูกค้าเมื่อทุกคนที่เปิดเลขตอบแล้ว'}</p>`),
    ok: no ? 'ยังไม่ได้โอน' : transfer ? 'บันทึกว่าเงินเด้งกลับ' : 'บันทึกว่าโอนไม่สำเร็จ', placeholder: no ? 'เช่น แอปธนาคารปิดปรับปรุง' : 'เช่น ธนาคารแจ้งว่าไม่มีบัญชีนี้' });
  if (!reason) return false;
  try {
    const r = await sendAsked(({ others: o }) => (no ? adm(`/money/payout-accounts/${account.id}/not-sent`, { method: 'POST', body: { reason, ...forOthers(o) } })
      : adm(`/money/transfers/${items[0].send}/failed`, { method: 'POST', body: { account: account.id, reason, ...(transfer && { transfer: transfer.batch }), ...forOthers(o) } })), { seen, ask: (l) => askFor(kind, l, true) });
    if (!r) return false;
  } catch (e) { if (e.code !== 'not_waiting') throw e; toast('ตอบไปแล้ว', { icon: 'check' }); return true; }   // pressed twice: said once, and not sent again
  toast('บันทึกแล้ว', { icon: 'check' }); return true;
};
/** the whole number, in this box alone → what they say became of it, or null: closed with no answer yet */
const numberBox = (x, items) => new Promise((resolve) => {
  let out = null;
  modal({ title: `โอน ${satang(sum(items))}`, body: C.raw(`<div data-number>${kv([['ธนาคาร', esc(x.bank)], ['ชื่อบัญชี', `${esc(x.name)}<strong class="cn-mny__check">เทียบชื่อที่แอปธนาคารแสดงกับชื่อนี้ก่อนกดยืนยัน ไม่ตรงอย่าโอน</strong>`], ['เลขบัญชี', `<b class="cn-mono cn-mny__no">${esc(x.number)}</b>`], x.swift && ['SWIFT', `<span class="cn-mono">${esc(x.swift)}</span>`], x.address && ['ที่อยู่', esc(x.address)], x.country && x.country !== 'TH' && ['ประเทศ', esc(x.country)], ['ยอด', `<b>${satang(sum(items))}</b>`]])}</div>
      <p class="cn-muted">โอนเสร็จแล้วกลับมาตอบที่นี่ ปิดกล่องนี้แล้วเลขบัญชีหายไป เปิดใหม่ได้และอยู่ในประวัติทุกครั้ง</p>`),
    foot: C.raw(`${C.btn('ยังไม่ได้โอน', { attrs: 'data-say="not-sent"' })}${C.btn('โอนไม่สำเร็จ', { attrs: 'data-say="failed"' })}${C.btn('โอนแล้ว', { variant: 'primary', attrs: 'data-say="done"' })}`),
    onMount: (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-say]'); if (b) { out = b.dataset.say; close(); } }), onClose: () => { resolve(out); } });
});
/* ---------- the number is asked for ---------- */
/** what became of asking for it, from the server's refusal: `busy` another has it open, and it may be opened all the same · `again` nothing has happened, it may be asked for once more · `stopped` not to be
    transferred now · `unsure` no answer came: it may be open or not, and is never asked for again by itself · `quiet` they did not confirm who they are · else `refused` */
export const openedAs = (e) => (e?.code === 'reauth_cancelled' ? 'quiet' : e?.code === 'being_transferred' ? 'busy' : e?.code === 'provider_no_answer' ? 'again' : e?.code === 'refund_stopped' ? 'stopped' : !e?.code || /^http_5/.test(e.code) ? 'unsure' : 'refused');
/** which of them are stopped, each with why, when there is more than one in the transfer. The words are the server's own (error-words.js) */
export const stoppedHTML = (e, many) => { const l = e.body?.items ?? []; return many && l.length ? `<ul class="cn-mny__why">${l.map((x) => `<li><b>${satang(x.amount)}</b> ${esc(problem({ ...e, code: e.code, body: { ...e.body, items: [x] } }))}</li>`).join('')}</ul>` : esc(problem(e)); };
const inHand = new Set();   // the accounts that are being asked for: once at a time, also when the box was closed meanwhile
/** asking for one number, without the box around it. send(again) → the number · show(as, e): what the box says now · done({ x } | { error } | {}): the box is over · still(): the page is there · reload(): the list
    is read again. Pressed while it is on its way: nothing. Left meanwhile: what comes is dropped, and the list read again, for the server may have opened it. Never sent again by itself */
export function asking({ id, send, show, done, still, reload, again = false, held = inHand }) {
  let here = true;
  return { leave() { here = false; }, async press() {
    if (!here || held.has(id)) return; held.add(id); show('asking');
    let x = null, bad = null; try { x = await send(again); if (!x?.number) { x = null; bad = {}; } } catch (e) { bad = e; }
    held.delete(id); if (!here || !still()) { x = null; if (here) done({}); reload(); return; }
    if (x) { done({ x }); x = null; return; }
    const as = openedAs(bad); if (as === 'busy') again = true; if (as === 'stopped' || as === 'unsure') reload(); if (as === 'refused') done({ error: bad }); else show(as, bad);
  } };
}
/** one box from the question to the number: the server asks the provider before it gives it, for up to 12 seconds. first: what is asked before anything is sent, null: nothing → { x }, { error } to be told of
    outside, or {} */
const askNumber = (g, first, { still, reload }) => new Promise((resolve) => {
  const id = g.account.id; let out = {}, ask = null;
  modal({ title: first?.title ?? 'เปิดเลขบัญชีไปโอน', body: C.raw(`<div data-asknumber>${first?.html ?? `<p>${whose(g.account)} · ${satang(sum(g.items))}</p>`}</div><div class="cn-mny__now" data-now role="status" aria-live="polite"></div>`),
    foot: C.raw(`${C.btn('ปิด', { attrs: 'data-close' })}${C.btn(first?.ok ?? 'เปิดเลขบัญชี', { variant: first?.danger ? 'danger' : 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const ok = box.querySelector('[data-ok]'), now = box.querySelector('[data-now]'), word = (t) => { (ok.querySelector('span') ?? ok).textContent = t; };
      const SAY = { asking: () => '<p class="cn-loading">กำลังถามผู้ให้บริการว่ายังต้องโอนรายการนี้อยู่ไหม</p>', quiet: () => '', busy: (e) => { box.querySelector('[data-asknumber]').innerHTML = busyHTML([{ by: e.body?.by, at: e.body?.at }]); word('ถามแล้ว เปิดเลขบัญชี'); ok.classList.replace('gk-btn--primary', 'gk-btn--danger'); return ''; },
        again: (e) => { word('ลองใหม่'); return warn(esc(problem(e))); }, stopped: (e) => { ok.hidden = true; return warn(stoppedHTML(e, g.items.length > 1), 'is-bad'); },
        unsure: () => { ok.hidden = true; return warn('<b>ไม่รู้ว่าเปิดเลขบัญชีได้หรือยัง</b> การเชื่อมต่อขาดก่อนได้คำตอบ โหลดรายการใหม่ให้แล้ว ถ้าขึ้นว่าคุณเปิดเลขไว้ ให้เปิดอีกครั้งหรือบอกผล'); } };
      ask = asking({ id, still, reload, again: !!first?.again, send: (sure) => adm(`/money/payout-accounts/${id}/open`, { method: 'POST', body: sure ? { again: true } : {} }), done: (o) => { out = o; close(); },
        show: (as, e) => { const on = as === 'asking'; ok.disabled = on; ok.classList.toggle('gk-is-busy', on); now.innerHTML = SAY[as](e); } });
      ok.addEventListener('click', () => ask.press()); if (!first) ask.press();
    },
    onClose: () => { ask?.leave(); resolve(out); } });
});
const busyHTML = (by) => `${warn(`<b>${by.map(openedBy).join('<br>')}</b><br>ถามก่อนว่าโอนไปแล้วหรือยัง ไม่อย่างนั้นลูกค้าอาจได้เงินสองครั้ง`, 'is-bad')}<p class="cn-muted">เปิดซ้ำแล้ว admin ทุกคนได้อีเมล</p>`;
async function openNumber(g, page) {
  if (inHand.has(g.account.id)) { toast('กำลังถามผู้ให้บริการอยู่ รอสักครู่', { icon: 'info' }); return false; }
  const now = g.account.opened, others = listOf(now).filter((o) => !o.mine);
  const first = others.length ? { title: 'คนอื่นอาจกำลังโอนอยู่', html: busyHTML(others), ok: 'ถามแล้ว เปิดเลขบัญชี', danger: true, again: !now.mine } : now ? null
    : { html: `<p>${whose(g.account)} · ${satang(sum(g.items))}</p><p class="cn-muted">เปิดแล้วลูกค้าเปลี่ยนบัญชีไม่ได้ 1 ชั่วโมง โอนเสร็จแล้วต้องกลับมาบอกผล · การเปิดทุกครั้งอยู่ในประวัติ</p>`, ok: 'เปิดเลขบัญชี' };
  let { x = null, error } = await askNumber(g, first, page); if (error) throw error; if (!x) return false;
  /* what it was opened for, as the server wrote it down: the list on the page may be older */
  let items = g.items; try { const l = (await adm('/money/transfers?opened=1')).items.filter((o) => !o.outcome && o.opened.mine && o.account.id === g.account.id); if (l.length) items = l; } catch { /* as on the page */ }
  if (!page.still()) { x = null; return false; }
  const said = await numberBox(x, items); x = null;   // gone with the box
  if (said === 'done') await doneBox(items, g.account); else if (said) await say(said, items, g.account);
  return true;
}
/** does it → true when the list is to be read again */
async function act(kind, g, d, old, anchor, page) {
  const account = old ? g.before : g.account;
  if (kind === 'approve') return approveMoney({ rows: g.items.map((x) => ({ id: x.send, amount: Number(x.amount), ref: x.ref, reason: x.because, account: x.account.id, to: whose(x.account) })), owner: d.owner.me, anchor, page: 'hand', size: d.size, busy: () => history.replaceState(history.state, '', '#/refunds?show=hand') });
  if (kind === 'open') return openNumber(g, page);
  /* open with others and not with them: they are asked first, before anything is filled in */
  const open = g.outcome ? [] : old ? listOf(g.before.opened) : Array.isArray(g.by) && g.opened ? g.by : listOf(g.account?.opened); let seen = null;
  if (ASKED[kind] && open.length && !open.some((o) => o.mine)) { seen = await askFor(kind, open); if (!seen) return false; }
  if (kind === 'done') return doneBox(g.items, account, seen);
  if (kind === 'refuse') return refuseBox(g);
  if (kind === 'withdraw') return withdraw({ ...g.items[0], id: g.send }, true);
  if (kind === 'enter') { openPayout({ id: g.ref, guest: { first: g.bookedName, last: '' }, payout: { amount: sum(g.items) / 100, account: null } }, anchor, async () => { document.dispatchEvent(new CustomEvent('cn-hand')); }, { to: `/admin/money/transfers/${g.send}/account`, why: 'รู้ได้อย่างไรว่าเป็นลูกค้าคนนี้', accept: 'ลูกค้ายอมรับให้คืนเงินเข้าบัญชีนี้แทนช่องทางที่จ่าย' }); return false; }
  return say(kind, g.items, account, null, seen);
}

const slip = async (id) => { const r = await fetch(`/api/admin/money/transfers/slips/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) throw Object.assign(new Error('slip'), { code: (await r.json().catch(() => null))?.error }); const url = URL.createObjectURL(await r.blob()), pdf = r.headers.get('content-type') === 'application/pdf';
  if (pdf) { const a = document.createElement('a'); a.href = url; a.download = 'slip.pdf'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); return; }
  modal({ title: 'สลิปการโอน', body: C.raw(`<img class="cn-mny__slip" src="${url}" alt="สลิปการโอน">`), onClose: () => URL.revokeObjectURL(url) }); };
const twiceHTML = (x) => `<li class="gk-card cn-adm__item" data-twice="${esc(x.transfer)}"><div class="cn-adm__row"><span><b>${satang(x.amount)}</b> ${C.tag('อาจได้เงินสองครั้ง', 'bad')}<br>${x.ref ? `${refLink(x.ref)} <small class="cn-muted">${esc(x.shop ?? '')}</small>` : ''}</span></div>
    <p>เราโอนไปเมื่อ ${when(x.at)} แล้วผู้ให้บริการแจ้งเมื่อ ${when(x.heardAt)} ว่าคืนสำเร็จด้วย ติดต่อลูกค้าขอเงินคืน 1 ทาง</p><div class="cn-prev__acts">${btn('จบเรื่อง', 'twice')}</div></li>`;
const doneHTML = (x) => `<li class="gk-card cn-adm__item" data-key="${esc(x.key)}"><div class="cn-adm__row"><span><b>${satang(x.amount)}</b> ${C.tag('โอนแล้ว', 'good')}<br>${x.ref ? `${refLink(x.ref)} <small class="cn-muted">${esc(x.shop ?? '')}</small>` : ''}</span><small class="cn-muted">${when(x.transfer.at)}</small></div>
    <p>${x.account ? whose(x.account) : ''}</p><small class="cn-muted">เลขอ้างอิง <span class="cn-mono">${esc(x.transfer.bankRef)}</span> · บันทึกโดย ${esc(x.transfer.by ?? 'ทีมงาน')}${Number(x.transfer.total) > Number(x.amount) ? ` · โอนรวม ${satang(x.transfer.total)}` : ''}</small>${x.transfer.confirmed?.length ? `<p class="cn-muted">ยืนยันตอนบันทึก: ${x.transfer.confirmed.map((w) => esc(TRANSFER_WHY[w] ?? w)).join(' · ')}</p>` : ''}<div class="cn-prev__acts">${C.btn('ดูสลิป', { size: 'sm', icon: 'image', attrs: `data-slip="${esc(x.transfer.id)}"` })}${x.account ? btn('เงินเด้งกลับ', 'bounced') : ''}</div></li>`;

/* ---------- every opening of a number, and what came of it ---------- */
/** those with no word yet, of one account in one: an answer is about the account */
export function waiting(items) {
  const out = new Map(); for (const x of items) { if (x.outcome) continue; const g = out.get(x.account.id) ?? { ...x, key: x.account.id, items: [], by: [] }; out.set(x.account.id, g); if (!g.items.some((i) => i.send === x.send)) g.items.push(x); if (!g.by.some((o) => o.by === x.opened.by && o.at === x.opened.at)) g.by.push(x.opened); }
  for (const g of out.values()) { const last = new Map(); for (const o of g.by) if (!last.has(o.by) || new Date(o.at) < new Date(last.get(o.by).at)) last.set(o.by, o); g.by = [...last.values()].sort((a, b) => b.mine - a.mine); }   // each of them once, since when they first had it
  return [...out.values()];
}
const headOf = (x, amount, tags) => `<div class="cn-adm__row"><span><b>${satang(amount)}</b> ${tags}<br>${x.ref ? `${refLink(x.ref)} <small class="cn-muted">${esc(x.shop ?? '')}</small>` : ''}</span>`;
const stateTag = (x) => C.tag(...stateOf(x.state, !x.outcome));
export const waitHTML = (g) => `<li class="gk-card cn-adm__item" data-key="${esc(g.key)}">${headOf(g, sum(g.items), g.items.length > 1 ? C.tag(`${g.items.length} รายการ`, '') : stateTag(g))}</div>
    ${g.items.length > 1 ? `<ul class="cn-mny__why">${g.items.map((x) => `<li>${satang(x.amount)} ${stateTag(x)}</li>`).join('')}</ul>` : ''}<p>${whose(g.account)}</p>${stopHTML(g.items)}${openers(g.by)}${answers(false, g.by)}</li>`;
export const saidHTML = (x) => `<li class="gk-card cn-adm__item" data-key="${esc(x.key)}">${headOf(x, x.amount, C.tag(...(x.bounced ? BOUNCED : OUTCOME[x.outcome])))}<small class="cn-muted cn-mny__age">${when(x.endedAt)}</small></div>
    <p>${whose(x.account)}</p><small class="cn-muted">${x.opened.mine ? 'คุณ' : esc(x.opened.by ?? 'ทีมงาน')}เปิดเลขเมื่อ ${when(x.opened.at)} · ${esc(x.endedBy ?? 'ทีมงาน')} บอกผล${x.reason ? `: ${esc(x.reason)}` : ''}${x.bounced ? ` · เงินเด้งกลับเมื่อ ${when(x.bounced.at)}${x.bounced.reason ? `: ${esc(x.bounced.reason)}` : ''}` : ''} · ตอนนี้: ${STATE[x.state]?.[0] ?? 'ต้องให้คนตรวจ'}</small>
    ${x.outcome === 'sent' ? '' : `${STOP[x.state] ? stopHTML([x]) : ''}<div class="cn-prev__acts">${btn('ที่จริงโอนไปแล้ว', 'done')}</div>`}</li>`;

/** the three lists, in `out` → { load, close } · view: which of them first */
export function handTransfers(out, app, view = 'now') {
  let open = true, d = null, groups = [], busy = false, turn = 0, size = STEP_OF;
  const PATH = { now: () => `/money/transfers?limit=${size}`, opened: () => '/money/transfers?opened=1', done: () => '/money/transfers?done=1' }, SHOWN = { now: 'hand', opened: 'opened', done: 'transferred' };
  const go = (v) => { view = v; size = STEP_OF; history.replaceState(history.state, '', `#/refunds?show=${SHOWN[v]}`); return load(); };
  const nowHTML = () => `${d.unanswered ? `<div class="gk-card cn-mny__yes"><span>เปิดเลขบัญชีไปแล้วยังไม่บอกผล <b>${d.unanswered.toLocaleString('th-TH')} รายการ</b></span>${C.btn('ไปบอกผล', { size: 'sm', variant: 'primary', attrs: 'data-go="opened"' })}</div>` : ''}
      ${d.from ? warn(d.owner.me ? `วิธีเข้าของคุณเพิ่งเพิ่มหรือเพิ่งถูกล้าง อนุมัติคนเดียวได้ตั้งแต่ ${when(d.from)}` : `คุณยังอนุมัติไม่ได้จนถึง ${when(d.from)}`) : ''}
      ${groups.length ? `<ul class="cn-adm__list">${groups.map((g) => groupHTML(g, d)).join('')}</ul>${d.more ? moreHTML(d.more, 'รายการ', 'แสดงที่ค้างนานสุดก่อน') : ''}` : C.empty('check', 'ไม่มีรายการที่ต้องโอนเอง', '')}`;
  const openedHTML = () => { const w = groups.filter((g) => !g.outcome), s = groups.filter((g) => g.outcome); return `${w.length ? `<ul class="cn-adm__list" data-kind="waiting">${w.map(waitHTML).join('')}</ul>` : C.empty('check', 'บอกผลครบทุกรายการแล้ว', '')}${s.length ? `<h2 class="cn-h3">บอกผลแล้วใน 90 วัน</h2><ul class="cn-adm__list" data-kind="said">${s.map(saidHTML).join('')}</ul>` : ''}`; };
  const draw = () => {
    groups = view === 'now' ? together(d.items) : view === 'opened' ? [...waiting(d.items), ...d.items.filter((x) => x.outcome).map((x, i) => ({ ...x, key: `said-${i}`, items: [x] }))] : d.items.map((x) => ({ ...x, key: x.send, items: [x] }));
    const count = (n) => (n ? ` ${n.toLocaleString('th-TH')}` : '');
    out.innerHTML = `<div class="cn-prev__acts cn-mny__sub">${C.seg('hand', [['now', 'รอโอน'], ['opened', `รอบอกผล${count(d.unanswered)}`], ['done', 'โอนแล้ว']], view, { size: 'sm' })}</div>
      ${d.twice?.length ? `<h2 class="cn-h3">ลูกค้าอาจได้เงินสองครั้ง</h2><ul class="cn-adm__list">${d.twice.map(twiceHTML).join('')}</ul><h2 class="cn-h3">รายการโอน</h2>` : ''}
      ${view === 'now' ? nowHTML() : view === 'opened' ? openedHTML() : groups.length ? `<ul class="cn-adm__list">${groups.map(doneHTML).join('')}</ul>${groups.length >= 100 ? '<p class="cn-muted">แสดง 100 รายการล่าสุด รายการเก่ากว่านี้ค้นด้วยเลขการจอง</p>' : ''}` : C.empty('check', 'ยังไม่เคยโอนเอง', '')}`;
    C.bindSeg(out, (_, v) => go(v));
  };
  const load = async (quiet = false, anyway = false) => { const n = ++turn; let r; try { r = await adm(PATH[view]()); r.size = size; } catch (e) { if (open && n === turn && !quiet) out.innerHTML = C.empty('alert', 'โหลดรายการไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return false; } if (open && n === turn && !(quiet && busy && !anyway)) { d = r; tellLeft(d.unanswered, app); draw(); } return open && n === turn; };
  const twiceDone = async (id) => { const reason = await askReason({ title: 'จบเรื่องนี้', label: 'เหตุผล (อยู่ในประวัติการแก้ไข)', body: 'ไม่มีเงินขยับ กดเมื่อได้เงินคืนจากลูกค้าหรือตกลงกันแล้ว', ok: 'จบเรื่อง', placeholder: 'เช่น ลูกค้าโอนคืนมาแล้ว' }); if (!reason) return false; await adm(`/money/transfers/twice/${id}/done`, { method: 'POST', body: { reason } }); toast('จบเรื่องแล้ว', { icon: 'check' }); return true; };
  /** what the server refuses, said once, and the list read again */
  const refused = async (e) => { if (e.code === 'answer_first') answerFirst(e); else toast(e.code === 'items_changed' ? 'รายการเปลี่ยนแล้ว โหลดรายการใหม่ให้แล้ว' : problem(e), { warn: true }); await load(true); };
  const click = async (e) => {
    const to = e.target.closest('[data-go]'); if (to) { go(to.dataset.go); return; }
    const m = e.target.closest('[data-more]'); if (m) { m.disabled = true; size += STEP_OF; load(); return; }
    const s = e.target.closest('[data-slip]'); if (s) { try { await slip(s.dataset.slip); } catch (x) { toast(problem(x), { warn: true }); } return; }
    const b = e.target.closest('[data-hand]'); if (!b || busy) return; busy = true; let did = false, bad = null;
    try {
      const t = b.closest('[data-twice]'), g = t ? null : groups.find((x) => x.key === b.closest('[data-key]').dataset.key);
      if (t) did = await twiceDone(t.dataset.twice); else if (g) did = b.dataset.hand === 'bounced' ? await say('failed', g.items, g.account, g.transfer) : await act(b.dataset.hand, g, d, b.closest('[data-of]')?.dataset.of === 'before', b, { still: () => open, reload: () => { if (open) load(true, true); } });
    } catch (x) { bad = x; }
    busy = false; if (bad) await refused(bad); else if (did) await load(true);
  };
  const again = () => load(); out.addEventListener('click', click); document.addEventListener('cn-hand', again);
  const back = view === 'now' ? approveKept('hand') : null, asked = () => d.items.filter((x) => x.state === 'approve' && x.account).map((x) => ({ id: x.send, amount: Number(x.amount), account: x.account.id })); if (back) size = Math.max(size, back.size);
  reach(back, { load, rows: asked, more: () => d.more, grow: () => size < MOST && (size = Math.min(MOST, size + STEP_OF)) }).then(async (ok) => {   // back from signing in anew: asked once more
    if (!ok || !back || !open || !d.owner?.me) return; busy = true;
    try { await back.ask(asked(), { still: () => open, size }); } catch (e) { toast(problem(e), { warn: true }); }
    busy = false; await load();
  });
  return { load, close: () => { open = false; out.removeEventListener('click', click); document.removeEventListener('cn-hand', again); } };
}
