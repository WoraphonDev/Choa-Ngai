/* "รอบๆ ร้าน" on the shop page, as a hotel's page lists what is near it: airports, bus stations and piers, and the
   places renters ride to. Real places with approximate positions ([lat, lng]); the distance on the page is worked out
   from the shop's own position, in a straight line (the page says so, as the big booking sites do).
   In the real system this list would live in the database per destination (catalog.cities) and the team would keep it. */
import { register } from '@gecko-ui-kit/icons';
import { kmBetween } from './catalog.js';
import { pickName } from '../i18n.js';

/* the kit has a plane but no bus, train or boat: drawn here in its style (24×24, lines) */
register('bus', '<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 11h16M8 18v3M16 18v3"/><circle cx="8" cy="14.5" r=".8"/><circle cx="16" cy="14.5" r=".8"/>');
register('train', '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M9 21l1.5-4M15 21l-1.5-4"/><circle cx="9" cy="13.5" r=".8"/><circle cx="15" cy="13.5" r=".8"/>');
register('ship', '<path d="M3 16h18l-1.5 4h-15zM5 16v-6h14v6M9 10V6h6v4M12 3v3"/>');

/* kind: 'go' getting there and away (airport, bus, train, pier) · 'see' places to ride to */
const P = (kind, icon, th, en, at) => ({ kind, icon, th, en, at });
/* the 'go' entries are also the guide's place pages (airports, piers, stations: src/guides.js, catalog.places) */
export const NEARBY = {
  cnx: [
    P('go', 'plane', 'ท่าอากาศยานเชียงใหม่', 'Chiang Mai Airport (CNX)', [18.7668, 98.9626]),
    P('go', 'bus', 'สถานีขนส่งอาเขต', 'Arcade Bus Terminal', [18.8105, 99.0158]),
    P('go', 'train', 'สถานีรถไฟเชียงใหม่', 'Chiang Mai Railway Station', [18.7853, 99.0172]),
    P('see', 'pin', 'ประตูท่าแพ', 'Tha Phae Gate', [18.7877, 98.9933]),
    P('see', 'pin', 'วัดพระธาตุดอยสุเทพ', 'Wat Phra That Doi Suthep', [18.8048, 98.9216]),
    P('see', 'pin', 'ตลาดวโรรส', 'Warorot Market', [18.7905, 99.0010]),
  ],
  pai: [
    P('go', 'plane', 'สนามบินปาย', 'Pai Airport', [19.372, 98.4357]),
    P('go', 'bus', 'สถานีขนส่งปาย', 'Pai Bus Station', [19.3593, 98.4405]),
    P('see', 'pin', 'ถนนคนเดินปาย', 'Pai Walking Street', [19.359, 98.4403]),
    P('see', 'pin', 'กองแลน (Pai Canyon)', 'Pai Canyon', [19.3105, 98.4555]),
    P('see', 'pin', 'สะพานประวัติศาสตร์ท่าปาย', 'Pai Memorial Bridge', [19.2994, 98.454]),
    P('see', 'pin', 'จุดชมวิวหยุนไหล', 'Yun Lai Viewpoint', [19.357, 98.4195]),
  ],
  hkt: [
    P('go', 'plane', 'ท่าอากาศยานภูเก็ต', 'Phuket Airport (HKT)', [8.1132, 98.3169]),
    P('go', 'ship', 'ท่าเรือรัษฎา', 'Rassada Pier', [7.8555, 98.402]),
    P('see', 'pin', 'หาดป่าตอง', 'Patong Beach', [7.896, 98.296]),
    P('see', 'pin', 'ย่านเมืองเก่าภูเก็ต', 'Phuket Old Town', [7.8846, 98.387]),
    P('see', 'pin', 'พระใหญ่ภูเก็ต', 'Big Buddha Phuket', [7.8278, 98.3127]),
    P('see', 'pin', 'แหลมพรหมเทพ', 'Promthep Cape', [7.7616, 98.3055]),
  ],
  kbi: [
    P('go', 'plane', 'ท่าอากาศยานกระบี่', 'Krabi Airport (KBV)', [8.0992, 98.9862]),
    P('go', 'bus', 'สถานีขนส่งกระบี่', 'Krabi Bus Terminal', [8.121, 98.918]),
    P('go', 'ship', 'ท่าเรือนพรัตน์ธารา', 'Nopparat Thara Pier', [8.048, 98.809]),
    P('see', 'pin', 'หาดอ่าวนาง', 'Ao Nang Beach', [8.032, 98.824]),
    P('see', 'pin', 'ตัวเมืองกระบี่', 'Krabi Town', [8.0863, 98.9063]),
    P('see', 'pin', 'วัดถ้ำเสือ', 'Tiger Cave Temple', [8.126, 98.925]),
  ],
  usm: [
    P('go', 'plane', 'ท่าอากาศยานสมุย', 'Samui Airport (USM)', [9.5478, 100.0623]),
    P('go', 'ship', 'ท่าเรือหน้าทอน', 'Nathon Pier', [9.5335, 99.9355]),
    P('see', 'pin', 'หาดเฉวง', 'Chaweng Beach', [9.532, 100.061]),
    P('see', 'pin', 'หาดละไม', 'Lamai Beach', [9.47, 100.044]),
    P('see', 'pin', 'วัดพระใหญ่', 'Big Buddha Temple', [9.571, 100.06]),
    P('see', 'pin', 'หมู่บ้านชาวประมงบ่อผุด', "Fisherman's Village, Bophut", [9.56, 100.027]),
  ],
  kto: [
    P('go', 'ship', 'ท่าเรือแม่หาด', 'Mae Haad Pier', [10.087, 99.826]),
    P('see', 'pin', 'หาดทรายรี', 'Sairee Beach', [10.1, 99.827]),
    P('see', 'pin', 'จุดชมวิวจอห์น-สุวรรณ', 'John-Suwan Viewpoint', [10.056, 99.816]),
    P('see', 'pin', 'อ่าวโฉลกบ้านเก่า', 'Chalok Baan Kao Bay', [10.062, 99.824]),
    P('see', 'pin', 'อ่าวโตนด', 'Tanote Bay', [10.088, 99.845]),
  ],
  bkk: [
    P('go', 'plane', 'ท่าอากาศยานสุวรรณภูมิ', 'Suvarnabhumi Airport (BKK)', [13.69, 100.7501]),
    P('go', 'plane', 'ท่าอากาศยานดอนเมือง', 'Don Mueang Airport (DMK)', [13.9126, 100.607]),
    P('go', 'bus', 'สถานีขนส่งหมอชิต 2', 'Mo Chit 2 Bus Terminal', [13.8135, 100.548]),
    P('see', 'pin', 'อนุสาวรีย์ชัยสมรภูมิ', 'Victory Monument', [13.765, 100.538]),
    P('see', 'pin', 'ตลาดนัดจตุจักร', 'Chatuchak Weekend Market', [13.7999, 100.55]),
    P('see', 'pin', 'พระบรมมหาราชวัง', 'The Grand Palace', [13.75, 100.4913]),
  ],
  pty: [
    P('go', 'plane', 'ท่าอากาศยานอู่ตะเภา', 'U-Tapao Airport (UTP)', [12.6799, 101.005]),
    P('go', 'bus', 'สถานีขนส่งพัทยา', 'Pattaya Bus Terminal', [12.95, 100.897]),
    P('go', 'ship', 'ท่าเรือแหลมบาลีฮาย', 'Bali Hai Pier', [12.918, 100.869]),
    P('see', 'pin', 'หาดพัทยา', 'Pattaya Beach', [12.936, 100.883]),
    P('see', 'pin', 'หาดจอมเทียน', 'Jomtien Beach', [12.891, 100.87]),
    P('see', 'pin', 'ปราสาทสัจธรรม', 'Sanctuary of Truth', [12.9727, 100.889]),
  ],
};

/** the places near a shop, nearest first: { go: [...], see: [...] }, each { name, icon, km } */
export function nearbyOf(shop) {
  const list = (NEARBY[shop.city] || []).map((p) => ({ name: pickName(p.th, p.en), icon: p.icon, kind: p.kind, km: kmBetween(shop.at, p.at) }))
    .sort((a, b) => a.km - b.km);
  return { go: list.filter((p) => p.kind === 'go'), see: list.filter((p) => p.kind === 'see') };
}
