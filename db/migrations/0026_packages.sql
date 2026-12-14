-- 0026 แพ็กเกจรถ + ทริป · เขียนเอง (เหมือน 0013–0015, 0017, 0020, 0024, 0025)
-- ร้านจับคู่รุ่นรถของร้านกับทริปของร้าน ตั้ง "เช่าอย่างน้อย N วัน" และส่วนลด (บาทหรือ %) ที่ร้านจ่ายเอง
-- ลูกค้าจองรถและทริปพร้อมกันในรายการเดียว (POST /api/bookings ที่มี package): ได้ทั้งคู่หรือไม่ได้เลย
-- ส่วนลดหักจากค่าเช่ารถ (booking.bookings.package_discount รวมอยู่ใน discount_amount) ค่าคอมมิชชันคิดจากยอดหลังหัก
-- ทริปยังจ่ายผู้จัดในวันเดินทางเต็มราคาเหมือนเดิม
-- 1) tour.packages: แพ็กเกจของร้าน · รอทีมงานตรวจ (pending) หรือขึ้นเว็บทันที ตามค่า review.packages ใน sys.settings
--    ร้านแก้แพ็กเกจที่ผ่านแล้ว แพ็กเกจกลับไปรอตรวจ (trigger tour.guard_package) · ร้านพักขาย (paused) หรือถอน (withdrawn) เองได้
-- 2) booking.bookings.package_id, package_discount: การจองรถครั้งไหนจองเป็นแพ็กเกจ และส่วนลดเท่าไร
--    ลูกค้ายกเลิกทริปของแพ็กเกจเอง ส่วนลดหายไป (ยอดที่ร้านกลับมาเท่าราคาเต็ม) · ร้านปิดรอบ (คลื่นลมแรง) ส่วนลดยังอยู่
-- 3) sys.settings: review.packages (ต้องรอตรวจไหม) และ pricing.package_max_discount (ส่วนลดสูงสุด)
-- เงินเป็นสตางค์ (bigint) เหมือนตารางอื่น

-- ---------- 3) ค่าตั้งค่า (ก่อนตาราง เพราะ trigger อ่าน) ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('review.packages', 'review', 'แพ็กเกจใหม่ต้องรอทีมงานตรวจ',
   'เปิด: แพ็กเกจรถ + ทริปที่ร้านเพิ่มหรือแก้ รอทีมงานกดเผยแพร่ในหลังบ้านก่อนขึ้นเว็บ · ปิด: ขึ้นเว็บทันที ทีมงานเอาออกได้ภายหลัง (ทั้งสองแบบบันทึกลง audit log)',
   'boolean', 'true', 'true', NULL, NULL, NULL, 40),
  ('pricing.package_max_discount', 'pricing', 'ส่วนลดแพ็กเกจสูงสุด',
   'ส่วนลดที่ร้านตั้งให้แพ็กเกจรถ + ทริปได้สูงสุด เทียบกับราคาเต็มของแพ็กเกจ (ค่าเช่ารถตามวันขั้นต่ำ + ทริป 1 คนหรือ 1 กลุ่ม) กันร้านตั้งผิด · ส่วนลดตอนจองไม่เกินค่าเช่ารถเสมอ',
   'percent', '0.5', '0.5', 0.05, 0.9, NULL, 60)
ON CONFLICT (key) DO NOTHING;

CREATE SCHEMA IF NOT EXISTS tour;

-- แพ็กเกจใหม่ต้องรอตรวจไหม (ค่าเดียวกับหลังบ้าน › ตั้งค่า) · ไม่มีแถว = ต้องรอ
CREATE FUNCTION tour.packages_need_review() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT coalesce((SELECT (s.value)::boolean FROM sys.settings s WHERE s.key = 'review.packages' AND s.archived_at IS NULL), true) $$;
REVOKE ALL ON FUNCTION tour.packages_need_review() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tour.packages_need_review() TO chounngang_app, chounngang_worker, chounngang_admin;

-- ---------- 1) แพ็กเกจ ----------
CREATE TABLE tour.packages (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  bike_model_id uuid NOT NULL REFERENCES catalog.bike_models (id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  min_days smallint NOT NULL CHECK (min_days BETWEEN 1 AND 30),
  discount_type text NOT NULL CHECK (discount_type IN ('baht', 'percent')),
  discount_value bigint NOT NULL CHECK (discount_value > 0),
  title_th text CHECK (length(btrim(title_th)) BETWEEN 5 AND 120),
  title_en text CHECK (length(btrim(title_en)) BETWEEN 5 AND 120),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected', 'paused', 'withdrawn')),
  review_note text CHECK (length(review_note) <= 1000),
  reviewed_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (shop_id, slug),
  FOREIGN KEY (trip_id, shop_id) REFERENCES tour.trips (id, shop_id) ON DELETE RESTRICT,   -- ทริปของร้านเดียวกันเท่านั้น
  CONSTRAINT packages_percent CHECK (discount_type <> 'percent' OR discount_value BETWEEN 1 AND 90),
  CONSTRAINT packages_baht CHECK (discount_type <> 'baht' OR discount_value <= 10000000),
  CONSTRAINT packages_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL)
);
COMMENT ON TABLE tour.packages IS 'แพ็กเกจรถ + ทริปของร้าน: รุ่นรถของร้าน + ทริปของร้าน เช่าอย่างน้อย min_days วัน ได้ส่วนลดที่ร้านจ่ายเอง · ขึ้นในหน้ากิจกรรม หน้าร้าน และคู่มือจุดหมาย';
COMMENT ON COLUMN tour.packages.slug IS 'รหัสแพ็กเกจในลิงก์ (#/activities?package=<slug>) ไม่ซ้ำในร้านเดียวกัน';
COMMENT ON COLUMN tour.packages.bike_model_id IS 'รุ่นรถในแพ็กเกจ (ร้านต้องมีรุ่นนี้ใน shop.fleet_lines) · ลูกค้าเลือกแพ็กเกจราคา (rate plan) เองตอนจอง';
COMMENT ON COLUMN tour.packages.min_days IS 'เช่ารถอย่างน้อยกี่วันถึงได้ส่วนลด';
COMMENT ON COLUMN tour.packages.discount_type IS 'baht: ลดเป็นเงิน (discount_value สตางค์) · percent: ลดเป็น % ของราคาเต็ม (ค่าเช่ารถ + ทริป) discount_value 1–90';
COMMENT ON COLUMN tour.packages.discount_value IS 'สตางค์ (baht) หรือเปอร์เซ็นต์เต็มหน่วย (percent) · ส่วนลดตอนจองไม่เกินค่าเช่ารถ';
COMMENT ON COLUMN tour.packages.title_th IS 'ชื่อแพ็กเกจ (ไม่บังคับ) · Null = ชื่อรถ + ชื่อทริป';
COMMENT ON COLUMN tour.packages.status IS 'pending รอทีมงานตรวจ, published ขึ้นเว็บ, rejected ไม่ผ่าน (review_note), paused ร้านพักขาย, withdrawn ร้านถอน';
CREATE INDEX packages_shop_idx ON tour.packages (shop_id, created_at);
CREATE INDEX packages_trip_idx ON tour.packages (trip_id);
CREATE INDEX packages_live_idx ON tour.packages (status) WHERE archived_at IS NULL;
CREATE TRIGGER packages_touch BEFORE UPDATE ON tour.packages FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ร้านเพิ่ม: รอตรวจ หรือขึ้นเว็บทันทีเมื่อหลังบ้านปิดการตรวจ · แก้ของที่ผ่านแล้ว = กลับไปรอตรวจ (หรือขึ้นต่อทันที)
-- ร้านเปลี่ยนสถานะเองได้แค่ พักขาย กลับมาขาย (ที่เคยผ่านแล้ว) และถอน (หลังบ้านและงานเบื้องหลังไม่ผ่านกฎนี้)
CREATE FUNCTION tour.guard_package() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free boolean;
BEGIN
  IF current_user IN ('chounngang_admin', 'chounngang_worker', 'postgres') THEN RETURN NEW; END IF;
  free := NOT tour.packages_need_review();
  IF TG_OP = 'INSERT' THEN
    IF free THEN NEW.status := 'published'; NEW.reviewed_at := now(); END IF;
    RETURN NEW;
  END IF;
  IF (NEW.trip_id, NEW.bike_model_id, NEW.min_days, NEW.discount_type, NEW.discount_value, NEW.title_th, NEW.title_en)
     IS DISTINCT FROM (OLD.trip_id, OLD.bike_model_id, OLD.min_days, OLD.discount_type, OLD.discount_value, OLD.title_th, OLD.title_en)
     AND OLD.status IN ('published', 'paused', 'rejected') AND NEW.status <> 'withdrawn' THEN
    NEW.status := CASE WHEN free THEN 'published' ELSE 'pending' END;
    NEW.review_note := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := CASE WHEN free THEN now() END;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'published' AND NEW.status IN ('paused', 'withdrawn'))
    OR (OLD.status = 'paused' AND NEW.status = 'published' AND OLD.reviewed_at IS NOT NULL)
    OR (OLD.status = 'paused' AND NEW.status = 'withdrawn')
    OR (OLD.status IN ('pending', 'rejected') AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'bad_status' USING ERRCODE = 'P0001', HINT = 'bad_status', DETAIL = OLD.status || ' -> ' || NEW.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER packages_guard BEFORE INSERT OR UPDATE ON tour.packages FOR EACH ROW EXECUTE FUNCTION tour.guard_package();

-- ---------- 2) การจองรถที่จองเป็นแพ็กเกจ ----------
ALTER TABLE booking.bookings ADD COLUMN IF NOT EXISTS package_id uuid REFERENCES tour.packages (id) ON DELETE RESTRICT;
ALTER TABLE booking.bookings ADD COLUMN IF NOT EXISTS package_discount bigint NOT NULL DEFAULT 0 CHECK (package_discount >= 0);
COMMENT ON COLUMN booking.bookings.package_id IS 'จองเป็นแพ็กเกจรถ + ทริป (0026) · ทริปของแพ็กเกจคือ tour.bookings ที่ bike_booking_id = การจองนี้';
COMMENT ON COLUMN booking.bookings.package_discount IS 'ส่วนลดแพ็กเกจที่ร้านให้ (สตางค์ รวมอยู่ใน discount_amount แล้ว) · 0 เมื่อลูกค้ายกเลิกทริปของแพ็กเกจ';
CREATE INDEX IF NOT EXISTS bookings_package_idx ON booking.bookings (package_id) WHERE package_id IS NOT NULL;
-- ยอดรวม = ค่าเช่า + บริการเสริม − ส่วนลดแพ็กเกจ (rent_amount คือผลรวมของ booking_items เสมอ)
ALTER TABLE booking.bookings DROP CONSTRAINT IF EXISTS bookings_total_check;
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_total_check CHECK (total_amount = rent_amount + addons_amount - package_discount);
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_package_only_check CHECK (package_discount = 0 OR package_id IS NOT NULL);
-- booking_events.kind เพิ่ม 'package_dropped' (ลูกค้ายกเลิกทริปของแพ็กเกจ รถกลับเป็นราคาเต็ม)
ALTER TABLE booking.booking_events DROP CONSTRAINT IF EXISTS booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled', 'picked_up', 'returned',
  'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added', 'package_dropped'));

-- ---------- สิทธิ์: API ของลูกค้าและร้าน (chounngang_app) ----------
ALTER TABLE tour.packages ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON tour.packages TO chounngang_app;
GRANT UPDATE (trip_id, bike_model_id, min_days, discount_type, discount_value, title_th, title_en, status, updated_by, updated_at, row_version) ON tour.packages TO chounngang_app;
-- ทุกคนเห็นแพ็กเกจที่ขึ้นเว็บ ของร้านที่เปิดอยู่ ที่ทริปยังขายอยู่
CREATE POLICY packages_public_read ON tour.packages FOR SELECT TO chounngang_app
  USING (status = 'published' AND archived_at IS NULL
         AND EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = shop_id AND s.status = 'active')
         AND EXISTS (SELECT 1 FROM tour.trips t WHERE t.id = trip_id AND t.status = 'published' AND t.archived_at IS NULL));
CREATE POLICY packages_shop_read ON tour.packages FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY packages_shop_insert ON tour.packages FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')
              AND status = CASE WHEN tour.packages_need_review() THEN 'pending' ELSE 'published' END
              AND review_note IS NULL AND reviewed_by IS NULL);
CREATE POLICY packages_shop_update ON tour.packages FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status <> 'withdrawn')
  WITH CHECK (shop_id = app.shop_id());

-- งานเบื้องหลังอ่านได้ · หลังบ้านอ่านทุกร้าน ตรวจแพ็กเกจ (แก้ได้แค่คอลัมน์ผลการตรวจ)
GRANT SELECT ON tour.packages TO chounngang_worker;
GRANT SELECT ON tour.packages TO chounngang_admin;
GRANT UPDATE (status, review_note, reviewed_by, reviewed_at, updated_by, updated_at, row_version) ON tour.packages TO chounngang_admin;
