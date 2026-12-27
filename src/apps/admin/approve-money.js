/* Saying yes to money going out, from either page of it (server/admin/approvals.js): what is approved once more, why, and for the owner alone who they are, anew every
   time. rows: { id, amount, ref, needs, reason, account?, to? } · account: of one the team transfers itself, to this account and no other (transfers.js) · to: it, in words */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, satang, who } from './lib.js';
import { because, refLink, warn } from './money-acts.js';
import { confirmIdentity } from '../../reauth.js';
import { esc, icon } from '../../ui.js';

/* why a person has to say yes */
export const NEEDS = { review: 'คืนเงินที่รอตรวจ', off_rule: 'คืนนอกกติกา', retry: 'ลองคืนใหม่', not_refunded: 'ยังไม่ได้คืน ส่งใหม่', dispute: 'คืนต่อหลังลูกค้าโต้แย้ง', close: 'ปิดเรื่องโต้แย้ง ไม่คืน', split: 'ส่วนที่เหลือ หลังพบว่าคืนไปแล้วบางส่วน' };
/** the server takes so many at once (approvals.js) */
export const AT_ONCE = 100;
/* what was asked for, over a sign-in that loads the page again, and only over that: { page, size, ask, reason, user, items: [{ id, amount, account? }], until }. Read once: whatever is said then, it is gone.
   Nothing is approved by it alone: they are asked once more (stillSure) */
const ASK = 'cn-approve-ask';
const keep = (k) => { try { sessionStorage.setItem(ASK, JSON.stringify(k)); } catch { /* no storage: they ask for it again */ } }, forget = () => { try { sessionStorage.removeItem(ASK); } catch { /* there is none */ } };
const kept = (page) => { try { const k = JSON.parse(sessionStorage.getItem(ASK) || 'null'); forget(); return k && k.page === page && k.user === who.user?.id && k.until > Date.now() ? k : null; } catch { return null; } };
const total = (a) => a.reduce((n, x) => n + x.amount, 0), sent = (rows) => rows.map(({ id, amount, account }) => ({ id, amount, ...(account && { account }) }));

/** what is approved, once more, and why → { reason } or null */
const sure = (rows, total, alone) => new Promise((resolve) => {
  let out = null; const twice = rows.some((x) => x.mayPayTwice);
  modal({
    title: `อนุมัติเงินออก ${satang(total)}`,
    body: C.raw(`<p class="cn-muted">${rows.length} รายการ · ${alone ? 'อนุมัติคนเดียว admin ทุกคนได้อีเมล' : rows[0].account ? 'ครบ 2 คนแล้วทีมงานโอนได้' : 'ครบ 2 คนแล้วระบบส่งเอง'}</p><ul class="cn-mny__list">${rows.map((x) => `<li><span>${x.ref ? refLink(x.ref, true) : 'ไม่รู้การจอง'} <small class="cn-muted">${NEEDS[x.needs] ?? because(x.reason)}${x.to ? ` · ${x.to}` : ''}</small></span><b>${satang(x.amount)}</b></li>`).join('')}</ul>
      ${twice ? `${warn('<b>มีรายการที่อาจจ่ายสองครั้ง</b> ธนาคารอาจคืนเงินให้ลูกค้าไปแล้ว', 'is-bad')}<label class="cn-bkact__agree">${C.chk(false, 'เข้าใจว่าอาจจ่ายสองครั้ง', 'data-twice')}<span>เข้าใจว่าลูกค้าอาจได้เงินสองครั้ง</span></label>` : ''}
      <label class="gk-field"><span>เหตุผล (อยู่ในประวัติการแก้ไข)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" placeholder="เช่น ตรวจกับการจองแล้ว ยอดตรง"></textarea></label>
      ${alone ? `<p class="cn-busy cn-busy--info">${icon('lock')}<span>กดแล้วต้องยืนยันตัวใหม่ด้วย passkey หรือแอปทุกครั้ง</span></p>` : ''}`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn(alone ? 'ยืนยันตัวและอนุมัติ' : 'อนุมัติ', { variant: 'primary', attrs: `data-ok ${twice ? 'disabled' : ''}` })}`),
    onMount: (box, close) => {
      const why = box.querySelector('textarea'), ok = box.querySelector('[data-ok]'); why.addEventListener('input', () => why.setCustomValidity('')); C.bindChecks(box, (b, on) => { ok.disabled = !on; });
      ok.addEventListener('click', () => { if (why.value.trim().length < 5) { why.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); why.reportValidity(); return; } out = { reason: why.value.trim() }; close(); });
    },
    onClose: () => resolve(out),
  });
});

/** back from signing in anew: is it still to be approved? left: what of it still waits, as it is now → true or false */
const stillSure = (k, left) => new Promise((resolve) => {
  let out = false; const sum = left.reduce((n, x) => n + x.amount, 0), gone = k.items.filter((i) => !left.some((x) => x.id === i.id)).length, other = left.filter((x) => k.items.find((i) => i.id === x.id).amount !== x.amount).length, same = !gone && !other;
  modal({
    title: 'อนุมัติเงินออกต่อไหม',
    body: C.raw(`${left.length ? `<p>ที่คุณขออนุมัติไว้ก่อนเข้าสู่ระบบใหม่ ยังรออยู่ <b>${left.length} รายการ</b> รวม <b>${satang(sum)}</b></p>` : '<p>รายการที่คุณขออนุมัติไว้ ไม่ได้รออนุมัติแล้วทุกรายการ</p>'}
      ${same || !left.length ? '' : warn(`${[gone && `${gone} รายการไม่ได้รออนุมัติแล้ว`, other && `${other} รายการยอดเปลี่ยนไป`].filter(Boolean).join(' · ')} กดอนุมัติแล้วต้องยืนยันตัวอีกครั้ง`)}<p class="cn-muted">เหตุผล: ${esc(k.reason)}</p>`),
    foot: C.raw(left.length ? `${C.btn('ไม่อนุมัติ', { attrs: 'data-close' })}${C.btn('อนุมัติ', { variant: 'primary', attrs: 'data-ok' })}` : C.btn('ปิด', { attrs: 'data-close' })),
    onMount: (box, close) => box.querySelector('[data-ok]')?.addEventListener('click', () => { out = same ? 'as asked' : 'anew'; close(); }),
    onClose: () => resolve(out),
  });
});

const alone = async (ask, reason) => { const { count } = await adm('/approvals/alone', { method: 'POST', body: { ask, reason } }); toast(`อนุมัติแล้ว ${count} รายการ`, { icon: 'check' }); };
const asOwner = async (items, reason, anchor, page, size) => {
  const { ask, expiresAt, total: sum, count } = await adm('/approvals/ask', { method: 'POST', body: { items } }); if (sum !== total(items) || count !== items.length) throw Object.assign(new Error('items_changed'), { code: 'items_changed' });   // what is approved is what was shown
  const k = { page, size, ask, reason, user: who.user?.id, items, until: new Date(expiresAt).getTime() };
  if (!await confirmIdentity({ what: `อนุมัติเงินออก ${satang(total(items))}`, anchor, once: true, leave: { go: () => keep(k), stay: forget } })) return false;
  await alone(ask, reason); return true;
};
/** → true when it was sent. Throws what the server refuses · page, size: whose it is and how many it shows, for coming back to it · busy(): it is on its way */
export async function approveMoney({ rows, owner, anchor, page, size = 0, busy = () => {} }) {
  const said = await sure(rows, total(rows), owner); if (!said) return false;
  busy(); if (owner) return asOwner(sent(rows), said.reason, anchor, page, size);
  const { items: got } = await adm('/approvals', { method: 'POST', body: { items: sent(rows), reason: said.reason } }), left = got.filter((x) => !['ready', 'transfer'].includes(x.status)).length;
  toast(left ? `อนุมัติแล้ว ยังขาดอีก 1 คน ${left} รายการ` : rows[0].account ? 'อนุมัติครบแล้ว รอทีมงานโอน' : 'อนุมัติครบแล้ว ระบบกำลังส่ง', { icon: 'check' }); return true;
}
/** back from signing in anew, on the page it was asked for: null, or
    size       how many the list had shown when it was asked for
    has(rows)  whether all that was asked for is among them (rows: { id, account? })
    ask(rows)  asks once more, for what of it still waits, as it is now. As it was asked for, that sign-in approves it; anything else needs another. One to another account is not the same */
export function approveKept(page) {
  const k = kept(page); if (!k) return null; const same = (x) => k.items.some((i) => i.id === x.id && i.account === x.account);
  return { size: k.size || 0, has: (rows) => rows.filter(same).length === k.items.length, ask: async (rows, { busy = () => {}, still = () => true, size = 0 } = {}) => {
    const left = rows.filter(same), go = await stillSure(k, left); if (!go || !still()) return;
    busy(); if (go === 'as asked') await alone(k.ask, k.reason); else await asOwner(sent(left), k.reason, null, page, size);
  } };
}
/** reads the list until all that was asked for is in it, or there is no more of it: what is only further down is not taken for gone · load() → false when it could not be read · rows(), more(): as read ·
    grow() → false when no more can be shown */
export async function reach(back, { load, rows, more, grow }) { let ok = await load(); while (ok && back && more() && !back.has(rows()) && grow()) ok = await load(); return ok; }
