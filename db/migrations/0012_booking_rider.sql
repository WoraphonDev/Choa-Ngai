-- 0012 จองให้คนอื่น (เหมือน "I'm booking for someone else" ของ Booking.com)
-- ผู้จอง (first_name, last_name, email, phone) คือคนที่ได้อีเมลยืนยันและ PIN และเป็นคนที่ร้านติดต่อ
-- ผู้ขับขี่ (rider_*) คือคนที่มารับรถ ต้องแสดงบัตรและใบขับขี่ของตัวเองที่ร้าน · ว่างทั้งคู่ = ผู้จองขับเอง
-- สิทธิ์การอ่านเขียนตามตาราง booking_guests เดิม (0001_security.sql) ไม่ต้องเพิ่ม

ALTER TABLE booking.booking_guests
  ADD COLUMN rider_first_name text,
  ADD COLUMN rider_last_name text,
  ADD CONSTRAINT booking_guests_rider_ck CHECK (
    (rider_first_name IS NULL) = (rider_last_name IS NULL)
    AND length(rider_first_name) BETWEEN 1 AND 100 IS NOT FALSE
    AND length(rider_last_name) BETWEEN 1 AND 100 IS NOT FALSE);

COMMENT ON COLUMN booking.booking_guests.rider_first_name IS 'ชื่อผู้ขับขี่ เมื่อจองให้คนอื่น (ว่าง = ผู้จองขับเอง)';
COMMENT ON COLUMN booking.booking_guests.rider_last_name IS 'นามสกุลผู้ขับขี่ เมื่อจองให้คนอื่น (ว่าง = ผู้จองขับเอง)';
