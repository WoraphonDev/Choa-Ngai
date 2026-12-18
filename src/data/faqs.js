/* คำถามที่พบบ่อย: on the real backend the help page reads /api/faqs (content.faqs, 0063, edited in หลังบ้าน ›
   คำถามที่พบบ่อย). DEMO_FAQS are the same questions the migration starts with, for the demo without a server.
   An answer may carry links, [words](target) with target partner:<route>, customer:<route>, #/<route> or https://…,
   and {a setting's key}, shown as its value now (src/config.js SETTINGS). */
import { SETTINGS } from '../config.js';
import { choicesOf } from './choices.js';

export const DEMO_FAQS = [
 {
  "code": "guaranteed",
  "groupCode": "booking",
  "questionTh": "จองแล้วได้รถแน่นอนไหม",
  "questionEn": "Is my bike guaranteed once I book?",
  "answerTh": "ได้ ทุกการจองยืนยันทันทีจากจำนวนรถว่างของร้าน คุณจะได้หมายเลขการจองและรหัส PIN ไว้แจ้งร้านตอนรับรถ",
  "answerEn": "Yes. Every booking is confirmed instantly from the shop's live availability. You get a booking number and a PIN to give the shop at pick-up.",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "price_includes",
  "groupCode": "booking",
  "questionTh": "ราคาที่เห็นรวมอะไรบ้าง",
  "questionEn": "What's included in the price?",
  "answerTh": "รวมค่าเช่า หมวกกันน็อก 1 ใบ ประกัน พ.ร.บ. ภาษี และค่าธรรมเนียมทั้งหมด ไม่มีค่าธรรมเนียมการจอง เงินมัดจำจ่ายที่ร้านและได้คืนเมื่อคืนรถ",
  "answerEn": "Includes the rental, one helmet, compulsory insurance, taxes and all fees. No booking fee. The deposit is paid at the shop and refunded when you return the bike.",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "rental_days",
  "groupCode": "booking",
  "questionTh": "วันเช่านับอย่างไร",
  "questionEn": "How are rental days counted?",
  "answerTh": "นับเป็นรอบ 24 ชั่วโมงจากเวลารับรถ เช่น รับ 10:00 น. คืน 10:00 น. อีก 3 วันถัดไป = 3 วัน หากคืนช้ากว่าเวลารับเกิน 1 ชั่วโมง นับเพิ่ม 1 วัน",
  "answerEn": "Days are counted in 24-hour blocks from pick-up. For example, pick up at 10:00 and return at 10:00 three days later = 3 days. Returning more than 1 hour after the pick-up time adds one day.",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "several_bikes",
  "groupCode": "booking",
  "questionTh": "เช่าหลายคันในการจองเดียวได้ไหม",
  "questionEn": "Can I rent several bikes in one booking?",
  "answerTh": "ได้ เลือกจำนวนของแต่ละรุ่นและแพ็กเกจในรายการรถที่ว่างของร้าน แล้วจองรวมกันครั้งเดียว",
  "answerEn": "Yes. Choose the number of each model and plan in the shop's list of available bikes, then book them together.",
  "showsWhen": null,
  "sortOrder": 4
 },
 {
  "code": "pay_online",
  "groupCode": "payment",
  "questionTh": "ต้องจ่ายเงินตอนจองไหม",
  "questionEn": "Do I have to pay when I book?",
  "answerTh": "แพ็กเกจยืดหยุ่นไม่ต้องจ่ายล่วงหน้า จ่ายที่ร้านตอนรับรถ ส่วนแพ็กเกจราคาพิเศษ (ถูกกว่าตามที่ร้านตั้ง เห็นในหน้าร้าน) ต้องชำระตอนจองและไม่คืนเงิน",
  "answerEn": "The flexible package needs nothing up front: pay at the shop when you pick up. The special-price package (cheaper by what the shop sets, shown on its page) is paid when you book and is non-refundable",
  "showsWhen": "payments_on",
  "sortOrder": 1
 },
 {
  "code": "pay_at_shop",
  "groupCode": "payment",
  "questionTh": "ต้องจ่ายเงินตอนจองไหม",
  "questionEn": "Do I have to pay when I book?",
  "answerTh": "ไม่ต้อง ตอนนี้ทุกการจองจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง) การชำระเงินออนไลน์จะเปิดเร็วๆ นี้",
  "answerEn": "No. For now every booking is paid at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop). Online payment is coming soon.",
  "showsWhen": "payments_off",
  "sortOrder": 2
 },
 {
  "code": "cancel_free",
  "groupCode": "payment",
  "questionTh": "ยกเลิกฟรีถึงเมื่อไร",
  "questionEn": "Until when can I cancel for free?",
  "answerTh": "แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถตามที่แต่ละร้านตั้ง เวลาที่แน่นอนและค่าธรรมเนียมหลังจากนั้นแสดงใต้แพ็กเกจในหน้าร้านและในใบยืนยัน",
  "answerEn": "The flexible package cancels free up to a time each shop sets before pick-up. The exact time, and the fee after it, show under the package on the shop page and in your confirmation",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "change_dates",
  "groupCode": "payment",
  "questionTh": "เปลี่ยนวันได้ไหม",
  "questionEn": "Can I change dates?",
  "answerTh": "ได้ ในหน้าการจองของฉัน เลือก \"เปลี่ยนวันที่\" ระบบจะตรวจรถว่างและคำนวณราคาใหม่ให้ก่อนยืนยัน",
  "answerEn": "Yes. In My bookings, choose \"Change dates\". We check availability and work out the new price before you confirm.",
  "showsWhen": null,
  "sortOrder": 4
 },
 {
  "code": "documents",
  "groupCode": "pickup",
  "questionTh": "ต้องใช้เอกสารอะไร",
  "questionEn": "What documents do I need?",
  "answerTh": "บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A รถเกิน 400 cc ต้องมีใบขับขี่ที่ตรงกับขนาดรถ",
  "answerEn": "ID card or passport and an original motorcycle licence. Visitors from abroad need an International Driving Permit (IDP) with category A. Bikes over 400 cc need a licence class that covers them.",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "passport",
  "groupCode": "pickup",
  "questionTh": "ร้านยึดพาสปอร์ตไหม",
  "questionEn": "Do shops keep my passport?",
  "answerTh": "ร้านที่มีป้าย \"ไม่ยึดพาสปอร์ต\" ใช้สำเนาและเงินมัดจำแทน กรองร้านแบบนี้ได้ในหน้าผลการค้นหา",
  "answerEn": "Shops marked \"No passport held\" take a copy and a deposit instead. You can filter for them in the search results.",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "breakdown",
  "groupCode": "pickup",
  "questionTh": "ถ้ารถมีปัญหาระหว่างทาง",
  "questionEn": "If the bike has a problem on the road",
  "answerTh": "โทรหาร้านจากเบอร์ในใบยืนยัน ร้านที่มีบริการช่วยเหลือฉุกเฉิน 24 ชม. จะส่งช่างหรือเปลี่ยนรถให้ หากติดต่อร้านไม่ได้ ทีมงานของเราช่วยประสานให้",
  "answerEn": "Call the shop on the number in your confirmation. Shops with 24-hour roadside assistance will send a mechanic or swap the bike. If you can't reach the shop, our team will help.",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "shop_fee",
  "groupCode": "shop",
  "questionTh": "ลงทะเบียนร้านมีค่าใช้จ่ายไหม",
  "questionEn": "Does it cost anything to list a shop?",
  "answerTh": "ไม่มีค่าแรกเข้าและค่ารายเดือน ค่าธรรมเนียมและเงื่อนไขทั้งหมดอยู่ในหน้าลงทะเบียนร้านเช่า [ไปหน้าลงทะเบียนร้านเช่า](partner:join)",
  "answerEn": "No sign-up or monthly fees. All fees and terms are on the shop sign-up page. [Go to shop sign-up](partner:join)",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "walk_ins",
  "groupCode": "shop",
  "questionTh": "กันรถซ้อนกับลูกค้าหน้าร้านอย่างไร",
  "questionEn": "How do you avoid double-booking with walk-in customers?",
  "answerTh": "ใช้ปฏิทินรถในเมนูจัดการร้าน ปรับจำนวนรถที่เปิดขายหรือปิดการขายรุ่นใดก็ได้ ผลการค้นหาของลูกค้าเปลี่ยนตามทันที",
  "answerEn": "Use the bike calendar in the shop menu to change how many bikes are on sale or close any model. Customers' search results update immediately.",
  "showsWhen": null,
  "sortOrder": 2
 }
];

/** the questions to show: those for the way people pay now, in their groups' order (catalog.choices 'faq_group') */
export function faqGroups(rows, { payments }) {
  const shown = rows.filter((f) => !f.showsWhen || f.showsWhen === (payments ? 'payments_on' : 'payments_off'));
  return choicesOf('faq_group').map((g) => ({ group: g, items: shown.filter((f) => f.groupCode === g.code).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)) }))
    .filter((x) => x.items.length);
}

/** one language of a question: English falls back to Thai, Chinese to English */
export const faqText = (f, lang, k) => (lang === 'th' ? f[`${k}Th`] : (lang === 'zh' && f[`${k}Zh`]) || f[`${k}En`] || f[`${k}Th`]);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const TARGET = /^(https:\/\/\S+|(partner|customer):[A-Za-z0-9/_?=&#.-]*|#\/[A-Za-z0-9/_?=&.-]*)$/;

/** an answer as HTML: escaped, its links drawn (linkTo for the other apps), settings filled in, a paragraph per blank line */
export function answerHtml(text, linkTo) {
  const filled = String(text || '').replace(/\{([a-z_]+\.[a-z_.]+)\}/g, (m, key) => (key in SETTINGS ? String(SETTINGS[key]) : m));
  return esc(filled).split(/\n{2,}/).map((para) => `<p>${para.replace(/\[([^\]\n]{1,80})\]\(([^)\s]{1,300})\)/g, (m, words, raw) => {
    const to = raw.replace(/&amp;/g, '&');
    if (!TARGET.test(to)) return words;
    const [, app, route] = to.match(/^(partner|customer):(.*)$/) || [];
    const href = app ? linkTo(app, route) : to;
    return `<a href="${esc(href)}"${to.startsWith('https://') ? ' target="_blank" rel="noopener"' : ''}>${words}</a>`;
  }).replace(/\n/g, '<br>')}</p>`).join('');
}
