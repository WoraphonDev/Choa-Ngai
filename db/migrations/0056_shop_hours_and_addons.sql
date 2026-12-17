-- 0056 เวลาเปิดปิดรายวัน วันหยุดพิเศษ และส่วนเสริมที่ร้านตั้งเอง (docs/CONTENT-AUDIT.md S5 + S8, mockup C)
--   shop.opening_hours: เวลาเปิดปิดของแต่ละวันในสัปดาห์ (1 = จันทร์ … 7 = อาทิตย์) หรือปิดทั้งวัน
--     ร้านที่ยังไม่มีแถว = เปิดทุกวันตาม shops.open_time/close_time (ค่าที่ตั้งตอนสมัคร)
--     เมื่อร้านบันทึกเวลารายวัน API เขียนครบ 7 แถว และตั้ง shops.open_time/close_time = เวลาเปิดเร็วสุด/ปิดช้าสุด (หน้าเก่าและ SEO ยังใช้)
--   shop.closures: วันหยุดพิเศษเป็นช่วงวันที่ เช่น หยุดปีใหม่ · ลบ = archived_at
--   ลูกค้ารับหรือคืนรถในวันที่ร้านปิด หรือนอกเวลาเปิดของวันนั้นไม่ได้ (API ตรวจตอนจองและตอนเปลี่ยนวัน) แต่เช่าคร่อมวันปิดได้
--   ปิดวันที่มีการจองรับหรือคืนอยู่แล้ว: บันทึกได้ การจองเดิมไม่ถูกยกเลิก API ตอบรายการให้ร้านติดต่อลูกค้า
--   shop.addons เพิ่ม: ส่วนเสริมที่ร้านสร้างเอง (is_custom) ฟรีเมื่อเช่าครบกี่วัน และหมายเหตุที่ลูกค้าเห็น (เช่น พื้นที่ส่งรถ)

-- ---------- เวลาเปิดปิดรายวัน ----------
CREATE TABLE shop.opening_hours (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  is_open boolean NOT NULL DEFAULT true,
  open_time time,
  close_time time,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT opening_hours_times CHECK (CASE WHEN is_open THEN open_time IS NOT NULL AND close_time IS NOT NULL AND close_time > open_time
                                             ELSE open_time IS NULL AND close_time IS NULL END)
);
COMMENT ON TABLE shop.opening_hours IS 'เวลาเปิดปิดของร้านแต่ละวันในสัปดาห์ (0056) · ไม่มีแถว = เปิดทุกวันตาม shops.open_time/close_time · ลูกค้ารับหรือคืนรถได้เฉพาะในเวลาเปิด';
COMMENT ON COLUMN shop.opening_hours.weekday IS 'วันในสัปดาห์แบบ ISO: 1 จันทร์ … 7 อาทิตย์';
COMMENT ON COLUMN shop.opening_hours.is_open IS 'เปิดวันนี้ไหม · false = ปิดทั้งวันทุกสัปดาห์';
COMMENT ON COLUMN shop.opening_hours.open_time IS 'เวลาเปิด (เวลาไทย) · Null เมื่อปิด';
COMMENT ON COLUMN shop.opening_hours.close_time IS 'เวลาปิด (เวลาไทย) ต้องหลังเวลาเปิด · Null เมื่อปิด';
CREATE UNIQUE INDEX opening_hours_day ON shop.opening_hours (shop_id, weekday) WHERE archived_at IS NULL;
CREATE TRIGGER opening_hours_touch BEFORE UPDATE ON shop.opening_hours FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.opening_hours ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON shop.opening_hours TO chounngang_app;
GRANT UPDATE (is_open, open_time, close_time, archived_at, updated_by, updated_at, row_version) ON shop.opening_hours TO chounngang_app;
CREATE POLICY opening_hours_public_read ON shop.opening_hours FOR SELECT TO chounngang_app USING (archived_at IS NULL);
CREATE POLICY opening_hours_shop_manager ON shop.opening_hours FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'));
GRANT SELECT ON shop.opening_hours TO chounngang_admin, chounngang_worker;

-- ---------- วันหยุดพิเศษ ----------
CREATE TABLE shop.closures (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 2 AND 120),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT closures_span CHECK (ends_on >= starts_on AND ends_on - starts_on <= 60)
);
COMMENT ON TABLE shop.closures IS 'วันหยุดพิเศษของร้าน (0056) เช่น หยุดปีใหม่ · ลูกค้ารับหรือคืนรถในช่วงนี้ไม่ได้ เช่าคร่อมได้ · ลบ = archived_at';
COMMENT ON COLUMN shop.closures.starts_on IS 'ปิดตั้งแต่วันที่ (รวมวันนี้)';
COMMENT ON COLUMN shop.closures.ends_on IS 'ปิดถึงวันที่ (รวมวันนี้) · ไม่เกิน 61 วันต่อช่วง';
COMMENT ON COLUMN shop.closures.reason IS 'เหตุผลที่ลูกค้าเห็นในหน้าร้าน เช่น หยุดปีใหม่';
CREATE INDEX closures_by_shop ON shop.closures (shop_id, ends_on) WHERE archived_at IS NULL;
CREATE TRIGGER closures_touch BEFORE UPDATE ON shop.closures FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.closures ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON shop.closures TO chounngang_app;
GRANT UPDATE (archived_at, updated_by, updated_at, row_version) ON shop.closures TO chounngang_app;
CREATE POLICY closures_public_read ON shop.closures FOR SELECT TO chounngang_app USING (archived_at IS NULL);
CREATE POLICY closures_shop_manager ON shop.closures FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'));
GRANT SELECT ON shop.closures TO chounngang_admin, chounngang_worker;

-- ---------- ส่วนเสริม: ร้านตั้งเอง ----------
ALTER TABLE shop.addons
  ADD COLUMN is_custom boolean NOT NULL DEFAULT false,
  ADD COLUMN free_from_days smallint CHECK (free_from_days BETWEEN 1 AND 60),
  ADD COLUMN note_th text CHECK (length(btrim(note_th)) BETWEEN 1 AND 200),
  ADD COLUMN note_en text CHECK (length(btrim(note_en)) BETWEEN 1 AND 200);
COMMENT ON COLUMN shop.addons.is_custom IS 'ร้านสร้างเอง (0056) · false = ส่วนเสริมมาตรฐานของระบบ (หมวก ที่จับมือถือ เสื้อกันฝน กล่องท้าย ส่งรถ) ปิดได้ ลบไม่ได้';
COMMENT ON COLUMN shop.addons.free_from_days IS 'ฟรีเมื่อเช่าตั้งแต่กี่วัน (0056) เช่น ส่งรถฟรีเมื่อเช่า 7 วัน · Null = ไม่มี';
COMMENT ON COLUMN shop.addons.note_th IS 'หมายเหตุที่ลูกค้าเห็น (0056) เช่น พื้นที่ส่งรถ';
COMMENT ON COLUMN shop.addons.note_en IS 'หมายเหตุที่ลูกค้าเห็น ภาษาอังกฤษ (0056)';
