/* หน้าย่านและสถานที่ — #/area/<city>/<district or place>, the guide one level below a destination (area.js):
     a district (นิมมานเหมินท์): the shops within DISTRICT_KM of its centre, nearest first
     a place people arrive at (สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ): the NEAREST_SHOPS nearest shops, in a straight line,
       and how many of them bring the bike there
   On the real site the server draws the same page at /th|en|zh/rent/<city>/<slug> for search engines (server/seo.js);
   src/seo-path.js opens it here. The districts, places and tips come from src/guides.js (the API or the sample data);
   every number is worked out from the shops, never typed. */
import * as C from '@gecko-ui-kit/components';
import { baht, icon, esc, shopMini, scoreBox, facList, BRAND } from '../../../ui.js';
import { cityOf, shopCover } from '../../../data/catalog.js';
import { placeOf, SECTIONS, INDEX_MIN, SITE, spotName } from '../../../data/places.js';
import { DISTRICT_KM, PLACE_KINDS } from '../../../data/guides.js';
import { guideOf, subOf, subFacts } from '../../../guides.js';
import { shopMap, mapFailed } from '../../../map.js';
import { dayPrice } from '../../../page-words.js';
import { T as tr, LANG, pageLang, pickName } from '../../../i18n.js';
import { dropServerLd } from '../../../seo-path.js';
import { subHead } from '../../../seo-titles.js';
import { PAY, depositAnswer, payAnswer } from '../../../pay-words.js';
import { onePlural } from '../../../i18n/translate.js';
import { thaiDate } from '../../../thai-time.js';

const LOCALES = { th: 'th-TH-u-ca-gregory', en: 'en-GB', zh: 'zh-CN' };
const fill = (s, v) => onePlural(s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? ''));   // "1 shops" → "1 shop" (QA M17)
const km1 = (km) => (Math.round(km * 10) / 10).toFixed(1);

/* the page's own words, in the page's language (zh: drafts, as in server/seo.js) */
const W = {
  th: {
    districtLead: 'ร้านเช่าในรัศมี {km} กม. จาก{name} {shops} ร้าน รถ {bikes} คัน ราคารวมสำหรับ 1 วัน {min}–{max} ส่งรถถึงที่พักฟรี {delivery} ร้าน ทุกการจองยืนยันทันทีเมื่อจ่ายค่าจอง',
    placeLead: 'ร้านที่ใกล้{name}ที่สุด {shops} ร้าน ร้านที่ใกล้สุดห่าง {nearest} กม. เริ่มต้น {min} ราคารวมสำหรับ 1 วัน',
    straight: 'ระยะทั้งหมดเป็นเส้นตรงจาก{name} ระยะทางบนถนนไกลกว่านี้',
    kDistrict: ['คันในรัศมี {km} กม.', 'ร้านเช่า', 'เริ่มต้น · ราคารวมสำหรับ 1 วัน', 'คะแนนรีวิวเฉลี่ย'],
    kPort: ['ร้านใกล้{kind}', 'ร้านรับ-ส่งรถที่{kind}', 'ร้านที่ใกล้สุด', 'เริ่มต้น · ราคารวมสำหรับ 1 วัน'],
    kStay: ['ร้านใกล้{kind}', 'ร้านส่งรถถึงที่พักฟรี', 'ร้านที่ใกล้สุด', 'เริ่มต้น · ราคารวมสำหรับ 1 วัน'],
    shopsNear: 'ร้านเช่าในรัศมี {km} กม. เรียงตามระยะ', shopsPlace: 'ร้านเช่าใกล้{name} เรียงตามระยะ',
    away: '{km} กม.', from: 'เริ่มต้น', perDay: 'ราคารวมสำหรับ 1 วัน', map: 'แผนที่ร้านเช่า', kmUnit: '{km} กม.',
    tips: 'เคล็ดลับจากร้านในพื้นที่', tipsSub: 'เขียนโดยร้านในพื้นที่ ทีมงาน {brand} ตรวจแล้ว', tipBy: '{shop} · ตรวจแล้ว {date}', source: 'แหล่งข้อมูล',
    faq: 'คำถามที่พบบ่อย', more: 'ย่านและสถานที่อื่นใน{city}', none: 'ยังไม่มีร้านในรัศมี {km} กม.', noneSub: 'ดูร้านทั้งหมดใน{city} หรือย่านอื่นด้านล่าง',
    port: 'รับ-ส่งที่{kind}', delivery: 'ส่งถึงที่พักฟรี',
    q: {
      price: ['เช่ามอเตอร์ไซค์ใกล้{name}ราคาเท่าไร', 'เริ่มต้น {min} เป็นราคารวมสำหรับ 1 วัน รวมค่าจองแล้ว จากรถ {bikes} คันใน {shops} ร้าน ราคาที่เห็นตอนจองคือราคาที่จ่าย'],
      delivery: ['ส่งรถถึงที่พักได้ไหม', '{delivery} จาก {shops} ร้านในรัศมี {km} กม. ส่งรถถึงที่พักฟรี ดูบริการของแต่ละร้านได้ในหน้าร้าน'],
      deposit: ['มัดจำเท่าไร', 'มัดจำ {deposit} ต่อคัน แล้วแต่ร้าน จ่ายที่ร้านตอนรับรถ และคืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม'],
      nearest: ['ร้านเช่ามอเตอร์ไซค์ร้านไหนใกล้{name}ที่สุด', '{shop} ห่างประมาณ {nearest} กม. (เส้นตรง) เริ่มต้น {from} ราคารวมสำหรับ 1 วัน'],
      portYes: ['มีร้านที่รับ-ส่งรถที่{name}ไหม', 'มี {deliver} ร้านที่มีบริการรับ-ส่งรถที่สนามบินหรือท่าเรือ: {names}'],
      portNo: ['มีร้านที่รับ-ส่งรถที่{name}ไหม', 'ยังไม่มีร้านใกล้นี้ที่มีบริการรับ-ส่งรถที่สนามบินหรือท่าเรือ ร้านที่ใกล้ที่สุดห่าง {nearest} กม.'],
    },
  },
  en: {
    districtLead: '{shops} rental shops within {km} km of {name} have {bikes} bikes between them, at a total price for 1 day of {min} to {max}. {delivery} deliver to where you stay for free. Every booking is confirmed as soon as you pay the booking fee.',
    placeLead: 'The {shops} shops nearest to {name}: the nearest is {nearest} km away. From {min}, total price for 1 day.',
    straight: 'All distances are in a straight line from {name}; by road they are longer.',
    kDistrict: ['bikes within {km} km', 'rental shops', 'from · total price for 1 day', 'average review score'],
    kPort: ['shops near the {kind}', 'pick up at the {kind}', 'nearest shop', 'from · total price for 1 day'],
    kStay: ['shops near the {kind}', 'deliver to your stay free', 'nearest shop', 'from · total price for 1 day'],
    shopsNear: 'Rental shops within {km} km, nearest first', shopsPlace: 'Rental shops near {name}, nearest first',
    away: '{km} km', from: 'from', perDay: 'total price for 1 day', map: 'Map of rental shops', kmUnit: '{km} km',
    tips: 'Tips from local shops', tipsSub: 'Written by shops in the area and checked by the {brand} team', tipBy: '{shop} · checked {date}', source: 'Source',
    faq: 'FAQ', more: 'Other districts and places in {city}', none: 'No shops within {km} km yet', noneSub: 'See every shop in {city}, or another district below',
    port: '{kind} pick-up', delivery: 'free delivery to your stay',
    q: {
      price: ['How much does it cost to rent a motorbike near {name}?', 'From {min}, the total price for 1 day with the booking fee included, from {bikes} bikes in {shops} shops. The price you see when you book is the price you pay.'],
      delivery: ['Can the bike be delivered to where I stay?', '{delivery} of {shops} shops within {km} km deliver to where you stay for free. Each shop page lists what it offers.'],
      deposit: ['How much is the deposit?', 'The deposit is {deposit} per bike, depending on the shop. You pay it at the shop and get it back in full when you return the bike as you got it.'],
      nearest: ['Which rental shop is nearest to {name}?', '{shop}, about {nearest} km away in a straight line, from {from} (total price for 1 day).'],
      portYes: ['Can I pick up the bike at {name}?', '{deliver} shops offer airport and pier pick-up: {names}.'],
      portNo: ['Can I pick up the bike at {name}?', 'None of the shops nearby offer airport or pier pick-up yet. The nearest shop is {nearest} km away.'],
    },
  },
  zh: {
    districtLead: '{name} {km} 公里内有 {shops} 家车行、{bikes} 辆摩托车，1 天总价 {min}–{max}，其中 {delivery} 家免费送车到住处。支付预订费后即时确认。',
    placeLead: '距{name}最近的 {shops} 家车行，最近的约 {nearest} 公里，1 天总价 {min} 起。',
    straight: '所有距离均为距{name}的直线距离，实际路程更远。',
    kDistrict: ['{km} 公里内车辆', '家车行', '起价 · 1 天总价', '平均评分'],
    kPort: ['{kind}附近车行', '{kind}取还车', '最近车行', '起价 · 1 天总价'],
    kStay: ['{kind}附近车行', '免费送车到住处', '最近车行', '起价 · 1 天总价'],
    shopsNear: '{km} 公里内的车行（由近到远）', shopsPlace: '{name}附近的车行（由近到远）',
    away: '{km} 公里', from: '起价', perDay: '1 天总价', map: '车行地图', kmUnit: '{km} 公里',
    tips: '当地车行的建议', tipsSub: '由当地车行撰写，{brand} 团队已审核', tipBy: '{shop} · 审核于 {date}', source: '来源',
    faq: '常见问题', more: '{city}的其他区域与车站', none: '{km} 公里内暂无车行', noneSub: '查看{city}的所有车行，或下方其他区域',
    port: '{kind}取还车', delivery: '免费送车',
    q: {
      price: ['在{name}附近租摩托车多少钱？', '1 天总价 {min} 起（含预订费），{shops} 家车行共 {bikes} 辆车。预订时看到的价格就是实付价格。'],
      delivery: ['可以送车到住处吗？', '{km} 公里内的 {shops} 家车行中有 {delivery} 家免费送车到住处。'],
      deposit: ['押金多少？', '押金每辆 {deposit}，视车行而定；到店支付，按原样还车后全额退还。'],
      nearest: ['哪家车行离{name}最近？', '{shop}，直线距离约 {nearest} 公里，1 天总价 {from} 起。'],
      portYes: ['可以在{name}取车吗？', '有 {deliver} 家车行提供机场和码头取还车：{names}。'],
      portNo: ['可以在{name}取车吗？', '附近车行暂不提供机场或码头取还车，最近的车行约 {nearest} 公里。'],
    },
  },
};

const nameIn = (x, l) => (l === 'th' ? x.th : (l === 'zh' && x.zh) || x.en || x.th);
const shopName = (s, l) => (l === 'th' ? (s.nameTh ?? s.name) : s.en);
const fromOf = (s) => { const p = s.fleet.filter((x) => !x.closed && x.units > 0).map(dayPrice).filter((x) => x != null); return p.length ? Math.min(...p) : null; };
/** a shop's score on its card, in the page's language (which may not be the site's: /zh); no number while nobody has reviewed it */
export const NO_REVIEWS = { th: 'ยังไม่มีรีวิว', en: 'No reviews yet', zh: '暂无评价' };
export const scoreIn = (s, l) => (l === 'th' ? scoreBox(s.score, s.reviews, { side: 'left', size: 'sm' })
  : s.reviews ? `<span class="cn-score cn-score--left cn-score--sm"><span class="cn-score__n">${s.score.toFixed(1)}</span></span>`
    : `<span class="cn-score cn-score--left cn-score--none cn-score--sm"><span class="cn-score__text"><b>${NO_REVIEWS[l]}</b></span></span>`);
/** the text on paying and cancelling holds for these shops: none sells a plan without free cancellation (src/pay-words.js) */
export const payTrue = (shops) => !shops.some((s) => s.plans?.includes('nonref'));
const isPort = (sub) => sub.kind === 'airport' || sub.kind === 'pier';

function vars(place, sub, f, l) {
  const city = cityOf(place.city), kind = PLACE_KINDS[sub.kind];
  const deliver = f.shops.filter((s) => (isPort(sub) ? s.facilities.includes('port') : s.facilities.includes('delivery')));
  return {
    name: nameIn(sub.name, l), city: l === 'th' ? city.th : l === 'zh' ? place.name.zh || city.en : city.en, kind: kind ? kind[l] : '',
    km: DISTRICT_KM, shops: f.shops.length, bikes: f.bikes, min: baht(f.min), max: baht(f.max), from: f.near[0] ? baht(fromOf(f.near[0].shop) ?? f.min) : '',
    delivery: f.delivery, deliver: f.deliver, nearest: f.nearest != null ? km1(f.nearest) : '–', shop: f.near[0] ? shopName(f.near[0].shop, l) : '',
    names: deliver.map((s) => shopName(s, l)).join(l === 'zh' ? '、' : ', '), brand: BRAND,
  };
}
/* the title and h1 the server sent for this page (server/seo.js) */
const words = (place, sub, f, l) => subHead(l, { district: sub.kind === 'district', name: nameIn(sub.name, l), city: place.name[l],
  shops: f.shops.length, metres: f.nearest == null ? null : f.nearest * 1000, from: f.min || null });
const faqOf = (sub, f, l) => {
  const q = W[l].q;
  const ids = sub.kind === 'district' ? ['price', 'delivery', 'deposit'] : ['nearest', ...(isPort(sub) ? [f.deliver ? 'portYes' : 'portNo'] : []), 'price', 'deposit'];
  /* no bike with a price here: the answers made of numbers would say nothing */
  const numbers = f.min ? ids : ids.filter((id) => id === 'deposit');
  const said = (id) => (id === 'deposit' ? [q.deposit[0], depositAnswer(l, q.deposit[1], f.shops.map((s) => s.deposit), baht)] : q[id]);
  return [...(f.shops.length ? numbers.map(said) : []), ...(payTrue(f.shops) ? [[PAY[l].q, payAnswer(l, f.shops.map((s) => s.cancelHours))]] : [])];
};

/* schema.org: the same facts the server gives crawlers (server/seo.js) */
function jsonLd(place, sub, f, l) {
  const v = vars(place, sub, f, l), url = `${SITE}/${l}/rent/${place.id}/${sub.slug}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: BRAND, item: `${SITE}/${l}` },
        { '@type': 'ListItem', position: 2, name: v.city, item: `${SITE}/${l}/rent/${place.id}` },
        { '@type': 'ListItem', position: 3, name: v.name, item: url },
      ] },
      { '@type': PLACE_KINDS[sub.kind]?.schema || 'Place', name: v.name, url, ...(sub.code && { iataCode: sub.code }),
        geo: { '@type': 'GeoCoordinates', latitude: sub.at[0], longitude: sub.at[1] }, containedInPlace: { '@type': 'City', name: v.city } },
      { '@type': 'ItemList', name: fill(sub.kind === 'district' ? W[l].shopsNear : W[l].shopsPlace, v),
        itemListElement: f.shops.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${l}/shop/${s.id}`, name: shopName(s, l) })) },
      ...(faqOf(sub, f, l).length ? [{ '@type': 'FAQPage', mainEntity: faqOf(sub, f, l).map(([qq, a]) => ({ '@type': 'Question', name: fill(qq, v), acceptedAnswer: { '@type': 'Answer', text: fill(a, v) } })) }] : []),
    ],
  };
}

const tipsCard = (tips, l) => (!tips.length ? '' : C.card({ title: W[l].tips, sub: fill(W[l].tipsSub, { brand: BRAND }), body: `<ul class="cn-tips">${tips.map((t) => `
  <li><small class="cn-tips__sec">${esc(SECTIONS.find((x) => x.id === t.section)?.title[l] || t.section)}</small>
    <p>${esc(t.body)}${t.url ? ` <a href="${esc(t.url)}" target="_blank" rel="noopener nofollow">${esc(W[l].source)} ${icon('external')}</a>` : ''}</p>
    <small class="cn-muted">${esc(fill(W[l].tipBy, { shop: nameIn(t.shop.name, l), date: t.reviewedAt ? thaiDate(t.reviewedAt, { day: 'numeric', month: 'short', year: 'numeric' }, LOCALES[l]) : '' }))}</small></li>`).join('')}</ul>` }));
export { tipsCard };

function page(place, g, sub, f, l) {
  const w = W[l], v = vars(place, sub, f, l), hl = l === 'zh' ? 'zh-Hans' : l, district = sub.kind === 'district';
  const keys = district ? w.kDistrict : isPort(sub) ? w.kPort : w.kStay;
  const values = district ? [f.bikes, f.shops.length, f.shops.length ? baht(f.min) : '–', f.reviews ? `${f.score.toFixed(1)} / 10` : '–']
    : [f.shops.length, f.deliver, fill(w.kmUnit, { km: v.nearest }), f.shops.length ? baht(f.min) : '–'];
  const tips = g.tips.filter((t) => t.scope !== 'city' && t.area === sub.slug && t.lang === l);
  const others = [...g.districts, ...g.places].filter((x) => x.slug !== sub.slug);
  const faq = faqOf(sub, f, l);
  return `
    ${l === 'zh' ? `<p class="cn-areanote">${icon('alert')}${tr('ข้อความภาษาจีนหน้านี้เป็นร่างจาก AI ยังไม่ผ่านการตรวจ')}</p>` : ''}
    <section class="cn-arealead" lang="${hl}">
      ${f.shops.length ? `<p class="cn-arealead__answer">${esc(fill(district ? w.districtLead : w.placeLead, v))}</p>` : ''}
      ${!district ? `<small class="cn-muted">${icon('info')} ${esc(fill(w.straight, v))}</small>` : ''}
      <div class="cn-areakpis">${keys.map((k, i) => `<div><b>${values[i]}</b><small>${esc(fill(k, v))}</small></div>`).join('')}</div>
    </section>

    <section class="cn-areasec" lang="${hl}">
      <h2 class="cn-h2">${esc(fill(district ? w.shopsNear : w.shopsPlace, v))}</h2>
      ${f.shops.length ? `<div class="cn-tops">${f.near.map(({ shop: s, km }) => { const p = fromOf(s); return `
        <a class="gk-card cn-top" href="#/search/${s.id}"><img src="${shopCover(s)}" alt="" loading="lazy">
          <div class="cn-top__body"><b>${esc(shopName(s, l))}</b>
            <small>${icon('pin')}${esc(spotName(s.areaTh ?? s.area, l))} · ${esc(fill(w.away, { km: km1(km) }))}</small>
            ${l === 'th' ? `<div class="cn-facs">${facList(s.facilities, 2)}</div>` : ''}
            ${!district && (isPort(sub) ? s.facilities.includes('port') : s.facilities.includes('delivery')) ? `<span>${C.tag(fill(isPort(sub) ? w.port : w.delivery, v), 'good')}</span>` : ''}
            <div class="cn-top__foot">${scoreIn(s, l)}
              ${p != null ? `<span class="cn-top__price"><small>${w.from}</small><b>${baht(p)}</b><small class="cn-1day">${w.perDay}</small></span>` : ''}</div></div></a>`; }).join('')}</div>`
      : C.empty('pin', esc(fill(w.none, v)), esc(fill(w.noneSub, v)), `<a class="gk-btn gk-btn--primary" href="#/area/${place.id}">${esc(pickName(place.name.th, place.name.en))}</a>`)}
    </section>

    <section class="cn-areasec"><h2 class="cn-h2">${w.map}</h2><div class="cn-mapbox cn-mapbox--area" id="cn-area-map"></div></section>

    <div class="cn-pgrid cn-pgrid--even" lang="${hl}">
      <div class="cn-areaside">
        ${tipsCard(tips, l)}
        ${faq.length ? C.card({ title: w.faq, body: `<div class="cn-faq">${faq.map(([q, a], i) => `<details ${i ? '' : 'open'}><summary>${esc(fill(q, v))}</summary><p>${esc(fill(a, v))}</p></details>`).join('')}</div>` }) : ''}
      </div>
      <div class="cn-areaside">
        ${others.length ? C.card({ title: fill(w.more, v), body: subList(place, others, l) }) : ''}
      </div>
    </div>`;
}

/** the districts and places of a destination as links (this page's "others", and the city page's section) */
export const subList = (place, subs, l) => `<ul class="cn-spots">${subs.map((x) => `
  <li>${icon(x.kind === 'district' ? 'pin' : x.kind === 'airport' ? 'plane' : 'globe')}<div><b>${esc(nameIn(x.name, l))}</b><small>${esc(x.kind === 'district' ? subLine(x) : PLACE_KINDS[x.kind]?.[l] || '')}</small></div>
    <a class="cn-areanear" href="#/area/${place.id}/${x.slug}" aria-label="${esc(nameIn(x.name, l))}">${icon('arrowR')}</a></li>`).join('')}</ul>`;
const subLine = (x) => { const f = subFacts(x); return f.shops.length ? tr('{shops} ร้าน · เริ่มต้น {min} ราคารวมสำหรับ 1 วัน', { shops: f.shops.length, min: baht(f.min) }) : tr('ยังไม่มีร้านในรัศมี 3 กม.'); };

/** the name in a page's heading stays in one piece: it goes to a line of its own when it fits there, and is not cut in the middle
    (Thai has no spaces to break at). The kit may have split the heading into letters by now, so it is found across elements */
export function keepWhole(head, name) {
  const h1 = head.querySelector('h1'), at = h1?.textContent.indexOf(name) ?? -1;
  if (at < 0) return;
  const walk = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n = 0, x; (x = walk.nextNode()); n += x.length) {
    const letter = x.parentElement.closest('.gk-ch');   // taken whole, so no empty one stays behind
    if (at >= n && at < n + x.length) { if (letter) range.setStartBefore(letter); else range.setStart(x, at - n); }
    if (at + name.length > n && at + name.length <= n + x.length) { if (letter) range.setEndAfter(letter); else range.setEnd(x, at + name.length - n); break; }
  }
  const box = document.createElement('span');
  box.className = 'cn-whole'; box.append(range.extractContents()); range.insertNode(box);
}
const params = (route) => ({ place: placeOf(route?.params?.slug), slug: route?.params?.sub });

export default {
  /* the destination's districts, places and tips (the API or the sample data) before the page draws: route.data */
  load: (route) => { const { place } = params(route); return place ? guideOf(place.id) : null; },
  meta: (route) => { const { place, slug } = params(route), sub = subOf(route.data, slug); return place && sub ? { title: words(place, sub, subFacts(sub), pageLang()).title } : null; },
  head: (s, app, route) => {
    const { place, slug } = params(route), sub = subOf(route.data, slug);
    if (!place || !sub) return { eyebrow: tr('คู่มือจุดหมาย'), title: tr('ไม่พบหน้านี้') };
    const city = cityOf(place.city);
    return {
      eyebrow: tr('คู่มือจุดหมาย'),
      title: words(place, sub, subFacts(sub), pageLang()).h1,   // plain text: the shell escapes the title (QA M2)
      sub: esc(sub.kind === 'district' ? tr('ย่านใน{city} · ร้านในรัศมี {km} กม.', { city: pickName(city.th, city.en), km: DISTRICT_KM })
        : tr('{kind} · {city} · ร้านที่ใกล้ที่สุด', { kind: PLACE_KINDS[sub.kind][LANG], city: pickName(city.th, city.en) })),
    };
  },
  headMount: (head, s, app, route) => { const { place, slug } = params(route), sub = subOf(route.data, slug); if (place && sub) keepWhole(head, nameIn(sub.name, pageLang())); },
  body: (s, app, route) => {
    const { place, slug } = params(route), sub = subOf(route.data, slug);
    if (!place || !sub) return C.empty('pin', tr('ไม่พบย่านหรือสถานที่นี้'), tr('อาจเปลี่ยนชื่อไปแล้ว ดูย่านและสถานที่ทั้งหมดในหน้าจุดหมาย'),
      `<a class="gk-btn gk-btn--primary" href="#/area${place ? `/${place.id}` : ''}">${place ? esc(pickName(place.name.th, place.name.en)) : tr('จุดหมายทั้งหมด')}</a>`);
    return `<div class="cn-areacrumbs" id="cn-area-crumbs"></div><div id="cn-area">${page(place, route.data, sub, subFacts(sub), pageLang())}</div>`;
  },

  mount(el, s, app, route) {
    const host = el.querySelector('#cn-area'); if (!host) return;
    const { place, slug } = params(route), sub = subOf(route.data, slug), city = cityOf(place.city), l = pageLang(), f = subFacts(sub);
    const crumbs = C.breadcrumbs(el.querySelector('#cn-area-crumbs'), { size: 'sm', items: [
      { label: tr('คู่มือจุดหมาย'), href: '#/area' },
      { label: pickName(place.name.th, place.name.en), href: `#/area/${place.id}` },
      { label: nameIn(sub.name, LANG) },
    ] });
    const ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'cn-ldjson'; ld.textContent = JSON.stringify(jsonLd(place, sub, f, l));
    const robots = document.createElement('meta'); robots.name = 'robots'; robots.content = f.bikes >= INDEX_MIN ? 'index,follow' : 'noindex,follow';
    dropServerLd(); document.head.append(ld, robots);
    let map = null, alive = true;
    const box = host.querySelector('#cn-area-map');
    const startMap = () => shopMap(box, {
      centre: { at: sub.at, name: nameIn(sub.name, l) },
      points: f.near.map(({ shop: x }) => {
        const p = fromOf(x);
        return { id: x.id, at: x.at, label: p != null ? baht(p) : '–', title: shopName(x, l),
          html: shopMini({ href: `#/search/${x.id}`, img: shopCover(x), name: shopName(x, l), score: x.reviews ? x.score : 0, lines: [esc(l === 'th' ? `${x.areaTh ?? x.area}, ${city.th}` : spotName(x.areaTh ?? x.area, l)), x.reviews ? '' : NO_REVIEWS[l]],   // text from the shop: escaped (QA M5)
            price: p != null ? `<small>${W[l].from}</small><b>${baht(p)}</b><small>${W[l].perDay}</small>` : '' }) };
      }),
    }).then((m) => { if (alive && box.isConnected) map = m; else m.destroy(); }).catch(() => box.isConnected && mapFailed(box, startMap)); startMap();
    const accs = [host.querySelector('.cn-faq')].filter(Boolean).map((x) => C.accordion(x, { look: 'lines', marker: 'chevron', multiple: true }));
    return () => { alive = false; map?.destroy(); ld.remove(); robots.remove(); accs.forEach((a) => a?.destroy?.()); crumbs?.destroy?.(); };
  },
};
