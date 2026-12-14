/* ตอบอัตโนมัติ: what a shop's inbox answers by itself when the shop turned it on (จัดการร้าน › ข้อความ): its own hours,
   deposit, delivery, licence, cancellation and helmet terms, worked out from the shop's facts. One list for both sides:
   the API answers with it when a traveller writes (server/routes/customer.js POST /me/threads), and the sample-data
   chat (src/apps/customer/pages/messages.js) answers the same way.
     shop  { facilities: [codes], deposit (baht), open 'HH:MM', close 'HH:MM', cancelHours }
     T     (thai, vars) → the text in the traveller's language (the Thai is the key, as everywhere: src/i18n/translate.js)
     money (baht) → the amount as text
   → the answer, or null when the message asks none of these (the caller then sends AUTO_ACK, or nothing) */
export function autoAnswer(shop, text, T, money) {
  const t = String(text).toLowerCase(), has = (k) => (shop.facilities || []).includes(k);
  if (/ส่ง|ที่พัก|โรงแรม|รีสอร์ต|deliver|hotel/.test(t)) return has('delivery') ? T('ส่งถึงที่พักในพื้นที่ให้บริการฟรีค่ะ เลือก "ส่งรถถึงที่พักและรับคืน" ตอนจอง แล้วใส่ชื่อที่พักได้เลย') : T('ส่งได้ค่ะ มีค่าบริการ 200 บาท เลือกได้ตอนจอง หรือมารับเองที่ร้านก็ได้ค่ะ');
  if (/มัดจำ|พาสปอร์ต|passport|deposit/.test(t)) return `${T('มัดจำ {amount} ต่อคัน คืนเต็มจำนวนตอนคืนรถค่ะ', { amount: money(shop.deposit) })}${has('nopassport') ? T(' ร้านไม่เก็บพาสปอร์ตตัวจริง ใช้สำเนาได้') : ''}`;
  if (/เปิด|ปิด|กี่โมง|เวลา|open|close/.test(t)) return `${T('ร้านเปิดทุกวัน {open}–{close} น. ค่ะ', { open: shop.open, close: shop.close })}${has('late') ? T(' นัดรับหรือคืนนอกเวลาได้ แจ้งล่วงหน้านะคะ') : ''}`;
  if (/ใบขับขี่|licen/.test(t)) return T('ใช้ใบขับขี่รถจักรยานยนต์ตัวจริงค่ะ ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A คู่กับใบขับขี่ประเทศของตน');
  if (/ยกเลิก|เลื่อน|เปลี่ยนวัน|cancel|change/.test(t)) return T('แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถ {h} ชั่วโมงค่ะ เปลี่ยนวันได้เองในหน้า "การจองของฉัน" ถ้ารถยังว่าง', { h: shop.cancelHours });
  if (/หมวก|helmet/.test(t)) return has('helmet2') ? T('มีหมวกกันน็อกให้ 2 ใบฟรีทุกคันค่ะ มีไซซ์ S ถึง XL') : T('มีหมวกกันน็อกให้ 1 ใบค่ะ ใบที่สอง 20 บาทต่อวัน เลือกได้ตอนจอง');
  if (/ว่าง|มีรถ|availab/.test(t)) return T('เช็กรถว่างตามวันที่ได้ในหน้าร้านเลยค่ะ จำนวนที่เห็นตรงกับรถที่ร้านมีจริง จองแล้วยืนยันทันที');
  if (/ขอบคุณ|thank/.test(t)) return T('ยินดีค่ะ แล้วพบกันวันรับรถนะคะ 🙏');
  return null;
}

/** the answer to anything else: that the message arrived and a person answers (the API sends it at most once every few hours a conversation) */
export const AUTO_ACK = 'ได้รับข้อความแล้วค่ะ เดี๋ยวพนักงานตอบกลับให้เร็วที่สุดในเวลาทำการนะคะ';
