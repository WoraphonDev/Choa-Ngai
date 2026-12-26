-- 0126 รับเงินกับคืนเงินล็อกลำดับเดียวกัน (KickRent รอบ 2 · สเปกข้อ 3.13)
--   ลำดับเต็มอยู่ที่นี่ที่เดียว ที่อื่นอ้างถึงที่นี่ (แทนที่ลำดับที่เขียนไว้ใน 0120 ถึง 0124):
--     1. คำขอที่คุมทั้งงาน: คำขออนุมัติของเจ้าของ (pay.approval_asks) หรือรอบเทียบยอด (pay.book_runs)
--     2. การจอง: การจองแรกของการเช่าก่อน แล้วการจองอื่น แต่ละกลุ่มตาม id · จะเขียนการจองให้ล็อกแบบเขียนตั้งแต่แรก ห้ามเปลี่ยนจาก KEY SHARE เป็นล็อกเขียนกลางทาง
--     3. ค่าจองและคำขอเลื่อนวันของการจองนั้น
--     4. เงินที่ต้องคืน (booking.fee_refunds) ตาม id
--     5. ล็อกบัญชีลูกค้า (booking-open)
--     6. ลิงก์จ่ายเงิน ตาม id
--     7. เงินที่เข้า ตาม id
--     8. การคืน ตาม id
--     9. ปฏิทินรถ แล้วที่นั่งทริป
--    10. ค่าตั้งของเงิน ตาม key · ใครแก้ค่าตั้งไม่ถือล็อกข้อ 2 ถึง 9
--    11. ยอดคืนของวัน (pay.refund_days) ตามวัน แล้วการพักส่ง (pay.refund_pauses)
--    12. แถวทีมงาน (core.platform_staff) แล้วแถวเจ้าของและรหัสตั้งค่า แล้วประวัติ การเตือน และอีเมล
--   ข้อ 2, 4, 6, 7 และ 8 ล็อกพร้อมกันครั้งเดียวก่อนทำอะไร ด้วย pay.lock_money · งานที่หยิบคิวด้วย SKIP LOCKED ไม่รอใคร จึงไม่อยู่ในลำดับ

BEGIN;

/* ล็อกทุกแถวที่งานคืนเงินจะแตะ ตามลำดับข้างบน: การคืน เงินที่ต้องคืน และเงินที่เข้าเหล่านี้ พร้อมการจอง ลิงก์ และการคืนทุกรายการของเงินก้อนเดียวกัน
   ก้อนเงินใช้ NO KEY UPDATE: กันกันเองได้เท่าเดิม แต่แถวที่อ้างถึงก้อนเงินไม่ต้องรอ */
CREATE FUNCTION pay.lock_money(p_sends uuid[], p_refunds uuid[] DEFAULT '{}', p_charges uuid[] DEFAULT '{}', p_bookings uuid[] DEFAULT '{}') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_charges uuid[]; v_refunds uuid[]; v_links uuid[]; v_bookings uuid[];
BEGIN
  v_charges := p_charges || ARRAY(SELECT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = ANY (p_sends));
  v_refunds := p_refunds || ARRAY(SELECT s.fee_refund_id FROM pay.fee_refund_sends s WHERE s.id = ANY (p_sends) AND s.fee_refund_id IS NOT NULL);
  v_links := ARRAY(SELECT c.link_id FROM pay.fee_charges c WHERE c.id = ANY (v_charges) AND c.link_id IS NOT NULL);
  v_bookings := p_bookings || ARRAY(SELECT s.booking_id FROM pay.fee_refund_sends s WHERE s.id = ANY (p_sends) AND s.booking_id IS NOT NULL
    UNION SELECT r.booking_id FROM booking.fee_refunds r WHERE r.id = ANY (v_refunds) UNION SELECT l.booking_id FROM pay.fee_links l WHERE l.id = ANY (v_links));
  PERFORM 1 FROM booking.bookings b WHERE b.id = ANY (v_bookings) OR b.id IN (SELECT x.rental_id FROM booking.bookings x WHERE x.id = ANY (v_bookings)) ORDER BY b.rental_id IS NOT NULL, b.id FOR KEY SHARE;
  PERFORM 1 FROM booking.fee_refunds r WHERE r.id = ANY (v_refunds) ORDER BY r.id FOR NO KEY UPDATE;
  PERFORM 1 FROM pay.fee_links l WHERE l.id = ANY (v_links) ORDER BY l.id FOR KEY SHARE;
  PERFORM 1 FROM pay.fee_charges c WHERE c.id = ANY (v_charges) ORDER BY c.id FOR NO KEY UPDATE;
  PERFORM 1 FROM pay.fee_refund_sends s WHERE s.fee_charge_id = ANY (v_charges) ORDER BY s.id FOR UPDATE;
END $$;
COMMENT ON FUNCTION pay.lock_money(uuid[], uuid[], uuid[], uuid[]) IS 'ล็อกการจอง เงินที่ต้องคืน ลิงก์ เงินที่เข้า และการคืน ตามลำดับเดียวของ 0126 · เรียกก่อนแตะแถวเงินทุกครั้ง';

-- ทุกฟังก์ชันที่แตะแถวเงิน ล็อกด้วย pay.lock_money ก่อน ที่เหลือเหมือนเดิม
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.begin_refund(uuid)', $a$SELECT * INTO c FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;$a$,
        $a$PERFORM pay.lock_money(ARRAY[p_send]);
  SELECT * INTO c FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send);$a$),
    (2, 'pay.begin_refund(uuid)', $a$IF NOT pay.switch_on('money.send_on') THEN$a$, $a$PERFORM 1 FROM sys.settings WHERE key IN ('money.refund_day_cap', 'money.send_on') ORDER BY key FOR SHARE;
  IF NOT pay.switch_on('money.send_on') THEN$a$),
    (3, 'pay.reserve_refund(uuid)', $a$SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;$a$, $a$PERFORM pay.lock_money(ARRAY[p_send]);
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;$a$),
    (4, 'pay.reserve_refund(uuid)', $a$INSERT INTO pay.refund_days (mode, day)$a$, $a$PERFORM 1 FROM sys.settings WHERE key = 'money.refund_day_cap' FOR SHARE;
  INSERT INTO pay.refund_days (mode, day)$a$),
    (5, 'pay.refund_again(uuid, text, text, integer)', $a$PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;$a$, $a$PERFORM pay.lock_money(ARRAY[p_send]);$a$),
    (6, 'pay.refund_answered(uuid, integer, boolean, text, integer)', $a$PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;$a$, $a$PERFORM pay.lock_money(ARRAY[p_send]);$a$),
    (7, 'pay.hold_send(uuid)', $a$PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;$a$, $a$PERFORM pay.lock_money(ARRAY[p_send]);$a$),
    (8, 'pay.refund_rules()', $a$SELECT * INTO c FROM pay.fee_charges WHERE id = NEW.fee_charge_id FOR UPDATE;$a$, $a$PERFORM pay.lock_money('{}', array_remove(ARRAY[NEW.fee_refund_id], NULL), ARRAY[NEW.fee_charge_id], array_remove(ARRAY[NEW.booking_id], NULL));
  SELECT * INTO c FROM pay.fee_charges WHERE id = NEW.fee_charge_id;$a$),
    (9, 'pay.refund_rules()', $a$AND f.booking_id = NEW.booking_id FOR UPDATE;$a$, $a$AND f.booking_id = NEW.booking_id;$a$),
    (10, 'pay.approve_refund(uuid, text)', $a$SELECT status INTO v_status FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;$a$, $a$PERFORM pay.lock_money(ARRAY[p_send]);
  SELECT status INTO v_status FROM pay.fee_refund_sends WHERE id = p_send;$a$),
    (11, 'pay.approve_alone(uuid, text, text)', $a$FOR x IN SELECT i.id, i.amount$a$, $a$PERFORM pay.lock_money(ARRAY(SELECT i.id FROM jsonb_to_recordset(k.items) AS i (id uuid)));
  FOR x IN SELECT i.id, i.amount$a$),
    (12, 'pay.approve_alone(uuid, text, text)', $a$PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = x.id) FOR UPDATE;$a$, ''),
    (13, 'pay.refund_review(uuid, bigint, text)', $a$SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge FOR UPDATE;$a$, $a$PERFORM pay.lock_money('{}', '{}', ARRAY[p_charge]);
  SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge;$a$),
    (14, 'pay.note_dispute(uuid, text)', $a$SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge FOR UPDATE;$a$, $a$PERFORM pay.lock_money('{}', '{}', ARRAY[p_charge]);
  SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge;$a$),
    /* การคืนของก้อนอื่น (used) อ่านอย่างเดียว · ของก้อนเดียวกันล็อกอยู่แล้ว */
    (15, 'pay.refund_found(uuid)', $a$provider_refund_id = k.number AND id <> s.id FOR UPDATE;$a$, $a$provider_refund_id = k.number AND id <> s.id;$a$),
    (16, 'pay.refund_off_rule(text, bigint, text)', $a$SELECT * INTO b FROM booking.bookings WHERE ref_no = p_ref FOR UPDATE;$a$, $a$SELECT * INTO b FROM booking.bookings WHERE ref_no = p_ref;
  WITH RECURSIVE line AS (SELECT b.id AS id UNION SELECT x.id FROM line JOIN booking.bookings x ON x.moved_to_booking_id = line.id), t AS (SELECT id FROM line UNION SELECT d.id FROM booking.date_changes d JOIN line ON d.booking_id = line.id)
    SELECT array_agg(c2.id) INTO v_ids FROM pay.fee_charges c2 JOIN t ON t.id = c2.target_id WHERE c2.outcome = 'applied';
  PERFORM pay.lock_money('{}', '{}', coalesce(v_ids, '{}'), array_remove(ARRAY[b.id], NULL)); v_ids := '{}';
  SELECT * INTO b FROM booking.bookings WHERE id = b.id;$a$),
    (17, 'pay.refund_off_rule(text, bigint, text)', $a$AND outcome = 'applied' ORDER BY id FOR UPDATE LOOP$a$, $a$AND outcome = 'applied' ORDER BY id LOOP$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) does not lock as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

/* เหมือน 0124 · ล็อกการจองก่อนเงินที่ต้องคืน (0126) */
CREATE OR REPLACE FUNCTION pay.plan_refund(p_refund uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.fee_refunds; f booking.booking_fees; c pay.fee_charges; v_line uuid[]; v_targets uuid[]; v_later bigint; v_pretend bigint; v_real bigint := 0; v_state text := 'planned';
BEGIN
  SELECT * INTO r FROM booking.fee_refunds WHERE id = p_refund;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT state INTO v_state FROM pay.fee_refund_plans WHERE fee_refund_id = p_refund;
  IF FOUND THEN RETURN v_state; END IF;
  WITH RECURSIVE line AS (SELECT r.booking_id AS id UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id) SELECT array_agg(id) INTO v_line FROM line;
  v_targets := v_line || ARRAY(SELECT id FROM booking.date_changes WHERE booking_id = ANY (v_line));
  PERFORM pay.lock_money('{}', ARRAY[p_refund], ARRAY(SELECT x.id FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied'));   -- การจองจบแล้ว ไม่มีก้อนใหม่ที่ใช้กับการจองนี้ได้อีก
  SELECT state INTO v_state FROM pay.fee_refund_plans WHERE fee_refund_id = p_refund;
  IF FOUND THEN RETURN v_state; END IF;
  v_state := 'planned';
  SELECT * INTO f FROM booking.booking_fees WHERE booking_id = r.booking_id;
  SELECT coalesce(sum(due_amount), 0), coalesce(sum(due_amount) FILTER (WHERE paid_via = 'simulated'), 0) INTO v_later, v_pretend FROM booking.date_changes WHERE booking_id = ANY (v_line) AND status = 'paid';
  IF f.paid_via = 'simulated' THEN v_pretend := v_pretend + f.paid_amount - v_later; END IF;   -- ก้อนแรก = ที่จ่ายรวม ลบส่วนต่างที่จ่ายทีหลัง
  FOR c IN SELECT * FROM pay.fee_charges WHERE target_id = ANY (v_targets) AND outcome = 'applied' ORDER BY id LOOP
    v_real := v_real + c.amount;
    IF c.refund_amount <> 0 THEN v_state := 'amount'; END IF;
  END LOOP;
  IF v_state = 'planned' AND (v_pretend < 0 OR v_real + v_pretend <> r.amount) THEN v_state := 'amount'; END IF;
  INSERT INTO pay.fee_refund_plans (fee_refund_id, state, real_amount, simulated_amount) VALUES (p_refund, v_state, v_real, greatest(v_pretend, 0));
  IF v_state = 'planned' THEN
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, reason, amount, stop_reason)
    SELECT x.provider, x.mode, x.id, r.booking_id, r.id, 'cancelled', x.amount, CASE WHEN x.charged_back_at IS NOT NULL THEN 'disputed' END FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied' ORDER BY x.id;
  ELSE
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_not_planned', 'booking.fee_refunds', r.id::text, 'risky', jsonb_build_object('why', v_state, 'owed', r.amount, 'real', v_real, 'simulated', v_pretend, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = r.booking_id),
              'payments', (SELECT jsonb_agg(jsonb_build_object('amount', x.amount, 'refunded', x.refund_amount, 'at', x.paid_at) ORDER BY x.id) FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied')),
            'ยอดเงินที่เข้าไม่ตรงกับยอดที่ต้องคืน ระบบไม่ส่งคืนเอง ต้องหาสาเหตุในสมุดบัญชีก่อน', 'worker:payments');
  END IF;
  RETURN v_state;
END $$;

/* ที่ยังไม่ได้วางแผน และที่รอนานจนคืนผ่านผู้ให้บริการไม่ได้แล้ว อย่างละไม่เกิน 200 · ผู้เรียกทำทีละรายการ รายการละธุรกรรม (server/pay/refunds.js) */
CREATE FUNCTION pay.refunds_to_plan() RETURNS TABLE (refund_id uuid, send_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  (SELECT r.id, NULL::uuid FROM booking.fee_refunds r WHERE NOT EXISTS (SELECT 1 FROM pay.fee_refund_plans p WHERE p.fee_refund_id = r.id) ORDER BY r.id LIMIT 200)
  UNION ALL (SELECT NULL, s.id FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND pay.too_old(c.paid_at) ORDER BY s.id LIMIT 200) $$;
COMMENT ON FUNCTION pay.refunds_to_plan() IS 'การคืนที่ต้องวางแผน (refund_id) หรือย้ายไปให้ทีมงานโอน (send_id) (0126)';
CREATE FUNCTION pay.refund_too_old(p_send uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n int;
BEGIN
  PERFORM pay.lock_money(ARRAY[p_send]);
  UPDATE pay.fee_refund_sends s SET status = 'manual', stop_reason = 'over_days' WHERE s.id = p_send AND s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND pay.too_old((SELECT c.paid_at FROM pay.fee_charges c WHERE c.id = s.fee_charge_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.refund_too_old(uuid) IS 'จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้: ย้ายไปให้ทีมงานโอน (0126)';
/* ทั้งหมดในธุรกรรมเดียว: โค้ดรุ่นก่อนเท่านั้นที่เรียก ล็อกทุกรายการพร้อมกันตามลำดับก่อน */
CREATE OR REPLACE FUNCTION pay.plan_refunds() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_refunds uuid[]; v_sends uuid[]; v_charges uuid[]; x uuid; n int := 0;
BEGIN
  SELECT coalesce(array_agg(t.refund_id) FILTER (WHERE t.refund_id IS NOT NULL), '{}'), coalesce(array_agg(t.send_id) FILTER (WHERE t.send_id IS NOT NULL), '{}') INTO v_refunds, v_sends FROM pay.refunds_to_plan() t;
  WITH RECURSIVE line AS (SELECT r.booking_id AS id FROM booking.fee_refunds r WHERE r.id = ANY (v_refunds) UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id),
    t AS (SELECT id FROM line UNION SELECT d.id FROM booking.date_changes d JOIN line ON d.booking_id = line.id)
    SELECT coalesce(array_agg(c.id), '{}') INTO v_charges FROM pay.fee_charges c JOIN t ON t.id = c.target_id WHERE c.outcome = 'applied';
  PERFORM pay.lock_money(v_sends, v_refunds, v_charges);
  FOREACH x IN ARRAY v_refunds LOOP
    BEGIN
      PERFORM pay.plan_refund(x); n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'pay.plan_refunds %: %', x, SQLERRM;
    END;
  END LOOP;
  FOREACH x IN ARRAY v_sends LOOP n := n + pay.refund_too_old(x); END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.plan_refunds() IS 'วางแผนทุกรายการในธุรกรรมเดียว สำหรับโค้ดรุ่นก่อน 0126';

/* จับคู่รายการของรอบนี้กับของเรา ธุรกรรมของตัวเอง ก่อน pay.match_books */
CREATE FUNCTION pay.link_books(p_run uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r pay.book_runs;
BEGIN
  SELECT * INTO r FROM pay.book_runs WHERE id = p_run FOR UPDATE;
  IF r.status IS DISTINCT FROM 'matching' THEN RETURN; END IF;
  PERFORM 1 FROM pay.fee_refund_sends s WHERE s.provider = r.provider AND s.mode = r.mode AND s.provider_refund_id IN (SELECT t.transaction_id FROM pay.provider_transactions t WHERE t.provider = r.provider AND t.mode = r.mode AND t.send_id IS NULL AND t.type IN ('REFUND', 'VOID')) ORDER BY s.id FOR KEY SHARE;
  UPDATE pay.provider_transactions t SET fee_charge_id = c.id FROM pay.fee_charges c WHERE t.provider = r.provider AND t.mode = r.mode AND t.fee_charge_id IS NULL AND t.type IN ('PAYMENT', 'CHARGEBACK') AND c.provider = t.provider AND c.mode = t.mode AND c.charge_id = t.transaction_id;
  UPDATE pay.provider_transactions t SET send_id = s.id, fee_charge_id = coalesce(t.fee_charge_id, s.fee_charge_id) FROM pay.fee_refund_sends s WHERE t.provider = r.provider AND t.mode = r.mode AND t.send_id IS NULL AND t.type IN ('REFUND', 'VOID') AND s.provider = t.provider AND s.mode = t.mode AND s.provider_refund_id = t.transaction_id;
END $$;
COMMENT ON FUNCTION pay.link_books(uuid) IS 'จับคู่รายการบัญชีของรอบกับเงินที่เข้าและการคืนของเรา (0126 แยกจาก pay.match_books)';
DO $do$
DECLARE
  d text := pg_get_functiondef('pay.match_books(uuid)'::regprocedure); a int; b int; n text;
BEGIN
  /* การจับคู่ย้ายไป pay.link_books · เรื่องที่ไม่ตรงเรียงตามการคืน จึงล็อกการคืนตาม id */
  a := position('  UPDATE pay.provider_transactions t SET fee_charge_id' IN d); b := position('  WITH theirs AS' IN d);
  IF a = 0 OR b <= a THEN RAISE EXCEPTION 'pay.match_books is not the one of 0125'; END IF;
  n := substr(d, 1, a - 1) || substr(d, b);
  d := replace(n, 'o.fee_charge_id, o.send_id, r.id FROM one o', 'o.fee_charge_id, o.send_id, r.id FROM one o ORDER BY o.send_id NULLS FIRST');
  IF d = n THEN RAISE EXCEPTION 'pay.match_books is not the one of 0125'; END IF;
  EXECUTE d;
END $do$;

REVOKE ALL ON FUNCTION pay.lock_money(uuid[], uuid[], uuid[], uuid[]), pay.refunds_to_plan(), pay.refund_too_old(uuid), pay.link_books(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.lock_money(uuid[], uuid[], uuid[], uuid[]) TO chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.refunds_to_plan(), pay.refund_too_old(uuid), pay.link_books(uuid) TO chounngang_worker;

COMMIT;
