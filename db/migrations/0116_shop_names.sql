-- 0116 ชื่อลูกค้าที่ร้านเห็นก่อนจ่ายค่าจอง เลือกที่เซิร์ฟเวอร์ (server/lib/guest-name.js) ด้วยตัวตรวจเดียวกับแชต
--   1) msg.name_parts ให้ชื่อบัญชี นามสกุลที่รู้ และร้านเห็นช่องทางติดต่อได้อยู่ไหม · ใช้ในเซิร์ฟเวอร์เท่านั้น ไม่ส่งต่อให้ร้านทั้งแถว
--   2) booking.shop_holds บอกด้วยว่าเป็นลูกค้าคนไหน ที่เหลือเหมือน 0111

BEGIN;

CREATE FUNCTION msg.name_parts(p_shop uuid, p_ids uuid[]) RETURNS TABLE (id uuid, open boolean, name text, surnames text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id, msg.shop_open(p_shop, u.id), u.display_name,
         ARRAY(SELECT DISTINCT btrim(x.n) FROM (
                 SELECT u.last_name AS n
                 UNION ALL SELECT g.last_name FROM booking.booking_guests g JOIN booking.bookings b ON b.id = g.booking_id
                            WHERE b.customer_id = u.id AND b.shop_id = p_shop) x WHERE length(btrim(x.n)) >= 2)
    FROM core.users u
   WHERE u.id = ANY (p_ids)
     AND (u.id = app.user_id() OR (p_shop = app.shop_id() AND app.is_member()
          AND (EXISTS (SELECT 1 FROM msg.threads t WHERE t.customer_id = u.id AND t.shop_id = p_shop)
            OR EXISTS (SELECT 1 FROM booking.bookings b WHERE b.customer_id = u.id AND b.shop_id = p_shop))))
$$;
COMMENT ON FUNCTION msg.name_parts(uuid, uuid[]) IS 'ชื่อบัญชีและนามสกุลที่รู้ของลูกค้า ให้เซิร์ฟเวอร์เลือกชื่อที่ร้านเห็น (0116) · ตอบเฉพาะตัวเอง หรือทีมของร้านที่ลูกค้าเคยทักหรือจอง';
REVOKE ALL ON FUNCTION msg.name_parts(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.name_parts(uuid, uuid[]) TO chounngang_app;

DROP FUNCTION booking.shop_holds(text);
CREATE FUNCTION booking.shop_holds(p_ref text DEFAULT NULL)
RETURNS TABLE (status text, pick_at timestamptz, return_at timestamptz, rental_days smallint, bike_count smallint, bikes jsonb, customer text, continues_ref text, expires_at timestamptz, customer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.pick_at, b.return_at, b.rental_days::smallint, b.bike_count::smallint,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.code, 'modelName', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
         msg.chat_name(b.shop_id, b.customer_id),
         (SELECT r.ref_no FROM booking.bookings r WHERE r.id = b.rental_id),
         CASE WHEN b.status = 'awaiting_payment' THEN f.expires_at END,
         b.customer_id
    FROM booking.bookings b LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.shop_id = app.shop_id() AND app.is_member() AND b.unconfirmed AND b.archived_at IS NULL
     AND (b.status = 'awaiting_payment' OR (b.status = 'payment_expired' AND b.rental_id IS NULL AND b.created_at > now() - interval '7 days'))
     AND (p_ref IS NULL OR b.ref_no = p_ref)
   ORDER BY b.status, b.pick_at, b.id LIMIT 200
$$;
COMMENT ON FUNCTION booking.shop_holds(text) IS 'การจองที่ยังไม่ยืนยันของร้านที่เปิดอยู่ เฉพาะรุ่นรถ วันเวลา สถานะ ชื่อในแชต เลขการจองแรกของส่วนที่เกิน เวลาที่การกันรถจะหมด และลูกค้าคนไหน (0088, 0100, 0109, 0116) · แถวเต็มร้านอ่านไม่ได้ (RLS)';
REVOKE ALL ON FUNCTION booking.shop_holds(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.shop_holds(text) TO chounngang_app;

COMMIT;
