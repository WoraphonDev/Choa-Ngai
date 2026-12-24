-- 0079 หน้าธุรกิจของร้านแยกเป็น 3 ส่วนที่ทีมงานตรวจแยกกัน (docs/FINANCE-PLAN.md, แบบ B ใน mockups/payment-method)
--   1) shop.business_profiles   ผู้ประกอบการ: ชื่อตามทะเบียน เลขภาษี สาขา และที่อยู่ที่เก็บช่องละค่า
--   2) shop.payout_accounts     บัญชีรับเงิน (ใหม่ ย้ายช่องบัญชีและหน้าสมุดบัญชีออกจาก business_profiles)
--   3) shop.vat_registrations   ทะเบียนภาษีมูลค่าเพิ่ม (ใหม่ แทน business_profiles.vat_registered): วันที่เริ่มจดและไฟล์ ภ.พ.20
--   เดิมทั้งหมดอยู่ในแถวเดียวและมีสถานะเดียว แก้ที่อยู่หรือแจ้งจด VAT ก็ทำให้บัญชีที่ตรวจผ่านแล้วกลับเป็นร่างและหยุดรับเงิน
--   ตอนนี้แต่ละส่วนมีสถานะของตัวเอง · ยกเว้นเปลี่ยนชื่อ เลขภาษี หรือประเภท: บัญชีและ VAT ที่ผ่านแล้วกลับไปรอตรวจ (ชื่อบัญชีและ ภ.พ.20 ต้องตรงกับทะเบียน)
--   ข้อมูลเดิมย้ายมาครบ: สถานะ ผู้ตรวจ และข้อความเดิมตามไปทั้งสองส่วน · ร้านที่เคยเลือก "จด VAT แล้ว" ได้แถวร่างใน vat_registrations รอวันที่และ ภ.พ.20
--   ที่อยู่เดิมที่เป็นข้อความเดียวแยกเองไม่ได้ จึงเก็บไว้ใน registered_address จนกว่าร้านจะกรอกแบบแยกช่อง

BEGIN;

-- ---------- 2) บัญชีรับเงิน ----------
CREATE TABLE shop.payout_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  payout_method text NOT NULL DEFAULT 'promptpay' CHECK (payout_method IN ('promptpay', 'bank')),
  promptpay_id text CHECK (promptpay_id ~ '^(0[0-9]{9}|[0-9]{13})$'),
  bank_code text,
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
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  verified_by uuid REFERENCES core.users (id),
  verified_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- ธนาคารกับเลขบัญชีมาคู่กัน · ไฟล์มีครบทุกช่องหรือไม่มีเลย และอยู่ในโฟลเดอร์ของร้านนี้
  CONSTRAINT payout_accounts_bank_pair CHECK ((bank_code IS NULL) = (bank_account_no IS NULL)),
  CONSTRAINT payout_accounts_book_all CHECK (num_nulls(book_key, book_name, book_mime, book_size, book_sha256) IN (0, 5)),
  CONSTRAINT payout_accounts_book_path CHECK (book_key ~ ('^private/shops/' || shop_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$')),
  -- ส่งให้ทีมตรวจได้เมื่อครบ: ชื่อบัญชี หน้าสมุดบัญชี และเลขของช่องทางที่เลือก
  CONSTRAINT payout_accounts_complete CHECK (status = 'draft' OR (account_name IS NOT NULL AND book_key IS NOT NULL
    AND (payout_method <> 'promptpay' OR promptpay_id IS NOT NULL) AND (payout_method <> 'bank' OR bank_account_no IS NOT NULL))),
  CONSTRAINT payout_accounts_submitted CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CONSTRAINT payout_accounts_verified CHECK (status NOT IN ('approved', 'rejected') OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT payout_accounts_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL)
);

-- ---------- 3) ทะเบียนภาษีมูลค่าเพิ่ม ----------
CREATE TABLE shop.vat_registrations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  registered_on date CHECK (registered_on >= '1992-01-01'),   -- ประเทศไทยเริ่มใช้ VAT 1 ม.ค. 2535
  doc_key text UNIQUE,
  doc_name text CHECK (length(doc_name) BETWEEN 1 AND 200),
  doc_mime text CHECK (doc_mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  doc_size integer CHECK (doc_size BETWEEN 1 AND 10485760),
  doc_sha256 text CHECK (doc_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  submitted_at timestamptz,
  review_note text CHECK (length(btrim(review_note)) BETWEEN 5 AND 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  verified_by uuid REFERENCES core.users (id),
  verified_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT vat_registrations_doc_all CHECK (num_nulls(doc_key, doc_name, doc_mime, doc_size, doc_sha256) IN (0, 5)),
  CONSTRAINT vat_registrations_doc_path CHECK (doc_key ~ ('^private/shops/' || shop_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$')),
  CONSTRAINT vat_registrations_complete CHECK (status = 'draft' OR (registered_on IS NOT NULL AND doc_key IS NOT NULL)),
  CONSTRAINT vat_registrations_submitted CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CONSTRAINT vat_registrations_verified CHECK (status NOT IN ('approved', 'rejected') OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT vat_registrations_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL)
);

-- ---------- 1) ผู้ประกอบการ: ที่อยู่ช่องละค่า ----------
ALTER TABLE shop.business_profiles
  ADD COLUMN house_no text CHECK (length(btrim(house_no)) BETWEEN 1 AND 30),
  ADD COLUMN moo text CHECK (length(btrim(moo)) BETWEEN 1 AND 10),
  ADD COLUMN building text CHECK (length(btrim(building)) BETWEEN 1 AND 120),
  ADD COLUMN soi text CHECK (length(btrim(soi)) BETWEEN 1 AND 80),
  ADD COLUMN road text CHECK (length(btrim(road)) BETWEEN 1 AND 80),
  ADD COLUMN subdistrict text CHECK (length(btrim(subdistrict)) BETWEEN 1 AND 80),
  ADD COLUMN district text CHECK (length(btrim(district)) BETWEEN 1 AND 80),
  ADD COLUMN province text CHECK (length(btrim(province)) BETWEEN 1 AND 80),
  ADD COLUMN postcode text CHECK (postcode ~ '^[1-9][0-9]{4}$');

-- ---------- ย้ายข้อมูลเดิม ----------
-- ตารางใหม่ยังไม่มี trigger ผู้สร้าง ผู้แก้ล่าสุด และ row_version จึงตามมาเหมือนเดิม · นับแถวก่อนเอาช่องเดิมออก ถ้าไม่ครบ migration หยุด
INSERT INTO shop.payout_accounts (shop_id, payout_method, promptpay_id, bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
    status, submitted_at, review_note, archived_at, created_by, created_at, updated_by, updated_at, verified_by, verified_at, row_version)
  SELECT shop_id, payout_method, promptpay_id, bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
    status, submitted_at, review_note, archived_at, created_by, created_at, updated_by, updated_at, verified_by, verified_at, row_version
  FROM shop.business_profiles;
INSERT INTO shop.vat_registrations (shop_id, status, created_by, created_at)
  SELECT shop_id, 'draft', created_by, now() FROM shop.business_profiles WHERE vat_registered AND archived_at IS NULL;

DO $$
DECLARE was bigint; now_n bigint; vat_was bigint; vat_n bigint;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE vat_registered AND archived_at IS NULL) INTO was, vat_was FROM shop.business_profiles;
  SELECT count(*) INTO now_n FROM shop.payout_accounts;
  SELECT count(*) INTO vat_n FROM shop.vat_registrations;
  IF was <> now_n OR vat_was <> vat_n THEN RAISE EXCEPTION 'business profiles were not all moved: % of %, vat % of %', now_n, was, vat_n, vat_was; END IF;
END $$;

-- เอาช่องที่ย้ายแล้วออก (constraint และ trigger ที่อ้างช่องเหล่านี้ออกก่อน) แล้วตั้งเงื่อนไข "ครบ" ของส่วนผู้ประกอบการใหม่
DROP TRIGGER business_profiles_bank_code_choice ON shop.business_profiles;
ALTER TABLE shop.business_profiles
  DROP CONSTRAINT business_profiles_complete,
  DROP CONSTRAINT business_profiles_bank_pair,
  DROP CONSTRAINT business_profiles_book_all,
  DROP CONSTRAINT business_profiles_book_key,
  DROP COLUMN vat_registered, DROP COLUMN payout_method, DROP COLUMN promptpay_id, DROP COLUMN bank_code, DROP COLUMN bank_account_no,
  DROP COLUMN account_name, DROP COLUMN book_key, DROP COLUMN book_name, DROP COLUMN book_mime, DROP COLUMN book_size, DROP COLUMN book_sha256,
  -- ช่องที่อยู่ที่ต้องมี กรอกครบทั้งห้าหรือว่างทั้งห้า · ข้อความเดิมหายไปเมื่อกรอกแบบแยกช่องแล้ว จึงมีที่อยู่ได้แบบเดียว
  ADD CONSTRAINT business_profiles_address_all CHECK (num_nulls(house_no, subdistrict, district, province, postcode) IN (0, 5)),
  ADD CONSTRAINT business_profiles_address_once CHECK (registered_address IS NULL OR num_nonnulls(house_no, moo, building, soi, road) = 0),
  ADD CONSTRAINT business_profiles_complete CHECK (status = 'draft' OR (legal_name IS NOT NULL AND tax_id IS NOT NULL
    AND (house_no IS NOT NULL OR registered_address IS NOT NULL)));

-- ---------- คำอธิบาย ----------
COMMENT ON TABLE shop.business_profiles IS 'ผู้ประกอบการของร้าน: ชื่อตามทะเบียน เลขภาษี ที่อยู่ (0053, 0079) · ร้านละ 1 แถวที่ใช้อยู่ · เจ้าของร้านกรอก ทีมงานตรวจ · บัญชีรับเงินอยู่ที่ shop.payout_accounts VAT อยู่ที่ shop.vat_registrations';
COMMENT ON COLUMN shop.business_profiles.registered_address IS 'ที่อยู่ตามทะเบียนแบบข้อความเดียวที่กรอกไว้ก่อน 0079 · ว่างเมื่อกรอกแบบแยกช่องแล้ว · แถวใหม่ไม่ใช้';
COMMENT ON COLUMN shop.business_profiles.house_no IS 'บ้านเลขที่ตามทะเบียน (จำเป็น)';
COMMENT ON COLUMN shop.business_profiles.moo IS 'หมู่ที่ (ถ้ามี) เก็บเฉพาะเลข คำว่า "หมู่ที่" เติมตอนแสดง (src/data/address.js)';
COMMENT ON COLUMN shop.business_profiles.building IS 'อาคารหรือหมู่บ้าน (ถ้ามี)';
COMMENT ON COLUMN shop.business_profiles.soi IS 'ซอย (ถ้ามี) เก็บโดยไม่มีคำว่า "ซอย"';
COMMENT ON COLUMN shop.business_profiles.road IS 'ถนน (ถ้ามี) เก็บโดยไม่มีคำว่า "ถนน"';
COMMENT ON COLUMN shop.business_profiles.subdistrict IS 'ตำบล/แขวง เลือกจากรายการของอำเภอ (src/data/thai-places.json)';
COMMENT ON COLUMN shop.business_profiles.district IS 'อำเภอ/เขต เลือกจากรายการของจังหวัด';
COMMENT ON COLUMN shop.business_profiles.province IS 'จังหวัด';
COMMENT ON COLUMN shop.business_profiles.postcode IS 'รหัสไปรษณีย์ 5 หลัก เติมให้ตามตำบล แก้ได้';
COMMENT ON COLUMN shop.business_profiles.status IS 'ผลตรวจข้อมูลผู้ประกอบการ: draft = ยังไม่ได้ส่ง · submitted = รอทีมงานตรวจ · approved = ตรวจผ่าน · rejected = ส่งกลับให้แก้ (review_note)';

COMMENT ON TABLE shop.payout_accounts IS 'บัญชีที่รับเงินค่าเช่าของร้าน (0079) · ร้านละ 1 แถวที่ใช้อยู่ · โอนเงินเข้าเฉพาะบัญชีที่ status = approved · แก้แล้วต้องตรวจใหม่';
COMMENT ON COLUMN shop.payout_accounts.payout_method IS 'ช่องทางหลักที่รับเงิน: promptpay (แนะนำ) หรือ bank';
COMMENT ON COLUMN shop.payout_accounts.promptpay_id IS 'พร้อมเพย์: เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก';
COMMENT ON COLUMN shop.payout_accounts.bank_code IS 'ธนาคาร · รหัสใน catalog.choices รายการ bank (ตรวจด้วย trigger) · บังคับเมื่อเลือก bank เป็นบัญชีสำรองเมื่อเลือก promptpay';
COMMENT ON COLUMN shop.payout_accounts.bank_account_no IS 'เลขบัญชี ตัวเลขล้วน';
COMMENT ON COLUMN shop.payout_accounts.account_name IS 'ชื่อบัญชีที่รับเงิน ต้องตรงกับชื่อตามทะเบียน (ทีมงานตรวจกับหน้าสมุดบัญชี)';
COMMENT ON COLUMN shop.payout_accounts.book_key IS 'หน้าสมุดบัญชีหรือหน้าแอปที่เห็นชื่อและเลขบัญชี: private/shops/<shop_id>/<uuid>.pdf|jpg|png อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN shop.payout_accounts.book_name IS 'ชื่อไฟล์เดิมจากเครื่องของร้าน (ไว้แสดงเท่านั้น)';
COMMENT ON COLUMN shop.payout_accounts.book_size IS 'ขนาดไฟล์ที่เก็บจริง ไม่เกิน 10 MB (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)';
COMMENT ON COLUMN shop.payout_accounts.book_sha256 IS 'hash ของไฟล์ที่เก็บ';
COMMENT ON COLUMN shop.payout_accounts.status IS 'draft = ยังไม่ได้ส่ง · submitted = รอทีมงานตรวจ · approved = ตรวจผ่าน ใช้โอนเงินได้ · rejected = ส่งกลับให้แก้ (review_note)';
COMMENT ON COLUMN shop.payout_accounts.submitted_at IS 'ส่งให้ทีมงานตรวจครั้งล่าสุดเมื่อไร';
COMMENT ON COLUMN shop.payout_accounts.review_note IS 'เหตุผลที่ทีมงานส่งกลับ (ร้านเห็น) · ล้างเมื่อร้านส่งใหม่';

COMMENT ON TABLE shop.vat_registrations IS 'การจดทะเบียนภาษีมูลค่าเพิ่มของร้าน (0079) · แถวที่ approved และยังไม่ปิด = ร้านออกใบกำกับภาษีได้ · ส่งใบใหม่เป็นแถวใหม่ ใบเดิมยังใช้ได้จนกว่าใบใหม่ผ่าน · ไม่มีแถว = ไม่ได้จด';
COMMENT ON COLUMN shop.vat_registrations.registered_on IS 'วันที่เริ่มจดทะเบียนตามใบ ภ.พ.20 · ไม่เกินวันนี้ (API ตรวจ)';
COMMENT ON COLUMN shop.vat_registrations.doc_key IS 'ไฟล์ใบทะเบียนภาษีมูลค่าเพิ่ม (ภ.พ.20): private/shops/<shop_id>/<uuid>.pdf|jpg|png อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN shop.vat_registrations.doc_name IS 'ชื่อไฟล์เดิมจากเครื่องของร้าน (ไว้แสดงเท่านั้น)';
COMMENT ON COLUMN shop.vat_registrations.doc_size IS 'ขนาดไฟล์ที่เก็บจริง ไม่เกิน 10 MB (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)';
COMMENT ON COLUMN shop.vat_registrations.doc_sha256 IS 'hash ของไฟล์ที่เก็บ';
COMMENT ON COLUMN shop.vat_registrations.status IS 'draft = ยังไม่ได้ส่ง ภ.พ.20 · submitted = รอทีมงานตรวจ · approved = ตรวจผ่าน · rejected = ส่งกลับให้แก้ (review_note)';
COMMENT ON COLUMN shop.vat_registrations.submitted_at IS 'ส่งให้ทีมงานตรวจครั้งล่าสุดเมื่อไร';
COMMENT ON COLUMN shop.vat_registrations.review_note IS 'เหตุผลที่ทีมงานส่งกลับ (ร้านเห็น) · ล้างเมื่อร้านส่งใหม่';
COMMENT ON COLUMN shop.vat_registrations.archived_at IS 'เลิกใช้เมื่อ: ร้านแจ้งว่าไม่ได้จด VAT แล้ว หรือใบใหม่ผ่านการตรวจมาแทน';

-- ---------- index และ trigger ----------
CREATE UNIQUE INDEX payout_accounts_one_per_shop ON shop.payout_accounts (shop_id) WHERE archived_at IS NULL;
CREATE INDEX payout_accounts_to_review ON shop.payout_accounts (submitted_at) WHERE status = 'submitted' AND archived_at IS NULL;
CREATE INDEX vat_registrations_shop_id_idx ON shop.vat_registrations (shop_id);
CREATE UNIQUE INDEX vat_registrations_one_in_force ON shop.vat_registrations (shop_id) WHERE status = 'approved' AND archived_at IS NULL;
CREATE UNIQUE INDEX vat_registrations_one_open ON shop.vat_registrations (shop_id) WHERE status <> 'approved' AND archived_at IS NULL;
CREATE INDEX vat_registrations_to_review ON shop.vat_registrations (submitted_at) WHERE status = 'submitted' AND archived_at IS NULL;

CREATE TRIGGER payout_accounts_touch BEFORE UPDATE ON shop.payout_accounts FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER vat_registrations_touch BEFORE UPDATE ON shop.vat_registrations FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER payout_accounts_bank_code_choice BEFORE INSERT OR UPDATE OF bank_code ON shop.payout_accounts FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('bank', 'bank_code');

-- เปลี่ยนชื่อ เลขภาษี หรือประเภท: บัญชีและ ภ.พ.20 ที่ผ่านแล้วเคยตรวจกับชื่อและเลขเดิม จึงกลับไปรอตรวจ ไม่ว่าแก้จากที่ไหน
CREATE FUNCTION shop.recheck_business_parts() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE shop.payout_accounts SET status = 'submitted', submitted_at = now(), verified_by = NULL, verified_at = NULL
   WHERE shop_id = NEW.shop_id AND archived_at IS NULL AND status = 'approved';
  -- มี ภ.พ.20 ใบใหม่รออยู่แล้ว: ใบเดิมปิดไป เหลือใบใหม่ให้ตรวจใบเดียว
  UPDATE shop.vat_registrations v SET archived_at = now()
   WHERE v.shop_id = NEW.shop_id AND v.archived_at IS NULL AND v.status = 'approved'
     AND EXISTS (SELECT 1 FROM shop.vat_registrations o WHERE o.shop_id = NEW.shop_id AND o.archived_at IS NULL AND o.status <> 'approved');
  UPDATE shop.vat_registrations SET status = 'submitted', submitted_at = now(), verified_by = NULL, verified_at = NULL
   WHERE shop_id = NEW.shop_id AND archived_at IS NULL AND status = 'approved';
  RETURN NULL;
END $$;
COMMENT ON FUNCTION shop.recheck_business_parts() IS 'ชื่อตามทะเบียนหรือเลขภาษีเปลี่ยน: บัญชีรับเงินและ VAT ที่อนุมัติแล้วกลับไปรอทีมงานตรวจ (0079)';
CREATE TRIGGER business_profiles_recheck_parts AFTER UPDATE OF entity_type, legal_name, tax_id ON shop.business_profiles FOR EACH ROW
  WHEN ((OLD.entity_type, OLD.legal_name, OLD.tax_id) IS DISTINCT FROM (NEW.entity_type, NEW.legal_name, NEW.tax_id))
  EXECUTE FUNCTION shop.recheck_business_parts();

-- ---------- สิทธิ์ ----------
ALTER TABLE shop.payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop.vat_registrations ENABLE ROW LEVEL SECURITY;

-- เจ้าของร้าน (chounngang_app): เห็นและแก้ของร้านตัวเอง · ตั้งได้แค่ร่างหรือส่งตรวจ อนุมัติเองไม่ได้
GRANT UPDATE (house_no, moo, building, soi, road, subdistrict, district, province, postcode) ON shop.business_profiles TO chounngang_app;
GRANT SELECT, INSERT ON shop.payout_accounts, shop.vat_registrations TO chounngang_app;
GRANT UPDATE (payout_method, promptpay_id, bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
              status, submitted_at, review_note, verified_by, verified_at, updated_by, updated_at, row_version) ON shop.payout_accounts TO chounngang_app;
GRANT UPDATE (registered_on, doc_key, doc_name, doc_mime, doc_size, doc_sha256,
              status, submitted_at, review_note, archived_at, verified_by, verified_at, updated_by, updated_at, row_version) ON shop.vat_registrations TO chounngang_app;

DROP POLICY business_profiles_owner_insert ON shop.business_profiles;   -- ส่งตรวจได้ในครั้งเดียว ไม่ต้องบันทึกร่างก่อน
CREATE POLICY business_profiles_owner_insert ON shop.business_profiles FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND status IN ('draft', 'submitted') AND review_note IS NULL
              AND verified_by IS NULL AND verified_at IS NULL AND archived_at IS NULL);

CREATE POLICY payout_accounts_owner_read ON shop.payout_accounts FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner');
CREATE POLICY payout_accounts_owner_insert ON shop.payout_accounts FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND status IN ('draft', 'submitted') AND review_note IS NULL
              AND verified_by IS NULL AND verified_at IS NULL AND archived_at IS NULL);
CREATE POLICY payout_accounts_owner_update ON shop.payout_accounts FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND archived_at IS NULL)
  WITH CHECK (shop_id = app.shop_id() AND status IN ('draft', 'submitted') AND verified_by IS NULL AND verified_at IS NULL
              AND (status = 'draft' OR review_note IS NULL));

CREATE POLICY vat_registrations_owner_read ON shop.vat_registrations FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner');
CREATE POLICY vat_registrations_owner_insert ON shop.vat_registrations FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND status IN ('draft', 'submitted') AND review_note IS NULL
              AND verified_by IS NULL AND verified_at IS NULL AND archived_at IS NULL);
-- แถวที่ผ่านแล้ว ร้านทำได้อย่างเดียวคือปิด (แจ้งว่าไม่ได้จด VAT แล้ว)
CREATE POLICY vat_registrations_owner_update ON shop.vat_registrations FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() = 'owner' AND archived_at IS NULL)
  WITH CHECK (shop_id = app.shop_id() AND (archived_at IS NOT NULL
              OR (status IN ('draft', 'submitted') AND verified_by IS NULL AND verified_at IS NULL AND (status = 'draft' OR review_note IS NULL))));

-- หลังบ้าน (chounngang_admin, BYPASSRLS): อ่าน · อนุมัติหรือส่งกลับ · ใบ ภ.พ.20 ใหม่ผ่านแล้วปิดใบเดิม · การเปิดดูไฟล์บันทึกลง sys.audit_log
GRANT SELECT ON shop.payout_accounts, shop.vat_registrations TO chounngang_admin;
GRANT UPDATE (status, review_note, verified_by, verified_at, updated_by, updated_at, row_version) ON shop.payout_accounts TO chounngang_admin;
GRANT UPDATE (status, review_note, archived_at, verified_by, verified_at, updated_by, updated_at, row_version) ON shop.vat_registrations TO chounngang_admin;

-- งานเบื้องหลัง (chounngang_worker): อ่าน ใช้กับรอบโอนเงินและใบกำกับภาษีเมื่อเริ่มทำ (docs/FINANCE-PLAN.md)
GRANT SELECT ON shop.payout_accounts, shop.vat_registrations TO chounngang_worker;

COMMIT;
