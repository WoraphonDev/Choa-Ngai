/* Sponsors and the native ads they run. On the real backend they come from หลังบ้าน › ผู้สนับสนุน (ads.sponsors, 0063):
   src/remote.js loads /api/sponsors and applySponsors() puts them in SPONSORS and ADS below. The brands in DEMO_* are
   made up: only the demo without a server shows them (and db/seed/demo.sql seeds them for a dev database). */
import { PATHS } from '@gecko-ui-kit/icons';
import { choicesOf, nameOf } from './choices.js';
import { LANG } from '../i18n.js';
import { BRAND } from './brand.js';

export const TIERS = [['main', 'ผู้สนับสนุนหลัก'], ['gold', 'ผู้สนับสนุน'], ['partner', 'พาร์ทเนอร์']];
/* what an offer is for: the filter chips on the offers page (catalog.choices 'sponsor_category'); a kind added later
   in the back office draws the star */
const CAT_ICON = { safety: 'lock', net: 'globe', fuel: 'droplet', stop: 'home' };
export const sponsorCats = (lang = 'th') => choicesOf('sponsor_category').map((c) => [c.code, nameOf(c, lang), CAT_ICON[c.code] || 'star']);

export const DEMO_SPONSORS = [
  { id: 'saferide', cat: 'safety', name: 'SafeRide', sub: 'ประกันขับขี่รายวัน', tier: 'main', icon: 'lock', color: '#2563eb',
    offer: 'ประกันอุบัติเหตุผู้ขับขี่ เริ่ม ฿39/วัน คุ้มครองค่ารักษา ฿100,000', code: 'SAFE39', cta: 'ดูความคุ้มครอง' },
  { id: 'ploen', cat: 'safety', name: 'Ploen Helmets', sub: 'หมวกกันน็อกมาตรฐาน มอก.', tier: 'main', icon: 'moto', color: '#f2542d',
    offer: `เช่าหมวกเต็มใบสะอาด ส่งถึงที่พัก ลด 20% สำหรับผู้เช่า ${BRAND}`, code: 'PLOEN20', cta: 'เลือกไซซ์หมวก' },
  { id: 'tuktik', cat: 'net', name: 'Tuktik eSIM', sub: 'เน็ตเที่ยวไทย', tier: 'gold', icon: 'globe', color: '#0f9f9a',
    offer: 'eSIM 15GB 8 วัน ฿199 สแกนแล้วใช้ได้ทันที', code: 'RIDE15', cta: 'รับ eSIM' },
  { id: 'fuelgo', cat: 'fuel', name: 'FuelGo', sub: 'บัตรเติมน้ำมัน', tier: 'gold', icon: 'droplet', color: '#e0a100',
    offer: 'เติมน้ำมันครบ ฿300 รับคืน ฿30 ที่ปั๊มร่วมรายการทั่วประเทศ', code: 'FUEL30', cta: 'สมัครบัตร' },
  { id: 'riverlight', cat: 'stop', name: 'Riverlight', sub: 'เกสต์เฮาส์ริมน้ำ เชียงใหม่', tier: 'gold', icon: 'home', color: '#7c4dff', city: 'cnx',
    offer: 'พักริมแม่น้ำปิง มีที่จอดมอเตอร์ไซค์ในร่ม ลด 15%', code: 'RIVER15', cta: 'เช็กห้องว่าง' },
  { id: 'mapmate', cat: 'net', name: 'MapMate', sub: 'แผนที่ออฟไลน์', tier: 'partner', icon: 'pin', color: '#16a34a', offer: 'เส้นทางขี่เที่ยว 120 เส้นทาง ใช้ได้แม้ไม่มีสัญญาณ', code: 'MAPFREE', cta: 'ดาวน์โหลด' },
  { id: 'doi', cat: 'stop', name: 'Doi Roasters', sub: 'คาเฟ่บนดอย', tier: 'partner', icon: 'coffee', color: '#8a5a3b', offer: 'โชว์หน้าการจองรับกาแฟแก้วที่สองฟรี', code: 'DOI2', cta: 'ดูสาขา' },
  { id: 'katasurf', cat: 'stop', name: 'Kata Surf Club', sub: 'คลาสโต้คลื่น ภูเก็ต', tier: 'partner', icon: 'droplet', color: '#0ea5e9', city: 'hkt', offer: 'คลาสเริ่มต้น 2 ชม. ลด ฿200', code: 'WAVE200', cta: 'จองคลาส' },
];
/* the sponsors and ads the site shows: the demo's until applySponsors() */
export const SPONSORS = [];
export const ADS = [];
export const sponsorOf = (id) => SPONSORS.find((s) => s.id === id);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);   // names come from the back office
/** a wordmark logo: the logo the team uploaded (0068), or the sponsor's icon in a coloured tile, + its name */
export const logo = (s, cls = '') => (s.logo
  ? `<span class="cn-logo cn-logo--img ${cls}" style="--c:${s.color}"><img src="${esc(s.logo)}" alt="" width="22" height="22" loading="lazy" decoding="async"><b>${esc(s.name)}</b></span>`
  : `<span class="cn-logo ${cls}" style="--c:${s.color}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[s.icon] || ''}</svg><b>${esc(s.name)}</b></span>`);

/** ad artwork when the sponsor has no ad picture: a soft gradient with the brand's logo (as a data: address, which a
    picture inside an SVG <img> needs), or its icon, drawn as SVG */
export const adArt = (s, v = 0, logoData = null) => {
  const c = s.color, paths = PATHS[s.icon] || '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".18"/><stop offset="1" stop-color="${c}" stop-opacity=".55"/></linearGradient></defs>`
    + `<rect width="400" height="300" fill="#fff"/><rect width="400" height="300" fill="url(#g)"/><circle cx="${[320, 80][v % 2]}" cy="70" r="70" fill="${c}" fill-opacity=".14"/>`
    + `<path d="M0 230 Q120 200 220 226 T400 214 V300 H0z" fill="${c}" fill-opacity=".16"/>`
    + (logoData ? `<image href="${logoData}" x="140" y="60" width="120" height="120" preserveAspectRatio="xMidYMid meet"/></svg>`
      : `<g transform="translate(150 70) scale(4.2)" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`);
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

/* native ads: [id, sponsor, title, text, where it may show (feed = search results, detail = a shop page, saved), cities] */
export const DEMO_ADS = [
  ['ad-ins', 'saferide', 'ขี่เที่ยวอุ่นใจ คุ้มครองรายวัน', 'ประกันอุบัติเหตุผู้ขับขี่ ซื้อออนไลน์ 1 นาที เริ่ม ฿39/วัน', ['feed', 'detail', 'saved']],
  ['ad-helmet', 'ploen', 'หมวกเต็มใบ ส่งถึงที่พัก', `สะอาด ฆ่าเชื้อทุกครั้ง มี 4 ไซซ์ ผู้เช่า ${BRAND} ลด 20%`, ['feed', 'detail', 'saved']],
  ['ad-esim', 'tuktik', 'เปิดแผนที่ได้ทุกโค้ง', 'eSIM 15GB 8 วัน ฿199 ไม่ต้องเปลี่ยนซิม', ['feed', 'saved']],
  ['ad-fuel', 'fuelgo', 'เติมน้ำมันได้เงินคืน', 'ทุก ฿300 รับคืน ฿30 ที่ปั๊มร่วมรายการ', ['feed', 'detail']],
  ['ad-river', 'riverlight', 'ที่พักมีที่จอดรถในร่ม', 'ริมแม่น้ำปิง 10 นาทีถึงเมืองเก่า ลด 15%', ['feed', 'detail'], ['cnx']],
  ['ad-surf', 'katasurf', 'ขี่ไปเล่นเซิร์ฟที่กะตะ', 'คลาสเริ่มต้น 2 ชม. พร้อมครูและบอร์ด', ['feed', 'detail'], ['hkt']],
  ['ad-map', 'mapmate', 'เส้นทางลูป 1864 โค้ง', 'แผนที่ออฟไลน์ จุดแวะพัก ปั๊ม และจุดชมวิว', ['feed', 'detail'], ['cnx', 'pai']],
  ['ad-doi', 'doi', 'แวะพักที่คาเฟ่บนดอย', 'โชว์หน้าการจอง รับกาแฟแก้วที่สองฟรี', ['feed', 'saved'], ['cnx', 'pai']],
].map(([id, sponsor, title, text, places, cities]) => ({ id, sponsor, title, text, places, cities }));

/* the made-up brands' words in English: the seed fills tagline_en, offer_en, cta_en, ad_title_en, ad_text_en from these,
   and the demo without a server shows them on an English page (QA L32) */
export const DEMO_EN = {
  saferide: { sub: 'Daily rider insurance', offer: 'Rider accident cover from ฿39/day, medical costs up to ฿100,000', cta: 'See the cover',
    title: 'Ride with peace of mind, covered by the day', text: 'Rider accident insurance, bought online in a minute, from ฿39/day' },
  ploen: { sub: 'Standard-certified helmets', offer: `Clean full-face helmets for hire, delivered to your stay, 20% off for ${BRAND} riders`, cta: 'Pick a helmet size',
    title: 'Full-face helmets, delivered to your stay', text: `Cleaned after every use, 4 sizes, 20% off for ${BRAND} riders` },
  tuktik: { sub: 'Travel data for Thailand', offer: 'eSIM 15GB for 8 days ฿199, scan and go', cta: 'Get the eSIM',
    title: 'Maps that work on every bend', text: 'eSIM 15GB for 8 days ฿199, no SIM swap needed' },
  fuelgo: { sub: 'Fuel card', offer: 'Fill up ฿300 and get ฿30 back at partner stations nationwide', cta: 'Get the card',
    title: 'Money back when you fill up', text: '฿30 back for every ฿300 at partner stations' },
  riverlight: { sub: 'Riverside guesthouse, Chiang Mai', offer: 'Stay by the Ping River with covered motorbike parking, 15% off', cta: 'Check rooms',
    title: 'A stay with covered parking', text: 'By the Ping River, 10 minutes to the Old City, 15% off' },
  mapmate: { sub: 'Offline maps', offer: '120 riding routes that work without signal', cta: 'Download',
    title: 'The 1,864-curve loop', text: 'Offline maps with rest stops, fuel and viewpoints' },
  doi: { sub: 'Mountain café', offer: 'Show your booking for a second coffee free', cta: 'See branches',
    title: 'Stop at the café on the mountain', text: 'Show your booking for a second coffee free' },
  katasurf: { sub: 'Surf lessons, Phuket', offer: '2-hour beginner lesson, ฿200 off', cta: 'Book a lesson',
    title: 'Ride to surf at Kata', text: '2-hour beginner lesson with a coach and a board' },
};
const inLang = LANG === 'th' ? (x) => x : (x, en) => ({ ...x, ...Object.fromEntries(Object.entries(en || {}).filter(([k]) => k in x)) });
SPONSORS.push(...DEMO_SPONSORS.map((s) => inLang(s, DEMO_EN[s.id])));
ADS.push(...DEMO_ADS.map((a) => inLang(a, DEMO_EN[a.sponsor] && { title: DEMO_EN[a.sponsor].title, text: DEMO_EN[a.sponsor].text })));

/** the rows of /api/sponsors (live ones only), in the page's language: English falls back to Thai, Chinese to English */
export function applySponsors(rows = [], lang = 'th') {
  const pick = (r, k) => (lang === 'th' ? r[`${k}Th`] : r[`${k}En`] || r[`${k}Th`]);
  SPONSORS.length = 0; ADS.length = 0;
  for (const r of rows) {
    SPONSORS.push({ id: r.code, cat: r.categoryCode, name: r.name, sub: pick(r, 'tagline'), tier: r.tier, icon: r.icon, color: r.color,
      city: r.city || undefined, offer: pick(r, 'offer'), code: r.promoCode || '', cta: pick(r, 'cta'), url: r.url || '',
      logo: r.logo || null, image: r.image || null });   // the uploaded logo and ad picture (0068), or null
    if (r.adTitleTh && r.placements?.length) ADS.push({ id: `ad-${r.code}`, sponsor: r.code, title: pick(r, 'adTitle'), text: pick(r, 'adText'),
      places: r.placements, cities: r.city ? [r.city] : undefined });
  }
}
