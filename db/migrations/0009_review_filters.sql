-- 0009 รีวิวทั้งหมดของร้าน: เรียงและกรองได้ (หน้าร้าน "อ่านรีวิวทั้งหมด") · เขียนเอง (เหมือน 0002, 0003, 0006–0008)
-- booking.public_reviews รับเพิ่ม: การเรียง (new ใหม่สุด, high คะแนนสูงสุด, low คะแนนต่ำสุด) ช่วงคะแนน และภาษาของรีวิว
-- ผู้เรียกเดิมที่ส่ง 3 ค่า (ร้าน จำนวน เริ่มที่) ได้ผลเหมือนเดิม

DROP FUNCTION booking.public_reviews(uuid, int, int);

CREATE FUNCTION booking.public_reviews(p_shop uuid, p_limit int DEFAULT 10, p_offset int DEFAULT 0,
                                       p_sort text DEFAULT 'new', p_min numeric DEFAULT NULL, p_max numeric DEFAULT NULL, p_lang text DEFAULT NULL)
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
   ORDER BY CASE WHEN p_sort = 'high' THEN r.score END DESC NULLS LAST,
            CASE WHEN p_sort = 'low' THEN r.score END ASC NULLS LAST,
            r.published_at DESC, r.id
   LIMIT least(greatest(p_limit, 1), 50) OFFSET greatest(p_offset, 0) $$;
REVOKE ALL ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text) TO chounngang_app;
COMMENT ON FUNCTION booking.public_reviews(uuid, int, int, text, numeric, numeric, text) IS
  'รีวิวที่เผยแพร่ของร้าน พร้อมชื่อที่แสดงของผู้รีวิว · เรียง new/high/low · กรองคะแนน [p_min, p_max) และภาษา';
