-- 0022 เงื่อนไขการยกเลิกที่ร้านเลือกเอง (ข้อ 8 แบบ B): 4 แบบสำเร็จรูป + "กำหนดเอง"
--   free     ยกเลิกฟรีจนถึงเวลารับรถ                    (0 ชม. · ไม่มาก็คิดค่าเช่า 1 วันต่อคัน)
--   flex24   ยกเลิกฟรีก่อนรับรถ 24 ชม. แล้วคิดค่าเช่า 1 วันต่อคัน   (ค่าเริ่มต้น)
--   mod48    ยกเลิกฟรีก่อนรับรถ 48 ชม. แล้วคิดค่าเช่า 1 วันต่อคัน
--   strict7  ยกเลิกฟรีก่อนรับรถ 7 วัน แล้วคิดค่าเช่าทั้งหมด
--   custom   ร้านเลือกชั่วโมง (0–720) และค่าธรรมเนียม (1–3 วันต่อคัน หรือทั้งหมด) เอง
-- ใช้กับแพ็กเกจที่จ่ายที่ร้าน (ยืดหยุ่น, ยืดหยุ่น + ประกัน) แพ็กเกจไม่คืนเงินไม่เปลี่ยน
-- การจองเดิมใช้เงื่อนไขตอนที่ลูกค้าจอง: booking_items เก็บสำเนาไว้ (trigger ด้านล่างเติมจากแพ็กเกจตอน insert)

-- ค่าธรรมเนียมหลังหมดเวลา: Null = ค่าเช่าทั้งหมดของรายการนั้น
ALTER TABLE shop.rate_plans ALTER COLUMN late_cancel_fee_days DROP NOT NULL;
COMMENT ON COLUMN shop.rate_plans.late_cancel_fee_days IS 'ยกเลิกหลังหมดเวลายกเลิกฟรี คิดค่าเช่ากี่วันต่อคัน · Null = ค่าเช่าทั้งหมด';

ALTER TABLE shop.shops
  ADD COLUMN cancel_policy text NOT NULL DEFAULT 'flex24'
    CONSTRAINT shops_cancel_policy_check CHECK (cancel_policy IN ('free', 'flex24', 'mod48', 'strict7', 'custom')),
  ADD COLUMN cancel_fee_days smallint DEFAULT 1
    CONSTRAINT shops_cancel_fee_days_check CHECK (cancel_fee_days BETWEEN 1 AND 30);
ALTER TABLE shop.shops ADD CONSTRAINT shops_cancel_notice_hours_range CHECK (cancel_notice_hours BETWEEN 0 AND 720);
COMMENT ON COLUMN shop.shops.cancel_policy IS 'เงื่อนไขการยกเลิกที่ร้านเลือก: free / flex24 / mod48 / strict7 / custom (ชั่วโมงอยู่ที่ cancel_notice_hours)';
COMMENT ON COLUMN shop.shops.cancel_fee_days IS 'ยกเลิกหลังหมดเวลา คิดค่าเช่ากี่วันต่อคัน · Null = ค่าเช่าทั้งหมด · Default: 1';

UPDATE shop.shops SET cancel_policy = CASE
  WHEN cancel_notice_hours = 0 THEN 'free' WHEN cancel_notice_hours = 24 THEN 'flex24' WHEN cancel_notice_hours = 48 THEN 'mod48' ELSE 'custom' END;

-- สำเนาเงื่อนไขในแต่ละรายการของการจอง
ALTER TABLE booking.booking_items
  ADD COLUMN free_cancel_hours smallint CONSTRAINT booking_items_free_cancel_hours_check CHECK (free_cancel_hours >= 0),
  ADD COLUMN late_cancel_fee_days smallint CONSTRAINT booking_items_late_cancel_fee_days_check CHECK (late_cancel_fee_days >= 0),
  ADD COLUMN cancel_terms_at timestamptz;
COMMENT ON COLUMN booking.booking_items.free_cancel_hours IS 'สำเนาจากแพ็กเกจตอนจอง: ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง · Null = ไม่คืนเงิน';
COMMENT ON COLUMN booking.booking_items.late_cancel_fee_days IS 'สำเนาจากแพ็กเกจตอนจอง: ค่าเช่ากี่วันต่อคันเมื่อยกเลิกช้า · Null = ทั้งหมด';
COMMENT ON COLUMN booking.booking_items.cancel_terms_at IS 'เวลาที่คัดลอกเงื่อนไข (ตอน insert)';

UPDATE booking.booking_items i SET free_cancel_hours = p.free_cancel_hours, late_cancel_fee_days = p.late_cancel_fee_days, cancel_terms_at = i.created_at
FROM shop.rate_plans p WHERE p.id = i.rate_plan_id AND i.cancel_terms_at IS NULL;

CREATE FUNCTION booking.copy_cancel_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT p.free_cancel_hours, p.late_cancel_fee_days INTO NEW.free_cancel_hours, NEW.late_cancel_fee_days
  FROM shop.rate_plans p WHERE p.id = NEW.rate_plan_id;
  NEW.cancel_terms_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION booking.copy_cancel_terms() FROM PUBLIC;
CREATE TRIGGER booking_items_cancel_terms BEFORE INSERT ON booking.booking_items FOR EACH ROW EXECUTE FUNCTION booking.copy_cancel_terms();

-- ร้าน (เจ้าของ/ผู้จัดการ ผ่าน PUT /api/partner/policy) แก้สองคอลัมน์ใหม่ได้ เหมือน cancel_notice_hours
GRANT UPDATE (cancel_policy, cancel_fee_days) ON shop.shops TO chounngang_app;
