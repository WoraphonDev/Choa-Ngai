-- 0115 ปัดค่าจองเป็นหลักสิบ (KickRent รอบ 1 · โซเคาะ 26 ธ.ค. 2026 · สเปกข้อ 3.1)
--   ค่าจอง = มากกว่าระหว่าง (ฐาน × อัตรา ปัดเป็นหลักที่ตั้งไว้ ครึ่งทางปัดขึ้น) กับขั้นต่ำ · ปัดครั้งเดียวจากยอดที่ยังไม่ปัด · ขั้นต่ำไม่ถูกปัดเป็นหลัก แค่เป็นบาทเต็มเหมือนเดิม
--   booking_fees.round_baht    หลักที่ปัดของการจองนั้น เก็บไว้ตลอด รวมตอนเลื่อนวันและย้ายร้าน
--                              ค่าเริ่มต้น 1 = ปัดเป็นบาทเต็ม: การจองที่มีอยู่แล้วทุกแถว และแถวที่โค้ดรุ่นก่อนหน้าสร้าง ได้ผลเดิมทุกยอด
--   booking_fee.round_to       ค่าตั้งในหลังบ้าน ใช้กับการจองใหม่ (รวมส่วนที่เกินวันต่อฟรี) เริ่มต้น 10
--   สูตรอยู่ที่ booking.fee_of และ CHECK ของตาราง ตรงกับ src/data/booking-fee.js · ฟังก์ชันอื่นในไฟล์นี้เหมือนเดิมทุกบรรทัด เพิ่มแค่หลักที่ปัด

BEGIN;

ALTER TABLE booking.booking_fees
  ADD COLUMN round_baht integer NOT NULL DEFAULT 1 CONSTRAINT booking_fees_round_baht_check CHECK (round_baht >= 1);
COMMENT ON COLUMN booking.booking_fees.round_baht IS 'ปัดค่าจองเป็นหลักกี่บาท ณ วันจอง (booking_fee.round_to) · 1 = บาทเต็ม ใช้กับการจองก่อน 0115 · ไม่เปลี่ยนเมื่อเลื่อนวันหรือย้ายร้าน (0115)';
COMMENT ON COLUMN booking.booking_fees.fee_amount IS 'ค่าจองที่คำนวณได้ (สตางค์) จากฐานล่าสุด = มากกว่าระหว่าง ฐาน × อัตราที่ใช้จริง ปัดเป็นหลัก round_baht บาท (ครึ่งทางปัดขึ้น) กับขั้นต่ำ · หลังเปลี่ยนวันอาจไม่เท่ายอดที่จ่าย ดู paid_amount';
GRANT INSERT (round_baht) ON booking.booking_fees TO chounngang_app;

-- ยอดต้องตรงกับเงื่อนไขในแถวเดียวกันเสมอ เหมือนเดิม · หลัก 1 ให้ผลเท่าสูตรเดิมทุกค่า: ปัดแล้วเทียบ = เทียบแล้วปัด
ALTER TABLE booking.booking_fees DROP CONSTRAINT booking_fees_amount,
  ADD CONSTRAINT booking_fees_amount CHECK (CASE WHEN round_baht >= 1 THEN fee_amount = greatest(floor(base_amount * applied_rate / (round_baht * 100) + 0.5) * (round_baht * 100), floor(min_amount / 100.0 + 0.5) * 100) ELSE false END);   -- CASE: หลัก 0 ไม่ถึงการหาร

DROP FUNCTION booking.fee_of(bigint, numeric, bigint);
CREATE FUNCTION booking.fee_of(p_base bigint, p_rate numeric, p_min bigint, p_round integer) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT greatest(floor(p_base * p_rate / (p_round * 100) + 0.5) * (p_round * 100), floor(p_min / 100.0 + 0.5) * 100)::bigint $$;
COMMENT ON FUNCTION booking.fee_of(bigint, numeric, bigint, integer) IS 'ค่าจองจากฐาน อัตราที่ใช้จริง ขั้นต่ำ และหลักที่ปัด (บาท) สูตรเดียวกับ CHECK ของ booking_fees (0094, 0115)';
REVOKE ALL ON FUNCTION booking.fee_of(bigint, numeric, bigint, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.fee_of(bigint, numeric, bigint, integer) TO chounngang_app, chounngang_worker, chounngang_admin;

-- ---------- ที่ใช้สูตร ----------
-- เหมือน 0114
CREATE OR REPLACE FUNCTION booking.fee_change(p_booking uuid, p_base bigint) RETURNS TABLE (fee bigint, paid bigint, due bigint, lower boolean, spare bigint)
LANGUAGE sql STABLE AS $$
  SELECT x.fee, x.paid, CASE WHEN x.more > 0 AND x.more >= x.threshold THEN x.more ELSE 0 END, x.less, CASE WHEN x.less THEN x.paid - x.fee ELSE 0 END
    FROM (SELECT n.fee, f.paid_amount AS paid, f.change_threshold AS threshold, coalesce(f.moved_difference, 0) AS moved,
                 n.fee - greatest(coalesce(f.moved_difference, 0), 0) - f.paid_amount AS more,
                 n.fee < f.paid_amount AND n.fee - coalesce(f.moved_difference, 0) < f.paid_amount AS less
            FROM booking.booking_fees f, LATERAL (SELECT booking.fee_of(p_base, f.applied_rate, f.min_amount, f.round_baht) AS fee) n
           WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL) x
$$;

-- เหมือน 0094
CREATE OR REPLACE FUNCTION booking.fee_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE booking.booking_fees n SET change_threshold = o.change_threshold, moved_difference = booking.fee_of(b.total_amount, n.applied_rate, n.min_amount, n.round_baht) - n.paid_amount
    FROM booking.booking_fees o, booking.bookings b
   WHERE o.booking_id = NEW.id AND n.booking_id = NEW.moved_to_booking_id AND b.id = NEW.moved_to_booking_id AND n.paid_at IS NOT NULL;
  RETURN NULL;
END $$;

-- เหมือน 0095
CREATE OR REPLACE FUNCTION booking.pay_dates(p_change uuid, p_amount bigint, p_via text) RETURNS text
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
            FROM (SELECT booking.fee_of(r.fee_base, applied_rate, min_amount, round_baht) AS fee, vat_registered FROM booking.booking_fees WHERE booking_id = b.id) x) n
   WHERE booking_id = b.id;
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)   -- ไม่มียอดค่าจอง: ร้านอ่านประวัติได้
  VALUES (b.shop_id, b.id, 'dates_changed', 'guest', jsonb_build_object('pickAt', b.pick_at, 'returnAt', b.return_at, 'rentalDays', b.rental_days, 'totalAmount', b.total_amount),
          jsonb_build_object('pickAt', r.pick_at, 'returnAt', r.return_at, 'rentalDays', r.rental_days, 'totalAmount', r.total_amount), r.total_amount - b.total_amount);
  RETURN 'paid';
END $$;

-- ---------- ย้ายร้าน: หลักที่ปัดไปกับการจองใหม่ ----------
-- เหมือน 0088
CREATE OR REPLACE FUNCTION booking.move_fee(p_from uuid, p_to uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM booking.bookings o JOIN booking.bookings n ON n.customer_id = o.customer_id
                  WHERE o.id = p_from AND n.id = p_to AND o.id <> n.id AND o.customer_id = app.user_id() AND o.status = 'confirmed' AND n.status = 'confirmed'
                    AND n.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO booking.booking_fees (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
                                    expires_at, paid_at, paid_amount, paid_via, round_baht)
  SELECT p_to, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount,
         expires_at, paid_at, paid_amount, paid_via, round_baht FROM booking.booking_fees WHERE booking_id = p_from;
END $$;

-- เหมือน 0106
CREATE OR REPLACE FUNCTION booking.team_move(p_old uuid, p_shop uuid, p_ref text, p_pin_hash text, p_lines jsonb, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
  INSERT INTO booking.booking_fees (booking_id, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, expires_at, paid_at, paid_amount, paid_via, round_baht)
    SELECT v_new, base_amount, rate, min_amount, repeat_discount, discount_reason, applied_rate, fee_amount, vat_registered, vat_amount, net_amount, expires_at, paid_at, paid_amount, paid_via, round_baht
      FROM booking.booking_fees WHERE booking_id = p_old;
  IF shop.vat_registered(p_shop) THEN   -- คำขอใบกำกับภาษีไปด้วย ถ้าร้านใหม่ออกให้ได้ (เหมือนลูกค้าย้ายเอง)
    INSERT INTO booking.tax_invoices (shop_id, booking_id, buyer_type, buyer_name, buyer_tax_id, buyer_branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email)
      SELECT p_shop, v_new, buyer_type, buyer_name, buyer_tax_id, buyer_branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode, email
        FROM booking.tax_invoices WHERE booking_id = p_old AND archived_at IS NULL AND status <> 'issued';
  END IF;
  PERFORM booking.take_units(v_new);
  UPDATE booking.bookings SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_fee = 0, moved_to_booking_id = v_new,
         cancel_reason = left('ร้านจัดรถให้ไม่ได้ ทีมงานย้ายไป' || CASE WHEN s.name_th ~ '^\s*ร้าน' THEN regexp_replace(s.name_th, '^\s+', '') ELSE 'ร้าน ' || s.name_th END || ' (การจอง ' || p_ref || ')', 500) WHERE id = p_old;
  PERFORM booking.give_back(p_old);
  v_event := jsonb_build_object('status', 'cancelled', 'movedTo', p_ref, 'reason', btrim(p_reason));
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change) VALUES (o.shop_id, p_old, 'moved', 'platform', '{"status":"confirmed"}', v_event, -o.total_amount);
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (p_shop, v_new, 'created', 'platform', jsonb_build_object('refNo', p_ref, 'total', v_rent, 'movedFrom', o.ref_no));
  RETURN v_new;
END $function$;

-- ---------- โค้ดรุ่นก่อนหน้า ----------
/* โค้ดก่อนไฟล์นี้คิดค่าจองใหม่ตอนเลื่อนวันเป็นบาทเต็มเสมอ การจองที่ใช้หลักอื่นจึงชน CHECK และเลื่อนวันไม่ได้ถ้าถอยโค้ดกลับ
   รับเฉพาะยอดที่เท่ากับสูตรบาทเต็มของแถวนั้นพอดี แล้วเก็บยอดตามหลักของการจอง · ยอดอื่นยังชน CHECK เหมือนเดิม */
CREATE FUNCTION booking.fee_round() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.fee_amount = booking.fee_of(NEW.base_amount, NEW.applied_rate, NEW.min_amount, 1) THEN
    NEW.fee_amount := booking.fee_of(NEW.base_amount, NEW.applied_rate, NEW.min_amount, NEW.round_baht);
    NEW.vat_amount := CASE WHEN NEW.vat_registered THEN round(NEW.fee_amount::numeric * 7 / 107) ELSE 0 END;
    NEW.net_amount := NEW.fee_amount - NEW.vat_amount;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.fee_round() IS 'โค้ดรุ่นก่อน 0115 เลื่อนวันของการจองที่ไม่ได้ปัดเป็นบาทเต็ม: เก็บยอดตามหลักของการจอง (0115)';
REVOKE ALL ON FUNCTION booking.fee_round() FROM PUBLIC;
CREATE TRIGGER booking_fees_round BEFORE UPDATE OF base_amount, fee_amount ON booking.booking_fees FOR EACH ROW WHEN (NEW.round_baht <> 1) EXECUTE FUNCTION booking.fee_round();

-- ---------- ค่าตั้งค่า ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('booking_fee.round_to', 'booking', 'ปัดค่าจองเป็นหลัก (บาท)', 'ค่าจองปัดเป็นหลักนี้ ครึ่งทางปัดขึ้น เช่น หลัก 10: 54 บาทเป็น 50 และ 45 บาทเป็น 50 · 1 = ปัดเป็นบาทเต็ม · ค่าจองขั้นต่ำไม่ถูกปัด · ใช้กับการจองใหม่ การจองที่ทำไปแล้วไม่เปลี่ยน', 'integer', '10', '10', 1, 1000, 'บาท', 3);
-- 0 ค่าติดลบ และทศนิยม ต้องไม่ถึงสูตร ไม่ว่าใครแก้ค่านี้ทางไหน
ALTER TABLE sys.settings ADD CONSTRAINT settings_fee_round_to CHECK (key <> 'booking_fee.round_to' OR (jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^[1-9][0-9]{0,3}$'));

COMMIT;
