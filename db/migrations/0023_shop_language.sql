-- 0023 ภาษาของอีเมลที่ส่งถึงร้าน (ข้อ 11): เว็บร้าน (/partner/) ใช้ได้ทั้งไทยและอังกฤษ
--   th  ค่าเริ่มต้น อีเมลถึงร้านเป็นภาษาไทยเหมือนเดิม
--   en  อีเมลแจ้งการจองใหม่ เปลี่ยนวัน ยกเลิก จองซ้อน และอีเมลเรื่องร้าน (เปิดร้าน ส่งกลับให้แก้ ผลคำขอแก้ข้อมูล) เป็นภาษาอังกฤษ
-- ร้านตั้งเองที่ ข้อมูลร้าน › ภาษาของอีเมลถึงร้าน (PUT /api/partner/details หรือ /api/partner/language · เก็บใน audit)
-- ภาษาที่หน้าเว็บร้านแสดงเป็นของแต่ละเครื่อง (localStorage cn-lang-partner) ไม่ใช่คอลัมน์นี้

ALTER TABLE shop.shops
  ADD COLUMN language text NOT NULL DEFAULT 'th' CHECK (language IN ('th', 'en'));
COMMENT ON COLUMN shop.shops.language IS 'ภาษาของอีเมลที่ส่งถึงร้าน เจ้าของ และผู้จัดการ: th (ค่าเริ่มต้น) หรือ en · ร้านเปลี่ยนเองที่ ข้อมูลร้าน';

GRANT UPDATE (language) ON shop.shops TO chounngang_app;
