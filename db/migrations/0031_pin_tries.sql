-- 0031 PIN ส่งมอบรถและทริป: นับครั้งที่กรอกผิดต่อการจอง และเปลี่ยนวิธีเก็บ hash
-- PIN มี 4 หลัก (10,000 แบบ) ถ้าตรวจได้ไม่จำกัด ร้านหรือคนที่ได้บัญชีร้านไปลองครบได้ในไม่กี่นาที
-- จึงล็อกเมื่อผิดติดกัน 5 ครั้ง นาน 15 นาทีนับจากครั้งที่ผิดล่าสุด (server/lib/pin.js) ถูกหนึ่งครั้งนับใหม่
-- pin_hash แบบใหม่คือ "h1:" + HMAC-SHA256 ด้วยกุญแจบนเซิร์ฟเวอร์ (PIN_HASH_KEY) แบบเดิม (SHA-256 ล้วน) ยังตรวจได้
-- และจะถูกเขียนทับเป็นแบบใหม่เมื่อร้านกรอก PIN ถูก

ALTER TABLE booking.bookings ADD COLUMN pin_failed_count smallint NOT NULL DEFAULT 0;
ALTER TABLE booking.bookings ADD COLUMN pin_last_failed_at timestamptz;
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_pin_failed_count_check CHECK (pin_failed_count >= 0 AND pin_failed_count <= 100);
COMMENT ON COLUMN booking.bookings.pin_failed_count IS 'PIN ผิดติดกันกี่ครั้ง ถึง 5 = ล็อก 15 นาทีนับจาก pin_last_failed_at · ถูกหนึ่งครั้งกลับเป็น 0';
COMMENT ON COLUMN booking.bookings.pin_last_failed_at IS 'เวลาที่กรอก PIN ผิดครั้งล่าสุด';
COMMENT ON COLUMN booking.bookings.pin_hash IS 'PIN 4 หลัก (แจ้งร้านตอนรับรถ) เก็บเป็น "h1:" + HMAC-SHA256 ด้วย PIN_HASH_KEY · แถวเก่าเป็น SHA-256 จนกว่าจะกรอกถูกครั้งแรก';

ALTER TABLE tour.bookings ADD COLUMN pin_failed_count smallint NOT NULL DEFAULT 0;
ALTER TABLE tour.bookings ADD COLUMN pin_last_failed_at timestamptz;
ALTER TABLE tour.bookings ADD CONSTRAINT tour_bookings_pin_failed_count_check CHECK (pin_failed_count >= 0 AND pin_failed_count <= 100);
COMMENT ON COLUMN tour.bookings.pin_failed_count IS 'PIN ผิดติดกันกี่ครั้ง ถึง 5 = ล็อก 15 นาทีนับจาก pin_last_failed_at · ถูกหนึ่งครั้งกลับเป็น 0';
COMMENT ON COLUMN tour.bookings.pin_last_failed_at IS 'เวลาที่กรอก PIN ผิดครั้งล่าสุด';
COMMENT ON COLUMN tour.bookings.pin_hash IS 'PIN 4 หลัก เก็บเป็น "h1:" + HMAC-SHA256 ด้วย PIN_HASH_KEY · แถวเก่าเป็น SHA-256 จนกว่าจะกรอกถูกครั้งแรก';

-- booking.bookings: chounngang_app แก้ได้อยู่แล้ว (0000)
-- tour.bookings: RLS ให้ร้านแก้ได้เฉพาะตอนปิดการจอง (มาแล้ว / ไม่มา / ยกเลิก, 0024) จึงบันทึกผลการกรอก PIN ผ่านฟังก์ชันนี้
-- ซึ่งแก้ได้แค่คอลัมน์ PIN ของการจองในร้านที่ผู้ใช้เป็นสมาชิก · ผิด = นับเพิ่มในคำสั่งเดียว (เกิน 15 นาทีนับ 1 ใหม่) · ถูก = 0
CREATE FUNCTION tour.pin_tried(p_booking uuid, p_ok boolean, p_hash text, p_lock_minutes int)
RETURNS TABLE (pin_failed_count smallint, unlock_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE tour.bookings b SET
    pin_failed_count = CASE WHEN p_ok THEN 0
                            WHEN b.pin_last_failed_at > now() - make_interval(mins => p_lock_minutes) THEN b.pin_failed_count + 1
                            ELSE 1 END,
    pin_last_failed_at = CASE WHEN p_ok THEN NULL ELSE now() END,
    pin_hash = coalesce(p_hash, b.pin_hash)
  WHERE b.id = p_booking AND b.shop_id = app.shop_id() AND app.is_member()
  RETURNING b.pin_failed_count, b.pin_last_failed_at + make_interval(mins => p_lock_minutes) $$;
REVOKE ALL ON FUNCTION tour.pin_tried(uuid, boolean, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tour.pin_tried(uuid, boolean, text, int) TO chounngang_app;
