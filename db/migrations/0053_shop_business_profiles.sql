-- 0053 ข้อมูลผู้ประกอบการและบัญชีรับเงินของร้าน (docs/CONTENT-AUDIT.md S1 + S2 + A1)
--   ใช้ออกเอกสารภาษีค่าคอมมิชชันในชื่อร้าน และโอนเงินค่าเช่าที่ลูกค้าจ่ายออนไลน์ให้ร้าน (docs/FINANCE-PLAN.md)
--   ร้านละ 1 แถว · เฉพาะเจ้าของร้าน (owner) เห็นและแก้ · ทีมงานตรวจในหลังบ้าน แล้วอนุมัติหรือส่งกลับพร้อมเหตุผล
--   แก้ข้อมูลอะไรก็ตามหลังส่งหรือหลังอนุมัติ = กลับเป็นร่าง (draft) ต้องส่งให้ทีมตรวจใหม่ ระหว่างนั้นยังไม่โอนเงินเข้าบัญชีนี้
--   ทุกการแก้ ส่ง อนุมัติ ส่งกลับ และเปิดดูไฟล์ เก็บใน sys.audit_log (ก่อน → หลัง)
--   หน้าสมุดบัญชีอยู่ในพื้นที่ส่วนตัวของ storage (private/shops/<shop_id>/<uuid>.pdf|jpg|png, server/lib/storage.js)
--   ไม่มีที่อยู่สาธารณะ เปลี่ยนไฟล์แล้วไฟล์เดิมถูกลบทันที

CREATE TABLE shop.business_profiles (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  entity_type text NOT NULL DEFAULT 'person' CHECK (entity_type IN ('person', 'company')),
  legal_name text CHECK (length(btrim(legal_name)) BETWEEN 2 AND 200),
  tax_id text CHECK (tax_id ~ '^[0-9]{13}$'),
  branch_code text NOT NULL DEFAULT '00000' CHECK (branch_code ~ '^[0-9]{5}$'),
  vat_registered boolean NOT NULL DEFAULT false,
  registered_address text CHECK (length(btrim(registered_address)) BETWEEN 10 AND 500),
  payout_method text NOT NULL DEFAULT 'promptpay' CHECK (payout_method IN ('promptpay', 'bank')),
  promptpay_id text CHECK (promptpay_id ~ '^(0[0-9]{9}|[0-9]{13})$'),
  bank_code text CHECK (bank_code IN ('bbl', 'kbank', 'ktb', 'scb', 'bay', 'ttb', 'gsb', 'baac', 'ghb', 'kkp', 'cimb', 'uob', 'lhb', 'tisco', 'icbc')),
  bank_account_no text CHECK (bank_account_no ~ '^[0-9]{10,15}$'),
  account_name text CHECK (length(btrim(account_name)) BETWEEN 2 AND 200),
  book_key text UNIQUE,
  book_name text CHECK (length(book_name) BETWEEN 1 AND 200),
  book_mime text CHECK (book_mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  book_size integer CHECK (book_size BETWEEN 1 AND 10485760),
  book_sha256 text CHECK (book_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  submitted_at timestamptz,
  review_note text CHECK (length(btrim(review_note)) BETWEEN 5 AND 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  verified_by uuid REFERENCES core.users (id),
  verified_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- ธนาคารกับเลขบัญชีมาคู่กัน · ไฟล์สมุดบัญชีมีครบทุกช่องหรือไม่มีเลย และอยู่ในโฟลเดอร์ของร้านนี้
  CONSTRAINT business_profiles_bank_pair CHECK ((bank_code IS NULL) = (bank_account_no IS NULL)),
  CONSTRAINT business_profiles_book_all CHECK (num_nulls(book_key, book_name, book_mime, book_size, book_sha256) IN (0, 5)),
  CONSTRAINT business_profiles_book_key CHECK (book_key ~ ('^private/shops/' || shop_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$')),
  -- ส่งให้ทีมตรวจได้เมื่อกรอกครบ: ชื่อ เลขภาษี ที่อยู่ ชื่อบัญชี หน้าสมุดบัญชี และช่องของช่องทางที่เลือก
  CONSTRAINT business_profiles_complete CHECK (status = 'draft' OR (
    legal_name IS NOT NULL AND tax_id IS NOT NULL AND registered_address IS NOT NULL AND account_name IS NOT NULL AND book_key IS NOT NULL
    AND (payout_method <> 'promptpay' OR promptpay_id IS NOT NULL)
    AND (payout_method <> 'bank' OR bank_account_no IS NOT NULL))),
  CONSTRAINT business_profiles_submitted CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CONSTRAINT business_profiles_verified CHECK (status NOT IN ('approved', 'rejected') OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT business_profiles_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL)
);
COMMENT ON TABLE shop.business_profiles IS 'ข้อมูลผู้ประกอบการและบัญชีรับเงินของร้าน (0053) · ร้านละ 1 แถวที่ใช้อยู่ · เจ้าของร้านกรอก ทีมงานตรวจ · แก้หลังส่งหรือหลังอนุมัติ = กลับเป็นร่าง';
COMMENT ON COLUMN shop.business_profiles.entity_type IS 'person = บุคคลธรรมดา (ทะเบียนพาณิชย์) · company = นิติบุคคล (บริษัท ห้างหุ้นส่วน)';
COMMENT ON COLUMN shop.business_profiles.legal_name IS 'ชื่อตามทะเบียน (บุคคล: ชื่อ-นามสกุลเจ้าของ · นิติบุคคล: ชื่อบริษัทเต็ม) ใช้ในเอกสารภาษี';
COMMENT ON COLUMN shop.business_profiles.tax_id IS 'เลขประจำตัวผู้เสียภาษี 13 หลัก (บุคคล = เลขบัตรประชาชน) · API ตรวจหลักสุดท้าย (server/lib/business.js)';
COMMENT ON COLUMN shop.business_profiles.branch_code IS 'รหัสสาขา 5 หลัก · 00000 = สำนักงานใหญ่';
COMMENT ON COLUMN shop.business_profiles.vat_registered IS 'จดทะเบียนภาษีมูลค่าเพิ่มแล้วหรือไม่ (มีผลกับใบกำกับภาษีค่าคอมมิชชัน)';
COMMENT ON COLUMN shop.business_profiles.registered_address IS 'ที่อยู่ตามทะเบียน (อาจไม่ใช่ที่ตั้งร้าน)';
COMMENT ON COLUMN shop.business_profiles.payout_method IS 'ช่องทางหลักที่รับเงิน: promptpay (แนะนำ) หรือ bank';
COMMENT ON COLUMN shop.business_profiles.promptpay_id IS 'พร้อมเพย์: เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก';
COMMENT ON COLUMN shop.business_profiles.bank_code IS 'ธนาคาร (บังคับเมื่อเลือก bank · เป็นบัญชีสำรองเมื่อเลือก promptpay)';
COMMENT ON COLUMN shop.business_profiles.bank_account_no IS 'เลขบัญชี ตัวเลขล้วน';
COMMENT ON COLUMN shop.business_profiles.account_name IS 'ชื่อบัญชีที่รับเงิน ต้องตรงกับชื่อตามทะเบียน (ทีมงานตรวจกับหน้าสมุดบัญชี)';
COMMENT ON COLUMN shop.business_profiles.book_key IS 'หน้าสมุดบัญชีหรือหน้าแอปที่เห็นชื่อและเลขบัญชี: private/shops/<shop_id>/<uuid>.pdf|jpg|png อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN shop.business_profiles.book_name IS 'ชื่อไฟล์เดิมจากเครื่องของร้าน (ไว้แสดงเท่านั้น)';
COMMENT ON COLUMN shop.business_profiles.book_size IS 'ขนาดไฟล์ที่เก็บจริง ไม่เกิน 10 MB (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)';
COMMENT ON COLUMN shop.business_profiles.book_sha256 IS 'hash ของไฟล์ที่เก็บ';
COMMENT ON COLUMN shop.business_profiles.status IS 'draft = ร้านกำลังกรอกหรือแก้ · submitted = รอทีมงานตรวจ · approved = ตรวจผ่าน ใช้โอนเงินได้ · rejected = ส่งกลับให้แก้ (review_note)';
COMMENT ON COLUMN shop.business_profiles.submitted_at IS 'ร้านกด "ส่งให้ทีมตรวจ" ครั้งล่าสุดเมื่อไร';
COMMENT ON COLUMN shop.business_profiles.review_note IS 'เหตุผลที่ทีมงานส่งกลับ (ร้านเห็น) · ล้างเมื่อร้านส่งใหม่';
CREATE UNIQUE INDEX business_profiles_one_per_shop ON shop.business_profiles (shop_id) WHERE archived_at IS NULL;
CREATE INDEX business_profiles_to_review ON shop.business_profiles (submitted_at) WHERE status = 'submitted' AND archived_at IS NULL;
CREATE TRIGGER business_profiles_touch BEFORE UPDATE ON shop.business_profiles FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.business_profiles ENABLE ROW LEVEL SECURITY;

-- 1) เจ้าของร้าน (chounngang_app): เห็นและแก้ของร้านตัวเอง · ตั้งได้แค่ร่างหรือส่งตรวจ อนุมัติเองไม่ได้
GRANT SELECT, INSERT ON shop.business_profiles TO chounngang_app;
GRANT UPDATE (entity_type, legal_name, tax_id, branch_code, vat_registered, registered_address, payout_method, promptpay_id,
              bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
              status, submitted_at, review_note, verified_by, verified_at, updated_by, updated_at, row_version)
  ON shop.business_profiles TO chounngang_app;
CREATE POLICY business_profiles_owner_read ON shop.business_profiles FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner');
CREATE POLICY business_profiles_owner_insert ON shop.business_profiles FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND status = 'draft' AND verified_by IS NULL AND archived_at IS NULL);
CREATE POLICY business_profiles_owner_update ON shop.business_profiles FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND archived_at IS NULL)
  WITH CHECK (shop_id = app.shop_id() AND status IN ('draft', 'submitted') AND verified_by IS NULL AND verified_at IS NULL
              AND (status = 'draft' OR review_note IS NULL));

-- 2) หลังบ้าน (chounngang_admin, BYPASSRLS): อ่าน · อนุมัติหรือส่งกลับ · การเปิดดูไฟล์บันทึกลง sys.audit_log
GRANT SELECT ON shop.business_profiles TO chounngang_admin;
GRANT UPDATE (status, review_note, verified_by, verified_at, updated_by, updated_at, row_version) ON shop.business_profiles TO chounngang_admin;

-- 3) งานเบื้องหลัง (chounngang_worker): อ่าน ใช้กับรอบโอนเงินให้ร้านเมื่อเริ่มทำ (docs/FINANCE-PLAN.md)
GRANT SELECT ON shop.business_profiles TO chounngang_worker;
