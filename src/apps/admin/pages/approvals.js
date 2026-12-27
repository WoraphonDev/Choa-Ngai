/* หลังบ้าน › รออนุมัติ (server/admin/approvals.js; KickRent 3.13, 3.15): money going out that waits for a yes. The owner alone, many at once, confirming who they are
   anew every time after seeing what they approve; or two other admins. The database decides who counts, and asks again just before the money goes. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { adm, problem, satang, when } from '../lib.js';
import { AT_ONCE, NEEDS, approveKept, approveMoney, reach } from '../approve-money.js';
import { because, refLink, warn, withdraw } from '../money-acts.js';
import { MOST, STEP_OF, moreHTML } from './refunds.js';
import { esc, icon } from '../../../ui.js';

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
    const load = async (quiet = false) => { let r; try { r = await adm(`/approvals?limit=${size}`); } catch (e) { if (open && !quiet) out.innerHTML = C.empty('alert', 'โหลดรายการไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return false; } if (open && !busy) { d = r; draw(); } return open; };
    const at = () => { busy = true; bar(); };
    const approve = async (anchor) => {
      try { if (await approveMoney({ rows: rows(), owner: d.owner.me, anchor, page: 'approvals', size, busy: at })) picked.clear(); } catch (e) { toast(problem(e), { warn: true }); }
      busy = false; await load();
    };
    out.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) load(); const m = e.target.closest('[data-more]'); if (m && !busy) { m.disabled = true; size += STEP_OF; load(); } const b = e.target.closest('[data-ok]'); if (b && !busy) approve(b); const w = e.target.closest('[data-withdraw]'); if (w && !busy) withdraw(d.items.find((x) => x.id === w.closest('[data-id]').dataset.id)).then((did) => did && load()); });
    const back = approveKept('approvals'); if (back) size = Math.max(size, back.size);   // back from signing in anew: asked once more
    reach(back, { load, rows: () => d.items, more: () => d.more, grow: () => size < MOST && (size = Math.min(MOST, size + STEP_OF)) }).then(async (ok) => {
      if (!ok || !back || !open || !d.owner.me) return;
      try { await back.ask(d.items.filter((x) => !x.stopped), { busy: at, still: () => open, size }); } catch (e) { toast(problem(e), { warn: true }); }
      busy = false; await load();
    });
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !busy && !picked.size && !document.querySelector('[role="dialog"]')) load(true); }, 30_000);
    return () => { open = false; clearInterval(timer); };
  },
};
