-- 0077 ทีมงาน admin เพิ่ม เปลี่ยน และลบรูปของรุ่นรถได้ในหลังบ้าน › ข้อมูลกลาง › รายการตัวเลือก › รุ่นรถ (output/design/model-photos/)
--   รูปของรุ่น = แถวของ catalog.bike_model_photos ที่ยังใช้งานอยู่ เรียงตาม sort_order · สูงสุด 4 รูปต่อรุ่น (server/admin/master.js)
--   หน้าเว็บอ่านรูปชุดนี้จาก GET /api/models (เดิมอ่านจากไฟล์ที่ฝังมากับเว็บ src/data/photos.json)
--   เพิ่มรูป: แถวใหม่ต่อท้าย · เปลี่ยนรูป: แถวเดิมถูกปิดใช้งาน (archived_at) แถวใหม่ใช้ลำดับเดิม · ไฟล์อยู่ที่ uploads/models/<model id>/<uuid>.jpg
--   ลบรูป: ปิดแถว รูปที่ทีมงานอัปโหลดลบไฟล์ด้วย รูปเริ่มต้น (photos/models/… จาก Wikimedia Commons) เก็บไว้ให้เอากลับมาได้
--   กลับไปใช้รูปเริ่มต้น: ปิดแถวรูปที่อัปโหลดทั้งหมด ลบไฟล์ แล้วเปิดแถวรูปเริ่มต้นกลับมา
--   ไม่มีตารางหรือคอลัมน์ใหม่ มีแค่สิทธิ์ของ chounngang_admin (SELECT ให้ไว้แล้วใน 0076) · ทุกการเปลี่ยนเก็บใน sys.audit_log

BEGIN;

GRANT INSERT ON catalog.bike_model_photos TO chounngang_admin;
GRANT UPDATE (sort_order, archived_at, updated_by, updated_at, row_version) ON catalog.bike_model_photos TO chounngang_admin;

COMMIT;
