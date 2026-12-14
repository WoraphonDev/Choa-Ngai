-- 0013 หลังบ้าน (/admin/) รอบแรก: ทีมงานแพลตฟอร์ม, role ฐานข้อมูลของหลังบ้าน, ใบสมัครร้าน, วิธีเข้าสู่ระบบของ session
-- ตามแผนใน docs/FINANCE-PLAN.md: หลังบ้านเป็นเซิร์ฟเวอร์อีกตัว (server/admin/) ใช้ role ของตัวเอง ไม่ใช้ chounngang_app
-- role นี้อ่านข้อมูลร้าน การจอง รีวิว คำถามได้ทุกร้าน แต่แก้ได้แค่คอลัมน์สถานะที่ระบุ และไม่มีสิทธิ์ใน schema pay เลย
-- ทุกการแก้จากหลังบ้านเขียน sys.audit_log (ทำใน API หลังบ้าน ในธุรกรรมเดียวกับการแก้)

-- 1) ทีมงานแพลตฟอร์ม: ใครเข้าหลังบ้านได้ (เพิ่มด้วย SQL โดยผู้ดูแลระบบเท่านั้น ยังไม่มีหน้าเพิ่มทีมงาน)
CREATE TABLE core.platform_staff (
  user_id uuid PRIMARY KEY REFERENCES core.users (id),
  role text NOT NULL DEFAULT 'support' CHECK (role IN ('support', 'admin')),
  note text CHECK (length(note) <= 200),
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE core.platform_staff IS 'ทีมงานแพลตฟอร์มที่เข้าหลังบ้านได้ · support: ดูและช่วยลูกค้า ซ่อนรีวิว · admin: ทุกอย่างรวมถึงระงับร้าน · archived_at = ไม่มีสิทธิ์แล้ว';
CREATE TRIGGER platform_staff_touch BEFORE UPDATE ON core.platform_staff FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.platform_staff ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy ให้ chounngang_app: ลูกค้าและร้านไม่เห็นตารางนี้

-- 2) ใบสมัครร้าน (ปุ่ม "ลงทะเบียนร้านเช่า" ฝั่งลูกค้า) · ต้องเข้าสู่ระบบ บัญชีนี้จะเป็นเจ้าของร้านเมื่ออนุมัติ
CREATE TABLE shop.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES core.users (id) DEFAULT app.user_id(),
  shop_name text NOT NULL CHECK (length(btrim(shop_name)) BETWEEN 2 AND 120),
  city_id uuid NOT NULL REFERENCES catalog.cities (id),
  bike_count integer NOT NULL CHECK (bike_count BETWEEN 1 AND 500),
  phone text NOT NULL CHECK (length(phone) BETWEEN 6 AND 30),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'approved', 'rejected')),
  staff_note text CHECK (length(staff_note) <= 1000),
  handled_by uuid REFERENCES core.users (id),
  handled_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE shop.applications IS 'ร้านที่สมัครเข้าร่วม · new → contacted → approved / rejected (ทีมงานเปลี่ยนในหลังบ้าน) · อนุมัติแล้วยังต้องสร้างร้านเอง';
CREATE INDEX applications_status_idx ON shop.applications (status, created_at);
CREATE INDEX applications_user_idx ON shop.applications (user_id);
CREATE TRIGGER applications_touch BEFORE UPDATE ON shop.applications FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.applications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON shop.applications TO chounngang_app;
GRANT SELECT ON shop.applications TO chounngang_worker;
CREATE POLICY applications_own_read ON shop.applications FOR SELECT TO chounngang_app USING (user_id = app.user_id());
CREATE POLICY applications_own_insert ON shop.applications FOR INSERT TO chounngang_app
  WITH CHECK (user_id = app.user_id() AND status = 'new' AND staff_note IS NULL AND handled_by IS NULL);

-- 3) วิธีที่ใช้เข้าสู่ระบบของแต่ละ session: หลังบ้านรับเฉพาะ session ที่เข้าด้วย passkey (server/better-auth.js ใส่ค่า)
ALTER TABLE auth.session ADD COLUMN "signInMethod" text;
COMMENT ON COLUMN auth.session."signInMethod" IS 'passkey, email, phone, social, dev · หลังบ้านรับเฉพาะ passkey (ยกเว้นเครื่องทดลองที่เปิด DEV_LOGIN)';

-- 4) role ของหลังบ้าน: อ่านได้ทุกร้าน (BYPASSRLS) แก้ได้เฉพาะที่ให้ไว้ · login role สร้างนอก migration
--    (เครื่องนี้: scripts/db/local-db.sh) · BYPASSRLS ไม่สืบทอด จึงให้ role นี้ login เอง เหมือน chounngang_worker
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'chounngang_admin') THEN
    CREATE ROLE chounngang_admin NOLOGIN BYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA app, catalog, core, shop, booking, sys TO chounngang_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO chounngang_admin;
GRANT SELECT ON catalog.cities, catalog.bike_models TO chounngang_admin;
GRANT SELECT ON core.platform_staff TO chounngang_admin;
GRANT SELECT (id, email, phone, display_name, first_name, last_name, country_code, language, archived_at, created_at) ON core.users TO chounngang_admin;
GRANT SELECT ON shop.shops, shop.shop_members, shop.rate_plans, shop.addons, shop.questions, shop.applications TO chounngang_admin;
GRANT SELECT ON booking.bookings, booking.booking_items, booking.booking_addons, booking.booking_guests, booking.booking_events, booking.reviews TO chounngang_admin;
GRANT SELECT, INSERT ON sys.audit_log TO chounngang_admin;
-- เปิด session จากคุกกี้เอง (server/admin/session.js) โดยไม่ต้องใช้ role ของ worker: อ่านได้แค่ 4 คอลัมน์นี้
GRANT USAGE ON SCHEMA auth TO chounngang_admin;
GRANT SELECT (token, "userId", "expiresAt", "signInMethod") ON auth.session TO chounngang_admin;
-- สิ่งที่หลังบ้านแก้ได้: สถานะร้าน (ระงับ/เปิด), ซ่อนรีวิว, ซ่อนคำถาม, ดำเนินการใบสมัคร (sys.touch_row เติม updated_*)
GRANT UPDATE (status, updated_by, updated_at, row_version) ON shop.shops TO chounngang_admin;
GRANT UPDATE (status, updated_by, updated_at, row_version) ON booking.reviews TO chounngang_admin;
GRANT UPDATE (status, updated_by, updated_at, row_version) ON shop.questions TO chounngang_admin;
GRANT UPDATE (status, staff_note, handled_by, handled_at, archived_at, updated_by, updated_at, row_version) ON shop.applications TO chounngang_admin;   -- archived_at: เก็บใบสมัครสแปมออกจากรายการ
-- ไม่มีสิทธิ์ใน schema pay, msg, pms, ads และตาราง auth อื่น: เงิน แชต และกุญแจ PMS ไม่ผ่านหลังบ้านรอบนี้

-- 5) ร้านที่ถูกระงับหายจากผลค้นหาและหน้าร้าน (shops_public_read เห็นเฉพาะ active) แต่ลูกค้าที่จองไว้แล้วต้องยังเปิด
--    การจองของตัวเองได้ (รายละเอียดการจอง join กับร้าน) จึงให้เห็นร้านที่ตัวเองมีการจองด้วย
CREATE POLICY shops_customer_booked ON shop.shops FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.shop_id = shops.id AND b.customer_id = app.user_id()));
