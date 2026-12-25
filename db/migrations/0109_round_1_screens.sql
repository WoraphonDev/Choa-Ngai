-- 0109 จุดที่ทีมทดสอบเจอจากหน้าจอจริงของรอบ 1
--   1) ปฏิทินรถของร้านบอกเวลาที่การกันรถจะหมด: booking.shop_holds เพิ่ม expires_at · ที่เหลือเหมือน 0100
--   2) ร้านเห็นช่องทางติดต่อของลูกค้าในแชตนับจากวันคืนรถจริง: ส่วนที่เกินวันต่อฟรี (0100) ปิดพร้อมการจองแรก และ returned_at ว่างได้
--      ถ้านับแถวนั้นด้วย ลูกค้าที่คืนรถก่อนจะถูกเห็นต่อจนครบ 7 วันหลังวันคืนของส่วนที่ไม่ได้ใช้ · นับที่การจองแรกอย่างเดียว
--   3) การเช่า 1 ครั้งที่ร้านยกเลิก นับ 1 ครั้งในเกณฑ์ป้าย ไม่นับส่วนที่เกินอีก (เหมือน 0107)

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

-- เหมือน 0108 เพิ่มเฉพาะ b.rental_id IS NULL
CREATE OR REPLACE FUNCTION msg.shop_open(p_shop uuid, p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH d AS (SELECT now() - make_interval(days => coalesce((SELECT (value #>> '{}')::int FROM sys.settings WHERE key = 'booking.contact_days' AND archived_at IS NULL), 7)) AS since)
  SELECT (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member())) IS TRUE AND (
    EXISTS (SELECT 1 FROM booking.bookings b, d WHERE b.customer_id = p_customer AND b.shop_id = p_shop AND b.rental_id IS NULL AND NOT b.unconfirmed AND b.archived_at IS NULL
               AND (b.status IN ('confirmed', 'picked_up') OR (b.status = 'returned' AND coalesce(b.returned_at, b.return_at) > d.since)))
    OR EXISTS (SELECT 1 FROM tour.bookings t, d WHERE t.customer_id = p_customer AND t.shop_id = p_shop AND NOT t.unconfirmed
               AND t.status IN ('confirmed', 'attended') AND t.start_at > d.since))
$$;

CREATE OR REPLACE FUNCTION shop.own_cancels(p_shops uuid[], p_since timestamptz) RETURNS TABLE (shop_id uuid, booking_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.shop_id, b.id FROM booking.bookings b
   WHERE b.shop_id = ANY (p_shops) AND b.rental_id IS NULL AND NOT b.unconfirmed AND b.archived_at IS NULL
     AND (b.cannot_supply_at > p_since OR (b.status = 'cancelled' AND b.cancelled_by = 'shop' AND b.cancelled_at > p_since))
     AND NOT booking.team_wrote(b.id)
$$;

COMMIT;
