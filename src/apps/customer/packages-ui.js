/* แพ็กเกจรถ + ทริป on the traveller's site (src/tours.js packagesOf, 0026_packages.sql): the cards and the panel a
   package opens in (option A: one panel, read top to bottom; the kit's drawer, a sheet on a phone). The panel picks the
   rental days (at least the package's), the bike's price plan, the trip's day within those days, its departure and the
   party, and shows the price with the discount as it changes. "จองแพ็กเกจ" opens the bike booking with all of it filled in
   (book.js reads packagePick): the bikes and the trip are booked there in one go, the discount off the rent. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { MODELS, PLANS, specLine, modelPhoto, rentalDays, iso, addDays, cityOf } from '../../data/catalog.js';
import { baht, icon, esc, dShort, daysText, planWord, rateText, LOCALE } from '../../ui.js';
import { T, LANG } from '../../i18n.js';
import { packagesOf, packageFrom, packageOff, daysOfTour, priceOf, runsOn, setPackagePick, today, TOUR_LIMITS } from '../../tours.js';
import { tx, catName, pickupField } from './tours-ui.js';
import { feeLabel, savedWords } from './price-words.js';
import { inDays } from '../../pay-words.js';

export const bikeName = (p) => MODELS[p.model]?.name || p.modelName || p.model;
export const packageTitle = (p) => (p.title ? tx(p.title) : `${bikeName(p)} + ${tx(p.trip.title)}`);
export const offText = (o) => (o.type === 'baht' ? T('ลด {amount}', { amount: baht(o.value) }) : T('ลด {n}%', { n: o.value }));
const perWord = (t) => (t.pricing === 'group' ? T('กลุ่ม') : T('คน'));
const DOW = () => [T('อา.'), T('จ.'), T('อ.'), T('พ.'), T('พฤ.'), T('ศ.'), T('ส.')];
const MON = (d) => new Intl.DateTimeFormat(LANG === 'th' ? 'th-TH' : 'en-GB', { month: 'short' }).format(new Date(`${d}T00:00:00`));
const nextDay = (d) => iso(addDays(d, 1));

/** a package as a card (listingCard): the trip's photo and the bike's, the price at its minimum after the discount */
export const packageCard = (p) => {
  const f = packageFrom(p);
  return C.listingCard({
    id: `pk-${p.id}`, href: `#/search/${p.shopId}`, title: packageTitle(p),
    photos: [{ src: p.trip.photos[0], alt: '' }],
    price: f.price, unit: T('{n} วัน + ทริป 1 {per}', { n: p.minDays, per: perWord(p.trip) }), format: baht, rating: null, ratio: '4/3',
    location: `${T('เช่าอย่างน้อย {n} วัน', { n: p.minDays })} · ${esc(tx(p.shop.name))}`,
    badges: [{ text: offText(p.off), icon: 'tag', tone: 'accent' }, { text: T('ปกติ {amount}', { amount: baht(f.full) }) }],
    attrs: `data-package="${esc(p.id)}" data-pshop="${esc(p.shopId)}"`,
  });
};

/** packages of a destination or a shop as a list with a heading (the shop page) → binds itself; nothing when there are none */
export function mountPackageList(host, { city, shop, title, sub } = {}) {
  let alive = true, list = [];
  host.addEventListener('click', (e) => {
    const a = e.target.closest('[data-package]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    if (e.target.closest('.gk-lst__save, .gk-lst__nav, .gk-lst__dots')) return;
    e.preventDefault();
    const p = list.find((x) => x.id === a.dataset.package && x.shopId === a.dataset.pshop);
    if (p) openPackage(p, { anchor: a });
  });
  packagesOf({ city, shop }).then((l) => {
    if (!alive || !l.length) return;
    list = l;
    host.innerHTML = `<div class="cn-tours__head"><h2 class="cn-h2">${title || T('แพ็กเกจรถ + ทริป')}</h2><p class="cn-lead">${sub || T('เช่ารถและจองทริปกับร้านเดียวกัน ร้านลดให้เมื่อจองพร้อมกัน')}</p></div>
      <div class="cn-tgrid">${l.map(packageCard).join('')}</div>`;
    host.hidden = false;
  }).catch(() => {});
  return () => { alive = false; };
}

/* ---------- the panel (option A) ---------- */
/** open a package: the rental days, the price plan, the trip's day and party, the price; "จองแพ็กเกจ" opens the booking */
export function openPackage(p, { anchor } = {}) {
  const shop = store.shop(p.shopId), m = MODELS[p.model], t = p.trip, s0 = store.search();
  if (!shop || !m) { toast(T('เปิดแพ็กเกจนี้ไม่ได้ ลองอีกครั้ง'), { warn: true }); return null; }
  /* the rental: the dates already searched when they are long enough and in the future, else from tomorrow */
  const fromSearch = s0.from > today() && rentalDays(s0.from, s0.to, s0.pick, s0.drop) >= p.minDays && s0.city === shop.city;
  const st = {
    from: fromSearch ? s0.from : iso(addDays(today(), 1)), to: fromSearch ? s0.to : iso(addDays(today(), 1 + p.minDays)),
    pick: s0.pick || '10:00', drop: s0.drop || '10:00', plan: shop.plans.includes('flex') ? 'flex' : shop.plans[0],
    day: null, dep: null, adults: 2, children: 0, seats: {}, busy: false,
  };
  const search = () => ({ city: shop.city, from: st.from, to: st.to, pick: st.pick, drop: st.drop });
  const days = () => rentalDays(st.from, st.to, st.pick, st.drop);
  const longEnough = () => days() >= p.minDays;
  const span = () => { const out = []; for (let d = st.from; d <= st.to && out.length < 31; d = nextDay(d)) if (d >= today()) out.push(d); return out; };
  const bike = () => (store.availReady(search()) ? store.avail(shop, search()).find((a) => a.model?.id === p.model) || null : undefined);
  const planOf = (b) => b?.plans.find((x) => x.id === st.plan) || null;
  const tripTotal = () => priceOf(t, st.adults, t.pricing === 'group' ? 0 : st.children);
  const left = () => st.seats[st.day]?.find((x) => x.departureId === st.dep)?.left ?? 99;
  const money = () => {
    const b = bike(), q = planOf(b);
    if (!q || st.half) return null;   // half: the return day is still to be picked, so there is no price yet
    const rent = q.total, trip = tripTotal(), off = longEnough() ? packageOff(p.off, rent, trip) : 0;
    /* the booking fee is on the rent less the discount: the server's word once the days and the party are known */
    const ask = { shopId: shop.id, search: search(), lines: [{ model: p.model, plan: st.plan, qty: 1 }], addons: [],
      ...(off && { package: { id: p.id, uuid: p.uuid, adults: st.adults, children: t.pricing === 'group' ? 0 : st.children, off } }) };
    const pay = store.payQuote(ask);
    if (!pay) wantQuote(ask);
    return { rent, perDay: q.perDay, trip, off, pay, full: q.payTotal + trip, total: rent + trip - off + (pay?.fee || 0) };
  };
  let wantQuote = () => {};   // set once the panel is open

  const bikeRow = `<div class="cn-pk__item"><img src="${modelPhoto(m, shop)}" alt=""><span><b>${esc(m.name)}</b><small>${esc(specLine(m))}</small></span>${C.tag(T('เช่าอย่างน้อย {n} วัน', { n: p.minDays }), 'accent')}</div>`;
  const tripRow = `<div class="cn-pk__item"><img src="${esc(t.photos[0])}" alt=""><span><b>${esc(tx(t.title))}</b><small>${esc(catName(t.category))} · ${[...new Set(t.departures.map((d) => d.start))].join(', ')}${t.pickup ? ` · ${T('รับจากที่พัก')}` : ''}</small></span></div>`;
  const lenHTML = () => (longEnough()
    ? `<p class="cn-pk__hint is-good">${icon('check')}${T('{days} ครบขั้นต่ำของแพ็กเกจ', { days: daysText(days()) })}</p>`
    : `<p class="cn-pk__hint is-warn">${icon('alert')}${T('แพ็กเกจนี้เช่าอย่างน้อย {n} วัน ตอนนี้ {days}', { n: p.minDays, days: daysText(days()) })}</p>`);
  const one = !store.manyPlans();   // one kind of price is sold: it has no name of its own
  const plansHTML = () => {
    if (st.half) return `<p class="cn-muted cn-small">${T('เลือกวันคืนรถก่อน แล้วราคาจะขึ้นที่นี่')}</p>`;
    const b = bike();
    if (b === undefined) return `<p class="cn-loading">${T('กำลังตรวจรถว่าง…')}</p>`;
    if (!b || b.left < 1) return `<p class="cn-pk__hint is-warn">${icon('alert')}${T('{model} ไม่ว่างในวันที่เลือก ลองวันอื่น', { model: esc(m.name) })}</p>`;
    return `<div class="cn-pk__plans">${b.plans.map((q) => `<label class="cn-pk__plan${q.id === st.plan ? ' is-on' : ''}"><input type="radio" name="pkplan" value="${q.id}" ${q.id === st.plan ? 'checked' : ''}>
      <span><b>${one && q.id === 'flex' ? daysText(days()) : PLANS[q.id]?.name || q.id}</b><small>${q.id === 'nonref' ? T('จ่ายตอนจอง ยกเลิกแล้วไม่คืนเงิน') : q.id === 'full' ? T('ประกันเต็มรูปแบบ ยกเลิกฟรีตามเงื่อนไขร้าน') : T('ยกเลิกฟรีตามเงื่อนไขร้าน จ่ายที่ร้าน')}</small></span>
      <b>${baht(q.total)}</b></label>`).join('')}</div>`;
  };
  const dayStrip = () => (st.half ? `<p class="cn-muted cn-small">${T('เลือกวันคืนรถก่อน แล้วเลือกวันทริป')}</p>` : `<div class="cn-tp__days" role="listbox" aria-label="${T('เลือกวันทริป')}">${span().map((d) => {
    const runs = t.departures.some((x) => runsOn(x, d)), slots = st.seats[d], open = slots?.some((x) => !x.closed && x.left > 0), off = !runs || (slots && !open);
    return `<button type="button" role="option" class="cn-tp__day is-rent${d === st.day ? ' is-on' : ''}${off ? ' is-off' : ''}" data-day="${d}" aria-selected="${d === st.day}" ${off ? 'disabled' : ''}>
      <small>${DOW()[new Date(`${d}T00:00:00`).getDay()]}</small><b>${Number(d.slice(8))}</b><small>${MON(d)}</small></button>`; }).join('')}</div>`);
  const rounds = () => {
    if (st.half) return `<p class="cn-muted cn-small">–</p>`;
    if (!span().some((d) => t.departures.some((x) => runsOn(x, d)))) return `<p class="cn-pk__hint is-warn">${icon('alert')}${T('ทริปนี้ไม่มีรอบในวันที่เช่ารถ เลือกวันเช่าใหม่')}</p>`;
    if (!st.day) return `<p class="cn-muted cn-small">${T('เลือกวันก่อน แล้วเลือกรอบ')}</p>`;
    const slots = st.seats[st.day];
    if (!slots) return `<p class="cn-loading">${T('กำลังดูที่ว่าง…')}</p>`;
    return slots.map((x) => {
      const d = t.departures.find((y) => y.id === x.departureId), off = x.closed || x.left <= 0;
      return `<button type="button" class="cn-tp__round${x.departureId === st.dep ? ' is-on' : ''}" data-dep="${x.departureId}" ${off ? 'disabled' : ''}>
        <span><b>${d.start}${d.end ? `–${d.end}` : ''}</b>${tx(d.label) ? ` · ${esc(tx(d.label))}` : ''}</span>
        <span class="cn-muted">${x.closed ? T('ปิดรอบนี้') : x.left <= 0 ? T('เต็มแล้ว') : t.pricing === 'group' ? T('ว่าง {n} ลำ', { n: x.left }) : T('เหลือ {n} ที่', { n: x.left })}</span></button>`;
    }).join('');
  };
  const qty = () => (t.pricing === 'group'
    ? `<div><span><b>${T('จำนวนคน')}</b><small>${T('{price} ต่อกลุ่ม ไม่เกิน {n} คน', { price: baht(t.adult), n: t.groupMax })}</small></span><div data-q="adults">${C.qtyBtn({ value: Math.min(st.adults, t.groupMax), min: 1, max: t.groupMax, variant: 'soft', words: { label: T('จำนวนคน') } })}</div></div>`
    : `<div><span><b>${T('ผู้ใหญ่')}</b><small>${T('{price} ต่อคน', { price: baht(t.adult) })}</small></span><div data-q="adults">${C.qtyBtn({ value: st.adults, min: 1, max: Math.max(1, Math.min(20, left() - st.children)), variant: 'soft', words: { label: T('ผู้ใหญ่') } })}</div></div>
      ${t.child != null ? `<div><span><b>${T('เด็ก {a}–{b} ปี', { a: t.childAges[0], b: t.childAges[1] })}</b><small>${T('{price} ต่อคน', { price: baht(t.child) })}</small></span><div data-q="children">${C.qtyBtn({ value: st.children, min: 0, max: Math.max(0, Math.min(20, left() - st.adults)), variant: 'soft', words: { label: T('เด็ก') } })}</div></div>` : ''}`);
  const sumHTML = () => {
    const x = money();
    if (!x) return `<p class="cn-muted cn-small">${one ? T('เลือกวันเช่า แล้วราคาจะขึ้นที่นี่') : T('เลือกวันเช่าและแพ็กเกจราคารถ แล้วราคาจะขึ้นที่นี่')}</p>`;
    const dep = t.departures.find((d) => d.id === st.dep);
    return `<dl class="cn-pk__sum">
      <div><dt>${esc(m.name)}${planWord(st.plan) ? ` · ${planWord(st.plan)}` : ''}<small>${rateText(x.perDay, days(), x.rent)} (${dShort(st.from)} – ${dShort(st.to)})</small></dt><dd>${baht(x.rent)}</dd></div>
      <div><dt>${esc(tx(t.title))}<small>${st.day ? `${dShort(st.day)}${dep ? ` · ${dep.start}` : ''} · ` : ''}${t.pricing === 'group' ? T('เหมา {n} คน', { n: st.adults }) : `${T('ผู้ใหญ่ {n}', { n: st.adults })}${st.children ? ` · ${T('เด็ก {n}', { n: st.children })}` : ''}`}</small></dt><dd>${baht(x.trip)}</dd></div>
      ${x.off ? `<div class="is-off"><dt>${T('ส่วนลดแพ็กเกจ')}<small>${T('{shop} ลดให้ หักจากค่าเช่ารถ', { shop: esc(tx(p.shop.name)) })}</small></dt><dd>−${baht(x.off)}</dd></div>`
        : `<div class="is-warn"><dt>${T('ส่วนลดแพ็กเกจ')}<small>${T('ได้เมื่อเช่าอย่างน้อย {n} วัน', { n: p.minDays })}</small></dt><dd>${baht(0)}</dd></div>`}</dl>
      ${x.pay ? `<dl class="cn-pk__sum"><div><dt>${feeLabel()}${x.pay.feeSaved ? `<small>${savedWords(x.pay.feeSaved)}</small>` : ''}</dt><dd>${baht(x.pay.fee)}</dd></div></dl>` : ''}
      <div class="cn-pk__total"><span><b>${T('รวมทั้งแพ็กเกจ')}</b><small>${T('ค่าเช่ารถ {rent} จ่ายที่ร้าน · ทริป {trip} จ่ายผู้จัดวันเดินทาง', { rent: baht(x.rent - x.off), trip: baht(x.trip) })}</small></span><b>${x.pay ? baht(x.total) : `<small>${T('กำลังคิดราคา…')}</small>`}</b></div>`;
  };
  const footHTML = () => { const x = money(); return `${x?.pay ? `<span class="cn-pk__price">${x.off ? `<s>${baht(x.full)}</s>` : ''}<b>${baht(x.total)}</b></span>` : '<span></span>'}${C.btn(T('จองแพ็กเกจ'), { variant: 'primary', icon: 'arrowR', attrs: 'data-go' })}`; };
  const sec = (title, inner, attrs = '') => `<section class="cn-pk__sec" ${attrs}><h3 class="cn-pk__h">${title}</h3>${inner}</section>`;

  const body = `<div class="cn-pk">
    <div class="cn-tp__photos">${[t.photos[0], modelPhoto(m, shop), t.photos[1]].filter(Boolean).slice(0, 3).map((src, i) => `<img src="${esc(src)}" alt="" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>
    <div class="cn-pk__in">
      <div class="cn-tp__tags">${C.tag(offText(p.off), 'accent')}${C.tag(T('{shop} · {city}', { shop: tx(p.shop.name), city: cityOf(shop.city)?.name || '' }), '')}</div>
      <p class="cn-pk__lead">${T('เช่า {model} กับ {shop} อย่างน้อย {n} วัน แล้วไปทริปของร้านในวันที่เช่ารถอยู่ จองพร้อมกันครั้งเดียว ร้านลดให้เมื่อจองพร้อมกัน', { model: esc(m.name), shop: esc(tx(p.shop.name)), n: p.minDays })}</p>
      ${sec(T('รถในแพ็กเกจ'), bikeRow)}
      ${sec(T('วันรับรถ – คืนรถ'), `<div class="cn-pk__cal" data-cal></div><div data-len>${lenHTML()}</div><p class="cn-muted cn-small">${T('รับรถ {pick} น. · คืนรถ {drop} น. เปลี่ยนเวลาได้ในขั้นตอนจอง', { pick: st.pick, drop: st.drop })}</p>`)}
      ${sec(one ? T('ค่าเช่ารถ') : T('แพ็กเกจราคารถ'), `<div data-plans>${plansHTML()}</div>`)}
      ${sec(T('ทริปในแพ็กเกจ'), `${tripRow}<div><small class="cn-muted">${T('วันทริป (ในวันที่เช่ารถ)')}</small><div data-days>${dayStrip()}</div></div>
        <div><small class="cn-muted">${T('รอบ')}</small><div class="cn-tp__rounds" data-rounds>${rounds()}</div></div>
        <div class="cn-tp__qty" data-qtys>${qty()}</div>${t.pickup ? `<div class="cn-tp__form">${pickupField(t)}</div>` : ''}`)}
      ${sec(T('สรุปราคา'), `<div data-sum>${sumHTML()}</div>`)}
      <ul class="cn-tp__pay"><li>${icon('check')}${T('รถและทริปจองพร้อมกัน ถ้าทริปเต็มระหว่างจอง จะไม่มีการจองใดเกิดขึ้น')}</li>
        <li>${icon('check')}${T('ยกเลิกทริปภายหลัง ส่วนลดแพ็กเกจหายไป ค่าเช่ารถกลับเป็นราคาปกติ')}</li>
        <li>${icon('check')}${t.cancelHours ? inDays(T('ทริปยกเลิกฟรีก่อนออกเดินทาง {n} ชม.', { n: t.cancelHours })) : T('ทริปยกเลิกฟรีได้จนถึงเวลาออกเดินทาง')}</li></ul>
    </div></div>`;

  return drawer({
    title: packageTitle(p), sub: T('แพ็กเกจรถ + ทริป · {shop}', { shop: tx(p.shop.name) }), anchor, body: C.raw(body),
    foot: C.raw(`<div class="cn-tp__foot cn-pk__foot" data-foot>${footHTML()}</div>`),
    onMount: (box, close) => {
      let qs = [], dp = null, seq = 0, seatRun = 0;
      const $ = (sel) => box.querySelector(sel);
      const ready = () => {
        const go = $('[data-go]'), b = bike();
        go.disabled = !(!st.half && longEnough() && b && b.left > 0 && planOf(b) && span().includes(st.day) && st.seats[st.day]?.some((x) => x.departureId === st.dep && !x.closed && x.left > 0) && st.adults >= 1);
      };
      let asking = '';
      wantQuote = (ask) => {
        const k = JSON.stringify(ask); if (k === asking) return;
        asking = k;
        store.loadPayQuote(ask).then(() => { if (box.isConnected && asking === k) paintMoney(); }, () => { if (asking === k) asking = ''; });
      };
      const paintMoney = () => { $('[data-sum]').innerHTML = sumHTML(); $('[data-foot]').innerHTML = footHTML(); bindGo(); ready(); };
      const paintQty = () => {
        qs.forEach((q) => q?.destroy?.());
        $('[data-qtys]').innerHTML = qty();
        qs = [...box.querySelectorAll('[data-q]')].map((el) => C.qtyButton(el.querySelector('.gk-qty'), { onChange: (n) => { st[el.dataset.q] = n; paintMoney(); } }));
      };
      const paintTrip = () => { $('[data-days]').innerHTML = dayStrip(); $('[data-rounds]').innerHTML = rounds(); paintQty(); };
      /* the bike: free on these days, and its plans' prices (on the API: one call for every shop, then from memory) */
      const loadBike = async () => {
        const mine = ++seq;   // every change of days counts it on, the return still to be picked too
        $('[data-plans]').innerHTML = plansHTML();
        if (!store.availReady(search())) {
          try { await store.loadAvail(search()); } catch { if (mine === seq) $('[data-plans]').innerHTML = `<p class="cn-pk__hint is-warn">${icon('alert')}${T('ตรวจรถว่างไม่สำเร็จ ลองอีกครั้ง')}</p>`; return; }
        }
        if (mine !== seq || !box.isConnected) return;
        const b = bike();
        if (b && !b.plans.some((q) => q.id === st.plan)) st.plan = b.plans[0]?.id;
        $('[data-plans]').innerHTML = plansHTML(); paintMoney();
      };
      /* the trip: seats left on the rental days that are not over */
      const loadSeats = async () => {
        const run = ++seatRun, d = span(); if (!d.length) { paintTrip(); paintMoney(); return; }
        try { const got = await daysOfTour(t, d[0], d[d.length - 1]); if (run !== seatRun) return; for (const x of d) st.seats[x] = got[x] || []; }   // the days changed since: only the last answer counts
        catch { if (run !== seatRun) return; toast(T('ดูที่ว่างไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        if (!box.isConnected) return;
        if (!st.day || !d.includes(st.day)) st.day = d.find((x) => st.seats[x]?.some((y) => !y.closed && y.left > 0)) || null;
        if (st.day && !st.seats[st.day]?.some((y) => y.departureId === st.dep && !y.closed && y.left > 0)) st.dep = st.seats[st.day]?.find((y) => !y.closed && y.left > 0)?.departureId || null;
        paintTrip(); paintMoney();
      };
      const changed = () => { $('[data-len]').innerHTML = lenHTML(); st.seats = {}; if (!span().includes(st.day)) st.day = st.dep = null; paintTrip(); paintMoney(); loadBike(); loadSeats(); };
      dp = C.dateRange($('[data-cal]'), { months: 1, min: today(), max: iso(addDays(today(), TOUR_LIMITS.ahead)), count: 'nights', locale: LOCALE,
        onChange: (r) => {
          const was = st.half; st.half = !(r?.start && r.end);
          if (st.half) { seq++; seatRun++; $('[data-len]').innerHTML = `<p class="cn-pk__hint is-warn">${icon('alert')}${r?.start ? T('เลือกวันคืนรถ') : T('เลือกวันรับรถ แล้วเลือกวันคืนรถ')}</p>`; $('[data-plans]').innerHTML = plansHTML(); paintTrip(); paintMoney(); return; }
          if (was || r.start !== st.from || r.end !== st.to) { st.from = r.start; st.to = r.end; changed(); }
        } });
      dp?.set?.({ start: st.from, end: st.to });
      box.addEventListener('change', (e) => {
        if (e.target.name !== 'pkplan') return;
        st.plan = e.target.value;
        box.querySelectorAll('.cn-pk__plan').forEach((l) => l.classList.toggle('is-on', l.querySelector('input').checked));
        paintMoney();
      });
      box.addEventListener('click', (e) => {
        const d = e.target.closest('[data-day]');
        if (d && !d.disabled) { st.day = d.dataset.day; st.dep = st.seats[st.day]?.find((x) => !x.closed && x.left > 0)?.departureId || null; paintTrip(); paintMoney(); return; }
        const r = e.target.closest('[data-dep]');
        if (r && !r.disabled) { st.dep = r.dataset.dep; $('[data-rounds]').innerHTML = rounds(); paintQty(); paintMoney(); }
      });
      function bindGo() {
        $('[data-go]').addEventListener('click', () => {
          const x = money(), dep = t.departures.find((d) => d.id === st.dep);
          if (!x || !dep) return;
          if (t.pricing === 'person' && st.adults + st.children > left()) { toast(T('รอบนี้เหลือ {n} ที่', { n: left() }), { warn: true }); return; }
          /* the booking page reads these: the dates, the bike in the cart, the package with the trip picked */
          store.setSearch(search());
          store.setCart({ shopId: shop.id, lines: [{ model: p.model, plan: st.plan, qty: 1 }] });
          setPackagePick({ pkg: p, departureId: st.dep, day: st.day, start: dep.start, end: dep.end, label: dep.label, adults: st.adults,
            children: t.pricing === 'group' ? 0 : st.children, tripTotal: tripTotal(), ...(t.pickup && { pickup: $('[name="pickup"]').value.trim() }) });
          close();
          location.hash = `#/search/${shop.id}/book`;
        });
      }
      paintQty(); bindGo(); ready(); loadBike(); loadSeats();
      return () => { qs.forEach((q) => q?.destroy?.()); dp?.destroy?.(); };
    },
  });
}
