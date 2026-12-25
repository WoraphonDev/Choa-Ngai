-- 0085 ค่าจองของแต่ละการจอง (KickRent รอบ 1 ชุดที่ 1 · สเปกข้อ 2 และ 3.1)
--   ลูกค้าจ่ายค่าจองให้แพลตฟอร์ม แยกจากค่าเช่าที่จ่ายที่ร้าน · ชุดนี้คิดและบันทึกอย่างเดียว ยังไม่เก็บเงิน
--   1) booking.booking_fees   การจองละ 1 แถว: เงื่อนไข ณ วันจอง และยอด · ไม่มีแถว = การจองก่อนมีค่าจอง ใช้กติกาเดิมทั้งหมด
--                             (จึงห้ามเติมแถวย้อนหลังให้การจองเก่า)
--   2) ค่าตั้งค่า               booking_fee.* และค่าคอมของร้านใหม่ new_shop.commission_rate = 0%
--   เป็นตารางแยก ไม่ใช่คอลัมน์ใน booking.bookings เพราะร้านอ่านการจองของร้านตัวเองได้ทุกคอลัมน์ แต่ต้องไม่เห็นค่าจอง
--   booking.bookings ไม่เปลี่ยน: total_amount ยังเป็นค่าเช่า + บริการเสริม − ส่วนลดแพ็กเกจ และค่าคอมยังคิดจากยอดนั้น
--   ไม่แตะค่าคอมของร้านเดิมและค่ากลาง commission.rate: ปรับด้วย deploy/launch-commission.sh ในวันเปิดใช้จริง

BEGIN;

CREATE TABLE booking.booking_fees (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL UNIQUE REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  base_amount bigint NOT NULL CHECK (base_amount >= 0),
  rate numeric NOT NULL CHECK (rate BETWEEN 0 AND 1),
  min_amount bigint NOT NULL CHECK (min_amount >= 0),
  repeat_discount numeric NOT NULL CHECK (repeat_discount BETWEEN 0 AND 1),
  discount_reason text CHECK (discount_reason IN ('repeat')),
  applied_rate numeric NOT NULL,
  fee_amount bigint NOT NULL,
  vat_registered boolean NOT NULL,
  vat_amount bigint NOT NULL,
  net_amount bigint NOT NULL,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  -- ยอดต้องตรงกับเงื่อนไขในแถวเดียวกันเสมอ (สูตรเดียวกับ server/lib/booking-fee.js): เขียนยอดอื่นลงไปไม่ได้
  CONSTRAINT booking_fees_applied_rate CHECK (applied_rate = rate * (1 - CASE WHEN discount_reason IS NULL THEN 0 ELSE repeat_discount END)),
  CONSTRAINT booking_fees_amount CHECK (fee_amount = floor(greatest(base_amount * applied_rate, min_amount) / 100 + 0.5) * 100),
  CONSTRAINT booking_fees_vat CHECK (vat_amount = CASE WHEN vat_registered THEN round(fee_amount::numeric * 7 / 107) ELSE 0 END),
  CONSTRAINT booking_fees_net CHECK (net_amount = fee_amount - vat_amount)
);

COMMENT ON TABLE booking.booking_fees IS 'ค่าจองที่ลูกค้าจ่ายให้แพลตฟอร์ม การจองละ 1 แถว (0085) · ไม่มีแถว = การจองก่อนมีค่าจอง ใช้กติกาเดิม ห้ามเติมย้อนหลัง · ร้านอ่านไม่ได้ · ไม่รวมใน bookings.total_amount';
COMMENT ON COLUMN booking.booking_fees.booking_id IS 'การจอง';
COMMENT ON COLUMN booking.booking_fees.base_amount IS 'ฐานที่ใช้คิด (สตางค์) = bookings.total_amount ตอนคิด หักบริการเสริมที่เพิ่มหลังจอง · ไม่รวมทริปและมัดจำ';
COMMENT ON COLUMN booking.booking_fees.rate IS 'อัตราค่าจอง ณ วันจอง 0.12 = 12% (booking_fee.rate)';
COMMENT ON COLUMN booking.booking_fees.min_amount IS 'ค่าจองขั้นต่ำ ณ วันจอง (สตางค์ booking_fee.min_amount)';
COMMENT ON COLUMN booking.booking_fees.repeat_discount IS 'ส่วนลดเช่าซ้ำร้านเดิม ณ วันจอง 0.5 = ครึ่งหนึ่ง (booking_fee.repeat_discount) · ใช้เมื่อ discount_reason มีค่า';
COMMENT ON COLUMN booking.booking_fees.discount_reason IS 'ได้ส่วนลดเพราะอะไร: repeat = เคยเช่าร้านนี้และร้านกดคืนรถแล้ว · Null = ไม่ได้ส่วนลด';
COMMENT ON COLUMN booking.booking_fees.applied_rate IS 'อัตราที่ใช้จริงหลังส่วนลด เช่น 0.06';
COMMENT ON COLUMN booking.booking_fees.fee_amount IS 'ค่าจอง (สตางค์) = มากกว่าระหว่าง ฐาน × อัตราที่ใช้จริง กับขั้นต่ำ ปัดเป็นบาทเต็มครั้งเดียว ครึ่งบาทปัดขึ้น · รวม VAT แล้วถ้าจด';
COMMENT ON COLUMN booking.booking_fees.vat_registered IS 'แพลตฟอร์มจด VAT อยู่ ณ วันจอง (booking_fee.vat_registered)';
COMMENT ON COLUMN booking.booking_fees.vat_amount IS 'VAT ที่ถอดจากค่าจอง (สตางค์) = ค่าจอง × 7/107 · 0 เมื่อไม่จด VAT';
COMMENT ON COLUMN booking.booking_fees.net_amount IS 'ค่าจองก่อน VAT (สตางค์) = fee_amount − vat_amount';
COMMENT ON COLUMN booking.booking_fees.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.booking_fees.created_by IS 'ลูกค้าที่จอง';
COMMENT ON COLUMN booking.booking_fees.created_at IS 'เวลาที่จอง';
COMMENT ON COLUMN booking.booking_fees.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.booking_fees.updated_at IS 'คิดใหม่ล่าสุดเมื่อ (ลูกค้าเปลี่ยนวัน)';
COMMENT ON COLUMN booking.booking_fees.row_version IS 'เลขรุ่นของแถว';

CREATE TRIGGER booking_fees_touch BEFORE UPDATE ON booking.booking_fees FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- สิทธิ์ ----------
-- ลูกค้าเห็นและเขียนได้เฉพาะของการจองตัวเอง และเฉพาะเมื่อไม่ได้เปิดร้านอยู่ (app.shop_id ว่าง): ทุกคำขอของเว็บร้านจึงได้ 0 แถว
-- เงื่อนไข (อัตรา ขั้นต่ำ ส่วนลด สถานะ VAT) แก้หลังจองไม่ได้ คิดใหม่ได้เฉพาะฐานและยอด
ALTER TABLE booking.booking_fees ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_fees_customer ON booking.booking_fees TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()))
  WITH CHECK (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT, INSERT ON booking.booking_fees TO chounngang_app;
GRANT UPDATE (base_amount, fee_amount, vat_amount, net_amount, updated_by, updated_at, row_version) ON booking.booking_fees TO chounngang_app;
GRANT SELECT ON booking.booking_fees TO chounngang_admin, chounngang_worker;

-- ---------- ค่าตั้งค่า ----------
-- booking_fee.* ไม่อยู่ใน src/config.js และ GET /api/settings ไม่ส่ง: ลูกค้าเห็นค่าจองเป็นบาทเท่านั้น (server/routes/public.js)
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking_fee.rate', 'booking', 'อัตราค่าจอง', 'ค่าจองที่ลูกค้าจ่าย คิดจากค่าเช่า + บริการเสริม − ส่วนลดแพ็กเกจ · ใช้กับการจองใหม่ การจองที่ทำไปแล้วคงอัตราเดิม · ลูกค้าเห็นเป็นบาท ไม่เห็นเปอร์เซ็นต์', 'percent', '0.12', '0.12', 0, 1, NULL, 1),
  ('booking_fee.min_amount', 'booking', 'ค่าจองขั้นต่ำ', 'ต่อ 1 การจอง ไม่ว่ากี่คัน · ใช้กับลูกค้าที่ได้ส่วนลดเช่าซ้ำด้วย · การจองที่ทำไปแล้วไม่เปลี่ยน', 'money', '3000', '3000', 0, NULL, NULL, 2),
  ('booking_fee.repeat_discount', 'booking', 'ส่วนลดค่าจองเมื่อเช่าซ้ำร้านเดิม', 'ลูกค้าที่เคยเช่าร้านนั้นผ่านเว็บและร้านกดคืนรถแล้ว · 50% = คิดค่าจองครึ่งเดียว · การจองที่ทำไปแล้วไม่เปลี่ยน', 'percent', '0.5', '0.5', 0, 1, NULL, 3),
  ('booking_fee.vat_registered', 'booking', 'แพลตฟอร์มจด VAT แล้ว (ค่าจอง)', 'เปิด = ถอด VAT 7% ออกจากค่าจองเดิม ลูกค้าจ่ายเท่าเดิม · ปิด = ไม่มี VAT ในค่าจอง · ไม่เกี่ยวกับ VAT ของร้านและใบแจ้งหนี้ถึงร้าน', 'boolean', 'false', 'false', NULL, NULL, NULL, 4),
  ('new_shop.commission_rate', 'new_shop', 'ค่าคอมของร้านใหม่', 'อัตราที่ร้านได้ตอนอนุมัติใบสมัคร · ร้านที่เปิดอยู่แล้วใช้อัตราของร้านตัวเอง', 'percent', '0', '0', 0, 0.5, NULL, 5);

COMMIT;
