-- 0100 ส่วนที่เกินวันต่อฟรี: การจองใหม่ที่ผูกกับการเช่าเดิม (KickRent รอบ 1 ชุดที่ 5 PR ที่สอง · สเปกข้อ 3.1)
--   การเช่า 1 ครั้ง = การจองแรก + ส่วนที่เกินต่อกันเป็นสาย (bookings.continues_id ชี้รายการก่อนหน้า · rental_id ชี้การจองแรก)
--   ร้านและลูกค้าเห็นเป็นการเช่าเดียวที่การจองแรก: return_at ของการจองแรกคือวันคืนล่าสุดของทั้งสายเสมอ ฐานข้อมูลเลื่อนให้เมื่อส่วนที่เกินจ่ายแล้วหรือถูกยกเลิก
--   สถานะของส่วนที่เกิน:
--     awaiting_payment  ลูกค้ากดจ่าย กันรถ 15 นาที วันคืนรถยังไม่เปลี่ยน
--     payment_expired   หมดเวลา หรือคืนรถไปก่อนจ่าย
--     confirmed         จ่ายแล้ว ยังไม่ถึงเวลาเริ่ม · รถอยู่กับลูกค้าแล้ว (picked_up_at = เวลาที่จ่าย)
--     picked_up         ถึงเวลาเริ่ม (booking.expire_due เปลี่ยนให้ก่อนทุกคำขอ) ไม่มีใครต้องกด
--     returned          ปิดพร้อมการจองแรกครั้งเดียว · returned_at ว่าง = คืนรถก่อนส่วนนี้เริ่ม ร้านไม่ได้รับค่าเช่าส่วนนี้ จึงไม่อยู่ในใบแจ้งหนี้และรายงานค่าคอม
--     cancelled         ทีมงานยกเลิกก่อนเริ่ม หรือลูกค้าเลิกก่อนจ่าย
--   สิ่งที่ทำกับส่วนที่เกินไม่ได้ ปฏิเสธที่นี่ ไม่ว่าคำขอมาจากโค้ดรุ่นไหน

BEGIN;

ALTER TABLE booking.bookings
  ADD COLUMN continues_id uuid REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  ADD COLUMN rental_id uuid REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  ADD COLUMN held_days date[],
  ADD CONSTRAINT bookings_part_check CHECK (num_nonnulls(continues_id, rental_id, held_days) IN (0, 3) AND id IS DISTINCT FROM continues_id AND id IS DISTINCT FROM rental_id
    AND (held_days IS NULL OR cardinality(held_days) = rental_days));
COMMENT ON COLUMN booking.bookings.continues_id IS 'ส่วนที่เกินวันต่อฟรี: ต่อจากการจองไหน (0100) · Null = การจองปกติ นับเป็นการเช่า 1 ครั้ง';
COMMENT ON COLUMN booking.bookings.rental_id IS 'ส่วนที่เกินวันต่อฟรี: การจองแรกของการเช่านี้ (0100) · Null = การจองปกติ';
COMMENT ON COLUMN booking.bookings.held_days IS 'ส่วนที่เกินวันต่อฟรี: วันในปฏิทินรถของส่วนนี้ เท่ากับ rental_days ต่อจากวันสุดท้ายที่การเช่ากันไว้ (0100) · Null = คิดจาก pick_at และ rental_days';
COMMENT ON COLUMN booking.bookings.return_at IS 'วันเวลาคืนรถล่าสุดของการเช่า · ร้านยืนยันวันต่อฟรี (0099) หรือส่วนที่เกินจ่ายแล้ว (0100) เลื่อนตาม · ของส่วนที่เกิน = เวลาสิ้นสุดส่วนนั้น';
COMMENT ON COLUMN booking.bookings.returned_at IS 'เวลาที่คืนรถ · คืนรถแล้วแต่ช่องนี้ว่าง = ส่วนที่เกินที่ยังไม่เริ่มตอนคืนรถ ร้านไม่ได้รับค่าเช่าส่วนนี้ (0100)';
-- ต่อจากรายการหนึ่งได้ 1 รายการที่ยังมีผล จึงไม่แตกแขนง · ต่อได้เฉพาะรายการที่มีอยู่แล้วและแก้ภายหลังไม่ได้ จึงไม่วน
CREATE UNIQUE INDEX bookings_one_next ON booking.bookings (continues_id) WHERE continues_id IS NOT NULL AND status NOT IN ('cancelled', 'payment_expired');
CREATE INDEX bookings_rental_idx ON booking.bookings (rental_id, pick_at) WHERE rental_id IS NOT NULL;
CREATE INDEX bookings_part_due_idx ON booking.bookings (pick_at) WHERE continues_id IS NOT NULL AND status = 'confirmed';

ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled',
  'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added', 'package_dropped', 'payment_confirmed', 'payment_expired',
  'cannot_supply', 'no_show_undone', 'extension_asked', 'extension_ended', 'part_added', 'part_removed'));

-- ---------- การเช่า: ที่เดียวที่บอกว่าอะไรอยู่ด้วยกัน ----------
/* การเช่าของการจองนี้ ไม่ว่าเป็นการจองแรกหรือส่วนที่เกิน
   root_id     การจองแรก · own_end เวลาสิ้นสุดของการจองแรกเอง (รวมวันต่อฟรี) · return_at วันคืนล่าสุดของทั้งการเช่า
   parts       ทุกการจองในสายที่มีผล (จ่ายแล้ว) เรียงตามเวลา การจองแรกมาก่อน · last_id รายการท้าย · waiting_id ส่วนที่รอจ่าย
   ยอดต่อ 1 การเช่านับที่ root_id เท่านั้น · อ่านตามสิทธิ์ของผู้เรียก ร้านจึงไม่เห็น waiting_id */
CREATE FUNCTION booking.rental_of(p_booking uuid) RETURNS TABLE (root_id uuid, own_end timestamptz, return_at timestamptz, parts uuid[], last_id uuid, waiting_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT r.id, coalesce(p.first_at, r.return_at), r.return_at, r.id || coalesce(p.ids, '{}'), coalesce(p.ids[cardinality(p.ids)], r.id),
         (SELECT w.id FROM booking.bookings w WHERE w.rental_id = r.id AND w.status = 'awaiting_payment')
    FROM booking.bookings b JOIN booking.bookings r ON r.id = coalesce(b.rental_id, b.id),
         LATERAL (SELECT min(x.pick_at) AS first_at, array_agg(x.id ORDER BY x.pick_at) AS ids FROM booking.bookings x WHERE x.rental_id = r.id AND x.status IN ('confirmed', 'picked_up', 'returned')) p
   WHERE b.id = p_booking
$$;
COMMENT ON FUNCTION booking.rental_of(uuid) IS 'การเช่าที่การจองนี้อยู่: การจองแรก วันคืนล่าสุด และทุกส่วนที่มีผล (0100) · ที่เดียวที่ตอบเรื่องนี้';

-- เหมือน 0099 ส่วนที่เกินใช้วันที่เก็บไว้
CREATE OR REPLACE FUNCTION booking.held_dates(p_booking uuid) RETURNS SETOF date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT unnest(coalesce(b.held_days, ARRAY(SELECT booking.rental_dates(b.pick_at, b.rental_days)))) FROM booking.bookings b WHERE b.id = p_booking
  UNION SELECT unnest(e.held_days) FROM booking.extensions e WHERE e.booking_id = p_booking AND e.status = 'accepted'
$$;
/* ทุกวันที่ทั้งการเช่ากันรถไว้ รวมส่วนที่รอจ่าย */
CREATE FUNCTION booking.rental_held(p_root uuid) RETURNS SETOF date
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT booking.held_dates(b.id) FROM booking.bookings b WHERE b.id = p_root OR (b.rental_id = p_root AND b.status IN ('awaiting_payment', 'confirmed', 'picked_up', 'returned'))
$$;
COMMENT ON FUNCTION booking.rental_held(uuid) IS 'ทุกวันที่การเช่านี้กันรถไว้ การจองแรก วันต่อฟรี และส่วนที่เกิน รวมที่รอจ่าย (0100)';

-- เหมือน 0093 ใช้วันจาก held_dates · ส่วนที่เกินต้องเป็นรถชุดเดียวกับการจองแรก
CREATE OR REPLACE FUNCTION booking.take_units(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record; n int; v_days date[] := ARRAY(SELECT booking.held_dates(p_booking));
BEGIN
  SELECT rental_id, rental_days INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.rental_id IS NOT NULL AND (SELECT jsonb_agg(jsonb_build_array(fleet_line_id, q) ORDER BY fleet_line_id) FROM (SELECT fleet_line_id, sum(quantity) AS q FROM booking.booking_items WHERE booking_id = p_booking GROUP BY 1) x)
       IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array(fleet_line_id, q) ORDER BY fleet_line_id) FROM (SELECT fleet_line_id, sum(quantity) AS q FROM booking.booking_items WHERE booking_id = b.rental_id GROUP BY 1) x) THEN
    RAISE EXCEPTION 'part_other_bikes' USING ERRCODE = '42501';
  END IF;
  PERFORM booking.lock_days(p_booking);
  FOR it IN SELECT fleet_line_id, quantity FROM booking.booking_items WHERE booking_id = p_booking ORDER BY id LOOP
    UPDATE shop.inventory_days d SET units_sold = d.units_sold + it.quantity
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day = ANY (v_days)
       AND NOT d.stop_sell AND d.archived_at IS NULL
       AND d.units_total - d.units_sold - d.units_blocked >= it.quantity;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> b.rental_days THEN
      RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', DETAIL = it.fleet_line_id::text;
    END IF;
  END LOOP;
END $$;

-- ---------- สร้างส่วนที่เกิน ----------
/* วันฟรีที่เหลือของการจองแรก */
CREATE FUNCTION booking.free_left(p_root uuid) RETURNS int
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT greatest(0, floor(b.rental_days * b.extend_free_times)::int - coalesce((SELECT sum(e.days) FROM booking.extensions e WHERE e.booking_id = b.id AND e.status = 'accepted'), 0)::int)
    FROM booking.bookings b WHERE b.id = p_root
$$;
/* ผู้สร้างบอกแค่ rental_id ที่เหลือฐานข้อมูลตรวจและเติมเอง: การจองที่ไม่ได้ต่อจากการเช่าที่กำลังขี่อยู่จริงจึงได้ข้อยกเว้น (เพดาน จองล่วงหน้า วันขั้นต่ำ ครึ่งราคา) ไม่ได้
   ล็อกการจองแรกก่อนเสมอ แล้วจึงถึงปฏิทินรถ */
CREATE FUNCTION booking.new_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.bookings; t record; v_code text; v_from date;
BEGIN
  SELECT * INTO r FROM booking.bookings WHERE id = NEW.rental_id FOR UPDATE;
  IF r.id IS NULL OR r.rental_id IS NOT NULL OR r.customer_id IS DISTINCT FROM NEW.customer_id OR r.shop_id <> NEW.shop_id OR r.bike_count <> NEW.bike_count OR NEW.payment_mode <> 'at_shop' OR NEW.package_id IS NOT NULL
     OR NEW.status <> 'awaiting_payment' OR NOT NEW.unconfirmed OR app.shop_id() IS NOT NULL OR r.customer_id IS DISTINCT FROM app.user_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM booking.rental_of(r.id);
  NEW.pick_at := r.return_at;   -- เริ่มตรงเวลาที่การเช่าหมดเสมอ
  v_code := CASE
    WHEN r.status <> 'picked_up' THEN 'extension_not_riding'
    WHEN clock_timestamp() >= r.return_at THEN 'extension_too_late'
    WHEN t.waiting_id IS NOT NULL THEN 'part_waiting'
    WHEN EXISTS (SELECT 1 FROM booking.extensions e WHERE e.booking_id = r.id AND e.status = 'waiting') THEN 'extension_waiting'
    WHEN booking.free_left(r.id) > 0 THEN 'part_free_first'
    WHEN NEW.return_at <= NEW.pick_at OR NEW.rental_days <> ceil(extract(epoch FROM NEW.return_at - NEW.pick_at) / 86400) THEN 'extension_terms' END;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  SELECT max(d) + 1 INTO v_from FROM booking.rental_held(r.id) d;
  NEW.continues_id := t.last_id;
  NEW.held_days := ARRAY(SELECT v_from + n FROM generate_series(0, NEW.rental_days - 1) n);
  NEW.extend_free_times := 0; NEW.free_cancel_until := NULL; NEW.deposit_amount := 0;
  NEW.reminded_pickup_at := now(); NEW.reminded_return_at := now(); NEW.review_asked_at := now();   -- เตือนและชวนรีวิวที่การจองแรกที่เดียว แม้ใช้โค้ดรุ่นก่อน
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.new_part() IS 'ส่วนที่เกินวันต่อฟรี: ต่อได้เฉพาะการเช่าของลูกค้าคนนั้นที่กำลังขี่อยู่และใช้วันฟรีครบแล้ว (0100)';
-- ชื่อเรียงหลัง bookings_extend_terms (0099) ซึ่งเก็บเพดานวันฟรี จึงเขียนทับเป็น 0 ได้
CREATE TRIGGER bookings_new_part BEFORE INSERT ON booking.bookings FOR EACH ROW WHEN (NEW.rental_id IS NOT NULL OR NEW.continues_id IS NOT NULL OR NEW.held_days IS NOT NULL) EXECUTE FUNCTION booking.new_part();

-- ---------- สิ่งที่ทำกับส่วนที่เกินไม่ได้ ----------
CREATE FUNCTION booking.guard_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_code text; v_root text;
BEGIN
  IF (OLD.continues_id, OLD.rental_id, OLD.held_days) IS DISTINCT FROM (NEW.continues_id, NEW.rental_id, NEW.held_days) THEN RAISE EXCEPTION 'part_fixed' USING ERRCODE = '42501'; END IF;
  IF OLD.rental_id IS NULL THEN RETURN NEW; END IF;
  IF (OLD.pick_at, OLD.return_at, OLD.rental_days, OLD.bike_count, OLD.total_amount, OLD.customer_id, OLD.shop_id) IS DISTINCT FROM (NEW.pick_at, NEW.return_at, NEW.rental_days, NEW.bike_count, NEW.total_amount, NEW.customer_id, NEW.shop_id)
     OR NEW.cannot_supply_at IS NOT NULL OR NEW.moved_to_booking_id IS NOT NULL THEN v_code := 'part_fixed';
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'awaiting_payment' AND NEW.status IN ('confirmed', 'payment_expired', 'cancelled')) THEN
    SELECT status INTO v_root FROM booking.bookings WHERE id = OLD.rental_id;
    v_code := CASE
      WHEN OLD.status IN ('confirmed', 'picked_up') AND NEW.status = 'returned' AND v_root = 'returned' THEN NULL                 -- ปิดพร้อมการจองแรก
      WHEN OLD.status = 'confirmed' AND NEW.status = 'picked_up' AND v_root = 'picked_up' AND clock_timestamp() >= OLD.pick_at THEN NULL   -- ถึงเวลาเริ่ม
      WHEN OLD.status = 'confirmed' AND NEW.status = 'cancelled' AND session_user IN ('chounngang_admin', 'chounngang_worker') THEN
        CASE WHEN clock_timestamp() >= OLD.pick_at THEN 'part_started'
             WHEN EXISTS (SELECT 1 FROM booking.bookings n WHERE n.continues_id = OLD.id AND n.status IN ('confirmed', 'picked_up')) THEN 'part_has_next' END
      ELSE 'part_fixed' END;
  END IF;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.guard_part() IS 'ส่วนที่เกินวันต่อฟรี: ยกเลิก เปลี่ยนวัน ไม่มารับ จัดรถไม่ได้ และเพิ่มยอดไม่ได้ · ทีมงานยกเลิกได้ก่อนเริ่มและเมื่อไม่มีส่วนถัดไปที่จ่ายแล้ว (0100)';
CREATE TRIGGER bookings_guard_part BEFORE UPDATE ON booking.bookings FOR EACH ROW
  WHEN (OLD.rental_id IS NOT NULL OR NEW.rental_id IS NOT NULL OR NEW.continues_id IS NOT NULL OR NEW.held_days IS NOT NULL) EXECUTE FUNCTION booking.guard_part();

/* แถวใหม่ที่ผูกกับการจองได้ แต่ผูกกับส่วนที่เกินไม่ได้: ทริป คำขอเปลี่ยนวัน วันต่อฟรี รีวิว และบันทึกส่งมอบ ไปที่การจองแรก */
CREATE FUNCTION booking.not_a_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM booking.bookings WHERE id = (to_jsonb(NEW) ->> TG_ARGV[0])::uuid AND rental_id IS NOT NULL) THEN RAISE EXCEPTION 'part_fixed' USING ERRCODE = 'P0001', HINT = 'part_fixed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tour_bookings_not_a_part BEFORE INSERT ON tour.bookings FOR EACH ROW WHEN (NEW.bike_booking_id IS NOT NULL) EXECUTE FUNCTION booking.not_a_part('bike_booking_id');
CREATE TRIGGER date_changes_not_a_part BEFORE INSERT ON booking.date_changes FOR EACH ROW EXECUTE FUNCTION booking.not_a_part('booking_id');
CREATE TRIGGER extensions_not_a_part BEFORE INSERT ON booking.extensions FOR EACH ROW EXECUTE FUNCTION booking.not_a_part('booking_id');
CREATE TRIGGER reviews_not_a_part BEFORE INSERT ON booking.reviews FOR EACH ROW EXECUTE FUNCTION booking.not_a_part('booking_id');
CREATE TRIGGER booking_handovers_not_a_part BEFORE INSERT ON booking.booking_handovers FOR EACH ROW EXECUTE FUNCTION booking.not_a_part('booking_id');
CREATE TRIGGER team_returns_not_a_part BEFORE INSERT ON booking.team_returns FOR EACH ROW EXECUTE FUNCTION booking.not_a_part('booking_id');

-- ---------- วันคืนรถของการเช่า ----------
/* จ่ายแล้ว: การจองแรกเลื่อนวันคืนไปเท่าส่วนนี้ · ทีมงานยกเลิก: กลับไปที่เวลาที่ส่วนนี้จะเริ่ม · คำเตือนตามวันใหม่เอง (bookings_remind_again 0094)
   ผู้เรียกล็อกการจองแรกไว้แล้ว */
CREATE FUNCTION booking.part_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_on boolean := NEW.status = 'confirmed'; v_was timestamptz; v_to timestamptz := CASE WHEN NEW.status = 'confirmed' THEN NEW.return_at ELSE NEW.pick_at END;
BEGIN
  SELECT return_at INTO v_was FROM booking.bookings WHERE id = NEW.rental_id;
  UPDATE booking.bookings SET return_at = v_to WHERE id = NEW.rental_id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)   -- ไม่มียอดค่าจอง: ร้านอ่านประวัติได้
  VALUES (NEW.shop_id, NEW.rental_id, CASE WHEN v_on THEN 'part_added' ELSE 'part_removed' END, CASE WHEN v_on THEN 'guest' ELSE 'platform' END, jsonb_build_object('returnAt', v_was),
          jsonb_build_object('returnAt', v_to, 'ref', NEW.ref_no, 'days', NEW.rental_days, 'amount', NEW.total_amount));
  RETURN NULL;
END $$;
CREATE TRIGGER bookings_part_moved AFTER UPDATE OF status ON booking.bookings FOR EACH ROW
  WHEN (NEW.rental_id IS NOT NULL AND ((OLD.status = 'awaiting_payment' AND NEW.status = 'confirmed') OR (OLD.status = 'confirmed' AND NEW.status = 'cancelled'))) EXECUTE FUNCTION booking.part_moved();

/* ก่อนยกเลิกส่วนที่จ่ายแล้ว: ส่วนถัดไปที่ยังรอจ่ายจบไปด้วย ยังไม่มีใครเสียเงิน */
CREATE FUNCTION booking.drop_next() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM booking.bookings WHERE continues_id = NEW.id AND status = 'awaiting_payment' FOR UPDATE;
  IF v_id IS NOT NULL THEN PERFORM booking.lock_these(NEW.id, ARRAY(SELECT booking.rental_held(NEW.rental_id))); PERFORM booking.end_hold(v_id, 'payment_expired'); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER bookings_drop_next AFTER UPDATE OF status ON booking.bookings FOR EACH ROW WHEN (NEW.rental_id IS NOT NULL AND OLD.status = 'confirmed' AND NEW.status = 'cancelled') EXECUTE FUNCTION booking.drop_next();

-- ---------- คืนรถครั้งเดียว ----------
/* เหมือน 0099 บวกทุกส่วนที่เกิน: การจองแรกถูกล็อกโดยผู้กดแล้ว ล็อกส่วนที่เกินต่อตามเวลา แล้วจึงปฏิทินรถทุกวันของการเช่าในคราวเดียว
   ที่รอจ่าย = หมดเวลา เงินที่เข้ามาทีหลังจึงเป็นเรื่องเดียวกับจ่ายหลังหมดเวลา · ที่จ่ายแล้ว = คืนรถแล้ว ไม่ใช่ยกเลิก จึงไม่มียอดคืน */
CREATE OR REPLACE FUNCTION booking.rental_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record; v_days date[]; v_parts boolean := false; v_free boolean;
BEGIN
  IF NEW.rental_id IS NOT NULL THEN RETURN NULL; END IF;   -- ส่วนที่เกินปิดโดยการจองแรกข้างล่างนี้
  PERFORM booking.end_extension(e.id, 'closed', CASE WHEN session_user = 'chounngang_admin' THEN 'platform' ELSE 'shop' END) FROM booking.extensions e WHERE e.booking_id = NEW.id AND e.status = 'waiting';
  PERFORM 1 FROM booking.bookings WHERE rental_id = NEW.id AND status IN ('awaiting_payment', 'confirmed', 'picked_up') ORDER BY pick_at, id FOR UPDATE;
  PERFORM booking.lock_these(NEW.id, ARRAY(SELECT booking.rental_held(NEW.id)));
  FOR x IN SELECT id, status, pick_at FROM booking.bookings WHERE rental_id = NEW.id AND status IN ('awaiting_payment', 'confirmed', 'picked_up') ORDER BY pick_at, id LOOP
    IF x.status = 'awaiting_payment' THEN PERFORM booking.end_hold(x.id, 'payment_expired'); CONTINUE; END IF;
    v_parts := true;
    UPDATE booking.bookings SET status = 'returned', returned_at = CASE WHEN x.pick_at < coalesce(NEW.returned_at, clock_timestamp()) THEN coalesce(NEW.returned_at, clock_timestamp()) END WHERE id = x.id;
  END LOOP;
  -- วันหลังจากวันที่คืนจริงกลับมาว่างเมื่อไร: การเช่าที่เคยต่อเท่านั้น (ที่ไม่เคยต่อเหมือนเดิม) · จะให้ทุกการเช่า แก้บรรทัดเดียวนี้เป็น true
  v_free := v_parts OR EXISTS (SELECT 1 FROM booking.extensions WHERE booking_id = NEW.id AND status = 'accepted');
  IF v_free THEN
    v_days := ARRAY(SELECT d FROM booking.rental_held(NEW.id) d WHERE d > (clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date);
    PERFORM booking.free_these(NEW.id, v_days);
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.rental_over() IS 'คืนรถแล้ว: จบคำขอเช่าต่อที่รออยู่ ปิดทุกส่วนที่เกิน และคืนวันที่เหลือของการเช่าที่เคยต่อ (0099, 0100)';

-- ---------- ตัวนับและแถวที่ร้านเห็น ----------
-- "จองไปแล้ว N ครั้งใน 24 ชม." นับการเช่า ไม่นับส่วนที่เกิน (เหมือน 0088 นอกนั้น)
CREATE OR REPLACE FUNCTION booking.shop_recent_bookings(p_shop uuid, p_hours int DEFAULT 24) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT count(*)::int FROM booking.bookings b
   WHERE b.shop_id = p_shop AND b.status <> 'cancelled' AND NOT b.unconfirmed AND b.rental_id IS NULL AND b.created_at > now() - make_interval(hours => least(greatest(p_hours, 1), 168)) $$;

/* เหมือน 0088 เพิ่มว่าเป็นส่วนที่เกินของการจองไหน: ร้านรู้จักการจองนั้นอยู่แล้ว ที่เหลือยังเห็นเท่าเดิม */
DROP FUNCTION booking.shop_holds(text);
CREATE FUNCTION booking.shop_holds(p_ref text DEFAULT NULL)
RETURNS TABLE (status text, pick_at timestamptz, return_at timestamptz, rental_days smallint, bike_count smallint, bikes jsonb, customer text, continues_ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.pick_at, b.return_at, b.rental_days::smallint, b.bike_count::smallint,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.code, 'modelName', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
         CASE WHEN g.last_name IS NOT NULL AND position(lower(btrim(g.last_name)) IN lower(u.display_name)) > 0 THEN split_part(btrim(u.display_name), ' ', 1) ELSE u.display_name END,
         (SELECT r.ref_no FROM booking.bookings r WHERE r.id = b.rental_id)
    FROM booking.bookings b JOIN core.users u ON u.id = b.customer_id LEFT JOIN booking.booking_guests g ON g.booking_id = b.id
   WHERE b.shop_id = app.shop_id() AND app.is_member() AND b.unconfirmed AND b.archived_at IS NULL
     AND (b.status = 'awaiting_payment' OR (b.status = 'payment_expired' AND b.rental_id IS NULL AND b.created_at > now() - interval '7 days'))
     AND (p_ref IS NULL OR b.ref_no = p_ref)
   ORDER BY b.status, b.pick_at, b.id LIMIT 200
$$;
COMMENT ON FUNCTION booking.shop_holds(text) IS 'การจองที่ยังไม่ยืนยันของร้านที่เปิดอยู่ เฉพาะรุ่นรถ วันเวลา สถานะ ชื่อในแชต และเลขการจองแรกของส่วนที่เกิน (0088, 0100) · แถวเต็มร้านอ่านไม่ได้';

REVOKE ALL ON FUNCTION booking.rental_of(uuid), booking.rental_held(uuid), booking.free_left(uuid), booking.new_part(), booking.guard_part(), booking.not_a_part(), booking.part_moved(), booking.drop_next(), booking.shop_holds(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.rental_of(uuid), booking.rental_held(uuid), booking.free_left(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;   -- อ่านตามสิทธิ์ของผู้เรียก
GRANT EXECUTE ON FUNCTION booking.shop_holds(text) TO chounngang_app;

COMMIT;
