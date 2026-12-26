-- 0097 สัญญาณร้านที่ชวนนัดนอกระบบ (KickRent ข้อ 3.8) · หลังบ้าน › สัญญาณร้าน (server/admin/shop-signals.js)
--   ไม่มีตารางใหม่: นับจากข้อความแชตและการจองที่มีอยู่ตอนเปิดดู จึงไม่มีสำเนาของเบอร์ที่ถูกบังเพิ่มที่ไหน
--   'map' = ลิงก์ Google Maps จริงที่ถูกบังก่อนจ่าย แยกจาก 'link' เพราะไม่นับเป็นสัญญาณ
--   ขั้นที่ทีมงานทำ (คุย เตือน พักร้าน) อยู่ใน sys.audit_log เหมือนงานอื่นของทีมงาน ร้านไม่มีสิทธิ์อ่าน
ALTER TABLE msg.messages DROP CONSTRAINT messages_hidden_kinds_check;
ALTER TABLE msg.messages ADD CONSTRAINT messages_hidden_kinds_check
  CHECK (hidden_kinds <@ ARRAY['phone', 'account', 'email', 'link', 'map'] AND cardinality(hidden_kinds) > 0);
COMMENT ON COLUMN msg.messages.hidden_kinds IS 'ชนิดที่ถูกบังตอนส่ง (0096) ไม่เก็บเบอร์หรือชื่อบัญชี · map = ลิงก์ Google Maps ก่อนจ่าย ไม่นับเป็นสัญญาณร้าน (0097) · Null = ไม่ถูกบัง';
CREATE INDEX messages_signal_idx ON msg.messages (shop_id, created_at)
  WHERE sender_type IN ('shop', 'auto_reply') AND contact_open = false AND hidden_kinds IS NOT NULL;
