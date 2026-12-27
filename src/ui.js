/* Shared helpers: money and date formats, the review score box, rate-plan terms and the search box. */
import * as C from '@gecko-ui-kit/components';
import { popover, toast } from '@gecko-ui-kit/overlays';
import { CITIES, PLANS, cityOf, scoreWord, facLabel, facIcon, day, today, rentalDays, closedAt } from './data/catalog.js';
import { thaiClock, thaiDay } from './thai-time.js';
import { store, freeUntil } from './store.js';
import { t, LOCALE as LANG_LOCALE } from './i18n.js';
import { CUR, money, thbSatang } from './currency.js';
import { exactBaht } from './data/baht.js';
import { COMPANY, SETTINGS } from './config.js';
import { rentalCalendar } from './rental-calendar.js';
/* how a return later than the pickup time is counted (ค่าตั้งค่ากลาง booking.late_day_minutes, 0066) */
const lateDayHint = (m = SETTINGS['booking.late_day_minutes']) => (m
  ? t('คิดค่าเช่าเป็นรอบ 24 ชม. คืนช้ากว่าเวลารับเกิน {late} นับเพิ่ม 1 วัน', { late: m % 60 ? t('{n} นาที', { n: m }) : t('{n} ชม.', { n: m / 60 }) })
  : t('คิดค่าเช่าเป็นรอบ 24 ชม. คืนช้ากว่าเวลารับ นับเพิ่ม 1 วัน'));

export const LOCALE = LANG_LOCALE;
export { BRAND } from './data/brand.js';   // the site's name, the same in every language
export const esc = C.esc;
export const icon = C.icon;

/* The kit's field (<label class="gk-field">) holds the hidden native <select> and then the kit's dropdown button, so
   a click on the label's words goes to the native select, and on a Mac that opens the system's grey menu at the
   field's corner. Open the kit's own list instead. (Better fixed in @gecko-ui-kit/overlays: the label should point
   at the button.) Capture phase, so the label's default is stopped before the browser hands the click on. */
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const sel = e.target.closest?.('label')?.control;
    if (!sel?.__dd || e.target.closest('.gk-dd, select')) return;
    e.preventDefault();
    sel.__dd.button.focus();
    sel.__dd.open();
  }, true);
}
/* prices: in the currency the traveller picked (a conversion for reading, see currency.js); bahtExact is what is paid */
export const baht = money;
export const bahtExact = exactBaht;
/** a total and the lines that make it, side by side: as it is paid when the page is in baht, a conversion for reading when it is not */
export const bahtSum = (n) => (CUR === 'THB' ? exactBaht(n) : money(n));
export const bahtSatang = thbSatang;

const fmt = (opt) => new Intl.DateTimeFormat(LOCALE, opt);
const F = {
  short: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
  long: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  dm: fmt({ day: 'numeric', month: 'short' }),
  dmy: fmt({ day: 'numeric', month: 'short', year: 'numeric' }),
};
/* a day ('YYYY-MM-DD') as it is, a moment ('…T…Z') as its day in Thailand, a Date the pages made of a day (day, addDays) as it is */
const asDate = (d) => (typeof d === 'string' ? day(d.length === 10 ? d : thaiDay(d)) : new Date(d));
/** "จ. 14 ธ.ค." */
export const dShort = (d) => F.short.format(asDate(d));
/** "วันจันทร์ที่ 14 ธันวาคม 2026" (Western years: LOCALE) */
export const dLong = (d) => F.long.format(asDate(d));
export const dDM = (d) => F.dm.format(asDate(d));
export const dDMY = (d) => F.dmy.format(asDate(d));
/** a list of months, newest first, as <option>s ("ธันวาคม 2026" in Thai): for a <select>, which the kit draws as its
    dropdown, in place of <input type="month">, which shows the browser's own words ("December 2026", SYSTEM-CHECK ข้อ 7).
    last: the newest month, 'YYYY-MM'; value: the one picked (added if it is older than the list) */
export function monthOptions(last, value = last, count = 36) {
  const name = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const [y, m] = last.split('-').map(Number);
  const months = Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  if (value && value <= last && !months.includes(value)) months.push(value);
  return months.map((ym) => `<option value="${ym}"${ym === value ? ' selected' : ''}>${name.format(new Date(`${ym}-01T00:00:00Z`))}</option>`).join('');
}
/** "14 ธ.ค. 10:00" for a moment, in Thailand */
export const dTime = (d) => `${F.dm.format(day(thaiDay(d)))} ${thaiClock(d)}`;
export const daysText = (n) => t(n === 1 ? '{n} วัน·1' : '{n} วัน', { n });
export const shopsText = (n) => t(n === 1 ? '{n} ร้าน·1' : '{n} ร้าน', { n });
export const bikesText = (n) => t(n === 1 ? '{n} คัน·1' : '{n} คัน', { n });
/** do the amounts as the page shows them, rounded and in the chosen currency, multiply to each other? What is behind them does not count:
    ฿267.50 is shown as ฿268, and ฿268 × 2 is not ฿535 */
const shownAmount = (text) => Number(text.replace(/[^\d.]/g, ''));
export const addsUp = (each, n, total) => Math.round(shownAmount(each) * n * 100) === Math.round(shownAmount(total) * 100);
/** a price a day and how many days: "฿250 × 3 วัน" only where the two amounts on the page come to each other, else that the price is an average (days cost
    different prices, or a discount was rounded). total: for qty bikes */
export const rateText = (perDay, days, total, qty = 1) => (addsUp(baht(perDay), days * qty, baht(total))
  ? `${baht(perDay)} × ${daysText(days)}${qty > 1 ? ` × ${bikesText(qty)}` : ''}` : `${t(qty > 1 ? 'เฉลี่ยคันละ {price} ต่อวัน' : 'เฉลี่ยวันละ {price}', { price: baht(perDay) })} · ${daysText(days)}${qty > 1 ? ` · ${bikesText(qty)}` : ''}`);
/** the same beside a total, where the price a day comes first: "฿250/วัน", or "เฉลี่ย ฿298/วัน" when that times the days is not the total shown */
export const dayRate = (perDay, days, total) => t(addsUp(baht(perDay), days, baht(total)) ? '{price}/วัน' : 'เฉลี่ย {price}/วัน', { price: baht(perDay) });
export const rangeText = (s) => `${dShort(s.from)} – ${dShort(s.to)}`;

/* ---------- small HTML pieces ---------- */
/** the kit's field around a row of buttons (C.seg): a group with a name. A <label> would name its first button after all of them, and press it */
export const segField = (label, control, hint = '') => `<div class="gk-field" role="group" aria-label="${esc(label)}"><span aria-hidden="true">${label}</span>${control}${hint ? `<small class="gk-field__hint">${hint}</small>` : ''}</div>`;
/** The review score the way booking sites show it: a word, the number of reviews, and the score in a box. */
/** A shop as a small card: picture, name, score, a line or two, a price. It is what a pin on a map opens
    (as on a booking site's map) and what the map view lists. lines and price are HTML; without href it is not a link. */
export const shopMini = ({ href = '', img, name, score = 0, lines = [], price = '', attrs = '', cls = '' }) => {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="cn-mini ${cls}" ${href ? `href="${esc(href)}"` : ''} ${attrs}><img src="${esc(img)}" alt="" loading="lazy">
    <span class="cn-mini__body"><span class="cn-mini__top"><b>${esc(name)}</b>${score ? `<span class="cn-score__n">${score.toFixed(1)}</span>` : ''}</span>
    ${lines.filter(Boolean).map((l) => `<small>${l}</small>`).join('')}${price ? `<span class="cn-mini__price">${price}</span>` : ''}</span></${tag}>`;
};
/** how to reach the team: chat, then the e-mail and phone the company set (COMPANY in src/config.js; back office settings
    in phase 2 of docs/DATA-SOURCE-AUDIT.md). Nothing made up: an address that is not set is not shown. */
/** when the team answers, from the same settings (support.open_time–support.close_time), or '' when not set */
export const supportHours = () => (COMPANY.supportOpen && COMPANY.supportClose ? t('ทีมงานตอบทุกวัน {from}–{to} น.', { from: COMPANY.supportOpen, to: COMPANY.supportClose }) : '');
export const contactItems = ({ links = true } = {}) => [
  `<li>${icon('chat')}<span>${t('แชตในแอป')}</span></li>`,
  COMPANY.email ? `<li>${icon('mail')}${links ? `<a href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a>` : `<span>${esc(COMPANY.email)}</span>`}</li>` : '',
  COMPANY.phone ? `<li>${icon('phone')}${links ? `<a href="tel:${esc(COMPANY.phone.replace(/[^\d+]/g, ''))}">${esc(COMPANY.phone)}</a>` : `<span>${esc(COMPANY.phone)}</span>`}</li>` : '',
].join('');
export const scoreBox = (score, reviews, { side = 'right', size = '' } = {}) => (!reviews ? `<span class="cn-score cn-score--${side} cn-score--none ${size ? 'cn-score--' + size : ''}"><span class="cn-score__text"><b>${t('ยังไม่มีรีวิว')}</b><small>${t('ร้านใหม่')}</small></span></span>` : `<span class="cn-score cn-score--${side} ${size ? 'cn-score--' + size : ''}" aria-label="${t('คะแนน {s} จาก 10 จาก {n} รีวิว', { s: score.toFixed(1), n: reviews })}">
  <span class="cn-score__text"><b>${scoreWord(score)}</b><small>${t('{n} รีวิว', { n: reviews.toLocaleString('en-US') })}</small></span><span class="cn-score__n">${score.toFixed(1)}</span></span>`);   // a shop nobody has reviewed yet: no score rather than 0.0

export const facList = (keys, max = 99) => keys.slice(0, max).map((k) => `<span class="cn-fac">${icon(facIcon(k))}${esc(facLabel(k))}</span>`).join('');

/** a plan's name, or '' for the only one sold: there is nothing to tell it from (it is named again once another opens) */
export const planWord = (id) => (id !== 'flex' || store.manyPlans() ? PLANS[id]?.name || '' : '');

/** The terms of a rate plan for a pickup day, as lines to show under a price. */
export function planTerms(planId, shop, s) {
  const until = freeUntil({ from: s.from, pick: s.pick || '10:00' }, shop);
  const out = [];
  if (planId === 'nonref') {
    out.push({ icon: 'close', tone: 'muted', text: t('ไม่สามารถคืนเงินได้') }, { icon: 'card', tone: 'muted', text: t('ชำระเงินตอนจอง') });
  } else {
    out.push(until > new Date()
      ? { icon: 'check', tone: 'good', text: t('<b>ยกเลิกฟรี</b>ก่อน {time} น.', { time: dTime(until) }) }
      : { icon: 'info', tone: 'muted', text: t('พ้นเวลายกเลิกฟรีแล้ว ยกเลิกจะไม่ได้ค่าจองคืน') });
    out.push({ icon: 'check', tone: 'good', text: t('<b>จ่ายค่าเช่าที่ร้าน</b>ตอนรับรถ') });
  }
  out.push(planId === 'full'
    ? { icon: 'lock', tone: 'good', text: t('<b>ประกันเต็มรูปแบบ</b> ไม่มีค่าเสียหายส่วนแรก') }
    : { icon: 'info', tone: 'muted', text: t('ประกัน พ.ร.บ. · ค่าเสียหายส่วนแรกตามจริง') });
  return out;
}
export const termsHTML = (terms) => `<ul class="cn-terms">${terms.map((t) => `<li class="is-${t.tone}">${icon(t.icon)}<span>${t.text}</span></li>`).join('')}</ul>`;

/** Why a shop cannot do this pick-up or return (closedFor / the API's shop_closed | outside_hours), in words */
export const closedText = (c) => {
  const when = `${c.at === 'drop' ? t('คืนรถ') : t('รับรถ')} ${dShort(c.day)}`;
  return c.code === 'outside_hours'
    ? t('ร้านเปิด {open}–{close} น. ในวันนั้น เลือกเวลา{when}ในช่วงนี้', { open: c.open, close: c.close, when })
    : t('ร้านปิดวันที่ {day}{why} เลือกวันรับและคืนรถวันอื่น เช่าคร่อมวันปิดได้', { day: dShort(c.day), why: c.reason ? ` (${c.reason})` : '' });
};

/* ---------- the search box: where · dates · times · Search ---------- */
export const TIMES = Array.from({ length: 31 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);   // 07:00 – 22:00
/** a pick-up today cannot be at a time already gone (the server refuses it too: server/lib/http.js past_time) */
const gone = (k, v, x) => k === 'pick' && v.from === today() && x <= new Date(Date.now() + 7 * 36e5).toISOString().slice(11, 16);

/**
 * searchBox(el, { value, city: false hides the place field, compact, cta, onSearch(search), shop: its closed days cannot be picked })
 * Keeps its own copy of the search until Search is pressed; returns { value, set(v), open(field, anchor?), destroy() }.
 */
export function searchBox(el, { value = store.search(), city = true, compact = false, cta = t('ค้นหา'), onSearch, shop = null } = {}) {
  let v = { ...value };
  let layer = null, half = null;   // half: a new pick-up day whose return day is still to be picked; nothing is searched until it is
  const unfinished = () => (half ? t('เลือกวันคืนรถ') : '');
  el.classList.add('cn-sboxhost');   // the box lays itself out by its own width (styles.css)
  el.innerHTML = `<form class="cn-sbox ${compact ? 'cn-sbox--compact' : ''}" role="search" aria-label="${t('ค้นหารถเช่า')}">
    ${city ? `<button type="button" class="cn-sbox__f" data-f="city" aria-haspopup="dialog">${icon('pin')}<span><small>${t('จุดหมาย')}</small><b data-out="city"></b></span></button>` : ''}
    <button type="button" class="cn-sbox__f" data-f="dates" aria-haspopup="dialog">${icon('calendar')}<span><small>${t('วันรับรถ – วันคืนรถ')}</small><b data-out="dates"></b></span></button>
    <button type="button" class="cn-sbox__f cn-sbox__f--time" data-f="time" aria-haspopup="dialog">${icon('clock')}<span><small>${t('เวลารับ – คืน')}</small><b data-out="time"></b></span></button>
    <button type="submit" class="gk-btn gk-btn--primary cn-sbox__go">${icon('search')}<span>${esc(cta)}</span></button>
  </form>`;
  const form = el.firstElementChild;
  const out = (k) => form.querySelector(`[data-out="${k}"]`);
  const paint = () => {
    if (city) out('city').textContent = v.city ? cityOf(v.city)?.name : t('ทุกจุดหมายในไทย');
    out('dates').textContent = half ? `${dShort(half)} – ${unfinished()}` : `${rangeText(v)} · ${daysText(rentalDays(v.from, v.to, v.pick, v.drop))}`;
    form.querySelector('[data-f="dates"]').classList.toggle('is-half', !!half); form.querySelector('.cn-sbox__go').disabled = !!half;
    out('time').textContent = `${v.pick} – ${v.drop}`;
  };
  paint();

  const openers = {
    city: (btn) => popover(btn, C.raw(`<div class="cn-pop cn-pop--city" role="listbox" aria-label="${t('จุดหมาย')}">
        <button type="button" class="cn-opt ${!v.city ? 'is-on' : ''}" data-city="">${icon('globe')}<span><b>${t('ทุกจุดหมายในไทย')}</b><small>${t('{n} ร้าน', { n: store.shops().length })}</small></span></button>
        ${CITIES.map((c) => `<button type="button" class="cn-opt ${v.city === c.id ? 'is-on' : ''}" data-city="${c.id}">${icon('pin')}<span><b>${esc(c.name)}</b><small>${c.name === c.en ? '' : `${esc(c.en)} · `}${shopsText(store.shops().filter((s) => s.city === c.id).length)}</small></span></button>`).join('')}
      </div>`), {
      label: t('จุดหมาย'), align: 'start',
      onMount: (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-city]'); if (!b) return; v.city = b.dataset.city || ''; paint(); close(); }),
    }),
    dates: (btn, now) => popover(btn, C.raw(`<div class="cn-pop cn-pop--dates ${innerWidth >= 1100 ? '' : 'cn-pop--dates1'}"><div data-cal></div><p class="cn-pop__hint" data-dayhint aria-live="polite"></p></div>`), {
      label: t('วันรับรถและวันคืนรถ'), align: 'start',
      /* opened from somewhere else on the page, the change applies at once or not at all: closed half-way, the days stay as the page shows them */
      onClose: () => { if (!now || !half) return; half = null; paint(); toast(t('ยังไม่ได้เปลี่ยนวัน เพราะยังไม่ได้เลือกวันคืนรถ'), { warn: true }); },
      onMount: (box, close) => {
        let ready = false;
        const hint = () => { box.querySelector('[data-dayhint]').innerHTML = `<span>${half ? `<b>${t('รับรถ')} ${dShort(half)}</b> · ${unfinished()}` : t('เลือกวันรับรถ แล้วเลือกวันคืนรถ')}</span>`; };
        hint();
        const dp = rentalCalendar(box.querySelector('[data-cal]'), {
          months: innerWidth >= 1100 ? 2 : 1,
          /* on a shop's page: its closed days cannot be a pick-up or return day, but a rental may run across them (0056) */
          ...(shop?.week && { closed: (d) => closedAt(shop, d)?.code === 'shop_closed', blockSpan: false }),
          presets: [{ label: t('สุดสัปดาห์นี้'), days: 3 }, { label: t('1 สัปดาห์'), days: 8 }, { label: t('1 เดือน'), days: 31 }],
          onChange: (r) => {
            if (!ready) return;
            half = r?.start && !r.end ? r.start : null; hint();
            if (!r?.start || !r.end) { paint(); return; }
            v.from = r.start; v.to = r.end; paint(); setTimeout(() => { close(); if (now) onSearch?.({ ...v }); }, 260);
          },
        });
        dp?.set?.(half ? { start: half, end: null } : { start: v.from, end: v.to });
        ready = true;
      },
    }),
    time: (btn) => popover(btn, C.raw(`<div class="cn-pop cn-pop--time">
        <div class="cn-times">${[['pick', t('เวลารับรถ')], ['drop', t('เวลาคืนรถ')]].map(([k, l]) => `<label class="gk-field cn-times__col"><span>${l}</span><select class="gk-input" data-t="${k}">${TIMES.map((x) => `<option${x === v[k] ? ' selected' : ''}${gone(k, v, x) ? ' disabled' : ''}>${x}</option>`).join('')}</select></label>`).join('')}</div>
        <p class="cn-pop__hint">${icon('info')} ${lateDayHint()}</p>
        ${shop?.week ? `<p class="cn-pop__hint" data-hourshint></p>` : ''}
        ${C.btn(t('ตกลง'), { variant: 'primary', block: true, attrs: 'data-ok' })}
      </div>`), {
      label: t('เวลารับและคืนรถ'), align: 'end',
      onMount: (box, close) => {
        /* two of the kit's dropdowns: each opens on top of this pop-over and leaves it open */
        const hint = () => { const h = box.querySelector('[data-hourshint]'); if (!h) return; const c = [closedAt(shop, v.from, v.pick), closedAt(shop, v.to, v.drop)].find((x) => x?.code === 'outside_hours');
          h.innerHTML = c ? `${icon('alert')} ${esc(t('ร้านเปิด {open}–{close} น. วันที่ {day}', { open: c.open, close: c.close, day: dShort(c.day) }))}` : ''; };
        hint();
        box.addEventListener('change', (e) => { const sl = e.target.closest?.('select[data-t]'); if (sl) { v[sl.dataset.t] = sl.value; paint(); hint(); } });
        box.querySelector('[data-ok]').addEventListener('click', close);
      },
    }),
  };
  /* open(field, anchor): from somewhere else on the page (the booking bar), the pop-over opens there, by what was
     pressed, and the change applies at once (no scrolling to the box) */
  const open = (f, at) => { const btn = at || form.querySelector(`[data-f="${f}"]`); if (btn) layer = openers[f](btn, !!at); };
  form.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) open(b.dataset.f); });
  form.addEventListener('submit', (e) => { e.preventDefault(); if (half) { open('dates'); return; } onSearch?.({ ...v }); });

  return {
    get value() { return { ...v }; },
    set: (nv) => { v = { ...v, ...nv }; if (nv.from) half = null; paint(); },
    open,
    destroy: () => { layer?.close?.(); el.innerHTML = ''; },
  };
}

/** The query string of a search, for links to the results page. */
export const searchQuery = (s = store.search()) => new URLSearchParams({ ...(s.city ? { city: s.city } : {}), from: s.from, to: s.to, pick: s.pick, drop: s.drop }).toString();
