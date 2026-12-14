-- 0018 เชื่อม PMS จากเซิร์ฟเวอร์ (แทนการเรียกจากเบราว์เซอร์) และกำหนดเวลาให้ร้านจัดการจองซ้อน · เขียนเอง (เหมือน 0014, 0015)
--   - API key และ signing secret ของ PMS เก็บแบบเข้ารหัส (AES-256-GCM ด้วยกุญแจ PMS_SECRET_KEY ใน .env) ใน api_key_ref /
--     webhook_secret_ref: 'enc:v1:<base64>' · เบราว์เซอร์ไม่เคยได้ API key กลับไป
--   - งานที่คุยกับ PMS (ซิงก์ ดึงเหตุการณ์ ส่งการจอง ยกเลิก) ทำโดย chounngang_worker (server/pms/) ร้านเห็นผลผ่าน RLS
--   - จองซ้อน: PMS ไม่มีรถให้การจองที่ยืนยันกับลูกค้าแล้ว → ร้านต้องจัดการภายใน pms.overbooking_hours ชั่วโมง
--     (และไม่ช้ากว่า pms.overbooking_before_pickup_hours ก่อนรับรถ) · เกินเวลา → ลูกค้าได้ยกเลิกฟรี เห็นร้านอื่นที่มีรถว่าง
--     และย้ายการจองได้ ทีมงานเห็นในหลังบ้าน

-- 1) การเชื่อมต่อ: ที่เก็บกุญแจที่เข้ารหัสยาวกว่า 200 ตัวอักษร · ชื่อระบบของร้าน · ดึงเหตุการณ์ล่าสุดเมื่อไร
ALTER TABLE pms.connections DROP CONSTRAINT connections_api_key_ref_len_check;
ALTER TABLE pms.connections DROP CONSTRAINT connections_webhook_secret_ref_len_check;
ALTER TABLE pms.connections ADD CONSTRAINT connections_api_key_ref_len_check CHECK (length(api_key_ref) <= 1000);
ALTER TABLE pms.connections ADD CONSTRAINT connections_webhook_secret_ref_len_check CHECK (length(webhook_secret_ref) <= 1000);
ALTER TABLE pms.connections ADD COLUMN property_name text CHECK (length(property_name) <= 150);
ALTER TABLE pms.connections ADD COLUMN last_pull_at timestamptz;
ALTER TABLE pms.connections ADD COLUMN api_key_hint text CHECK (length(api_key_hint) <= 12);
COMMENT ON COLUMN pms.connections.api_key_ref IS 'API key ของ PMS เข้ารหัสด้วย PMS_SECRET_KEY: enc:v1:<base64 ของ iv|tag|ciphertext> (server/pms/secrets.js) · ไม่ส่งกลับไปที่เบราว์เซอร์';
COMMENT ON COLUMN pms.connections.webhook_secret_ref IS 'signing secret ของ webhook (HMAC-SHA256) เข้ารหัสแบบเดียวกับ api_key_ref · เจ้าของและผู้จัดการร้านดูได้เพื่อใส่ใน PMS';
COMMENT ON COLUMN pms.connections.property_name IS 'ชื่อร้านในระบบ PMS (จาก GET /health)';
COMMENT ON COLUMN pms.connections.last_pull_at IS 'ดึง GET /events ล่าสุดเมื่อไร (ใช้นับรอบ pull_interval_minutes)';
COMMENT ON COLUMN pms.connections.api_key_hint IS '4 ตัวท้ายของ API key ให้ร้านจำได้ว่าใช้คีย์ไหน';

-- ร้านแก้การเชื่อมต่อของตัวเองได้เฉพาะค่าตั้ง ไม่ใช่สถานะ cursor หรือเวลาซิงก์ (worker เขียน)
REVOKE INSERT, UPDATE ON pms.connections FROM chounngang_app;
GRANT INSERT (shop_id, kind, base_url, api_key_ref, webhook_secret_ref, api_key_hint, pull_interval_minutes, price_source, status, connected_at)
  ON pms.connections TO chounngang_app;
GRANT UPDATE (kind, base_url, api_key_ref, webhook_secret_ref, api_key_hint, pull_interval_minutes, price_source, status, connected_at, event_cursor,
              last_error, archived_at, updated_by, updated_at, row_version) ON pms.connections TO chounngang_app;
REVOKE INSERT, UPDATE ON pms.units FROM chounngang_app;
GRANT UPDATE (mapping_mode, fleet_line_id, updated_by, updated_at, row_version) ON pms.units TO chounngang_app;

-- 2) วันไม่ว่างของรถแต่ละคันเป็นสำเนาของปฏิทินใน PMS: ซิงก์ใหม่แทนที่ของเดิม worker จึงลบได้ (ตารางอื่น worker ลบไม่ได้)
GRANT DELETE ON pms.unit_blocks TO chounngang_worker;
CREATE INDEX unit_blocks_shop_day_idx ON pms.unit_blocks (shop_id, day);
CREATE INDEX reservations_item_idx ON pms.reservations (booking_item_id);
COMMENT ON TABLE pms.unit_blocks IS 'วันที่รถแต่ละคันไม่ว่างตาม PMS (สำเนา แทนที่ทุกครั้งที่ซิงก์) · ใช้คำนวณ inventory_days.units_blocked โดยไม่นับวันที่ไม่ว่างเพราะการจองจากเช่าง่ายเอง';

-- 3) การจอง: จองซ้อนเมื่อไร ต้องจัดการก่อนเมื่อไร แจ้งลูกค้าแล้วหรือยัง ขาดรุ่นไหนกี่คัน · ร้านจัดการแล้ว = resolved
ALTER TABLE booking.bookings DROP CONSTRAINT bookings_pms_status_check;
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_pms_status_check CHECK (pms_status in ('not_required', 'pending', 'synced', 'conflict', 'resolved'));
ALTER TABLE booking.bookings ADD COLUMN overbooked_at timestamptz;
ALTER TABLE booking.bookings ADD COLUMN overbooking_deadline timestamptz;
ALTER TABLE booking.bookings ADD COLUMN overbooking_escalated_at timestamptz;
ALTER TABLE booking.bookings ADD COLUMN overbooking_short jsonb;
ALTER TABLE booking.bookings ADD COLUMN moved_to_booking_id uuid REFERENCES booking.bookings (id) ON DELETE RESTRICT;
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_overbooking_check CHECK (overbooking_deadline IS NULL OR overbooked_at IS NOT NULL);
CREATE INDEX bookings_overbooking_idx ON booking.bookings (overbooking_deadline) WHERE pms_status = 'conflict' AND overbooking_escalated_at IS NULL;
COMMENT ON COLUMN booking.bookings.pms_status IS 'สถานะการส่งเข้า PMS ของร้าน · ค่า: not_required, pending, synced, conflict (จองซ้อน), resolved (ร้านจัดรถทดแทนแล้ว) · Default: not_required';
COMMENT ON COLUMN booking.bookings.overbooked_at IS 'PMS ปฏิเสธเมื่อไร (จองซ้อน)';
COMMENT ON COLUMN booking.bookings.overbooking_deadline IS 'ร้านต้องจัดการจองซ้อนก่อนเวลานี้ (sys.settings pms.overbooking_*)';
COMMENT ON COLUMN booking.bookings.overbooking_escalated_at IS 'เกินเวลาแล้ว แจ้งลูกค้า (ยกเลิกฟรี ย้ายร้านได้) และทีมงานเมื่อไร';
COMMENT ON COLUMN booking.bookings.overbooking_short IS 'รุ่นที่ PMS ไม่มีให้ [{ model, qty }]';
COMMENT ON COLUMN booking.bookings.moved_to_booking_id IS 'ลูกค้าย้ายไปจองร้านอื่นแทน (หลังจองซ้อนเกินเวลา): การจองใหม่';

ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind in ('created', 'dates_changed', 'cancelled', 'picked_up', 'returned',
  'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved'));
COMMENT ON COLUMN booking.booking_events.kind IS 'เหตุการณ์ · ค่า: created, dates_changed, cancelled, picked_up, returned, no_show, pms_sent, pms_conflict, conflict_settled, conflict_escalated, moved';

-- 4) ค่าตั้งเวลาจัดการจองซ้อน (ทีมงานแก้ในหลังบ้าน)
ALTER TABLE sys.settings DROP CONSTRAINT settings_group_code_check;
ALTER TABLE sys.settings ADD CONSTRAINT settings_group_code_check CHECK (group_code in ('commission', 'pricing', 'review', 'seo', 'legal', 'booking'));
COMMENT ON COLUMN sys.settings.group_code IS 'หมวด ใช้จัดกลุ่มในหน้าตั้งค่า · ค่า: commission, pricing, review, seo, legal, booking';
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('pms.overbooking_hours', 'booking', 'เวลาให้ร้านจัดการจองซ้อน',
   'นับจากที่ PMS ปฏิเสธการจอง เกินเวลานี้ลูกค้าได้ยกเลิกฟรี เห็นร้านอื่นที่มีรถว่าง และทีมงานได้รับแจ้ง', 'integer', '2', '2', 1, 48, 'ชั่วโมง', 1),
  ('pms.overbooking_before_pickup_hours', 'booking', 'จองซ้อนต้องจบก่อนรับรถ',
   'กำหนดเวลาจัดการจองซ้อนไม่ช้ากว่านี้ก่อนเวลารับรถ (ถ้าถึงก่อน "เวลาให้ร้านจัดการ")', 'integer', '3', '3', 0, 48, 'ชั่วโมง', 2)
ON CONFLICT (key) DO NOTHING;

-- 5) worker ทำแทนลูกค้าได้ (ร้านยกเลิกใน PMS, แจ้งจองซ้อน): ฟังก์ชันเหล่านี้ยังตรวจว่าผู้เรียกเป็นลูกค้าของการจอง
--    worker ตั้ง app.user_id เป็นลูกค้าของการจองนั้นก่อนเรียก (server/pms/engine.js asCustomer) จึงทำได้แค่การจองนั้น
GRANT EXECUTE ON FUNCTION booking.queue_shop_mail(uuid, text, jsonb) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION booking.release_inventory(uuid) TO chounngang_worker;
