-- 0104 ร้านเห็นว่าลูกค้าจ่ายค่าจองแล้ว โดยไม่เห็นยอด (KickRent สเปก 3.4)
--   booking.customer_paid ตอบแค่จริงหรือไม่จริง ตาราง booking.booking_fees ยังอ่านจากฝั่งร้านไม่ได้เหมือนเดิม (RLS 0085)
--   การจองก่อนมีค่าจองได้ false: หน้าร้านไม่พูดถึงค่าจองเลย

BEGIN;

CREATE FUNCTION booking.customer_paid(p_booking uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT EXISTS (SELECT 1 FROM booking.booking_fees f JOIN booking.bookings b ON b.id = f.booking_id
                   WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL AND (app.shop_id() IS NULL OR app.shop_id() = b.shop_id)) $$;
REVOKE ALL ON FUNCTION booking.customer_paid(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.customer_paid(uuid) TO chounngang_app, chounngang_admin, chounngang_worker;
COMMENT ON FUNCTION booking.customer_paid(uuid) IS 'ลูกค้าจ่ายค่าจองของการจองนี้แล้วหรือไม่ (0104) · ไม่บอกยอด ใช้ในหน้าการจองและอีเมลของร้าน · ร้านถามได้เฉพาะการจองของร้านตัวเอง';

COMMIT;
