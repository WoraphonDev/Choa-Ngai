/* หลังบ้าน › รออนุมัติ (server/admin/approvals.js; KickRent 3.13, 3.15): money going out that waits for a yes. The owner alone, many at once, confirming who they are
   anew every time after seeing what they approve; or two other admins. The database decides who counts, and asks again just before the money goes. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, satang, when, who } from '../lib.js';
import { because, refLink, warn, withdraw } from '../money-acts.js';
import { STEP_OF, moreHTML } from './refunds.js';
import { confirmIdentity } from '../../../reauth.js';
import { esc, icon } from '../../../ui.js';

/* why a person has to say yes */
const NEEDS = { review: 'คืนเงินที่รอตรวจ', off_rule: 'คืนนอกกติกา', retry: 'ลองคืนใหม่', not_refunded: 'ยังไม่ได้คืน ส่งใหม่', dispute: 'คืนต่อหลังลูกค้าโต้แย้ง', close: 'ปิดเรื่องโต้แย้ง ไม่คืน' };
/* what was asked for, over a sign-in that loads the page again, and only over that: { ask, reason, user, items: [{ id, amount }], until }. Read once: whatever is said then, it is gone.
   Nothing is approved by it alone: they are asked once more (stillSure) */
const ASK = 'cn-approve-ask', AT_ONCE = 100;   // the server takes so many at once (approvals.js)
const keep = (k) => { try { sessionStorage.setItem(ASK, JSON.stringify(k)); } catch { /* no storage: they ask for it again */ } }, forget = () => { try { sessionStorage.removeItem(ASK); } catch { /* there is none */ } };
const kept = () => { try { const k = JSON.parse(sessionStorage.getItem(ASK) || 'null'); forget(); return k && k.user === who.user?.id && k.until > Date.now() ? k : null; } catch { return null; } };
const itemHTML = (x, owner, open, picked) => {
  const missing = 2 - x.by.length, can = open && !x.stopped && (owner.me || !x.mine);
  return `<li class="gk-card cn-adm__item ${picked ? 'is-picked' : ''}" data-id="${esc(x.id)}">
    <div class="cn-adm__row"><span class="cn-mny__pick">${can ? C.chk(picked, `เลือก ${x.ref ?? ''} ${satang(x.amount)}`, 'data-pick') : ''}<span><b>${satang(x.amount)}</b> ${C.tag(NEEDS[x.needs] ?? 'เกินเพดานของวัน', x.needs === 'dispute' ? 'bad' : 'warn')}<br>
      ${x.ref ? `${refLink(x.ref)} <small class="cn-muted">${esc(x.shop ?? '')}</small>` : '<small class="cn-muted">ไม่รู้ว่าเป็นของการจองไหน</small>'}</span></span>
      <small class="cn-muted">${when(x.since)}</small></div>
    ${because(x.reason) && x.reason !== x.needs ? `<p>${because(x.reason)}</p>` : ''}
    ${x.asked ? `<p class="cn-adm__note">${icon('user')}<span>${esc(x.asked.reason)}<small>${esc(x.asked.by)} สั่ง</small></span></p>` : ''}
    ${x.mayPayTwice ? warn('<b>อาจจ่ายสองครั้ง</b> ตอนที่สั่ง ผู้ให้บริการยังแสดงว่าลูกค้าโต้แย้งอยู่', 'is-bad') : ''}${x.stopped ? warn('หยุดอยู่ อนุมัติไม่ได้ ดูที่ <a href="#/refunds">เงินที่ต้องคืน</a>') : ''}
    <small class="cn-muted">${x.by.length ? `อนุมัติแล้ว: ${x.by.map((p) => `${esc(p.name ?? 'ทีมงาน')} ${when(p.at)}`).join(', ')} · ขาดอีก ${missing} คน${owner.set ? ' หรือเจ้าของ' : ''}` : `ยังไม่มีใครอนุมัติ · ต้องการ${owner.set ? 'เจ้าของ หรือ' : ''} admin 2 คน`}${x.mine && !owner.me ? ' · คุณอนุมัติแล้ว' : ''}</small>${x.canWithdraw ? `<div class="cn-prev__acts">${C.btn('ถอนคำขอ', { size: 'sm', attrs: 'data-withdraw' })}</div>` : ''}</li>`;
};

/** what is approved, once more, and why → { reason } or null */
const sure = (rows, total, alone) => new Promise((resolve) => {
  let out = null; const twice = rows.some((x) => x.mayPayTwice);
  modal({
    title: `อนุมัติเงินออก ${satang(total)}`,
    body: C.raw(`<p class="cn-muted">${rows.length} รายการ · ${alone ? 'อนุมัติคนเดียว admin ทุกคนได้อีเมล' : 'ครบ 2 คนแล้วระบบส่งเอง'}</p><ul class="cn-mny__list">${rows.map((x) => `<li><span>${x.ref ? refLink(x.ref, true) : 'ไม่รู้การจอง'} <small class="cn-muted">${NEEDS[x.needs] ?? because(x.reason)}</small></span><b>${satang(x.amount)}</b></li>`).join('')}</ul>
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

export default {
  head: () => ({ eyebrow: 'การเงิน', title: 'รออนุมัติ', sub: 'เงินออกที่ต้องมีคนอนุมัติก่อนส่ง' }),
  body: () => '<div class="cn-drafts" data-approvals><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el) {
    const out = el.querySelector('[data-approvals]'), picked = new Set(); let open = true, d = null, busy = false, size = STEP_OF;
    const rows = () => d.items.filter((x) => picked.has(x.id)), total = (a) => a.reduce((n, x) => n + x.amount, 0);
    const bar = () => { const a = rows(), b = out.querySelector('[data-bar]'); if (!b) return; b.querySelector('[data-sum]').textContent = a.length ? `เลือก ${a.length} รายการ รวม ${satang(total(a))}` : 'เลือกรายการที่จะอนุมัติ'; b.querySelector('[data-ok]').disabled = !a.length || busy; if (a.length && !b.classList.contains('is-on')) b.style.minHeight = `${b.offsetHeight}px`; b.classList.toggle('is-on', a.length > 0); /* its place is kept: nothing moves when it goes to the foot of a phone */ };
    const draw = () => {
      const may = !d.from, can = d.items.filter((x) => may && !x.stopped && (d.owner.me || !x.mine)); for (const id of [...picked]) if (!can.some((x) => x.id === id)) picked.delete(id);
      out.innerHTML = `${!may ? warn(d.owner.me ? `วิธีเข้าของคุณเพิ่งเพิ่มหรือเพิ่งถูกล้าง อนุมัติคนเดียวได้ตั้งแต่ ${when(d.from)} ระหว่างนี้ให้ admin อื่นอนุมัติให้ครบ 2 คน` : `คุณยังอนุมัติไม่ได้ เพราะเป็น admin ไม่ครบ 7 วัน หรือวิธีเข้าเพิ่งเพิ่มไม่ครบ 24 ชั่วโมง อนุมัติได้ตั้งแต่ ${when(d.from)}`) : ''}
        ${can.length ? `<div data-barbox><div class="gk-card cn-mny__bar" data-bar><label class="cn-bkact__agree">${C.chk(can.slice(0, AT_ONCE).every((x) => picked.has(x.id)), can.length > AT_ONCE ? `เลือก ${AT_ONCE} รายการแรก` : 'เลือกทั้งหมด', 'data-all')}<span>${can.length > AT_ONCE ? `เลือก ${AT_ONCE} รายการแรก` : 'เลือกทั้งหมด'}</span></label><div class="cn-mny__foot"><span data-sum></span>${C.btn('อนุมัติที่เลือก', { variant: 'primary', icon: 'check', attrs: 'data-ok' })}</div></div></div>` : ''}
        ${d.items.length ? `<ul class="cn-adm__list">${d.items.map((x) => itemHTML(x, d.owner, may, picked.has(x.id))).join('')}</ul>${d.more ? moreHTML(d.more, 'รายการ', 'แสดงที่รอนานสุดก่อน') : ''}` : C.empty('check', 'ไม่มีรายการรออนุมัติ', 'รายการที่เกินเพดานของวัน หรือที่ทีมงานสั่งคืน จะมาอยู่ที่นี่')}`;
      const mark = (b, on) => { const li = b.closest('[data-id]'); b.setAttribute('aria-checked', String(on)); li.classList.toggle('is-picked', on); if (on) picked.add(li.dataset.id); else picked.delete(li.dataset.id); };
      C.bindChecks(out, (b, on) => {
        const every = out.querySelector('[data-all]'), each = [...out.querySelectorAll('[data-pick]')], first = each.slice(0, AT_ONCE);
        if (b === every) each.forEach((x, i) => mark(x, on && i < AT_ONCE));
        else if (on && picked.size >= AT_ONCE) { mark(b, false); toast(`อนุมัติได้ครั้งละไม่เกิน ${AT_ONCE} รายการ`, { warn: true }); } else mark(b, on);
        every.setAttribute('aria-checked', String(first.every((x) => x.getAttribute('aria-checked') === 'true'))); bar();
      });
      bar();
    };
    const load = async (quiet = false) => { let r; try { r = await adm(`/approvals?limit=${size}`); } catch (e) { if (open && !quiet) out.innerHTML = C.empty('alert', 'โหลดรายการไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return; } if (open && !busy) { d = r; draw(); } };
    const alone = async (ask, reason) => { const { count } = await adm('/approvals/alone', { method: 'POST', body: { ask, reason } }); toast(`อนุมัติแล้ว ${count} รายการ`, { icon: 'check' }); picked.clear(); };
    const asOwner = async (items, reason, anchor) => {
      const { ask, expiresAt } = await adm('/approvals/ask', { method: 'POST', body: { items } }), k = { ask, reason, user: who.user?.id, items, until: new Date(expiresAt).getTime() };
      if (await confirmIdentity({ what: `อนุมัติเงินออก ${satang(total(items))}`, anchor, once: true, leave: { go: () => keep(k), stay: forget } })) await alone(ask, reason);
    };
    const approve = async (anchor) => {
      const a = rows(), items = a.map(({ id, amount }) => ({ id, amount })), said = await sure(a, total(a), d.owner.me); if (!said) return;
      busy = true; bar();
      try {
        if (d.owner.me) {
          await asOwner(items, said.reason, anchor);
        } else { const { items: got } = await adm('/approvals', { method: 'POST', body: { items, reason: said.reason } }), left = got.filter((x) => x.status !== 'ready').length; toast(left ? `อนุมัติแล้ว ยังขาดอีก 1 คน ${left} รายการ` : 'อนุมัติครบแล้ว ระบบกำลังส่ง', { icon: 'check' }); picked.clear(); }
      } catch (e) { toast(problem(e), { warn: true }); }
      busy = false; await load();
    };
    out.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) load(); const m = e.target.closest('[data-more]'); if (m && !busy) { m.disabled = true; size += STEP_OF; load(); } const b = e.target.closest('[data-ok]'); if (b && !busy) approve(b); const w = e.target.closest('[data-withdraw]'); if (w && !busy) withdraw(d.items.find((x) => x.id === w.closest('[data-id]').dataset.id)).then((did) => did && load()); });
    /* back from signing in anew: asked once more, for what still waits. As it was asked for, that sign-in approves it; anything else needs another */
    const was = kept(); (async () => {
      await load(); if (!was || !open || !d?.owner.me) return;
      const left = d.items.filter((x) => !x.stopped && was.items.some((i) => i.id === x.id)), go = await stillSure(was, left); if (!go || !open) return;
      busy = true; bar();
      try { if (go === 'as asked') await alone(was.ask, was.reason); else await asOwner(left.map(({ id, amount }) => ({ id, amount })), was.reason); } catch (e) { toast(problem(e), { warn: true }); }
      busy = false; await load();
    })();
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !busy && !picked.size && !document.querySelector('[role="dialog"]')) load(true); }, 30_000);
    return () => { open = false; clearInterval(timer); };
  },
};
