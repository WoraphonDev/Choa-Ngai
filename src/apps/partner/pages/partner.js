/* จัดการร้าน — the shop's side of the marketplace (the "extranet"): today's handovers and income, the bike calendar,
   and prices / units / stop-sell per model. Changes made here show at once in what travellers can book. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { switchKnob } from '@gecko-ui-kit/motion';
import { MODELS, specLine, modelPhoto, iso, addDays, today, diffDays } from '../../../data/catalog.js';
import { store, MY_SHOP, riderName } from '../../../store.js';
import { loginGate } from '../../../login.js';
import { baht, bahtSatang, bahtSum, icon, esc, dDM, dShort, daysText, bikesText, BRAND, LOCALE } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { pushRate, CHANNEL } from '../../../api/pms.js';
import { api, quiet } from '../../../remote.js';
import pms from './partner-pms.js';
import { inbox, promote } from './partner-more.js';
import reviews from './partner-reviews.js';
import questions from './partner-questions.js';
import bookingPage from './partner-booking.js';
import bookingsPage from './partner-bookings.js';
import { bikesPane } from './partner-bikes.js';
import { ratesPane } from './partner-rates.js';
import { dealsStrip, mountDeals, tiersText } from './partner-longstay.js';
import { settleOverbooking } from '../../../api/pms.js';
import { confirm } from '@gecko-ui-kit/overlays';
/* prices, bike counts and cancelling an overbooking are the owner's or a manager's (the API says owner_only to staff) */
const mayEdit = () => !store.remote || ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
import { lineSaves } from '../line-saves.js';
import { charged, openCalc, priceBar, rate, rateAgain, splitHTML } from './partner-share.js';
import { COMMISSION } from '../../../config.js';
import { errorText } from '../../../error-words.js';
import { linkTo } from '../../shell.js';
import { noAnswer } from '../../../shop-live.js';
import { thaiClock, thaiDay } from '../../../thai-time.js';
import { vatDue } from '../../../shop-share.js';
import { lateBookings, lateWalkIns, mountWalkIns, openLinked, openWalkIn, walkInBars, walkInButton, walkInLegend, walkInsHTML, walkInsKey } from '../walk-ins.js';

const shop = () => store.shop(MY_SHOP);

/* a price, a count, the switch: what is said once the server has answered, on whichever page they are by then */
const lineNow = (model) => { const l = shop()?.fleet.find((x) => x.model === model); return l && { price: l.price, units: l.units, closed: !!l.closed }; };
const saves = lineSaves({ now: lineNow, send: (model, patch) => store.patchLine(model, patch), read: () => store.readLines(),
  tell: ({ model, field, value, ok, error }) => {
    const name = MODELS[model]?.name ?? model;
    if (ok) {
      if (field === 'price') toast(T('ตั้งราคา {model} เป็น {price}/วัน แล้ว', { model: name, price: baht(value) }), { icon: 'tag' });
      if (field === 'closed') toast(value ? T('ปิดการขาย {model} ชั่วคราว', { model: name }) : T('เปิดขาย {model} แล้ว', { model: name }), { icon: value ? 'pause' : 'check' });
      return;
    }
    if (quiet(error)) return;
    const why = noAnswer(error) ? T('เน็ตหลุดหรือเซิร์ฟเวอร์ไม่ตอบ ลองอีกครั้ง') : errorText(error) || T('ลองอีกครั้ง'), at = lineNow(model);
    toast(`${field === 'closed' ? (at?.closed ? T('ยังไม่ได้บันทึก {model} ยังปิดการขายอยู่', { model: name }) : T('ยังไม่ได้บันทึก {model} ยังเปิดขายอยู่', { model: name }))
      : field === 'price' ? T('ยังไม่ได้บันทึกราคา {model} ยังเป็น {price}/วัน', { model: name, price: baht(at?.price ?? 0) }) : T('ยังไม่ได้บันทึกจำนวน {model} ยังเป็น {bikes}', { model: name, bikes: bikesText(at?.units ?? 0) })} · ${why}`, { warn: true });
  } });

const PLATE = ['1กท', '2ขจ', '3คน', '4งย', '5จม', '6ฉพ'];
const rowId = (model, unit) => `${model}#${unit}`;

/** Every reservation of the shop as calendar bars: one bar a bike, on the bike it was given (the demo's samples say
    which, store.js SHOP_SAMPLES), else on the last bikes of that model */
function reservations() {
  const s = shop(), out = [];
  store.shopBookings().filter((b) => b.status !== 'cancelled' && b.status !== 'noshow').forEach((b) => b.lines.forEach((l) => {
    const units = s.fleet.find((f) => f.model === l.model)?.units || 0;
    /* brought back early: free again from that day on (0114), so its bar ends there, and one back on its first day has none */
    const back = b.status === 'done' && b.returnedAt ? thaiDay(b.returnedAt) : b.to, end = back < b.to ? back : b.to;
    if (end <= b.from) return;
    for (let k = 0; k < l.qty; k++) out.push({ id: `${b.id}-${l.model}-${k}`, row: rowId(l.model, b.unit && l.qty === 1 ? b.unit : Math.max(1, units - k)), model: l.model, guest: riderName(b), start: b.from, end, days: b.days, src: 'ota', total: l.total / l.qty, status: b.status === 'done' ? 'done' : b.status === 'riding' ? 'out' : 'booked', own: true, booking: b.id });
  }));
  return out;
}
const SRC = { ota: [BRAND, 'accent'], walkin: [T('หน้าร้าน·walkin'), 'plain'] };
/** time left until a deadline: "1 ชม. 20 นาที" */
const leftText = (t) => { const m = Math.max(0, Math.round((new Date(t) - Date.now()) / 60e3)); return m >= 60 ? (m % 60 ? T('{h} ชม. {m} นาที', { h: Math.floor(m / 60), m: m % 60 }) : T('{h} ชม.', { h: Math.floor(m / 60) })) : T('{m} นาที', { m }); };
/* a row of /partner/overview (รับรถวันนี้ คืนรถวันนี้ กำลังจะถึง) the way resRow draws one: the server counts every booking,
   not only the ones the page has loaded (SYSTEM-CHECK ข้อ 1) */
const fromServer = (x) => ({ booking: x.refNo, model: x.model, guest: x.guest || '', days: x.rentalDays + (x.extendedDays || 0), start: x.fromDay, end: x.toDay, src: 'ota', total: Number(x.totalAmount) / 100 });
const resRow = (r, what) => `<li class="cn-pres"><img src="${MODELS[r.model] ? modelPhoto(MODELS[r.model], shop()) : ''}" alt=""><span>${r.booking ? `<a href="#/bookings/${r.booking}"><b>${esc(r.guest)}</b></a>` : `<b>${esc(r.guest)}</b>`}<small>${esc(MODELS[r.model]?.name ?? r.model)} · ${daysText(r.days)} · ${dShort(r.start)} – ${dShort(r.end)}</small></span>${C.tag(...SRC[r.src])}<b>${what}</b></li>`;

/** travellers riding now who asked for more days and wait: answered on the booking itself, before the return time as it is */
const asksHTML = (list) => (list?.length ? `<section class="cn-over" data-rise data-asks role="alert">
      <div class="cn-over__head">${icon('calendar')}<span><b>${T('ลูกค้าขอเช่าต่อ รอตอบ {n} รายการ', { n: list.length })}</b><small>${T('ถ้าไม่ตอบก่อนเวลาคืนรถเดิม คำขอหมดอายุ และลูกค้าต้องคืนรถตามเดิม')}</small></span></div>
      ${list.map((x) => `<div class="cn-over__row"><span><a href="#/bookings/${esc(x.refNo)}"><b>${esc(x.guest || T('ลูกค้า'))}</b></a><small>${T('การจอง {id}', { id: esc(x.refNo) })} · ${T('ต่ออีก {days} ถึง {day} {time} น.', { days: daysText(x.days), day: dShort(x.returnAt), time: thaiClock(x.returnAt) })}</small>
          <span class="cn-over__due">${C.tag(T('เหลือ {time}', { time: leftText(x.answerBy) }), 'warn')}<small>${T('ตอบก่อน {day} {time} น.', { day: dShort(x.answerBy), time: thaiClock(x.answerBy) })}</small></span></span>
        <span class="cn-over__acts"><a class="gk-btn gk-btn--sm gk-btn--primary" href="#/bookings/${esc(x.refNo)}">${icon('chevR')}<span>${T('ดูและตอบ')}</span></a></span></div>`).join('')}
    </section>` : '');
/** left open all day, the overview asks again each minute, and draws itself again only when who waits has changed */
function keepAsks(app) {
  let timer = 0, gone = false;
  const asking = () => store.partnerOverview()?.extensionsWaiting ?? [], key = () => JSON.stringify(asking().map((x) => [x.refNo, x.answerBy, x.days])) + walkInsKey(), was = key();
  const look = async () => {
    if (gone) return;
    clearTimeout(timer);
    if (document.visibilityState === 'visible') await Promise.all([store.syncOverview(), store.syncWalkIns()]);
    if (gone) return;
    if (key() !== was) {   // and the bookings themselves, loaded before they asked: the page a row opens has the answer buttons
      await Promise.all(asking().map((x) => store.shopBooking(x.refNo).catch(() => null)));
      if (!gone && !document.querySelector('.gk-modal')) { app.refresh(); app.refreshCounts(); return; }   // not under a form somebody is filling in
    }
    clearTimeout(timer);   // another look may have set one while this one was asking
    timer = setTimeout(look, 60_000);
  };
  document.addEventListener('visibilitychange', look);
  look();
  return () => { gone = true; clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
}

const overview = {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: shop().name, sub: rate() == null ? T('ภาพรวมร้านของคุณบน {brand}', { brand: BRAND }) : !rate() ? T('ภาพรวมร้านของคุณบน {brand} · ไม่มีค่าคอมมิชชัน', { brand: BRAND }) : T('ภาพรวมร้านของคุณบน {brand} · ค่าคอมมิชชัน {pct}% เฉพาะการจองผ่านแพลตฟอร์ม', { brand: BRAND, pct: Math.round(rate() * 100) }), actions: `${walkInButton()}<a class="gk-btn" href="${linkTo('customer', `search/${MY_SHOP}`)}">${icon('eye')}<span>${T('ดูหน้าร้านแบบลูกค้า')}</span></a>` }),
  body: () => {
    const s = shop(), t = today(), res = reservations();
    /* on the API the server counts every booking (not only the ones loaded here), by pick-up day in the last 30 days */
    const ov = store.remote ? store.partnerOverview() : null;
    const units = ov?.fleetToday?.units || s.fleet.reduce((n, l) => n + l.units, 0);
    const out = ov ? ov.fleetToday?.out ?? 0 : res.filter((r) => r.start <= t && r.end > t).length;
    const month = res.filter((r) => diffDays(r.start, t) <= 30 && r.start <= t);
    const ota = ov ? Number(ov.revenue30d) / 100 : month.filter((r) => r.src === 'ota').reduce((n, r) => n + r.total, 0);
    const walk = ov ? 0 : month.filter((r) => r.src === 'walkin').reduce((n, r) => n + r.total, 0);
    const fee = ov ? Number(ov.commission30d) / 100 : ota * (rate() ?? COMMISSION);   // the commission booked on each booking, not the rate times the total
    const nMonth = ov ? ov.bookings30d : month.length, nOta = ov ? ov.bookings30d : month.filter((r) => r.src === 'ota').length;
    const picks = ov?.pickupsToday ? ov.pickupsToday.map(fromServer) : res.filter((r) => r.start === t);
    const drops = ov?.returnsDue ? ov.returnsDue.map(fromServer) : res.filter((r) => r.end === t);   // the server's: due today, and any late
    const soon = ov?.soon ? ov.soon.map(fromServer) : res.filter((r) => r.start > t).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 5);
    const over = store.overbookings(), told = over.filter((b) => b.overbooking?.cannotSupply), pms = over.length > told.length;   // told: the shop said it has no bike and the traveller is choosing (0093)
    return `
    ${walkInsHTML()}${asksHTML(ov?.extensionsWaiting)}${over.length ? `<section class="cn-over" data-rise role="alert">
      <div class="cn-over__head">${icon('alert')}<span><b>${pms ? T('จองซ้อน {n} รายการ ต้องจัดการ', { n: over.length }) : T('จัดรถให้ไม่ได้ {n} รายการ', { n: over.length })}</b><small>${!pms ? T('แจ้งลูกค้าแล้วว่าจัดรถให้ไม่ได้ รอลูกค้าย้ายร้านหรือยกเลิก ถ้าจัดรถให้ได้แล้ว ถอนได้ก่อนลูกค้าเลือก') : T('การจองเหล่านี้ยืนยันกับลูกค้าแล้ว แต่ระบบหลังร้าน (PMS) ไม่มีรถว่างให้ หารถให้ลูกค้าแล้วกด "จัดรถทดแทนแล้ว" หรือยกเลิกและแจ้งลูกค้า ภายในเวลาที่กำหนด ถ้าเกินเวลา ลูกค้ายกเลิกฟรีหรือย้ายไปร้านอื่นได้ และทีมงานจะโทรหาร้าน')}</small></span></div>
      ${over.map((b) => `<div class="cn-over__row"><span><a href="#/bookings/${b.id}"><b>${esc(riderName(b))}</b></a><small>${T('การจอง {id}', { id: esc(b.id) })} · ${dShort(b.from)} – ${dShort(b.to)} · ${T('โทร {phone}', { phone: esc(b.guest.phone) })}</small>
          <small class="cn-over__miss">${b.overbooking?.cannotSupply ? T('เหตุผลที่แจ้ง: {reason}', { reason: esc(b.supplyReason) }) : T('ขาด: {list}', { list: (b.pmsShort || []).map((x) => `${esc(MODELS[x.model]?.name ?? x.model)} ${bikesText(x.qty)}`).join(', ') })}</small>
          ${b.overbooking ? `<span class="cn-over__due">${b.overbooking.cannotSupply ? C.tag(T('รอลูกค้าเลือก'), 'warn') : b.overbooking.late ? C.tag(T('เกินเวลาแล้ว ลูกค้ายกเลิกฟรีได้'), 'bad') : `${C.tag(T('เหลือ {time}', { time: leftText(b.overbooking.deadline) }), 'warn')}<small>${T('จัดการก่อน {day} {time} น.', { day: dShort(b.overbooking.deadline), time: thaiClock(b.overbooking.deadline) })}</small>`}</span>` : ''}</span>
        <span class="cn-over__acts">${!b.overbooking?.cannotSupply ? C.btn(T('จัดรถทดแทนแล้ว'), { size: 'sm', variant: 'primary', icon: 'check', attrs: `data-over="replaced" data-id="${b.id}"` }) : mayEdit() ? C.btn(T('จัดรถให้ได้แล้ว'), { size: 'sm', variant: 'primary', icon: 'check', attrs: `data-over="replaced" data-id="${b.id}"` }) : ''}${mayEdit() && !b.overbooking?.cannotSupply ? C.btn(T('ยกเลิกและแจ้งลูกค้า'), { size: 'sm', attrs: `data-over="cancel" data-id="${b.id}"` }) : ''}</span></div>`).join('')}
      ${mayEdit() || !pms ? '' : `<p class="cn-muted">${icon('info')} ${T('ถ้าหารถไม่ได้ แจ้งเจ้าของหรือผู้จัดการร้านให้ยกเลิกการจอง')}</p>`}
    </section>` : ''}
    <div class="cn-kpis" data-rise>
      ${C.kpi(T('รายได้ 30 วัน'), C.num(ota + walk, '฿'), T('ผ่าน {brand} {amount}', { brand: BRAND, amount: baht(ota) }))}
      ${C.kpi(T('การจอง 30 วัน'), C.num(nMonth), T('{n} รายการผ่าน {brand}', { n: esc(nOta), brand: BRAND }))}
      ${C.kpi(T('รถที่ออกวันนี้'), `${C.num(out)} <small>/ ${bikesText(units)}</small>`, T('อัตราการใช้รถ {pct}%', { pct: units ? Math.round((out / units) * 100) : 0 }))}
      ${s.reviews ? C.kpi(T('คะแนนรีวิว'), C.num(s.score, '', '', 1), T('{n} รีวิว', { n: s.reviews })) : C.kpi(T('คะแนนรีวิว'), '–', T('ยังไม่มีรีวิว'))}
    </div>
    <div class="cn-pgrid">
      ${C.card({ title: T('รายได้ 14 วันล่าสุด'), sub: T('ตามวันที่รับรถ'), body: '<div id="cn-chart" class="cn-chart"></div>' })}
      ${C.card({ title: T('ยอดที่จะได้รับ'), sub: T('30 วันล่าสุด ตามวันที่รับรถ'), body: `<dl class="cn-kv cn-kv--money"><div><dt>${T('ยอดจองผ่าน {brand}', { brand: BRAND })}</dt><dd>${bahtSum(ota)}</dd></div>${fee ? `<div><dt>${T('ค่าคอมมิชชัน')}</dt><dd>−${bahtSum(fee)}</dd></div>` : ''}<div class="is-total"><dt>${T('ร้านได้รับ')}</dt><dd>${bahtSum(ota - fee)}</dd></div>${Number(ov?.extended30d) ? `<div><dt>${T('ค่าเช่าส่วนต่อ (แยกจากยอดจอง ไม่คิดค่าคอม)')}</dt><dd>${bahtSum(Number(ov.extended30d) / 100)}</dd></div>` : ''}${store.vatDeclared() ? `<div><dt>${T('VAT ที่ร้านต้องนำส่ง')}</dt><dd>${bahtSatang(vatDue(ota, fee))}</dd></div>` : ''}</dl>
        <p class="cn-muted">${fee || rate() ? T('การจองที่ลูกค้าเลือกจ่ายที่ร้าน ร้านเก็บเงินเต็มจำนวน แล้วเราเรียกเก็บค่าคอมมิชชันปลายเดือน') : T('ร้านเก็บค่าเช่าเต็มจำนวนที่ร้าน ไม่มีค่าคอมมิชชัน')}</p>` })}
    </div>
    <div class="cn-pgrid cn-pgrid--3">
      ${C.card({ title: T('รับรถวันนี้'), right: C.badge(picks.length), body: picks.length ? `<ul class="cn-preslist">${picks.map((r) => resRow(r, T('ส่งมอบ'))).join('')}</ul>` : `<p class="cn-muted">${T('ไม่มีรายการรับรถวันนี้')}</p>` })}
      ${C.card({ title: T('คืนรถวันนี้'), right: C.badge(drops.length), body: drops.length ? `<ul class="cn-preslist">${drops.map((r) => resRow(r, T('รับคืน'))).join('')}</ul>` : `<p class="cn-muted">${T('ไม่มีรายการคืนรถวันนี้')}</p>` })}
      ${C.card({ title: T('การจองที่กำลังจะถึง'), right: `<a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/bookings">${T('ดูทั้งหมด')}</a>`, body: `<ul class="cn-preslist">${soon.map((r) => resRow(r, baht(r.total))).join('')}</ul>` })}
    </div>`;
  },
  mount(el, sub, app) {
    el.querySelectorAll('[data-over]').forEach((btn) => btn.addEventListener('click', async () => {
      const how = btn.dataset.over, id = btn.dataset.id;
      const tripDay = store.overbookings().find((x) => x.id === id)?.packageTripDay;   // a package's trip goes with its bike (0027)
      if (how === 'cancel' && !(await confirm({ title: T('ยกเลิกการจองนี้?'), body: C.raw(T('ลูกค้าจะเห็นว่าร้านยกเลิก ไม่มีค่าธรรมเนียม และร้านอาจได้รีวิวไม่ดี ควรโทรแจ้งลูกค้าก่อน')
        + (tripDay ? `<br><b>${T('ทริปในแพ็กเกจของลูกค้า วันที่ {day} จะถูกยกเลิกด้วย', { day: dShort(tripDay) })}</b>` : '')), ok: T('ยกเลิกและแจ้งลูกค้า'), cancel: T('ยังก่อน'), danger: true, anchor: btn }))) return;
      btn.disabled = true;
      try { await settleOverbooking(id, how); } catch (e) { btn.disabled = false; if (!quiet(e)) toast(e.code === 'not_overbooked' ? T('การจองนี้จัดการไปแล้ว') : e.code === 'owner_only' ? T('เฉพาะเจ้าของหรือผู้จัดการร้านยกเลิกการจองได้') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); app.refresh(); return; }
      toast(how === 'replaced' ? T('บันทึกแล้ว การจองยังเป็นของลูกค้าตามเดิม') : T('ยกเลิกการจองและแจ้งลูกค้าแล้ว'), { icon: 'check' });
      app.refresh(); app.refreshCounts();
    }));
    const t = today(), res = reservations();
    const days = Array.from({ length: 14 }, (_, i) => iso(addDays(t, i - 13)));
    const daily = store.remote ? store.partnerOverview()?.daily : null;   // the server's money of each day, over every booking
    const sum = (src) => (daily && src === 'ota' ? days.map((d) => Number(daily.find((x) => x.day === d)?.total || 0) / 100)
      : days.map((d) => res.filter((r) => r.src === src && r.start === d).reduce((n, r) => n + r.total, 0)));
    const chart = C.lineChart(el.querySelector('#cn-chart'), {
      labels: days.map((d) => dShort(d)), area: true, smooth: true, format: baht, label: T('รายได้ต่อวัน'),
      /* walk-in rentals are not recorded anywhere: only the bookings, never a made-up second line */
      series: [{ name: T('ผ่าน {brand}', { brand: BRAND }), data: sum('ota'), tone: 'accent' }],
    });
    const stop = store.remote ? keepAsks(app) : null, off = mountWalkIns(app);
    return () => { stop?.(); off(); chart?.destroy?.(); };
  },
};

const linked = new WeakSet();   // the visits whose rental was opened: a page that draws itself anew is the same visit, the same route
const calendar = {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('ปฏิทินรถ'), sub: T('รถทุกคันกับการจองของแต่ละวัน กดแถบเพื่อเปิดการจองนั้น'), actions: walkInButton() }),
  body: () => `${walkInLegend()}<div class="gk-card cn-cal" data-rise><div id="cn-timeline"></div></div>
    <p class="cn-muted cn-cal__note">${icon('info')} ${store.remote ? T('กำลังโหลด') : T('วันที่มีแถบคือวันที่รถไม่ว่าง ระบบจะไม่ขายรถคันนั้นซ้ำ · ข้อมูลตัวอย่าง')}</p>`,
  mount(el, sub, app, route) {
    /* a bar one day wide shows only a letter or two of the name on a phone: hovering or pressing shows the whole of it
       (the kit's aria-label: bike, guest, dates, days), on every bar and whenever the calendar draws again (FIX-33) */
    const box = el.querySelector('#cn-timeline');
    const tips = () => box.querySelectorAll('.gk-tl__bar[aria-label]').forEach((b) => { if (b.title !== b.getAttribute('aria-label')) b.title = b.getAttribute('aria-label'); });
    new MutationObserver(tips).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });   // gone with the page's own element

    const off = mountWalkIns(app), id = route?.params?.id;
    if (id && !linked.has(route)) {   // the bell's link: opened once. The address goes back to the calendar's own, so the same row of the bell opens it again, and loading the page anew does not
      linked.add(route); route.path = 'calendar';   // the router opens an address only when it is another one than this
      history.replaceState(history.state, '', `${location.pathname}${location.search}#/calendar`); openLinked(id, app);
    }
    if (store.remote) {   // on the API: each bike of the shop's PMS with its closed days and our bookings on it (when it is connected)
      let tl = null, gone = false;
      const from = iso(addDays(today(), -3)), to = iso(addDays(today(), 40));
      api(`/partner/pms/calendar?from=${from}&to=${to}`, { shop: store.me()?.shops?.[0]?.shopId }).then((r) => {
        if (gone) return;
        if (!r.units.length) { bikeTimeline(el, app).then((x) => { if (gone) x?.destroy?.(); else tl = x; }); return; }
        el.querySelector('.cn-cal__note').innerHTML = `${icon('refresh')} ${T('รถแต่ละคันมาจาก PMS ของร้าน · แถบเข้ม: การจองผ่าน {brand} · แถบจาง: วันที่ PMS ปิดไว้ (หน้าร้าน ซ่อม หรือช่องทางอื่น) แก้ที่ระบบของร้าน', { brand: BRAND })}`;
        const ours = new Set(r.reservations.flatMap((x) => { const out = []; for (let d = x.fromDay; d <= x.toDay; d = iso(addDays(d, 1))) out.push(`${x.unitId}|${d}`); return out; }));
        const runs = [];
        const byUnit = new Map(); r.blocks.forEach((b) => { if (!ours.has(`${b.unitId}|${b.day}`)) (byUnit.get(b.unitId) || byUnit.set(b.unitId, []).get(b.unitId)).push(b.day); });
        for (const [unit, days] of byUnit) {
          days.sort(); let start = days[0], prev = days[0];
          for (const d of [...days.slice(1), null]) {
            if (d && d === iso(addDays(prev, 1))) { prev = d; continue; }
            runs.push({ id: `blk-${unit}-${start}`, row: unit, start, end: iso(addDays(prev, 1)), label: T('ไม่ว่างใน PMS'), status: 'done', edit: false });
            start = prev = d;
          }
        }
        tl = C.timeline(el.querySelector('#cn-timeline'), {
          rows: r.units.map((u) => ({ id: u.id, label: u.name, sub: u.modelName || T('ไม่ได้ขาย') })), days: 14, title: T('ปฏิทินรถ'), locale: LOCALE,
          items: [...r.reservations.map((x) => ({ id: `res-${x.unitId}-${x.refNo}`, row: x.unitId, start: x.fromDay, end: x.toDay, label: `★ ${x.guest}`, status: x.status === 'returned' ? 'done' : x.status === 'picked_up' ? 'out' : 'booked', edit: false, ref: x.refNo })), ...runs],
          onOpen: (item) => { const x = r.reservations.find((y) => `res-${y.unitId}-${y.refNo}` === item.id); if (x) app.go(`bookings/${x.refNo}`); else toast(T('วันที่ PMS ปิดไว้ แก้ที่ระบบของร้าน'), { icon: 'info' }); },
        });
      }).catch(() => { if (!gone) bikeTimeline(el, app).then((x) => { if (gone) x?.destroy?.(); else tl = x; }); });
      return () => { gone = true; off(); tl?.destroy?.(); };
    }
    const tl = sampleTimeline(el, app);
    return () => { off(); tl?.destroy?.(); };
  },
};

/** without a PMS on the API: the shop's own bikes (รถรายคัน, shop.bikes) by model, with its bookings on them. A model with
    fewer bikes entered than it sells gets numbered rows ("คันที่ 3") rather than made-up plates. Bars cannot be moved here. */
async function bikeTimeline(el, app) {
  const bikes = (await api('/partner/bikes', { shop: store.me()?.shops?.[0]?.shopId }).catch(() => ({ bikes: [] }))).bikes;
  el.querySelector('.cn-cal__note').innerHTML = `${icon('info')} ${T('แถบคือการจองผ่าน {brand} ทะเบียนรถมาจากแท็บ รถแต่ละคัน · ย้ายการจองไปคันอื่นได้ตอนส่งมอบรถ', { brand: BRAND })} · ${T('แถบลาย: กันไว้ให้ลูกค้าที่กำลังจ่ายค่าจอง อย่าเพิ่งปล่อยรถคันนั้น ไม่จ่ายทันเวลาแล้วแถบหายเอง')}`;
  if (!el.isConnected) return null;
  const tl = sampleTimeline(el, app, bikes), stop = keepHolds(tl);
  return tl && { destroy: () => { stop(); tl.destroy(); } };
}
/** bikes held while a customer pays: they last minutes, so the calendar asks again each minute and the moment one ends */
function keepHolds(tl) {
  let timer = 0, gone = false;
  const look = async () => {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') await store.loadHolds().catch(() => {});
    if (gone) return;
    tl?.setHolds();
    const next = Math.min(60_000, ...waitingHolds().map((h) => new Date(h.expiresAt) - Date.now() + 500));
    timer = setTimeout(look, Math.max(1000, next));
  };
  document.addEventListener('visibilitychange', look);
  look();
  return () => { gone = true; clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
}
const waitingHolds = () => store.shopHolds().filter((h) => h.status === 'awaiting_payment' && new Date(h.expiresAt) > new Date());
/** the holds as bars: each on a bike of that model with nothing on those days (days past a rental's free ones: on the bike it already has) */
function holdBars(rows, items) {
  const out = [], free = (row, h) => ![...items, ...out].some((x) => x.row === row && x.start < h.to && h.from < x.end);
  waitingHolds().forEach((h, i) => h.bikes.forEach((line) => {
    const mine = rows.filter((r) => r.id.startsWith(`${line.model}#`)).map((r) => r.id).reverse(), had = h.partOf ? items.filter((x) => x.booking === h.partOf && mine.includes(x.row)).map((x) => x.row) : [];
    for (let k = 0; k < line.quantity && mine.length; k++) out.push({ id: `hold-${i}-${line.model}-${k}`, row: had[k] ?? mine.find((r) => free(r, h)) ?? mine[0], start: h.from, end: h.to, status: 'service', edit: false, hold: h,
      label: `${T('รอลูกค้าจ่าย')} · ${h.name}` });
  }));
  return out;
}
/** two bars never lie on each other while a bike of the model has room: a bike that is out keeps its own row, the others stay where they are if they can */
function settle(rows, bars) {
  const out = [], free = (row, b) => !out.some((x) => x.row === row && x.start < b.end && b.start < x.end);
  for (const b of [...bars].sort((a, c) => (c.fixed ? 1 : 0) - (a.fixed ? 1 : 0))) {
    const mine = rows.filter((r) => r.id.startsWith(`${b.model}#`)).map((r) => r.id);
    const main = b.with && out.find((x) => x.id === b.with);
    out.push({ ...b, row: main ? main.row : b.fixed && b.row ? b.row : [b.row, ...mine].find((r) => r && free(r, b)) ?? b.row ?? mine[0] });
  }
  return out;
}
/** the shop's bikes by model, with its bookings (and, in the demo, sample reservations) */
function sampleTimeline(el, app, bikes = null) {
    const s = shop(), res = reservations();
    const label = (l, i, u) => {
      if (!bikes) return `${PLATE[i % PLATE.length]} ${1200 + i * 137 + u * 11}`;   // the demo's sample plates
      const k = bikes.filter((b) => b.model === l.model)[u];
      return k ? [k.plateNo, k.plateProvince].filter(Boolean).join(' ') : T('คันที่ {n}', { n: u + 1 });
    };
    const rows = s.fleet.flatMap((l, i) => Array.from({ length: Math.max(l.units, bikes ? bikes.filter((b) => b.model === l.model).length : 0) }, (_, u) => ({ id: rowId(l.model, u + 1), label: label(l, i, u), sub: MODELS[l.model]?.name ?? l.model })));
    /* a booking's days and bike change on the booking itself, not by dragging */
    const web = res.map((r) => ({ id: r.id, model: r.model, row: r.row, start: r.start, end: r.end, label: r.guest, status: r.status, edit: false, booking: r.booking }));
    const due = new Map(lateBookings().map((b) => [b.refNo, b])), clash = new Set([...lateWalkIns(), ...due.values()].flatMap((w) => (w.clash?.bookings ?? []).map((b) => b.refNo)));
    web.forEach((b) => { if (clash.has(b.booking)) { b.id = `clash-${b.id}`; b.note = T('รถยังไม่คืน'); } });
    /* a booking that is late: its own days, and the ones it holds until the shop records the return (0161), on the same row */
    const now = today(), held = web.flatMap((b) => { const d = due.get(b.booking); if (!d || b.status !== 'out') return []; const from = b.end > now ? b.end : now, to = iso(addDays(now, d.clash ? 1 : 2));
      b.end = b.end > now ? b.end : now; return from < to ? [{ ...b, id: `wl-${b.id}`, with: b.id, start: from, end: to, label: T('คืนช้า'), note: T('ครบ {day}', { day: dDM(thaiDay(d.returnAt)) }), status: 'booked' }] : []; });
    const bikeRow = (model, bikeId) => { const i = bikeId ? (bikes ?? []).filter((b) => b.model === model).findIndex((b) => b.id === bikeId) : -1; return i < 0 ? null : rowId(model, i + 1); };
    const bars = settle(rows, [...walkInBars(bikeRow), ...web, ...held]);
    /* a bike that is late comes first (its own bar says so: the kit does not turn the whole booking red), with the days it was due in sight */
    const on = new Set(bars.filter((b) => b.id.startsWith('wl-')).map((b) => b.row));
    if (on.size) rows.sort((a, b) => on.has(b.id) - on.has(a.id));
    let holds = holdBars(rows, bars);
    const key = () => holds.map((x) => `${x.id}|${x.row}|${x.start}|${x.end}|${x.label}|${x.hold.expiresAt}`).join();
    const box = el.querySelector('#cn-timeline'), tl = C.timeline(box, {
      rows, days: 14, ...(on.size ? { from: iso(addDays(today(), -2)) } : {}), late: !store.remote, title: T('ปฏิทินรถ'), locale: LOCALE,
      sub: (item, n) => (item.note ? item.note : item.hold ? `${T('ถึง {time} น.', { time: thaiClock(item.hold.expiresAt) })} · ${daysText(n)}` : daysText(n)),
      items: [...bars, ...holds],
      onChange: (item) => toast(T('ย้ายการจองของ {name} แล้ว', { name: item.label }), { icon: 'calendar' }),
      onOpen: (item) => {
        const h = holds.find((x) => x.id === item.id)?.hold;
        if (h) { toast(`${h.name} · ${h.bikes.map((x) => `${x.quantity} × ${x.modelName}`).join(', ')} · ${dShort(h.from)} ${thaiClock(h.pickAt)} – ${dShort(h.to)} ${thaiClock(h.returnAt)} · ${T('รอลูกค้าจ่าย ถึง {time} น.', { time: thaiClock(h.expiresAt) })}${h.partOf ? ` · ${T('ต่อจากการจอง {id}', { id: h.partOf })}` : ''}`, { icon: 'clock' }); return; }
        const w = bars.find((x) => x.id === item.id)?.walkIn; if (w) { openWalkIn(w, box.querySelector(`[data-id="${CSS.escape(item.id)}"]`), app); return; }
        const r = res.find((x) => x.id === item.id.replace(/^(wl-)?(clash-)?/, '')); if (r?.booking) { app.go(`bookings/${r.booking}`); return; } if (r) toast(`${r.guest} · ${MODELS[r.model]?.name ?? r.model} · ${dShort(r.start)} – ${dShort(r.end)} · ${baht(r.total)}`, { icon: 'info' }); },
    });
    if (tl) tl.setHolds = () => { const was = key(); holds = holdBars(rows, bars); if (key() !== was) tl.setItems([...bars, ...holds]); };
    return tl;
}

let fleetTab = 'models';   // stays while the page is redrawn
const fleet = {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('รุ่นรถและราคา'), sub: T('ตั้งราคาต่อวัน จำนวนรถที่เปิดขาย หรือปิดการขายชั่วคราว มีผลกับผลการค้นหาของลูกค้าทันที') }),
  body: (sub, app, route) => {
    const asked = route?.query?.get('tab'); if (['models', 'rates', 'bikes'].includes(asked)) { fleetTab = asked; route.query.delete('tab'); }   // a link to one of its tabs (the bell); a redraw keeps the one chosen since
    const s = shop(), linked = store.remote ? s.fleet.some((l) => l.pms) : store.pms().connected;
    const pmsPrice = store.remote ? s.fleet.some((l) => l.pmsPrice) : store.pms().connected && store.pms().priceSource === 'pms';
    return `${store.remote ? `<div class="cn-fleettabs">${C.seg('fleettab', [['models', T('รุ่นและราคา')], ['rates', T('ราคาตามวัน')], ['bikes', T('รถแต่ละคัน'), '', '']], fleetTab, { size: 'sm' })}</div>` : ''}
    <div class="cn-fleetpane" data-pane="rates" ${fleetTab === 'rates' ? '' : 'hidden'}></div>
    <div class="cn-fleetpane" data-pane="bikes" ${fleetTab === 'bikes' ? '' : 'hidden'}></div>
    <div class="cn-fleetpane" data-pane="models" ${fleetTab === 'models' ? '' : 'hidden'}>
    ${mayEdit() ? '' : `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ดูได้อย่างเดียว เฉพาะเจ้าของหรือผู้จัดการร้านตั้งราคา จำนวนรถ และเปิดปิดการขายได้')}</span></p>`}${linked ? `<p class="cn-busy cn-busy--info">${icon('refresh')}<span><b>${T('เชื่อมต่อ PMS อยู่')}</b> ${pmsPrice ? T('จำนวนรถและราคาของรุ่นที่มีป้าย PMS มาจากระบบหลังร้าน') : T('จำนวนรถของรุ่นที่มีป้าย PMS มาจากระบบหลังร้าน')} <a href="#/pms">${T('ตั้งค่า')}</a></span></p>` : ''}${dealsStrip(s, mayEdit())}<div data-bar>${priceBar(store.vatDeclared(), mayEdit())}</div><div class="gk-card cn-fleet" data-rise>
      <div class="cn-fleet__head"><span>${T('รุ่นรถ')}</span><span>${T('ราคาต่อวัน')}</span><span>${T('จำนวนรถ')}</span><span>${T('เปิดขาย')}</span><span>${T('ค่าเช่าที่ลูกค้าจ่าย')}</span></div>
      ${s.fleet.map((l) => { const m = MODELS[l.model]; return `
      <div class="cn-fleet__row ${l.closed ? 'is-closed' : ''}" data-model="${l.model}">
        <div class="cn-fleet__model"><img src="${modelPhoto(m, s)}" alt=""><span><b>${esc(m.name)}</b><small>${esc(specLine(m))}</small></span></div>
        <div data-th="${T('ราคาต่อวัน')}">${l.pms && pmsPrice ? `<span class="cn-fleet__price">${baht(l.price)}</span><span class="cn-pmschip" data-tip="${T('ราคามาจาก PMS แก้ที่ระบบของร้าน')}">${icon('refresh')}PMS</span>` : !mayEdit() ? `<span class="cn-fleet__price">${baht(l.price)}</span>` : '<span class="cn-fleet__price">฿<span data-price></span></span><small class="cn-fleet__saving" role="status" data-saving="price"></small>'}</div>
        <div data-th="${T('จำนวนรถ')}">${l.pms ? `<b>${bikesText(l.units)}</b><span class="cn-pmschip" data-tip="${T('จำนวนรถที่พร้อมเช่าใน PMS')}">${icon('refresh')}PMS</span>` : !mayEdit() ? `<b>${bikesText(l.units)}</b>` : '<div data-units></div><small class="cn-fleet__saving" role="status" data-saving="units"></small>'}</div>
        <div data-th="${T('เปิดขาย')}">${mayEdit() ? `${C.sw(!l.closed, T('เปิดขาย {model}', { model: m.name }), 'data-sale')}<small class="cn-fleet__saving" role="status" data-saving="closed"></small>` : C.tag(l.closed ? T('ปิดการขาย') : T('เปิดขาย'), l.closed ? 'plain' : 'good')}</div>
        <div data-th="${T('ค่าเช่าที่ลูกค้าจ่าย')}" class="cn-fleet__see"><b data-see>${l.closed ? T('ปิดการขาย') : T('{price}/วัน', { price: baht(charged(l.price)) })}</b><small data-week>${l.closed ? '' : tiersText(s, l)}</small></div>
        ${mayEdit() ? `<div class="cn-split" data-gets>${splitHTML(l.price, store.vatDeclared())}</div>` : ''}
      </div>`; }).join('')}
    </div>
    <p class="cn-muted cn-cal__note">${icon('info')} ${store.planOpen('nonref') && s.plans.includes('nonref') ? `${T('แพ็กเกจไม่คืนเงินถูกกว่าอีก {pct}%', { pct: Math.round(s.fleet.find((l) => l.planPct)?.planPct?.nonref ?? s.nonrefPct ?? 10) })} · ` : ''}${T('ลองเปลี่ยนราคาแล้วเปิด')} <a href="${linkTo('customer', `search/${MY_SHOP}`)}">${T('หน้าร้านแบบลูกค้า')}</a></p>
    </div>`;
  },
  mount(el) {
    const off = [];
    /* รุ่นและราคา | รถแต่ละคัน: switched in place, the bikes loaded the first time their tab opens (partner-bikes.js, 0054) */
    let stopBikes = null, stopRates = null;
    const show = (tab) => {
      fleetTab = tab;
      el.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
      if (tab === 'bikes' && !stopBikes) stopBikes = bikesPane(el.querySelector('[data-pane="bikes"]'));
      if (tab === 'rates' && !stopRates) stopRates = ratesPane(el.querySelector('[data-pane="rates"]'));   // ราคาตามวัน (S6)
    };
    const tabs = el.querySelector('.cn-fleettabs');
    if (tabs) {
      C.bindSeg(tabs, (_, v) => show(v));
      if (fleetTab !== 'models') show(fleetTab);
    }
    off.push(() => stopBikes?.(), () => stopRates?.());
    /* ส่วนลดเช่านาน: the strip and every row's prices redrawn in place after a save */
    const sees = [];
    const models = el.querySelector('[data-pane="models"]');
    const bar = models.querySelector('[data-bar]');
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-calc]'); if (b) openCalc(b, { start: shop().fleet[0]?.price, registered: store.vatDeclared() }); });
    rateAgain(bar, () => bar.querySelector('[data-calc]')?.focus({ preventScroll: true }));
    /* the VAT paper sent from the business page has just arrived, or the commission: the line above the list and every sum follow */
    const known = () => `${store.vatDeclared()} ${rate()}`; let was = known();
    off.push(store.on(() => { if (known() === was) return; was = known(); bar.innerHTML = priceBar(store.vatDeclared(), mayEdit()); sees.forEach((f) => f()); }));
    mountDeals(models, shop, () => { models.querySelector('[data-deals]').outerHTML = dealsStrip(shop(), mayEdit()); sees.forEach((f) => f()); });
    el.querySelectorAll('.cn-fleet__row').forEach((row) => {
      const model = row.dataset.model, m = MODELS[model];
      const line = () => shop().fleet.find((l) => l.model === model); let ed = null;
      const split = (price) => { const box = row.querySelector('[data-gets]'); if (box) box.innerHTML = splitHTML(price, store.vatDeclared()); };
      const see = () => { const l = line(); if (!l) return; row.classList.toggle('is-closed', !!l.closed); row.querySelector('[data-see]').textContent = l.closed ? T('ปิดการขาย') : T('{price}/วัน', { price: baht(charged(l.price)) }); if (!ed?.editing) split(l.price); row.querySelector('[data-week]').textContent = l.closed ? '' : tiersText(shop(), l); };
      sees.push(see);
      ed = row.querySelector('[data-price]') && C.inlineEdit(row.querySelector('[data-price]'), {
        value: String(line().price), label: T('ราคาต่อวันของ {model}', { model: m.name }), maxLength: 5,
        validate: (v) => (/^\d{2,5}$/.test(v.trim()) && +v >= 50 ? '' : T('ใส่ราคาเป็นตัวเลข 50 บาทขึ้นไป')),
        onCancel: () => split(line().price),
        /* the field spins until the server has answered; not saved: it closes on the price there is, and the toast says why */
        onSave: async (v) => { const r = await saves.set(model, 'price', +v); if (!r.ok) setTimeout(() => ed.cancel(), 0); return r.ok; },
        onChange: (v) => {
          if (!store.remote && line().pms && store.pms().priceSource === CHANNEL) pushRate(model, +v).then((sent) => sent && toast(T('ส่งราคาใหม่ไป PMS แล้ว'), { icon: 'refresh' })).catch((e) => toast(T('ส่งราคาไป PMS ไม่สำเร็จ: {err}', { err: e.message }), { warn: true }));
        },
      });
      /* what the shop gets follows the price while it is typed */
      row.querySelector('[data-price]')?.addEventListener('input', (e) => { const v = e.target.value.trim(); if (/^\d{2,5}$/.test(v)) split(+v); });
      const st = row.querySelector('[data-units]') && C.stepper(row.querySelector('[data-units]'), { value: line().units, min: 1, max: 999, unit: T('คัน'), size: 'sm', onChange: (n) => { saves.set(model, 'units', n); } });
      /* what is being saved, else what the server has */
      const sale = row.querySelector('[data-sale]');
      const draw = () => {
        const at = saves.shown(model); if (!line()) return;
        if (st && st.value !== at.units) st.set(at.units, { silent: true });
        if (ed && !ed.editing && ed.value !== String(at.price)) ed.set(at.price);
        if (sale && (sale.getAttribute('aria-checked') === 'true') === !!at.closed) { sale.setAttribute('aria-checked', !at.closed); switchKnob(sale, !at.closed); }
        row.querySelectorAll('[data-saving]').forEach((x) => { const on = saves.saving(model, x.dataset.saving), words = on ? T('กำลังบันทึก…') : ''; if (x.textContent !== words) x.textContent = words; });
        see();
      };
      draw();
      off.push(saves.on(draw), store.on(draw), () => ed?.destroy?.(), () => st?.destroy?.());
    });
    C.bindSwitches(el, (btn, on) => {
      const row = btn?.closest?.('.cn-fleet__row'); if (!row) return;
      saves.set(row.dataset.model, 'closed', !on);
    });
    return () => off.forEach((f) => f());
  },
};

/* on the API the partner pages need a signed-in member of a shop */
const blocked = () => store.remote && !store.me()?.shops?.length;
const blockedHTML = () => (store.me() ? C.empty('store', T('บัญชีนี้ยังไม่ได้เป็นพนักงานร้านใด'), T('เข้าสู่ระบบด้วยบัญชีที่ร้านเพิ่มเป็นพนักงาน'), C.btn(T('เปลี่ยนบัญชี'), { variant: 'primary', attrs: 'data-login' }))
  : loginGate(T('หน้าจัดการร้าน')));
/* what is still sample data kept in this browser, even on the API (nothing now: โปรโมตร้าน moved to the server in 0029) */
const LOCAL_NOTE = {};
const gated = (name, def) => ({
  ...def,
  head: (...a) => (blocked() ? { eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('จัดการร้าน') } : def.head(...a)),
  counts: def.counts && ((...a) => (blocked() ? {} : def.counts(...a))),
  body: (...a) => (blocked() ? blockedHTML()
    : (store.remote && LOCAL_NOTE[name] ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>${LOCAL_NOTE[name]}</span></p>` : '') + def.body(...a)),
  mount: (...a) => (blocked() ? undefined : def.mount?.(...a)),
});
const booking = bookingPage({ rate }), bookings = bookingsPage();
export default Object.fromEntries(Object.entries({ overview, calendar, fleet, pms, inbox, reviews, questions, promote, booking, bookings }).map(([k, v]) => [k, gated(k, v)]));
