/* Trips and activities on the traveller's site (src/tours.js): the cards, the panel a trip opens in (the kit's drawer:
   from the right, a sheet from the bottom on a phone, never a page change), booking in that panel, and the trip
   bookings in การจองของฉัน. Used by the destination guide (area.js), the shop page (shop.js), the bike booking
   (book.js: trips on the rental days, added to the booking and booked with it) and the bookings pages.
   Trips have no reviews yet, so no score shows for them anywhere. Pay the organiser on the day: nothing is charged. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { MY_BOOKINGS, noteBy, offNote } from '../../note.js';
import { reachRows } from '../../shop-reach.js';
import { drawer, toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { askLogin, needsLogin } from '../../login.js';
import { baht, icon, esc, dShort, dLong, dTime } from '../../ui.js';
import { T, LANG, pickName } from '../../i18n.js';
import { toursOf, daysOfTour, bookTour, cancelTourBooking, cancellable, dropsPackage, priceOf, runsOn, nextDays, today, categoryName } from '../../tours.js';
import { COUNTRIES } from './pages/book.js';
import { errorText } from '../../error-words.js';
import { inDays } from '../../pay-words.js';

export const tx = (o) => (o ? pickName(o.th, o.en) : '');
const CATS = () => [['all', T('ทั้งหมด')], ['snorkel', T('ดำน้ำตื้น')], ['dive', T('ดำน้ำลึก')], ['island', T('เที่ยวเกาะ ล่องเรือ')], ['fishing', T('ตกปลา ตกหมึก')], ['land', T('เที่ยวบนบก')]];
export const catName = (c) => categoryName(c, LANG);
const hours = (m) => (m % 60 ? T('{h} ชม. {m} นาที', { h: Math.floor(m / 60), m: m % 60 }) : T('{h} ชม.', { h: m / 60 }));
const perWord = (t) => (t.pricing === 'group' ? T('กลุ่ม') : T('คน'));
const startTimes = (t) => [...new Set(t.departures.map((d) => d.start))].join(', ');
const weekWord = (days) => (days.length === 7 ? T('ทุกวัน') : days.map((d) => [T('อา.'), T('จ.'), T('อ.'), T('พ.'), T('พฤ.'), T('ศ.'), T('ส.')][d]).join(' '));
const DOW = () => [T('อา.'), T('จ.'), T('อ.'), T('พ.'), T('พฤ.'), T('ศ.'), T('ส.')];
const MON = (d) => new Intl.DateTimeFormat(LANG === 'th' ? 'th-TH' : 'en-GB', { month: 'short' }).format(new Date(`${d}T00:00:00`));
const people = (b) => (b.trip?.pricing === 'group' || b.pricing === 'group' ? T('{n} คน (เหมา)', { n: b.adults + b.children })
  : `${T('ผู้ใหญ่ {n}', { n: b.adults })}${b.children ? ` · ${T('เด็ก {n}', { n: b.children })}` : ''}`);

/** a trip as a card (listingCard): opens its panel in place · week: say how often it was booked in the last 7 days
    (the activities page, from 2 bookings) */
export const tourCard = (t, { week = false } = {}) => C.listingCard({
  id: t.id, href: `#/tours/${t.city}/${t.id}`, title: tx(t.title), photos: [{ src: t.photos[0], alt: '' }], price: t.adult, unit: perWord(t), format: baht,
  rating: null, location: `${catName(t.category)} · ${hours(t.minutes)} · ${tx(t.shop.name)}`, ratio: '4/3',
  badges: [...(t.pickup ? [{ text: T('รับจากที่พัก'), icon: 'pin' }] : []), ...(week && t.bookedWeek >= 2 ? [{ text: T('จองแล้ว {n} ครั้งใน 7 วัน', { n: t.bookedWeek }), tone: 'accent' }] : [])],
  attrs: `data-tour="${esc(t.id)}" data-tcity="${esc(t.city)}"`,
});

/** a list of trips with the kind chips above (destination guide: option A) or without (the shop page) → binds itself */
export function mountTourList(host, { city, shop, title, sub, chips = true, rent = null, limit = 0 } = {}) {
  let alive = true, list = [], cat = 'all';
  const grid = () => {
    const shown = list.filter((t) => cat === 'all' || t.category === cat);
    return `<div class="cn-tgrid">${(limit ? shown.slice(0, limit) : shown).map(tourCard).join('')}</div>`;
  };
  const draw = () => {
    const kinds = CATS().filter(([c]) => c === 'all' || list.some((t) => t.category === c));
    host.innerHTML = `<div class="cn-tours__head"><h2 class="cn-h2">${esc(title)}</h2>${sub ? `<p class="cn-lead">${sub}</p>` : ''}</div>
      ${chips && kinds.length > 2 ? `<div class="cn-tours__chips">${C.chips(kinds, cat, { name: 'tourcat' })}</div>` : ''}
      <div class="cn-tours__grid">${grid()}</div>
      <p class="cn-tours__note">${icon('wallet')}${T('จองก่อน จ่ายที่ผู้จัดในวันเดินทาง ยังไม่ตัดเงินตอนจอง')}</p>`;
    host.hidden = false;
    C.bindChips(host, (name, v) => { if (name !== 'tourcat') return; cat = v; host.querySelector('.cn-tours__grid').innerHTML = grid(); C.animateBits?.(host.querySelector('.cn-tgrid')); });
  };
  host.addEventListener('click', (e) => {
    const a = e.target.closest('[data-tour]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    if (e.target.closest('.gk-lst__save')) return;
    e.preventDefault();
    const t = list.find((x) => x.id === a.dataset.tour);
    if (t) openTour(t, { rent, anchor: a });
  });
  toursOf({ city, shop }).then((l) => { if (!alive) return; list = l; if (l.length) draw(); }).catch(() => {});
  return () => { alive = false; };
}

/* ---------- where the organiser picks the traveller up ---------- */
/** the question, the same wherever a trip is picked: its page, the bike booking and a package. '' for a trip with no pick-up. Left empty: they go to the meeting point themselves */
export const pickupField = (t, value = '') => (t.pickup ? C.field(T('ชื่อที่พักให้ไปรับ'), C.input({ value, a: 'name="pickup" maxlength="300" autocomplete="off"', placeholder: T('เช่น ชื่อโรงแรม (ไม่ใส่ = ไปเองที่จุดนัดพบ)') })) : '');
/** a picked trip's answer in words, for the booking's summaries */
export const pickupLine = (p) => (!p.trip.pickup ? '' : p.pickup ? T('รับที่ {place}', { place: esc(p.pickup) }) : T('ไปเองที่จุดนัดพบ'));

/* ---------- the panel ---------- */
/** open a trip: read it and book it (mode book), or pick a day and a party to add to a bike booking (mode pick: only the
    rental days, no contact details but where to be picked up, onPick(selection)). rent: { from, to } underlines the rental days.
    stay: where the bike is delivered, offered as the place to be picked up from. */
export function openTour(t, { rent = null, mode = 'book', onPick, anchor, pick = null, stay = '' } = {}) {
  const first = rent && rent.from >= today() ? rent.from : today();
  const span = mode === 'pick' ? nextDays(first, Math.max(1, Math.min(14, (Date.parse(rent.to) - Date.parse(first)) / 864e5 + 1))) : nextDays(today(), 21);
  let hush = null;   // what was said of the press before
  const state = { day: pick?.day || null, dep: pick?.departureId || null, adults: pick?.adults || (t.pricing === 'group' ? 2 : 2), children: pick?.children || 0, seats: {} };
  const inRent = (d) => rent && d >= rent.from && d <= rent.to;
  const g = { ...(store.guest() || {}) };
  const me = store.me()?.user;
  const guest = { first: g.first || me?.firstName || '', last: g.last || me?.lastName || '', email: g.email || me?.email || '', phone: g.phone || me?.phone || '', country: g.country || me?.countryCode || 'TH' };

  const facts = `<div class="cn-tp__facts">
    <span>${icon('clock')}${hours(t.minutes)} · ${startTimes(t)}</span>
    ${t.pickup ? `<span>${icon('pin')}${esc(tx(t.pickupNote)) || T('รับจากที่พัก')}</span>` : `<span>${icon('pin')}${esc(tx(t.meeting))}</span>`}
    ${t.minAge ? `<span>${icon('user')}${T('อายุ {n} ปีขึ้นไป', { n: t.minAge })}</span>` : ''}
    ${t.pricing === 'group' ? `<span>${icon('people')}${T('เหมาทั้งกลุ่ม ไม่เกิน {n} คน', { n: t.groupMax })}</span>` : ''}
    <span>${icon('store')}${T('โดย {shop}', { shop: esc(tx(t.shop.name)) })}</span></div>`;
  const plan = t.itinerary?.length ? `<div class="cn-tp__sec"><b>${T('กำหนดการ')}</b><ol class="cn-tp__plan">${t.itinerary.map((x) => `<li><b>${esc(x.time || '')}</b><span>${esc(LANG === 'en' && x.en ? x.en : x.th)}</span></li>`).join('')}</ol></div>` : '';
  const split = (s) => String(s || '').split(/\s*[·\n]\s*/).filter(Boolean);
  const inc = split(tx(t.includes)), exc = split(tx(t.excludes));
  const incHTML = inc.length || exc.length ? `<div class="cn-tp__sec"><b>${T('รวมในราคา')}</b><div class="cn-tp__inc">${inc.map((x) => `<span class="is-yes">${icon('check')}${esc(x)}</span>`).join('')}${exc.map((x) => `<span class="is-no">${icon('close')}${esc(x)}</span>`).join('')}</div></div>` : '';

  const dayStrip = () => `<div class="cn-tp__days" role="listbox" aria-label="${T('เลือกวัน')}">${span.map((d) => {
    const runs = t.departures.some((x) => runsOn(x, d)), slots = state.seats[d], open = slots?.some((x) => !x.closed && x.left > 0);
    const off = !runs || (slots && !open);
    return `<button type="button" role="option" class="cn-tp__day${d === state.day ? ' is-on' : ''}${inRent(d) ? ' is-rent' : ''}${off ? ' is-off' : ''}" data-day="${d}" aria-selected="${d === state.day}" ${off ? 'disabled' : ''}>
      <small>${DOW()[new Date(`${d}T00:00:00`).getDay()]}</small><b>${Number(d.slice(8))}</b><small>${MON(d)}</small></button>`; }).join('')}</div>`;
  const rounds = () => {
    if (!state.day) return `<p class="cn-muted cn-small">${T('เลือกวันก่อน แล้วเลือกรอบ')}</p>`;
    const slots = state.seats[state.day];
    if (!slots) return `<p class="cn-loading">${T('กำลังดูที่ว่าง…')}</p>`;
    return slots.map((s) => {
      const d = t.departures.find((x) => x.id === s.departureId), off = s.closed || s.left <= 0;
      return `<button type="button" class="cn-tp__round${s.departureId === state.dep ? ' is-on' : ''}" data-dep="${s.departureId}" ${off ? 'disabled' : ''}>
        <span><b>${d.start}${d.end ? `–${d.end}` : ''}</b>${tx(d.label) ? ` · ${esc(tx(d.label))}` : ''}</span>
        <span class="cn-muted">${s.closed ? T('ปิดรอบนี้') : s.left <= 0 ? T('เต็มแล้ว') : t.pricing === 'group' ? T('ว่าง {n} ลำ', { n: s.left }) : T('เหลือ {n} ที่', { n: s.left })}</span></button>`;
    }).join('');
  };
  const left = () => state.seats[state.day]?.find((x) => x.departureId === state.dep)?.left ?? 99;
  const qty = () => (t.pricing === 'group'
    ? `<div><span><b>${T('จำนวนคน')}</b><small>${T('{price} ต่อกลุ่ม ไม่เกิน {n} คน', { price: baht(t.adult), n: t.groupMax })}</small></span><div data-q="adults" data-max="${t.groupMax}" data-label="${esc(T('จำนวนคน'))}"></div></div>`
    : `<div><span><b>${T('ผู้ใหญ่')}</b><small>${T('{price} ต่อคน', { price: baht(t.adult) })}</small></span><div data-q="adults" data-max="${Math.max(1, Math.min(20, left() - state.children))}" data-label="${esc(T('ผู้ใหญ่'))}"></div></div>
      ${t.child != null ? `<div><span><b>${T('เด็ก {a}–{b} ปี', { a: t.childAges[0], b: t.childAges[1] })}</b><small>${T('{price} ต่อคน', { price: baht(t.child) })}</small></span><div data-q="children">${C.qtyBtn({ value: state.children, min: 0, max: Math.max(0, Math.min(20, left() - state.adults)), variant: 'soft', words: { label: T('เด็ก') } })}</div></div>` : ''}`);
  const total = () => priceOf(t, state.adults, state.children);
  const totalHTML = () => `<span><small class="cn-muted">${t.pricing === 'group' ? T('เหมาทั้งกลุ่ม') : T('ยอดรวม {n} คน', { n: state.adults + state.children })}</small><b>${baht(total())}</b></span><small class="cn-muted">${T('จ่ายที่ผู้จัดวันเดินทาง')}</small>`;
  const contact = mode === 'book' ? `<div class="cn-tp__sec cn-tp__form"><b>${T('ข้อมูลผู้จอง')}</b>
    <div class="cn-form__2">${C.field(T('ชื่อ'), C.input({ value: guest.first, a: 'name="first" required maxlength="100" autocomplete="given-name"' }))}${C.field(T('นามสกุล'), C.input({ value: guest.last, a: 'name="last" required maxlength="100" autocomplete="family-name"' }))}</div>
    ${C.field(T('อีเมล'), C.input({ type: 'email', value: guest.email, a: 'name="email" required autocomplete="email"' }), T('เราส่งเลขการจองและ PIN ไปที่อีเมลนี้'))}
    <div class="cn-form__2">${C.field(T('โทรศัพท์มือถือ'), C.input({ type: 'tel', value: guest.phone, a: 'name="phone" required minlength="9" autocomplete="tel" inputmode="tel"' }), T('ผู้จัดใช้ติดต่อวันเดินทาง'))}${C.field(T('ประเทศ/ภูมิภาค'), C.select(COUNTRIES, guest.country, 'name="country"'))}</div>
    ${pickupField(t)}
    ${C.field(T('ฝากถึงผู้จัด'), `<textarea class="gk-input" name="note" rows="2" maxlength="500" placeholder="${T('เช่น แพ้อาหารทะเล ว่ายน้ำไม่เป็น')}"></textarea>`)}</div>` : t.pickup ? `<div class="cn-tp__sec cn-tp__form">${pickupField(t, pick ? pick.pickup || '' : stay)}</div>` : '';

  const body = `<div class="cn-tp">
    <div class="cn-tp__photos">${t.photos.slice(0, 3).map((p, i) => `<img src="${esc(p)}" alt="" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>
    <div class="cn-tp__in">
      <div class="cn-tp__tags">${C.tag(catName(t.category), 'accent')}${t.pickup ? C.tag(T('รับจากที่พัก'), '') : ''}</div>
      ${facts}
      ${tx(t.summary) ? `<p class="cn-tp__summary">${esc(tx(t.summary))}</p>` : ''}
      ${plan}${incHTML}
      <div class="cn-tp__sec"><b>${T('เลือกวัน')}</b>${rent ? ` <small class="cn-muted">· ${T('ขีดใต้ = วันที่คุณเช่ารถอยู่')}</small>` : ''}<div data-days>${dayStrip()}</div></div>
      <div class="cn-tp__sec"><b>${T('รอบ')}</b><div class="cn-tp__rounds" data-rounds>${rounds()}</div></div>
      <div class="cn-tp__sec cn-tp__qty" data-qtys>${qty()}</div>
      <div class="cn-tp__total" data-total>${totalHTML()}</div>
      ${contact}
      <ul class="cn-tp__pay"><li>${icon('check')}${T('ยังไม่ตัดเงิน จ่ายเงินสดหรือโอนให้ {shop} ในวันเดินทาง แสดง PIN ยืนยันตัว', { shop: esc(tx(t.shop.name)) })}</li>
        <li>${icon('check')}${t.cancelHours ? inDays(T('ยกเลิกฟรีก่อนออกเดินทาง {n} ชม.', { n: t.cancelHours })) : T('ยกเลิกฟรีได้จนถึงเวลาออกเดินทาง')}</li>
        <li>${icon('check')}${T('ถ้าคลื่นลมแรงหรือผู้จัดปิดรอบ การจองถูกยกเลิกให้และแจ้งทางอีเมล ไม่มีค่าใช้จ่าย')}</li></ul>
    </div></div>`;
  const foot = `<div class="cn-tp__foot">${C.btn(mode === 'pick' ? (pick ? T('บันทึกการเปลี่ยนแปลง') : T('เพิ่มในการจอง')) : T('จองทริปนี้'), { variant: 'primary', block: true, icon: mode === 'pick' ? 'plus' : 'calendar', attrs: 'data-go disabled' })}</div>`;

  return drawer({
    title: tx(t.title), sub: T('ทริปและกิจกรรม · {city}', { city: tx(t.shop.name) }), body: C.raw(body), foot: C.raw(foot),
    onMount: (box, close) => {
      const go = box.querySelector('[data-go]');
      let qs = [];
      const ready = () => { go.disabled = !(state.day && state.dep && state.adults + state.children >= 1); };
      const paintQty = () => {
        qs.forEach((q) => q?.destroy?.());
        box.querySelector('[data-qtys]').innerHTML = qty();
        qs = [...box.querySelectorAll('[data-q]')].map((el) => {
          const onChange = (n) => { state[el.dataset.q] = n; box.querySelector('[data-total]').innerHTML = totalHTML(); ready(); };
          return el.dataset.q === 'adults' ? C.stepper(el, { value: state.adults, min: 1, max: Number(el.dataset.max), size: 'sm', words: { label: el.dataset.label }, onChange }) : C.qtyButton(el.querySelector('.gk-qty'), { onChange });   // never none: one grown-up is a number, not a button that says "add"
        });
      };
      const paintRounds = () => { box.querySelector('[data-rounds]').innerHTML = rounds(); };
      const load = async () => {
        try {
          const days = await daysOfTour(t, span[0], span[span.length - 1]);
          for (const d of span) state.seats[d] = days[d] || [];
        } catch { for (const d of span) state.seats[d] ||= null; toast(T('ดูที่ว่างไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        if (!box.isConnected) return;
        if (!state.day) state.day = span.find((d) => state.seats[d]?.some((x) => !x.closed && x.left > 0) && (!rent || inRent(d))) || null;
        if (state.day && !state.dep) state.dep = state.seats[state.day]?.find((x) => !x.closed && x.left > 0)?.departureId || null;
        box.querySelector('[data-days]').innerHTML = dayStrip(); paintRounds(); paintQty(); ready();
      };
      box.addEventListener('click', (e) => {
        const d = e.target.closest('[data-day]');
        if (d && !d.disabled) { state.day = d.dataset.day; state.dep = state.seats[state.day]?.find((x) => !x.closed && x.left > 0)?.departureId || null;
          box.querySelectorAll('[data-day]').forEach((b) => { b.classList.toggle('is-on', b === d); b.setAttribute('aria-selected', b === d); }); paintRounds(); paintQty(); ready(); return; }
        const r = e.target.closest('[data-dep]');
        if (r && !r.disabled) { state.dep = r.dataset.dep; paintRounds(); paintQty(); ready(); }
      });
      paintQty(); ready(); load();

      go.addEventListener('click', async () => {
        const dep = t.departures.find((x) => x.id === state.dep);
        if (t.pricing === 'person' && state.adults + state.children > left()) { toast(T('รอบนี้เหลือ {n} ที่', { n: left() }), { warn: true }); return; }
        if (mode === 'pick') {
          onPick?.({ trip: t, departureId: state.dep, day: state.day, start: dep.start, end: dep.end, label: dep.label, adults: state.adults, children: t.pricing === 'group' ? 0 : state.children, total: total(), ...(t.pickup && { pickup: box.querySelector('[name="pickup"]').value.trim() }) });
          close(); return;
        }
        const f = box.querySelector('.cn-tp__form');
        const v = Object.fromEntries([...f.querySelectorAll('[name]')].map((i) => [i.name, i.value.trim()]));
        const bad = !v.first ? 'first' : !v.last ? 'last' : !/^\S+@\S+\.\S+$/.test(v.email) ? 'email' : v.phone.replace(/\D/g, '').length < 9 ? 'phone' : null;
        if (bad) { const i = f.querySelector(`[name="${bad}"]`); M.shake(i.closest('.gk-field') || i); i.focus(); toast(T('กรอกชื่อ อีเมล และเบอร์โทรให้ครบ'), { warn: true }); return; }
        hush?.(); hush = null; offNote(go);
        if (needsLogin() && !(await askLogin({ reload: false, anchor: go }))) return;
        go.disabled = true; go.classList.add('gk-is-busy');
        try {
          const b = await bookTour({ trip: t, departureId: state.dep, day: state.day, adults: state.adults, children: t.pricing === 'group' ? 0 : state.children,
            guest: { firstName: v.first, lastName: v.last, email: v.email, phone: v.phone, countryCode: v.country === 'OTHER' ? null : v.country }, pickupAddress: v.pickup, note: v.note });
          box.querySelector('.gk-drawer__body, .gk-modal__body')?.scrollTo?.({ top: 0 });
          box.querySelector('.cn-tp').outerHTML = bookedHTML(b);
          box.querySelector('.cn-tp__foot').innerHTML = `<a class="gk-btn gk-btn--block" href="#/trips/upcoming" data-close>${T('ดูในการจองของฉัน')}</a>`;
          M.pop(box.querySelector('.cn-tbooked__codes'));
        } catch (err) {
          go.disabled = false; go.classList.remove('gk-is-busy'); M.shake(go);
          const msg = { sold_out: T('ที่นั่งรอบนี้เพิ่งเต็ม เลือกรอบหรือวันอื่น'), departure_closed: T('ผู้จัดปิดรอบนี้แล้ว เลือกรอบหรือวันอื่น'), too_late: T('รอบนี้ใกล้ออกเดินทางแล้ว เลือกรอบอื่น'), group_size: T('จำนวนคนเกินที่เรือรับได้') }[err.code];
          if (err.code === 'unsure') noteBy(go, T('ยังไม่แน่ใจว่าจองสำเร็จหรือยัง ดูที่การจองของฉันก่อนกดจองอีกครั้ง'), MY_BOOKINGS());
          else hush = toast(msg || T('จองไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
          if (err.code === 'sold_out' || err.code === 'departure_closed') { state.seats = {}; state.dep = null; load(); }
        }
      });
    },
  });
}

/** what the panel shows once booked: the number and the PIN (shown once; this browser remembers it) */
const bookedHTML = (b) => `<div class="cn-tp cn-tbooked"><div class="cn-tp__in">
  <div class="cn-tbooked__head">${icon('check')}<div><b>${T('จองทริปแล้ว')}</b><small>${T('ส่งเลขการจองและ PIN ไปที่ {email} แล้ว', { email: esc(b.guest?.email || '') })}</small></div></div>
  <div class="cn-tbooked__codes"><div><small>${T('หมายเลขการจอง')}</small><b class="cn-mono">${b.ref}</b></div>${b.pin ? `<div><small>${T('PIN (แจ้งผู้จัด)')}</small><b class="cn-mono">${b.pin}</b></div>` : ''}</div>
  ${tourFacts(b)}
  <ul class="cn-tp__pay"><li>${icon('wallet')}${T('จ่าย {amount} ให้ {shop} ในวันเดินทาง', { amount: baht(b.total), shop: esc(tx(b.shop.name)) })}</li>
    <li>${icon('clock')}${T('ไปถึงจุดนัดพบก่อนเวลา 15 นาที')}</li></ul></div></div>`;

const tourFacts = (b) => `<dl class="cn-kv cn-tbooked__kv">
  <div><dt>${T('ทริป')}</dt><dd><b>${esc(tx(b.trip.title))}</b></dd></div>
  <div><dt>${T('วันและเวลา')}</dt><dd>${dLong(b.day)} · ${b.start}${b.end ? `–${b.end}` : ''}${tx(b.label) ? ` · ${esc(tx(b.label))}` : ''}</dd></div>
  <div><dt>${T('จุดนัดพบ')}</dt><dd>${b.pickupAddress ? T('รับที่ {place}', { place: esc(b.pickupAddress) }) : esc(tx(b.trip.meeting))}</dd></div>
  <div><dt>${T('ผู้เดินทาง')}</dt><dd>${people(b)}</dd></div>
  <div><dt>${T('ผู้จัด')}</dt><dd>${esc(tx(b.shop.name))}</dd></div>
  ${reachRows(b.shop).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}
  <div><dt>${T('จ่ายวันเดินทาง')}</dt><dd><b>${baht(b.total)}</b></dd></div></dl>`;

/* ---------- trip bookings in การจองของฉัน ---------- */
const STATUS = () => ({ awaiting_payment: [T('รอจ่ายค่าจอง'), 'warn'], payment_expired: [T('หมดเวลาจ่าย'), ''], confirmed: [T('ยืนยันแล้ว'), 'good'], attended: [T('ไปแล้ว'), ''], no_show: [T('ไม่ได้ไป'), 'warn'], cancelled: [T('ยกเลิกแล้ว'), 'bad'] });
/** a trip booking as a card in the bookings list: opens its panel */
export const tourBookingCard = (b) => {
  const [label, tone] = STATUS()[b.status] || [b.status, ''];
  return `<article class="gk-card cn-trip cn-trip--tour">
    <a class="cn-trip__photo" href="#/tours/booking/${b.ref}" data-tourbooking="${b.ref}" tabindex="-1" aria-hidden="true"><img src="${esc(b.trip.photo || '')}" alt="" loading="lazy"></a>
    <div class="cn-trip__main">
      <p class="cn-trip__top">${C.tag(label, tone)}${C.tag(T('ทริป'), 'accent')}${b.bikeRef ? `<span>${icon('moto')}${T('จองพร้อมรถ {ref}', { ref: esc(b.bikeRef) })}</span>` : ''}</p>
      <h3><a href="#/tours/booking/${b.ref}" data-tourbooking="${b.ref}">${esc(tx(b.trip.title))}</a></h3>
      <p class="cn-trip__meta">${icon('calendar')}${dShort(b.day)} · ${b.start}${b.end ? `–${b.end}` : ''}</p>
      <p class="cn-trip__meta">${icon('store')}${esc(tx(b.shop.name))} · ${people(b)}</p>
      ${b.status === 'cancelled' && b.cancelledBy === 'shop' ? `<p class="cn-trip__meta cn-warnline">${icon('alert')}${T('ผู้จัดยกเลิกรอบนี้')}${b.cancelReason ? `: ${esc(b.cancelReason)}` : ''}</p>` : ''}
    </div>
    <div class="cn-trip__side"><small>${T('หมายเลขการจอง')}</small><span class="cn-mono">${b.ref}</span><b>${baht(b.total)}</b><small>${T('จ่ายที่ผู้จัด')}</small>
      <a class="gk-btn gk-btn--sm" href="#/tours/booking/${b.ref}" data-tourbooking="${b.ref}"><span>${T('ดูการจอง')}</span>${icon('chevR')}</a></div>
  </article>`;
};

/** one trip booking in the panel: the number, PIN, when, where, and cancelling while it is free */
export function openTourBooking(b, { anchor, onChange } = {}) {
  const [label, tone] = STATUS()[b.status] || [b.status, ''];
  const body = `<div class="cn-tp cn-tbooked"><div class="cn-tp__in">
    <p>${C.tag(label, tone)}</p>
    <div class="cn-tbooked__codes"><div><small>${T('หมายเลขการจอง')}</small><b class="cn-mono">${b.ref}</b></div>${b.status !== 'confirmed' ? '' : `<div><small>${T('PIN (แจ้งผู้จัด)')}</small>${b.pin ? `<b class="cn-mono">${b.pin}</b>`
      : `<p class="cn-muted">${b.guest?.email ? T('อยู่ในอีเมลยืนยันการจองที่ส่งไปที่ {email}', { email: esc(b.guest.email) }) : T('อยู่ในอีเมลยืนยันการจอง')}</p>`}</div>`}</div>
    ${tourFacts(b)}
    ${b.status === 'cancelled' ? `<p class="cn-muted">${b.cancelledBy === 'shop' ? T('ผู้จัดยกเลิกรอบนี้ ไม่มีค่าใช้จ่าย') : T('คุณยกเลิกการจองนี้แล้ว ไม่มีค่าใช้จ่าย')}${b.cancelReason ? ` · ${esc(b.cancelReason)}` : ''}</p>`
      : b.status === 'confirmed' ? `<ul class="cn-tp__pay"><li>${icon(cancellable(b) ? 'check' : 'info')}${cancellable(b) ? T('ยกเลิกฟรีได้ถึง {time}', { time: dTime(b.freeCancelUntil) }) : T('เลยกำหนดยกเลิกฟรีแล้ว ติดต่อผู้จัดถ้าไปไม่ได้')}</li></ul>` : ''}
  </div></div>`;
  drawer({
    title: tx(b.trip.title), sub: T('การจองทริป'), body: C.raw(body),
    foot: cancellable(b) ? C.raw(`<div class="cn-tp__foot">${C.btn(T('ยกเลิกการจองทริป'), { variant: 'ghost', icon: 'close', attrs: 'data-cancel' })}</div>`) : '',
    onMount: (box, close) => box.querySelector('[data-cancel]')?.addEventListener('click', async (e) => {
      if (!(await confirm({ title: T('ยกเลิกการจองทริปนี้'), body: dropsPackage(b) ? T('ทริปนี้เป็นส่วนหนึ่งของแพ็กเกจรถ + ทริป ยกเลิกแล้วส่วนลดแพ็กเกจหายไป ค่าเช่ารถกลับเป็นราคาปกติ (รถยังจองอยู่)') : T('ไม่มีค่าใช้จ่าย ที่นั่งจะกลับไปให้คนอื่นจองได้'), ok: T('ยกเลิกการจอง'), cancel: T('ไม่ยกเลิก'), danger: true, anchor: e.currentTarget }))) return;
      try { await cancelTourBooking(b.ref); toast(T('ยกเลิกการจองทริปแล้ว'), { icon: 'check' }); close(); onChange?.(); }
      catch (err) { toast(err.code === 'too_late_to_cancel' ? T('เลยกำหนดยกเลิกฟรีแล้ว ติดต่อผู้จัด') : errorText(err) || T('ยกเลิกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
    }),
  });
}

/* ---------- during the bike booking: trips on the rental days (option A) ---------- */
/** a picked trip as a row of the "trips on your days" card, or in the price summary */
export const pickLine = (p) => `${dShort(p.day)} · ${p.start} · ${p.trip.pricing === 'group' ? T('{n} คน (เหมา)', { n: p.adults }) : `${T('ผู้ใหญ่ {n}', { n: p.adults })}${p.children ? ` · ${T('เด็ก {n}', { n: p.children })}` : ''}`}`;
export { weekWord, people, hours };
