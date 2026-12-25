-- 0087 ตามร้านที่ลืมกดคืนรถ (KickRent ข้อ 4.7 · server/lib/late-return.js)
--   เลยเวลาคืน 1 วัน: เตือนร้านครั้งเดียวต่อกำหนดคืนหนึ่งครั้ง · เลย 3 วัน: ขึ้นรายการในหลังบ้าน · ทีมงานกดคืนรถแทนได้ทันทีที่เลยเวลาคืน
--   ระบบไม่เปลี่ยนสถานะการจองเอง คนกดเท่านั้น
--   เพิ่มของใหม่อย่างเดียว: ช่องเดิมของการจองและบันทึกส่งมอบมีความหมายเดิม (ตัวเลขตอนรับคืนว่าง = ไม่มีใครบันทึก)
--   ไม่เก็บในตารางการจอง เพราะทุกช่องของการจองถูกส่งให้เว็บร้านและเว็บลูกค้า (bookingDetail)
--   (0085 และ 0086 กันไว้ให้ระบบคิดค่าจอง)

-- ---------- เตือนร้านแล้วของกำหนดคืนไหน ----------
CREATE TABLE booking.return_reminders (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  due_at timestamptz NOT NULL,
  reminded_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (booking_id, due_at)
);
COMMENT ON TABLE booking.return_reminders IS 'เตือนร้านที่ลืมกดคืนรถ (0087) · หนึ่งแถวต่อกำหนดคืนหนึ่งครั้ง: วันคืนเปลี่ยน (เช่าต่อ) = กำหนดใหม่ เตือนได้อีกครั้ง';
COMMENT ON COLUMN booking.return_reminders.booking_id IS 'การจองที่เลยเวลาคืน';
COMMENT ON COLUMN booking.return_reminders.due_at IS 'กำหนดคืนที่เตือนถึง (bookings.return_at ตอนนั้น)';
COMMENT ON COLUMN booking.return_reminders.reminded_at IS 'เตือนร้านเมื่อ · Null = เลยกำหนดก่อนเปิดใช้ระบบนี้ จึงไม่เตือน';
CREATE TRIGGER return_reminders_touch BEFORE UPDATE ON booking.return_reminders FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.return_reminders ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy ให้ chounngang_app: งานเบื้องหลังเขียน หลังบ้านอ่าน
GRANT SELECT, INSERT ON booking.return_reminders TO chounngang_worker;
GRANT SELECT ON booking.return_reminders TO chounngang_admin;

-- การจองที่เลยกำหนดคืนไปแล้วตอนเปิดใช้: ไม่เตือน เพื่อไม่ให้คำเตือนของเก่าออกไปพร้อมกัน (รายการของทีมงานยังแสดง)
INSERT INTO booking.return_reminders (booking_id, due_at)
SELECT id, return_at FROM booking.bookings WHERE status IN ('confirmed', 'picked_up') AND return_at <= now();

-- ---------- ทีมงานกดคืนรถแทนร้าน ----------
CREATE TABLE booking.team_returns (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL UNIQUE REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  due_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  archived_at timestamptz,
  created_by uuid NOT NULL DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT team_returns_after_due CHECK (created_at >= due_at)
);
COMMENT ON TABLE booking.team_returns IS 'การคืนรถที่ทีมงานกดแทนร้าน (0087) · มีแถว = ทีมงานกด ไม่มีแถว = ร้านกดเอง · เกณฑ์ป้ายร้าน (ข้อ 7.1) นับทุกแถวเป็นการคืนรถช้าของร้าน';
COMMENT ON COLUMN booking.team_returns.shop_id IS 'ร้านของการจอง';
COMMENT ON COLUMN booking.team_returns.booking_id IS 'การจองที่กดคืนรถแทน';
COMMENT ON COLUMN booking.team_returns.due_at IS 'กำหนดคืน (bookings.return_at) ตอนที่กด';
COMMENT ON COLUMN booking.team_returns.reason IS 'เหตุผล 5–300 ตัวอักษร ร้านเห็น ลูกค้าไม่เห็น เช่น โทรยืนยันกับร้านแล้ว';
COMMENT ON COLUMN booking.team_returns.created_by IS 'ทีมงานที่กด (ร้านเห็นแค่ว่าเป็นทีมงาน)';
COMMENT ON COLUMN booking.team_returns.created_at IS 'กดเมื่อ (เวลาเดียวกับ bookings.returned_at)';
CREATE INDEX team_returns_by_shop ON booking.team_returns (shop_id, created_at DESC);
CREATE TRIGGER team_returns_touch BEFORE UPDATE ON booking.team_returns FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.team_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY team_returns_shop_member ON booking.team_returns FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
GRANT SELECT (id, shop_id, booking_id, due_at, reason, archived_at, created_at) ON booking.team_returns TO chounngang_app;
GRANT SELECT, INSERT ON booking.team_returns TO chounngang_admin;
GRANT SELECT ON booking.team_returns TO chounngang_worker;
GRANT UPDATE (returned_at) ON booking.bookings TO chounngang_admin;

-- ---------- ปิดบันทึกส่งมอบโดยไม่มีตัวเลขตอนรับคืน ----------
ALTER TABLE booking.booking_handovers ADD COLUMN closed_at timestamptz,
  ADD CONSTRAINT booking_handovers_closed_without_return CHECK (closed_at IS NULL OR in_at IS NULL);
ALTER TABLE booking.handover_bikes ADD COLUMN closed_at timestamptz,
  ADD CONSTRAINT handover_bikes_closed_without_return CHECK (closed_at IS NULL OR in_fuel IS NULL);
COMMENT ON COLUMN booking.booking_handovers.closed_at IS 'ทีมงานกดคืนรถแทนเมื่อ (0087): จบแล้วโดยไม่มีบันทึกตอนรับคืน ค่าใช้จ่ายและมัดจำที่คืนจึงว่าง · Null = ยังไม่จบ หรือร้านรับคืนเอง (in_at)';
COMMENT ON COLUMN booking.handover_bikes.closed_at IS 'ทีมงานกดคืนรถแทนเมื่อ (0087): รถคันนี้ไม่ได้ออกเช่าแล้ว แม้ไม่มีเลขไมล์และน้ำมันตอนรับคืน · Null = ยังออกเช่าอยู่ หรือร้านรับคืนเอง (in_fuel)';
GRANT UPDATE (closed_at, updated_by, updated_at, row_version) ON booking.booking_handovers, booking.handover_bikes TO chounngang_admin;
-- รถคันหนึ่งออกเช่าได้ครั้งละการจองเดียว: เหมือน 0054 ยกเว้นคันที่ปิดแล้ว
DROP INDEX booking.handover_bikes_bike_out;
CREATE UNIQUE INDEX handover_bikes_bike_out ON booking.handover_bikes (bike_id)
  WHERE in_fuel IS NULL AND closed_at IS NULL AND bike_id IS NOT NULL AND archived_at IS NULL;

-- ---------- การแจ้งเตือนของร้าน: เรื่องใหม่ return_overdue ----------
ALTER TABLE shop.notify_prefs DROP CONSTRAINT notify_prefs_event_check;
ALTER TABLE shop.notify_prefs ADD CONSTRAINT notify_prefs_event_check
  CHECK (event IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking', 'tax_invoice', 'return_overdue',
                   'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice'));

-- เหมือน 0082 บวกเรื่อง return_overdue
CREATE OR REPLACE FUNCTION shop.notify_event(p_mail text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_mail
    WHEN 'email.shop_booking_new' THEN 'booking_new'
    WHEN 'email.shop_booking_cancelled' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_dates_changed' THEN 'booking_dates'
    WHEN 'email.shop_booking_addons_added' THEN 'booking_addons'
    WHEN 'email.shop_overbooking' THEN 'overbooking'
    WHEN 'email.shop_tax_invoice' THEN 'tax_invoice'
    WHEN 'email.shop_return_overdue' THEN 'return_overdue'
    WHEN 'email.shop_returned_by_team' THEN 'return_overdue'
    WHEN 'email.shop_tour_booked' THEN 'tour_booked'
    WHEN 'email.shop_tour_cancelled' THEN 'tour_cancelled'
    WHEN 'email.shop_bike_papers' THEN 'bike_papers'
    WHEN 'email.shop_change_approved' THEN 'change_result'
    WHEN 'email.shop_change_rejected' THEN 'change_result' END
$$;

CREATE OR REPLACE FUNCTION shop.notify_team(p_shop uuid, p_kind text, p_title text, p_body text, p_link text, p_managers boolean DEFAULT false, p_event text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_n integer := 0; v_more integer; v_had uuid[] := '{}';
BEGIN
  IF p_kind NOT IN ('booking', 'message', 'review', 'question', 'pms', 'system') THEN
    RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023';
  END IF;
  IF p_event IS NOT NULL AND p_event NOT IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking', 'tax_invoice', 'return_overdue',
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
