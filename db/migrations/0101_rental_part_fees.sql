-- 0101 ส่วนที่เกินวันต่อฟรี: ค่าจองครึ่งเดียว การขอครั้งเดียว และการจ่าย (KickRent รอบ 1 ชุดที่ 5 PR ที่สอง · สเปกข้อ 3.1)
--   ขอเกินวันฟรี: คำขอเดียวมีส่วนฟรี (ร้านยืนยัน) กับส่วนที่เกิน (over_days, over_return_at) ซึ่งยังไม่กันรถและยังไม่มีราคา
--   ลูกค้ากดจ่ายเมื่อใช้วันฟรีครบแล้ว จึงเกิดการจองส่วนที่เกิน (0100) ในราคาปัจจุบัน และ 15 นาทีเริ่มตอนนั้น

BEGIN;

-- ---------- ค่าจองครึ่งเดียว ----------
/* ส่วนลดเดียวกับเช่าซ้ำ (repeat_discount) แต่เก็บเหตุผลแยก: ได้แม้เช่าร้านนี้ครั้งแรก และไม่ซ้อนกัน เพราะ 1 การจองมีเหตุผลได้ช่องเดียว */
ALTER TABLE booking.booking_fees DROP CONSTRAINT booking_fees_discount_reason_check,
  ADD CONSTRAINT booking_fees_discount_reason_check CHECK (discount_reason IN ('repeat', 'extension'));
COMMENT ON COLUMN booking.booking_fees.discount_reason IS 'ได้ส่วนลดเพราะอะไร: repeat = เคยเช่าและคืนรถร้านนี้แล้ว · extension = ส่วนที่เกินวันต่อฟรี (0101) · Null = ไม่ได้ลด';
CREATE FUNCTION booking.fee_reason() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.discount_reason IS NOT DISTINCT FROM 'extension') <> EXISTS (SELECT 1 FROM booking.bookings WHERE id = NEW.booking_id AND rental_id IS NOT NULL) THEN RAISE EXCEPTION 'fee_reason' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.fee_reason() IS 'ส่วนลดของส่วนที่เกินใช้ได้เฉพาะการจองที่ผูกกับการเช่าเดิมจริง (0101)';
CREATE TRIGGER booking_fees_reason BEFORE INSERT OR UPDATE OF discount_reason, booking_id ON booking.booking_fees FOR EACH ROW EXECUTE FUNCTION booking.fee_reason();

-- ---------- ขอครั้งเดียว ----------
ALTER TABLE booking.extensions
  ADD COLUMN over_days smallint NOT NULL DEFAULT 0 CHECK (over_days >= 0),
  ADD COLUMN over_return_at timestamptz,
  ADD CONSTRAINT extensions_over CHECK (CASE WHEN over_days = 0 THEN over_return_at IS NULL ELSE over_return_at IS NOT NULL AND over_days = ceil(extract(epoch FROM over_return_at - return_at) / 86400) END);
COMMENT ON COLUMN booking.extensions.over_days IS 'วันที่ขอเกินวันฟรี ต่อจาก return_at (0101) · ไม่กันรถ และยังไม่ใช่การจองจนกว่าลูกค้ากดจ่าย';
COMMENT ON COLUMN booking.extensions.over_return_at IS 'วันเวลาคืนรถถ้ารวมส่วนที่เกิน (0101) · Null = ขอไม่เกินวันฟรี';

-- เหมือน 0099 บวกว่าต่อได้รวมส่วนที่เกินสูงสุดกี่วัน (maxAll ไม่เกิน 90 วันหลังวันฟรี) วันแรกที่ต่อ และเวลาที่วันฟรีหมด
-- ราคาต่อวันปัดเป็นบาทเต็ม ร้านเก็บเงินสดลงตัว และราคาต่อวัน × จำนวน × วัน = ยอดทุกบรรทัด · คำขอที่บันทึกไว้แล้วคงยอดเดิม เพราะร้านยืนยันยอดที่เก็บในคำขอ ไม่คิดใหม่
CREATE OR REPLACE FUNCTION booking.extension_plan(p_booking uuid, p_return timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  b record; v_free int; v_used int; v_left int; v_start date; v_stop date; v_days int; v_lines jsonb; v_rent bigint; v_addons bigint;
BEGIN
  SELECT id, rental_days, extend_free_times, return_at INTO b FROM booking.bookings WHERE id = p_booking;
  v_free := floor(b.rental_days * b.extend_free_times);
  SELECT coalesce(sum(days), 0) INTO v_used FROM booking.extensions WHERE booking_id = p_booking AND status = 'accepted';
  v_left := greatest(0, v_free - v_used);
  SELECT max(d) + 1 INTO v_start FROM booking.rental_held(p_booking) d;
  SELECT min(g.day) INTO v_stop   -- วันแรกที่รถรุ่นใดรุ่นหนึ่งไม่พอ ปิดขาย หรือยังไม่มีในปฏิทิน
    FROM (SELECT v_start + n AS day FROM generate_series(0, v_left + 89) n) g
   WHERE EXISTS (SELECT 1 FROM (SELECT fleet_line_id, sum(quantity) AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id) i
                  WHERE NOT EXISTS (SELECT 1 FROM shop.inventory_days d WHERE d.fleet_line_id = i.fleet_line_id AND d.day = g.day AND NOT d.stop_sell AND d.archived_at IS NULL
                                       AND d.units_total - d.units_sold - d.units_blocked >= i.qty));
  IF p_return > b.return_at THEN
    v_days := ceil(extract(epoch FROM p_return - b.return_at) / 86400);
    SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'name', x.name, 'nameEn', x.name_en, 'qty', x.qty, 'perDay', x.per_day, 'amount', x.per_day * x.qty * v_days) ORDER BY x.o, x.id), '[]'),
           coalesce(sum(x.per_day * x.qty * v_days) FILTER (WHERE x.kind = 'bike'), 0), coalesce(sum(x.per_day * x.qty * v_days) FILTER (WHERE x.kind = 'addon'), 0)
      INTO v_lines, v_rent, v_addons
      FROM (SELECT 1 AS o, i.id, 'bike' AS kind, m.name, m.name AS name_en, i.quantity AS qty, (i.price_per_day + 50) / 100 * 100 AS per_day   -- ราคาเฉลี่ยหลังส่วนลดเช่านานมีเศษสตางค์: ปัดเป็นบาทเต็มก่อนคูณ ครึ่งบาทปัดขึ้น (สตางค์ หารจำนวนเต็ม)
              FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = p_booking
            UNION ALL   -- ฟรีตอนจอง (ส่งฟรีเมื่อเช่านาน) ก็ฟรีต่อ
            SELECT 2, a.id, 'addon', a.name_snapshot, coalesce(ad.name_en, a.name_snapshot), a.quantity, (a.unit_price + 50) / 100 * 100
              FROM booking.booking_addons a LEFT JOIN shop.addons ad ON ad.id = a.addon_id WHERE a.booking_id = p_booking AND a.charge_per = 'day' AND a.line_amount > 0) x;
  END IF;
  RETURN jsonb_build_object('freeDays', v_free, 'usedDays', v_used, 'freeLeft', v_left, 'maxDays', least(coalesce(v_stop - v_start, v_left), v_left),
    'maxAll', coalesce(v_stop - v_start, v_left + 90), 'start', v_start, 'freeReturn', b.return_at + make_interval(days => v_left), 'days', v_days,
    'held', CASE WHEN v_days IS NOT NULL THEN (SELECT jsonb_agg(v_start + n ORDER BY n) FROM generate_series(0, v_days - 1) n) END,
    'lines', v_lines, 'rent', v_rent, 'addons', v_addons, 'total', v_rent + v_addons);
END $$;

DROP FUNCTION booking.ask_extension(uuid, timestamptz, int, bigint);
/* เหมือน 0099 · p_asked: ขอเกินวันฟรีถึงเวลานี้ ส่วนฟรีต้องใช้ครบก่อน */
CREATE FUNCTION booking.ask_extension(p_booking uuid, p_return timestamptz, p_days int, p_total bigint, p_asked timestamptz DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; p jsonb; v_now timestamptz; v_code text; v_id uuid; v_over int;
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
      WHEN (p ->> 'days')::int IS DISTINCT FROM p_days OR (p ->> 'total')::bigint IS DISTINCT FROM p_total
        OR (p_asked IS NOT NULL AND (p_asked <= p_return OR (p ->> 'days')::int <> (p ->> 'freeLeft')::int)) THEN 'extension_terms' END;
  END IF;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  v_over := CASE WHEN p_asked IS NULL THEN 0 ELSE ceil(extract(epoch FROM p_asked - p_return) / 86400) END;
  IF p_days > (p ->> 'maxDays')::int OR p_days + v_over > (p ->> 'maxAll')::int THEN RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO booking.extensions (shop_id, booking_id, from_at, return_at, days, held_days, lines, rent_amount, addons_amount, total_amount, over_days, over_return_at)
  VALUES (b.shop_id, b.id, b.return_at, p_return, p_days, ARRAY(SELECT d::date FROM jsonb_array_elements_text(p -> 'held') d), p -> 'lines', (p ->> 'rent')::bigint, (p ->> 'addons')::bigint, (p ->> 'total')::bigint, v_over, p_asked)
  RETURNING id INTO v_id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
  VALUES (b.shop_id, b.id, 'extension_asked', 'guest', jsonb_build_object('returnAt', b.return_at), jsonb_build_object('returnAt', p_return, 'days', p_days, 'amount', p -> 'total') || CASE WHEN v_over > 0 THEN jsonb_build_object('overDays', v_over, 'overReturnAt', p_asked) ELSE '{}' END);
  RETURN v_id;
END $$;
COMMENT ON FUNCTION booking.ask_extension(uuid, timestamptz, int, bigint, timestamptz) IS 'ลูกค้าขอเช่าต่อด้วยวันต่อฟรี และบอกส่วนที่เกินได้ในคำขอเดียว ยังไม่กันรถและวันคืนรถยังไม่เปลี่ยน (0099, 0101)';

/* ส่วนที่เกินซึ่งขอไว้แล้วและร้านยืนยันส่วนฟรีแล้ว ยังไม่ได้จอง: ลูกค้ากดจ่ายได้แม้ปิดรับคำขอใหม่ */
CREATE FUNCTION booking.part_offer(p_root uuid) RETURNS TABLE (extension_id uuid, return_at timestamptz, days smallint)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT e.id, e.over_return_at, e.over_days FROM booking.bookings b JOIN booking.extensions e ON e.booking_id = b.id AND e.status = 'accepted' AND e.over_days > 0 AND e.return_at = b.return_at
   WHERE b.id = p_root AND b.status = 'picked_up' AND clock_timestamp() < b.return_at AND NOT EXISTS (SELECT 1 FROM booking.bookings x WHERE x.rental_id = b.id AND x.status IN ('awaiting_payment', 'confirmed', 'picked_up'))
$$;
/* ปล่อยให้หมดเวลาจ่ายของการเช่านี้ครบกี่ครั้งใน 24 ชั่วโมงแล้ว: นับแยกจากการจองปกติ คนที่กำลังเช่าจึงไม่ติดเพดานจากการจองอื่น และกันรถวนไม่ได้ */
CREATE FUNCTION booking.part_expired(p_root uuid) RETURNS SETOF timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT f.expires_at FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.rental_id = p_root AND b.status = 'payment_expired' AND f.expires_at > clock_timestamp() - interval '24 hours' ORDER BY f.expires_at DESC
$$;
CREATE FUNCTION booking.part_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_code text;
BEGIN
  v_code := CASE
    WHEN (SELECT s.value = 'false' FROM sys.settings s WHERE s.key = 'booking.extend_open' AND s.archived_at IS NULL) AND NOT EXISTS (SELECT 1 FROM booking.part_offer(NEW.rental_id) o WHERE NEW.return_at <= o.return_at) THEN 'extension_off'
    WHEN (SELECT count(*) FROM booking.part_expired(NEW.rental_id)) >= coalesce((SELECT (s.value #>> '{}')::int FROM sys.settings s WHERE s.key = 'booking.max_expired_holds' AND s.archived_at IS NULL), 5) THEN 'too_many_expired_holds' END;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.part_open() IS 'ส่วนที่เกิน: ปิดรับคำขอแล้วจองไม่ได้ เว้นที่ขอไว้ก่อนและร้านยืนยันส่วนฟรีแล้ว · ปล่อยหมดเวลาครบเพดานใน 24 ชั่วโมงแล้วจองไม่ได้ (0101)';
CREATE TRIGGER bookings_new_part_open BEFORE INSERT ON booking.bookings FOR EACH ROW WHEN (NEW.rental_id IS NOT NULL) EXECUTE FUNCTION booking.part_open();

-- ---------- จ่าย หมดเวลา ถึงเวลาเริ่ม ----------
-- เหมือน 0088 ส่วนที่เกินล็อกการจองแรกก่อน และถือว่ารับรถแล้วตั้งแต่จ่าย
CREATE OR REPLACE FUNCTION booking.confirm_paid(p_booking uuid, p_amount bigint, p_via text, p_pin_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; f record; v_now timestamptz;
BEGIN
  -- ส่วนที่เกิน: การจองแรกก่อนเสมอ ลำดับเดียวกับการคืนรถ (0100)
  PERFORM 1 FROM booking.bookings WHERE id = (SELECT rental_id FROM booking.bookings WHERE id = p_booking) FOR UPDATE;
  SELECT id, shop_id, status, unconfirmed, rental_id INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT fee_amount, expires_at, paid_at INTO f FROM booking.booking_fees WHERE booking_id = p_booking FOR UPDATE;
  v_now := clock_timestamp();   -- หลังได้ล็อกแล้ว: เวลาเดียวกันนี้ทั้งตัดสินและบันทึก
  IF b.id IS NULL OR f.fee_amount IS NULL THEN RETURN 'unknown'; END IF;
  IF f.paid_at IS NOT NULL THEN RETURN 'already'; END IF;
  IF NOT b.unconfirmed THEN RETURN 'unknown'; END IF;
  IF b.status <> 'awaiting_payment' THEN RETURN b.status; END IF;
  IF booking.hold_open(f.expires_at, v_now) IS NOT TRUE THEN RETURN 'payment_expired'; END IF;
  IF p_amount IS DISTINCT FROM f.fee_amount THEN RETURN 'amount_mismatch'; END IF;
  UPDATE booking.bookings SET status = 'confirmed', unconfirmed = false, pin_hash = p_pin_hash, picked_up_at = CASE WHEN b.rental_id IS NOT NULL THEN v_now END WHERE id = p_booking;   -- ส่วนที่เกิน: รถอยู่กับลูกค้าแล้ว
  UPDATE booking.booking_fees SET paid_at = v_now, paid_amount = p_amount, paid_via = p_via WHERE booking_id = p_booking;
  UPDATE tour.bookings SET status = 'confirmed', unconfirmed = false WHERE bike_booking_id = p_booking AND status = 'awaiting_payment';
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (b.shop_id, p_booking, 'payment_confirmed', 'system', '{"status":"confirmed"}');   -- ไม่มียอด: ร้านอ่านประวัติได้
  RETURN 'confirmed';
END $$;

-- เหมือน 0088 ส่วนที่เกินได้อีเมลและกระดิ่งที่บอกว่าการเช่าเดิมยังอยู่
CREATE OR REPLACE FUNCTION booking.expire_one(p_booking uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; r record; v_expires timestamptz; v_en boolean;
BEGIN
  SELECT id, shop_id, customer_id, ref_no, status, unconfirmed, pick_at, return_at, rental_days, rental_id INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT expires_at INTO v_expires FROM booking.booking_fees WHERE booking_id = p_booking;
  IF b.id IS NULL OR b.status <> 'awaiting_payment' OR NOT b.unconfirmed OR booking.hold_open(v_expires) IS NOT FALSE THEN RETURN false; END IF;
  PERFORM booking.end_hold(p_booking, 'payment_expired');
  v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = b.customer_id), false);
  IF b.rental_id IS NOT NULL THEN   -- ส่วนที่เกิน: การเช่าเดิมยังอยู่ บอกว่าต้องคืนรถเมื่อไร
    SELECT ref_no, return_at INTO r FROM booking.bookings WHERE id = b.rental_id;
    INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
    SELECT 'email.booking_extension', 'booking.bookings', b.rental_id, jsonb_build_object('to', g.email, 'name', g.first_name, 'ref', r.ref_no, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END, 'result', 'part_expired',
             'shop', jsonb_build_object('name', CASE WHEN v_en THEN coalesce(nullif(s.name_en, ''), s.name_th) ELSE s.name_th END, 'phone', s.phone), 'returnAt', r.return_at, 'askedReturnAt', b.return_at, 'askedDays', b.rental_days)
      FROM booking.booking_guests g JOIN shop.shops s ON s.id = b.shop_id WHERE g.booking_id = b.id AND g.email IS NOT NULL;
    INSERT INTO core.notifications (user_id, kind, title, body, link)
    SELECT u.id, 'booking', CASE WHEN v_en THEN 'Payment time ran out for the added days' ELSE 'หมดเวลาจ่ายค่าจองของวันที่ต่อ' END,
           r.ref_no || CASE WHEN v_en THEN ' · Nothing was charged. The return time is as it was. You can try again if the bike is still free' ELSE ' · ยังไม่มีการเก็บเงิน กำหนดคืนรถเหมือนเดิม ถ้ารถยังว่างกดจองใหม่ได้' END, '#/trips/' || r.ref_no
      FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
    RETURN true;
  END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT 'email.booking_payment_expired', 'booking.bookings', b.id, jsonb_build_object('to', g.email, 'name', g.first_name, 'ref', b.ref_no, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END,
           'shop', jsonb_build_object('slug', s.slug, 'name', CASE WHEN v_en THEN coalesce(nullif(s.name_en, ''), s.name_th) ELSE s.name_th END),
           'pickAt', b.pick_at, 'returnAt', b.return_at, 'days', b.rental_days, 'expiredAt', v_expires,
           'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('qty', i.quantity, 'model', m.name) ORDER BY i.id), '[]') FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
           'trips', (SELECT coalesce(jsonb_agg(CASE WHEN v_en THEN coalesce(nullif(t.title_en, ''), t.title_th) ELSE t.title_th END ORDER BY tb.id), '[]') FROM tour.bookings tb JOIN tour.trips t ON t.id = tb.trip_id
                      WHERE tb.bike_booking_id = b.id AND tb.status = 'payment_expired'))
    FROM booking.booking_guests g JOIN shop.shops s ON s.id = b.shop_id WHERE g.booking_id = b.id AND g.email IS NOT NULL;
  INSERT INTO core.notifications (user_id, kind, title, body, link)
  SELECT u.id, 'booking', CASE WHEN v_en THEN 'Payment time ran out' ELSE 'หมดเวลาจ่ายค่าจอง' END,
         b.ref_no || CASE WHEN v_en THEN ' · The bikes are no longer held. Nothing was charged' ELSE ' · ปล่อยรถแล้ว ยังไม่มีการเก็บเงิน' END, '#/trips/' || b.ref_no
    FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
  RETURN true;
END $$;

-- เหมือน 0099 บวกส่วนที่เกินที่ถึงเวลาเริ่ม
CREATE OR REPLACE FUNCTION booking.expire_due() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid; n int := 0;
BEGIN
  FOR v_id IN SELECT id FROM booking.bookings WHERE continues_id IS NOT NULL AND status = 'confirmed' AND pick_at <= clock_timestamp() ORDER BY id FOR UPDATE SKIP LOCKED LOOP
    BEGIN   -- ส่วนที่เกินถึงเวลาเริ่ม (0100): รถอยู่กับลูกค้าแล้ว ไม่มีใครต้องกด · ล็อกอยู่ = กำลังถูกปิดหรือยกเลิก
      UPDATE booking.bookings SET status = 'picked_up' WHERE id = v_id AND status = 'confirmed';
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'booking.expire_due (part) %: %', v_id, SQLERRM;
    END;
  END LOOP;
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
COMMENT ON FUNCTION booking.expire_due() IS 'จบทุกการจองและคำขอเปลี่ยนวันที่ครบเวลาจ่าย คำขอเช่าต่อที่ถึงเวลาคืนเดิม และเริ่มส่วนที่เกินที่ถึงเวลา (0088, 0095, 0099, 0101) · API เรียกก่อนทุกคำขอ และงานเบื้องหลังเรียกเป็นระยะเพื่อส่งอีเมล · คืนจำนวนที่จบ';

REVOKE ALL ON FUNCTION booking.fee_reason(), booking.ask_extension(uuid, timestamptz, int, bigint, timestamptz), booking.part_offer(uuid), booking.part_expired(uuid), booking.part_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.ask_extension(uuid, timestamptz, int, bigint, timestamptz) TO chounngang_app;
GRANT EXECUTE ON FUNCTION booking.part_offer(uuid), booking.part_expired(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;   -- อ่านตามสิทธิ์ของผู้เรียก

COMMIT;
