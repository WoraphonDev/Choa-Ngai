/* การจองของฉัน — every booking, grouped as upcoming, past and cancelled. One booking opens at #/trips/<id>. */
import * as C from '@gecko-ui-kit/components';
import { MODELS, cityOf, modelPhoto } from '../../../data/catalog.js';
import { store, overbookingOf, reviewOpen } from '../../../store.js';
import { loginGate, needsLogin } from '../../../login.js';
import { bahtSum, bahtExact, icon, esc, dShort, daysText, bikesText } from '../../../ui.js';
import { STATUS, payTotalOf, unpaid, when } from '../../../booking-status.js';
import { T } from '../../../i18n.js';
import { myTourBookings, onTours } from '../../../tours.js';
import { tourBookingCard, openTourBooking } from '../tours-ui.js';
import { thaiClock } from '../../../thai-time.js';

export { STATUS, when };

const GROUP = { upcoming: ['awaiting_payment', 'confirmed', 'riding'], past: ['done', 'noshow'], cancelled: ['cancelled', 'payment_expired'] };
const mine = (sub) => store.bookings().filter((b) => GROUP[sub].includes(b.status)).sort((a, b) => (sub === 'upcoming' ? a.from.localeCompare(b.from) : b.from.localeCompare(a.from)));


const tripCard = (b) => {
  const shop = store.shop(b.shopId); if (!shop) return '';
  const ob = b.status === 'confirmed' && overbookingOf(b), first = MODELS[b.lines[0].model];
  const looked = b.status === 'awaiting_payment' && !!b.feeMoney?.checking, waits = b.status === 'awaiting_payment' && !looked, href = unpaid(b) ? `#/booking-payment/${b.id}` : `#/trips/${b.id}`;
  return `<article class="gk-card cn-trip">
    <a class="cn-trip__photo" href="${href}" tabindex="-1" aria-hidden="true"><img src="${modelPhoto(first, shop)}" alt="" loading="lazy"></a>
    <div class="cn-trip__main">
      <p class="cn-trip__top">${C.tag(...(ob?.cannotSupply ? [T('ร้านจัดรถให้ไม่ได้'), 'bad'] : ob?.late ? [T('ร้านยังจัดรถให้ไม่ได้'), 'bad'] : looked ? [T('ได้รับเงินแล้ว กำลังตรวจสอบ'), 'accent'] : STATUS[b.status]))}${when(b) ? `<span>${icon('clock')}${when(b)}</span>` : ''}${b.ext?.waiting ? `<span>${T('รอร้านยืนยันเช่าต่อ')}</span>` : b.partWaiting ? `<span>${b.partWaiting.review ? T('ได้รับเงินของวันที่ต่อแล้ว กำลังตรวจสอบ') : T('รอจ่ายค่าจองของวันที่ต่อ')}</span>` : b.dateChange ? `<span>${T('รอจ่ายส่วนต่างเพื่อเปลี่ยนวัน')}</span>` : ''}</p>
      <h3><a href="${href}">${esc(shop.name)}</a></h3>
      <p class="cn-trip__meta">${icon('pin')}${esc(shop.area)}, ${esc(cityOf(shop.city).name)}</p>
      <p class="cn-trip__meta">${icon('calendar')}${dShort(b.from)} ${b.pick} – ${dShort(b.to)} ${b.drop} · ${daysText(b.days)}</p>
      <p class="cn-trip__meta">${icon('moto')}${b.lines.map((l) => `${l.qty} × ${esc(MODELS[l.model].name)}`).join(', ')}</p>
      ${b.parts?.length ? `<p class="cn-trip__meta">${icon('plus')}${T('จองต่อ {ids}', { ids: b.parts.map((p) => esc(p.id)).join(', ') })}</p>` : ''}
    </div>
    <div class="cn-trip__side"><small>${T('หมายเลขการจอง')}</small><span class="cn-mono">${b.id}</span><b>${bahtSum(payTotalOf(b) + (b.more || 0) + (b.partFees || 0))}</b><small>${bikesText(b.bikes)} · ${waits ? (b.payBy ? T('จ่ายก่อน {time} น.', { time: esc(thaiClock(b.payBy)) }) : T('รอยืนยันการชำระเงิน')) : looked ? T('ยังไม่ต้องจ่ายอีก') : b.feeMoney?.returning ? T('กำลังคืนเงิน {amount}', { amount: bahtExact(b.feeMoney.returning) }) : b.status === 'payment_expired' ? (b.feeLinked ? T('หมดเวลาจ่าย') : T('ไม่มีการเก็บเงิน')) : b.status === 'cancelled' && b.pay === 'now' ? T('ดูสถานะการชำระและคืนเงิน') : b.payAtShop ? (['confirmed', 'riding'].includes(b.status) ? T('ชำระที่ร้าน {amount}', { amount: bahtSum(b.payAtShop + (b.more || 0)) }) : T('จ่ายที่ร้าน')) : T('ชำระแล้ว')}</small>
      <a class="gk-btn gk-btn--sm ${reviewOpen(b) || waits ? 'gk-btn--primary' : ''}" href="${href}"><span>${waits ? T('ไปจ่ายค่าจอง') : looked || b.status === 'payment_expired' ? T('ดูการจอง') : reviewOpen(b) ? T('ให้คะแนนร้าน') : ob?.late || ob?.cannotSupply ? T('เลือกร้านอื่นหรือยกเลิก') : T('จัดการการจอง')}</span>${icon('chevR')}</a></div>
  </article>`;
};

const EMPTY = {
  upcoming: ['calendar', T('ยังไม่มีการจองที่กำลังจะถึง'), T('ค้นหารถตามจุดหมายและวันที่ แล้วจองได้ในไม่กี่นาที')],
  past: ['clock', T('ยังไม่มีการเช่าที่ผ่านมา'), T('การเช่าที่คืนรถแล้วจะมาอยู่ที่นี่ และให้คะแนนร้านได้')],
  cancelled: ['check', T('ไม่มีการจองที่ยกเลิก'), ''],
};

export default {
  head: (sub) => ({ title: T('การจองของฉัน'), sub: { upcoming: T('ดูหมายเลขการจอง เปลี่ยนวัน ยกเลิก หรือติดต่อร้าน'), past: T('การเช่าที่คืนรถแล้ว ให้คะแนนร้านเพื่อช่วยนักเดินทางคนอื่น'), cancelled: T('การจองที่ยกเลิกไปแล้ว') }[sub] }),
  counts: () => ({ upcoming: mine('upcoming').length, past: mine('past').filter((b) => !b.review).length }),
  body: (sub) => {
    if (needsLogin()) return loginGate(T('การจองของคุณ'));
    const list = mine(sub);
    return `<div class="cn-trips" id="cn-trips">${list.map(tripCard).join('')}</div>
      <div id="cn-tripsempty">${list.length ? '' : C.empty(...EMPTY[sub], T('<a class="gk-btn gk-btn--primary" href="#/home">ค้นหารถเช่า</a>'))}</div>`;
  },
  /* trip and activity bookings (src/tours.js) join the bike bookings of the same group, each opening in place */
  mount(el, sub, app, route) {
    const box = el.querySelector('#cn-trips'); if (!box) return;
    let tours = [];
    const TOUR_GROUP = { upcoming: ['awaiting_payment', 'confirmed'], past: ['attended', 'no_show'], cancelled: ['cancelled', 'payment_expired'] };
    const paint = () => myTourBookings().then((all) => {
      if (!box.isConnected) return;
      tours = all.filter((x) => TOUR_GROUP[sub].includes(x.status)).sort((a, x) => (sub === 'upcoming' ? a.startAt.localeCompare(x.startAt) : x.startAt.localeCompare(a.startAt)));
      box.querySelectorAll('.cn-trip--tour').forEach((n) => n.remove());
      box.insertAdjacentHTML('beforeend', tours.map(tourBookingCard).join(''));
      const empty = el.querySelector('#cn-tripsempty'); if (empty && tours.length) empty.innerHTML = '';
      const open = route?.params?.ref && all.find((x) => x.ref === route.params.ref);   // #/tours/booking/<ref> (the emails and the bell)
      if (open && !box.dataset.opened) { box.dataset.opened = '1'; openTourBooking(open, { onChange: paint }); }
    }).catch(() => {});
    const onClick = (e) => {
      const a = e.target.closest('[data-tourbooking]'); if (!a || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      const b = tours.find((x) => x.ref === a.dataset.tourbooking); if (b) openTourBooking(b, { anchor: a, onChange: paint });
    };
    box.addEventListener('click', onClick);
    paint();
    const off = onTours(paint);
    return () => { off(); box.removeEventListener('click', onClick); };
  },
};
