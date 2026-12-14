-- 0014 ร้านใหม่: จากใบสมัครถึงวันเปิดร้าน
--   ทีมงานอนุมัติใบสมัคร (หลังบ้าน) → สร้างร้านสถานะ pending + ผู้สมัครเป็นเจ้าของ + แผนราคา "ยืดหยุ่น"
--   → เจ้าของตั้งค่าร้านใน /partner/ (ข้อมูลร้าน ตำแหน่ง รถและราคา) แล้วกด "ส่งให้ทีมตรวจ" (open_requested_at)
--   → ทีมงานเปิดร้าน (status active, listed_at, verified_*) หรือส่งกลับให้แก้พร้อมข้อความ (review_note)

-- 1) ร้านที่รอเปิด: ขอเปิดเมื่อไร และข้อความจากทีมงานเมื่อส่งกลับให้แก้
ALTER TABLE shop.shops ADD COLUMN open_requested_at timestamptz;
ALTER TABLE shop.shops ADD COLUMN review_note text CHECK (length(review_note) <= 1000);
COMMENT ON COLUMN shop.shops.open_requested_at IS 'ร้านที่ยังไม่เปิด (pending) กด "ส่งให้ทีมตรวจ" เมื่อไร · null = ยังตั้งค่าอยู่ หรือทีมส่งกลับให้แก้';
COMMENT ON COLUMN shop.shops.review_note IS 'ข้อความจากทีมงานถึงร้าน เมื่อส่งกลับให้แก้ก่อนเปิดร้าน (ร้านเห็น)';

-- 2) ใบสมัครที่อนุมัติแล้ว ชี้ไปที่ร้านที่สร้างให้
ALTER TABLE shop.applications ADD COLUMN shop_id uuid REFERENCES shop.shops (id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX applications_shop_idx ON shop.applications (shop_id) WHERE shop_id IS NOT NULL;
COMMENT ON COLUMN shop.applications.shop_id IS 'ร้านที่สร้างให้ตอนอนุมัติ';

-- 3) ตารางเก่าที่ไม่มีโค้ดใช้ (0000) ซ้ำกับ shop.applications: ลบเฉพาะเมื่อยังว่าง
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM shop.partner_applications) THEN
    RAISE EXCEPTION 'shop.partner_applications มีข้อมูล ย้ายไป shop.applications ก่อนลบ';
  END IF;
  DROP TABLE shop.partner_applications;
END $$;

-- 4) ร้านแก้ได้เฉพาะข้อมูลร้านของตัวเอง ไม่ใช่สถานะ ค่าคอมมิชชัน คะแนน หรือการตรวจ
--    (ก่อนหน้านี้ role ของ API แก้ได้ทุกคอลัมน์ โดยมี RLS กันให้แก้ได้แค่ร้านตัวเอง และไม่มี endpoint ไหนแก้)
REVOKE INSERT, UPDATE ON shop.shops FROM chounngang_app;
GRANT UPDATE (slug, name_th, name_en, area_name, address, location, phone, email, open_time, close_time, established_year,
              description_th, description_en, deposit_per_bike, cancel_notice_hours, auto_reply_enabled, open_requested_at,
              updated_by, updated_at, row_version) ON shop.shops TO chounngang_app;

-- 5) หลังบ้าน: สร้างร้าน เจ้าของ แผนราคา เปิดร้าน ส่งกลับ และส่งอีเมล/กระดิ่งแจ้งผู้สมัคร
GRANT INSERT ON shop.shops, shop.shop_members, shop.rate_plans TO chounngang_admin;
GRANT UPDATE (listed_at, verified_by, verified_at, open_requested_at, review_note) ON shop.shops TO chounngang_admin;
GRANT UPDATE (shop_id) ON shop.applications TO chounngang_admin;
GRANT SELECT ON shop.fleet_lines, shop.shop_photos TO chounngang_admin;
GRANT INSERT ON sys.outbox, core.notifications TO chounngang_admin;
GRANT USAGE ON SEQUENCE sys.outbox_id_seq, core.notifications_id_seq TO chounngang_admin;

-- 6) ชื่อในลิงก์ร้าน (slug) ต้องไม่ซ้ำกับร้านใดเลย รวมร้านที่ยังไม่เปิดหรือถูกระงับ ซึ่ง RLS ซ่อนจาก role ของ API
CREATE FUNCTION app.slug_taken(p_slug text, p_except uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT EXISTS (SELECT 1 FROM shop.shops WHERE slug = p_slug AND id IS DISTINCT FROM p_except) $$;
REVOKE ALL ON FUNCTION app.slug_taken(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.slug_taken(text, uuid) TO chounngang_app, chounngang_admin;

-- 7) ยกเลิกร้านที่ยังไม่มีการจองเลย (ผู้สมัครเปลี่ยนใจ): เก็บไว้ ตั้ง archived_at ทั้งร้านและสมาชิก
GRANT UPDATE (archived_at) ON shop.shops, shop.shop_members TO chounngang_admin;
