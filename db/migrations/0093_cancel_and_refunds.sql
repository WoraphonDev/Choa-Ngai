-- 0093 ยกเลิก ไม่มารับ และร้านจัดรถให้ไม่ได้ (KickRent รอบ 1 ชุดที่ 3 PR แรก · สเปกข้อ 3.3 และ 3.14 ลำดับ 1, 3, 24)
--   1) การจองใหม่ไม่มีค่ายกเลิกของร้าน    booking_items.late_cancel_fee_days = 0 (Null ยังแปลว่าคิดทั้งหมด) · การจองเดิมมีสำเนาของตัวเอง ไม่เปลี่ยน
--   2) booking.fee_refunds              ค่าจองที่ต้องคืน การจองละไม่เกิน 1 รายการ trigger สร้างเองเมื่อการจองที่ยืนยันแล้วถูกยกเลิก
--                                       ทุกทางที่ยกเลิกจึงได้รายการเดียวและยอดเดียว · เป็นยอด "ต้องคืน" ยังไม่มีการโอน (ทำพร้อม Beam)
--   3) ร้านแจ้งว่าจัดรถให้ไม่ได้            ใช้ช่องของการจองซ้อนเดิม (pms_status = conflict, overbooking_*) และเพิ่มเวลากับเหตุผล · ไม่เกี่ยวกับ PMS
--   4) งานของทีมงานที่ต้องแก้ตารางการจอง    ผ่านฟังก์ชันที่ตรวจเงื่อนไขเองเท่านั้น: undo_no_show, team_move, team_close_unrecorded
--      role ของหลังบ้านไม่ได้สิทธิ์เขียนตารางเพิ่ม
--   ไม่แตะค่าที่ร้านเคยตั้งไว้ (shops.cancel_fee_days, rate_plans.late_cancel_fee_days): เลิกอ่าน และถอยกลับได้

BEGIN;

-- ---------- 1) เงื่อนไขยกเลิก ----------
ALTER TABLE shop.shops DROP CONSTRAINT shops_cancel_fee_days_check;
ALTER TABLE shop.shops ADD CONSTRAINT shops_cancel_fee_days_check CHECK (cancel_fee_days BETWEEN 0 AND 30);
COMMENT ON COLUMN shop.shops.cancel_fee_days IS 'เลิกใช้แล้ว (0093): ไม่มีค่ายกเลิกของร้าน การจองใหม่เก็บ 0 เสมอ · ค่าเดิมคงไว้เพื่อถอยกลับ';
COMMENT ON COLUMN shop.rate_plans.late_cancel_fee_days IS 'เลิกใช้แล้ว (0093): ไม่มีค่ายกเลิกของร้าน การจองใหม่เก็บ 0 เสมอ · ค่าเดิมคงไว้เพื่อถอยกลับ';
COMMENT ON COLUMN booking.booking_items.late_cancel_fee_days IS 'สำเนาตอนจอง: ค่าเช่ากี่วันต่อคันเมื่อยกเลิกช้า · 0 = ไม่มีค่ายกเลิกของร้าน (ทุกการจองตั้งแต่ 0093) · Null = ทั้งหมด';

CREATE OR REPLACE FUNCTION booking.copy_cancel_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT p.free_cancel_hours, CASE WHEN p.free_cancel_hours IS NULL THEN p.late_cancel_fee_days ELSE 0 END INTO NEW.free_cancel_hours, NEW.late_cancel_fee_days
  FROM shop.rate_plans p WHERE p.id = NEW.rate_plan_id;
  NEW.cancel_terms_at := now();
  RETURN NEW;
END $$;

-- ---------- 2) ร้านแจ้งว่าจัดรถให้ไม่ได้ ----------
ALTER TABLE booking.bookings
  ADD COLUMN cannot_supply_at timestamptz,
  ADD COLUMN cannot_supply_reason text,
  ADD CONSTRAINT bookings_cannot_supply_check CHECK ((cannot_supply_at IS NULL) = (cannot_supply_reason IS NULL) AND length(btrim(cannot_supply_reason)) BETWEEN 5 AND 300);
COMMENT ON COLUMN booking.bookings.cannot_supply_at IS 'ร้านแจ้งว่าจัดรถให้ไม่ได้เมื่อ (0093): ลูกค้าย้ายร้านหรือยกเลิกได้ทันที ยังไม่เลือกจนถึงเวลารับรถ ระบบยกเลิกเอง · ร้านถอนแล้ว = Null';
COMMENT ON COLUMN booking.bookings.cannot_supply_reason IS 'เหตุผลที่ร้านพิมพ์ 5–300 ตัวอักษร (0093) · ลูกค้าเห็นแบบซ่อนช่องทางติดต่อ';
CREATE INDEX bookings_cannot_supply_idx ON booking.bookings (pick_at) WHERE cannot_supply_at IS NOT NULL AND status = 'confirmed';
ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled',
  'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added', 'package_dropped', 'payment_confirmed', 'payment_expired',
  'cannot_supply', 'no_show_undone'));

/* ร้านแจ้งและถอน "จัดรถให้ไม่ได้": เจ้าของหรือผู้จัดการของร้านนั้นเท่านั้น ตรวจที่นี่ด้วย (แถวนี้ลูกค้าของการจองแก้ได้เหมือนกัน จึงไม่เปิดสิทธิ์คอลัมน์)
   ตั้งเป็นการจองซ้อนที่เลยเวลาของร้านแล้ว ลูกค้าจึงเลือกได้ทันที · ไม่มีอะไรส่งไป PMS */
CREATE FUNCTION booking.cannot_supply(p_booking uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, shop_id, status, cannot_supply_at INTO b FROM booking.bookings WHERE id = p_booking AND NOT unconfirmed FOR UPDATE;
  IF b.id IS NULL OR b.shop_id IS DISTINCT FROM app.shop_id() OR coalesce(app.shop_role(), '') NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF b.status <> 'confirmed' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  IF b.cannot_supply_at IS NOT NULL THEN RAISE EXCEPTION 'already_told' USING ERRCODE = 'P0001', HINT = 'already_told'; END IF;
  UPDATE booking.bookings SET cannot_supply_at = clock_timestamp(), cannot_supply_reason = btrim(p_reason), pms_status = 'conflict', overbooked_at = coalesce(overbooked_at, now()),
         overbooking_deadline = coalesce(overbooking_deadline, now()), overbooking_escalated_at = coalesce(overbooking_escalated_at, now()) WHERE id = p_booking;
END $$;
COMMENT ON FUNCTION booking.cannot_supply(uuid, text) IS 'ร้านแจ้งว่าจัดรถให้การจองที่ยืนยันแล้วไม่ได้ พร้อมเหตุผล (0093)';
CREATE FUNCTION booking.supply_again(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, shop_id, status, cannot_supply_at, pick_at INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR b.shop_id IS DISTINCT FROM app.shop_id() OR coalesce(app.shop_role(), '') NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF b.status <> 'confirmed' OR b.cannot_supply_at IS NULL THEN RAISE EXCEPTION 'not_overbooked' USING ERRCODE = 'P0001', HINT = 'not_overbooked'; END IF;
  IF clock_timestamp() >= b.pick_at THEN RAISE EXCEPTION 'choice_over' USING ERRCODE = 'P0001', HINT = 'choice_over'; END IF;   -- ถึงเวลารับรถแล้ว ระบบกำลังยกเลิก
  UPDATE booking.bookings SET cannot_supply_at = NULL, cannot_supply_reason = NULL, overbooked_at = NULL, overbooking_deadline = NULL, overbooking_escalated_at = NULL, overbooking_short = NULL,
         pms_status = CASE WHEN EXISTS (SELECT 1 FROM booking.booking_items i JOIN shop.fleet_lines f ON f.id = i.fleet_line_id WHERE i.booking_id = p_booking AND f.source = 'pms') THEN 'resolved' ELSE 'not_required' END
   WHERE id = p_booking;
END $$;
COMMENT ON FUNCTION booking.supply_again(uuid) IS 'ร้านถอน "จัดรถให้ไม่ได้" ได้จนกว่าลูกค้าจะเลือกหรือถึงเวลารับรถ (0093)';
REVOKE ALL ON FUNCTION booking.cannot_supply(uuid, text), booking.supply_again(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.cannot_supply(uuid, text), booking.supply_again(uuid) TO chounngang_app;

-- ---------- 3) ค่าจองที่ต้องคืน ----------
CREATE TABLE booking.fee_refunds (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL UNIQUE REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (reason IN ('in_time', 'shop', 'team')),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE booking.fee_refunds IS 'ค่าจองที่ต้องคืนลูกค้า การจองละไม่เกิน 1 รายการ (0093) · มีแถว = ต้องคืน ยังไม่ได้โอน (การโอนทำพร้อม Beam) · ไม่มีแถว = ไม่ต้องคืน · trigger ของ booking.bookings สร้างเอง ไม่มี role ใดเขียนได้ · ร้านอ่านไม่ได้';
COMMENT ON COLUMN booking.fee_refunds.booking_id IS 'การจองที่ยกเลิก';
COMMENT ON COLUMN booking.fee_refunds.amount IS 'ยอดที่ต้องคืน (สตางค์) = ค่าจองที่จ่ายจริง (booking_fees.paid_amount) ไม่ใช่ยอดที่คำนวณ';
COMMENT ON COLUMN booking.fee_refunds.reason IS 'ทำไมต้องคืน: in_time = ลูกค้ายกเลิกในช่วงฟรี · shop = ร้านจัดรถให้ไม่ได้หรือร้านขอยกเลิก · team = ทีมงานยกเลิก';
COMMENT ON COLUMN booking.fee_refunds.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.fee_refunds.created_by IS 'คนที่ยกเลิก · Null = ระบบ';
COMMENT ON COLUMN booking.fee_refunds.created_at IS 'เวลาที่ยกเลิก';
COMMENT ON COLUMN booking.fee_refunds.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_refunds.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_refunds.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER fee_refunds_touch BEFORE UPDATE ON booking.fee_refunds FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.fee_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_refunds_customer ON booking.fee_refunds FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT ON booking.fee_refunds TO chounngang_app, chounngang_admin, chounngang_worker;

/* การจองที่ยืนยันแล้วถูกยกเลิก: ต้องคืนค่าจองเท่าไร ตัดสินจากแถวการจองเอง (ใครยกเลิก เมื่อไร) ไม่เชื่อผู้เรียก
   ร้านหรือทีมงานยกเลิก หรือลูกค้ายกเลิกขณะที่ร้านจัดรถให้ไม่ได้ = คืนเต็ม · ลูกค้ายกเลิก = คืนเต็มเมื่อไม่เกินเวลาสิ้นสุดช่วงฟรี (ตรงเวลาพอดียังฟรี) · ย้ายร้าน = ไม่คืน ค่าจองไปกับการจองใหม่
   ยังไม่ได้จ่าย หรือการจองเก่าที่ไม่มีค่าจอง = ไม่มีรายการ */
CREATE FUNCTION booking.refund_due() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_shop boolean := coalesce(NEW.cancelled_by = 'shop', false) OR (OLD.pms_status = 'conflict' AND OLD.overbooking_escalated_at IS NOT NULL);
BEGIN
  IF NEW.moved_to_booking_id IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT v_shop AND NEW.cancelled_by = 'guest' AND (NEW.free_cancel_until IS NULL OR NEW.cancelled_at > NEW.free_cancel_until) THEN RETURN NULL; END IF;
  INSERT INTO booking.fee_refunds (booking_id, amount, reason)
  SELECT NEW.id, f.paid_amount, CASE WHEN v_shop THEN 'shop' WHEN NEW.cancelled_by = 'guest' THEN 'in_time' ELSE 'team' END
    FROM booking.booking_fees f WHERE f.booking_id = NEW.id AND f.paid_at IS NOT NULL AND f.paid_amount > 0
  ON CONFLICT (booking_id) DO NOTHING;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.refund_due() IS 'บันทึกค่าจองที่ต้องคืนเมื่อการจองที่ยืนยันแล้วถูกยกเลิก (0093)';
REVOKE ALL ON FUNCTION booking.refund_due() FROM PUBLIC;
CREATE TRIGGER bookings_refund_due AFTER UPDATE OF status ON booking.bookings FOR EACH ROW
  WHEN (OLD.status = 'confirmed' AND NEW.status = 'cancelled') EXECUTE FUNCTION booking.refund_due();

-- ---------- 4) อีเมลถึงลูกค้า พร้อมยอดค่าจอง ----------
/* เข้าคิวอีเมลของลูกค้า และใส่ยอดค่าจองที่จ่ายและต้องคืนให้ในนี้: บางฉบับเกิดจากร้านกด (ไม่มารับ) ซึ่งร้านอ่านยอดพวกนี้ไม่ได้
   ใส่เฉพาะฉบับที่บอกว่าค่าจองเป็นอย่างไรต่อ: ยกเลิก ร้านจัดรถให้ไม่ได้ ไม่มารับ และย้ายร้าน
   ผู้เรียก: ลูกค้าของการจอง คนของร้านนั้น หรืองานเบื้องหลังและหลังบ้าน · คืนค่า void จึงไม่มียอดกลับไปถึงร้าน */
CREATE FUNCTION booking.queue_guest_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, shop_id, customer_id INTO b FROM booking.bookings WHERE id = p_booking;
  -- coalesce: คนที่ยังไม่ล็อกอิน (user_id ว่าง) ต้องได้ false ไม่ใช่ Null
  IF b.id IS NULL OR NOT coalesce(session_user IN ('chounngang_worker', 'chounngang_admin') OR b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.booking\_%' THEN RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023'; END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  VALUES (p_event, 'booking.bookings', p_booking, p_payload || CASE WHEN p_event NOT IN ('email.booking_cancelled', 'email.booking_overbooked', 'email.booking_no_show') AND NOT p_payload ? 'movedFrom' THEN '{}' ELSE coalesce(
    (SELECT jsonb_build_object('fee', jsonb_build_object('paid', f.paid_amount, 'refund', coalesce(r.amount, 0)))
       FROM booking.booking_fees f LEFT JOIN booking.fee_refunds r ON r.booking_id = f.booking_id WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL), '{}') END);
END $$;
COMMENT ON FUNCTION booking.queue_guest_mail(uuid, text, jsonb) IS 'เข้าคิวอีเมลของลูกค้าพร้อมยอดค่าจองที่จ่ายและต้องคืน (0093) · ร้านเรียกได้แต่ไม่เห็นยอด';
REVOKE ALL ON FUNCTION booking.queue_guest_mail(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.queue_guest_mail(uuid, text, jsonb) TO chounngang_app, chounngang_admin, chounngang_worker;
GRANT EXECUTE ON FUNCTION booking.customer_language(uuid) TO chounngang_worker;

-- ---------- 5) ตัดรถของการจอง (ใช้ร่วมกัน) ----------
/* ตัดรถครบทุกคันทุกวัน หรือ sold_out ทั้งธุรกรรม · ผู้เรียกตรวจสิทธิ์และสถานะแล้ว */
CREATE FUNCTION booking.take_units(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record; n int;
BEGIN
  SELECT pick_at, rental_days INTO b FROM booking.bookings WHERE id = p_booking;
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
REVOKE ALL ON FUNCTION booking.take_units(uuid) FROM PUBLIC;
-- เหมือน 0088 ย้ายส่วนตัดรถไป take_units
CREATE OR REPLACE FUNCTION booking.take_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, customer_id, status, unconfirmed, (xmin = pg_current_xact_id()::xid) AS fresh INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM app.user_id() OR NOT b.fresh
     OR NOT (b.status = 'confirmed' OR (b.status = 'awaiting_payment' AND b.unconfirmed)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM booking.take_units(p_booking);
END $$;

-- ---------- 6) งานของทีมงาน ----------
/* ผู้เรียกเป็นหลังบ้าน และคนที่กดยังอยู่ในทีม · เหตุผลบังคับที่นี่ด้วย ไม่ใช่แค่ใน API */
CREATE FUNCTION booking.need_team(p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 300 THEN RAISE EXCEPTION 'reason' USING ERRCODE = 'P0001', HINT = 'reason_needed'; END IF;
END $$;
REVOKE ALL ON FUNCTION booking.need_team(text) FROM PUBLIC;

/* แก้ "ไม่มารับ" กลับเป็นยืนยันแล้ว: ได้เมื่อรถยังว่างครบทุกคันทุกวัน ไม่ครบ = sold_out และไม่มีอะไรเปลี่ยน */
CREATE FUNCTION booking.undo_no_show(p_booking uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  PERFORM booking.need_team(p_reason);
  SELECT id, shop_id, status, return_at INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR b.status <> 'no_show' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  IF clock_timestamp() >= b.return_at THEN RAISE EXCEPTION 'rental_over' USING ERRCODE = 'P0001', HINT = 'rental_over'; END IF;
  PERFORM booking.take_units(p_booking);
  UPDATE booking.bookings SET status = 'confirmed', no_show_at = NULL WHERE id = p_booking;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
  VALUES (b.shop_id, p_booking, 'no_show_undone', 'platform', '{"status":"no_show"}', jsonb_build_object('status', 'confirmed', 'reason', btrim(p_reason)));
END $$;
COMMENT ON FUNCTION booking.undo_no_show(uuid, text) IS 'ทีมงานแก้ "ไม่มารับ" กลับเป็นยืนยันแล้ว พร้อมเหตุผล ถ้ารถยังว่างครบทุกวัน (0093)';

/* ร้านไม่เคยกดทั้งรับรถและไม่มารับจนเลยวันคืน และทีมงานยืนยันแล้วว่าลูกค้ารับและคืนรถจริง · เวลารับ = ตามที่จอง เพราะไม่มีใครบันทึกไว้ */
CREATE FUNCTION booking.team_close_unrecorded(p_booking uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  PERFORM booking.need_team(p_reason);
  SELECT id, status, return_at, cannot_supply_at INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR b.status <> 'confirmed' OR b.cannot_supply_at IS NOT NULL THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  IF clock_timestamp() < b.return_at THEN RAISE EXCEPTION 'early' USING ERRCODE = 'P0001', HINT = 'return_time_not_reached'; END IF;
  UPDATE booking.bookings SET status = 'returned', picked_up_at = pick_at, returned_at = now() WHERE id = p_booking;
END $$;
COMMENT ON FUNCTION booking.team_close_unrecorded(uuid, text) IS 'ทีมงานปิดการจองที่ร้านไม่เคยบันทึกอะไรเลย เป็นรับและคืนรถแล้ว (0093)';

/* ทีมงานย้ายการจองไปร้านอื่นให้ลูกค้า เมื่อร้านเดิมจัดรถให้ไม่ได้ (ลูกค้าย้ายเองใช้ POST /bookings/:ref/move)
   p_lines: [{ fleetLineId, planId, qty, perDay, was, total, deal, insurance }] ราคา API คิดด้วยสูตรเดียวกับตอนจอง
   ครบทุกขั้นหรือไม่ทำเลย: ร้านใหม่เต็ม = sold_out การจองเดิมอยู่ครบ · ค่าจองและการจ่ายไปกับการจองใหม่ ไม่เก็บเพิ่มและไม่คืน → id ของการจองใหม่ */
CREATE FUNCTION booking.team_move(p_old uuid, p_shop uuid, p_ref text, p_pin_hash text, p_lines jsonb, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  o booking.bookings; s record; l record; v_new uuid; v_bikes int := 0; v_rent bigint := 0; v_save bigint := 0; v_hours int; v_rate numeric; v_event jsonb;
BEGIN
  PERFORM booking.need_team(p_reason);
  SELECT * INTO o FROM booking.bookings WHERE id = p_old FOR UPDATE;
  IF o.id IS NULL OR o.status <> 'confirmed' OR o.pms_status <> 'conflict' OR o.overbooking_escalated_at IS NULL OR o.payment_mode <> 'at_shop' THEN
    RAISE EXCEPTION 'not_overbooked' USING ERRCODE = 'P0001', HINT = 'not_overbooked';
  END IF;
  IF clock_timestamp() >= o.pick_at THEN RAISE EXCEPTION 'choice_over' USING ERRCODE = 'P0001', HINT = 'choice_over'; END IF;
  SELECT id, name_th, deposit_per_bike INTO s FROM shop.shops WHERE id = p_shop AND status = 'active' AND archived_at IS NULL;
  IF s.id IS NULL THEN RAISE EXCEPTION 'unknown_shop' USING ERRCODE = 'P0001', HINT = 'unknown_shop'; END IF;
  IF s.id = o.shop_id THEN RAISE EXCEPTION 'same_shop' USING ERRCODE = 'P0001', HINT = 'same_shop'; END IF;
  FOR l IN SELECT x.*, p.free_cancel_hours, f.id IS NOT NULL AND p.id IS NOT NULL AND p.free_cancel_hours IS NOT NULL AS ok
             FROM jsonb_to_recordset(p_lines) AS x("fleetLineId" uuid, "planId" uuid, qty int, "perDay" bigint, was bigint, total bigint)
             LEFT JOIN shop.fleet_lines f ON f.id = x."fleetLineId" AND f.shop_id = p_shop AND f.is_on_sale AND f.archived_at IS NULL
             LEFT JOIN shop.rate_plans p ON p.id = x."planId" AND p.shop_id = p_shop AND p.is_active AND p.archived_at IS NULL AND p.payment_timing = 'at_shop' LOOP
    IF NOT l.ok OR l.qty IS NULL OR l.qty < 1 OR l.total IS NULL OR l.total <= 0 OR l."perDay" IS NULL OR l."perDay" <= 0 THEN RAISE EXCEPTION 'bad_line' USING ERRCODE = '22023'; END IF;
    v_bikes := v_bikes + l.qty; v_rent := v_rent + l.total; v_save := v_save + greatest(0, coalesce(l.was, 0) - l.total);
    v_hours := least(coalesce(v_hours, l.free_cancel_hours), l.free_cancel_hours);
  END LOOP;
  IF v_bikes < 1 OR v_bikes > o.bike_count THEN RAISE EXCEPTION 'too_many_bikes' USING ERRCODE = 'P0001', HINT = 'too_many_bikes'; END IF;
  v_rate := shop.commission_now(p_shop);
  INSERT INTO booking.bookings (shop_id, customer_id, ref_no, pin_hash, status, pick_at, return_at, rental_days, bike_count, rent_amount, addons_amount, discount_amount, total_amount,
      pay_now_amount, pay_at_shop_amount, deposit_amount, payment_mode, free_cancel_until, delivery_address, special_request, commission_rate, commission_amount, package_discount, shop_rules)
    VALUES (p_shop, o.customer_id, p_ref, p_pin_hash, 'confirmed', o.pick_at, o.return_at, o.rental_days, v_bikes, v_rent, 0, v_save, v_rent,
      0, v_rent, s.deposit_per_bike * v_bikes, 'at_shop', o.pick_at - make_interval(hours => v_hours), o.delivery_address, o.special_request, v_rate, round(v_rent * v_rate), 0, shop.rules_json(p_shop))
    RETURNING id INTO v_new;
  INSERT INTO booking.booking_items (shop_id, booking_id, fleet_line_id, bike_model_id, rate_plan_id, rate_plan_code, quantity, price_per_day, was_amount, line_amount, deal_code, insurance_per_day)
    SELECT p_shop, v_new, f.id, f.bike_model_id, p.id, p.code, x.qty, x."perDay", x.was, x.total, x.deal, coalesce(x.insurance, 0)
      FROM jsonb_to_recordset(p_lines) AS x("fleetLineId" uuid, "planId" uuid, qty int, "perDay" bigint, was bigint, total bigint, deal text, insurance bigint)
      JOIN shop.fleet_lines f ON f.id = x."fleetLineId" JOIN shop.rate_plans p ON p.id = x."planId";
  INSERT INTO booking.booking_guests (shop_id, booking_id, first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name)
    SELECT p_shop, v_new, first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name FROM booking.booking_guests WHERE booking_id = p_old;
  INSERT INTO booking.booking_fees (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, expires_at, paid_at, paid_amount, paid_via)
    SELECT v_new, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, expires_at, paid_at, paid_amount, paid_via
      FROM booking.booking_fees WHERE booking_id = p_old;
  IF shop.vat_registered(p_shop) THEN   -- คำขอใบกำกับภาษีไปด้วย ถ้าร้านใหม่ออกให้ได้ (เหมือนลูกค้าย้ายเอง)
    INSERT INTO booking.tax_invoices (shop_id, booking_id, buyer_type, buyer_name, buyer_tax_id, buyer_branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email)
      SELECT p_shop, v_new, buyer_type, buyer_name, buyer_tax_id, buyer_branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email
        FROM booking.tax_invoices WHERE booking_id = p_old AND archived_at IS NULL AND status <> 'issued';
  END IF;
  PERFORM booking.take_units(v_new);
  UPDATE booking.bookings SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_fee = 0, moved_to_booking_id = v_new,
         cancel_reason = left('ร้านจัดรถให้ไม่ได้ ทีมงานย้ายไปร้าน ' || s.name_th || ' (การจอง ' || p_ref || ')', 500) WHERE id = p_old;
  PERFORM booking.give_back(p_old);
  v_event := jsonb_build_object('status', 'cancelled', 'movedTo', p_ref, 'reason', btrim(p_reason));
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change) VALUES (o.shop_id, p_old, 'moved', 'platform', '{"status":"confirmed"}', v_event, -o.total_amount);
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (p_shop, v_new, 'created', 'platform', jsonb_build_object('refNo', p_ref, 'total', v_rent, 'movedFrom', o.ref_no));
  RETURN v_new;
END $$;
COMMENT ON FUNCTION booking.team_move(uuid, uuid, text, text, jsonb, text) IS 'ทีมงานย้ายการจองที่ร้านจัดรถให้ไม่ได้ไปร้านอื่น ครบทุกขั้นหรือไม่ทำเลย (0093)';
REVOKE ALL ON FUNCTION booking.undo_no_show(uuid, text), booking.team_close_unrecorded(uuid, text), booking.team_move(uuid, uuid, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.undo_no_show(uuid, text), booking.team_close_unrecorded(uuid, text), booking.team_move(uuid, uuid, text, text, jsonb, text) TO chounngang_admin;

-- หน้าย้ายร้านของทีมงานดูรถว่างและราคาด้วยสูตรเดียวกับหน้าร้าน: อ่านอย่างเดียว ข้อมูลที่หน้าร้านแสดงอยู่แล้ว
GRANT SELECT ON shop.inventory_days, shop.long_stay_discounts TO chounngang_admin;
GRANT EXECUTE ON FUNCTION shop.vat_registered(uuid) TO chounngang_admin;

-- ---------- 7) อีเมลใหม่ถึงร้าน และค่าตั้งค่า ----------
-- เหมือน 0087 บวกไม่มารับและแก้กลับ: คนที่รับเรื่องการจองถูกยกเลิกได้รับเรื่องนี้ด้วย
CREATE OR REPLACE FUNCTION shop.notify_event(p_mail text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_mail
    WHEN 'email.shop_booking_new' THEN 'booking_new'
    WHEN 'email.shop_booking_cancelled' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_no_show' THEN 'booking_cancelled'
    WHEN 'email.shop_booking_restored' THEN 'booking_cancelled'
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

INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking.no_show_hours', 'booking', 'กด "ไม่มารับ" ได้หลังเวลารับรถ', 'ร้านและทีมงานกดได้เมื่อเลยเวลารับรถครบเท่านี้ พอดีเวลานี้กดได้ · ใช้ค่าล่าสุดตอนกด รวมถึงการจองที่ทำไว้ก่อน', 'integer', '2', '2', 0, 48, 'ชั่วโมง', 7),
  ('booking.max_expired_holds', 'booking', 'ปล่อยให้หมดเวลาจ่ายได้กี่ครั้งใน 24 ชั่วโมง', 'บัญชีเดียวกันรถไว้แล้วไม่จ่ายครบเท่านี้ใน 24 ชั่วโมง ต้องรอจนครบ 24 ชั่วโมงจากครั้งแรกจึงจองใหม่ได้ · ไม่นับที่ลูกค้ากดยกเลิกเอง', 'integer', '5', '5', 1, 100, 'ครั้ง', 15);

COMMIT;
