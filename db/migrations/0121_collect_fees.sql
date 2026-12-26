-- 0121 รับค่าจองผ่านผู้ให้บริการ (KickRent รอบ 2 · สเปกข้อ 3.3, 3.13 และ 3.15) · ใช้กับสมุดบัญชี 0120
--   1) เรื่องที่แจ้งเก็บช่องทางและเวลาที่จ่ายจริง และลองทำใหม่เมื่อไร · ลิงก์เก็บว่าจะทำต่อและถามสถานะเมื่อไร
--   2) การจองหรือคำขอเลื่อนวันจบเมื่อไร ลิงก์ที่ยังจ่ายได้เป็น "กำลังปิด" ในธุรกรรมเดียวกัน ไม่ว่าใครทำให้จบ
--   3) booking.confirm_late: เงินที่มาช้ายืนยันการจองได้เมื่อครบทุกข้อ และได้รถกับที่นั่งทริปกลับมาครบ
--   4) paid_via ที่ไม่ใช่การจำลอง ต้องมีเงินที่ใช้กับการจองนั้นจริงและยอดตรงกัน ตรวจเมื่อ commit
--   5) ข้อความตอนหมดเวลา: ลูกค้าที่เคยได้ลิงก์อาจจ่ายไปแล้ว จึงไม่บอกว่ายังไม่มีการเก็บเงิน
--   ลำดับการล็อก: การจองแรกของการเช่า → การจอง → ค่าจองหรือคำขอเลื่อนวัน → ล็อกบัญชีลูกค้า (booking-open) → ลิงก์ → เงินที่เข้า → การคืน → ปฏิทินรถ → ที่นั่งทริป

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE booking.bookings, booking.booking_fees, booking.date_changes IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.fee_links, pay.provider_events IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
ALTER TABLE pay.provider_events ADD COLUMN method text CHECK (method ~ '^[A-Z_]{2,40}$'), ADD COLUMN happened_at timestamptz, ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
COMMENT ON COLUMN pay.provider_events.method IS 'ช่องทางจ่ายตามที่แจ้ง เช่น CARD, QR_PROMPT_PAY · Null = เรื่องนี้ไม่มี หรือได้รับก่อน 0121';
COMMENT ON COLUMN pay.provider_events.happened_at IS 'เวลาที่จ่ายหรือคืนสำเร็จตามผู้ให้บริการ · Null = เรื่องนี้ไม่มี หรือได้รับก่อน 0121';
COMMENT ON COLUMN pay.provider_events.next_attempt_at IS 'ทำได้ตั้งแต่เมื่อไร · เลื่อนออกทุกครั้งที่หยิบไปทำ ดับกลางทางจึงมีคนหยิบต่อ';
DROP INDEX pay.provider_events_waiting_idx;
CREATE INDEX provider_events_waiting_idx ON pay.provider_events (next_attempt_at) WHERE processed_at IS NULL;
DROP TRIGGER provider_events_1_guard ON pay.provider_events;
CREATE TRIGGER provider_events_1_guard BEFORE INSERT OR UPDATE ON pay.provider_events FOR EACH ROW EXECUTE FUNCTION pay.guard_row('attempts last_error next_attempt_at', 'processed_at', '', '', '', '');
GRANT INSERT (method, happened_at), UPDATE (next_attempt_at) ON pay.provider_events TO chounngang_worker;

ALTER TABLE pay.fee_links ADD COLUMN work_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN work_tries smallint NOT NULL DEFAULT 0 CHECK (work_tries >= 0),
  ADD COLUMN ask_at timestamptz, ADD COLUMN asked_at timestamptz, ADD COLUMN answered_at timestamptz, ADD COLUMN last_error text CHECK (last_error ~ '^[A-Za-z0-9_]{1,60}$');
COMMENT ON COLUMN pay.fee_links.work_at IS 'ขอลิงก์หรือสั่งปิดได้ตั้งแต่เมื่อไร · เลื่อนออกทุกครั้งที่หยิบไปทำ';
COMMENT ON COLUMN pay.fee_links.work_tries IS 'ขอลิงก์หรือสั่งปิดไปแล้วกี่ครั้ง';
COMMENT ON COLUMN pay.fee_links.ask_at IS 'ถามผู้ให้บริการว่ามีเงินเข้าไหมครั้งต่อไปเมื่อไร · Null = เลิกถามแล้ว';
COMMENT ON COLUMN pay.fee_links.asked_at IS 'ถามครั้งล่าสุดเมื่อ';
COMMENT ON COLUMN pay.fee_links.answered_at IS 'ได้คำตอบครั้งล่าสุดเมื่อ';
COMMENT ON COLUMN pay.fee_links.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด ไม่มีข้อความจากผู้ให้บริการ';
CREATE INDEX fee_links_work_idx ON pay.fee_links (work_at) WHERE status IN ('creating', 'closing');
CREATE INDEX fee_links_ask_idx ON pay.fee_links (ask_at) WHERE ask_at IS NOT NULL;
DROP TRIGGER fee_links_1_guard ON pay.fee_links;
CREATE TRIGGER fee_links_1_guard BEFORE INSERT OR UPDATE ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'work_at work_tries ask_at asked_at answered_at last_error', 'provider_link_id url', '', 'status', 'creating', 'creating>open creating>closing creating>paid creating>expired creating>failed open>closing open>paid open>expired open>disabled closing>paid closing>expired closing>disabled closing>failed expired>paid disabled>paid failed>paid');
GRANT INSERT (work_at, work_tries), UPDATE (work_at, work_tries, ask_at, asked_at, answered_at, last_error) ON pay.fee_links TO chounngang_worker;

CREATE FUNCTION pay.collecting() RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT pay.switch_on('money.collect_on') $$;
COMMENT ON FUNCTION pay.collecting() IS 'ตอนนี้รับค่าจองผ่านผู้ให้บริการอยู่หรือไม่ ถามก่อนกันรถ (0121) · เว็บลูกค้าถามได้แค่เรื่องนี้ ไม่เห็นค่าตั้งอื่น';
REVOKE ALL ON FUNCTION pay.collecting() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.collecting() TO chounngang_app, chounngang_worker;

/* ถามครั้งแรก 1 นาทีก่อนหมดเวลา · ตั้งที่ฐานข้อมูล ลิงก์ที่จดไว้แล้วเครื่องดับก่อนขอจึงถูกถามด้วย */
CREATE FUNCTION pay.first_ask() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.ask_at := NEW.expires_at - interval '1 minute';
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.first_ask() IS 'ลิงก์ใหม่: ถามผู้ให้บริการครั้งแรก 1 นาทีก่อนหมดเวลา (0121)';
CREATE TRIGGER fee_links_3_ask BEFORE INSERT ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION pay.first_ask();

CREATE FUNCTION pay.had_link(p_booking uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pay.fee_links WHERE booking_id = p_booking AND change_id IS NULL AND status <> 'failed') $$;
COMMENT ON FUNCTION pay.had_link(uuid) IS 'ลูกค้าเคยได้ (หรือกำลังได้) ลิงก์จ่ายค่าจองของการจองนี้หรือไม่ (0121)';

/* เงินที่ลูกค้าจ่ายเข้ามาแต่ไม่ได้ใช้กับการจองนี้ ตามที่ลูกค้าเห็น · Null = ไม่มีอะไรต้องบอก หรือไม่ใช่การจองของคนที่ถาม
     checking   การจองหรือคำขอจบแล้วแต่ยังไม่ได้คำตอบว่ามีเงินเข้าไหม หรือเงินเข้าแล้วรอคนตรวจ
     returning  ยอดที่กำลังคืน · returned ยอดที่คืนสำเร็จแล้ว · ไม่นับเงินที่คืนเพราะยกเลิกการจองที่จ่ายแล้ว (booking.fee_refunds) */
CREATE FUNCTION pay.fee_money(p_booking uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_checking boolean; v_out bigint; v_done bigint;
BEGIN
  IF app.shop_id() IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id()) THEN RETURN NULL; END IF;
  SELECT coalesce(bool_or(c.outcome IN ('pending', 'review') OR (c.id IS NULL AND l.status NOT IN ('creating', 'open', 'failed') AND (l.answered_at IS NULL OR l.answered_at < l.expires_at)
           AND CASE WHEN l.change_id IS NULL THEN b.status <> 'awaiting_payment' AND f.paid_at IS NULL ELSE d.status NOT IN ('awaiting_payment', 'paid') END)), false) INTO v_checking
    FROM pay.fee_links l JOIN booking.bookings b ON b.id = l.booking_id LEFT JOIN booking.booking_fees f ON f.booking_id = b.id LEFT JOIN booking.date_changes d ON d.id = l.change_id LEFT JOIN pay.fee_charges c ON c.link_id = l.id
   WHERE l.booking_id = p_booking;
  SELECT coalesce(sum(amount) FILTER (WHERE status NOT IN ('succeeded', 'failed', 'cancelled')), 0), coalesce(sum(amount) FILTER (WHERE status = 'succeeded'), 0) INTO v_out, v_done
    FROM pay.fee_refund_sends WHERE booking_id = p_booking AND fee_refund_id IS NULL;
  IF NOT v_checking AND v_out + v_done = 0 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('checking', v_checking, 'returning', v_out, 'returned', v_done);
END $$;
COMMENT ON FUNCTION pay.fee_money(uuid) IS 'เงินที่เข้ามาแต่ไม่ได้ใช้กับการจอง: กำลังตรวจ กำลังคืน หรือคืนแล้ว เฉพาะเจ้าของการจอง (0121)';
REVOKE ALL ON FUNCTION pay.fee_money(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.fee_money(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;

-- ---------- 2) ----------
CREATE FUNCTION pay.close_links() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'date_changes' THEN
    UPDATE pay.fee_links SET status = 'closing', work_at = clock_timestamp(), work_tries = 0 WHERE change_id = NEW.id AND status IN ('creating', 'open');
  ELSE
    UPDATE pay.fee_links SET status = 'closing', work_at = clock_timestamp(), work_tries = 0 WHERE booking_id = NEW.id AND change_id IS NULL AND status IN ('creating', 'open');
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.close_links() IS 'ไม่ได้รอจ่ายแล้ว: ลิงก์ที่ยังจ่ายได้ต้องปิด (0121)';
CREATE TRIGGER bookings_close_links AFTER UPDATE OF status ON booking.bookings FOR EACH ROW WHEN (OLD.status = 'awaiting_payment' AND NEW.status <> 'awaiting_payment') EXECUTE FUNCTION pay.close_links();
CREATE TRIGGER date_changes_close_links AFTER UPDATE OF status ON booking.date_changes FOR EACH ROW WHEN (OLD.status = 'awaiting_payment' AND NEW.status <> 'awaiting_payment') EXECUTE FUNCTION pay.close_links();

-- ---------- 3) ----------
-- เหมือน 0100 เพิ่มทางเดียว: ส่วนที่เกินที่หมดเวลากลับมารอจ่ายได้ เพื่อยืนยันต่อในธุรกรรมเดียวกัน
CREATE OR REPLACE FUNCTION booking.guard_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_code text; v_root text;
BEGIN
  IF (OLD.continues_id, OLD.rental_id, OLD.held_days) IS DISTINCT FROM (NEW.continues_id, NEW.rental_id, NEW.held_days) THEN RAISE EXCEPTION 'part_fixed' USING ERRCODE = '42501'; END IF;
  IF OLD.rental_id IS NULL THEN RETURN NEW; END IF;
  IF (OLD.pick_at, OLD.return_at, OLD.rental_days, OLD.bike_count, OLD.total_amount, OLD.customer_id, OLD.shop_id) IS DISTINCT FROM (NEW.pick_at, NEW.return_at, NEW.rental_days, NEW.bike_count, NEW.total_amount, NEW.customer_id, NEW.shop_id)
     OR NEW.cannot_supply_at IS NOT NULL OR NEW.moved_to_booking_id IS NOT NULL THEN v_code := 'part_fixed';
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'awaiting_payment' AND NEW.status IN ('confirmed', 'payment_expired', 'cancelled'))
        AND NOT (OLD.status = 'payment_expired' AND NEW.status = 'awaiting_payment' AND session_user = 'chounngang_worker') THEN   -- เงินมาช้า: booking.confirm_late (0121)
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

/* เงินเข้าหลังปล่อยรถแล้ว: ยืนยันเมื่อครบทุกข้อ → confirmed · already · amount_mismatch · unknown · สถานะอื่นที่จบไปแล้ว · หรือเหตุที่ยืนยันไม่ได้ ซึ่งไม่เปลี่ยนอะไร:
     too_late         จ่ายจริงช้ากว่าเวลาหมดเกิน money.late_minutes (จ่ายทันแต่เรารู้ช้า ไม่นับว่าช้า)
     pickup_passed    ถึงเวลารับรถแล้ว
     shop_closed, customer_blocked
     booked_again     ลูกค้าจองใหม่ในวันที่ทับกันหลังจากการจองนี้
     rental_changed   ส่วนที่เกิน: การเช่าไม่ได้อยู่อย่างตอนที่กดแล้ว (คืนรถ เลยเวลา มีส่วนอื่นหรือคำขอมาแทน)
   รถหรือที่นั่งทริปไม่ครบ = ข้อผิดพลาด sold_out ผู้เรียกย้อนกลับทั้งหมดของฟังก์ชันนี้ · เพดานจำนวนคันของบัญชี ผู้เรียกตรวจก่อน (ล็อก booking-open แล้ว) */
CREATE FUNCTION booking.confirm_late(p_booking uuid, p_amount bigint, p_via text, p_pin_hash text, p_paid_at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.bookings; b booking.bookings; f record; t record; v record; v_now timestamptz; v_late int; v_code text; n int;
BEGIN
  SELECT * INTO r FROM booking.bookings WHERE id = (SELECT rental_id FROM booking.bookings WHERE id = p_booking) FOR UPDATE;
  SELECT * INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT fee_amount, expires_at, paid_at INTO f FROM booking.booking_fees WHERE booking_id = p_booking FOR UPDATE;
  v_now := clock_timestamp();
  IF b.id IS NULL OR f.fee_amount IS NULL THEN RETURN 'unknown'; END IF;
  IF f.paid_at IS NOT NULL THEN RETURN 'already'; END IF;
  IF b.status <> 'payment_expired' OR NOT b.unconfirmed THEN RETURN b.status; END IF;
  IF p_amount IS DISTINCT FROM f.fee_amount THEN RETURN 'amount_mismatch'; END IF;
  SELECT (value #>> '{}')::int INTO v_late FROM sys.settings WHERE key = 'money.late_minutes' AND archived_at IS NULL;
  IF p_paid_at IS NULL OR p_paid_at > f.expires_at + make_interval(mins => coalesce(v_late, 0)) THEN RETURN 'too_late'; END IF;
  IF b.rental_id IS NULL THEN
    v_code := CASE
      WHEN v_now >= b.pick_at THEN 'pickup_passed'
      WHEN NOT EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = b.shop_id AND s.status = 'active' AND s.archived_at IS NULL) THEN 'shop_closed'
      WHEN EXISTS (SELECT 1 FROM core.customer_blocks k WHERE k.user_id = b.customer_id AND k.lifted_at IS NULL AND k.archived_at IS NULL) THEN 'customer_blocked'
      WHEN EXISTS (SELECT 1 FROM booking.bookings x WHERE x.customer_id = b.customer_id AND x.id <> b.id AND x.rental_id IS NULL AND x.created_at > b.created_at
                    AND x.status IN ('awaiting_payment', 'confirmed', 'picked_up') AND x.pick_at < b.return_at AND x.return_at > b.pick_at) THEN 'booked_again' END;
  ELSE   -- เงื่อนไขเดียวกับตอนกดจองส่วนที่เกิน (booking.new_part)
    SELECT * INTO t FROM booking.rental_of(r.id);
    SELECT CASE WHEN s.status NOT IN ('active', 'closing') OR s.archived_at IS NOT NULL THEN 'shop_closed' WHEN s.status = 'closing' AND (b.return_at AT TIME ZONE 'Asia/Bangkok')::date > greatest(s.closes_on, (r.return_at AT TIME ZONE 'Asia/Bangkok')::date) THEN 'shop_closed'
                WHEN EXISTS (SELECT 1 FROM core.customer_blocks k WHERE k.user_id = b.customer_id AND k.lifted_at IS NULL AND k.archived_at IS NULL) THEN 'customer_blocked' END AS code INTO v FROM shop.shops s WHERE s.id = b.shop_id;
    v_code := CASE WHEN r.status <> 'picked_up' OR v_now >= r.return_at OR b.pick_at <> r.return_at OR t.waiting_id IS NOT NULL OR b.continues_id IS DISTINCT FROM t.last_id
                     OR EXISTS (SELECT 1 FROM booking.extensions e WHERE e.booking_id = r.id AND e.status = 'waiting') OR booking.free_left(r.id) > 0 THEN 'rental_changed' ELSE v.code END;
  END IF;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;
  UPDATE booking.bookings SET status = 'awaiting_payment' WHERE id = p_booking;   -- แล้วยืนยันแบบเดียวกับที่จ่ายทัน trigger ของการยืนยันจึงทำงานครบ
  PERFORM booking.take_units(p_booking);
  FOR v IN SELECT tb.id, tb.departure_id, tb.day, tb.units, tb.start_at, coalesce(d.seats, tr.seats) AS cap, tr.status AS trip, d.archived_at AS gone
             FROM tour.bookings tb JOIN tour.departures d ON d.id = tb.departure_id JOIN tour.trips tr ON tr.id = tb.trip_id
            WHERE tb.bike_booking_id = p_booking AND tb.status = 'payment_expired' ORDER BY tb.departure_id, tb.day, tb.id FOR UPDATE OF tb LOOP
    UPDATE tour.departure_days SET seats_sold = seats_sold + v.units WHERE departure_id = v.departure_id AND day = v.day AND closed_at IS NULL AND seats_sold + v.units <= v.cap AND v.trip = 'published' AND v.gone IS NULL AND v.start_at > v_now;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', HINT = 'sold_out'; END IF;
    UPDATE tour.bookings SET status = 'confirmed', unconfirmed = false WHERE id = v.id;
  END LOOP;
  UPDATE booking.bookings SET status = 'confirmed', unconfirmed = false, pin_hash = p_pin_hash, picked_up_at = CASE WHEN b.rental_id IS NOT NULL THEN v_now END WHERE id = p_booking;
  UPDATE booking.booking_fees SET paid_at = v_now, paid_amount = p_amount, paid_via = p_via WHERE booking_id = p_booking;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (b.shop_id, p_booking, 'payment_confirmed', 'system', '{"status":"confirmed"}');   -- ร้านอ่านได้: ไม่มียอดและไม่บอกว่าช้า
  RETURN 'confirmed';
END $$;
COMMENT ON FUNCTION booking.confirm_late(uuid, bigint, text, text, timestamptz) IS 'เงินค่าจองเข้าหลังหมดเวลา: ยืนยันเมื่อยังทำได้ครบทุกข้อ (0121)';
REVOKE ALL ON FUNCTION booking.confirm_late(uuid, bigint, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.confirm_late(uuid, bigint, text, text, timestamptz) TO chounngang_worker;

-- ---------- 4) ----------
/* ค่าจองที่ย้ายร้านคัดลอกแถวมา เงินอยู่กับการจองเดิม จึงเดินย้อนกลับไป · paid_amount สะสมส่วนต่างที่จ่ายทีหลัง จึงหักออกก่อนเทียบกับก้อนแรก */
CREATE FUNCTION pay.paid_for_real() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF TG_TABLE_NAME = 'date_changes' THEN
    SELECT EXISTS (SELECT 1 FROM pay.fee_charges c WHERE c.target_id = d.id AND c.outcome = 'applied' AND c.amount = d.due_amount AND c.provider = d.paid_via) INTO v_ok
      FROM booking.date_changes d WHERE d.id = NEW.id AND d.paid_via <> 'simulated';
  ELSE
    WITH RECURSIVE line AS (SELECT NEW.booking_id AS id UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id)
    SELECT EXISTS (SELECT 1 FROM pay.fee_charges c JOIN line ON c.target_id = line.id WHERE c.outcome = 'applied' AND c.provider = f.paid_via
                    AND c.amount = f.paid_amount - coalesce((SELECT sum(d.due_amount) FROM booking.date_changes d JOIN line l ON d.booking_id = l.id WHERE d.status = 'paid'), 0)) INTO v_ok
      FROM booking.booking_fees f WHERE f.booking_id = NEW.booking_id AND f.paid_via <> 'simulated';
  END IF;
  IF v_ok IS FALSE THEN RAISE EXCEPTION 'paid_without_money' USING ERRCODE = '23514', DETAIL = TG_TABLE_NAME; END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.paid_for_real() IS 'จ่ายผ่านผู้ให้บริการแล้ว ต้องมีเงินที่ใช้กับการจองหรือคำขอนั้น ยอดตรงกัน ตรวจเมื่อ commit (0121)';
CREATE CONSTRAINT TRIGGER booking_fees_paid_for_real AFTER INSERT OR UPDATE OF paid_via, paid_amount, paid_at ON booking.booking_fees DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.paid_via <> 'simulated') EXECUTE FUNCTION pay.paid_for_real();
CREATE CONSTRAINT TRIGGER date_changes_paid_for_real AFTER INSERT OR UPDATE OF paid_via, due_amount ON booking.date_changes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.paid_via <> 'simulated') EXECUTE FUNCTION pay.paid_for_real();

-- ---------- 5) ----------
-- เหมือน 0101 เปลี่ยนแค่ข้อความของคนที่เคยได้ลิงก์
CREATE OR REPLACE FUNCTION booking.expire_one(p_booking uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; r record; v_expires timestamptz; v_en boolean; v_linked boolean := pay.had_link(p_booking);
BEGIN
  SELECT id, shop_id, customer_id, ref_no, status, unconfirmed, pick_at, return_at, rental_days, rental_id INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  SELECT expires_at INTO v_expires FROM booking.booking_fees WHERE booking_id = p_booking;
  IF b.id IS NULL OR b.status <> 'awaiting_payment' OR NOT b.unconfirmed OR booking.hold_open(v_expires) IS NOT FALSE THEN RETURN false; END IF;
  PERFORM booking.end_hold(p_booking, 'payment_expired');
  v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = b.customer_id), false);
  IF b.rental_id IS NOT NULL THEN   -- ส่วนที่เกิน: การเช่าเดิมยังอยู่ บอกว่าต้องคืนรถเมื่อไร
    SELECT ref_no, return_at INTO r FROM booking.bookings WHERE id = b.rental_id;
    INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
    SELECT 'email.booking_extension', 'booking.bookings', b.rental_id, jsonb_build_object('to', g.email, 'name', g.first_name, 'ref', r.ref_no, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END, 'result', 'part_expired', 'linked', v_linked,
             'shop', jsonb_build_object('name', CASE WHEN v_en THEN coalesce(nullif(s.name_en, ''), s.name_th) ELSE s.name_th END, 'phone', s.phone), 'returnAt', r.return_at, 'askedReturnAt', b.return_at, 'askedDays', b.rental_days)
      FROM booking.booking_guests g JOIN shop.shops s ON s.id = b.shop_id WHERE g.booking_id = b.id AND g.email IS NOT NULL;
    INSERT INTO core.notifications (user_id, kind, title, body, link)
    SELECT u.id, 'booking', CASE WHEN v_en THEN 'Payment time ran out for the added days' ELSE 'หมดเวลาจ่ายค่าจองของวันที่ต่อ' END,
           r.ref_no || CASE WHEN v_en AND v_linked THEN ' · The return time is as it was. If you did pay, we will check it and add the days or refund you in full'
             WHEN v_en THEN ' · Nothing was charged. The return time is as it was. You can try again if the bike is still free'
             WHEN v_linked THEN ' · กำหนดคืนรถเหมือนเดิม ถ้าคุณจ่ายไปแล้ว เราจะตรวจสอบ แล้วต่อวันให้หรือคืนเงินเต็มจำนวน'
             ELSE ' · ยังไม่มีการเก็บเงิน กำหนดคืนรถเหมือนเดิม ถ้ารถยังว่างกดจองใหม่ได้' END, '#/trips/' || r.ref_no
      FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
    RETURN true;
  END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT 'email.booking_payment_expired', 'booking.bookings', b.id, jsonb_build_object('to', g.email, 'name', g.first_name, 'ref', b.ref_no, 'lang', CASE WHEN v_en THEN 'en' ELSE 'th' END,
           'shop', jsonb_build_object('slug', s.slug, 'name', CASE WHEN v_en THEN coalesce(nullif(s.name_en, ''), s.name_th) ELSE s.name_th END),
           'pickAt', b.pick_at, 'returnAt', b.return_at, 'days', b.rental_days, 'expiredAt', v_expires, 'linked', v_linked,
           'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('qty', i.quantity, 'model', m.name) ORDER BY i.id), '[]') FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
           'trips', (SELECT coalesce(jsonb_agg(CASE WHEN v_en THEN coalesce(nullif(t.title_en, ''), t.title_th) ELSE t.title_th END ORDER BY tb.id), '[]') FROM tour.bookings tb JOIN tour.trips t ON t.id = tb.trip_id
                      WHERE tb.bike_booking_id = b.id AND tb.status = 'payment_expired'))
    FROM booking.booking_guests g JOIN shop.shops s ON s.id = b.shop_id WHERE g.booking_id = b.id AND g.email IS NOT NULL;
  INSERT INTO core.notifications (user_id, kind, title, body, link)
  SELECT u.id, 'booking', CASE WHEN v_en THEN 'Payment time ran out' ELSE 'หมดเวลาจ่ายค่าจอง' END,
         b.ref_no || CASE WHEN v_en AND v_linked THEN ' · The bikes are no longer held. If you did pay, we will check it and confirm your booking or refund you in full'
           WHEN v_en THEN ' · The bikes are no longer held. Nothing was charged'
           WHEN v_linked THEN ' · ปล่อยรถแล้ว ถ้าคุณจ่ายไปแล้ว เราจะตรวจสอบ แล้วยืนยันการจองหรือคืนเงินเต็มจำนวน'
           ELSE ' · ปล่อยรถแล้ว ยังไม่มีการเก็บเงิน' END, '#/trips/' || b.ref_no
    FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
  RETURN true;
END $$;
-- เหมือน 0095 เปลี่ยนแค่ข้อความของคนที่เคยได้ลิงก์
CREATE OR REPLACE FUNCTION booking.expire_change(p_change uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; v_en boolean;
BEGIN
  SELECT x.id, x.customer_id, x.ref_no INTO b FROM booking.bookings x JOIN booking.date_changes c ON c.booking_id = x.id WHERE c.id = p_change FOR UPDATE OF x;
  IF b.id IS NULL OR NOT EXISTS (SELECT 1 FROM booking.date_changes WHERE id = p_change AND status = 'awaiting_payment' AND NOT booking.hold_open(expires_at)) THEN RETURN false; END IF;
  PERFORM booking.end_change(b.id, 'expired');
  v_en := coalesce((SELECT u.language = 'en' FROM core.users u WHERE u.id = b.customer_id), false);
  INSERT INTO core.notifications (user_id, kind, title, body, link)
  SELECT u.id, 'booking', CASE WHEN v_en THEN 'Your dates were not changed' ELSE 'ยังไม่ได้เปลี่ยนวัน' END,
         b.ref_no || CASE WHEN v_en THEN ' · Time to pay ran out. Your booking is as it was' ELSE ' · หมดเวลาจ่ายส่วนต่าง การจองเดิมยังอยู่ครบ' END
           || CASE WHEN NOT EXISTS (SELECT 1 FROM pay.fee_links l WHERE l.change_id = p_change AND l.status <> 'failed') THEN '' WHEN v_en THEN '. If you did pay the difference, we will check it and refund it in full' ELSE ' ถ้าคุณจ่ายส่วนต่างไปแล้ว เราจะตรวจสอบและคืนเงินเต็มจำนวน' END, '#/trips/' || b.ref_no
    FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION pay.first_ask(), pay.had_link(uuid), pay.close_links(), pay.paid_for_real() FROM PUBLIC;

COMMIT;
