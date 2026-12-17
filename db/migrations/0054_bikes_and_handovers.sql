-- 0054 รถแต่ละคันของร้าน และบันทึกส่งมอบ/รับคืนรถ (docs/CONTENT-AUDIT.md S3 + S4)
--   shop.bikes: รถจริงทีละคัน ทะเบียน ปี สี เลขไมล์ วันหมด พ.ร.บ./ภาษี สถานะ (พร้อม/ซ่อม) · อยู่ใต้รุ่นที่ร้านขาย (shop.fleet_lines)
--     ลูกค้ายังจองเป็น "รุ่น × จำนวน" เหมือนเดิม (units ของ fleet_lines) ร้านเลือกคันจริงตอนส่งมอบ
--     "ออกเช่า" ไม่ใช่สถานะที่เก็บ: ดูจากบันทึกส่งมอบที่ยังไม่รับคืน (handover_bikes.in_fuel IS NULL)
--     รถซ่อม หรือ พ.ร.บ./ภาษีหมดแล้ว เลือกส่งมอบไม่ได้ (API ตรวจ)
--   booking.booking_handovers: การส่งมอบหนึ่งครั้งต่อการจอง เอกสารที่ตรวจ มัดจำ · ตอนรับคืน: ค่าใช้จ่ายเพิ่มและมัดจำที่คืน
--   booking.handover_bikes: แต่ละคันในการส่งมอบ เลขไมล์ น้ำมัน รอยเดิม · ตอนรับคืน: เลขไมล์ น้ำมัน ความเสียหาย
--   booking.handover_photos: รูปสภาพรถ 4 ด้านตอนส่งมอบ (บังคับ) และตอนรับคืน (ไม่บังคับ) อัปโหลดก่อนกดบันทึก ผูกกับการจอง ช่องคันที่ (slot) และด้าน
--     ไฟล์อยู่ในพื้นที่ส่วนตัวของ storage (private/handovers/<shop_id>/<uuid>.jpg|png) ไม่มีที่อยู่สาธารณะ ข้อมูลในไฟล์เดิม (EXIF ตำแหน่ง) ถูกลบ
--   ทุกคนในร้านส่งมอบและรับคืนได้ (พนักงานด้วย) · เพิ่มและแก้รถ เฉพาะเจ้าของหรือผู้จัดการ
--   เงินเป็นสตางค์ · น้ำมันเป็น 0–4 (หมด 1/4 1/2 3/4 เต็ม)

-- ---------- รถแต่ละคัน ----------
CREATE TABLE shop.bikes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  fleet_line_id uuid NOT NULL REFERENCES shop.fleet_lines (id) ON DELETE RESTRICT,
  plate_no text NOT NULL CHECK (length(btrim(plate_no)) BETWEEN 2 AND 20),
  plate_province text NOT NULL CHECK (length(btrim(plate_province)) BETWEEN 2 AND 40),
  model_year smallint CHECK (model_year BETWEEN 1990 AND 2100),
  color text CHECK (length(btrim(color)) BETWEEN 1 AND 30),
  odometer_km integer NOT NULL DEFAULT 0 CHECK (odometer_km BETWEEN 0 AND 2000000),
  insurance_expires_on date,
  tax_expires_on date,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'repair')),
  status_note text CHECK (length(btrim(status_note)) BETWEEN 1 AND 200),
  expiry_reminded_on date,
  remark text CHECK (length(remark) <= 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE shop.bikes IS 'รถแต่ละคันของร้าน (0054) · อยู่ใต้รุ่นที่ขาย (fleet_lines) · ร้านเลือกคันจริงตอนส่งมอบ · ออกเช่าอยู่ดูจาก booking.handover_bikes ที่ยังไม่รับคืน';
COMMENT ON COLUMN shop.bikes.fleet_line_id IS 'รุ่นของรถคันนี้ในร้าน (ราคาและจำนวนที่ขายอยู่ที่ fleet_lines)';
COMMENT ON COLUMN shop.bikes.plate_no IS 'เลขทะเบียน เช่น 1กข 1234';
COMMENT ON COLUMN shop.bikes.plate_province IS 'จังหวัดของทะเบียน เช่น เชียงใหม่';
COMMENT ON COLUMN shop.bikes.model_year IS 'ปีรถ (ค.ศ.)';
COMMENT ON COLUMN shop.bikes.color IS 'สีรถ';
COMMENT ON COLUMN shop.bikes.odometer_km IS 'เลขไมล์ที่ร้านกรอกล่าสุด (กม.) · เลขไมล์ปัจจุบัน = ค่ามากสุดของช่องนี้กับเลขไมล์ในบันทึกส่งมอบ/รับคืน';
COMMENT ON COLUMN shop.bikes.insurance_expires_on IS 'วันหมดอายุ พ.ร.บ. · หมดแล้วเลือกส่งมอบไม่ได้';
COMMENT ON COLUMN shop.bikes.tax_expires_on IS 'วันหมดอายุภาษีรถ (ป้ายวงกลม) · หมดแล้วเลือกส่งมอบไม่ได้';
COMMENT ON COLUMN shop.bikes.status IS 'ready = พร้อมให้เช่า · repair = ซ่อมหรือตรวจสภาพ เลือกส่งมอบไม่ได้';
COMMENT ON COLUMN shop.bikes.status_note IS 'รายละเอียดสถานะ เช่น เปลี่ยนยาง';
COMMENT ON COLUMN shop.bikes.expiry_reminded_on IS 'วันที่ส่งอีเมลเตือนร้านว่า พ.ร.บ./ภาษีใกล้หมด · เตือนอีกครั้งเมื่อมีวันหมดอายุใหม่ที่ใกล้ถึง (server/reminders.js)';
CREATE UNIQUE INDEX bikes_plate ON shop.bikes (shop_id, plate_no, plate_province) WHERE archived_at IS NULL;
CREATE INDEX bikes_by_line ON shop.bikes (fleet_line_id) WHERE archived_at IS NULL;
CREATE INDEX bikes_expiring ON shop.bikes (least(insurance_expires_on, tax_expires_on)) WHERE archived_at IS NULL;
-- not on expiry_reminded_on: the reminder marking a bike must not make the shop's open edit fail (row_version)
CREATE TRIGGER bikes_touch BEFORE UPDATE OF fleet_line_id, plate_no, plate_province, model_year, color, odometer_km, insurance_expires_on, tax_expires_on,
  status, status_note, remark, archived_at ON shop.bikes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.bikes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON shop.bikes TO chounngang_app;
GRANT UPDATE (fleet_line_id, plate_no, plate_province, model_year, color, odometer_km, insurance_expires_on, tax_expires_on,
              status, status_note, remark, archived_at, updated_by, updated_at, row_version) ON shop.bikes TO chounngang_app;
CREATE POLICY bikes_shop_read ON shop.bikes FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY bikes_shop_manager ON shop.bikes FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager')
              AND EXISTS (SELECT 1 FROM shop.fleet_lines f WHERE f.id = fleet_line_id AND f.shop_id = app.shop_id()));
GRANT SELECT ON shop.bikes TO chounngang_admin;
GRANT SELECT ON shop.bikes TO chounngang_worker;
GRANT UPDATE (expiry_reminded_on) ON shop.bikes TO chounngang_worker;

-- ---------- การส่งมอบหนึ่งครั้งต่อการจอง ----------
CREATE TABLE booking.booking_handovers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  docs_checked text[] NOT NULL CHECK (cardinality(docs_checked) BETWEEN 1 AND 5
    AND docs_checked <@ ARRAY['id_card', 'passport', 'licence_th', 'licence_intl', 'licence_home']::text[]),
  deposit_method text NOT NULL CHECK (deposit_method IN ('cash', 'transfer', 'passport', 'none')),
  deposit_amount bigint NOT NULL DEFAULT 0 CHECK (deposit_amount BETWEEN 0 AND 100000000),
  out_at timestamptz NOT NULL DEFAULT now(),
  out_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  in_at timestamptz,
  in_by uuid REFERENCES core.users (id),
  fuel_charge bigint CHECK (fuel_charge BETWEEN 0 AND 100000000),
  late_charge bigint CHECK (late_charge BETWEEN 0 AND 100000000),
  damage_charge bigint CHECK (damage_charge BETWEEN 0 AND 100000000),
  deposit_returned bigint CHECK (deposit_returned >= 0),
  return_note text CHECK (length(btrim(return_note)) BETWEEN 1 AND 500),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- รับคืนแล้ว = ช่องตอนรับคืนครบทุกช่อง (ค่าใช้จ่ายเป็น 0 ได้) · ยังไม่รับคืน = ว่างทั้งหมด
  CONSTRAINT booking_handovers_returned CHECK (
    (in_at IS NULL AND in_by IS NULL AND fuel_charge IS NULL AND late_charge IS NULL AND damage_charge IS NULL AND deposit_returned IS NULL AND return_note IS NULL)
    OR (in_at IS NOT NULL AND fuel_charge IS NOT NULL AND late_charge IS NOT NULL AND damage_charge IS NOT NULL AND deposit_returned IS NOT NULL)),
  CONSTRAINT booking_handovers_deposit_back CHECK (deposit_returned <= deposit_amount),
  CONSTRAINT booking_handovers_in_after_out CHECK (in_at >= out_at)
);
COMMENT ON TABLE booking.booking_handovers IS 'บันทึกส่งมอบและรับคืนรถ (0054) · หนึ่งครั้งต่อการจอง · รายละเอียดแต่ละคันอยู่ที่ handover_bikes · ลูกค้าได้สรุปทางอีเมลทั้งตอนส่งมอบและรับคืน';
COMMENT ON COLUMN booking.booking_handovers.docs_checked IS 'เอกสารตัวจริงที่ร้านตรวจ: id_card บัตรประชาชน · passport พาสปอร์ต · licence_th ใบขับขี่ไทย · licence_intl ใบขับขี่สากล (IDP) · licence_home ใบขับขี่ประเทศของลูกค้า';
COMMENT ON COLUMN booking.booking_handovers.deposit_method IS 'วิธีเก็บมัดจำ: cash เงินสด · transfer โอน · passport ยึดพาสปอร์ต (ไม่แนะนำ) · none ไม่เก็บ';
COMMENT ON COLUMN booking.booking_handovers.deposit_amount IS 'มัดจำที่เก็บจริง (สตางค์) · ปกติเท่ากับ bookings.deposit_amount · 0 เมื่อยึดพาสปอร์ตหรือไม่เก็บ';
COMMENT ON COLUMN booking.booking_handovers.out_at IS 'ส่งมอบเมื่อ (เวลาเดียวกับ bookings.picked_up_at)';
COMMENT ON COLUMN booking.booking_handovers.out_by IS 'คนในร้านที่ส่งมอบ';
COMMENT ON COLUMN booking.booking_handovers.in_at IS 'รับคืนเมื่อ (เวลาเดียวกับ bookings.returned_at) · Null = ยังไม่รับคืน';
COMMENT ON COLUMN booking.booking_handovers.in_by IS 'คนในร้านที่รับคืน';
COMMENT ON COLUMN booking.booking_handovers.fuel_charge IS 'ค่าน้ำมันที่ขาด (สตางค์)';
COMMENT ON COLUMN booking.booking_handovers.late_charge IS 'ค่าคืนช้า (สตางค์)';
COMMENT ON COLUMN booking.booking_handovers.damage_charge IS 'ค่าความเสียหาย (สตางค์) · รายละเอียดอยู่ที่ handover_bikes.in_damage';
COMMENT ON COLUMN booking.booking_handovers.deposit_returned IS 'มัดจำที่คืนให้ลูกค้า (สตางค์) · ไม่เกินมัดจำที่เก็บ · ค่าใช้จ่ายที่เกินมัดจำ ร้านเก็บเพิ่มเอง';
COMMENT ON COLUMN booking.booking_handovers.return_note IS 'หมายเหตุตอนรับคืน (ลูกค้าเห็นในอีเมลสรุป)';
CREATE UNIQUE INDEX booking_handovers_one_per_booking ON booking.booking_handovers (booking_id) WHERE archived_at IS NULL;
CREATE INDEX booking_handovers_by_shop ON booking.booking_handovers (shop_id, out_at DESC);
CREATE TRIGGER booking_handovers_touch BEFORE UPDATE ON booking.booking_handovers FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.booking_handovers ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.booking_handovers TO chounngang_app;
GRANT UPDATE (in_at, in_by, fuel_charge, late_charge, damage_charge, deposit_returned, return_note, updated_by, updated_at, row_version)
  ON booking.booking_handovers TO chounngang_app;
CREATE POLICY booking_handovers_shop_member ON booking.booking_handovers FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member())
  WITH CHECK (shop_id = app.shop_id() AND app.is_member()
              AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.shop_id = app.shop_id()));
GRANT SELECT ON booking.booking_handovers TO chounngang_admin, chounngang_worker;

-- ---------- แต่ละคันในการส่งมอบ ----------
CREATE TABLE booking.handover_bikes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  handover_id uuid NOT NULL REFERENCES booking.booking_handovers (id) ON DELETE RESTRICT,
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 49),
  bike_id uuid REFERENCES shop.bikes (id) ON DELETE RESTRICT,
  plate text CHECK (length(plate) BETWEEN 2 AND 70),
  out_odometer_km integer NOT NULL CHECK (out_odometer_km BETWEEN 0 AND 2000000),
  out_fuel smallint NOT NULL CHECK (out_fuel BETWEEN 0 AND 4),
  out_marks text CHECK (length(btrim(out_marks)) BETWEEN 1 AND 300),
  in_odometer_km integer CHECK (in_odometer_km BETWEEN 0 AND 2000000),
  in_fuel smallint CHECK (in_fuel BETWEEN 0 AND 4),
  in_damage text CHECK (length(btrim(in_damage)) BETWEEN 1 AND 300),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT handover_bikes_in_pair CHECK ((in_odometer_km IS NULL) = (in_fuel IS NULL)),
  CONSTRAINT handover_bikes_damage_on_return CHECK (in_damage IS NULL OR in_fuel IS NOT NULL),
  CONSTRAINT handover_bikes_odometer_forward CHECK (in_odometer_km >= out_odometer_km),
  CONSTRAINT handover_bikes_plate_of_bike CHECK (bike_id IS NULL OR plate IS NOT NULL)
);
COMMENT ON TABLE booking.handover_bikes IS 'รถแต่ละคันในการส่งมอบ (0054) · ตอนส่ง: คันไหน เลขไมล์ น้ำมัน รอยเดิม · ตอนรับคืน: เลขไมล์ น้ำมัน ความเสียหาย';
COMMENT ON COLUMN booking.handover_bikes.slot IS 'คันที่เท่าไรของการจอง (0 = คันแรก) ใช้ผูกรูปที่อัปโหลดก่อนกดบันทึก (handover_photos.slot)';
COMMENT ON COLUMN booking.handover_bikes.bike_id IS 'รถคันที่ให้ · Null = ร้านยังไม่ได้ลงทะเบียนรถรายคัน';
COMMENT ON COLUMN booking.handover_bikes.plate IS 'ทะเบียนและจังหวัด ณ ตอนส่งมอบ (เก็บไว้แม้แก้รถทีหลัง)';
COMMENT ON COLUMN booking.handover_bikes.out_odometer_km IS 'เลขไมล์ตอนส่งมอบ (กม.)';
COMMENT ON COLUMN booking.handover_bikes.out_fuel IS 'น้ำมันตอนส่งมอบ 0–4 (หมด 1/4 1/2 3/4 เต็ม)';
COMMENT ON COLUMN booking.handover_bikes.out_marks IS 'รอยเดิมที่เห็นตอนส่งมอบ (ไม่บังคับ)';
COMMENT ON COLUMN booking.handover_bikes.in_odometer_km IS 'เลขไมล์ตอนรับคืน · Null = ยังไม่รับคืน (รถคันนี้ออกเช่าอยู่)';
COMMENT ON COLUMN booking.handover_bikes.in_fuel IS 'น้ำมันตอนรับคืน 0–4';
COMMENT ON COLUMN booking.handover_bikes.in_damage IS 'ความเสียหายที่พบตอนรับคืน · Null = ไม่มี';
CREATE UNIQUE INDEX handover_bikes_slot ON booking.handover_bikes (handover_id, slot) WHERE archived_at IS NULL;
-- รถคันหนึ่งออกเช่าได้ครั้งละการจองเดียว
CREATE UNIQUE INDEX handover_bikes_bike_out ON booking.handover_bikes (bike_id) WHERE in_fuel IS NULL AND bike_id IS NOT NULL AND archived_at IS NULL;
CREATE INDEX handover_bikes_by_bike ON booking.handover_bikes (bike_id, created_at DESC) WHERE bike_id IS NOT NULL;
CREATE TRIGGER handover_bikes_touch BEFORE UPDATE ON booking.handover_bikes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.handover_bikes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.handover_bikes TO chounngang_app;
GRANT UPDATE (in_odometer_km, in_fuel, in_damage, updated_by, updated_at, row_version) ON booking.handover_bikes TO chounngang_app;
CREATE POLICY handover_bikes_shop_member ON booking.handover_bikes FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member())
  WITH CHECK (shop_id = app.shop_id() AND app.is_member()
              AND EXISTS (SELECT 1 FROM booking.booking_handovers h WHERE h.id = handover_id AND h.shop_id = app.shop_id())
              AND (bike_id IS NULL OR EXISTS (SELECT 1 FROM shop.bikes k WHERE k.id = bike_id AND k.shop_id = app.shop_id())));
GRANT SELECT ON booking.handover_bikes TO chounngang_admin, chounngang_worker;

-- ---------- รูปสภาพรถ ----------
CREATE TABLE booking.handover_photos (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  stage text NOT NULL CHECK (stage IN ('out', 'in')),
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 49),
  side text NOT NULL CHECK (side IN ('front', 'back', 'left', 'right')),
  file_key text NOT NULL UNIQUE,
  file_mime text NOT NULL CHECK (file_mime IN ('image/jpeg', 'image/png')),
  file_size integer NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT handover_photos_key CHECK (file_key ~ ('^private/handovers/' || shop_id::text || '/[0-9a-f-]{36}\.(jpg|png)$'))
);
COMMENT ON TABLE booking.handover_photos IS 'รูปสภาพรถตอนส่งมอบ (บังคับ 4 ด้านต่อคัน) และตอนรับคืน (ไม่บังคับ) (0054) · อัปโหลดก่อนกดบันทึก ผูกด้วย (การจอง ขั้น คันที่ ด้าน) · ถ่ายใหม่ = แถวเดิมถูกเก็บถาวร ไฟล์เดิมถูกลบ';
COMMENT ON COLUMN booking.handover_photos.stage IS 'out = ตอนส่งมอบ · in = ตอนรับคืน';
COMMENT ON COLUMN booking.handover_photos.slot IS 'คันที่เท่าไรของการจอง ตรงกับ handover_bikes.slot';
COMMENT ON COLUMN booking.handover_photos.side IS 'ด้านของรถ: front หน้า · back หลัง · left ซ้าย · right ขวา';
COMMENT ON COLUMN booking.handover_photos.file_key IS 'private/handovers/<shop_id>/<uuid>.jpg|png อ่านได้ด้วย storage.get() เท่านั้น';
COMMENT ON COLUMN booking.handover_photos.file_mime IS 'ชนิดไฟล์ (image/jpeg, image/png)';
COMMENT ON COLUMN booking.handover_photos.file_size IS 'ขนาดไฟล์ที่เก็บจริง (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)';
COMMENT ON COLUMN booking.handover_photos.file_sha256 IS 'hash ของไฟล์ที่เก็บ';
CREATE UNIQUE INDEX handover_photos_one_per_side ON booking.handover_photos (booking_id, stage, slot, side) WHERE archived_at IS NULL;
CREATE TRIGGER handover_photos_touch BEFORE UPDATE ON booking.handover_photos FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.handover_photos ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.handover_photos TO chounngang_app;
GRANT UPDATE (archived_at, updated_by, updated_at, row_version) ON booking.handover_photos TO chounngang_app;
CREATE POLICY handover_photos_shop_member ON booking.handover_photos FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member())
  WITH CHECK (shop_id = app.shop_id() AND app.is_member()
              AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.shop_id = app.shop_id()));
GRANT SELECT ON booking.handover_photos TO chounngang_admin, chounngang_worker;
