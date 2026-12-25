-- 0095 ขอเปลี่ยนวันที่ต้องจ่ายส่วนต่างค่าจองก่อน (KickRent รอบ 1 ชุดที่ 3 PR ที่สอง · สเปกข้อ 3.3)
--   booking.date_changes  คำขอ พร้อมวัน ราคา และค่าจองตอนขอ จ่ายแล้วได้ตามนั้น · ค้างได้การจองละ 1 คำขอ
--   ระหว่างรอ: การจองเดิมไม่ถูกแตะ กันเฉพาะวันที่เพิ่ม (held_days) · จบได้ทางเดียวต่อคำขอ:
--     paid       booking.pay_dates ย้ายวันจริง คืนวันเดิมที่ไม่ใช้แล้ว
--     expired    ครบเวลา booking.expire_due คืนวันที่เพิ่ม (เรียกก่อนทุกคำขอ เหมือนการกันรถ 0088)
--     cancelled  ลูกค้าเลิกขอ หรือการจองเองจบหรือเปลี่ยนไป (ยกเลิก รับรถ ไม่มารับ ร้านจัดรถให้ไม่ได้) trigger ของการจองจัดการให้ทุกทาง
--   เวลาจ่ายไม่เกินเวลารับรถเดิม และไม่เกินเวลาที่ยังจองวันใหม่ได้ (booking.lead_hours) จึงไม่มีการจ่ายหลังสองเวลานั้น

BEGIN;

CREATE TABLE booking.date_changes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'paid', 'expired', 'cancelled')),
  pick_at timestamptz NOT NULL,
  return_at timestamptz NOT NULL,
  rental_days smallint NOT NULL CHECK (rental_days >= 1),
  held_days date[] NOT NULL,
  prices jsonb NOT NULL,
  total_amount bigint NOT NULL CHECK (total_amount >= 0),
  free_cancel_until timestamptz NOT NULL,
  fee_base bigint NOT NULL CHECK (fee_base >= 0),
  due_amount bigint NOT NULL CHECK (due_amount > 0),
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  paid_via text CHECK (paid_via IN ('simulated')),
  ended_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT date_changes_period CHECK (return_at > pick_at),
  CONSTRAINT date_changes_paid CHECK (CASE WHEN status = 'paid' THEN num_nulls(paid_at, paid_via) = 0 ELSE num_nonnulls(paid_at, paid_via) = 0 END),
  CONSTRAINT date_changes_ended CHECK ((status = 'awaiting_payment') = (ended_at IS NULL))
);
CREATE UNIQUE INDEX date_changes_one_waiting ON booking.date_changes (booking_id) WHERE status = 'awaiting_payment';
CREATE INDEX date_changes_due_idx ON booking.date_changes (expires_at) WHERE status = 'awaiting_payment';
CREATE INDEX date_changes_booking_idx ON booking.date_changes (booking_id, created_at);
COMMENT ON TABLE booking.date_changes IS 'คำขอเปลี่ยนวันที่ต้องจ่ายส่วนต่างค่าจองก่อน (0095) · ค้างได้การจองละ 1 คำขอ · เปลี่ยนวันที่ไม่มีส่วนต่างไม่อยู่ที่นี่ · เขียนผ่านฟังก์ชันเท่านั้น · ร้านอ่านไม่ได้';
COMMENT ON COLUMN booking.date_changes.booking_id IS 'การจองที่ขอเปลี่ยน วันเดิมยังอยู่จนกว่าจะจ่าย';
COMMENT ON COLUMN booking.date_changes.status IS 'awaiting_payment = รอจ่าย กันวันที่เพิ่มไว้ · paid = จ่ายแล้ว วันใหม่มีผล · expired = หมดเวลา · cancelled = ลูกค้าเลิกขอ หรือการจองจบไปก่อน';
COMMENT ON COLUMN booking.date_changes.pick_at IS 'วันเวลารับรถใหม่';
COMMENT ON COLUMN booking.date_changes.return_at IS 'วันเวลาคืนรถใหม่';
COMMENT ON COLUMN booking.date_changes.rental_days IS 'จำนวนวันเช่าใหม่';
COMMENT ON COLUMN booking.date_changes.held_days IS 'วันที่เพิ่มจากการจองเดิม ซึ่งกันรถไว้ระหว่างรอจ่าย';
COMMENT ON COLUMN booking.date_changes.prices IS 'ราคาตอนขอ: { rent, addons, discount, items: [{ id, perDay, was, total, deal, insurance }], addonLines: [{ id, amount }] } (สตางค์)';
COMMENT ON COLUMN booking.date_changes.total_amount IS 'ยอดรวมใหม่ที่จ่ายที่ร้าน (สตางค์)';
COMMENT ON COLUMN booking.date_changes.free_cancel_until IS 'ยกเลิกฟรีได้ถึงเมื่อไรตามวันใหม่ · จ่ายหลังช่วงฟรีเดิมหมดแล้ว ใช้เวลาที่เร็วกว่าระหว่างเดิมกับใหม่';
COMMENT ON COLUMN booking.date_changes.fee_base IS 'ฐานค่าจองใหม่ (สตางค์) ไม่รวมบริการเสริมที่เพิ่มหลังจอง';
COMMENT ON COLUMN booking.date_changes.due_amount IS 'ส่วนต่างค่าจองที่ต้องจ่าย (สตางค์) = ค่าจองใหม่ ลบยอดที่จ่ายจริงแล้ว';
COMMENT ON COLUMN booking.date_changes.expires_at IS 'ต้องจ่ายก่อนเวลานี้ ถึงพอดี = หมดเวลา';
COMMENT ON COLUMN booking.date_changes.paid_at IS 'จ่ายเมื่อ';
COMMENT ON COLUMN booking.date_changes.paid_via IS 'จ่ายทางไหน · simulated = จำลองบนเครื่องทดลอง';
COMMENT ON COLUMN booking.date_changes.ended_at IS 'คำขอจบเมื่อ (จ่าย หมดเวลา หรือเลิกขอ)';
COMMENT ON COLUMN booking.date_changes.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.date_changes.created_by IS 'ลูกค้าที่ขอ';
COMMENT ON COLUMN booking.date_changes.created_at IS 'ขอเมื่อ';
COMMENT ON COLUMN booking.date_changes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.date_changes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.date_changes.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER date_changes_touch BEFORE UPDATE ON booking.date_changes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.date_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY date_changes_customer ON booking.date_changes FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT ON booking.date_changes TO chounngang_app, chounngang_admin, chounngang_worker;

-- ---------- รถของวันชุดหนึ่ง ----------
/* ล็อกปฏิทินของรถในการจองนี้ตามลำดับเดียวกับ booking.lock_days: ทุกวันที่จะแตะ ก่อนแตะวันแรก จึงไม่ล็อกไขว้กับการจองอื่น */
CREATE FUNCTION booking.lock_these(p_booking uuid, p_days date[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT 1 FROM shop.inventory_days d
   WHERE d.fleet_line_id IN (SELECT i.fleet_line_id FROM booking.booking_items i WHERE i.booking_id = p_booking) AND d.day = ANY (p_days)
   ORDER BY d.fleet_line_id, d.day FOR UPDATE
$$;
CREATE FUNCTION booking.free_these(p_booking uuid, p_days date[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE shop.inventory_days d SET units_sold = greatest(0, d.units_sold - it.qty)
    FROM (SELECT fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id) it
   WHERE d.fleet_line_id = it.fleet_line_id AND d.day = ANY (p_days)
$$;
/* ครบทุกคันทุกวัน หรือ sold_out ทั้งธุรกรรม */
CREATE FUNCTION booking.take_these(p_booking uuid, p_days date[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  it record; n int;
BEGIN
  FOR it IN SELECT fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id LOOP
    UPDATE shop.inventory_days d SET units_sold = d.units_sold + it.qty
     WHERE d.fleet_line_id = it.fleet_line_id AND d.day = ANY (p_days) AND NOT d.stop_sell AND d.archived_at IS NULL AND d.units_total - d.units_sold - d.units_blocked >= it.qty;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> cardinality(p_days) THEN RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', DETAIL = it.fleet_line_id::text; END IF;
  END LOOP;
END $$;

-- เหมือน 0003 เพิ่มลำดับการล็อก และไม่เปลี่ยนทับคำขอที่รอจ่าย
CREATE OR REPLACE FUNCTION booking.change_dates(p_booking uuid, p_pick timestamptz, p_return timestamptz, p_days int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; v_old date[]; v_new date[];
BEGIN
  SELECT id, shop_id, customer_id, pick_at, rental_days, status INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR b.status <> 'confirmed'
     OR NOT coalesce(b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_days < 1 OR p_return <= p_pick THEN RAISE EXCEPTION 'bad_period' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM booking.date_changes WHERE booking_id = p_booking AND status = 'awaiting_payment') THEN RAISE EXCEPTION 'change_waiting' USING ERRCODE = 'P0001', HINT = 'change_waiting'; END IF;
  v_old := ARRAY(SELECT booking.rental_dates(b.pick_at, b.rental_days)); v_new := ARRAY(SELECT booking.rental_dates(p_pick, p_days));
  PERFORM booking.lock_these(p_booking, v_old || v_new);
  PERFORM booking.free_these(p_booking, v_old);
  UPDATE booking.bookings SET pick_at = p_pick, return_at = p_return, rental_days = p_days WHERE id = p_booking;
  PERFORM booking.take_these(p_booking, v_new);
END $$;

-- ---------- คำขอ ----------
/* ลูกค้าขอเปลี่ยนวันที่มีส่วนต่าง (ราคา API คิดด้วยสูตรเดียวกับตอนจอง · ส่วนต่างคิดที่นี่จากยอดที่จ่ายจริง) → id
   p_plan: { pickAt, returnAt, days, total, freeUntil, feeBase, prices } */
CREATE FUNCTION booking.request_dates(p_booking uuid, p_plan jsonb, p_minutes int, p_lead_hours int) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; f record; v_pick timestamptz := (p_plan ->> 'pickAt')::timestamptz; v_days int := (p_plan ->> 'days')::int; v_old date[]; v_held date[]; v_now timestamptz; v_until timestamptz; v_id uuid;
BEGIN
  SELECT * INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  v_now := clock_timestamp();
  IF b.id IS NULL OR app.shop_id() IS NOT NULL OR b.customer_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF b.status <> 'confirmed' OR b.cannot_supply_at IS NOT NULL OR b.payment_mode <> 'at_shop' OR b.package_discount > 0 OR b.free_cancel_until IS NULL OR v_now > b.free_cancel_until OR v_now >= b.pick_at THEN
    RAISE EXCEPTION 'not_changeable' USING ERRCODE = 'P0001', HINT = 'not_changeable';
  END IF;
  IF EXISTS (SELECT 1 FROM booking.date_changes WHERE booking_id = p_booking AND status = 'awaiting_payment') THEN RAISE EXCEPTION 'change_waiting' USING ERRCODE = 'P0001', HINT = 'change_waiting'; END IF;
  SELECT * INTO f FROM booking.fee_change(p_booking, (p_plan ->> 'feeBase')::bigint);
  IF f.due IS NULL OR f.due <= 0 THEN RAISE EXCEPTION 'nothing_due' USING ERRCODE = '22023'; END IF;
  v_until := least(v_now + make_interval(mins => p_minutes), b.pick_at, CASE WHEN v_pick < b.pick_at THEN v_pick - make_interval(hours => p_lead_hours) END);
  IF v_until <= v_now THEN RAISE EXCEPTION 'too_soon' USING ERRCODE = 'P0001', HINT = 'too_soon'; END IF;
  v_old := ARRAY(SELECT booking.rental_dates(b.pick_at, b.rental_days));
  v_held := ARRAY(SELECT d FROM booking.rental_dates(v_pick, v_days) d WHERE NOT d = ANY (v_old) ORDER BY d);
  PERFORM booking.lock_these(p_booking, v_held);
  PERFORM booking.take_these(p_booking, v_held);
  INSERT INTO booking.date_changes (booking_id, pick_at, return_at, rental_days, held_days, prices, total_amount, free_cancel_until, fee_base, due_amount, expires_at)
  VALUES (p_booking, v_pick, (p_plan ->> 'returnAt')::timestamptz, v_days, v_held, p_plan -> 'prices', (p_plan ->> 'total')::bigint, (p_plan ->> 'freeUntil')::timestamptz, (p_plan ->> 'feeBase')::bigint, f.due, v_until)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
COMMENT ON FUNCTION booking.request_dates(uuid, jsonb, int, int) IS 'ลูกค้าขอเปลี่ยนวันที่ต้องจ่ายส่วนต่าง: กันเฉพาะวันที่เพิ่ม การจองเดิมไม่ถูกแตะ (0095)';

/* จบคำขอที่รอจ่ายโดยไม่ได้เปลี่ยนวัน (ผู้เรียกล็อกแถวการจองแล้ว): คืนวันที่เพิ่มครั้งเดียว · ล็อกวันของการจองด้วย เพราะหลังจากนี้มักถูกคืนต่อ */
CREATE FUNCTION booking.end_change(p_booking uuid, p_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_held date[];
BEGIN
  UPDATE booking.date_changes SET status = p_status, ended_at = clock_timestamp() WHERE booking_id = p_booking AND status = 'awaiting_payment' RETURNING held_days INTO v_held;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM booking.lock_these(p_booking, v_held || ARRAY(SELECT booking.rental_dates(b.pick_at, b.rental_days) FROM booking.bookings b WHERE b.id = p_booking));
  PERFORM booking.free_these(p_booking, v_held);
  RETURN true;
END $$;
CREATE FUNCTION booking.change_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM booking.end_change(NEW.id, 'cancelled');
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.change_over() IS 'การจองยกเลิก รับรถ ไม่มารับ หรือร้านจัดรถให้ไม่ได้: คำขอเปลี่ยนวันที่รอจ่ายจบไปด้วย ไม่ว่าใครกดทางไหน (0095)';
CREATE TRIGGER bookings_change_over AFTER UPDATE OF status, cannot_supply_at ON booking.bookings FOR EACH ROW
  WHEN (OLD.status = 'confirmed' AND (NEW.status <> 'confirmed' OR (OLD.cannot_supply_at IS NULL AND NEW.cannot_supply_at IS NOT NULL))) EXECUTE FUNCTION booking.change_over();

CREATE FUNCTION booking.cancel_dates(p_booking uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id() AND app.shop_id() IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  RETURN booking.end_change(p_booking, 'cancelled');
END $$;
COMMENT ON FUNCTION booking.cancel_dates(uuid) IS 'ลูกค้าเลิกขอเปลี่ยนวันระหว่างรอจ่าย (0095)';

/* ได้รับส่วนต่างแล้ว: วันและราคาตามที่ขอไว้มีผล · ทางเดียวที่คำขอจะมีผล
   → paid · already · amount_mismatch · unknown · payment_expired · cancelled (ไม่เปลี่ยนอะไร)
   ช่วงยกเลิกฟรีเดิมหมดระหว่างรอ: ยังจ่ายได้ แต่ไม่ได้ช่วงฟรีกลับมาจากวันใหม่ จึงเลื่อนวันเอาค่าจองคืนไม่ได้ */
CREATE FUNCTION booking.pay_dates(p_change uuid, p_amount bigint, p_via text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; r booking.date_changes; v_now timestamptz; v_old date[]; v_new date[];
BEGIN
  SELECT x.* INTO b FROM booking.bookings x JOIN booking.date_changes c ON c.booking_id = x.id WHERE c.id = p_change FOR UPDATE OF x;
  IF b.id IS NULL THEN RETURN 'unknown'; END IF;
  SELECT * INTO r FROM booking.date_changes WHERE id = p_change FOR UPDATE;
  v_now := clock_timestamp();
  IF r.status = 'paid' THEN RETURN 'already'; END IF;
  IF r.status = 'expired' THEN RETURN 'payment_expired'; END IF;
  IF r.status <> 'awaiting_payment' OR b.status <> 'confirmed' THEN RETURN 'cancelled'; END IF;
  IF booking.hold_open(r.expires_at, v_now) IS NOT TRUE THEN RETURN 'payment_expired'; END IF;
  IF p_amount IS DISTINCT FROM r.due_amount THEN RETURN 'amount_mismatch'; END IF;
  v_old := ARRAY(SELECT booking.rental_dates(b.pick_at, b.rental_days)); v_new := ARRAY(SELECT booking.rental_dates(r.pick_at, r.rental_days));
  PERFORM booking.lock_these(b.id, v_old || v_new);
  PERFORM booking.free_these(b.id, ARRAY(SELECT d FROM unnest(v_old) d WHERE NOT d = ANY (v_new)));
  UPDATE booking.date_changes SET status = 'paid', paid_at = v_now, paid_via = p_via, ended_at = v_now WHERE id = p_change;
  UPDATE booking.bookings SET pick_at = r.pick_at, return_at = r.return_at, rental_days = r.rental_days, rent_amount = (r.prices ->> 'rent')::bigint, addons_amount = (r.prices ->> 'addons')::bigint,
         discount_amount = (r.prices ->> 'discount')::bigint, total_amount = r.total_amount, pay_at_shop_amount = r.total_amount,
         free_cancel_until = CASE WHEN v_now > b.free_cancel_until THEN least(b.free_cancel_until, r.free_cancel_until) ELSE r.free_cancel_until END WHERE id = b.id;
  UPDATE booking.booking_items i SET price_per_day = x."perDay", was_amount = x.was, line_amount = x.total, deal_code = x.deal, insurance_per_day = x.insurance
    FROM jsonb_to_recordset(r.prices -> 'items') AS x(id uuid, "perDay" bigint, was bigint, total bigint, deal text, insurance bigint) WHERE i.id = x.id AND i.booking_id = b.id;
  UPDATE booking.booking_addons a SET line_amount = x.amount FROM jsonb_to_recordset(r.prices -> 'addonLines') AS x(id uuid, amount bigint) WHERE a.id = x.id AND a.booking_id = b.id;
  UPDATE booking.booking_fees SET base_amount = r.fee_base, fee_amount = n.fee, vat_amount = n.vat, net_amount = n.fee - n.vat, paid_amount = paid_amount + r.due_amount
    FROM (SELECT x.fee, CASE WHEN x.vat_registered THEN round(x.fee::numeric * 7 / 107)::bigint ELSE 0 END AS vat
            FROM (SELECT booking.fee_of(r.fee_base, applied_rate, min_amount) AS fee, vat_registered FROM booking.booking_fees WHERE booking_id = b.id) x) n
   WHERE booking_id = b.id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)   -- ไม่มียอดค่าจอง: ร้านอ่านประวัติได้
  VALUES (b.shop_id, b.id, 'dates_changed', 'guest', jsonb_build_object('pickAt', b.pick_at, 'returnAt', b.return_at, 'rentalDays', b.rental_days, 'totalAmount', b.total_amount),
          jsonb_build_object('pickAt', r.pick_at, 'returnAt', r.return_at, 'rentalDays', r.rental_days, 'totalAmount', r.total_amount), r.total_amount - b.total_amount);
  RETURN 'paid';
END $$;
COMMENT ON FUNCTION booking.pay_dates(uuid, bigint, text) IS 'ได้รับส่วนต่างค่าจองแล้ว: วันใหม่มีผล ทางเดียวที่คำขอเปลี่ยนวันจะมีผล (0095)';

-- ---------- หมดเวลา ----------
CREATE FUNCTION booking.expire_change(p_change uuid) RETURNS boolean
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
         b.ref_no || CASE WHEN v_en THEN ' · Time to pay ran out. Your booking is as it was' ELSE ' · หมดเวลาจ่ายส่วนต่าง การจองเดิมยังอยู่ครบ' END, '#/trips/' || b.ref_no
    FROM core.users u WHERE u.id = b.customer_id AND u.archived_at IS NULL;
  RETURN true;
END $$;

-- เหมือน 0088 เพิ่มคำขอเปลี่ยนวัน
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
  RETURN n;
END $$;
COMMENT ON FUNCTION booking.expire_due() IS 'ปล่อยทุกการจองและคำขอเปลี่ยนวันที่ครบเวลาจ่ายแล้ว (0088, 0095) · API เรียกก่อนทุกคำขอ และงานเบื้องหลังเรียกเป็นระยะเพื่อส่งอีเมล · คืนจำนวนที่ปล่อย';

/* หน้า "หาการจอง" ด้วยเลขและ PIN: ค่าจองที่จ่ายจริง ไม่ใช่ที่คำนวณได้หลังเปลี่ยนวัน · ยังไม่จ่าย = ที่ต้องจ่าย · ร้านเรียกได้ Null เสมอ */
CREATE FUNCTION booking.find_booking_paid(p_ref text, p_pin_hash text) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT coalesce(f.paid_amount, f.fee_amount) FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL AND app.shop_id() IS NULL $$;
COMMENT ON FUNCTION booking.find_booking_paid(text, text) IS 'ค่าจองที่จ่ายจริง (สตางค์) เมื่อหมายเลขการจองและ hash ของ PIN ตรงกัน (0095)';
REVOKE ALL ON FUNCTION booking.find_booking_paid(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.find_booking_paid(text, text) TO chounngang_app;

REVOKE ALL ON FUNCTION booking.lock_these(uuid, date[]), booking.free_these(uuid, date[]), booking.take_these(uuid, date[]), booking.request_dates(uuid, jsonb, int, int), booking.end_change(uuid, text),
  booking.change_over(), booking.cancel_dates(uuid), booking.pay_dates(uuid, bigint, text), booking.expire_change(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.request_dates(uuid, jsonb, int, int), booking.cancel_dates(uuid) TO chounngang_app;
GRANT EXECUTE ON FUNCTION booking.pay_dates(uuid, bigint, text) TO chounngang_worker;

COMMIT;
