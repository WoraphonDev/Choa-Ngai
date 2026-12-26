-- 0139 booking.expire_due ไม่รอแถวที่คนอื่นถืออยู่ (เรียกก่อนทุกคำขอของเว็บ · server/db.js withCtx)
--   การจองที่คนอื่นถืออยู่ข้ามไปทำรอบหน้า · รถหรือที่นั่งที่ถูกถืออยู่รอสั้นๆ รวมแล้วไม่เกินราว 0.2 วินาที ไม่ว่าจะค้างกี่รายการ และรายการที่เหลือยังได้ทำครบ
--   รอได้อย่างเดียวคือคำขออื่นที่กำลังปล่อยของที่หมดเวลาอยู่เหมือนกัน ซึ่งจบเองในเวลาสั้น: คนที่เข้ามาพร้อมกันจึงเห็นรถว่างตรงกัน
--   ลำดับการล็อกตาม 0126: การจองแรกของการเช่าก่อน แล้วส่วนที่ต่อ · ใครได้ล็อกก่อนเป็นคนตัดสิน กติกาการหมดเวลาเหมือนเดิม

CREATE FUNCTION booking.due_now() RETURNS TABLE (what text, id uuid, booking_id uuid, rental_id uuid) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  (SELECT 'part', b.id, b.id, b.rental_id FROM booking.bookings b WHERE b.continues_id IS NOT NULL AND b.status = 'confirmed' AND b.pick_at <= clock_timestamp() ORDER BY b.id)
  UNION ALL (SELECT 'hold', b.id, b.id, b.rental_id FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
              WHERE b.status = 'awaiting_payment' AND b.unconfirmed AND NOT booking.hold_open(f.expires_at) ORDER BY b.id)
  UNION ALL (SELECT 'dates', c.id, c.booking_id, NULL FROM booking.date_changes c WHERE c.status = 'awaiting_payment' AND NOT booking.hold_open(c.expires_at) ORDER BY c.booking_id)
  UNION ALL (SELECT 'extension', e.id, e.booking_id, NULL FROM booking.extensions e WHERE e.status = 'waiting' AND e.from_at <= clock_timestamp() ORDER BY e.booking_id) $$;
COMMENT ON FUNCTION booking.due_now() IS 'ทุกอย่างที่หมดเวลาแล้วและยังไม่ได้ปล่อย (0139): part ส่วนที่เกินถึงเวลาเริ่ม · hold ไม่ได้จ่าย · dates ส่วนต่างของวันใหม่ · extension คำขอเช่าต่อ';
REVOKE ALL ON FUNCTION booking.due_now() FROM PUBLIC;

CREATE OR REPLACE FUNCTION booking.expire_due() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '50ms' AS $$
DECLARE
  k CONSTANT bigint := hashtextextended('booking.expire_due', 0); r record; n int := 0; v_waited int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM booking.due_now()) THEN RETURN 0; END IF;
  IF NOT pg_try_advisory_xact_lock(k) THEN   -- มีคำขออื่นกำลังปล่อยอยู่: รอให้จบ แล้วทำเฉพาะที่เหลือและไม่ต้องรอใคร
    BEGIN
      PERFORM set_config('lock_timeout', '1s', true); PERFORM pg_advisory_lock_shared(k); PERFORM pg_advisory_unlock_shared(k);
    EXCEPTION WHEN lock_not_available THEN NULL;
    END;
    PERFORM set_config('lock_timeout', '1ms', true);
  END IF;
  FOR r IN SELECT * FROM booking.due_now() LOOP
    BEGIN
      IF r.rental_id IS NOT NULL THEN
        PERFORM 1 FROM booking.bookings WHERE id = r.rental_id FOR NO KEY UPDATE SKIP LOCKED;
        IF NOT FOUND THEN CONTINUE; END IF;
      END IF;
      PERFORM 1 FROM booking.bookings WHERE id = r.booking_id FOR UPDATE SKIP LOCKED;   -- ล็อกอยู่ = กำลังถูกจ่าย ยกเลิก หรือปิด
      IF NOT FOUND THEN CONTINUE; END IF;
      CASE r.what
        WHEN 'part' THEN UPDATE booking.bookings SET status = 'picked_up' WHERE id = r.id AND status = 'confirmed';   -- ส่วนที่เกินถึงเวลาเริ่ม (0100): รถอยู่กับลูกค้าแล้ว ไม่มีใครต้องกด
        WHEN 'hold' THEN IF booking.expire_one(r.id) THEN n := n + 1; END IF;
        WHEN 'dates' THEN IF booking.expire_change(r.id) THEN n := n + 1; END IF;
        ELSE IF booking.expire_extension(r.id) THEN n := n + 1; END IF;
      END CASE;
    EXCEPTION
      WHEN lock_not_available THEN   -- รถหรือที่นั่งของรายการนี้มีคนถืออยู่ ทำรอบหน้า
        v_waited := v_waited + 1;
        IF v_waited = 4 THEN PERFORM set_config('lock_timeout', '1ms', true); END IF;   -- รอมาพอแล้ว ที่เหลือไม่รอ
      WHEN OTHERS THEN   -- รายการเดียวที่มีปัญหาต้องไม่ทำให้ทั้งเว็บใช้ไม่ได้ · คำขอถัดไปลองใหม่
        RAISE WARNING 'booking.expire_due (%) %: %', r.what, r.id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION booking.expire_due() IS 'ปล่อยทุกอย่างที่หมดเวลา: การจองที่ไม่ได้จ่าย ส่วนต่างของวันใหม่ คำขอเช่าต่อ และเริ่มส่วนที่เกิน (0088, 0095, 0099, 0100) · เรียกก่อนทุกคำขอ จึงไม่รอแถวที่คนอื่นถืออยู่ (0139)';
