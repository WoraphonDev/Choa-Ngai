-- 0163 มีการคืนบางส่วนที่ผู้ให้บริการแล้ว (KickRent รอบ 2 · สเปกข้อ 3.15)
--   รายการคืนที่ยังไม่เคยส่งและหยุดเพราะผลไม่ตรง: admin ใส่เลขการคืนที่พบ ถ้ายอดน้อยกว่ารายการ แยกเป็น 2 รายการของหนี้เดียวกัน
--     ส่วนที่คืนไปแล้ว   จดว่าสำเร็จพร้อมเลขนั้น
--     ส่วนที่เหลือ       ต้องให้คนอนุมัติ แล้วส่งตามปกติ
--   รวมกันเท่ารายการเดิมเสมอ · ใส่เลขต่อไปกับส่วนที่เหลือได้จนครบ
--   ลำดับการล็อก: 0126

BEGIN;

ALTER TABLE pay.fee_refund_sends ADD COLUMN split_of uuid REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fee_refund_sends_one_before CHECK (num_nonnulls(retry_of, split_of) <= 1),
  DROP CONSTRAINT fee_refund_sends_needs_people_check, ADD CONSTRAINT fee_refund_sends_needs_people_check CHECK (needs_people IN ('review', 'off_rule', 'retry', 'not_refunded', 'dispute', 'close', 'split'));
CREATE INDEX fee_refund_sends_split_idx ON pay.fee_refund_sends (split_of) WHERE split_of IS NOT NULL;
COMMENT ON COLUMN pay.fee_refund_sends.split_of IS 'แยกจากรายการไหน เพราะพบว่าคืนไปแล้วบางส่วน (0163) · Null = ไม่ได้แยก';
COMMENT ON COLUMN pay.fee_refund_sends.needs_people IS 'ต้องให้คนอนุมัติเสมอเพราะอะไร แม้ไม่เกินเพดาน (0124) · review = เงินรอตรวจ · off_rule = คืนนอกกติกา · retry = คนสั่งลองใหม่ · not_refunded = คนยืนยันว่ายังไม่ได้คืน · dispute = คืนต่อหลังลูกค้าโต้แย้ง · close = ปิดเรื่องโต้แย้งโดยไม่คืน ไม่มีเงินออก · split = ส่วนที่เหลือหลังพบว่าคืนไปแล้วบางส่วน (0163) · Null = ตามเพดานของวัน';
COMMENT ON COLUMN pay.money_checks.outcome IS 'ผลของการใส่เลข: found = จดว่าคืนแล้ว · part = คืนไปแล้วบางส่วน แยกส่วนที่เหลือไว้รออนุมัติ (0163) · not_this = ไม่ใช่ของก้อนนี้ · not_done = ยังไม่สำเร็จ · amount = ยอดไม่ตรง · used = ใช้กับรายการอื่นแล้ว · changed = รายการนี้เปลี่ยนไปแล้ว';

/* การคืนนอกกติกาที่ไม่ผ่านไปแล้วตอนที่ลูกค้ามีสิทธิ์ได้คืนเต็ม แล้วผู้ให้บริการบอกว่าสำเร็จ: เป็นส่วนหนึ่งของการคืนเต็ม (s) ซึ่งยอดของ s นับรวมไว้แล้ว (0153) */
CREATE FUNCTION pay.within_full(x pay.fee_refund_sends, s pay.fee_refund_sends) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT x.reason = 'off_rule' AND x.status = 'failed' AND x.fee_refund_id IS NULL AND s.fee_refund_id IS NOT NULL AND x.fee_charge_id = s.fee_charge_id $$;
COMMENT ON FUNCTION pay.within_full(pay.fee_refund_sends, pay.fee_refund_sends) IS 'x เป็นการคืนนอกกติกาที่ไม่ผ่าน และอยู่ในยอดของการคืนเต็ม s (0163)';
/* ย้ายเข้าการคืนเต็มทั้งสาย แล้วจดว่าสำเร็จ · เรียกหลังยกเลิก s แล้วเท่านั้น */
CREATE FUNCTION pay.join_full(x pay.fee_refund_sends, s pay.fee_refund_sends) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE pay.fee_refund_sends SET fee_refund_id = s.fee_refund_id, booking_id = s.booking_id WHERE debt_id = x.debt_id;
  UPDATE pay.fee_refund_sends SET status = 'succeeded' WHERE id = x.id;
END $$;
COMMENT ON FUNCTION pay.join_full(pay.fee_refund_sends, pay.fee_refund_sends) IS 'การคืนนอกกติกาที่สำเร็จภายหลัง กลายเป็นส่วนหนึ่งของการคืนเต็ม (0163)';

/* → 'part' แล้ว p_left คือรายการของส่วนที่เหลือ · ไม่แยก: เหตุผล และไม่เปลี่ยนอะไร · p_amount มาจากคำตอบของผู้ให้บริการ (server/pay/refunds.js check) */
CREATE FUNCTION pay.refund_part_found(p_check uuid, p_amount bigint, OUT outcome text, OUT p_left uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks; s pay.fee_refund_sends; o pay.fee_refund_sends; v_open boolean; v_done uuid;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check AND status = 'waiting';
  s := pay.hold_send(k.send_id);
  IF k.number IS NULL OR s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual') OR s.stop_reason IS DISTINCT FROM 'mismatch' OR s.needs_people IS NOT DISTINCT FROM 'close' THEN outcome := 'changed'; RETURN; END IF;
  IF s.first_sent_at IS NOT NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount >= s.amount THEN outcome := 'amount'; RETURN; END IF;
  SELECT * INTO o FROM pay.fee_refund_sends x WHERE x.provider = s.provider AND x.mode = s.mode AND x.provider_refund_id = k.number;
  IF o.id IS NOT NULL AND NOT (pay.within_full(o, s) AND o.amount = p_amount) THEN outcome := 'used'; RETURN; END IF;
  v_open := pay.dispute_open(s.fee_charge_id, s.disputes_ok);
  UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id;
  IF o.id IS NOT NULL THEN PERFORM pay.join_full(o, s); ELSE
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, split_of, reason, amount, needs_people, disputes_ok)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, p_amount, coalesce(s.needs_people, 'split'), coalesce(s.disputes_ok, '{}')) RETURNING id INTO v_done;
  UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, authorised_via = 'outside', authorised_at = clock_timestamp() WHERE id = v_done;
  END IF;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, split_of, reason, amount, needs_people, disputes_ok, stop_reason, cannot_at, cannot_by)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount - p_amount, coalesce(s.needs_people, 'split'), s.disputes_ok, CASE WHEN v_open THEN 'disputed' END, s.cannot_at, s.cannot_by) RETURNING id INTO p_left;
  IF s.status = 'manual' THEN UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = CASE WHEN v_open THEN 'disputed' WHEN s.cannot_at IS NOT NULL THEN 'cannot' ELSE 'over_days' END WHERE id = p_left;   -- ทีมงานโอนเองอยู่แล้ว: ส่วนที่เหลือก็โอนเอง และอนุมัติพร้อมบัญชี (0148)
  ELSIF NOT v_open THEN UPDATE pay.fee_refund_sends SET status = 'needs_approval', queued_at = clock_timestamp() WHERE id = p_left; END IF;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (k.created_by, 'payment.refund_split', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_build_object('amount', s.amount, 'back', p_amount, 'left', s.amount - p_amount, 'refund', k.number, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id)), k.reason, 'worker:payments');
  outcome := 'part';
END $$;
COMMENT ON FUNCTION pay.refund_part_found(uuid, bigint) IS 'เลขที่คนพบเป็นการคืนบางส่วนของรายการที่หยุดอยู่: แยกเป็นส่วนที่คืนแล้วกับส่วนที่เหลือ (0163)';
REVOKE ALL ON FUNCTION pay.refund_part_found(uuid, bigint), pay.within_full(pay.fee_refund_sends, pay.fee_refund_sends), pay.join_full(pay.fee_refund_sends, pay.fee_refund_sends) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.refund_part_found(uuid, bigint) TO chounngang_worker;

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* รายการที่แยกมา: ของเงินก้อนเดิม หนี้เดิม และรวมกันไม่เกินรายการเดิม */
    (1, 'pay.refund_rules()', $a$  IF NEW.fee_refund_id IS NOT NULL THEN
    SELECT f.amount$a$, $a$  IF NEW.split_of IS NOT NULL THEN
    SELECT * INTO r FROM pay.fee_refund_sends WHERE id = NEW.split_of;
    NEW.part_refund_id := r.part_refund_id;
    IF r.status IS DISTINCT FROM 'cancelled' OR r.first_sent_at IS NOT NULL OR (r.fee_charge_id, r.reason) IS DISTINCT FROM (NEW.fee_charge_id, NEW.reason) OR r.booking_id IS DISTINCT FROM NEW.booking_id OR r.fee_refund_id IS DISTINCT FROM NEW.fee_refund_id
       OR EXISTS (SELECT 1 FROM pay.fee_refund_sends x WHERE x.retry_of = r.id) OR NEW.amount >= r.amount OR NEW.amount + (SELECT coalesce(sum(x.amount), 0) FROM pay.fee_refund_sends x WHERE x.split_of = r.id) > r.amount THEN RAISE EXCEPTION 'refund_split' USING ERRCODE = '23514'; END IF;
  END IF;
  IF NEW.fee_refund_id IS NOT NULL THEN
    SELECT f.amount$a$),
    (2, 'pay.set_debt()', $a$WHERE o.id = NEW.retry_of)$a$, $a$WHERE o.id = coalesce(NEW.retry_of, NEW.split_of))$a$),
    /* เลขที่จดไว้ของส่วนที่คืนแล้ว ไม่ใช่การคืนของส่วนที่เหลือ */
    (3, 'pay.refund_there(uuid, jsonb)', $a$o.debt_id <> s.debt_id)$a$, $a$(o.debt_id <> s.debt_id OR (o.split_of IS NOT NULL AND o.authorised_via = 'outside')))$a$),
    (4, 'pay.not_refunded(uuid, uuid, text)', $a$o.debt_id <> s.debt_id)$a$, $a$(o.debt_id <> s.debt_id OR (o.split_of IS NOT NULL AND o.authorised_via = 'outside')))$a$),
    /* คืนไปแล้วทั้งรายการ: รายการที่จดแทนต้องให้คนอนุมัติเหมือนรายการเดิม จึงไม่ติดกติกา refund_no_decision (0155) */
    (5, 'pay.refund_found(uuid)', $a$reason, amount, disputes_ok) VALUES$a$, $a$reason, amount, needs_people, disputes_ok) VALUES$a$),
    (6, 'pay.refund_found(uuid)', $a$s.reason, s.amount, coalesce(s.disputes_ok$a$, $a$s.reason, s.amount, s.needs_people, coalesce(s.disputes_ok$a$),
    /* คืนนอกกติกา: ส่วนที่คืนไปแล้วลูกค้าเห็นได้ ส่วนที่เหลือเห็นเมื่ออนุมัติครบ (0153) */
    (7, 'pay.off_rule_agreed(uuid)', $a$o.authorised_via IS NOT NULL$a$, $a$o.authorised_via <> 'outside'$a$),
    (8, 'pay.given_back(uuid)', $a$pay.off_rule_agreed(s.debt_id)$a$, $a$(s.authorised_via IS NOT DISTINCT FROM 'outside' OR pay.off_rule_agreed(s.debt_id))$a$),
    /* มีคนเปิดเลขบัญชีไปโอนและยังไม่บอกผล: บอกตั้งแต่ตอนใส่เลข ไม่ใช่ตอนได้คำตอบแล้ว (0157) · ถามเฉยๆ ได้เหมือนเดิม */
    (9, 'pay.ask_provider(uuid, text, text)', $a$  INSERT INTO pay.money_checks$a$, $a$  IF p_number IS NOT NULL AND pay.opening_of(p_send) IS NOT NULL THEN PERFORM pay.no('answer_first'); END IF;
  INSERT INTO pay.money_checks$a$),
    /* เลขของการคืนนอกกติกาที่ไม่ผ่านไปก่อน ยอดเท่ากับการคืนเต็มพอดี */
    (10, 'pay.refund_found(uuid)', $a$x.status <> 'failed' OR (x.fee_charge_id, x.amount, x.debt_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.debt_id)$a$, $a$(x.status <> 'failed' OR (x.fee_charge_id, x.amount, x.debt_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.debt_id)) AND NOT (pay.within_full(x, s) AND x.amount = s.amount)$a$),
    (11, 'pay.refund_found(uuid)', $a$    UPDATE pay.fee_refund_sends SET status = 'succeeded' WHERE id = x.id;$a$, $a$    IF pay.within_full(x, s) THEN PERFORM pay.join_full(x, s); ELSE UPDATE pay.fee_refund_sends SET status = 'succeeded' WHERE id = x.id; END IF;$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
