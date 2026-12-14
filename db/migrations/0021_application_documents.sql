-- 0021 เอกสารของร้านที่สมัคร (แบบ B ของข้อ 11): ส่งใบสมัครสั้นก่อน แล้วแนบเอกสารในหน้าสถานะใบสมัคร (/partner/#/join)
--   บัตรประชาชนเจ้าของร้าน (จำเป็น) · ทะเบียนพาณิชย์หรือหนังสือรับรองบริษัท (จำเป็น) · ตัวอย่างประกันภัยรถ (ถ้ามี)
--   ไฟล์อยู่ในพื้นที่ส่วนตัวของ storage (private/applications/<ใบสมัคร>/<uuid>.pdf|jpg|png, server/lib/storage.js)
--   ไม่มีที่อยู่สาธารณะ หลังบ้านอ่านผ่าน API ของตัวเองเท่านั้น และทุกการเปิดดูบันทึกลง sys.audit_log
--   ผู้สมัครส่ง เปลี่ยน หรือเอาออกได้เฉพาะตอนใบสมัครยังเปิดอยู่ (new, contacted) · ไม่มีใครลบแถว (DELETE) ใช้ archived_at แทน
--   ไฟล์ถูกลบจาก storage (purged_at) เมื่อผู้สมัครเอาออกหรือเปลี่ยนไฟล์ และเมื่อพ้น 90 วันหลังอนุมัติ/ไม่อนุมัติ
--   (งานตามเวลาใน server/reminders.js → purgeDocuments ใน server/lib/documents.js ใช้ chounngang_worker)

CREATE TABLE shop.application_documents (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  application_id uuid NOT NULL REFERENCES shop.applications (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('id', 'business', 'insurance')),
  storage_key text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  mime text NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid NOT NULL DEFAULT app.user_id() REFERENCES core.users (id),
  archived_at timestamptz,
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- ไฟล์อยู่ในโฟลเดอร์ของใบสมัครนี้เท่านั้น และนามสกุลตรงกับชนิดไฟล์
  CONSTRAINT application_documents_key_check CHECK (storage_key ~ ('^private/applications/' || application_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$')),
  CONSTRAINT application_documents_ext_check CHECK (right(storage_key, 4) = CASE mime WHEN 'application/pdf' THEN '.pdf' WHEN 'image/jpeg' THEN '.jpg' ELSE '.png' END),
  CONSTRAINT application_documents_purged_check CHECK (purged_at IS NULL OR archived_at IS NOT NULL)
);
COMMENT ON TABLE shop.application_documents IS 'เอกสารที่ร้านที่สมัครแนบในหน้าสถานะใบสมัคร (0021) · ชนิดละ 1 ไฟล์ที่ใช้อยู่ (archived_at ว่าง) · ไฟล์อยู่ใน storage ส่วนตัว ไม่มีที่อยู่สาธารณะ';
COMMENT ON COLUMN shop.application_documents.kind IS 'id = บัตรประชาชนเจ้าของร้าน (จำเป็น) · business = ทะเบียนพาณิชย์หรือหนังสือรับรองบริษัท (จำเป็น) · insurance = ตัวอย่างประกันภัยรถ (ถ้ามี)';
COMMENT ON COLUMN shop.application_documents.storage_key IS 'private/applications/<application_id>/<uuid>.pdf|jpg|png (server/lib/storage.js PRIVATE_KEY) อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN shop.application_documents.file_name IS 'ชื่อไฟล์เดิมจากเครื่องผู้สมัคร (ไว้แสดงเท่านั้น)';
COMMENT ON COLUMN shop.application_documents.byte_size IS 'ขนาดไฟล์ที่เก็บจริง (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม PDF เก็บตามที่ส่งมา) ไม่เกิน 10 MB';
COMMENT ON COLUMN shop.application_documents.sha256 IS 'hash ของไฟล์ที่เก็บ';
COMMENT ON COLUMN shop.application_documents.archived_at IS 'ผู้สมัครเอาออกหรือเปลี่ยนไฟล์ หรือพ้นกำหนดเก็บ · แถวยังอยู่เป็นประวัติ';
COMMENT ON COLUMN shop.application_documents.purged_at IS 'เวลาที่ลบไฟล์ออกจาก storage แล้ว (เปิดดูไม่ได้อีก)';
CREATE UNIQUE INDEX application_documents_one_per_kind ON shop.application_documents (application_id, kind) WHERE archived_at IS NULL;
CREATE INDEX application_documents_application_idx ON shop.application_documents (application_id, created_at);
CREATE INDEX application_documents_to_purge_idx ON shop.application_documents (application_id) WHERE purged_at IS NULL;
CREATE TRIGGER application_documents_touch BEFORE UPDATE ON shop.application_documents FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.application_documents ENABLE ROW LEVEL SECURITY;

-- 1) ผู้สมัคร (chounngang_app): เห็นเอกสารของใบสมัครตัวเอง · แนบและเอาออกได้เฉพาะใบที่ยังเปิดอยู่
--    (เงื่อนไขอ่าน shop.applications ผ่าน RLS ของตารางนั้นอีกชั้น: เห็นแค่ใบของตัวเอง)
GRANT SELECT, INSERT ON shop.application_documents TO chounngang_app;
GRANT UPDATE (archived_at, updated_by, updated_at, row_version) ON shop.application_documents TO chounngang_app;
CREATE POLICY application_documents_own_read ON shop.application_documents FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT 1 FROM shop.applications a WHERE a.id = application_id AND a.user_id = app.user_id()));
CREATE POLICY application_documents_own_insert ON shop.application_documents FOR INSERT TO chounngang_app
  WITH CHECK (uploaded_by = app.user_id() AND archived_at IS NULL AND purged_at IS NULL
              AND EXISTS (SELECT 1 FROM shop.applications a WHERE a.id = application_id AND a.user_id = app.user_id()
                            AND a.status IN ('new', 'contacted') AND a.archived_at IS NULL));
CREATE POLICY application_documents_own_archive ON shop.application_documents FOR UPDATE TO chounngang_app
  USING (archived_at IS NULL
         AND EXISTS (SELECT 1 FROM shop.applications a WHERE a.id = application_id AND a.user_id = app.user_id()
                       AND a.status IN ('new', 'contacted') AND a.archived_at IS NULL))
  WITH CHECK (archived_at IS NOT NULL);

-- 2) หลังบ้าน (chounngang_admin, BYPASSRLS): อ่านอย่างเดียว · การเปิดดูไฟล์บันทึกลง sys.audit_log (ให้สิทธิ์ INSERT ไว้แล้วใน 0013)
GRANT SELECT ON shop.application_documents TO chounngang_admin;

-- 3) งานเบื้องหลัง (chounngang_worker, BYPASSRLS): ลบไฟล์ที่พ้นกำหนดเก็บ แล้วตั้ง archived_at / purged_at · ไม่มี DELETE
GRANT SELECT ON shop.application_documents TO chounngang_worker;
GRANT UPDATE (archived_at, purged_at, updated_by, updated_at, row_version) ON shop.application_documents TO chounngang_worker;
