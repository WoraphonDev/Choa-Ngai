/* Sample OTA data: destinations, bike models, rental shops (the "properties"), their fleets, rate plans,
   availability and reviews. Every page reads it through store.js, so a real API replaces this file alone.
   All shop names are fictional. */
import { bikePhoto } from './art.js';
import { modelShots, placeShots, photoSrc, photoCredit } from './photos.js';
import { SETTINGS, insuranceKey } from '../config.js';
import { t, pickName } from '../i18n.js';   // labels in this visit's language (Thai when the seed script loads this file)
import { thaiDay } from '../thai-time.js';
import { REMOTE, api } from '../remote.js';   // on the real backend the lists below come from the API (loadLive at the end)
import { withShopWord } from './shop-word.js';

/* ---------- dates ('YYYY-MM-DD' is a local day, never shifted by the time zone) ---------- */
export const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
export const day = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = typeof d === 'string' ? day(d) : new Date(d); x.setDate(x.getDate() + n); return x; };
export const today = () => thaiDay(Date.now());
export const diffDays = (a, b) => Math.round((day(b) - day(a)) / 864e5);
const mins = (t) => { const [h, m] = String(t || '10:00').split(':').map(Number); return h * 60 + m; };

/** Rental days are 24-hour blocks from the pickup time; returning later than it by more than booking.late_day_minutes
    (ค่าตั้งค่ากลาง 0066, 60 by default) adds one. The server counts the same way (server/lib/pricing.js). */
export const rentalDays = (from, to, tPick = '10:00', tDrop = '10:00') => Math.max(1, diffDays(from, to) + (mins(tDrop) - mins(tPick) > SETTINGS['booking.late_day_minutes'] ? 1 : 0));
/** The calendar days a rental keeps a bike off the shelf. */
export function daysOf(from, to, tPick, tDrop) {
  const n = rentalDays(from, to, tPick, tDrop);
  return Array.from({ length: n }, (_, i) => iso(addDays(from, i)));
}

/* ---------- vocab ---------- */
export const TYPES = [
  ['scooter', t('สกู๊ตเตอร์'), 'moto'],
  ['maxi', t('บิ๊กสกู๊ตเตอร์'), 'moto'],
  ['cub', t('รถครอบครัว'), 'moto'],
  ['classic', t('คลาสสิก'), 'star'],
  ['naked', t('เนคเก็ต'), 'bolt'],
  ['sport', t('สปอร์ต'), 'zap'],
  ['adventure', t('แอดเวนเจอร์'), 'globe'],
];
export const typeLabel = (t) => TYPES.find(([id]) => id === t)?.[1] ?? t;
export const GEARS = [['auto', t('ออโตเมติก')], ['semi', t('กึ่งออโต้')], ['manual', t('เกียร์ธรรมดา')]];
export const gearLabel = (g) => GEARS.find(([id]) => id === g)?.[1] ?? g;

export const CITIES = [
  { id: 'cnx', rainy: [5, 6, 7, 8, 9, 10], at: [18.7877, 98.9933], name: 'เชียงใหม่', en: 'Chiang Mai', scene: 'hills', centre: 'ประตูท่าแพ', blurb: 'ขึ้นดอยสุเทพ วนลูปสะเมิง' },
  { id: 'pai', rainy: [5, 6, 7, 8, 9, 10], at: [19.359, 98.4403], name: 'ปาย', en: 'Pai', scene: 'hills', centre: 'ถนนคนเดินปาย', blurb: 'โค้ง 762 และทุ่งนายามเช้า' },
  { id: 'hkt', rainy: [5, 6, 7, 8, 9, 10], at: [7.896, 98.296], name: 'ภูเก็ต', en: 'Phuket', scene: 'beach', centre: 'หาดป่าตอง', blurb: 'เลาะหาดจากป่าตองถึงแหลมพรหมเทพ' },
  { id: 'kbi', rainy: [5, 6, 7, 8, 9, 10], at: [8.032, 98.824], name: 'กระบี่', en: 'Krabi', scene: 'beach', centre: 'หาดอ่าวนาง', blurb: 'อ่าวนาง ทับแขก เขาหินปูน' },
  { id: 'usm', rainy: [10, 11, 12], at: [9.532, 100.061], name: 'เกาะสมุย', en: 'Koh Samui', scene: 'beach', centre: 'หาดเฉวง', blurb: 'ขี่รอบเกาะ 52 กม. ในวันเดียว' },
  { id: 'kto', rainy: [10, 11, 12], at: [10.086, 99.825], name: 'เกาะเต่า', en: 'Koh Tao', scene: 'beach', centre: 'ท่าเรือแม่หาด', blurb: 'จุดชมวิวและอ่าวเล็กๆ ทั่วเกาะ' },
  { id: 'bkk', rainy: [5, 6, 7, 8, 9, 10], at: [13.765, 100.538], name: 'กรุงเทพฯ', en: 'Bangkok', scene: 'city', centre: 'อนุสาวรีย์ชัยฯ', blurb: 'ซอกแซกคาเฟ่ หนีรถติด' },
  { id: 'pty', rainy: [5, 6, 7, 8, 9, 10], at: [12.936, 100.883], name: 'พัทยา', en: 'Pattaya', scene: 'beach', centre: 'หาดพัทยา', blurb: 'จอมเทียน บางเสร่ เขาชีจรรย์' },
].map((c) => ({ ...c, th: c.name, name: pickName(c.name, c.en), centre: t(c.centre), blurb: t(c.blurb) }));   // th: the Thai name whatever the language
export const cityOf = (id) => CITIES.find((c) => c.id === id);
/** the rainy months of a city (1–12): the Gulf islands get theirs Oct–Dec, the rest of the country May–Oct */
export const rainyOn = (cityId, day) => !!cityOf(cityId)?.rainy?.includes(Number(String(day).slice(5, 7)));

/* ---------- bike models (the "room types") ---------- */
/* kw: the power its maker gives on its own site, where one was found (0133) */
const M = (id, name, type, cc, gear, color, tank, note, kw = null) => ({ id, name, type, cc, gear, color, tank, note: t(note), kw });
export const MODELS = Object.fromEntries([
  M('scoopy', 'Honda Scoopy i', 'scooter', 110, 'auto', '#f2b84b', 4.2, 'เบา คล่อง เหมาะกับมือใหม่และขี่ในเมือง'),
  M('click125', 'Honda Click 125i', 'scooter', 125, 'auto', '#e23b3b', 5.5, 'รุ่นยอดนิยม ประหยัดน้ำมัน ใต้เบาะใส่หมวกได้'),
  M('click160', 'Honda Click 160', 'scooter', 160, 'auto', '#2c2f3a', 5.5, 'แรงขึ้น ขึ้นเขาสบาย มี ABS'),
  M('filano', 'Yamaha Grand Filano', 'scooter', 125, 'auto', '#8fb7a8', 4.4, 'เบาะกว้าง นั่งสบาย ทรงเรโทร'),
  M('zoomerx', 'Honda Zoomer-X', 'scooter', 110, 'auto', '#3d6fd9', 4.5, 'ทรงสตรีท ที่วางของด้านหน้า'),
  M('pcx160', 'Honda PCX 160', 'maxi', 160, 'auto', '#f4f4f2', 8.1, 'นั่งสบาย 2 คน ใต้เบาะกว้าง กุญแจรีโมต', 12),
  M('nmax155', 'Yamaha NMAX 155', 'maxi', 155, 'auto', '#3b4a63', 7.1, 'ช่วงล่างนุ่ม เบรก ABS หน้า-หลัง', 11.1),
  M('adv160', 'Honda ADV 160', 'maxi', 160, 'auto', '#b3502c', 8.1, 'ยกสูง ลุยทางขรุขระได้ ชิลด์ปรับระดับ', 12),
  M('xmax300', 'Yamaha XMAX 300', 'maxi', 300, 'auto', '#2f3640', 13, 'ทัวร์ริ่งทางไกล ใต้เบาะใส่หมวกเต็มใบ 2 ใบ', 20.6),
  M('forza350', 'Honda Forza 350', 'maxi', 350, 'auto', '#7a8794', 11.7, 'ชิลด์ไฟฟ้า แรงพอสำหรับทางหลวง', 21.5),
  M('wave110', 'Honda Wave 110i', 'cub', 110, 'semi', '#2e7bd6', 4, 'ประหยัดที่สุด ซ่อมง่ายทุกที่'),
  M('supercub', 'Honda Super Cub', 'cub', 110, 'semi', '#6fae8a', 4, 'คลาสสิกตลอดกาล ถ่ายรูปสวย'),
  M('vespa', 'Vespa Sprint 150', 'classic', 150, 'auto', '#f08a8a', 8, 'ทรงอิตาเลียน สำหรับขี่ชมเมือง'),
  M('xsr155', 'Yamaha XSR 155', 'classic', 155, 'manual', '#c9cdd3', 10, 'นีโอเรโทร 6 เกียร์ คลัตช์มือ', 14.2),
  M('mt03', 'Yamaha MT-03', 'naked', 321, 'manual', '#3c5bd8', 14, '2 สูบ ขี่สนุก', 30.9),
  M('ninja400', 'Kawasaki Ninja 400', 'sport', 399, 'manual', '#56b947', 14, 'สปอร์ตเต็มแฟริ่ง ท่านั่งไม่ก้มมาก', 35),
  M('crf300l', 'Honda CRF300L', 'adventure', 286, 'manual', '#d23a2f', 7.8, 'วิบาก ทางดินทางลูกรัง ขึ้นดอยได้ทุกเส้น', 20.1),
  M('cb500x', 'Honda CB500X', 'adventure', 471, 'manual', '#a63a2e', 17.7, 'ทัวร์ริ่ง 2 สูบ บรรทุกสัมภาระได้เยอะ'),
].map((m) => [m.id, m]));
export const modelOf = (id) => MODELS[id];
/** Add a model the catalog does not have yet (a shop's PMS may rent one): { id, name, type, cc, gear, color, tank, note }. */
export const registerModel = (m) => { MODELS[m.id] = { tank: 5, note: '', color: '#8c8f9b', gear: 'auto', type: 'scooter', cc: 125, ...m }; return MODELS[m.id]; };
export const modelByName = (name) => Object.values(MODELS).find((m) => m.name.toLowerCase() === String(name || '').trim().toLowerCase());
export const specLine = (m) => `${typeLabel(m.type)} · ${m.cc} cc · ${gearLabel(m.gear)}`;
/** Big bikes need the big-bike licence class in Thailand: 400 cc and up, or 35 kW and up. The database works it out the same way
    from what the back office keeps on the model (catalog.bike_models.needs_big_bike_licence, 0133). */
export const bigBike = (m) => !!m.bigLicence || m.cc >= 400 || m.kw >= 35;

/* ---------- the bikes as travellers choose them: five groups, for the search page's filter and the home page ----------
   A model's own type (TYPES) still names it on its card and on the pages for Google. */
export const KINDS = [
  ['small', t('มอเตอร์ไซค์ขนาดเล็ก'), t('ไม่เกิน 125 cc เช่น Scoopy'), 'scoopy'],
  ['mid', t('มอเตอร์ไซค์ขนาดกลาง'), t('126–350 cc เช่น PCX, XMAX'), 'pcx160'],
  ['big', t('บิ๊กไบค์'), t('เครื่องใหญ่ เช่น Ninja, MT'), 'mt03'],
  ['offroad', t('วิบาก & แอดเวนเจอร์'), t('ลุยทางดิน ขึ้นดอย เช่น CRF'), 'crf300l'],
  ['atv', 'ATV', '', ''],
];   // [code, name, what is in it, the model that pictures it]
/** the groups a model is in: one, or two for an adventure bike that needs the big-bike licence. The only place that decides it. */
export function kindsOf(m) {
  if (m.type === 'atv') return ['atv'];
  const big = bigBike(m) || (['naked', 'sport'].includes(m.type) && m.cc >= 250);
  if (m.type === 'adventure') return big ? ['big', 'offroad'] : ['offroad'];
  return [big ? 'big' : m.cc <= 125 ? 'small' : 'mid'];
}
/** ?type= of a link to the search page → groups. Links made before the groups name a type (scooter, maxi…): the group all its models
    share, else every group they are in. A word that is neither gives none. */
export function kindsFromLink(word) {
  const ids = KINDS.map(([id]) => id), out = new Set();
  for (const w of String(word || '').split(',')) {
    if (ids.includes(w)) { out.add(w); continue; }
    const of = Object.values(MODELS).filter((m) => m.type === w).map(kindsOf), shared = ids.filter((id) => of.length && of.every((k) => k.includes(id)));
    (shared.length ? shared : of.flat()).forEach((id) => out.add(id));
  }
  return ids.filter((id) => out.has(id));
}

/* ---------- what a shop offers (the "facilities") ---------- */
export const FACILITIES = {
  delivery: [t('ส่งรถถึงที่พักฟรี'), 'pin'],
  port: [t('รับ-ส่งที่สนามบิน/ท่าเรือ'), 'plane'],
  helmet2: [t('หมวกกันน็อก 2 ใบฟรี'), 'check'],
  nopassport: [t('ไม่ยึดพาสปอร์ต'), 'lock'],
  roadside: [t('ช่วยเหลือฉุกเฉิน 24 ชม.'), 'phone'],
  english: [t('พนักงานพูดภาษาอังกฤษ'), 'globe'],
  card: [t('รับบัตรเครดิต'), 'card'],
  rain: [t('เสื้อกันฝนฟรี'), 'droplet'],
  holder: [t('ที่จับมือถือฟรี'), 'mobile'],
  luggage: [t('รับฝากกระเป๋า'), 'box'],
  newbikes: [t('รถอายุไม่เกิน 2 ปี'), 'sparkle'],
  late: [t('รับ-คืนรถนอกเวลาได้'), 'clock'],
};
export const facLabel = (k) => FACILITIES[k]?.[0] ?? k;
export const facIcon = (k) => FACILITIES[k]?.[1] ?? 'check';

/* ---------- rate plans (the choices in the availability table) ---------- */
export const PLANS = {
  flex: { id: 'flex', name: t('ยืดหยุ่น'), pay: 'shop' },
  full: { id: 'full', name: t('ยืดหยุ่น + ประกันเต็มรูปแบบ'), pay: 'shop' },
  nonref: { id: 'nonref', name: t('ราคาพิเศษ ไม่คืนเงิน'), pay: 'now' },
};
/** full insurance per bike per day in baht, by engine size: the back office sets it (sys.settings insurance.*) */
export const insurancePerDay = (m) => SETTINGS[insuranceKey(m.cc)] / 100;
/** Longer rentals cost less per day. Each shop sets its own tiers (shop.long_stay_discounts, รุ่นรถและราคา on /partner/);
    a shop that set none here uses these, as most shops price it. */
export const DEALS = [{ minDays: 7, pct: 10 }, { minDays: 28, pct: 25 }];
/** the name a tier goes by, the same as the server's (server/routes/partner.js dealLabel) */
export const dealLabel = (n) => (n >= 28 ? t('ดีลรายเดือน') : n >= 7 ? t('ดีลรายสัปดาห์') : t('ดีลเช่าหลายวัน'));
/** the best tier for a number of days → { pct, label, minDays } or null */
export const longStay = (days, deals = DEALS) => {
  const d = [...deals].filter((x) => days >= x.minDays).sort((a, b) => b.minDays - a.minDays)[0];
  return d ? { pct: d.pct, label: dealLabel(d.minDays), minDays: d.minDays } : null;
};

/**
 * The price of one bike of a fleet line on a plan for a number of days, with the shop's long-rental tiers (deals).
 * → { perDay, total, was (the price without any discount, or 0), save, deal }
 */
export function quote(line, planId, days, deals = DEALS) {
  const m = MODELS[line.model];
  const deal = longStay(days, deals);
  let perDay = line.price * (1 - (deal?.pct || 0) / 100);
  perDay *= 1 - (line.planPct?.[planId] ?? (planId === 'nonref' ? 10 : 0)) / 100;   // the shop's own plan discount (shop.rate_plans); 10% in the demo
  if (planId === 'full') perDay += insurancePerDay(m);
  const step = SETTINGS['pricing.round_to'] / 100;   // ฿5 by default (ค่าตั้งค่ากลาง 0066), as the server rounds
  const discounted = (deal?.pct || 0) > 0 || (line.planPct?.[planId] ?? (planId === 'nonref' ? 10 : 0)) > 0;
  /* with a discount the whole rental is rounded once, so a 10% deal is 10% (QA-03, server/lib/pricing.js quote) */
  const total = discounted ? Math.round((perDay * days) / step) * step : Math.round(perDay / step) * step * days;
  perDay = Math.round(total / days);
  const full = (line.price + (planId === 'full' ? insurancePerDay(m) : 0)) * days;
  return { perDay, total, was: full > total ? full : 0, save: Math.max(0, full - total), deal };
}

/* ---------- shops ---------- */
const S = (id, name, en, city, area, km, score, reviews, since, hours, flags, fac, deposit, cancelHours, fleet, desc) => ({
  id, name: pickName(name, en), nameTh: name, en, city, area: t(area), areaTh: area, km, score, reviews, since, open: hours[0], close: hours[1],
  recommended: flags.includes('p'), isNew: flags.includes('n'), plans: flags.includes('x') ? ['flex', 'full'] : ['flex', 'full', 'nonref'],
  facilities: fac, deposit, cancelHours, desc: t(desc),
  fleet: fleet.map(([model, units, price]) => ({ model, units, price })),
});
export const SHOPS = [
  S('nimman-wheels', 'นิมมาน วีลส์', 'Nimman Wheels', 'cnx', 'นิมมานเหมินท์', 2.4, 9.2, 486, 2017, ['08:00', '20:00'], 'p', ['delivery', 'helmet2', 'nopassport', 'roadside', 'english', 'card', 'holder', 'newbikes'], 2000, 24,
    [['scoopy', 6, 220], ['click125', 8, 250], ['click160', 5, 300], ['pcx160', 6, 420], ['adv160', 4, 480], ['xmax300', 2, 900]],
    'ร้านเช่ารถย่านนิมมาน รถใหม่ทุกคัน เปลี่ยนน้ำมันเครื่องทุก 2,000 กม. มีแผนที่เส้นทางดอยสุเทพและสะเมิงลูปแจกฟรี พนักงานอธิบายการใช้รถก่อนออกทุกครั้ง'),
  S('oldcity-riders', 'โอลด์ซิตี้ ไรเดอร์ส', 'Old City Riders', 'cnx', 'เมืองเก่า', 0.4, 8.7, 312, 2015, ['08:30', '19:00'], '', ['helmet2', 'english', 'rain', 'luggage'], 1000, 24,
    [['wave110', 5, 150], ['scoopy', 7, 200], ['click125', 6, 230], ['filano', 3, 260], ['supercub', 2, 280]],
    'อยู่ในคูเมืองใกล้ประตูท่าแพ เดินจากเกสต์เฮาส์ได้ ราคาเป็นมิตร รับฝากกระเป๋าฟรีระหว่างเช่า เหมาะกับคนที่อยากขี่เที่ยววัดและคาเฟ่ในเมือง'),
  S('doi-bigbike', 'ดอย บิ๊กไบค์', 'Doi Big Bike', 'cnx', 'ช้างคลาน', 1.6, 9.0, 158, 2019, ['09:00', '18:00'], 'x', ['roadside', 'english', 'card', 'luggage', 'newbikes'], 10000, 48,
    [['crf300l', 4, 950], ['cb500x', 3, 1500], ['mt03', 2, 1100], ['xsr155', 3, 600], ['forza350', 2, 1000]],
    'เฉพาะทางบิ๊กไบค์และรถทัวร์ริ่ง สำหรับเส้นทางแม่ฮ่องสอนลูป มีกล่องข้าง ที่ยึดมือถือ และชุดปะยางให้ยืม ต้องมีใบขับขี่ที่ตรงกับขนาดรถ'),
  S('pai-easy-ride', 'ปาย อีซี่ไรด์', 'Pai Easy Ride', 'pai', 'ถนนคนเดิน', 0.2, 8.4, 221, 2018, ['08:00', '19:00'], '', ['helmet2', 'english', 'rain', 'nopassport'], 1000, 24,
    [['scoopy', 10, 180], ['click125', 8, 200], ['wave110', 6, 140], ['zoomerx', 3, 220]],
    'ติดถนนคนเดินปาย รับรถแล้วออกไปปายแคนยอนหรือสะพานประวัติศาสตร์ได้เลย มีสอนขี่เบื้องต้นสำหรับคนที่ไม่ได้ขี่นาน'),
  S('maehee-moto', 'แม่ฮี้ โมโต', 'Mae Hee Moto', 'pai', 'แม่ฮี้', 1.8, 9.1, 74, 2022, ['08:30', '18:30'], 'n', ['delivery', 'helmet2', 'nopassport', 'newbikes', 'holder'], 1500, 24,
    [['click160', 4, 280], ['adv160', 3, 450], ['crf300l', 2, 900], ['pcx160', 3, 400]],
    'ร้านเล็กที่ดูแลรถเองทุกคัน ส่งรถถึงรีสอร์ตในตัวอำเภอปายฟรี รถยกสูงเหมาะกับทางขึ้นจุดชมวิวหยุนไหล'),
  S('patong-moto-hub', 'ป่าตอง โมโต ฮับ', 'Patong Moto Hub', 'hkt', 'ป่าตอง', 0.5, 8.1, 934, 2014, ['08:00', '22:00'], '', ['english', 'card', 'late', 'roadside', 'helmet2'], 3000, 24,
    [['click125', 14, 250], ['pcx160', 10, 400], ['nmax155', 8, 400], ['xmax300', 4, 900], ['ninja400', 2, 1300], ['filano', 5, 280]],
    'ร้านใหญ่กลางป่าตอง เปิดถึงสี่ทุ่ม รถเยอะเลือกได้หลายรุ่น มีทีมช่วยเหลือบนถนนทั่วเกาะภูเก็ต'),
  S('kata-surf-bikes', 'กะตะ เซิร์ฟ ไบค์', 'Kata Surf Bikes', 'hkt', 'กะตะ', 6.8, 9.1, 276, 2019, ['08:30', '19:30'], 'p', ['delivery', 'port', 'helmet2', 'nopassport', 'english', 'rain', 'holder', 'newbikes'], 2000, 24,
    [['scoopy', 5, 230], ['click160', 6, 300], ['pcx160', 5, 420], ['adv160', 4, 480], ['vespa', 2, 700]],
    'ใกล้หาดกะตะ มีแร็กเซิร์ฟบอร์ดติดรถให้ฟรี ส่งรถถึงโรงแรมย่านกะตะ กะรน ราไวย์ และรับที่สนามบินภูเก็ตได้ (มีค่าบริการ)'),
  S('rawai-roadsters', 'ราไวย์ โรดสเตอร์', 'Rawai Roadsters', 'hkt', 'ราไวย์', 11.5, 8.8, 143, 2020, ['09:00', '18:00'], 'x', ['english', 'card', 'luggage', 'roadside'], 8000, 48,
    [['xsr155', 3, 650], ['mt03', 3, 1200], ['cb500x', 2, 1600], ['forza350', 3, 1100], ['nmax155', 4, 380]],
    'สำหรับคนอยู่ยาวทางใต้ของเกาะ มีรถเกียร์และบิ๊กสกู๊ตเตอร์ เช่ารายเดือนได้ราคาพิเศษ'),
  S('aonang-scooter', 'อ่าวนาง สกู๊ตเตอร์', 'Ao Nang Scooter', 'kbi', 'อ่าวนาง', 0.6, 8.6, 198, 2017, ['08:00', '20:00'], '', ['delivery', 'helmet2', 'english', 'rain', 'port'], 2000, 24,
    [['click125', 9, 230], ['scoopy', 6, 200], ['pcx160', 5, 400], ['nmax155', 4, 390], ['adv160', 2, 470]],
    'เดิน 5 นาทีจากหาดอ่าวนาง ส่งรถถึงที่พักในอ่าวนางและคลองม่วงฟรี มีเส้นทางแนะนำไปทับแขกและสระมรกต'),
  S('chaweng-ride', 'เฉวง ไรด์', 'Chaweng Ride', 'usm', 'เฉวง', 0.7, 8.3, 541, 2013, ['08:00', '21:00'], '', ['english', 'card', 'late', 'helmet2', 'port'], 3000, 24,
    [['click125', 12, 250], ['filano', 4, 270], ['pcx160', 8, 420], ['nmax155', 6, 400], ['xmax300', 3, 950]],
    'ร้านเก่าแก่ย่านเฉวง รับที่สนามบินสมุยและท่าเรือนาทอนได้ เปิดถึงสามทุ่ม'),
  S('lamai-two-wheels', 'ละไม ทูวีลส์', 'Lamai Two Wheels', 'usm', 'ละไม', 9.4, 9.3, 187, 2020, ['08:30', '19:00'], 'p', ['delivery', 'helmet2', 'nopassport', 'roadside', 'english', 'holder', 'newbikes', 'rain'], 1500, 24,
    [['scoopy', 4, 220], ['click160', 6, 290], ['pcx160', 5, 410], ['adv160', 4, 470], ['vespa', 2, 680]],
    'คะแนนรีวิวสูงสุดบนเกาะสมุย เจ้าของดูแลเอง ถ่ายรูปสภาพรถร่วมกับลูกค้าก่อนรับทุกครั้ง ไม่มีการเรียกเก็บค่ารอยขีดข่วนเดิม'),
  S('maehaad-bikes', 'แม่หาด ไบค์ส', 'Mae Haad Bikes', 'kto', 'แม่หาด', 0.3, 8.9, 164, 2020, ['08:00', '19:00'], '', ['helmet2', 'nopassport', 'english', 'port', 'roadside'], 2000, 24,
    [['scoopy', 8, 220], ['click125', 8, 250], ['click160', 4, 300], ['adv160', 3, 500]],
    'ลงเรือแล้วเดิน 3 นาทีถึงร้าน ถนนบนเกาะเต่าชันและแคบ ร้านจะแนะนำเส้นทางที่เหมาะกับประสบการณ์ของคุณ'),
  S('sairee-moto', 'ทรายรี มอเตอร์', 'Sairee Motor', 'kto', 'หาดทรายรี', 1.9, 8.5, 88, 2022, ['08:30', '18:30'], 'n', ['delivery', 'helmet2', 'rain', 'english'], 2000, 24,
    [['scoopy', 6, 200], ['click125', 6, 230], ['zoomerx', 3, 240]],
    'ร้านใหม่ที่หาดทรายรี ส่งรถถึงรีสอร์ตฟรี เหมาะกับการขี่ระหว่างหาดและร้านดำน้ำ'),
  S('ari-urban-moto', 'อารีย์ เออร์เบิน โมโต', 'Ari Urban Moto', 'bkk', 'อารีย์', 1.7, 9.0, 229, 2019, ['09:00', '20:00'], 'p', ['card', 'english', 'roadside', 'holder', 'newbikes', 'helmet2'], 3000, 24,
    [['filano', 5, 300], ['pcx160', 6, 450], ['vespa', 4, 750], ['xsr155', 3, 700], ['forza350', 2, 1200]],
    'ใกล้ BTS อารีย์ สำหรับคนที่อยากขี่ในเมืองแบบมีสไตล์ มีกล่องท้ายและที่จับมือถือทุกคัน'),
  S('sukhumvit-scoot', 'สุขุมวิท สกู๊ต', 'Sukhumvit Scoot', 'bkk', 'สุขุมวิท', 5.2, 7.9, 402, 2016, ['08:00', '21:00'], '', ['card', 'english', 'late'], 5000, 24,
    [['click125', 10, 280], ['pcx160', 8, 430], ['nmax155', 6, 420], ['xmax300', 3, 1000]],
    'ร้านใหญ่ย่านสุขุมวิท เปิดถึงสามทุ่ม มีรถเช่ารายเดือนสำหรับคนทำงาน'),
  S('jomtien-wheels', 'จอมเทียน วีลส์', 'Jomtien Wheels', 'pty', 'จอมเทียน', 3.8, 8.5, 176, 2018, ['08:30', '20:00'], '', ['delivery', 'helmet2', 'english', 'card', 'rain'], 2000, 24,
    [['click125', 8, 230], ['filano', 4, 260], ['pcx160', 6, 400], ['nmax155', 5, 390], ['forza350', 2, 1050]],
    'หน้าหาดจอมเทียน ส่งรถถึงคอนโดและโรงแรมในพัทยาใต้ฟรี ราคารายสัปดาห์และรายเดือนคุ้มเป็นพิเศษ'),
];
/* where each shop is ([lat, lng], approximate: the shops are made up, the neighbourhoods are real).
   The distance from the city's centre point is worked out from these, so the map and the "กม." on the cards agree. */
const AT = {
  'nimman-wheels': [18.7997, 98.9678],
  'oldcity-riders': [18.788, 98.9895],
  'doi-bigbike': [18.779, 99.0005],
  'pai-easy-ride': [19.3586, 98.4418],
  'maehee-moto': [19.345, 98.448],
  'patong-moto-hub': [7.8925, 98.299],
  'kata-surf-bikes': [7.8205, 98.2985],
  'rawai-roadsters': [7.779, 98.325],
  'aonang-scooter': [8.0345, 98.8285],
  'chaweng-ride': [9.529, 100.057],
  'lamai-two-wheels': [9.469, 100.045],
  'maehaad-bikes': [10.0875, 99.8262],
  'sairee-moto': [10.101, 99.828],
  'ari-urban-moto': [13.7797, 100.5446],
  'sukhumvit-scoot': [13.737, 100.56],
  'jomtien-wheels': [12.9, 100.872],
};
export const kmBetween = ([la1, ln1], [la2, ln2]) => {
  const r = Math.PI / 180, a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((ln2 - ln1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
};
/* shops that buy sponsored places in the search results (shown with an "โฆษณา" label) */
const SPONSORED = ['patong-moto-hub', 'sukhumvit-scoot', 'chaweng-ride', 'oldcity-riders', 'jomtien-wheels', 'pai-easy-ride', 'sairee-moto'];
/* shops registered for VAT: their prices say "รวม VAT แล้ว", the others' "ราคาสุทธิ" */
const VAT_SHOPS = ['nimman-wheels', 'doi-bigbike', 'patong-moto-hub', 'sukhumvit-scoot', 'jomtien-wheels'];
SHOPS.forEach((s) => { s.ads = SPONSORED.includes(s.id); s.vat = VAT_SHOPS.includes(s.id); s.at = AT[s.id]; s.km = Math.max(0.1, +kmBetween(cityOf(s.city).at, s.at).toFixed(1)); });
export const shopOf = (id) => SHOPS.find((s) => s.id === id);

/* ---------- photos: a drawn shop front, then the fleet (SVG data URIs, so the demo runs offline) ---------- */
const TONES = ['#0b6e6a', '#d9622b', '#3a5bd9', '#b23a6f', '#2f7d4f', '#7a4fd1'];
const SKY = { hills: ['#bfe3ff', '#eef8ff', '#8fc49a'], beach: ['#8fd3ff', '#e2f6ff', '#f3e2b3'], city: ['#ffc9a8', '#fff0de', '#b9a9b8'] };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const mini = (x, c) => `<g transform="translate(${x} 232)"><circle cx="10" cy="22" r="9" fill="none" stroke="#2a2d36" stroke-width="4"/><circle cx="58" cy="22" r="9" fill="none" stroke="#2a2d36" stroke-width="4"/><path d="M10 22l10-18h16l8 10h14" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M40 4h12" stroke="#2a2d36" stroke-width="4" stroke-linecap="round"/></g>`;
export function shopFront(shop) {
  const tone = TONES[hash(shop.id) % TONES.length];
  const [a, b, g] = SKY[cityOf(shop.city).scene];
  const stripes = Array.from({ length: 8 }, (_, i) => `<rect x="${60 + i * 35}" y="96" width="35" height="26" fill="${i % 2 ? '#fff' : tone}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="800" height="600">
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#s)"/><circle cx="330" cy="54" r="24" fill="#fff6c9"/>
    <rect y="252" width="400" height="48" fill="${g}"/><rect y="262" width="400" height="38" fill="#5d6470"/>
    <rect x="50" y="62" width="300" height="200" rx="6" fill="#fbf8f3"/><rect x="50" y="62" width="300" height="36" rx="6" fill="${tone}"/>
    <text x="200" y="87" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="19" font-weight="700" fill="#fff">${shop.en}</text>
    ${stripes}<path d="M60 122h280l-8 10H68z" fill="#000" fill-opacity=".12"/>
    <rect x="76" y="144" width="110" height="78" rx="4" fill="#cfe8f2"/><path d="M76 144l110 78M131 144v78" stroke="#fff" stroke-opacity=".7" stroke-width="2"/>
    <rect x="214" y="144" width="56" height="118" rx="3" fill="${tone}" fill-opacity=".85"/><circle cx="260" cy="206" r="3" fill="#fff"/>
    <rect x="288" y="150" width="46" height="60" rx="4" fill="#fff" stroke="${tone}" stroke-width="2"/><text x="311" y="176" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="11" font-weight="700" fill="${tone}">RENT</text><text x="311" y="194" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="9" fill="#555">${shop.open}–${shop.close}</text>
    ${mini(66, '#e23b3b')}${mini(150, tone)}${mini(290, '#f2b84b')}
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
/* Real photos when there are some (src/data/photos.js), the drawn ones above and in art.js otherwise.
   Shops are made up, so no shop has a photo of its own front: a shop shows the place it is in and the bikes it rents. */
const drawn = (m, shop, v = 0) => bikePhoto({ type: m.type, color: m.color, scene: shop ? cityOf(shop.city).scene : 'city', hue: hash(m.id) % 4 }, v);
/* A model's photos: what the back office set for it (m.photos from GET /api/models: catalog.bike_model_photos, each
   with its address in url) on the real backend, even when that is none; the files the site ships with otherwise. */
const shotsOf = (m) => m.photos || modelShots(m.id);
const shotSrc = (p) => p.url || photoSrc(p);
/** The v-th photo of a model as one shop shows it (two shops with the same model start from different photos). */
export function modelShot(m, shop, v = 0) { const s = shotsOf(m); return s.length ? s[(hash(shop?.id || '') + v) % s.length] : null; }
export const modelPhoto = (m, shop, v = 0) => { const s = modelShot(m, shop, v); return s ? shotSrc(s) : drawn(m, shop, v); };
export const modelPhotos = (m, shop, n = 3) => { const k = shotsOf(m).length; return Array.from({ length: k || n }, (_, v) => modelPhoto(m, shop, v)); };
/** A photo of a destination (i picks among them). null when there is none. */
export const placeShot = (cityId, i = 0) => { const s = placeShots(cityId); return s.length ? s[i % s.length] : null; };
export const placePhoto = (cityId, i = 0) => { const c = cityOf(cityId); if (c?.photo && !i) return c.photo; const s = placeShot(cityId, i); return s ? photoSrc(s) : c?.photo || null; };   // the back office's photo first (catalog.city_photos)
const coverShot = (shop) => placeShot(shop.city, SHOPS.filter((x) => x.city === shop.city).findIndex((x) => x.id === shop.id));
/** A shop's cover picture: the place it is in (each shop of a town gets a different view). */
export const shopCover = (shop) => { if (shop.cover) return shop.cover; const s = coverShot(shop); return s ? photoSrc(s) : shopFront(shop); };   // the shop's own first photo (partner › รูปร้าน) when it has one
/** A shop's gallery: the place, then every photo of each model it rents. [{ src, caption }] with the photographer in the caption. */
export function shopPhotos(shop) {
  if (shop.photos?.length) return shop.photos.map((p) => ({ src: p.src, caption: [p.caption, p.author].filter(Boolean).join(' · ') || shop.name }));   // what the shop uploaded
  const cover = coverShot(shop), city = cityOf(shop.city);
  const out = [cover ? { src: photoSrc(cover), caption: `${shop.area}, ${city.name} · ${photoCredit(cover)}` } : { src: shopFront(shop), caption: `หน้า${withShopWord(shop.name, ' ')}` }];
  const lines = shop.fleet.map((l) => MODELS[l.model]);
  for (let v = 0; v < 2; v++) for (const m of lines) {
    const s = shotsOf(m);
    if (s.length) { if (v < s.length) { const p = modelShot(m, shop, v); out.push({ src: shotSrc(p), caption: p.author ? `${m.name} · ${photoCredit(p)}` : m.name }); } }   // the team's own photo has no photographer to name
    else if (!v) out.push({ src: drawn(m, shop, 0), caption: m.name });
  }
  return out;
}

/* ---------- availability ---------- */
/** How many bikes of a fleet line are already out on a day (sample data: the same answer every time).
    Each model has a busy level per week (0–75% of its bikes, a little more at weekends), plus one more rental on some days. */
export function outOn(shop, line, date) {
  const d = day(date), week = Math.floor(d.getTime() / (7 * 864e5));
  const level = (hash(`${shop.id}|${line.model}|w${week}`) % 1000) / 1000;
  const extra = (hash(`${shop.id}|${line.model}|${date}`) % 1000) / 1000 > 0.92 ? 1 : 0;
  const weekend = [0, 5, 6].includes(d.getDay()) ? 0.08 : 0;
  return Math.min(line.units, Math.floor((level * 0.75 + weekend) * line.units) + extra);
}
/** Bikes of this line free for every day of the rental, before bookings made in this app. */
export const freeUnits = (shop, line, days) => Math.max(0, line.units - Math.max(0, ...days.map((d) => outOn(shop, line, d))));

/* ---------- reviews (scores out of 10, like the big booking sites) ---------- */
export const scoreWord = (s) => t(s >= 9 ? 'ยอดเยี่ยม' : s >= 8.5 ? 'ดีเลิศ' : s >= 8 ? 'ดีมาก' : s >= 7 ? 'ดี' : 'น่าพอใจ');
const ASPECTS = [['bike', 'สภาพรถ'], ['clean', 'ความสะอาด'], ['staff', 'การบริการ'], ['value', 'ความคุ้มค่า'], ['handover', 'การรับ-คืนรถ']];
export function aspectsOf(shop) {
  return ASPECTS.map(([id, label], i) => {
    const wobble = ((hash(shop.id + id) % 9) - 4) / 10;
    return { id, label: t(label), score: Math.max(6, Math.min(10, +(shop.score + wobble + (i === 3 && shop.km > 5 ? 0.2 : 0)).toFixed(1))) };
  });
}
const WHO = [['Anna K.', 'เยอรมนี', 'rose'], ['ภูมิ ส.', 'ไทย', 'sky'], ['Leon M.', 'ฝรั่งเศส', 'teal'], ['แพรวา ท.', 'ไทย', 'amber'], ['Kenji T.', 'ญี่ปุ่น', 'indigo'], ['มายด์ ช.', 'ไทย', 'green'], ['Sophie L.', 'สหราชอาณาจักร', 'violet'], ['ต้น อ.', 'ไทย', 'slate'], ['Mateo R.', 'สเปน', 'amber'], ['หลิน ว.', 'จีน', 'rose']];
const GOOD = [
  'รถใหม่มาก เบรกดี ยางดี พนักงานถ่ายรูปสภาพรถให้ดูก่อนรับ ไม่มีปัญหาตอนคืนเลย',
  'จองผ่านแอปแล้วไปถึงรถพร้อมเลย ใช้เวลารับรถไม่ถึง 10 นาที',
  'ราคาตรงกับที่จอง ไม่มีค่าใช้จ่ายแอบแฝง ได้หมวกกันน็อกสะอาด 2 ใบ',
  'ส่งรถถึงที่พักตรงเวลา ตอนคืนก็มารับเอง สะดวกมาก',
  'ขี่ขึ้นเขาสบาย น้ำมันเต็มถังตอนรับ แนะนำเส้นทางให้ด้วย',
  'ยกเลิกวันแรกเพราะฝนตก ร้านเลื่อนวันให้โดยไม่คิดเงินเพิ่ม',
  'ไม่ยึดพาสปอร์ต ใช้สำเนากับมัดจำเงินสด ได้คืนครบตอนคืนรถ',
];
const MEH = [
  'รถโอเค แต่หมวกกันน็อกค่อนข้างเก่า ขอเปลี่ยนแล้วได้ใบใหม่',
  'ช่วงเช้าคนเยอะ รอรับรถประมาณ 20 นาที',
  'ร้านหายากนิดหน่อย ควรปักหมุดให้ชัดกว่านี้',
  'รถมีรอยขีดข่วนเดิมหลายจุด แต่ร้านจดไว้ให้ครบ',
];
export function reviewsOf(shop, n = 8) {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const h = hash(shop.id + i), who = WHO[h % WHO.length];
    const low = h % 10 >= Math.round(shop.score);
    const score = low ? 6 + (h % 3) : Math.min(10, Math.round(shop.score) + (h % 2));
    const line = shop.fleet[h % shop.fleet.length];
    return {
      id: `${shop.id}-r${i}`, name: who[0], from: t(who[1]), tone: who[2], score,
      date: iso(addDays(now, -(4 + i * 9 + (h % 5)))), model: MODELS[line.model].name, days: 2 + (h % 6),
      text: t(low ? MEH[h % MEH.length] : GOOD[h % GOOD.length]),
    };
  });
}

/* ---------- add-ons offered at checkout ---------- */
/** The shop's own add-ons from the API (shop.addons, 0056: names, price, per day or per rental, free from n days, a note)
    once the search or the shop page has loaded them; before that, the sample list below. Prices in baht. */
export function addonsOf(shop) {
  if (shop.addonList) return shop.addonList.map((a) => ({ id: a.code, label: pickName(a.nameTh, a.nameEn), price: Math.round(Number(a.price) / 100),
    per: a.chargePer === 'day' ? 'day' : 'once', freeFrom: a.freeFromDays || null, note: pickName(a.noteTh, a.noteEn) || '' }));
  const free = (k) => shop.facilities.includes(k);
  return [
    { id: 'helmet2', label: t('หมวกกันน็อกใบที่ 2'), price: free('helmet2') ? 0 : 20, per: 'day' },
    { id: 'holder', label: t('ที่จับมือถือ + ช่องชาร์จ USB'), price: free('holder') ? 0 : 20, per: 'day' },
    { id: 'rain', label: t('เสื้อกันฝน 2 ชุด'), price: free('rain') ? 0 : 40, per: 'once' },
    { id: 'box', label: t('กล่องท้าย 30 ลิตร'), price: 50, per: 'day' },
    { id: 'delivery', label: t('ส่งรถถึงที่พักและรับคืน'), price: free('delivery') ? 0 : 200, per: 'once' },
  ];
}
/** One add-on over n days: per day or once, nothing from its free-from day count on (the server's addonAmount) */
export const addonTotal = (a, n) => (a.freeFrom && n >= a.freeFrom ? 0 : a.per === 'day' ? a.price * n : a.price);
/** The small line under an add-on: its note (where delivery goes) and when it is free */
export const addonSub = (a) => [a.note, a.freeFrom && a.price ? t('ฟรีเมื่อเช่า {n} วันขึ้นไป', { n: a.freeFrom }) : ''].filter(Boolean).join(' · ');

/* ---------- when a shop hands bikes over (0056: shop.opening_hours, shop.closures, server/lib/hours.js) ---------- */
const isoDay = (d) => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return n === 0 ? 7 : n; };
export const WEEKDAYS = () => [t('จันทร์'), t('อังคาร'), t('พุธ'), t('พฤหัสบดี'), t('ศุกร์'), t('เสาร์'), t('อาทิตย์')];
/** Why the shop cannot hand over or take back a bike on day d at time t: null when it can (server: closedAt) */
export function closedAt(shop, d, time) {
  if (!shop.week) return null;
  const c = (shop.closures || []).find((x) => d >= x.from && d <= x.to);
  if (c) return { code: 'shop_closed', day: d, reason: c.reason };
  const w = shop.week[isoDay(d) - 1];
  if (!w?.open) return { code: 'shop_closed', day: d, reason: null };
  if (time && (time < w.from || time > w.to)) return { code: 'outside_hours', day: d, open: w.from, close: w.to };
  return null;
}
/** The pick-up or the return of a search the shop cannot do (at: 'pick' | 'drop'), or null */
export function closedFor(shop, s) {
  const a = closedAt(shop, s.from, s.pick); if (a) return { ...a, at: 'pick' };
  const b = closedAt(shop, s.to, s.drop); return b ? { ...b, at: 'drop' } : null;
}
/** "08:00–20:00 · ปิดพุธ": the shop's hours in a line (the shop's open/close before the API has answered) */
export function hoursLine(shop) {
  if (!shop.week) return t('เปิด {open}–{close} น.', { open: shop.open, close: shop.close });
  const open = shop.week.filter((d) => d.open), shut = shop.week.filter((d) => !d.open).map((d) => WEEKDAYS()[d.weekday - 1]);
  const from = open.map((d) => d.from).sort()[0], to = open.map((d) => d.to).sort().at(-1);
  const same = open.every((d) => d.from === from && d.to === to);
  return [t('เปิด {open}–{close} น.', { open: from, close: to }) + (same ? '' : ` ${t('(บางวันต่างกัน)')}`), shut.length ? t('ปิดทุก{days}', { days: shut.join(' ') }) : ''].filter(Boolean).join(' · ');
}

/* ---------- on the real backend: the catalog and the shops from the API, not the samples above ----------
   With the API (src/remote.js REMOTE) every list the pages read is rebuilt here, in place, before any page draws:
   destinations (/api/cities, back office › ข้อมูลกลาง), bike types, models and services (/api/models), and the shops
   (/api/shops: what each shop set on its own pages). The samples above stay for the demo without a server and the seed. */
const num = (x) => (x == null ? null : Number(x));
const SCENE_OF = (c) => (c.isIsland ? 'beach' : 'city');
/** a destination from GET /api/cities (keeps the drawing scene, rainy months and blurb of a sample city of the same code
    until the catalog has them: docs/DATA-SOURCE-AUDIT.md, phase 3) */
const liveCity = (c, prev) => ({
  id: c.code, slug: c.slug, th: c.nameTh, en: c.nameEn, zh: c.nameZh || '', name: pickName(c.nameTh, c.nameEn),
  at: [num(c.lat), num(c.lng)], centre: pickName(c.centreNameTh, c.centreNameEn), island: !!c.isIsland,
  scene: prev?.scene || SCENE_OF(c), rainy: prev?.rainy || [], blurb: prev?.blurb || '',
  shops: c.shops ?? 0, fromPrice: c.fromPricePerDay == null ? null : Number(c.fromPricePerDay) / 100, photo: c.photo || null,
});
const COLORS = ['#e23b3b', '#3d6fd9', '#2c2f3a', '#8fb7a8', '#f2b84b', '#b3502c', '#6fae8a', '#7a8794'];
/** a bike model from GET /api/models (or from a shop's line when the catalog no longer lists it) */
const liveModel = (m, prev) => ({
  id: m.code ?? m.model, name: m.name ?? m.modelName, type: m.type, cc: m.engineCc, gear: m.gear,
  tank: m.tankLitres == null ? null : Number(m.tankLitres), seats: m.seats ?? null, bigLicence: !!m.needsBigBikeLicence, note: m.descriptionTh ? t(m.descriptionTh) : '',
  color: prev?.color || COLORS[hash(m.code ?? m.model) % COLORS.length],   // only for the drawn picture when there is no photo
  /* its photos as the back office keeps them (0077); a model that only a shop's line names has that line's one photo */
  photos: Array.isArray(m.photos) ? m.photos.map((p) => ({ url: p.src, author: p.author || '', license: p.licence || '' }))
    : m.photo ? [{ url: m.photo, author: '', license: '' }] : prev?.photos,
});
const FREE_ADDON = ['delivery', 'helmet2', 'rain', 'holder'];   // services that read "free …": true only while the shop gives that add-on away
const PLAN_ORDER = ['flex', 'full', 'nonref'];
/**
 * A shop as the pages use it, from what the API says of it (GET /api/shops, /api/search, /api/shops/:slug, /partner/...).
 * Only the fields the answer has are set, so a later, smaller answer (a score after a review) updates without wiping.
 */
export function liveShop(x, shop = {}) {
  const set = (k, v) => { if (v !== undefined) shop[k] = v; };
  set('id', x.slug); set('uuid', x.id && x.slug ? x.id : undefined);
  if (x.nameTh !== undefined) { shop.nameTh = x.nameTh; shop.en = x.nameEn || x.nameTh; shop.name = pickName(x.nameTh, x.nameEn); }
  set('city', x.city);
  set('address', x.address);
  if (x.areaName !== undefined) { shop.areaTh = x.areaName; shop.area = t(x.areaName); }
  if (x.km !== undefined) shop.km = num(x.km);
  if (x.lat != null) shop.at = [num(x.lat), num(x.lng)];
  if (x.reviewCount !== undefined) { shop.reviews = x.reviewCount ?? 0; shop.score = x.reviewScore == null ? 0 : Number(x.reviewScore); }
  if (x.openTime !== undefined) { shop.open = String(x.openTime).slice(0, 5); shop.close = String(x.closeTime).slice(0, 5); }
  if (x.isRecommended !== undefined) shop.recommended = !!x.isRecommended;   // the badge from its work (0102), as the server says it
  if (x.isPlus !== undefined) shop.plus = !!x.isPlus;   // ร้านแนะนำพลัส (0103): pays for a better place, and the badge says so
  if (x.isNew !== undefined) shop.isNew = !!x.isNew;
  if (x.vatRegistered !== undefined) shop.vat = !!x.vatRegistered;   // registered for VAT, checked by the team (0081): the words beside its prices
  if (x.depositPerBike !== undefined) shop.deposit = Number(x.depositPerBike) / 100;
  if (x.cancelNoticeHours != null) { shop.cancelHours = x.cancelNoticeHours; shop.cancelFeeDays = x.cancelFeeDays; }
  if (x.cover !== undefined) shop.cover = x.cover || null;
  if (x.listedAt !== undefined) { shop.since = x.listedAt ? Number(thaiDay(x.listedAt).slice(0, 4)) : null; }
  if (x.establishedYear !== undefined) shop.founded = x.establishedYear || null;
  if (x.descriptionTh !== undefined) shop.desc = pickName(x.descriptionTh || '', x.descriptionEn || '');
  if (x.rules !== undefined) shop.rules = x.rules || null;   // กฎของร้าน (0064) · null: the defaults (rules.js)
  if (x.deals !== undefined) shop.deals = (x.deals || []).map((d) => ({ minDays: d.minDays, pct: Number(d.pct) }));
  if (x.hours) { shop.week = x.hours; shop.closures = x.closures || []; }
  if (Array.isArray(x.facilities)) {
    shop.facilities = x.facilities.map((f) => (typeof f === 'string' ? f : f.code));
    if (x.facilities.some((f) => typeof f === 'object')) shop.facNotes = Object.fromEntries(x.facilities.filter((f) => f.note).map((f) => [f.code, f.note]));
  }
  if (x.addons) shop.addonList = x.addons;
  if (shop.addonList && shop.facilities) {
    const free = new Set(shop.addonList.filter((a) => !Number(a.price)).map((a) => a.code));
    shop.facilities = shop.facilities.filter((k) => !FREE_ADDON.includes(k) || free.has(k));
  }
  if (Array.isArray(x.lines)) {
    for (const l of x.lines) if (!MODELS[l.model]) MODELS[l.model] = liveModel(l);
    const was = new Map((shop.fleet || []).map((l) => [l.model, l]));
    /* oneDay: what one bike costs for one day with the booking fee, as the server worked it out (page-words.js cheapest);
       weekPerDay: a week's price a day, only from GET /api/shops, so a later answer without it keeps it */
    shop.fleet = x.lines.map((l) => ({ model: l.model, units: l.units, price: Number(l.basePricePerDay) / 100,
      ...(l.oneDay !== undefined ? { oneDay: l.oneDay && l.oneDay.payTotal / 100 } : {}), weekPerDay: l.weekPerDay !== undefined ? num(l.weekPerDay) / 100 : was.get(l.model)?.weekPerDay,
      ...(l.plans && { planPct: Object.fromEntries(l.plans.map((p) => [p.code, Number(p.discountPct) || 0])) }) }));
    const codes = new Set(x.lines.flatMap((l) => (l.plans || []).map((p) => p.code)));
    if (codes.size) shop.plans = PLAN_ORDER.filter((c) => codes.has(c)).concat([...codes].filter((c) => !PLAN_ORDER.includes(c)));
    const off = x.lines.flatMap((l) => l.plans || []).find((p) => p.code === 'nonref');
    shop.nonrefPct = off ? Number(off.discountPct) : null;
  }
  shop.fleet ||= []; shop.facilities ||= []; shop.plans ||= ['flex']; shop.deals ||= []; shop.desc ??= '';
  shop.score ??= 0; shop.reviews ??= 0;
  return shop;
}
/** add or update a shop from the API (the list keeps one object per shop, so pages holding it see the change) */
export const putShop = (x) => { if (!x?.slug) return null; const s = shopOf(x.slug); if (s) return liveShop(x, s); const n = liveShop(x); SHOPS.push(n); return n; };

async function loadLive() {
  const get = (path) => api(path).catch((e) => { console.warn(`catalog ${path}:`, e.code || e); return null; });
  const [cities, models, shops] = await Promise.all([get('/cities'), get('/models'), get('/shops')]);
  if (cities) { const old = new Map(CITIES.map((c) => [c.id, c])); CITIES.splice(0, CITIES.length, ...cities.cities.map((c) => liveCity(c, old.get(c.code)))); }
  if (models) {
    TYPES.splice(0, TYPES.length, ...models.types.map((x) => [x.code, pickName(x.nameTh, x.nameEn), x.icon || 'moto']));
    const old = { ...MODELS }; for (const k of Object.keys(MODELS)) delete MODELS[k];
    for (const m of models.models) MODELS[m.code] = liveModel(m, old[m.code]);
    for (const k of Object.keys(FACILITIES)) delete FACILITIES[k];
    for (const f of models.facilities) FACILITIES[f.code] = [pickName(f.nameTh, f.nameEn), f.icon || 'check'];
  }
  SHOPS.splice(0, SHOPS.length);   // never the sample shops on the real backend: an empty site rather than made-up shops
  if (shops) shops.shops.forEach(putShop);
}
if (REMOTE) await loadLive();
