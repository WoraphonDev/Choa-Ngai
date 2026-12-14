-- 0017 หน้าร้านแบบหน้าที่พักของ Booking.com · เขียนเอง (เหมือน 0002, 0003, 0006–0009)
-- 1) booking.public_reviews รับเพิ่ม p_words: รีวิวที่ข้อความมีคำใดคำหนึ่ง (ไม่สนตัวพิมพ์) สำหรับหัวข้อรีวิว
--    (REVIEW_TOPICS ใน src/config.js) ผู้เรียกเดิมที่ไม่ส่ง p_words ได้ผลเหมือนเดิม
-- 2) booking.shop_recent_bookings: ร้านนี้ถูกจองกี่ครั้งในกี่ชั่วโมงที่ผ่านมา ("จองไปแล้ว N ครั้งใน 24 ชม.")
--    ไม่นับที่ยกเลิกแล้ว · นับเฉพาะจำนวน ไม่เปิดเผยรายละเอียดการจอง จึงเรียกได้จากหน้าสาธารณะ

DROP FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text);

CREATE FUNCTION booking.public_reviews(p_shop uuid, p_limit int DEFAULT 10, p_offset int DEFAULT 0,
                                       p_sort text DEFAULT 'new', p_min numeric DEFAULT NULL, p_max numeric DEFAULT NULL, p_lang text DEFAULT NULL,
                                       p_words text[] DEFAULT NULL)
RETURNS TABLE (id uuid, score numeric, body text, language text, published_at timestamptz, shop_reply text,
               reviewer text, country_code char(2), model text, rental_days smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT r.id, r.score, r.body, r.language, r.published_at, r.shop_reply, u.display_name, u.country_code,
          (SELECT m.name FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id
            WHERE i.booking_id = r.booking_id ORDER BY i.id LIMIT 1), b.rental_days
   FROM booking.reviews r
   JOIN core.users u ON u.id = r.customer_id
   JOIN booking.bookings b ON b.id = r.booking_id
   WHERE r.shop_id = p_shop AND r.status = 'published' AND r.archived_at IS NULL
     AND (p_min IS NULL OR r.score >= p_min) AND (p_max IS NULL OR r.score < p_max)
     AND (p_lang IS NULL OR r.language = p_lang)
     AND (p_words IS NULL OR EXISTS (SELECT 1 FROM unnest(p_words) w WHERE strpos(lower(r.body), lower(w)) > 0))
   ORDER BY CASE WHEN p_sort = 'high' THEN r.score END DESC NULLS LAST,
            CASE WHEN p_sort = 'low' THEN r.score END ASC NULLS LAST,
            r.published_at DESC, r.id
   LIMIT least(greatest(p_limit, 1), 50) OFFSET greatest(p_offset, 0) $$;
REVOKE ALL ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text, text[]) TO chounngang_app;
COMMENT ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text, text[]) IS
  'รีวิวที่เผยแพร่ของร้าน พร้อมชื่อที่แสดงของผู้รีวิว · เรียง new/high/low · กรองคะแนน [p_min, p_max) ภาษา และคำในข้อความ (p_words)';

CREATE FUNCTION booking.shop_recent_bookings(p_shop uuid, p_hours int DEFAULT 24)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT count(*)::int FROM booking.bookings b
   WHERE b.shop_id = p_shop AND b.status <> 'cancelled' AND b.created_at > now() - make_interval(hours => least(greatest(p_hours, 1), 168)) $$;
REVOKE ALL ON FUNCTION booking.shop_recent_bookings(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.shop_recent_bookings(uuid, int) TO chounngang_app;
COMMENT ON FUNCTION booking.shop_recent_bookings(uuid, int) IS
  'จำนวนการจองของร้านในช่วง p_hours ชั่วโมงล่าสุด (1–168) ไม่นับที่ยกเลิก ใช้แสดง "จองไปแล้ว N ครั้งใน 24 ชม." ในหน้าร้าน';
