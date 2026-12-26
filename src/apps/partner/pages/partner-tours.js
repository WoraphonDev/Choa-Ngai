/* จัดการร้าน › ทริปและกิจกรรม — two tabs:
     ลูกค้าแต่ละรอบ (#/tours/day)   the day's departures, each with who booked: check the PIN, mark who came (or did not),
                                   and close a departure for the weather (its travellers are cancelled, emailed and told
                                   in their bell, at no cost to them)
     ทริปของร้าน (#/tours/list)     the shop's trips: add one, change one (both wait for the team before they show), photos,
                                   pause, show again, withdraw
     แพ็กเกจรถ + ทริป (#/tours/packages)  a bike of the shop + one of its trips, rented at least N days, at a discount the shop
                                   gives (baht or %); waits for the team unless ตั้งค่า in the back office says not (0026)
   The form opens in a drawer over the page. Travellers pay the shop on the day; the site charges nothing. Data: src/tours.js
   (the API, or this browser on the sample data). */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { drawer, modal, toast, confirm } from '@gecko-ui-kit/overlays';
import { icon, esc, baht, dLong } from '../../../ui.js';
import { store } from '../../../store.js';
import { linkTo } from '../../shell.js';
import { T, LANG } from '../../../i18n.js';
import { MODELS } from '../../../data/catalog.js';
import { myPackages, savePackage, setPackageStatus, packageOff, PACKAGE_LIMITS } from '../../../tours.js';
import { errorText } from '../../../error-words.js';
import { inDays } from '../../../pay-words.js';
import { myTours, saveTour, setTourStatus, addTourPhoto, removeTourPhoto, dayBookings, checkTourPin, markTourBooking, closeDeparture, openDeparture,
  tourCategories, categoryName, CANCEL_CHOICES, TOUR_LIMITS, today } from '../../../tours.js';

const nm = (o) => (o ? (LANG === 'en' && o.en) || o.th : '');
const STATUS = () => ({ pending: [T('รอทีมงานตรวจ'), 'warn'], published: [T('ขายอยู่'), 'good'], rejected: [T('ไม่ผ่านการตรวจ'), 'bad'], paused: [T('พักขาย'), ''] });
const BSTATUS = () => ({ confirmed: [T('รอมา'), 'accent'], attended: [T('มาแล้ว'), 'good'], no_show: [T('ไม่มา'), 'warn'], cancelled: [T('ยกเลิก'), 'bad'] });
const DOW = () => [T('อา.'), T('จ.'), T('อ.'), T('พ.'), T('พฤ.'), T('ศ.'), T('ส.')];
const PROBLEM = () => ({ too_many_pending: T('มีทริปรอตรวจครบ {n} ทริปแล้ว รอทีมงานตรวจก่อน', { n: TOUR_LIMITS.pendingMax }), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านแก้ทริปได้'),
  invalid: T('ข้อมูลบางช่องไม่ถูกต้อง ตรวจอีกครั้ง'), sample: T('ทริปตัวอย่างแก้ไม่ได้ในเดโม'), bad_status: T('เปลี่ยนสถานะนี้ไม่ได้'), wrong_pin: T('PIN ไม่ถูกต้อง'), pin_locked: T('กรอก PIN ผิดครบ 5 ครั้ง รอ 15 นาที หรือตรวจบัตรแทน'),
  package_exists: T('มีแพ็กเกจของรถรุ่นนี้กับทริปนี้อยู่แล้ว แก้แพ็กเกจเดิมแทน'), discount_too_big: T('ส่วนลดมากเกินกว่าที่เว็บกำหนด ลดส่วนลดลงแล้วลองอีกครั้ง'),
  unknown_model: T('ร้านไม่มีรถรุ่นนี้แล้ว'), unknown_trip: T('ไม่พบทริปนี้'), too_many_packages: T('มีแพ็กเกจครบจำนวนแล้ว ถอนแพ็กเกจที่ไม่ใช้ก่อน'),
  not_started: T('ยังไม่ถึงเวลาออกเดินทาง'), already_closed: T('รอบนี้ปิดไปแล้ว'), no_storage: T('เดโมยังอัปโหลดรูปไม่ได้') });
const fail = (err) => toast(PROBLEM()[err.code] || errorText(err) || T('ทำไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const people = (b) => (b.trip?.pricing === 'group' ? T('{n} คน (เหมา)', { n: b.adults + b.children }) : `${T('ผู้ใหญ่ {n}', { n: b.adults })}${b.children ? ` · ${T('เด็ก {n}', { n: b.children })}` : ''}`);

let tab = 'day', day = today();

/* ---------- the day's departures ---------- */
const bookingRow = (b, started) => {
  const [label, tone] = BSTATUS()[b.status] || [b.status, ''];
  return `<li class="cn-ptb" data-ref="${b.ref}">
    <div class="cn-ptb__who"><b>${esc(b.guest.firstName)} ${esc(b.guest.lastName)}</b><small>${people(b)} · ${b.guest.phone ? `<a href="tel:${esc(b.guest.phone)}">${esc(b.guest.phone)}</a>` : b.guest.contactHidden ? (b.guest.contactWhy === 'status' ? T('ซ่อนเบอร์แล้ว') : T('ซ่อนเบอร์แล้ว (จบเกิน 7 วัน)')) : '—'}${b.guest.countryCode ? ` · ${esc(b.guest.countryCode)}` : ''}</small>
      ${b.pickupAddress ? `<small>${icon('pin')}${T('รับที่ {place}', { place: esc(b.pickupAddress) })}</small>` : ''}${b.note ? `<small>${icon('chat')}${esc(b.note)}</small>` : ''}
      <small class="cn-mono">${b.ref}</small></div>
    <div class="cn-ptb__side"><b>${baht(b.total)}</b>${C.tag(label, tone)}
      ${b.status === 'confirmed' ? `<div class="cn-ptb__acts">${C.btn(T('ตรวจ PIN'), { size: 'sm', variant: 'primary', icon: 'key', attrs: 'data-pin' })}${C.btn(T('มาแล้ว'), { size: 'sm', icon: 'check', attrs: 'data-came' })}${started ? C.btn(T('ไม่มา'), { size: 'sm', variant: 'ghost', attrs: 'data-noshow' }) : ''}</div>` : ''}</div>
  </li>`;
};
const departureCard = (d) => {
  const started = new Date(`${day}T${d.start}:00+07:00`) <= new Date();
  const live = d.bookings.filter((b) => b.status !== 'cancelled'), gone = d.bookings.filter((b) => b.status === 'cancelled');
  return `<section class="gk-card cn-ptdep${d.closed ? ' is-closed' : ''}" data-dep="${d.id}">
    <div class="cn-ptdep__head"><div><b>${d.start}${d.end ? `–${d.end}` : ''} · ${esc(nm(d.title))}</b><small>${nm(d.label) ? `${esc(nm(d.label))} · ` : ''}${d.pricing === 'group' ? T('จองแล้ว {n}/{m} ลำ', { n: d.sold, m: d.seats }) : T('จองแล้ว {n}/{m} ที่', { n: d.sold, m: d.seats })}</small></div>
      <div class="cn-ptdep__acts">${d.closed ? `${C.tag(T('ปิดรอบ'), 'bad')}${day >= today() ? C.btn(T('เปิดรอบอีกครั้ง'), { size: 'sm', variant: 'ghost', attrs: 'data-open' }) : ''}`
        : day >= today() && !started ? C.btn(T('ปิดรอบ'), { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-close' }) : ''}</div></div>
    ${d.closed && d.closeReason ? `<p class="cn-ptdep__why">${icon('alert')}${esc(d.closeReason)}</p>` : ''}
    ${live.length ? `<ul class="cn-ptbs">${live.map((b) => bookingRow(b, started)).join('')}</ul>` : `<p class="cn-muted cn-small">${T('ยังไม่มีคนจองรอบนี้')}</p>`}
    ${gone.length ? `<details class="cn-ptdep__gone"><summary>${T('ยกเลิกแล้ว {n} รายการ', { n: gone.length })}</summary><ul class="cn-ptbs">${gone.map((b) => bookingRow(b, started)).join('')}</ul></details>` : ''}
  </section>`;
};

/* ---------- the shop's trips ---------- */
const tripRow = (t) => {
  const [label, tone] = STATUS()[t.status] || [t.status, ''];
  return `<li class="gk-card cn-pttrip" data-trip="${esc(t.uuid)}">
    <img src="${esc(t.photos[0])}" alt="" loading="lazy">
    <div class="cn-pttrip__main"><p class="cn-pttrip__top">${C.tag(label, tone)}<small>${esc(categoryName(t.category, LANG))}</small></p>
      <b>${esc(nm(t.title))}</b>
      <small>${baht(t.adult)}/${t.pricing === 'group' ? T('กลุ่ม') : T('คน')} · ${t.departures.map((d) => `${d.start} ${d.days.length === 7 ? T('ทุกวัน') : d.days.map((x) => DOW()[x]).join(' ')}`).join(', ')}</small>
      ${t.upcoming ? `<small>${icon('calendar')}${T('การจองที่กำลังจะถึง {n}', { n: t.upcoming })}</small>` : ''}
      ${t.status === 'rejected' && t.reviewNote ? `<div class="cn-prev__reply"><b>${T('ข้อความจากทีมงาน')}</b><p>${esc(t.reviewNote)}</p></div>` : ''}
      ${t.status === 'pending' ? `<small class="cn-muted">${T('ทีมงานตรวจภายใน 2 วันทำการ แล้วทริปจะขึ้นในคู่มือจุดหมาย หน้าร้าน และตอนลูกค้าจองรถ')}</small>` : ''}</div>
    <div class="cn-pttrip__acts">
      ${C.btn(T('แก้ไข'), { size: 'sm', icon: 'edit', attrs: 'data-edit' })}
      ${t.status === 'published' ? `<a class="gk-btn gk-btn--sm gk-btn--ghost" href="${linkTo('customer', `tours/${t.city}/${t.id}`)}" target="_blank" rel="noopener">${icon('eye')}<span>${T('ดูหน้าลูกค้า')}</span></a>${C.btn(T('พักขาย'), { size: 'sm', variant: 'ghost', icon: 'pause', attrs: 'data-status="paused"' })}` : ''}
      ${t.status === 'paused' ? C.btn(T('ขายต่อ'), { size: 'sm', variant: 'ghost', icon: 'play', attrs: 'data-status="published"' }) : ''}
      ${C.btn(T('ถอนทริป'), { size: 'sm', variant: 'ghost', icon: 'trash', attrs: 'data-status="withdrawn"' })}
    </div></li>`;
};

/* ---------- the form (a drawer) ---------- */
const blankDep = () => ({ start: '09:00', end: '', days: [0, 1, 2, 3, 4, 5, 6], labelTh: '', seats: '' });
const formOf = (t) => (t ? {
  category: t.category, titleTh: t.title.th, titleEn: t.title.en, summaryTh: t.summary?.th || '', summaryEn: t.summary?.en || '',
  itinerary: t.itinerary.map((x) => `${x.time ? `${x.time} ` : ''}${x.th}`).join('\n'), includesTh: (t.includes?.th || '').split(/\s*·\s*/).join('\n'), excludesTh: (t.excludes?.th || '').split(/\s*·\s*/).join('\n'),
  pricing: t.pricing, adult: t.adult, child: t.child ?? '', childMin: t.childAges?.[0] ?? 4, childMax: t.childAges?.[1] ?? 11, minAge: t.minAge ?? '', groupMax: t.groupMax ?? 6,
  seats: t.seats, hours: t.minutes / 60, meetingTh: t.meeting?.th || '', meetingEn: t.meeting?.en || '', pickup: t.pickup, pickupNoteTh: t.pickupNote?.th || '', cancelHours: t.cancelHours,
  departures: t.departures.map((d) => ({ id: d.id, start: d.start, end: d.end || '', days: d.days, labelTh: d.label.th, seats: d.seats || '' })), rowVersion: t.rowVersion,
} : { category: tourCategories()[0] || 'snorkel', titleTh: '', titleEn: '', summaryTh: '', summaryEn: '', itinerary: '', includesTh: '', excludesTh: '', pricing: 'person', adult: '', child: '', childMin: 4, childMax: 11,
  minAge: '', groupMax: 6, seats: 20, hours: 4, meetingTh: '', meetingEn: '', pickup: false, pickupNoteTh: '', cancelHours: 24, departures: [blankDep()] });

const depRow = (d, i) => `<div class="cn-ptform__dep" data-i="${i}">
  <div class="cn-ptform__times">${C.field(T('ออก'), C.input({ type: 'time', value: d.start, a: `name="d_start" required` }))}${C.field(T('กลับ'), C.input({ type: 'time', value: d.end, a: 'name="d_end"' }))}
    ${C.field(T('ป้าย (ไม่บังคับ)'), C.input({ value: d.labelTh, placeholder: T('เช่น เรือใหญ่'), a: 'name="d_label" maxlength="60"' }))}${C.field(T('ที่นั่ง'), C.input({ type: 'number', value: d.seats, placeholder: T('ตามทริป'), a: 'name="d_seats" min="1" max="200" inputmode="numeric"' }))}</div>
  <div class="cn-ptform__days">${C.chips(DOW().map((x, j) => [String(j), x]), d.days.map(String), { name: `days${i}`, multi: true })}
    ${i ? C.btn(T('ลบรอบ'), { size: 'sm', variant: 'ghost', icon: 'trash', attrs: 'data-deldep' }) : ''}</div></div>`;

const formHTML = (f) => `<form class="cn-ptform" novalidate>
  <div class="cn-form__2">${C.field(T('ประเภท'), C.select([...new Set([...tourCategories(), ...(f.category ? [f.category] : [])])].map((c) => [c, categoryName(c, LANG)]), f.category, 'name="category"'))}
    ${C.field(T('ยกเลิกฟรีก่อนออกเดินทาง'), C.select(CANCEL_CHOICES.map((h) => [String(h), h ? inDays(T('{n} ชม.', { n: h })) : T('ถึงเวลาออก')]), String(f.cancelHours), 'name="cancelHours"'))}</div>
  ${C.field(T('ชื่อทริป'), C.input({ value: f.titleTh, placeholder: T('เช่น ดำน้ำตื้นรอบเกาะ 5 จุด รวมเกาะนางยวน'), a: `name="titleTh" required minlength="${TOUR_LIMITS.title[0]}" maxlength="${TOUR_LIMITS.title[1]}"` }))}
  ${C.field(T('รายละเอียดสั้นๆ'), `<textarea class="gk-input" name="summaryTh" rows="3" maxlength="${TOUR_LIMITS.summary}" placeholder="${T('ไปไหน ทำอะไร เหมาะกับใคร')}">${esc(f.summaryTh)}</textarea>`)}
  ${C.field(T('กำหนดการ'), `<textarea class="gk-input" name="itinerary" rows="4" placeholder="${T('บรรทัดละข้อ เช่น\n09:00 รับจากที่พัก\n12:00 อาหารกลางวันบนเกาะ')}">${esc(f.itinerary)}</textarea>`, T('ไม่เกิน {n} บรรทัด ไม่ใส่ก็ได้', { n: TOUR_LIMITS.itinerary }))}
  <div class="cn-form__2">${C.field(T('รวมในราคา'), `<textarea class="gk-input" name="includesTh" rows="3" placeholder="${T('บรรทัดละข้อ เช่น อุปกรณ์ดำน้ำ')}">${esc(f.includesTh)}</textarea>`)}
    ${C.field(T('ไม่รวม (จ่ายเองวันเดินทาง)'), `<textarea class="gk-input" name="excludesTh" rows="3" placeholder="${T('เช่น ค่าอุทยาน ฿300')}">${esc(f.excludesTh)}</textarea>`, T('บอกค่าใช้จ่ายที่ลูกค้าต้องจ่ายเพิ่มให้ครบ'))}</div>
  <fieldset class="cn-ptform__box"><legend>${T('ราคา')}</legend>
    ${C.seg('pricing', [['person', T('ราคาต่อคน')], ['group', T('เหมาทั้งกลุ่ม/ลำ')]], f.pricing, { size: 'sm' })}
    <div class="cn-form__2">${C.field(f.pricing === 'group' ? T('ราคาต่อกลุ่ม (บาท)') : T('ราคาผู้ใหญ่ (บาท)'), C.input({ type: 'number', value: f.adult, a: 'name="adult" required min="1" max="100000" inputmode="numeric"' }))}
      ${f.pricing === 'group' ? C.field(T('ไม่เกินกี่คนต่อกลุ่ม'), C.input({ type: 'number', value: f.groupMax, a: 'name="groupMax" min="1" max="60" inputmode="numeric"' }))
        : C.field(T('ราคาเด็ก (บาท) ไม่ใส่ = ไม่มีราคาเด็ก'), C.input({ type: 'number', value: f.child, a: 'name="child" min="0" max="100000" inputmode="numeric"' }))}</div>
    ${f.pricing === 'person' ? `<div class="cn-form__2">${C.field(T('เด็กอายุตั้งแต่'), C.input({ type: 'number', value: f.childMin, a: 'name="childMin" min="0" max="17"' }))}${C.field(T('ถึงอายุ'), C.input({ type: 'number', value: f.childMax, a: 'name="childMax" min="0" max="17"' }))}</div>` : ''}
    <div class="cn-form__2">${C.field(f.pricing === 'group' ? T('จำนวนกลุ่ม/ลำต่อรอบ') : T('ที่นั่งต่อรอบ'), C.input({ type: 'number', value: f.seats, a: 'name="seats" required min="1" max="200" inputmode="numeric"' }))}
      ${C.field(T('อายุขั้นต่ำ (ไม่บังคับ)'), C.input({ type: 'number', value: f.minAge, a: 'name="minAge" min="0" max="99" inputmode="numeric"' }))}</div></fieldset>
  <fieldset class="cn-ptform__box"><legend>${T('รอบออกเดินทาง')}</legend>
    ${C.field(T('ใช้เวลาประมาณ (ชั่วโมง)'), C.input({ type: 'number', value: f.hours, a: 'name="hours" required min="0.5" max="24" step="0.5" inputmode="decimal"' }))}
    <div data-deps>${f.departures.map(depRow).join('')}</div>
    ${f.departures.length < 8 ? C.btn(T('เพิ่มรอบ'), { size: 'sm', variant: 'soft', icon: 'plus', attrs: 'data-adddep' }) : ''}</fieldset>
  <fieldset class="cn-ptform__box"><legend>${T('จุดนัดพบ')}</legend>
    ${C.field(T('จุดนัดพบ'), C.input({ value: f.meetingTh, placeholder: T('เช่น ท่าเรือแม่หาด หน้าร้าน'), a: `name="meetingTh" required minlength="3" maxlength="${TOUR_LIMITS.meeting[1]}"` }))}
    <label class="cn-ptform__check"><input type="checkbox" name="pickup" ${f.pickup ? 'checked' : ''}><span>${T('รับจากที่พักได้')}</span></label>
    <div data-pickupnote ${f.pickup ? '' : 'hidden'}>${C.field(T('รับพื้นที่ไหน'), C.input({ value: f.pickupNoteTh, placeholder: T('เช่น รับฟรีฝั่งตะวันตกของเกาะ'), a: `name="pickupNoteTh" maxlength="${TOUR_LIMITS.pickupNote}"` }))}</div></fieldset>
  <details class="cn-ptform__en"><summary>${T('ภาษาอังกฤษ (ไม่บังคับ แต่ช่วยให้นักท่องเที่ยวต่างชาติจองได้)')}</summary>
    ${C.field('Trip name', C.input({ value: f.titleEn, a: `name="titleEn" maxlength="${TOUR_LIMITS.title[1]}"` }))}
    ${C.field('Short description', `<textarea class="gk-input" name="summaryEn" rows="3" maxlength="${TOUR_LIMITS.summary}">${esc(f.summaryEn)}</textarea>`)}
    ${C.field('Meeting point', C.input({ value: f.meetingEn, a: `name="meetingEn" maxlength="${TOUR_LIMITS.meeting[1]}"` }))}</details>
  <p class="cn-muted cn-small">${icon('info')}${T('ทริปใหม่และการแก้ไขทริปที่ขายอยู่ ต้องรอทีมงานตรวจก่อนขึ้นเว็บ (ภายใน 2 วันทำการ) การแก้ราคา ที่นั่ง หรือรอบ มีผลทันทีกับการจองใหม่')}</p>
</form>`;

function openForm(t, onSaved) {
  const f = formOf(t);
  const read = (box) => {
    const el = box.querySelector('.cn-ptform'), v = (n) => el.elements[n]?.value?.trim?.() ?? '';
    f.category = v('category'); f.cancelHours = Number(v('cancelHours')); f.titleTh = v('titleTh'); f.summaryTh = v('summaryTh'); f.itinerary = el.elements.itinerary.value;
    f.includesTh = el.elements.includesTh.value; f.excludesTh = el.elements.excludesTh.value; f.adult = v('adult'); f.seats = v('seats'); f.minAge = v('minAge'); f.hours = v('hours');
    if (f.pricing === 'group') f.groupMax = v('groupMax'); else { f.child = v('child'); f.childMin = v('childMin'); f.childMax = v('childMax'); }
    f.meetingTh = v('meetingTh'); f.pickup = el.elements.pickup.checked; f.pickupNoteTh = v('pickupNoteTh'); f.titleEn = v('titleEn'); f.summaryEn = v('summaryEn'); f.meetingEn = v('meetingEn');
    f.departures = [...el.querySelectorAll('[data-i]')].map((row, i) => ({ id: f.departures[i]?.id, start: row.querySelector('[name="d_start"]').value, end: row.querySelector('[name="d_end"]').value,
      labelTh: row.querySelector('[name="d_label"]').value.trim(), seats: row.querySelector('[name="d_seats"]').value,
      days: [...row.querySelectorAll('.gk-chip[aria-pressed="true"]')].map((c) => Number(c.dataset.v)).filter((n) => n >= 0 && n <= 6) }));
  };
  const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
  drawer({
    title: t ? T('แก้ไขทริป') : T('เพิ่มทริป'), sub: t ? nm(t.title) : T('ทีมงานตรวจก่อนขึ้นเว็บ'), body: C.raw(formHTML(f)),
    foot: C.raw(`<div class="cn-tp__foot">${C.btn(T('ยกเลิก'), { variant: 'ghost', attrs: 'data-close' })}${C.btn(t ? T('บันทึกและส่งตรวจ') : T('ส่งให้ทีมตรวจ'), { variant: 'primary', icon: 'send', attrs: 'data-save' })}</div>`),
    onMount: (box, close) => {
      const redraw = () => { box.querySelector('.cn-ptform').outerHTML = formHTML(f); bind(); };   // callers read() the form first
      const bind = () => {
        const el = box.querySelector('.cn-ptform');
        C.bindSeg(el, (k, val) => { if (k === 'pricing') { read(box); f.pricing = val; redraw(); } });
        C.bindChips(el);
        el.elements.pickup.addEventListener('change', (e) => { el.querySelector('[data-pickupnote]').hidden = !e.target.checked; });
        el.querySelector('[data-adddep]')?.addEventListener('click', () => { read(box); f.departures.push(blankDep()); redraw(); });
        el.querySelectorAll('[data-deldep]').forEach((b) => b.addEventListener('click', () => { read(box); f.departures.splice(Number(b.closest('[data-i]').dataset.i), 1); redraw(); }));
      };
      bind();
      box.querySelector('[data-save]').addEventListener('click', async (e) => {
        read(box);
        const el = box.querySelector('.cn-ptform'), btn = e.currentTarget;
        const bad = [...el.querySelectorAll('[required]')].find((i) => !i.checkValidity());
        if (bad) { M.shake(bad.closest('.gk-field') || bad); bad.focus(); toast(T('กรอกช่องที่จำเป็นให้ครบ'), { warn: true }); return; }
        if (f.departures.some((d) => !d.days.length)) { toast(T('เลือกวันของทุกรอบ'), { warn: true }); return; }
        const itin = lines(f.itinerary).slice(0, TOUR_LIMITS.itinerary).map((x) => { const m = x.match(/^([01]\d|2[0-3])[:.]([0-5]\d)\s+(.+)$/); return m ? { time: `${m[1]}:${m[2]}`, th: m[3] } : { time: '', th: x }; });
        btn.disabled = true; btn.classList.add('gk-is-busy');
        try {
          const saved = await saveTour({ ...f, itinerary: itin, includesTh: lines(f.includesTh).join(' · '), excludesTh: lines(f.excludesTh).join(' · '),
            child: f.pricing === 'person' ? f.child : '', childAges: f.pricing === 'person' && f.child !== '' ? [Number(f.childMin), Number(f.childMax)] : null, minutes: Math.round(Number(f.hours) * 60) }, t?.uuid || null);
          toast(T('ส่งให้ทีมงานตรวจแล้ว ขึ้นเว็บเมื่อผ่านการตรวจ'), { icon: 'check' });
          close(); onSaved?.(saved);
        } catch (err) { btn.disabled = false; btn.classList.remove('gk-is-busy'); fail(err); }
      });
    },
  });
}

/* photos: the API keeps up to TOUR_LIMITS.photos per trip; the sample data shows a drawing of the kind */
function openPhotos(t, onSaved) {
  const body = () => `<div class="cn-ptphotos">${t.uploaded ? t.photos.map((p, i) => `<figure><img src="${esc(p)}" alt=""><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-delphoto="${i}">${icon('trash')}<span>${T('ลบ')}</span></button></figure>`).join('')
    : `<p class="cn-muted">${T('ยังไม่มีรูป ลูกค้าเห็นภาพวาดตามประเภททริปแทน')}</p>`}</div>
    ${(t.uploaded || 0) < TOUR_LIMITS.photos ? `<label class="gk-btn gk-btn--soft cn-ptphotos__add">${icon('upload')}<span>${T('เพิ่มรูป')}</span><input type="file" accept="image/*" hidden data-file></label>` : ''}
    <p class="cn-muted cn-small">${T('ไม่เกิน {n} รูป รูปแรกเป็นรูปหน้าปก การเปลี่ยนรูปของทริปที่ขายอยู่ต้องรอทีมงานตรวจ', { n: TOUR_LIMITS.photos })}</p>`;
  modal({ title: T('รูปของทริป'), sub: nm(t.title), body: C.raw(body()), onMount: (box) => {
    box.addEventListener('change', async (e) => {
      const file = e.target.closest('[data-file]')?.files?.[0]; if (!file) return;
      try { t = await addTourPhoto(t.uuid, file); box.querySelector('.gk-modal__body').innerHTML = body(); onSaved?.(); } catch (err) { fail(err); }
    });
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-delphoto]'); if (!b) return;
      try { t = await removeTourPhoto(t.uuid, Number(b.dataset.delphoto)); box.querySelector('.gk-modal__body').innerHTML = body(); onSaved?.(); } catch (err) { fail(err); }
    });
  } });
}

/* ---------- แพ็กเกจรถ + ทริป ---------- */
const bikeName = (model, list = []) => MODELS[model]?.name || list.find((b) => b.model === model)?.name || model;
const pkgTitle = (p, bikes) => (p.title ? nm(p.title) : `${bikeName(p.model, bikes)} + ${nm(p.trip?.title)}`);
const offWords = (o) => (o.type === 'baht' ? T('ลด {amount}', { amount: baht(o.value) }) : T('ลด {n}%', { n: o.value }));
/** what a traveller pays at the package's minimum (the bike's base price for the days + the trip for one, less the discount) */
const pkgPrice = (perDay, minDays, tripPrice, off) => { const rent = perDay * minDays, full = rent + tripPrice, cut = packageOff(off, rent, tripPrice); return { full, cut, price: full - cut }; };
const packageRow = (p, bikes) => {
  const [label, tone] = STATUS()[p.status] || [p.status, ''];
  const f = p.trip && p.perDay != null ? pkgPrice(p.perDay, p.minDays, p.trip.adult, p.off) : null;
  return `<li class="gk-card cn-pttrip" data-pkg="${esc(p.uuid)}">
    <img src="${esc(p.trip?.photos?.[0] || '')}" alt="" loading="lazy">
    <div class="cn-pttrip__main"><p class="cn-pttrip__top">${C.tag(label, tone)}<small>${offWords(p.off)} · ${T('เช่าอย่างน้อย {n} วัน', { n: p.minDays })}</small></p>
      <b>${esc(pkgTitle(p, bikes))}</b>
      ${f ? `<small>${T('ลูกค้าจ่ายเริ่มต้น {price} (ราคาเต็ม {full})', { price: baht(f.price), full: baht(f.full) })}</small>` : ''}
      ${p.booked ? `<small>${icon('calendar')}${T('จองแล้ว {n} ครั้ง · ส่วนลดที่ร้านให้ไป {amount}', { n: p.booked, amount: baht(p.given) })}</small>` : ''}
      ${p.trip && p.trip.status !== 'published' ? `<small class="cn-warnline">${icon('alert')}${T('ทริปของแพ็กเกจนี้ยังไม่ขึ้นเว็บ แพ็กเกจจะขึ้นพร้อมทริป')}</small>` : ''}
      ${p.status === 'rejected' && p.reviewNote ? `<div class="cn-prev__reply"><b>${T('ข้อความจากทีมงาน')}</b><p>${esc(p.reviewNote)}</p></div>` : ''}
      ${p.status === 'pending' ? `<small class="cn-muted">${T('ทีมงานตรวจภายใน 2 วันทำการ แล้วแพ็กเกจจะขึ้นในหน้ากิจกรรมและหน้าร้าน')}</small>` : ''}</div>
    <div class="cn-pttrip__acts">
      ${C.btn(T('แก้ไข'), { size: 'sm', icon: 'edit', attrs: 'data-pedit' })}
      ${p.status === 'published' ? C.btn(T('พักขาย'), { size: 'sm', variant: 'ghost', icon: 'pause', attrs: 'data-pstatus="paused"' }) : ''}
      ${p.status === 'paused' ? C.btn(T('ขายต่อ'), { size: 'sm', variant: 'ghost', icon: 'play', attrs: 'data-pstatus="published"' }) : ''}
      ${C.btn(T('ถอนแพ็กเกจ'), { size: 'sm', variant: 'ghost', icon: 'trash', attrs: 'data-pstatus="withdrawn"' })}
    </div></li>`;
};
/** the package form in a drawer: a bike, a trip, the days, the discount; the price the traveller sees, as it is typed */
function openPackageForm(p, data, done) {
  const { bikes, trips, needsReview } = data;
  const live = trips.filter((t) => t.status !== 'withdrawn');
  const v = { model: p?.model || bikes[0]?.model || '', trip: p?.tripUuid || live.find((t) => t.status === 'published')?.uuid || live[0]?.uuid || '',
    minDays: String(p?.minDays || 3), offType: p?.off.type || 'baht', offValue: String(p?.off.value ?? 100), titleTh: p?.title?.th || '', titleEn: p?.title?.en || '' };
  const preview = () => {
    const b = bikes.find((x) => x.model === v.model), t = live.find((x) => x.uuid === v.trip), n = Number(v.offValue);
    if (!b || !t || !(n > 0)) return `<p class="cn-muted cn-small">${T('เลือกรถ ทริป และใส่ส่วนลด แล้วราคาของแพ็กเกจจะขึ้นที่นี่')}</p>`;
    const f = pkgPrice(b.perDay, Number(v.minDays), t.adult, { type: v.offType, value: n }), max = Math.round((data.maxDiscount || 0.5) * 100);
    const tooBig = (v.offType === 'percent' ? Math.round(f.full * n / 100) : n) > Math.floor(f.full * (data.maxDiscount || 0.5));
    return `<dl class="cn-kv"><div><dt>${T('ราคาเต็ม')}</dt><dd>${T('{bike} {days} วัน {rent} + ทริป {trip}', { bike: esc(bikeName(b.model, bikes)), days: v.minDays, rent: baht(b.perDay * Number(v.minDays)), trip: baht(t.adult) })}</dd></div>
      <div><dt>${T('ส่วนลดที่ร้านให้')}</dt><dd>−${baht(f.cut)}</dd></div><div><dt>${T('ลูกค้าจ่ายให้ร้านเริ่มต้น')}</dt><dd><b>${baht(f.price)}</b> <small class="cn-muted">${T('(ทริป 1 {per})', { per: t.pricing === 'group' ? T('กลุ่ม') : T('คน') })}</small></dd></div></dl>
      ${tooBig ? `<p class="cn-warnline">${icon('alert')}${T('ส่วนลดตั้งได้ไม่เกิน {n}% ของราคาเต็ม', { n: esc(max) })}</p>` : ''}
      <p class="cn-muted cn-small">${T('ส่วนลดหักจากค่าเช่ารถ ทริปลูกค้าจ่ายร้านเต็มราคาในวันเดินทาง')}</p>`;
  };
  const body = `<form class="cn-form cn-pkform" novalidate>
    ${C.field(T('รุ่นรถ'), C.select(bikes.map((b) => [b.model, `${bikeName(b.model, bikes)} · ${baht(b.perDay)}${T('/วัน')}`]), v.model, 'name="model"'), store.planOpen('full') || store.planOpen('nonref') ? T('ลูกค้าเลือกแพ็กเกจราคา (ยืดหยุ่น ประกันเต็ม ไม่คืนเงิน) เองตอนจอง') : '')}
    ${C.field(T('ทริป'), C.select(live.map((t) => [t.uuid, `${nm(t.title)} · ${baht(t.adult)}/${t.pricing === 'group' ? T('กลุ่ม') : T('คน')}${t.status === 'published' ? '' : ` (${STATUS()[t.status]?.[0] || t.status})`}`]), v.trip, 'name="trip"'), T('ทริปของร้านเท่านั้น แพ็กเกจขึ้นเว็บเมื่อทริปขึ้นเว็บแล้ว'))}
    ${C.field(T('เช่ารถอย่างน้อย'), C.select([1, 2, 3, 4, 5, 6, 7, 10, 14].map((n) => [String(n), T('{n} วัน', { n })]), v.minDays, 'name="minDays"'))}
    <div class="cn-form__2">${C.field(T('ส่วนลดแบบ'), C.select([['baht', T('บาท')], ['percent', T('เปอร์เซ็นต์ (%)')]], v.offType, 'name="offType"'))}
      ${C.field(T('ส่วนลด'), C.input({ type: 'number', value: v.offValue, a: `name="offValue" min="1" max="${PACKAGE_LIMITS.baht[1]}" step="1" inputmode="numeric" required` }))}</div>
    ${C.field(T('ชื่อแพ็กเกจ (ไม่บังคับ)'), C.input({ value: v.titleTh, a: 'name="titleTh" maxlength="120"', placeholder: T('เว้นว่าง ระบบตั้งจากชื่อรถและทริป') }))}
    ${C.field(T('ชื่อแพ็กเกจภาษาอังกฤษ (ไม่บังคับ)'), C.input({ value: v.titleEn, a: 'name="titleEn" maxlength="120"' }))}
    <div class="gk-card cn-pkform__preview"><b>${icon('eye')}${T('ราคาของแพ็กเกจ')}</b><div data-preview>${preview()}</div></div>
    <p class="cn-muted cn-small">${icon('info')}${needsReview ? T('ส่งแล้วรอทีมงานตรวจ ระหว่างนั้นยังไม่ขึ้นเว็บ แก้แพ็กเกจที่ขายอยู่ก็กลับไปรอตรวจ') : T('บันทึกแล้วขึ้นเว็บทันที ทีมงานเอาออกได้ถ้าไม่ตรงกับกติกา')}</p></form>`;
  return drawer({
    title: p ? T('แก้ไขแพ็กเกจ') : T('เพิ่มแพ็กเกจรถ + ทริป'), sub: T('รถของร้าน + ทริปของร้าน ลดให้เมื่อจองพร้อมกัน'), body: C.raw(body),
    foot: C.raw(`<div class="cn-tp__foot">${C.btn(T('ยกเลิก'), { variant: 'ghost', attrs: 'data-close' })}${C.btn(needsReview ? T('ส่งให้ทีมงานตรวจ') : T('บันทึก'), { variant: 'primary', icon: 'check', attrs: 'data-save' })}</div>`),
    onMount: (box, close) => {
      const form = box.querySelector('form');
      const read = () => { for (const k of Object.keys(v)) if (form.elements[k]) v[k] = form.elements[k].value.trim(); box.querySelector('[data-preview]').innerHTML = preview(); };
      form.addEventListener('input', read); form.addEventListener('change', read);
      const save = box.querySelector('[data-save]');
      save.addEventListener('click', async () => {
        read();
        const n = Number(v.offValue);
        if (!(n >= 1) || (v.offType === 'percent' && n > PACKAGE_LIMITS.percent[1]) || !Number.isInteger(n)) { M.shake(form.elements.offValue.closest('.gk-field')); form.elements.offValue.focus(); toast(T('ใส่ส่วนลดเป็นจำนวนเต็ม'), { warn: true }); return; }
        if ((v.titleTh && v.titleTh.length < 5) || (v.titleEn && v.titleEn.length < 5)) { toast(T('ชื่อแพ็กเกจสั้นเกินไป (อย่างน้อย 5 ตัวอักษร) หรือเว้นว่าง'), { warn: true }); return; }
        save.disabled = true; save.classList.add('gk-is-busy');
        try {
          const r = await savePackage({ ...v, rowVersion: p?.rowVersion }, p?.uuid || null);
          close(); toast(r.status === 'published' ? T('บันทึกแล้ว แพ็กเกจขึ้นเว็บแล้ว') : T('ส่งแล้ว รอทีมงานตรวจ'), { icon: 'check' }); done();
        } catch (err) { save.disabled = false; save.classList.remove('gk-is-busy'); fail(err); }
      });
    },
  });
}

export default {
  head: (sub) => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('ทริปและกิจกรรม'),
    sub: sub === 'packages' ? T('จับคู่รถกับทริปของร้าน ลดให้เมื่อจองพร้อมกัน ลูกค้าเช่ารถนานขึ้นและได้ทริปไปด้วย') : sub === 'list' ? T('ขายทริปดำน้ำ เที่ยวเกาะ ตกปลา หรือเที่ยวบนบก ให้ลูกค้าที่เช่ารถ ลูกค้าจ่ายที่ร้านในวันเดินทาง') : T('รายชื่อลูกค้าของแต่ละรอบ ตรวจ PIN ตอนขึ้นเรือ หรือปิดรอบเมื่อคลื่นลมแรง') }),
  body: () => `<div class="cn-ptours" data-ptours><p class="cn-busy"><span>${T('กำลังโหลด…')}</span></p></div>`,
  mount(el, sub, app) {
    tab = ['list', 'packages'].includes(sub) ? sub : 'day';
    const host = el.querySelector('[data-ptours]');
    let alive = true, deps = [], trips = [], pk = null;
    const canWrite = !store.remote || ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);

    const drawDay = async () => {
      host.innerHTML = `<div class="cn-ptday"><div class="cn-ptday__bar">${C.btn('', { size: 'sm', variant: 'ghost', icon: 'chevL', attrs: `data-day="-1" aria-label="${T('วันก่อน')}"` })}
        ${C.input({ type: 'date', value: day, a: `data-pickday aria-label="${T('เลือกวัน')}"` })}${C.btn('', { size: 'sm', variant: 'ghost', icon: 'chevR', attrs: `data-day="1" aria-label="${T('วันถัดไป')}"` })}
        ${day !== today() ? C.btn(T('วันนี้'), { size: 'sm', variant: 'soft', attrs: 'data-today' }) : ''}<b>${dLong(day)}</b></div><div data-deps><p class="cn-busy"><span>${T('กำลังโหลด…')}</span></p></div></div>`;
      try { deps = await dayBookings(day); } catch { if (alive) host.querySelector('[data-deps]').innerHTML = C.empty('alert', T('โหลดไม่สำเร็จ'), T('ลองอีกครั้ง')); return; }
      if (!alive) return;
      host.querySelector('[data-deps]').innerHTML = deps.length ? deps.map(departureCard).join('')
        : C.empty('calendar', T('ไม่มีรอบในวันนี้'), T('ทริปที่ขายอยู่ของร้านไม่มีรอบออกในวันนี้'), `<a class="gk-btn gk-btn--primary" href="#/tours/list">${T('ดูทริปของร้าน')}</a>`);
    };
    const drawList = async () => {
      host.innerHTML = `<p class="cn-busy"><span>${T('กำลังโหลด…')}</span></p>`;
      try { trips = (await myTours()).tours; } catch { if (alive) host.innerHTML = C.empty('alert', T('โหลดไม่สำเร็จ'), T('ลองอีกครั้ง')); return; }
      if (!alive) return;
      host.innerHTML = `<div class="cn-ptlist__bar"><p class="cn-muted">${T('ทริปขึ้นในคู่มือจุดหมาย หน้าร้าน และตอนลูกค้าจองรถในวันที่เช่า หลังทีมงานตรวจ')}</p>
        ${canWrite ? C.btn(T('เพิ่มทริป'), { variant: 'primary', icon: 'plus', attrs: 'data-add' }) : ''}</div>
        ${trips.length ? `<ul class="cn-ptlist">${trips.map(tripRow).join('')}</ul>`
          : C.empty('sparkle', T('ยังไม่มีทริป'), T('ร้านที่มีเรือ ไกด์ หรือพาเที่ยวอยู่แล้ว เพิ่มทริปให้ลูกค้าที่เช่ารถจองได้เลย จ่ายที่ร้านในวันเดินทาง'))}`;
      if (!canWrite) host.querySelectorAll('[data-edit], [data-status]').forEach((b) => { b.disabled = true; });
      if (store.remote) host.querySelectorAll('.cn-pttrip__acts').forEach((a) => a.insertAdjacentHTML('afterbegin', C.btn(T('รูป'), { size: 'sm', variant: 'ghost', icon: 'image', attrs: `data-photos ${canWrite ? '' : 'disabled'}` })));
    };
    const drawPackages = async () => {
      host.innerHTML = `<p class="cn-busy"><span>${T('กำลังโหลด…')}</span></p>`;
      try { pk = await myPackages(); } catch { if (alive) host.innerHTML = C.empty('alert', T('โหลดไม่สำเร็จ'), T('ลองอีกครั้ง')); return; }
      if (!alive) return;
      const noTrip = !pk.trips.length;
      host.innerHTML = `<div class="cn-ptlist__bar"><p class="cn-muted">${T('จับคู่รถของร้านกับทริปของร้าน ลูกค้าเช่ารถครบจำนวนวันแล้วได้ส่วนลด จองทั้งคู่ในครั้งเดียว ขึ้นในหน้ากิจกรรมและหน้าร้าน')}</p>
        ${canWrite && !noTrip ? C.btn(T('เพิ่มแพ็กเกจ'), { variant: 'primary', icon: 'plus', attrs: 'data-padd' }) : ''}</div>
        ${pk.packages.length ? `<ul class="cn-ptlist">${pk.packages.map((p) => packageRow(p, pk.bikes)).join('')}</ul>`
          : noTrip ? C.empty('sparkle', T('เพิ่มทริปก่อน'), T('แพ็กเกจคือรถของร้าน + ทริปของร้าน เพิ่มทริปในแท็บ "ทริปของร้าน" ก่อน'), `<a class="gk-btn gk-btn--primary" href="#/tours/list">${T('ไปที่ทริปของร้าน')}</a>`)
          : C.empty('tag', T('ยังไม่มีแพ็กเกจ'), T('เช่น เช่ารถ 3 วัน + ดำน้ำตื้น ลด 150 บาท ลูกค้าที่จะเช่ารถอยู่แล้วได้ทริปไปด้วย ร้านได้ทั้งค่าเช่าและค่าทริป'), canWrite ? C.btn(T('เพิ่มแพ็กเกจ'), { variant: 'primary', icon: 'plus', attrs: 'data-padd' }) : '')}`;
      if (!canWrite) host.querySelectorAll('[data-pedit], [data-pstatus]').forEach((b) => { b.disabled = true; });
    };
    const draw = () => (tab === 'list' ? drawList() : tab === 'packages' ? drawPackages() : drawDay());

    host.addEventListener('click', async (e) => {
      const b = e.target.closest('button, a'); if (!b) return;
      /* the day's list */
      if (b.dataset.day) { day = addDay(day, Number(b.dataset.day)); drawDay(); return; }
      if (b.hasAttribute('data-today')) { day = today(); drawDay(); return; }
      const ref = b.closest('[data-ref]')?.dataset.ref, depId = b.closest('[data-dep]')?.dataset.dep;
      if (b.hasAttribute('data-pin') && ref) {
        modal({ title: T('ตรวจ PIN'), sub: T('ขอ PIN 4 หลักจากลูกค้า'), body: C.raw(`<form class="cn-ptpin">${C.input({ a: 'name="pin" inputmode="numeric" maxlength="8" autocomplete="off" required', placeholder: '••••' })}
          ${C.btn(T('ตรวจและบันทึกว่ามาแล้ว'), { variant: 'primary', icon: 'check', type: 'submit', block: true })}</form>`), size: 'sm',
          onMount: (box, close) => { const form = box.querySelector('form'); form.pin.focus(); form.addEventListener('submit', async (ev) => {
            ev.preventDefault(); const pin = form.pin.value.trim();
            try {
              const v = await checkTourPin(ref, pin);
              if (!v.ok) { M.shake(form.pin); toast(v.triesLeft == null ? T('PIN ไม่ถูกต้อง') : v.triesLeft === 0 ? T('PIN ไม่ถูกต้อง · ล็อก 15 นาที') : T('PIN ไม่ถูกต้อง · เหลืออีก {n} ครั้ง', { n: v.triesLeft }), { warn: true }); return; }
              await markTourBooking(ref, 'attended', pin); close(); toast(T('PIN ถูกต้อง บันทึกว่ามาแล้ว'), { icon: 'check' }); drawDay();
            } catch (err) { fail(err); }
          }); } });
        return;
      }
      if (b.hasAttribute('data-came') && ref) { try { await markTourBooking(ref, 'attended'); toast(T('บันทึกว่ามาแล้ว'), { icon: 'check' }); drawDay(); } catch (err) { fail(err); } return; }
      if (b.hasAttribute('data-noshow') && ref) {
        if (!(await confirm({ title: T('บันทึกว่าลูกค้าไม่มา?'), body: T('ลูกค้าจะเห็นในการจองของตัวเอง'), ok: T('ไม่มา'), anchor: b }))) return;
        try { await markTourBooking(ref, 'no_show'); drawDay(); } catch (err) { fail(err); } return;
      }
      if (b.hasAttribute('data-close') && depId) {
        const d = deps.find((x) => x.id === depId), n = d.bookings.filter((x) => x.status === 'confirmed').length;
        modal({ title: T('ปิดรอบ {time}', { time: d.start }), sub: `${nm(d.title)} · ${dLong(day)}`,
          body: C.raw(`<form class="cn-ptclose">${n ? `<p class="cn-warnline">${icon('alert')}${T('การจอง {n} รายการของรอบนี้จะถูกยกเลิก ลูกค้าได้อีเมลและการแจ้งเตือนพร้อมเหตุผล ไม่มีค่าใช้จ่าย', { n })}</p>` : `<p class="cn-muted">${T('ยังไม่มีคนจอง ปิดแล้วลูกค้าจะจองรอบนี้ไม่ได้')}</p>`}
            ${C.field(T('เหตุผล (ลูกค้าเห็น)'), C.input({ value: T('สภาพอากาศไม่เอื้ออำนวย'), placeholder: T('เช่น คลื่นลมแรง ออกเรือไม่ได้'), a: 'name="reason" required minlength="3" maxlength="300"' }))}
            ${C.btn(T('ปิดรอบนี้'), { variant: 'primary', icon: 'close', type: 'submit', block: true })}</form>`),
          onMount: (box, close) => box.querySelector('form').addEventListener('submit', async (ev) => {
            ev.preventDefault(); const reason = ev.target.reason.value.trim(); if (reason.length < 3) return;
            try { const k = await closeDeparture(depId, day, reason); close(); toast(k ? T('ปิดรอบแล้ว แจ้งลูกค้า {n} รายแล้ว', { n: k }) : T('ปิดรอบแล้ว'), { icon: 'check' }); drawDay(); } catch (err) { fail(err); }
          }) });
        return;
      }
      if (b.hasAttribute('data-open') && depId) { try { await openDeparture(depId, day); toast(T('เปิดรอบแล้ว ลูกค้าจองได้อีกครั้ง'), { icon: 'check' }); drawDay(); } catch (err) { fail(err); } return; }
      /* the packages */
      if (b.hasAttribute('data-padd') && pk) { openPackageForm(null, pk, () => drawPackages()); return; }
      const p = pk?.packages.find((x) => x.uuid === b.closest('[data-pkg]')?.dataset.pkg);
      if (p && b.hasAttribute('data-pedit')) { openPackageForm(p, pk, () => drawPackages()); return; }
      if (p && b.dataset.pstatus) {
        const to = b.dataset.pstatus;
        if (to === 'withdrawn' && !(await confirm({ title: T('ถอนแพ็กเกจนี้?'), body: T('แพ็กเกจจะหายจากเว็บ การจองที่มีอยู่ยังได้ส่วนลดตามเดิม'), ok: T('ถอนแพ็กเกจ'), cancel: T('ยังก่อน'), danger: true, anchor: b }))) return;
        try { await setPackageStatus(p.uuid, to); toast({ paused: T('พักขายแล้ว ลูกค้าไม่เห็นแพ็กเกจนี้'), published: T('เปิดขายอีกครั้งแล้ว'), withdrawn: T('ถอนแพ็กเกจแล้ว') }[to], { icon: 'check' }); drawPackages(); } catch (err) { fail(err); }
        return;
      }
      /* the trips */
      const t = trips.find((x) => x.uuid === b.closest('[data-trip]')?.dataset.trip);
      if (b.hasAttribute('data-add')) { openForm(null, () => drawList()); return; }
      if (!t) return;
      if (b.hasAttribute('data-edit')) { openForm(t, () => drawList()); return; }
      if (b.hasAttribute('data-photos')) { openPhotos(t, () => drawList()); return; }
      if (b.dataset.status) {
        const to = b.dataset.status;
        if (to === 'withdrawn' && !(await confirm({ title: T('ถอนทริปนี้?'), body: T('ทริปจะหายจากเว็บและจากรายการของร้าน การจองที่มีอยู่ยังอยู่ ติดต่อลูกค้าถ้าจะไม่ไป'), ok: T('ถอนทริป'), danger: true, anchor: b }))) return;
        try { await setTourStatus(t.uuid, to); toast({ paused: T('พักขายแล้ว ลูกค้าไม่เห็นทริปนี้'), published: T('เปิดขายอีกครั้งแล้ว'), withdrawn: T('ถอนทริปแล้ว') }[to], { icon: 'check' }); drawList(); } catch (err) { fail(err); }
      }
    });
    host.addEventListener('change', (e) => { if (e.target.matches('[data-pickday]') && e.target.value) { day = e.target.value; drawDay(); } });
    draw();
    return () => { alive = false; };
  },
};
