/* Pages for search engines, AI crawlers and link previews (LINE, Facebook, WhatsApp), drawn on the server:
     /                                 the site itself: both languages, every destination, the site's name for Google
     /th  /en  /zh                     the home page of each language: every destination
     /th|en|zh/rent/<city slug>        a destination: its shops, prices by bike type, its districts and places, tips, common questions
     /th|en|zh/rent/<city>/<sub>       a district (shops within 3 km of its centre) or a place people arrive at (airport,
                                       pier, bus or railway station: the nearest shops, in a straight line) (0020)
     /th|en|zh/shop/<shop slug>        a shop: bikes and prices, facilities, what to know, reviews
     /th|en|zh/help                    the questions people ask, from the database (content.faqs)
     /sitemap.xml  /robots.txt
   Each is the web app's own index.html with the page's <title>, description, canonical, hreflang, Open Graph and
   JSON-LD in <head>, and the page's text inside #app. In a browser the app then opens the same page (src/seo-path.js
   turns the address into the app's #/route) and draws over that text, which a small script keeps hidden meanwhile.
   Crawlers that run no JavaScript read the text as it is.
   The words are here in three languages (as in messages.js); names come from the database, with the English from
   src/i18n/en.js where a shop has no English of its own yet. The Chinese is a draft: until the setting seo.zh_reviewed
   is on (back office › ค่าตั้งค่ากลาง), /zh pages are noindex, out of the sitemap, and no other page points to them. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { metaTags, schema } from '@gecko-ui-kit/components';
import { translate } from '../src/i18n/with-dicts.js';
import { onePlural } from '../src/i18n/translate.js';
import { TRIAL_ROBOTS } from '../src/trial-site.js';
import { settingsOf } from './lib/settings.js';
import { withCtx } from './db.js';
import { SHOP_FIELDS, ranked, shownFaqs } from './routes/public.js';
import { byRecommended } from '../src/rank.js';
import { hoursOf } from './lib/hours.js';
import { dayPrices } from './lib/offers.js';
import { publicText } from './lib/shop-text.js';
import { tipsWhere } from './routes/guides.js';
import { mediaUrl } from './lib/storage.js';
import { DISTRICT_KM, PLACE_KINDS, nearShops } from '../src/data/guides.js';
import { BRAND } from '../src/data/brand.js';
import { PAY, cancelUntil, depositAnswer, inDays, payAnswer } from '../src/pay-words.js';
import { answerHtml, answerText, faqText } from '../src/data/faqs.js';
import { shopHome } from './lib/partner-site.js';
import { plansOpen } from './lib/switches.js';
import { TITLES, cityHead, helpHead, homeHead, kmText as km1, shopHead, subHead } from '../src/seo-titles.js';

const LANGS = ['th', 'en', 'zh'];
/* the headings of a tip (SECTIONS in src/data/places.js, kept short here so the server needs no client data) */
const SECTION_NAMES = {
  intro: { th: 'ภาพรวม', en: 'Overview', zh: '概况' }, roads: { th: 'ถนนและการขับขี่', en: 'Roads and riding', zh: '道路与骑行' },
  documents: { th: 'ใบขับขี่ หมวกกันน็อก และประกัน', en: 'Licence, helmet and insurance', zh: '驾照、头盔与保险' },
  fuel: { th: 'น้ำมันและที่จอด', en: 'Fuel and parking', zh: '加油与停车' }, seasons: { th: 'ฤดูกาลและการจองล่วงหน้า', en: 'Seasons and booking ahead', zh: '季节与提前预订' },
  tips: { th: 'เคล็ดลับจากคนในพื้นที่', en: 'Local tips', zh: '当地建议' },
};
const OG_IMAGE = '/og-home.jpg';   // public/: the picture of a shared link whose page has none of its own
const HREFLANG = { th: 'th', en: 'en', zh: 'zh-Hans' };
const SLUG = '[a-z0-9-]{1,60}';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALE = { th: 'th-TH-u-ca-gregory', en: 'en-GB', zh: 'zh-CN' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* {name} filled from v; "1 shops" becomes "1 shop" (the Thai has no plural, so this touches English only) */
const fill = (s, v) => onePlural(s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m));
/** satang → ฿1,234 */
const baht = (satang) => `฿${Math.round(Number(satang) / 100).toLocaleString('en-US')}`;
/** a price of one day, or a dash when the shops sell no plan of the bike */
const dayBaht = (satang) => (satang == null ? '–' : baht(satang));
/** the English of a Thai text from en.js, or null when there is none yet (an English page shows no Thai paragraphs) */
const enOf = (th) => { if (!th) return null; const s = translate('en', th); return s === th ? null : s; };
/** a name in the page's language: Chinese uses the English until a translator has written the Chinese */
const inLang = (L, th, en, zh) => (L === 'th' ? th : (L === 'zh' && zh) || en || enOf(th) || th);
/* the Chinese words a page needs besides W.zh (drafts, like the rest of the Chinese) */
const ZH = {
  'ยอดเยี่ยม': '极好', 'ดีเลิศ': '很棒', 'ดีมาก': '非常好', 'ดี': '好', 'น่าพอใจ': '满意',
  'สภาพรถ': '车况', 'ความสะอาด': '清洁', 'การบริการ': '服务', 'ความคุ้มค่า': '性价比', 'การรับ-คืนรถ': '取还车',
};
const word = (L, th) => (L === 'zh' ? ZH[th] || translate('en', th) : translate(L, th));
const scoreWord = (s, L) => word(L, s >= 9 ? 'ยอดเยี่ยม' : s >= 8.5 ? 'ดีเลิศ' : s >= 8 ? 'ดีมาก' : s >= 7 ? 'ดี' : 'น่าพอใจ');
const ASPECT = { bike: 'สภาพรถ', clean: 'ความสะอาด', staff: 'การบริการ', value: 'ความคุ้มค่า', handover: 'การรับ-คืนรถ' };
const TYPE_ZH = { scooter: '踏板车', maxi: '大踏板', cub: '弯梁车', sport: '跑车', naked: '街车', adventure: '越野·探险', classic: '复古' };
const typeName = (L, t) => (L === 'zh' && TYPE_ZH[t.code]) || inLang(L, t.nameTh || t.typeTh, t.nameEn || t.typeEn);
const dateIn = (L, d) => new Date(d).toLocaleDateString(LOCALE[L], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

/* titles and headings are in src/seo-titles.js: the app shows the same ones */
const W = {
  th: { ...TITLES.th,
    rootText: 'เปรียบเทียบและจองมอเตอร์ไซค์เช่าจากร้านที่ผ่านการตรวจสอบ เห็นราคารวมก่อนจอง จ่ายค่าจองออนไลน์ตอนจอง ยืนยันทันทีเมื่อจ่ายค่าจอง และจ่ายค่าเช่าที่ร้านตอนรับรถ',
    home: 'หน้าแรก',
    homeDesc: 'เปรียบเทียบและจองมอเตอร์ไซค์เช่าจากร้านที่ผ่านการตรวจสอบใน {places} ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง',
    places: 'จุดหมายยอดนิยม', placeLine: '{shops} ร้าน · เริ่มต้น {from} ราคารวมสำหรับ 1 วัน',
    areaDesc: 'เปรียบเทียบราคาเช่ามอเตอร์ไซค์{city}จาก {shops} ร้าน รถ {bikes} คัน เริ่มต้น {from}/วัน ดูรีวิวจริง ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง',
    areaLead: '{shops} ร้านใน{city} มีรถให้เช่ารวม {bikes} คัน เริ่มต้น {from} ราคารวมสำหรับ 1 วัน',
    areaDescNone: 'ร้านเช่ามอเตอร์ไซค์ใน{city}กำลังเข้าร่วม เมื่อร้านแรกเปิด หน้านี้จะแสดงราคา จุดรับรถ และรีวิวจริง',
    areaLeadNone: 'ยังไม่มีร้านเช่าใน{city}ที่เปิดรับจอง ราคา จุดรับรถ และรีวิวจริงจะแสดงที่หน้านี้ทันทีที่ร้านแรกเปิด',
    byType: 'ราคาตามประเภทรถ', typeLine: '{n} คัน · เริ่มต้น {from} ราคารวมสำหรับ 1 วัน', shopsIn: 'ร้านเช่ารถใน{city}',
    shopLine: '{area} · ห่างจาก{centre} {km} กม. · เริ่มต้น {from} ราคารวมสำหรับ 1 วัน', faq: 'คำถามที่พบบ่อย',
    qPrice: 'เช่ามอเตอร์ไซค์ใน{city}ราคาเท่าไร', aPrice: 'เริ่มต้น {from} เป็นราคารวมสำหรับ 1 วัน รวมค่าจองแล้ว รถสกู๊ตเตอร์ 110–125 ซีซี ถูกที่สุด เช่านานขึ้นได้ส่วนลด ราคาที่เห็นตอนจองคือราคาที่จ่าย',
    qDeposit: 'ต้องวางมัดจำเท่าไร', aDeposit: 'ร้านใน{city}เก็บมัดจำ {deposit} ต่อคันตอนรับรถ และคืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม',
    aDepositNear: 'ร้านในหน้านี้เก็บมัดจำ {deposit} ต่อคันตอนรับรถ และคืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม', helpLink: 'คำถามที่พบบ่อย: การจอง การจ่าย การยกเลิก และเอกสารรับรถ',
    qLicence: 'ต้องใช้ใบขับขี่แบบไหน', aLicence: 'ใบขับขี่รถจักรยานยนต์ไทย หรือใบขับขี่สากลประเภท A คู่กับใบขับขี่ตัวจริงจากประเทศของคุณ',
    nearby: 'จุดหมายอื่น',
    shopKind: 'ร้านเช่ามอเตอร์ไซค์',
    shopDesc: 'เช่ามอเตอร์ไซค์กับ {name} ย่าน{area} {city}: {models} รุ่น เริ่มต้น {from}/วัน คะแนน {score} จาก {reviews} รีวิว จองออนไลน์ ยืนยันทันทีเมื่อจ่ายค่าจอง',
    shopDescNew: 'เช่ามอเตอร์ไซค์กับ {name} ย่าน{area} {city}: {models} รุ่น เริ่มต้น {from}/วัน จองออนไลน์ ยืนยันทันทีเมื่อจ่ายค่าจอง',
    shopMeta: '{area}, {city} · ห่างจาก{centre} {km} กม. · เปิด {open}–{close} น.',
    rating: '{score} {word} · {n} รีวิว', book: 'ดูรถที่ว่างและจอง', about: 'เกี่ยวกับร้าน', since: 'เปิดร้านตั้งแต่ปี {year}',
    bikes: 'รุ่นรถและราคา', bikeLine: '{type} · {cc} ซีซี · {n} คัน · เริ่มต้น {from} ราคารวมสำหรับ 1 วัน', facilities: 'บริการของร้าน',
    know: 'ควรรู้ก่อนจอง', deposit: 'มัดจำ {deposit} ต่อคัน คืนเมื่อคืนรถในสภาพเดิม',
    cancel: 'แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถ {h} ชั่วโมง', allIn: 'ราคาที่แสดงรวมค่าจองแล้ว',
    docs: 'นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ที่ใช้ได้ในไทยมาวันรับรถ',
    reviews: 'รีวิวจากผู้เช่า', reviewsLead: 'จากผู้ที่จองผ่าน {brand} และคืนรถแล้วเท่านั้น', allShops: 'ดูร้านทั้งหมดใน{city}',
    notFound: 'ไม่พบหน้านี้', notFoundText: 'ร้านหรือจุดหมายนี้อาจปิดไปแล้ว', backHome: 'กลับหน้าแรก',
    /* districts and places (0020) */
    guides: 'ย่านและสถานที่ใน{city}', districts: 'ย่าน', arrive: 'สนามบิน ท่าเรือ และสถานีขนส่ง',
    districtDesc: 'ร้านเช่ามอเตอร์ไซค์ในรัศมี {km} กม. จาก{district} {city}: {shops} ร้าน รถ {bikes} คัน เริ่มต้น {from}/วัน ดูรีวิวจริง ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง',
    districtLead: 'ร้านเช่าในรัศมี {km} กม. จาก{district} {shops} ร้าน รถ {bikes} คัน ราคารวมสำหรับ 1 วัน {min}–{max} ส่งรถถึงที่พักฟรี {delivery} ร้าน ทุกการจองยืนยันทันทีเมื่อจ่ายค่าจอง',
    placeDesc: 'ร้านเช่ามอเตอร์ไซค์ที่ใกล้{place}ที่สุด {shops} ร้าน ร้านที่ใกล้สุดห่าง {nearest} กม. เริ่มต้น {from}/วัน ยืนยันทันทีเมื่อจ่ายค่าจอง เห็นราคารวมก่อนจอง',
    placeLead: 'ร้านที่ใกล้{place}ที่สุด {shops} ร้าน ร้านที่ใกล้สุดห่าง {nearest} กม. เริ่มต้น {from} ราคารวมสำหรับ 1 วัน',
    deliverPort: '{n} ร้านมีบริการรับ-ส่งรถที่สนามบินหรือท่าเรือ', deliverStay: '{n} ร้านส่งรถถึงที่พักฟรี',
    straight: 'ระยะทั้งหมดเป็นเส้นตรงจาก{place} ระยะทางบนถนนไกลกว่านี้',
    shopsNear: 'ร้านเช่าในรัศมี {km} กม. เรียงตามระยะ', shopsNearPlace: 'ร้านเช่าใกล้{place} เรียงตามระยะ',
    nearLine: '{area} · {dist} กม. · เริ่มต้น {from} ราคารวมสำหรับ 1 วัน', noShops: 'ยังไม่มีร้านในรัศมีนี้ ดูร้านทั้งหมดใน{city}',
    qDelivery: 'ส่งรถถึงที่พักได้ไหม', aDelivery: '{delivery} จาก {shops} ร้านในรัศมี {km} กม. ส่งรถถึงที่พักฟรี ดูบริการของแต่ละร้านได้ในหน้าร้าน',
    qNearest: 'ร้านเช่ามอเตอร์ไซค์ร้านไหนใกล้{place}ที่สุด', aNearest: '{shop} ห่างประมาณ {nearest} กม. (เส้นตรง) เริ่มต้น {from} ราคารวมสำหรับ 1 วัน',
    qPort: 'มีร้านที่รับ-ส่งรถที่{place}ไหม', aPortYes: 'มี {n} ร้านที่มีบริการรับ-ส่งรถที่สนามบินหรือท่าเรือ: {names}', aPortNo: 'ยังไม่มีร้านใกล้นี้ที่มีบริการรับ-ส่งรถที่สนามบินหรือท่าเรือ ร้านที่ใกล้ที่สุดห่าง {nearest} กม.',
    qPriceNear: 'เช่ามอเตอร์ไซค์ใกล้{place}ราคาเท่าไร', aPriceNear: 'เริ่มต้น {from} เป็นราคารวมสำหรับ 1 วัน รวมค่าจองแล้ว จากรถ {bikes} คันใน {shops} ร้าน ราคาที่เห็นตอนจองคือราคาที่จ่าย',
    tipsH: 'เคล็ดลับจากร้านในพื้นที่', tipsLead: 'เขียนโดยร้านในพื้นที่ ทีมงาน {brand} ตรวจแล้ว', tipBy: '{shop} · ตรวจแล้ว {date}', source: 'แหล่งข้อมูล',
  },
  en: { ...TITLES.en,
    rootText: 'Compare and book motorbike rentals from verified shops, with the total price shown before you book. You pay the booking fee online when you book, your booking is confirmed as soon as you pay it, and you pay the rental at the shop at pick-up.',
    home: 'Home',
    homeDesc: 'Compare and book motorbike rentals from verified shops in {places}. Confirmed as soon as you pay the booking fee, total price shown before you book.',
    places: 'Popular destinations', placeLine: '{shops} shops · from {from}, total price for 1 day',
    areaDesc: 'Compare motorbike rental prices in {city} from {shops} shops and {bikes} bikes, from {from}/day. Real reviews, confirmed as soon as you pay the booking fee, total price shown before you book.',
    areaLead: '{shops} shops in {city} rent out {bikes} bikes between them, from {from} (total price for 1 day).',
    areaDescNone: 'Rental shops in {city} are joining. Once the first one opens, this page shows real prices, pick-up points and reviews.',
    areaLeadNone: 'No rental shop in {city} takes bookings yet. Real prices, pick-up points and reviews appear here as soon as the first shop opens.',
    byType: 'Prices by bike type', typeLine: '{n} bikes · from {from}, total price for 1 day', shopsIn: 'Rental shops in {city}',
    shopLine: '{area} · {km} km from {centre} · from {from}, total price for 1 day', faq: 'Common questions',
    qPrice: 'How much does it cost to rent a motorbike in {city}?', aPrice: 'From {from}, the total price for 1 day with the booking fee included. 110–125 cc scooters are the cheapest, and longer rentals get a discount. The price you see when you book is the price you pay.',
    qDeposit: 'How much is the deposit?', aDeposit: 'Shops in {city} take a deposit of {deposit} per bike at pick-up and return it in full when you bring the bike back in the same condition.',
    aDepositNear: 'The shops on this page take a deposit of {deposit} per bike at pick-up and return it in full when you bring the bike back in the same condition.', helpLink: 'Questions and answers: booking, paying, cancelling and documents for pick-up',
    qLicence: 'What licence do I need?', aLicence: 'A Thai motorbike licence, or an International Driving Permit with category A together with your original licence from home.',
    nearby: 'Other destinations',
    shopKind: 'Motorbike rental shop',
    shopDesc: 'Rent a motorbike from {name} in {area}, {city}: {models} models from {from}/day, rated {score} from {reviews} reviews. Book online, confirmed as soon as you pay the booking fee.',
    shopDescNew: 'Rent a motorbike from {name} in {area}, {city}: {models} models from {from}/day. Book online, confirmed as soon as you pay the booking fee.',
    shopMeta: '{area}, {city} · {km} km from {centre} · Open {open}–{close}',
    rating: '{score} {word} · {n} reviews', book: 'See available bikes and book', about: 'About the shop', since: 'Open since {year}',
    bikes: 'Bikes and prices', bikeLine: '{type} · {cc} cc · {n} bikes · from {from}, total price for 1 day', facilities: 'What the shop offers',
    know: 'Good to know', deposit: 'Deposit {deposit} per bike, returned when you bring the bike back in the same condition',
    cancel: 'Free cancellation up to {h} hours before pick-up on flexible plans', allIn: 'Prices shown include the booking fee',
    docs: 'Bring your ID card or passport and a motorbike licence valid in Thailand on pick-up day',
    reviews: 'Guest reviews', reviewsLead: 'Only from people who booked through {brand} and returned the bike', allShops: 'All shops in {city}',
    notFound: 'Page not found', notFoundText: 'This shop or destination may have closed.', backHome: 'Back to the home page',
    guides: 'Districts and places in {city}', districts: 'Districts', arrive: 'Airports, piers and stations',
    districtDesc: 'Motorbike rental shops within {km} km of {district}, {city}: {shops} shops and {bikes} bikes from {from}/day. Real reviews, confirmed as soon as you pay the booking fee, total price shown before you book.',
    districtLead: '{shops} rental shops within {km} km of {district} have {bikes} bikes between them, at a total price for 1 day of {min} to {max}. {delivery} deliver to where you stay for free. Every booking is confirmed as soon as you pay the booking fee.',
    placeDesc: 'The {shops} motorbike rental shops nearest to {place}; the nearest is {nearest} km away. From {from}/day, confirmed as soon as you pay the booking fee, total price shown before you book.',
    placeLead: 'The {shops} shops nearest to {place}: the nearest is {nearest} km away. From {from}, total price for 1 day.',
    deliverPort: '{n} shops offer airport and pier pick-up', deliverStay: '{n} shops deliver to where you stay for free',
    straight: 'All distances are in a straight line from {place}; by road they are longer.',
    shopsNear: 'Rental shops within {km} km, nearest first', shopsNearPlace: 'Rental shops near {place}, nearest first',
    nearLine: '{area} · {dist} km · from {from}, total price for 1 day', noShops: 'No shops within this distance yet. See every shop in {city}',
    qDelivery: 'Can the bike be delivered to where I stay?', aDelivery: '{delivery} of {shops} shops within {km} km deliver to where you stay for free. Each shop page lists what it offers.',
    qNearest: 'Which rental shop is nearest to {place}?', aNearest: '{shop}, about {nearest} km away in a straight line, from {from} (total price for 1 day).',
    qPort: 'Can I pick up the bike at {place}?', aPortYes: '{n} shops offer airport and pier pick-up: {names}.', aPortNo: 'None of the shops nearby offer airport or pier pick-up yet. The nearest shop is {nearest} km away.',
    qPriceNear: 'How much does it cost to rent a motorbike near {place}?', aPriceNear: 'From {from}, the total price for 1 day with the booking fee included, from {bikes} bikes in {shops} shops. The price you see when you book is the price you pay.',
    tipsH: 'Tips from local shops', tipsLead: 'Written by shops in the area and checked by the {brand} team', tipBy: '{shop} · checked {date}', source: 'Source',
  },
  /* Chinese: a draft (machine-made, not checked by a translator yet). The pages stay noindex until seo.zh_reviewed. */
  zh: { ...TITLES.zh,
    home: '首页',
    homeDesc: '比较并预订{places}经过审核的车行的摩托车，支付预订费后即时确认，预订前即可看到总价。',
    places: '热门目的地', placeLine: '{shops} 家车行 · {from} 起，1 天总价',
    areaDesc: '比较{city} {shops} 家车行、{bikes} 辆摩托车的租金，每天 {from} 起。真实评价，支付预订费后即时确认，预订前即可看到总价。',
    areaLead: '{city}的 {shops} 家车行共有 {bikes} 辆摩托车出租，1 天总价 {from} 起。',
    areaDescNone: '{city}的车行正在加入。第一家车行开业后，本页将显示真实价格、取车地点和评价。',
    areaLeadNone: '{city}暂无可预订的车行。第一家车行开业后，这里会立即显示真实价格、取车地点和评价。',
    byType: '各车型价格', typeLine: '{n} 辆 · {from} 起，1 天总价', shopsIn: '{city}的车行',
    shopLine: '{area} · 距{centre} {km} 公里 · {from} 起，1 天总价', faq: '常见问题',
    qPrice: '在{city}租摩托车多少钱？', aPrice: '1 天总价 {from} 起，已含预订费。110–125cc 踏板车最便宜，租得越久越优惠。预订时看到的价格就是实付价格。',
    qDeposit: '押金多少？', aDeposit: '{city}的车行取车时收取每辆 {deposit} 押金，按原样还车后全额退还。',
    aDepositNear: '本页车行取车时收取每辆 {deposit} 押金，按原样还车后全额退还。', helpLink: '常见问题：预订、付款、取消和取车证件',
    qLicence: '需要什么驾照？', aLicence: '泰国摩托车驾照，或含摩托车类别（A 类）的国际驾照，并携带本国驾照原件。',
    nearby: '其他目的地',
    shopKind: '摩托车租赁车行',
    shopDesc: '在{city}{area}向 {name} 租摩托车：{models} 种车型，每天 {from} 起，{reviews} 条评价平均 {score} 分。在线预订，支付预订费后即时确认。',
    shopDescNew: '在{city}{area}向 {name} 租摩托车：{models} 种车型，每天 {from} 起。在线预订，支付预订费后即时确认。',
    shopMeta: '{area}，{city} · 距{centre} {km} 公里 · 营业时间 {open}–{close}',
    rating: '{score} {word} · {n} 条评价', book: '查看空车并预订', about: '关于车行', since: '{year} 年开业',
    bikes: '车型与价格', bikeLine: '{type} · {cc}cc · {n} 辆 · {from} 起，1 天总价', facilities: '车行服务',
    know: '预订须知', deposit: '每辆押金 {deposit}，按原样还车后退还',
    cancel: '灵活价格可在取车前 {h} 小时免费取消', allIn: '所示价格已含预订费',
    docs: '取车当天请携带身份证或护照，以及在泰国有效的摩托车驾照',
    reviews: '租客评价', reviewsLead: '仅来自通过 {brand} 预订并已还车的租客', allShops: '{city}的所有车行',
    notFound: '找不到页面', notFoundText: '该车行或目的地可能已关闭。', backHome: '返回首页',
    guides: '{city}的区域与交通站点', districts: '区域', arrive: '机场、码头和车站',
    districtDesc: '{city}{district} {km} 公里内的摩托车租赁车行：{shops} 家车行、{bikes} 辆车，每天 {from} 起。真实评价，支付预订费后即时确认，预订前即可看到总价。',
    districtLead: '{district} {km} 公里内有 {shops} 家车行、{bikes} 辆摩托车，1 天总价 {min}–{max}，其中 {delivery} 家免费送车到住处。支付预订费后即时确认。',
    placeDesc: '距{place}最近的 {shops} 家摩托车租赁车行，最近的约 {nearest} 公里。每天 {from} 起，支付预订费后即时确认，预订前即可看到总价。',
    placeLead: '距{place}最近的 {shops} 家车行，最近的约 {nearest} 公里，1 天总价 {from} 起。',
    deliverPort: '{n} 家车行提供机场和码头取还车', deliverStay: '{n} 家车行免费送车到住处',
    straight: '所有距离均为距{place}的直线距离，实际路程更远。',
    shopsNear: '{km} 公里内的车行（由近到远）', shopsNearPlace: '{place}附近的车行（由近到远）',
    nearLine: '{area} · {dist} 公里 · {from} 起，1 天总价', noShops: '此范围内暂无车行，查看{city}的所有车行',
    qDelivery: '可以送车到住处吗？', aDelivery: '{km} 公里内的 {shops} 家车行中有 {delivery} 家免费送车到住处，各车行页面列有其服务。',
    qNearest: '哪家车行离{place}最近？', aNearest: '{shop}，直线距离约 {nearest} 公里，1 天总价 {from} 起。',
    qPort: '可以在{place}取车吗？', aPortYes: '有 {n} 家车行提供机场和码头取还车：{names}。', aPortNo: '附近车行暂不提供机场或码头取还车，最近的车行约 {nearest} 公里。',
    qPriceNear: '在{place}附近租摩托车多少钱？', aPriceNear: '1 天总价 {from} 起（含预订费），{shops} 家车行共 {bikes} 辆车。预订时看到的价格就是实付价格。',
    tipsH: '当地车行的建议', tipsLead: '由当地车行撰写，{brand} 团队已审核', tipBy: '{shop} · 审核于 {date}', source: '来源',
  },
};

/** what to say about paying and cancelling at these shops; null where one sells a plan the text is not true of (src/pay-words.js) */
const payFor = (L, shops) => (shops.some((s) => s.noFreePlan) ? null : [PAY[L].q, payAnswer(L, shops.map((s) => s.cancelNoticeHours))]);
/** true of a shop that sells a plan without free cancellation: only while such a plan is open (lib/switches.js) */
const NO_FREE_PLAN = (tx) => (plansOpen().includes('nonref') ? tx`exists (select 1 from shop.rate_plans rp where rp.shop_id = s.id and rp.is_active and rp.archived_at is null and rp.free_cancel_hours is null)` : tx`false`);
const depositSaid = (L, text, shops) => depositAnswer(L, text, shops.map((s) => Number(s.depositPerBike)), baht);

/** ' · 9.2 Superb · 31 reviews' after a shop's name; nothing while nobody has reviewed it */
const NO_REVIEWS = { th: 'ยังไม่มีรีวิว', en: 'No reviews yet', zh: '暂无评价' };
const ratingOf = (L, s) => (s.reviewCount ? ` · ${esc(fill(W[L].rating, { score: Number(s.reviewScore).toFixed(1), word: scoreWord(Number(s.reviewScore), L),  n: s.reviewCount }))}` : ` · ${esc(NO_REVIEWS[L])}`);   // the words of the card in the search results

/** the page every address starts from: the built app in production, the source page under Vite in development */
export function pageTemplate(file = process.env.SITE_TEMPLATE) {
  const path = file || (process.env.NODE_ENV === 'production' ? `${ROOT}dist/index.html` : `${ROOT}index.html`);
  let cached = null;
  return () => {
    if (cached) return cached;
    const html = existsSync(path) ? readFileSync(path, 'utf8') : '<!doctype html><html lang="th"><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>';
    if (process.env.NODE_ENV === 'production') cached = html;   // in development a changed index.html shows at once
    return html;
  };
}

/* until the app has drawn its own page, the server's text stays hidden (no flash of a second layout); if the app has
   not started after 6 s (no JavaScript, an error), the text shows after all */
const STYLE = `<script src="/ssr-boot.js"></script>
<style>.cn-js .cn-ssr{display:none}:lang(zh) .cn-ssr{font-family:'Plus Jakarta Sans','PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',system-ui,sans-serif}.cn-ssr{max-width:820px;margin:0 auto;padding:24px 18px 60px;font:16px/1.65 Anuphan,'Plus Jakarta Sans',system-ui,sans-serif;color:#1d1f24}.cn-ssr a{color:#c2410c}.cn-ssr h1,.cn-ssr h2{font-family:'Plus Jakarta Sans','Noto Sans Thai',Anuphan,system-ui,sans-serif}.cn-ssr h1{font-size:32px;line-height:1.2;margin:6px 0 10px}.cn-ssr h2{font-size:21px;margin:30px 0 8px}.cn-ssr ul{padding-left:20px}.cn-ssr li{margin:4px 0}.cn-ssr__crumbs ol{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:6px;font-size:14px}.cn-ssr__crumbs li+li::before{content:'› ';color:#8a8f98}.cn-ssr__kind{margin:18px 0 0;color:#c2410c;font-size:13px;font-weight:700;text-transform:uppercase}.cn-ssr__muted{color:#5b6170}.cn-ssr img{display:block;width:100%;max-height:420px;object-fit:cover;border-radius:14px;margin:16px 0}.cn-ssr__cta{display:inline-block;padding:11px 20px;border-radius:10px;background:#f2542d;color:#fff!important;text-decoration:none;font-weight:700}.cn-ssr blockquote{margin:6px 0 0;color:#3b404a}</style>`;

function page(template, { lang, head, body }) {
  return template()
    .replace(/<html lang="[^"]*"/, () => `<html lang="${HREFLANG[lang] || lang}"`)
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta name="description"[^>]*>/, '')
    .replace('</head>', () => `${head}\n${STYLE}\n</head>`)
    .replace(/<div id="app"><\/div>/, () => `<div id="app"><main class="cn-ssr">${body}</main></div>`);
}

const crumbs = (items) => `<nav class="cn-ssr__crumbs" aria-label="breadcrumb"><ol>${items.map(([name, href]) => `<li>${href ? `<a href="${esc(href)}">${esc(name)}</a>` : esc(name)}</li>`).join('')}</ol></nav>`;
const list = (items) => (items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
const country = (code, L) => { try { return code ? new Intl.DisplayNames([L], { type: 'region' }).of(code) : ''; } catch { return ''; } };

/** the cover photo of a destination (catalog.cities c) */
const CITY_PHOTO = (tx) => tx`(select md.storage_key from catalog.city_photos cp join content.media md on md.id = cp.media_id where cp.city_id = c.id and cp.archived_at is null and md.archived_at is null order by cp.sort_order, cp.created_at desc limit 1)`;

export function seoRoutes(sql, { siteUrl = 'http://localhost:5192', template = pageTemplate(), storage = null, log = console, partnerUrl, trial = false } = {}) {
  const r = new Hono();
  const site = siteUrl.replace(/\/$/, '');
  const abs = (p) => (!p ? undefined : /^https?:\/\//.test(p) ? p : `${site}${p.startsWith('/') ? '' : '/'}${p}`);   // a bucket's address is whole already
  /* the same page in other languages: Chinese only once a translator has checked it (seo.zh_reviewed) */
  const langsOf = (settings) => (settings['seo.zh_reviewed'] ? LANGS : LANGS.filter((x) => x !== 'zh'));
  const defaultOf = (langs) => (langs.includes('en') ? 'en' : langs[0]);   // for everyone else: English where the page has it
  const alternates = (path, settings, langs = langsOf(settings)) => ({
    ...Object.fromEntries(langs.map((x) => [HREFLANG[x], `${site}/${x}${path}`])), 'x-default': path ? `${site}/${defaultOf(langs)}${path}` : `${site}/`,   // the home page: / itself, in both languages
  });
  /* noindex here is "noindex, follow": a thin destination stays out of results, but crawlers still reach its shops.
     A Chinese page is noindex until the Chinese is checked. */
  const head = (L, settings, { title, description, path, image, noindex, jsonld, langs }) => `${metaTags({
    title, siteName: BRAND, description, canonical: `${site}/${L}${path}`, alternates: alternates(path, settings, langs),
    image: image ? { src: abs(image), alt: title } : { src: abs(OG_IMAGE), width: 1200, height: 630, alt: BRAND }, jsonld,
  })}${noindex || (L === 'zh' && !settings['seo.zh_reviewed']) ? '\n<meta name="robots" content="noindex, follow">' : ''}`;
  const send = (c, L, h, body, status = 200) => {
    /* asked for again on every visit: the page names the built files (/assets/…-<hash>.js) of the release it was made with, and
       after the next release those are gone, so a kept copy would open empty */
    c.header('cache-control', status === 200 ? 'no-cache' : 'no-store');
    return c.html(page(template, { lang: L, head: h, body }), status);
  };
  const missing = (c, L) => send(c, L, metaTags({ title: W[L].notFound, siteName: BRAND, noindex: true }),
    `<h1>${esc(W[L].notFound)}</h1><p>${esc(W[L].notFoundText)}</p><p><a href="/${L}">${esc(W[L].backHome)}</a></p>`, 404);

  /* what these pages say a bike costs: one day of it, booking fee included, as the site shows it to someone not signed in
     (lib/offers.js dayPrices). → { of(shopIds, type?): the lowest and highest in satang, or nulls } */
  const pricesOf = async (tx, shopIds) => {
    const lines = (shopIds.length ? await dayPrices(tx, shopIds) : []).filter((l) => l.price != null);
    return { of: (ids, type = null) => {
      const p = lines.filter((l) => ids.includes(l.shopId) && (!type || l.type === type)).map((l) => l.price);
      return { from: p.length ? Math.min(...p) : null, top: p.length ? Math.max(...p) : null };
    }, line: (shopId, model) => lines.find((l) => l.shopId === shopId && l.model === model)?.price ?? null };
  };
  /* every destination with its shops and bikes (the home pages, the sitemap) */
  const places = (tx) => tx`
    select c.slug, c.name_th, c.name_en, c.name_zh, count(distinct s.id)::int as shops, coalesce(sum(f.units), 0)::int as bikes,
           coalesce(array_agg(distinct s.id) filter (where s.id is not null), '{}') as shop_ids
    from catalog.cities c
    left join shop.shops s on s.city_id = c.id and s.status = 'active' and s.archived_at is null
    left join shop.fleet_lines f on f.shop_id = s.id and f.is_on_sale and f.archived_at is null
    where c.archived_at is null group by c.id order by c.sort_order`;
  /* every district and place with the distance to each open shop of its destination (the sitemap, the city page):
     a district lists the shops within DISTRICT_KM of its centre, a place its NEAREST_SHOPS nearest (src/data/guides.js) */
  const reach = async (tx, cityId = null) => {
    const rows = await tx`
      with subs as (
        select 'district' as kind, d.id, d.city_id, d.slug, d.name_th, d.name_en, d.name_zh, d.sort_order, d.centre_point::text as pt
        from catalog.districts d where d.archived_at is null
        union all
        select p.kind, p.id, p.city_id, p.slug, p.name_th, p.name_en, p.name_zh, p.sort_order + 1000, p.point::text
        from catalog.places p where p.archived_at is null)
      select x.kind, x.slug, x.name_th, x.name_en, x.name_zh, ci.slug as city_slug, s.id as shop_id,
             round(st_distance(s.location, x.pt::geography)::numeric)::int as m,
             (select coalesce(sum(f.units), 0)::int from shop.fleet_lines f where f.shop_id = s.id and f.is_on_sale and f.archived_at is null) as bikes
      from subs x join catalog.cities ci on ci.id = x.city_id and ci.archived_at is null
      left join shop.shops s on s.city_id = x.city_id and s.status = 'active' and s.archived_at is null
      where ${cityId ? tx`x.city_id = ${cityId}` : tx`true`}
      order by x.city_id, x.sort_order, x.slug, m nulls last, s.slug`;
    const out = new Map();
    for (const r of rows) {
      const key = `${r.citySlug}/${r.slug}`;
      if (!out.has(key)) out.set(key, { kind: r.kind, slug: r.slug, citySlug: r.citySlug, nameTh: r.nameTh, nameEn: r.nameEn, nameZh: r.nameZh, shops: [] });
      if (r.shopId) out.get(key).shops.push(r);
    }
    return [...out.values()].map((x) => {
      const near = nearShops(x.kind, x.shops);
      return { ...x, shops: near.length, bikes: near.reduce((n, s) => n + s.bikes, 0), shopIds: near.map((s) => s.shopId) };
    });
  };
  /* tips the team published, in the page's language */
  const tipsFor = async (tx, L, where) => publicText(await tipsWhere(tx, tx`t.status = 'published' and s.status = 'active' and t.language = ${L} and ${where}`));
  const tipsHtml = (L, tips) => (!tips.length ? '' : `<h2>${esc(W[L].tipsH)}</h2><p class="cn-ssr__muted">${esc(fill(W[L].tipsLead, { brand: BRAND }))}</p>
    ${list(tips.map((t) => `<b>${esc(SECTION_NAMES[t.section]?.[L] || t.section)}</b> · ${esc(t.body)}${t.sourceUrl ? ` <a href="${esc(t.sourceUrl)}" rel="nofollow noopener">${esc(W[L].source)}</a>` : ''}
      <br><span class="cn-ssr__muted">${esc(fill(W[L].tipBy, { shop: inLang(L, t.shopNameTh, t.shopNameEn), date: dateIn(L, t.reviewedAt) }))}</span>`))}`);
  /* every destination, with shops yet or not: its page is there, and says so */
  const cityLink = (L, p) => `<a href="/${L}/rent/${p.slug}">${esc(fill(W[L].rentIn, { city: inLang(L, p.nameTh, p.nameEn, p.nameZh) }))}</a>`;
  /* the questions of the help page that have words in this language, for the way people pay now; none: no page, and no link to one */
  const faqsIn = async (tx, L) => (await shownFaqs(tx)).filter((f) => L === 'th' || f.questionEn || (L === 'zh' && f.questionZh));
  /** the languages the help page is there in, out of these */
  const helpLangs = async (tx, langs) => { const has = await Promise.all(langs.map((L) => faqsIn(tx, L))); return langs.filter((_, i) => has[i].length); };
  const helpLink = async (tx, L) => ((await faqsIn(tx, L)).length ? `<p><a href="/${L}/help">${esc(W[L].helpLink)}</a></p>` : '');
  const subLine = (L, x) => `<a href="/${L}/rent/${x.citySlug}/${x.slug}">${esc(fill(x.kind === 'district' ? W[L].districtH : W[L].placeH,
    { district: inLang(L, x.nameTh, x.nameEn, x.nameZh), place: inLang(L, x.nameTh, x.nameEn, x.nameZh), city: '' }).replace(/[,\s]+$/, ''))}</a>`;   // on a page about the city: its name, and the comma before it, left out

  /* an address with a / at the end: the page's own address, for good (search engines keep one of the two) */
  r.get('*', async (c, next) => {
    const at = c.req.path.match(/^(\/(?:th|en|zh)(?:\/[a-z0-9-]+)*)\/+$/);
    if (!at) return next();
    c.header('cache-control', 'public, max-age=3600');
    return c.redirect(at[1] + new URL(c.req.url).search, 301);
  });

  /* The address / itself: both languages, short, so whoever reads it without JavaScript finds the way in to every page. Google
     takes a site's name from its root page only: WebSite and Organization are here, not on /th or /en.
     The app draws its home page over it; a link to another page of the app (/#/trips/…) never shows this text
     (public/ssr-boot.js). When the database does not answer, the built page goes out as it is, as Caddy does when
     the API does not (deploy/Caddyfile): the app then says itself that it cannot connect. */
  r.get('/', async (c) => {
    try {
      return await withCtx(sql, {}, async (tx) => {
        const [all, settings] = await Promise.all([places(tx), settingsOf(tx)]);
        const { title, h1 } = homeHead(null);
        const help = { th: await helpLink(tx, 'th'), en: await helpLink(tx, 'en') };
        const part = (L) => `<section lang="${HREFLANG[L]}"><h2><a href="/${L}">${esc(TITLES[L].homeTitle)}</a></h2><p>${esc(W[L].rootText)}</p>
      ${list(all.map((p) => cityLink(L, p)))}${help[L]}</section>`;
        return send(c, 'th', metaTags({ title, siteName: BRAND, description: `${W.th.rootText} ${W.en.rootText}`, canonical: `${site}/`, alternates: alternates('', settings),
          image: { src: abs(OG_IMAGE), width: 1200, height: 630, alt: BRAND }, jsonld: [
            schema.website({ name: BRAND, url: `${site}/` }),
            schema.organization({ name: BRAND, url: `${site}/` }),
          ] }), `<h1>${esc(h1)}</h1>${part('th')}${part('en')}`);
      });
    } catch (e) {
      log.error?.(e);
      c.header('cache-control', 'no-cache');
      return c.html(template());
    }
  });

  r.get(`/:lang{th|en|zh}`, (c) => withCtx(sql, {}, async (tx) => {
    const L = c.req.param('lang'), w = W[L];
    const [all, settings] = await Promise.all([places(tx), settingsOf(tx)]);
    const prices = await pricesOf(tx, all.flatMap((p) => p.shopIds));
    const names = all.map((p) => inLang(L, p.nameTh, p.nameEn, p.nameZh));
    const description = fill(w.homeDesc, { places: names.join(L === 'th' ? ' ' : L === 'zh' ? '、' : ', ') });
    const { title, h1 } = homeHead(L);
    const body = `<h1>${esc(h1)}</h1><p class="cn-ssr__muted">${esc(description)}</p>
      <h2>${esc(w.places)}</h2>${list(all.map((p) => `${cityLink(L, p)}${p.shops ? ` · ${esc(fill(w.placeLine, { shops: p.shops, from: dayBaht(prices.of(p.shopIds).from) }))}` : ''}`))}${await helpLink(tx, L)}`;
    return send(c, L, head(L, settings, { title, description, path: '' }), body);
  }));

  r.get(`/:lang{th|en|zh}/rent/:slug{${SLUG}}`, (c) => withCtx(sql, {}, async (tx) => {
    const L = c.req.param('lang'), w = W[L];
    const [city] = await tx`
      select c.id, c.slug, c.name_th, c.name_en, c.name_zh, c.centre_name_th, c.centre_name_en,
             ${CITY_PHOTO(tx)} as photo
      from catalog.cities c where c.slug = ${c.req.param('slug')} and c.archived_at is null`;
    if (!city) return missing(c, L);
    const [typed, types, all, settings, subs, tips] = await Promise.all([
      tx`select ${SHOP_FIELDS(tx)}, ${NO_FREE_PLAN(tx)} as no_free_plan,
            (select coalesce(sum(f.units), 0)::int from shop.fleet_lines f where f.shop_id = s.id and f.is_on_sale and f.archived_at is null) as bikes
         from shop.shops s join catalog.cities c on c.id = s.city_id
         where s.city_id = ${city.id} and s.status = 'active' and s.archived_at is null
         order by s.slug`,
      tx`select t.code, t.name_th, t.name_en, sum(f.units)::int as bikes
         from shop.fleet_lines f join shop.shops s on s.id = f.shop_id
         join catalog.bike_models m on m.id = f.bike_model_id join catalog.bike_types t on t.id = m.bike_type_id
         where s.city_id = ${city.id} and s.status = 'active' and s.archived_at is null and f.is_on_sale and f.archived_at is null
         group by t.id order by t.sort_order`,
      places(tx),
      settingsOf(tx),
      reach(tx, city.id),
      tipsFor(tx, L, tx`t.city_id = ${city.id} and t.district_id is null and t.place_id is null`),
    ]);
    const prices = await pricesOf(tx, typed.map((s) => s.id));
    const shops = byRecommended(publicText(typed), ranked).map((s) => ({ ...s, fromPrice: prices.of([s.id]).from }));   // in the order of the search's "แนะนำ"; no phone or LINE a shop put in its name (lib/shop-text.js)
    const name = inLang(L, city.nameTh, city.nameEn, city.nameZh), centre = inLang(L, city.centreNameTh, city.centreNameEn);
    const cityPhoto = mediaUrl(storage, city.photo);   // a cover the team uploaded may live in a bucket (0076)
    const open = shops.filter((s) => s.fromPrice != null);
    const bikes = shops.reduce((n, s) => n + s.bikes, 0);
    const from = open.length ? baht(Math.min(...open.map((s) => Number(s.fromPrice)))) : '';
    const v = { city: name, shops: shops.length, bikes, from };
    /* no bikes for rent yet (a new destination, or launch day): said once, without "0 shops from /day" */
    const none = !open.length;
    const { title, h1 } = cityHead(L, { city: name, shops: shops.length, from: none ? null : Math.min(...open.map((s) => Number(s.fromPrice))) / 100 });
    const path = `/rent/${city.slug}`, description = fill(none ? w.areaDescNone : w.areaDesc, v);
    const faq = [...(none ? [] : [[w.qPrice, w.aPrice]]), ...(shops.length ? [[w.qDeposit, depositSaid(L, w.aDeposit, shops)]] : []), ...[payFor(L, shops)].filter(Boolean), [w.qLicence, w.aLicence]].map(([q, a]) => [fill(q, v), fill(a, v)]);
    const shopName = (s) => inLang(L, s.nameTh, s.nameEn);
    const districts = subs.filter((x) => x.kind === 'district'), arrive = subs.filter((x) => x.kind !== 'district');
    const body = `${crumbs([[BRAND, `/${L}`], [fill(w.rentIn, v)]])}
      <h1>${esc(h1)}</h1>
      <p class="cn-ssr__muted">${esc(fill(none ? w.areaLeadNone : w.areaLead, v))}</p>
      ${cityPhoto ? `<img src="${esc(cityPhoto)}" alt="${esc(name)}" width="1200" height="630">` : ''}
      ${shops.length ? `<h2>${esc(fill(w.shopsIn, v))}</h2>` : ''}
      ${list(shops.map((s) => `<a href="/${L}/shop/${s.slug}"><b>${esc(shopName(s))}</b></a>${ratingOf(L, s)}<br><span class="cn-ssr__muted">${esc(fill(w.shopLine, { area: inLang(L, s.areaName), centre, km: s.km, from: dayBaht(s.fromPrice) }))}</span>`))}
      ${types.length ? `<h2>${esc(w.byType)}</h2>${list(types.map((t) => `<b>${esc(typeName(L, t))}</b> · ${esc(fill(w.typeLine, { n: t.bikes, from: dayBaht(prices.of(shops.map((s) => s.id), t.code).from) }))}`))}` : ''}
      ${subs.length ? `<h2>${esc(fill(w.guides, v))}</h2>
        ${districts.length ? `<h3>${esc(w.districts)}</h3>${list(districts.map((x) => `${subLine(L, x)}${prices.of(x.shopIds).from != null ? ` · ${esc(fill(w.placeLine, { shops: x.shops, from: dayBaht(prices.of(x.shopIds).from) }))}` : ''}`))}` : ''}
        ${arrive.length ? `<h3>${esc(w.arrive)}</h3>${list(arrive.map((x) => subLine(L, x)))}` : ''}` : ''}
      ${tipsHtml(L, tips)}
      <h2>${esc(w.faq)}</h2>${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}
      <h2>${esc(w.nearby)}</h2>${list(all.filter((p) => p.slug !== city.slug && p.shops).map((p) => `<a href="/${L}/rent/${p.slug}">${esc(fill(w.rentIn, { city: inLang(L, p.nameTh, p.nameEn, p.nameZh) }))}</a>`))}${await helpLink(tx, L)}`;
    const url = `${site}/${L}${path}`;
    return send(c, L, head(L, settings, { title, description, path, image: cityPhoto, noindex: bikes < settings['seo.index_min'], jsonld: [
      schema.breadcrumbs([[BRAND, `${site}/${L}`], [fill(w.rentIn, v), url]]),
      { '@context': 'https://schema.org', '@type': 'ItemList', name: fill(w.shopsIn, v), itemListElement: shops.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site}/${L}/shop/${s.slug}`, name: shopName(s) })) },
      schema.faq(faq.map(([q, a]) => ({ q, a }))),
    ] }), body);
  }));

  /* a district (shops within DISTRICT_KM of its centre) or a place people arrive at (the NEAREST_SHOPS nearest shops) */
  r.get(`/:lang{th|en|zh}/rent/:slug{${SLUG}}/:sub{${SLUG}}`, (c) => withCtx(sql, {}, async (tx) => {
    const L = c.req.param('lang'), w = W[L], subSlug = c.req.param('sub');
    const [city] = await tx`select c.id, c.slug, c.name_th, c.name_en, c.name_zh, ${CITY_PHOTO(tx)} as photo from catalog.cities c where c.slug = ${c.req.param('slug')} and c.archived_at is null`;
    if (!city) return missing(c, L);
    const [district] = await tx`select d.id, 'district' as kind, null as code, d.slug, d.name_th, d.name_en, d.name_zh, st_y(d.centre_point::geometry) as lat, st_x(d.centre_point::geometry) as lng
                                from catalog.districts d where d.city_id = ${city.id} and d.slug = ${subSlug} and d.archived_at is null`;
    const [place] = district ? [] : await tx`select p.id, p.kind, p.code, p.slug, p.name_th, p.name_en, p.name_zh, st_y(p.point::geometry) as lat, st_x(p.point::geometry) as lng
                                from catalog.places p where p.city_id = ${city.id} and p.slug = ${subSlug} and p.archived_at is null`;
    const sub = district || place;
    if (!sub) return missing(c, L);
    const point = district ? tx`(select centre_point from catalog.districts where id = ${sub.id})` : tx`(select point from catalog.places where id = ${sub.id})`;
    const [typed, settings, subs, tips] = await Promise.all([
      tx`select ${SHOP_FIELDS(tx)}, ${NO_FREE_PLAN(tx)} as no_free_plan, round(st_distance(s.location, ${point})::numeric)::int as m,
            (select coalesce(sum(f.units), 0)::int from shop.fleet_lines f where f.shop_id = s.id and f.is_on_sale and f.archived_at is null) as bikes
         from shop.shops s join catalog.cities c on c.id = s.city_id
         where s.city_id = ${city.id} and s.status = 'active' and s.archived_at is null
         order by m, s.slug`,
      settingsOf(tx),
      reach(tx, city.id),
      tipsFor(tx, L, district ? tx`t.district_id = ${sub.id}` : tx`t.place_id = ${sub.id}`),
    ]);
    const prices = await pricesOf(tx, typed.map((s) => s.id));
    const shops = publicText(typed).map((s) => { const p = prices.of([s.id]); return { ...s, fromPrice: p.from, topPrice: p.top }; });
    const near = nearShops(sub.kind, shops);
    const open = near.filter((s) => s.fromPrice != null);
    const kind = PLACE_KINDS[sub.kind];
    const cityName = inLang(L, city.nameTh, city.nameEn, city.nameZh), subName = inLang(L, sub.nameTh, sub.nameEn, sub.nameZh);
    const has = (code) => near.filter((s) => (s.facilities || []).includes(code));
    const port = has('port'), delivery = has('delivery');
    const deliver = sub.kind === 'airport' || sub.kind === 'pier' ? port : delivery;   // who brings the bike there
    const bikes = near.reduce((n, s) => n + s.bikes, 0);
    const v = {
      city: cityName, district: subName, place: subName, km: DISTRICT_KM, shops: near.length, bikes,
      from: open.length ? baht(Math.min(...open.map((s) => Number(s.fromPrice)))) : '–',
      min: open.length ? baht(Math.min(...open.map((s) => Number(s.fromPrice)))) : '–',
      max: open.length ? baht(Math.max(...open.map((s) => Number(s.topPrice)))) : '–',
      delivery: delivery.length, nearest: near.length ? km1(near[0].m) : '–', shop: near.length ? inLang(L, near[0].nameTh, near[0].nameEn) : '',
    };
    const path = `/rent/${city.slug}/${sub.slug}`, url = `${site}/${L}${path}`;
    const { title, h1 } = subHead(L, { district: !!district, name: subName, city: cityName, shops: near.length, metres: near[0]?.m,
      from: open.length ? Math.min(...open.map((s) => Number(s.fromPrice))) / 100 : null });
    const description = open.length ? fill(district ? w.districtDesc : w.placeDesc, v) : fill(w.noShops, v);
    const money = [...(near.length ? [[w.qDeposit, depositSaid(L, w.aDepositNear, near)]] : []), payFor(L, near)].filter(Boolean);
    const some = (...qa) => (open.length ? qa : []);   // no bike with a price here: an answer made of numbers would say "–" or "0 bikes"
    const faq = (district
      ? [...some([w.qPriceNear, w.aPriceNear]), ...money, ...some([w.qDelivery, w.aDelivery]), [w.qLicence, w.aLicence]]
      : [...some([w.qNearest, w.aNearest]),
         ...(open.length && (sub.kind === 'airport' || sub.kind === 'pier') ? [[w.qPort, port.length ? w.aPortYes : w.aPortNo]] : []),
         ...some([w.qPriceNear, w.aPriceNear]), ...money, [w.qLicence, w.aLicence]])
      .map(([q, a]) => [fill(q, v), fill(a, { ...v, n: port.length, names: port.map((s) => inLang(L, s.nameTh, s.nameEn)).join(L === 'zh' ? '、' : ', ') })]);
    const others = subs.filter((x) => x.slug !== sub.slug);
    const shopName = (s) => inLang(L, s.nameTh, s.nameEn);
    const body = `${crumbs([[BRAND, `/${L}`], [fill(w.rentIn, v), `/${L}/rent/${city.slug}`], [subName]])}
      <p class="cn-ssr__kind">${esc(district ? w.districts : kind[L])} · ${esc(cityName)}</p>
      <h1>${esc(h1)}</h1>
      ${open.length ? `<p class="cn-ssr__muted">${esc(fill(district ? w.districtLead : w.placeLead, v))}</p>` : `<p><a href="/${L}/rent/${city.slug}">${esc(fill(w.noShops, v))}</a></p>`}
      ${!district && near.length ? `${deliver.length ? `<p>${esc(fill(deliver === port ? w.deliverPort : w.deliverStay, { n: deliver.length }))}</p>` : ''}<p class="cn-ssr__muted">${esc(fill(w.straight, v))}</p>` : ''}
      ${near.length ? `<h2>${esc(fill(district ? w.shopsNear : w.shopsNearPlace, v))}</h2>
      ${list(near.map((s) => `<a href="/${L}/shop/${s.slug}"><b>${esc(shopName(s))}</b></a>${ratingOf(L, s)}<br><span class="cn-ssr__muted">${esc(fill(w.nearLine, { area: inLang(L, s.areaName), dist: km1(s.m), from: dayBaht(s.fromPrice) }))}</span>`))}` : ''}
      ${tipsHtml(L, tips)}
      <h2>${esc(w.faq)}</h2>${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}
      ${others.length ? `<h2>${esc(fill(w.guides, v))}</h2>${list(others.map((x) => subLine(L, x)))}` : ''}
      <p><a href="/${L}/rent/${city.slug}">${esc(fill(w.allShops, v))}</a></p>${await helpLink(tx, L)}`;
    /* the place itself: an airport, a pier or a station (schema.org types), or a district (Place) */
    const where = {
      '@context': 'https://schema.org', '@type': kind?.schema || 'Place', '@id': `${site}/rent/${city.slug}/${sub.slug}#place`, name: subName,
      ...(subName !== sub.nameEn && { alternateName: sub.nameEn }), ...(sub.code && { iataCode: sub.code }),
      geo: { '@type': 'GeoCoordinates', latitude: Number(sub.lat), longitude: Number(sub.lng) },
      containedInPlace: { '@type': 'City', name: cityName }, url,
    };
    return send(c, L, head(L, settings, { title, description, path, image: mediaUrl(storage, city.photo), noindex: bikes < settings['seo.index_min'], jsonld: [
      schema.breadcrumbs([[BRAND, `${site}/${L}`], [fill(w.rentIn, v), `${site}/${L}/rent/${city.slug}`], [subName, url]]),
      where,
      { '@context': 'https://schema.org', '@type': 'ItemList', name: fill(district ? w.shopsNear : w.shopsNearPlace, v),
        itemListElement: near.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site}/${L}/shop/${s.slug}`, name: shopName(s) })) },
      schema.faq(faq.map(([q, a]) => ({ q, a }))),
    ] }), body);
  }));

  r.get(`/:lang{th|en|zh}/shop/:slug{${SLUG}}`, (c) => withCtx(sql, {}, async (tx) => {
    const L = c.req.param('lang'), w = W[L];
    const [typed] = await tx`
      select ${SHOP_FIELDS(tx)}, ${NO_FREE_PLAN(tx)} as no_free_plan, s.description_th, s.description_en, s.address, s.established_year,
             c.slug as city_slug, c.name_en as city_name_en, c.name_zh as city_name_zh, c.centre_name_en
      from shop.shops s join catalog.cities c on c.id = s.city_id
      where s.slug = ${c.req.param('slug')} and s.status = 'active' and s.archived_at is null`;
    if (!typed) return missing(c, L);
    const shop = publicText(typed);   // no phone, LINE, email or link the shop typed (lib/shop-text.js)
    const cover = mediaUrl(storage, shop.cover);   // an uploaded photo may live in a bucket (lib/storage.js)
    const week = (await hoursOf(tx, [shop.id])).get(shop.id).week;   // its hours day by day (0056)
    const [lines, facilities, aspects, reviews, settings, dayPrice] = await Promise.all([
      tx`select m.code as model, m.name, m.engine_cc, t.code, t.name_th as type_th, t.name_en as type_en, f.units
         from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id join catalog.bike_types t on t.id = m.bike_type_id
         where f.shop_id = ${shop.id} and f.is_on_sale and f.archived_at is null order by f.base_price_per_day, m.name`,
      tx`select f.name_th, f.name_en from shop.shop_facilities sf join catalog.facilities f on f.id = sf.facility_id
         where sf.shop_id = ${shop.id} and sf.archived_at is null order by f.code`,
      tx`select rs.aspect, round(avg(rs.score)::numeric, 1) as score from booking.review_scores rs join booking.reviews r on r.id = rs.review_id
         where r.shop_id = ${shop.id} and r.status = 'published' and r.counted group by rs.aspect order by rs.aspect`,
      tx`select * from booking.public_reviews(${shop.id}, 4, 0)`.then((rows) => publicText(rows, { guest: new Set(['body', 'reviewer']) })),
      settingsOf(tx),
      pricesOf(tx, [shop.id]),
    ]);
    const fleet = lines.map((f) => ({ ...f, price: dayPrice.line(shop.id, f.model) }));
    const name = inLang(L, shop.nameTh, shop.nameEn), city = inLang(L, shop.cityNameTh, shop.cityNameEn, shop.cityNameZh);
    const area = inLang(L, shop.areaName), centre = inLang(L, shop.centreNameTh, shop.centreNameEn);
    const score = Number(shop.reviewScore), prices = fleet.map((f) => f.price).filter((p) => p != null);
    const from = prices.length ? baht(Math.min(...prices)) : '–';
    const description = fill(shop.reviewCount ? w.shopDesc : w.shopDescNew, { name, area, city, models: fleet.length, from, score: score.toFixed(1), reviews: shop.reviewCount });
    const about = L === 'th' ? shop.descriptionTh : shop.descriptionEn || enOf(shop.descriptionTh);
    const path = `/shop/${shop.slug}`, url = `${site}/${L}${path}`, { title, h1 } = shopHead(L, { name, city });
    const body = `${crumbs([[BRAND, `/${L}`], [fill(w.rentIn, { city }), `/${L}/rent/${shop.citySlug}`], [name]])}
      <p class="cn-ssr__kind">${esc(w.shopKind)} · ${esc(city)}</p>
      <h1>${esc(h1)}</h1>
      <p class="cn-ssr__muted">${esc(fill(w.shopMeta, { area, city, centre, km: shop.km, open: shop.openTime, close: shop.closeTime }))}</p>
      ${shop.reviewCount ? `<p><b>${esc(fill(w.rating, { score: score.toFixed(1), word: scoreWord(score, L), n: shop.reviewCount }))}</b></p>` : `<p><b>${esc(NO_REVIEWS[L])}</b></p>`}
      <p><a class="cn-ssr__cta" href="#/search/${shop.slug}">${esc(w.book)}</a></p>
      ${cover ? `<img src="${esc(cover)}" alt="${esc(name)}" width="1200" height="630">` : ''}
      ${about ? `<h2>${esc(w.about)}</h2><p>${esc(about)}</p>` : ''}${shop.establishedYear ? `<p class="cn-ssr__muted">${esc(fill(w.since, { year: shop.establishedYear }))}</p>` : ''}
      <h2>${esc(w.bikes)}</h2>
      ${list(fleet.map((f) => `<b>${esc(f.name)}</b> · ${esc(fill(w.bikeLine, { type: typeName(L, f), cc: f.engineCc, n: f.units, from: dayBaht(f.price) }))}`))}
      ${facilities.length ? `<h2>${esc(w.facilities)}</h2>${list(facilities.map((f) => esc(inLang(L, f.nameTh, f.nameEn))))}` : ''}
      <h2>${esc(w.know)}</h2>
      ${list([
        Number(shop.depositPerBike) > 0 ? fill(w.deposit, { deposit: baht(shop.depositPerBike) }) : PAY[L].noneShop,
        ...(shop.noFreePlan ? [inDays(fill(w.cancel, { h: shop.cancelNoticeHours }))] : [cancelUntil(L, [shop.cancelNoticeHours]), PAY[L].rule]),
        w.allIn, w.docs,
      ].filter(Boolean).map(esc))}
      ${shop.reviewCount ? `<h2>${esc(w.reviews)}</h2><p class="cn-ssr__muted">${esc(fill(w.reviewsLead, { brand: BRAND }))}</p>
        ${list(aspects.map((a) => `${esc(word(L, ASPECT[a.aspect] || a.aspect))}: <b>${Number(a.score).toFixed(1)}</b>`))}
        ${list(reviews.map((rv) => `<b>${esc(rv.reviewer)}</b>${rv.countryCode ? ` · ${esc(country(rv.countryCode, L))}` : ''} · ${Number(rv.score).toFixed(1)}${rv.body ? `<blockquote>${esc(rv.body)}</blockquote>` : ''}`))}` : ''}
      <p><a href="/${L}/rent/${shop.citySlug}">${esc(fill(w.allShops, { city }))}</a></p>${await helpLink(tx, L)}`;
    const business = {
      '@context': 'https://schema.org', '@type': 'AutoRental', '@id': `${site}/shop/${shop.slug}#shop`,
      name, alternateName: L === 'th' ? shop.nameEn : shop.nameTh, url, description: about || description,
      image: cover ? [abs(cover)] : undefined,
      address: { '@type': 'PostalAddress', ...(shop.address && { streetAddress: shop.address }), addressLocality: area, addressRegion: city, addressCountry: 'TH' },
      geo: { '@type': 'GeoCoordinates', latitude: Number(shop.lat), longitude: Number(shop.lng) },
      openingHoursSpecification: week.filter((d) => d.open).map((d) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][d.weekday - 1], opens: d.from, closes: d.to })),
      ...(prices.length && { priceRange: `${baht(Math.min(...prices))}–${baht(Math.max(...prices))}`, currenciesAccepted: 'THB' }),
      /* only real numbers: the score and count kept from published reviews */
      ...(shop.reviewCount > 0 && { aggregateRating: { '@type': 'AggregateRating', ratingValue: score.toFixed(1), bestRating: 10, worstRating: 1, reviewCount: shop.reviewCount } }),
    };
    return send(c, L, head(L, settings, { title, description, path, image: cover, jsonld: [
      schema.breadcrumbs([[BRAND, `${site}/${L}`], [fill(w.rentIn, { city }), `${site}/${L}/rent/${shop.citySlug}`], [name, url]]),
      business,
    ] }), body);
  }));

  /* the help page: the published questions of content.faqs (0063) in their groups, the ones the app shows at #/help. With no question in
     this language there is no such page: a 404, never an empty 200 */
  r.get(`/:lang{th|en|zh}/help`, (c) => withCtx(sql, {}, async (tx) => {
    const L = c.req.param('lang');
    const [faqs, settings] = await Promise.all([faqsIn(tx, L), settingsOf(tx)]);
    if (!faqs.length) return missing(c, L);
    const { title, h1, lead } = helpHead(L), path = '/help', url = `${site}/${L}${path}`;
    const linkTo = (app, route) => (app === 'partner' ? `${shopHome({ siteUrl: site, partnerUrl })}${route ? `#/${route}` : ''}` : `/#/${route}`);
    const groups = [...new Set(faqs.map((f) => f.groupCode))].map((code) => faqs.filter((f) => f.groupCode === code));
    const body = `${crumbs([[BRAND, `/${L}`], [h1]])}
      <h1>${esc(h1)}</h1><p class="cn-ssr__muted">${esc(lead)}</p>
      ${groups.map((g) => `<h2>${esc(inLang(L, g[0].groupTh, g[0].groupEn, g[0].groupZh))}</h2>${g.map((f) => `<h3>${esc(faqText(f, L, 'question'))}</h3>${answerHtml(faqText(f, L, 'answer'), linkTo, settings, L)}`).join('')}`).join('')}
      <p><a href="/${L}">${esc(W[L].backHome)}</a></p>`;
    return send(c, L, head(L, settings, { title, description: lead, path, langs: await helpLangs(tx, langsOf(settings)), jsonld: [
      schema.breadcrumbs([[BRAND, `${site}/${L}`], [h1, url]]),
      schema.faq(faqs.map((f) => ({ q: faqText(f, L, 'question'), a: answerText(faqText(f, L, 'answer'), settings, L) }))),
    ] }), body);
  }));

  /* the sitemap lists th and en (and zh once seo.zh_reviewed is on), each with its other languages; a destination,
     district or place with fewer bikes than seo.index_min stays out (its page is noindex) */
  if (!trial) r.get('/sitemap.xml', (c) => withCtx(sql, {}, async (tx) => {
    const [all, shops, settings, subs] = await Promise.all([
      places(tx),
      tx`select s.slug, coalesce(s.updated_at, s.created_at) as changed from shop.shops s where s.status = 'active' and s.archived_at is null order by s.slug`,
      settingsOf(tx),
      reach(tx),
    ]);
    const langs = langsOf(settings), help = await helpLangs(tx, langs), min = settings['seo.index_min'];
    const entry = (path, changed, langs = langsOf(settings)) => langs.map((L) => `<url><loc>${site}/${L}${path}</loc>${changed ? `<lastmod>${new Date(changed).toISOString().slice(0, 10)}</lastmod>` : ''}${
      langs.map((x) => `<xhtml:link rel="alternate" hreflang="${HREFLANG[x]}" href="${site}/${x}${path}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${path ? `${site}/${defaultOf(langs)}${path}` : `${site}/`}"/></url>`).join('\n');
    /* / itself, beside the home page of each language; and the picture guide (public/guide/), in Thai only */
    const root = `<url><loc>${site}/</loc>${langs.map((x) => `<xhtml:link rel="alternate" hreflang="${HREFLANG[x]}" href="${site}/${x}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${site}/"/></url>`;
    const guide = `<url><loc>${site}/guide/</loc></url>`;
    c.header('content-type', 'application/xml; charset=utf-8');
    c.header('cache-control', 'public, max-age=3600');
    return c.body(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${[root, entry(''), guide, ...(help.length ? [entry('/help', null, help)] : []), ...all.filter((p) => p.bikes >= min).map((p) => entry(`/rent/${p.slug}`)),
   ...subs.filter((x) => x.bikes >= min).map((x) => entry(`/rent/${x.citySlug}/${x.slug}`)),
   ...shops.map((s) => entry(`/shop/${s.slug}`, s.changed))].join('\n')}
</urlset>`);
  }));

  r.get('/robots.txt', (c) => {
    c.header('cache-control', 'public, max-age=3600');
    if (trial) return c.text(TRIAL_ROBOTS);   // a trial machine is in no search engine, and has no sitemap
    return c.text(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /partner/\nDisallow: /admin/\n\nSitemap: ${site}/sitemap.xml\n`);
  });

  return r;
}
