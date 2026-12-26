/* ตอบอัตโนมัติ: what a shop's inbox answers by itself when the shop turned it on (จัดการร้าน › ข้อความ): its own hours,
   deposit, delivery, licence, cancellation and helmet terms, worked out from the shop's facts. One list for both sides:
   the API answers with it when a traveller writes (server/routes/customer.js POST /me/threads), and the sample-data
   chat (src/apps/customer/pages/messages.js) answers the same way.
     shop  { facilities: [codes], deposit (baht), open 'HH:MM', close 'HH:MM', cancelHours, manyPlans: more than one kind of price is sold, so the one with free cancellation is named,
             addons: [{ code, price (baht), per: 'day'|'once' }] the shop's own add-ons (shop.addons), for what delivery and a second helmet cost,
             rules: the shop's rules (shop.shop_rules, src/data/rules.js; money in satang), for fuel, distance, age, late returns,
                    ways to pay and languages; null = the defaults,
             replies: the shop's ready answers that send themselves [{ body, keywords }] (msg.quick_replies is_auto_reply, 0065):
                      the first whose keyword is in the message wins, before any answer from the facts; at: [lat, lng] for {แผนที่} }
     T     (thai, vars) → the text in the traveller's language (the Thai is the key, as everywhere: src/i18n/translate.js)
     money (baht) → the amount as text
   → the answer, or null when the message asks none of these (the caller then sends AUTO_ACK, or nothing) */
import { rulesOf, lateLine, PAY_METHODS, LANGUAGES, BIG_BIKE_CC, replyFacts, fillReply } from './rules.js';
import { inDays } from '../pay-words.js';

export function autoAnswer(shop, text, say, money) {
  const T = (...a) => inDays(say(...a));   // 168 hours of free cancelling read as 7 days, as on the pages
  const t = String(text).toLowerCase(), has = (k) => (shop.facilities || []).includes(k);
  const addon = (code) => (shop.addons || []).find((a) => a.code === code);   // what the shop charges for it, as it set it (never a typed-in price)
  /* the shop's own answers first, in its order, with its facts in place of the tokens ({มัดจำ}, {ค่าส่งรถ}, …) */
  const own = (shop.replies || []).find((q) => (q.keywords || []).some((k) => k && t.includes(String(k).toLowerCase())));
  if (own) return fillReply(own.body, replyFacts(shop, addon('delivery'), { T, money }));
  const per = (a) => (a.per === 'day' ? T('{price} ต่อวัน', { price: money(a.price) }) : money(a.price));
  if (/ส่ง|ที่พัก|โรงแรม|รีสอร์ต|deliver|hotel/.test(t)) {
    const d = addon('delivery');
    if (has('delivery') || (d && !d.price)) return T('ส่งถึงที่พักในพื้นที่ให้บริการฟรีค่ะ เลือก "ส่งรถถึงที่พักและรับคืน" ตอนจอง แล้วใส่ชื่อที่พักได้เลย');
    return d ? T('ส่งได้ค่ะ ค่าบริการ {price} เลือกได้ตอนจอง หรือมารับเองที่ร้านก็ได้ค่ะ', { price: per(d) }) : T('ร้านยังไม่มีบริการส่งรถค่ะ รับรถได้ที่ร้านตามเวลาเปิด');
  }
  const r = rulesOf(shop), list = (words, keys) => keys.map((k) => words.find(([id]) => id === k)?.[1] || k).join(', ');
  if (/คืนช้า|คืนสาย|คืนเลท|เกินเวลา|late/.test(t)) return T('ถ้าคืนช้า: {rule} ค่ะ', { rule: lateLine(r, { T, money }) });
  if (/น้ำมัน|เติม|ถัง|fuel|petrol|gas/.test(t)) {
    const how = { full: T('รับรถน้ำมันเต็มถัง คืนเต็มถังค่ะ'), same: T('คืนรถด้วยระดับน้ำมันเท่าตอนรับค่ะ'), none: T('ไม่ต้องเติมน้ำมันคืนค่ะ') }[r.fuelPolicy];
    return `${how}${r.fuelPolicy !== 'none' && r.fuelPricePerQuarter ? T(' ถ้าขาดคิด {price} ต่อ 1/4 ถัง', { price: money(r.fuelPricePerQuarter / 100) }) : ''}`;
  }
  if (/ระยะทาง|กิโล|กม\.|ต่างจังหวัด|จังหวัดอื่น|km|mileage|distance|province/.test(t)) {
    return `${r.kmPerDay ? T('ขับได้ไม่เกิน {km} กม. ต่อวันค่ะ', { km: r.kmPerDay }) : T('ไม่จำกัดระยะทางค่ะ')} ${r.mayLeaveProvince ? T('ออกต่างจังหวัดได้ แจ้งร้านก่อนนะคะ') : T('ใช้ได้ภายในจังหวัดเท่านั้นค่ะ')}`;
  }
  if (/อายุ|\bage\b|how old|old enough/.test(t)) {
    return `${T('ผู้เช่าต้องอายุ {n} ปีขึ้นไปค่ะ', { n: r.minAge })}${r.minAgeBigBike > r.minAge ? T(' รถ {cc} cc ขึ้นไปต้องอายุ {n} ปีขึ้นไป', { cc: BIG_BIKE_CC, n: r.minAgeBigBike }) : ''}`;
  }
  if (/ภาษา|อังกฤษ|ภาษาจีน|english|chinese|speak/.test(t)) return T('พนักงานพูด {langs} ค่ะ', { langs: list(LANGUAGES.map(([k, n]) => [k, k === 'th' ? T('ไทย') : n]), r.languages) });
  if (/จ่าย|ชำระ|บัตร|เครดิต|เงินสด|โอน|พร้อมเพย์|card|cash|transfer|alipay|wechat|\bpay/.test(t) && !/มัดจำ|deposit/.test(t)) {
    return T('ที่ร้านรับ {ways} ค่ะ', { ways: list(PAY_METHODS(T), r.payMethods) });
  }
  if (/มัดจำ|พาสปอร์ต|passport|deposit/.test(t)) return `${Number(shop.deposit) ? T('มัดจำ {amount} ต่อคัน คืนเต็มจำนวนตอนคืนรถค่ะ', { amount: money(shop.deposit) }) : T('ร้านนี้ไม่เก็บมัดจำค่ะ')}${has('nopassport') ? T(' ร้านไม่เก็บพาสปอร์ตตัวจริง ใช้สำเนาได้') : ''}`;
  if (/เปิด|ปิด|กี่โมง|เวลา|open|close/.test(t)) return `${T('ร้านเปิด {open}–{close} น. ค่ะ ดูวันหยุดของร้านได้ในหน้าร้าน', { open: shop.open, close: shop.close })}${has('late') ? T(' นัดรับหรือคืนนอกเวลาได้ แจ้งล่วงหน้านะคะ') : ''}`;
  if (/ใบขับขี่|licen/.test(t)) return T('ใช้ใบขับขี่รถจักรยานยนต์ตัวจริงค่ะ ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A คู่กับใบขับขี่ประเทศของตน');
  if (/ยกเลิก|เลื่อน|เปลี่ยนวัน|cancel|change/.test(t)) return T(shop.manyPlans ? 'แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถ {h} ชั่วโมงค่ะ เปลี่ยนวันได้เองในหน้า "การจองของฉัน" ถ้ารถยังว่าง' : 'ยกเลิกฟรีก่อนเวลารับรถ {h} ชั่วโมงค่ะ เปลี่ยนวันได้เองในหน้า "การจองของฉัน" ถ้ารถยังว่าง', { h: shop.cancelHours });
  if (/หมวก|helmet/.test(t)) {
    const h = addon('helmet2');
    if (has('helmet2') || (h && !h.price)) return T('มีหมวกกันน็อกให้ 2 ใบฟรีทุกคันค่ะ');
    return h ? T('มีหมวกกันน็อกให้ 1 ใบค่ะ ใบที่สอง {price} เลือกได้ตอนจอง', { price: per(h) }) : T('มีหมวกกันน็อกให้ 1 ใบต่อคันค่ะ');
  }
  if (/ว่าง|มีรถ|availab/.test(t)) return T('เช็กรถว่างตามวันที่ได้ในหน้าร้านเลยค่ะ จำนวนที่เห็นตรงกับรถที่ร้านมีจริง จองแล้วยืนยันทันทีเมื่อจ่ายค่าจอง');
  if (/ขอบคุณ|thank/.test(t)) return T('ยินดีค่ะ แล้วพบกันวันรับรถนะคะ 🙏');
  return null;
}

/** the answer to anything else: that the message arrived and a person answers (the API sends it at most once every few hours a conversation) */
export const AUTO_ACK = 'ได้รับข้อความแล้วค่ะ เดี๋ยวพนักงานตอบกลับให้เร็วที่สุดในเวลาทำการนะคะ';
