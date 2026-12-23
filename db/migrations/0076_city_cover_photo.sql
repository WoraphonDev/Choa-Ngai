-- 0076 ทีมงาน admin เปลี่ยนรูปปกของจุดหมายได้ในหลังบ้าน › ข้อมูลกลาง › รายการตัวเลือก › จุดหมาย (แบบ B ใน output/design/city-photos/)
--   รูปปก = แถวของ catalog.city_photos ที่ sort_order = 0 และยังใช้งานอยู่ (หน้าแรก "จุดหมายยอดนิยม" และหน้าเมืองอ่านรูปนี้)
--   อัปโหลดรูปใหม่: แถวรูปปกเดิมถูกปิดใช้งาน (archived_at) แล้วเพิ่มแถวใหม่ที่ sort_order = 0 · ไฟล์อยู่ที่ uploads/cities/<city id>/<uuid>.jpg
--   กลับไปใช้รูปเริ่มต้น: ปิดแถวรูปที่อัปโหลด ลบไฟล์ แล้วเปิดแถวรูปเริ่มต้น (photos/places/… จาก Wikimedia Commons) กลับมา
--   ไม่มีตารางหรือคอลัมน์ใหม่ มีแค่สิทธิ์ของ chounngang_admin (server/admin/master.js) · ทุกการเปลี่ยนเก็บใน sys.audit_log

BEGIN;

GRANT SELECT, INSERT ON catalog.city_photos TO chounngang_admin;
GRANT UPDATE (sort_order, archived_at, updated_by, updated_at, row_version) ON catalog.city_photos TO chounngang_admin;
-- ไฟล์รูป: เพิ่มแถวของรูปใหม่ และเปิดแถวของรูปเดิมที่เคยลบไฟล์ไปแล้วกลับมาพร้อมไฟล์ใหม่ (sha256 เดียวกัน)
GRANT INSERT ON content.media TO chounngang_admin;
GRANT UPDATE (storage_key, byte_size) ON content.media TO chounngang_admin;   -- archived_at ให้ไว้แล้วใน 0015
-- ก่อนลบไฟล์ ต้องดูว่าไม่มีร้าน รุ่นรถ หรือจุดหมายอื่นใช้รูปเดียวกัน
GRANT SELECT ON catalog.bike_model_photos, shop.shop_photos TO chounngang_admin;

COMMIT;
