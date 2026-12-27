/* การจองทั้งหมดของร้าน (/partner/#/bookings) — every booking made through the platform, by what the shop has to do with it:
   coming up (grouped by pick-up day), today's hand-overs and returns, out on the road, finished, cancelled. Search by name,
   booking number or phone. Each row opens the booking (partner-booking.js). The view and the search stay in the address,
   so a reload or the back button keeps them. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { MODELS, today } from '../../../data/catalog.js';
import { store, riderName } from '../../../store.js';
import { bahtSum, icon, esc, dShort, dLong, daysText, bikesText } from '../../../ui.js';
import { STATUS } from '../../../booking-status.js';
import { T } from '../../../i18n.js';

const PAGE = 30;
const VIEWS = {
  upcoming: { label: T('กำลังจะมาถึง'), has: (b) => b.status === 'confirmed', order: 1, byDay: true, empty: T('ยังไม่มีการจองที่กำลังจะมาถึง') },
  today: { label: T('วันนี้'), has: (b, t) => (b.status === 'confirmed' && b.from <= t) || (b.status === 'riding' && b.to <= t), order: 1, empty: T('วันนี้ไม่มีรถที่ต้องส่งมอบหรือรับคืน') },
  riding: { label: T('กำลังเช่า'), has: (b) => b.status === 'riding', order: 1, end: true, empty: T('ตอนนี้ไม่มีรถที่ลูกค้าเช่าอยู่') },
  past: { label: T('เสร็จแล้ว'), has: (b) => b.status === 'done' || b.status === 'noshow', order: -1, empty: T('ยังไม่มีการเช่าที่เสร็จแล้ว') },
  cancelled: { label: T('ยกเลิก·tab'), has: (b) => b.status === 'cancelled', order: -1, empty: T('ไม่มีการจองที่ยกเลิก') },
  all: { label: T('ทั้งหมด'), has: () => true, order: -1, empty: T('ร้านยังไม่มีการจองผ่านเว็บ') },
};

const nameOf = (b) => riderName(b) || T('ลูกค้า');   // who comes for the bike
const bikesOf = (b) => b.lines.map((l) => `${l.qty} × ${MODELS[l.model]?.name ?? l.model}`).join(', ');
const digits = (s) => String(s || '').replace(/\D/g, '');
const matches = (b, q) => {
  if (!q) return true;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${nameOf(b)} ${b.id} ${b.guest?.email ?? ''} ${bikesOf(b)}`.toLowerCase();
  const tel = digits(b.guest?.phone), ref = digits(b.id);
  return words.every((w) => hay.includes(w) || (digits(w).length >= 3 && (tel.includes(digits(w)) || ref.includes(digits(w)))));
};

/** what the shop has to do next with it, in a few words */
function next(b, t) {
  if (b.status === 'confirmed') return b.from < t ? [T('เลยเวลารับรถ'), 'is-bad'] : b.from === t ? [T('รับรถวันนี้ {time} น.', { time: b.pick }), 'is-now'] : [T('รับรถ {day} {time} น.', { day: dShort(b.from), time: b.pick }), ''];
  if (b.status === 'riding') return b.to < t ? [T('เลยกำหนดคืนรถ'), 'is-bad'] : b.to === t ? [T('คืนรถวันนี้ {time} น.', { time: b.drop }), 'is-now'] : [T('คืนรถ {day} {time} น.', { day: dShort(b.to), time: b.drop }), ''];
  return ['', ''];
}

/** the line under the total: what is still to collect, or what happened to the money */
const moneyNote = (b) => {
  if (b.status === 'cancelled' && b.movedTo) return T('ย้ายไปร้านอื่น');
  if (b.status === 'cancelled') return b.fee ? T('ค่ายกเลิก {amount}', { amount: bahtSum(b.fee) }) : T('ไม่มีค่ายกเลิก');
  if (b.status === 'noshow') return T('ลูกค้าไม่มารับรถ');
  if (!b.payAtShop) return T('ชำระแล้วตอนจอง');
  return b.status === 'confirmed' ? T('เก็บที่ร้าน {amount}', { amount: bahtSum(b.payAtShop) }) : T('จ่ายที่ร้าน {amount}', { amount: bahtSum(b.payAtShop) });
};

function row(b, t) {
  const [label, tone] = STATUS[b.status] || [b.status, 'plain'];
  const [todo, mark] = next(b, t);
  const flags = [
    b.ext?.waiting && `<span class="cn-blist__flag is-warn">${icon('calendar')}${T('ขอเช่าต่อ รอตอบ')}</span>`,
    b.guest?.licence === 'none' && `<span class="cn-blist__flag is-warn" title="${T('ลูกค้าแจ้งว่าไม่มีใบขับขี่')}">${icon('alert')}${T('ไม่มีใบขับขี่')}</span>`,
    b.stay && `<span class="cn-blist__flag" title="${esc(b.stay)}">${icon('pin')}${T('ส่งรถถึงที่')}</span>`,
    b.note && `<span class="cn-blist__flag" title="${esc(b.note)}">${icon('chat')}${T('มีคำขอ')}</span>`,
  ].filter(Boolean).join('');
  return `<li><a class="cn-blist__row" href="#/bookings/${esc(b.id)}">
    <span class="cn-blist__who"><b>${esc(nameOf(b))}</b><small>${[b.id, ...(b.parts || []).map((p) => p.id)].map(esc).join(' + ')}${b.guest?.country ? ` · ${esc(b.guest.country)}` : ''}</small></span>
    <span class="cn-blist__what"><b>${esc(bikesOf(b))}</b><small>${dShort(b.from)} – ${dShort(b.to)} · ${daysText(b.days)}</small>${flags ? `<span class="cn-blist__flags">${flags}</span>` : ''}</span>
    <span class="cn-blist__state">${C.tag(label, tone)}${todo ? `<small class="${mark}">${todo}</small>` : ''}</span>
    <span class="cn-blist__money"><b>${bahtSum(b.total)}</b><small>${moneyNote(b)}${b.more ? ` · ${T('ส่วนต่อ {amount}', { amount: bahtSum(b.more) })}` : ''}</small></span>
    ${icon('chevR')}
  </a></li>`;
}

/* bikes held while a customer pays the booking fee, and those let go in the last days (0088): the shop gets the models, the days
   and the chat's name, so these open nothing */
const holdsHTML = (view) => {
  const list = store.shopHolds().filter((h) => view === 'all' || (view === 'upcoming' && h.status === 'awaiting_payment'));
  return list.length ? `<section class="cn-blist__day" data-holds><h3 class="cn-h4">${T('รถที่กันไว้ รอลูกค้าจ่ายค่าจอง')}</h3>
    <p class="cn-muted cn-small">${T('ลูกค้าจ่ายค่าจองกับเว็บ และจ่ายค่าเช่าที่ร้าน ถ้าจ่ายไม่ทันเวลา รถกลับมาว่าง ถ้าเงินเข้าช้าและรถยังว่าง การจองอาจกลับมายืนยันได้')}</p>
    <ul class="cn-blist">${list.map((h) => `<li><div class="cn-blist__row is-held"><span class="cn-blist__who"><b>${esc(h.name)}</b><small>${h.partOf ? `<a href="#/bookings/${esc(h.partOf)}">${T('เช่าต่อจากการจอง {id}', { id: esc(h.partOf) })}</a>` : T('เห็นชื่อและเบอร์เมื่อลูกค้าจ่ายแล้ว')}</small></span>
      <span class="cn-blist__what"><b>${h.bikes.map((x) => `${x.quantity} × ${esc(x.modelName)}`).join(', ')}</b><small>${dShort(h.from)} ${hhmm(h.pickAt)} – ${dShort(h.to)} ${hhmm(h.returnAt)} · ${daysText(h.days)}</small></span>
      <span class="cn-blist__state">${C.tag(...STATUS[h.status])}</span></div></li>`).join('')}</ul></section>` : '';
};
const hhmm = (iso) => new Date(new Date(iso).getTime() + 7 * 36e5).toISOString().slice(11, 16);   // Thai time

export default function bookingsPage() {
  const state = (route) => {
    const q = route?.query;
    const view = VIEWS[q?.get('view')] ? q.get('view') : 'upcoming';
    return { view, q: (q?.get('q') || '').trim(), shown: PAGE };
  };
  const pick = (view, q, t = today()) => {
    const v = VIEWS[view];
    return store.shopBookings().filter((b) => v.has(b, t) && matches(b, q)).sort((a, b) => {
      const ka = v.end ? `${a.to} ${a.drop}` : `${a.from} ${a.pick}`, kb = v.end ? `${b.to} ${b.drop}` : `${b.from} ${b.pick}`;
      return ka.localeCompare(kb) * v.order || a.id.localeCompare(b.id);
    });
  };
  /* each tab's number: the server's count over every booking while only the latest are loaded (D23), else counted here */
  const countsNow = (t = today()) => store.shopBookingCounts() || Object.fromEntries(Object.entries(VIEWS).map(([k, v]) => [k, store.shopBookings().filter((b) => v.has(b, t)).length]));
  const listHTML = (s) => {
    const t = today(), all = pick(s.view, s.q, t), list = all.slice(0, s.shown), v = VIEWS[s.view];
    /* the latest 200 are loaded: the server counts the rest (D23), and older ones load on request */
    const server = store.shopBookingCounts(), older = server && !s.q ? Math.max(0, (server[s.view] ?? 0) - all.length) : 0;
    const loadMore = server ? C.btn(s.q ? T('ค้นในการจองที่เหลือ') : T('โหลดการจองเพิ่ม'), { attrs: 'data-older' }) : '';
    if (!all.length && !older) {
      return s.q ? (server ? `${C.empty('search', T('ไม่พบในการจองที่โหลดไว้'), T('ค้นในการจองที่เหลือได้'))}<p class="cn-blist__more">${loadMore}</p>` : '') || C.empty('search', T('ไม่พบการจองที่ตรงกับ “{q}”', { q: esc(s.q) }), T('ใน{view} ลองค้นด้วยชื่อ หมายเลขการจอง หรือเบอร์โทร หรือดูแท็บ “ทั้งหมด”', { view: esc(v.label) }))
        : C.empty('book', v.empty, s.view === 'all' ? T('เมื่อมีลูกค้าจองผ่านเว็บ การจองจะขึ้นที่นี่ และร้านจะได้อีเมลแจ้งทุกครั้ง') : '');
    }
    if (!all.length) return `<p class="cn-blist__more">${loadMore}</p>`;   // only older ones are in this tab, or a search found nothing yet
    let body;
    if (v.byDay) {
      const days = [];
      list.forEach((b) => { const d = days.at(-1); if (d?.day === b.from) d.items.push(b); else days.push({ day: b.from, items: [b] }); });
      body = days.map((d) => `<section class="cn-blist__day"><h3 class="cn-h4">${d.day === t ? `${T('วันนี้')} · ` : ''}${dLong(d.day)}<small>${T(d.items.length === 1 ? '{n} การจอง·1' : '{n} การจอง', { n: d.items.length })} · ${bikesText(d.items.reduce((n, b) => n + b.lines.reduce((m, l) => m + l.qty, 0), 0))}</small></h3>
        <ul class="cn-blist">${d.items.map((b) => row(b, t)).join('')}</ul></section>`).join('');
    } else body = `<ul class="cn-blist">${list.map((b) => row(b, t)).join('')}</ul>`;
    return `${body}<p class="cn-blist__more"><small class="cn-muted">${T('แสดง {n} จาก {total} การจอง', { n: list.length, total: esc(all.length + older) })}</small>${all.length > list.length ? C.btn(T('แสดงเพิ่มอีก {n}', { n: Math.min(PAGE, all.length - list.length) }), { attrs: 'data-more' }) : loadMore}</p>`;
  };

  return {
    head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('การจองทั้งหมด'), sub: T('การจองที่ลูกค้าจองผ่านเว็บ กดแต่ละรายการเพื่อดูรายละเอียด ตรวจ PIN และบันทึกการส่งมอบหรือรับรถคืน'),
      actions: `<a class="gk-btn" href="#/calendar">${icon('calendar')}<span>${T('ดูปฏิทินรถ')}</span></a>` }),

    body: (sub, app, route) => {
      const s = state(route), t = today();
      const counts = countsNow(t);
      return `<div class="cn-blist__bar" data-rise>
          <div class="cn-blist__views">${C.seg('view', Object.entries(VIEWS).map(([k, v]) => [k, v.label, '', counts[k] || '']), s.view, { size: 'sm' })}</div>
          <label class="cn-blist__search">${icon('search')}<input type="search" name="q" value="${esc(s.q)}" placeholder="${T('ค้นหาชื่อ หมายเลขการจอง เบอร์โทร')}" aria-label="${T('ค้นหาการจอง')}" autocomplete="off"></label>
        </div>
        <div class="cn-blist__out" aria-live="polite">${s.q ? '' : holdsHTML(s.view)}${listHTML(s)}</div>`;
    },

    mount(el, sub, app, route) {
      const s = state(route), out = el.querySelector('.cn-blist__out');
      const draw = () => {
        out.innerHTML = (s.q ? '' : holdsHTML(s.view)) + listHTML(s);
        const n = countsNow();   // the tabs keep up with bookings that came in or changed while the page is open
        el.querySelectorAll('.cn-blist__views [data-v]').forEach((b) => {
          let c = b.querySelector('.gk-seg__count');
          if (!n[b.dataset.v]) { c?.remove(); return; }
          if (!c) { c = document.createElement('span'); c.className = 'gk-seg__count'; b.append(c); }
          c.textContent = n[b.dataset.v];
        });
      };
      /* the address keeps the view and the search, without a new history entry per keystroke */
      const keep = () => {
        const q = new URLSearchParams(); if (s.view !== 'upcoming') q.set('view', s.view); if (s.q) q.set('q', s.q);
        history.replaceState(null, '', `#/bookings${q.size ? `?${q}` : ''}`);
      };
      C.bindSeg(el.querySelector('.cn-blist__views'), (name, v) => { s.view = v; s.shown = PAGE; keep(); draw(); });
      let timer;
      el.querySelector('input[name="q"]').addEventListener('input', (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => { s.q = e.target.value.trim(); s.shown = PAGE; keep(); draw(); }, 150);
      });
      out.addEventListener('click', async (e) => {
        if (e.target.closest('[data-more]')) { s.shown += PAGE; draw(); }
        const b = e.target.closest('[data-older]');
        if (b) {   // the next 200 from the server; the list draws again when the store has them
          b.disabled = true; b.setAttribute('aria-busy', 'true');
          try { await store.moreShopBookings(); s.shown += PAGE; draw(); } catch { b.disabled = false; b.removeAttribute('aria-busy'); toast(T('โหลดไม่สำเร็จ ลองอีกครั้ง')); }
        }
      });
      /* new bookings picked up while the page is open */
      const off = store.on(() => draw());
      return () => { clearTimeout(timer); off?.(); };
    },
  };
}
