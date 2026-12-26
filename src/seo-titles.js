/* The <title> and <h1> of the pages search engines read, in one place for both sides: the server writes them
   (server/seo.js) and the app shows the same ones once it has drawn the page (home.js, area.js, area-sub.js, shop.js, help.js).
   Google reads the page after its JavaScript too: a title that changed there would be the one it keeps.
   Only words and numbers handed in: no database, no browser. {shops}, {from}… are filled by fill(). */
import { BRAND } from './data/brand.js';
import { onePlural } from './i18n/translate.js';

export const TITLES = {
  th: {
    homeTitle: 'จองรถมอเตอร์ไซค์เช่าทั่วไทย', homeH: 'เช่ามอเตอร์ไซค์ง่ายเหมือนจองที่พัก',
    rentIn: 'เช่ามอเตอร์ไซค์{city}', areaTitle: 'เช่ามอเตอร์ไซค์{city} {shops} ร้าน เริ่มต้น {from}/วัน',
    districtH: 'เช่ามอเตอร์ไซค์ย่าน{district} {city}', placeH: 'เช่ามอเตอร์ไซค์ใกล้{place}',
    districtTitle: 'เช่ามอเตอร์ไซค์ย่าน{district} {city} {shops} ร้าน เริ่มต้น {from}/วัน',
    placeTitle: 'เช่ามอเตอร์ไซค์ใกล้{place} ร้านใกล้สุด {nearest} กม. เริ่มต้น {from}/วัน',
    shopTitle: '{name} เช่ามอเตอร์ไซค์{city}',
    helpH: 'คำถามที่พบบ่อยเรื่องเช่ามอเตอร์ไซค์', helpLead: 'คำตอบเรื่องการจอง การจ่ายค่าจองและค่าเช่า การยกเลิก เอกสารที่ใช้รับรถ และรถมีปัญหาระหว่างทาง',
  },
  en: {
    homeTitle: 'Motorbike rentals across Thailand', homeH: 'Rent a motorbike as easily as you book a hotel',
    rentIn: 'Motorbike rental in {city}', areaTitle: 'Motorbike rental in {city}: {shops} shops from {from}/day',
    districtH: 'Motorbike rental in {district}, {city}', placeH: 'Motorbike rental near {place}',
    districtTitle: 'Motorbike rental in {district}, {city}: {shops} shops from {from}/day',
    placeTitle: 'Motorbike rental near {place}: nearest shop {nearest} km, from {from}/day',
    shopTitle: '{name}: motorbike rental in {city}',
    helpH: 'Motorbike rental questions and answers', helpLead: 'Answers about booking, paying the booking fee and the rental, cancelling, the documents you need at pick-up, and a bike that breaks down.',
  },
  zh: {   // a draft, like the rest of the Chinese (server/seo.js)
    homeTitle: '泰国各地摩托车租赁', homeH: '租摩托车像订酒店一样简单',
    rentIn: '{city}摩托车租赁', areaTitle: '{city}摩托车租赁：{shops} 家车行，每天 {from} 起',
    districtH: '{city}{district}摩托车租赁', placeH: '{place}附近摩托车租赁',
    districtTitle: '{city}{district}摩托车租赁：{shops} 家车行，每天 {from} 起',
    placeTitle: '{place}附近摩托车租赁：最近车行 {nearest} 公里，每天 {from} 起',
    shopTitle: '{name}：{city}摩托车租赁',
    helpH: '摩托车租赁常见问题', helpLead: '关于预订、支付预订费和租金、取消、取车证件以及途中车辆故障的解答。',
  },
};

const fill = (s, v) => onePlural(s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m));
/** a price in a title is in baht, whatever currency the visitor looks at the site in; null: nothing on sale */
const thb = (baht) => `฿${Math.round(baht).toLocaleString('en-US')}`;

/** the home page of a language; lang null: the address / itself, which is for both languages */
export const homeHead = (lang) => (lang ? { title: TITLES[lang].homeTitle, h1: TITLES[lang].homeH }
  : { title: `${TITLES.th.homeTitle} · ${TITLES.en.homeTitle}`, h1: `${TITLES.th.homeH} · ${TITLES.en.homeH}` });
/** a destination. from: the lowest price of one day in baht, or null when no bike is on sale there yet */
export function cityHead(lang, { city, shops, from }) {
  const h1 = fill(TITLES[lang].rentIn, { city });
  return { h1, title: from == null ? h1 : fill(TITLES[lang].areaTitle, { city, shops, from: thb(from) }) };
}
/** a district (district: true), or a place people arrive at. metres: to the nearest shop */
export function subHead(lang, { district, name, city, shops, metres, from }) {
  const w = TITLES[lang], v = { district: name, place: name, city, shops, nearest: metres == null ? '' : kmText(metres), from: from == null ? '' : thb(from) };
  const h1 = fill(district ? w.districtH : w.placeH, v);
  return { h1, title: from == null ? h1 : fill(district ? w.districtTitle : w.placeTitle, v) };
}
export const shopHead = (lang, { name, city }) => ({ h1: name, title: fill(TITLES[lang].shopTitle, { name, city }) });
export const helpHead = (lang) => ({ h1: TITLES[lang].helpH, title: TITLES[lang].helpH, lead: TITLES[lang].helpLead });
/** 3700 m → '3.7': whole metres first, as the database gives them, so both sides round the same way */
export const kmText = (metres) => (Math.round(metres) / 1000).toFixed(1);
/** what the browser tab says */
export const fullTitle = (title) => `${title} · ${BRAND}`;
