/* ตอบอัตโนมัติ: what a shop's inbox answers by itself when the shop turned it on (จัดการร้าน › ข้อความ): its own hours,
   deposit, delivery, licence, cancellation and helmet terms, worked out from the shop's facts. One list for both sides:
   the API answers with it when a traveller writes (server/routes/customer.js POST /me/threads), and the sample-data
   chat (src/apps/customer/pages/messages.js) answers the same way.
     shop  { facilities: [codes], deposit (baht), open 'HH:MM', close 'HH:MM', cancelHours,
             addons: [{ code, price (baht), per: 'day'|'once' }] the shop's own add-ons (shop.addons), for what delivery and a second helmet cost }
     T     (thai, vars) → the text in the traveller's language (the Thai is the key, as everywhere: src/i18n/translate.js)
     money (baht) → the amount as text
   → the answer, or null when the message asks none of these (the caller then sends AUTO_ACK, or nothing) */
export function autoAnswer(shop, text, T, money) {
  const t = String(text).toLowerCase(), has = (k) => (shop.facilities || []).includes(k);
  const addon = (code) => (shop.addons || []).find((a) => a.code === code);   // what the shop charges for it, as it set it (never a typed-in price)
  const per = (a) => (a.per === 'day' ? T('{price} ต่อวัน', { price: money(a.price) }) : money(a.price));
  if (/ส่ง|ที่พัก|โรงแรม|รีสอร์ต|deliver|hotel/.test(t)) {
    const d = addon('delivery');
    if (has('delivery') || (d && !d.price)) return T('ส่งถึงที่พักในพื้นที่ให้บริการฟรีค่ะ เลือก "ส่งรถถึงที่พักและรับคืน" ตอนจอง แล้วใส่ชื่อที่พักได้เลย');
    return d ? T('ส่งได้ค่ะ ค่าบริการ {price} เลือกได้ตอนจอง หรือมารับเองที่ร้านก็ได้ค่ะ', { price: per(d) }) : T('ร้านยังไม่มีบริการส่งรถค่ะ รับรถได้ที่ร้านตามเวลาเปิด');
  }
  if (/มัดจำ|พาสปอร์ต|passport|deposit/.test(t)) return `${T('มัดจำ {amount} ต่อคัน คืนเต็มจำนวนตอนคืนรถค่ะ', { amount: money(shop.deposit) })}${has('nopassport') ? T(' ร้านไม่เก็บพาสปอร์ตตัวจริง ใช้สำเนาได้') : ''}`;
  if (/เปิด|ปิด|กี่โมง|เวลา|open|close/.test(t)) return `${T('ร้านเปิด {open}–{close} น. ค่ะ ดูวันหยุดของร้านได้ในหน้าร้าน', { open: shop.open, close: shop.close })}${has('late') ? T(' นัดรับหรือคืนนอกเวลาได้ แจ้งล่วงหน้านะคะ') : ''}`;
  if (/ใบขับขี่|licen/.test(t)) return T('ใช้ใบขับขี่รถจักรยานยนต์ตัวจริงค่ะ ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A คู่กับใบขับขี่ประเทศของตน');
  if (/ยกเลิก|เลื่อน|เปลี่ยนวัน|cancel|change/.test(t)) return T('แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถ {h} ชั่วโมงค่ะ เปลี่ยนวันได้เองในหน้า "การจองของฉัน" ถ้ารถยังว่าง', { h: shop.cancelHours });
  if (/หมวก|helmet/.test(t)) {
    const h = addon('helmet2');
    if (has('helmet2') || (h && !h.price)) return T('มีหมวกกันน็อกให้ 2 ใบฟรีทุกคันค่ะ');
    return h ? T('มีหมวกกันน็อกให้ 1 ใบค่ะ ใบที่สอง {price} เลือกได้ตอนจอง', { price: per(h) }) : T('มีหมวกกันน็อกให้ 1 ใบต่อคันค่ะ');
  }
  if (/ว่าง|มีรถ|availab/.test(t)) return T('เช็กรถว่างตามวันที่ได้ในหน้าร้านเลยค่ะ จำนวนที่เห็นตรงกับรถที่ร้านมีจริง จองแล้วยืนยันทันที');
  if (/ขอบคุณ|thank/.test(t)) return T('ยินดีค่ะ แล้วพบกันวันรับรถนะคะ 🙏');
  return null;
}

/** the answer to anything else: that the message arrived and a person answers (the API sends it at most once every few hours a conversation) */
export const AUTO_ACK = 'ได้รับข้อความแล้วค่ะ เดี๋ยวพนักงานตอบกลับให้เร็วที่สุดในเวลาทำการนะคะ';
