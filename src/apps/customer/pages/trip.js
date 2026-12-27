/* การจองหนึ่งรายการ (#/trips/<id>) — the confirmation: booking number and PIN, where and when, what was booked,
   and what you can still do with it: change dates, cancel, write to the shop, review. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, confirm, toast, menu, drawer } from '@gecko-ui-kit/overlays';
import { PLANS, MODELS, cityOf, specLine, modelPhoto, shopCover, rentalDays, shopOf, addonsOf, addonTotal, addonSub, hoursLine, rainyOn, bigBike } from '../../../data/catalog.js';
import { store, freeUntil, cancelTerms, datesLate, reviewOpen, overbookingOf } from '../../../store.js';
import { bahtSum, bahtExact, icon, esc, dShort, dLong, dTime, daysText, bikesText, closedText, planWord, rateText, scoreBox } from '../../../ui.js';
import { rentalCalendar } from '../../../rental-calendar.js';
import { thaiClock } from '../../../thai-time.js';
import { reachCard } from '../../../shop-reach.js';
import { safePay } from '../../../chat-room.js';
import { STATUS, when } from './trips.js';
import { payTotalOf, unpaid } from '../../../booking-status.js';
import { cancelInPms, redeliver } from '../../../api/pms.js';
import { loginGate, needsLogin } from '../../../login.js';
import { LANG, T, pickName } from '../../../i18n.js';
import { PAY as WORDS } from '../../../pay-words.js';
import { linkTo } from '../../shell.js';
import { ruleLines, BIG_BIKE_CC } from '../../../data/rules.js';
import { SETTINGS, REVIEW_DAYS } from '../../../config.js';
import { googleUrl, downloadIcs, directionsUrl } from '../../../calendar.js';
import { myTourBookings, onTours, dropsPackage, packageTripOf, cancelPackageTripHere } from '../../../tours.js';
import { mountTourList, tourBookingCard, openTourBooking, tx } from '../tours-ui.js';
import { feeRows, bindPriceWords, partFeeRow, priceWords } from '../price-words.js';
import { askExtend, extendBox } from '../extend.js';
import { errorText } from '../../../error-words.js';
import { askAgain, keepAsking, lookAgain, lost } from '../../../lost.js';
import { settled, tellDates } from '../pay-settled.js';
import { MY_BOOKINGS, noteBy, offNote } from '../../../note.js';
import { SAYS, SLOW, backNote, datesSay, factsOf, givenSays, goPay, handSays, handTime, howLine, moneyBox, nextLook, notOpened, offLine, partRefundTime, phaseOf, refundLine, refundTime, slowWords, waiting } from '../pay-state.js';
import { api } from '../../../remote.js';
import { mayAskTax } from '../../../data/tax-invoice.js';
import { openTaxDoc } from '../../../tax-doc.js';
import { FIX_WORDS, draftDoc, openTaxForm } from '../tax-form.js';
import { openPayout, payoutBox } from '../payout.js';

/** which way it goes back, each by its amount when there is more than one (C-1361, C-1392) */
const wayBack = ({ refund, hand, pretend }) => { const same = refund - hand - pretend, one = [same, hand, pretend].filter((x) => x > 0).length < 2;
  return ` · ${[same > 0 && (one ? T('คืนเข้าช่องทางที่จ่าย') : T('{amount} คืนเข้าช่องทางที่จ่าย', { amount: bahtExact(same) })), handSays(hand, one), pretend > 0 && T('{amount} จำลอง ไม่มีเงินจริง', { amount: bahtExact(pretend) })].filter(Boolean).join(' · ')}`; };
/** what cancelling does with the money, for the button and the question before it (cancelTerms) → HTML lines */
const cancelSays = ({ paid, refund, fee, hand = 0, pretend = 0 }) => [
  paid ? (refund ? T('<b>ค่าจอง {amount} ต้องคืนให้คุณเต็มจำนวน</b>', { amount: bahtExact(refund) }) + (store.remote ? wayBack({ refund, hand, pretend }) : '') : T('<b>ไม่คืนค่าจอง {amount}</b> เพราะพ้นเวลายกเลิกฟรีแล้ว', { amount: bahtExact(paid) })) : '',
  fee ? `<b>${T('ค่าธรรมเนียมการยกเลิก {fee}', { fee: bahtSum(fee) })}</b>` : paid ? '' : T('<b>ยกเลิกฟรี</b> ไม่มีค่าใช้จ่าย'),
].filter(Boolean);
/** why its dates cannot change, in words under the button ('' when they can): a faded button alone does not say (ลค-26) */
const whyNoDates = (b) => (store.remote && b.pay === 'now' ? T('การจองที่จ่ายออนไลน์แล้วเปลี่ยนเองไม่ได้ ติดต่อร้านหรือทีมงาน')
  : b.lines.some((l) => l.plan === 'nonref') ? T('แพ็กเกจราคาพิเศษเปลี่ยนวันไม่ได้')
    : overbookingOf(b)?.cannotSupply ? T('ร้านจัดรถให้ไม่ได้ เลือกร้านอื่นหรือยกเลิกแทน')
      : datesLate(b) && !overbookingOf(b)?.late ? T('เลยเวลายกเลิกฟรีแล้ว จึงเปลี่ยนวันไม่ได้ ติดต่อร้านถ้าจำเป็น')
        : b.packageOff > 0 ? T('การจองแบบแพ็กเกจรถ + ทริปเปลี่ยนวันไม่ได้ ยกเลิกแล้วจองใหม่แทน')   // its trip is on one of these days (0026)
          : !store.canRebook() ? T('ยังเปลี่ยนวันผ่านระบบไม่ได้ ยกเลิกแล้วจองใหม่แทน') : '');

const leftText = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const secondsLeft = (d) => Math.max(0, Math.ceil((d.endsAt - performance.now()) / 1000));
/** new dates waiting for the rest of the booking fee (0095), where the button to change them was */
const waitHTML = (b) => { const d = b.dateChange; return `<section class="cn-datewait" data-datewait>
  <b>${T('รอจ่ายส่วนต่างเพื่อเปลี่ยนวัน')}</b>
  <dl><div><dt>${T('วันใหม่')}</dt><dd>${dShort(d.from)} ${d.pick} – ${dShort(d.to)} ${d.drop}</dd></div><div><dt>${T('ค่าเช่าใหม่ จ่ายที่ร้าน')}</dt><dd>${bahtSum(d.total)}</dd></div>
    <div class="is-total"><dt>${T('ส่วนต่างค่าจอง')}</dt><dd>${bahtExact(d.due)}</dd></div></dl>
  <p class="cn-small">${icon('clock')} ${T('เหลือเวลา')} <b class="cn-mono" data-left role="timer">${leftText(secondsLeft(d))}</b> · ${d.simulate || d.payHere ? T('จ่ายก่อน {time} น. กันเฉพาะวันที่เพิ่มไว้ให้ การจองเดิมยังอยู่ครบจนกว่าจะจ่าย', { time: thaiClock(d.payBy) }) : T('กันวันที่เพิ่มไว้ให้ถึง {time} น. การจองเดิมยังอยู่ครบ', { time: thaiClock(d.payBy) })}</p>
  ${new Date(d.freeUntilNow) < new Date(d.payBy) ? `<p class="cn-warnline">${icon('alert')}<span>${T('ถ้าจ่ายหลัง {time} น. ซึ่งเป็นเวลาสิ้นสุดการยกเลิกฟรีเดิม จะเปลี่ยนวันได้ แต่ยกเลิกแล้วไม่ได้ค่าจองคืน', { time: dTime(d.freeUntilNow) })}</span></p>` : ''}
  ${d.trial ? `<p class="cn-warnline" data-trial>${icon('alert')}<span>${T('<b>ระบบทดลอง ไม่มีการตัดเงินจริง</b> ใช้บัตรทดลองเท่านั้น')}</span></p>` : ''}
  ${d.simulate ? C.btn(T('จำลองว่าจ่ายแล้ว {amount}', { amount: bahtExact(d.due) }), { variant: 'primary', icon: 'check', block: true, attrs: 'data-act="paydates"' }) : `<div data-paybox>${d.payHere ? `${howLine()}${C.btn(T('จ่ายส่วนต่าง {amount}', { amount: bahtExact(d.due) }), { variant: 'primary', icon: 'card', block: true, attrs: 'data-act="godates"' })}` : offLine(d.linked)}</div><p data-paymsg role="alert" class="cn-small"></p>`}
  ${C.btn(T('ไม่เปลี่ยนวันแล้ว'), { variant: 'ghost', block: true, attrs: 'data-act="dropdates"' })}
  ${!d.simulate && d.payHere && new Date(d.freeUntilNow) > new Date() ? refundTime() : ''}
  ${d.simulate ? `<p class="cn-demo">${icon('info')}${T('เครื่องทดลอง: ไม่มีการตัดเงินจริง')}</p>` : ''}</section>`; };

/** the same at the top of the page: the time runs, so what waits, how long there is and the button are on the first screen */
const waitTop = (b) => { const d = b.dateChange; if (!d || b.status !== 'confirmed') return '';
  return `<section class="cn-waittop" data-datetop><p>${icon('clock')}<span><b>${T('รอจ่ายส่วนต่าง {amount} เพื่อเปลี่ยนวัน', { amount: bahtExact(d.due) })}</b> <span>${T('เหลือเวลา')} <b class="cn-mono" data-left>${leftText(secondsLeft(d))}</b></span></span></p>
    ${d.simulate ? C.btn(T('จำลองว่าจ่ายแล้ว {amount}', { amount: bahtExact(d.due) }), { variant: 'primary', icon: 'check', attrs: 'data-act="paydates"' }) : d.payHere ? C.btn(T('จ่ายส่วนต่าง {amount}', { amount: bahtExact(d.due) }), { variant: 'primary', icon: 'card', attrs: 'data-act="godates"' }) : `<small>${T('ตอนนี้รับชำระค่าจองไม่ได้ชั่วคราว')}</small>`}<p data-paymsg role="alert" class="cn-small"></p></section>`; };

/** what became of the booking fee of a booking that ended: one thing, said once */
const refundSays = (b) => (b.feeGiven ? givenSays(b.feeGiven) : b.feeRefund == null ? '' : b.feeRefund && b.refundAt ? refundLine(b.refundAt) : b.feeRefund ? T('คืนค่าจอง {amount} (จำลอง ไม่มีเงินจริง)', { amount: bahtExact(b.feeRefund) }) : T('ไม่คืนค่าจอง'));

/** new dates that made the booking fee less (0143): what of the difference went back to the card, each time by itself. What is paid above is without it */
const partBack = (b) => (b.feeParts || []).map(refundLine).filter(Boolean).map((x) => `<p class="cn-small" data-partback>${T('ส่วนต่างค่าจองจากการเปลี่ยนวัน')}: ${x}</p>`).join('');

/** to the shop, to book again; to their bookings instead while money for this one is being looked for or looked at: they might pay twice */
const againHTML = (b, variant = '') => (b.feeMoney?.checking ? `<a class="gk-btn gk-btn--block${variant && ` gk-btn--${variant}`}" href="#/trips">${T('ดูการจองของฉัน')}</a>` : C.btn(T('จองร้านนี้อีกครั้ง'), { variant, icon: 'refresh', block: true, attrs: 'data-act="again"' }));

const current = (route) => store.booking(route?.params?.id || ''), tried = new Set();
/* add-ons can be added to a confirmed booking until 2 hours before pick-up (paid at the shop) */
const pickTime = (b) => new Date(`${b.from}T${b.pick}:00+07:00`);
const canAdd = (b) => b.status === 'confirmed' && pickTime(b) - Date.now() > SETTINGS['booking.addons_cutoff_hours'] * 36e5;
const moreAddons = (b, shop) => addonsOf(shop).filter((a) => !b.addons.some((x) => x.id === a.id));
const PAY = { shop: T('จ่ายที่ร้านตอนรับรถ'), promptpay: T('พร้อมเพย์'), card: T('บัตรเครดิต/เดบิต') };
/* กฎของร้าน (0065): the copy kept when this booking was made (a change the shop makes later leaves it as it is), or the
   shop's rules today for a booking made before the copies were kept, or in the demo */
const rulesCard = (b, shop, city) => `<section class="gk-card cn-trules">
  <h2 class="cn-h3">${T('กฎของร้าน')}</h2>
  ${b.rulesAsBooked ? `<p class="cn-muted cn-small">${T('กฎตามวันที่จอง {date} · ร้านแก้กฎภายหลังไม่มีผลกับการจองนี้', { date: dShort(b.createdAt) })}</p>` : ''}
  <dl class="cn-rules">${ruleLines(b.rules ? { rules: b.rules } : shop, { city: city.name, bigBikes: (b.lines || []).some((l) => (MODELS[l.model]?.cc || 0) >= BIG_BIKE_CC) })
    .map(([ic, t, d]) => `<div><dt>${icon(ic)}${t}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
</section>`;

/* ใบกำกับภาษีเต็มรูปแบบ (0082): asked for here until the bikes are back, corrected until the shop issues it, then opened from here.
   The buyer's details come on their own (data-taxwho): the booking never carries them */
const TAX = { later: [T('ขอแล้ว'), 'plain'], todo: [T('รอร้านออก'), 'warn'], fix: [T('ต้องแก้ข้อมูล'), 'bad'], done: [T('ออกแล้ว'), 'good'], credit: [T('ออกแล้ว'), 'good'], gone: [T('ไม่ออกแล้ว'), 'plain'], unable: [T('ร้านออกให้ไม่ได้'), 'plain'] };
const taxBox = (b, shop) => {
  const t = b.taxInvoice, s = t?.state;
  if (!store.remote || (!t && !(shop.vat && mayAskTax({ status: b.apiStatus, taxCan: b.taxCan })))) return '';
  const say = !t ? T('ร้านเป็นผู้ออกให้ · ราคาเท่าเดิม') : { later: b.partOf ? T('ร้านออกให้เมื่อวันที่ต่อเริ่มแล้ว') : T('ร้านออกให้หลังรับเงินตอนรับรถ'), todo: T('ร้านได้รับคำขอแล้ว ออกเมื่อไรจะแจ้งทางอีเมล'),
    fix: T('ร้านแจ้งว่า: {why}', { why: `<b>${FIX_WORDS[t.fixReason]}</b>` }), done: T('เลขที่ {no} · {date}', { no: esc(t.docNo), date: dShort(t.issuedOn) }),
    credit: T('เลขที่ {no} · การจองยกเลิกแล้ว สอบถามร้านเรื่องเอกสารได้', { no: esc(t.docNo) }), gone: b.partOf && b.status === 'done' ? T('คืนรถก่อนวันที่ต่อเริ่ม ร้านไม่ต้องออกเอกสาร') : T('การจองยกเลิกแล้ว ร้านไม่ต้องออกเอกสาร'),
    unable: T('ร้านออกใบกำกับภาษีให้ยอดนี้ไม่ได้ เพราะไม่ได้อยู่ในช่วงที่ร้านจด VAT') }[s], over = s === 'gone' || s === 'unable';
  const acts = !t ? C.btn(T('ขอใบกำกับภาษี'), { size: 'sm', icon: 'file', attrs: 'data-act="taxask" aria-haspopup="dialog"' })
    : over ? C.btn(T('ลบข้อมูลที่กรอกไว้'), { size: 'sm', variant: 'ghost', attrs: 'data-act="taxdrop"' })
      : s === 'done' || s === 'credit' ? C.btn(T('เปิดดู'), { size: 'sm', icon: 'file', attrs: 'data-act="taxsee" aria-haspopup="dialog"' })
        : `${C.btn(T('แก้ข้อมูล'), { size: 'sm', icon: 'edit', variant: s === 'fix' ? 'primary' : '', attrs: 'data-act="taxask" aria-haspopup="dialog"' })}${C.btn(T('ดูตัวอย่าง'), { size: 'sm', variant: 'ghost', attrs: 'data-act="taxsee" aria-haspopup="dialog"' })}`;
  return `<section class="cn-taxbox" data-taxbox><div class="cn-taxbox__head"><b>${T('ใบกำกับภาษีเต็มรูปแบบ')}</b>${t ? C.tag(...TAX[s]) : ''}</div>
    ${t && !over ? `<p data-taxwho>&nbsp;</p>` : ''}<p class="cn-muted">${say}</p><div class="cn-taxbox__acts">${acts}</div></section>`;
};

/** the days past the free ones, booked on their own (0100): their rent as a row, their fees with what is paid */
const partRow = (b) => (b.added?.days ? `<div><dt>${T('จองต่ออีก {days} (จ่ายที่ร้าน)', { days: daysText(b.added.days) })}</dt><dd>${bahtExact(b.added.amount)}</dd></div>` : '') + partFeeRow(b.partFees, bahtExact);
const partsBox = (b) => (b.parts?.length ? `<h3 class="cn-h4">${T('วันที่จองต่อ')}</h3><ul class="cn-plain" data-parts>${b.parts.map((p) => `<li>${icon('calendar')}<span><a href="#/trips/${esc(p.id)}">${esc(p.id)}</a><br><small class="cn-muted">${dShort(p.from)} ${p.pick} – ${dShort(p.to)} ${p.drop} · ${daysText(p.days)}${p.unused ? ` · ${T('คืนรถก่อนเริ่ม ไม่ต้องจ่ายค่าเช่า')}` : ''}</small></span><b>${p.unused ? '' : bahtExact(p.total)}</b></li>`).join('')}</ul>` : '');
/** the added days, as a row of the price (0099) */
const extRow = (b) => partRow(b) + (b.ext?.usedDays ? `<div><dt>${T('เช่าต่อ {days} (จ่ายที่ร้าน)', { days: daysText(b.ext.usedDays) })}</dt><dd>${bahtExact(b.ext.amount)}</dd></div>` : '');
/* added days agreed to after the tax invoice was issued get one of their own; before that they go on the first by themselves (0099) */
const laterTaxBox = (b) => {
  if (!store.remote || b.taxInvoice?.state !== 'done' || !(b.laterTax.length || (b.ext?.noPaper && b.status === 'riding'))) return '';
  const wait = b.laterTax.find((t) => t.state !== 'done');
  return `<section class="cn-taxbox" data-latertax><div class="cn-taxbox__head"><b>${T('ใบกำกับภาษีของวันที่ต่อ')}</b>${wait ? C.tag(...TAX[wait.state]) : ''}</div>
    ${b.laterTax.filter((t) => t.state === 'done').map((t) => `<p class="cn-muted">${T('เลขที่ {no} · {date}', { no: esc(t.docNo), date: dShort(t.issuedOn) })} ${C.btn(T('เปิดดู'), { size: 'sm', icon: 'file', attrs: `data-act="latersee" data-later="${esc(t.id)}" aria-haspopup="dialog"` })}</p>`).join('')}
    ${wait ? `<p class="cn-muted">${wait.state === 'fix' ? T('ร้านแจ้งว่า: {why}', { why: `<b>${FIX_WORDS[wait.fixReason]}</b>` }) : T('ร้านได้รับคำขอแล้ว ออกเมื่อไรจะแจ้งทางอีเมล')}</p><div class="cn-taxbox__acts">${C.btn(T('แก้ข้อมูล'), { size: 'sm', icon: 'edit', variant: wait.state === 'fix' ? 'primary' : '', attrs: 'data-act="laterask" aria-haspopup="dialog"' })}</div>`
      : b.ext?.noPaper && b.status === 'riding' ? `<p class="cn-muted">${T('ใบเดิมไม่เปลี่ยน ใบใหม่มีเฉพาะค่าเช่าส่วนต่อ {amount}', { amount: bahtExact(b.ext.noPaper) })}</p><div class="cn-taxbox__acts">${C.btn(T('ขอใบกำกับภาษี'), { size: 'sm', icon: 'file', attrs: 'data-act="laterask" aria-haspopup="dialog"' })}</div>` : ''}</section>`;
};

const STAGE = { confirmed: 'pickup', riding: 'riding', done: 'returned', noshow: 'pickup', cancelled: 'booked' };

/* what the shop's own system says about the booking. An overbooking is the shop's to settle: the traveller's booking stays confirmed. */
const pmsChip = (b) => (b.pmsStatus === 'synced' ? `<span class="cn-pmschip" data-tip="${T('ระบบหลังร้านของร้านรับการจองนี้แล้ว')}">${icon('refresh')}${T('ร้านรับจองแล้ว {ids}', { ids: b.pmsReservations.map((r) => esc(r.id)).join(', ') })}</span>`
  : b.pmsStatus === 'pending' ? `<span class="cn-pmschip is-wait">${icon('clock')}${T('กำลังส่งเข้าระบบร้าน')}</span>` : '');

function stages(b) {
  return [
    { id: 'booked', label: T('จองแล้ว'), time: dShort(b.createdAt), ...(b.status === 'cancelled' ? { flag: 'bad', note: T('ยกเลิกการจองแล้ว') } : {}) },
    { id: 'pickup', label: T('รับรถ'), ...(['riding', 'done'].includes(b.status) ? { time: `${dShort(b.from)} ${b.pick}` } : { expected: `${dShort(b.from)} ${b.pick}` }),
      ...(b.status === 'noshow' ? { flag: 'bad', note: T('ไม่มารับรถ') } : {}) },
    { id: 'riding', label: T('กำลังเช่า'), ...(b.status === 'done' ? { time: daysText(b.days) } : { expected: `${dShort(b.to)} ${b.drop}` }) },
    { id: 'returned', label: T('คืนรถ'), ...(b.status === 'done' ? { time: `${dShort(b.to)} ${b.drop}` } : {}) },
  ];
}

/* the calendar event for a booking: pick-up to return at the shop (or the hotel it delivers to) */
const calendarEvent = (b, shop) => {
  const city = cityOf(shop.city), place = b.stay || `${shop.name}, ${shop.area}, ${city.name}`;
  return {
    title: T('เช่ามอเตอร์ไซค์: {shop}', { shop: shop.name }),
    start: [b.from, b.pick], end: [b.to, b.drop], location: place,
    details: [T('หมายเลขการจอง {ref}', { ref: b.id }), `${b.lines.map((l) => `${l.qty} × ${MODELS[l.model].name}`).join(', ')}`,
      T('รับรถ {time} น. · คืนรถ {back} น.', { time: b.pick, back: b.drop }), shop.at && !b.stay ? directionsUrl(shop.at) : '', `${location.origin}${location.pathname}#/trips/${b.id}`].filter(Boolean).join('\n'),
    url: `${location.origin}${location.pathname}#/trips/${b.id}`,
  };
};

/** just made, and still so: "ยืนยันแล้ว" and "the shop has it ready" are not said over one cancelled, moved away or without a bike since */
const justMade = (b, route) => !!route.query.get('new') && b.status === 'confirmed' && !overbookingOf(b);
/* the shell draws a page's heading when it is opened, not when its body is drawn again, and keeps the line above it between two bookings
   (a move to another shop): brought up to date here each time the body is */
function syncHead(app, route) {
  const box = document.querySelector('.page > .gk-phead'), h1 = box?.querySelector('h1'); if (!h1) return;
  const now = tripPage.head(undefined, app, route), was = h1.dataset.text, eyebrow = box.querySelector('.gk-phead__eyebrow'), sub = box.querySelector('.gk-phead__text > p'), acts = box.querySelector('.gk-phead__actions');
  if (was !== now.title) { M.retitle(h1, now.title); if (was) document.title = document.title.replace(was, () => now.title); }
  if (eyebrow && now.eyebrow) eyebrow.innerHTML = now.eyebrow;
  if (sub && now.sub) sub.innerHTML = now.sub;
  if (acts && ['data-cal', 'data-print'].some((x) => now.actions.includes(x) !== !!acts.querySelector(`[${x}]`))) { acts.innerHTML = now.actions; C.bindAll(acts); tripPage.headMount(box, undefined, app, route); }   // new buttons, so none is wired twice
}

const tripPage = {
  head: (sub, app, route) => {
    const b = current(route);
    if (!b) return { title: needsLogin() ? T('การจองของฉัน') : T('ไม่พบการจองนี้') };
    const shop = store.shop(b.shopId), fresh = justMade(b, route);
    return {
      eyebrow: T('หมายเลขการจอง {ref}', { ref: esc(b.id) }),
      title: fresh ? T('ยืนยันการจองแล้ว') : shop.name,
      sub: `${esc(shop.area)}, ${esc(cityOf(shop.city).name)} · ${bikesText(b.bikes)} · ${T('จองเมื่อ {date}', { date: dShort(b.createdAt) })}`,
      actions: (['confirmed', 'riding'].includes(b.status) ? C.btn(T('เพิ่มลงปฏิทิน'), { icon: 'calendar', attrs: 'data-cal aria-haspopup="menu"' }) : '')
        + (unpaid(b) ? '' : C.btn(T('พิมพ์ใบยืนยัน'), { icon: 'printer', attrs: 'data-print' })),
    };
  },
  headMount: (head, sub, app, route) => {
    head.querySelector('[data-print]')?.addEventListener('click', () => window.print());
    head.querySelector('[data-cal]')?.addEventListener('click', (e) => {
      const b = current(route); if (!b || unpaid(b)) return;
      const ev = calendarEvent(b, store.shop(b.shopId));
      menu(e.currentTarget, [
        { icon: 'external', label: T('Google ปฏิทิน'), run: () => window.open(googleUrl(ev), '_blank', 'noopener') },
        { icon: 'download', label: T('Apple, Outlook และอื่น ๆ (.ics)'), run: () => downloadIcs(ev, `${b.id}@chounngang`, `booking-${b.id.replace(/\./g, '')}.ics`) },
      ], { align: 'end' });
    });
  },

  body: (sub, app, route) => {
    const b = current(route);
    if (needsLogin()) return loginGate(T('การจองนี้')) + backNote(route, { dates: true });
    if (!b) return C.empty('search', T('ไม่พบการจองนี้'), T('ตรวจหมายเลขการจองอีกครั้ง หรือดูรายการทั้งหมด'), T('<a class="gk-btn gk-btn--primary" href="#/trips">การจองของฉัน</a>'));
    if (unpaid(b)) return `<p class="cn-busy">${icon('clock')}<span>${T('กำลังโหลด…')}</span></p>`;   // not paid for: its page is where it is paid (mount)
    const shop = store.shop(b.shopId), city = cityOf(shop.city), [label, tone] = STATUS[b.status];
    const fresh = justMade(b, route), active = !b.partOf && ['confirmed', 'riding'].includes(b.status);   // a part is managed at its rental's first booking (0100)
    const until = freeUntil(b, shop), end = cancelTerms(b), late = datesLate(b), noDates = whyNoDates(b);
    return `
    <a class="cn-back" href="${b.partOf ? `#/trips/${esc(b.partOf.id)}` : '#/trips'}">${icon('chevL')}${b.partOf ? T('กลับไปการเช่านี้') : T('การจองทั้งหมด')}</a>
    ${b.partOf ? `<div class="cn-warnbox" data-partof>${icon('info')}<span><b>${T('วันที่ต่อของการจอง {id}', { id: esc(b.partOf.id) })}</b> ${T('เป็นการเช่าเดียวกัน ใช้รถคันเดิมต่อ ไม่มี PIN ใหม่ ยกเลิกหรือเปลี่ยนวันไม่ได้')}</span></div>` : ''}
    ${store.remote && b.pay === 'now' ? `<a class="gk-btn" href="#/booking-payment/${esc(b.id)}">${T('ดูสถานะการชำระและคืนเงิน')}</a>` : ''}
    ${fresh ? `<div class="cn-done" data-rise><span class="cn-done__tick">${icon('check')}</span><div><b>${T('ขอบคุณ คุณ{name}! การจองของคุณได้รับการยืนยันแล้ว', { name: esc(b.guest.first) })}</b>
      <p>${T('{shop} เตรียมรถไว้ให้คุณแล้ว เราส่งใบยืนยันไปที่ {email}', { shop: esc(shop.name), email: `<b>${esc(b.guest.email)}</b>` })}${b.payNow ? ` · ${T('ชำระแล้ว {amount}', { amount: bahtSum(b.payNow) })}` : b.feePaid ? ` · ${T('จ่ายค่าจองแล้ว {amount}', { amount: bahtExact(b.feePaid) })}` : T(' · ยังไม่มีการเรียกเก็บเงิน')}</p></div></div>` : ''}
    ${waitTop(b)}<div data-moneybox>${moneyBox(b.feeMoney)}</div>
    ${b.feeGiven && !['cancelled', 'noshow'].includes(b.status) ? `<div class="cn-warnbox" data-given>${icon('wallet')}<span>${givenSays(b.feeGiven)}</span></div>` : ''}
    ${b.status === 'cancelled' ? `<div class="cn-warnbox is-bad">${icon('close')}<span><b>${b.cancelledBy === 'shop' ? T('ร้านยกเลิกการจองนี้') : T('การจองนี้ถูกยกเลิกแล้ว')}</b>${b.cancelledAt ? ` ${T('เมื่อ {date}', { date: dShort(b.cancelledAt) })}` : ''} ${b.movedTo ? ` · ${T('ย้ายไปร้านอื่นแล้ว ค่าจองไปกับการจองใหม่')}${b.movedRef ? ` <a href="#/trips/${esc(b.movedRef)}" data-moved>${T('ดูการจองใหม่ {ref}', { ref: esc(b.movedRef) })}</a>` : ''}` : b.fee || b.feeRefund == null ? ` · ${T('ค่าธรรมเนียมการยกเลิก {fee}', { fee: b.fee ? bahtSum(b.fee) : T('ไม่มี') })}` : ''}${refundSays(b) && ` · ${refundSays(b)}`}</span></div>` : ''}
    ${b.status === 'noshow' ? `<div class="cn-warnbox is-bad">${icon('close')}<span><b>${T('ร้านแจ้งว่าคุณไม่ได้มารับรถ')}</b> ${T('รถของการจองนี้กลับไปให้คนอื่นจองแล้ว ถ้าคิดว่าไม่ถูกต้อง ส่งข้อความถึงร้านได้')}${refundSays(b) && ` · ${refundSays(b)}`}</span></div>` : ''}
    ${payoutBox(b.payout)}
    ${overbookingOf(b) ? `<div id="cn-ob" data-rise></div>${overbookingOf(b).late ? `<section class="gk-card cn-alts" data-rise><h2 class="cn-h3">${T('ร้านอื่นที่มีรถว่างวันเดียวกัน')}</h2>
      <p class="cn-muted">${T('{dates} · ย้ายไปร้านใหม่ไม่เสียค่าจองเพิ่ม จ่ายค่าเช่าตามราคาร้านใหม่', { dates: `${dShort(b.from)} – ${dShort(b.to)}` })}</p><div class="cn-alts__list" data-alts><p class="cn-loading">${T('กำลังหาร้านที่มีรถว่าง…')}</p></div></section>` : ''}` : ''}
    <div class="gk-card cn-track" data-rise><div class="cn-track__head">${C.tag(label, tone)}${when(b) ? `<b>${when(b)}</b>` : ''}<span id="cn-pmsstate">${pmsChip(b)}</span></div><div id="cn-tracker"></div></div>

    <div class="cn-book cn-book--trip">
      <div class="cn-book__main">
        <section class="gk-card">
          <h2 class="cn-h3">${T('รายละเอียดการจอง')}</h2>
          <div class="cn-codes"><div><small>${T('หมายเลขการจอง')}</small>${C.copyField(b.id, { label: T('คัดลอกหมายเลขการจอง'), mono: true })}</div>${b.partOf ? '' : `<div><small>${T('รหัส PIN (แจ้งร้านตอนรับรถ)')}</small>${b.pin ? C.copyField(b.pin, { label: T('คัดลอกรหัส PIN'), mono: true }) : `<p class="cn-muted">${store.remote && b.guest?.email ? T('อยู่ในอีเมลยืนยันการจองที่ส่งไปที่ {email}', { email: esc(b.guest.email) }) : T('แสดงครั้งเดียวตอนจองในเครื่องที่จอง')}</p>`}</div>`}</div>
          <div class="cn-bsum__dates"><div><small>${T('รับรถ')}</small><b>${dLong(b.from)}</b><span>${T('{time} น.', { time: b.pick })} · ${b.stay ? T('ส่งที่ {place}', { place: esc(b.stay) }) : T('ที่ร้าน')}</span></div><div><small>${T('คืนรถ')}</small><b>${dLong(b.to)}</b><span>${T('{time} น.', { time: b.drop })} · ${b.stay ? T('ร้านมารับคืน') : T('ที่ร้าน')}</span>${b.ext?.was ? `<small class="cn-muted">${T('เดิม {day} {time} น. · เช่าต่อ {days}', { day: dShort(b.ext.was[0]), time: esc(b.ext.was[1]), days: daysText(b.ext.usedDays) })}</small>` : ''}</div></div>
          <h3 class="cn-h4">${T('รถที่จอง')} · ${daysText(b.bookedDays ?? b.days)}</h3>
          <div class="cn-blines">${b.lines.map((l) => { const m = MODELS[l.model]; return `<div class="cn-bline cn-bline--lg"><img src="${modelPhoto(m, shop)}" alt=""><span><b>${l.qty} × ${esc(m.name)}</b><small>${esc(specLine(m))}</small><small>${planWord(l.plan) ? `${esc(planWord(l.plan))} · ` : ''}${rateText(l.perDay, b.bookedDays ?? b.days, l.total, l.qty)}</small></span><b>${bahtSum(l.total)}</b></div>`; }).join('')}</div>
          ${b.addons.length ? `<h3 class="cn-h4">${T('บริการเสริม')}</h3><ul class="cn-plain">${b.addons.map((a) => `<li>${icon('check')}<span>${esc(a.label)}</span><b>${a.total ? bahtSum(a.total) : T('ฟรี')}</b></li>`).join('')}</ul>` : ''}
          ${partsBox(b)}
          ${b.stay && b.arrival ? `<p class="cn-muted cn-small">${icon('plane')} ${T('มาถึงโดย {what}', { what: esc(b.arrival) })}</p>` : ''}
          ${b.note ? `<h3 class="cn-h4">${T('คำขอพิเศษ')}</h3><p class="cn-p">${esc(b.note)}</p>` : ''}
        </section>
        <section class="gk-card">
          <h2 class="cn-h3">${b.guest.rider ? T('ผู้จองและผู้ขับขี่') : T('ผู้ขับขี่หลัก')}</h2>
          <dl class="cn-kv">${b.guest.rider ? `<div><dt>${T('ผู้ขับขี่')}</dt><dd><b>${esc(b.guest.rider.first)} ${esc(b.guest.rider.last)}</b></dd></div><div><dt>${T('จองโดย')}</dt><dd>${esc(b.guest.first)} ${esc(b.guest.last)}</dd></div>`
            : `<div><dt>${T('ชื่อ-นามสกุล')}</dt><dd>${esc(b.guest.first)} ${esc(b.guest.last)}</dd></div>`}<div><dt>${T('อีเมล')}</dt><dd>${esc(b.guest.email)}</dd></div><div><dt>${T('โทรศัพท์')}</dt><dd>${esc(b.guest.phone)}</dd></div></dl>
        </section>
        ${b.partOf ? '' : `<section class="gk-card">
          <h2 class="cn-h3">${T('สิ่งที่ต้องเตรียมวันรับรถ')}</h2>
          <ul class="cn-checks"><li>${icon('card')}<span>${b.guest.licence === 'none'   /* booked without a licence (QA L49) */
              ? (b.guest.rider ? T('บัตรประชาชนหรือพาสปอร์ตของ{name}', { name: esc(`${b.guest.rider.first} ${b.guest.rider.last}`) }) : T('บัตรประชาชนหรือพาสปอร์ต'))
              : b.guest.rider ? T('บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริงของ{name}', { name: esc(`${b.guest.rider.first} ${b.guest.rider.last}`) }) : T('บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง')}</span></li>
            ${b.guest.licence === 'none' ? `<li class="is-warn">${icon('alert')}<span>${T('ผู้ขับขี่แจ้งว่ายังไม่มีใบขับขี่รถจักรยานยนต์: ร้านอาจไม่ส่งมอบรถ และประกันจะไม่คุ้มครองเมื่อเกิดอุบัติเหตุ')}</span></li>` : ''}
            ${b.lines.some((l) => l.big || bigBike(MODELS[l.model] ?? {})) ? `<li class="is-warn" data-bigbike>${icon('alert')}<span>${T('รถที่จองมีรุ่นที่ต้องใช้ใบขับขี่บิ๊กไบค์')}</span></li>` : ''}
            <li>${icon('key')}<span>${b.guest.rider ? T('หมายเลขการจองและรหัส PIN ด้านบน ส่งให้ผู้ขับขี่ก่อนวันรับรถ') : T('หมายเลขการจองและรหัส PIN ด้านบน')}</span></li>
            <li>${icon('wallet')}<span>${b.deposit ? `${T('เงินมัดจำ {amount} (ได้คืนเมื่อคืนรถ)', { amount: bahtSum(b.deposit) })}${b.payAtShop ? ` ${T('และค่าเช่า {amount}', { amount: bahtSum(b.payAtShop) })}` : ''}` : [b.payAtShop ? T('ค่าเช่า {amount}', { amount: bahtSum(b.payAtShop) }) : '', WORDS[LANG].noneShop].filter(Boolean).join(' · ')}</span></li>
            <li>${icon('image')}<span>${T('ถ่ายรูปสภาพรถรอบคันร่วมกับพนักงานก่อนออกจากร้าน')}</span></li></ul>
        </section>`}
        ${b.status === 'cancelled' ? '' : rulesCard(b, shop, city)}
        <section class="cn-tafter" id="cn-tbooked" hidden></section>
        ${active ? `<section class="gk-card cn-tours cn-tafter" id="cn-tideas" hidden></section>` : ''}
      </div>

      <aside class="cn-book__side">
        <div class="gk-card cn-bshop"><img src="${shopCover(shop)}" alt=""><div><small>${T('ร้านเช่ามอเตอร์ไซค์')}</small>${b.feeMoney?.checking ? `<b>${esc(shop.name)}</b>` : `<a href="#/search/${shop.id}"><b>${esc(shop.name)}</b></a>`}<small>${icon('pin')}${esc(shop.area)}, ${esc(city.name)}</small><small>${icon('clock')}${esc(hoursLine(shop))}</small>${scoreBox(shop.score, shop.reviews, { side: 'left', size: 'sm' })}
          ${shop.at && !b.stay && active ? `<a class="gk-btn gk-btn--sm cn-bshop__go" href="${directionsUrl(shop.at)}" target="_blank" rel="noopener">${icon('pin')}<span>${T('นำทางไปร้าน')}</span></a>` : ''}</div>
          ${reachCard({ phone: b.shopPhone, contact: b.shopContact }, { chat: `<a class="gk-btn gk-btn--sm" href="#/messages/${esc(shop.id)}">${T('ส่งข้อความถึงร้าน')}</a>` })}${active ? `<p class="cn-reach__safe">${icon('lock')}<span>${esc(safePay())}</span></p>` : ''}</div>
        <div class="gk-card cn-money">
          <b class="cn-bsum__title">${T('การชำระเงิน')}</b>
          ${b.bookingFee ? `<dl>${feeRows({ total: b.total, fee: b.bookingFee, feeSaved: b.feeSaved, part: !!b.partOf }, { paid: b.feePaid != null })}${extRow(b)}</dl>` : b.ext?.usedDays || b.added?.days ? `<dl><div><dt>${T('ค่าเช่า (จ่ายที่ร้าน)')}</dt><dd>${bahtSum(b.total)}</dd></div>${extRow(b)}</dl>` : ''}
          <div class="cn-money__total"><span><b>${b.bookingFee ? T('รวม') : T('ยอดรวม')}</b><small>${priceWords(active ? shop : null /* over: the shop may have registered since */, b.total + (b.more || 0), b.bookingFee || b.partFees ? { fee: b.bookingFee, feeSaved: b.feeSaved, part: !!b.partOf, paid: b.feePaid != null, partFees: b.partFees } : null)}</small></span><b>${bahtSum(payTotalOf(b) + (b.more || 0) + (b.partFees || 0))}</b></div>
          ${b.packageOff ? `<p class="cn-money__save">${icon('tag')}${T('รวมส่วนลดแพ็กเกจรถ + ทริป {amount} แล้ว', { amount: bahtSum(b.packageOff) })}</p>` : ''}
          <dl class="cn-money__when"><div><dt>${T('ชำระแล้ว')}${b.payNow ? ` (${PAY[b.pay] ?? ''})` : ''}</dt><dd>${bahtSum(b.payNow + (b.feePaid || 0) + (b.partFees || 0))}</dd></div><div><dt>${T('ชำระที่ร้านตอนรับรถ')}</dt><dd>${bahtSum(b.payAtShop)}</dd></div>${b.more ? `<div><dt>${T('จ่ายที่ร้านสำหรับวันที่ต่อ')}</dt><dd>${bahtExact(b.more)}</dd></div>` : ''}${b.deposit ? `<div><dt>${T('เงินมัดจำที่ร้าน (ได้คืน)')}</dt><dd>${bahtSum(b.deposit)}</dd></div>` : ''}</dl>
          ${partBack(b)}
          ${taxBox(b, shop)}${laterTaxBox(b)}
        </div>
        ${active ? `<div class="gk-card cn-manage">
          <b class="cn-bsum__title">${T('จัดการการจอง')}</b>
          ${b.status === 'confirmed' ? `<ul class="cn-terms">${overbookingOf(b)?.late ? `<li class="is-good">${icon('check')}<span>${T('<b>ยกเลิกฟรี</b> เพราะร้านจัดรถให้ไม่ได้')}</span></li>` : late ? cancelSays(end).map((x) => `<li class="is-muted">${icon('info')}<span>${T('ยกเลิกตอนนี้:')} ${x}</span></li>`).join('') : `<li class="is-good">${icon('check')}<span>${T('<b>ยกเลิกฟรี</b>ก่อน {time} น.', { time: dTime(until) })}</span></li>`}</ul>
            ${b.dateChange ? waitHTML(b) : `${C.btn(T('เปลี่ยนวันที่'), { icon: 'calendar', block: true, attrs: `data-act="dates" ${noDates ? 'disabled aria-describedby="cn-nodates"' : ''}` })}
            ${noDates ? `<p class="cn-muted cn-small cn-manage__why" id="cn-nodates">${noDates}</p>` : ''}`}` : ''}
          ${b.status === 'confirmed' && !b.dateChange && (!store.remote || b.pay !== 'now') && moreAddons(b, shop).length ? C.btn(T('เพิ่มบริการเสริม'), { icon: 'plus', block: true, variant: canAdd(b) ? 'primary' : '', attrs: `data-act="addons" ${canAdd(b) ? '' : `disabled data-tip="${T('เพิ่มได้ถึง {h} ชั่วโมงก่อนรับรถ ตอนนี้แจ้งร้านโดยตรงแทน', { h: SETTINGS['booking.addons_cutoff_hours'] })}"`}` }) : ''}
          ${extendBox(b)}
          ${C.btn(T('ส่งข้อความถึงร้าน'), { icon: 'chat', block: true, attrs: 'data-act="message"' })}
          ${b.status === 'confirmed' ? C.btn(T('ยกเลิกการจอง'), { variant: 'ghost', block: true, attrs: 'data-act="cancel"' }) : ''}
          ${store.canManage(b.shopId) ? (store.remote
            /* staff of this shop: the hand-over (with the PIN check) is done in the shop's own app */
            ? `<div class="cn-sim"><small>${icon('store')}${T('คุณเป็นพนักงานร้านนี้')}</small><a class="gk-btn gk-btn--sm" href="${esc(linkTo('partner', `bookings/${b.id}`))}">${icon('key')}<span>${T('เปิดในเว็บสำหรับร้าน')}</span></a></div>`
            : `<div class="cn-sim"><small>${icon('play')}${T('เดโม: จำลองขั้นถัดไปของการเช่า')}</small>
            ${b.status === 'confirmed' ? C.btn(T('ร้านส่งมอบรถแล้ว'), { size: 'sm', icon: 'key', attrs: 'data-act="pickup"' }) : C.btn(T('คืนรถแล้ว'), { size: 'sm', icon: 'check', attrs: 'data-act="return"' })}</div>`) : ''}
        </div>` : ''}
        ${b.status === 'done' && !b.partOf ? `<div class="gk-card cn-manage"><b class="cn-bsum__title">${b.review ? T('รีวิวของคุณ') : T('การเช่าครั้งนี้เป็นอย่างไร')}</b>
          ${b.review ? `<div class="cn-myrev"><span class="cn-score__n">${b.review.score.toFixed(1)}</span><p>${esc(b.review.text || T('ไม่มีข้อความ'))}</p></div>` : !reviewOpen(b) ? `<p class="cn-muted">${T('รีวิวได้ภายใน {n} วันหลังคืนรถ การเช่านี้เลยกำหนดแล้ว', { n: REVIEW_DAYS })}</p>` : `<p class="cn-muted">${T('ให้คะแนน {shop} ช่วยให้นักเดินทางคนอื่นเลือกร้านได้ง่ายขึ้น', { shop: esc(shop.name) })}</p>${C.btn(T('เขียนรีวิว'), { variant: 'primary', icon: 'star', block: true, attrs: 'data-act="review"' })}`}
          ${againHTML(b)}</div>` : ''}
        ${b.status === 'cancelled' || b.status === 'noshow' ? `<div class="gk-card cn-manage">${againHTML(b, 'primary')}${b.status === 'noshow' ? C.btn(T('ส่งข้อความถึงร้าน'), { icon: 'chat', block: true, attrs: 'data-act="message"' }) : ''}</div>` : ''}
      </aside>
    </div>`;
  },

  mount(el, sub, app, route) {
    const b = current(route), asked = route?.params?.id || '';
    if (!b && store.remote && !needsLogin() && !tried.has(asked)) { tried.add(asked); store.loadBooking(asked).then(() => app.refresh({ swap: true }), () => {}); }   // a part of a rental is not in the list: opened by its number, it is asked for
    /* known only now, or it changed while this page was open; a link to it goes there at once (main.js beforeEach) */
    if (b && unpaid(b)) { const t = setTimeout(() => app.go(`booking-payment/${b.id}`, { replace: true })); return () => clearTimeout(t); }
    if (!b) return;
    const shop = store.shop(b.shopId);
    syncHead(app, route);
    const tr = C.tracker(el.querySelector('#cn-tracker'), { stages: stages(b), value: STAGE[b.status], finish: true });
    C.bindAll(el.querySelector('.cn-codes'));
    if (route.query.get('new')) {
      setTimeout(() => M.confetti(el.querySelector('.cn-done__tick'), { count: 140 }), 350);
      history.replaceState(null, '', `#/trips/${b.id}`);   // a reload should not celebrate again
      route.query.delete?.('new');   // nor a redraw of this page (app.refresh keeps the route it was opened with)
    }
    const redraw = () => app.refresh({ swap: true });
    /* the new dates do not wait to be paid any more: what became of them is read, said, and then drawn (?back=pay: the page says it too) */
    const whatOfDates = (change, code) => tellDates({ id: b.id, change, code, redraw: () => { if (!change.simulate) route.query.set?.('back', 'pay'); redraw(); } });
    /* trips booked with these bikes, and (while the rental is ahead) trips at the destination on its days, opened in place */
    const tBox = el.querySelector('#cn-tbooked');
    let tList = [];
    const paintTrips = () => myTourBookings().then((all) => {
      if (!tBox.isConnected) return;
      tList = all.filter((x) => x.bikeRef === b.id);
      tBox.innerHTML = tList.length ? `<h2 class="cn-h3">${T('ทริปที่จองพร้อมรถ')}</h2><div class="cn-trips">${tList.map(tourBookingCard).join('')}</div>` : '';
      tBox.hidden = !tList.length;
    }).catch(() => {});
    tBox.addEventListener('click', (e) => {
      const a = e.target.closest('[data-tourbooking]'); if (!a || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      const tb = tList.find((x) => x.ref === a.dataset.tourbooking); if (!tb) return;
      /* the trip of a package: cancelling it puts the bike back to its full price, so this booking is read again and redrawn */
      const inPack = dropsPackage(tb);
      openTourBooking(tb, { anchor: a, onChange: () => (inPack ? store.refreshBooking(b.id).catch(() => {}).finally(redraw) : paintTrips()) });
    });
    paintTrips();
    const offTours = onTours(paintTrips);
    const ideas = el.querySelector('#cn-tideas');
    const offIdeas = ideas ? mountTourList(ideas, { city: shop.city, chips: false, limit: 3, rent: { from: b.from, to: b.to },
      title: T('ทริประหว่างที่คุณอยู่{city}', { city: cityOf(shop.city).name }), sub: T('จองแยกจากรถ จ่ายที่ผู้จัดในวันเดินทาง') }) : null;
    const ob = overbookingOf(b), obBox = el.querySelector('#cn-ob');
    const obAlert = ob && C.alert(obBox, ob.cannotSupply
      ? { look: 'soft', tone: 'bad', title: T('ร้านจัดรถให้ไม่ได้'), body: `${b.supplyReason ? `${T('ร้านแจ้งว่า: {reason}', { reason: esc(b.supplyReason) })} · ` : ''}${T('เลือกร้านอื่นด้านล่างโดยไม่เสียค่าจองเพิ่ม หรือยกเลิกโดยได้สิทธิ์คืนค่าจองเต็มจำนวน เลือกก่อน {time} น. ถ้าไม่เลือก ระบบจะยกเลิกให้', { time: `${dShort(b.from)} ${b.pick}` })}` }
      : ob.late
      ? { look: 'soft', tone: 'bad', title: T('ร้านยังจัดรถให้ไม่ได้'), body: T('คุณยกเลิกได้ฟรี หรือเลือกร้านอื่นที่มีรถว่างด้านล่าง ทีมงาน {brand} กำลังติดต่อร้านให้อยู่') }
      : { look: 'soft', tone: 'warn', title: T('ร้านกำลังจัดรถให้คุณ'), body: T('ระบบของร้านแจ้งว่ารถที่คุณจองอาจไม่ว่าง ร้านจะยืนยันคันทดแทนภายใน {time} น. การจองของคุณยังยืนยันอยู่ ไม่ต้องทำอะไร ถ้าร้านจัดไม่ทัน คุณยกเลิกได้ฟรีหรือย้ายไปร้านอื่นได้', { time: dTime(new Date(ob.deadline)) }) });
    let obTimer = 0;
    if (ob && !ob.late) {   // the page turns into "cancel free or move" by itself when the shop's time runs out (the server's worker looks every 30 s)
      const wait = new Date(ob.deadline) - Date.now() + (store.remote ? 35_000 : 1000);
      if (wait < 2 ** 31) obTimer = setTimeout(() => store.refreshBooking(b.id).catch(() => {}).finally(redraw), Math.max(0, wait));
    }
    const altsBox = el.querySelector('[data-alts]');
    let alts = [];
    if (altsBox) store.alternatives(b.id).then((list) => {
      alts = list;
      altsBox.innerHTML = list.length ? list.map((x, i) => `<div class="cn-alt"><img src="${altCover(x)}" alt="">
        <span><b>${esc(altName(x))}</b><small>${esc(x.areaName ? T(x.areaName) : '')}${x.awayKm != null ? ` · ${T('ห่างจากร้านเดิม ~{km} กม.', { km: x.awayKm })}` : ''}</small>
          <small>${esc(x.lines.map((l) => l.modelName).join(', '))}</small>${freeSays(x)}</span>
        <span class="cn-alt__go">${C.tag(x.sameBikes ? T('รุ่นเดียวกันว่าง') : T('รุ่นใกล้เคียงว่าง'), x.sameBikes ? 'good' : 'accent')}${C.btn(T('ดูรถว่าง'), { size: 'sm', variant: 'primary', attrs: `data-alt="${i}"` })}</span></div>`).join('')
        : `<p class="cn-muted">${T('ยังไม่พบร้านอื่นในเมืองนี้ที่มีรถว่างวันเดียวกัน ยกเลิกฟรีได้ หรือส่งข้อความถึงร้าน')}</p>`;
    }).catch((e) => { const to = e?.code === 'already_moved' ? movedLink(e) : null; altsBox.innerHTML = to ? `<p class="cn-muted">${MOVED()} <a href="${esc(to.href)}">${esc(to.text)}</a></p>` : `<p class="cn-muted">${T('โหลดร้านอื่นไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    altsBox?.addEventListener('click', (e) => { const btn = e.target.closest('[data-alt]'); if (btn) moveTo(b, alts[+btn.dataset.alt], btn, app); });
    /* the delivery to the shop's system finishes a moment after the page shows */
    const unsub = store.on(() => { const chip = el.querySelector('#cn-pmsstate'), now = store.booking(b.id); if (chip && now) { chip.innerHTML = pmsChip(now); } });

    /* the tax invoice: who it is for, read once, and again after a change */
    const taxPath = `/bookings/${encodeURIComponent(b.id)}/tax-invoice`, who = el.querySelector('[data-taxwho]');
    let taxAsked = null;
    const taxOf = () => (taxAsked ??= api(taxPath).catch((err) => { taxAsked = null; throw err; }));
    const tax = async (btn) => { btn.disabled = true; try { return await taxOf(); } catch { toast(T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); return null; } finally { btn.disabled = false; } };
    if (who) taxOf().then(({ request: r }) => { if (r) who.textContent = `${r.buyer.name} · ${r.buyer.email}`; }, () => who.remove());
    const afterTax = async (say) => { await store.refreshBooking(b.id).catch(() => {}); toast(say, { icon: 'check' }); redraw(); };
    const dropTax = async (btn, path = taxPath) => {
      if (!(await confirm({ title: T('ไม่รับใบกำกับภาษี?'), body: T('ข้อมูลที่กรอกไว้จะถูกลบ'), ok: T('ไม่รับ·tax'), cancel: T('เก็บไว้'), anchor: btn }))) return null;
      try { await api(path, { method: 'DELETE' }); } catch (err) { toast(errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return null; }
      return () => afterTax(T('ลบคำขอแล้ว'));
    };

    const acts = {
      payout: (btn) => openPayout(b, btn, async () => { await store.refreshBooking(b.id).catch(() => {}); redraw(); }),
      message: () => app.go(`messages/${shop.id}`),
      cancel: async (btn) => {
        const pt = await packageTripOf(b);   // a package's trip is cancelled with its bike (0027)
        const ask = (end, changed) => confirm({
          title: T('ยกเลิกการจองนี้?'), anchor: btn, danger: true, ok: T('ยกเลิกการจอง'), cancel: T('เก็บการจองไว้'),
          body: C.raw(`${esc(shop.name)} · ${dShort(b.from)} – ${dShort(b.to)}<br>${changed ? `<p class="cn-warnline">${icon('alert')}${T('เงื่อนไขเปลี่ยนไปจากที่แสดงก่อนหน้า ยังไม่ได้ยกเลิก ตรวจแล้วยืนยันอีกครั้ง')}</p>` : ''}${cancelSays(end).join('<br>')}${end.refund > (end.hand || 0) + (end.pretend || 0) ? refundTime() : ''}${end.hand ? handTime() : ''}${end.fee && b.payNow > end.fee ? ` · ${T('ยอดที่ต้องคืน {amount}', { amount: bahtSum(b.payNow - end.fee) })}` : ''}${pt ? `<p class="cn-warnline">${icon('alert')}${T('ทริป {title} วันที่ {day} ในแพ็กเกจจะถูกยกเลิกด้วย', { title: esc(tx(pt.trip.title)), day: dShort(pt.day) })}</p>` : ''}`),
        });
        let end = cancelTerms(b);
        if (!(await ask(end))) return;
        /* said on the button at once: an answer that is lost on the way takes seconds to find out about */
        const busyBtn = el.querySelector('[data-act="cancel"]') || btn, word = busyBtn.querySelector('span') || busyBtn, words = word.textContent;
        const busy = (on) => { busyBtn.disabled = on; if (on) busyBtn.setAttribute('aria-busy', 'true'); else busyBtn.removeAttribute('aria-busy'); word.textContent = on ? T('กำลังยกเลิก…') : words; };
        if (store.remote) {   // on the API: the server works out the money again. Not as shown any more: it says so, and they are asked again
          for (let again = true; again;) {
            again = false; busy(true);
            try { await store.cancelBooking(b.id, end); } catch (e) {
              if (lost(e)) {
                const { now, done } = await askAgain(b.id, (x) => x.status === 'cancelled');
                if (done) break;
                if (!now) { keepAsking(b.id, redraw); return; }
              }
              if (e.code !== 'terms_changed') { toast(e.code === 'not_cancellable' ? T('การจองนี้ยกเลิกไม่ได้แล้ว') : errorText(e) || T('ยกเลิกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); redraw(); return; }
              const t = e.body.terms; await store.refreshBooking(b.id).catch(() => {}); busy(false); end = { ...store.booking(b.id)?.cancelNow, paid: t.paid / 100, refund: t.refund / 100, fee: t.fee / 100 };
              if (!(await ask(end, true))) { redraw(); return; }
              again = true;
            }
          }
          const now = store.booking(b.id), back = now && refundSays(now);   // the page is where they left it, so what comes back is said here too
          toast(`${pt ? T('ยกเลิกการจองรถและทริปในแพ็กเกจแล้ว') : T('ยกเลิกการจองแล้ว')}${back ? ` · ${back}` : ''}`, { icon: 'check' });
          redraw(); return;
        }
        const before = { status: b.status, cancelledAt: b.cancelledAt, fee: b.fee };
        store.updateBooking(b.id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: end.fee });
        const undoTrip = pt ? cancelPackageTripHere(pt.ref) : () => {};
        /* a booking the shop's PMS holds is released there too, so it cannot be undone from here */
        if (b.pmsReservations?.length) { cancelInPms(b); toast(T('ยกเลิกการจองแล้ว ร้านได้รับแจ้งในระบบแล้ว'), { icon: 'check' }); }
        else toast(pt ? T('ยกเลิกการจองรถและทริปในแพ็กเกจแล้ว') : T('ยกเลิกการจองแล้ว'), { undo: () => { store.updateBooking(b.id, before); undoTrip(); redraw(); } });
        redraw();
      },
      dates: (btn) => changeDates(b, shop, btn, redraw, () => acts.cancel(btn)),
      extend: (btn) => askExtend(b, shop, btn, redraw, app),
      dropextend: async (btn) => {
        btn.disabled = true;
        try { await store.dropExtend(b.id, b.ext.waiting.id); toast(T('ถอนคำขอแล้ว วันคืนรถเหมือนเดิม'), { icon: 'check' }); } catch (err) { toast(errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); await store.refreshBooking(b.id).catch(() => {}); }
        redraw();
      },
      laterask: async (btn) => {
        btn.disabled = true;
        const [first, later] = await Promise.all([taxOf(), api(`${taxPath}/later`)]).catch(() => []); btn.disabled = false;
        if (!later) { toast(T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); return; }
        const t = later.papers.find((x) => x.request.status !== 'issued'), about = { ref: b.id, lines: [], addons: [{ label: T('ค่าเช่าส่วนต่อ'), total: later.amount / 100 }], off: 0, total: later.amount / 100, deposit: 0, days: b.ext.usedDays, online: false, from: `${b.ext.was[0]}T${b.ext.was[1]}:00+07:00`, to: `${b.to}T${b.drop}:00+07:00` };
        openTaxForm({ buyer: (t ?? first)?.request?.buyer, email: b.guest.email, anchor: btn, why: t?.request.state === 'fix' ? FIX_WORDS[t.request.fixReason] : '',
          doc: (buyer) => (t?.doc ? { ...t.doc, buyer } : draftDoc(about, shop.name, buyer)),
          save: async (buyer) => { await api(`${taxPath}/later`, { method: 'PUT', body: buyer }); return () => afterTax(t ? T('บันทึกแล้ว') : T('ส่งคำขอให้ร้านแล้ว')); },
          drop: t ? (x) => dropTax(x, `${taxPath}/later`) : null });
      },
      latersee: async (btn) => {
        btn.disabled = true; const r = await api(`${taxPath}/later`).catch(() => null); btn.disabled = false;
        const id = btn.dataset.later, p = r?.papers.find((x) => x.id === id); if (!p) { toast(T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); return; }
        await openTaxDoc(p.doc, { anchor: btn, file: () => fetch(`/api${taxPath}/later/${id}/file`, { credentials: 'same-origin' }).then((x) => (x.ok ? x.blob() : Promise.reject(new Error('file')))) }).catch(() => toast(T('เปิดไฟล์ไม่ได้ ลองอีกครั้ง'), { warn: true }));
      },
      paydates: async (btn) => {
        btn.disabled = true; const change = b.dateChange;
        try { await store.payDates(b.id, b.dateChange.id); toast(T('จ่ายส่วนต่างแล้ว วันใหม่มีผล ร้านได้รับแจ้งเรียบร้อย'), { icon: 'calendar' }); }
        catch (err) {
          if (lost(err)) {
            const { now, done } = await askAgain(b.id, (x) => !x.dateChange);
            if (done) { await whatOfDates(change); return; }
            if (!now) { keepAsking(b.id, (x) => (x && !x.dateChange ? whatOfDates(change) : redraw())); return; }
          }
          if (settled(err)) { await whatOfDates(change, err.code); return; }
          btn.disabled = false; toast(errorText(err) || T('จ่ายไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return;
        }
        redraw();
      },
      /* the difference, on the provider's page: what comes of it is asked for below, by whoever comes back */
      godates: async (btn) => {
        const say = (t) => { const m = (btn.closest('section') ?? el).querySelector('[data-paymsg]'); if (m) m.textContent = t; }, change = b.dateChange, off = waiting(btn), others = [...el.querySelectorAll('[data-act="godates"]')].filter((x) => x !== btn), ready = (on) => { off(on); others.forEach((x) => { x.disabled = on === false; }); }; others.forEach((x) => { x.disabled = true; }); say('');
        try {
          const how = await goPay({ id: b.id, change: change.id, still: () => here });
          if (how === 'lost') { ready(false); keepAsking(b.id, (x) => (x && !x.dateChange ? whatOfDates(change) : redraw())); } else if (how === 'slow') { ready(); say(slowWords()); } else if (how === 'gone') setTimeout(() => { if (here) ready(); }, 15_000);
        } catch (err) {
          if (settled(err)) { await whatOfDates(change, err.code); return; }   // the button stays off until it is known
          if (!here) return; ready(); toast(notOpened(errorText(err), change.linked), { warn: true }); if (err.status === 409) { await store.refreshBooking(b.id).catch(() => {}); redraw(); }
        }
      },
      dropdates: async (btn) => {
        btn.disabled = true;
        try { await store.dropDates(b.id); toast(T('ไม่เปลี่ยนวันแล้ว การจองเดิมยังอยู่ครบ'), { icon: 'check' }); } catch (err) { btn.disabled = false; toast(errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return; }
        redraw();
      },
      addons: (btn) => addAddons(b, shop, btn, redraw),
      pickup: async () => { try { await store.shopStep(b.id, 'pickup'); } catch { toast(T('บันทึกไม่สำเร็จ'), { warn: true }); return; } tr?.set('riding', { silent: false }); toast(T('รับรถแล้ว ขับขี่ปลอดภัยนะ'), { icon: 'key' }); setTimeout(redraw, 1100); },
      return: async (btn) => {
        if (!(await confirm({ title: T('ยืนยันว่าคืนรถแล้ว?'), body: T('ร้านตรวจสภาพรถและคืนเงินมัดจำให้คุณ'), ok: T('คืนรถแล้ว'), cancel: T('ยังก่อน'), anchor: btn }))) return;
        try { await store.shopStep(b.id, 'return'); } catch { toast(T('บันทึกไม่สำเร็จ'), { warn: true }); return; }
        tr?.set('returned', { silent: false }); M.confetti(btn, { count: 80 });
        toast(T('คืนรถเรียบร้อย ขอบคุณที่ใช้บริการ'), { icon: 'check' }); setTimeout(redraw, 1100);
      },
      review: (btn) => review(b, shop, btn, redraw),
      taxask: async (btn) => {
        const t = b.taxInvoice && await tax(btn); if (b.taxInvoice && !t) return;
        openTaxForm({ buyer: t?.request?.buyer, email: b.guest.email, anchor: btn, why: t?.request?.state === 'fix' ? FIX_WORDS[t.request.fixReason] : '',
          doc: (buyer) => (t?.doc ? { ...t.doc, buyer } : draftDoc({ ref: b.id, lines: b.lines, addons: [...b.addons, ...(b.ext?.usedDays ? [{ label: T('ค่าเช่าส่วนต่อ'), total: b.ext.amount }] : [])], off: b.packageOff, total: b.total + (b.ext?.amount || 0), deposit: b.deposit, days: b.days, online: b.pay === 'now',
            from: `${b.from}T${b.pick}:00+07:00`, to: `${b.to}T${b.drop}:00+07:00` }, shop.name, buyer)),
          save: async (buyer) => { await api(taxPath, { method: 'PUT', body: buyer }); return () => afterTax(!t?.request ? T('ส่งคำขอให้ร้านแล้ว') : t.request.state === 'fix' ? T('ส่งข้อมูลใหม่ให้ร้านแล้ว') : T('บันทึกแล้ว')); },
          drop: t?.request ? dropTax : null });
      },
      taxdrop: async (btn) => (await dropTax(btn))?.(),
      taxsee: async (btn) => {
        const t = await tax(btn); if (!t?.doc) return;
        await openTaxDoc(t.doc, { anchor: btn, file: () => fetch(`/api${taxPath}/file`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('file')))) })
          .catch(() => toast(T('เปิดไฟล์ไม่ได้ ลองอีกครั้ง'), { warn: true }));
      },
      again: () => app.go(`search/${shop.id}`),
    };
    const onClick = (e) => { const btn = e.target.closest('[data-act]'); if (btn && !btn.disabled) acts[btn.dataset.act]?.(btn); };
    el.addEventListener('click', onClick);
    /* the reminder email's "เพิ่มบริการเสริม" link: #/trips/<ref>?add=1 opens the panel over the booking */
    if (route.query.get('add') && /[?&]add=1/.test(location.hash)) {   // once: a redraw keeps the route's query
      history.replaceState(null, '', `#/trips/${b.id}`);
      const btn = el.querySelector('[data-act="addons"]');
      if (btn && !btn.disabled) setTimeout(() => acts.addons(btn), 200);
      else if (b.status === 'confirmed') toast(canAdd(b) ? T('การจองนี้มีบริการเสริมครบแล้ว') : T('เพิ่มบริการเสริมได้ถึง {h} ชั่วโมงก่อนรับรถ ตอนนี้ส่งข้อความถึงร้านแทน', { h: SETTINGS['booking.addons_cutoff_hours'] }), { icon: 'info' });
    }
    /* the email that asks for a correction: #/trips/<ref>?tax=1 opens the form over the booking */
    if (route.query.get('tax') && /[?&]tax=1/.test(location.hash)) {
      history.replaceState(null, '', `#/trips/${b.id}`);
      const btn = el.querySelector('[data-act="taxask"]');
      if (btn && b.taxInvoice) setTimeout(() => acts.taxask(btn), 200);
    }
    /* the time to pay for new dates: counted here, and at its end the server is asked what the booking is */
    let waitTimer = 0;
    const leftBoxes = [...el.querySelectorAll('[data-datewait] [data-left], [data-datetop] [data-left]')];
    if (leftBoxes.length) {
      waitTimer = setInterval(() => {
        const s = secondsLeft(b.dateChange); leftBoxes.forEach((x) => { x.textContent = leftText(s); });
        if (s > 0) return;
        clearInterval(waitTimer); el.querySelectorAll('[data-datewait] [data-act], [data-datetop] [data-act]').forEach((x) => { x.disabled = true; });
        waitTimer = setTimeout(() => store.refreshBooking(b.id).catch(() => {}).finally(() => { if (!b.dateChange.simulate) route.query.set?.('back', 'pay'); redraw(); }), 400);   // paid at the last moment? the page asks what became of it, then looks every few seconds (lookAgain)
      }, 500);
    }
    /* the difference for new dates may have been paid: asked about while it waits, and once on the way back (?back=pay) */
    const change = b.dateChange, came = !!route.query.get('back'); let here = true, payTimer = 0, watching = false, began = performance.now(), known = null;
    if (came) { history.replaceState(null, '', `#/trips/${b.id}`); route.query.delete?.('back'); }
    const watch = async () => {
      clearTimeout(payTimer); watching = !!change;
      const x = await factsOf(b.id, change ? { change: change.id, ask: true } : { dates: true }); if (!here) return;
      const ms = performance.now() - began, top = el.querySelector('[data-moneybox]'), btns = [...el.querySelectorAll('[data-act="godates"]')];
      if (!change) {
        if (!x) { if (came && top) top.innerHTML = moneyBox(b.feeMoney) || SAYS[ms < SLOW ? 'checking' : 'slowDates'](); if (nextLook(ms)) payTimer = setTimeout(watch, 5000); return; }   // no answer: said, and asked again
        const say = datesSay(x, b.feeMoney, came); if (top && say) top.innerHTML = say; else if (top) top.innerHTML = moneyBox(b.feeMoney);
        return;
      }
      if (x?.linked === false) { watching = false; return; }
      if (x) known = x; else if (!known && !came) { payTimer = setTimeout(watch, 5000); return; }   // no answer: asked again. Back from paying, it is said below that it is being looked for
      if (x?.used) { await store.feePaid(b.id).catch(() => {}); if (here) { route.query.set?.('back', 'pay'); redraw(); } return; }   // the new dates are real: said on the page as it is now
      const phase = phaseOf(x ? known : null, ms), say = phase === 'unpaid' && !change.payHere ? '' : SAYS[phase === 'slow' ? 'slowDates' : phase](esc(thaiClock(change.payBy)));   // "press again" only while it can be paid
      if (top && top.dataset.phase !== phase) { top.dataset.phase = phase; top.innerHTML = say; }
      btns.forEach((btn) => { if (!btns.some((x) => x.hasAttribute('aria-busy'))) { btn.disabled = phase === 'checking'; btn.hidden = phase === 'review'; } });
      const next = nextLook(ms); watching = !!next; if (next) payTimer = setTimeout(watch, next);
    };
    /* left open while the booking changed without them (the shop cannot supply the bike, the team did something): drawn again when nothing is
       open over it. The new dates it waited for are gone: the page asks what became of the payment. While that is being asked about, this waits */
    const offLook = store.remote ? lookAgain(b, (now) => { if (change && !change.simulate && !now.dateChange) route.query.set?.('back', 'pay'); redraw(); }, { over: ['done', 'noshow', 'cancelled'].includes(b.status), rest: () => watching,
      busy: () => !!el.querySelector('[aria-busy]') || [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some((x) => x.getClientRects().length) }) : null;
    if (store.remote && (came || (change && !change.simulate) || (b.status === 'confirmed' && b.feePaid != null && !b.partOf))) watch();   // with nothing waiting: the last change of dates may have run out a while ago
    const shown = (e) => { if (e.persisted) redraw(); }, again = () => { if (document.visibilityState === 'visible' && change && !change.simulate) { began = performance.now(); watch(); } };
    addEventListener('pageshow', shown); addEventListener('online', again); document.addEventListener('visibilitychange', again);
    const offWords = bindPriceWords(el);
    return () => { here = false; offLook?.(); clearTimeout(payTimer); removeEventListener('pageshow', shown); removeEventListener('online', again); document.removeEventListener('visibilitychange', again); offTours(); offIdeas?.(); unsub(); offWords(); el.removeEventListener('click', onClick); tr?.destroy?.(); clearTimeout(obTimer); clearInterval(waitTimer); clearTimeout(waitTimer); obAlert?.destroy?.(); };
  },
};
export default tripPage;

/* other dates for the same bikes, at today's prices, if the shop still has them free */
const altCover = (x) => (x.cover ? x.cover : (shopOf(x.slug) ? shopCover(shopOf(x.slug)) : '/photos/places/cnx-1.jpg'));

/** the other shop as every page names it: in English where it has an English name, its area too */
const altName = (x) => pickName(x.nameTh, x.nameEn) || x.slug;

/** until when a move there could still be cancelled for free: the longest of its plans' */
const freeSays = (x) => { const all = x.lines.flatMap((l) => l.plans).filter((p) => p.freeCancelUntil), p = all.sort((a, z) => new Date(z.freeCancelUntil) - new Date(a.freeCancelUntil))[0];
  return p ? `<small data-free>${p.freeCancelOver ? T('เลยเวลายกเลิกฟรีแล้ว') : T('ยกเลิกฟรีได้ถึง {time}', { time: dTime(p.freeCancelUntil) })}</small>` : ''; };

/* moved before, from another device or tab: said with where it went */
/** an overbooked booking moved to another shop: its free bikes on the same days in a drawer (the page stays), pick, book */
const MOVED = () => T('การจองนี้ย้ายไปร้านอื่นแล้ว');
const movedLink = (e) => ({ href: `#/trips/${encodeURIComponent(e.body?.ref ?? '')}`, text: T('ดูการจองใหม่ {ref}', { ref: e.body?.ref ?? '' }) });
function moveTo(b, alt, anchor, app) {
  if (!alt) return;
  let hush = null;
  const days = b.days, want = new Map(b.lines.map((l) => [l.model, l.qty]));
  const pick = {};   // model → { plan, qty }
  alt.lines.forEach((l) => { if (l.wanted) pick[l.model] = { plan: (l.plans.find((p) => p.code === 'flex') || l.plans[0]).code, qty: Math.min(l.wanted, l.left) }; });
  if (!Object.keys(pick).length) { const l = alt.lines[0]; pick[l.model] = { plan: (l.plans.find((p) => p.code === 'flex') || l.plans[0]).code, qty: Math.min(b.bikes || 1, l.left) }; }
  const planName = (p) => PLANS[p.code]?.name || p.nameTh || p.code;
  const total = () => alt.lines.reduce((n, l) => { const s = pick[l.model]; if (!s?.qty) return n; const p = l.plans.find((x) => x.code === s.plan); return n + (store.remote ? p.total / 100 : p.total) * s.qty; }, 0);
  /* free cancellation after the move, as the server works it out: the better of the two shops' (0114). Over with every plan picked: said before they press */
  const untilOf = (p) => (p.freeCancelUntil && !p.freeCancelOver ? T('ยกเลิกฟรีได้ถึง {time}', { time: dTime(p.freeCancelUntil) }) : p.freeCancelHours == null ? T('ไม่คืนเงิน') : p.freeCancelOver ? T('เลยเวลายกเลิกฟรีแล้ว') : T('ยกเลิกฟรีถึง {h} ชม. ก่อนรับรถ', { h: p.freeCancelHours }));
  const over = () => alt.lines.some((l) => pick[l.model]?.qty > 0 && l.plans.find((x) => x.code === pick[l.model].plan)?.freeCancelOver);
  drawer({
    title: T('จองที่ {shop}', { shop: altName(alt) }),
    sub: `${dShort(b.from)} ${b.pick} – ${dShort(b.to)} ${b.drop} · ${daysText(days)}`,
    body: C.raw(`<div class="cn-move"><p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ราคาที่เห็นคือค่าเช่าที่จ่ายร้านใหม่ตอนรับรถ')}${b.feePaid ? ` ${T('ค่าจอง {amount} ที่จ่ายแล้วใช้ต่อ ไม่ต้องจ่ายเพิ่ม', { amount: bahtExact(b.feePaid) })}` : ''}</span></p><p class="cn-warnline" data-freeover hidden>${icon('alert')}<span>${T('ร้านนี้เลยเวลายกเลิกฟรีแล้ว ย้ายแล้วถ้ายกเลิกทีหลังจะไม่ได้ค่าจอง {paid} คืน ตอนนี้คุณยังยกเลิกโดยได้คืนเต็มได้', { paid: bahtExact(b.feePaid || 0) })}</span></p>${alt.lines.map((l) => `<section class="cn-move__line" data-model="${esc(l.model)}">
        <div class="cn-move__head"><b>${esc(l.modelName)}</b><small>${T('ว่าง {n} คัน', { n: l.left })}${want.has(l.model) ? ` · ${T('รุ่นเดียวกับที่จองไว้')}` : ''}</small>
          <span class="cn-move__qty" data-qty></span></div>
        <div data-plans></div></section>`).join('')}
      <span data-packtrip></span><p class="cn-muted cn-small">${T('การจองเดิม {ref} ถูกยกเลิกเมื่อย้ายสำเร็จ ชื่อและเบอร์โทรใช้ชุดเดิม', { ref: esc(b.id) })}</p></div>`),
    foot: C.raw(`<span class="cn-move__total"><small>${T('ค่าเช่าที่จ่ายร้านใหม่')}</small><b data-total></b></span>${C.btn(T('ย้ายไปจองร้านนี้'), { variant: 'primary', icon: 'check', attrs: 'data-go' })}`),
    onMount: (root, close) => {
      packageTripOf(b).then((pt) => {   // the package was with this shop: moving cancels its trip too (0027)
        const slot = root.querySelector('[data-packtrip]'); if (!pt || !slot) return;
        slot.outerHTML = `<p class="cn-warnline">${icon('alert')}${T('ทริป {title} วันที่ {day} ในแพ็กเกจของร้านเดิมจะถูกยกเลิกด้วย', { title: esc(tx(pt.trip.title)), day: dShort(pt.day) })}</p>`;
      });
      const told = () => !!b.feePaid && over(), goText = root.querySelector('[data-go] span') || root.querySelector('[data-go]');
      const paint = () => { root.querySelector('[data-freeover]').hidden = !told(); goText.textContent = told() ? T('รับทราบ ย้ายไปจองร้านนี้') : T('ย้ายไปจองร้านนี้'); root.querySelector('[data-total]').textContent = bahtSum(total()); root.querySelector('[data-go]').disabled = !Object.values(pick).some((x) => x.qty > 0); };
      alt.lines.forEach((l) => {
        const sec = root.querySelector(`[data-model="${CSS.escape(l.model)}"]`);
        C.radioCards(sec.querySelector('[data-plans]'), { label: T('แพ็กเกจของ {model}', { model: l.modelName }), hideLabel: true, name: `plan-${l.model}`, value: pick[l.model]?.plan || 'flex', layout: 'grid', min: 150,
          options: l.plans.map((p) => ({ value: p.code, title: planName(p), desc: untilOf(p), price: bahtSum(store.remote ? p.total / 100 : p.total) })),
          onChange: (v) => { (pick[l.model] ||= { plan: v, qty: 0 }).plan = v; paint(); } });
        C.stepper(sec.querySelector('[data-qty]'), { value: pick[l.model]?.qty || 0, min: 0, max: l.left, unit: '', size: 'sm', words: { label: T('จำนวน {model}', { model: l.modelName }) },
          onChange: (n) => { (pick[l.model] ||= { plan: 'flex', qty: 0 }).qty = n; paint(); } });
      });
      paint();
      root.querySelector('[data-go]').addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.classList.add('gk-is-busy'); hush?.(); hush = null; offNote(btn);
        const lines = Object.entries(pick).filter(([, x]) => x.qty > 0).map(([model, x]) => ({ model, plan: x.plan, qty: x.qty }));
        try {
          const nb = await store.moveBooking(b.id, alt.slug, lines, told());
          close(); toast(T('ย้ายไป {shop} แล้ว ไม่เสียค่าจองเพิ่ม', { shop: altName(alt) }), { icon: 'check' });
          app.go(`trips/${nb.id}?new=1`);
        } catch (err) {
          btn.disabled = false; btn.classList.remove('gk-is-busy');
          if (err.code === 'move_terms') { alt.lines.forEach((l) => l.plans.forEach((p) => { p.freeCancelOver = true; })); paint(); }   // the free time ran out while this was open: said now, and pressed again to go on
          if (err.code === 'unsure') { noteBy(btn, T('ยังไม่แน่ใจว่าย้ายสำเร็จหรือยัง ดูที่การจองของฉันก่อนกดอีกครั้ง'), MY_BOOKINGS()); return; }
          if (err.code === 'already_moved') { btn.disabled = true; noteBy(btn, MOVED(), movedLink(err)); return; }   // moved from another device: nothing more to press here
          hush = toast(err.code === 'sold_out' || err.code === 'sold' ? (err.body?.late ? T('รถรุ่นนี้ยังไม่กลับมาถึงร้าน เลือกรุ่นอื่นหรือร้านอื่น') : T('รถรุ่นนี้เพิ่งถูกจองไป เลือกรุ่นอื่นหรือร้านอื่น')) : errorText(err) || T('ย้ายการจองไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
        }
      });
    },
  });
}

/** add-ons after booking, in a drawer over the booking (the page stays): ticked ones are added and paid at the shop.
    Delivery asks where to (and, if they like, the flight or boat they arrive on). */
function addAddons(b, shop, anchor, done) {
  const list = moreAddons(b, shop), days = b.days || rentalDays(b.from, b.to, b.pick, b.drop);
  const rain = rainyOn(shop.city, b.from) || rainyOn(shop.city, b.to);
  const lineOf = (a) => addonTotal(a, days);
  const tip = (a) => (a.id === 'rain' && rain ? T('ช่วงนี้เป็นหน้าฝนของ{city} ฝนตกบ่อย', { city: cityOf(shop.city).name })
    : a.id === 'helmet2' ? T('สำหรับคนซ้อน กฎหมายบังคับใส่หมวกทั้งสองคน') : '');
  drawer({
    title: T('เพิ่มบริการเสริม'), sub: `${T('การจอง {id}', { id: b.id })} · ${shop.name}`, anchor,
    body: C.raw(`<div class="cn-addmore"><p class="cn-muted">${T('เพิ่มได้ถึง {h} ชั่วโมงก่อนรับรถ จ่ายที่ร้านตอนรับรถ ร้านได้รับแจ้งทันที', { h: SETTINGS['booking.addons_cutoff_hours'] })}</p>
      <div class="cn-addons">${list.map((a) => { const n = lineOf(a); return `<label class="cn-addon"><input type="checkbox" name="more" value="${a.id}"><span>${esc(a.label)}${tip(a) ? `<small class="cn-addon__tip">${esc(tip(a))}</small>` : ''}${addonSub(a) ? `<small class="cn-addon__note">${esc(addonSub(a))}</small>` : ''}</span>
        <b class="${n ? '' : 'is-free'}">${n ? `${bahtSum(a.price)}${a.per === 'day' ? T('/วัน') : ''}` : T('ฟรี')}${n && a.per === 'day' ? `<small>${bahtSum(n)}</small>` : ''}</b></label>`; }).join('')}</div>
      <div data-where hidden><div class="cn-form">
        ${C.field(T('ชื่อที่พักที่ให้ส่งรถ'), C.input({ value: b.stay || '', placeholder: T('เช่น ชื่อโรงแรม หรือที่อยู่'), a: 'name="stay" maxlength="300" autocomplete="off"' }), T('ร้านส่งรถเวลา {pick} น. และมารับคืนเวลา {drop} น.', { pick: b.pick, drop: b.drop }))}
        ${C.field(T('เที่ยวบินหรือเที่ยวเรือที่มาถึง (ไม่บังคับ)'), C.input({ value: b.arrival || '', placeholder: T('เช่น TG 225 หรือเรือ 08:00 จากชุมพร'), a: 'name="arrival" maxlength="120" autocomplete="off"' }), T('ร้านดูเวลามาถึงจริงถ้าเครื่องบินหรือเรือล่าช้า'))}
      </div></div>
      <dl class="cn-money__when" data-sum></dl></div>`),
    foot: C.raw(`<div class="cn-addmore__foot">${C.btn(T('เพิ่มในการจอง'), { variant: 'primary', icon: 'check', block: true, attrs: 'data-go disabled' })}</div>`),
    onMount: (root, close) => {
      const go = root.querySelector('[data-go]'), where = root.querySelector('[data-where]'), sum = root.querySelector('[data-sum]');
      const picked = () => [...root.querySelectorAll('[name="more"]:checked')].map((i) => i.value);
      const paint = () => {
        const ids = picked(), more = list.filter((a) => ids.includes(a.id)).reduce((n, a) => n + lineOf(a), 0);
        where.hidden = !ids.includes('delivery');
        sum.innerHTML = `<div><dt>${T('เพิ่มครั้งนี้')}</dt><dd>${bahtSum(more)}</dd></div><div><dt>${T('ยอดรวมใหม่')}</dt><dd><b>${bahtSum(payTotalOf(b) + more)}</b></dd></div><div><dt>${T('ชำระที่ร้านตอนรับรถ')}</dt><dd>${bahtSum(b.payAtShop + more)}</dd></div>`;
        go.disabled = !ids.length;
        go.querySelector('span').textContent = ids.length ? (more ? T('เพิ่มในการจอง +{amount}', { amount: bahtSum(more) }) : T('เพิ่มในการจอง')) : T('เลือกบริการที่จะเพิ่ม');
      };
      root.addEventListener('change', (e) => { if (e.target.name === 'more') { paint(); if (e.target.value === 'delivery' && e.target.checked && !b.stay) where.querySelector('[name="stay"]').focus(); } });
      paint();
      go.addEventListener('click', async () => {
        const ids = picked(), stay = where.querySelector('[name="stay"]').value.trim(), arrival = where.querySelector('[name="arrival"]').value.trim();
        if (ids.includes('delivery') && !stay) { const f = where.querySelector('[name="stay"]'); M.shake(f); f.focus(); toast(T('บอกชื่อที่พักที่ให้ส่งรถ'), { warn: true }); return; }
        go.disabled = true; go.classList.add('gk-is-busy');
        try {
          await store.addAddons(b.id, { addons: ids, stay, arrival });
          close();
          toast(T('เพิ่มบริการเสริมแล้ว ร้านได้รับแจ้งเรียบร้อย'), { icon: 'check' });
          done();
        } catch (err) {
          go.disabled = false; go.classList.remove('gk-is-busy');
          toast(err.code === 'too_late' ? T('เพิ่มได้ถึง {h} ชั่วโมงก่อนรับรถ ตอนนี้ส่งข้อความถึงร้านแทน', { h: SETTINGS['booking.addons_cutoff_hours'] }) : err.code === 'addon_already_booked' ? T('มีบริการนี้ในการจองแล้ว') : errorText(err) || T('เพิ่มไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
        }
      });
    },
  });
}

/** the fee of the new dates is lower than what was paid, for as many days or more (spec 3.3): theirs to choose, nothing picked for them */
const lowerCards = (v) => [
  { value: 'keep', title: T('เลื่อนวันเลย'), desc: `${T('ค่าเช่าใหม่ จ่ายที่ร้าน')} ${bahtSum(v.total)} · ${T('ค่าจอง {paid} ที่จ่ายแล้วคงเดิม ไม่คืนส่วนต่าง {spare}', { paid: bahtExact(v.paid), spare: bahtExact(v.keep) })}` },
  { value: 'again', title: T('ยกเลิกแล้วจองใหม่'), desc: `${T('ได้ค่าจองคืนเต็ม {paid} แล้วจ่ายค่าจองใหม่ {fee}', { paid: bahtExact(v.paid), fee: bahtExact(v.again.fee) })}${v.again.laterAddons ? ` (${T('รวมบริการที่เพิ่มหลังจอง')})` : ''} · ${T('รถคันนี้อาจมีคนอื่นจองไปก่อน และราคาอาจเปลี่ยน')}` }];

/** why its dates cannot change as this is open: the same words in the box and in what pops up */
const notNow = (e) => (e.code === 'past_time' ? T('เวลารับรถวันนี้ผ่านไปแล้ว เลือกวันอื่น') : e.code === 'not_changeable' ? (e.body?.reason === 'late' ? T('เลยเวลายกเลิกฟรีแล้ว จึงเปลี่ยนวันไม่ได้ ติดต่อร้านถ้าจำเป็น') : T('การจองนี้เปลี่ยนวันไม่ได้แล้ว')) : '');
function changeDates(b, shop, anchor, done, cancel) {
  let next = { from: b.from, to: b.to, pick: b.pick, drop: b.drop };
  modal({
    title: T('เปลี่ยนวันที่'), sub: `${shop.name} · ${b.lines.map((l) => `${l.qty} × ${MODELS[l.model].name}`).join(', ')}`, anchor,
    body: C.raw('<div class="cn-redate"><div data-cal></div><div class="cn-redate__sum" aria-live="polite"></div></div>'),
    foot: C.raw(`${C.btn(T('ปิด'), { attrs: 'data-close' })}${C.btn(T('ยืนยันวันใหม่'), { variant: 'primary', attrs: 'data-ok disabled' })}`),
    onMount: (box, close) => {
      const sum = box.querySelector('.cn-redate__sum'), ok = box.querySelector('[data-ok]');
      /* free then, and at what price: worked out here on sample data, asked of the server on the API */
      let seq = 0, seen = null, way = '', half = null;   // half: what the calendar shows while the return is still to be picked
      const paint = async () => {
        const mine = ++seq;   // an answer about the days before this one no longer counts
        ok.disabled = true; way = '';
        if (half) {
          (ok.querySelector('span') || ok).textContent = T('ยืนยันวันใหม่');
          sum.innerHTML = `<p>${half.start ? `<b>${T('รับรถ')} ${dShort(half.start)}</b> · ${T('เลือกวันคืนรถ')}` : T('เลือกวันรับรถ แล้วเลือกวันคืนรถ')}</p>`; return;
        }
        if (store.remote) sum.innerHTML = T('<p class="cn-muted">กำลังตรวจรถว่างในวันใหม่…</p>');
        let v;
        try { v = await store.rebookPreview(b, next); } catch (e) { if (mine === seq) sum.innerHTML = `<p class="cn-warnline">${icon('alert')}${notNow(e) || errorText(e) || T('ตรวจวันใหม่ไม่ได้ ลองอีกครั้ง')}</p>`; return; }
        if (mine !== seq) return;   // the dates changed again while asking
        const only = v.lower && !v.keep && !v.back;   // the difference cannot go back by itself, and there are fewer days
        const pays = only && v.again ? v.again.payTotal : v.payTotal;   // fewer days are a new booking, at its own fee
        const diff = pays - (v.now ?? payTotalOf(b));   // now: as the server has it, for another tab may have changed the dates since this page was drawn · what they pay in all, before and after: a fee that is not collected is in neither
        seen = v;
        /* a lower fee for fewer days has one way only, cancelling: the button goes there. For as many days or more, one of the two is picked first */
        const can = !v.same && !v.short && !v.minDays && !v.closed; way = can && only ? 'again' : '';
        ok.disabled = !can || (!!v.keep && !way);
        (ok.querySelector('span') || ok).textContent = way ? T('ไปหน้ายกเลิก') : v.due ? T('กันวันไว้และไปจ่ายส่วนต่าง {amount}', { amount: bahtExact(v.due) }) : T('ยืนยันวันใหม่');
        sum.innerHTML = v.minDays ? `<p class="cn-warnline">${icon('alert')}${T('ร้านให้เช่าอย่างน้อย {minDays} วันในช่วงนี้', { minDays: Number(v.minDays) })}</p>` : v.closed ? `<p class="cn-warnline">${icon('alert')}${esc(closedText(v.closed))}</p>` : v.short ? `<p class="cn-warnline">${icon('alert')}${T('{model} ไม่ว่างในช่วง {from} – {to}', { model: esc(MODELS[v.short]?.name ?? v.short), from: dShort(next.from), to: dShort(next.to) })}</p>`
          : `<p><b>${dShort(next.from)} – ${dShort(next.to)}</b> · ${daysText(rentalDays(next.from, next.to, next.pick, next.drop))}</p>${v.keep ? '' : `<p>${T('ยอดรวมใหม่')} <b>${bahtSum(pays)}</b>${v.same ? '' : diff ? ` <span class="${diff > 0 ? 'is-up' : 'is-down'}">(${diff > 0 ? T('เพิ่ม') : T('ลด')} ${bahtSum(Math.abs(diff))})</span>` : T(' (เท่าเดิม)')}</p>`}${v.same || !v.paid || v.keep ? '' : `<p>${T('ค่าเช่าใหม่ จ่ายที่ร้าน')} <b>${bahtSum(v.total)}</b></p>`}${v.same || !v.paid ? '' : v.keep ? `<p>${T('ค่าจองของวันใหม่น้อยกว่าที่จ่ายแล้ว เลือกได้ 2 ทาง')}</p><div data-ways></div>` : v.back
            /* paid by card: the difference goes back to it, and there is nothing to choose (0143) */
            ? `<p data-newfee>${T('ค่าจองใหม่')} <b>${bahtExact(v.newFee)}</b> <span class="cn-muted">${T('จ่ายไว้แล้ว {paid}', { paid: bahtExact(v.paid) })}</span></p>${v.back > v.backByHand ? `<p data-back><b>${T('คืน {amount} เข้าบัตรที่คุณจ่าย', { amount: bahtExact(v.back - v.backByHand) })}</b></p>${partRefundTime()}` : ''}${v.backByHand ? `<p data-backhand><b>${T('ทีมงานจะโอนคืน {amount} เข้าบัญชีที่คุณใส่', { amount: bahtExact(v.backByHand) })}</b></p>${handTime()}` : ''}` : v.lower
            /* the part that was not paid by card cannot be given back by itself: what to do instead, and what that risks */
            ? `<p class="cn-warnline">${icon('alert')}<span>${T('ค่าจองของวันใหม่น้อยกว่า {paid} ที่จ่ายแล้ว จึงแก้การจองเดิมไม่ได้ ให้ยกเลิก (ค่าจองต้องคืนเต็มจำนวน) แล้วจองใหม่', { paid: bahtExact(v.paid) })} <b>${T('รถคันนี้อาจมีคนอื่นจองไปก่อน และราคาอาจเปลี่ยน')}</b></span></p>`
            : v.due ? `<p>${T('ส่วนต่างค่าจองที่ต้องจ่าย')} <b>${bahtExact(v.due)}</b></p><p class="cn-muted cn-small">${T('มีเวลาจ่ายไม่เกิน {n} นาที ระหว่างนั้นการจองเดิมยังอยู่ครบ', { n: SETTINGS['booking.hold_minutes'] })}</p>`
              : `<p class="cn-muted cn-small">${T('ไม่ต้องจ่ายค่าจองเพิ่ม')}</p>`}
          ${!v.same && v.trips?.length ? `<p class="cn-warnline" data-tripstay>${icon('info')}<span>${T('ทริปที่จองพร้อมรถยังอยู่วันเดิม: {trips}', { trips: esc(v.trips.map((x) => `${x.title} ${dShort(x.day)}`).join(', ')) })}</span></p>` : ''}
          ${!v.same && !only && v.freeEnds ? `<p class="cn-warnline">${icon('alert')}<span>${T('<b>วันใหม่พ้นเวลายกเลิกฟรีแล้ว</b> เปลี่ยนแล้วจะเปลี่ยนวันอีกไม่ได้ และยกเลิกแล้วไม่ได้ค่าจองคืน')}</span></p>` : ''}`;
        const ways = sum.querySelector('[data-ways]');
        if (ways) {
          (ok.querySelector('span') || ok).textContent = T('เลือก 1 ทาง');
          C.radioCards(ways, { label: T('เลือกวิธีเปลี่ยนวัน'), hideLabel: true, name: 'way', value: '', options: lowerCards(v),
            onChange: (x) => { way = x; ok.disabled = !!v.short || !!v.closed || !!v.minDays; (ok.querySelector('span') || ok).textContent = x === 'again' ? T('ไปหน้ายกเลิก') : T('เลื่อนวันเลย'); } });
        }
      };
      let ready = false;
      const dp = rentalCalendar(box.querySelector('[data-cal]'), { months: 1, onChange: (r) => { if (!ready) return; half = r?.start && r.end ? null : { start: r?.start }; if (!half) next = { ...next, from: r.start, to: r.end }; paint(); } });
      dp?.set?.({ start: b.from, end: b.to }); ready = true; paint();
      ok.addEventListener('click', async () => {
        if (way === 'again') { close(); cancel(); return; }   // the cancellation that was always there: it says what comes back before anything happens
        ok.disabled = true; ok.classList.add('gk-is-busy');
        try {
          const old = b.pmsReservations || [], inPms = !store.remote && !!b.pmsStatus;
          const nb = await store.rebook(b.id, next, store.remote ? seen?.terms : false);   // changed at once, or (on the API) waiting for the rest of the booking fee
          if (inPms) { store.updateBooking(b.id, { pmsStatus: 'pending', pmsReservations: [], pmsShort: [] }); redeliver(b, old).catch(() => {}); }
          close(); toast(nb?.dateChange ? T('กันวันใหม่ไว้แล้ว จ่ายส่วนต่างเพื่อเปลี่ยนวัน') : seen?.backByHand ? T('เปลี่ยนวันที่แล้ว ใส่บัญชีรับเงินคืนได้ที่หน้านี้') : seen?.back ? T('เปลี่ยนวันที่แล้ว กำลังคืน {amount} เข้าบัตรที่คุณจ่าย', { amount: bahtExact(seen.back) }) : T('เปลี่ยนวันที่แล้ว ร้านได้รับแจ้งเรียบร้อย'), { icon: 'calendar' }); done();
        } catch (e) {
          if (lost(e)) {
            const same = (x) => x && ['from', 'to', 'pick', 'drop'].every((k) => x[k] === next[k]), { now, done: went } = await askAgain(b.id, (x) => same(x) || same(x.dateChange));
            if (went) { close(); toast(now.dateChange ? T('กันวันใหม่ไว้แล้ว จ่ายส่วนต่างเพื่อเปลี่ยนวัน') : T('เปลี่ยนวันที่แล้ว ร้านได้รับแจ้งเรียบร้อย'), { icon: 'calendar' }); done(); return; }
            if (!now) { close(); keepAsking(b.id, done); return; }
          }
          ok.classList.remove('gk-is-busy'); M.shake(box.querySelector('.cn-redate'));
          toast(notNow(e) || (e.code === 'sold' ? T('รถไม่ว่างในวันดังกล่าวแล้ว') : errorText(e) || T('เปลี่ยนวันไม่สำเร็จ ลองอีกครั้ง')), { warn: true }); paint();
        }
      });
    },
  });
}

/* a score out of 10 (five stars with halves) and a few words */
export function review(b, shop, anchor, done) {
  let stars = 0;
  modal({
    title: T('ให้คะแนนการเช่า'), sub: shop.name, anchor,
    body: C.raw(`<div class="cn-reviewform"><div class="cn-reviewform__stars"><div data-stars></div><b data-score>–</b></div>
      <label class="gk-field"><span>${T('เล่าให้นักเดินทางคนอื่นฟัง (ไม่บังคับ)')}</span><textarea class="gk-input" rows="4" maxlength="600" placeholder="${T('สภาพรถ การรับ-คืน การบริการของร้าน…')}"></textarea></label></div>`),
    foot: C.raw(`${C.btn(T('ไว้ทีหลัง'), { attrs: 'data-close' })}${C.btn(T('ส่งรีวิว'), { variant: 'primary', icon: 'send', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const out = box.querySelector('[data-score]');
      C.rating(box.querySelector('[data-stars]'), { value: 0, half: true, size: 'lg', onChange: (v) => { stars = v; out.textContent = v ? `${(v * 2).toFixed(1)} / 10` : '–'; } });
      box.querySelector('[data-ok]').addEventListener('click', async (e) => {
        if (!stars) { M.shake(box.querySelector('[data-stars]')); toast(T('ให้คะแนนก่อนส่งนะ'), { warn: true }); return; }
        const btn = e.currentTarget; btn.disabled = true;
        try { await store.reviewBooking(b.id, { score: stars * 2, text: box.querySelector('textarea').value.trim() }); }
        catch (err) { btn.disabled = false; toast(err.code === 'already_reviewed' ? T('การจองนี้รีวิวไปแล้ว') : err.code === 'review_closed' ? T('รีวิวได้ภายใน {n} วันหลังคืนรถ การเช่านี้เลยกำหนดแล้ว', { n: REVIEW_DAYS }) : errorText(err) || T('ส่งรีวิวไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return; }
        M.confetti(btn, { count: 60 }); close(); toast(T('ขอบคุณสำหรับรีวิว!'), { icon: 'star' }); done();
      });
    },
  });
}
