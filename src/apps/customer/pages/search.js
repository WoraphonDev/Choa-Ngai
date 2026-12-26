/* ผลการค้นหา — shops with a bike free for the dates: filters down the side, one card per shop with its best offer. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { FACILITIES, KINDS, MODELS, kindsOf, kindsFromLink, cityOf, specLine, shopCover, modelPhoto, facLabel, today, iso, addDays, closedFor } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { nativeAd, adCell } from '../../../ads.js';
import { shopMap, mapFailed, inArea } from '../../../map.js';
import { byRecommended } from '../../../rank.js';
import { PLACES } from '../../../data/places.js';
import { baht, icon, esc, searchBox, searchQuery, scoreBox, planTerms, termsHTML, dayRate, daysText, rangeText, closedText } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { pickName } from '../../../i18n.js';
import { openShopMap, openReviews } from './shop.js';
import { bindPriceWords, priceWords, savedTag, savedWords } from '../price-words.js';
import { dayPrice, loadProblem, shopTooShort } from '../../../page-words.js';

const PAGE = 6;
const blank = () => ({ price: null, plan: [], types: [], gears: [], score: [], fac: [] });   // types: the groups of catalog.js KINDS · gears: ['auto'] or nothing · score: one at most
/* kept between visits, so coming back from a shop shows the same list */
const view = { sort: 'rec', page: 1, f: blank(), map: false, follow: true, area: null, moreFac: false };   // area: the part of the map being searched
const AD_EVERY = 4;   // a sponsored place on top of the list, after the second shop, then after every fourth
/** n = how many shops are above the place */
const isAdSpot = (n) => n === 2 || (n > 2 && (n - 2) % AD_EVERY === 0);
const SORTS = [['rec', T('แนะนำ')], ['price', T('ราคาต่ำสุด')], ['score', T('คะแนนสูงสุด')], ['near', T('ใกล้ใจกลาง')]];
/* the budget slider runs to the dearest bike any shop rents (a day of it, booking fee included, as the cards say it), so no bike falls outside it */
const PRICE = { min: 100, max: Math.max(500, Math.ceil(Math.max(0, ...store.shops().flatMap((x) => x.fleet.map((l) => dayPrice(l) ?? 0))) / 100) * 100), step: 50 };
/* what a plan gives, only where shops sell more than one: with one plan every shop has it */
const PLAN_F = store.planOpen('full') || store.planOpen('nonref') ? [['free', T('ยกเลิกฟรี · จ่ายที่ร้าน')], ...(store.planOpen('full') ? [['full', T('รวมประกันเต็มรูปแบบ')]] : [])] : [];
const SCORE_F = [['8', T('8 ขึ้นไป')], ['9', T('9 ขึ้นไป')]];
/* the services travellers ask for most; the rest, and any the back office adds (catalog.facilities), open on a button */
const TOP_FAC = ['delivery', 'nopassport', 'helmet2', 'english', 'roadside'].filter((k) => FACILITIES[k]);
const MORE_FAC = Object.keys(FACILITIES).filter((k) => !TOP_FAC.includes(k));
/** what a filter is called, for the row of picked ones above the list */
const filterName = (g, v) => ({ plan: () => PLAN_F.find(([id]) => id === v)?.[1], types: () => KINDS.find(([id]) => id === v)?.[1], gears: () => T('เฉพาะเกียร์ออโต้'),
  score: () => T('คะแนน {n} ขึ้นไป', { n: v }), fac: () => facLabel(v), price: () => `${baht(view.f.price[0])} – ${baht(view.f.price[1])}` })[g]() ?? v;

/* a link's kinds of bikes are taken once for each time it is opened: the page's place in the browser's history is marked, so coming Back
   to it from a shop keeps what was picked since, while the same link pressed again, or a reload, filters again */
const VISIT = Math.random().toString(36).slice(2);
/** Take the search from the address (a shared link) into the store, once per change. */
function sync(route) {
  const q = route?.query; if (!q) return;
  const s = store.search(), t = today();
  const next = { city: q.has('city') ? (cityOf(q.get('city')) ? q.get('city') : '') : (q.has('from') ? '' : s.city), from: q.get('from') || s.from, to: q.get('to') || s.to, pick: q.get('pick') || s.pick, drop: q.get('drop') || s.drop };
  for (const k of ['pick', 'drop']) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next[k] || '')) next[k] = s[k];   // a time only, never markup from a link
  if (!/^\d{4}-\d\d-\d\d$/.test(next.from) || next.from < t) next.from = s.from >= t ? s.from : t;
  if (!/^\d{4}-\d\d-\d\d$/.test(next.to) || next.to < next.from) next.to = iso(addDays(next.from, 3));
  if (['city', 'from', 'to', 'pick', 'drop'].some((k) => next[k] !== s[k])) store.setSearch(next);
  if (q.get('type') && history.state?.cnTyped !== VISIT) {
    history.replaceState({ ...history.state, cnTyped: VISIT }, '');
    view.f = { ...blank(), types: kindsFromLink(q.get('type')) }; view.page = 1;
  }
}

/** Shops for a search and a set of filters → [{ shop, offers: [{ line, model, left, best }], soldOut }] */
/** how many bikes cost what per day for these dates (the cheapest plan of every free line), in 11 bars along the slider */
function priceBars(s) {
  const bars = Array(11).fill(0), w = (PRICE.max - PRICE.min) / bars.length;
  for (const shop of store.shops().filter((x) => !s.city || x.city === s.city)) for (const a of store.avail(shop, s)) {
    if (!a.left || !a.plans.length) continue;
    const per = Math.min(...a.plans.map((p) => p.payPerDay));
    bars[Math.min(bars.length - 1, Math.max(0, Math.floor((per - PRICE.min) / w)))] += a.left;
  }
  return bars;
}

function compute(s, f) {
  const out = [];
  for (const shop of store.shops()) {
    if (s.city && shop.city !== s.city) continue;
    if (f.score.length && shop.score < Math.min(...f.score.map(Number))) continue;
    if (f.fac.some((k) => !shop.facilities.includes(k))) continue;
    const all = store.avail(shop, s), matched = all.filter((a) => (!f.types.length || kindsOf(a.model).some((k) => f.types.includes(k))) && (!f.gears.length || f.gears.includes(a.model.gear)));
    if (!matched.length) continue;
    const open = matched.filter((a) => a.left > 0);
    if (!open.length) { if (!f.price && !f.plan.length) out.push({ shop, offers: [], soldOut: true, others: all.some((a) => a.left > 0), minDays: shopTooShort(matched, store.days()) }); continue; }   // others: only the bikes asked for are gone
    const offers = open.map((a) => {
      const plans = a.plans.filter((p) => (!f.plan.includes('free') || p.id !== 'nonref') && (!f.plan.includes('full') || p.id === 'full'));
      const best = [...plans].sort((x, y) => x.payTotal - y.payTotal)[0];
      return best && (!f.price || (best.payPerDay >= f.price[0] && best.payPerDay <= f.price[1])) ? { ...a, best } : null;
    }).filter(Boolean).sort((a, b) => a.best.payTotal - b.best.payTotal);
    if (offers.length) out.push({ shop, offers, soldOut: false });
  }
  const by = {
    price: (a, b) => a.offers[0].best.payTotal - b.offers[0].best.payTotal,
    score: (a, b) => b.shop.score - a.shop.score,
    near: (a, b) => a.shop.km - b.shop.km,
  }[view.sort];
  const free = out.filter((r) => !r.soldOut);
  return [...(by ? free.sort(by) : byRecommended(free, (r) => r.shop)), ...out.filter((r) => r.soldOut)];
}
const free = (s, f) => compute(s, f).filter((r) => !r.soldOut).length;
/** the best of the nearest destinations for the same days and the same filters; a place with none is left out */
const nearby = (s) => (PLACES.find((p) => p.city === s.city)?.nearby || []).slice(0, 2).map((n) => ({ n, best: compute({ ...s, city: n.city }, view.f).filter((r) => !r.soldOut).slice(0, 2) })).filter((x) => x.best.length);
/** How many shops have it among those the other filters leave (the number beside each filter). Groups of bikes and scores are one or
    another, so theirs is counted alone; services add up, so theirs comes on top of the ones picked. */
const countWith = (s, g, v) => free(s, { ...view.f, [g]: g === 'fac' || g === 'plan' ? [...new Set([...view.f[g], v])] : [v] });
/** Does any shop have it here on these days, whatever else is picked? One nobody has is not shown. Before the free bikes are in, by what the shops rent. */
const offered = (s, g, v) => (store.availReady(s) ? free(s, { ...blank(), [g]: [v] }) > 0 : store.shops().some((x) => (!s.city || x.city === s.city)
  && (g === 'fac' ? x.facilities.includes(v) : g === 'score' ? x.score >= Number(v) : g === 'plan' || x.fleet.some((l) => MODELS[l.model] && (g === 'types' ? kindsOf(MODELS[l.model]).includes(v) : MODELS[l.model].gear === v)))));
const activeCount = () => Object.entries(view.f).reduce((n, [k, v]) => n + (k === 'price' ? (v ? 1 : 0) : v.length), 0);

/* ---------- HTML ---------- */
const check = (g, v, name, sub = '') => `<label class="cn-chk"><input type="checkbox" data-g="${g}" value="${v}" ${view.f[g].includes(v) ? 'checked' : ''}><span>${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><em data-n="${g}:${v}"></em></label>`;
const scoreSeg = () => C.seg('score', [['', T('ทั้งหมด')], ...SCORE_F], view.f.score[0] || '');
const group = (name, title, inside) => `<fieldset class="cn-fgroup" data-group="${name}"><legend>${title}</legend>${inside}</fieldset>`;
const filtersHTML = () => `<div class="cn-filters__in">
  <div class="cn-fgroup cn-fgroup--price"><div data-price></div></div>
  ${PLAN_F.length ? group('plan', T('ตัวกรองยอดนิยม'), PLAN_F.map(([v, l]) => check('plan', v, l)).join('')) : ''}
  ${group('types', T('ประเภทรถ'), `${KINDS.map(([v, l, sub]) => check('types', v, l, sub)).join('')}<div class="cn-fauto">${check('gears', 'auto', T('เฉพาะเกียร์ออโต้'), T('สำหรับคนที่เข้าเกียร์ไม่เป็น'))}</div>`)}
  ${group('fac', T('บริการที่อยากได้'), `${TOP_FAC.map((k) => check('fac', k, facLabel(k))).join('')}<div class="cn-fmore" data-morefac>${MORE_FAC.map((k) => check('fac', k, facLabel(k))).join('')}</div>
    <button type="button" class="cn-fmorebtn" data-more aria-expanded="false"></button>`)}
  ${group('score', T('คะแนนรีวิว'), `<div class="cn-fscore" data-score>${scoreSeg()}</div>`)}
  <button type="button" class="gk-btn gk-btn--ghost gk-btn--block" data-clear>${icon('refresh')}<span>${T('ล้างตัวกรองทั้งหมด')}</span></button>
</div>`;
/** the picked filters, above the list: a press takes one off */
const pickedHTML = () => { const on = Object.entries(view.f).flatMap(([g, v]) => (g === 'price' ? (v ? [[g, '']] : []) : v.map((x) => [g, x])));
  return on.map(([g, v]) => { const name = esc(filterName(g, v)); return `<button type="button" class="gk-chip" data-off="${g}:${esc(v)}" aria-label="${T('เอาออก: {what}', { what: esc(filterName(g, v)) })}"><span>${name}</span>${icon('close')}</button>`; }).join(''); };

/** why a shop has no bike to show, in the list and on the map alike */
const whyNone = ({ shop, others, minDays }, s) => { const shut = closedFor(shop, s);
  return shut ? esc(closedText(shut)) : minDays && others ? T('รุ่นที่คุณกรองไว้ต้องเช่าอย่างน้อย {n} วันในวันรับรถนี้ ร้านยังมีรุ่นอื่นว่าง', { n: minDays }) : others ? T('รุ่นที่คุณกรองไว้เต็มในวันที่เลือก ร้านยังมีรุ่นอื่นว่าง') : minDays ? T('วันรับรถนี้ต้องเช่าอย่างน้อย {n} วัน', { n: minDays }) : T('รถเต็มทุกรุ่นในวันที่คุณเลือก ลองเปลี่ยนวันดู'); };

/* ad: false, or where the sponsored place is ('search_top' above the list, 'search_inline' between shops) */
function card({ shop, offers, soldOut, others, minDays }, s, days, { ad = false } = {}) {
  const o = offers[0], city = cityOf(shop.city);
  const href = `#/search/${shop.id}`;
  const more = offers.length - 1;
  return `<article class="cn-res ${soldOut ? 'is-sold' : ''} ${ad ? 'is-ad' : ''}" data-shop="${shop.id}" ${ad ? `data-sponsored="${shop.id}" data-placement="${ad}"` : ''}>
    <div class="cn-res__media">
      <a class="cn-res__photo" href="${href}" tabindex="-1" aria-hidden="true"><img src="${o ? modelPhoto(o.model, shop) : shopCover(shop)}" alt="" loading="lazy"></a>
      ${shop.recommended ? `<div class="cn-prefs"><span class="cn-pref" data-tip="${T('ร้านได้ป้ายนี้จากผลงาน 90 วัน: คะแนนรีวิว เช่าสำเร็จ ไม่ยกเลิกเอง คืนรถและตอบแชตทันเวลา')}${shop.plus ? ` · ${T('ร้านจ่ายเพื่ออันดับที่ดีขึ้น')}` : ''}">${icon('sparkle')}${T('ร้านแนะนำ')}</span>${shop.plus ? `<small class="cn-prefpaid">${T('ร้านจ่ายเพื่ออันดับที่ดีขึ้น')}</small>` : ''}</div>` : ''}
      <div class="cn-res__save">${C.likeBtn({ kind: 'heart', pressed: store.isSaved(shop.id), iconOnly: true, size: 'sm', label: T('บันทึก {name}', { name: shop.name }) })}</div>
    </div>
    <div class="cn-res__body">
      <div class="cn-res__head">
        <div class="cn-res__title">
          <h3><a href="${href}" ${ad ? 'rel="sponsored"' : ''}>${esc(shop.name)}</a>${ad ? `<span class="cn-adtag" data-tip="${T('ร้านนี้จ่ายเงินเพื่อแสดงในตำแหน่งนี้')}">${T('โฆษณา')}</span>` : ''}${shop.isNew ? C.tag(T('ร้านใหม่'), 'accent') : ''}</h3>
          <p class="cn-res__where"><button type="button" data-showmap="${shop.id}">${esc(shop.area)}, ${esc(city.name)}</button><button type="button" data-showmap="${shop.id}">${T('แสดงบนแผนที่')}</button><span>${T('ห่างจาก{place} {km} กม.', { place: esc(city.centre), km: shop.km })}</span></p>
        </div>
        <button type="button" class="cn-res__score" data-showrevs="${shop.id}" aria-label="${T('อ่านรีวิวทั้งหมด')} · ${esc(shop.name)}">${scoreBox(shop.score, shop.reviews)}</button>
      </div>
      <div class="cn-res__foot">
        ${o ? `<div class="cn-res__offer"><b>${esc(o.model.name)}</b><small>${esc(specLine(o.model))}</small>
          ${termsHTML(planTerms(o.best.id, shop, s).slice(0, 2))}
          <p class="cn-res__facs">${shop.facilities.slice(0, 3).map((k) => esc(facLabel(k))).join(' · ')}</p>
          ${o.left <= 2 ? `<p class="cn-left">${icon('zap')}${T(o.left === 1 ? 'เหลือเพียง {n} คันในราคานี้·1' : 'เหลือเพียง {n} คันในราคานี้', { n: o.left })}</p>` : ''}
          ${more > 0 ? `<p class="cn-res__more">${T(more === 1 ? 'และอีก {n} รุ่นที่ว่าง·1' : 'และอีก {n} รุ่นที่ว่าง', { n: esc(more) })}</p>` : ''}</div>`
        : `<p class="cn-res__soldout">${icon('info')}${whyNone({ shop, others, minDays }, s)}</p>`}
        <div class="cn-res__buy">
          ${o ? `<div class="cn-res__price"><small>${daysText(days)} ${T('· 1 คัน')}</small><span>${o.best.payWas ? `<s>${baht(o.best.payWas)}</s>` : ''}<b>${baht(o.best.payTotal)}</b></span><small>${dayRate(o.best.payPerDay, days, o.best.payTotal)} · ${priceWords(shop, o.best.total, o.best)}</small>${o.best.deal ? C.tag(`${o.best.deal.label} −${o.best.deal.pct}%`, 'good') : ''}${savedTag(o.best.feeSaved)}</div>
            <a class="gk-btn gk-btn--primary" href="${href}"><span>${T('ดูรถที่ว่าง')}</span>${icon('chevR')}</a>`
          : `<a class="gk-btn" href="${href}"><span>${T('ดูร้านนี้')}</span>${icon('chevR')}</a>`}
        </div>
      </div>
    </div>
  </article>`;
}

/* a drawn stand-in for the map until the real one is asked for (it loads a large library) */
const MAP_ART = `<svg class="cn-mapcard__art" viewBox="0 0 260 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="260" height="120" fill="#e3ede6"/><path d="M-10 88 C40 70 62 112 122 94 S212 60 270 80 V130 H-10z" fill="#bcdfe9"/><path d="M0 30 L260 52 M40 0 L70 120 M150 0 L132 120 M200 0 L226 120 M0 72 L110 60 L260 18" stroke="#fff" stroke-width="5" fill="none"/><path d="M0 30 L260 52 M150 0 L132 120" stroke="#f3d27a" stroke-width="2" fill="none"/><g style="fill:var(--gk-accent)"><circle cx="92" cy="44" r="7"/><circle cx="176" cy="66" r="7"/><circle cx="214" cy="30" r="5" opacity=".6"/><circle cx="52" cy="80" r="5" opacity=".6"/></g></svg>`;

export const searchParts = { view, blank, compute, card, nearby, countWith, offered, sync, filtersHTML, pickedHTML };   // for search-filters.test.js

export default {
  head: (sub, app, route) => {
    sync(route);
    const s = store.search(), city = cityOf(s.city);
    return { eyebrow: T('ผลการค้นหา'), title: city ? T('รถเช่าใน{city}', { city: city.name }) : T('รถเช่าทุกจุดหมาย'), sub: `${rangeText(s)} · ${daysText(store.days())} · ${T('รับ {pick} น. คืน {drop} น.', { pick: s.pick, drop: s.drop })}` };
  },

  body: (sub, app, route) => {
    sync(route);
    const city = cityOf(store.search().city);
    return `<div class="cn-sp">
    <div class="cn-band" data-rise><div id="cn-search"></div></div>
    <nav class="cn-trail" aria-label="${T('ตำแหน่ง')}"><a href="#/home">${T('หน้าแรก')}</a>${icon('chevR')}<a href="#/search" data-all>${T('ประเทศไทย')}</a>${city ? `${icon('chevR')}<a href="#/area/${PLACES.find((p) => p.city === city.id)?.id}">${esc(city.name)}</a>` : ''}${icon('chevR')}<span>${T('ผลการค้นหา')}</span></nav>
    <div class="cn-results">
      <aside class="cn-side" aria-label="${T('แผนที่และตัวกรอง')}">
        <button type="button" class="cn-mapcard" data-map-toggle>${MAP_ART}<span class="gk-btn gk-btn--primary gk-btn--sm">${icon('pin')}<span>${T('แสดงบนแผนที่')}</span></span></button>
        <div class="cn-filters"><p class="cn-filters__title">${T('กรองตาม')}</p>${filtersHTML()}</div>
        <div id="cn-guide"></div>
      </aside>
      <div class="cn-results__main">
        <div class="cn-toolbar">
          <h2 class="cn-toolbar__count" aria-live="polite" id="cn-count"></h2>
          <div class="cn-toolbar__btns">
            <button type="button" class="gk-btn gk-btn--sm" data-map-toggle>${icon('pin')}<span>${T('แสดงบนแผนที่')}</span></button>
            <button type="button" class="gk-btn gk-btn--sm" id="cn-fbtn">${icon('filter')}<span>${T('ตัวกรอง')}</span><i class="gk-badge" hidden></i></button>
          </div>
        </div>
        <div class="cn-sortrow"><span>${T('เรียงตาม')}</span><div class="cn-sort">${C.seg('sort', SORTS, view.sort, { size: 'sm' })}</div></div>
        <p class="cn-rank" id="cn-rank" ${view.sort === 'rec' ? '' : 'hidden'}>${icon('info')}<span>${T('อันดับ "แนะนำ" แสดงร้านแนะนำที่จ่ายเพื่ออันดับที่ดีขึ้นก่อน ตามด้วยร้านแนะนำอื่น แล้วร้านทั่วไป แต่ละกลุ่มเรียงตามคะแนนและจำนวนรีวิว ร้านที่มีป้าย "โฆษณา" จ่ายเงินเพื่อแสดงในตำแหน่งนั้น')}</span></p>
        <div class="cn-picked" id="cn-picked" role="group" aria-label="${T('ตัวกรองที่เลือกอยู่')}" hidden></div>
        <div id="cn-note"></div>
        <div id="cn-list" class="cn-list"></div>
        <div id="cn-pager" class="cn-pager"></div>
        <div id="cn-near"></div>
      </div>
    </div>
    <div class="cn-mv" id="cn-mv" role="dialog" aria-modal="true" aria-label="${T('แผนที่ร้านเช่า')}" hidden>
      <header class="cn-mv__bar">
        <button type="button" class="gk-btn gk-btn--sm" data-map-close aria-label="${T('กลับไปรายการ')}">${icon('chevL')}<span>${T('กลับไปรายการ')}</span></button>
        <b id="cn-mv-count"></b>
        <button type="button" class="gk-btn gk-btn--sm" data-filters>${icon('filter')}<span>${T('ตัวกรอง')}</span><i class="gk-badge" hidden></i></button>
      </header>
      <div class="cn-mv__body">
        <div class="cn-mv__list" id="cn-mv-list"></div>
        <div class="cn-mv__map">
          <div class="cn-mapbox" id="cn-map"></div>
          <div class="cn-mv__tools"><label class="cn-chk"><input type="checkbox" id="cn-follow" ${view.follow ? 'checked' : ''}><span>${T('ค้นหาเมื่อเลื่อนแผนที่')}</span></label><button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" id="cn-area-clear" hidden>${icon('refresh')}<span>${T('แสดงทุกร้าน')}</span></button></div>
        </div>
      </div>
    </div></div>`;
  },

  mount(el, sub, app) {
    if (!el.querySelector('#cn-list')) return;
    const off = [];
    /* a result's map and reviews open right here, over the results (never the shop page scrolled to them) */
    const inPlace = (e) => {
      const m = e.target.closest('[data-showmap]'), r = e.target.closest('[data-showrevs]');
      if (m) openShopMap(store.shop(m.dataset.showmap), m); else if (r) openReviews(store.shop(r.dataset.showrevs));
    };
    el.addEventListener('click', inPlace); off.push(() => el.removeEventListener('click', inPlace), bindPriceWords(el));
    const s = store.search();
    const days = store.days();
    let list = [];
    let pager = null;
    const listEl = el.querySelector('#cn-list'), countEl = el.querySelector('#cn-count'), noteEl = el.querySelector('#cn-note');
    const sliders = new Set();
    let ads = [], map = null, mapRun = 0, mapWait = false, pins = [], watch = null;
    const mapEl = el.querySelector('#cn-map'), mapWrap = el.querySelector('#cn-mv'), clearArea = el.querySelector('#cn-area-clear'), miniEl = el.querySelector('#cn-mv-list');
    let mapBackground = [];
    const blockMapBackground = (blocked) => {
      if (blocked && !mapBackground.length) {
        mapBackground = [...document.querySelectorAll('#app, .cn-lqwrap')].filter((node) => !node.inert);
        mapBackground.forEach((node) => { node.inert = true; });
      } else if (!blocked) {
        mapBackground.forEach((node) => { node.inert = false; });
        mapBackground = [];
      }
    };
    /* leaving the page with the map open: next time the list shows first, and the window scrolls again */
    off.push(() => { ads.forEach((a) => a?.destroy?.()); watch?.disconnect(); mapRun++; map?.destroy(); view.map = false; view.area = null; blockMapBackground(false); document.documentElement.classList.remove('cn-mapopen'); });
    const pickMini = (id, scroll) => miniEl.querySelectorAll('.cn-mini').forEach((c) => { const on = c.dataset.shop === id; c.classList.toggle('is-picked', on); if (on && scroll) c.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); });
    /* the shops beside the map: small cards, every one of them (no pages here) */
    const mini = ({ shop, offers, others, minDays }) => { const o = offers[0]; return `<a class="cn-mini ${o ? '' : 'is-sold'}" href="#/search/${shop.id}" data-shop="${shop.id}">
      <img src="${o ? modelPhoto(o.model, shop) : shopCover(shop)}" alt="" loading="lazy">
      <span class="cn-mini__body"><span class="cn-mini__top"><b>${esc(shop.name)}</b>${shop.reviews ? `<span class="cn-score__n">${shop.score.toFixed(1)}</span>` : scoreBox(0, 0, { size: 'sm' })}</span>
        <small>${esc(shop.area)}, ${esc(cityOf(shop.city).name)}${shop.reviews ? ` · ${shop.reviews} ${T('รีวิว')}` : ''}</small>
        ${o ? `<small>${esc(o.model.name)}</small><small class="cn-mini__why">${planTerms(o.best.id, shop, s)[0].text}</small><span class="cn-mini__price">${o.best.payWas ? `<s>${baht(o.best.payWas)}</s>` : ''}<b>${baht(o.best.payTotal)}</b><small>${daysText(days)}</small></span>${o.best.feeSaved ? `<small>${savedWords(o.best.feeSaved)}</small>` : ''}` : `<small class="cn-mini__why">${whyNone({ shop, others, minDays }, s)}</small>`}</span></a>`; };

    /* the map: one pin per shop; a pin picks the shop's card in the list and opens the same card over the map.
       It stays while filters change (pins are swapped in place); moving it searches the part on screen. */
    const points = () => pins.map((r) => { const o = r.offers[0], sh = r.shop; return {
      id: sh.id, at: sh.at, shape: 'pin', title: o ? `${sh.name} ${baht(o.best.payTotal)}` : `${sh.name} (${closedFor(sh, s) ? T('ร้านปิด') : r.minDays ? T('อย่างน้อย {n} วัน', { n: r.minDays }) : r.others ? T('รุ่นที่กรองไว้เต็ม') : T('รถเต็ม')})`, tone: o ? '' : 'sold',
      /* a phone shows the picked shop's card along the lower edge, so a pop-up over the small map would only repeat it */
      html: innerWidth <= 760 ? '' : mini(r),
    }; });
    const drawMap = () => {
      mapWrap.hidden = !view.map;
      document.documentElement.classList.toggle('cn-mapopen', view.map);
      blockMapBackground(view.map);
      if (!view.map) { mapRun++; mapWait = false; map?.destroy(); map = null; return; }
      const openN = list.filter((r) => !r.soldOut).length, c0 = cityOf(s.city);
      mapWrap.querySelector('#cn-mv-count').innerHTML = `${view.area ? T('บริเวณที่เห็นบนแผนที่') : c0 ? esc(c0.name) : T('ทุกจุดหมาย')}: ${T('{n} ร้านที่มีรถว่าง', { n: `<em>${esc(openN)}</em>` })}`;
      miniEl.innerHTML = list.length ? list.map(mini).join('') : `<p class="cn-mv__empty">${T('ไม่มีร้านในบริเวณนี้ ลองเลื่อนหรือย่อแผนที่')}</p>`;
      if (map) { map.setPoints(points(), { fit: !view.area }); return; }
      if (!mapWait) startMap();   // on its way: it takes the pins of the moment when it is there
    };
    const startMap = () => {
      const run = ++mapRun, city = cityOf(s.city);
      mapWait = true; mapEl.innerHTML = '';
      shopMap(mapEl, { points: points(), centre: city ? { at: city.at, name: city.centre } : null, zoom: city ? 12 : 5, cooperative: false, pad: () => (innerWidth <= 760 ? { bottom: 190, left: 40, right: 40 } : {}),
        onPick: (id) => pickMini(id, true),
        onMove: (area) => { if (!view.follow) return; view.area = area; view.page = 1; draw(); } })
        .then((m) => { if (run !== mapRun) { m.destroy(); return; } mapWait = false; map = m; m.setPoints(points(), { fit: !view.area }); })
        .catch(() => { if (run === mapRun) mapFailed(mapEl, startMap); });   // the wait stays on: only its button tries again, not every filter
    };

    /* the search box on top: a new search is a new address, so Back returns to the old one */
    const box = searchBox(el.querySelector('#cn-search'), {
      compact: true,
      onSearch: (v) => {
        const before = location.hash;
        store.setSearch(v); view.page = 1; view.area = null;
        app.go(`search?${searchQuery()}`);
        if (location.hash === before) app.refresh();
      },
    });
    off.push(() => box.destroy());

    /* results */
    const draw = () => {
      pins = compute(s, view.f);
      const within = view.map && view.area;
      list = within ? pins.filter((r) => inArea(r.shop.at, view.area)) : pins;
      const open = list.filter((r) => !r.soldOut);
      const city = cityOf(s.city);
      countEl.innerHTML = `${within ? T('บริเวณที่เห็นบนแผนที่') : city ? esc(city.name) : T('ทุกจุดหมาย')}: ${T('พบ {n} ร้านที่มีรถว่าง', { n: `<b>${open.length}</b>` })}`;
      clearArea.hidden = !within;
      const pages = Math.max(1, Math.ceil(list.length / PAGE)); view.page = Math.min(view.page, pages);
      const shown = list.slice((view.page - 1) * PAGE, view.page * PAGE);
      ads.forEach((a) => a?.destroy?.()); ads = []; watch?.disconnect();
      /* sponsored places: shops that pay for them, only when they have a bike for this search and the list is sorted
         "แนะนำ". On top of the list, after the second shop and then after every fourth. A shop shows once on a page: the
         one on top leaves its own card out of the list below (the heading's count and the cards agree), and a place in
         the list goes to a paying shop that is not on this page. A place no shop takes gets a brand sponsor's ad
         (THIRD_PARTY_SPONSORS), in any sort: those move no shop. */
      const bid = (r) => store.adBid(r.shop.id);   // a higher bid gets the earlier place (on the API: the order it gives)
      const paying = open.filter((r) => r.shop.ads).sort((a, b) => bid(b) - bid(a));
      const used = new Set();
      const sponsored = (where, skip = new Set()) => {
        const r = paying.find((x) => !used.has(x.shop.id) && !skip.has(x.shop.id)); if (!r) return '';
        used.add(r.shop.id);
        return card(r, s, days, { ad: where });
      };
      const top = view.sort !== 'rec' ? '' : sponsored('search_top');
      const rest = shown.filter((r) => !used.has(r.shop.id)), onPage = new Set(rest.map((r) => r.shop.id));
      const spot = (i) => (!isAdSpot(i + 1) ? '' : (view.sort === 'rec' && sponsored('search_inline', onPage)) || adCell('feed', 'cn-adcell--row'));
      listEl.innerHTML = shown.length ? top + rest.map((r, i) => card(r, s, days) + spot(i)).join('')
        : C.empty('search', T('ไม่พบร้านที่ตรงกับตัวกรอง'), T('ลองเอาตัวกรองบางข้อออก หรือเปลี่ยนวันที่'), C.btn(T('ล้างตัวกรอง'), { variant: 'primary', attrs: 'data-clear' }));
      listEl.querySelectorAll('.gk-lk').forEach((b) => C.likeButton(b, { onChange: (on) => {
        const id = b.closest('[data-shop]').dataset.shop; store.setSaved(id, on);
        toast(on ? T('บันทึกร้านนี้ไว้แล้ว') : T('เอาออกจากร้านที่บันทึกแล้ว'), { icon: 'heart' });
      } }));
      listEl.querySelectorAll('[data-ad]').forEach((cell, n) => ads.push(nativeAd(cell, 'feed', { city: s.city || undefined, n })));
      /* a sponsored place counts as seen when half of it is on screen for a second */
      const timers = new Map();
      watch = new IntersectionObserver((entries) => entries.forEach((e) => {
        const id = e.target.dataset.sponsored;
        if (e.isIntersecting && !timers.has(e.target)) timers.set(e.target, setTimeout(() => { store.adSeen(`shop:${id}`, 'views', e.target.dataset.placement); watch?.unobserve(e.target); }, 1000));
        else if (!e.isIntersecting) { clearTimeout(timers.get(e.target)); timers.delete(e.target); }
      }), { threshold: 0.5 });
      listEl.querySelectorAll('[data-sponsored]').forEach((c) => watch.observe(c));
      /* a guide page exists for some places */
      const guide = PLACES.find((p) => p.city === s.city);
      el.querySelector('#cn-guide').innerHTML = guide ? `<a class="cn-guide" href="#/area/${guide.id}">${icon('book')}<span><b>${T('คู่มือเช่ามอเตอร์ไซค์{place}', { place: esc(pickName(guide.name.th, guide.name.en)) })}</b><small>${T('ราคาตามประเภทรถ จุดรับรถ และคำถามที่พบบ่อย')}</small></span>${icon('chevR')}</a>` : '';
      drawMap();
      /* few shops here: the best of the nearest destinations for the same dates, so the page is not a dead end */
      const nearEl = el.querySelector('#cn-near');
      const around = !within && s.city && list.length <= 4 && view.page === 1 ? nearby(s) : [];
      nearEl.innerHTML = around.map(({ n, best }) => {
        return `<section class="cn-alsonear"><div class="cn-alsonear__head"><h3>${T('ร้านใน{place}สำหรับวันที่เดียวกัน', { place: esc(pickName(n.name.th, n.name.en)) })}</h3><span>${T('ห่างจาก{place} {km} กม.', { place: esc(city.name), km: n.km.toLocaleString('en-US') })}</span><a href="#/search" data-go-city="${n.city}">${T('ดูทั้งหมดใน{place}', { place: esc(pickName(n.name.th, n.name.en)) })}${icon('chevR')}</a></div>
          <div class="cn-list">${best.map((r) => card(r, { ...s, city: n.city }, days)).join('')}</div></section>`;
      }).join('');
      nearEl.querySelectorAll('.gk-lk').forEach((b) => C.likeButton(b, { onChange: (on) => store.setSaved(b.closest('[data-shop]').dataset.shop, on) }));
      nearEl.querySelectorAll('[data-go-city]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); store.setSearch({ city: a.dataset.goCity }); view.page = 1; view.area = null; app.go(`search?${searchQuery()}`); }));
      /* how busy the dates are: a true number from the same availability the cards use */
      const all = compute(s, blank());
      const units = all.reduce((n, r) => n + r.shop.fleet.reduce((a, l) => a + l.units, 0), 0);
      const left = all.reduce((n, r) => n + store.avail(r.shop, s).reduce((a, x) => a + x.left, 0), 0);
      const busy = units ? Math.round((1 - left / units) * 100) : 0;
      noteEl.innerHTML = busy >= 45 && open.length ? `<p class="cn-busy">${icon('zap')}<span>${T(city ? '<b>{pct}% ของรถใน{city}ถูกจองแล้ว</b>ในวันที่คุณเลือก จองล่วงหน้าเพื่อให้ได้รุ่นที่ต้องการ' : '<b>{pct}% ของรถถูกจองแล้ว</b>ในวันที่คุณเลือก จองล่วงหน้าเพื่อให้ได้รุ่นที่ต้องการ', { pct: esc(busy), city: esc(city?.name ?? '') })}</span></p>` : '';
      pager?.destroy?.(); pager = null;
      const pEl = el.querySelector('#cn-pager'); pEl.innerHTML = '';
      if (list.length > PAGE) pager = C.pagination(pEl, { total: list.length, pageSize: PAGE, page: view.page, sizes: null, info: true, onChange: (p) => { view.page = p; draw(); el.querySelector('.cn-results').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
      const n = activeCount(); [...el.querySelectorAll('#cn-fbtn .gk-badge'), ...mapWrap.querySelectorAll('[data-filters] .gk-badge')].forEach((badge) => { badge.hidden = !n; badge.textContent = n; });
      document.querySelectorAll('.cn-filters__in').forEach(paintCounts);
      const picked = el.querySelector('#cn-picked'); picked.innerHTML = pickedHTML(); picked.hidden = !n;
    };
    /* the panel after any change: what is picked, how many shops each has, what nobody here has (left out) and what the other filters rule out (dimmed, in its place) */
    const paintCounts = (root) => {
      const ready = store.availReady(s);
      root.querySelectorAll('[data-n]').forEach((em) => {
        const [g, v] = em.dataset.n.split(':'), on = view.f[g].includes(v), n = ready ? countWith(s, g, v) : null, row = em.closest('.cn-chk');
        em.textContent = n == null ? '' : T(n === 1 ? '{n} ร้าน·1' : '{n} ร้าน', { n }); row.querySelector('input').checked = on;
        row.classList.toggle('is-none', n === 0 && !on); row.hidden = !on && !offered(s, g, v);
      });
      /* the other services: closed, except the ones picked */
      const more = [...root.querySelectorAll('[data-morefac] .cn-chk')].filter((x) => !x.hidden), btn = root.querySelector('[data-more]'), rest = more.filter((x) => !x.querySelector('input').checked);
      if (!view.moreFac) rest.forEach((x) => { x.hidden = true; });
      btn.hidden = !rest.length; btn.setAttribute('aria-expanded', view.moreFac); btn.textContent = view.moreFac ? T('ย่อบริการอื่น') : T('ดูบริการอื่นอีก {n} อย่าง', { n: rest.length });
      root.querySelector('.cn-fauto').hidden = root.querySelector('.cn-fauto .cn-chk').hidden;
      /* the score: drawn again only when it is not what the buttons say, so the thumb slides when they are pressed */
      const box = root.querySelector('[data-score]'), now = view.f.score[0] || '';
      if (box.querySelector('[aria-pressed="true"]')?.dataset.v !== now) { box.innerHTML = scoreSeg(); wireScore(box); }
      box.querySelectorAll('[data-v]').forEach((b) => { const v = b.dataset.v; if (!v) return; b.hidden = v !== now && !offered(s, 'score', v); b.classList.toggle('is-none', ready && v !== now && !countWith(s, 'score', v)); });
      root.querySelectorAll('[data-group]').forEach((x) => { x.hidden = ![...x.querySelectorAll('.cn-chk, [data-score] [data-v]:not([data-v=""])')].some((y) => !y.hidden); });
    };
    /* a filter pressed far down its column can leave a list that ended above the screen: come up just enough to see its last shop.
       While any of the list is in sight the page stays where it is. */
    const redraw = (from) => {
      view.page = 1; draw();
      if (!from.closest('.cn-side') || view.map) return;
      const top = (document.querySelector('.gk-top')?.offsetHeight || 0) + 12, shops = listEl.querySelectorAll('.cn-res'), rows = shops.length ? [...shops] : [...listEl.children], seen = rows.some((x) => { const b = x.getBoundingClientRect(); return Math.min(b.bottom, innerHeight) - Math.max(b.top, top) >= Math.min(120, b.height); });
      const last = seen ? null : rows.at(-1)?.getBoundingClientRect(); if (last) scrollBy({ top: last.top - top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    };
    const wireScore = (box) => C.bindSeg(box, (name, v) => { view.f.score = v ? [v] : []; redraw(box); });

    /* filters: the same panel in the side column and, on a phone, in a bottom sheet */
    const wire = (root) => {
      const slider = C.rangeSlider(root.querySelector('[data-price]'), {
        ...PRICE, value: view.f.price || [PRICE.min, PRICE.max], minGap: 100, format: baht, label: T('งบประมาณต่อวัน'), histogram: priceBars(s),
        onChange: ([lo, hi]) => { view.f.price = lo <= PRICE.min && hi >= PRICE.max ? null : [lo, hi]; redraw(root); },
      });
      sliders.add(slider);
      const ac = new AbortController();
      root.addEventListener('change', (e) => {
        const g = e.target.dataset?.g; if (!g) return;
        view.f[g] = e.target.checked ? [...new Set([...view.f[g], e.target.value])] : view.f[g].filter((x) => x !== e.target.value);
        if (g === 'fac' && MORE_FAC.includes(e.target.value)) view.moreFac = true;   // one let go of stays where it is
        redraw(root);
      }, { signal: ac.signal });
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-clear]')) clear(root);
        else if (e.target.closest('[data-more]')) { view.moreFac = !view.moreFac; document.querySelectorAll('.cn-filters__in').forEach(paintCounts); }
      }, { signal: ac.signal });
      wireScore(root.querySelector('[data-score]')); paintCounts(root);
      return () => { ac.abort(); slider?.destroy?.(); sliders.delete(slider); };
    };
    const clear = (from = listEl) => {
      view.f = blank();
      sliders.forEach((sl) => sl?.set?.([PRICE.min, PRICE.max], { silent: true }));
      redraw(from);
    };
    el.querySelector('#cn-picked').addEventListener('click', (e) => {
      const b = e.target.closest('[data-off]'); if (!b) return;
      const [g, v] = b.dataset.off.split(':'), at = [...b.parentElement.children].indexOf(b);
      if (g === 'price') { view.f.price = null; sliders.forEach((sl) => sl?.set?.([PRICE.min, PRICE.max], { silent: true })); } else view.f[g] = view.f[g].filter((x) => x !== v);
      view.page = 1; draw();
      const left = el.querySelectorAll('#cn-picked [data-off]'); (left[Math.min(at, left.length - 1)] || el.querySelector('#cn-fbtn:not([hidden])'))?.focus({ preventScroll: true });   // the keyboard stays in the row
    });
    off.push(wire(el.querySelector('.cn-filters')));
    listEl.addEventListener('click', (e) => { if (e.target.closest('[data-clear]')) clear(); });
    el.querySelectorAll('#cn-fbtn, [data-filters]').forEach((fb) => fb.addEventListener('click', () => {
      let unwire = null;
      drawer({
        title: T('ตัวกรอง'), body: C.raw(filtersHTML()), foot: C.raw(C.btn(T('ดูผลลัพธ์'), { variant: 'primary', block: true, attrs: 'data-close' })),
        onMount: (d) => { unwire = wire(d); },
        onClose: () => unwire?.(),
      });
    }));

    C.bindSeg(el.querySelector('.cn-sort'), (name, v) => { view.sort = v; view.page = 1; el.querySelector('#cn-rank').hidden = v !== 'rec'; draw(); });
    listEl.addEventListener('click', (e) => { const c = e.target.closest('[data-sponsored]'); if (c && e.target.closest('a')) store.adSeen(`shop:${c.dataset.sponsored}`, 'clicks', c.dataset.placement); });
    el.querySelector('#cn-follow').addEventListener('change', (e) => { view.follow = e.target.checked; if (!view.follow && view.area) { view.area = null; draw(); } });
    clearArea.addEventListener('click', () => { view.area = null; view.page = 1; draw(); });
    let mapAnchor;
    const setMap = (on, anchor) => {
      if (on) mapAnchor = anchor;
      view.map = on; if (!on) view.area = null;
      draw();
      (on ? mapWrap.querySelector('[data-map-close]') : mapAnchor)?.focus({ preventScroll: true });
    };
    el.querySelectorAll('[data-map-toggle]').forEach((b) => b.addEventListener('click', () => setMap(true, b)));
    mapWrap.querySelector('[data-map-close]').addEventListener('click', () => setMap(false));
    const onKey = (e) => { if (e.key === 'Escape' && view.map && !document.querySelector('.gk-drawer, .gk-modal')) setMap(false); };
    document.addEventListener('keydown', onKey); off.push(() => document.removeEventListener('keydown', onKey));
    miniEl.addEventListener('pointerover', (e) => { const c = e.target.closest('.cn-mini'); if (c) map?.highlight(c.dataset.shop); });
    el.querySelector('[data-all]')?.addEventListener('click', (e) => { e.preventDefault(); store.setSearch({ city: '' }); view.page = 1; view.area = null; const before = location.hash; app.go(`search?${searchQuery()}`); if (location.hash === before) app.refresh(); });
    /* the map view fills the window (position: fixed), and that only holds outside the page: while the shell slides a
       page in it puts a transform on it, and a fixed box inside a transformed one is sized to that box instead, so the
       map came out as tall as the whole page with its pins far off screen. Everything above is already wired to it. */
    document.body.append(mapWrap); off.push(() => mapWrap.remove());
    /* on the API the free bikes and prices for these dates come first (one call for every shop) */
    let alive = true; off.push(() => { alive = false; });
    /* the price bars count the free bikes, known only once availability is in: redrawn then, as the kit draws them */
    const paintBars = () => {
      const bars = priceBars(s), top = Math.max(...bars) || 1;
      el.querySelectorAll('.gk-rs__hist').forEach((h) => [...h.children].forEach((b, i) => { b.style.height = `${Math.max(4, ((bars[i] || 0) / top) * 100)}%`; }));
    };
    if (store.availReady(s)) draw();
    else {
      listEl.innerHTML = T('<p class="cn-loading">กำลังหารถว่าง…</p>');
      store.loadAvail(s).then(() => { if (alive) { draw(); paintBars(); } }, (e) => { if (alive) listEl.innerHTML = C.empty('alert', T('โหลดรถว่างไม่สำเร็จ'), esc(loadProblem(e)), `<a class="gk-btn gk-btn--primary" href="${esc(location.hash)}">${T('ลองอีกครั้ง')}</a>`); });
    }
    return () => { off.forEach((f) => f()); pager?.destroy?.(); };
  },
};
