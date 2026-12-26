-- 0099 เช่าต่อ: วันต่อฟรี (KickRent รอบ 1 ชุดที่ 5 PR แรก · สเปกข้อ 3.1)
--   booking.extensions  คำขอเช่าต่อ พร้อมวันคืนเดิม วันคืนใหม่ จำนวนวัน และค่าเช่าส่วนต่อที่คิดตอนขอ ร้านยืนยันแล้วได้ตามนั้น · รอร้านได้การจองละ 1 คำขอ
--   ระหว่างรอไม่กันรถ · ร้านยืนยันแล้วจึงตัดรถ และวันคืนรถ (bookings.return_at) เปลี่ยนทันที
--   ที่ไม่ขยับเมื่อต่อ: rental_days, ทุกช่องเงินของการจอง, ค่าคอม, ค่าจอง · วันที่ต่อฟรีได้จึงนับจาก rental_days ได้เสมอ (จำนวนวันที่จอง ณ ตอนรับรถ)
--   จบได้ทางเดียวต่อคำขอ ทุกทางล็อกแถวการจองก่อน แล้วค่อยล็อกปฏิทินรถ (ลำดับเดียวกับ booking.lock_these):
--     accepted   ร้านยืนยัน รถว่างครบทุกคันทุกวัน
--     sold_out   ร้านกดยืนยัน แต่รถไม่พอแล้ว
--     declined   ร้านไม่รับ
--     withdrawn  ลูกค้าถอน
--     expired    ถึงเวลาคืนเดิมโดยร้านไม่ตอบ (booking.expire_due ก่อนทุกคำขอ เหมือนการกันรถ)
--     closed     ร้านหรือทีมงานกดคืนรถไปก่อน

BEGIN;

-- ---------- เพดานวันต่อฟรี เก็บกับการจองตอนจอง ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking.extend_open', 'booking', 'เปิดให้ขอเช่าต่อ', 'ปิดแล้วลูกค้าส่งคำขอใหม่ไม่ได้ คำขอที่รอร้านอยู่ยังตอบได้ และวันที่ต่อไปแล้วยังอยู่ครบ', 'boolean', 'true', 'true', NULL, NULL, NULL, 16),
  ('booking.extend_free_times', 'booking', 'เพดานวันเช่าต่อฟรี', 'ต่อโดยไม่เสียค่าจองเพิ่มได้รวมทุกครั้งไม่เกินจำนวนวันที่จองคูณเท่านี้ ใส่ทศนิยมได้ ได้ไม่เต็มวันปัดลง · 0 = ไม่มีวันต่อฟรี · ใช้กับการจองใหม่ การจองที่ทำไปแล้วใช้เพดานเดิม', 'number', '1', '1', 0, 10, 'เท่า', 17);

ALTER TABLE booking.bookings ADD COLUMN extend_free_times numeric NOT NULL DEFAULT 1 CHECK (extend_free_times >= 0);
COMMENT ON COLUMN booking.bookings.extend_free_times IS 'เพดานวันเช่าต่อฟรี (เท่าของ rental_days) ณ วันจอง (booking.extend_free_times) · การจองก่อน 0099 = 1 · ย้ายร้านเพราะร้านจัดรถให้ไม่ได้ ใช้ของการจองเดิม';
COMMENT ON COLUMN booking.bookings.rental_days IS 'จำนวนวันเช่าที่จอง · เช่าต่อแล้วไม่เปลี่ยน วันที่ต่ออยู่ใน booking.extensions (0099)';
COMMENT ON COLUMN booking.bookings.return_at IS 'วันเวลาคืนรถล่าสุด · ร้านยืนยันเช่าต่อแล้วเลื่อนตาม (0099) วันคืนเดิมอยู่ใน booking.extensions.from_at';
CREATE FUNCTION booking.keep_extend_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.extend_free_times := coalesce((SELECT (s.value #>> '{}')::numeric FROM sys.settings s WHERE s.key = 'booking.extend_free_times' AND s.archived_at IS NULL), 1);
    RETURN NEW;
  END IF;
  UPDATE booking.bookings SET extend_free_times = NEW.extend_free_times WHERE id = NEW.moved_to_booking_id;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.keep_extend_terms() IS 'เก็บเพดานวันต่อฟรีของตอนจองไว้กับการจอง ไม่ว่าใครสร้าง และย้ายร้านแล้วได้ของเดิม (0099)';
CREATE TRIGGER bookings_extend_terms BEFORE INSERT ON booking.bookings FOR EACH ROW EXECUTE FUNCTION booking.keep_extend_terms();
CREATE TRIGGER bookings_extend_moved AFTER UPDATE OF moved_to_booking_id ON booking.bookings FOR EACH ROW
  WHEN (OLD.moved_to_booking_id IS NULL AND NEW.moved_to_booking_id IS NOT NULL) EXECUTE FUNCTION booking.keep_extend_terms();

-- ---------- คำขอ ----------
CREATE TABLE booking.extensions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'declined', 'sold_out', 'withdrawn', 'expired', 'closed')),
  from_at timestamptz NOT NULL,
  return_at timestamptz NOT NULL,
  days smallint NOT NULL CHECK (days >= 1),
  held_days date[] NOT NULL,
  lines jsonb NOT NULL,
  rent_amount bigint NOT NULL CHECK (rent_amount >= 0),
  addons_amount bigint NOT NULL CHECK (addons_amount >= 0),
  total_amount bigint NOT NULL,
  ended_at timestamptz,
  answered_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  tax_invoice_id uuid REFERENCES booking.tax_invoices (id) ON DELETE RESTRICT,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT extensions_later CHECK (return_at > from_at),
  CONSTRAINT extensions_days CHECK (cardinality(held_days) = days AND days = ceil(extract(epoch FROM return_at - from_at) / 86400)),
  CONSTRAINT extensions_total CHECK (total_amount = rent_amount + addons_amount),
  CONSTRAINT extensions_ended CHECK ((status = 'waiting') = (ended_at IS NULL)),
  CONSTRAINT extensions_paper CHECK (tax_invoice_id IS NULL OR status = 'accepted')
);
CREATE UNIQUE INDEX extensions_one_waiting ON booking.extensions (booking_id) WHERE status = 'waiting';
CREATE INDEX extensions_due_idx ON booking.extensions (from_at) WHERE status = 'waiting';
CREATE INDEX extensions_booking_idx ON booking.extensions (booking_id, created_at);
CREATE INDEX extensions_shop_idx ON booking.extensions (shop_id, ended_at);
CREATE INDEX extensions_tax_invoice_idx ON booking.extensions (tax_invoice_id) WHERE tax_invoice_id IS NOT NULL;
COMMENT ON TABLE booking.extensions IS 'คำขอเช่าต่อด้วยวันต่อฟรี (0099) · รอร้านได้การจองละ 1 คำขอ · ค่าเช่าส่วนต่อจ่ายที่ร้าน แยกจากยอดของการจอง ไม่คิดค่าคอมและไม่มีค่าจอง · เขียนผ่านฟังก์ชันเท่านั้น';
COMMENT ON COLUMN booking.extensions.shop_id IS 'ร้านของการจอง';
COMMENT ON COLUMN booking.extensions.booking_id IS 'การจองที่ขอเช่าต่อ ต่อได้ทั้งการจองเท่านั้น';
COMMENT ON COLUMN booking.extensions.status IS 'waiting = รอร้านตอบ · accepted = ร้านยืนยัน วันคืนรถเปลี่ยนแล้ว · declined = ร้านไม่รับ · sold_out = ร้านกดยืนยันแต่รถไม่พอ · withdrawn = ลูกค้าถอน · expired = ถึงเวลาคืนเดิมโดยร้านไม่ตอบ · closed = คืนรถไปก่อน';
COMMENT ON COLUMN booking.extensions.from_at IS 'วันเวลาคืนรถตอนขอ คำขอหมดอายุที่เวลานี้พอดี';
COMMENT ON COLUMN booking.extensions.return_at IS 'วันเวลาคืนรถใหม่ที่ขอ';
COMMENT ON COLUMN booking.extensions.days IS 'จำนวนวันที่ต่อ นับทีละ 24 ชั่วโมงจาก from_at เศษของวันนับเป็น 1 วัน';
COMMENT ON COLUMN booking.extensions.held_days IS 'วันในปฏิทินรถของส่วนต่อ เท่ากับจำนวนวันที่คิดเงิน ต่อจากวันสุดท้ายที่การจองกันไว้ · ตัดรถเมื่อร้านยืนยัน';
COMMENT ON COLUMN booking.extensions.lines IS 'ค่าเช่าส่วนต่อแยกบรรทัด: [{ kind: bike | addon, name, nameEn, qty, perDay, amount }] ราคาตอนจอง (สตางค์)';
COMMENT ON COLUMN booking.extensions.rent_amount IS 'ค่าเช่ารถส่วนต่อ (สตางค์) = ราคาต่อวันตอนจอง × จำนวนคัน × วันที่ต่อ';
COMMENT ON COLUMN booking.extensions.addons_amount IS 'บริการเสริมแบบคิดต่อวันของส่วนต่อ (สตางค์) · แบบคิดครั้งเดียวไม่คิดซ้ำ';
COMMENT ON COLUMN booking.extensions.total_amount IS 'รวมที่จ่ายที่ร้านเพิ่ม (สตางค์)';
COMMENT ON COLUMN booking.extensions.ended_at IS 'คำขอจบเมื่อ · accepted = เวลาที่ร้านยืนยัน';
COMMENT ON COLUMN booking.extensions.answered_by IS 'คนของร้านที่ยืนยันหรือไม่รับ';
COMMENT ON COLUMN booking.extensions.tax_invoice_id IS 'ใบกำกับภาษีที่มีส่วนต่อนี้ · อยู่ได้ใบเดียว · Null = ยังไม่เคยออก';
COMMENT ON COLUMN booking.extensions.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.extensions.created_by IS 'ลูกค้าที่ขอ';
COMMENT ON COLUMN booking.extensions.created_at IS 'ขอเมื่อ';
COMMENT ON COLUMN booking.extensions.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.extensions.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.extensions.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER extensions_touch BEFORE UPDATE ON booking.extensions FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.extensions ENABLE ROW LEVEL SECURITY;
CREATE POLICY extensions_customer ON booking.extensions FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
CREATE POLICY extensions_shop ON booking.extensions FOR SELECT TO chounngang_app USING (shop_id = app.shop_id() AND app.is_member());
GRANT SELECT ON booking.extensions TO chounngang_app, chounngang_admin, chounngang_worker;

ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled',
  'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added', 'package_dropped', 'payment_confirmed', 'payment_expired',
  'cannot_supply', 'no_show_undone', 'extension_asked', 'extension_ended'));

-- ---------- วันที่การจองกันรถไว้ ----------
/* วันเดิมและวันที่ต่อแล้ว วันละครั้ง · คำขอที่ยังรอร้านไม่กันรถ */
CREATE FUNCTION booking.held_dates(p_booking uuid) RETURNS SETOF date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT booking.rental_dates(b.pick_at, b.rental_days) FROM booking.bookings b WHERE b.id = p_booking
  UNION SELECT unnest(e.held_days) FROM booking.extensions e WHERE e.booking_id = p_booking AND e.status = 'accepted'
$$;
COMMENT ON FUNCTION booking.held_dates(uuid) IS 'ทุกวันที่การจองนี้กันรถไว้ รวมวันที่ต่อแล้ว (0099)';

-- เหมือน 0088 รวมวันที่ต่อแล้ว
CREATE OR REPLACE FUNCTION booking.lock_days(p_booking uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT booking.lock_these(p_booking, ARRAY(SELECT booking.held_dates(p_booking)))
$$;
CREATE OR REPLACE FUNCTION booking.give_back(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_days date[] := ARRAY(SELECT booking.held_dates(p_booking));
BEGIN
  PERFORM booking.lock_these(p_booking, v_days);
  PERFORM booking.free_these(p_booking, v_days);
END $$;

-- ---------- คิดวันและเงิน ----------
/* ถ้าคืนรถที่ p_return: ต่อกี่วัน จ่ายที่ร้านเพิ่มเท่าไร และต่อได้อีกสูงสุดกี่วัน (วันฟรีที่เหลือ และรถว่างติดกันครบทุกคัน)
   ไม่เปลี่ยนอะไร · ใช้ทั้งหน้าที่ลูกค้าดูและตอนขอ จึงตรงกันเสมอ · p_return ว่าง = ตอบแค่วันที่เหลือ */
CREATE FUNCTION booking.extension_plan(p_booking uuid, p_return timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  b record; v_free int; v_used int; v_left int; v_start date; v_stop date; v_days int; v_lines jsonb; v_rent bigint; v_addons bigint;
BEGIN
  SELECT id, rental_days, extend_free_times, return_at INTO b FROM booking.bookings WHERE id = p_booking;
  v_free := floor(b.rental_days * b.extend_free_times);
  SELECT coalesce(sum(days), 0) INTO v_used FROM booking.extensions WHERE booking_id = p_booking AND status = 'accepted';
  v_left := greatest(0, v_free - v_used);
  SELECT max(d) + 1 INTO v_start FROM booking.held_dates(p_booking) d;
  SELECT min(g.day) INTO v_stop   -- วันแรกที่รถรุ่นใดรุ่นหนึ่งไม่พอ ปิดขาย หรือยังไม่มีในปฏิทิน
    FROM (SELECT v_start + n AS day FROM generate_series(0, v_left - 1) n) g
   WHERE EXISTS (SELECT 1 FROM (SELECT fleet_line_id, sum(quantity) AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id) i
                  WHERE NOT EXISTS (SELECT 1 FROM shop.inventory_days d WHERE d.fleet_line_id = i.fleet_line_id AND d.day = g.day AND NOT d.stop_sell AND d.archived_at IS NULL
                                       AND d.units_total - d.units_sold - d.units_blocked >= i.qty));
  IF p_return > b.return_at THEN
    v_days := ceil(extract(epoch FROM p_return - b.return_at) / 86400);
    SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'name', x.name, 'nameEn', x.name_en, 'qty', x.qty, 'perDay', x.per_day, 'amount', x.per_day * x.qty * v_days) ORDER BY x.o, x.id), '[]'),
           coalesce(sum(x.per_day * x.qty * v_days) FILTER (WHERE x.kind = 'bike'), 0), coalesce(sum(x.per_day * x.qty * v_days) FILTER (WHERE x.kind = 'addon'), 0)
      INTO v_lines, v_rent, v_addons
      FROM (SELECT 1 AS o, i.id, 'bike' AS kind, m.name, m.name AS name_en, i.quantity AS qty, i.price_per_day AS per_day
              FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = p_booking
            UNION ALL   -- ฟรีตอนจอง (ส่งฟรีเมื่อเช่านาน) ก็ฟรีต่อ
            SELECT 2, a.id, 'addon', a.name_snapshot, coalesce(ad.name_en, a.name_snapshot), a.quantity, a.unit_price
              FROM booking.booking_addons a LEFT JOIN shop.addons ad ON ad.id = a.addon_id WHERE a.booking_id = p_booking AND a.charge_per = 'day' AND a.line_amount > 0) x;
  END IF;
  RETURN jsonb_build_object('freeDays', v_free, 'usedDays', v_used, 'freeLeft', v_left, 'maxDays', coalesce(v_stop - v_start, v_left), 'days', v_days,
    'held', CASE WHEN v_days IS NOT NULL THEN (SELECT jsonb_agg(v_start + n ORDER BY n) FROM generate_series(0, v_days - 1) n) END,
    'lines', v_lines, 'rent', v_rent, 'addons', v_addons, 'total', v_rent + v_addons);
END $$;
COMMENT ON FUNCTION booking.extension_plan(uuid, timestamptz) IS 'เช่าต่อถึงเวลานี้: จำนวนวัน ค่าเช่าส่วนต่อตามราคาตอนจอง และต่อได้สูงสุดกี่วัน (0099)';

-- ---------- ลูกค้าขอ ถอน ----------
/* p_days, p_total: ที่ลูกค้าเห็นและยอมรับ ไม่ตรงกับที่คิดได้ = ไม่ขอให้ → id */
CREATE FUNCTION booking.ask_extension(p_booking uuid, p_return timestamptz, p_days int, p_total bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; p jsonb; v_now timestamptz; v_code text; v_id uuid;
BEGIN
  SELECT * INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  v_now := clock_timestamp();
  IF b.id IS NULL OR app.shop_id() IS NOT NULL OR b.customer_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  v_code := CASE
    WHEN b.status <> 'picked_up' THEN 'extension_not_riding'
    WHEN v_now >= b.return_at THEN 'extension_too_late'
    WHEN EXISTS (SELECT 1 FROM booking.extensions WHERE booking_id = p_booking AND status = 'waiting') THEN 'extension_waiting'
    WHEN (SELECT s.value = 'false' FROM sys.settings s WHERE s.key = 'booking.extend_open' AND s.archived_at IS NULL) THEN 'extension_off'
    WHEN p_return IS NULL OR p_return <= b.return_at THEN 'extension_not_later' END;
  IF v_code IS NULL THEN
    p := booking.extension_plan(p_booking, p_return);
    v_code := CASE WHEN (p ->> 'days')::int > (p ->> 'freeLeft')::int THEN 'extension_over_free'
      WHEN (p ->> 'days')::int IS DISTINCT FROM p_days OR (p ->> 'total')::bigint IS DISTINCT FROM p_total THEN 'extension_terms' END;
  END IF;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  IF p_days > (p ->> 'maxDays')::int THEN RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO booking.extensions (shop_id, booking_id, from_at, return_at, days, held_days, lines, rent_amount, addons_amount, total_amount)
  VALUES (b.shop_id, b.id, b.return_at, p_return, p_days, ARRAY(SELECT d::date FROM jsonb_array_elements_text(p -> 'held') d), p -> 'lines', (p ->> 'rent')::bigint, (p ->> 'addons')::bigint, (p ->> 'total')::bigint)
  RETURNING id INTO v_id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
  VALUES (b.shop_id, b.id, 'extension_asked', 'guest', jsonb_build_object('returnAt', b.return_at), jsonb_build_object('returnAt', p_return, 'days', p_days, 'amount', p -> 'total'));
  RETURN v_id;
END $$;
COMMENT ON FUNCTION booking.ask_extension(uuid, timestamptz, int, bigint) IS 'ลูกค้าขอเช่าต่อด้วยวันต่อฟรี ยังไม่กันรถและวันคืนรถยังไม่เปลี่ยน (0099)';

/* จบคำขอโดยวันคืนรถไม่เปลี่ยน (ผู้เรียกล็อกแถวการจองและตรวจสิทธิ์แล้ว) */
CREATE FUNCTION booking.end_extension(p_id uuid, p_status text, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  e booking.extensions;
BEGIN
  UPDATE booking.extensions SET status = p_status, ended_at = clock_timestamp(), answered_by = CASE WHEN p_actor = 'shop' AND p_status <> 'closed' THEN app.user_id() END
   WHERE id = p_id AND status = 'waiting' RETURNING * INTO e;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after)
  VALUES (e.shop_id, e.booking_id, 'extension_ended', p_actor, jsonb_build_object('status', p_status, 'askedReturnAt', e.return_at, 'days', e.days));
  RETURN true;
END $$;

/* → done · หรือสถานะที่คำขอจบไปแล้ว */
CREATE FUNCTION booking.withdraw_extension(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM booking.bookings b JOIN booking.extensions e ON e.booking_id = b.id WHERE e.id = p_id AND b.customer_id = app.user_id() AND app.shop_id() IS NULL FOR UPDATE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF booking.end_extension(p_id, 'withdrawn', 'guest') THEN RETURN 'done'; END IF;
  RETURN (SELECT status FROM booking.extensions WHERE id = p_id);
END $$;
COMMENT ON FUNCTION booking.withdraw_extension(uuid) IS 'ลูกค้าถอนคำขอเช่าต่อก่อนร้านตอบ (0099)';

-- ---------- ร้านตอบ ----------
/* คนในทีมของร้านนั้น (คนที่กดส่งมอบและรับคืนรถได้) · รับแค่เลขคำขอ วันและยอดเป็นไปตามที่ลูกค้าเห็นตอนขอ
   → done · sold_out (จบคำขอแล้ว วันคืนเดิมอยู่) · หรือสถานะที่คำขอจบไปแล้ว */
CREATE FUNCTION booking.answer_extension(p_id uuid, p_accept boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; e booking.extensions; v_now timestamptz;
BEGIN
  SELECT x.* INTO b FROM booking.bookings x JOIN booking.extensions r ON r.booking_id = x.id WHERE r.id = p_id FOR UPDATE OF x;
  IF b.id IS NULL OR NOT coalesce(b.shop_id = app.shop_id() AND app.is_member(), false) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM booking.extensions WHERE id = p_id FOR UPDATE;
  v_now := clock_timestamp();   -- หลังได้ล็อก
  IF e.status <> 'waiting' THEN RETURN e.status; END IF;
  IF v_now >= e.from_at THEN RETURN 'expired'; END IF;   -- booking.expire_due ปิดให้พร้อมแจ้งลูกค้า
  IF p_accept IS NOT TRUE THEN PERFORM booking.end_extension(p_id, 'declined', 'shop'); RETURN 'done'; END IF;
  IF b.status <> 'picked_up' OR b.return_at <> e.from_at OR e.days > (booking.extension_plan(b.id, NULL) ->> 'freeLeft')::int THEN
    RAISE EXCEPTION 'extension_over_free' USING ERRCODE = 'P0001', HINT = 'extension_over_free';
  END IF;
  PERFORM booking.lock_these(b.id, e.held_days);
  BEGIN
    PERFORM booking.take_these(b.id, e.held_days);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN   -- มีคนจองไปก่อน: รถที่ตัดไปแล้วในขั้นนี้กลับคืนหมด
    PERFORM booking.end_extension(p_id, 'sold_out', 'shop');
    RETURN 'sold_out';
  END;
  UPDATE booking.extensions SET status = 'accepted', ended_at = v_now, answered_by = app.user_id() WHERE id = p_id;
  UPDATE booking.bookings SET return_at = e.return_at WHERE id = b.id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)   -- ไม่ใส่ใน amount_change: ยอดของการจองไม่เปลี่ยน
  VALUES (b.shop_id, b.id, 'extension_ended', 'shop', jsonb_build_object('returnAt', e.from_at), jsonb_build_object('status', 'accepted', 'returnAt', e.return_at, 'days', e.days, 'amount', e.total_amount));
  RETURN 'done';
END $$;
COMMENT ON FUNCTION booking.answer_extension(uuid, boolean) IS 'ร้านยืนยันหรือไม่รับคำขอเช่าต่อ · ทางเดียวที่วันคืนรถจะเปลี่ยนหลังรับรถ (0099)';

-- ---------- คืนรถ ----------
/* คืนรถแล้ว ไม่ว่าร้านหรือทีมงานกด: คำขอที่รออยู่จบไปด้วย · การเช่าที่เคยต่อ วันหลังจากวันที่คืนจริงกลับมาว่าง ทั้งวันเดิมและวันที่ต่อ
   (การเช่าที่ไม่เคยต่อเป็นเหมือนเดิม: คืนก่อนกำหนดแล้วปฏิทินไม่เปลี่ยน) · สถานะออกจาก picked_up ได้ครั้งเดียว จึงคืนครั้งเดียว */
CREATE FUNCTION booking.rental_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_days date[];
BEGIN
  PERFORM booking.end_extension(e.id, 'closed', CASE WHEN session_user = 'chounngang_admin' THEN 'platform' ELSE 'shop' END) FROM booking.extensions e WHERE e.booking_id = NEW.id AND e.status = 'waiting';
  IF EXISTS (SELECT 1 FROM booking.extensions WHERE booking_id = NEW.id AND status = 'accepted') THEN
    v_days := ARRAY(SELECT d FROM booking.held_dates(NEW.id) d WHERE d > (clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date);
    PERFORM booking.lock_these(NEW.id, v_days);
    PERFORM booking.free_these(NEW.id, v_days);
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.rental_over() IS 'คืนรถแล้ว: จบคำขอเช่าต่อที่รออยู่ และคืนวันที่เหลือของการเช่าที่เคยต่อ (0099)';
CREATE TRIGGER bookings_rental_over AFTER UPDATE OF status ON booking.bookings FOR EACH ROW
  WHEN (OLD.status = 'picked_up' AND NEW.status <> 'picked_up') EXECUTE FUNCTION booking.rental_over();

-- ---------- หมดอายุ ----------
CREATE FUNCTION booking.expire_extension(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; v_en boolean;
BEGIN
  SELECT x.id, x.shop_id, x.customer_id, x.ref_no, e.from_at, e.return_at, e.days, e.status INTO b
    FROM booking.bookings x JOIN booking.extensions e ON e.booking_id = x.id WHERE e.id = p_id FOR UPDATE OF x;
  IF b.id IS NULL OR clock_timestamp() < b.from_at OR NOT booking.end_extension(p_id, 'expired', 'system') THEN RETURN false; END IF;
  v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = b.customer_id), false);
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT 'email.booking_extension', 'booking.bookings', b.id, jsonb_build_object('to', g.email, 'name', g.first_name, 'ref', b.ref_no, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END, 'result', 'expired',
           'shop', jsonb_build_object('name', CASE WHEN v_en THEN coalesce(nullif(s.name_en, ''), s.name_th) ELSE s.name_th END, 'phone', s.phone), 'returnAt', b.from_at, 'askedReturnAt', b.return_at, 'askedDays', b.days)
    FROM booking.booking_guests g JOIN shop.shops s ON s.id = b.shop_id WHERE g.booking_id = b.id AND g.email IS NOT NULL;
  INSERT INTO core.notifications (user_id, kind, title, body, link)
  SELECT u.id, 'booking', CASE WHEN v_en THEN 'The shop did not answer your request to extend' ELSE 'ร้านไม่ได้ตอบคำขอเช่าต่อ' END,
         b.ref_no || CASE WHEN v_en THEN ' · The return time is as it was. Return the bike now or contact the shop' ELSE ' · กำหนดคืนรถยังเป็นเวลาเดิม คืนรถหรือติดต่อร้าน' END, '#/trips/' || b.ref_no
    FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
  RETURN true;
END $$;

-- เหมือน 0095 เพิ่มคำขอเช่าต่อ
CREATE OR REPLACE FUNCTION booking.expire_due() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid; n int := 0;
BEGIN
  FOR v_id IN SELECT b.id FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
               WHERE b.status = 'awaiting_payment' AND b.unconfirmed AND NOT booking.hold_open(f.expires_at) ORDER BY b.id LOOP
    BEGIN
      IF booking.expire_one(v_id) THEN n := n + 1; END IF;
    EXCEPTION WHEN OTHERS THEN   -- รายการเดียวที่มีปัญหาต้องไม่ทำให้ทั้งเว็บใช้ไม่ได้ · คำขอถัดไปลองใหม่
      RAISE WARNING 'booking.expire_due %: %', v_id, SQLERRM;
    END;
  END LOOP;
  FOR v_id IN SELECT id FROM booking.date_changes WHERE status = 'awaiting_payment' AND NOT booking.hold_open(expires_at) ORDER BY booking_id LOOP
    BEGIN
      IF booking.expire_change(v_id) THEN n := n + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'booking.expire_due (dates) %: %', v_id, SQLERRM;
    END;
  END LOOP;
  FOR v_id IN SELECT id FROM booking.extensions WHERE status = 'waiting' AND from_at <= clock_timestamp() ORDER BY booking_id LOOP
    BEGIN
      IF booking.expire_extension(v_id) THEN n := n + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'booking.expire_due (extension) %: %', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION booking.expire_due() IS 'จบทุกการจองและคำขอเปลี่ยนวันที่ครบเวลาจ่าย และคำขอเช่าต่อที่ถึงเวลาคืนเดิม (0088, 0095, 0099) · API เรียกก่อนทุกคำขอ และงานเบื้องหลังเรียกเป็นระยะเพื่อส่งอีเมล · คืนจำนวนที่จบ';

-- ---------- ใบกำกับภาษีของส่วนเช่าต่อ ----------
/* ใบแรกของการจองเหมือนเดิมทุกอย่าง (booking_id มีได้ 1 คำขอ) · ใบที่ออกเพิ่มเฉพาะส่วนต่อชี้การจองที่ later_booking_id แทน และ booking_id ว่าง
   ทุกคำสั่งเดิมที่หาใบจาก booking_id จึงยังได้ใบเดียวเสมอ แม้ถอยกลับไปใช้โค้ดก่อนหน้า */
ALTER TABLE booking.tax_invoices ALTER COLUMN booking_id DROP NOT NULL,
  ADD COLUMN later_booking_id uuid REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  ADD CONSTRAINT tax_invoices_one_booking CHECK (num_nonnulls(booking_id, later_booking_id) = 1);
COMMENT ON COLUMN booking.tax_invoices.booking_id IS 'การจองของใบแรก · Null = ใบที่ออกเพิ่มเฉพาะส่วนเช่าต่อ ดู later_booking_id (0099)';
COMMENT ON COLUMN booking.tax_invoices.later_booking_id IS 'การจองของใบที่ออกเพิ่มเฉพาะส่วนเช่าต่อ หลังใบแรกออกแล้ว (0099) · ค้างได้การจองละ 1 คำขอ';
CREATE UNIQUE INDEX tax_invoices_one_later ON booking.tax_invoices (later_booking_id) WHERE archived_at IS NULL AND status <> 'issued';
CREATE INDEX tax_invoices_later_booking_idx ON booking.tax_invoices (later_booking_id) WHERE later_booking_id IS NOT NULL;
GRANT SELECT (later_booking_id) ON booking.tax_invoices TO chounngang_admin, chounngang_worker;
CREATE POLICY tax_invoices_later_read ON booking.tax_invoices FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = later_booking_id AND b.customer_id = app.user_id()));
CREATE POLICY tax_invoices_later_shop ON booking.tax_invoices FOR SELECT TO chounngang_app   -- ใบเพิ่มมีได้เฉพาะการจองที่รับรถแล้ว จึงยืนยันแล้วเสมอ (เงื่อนไขของ 0088)
  USING (later_booking_id IS NOT NULL AND shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));
CREATE POLICY tax_invoices_later_insert ON booking.tax_invoices FOR INSERT TO chounngang_app
  WITH CHECK (status = 'requested' AND archived_at IS NULL AND shop.vat_registered(shop_id)
              AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = later_booking_id AND b.shop_id = tax_invoices.shop_id AND b.customer_id = app.user_id() AND b.status = 'picked_up')
              AND EXISTS (SELECT 1 FROM booking.extensions e WHERE e.booking_id = later_booking_id AND e.status = 'accepted' AND e.tax_invoice_id IS NULL));
CREATE POLICY tax_invoices_later_update ON booking.tax_invoices FOR UPDATE TO chounngang_app
  USING (status <> 'issued' AND archived_at IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = later_booking_id AND b.customer_id = app.user_id()))
  WITH CHECK (status = 'requested' AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = later_booking_id AND b.customer_id = app.user_id()));

/* ตอนออกใบ: ส่วนต่อที่อยู่ในใบ (snapshot.extensions) ผูกกับใบนี้ใบเดียว และยอดต้องตรง · ใบที่ออกจากโค้ดก่อน 0099 ไม่มีรายการนี้ ส่วนต่อจึงยังรอใบถัดไป */
CREATE FUNCTION booking.extensions_on_paper() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ids uuid[] := ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(NEW.snapshot -> 'extensions', '[]')) x); v_n int; v_sum bigint;
BEGIN
  IF cardinality(v_ids) = 0 AND NEW.later_booking_id IS NULL THEN RETURN NULL; END IF;
  WITH done AS (UPDATE booking.extensions SET tax_invoice_id = NEW.id
                 WHERE id = ANY (v_ids) AND booking_id = coalesce(NEW.booking_id, NEW.later_booking_id) AND status = 'accepted' AND tax_invoice_id IS NULL RETURNING total_amount)
  SELECT count(*), sum(total_amount) INTO v_n, v_sum FROM done;
  IF v_n = 0 OR v_n <> cardinality(v_ids) OR NEW.total_amount IS DISTINCT FROM v_sum + coalesce((SELECT total_amount FROM booking.bookings WHERE id = NEW.booking_id), 0)
     OR (NEW.later_booking_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM booking.tax_invoices WHERE booking_id = NEW.later_booking_id AND status = 'issued')) THEN
    RAISE EXCEPTION 'extension_on_paper' USING ERRCODE = 'P0001', HINT = 'changed';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.extensions_on_paper() IS 'ออกใบกำกับภาษี: ส่วนเช่าต่อหนึ่งครั้งอยู่ได้ใบเดียว และยอดของใบต้องตรงกับที่ผูก (0099)';
CREATE TRIGGER tax_invoices_extensions AFTER UPDATE OF status ON booking.tax_invoices FOR EACH ROW
  WHEN (OLD.status <> 'issued' AND NEW.status = 'issued') EXECUTE FUNCTION booking.extensions_on_paper();

/* เหมือน booking.tax_invoice_can (0082) สำหรับเงินที่รับในวันที่ระบุ */
CREATE FUNCTION booking.tax_can_on(p_booking uuid, p_day date) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN bool_or(v.status = 'approved') THEN 'yes' WHEN bool_or(v.id IS NOT NULL AND v.archived_at IS NULL) THEN 'wait' ELSE 'no' END
    FROM booking.bookings b LEFT JOIN shop.vat_registrations v ON v.shop_id = b.shop_id AND v.registered_on <= p_day AND (v.archived_at IS NULL OR (v.archived_at AT TIME ZONE 'Asia/Bangkok')::date >= p_day)
   WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()))
  HAVING count(b.id) > 0
$$;
COMMENT ON FUNCTION booking.tax_can_on(uuid, date) IS 'ร้านออกใบกำกับภาษีให้เงินของการจองนี้ที่รับในวันนั้นได้หรือไม่: yes · wait · no (0099)';

-- ---------- การแจ้งเตือนของร้าน: เรื่องใหม่ booking_extension ----------
ALTER TABLE shop.notify_prefs DROP CONSTRAINT notify_prefs_event_check;
ALTER TABLE shop.notify_prefs ADD CONSTRAINT notify_prefs_event_check
  CHECK (event IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'booking_extension', 'overbooking', 'tax_invoice', 'return_overdue',
                   'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice'));

-- เหมือน 0093 (notify_event) และ 0087 (notify_team) บวกเรื่อง booking_extension
CREATE OR REPLACE FUNCTION shop.notify_event(p_mail text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_mail
    WHEN 'email.shop_booking_new' THEN 'booking_new'
    WHEN 'email.shop_booking_cancelled' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_no_show' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_restored' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_dates_changed' THEN 'booking_dates'
    WHEN 'email.shop_booking_addons_added' THEN 'booking_addons'
    WHEN 'email.shop_extension_asked' THEN 'booking_extension'
    WHEN 'email.shop_extended' THEN 'booking_extension'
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
  IF p_event IS NOT NULL AND p_event NOT IN ('booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'booking_extension', 'overbooking', 'tax_invoice', 'return_overdue',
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

/* หน้า "หาการจอง" ด้วยเลขและ PIN: วันและค่าเช่าที่ต่อแล้ว · Null = ไม่เคยต่อ */
CREATE FUNCTION booking.find_booking_extended(p_ref text, p_pin_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT jsonb_build_object('days', sum(e.days), 'amount', sum(e.total_amount)) FROM booking.bookings b JOIN booking.extensions e ON e.booking_id = b.id AND e.status = 'accepted'
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL HAVING count(*) > 0 $$;
COMMENT ON FUNCTION booking.find_booking_extended(text, text) IS 'วันและค่าเช่าส่วนต่อที่ร้านยืนยันแล้ว เมื่อหมายเลขการจองและ hash ของ PIN ตรงกัน (0099)';

-- ---------- สิทธิ์ ----------
REVOKE ALL ON FUNCTION booking.keep_extend_terms(), booking.held_dates(uuid), booking.extension_plan(uuid, timestamptz), booking.ask_extension(uuid, timestamptz, int, bigint), booking.end_extension(uuid, text, text),
  booking.withdraw_extension(uuid), booking.answer_extension(uuid, boolean), booking.rental_over(), booking.expire_extension(uuid), booking.extensions_on_paper(), booking.tax_can_on(uuid, date), booking.find_booking_extended(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.held_dates(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;   -- อ่านตามสิทธิ์ของผู้เรียก
GRANT EXECUTE ON FUNCTION booking.extension_plan(uuid, timestamptz), booking.ask_extension(uuid, timestamptz, int, bigint), booking.withdraw_extension(uuid), booking.answer_extension(uuid, boolean), booking.tax_can_on(uuid, date), booking.find_booking_extended(text, text) TO chounngang_app;

COMMIT;
