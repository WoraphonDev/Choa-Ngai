-- 0058 หลังบ้าน: หน้าร้านแบบเต็ม ค่าคอมรายร้าน และผลตรวจใบสมัครที่ส่งกลับให้แก้ได้
--   (docs/CONTENT-AUDIT.md A5 A6 A7 · mockup A5 B, A6 C, A7 C ใน output/design/shop-page-commission-reject)
--   A5 บันทึกการติดต่อกับร้าน (โทร LINE อีเมล เข้าพบ) ที่ร้านไม่เห็น
--   A6 ค่าคอม: อัตราปกติของร้าน (shop.shops.commission_rate เดิม) + โปรชั่วคราวที่มีวันเริ่มและวันจบ แล้วกลับเป็นอัตราปกติเอง
--      การจองเก็บอัตราไว้ตอนจองเหมือนเดิม (booking.bookings.commission_rate) อัตราใหม่ใช้กับการจองที่สร้างหลังจากนั้น
--   A7 ใบสมัคร: ส่งกลับให้แก้ (รายการที่ต้องแก้ ข้อความ ตอบภายใน 14 หรือ 30 วัน) หรือไม่อนุมัติพร้อมเหตุผลที่ผู้สมัครเห็นในอีเมล

-- ---------- A5 บันทึกการติดต่อกับร้าน ----------
CREATE TABLE shop.contact_notes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  channel text NOT NULL DEFAULT 'note' CHECK (channel IN ('call', 'line', 'email', 'visit', 'note')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE shop.contact_notes IS 'บันทึกการติดต่อของทีมงานกับร้าน (0058) · ร้านไม่เห็น · เขียนที่หน้าร้านในหลังบ้าน';
COMMENT ON COLUMN shop.contact_notes.shop_id IS 'ร้านที่ติดต่อ';
COMMENT ON COLUMN shop.contact_notes.channel IS 'ช่องทาง · ค่า: call (โทร), line (LINE), email (อีเมล), visit (เข้าพบ), note (บันทึกเฉยๆ)';
COMMENT ON COLUMN shop.contact_notes.body IS 'คุยเรื่องอะไร ตกลงอะไรไว้ เช่น แจ้งเรื่อง C-1042 ให้ส่งรูปตอนรับคืนภายใน 19 ธ.ค.';
COMMENT ON COLUMN shop.contact_notes.archived_at IS 'เวลาที่เก็บออก (ไม่ลบจริง)';
COMMENT ON COLUMN shop.contact_notes.created_by IS 'ทีมงานที่บันทึก';
COMMENT ON COLUMN shop.contact_notes.created_at IS 'เวลาที่บันทึก';
COMMENT ON COLUMN shop.contact_notes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN shop.contact_notes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN shop.contact_notes.row_version IS 'เลขรุ่นของแถว กันการแก้ทับกัน';
CREATE INDEX contact_notes_by_shop ON shop.contact_notes (shop_id, created_at) WHERE archived_at IS NULL;
CREATE TRIGGER contact_notes_touch BEFORE UPDATE ON shop.contact_notes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.contact_notes ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy ให้ chounngang_app: ร้านไม่เห็น
GRANT SELECT, INSERT ON shop.contact_notes TO chounngang_admin;

-- ---------- A6 โปรค่าคอมชั่วคราว ----------
CREATE TABLE shop.commission_deals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  rate numeric(5,4) NOT NULL CHECK (rate BETWEEN 0 AND 1),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CHECK (ends_on >= starts_on)
);
COMMENT ON TABLE shop.commission_deals IS 'โปรค่าคอมชั่วคราวของร้าน (0058) · ใช้แทนอัตราปกติ (shops.commission_rate) กับการจองที่สร้างระหว่าง starts_on ถึง ends_on (เวลาไทย) แล้วกลับเป็นอัตราปกติเอง · ช่วงของร้านเดียวกันไม่ทับกัน (ตรวจที่ API) · ยกเลิกก่อนเริ่ม = archived_at ยกเลิกระหว่างโปร = ends_on เป็นเมื่อวาน';
COMMENT ON COLUMN shop.commission_deals.shop_id IS 'ร้านที่ได้โปร';
COMMENT ON COLUMN shop.commission_deals.rate IS 'อัตราค่าคอมช่วงโปร 0.1000 = 10%';
COMMENT ON COLUMN shop.commission_deals.starts_on IS 'วันแรกที่ใช้อัตราโปร (เวลาไทย)';
COMMENT ON COLUMN shop.commission_deals.ends_on IS 'วันสุดท้ายที่ใช้อัตราโปร (เวลาไทย) วันถัดไปกลับเป็นอัตราปกติ';
COMMENT ON COLUMN shop.commission_deals.reason IS 'เหตุผล 5–300 ตัวอักษร (ส่งให้ร้านในอีเมลด้วย) เช่น โปรร้านคู่ค้า ยอดเกิน 40 การจองต่อเดือน';
COMMENT ON COLUMN shop.commission_deals.archived_at IS 'เวลาที่ยกเลิกโปรก่อนเริ่ม (ไม่ลบจริง)';
COMMENT ON COLUMN shop.commission_deals.created_by IS 'ทีมงานที่ตั้ง';
COMMENT ON COLUMN shop.commission_deals.created_at IS 'เวลาที่ตั้ง';
COMMENT ON COLUMN shop.commission_deals.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN shop.commission_deals.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN shop.commission_deals.row_version IS 'เลขรุ่นของแถว กันการแก้ทับกัน';
CREATE INDEX commission_deals_by_shop ON shop.commission_deals (shop_id, starts_on) WHERE archived_at IS NULL;
CREATE TRIGGER commission_deals_touch BEFORE UPDATE ON shop.commission_deals FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.commission_deals ENABLE ROW LEVEL SECURITY;   -- ร้านเห็นผ่าน shop.commission_now เท่านั้น
GRANT SELECT, INSERT ON shop.commission_deals TO chounngang_admin;
GRANT UPDATE (ends_on, archived_at, updated_by, updated_at, row_version) ON shop.commission_deals TO chounngang_admin;
-- อัตราปกติของร้าน: เปลี่ยนจากหน้าร้านในหลังบ้าน (เหตุผลลง sys.audit_log)
GRANT UPDATE (commission_rate) ON shop.shops TO chounngang_admin;

-- อัตราที่ใช้กับการจองที่สร้างตอนนี้: โปรที่อยู่ในช่วงวันนี้ (เวลาไทย) ถ้ามี ไม่อย่างนั้นอัตราปกติของร้าน
CREATE FUNCTION shop.commission_now(p_shop uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(
    (SELECT d.rate FROM shop.commission_deals d
      WHERE d.shop_id = p_shop AND d.archived_at IS NULL
        AND (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN d.starts_on AND d.ends_on
      ORDER BY d.created_at DESC LIMIT 1),
    (SELECT s.commission_rate FROM shop.shops s WHERE s.id = p_shop))
$$;
COMMENT ON FUNCTION shop.commission_now(uuid) IS 'อัตราค่าคอมที่ใช้กับการจองที่สร้างตอนนี้ (0058): โปรในช่วงวันนี้ หรืออัตราปกติของร้าน';
REVOKE ALL ON FUNCTION shop.commission_now(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.commission_now(uuid) TO chounngang_app, chounngang_admin;

-- ---------- A7 ผลตรวจใบสมัคร ----------
ALTER TABLE shop.applications DROP CONSTRAINT applications_status_check;
ALTER TABLE shop.applications ADD CONSTRAINT applications_status_check CHECK (status IN ('new', 'contacted', 'needs_fix', 'approved', 'rejected'));
ALTER TABLE shop.applications
  ADD COLUMN fix_items text[] CHECK (cardinality(fix_items) BETWEEN 1 AND 10),
  ADD COLUMN review_message text CHECK (length(review_message) <= 1000),
  ADD COLUMN reject_reasons text[] CHECK (cardinality(reject_reasons) BETWEEN 1 AND 7),
  ADD COLUMN fix_due_at timestamptz,
  ADD COLUMN resent_at timestamptz;
COMMENT ON COLUMN shop.applications.status IS 'สถานะ · ค่า: new (ใหม่ หรือส่งกลับมาหลังแก้), contacted (ทีมติดต่อแล้ว), needs_fix (ส่งกลับให้แก้ รอผู้สมัคร), approved (อนุมัติ), rejected (ไม่อนุมัติ)';
COMMENT ON COLUMN shop.applications.fix_items IS 'สิ่งที่ต้องแก้ที่ส่งให้ผู้สมัคร (0058) เช่น {แนบทะเบียนพาณิชย์,เพิ่มรถให้ครบ 5 คัน} · มีเมื่อส่งกลับให้แก้';
COMMENT ON COLUMN shop.applications.review_message IS 'ข้อความถึงผู้สมัคร (0058) ส่งในอีเมลตามนี้ทุกคำ · ต่างจาก remark ที่เป็นบันทึกภายใน';
COMMENT ON COLUMN shop.applications.reject_reasons IS 'เหตุผลที่ไม่อนุมัติ (0058) รหัสจาก server/admin/shop-page.js REJECT_REASONS เช่น {docs,fleet}';
COMMENT ON COLUMN shop.applications.fix_due_at IS 'ต้องแก้แล้วส่งใหม่ภายใน (0058) เกินแล้วใบสมัครปิดเอง (ถือว่าไม่อนุมัติ) · มีเมื่อ needs_fix';
COMMENT ON COLUMN shop.applications.resent_at IS 'เวลาที่ผู้สมัครแก้แล้วส่งกลับมาครั้งล่าสุด (0058)';
GRANT UPDATE (fix_items, review_message, reject_reasons, fix_due_at) ON shop.applications TO chounngang_admin;

-- ผู้สมัครแก้แล้วส่งใหม่: กลับเป็น new ให้ทีมตรวจอีกครั้ง (ตารางนี้ไม่มี policy UPDATE ให้ผู้สมัคร จึงทำผ่านฟังก์ชันนี้)
CREATE FUNCTION shop.resend_application(p_id uuid, p_bikes integer, p_phone text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE a record;
BEGIN
  SELECT id, user_id, status, fix_due_at, archived_at INTO a FROM shop.applications WHERE id = p_id FOR UPDATE;
  IF a.id IS NULL OR a.archived_at IS NOT NULL OR a.user_id IS DISTINCT FROM app.user_id() THEN
    RAISE EXCEPTION 'unknown_application' USING ERRCODE = 'P0002';
  END IF;
  IF a.status <> 'needs_fix' THEN RAISE EXCEPTION 'not_needs_fix' USING ERRCODE = '55000'; END IF;
  IF a.fix_due_at < now() THEN RAISE EXCEPTION 'fix_expired' USING ERRCODE = '55000'; END IF;
  UPDATE shop.applications SET status = 'new', resent_at = now(), bike_count = p_bikes, phone = btrim(p_phone), updated_by = app.user_id()
   WHERE id = p_id;
  RETURN 'new';
END $$;
COMMENT ON FUNCTION shop.resend_application(uuid, integer, text) IS 'ผู้สมัครแก้แล้วส่งใบสมัครที่ถูกส่งกลับ (needs_fix) ให้ทีมตรวจอีกครั้ง ก่อน fix_due_at (0058)';
REVOKE ALL ON FUNCTION shop.resend_application(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.resend_application(uuid, integer, text) TO chounngang_app;

-- เอกสารของใบสมัคร: ระหว่างที่ส่งกลับให้แก้ ผู้สมัครแนบหรือเปลี่ยนเอกสารได้เหมือนตอนเปิดอยู่ (0021)
DROP POLICY application_documents_own_insert ON shop.application_documents;
CREATE POLICY application_documents_own_insert ON shop.application_documents FOR INSERT TO chounngang_app
  WITH CHECK (created_by = app.user_id() AND archived_at IS NULL AND purged_at IS NULL AND EXISTS (
    SELECT 1 FROM shop.applications a WHERE a.id = application_documents.application_id AND a.user_id = app.user_id()
      AND a.status IN ('new', 'contacted', 'needs_fix') AND a.archived_at IS NULL));
DROP POLICY application_documents_own_archive ON shop.application_documents;
CREATE POLICY application_documents_own_archive ON shop.application_documents FOR UPDATE TO chounngang_app
  USING (archived_at IS NULL AND EXISTS (
    SELECT 1 FROM shop.applications a WHERE a.id = application_documents.application_id AND a.user_id = app.user_id()
      AND a.status IN ('new', 'contacted', 'needs_fix') AND a.archived_at IS NULL))
  WITH CHECK (archived_at IS NOT NULL);
