-- 0089 กันจองซ้ำ (KickRent รอบ 1 ชุดที่ 2 · บั๊ก ลค-08)
--   เว็บส่งรหัสสุ่มของการกดยืนยันครั้งนั้นมาด้วย (header Idempotency-Key) · ส่งซ้ำด้วยรหัสเดิมเนื้อหาเดิม = ได้การจองเดิม
--   รหัสเดิมแต่เนื้อหาต่าง = ปฏิเสธ · รหัสผูกกับบัญชีลูกค้า คนอื่นใช้รหัสเดียวกันได้การจองของตัวเอง อ่านของคนอื่นไม่ได้
--   แถวเก่ากว่า 30 วันลบโดย server/reminders.js: เลยเวลาที่เว็บจะส่งซ้ำนานแล้ว

BEGIN;

CREATE TABLE booking.request_keys (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  customer_id uuid NOT NULL REFERENCES core.users (id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  body_hash text NOT NULL CHECK (body_hash ~ '^[0-9a-f]{64}$'),
  booking_id uuid REFERENCES booking.bookings (id) ON DELETE CASCADE,
  tour_booking_id uuid REFERENCES tour.bookings (id) ON DELETE CASCADE,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (customer_id, request_key),
  CONSTRAINT request_keys_one_booking CHECK (num_nonnulls(booking_id, tour_booking_id) = 1)
);
COMMENT ON TABLE booking.request_keys IS 'รหัสกันจองซ้ำของแต่ละคำขอจอง (0089) · ส่งซ้ำได้การจองเดิม · ผูกกับบัญชี · ลบหลัง 30 วัน';
COMMENT ON COLUMN booking.request_keys.customer_id IS 'ลูกค้าที่ส่งคำขอ';
COMMENT ON COLUMN booking.request_keys.request_key IS 'รหัสสุ่มที่เว็บสร้างต่อการกดยืนยัน 1 ครั้ง (header Idempotency-Key)';
COMMENT ON COLUMN booking.request_keys.body_hash IS 'SHA-256 ของเนื้อหาคำขอ · รหัสเดิมแต่ค่านี้ต่าง = ปฏิเสธ';
COMMENT ON COLUMN booking.request_keys.booking_id IS 'การจองรถที่ได้จากคำขอนี้ · Null = คำขอจองทริป';
COMMENT ON COLUMN booking.request_keys.tour_booking_id IS 'การจองทริปที่ได้จากคำขอนี้ · Null = คำขอจองรถ';
COMMENT ON COLUMN booking.request_keys.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.request_keys.created_by IS 'ลูกค้าที่จอง';
COMMENT ON COLUMN booking.request_keys.created_at IS 'เวลาที่จอง';
COMMENT ON COLUMN booking.request_keys.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.request_keys.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.request_keys.row_version IS 'เลขรุ่นของแถว';
CREATE INDEX request_keys_created_idx ON booking.request_keys (created_at);
CREATE TRIGGER request_keys_touch BEFORE UPDATE ON booking.request_keys FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.request_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY request_keys_own ON booking.request_keys TO chounngang_app
  USING (app.shop_id() IS NULL AND customer_id = app.user_id()) WITH CHECK (app.shop_id() IS NULL AND customer_id = app.user_id());
GRANT SELECT, INSERT ON booking.request_keys TO chounngang_app;
GRANT SELECT, DELETE ON booking.request_keys TO chounngang_worker;

COMMIT;
