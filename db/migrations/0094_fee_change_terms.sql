-- 0094 ค่าจองเมื่อเปลี่ยนวัน: เกณฑ์เก็บส่วนต่าง และคำเตือนของวันใหม่ (KickRent รอบ 1 ชุดที่ 3 PR ที่สอง · สเปกข้อ 2 และ 3.3 · ลค-17)
--   มีสองยอดเสมอ: booking_fees.fee_amount = ค่าจองที่คำนวณได้จากฐานล่าสุด · paid_amount = ยอดที่จ่ายจริงสะสม
--   การเก็บเพิ่มและ "ค่าจองลดลง" เทียบกับยอดที่จ่ายจริง (booking.fee_change) ไม่ใช่ยอดที่คำนวณครั้งล่าสุด

BEGIN;

ALTER TABLE booking.booking_fees
  ADD COLUMN change_threshold bigint NOT NULL DEFAULT 3000 CHECK (change_threshold >= 0),
  ADD COLUMN moved_difference bigint;
COMMENT ON COLUMN booking.booking_fees.fee_amount IS 'ค่าจองที่คำนวณได้ (สตางค์) จากฐานล่าสุด · หลังเปลี่ยนวันอาจไม่เท่ายอดที่จ่าย ดู paid_amount';
COMMENT ON COLUMN booking.booking_fees.paid_amount IS 'ยอดที่จ่ายจริงสะสม (สตางค์) รวมส่วนต่างที่จ่ายตอนเปลี่ยนวัน (0095) · ยอดที่ต้องคืนคิดจากช่องนี้';
COMMENT ON COLUMN booking.booking_fees.change_threshold IS 'เกณฑ์เก็บส่วนต่างเมื่อเปลี่ยนวัน (สตางค์) ณ วันจอง (booking_fee.change_threshold) · ต่ำกว่านี้ไม่เก็บ เท่านี้พอดีเก็บ (0094)';
COMMENT ON COLUMN booking.booking_fees.moved_difference IS 'ย้ายมาเพราะร้านเดิมจัดรถให้ไม่ได้: ค่าจองของราคาร้านใหม่ ลบยอดที่จ่ายแล้ว ณ ตอนย้าย (สตางค์ ติดลบได้) · ใช้ไม่ให้ลูกค้าเสียเพิ่มเพราะราคาร้านใหม่ต่างจากเดิม · Null = ไม่ได้ย้ายมา (0094)';
GRANT INSERT (change_threshold) ON booking.booking_fees TO chounngang_app;

CREATE FUNCTION booking.fee_of(p_base bigint, p_rate numeric, p_min bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT (floor(greatest(p_base * p_rate, p_min) / 100 + 0.5) * 100)::bigint $$;
COMMENT ON FUNCTION booking.fee_of(bigint, numeric, bigint) IS 'ค่าจองจากฐาน อัตราที่ใช้จริง และขั้นต่ำ สูตรเดียวกับ CHECK ของ booking_fees (0094)';

/* ถ้าฐานเป็น p_base ค่าจองเป็นเท่าไร ต้องจ่ายเพิ่มเท่าไร (0 = ไม่เก็บ) และลดลงกว่าที่จ่ายจริงหรือไม่ · ไม่มีแถว = การจองที่ไม่มีค่าจอง
   ย้ายร้านมา: ส่วนที่แพงขึ้นเพราะร้านใหม่ไม่เก็บ และร้านใหม่ถูกกว่าไม่นับว่าลดลง */
CREATE FUNCTION booking.fee_change(p_booking uuid, p_base bigint) RETURNS TABLE (fee bigint, paid bigint, due bigint, lower boolean)
LANGUAGE sql STABLE AS $$
  SELECT x.fee, x.paid, CASE WHEN x.more > 0 AND x.more >= x.threshold THEN x.more ELSE 0 END, x.fee < x.paid AND x.fee - x.moved < x.paid
    FROM (SELECT n.fee, f.paid_amount AS paid, f.change_threshold AS threshold, coalesce(f.moved_difference, 0) AS moved,
                 n.fee - greatest(coalesce(f.moved_difference, 0), 0) - f.paid_amount AS more
            FROM booking.booking_fees f, LATERAL (SELECT booking.fee_of(p_base, f.applied_rate, f.min_amount) AS fee) n
           WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL) x
$$;
COMMENT ON FUNCTION booking.fee_change(uuid, bigint) IS 'ค่าจองเมื่อฐานเปลี่ยน เทียบกับยอดที่จ่ายจริงและเงื่อนไขที่เก็บไว้กับการจอง (0094)';
REVOKE ALL ON FUNCTION booking.fee_of(bigint, numeric, bigint), booking.fee_change(uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.fee_of(bigint, numeric, bigint), booking.fee_change(uuid, bigint) TO chounngang_app, chounngang_worker, chounngang_admin;

/* ย้ายร้าน ไม่ว่าลูกค้าหรือทีมงานย้าย: เกณฑ์ไปกับการจองใหม่ และจำว่าราคาร้านใหม่ต่างไปเท่าไร */
CREATE FUNCTION booking.fee_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE booking.booking_fees n SET change_threshold = o.change_threshold, moved_difference = booking.fee_of(b.total_amount, n.applied_rate, n.min_amount) - n.paid_amount
    FROM booking.booking_fees o, booking.bookings b
   WHERE o.booking_id = NEW.id AND n.booking_id = NEW.moved_to_booking_id AND b.id = NEW.moved_to_booking_id AND n.paid_at IS NOT NULL;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION booking.fee_moved() FROM PUBLIC;
CREATE TRIGGER bookings_fee_moved AFTER UPDATE OF moved_to_booking_id ON booking.bookings FOR EACH ROW
  WHEN (OLD.moved_to_booking_id IS NULL AND NEW.moved_to_booking_id IS NOT NULL) EXECUTE FUNCTION booking.fee_moved();

/* วันเปลี่ยนแล้ว: เตือนใหม่ตามวันใหม่ และอีเมลเตือนวันเดิมที่ยังไม่ได้ส่งต้องไม่ออก (ลค-17) */
CREATE FUNCTION booking.remind_again() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.pick_at IS DISTINCT FROM OLD.pick_at THEN NEW.reminded_pickup_at := NULL; END IF;
  IF NEW.return_at IS DISTINCT FROM OLD.return_at THEN NEW.reminded_return_at := NULL; END IF;
  DELETE FROM sys.outbox WHERE aggregate_id = NEW.id AND published_at IS NULL
     AND event_type = ANY (ARRAY[CASE WHEN NEW.pick_at IS DISTINCT FROM OLD.pick_at THEN 'email.booking_reminder_pickup' END, CASE WHEN NEW.return_at IS DISTINCT FROM OLD.return_at THEN 'email.booking_reminder_return' END]);
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.remind_again() IS 'เปลี่ยนวันแล้วเตือนใหม่ตามวันใหม่ และลบอีเมลเตือนวันเดิมที่ยังไม่ส่ง (0094)';
REVOKE ALL ON FUNCTION booking.remind_again() FROM PUBLIC;
CREATE TRIGGER bookings_remind_again BEFORE UPDATE OF pick_at, return_at ON booking.bookings FOR EACH ROW
  WHEN (OLD.pick_at IS DISTINCT FROM NEW.pick_at OR OLD.return_at IS DISTINCT FROM NEW.return_at) EXECUTE FUNCTION booking.remind_again();

INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking_fee.change_threshold', 'booking', 'เกณฑ์เก็บส่วนต่างเมื่อเปลี่ยนการจอง', 'เปลี่ยนวันแล้วค่าจองเพิ่มจากที่จ่ายจริงตั้งแต่เท่านี้ ต้องจ่ายส่วนต่างก่อน ต่ำกว่านี้ไม่เก็บ · ใช้กับการจองใหม่ การจองที่ทำไปแล้วใช้เกณฑ์เดิม', 'money', '3000', '3000', 0, NULL, NULL, 4);

COMMIT;
