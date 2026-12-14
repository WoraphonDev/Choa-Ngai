-- 0008 คะแนนรวมและจำนวนรีวิวของร้านอัปเดตเองเมื่อรีวิวเปลี่ยน · เขียนเอง (เหมือน 0002, 0003, 0006, 0007)
-- shops.review_score / review_count = รีวิวที่ร้านมีมาก่อน (review_base_*: เช่น ย้ายมาจากระบบเดิม หรือตัวเลขของเดโม
-- ซึ่งไม่มีแถวใน booking.reviews) รวมกับรีวิวที่เผยแพร่อยู่ใน booking.reviews
-- ลูกค้าเขียนรีวิวใต้ Row Level Security ซึ่งแก้แถวร้านไม่ได้ (ถูกต้องแล้ว) trigger นี้จึงเป็น SECURITY DEFINER
-- และแก้ได้แค่สองคอลัมน์นี้ คำนวณจากข้อมูลในฐานข้อมูลเท่านั้น ผู้เรียกกำหนดค่าเองไม่ได้
-- ร้านใหม่: review_base_* = 0 คะแนนจึงมาจากรีวิวจริงล้วน ๆ

ALTER TABLE shop.shops
  ADD COLUMN review_base_count integer DEFAULT 0 NOT NULL,
  ADD COLUMN review_base_sum numeric(12,1) DEFAULT 0 NOT NULL,
  ADD CONSTRAINT shops_review_base_count_check CHECK (review_base_count >= 0),
  ADD CONSTRAINT shops_review_base_sum_check CHECK (review_base_sum between 0 and review_base_count * 10);
COMMENT ON COLUMN shop.shops.review_base_count IS 'จำนวนรีวิวที่มีมาก่อนและไม่อยู่ใน booking.reviews (ย้ายมาจากระบบเดิม) · Default: 0';
COMMENT ON COLUMN shop.shops.review_base_sum IS 'ผลรวมคะแนนของรีวิวเหล่านั้น (คะแนนเต็ม 10 ต่อรีวิว) · Default: 0';

/* the score and count from the base plus every published review: rounded to one decimal, null with no reviews */
CREATE FUNCTION shop.refresh_review_totals(p_shop uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE shop.shops s SET review_count = t.n, review_score = t.score
  FROM (
    SELECT s2.id, s2.review_base_count + count(r.id) AS n,
           CASE WHEN s2.review_base_count + count(r.id) > 0
                THEN round((s2.review_base_sum + coalesce(sum(r.score), 0)) / (s2.review_base_count + count(r.id)), 1) END AS score
    FROM shop.shops s2 LEFT JOIN booking.reviews r ON r.shop_id = s2.id AND r.status = 'published'
    WHERE s2.id = p_shop GROUP BY s2.id
  ) t
  WHERE s.id = t.id AND (s.review_count, s.review_score) IS DISTINCT FROM (t.n::int, t.score)
$$;
REVOKE ALL ON FUNCTION shop.refresh_review_totals(uuid) FROM PUBLIC;

CREATE FUNCTION booking.reviews_refresh_shop() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM shop.refresh_review_totals(OLD.shop_id); END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.shop_id IS DISTINCT FROM OLD.shop_id) THEN PERFORM shop.refresh_review_totals(NEW.shop_id); END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION booking.reviews_refresh_shop() FROM PUBLIC;

CREATE TRIGGER reviews_refresh_shop AFTER INSERT OR DELETE OR UPDATE OF score, status, shop_id ON booking.reviews
  FOR EACH ROW EXECUTE FUNCTION booking.reviews_refresh_shop();

/* shops that already exist keep the numbers they show today: whatever the stored reviews don't explain becomes the base */
UPDATE shop.shops s SET
  review_base_count = greatest(s.review_count - t.n, 0),
  review_base_sum = CASE WHEN s.review_count > t.n AND s.review_score IS NOT NULL
                         THEN least(greatest(s.review_score * s.review_count - t.total, 0), (s.review_count - t.n) * 10) ELSE 0 END
FROM (
  SELECT s2.id, count(r.id) AS n, coalesce(sum(r.score), 0) AS total
  FROM shop.shops s2 LEFT JOIN booking.reviews r ON r.shop_id = s2.id AND r.status = 'published' GROUP BY s2.id
) t
WHERE s.id = t.id;
