-- 0142 คืนส่วนต่างค่าจองเมื่อเปลี่ยนวันแล้วค่าจองถูกลง (KickRent รอบ 2 · สเปกข้อ 3.3): ที่จด และที่รายงานอ่าน
--   paid_amount ของการจองลดเป็นค่าจองใหม่ แถวนี้บอกว่าลดเมื่อไรและเท่าไร รายงานจึงบวกกลับเข้าเดือนที่จ่าย และนับยอดคืนในเดือนที่จดได้ (server/admin/reports.js)
--   ยังไม่มีใครเขียนที่นี่จนกว่าจะถึง 0143

BEGIN;

CREATE TABLE booking.fee_part_refunds (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  paid_amount bigint NOT NULL CHECK (paid_amount > 0),
  fee_amount bigint NOT NULL CHECK (fee_amount >= 0),
  amount bigint NOT NULL CHECK (amount > 0),
  pick_was timestamptz NOT NULL,
  return_was timestamptz NOT NULL,
  pick_at timestamptz NOT NULL,
  return_at timestamptz NOT NULL,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fee_part_refunds_amounts CHECK (fee_amount + amount = paid_amount),
  CONSTRAINT fee_part_refunds_period CHECK (return_at > pick_at AND return_was > pick_was)
);
CREATE INDEX fee_part_refunds_booking_idx ON booking.fee_part_refunds (booking_id, created_at);
COMMENT ON TABLE booking.fee_part_refunds IS 'เปลี่ยนวันแล้วค่าจองถูกลง และคืนส่วนต่างเข้าบัตร (0142) · 1 แถวต่อการเปลี่ยน 1 ครั้ง · เขียนผ่าน booking.refund_part เท่านั้น (0143) · ร้านอ่านไม่ได้ (จึงไม่มี shop_id)';
COMMENT ON COLUMN booking.fee_part_refunds.booking_id IS 'การจองที่เปลี่ยนวัน';
COMMENT ON COLUMN booking.fee_part_refunds.paid_amount IS 'ค่าจองที่จ่ายไว้ก่อนเปลี่ยน หักยอดที่คืนไปก่อนหน้าแล้ว (สตางค์)';
COMMENT ON COLUMN booking.fee_part_refunds.fee_amount IS 'ค่าจองของวันใหม่ ซึ่งเป็น booking_fees.paid_amount หลังเปลี่ยน (สตางค์)';
COMMENT ON COLUMN booking.fee_part_refunds.amount IS 'ส่วนต่างที่คืน (สตางค์) = paid_amount ลบ fee_amount';
COMMENT ON COLUMN booking.fee_part_refunds.pick_was IS 'วันเวลารับรถเดิม';
COMMENT ON COLUMN booking.fee_part_refunds.return_was IS 'วันเวลาคืนรถเดิม';
COMMENT ON COLUMN booking.fee_part_refunds.pick_at IS 'วันเวลารับรถใหม่';
COMMENT ON COLUMN booking.fee_part_refunds.return_at IS 'วันเวลาคืนรถใหม่';
COMMENT ON COLUMN booking.fee_part_refunds.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.fee_part_refunds.created_by IS 'ลูกค้าที่เปลี่ยนวัน';
COMMENT ON COLUMN booking.fee_part_refunds.created_at IS 'จดเมื่อ = เดือนที่รายงานนับยอดคืน';
COMMENT ON COLUMN booking.fee_part_refunds.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_part_refunds.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_part_refunds.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER fee_part_refunds_touch BEFORE UPDATE ON booking.fee_part_refunds FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.fee_part_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_part_refunds_customer ON booking.fee_part_refunds FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT ON booking.fee_part_refunds TO chounngang_app, chounngang_admin, chounngang_worker;

COMMIT;
