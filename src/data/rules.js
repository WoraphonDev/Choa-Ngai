/* กฎของร้าน (shop.shop_rules, 0064) as the pages use them: the defaults a shop has until it sets its own, the lines
   travellers read on the shop page, what the shop charges at the return (fuel short, late), and the inbox's ready
   answers with the shop's own facts filled in. Money in the rules is in satang, as the API keeps it. */
import { T } from '../i18n.js';
import { money } from '../currency.js';

export const RULE_DEFAULTS = { fuelPolicy: 'full', fuelPricePerQuarter: null, kmPerDay: null, mayLeaveProvince: true, minAge: 18, minAgeBigBike: 21,
  lateGraceMinutes: 60, lateFeePerHour: null, lateFullDayHours: null, payMethods: ['cash', 'transfer'], languages: ['th'] };
export const FUEL_POLICIES = () => [['full', T('รับเต็ม คืนเต็ม')], ['same', T('รับเท่าไร คืนเท่านั้น')], ['none', T('ไม่ต้องเติมคืน')]];
export const PAY_METHODS = (t = T) => [['cash', t('เงินสด')], ['transfer', t('โอน / พร้อมเพย์')], ['card', t('บัตรเครดิต/เดบิต')], ['wallet', 'Alipay / WeChat Pay']];
export const LANGUAGES = [['th', 'ไทย'], ['en', 'English'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['ru', 'Русский'], ['fr', 'Français'], ['de', 'Deutsch']];
export const BIG_BIKE_CC = 300;

/** a shop's rules: its own, or the defaults (the demo's shops: card and English from their services, as the migration did) */
export const rulesOf = (shop) => shop?.rules ? { ...RULE_DEFAULTS, ...shop.rules } : {
  ...RULE_DEFAULTS,
  payMethods: ['cash', 'transfer', ...(shop?.facilities?.includes('card') ? ['card'] : [])],
  languages: ['th', ...(shop?.facilities?.includes('english') ? ['en'] : [])],
};

const word = (list, k) => list.find(([id]) => id === k)?.[1] || k;
const hours = (min, t = T) => (min % 60 ? t('{n} นาที', { n: min }) : t('{n} ชม.', { n: min / 60 }));

/** the late-return rule in a line ("ผ่อนผัน 1 ชม. จากนั้น ฿50/ชม. เกิน 4 ชม. คิดเป็น 1 วัน และคิดต่อทุกวันที่ช้า"): it goes on for as long as the bike is late, and says so */
export function lateLine(r, { T: t = T, money: m = money } = {}) {   // T and money given: the API's auto-reply, in the traveller's language
  if (r.lateFeePerHour == null) return r.lateGraceMinutes ? t('คืนช้ากว่าเวลาที่จองเกิน {grace} คิดค่าเช่าเพิ่มตามจำนวนวันที่ช้า นับทุก 24 ชม.', { grace: hours(r.lateGraceMinutes, t) }) : t('คืนช้ากว่าเวลาที่จองคิดค่าเช่าเพิ่มตามจำนวนวันที่ช้า นับทุก 24 ชม.');
  const fee = t('{fee}/ชม.', { fee: m(r.lateFeePerHour / 100) });
  return [r.lateGraceMinutes ? t('ผ่อนผัน {grace} จากนั้น {fee}', { grace: hours(r.lateGraceMinutes, t), fee }) : fee,
    r.lateFullDayHours ? t('เกิน {n} ชม. คิดเป็น 1 วัน และคิดต่อทุกวันที่ช้า', { n: r.lateFullDayHours }) : ''].filter(Boolean).join(' · ');
}

/** what the shop page lists under "ก่อนเช่า", from the rules ([icon, title, text]) · bigBikes: the shop rents 300 cc and up
    T, money given: the booking emails (server/messages.js), in the traveller's language */
export function ruleLines(shop, { city = '', bigBikes = false, T: t = T, money: m = money } = {}) {
  const r = rulesOf(shop);
  const fuel = { full: t('รับรถน้ำมันเต็มถัง คืนเต็มถัง'), same: t('คืนรถด้วยระดับน้ำมันเท่าตอนรับ'), none: t('ไม่ต้องเติมน้ำมันคืน') }[r.fuelPolicy];
  const short = r.fuelPolicy !== 'none' && r.fuelPricePerQuarter ? t(' · ขาดคิด {price} ต่อ 1/4 ถัง', { price: m(r.fuelPricePerQuarter / 100) }) : '';
  const area = [r.kmPerDay ? t('ไม่เกิน {km} กม. ต่อวัน', { km: r.kmPerDay }) : t('ไม่จำกัดระยะทาง'),
    r.mayLeaveProvince ? t('ออกต่างจังหวัดได้ แจ้งร้านก่อน') : city ? t('ใช้ได้ภายใน{city}เท่านั้น', { city }) : t('ใช้ได้ภายในจังหวัดเท่านั้น')].join(' · ');
  const age = `${t('{n} ปีขึ้นไป', { n: r.minAge })}${bigBikes && r.minAgeBigBike > r.minAge ? t(' · รถ {cc} cc ขึ้นไป {n} ปีขึ้นไป', { cc: BIG_BIKE_CC, n: r.minAgeBigBike }) : ''}`;
  const langs = LANGUAGES.map(([k, n]) => [k, k === 'th' ? t('ไทย') : n]);
  return [
    ['droplet', t('น้ำมัน'), fuel + short],
    ['pin', t('พื้นที่ใช้รถ'), area],
    ['user', t('อายุผู้ขับขี่'), age],
    ['clock', t('คืนรถช้า'), lateLine(r, { T: t, money: m })],
    ['tag', t('ชำระเงินที่ร้าน'), r.payMethods.map((k) => word(PAY_METHODS(t), k)).join(' · ')],
    ['chat', t('พนักงานพูด'), r.languages.map((k) => word(langs, k)).join(' · ')],
  ];
}

/** the late charge at the return: { amount (baht), why } · late: minutes after the booked time · dayPrice: one day of the bikes (baht)
    Every 24 hours late is a day (spec 3.16). What is left over goes by the shop's rule as the first day does: nothing within the free time, then a day,
    or by the hour and a day past lateFullDayHours. With an hourly fee and no such limit it is by the hour all the way. */
export function lateCharge(r, late, dayPrice) {
  const none = { amount: 0, why: '' }, hourly = r.lateFeePerHour != null, fee = hourly ? r.lateFeePerHour / 100 : 0;
  if (late <= r.lateGraceMinutes) return none;
  const byHour = (min) => { const h = Math.ceil((min - r.lateGraceMinutes) / 60); return h > 0 ? { amount: h * fee, why: T('{h} ชม. × {fee}', { h, fee: money(fee) }) } : none; };
  if (hourly && !(r.lateFullDayHours && dayPrice)) return byHour(late);
  if (!dayPrice) return none;
  const over = late % 1440, asDay = over > r.lateGraceMinutes && (!hourly || Math.ceil(over / 60) > r.lateFullDayHours);
  const days = Math.floor(late / 1440) + (asDay ? 1 : 0), rest = hourly && !asDay ? byHour(over) : none;
  return { amount: days * dayPrice + rest.amount, why: [days ? T('คิด {days} × {price}', { days: T(days === 1 ? '{n} วัน·1' : '{n} วัน', { n: days }), price: money(dayPrice) }) : '', rest.why].filter(Boolean).join(' + ') };
}

/** the fuel charge at the return: { amount (baht), why } · short: quarters of a tank missing, all bikes together */
export function fuelCharge(r, short) {
  if (r.fuelPolicy === 'none' || !r.fuelPricePerQuarter || short <= 0) return { amount: 0, why: '' };
  const p = r.fuelPricePerQuarter / 100;
  return { amount: short * p, why: T('ขาด {n}/4 ถัง × {price}', { n: short, price: money(p) }) };
}

/* ---------- คำตอบสำเร็จรูป (msg.quick_replies) ---------- */
/** the shop's facts a ready answer may hold, by token (the Thai one is what the editor inserts; the English one works too) */
export const REPLY_TOKENS = [['เวลาเปิด', 'open'], ['เวลาปิด', 'close'], ['มัดจำ', 'deposit'], ['ค่าส่งรถ', 'delivery'], ['แผนที่', 'map']];
/** the set a shop starts with (as shop.seed_quick_replies, 0064): the demo uses it too */
export const DEFAULT_REPLIES = [
  ['รับทราบ', 'รับทราบครับ เตรียมรถไว้ให้ตามที่แจ้งครับ'], ['เวลาเปิด', 'ร้านเปิด {เวลาเปิด}–{เวลาปิด} น. ครับ'],
  ['มัดจำ', 'มัดจำ {มัดจำ} ต่อคัน คืนเต็มจำนวนตอนคืนรถครับ'], ['ส่งรถถึงที่พัก', 'ส่งรถถึงที่พักได้ครับ ค่าบริการ {ค่าส่งรถ} แจ้งชื่อที่พักและเวลาที่สะดวกได้เลยครับ'],
  ['ที่ตั้งร้าน', 'ร้านอยู่ตามแผนที่นี้ครับ {แผนที่}'], ['See you', 'Sure, no problem. See you at the shop!'],
];
/** facts → the values the tokens become · delivery: the shop's delivery add-on ({ price, per }) or null */
export const replyFacts = (shop, delivery, { T: t = T, money: m = money } = {}) => ({   // T, money given: the API's auto-reply
  open: shop.open || '', close: shop.close || '', deposit: m(shop.deposit || 0),
  delivery: !delivery ? t('ตามที่ตกลง') : !Number(delivery.price) ? t('ฟรี') : delivery.per === 'day' ? t('{price} ต่อวัน', { price: m(delivery.price) }) : m(delivery.price),
  map: shop.at ? `https://maps.google.com/?q=${shop.at[0]},${shop.at[1]}` : '',
});
/** a ready answer with the facts in place of its tokens */
export const fillReply = (text, facts) => REPLY_TOKENS.reduce((s, [th, en]) => s.replaceAll(`{${th}}`, facts[en]).replaceAll(`{${en}}`, facts[en]), String(text));
