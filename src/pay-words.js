/* What a traveller pays when, and until when the booking fee comes back (KickRent spec 3.3), in one place for the pages search
   engines read (server/seo.js) and the app's guide pages (area.js, area-sub.js), so the two never say different things.
   The first text is the rule itself; the hours come from the shops on the page. No number of days until a refund arrives and no
   rate of the booking fee is said here. It is true of the plans sold now: a plan without free cancellation (nonref) is closed
   (server/lib/switches.js), and a page with a shop selling one leaves this text out. */
import { onePlural } from './i18n/translate.js';

export const PAY = {
  th: {
    q: 'จ่ายอะไรตอนจอง และยกเลิกได้ถึงเมื่อไร',
    rule: 'ตอนจองจ่ายออนไลน์เฉพาะค่าจอง ค่าเช่าและมัดจำจ่ายที่ร้านตอนรับรถ ยกเลิกก่อนเวลาที่ร้านกำหนด ได้ค่าจองคืนเต็มจำนวน หลังจากนั้นหรือไม่มารับรถ ไม่คืนค่าจอง ถ้าร้านจัดรถให้ไม่ได้ ย้ายร้านโดยใช้ค่าจองเดิมหรือรับคืนเต็มจำนวนได้',
    one: 'ยกเลิกฟรีได้ถึง {h} ชั่วโมงก่อนเวลารับรถ', zero: 'ยกเลิกฟรีได้จนถึงเวลารับรถ',
    range: 'ยกเลิกฟรีได้ถึง {h} ชั่วโมงก่อนเวลารับรถ แล้วแต่ร้าน', toZero: 'ยกเลิกฟรีได้ถึง {max} ชั่วโมงก่อนเวลารับรถ ไปจนถึงเวลารับรถ แล้วแต่ร้าน',
    some: 'ไม่เกิน {max}', someNone: 'บางร้านไม่เก็บมัดจำ', none: 'ร้านในหน้านี้ไม่เก็บมัดจำ', noneShop: 'ร้านนี้ไม่เก็บมัดจำ',
    confirmed: 'ทุกการจองยืนยันทันทีเมื่อจ่ายค่าจอง', join: ' ',
  },
  en: {
    q: 'What do I pay when I book, and until when can I cancel?',
    rule: 'When you book, you pay only the booking fee online. You pay the rental and the deposit at the shop at pick-up. Cancel before the time the shop sets and you get the booking fee back in full. After that, or if you do not pick up the bike, the booking fee is not refunded. If the shop cannot provide the bike, you can move to another shop with the same booking fee or get it back in full.',
    one: 'You can cancel for free up to {h} hours before pick-up.', zero: 'You can cancel for free until the pick-up time.',
    range: 'You can cancel for free up to {h} hours before pick-up, depending on the shop.', toZero: 'You can cancel for free up to {max} hours before pick-up, or as late as the pick-up time, depending on the shop.',
    some: ' up to {max}', someNone: 'Some shops take no deposit.', none: 'The shops on this page take no deposit.', noneShop: 'This shop takes no deposit.',
    confirmed: 'Every booking is confirmed as soon as you pay the booking fee.', join: ' ',
  },
  zh: {   // a draft, like the rest of the Chinese (server/seo.js)
    q: '预订时需要付什么？最晚什么时候可以取消？',
    rule: '预订时只需在线支付预订费，租金和押金在取车时到店支付。在车行规定的时间之前取消，预订费全额退还；之后取消或未取车，预订费不予退还。如果车行无法提供车辆，您可以用原预订费换到其他车行，或获得全额退款。',
    one: '取车前 {h} 小时可免费取消。', zero: '取车时间之前均可免费取消。',
    range: '取车前 {h} 小时可免费取消，视车行而定。', toZero: '免费取消截止时间为取车前 {max} 小时至取车时间，视车行而定。',
    some: '最高 {max}', someNone: '部分车行不收押金。', none: '本页车行不收押金。', noneShop: '本店不收押金。',
    confirmed: '支付预订费后，预订即时确认。', join: '',
  },
};

/** the lowest and highest of some numbers: '฿1,000', or '฿1,000–฿3,000' when they differ; null of none */
export const rangeOf = (values, show = String) => {
  if (!values.length) return null;
  const lo = Math.min(...values), hi = Math.max(...values);
  return lo === hi ? show(lo) : `${show(lo)}–${show(hi)}`;
};
/** the answer about the deposit at these shops (amounts, one a shop): `text` with {deposit} filled, and said plainly where some shops,
    or all of them, take none */
export function depositAnswer(lang, text, amounts, show) {
  const w = PAY[lang], paid = amounts.filter((d) => d > 0);
  if (!paid.length) return w.none;
  if (paid.length === amounts.length) return text.replace('{deposit}', rangeOf(paid, show));
  return [text.replace(' {deposit}', w.some.replace('{max}', show(Math.max(...paid)))), w.someNone].join(w.join);
}
const DAYS = { 'ชั่วโมง': 'วัน', 'ชม.': 'วัน', hours: 'days', '小时': '天' };
/** a finished text about cancelling, with its hours in days from 72 on when they make whole days: '168 ชั่วโมง' → '7 วัน', '24–168 hours' →
    '24 hours – 7 days'. Every such text goes through here (the app, the shop's site, the server), so all count alike */
export const inDays = (text) => String(text).replace(/(\d+)(?:–(\d+))? (ชั่วโมง|ชม\.|hours|小时)/g, (as, a, b, unit) => {
  const days = (h) => h >= 72 && h % 24 === 0, day = DAYS[unit];
  if (!days(+(b ?? a))) return as;
  if (b == null) return `${a / 24} ${day}`;
  return days(+a) ? `${a / 24}–${b / 24} ${day}` : `${a} ${unit} – ${b / 24} ${day}`;
});
/** until when cancelling is free at these shops (hours before pick-up, one a shop); '' when there is no shop to ask */
export function cancelUntil(lang, hours) {
  if (!hours.length) return '';
  const w = PAY[lang], min = Math.min(...hours), max = Math.max(...hours);
  const s = max === 0 ? w.zero : min === max ? w.one : min === 0 ? w.toZero : w.range;
  return onePlural(inDays(s.replace('{h}', rangeOf(hours)).replace('{max}', max)));
}
/** the whole answer: the hours of these shops first, then the rule */
export const payAnswer = (lang, hours) => [cancelUntil(lang, hours), PAY[lang].rule].filter(Boolean).join(PAY[lang].join);
