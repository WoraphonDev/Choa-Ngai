-- 0129 ค่าจองต่ำกว่า 1 บาทไม่ได้ (KickRent รอบ 2 · สเปกข้อ 3.3)
--   ค่าจอง = ค่าที่มากกว่าระหว่าง (ยอด × อัตรา ปัดตามหลักที่ตั้ง) กับค่าจองขั้นต่ำที่ปัดเป็นบาทเต็ม (booking.fee_of)
--   อัตราหรือส่วนลดทำให้ส่วนแรกเหลือ 0 ได้ และหลักที่ปัดปัดยอดน้อยลงเป็น 0 ได้ ค่าจองขั้นต่ำจึงเป็นตัวเดียวที่กันไว้ ไม่ว่าค่าอื่นตั้งเป็นเท่าไร

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE sys.settings IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

UPDATE sys.settings SET value = '100' WHERE key = 'booking_fee.min_amount' AND (value #>> '{}')::numeric < 100;
UPDATE sys.settings SET min_value = 100 WHERE key = 'booking_fee.min_amount';
ALTER TABLE sys.settings ADD CONSTRAINT settings_least_fee CHECK (key <> 'booking_fee.min_amount' OR (jsonb_typeof(value) = 'number' AND (value #>> '{}')::numeric >= 100));
COMMENT ON CONSTRAINT settings_least_fee ON sys.settings IS 'ค่าจองขั้นต่ำไม่น้อยกว่า 1 บาท (0129): ผู้ให้บริการไม่รับยอดที่ต่ำกว่านี้ จึงไม่มีใครจ่ายได้';

COMMIT;
