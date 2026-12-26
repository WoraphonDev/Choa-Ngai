/* หน้าพื้นที่ — #/area/<slug>, the public "rent a motorbike in <area>" page. Ported from KheePai's area.js.
   On the real site this is a server-rendered page at /th|en|zh/rent/<slug>; here it shows the same content,
   plus a team panel with the two gates: enough bikes to be indexed, and no [ต้องตรวจ] left before publishing.
   The numbers come from the shops on the marketplace (shops → models → bikes), never typed by hand. */
import { cheapest, dayPrice, forOneDay, lowest } from '../../../page-words.js';
import * as C from '@gecko-ui-kit/components';
import { store } from '../../../store.js';
import { baht, icon, esc, shopMini, facList, BRAND } from '../../../ui.js';
import { MODELS, TYPES, cityOf, typeLabel, shopCover, placePhoto } from '../../../data/catalog.js';
import { placeOf, PLACES, SECTIONS, FAQ, TYPE_NAMES, INDEX_MIN, SITE, spotName } from '../../../data/places.js';
import { scenePhoto } from '../../../data/art.js';
import { shopMap, mapFailed } from '../../../map.js';
import { T as tr, LANG, pageLang, pickName } from '../../../i18n.js';
import { onePlural } from '../../../i18n/translate.js';
import { dropServerLd } from '../../../seo-path.js';
import { cityHead } from '../../../seo-titles.js';
import { guideOf } from '../../../guides.js';
import { REMOTE, api } from '../../../remote.js';
import { PAY, depositAnswer, payAnswer } from '../../../pay-words.js';
import { keepWhole, NO_REVIEWS, payTrue, scoreIn, subList, tipsCard } from './area-sub.js';
import { mountTourList } from '../tours-ui.js';
import { thaiDate } from '../../../thai-time.js';

const LANGS = [['th', 'ไทย'], ['en', 'English'], ['zh', '中文']];
const LOCALES = { th: 'th-TH-u-ca-gregory', en: 'en-GB', zh: 'zh-CN' };   // Western years, like the rest of the site (src/i18n.js LOCALE)
let lang = LANG;   // the guide opens in the visitor's language; the switch below previews the others

const current = (route) => placeOf(route?.params?.slug);   // none: the list of every destination
const fillText = (s, v) => onePlural(s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? ''));   // "1 shops" → "1 shop" (QA M17)
/* into the page: escaped. The values hold what shops typed (an area's name), which must show as text, never as markup
   (FIX-03). fillText is for JSON-LD, which is serialised on its own */
const fill = (s, v) => esc(fillText(s, v));

/* words the page uses around the numbers (zh: drafts, not checked yet) */
const T = {
  th: {
    h: 'เช่ามอเตอร์ไซค์{place}', updated: 'อัปเดต', popular: 'รุ่นที่มีให้เช่ามากที่สุด', modelLine: '{n} คัน · {s} ร้าน · เริ่มต้น {p} ราคารวมสำหรับ 1 วัน', away: '{km} กม.',
    leadNone: 'ยังไม่มีร้านเช่า{in}{place}ที่เปิดรับจองบน {brand} ราคา จุดรับรถ และรีวิวจริงจะแสดงที่หน้านี้ทันทีที่ร้านแรกเปิด',
    soon: 'แสดงเมื่อมีร้านเปิดรับจอง', noneBody: 'ร้านเช่าในพื้นที่นี้กำลังทยอยเข้าร่วม ลองดูจุดหมายใกล้เคียงด้านล่าง',
    lead: '{place}มีมอเตอร์ไซค์ให้เช่า {n} คันจาก {shops} ร้านบน {brand} ราคารวมสำหรับ 1 วัน {min}–{max} รับรถได้ที่{spots} ทุกการจองยืนยันทันทีเมื่อจ่ายค่าจอง',
    kpi: ['คันให้เช่า', 'ร้านเช่า', 'เริ่มต้น · ราคารวมสำหรับ 1 วัน', 'คะแนนรีวิวเฉลี่ย'],
    prices: 'ราคาตามประเภทรถ', cols: ['ประเภท', 'จำนวนคัน', 'ราคารวมสำหรับ 1 วัน', 'เช่า 7 วัน เริ่ม (ต่อวัน)'],
    spots: 'จุดรับรถ', spotLine: '{s} ร้าน · {n} คัน · ส่งถึงที่พักฟรี {d} ร้าน', map: 'แผนที่ร้านเช่า', shops: 'ร้านเช่า{in}{place}', from: 'เริ่มต้น', perDay: 'ราคารวมสำหรับ 1 วัน', faq: 'คำถามที่พบบ่อย', nearby: 'พื้นที่ใกล้เคียง', none: 'ยังไม่มีร้าน', count: '{n} ร้าน',
    guides: 'ย่านและสถานที่ใน{place}', districts: 'ย่าน', arrive: 'สนามบิน ท่าเรือ และสถานีขนส่ง',
    a: {
      price: 'ราคารวมสำหรับ 1 วันบน {brand} อยู่ที่ {min}–{max} จากรถ {n} คันใน {shops} ร้าน เช่า 7 วันเริ่ม {week} ต่อวัน ราคารวมค่าจอง หมวกกันน็อก และภาษีแล้ว',
      deposit: 'มัดจำ {deposit} ต่อคัน แล้วแต่ร้าน จ่ายที่ร้านตอนรับรถ และคืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม',
      passport: 'มี {np} จาก {shops} ร้านที่ไม่เก็บพาสปอร์ตตัวจริง',
      delivery: 'ได้ มี {d} จาก {shops} ร้านที่ส่งรถถึงที่พักฟรี ร้านอื่นส่งได้โดยมีค่าบริการ เลือกได้ในขั้นตอนจอง',
    },
  },
  en: {
    h: 'Rent a motorbike {in} {place}', updated: 'Updated', popular: 'Most available models', modelLine: '{n} bikes · {s} shops · from {p}, total price for 1 day', away: '{km} km',
    leadNone: 'No rental shop {in} {place} takes bookings on {brand} yet. Real prices, pick-up points and reviews appear here as soon as the first shop opens.',
    soon: 'Shown once a shop takes bookings', noneBody: 'Rental shops here are joining. Try a nearby destination below.',
    lead: '{brand} lists {n} motorbikes for rent {in} {place} from {shops} shops. The total price for 1 day is {min} to {max}. Pick-up points: {spots}. Every booking is confirmed as soon as you pay the booking fee.',
    kpi: ['bikes for rent', 'rental shops', 'from · total price for 1 day', 'average review score'],
    prices: 'Prices by bike type', cols: ['Type', 'Bikes', 'Total price for 1 day', '7 days from (per day)'],
    spots: 'Pick-up points', spotLine: '{s} shops · {n} bikes · {d} deliver for free', map: 'Map of rental shops', shops: 'Rental shops {in} {place}', from: 'from', perDay: 'total price for 1 day', faq: 'FAQ', nearby: 'Nearby', none: 'No shops yet', count: '{n} shops',
    guides: 'Districts and places {in} {place}', districts: 'Districts', arrive: 'Airports, piers and stations',
    a: {
      price: 'On {brand}, {n} bikes in {shops} shops cost {min}–{max} in total for 1 day. Rentals of 7 days start at {week} a day. Prices include the booking fee, a helmet and tax.',
      deposit: 'The deposit is {deposit} per bike, depending on the shop. You pay it at the shop and get it back in full when you return the bike as you got it.',
      passport: '{np} of {shops} shops do not keep your passport.',
      delivery: 'Yes. {d} of {shops} shops deliver to where you stay for free; the others deliver for a fee. You choose it when you book.',
    },
  },
  zh: {
    h: '{place}摩托车租赁', updated: '更新于', popular: '最多可租车型', modelLine: '{n} 辆 · {s} 家车行 · {p} 起，1 天总价', away: '{km} 公里',
    leadNone: '{place}暂无在 {brand} 上开放预订的车行。第一家车行开业后，这里会立即显示真实价格、取车地点和评价。',
    soon: '有车行开放预订后显示', noneBody: '本地车行正在陆续加入，可先看看下方的附近地区。',
    lead: '{brand} 在{place}有 {shops} 家车行共 {n} 辆摩托车出租，1 天总价 {min}–{max}。取车地点：{spots}。支付预订费后即时确认。',
    kpi: ['辆可租', '家车行', '起价 · 1 天总价', '平均评分'],
    prices: '各车型价格', cols: ['车型', '数量', '1 天总价', '租 7 天起价（每天）'],
    spots: '取车地点', spotLine: '{s} 家车行 · {n} 辆 · {d} 家免费送车', map: '车行地图', shops: '{place}的车行', from: '起价', perDay: '1 天总价', faq: '常见问题', nearby: '附近地区', none: '暂无车行', count: '{n} 家车行',
    guides: '{place}的区域与交通站点', districts: '区域', arrive: '机场、码头和车站',
    a: {
      price: '{brand} 上 {shops} 家车行共有 {n} 辆，1 天总价 {min}–{max}，租 7 天每天 {week} 起。价格含预订费、头盔和税。',
      deposit: '押金每辆 {deposit}，视车行而定；到店支付，按原样还车后全额退还。',
      passport: '{shops} 家中有 {np} 家不扣留护照原件。',
      delivery: '可以。{shops} 家中有 {d} 家免费送车到住处，其余收取送车费，预订时可选择。',
    },
  },
};

/* everything the page says with numbers, worked out from the shops on the store */
function facts(place) {
  const shops = store.shops().filter((s) => s.city === place.city);
  const lines = shops.flatMap((s) => s.fleet.filter((l) => !l.closed && l.units > 0).map((l) => ({ ...l, shop: s, m: MODELS[l.model] })));
  const n = lines.reduce((a, l) => a + l.units, 0), prices = lines.map(dayPrice).filter((p) => p != null);
  const week = (l) => l.weekPerDay ?? Infinity;   // a day of a 7-day rental with the shop's deal, booking fee included (GET /api/shops)
  const spots = [...new Set(shops.map((s) => s.areaTh ?? s.area))].map((a) => {
    const here = shops.filter((s) => (s.areaTh ?? s.area) === a);
    return { name: { th: a, en: spotName(a, 'en'), zh: spotName(a, 'zh') }, s: here.length, n: here.reduce((x, s) => x + s.fleet.reduce((y, l) => y + (l.closed ? 0 : l.units), 0), 0), d: here.filter((s) => s.facilities.includes('delivery')).length };
  }).sort((x, y) => y.n - x.n);
  const types = TYPES.map(([id]) => {
    const t = lines.filter((l) => l.m.type === id); if (lowest(t) == null) return null;
    return { id, n: t.reduce((a, l) => a + l.units, 0), min: lowest(t), max: Math.max(...t.map((l) => dayPrice(l) ?? 0)), week: Math.min(...t.map(week)) };
  }).filter(Boolean);
  const models = Object.values(lines.reduce((acc, l) => { const m = (acc[l.model] ||= { name: l.m.name, n: 0, s: 0, p: Infinity }); m.n += l.units; m.s++; m.p = Math.min(m.p, dayPrice(l) ?? Infinity); return acc; }, {})).filter((m) => m.p < Infinity).sort((a, b) => b.n - a.n).slice(0, 5);
  const rev = shops.reduce((a, s) => a + s.reviews, 0);
  return {
    shops: [...shops].sort((a, b) => b.score * Math.log(b.reviews + 2) - a.score * Math.log(a.reviews + 2)),
    n, min: prices.length ? Math.min(...prices) : 0, max: prices.length ? Math.max(...prices) : 0, week: n ? Math.min(...lines.map(week)) : 0,
    delivery: shops.filter((s) => s.facilities.includes('delivery')).length, nopassport: shops.filter((s) => s.facilities.includes('nopassport')).length,
    score: rev ? shops.reduce((a, s) => a + s.score * s.reviews, 0) / rev : 0, reviews: rev, spots, types, models,
  };
}

/* no bikes for rent here yet (a new destination, or launch day): the answers built from numbers would read "฿0", so
   the page says so once and keeps the questions that do not need a shop */
const noBikes = (f) => !f.n;
const autoFaq = (f) => FAQ.filter((q) => q.auto && (!noBikes(f) || q.id === 'instant'));
/* a question's answer from the data, as text. Confirming, paying and cancelling: the words of src/pay-words.js, with these shops' hours */
const answerOf = (q, f, l, v) => (q.id === 'instant' ? [PAY[l].confirmed, ...(payTrue(f.shops) ? [payAnswer(l, f.shops.map((s) => s.cancelHours))] : [])].join(PAY[l].join)
  : q.id === 'deposit' ? [depositAnswer(l, T[l].a.deposit, f.shops.map((s) => s.deposit), baht), fillText(T[l].a.passport, v)].join(PAY[l].join) : fillText(T[l].a[q.id], v));
const soon = (w) => `<p class="cn-muted">${w.soon}</p>`;

const typeName = (id, l) => (l === 'th' ? typeLabel(id) : TYPE_NAMES[id]?.[l] ?? id);
const list3 = (arr, l) => (l === 'th' ? arr.join(' ') : arr.join(l === 'zh' ? '、' : ', '));

/* a part someone still has to write: what to fill in, and from which fact sheet section */
const todo = (title, ref, ask) => `
  <div class="cn-todo">
    <div class="cn-todo__top"><span class="cn-todo__tag">${tr('[ต้องตรวจ]')}</span><b>${title}</b><small>${tr('fact sheet ข้อ {ref}', { ref })}</small></div>
    ${ask?.length ? `<ul>${ask.map((a) => `<li>${a}</li>`).join('')}</ul>` : ''}
  </div>`;

function todos(place, l) {
  const text = place.text[l] || {};
  return SECTIONS.filter((s) => !text[s.id]).length + (text.spots ? 0 : 1) + FAQ.filter((f) => !f.auto && !text[`faq_${f.id}`]).length;
}

function vars(place, f, l) {
  return {
    place: place.name[l], brand: BRAND, in: l === 'th' ? (place.island ? tr('บน') : tr('ใน')) : l === 'en' ? (place.island ? 'on' : 'in') : '', n: f.n, shops: f.shops.length, min: baht(f.min), max: baht(f.max), week: baht(f.week),
    d: f.delivery, np: f.nopassport, spots: list3(f.spots.map((s) => s.name[l]), l),
  };
}

/* schema.org for Google and AI crawlers: only facts we can back up (numbers from the data, answered FAQs) */
function jsonLd(place, f, l) {
  const url = `${SITE}/${l}/rent/${place.id}`, w = T[l], v = vars(place, f, l);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: BRAND, item: `${SITE}/${l}` },
        { '@type': 'ListItem', position: 2, name: fillText(w.h, v), item: url },
      ] },
      { '@type': 'TouristDestination', name: place.name[l], alternateName: [...Object.values(place.name).filter((x) => x !== place.name[l]), ...place.aliases], url },
      ...(noBikes(f) ? [] : [{ '@type': 'Product', name: fillText(w.h, v), url, brand: { '@type': 'Brand', name: BRAND },
        offers: { '@type': 'AggregateOffer', priceCurrency: 'THB', lowPrice: f.min, highPrice: f.max, offerCount: f.n },
        ...(f.reviews ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: +f.score.toFixed(1), bestRating: 10, worstRating: 1, reviewCount: f.reviews } } : {}) }]),
      { '@type': 'ItemList', name: fillText(w.shops, v), itemListElement: f.shops.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${l}/shop/${s.id}`, name: l === 'th' ? (s.nameTh ?? s.name) : s.en })) },
      { '@type': 'FAQPage', mainEntity: autoFaq(f).map((q) => ({
        '@type': 'Question', name: fillText(q.q[l], v), acceptedAnswer: { '@type': 'Answer', text: answerOf(q, f, l, v) } })) },
    ],
  };
}

/* the team's tools (index status, topics still to write, the page in th / en / zh) show only with ?team=1:
   travellers, who now arrive from search engines at /th|en/rent/<place>, see the page in the site's language */
const team = (route) => route?.query?.get?.('team') === '1';

function teamPanel(place, f) {
  const indexed = f.n >= INDEX_MIN;
  const left = { th: todos(place, 'th'), en: todos(place, 'en') };
  return `
    <div class="cn-areateam__head">${icon('lock')}<b>${tr('สำหรับทีมงาน')}</b><small>${tr('ผู้ใช้จริงไม่เห็นแถบนี้')}</small></div>
    <div class="cn-areateam__gates">
      <div class="cn-gate ${indexed ? 'is-ok' : 'is-wait'}"><small>${tr('ให้ Google/AI ค้นเจอ')}</small><b>${indexed ? 'index' : 'noindex'}</b><span>${tr('มีรถ {n} คัน (เกณฑ์ {min} คัน)', { n: f.n, min: INDEX_MIN })}</span></div>
      <div class="cn-gate ${f.n ? 'is-ok' : 'is-wait'}"><small>${tr('เนื้อหาจากข้อมูล')}</small><b>${f.n ? tr('เผยแพร่ได้') : tr('ยังไม่มีข้อมูล')}</b><span>${tr('สร้างจากข้อมูลร้านอัตโนมัติ ทั้ง 3 ภาษา อัปเดตทุกครั้งที่ราคาหรือจำนวนรถเปลี่ยน')}</span></div>
      <div class="cn-gate is-wait"><small>${tr('เนื้อหาเสริมจากคนในพื้นที่ (ไม่บังคับ)')}</small><b>${tr('ยังเพิ่มได้ {n} หัวข้อ', { n: left.th })}</b><span>${tr('ไทย {th} · อังกฤษ {en} · จีนแปลจากอังกฤษที่ตรวจแล้ว', { th: left.th, en: left.en })}</span></div>
    </div>
    <div class="cn-areateam__mores"><details class="cn-areateam__more">
      <summary>${tr('หัวข้อเสริมที่ยังไม่มี (เขียนจาก docs/content/fact-sheet-template.md แล้วใส่ในหลังบ้าน › คู่มือจุดหมาย)')}</summary>
      <div class="cn-areawritten">${SECTIONS.filter((x) => !place.text.th[x.id]).map((x) => todo(x.title.th, x.ref, x.ask)).join('')}</div>
    </details>
    <details class="cn-areateam__more">
      <summary>${tr('URL, hreflang และข้อมูล JSON-LD ที่บอท Google/AI เห็น')}</summary>
      <ul class="cn-small">${LANGS.map(([l]) => `<li><code>${SITE}/${l}/rent/${place.id}</code> · hreflang="${l === 'zh' ? 'zh-Hans' : l}"</li>`).join('')}
        <li><code>&lt;meta name="robots" content="${indexed ? 'index,follow' : 'noindex,follow'}"&gt;</code></li></ul>
      <pre class="cn-ld">${JSON.stringify(jsonLd(place, f, lang), null, 2).replace(/</g, '&lt;')}</pre>
    </details></div>`;
}

/* a written topic: plain text from หลังบ้าน › คู่มือจุดหมาย (content.area_contents), a paragraph per blank line */
const paras = (s) => String(s).split(/\n{2,}/).map((x) => `<p class="cn-p">${esc(x).replace(/\n/g, '<br>')}</p>`).join('');

/** the destination's published topics on top of the sample ones (src/data/places.js), as page() reads them */
const withTexts = (place, rows) => {
  const text = Object.fromEntries(['th', 'en', 'zh'].map((l) => [l, { ...(place.text[l] || {}) }]));
  for (const r of rows) Object.assign(text[r.language] ||= {}, { [r.sectionCode]: r.body, [`${r.sectionCode}:title`]: r.title });
  return { ...place, text };
};

function page(place, f, l) {
  const w = T[l], v = vars(place, f, l), text = place.text[l] || {};
  const date = thaiDate(Date.now(), { day: 'numeric', month: 'short', year: 'numeric' }, LOCALES[l]);
  const none = noBikes(f);
  const kpis = [f.n, f.shops.length, none ? '–' : baht(f.min), f.reviews ? `${f.score.toFixed(1)} / 10` : '–'];
  const hl = l === 'zh' ? 'zh-Hans' : l;

  /* extra text from people who know the place shows only once it is written; nothing is asked of the visitor */
  const written = SECTIONS.filter((x) => text[x.id]).map((x) => C.card({ title: esc(text[`${x.id}:title`] || x.title[l]), body: paras(text[x.id]) })).join('');
  const auto = autoFaq(f);
  const faq = FAQ.filter((q) => auto.includes(q) || (!q.auto && l !== 'zh' && text[`faq_${q.id}`]));

  return `
    ${l === 'zh' ? `<p class="cn-areanote">${icon('alert')}${tr('ข้อความภาษาจีนหน้านี้เป็นร่างจาก AI ยังไม่ผ่านการตรวจ')}</p>` : ''}
    <section class="cn-arealead" lang="${hl}">
      ${fillText(w.h, v) === words(place, f, l).h1 ? '' : `<h2>${fill(w.h, v)}</h2>`}
      <p class="cn-arealead__answer">${fill(none ? w.leadNone : w.lead, v)}</p>
      <small class="cn-muted">${icon('refresh')} ${w.updated} ${date}</small>
      <div class="cn-areakpis">${w.kpi.map((k, i) => `<div><b>${kpis[i]}</b><small>${k}</small></div>`).join('')}</div>
    </section>

    <div class="cn-pgrid cn-pgrid--even" lang="${hl}">
      ${C.card({ title: w.prices, body: none ? soon(w) : `<div class="gk-table-wrap"><table class="gk-table"><thead><tr>${w.cols.map((c, i) => `<th${i ? ' class="cn-num"' : ''}>${c}</th>`).join('')}</tr></thead><tbody>
        ${f.types.map((t) => `<tr><td>${esc(typeName(t.id, l))}</td><td class="cn-num">${t.n}</td><td class="cn-num">${t.min === t.max ? baht(t.min) : `${baht(t.min)}–${baht(t.max)}`}</td><td class="cn-num">${baht(t.week)}</td></tr>`).join('')}
        </tbody></table></div>` })}
      ${C.card({ title: w.spots, body: `${f.spots.length ? '' : soon(w)}<ul class="cn-spots">${f.spots.map((s) => `<li>${icon('pin')}<div><b>${esc(s.name[l])}</b><small>${fill(w.spotLine, s)}</small></div></li>`).join('')}</ul>
        ${l !== 'zh' && text.spots ? `<p class="cn-p">${esc(text.spots).replace(/\n/g, '<br>')}</p>` : ''}` })}
    </div>

    <section class="cn-areasec"><h2 class="cn-h2">${w.map}</h2><div class="cn-mapbox cn-mapbox--area" id="cn-area-map"></div></section>

    ${written ? `<div class="cn-areawritten">${written}</div>` : ''}

    <section class="cn-areasec" lang="${hl}">
      <h2 class="cn-h2">${fill(w.shops, v)}</h2>${l === LANG && f.shops.length ? `<p class="cn-lead"><a class="cn-arealink" href="#/search" data-search="${place.city}">${tr('ดูรถว่างตามวันที่ของคุณ')} ${icon('arrowR')}</a></p>` : ''}
      ${f.shops.length ? '' : C.empty('store', w.none, w.noneBody)}
      <div class="cn-tops">${f.shops.map((s) => `
        <a class="gk-card cn-top" href="#/search/${s.id}"><img src="${shopCover(s)}" alt="" loading="lazy">
          <div class="cn-top__body"><b>${esc(l === 'th' ? (s.nameTh ?? s.name) : s.en)}</b><small>${icon('pin')}${esc(spotName(s.areaTh ?? s.area, l))}</small>
            ${l === 'th' ? `<div class="cn-facs">${facList(s.facilities, 2)}</div>` : ''}
            <div class="cn-top__foot">${scoreIn(s, l)}
              ${cheapest(s) == null ? '' : `<span class="cn-top__price"><small>${w.from}</small><b>${baht(cheapest(s))}</b><small class="cn-1day">${w.perDay}</small></span>`}</div></div></a>`).join('')}</div>
    </section>

    <section class="cn-areasec cn-tours" id="cn-area-tours" hidden></section>

    <section class="cn-areasec" id="cn-area-guides" lang="${hl}" hidden></section>

    <div class="cn-pgrid cn-pgrid--even" lang="${hl}">
      ${C.card({ title: w.faq, body: `<div class="cn-faq">${faq.map((q, i) => `<details ${i ? '' : 'open'}><summary>${fill(q.q[l], v)}</summary><p>${q.auto ? esc(answerOf(q, f, l, v)) : esc(text[`faq_${q.id}`]).replace(/\n/g, '<br>')}</p></details>`).join('')}</div>` })}
      <div class="cn-areaside">
        ${C.card({ title: w.popular, body: `${f.models.length ? '' : soon(w)}<ul class="cn-spots">${f.models.map((m) => `<li>${icon('moto')}<div><b>${esc(m.name)}</b><small>${fill(w.modelLine, { n: m.n, s: m.s, p: baht(m.p) })}</small></div></li>`).join('')}</ul>` })}
        ${C.card({ title: w.nearby, body: `<ul class="cn-spots">${place.nearby.map((p) => `<li>${icon('globe')}<div><b>${esc(p.name[l])}</b><small>${fill(w.away, p)} · ${fill(w.count, { n: store.shops().filter((x) => x.city === p.city).length })}</small></div><a class="cn-areanear" href="#/area/${p.id}" aria-label="${p.name[l]}">${icon('arrowR')}</a></li>`).join('')}</ul>` })}
      </div>
    </div>`;
}

/* every destination: the way in to its page */
const indexHTML = () => `<div class="cn-dests cn-dests--guide">${PLACES.map((p, i) => { const f = facts(p), c = cityOf(p.city); return `
  <a class="cn-dest" href="#/area/${p.id}">
    <img src="${placePhoto(p.city, 0) ?? scenePhoto(c.scene, { type: i % 3 === 2 ? 'maxi' : 'scooter', color: ['#e23b3b', '#f2b84b', '#3b6fd9', '#0b6e6a'][i % 4], hue: i })}" alt="" loading="lazy">
    <span class="cn-dest__text"><b>${esc(tr('เช่ามอเตอร์ไซค์{place}', { place: pickName(p.name.th, p.name.en) }))}</b><small>${!f.n ? tr('ยังไม่มีร้านเปิดรับจอง') : tr(f.shops.length === 1 ? '{shops} ร้าน · {n} คัน · {min}–{max}·1' : '{shops} ร้าน · {n} คัน · {min}–{max}', { shops: f.shops.length, n: f.n, min: baht(f.min), max: baht(f.max) })}</small>${f.n ? `<small class="cn-1day">${forOneDay()}</small>` : ''}<em>${esc(c.blurb)}</em></span>
  </a>`; }).join('')}</div>`;

/* the title and h1 the server sent for this page (server/seo.js), in the page's language */
const words = (p, f = facts(p), l = pageLang()) => cityHead(l, { city: p.name[l], shops: f.shops.length, from: f.min || null });

export default {
  headMount: (head, sub, app, route) => { const p = current(route); if (p) keepWhole(head, p.name[pageLang()]); },
  meta: (route) => { const p = current(route); return p ? { title: words(p).title } : null; },
  head: (sub, app, route) => {
    const p = current(route);
    const forTeam = team(route);
    if (!p && route?.params?.slug) return { eyebrow: tr('คู่มือจุดหมาย'), title: tr('ไม่พบหน้านี้') };   // the title of the server's 404 too
    if (!p) return { eyebrow: tr('คู่มือจุดหมาย'), title: tr('เช่ามอเตอร์ไซค์ที่ไหนดี'), sub: tr('ราคา จุดรับรถ รุ่นยอดนิยม และคำถามที่พบบ่อยของทั้ง {n} จุดหมาย ตัวเลขทุกตัวมาจากร้านบน {brand}', { n: PLACES.length, brand: BRAND }) };
    return {
      eyebrow: tr('คู่มือจุดหมาย'),
      title: words(p).h1,
      sub: forTeam ? tr('หน้าที่ให้ Google และ AI ค้นเจอ สร้างจากข้อมูลร้านในระบบทั้งหมด และอัปเดตเองเมื่อราคาหรือจำนวนรถเปลี่ยน')
        : tr('ราคา ร้าน จุดรับรถ และคำถามที่พบบ่อย อัปเดตจากข้อมูลร้านจริง'),
    };
  },
  body: (sub, app, route) => (current(route) ? `
    <a class="cn-back" href="#/area">${icon('chevL')}${tr('จุดหมายทั้งหมด')}</a>
    ${team(route) ? `<div class="cn-areabar" data-rise>${C.seg('lang', LANGS, lang, { size: 'sm' })}<span class="cn-small cn-muted">${tr('ภาษาของหน้า · เว็บจริงอยู่ที่ /th /en /zh')}</span></div>
    <section class="cn-areateam" id="cn-areateam" data-rise></section>` : ''}
    <div id="cn-area"></div>` : route?.params?.slug ? C.empty('pin', tr('ไม่พบจุดหมายนี้'), tr('อาจเปลี่ยนชื่อไปแล้ว หรือลิงก์พิมพ์ผิด'), `<a class="gk-btn gk-btn--primary" href="#/area">${tr('จุดหมายทั้งหมด')}</a>`) : indexHTML()),

  mount(el, sub, app, route) {
    const host = el.querySelector('#cn-area'); if (!host) return;
    if (!team(route)) lang = pageLang();   // a preview in another language from the team's switch does not stay for travellers (/zh/… opens in Chinese)
    let place = current(route);
    const city = cityOf(place.city);
    const ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'cn-ldjson';
    const robots = document.createElement('meta'); robots.name = 'robots';
    dropServerLd(); document.head.append(ld, robots);
    let map = null, alive = true, tours = null;

    const draw = () => {
      const f = facts(place);
      map?.destroy(); map = null;
      const panel = el.querySelector('#cn-areateam'); if (panel) panel.innerHTML = teamPanel(place, f);
      host.innerHTML = page(place, f, lang);
      ld.textContent = JSON.stringify(jsonLd(place, f, lang));
      robots.content = f.n >= INDEX_MIN ? 'index,follow' : 'noindex,follow';
      host.querySelectorAll('[data-search]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); store.setSearch({ city: a.dataset.search }); app.go('search'); }));
      const box = host.querySelector('#cn-area-map');
      const startMap = () => shopMap(box, {
        centre: { at: city.at, name: lang === 'th' ? city.centre : city.en },
        points: f.shops.map((s) => ({ id: s.id, at: s.at, shape: 'pin', title: lang === 'th' ? (s.nameTh ?? s.name) : s.en,
          html: shopMini({ href: `#/search/${s.id}`, img: shopCover(s), name: lang === 'th' ? (s.nameTh ?? s.name) : s.en, score: s.reviews ? s.score : 0, lines: [lang === 'th' ? esc(`${s.areaTh ?? s.area}, ${city.th}`) : '', s.reviews ? '' : NO_REVIEWS[lang]],   // text from the shop: escaped (QA M5)
            price: cheapest(s) == null ? '' : `<small>${T[lang].from}</small><b>${baht(cheapest(s))}</b><small>${T[lang].perDay}</small>` }) })),
      }).then((m) => { if (alive && box.isConnected) map = m; else m.destroy(); }).catch(() => box.isConnected && mapFailed(box, startMap)); startMap();
      guides(f);
      /* trips and activities at the destination (src/tours.js): shown once there are some, opened in place */
      tours?.();
      tours = mountTourList(host.querySelector('#cn-area-tours'), { city: place.city, title: tr('ทริปและกิจกรรมที่{place}', { place: pickName(place.name.th, place.name.en) }),
        sub: tr('จากร้านเช่ารถในพื้นที่ จองแยกจากรถ หรือเพิ่มตอนจองรถก็ได้') });
    };
    /* the destination's districts and places (their own pages, area-sub.js) and the tips shops wrote about the whole
       destination: from the API or the sample data, so drawn when they come */
    const guides = (f) => guideOf(place.id).then((g) => {
      const box = host.querySelector('#cn-area-guides');
      if (!alive || !box || !g) return;
      const w = T[lang], v = vars(place, f, lang), tips = g.tips.filter((t) => t.scope === 'city' && t.lang === lang);
      if (!g.districts.length && !g.places.length && !tips.length) return;
      box.innerHTML = `<h2 class="cn-h2">${fill(w.guides, v)}</h2>
        <div class="cn-pgrid cn-pgrid--even">
          ${g.districts.length ? C.card({ title: w.districts, body: subList(place, g.districts, lang) }) : ''}
          ${g.places.length ? C.card({ title: w.arrive, body: subList(place, g.places, lang) }) : ''}
        </div>
        ${tips.length ? `<div class="cn-areawritten cn-areawritten--tips">${tipsCard(tips, lang)}</div>` : ''}`;
      box.hidden = false;
    }).catch(() => {});   // the rest of the page stands without them
    draw();
    /* the topics written in the back office: drawn again once they come (none: the page stays as it is) */
    if (REMOTE) api(`/area-texts/${encodeURIComponent(place.city)}`).then((r) => { if (alive && r.texts?.length) { place = withTexts(place, r.texts); draw(); } }, () => {});
    const bar = el.querySelector('.cn-areabar');
    bar && C.bindSeg(bar, (name, v) => { if (name === 'lang') { lang = v; draw(); } });

    /* the FAQ (and the team's extra notes): the kit's accordion, built on the <details> the page already has,
       so search engines and a page without JS still get every answer */
    const accs = [el.querySelector('.cn-faq'), el.querySelector('.cn-areateam__mores')].filter(Boolean)
      .map((box) => C.accordion(box, { look: 'lines', marker: 'chevron', multiple: true }));
    return () => { alive = false; tours?.(); map?.destroy(); ld.remove(); robots.remove(); accs.forEach((a) => a?.destroy?.()); };
  },
};
