-- 0109 ปฏิทินรถของร้านบอกเวลาที่การกันรถจะหมด (ทีมทดสอบเจอจากหน้าจอจริงของรอบ 1)
--   booking.shop_holds เพิ่ม expires_at · ที่เหลือเหมือน 0100 ร้านยังไม่เห็นเบอร์ อีเมล นามสกุล และค่าจอง

BEGIN;

DROP FUNCTION booking.shop_holds(text);
CREATE FUNCTION booking.shop_holds(p_ref text DEFAULT NULL)
RETURNS TABLE (status text, pick_at timestamptz, return_at timestamptz, rental_days smallint, bike_count smallint, bikes jsonb, customer text, continues_ref text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.pick_at, b.return_at, b.rental_days::smallint, b.bike_count::smallint,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.code, 'modelName', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
         CASE WHEN g.last_name IS NOT NULL AND position(lower(btrim(g.last_name)) IN lower(u.display_name)) > 0 THEN split_part(btrim(u.display_name), ' ', 1) ELSE u.display_name END,
         (SELECT r.ref_no FROM booking.bookings r WHERE r.id = b.rental_id),
         CASE WHEN b.status = 'awaiting_payment' THEN f.expires_at END
    FROM booking.bookings b JOIN core.users u ON u.id = b.customer_id LEFT JOIN booking.booking_guests g ON g.booking_id = b.id
         LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.shop_id = app.shop_id() AND app.is_member() AND b.unconfirmed AND b.archived_at IS NULL
     AND (b.status = 'awaiting_payment' OR (b.status = 'payment_expired' AND b.rental_id IS NULL AND b.created_at > now() - interval '7 days'))
     AND (p_ref IS NULL OR b.ref_no = p_ref)
   ORDER BY b.status, b.pick_at, b.id LIMIT 200
$$;
COMMENT ON FUNCTION booking.shop_holds(text) IS 'การจองที่ยังไม่ยืนยันของร้านที่เปิดอยู่ เฉพาะรุ่นรถ วันเวลา สถานะ ชื่อในแชต เลขการจองแรกของส่วนที่เกิน และเวลาที่การกันรถจะหมด (0088, 0100, 0109) · แถวเต็มร้านอ่านไม่ได้';
REVOKE ALL ON FUNCTION booking.shop_holds(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.shop_holds(text) TO chounngang_app;

COMMIT;
