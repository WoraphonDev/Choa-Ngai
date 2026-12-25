-- 0092 รีวิวของคนในร้านไม่นับในคะแนน (KickRent ข้อ 3.7)
-- คนในร้าน = บัญชีเดียวกับคนในทีม หรืออีเมลหรือเบอร์ตรงกัน (ของบัญชีที่จอง หรือที่กรอกในการจอง)
-- รีวิวเดิมยังอยู่และยังแสดง แค่ไม่นับในคะแนนและจำนวนรีวิว · ร้านที่ไม่มีรีวิวแบบนี้ คะแนนไม่ถูกคำนวณใหม่

ALTER TABLE booking.reviews ADD COLUMN counted boolean DEFAULT true NOT NULL;
COMMENT ON COLUMN booking.reviews.counted IS 'นับในคะแนนของร้านไหม (0092) · false = เขียนโดยคนในทีมของร้าน ตั้งโดย trigger เท่านั้น และไม่กลับเป็น true เมื่อออกจากทีม · Default: true';

-- p_ever: นับคนที่ออกจากทีมแล้วด้วย (รีวิวเก่าก่อน 0092)
CREATE FUNCTION booking.team_wrote(p_booking uuid, p_ever boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM booking.bookings b
      JOIN shop.shop_members m ON m.shop_id = b.shop_id AND (p_ever OR m.archived_at IS NULL)
      JOIN core.users t ON t.id = m.user_id
      JOIN core.users c ON c.id = b.customer_id
      LEFT JOIN booking.booking_guests g ON g.booking_id = b.id
     WHERE b.id = p_booking AND (
       m.user_id = b.customer_id
       OR lower(t.email::text) IN (lower(c.email::text), lower(g.email::text))
       -- 9 ตัวท้าย: 081-234-5678 กับ +66 81 234 5678 เป็นเบอร์เดียวกัน
       OR (length(regexp_replace(t.phone, '\D', '', 'g')) >= 9 AND right(regexp_replace(t.phone, '\D', '', 'g'), 9)
           IN (right(regexp_replace(c.phone, '\D', '', 'g'), 9), right(regexp_replace(g.phone, '\D', '', 'g'), 9)))))
$$;
COMMENT ON FUNCTION booking.team_wrote(uuid, boolean) IS 'การจองนี้เป็นของคนในทีมร้านนั้นไหม (บัญชี อีเมล หรือเบอร์) (0092) · ใช้ใน trigger และ booking.review_own_shop';
REVOKE ALL ON FUNCTION booking.team_wrote(uuid, boolean) FROM PUBLIC;

-- ให้ API ถามก่อนรับรีวิว: ตอบเฉพาะการจองของคนที่ถาม เพราะทีมของร้านเป็นข้อมูลส่วนตัว
CREATE FUNCTION booking.review_own_shop(p_booking uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT booking.team_wrote(b.id) FROM booking.bookings b WHERE b.id = p_booking AND b.customer_id = app.user_id()
$$;
COMMENT ON FUNCTION booking.review_own_shop(uuid) IS 'ผู้จองคนนี้เป็นคนในทีมของร้านที่จะรีวิวไหม (0092) · Null = ไม่ใช่การจองของคนที่ถาม';
REVOKE ALL ON FUNCTION booking.review_own_shop(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.review_own_shop(uuid) TO chounngang_app;

CREATE FUNCTION booking.reviews_set_counted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  NEW.counted := NOT booking.team_wrote(NEW.booking_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION booking.reviews_set_counted() FROM PUBLIC;
CREATE TRIGGER reviews_set_counted BEFORE INSERT ON booking.reviews FOR EACH ROW EXECUTE FUNCTION booking.reviews_set_counted();

-- เหมือน 0008 ยกเว้นรีวิวที่ไม่นับ
CREATE OR REPLACE FUNCTION shop.refresh_review_totals(p_shop uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE shop.shops s SET review_count = t.n, review_score = t.score
  FROM (
    SELECT s2.id, s2.review_base_count + count(r.id) AS n,
           CASE WHEN s2.review_base_count + count(r.id) > 0
                THEN round((s2.review_base_sum + coalesce(sum(r.score), 0)) / (s2.review_base_count + count(r.id)), 1) END AS score
    FROM shop.shops s2 LEFT JOIN booking.reviews r ON r.shop_id = s2.id AND r.status = 'published' AND r.counted
    WHERE s2.id = p_shop GROUP BY s2.id
  ) t
  WHERE s.id = t.id AND (s.review_count, s.review_score) IS DISTINCT FROM (t.n::int, t.score)
$$;
DROP TRIGGER reviews_refresh_shop ON booking.reviews;
CREATE TRIGGER reviews_refresh_shop AFTER INSERT OR DELETE OR UPDATE OF score, status, shop_id, counted ON booking.reviews
  FOR EACH ROW EXECUTE FUNCTION booking.reviews_refresh_shop();

-- เข้าทีมทีหลัง: รีวิวที่เคยเขียนให้ร้านนี้เลิกนับ
CREATE FUNCTION shop.members_uncount_reviews() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE booking.reviews r SET counted = false WHERE r.shop_id = NEW.shop_id AND r.counted AND booking.team_wrote(r.booking_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION shop.members_uncount_reviews() FROM PUBLIC;
CREATE TRIGGER members_uncount_reviews AFTER INSERT OR UPDATE OF archived_at, user_id ON shop.shop_members
  FOR EACH ROW WHEN (NEW.archived_at IS NULL) EXECUTE FUNCTION shop.members_uncount_reviews();

-- รีวิวที่มีอยู่แล้ว (trigger คำนวณคะแนนใหม่เฉพาะร้านที่มีรีวิวแบบนี้)
UPDATE booking.reviews r SET counted = false WHERE booking.team_wrote(r.booking_id, true);
