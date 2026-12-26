-- 0110 ส่วนที่เกินวันต่อฟรี: รับจองเมื่อไร ใบกำกับภาษีเมื่อไร และยอดในหน้าหาการจอง (ผู้ตรวจรอบ 1 ครั้งที่ 3)
--   1) ต่อเกินวันฟรีใช้กติกาเดียวกับการจองใหม่: ร้านต้องเปิดอยู่ ลูกค้าต้องไม่ถูกบล็อก · ร้านที่กำลังปิดถาวร ต่อได้ไม่เกินวันปิด (วันต่อฟรีก็เช่นกัน)
--      ส่วนที่กดจองไว้และรอจ่ายอยู่แล้ว ยังจ่ายได้ เหมือนการจองปกติ
--   2) ร้านได้รับค่าเช่าของส่วนที่เกินเมื่อส่วนนั้นเริ่ม ไม่ใช่ตอนลูกค้าจ่ายค่าจอง · คืนรถก่อนเริ่ม = ไม่ได้รับ จึงไม่ต้องออกใบกำกับภาษี
--   3) หน้าหาการจองด้วยเลขและ PIN ได้วัน ค่าเช่า และค่าจองของส่วนที่เกินด้วย

-- ---------- 1) ต่อได้ถึงไหน ----------
/* part      ทำไมจองส่วนที่เกินเพิ่มไม่ได้ (Null = ได้): part_shop_off ร้านไม่ได้เปิดรับจอง · customer_blocked ทีมงานบล็อกบัญชีนี้
   last_day  ร้านกำลังปิดถาวร: คืนรถได้ช้าสุดวันไหน กติกาเดียวกับการเปลี่ยนวัน (วันปิด หรือวันคืนเดิมถ้าช้ากว่า) · Null = ไม่จำกัด
   ตอบเฉพาะลูกค้าของการจอง */
CREATE FUNCTION booking.extend_stop(p_booking uuid) RETURNS TABLE (part text, last_day date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status NOT IN ('active', 'closing') OR s.archived_at IS NOT NULL THEN 'part_shop_off'
              WHEN EXISTS (SELECT 1 FROM core.customer_blocks k WHERE k.user_id = b.customer_id AND k.lifted_at IS NULL AND k.archived_at IS NULL) THEN 'customer_blocked' END,
         CASE WHEN s.status = 'closing' THEN greatest(s.closes_on, (b.return_at AT TIME ZONE 'Asia/Bangkok')::date) END
    FROM booking.bookings b JOIN shop.shops s ON s.id = b.shop_id
   WHERE b.id = p_booking AND b.customer_id = app.user_id() AND app.shop_id() IS NULL
$$;
COMMENT ON FUNCTION booking.extend_stop(uuid) IS 'เช่าต่อ: ทำไมจองส่วนที่เกินเพิ่มไม่ได้ และคืนรถได้ช้าสุดวันไหนเมื่อร้านกำลังปิด (0110)';
REVOKE ALL ON FUNCTION booking.extend_stop(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.extend_stop(uuid) TO chounngang_app;

-- เหมือน 0100 บวกกติกาข้างบน
CREATE OR REPLACE FUNCTION booking.new_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.bookings; t record; v_stop record; v_code text; v_from date;
BEGIN
  SELECT * INTO r FROM booking.bookings WHERE id = NEW.rental_id FOR UPDATE;
  IF r.id IS NULL OR r.rental_id IS NOT NULL OR r.customer_id IS DISTINCT FROM NEW.customer_id OR r.shop_id <> NEW.shop_id OR r.bike_count <> NEW.bike_count OR NEW.payment_mode <> 'at_shop' OR NEW.package_id IS NOT NULL
     OR NEW.status <> 'awaiting_payment' OR NOT NEW.unconfirmed OR app.shop_id() IS NOT NULL OR r.customer_id IS DISTINCT FROM app.user_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM booking.rental_of(r.id);
  SELECT * INTO v_stop FROM booking.extend_stop(r.id);
  NEW.pick_at := r.return_at;   -- เริ่มตรงเวลาที่การเช่าหมดเสมอ
  v_code := CASE
    WHEN r.status <> 'picked_up' THEN 'extension_not_riding'
    WHEN clock_timestamp() >= r.return_at THEN 'extension_too_late'
    WHEN v_stop.part IS NOT NULL THEN v_stop.part
    WHEN (NEW.return_at AT TIME ZONE 'Asia/Bangkok')::date > v_stop.last_day THEN 'shop_closes'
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

-- คำขอด้วยวันต่อฟรี: ร้านเป็นคนยืนยันเองเหมือนเดิม เว้นแต่ขอเกินวันที่ร้านปิด · ส่วนที่เกินในคำขอเดียวกันใช้กติกาของส่วนที่เกิน
CREATE FUNCTION booking.extension_limits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v record; v_code text;
BEGIN
  SELECT * INTO v FROM booking.extend_stop(NEW.booking_id);
  v_code := CASE WHEN (coalesce(NEW.over_return_at, NEW.return_at) AT TIME ZONE 'Asia/Bangkok')::date > v.last_day THEN 'shop_closes' WHEN NEW.over_days > 0 THEN v.part END;
  IF v_code IS NOT NULL THEN RAISE EXCEPTION '%', v_code USING ERRCODE = 'P0001', HINT = v_code; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.extension_limits() IS 'คำขอเช่าต่อเกินวันที่ร้านปิดไม่ได้ และขอส่วนที่เกินไม่ได้เมื่อจองเพิ่มไม่ได้ (0110)';
REVOKE ALL ON FUNCTION booking.extension_limits() FROM PUBLIC;
CREATE TRIGGER extensions_limits BEFORE INSERT ON booking.extensions FOR EACH ROW EXECUTE FUNCTION booking.extension_limits();

-- ---------- 2) ร้านได้รับเงินของส่วนที่เกินเมื่อไร ----------
-- เหมือน 0082 บวกส่วนที่เกิน: picked_up_at ของส่วนที่เกินคือเวลาที่จ่ายค่าจอง จึงใช้เวลาที่ส่วนนั้นเริ่มแทน
CREATE OR REPLACE FUNCTION booking.money_on(p_booking uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT ((CASE WHEN b.rental_id IS NOT NULL THEN CASE WHEN b.status = 'picked_up' OR (b.status = 'returned' AND b.returned_at IS NOT NULL) THEN b.pick_at END
                WHEN b.payment_mode = 'pay_now' THEN (SELECT p.paid_at FROM pay.booking_checkouts p WHERE p.booking_id = b.id) ELSE b.picked_up_at END)
           AT TIME ZONE 'Asia/Bangkok')::date
    FROM booking.bookings b
   WHERE b.id = p_booking AND (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()))
$$;
COMMENT ON FUNCTION booking.money_on(uuid) IS 'วันที่ (เวลาไทย) ที่ร้านได้รับค่าเช่า: จ่ายออนไลน์ = วันที่จ่าย · จ่ายที่ร้าน = วันรับรถ · ส่วนที่เกินวันต่อฟรี = วันที่ส่วนนั้นเริ่ม (0110) · Null = ยังไม่ได้รับ (0082)';

CREATE FUNCTION booking.part_on_paper() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = NEW.booking_id AND b.rental_id IS NOT NULL AND NOT (b.status = 'picked_up' OR (b.status = 'returned' AND b.returned_at IS NOT NULL))) THEN
    RAISE EXCEPTION 'tax_invoice_not_open' USING ERRCODE = 'P0001', HINT = 'tax_invoice_not_open';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.part_on_paper() IS 'ออกใบกำกับภาษีให้ส่วนที่เกินได้เมื่อส่วนนั้นเริ่มแล้วเท่านั้น (0110)';
REVOKE ALL ON FUNCTION booking.part_on_paper() FROM PUBLIC;
CREATE TRIGGER tax_invoices_part BEFORE UPDATE OF status ON booking.tax_invoices FOR EACH ROW
  WHEN (OLD.status <> 'issued' AND NEW.status = 'issued') EXECUTE FUNCTION booking.part_on_paper();

-- ---------- 3) หน้าหาการจอง ----------
/* เหมือนที่หน้าการจองหลังล็อกอินรวม (partsOf ใน src/data/extension.js): วันและค่าเช่าไม่นับส่วนที่คืนรถก่อนเริ่ม · ค่าจองนับทุกส่วนที่จ่ายแล้วและไม่ได้คืน
   หน้านี้เป็นหน้าสาธารณะ ใครรู้เลขจองกับ PIN ก็เห็นยอดค่าจอง รวมร้านที่รู้ PIN ตอนส่งมอบรถ (ไม่ใช่ความลับ: หน้าร้านแสดงค่าเช่ากับค่าจองแยกกันอยู่แล้ว)
   fees เป็น Null เฉพาะเมื่อเรียกในฐานะร้าน */
CREATE FUNCTION booking.find_booking_added(p_ref text, p_pin_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT jsonb_build_object('days', coalesce(sum(x.rental_days) FILTER (WHERE x.used), 0), 'amount', coalesce(sum(x.total_amount) FILTER (WHERE x.used), 0),
            'fees', CASE WHEN app.shop_id() IS NULL THEN coalesce(sum(f.paid_amount) FILTER (WHERE NOT EXISTS (SELECT 1 FROM booking.fee_refunds r WHERE r.booking_id = x.id)), 0) END)
     FROM booking.bookings b
     JOIN (SELECT p.*, p.status IN ('confirmed', 'picked_up') OR (p.status = 'returned' AND p.returned_at IS NOT NULL) AS used FROM booking.bookings p WHERE NOT p.unconfirmed) x ON x.rental_id = b.id
     LEFT JOIN booking.booking_fees f ON f.booking_id = x.id
    WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL HAVING count(*) > 0 $$;
COMMENT ON FUNCTION booking.find_booking_added(text, text) IS 'วัน ค่าเช่า และค่าจองของส่วนที่เกินวันต่อฟรี เมื่อหมายเลขการจองและ hash ของ PIN ตรงกัน (0110) · Null = ไม่มี';
REVOKE ALL ON FUNCTION booking.find_booking_added(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.find_booking_added(text, text) TO chounngang_app;
