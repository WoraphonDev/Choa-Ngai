/* The shop's bell (design B): "ต้องจัดการ" on top, what waits on the team now, each with its button that works right
   there (a bike found for an overbooking, a reply to a message or a question); "ล่าสุด" below, what happened, the kit's
   notification feed. Opens by the bell (a popover; on phones the kit's bottom sheet) and leaves the page where it was.
   The rows come from core.notifications with shop_id (server/lib/shop-bell.js, 0037); the to-dos from what the shop's
   site has loaded already (overbookings, conversations) and the open questions. */
import * as C from '@gecko-ui-kit/components';
import { config, modal, popover, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { settleOverbooking } from '../../api/pms.js';
import { quiet, randomKey } from '../../remote.js';
import { T } from '../../i18n.js';
import { errorText } from '../../error-words.js';

const ICON = { booking: 'calendar', message: 'chat', review: 'star', question: 'help', system: 'info', pms: 'alert' };
const TONE = { booking: 'accent', message: 'indigo', review: 'amber', question: 'teal', pms: 'bad' };
const PER_KIND = 3;   // to-dos of one kind in the bell; the page has the rest
const esc = C.esc;

/* "45 นาที", "2 ชม. 10 นาที": how long something has waited, or is left */
const span = (ms) => {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60000)), h = Math.floor(m / 60);
  if (h >= 24) return T('{n} วัน', { n: Math.floor(h / 24) });
  return h ? (m % 60 ? T('{h} ชม. {m} นาที', { h, m: m % 60 }) : T('{h} ชม.', { h })) : T('{m} นาที', { m });
};
const models = (o) => (o.pmsShort || []).map((s) => `${s.model} ${T('{n} คัน', { n: s.qty })}`).join(', ');

/** what waits on the team now: [{ key, kind, title, body, acts, …ids }] */
async function todos() {
  const out = [];
  for (const o of store.overbookings().slice(0, PER_KIND)) {
    const left = new Date(o.overbooking?.deadline) - Date.now();
    if (o.overbooking?.cannotSupply) { out.push({ key: `over:${o.id}`, kind: 'pms', id: o.id, title: T('จัดรถให้ไม่ได้ {id}', { id: o.id }), body: T('รอลูกค้าย้ายร้านหรือยกเลิก'), acts: [['open', T('ดูการจอง'), 'ghost']] }); continue; }
    out.push({ key: `over:${o.id}`, kind: 'pms', id: o.id, title: T('จองซ้อน {id}', { id: o.id }),
      body: o.overbooking?.late || left <= 0 ? T('เลยเวลาแล้ว ลูกค้ายกเลิกฟรีหรือย้ายร้านได้') : `${T('PMS ไม่มี {bikes} ว่าง', { bikes: models(o) || T('รถ') })} · ${T('เหลือ {t}', { t: span(left) })}`,
      acts: [['found', T('หารถได้แล้ว'), 'primary'], ['open', T('ดูการจอง'), 'ghost']] });
  }
  store.guestThreads().filter((x) => store.partnerUnread(x.id) && x.messages.at(-1)?.from === 'guest').slice(0, PER_KIND).forEach((x) => {
    const last = x.messages.at(-1);
    out.push({ key: `msg:${x.id}`, kind: 'message', id: x.id, title: T('{name} รอคำตอบ {t}', { name: x.name, t: span(Date.now() - new Date(last.time)) }),
      body: last.text, acts: [['reply', T('ตอบ'), 'primary']] });
  });
  if (store.questionsOpen()) {
    const { list } = await store.partnerQuestions({ filter: 'open', limit: PER_KIND }).catch(() => ({ list: [] }));
    list.forEach((q) => out.push({ key: `q:${q.id}`, kind: 'question', id: q.id, title: T('คำถามยังไม่ได้ตอบ'), body: q.q, acts: [['reply', T('ตอบ'), 'primary']] }));
  }
  return out;
}

const rowHTML = (t) => `<li class="gk-nf__row gk-is-unread cn-btodo" data-key="${esc(t.key)}">
  <div class="gk-nf__in">
    <span class="gk-nf__lead"><span class="gk-nf__ic gk-nf__tone--${TONE[t.kind]}">${C.icon(ICON[t.kind])}</span></span>
    <div class="gk-nf__text">
      <span class="gk-nf__title"><b>${esc(t.title)}</b></span>
      <p class="gk-nf__body">${esc(t.body || '')}</p>
      <div class="gk-nf__acts">${t.acts.map(([id, label, variant]) => C.btn(esc(label), { variant, size: 'sm', cls: 'gk-nf__act', attrs: `data-act="${id}"` })).join('')}</div>
    </div>
  </div></li>`;

const replyHTML = (t) => `<form class="cn-btodo__reply" novalidate>
  <textarea class="gk-input" name="text" rows="3" maxlength="${t.kind === 'question' ? 1000 : 4000}" aria-label="${esc(T('คำตอบ'))}"
    placeholder="${esc(t.kind === 'question' ? T('คำตอบจะแสดงในหน้าร้าน ทุกคนเห็นได้') : T('พิมพ์คำตอบถึงลูกค้า'))}"></textarea>
  <p class="cn-btodo__err" hidden>${T('พิมพ์คำตอบก่อน')}</p>
  <div class="gk-nf__acts">${C.btn(T('ส่ง'), { variant: 'primary', size: 'sm', type: 'submit', cls: 'gk-nf__act' })}${C.btn(T('ยกเลิก'), { variant: 'ghost', size: 'sm', attrs: 'data-act="cancel"' })}</div>
</form>`;

/* the to-do is done: the row says so for a moment, then goes */
const finish = (li, text, wrap) => {
  li.querySelector('.gk-nf__text').innerHTML = `<span class="gk-nf__title">${esc(text)}</span>`;
  li.classList.remove('gk-is-unread');
  setTimeout(() => {
    li.remove();
    const left = wrap.querySelectorAll('.cn-btodo').length;
    const head = wrap.querySelector('[data-todo-head]');
    if (head) { head.hidden = !left; head.textContent = `${T('ต้องจัดการ')} · ${left}`; }
  }, 1400);
};

export function openShopBell(btn, app) {
  const phone = innerWidth < (config.mobile || 760);
  const html = C.raw(`<div class="cn-sbell gk-nf gk-nf--plain">
    <div class="gk-nf__head">${phone ? '<span></span>' : `<span class="gk-nf__h">${T('การแจ้งเตือน')}</span>`}
      <button type="button" class="gk-nf__all" data-all ${store.shopBellUnread() ? '' : 'hidden'}>${T('อ่านทั้งหมด')}</button></div>
    <div class="cn-sbell__scroll">
      <p class="gk-nf__gh" data-todo-head hidden></p>
      <ul class="gk-nf__list" data-todos></ul>
      <p class="gk-nf__gh">${T('ล่าสุด')}</p>
      <div data-recent></div>
    </div></div>`);

  const mount = async (el, close) => {
    const wrap = el.querySelector('.cn-sbell');
    const go = (link) => { close?.(); location.hash = link.replace(/^\/partner\/?/, '') || '#/overview'; };   // a row is a link to its page
    /* ล่าสุด: the kit's feed, one list, no tabs (the head above has "read all") */
    const items = () => store.shopBell().map((n) => ({ id: n.id, time: n.time, title: n.title, body: n.body, read: n.read, icon: ICON[n.kind] || 'bell', tone: TONE[n.kind] || 'plain', link: n.link }));
    const feed = C.notifications(wrap.querySelector('[data-recent]'), {
      plain: true, height: 0, group: false, header: false, tabs: false, markAll: false, dismissible: false, items: items(),
      words: { empty: T('ยังไม่มีการแจ้งเตือน'), emptyBody: T('การจองใหม่ ข้อความ คำถาม และรีวิวของร้าน จะแสดงที่นี่'), unreadMark: T('ยังไม่อ่าน') },
      onOpen: (item) => { store.readShopBell([item.id]); if (item.link) go(item.link); },
      onChange: (unread) => { app.setBell(unread); wrap.querySelector('[data-all]').hidden = !unread; },
    });
    wrap.querySelector('[data-all]').addEventListener('click', () => { feed?.readAll(); store.readShopBell(); });

    /* ต้องจัดการ */
    const list = wrap.querySelector('[data-todos]'), head = wrap.querySelector('[data-todo-head]');
    const ts = await todos();
    if (!wrap.isConnected) return;
    head.hidden = !ts.length; head.textContent = `${T('ต้องจัดการ')} · ${ts.length}`;
    list.innerHTML = ts.map(rowHTML).join('');
    const byKey = new Map(ts.map((t) => [t.key, t]));

    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const li = b.closest('.cn-btodo'), t = byKey.get(li.dataset.key), act = b.dataset.act;
      if (act === 'open') { go(`/partner/#/bookings/${t.id}`); return; }
      if (act === 'cancel') { li.querySelector('.cn-btodo__reply')?.remove(); li.querySelector('.gk-nf__acts').hidden = false; return; }
      if (act === 'reply') {
        b.closest('.gk-nf__acts').hidden = true;
        li.querySelector('.gk-nf__text').insertAdjacentHTML('beforeend', replyHTML(t));
        li.querySelector('textarea').focus();
        return;
      }
      if (act === 'found') {
        b.classList.add('gk-is-busy'); b.disabled = true;
        try { await settleOverbooking(t.id, 'replaced'); }
        catch (err) {
          b.classList.remove('gk-is-busy'); b.disabled = false;
          if (!quiet(err)) toast(err.code === 'not_overbooked' ? T('การจองนี้จัดการไปแล้ว') : errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { tone: 'bad' });
          return;
        }
        finish(li, T('บันทึกแล้ว การจองยังเป็นของลูกค้าตามเดิม'), wrap);
        app.refresh(); app.refreshCounts();
      }
    });
    list.addEventListener('input', (e) => { const err = e.target.closest('form')?.querySelector('.cn-btodo__err'); if (err) err.hidden = true; });
    list.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target, li = form.closest('.cn-btodo'), t = byKey.get(li.dataset.key), text = form.text.value.trim();
      if (!text) { form.querySelector('.cn-btodo__err').hidden = false; form.text.focus(); return; }
      const send = form.querySelector('[type="submit"]'); send.classList.add('gk-is-busy'); send.disabled = true;
      try {
        if (t.kind === 'question') await store.answerQuestion(t.id, text);
        else {
          form.dataset.key ||= randomKey();   // pressed again after no answer: the same message, once
          await store.shopReply(t.id, store.remote ? text : { id: `s${Date.now()}`, text, time: new Date().toISOString() }, form.dataset.key);
          store.markPartnerRead(t.id);
          const rows = store.shopBell().filter((n) => !n.read && n.link?.endsWith(`?t=${t.id}`)).map((n) => n.id);
          if (rows.length) { store.readShopBell(rows); rows.forEach((id) => feed?.read(id)); }
        }
      } catch (err) {
        send.classList.remove('gk-is-busy'); send.disabled = false;
        if (!quiet(err)) toast(errorText(err) || T('ส่งไม่สำเร็จ ลองอีกครั้ง'), { tone: 'bad' });
        return;
      }
      finish(li, t.kind === 'question' ? T('ตอบแล้ว คำตอบขึ้นในหน้าร้าน') : T('ส่งคำตอบแล้ว'), wrap);
      app.refreshCounts();
    });
  };

  if (phone) modal({ title: T('การแจ้งเตือน'), body: html, onMount: mount });
  else popover(btn, html, { align: 'end', label: T('การแจ้งเตือน'), className: 'cn-sbell-pop', onMount: mount });
}
