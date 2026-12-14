-- 0024 ทริปและกิจกรรม (ดำน้ำตื้น ดำน้ำลึก เที่ยวเกาะ ตกปลา ตกหมึก เที่ยวบนบก) · เขียนเอง (เหมือน 0013–0015, 0017, 0020)
-- ผู้ขาย: ร้านใน shop.shops (ตอนนี้คือร้านเช่ารถ บริษัททัวร์จะเป็นร้านอีกประเภทในภายหลัง ใช้ตารางเดียวกันนี้)
-- ลูกค้าจองก่อน จ่ายที่ผู้จัดในวันเดินทาง (ยังไม่มีการรับเงินออนไลน์: docs/FINANCE-PLAN.md) · แสดง PIN ตอนขึ้นเรือ
-- 1) tour.trips: ทริปของร้าน ทีมงานตรวจก่อนขึ้นเว็บ pending → published / rejected (หลังบ้าน) · ร้านพักขาย (paused) หรือถอน (withdrawn) เองได้
--    ร้านแก้เนื้อหาของทริปที่ผ่านแล้ว (ชื่อ คำอธิบาย กำหนดการ รูป ...) ทริปกลับไปรอตรวจ (trigger tour.guard_trip)
-- 2) tour.departures: รอบออกเดินทาง (เวลา วันในสัปดาห์ ป้าย เช่น "เรือใหญ่") ที่นั่งต่อรอบตามทริป หรือกำหนดเองต่อรอบ
-- 3) tour.departure_days: ที่นั่งที่จองไปแล้วของรอบในวันหนึ่ง และการปิดรอบ (คลื่นลมแรง) · แถวเกิดเมื่อมีคนจองหรือร้านปิดรอบ
-- 4) tour.bookings: การจองทริป แยกจากการจองรถ (booking.bookings) · bike_booking_id = จองพร้อมการจองรถครั้งไหน
-- 5) core.users.email_trip_ideas: แนะนำทริปในอีเมลเตือนก่อนวันรับรถ (ปิดได้ในบัญชี)
-- เงินเป็นสตางค์ (bigint) เหมือนตารางอื่น

CREATE SCHEMA IF NOT EXISTS tour;
GRANT USAGE ON SCHEMA tour TO chounngang_app, chounngang_worker, chounngang_admin;

-- 1) ทริป
CREATE TABLE tour.trips (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  city_id uuid NOT NULL REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  category text NOT NULL CHECK (category IN ('snorkel', 'dive', 'island', 'fishing', 'land')),
  title_th text NOT NULL CHECK (length(btrim(title_th)) BETWEEN 5 AND 120),
  title_en text CHECK (length(btrim(title_en)) BETWEEN 5 AND 120),
  summary_th text CHECK (length(summary_th) <= 600),
  summary_en text CHECK (length(summary_en) <= 600),
  itinerary jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(itinerary) = 'array' AND jsonb_array_length(itinerary) <= 15),
  includes_th text CHECK (length(includes_th) <= 500),
  includes_en text CHECK (length(includes_en) <= 500),
  excludes_th text CHECK (length(excludes_th) <= 500),
  excludes_en text CHECK (length(excludes_en) <= 500),
  pricing text NOT NULL DEFAULT 'person' CHECK (pricing IN ('person', 'group')),
  adult_price bigint NOT NULL CHECK (adult_price > 0 AND adult_price <= 10000000),
  child_price bigint CHECK (child_price >= 0 AND child_price <= 10000000),
  child_min_age smallint CHECK (child_min_age BETWEEN 0 AND 17),
  child_max_age smallint CHECK (child_max_age BETWEEN 0 AND 17),
  min_age smallint CHECK (min_age BETWEEN 0 AND 99),
  group_max smallint CHECK (group_max BETWEEN 1 AND 60),
  seats smallint NOT NULL CHECK (seats BETWEEN 1 AND 200),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 30 AND 1440),
  meeting_point_th text NOT NULL CHECK (length(btrim(meeting_point_th)) BETWEEN 3 AND 300),
  meeting_point_en text CHECK (length(meeting_point_en) <= 300),
  pickup boolean NOT NULL DEFAULT false,
  pickup_note_th text CHECK (length(pickup_note_th) <= 200),
  pickup_note_en text CHECK (length(pickup_note_en) <= 200),
  cancel_hours smallint NOT NULL DEFAULT 24 CHECK (cancel_hours BETWEEN 0 AND 168),
  photos jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(photos) = 'array' AND jsonb_array_length(photos) <= 6),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected', 'paused', 'withdrawn')),
  review_note text CHECK (length(review_note) <= 1000),
  reviewed_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (city_id, slug),
  UNIQUE (id, shop_id),   -- ให้รอบและการจองอ้าง (ทริป, ร้าน) คู่กัน
  CONSTRAINT trips_child CHECK (child_price IS NULL OR (pricing = 'person' AND child_min_age IS NOT NULL AND child_max_age IS NOT NULL AND child_min_age <= child_max_age)),
  CONSTRAINT trips_group CHECK ((pricing = 'group') = (group_max IS NOT NULL)),
  CONSTRAINT trips_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL),
  CONSTRAINT trips_reviewed CHECK (status NOT IN ('published', 'rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
COMMENT ON TABLE tour.trips IS 'ทริปและกิจกรรมที่ร้านขาย ขึ้นในคู่มือจุดหมาย หน้าร้าน และหน้าจองรถเมื่อทีมงานผ่าน · ลูกค้าจ่ายที่ผู้จัดวันเดินทาง';
COMMENT ON COLUMN tour.trips.slug IS 'ส่วนของลิงก์ทริป (#/tours/<slug>) ตามชื่ออังกฤษ ไม่ซ้ำในจุดหมายเดียวกัน';
COMMENT ON COLUMN tour.trips.category IS 'snorkel ดำน้ำตื้น, dive ดำน้ำลึก, island เที่ยวเกาะ/เรือ, fishing ตกปลา ตกหมึก, land เที่ยวบนบก จุดชมวิว (TOUR_CATEGORIES ใน src/data/tours.js)';
COMMENT ON COLUMN tour.trips.itinerary IS 'กำหนดการ [{ "time": "09:00", "th": "...", "en": "..." }] ไม่เกิน 15 ข้อ';
COMMENT ON COLUMN tour.trips.pricing IS 'person: ราคาต่อคน (ผู้ใหญ่ เด็ก) · group: เหมาทั้งกลุ่ม/ลำ ราคา adult_price ต่อกลุ่ม ไม่เกิน group_max คน';
COMMENT ON COLUMN tour.trips.adult_price IS 'ราคาต่อผู้ใหญ่ หรือต่อกลุ่มเมื่อ pricing = group (สตางค์)';
COMMENT ON COLUMN tour.trips.child_price IS 'ราคาต่อเด็กอายุ child_min_age–child_max_age (สตางค์) · Null = ไม่มีราคาเด็ก';
COMMENT ON COLUMN tour.trips.min_age IS 'อายุต่ำสุดที่ไปได้ (ดำน้ำลึก 10 ปี) · Null = ไม่จำกัด';
COMMENT ON COLUMN tour.trips.seats IS 'ที่นั่งต่อรอบ (pricing = person) หรือจำนวนกลุ่ม/ลำต่อรอบ (pricing = group) · รอบกำหนดเองได้ที่ tour.departures.seats';
COMMENT ON COLUMN tour.trips.pickup IS 'รับจากที่พักได้ (ลูกค้ากรอกชื่อที่พักตอนจอง) · pickup_note = รับพื้นที่ไหน';
COMMENT ON COLUMN tour.trips.cancel_hours IS 'ยกเลิกฟรีก่อนออกเดินทางกี่ชั่วโมง · หลังจากนั้นยกเลิกในเว็บไม่ได้ ติดต่อผู้จัด (ยังไม่มีค่าธรรมเนียม เพราะจ่ายวันเดินทาง)';
COMMENT ON COLUMN tour.trips.photos IS 'รูปของทริป: storage key เรียงตามที่ร้านจัด ไม่เกิน 6 รูป (server/lib/storage.js)';
COMMENT ON COLUMN tour.trips.status IS 'pending รอทีมงานตรวจ, published ขึ้นเว็บ, rejected ไม่ผ่าน (review_note), paused ร้านพักขาย, withdrawn ร้านถอน';
CREATE INDEX trips_city_idx ON tour.trips (city_id, status) WHERE archived_at IS NULL;
CREATE INDEX trips_shop_idx ON tour.trips (shop_id, created_at);
CREATE INDEX trips_waiting_idx ON tour.trips (created_at) WHERE status = 'pending';
CREATE TRIGGER trips_touch BEFORE UPDATE ON tour.trips FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ร้านเปลี่ยนสถานะเองได้แค่ พักขาย กลับมาขาย (ที่เคยผ่านแล้ว) และถอน · แก้เนื้อหาทริปที่ผ่านแล้ว = กลับไปรอตรวจ
-- (หลังบ้าน chounngang_admin และงานเบื้องหลังไม่ผ่านกฎนี้)
CREATE FUNCTION tour.guard_trip() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('chounngang_admin', 'chounngang_worker', 'postgres') THEN RETURN NEW; END IF;
  IF (NEW.title_th, NEW.title_en, NEW.summary_th, NEW.summary_en, NEW.itinerary, NEW.includes_th, NEW.includes_en, NEW.excludes_th, NEW.excludes_en,
      NEW.category, NEW.meeting_point_th, NEW.meeting_point_en, NEW.photos, NEW.min_age)
     IS DISTINCT FROM
     (OLD.title_th, OLD.title_en, OLD.summary_th, OLD.summary_en, OLD.itinerary, OLD.includes_th, OLD.includes_en, OLD.excludes_th, OLD.excludes_en,
      OLD.category, OLD.meeting_point_th, OLD.meeting_point_en, OLD.photos, OLD.min_age)
     AND OLD.status IN ('published', 'paused', 'rejected') AND NEW.status <> 'withdrawn' THEN
    NEW.status := 'pending';
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'published' AND NEW.status IN ('paused', 'withdrawn'))
    OR (OLD.status = 'paused' AND NEW.status = 'published' AND OLD.reviewed_at IS NOT NULL)
    OR (OLD.status = 'paused' AND NEW.status = 'withdrawn')
    OR (OLD.status IN ('pending', 'rejected') AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'bad_status' USING ERRCODE = 'P0001', HINT = 'bad_status', DETAIL = OLD.status || ' -> ' || NEW.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trips_guard BEFORE UPDATE ON tour.trips FOR EACH ROW EXECUTE FUNCTION tour.guard_trip();

-- 2) รอบออกเดินทาง
CREATE TABLE tour.departures (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  trip_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  start_time time NOT NULL,
  end_time time,
  weekdays smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}' CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  label_th text CHECK (length(label_th) <= 60),
  label_en text CHECK (length(label_en) <= 60),
  seats smallint CHECK (seats BETWEEN 1 AND 200),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (trip_id, shop_id) REFERENCES tour.trips (id, shop_id) ON DELETE RESTRICT,
  UNIQUE (id, trip_id)
);
COMMENT ON TABLE tour.departures IS 'รอบออกเดินทางของทริป · archived_at = เลิกใช้รอบนี้ (การจองเดิมยังอยู่)';
COMMENT ON COLUMN tour.departures.weekdays IS 'วันที่มีรอบนี้ 0 = อาทิตย์ ... 6 = เสาร์';
COMMENT ON COLUMN tour.departures.end_time IS 'เวลากลับโดยประมาณ · Null = ไม่แน่นอน (เหมาลำ)';
COMMENT ON COLUMN tour.departures.label_th IS 'ป้ายสั้นๆ ของรอบ เช่น "เรือใหญ่" "เรือเร็ว"';
COMMENT ON COLUMN tour.departures.seats IS 'ที่นั่งของรอบนี้ · Null = ใช้ tour.trips.seats';
CREATE INDEX departures_trip_idx ON tour.departures (trip_id) WHERE archived_at IS NULL;
CREATE TRIGGER departures_touch BEFORE UPDATE ON tour.departures FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- 3) ที่นั่งของรอบในแต่ละวัน
CREATE TABLE tour.departure_days (
  departure_id uuid NOT NULL REFERENCES tour.departures (id) ON DELETE RESTRICT,
  day date NOT NULL,
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  seats_sold integer NOT NULL DEFAULT 0 CHECK (seats_sold >= 0),
  closed_at timestamptz,
  close_reason text CHECK (length(close_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (departure_id, day)
);
COMMENT ON TABLE tour.departure_days IS 'ที่นั่งที่จองแล้วของรอบในวันหนึ่ง (seats_sold เปลี่ยนผ่าน tour.take_seats / tour.release_seats เท่านั้น) และการปิดรอบ';
COMMENT ON COLUMN tour.departure_days.closed_at IS 'ร้านปิดรอบนี้ (เช่น คลื่นลมแรง) การจองของรอบถูกยกเลิกพร้อมแจ้งลูกค้า';
CREATE TRIGGER departure_days_touch BEFORE UPDATE ON tour.departure_days FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- 4) การจองทริป
CREATE TABLE tour.bookings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  ref_no text NOT NULL UNIQUE CHECK (ref_no ~ '^\d{4}\.\d{3}\.\d{3}$'),
  pin_hash text NOT NULL CHECK (length(pin_hash) <= 100),
  trip_id uuid NOT NULL,
  departure_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  bike_booking_id uuid REFERENCES booking.bookings (id) ON DELETE SET NULL,
  day date NOT NULL,
  start_at timestamptz NOT NULL,
  adults smallint NOT NULL CHECK (adults BETWEEN 0 AND 60),
  children smallint NOT NULL DEFAULT 0 CHECK (children BETWEEN 0 AND 60),
  units smallint NOT NULL CHECK (units BETWEEN 1 AND 60),
  adult_price bigint NOT NULL CHECK (adult_price >= 0),
  child_price bigint CHECK (child_price >= 0),
  total_amount bigint NOT NULL CHECK (total_amount >= 0),
  currency char(3) NOT NULL DEFAULT 'THB',
  first_name text NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 100),
  last_name text NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 100),
  email text NOT NULL CHECK (length(email) <= 254),
  phone text NOT NULL CHECK (length(phone) BETWEEN 6 AND 30),
  country_code char(2) CHECK (country_code ~ '^[A-Z]{2}$'),
  pickup_address text CHECK (length(pickup_address) <= 300),
  note text CHECK (length(note) <= 500),
  free_cancel_until timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'attended', 'cancelled', 'no_show')),
  cancelled_at timestamptz,
  cancelled_by text CHECK (cancelled_by IN ('guest', 'shop', 'platform')),
  cancel_reason text CHECK (length(cancel_reason) <= 500),
  attended_at timestamptz,
  no_show_at timestamptz,
  reminded_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (trip_id, shop_id) REFERENCES tour.trips (id, shop_id) ON DELETE RESTRICT,
  FOREIGN KEY (departure_id, trip_id) REFERENCES tour.departures (id, trip_id) ON DELETE RESTRICT,
  CONSTRAINT tour_bookings_people CHECK (adults + children >= 1),
  CONSTRAINT tour_bookings_cancel CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
COMMENT ON TABLE tour.bookings IS 'การจองทริป 1 รอบ 1 วัน · จ่ายที่ผู้จัดวันเดินทาง · ลูกค้าแจ้ง PIN ตอนขึ้นเรือ (เก็บแบบ hash)';
COMMENT ON COLUMN tour.bookings.ref_no IS 'เลขการจอง รูปแบบเดียวกับการจองรถ (สุ่ม 10 หลัก ชนกันได้ยากมาก · ชนกันในตารางนี้ API สุ่มใหม่)';
COMMENT ON COLUMN tour.bookings.bike_booking_id IS 'จองพร้อมการจองรถครั้งนี้ (หน้าจองรถ) · Null = จองทริปอย่างเดียว';
COMMENT ON COLUMN tour.bookings.units IS 'ที่นั่งที่ใช้: ผู้ใหญ่ + เด็ก (ราคาต่อคน) หรือ 1 กลุ่ม/ลำ (เหมา)';
COMMENT ON COLUMN tour.bookings.adult_price IS 'ราคาต่อผู้ใหญ่ (หรือต่อกลุ่ม) ตอนจอง (สตางค์)';
COMMENT ON COLUMN tour.bookings.total_amount IS 'ยอดที่ลูกค้าจ่ายผู้จัดในวันเดินทาง (สตางค์)';
COMMENT ON COLUMN tour.bookings.free_cancel_until IS 'ยกเลิกในเว็บได้ถึงเวลานี้ (start_at - tour.trips.cancel_hours ตอนจอง)';
CREATE INDEX tour_bookings_customer_idx ON tour.bookings (customer_id, start_at);
CREATE INDEX tour_bookings_shop_day_idx ON tour.bookings (shop_id, day);
CREATE INDEX tour_bookings_departure_idx ON tour.bookings (departure_id, day) WHERE status = 'confirmed';
CREATE INDEX tour_bookings_bike_idx ON tour.bookings (bike_booking_id) WHERE bike_booking_id IS NOT NULL;
CREATE TRIGGER tour_bookings_touch BEFORE UPDATE ON tour.bookings FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- ที่นั่ง: จองได้เมื่อรอบยังเปิดและยังมีที่ หรือไม่ได้ทั้งการจอง (sold_out / closed) ----------
CREATE FUNCTION tour.take_seats(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; cap int; n int;
BEGIN
  SELECT tb.id, tb.customer_id, tb.departure_id, tb.day, tb.units, tb.shop_id, tb.status, (tb.xmin = pg_current_xact_id()::xid) AS fresh,
         coalesce(d.seats, t.seats) AS cap, t.status AS trip_status, d.archived_at AS gone, d.weekdays
    INTO b FROM tour.bookings tb JOIN tour.departures d ON d.id = tb.departure_id JOIN tour.trips t ON t.id = tb.trip_id
   WHERE tb.id = p_booking;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM app.user_id() OR NOT b.fresh OR b.status <> 'confirmed' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF b.trip_status <> 'published' OR b.gone IS NOT NULL OR NOT (extract(dow FROM b.day)::smallint = ANY (b.weekdays)) THEN
    RAISE EXCEPTION 'no_departure' USING ERRCODE = 'P0001', HINT = 'no_departure';
  END IF;
  INSERT INTO tour.departure_days (departure_id, day, shop_id) VALUES (b.departure_id, b.day, b.shop_id) ON CONFLICT DO NOTHING;
  UPDATE tour.departure_days SET seats_sold = seats_sold + b.units
   WHERE departure_id = b.departure_id AND day = b.day AND closed_at IS NULL AND seats_sold + b.units <= b.cap;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    IF EXISTS (SELECT 1 FROM tour.departure_days WHERE departure_id = b.departure_id AND day = b.day AND closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'closed' USING ERRCODE = 'P0001', HINT = 'departure_closed';
    END IF;
    RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', HINT = 'sold_out';
  END IF;
END $$;

-- คืนที่นั่งเมื่อการจองถูกยกเลิก (ในรายการเดียวกับที่เปลี่ยนสถานะ): ลูกค้าเจ้าของการจอง หรือคนของร้าน
CREATE FUNCTION tour.release_seats(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, customer_id, shop_id, departure_id, day, units, status INTO b FROM tour.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF b.status <> 'cancelled' THEN RAISE EXCEPTION 'not_cancelled' USING ERRCODE = '22023'; END IF;
  UPDATE tour.departure_days SET seats_sold = greatest(0, seats_sold - b.units) WHERE departure_id = b.departure_id AND day = b.day;
END $$;

-- อีเมลถึงร้าน (อีเมลร้าน เจ้าของ ผู้จัดการ) โดยไม่เปิดเผยที่อยู่ให้ลูกค้าที่เรียก (เหมือน booking.queue_shop_mail ใน 0006)
CREATE FUNCTION tour.queue_shop_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS int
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
  FROM (
    SELECT lower(s.email::text) AS email FROM shop.shops s WHERE s.id = b.shop_id AND s.email IS NOT NULL
    UNION
    SELECT lower(u.email::text) FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
    WHERE m.shop_id = b.shop_id AND m.archived_at IS NULL AND m.role IN ('owner', 'manager') AND u.email IS NOT NULL AND u.archived_at IS NULL
  ) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ภาษาอีเมลของลูกค้า (users เป็นข้อมูลส่วนตัวใต้ RLS: ร้านที่ปิดรอบอ่านไม่ได้)
CREATE FUNCTION tour.customer_language(p_booking uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT u.language FROM tour.bookings b JOIN core.users u ON u.id = b.customer_id
   WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) $$;

-- กระดิ่งของลูกค้าเมื่อร้านทำอะไรกับการจองทริป (ปิดรอบ บันทึกว่าไม่มา) · เฉพาะการจองของร้านตัวเอง ลิงก์ตั้งที่นี่ (เหมือน core.notify_customer ใน 0007)
CREATE FUNCTION tour.notify_customer(p_booking uuid, p_title text, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, customer_id, ref_no INTO b FROM tour.bookings WHERE id = p_booking AND shop_id = app.shop_id() AND app.is_member();
  IF b.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO core.notifications (user_id, kind, title, body, link, created_by)
  VALUES (b.customer_id, 'booking', left(p_title, 200), left(p_body, 1000), '#/tours/booking/' || b.ref_no, app.user_id());
END $$;

REVOKE ALL ON FUNCTION tour.take_seats(uuid), tour.release_seats(uuid), tour.queue_shop_mail(uuid, text, jsonb), tour.customer_language(uuid), tour.notify_customer(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tour.take_seats(uuid), tour.release_seats(uuid), tour.queue_shop_mail(uuid, text, jsonb), tour.customer_language(uuid), tour.notify_customer(uuid, text, text) TO chounngang_app;

-- ---------- สิทธิ์: API ของลูกค้าและร้าน (chounngang_app) ----------
ALTER TABLE tour.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE tour.departures ENABLE ROW LEVEL SECURITY;
ALTER TABLE tour.departure_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE tour.bookings ENABLE ROW LEVEL SECURITY;

-- ทริป: ทุกคนเห็นที่ขึ้นเว็บแล้ว (ของร้านที่เปิดอยู่) · ร้านเห็นของตัวเองทุกสถานะ เพิ่มได้ (รอตรวจ) แก้ได้
GRANT SELECT, INSERT ON tour.trips TO chounngang_app;
GRANT UPDATE (category, title_th, title_en, summary_th, summary_en, itinerary, includes_th, includes_en, excludes_th, excludes_en,
              pricing, adult_price, child_price, child_min_age, child_max_age, min_age, group_max, seats, duration_minutes,
              meeting_point_th, meeting_point_en, pickup, pickup_note_th, pickup_note_en, cancel_hours, photos, status,
              updated_by, updated_at, row_version) ON tour.trips TO chounngang_app;
CREATE POLICY trips_public_read ON tour.trips FOR SELECT TO chounngang_app
  USING (status = 'published' AND archived_at IS NULL AND EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = shop_id AND s.status = 'active'));
CREATE POLICY trips_shop_read ON tour.trips FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY trips_shop_insert ON tour.trips FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status = 'pending'
              AND review_note IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL
              AND city_id = (SELECT s.city_id FROM shop.shops s WHERE s.id = app.shop_id()));
CREATE POLICY trips_shop_update ON tour.trips FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status <> 'withdrawn')
  WITH CHECK (shop_id = app.shop_id());

-- รอบ: ทุกคนเห็นรอบของทริปที่ขึ้นเว็บ · ร้านจัดการรอบของตัวเอง
GRANT SELECT, INSERT ON tour.departures TO chounngang_app;
GRANT UPDATE (start_time, end_time, weekdays, label_th, label_en, seats, archived_at, updated_by, updated_at, row_version) ON tour.departures TO chounngang_app;
CREATE POLICY departures_public_read ON tour.departures FOR SELECT TO chounngang_app
  USING (archived_at IS NULL AND EXISTS (SELECT 1 FROM tour.trips t WHERE t.id = trip_id));   -- ทริปที่ผู้ใช้เห็นได้ (policy ของ trips)
CREATE POLICY departures_shop_read ON tour.departures FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY departures_shop_write ON tour.departures FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));
CREATE POLICY departures_shop_update ON tour.departures FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')) WITH CHECK (shop_id = app.shop_id());

-- ที่นั่งรายวัน: ทุกคนเห็นจำนวนที่จองแล้วและรอบที่ปิด · ร้านปิด/เปิดรอบของตัวเอง (seats_sold เปลี่ยนผ่านฟังก์ชันเท่านั้น)
GRANT SELECT, INSERT ON tour.departure_days TO chounngang_app;
GRANT UPDATE (closed_at, close_reason, updated_by, updated_at, row_version) ON tour.departure_days TO chounngang_app;
CREATE POLICY departure_days_read ON tour.departure_days FOR SELECT TO chounngang_app USING (true);
CREATE POLICY departure_days_shop_insert ON tour.departure_days FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND seats_sold = 0
              AND shop_id = (SELECT d.shop_id FROM tour.departures d WHERE d.id = departure_id));
CREATE POLICY departure_days_shop_update ON tour.departure_days FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member()) WITH CHECK (shop_id = app.shop_id());

-- การจอง: ลูกค้าเห็นและยกเลิกของตัวเอง · คนของร้านเห็นการจองของร้าน ตรวจ PIN บันทึกว่ามา/ไม่มา และยกเลิกเมื่อปิดรอบ
GRANT SELECT, INSERT ON tour.bookings TO chounngang_app;
GRANT UPDATE (status, cancelled_at, cancelled_by, cancel_reason, attended_at, no_show_at, updated_by, updated_at, row_version) ON tour.bookings TO chounngang_app;
CREATE POLICY tour_bookings_own_read ON tour.bookings FOR SELECT TO chounngang_app USING (customer_id = app.user_id());
CREATE POLICY tour_bookings_own_insert ON tour.bookings FOR INSERT TO chounngang_app
  WITH CHECK (customer_id = app.user_id() AND status = 'confirmed'
              AND (bike_booking_id IS NULL OR EXISTS (SELECT 1 FROM booking.bookings bb WHERE bb.id = bike_booking_id AND bb.customer_id = app.user_id())));
CREATE POLICY tour_bookings_own_cancel ON tour.bookings FOR UPDATE TO chounngang_app
  USING (customer_id = app.user_id() AND status = 'confirmed') WITH CHECK (customer_id = app.user_id() AND status = 'cancelled' AND cancelled_by = 'guest');
CREATE POLICY tour_bookings_shop_read ON tour.bookings FOR SELECT TO chounngang_app USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY tour_bookings_shop_update ON tour.bookings FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND status = 'confirmed')
  WITH CHECK (shop_id = app.shop_id() AND (status IN ('attended', 'no_show') OR (status = 'cancelled' AND cancelled_by = 'shop')));

-- งานเบื้องหลัง (chounngang_worker, BYPASSRLS): อีเมลเตือนและแนะนำทริป
GRANT SELECT ON tour.trips, tour.departures, tour.departure_days, tour.bookings TO chounngang_worker;
GRANT UPDATE (reminded_at) ON tour.bookings TO chounngang_worker;

-- ---------- หลังบ้าน (chounngang_admin, BYPASSRLS): อ่านทุกร้าน ตรวจทริป (แก้ได้แค่คอลัมน์ผลการตรวจ) ----------
GRANT SELECT ON tour.trips, tour.departures, tour.departure_days, tour.bookings TO chounngang_admin;
GRANT UPDATE (status, review_note, reviewed_by, reviewed_at, updated_by, updated_at, row_version) ON tour.trips TO chounngang_admin;

-- ---------- 5) แนะนำทริปในอีเมลเตือนก่อนวันรับรถ ----------
ALTER TABLE core.users ADD COLUMN email_trip_ideas boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN core.users.email_trip_ideas IS 'แนะนำทริปในจุดหมายที่เช่ารถ ในอีเมลเตือนก่อนวันรับรถ · ปิดได้ในบัญชี · Default: true';   -- chounngang_app แก้ core.users ของตัวเองได้อยู่แล้ว (0001)
