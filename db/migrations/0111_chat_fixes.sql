-- 0111 แชตของร้านกับลูกค้า (ผู้ตรวจรอบ 1 ครั้งที่ 4)
--   1) การจองที่ยังไม่จ่าย: ร้านเห็นชื่อเดียวกับในแชต (msg.chat_name) คือแค่ชื่อแรกก่อนยืนยัน แม้ชื่อบัญชีสะกดต่างจากชื่อที่จอง
--   2) ร้านรู้ว่าลูกค้าปิดบัญชีไปแล้ว จึงไม่ส่งข้อความที่ไม่มีใครอ่าน

-- เหมือน 0109 เปลี่ยนเฉพาะชื่อลูกค้า
CREATE OR REPLACE FUNCTION booking.shop_holds(p_ref text DEFAULT NULL)
RETURNS TABLE (status text, pick_at timestamptz, return_at timestamptz, rental_days smallint, bike_count smallint, bikes jsonb, customer text, continues_ref text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.pick_at, b.return_at, b.rental_days::smallint, b.bike_count::smallint,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.code, 'modelName', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
         msg.chat_name(b.shop_id, b.customer_id),
         (SELECT r.ref_no FROM booking.bookings r WHERE r.id = b.rental_id),
         CASE WHEN b.status = 'awaiting_payment' THEN f.expires_at END
    FROM booking.bookings b LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.shop_id = app.shop_id() AND app.is_member() AND b.unconfirmed AND b.archived_at IS NULL
     AND (b.status = 'awaiting_payment' OR (b.status = 'payment_expired' AND b.rental_id IS NULL AND b.created_at > now() - interval '7 days'))
     AND (p_ref IS NULL OR b.ref_no = p_ref)
   ORDER BY b.status, b.pick_at, b.id LIMIT 200
$$;

CREATE FUNCTION app.closed_customers(p_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id FROM core.users u
   WHERE u.id = ANY (p_ids) AND u.archived_at IS NOT NULL AND app.is_member()
     AND (EXISTS (SELECT 1 FROM msg.threads t WHERE t.customer_id = u.id AND t.shop_id = app.shop_id())
       OR EXISTS (SELECT 1 FROM booking.bookings b WHERE b.customer_id = u.id AND b.shop_id = app.shop_id()))
$$;
COMMENT ON FUNCTION app.closed_customers(uuid[]) IS 'ลูกค้าของร้านนี้คนไหนปิดบัญชีไปแล้ว (0111) · ตอบเฉพาะคนที่เคยทักหรือจองร้านนี้ เหมือน app.shop_customers';
REVOKE ALL ON FUNCTION app.closed_customers(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.closed_customers(uuid[]) TO chounngang_app;
