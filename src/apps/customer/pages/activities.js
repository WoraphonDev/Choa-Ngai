/* กิจกรรม — #/activities: every trip and activity on the site in one page, the way Agoda and Booking.com have one
   (mockup "แบบ 2"): a search box (where, which day), the kinds, what is popular this week, the
   destinations, then a row per destination. Nothing here changes the page or scrolls it: the search shows its trips
   right under the box, a kind or a destination opens its trips right under its row, "see all" turns a row into a grid
   where it is, and a trip opens in its panel (../tours-ui.js), like everywhere else on the site.
   #/activities?city=kto&day=2026-12-18&cat=snorkel opens with that search done (for links from emails and guides).
   Packages (a bike + a trip of the same shop at a discount, ../packages-ui.js) have their row under "popular now". */
import * as C from '@gecko-ui-kit/components';
import { popover } from '@gecko-ui-kit/overlays';
import { PLACES } from '../../../data/places.js';
import { cityOf, placePhoto, iso, addDays, today } from '../../../data/catalog.js';
import { CATEGORY_ICON } from '../../../data/tours.js';
import { icon, esc, dShort, LOCALE } from '../../../ui.js';
import { T, pickName } from '../../../i18n.js';
import { allTours, packagesOf, runsOn, tourCategories, TOUR_LIMITS } from '../../../tours.js';
import { packageCard, openPackage } from '../packages-ui.js';
import { tourCard, openTour, catName } from '../tours-ui.js';

const placeName = (city) => { const p = PLACES.find((x) => x.city === city); return p ? pickName(p.name.th, p.name.en) : cityOf(city)?.name || city; };
const slugOf = (city) => PLACES.find((x) => x.city === city)?.id || city;
const card = (t) => tourCard(t, { week: true });
const grid = (list) => `<div class="cn-tgrid">${list.map(card).join('')}</div>`;
/** a row of trips: more than fit in a row (4 on a wide screen) → the kit's carousel, paged or swiped; fewer → a plain
    row of cards (the carousel would stretch them to fill it), which a phone swipes sideways */
const ROW = 4;
const shelf = (key, list, cardOf = card) => (list.length > ROW
  ? `<div class="cn-ap__shelf" data-shelf="${key}">${list.map((t) => `<div class="cn-ap__slide">${cardOf(t)}</div>`).join('')}</div>`
  : `<div class="cn-tgrid cn-ap__row">${list.map(cardOf).join('')}</div>`);
const kindChips = (list, value, name) => {
  const kinds = [['all', T('ทั้งหมด')], ...tourCategories({ all: true }).filter((c) => list.some((t) => t.category === c)).map((c) => [c, catName(c)])];
  return kinds.length > 2 ? `<div class="cn-tours__chips">${C.chips(kinds, value, { name })}</div>` : '';
};
const byCount = (a, b) => b.n - a.n;
const acts = (n) => (n === 1 ? T('1 กิจกรรม') : T('{n} กิจกรรม', { n }));   // "1 activity" in English
const POPULAR_MIN = 2;   // a trip counts as popular from 2 bookings in 7 days (like the shop page's "booked N times")

export default {
  head: () => ({ title: T('กิจกรรม'), sub: T('ทริปและกิจกรรมจากร้านเช่าทุกจุดหมาย') }),
  body: () => `<div class="cn-ap">
    <section class="cn-hero cn-ap__hero">
      <div class="cn-hero__text">
        <span class="cn-hero__eyebrow">${icon('sun')}${T('ทริปและกิจกรรม')}</span>
        <h2>${T('ทำอะไรดีระหว่างเที่ยว')}</h2>
        <p>${T('ดำน้ำ ล่องเรือ ตกหมึก ขี่รถกับไกด์ จากร้านเช่าในจุดหมายที่คุณไป จองก่อน จ่ายที่ผู้จัดในวันเดินทาง')}</p>
      </div>
      <div class="cn-ap__search cn-sboxhost"></div>
    </section>
    <section class="cn-ap__results" data-results hidden></section>
    <div class="cn-ap__browse" data-browse><p class="cn-loading">${T('กำลังโหลดทริป…')}</p></div>
  </div>`,

  mount(el, sub, app, route) {
    let alive = true, list = [], packs = [], q = { city: '', day: '', cat: 'all' };
    const cars = new Map();   // shelf key → carousel
    const results = el.querySelector('[data-results]'), browse = el.querySelector('[data-browse]');
    const r0 = route?.query || {};
    if (PLACES.some((p) => p.city === r0.city || p.id === r0.city)) q.city = PLACES.find((p) => p.city === r0.city || p.id === r0.city).city;
    if (/^\d{4}-\d{2}-\d{2}$/.test(r0.day || '') && r0.day >= today()) q.day = r0.day;
    if (tourCategories({ all: true }).includes(r0.cat)) q.cat = r0.cat;

    /* ---------- the search box: where · which day · search ---------- */
    const sbox = el.querySelector('.cn-ap__search');
    sbox.innerHTML = `<form class="cn-sbox cn-sbox--trip" role="search" aria-label="${T('ค้นหากิจกรรม')}">
      <button type="button" class="cn-sbox__f" data-f="city" aria-haspopup="dialog">${icon('pin')}<span><small>${T('ไปที่ไหน')}</small><b data-out="city"></b></span></button>
      <button type="button" class="cn-sbox__f" data-f="day" aria-haspopup="dialog">${icon('calendar')}<span><small>${T('วันไหน')}</small><b data-out="day"></b></span></button>
      <button type="submit" class="gk-btn gk-btn--primary cn-sbox__go">${icon('search')}<span>${T('ค้นหากิจกรรม')}</span></button>
    </form>`;
    const form = sbox.firstElementChild;
    const paintBox = () => {
      form.querySelector('[data-out="city"]').textContent = q.city ? placeName(q.city) : T('ทุกจุดหมาย');
      form.querySelector('[data-out="day"]').textContent = q.day ? dShort(q.day) : T('วันไหนก็ได้');
    };
    paintBox();
    const countIn = (city) => list.filter((t) => t.city === city).length;
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      if (b.dataset.f === 'city') popover(b, C.raw(`<div class="cn-pop cn-pop--city" role="listbox" aria-label="${T('ไปที่ไหน')}">
          <button type="button" class="cn-opt ${!q.city ? 'is-on' : ''}" data-city="">${icon('globe')}<span><b>${T('ทุกจุดหมาย')}</b><small>${acts(list.length)}</small></span></button>
          ${PLACES.filter((p) => countIn(p.city)).map((p) => `<button type="button" class="cn-opt ${q.city === p.city ? 'is-on' : ''}" data-city="${p.city}">${icon('pin')}<span><b>${esc(placeName(p.city))}</b><small>${acts(countIn(p.city))}</small></span></button>`).join('')}
        </div>`), { label: T('ไปที่ไหน'), align: 'start',
        onMount: (box, close) => box.addEventListener('click', (ev) => { const o = ev.target.closest('[data-city]'); if (!o) return; q.city = o.dataset.city; paintBox(); close(); }) });
      if (b.dataset.f === 'day') popover(b, C.raw(`<div class="cn-pop cn-pop--dates cn-pop--dates1"><div data-cal></div>
          <p class="cn-pop__hint">${T('เลือกวันที่อยากไป จะเห็นเฉพาะทริปที่ออกวันนั้น')}</p>
          ${q.day ? C.btn(T('วันไหนก็ได้'), { variant: 'ghost', block: true, attrs: 'data-anyday' }) : ''}</div>`), { label: T('วันไหน'), align: 'start',
        onMount: (box, close) => {
          let ready = false;
          const dp = C.dateRange(box.querySelector('[data-cal]'), { mode: 'single', months: 1, min: today(), max: iso(addDays(today(), TOUR_LIMITS.ahead)), locale: LOCALE,
            onChange: (r) => { const d = r?.start || (typeof r === 'string' ? r : ''); if (!ready || !d) return; q.day = d; paintBox(); setTimeout(close, 200); } });
          if (q.day) dp?.set?.(q.day);
          ready = true;
          box.querySelector('[data-anyday]')?.addEventListener('click', () => { q.day = ''; paintBox(); close(); });
        } });
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); showResults(); });

    /* ---------- the search's trips, right under the box ---------- */
    const matches = () => list.filter((t) => (!q.city || t.city === q.city) && (!q.day || t.departures.some((d) => runsOn(d, q.day))));
    function showResults() {
      if (!q.city && !q.day && q.cat === 'all') { results.hidden = true; results.innerHTML = ''; return; }
      const found = matches(), shown = found.filter((t) => q.cat === 'all' || t.category === q.cat);
      const what = [q.city ? placeName(q.city) : T('ทุกจุดหมาย'), q.day ? dShort(q.day) : ''].filter(Boolean).join(' · ');
      results.innerHTML = `<div class="cn-ap__rhead"><div><h2 class="cn-h2">${T('ผลการค้นหา')}</h2><p class="cn-muted">${esc(what)} · ${acts(shown.length)}</p></div>
          ${C.btn(T('ล้างการค้นหา'), { size: 'sm', icon: 'close', attrs: 'data-clear' })}</div>
        ${kindChips(found, q.cat, 'apcat')}
        ${shown.length ? grid(shown) : C.empty('calendar', T('ไม่มีทริปที่ตรงกับการค้นหา'), q.day ? T('ลองวันอื่น หรือเลือก "วันไหนก็ได้"') : T('ร้านในพื้นที่กำลังเพิ่มทริป กลับมาดูใหม่เร็วๆ นี้'))}`;
      results.hidden = false;
      C.bindChips(results, (name, v) => { if (name === 'apcat') { q.cat = v; showResults(); } });
    }
    results.addEventListener('click', (e) => { if (!e.target.closest('[data-clear]')) return; q = { city: '', day: '', cat: 'all' }; paintBox(); showResults(); });

    /* ---------- browsing ---------- */
    function drawBrowse() {
      cars.forEach((c) => c?.destroy?.()); cars.clear();
      const kinds = tourCategories({ all: true }).map((c) => ({ c, n: list.filter((t) => t.category === c).length })).filter((x) => x.n);
      const places = PLACES.map((p) => ({ city: p.city, n: countIn(p.city) })).filter((x) => x.n).sort(byCount);
      const popular = list.filter((t) => t.bookedWeek >= POPULAR_MIN).sort((a, b) => b.bookedWeek - a.bookedWeek).slice(0, 10);
      const sec = (key, title, sub, body, more = '') => `<section class="cn-ap__sec" data-sec="${key}"><div class="cn-ap__shead"><div><h2 class="cn-h2">${title}</h2>${sub ? `<p class="cn-muted">${sub}</p>` : ''}</div>${more}</div>${body}</section>`;
      const seeAll = (key, n) => (n > ROW ? `<button type="button" class="gk-btn gk-btn--sm" data-all="${key}" aria-expanded="false"><span>${T('ดูทั้งหมด {n}', { n })}</span>${icon('down')}</button>` : '');
      browse.innerHTML = `
        ${sec('kinds', T('เลือกตามประเภท'), '', `<div class="cn-ap__kinds">${kinds.map(({ c, n }) => `<button type="button" class="cn-ap__kind" data-kind="${c}" aria-expanded="false"><span class="cn-ap__ico">${icon(CATEGORY_ICON[c] || 'pin')}</span><b>${esc(catName(c))}</b><small>${acts(n)}</small></button>`).join('')}</div>
          <div class="cn-ap__panel" data-panel="kinds" hidden></div>`)}
        ${popular.length >= 3 ? sec('popular', T('ยอดนิยมช่วงนี้'), T('จองมากที่สุดใน 7 วันที่ผ่านมา'), shelf('popular', popular)) : ''}
        ${packs.length ? sec('packages', T('แพ็กเกจรถ + ทริป'), T('เช่ารถและจองทริปกับร้านเดียวกัน ร้านลดให้เมื่อจองพร้อมกัน'), shelf('packages', packs, packageCard)) : ''}
        ${places.length > 1 ? sec('places', T('เลือกตามจุดหมาย'), '', `<div class="cn-ap__places" style="--n: ${places.length}">${places.map(({ city, n }) => `<button type="button" class="cn-ap__place" data-place="${city}" aria-expanded="false"><img src="${placePhoto(city) || ''}" alt="" loading="lazy"><span><b>${esc(placeName(city))}</b><small>${acts(n)}</small></span></button>`).join('')}</div>
          <div class="cn-ap__panel" data-panel="places" hidden></div>`) : ''}
        ${places.map(({ city, n }) => sec(`c-${city}`, esc(placeName(city)), [...new Set(list.filter((t) => t.city === city).map((t) => esc(catName(t.category))))].join(' · '),
          shelf(`c-${city}`, list.filter((t) => t.city === city)), seeAll(`c-${city}`, n))).join('')}
        <p class="cn-tours__note">${icon('wallet')}${T('จองก่อน จ่ายที่ผู้จัดในวันเดินทาง ยังไม่ตัดเงินตอนจอง')}</p>`;
      browse.querySelectorAll('[data-shelf]').forEach(startShelf);
    }
    function startShelf(box) {
      cars.set(box.dataset.shelf, C.carousel(box, { perView: { 0: 1.15, 560: 2.2, 900: 3, 1200: 4 }, gap: 16, arrows: true, dots: false, label: box.closest('[data-sec]')?.querySelector('h2')?.textContent || '' }));
    }
    /* a kind or a destination: its trips open under its row (the same one again closes them) */
    function togglePanel(kind, value, btn) {
      const panel = browse.querySelector(`[data-panel="${kind}"]`), row = btn.parentElement;
      const open = btn.getAttribute('aria-expanded') === 'true';
      row.querySelectorAll('[aria-expanded]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (open) { panel.hidden = true; panel.innerHTML = ''; return; }
      btn.setAttribute('aria-expanded', 'true');
      const all = list.filter((t) => (kind === 'kinds' ? t.category === value : t.city === value));
      let cat = 'all';
      const paint = () => {
        const shown = all.filter((t) => cat === 'all' || t.category === cat);
        const title = kind === 'kinds' ? catName(value) : T('กิจกรรมที่{place}', { place: placeName(value) });
        panel.innerHTML = `<div class="cn-ap__rhead"><div><h3 class="cn-h3">${esc(title)}</h3><p class="cn-muted">${acts(shown.length)}</p></div>
            <div class="cn-ap__pacts">${kind === 'places' ? `<a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/area/${slugOf(value)}">${icon('pin')}<span>${T('คู่มือ{place}', { place: esc(placeName(value)) })}</span></a>` : ''}${C.iconBtn('close', T('ปิด'), { size: 'sm', attrs: 'data-close' })}</div></div>
          ${kind === 'places' ? kindChips(all, cat, 'pcat') : ''}${grid(shown)}`;
        C.bindChips(panel, (name, v) => { if (name === 'pcat') { cat = v; paint(); } });
      };
      paint(); panel.hidden = false;
    }
    browse.addEventListener('click', (e) => {
      const k = e.target.closest('[data-kind]'); if (k) { togglePanel('kinds', k.dataset.kind, k); return; }
      const p = e.target.closest('[data-place]'); if (p) { togglePanel('places', p.dataset.place, p); return; }
      const x = e.target.closest('[data-close]');
      if (x) { const panel = x.closest('[data-panel]'); browse.querySelector(`[data-sec="${panel.dataset.panel}"] [aria-expanded="true"]`)?.setAttribute('aria-expanded', 'false'); panel.hidden = true; panel.innerHTML = ''; return; }
      const a = e.target.closest('[data-all]');
      if (a) {   /* a row ⇄ a grid of the same trips, where it is */
        const key = a.dataset.all, box = browse.querySelector(`[data-shelf="${key}"]`), open = a.getAttribute('aria-expanded') !== 'true';
        cars.get(key)?.destroy?.(); cars.delete(key);
        const trips = list.filter((t) => `c-${t.city}` === key);
        const fresh = document.createElement('div'); fresh.innerHTML = open ? `<div data-shelf="${key}" data-grid>${grid(trips)}</div>` : shelf(key, trips);
        box.replaceWith(fresh.firstElementChild);
        if (!open) startShelf(browse.querySelector(`[data-shelf="${key}"]`));
        a.setAttribute('aria-expanded', String(open));
        a.querySelector('span').textContent = open ? T('ย่อ') : T('ดูทั้งหมด {n}', { n: trips.length });
      }
    });

    /* a trip: its panel, in place */
    el.addEventListener('click', (e) => {
      const pk = e.target.closest('[data-package]');
      if (pk && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.button && !e.target.closest('.gk-lst__save, .gk-lst__nav, .gk-lst__dots')) {
        e.preventDefault();
        const p = packs.find((x) => x.id === pk.dataset.package && x.shopId === pk.dataset.pshop);
        if (p) openPackage(p, { anchor: pk });
        return;
      }
      const a = e.target.closest('[data-tour]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      if (e.target.closest('.gk-lst__save')) return;
      e.preventDefault();
      const t = list.find((x) => x.id === a.dataset.tour && x.city === a.dataset.tcity);   // a trip's slug is only unique within its destination
      if (t) openTour(t, { anchor: a });
    });

    Promise.all([allTours(), packagesOf().catch(() => [])]).then(([l, pk]) => {
      if (!alive) return;
      list = l; packs = pk;
      if (!l.length) { browse.innerHTML = C.empty('calendar', T('ยังไม่มีทริป'), T('ร้านในพื้นที่กำลังเพิ่มทริป กลับมาดูใหม่เร็วๆ นี้')); return; }
      drawBrowse(); showResults();
    }).catch(() => { if (alive) browse.innerHTML = C.empty('alert', T('โหลดทริปไม่สำเร็จ'), T('ลองใหม่อีกครั้งในอีกสักครู่'), `<button type="button" class="gk-btn gk-btn--primary" data-retry>${T('ลองอีกครั้ง')}</button>`); });
    browse.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) location.reload(); });

    return () => { alive = false; cars.forEach((c) => c?.destroy?.()); };
  },
};
