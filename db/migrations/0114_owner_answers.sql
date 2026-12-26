-- 0114 คำตอบ 3 เรื่องของเจ้าของโปรเจกต์ 26 ธ.ค. 2026 (KickRent รอบ 1 · สเปกข้อ 3.1 และ 3.3)
--   1) เลื่อนวันแล้วค่าจองถูกลงโดยไม่ได้ลดจำนวนวัน: ลูกค้าเลือกเลื่อนเลยโดยไม่รับส่วนต่างได้ · บันทึกใน booking.fee_kept (ร้านอ่านไม่ได้)
--   2) คืนรถก่อนกำหนด: วันที่เหลือรวมวันที่กดคืนกลับมาว่างทุกการเช่า ไม่ใช่เฉพาะที่เคยต่อ · การเช่าที่ปิดไปแล้วก่อนไฟล์นี้ไม่ถูกแตะ
--   3) ย้ายร้าน: ใช้เวลายกเลิกฟรีของร้านที่ดีกว่าสำหรับลูกค้า ไม่ว่าลูกค้าหรือทีมงานย้าย · การจองที่ไม่มีค่าจองคงเดิม

BEGIN;

-- ---------- 1) ไม่รับส่วนต่าง ----------
/* เหมือน 0094 เพิ่ม spare: ส่วนต่างที่ลูกค้าไม่ได้คืนถ้าเลือกเลื่อนเลย = ยอดที่จ่ายจริง ลบค่าจองที่คิดได้ (0 = ไม่ต้องเลือก)
   ย้ายร้านมา: ให้เลือกเมื่อถูกลงเพราะวันเท่านั้น (lower) แต่ยอดบอกตามจริง */
DROP FUNCTION booking.fee_change(uuid, bigint);
CREATE FUNCTION booking.fee_change(p_booking uuid, p_base bigint) RETURNS TABLE (fee bigint, paid bigint, due bigint, lower boolean, spare bigint)
LANGUAGE sql STABLE AS $$
  SELECT x.fee, x.paid, CASE WHEN x.more > 0 AND x.more >= x.threshold THEN x.more ELSE 0 END, x.less, CASE WHEN x.less THEN x.paid - x.fee ELSE 0 END
    FROM (SELECT n.fee, f.paid_amount AS paid, f.change_threshold AS threshold, coalesce(f.moved_difference, 0) AS moved,
                 n.fee - greatest(coalesce(f.moved_difference, 0), 0) - f.paid_amount AS more,
                 n.fee < f.paid_amount AND n.fee - coalesce(f.moved_difference, 0) < f.paid_amount AS less
            FROM booking.booking_fees f, LATERAL (SELECT booking.fee_of(p_base, f.applied_rate, f.min_amount) AS fee) n
           WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL) x
$$;
COMMENT ON FUNCTION booking.fee_change(uuid, bigint) IS 'ค่าจองเมื่อฐานเปลี่ยน เทียบกับยอดที่จ่ายจริงและเงื่อนไขที่เก็บไว้กับการจอง (0094) · spare = ส่วนต่างที่ไม่คืนถ้าเลื่อนเลย (0114)';
REVOKE ALL ON FUNCTION booking.fee_change(uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.fee_change(uuid, bigint) TO chounngang_app, chounngang_worker, chounngang_admin;

CREATE TABLE booking.fee_kept (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  paid_amount bigint NOT NULL CHECK (paid_amount > 0),
  fee_amount bigint NOT NULL CHECK (fee_amount >= 0),
  kept_amount bigint NOT NULL CHECK (kept_amount > 0),
  pick_was timestamptz NOT NULL,
  return_was timestamptz NOT NULL,
  pick_at timestamptz NOT NULL,
  return_at timestamptz NOT NULL,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fee_kept_amounts CHECK (fee_amount + kept_amount = paid_amount),
  CONSTRAINT fee_kept_period CHECK (return_at > pick_at AND return_was > pick_was)
);
CREATE INDEX fee_kept_booking_idx ON booking.fee_kept (booking_id, created_at);
COMMENT ON TABLE booking.fee_kept IS 'ลูกค้าเลื่อนวันแล้วค่าจองถูกลง และเลือกไม่รับส่วนต่าง (0114) · 1 แถวต่อการเลื่อน 1 ครั้ง · เขียนผ่าน booking.keep_fee เท่านั้น · ร้านอ่านไม่ได้ (จึงไม่มี shop_id)';
COMMENT ON COLUMN booking.fee_kept.booking_id IS 'การจองที่เลื่อนวัน';
COMMENT ON COLUMN booking.fee_kept.paid_amount IS 'ค่าจองที่จ่ายจริง ซึ่งคงเดิม (สตางค์)';
COMMENT ON COLUMN booking.fee_kept.fee_amount IS 'ค่าจองที่คำนวณได้ของวันใหม่ (สตางค์)';
COMMENT ON COLUMN booking.fee_kept.kept_amount IS 'ส่วนต่างที่ลูกค้าเลือกไม่รับคืน (สตางค์) = paid_amount ลบ fee_amount';
COMMENT ON COLUMN booking.fee_kept.pick_was IS 'วันเวลารับรถเดิม';
COMMENT ON COLUMN booking.fee_kept.return_was IS 'วันเวลาคืนรถเดิม';
COMMENT ON COLUMN booking.fee_kept.pick_at IS 'วันเวลารับรถใหม่';
COMMENT ON COLUMN booking.fee_kept.return_at IS 'วันเวลาคืนรถใหม่';
COMMENT ON COLUMN booking.fee_kept.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN booking.fee_kept.created_by IS 'ลูกค้าที่เลือก';
COMMENT ON COLUMN booking.fee_kept.created_at IS 'เลือกเมื่อ';
COMMENT ON COLUMN booking.fee_kept.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_kept.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.fee_kept.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER fee_kept_touch BEFORE UPDATE ON booking.fee_kept FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.fee_kept ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_kept_customer ON booking.fee_kept FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT ON booking.fee_kept TO chounngang_app, chounngang_admin, chounngang_worker;

/* บันทึกว่าลูกค้าไม่รับส่วนต่าง ก่อนเลื่อนวันในธุรกรรมเดียวกัน: ล็อกการจองแล้วคิดยอดใหม่ที่นี่ ไม่เชื่อผู้เรียก
   ยอดไม่ตรงกับที่ลูกค้าเห็น หรือลดจำนวนวัน = ไม่บันทึกและไม่เลื่อน */
CREATE FUNCTION booking.keep_fee(p_booking uuid, p_base bigint, p_spare bigint, p_pick timestamptz, p_return timestamptz, p_days int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; f record;
BEGIN
  SELECT * INTO b FROM booking.bookings WHERE id = p_booking FOR UPDATE;
  IF b.id IS NULL OR app.shop_id() IS NOT NULL OR b.customer_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF b.status <> 'confirmed' THEN RAISE EXCEPTION 'not_changeable' USING ERRCODE = 'P0001', HINT = 'not_changeable'; END IF;
  SELECT * INTO f FROM booking.fee_change(p_booking, p_base);
  IF f.lower IS NOT TRUE OR f.spare IS DISTINCT FROM p_spare OR p_days < b.rental_days THEN RAISE EXCEPTION 'fee_lower' USING ERRCODE = 'P0001', HINT = 'fee_lower'; END IF;
  INSERT INTO booking.fee_kept (booking_id, paid_amount, fee_amount, kept_amount, pick_was, return_was, pick_at, return_at)
  VALUES (p_booking, f.paid, f.fee, f.spare, b.pick_at, b.return_at, p_pick, p_return);
END $$;
COMMENT ON FUNCTION booking.keep_fee(uuid, bigint, bigint, timestamptz, timestamptz, int) IS 'ลูกค้าเลื่อนวันโดยไม่รับส่วนต่างค่าจอง: ตรวจยอดหลังล็อกแล้วบันทึก (0114)';
REVOKE ALL ON FUNCTION booking.keep_fee(uuid, bigint, bigint, timestamptz, timestamptz, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.keep_fee(uuid, bigint, bigint, timestamptz, timestamptz, int) TO chounngang_app;

-- ---------- 2) คืนรถก่อนกำหนด ----------
/* วันที่กลับมาว่างถ้าคืนรถตอนนี้: วันนี้ (เวลาไทย) จนถึงวันสุดท้ายที่การเช่ากันไว้ รวมวันที่กดคืน เหมือนวันคืนรถปกติที่คนอื่นจองต่อได้
   วันนี้เองว่างเมื่อยังไม่ถึงวันคืนที่ตกลงไว้เท่านั้น: คืนในวันนั้นหรือช้ากว่า ปฏิทินไม่เปลี่ยน แม้การเช่าที่คืนช้ากว่าเวลารับจะกันวันนั้นไว้ */
CREATE FUNCTION booking.days_left(p_root uuid, p_at timestamptz DEFAULT clock_timestamp()) RETURNS SETOF date
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT d FROM booking.bookings b, LATERAL booking.rental_held(b.id) d
   WHERE b.id = p_root AND (d > (p_at AT TIME ZONE 'Asia/Bangkok')::date OR (d = (p_at AT TIME ZONE 'Asia/Bangkok')::date AND d < (b.return_at AT TIME ZONE 'Asia/Bangkok')::date)) ORDER BY d
$$;
COMMENT ON FUNCTION booking.days_left(uuid, timestamptz) IS 'วันที่กลับมาว่างถ้าคืนรถก่อนวันที่ตกลงไว้ รวมวันที่กดคืน (0114)';

/* บอกร้านก่อนกดรับคืน: วันที่คนอื่นจะจองได้จริง (ร้านเปิดอยู่ รุ่นเปิดขาย วันไม่ปิดขาย และคืนแล้วมีรถว่าง) รวมวันของส่วนที่เกินซึ่งยังรอจ่าย เพราะจบไปพร้อมกัน
   เห็นเฉพาะการจองของร้านที่เปิดอยู่ */
CREATE FUNCTION booking.opens_on_return(p_booking uuid) RETURNS SETOF date
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT DISTINCT d.day FROM booking.bookings b JOIN shop.shops s ON s.id = b.shop_id AND s.status = 'active'
    JOIN (SELECT booking_id, fleet_line_id, sum(quantity)::int AS qty FROM booking.booking_items GROUP BY 1, 2) i ON i.booking_id = b.id
    JOIN shop.fleet_lines f ON f.id = i.fleet_line_id AND f.is_on_sale AND f.archived_at IS NULL
    JOIN shop.inventory_days d ON d.fleet_line_id = i.fleet_line_id AND NOT d.stop_sell AND d.archived_at IS NULL AND d.units_total - d.units_blocked - d.units_sold + i.qty > 0
   WHERE b.id = p_booking AND b.status = 'picked_up' AND b.rental_id IS NULL AND b.shop_id = app.shop_id() AND app.is_member()
     AND d.day IN (SELECT booking.days_left(p_booking) UNION SELECT unnest(x.held_days) FROM booking.bookings x WHERE x.rental_id = p_booking AND x.status = 'awaiting_payment')
     AND d.day >= (clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date
   ORDER BY 1
$$;
COMMENT ON FUNCTION booking.opens_on_return(uuid) IS 'ถ้าร้านกดรับคืนตอนนี้ วันไหนจะเปิดให้คนอื่นจอง (0114)';

/* เหมือน 0100 แต่วันที่เหลือกลับมาว่างทุกการเช่า ไม่ใช่เฉพาะที่เคยต่อ · เปลี่ยนแค่ปฏิทินรถ ไม่แตะเงิน วันคืนที่ตกลงไว้ หรือเงื่อนไข */
CREATE OR REPLACE FUNCTION booking.rental_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record;
BEGIN
  IF NEW.rental_id IS NOT NULL THEN RETURN NULL; END IF;   -- ส่วนที่เกินปิดโดยการจองแรกข้างล่างนี้
  PERFORM booking.end_extension(e.id, 'closed', CASE WHEN session_user = 'chounngang_admin' THEN 'platform' ELSE 'shop' END) FROM booking.extensions e WHERE e.booking_id = NEW.id AND e.status = 'waiting';
  PERFORM 1 FROM booking.bookings WHERE rental_id = NEW.id AND status IN ('awaiting_payment', 'confirmed', 'picked_up') ORDER BY pick_at, id FOR UPDATE;
  PERFORM booking.lock_these(NEW.id, ARRAY(SELECT booking.rental_held(NEW.id)));
  FOR x IN SELECT id, status, pick_at FROM booking.bookings WHERE rental_id = NEW.id AND status IN ('awaiting_payment', 'confirmed', 'picked_up') ORDER BY pick_at, id LOOP
    IF x.status = 'awaiting_payment' THEN PERFORM booking.end_hold(x.id, 'payment_expired'); CONTINUE; END IF;
    UPDATE booking.bookings SET status = 'returned', returned_at = CASE WHEN x.pick_at < coalesce(NEW.returned_at, clock_timestamp()) THEN coalesce(NEW.returned_at, clock_timestamp()) END WHERE id = x.id;
  END LOOP;
  PERFORM booking.free_these(NEW.id, ARRAY(SELECT booking.days_left(NEW.id)));
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.rental_over() IS 'คืนรถแล้ว: จบคำขอเช่าต่อที่รออยู่ ปิดทุกส่วนที่เกิน และคืนวันที่เหลือของทุกการเช่า (0099, 0100, 0114)';
REVOKE ALL ON FUNCTION booking.days_left(uuid, timestamptz), booking.opens_on_return(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.opens_on_return(uuid) TO chounngang_app;

-- ---------- 3) เวลายกเลิกฟรีหลังย้ายร้าน ----------
/* เก็บเป็นชั่วโมงก่อนรับรถในรายการรถของการจองใหม่ ที่เดียวกับที่เก็บเงื่อนไขตอนจอง: เปลี่ยนวันแล้วเลื่อนตาม และย้ายครั้งต่อไปเทียบต่อจากค่านี้
   วันรับรถตอนย้ายเท่าเดิม จึงเทียบเวลาสิ้นสุดของสองการจองได้ตรงๆ · เฉพาะการจองที่มีค่าจอง */
CREATE FUNCTION booking.better_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_hours int;
BEGIN
  IF OLD.free_cancel_until IS NULL OR NOT EXISTS (SELECT 1 FROM booking.booking_fees WHERE booking_id = NEW.id AND paid_at IS NOT NULL) THEN RETURN NULL; END IF;
  v_hours := greatest(0, ceil(extract(epoch FROM OLD.pick_at - OLD.free_cancel_until) / 3600));
  UPDATE booking.booking_items SET late_cancel_fee_days = CASE WHEN free_cancel_hours IS NULL THEN 0 ELSE late_cancel_fee_days END, free_cancel_hours = least(free_cancel_hours, v_hours)
   WHERE booking_id = NEW.moved_to_booking_id AND (free_cancel_hours IS NULL OR free_cancel_hours > v_hours);
  UPDATE booking.bookings SET free_cancel_until = greatest(free_cancel_until, OLD.free_cancel_until) WHERE id = NEW.moved_to_booking_id AND free_cancel_until IS DISTINCT FROM greatest(free_cancel_until, OLD.free_cancel_until);
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.better_cancel() IS 'ย้ายร้านเพราะร้านเดิมจัดรถให้ไม่ได้: การจองใหม่ใช้เวลายกเลิกฟรีของร้านที่ให้ลูกค้ามากกว่า (0114)';
REVOKE ALL ON FUNCTION booking.better_cancel() FROM PUBLIC;
CREATE TRIGGER bookings_better_cancel AFTER UPDATE OF moved_to_booking_id ON booking.bookings FOR EACH ROW
  WHEN (OLD.moved_to_booking_id IS NULL AND NEW.moved_to_booking_id IS NOT NULL) EXECUTE FUNCTION booking.better_cancel();
COMMENT ON COLUMN booking.booking_items.free_cancel_hours IS 'ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง สำเนาจากแพ็กเกจตอนจอง · ย้ายร้านมา = ของร้านที่ดีกว่าสำหรับลูกค้า (0114) · Null = ไม่คืนเงิน';

-- ---------- คำถามที่พบบ่อย ----------
-- เปลี่ยนวันแล้วค่าจองลดลง (ข้อความเดียวกับ src/data/faqs.js) · แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิม แยกทีละภาษา ที่ทีมงานแก้เองแล้วไม่ทับ เหมือน 0105
WITH said (lang, old, new) AS (VALUES
  ('th', $z$ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลง ให้ยกเลิกแล้วจองใหม่$z$,
   $z$ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลงโดยไม่ได้ลดจำนวนวัน เลือกได้ว่าจะเปลี่ยนเลยโดยไม่คืนส่วนต่าง หรือยกเลิกแล้วจองใหม่ ถ้าลดจำนวนวัน ให้ยกเลิกแล้วจองใหม่$z$),
  ('en', $z$Yes, before pick-up and while you can still cancel for free. In My bookings, choose "Change dates". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down, cancel and book again.$z$,
   $z$Yes, before pick-up and while you can still cancel for free. In My bookings, choose "Change dates". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down and you keep as many days, choose: change now without getting the difference back, or cancel and book again. For fewer days, cancel and book again.$z$),
  ('zh', $z$可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少，请取消后重新预订。$z$,
   $z$可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少而天数没有减少，您可以选择直接改期（差额不退），或取消后重新预订。如果减少天数，请取消后重新预订。$z$)
), row AS (
  SELECT f.id, max(s.new) FILTER (WHERE s.lang = 'th' AND f.answer_th = s.old) AS th, max(s.new) FILTER (WHERE s.lang = 'en' AND f.answer_en = s.old) AS en, max(s.new) FILTER (WHERE s.lang = 'zh' AND f.answer_zh = s.old) AS zh
    FROM content.faqs f CROSS JOIN said s WHERE f.code = 'change_dates' GROUP BY f.id
)
UPDATE content.faqs f SET answer_th = coalesce(row.th, f.answer_th), answer_en = coalesce(row.en, f.answer_en), answer_zh = coalesce(row.zh, f.answer_zh), updated_at = now(), row_version = f.row_version + 1
  FROM row WHERE row.id = f.id AND (row.th IS NOT NULL OR row.en IS NOT NULL OR row.zh IS NOT NULL);

COMMIT;
