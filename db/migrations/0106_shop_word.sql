-- 0106 ชื่อร้านที่ขึ้นต้นด้วย "ร้าน" อยู่แล้ว ไม่เติมคำนี้ซ้ำในเหตุผลตอนทีมงานย้ายการจอง (กติกาเดียวกับ src/data/shop-word.js)
--   ฟังก์ชันเหมือน 0093 ทุกบรรทัด ยกเว้น cancel_reason · สิทธิ์และคำอธิบายเดิมยังอยู่ (CREATE OR REPLACE)
--   เหตุผลที่บันทึกไปแล้วไม่แก้ย้อนหลัง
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
         cancel_reason = left('ร้านจัดรถให้ไม่ได้ ทีมงานย้ายไป' || CASE WHEN s.name_th ~ '^\s*ร้าน' THEN regexp_replace(s.name_th, '^\s+', '') ELSE 'ร้าน ' || s.name_th END || ' (การจอง ' || p_ref || ')', 500) WHERE id = p_old;
  PERFORM booking.give_back(p_old);
  v_event := jsonb_build_object('status', 'cancelled', 'movedTo', p_ref, 'reason', btrim(p_reason));
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change) VALUES (o.shop_id, p_old, 'moved', 'platform', '{"status":"confirmed"}', v_event, -o.total_amount);
  INSERT INTO booking.booking_events (shop_id, booking_id, kind, actor_type, after) VALUES (p_shop, v_new, 'created', 'platform', jsonb_build_object('refNo', p_ref, 'total', v_rent, 'movedFrom', o.ref_no));
  RETURN v_new;
END $function$;
