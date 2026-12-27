/* เช่าหน้าร้าน on the shop's site (0160, KickRent spec 3.16; server/routes/partner-walk-ins.js): the button on ภาพรวม and ปฏิทินรถ, the form a member of staff fills
   while the customer stands there, handing over and taking back with the booking's own form (pages/partner-handover.js, no PIN), changing the days, extending,
   cancelling, and what is late. Everything opens over the page it was pressed on. The rentals themselves are in the store (store.walkIns()); with the sample data
   there is no server to keep them, so the button is not there. */
import * as C from '@gecko-ui-kit/components';
import { confirm, modal, toast } from '@gecko-ui-kit/overlays';
import { MODELS, modelPhoto, iso, addDays, today, diffDays } from '../../data/catalog.js';
import { MAX_RENTAL_DAYS } from '../../data/rental-limits.js';
import { store, MY_SHOP } from '../../store.js';
import { bikesText, daysText, dDM, dShort, dTime, esc, icon, LOCALE } from '../../ui.js';
import { rentalCalendar } from '../../rental-calendar.js';
import { errorText } from '../../error-words.js';
import { thaiClock, thaiDay } from '../../thai-time.js';
import { T } from '../../i18n.js';
import { handSay, handoverSummary, mountHandover } from './pages/partner-handover.js';

const plus = (d, n) => iso(addDays(d, n));
/** วันนี้ 27 ธ.ค. · พุธ 30 ธ.ค. */
export const nearDay = (d) => { const n = diffDays(today(), d); return n === 0 ? T('วันนี้ {day}', { day: dDM(d) }) : n === 1 ? T('พรุ่งนี้ {day}', { day: dDM(d) }) : n === -1 ? T('เมื่อวาน {day}', { day: dDM(d) }) : dShort(d); };
/* due back: only a rental that has gone out has a time */
const dueText = (w) => (w.returnAt ? T('{day} {time} น.', { day: nearDay(thaiDay(w.returnAt)), time: thaiClock(w.returnAt) }).replace(/ (?=น\.$)/, '\u00a0') : nearDay(w.toDay));
const plates = (w, left = true) => w.bikes.filter((k) => !left || !k.back).map((k) => k.plate).filter(Boolean).join(', ');
const nameOf = (w) => MODELS[w.model]?.name ?? w.modelName;
const photo = (model) => (MODELS[model] ? `<img src="${esc(modelPhoto(MODELS[model], store.shop(MY_SHOP)))}" alt="">` : '');
const link = (b) => `#/bookings/${encodeURIComponent(b.refNo)}`;

const SAY = {
  walk_in_short: () => T('รถไม่พอบางวัน'), unknown_walk_in: () => T('ไม่พบรายการเช่าหน้าร้านนี้ในร้านนี้'), wrong_status: () => T('รายการนี้เปลี่ยนไปแล้ว โหลดข้อมูลล่าสุดให้แล้ว'), bad_period: () => T('เลือกวันรับและวันคืนใหม่'),
  walk_in_over: () => T('เลยวันที่จดไว้แล้ว แก้วันก่อนส่งรถ'), too_early_for_pickup: () => T('ยังไม่ถึงวันรับ แก้วันก่อนส่งรถ'), bike_back_already: () => T('คันนี้รับคืนไปแล้ว'),
};
const say = (e) => SAY[e.code]?.() || handSay(e) || errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง');

export const walkInsOn = () => !!store.remote && !['pending', undefined].includes(store.me()?.shops?.[0]?.status);
/* a shop closed for good rents nothing more, though it still takes back what is out */
export const walkInButton = () => (walkInsOn() && store.me().shops[0].status !== 'closed' ? C.btn(T('เช่าหน้าร้าน'), { variant: 'primary', size: 'lg', icon: 'plus', cls: 'cn-wk__open', attrs: 'data-walkin aria-haspopup="dialog"' }) : '');

/* ---------- too few bikes: which days, and whose booking is in the way ---------- */
const bookingLinks = (list) => (list?.length ? `<div class="cn-wk__who">${list.slice(0, 5).map((b) => `<a class="gk-btn" href="${link(b)}" data-close>${icon('eye')}<span>${T('ดูการจองของ {name}', { name: esc(b.guest) })}</span></a>`).join('')}</div>` : '');
/** days: [{ day, left }] all of the period, or only the short ones · qty: how many are wanted */
const shortHTML = (days, qty, { fix = false, bookings = null } = {}) => {
  const bad = days.filter((d) => d.left < qty), shown = days.length <= 7 ? days : bad.slice(0, 7), most = Math.min(...days.map((d) => d.left)), ok = days.findIndex((d) => d.left < qty);
  return `<div class="cn-wk__short" role="alert"><b class="cn-wk__shorth">${icon('alert')}<span>${T('รถไม่พอ {days}', { days: daysText(bad.length) })}</span></b>
    <div class="cn-wk__shortdays">${shown.map((d) => `<span class="${d.left < qty ? 'is-bad' : ''}">${dDM(d.day)}<b>${T('เหลือ {n}', { n: d.left })}</b></span>`).join('')}</div>
    ${bad.length > shown.length ? `<small>${T('และอีก {days}', { days: daysText(bad.length - shown.length) })}</small>` : ''}
    ${fix && (most > 0 || ok > 0) ? `<div class="cn-wk__fix">${most > 0 ? C.btn(T('เช่า {bikes}แทน', { bikes: bikesText(most) }), { attrs: `data-fixqty="${most}"` }) : ''}${ok > 0 ? C.btn(T('คืน {day} แทน', { day: dDM(days[ok].day) }), { attrs: `data-fixto="${days[ok].day}"` }) : ''}</div>` : ''}
    ${bookingLinks(bookings)}</div>`;
};

/* ---------- the days: two boxes, the usual lengths, and the calendar in place ---------- */
const DAYS = [1, 2, 3, 4, 7];
const datesHTML = `<div class="cn-wk__dates"><button type="button" class="cn-wk__date" data-day="from" aria-expanded="false"><small>${T('รับ')}</small><b></b></button><button type="button" class="cn-wk__date" data-day="to" aria-expanded="false"><small>${T('คืน·walkin')}</small><b></b></button></div>
  <div class="cn-wk__cal" data-cal hidden></div><div class="cn-wk__days" data-days></div>`;
/** at: { from, to } → { get, set } · on() after each choice */
function mountDates(el, at, on) {
  const cal = el.querySelector('[data-cal]'), boxes = el.querySelectorAll('[data-day]');
  let dp = null, quiet = false;
  const tg = C.toggleGroup(el.querySelector('[data-days]'), { items: DAYS.map((n) => [String(n), daysText(n)]), value: null, allowEmpty: true, block: true, label: T('เช่ากี่วัน'),
    onChange: (v) => { if (quiet) return; if (v) at.to = plus(at.from, Number(v)); paint(); on(); } });
  const paint = () => {
    boxes.forEach((b) => { b.querySelector('b').textContent = nearDay(at[b.dataset.day]); });
    const n = diffDays(at.from, at.to);
    quiet = true; tg?.set(DAYS.includes(n) ? String(n) : null); dp?.set({ start: at.from, end: at.to }); quiet = false;
  };
  boxes.forEach((b) => b.addEventListener('click', () => {
    cal.hidden = !cal.hidden; boxes.forEach((x) => x.setAttribute('aria-expanded', String(!cal.hidden)));
    if (!dp && !cal.hidden) dp = rentalCalendar(cal, { months: 1, value: { start: at.from, end: at.to }, onChange: (r) => {
      if (quiet || !r?.start || !r.end || r.end <= r.start) return;
      at.from = r.start; at.to = r.end; cal.hidden = true; boxes.forEach((x) => x.setAttribute('aria-expanded', 'false')); paint(); on();
    } });
    if (!cal.hidden) cal.scrollIntoView({ block: 'nearest' });   // inside the window that is open, below its fold on a phone
  }));
  paint();
  return { paint };
}

/* ---------- writing one down ---------- */
export function openAdd(anchor, app) {
  const at = { from: today(), to: plus(today(), 1) }, key = crypto.randomUUID();
  let models = null, model = null, qty = 1, asked = 0, busy = false, who = null;
  modal({
    title: T('เช่าหน้าร้าน'), anchor,
    body: C.raw(`<form class="cn-wk" novalidate><section><h4>${T('รุ่นรถ')}</h4><div class="cn-wk__models gk-rcards" data-models><p class="cn-muted">${T('กำลังโหลด…')}</p></div></section>
      <section><h4>${T('วันรับและคืน')}</h4>${datesHTML}</section>
      <section class="cn-wk__qty"><span><h4>${T('จำนวนคัน')}</h4><small data-left></small></span><div data-qty></div></section>
      <div data-short></div>
      <section><h4>${T('บันทึกย่อ (ไม่บังคับ)')}</h4>${C.input({ placeholder: T('เช่น ลูกค้าโทรมา'), a: `name="note" maxlength="200" autocomplete="off" aria-label="${T('บันทึกย่อ (ไม่บังคับ)')}"` })}<small class="cn-muted">${T('ไม่ต้องใส่ชื่อหรือเบอร์ลูกค้า')}</small></section></form>`),
    foot: C.raw(`<div class="cn-wk__foot">${C.btn(T('จดไว้ก่อน'), { attrs: 'data-keep disabled' })}${C.btn(T('จดแล้วส่งรถ'), { variant: 'primary', icon: 'moto', attrs: 'data-give disabled' })}</div>`),
    onMount: (el, close) => {
      const q = (s) => el.querySelector(s), keep = q('[data-keep]'), give = q('[data-give]');
      const daysOf = (m) => Array.from({ length: diffDays(at.from, at.to) }, (_, i) => { const d = plus(at.from, i); return { day: d, left: m.days.find((x) => x.day === d)?.left ?? 0 }; });
      const paint = () => {
        const m = models?.find((x) => x.model === model), days = m && daysOf(m), least = days ? Math.min(...days.map((d) => d.left)) : 0, short = !!m && least < qty;
        q('[data-left]').textContent = !m ? '' : days.length === 1 ? T('ว่าง {bikes}', { bikes: bikesText(least) }) : T('ว่าง {bikes}ตลอด {days}', { bikes: bikesText(least), days: daysText(days.length) });
        q('[data-left]').classList.toggle('is-bad', short);
        q('[data-short]').innerHTML = short ? shortHTML(days, qty, { fix: true, bookings: who }) : '';
        const now = at.from === today();   // a bike goes out today only: for another day it is written down
        give.hidden = !now; keep.classList.toggle('gk-btn--primary', !now);
        [keep, give].forEach((b) => { b.disabled = busy || !m || short; });
      };
      const draw = () => {
        q('[data-models]').innerHTML = models.length ? models.map((m) => `<label class="gk-rcard"><input class="gk-rcard__input" type="radio" name="model" value="${esc(m.model)}" ${m.model === model ? 'checked' : ''}>${photo(m.model)}
          <span class="gk-rcard__text"><span class="gk-rcard__title">${esc(m.modelName)}</span><span class="gk-rcard__desc">${T('ว่าง {bikes}', { bikes: bikesText(Math.min(...daysOf(m).map((d) => d.left))) })}</span></span></label>`).join('')
          : `<p class="cn-muted">${T('ยังไม่มีรุ่นรถในร้าน เพิ่มที่')} <a href="#/fleet" data-close>${T('รุ่นรถและราคา')}</a></p>`;
        paint();
      };
      const load = async () => {
        const mine = ++asked;
        try { const r = await store.walkInFree(at.from, at.to); if (mine === asked && el.isConnected) { models = r; draw(); } }
        catch (e) { if (mine === asked && el.isConnected) { if (!models) q('[data-models]').innerHTML = `<p class="cn-muted">${T('โหลดรายการรถไม่สำเร็จ')}</p>`; toast(say(e), { warn: true }); } }
      };
      const dates = mountDates(el, at, () => { who = null; load(); });
      const st = C.stepper(q('[data-qty]'), { value: 1, min: 1, max: 50, unit: (n) => T(n === 1 ? 'คัน·1' : 'คัน'), size: 'lg', locale: LOCALE, words: { label: T('จำนวนคัน') }, onChange: (n) => { qty = n; who = null; paint(); } });
      el.addEventListener('change', (e) => { if (e.target.name === 'model') { model = e.target.value; who = null; paint(); } });
      el.addEventListener('click', (e) => {
        const n = e.target.closest('[data-fixqty]'), to = e.target.closest('[data-fixto]');
        if (n) { qty = Number(n.dataset.fixqty); st.set(qty); paint(); }
        if (to) { at.to = to.dataset.fixto; dates.paint(); load(); }
      });
      const save = async (out, btn) => {
        busy = true; paint(); btn.classList.add('gk-is-busy');
        try {
          const w = await store.addWalkIn({ model, quantity: qty, from: at.from, to: at.to, note: q('[name="note"]').value.trim() || null, key });
          close(); app.refresh();
          if (out) openOut(w, null, app); else toast(T('จดแล้ว {model} {bikes} คืน {day}', { model: nameOf(w), bikes: bikesText(w.quantity), day: dDM(w.toDay) }), { icon: 'check' });
        } catch (e) {
          busy = false; btn.classList.remove('gk-is-busy');
          if (e.code === 'walk_in_saved_already') {   // the first press was saved though its answer never came: that one is opened, to be changed there
            close(); await store.syncWalkIns(); app.refresh(); toast(T('จดรายการแรกไปแล้ว ค่าที่แก้ทีหลังยังไม่ได้บันทึก แก้ที่รายการนี้'), { warn: true, duration: 9000 }); openWalkIn(e.body.walkIn.id, null, app); return;
          }
          if (e.code === 'walk_in_short') { who = e.body?.bookings; await load(); q('[data-short]').scrollIntoView({ block: 'nearest' }); } else toast(say(e), { warn: true });
          paint();
        }
      };
      keep.addEventListener('click', () => save(false, keep)); give.addEventListener('click', () => save(true, give));
      q('form').addEventListener('submit', (e) => { e.preventDefault(); const b = give.hidden ? keep : give; if (!b.disabled) b.click(); });
      load();
    },
  });
}

/* ---------- handing over and taking back: the booking's form ---------- */
const asBooking = (w, status, more) => ({ id: w.id, base: `/partner/walk-ins/${w.id}`, walkIn: true, status, from: w.fromDay, to: w.returnAt ? thaiDay(w.returnAt) : w.toDay, drop: w.returnAt ? thaiClock(w.returnAt) : null, ...more });
function step(w, anchor, app, { status, title, sub, ok, send, done }) {
  store.walkIn(w.id).then((d) => modal({
    title, sub, anchor, size: 'lg', body: C.raw('<div class="cn-hand cn-wk__hand" data-hand></div>'),
    foot: C.raw(`<div class="cn-wk__foot is-one">${C.btn(ok, { variant: 'primary', icon: 'check', attrs: 'data-save' })}</div>`),
    onMount: (el, close) => {
      const hand = mountHandover(el.querySelector('[data-hand]'), asBooking(d.walkIn, status, { deposit: d.deposit / 100, lines: [{ model: w.model, qty: 1, perDay: d.perDay / 100 }], bikeCount: w.quantity, returned: d.returns.reduce((n, r) => n + r.depositReturned, 0) }));
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', async () => {
        const record = hand.collect(); if (!record) return;
        btn.disabled = true; btn.classList.add('gk-is-busy');
        try { const now = await send(record); close(); app.refresh(); toast(done(now), { icon: 'check' }); } catch (e) {
          btn.disabled = false; btn.classList.remove('gk-is-busy');
          if (e.code === 'photos_missing') hand.missing(e.body?.missing);
          toast(say(e), { warn: true });
          if (['wrong_status', 'unknown_walk_in'].includes(e.code)) { close(); await store.syncWalkIns(); app.refresh(); }
        }
      });
    },
  })).catch((e) => toast(say(e), { warn: true }));
}
export const openOut = (w, anchor, app) => step(w, anchor, app, { status: 'confirmed', title: T('ส่งรถ'), sub: `${nameOf(w)} ${bikesText(w.quantity)} · ${T('คืน {day}', { day: nearDay(w.toDay) })}`, ok: T('บันทึกและส่งรถ'),
  send: (handover) => store.walkInStep(w.id, 'out', { handover }), done: (x) => T('ส่งรถแล้ว {plate} กำหนดคืน {when}', { plate: plates(x) || nameOf(x), when: dTime(x.returnAt) }) });
export const openBack = (w, anchor, app) => step(w, anchor, app, { status: 'riding', title: T('รับคืน·walkin'), sub: `${nameOf(w)} ${bikesText(w.open)} · ${T('กำหนดคืน {when}', { when: dueText(w) })}`, ok: T('บันทึกและรับคืน'),
  send: (handover) => store.walkInStep(w.id, 'return', { handover }), done: (x) => (x.open ? T('รับคืนแล้ว ยังเหลืออีก {bikes}', { bikes: bikesText(x.open) }) : T('รับคืนแล้ว รถว่างทันที')) });

/* ---------- other days ---------- */
export function openDates(w, anchor, app) {
  const at = { from: w.fromDay < today() ? today() : w.fromDay, to: w.toDay > today() ? w.toDay : plus(today(), 1) };
  modal({ title: T('แก้วัน'), sub: `${nameOf(w)} ${bikesText(w.quantity)}`, size: 'sm', anchor, body: C.raw(`<div class="cn-wk"><section>${datesHTML}</section><div data-short></div></div>`),
    foot: C.raw(`<div class="cn-wk__foot is-one">${C.btn(T('บันทึกวันใหม่'), { variant: 'primary', attrs: 'data-save' })}</div>`),
    onMount: (el, close) => {
      const box = el.querySelector('[data-short]'), btn = el.querySelector('[data-save]');
      mountDates(el, at, () => { box.innerHTML = ''; });
      btn.addEventListener('click', () => sendDays(btn, box, w, () => store.walkInDates(w.id, at.from, at.to), () => { close(); app.refresh(); toast(T('แก้วันแล้ว รับ {from} คืน {to}', { from: dDM(at.from), to: dDM(at.to) }), { icon: 'check' }); }));
    } });
}
async function sendDays(btn, box, w, send, done) {
  btn.disabled = true; btn.classList.add('gk-is-busy'); box.innerHTML = '';
  try { done(await send()); } catch (e) {
    if (e.code === 'walk_in_short') { box.innerHTML = shortHTML(e.body.days, w.open, { bookings: e.body.bookings }); box.scrollIntoView({ block: 'nearest' }); } else toast(say(e), { warn: true });
  } finally { btn.disabled = false; btn.classList.remove('gk-is-busy'); }
}
export function openExtend(w, anchor, app) {
  /* the days it can come back on: after the day agreed, at the same time of day, and not already gone */
  const clock = thaiClock(w.returnAt), from = plus(w.toDay, 1) > today() ? plus(w.toDay, 1) : clock > thaiClock(Date.now()) && w.toDay < today() ? today() : plus(today(), 1);
  const last = plus(today(), MAX_RENTAL_DAYS), quick = [0, 1, 2, 3].map((n) => plus(from, n));
  let to = from;
  modal({ title: T('เช่าต่อ'), sub: `${nameOf(w)} · ${plates(w) || bikesText(w.open)}`, size: 'sm', anchor,
    body: C.raw(`<div class="cn-wk"><dl class="cn-kv"><div><dt>${T('กำหนดคืนเดิม')}</dt><dd>${dueText(w)}</dd></div></dl><section><h4>${T('คืนวันไหน')}</h4>
      <button type="button" class="cn-wk__date" data-pick aria-expanded="false"><small>${T('คืนใหม่')}</small><b></b></button><div class="cn-wk__cal" data-cal hidden></div><div class="cn-wk__days" data-days></div></section><div data-short></div></div>`),
    foot: C.raw(`<div class="cn-wk__foot is-one">${C.btn(T('บันทึกวันคืนใหม่'), { variant: 'primary', attrs: 'data-save' })}</div>`),
    onMount: (el, close) => {
      const q = (s) => el.querySelector(s), box = q('[data-short]'), pick = q('[data-pick]'), cal = q('[data-cal]'), btn = q('[data-save]');
      let dp = null, quiet = false;
      const tg = C.toggleGroup(q('[data-days]'), { items: quick.map((d) => [d, d === today() ? T('วันนี้') : d === plus(today(), 1) ? T('พรุ่งนี้') : dDM(d)]), value: to, allowEmpty: true, block: true, label: T('คืนวันไหน'), onChange: (v) => { if (!quiet && v) choose(v); } });
      const choose = (d) => { to = d; box.innerHTML = ''; pick.querySelector('b').textContent = T('{day} {time} น.', { day: nearDay(d), time: clock }); quiet = true; tg?.set(quick.includes(d) ? d : null); dp?.set({ start: d, end: d }); quiet = false; };
      pick.addEventListener('click', () => {
        cal.hidden = !cal.hidden; pick.setAttribute('aria-expanded', String(!cal.hidden));
        if (!dp && !cal.hidden) dp = C.dateRange(cal, { mode: 'single', months: 1, min: from, max: last, count: false, locale: LOCALE, value: { start: to, end: to }, onChange: (r) => { if (quiet || !r?.start) return; choose(r.start); cal.hidden = true; pick.setAttribute('aria-expanded', 'false'); } });
        if (!cal.hidden) cal.scrollIntoView({ block: 'nearest' });
      });
      choose(to);
      btn.addEventListener('click', () => sendDays(btn, box, w, () => store.walkInStep(w.id, 'extend', { to }), (x) => { close(); app.refresh(); toast(T('เช่าต่อแล้ว กำหนดคืน {when}', { when: dTime(x.returnAt) }), { icon: 'check' }); }));
    } });
}
export async function cancelWalkIn(w, anchor, app) {
  if (!(await confirm({ title: T('ยกเลิกรายการนี้?'), body: T('{model} {bikes} รับ {from} คืน {to} · รถกลับมาว่างให้จองทันที', { model: nameOf(w), bikes: bikesText(w.quantity), from: dDM(w.fromDay), to: dDM(w.toDay) }), ok: T('ยกเลิกรายการ'), cancel: T('ยังก่อน'), danger: true, anchor }))) return false;
  try { await store.walkInStep(w.id, 'cancel', {}); toast(T('ยกเลิกแล้ว รถว่างทันที'), { icon: 'check' }); } catch (e) { toast(say(e), { warn: true }); await store.syncWalkIns(); }
  app.refresh(); return true;
}

/* ---------- one of them ---------- */
const TAG = (w) => (w.late ? C.tag(T('เลยกำหนด ยังไม่รับคืน'), 'bad') : w.status === 'booked' ? C.tag(T('จดไว้ ยังไม่ส่งรถ'), 'warn') : w.status === 'out' ? C.tag(w.open < w.quantity ? T('คืนแล้ว {n} จาก {all} คัน', { n: w.quantity - w.open, all: w.quantity }) : T('ส่งรถแล้ว'), 'good')
  : C.tag(w.status === 'returned' ? T('รับคืนแล้ว') : T('ยกเลิกแล้ว'), 'plain'));
const clashText = (w, extend = true) => (w.clash ? `<p class="cn-wk__clash">${icon('alert')}<span>${w.clash.bookings.length ? `${T('ชนกับการจองเว็บที่จ่ายแล้ว')}: ${w.clash.bookings.map((b) => T('{name} รับ {when}', { name: esc(b.guest), when: dTime(b.pickAt) })).join(', ')}` : T('รถรุ่นนี้ไม่พอ {days}', { days: w.clash.days.map((d) => nearDay(d)).join(', ') })} · ${extend ? T('รุ่นนี้ไม่มีคันอื่นว่าง เช่าต่อไม่ได้') : T('รุ่นนี้ไม่มีคันอื่นว่าง')}</span></p>` : '');
export async function openWalkIn(id, anchor, app) {
  let d;
  try { d = await store.walkIn(id); } catch (e) { toast(say(e), { warn: true }); return; }
  const w = d.walkIn, booked = w.status === 'booked', out = w.status === 'out';
  modal({ title: T('เช่าหน้าร้าน'), size: 'sm', anchor,
    body: C.raw(`<div class="cn-wk"><div class="cn-wk__bike">${photo(w.model)}<span><b>${esc(nameOf(w))} ${bikesText(w.quantity)}</b>${TAG(w)}</span></div>${clashText(w)}
      <dl class="cn-kv">${plates(w, out) ? `<div><dt>${T('ทะเบียน')}</dt><dd>${esc(plates(w, out))}</dd></div>` : ''}<div><dt>${T('รับ')}</dt><dd>${w.outAt ? dTime(w.outAt) : nearDay(w.fromDay)}</dd></div>
        <div><dt>${T('คืน·walkin')}</dt><dd>${w.returnedAt ? dTime(w.returnedAt) : dueText(w)}</dd></div>${booked ? `<div><dt>${T('เวลาคืน')}</dt><dd>${T('เวลาเดียวกับตอนส่งรถ')}</dd></div>` : ''}
        ${w.note ? `<div><dt>${T('บันทึกย่อ')}</dt><dd>${esc(w.note)}</dd></div>` : ''}<div><dt>${T('คนจด')}</dt><dd>${w.createdBy ? `${esc(w.createdBy)} · ` : ''}${dTime(w.createdAt)}</dd></div>
        ${w.outAt && w.outBy ? `<div><dt>${T('คนส่งรถ')}</dt><dd>${esc(w.outBy)}</dd></div>` : ''}</dl>
      ${w.status === 'returned' ? handoverSummary(d.handover, []) : ''}${out && !w.late ? `<small class="cn-muted">${T('คืนก่อนกำหนด กดรับคืนได้เลย วันที่เหลือว่างทันที')}</small>` : w.late ? `<small class="cn-muted">${T('เว็บไม่ขายคันนี้วันนี้และพรุ่งนี้ จนกว่าจะกดรับคืนหรือเช่าต่อ')}</small>` : ''}</div>`),
    foot: booked || out ? C.raw(`<div class="cn-wk__acts">${booked ? `${C.btn(T('ส่งรถ'), { variant: 'primary', icon: 'moto', attrs: 'data-do="out"' })}${C.btn(T('แก้วัน'), { icon: 'calendar', attrs: 'data-do="dates"' })}${C.btn(T('ยกเลิก'), { cls: 'cn-wk__no', attrs: 'data-do="cancel"' })}`
      : `${C.btn(T('รับคืน·walkin'), { variant: 'primary', icon: 'check', attrs: 'data-do="back"' })}${C.btn(T('เช่าต่อ'), { icon: 'calendar', cls: 'is-wide', attrs: `data-do="extend" ${w.clash ? 'disabled' : ''}` })}${bookingLinks(w.clash?.bookings)}`}</div>`) : undefined,
    onMount: (el, close) => el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'cancel') { if (await cancelWalkIn(w, b, app)) close(); return; }
      close(); act(b.dataset.do, w, null, app);
    }) });
}
/** from a link (#/calendar/:id): one that is not this shop's, or no rental at all, is said to be so */
export const openLinked = (id, app) => (store.remote && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? openWalkIn(id, null, app) : toast(SAY.unknown_walk_in(), { warn: true }));
const act = (what, w, anchor, app) => ({ out: openOut, back: openBack, dates: openDates, extend: openExtend, cancel: cancelWalkIn, open: (x, a, ap) => openWalkIn(x.id, a, ap) })[what]?.(w, anchor, app);

/* ---------- what waits, on ภาพรวม: late, and written down but never handed over ---------- */
export const lateWalkIns = () => (walkInsOn() ? store.walkIns().filter((w) => w.late) : []);
export const missedWalkIns = () => (walkInsOn() ? store.walkIns().filter((w) => w.status === 'booked' && w.fromDay < today() && w.toDay >= today()) : []);
/** the bookings made on the site that are late: the same rule (0161) · answered on the booking itself */
export const lateBookings = () => (walkInsOn() ? (store.partnerOverview()?.returnsDue ?? []).filter((b) => b.late) : []);
/** changes when what is said here would */
export const walkInsKey = () => JSON.stringify([[...lateWalkIns(), ...missedWalkIns()].map((w) => [w.id, w.rowVersion, w.open, w.toDay, w.clash]), lateBookings().map((b) => [b.refNo, b.returnAt, b.clash])]);
export function walkInsHTML() {
  const late = lateWalkIns(), web = lateBookings(), missed = missedWalkIns(), n = late.reduce((a, w) => a + w.open, 0) + web.reduce((a, b) => a + b.bikeCount, 0);
  const row = (w, body, acts) => `<div class="cn-over__row" data-wk="${esc(w.id)}"><span><button type="button" class="cn-wk__name" data-do="open"><b>${esc([nameOf(w), plates(w) || bikesText(w.open)].join(' · '))}</b></button>${body}</span><span class="cn-over__acts cn-wk__lateacts">${acts}</span></div>`;
  const booked = (b) => `<div class="cn-over__row"><span><a href="${link(b)}"><b>${esc([MODELS[b.model]?.name ?? b.model, b.guest || T('ลูกค้า')].join(' · '))}</b></a><small>${T('การจอง {id}', { id: esc(b.refNo) })} · ${T('กำหนดคืน {when}', { when: dueText(b) })}</small>
    ${b.clash ? clashText(b, false) : `<small>${T('เว็บไม่ขายคันนี้วันนี้และพรุ่งนี้')}</small>`}</span><span class="cn-over__acts cn-wk__lateacts"><a class="gk-btn gk-btn--primary is-wide" href="${link(b)}">${icon('check')}<span>${T('ไปรับคืน')}</span></a>${bookingLinks(b.clash?.bookings)}</span></div>`;
  return `${late.length || web.length ? `<section class="cn-over" data-rise data-walkins role="alert"><div class="cn-over__head">${icon('alert')}<span><b>${T('เลยกำหนด ยังไม่รับคืน {bikes}', { bikes: bikesText(n) })}</b><small>${T('รถยังไม่ว่าง จนกว่าร้านจะกดรับคืน')}</small></span></div>
    ${late.map((w) => row(w, `<small>${T('เช่าหน้าร้าน')} · ${T('กำหนดคืน {when}', { when: dueText(w) })}</small>${w.clash ? clashText(w) : `<small>${T('เว็บไม่ขายคันนี้วันนี้และพรุ่งนี้')}</small>`}`,
      `${C.btn(T('รับคืน·walkin'), { variant: 'primary', icon: 'check', attrs: 'data-do="back"' })}${C.btn(T('เช่าต่อ'), { icon: 'calendar', attrs: `data-do="extend" ${w.clash ? 'disabled' : ''}` })}${bookingLinks(w.clash?.bookings)}`)).join('')}${web.map(booked).join('')}</section>` : ''}
  ${missed.length ? `<section class="cn-over cn-wk__missed" data-rise data-walkins><div class="cn-over__head">${icon('clock')}<span><b>${T('เลยวันรับแล้ว ยังไม่ส่งรถ {n} รายการ', { n: missed.length })}</b><small>${T('ลูกค้ามารับ กดส่งรถ ถ้าไม่มา กดยกเลิก รถจะได้ว่าง')}</small></span></div>
    ${missed.map((w) => row(w, `<small>${T('เช่าหน้าร้าน')} · ${T('รับ {from} คืน {to}', { from: nearDay(w.fromDay), to: nearDay(w.toDay) })}</small>${w.note ? `<small>${esc(w.note)}</small>` : ''}`,
      `${C.btn(T('ส่งรถ'), { variant: 'primary', icon: 'moto', attrs: 'data-do="out"' })}${C.btn(T('ยกเลิก'), { cls: 'cn-wk__no', attrs: 'data-do="cancel"' })}`)).join('')}</section>` : ''}`;
}
/** the button in the page's head, and the rows of walkInsHTML() → stop */
export function mountWalkIns(app) {
  const page = document.querySelector('.gk-view') ?? document;
  const click = (e) => {
    const open = e.target.closest('[data-walkin]'), b = e.target.closest('[data-walkins] [data-do]');
    if (open) { openAdd(open, app); return; }
    const w = b && store.walkIns().find((x) => x.id === b.closest('[data-wk]').dataset.wk);
    if (w) act(b.dataset.do, w, b, app);
  };
  page.addEventListener('click', click);
  return () => page.removeEventListener('click', click);
}

/* ---------- in ปฏิทินรถ ---------- */
/** each bike of each rental as a bar on the bike it went out on, or any of its model · one that is late has a second bar over the days it holds */
export function walkInBars(rowOf) {
  if (!walkInsOn()) return [];
  const t = today();
  return store.walkIns().flatMap((w) => Array.from({ length: w.quantity }, (_, slot) => {
    const k = w.bikes.find((x) => x.slot === slot), back = w.status === 'returned' || k?.back, late = w.late && !back;
    const end = back && w.toDay > t ? t : late ? t : w.toDay, bar = { model: w.model, row: rowOf(w.model, k?.bikeId), fixed: !!k?.bikeId, walkIn: w.id, edit: false };
    return [end > w.fromDay && { ...bar, id: `w-${w.id}-${slot}`, start: w.fromDay, end, label: T('หน้าร้าน·walkin'), note: w.note || '', status: back ? 'done' : w.status === 'out' ? 'out' : 'booked' },
      late && { ...bar, id: `wl-${w.id}-${slot}`, start: t, end: plus(t, w.clash ? 1 : 2), label: T('คืนช้า'), note: T('ครบ {day}', { day: dDM(thaiDay(w.returnAt)) }), status: 'booked' }].filter(Boolean);
  }).flat());
}
export const walkInLegend = () => (walkInsOn() ? `<div class="cn-wk__legend"><span><i></i>${T('จองผ่านเว็บ')}</span><span><i class="is-walk"></i>${T('เช่าหน้าร้าน')}</span><span><i class="is-hold"></i>${T('รอลูกค้าจ่าย')}</span>${lateWalkIns().length || lateBookings().length ? `<span><i class="is-late"></i>${T('คืนช้า ยังไม่รับคืน')}</span>` : ''}</div>` : '');
