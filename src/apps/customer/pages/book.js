/* จองรถ (#/search/<shop>/book) — step 2 "your details" and step 3 "confirm", with the booking summary beside them.
   Step 1 (choosing bikes) is the shop page's availability table. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { toast, reader } from '@gecko-ui-kit/overlays';
import { MODELS, cityOf, specLine, shopCover, modelPhoto, addonsOf, addonTotal, addonSub, bigBike, longStay, rainyOn, today } from '../../../data/catalog.js';
import { closedText } from '../../../ui.js';
import { api } from '../../../remote.js';
import { store, price, freeUntil } from '../../../store.js';
import { needsPms, deliver } from '../../../api/pms.js';
import { askLogin, needsLogin } from '../../../login.js';
import { bahtSum, bahtExact, bahtSatang, icon, esc, scoreBox, dLong, dShort, dTime, daysText, planWord, rateText } from '../../../ui.js';
import { CUR } from '../../../currency.js';
import { LANG, T } from '../../../i18n.js';
import { lost } from '../../../lost.js';
import { MY_BOOKINGS, noteBy, noteOn, offNote } from '../../../note.js';
import { PAY as WORDS } from '../../../pay-words.js';
import { SETTINGS } from '../../../config.js';
import { rulesHTML, cancelWords } from './shop.js';
import { legalHTML, legalHead, mountLegal } from './legal.js';
import { toursOf, bookTour, runsOn, daysOfTour, packagePick, setPackagePick, packageOff } from '../../../tours.js';
import { packageTitle } from '../packages-ui.js';
import { openTour, pickLine, pickupLine, tx } from '../tours-ui.js';
import { bindPriceWords, feeRows, priceWords } from '../price-words.js';
import { errorText } from '../../../error-words.js';
import { unpaid } from '../../../booking-status.js';
import { draftDoc, openTaxForm } from '../tax-form.js';
import { vatIn } from '../../../shop-share.js';

export const COUNTRIES = [['TH', T('ประเทศไทย')], ['CN', T('จีน')], ['GB', T('สหราชอาณาจักร')], ['DE', T('เยอรมนี')], ['FR', T('ฝรั่งเศส')], ['RU', T('รัสเซีย')], ['US', T('สหรัฐอเมริกา')], ['AU', T('ออสเตรเลีย')], ['JP', T('ญี่ปุ่น')], ['KR', T('เกาหลีใต้')], ['MY', T('มาเลเซีย')], ['SG', T('สิงคโปร์')], ['IN', T('อินเดีย')], ['OTHER', T('ประเทศอื่น')]];
export const LICENCES = [['th', T('ใบขับขี่รถจักรยานยนต์ไทย')], ['idp', T('ใบขับขี่สากล (IDP) ประเภท A')], ['none', T('ยังไม่มีใบขับขี่รถจักรยานยนต์')]];
const STEPS = [T('เลือกรถ'), T('ข้อมูลของคุณ'), T('ยืนยันการจอง')];

/* the server's word that a trip's departure cannot be booked: full, closed, not running that day, or leaving too soon. Anything else that went wrong says nothing about it */
/** where the trips of the shop's place are booked by themselves */
const tripsAt = (city) => ({ href: `#/tours/${encodeURIComponent(city)}`, text: T('ดูทริปที่นี่') });
const TRIP_FULL = new Set(['sold_out', 'trip_full', 'departure_closed', 'no_departure', 'too_late']);
const STAY_MAX = 300;   // as the server takes it (BookingIn.deliveryAddress)

/* what has been typed so far, kept while moving between the steps (and if the page is left and opened again) */
let draft = null;
const fresh = (shopId) => ({ shopId, step: 2, addons: [], tours: [], up: {}, extendFrom: null, guest: { country: 'TH', licence: 'th', ...(store.guest() || {}) }, stay: '', note: '', pay: 'shop', agree: false,
  tax: null, taxTyped: null });   // a full tax invoice: the buyer's details, and those typed but not saved. In this tab's memory only

const datesHTML = (s) => `<div><small>${T('รับรถ')}</small><b>${dLong(s.from)}</b><span>${s.pick} ${T('น.')}</span></div><div><small>${T('คืนรถ')}</small><b>${dLong(s.to)}</b><span>${s.drop} ${T('น.')}</span></div>`;
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

const current = (route) => {
  const shop = store.shop(route?.params?.shop || ''), cart = store.cart();
  return shop && cart?.shopId === shop.id && cart.lines.length ? { shop, cart } : { shop, cart: null };
};

export default {
  head: (sub, app, route) => {
    const { shop, cart } = current(route);
    if (!shop || !cart) return { title: T('จองรถของคุณ') };
    /* the eyebrow is HTML: the shop's name escaped (QA M5) */
    return { eyebrow: T('จองกับ {name}', { name: esc(shop.name) }), title: T('จองรถของคุณ'), sub: T('เกือบเสร็จแล้ว กรอกข้อมูลผู้ขับขี่และยืนยันการจอง ยังไม่ตัดเงินในหน้านี้') };
  },

  body: (sub, app, route) => {
    const { shop, cart } = current(route);
    if (!shop) return C.empty('store', T('ไม่พบร้านนี้'), '', `<a class="gk-btn gk-btn--primary" href="#/search">${T('กลับไปค้นหา')}</a>`);
    if (!cart) return C.empty('moto', T('ยังไม่ได้เลือกรถ'), T('เลือกรุ่นและจำนวนรถในหน้าร้านก่อน แล้วกด "จองเลย"'), `<a class="gk-btn gk-btn--primary" href="#/search/${shop.id}">${T('ไปเลือกรถที่ {name}', { name: esc(shop.name) })}</a>`);
    const s = store.search(), city = cityOf(shop.city);
    return `
    <a class="cn-back" href="#/search/${shop.id}">${icon('chevL')}${T('กลับไปเลือกรถ')}</a>
    <div class="cn-steps" id="cn-steps"></div>
    <div class="cn-book">
      <aside class="cn-book__side">
        <div class="gk-card cn-bshop"><img src="${shopCover(shop)}" alt=""><div><small>${T('ร้านเช่ามอเตอร์ไซค์')}</small><b>${esc(shop.name)}</b><small>${icon('pin')}${esc(shop.area)}, ${esc(city.name)}</small>${scoreBox(shop.score, shop.reviews, { side: 'left', size: 'sm' })}</div></div>
        <div class="gk-card cn-bsum">
          <b class="cn-bsum__title">${T('รายละเอียดการจองของคุณ')}</b>
          <div class="cn-bsum__dates" id="cn-bdates">${datesHTML(s)}</div>
          <p class="cn-bsum__len"><small>${T('ระยะเวลาเช่า')}</small><b id="cn-blen">${daysText(store.days())}</b></p>
          <div class="cn-bsum__sel"><small>${T('คุณเลือก')}</small>
            ${cart.lines.map((l, i) => { const m = MODELS[l.model]; return `<div class="cn-bline"><img src="${modelPhoto(m, shop)}" alt=""><span><b>${l.qty} × ${esc(m.name)}</b><small>${esc(specLine(m))}</small><small data-planof="${i}">${esc(planWord(l.plan))}</small></span></div>`; }).join('')}
            <a href="#/search/${shop.id}">${T('เปลี่ยนการเลือก')}</a></div>
        </div>
        <div class="gk-card cn-money" id="cn-money" aria-live="polite"></div>
        <div class="gk-card cn-bnote" id="cn-policy"></div>
      </aside>
      <div class="cn-book__main" id="cn-step"></div>
    </div>`;
  },

  mount(el, sub, app, route) {
    const { shop, cart } = current(route); if (!shop || !cart) return;
    if (!draft || draft.shopId !== shop.id) draft = fresh(shop.id);
    draft.moved = null;   // { old, now }: the price changed while it was looked at (step 3)
    const s = store.search();
    const stepEl = el.querySelector('#cn-step'), moneyEl = el.querySelector('#cn-money');
    const addons = addonsOf(shop);
    let online = false;
    const onlineAvailable = () => online && !pack() && !draft.tours.length && new Date(`${s.from}T${s.pick}:00+07:00`).getTime() > Date.now() + 7200000;
    let mounted = true, hush = null;
    if (store.remote) api(`/booking-online/${encodeURIComponent(shop.id)}`).then(({enabled}) => {
      if (!mounted) return;
      online = enabled;
      if (draft.step === 3) show(3);
    }).catch(() => {});
    /* a package (0026): the panel left its pick. It holds while its bike is in the cart for long enough and the trip's day
       is within the rental; else the page says why, and books the bikes alone (the discount comes with the trip only) */
    let pick0 = packagePick();
    const pick0Gone = () => { pick0 = null; };
    const pack = () => {
      const k = pick0 && pick0.pkg?.shopId === shop.id ? pick0 : null; if (!k) return null;
      const line = cart.lines.find((l) => l.model === k.pkg.model && l.qty > 0);
      return { ...k, trip: k.pkg.trip, why: !line ? 'bike' : store.days() < k.pkg.minDays ? 'short' : k.day < s.from || k.day > s.to ? 'day' : null };
    };
    const money = () => {
      const m = price(shop, s, cart.lines, draft.addons, draft.pay !== 'shop'), k = pack();
      if (!k || k.why) return { ...m, off: 0 };
      const one = m.lines.find((l) => l.model === k.pkg.model), off = packageOff(k.pkg.off, one.total / one.qty, k.tripTotal);   // one bike's rent, as the server does
      const payAtShop = Math.max(0, m.payAtShop - off);
      return { ...m, off, total: m.total - off, payAtShop, payNow: m.total - off - payAtShop };   // save stays the deals' (the discount has its own line)
    };
    /* the booking fee and the price in all, as the server works them out (the older pay-online way takes no fee) */
    const ask = () => { const k = pack(), m = money();
      return { shopId: shop.id, search: { ...s }, lines: cart.lines, addons: draft.addons,
        ...(k && !k.why && { package: { id: k.pkg.id, uuid: k.pkg.uuid, departureId: k.departureId, day: k.day, adults: k.adults, children: k.children, off: m.off } }) }; };
    const payQuote = () => { if (store.remote && draft.pay !== 'shop') { const { total } = money(); return { total, fee: 0, feeSaved: 0, payTotal: total }; } return store.payQuote(ask()); };
    let asked = '', unpriced = '', shown = null;   // the selection a price is on its way for; why it did not come; the price on the page now
    const quoted = () => {
      const a = ask(), k = JSON.stringify(a), q = payQuote();
      if (q) { asked = unpriced = ''; return q; }
      if (asked === k) return null;
      asked = k; unpriced = '';
      const again = (say) => { if (mounted && asked === k) { unpriced = say; paintMoney(); } };
      store.loadPayQuote(a).then((x) => {
        /* the shop's price moved since the free bikes were loaded: load them again, so that the lines add up to the total */
        if (mounted && asked === k && x.total !== money().total && !draft.reloaded) { draft.reloaded = true; store.forgetPrices(); asked = ''; store.loadAvail(s).then(() => mounted && paintMoney(), () => mounted && paintMoney()); return; }
        again('');
      }, (e) => again(errorText(e) || T('คิดราคาไม่สำเร็จ ลองอีกครั้ง')));
      return null;
    };
    /* where a trip's organiser picks them up: what they answered when picking it. A pick from before it was asked: where the bike is delivered */
    const pickupOf = (p) => (p.trip.pickup ? (p.pickup ?? (draft.addons.includes('delivery') ? draft.stay : '')) || undefined : undefined);
    const withPickup = (p) => { const x = pickupLine({ trip: p.trip, pickup: pickupOf(p) }); return `${pickLine(p)}${x ? ` · ${x}` : ''}`; };
    const packWhy = (k) => ({
      short: T('แพ็กเกจนี้ต้องเช่าอย่างน้อย {n} วัน ตอนนี้ {days}', { n: k.pkg.minDays, days: daysText(store.days()) }),
      day: T('วันทริป {day} อยู่นอกวันเช่ารถแล้ว', { day: dShort(k.day) }),
      bike: T('ไม่มี {model} ในรถที่เลือกแล้ว', { model: esc(MODELS[k.pkg.model]?.name || k.pkg.model) }),
    }[k.why]);
    const packBox = () => { const k = pack(); if (!k) return '';
      return k.why
        ? `<div class="cn-warnbox">${icon('alert')}<span><b>${T('ยังไม่ได้ส่วนลดแพ็กเกจ')}</b> ${packWhy(k)} ${T('จองตอนนี้ได้แค่รถ ไม่รวมทริปและส่วนลด')} </span><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-nopack>${T('ไม่ใช้แพ็กเกจ')}</button></div>`
        : `<div class="cn-pkbanner">${icon('tag')}<span><b>${T('คุณกำลังจองแพ็กเกจ {title}', { title: esc(packageTitle(k.pkg)) })}</b>
            <small>${T('รถและทริปจองพร้อมกันในครั้งเดียว ถ้าทริปเต็มระหว่างนี้ จะไม่มีการจองใดเกิดขึ้น')}</small></span>
            <button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-nopack>${T('ไม่ใช้แพ็กเกจ')}</button></div>`; };
    let mustPay = 0;   // non-refundable lines are paid when booking (an upgrade on this page can take that away)
    const syncPay = () => {
      mustPay = price(shop, s, cart.lines).payNow;
      if (mustPay && draft.pay === 'shop') { draft.pay = 'promptpay'; draft.autoPay = true; }
      else if (!mustPay && draft.autoPay) { draft.pay = 'shop'; draft.autoPay = false; }
    };
    syncPay();
    let pay = null, form = null;

    /* still free? someone may have booked in the meantime (or the dates changed) */
    /* on the API: today's free bikes first, then the page again */
    if (!store.availReady(s)) {
      let alive = true;
      el.querySelector('.cn-book').innerHTML = T('<p class="cn-loading">กำลังตรวจรถว่าง…</p>');
      store.loadAvail(s).then(() => alive && app.refresh(), () => alive && toast(T('ตรวจรถว่างไม่สำเร็จ ลองอีกครั้ง'), { warn: true }));
      return () => { alive = false; };
    }
    const avail = store.avail(shop, s);
    const gone = cart.lines.find((l) => (avail.find((a) => a.model.id === l.model)?.left || 0) < l.qty);

    const paintMoney = () => {
      const m = money(), q = quoted();
      shown = q;
      const doneBtn = stepEl.querySelector('#cn-done'); if (doneBtn && !doneBtn.classList.contains('gk-is-busy')) doneBtn.disabled = !q;   // nothing to confirm before its price is known
      sayPay();
      const last = stepEl.querySelector('[data-lastsum]');   // on a phone the summary is below the button: its three lines are repeated above it
      const rentWhen = m.payNow ? T('ค่าเช่า (จ่ายตอนจอง {now} ที่ร้าน {later})', { now: bahtSum(m.payNow), later: bahtSum(m.payAtShop) }) : undefined;
      if (last) last.innerHTML = q ? `<dl>${q.fee ? feeRows(q, { rent: rentWhen }) : ''}</dl><div class="cn-money__total"><span><b>${T('รวม')}</b></span><b>${bahtSum(q.payTotal)}</b></div>` : `<p class="cn-muted">${unpriced ? esc(unpriced) : T('กำลังคิดราคา…')}</p>`;
      moneyEl.innerHTML = `<b class="cn-bsum__title">${T('สรุปราคา')}</b>
        <dl>${m.lines.map((l) => `<div><dt>${l.qty} × ${esc(MODELS[l.model].name)}<small>${rateText(l.perDay, m.days, l.total, l.qty)}</small></dt><dd>${bahtSum(l.total)}</dd></div>`).join('')}
          ${m.addons.map((a) => `<div><dt>${esc(a.label)}</dt><dd>${a.total ? bahtSum(a.total) : T('ฟรี')}</dd></div>`).join('')}
          ${m.off ? `<div class="cn-money__off"><dt>${T('ส่วนลดแพ็กเกจ')}<small>${T('{shop} ลดให้ หักจากค่าเช่ารถ', { shop: esc(shop.name) })}</small></dt><dd>−${bahtSum(m.off)}</dd></div>` : ''}</dl>
        ${q ? `${q.fee ? `<dl class="cn-money__when">${feeRows(q, { rent: rentWhen })}</dl>` : ''}
        <div class="cn-money__total"><span><b>${T('รวม')}</b><small>${priceWords(shop, q.total, q)}</small></span><b>${bahtSum(q.payTotal)}</b></div>
        ${CUR !== 'THB' ? `<p class="cn-money__thb">${icon('info')}${T('จ่ายจริงเป็นบาท: {amount} ราคาใน {cur} เป็นราคาโดยประมาณ', { amount: q.fee ? `${bahtExact(q.payTotal)} (${T('ค่าเช่า')} ${bahtExact(q.total)} + ${T('ค่าจอง')} ${bahtExact(q.fee)})` : bahtExact(q.payTotal), cur: CUR })}</p>` : ''}`
          : `<div class="cn-money__total" role="status"><span><b>${T('รวม')}</b><small>${unpriced ? esc(unpriced) : T('กำลังคิดราคา…')}</small></span>${unpriced ? `<button type="button" class="gk-btn gk-btn--sm" data-reprice>${T('ลองอีกครั้ง')}</button>` : ''}</div>`}
        ${m.save ? `<p class="cn-money__save">${icon('tag')}${T('คุณประหยัด {amount} จากดีลในการจองนี้', { amount: bahtSum(m.save) })}</p>` : ''}
        ${m.deposit ? `<dl class="cn-money__when"><div><dt>${T('เงินมัดจำที่ร้าน (ได้คืน)')}</dt><dd>${bahtExact(m.deposit)}</dd></div></dl>` : ''}
        ${draft.tours.length ? `<div class="cn-money__trips">${draft.tours.map((p) => `<div class="cn-money__trip"><b>${icon('calendar')}${T('ทริปที่เพิ่ม (จองแยก)')}</b>
          <span>${esc(tx(p.trip.title))}</span><span><small>${withPickup(p)}</small></span>
          <span><small>${T('จ่ายให้ {shop} วันเดินทาง', { shop: esc(tx(p.trip.shop.name)) })}</small><b>${bahtSum(p.total)}</b></span></div>`).join('')}</div>` : ''}
        ${(() => { const k = pack(); return k && !k.why && q ? `<div class="cn-money__trips"><div class="cn-money__trip is-pack"><b>${icon('tag')}${T('ทริปในแพ็กเกจ')}</b>
          <span>${esc(tx(k.trip.title))}</span><span><small>${withPickup(k)}</small></span>
          <span><small>${T('จ่ายให้ {shop} วันเดินทาง', { shop: esc(tx(k.trip.shop.name)) })}</small><b>${bahtSum(k.tripTotal)}</b></span></div></div>
          <div class="cn-money__total cn-money__all"><span><b>${T('รวมทั้งแพ็กเกจ')}</b><small>${T('รถรวมค่าจอง {rent} + ทริป {trip}', { rent: bahtSum(q.payTotal), trip: bahtSum(k.tripTotal) })}</small></span><b>${bahtSum(q.payTotal + k.tripTotal)}</b></div>` : ''; })()}`;
    };
    const paintPolicy = () => { const until = freeUntil({ from: s.from, pick: s.pick }, shop), flex = cart.lines.some((l) => l.plan !== 'nonref'), fixed = cart.lines.some((l) => l.plan === 'nonref');
    el.querySelector('#cn-policy').innerHTML = `<b class="cn-bsum__title">${T('ค่าใช้จ่ายในการยกเลิก')}</b><ul class="cn-terms">
      ${flex ? (until > new Date() ? `<li class="is-good">${icon('check')}<span>${T('<b>ยกเลิกฟรี</b>ก่อน {time} น.', { time: dTime(until) })}</span></li><li class="is-muted">${icon('info')}<span>${cancelWords(shop).after}</span></li>`
        /* booked this close to the pick-up, there is no free time left at all: said before the button, not after */
        : `<li class="is-warn">${icon('alert')}<span>${T('<b>พ้นเวลายกเลิกฟรีแล้ว</b> ถ้ายืนยันแล้วยกเลิก หรือไม่มารับรถ จะไม่ได้ค่าจองคืน')}</span></li>`) : ''}
      ${fixed ? `<li class="is-muted">${icon('close')}<span>${T('แพ็กเกจราคาพิเศษ: ไม่สามารถคืนเงินได้')}</span></li>` : ''}</ul>`; };
    paintPolicy();
    /* the last step says it right above the button that confirms, so not in the side card as well */
    const paintLate = () => {
      const late = freeUntil({ from: s.from, pick: s.pick }, shop) <= new Date() && cart.lines.some((l) => l.plan !== 'nonref'), line = stepEl.querySelector('#cn-late'), card = el.querySelector('#cn-policy');
      paintPolicy();
      if (line) { line.hidden = !late; if (late) card.querySelector('.is-warn')?.remove(); }
      card.hidden = !card.querySelector('li');
    };

    const stepHTML = {
      2: () => { const g = draft.guest; return `
        ${gone ? `<div class="cn-warnbox">${icon('alert')}<span><b>${esc(MODELS[gone.model].name)} ${T('ไม่ว่างครบตามจำนวนแล้ว')}</b> ${T('ในวันที่คุณเลือก')} <a href="#/search/${shop.id}">${T('กลับไปเลือกใหม่')}</a></span></div>` : ''}
        <form id="cn-form" novalidate>
          <div id="cn-pack">${packBox()}</div>
          <section class="gk-card cn-recs" id="cn-recs" hidden></section>
          <section class="gk-card"><h2 class="cn-h3">${T('กรอกข้อมูลของคุณ')}</h2><p class="cn-muted">${T('ใช้ชื่อตามบัตรประชาชนหรือพาสปอร์ต')}</p>
            <div class="cn-form">
              <div class="cn-form__2">
                ${C.field(T('ชื่อ'), C.input({ value: g.first || '', a: 'name="first" required minlength="1" autocomplete="given-name"' }))}
                ${C.field(T('นามสกุล'), C.input({ value: g.last || '', a: 'name="last" required minlength="1" autocomplete="family-name"' }))}
              </div>
              ${C.field(T('อีเมล'), C.input({ type: 'email', value: g.email || '', placeholder: 'you@example.com', a: 'name="email" required autocomplete="email"' }), T('เราส่งใบยืนยันการจองไปที่อีเมลนี้'))}
              <div class="cn-form__2">
                ${C.field(T('โทรศัพท์มือถือ'), C.input({ type: 'tel', value: g.phone || '', placeholder: '08x xxx xxxx', a: 'name="phone" required minlength="9" autocomplete="tel" inputmode="tel"' }), T('ร้านใช้ติดต่อวันรับรถ'))}
                ${C.field(T('ประเทศ/ภูมิภาค'), C.select(COUNTRIES, g.country || 'TH', 'name="country" autocomplete="country"'))}
              </div>
              <fieldset class="cn-who"><legend>${T('จองให้ใคร')}</legend>
                <label class="cn-who__opt"><input type="radio" name="who" value="me" ${g.rider ? '' : 'checked'}><span><b>${T('ฉันเป็นผู้ขับขี่หลัก')}</b></span></label>
                <label class="cn-who__opt"><input type="radio" name="who" value="other" ${g.rider ? 'checked' : ''}><span><b>${T('จองให้คนอื่น')}</b><small>${T('ใบยืนยันและ PIN ส่งถึงคุณ ส่วนผู้ขับขี่ต้องนำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ของตัวเองมารับรถ')}</small></span></label>
              </fieldset>
              <div class="cn-form__2" id="cn-rider" ${g.rider ? '' : 'hidden'}>
                ${C.field(T('ชื่อผู้ขับขี่'), C.input({ value: g.rider?.first || '', a: 'name="rfirst" maxlength="100" autocomplete="off"' }))}
                ${C.field(T('นามสกุลผู้ขับขี่'), C.input({ value: g.rider?.last || '', a: 'name="rlast" maxlength="100" autocomplete="off"' }))}
              </div>
              ${C.field(T('ใบขับขี่ของผู้ขับขี่'), C.select(LICENCES, g.licence || 'th', 'name="licence"'))}
              <div id="cn-licwarn"></div>
            </div>
          </section>
          <section class="gk-card"><h2 class="cn-h3">${T('บริการเสริม')}</h2><p class="cn-muted">${T('เพิ่มได้ตอนนี้ หรือเพิ่มทีหลังในหน้าการจองของคุณ จนถึง {h} ชั่วโมงก่อนรับรถ', { h: SETTINGS['booking.addons_cutoff_hours'] })}</p>
            <div class="cn-addons">${addons.map((a) => { const free = !addonTotal(a, store.days()); return `<label class="cn-addon"><input type="checkbox" name="addons" value="${a.id}" ${draft.addons.includes(a.id) ? 'checked' : ''}><span>${esc(a.label)}${addonSub(a) ? `<small class="cn-addon__note">${esc(addonSub(a))}</small>` : ''}</span>
              <b class="${free ? 'is-free' : ''}">${free ? T('ฟรี') : `${bahtSum(a.price)}${a.per === 'day' ? T('/วัน') : ''}`}</b></label>`; }).join('')}</div>
            <div id="cn-stay" ${draft.addons.includes('delivery') ? '' : 'hidden'}>${C.field(T('ชื่อที่พักที่ให้ส่งรถ'), C.input({ value: draft.stay, placeholder: T('เช่น ชื่อโรงแรม หรือที่อยู่'), a: 'name="stay" autocomplete="off"' }), T('ร้านส่งรถเวลา {pick} น. และมารับคืนเวลา {drop} น.', { pick: s.pick, drop: s.drop }))}
              ${C.field(T('เที่ยวบินหรือเที่ยวเรือที่มาถึง (ไม่บังคับ)'), C.input({ value: draft.arrival || '', placeholder: T('เช่น TG 225 หรือเรือ 08:00 จากชุมพร'), a: 'name="arrival" maxlength="120" autocomplete="off"' }), T('ร้านดูเวลามาถึงจริงถ้าเครื่องบินหรือเรือล่าช้า'))}</div>
          </section>
          <section class="gk-card cn-tupcard" id="cn-tup" hidden></section>
          <section class="gk-card"><h2 class="cn-h3">${T('คำขอพิเศษ')}</h2><p class="cn-muted">${T('ร้านจะพยายามจัดให้ แต่ไม่สามารถรับประกันได้')}</p>
            <textarea class="gk-input cn-note" name="note" rows="3" maxlength="400" aria-label="${T('คำขอพิเศษ')}" placeholder="${T('เช่น ขอหมวกไซซ์ L, ขอรถสีเข้ม')}">${esc(draft.note)}</textarea>
          </section>
          <div class="cn-book__next">${C.btn(T('ถัดไป: ขั้นตอนสุดท้าย'), { variant: 'primary', iconRight: 'chevR', type: 'submit', attrs: gone ? 'disabled' : '' })}<small>${icon('lock')}${T('ยังไม่มีการเรียกเก็บเงินในขั้นนี้')}</small></div>
        </form>`; },

      3: () => { const g = draft.guest; return `
        <section class="gk-card"><div class="cn-rowhead"><h2 class="cn-h3">${g.rider ? T('ผู้จองและผู้ขับขี่') : T('ผู้ขับขี่หลัก')}</h2><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-step="2">${icon('edit')}<span>${T('แก้ไข')}</span></button></div>
          <dl class="cn-kv cn-book__rider">${g.rider ? `<div><dt>${T('ผู้ขับขี่')}</dt><dd><b>${esc(g.rider.first)} ${esc(g.rider.last)}</b></dd></div><div><dt>${T('จองโดย')}</dt><dd>${esc(g.first)} ${esc(g.last)}</dd></div>`
            : `<div><dt>${T('ชื่อ-นามสกุล')}</dt><dd>${esc(g.first)} ${esc(g.last)}</dd></div>`}<div><dt>${T('อีเมล')}</dt><dd>${esc(g.email)}</dd></div><div><dt>${T('โทรศัพท์')}</dt><dd>${esc(g.phone)}</dd></div>
            <div><dt>${T('ใบขับขี่')}</dt><dd>${LICENCES.find(([id]) => id === g.licence)?.[1]}</dd></div>${draft.addons.includes('delivery') && draft.stay ? `<div><dt>${T('ส่งรถที่')}</dt><dd>${esc(draft.stay)}</dd></div>` : ''}${draft.addons.includes('delivery') && draft.arrival ? `<div><dt>${T('มาถึงโดย')}</dt><dd>${esc(draft.arrival)}</dd></div>` : ''}${draft.note ? `<div><dt>${T('คำขอพิเศษ')}</dt><dd>${esc(draft.note)}</dd></div>` : ''}</dl>
        </section>
        ${(() => { const k = pack(); return k && !k.why ? `<section class="gk-card"><h2 class="cn-h3">${T('ทริปในแพ็กเกจ')}</h2>
          <dl class="cn-kv"><div><dt>${esc(tx(k.trip.title))}</dt><dd>${withPickup(k)} · <b>${bahtSum(k.tripTotal)}</b></dd></div></dl>
          <p class="cn-muted cn-small">${T('จองพร้อมรถในครั้งเดียว จ่ายที่ผู้จัดในวันเดินทาง ได้เลขการจองและ PIN ของทริปทางอีเมล ยกเลิกทริปภายหลัง ส่วนลดแพ็กเกจหายไป')}</p></section>` : packBox(); })()}
        ${draft.tours.length ? `<section class="gk-card"><div class="cn-rowhead"><h2 class="cn-h3">${T('ทริปที่จองพร้อมกัน')}</h2><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-step="2">${icon('edit')}<span>${T('แก้ไข')}</span></button></div>
          <dl class="cn-kv">${draft.tours.map((p) => `<div><dt>${esc(tx(p.trip.title))}</dt><dd>${withPickup(p)} · <b>${bahtSum(p.total)}</b></dd></div>`).join('')}</dl>
          <p class="cn-muted cn-small">${T('จองแยกจากรถ จ่ายที่ผู้จัดในวันเดินทาง ได้เลขการจองและ PIN ของแต่ละทริปทางอีเมล')}</p></section>` : ''}
        <section class="gk-card"><h2 class="cn-h3">${T('คุณต้องการชำระเงินอย่างไร')}</h2>
          ${mustPay ? `<p class="cn-muted">${T('แพ็กเกจราคาพิเศษต้องชำระ {amount} ตอนจอง', { amount: bahtSum(mustPay) })}</p>` : ''}
          <div id="cn-pay"></div>
          <p class="cn-demo">${icon('info')}${onlineAvailable() ? T('ระบบจะแจ้งยืนยันเมื่อได้รับเงิน') : !store.remote && store.payments() ? T('เดโม: ยังไม่เชื่อมต่อระบบชำระเงิน จะไม่มีการตัดเงินจริง') : T('จ่ายค่าจองตอนนี้เพื่อยืนยันการจอง ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ')}</p>
        </section>
        ${store.remote ? '<section class="gk-card cn-taxrow" data-tax></section>' : ''}
        <section class="gk-card"><h2 class="cn-h3">${T('ตรวจสอบก่อนยืนยัน')}</h2>
          <ul class="cn-checks"><li>${icon('card')}<span>${g.licence === 'none'   /* no licence: still bookable, but nothing to bring and the risk said plainly (QA L49) */
              ? (g.rider ? T('{name} นำบัตรประชาชนหรือพาสปอร์ตของตัวเองมาในวันรับรถ', { name: esc(`${g.rider.first} ${g.rider.last}`) }) : T('นำบัตรประชาชนหรือพาสปอร์ตมาในวันรับรถ'))
              : g.rider ? T('{name} นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ตัวจริงของตัวเองมาในวันรับรถ', { name: esc(`${g.rider.first} ${g.rider.last}`) }) : T('นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ตัวจริงมาในวันรับรถ')}</span></li>
            ${g.licence === 'none' ? `<li class="is-warn">${icon('alert')}<span>${T('ผู้ขับขี่แจ้งว่ายังไม่มีใบขับขี่รถจักรยานยนต์: ร้านอาจไม่ส่งมอบรถ และประกันจะไม่คุ้มครองเมื่อเกิดอุบัติเหตุ')}</span></li>` : ''}
            <li>${icon('wallet')}<span>${money().deposit ? T('เตรียมเงินมัดจำ {amount} ที่ร้าน (ได้คืนเมื่อคืนรถ)', { amount: bahtSum(money().deposit) }) : WORDS[LANG].noneShop}</span></li>
            ${cart.lines.some((l) => bigBike(MODELS[l.model])) ? `<li class="is-warn">${icon('alert')}<span>${T('รถที่เลือกมีรุ่นที่ต้องใช้ใบขับขี่บิ๊กไบค์')}</span></li>` : ''}</ul>
          <label class="cn-agree"><input type="checkbox" id="cn-agree" ${draft.agree ? 'checked' : ''}><span>${T('ฉันอ่านและยอมรับ{rules} {terms} และ{privacy}', { rules: `<a href="#/search/${esc(shop.id)}?show=rules" data-doc="rules">${T('กฎของร้าน')}</a>`, terms: `<a href="#/legal/terms" data-doc="terms">${T('ข้อกำหนดการใช้งาน')}</a>`, privacy: `<a href="#/legal/privacy" data-doc="privacy">${T('นโยบายความเป็นส่วนตัว')}</a>` })}</span></label>
        </section>
        <div class="gk-card cn-money cn-lastsum" data-lastsum></div>
        ${draft.moved ? `<div class="cn-warnbox" id="cn-moved" role="alert" tabindex="-1">${icon('alert')}<span><b>${T('ราคาเปลี่ยนระหว่างที่คุณดู จาก {old} เป็น {now}', { old: bahtSum(draft.moved.old), now: bahtSum(draft.moved.now) })}</b> ${T('ยังไม่มีการจอง ตรวจสรุปราคาแล้วกดยืนยันอีกครั้ง')}</span></div>` : ''}
        <p class="cn-warnline cn-nofee" id="cn-late" hidden>${icon('alert')}<span>${T('<b>พ้นเวลายกเลิกฟรีแล้ว</b> ถ้ายืนยันแล้วยกเลิก หรือไม่มารับรถ จะไม่ได้ค่าจองคืน')}</span></p>
        <div class="cn-book__next">${C.btn(T('จองให้เสร็จสมบูรณ์'), { variant: 'primary', icon: 'lock', attrs: 'id="cn-done"' })}<small id="cn-paynote"></small></div>`; },
    };

    /* a trip picked for a day the bikes are no longer rented (the dates changed after it was picked) is taken out here, whatever
       step the page opens on, and said so: it would have been booked all the same (bug ลค-12) */
    const dropOutside = () => {
      const out = draft.tours.filter((p) => p.day < s.from || p.day > s.to); if (!out.length) return;
      draft.tours = draft.tours.filter((p) => !out.includes(p));
      toast(T('เอาทริป {trips} ออกแล้ว เพราะอยู่นอกวันเช่ารถ เลือกวันใหม่ได้ในขั้นที่ 2', { trips: out.map((p) => `${tx(p.trip.title)} (${dShort(p.day)})`).join(', ') }), { warn: true, duration: 8000 });
    };

    const show = (step) => {
      dropOutside();
      if (step === 2) draft.moved = null;
      draft.step = step;
      form?.destroy?.(); form = null; pay?.destroy?.(); pay = null;
      el.querySelector('#cn-steps').innerHTML = C.steps(STEPS, step - 1);
      C.animateBits(el.querySelector('#cn-steps'));
      stepEl.innerHTML = stepHTML[step]();
      paintMoney();
      stepEl.querySelectorAll('[data-nopack]').forEach((b) => b.addEventListener('click', () => { setPackagePick(null); pick0Gone(); show(step); }));
      paintLate();
      if (step === 2) mount2(); else mount3();
    };

    /* trips at the destination on the rental days (option A): three, the shop's own first; each opens in place to pick a
       day and a party, and is booked with the bikes as its own booking (paid to the organiser on the day) */
    let sayPay = () => {}, paintTrips = () => {};
    const mountTrips = () => {
      const box = stepEl.querySelector('#cn-tup'); if (!box) return;
      const rentDays = []; for (let d = s.from; d <= s.to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) rentDays.push(d);
      let all = [], more = false;
      const row = (t) => {
        const p = draft.tours.find((x) => x.trip.id === t.id);
        const times = [...new Set(t.departures.map((d) => d.start))].join(', ');
        return `<div class="cn-tup__row${p ? ' is-added' : ''}"><img src="${esc(t.photos[0])}" alt="" loading="lazy">
          <div><b>${esc(tx(t.title))}</b><small>${p ? `${withPickup(p)} · ${bahtSum(p.total)}` : `${times} · ${bahtSum(t.adult)}/${t.pricing === 'group' ? T('กลุ่ม') : T('คน')} · ${esc(tx(t.shop.name))}`}</small></div>
          <div class="cn-tup__act">${p ? `${C.btn(T('แก้ไข'), { size: 'sm', variant: 'ghost', icon: 'edit', attrs: `data-tpick="${esc(t.id)}"` })}${C.btn(T('เอาออก'), { size: 'sm', variant: 'ghost', icon: 'close', attrs: `data-tdrop="${esc(t.id)}"` })}`
            : C.btn(T('เลือกวัน'), { size: 'sm', variant: 'soft', icon: 'plus', attrs: `data-tpick="${esc(t.id)}"` })}</div></div>`;
      };
      const paint = () => {
        const shown = more ? all : [...all.filter((t) => draft.tours.some((p) => p.trip.id === t.id)), ...all.filter((t) => !draft.tours.some((p) => p.trip.id === t.id))].slice(0, Math.max(3, draft.tours.length));
        box.innerHTML = `<div><h2 class="cn-h3">${T('ทริปในวันที่คุณอยู่{city}', { city: esc(cityOf(shop.city).name) })}</h2><p class="cn-muted">${T('ขี่รถไปเองที่จุดนัดพบ หรือให้ผู้จัดมารับก็ได้ ไม่เพิ่มก็จองรถได้ตามปกติ')}</p></div>
          <div class="cn-tup">${shown.map(row).join('')}</div>
          ${all.length > shown.length ? `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost cn-tup__more" data-tmore>${T('ดูทริปทั้งหมด ({n})', { n: all.length })}${icon('down')}</button>` : ''}`;
        box.hidden = false;
      };
      box.addEventListener('click', (e) => {
        const pick = e.target.closest('[data-tpick]'), drop = e.target.closest('[data-tdrop]');
        if (e.target.closest('[data-tmore]')) { more = true; paint(); return; }
        if (drop) { draft.tours = draft.tours.filter((p) => p.trip.id !== drop.dataset.tdrop); paint(); paintMoney(); return; }
        if (!pick) return;
        const t = all.find((x) => x.id === pick.dataset.tpick);
        openTour(t, { mode: 'pick', rent: { from: s.from, to: s.to }, anchor: pick, pick: draft.tours.find((p) => p.trip.id === t.id), stay: draft.addons.includes('delivery') ? (stepEl.querySelector('[name="stay"]')?.value || draft.stay || '').trim() : '',
          onPick: (sel) => { draft.tours = [...draft.tours.filter((p) => p.trip.id !== t.id), sel]; paint(); paintMoney(); toast(T('เพิ่ม {trip} แล้ว จองพร้อมรถตอนยืนยัน', { trip: tx(t.title) }), { icon: 'check' }); } });
      });
      toursOf({ city: shop.city }).then((list) => {
        if (!box.isConnected) return;
        const k = pack();
        all = list.filter((t) => !(k && !k.why && t.id === k.trip.id && t.shopId === k.pkg.shopId))   // already in the package
          .filter((t) => t.departures.some((d) => rentDays.some((x) => x >= today() && runsOn(d, x))))
          .sort((a, b) => (b.shopId === shop.id) - (a.shopId === shop.id));
        draft.tours = draft.tours.filter((p) => all.some((t) => t.id === p.trip.id) && rentDays.includes(p.day));
        if (all.length) paint();
        paintTrips = () => { if (box.isConnected && all.length) paint(); };
      }).catch(() => {});
    };

    /* "แนะนำสำหรับทริปนี้" (option A): one step up on each bike's package, one more day when it reaches the weekly or monthly
       deal, a raincoat in the rainy season, a helmet for a passenger. Nothing is ticked for the traveller; each one is added
       here with its own button and taken out the same way, and the price beside changes at once (the price shown is what
       is paid). The list is fixed when the step opens, so rows don't jump about as they are added. */
    let paintRecs = () => {};
    const mountRecs = () => {
      const box = stepEl.querySelector('#cn-recs'); if (!box) return;
      const now = new Date();
      Object.keys(draft.up).forEach((i) => { const l = cart.lines[i]; if (!l || l.plan === draft.up[i]) delete draft.up[i]; });   // the cart changed since
      const afterChange = () => {
        const had = draft.tours.length; dropOutside();
        syncPay(); paintMoney(); paintPolicy(); if (draft.tours.length < had) paintTrips();   // the extra day went, and a trip on it
        const pb = stepEl.querySelector('#cn-pack'); if (pb) { pb.innerHTML = packBox(); pb.querySelectorAll('[data-nopack]').forEach((b) => b.addEventListener('click', () => { setPackagePick(null); pick0Gone(); show(draft.step); })); }
        cart.lines.forEach((l, i) => { const x = el.querySelector(`[data-planof="${i}"]`); if (x) x.textContent = planWord(l.plan); });
        el.querySelector('#cn-bdates').innerHTML = datesHTML(s); el.querySelector('#cn-blen').textContent = daysText(store.days());
        paintRecs();
      };
      const recs = [];
      const avail0 = store.avail(shop, { ...s, to: draft.extendFrom || s.to });
      cart.lines.forEach((l, i) => {
        const from = draft.up[i] ?? l.plan, to = { nonref: 'flex', flex: 'full' }[from];
        const a = avail0.find((x) => x.model.id === l.model), pf = a?.plans.find((p) => p.id === from), pt = a?.plans.find((p) => p.id === to);
        if (!pf || !pt || pt.total <= pf.total) return;
        const add = (pt.total - pf.total) * l.qty, name = MODELS[l.model].name, until = freeUntil({ from: s.from, pick: s.pick }, shop);
        recs.push({ id: `p${i}`, icon: to === 'flex' ? 'refresh' : 'lock',
          title: to === 'flex' ? T('เปลี่ยน {model} เป็นแพ็กเกจยืดหยุ่น', { model: name }) : T('ประกันเต็มรูปแบบสำหรับ {model}', { model: name }),
          why: to === 'flex' ? (until > now ? T('ยกเลิกฟรีถึง {time} น. และจ่ายที่ร้านตอนรับรถได้', { time: dTime(until) }) : T('จ่ายที่ร้านตอนรับรถได้ ไม่ต้องจ่ายตอนจอง'))
            : T('รถเสียหายหรือเกิดอุบัติเหตุ ไม่มีค่าเสียหายส่วนแรก แพ็กเกจอื่นจ่ายค่าซ่อมตามจริง'),
          price: `+${bahtSum(add)}`, sub: to === 'full' ? ((d) => rateText(add / l.qty / d, d, add, l.qty))(store.days({ ...s, to: draft.extendFrom || s.to })) : '',
          cta: to === 'flex' ? T('เปลี่ยน') : T('เพิ่ม'),
          on: () => draft.up[i] != null && cart.lines[i].plan === to,
          apply: () => { draft.up[i] = from; cart.lines[i].plan = to; store.setCart(cart); },
          undo: () => { cart.lines[i].plan = from; delete draft.up[i]; store.setCart(cart); } });
      });
      /* one more day, when it reaches a longer-rental deal: only if every bike is still free that day */
      const baseTo = draft.extendFrom || s.to, base = { ...s, to: baseTo }, n0 = store.days(base), d0 = longStay(n0, shop.deals), d1 = longStay(n0 + 1, shop.deals);
      const ext = { ...s, to: nextDay(baseTo) };
      const extRec = d1 && (!d0 || d1.pct > d0.pct) && {
        id: 'day', icon: 'calendar', title: T('เช่าต่ออีก 1 วัน ถึง {date}', { date: dShort(ext.to) }),
        why: T('ครบ {n} วันได้{deal} ลด {pct}% ทั้งการจอง', { n: n0 + 1, deal: d1.label, pct: d1.pct }), cta: T('เพิ่ม 1 วัน'),
        get price() { return `+${bahtSum(price(shop, ext, cart.lines, draft.addons).total - price(shop, base, cart.lines, draft.addons).total)}`; },
        on: () => !!draft.extendFrom,
        apply: () => { draft.extendFrom = baseTo; store.setSearch({ to: ext.to }); },
        undo: () => { store.setSearch({ to: baseTo }); draft.extendFrom = null; } };
      const freeFor = (q) => cart.lines.every((l) => (store.avail(shop, q).find((a) => a.model.id === l.model)?.left || 0) >= l.qty);
      if (extRec) {
        if (draft.extendFrom || (store.availReady(ext) && freeFor(ext))) recs.push(extRec);
        else if (!store.availReady(ext)) store.loadAvail(ext).then(() => { if (box.isConnected && freeFor(ext) && !recs.includes(extRec)) { const at = recs.findIndex((r) => r.id[0] !== 'p'); recs.splice(at < 0 ? recs.length : at, 0, extRec); paintRecs(); } }).catch(() => {});
      }
      const addonRec = (id, icon, why) => {
        const a = addonsOf(shop).find((x) => x.id === id); if (!a) return;
        recs.push({ id, icon, title: a.label, why, cta: T('เพิ่ม'), sub: a.price && a.per === 'day' ? `${bahtSum(a.price)}${T('/วัน')}` : '',
          get price() { const n = addonTotal(a, store.days()); return n ? `+${bahtSum(n)}` : T('ฟรี'); },
          free: !a.price, on: () => draft.addons.includes(id), apply: () => tick(id, true), undo: () => tick(id, false) });
      };
      const tick = (id, on) => { const c = stepEl.querySelector(`[name="addons"][value="${id}"]`); if (c) { c.checked = on; c.dispatchEvent(new Event('change', { bubbles: true })); } };
      if (rainyOn(shop.city, s.from) || rainyOn(shop.city, s.to)) addonRec('rain', 'droplet', T('ช่วงนี้เป็นหน้าฝนของ{city} ฝนตกบ่อย ขี่ได้ไม่เปียก', { city: cityOf(shop.city).name }));
      const helmetFree = !addonsOf(shop).find((x) => x.id === 'helmet2')?.price;
      addonRec('helmet2', 'people', helmetFree ? T('มีคนซ้อน? กฎหมายบังคับใส่หมวกทั้งคนขับและคนซ้อน ร้านนี้ให้ฟรี') : T('มีคนซ้อน? กฎหมายบังคับใส่หมวกทั้งคนขับและคนซ้อน'));
      paintRecs = () => {
        const shown = recs.slice(0, 4);
        box.hidden = !shown.length; if (!shown.length) return;
        box.innerHTML = `<h2 class="cn-h3 cn-recs__title">${icon('sparkle')}${T('แนะนำสำหรับทริปนี้')}</h2><p class="cn-muted">${T('เพิ่มหรือไม่เพิ่มก็ได้ ยอดรวมในสรุปราคาเปลี่ยนตามทันที')}</p>
          <ul class="cn-recs__list">${shown.map((r) => { const on = r.on(); return `<li class="cn-rec${on ? ' is-on' : ''}"><span class="cn-rec__ico">${icon(on ? 'check' : r.icon)}</span>
            <span class="cn-rec__txt"><b>${esc(r.title)}</b><small>${esc(r.why)}</small></span>
            <span class="cn-rec__price${r.free ? ' is-free' : ''}">${r.price}${r.sub ? `<small>${r.sub}</small>` : ''}</span>
            <span class="cn-rec__act">${on ? C.btn(T('เอาออก'), { size: 'sm', variant: 'ghost', icon: 'close', attrs: `data-recundo="${r.id}" aria-label="${esc(T('เอาออก: {what}', { what: r.title }))}"` })
              : C.btn(r.cta, { size: 'sm', variant: 'soft', icon: 'plus', attrs: `data-rec="${r.id}" aria-label="${esc(`${r.cta}: ${r.title}`)}"` })}</span></li>`; }).join('')}</ul>`;
      };
      box.addEventListener('click', (e) => {
        const go = e.target.closest('[data-rec]'), back = e.target.closest('[data-recundo]');
        const r = recs.find((x) => x.id === (go || back)?.dataset[go ? 'rec' : 'recundo']); if (!r) return;
        (go ? r.apply : r.undo)();
        afterChange();
        box.querySelector(`[data-rec${go ? 'undo' : ''}="${r.id}"]`)?.focus();   // keep the keyboard where it was
      });
      paintRecs();
    };

    const mount2 = () => {
      mountTrips(); mountRecs();
      const f = stepEl.querySelector('#cn-form');
      const licWarn = () => { stepEl.querySelector('#cn-licwarn').innerHTML = f.elements.licence.value === 'none' ? `<p class="cn-warnline">${icon('alert')}${T('ร้านอาจไม่ส่งมอบรถหากไม่มีใบขับขี่ และประกันจะไม่คุ้มครองเมื่อเกิดอุบัติเหตุ')}</p>` : ''; };
      licWarn();
      f.addEventListener('change', (e) => {
        if (e.target.name === 'licence') licWarn();
        if (e.target.name === 'who') { const box = f.querySelector('#cn-rider'); box.hidden = e.target.value !== 'other'; if (!box.hidden) f.elements.rfirst.focus(); }
        if (e.target.name === 'addons') {
          draft.addons = [...f.querySelectorAll('[name="addons"]:checked')].map((i) => i.value);
          stepEl.querySelector('#cn-stay').hidden = !draft.addons.includes('delivery');
          paintMoney(); paintRecs();
        }
      });
      const forOther = () => f.querySelector('[name="who"]:checked')?.value === 'other';
      const noMarkup = (v) => /[<>]/.test(String(v || '')) && T('ชื่อต้องไม่มีเครื่องหมาย < หรือ >');
      form = C.form(f, {
        checks: { stay: (v) => draft.addons.includes('delivery') && ((!String(v || '').trim() && T('บอกชื่อที่พักที่ให้ส่งรถ')) || (String(v).trim().length > STAY_MAX && T('ชื่อที่พักยาวเกินไป ใส่ได้ไม่เกิน {n} ตัวอักษร', { n: STAY_MAX }))),
          rfirst: (v) => (forOther() && !String(v || '').trim() && T('ใส่ชื่อผู้ขับขี่ตามบัตร')) || noMarkup(v),
          rlast: (v) => (forOther() && !String(v || '').trim() && T('ใส่นามสกุลผู้ขับขี่ตามบัตร')) || noMarkup(v),
          /* the names go to the shop and the emails: no < > (the server refuses them too, QA-07) */
          first: noMarkup, last: noMarkup },
        submit: async (v) => {
          draft.guest = { first: v.first.trim(), last: v.last.trim(), email: v.email.trim(), phone: v.phone.trim(), country: v.country, licence: v.licence,
            rider: forOther() ? { first: v.rfirst.trim(), last: v.rlast.trim() } : null };
          draft.stay = (v.stay || '').trim(); draft.arrival = (v.arrival || '').trim(); draft.note = (v.note || '').trim();
          return true;
        },
        onSuccess: () => { show(3); el.querySelector('#cn-steps').scrollIntoView({ behavior: 'smooth', block: 'start' }); },
      });
    };

    const mount3 = () => {
      const note = stepEl.querySelector('#cn-paynote');
      sayPay = () => { const m = money(), fee = shown?.fee; note.innerHTML = !shown ? '' : !fee && m.payNow ? `${T('ชำระตอนนี้ {amount}', { amount: bahtSum(m.payNow) })}${m.payAtShop ? ` · ${T('ที่ร้าน {amount}', { amount: bahtSum(m.payAtShop) })}` : ''}` : store.remote ? T('กดแล้วกันรถไว้ให้ {n} นาที เพื่อจ่ายค่าจอง {fee} · จ่ายที่ร้าน {amount}', { n: SETTINGS['booking.hold_minutes'], fee: bahtSum(fee), amount: bahtSum(shown.total) }) : T('ชำระตอนนี้ {amount}', { amount: bahtSum(m.payNow + fee) }) + (m.payAtShop ? ` · ${T('ที่ร้าน {amount}', { amount: bahtSum(m.payAtShop) })}` : ''); };
      const options = [
        ...(mustPay ? [] : [{ value: 'shop', title: T('จ่ายค่าเช่าที่ร้านตอนรับรถ'), desc: T('เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง'), icon: 'wallet', badge: T('ยอดนิยม') }]),
        ...(!store.remote && store.payments() ? [
          { value: 'promptpay', title: T('พร้อมเพย์ ตอนนี้'), desc: T('สแกน QR หลังกดยืนยัน'), icon: 'qr' },
          { value: 'card', title: T('บัตรเครดิต / เดบิต ตอนนี้'), desc: T('กรอกข้อมูลบัตรในหน้าของผู้ให้บริการชำระเงิน'), icon: 'card' },
        ] : []),
        ...(onlineAvailable() ? [{ value: 'card', title: T('ชำระออนไลน์ด้วยบัตร'), desc: T('กรอกข้อมูลบัตรในหน้าของผู้ให้บริการชำระเงิน'), icon: 'card' }] : []),
      ];
      if (!options.some((option) => option.value === draft.pay)) draft.pay = 'shop';
      pay = C.radioCards(stepEl.querySelector('#cn-pay'), { label: T('วิธีชำระเงิน'), hideLabel: true, name: 'pay', value: draft.pay, options, onChange: (v) => { draft.pay = v; paintMoney(); } });
      paintMoney();
      /* a full tax invoice: asked for here, sent with the booking. Only a shop our team has seen the ภ.พ.20 of can be asked */
      const taxRow = stepEl.querySelector('[data-tax]');
      const paintTax = () => {
        if (!taxRow) return;
        const sub = !shop.vat ? T('ขอจากร้านนี้ผ่านเว็บยังไม่ได้ ถ้าต้องการ สอบถามร้านได้') : draft.tax ? `${esc(draft.tax.name)} · ${esc(draft.tax.email)}` : draft.taxTyped ? T('กรอกไว้แต่ยังไม่ได้บันทึก')
          : T('ในราคามี VAT {amount} · ร้านเป็นผู้ออกให้', { amount: bahtSatang(vatIn(money().total)) });
        taxRow.classList.toggle('is-set', !!draft.tax);
        taxRow.innerHTML = `<span class="cn-taxrow__ico">${icon(draft.tax ? 'check' : 'file')}</span><span class="cn-taxrow__txt"><b>${T('ใบกำกับภาษี')}</b><small>${sub}</small></span>
          ${shop.vat ? C.btn(draft.tax ? T('แก้') : draft.taxTyped ? T('กรอกต่อ') : T('ขอใบ'), { size: 'sm', attrs: 'data-taxask aria-haspopup="dialog"' }) : ''}`;
      };
      const setTax = (tax, typed = null) => { draft.tax = tax; draft.taxTyped = typed; paintTax(); taxRow.querySelector('[data-taxask]')?.focus({ preventScroll: true }); };
      paintTax();
      const askTax = (issues) => {
        const btn = taxRow.querySelector('[data-taxask]'); if (!btn) return;
        openTaxForm({ buyer: draft.taxTyped || draft.tax, email: draft.guest.email, anchor: btn, issues,
          doc: (buyer) => { const m = money(); return draftDoc({ ref: '', lines: m.lines, addons: m.addons, off: m.off, total: m.total, deposit: m.deposit, days: m.days, online: draft.pay !== 'shop',
            from: `${s.from}T${s.pick}:00+07:00`, to: `${s.to}T${s.drop}:00+07:00` }, shop.name, buyer); },
          save: async (buyer) => () => { setTax(buyer); toast(T('ใส่ข้อมูลใบกำกับภาษีแล้ว ส่งให้ร้านพร้อมการจอง'), { icon: 'check' }); },
          drop: draft.tax || draft.taxTyped ? async () => () => setTax(null) : null,
          left: (typed) => { if (typed && draft) setTax(draft.tax, typed); } });
      };
      taxRow?.addEventListener('click', (e) => { if (e.target.closest('[data-taxask]') && !done.disabled) askTax(); });   // not while the booking is on its way
      const agree = stepEl.querySelector('#cn-agree');
      agree.addEventListener('change', () => { draft.agree = agree.checked; });
      /* what you agree to opens over the form, so the booking stays where it is (a Ctrl/⌘-click still opens the page) */
      agree.closest('.cn-agree').addEventListener('click', (e) => {
        const a = e.target.closest('[data-doc]');
        if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        const doc = a.dataset.doc, shut = `<button type="button" class="gk-btn" data-close>${T('ปิด')}</button>`;
        if (doc === 'rules') reader({ title: T('กฎของร้าน'), sub: shop.name, anchor: a, body: C.raw(rulesHTML(shop, { card: false })), footer: C.raw(shut) });
        else reader({ title: legalHead(doc).title, sub: legalHead(doc).sub, anchor: a, progress: true, body: C.raw(legalHTML(doc, { popup: true })), onMount: (box) => mountLegal(box),
          footer: C.raw(`<a href="#/legal/${doc}" target="_blank" rel="noopener">${T('เปิดเป็นหน้าเต็ม')}</a>${shut}`) });
      });
      stepEl.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => show(2)));
      const done = stepEl.querySelector('#cn-done');
      /* sent, and no answer came: the server is asked whether the booking is there before anything is said. While it cannot be asked the
         button stays off, and the line under it says why. Asked and not there three times over: it was not made (e) */
      const madeAfterAll = async (args, e) => {
        let line = null, none = 0;
        try {
          for (let n = 0; mounted && n < 60; n++) {
            if (n) await new Promise((ok) => { const go = () => { clearTimeout(t); removeEventListener('online', go); ok(); }, t = setTimeout(go, none ? 1500 : 5000); addEventListener('online', go); });
            let b; try { b = await store.findMade(args); } catch {
              if (!line && mounted) { line = document.createElement('p'); line.className = 'cn-warnline'; line.setAttribute('role', 'status'); line.innerHTML = `${icon('alert')}<span>${T('ยังไม่แน่ใจว่าจองสำเร็จหรือยัง ระบบกำลังถามให้ ยังไม่ต้องกดซ้ำ')}</span>`; done.after(line); }
              continue;
            }
            if (b) return b;
            if (++none === 3) throw e;
          }
        } finally { line?.remove(); }
        throw Object.assign(new Error('unsure'), { code: 'unsure' });
      };
      /* one thing said at a time: gone when it is pressed again, and when the page is left, so it never lies over the next page's button */
      const say = (...a) => { hush?.(); hush = toast(...a); };
      done.addEventListener('click', async () => {
        if (!agree.checked) { M.shake(agree.closest('.cn-agree')); say(T('ติ๊กยอมรับเงื่อนไขก่อนยืนยันการจอง'), { warn: true }); agree.focus(); return; }
        if (draft.taxTyped && shop.vat) { M.shake(taxRow); say(T('ข้อมูลใบกำกับภาษียังไม่ได้บันทึก กด "กรอกต่อ" แล้วบันทึก หรือกด "ไม่รับ"'), { warn: true }); taxRow.querySelector('[data-taxask]').focus({ preventScroll: true }); return; }
        hush?.(); hush = null; offNote(done);   // what was said about the press before this one
        const seen = shown; if (!seen) return;   // the price on the page is the one confirmed: signing in may change it
        if (needsLogin() && !(await askLogin({ reload: false, anchor: done }))) return;   // on the API a booking belongs to a signed-in user
        done.disabled = true; done.classList.add('gk-is-busy');
        if (!store.remote) await new Promise((r) => setTimeout(r, 600));
        try {
          /* sold from the availability we hold: confirmed at once. A shop with a PMS is told right after
             (not awaited: the traveller does not wait for the shop's system). */
          const toPms = needsPms(shop.id, cart.lines);
          const k = pack(), usePack = k && !k.why ? { id: k.pkg.id, uuid: k.pkg.uuid, departureId: k.departureId, day: k.day, adults: k.adults, children: k.children, off: money().off,
            pickupAddress: pickupOf(k) } : null;
          const tripGuest = { firstName: draft.guest.first, lastName: draft.guest.last, email: draft.guest.email, phone: draft.guest.phone, countryCode: draft.guest.country === 'OTHER' ? null : draft.guest.country };
          /* the sample data: the trip's seats first, so the package is both or nothing here too (the server does it in one transaction) */
          if (usePack && !store.remote) {
            const slot = (await daysOfTour(k.trip, k.day, k.day))[k.day]?.find((x) => x.departureId === k.departureId);
            if (!slot || slot.closed || slot.left < (k.trip.pricing === 'group' ? 1 : k.adults + k.children)) throw Object.assign(new Error('trip full'), { code: 'trip_full' });
          }
          const args = { package: usePack, taxInvoice: draft.tax, pms: toPms ? { pmsStatus: 'pending', pmsReservations: [] } : null, shopId: shop.id, search: { ...s }, lines: cart.lines, addons: draft.addons, guest: draft.guest, pay: draft.pay, payAll: draft.pay !== 'shop', ...(draft.pay === 'shop' && { expected: { total: seen.total, fee: seen.fee } }), stay: draft.addons.includes('delivery') ? draft.stay : '', arrival: draft.addons.includes('delivery') ? draft.arrival : '', note: draft.note  };
          const b = await store.book(args).catch((e) => { if (!store.remote || !lost(e)) throw e; return madeAfterAll(args, e); });
          const held = b.status === 'awaiting_payment';
          if (held && b.pay === 'now') {
            draft = null;
            app.go(`booking-payment/${b.id}`);
            return;
          }
          if (toPms && !held) deliver(b).catch(() => {});
          if (usePack && !store.remote) await bookTour({ trip: k.trip, departureId: k.departureId, day: k.day, adults: k.adults, children: k.children, bikeRef: b.id, guest: tripGuest, pickupAddress: usePack.pickupAddress });
          setPackagePick(null);
          const full = [], missed = [], unsure = [];
          for (const p of draft.tours) {
            await bookTour({ trip: p.trip, departureId: p.departureId, day: p.day, adults: p.adults, children: p.children, bikeRef: b.id,
              guest: { firstName: draft.guest.first, lastName: draft.guest.last, email: draft.guest.email, phone: draft.guest.phone, countryCode: draft.guest.country === 'OTHER' ? null : draft.guest.country },
              pickupAddress: pickupOf(p) }).catch((e) => (e?.code === 'unsure' ? unsure : TRIP_FULL.has(e?.code) ? full : missed).push(tx(p.trip.title)));
          }
          const names = (list) => ({ trips: list.join(', ') }), to = unpaid(b) ? `booking-payment/${b.id}` : `trips/${b.id}`;
          const notes = [unsure.length && [T('ยังไม่แน่ใจว่าจองทริป {trips} สำเร็จหรือยัง ดูที่การจองของฉันก่อนจองอีกครั้ง', names(unsure)), MY_BOOKINGS()],
            full.length && [held ? T('กันรถไว้แล้ว แต่ทริป {trips} เต็มหรือปิดรอบแล้ว จึงไม่อยู่ในการจองนี้', names(full)) : T('จองรถแล้ว แต่ทริป {trips} เต็มหรือปิดรอบแล้ว เลือกวันอื่นได้ในคู่มือจุดหมาย', names(full)), tripsAt(shop.city)],
            missed.length && [held ? T('กันรถไว้แล้ว แต่จองทริป {trips} ไม่สำเร็จ จองใหม่ได้จากคู่มือจุดหมาย', names(missed)) : T('จองรถแล้ว แต่จองทริป {trips} ไม่สำเร็จ จองใหม่ได้จากคู่มือจุดหมาย', names(missed)), tripsAt(shop.city)]].filter(Boolean);
          if (notes.length) noteOn(to, notes);
          draft = null;
          app.go(unpaid(b) ? to : `${to}?new=1`);   // the bikes are held: pay the booking fee next
        } catch (err) {
          if (!mounted) return;
          done.disabled = false; done.classList.remove('gk-is-busy');
          if (err.code === 'unsure') { noteBy(done, T('ยังไม่แน่ใจว่าจองสำเร็จหรือยัง ดูที่การจองของฉันก่อนกดจองอีกครั้ง'), MY_BOOKINGS()); return; }
          /* the shop's price, the fee's terms or who is signed in changed since the page showed it: nothing is booked, the new
             price is drawn in place and confirmed again */
          if (err.code === 'price_changed') {
            draft.moved = { old: seen.payTotal, now: err.body.payTotal / 100 };
            store.forgetPrices();
            await store.loadAvail(s).catch(() => {});
            if (!mounted) return;
            show(3); stepEl.querySelector('#cn-moved')?.focus({ preventScroll: true });
            return;
          }
          if (err.code === 'booking_payment_pending' && err.body?.ref) { app.go(`booking-payment/${err.body.ref}`); return; }
          if (err.code === 'past_time') { M.shake(done); say(T('เวลารับรถวันนี้ผ่านไปแล้ว เลือกเวลาที่ช้ากว่านี้ หรือรับรถวันอื่น'), { warn: true, duration: 8000 }); return; }
          if (err.code === 'shop_closed' || err.code === 'outside_hours') { M.shake(done); say(closedText(err.body || err), { warn: true, duration: 8000 }); return; }
          if (err.code === 'too_many_open_bookings') { M.shake(done); say(T('คุณมีการจองที่ยังไม่รับรถ {n} รายการแล้ว รับรถหรือยกเลิกรายการเดิมก่อนจองเพิ่ม', { n: err.body?.open ?? '' }), { warn: true, duration: 8000 }); return; }
          if (err.code === 'too_many_open_bikes') { M.shake(done); say(T('จองรถค้างไว้ได้รวมไม่เกิน {n} คัน ให้เพื่อนจองคันที่เหลือจากบัญชีของตัวเองได้', { n: err.body?.max ?? '' }), { warn: true, duration: 8000 }); return; }
          if (err.code === 'too_many_open_bikes_at_shop') { M.shake(done); say(T('จองร้านเดียวกันได้ไม่เกิน {n} คันในช่วงวันเดียวกัน ให้เพื่อนจองคันที่เหลือจากบัญชีของตัวเองได้', { n: err.body?.max ?? '' }), { warn: true, duration: 8000 }); return; }
          if (err.code === 'too_many_bookings') { M.shake(done); say(T('วันนี้จองให้อีเมลอื่นหลายครั้งแล้ว ใช้อีเมลของบัญชีนี้ หรือลองใหม่พรุ่งนี้'), { warn: true, duration: 8000 }); return; }
          if (err.code === 'customer_blocked') { M.shake(done); say(T('บัญชีนี้จองใหม่ไม่ได้ในตอนนี้ ติดต่อทีมงาน {brand} ทางอีเมลที่ได้รับจากเราเพื่อสอบถาม'), { warn: true, duration: 8000 }); return; }
          if (err.code === 'tax_invoice_unavailable') { M.shake(taxRow); setTax(null); say(T('ตอนนี้ขอใบกำกับภาษีจากร้านนี้ผ่านเว็บไม่ได้ เอาคำขอออกแล้ว กดจองอีกครั้งได้เลย'), { warn: true, duration: 8000 }); return; }
          if (err.code === 'invalid' && err.body?.issues?.some((i) => i.path.startsWith('taxInvoice'))) { askTax(err.body.issues.filter((i) => i.path.startsWith('taxInvoice'))); say(T('ข้อมูลใบกำกับภาษีบางช่องไม่ถูกต้อง แก้แล้วกดจองอีกครั้ง'), { warn: true }); return; }
          /* the place to bring the bike to, said at its own field, not as if the rider's details were wrong (bug ลค-05) */
          if (err.code === 'invalid' && err.body?.issues?.some((i) => /^(deliveryAddress|package\.pickupAddress)/.test(i.path))) {
            show(2); const f = stepEl.querySelector('[name="stay"]'); f.scrollIntoView({ block: 'center' }); f.focus({ preventScroll: true }); M.shake(f);
            say(T('ชื่อที่พักยาวเกินไป ใส่ได้ไม่เกิน {n} ตัวอักษร', { n: STAY_MAX }), { warn: true }); return;
          }
          if (err.code === 'sold') { toast(T(err.late ? '{model} ยังไม่กลับมาถึงร้าน เลือกรถใหม่อีกครั้ง' : '{model} เพิ่งถูกจองไป เลือกรถใหม่อีกครั้ง', { model: MODELS[err.model]?.name ?? T('รถที่เลือก') }), { warn: true }); app.go(`search/${shop.id}`); }
          else if (TRIP_FULL.has(err.code)) {
            M.shake(done); say(T('ทริปของแพ็กเกจเต็มหรือปิดรอบแล้ว ยังไม่มีการจองใดเกิดขึ้น เลือกรอบใหม่ในแพ็กเกจ หรือกด "ไม่ใช้แพ็กเกจ" เพื่อจองแค่รถ'), { warn: true, duration: 8000 });
          }
          else if (['package_trip_gone', 'unknown_package'].includes(err.code)) { M.shake(done); say(T('แพ็กเกจนี้ไม่ได้ขายแล้ว ยังไม่มีการจองใดเกิดขึ้น กด "ไม่ใช้แพ็กเกจ" เพื่อจองแค่รถ'), { warn: true, duration: 8000 }); }
          else { M.shake(done); say(err.code === 'invalid' ? T('ข้อมูลผู้ขับขี่ไม่ครบหรือไม่ถูกต้อง ตรวจอีกครั้ง') : errorText(err) || T('จองไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        }
      });
    };

    show(draft.step);
    const offWords = bindPriceWords(moneyEl);
    moneyEl.addEventListener('click', (e) => { if (e.target.closest('[data-reprice]')) { asked = ''; paintMoney(); } });
    return () => { mounted = false; hush?.(); form?.destroy?.(); pay?.destroy?.(); offWords(); };
  },
};
