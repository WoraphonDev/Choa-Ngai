-- 0108 จุดที่ต้องแก้ก่อนรอบ 1 เข้า main (ผู้ตรวจอ่านทั้งก้อน)
--   1) ค่าพลัสของการจองที่ย้ายร้านคิดจากยอดของการจองที่ร้านนั้นเอง ไม่ใช่ฐานของร้านเดิม (KickRent ข้อ 7.3)
--   2) ในแชต ร้านเห็นช่องทางติดต่อของลูกค้าต่อได้เท่ากับหน้าการจอง: booking.contact_days วันหลังคืนรถจริง (ข้อ 3.5, 3.6)
--   3) การจองที่ร้านขอให้ทีมงานยกเลิกแทน นับในเกณฑ์ป้ายร้านแนะนำ และทุกหน้านับด้วยกติกาเดียว
--   ใบแจ้งหนี้ที่ร่างไปแล้วไม่ถูกคิดใหม่ · ค่าจองของลูกค้า ยอดคืน และรายงานค่าจองไม่เปลี่ยน

-- ---------- 1) ฐานของค่าพลัส แยกจากฐานของค่าจอง ----------
-- การย้ายร้านคัดลอกค่าจองของร้านเดิมมาทั้งแถว (ลูกค้าไม่จ่ายใหม่) ฐานในแถวนั้นจึงเป็นของร้านเดิม
ALTER TABLE booking.plus_terms ADD COLUMN base_amount bigint CHECK (base_amount >= 0);
UPDATE booking.plus_terms p
   SET base_amount = CASE WHEN f.booking_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM booking.bookings o WHERE o.moved_to_booking_id = b.id) THEN f.base_amount
         -- ย้ายมา: ยอดของการจองนี้ ไม่รวมบริการเสริมที่เพิ่มหลังจอง (ข้อ 3.3) ตัวที่มากับการจองมีเวลาเดียวกับการจอง
         ELSE b.total_amount - coalesce((SELECT sum(a.line_amount) FROM booking.booking_addons a WHERE a.booking_id = b.id AND a.created_at > b.created_at), 0) END
  FROM booking.bookings b LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
 WHERE b.id = p.booking_id;
ALTER TABLE booking.plus_terms ALTER COLUMN base_amount SET NOT NULL;
COMMENT ON COLUMN booking.plus_terms.base_amount IS 'ฐานของค่าพลัส (สตางค์ 0108) = ยอดของการจองที่ร้านนี้เอง ไม่รวมบริการเสริมที่เพิ่มทีหลัง · ไม่เคยย้ายร้าน = ฐานของค่าจอง · ย้ายมา = ยอดที่ร้านใหม่ · เปลี่ยนวันแล้วเป็นฐานของวันใหม่';
COMMENT ON TABLE booking.plus_terms IS 'การจองที่เกิดตอนร้านอยู่ในร้านแนะนำพลัส (0103) · มีแถว = คิดค่าพลัสเมื่อคืนรถแล้ว แม้ร้านออกจากพลัสทีหลัง · ยอด = booking.plus_amount(base_amount, rate)';
COMMENT ON COLUMN pay.shop_charge_draft_bookings.plus_base IS 'ฐานของค่าพลัส (สตางค์ 0103) = booking.plus_terms.base_amount ตอนร่าง (0108) · Null = การจองนี้ไม่มีค่าพลัส';

-- ค่าจองที่เกิดมาพร้อมเวลาจ่าย = ย้ายมาจากร้านอื่น ฐานในแถวเป็นของร้านเดิม จึงใช้ยอดของการจองใหม่
CREATE OR REPLACE FUNCTION booking.keep_plus() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO booking.plus_terms (shop_id, booking_id, rate, base_amount)
  SELECT s.id, b.id, r.rate, CASE WHEN NEW.paid_at IS NULL THEN NEW.base_amount ELSE b.total_amount END
    FROM booking.bookings b JOIN shop.shops s ON s.id = b.shop_id,
         (SELECT coalesce((SELECT (value #>> '{}')::numeric FROM sys.settings WHERE key = 'plus.rate' AND archived_at IS NULL), 0.03) AS rate) r
   WHERE b.id = NEW.booking_id AND s.in_plus AND s.is_recommended AND s.status = 'active' AND r.rate > 0
     AND coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'badge.on'), true)
  ON CONFLICT (booking_id) DO NOTHING;
  RETURN NULL;
END $$;

-- เปลี่ยนวัน: ฐานใหม่ของค่าจองคิดจากการจองนี้เองแล้ว (ทั้งที่จ่ายส่วนต่างและไม่ต้องจ่าย) จึงใช้ได้ทั้งการจองที่เคยย้ายและไม่เคยย้าย
CREATE FUNCTION booking.follow_plus_base() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE booking.plus_terms SET base_amount = NEW.base_amount WHERE booking_id = NEW.booking_id AND base_amount <> NEW.base_amount;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.follow_plus_base() IS 'ฐานของค่าพลัสตามฐานของค่าจองเมื่อเปลี่ยนวัน (0108)';
REVOKE ALL ON FUNCTION booking.follow_plus_base() FROM PUBLIC;
CREATE TRIGGER booking_fees_follow_plus_base AFTER UPDATE OF base_amount ON booking.booking_fees FOR EACH ROW EXECUTE FUNCTION booking.follow_plus_base();

CREATE OR REPLACE FUNCTION booking.my_plus(p_booking uuid) RETURNS TABLE (rate numeric, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.rate, booking.plus_amount(p.base_amount, p.rate) FROM booking.plus_terms p
   WHERE p.booking_id = p_booking AND p.archived_at IS NULL AND p.shop_id = app.shop_id() AND app.is_member()
$$;

-- เหมือน 0103 เปลี่ยนเฉพาะฐานของค่าพลัส
CREATE OR REPLACE FUNCTION pay.create_shop_charge_draft(p_shop uuid, p_month date, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE draft_id uuid;
BEGIN
  IF p_month IS NULL OR extract(day from p_month) <> 1
     OR p_month >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date
     OR p_month < date '2000-01-01' THEN
    RAISE EXCEPTION 'invalid period' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops WHERE id = p_shop) THEN
    RAISE EXCEPTION 'unknown shop' USING ERRCODE = '22023';
  END IF;
  WITH bookings AS MATERIALIZED (
    SELECT b.ref_no, b.total_amount, b.commission_rate, b.commission_amount,
           p.base_amount AS plus_base, p.rate AS plus_rate, coalesce(booking.plus_amount(p.base_amount, p.rate), 0) AS plus_amount
    FROM booking.bookings b
    LEFT JOIN booking.plus_terms p ON p.booking_id = b.id AND p.archived_at IS NULL
    WHERE b.shop_id = p_shop AND b.status = 'returned' AND b.payment_mode = 'at_shop'
      AND b.archived_at IS NULL AND b.currency = 'THB'
      AND b.returned_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND b.returned_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')
  ), totals AS (
    SELECT count(*)::int AS booking_count, coalesce(sum(commission_amount), 0)::bigint AS commission, coalesce(sum(plus_amount), 0)::bigint AS plus_fee,
      (SELECT coalesce(sum(cost), 0)::bigint FROM ads.ad_events WHERE shop_id = p_shop
        AND created_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
        AND created_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')) AS advertising
    FROM bookings
  ), new_draft AS (
    INSERT INTO pay.shop_charge_drafts
      (shop_id, period_month, booking_count, commission, advertising, plus_fee, created_by, has_booking_snapshot)
    SELECT p_shop, p_month, booking_count, commission, advertising, plus_fee, p_actor, true
    FROM totals WHERE commission + advertising + plus_fee > 0
    ON CONFLICT (shop_id, period_month) WHERE status = 'draft' DO NOTHING
    RETURNING id
  ), snapshots AS (
    INSERT INTO pay.shop_charge_draft_bookings
      (draft_id, booking_ref, total_amount, commission_rate, commission_amount, plus_base, plus_rate, plus_amount)
    SELECT new_draft.id, b.ref_no, b.total_amount, b.commission_rate, b.commission_amount, b.plus_base, b.plus_rate, b.plus_amount
    FROM new_draft CROSS JOIN bookings b
  )
  SELECT id INTO draft_id FROM new_draft;
  RETURN draft_id;
END $$;

-- ---------- 2) ร้านเห็นช่องทางติดต่อของลูกค้าในแชตได้ถึงเมื่อไร ----------
-- กติกาเดียวกับ server/lib/contact.js: ยืนยันหรือรับรถอยู่ = เห็น · คืนแล้ว = นับจากคืนจริง · ทริป = นับจากเวลาไปทริป
CREATE FUNCTION msg.shop_open(p_shop uuid, p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH d AS (SELECT now() - make_interval(days => coalesce((SELECT (value #>> '{}')::int FROM sys.settings WHERE key = 'booking.contact_days' AND archived_at IS NULL), 7)) AS since)
  SELECT (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member())) IS TRUE AND (
    EXISTS (SELECT 1 FROM booking.bookings b, d WHERE b.customer_id = p_customer AND b.shop_id = p_shop AND NOT b.unconfirmed AND b.archived_at IS NULL
               AND b.rental_id IS NULL   -- ส่วนที่เกินวันต่อฟรี (0100) ไม่นับ: วันคืนจริงอยู่ที่การจองแรก
               AND (b.status IN ('confirmed', 'picked_up') OR (b.status = 'returned' AND coalesce(b.returned_at, b.return_at) > d.since)))
    OR EXISTS (SELECT 1 FROM tour.bookings t, d WHERE t.customer_id = p_customer AND t.shop_id = p_shop AND NOT t.unconfirmed
               AND t.status IN ('confirmed', 'attended') AND t.start_at > d.since))
$$;
COMMENT ON FUNCTION msg.shop_open(uuid, uuid) IS 'ร้านเห็นช่องทางติดต่อและรูปของลูกค้าคนนี้ได้อยู่ไหม (0108): มีการจองที่ยังเปิดอยู่ หรือคืนรถไม่เกิน booking.contact_days วัน · ลูกค้าเห็นของร้านตาม msg.pair_open ซึ่งไม่มีกำหนด';
REVOKE ALL ON FUNCTION msg.shop_open(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.shop_open(uuid, uuid) TO chounngang_app;
COMMENT ON COLUMN msg.messages.contact_open IS 'ตอนส่ง คนรับเห็นช่องทางติดต่อของคนส่งได้ไหม (0096, 0108) · false = บังช่องทางติดต่อทั้งหมด · true = บังเฉพาะลิงก์ที่ไม่ใช่ Google Maps · Null = ข้อความก่อน 0096 ไม่ถูกบัง';

CREATE OR REPLACE FUNCTION msg.chat_name(p_shop uuid, p_customer uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH u AS (SELECT id, display_name, last_name FROM core.users
              WHERE id = p_customer AND (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member()))),
  l AS (SELECT DISTINCT lower(btrim(x.n)) AS n FROM (
          SELECT last_name AS n FROM u
          UNION ALL SELECT g.last_name FROM booking.booking_guests g JOIN booking.bookings b ON b.id = g.booking_id
                     WHERE b.customer_id = p_customer AND b.shop_id = p_shop) x WHERE length(btrim(x.n)) >= 2)
  SELECT CASE WHEN msg.shop_open(p_shop, p_customer) THEN u.display_name ELSE (
    SELECT nullif(coalesce((SELECT left(w.t, length(w.t) - length(l.n)) FROM l WHERE length(w.t) > length(l.n) AND right(lower(w.t), length(l.n)) = l.n LIMIT 1), w.t), '')
      FROM regexp_split_to_table(btrim(u.display_name), '\s+') WITH ORDINALITY w(t, i)
     WHERE w.t <> '' AND lower(w.t) NOT IN (SELECT n FROM l) ORDER BY w.i LIMIT 1) END
  FROM u
$$;
COMMENT ON FUNCTION msg.chat_name(uuid, uuid) IS 'ชื่อลูกค้าที่ร้านเห็น (0096) · ชื่อเต็มเมื่อร้านยังเห็นช่องทางติดต่อได้ (msg.shop_open 0108) นอกนั้นเฉพาะชื่อแรก · Null = ไม่มีชื่อที่บอกได้';

-- ---------- 3) การจองที่ร้านเป็นฝ่ายยกเลิก: กติกาเดียวของเกณฑ์ป้ายและหน้าร้านในหลังบ้าน ----------
CREATE FUNCTION shop.own_cancels(p_shops uuid[], p_since timestamptz) RETURNS TABLE (shop_id uuid, booking_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.shop_id, b.id FROM booking.bookings b
   WHERE b.shop_id = ANY (p_shops) AND NOT b.unconfirmed AND b.archived_at IS NULL AND b.rental_id IS NULL   -- ส่วนที่เกินเป็นการเช่าเดียวกับการจองแรก (0107)
     AND (b.cannot_supply_at > p_since OR (b.status = 'cancelled' AND b.cancelled_by = 'shop' AND b.cancelled_at > p_since))
     AND NOT booking.team_wrote(b.id)
$$;
COMMENT ON FUNCTION shop.own_cancels(uuid[], timestamptz) IS 'การจองที่ร้านเป็นฝ่ายยกเลิกตั้งแต่เวลานั้น (0108): กดว่าจัดรถให้ไม่ได้และไม่ได้ถอน หรือยกเลิกโดยร้าน รวมที่ขอให้ทีมงานยกเลิกแทน · การจองละ 1 แถว ไม่นับของคนในทีมร้านและส่วนที่เกินวันต่อฟรี';
REVOKE ALL ON FUNCTION shop.own_cancels(uuid[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.own_cancels(uuid[], timestamptz) TO chounngang_admin, chounngang_worker;

-- เหมือน 0102 เปลี่ยนเฉพาะ cancels
CREATE OR REPLACE FUNCTION shop.badge_numbers(p_shops uuid[], p_days integer, p_return_hours integer, p_chat_hours integer)
RETURNS TABLE (shop_id uuid, reviews integer, score numeric, rentals integer, confirmed integer, cancels integer,
               returns_due integer, returns_ok integer, chats integer, chats_ok integer, documents boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH d AS (SELECT now() - make_interval(days => p_days) AS since, make_interval(hours => p_return_hours) AS back_in, make_interval(hours => p_chat_hours) AS answer_in),
  rv AS (
    SELECT r.shop_id, count(*)::int AS n, avg(r.score) AS score FROM booking.reviews r, d
     WHERE r.shop_id = ANY (p_shops) AND r.status = 'published' AND r.counted AND r.archived_at IS NULL AND r.created_at > d.since GROUP BY 1
  ), b AS MATERIALIZED (
    SELECT r.* FROM booking.shop_rentals r, d
     WHERE r.shop_id = ANY (p_shops) AND (r.confirmed_at > d.since OR r.due_at > d.since OR r.returned_at > d.since)
       AND NOT booking.team_wrote(r.booking_id)
  ), rt AS (
    SELECT b.shop_id,
           count(*) FILTER (WHERE b.returned_at > d.since)::int AS rentals,
           count(*) FILTER (WHERE b.confirmed_at > d.since)::int AS confirmed,
           count(*) FILTER (WHERE b.due_at > d.since AND (b.returned_at IS NOT NULL OR (b.not_back AND b.due_at + d.back_in < now())))::int AS returns_due,
           count(*) FILTER (WHERE b.due_at > d.since AND b.returned_at <= b.due_at + d.back_in AND NOT b.returned_by_team)::int AS returns_ok
      FROM b, d GROUP BY 1
  ), cn AS (
    SELECT c.shop_id, count(*)::int AS cancels FROM d, shop.own_cancels(p_shops, d.since) c GROUP BY 1
  ), ch AS (
    SELECT w.shop_id,
           count(*) FILTER (WHERE w.answered_at IS NOT NULL OR w.asked_at + d.answer_in < now())::int AS chats,
           count(*) FILTER (WHERE w.answered_at <= w.asked_at + d.answer_in)::int AS chats_ok
      FROM d, msg.chat_waits(p_shops, d.since) w GROUP BY 1
  )
  SELECT s.id, coalesce(rv.n, 0), rv.score, coalesce(rt.rentals, 0), coalesce(rt.confirmed, 0), coalesce(cn.cancels, 0),
         coalesce(rt.returns_due, 0), coalesce(rt.returns_ok, 0), coalesce(ch.chats, 0), coalesce(ch.chats_ok, 0),
         EXISTS (SELECT 1 FROM shop.business_profiles p WHERE p.shop_id = s.id AND p.status = 'approved' AND p.archived_at IS NULL)
    FROM shop.shops s LEFT JOIN rv ON rv.shop_id = s.id LEFT JOIN rt ON rt.shop_id = s.id LEFT JOIN cn ON cn.shop_id = s.id LEFT JOIN ch ON ch.shop_id = s.id
   WHERE s.id = ANY (p_shops)
$$;

UPDATE sys.settings SET description_th = 'การจองใน 90 วันที่ร้านยกเลิก ขอให้ทีมงานยกเลิกแทน หรือกดว่าจัดรถให้ไม่ได้และไม่ได้ถอน' WHERE key = 'badge.cancel_max';
