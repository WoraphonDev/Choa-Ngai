-- 0003 เปลี่ยนวันของการจอง · เขียนเอง (เหมือน 0002)
-- ย้ายรถของการจองไปวันใหม่ในธุรกรรมเดียว: คืนรถของวันเดิม เปลี่ยนวันในการจอง แล้วตัดรถของวันใหม่ครบทุกวัน
-- ถ้าวันใหม่มีรถไม่พอ ทั้งธุรกรรมล้ม (sold_out) การจองกลับเป็นวันเดิม
-- วันเดิมอ่านจากแถวการจองเอง ผู้เรียกจึงคืนรถของวันอื่นไม่ได้ · ราคาใหม่ API คำนวณและบันทึกต่อในธุรกรรมเดียวกัน

CREATE FUNCTION booking.change_dates(p_booking uuid, p_pick timestamptz, p_return timestamptz, p_days int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record; n int;
BEGIN
  SELECT id, shop_id, customer_id, pick_at, rental_days, status INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR b.status <> 'confirmed'
     OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_days < 1 OR p_return <= p_pick THEN
    RAISE EXCEPTION 'bad_period' USING ERRCODE = '22023';
  END IF;
  -- the old days back on sale
  FOR it IN SELECT fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id LOOP
    UPDATE shop.inventory_days d SET units_sold = greatest(0, d.units_sold - it.qty)
     WHERE d.fleet_line_id = it.fleet_line_id AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days));
  END LOOP;
  UPDATE booking.bookings SET pick_at = p_pick, return_at = p_return, rental_days = p_days WHERE id = p_booking;
  -- the new days taken, every one of them, or nothing
  FOR it IN SELECT fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items WHERE booking_id = p_booking GROUP BY fleet_line_id LOOP
    UPDATE shop.inventory_days d SET units_sold = d.units_sold + it.qty
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day IN (SELECT booking.rental_dates(p_pick, p_days))
       AND NOT d.stop_sell AND d.archived_at IS NULL
       AND d.units_total - d.units_sold - d.units_blocked >= it.qty;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> p_days THEN
      RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', DETAIL = it.fleet_line_id::text;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION booking.change_dates(uuid, timestamptz, timestamptz, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.change_dates(uuid, timestamptz, timestamptz, int) TO chounngang_app;
