-- 0082 คำขอใบกำกับภาษีเต็มรูป (docs/FINANCE-PLAN.md ขั้นที่ 3, mockups/payment-method)
--   ลูกค้าขอตอนจองหรือในหน้าการจองจนถึงวันคืนรถ · ร้านเป็นผู้ออกเอกสารเอง (แบบฟอร์มของเราหรือแนบ PDF ของร้าน)
--   1) booking.tax_invoices      การจองละ 1 คำขอที่ใช้อยู่: ผู้ซื้อ (ที่อยู่ช่องละค่า) สถานะ และเอกสารที่ออกแล้ว
--   2) shop.tax_seller            ชื่อ เลขภาษี ที่อยู่ของร้านที่ขึ้นในเอกสาร · เจ้าของและผู้จัดการของร้านนั้นเท่านั้น
--   3) booking.money_on           วันที่ร้านได้รับเงินของการจอง (ใบกำกับภาษีออกได้ตั้งแต่วันนั้น)
--   4) booking.tax_invoice_can    วันนั้นอยู่ในช่วงที่ร้านจด VAT และทีมงานตรวจ ภ.พ.20 ผ่านแล้วหรือไม่
--   5) booking.open_tax_invoice   เปิดเอกสารที่ออกแล้วจากลิงก์ในอีเมล (ฝ่ายบัญชีของผู้ซื้ออาจไม่มีบัญชีเช่าง่าย)
--   6) booking.customer_language  ภาษาอีเมลของลูกค้า เมื่อร้านเป็นคนกดส่ง
--   7) เรื่องใหม่ในการแจ้งเตือนของร้าน: tax_invoice
--   ข้อมูลผู้ซื้อมีเลขบัตรประชาชน: พนักงานร้าน ทีมงาน และงานเบื้องหลังไม่เห็น · ลบออกเมื่อลูกค้าไม่รับเอกสารแล้ว

BEGIN;

CREATE TABLE booking.tax_invoices (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  buyer_type text NOT NULL CHECK (buyer_type IN ('person', 'company')),
  buyer_name text CHECK (length(btrim(buyer_name)) BETWEEN 2 AND 200),
  buyer_tax_id text CHECK (buyer_tax_id ~ '^[0-9]{13}$'),
  buyer_branch_code text NOT NULL DEFAULT '00000' CHECK (buyer_branch_code ~ '^[0-9]{5}$'),
  house_no text CHECK (length(btrim(house_no)) BETWEEN 1 AND 30),
  moo text CHECK (length(btrim(moo)) BETWEEN 1 AND 10),
  building text CHECK (length(btrim(building)) BETWEEN 1 AND 120),
  soi text CHECK (length(btrim(soi)) BETWEEN 1 AND 80),
  road text CHECK (length(btrim(road)) BETWEEN 1 AND 80),
  subdistrict text CHECK (length(btrim(subdistrict)) BETWEEN 1 AND 80),
  district text CHECK (length(btrim(district)) BETWEEN 1 AND 80),
  province text CHECK (length(btrim(province)) BETWEEN 1 AND 80),
  postcode text CHECK (postcode ~ '^[1-9][0-9]{4}$'),
  email text CHECK (length(email) BETWEEN 3 AND 254),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'fix', 'issued')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  fix_reason text CHECK (fix_reason IN ('tax_id', 'name', 'address')),
  doc_no text CHECK (doc_no = btrim(doc_no) AND length(doc_no) BETWEEN 1 AND 30),
  issued_on date,
  issued_at timestamptz,
  source text CHECK (source IN ('form', 'file')),
  base_amount bigint CHECK (base_amount >= 0),
  vat_amount bigint CHECK (vat_amount >= 0),
  total_amount bigint CHECK (total_amount > 0),
  snapshot jsonb,
  file_key text UNIQUE,
  file_name text CHECK (length(file_name) BETWEEN 1 AND 200),
  file_mime text CHECK (file_mime = 'application/pdf'),
  file_size integer CHECK (file_size BETWEEN 1 AND 5242880),
  file_sha256 text CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  open_token_hash text UNIQUE CHECK (open_token_hash ~ '^[0-9a-f]{64}$'),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- คำขอที่ใช้อยู่มีข้อมูลผู้ซื้อครบ · นิติบุคคลต้องมีเลขผู้เสียภาษี · บุคคลธรรมดาไม่มีสาขา · คำขอที่ปิดแล้วไม่เหลือข้อมูลผู้ซื้อ
  CONSTRAINT tax_invoices_buyer_complete CHECK (archived_at IS NOT NULL
    OR (num_nulls(buyer_name, house_no, subdistrict, district, province, postcode, email) = 0 AND (buyer_type = 'person' OR buyer_tax_id IS NOT NULL))),
  CONSTRAINT tax_invoices_person_branch CHECK (buyer_type = 'company' OR buyer_branch_code = '00000'),
  CONSTRAINT tax_invoices_archived_empty CHECK (archived_at IS NULL
    OR (status <> 'issued' AND num_nonnulls(buyer_name, buyer_tax_id, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email) = 0)),
  CONSTRAINT tax_invoices_fix_reason CHECK ((status = 'fix') = (fix_reason IS NOT NULL)),
  -- ออกแล้วมีครบทุกช่องของเอกสาร ยังไม่ออกไม่มีเลย · ไฟล์มีเมื่อร้านแนบ PDF เอง และอยู่ในโฟลเดอร์ของร้านนี้
  CONSTRAINT tax_invoices_issued CHECK (num_nulls(doc_no, issued_on, issued_at, source, base_amount, vat_amount, total_amount, snapshot, open_token_hash)
    = CASE WHEN status = 'issued' THEN 0 ELSE 9 END),
  CONSTRAINT tax_invoices_sum CHECK (base_amount + vat_amount = total_amount),
  CONSTRAINT tax_invoices_file_all CHECK (num_nulls(file_key, file_name, file_mime, file_size, file_sha256) = CASE WHEN source = 'file' THEN 0 ELSE 5 END),
  CONSTRAINT tax_invoices_file_path CHECK (file_key ~ ('^private/shops/' || shop_id::text || '/[0-9a-f-]{36}\.pdf$'))
);

COMMENT ON TABLE booking.tax_invoices IS 'คำขอใบกำกับภาษีเต็มรูปของการจอง (0082) · การจองละ 1 คำขอที่ใช้อยู่ · ร้านเป็นผู้ออกเอกสาร ออกแล้วแก้ไม่ได้ · มีได้เฉพาะร้านที่จด VAT และ ภ.พ.20 ผ่านการตรวจ';
COMMENT ON COLUMN booking.tax_invoices.shop_id IS 'ร้านที่ต้องออกเอกสาร (ตรงกับร้านของการจอง)';
COMMENT ON COLUMN booking.tax_invoices.booking_id IS 'การจองที่ขอเอกสาร';
COMMENT ON COLUMN booking.tax_invoices.buyer_type IS 'person = บุคคลธรรมดา · company = นิติบุคคล';
COMMENT ON COLUMN booking.tax_invoices.buyer_name IS 'ชื่อผู้ซื้อที่ขึ้นในเอกสาร';
COMMENT ON COLUMN booking.tax_invoices.buyer_tax_id IS 'เลขประจำตัวผู้เสียภาษี 13 หลัก · บังคับเมื่อเป็นนิติบุคคล · API ตรวจหลักสุดท้าย';
COMMENT ON COLUMN booking.tax_invoices.buyer_branch_code IS 'รหัสสาขาของผู้ซื้อ 5 หลัก · 00000 = สำนักงานใหญ่';
COMMENT ON COLUMN booking.tax_invoices.house_no IS 'บ้านเลขที่ของผู้ซื้อ (จำเป็น)';
COMMENT ON COLUMN booking.tax_invoices.moo IS 'หมู่ที่ (ถ้ามี) เก็บเฉพาะเลข คำว่า "หมู่ที่" เติมตอนแสดง (src/data/address.js)';
COMMENT ON COLUMN booking.tax_invoices.building IS 'อาคารหรือหมู่บ้าน (ถ้ามี)';
COMMENT ON COLUMN booking.tax_invoices.soi IS 'ซอย (ถ้ามี) เก็บโดยไม่มีคำว่า "ซอย"';
COMMENT ON COLUMN booking.tax_invoices.road IS 'ถนน (ถ้ามี) เก็บโดยไม่มีคำว่า "ถนน"';
COMMENT ON COLUMN booking.tax_invoices.subdistrict IS 'ตำบล/แขวง เลือกจากรายการของอำเภอ (src/data/thai-places.json)';
COMMENT ON COLUMN booking.tax_invoices.district IS 'อำเภอ/เขต เลือกจากรายการของจังหวัด';
COMMENT ON COLUMN booking.tax_invoices.province IS 'จังหวัด';
COMMENT ON COLUMN booking.tax_invoices.postcode IS 'รหัสไปรษณีย์ 5 หลัก เติมให้ตามตำบล แก้ได้';
COMMENT ON COLUMN booking.tax_invoices.email IS 'อีเมลที่ลูกค้าให้ส่งเอกสาร (อาจเป็นฝ่ายบัญชี ไม่ใช่ผู้จอง)';
COMMENT ON COLUMN booking.tax_invoices.status IS 'requested = รอร้านออก · fix = ร้านขอให้ลูกค้าแก้ข้อมูล (fix_reason) · issued = ร้านออกแล้ว · ออกได้เมื่อรับเงินแล้วหรือยัง ดูจากการจอง (server/lib/tax-invoice.js)';
COMMENT ON COLUMN booking.tax_invoices.requested_at IS 'ลูกค้าส่งคำขอหรือส่งข้อมูลที่แก้แล้วครั้งล่าสุดเมื่อไร';
COMMENT ON COLUMN booking.tax_invoices.fix_reason IS 'ร้านขอให้แก้อะไร: tax_id = เลขผู้เสียภาษี · name = ชื่อไม่ตรงทะเบียน · address = ที่อยู่ไม่ครบ';
COMMENT ON COLUMN booking.tax_invoices.doc_no IS 'เลขที่เอกสารที่ร้านกำหนด ไม่ซ้ำในร้านเดียวกัน (ไม่แยกตัวพิมพ์เล็กใหญ่)';
COMMENT ON COLUMN booking.tax_invoices.issued_on IS 'วันที่ออกตามเอกสาร · ไม่ก่อนวันที่รับเงินและไม่เกินวันนี้ (API ตรวจ)';
COMMENT ON COLUMN booking.tax_invoices.issued_at IS 'ร้านกดออกเอกสารเมื่อไร (ผู้ออกคือ updated_by เพราะออกแล้วแก้ไม่ได้)';
COMMENT ON COLUMN booking.tax_invoices.source IS 'form = ใช้แบบฟอร์มของเช่าง่าย · file = ร้านแนบ PDF ของตัวเอง';
COMMENT ON COLUMN booking.tax_invoices.base_amount IS 'มูลค่าก่อนภาษี (สตางค์) = total_amount / 1.07 ปัดเป็นสตางค์';
COMMENT ON COLUMN booking.tax_invoices.vat_amount IS 'ภาษีมูลค่าเพิ่ม 7% (สตางค์) = total_amount - base_amount';
COMMENT ON COLUMN booking.tax_invoices.total_amount IS 'ยอดรวม VAT (สตางค์) = ยอดการจอง ณ วันออก ไม่รวมเงินมัดจำ';
COMMENT ON COLUMN booking.tax_invoices.snapshot IS 'สำเนา ณ วันออก: ผู้ขาย รายการ วันเช่า และวิธีชำระ เอกสารจึงไม่เปลี่ยนแม้ร้านแก้ชื่อหรือที่อยู่ทีหลัง';
COMMENT ON COLUMN booking.tax_invoices.file_key IS 'PDF ที่ร้านแนบ: private/shops/<shop_id>/<uuid>.pdf อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN booking.tax_invoices.file_name IS 'ชื่อไฟล์เดิมจากเครื่องของร้าน (ไว้แสดงเท่านั้น)';
COMMENT ON COLUMN booking.tax_invoices.file_mime IS 'ชนิดไฟล์ (application/pdf เท่านั้น)';
COMMENT ON COLUMN booking.tax_invoices.file_size IS 'ขนาดไฟล์ ไม่เกิน 5 MB';
COMMENT ON COLUMN booking.tax_invoices.file_sha256 IS 'hash ของไฟล์ที่เก็บ';
COMMENT ON COLUMN booking.tax_invoices.open_token_hash IS 'SHA-256 ของรหัสในลิงก์ที่ส่งไปกับอีเมล (ตัวรหัสไม่ได้เก็บในตารางนี้)';
COMMENT ON COLUMN booking.tax_invoices.archived_at IS 'ปิดเมื่อ: ลูกค้าไม่รับเอกสารแล้ว หรือเกิน 90 วันหลังยกเลิกหรือคืนรถโดยร้านไม่ได้ออก · ข้อมูลผู้ซื้อถูกลบออกจากแถว';
COMMENT ON COLUMN booking.tax_invoices.row_version IS 'เลขรุ่นของแถว ร้านออกเอกสารได้เฉพาะรุ่นที่เห็นอยู่ กันลูกค้าแก้ข้อมูลระหว่างนั้น';

CREATE INDEX tax_invoices_booking_id_idx ON booking.tax_invoices (booking_id);
CREATE UNIQUE INDEX tax_invoices_one_per_booking ON booking.tax_invoices (booking_id) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX tax_invoices_doc_no_key ON booking.tax_invoices (shop_id, lower(doc_no)) WHERE doc_no IS NOT NULL;
CREATE INDEX tax_invoices_shop_id_idx ON booking.tax_invoices (shop_id, requested_at DESC);
CREATE TRIGGER tax_invoices_touch BEFORE UPDATE ON booking.tax_invoices FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ร้านออกเอกสารหรือส่งกลับได้ แต่แก้ข้อมูลผู้ซื้อแทนลูกค้าไม่ได้ (ลูกค้ากับร้านใช้ role เดียวกันในฐานข้อมูล แยกด้วยสิทธิ์ราย column ไม่ได้)
CREATE FUNCTION booking.keep_tax_buyer() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'tax_buyer_locked' USING ERRCODE = '42501';
END $$;
COMMENT ON FUNCTION booking.keep_tax_buyer() IS 'ร้านแก้ข้อมูลผู้ซื้อในคำขอใบกำกับภาษีไม่ได้ (0082)';
CREATE TRIGGER tax_invoices_keep_buyer BEFORE UPDATE ON booking.tax_invoices FOR EACH ROW
  WHEN (NEW.status IN ('fix', 'issued') AND
    (OLD.buyer_type, OLD.buyer_name, OLD.buyer_tax_id, OLD.buyer_branch_code, OLD.house_no, OLD.moo, OLD.building, OLD.soi, OLD.road, OLD.subdistrict, OLD.district, OLD.province, OLD.postcode, OLD.email, OLD.requested_at)
    IS DISTINCT FROM
    (NEW.buyer_type, NEW.buyer_name, NEW.buyer_tax_id, NEW.buyer_branch_code, NEW.house_no, NEW.moo, NEW.building, NEW.soi, NEW.road, NEW.subdistrict, NEW.district, NEW.province, NEW.postcode, NEW.email, NEW.requested_at)
    AND NEW.archived_at IS NULL)
  EXECUTE FUNCTION booking.keep_tax_buyer();

-- ---------- สิทธิ์ ----------
ALTER TABLE booking.tax_invoices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.tax_invoices TO chounngang_app;
GRANT UPDATE (buyer_type, buyer_name, buyer_tax_id, buyer_branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email,
              status, requested_at, fix_reason, doc_no, issued_on, issued_at, source, base_amount, vat_amount, total_amount, snapshot,
              file_key, file_name, file_mime, file_size, file_sha256, open_token_hash, archived_at, updated_by, updated_at, row_version) ON booking.tax_invoices TO chounngang_app;

-- ลูกค้า: คำขอของการจองตัวเอง · ขอได้เมื่อร้านจด VAT และยังไม่คืนรถ · แก้หรือไม่รับได้จนกว่าร้านจะออก
CREATE POLICY tax_invoices_customer_read ON booking.tax_invoices FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
CREATE POLICY tax_invoices_customer_insert ON booking.tax_invoices FOR INSERT TO chounngang_app
  WITH CHECK (status = 'requested' AND archived_at IS NULL AND shop.vat_registered(shop_id)
              AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.shop_id = tax_invoices.shop_id AND b.customer_id = app.user_id()
                            AND b.status IN ('awaiting_payment', 'confirmed', 'picked_up')));
CREATE POLICY tax_invoices_customer_update ON booking.tax_invoices FOR UPDATE TO chounngang_app
  USING (status <> 'issued' AND archived_at IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()))
  WITH CHECK (status = 'requested' AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));

-- ร้าน: เจ้าของและผู้จัดการ · จากคำขอที่รออยู่ ออกเอกสารหรือส่งกลับให้แก้ได้อย่างเดียว
CREATE POLICY tax_invoices_shop_read ON booking.tax_invoices FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));
CREATE POLICY tax_invoices_shop_update ON booking.tax_invoices FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status = 'requested' AND archived_at IS NULL)
  WITH CHECK (shop_id = app.shop_id() AND status IN ('fix', 'issued') AND archived_at IS NULL);

-- หลังบ้านและงานเบื้องหลังเห็นแค่สถานะและเลขที่เอกสาร ไม่เห็นข้อมูลผู้ซื้อ · งานเบื้องหลังล้างคำขอของการจองที่ยกเลิกไปนานแล้ว
GRANT SELECT (id, shop_id, booking_id, status, requested_at, fix_reason, doc_no, issued_on, issued_at, source, total_amount, archived_at) ON booking.tax_invoices TO chounngang_admin, chounngang_worker;
GRANT UPDATE (buyer_name, buyer_tax_id, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email, status, fix_reason, archived_at, updated_by, updated_at, row_version)
  ON booking.tax_invoices TO chounngang_worker;

-- ---------- ผู้ขายในเอกสาร ----------
-- business_profiles อ่านได้เฉพาะเจ้าของ (0053) ผู้จัดการที่ออกเอกสารได้ต้องเห็นชื่อ เลขภาษี และที่อยู่ซึ่งขึ้นในเอกสารอยู่แล้ว แต่ไม่เห็นสถานะและข้อความจากทีมงาน
CREATE FUNCTION shop.tax_seller(p_shop uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('type', p.entity_type, 'name', p.legal_name, 'taxId', p.tax_id, 'branchCode', p.branch_code,
           'address', jsonb_build_object('houseNo', p.house_no, 'moo', p.moo, 'building', p.building, 'soi', p.soi, 'road', p.road,
             'subdistrict', p.subdistrict, 'district', p.district, 'province', p.province, 'postcode', p.postcode))
    FROM shop.business_profiles p
   WHERE p.shop_id = p_shop AND p_shop = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND p.archived_at IS NULL
     AND num_nulls(p.legal_name, p.tax_id, p.house_no) = 0
$$;
COMMENT ON FUNCTION shop.tax_seller(uuid) IS 'ผู้ขายที่ขึ้นในใบกำกับภาษีของร้าน (0082) · Null = ร้านยังกรอกข้อมูลผู้ประกอบการไม่ครบ · เฉพาะเจ้าของและผู้จัดการ';

-- pay.booking_checkouts อ่านได้เฉพาะลูกค้า (0050) ร้านต้องรู้แค่วันที่รับเงิน ไม่ต้องเห็นรหัสการชำระ
CREATE FUNCTION booking.money_on(p_booking uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT ((CASE WHEN b.payment_mode = 'pay_now' THEN (SELECT p.paid_at FROM pay.booking_checkouts p WHERE p.booking_id = b.id) ELSE b.picked_up_at END)
           AT TIME ZONE 'Asia/Bangkok')::date
    FROM booking.bookings b
   WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()))
$$;
COMMENT ON FUNCTION booking.money_on(uuid) IS 'วันที่ (เวลาไทย) ที่ร้านได้รับค่าเช่า: จ่ายออนไลน์ = วันที่จ่าย · จ่ายที่ร้าน = วันรับรถ · Null = ยังไม่ได้รับ (0082)';

-- ยังไม่รับเงินดูจากวันนี้: ร้านที่เลิกจดไปแล้วออกให้ไม่ได้แม้ยังไม่ถึงวันรับรถ · ใบที่รอตรวจ (รวมร้านที่แก้ชื่อหรือเลขภาษีแล้วต้องตรวจใหม่) เป็น wait ไม่ใช่ no
CREATE FUNCTION booking.tax_invoice_can(p_booking uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN bool_or(v.status = 'approved') THEN 'yes' WHEN bool_or(v.id IS NOT NULL AND v.archived_at IS NULL) THEN 'wait' ELSE 'no' END
    FROM (SELECT b.shop_id, coalesce(booking.money_on(b.id), (now() AT TIME ZONE 'Asia/Bangkok')::date) AS day
            FROM booking.bookings b
           WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()))) x
    LEFT JOIN shop.vat_registrations v ON v.shop_id = x.shop_id AND v.registered_on <= x.day
              AND (v.archived_at IS NULL OR (v.archived_at AT TIME ZONE 'Asia/Bangkok')::date >= x.day)
   GROUP BY x.day
$$;
COMMENT ON FUNCTION booking.tax_invoice_can(uuid) IS 'ร้านออกใบกำกับภาษีให้การจองนี้ได้หรือไม่ (0082) · yes = วันที่รับเงินอยู่ในช่วงที่ร้านจด VAT และ ภ.พ.20 ผ่านการตรวจแล้ว ร้านที่เลิกจดแล้วยังออกให้ยอดของช่วงที่จดได้ · wait = ทีมงานยังตรวจ ภ.พ.20 ไม่เสร็จ · no = วันนั้นร้านไม่ได้จด VAT ออกให้ไม่ได้';

-- ภาษาอีเมลของลูกค้า (users เป็นข้อมูลส่วนตัวใต้ RLS ร้านอ่านไม่ได้) เหมือน tour.customer_language (0024)
CREATE FUNCTION booking.customer_language(p_booking uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.language FROM booking.bookings b JOIN core.users u ON u.id = b.customer_id
   WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()))
$$;
COMMENT ON FUNCTION booking.customer_language(uuid) IS 'ภาษาอีเมลของลูกค้าของการจอง (0082) · ตอบเฉพาะลูกค้าคนนั้นและทีมของร้านที่เปิดอยู่';

-- ---------- เปิดจากลิงก์ในอีเมล ----------
CREATE FUNCTION booking.open_tax_invoice(p_token_hash text) RETURNS SETOF booking.tax_invoices
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT * FROM booking.tax_invoices t WHERE t.open_token_hash = p_token_hash AND t.status = 'issued'
$$;
COMMENT ON FUNCTION booking.open_tax_invoice(text) IS 'เอกสารที่ออกแล้วของรหัสในลิงก์จากอีเมล (0082) · ต้องรู้รหัสสุ่ม 256 บิต';

REVOKE ALL ON FUNCTION shop.tax_seller(uuid), booking.money_on(uuid), booking.tax_invoice_can(uuid), booking.customer_language(uuid), booking.open_tax_invoice(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.tax_seller(uuid), booking.money_on(uuid), booking.tax_invoice_can(uuid), booking.customer_language(uuid), booking.open_tax_invoice(text) TO chounngang_app;
-- หลังบ้านและงานเบื้องหลังอ่านการจองด้วยคำสั่งเดียวกัน (bookingDetail) ได้ null เพราะไม่ได้เป็นลูกค้าหรือร้าน
GRANT EXECUTE ON FUNCTION booking.tax_invoice_can(uuid) TO chounngang_admin, chounngang_worker;

-- ---------- การแจ้งเตือนของร้าน: เรื่องใหม่ tax_invoice ----------
ALTER TABLE shop.notify_prefs DROP CONSTRAINT notify_prefs_event_check;
ALTER TABLE shop.notify_prefs ADD CONSTRAINT notify_prefs_event_check
  CHECK (event IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking', 'tax_invoice',
                   'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice'));

-- เหมือน 0060 บวกเรื่อง tax_invoice
CREATE OR REPLACE FUNCTION shop.notify_event(p_mail text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_mail
    WHEN 'email.shop_booking_new' THEN 'booking_new'
    WHEN 'email.shop_booking_cancelled' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_dates_changed' THEN 'booking_dates'
    WHEN 'email.shop_booking_addons_added' THEN 'booking_addons'
    WHEN 'email.shop_overbooking' THEN 'overbooking'
    WHEN 'email.shop_tax_invoice' THEN 'tax_invoice'
    WHEN 'email.shop_tour_booked' THEN 'tour_booked'
    WHEN 'email.shop_tour_cancelled' THEN 'tour_cancelled'
    WHEN 'email.shop_bike_papers' THEN 'bike_papers'
    WHEN 'email.shop_change_approved' THEN 'change_result'
    WHEN 'email.shop_change_rejected' THEN 'change_result' END
$$;

CREATE OR REPLACE FUNCTION shop.notify_team(p_shop uuid, p_kind text, p_title text, p_body text, p_link text, p_managers boolean DEFAULT false, p_event text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_n integer := 0; v_more integer; v_had uuid[] := '{}';
BEGIN
  IF p_kind NOT IN ('booking', 'message', 'review', 'question', 'pms', 'system') THEN
    RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023';
  END IF;
  IF p_event IS NOT NULL AND p_event NOT IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking', 'tax_invoice',
                                             'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice') THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  IF p_link IS NOT NULL AND (p_link !~ '^/partner/#/[A-Za-z0-9/._?=&%-]*$' OR length(p_link) > 300) THEN
    RAISE EXCEPTION 'bad_link' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = p_shop) THEN
    RAISE EXCEPTION 'unknown_shop' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'message' AND p_link IS NOT NULL THEN
    v_had := array(SELECT x.user_id FROM core.notifications x WHERE x.shop_id = p_shop AND x.kind = 'message' AND x.link = p_link AND x.read_at IS NULL);
    UPDATE core.notifications SET title = left(p_title, 200), body = left(p_body, 1000), created_at = now(), created_by = app.user_id()
    WHERE shop_id = p_shop AND kind = 'message' AND link = p_link AND read_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  INSERT INTO core.notifications (user_id, shop_id, kind, title, body, link, created_by, event)
  SELECT m.user_id, p_shop, p_kind, left(p_title, 200), left(p_body, 1000), p_link, app.user_id(), p_event
  FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id AND u.archived_at IS NULL
  WHERE m.shop_id = p_shop AND m.archived_at IS NULL
    AND (NOT p_managers OR m.role IN ('owner', 'manager'))
    AND m.user_id IS DISTINCT FROM app.user_id()
    AND shop.notify_wants(p_shop, m.user_id, m.role, p_event, 'bell')
    AND m.user_id <> ALL (v_had);
  GET DIAGNOSTICS v_more = ROW_COUNT;
  IF p_event IN ('message', 'review', 'question') THEN
    INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
    SELECT 'email.shop_bell', 'shop.shops', p_shop, jsonb_build_object('to', lower(u.email::text), 'lang', s.language,
             'shop', CASE WHEN s.language = 'en' THEN coalesce(s.name_en, s.name_th) ELSE s.name_th END,
             'event', p_event, 'title', left(p_title, 200), 'body', left(p_body, 1000), 'link', p_link)
    FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id AND u.archived_at IS NULL JOIN shop.shops s ON s.id = m.shop_id
    WHERE m.shop_id = p_shop AND m.archived_at IS NULL AND u.email IS NOT NULL
      AND (NOT p_managers OR m.role IN ('owner', 'manager'))
      AND m.user_id IS DISTINCT FROM app.user_id()
      AND m.user_id <> ALL (v_had)
      AND shop.notify_wants(p_shop, m.user_id, m.role, p_event, 'email');
  END IF;
  RETURN v_n + v_more;
END $$;

COMMIT;
