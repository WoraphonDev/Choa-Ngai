-- 0088 กันรถระหว่างรอจ่ายค่าจอง (KickRent รอบ 1 ชุดที่ 2 · สเปกข้อ 3.2, 3.5, 3.14 ข้อ 2)
--   ลูกค้ากดยืนยัน = กันรถและที่นั่งทริปไว้ 15 นาที · จ่ายทัน = ยืนยัน · ครบเวลาพอดีหรือเกิน = หมดเวลาจ่าย (payment_expired) คืนรถและที่นั่ง
--   1) booking.bookings.unconfirmed   true = ยังไม่เคยยืนยัน (รอจ่าย หมดเวลาจ่าย หรือลูกค้ายกเลิกก่อนจ่าย) · การจองเดิมทุกแถวเป็น false
--      แถวที่เป็น true: ร้านอ่านไม่ได้ทั้งแถว (RLS) และไม่นับเป็นการจองในรายงานใดๆ
--      เปลี่ยนจาก true เป็น false ได้ทางเดียวคือ booking.confirm_paid
--   2) booking.booking_fees           เวลาหมดอายุ (ตั้งครั้งเดียวตอนจอง) และการจ่ายค่าจอง · ร้านอ่านไม่ได้อยู่แล้ว
--   3) booking.expire_due()           ปล่อยรายการที่ครบเวลา เรียกก่อนทุกคำขอ (server/db.js) จึงว่างทันทีแม้งานเบื้องหลังหยุดอยู่
--   เวลาทั้งหมดเป็นเวลาของฐานข้อมูล อ่านหลังล็อกแถวการจองแล้ว การจ่ายกับการปล่อยที่มาพร้อมกันจึงได้ผลเดียว
--   การจ่ายค่าเช่าออนไลน์เดิม (payment_mode = pay_now, pay.booking_checkouts, 0050) ไม่เปลี่ยน และยังปิดอยู่

BEGIN;

-- ---------- 1) สถานะ ----------
ALTER TABLE booking.bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN ('awaiting_payment', 'payment_expired', 'confirmed', 'picked_up', 'returned', 'cancelled', 'no_show'));
ALTER TABLE booking.bookings ADD COLUMN unconfirmed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN booking.bookings.unconfirmed IS 'true = ยังไม่เคยยืนยัน เพราะยังไม่ได้จ่ายค่าจอง (รอจ่าย หมดเวลาจ่าย หรือยกเลิกก่อนจ่าย) · ร้านไม่เห็นแถวนี้ และไม่นับเป็นการจองในรายงาน (0088)';
ALTER TABLE booking.bookings ADD CONSTRAINT bookings_unconfirmed_check
  CHECK (CASE WHEN unconfirmed THEN status IN ('awaiting_payment', 'payment_expired', 'cancelled') ELSE status <> 'payment_expired' END);
ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled',
  'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added', 'package_dropped', 'payment_confirmed', 'payment_expired'));
-- รอจ่ายได้หลายการจองพร้อมกันแล้ว (เพดาน 3 การจองตรวจใน API) · ของจ่ายค่าเช่าออนไลน์เดิมยังทีละ 1
DROP INDEX booking.booking_one_pending_payment;
CREATE UNIQUE INDEX booking_one_pending_payment ON booking.bookings (customer_id) WHERE status = 'awaiting_payment' AND NOT unconfirmed;
CREATE INDEX bookings_held_idx ON booking.bookings (id) WHERE status = 'awaiting_payment' AND unconfirmed;   -- แถวน้อยเสมอ: expire_due ดูทุกคำขอ

ALTER TABLE tour.bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE tour.bookings ADD CONSTRAINT bookings_status_check CHECK (status IN ('awaiting_payment', 'payment_expired', 'confirmed', 'attended', 'cancelled', 'no_show'));
ALTER TABLE tour.bookings ADD COLUMN unconfirmed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN tour.bookings.unconfirmed IS 'true = จองพร้อมรถที่ยังไม่ได้จ่ายค่าจอง จึงยังไม่เคยยืนยัน · ใช้กติกาเดียวกับ booking.bookings.unconfirmed (0088)';
ALTER TABLE tour.bookings ADD CONSTRAINT tour_bookings_unconfirmed_check
  CHECK (CASE WHEN unconfirmed THEN status IN ('awaiting_payment', 'payment_expired', 'cancelled') AND bike_booking_id IS NOT NULL
              ELSE status NOT IN ('awaiting_payment', 'payment_expired') END);

-- ---------- 2) เวลาหมดอายุและการจ่ายค่าจอง ----------
ALTER TABLE booking.booking_fees
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN paid_at timestamptz,
  ADD COLUMN paid_amount bigint CHECK (paid_amount >= 0),
  ADD COLUMN paid_via text CHECK (paid_via IN ('simulated')),
  ADD CONSTRAINT booking_fees_paid CHECK (num_nulls(paid_at, paid_amount, paid_via) IN (0, 3));
COMMENT ON COLUMN booking.booking_fees.expires_at IS 'ต้องจ่ายก่อนเวลานี้ (เวลาจอง + booking.hold_minutes ณ ตอนจอง) ถึงเวลานี้พอดี = หมดเวลา · แก้ภายหลังไม่ได้ · Null = จองก่อนมีการกันรถระหว่างรอจ่าย (0088)';
COMMENT ON COLUMN booking.booking_fees.paid_at IS 'จ่ายค่าจองเมื่อ · Null = ยังไม่ได้จ่าย (0088)';
COMMENT ON COLUMN booking.booking_fees.paid_amount IS 'ยอดที่จ่ายจริง (สตางค์) (0088)';
COMMENT ON COLUMN booking.booking_fees.paid_via IS 'จ่ายทางไหน · simulated = จำลองบนเครื่องทดลอง ไม่มีเงินจริง · Null = ยังไม่ได้จ่าย (0088)';
-- API เขียนข้อมูลการจ่ายเองไม่ได้ทั้งตอนสร้างและตอนแก้: ผ่าน booking.confirm_paid และ booking.move_fee เท่านั้น
REVOKE INSERT ON booking.booking_fees FROM chounngang_app;
GRANT INSERT (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, expires_at)
  ON booking.booking_fees TO chounngang_app;

/* ยังจ่ายได้หรือไม่: ก่อนเวลาหมดอายุเท่านั้น ถึงเวลาพอดี = หมดเวลา · ที่เดียวที่ตัดสินเรื่องนี้ */
CREATE FUNCTION booking.hold_open(p_expires timestamptz, p_at timestamptz DEFAULT clock_timestamp()) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT p_at < p_expires $$;
COMMENT ON FUNCTION booking.hold_open(timestamptz, timestamptz) IS 'ยังอยู่ในเวลาจ่ายค่าจองหรือไม่ (0088) · ถึงเวลาหมดอายุพอดี = ไม่อยู่แล้ว';

CREATE FUNCTION booking.guard_unconfirmed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.unconfirmed AND NOT NEW.unconfirmed AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
    RAISE EXCEPTION 'confirmed_only_when_paid' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.guard_unconfirmed() IS 'การจองที่รอจ่ายยืนยันได้ผ่าน booking.confirm_paid เท่านั้น ไม่มี role ใดแก้คอลัมน์ unconfirmed เองได้ (0088)';
CREATE TRIGGER bookings_guard_unconfirmed BEFORE UPDATE OF unconfirmed ON booking.bookings FOR EACH ROW EXECUTE FUNCTION booking.guard_unconfirmed();
CREATE TRIGGER tour_bookings_guard_unconfirmed BEFORE UPDATE OF unconfirmed ON tour.bookings FOR EACH ROW EXECUTE FUNCTION booking.guard_unconfirmed();

-- ---------- 3) รถและที่นั่ง ----------
/* ล็อกแถวปฏิทินของการจองตามลำดับเดียวกันเสมอ (รถ แล้ววัน) การจองกับการปล่อยที่มาพร้อมกันจึงรอกัน ไม่ล็อกไขว้กัน */
CREATE FUNCTION booking.lock_days(p_booking uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT 1 FROM shop.inventory_days d
   WHERE d.fleet_line_id IN (SELECT i.fleet_line_id FROM booking.booking_items i WHERE i.booking_id = p_booking)
     AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days) FROM booking.bookings b WHERE b.id = p_booking)
   ORDER BY d.fleet_line_id, d.day FOR UPDATE
$$;
CREATE FUNCTION booking.give_back(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM booking.lock_days(p_booking);
  UPDATE shop.inventory_days d SET units_sold = greatest(0, d.units_sold - it.qty)
    FROM (SELECT fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id) it
   WHERE d.fleet_line_id = it.fleet_line_id
     AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days) FROM booking.bookings b WHERE b.id = p_booking);
END $$;

-- เหมือนเดิม (0002) เพิ่มการจองที่รอจ่าย และลำดับการล็อก
CREATE OR REPLACE FUNCTION booking.take_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record; n int;
BEGIN
  SELECT id, customer_id, pick_at, rental_days, status, unconfirmed, (xmin = pg_current_xact_id()::xid) AS fresh
    INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM app.user_id() OR NOT b.fresh
     OR NOT (b.status = 'confirmed' OR (b.status = 'awaiting_payment' AND b.unconfirmed)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM booking.lock_days(p_booking);
  FOR it IN SELECT fleet_line_id, quantity FROM booking.booking_items WHERE booking_id = p_booking ORDER BY id LOOP
    UPDATE shop.inventory_days d SET units_sold = d.units_sold + it.quantity
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days))
       AND NOT d.stop_sell AND d.archived_at IS NULL
       AND d.units_total - d.units_sold - d.units_blocked >= it.quantity;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> b.rental_days THEN
      RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', DETAIL = it.fleet_line_id::text;
    END IF;
  END LOOP;
END $$;

-- เหมือนเดิม (0057) ใช้ give_back ร่วมกับการหมดเวลา
CREATE OR REPLACE FUNCTION booking.release_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, shop_id, customer_id, status, (xmin = pg_current_xact_id()::xid) AS fresh
    INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT b.fresh OR b.status NOT IN ('cancelled', 'no_show')
     OR NOT (session_user = 'chounngang_admin' OR b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM booking.give_back(p_booking);
END $$;

-- เหมือนเดิม (0024) เพิ่มทริปที่รอจ่ายพร้อมรถ
CREATE OR REPLACE FUNCTION tour.take_seats(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; n int;
BEGIN
  SELECT tb.id, tb.customer_id, tb.departure_id, tb.day, tb.units, tb.shop_id, tb.status, (tb.xmin = pg_current_xact_id()::xid) AS fresh,
         coalesce(d.seats, t.seats) AS cap, t.status AS trip_status, d.archived_at AS gone, d.weekdays
    INTO b FROM tour.bookings tb JOIN tour.departures d ON d.id = tb.departure_id JOIN tour.trips t ON t.id = tb.trip_id
   WHERE tb.id = p_booking;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM app.user_id() OR NOT b.fresh OR b.status NOT IN ('confirmed', 'awaiting_payment') THEN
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

/* จบการกันของการจองที่รอจ่าย (ผู้เรียกล็อกแถวและตรวจแล้ว): เปลี่ยนสถานะ คืนรถและที่นั่งทริปที่จองพร้อมกันครั้งเดียว */
CREATE FUNCTION booking.end_hold(p_booking uuid, p_status text, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_gone boolean := p_status = 'cancelled'; t record;
BEGIN
  UPDATE booking.bookings SET status = p_status, cancelled_at = CASE WHEN v_gone THEN now() END, cancelled_by = CASE WHEN v_gone THEN 'guest' END,
         cancel_reason = p_reason, cancel_fee = CASE WHEN v_gone THEN 0 END
   WHERE id = p_booking AND status = 'awaiting_payment' AND unconfirmed;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_held' USING ERRCODE = '55000'; END IF;
  PERFORM booking.give_back(p_booking);
  FOR t IN SELECT id, departure_id, day, units FROM tour.bookings WHERE bike_booking_id = p_booking AND status = 'awaiting_payment' ORDER BY departure_id, day, id FOR UPDATE LOOP
    UPDATE tour.bookings SET status = p_status, cancelled_at = CASE WHEN v_gone THEN now() END, cancelled_by = CASE WHEN v_gone THEN 'guest' END, cancel_reason = p_reason WHERE id = t.id;
    UPDATE tour.departure_days SET seats_sold = greatest(0, seats_sold - t.units) WHERE departure_id = t.departure_id AND day = t.day;
  END LOOP;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
  SELECT b.shop_id, b.id, p_status, CASE WHEN v_gone THEN 'guest' ELSE 'system' END, '{"status":"awaiting_payment"}'::jsonb, jsonb_build_object('status', p_status)
    FROM booking.bookings b WHERE b.id = p_booking;
END $$;

/* ปล่อย 1 การจองที่ครบเวลาแล้ว · อีเมลและกระดิ่งถึงลูกค้าอยู่ในธุรกรรมเดียวกัน จึงมีอย่างละ 1 เสมอ ร้านไม่ได้รับอะไร */
CREATE FUNCTION booking.expire_one(p_booking uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; v_expires timestamptz; v_en boolean;
BEGIN
  SELECT id, shop_id, customer_id, ref_no, status, unconfirmed, pick_at, return_at, rental_days INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT expires_at INTO v_expires FROM booking.booking_fees WHERE booking_id = p_booking;
  IF b.id IS NULL OR b.status <> 'awaiting_payment' OR NOT b.unconfirmed OR booking.hold_open(v_expires) IS NOT FALSE THEN RETURN false; END IF;
  PERFORM booking.end_hold(p_booking, 'payment_expired');
  v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = b.customer_id), false);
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

CREATE FUNCTION booking.expire_due() RETURNS int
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
  RETURN n;
END $$;
COMMENT ON FUNCTION booking.expire_due() IS 'ปล่อยทุกการจองที่ครบเวลาจ่ายค่าจองแล้ว (0088) · API เรียกก่อนทุกคำขอ และงานเบื้องหลังเรียกเป็นระยะเพื่อส่งอีเมล · คืนจำนวนที่ปล่อย';

/* ลูกค้ายกเลิกระหว่างรอจ่าย → 'done' หรือสถานะปัจจุบันเมื่อจบไปแล้ว (ไม่เปลี่ยนอะไร) · Null = ไม่ใช่การจองที่รอจ่ายค่าจองของคนนี้ */
CREATE FUNCTION booking.cancel_hold(p_booking uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, status, unconfirmed INTO b FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id() FOR UPDATE;
  IF b.id IS NULL OR NOT b.unconfirmed THEN RETURN NULL; END IF;
  IF b.status <> 'awaiting_payment' THEN RETURN b.status; END IF;
  IF booking.hold_open((SELECT expires_at FROM booking.booking_fees WHERE booking_id = p_booking)) IS NOT TRUE THEN RETURN 'payment_expired'; END IF;
  PERFORM booking.end_hold(p_booking, 'cancelled', p_reason);
  RETURN 'done';
END $$;

/* ได้รับค่าจองแล้ว: ยืนยันการจองและทริปที่จองพร้อมกัน · ทางเดียวที่การจองที่รอจ่ายจะยืนยันได้
   → confirmed · already (จ่ายไปแล้ว ไม่ทำซ้ำ) · amount_mismatch · unknown · หรือสถานะที่จบไปแล้ว (payment_expired, cancelled) ซึ่งไม่เปลี่ยนอะไร */
CREATE FUNCTION booking.confirm_paid(p_booking uuid, p_amount bigint, p_via text, p_pin_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; f record; v_now timestamptz;
BEGIN
  SELECT id, shop_id, status, unconfirmed INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT fee_amount, expires_at, paid_at INTO f FROM booking.booking_fees WHERE booking_id = p_booking FOR UPDATE;
  v_now := clock_timestamp();   -- หลังได้ล็อกแล้ว: เวลาเดียวกันนี้ทั้งตัดสินและบันทึก
  IF b.id IS NULL OR f.fee_amount IS NULL THEN RETURN 'unknown'; END IF;
  IF f.paid_at IS NOT NULL THEN RETURN 'already'; END IF;
  IF NOT b.unconfirmed THEN RETURN 'unknown'; END IF;
  IF b.status <> 'awaiting_payment' THEN RETURN b.status; END IF;
  IF booking.hold_open(f.expires_at, v_now) IS NOT TRUE THEN RETURN 'payment_expired'; END IF;
  IF p_amount IS DISTINCT FROM f.fee_amount THEN RETURN 'amount_mismatch'; END IF;
  UPDATE booking.bookings SET status = 'confirmed', unconfirmed = false, pin_hash = p_pin_hash WHERE id = p_booking;
  UPDATE booking.booking_fees SET paid_at = v_now, paid_amount = p_amount, paid_via = p_via WHERE booking_id = p_booking;
  UPDATE tour.bookings SET status = 'confirmed', unconfirmed = false WHERE bike_booking_id = p_booking AND status = 'awaiting_payment';
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (b.shop_id, p_booking, 'payment_confirmed', 'system', '{"status":"confirmed"}');   -- ไม่มียอด: ร้านอ่านประวัติได้
  RETURN 'confirmed';
END $$;

/* ย้ายร้านเพราะร้านแรกไม่มีรถ: ค่าจองไปกับการจองใหม่ทั้งเงื่อนไข ยอด และการจ่าย · ไม่มีค่าจอง (การจองเก่า) = ไม่มีเหมือนเดิม */
CREATE FUNCTION booking.move_fee(p_from uuid, p_to uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM booking.bookings o JOIN booking.bookings n ON n.customer_id = o.customer_id
                  WHERE o.id = p_from AND n.id = p_to AND o.id <> n.id AND o.customer_id = app.user_id() AND o.status = 'confirmed' AND n.status = 'confirmed'
                    AND n.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO booking.booking_fees (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
                                    expires_at, paid_at, paid_amount, paid_via)
  SELECT p_to, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
         expires_at, paid_at, paid_amount, paid_via FROM booking.booking_fees WHERE booking_id = p_from;
END $$;

/* ร้านปิดรอบทริป (คลื่นลม): ทริปที่รอจ่ายพร้อมรถในรอบนั้นถูกยกเลิกด้วย ลูกค้าได้อีเมลและกระดิ่ง ส่วนรถยังรอจ่ายต่อได้
   ทำในฐานข้อมูลเพราะร้านอ่านแถวที่ยังไม่ยืนยันไม่ได้ · คืนจำนวนที่ยกเลิก */
CREATE FUNCTION tour.drop_held(p_departure uuid, p_day date, p_reason text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t record; n int := 0; v_en boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tour.departures d WHERE d.id = p_departure AND d.shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tb.*, tr.title_th, tr.title_en, tr.category, tr.pricing, coalesce(nullif(tr.meeting_point_en, ''), tr.meeting_point_th) AS meet_en, tr.meeting_point_th AS meet_th,
                  s.name_th AS shop_th, coalesce(nullif(s.name_en, ''), s.name_th) AS shop_en, to_char(d.start_time, 'HH24:MI') AS t_from, to_char(d.end_time, 'HH24:MI') AS t_to, d.label_th, d.label_en
             FROM tour.bookings tb JOIN tour.trips tr ON tr.id = tb.trip_id JOIN tour.departures d ON d.id = tb.departure_id JOIN shop.shops s ON s.id = tb.shop_id
            WHERE tb.departure_id = p_departure AND tb.day = p_day AND tb.status = 'awaiting_payment' ORDER BY tb.id FOR UPDATE OF tb LOOP
    UPDATE tour.bookings SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = p_reason WHERE id = t.id;
    UPDATE tour.departure_days SET seats_sold = greatest(0, seats_sold - t.units) WHERE departure_id = p_departure AND day = p_day;
    v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = t.customer_id), false);
    INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload) VALUES ('email.tour_cancelled', 'tour.bookings', t.id, jsonb_build_object(
      'to', t.email, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END, 'ref', t.ref_no, 'name', t.first_name, 'title', CASE WHEN v_en THEN coalesce(nullif(t.title_en, ''), t.title_th) ELSE t.title_th END,
      'category', t.category, 'shop', jsonb_build_object('name', CASE WHEN v_en THEN t.shop_en ELSE t.shop_th END), 'startAt', t.start_at, 'start', t.t_from, 'end', t.t_to,
      'label', CASE WHEN v_en THEN t.label_en ELSE t.label_th END, 'meeting', CASE WHEN v_en THEN t.meet_en ELSE t.meet_th END, 'adults', t.adults, 'children', t.children, 'pricing', t.pricing,
      'total', t.total_amount, 'cancelledBy', 'shop', 'cancelReason', p_reason));
    INSERT INTO core.notifications (user_id, kind, title, body, link, created_by) VALUES (t.customer_id, 'booking',
      left(CASE WHEN v_en THEN 'The organiser cancelled a trip in your booking: ' || coalesce(nullif(t.title_en, ''), t.title_th) ELSE 'ผู้จัดยกเลิกทริปที่จองพร้อมรถ: ' || t.title_th END, 200),
      left(CASE WHEN v_en THEN 'Reason: ' ELSE 'เหตุผล: ' END || p_reason, 1000), '#/tours/booking/' || t.ref_no, app.user_id());
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION tour.drop_held(uuid, date, text), booking.hold_open(timestamptz, timestamptz), booking.lock_days(uuid), booking.give_back(uuid), booking.end_hold(uuid, text, text), booking.expire_one(uuid),
  booking.expire_due(), booking.cancel_hold(uuid, text), booking.confirm_paid(uuid, bigint, text, text), booking.move_fee(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.hold_open(timestamptz, timestamptz), booking.expire_due() TO chounngang_app, chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION booking.cancel_hold(uuid, text), booking.move_fee(uuid, uuid), tour.drop_held(uuid, date, text) TO chounngang_app;
GRANT EXECUTE ON FUNCTION booking.confirm_paid(uuid, bigint, text, text) TO chounngang_worker;
GRANT UPDATE (pin_hash) ON tour.bookings TO chounngang_worker;   -- PIN ของทริปสร้างตอนยืนยัน เหมือน PIN ของรถ

-- ---------- 4) ร้านเห็นอะไรก่อนยืนยัน ----------
ALTER POLICY bookings_shop_member ON booking.bookings USING (shop_id = app.shop_id() AND app.is_member() AND NOT unconfirmed)
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND NOT unconfirmed);
ALTER POLICY booking_guests_shop_member ON booking.booking_guests USING (shop_id = app.shop_id() AND app.is_member()
  AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND NOT b.unconfirmed));
ALTER POLICY booking_items_shop_member ON booking.booking_items USING (shop_id = app.shop_id() AND app.is_member()
  AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND NOT b.unconfirmed));
ALTER POLICY booking_addons_shop_member ON booking.booking_addons USING (shop_id = app.shop_id() AND app.is_member()
  AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND NOT b.unconfirmed));
ALTER POLICY booking_events_shop_member ON booking.booking_events USING (shop_id = app.shop_id() AND app.is_member()
  AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND NOT b.unconfirmed));
ALTER POLICY tax_invoices_shop_read ON booking.tax_invoices USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')
  AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND NOT b.unconfirmed));
ALTER POLICY tour_bookings_shop_read ON tour.bookings USING (shop_id = app.shop_id() AND app.is_member() AND NOT unconfirmed);
-- ทริปที่จองพร้อมรถ: รถรอจ่าย ทริปก็รอจ่าย · รถยืนยันแล้วหรือจองทริปอย่างเดียว ยืนยันทันทีเหมือนเดิม
ALTER POLICY tour_bookings_own_insert ON tour.bookings WITH CHECK (customer_id = app.user_id() AND (
  (status = 'confirmed' AND NOT unconfirmed AND (bike_booking_id IS NULL OR EXISTS (SELECT 1 FROM booking.bookings bb WHERE bb.id = bike_booking_id AND bb.customer_id = app.user_id() AND NOT bb.unconfirmed)))
  OR (status = 'awaiting_payment' AND unconfirmed AND EXISTS (SELECT 1 FROM booking.bookings bb WHERE bb.id = bike_booking_id AND bb.customer_id = app.user_id() AND bb.unconfirmed AND bb.status = 'awaiting_payment'))));
ALTER POLICY tour_bookings_own_cancel ON tour.bookings USING (customer_id = app.user_id() AND status IN ('confirmed', 'awaiting_payment'));

/* รถที่ถูกกันระหว่างรอจ่าย เท่าที่ร้านเห็นได้: รุ่นรถ วันเวลา และชื่อที่ลูกค้าใช้ในแชต (ตัดนามสกุลที่กรอกตอนจองออกถ้ามีอยู่ในชื่อ)
   ไม่มีเลขการจอง นามสกุล เบอร์ อีเมล ที่ส่งรถ คำขอพิเศษ หรือยอดค่าจอง · p_ref: ร้านถามด้วยเลขที่มีอยู่แล้ว · หมดเวลาแล้วเห็นต่อ 7 วัน */
CREATE FUNCTION booking.shop_holds(p_ref text DEFAULT NULL)
RETURNS TABLE (status text, pick_at timestamptz, return_at timestamptz, rental_days smallint, bike_count smallint, bikes jsonb, customer text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.pick_at, b.return_at, b.rental_days::smallint, b.bike_count::smallint,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.code, 'modelName', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
         CASE WHEN g.last_name IS NOT NULL AND position(lower(btrim(g.last_name)) IN lower(u.display_name)) > 0 THEN split_part(btrim(u.display_name), ' ', 1) ELSE u.display_name END
    FROM booking.bookings b JOIN core.users u ON u.id = b.customer_id LEFT JOIN booking.booking_guests g ON g.booking_id = b.id
   WHERE b.shop_id = app.shop_id() AND app.is_member() AND b.unconfirmed AND b.archived_at IS NULL
     AND (b.status = 'awaiting_payment' OR (b.status = 'payment_expired' AND b.created_at > now() - interval '7 days'))
     AND (p_ref IS NULL OR b.ref_no = p_ref)
   ORDER BY b.status, b.pick_at, b.id LIMIT 200
$$;
COMMENT ON FUNCTION booking.shop_holds(text) IS 'การจองที่ยังไม่ยืนยันของร้านที่เปิดอยู่ เฉพาะรุ่นรถ วันเวลา สถานะ และชื่อในแชต (0088) · แถวเต็มร้านอ่านไม่ได้ (RLS)';
REVOKE ALL ON FUNCTION booking.shop_holds(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.shop_holds(text) TO chounngang_app;

-- อีเมลถึงร้านของการจองที่ยังไม่ยืนยัน: ไม่ออก ไม่ว่าใครเรียก
CREATE OR REPLACE FUNCTION booking.queue_shop_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; n int;
BEGIN
  SELECT id, shop_id, customer_id, unconfirmed INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.shop\_%' THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  IF b.unconfirmed THEN RETURN 0; END IF;   -- 0088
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
  SELECT id, shop_id, customer_id, unconfirmed INTO b FROM tour.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.shop\_tour\_%' THEN RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023'; END IF;
  IF b.unconfirmed THEN RETURN 0; END IF;   -- 0088
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT p_event, 'tour.bookings', p_booking, p_payload || jsonb_build_object('to', r.email)
  FROM shop.mail_to(b.shop_id, shop.notify_event(p_event)) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- "จองไปแล้ว N ครั้งใน 24 ชม." นับเฉพาะที่ยืนยัน (เหมือน 0017 นอกนั้น)
CREATE OR REPLACE FUNCTION booking.shop_recent_bookings(p_shop uuid, p_hours int DEFAULT 24) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT count(*)::int FROM booking.bookings b
   WHERE b.shop_id = p_shop AND b.status <> 'cancelled' AND NOT b.unconfirmed AND b.created_at > now() - make_interval(hours => least(greatest(p_hours, 1), 168)) $$;

-- ค้นการจองด้วยเลขและ PIN: ไม่ตอบการจองที่ยังไม่ยืนยัน (เหมือน 0010 นอกนั้น)
CREATE OR REPLACE FUNCTION booking.find_booking(p_ref text, p_pin_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT jsonb_build_object(
     'refNo', b.ref_no, 'status', b.status, 'pickAt', b.pick_at, 'returnAt', b.return_at, 'rentalDays', b.rental_days,
     'bikeCount', b.bike_count, 'totalAmount', b.total_amount, 'payAtShopAmount', b.pay_at_shop_amount, 'depositAmount', b.deposit_amount,
     'freeCancelUntil', b.free_cancel_until, 'deliveryAddress', b.delivery_address IS NOT NULL,
     'shop', jsonb_build_object('slug', s.slug, 'nameTh', s.name_th, 'nameEn', s.name_en, 'area', s.area_name, 'phone', s.phone,
                                'openTime', s.open_time, 'closeTime', s.close_time),
     'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
               FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
     -- the account to sign in with: enough to recognise it, not enough to read it
     'account', CASE WHEN u.email IS NOT NULL
                     THEN left(u.email::text, 1) || '•••' || substring(u.email::text from '@.*$')
                     WHEN u.phone IS NOT NULL THEN left(u.phone, 3) || ' •••• ' || right(u.phone, 4) END,
     'accountKind', CASE WHEN u.email IS NOT NULL THEN 'email' WHEN u.phone IS NOT NULL THEN 'phone' END)
   FROM booking.bookings b
   JOIN shop.shops s ON s.id = b.shop_id
   LEFT JOIN core.users u ON u.id = b.customer_id
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL AND NOT b.unconfirmed $$;

-- ---------- 5) ค่าตั้งค่า ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking.hold_minutes', 'booking', 'เวลาจ่ายค่าจอง', 'กันรถไว้ให้จ่ายค่าจองนานเท่านี้ ครบเวลาพอดีถือว่าหมดเวลา รถกลับมาว่างทันที · ใช้กับการจองใหม่ การจองที่รอจ่ายอยู่ใช้เวลาเดิม', 'integer', '15', '15', 1, 120, 'นาที', 5),
  ('booking.lead_hours', 'booking', 'จองล่วงหน้าขั้นต่ำ', 'ต้องกดยืนยันก่อนเวลารับรถอย่างน้อยเท่านี้ พอดีเวลานี้ยังจองได้ · ใช้กับการเลื่อนเวลารับรถให้เร็วขึ้นด้วย · 0 = จองได้จนถึงเวลารับรถ', 'integer', '1', '1', 0, 72, 'ชั่วโมง', 6);
-- เพดานนับการจองที่รอจ่ายด้วยแล้ว ไม่ใช่เฉพาะจ่ายที่ร้าน (เปลี่ยนแค่คำอธิบาย ค่าไม่เปลี่ยน)
UPDATE sys.settings SET name_th = replace(name_th, ' (จ่ายที่ร้าน)', '') WHERE key IN ('booking.max_open_bookings', 'booking.max_open_bikes', 'booking.max_open_bikes_per_shop');

COMMIT;
