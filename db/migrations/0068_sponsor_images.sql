-- 0068 โลโก้และภาพโฆษณาของผู้สนับสนุน (docs/DATA-SOURCE-AUDIT.md ข้อ 11 · แบบ B ใน output/design/sponsor-images/)
--   ทีมงาน admin อัปโหลดในหลังบ้าน › โฆษณา › ผู้สนับสนุน (server/admin/content.js) ไฟล์อยู่ในที่เก็บไฟล์เดียวกับรูปร้าน
--   โลโก้: ทำเป็นสี่เหลี่ยมจัตุรัส 512 px พื้นโปร่งใส WebP · ภาพโฆษณา: JPEG ไม่เกิน 1600 px ลบข้อมูลในไฟล์ (GPS กล้อง) ทิ้ง
--   ยังไม่มีรูป (Null) = เว็บใช้ไอคอนกับสีแบรนด์ (icon, color) และวาดภาพโฆษณาให้อย่างเดิม

BEGIN;

ALTER TABLE ads.sponsors
  ADD COLUMN logo_key text CONSTRAINT sponsors_logo_key_check CHECK (logo_key ~ '^uploads/sponsors/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'),
  ADD COLUMN image_key text CONSTRAINT sponsors_image_key_check CHECK (image_key ~ '^uploads/sponsors/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$');

COMMENT ON COLUMN ads.sponsors.logo_key IS 'โลโก้ ที่อยู่ไฟล์ในที่เก็บไฟล์ (uploads/sponsors/<id>/<uuid>.webp สี่เหลี่ยมจัตุรัส 512 px) · Null = ใช้ไอคอนกับสีแบรนด์';
COMMENT ON COLUMN ads.sponsors.image_key IS 'ภาพโฆษณาแนวนอน (uploads/sponsors/<id>/<uuid>.jpg) ใช้ในโฆษณาแทรกผลค้นหา หน้าร้าน ร้านที่บันทึก · Null = วาดจากสีแบรนด์และโลโก้';

COMMIT;
