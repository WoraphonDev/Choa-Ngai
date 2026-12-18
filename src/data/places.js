/* Area pages ("เช่ามอเตอร์ไซค์<พื้นที่>"): the pages Google and AI assistants should find and quote. Started from KheePai's.
   Every destination has one, made from data: numbers (shops, bikes, prices, pick-up points, deposits, scores) come from
   the shops in the store, never typed by hand. Text from people who know the place (docs/content/fact-sheet-template.md)
   is an optional extra: a page is published without it, and the team panel lists what could still be added. */

import { CITIES, cityOf, kmBetween } from './catalog.js';

export { INDEX_MIN } from '../config.js';   // below this many bikes a destination page is noindex (the server's pages too)
/* the site's address in canonical links and JSON-LD: the same VITE_SITE_URL as the links between the apps (src/apps/shell.js)
   and the server's SITE_URL, set when the site is built for its real domain; this page's own address until then */
export const SITE = ((import.meta.env?.VITE_SITE_URL || '') || (typeof location !== 'undefined' ? location.origin : '')).replace(/\/$/, '');

/* one page per destination, made from the catalog: like the big booking sites, a page needs no hand-written text to exist */
const META = {
  cnx: { id: 'chiang-mai', zh: '清迈', aliases: ['Chiengmai', 'CNX'] },
  pai: { id: 'pai', zh: '拜县', aliases: ['Pai Mae Hong Son'] },
  hkt: { id: 'phuket', zh: '普吉岛', island: true, aliases: ['Phuket island'] },
  kbi: { id: 'krabi', zh: '甲米', aliases: ['Ao Nang'] },
  usm: { id: 'koh-samui', zh: '苏梅岛', island: true, aliases: ['Ko Samui', 'Samui'] },
  kto: { id: 'koh-tao', zh: '涛岛', island: true, aliases: ['Ko Tao', 'Koh Tao island'] },   // zh from the glossary: still to be checked
  bkk: { id: 'bangkok', zh: '曼谷', aliases: ['Krung Thep'] },
  pty: { id: 'pattaya', zh: '芭提雅', aliases: ['Jomtien'] },
};
/* pick-up area names in English (zh uses the same until a translator checks them): in the real system each shop enters these */
export const SPOT_EN = {
  'นิมมานเหมินท์': 'Nimmanhaemin', 'เมืองเก่า': 'Old City', 'ช้างคลาน': 'Chang Khlan', 'ถนนคนเดิน': 'Walking Street', 'แม่ฮี้': 'Mae Hi',
  'ป่าตอง': 'Patong', 'กะตะ': 'Kata', 'ราไวย์': 'Rawai', 'อ่าวนาง': 'Ao Nang', 'เฉวง': 'Chaweng', 'ละไม': 'Lamai',
  'แม่หาด': 'Mae Haad', 'หาดทรายรี': 'Sairee Beach', 'อารีย์': 'Ari', 'สุขุมวิท': 'Sukhumvit', 'จอมเทียน': 'Jomtien',
};
export const spotName = (th, l) => (l === 'th' ? th : SPOT_EN[th] || th);

/* on the real backend a destination's slug, Chinese name and island flag come from the back office (catalog.cities);
   META stays for the demo and for the search aliases, which the catalog does not have yet */
export const PLACES = CITIES.map((c) => ({
  id: c.slug || META[c.id]?.id || c.id, city: c.id, island: c.island ?? !!META[c.id]?.island,
  name: { th: c.th, en: c.en, zh: c.zh || META[c.id]?.zh || c.en },
  aliases: META[c.id]?.aliases || [],
  factSheet: { collected: null, by: null },
  /* optional extra text from people who know the place (checked by the team); null = not written yet */
  text: { th: {}, en: {} },
}));
/* the three nearest other destinations */
PLACES.forEach((p) => {
  const here = cityOf(p.city).at;
  p.nearby = PLACES.filter((x) => x !== p).map((x) => ({ id: x.id, city: x.city, name: x.name, km: Math.round(kmBetween(here, cityOf(x.city).at)) })).sort((a, b) => a.km - b.km).slice(0, 3);
});
export const placeOf = (id) => PLACES.find((p) => p.id === id);

/* the parts a person writes, and the fact sheet section each one comes from */
export const SECTIONS = [
  { id: 'intro', ref: 2, title: { th: 'ภาพรวม', en: 'Overview', zh: '概况' },
    ask: ['พื้นที่ใหญ่แค่ไหน ขับรอบใช้เวลาเท่าไร', 'ทำไมควรเช่ามอเตอร์ไซค์ หรือเมื่อไรที่ไม่ควร'] },
  { id: 'roads', ref: 5, title: { th: 'ถนนและการขับขี่', en: 'Roads and riding', zh: '道路与骑行' },
    ask: ['ถนนหลัก: สภาพ ความชัน ความกว้าง', 'เส้นทางยากหรืออันตราย และรถที่เหมาะ', 'ช่วงฝนตกเปลี่ยนอะไร', 'ขนาดรถที่แนะนำ และเหตุผล'] },
  { id: 'documents', ref: 7, title: { th: 'ใบขับขี่ หมวกกันน็อก และประกัน', en: 'Licence, helmet and insurance', zh: '驾照、头盔与保险' },
    ask: ['ใบขับขี่สำหรับคนไทยและต่างชาติ (ต้องมีลิงก์แหล่งทางการ)', 'หมวกกันน็อก (ต้องมีลิงก์แหล่งทางการ)', 'ประกันภัย (ต้องมีลิงก์แหล่งทางการ)', 'การตั้งด่านตรวจ'] },
  { id: 'fuel', ref: 6, title: { th: 'น้ำมันและที่จอด', en: 'Fuel and parking', zh: '加油与停车' },
    ask: ['ปั๊มน้ำมันอยู่ที่ไหน เปิดกี่โมง', 'ที่จอดในจุดท่องเที่ยวหลัก', 'อู่ซ่อมและร้านปะยาง'] },
  { id: 'seasons', ref: 9, title: { th: 'ฤดูกาลและการจองล่วงหน้า', en: 'Seasons and booking ahead', zh: '季节与提前预订' },
    ask: ['ไฮซีซันและโลว์ซีซัน (เดือน)', 'ช่วงที่รถหมดเร็ว ควรจองล่วงหน้ากี่วัน'] },
  { id: 'tips', ref: 11, title: { th: 'เคล็ดลับจากคนในพื้นที่', en: 'Local tips', zh: '当地建议' },
    ask: ['เคล็ดลับจากร้านในพื้นที่'] },
];

/* FAQ: some answers come from the data, the rest wait for the fact sheet */
export const FAQ = [
  { id: 'price', q: { th: 'เช่ามอเตอร์ไซค์{in}{place}ราคาเท่าไร', en: 'How much does it cost to rent a motorbike {in} {place}?', zh: '在{place}租摩托车多少钱？' }, auto: true },
  { id: 'deposit', q: { th: 'ต้องวางมัดจำเท่าไร', en: 'How much is the deposit?', zh: '押金多少？' }, auto: true },
  { id: 'delivery', q: { th: 'ส่งรถถึงที่พักได้ไหม', en: 'Can the bike be delivered to my hotel?', zh: '可以送车到住处吗？' }, auto: true },
  { id: 'instant', q: { th: 'จองแล้วได้รถเลยไหม ยกเลิกได้ไหม', en: 'Is my booking confirmed right away, and can I cancel?', zh: '预订后马上能确认吗？可以取消吗？' }, auto: true },
  { id: 'licence', q: { th: 'ต้องมีใบขับขี่อะไร', en: 'What driving licence do I need?', zh: '需要什么驾照？' }, ref: 7 },
  { id: 'ahead', q: { th: 'ควรจองล่วงหน้ากี่วัน', en: 'How far ahead should I book?', zh: '需要提前几天预订？' }, ref: 9 },
  { id: 'pier', q: { th: 'คืนรถที่สนามบินหรือท่าเรือได้ไหม', en: 'Can I return the bike at the airport or the pier?', zh: '可以在机场或码头还车吗？' }, ref: 4 },
];

export const TYPE_NAMES = {
  scooter: { en: 'Scooter', zh: '踏板车' }, maxi: { en: 'Maxi-scooter', zh: '大踏板' }, cub: { en: 'Step-through', zh: '弯梁车' },
  sport: { en: 'Sport', zh: '跑车' }, naked: { en: 'Naked', zh: '街车' }, adventure: { en: 'Adventure / off-road', zh: '越野·探险' }, classic: { en: 'Classic', zh: '复古' },
};
