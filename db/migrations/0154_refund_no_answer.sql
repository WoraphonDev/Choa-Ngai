-- 0154 การคืนที่ส่งไปแล้วยังไม่รู้ผล (KickRent รอบ 2 · สเปกข้อ 3.15)
--   1) ลูกค้าโต้แย้งกับธนาคารระหว่างที่ยังไม่รู้ผล: ไม่ส่งซ้ำ แต่ยังถามผลต่อจนรู้ (server/pay/refunds.js) · พบว่าคืนไปแล้ว จดตามจริงและเตือน admin
--      ใส่เลขการคืนที่คนหาเจอได้ตลอด · ปิดเรื่องหรือคืนต่อได้เมื่อครบ 11 ชั่วโมง และเพิ่งถามผู้ให้บริการแล้วอ่านครบ ไม่พบการคืนของหนี้เดียวกัน
--   2) ส่งซ้ำข้ามเที่ยงคืน: นับในเพดานของวันที่ส่งซ้ำ เพดานวันนั้นเต็มให้รอ ภายใน 11 ชั่วโมงเดิม · ที่คนอนุมัติไม่นับเพดานเหมือนเดิม
--   ลำดับการล็อก: 0126

BEGIN;

CREATE INDEX fee_refund_sends_no_answer_idx ON pay.fee_refund_sends (lease_until) WHERE stop_reason = 'disputed' AND status IN ('sending', 'sent', 'unknown');

-- ---------- 1) ----------
CREATE FUNCTION pay.in_dispute(s pay.fee_refund_sends) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.stop_reason IS NOT DISTINCT FROM 'disputed' OR (s.stop_reason IS NULL AND s.status IN ('sending', 'unknown') AND pay.dispute_open(s.fee_charge_id, s.disputes_ok)) $$;
COMMENT ON FUNCTION pay.in_dispute(pay.fee_refund_sends) IS 'รายการนี้รอคนเพราะลูกค้าโต้แย้งกับธนาคาร รวมที่ส่งไปแล้วและยังไม่รู้ผล (0154)';

CREATE FUNCTION pay.decide_from(p_send uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.first_sent_at + interval '11 hours' FROM pay.fee_refund_sends s WHERE s.id = p_send AND s.status IN ('sending', 'unknown') $$;
COMMENT ON FUNCTION pay.decide_from(uuid) IS 'รายการที่ส่งไปแล้วและยังไม่รู้ผล ปิดเรื่องหรือคืนต่อได้ตั้งแต่เมื่อไร · Null = ไม่ใช่รายการแบบนี้ (0154)';

/* ในคำตอบของผู้ให้บริการมีการคืนของก้อนนี้ที่สำเร็จหรือกำลังรอ ซึ่งไม่ใช่ของหนี้อื่นที่เรารู้จัก · อ่านไม่ออก = ถือว่ามี */
CREATE FUNCTION pay.refund_there(p_send uuid, k jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN coalesce(jsonb_typeof(k -> 'refunds'), '') <> 'array' THEN true ELSE EXISTS (
    SELECT 1 FROM pay.fee_refund_sends s, jsonb_array_elements(k -> 'refunds') x WHERE s.id = p_send AND x ->> 'status' IS DISTINCT FROM 'FAILED'
       AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = s.provider AND o.mode = s.mode AND o.fee_charge_id = s.fee_charge_id AND o.id <> s.id AND o.provider_refund_id = x ->> 'id' AND o.status IN ('sent', 'succeeded') AND o.debt_id <> s.debt_id)) END $$;
COMMENT ON FUNCTION pay.refund_there(uuid, jsonb) IS 'ผู้ให้บริการแสดงการคืนที่อาจเป็นของรายการนี้ (0154)';

/* ก่อนคนตัดสินรายการที่ส่งไปแล้ว: เลิกรอผล ถ้าครบทุกข้อ → รายการที่เป็น unknown แล้ว */
CREATE FUNCTION pay.give_up_waiting(s pay.fee_refund_sends, p_check uuid) RETURNS pay.fee_refund_sends LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k jsonb; v_from timestamptz := pay.decide_from(s.id);
BEGIN
  IF v_from IS NULL OR clock_timestamp() < v_from THEN PERFORM pay.no('answer_waits'); END IF;
  k := pay.fresh_check(p_check, s.id);
  IF (SELECT c.checked_at < v_from FROM pay.money_checks c WHERE c.id = p_check) THEN PERFORM pay.no('check_first'); END IF;   -- ถามก่อนครบเวลา: ตอนนั้นยังอาจมีคำขออยู่ระหว่างทาง
  IF coalesce((k ->> 'unread')::int, 1) > 0 OR NOT coalesce((k ->> 'seen')::boolean, false) THEN PERFORM pay.no('check_unclear'); END IF;
  IF pay.refund_there(s.id, k) THEN PERFORM pay.no('refund_exists'); END IF;
  IF s.status = 'sending' THEN UPDATE pay.fee_refund_sends SET status = 'unknown' WHERE id = s.id RETURNING * INTO s; END IF;
  RETURN s;
END $$;
COMMENT ON FUNCTION pay.give_up_waiting(pay.fee_refund_sends, uuid) IS 'รายการที่ส่งไปแล้วไม่รู้ผล: ให้คนตัดสินได้เมื่อครบ 11 ชั่วโมงและผู้ให้บริการยืนยันว่าไม่มีการคืน (0154)';

-- ---------- 2) ----------
/* นับยอดของรายการที่จะส่งซ้ำเป็นของวันนี้ → ส่งได้ไหม · ล็อกแถวของทั้งสองวันตามลำดับวัน เหมือน pay.reserve_refund */
CREATE FUNCTION pay.count_today(p_send uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_day date := pay.today(); v_used bigint; v_cap bigint;
BEGIN
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  IF s.authorised_via IS DISTINCT FROM 'cap' OR s.cap_day = v_day THEN RETURN true; END IF;
  INSERT INTO pay.refund_days (mode, day) VALUES (s.mode, v_day) ON CONFLICT (mode, day) DO NOTHING;
  PERFORM 1 FROM pay.refund_days WHERE mode = s.mode AND day IN (v_day, s.cap_day) ORDER BY day FOR UPDATE;
  SELECT auto_amount INTO v_used FROM pay.refund_days WHERE mode = s.mode AND day = v_day;
  SELECT (sys.in_force(x) #>> '{}')::bigint INTO v_cap FROM sys.settings x WHERE x.key = 'money.refund_day_cap' AND x.archived_at IS NULL FOR SHARE;
  IF v_used + s.amount > coalesce(v_cap, 0) THEN RETURN false; END IF;
  UPDATE pay.refund_days SET auto_amount = auto_amount - s.amount WHERE mode = s.mode AND day = s.cap_day;
  UPDATE pay.refund_days SET auto_amount = auto_amount + s.amount WHERE mode = s.mode AND day = v_day;
  UPDATE pay.fee_refund_sends SET cap_day = v_day WHERE id = p_send;
  RETURN true;
END $$;
COMMENT ON FUNCTION pay.count_today(uuid) IS 'ส่งซ้ำในวันใหม่: ย้ายยอดมานับในเพดานของวันนี้ก่อน · false = เพดานวันนี้เต็ม ให้รอ (0154)';

/* แก้เฉพาะข้อความที่เกี่ยวบนฉบับที่ใช้อยู่ ไม่ตรงกับที่คาดไว้ก็หยุด (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.close_dispute(uuid, uuid, text)', $a$IF s.stop_reason IS DISTINCT FROM 'disputed' OR s.status NOT IN ('planned',$a$, $a$IF NOT pay.in_dispute(s) OR s.status NOT IN ('sending', 'unknown', 'planned',$a$),
    (2, 'pay.close_dispute(uuid, uuid, text)', $a$  k := pay.fresh_check(p_check, p_send);$a$, $a$  IF s.status IN ('sending', 'unknown') THEN s := pay.give_up_waiting(s, p_check); END IF;
  k := pay.fresh_check(p_check, p_send);$a$),
    (3, 'pay.refund_anyway(uuid, uuid, text)', $a$IF s.stop_reason IS DISTINCT FROM 'disputed' OR s.status NOT IN ('planned',$a$, $a$IF NOT pay.in_dispute(s) OR s.status NOT IN ('sending', 'unknown', 'planned',$a$),
    (4, 'pay.refund_anyway(uuid, uuid, text)', $a$  k := pay.fresh_check(p_check, p_send);$a$, $a$  IF s.status IN ('sending', 'unknown') THEN s := pay.give_up_waiting(s, p_check); END IF;
  k := pay.fresh_check(p_check, p_send);$a$),
    (5, 'pay.ask_provider(uuid, text, text)', $a$NOT (s.status = 'unknown' OR coalesce(s.stop_reason, '') IN ($a$, $a$NOT (s.status = 'unknown' OR pay.in_dispute(s) OR coalesce(s.stop_reason, '') IN ($a$),
    (6, 'pay.ask_provider(uuid, text, text)', $a$NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch')$a$, $a$NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch' OR (s.status = 'sending' AND pay.in_dispute(s)))$a$),
    (7, 'pay.refund_found(uuid)', $a$NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch')$a$, $a$NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch' OR (s.status = 'sending' AND pay.in_dispute(s)))$a$),
    (8, 'pay.refund_found(uuid)', $a$IF s.status IN ('sent', 'unknown') AND (s.provider_refund_id$a$, $a$IF s.status IN ('sending', 'sent', 'unknown') AND (s.provider_refund_id$a$),
    /* คืนไปแล้วทั้งที่โต้แย้ง: admin ต้องส่งหลักฐานการคืนโต้กลับ */
    (9, 'pay.alert_send()', $a$  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status$a$, $a$  IF TG_OP = 'UPDATE' AND NEW.status = 'succeeded' AND OLD.status IN ('sending', 'sent', 'unknown') AND OLD.stop_reason IN ('disputed', 'closed') THEN
    PERFORM pay.alert('dispute', 'after_refund', NEW.id || '|after_refund', NEW.amount, (SELECT ref_no FROM booking.bookings WHERE id = NEW.booking_id));
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status$a$),
    (10, 'pay.begin_refund(uuid)', $a$  UPDATE pay.fee_refund_sends SET doubt = true, attempts = attempts + 1, doubt_try = coalesce($a$, $a$  IF NOT pay.count_today(p_send) THEN step := 'day_full'; RETURN; END IF;
  UPDATE pay.fee_refund_sends SET doubt = true, attempts = attempts + 1, doubt_try = coalesce($a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION pay.in_dispute(pay.fee_refund_sends), pay.decide_from(uuid), pay.refund_there(uuid, jsonb), pay.give_up_waiting(pay.fee_refund_sends, uuid), pay.count_today(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.in_dispute(pay.fee_refund_sends), pay.decide_from(uuid), pay.refund_there(uuid, jsonb) TO chounngang_admin;

COMMIT;
