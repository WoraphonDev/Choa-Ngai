-- 0102 ป้ายร้านแนะนำจากผลงาน (KickRent ข้อ 7.1, 7.2 · server/lib/shop-badge.js)
--   is_preferred เดิมแปลว่าร้านจ่ายค่าคอมสูงกว่า ยังอยู่จนถึงวันเปิดตัว แต่ไม่มีผลกับป้ายและอันดับแล้ว
--   ป้ายใหม่มาจากผลงาน 90 วัน · เริ่มจากไม่มีร้านไหนมีป้ายหรืออยู่ในพลัส
--   หน้าค้นหาอ่านแค่ shop.shops.is_recommended ตัวเลขคิดตอนรอบตรวจและตอนเปิดดูทีละร้าน

-- ---------- ป้ายและพลัส ----------
ALTER TABLE shop.shops
  ADD COLUMN is_recommended boolean NOT NULL DEFAULT false,
  ADD COLUMN in_plus boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT shops_plus_needs_badge CHECK (is_recommended OR NOT in_plus);   -- ถอดป้ายแล้วลืมถอดพลัสไม่ได้
COMMENT ON COLUMN shop.shops.is_recommended IS 'ได้ป้ายร้านแนะนำจากผลงาน (0102) ระบบให้และถอดตามเกณฑ์ ทีมงานถอดเองได้ · แสดงเมื่อร้านเปิดรับจองและค่าตั้ง badge.on เปิด';
COMMENT ON COLUMN shop.shops.in_plus IS 'อยู่ในร้านแนะนำพลัส (0102) เฉพาะร้านที่มีป้าย';
COMMENT ON COLUMN shop.shops.is_preferred IS 'อยู่ในโปรแกรมเดิมที่จ่ายค่าคอมสูงกว่า · ไม่มีผลกับป้ายและอันดับแล้ว (0102)';
GRANT UPDATE (is_recommended, in_plus) ON shop.shops TO chounngang_admin, chounngang_worker;

CREATE TABLE shop.shop_badges (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL UNIQUE REFERENCES shop.shops (id) ON DELETE RESTRICT,
  given_at timestamptz,
  ended_at timestamptz,
  warned_at timestamptz,
  ends_on date,
  failing text[],
  checked_month date,
  checked_at timestamptz,
  numbers jsonb,
  removed_at timestamptz,
  removed_reason text CHECK (length(btrim(removed_reason)) BETWEEN 5 AND 300),
  removed_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT shop_badges_warning CHECK ((warned_at IS NULL) = (ends_on IS NULL)),
  CONSTRAINT shop_badges_removed CHECK ((removed_at IS NULL) = (removed_reason IS NULL))
);
COMMENT ON TABLE shop.shop_badges IS 'ผลตรวจเกณฑ์ป้ายร้านแนะนำล่าสุดของแต่ละร้าน (0102) · 1 ร้าน 1 แถว · ประวัติอยู่ใน sys.audit_log';
COMMENT ON COLUMN shop.shop_badges.shop_id IS 'ร้าน (1 ร้าน 1 แถว)';
COMMENT ON COLUMN shop.shop_badges.given_at IS 'ได้ป้ายครั้งล่าสุดเมื่อ';
COMMENT ON COLUMN shop.shop_badges.ended_at IS 'ป้ายครั้งล่าสุดถูกถอดเมื่อ (ตามเกณฑ์หรือทีมงานถอด)';
COMMENT ON COLUMN shop.shop_badges.warned_at IS 'เตือนว่าไม่ผ่านเกณฑ์เมื่อ · Null = ไม่มีคำเตือน';
COMMENT ON COLUMN shop.shop_badges.ends_on IS 'วันที่จะถอดถ้ายังไม่ผ่าน: วันที่ 1 แรกที่ครบ 1 เดือนหลังเตือน (เวลาไทย)';
COMMENT ON COLUMN shop.shop_badges.failing IS 'เกณฑ์ที่ไม่ผ่านตอนตรวจล่าสุด: score rentals cancels returns chat documents';
COMMENT ON COLUMN shop.shop_badges.checked_month IS 'รอบวันที่ 1 ของเดือนไหนที่ตรวจแล้ว กันตรวจซ้ำในเดือนเดียวกัน';
COMMENT ON COLUMN shop.shop_badges.checked_at IS 'ตรวจล่าสุดเมื่อ';
COMMENT ON COLUMN shop.shop_badges.numbers IS 'ตัวเลขของร้านตอนตรวจล่าสุด (shop.badge_numbers)';
COMMENT ON COLUMN shop.shop_badges.removed_at IS 'ทีมงานถอดป้ายเมื่อ · มีค่า = ไม่ได้ป้ายคืนเองจนกว่าทีมงานจะยกเลิกการถอด';
COMMENT ON COLUMN shop.shop_badges.removed_reason IS 'เหตุผลที่ทีมงานถอด 5–300 ตัวอักษร ร้านเห็น';
COMMENT ON COLUMN shop.shop_badges.removed_by IS 'ทีมงานที่ถอด ร้านไม่เห็นว่าใคร';
CREATE INDEX shop_badges_warned_idx ON shop.shop_badges (ends_on) WHERE warned_at IS NOT NULL;
CREATE TRIGGER shop_badges_touch BEFORE UPDATE ON shop.shop_badges FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.shop_badges ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_badges_shop_member ON shop.shop_badges FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
GRANT SELECT (id, shop_id, given_at, ended_at, warned_at, ends_on, failing, checked_at, removed_at, removed_reason) ON shop.shop_badges TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON shop.shop_badges TO chounngang_admin, chounngang_worker;

-- ---------- ข้อความที่ไม่นับในการวัดการตอบแชต ----------
ALTER TABLE msg.messages ADD COLUMN is_courtesy boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN msg.messages.is_courtesy IS 'ไม่นับตอนวัดการตอบแชต (0102) ตั้งตอนส่ง · ลูกค้า: มีแค่ขอบคุณ รับทราบ หรืออีโมจิ (src/data/courtesy.js) · ตอบอัตโนมัติ: คำตอบรับทั่วไปว่าได้รับข้อความแล้ว';
-- ข้อความเดิม: คำตอบรับทั่วไป และคำปิดท้ายที่พบบ่อย
UPDATE msg.messages SET is_courtesy = true WHERE sender_type = 'auto_reply' AND (body LIKE '%ได้รับข้อความแล้ว%' OR body LIKE 'Message received%');
UPDATE msg.messages SET is_courtesy = true WHERE sender_type = 'guest' AND image_key IS NULL
  AND lower(regexp_replace(body, '[[:space:][:punct:]]', '', 'g')) ~ '^(ขอบคุณ|ขอบใจ|รับทราบ|โอเค|ได้|ครับ|ค่ะ|คะ|คับ|มาก|เลย|นะ|thankyou|thanks|thank|you|verymuch|somuch|ok|okay|noted|great|谢谢|好的|收到)+$';

-- ---------- การเช่าของร้าน: ที่เดียวที่บอกว่าอะไรนับเป็นการเช่า ครบกำหนดคืนเมื่อไร และคืนแล้วหรือยัง ----------
--   เช่าต่อ (ยังไม่เปิดใช้) จะแก้ที่นี่จุดเดียว ให้ส่วนที่ต่อไม่ถูกนับเป็นอีกครั้ง
CREATE VIEW booking.shop_rentals AS
SELECT b.id AS booking_id, b.shop_id, b.ref_no,
       coalesce(f.paid_at, b.created_at) AS confirmed_at,
       b.return_at AS due_at,
       CASE WHEN b.status = 'returned' THEN b.returned_at END AS returned_at,
       EXISTS (SELECT 1 FROM booking.team_returns t WHERE t.booking_id = b.id AND t.archived_at IS NULL) AS returned_by_team,
       b.cannot_supply_at,
       (b.status = 'picked_up' OR (b.status = 'confirmed' AND b.cannot_supply_at IS NULL)) AS not_back
  FROM booking.bookings b LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
 WHERE NOT b.unconfirmed AND b.archived_at IS NULL;
COMMENT ON VIEW booking.shop_rentals IS 'การเช่าของร้านสำหรับเกณฑ์ป้าย (0102): ยืนยันเมื่อ ครบกำหนดคืนเมื่อ คืนเมื่อ · not_back = ยังไม่มีใครกดคืนรถ · เช่าต่อแก้ที่นี่จุดเดียว';
REVOKE ALL ON booking.shop_rentals FROM PUBLIC, chounngang_app;
GRANT SELECT ON booking.shop_rentals TO chounngang_admin, chounngang_worker;

-- ---------- คนในทีมของร้าน: กติกาเดียวกับ booking.team_wrote (0092) สำหรับคนที่ทักแชต ----------
CREATE FUNCTION shop.on_team_ever(p_shop uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM shop.shop_members m JOIN core.users t ON t.id = m.user_id JOIN core.users c ON c.id = p_user
     WHERE m.shop_id = p_shop AND (m.user_id = p_user OR lower(t.email::text) = lower(c.email::text)
       OR (length(regexp_replace(t.phone, '\D', '', 'g')) >= 9
           AND right(regexp_replace(t.phone, '\D', '', 'g'), 9) = right(regexp_replace(c.phone, '\D', '', 'g'), 9))))
$$;
COMMENT ON FUNCTION shop.on_team_ever(uuid, uuid) IS 'บัญชีนี้อยู่หรือเคยอยู่ในทีมร้านนั้นไหม (บัญชี อีเมล หรือเบอร์ตรงกัน) เหมือน booking.team_wrote (0102)';
REVOKE ALL ON FUNCTION shop.on_team_ever(uuid, uuid) FROM PUBLIC;

-- ---------- แต่ละครั้งที่ลูกค้ารอคำตอบ: จากข้อความแรกที่ร้านยังไม่ตอบ จนร้านตอบ ----------
CREATE FUNCTION msg.chat_waits(p_shops uuid[], p_since timestamptz) RETURNS TABLE (shop_id uuid, thread_id uuid, asked_at timestamptz, answered_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH t AS (
    SELECT t.id, t.shop_id FROM msg.threads t
     WHERE t.shop_id = ANY (p_shops) AND t.last_message_at > p_since AND NOT shop.on_team_ever(t.shop_id, t.customer_id)
  ), m AS (
    SELECT t.shop_id, m.thread_id, m.id, m.created_at, m.sender_type = 'guest' AS asks,
           count(*) FILTER (WHERE m.sender_type <> 'guest') OVER (PARTITION BY m.thread_id ORDER BY m.id) AS turn
      FROM t JOIN msg.messages m ON m.thread_id = t.id
     WHERE m.sender_type IN ('guest', 'shop', 'auto_reply') AND NOT m.is_courtesy
  ), w AS (
    -- turn = ร้านตอบไปแล้วกี่ครั้ง: คำถามในเทิร์นเดียวกันคือการรอครั้งเดียว คำตอบคือข้อความที่เปิดเทิร์นถัดไป
    SELECT m.shop_id, m.thread_id, m.turn, min(m.created_at) FILTER (WHERE m.asks) AS asked_at, min(m.created_at) FILTER (WHERE NOT m.asks) AS opened_at
      FROM m GROUP BY 1, 2, 3
  ), x AS (
    SELECT w.shop_id, w.thread_id, w.asked_at, lead(w.opened_at) OVER (PARTITION BY w.thread_id ORDER BY w.turn) AS answered_at FROM w
  )
  SELECT x.shop_id, x.thread_id, x.asked_at, x.answered_at FROM x WHERE x.asked_at > p_since
$$;
COMMENT ON FUNCTION msg.chat_waits(uuid[], timestamptz) IS 'แต่ละครั้งที่ลูกค้ารอร้านตอบแชต (0102) ไม่นับคนในทีมร้านและข้อความที่ is_courtesy · answered_at Null = ยังไม่ตอบ';
REVOKE ALL ON FUNCTION msg.chat_waits(uuid[], timestamptz) FROM PUBLIC;

-- ---------- ตัวเลขของร้านสำหรับเกณฑ์ 6 ข้อ · ผ่านหรือไม่ผ่าน server/lib/shop-badge.js เป็นคนตัดสินจากค่าตั้งค่ากลาง ----------
CREATE FUNCTION shop.badge_numbers(p_shops uuid[], p_days integer, p_return_hours integer, p_chat_hours integer)
RETURNS TABLE (shop_id uuid, reviews integer, score numeric, rentals integer, confirmed integer, cancels integer,
               returns_due integer, returns_ok integer, chats integer, chats_ok integer, documents boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH d AS (SELECT now() - make_interval(days => p_days) AS since, make_interval(hours => p_return_hours) AS back_in, make_interval(hours => p_chat_hours) AS answer_in),
  rv AS (
    SELECT r.shop_id, count(*)::int AS n, avg(r.score) AS score FROM booking.reviews r, d
     WHERE r.shop_id = ANY (p_shops) AND r.status = 'published' AND r.counted AND r.archived_at IS NULL AND r.created_at > d.since GROUP BY 1
  ), b AS MATERIALIZED (
    SELECT r.* FROM booking.shop_rentals r, d
     WHERE r.shop_id = ANY (p_shops) AND (r.confirmed_at > d.since OR r.due_at > d.since OR r.returned_at > d.since OR r.cannot_supply_at > d.since)
       AND NOT booking.team_wrote(r.booking_id)
  ), rt AS (
    SELECT b.shop_id,
           count(*) FILTER (WHERE b.returned_at > d.since)::int AS rentals,
           count(*) FILTER (WHERE b.confirmed_at > d.since)::int AS confirmed,
           count(*) FILTER (WHERE b.cannot_supply_at > d.since)::int AS cancels,
           count(*) FILTER (WHERE b.due_at > d.since AND (b.returned_at IS NOT NULL OR (b.not_back AND b.due_at + d.back_in < now())))::int AS returns_due,
           count(*) FILTER (WHERE b.due_at > d.since AND b.returned_at <= b.due_at + d.back_in AND NOT b.returned_by_team)::int AS returns_ok
      FROM b, d GROUP BY 1
  ), ch AS (
    SELECT w.shop_id,
           count(*) FILTER (WHERE w.answered_at IS NOT NULL OR w.asked_at + d.answer_in < now())::int AS chats,
           count(*) FILTER (WHERE w.answered_at <= w.asked_at + d.answer_in)::int AS chats_ok
      FROM d, msg.chat_waits(p_shops, d.since) w GROUP BY 1
  )
  SELECT s.id, coalesce(rv.n, 0), rv.score, coalesce(rt.rentals, 0), coalesce(rt.confirmed, 0), coalesce(rt.cancels, 0),
         coalesce(rt.returns_due, 0), coalesce(rt.returns_ok, 0), coalesce(ch.chats, 0), coalesce(ch.chats_ok, 0),
         EXISTS (SELECT 1 FROM shop.business_profiles p WHERE p.shop_id = s.id AND p.status = 'approved' AND p.archived_at IS NULL)
    FROM shop.shops s LEFT JOIN rv ON rv.shop_id = s.id LEFT JOIN rt ON rt.shop_id = s.id LEFT JOIN ch ON ch.shop_id = s.id
   WHERE s.id = ANY (p_shops)
$$;
COMMENT ON FUNCTION shop.badge_numbers(uuid[], integer, integer, integer) IS 'ตัวเลขย้อนหลังของแต่ละร้านสำหรับเกณฑ์ป้ายร้านแนะนำ (0102) ไม่นับการจองและแชตของคนในทีมร้าน';
REVOKE ALL ON FUNCTION shop.badge_numbers(uuid[], integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.badge_numbers(uuid[], integer, integer, integer) TO chounngang_admin, chounngang_worker;

-- การคืนรถและแชตที่นับว่าไม่ทัน ให้ร้านรู้ว่าต้องแก้ที่ไหน
CREATE FUNCTION shop.badge_late(p_shop uuid, p_days integer, p_return_hours integer, p_chat_hours integer)
RETURNS TABLE (kind text, ref text, thread_id uuid, since timestamptz, done_at timestamptz, by_team boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  (SELECT 'return', r.ref_no, NULL::uuid, r.due_at, r.returned_at, r.returned_by_team FROM booking.shop_rentals r
    WHERE r.shop_id = p_shop AND r.due_at > now() - make_interval(days => p_days)
      AND CASE WHEN r.returned_at IS NULL THEN r.not_back AND r.due_at + make_interval(hours => p_return_hours) < now()
               ELSE r.returned_by_team OR r.returned_at > r.due_at + make_interval(hours => p_return_hours) END
      AND NOT booking.team_wrote(r.booking_id)
    ORDER BY r.due_at DESC LIMIT 50)
  UNION ALL
  (SELECT 'chat', NULL, w.thread_id, w.asked_at, w.answered_at, false FROM msg.chat_waits(ARRAY[p_shop], now() - make_interval(days => p_days)) w
    WHERE coalesce(w.answered_at, now()) > w.asked_at + make_interval(hours => p_chat_hours)
    ORDER BY w.asked_at DESC LIMIT 50)
$$;
COMMENT ON FUNCTION shop.badge_late(uuid, integer, integer, integer) IS 'การคืนรถและแชตที่นับว่าไม่ทันของร้านหนึ่ง (0102)';
REVOKE ALL ON FUNCTION shop.badge_late(uuid, integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.badge_late(uuid, integer, integer, integer) TO chounngang_admin;

-- ของร้านตัวเองเท่านั้น (หน้าโปรโมต)
CREATE FUNCTION shop.my_badge_numbers(p_days integer, p_return_hours integer, p_chat_hours integer)
RETURNS TABLE (shop_id uuid, reviews integer, score numeric, rentals integer, confirmed integer, cancels integer,
               returns_due integer, returns_ok integer, chats integer, chats_ok integer, documents boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT n.* FROM shop.badge_numbers(ARRAY[app.shop_id()], p_days, p_return_hours, p_chat_hours) n WHERE app.is_member()
$$;
CREATE FUNCTION shop.my_badge_late(p_days integer, p_return_hours integer, p_chat_hours integer)
RETURNS TABLE (kind text, ref text, thread_id uuid, since timestamptz, done_at timestamptz, by_team boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT l.* FROM shop.badge_late(app.shop_id(), p_days, p_return_hours, p_chat_hours) l WHERE app.is_member()
$$;
REVOKE ALL ON FUNCTION shop.my_badge_numbers(integer, integer, integer), shop.my_badge_late(integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.my_badge_numbers(integer, integer, integer), shop.my_badge_late(integer, integer, integer) TO chounngang_app;

-- ---------- ค่าตั้งค่ากลาง ----------
ALTER TABLE sys.settings DROP CONSTRAINT settings_group_code_check;
ALTER TABLE sys.settings ADD CONSTRAINT settings_group_code_check CHECK (group_code in ('commission', 'pricing', 'review', 'seo', 'legal', 'booking',
  'company', 'site', 'ads', 'new_shop', 'notify', 'backoffice', 'badge'));
COMMENT ON COLUMN sys.settings.group_code IS 'หมวด ใช้จัดกลุ่มในหน้าตั้งค่า · ค่า: commission, pricing, review, seo, legal, booking, company, site, ads, new_shop, notify, backoffice, badge';
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('badge.on', 'badge', 'ใช้ป้ายร้านแนะนำและพลัส', 'ปิด = ไม่แสดงป้าย ไม่มีผลกับอันดับ และการจองใหม่ไม่คิดค่าพลัส · ร้านยังเก็บป้ายไว้ เปิดแล้วกลับมาเหมือนเดิม', 'boolean', 'true', 'true', NULL, NULL, NULL, 1),
  ('badge.stage', 'badge', 'เกณฑ์ที่ใช้อยู่', 'ช่วงเปิดตัวหรือภายหลัง ต่างกันที่จำนวนรีวิวและจำนวนการเช่า · ทีมงานเป็นคนสลับ ระบบไม่สลับเอง · ร้านที่หลุดได้รับคำเตือนก่อนถอด 1 เดือน', 'text', '"launch"', '"launch"', NULL, NULL, NULL, 2),
  ('badge.launch_reviews', 'badge', 'ช่วงเปิดตัว: รีวิวอย่างน้อย', 'รีวิวจริงใน 90 วันที่ร้านต้องมี', 'integer', '2', '2', 1, 100, 'รีวิว', 3),
  ('badge.launch_rentals', 'badge', 'ช่วงเปิดตัว: เช่าสำเร็จอย่างน้อย', 'การจองที่คืนรถแล้วใน 90 วันที่ร้านต้องมี', 'integer', '3', '3', 1, 200, 'ครั้ง', 4),
  ('badge.later_reviews', 'badge', 'ภายหลัง: รีวิวอย่างน้อย', 'รีวิวจริงใน 90 วันที่ร้านต้องมี', 'integer', '5', '5', 1, 100, 'รีวิว', 5),
  ('badge.later_rentals', 'badge', 'ภายหลัง: เช่าสำเร็จอย่างน้อย', 'การจองที่คืนรถแล้วใน 90 วันที่ร้านต้องมี', 'integer', '10', '10', 1, 200, 'ครั้ง', 6),
  ('badge.min_score', 'badge', 'คะแนนเฉลี่ยอย่างน้อย', 'เฉลี่ยจากรีวิวจริงใน 90 วัน ไม่ปัด 7.95 จึงไม่ผ่านเกณฑ์ 8', 'number', '8', '8', 1, 10, 'คะแนน', 7),
  ('badge.cancel_max', 'badge', 'ร้านยกเลิกเองได้ไม่เกิน', 'ครั้งที่กดว่าจัดรถให้ไม่ได้ใน 90 วันและไม่ได้ถอน', 'integer', '1', '1', 0, 50, 'ครั้ง', 8),
  ('badge.cancel_over', 'badge', 'คิดการยกเลิกเป็นสัดส่วนเมื่อจองเกิน', 'ร้านที่มีการจองยืนยันใน 90 วันเกินเท่านี้ ผ่านได้ด้วยสัดส่วนข้อถัดไปด้วย', 'integer', '50', '50', 1, 10000, 'ครั้ง', 9),
  ('badge.cancel_share', 'badge', 'สัดส่วนที่ร้านยกเลิกเองได้ไม่เกิน', 'ใช้กับร้านที่มีการจองเกินข้อบน', 'percent', '0.02', '0.02', 0, 1, NULL, 10),
  ('badge.returns_on_time', 'badge', 'กดคืนรถทันอย่างน้อย', 'ทีมงานกดแทน หรือไม่มีใครกดจนเลยเวลา นับว่าไม่ทัน', 'percent', '0.9', '0.9', 0, 1, NULL, 11),
  ('badge.return_hours', 'badge', 'กดคืนรถทัน คือภายใน', 'นับจากกำหนดคืน', 'integer', '24', '24', 1, 168, 'ชั่วโมง', 12),
  ('badge.chat_on_time', 'badge', 'ตอบแชตทันอย่างน้อย', 'ไม่มีแชตถือว่าผ่าน', 'percent', '0.9', '0.9', 0, 1, NULL, 13),
  ('badge.chat_hours', 'badge', 'ตอบแชตทัน คือภายใน', 'นับจากข้อความแรกของลูกค้าที่ร้านยังไม่ตอบ', 'integer', '24', '24', 1, 168, 'ชั่วโมง', 14),
  ('badge.days', 'badge', 'ดูผลงานย้อนหลัง', 'ใช้กับเกณฑ์ทุกข้อ', 'integer', '90', '90', 30, 365, 'วัน', 15),
  ('badge.new_shop_days', 'badge', 'แสดงป้ายร้านใหม่กี่วัน', 'วันที่ทีมงานเปิดร้านเป็นวันที่ 1 ตามเวลาไทย', 'integer', '60', '60', 1, 365, 'วัน', 16);
