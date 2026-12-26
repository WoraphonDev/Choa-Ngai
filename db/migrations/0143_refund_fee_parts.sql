-- 0143 คืนส่วนต่างค่าจองเข้าบัตร เมื่อเปลี่ยนวันแล้วค่าจองถูกลง (KickRent รอบ 2 · สเปกข้อ 3.3 และ 3.15)
--   1) การคืนรู้ว่าเป็นส่วนต่างของการเปลี่ยนวันครั้งไหน (part_refund_id): เงินที่เข้า 1 ก้อนจึงคืนได้หลายครั้ง แต่ละครั้งไม่เกินยอดที่เหลือของก้อนนั้น
--   2) booking.part_refund บอกว่าคืนเข้าบัตรได้เท่าไร · booking.refund_part คิดใหม่หลังล็อก แล้วจดการคืนพร้อมลดค่าจองในธุรกรรมเดียว ไม่เชื่อยอดที่เว็บส่งมา
--   3) ทุกที่ที่เคยถือว่า 1 ก้อนคืนครั้งเดียวเต็มยอด: วางการคืนตอนยกเลิก (เฉพาะยอดที่เหลือ) ตรวจว่ามีเงินจริง ที่อยู่ของเงิน การจับคู่เลขการคืน และการส่ง
--   4) ก้อนเดียวกันส่งทีละรายการ: ผู้ให้บริการไม่รับรายการใหม่ระหว่างที่รายการก่อนยังไม่จบ
--   ลำดับการล็อก: 0126

BEGIN;

/* ล็อกตารางที่แก้พร้อมกันก่อน ไม่ได้ก็ปล่อยแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก (0124) */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      ALTER VIEW pay.refund_items OWNER TO CURRENT_USER;   -- ล็อกตัว view อย่างเดียว ไม่เปลี่ยนอะไร
      LOCK TABLE booking.fee_part_refunds, pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
ALTER TABLE pay.fee_refund_sends ADD COLUMN part_refund_id uuid REFERENCES booking.fee_part_refunds (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fee_refund_sends_one_debt CHECK (num_nonnulls(fee_refund_id, part_refund_id) <= 1);
CREATE INDEX fee_refund_sends_part_refund_idx ON pay.fee_refund_sends (part_refund_id) WHERE part_refund_id IS NOT NULL;
COMMENT ON COLUMN pay.fee_refund_sends.part_refund_id IS 'ส่วนต่างที่คืนเพราะเปลี่ยนวันแล้วค่าจองถูกลง (0143) · Null = คืนด้วยเหตุอื่น · รายการที่ลองใหม่ได้ค่านี้ตามรายการเดิมเสมอ';

/* การจองนี้กับการจองก่อนย้ายร้านที่ต่อกันมา สิ่งที่จ่ายไว้ให้ (การจองและคำขอเปลี่ยนวัน) และยอดที่จ่ายแบบจำลอง
   ก้อนแรก = ที่จ่ายสุทธิตอนนี้ ลบส่วนต่างที่จ่ายทีหลัง บวกส่วนต่างที่คืนไปแล้ว */
CREATE FUNCTION pay.paid_for(p_booking uuid, OUT line uuid[], OUT targets uuid[], OUT later bigint, OUT pretend bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f booking.booking_fees;
BEGIN
  WITH RECURSIVE l AS (SELECT p_booking AS id UNION SELECT b.id FROM l JOIN booking.bookings b ON b.moved_to_booking_id = l.id) SELECT array_agg(l.id) INTO line FROM l;
  targets := line || ARRAY(SELECT d.id FROM booking.date_changes d WHERE d.booking_id = ANY (line));
  SELECT * INTO f FROM booking.booking_fees WHERE booking_id = p_booking;
  SELECT coalesce(sum(d.due_amount), 0), coalesce(sum(d.due_amount) FILTER (WHERE d.paid_via = 'simulated'), 0) INTO later, pretend FROM booking.date_changes d WHERE d.booking_id = ANY (line) AND d.status = 'paid';
  later := later - (SELECT coalesce(sum(p.amount), 0) FROM booking.fee_part_refunds p WHERE p.booking_id = ANY (line));
  IF f.paid_via = 'simulated' THEN pretend := pretend + f.paid_amount - later; END IF;
END $$;
COMMENT ON FUNCTION pay.paid_for(uuid) IS 'ค่าจองที่จ่ายไว้มาจากไหนบ้าง: การจองที่ต่อกันมา สิ่งที่จ่ายให้ ส่วนต่างสุทธิหลังก้อนแรก และยอดจำลอง (0143)';

/* คืน p_amount เข้าบัตรจากก้อนไหนเท่าไร ใหม่ก่อน · ไม่พอทั้งยอด = ไม่มีแถว
   ก้อนที่โต้แย้งกับธนาคารหรือรอคนตรวจไม่นับ · จ่ายมานานเกินไปยังนับ เพราะทีมงานโอนให้ · ยอดที่เหลือทุกก้อนต้องตรงกับที่จ่ายสุทธิ ไม่ตรง = ไม่คืนเอง */
CREATE FUNCTION pay.card_parts(p_booking uuid, p_amount bigint) RETURNS TABLE (fee_charge_id uuid, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH p AS (SELECT * FROM pay.paid_for(p_booking)),
  c AS (SELECT x.id, x.paid_at, x.method, x.amount - x.refund_amount AS left_over, x.charged_back_at IS NULL AND x.disputes = '{}' AS sound FROM pay.fee_charges x, p WHERE x.target_id = ANY (p.targets) AND x.outcome = 'applied'),
  cards AS (SELECT c.id, c.left_over, coalesce(sum(c.left_over) OVER (ORDER BY c.paid_at DESC, c.id DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM c WHERE c.method = 'CARD' AND c.sound AND c.left_over > 0)
  SELECT cards.id, least(cards.left_over, p_amount - cards.before)::bigint FROM cards, p
   WHERE p_amount > 0 AND cards.before < p_amount AND (SELECT sum(left_over) FROM cards) >= p_amount
     AND (SELECT coalesce(sum(left_over), 0) FROM c) + p.pretend = (SELECT f.paid_amount FROM booking.booking_fees f WHERE f.booking_id = p_booking) $$;
COMMENT ON FUNCTION pay.card_parts(uuid, bigint) IS 'คืนยอดนี้เข้าบัตรจากก้อนไหนเท่าไร ใหม่ก่อน ไม่พอทั้งยอด = ไม่มีแถว (0143)';

-- ---------- 2) ----------
/* ฐานค่าจองใหม่นี้คืนส่วนต่างเข้าบัตรได้เท่าไร · 0 = ค่าจองไม่ลด คืนเฉพาะส่วนต่างไม่ได้ หรือคืนครบ 3 ครั้งแล้ว (นับรวมก่อนย้ายร้าน) */
CREATE FUNCTION booking.part_refund(p_booking uuid, p_base bigint) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT f.spare FROM booking.bookings b, booking.fee_change(b.id, p_base) f, pay.paid_for(b.id) p
    WHERE b.id = p_booking AND app.shop_id() IS NULL AND b.customer_id = app.user_id() AND f.lower AND f.spare > 0
      AND (SELECT count(*) FROM booking.fee_part_refunds x WHERE x.booking_id = ANY (p.line)) < 3
      AND EXISTS (SELECT 1 FROM pay.card_parts(b.id, f.spare))), 0) $$;
COMMENT ON FUNCTION booking.part_refund(uuid, bigint) IS 'เปลี่ยนวันแล้วคืนส่วนต่างค่าจองเข้าบัตรได้เท่าไร 0 = ใช้กติกาคืนเฉพาะส่วนต่างไม่ได้ (0143)';

/* ลูกค้าจะเปลี่ยนวัน: ล็อกทุกอย่างที่ยอดเงินขึ้นอยู่กับมัน ตามลำดับ 0126 ก่อนอ่านยอด ยกเลิก จ่ายส่วนต่าง และเปลี่ยนวันพร้อมกันจึงทำทีละอย่าง */
CREATE FUNCTION booking.hold_for_dates(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  p record;
BEGIN
  IF app.shop_id() IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM pay.paid_for(p_booking);
  PERFORM 1 FROM booking.bookings WHERE id = ANY (p.line) ORDER BY rental_id IS NOT NULL, id FOR UPDATE;
  PERFORM 1 FROM booking.booking_fees WHERE booking_id = p_booking FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-open:' || app.user_id(), 0));
  SELECT * INTO p FROM pay.paid_for(p_booking);   -- คำขอที่เพิ่งจ่ายระหว่างรอล็อก
  PERFORM pay.lock_money('{}', '{}', ARRAY(SELECT c.id FROM pay.fee_charges c WHERE c.target_id = ANY (p.targets) AND c.outcome = 'applied'));
END $$;
COMMENT ON FUNCTION booking.hold_for_dates(uuid) IS 'ล็อกการจอง ค่าจอง บัญชีลูกค้า และเงินที่เข้า ก่อนคิดยอดของวันใหม่ (0143)';

/* จดการคืนส่วนต่าง ในธุรกรรมเดียวกับที่เปลี่ยนวัน: คิดใหม่ทั้งหมดหลังล็อก ยอดไม่ตรงกับที่ลูกค้าเห็น = ไม่จดและไม่เปลี่ยน
   ย้ายมาร้านที่ถูกกว่า: ส่วนที่เคยเกินคืนไปพร้อมกันแล้ว ครั้งต่อไปจึงเทียบกับยอดใหม่ (moved_difference ที่ติดลบหมดหน้าที่) */
CREATE FUNCTION booking.refund_part(p_booking uuid, p_base bigint, p_amount bigint, p_pick timestamptz, p_return timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; f record; v_id uuid;
BEGIN
  PERFORM booking.hold_for_dates(p_booking);
  SELECT * INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.status <> 'confirmed' THEN RAISE EXCEPTION 'not_changeable' USING ERRCODE = 'P0001', HINT = 'not_changeable'; END IF;
  SELECT * INTO f FROM booking.fee_change(p_booking, p_base);
  IF p_amount IS NULL OR p_amount <= 0 OR booking.part_refund(p_booking, p_base) <> p_amount THEN RAISE EXCEPTION 'fee_lower' USING ERRCODE = 'P0001', HINT = 'fee_lower'; END IF;
  INSERT INTO booking.fee_part_refunds (booking_id, paid_amount, fee_amount, amount, pick_was, return_was, pick_at, return_at)
  VALUES (p_booking, f.paid, f.fee, f.spare, b.pick_at, b.return_at, p_pick, p_return) RETURNING id INTO v_id;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, part_refund_id, reason, amount)
  SELECT c.provider, c.mode, c.id, p_booking, v_id, 'dates_lower', x.amount FROM pay.card_parts(p_booking, p_amount) x JOIN pay.fee_charges c ON c.id = x.fee_charge_id ORDER BY c.id;
  UPDATE booking.booking_fees SET base_amount = p_base, fee_amount = f.fee, vat_amount = n.vat, net_amount = f.fee - n.vat, paid_amount = f.fee, moved_difference = CASE WHEN moved_difference < 0 THEN 0 ELSE moved_difference END
    FROM (SELECT CASE WHEN x.vat_registered THEN round(f.fee::numeric * 7 / 107)::bigint ELSE 0 END AS vat FROM booking.booking_fees x WHERE x.booking_id = p_booking) n
   WHERE booking_id = p_booking;
  RETURN v_id;
END $$;
COMMENT ON FUNCTION booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz) IS 'เปลี่ยนวันแล้วค่าจองถูกลง: จดการคืนส่วนต่างเข้าบัตรและลดค่าจองพร้อมกัน (0143)';

/* ส่วนต่าง 1 ครั้งมีรายการคืนครบยอดเสมอ เหมือน pay.plan_kept · ก้อนที่โต้แย้งกับธนาคารคนเป็นผู้ตัดสิน */
CREATE FUNCTION pay.part_kept() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_part uuid := (to_jsonb(NEW) ->> CASE WHEN TG_TABLE_NAME = 'fee_part_refunds' THEN 'id' ELSE 'part_refund_id' END)::uuid;
BEGIN
  IF (SELECT p.amount FROM booking.fee_part_refunds p WHERE p.id = v_part) <> (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.part_refund_id = v_part AND s.status NOT IN ('failed', 'cancelled'))
     AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.part_refund_id = v_part AND c.charged_back_at IS NOT NULL) THEN
    RAISE EXCEPTION 'refund_not_planned' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.part_kept() IS 'ส่วนต่างที่จดว่าคืนต้องมีรายการคืนครบยอดเสมอ ตรวจเมื่อ commit (0143)';
CREATE CONSTRAINT TRIGGER fee_part_refunds_planned AFTER INSERT ON booking.fee_part_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pay.part_kept();
CREATE CONSTRAINT TRIGGER fee_refund_sends_part_kept AFTER INSERT OR UPDATE OF status ON pay.fee_refund_sends DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.part_refund_id IS NOT NULL) EXECUTE FUNCTION pay.part_kept();

-- ---------- 3) ----------

/* เหมือน 0126 และรายการคืนของส่วนต่าง: ของการจองเดียวกัน รวมไม่เกินส่วนต่างนั้น · ลองใหม่ = ของส่วนต่างเดิมเสมอ */
CREATE OR REPLACE FUNCTION pay.refund_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; r pay.fee_refund_sends; v_from uuid; v_ours boolean; v_owed bigint;
BEGIN
  IF num_nonnulls(NEW.authorised_via, NEW.first_sent_at, NEW.provider_refund_id, NEW.finished_at, NEW.queued_at) > 0 THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
  PERFORM pay.lock_money('{}', array_remove(ARRAY[NEW.fee_refund_id], NULL), ARRAY[NEW.fee_charge_id], array_remove(ARRAY[NEW.booking_id], NULL));
  SELECT * INTO c FROM pay.fee_charges WHERE id = NEW.fee_charge_id;
  IF c.outcome IN ('pending', 'review') THEN RAISE EXCEPTION 'charge_undecided' USING ERRCODE = '23514'; END IF;
  IF c.charged_back_at IS NOT NULL AND NEW.stop_reason IS DISTINCT FROM 'disputed' AND NEW.disputes_ok IS NULL THEN RAISE EXCEPTION 'charged_back' USING ERRCODE = '23514'; END IF;
  SELECT l.booking_id INTO v_from FROM pay.fee_links l WHERE l.id = c.link_id;
  v_ours := CASE WHEN v_from IS NULL THEN NEW.booking_id IS NULL ELSE EXISTS (
    WITH RECURSIVE line AS (SELECT v_from AS id UNION SELECT b.moved_to_booking_id FROM line JOIN booking.bookings b ON b.id = line.id WHERE b.moved_to_booking_id IS NOT NULL)
    SELECT 1 FROM line WHERE line.id = NEW.booking_id) END;
  IF NOT v_ours THEN
    RAISE EXCEPTION 'refund_other_booking' USING ERRCODE = '23514';
  END IF;
  IF NEW.retry_of IS NOT NULL THEN
    SELECT * INTO r FROM pay.fee_refund_sends WHERE id = NEW.retry_of;
    NEW.part_refund_id := r.part_refund_id;
    IF r.status IS NULL OR r.status NOT IN ('failed', 'cancelled') OR (r.fee_charge_id, r.amount, r.reason) IS DISTINCT FROM (NEW.fee_charge_id, NEW.amount, NEW.reason)
       OR r.booking_id IS DISTINCT FROM NEW.booking_id OR r.fee_refund_id IS DISTINCT FROM NEW.fee_refund_id THEN RAISE EXCEPTION 'refund_retry' USING ERRCODE = '23514'; END IF;
  END IF;
  IF NEW.fee_refund_id IS NOT NULL THEN
    SELECT f.amount INTO v_owed FROM booking.fee_refunds f WHERE f.id = NEW.fee_refund_id AND f.booking_id = NEW.booking_id;
    IF v_owed IS NULL OR v_owed < NEW.amount + (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.fee_refund_id = NEW.fee_refund_id AND s.status NOT IN ('failed', 'cancelled')) THEN
      RAISE EXCEPTION 'refund_over_owed' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.part_refund_id IS NOT NULL THEN
    SELECT p.amount INTO v_owed FROM booking.fee_part_refunds p WHERE p.id = NEW.part_refund_id AND p.booking_id = NEW.booking_id;
    IF v_owed IS NULL OR v_owed < NEW.amount + (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.part_refund_id = NEW.part_refund_id AND s.status NOT IN ('failed', 'cancelled')) THEN
      RAISE EXCEPTION 'refund_over_owed' USING ERRCODE = '23514';
    END IF;
  END IF;
  UPDATE pay.fee_charges SET refund_amount = refund_amount + NEW.amount WHERE id = NEW.fee_charge_id;
  RETURN NEW;
END $$;

/* เหมือน 0126 แต่วางเฉพาะยอดที่เหลือของแต่ละก้อน หลังหักส่วนต่างที่คืนตอนเปลี่ยนวัน · คืนไปด้วยเหตุอื่น หรือยอดรวมไม่ตรง ยังหยุดให้คนหาสาเหตุ */
CREATE OR REPLACE FUNCTION pay.plan_refund(p_refund uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.fee_refunds; c pay.fee_charges; v_targets uuid[]; v_back bigint; v_pretend bigint; v_real bigint := 0; v_state text := 'planned';
BEGIN
  SELECT * INTO r FROM booking.fee_refunds WHERE id = p_refund;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT state INTO v_state FROM pay.fee_refund_plans WHERE fee_refund_id = p_refund;
  IF FOUND THEN RETURN v_state; END IF;
  SELECT p.targets INTO v_targets FROM pay.paid_for(r.booking_id) p;
  PERFORM pay.lock_money('{}', ARRAY[p_refund], ARRAY(SELECT x.id FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied'));   -- การจองจบแล้ว ไม่มีก้อนใหม่ที่ใช้กับการจองนี้ได้อีก
  SELECT state INTO v_state FROM pay.fee_refund_plans WHERE fee_refund_id = p_refund;
  IF FOUND THEN RETURN v_state; END IF;
  v_state := 'planned';
  SELECT p.pretend INTO v_pretend FROM pay.paid_for(r.booking_id) p;
  FOR c IN SELECT * FROM pay.fee_charges WHERE target_id = ANY (v_targets) AND outcome = 'applied' ORDER BY id LOOP
    SELECT coalesce(sum(s.amount), 0) INTO v_back FROM pay.fee_refund_sends s WHERE s.fee_charge_id = c.id AND s.part_refund_id IS NOT NULL AND s.status NOT IN ('failed', 'cancelled');
    v_real := v_real + c.amount - c.refund_amount;
    IF c.refund_amount <> v_back THEN v_state := 'amount'; END IF;
  END LOOP;
  IF v_state = 'planned' AND (v_pretend < 0 OR v_real + v_pretend <> r.amount) THEN v_state := 'amount'; END IF;
  INSERT INTO pay.fee_refund_plans (fee_refund_id, state, real_amount, simulated_amount) VALUES (p_refund, v_state, v_real, greatest(v_pretend, 0));
  IF v_state = 'planned' THEN
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, reason, amount, stop_reason)
    SELECT x.provider, x.mode, x.id, r.booking_id, r.id, 'cancelled', x.amount - x.refund_amount, CASE WHEN x.charged_back_at IS NOT NULL THEN 'disputed' END FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied' AND x.refund_amount < x.amount ORDER BY x.id;
  ELSE
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_not_planned', 'booking.fee_refunds', r.id::text, 'risky', jsonb_build_object('why', v_state, 'owed', r.amount, 'real', v_real, 'simulated', v_pretend, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = r.booking_id),
              'payments', (SELECT jsonb_agg(jsonb_build_object('amount', x.amount, 'refunded', x.refund_amount, 'at', x.paid_at) ORDER BY x.id) FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied')),
            'ยอดเงินที่เข้าไม่ตรงกับยอดที่ต้องคืน ระบบไม่ส่งคืนเอง ต้องหาสาเหตุในสมุดบัญชีก่อน', 'worker:payments');
  END IF;
  RETURN v_state;
END $$;

/* เหมือน 0121 บวกส่วนต่างที่คืนไปแล้วกลับเข้ายอดของก้อนแรก */
CREATE OR REPLACE FUNCTION pay.paid_for_real() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF TG_TABLE_NAME = 'date_changes' THEN
    SELECT EXISTS (SELECT 1 FROM pay.fee_charges c WHERE c.target_id = d.id AND c.outcome = 'applied' AND c.amount = d.due_amount AND c.provider = d.paid_via) INTO v_ok
      FROM booking.date_changes d WHERE d.id = NEW.id AND d.paid_via <> 'simulated';
  ELSE
    WITH RECURSIVE line AS (SELECT NEW.booking_id AS id UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id)
    SELECT EXISTS (SELECT 1 FROM pay.fee_charges c JOIN line ON c.target_id = line.id WHERE c.outcome = 'applied' AND c.provider = f.paid_via
                    AND c.amount = f.paid_amount - coalesce((SELECT sum(d.due_amount) FROM booking.date_changes d JOIN line l ON d.booking_id = l.id WHERE d.status = 'paid'), 0)
                                 + coalesce((SELECT sum(p.amount) FROM booking.fee_part_refunds p JOIN line l ON p.booking_id = l.id), 0)) INTO v_ok
      FROM booking.booking_fees f WHERE f.booking_id = NEW.booking_id AND f.paid_via <> 'simulated';
  END IF;
  IF v_ok IS FALSE THEN RAISE EXCEPTION 'paid_without_money' USING ERRCODE = '23514', DETAIL = TG_TABLE_NAME; END IF;
  RETURN NULL;
END $$;

/* เหมือน 0124 แต่ส่วนต่างของการเปลี่ยนวันไม่ใช่เงินที่ไม่ได้ใช้กับการจอง (ลูกค้าเห็นผ่าน pay.part_state) */
CREATE OR REPLACE FUNCTION pay.fee_money(p_booking uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_checking boolean; v_out bigint; v_done bigint; v_held bigint;
BEGIN
  IF app.shop_id() IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id()) THEN RETURN NULL; END IF;
  SELECT coalesce(bool_or(c.outcome IN ('pending', 'review') OR (c.id IS NULL AND l.status NOT IN ('creating', 'open', 'failed') AND (l.answered_at IS NULL OR l.answered_at < l.expires_at)
           AND CASE WHEN l.change_id IS NULL THEN b.status <> 'awaiting_payment' AND f.paid_at IS NULL ELSE d.status NOT IN ('awaiting_payment', 'paid') END)), false) INTO v_checking
    FROM pay.fee_links l JOIN booking.bookings b ON b.id = l.booking_id LEFT JOIN booking.booking_fees f ON f.booking_id = b.id LEFT JOIN booking.date_changes d ON d.id = l.change_id LEFT JOIN pay.fee_charges c ON c.link_id = l.id
   WHERE l.booking_id = p_booking;
  SELECT coalesce(sum(amount) FILTER (WHERE status NOT IN ('succeeded', 'failed', 'cancelled')), 0), coalesce(sum(amount) FILTER (WHERE status = 'succeeded'), 0) INTO v_out, v_done
    FROM pay.fee_refund_sends WHERE booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND stop_reason IS DISTINCT FROM 'closed';
  IF NOT v_checking AND v_out + v_done = 0 THEN RETURN NULL; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_held FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND state = 'stuck' AND reason <> 'review';
  RETURN jsonb_build_object('checking', v_checking, 'returning', v_out, 'returned', v_done, 'held', v_held);
END $$;

/* เหมือน 0126 แต่ก้อนเดียวกันมีได้หลายหนี้ที่ยอดเท่ากัน: เลขของส่วนต่างครั้งก่อนไม่ใช่คำตอบของรายการนี้ */
CREATE OR REPLACE FUNCTION pay.refund_found(p_check uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks; s pay.fee_refund_sends; x pay.fee_refund_sends; v_id uuid;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check;
  s := pay.hold_send(k.send_id);
  IF k.number IS NULL OR s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch') THEN RETURN 'changed'; END IF;
  SELECT * INTO x FROM pay.fee_refund_sends WHERE provider = s.provider AND mode = s.mode AND provider_refund_id = k.number AND id <> s.id;
  IF x.id IS NOT NULL THEN   -- รายการก่อนหน้าของก้อนเดียวกันที่ระบบคิดว่าไม่ผ่าน คืนไปแล้วจริง
    IF x.status <> 'failed' OR (x.fee_charge_id, x.amount, x.fee_refund_id, x.part_refund_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.fee_refund_id, s.part_refund_id) THEN RETURN 'used'; END IF;
    IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id; ELSE UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told', stop_reason = NULL WHERE id = s.id; END IF;
    UPDATE pay.fee_refund_sends SET status = 'succeeded' WHERE id = x.id;
    RETURN 'found';
  END IF;
  IF s.status IN ('sent', 'unknown') AND (s.provider_refund_id IS NULL OR s.provider_refund_id = k.number) THEN
    UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, stop_reason = NULL, last_error = NULL WHERE id = s.id;
    RETURN 'found';
  END IF;
  IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id; ELSE UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told', stop_reason = NULL WHERE id = s.id; END IF;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, disputes_ok) VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount, coalesce(s.disputes_ok, '{}')) RETURNING id INTO v_id;
  UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, authorised_via = 'outside', authorised_at = clock_timestamp() WHERE id = v_id;
  RETURN 'found';
END $$;

/* เหมือน 0124 แต่การคืนอื่นของก้อนเดียวกันที่เรารู้จักและไปถึงผู้ให้บริการแล้ว ไม่ใช่เหตุให้สงสัยว่ารายการนี้คืนไปแล้ว */
CREATE OR REPLACE FUNCTION pay.not_refunded(p_send uuid, p_check uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; k jsonb; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch') THEN PERFORM pay.no('not_waiting'); END IF;
  k := pay.fresh_check(p_check, p_send);
  IF (k ->> 'unread')::int > 0 OR NOT (k ->> 'seen')::boolean THEN PERFORM pay.no('check_unclear'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(k -> 'refunds') x WHERE x ->> 'status' IS DISTINCT FROM 'FAILED'
       AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = s.provider AND o.mode = s.mode AND o.fee_charge_id = s.fee_charge_id AND o.id <> s.id AND o.provider_refund_id = x ->> 'id' AND o.status IN ('sent', 'succeeded')
                        AND (o.fee_refund_id, o.part_refund_id) IS DISTINCT FROM (s.fee_refund_id, s.part_refund_id))) THEN PERFORM pay.no('refund_exists'); END IF;
  v_id := pay.replace_send(s, 'not_refunded', p_reason); PERFORM pay.decided(v_id, 'not_refunded', p_reason);
  RETURN v_id;
END $$;

-- ---------- 4) ----------
/* เหมือน 0126 เพิ่ม waiting: การคืนอีกรายการของก้อนเดียวกันอยู่ที่ผู้ให้บริการและยังไม่จบ · ที่ไม่รู้ผลแล้วไม่ต้องรอ เพราะรวมทุกรายการไม่เกินยอดที่เข้าอยู่แล้ว */
CREATE OR REPLACE FUNCTION pay.begin_refund(p_send uuid, OUT step text, OUT attempt integer) RETURNS record
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; s pay.fee_refund_sends;
BEGIN
  PERFORM pay.lock_money(ARRAY[p_send]);
  SELECT * INTO c FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send);
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL OR s.status NOT IN ('planned', 'ready', 'sending') OR s.stop_reason IS NOT NULL OR s.needs_people IS NOT DISTINCT FROM 'close' THEN step := 'held'; RETURN; END IF;
  IF s.status = 'sending' AND clock_timestamp() > s.first_sent_at + interval '11 hours' THEN
    IF NOT s.doubt THEN PERFORM pay.refund_again(p_send, 'not_sent', NULL, s.attempts::int); step := 'again'; RETURN; END IF;
    UPDATE pay.fee_refund_sends SET status = 'unknown' WHERE id = p_send;
    step := 'unknown'; RETURN;
  END IF;
  IF pay.dispute_open(c.id, s.disputes_ok) THEN
    UPDATE pay.fee_refund_sends SET stop_reason = 'disputed' WHERE id = p_send;
    step := 'disputed'; RETURN;
  END IF;
  IF s.status <> 'sending' AND pay.too_old(c.paid_at) THEN
    UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = 'over_days' WHERE id = p_send;
    step := 'manual'; RETURN;
  END IF;
  PERFORM 1 FROM sys.settings WHERE key IN ('money.refund_day_cap', 'money.send_on') ORDER BY key FOR SHARE;
  IF NOT pay.switch_on('money.send_on') THEN step := 'stopped'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pay.refund_pauses WHERE mode = s.mode AND paused_until > clock_timestamp()) THEN step := 'paused'; RETURN; END IF;
  IF s.status <> 'sending' THEN
    IF s.status = 'planned' AND s.needs_people IS NOT NULL
       OR (s.status = 'ready' AND s.authorised_via <> 'cap' OR s.status = 'planned' AND EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.id = s.retry_of AND o.status = 'failed' AND o.authorised_via <> 'cap')) AND NOT pay.still_approved(p_send) THEN
      UPDATE pay.fee_refund_sends SET status = 'needs_approval', authorised_via = NULL, authorised_at = NULL, cap_day = NULL, queued_at = clock_timestamp() WHERE id = p_send;
      step := 'needs_approval'; RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.fee_charge_id = c.id AND o.id <> s.id AND o.status IN ('sending', 'sent') AND o.stop_reason IS NULL) THEN step := 'waiting'; RETURN; END IF;
    step := pay.reserve_refund(p_send);
    IF step <> 'ready' THEN RETURN; END IF;
    UPDATE pay.fee_refund_sends SET status = 'sending', doubt = true, attempts = attempts + 1, doubt_try = attempts + 1 WHERE id = p_send RETURNING attempts INTO attempt;
    step := 'go'; RETURN;
  END IF;
  UPDATE pay.fee_refund_sends SET doubt = true, attempts = attempts + 1, doubt_try = coalesce(doubt_try, attempts + 1) WHERE id = p_send RETURNING attempts INTO attempt;
  step := CASE WHEN s.doubt THEN 'go_doubt' ELSE 'go' END;
END $$;

/* เหมือน 0124 เพิ่มส่วนต่างของการเปลี่ยนวัน (part_refund_id) */
CREATE OR REPLACE VIEW pay.refund_items AS
WITH sending AS (SELECT coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'money.send_on' AND archived_at IS NULL), false) AS is_on),
sends AS (
  SELECT s.id, s.booking_id, s.fee_refund_id, s.fee_charge_id, s.mode, s.amount, coalesce(r.created_at, q.created_at, c.decided_at, s.created_at) AS since, s.part_refund_id,
         CASE WHEN s.status = 'succeeded' THEN 'done' WHEN s.stop_reason IS NOT NULL THEN s.stop_reason WHEN s.status = 'manual' THEN 'over_days' WHEN s.status <> 'sent' AND pay.dispute_open(c.id, s.disputes_ok) THEN 'disputed'
              WHEN s.status = 'needs_approval' THEN CASE WHEN s.needs_people IS NULL THEN 'over_cap' ELSE 'approval' END WHEN s.status = 'unknown' THEN 'unknown' WHEN s.status = 'sent' THEN CASE WHEN s.first_sent_at < now() - interval '7 days' THEN 'late' ELSE 'going' END
              WHEN NOT x.is_on THEN 'stopped' WHEN EXISTS (SELECT 1 FROM pay.refund_pauses p WHERE p.mode = s.mode AND p.paused_until > now()) THEN 'paused'
              WHEN s.status = 'sending' AND s.attempts >= 3 THEN 'no_answer' WHEN s.created_at < now() - interval '1 day' THEN 'late' ELSE 'going' END AS why
    FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id LEFT JOIN booking.fee_refunds r ON r.id = s.fee_refund_id LEFT JOIN booking.fee_part_refunds q ON q.id = s.part_refund_id, sending x
   WHERE s.status NOT IN ('failed', 'cancelled')),
items AS (
  SELECT id, booking_id, fee_refund_id, fee_charge_id, mode, amount, since, why, part_refund_id FROM sends
  UNION ALL
  SELECT coalesce(p.id, r.id), r.booking_id, r.id, NULL, NULL, r.amount - x.live, r.created_at, CASE WHEN p.id IS NOT NULL THEN p.state WHEN r.created_at > now() - interval '1 hour' THEN 'going' ELSE 'not_planned' END, NULL::uuid
    FROM booking.fee_refunds r LEFT JOIN pay.fee_refund_plans p ON p.fee_refund_id = r.id, LATERAL (SELECT coalesce(sum(s.amount), 0) AS live FROM pay.fee_refund_sends s WHERE s.fee_refund_id = r.id AND s.status NOT IN ('failed', 'cancelled')) x
   WHERE (p.id IS NULL OR p.state <> 'planned') AND r.amount > x.live   -- ที่มีรายการคืนอยู่แล้วนับจากรายการนั้น ไม่นับสองครั้ง
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.simulated_amount, r.created_at, 'pretend', NULL FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id WHERE p.state = 'planned' AND p.simulated_amount > 0
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.real_amount - x.live, r.created_at, CASE WHEN x.disputed THEN 'disputed' ELSE 'missing' END, NULL FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id,
         LATERAL (SELECT coalesce(sum(s.amount) FILTER (WHERE s.status NOT IN ('failed', 'cancelled')), 0) AS live, bool_or(c.charged_back_at IS NOT NULL) AS disputed FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.fee_refund_id = r.id) x
   WHERE p.state = 'planned' AND p.real_amount > x.live
  UNION ALL
  SELECT q.id, q.booking_id, NULL, NULL, NULL, q.amount - x.live, q.created_at, CASE WHEN x.disputed THEN 'disputed' ELSE 'missing' END, q.id FROM booking.fee_part_refunds q,
         LATERAL (SELECT coalesce(sum(s.amount) FILTER (WHERE s.status NOT IN ('failed', 'cancelled')), 0) AS live, bool_or(c.charged_back_at IS NOT NULL) AS disputed FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.part_refund_id = q.id) x
   WHERE q.amount > x.live
  UNION ALL
  SELECT c.id, l.booking_id, NULL, c.id, c.mode, c.amount - c.refund_amount, c.decided_at, CASE WHEN c.outcome = 'review' THEN 'review' WHEN c.charged_back_at IS NOT NULL THEN 'disputed' ELSE 'missing' END, NULL
    FROM pay.fee_charges c LEFT JOIN pay.fee_links l ON l.id = c.link_id WHERE c.outcome IN ('refund', 'review') AND c.refund_amount < c.amount)
SELECT i.id, i.booking_id, i.fee_refund_id, i.fee_charge_id, i.mode, i.amount, i.since, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN i.why ELSE 'stuck' END AS state, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN NULL ELSE i.why END AS reason, i.part_refund_id FROM items i;

/* ส่วนต่างที่คืนตอนเปลี่ยนวัน แต่ละครั้งอยู่ไหนแล้ว รวมของก่อนย้ายร้าน เฉพาะเจ้าของการจอง · Null = ไม่เคยมี */
CREATE FUNCTION pay.part_state(p_booking uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_agg(jsonb_build_object('amount', q.amount, 'at', q.created_at, 'sent', x.sent, 'going', x.going, 'held', x.held) ORDER BY q.created_at, q.id)
    FROM booking.bookings b, pay.paid_for(b.id) p, booking.fee_part_refunds q,
         LATERAL (SELECT coalesce(sum(i.amount) FILTER (WHERE i.state = 'done'), 0) AS sent, coalesce(sum(i.amount) FILTER (WHERE i.state = 'going'), 0) AS going, coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck'), 0) AS held
                    FROM pay.refund_items i WHERE i.part_refund_id = q.id) x
   WHERE b.id = p_booking AND app.shop_id() IS NULL AND b.customer_id = app.user_id() AND q.booking_id = ANY (p.line) $$;
COMMENT ON FUNCTION pay.part_state(uuid) IS 'ส่วนต่างค่าจองที่คืนตอนเปลี่ยนวัน แต่ละครั้งส่งแล้ว กำลังส่ง หรือรอทีมงาน เฉพาะเจ้าของการจอง (0143)';

REVOKE ALL ON FUNCTION pay.paid_for(uuid), pay.card_parts(uuid, bigint), pay.part_kept(), pay.part_state(uuid), booking.part_refund(uuid, bigint), booking.hold_for_dates(uuid),
  booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.part_state(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION booking.part_refund(uuid, bigint), booking.hold_for_dates(uuid), booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz) TO chounngang_app;

COMMIT;
