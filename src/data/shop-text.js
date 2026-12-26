/* What a shop types that every traveller sees: field → its name in Thai and English, as the shop's own pages call it.
   The server checks and scans by these (server/lib/shop-text.js); the pages name the one to fix (error-words.js). */
export const SHOP_TEXT = {
  name_th: ['ชื่อร้าน (ไทย)', 'Shop name (Thai)'], name_en: ['ชื่อร้าน (อังกฤษ)', 'Shop name (English)'], area: ['ย่าน', 'Area'], address: ['ที่อยู่ร้าน', 'Shop address'],
  description_th: ['เกี่ยวกับร้าน (ไทย)', 'About the shop (Thai)'], description_en: ['เกี่ยวกับร้าน (อังกฤษ)', 'About the shop (English)'],
  photo_caption: ['คำบรรยายรูปร้าน', 'Photo caption'], service_note: ['เงื่อนไขของบริการ', 'Service note'],
  addon_name: ['ชื่อส่วนเสริม', 'Add-on name'], addon_note: ['หมายเหตุส่วนเสริม', 'Add-on note'], closure_reason: ['เหตุผลวันหยุดของร้าน', 'Reason for closing'],
  trip_title: ['ชื่อทริป', 'Trip name'], trip_summary: ['รายละเอียดทริป', 'Trip description'], trip_itinerary: ['กำหนดการทริป', 'Trip schedule'],
  trip_includes: ['รวมในราคาทริป', 'Included in the trip'], trip_excludes: ['ไม่รวมในราคาทริป', 'Not included in the trip'], trip_meeting: ['จุดนัดพบทริป', 'Trip meeting point'],
  trip_pickup: ['พื้นที่รับของทริป', 'Trip pick-up area'], trip_label: ['ป้ายรอบทริป', 'Departure label'], trip_close: ['เหตุผลที่ปิดรอบทริป', 'Reason for closing a departure'],
  package_title: ['ชื่อแพ็กเกจ', 'Package name'], area_tip: ['เคล็ดลับในคู่มือจุดหมาย', 'Local tip'],
  review_reply: ['คำตอบรีวิว', 'Reply to a review'], question_answer: ['คำตอบคำถามในหน้าร้าน', 'Answer to a question'],
};
export const shopTextName = (field, lang = 'th') => SHOP_TEXT[field]?.[lang === 'en' ? 1 : 0] ?? field;
