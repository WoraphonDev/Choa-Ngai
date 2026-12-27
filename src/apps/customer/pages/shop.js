/* หน้าร้าน (#/search/<shop>) — photos, what the shop offers, the availability table (bike × rate plan × how many),
   reviews out of 10, the shop's rules and questions people ask. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, drawer, toast, lightbox, shareBtn, shareButton } from '@gecko-ui-kit/overlays';
import { PLANS, MODELS, cityOf, specLine, bigBike, shopPhotos, shopCover, modelPhotos, facLabel, facIcon, scoreWord, insurancePerDay, gearLabel, hoursLine, closedFor } from '../../../data/catalog.js';
import { store, price } from '../../../store.js';
import { nativeAd, adCell } from '../../../ads.js';
import { shopMap, mapFailed } from '../../../map.js';
import { baht, icon, esc, shopMini, searchBox, searchQuery, scoreBox, planTerms, termsHTML, dayRate, daysText, bikesText, rangeText, dDM, dDMY, BRAND, closedText } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';
import { LANG, pageLang } from '../../../i18n.js';
import { translate } from '../../../i18n/translate.js';
import { PLACES } from '../../../data/places.js';
import { shopHead } from '../../../seo-titles.js';
import { publicPath } from '../../../seo-path.js';
import { SETTINGS, REVIEW_BANDS } from '../../../config.js';
import { PAY, inDays } from '../../../pay-words.js';
import { nearbyOf } from '../../../data/nearby.js';
import { ruleLines, BIG_BIKE_CC } from '../../../data/rules.js';
import { questionsSection, mountQuestions } from './shop-questions.js';
import { mountTourList } from '../tours-ui.js';
import { mountPackageList } from '../packages-ui.js';
import { bindPriceWords, priceWords, savedTag } from '../price-words.js';
import { cheapest as fromPrice, forOneDay, loadProblem, shopTooShort, tooShort } from '../../../page-words.js';

/** a shop's cancellation terms in words (its own, partner › เงื่อนไขการยกเลิก): { free, after } */
export function cancelWords(shop) {
  const h = shop.cancelHours ?? 24;
  const free = h === 0 ? T('ยกเลิกฟรีจนถึงเวลารับรถ') : inDays(T('ยกเลิกฟรีก่อนรับรถ {h} ชม.', { h }));
  return { free, after: T('หลังจากนั้นไม่คืนค่าจอง ไม่มีค่ายกเลิกอื่น') };
}


const current = (route) => store.shop(route?.params?.shop || '');
/* the title and h1 the server sent for this shop (server/seo.js), in the page's language */
const words = (shop, l = pageLang()) => shopHead(l, { name: l === 'th' ? shop.nameTh ?? shop.name : translate('en', shop.en || shop.name), city: PLACES.find((p) => p.city === shop.city)?.name[l] ?? cityOf(shop.city).name });
/** how much cheaper the non-refundable plan is at this shop for a model: the shop's own discount (shop.rate_plans) */
const nonrefPct = (shop, model) => Math.round(shop.fleet.find((l) => l.model === model)?.planPct?.nonref ?? shop.nonrefPct ?? 10);
/* bikes one account may have at a shop on the same days (booking.max_open_bikes_per_shop): the server counts its other bookings too */
const maxQty = () => SETTINGS['booking.max_open_bikes_per_shop'];
/* the bar of the page's parts that stays under the top bar, as on a hotel's page: [section id (#cn-<id>), label] */
const SECTIONS = () => [['overview', T('ภาพรวม')], ['avail', T('รถและราคา')], ['reviews', T('รีวิว')], ['facilities', T('บริการของร้าน')], ['rules', T('กฎของร้าน')], ['where', T('ที่ตั้ง')], ['qa', T('ถาม–ตอบ')], ['faqs', T('คำถามที่พบบ่อย')]];
/* "booked N times in the last 24 hours" shows from this many (one booking says little) */
const DEMAND_MIN = 2;
/* the review topics' names (the words each one looks for are in src/config.js) */
const TOPIC_LABEL = () => ({ bike: T('สภาพรถ'), helmet: T('หมวกกันน็อก'), pickup: T('การรับ-คืนรถ'), delivery: T('ส่งรถถึงที่พัก'), deposit: T('มัดจำและพาสปอร์ต'), price: T('ราคา'), staff: T('พนักงาน') });
/* the services renters ask about first, for the short row near the top; the full list is grouped further down */
const POPULAR = ['delivery', 'helmet2', 'nopassport', 'roadside', 'port', 'english', 'newbikes', 'late', 'card', 'rain', 'holder', 'luggage'];
const kmText = (km) => (km < 1 ? T('{m} ม.', { m: Math.max(10, Math.round(km * 100) * 10) }) : T('{km} กม.', { km: km < 10 ? km.toFixed(1) : Math.round(km) }));

/* everything the shop offers in groups, as a hotel's facilities are: what the catalog knows of every shop (hours,
   fleet, payment) and the services this shop ticked */
function facGroups(shop) {
  const has = (k) => shop.facilities.includes(k), fac = (...ks) => ks.filter(has).map((k) => (shop.facNotes?.[k] ? [facLabel(k), shop.facNotes[k]] : facLabel(k)));   // [label, the shop's note] (0060)
  return [
    ['key', T('การรับ-คืนรถ'), [hoursLine(shop), ...(shop.closures || []).slice(0, 3).map((k) => T('ปิด {when} · {why}', { when: k.from === k.to ? dDMY(k.from) : `${dDM(k.from)} – ${dDMY(k.to)}`, why: k.reason })), ...fac('delivery', 'port', 'late', 'luggage')]],
    ['sparkle', T('ของที่ให้ใช้ฟรี'), fac('helmet2', 'rain', 'holder')],
    ['moto', T('รถและความช่วยเหลือ'), [T('รถ {bikes} คัน {models} รุ่น', { bikes: shop.fleet.reduce((n, l) => n + l.units, 0), models: shop.fleet.length }), ...fac('newbikes', 'roadside')]],
    ['wallet', T('การชำระเงินและเอกสาร'), [T('เงินสด โอนเงิน/พร้อมเพย์'), ...fac('card', 'nopassport')]],
    ['globe', T('ภาษาที่พนักงานพูด'), [T('ภาษาไทย'), ...(has('english') ? [shop.facNotes?.english ? ['English', shop.facNotes.english] : 'English'] : [])]],
  ].filter(([, , items]) => items.length);
}

/* one line of a group: a label, or [label, the shop's own note] (0060) */
const facItem = (x) => (Array.isArray(x) ? `<li>${icon('check')}<span>${esc(x[0])}<small class="cn-facnote">${esc(x[1])}</small></span></li>` : `<li>${icon('check')}${esc(x)}</li>`);

/* a review in the "what renters liked" strip: short, the rest is in the panel of all reviews */
const reviewCard = (r) => `<article class="cn-revcard"><div class="cn-rev__who">${C.av({ name: r.name, tone: r.tone })}<span><b>${esc(r.name)}</b><small>${r.from}</small></span><span class="cn-score__n">${r.score.toFixed(1)}</span></div>
  <p>“${esc(r.text)}”</p><button type="button" class="cn-revcard__more" data-allrev>${T('อ่านต่อ')}</button></article>`;

const reviewHTML = (r) => `<li class="cn-rev"><div class="cn-rev__who">${C.av({ name: r.name, tone: r.tone })}<span><b>${esc(r.name)}</b><small>${r.from} · ${T('เช่า {model} {days}', { model: esc(r.model), days: daysText(r.days) })}</small></span><span class="cn-score__n">${r.score.toFixed(1)}</span></div>
  ${r.text ? `<p>${esc(r.text)}</p>` : ''}<small class="cn-rev__date">${T('รีวิวเมื่อ {date}', { date: dDMY(r.date) })}</small>
  ${r.reply ? `<div class="cn-rev__reply"><b>${T('คำตอบจากร้าน')}</b><p>${esc(r.reply)}</p></div>` : ''}</li>`;

/* every review of the shop in a side panel, like the big booking sites: newest / highest / lowest first, a score band,
   a language (when there is more than one), ten at a time. On the API the server sorts and counts (store.reviewPage). */
const BAND_LABEL = { great: () => T('ยอดเยี่ยม 9+'), good: () => T('ดี 7–8.9'), okay: () => T('พอใช้ 5–6.9'), poor: () => T('ต่ำกว่า 5') };
const LANG_LABEL = { th: 'ภาษาไทย', en: 'English', zh: '中文' };
/* the map of the shop and the other shops in town (the "where" section, and the pop-up) */
/* a shop's score in words, beside its name; nothing of the kind before the first review */
const reviewed = (x, number = false) => (x.reviews ? `${scoreWord(x.score)}${number ? ` ${x.score.toFixed(1)}` : ''} · ${T('{n} รีวิว', { n: x.reviews.toLocaleString() })}` : T('ยังไม่มีรีวิว'));
const mapOpts = (shop) => {
  const near = store.shops().filter((x) => x.city === shop.city && x.id !== shop.id);
  return {
    centre: { at: cityOf(shop.city).at, name: cityOf(shop.city).centre }, zoom: 14,
    points: [{ id: shop.id, at: shop.at, shape: 'pin', title: shop.name, tone: 'main',
      html: shopMini({ img: shopCover(shop), name: shop.name, score: shop.reviews ? shop.score : 0, lines: [`${esc(shop.area)}, ${esc(cityOf(shop.city).name)}`, reviewed(shop), T('ร้านที่คุณกำลังดู')] }) },
      ...near.map((x) => ({ id: x.id, at: x.at, shape: 'pin', title: x.name, tone: 'soft',
        html: shopMini({ href: `#/search/${x.id}`, img: shopCover(x), name: x.name, score: x.reviews ? x.score : 0, lines: [`${esc(x.area)}, ${esc(cityOf(x.city).name)}`, reviewed(x)],
          price: fromPrice(x) == null ? '' : `<small>${T('เริ่มต้น')}</small><b>${baht(fromPrice(x))}</b><small>${forOneDay()}</small>` }) }))],
  };
};

/** The shop's map in a pop-up over the page, from wherever it was asked for (shop page, search results). */
export function openShopMap(shop, anchor) {
  let map = null, closed = false;
  modal({ title: shop.name, sub: `${shop.area}, ${cityOf(shop.city).name} · ${T('ห่างจาก{place} {km} กม.', { place: cityOf(shop.city).centre, km: shop.km })}`, size: 'lg', anchor,
    body: C.raw('<div class="cn-mapmodal"></div>'),
    onMount: (el) => { const box = el.querySelector('.cn-mapmodal');
      const start = () => shopMap(box, mapOpts(shop)).then((m) => { if (closed) m.destroy(); else { map = m; m.highlight(shop.id); } }).catch(() => box.isConnected && mapFailed(box, start)); start(); },
    onClose: () => { closed = true; map?.destroy(); } });
}

/** All of a shop's reviews in a drawer over the page (loads them first when they come from the API). */
export const openReviews = (shop, topic = '') => Promise.resolve(store.loadReviews(shop)).then(() => allReviews(shop, topic));

function allReviews(shop, topic = '') {
  const view = { sort: 'new', band: '', lang: '', topic, offset: 0 };
  let ofAll = null;   // how many reviews are on the site in all, from the first load (no filters)
  const sorts = [['new', T('ใหม่สุด')], ['high', T('คะแนนสูงไปต่ำ')], ['low', T('คะแนนต่ำไปสูง')]];
  const topicN = store.reviewTopics(shop), topicChoices = Object.entries(TOPIC_LABEL()).filter(([k]) => topicN[k] > 0 || k === topic);
  drawer({
    title: T('รีวิว {shop}', { shop: shop.name }),
    sub: reviewed(shop, true),
    /* the filters in groups, each name over its chips; how many and the order on one line under them */
    body: C.raw(`<div class="cn-revf">
        ${topicChoices.length ? `<div class="cn-revf__grp" data-topics><p class="cn-revf__cap">${T('หัวข้อรีวิว')}</p>${C.chips([['', T('ทั้งหมด')], ...topicChoices], view.topic, { name: 'topic' })}</div>` : ''}
        <div class="cn-revf__grp" data-bands></div><div class="cn-revf__grp" data-langs></div>
      </div>
      <div class="cn-revf__bar"><p class="cn-revf__n" aria-live="polite"></p>
        <select class="gk-input cn-revf__sort" data-rsort aria-label="${T('เรียงตาม')}">${sorts.map(([v, l]) => `<option value="${v}"${v === view.sort ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <ul class="cn-revlist cn-revlist--one" data-list></ul>
      <button type="button" class="gk-btn cn-revf__more" data-more hidden>${T('ดูรีวิวเพิ่ม')}</button>`),
    onMount: (el) => {
      const list = el.querySelector('[data-list]'), more = el.querySelector('[data-more]'), note = el.querySelector('.cn-revf__n');
      const chips = (box, name, items, value) => {
        /* a choice with no reviews is left out, not shown greyed */
        const shown = items.filter(([id, , n]) => n || id === value);
        box.innerHTML = `<p class="cn-revf__cap">${name === 'band' ? T('คะแนน') : T('ภาษา')}</p>${C.chips([['', T('ทั้งหมด')], ...shown.map(([id, label]) => [id, label])], value, { name })}`;
        C.bindChips(box, (k, v) => { view[k] = v; load(true); });
      };
      let busy = false;
      const load = async (fresh) => {
        if (busy) return; busy = true;
        if (fresh) view.offset = 0;
        more.disabled = true; el.querySelector('.gk-drawer__body')?.setAttribute('aria-busy', 'true');
        try {
          const r = await store.reviewPage(shop, { sort: view.sort, band: view.band || undefined, lang: view.lang || undefined, topic: view.topic || undefined, offset: view.offset });
          if (ofAll == null && !view.topic) ofAll = r.total;
          chips(el.querySelector('[data-bands]'), 'band', Object.keys(REVIEW_BANDS).map((b) => [b, `${BAND_LABEL[b]()} · ${r.counts.band[b] || 0}`, r.counts.band[b] || 0]), view.band);
          const langs = Object.entries(r.counts.lang).filter(([, n]) => n);
          const lb = el.querySelector('[data-langs]');
          if (langs.length > 1 || view.lang) chips(lb, 'lang', langs.map(([l, n]) => [l, `${LANG_LABEL[l] || l} · ${n}`, n]), view.lang); else lb.innerHTML = '';
          const html = r.list.map(reviewHTML).join('');
          if (fresh) list.innerHTML = html; else list.insertAdjacentHTML('beforeend', html);
          view.offset += r.list.length;
          note.textContent = r.total > 1 ? T('แสดง {n} จาก {total} รีวิว', { n: view.offset, total: r.total }) : r.total ? T('มีรีวิว 1 รายการ') : T('ไม่มีรีวิวที่ตรงกับตัวกรองนี้');
          if (!view.band && !view.lang && !view.topic && ofAll != null && shop.reviews > ofAll) note.textContent += ` · ${T('คะแนนรวมนับรีวิวที่ร้านได้รับก่อนเข้าร่วม {brand} ด้วย ซึ่งไม่ได้แสดงที่นี่', { brand: BRAND })}`;
          more.hidden = view.offset >= r.total;
        } catch {
          note.textContent = T('โหลดรีวิวไม่ได้ ลองอีกครั้ง');
        } finally { busy = false; more.disabled = false; el.querySelector('.gk-drawer__body')?.removeAttribute('aria-busy'); }
      };
      el.querySelector('[data-rsort]').addEventListener('change', (e) => { view.sort = e.target.value; load(true); });
      const tb = el.querySelector('[data-topics]');
      if (tb) C.bindChips(tb, (k, v) => { view.topic = v; load(true); });
      more.addEventListener('click', () => load(false));
      load(true);
    },
  });
}

/** when cancelling is free and what it costs after; named after its plan only where a shop sells more than one */
const cancelTerms = (shop) => { const c = cancelWords(shop), terms = `${c.free} ${c.after}`; return shop.plans.length > 1 ? T('แพ็กเกจยืดหยุ่น: {terms}', { terms }) : terms; };
function rules(shop) {
  const city = cityOf(shop.city);
  return [
    ['key', T('รับรถ'), `${T('ตั้งแต่ {time} น. แสดงหมายเลขการจองและเอกสารตัวจริง', { time: shop.open })}${shop.facilities.includes('late') ? T(' · นัดรับนอกเวลาได้') : ''}`],
    ['clock', T('คืนรถ'), T('ภายใน {time} น.', { time: shop.close })],
    ['refresh', T('การยกเลิก'), `${cancelTerms(shop)}${shop.plans.includes('nonref') ? T(' · แพ็กเกจราคาพิเศษ: ไม่คืนเงิน') : ''}`],
    ['card', T('เอกสารที่ต้องใช้'), `${T('บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ (ชาวต่างชาติใช้ใบขับขี่สากล)')}${shop.facilities.includes('nopassport') ? T(' · ร้านไม่เก็บพาสปอร์ตตัวจริง ใช้สำเนา') : ''}`],
    ['wallet', T('เงินมัดจำ'), shop.deposit ? T('{amount} ต่อคัน เงินสดหรือโอน คืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม', { amount: baht(shop.deposit) }) : PAY[LANG].noneShop],
    /* the shop's own rules (shop.shop_rules, 0064): fuel, area, age, late return, paying at the shop, languages */
    ...ruleLines(shop, { city: city.name, bigBikes: shop.fleet.some((l) => (MODELS[l.model]?.cc || 0) >= BIG_BIKE_CC) }).map(([ic, t, d]) => [ic, t, esc(d)]),
  ];
}
/** the shop's rules as a list (the shop page, and a pop-up over the booking form) */
export const rulesHTML = (shop, { card = true } = {}) => `<dl class="${card ? 'gk-card ' : ''}cn-rules">${rules(shop).map(([ic, t, d]) => `<div><dt>${icon(ic)}${t}</dt><dd>${d}</dd></div>`).join('')}</dl>`;
const faqs = (shop) => [
  { id: 'licence', title: T('ต้องมีใบขับขี่แบบไหน'), body: `<p>${T('ใบขับขี่รถจักรยานยนต์ที่ยังไม่หมดอายุ ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ที่ระบุประเภท A คู่กับใบขับขี่ประเทศของตน หากไม่มี ประกันอาจไม่คุ้มครองเมื่อเกิดอุบัติเหตุ')}</p>` },
  { id: 'deposit', title: T('ต้องวางมัดจำเท่าไร และได้คืนเมื่อไร'), body: `<p>${shop.deposit ? T('{shop} เก็บมัดจำ {amount} ต่อคัน ตอนรับรถ และคืนทันทีเมื่อคืนรถในสภาพเดิม', { shop: esc(shop.name), amount: baht(shop.deposit) }) : PAY[LANG].noneShop}${shop.facilities.includes('nopassport') ? T(' ร้านนี้ไม่เก็บพาสปอร์ตตัวจริง') : ''}</p>` },
  { id: 'cancel', title: T('ยกเลิกหรือเปลี่ยนวันได้ไหม'), body: `<p>${esc(cancelTerms(shop))} ${T('เปลี่ยนวันได้เองในหน้า "การจองของฉัน" ถ้ารถยังว่างในวันใหม่')}</p>` },
  { id: 'damage', title: T('ถ้ารถเสียหายหรือเกิดอุบัติเหตุ'), body: `<p>${shop.plans.includes('full') ? T('แพ็กเกจที่รวมประกันเต็มรูปแบบไม่มีค่าเสียหายส่วนแรก แพ็กเกจอื่นจ่ายค่าซ่อมตามจริงตามใบเสนอราคาของศูนย์ ร้านจะถ่ายรูปสภาพรถร่วมกับคุณก่อนรับรถทุกครั้ง')
    : T('คุณจ่ายค่าซ่อมตามจริงตามใบเสนอราคาของศูนย์ ร้านจะถ่ายรูปสภาพรถร่วมกับคุณก่อนรับรถทุกครั้ง')}${shop.facilities.includes('roadside') ? T(' และมีทีมช่วยเหลือบนถนน 24 ชั่วโมง') : ''}</p>` },
  { id: 'delivery', title: T('ส่งรถถึงที่พักได้ไหม'), body: `<p>${shop.facilities.includes('delivery') ? T('ได้ ร้านส่งรถถึงที่พักในพื้นที่ให้บริการฟรี เลือกได้ในขั้นตอนจอง') : T('ได้ มีค่าบริการ เลือกได้ในขั้นตอนจอง หรือมารับเองที่ร้าน')}</p>` },
];

/* ---------- what's free: one card per model, as a hotel's room cards are ----------
   on the left the model as a hotel shows a room: its photos to page through, a link to the photos and description,
   the name, its facts and how few are left; on the right one row per rate plan: the terms, then the price for the
   whole rental with how many under it */
/* the kit's quantity button, in our words */
const qtyWords = (name) => ({ label: name, less: T('ลดจำนวน'), more: T('เพิ่มจำนวน'), remove: T('เอาออก'),
  count: (n) => T('เลือกแล้ว {n} คัน', { n }), removed: T('เอาออกแล้ว'), max: (n) => T('ได้สูงสุด {n} คัน', { n }) });

/* ---------- one plan a bike: small cards, four a row ----------
   What every bike shares (paying at the shop, insurance, the fee in the price) is said once above the cards; a card has the bike,
   its own cancelling line and its price. Days with more than one plan to choose from keep the wide cards of tableHTML. */
const onePlan = (avail) => new Set(avail.flatMap((a) => (a.left ? a.plans.map((p) => p.id) : []))).size <= 1;
/** "฿32,922/วัน · 3 วัน" folds at the dot, never inside a word */
const folds = (words) => words.split(' · ').map((x, i, all) => `<span>${x}${i < all.length - 1 ? ' ·' : ''}</span>`).join(' ');

function cardsHTML(shop, s, avail, sel, days) {
  const free = avail.find((a) => a.left), shared = free ? planTerms(free.plans[0].id, shop, s).slice(1) : [];   // the first line, about cancelling, is on each card
  const strip = free ? `<ul class="cn-kstrip">${shared.map((t) => `<li class="is-${t.tone}">${icon(t.icon)}<span>${t.text}</span></li>`).join('')}<li class="is-good">${icon('check')}<span>${T('ราคารวมค่าจองแล้ว')}</span></li></ul>` : '';
  const cards = avail.map((a) => {
    const m = a.model, shots = modelPhotos(m, shop, 4), facts = specLine(m).split(' · ').slice(1), p = a.left ? a.plans[0] : null, key = p && `${m.id}|${p.id}`, q = p ? sel.get(key) || 0 : 0;
    const cancel = p && planTerms(p.id, shop, s)[0], warn = (text) => `<p class="cn-kc__free is-warn">${icon('alert')}<span>${text}</span></p>`;
    const card = `<div class="cn-kc__pic" data-gal>
        <div class="cn-kc__car" data-car>${shots.map((src, i) => `<button type="button" class="cn-kc__shot" data-model="${m.id}" aria-label="${T('ดูรูป {name}', { name: esc(m.name) })} ${i + 1}/${shots.length}"><img src="${src}" alt="" loading="lazy"></button>`).join('')}</div>
        ${shots.length > 1 ? `<span class="cn-kc__count" aria-hidden="true"><span data-at>1</span>/${shots.length}</span>` : ''}
        ${a.left > 0 && a.left <= 2 ? `<span class="cn-kc__left">${T('เหลือ {n} คัน', { n: a.left })}</span>` : ''}<span class="cn-kc__tick" aria-hidden="true">${icon('check')}</span></div>
      <div class="cn-kc__in"><h3><button type="button" class="cn-kc__name" data-model="${m.id}">${esc(m.name)}</button></h3>
        <p class="cn-kc__spec">${esc(facts.join(' · '))}${m.tank ? ` · ${T('ถัง {n} ลิตร', { n: m.tank })}` : ''}</p>
        ${!cancel ? '' : cancel.tone === 'good' ? `<p class="cn-kc__free"><span>${cancel.text}</span></p>` : warn(cancel.text)}
        ${bigBike(m) ? warn(T('ต้องมีใบขับขี่บิ๊กไบค์')) : ''}
        ${p?.feeSaved ? C.tag(T('ลูกค้าเดิม ลดค่าจอง {amount}', { amount: baht(p.feeSaved) }), 'good') : ''}</div>`;
    if (!p) return `<article class="cn-kc is-sold">${card}<p class="cn-kc__sold">${icon('info')}<span>${closedFor(shop, s) ? T('ร้านปิดวันรับหรือคืนรถ เปลี่ยนวันด้านบน') : tooShort(a, days) ? T('วันรับรถนี้ต้องเช่าอย่างน้อย {n} วัน', { n: esc(tooShort(a, days)) }) : T('รถเต็มในวันที่คุณเลือก ลองเปลี่ยนวันดู')}</span></p></article>`;
    /* why it is less, on the line of the price it was */
    const off = [p.deal && `${p.deal.label} −${p.deal.pct}%`, p.id === 'nonref' && T('ถูกกว่า {pct}%', { pct: nonrefPct(shop, m.id) })].filter(Boolean).join(' · ');
    return `<article class="cn-kc${q ? ' is-on' : ''}">${card}<div class="cn-kc__buy">
        ${p.payWas || off ? `<p class="cn-kc__was">${p.payWas ? `<s>${baht(p.payWas)}</s> ` : ''}${off ? `<span>${esc(off)}</span>` : ''}</p>` : ''}
        <div class="cn-kc__price"><b>${baht(p.payTotal)}</b><small>${folds(`${dayRate(p.payPerDay, days, p.payTotal)} · ${daysText(days)}`)}</small>${p.id === 'full' ? `<small>${T('รวมค่าประกัน {price}/วัน', { price: baht(insurancePerDay(m)) })}</small>` : ''}</div>
        <div class="cn-qty" data-qty="${key}">${C.qtyBtn({ value: q, min: 0, max: Math.min(maxQty(), a.left), label: T('เลือก'), variant: 'soft', words: qtyWords(T('จำนวน {model}', { model: esc(m.name) })) })}</div></div></article>`;
  }).join('');
  return `<div class="cn-av cn-av--cards"><div class="cn-kmain">${strip}<div class="cn-ks">${cards}</div></div>
    <aside class="cn-reserve" id="cn-reserve" aria-live="polite"></aside></div>`;
}

/** the summary beside those cards: each bike picked, the days, the total. Three models or more take a line each, and the button never leaves the screen (styles.css .cn-kr) */
function summaryHTML({ shop, s, days, avail, picked, money, q, unpriced }) {
  const bikes = picked.map((l) => { const m = avail.find((a) => a.model.id === l.model).model; return `<li><img src="${modelPhotos(m, shop, 1)[0]}" alt=""><span><b>${esc(m.name)}</b> <small>${bikesText(l.qty)}</small></span></li>`; }).join('');
  return `<div class="cn-kr">${bikes ? `<ul class="cn-kr__bikes${picked.length > 2 ? ' is-many' : ''}">${bikes}</ul>` : `<p class="cn-kr__none">${T('เลือกจำนวนรถที่ต้องการ แล้วกดจอง')}</p>`}
    <dl class="cn-kr__days"><div><dt>${T('รับรถ')}</dt><dd>${dDM(s.from)} ${esc(s.pick)}</dd></div><div><dt>${T('คืนรถ')}</dt><dd>${dDM(s.to)} ${esc(s.drop)}</dd></div></dl>
    ${money ? `<div class="cn-kr__sum"><small>${T('รวม {days}', { days: daysText(days) })}${money.bikes > 1 ? ` · ${bikesText(money.bikes)}` : ''}</small>
      ${q ? `<b>${baht(q.payTotal)}</b><small>${T('รวมค่าจองแล้ว')} · ${priceWords(shop, q.total, q)}</small>${savedTag(q.feeSaved)}` : `<small role="status">${unpriced ? esc(unpriced) : T('กำลังคิดราคา…')}</small>`}
      ${money.save ? `<span class="cn-reserve__save">${icon('tag')}${T('ประหยัด {amount}', { amount: baht(money.save) })}</span>` : ''}</div>` : ''}
    ${C.btn(T('จองเลย'), { variant: 'primary', block: true, attrs: 'data-reserve' })}
    <p class="cn-kr__ok">${icon('check')}${T('ยืนยันทันทีเมื่อจ่ายค่าจอง')}</p></div>`;
}

function tableHTML(shop, s, avail, sel, days) {
  if (onePlan(avail)) return cardsHTML(shop, s, avail, sel, days);
  const cards = avail.map((a) => {
    const m = a.model, shots = modelPhotos(m, shop, 4);
    const hot = a.left > 0 && a.left <= 2;   // few left: a red tag on the photo and a red strip above the plans (once per model)
    /* the photos: the kit's carousel (swipe, drag or the arrows; round at the ends), with a "1/2" counter on top */
    const gallery = `<div class="cn-bk__gal" data-gal>
        <div class="cn-bk__car" data-car>${shots.map((src, i) => `<button type="button" class="cn-bk__shot" data-model="${m.id}" aria-label="${T('ดูรูป {name}', { name: esc(m.name) })} ${i + 1}/${shots.length}"><img src="${src}" alt="" loading="lazy"></button>`).join('')}</div>
        ${shots.length > 1 ? `<span class="cn-bk__count" aria-hidden="true"><span data-at>1</span>/${shots.length}</span>` : ''}
        ${hot ? `<span class="cn-bk__hot">${T('เหลือ {n} คัน', { n: a.left })}</span>` : ''}
      </div>`;
    const side = `<div class="cn-bk__side">${gallery}
        <button type="button" class="cn-bk__more" data-model="${m.id}">${T('ดูรูปและรายละเอียดเพิ่มเติม')}</button>
        <h3 class="cn-bk__title"><button type="button" class="cn-bk__name" data-model="${m.id}">${esc(m.name)}</button></h3>
        <ul class="cn-bk__spec">${specLine(m).split(' · ').map((x) => `<li>${esc(x)}</li>`).join('')}${m.tank ? `<li>${T('ถัง {n} ลิตร', { n: m.tank })}</li>` : ''}<li>${T('นั่งได้ {n} คน', { n: m.seats || 2 })}</li></ul>
        ${bigBike(m) ? `<ul class="cn-bits"><li class="is-warn">${icon('alert')}${T('ต้องมีใบขับขี่บิ๊กไบค์')}</li></ul>` : ''}
      </div>`;
    if (!a.left) return `<article class="cn-bk is-sold"><div class="cn-bk__body">${side}<p class="cn-bk__sold">${icon('info')}${closedFor(shop, s) ? T('ร้านปิดวันรับหรือคืนรถ เปลี่ยนวันด้านบน') : tooShort(a, days) ? T('วันรับรถนี้ต้องเช่าอย่างน้อย {n} วัน', { n: esc(tooShort(a, days)) }) : T('เต็มในวันที่คุณเลือก ลองเปลี่ยนวันดู')}</p></div></article>`;
    /* every plan's row says all of its own terms, so every card looks the same (no shared strip above the plans) */
    const plans = a.plans.map((p, i) => {
      const key = `${m.id}|${p.id}`, q = sel.get(key) || 0, own = planTerms(p.id, shop, s);
      const name = T('จำนวน {model} แพ็กเกจ{plan}', { model: esc(m.name), plan: PLANS[p.id].name });
      return `<div class="cn-bk__plan${q ? ' is-on' : ''}">
        <div class="cn-bk__terms"><b>${esc(PLANS[p.id].name)}</b>${own.length ? termsHTML(own) : ''}${p.id === 'full' ? `<small class="cn-muted">${T('รวมค่าประกัน {price}/วัน', { price: baht(insurancePerDay(m)) })}</small>` : ''}</div>
        <div class="cn-bk__price">
          ${p.deal || p.id === 'nonref' ? `<span class="cn-bk__tags">${p.deal ? C.tag(`${p.deal.label} −${p.deal.pct}%`, 'good') : ''}${p.id === 'nonref' ? C.tag(T('ถูกกว่า {pct}%', { pct: nonrefPct(shop, m.id) }), 'accent') : ''}</span>` : ''}
          ${p.payWas ? `<s>${baht(p.payWas)}</s>` : ''}<b>${baht(p.payTotal)}</b><small class="cn-bk__rate">${folds(`${dayRate(p.payPerDay, days, p.payTotal)} · ${daysText(days)}`)}</small><small>${priceWords(shop, p.total, p)}</small>${savedTag(p.feeSaved)}</div>
        <div class="cn-qty" data-qty="${key}">${C.qtyBtn({ value: q, min: 0, max: Math.min(maxQty(), a.left), label: T('เลือก'), variant: 'soft', words: qtyWords(name) })}</div>
      </div>`;
    }).join('');
    return `<article class="cn-bk"><div class="cn-bk__body">${side}<div class="cn-bk__plans">
        ${hot ? `<p class="cn-bk__urgent">${icon('zap')}<span>${a.left === 1 ? T('รถรุ่นนี้เหลือคันสุดท้ายในวันที่คุณเลือก จองก่อนหมด!') : T('รถรุ่นนี้เหลือเพียง {n} คันในวันที่คุณเลือก จองก่อนหมด!', { n: a.left })}</span></p>` : ''}
        ${plans}</div></div></article>`;
  }).join('');
  return `<div class="cn-av">
    <div class="cn-bks">${cards}</div>
    <aside class="cn-reserve" id="cn-reserve" aria-live="polite"></aside>
  </div>`;
}

export const shopParts = { reviewed, tableHTML, summaryHTML, faqs, onePlan };   // for shop-cards.test.js

let carried = null;   // the bikes picked when other days were asked for, until the page has the new days' bikes

export default {
  head: (sub, app, route) => {
    const shop = current(route);
    if (!shop) return { title: T('ไม่พบร้านนี้') };
    const city = cityOf(shop.city);
    return {
      eyebrow: `${T('ร้านเช่ามอเตอร์ไซค์')} · ${esc(city.name)}${shop.recommended ? T(' · ร้านแนะนำ') : ''}${shop.plus ? ` (${T('ร้านจ่ายเพื่ออันดับที่ดีขึ้น')})` : ''}${shop.isNew ? T(' · ร้านใหม่') : ''}`,
      title: words(shop).h1,
      sub: `${esc(shop.area)}, ${esc(city.name)} · ${T('ห่างจาก{place} {km} กม.', { place: esc(city.centre), km: shop.km })} · <span data-hoursline>${esc(hoursLine(shop))}</span> · <button type="button" class="cn-maplink" data-tomap>${T('ดูแผนที่')}</button>`,
      actions: `${C.btn(T('ทักแชตร้าน'), { icon: 'chat', attrs: 'data-chat' })}${C.likeBtn({ kind: 'heart', pressed: store.isSaved(shop.id), label: T('บันทึก'), onLabel: T('บันทึกแล้ว') })}${shareBtn()}`,
    };
  },
  headMount(head, sub, app, route) {
    const shop = current(route); if (!shop) return;
    /* "show map" opens the map right here, over the page (never scrolls the page away) */
    head.querySelector('[data-tomap]')?.addEventListener('click', (e) => openShopMap(shop, e.currentTarget));
    head.querySelector('[data-chat]')?.addEventListener('click', () => app.go(`messages/${shop.id}`));
    const like = head.querySelector('.gk-lk');
    like && C.likeButton(like, { onChange: (on) => { store.setSaved(shop.id, on); toast(on ? T('บันทึกร้านนี้ไว้แล้ว') : T('เอาออกจากร้านที่บันทึกแล้ว'), { icon: 'heart' }); } });
    const sh = head.querySelector('[data-share]');
    sh && shareButton(sh, { url: location.origin + publicPath(LANG, 'shop', shop.id),   // the address search engines and link previews know (server/seo.js)
      title: `${shop.name} · ${T('เช่ามอเตอร์ไซค์{city}', { city: cityOf(shop.city).name })}`, text: T('เจอร้านเช่ารถน่าสนใจบน {brand}', { brand: BRAND }) });
  },
  meta: (route) => {
    const shop = current(route); if (!shop) return {};
    const about = { shop: shop.name, area: shop.area, city: cityOf(shop.city).name };
    return { title: words(shop).title, description: `${shop.reviews ? T('{shop} ร้านเช่ามอเตอร์ไซค์ย่าน{area} {city} คะแนน {score}/10 จาก {n} รีวิว', { ...about, score: shop.score, n: shop.reviews }) : T('{shop} ร้านเช่ามอเตอร์ไซค์ย่าน{area} {city}', about)} ${shop.desc}` };
  },

  body: (sub, app, route) => {
    const shop = current(route);
    if (!shop) return C.empty('store', T('ไม่พบร้านนี้'), T('ร้านอาจปิดรับจองชั่วคราวหรือลิงก์ไม่ถูกต้อง'), `<a class="gk-btn gk-btn--primary" href="#/search">${T('กลับไปค้นหา')}</a>`);
    const city = cityOf(shop.city), photos = shopPhotos(shop), aspects = store.aspects(shop), reviews = store.reviews(shop);
    const best = [...aspects].sort((a, b) => b.score - a.score)[0];
    const quote = reviews.find((r) => r.score >= 9 && r.text)?.text || reviews.find((r) => r.text)?.text || '';
    const others = store.shops().filter((x) => x.city === shop.city && x.id !== shop.id);
    const booked = store.bookedLast24h(shop), near = nearbyOf(shop);
    const topicN = store.reviewTopics(shop), topics = Object.entries(TOPIC_LABEL()).filter(([k]) => topicN[k] > 0);   // only topics some review is about
    const popular = POPULAR.filter((k) => shop.facilities.includes(k)).slice(0, 6);
    /* what renters liked: reviews with words, the best first */
    const loved = reviews.filter((r) => r.text && r.score >= 8).sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
    const demand = booked >= DEMAND_MIN ? `${icon('zap')}<span>${T('จองไปแล้ว {n} ครั้งใน 24 ชม. ที่ผ่านมา', { n: booked })}</span>` : '';
    return `
    <a class="cn-back" href="#/search?${searchQuery({ ...store.search(), city: shop.city })}">${icon('chevL')}${T('ดูร้านทั้งหมดใน{city}', { city: esc(city.name) })}</a>
    <nav class="cn-subnav" aria-label="${T('ส่วนต่างๆ ของหน้า')}"><ul>
      ${SECTIONS().map(([id, label], i) => `<li><button type="button" data-go="${id}" ${i ? '' : 'aria-current="true"'}>${id === 'reviews' && shop.reviews ? `${label} <small>(${shop.reviews.toLocaleString()})</small>` : label}</button></li>`).join('')}
    </ul></nav>

    <div class="cn-shophead" id="cn-overview" data-rise>
      <div class="cn-gallery" id="cn-gallery">
        ${photos.slice(0, 5).map((p, i) => `<button type="button" data-i="${i}" aria-label="${T('ดูรูป {name}', { name: esc(p.caption) })}"><img src="${p.src}" alt="${i ? '' : esc(p.caption)}" ${i ? 'loading="lazy"' : ''}>${i === 4 && photos.length > 5 ? `<span>${T('+{n} รูป', { n: photos.length - 5 })}</span>` : ''}</button>`).join('')}
      </div>
      <aside class="cn-shophead__side">
        <div class="gk-card cn-scorecard">
          ${scoreBox(shop.score, shop.reviews, { side: 'left', size: 'lg' })}
          ${best ? `<p>${icon('star')}<span>${T('นักเดินทางชอบ<b>{what}</b>มากที่สุด ({score})', { what: esc(best.label), score: best.score.toFixed(1) })}</span></p>` : ''}
          ${quote ? `<blockquote>“${esc(quote)}”</blockquote>` : ''}
          ${shop.reviews ? `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-allrev>${T('อ่านรีวิวทั้งหมด')}</button>` : ''}
        </div>
        <div class="cn-minimap"><div class="cn-minimap__map" id="cn-minimap"></div>
          <button type="button" class="cn-minimap__go" data-openmap aria-label="${T('ดูบนแผนที่')}"><span class="gk-btn gk-btn--sm gk-btn--primary">${icon('pin')}${T('ดูบนแผนที่')}</span></button></div>
      </aside>
    </div>

    <div class="cn-shop" data-rise>
      <div class="cn-shop__main">
        ${C.card({ title: T('เกี่ยวกับร้าน'), body: `<p class="cn-p">${esc(shop.desc)}</p><p class="cn-p cn-muted">${[shop.since ? T('ให้บริการบน {brand} ตั้งแต่ปี {year}', { brand: BRAND, year: shop.since }) : '', T('รถ {bikes} คัน {models} รุ่น', { bikes: shop.fleet.reduce((n, l) => n + l.units, 0), models: shop.fleet.length })].filter(Boolean).join(' · ')}</p>
          ${popular.length ? `<h3 class="cn-h3">${T('บริการยอดนิยมของร้าน')}</h3><ul class="cn-popfac">${popular.map((k) => `<li>${icon(facIcon(k))}${esc(facLabel(k))}</li>`).join('')}</ul>
          <button type="button" class="cn-maplink" data-allfac>${T('ดูบริการทั้งหมด')}</button>` : ''}` })}
      </div>
      <aside class="cn-shop__side">
        <div class="gk-card cn-points">
          <b>${T('จุดเด่นของร้านนี้')}</b>
          <ul>${demand ? `<li class="cn-points__hot">${demand}</li>` : ''}<li>${icon('pin')}<span>${shop.km <= 1 ? T('ทำเลดีเยี่ยม') : T('ทำเล')}: ${T('ห่างจาก{place} {km} กม.', { place: esc(city.centre), km: shop.km })}</span></li>
          <li>${icon('refresh')}<span>${cancelWords(shop).free}</span></li>
          <li>${icon('wallet')}<span>${shop.deposit ? T('มัดจำ {amount} ต่อคัน', { amount: baht(shop.deposit) }) : PAY[LANG].noneShop}${shop.facilities.includes('nopassport') ? T(' ไม่ยึดพาสปอร์ต') : ''}</span></li></ul>
        </div>
      </aside>
    </div>

    <section class="cn-sec" id="cn-avail">
      <h2 class="cn-h2">${T('รถที่ว่าง')}</h2><p class="cn-lead" id="cn-avail-lead"></p>
      ${demand ? `<p class="cn-demand">${demand}</p>` : ''}
      <div id="cn-search" class="cn-shopsearch"></div>
      <div id="cn-table"></div>
    </section>

    <section class="cn-sec cn-tours cn-packs" id="cn-packs" hidden></section>
    <section class="cn-sec cn-tours" id="cn-tours" hidden></section>

    <section class="cn-sec" id="cn-reviews">
      <div class="cn-sechead cn-sechead--row"><div><h2 class="cn-h2">${T('รีวิวจากผู้เช่า')}</h2><p class="cn-lead">${T('จากผู้ที่จองผ่าน {brand} และคืนรถแล้วเท่านั้น', { brand: BRAND })}</p></div>
        ${shop.reviews ? `<button type="button" class="gk-btn" data-allrev>${T('อ่านรีวิวทั้งหมด')}</button>` : ''}</div>
      <div class="gk-card cn-revsum">
        ${scoreBox(shop.score, shop.reviews, { side: 'left', size: 'lg' })}
        ${aspects.length ? '' : `<p class="cn-muted">${T('ยังไม่มีคะแนนรายด้าน')}</p>`}<div class="cn-asps cn-asps--wide">${aspects.map((a) => `<div class="cn-asp"><span>${a.label}</span>${C.meter(a.score / 10, a.score >= 7 ? 'good' : '')}<b>${a.score.toFixed(1)}</b></div>`).join('')}</div>
      </div>
      ${loved.length ? `<div class="cn-revs__bar"><h3 class="cn-h3">${T('ผู้เช่าชอบอะไรที่ร้านนี้')}</h3>
        <div class="cn-revs__nav"><button type="button" class="cn-revs__all" data-allrev>${T('ดูทั้งหมด')}${icon('chevR')}</button>
          ${loved.length > 1 ? `<button type="button" class="cn-revs__arrow" data-car="-1" aria-label="${T('รีวิวก่อนหน้า')}">${icon('chevL')}</button><button type="button" class="cn-revs__arrow" data-car="1" aria-label="${T('รีวิวถัดไป')}">${icon('chevR')}</button>` : ''}</div></div>
      <div class="cn-revcar" id="cn-revcar">${loved.map(reviewCard).join('')}</div>` : ''}
      ${topics.length ? `<h3 class="cn-h3 cn-revs__h">${T('เลือกหัวข้อเพื่ออ่านรีวิว')}</h3>
      <div class="cn-topics">${topics.map(([k, label]) => `<button type="button" class="cn-topic" data-topic="${k}">${icon('search')}${label}</button>`).join('')}</div>` : ''}
    </section>

    <section class="cn-sec" id="cn-facilities">
      <h2 class="cn-h2">${T('บริการของร้าน')}</h2><p class="cn-lead">${T('สิ่งที่ {shop} มีให้ทุกการเช่า', { shop: esc(shop.name) })}</p>
      <div class="cn-facgroups">${facGroups(shop).map(([ic, title, items]) => `<div class="gk-card cn-facgroup"><b>${icon(ic)}${title}</b><ul>${items.map(facItem).join('')}</ul></div>`).join('')}</div>
    </section>

    <section class="cn-sec" id="cn-rules">
      <h2 class="cn-h2">${T('กฎของร้าน')}</h2><p class="cn-lead">${esc(shop.name)} ${T('มีเงื่อนไขดังนี้ อ่านก่อนจอง')}</p>
      ${rulesHTML(shop)}
    </section>

    <section class="cn-sec" id="cn-where">
      <h2 class="cn-h2">${T('ที่ตั้งร้าน')}</h2><p class="cn-lead">${esc(shop.area)}, ${esc(city.name)} · ${T('ห่างจาก{place} {km} กม.', { place: esc(city.centre), km: shop.km })}${shop.facilities.includes('delivery') ? T(' · ร้านส่งรถถึงที่พักในพื้นที่ให้บริการฟรี') : ''}</p>
      ${shop.address ? `<p class="cn-shopaddr">${icon('pin')}<span>${esc(shop.address)}</span></p>` : ''}
      <div class="cn-mapbox" id="cn-shopmap"></div>
      ${near.go.length || near.see.length ? `<h3 class="cn-h3">${T('รอบๆ ร้าน')}</h3><div class="cn-near">
        ${[[T('การเดินทาง'), near.go], [T('สถานที่ใกล้เคียง'), near.see]].filter(([, l]) => l.length).map(([title, list]) => `<div class="gk-card cn-near__col"><b>${title}</b>
          <ul>${list.map((p) => `<li>${icon(p.icon)}<span>${esc(p.name)}</span><small>${kmText(p.km)}</small></li>`).join('')}</ul></div>`).join('')}
      </div><p class="cn-near__note">${T('ระยะทางวัดเป็นเส้นตรงจากร้านโดยประมาณ ระยะทางขับขี่จริงอาจไกลกว่านี้')}</p>` : ''}
    </section>

    ${questionsSection(shop)}

    <section class="cn-sec" id="cn-faqs"><h2 class="cn-h2">${T('คำถามที่พบบ่อย')}</h2><div id="cn-faq"></div></section>

    ${others.length ? `<section class="cn-sec"><h2 class="cn-h2">${T('ร้านอื่นใน{city}', { city: esc(city.name) })}</h2><div class="cn-tops">${others.map((x) => `
      <a class="gk-card cn-top" href="#/search/${x.id}"><img src="${shopCover(x)}" alt="" loading="lazy"><div class="cn-top__body"><b>${esc(x.name)}</b><small>${icon('pin')}${esc(x.area)} · ${x.km} ${T('กม.')}</small>
        <div class="cn-top__foot">${scoreBox(x.score, x.reviews, { side: 'left', size: 'sm' })}${fromPrice(x) != null ? `<span class="cn-top__price"><small>${T('เริ่มต้น')}</small><b>${baht(fromPrice(x))}</b><small class="cn-1day">${forOneDay()}</small></span>` : ''}</div></div></a>`).join('')}${adCell('detail')}</div></section>` : adCell('detail') && `<section class="cn-sec"><div class="cn-tops">${adCell('detail')}</div></section>`}
    <div id="cn-bookbar"></div>`;
  },

  mount(el, sub, app, route) {
    const shop = current(route); if (!shop) return;
    store.sawShop(shop.id);
    const off = [];
    const s = store.search(), days = store.days();
    /* on the API: free bikes, prices and reviews arrive first, then the page is drawn again with them */
    if (!store.availReady(s) || !store.reviewsReady(shop)) {
      let alive = true;
      el.querySelector('#cn-table').innerHTML = T('<p class="cn-loading">กำลังโหลดรถว่างและราคา…</p>');
      Promise.all([store.loadAvail(s), store.loadReviews(shop)]).then(() => alive && app.refresh(),
        (e) => { if (alive) el.querySelector('#cn-table').innerHTML = C.empty('alert', T('โหลดข้อมูลไม่สำเร็จ'), esc(loadProblem(e))); });
      return () => { alive = false; };
    }
    off.push(bindPriceWords(el));
    const avail = store.avail(shop, s).sort((a, b) => !a.left - !b.left);   // sold-out models go last
    /* the head is drawn before the shop's hours arrive (refresh draws only the body): its hours line catches up here */
    const hl = document.querySelector('[data-hoursline]'); if (hl) hl.textContent = hoursLine(shop);
    const photos = shopPhotos(shop);
    const goTo = (id) => el.querySelector(`#cn-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    /* gallery → full screen */
    el.querySelector('#cn-gallery').addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]'); if (!b) return;
      lightbox(photos.map((p, i) => ({ src: p.src, caption: `${p.caption} · ${i + 1}/${photos.length}`, from: i === +b.dataset.i ? b.querySelector('img') : null })), { start: +b.dataset.i });
    });
    el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.go)));   // the section tabs only
    /* previews open right where they are clicked, over the page: never a jump to another section */
    el.querySelector('.cn-scorecard [data-allrev]')?.addEventListener('click', () => allReviews(shop));
    el.querySelector('[data-openmap]')?.addEventListener('click', (e) => openShopMap(shop, e.currentTarget));
    el.querySelector('[data-allfac]')?.addEventListener('click', () => drawer({ title: T('บริการของร้าน'), sub: T('สิ่งที่ {shop} มีให้ทุกการเช่า', { shop: shop.name }),
      body: C.raw(`<div class="cn-facgroups cn-facgroups--one">${facGroups(shop).map(([ic, title, items]) => `<div class="gk-card cn-facgroup"><b>${icon(ic)}${title}</b><ul>${items.map(facItem).join('')}</ul></div>`).join('')}</div>`) }));

    /* the bar of sections: it sits under the top bar, and the part of the page you are reading is lit */
    const nav = el.querySelector('.cn-subnav'), navList = nav.firstElementChild;
    const navBtns = [...nav.querySelectorAll('[data-go]')], secs = navBtns.map((b) => el.querySelector(`#cn-${b.dataset.go}`));
    const place = () => {
      const top = document.querySelector('.gk-top')?.offsetHeight || 0;
      nav.style.top = `${top}px`;
      el.style.setProperty('--cn-stick', `${top + nav.offsetHeight}px`);   // where a section lands when a tab takes you there
    };
    let raf = 0, lit = 0;
    const spy = () => {
      raf = 0;
      const line = nav.getBoundingClientRect().bottom + 24;
      let i = 0;
      secs.forEach((s, k) => { if (s && s.getBoundingClientRect().top <= line) i = k; });
      if (i === lit) return;
      lit = i;
      navBtns.forEach((b, k) => (k === i ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
      /* a phone shows a few tabs at a time: keep the lit one in the strip (the strip only, never the page) */
      const b = navBtns[i];
      if (b.offsetLeft < navList.scrollLeft || b.offsetLeft + b.offsetWidth > navList.scrollLeft + navList.clientWidth) navList.scrollTo({ left: b.offsetLeft - 16, behavior: 'smooth' });
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(spy); };
    place(); spy();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', place);
    off.push(() => { removeEventListener('scroll', onScroll); removeEventListener('resize', place); cancelAnimationFrame(raf); });

    /* the selection: "model|plan" → how many. A selection made earlier for this shop comes back. */
    const sel = new Map();
    const cart = store.cart();
    /* other days were picked on this page: the bikes stay picked, as many as are free then, and what had to go is said */
    const moved = carried?.shopId === shop.id ? carried : null, fewer = []; carried = null;
    if (moved || cart?.shopId === shop.id) (moved || cart).lines.forEach((l) => {
      const a = avail.find((x) => x.model.id === l.model), taken = [...sel].reduce((n, [k, v]) => n + (k.startsWith(`${l.model}|`) ? v : 0), 0);
      const n = a?.plans.some((p) => p.id === l.plan) ? Math.max(0, Math.min(l.qty, a.left - taken)) : 0;
      if (n) sel.set(`${l.model}|${l.plan}`, n);
      if (moved && n < l.qty) fewer.push(n ? T('{model} เหลือ {n} คัน (เดิมเลือก {was} คัน)', { model: a.model.name, n, was: l.qty }) : T('{model} ไม่ว่าง', { model: a?.model.name || MODELS[l.model]?.name || l.model }));
    });
    if (fewer.length) toast(`${T('วันใหม่มีรถไม่พอ')}: ${fewer.join(', ')}`, { warn: true, duration: 8000 });
    const lines = () => [...sel].filter(([, q]) => q > 0).map(([k, qty]) => { const [model, plan] = k.split('|'); return { model, plan, qty }; });

    const open = avail.filter((a) => a.left > 0);
    const shut = closedFor(shop, s);   // the shop is closed on the pick-up or return day, or out of its hours (0056)
    el.querySelector('#cn-avail-lead').innerHTML = shut ? `${rangeText(s)} · <b class="cn-bad">${esc(closedText(shut))}</b>` : open.length
      ? `${rangeText(s)} · ${daysText(days)} · ${T('มี <b>{open} รุ่น</b>ว่างจาก {all} รุ่น ราคาด้านล่างคือราคาเมื่อเช่า 1 คัน รวมค่าจองแล้ว', { open: open.length, all: avail.length })}`
      : `${rangeText(s)} · ${shopTooShort(avail, days) ? T('วันรับรถนี้ต้องเช่าอย่างน้อย {n} วัน', { n: esc(shopTooShort(avail, days)) }) : T('รถเต็มทุกรุ่นในวันที่คุณเลือก ลองเปลี่ยนวันด้านล่าง')}`;
    el.querySelector('#cn-table').innerHTML = tableHTML(shop, s, avail, sel, days);
    const reserveEl = el.querySelector('#cn-reserve');
    let bar = null;
    const phone = matchMedia('(max-width: 760px)');   // where the site's tab bar holds the foot of the screen (styles.css .cn-lqwrap)
    const cheapest = open.length ? Math.min(...open.flatMap((a) => a.plans.map((p) => p.payPerDay))) : 0;

    const pageStyle = document.documentElement.style;
    const reserveSize = new ResizeObserver(() => {
      const css = getComputedStyle(reserveEl);
      if (css.position === 'sticky' && css.bottom !== 'auto') {
        pageStyle.setProperty('--cn-reserve-clearance', `${reserveEl.offsetHeight + parseFloat(css.bottom)}px`);
      } else pageStyle.removeProperty('--cn-reserve-clearance');
    });
    reserveSize.observe(reserveEl);
    off.push(() => { reserveSize.disconnect(); pageStyle.removeProperty('--cn-reserve-clearance'); });

    const reserve = () => {
      const picked = lines();
      if (!picked.length) {
        toast(T('เลือกจำนวนรถที่ต้องการก่อนนะ'), { warn: true });
        M.shake(el.querySelector('.cn-qty'));
        return false;
      }
      store.setCart({ shopId: shop.id, lines: picked });
      app.go(`search/${shop.id}/book`);
      return true;
    };
    let asked = '', unpriced = '', alive = true;   // the selection a price is on its way for; why it did not come
    off.push(() => { alive = false; });
    const paint = () => {
      const picked = lines(), money = picked.length ? price(shop, s, picked) : null;
      /* what it costs in all: one bike's is known, several bikes' booking fee is asked of the server (fees do not add up) */
      const ask = { shopId: shop.id, search: s, lines: picked, addons: [] }, q = money && store.payQuote(ask), now = JSON.stringify(picked);
      if (money && !q && asked !== now) {
        asked = now;
        store.loadPayQuote(ask).then(() => { if (alive && JSON.stringify(lines()) === now) paint(); },
          (e) => { if (!alive || JSON.stringify(lines()) !== now) return; unpriced = errorText(e) || T('คิดราคาไม่สำเร็จ ลองอีกครั้ง'); paint(); });
        unpriced = '';
      }
      if (q) { asked = ''; unpriced = ''; }
      if (onePlan(avail)) reserveEl.innerHTML = summaryHTML({ shop, s, days, avail, picked, money, q, unpriced });
      else reserveEl.innerHTML = `<div class="cn-reserve__in">
        ${money ? `<p class="cn-reserve__sum"><b>${bikesText(money.bikes)}</b> ${T('ราคา')}</p>${q ? `<p class="cn-reserve__total">${baht(q.payTotal)}</p><small>${daysText(days)} · ${priceWords(shop, q.total, q)}</small>${savedTag(q.feeSaved)}` : `<small role="status">${unpriced ? esc(unpriced) : T('กำลังคิดราคา…')}</small>`}
          ${money.save ? `<span class="cn-reserve__save">${icon('tag')}${T('ประหยัด {amount}', { amount: baht(money.save) })}</span>` : ''}` : `<p class="cn-reserve__sum">${T('เลือกจำนวนรถที่ต้องการ แล้วกดจอง')}</p>`}
        ${C.btn(T('จองเลย'), { variant: 'primary', block: true, attrs: 'data-reserve' })}
        <ul class="cn-reserve__why"><li>${icon('zap')}${T('ยืนยันทันทีเมื่อจ่ายค่าจอง')}</li><li>${icon('check')}${T('ราคารวมค่าจองแล้ว')}</li><li>${icon('clock')}${T('ใช้เวลาเพียง 2 นาที')}</li></ul>
      </div>`;
      /* the bar at the foot: the picked bikes' own price per day and how many; before that, the shop's lowest price */
      bar?.update({
        total: q ? q.payTotal : null,
        price: q ? Math.round(q.payTotal / days) : cheapest,
        words: money ? { per: (unit) => `/ ${unit} · ${bikesText(money.bikes)}` } : null,
      });
      barShows();
    };
    /* the bar stays until the summary's own button can be pressed, and is back as soon as it cannot. On a phone the
       tab bar keeps the foot until a bike is picked, then this bar takes its place: never both. */
    let clear = true;   // the whole summary is in sight, between the header and the tab bar; hidden until the observer has looked
    const barShows = () => { if (!clear && (lines().length || !phone.matches)) bar?.show(); else bar?.hide(); };
    let seen = null, room = '';
    const watchSummary = () => {
      const css = getComputedStyle(reserveEl), next = `-${css.scrollMarginTop} 0px -${css.scrollMarginBottom}`;   // what covers the page above and below it (styles.css .cn-reserve)
      if (next === room) return;
      room = next; seen?.disconnect();
      seen = new IntersectionObserver((list) => {
        clear = list.at(-1).intersectionRatio >= .98;
        watchSummary();   // on the first page of a visit the tab bar comes in after this one is drawn (main.js topNav)
        barShows();
      }, { rootMargin: room, threshold: .98 });
      seen.observe(reserveEl);
    };
    watchSummary();
    addEventListener('resize', watchSummary);   // after place(), which measures the header
    phone.addEventListener('change', barShows);
    off.push(() => { seen.disconnect(); removeEventListener('resize', watchSummary); phone.removeEventListener('change', barShows); });
    paint();
    reserveEl.addEventListener('click', (e) => { if (e.target.closest('[data-reserve]')) reserve(); });

    /* how many: − and + beside each plan's price; never more of one model than the shop has free across its plans,
       nor more than maxQty in all */
    const table = el.querySelector('#cn-table');
    const qtys = [...table.querySelectorAll('[data-qty]')].map((box) => {
      const key = box.dataset.qty, [model] = key.split('|');
      return { key, model, box, q: C.qtyButton(box.querySelector('.gk-qty'), { onChange: (n) => {
        sel.set(key, n);
        box.closest('.cn-bk__plan, .cn-kc').classList.toggle('is-on', n > 0);
        limits(); paint();
      } }) };
    });
    /* a plan may take what the other plans of the same model have left */
    const left = (model, key) => {
      const a = avail.find((x) => x.model.id === model);
      return a.left - [...sel].filter(([k]) => k.startsWith(`${model}|`) && k !== key).reduce((n, [, v]) => n + v, 0);
    };
    const roomFor = (key) => maxQty() - [...sel].reduce((n, [k, v]) => n + (k === key ? 0 : v), 0);
    const limits = () => qtys.forEach((x) => x.q?.update({ max: Math.max(sel.get(x.key) || 0, Math.min(roomFor(x.key), left(x.model, x.key))) }));
    limits();
    off.push(() => qtys.forEach((x) => x.q?.destroy()));
    /* + at the limit: the kit nudges the number; say why (caught before the kit's own click) */
    let said = 0;
    table.addEventListener('click', (e) => {
      const b = e.target.closest('.gk-qty__more, .gk-qty__add'), qty = b?.closest('.gk-qty'); if (!qty) return;
      const full = b.matches('.gk-qty__add') ? qty.dataset.max === '0' : qty.classList.contains('gk-is-max'); if (!full) return;
      if (b.matches('.gk-qty__add')) M.shake(qty);
      if (Date.now() - said < 2500) return;   // one note, not one per press
      said = Date.now();
      const box = b.closest('[data-qty]'), key = box.dataset.qty, [model] = key.split('|'), a = avail.find((x) => x.model.id === model);
      toast((sel.get(key) || 0) < roomFor(key) ? T('{model} ว่างเพียง {n} คันในวันที่คุณเลือก', { model: a.model.name, n: a.left }) : T('จองร้านเดียวกันได้ไม่เกิน {n} คัน ให้เพื่อนจองคันที่เหลือจากบัญชีของตัวเองได้', { n: maxQty() }), { warn: true, duration: 6000 });
    }, true);

    /* a closer look at one model */
    /* a card's photos: the kit's carousel; the counter follows it */
    const cars = [...table.querySelectorAll('[data-car]')].map((car) => {
      const at = car.parentElement.querySelector('[data-at]');
      return C.carousel(car, { perView: { 0: 1 }, gap: 0, rewind: true, dots: false, arrows: car.children.length > 1, label: T('รูปรถ'),
        words: { prev: T('รูปก่อนหน้า'), next: T('รูปถัดไป') }, onChange: (i) => { if (at) at.textContent = i + 1; } });
    });
    off.push(() => cars.forEach((c) => c?.destroy()));
    table.addEventListener('click', (e) => {
      const b = e.target.closest('[data-model]'); if (!b) return;
      const a = avail.find((x) => x.model.id === b.dataset.model), m = a.model;
      modal({
        title: m.name, sub: specLine(m), anchor: b, size: 'lg',
        body: C.raw(`<div class="cn-mmodal"><div data-car></div>
          <dl class="cn-specs"><div><dt>${T('เครื่องยนต์')}</dt><dd>${m.cc} cc</dd></div><div><dt>${T('เกียร์')}</dt><dd>${gearLabel(m.gear)}</dd></div>${m.tank ? `<div><dt>${T('ถังน้ำมัน')}</dt><dd>${m.tank} ${T('ลิตร')}</dd></div>` : ''}<div><dt>${T('ที่นั่ง')}</dt><dd>${T('นั่งได้ {n} คน', { n: m.seats || 2 })}</dd></div><div><dt>${T('ที่ร้านมี')}</dt><dd>${a.line.units} ${T('คัน')}</dd></div></dl>
          <p class="cn-p">${esc(m.note)}</p>${bigBike(m) ? `<p class="cn-warnline">${icon('alert')}${T('รุ่นนี้ต้องใช้ใบขับขี่รถจักรยานยนต์ขนาดใหญ่ (บิ๊กไบค์)')}</p>` : ''}</div>`),
        onMount: (box) => { C.carousel(box.querySelector('[data-car]'), { slides: modelPhotos(m, shop, 4).map((src, i) => `<img src="${src}" alt="${i ? '' : esc(m.name)}">`), perView: { 0: 1 }, rewind: true }); },
      });
    });

    /* other dates for this shop */
    const box = searchBox(el.querySelector('#cn-search'), { city: false, compact: true, shop, cta: T('เปลี่ยนวันที่'), onSearch: (v) => { carried = { shopId: shop.id, lines: lines() }; store.setSearch(v); app.refresh(); setTimeout(() => goTo('avail'), 60); } });
    off.push(() => box.destroy());

    /* phone and tablet: price and Book stay in reach while the summary is not (when: barShows above) */
    if (open.length) {
      bar = C.bookBar(el.querySelector('#cn-bookbar'), {
        price: cheapest, unit: 'day', dates: `${dDM(s.from)} – ${dDM(s.to)} · ${daysText(days)}`, note: T('ยืนยันทันทีเมื่อจ่ายค่าจอง·bar'), open: false, below: 1000,
        format: baht, onDates: () => box.open('dates', document.querySelector('.gk-bkbar__dates')), onBook: () => reserve(),
      });
      off.push(() => bar?.destroy());
      paint();
    }

    /* where it is: the shop, the point distances are measured from, and the other shops in town */
    const mapBox = el.querySelector('#cn-shopmap');
    let map = null, gone = false;
    off.push(() => { gone = true; map?.destroy(); });
        const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const start = () => shopMap(mapBox, mapOpts(shop)).then((m) => { if (gone) m.destroy(); else { map = m; m.highlight(shop.id); } }).catch(() => mapBox.isConnected && mapFailed(mapBox, start)); start();
    }, { rootMargin: '300px' });
    io.observe(mapBox); off.push(() => io.disconnect());

    /* the small map beside the photos: only the shop's pin, no dragging; a click opens the full map over the page */
    const mini = el.querySelector('#cn-minimap');
    let miniMap = null;
    off.push(() => miniMap?.destroy());
    const io2 = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io2.disconnect();
      shopMap(mini, { points: [{ id: shop.id, at: shop.at, shape: 'pin', title: shop.name, tone: 'main' }], zoom: 14, interactive: false })
        .then((m) => { if (gone) m.destroy(); else miniMap = m; })
        .catch(() => mini.classList.remove('is-loading'));   // no map: the box stays plain and still opens the map pop-up
    }, { rootMargin: '200px' });
    io2.observe(mini); off.push(() => io2.disconnect());
    const ad = nativeAd(el.querySelector('[data-ad]'), 'detail', { city: shop.city });
    off.push(() => ad?.destroy?.());

    /* reviews and FAQ */
    /* one listener for the section: the carousel may move its slides around */
    el.querySelector('#cn-reviews').addEventListener('click', (e) => {
      const topic = e.target.closest('[data-topic]');
      if (topic) allReviews(shop, topic.dataset.topic); else if (e.target.closest('[data-allrev]')) allReviews(shop);
    });
    const car = el.querySelector('#cn-revcar');
    /* the arrows sit in the heading row beside "see all", not over the cards, where they covered the first lines */
    const carBtns = [...el.querySelectorAll('[data-car]')];
    const carSync = () => {
      const dots = [...car.querySelectorAll('.gk-cr__dot')], at = dots.findIndex((d) => d.classList.contains('gk-is-on'));
      carBtns.forEach((b) => { b.hidden = dots.length < 2; b.disabled = +b.dataset.car < 0 ? at <= 0 : at === dots.length - 1; });
    };
    const revCar = car && C.carousel(car, { perView: { 0: 1, 560: 2, 900: 3 }, gap: 12, arrows: false, onChange: carSync });
    if (revCar) {
      carBtns.forEach((b) => b.addEventListener('click', () => (+b.dataset.car < 0 ? revCar.prev() : revCar.next())));
      const ro = new ResizeObserver(() => requestAnimationFrame(carSync)); ro.observe(car);
      carSync(); off.push(() => ro.disconnect());
    }
    off.push(() => revCar?.destroy?.());
    mountQuestions(el, shop, route);
    /* the shop's own trips (src/tours.js): shown once it has some, opened in place over the page */
    off.push(mountTourList(el.querySelector('#cn-tours'), { shop: shop.id, chips: false, rent: { from: s.from, to: s.to },
      title: T('ทริปจาก{shop}', { shop: esc(shop.name) }), sub: T('จองพร้อมรถ หรือจองทริปอย่างเดียวก็ได้') }));
    /* its packages (a bike + one of its trips at a discount, 0026): above the trips, opened in place */
    off.push(mountPackageList(el.querySelector('#cn-packs'), { shop: shop.id, title: T('แพ็กเกจรถ + ทริปของ{shop}', { shop: esc(shop.name) }) }));
    const acc = C.accordion(el.querySelector('#cn-faq'), { items: faqs(shop), look: 'cards', marker: 'plus' });
    off.push(() => acc?.destroy?.());

    return () => off.forEach((f) => f());
  },
};
