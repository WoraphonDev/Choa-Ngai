-- 0060 ร้านเลือกบริการของตัวเอง พร้อมเงื่อนไขสั้นๆ (S9) และแต่ละคนในทีมเลือกเรื่องที่จะได้อีเมลหรือกระดิ่ง (S10)
--   (docs/CONTENT-AUDIT.md S9 S10 · mockup S9 B + เงื่อนไขจาก S9 C, S10 A ใน output/design/facilities-notifications)
--   S9 บริการ: shop.shop_facilities มีอยู่แล้ว (ร้านเขียนได้ตาม RLS เดิม) เพิ่มเงื่อนไขสั้นๆ ที่ลูกค้าเห็นใต้ชื่อบริการ
--   S10 การแจ้งเตือน: หนึ่งแถวต่อคน ต่อร้าน ต่อเรื่อง (ไม่มีแถว = ค่าเริ่มต้นแบบเดิม)
--       ค่าเริ่มต้น: กระดิ่งทุกเรื่อง · อีเมล: เจ้าของและผู้จัดการได้เรื่องที่เคยได้ พนักงานไม่ได้ · ข้อความ รีวิว คำถาม ไม่มีอีเมลจนกว่าจะเปิด
--       ปิดไม่ได้ (เจ้าของและผู้จัดการ): จองซ้อน และเรื่องจากทีมงาน เพราะร้านต้องทำอะไรภายในเวลาที่กำหนด
--       LINE ยังไม่ได้เชื่อม (ขึ้นว่า เร็วๆ นี้ ในหน้าเว็บ) จึงยังไม่มีคอลัมน์

BEGIN;

-- ---------- S9 เงื่อนไขของบริการ ----------
ALTER TABLE shop.shop_facilities ADD COLUMN note text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 80);
COMMENT ON COLUMN shop.shop_facilities.note IS 'เงื่อนไขสั้นๆ ที่ลูกค้าเห็นใต้ชื่อบริการ 1–80 ตัวอักษร (0060) เช่น ฟรีในรัศมี 5 กม. · Null = ไม่มี';

-- ---------- S10 การตั้งค่าการแจ้งเตือน ----------
CREATE TABLE shop.notify_prefs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (event IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking',
                                       'tour_booked', 'tour_cancelled', 'message', 'review', 'question',
                                       'bike_papers', 'change_result', 'team_notice')),
  email boolean NOT NULL,
  bell boolean NOT NULL,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (shop_id, user_id, event)
);
COMMENT ON TABLE shop.notify_prefs IS 'การแจ้งเตือนที่แต่ละคนในทีมร้านเลือก (0060) · หนึ่งแถวต่อคน ต่อร้าน ต่อเรื่อง · ไม่มีแถว = ค่าเริ่มต้น (shop.notify_wants) · แต่ละคนแก้ของตัวเองที่หน้า การแจ้งเตือน ในเว็บร้าน';
COMMENT ON COLUMN shop.notify_prefs.shop_id IS 'ร้าน';
COMMENT ON COLUMN shop.notify_prefs.user_id IS 'คนในทีมร้านเจ้าของการตั้งค่า';
COMMENT ON COLUMN shop.notify_prefs.event IS 'เรื่อง · ค่า: booking_new (การจองใหม่), booking_cancelled (ยกเลิก), booking_dates (เปลี่ยนวัน), booking_addons (เพิ่มส่วนเสริม), overbooking (จองซ้อน), tour_booked (จองทริป), tour_cancelled (ยกเลิกทริป), message (ข้อความ), review (รีวิว), question (คำถาม), bike_papers (ภาษีหรือ พ.ร.บ. ใกล้หมด), change_result (ผลตรวจการแก้ข้อมูลร้าน), team_notice (เรื่องจากทีมงาน)';
COMMENT ON COLUMN shop.notify_prefs.email IS 'ส่งอีเมลเรื่องนี้ถึงคนนี้';
COMMENT ON COLUMN shop.notify_prefs.bell IS 'แจ้งในกระดิ่งของเว็บร้าน';
COMMENT ON COLUMN shop.notify_prefs.archived_at IS 'เวลาที่เก็บออก (ไม่ลบจริง) · ไม่ใช้ในตอนนี้ (แก้ทับแถวเดิม)';
COMMENT ON COLUMN shop.notify_prefs.created_by IS 'ผู้สร้าง';
COMMENT ON COLUMN shop.notify_prefs.created_at IS 'เวลาที่สร้าง';
COMMENT ON COLUMN shop.notify_prefs.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN shop.notify_prefs.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN shop.notify_prefs.row_version IS 'เลขรุ่นของแถว กันการแก้ทับกัน';
CREATE INDEX notify_prefs_user_id_idx ON shop.notify_prefs (user_id);
CREATE TRIGGER notify_prefs_touch BEFORE UPDATE ON shop.notify_prefs FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.notify_prefs ENABLE ROW LEVEL SECURITY;
-- แต่ละคนเห็นและแก้ได้เฉพาะของตัวเอง ในร้านที่เปิดอยู่และเป็นสมาชิก
CREATE POLICY notify_prefs_own ON shop.notify_prefs FOR ALL TO chounngang_app
  USING (user_id = app.user_id() AND shop_id = app.shop_id() AND app.is_member())
  WITH CHECK (user_id = app.user_id() AND shop_id = app.shop_id() AND app.is_member());
GRANT SELECT, INSERT ON shop.notify_prefs TO chounngang_app;
GRANT UPDATE (email, bell, updated_by) ON shop.notify_prefs TO chounngang_app;
GRANT SELECT ON shop.notify_prefs TO chounngang_admin;

-- กระดิ่งจำว่ามาจากเรื่องไหน (นับว่าเกิดกี่ครั้งใน 30 วัน และกรองตามการตั้งค่า) · Null = แถวเก่า หรือเรื่องที่ไม่มีให้เลือก
ALTER TABLE core.notifications ADD COLUMN event text;
COMMENT ON COLUMN core.notifications.event IS 'เรื่องตาม shop.notify_prefs.event (0060) เช่น booking_new · Null = แถวก่อน 0060 หรือเรื่องที่ไม่มีให้เลือก';
UPDATE core.notifications SET event = CASE
    WHEN kind = 'booking' AND title LIKE 'การจองใหม่%' THEN 'booking_new'
    WHEN kind = 'booking' AND title LIKE 'จองทริปใหม่%' THEN 'tour_booked'
    WHEN kind = 'booking' AND title LIKE '%ยกเลิกทริป%' THEN 'tour_cancelled'
    WHEN kind = 'booking' AND title LIKE '%เปลี่ยนวันที่การจอง%' THEN 'booking_dates'
    WHEN kind = 'booking' AND title LIKE '%บริการเสริม%' THEN 'booking_addons'
    WHEN kind = 'booking' AND title LIKE '%ยกเลิกการจอง%' THEN 'booking_cancelled'
    WHEN kind = 'pms' AND title LIKE 'จองซ้อน%' THEN 'overbooking'
    WHEN kind IN ('message', 'review', 'question') THEN kind END
  WHERE shop_id IS NOT NULL;
CREATE INDEX notifications_shop_event_idx ON core.notifications (shop_id, created_at) WHERE shop_id IS NOT NULL;

-- อยากได้เรื่องนี้ทางนี้ไหม: แถวของคนนั้นถ้ามี ไม่อย่างนั้นค่าเริ่มต้น · p_event Null = เรื่องที่ไม่มีให้เลือก (กระดิ่งทุกคน อีเมลเจ้าของและผู้จัดการ เหมือนเดิม)
CREATE FUNCTION shop.notify_wants(p_shop uuid, p_user uuid, p_role text, p_event text, p_channel text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_event IS NULL THEN p_channel = 'bell' OR p_role IN ('owner', 'manager')
    WHEN p_role IN ('owner', 'manager') AND p_event IN ('overbooking', 'team_notice') THEN true
    ELSE coalesce(
      (SELECT CASE WHEN p_channel = 'email' THEN p.email ELSE p.bell END FROM shop.notify_prefs p
        WHERE p.shop_id = p_shop AND p.user_id = p_user AND p.event = p_event AND p.archived_at IS NULL),
      p_channel = 'bell' OR (p_role IN ('owner', 'manager') AND p_event NOT IN ('message', 'review', 'question')))
  END
$$;
COMMENT ON FUNCTION shop.notify_wants(uuid, uuid, text, text, text) IS 'คนในทีมร้านอยากได้เรื่องนี้ทาง email หรือ bell ไหม (0060): การตั้งค่าของคนนั้น หรือค่าเริ่มต้น · จองซ้อนและเรื่องจากทีมงานปิดไม่ได้สำหรับเจ้าของและผู้จัดการ';

-- อีเมลถึงร้านเป็นของเรื่องไหน (ชื่อเหตุการณ์ใน sys.outbox → shop.notify_prefs.event) · Null = ไม่มีให้เลือก
CREATE FUNCTION shop.notify_event(p_mail text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_mail
    WHEN 'email.shop_booking_new' THEN 'booking_new'
    WHEN 'email.shop_booking_cancelled' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_dates_changed' THEN 'booking_dates'
    WHEN 'email.shop_booking_addons_added' THEN 'booking_addons'
    WHEN 'email.shop_overbooking' THEN 'overbooking'
    WHEN 'email.shop_tour_booked' THEN 'tour_booked'
    WHEN 'email.shop_tour_cancelled' THEN 'tour_cancelled'
    WHEN 'email.shop_bike_papers' THEN 'bike_papers'
    WHEN 'email.shop_change_approved' THEN 'change_result'
    WHEN 'email.shop_change_rejected' THEN 'change_result' END
$$;
COMMENT ON FUNCTION shop.notify_event(text) IS 'ชื่ออีเมลถึงร้าน → เรื่องใน shop.notify_prefs (0060)';

-- ส่งอีเมลเรื่องนี้ถึงใครที่ร้าน: อีเมลร้าน (ถ้าไม่ใช่อีเมลของคนในทีม ซึ่งการตั้งค่าของคนนั้นตัดสินเอง) และคนในทีมที่อยากได้
-- ไม่ให้ chounngang_app เรียกตรง (ที่อยู่อีเมลของทีมร้าน): ใช้ผ่าน booking/tour.queue_shop_mail, งานเบื้องหลัง และหลังบ้าน
CREATE FUNCTION shop.mail_to(p_shop uuid, p_event text) RETURNS TABLE (email text, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT lower(s.email::text), NULL::uuid FROM shop.shops s
   WHERE s.id = p_shop AND s.email IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
                      WHERE m.shop_id = p_shop AND m.archived_at IS NULL AND u.archived_at IS NULL AND lower(u.email::text) = lower(s.email::text))
  UNION
  SELECT lower(u.email::text), u.id FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
   WHERE m.shop_id = p_shop AND m.archived_at IS NULL AND u.email IS NOT NULL AND u.archived_at IS NULL
     AND shop.notify_wants(p_shop, m.user_id, m.role, p_event, 'email')
$$;
COMMENT ON FUNCTION shop.mail_to(uuid, text) IS 'ที่อยู่ที่ได้อีเมลเรื่องนี้ของร้าน (0060): อีเมลร้าน และคนในทีมตาม shop.notify_wants';

-- อีเมลการจองและทริปถึงร้าน: เหมือน 0006 และ 0024 แต่ตามการตั้งค่าของแต่ละคน (พนักงานที่เปิดไว้ก็ได้ด้วย)
CREATE OR REPLACE FUNCTION booking.queue_shop_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; n int;
BEGIN
  SELECT id, shop_id, customer_id INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.shop\_%' THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT p_event, 'booking.bookings', p_booking, p_payload || jsonb_build_object('to', r.email)
  FROM shop.mail_to(b.shop_id, shop.notify_event(p_event)) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;   -- how many people at the shop it went to (0: the shop has no email yet, or nobody wants it)
END $$;

CREATE OR REPLACE FUNCTION tour.queue_shop_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; n int;
BEGIN
  SELECT id, shop_id, customer_id INTO b FROM tour.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.shop\_tour\_%' THEN RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023'; END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT p_event, 'tour.bookings', p_booking, p_payload || jsonb_build_object('to', r.email)
  FROM shop.mail_to(b.shop_id, shop.notify_event(p_event)) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- กระดิ่งของทีมร้าน: เหมือน 0037 บวกเรื่อง (p_event) ที่กรองตามการตั้งค่าของแต่ละคน และเก็บไว้ในแถว
-- ข้อความ รีวิว คำถาม: ส่งอีเมล email.shop_bell ถึงคนที่เปิดอีเมลเรื่องนั้นไว้ด้วย (ข้อความ: เฉพาะเมื่อบทสนทนานั้นยังไม่มีแถวที่ยังไม่อ่าน)
DROP FUNCTION shop.notify_team(uuid, text, text, text, text, boolean);
CREATE FUNCTION shop.notify_team(p_shop uuid, p_kind text, p_title text, p_body text, p_link text, p_managers boolean DEFAULT false, p_event text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_n integer := 0; v_more integer; v_had uuid[] := '{}';
BEGIN
  IF p_kind NOT IN ('booking', 'message', 'review', 'question', 'pms', 'system') THEN
    RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023';
  END IF;
  IF p_event IS NOT NULL AND p_event NOT IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking',
                                             'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice') THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  IF p_link IS NOT NULL AND (p_link !~ '^/partner/#/[A-Za-z0-9/._?=&%-]*$' OR length(p_link) > 300) THEN
    RAISE EXCEPTION 'bad_link' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = p_shop) THEN
    RAISE EXCEPTION 'unknown_shop' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'message' AND p_link IS NOT NULL THEN
    v_had := array(SELECT x.user_id FROM core.notifications x WHERE x.shop_id = p_shop AND x.kind = 'message' AND x.link = p_link AND x.read_at IS NULL);
    UPDATE core.notifications SET title = left(p_title, 200), body = left(p_body, 1000), created_at = now(), created_by = app.user_id()
    WHERE shop_id = p_shop AND kind = 'message' AND link = p_link AND read_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  INSERT INTO core.notifications (user_id, shop_id, kind, title, body, link, created_by, event)
  SELECT m.user_id, p_shop, p_kind, left(p_title, 200), left(p_body, 1000), p_link, app.user_id(), p_event
  FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id AND u.archived_at IS NULL
  WHERE m.shop_id = p_shop AND m.archived_at IS NULL
    AND (NOT p_managers OR m.role IN ('owner', 'manager'))
    AND m.user_id IS DISTINCT FROM app.user_id()
    AND shop.notify_wants(p_shop, m.user_id, m.role, p_event, 'bell')
    AND m.user_id <> ALL (v_had);
  GET DIAGNOSTICS v_more = ROW_COUNT;
  IF p_event IN ('message', 'review', 'question') THEN
    INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
    SELECT 'email.shop_bell', 'shop.shops', p_shop, jsonb_build_object('to', lower(u.email::text), 'lang', s.language,
             'shop', CASE WHEN s.language = 'en' THEN coalesce(s.name_en, s.name_th) ELSE s.name_th END,
             'event', p_event, 'title', left(p_title, 200), 'body', left(p_body, 1000), 'link', p_link)
    FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id AND u.archived_at IS NULL JOIN shop.shops s ON s.id = m.shop_id
    WHERE m.shop_id = p_shop AND m.archived_at IS NULL AND u.email IS NOT NULL
      AND (NOT p_managers OR m.role IN ('owner', 'manager'))
      AND m.user_id IS DISTINCT FROM app.user_id()
      AND m.user_id <> ALL (v_had)
      AND shop.notify_wants(p_shop, m.user_id, m.role, p_event, 'email');
  END IF;
  RETURN v_n + v_more;
END $$;
REVOKE ALL ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean, text) TO chounngang_app, chounngang_worker, chounngang_admin;
COMMENT ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean, text) IS 'แจ้งทีมร้านในกระดิ่งของเว็บร้าน: หนึ่งแถวต่อสมาชิกที่อยากได้เรื่องนั้น (p_event, 0060) ไม่รวมคนที่ทำเรื่องนั้นเอง ลิงก์ต้องอยู่ในเว็บร้าน · ข้อความ รีวิว คำถาม ส่งอีเมลถึงคนที่เปิดไว้ด้วย';

-- เกิดกี่ครั้งใน 30 วัน ต่อเรื่อง (นับจากกระดิ่งของร้าน หนึ่งครั้งต่อเรื่อง ไม่ใช่ต่อคน) · เฉพาะสมาชิกของร้านที่เปิดอยู่
CREATE FUNCTION shop.notify_counts(p_shop uuid) RETURNS TABLE (event text, n bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT x.event, count(DISTINCT (x.created_at, x.title, coalesce(x.link, ''))) FROM core.notifications x
   WHERE x.shop_id = p_shop AND p_shop = app.shop_id() AND app.is_member()
     AND x.event IS NOT NULL AND x.created_at > now() - interval '30 days'
   GROUP BY x.event
$$;
COMMENT ON FUNCTION shop.notify_counts(uuid) IS 'จำนวนเรื่องที่เกิดกับร้านใน 30 วัน แยกตามเรื่อง (0060) · ใช้ในหน้า การแจ้งเตือน';

REVOKE ALL ON FUNCTION shop.notify_wants(uuid, uuid, text, text, text), shop.mail_to(uuid, text), shop.notify_counts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.notify_event(text) TO chounngang_app, chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION shop.notify_counts(uuid) TO chounngang_app;
GRANT EXECUTE ON FUNCTION shop.mail_to(uuid, text), shop.notify_wants(uuid, uuid, text, text, text) TO chounngang_worker, chounngang_admin;

COMMIT;
