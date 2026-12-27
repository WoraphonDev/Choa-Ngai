-- 0168 ส่วนที่แยกจากกันเป็นคนละเงิน แม้ยอดเท่ากัน (KickRent รอบ 2 · สเปกข้อ 3.15)
--   การคืนสองรายการแทนกันได้เมื่อเป็นหนี้เรื่องเดียวกัน ของเงินก้อนเดียวกัน และยอดเท่ากัน (0157)
--   ส่วนที่จดว่าคืนแล้วตอนแยกรายการ (0163) ไม่แทนรายการอื่น และไม่มีรายการอื่นแทน
--   เงื่อนไขนี้อยู่ที่ pay.stand_ins ที่เดียว ทุกที่ที่ถามว่ารายการไหนแทนกันใช้ฟังก์ชันนี้
--   การคืนนอกกติกาที่ไม่ผ่านไปแล้วและผู้ให้บริการบอกภายหลังว่าสำเร็จ (0163) ขณะที่ทีมงานโอนการคืนเต็มไปแล้ว: ลูกค้าได้เกินเท่ายอดนอกกติกานั้น ไม่ใช่ทั้งยอดที่โอน
--     จดแยกไว้ที่ pay.late_refunds ก้อนละ 1 แถว · ขึ้นเป็นเรื่องได้เงินสองทางของการโอนนั้นรวมกันทุกก้อนที่ยังไม่ปิด · ปิดด้วยยอดที่เห็น (pay.twice_done)
--     การโอนนั้นเด้งกลับ: การคืนเต็มหยุดรอคนใส่เลขที่คืนไปแล้ว จึงไม่โอนเต็มยอดอีก

BEGIN;

CREATE FUNCTION pay.stand_ins(p_send uuid) RETURNS SETOF pay.fee_refund_sends LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT x.* FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.fee_charge_id = s.fee_charge_id AND x.debt_id = s.debt_id AND x.amount = s.amount
   WHERE s.id = p_send AND (x.id = s.id OR NOT EXISTS (SELECT 1 FROM (VALUES (s.split_of, s.authorised_via), (x.split_of, x.authorised_via)) AS y (split_of, via) WHERE y.split_of IS NOT NULL AND y.via = 'outside')) $$;
COMMENT ON FUNCTION pay.stand_ins(uuid) IS 'การคืนที่แทนกันได้กับรายการนี้ รวมตัวเอง: หนี้ เงินก้อน และยอดเดียวกัน ยกเว้นส่วนที่จดว่าคืนแล้วตอนแยกรายการ (0168)';
REVOKE ALL ON FUNCTION pay.stand_ins(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.stand_ins(uuid) TO chounngang_admin;

CREATE TABLE pay.late_refunds (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  send_id uuid NOT NULL UNIQUE REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  refund_id text NOT NULL CHECK (refund_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  amount bigint NOT NULL CHECK (amount > 0),
  transfer_id uuid REFERENCES pay.hand_transfers (id) ON DELETE RESTRICT,
  done_at timestamptz,
  done_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  done_reason text CHECK (length(done_reason) BETWEEN 5 AND 300),
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT late_refunds_done CHECK ((done_at IS NULL) = (done_reason IS NULL) AND (done_at IS NULL OR transfer_id IS NOT NULL))
);
CREATE INDEX late_refunds_transfer_idx ON pay.late_refunds (transfer_id) WHERE transfer_id IS NOT NULL;
COMMENT ON TABLE pay.late_refunds IS 'การคืนนอกกติกาที่ไม่ผ่านไปแล้วและผู้ให้บริการบอกภายหลังว่าสำเร็จ ขณะที่ทีมงานโอนการคืนเต็มเอง (0168) · 1 แถวต่อการคืน 1 รายการ · เขียนผ่านฟังก์ชันของฐานข้อมูลเท่านั้น';
COMMENT ON COLUMN pay.late_refunds.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.late_refunds.send_id IS 'การคืนนอกกติกาที่สำเร็จภายหลัง';
COMMENT ON COLUMN pay.late_refunds.refund_id IS 'เลขการคืนของผู้ให้บริการ';
COMMENT ON COLUMN pay.late_refunds.amount IS 'ยอดที่ลูกค้าได้เกิน (สตางค์) = ยอดของการคืนนอกกติกา ไม่ใช่ยอดที่โอน';
COMMENT ON COLUMN pay.late_refunds.transfer_id IS 'การโอนการคืนเต็มที่ทำให้ลูกค้าได้เกิน · Null = การคืนเต็มยังไม่ได้โอน หรือการโอนเด้งกลับแล้ว จึงยังไม่เกิน';
COMMENT ON COLUMN pay.late_refunds.done_at IS 'คนปิดเรื่องเมื่อ';
COMMENT ON COLUMN pay.late_refunds.done_by IS 'ใครปิดเรื่อง';
COMMENT ON COLUMN pay.late_refunds.done_reason IS 'ปิดเรื่องเพราะอะไร เช่น ลูกค้าคืนแล้ว';
COMMENT ON COLUMN pay.late_refunds.created_by IS 'ผู้สร้างแถว · Null = ระบบ';
COMMENT ON COLUMN pay.late_refunds.created_at IS 'รู้จากผู้ให้บริการเมื่อ';
ALTER TABLE pay.late_refunds ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER late_refunds_kept BEFORE DELETE ON pay.late_refunds FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER late_refunds_not_emptied BEFORE TRUNCATE ON pay.late_refunds FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER late_refunds_1_guard BEFORE UPDATE ON pay.late_refunds FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'done_at done_by done_reason', 'transfer_id', '', '', '');
CREATE POLICY late_refunds_team ON pay.late_refunds FOR SELECT TO chounngang_admin USING (true);
GRANT SELECT ON pay.late_refunds TO chounngang_admin;

/* ที่ยังไม่ผูกกับการโอนไหน และอยู่ในยอดของการคืนเต็มนี้ · เลขที่จดเป็นส่วนที่คืนแล้วไปแล้ว ไม่เกิน */
CREATE FUNCTION pay.late_for(p_send uuid) RETURNS SETOF pay.late_refunds LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT l.* FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.fee_charge_id = s.fee_charge_id JOIN pay.late_refunds l ON l.send_id = x.id
   WHERE s.id = p_send AND l.transfer_id IS NULL AND pay.within_full(x, s) AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = s.provider AND o.mode = s.mode AND o.provider_refund_id = l.refund_id AND o.status = 'succeeded') $$;
COMMENT ON FUNCTION pay.late_for(uuid) IS 'การคืนนอกกติกาที่สำเร็จภายหลัง และยังไม่ผูกกับการโอนของการคืนเต็มนี้ (0168)';
/* → twice = ขึ้นเป็นเรื่องของการโอนแล้ว · Null = ยังไม่ได้โอน หรือไม่มีการคืนเต็มที่ทีมงานโอนเอง · ผู้เรียกล็อกด้วย pay.lock_money ก่อน */
CREATE FUNCTION pay.late_heard(s pay.fee_refund_sends, p_refund text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  m pay.fee_refund_sends; v_transfer uuid; v_ref text := (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id);
BEGIN
  SELECT * INTO m FROM pay.fee_refund_sends x WHERE x.fee_charge_id = s.fee_charge_id AND x.status IN ('manual', 'transferred') AND pay.within_full(s, x) ORDER BY x.status = 'manual' DESC, x.id DESC LIMIT 1;
  IF m.id IS NULL THEN RETURN NULL; END IF;
  INSERT INTO pay.late_refunds (send_id, refund_id, amount) VALUES (s.id, p_refund, s.amount) ON CONFLICT (send_id) DO NOTHING;
  IF m.status = 'transferred' THEN
    SELECT t.id INTO v_transfer FROM pay.hand_transfers t WHERE t.send_id = m.id AND t.status = 'done' AND NOT t.extra AND t.bounced_at IS NULL;
    UPDATE pay.late_refunds l SET transfer_id = v_transfer FROM pay.late_for(m.id) y WHERE l.id = y.id AND l.send_id = s.id AND v_transfer IS NOT NULL;
    IF FOUND THEN
      INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
      VALUES ('payment.refund_twice', 'pay.hand_transfers', v_transfer::text, 'risky', jsonb_build_object('amount', s.amount, 'refund', p_refund, 'booking', v_ref), 'ผู้ให้บริการแจ้งว่าการคืนนอกกติกาสำเร็จ ทั้งที่ทีมงานโอนคืนเต็มไปแล้ว ลูกค้าอาจได้เกินเท่ายอดนี้ ต้องให้คนตรวจ', 'worker:payments');
      PERFORM pay.alert('refund', 'refund_twice', v_transfer || '|refund_twice|' || s.id, s.amount, v_ref);
    END IF;
  END IF;
  RETURN CASE WHEN EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.send_id = s.id AND l.transfer_id IS NOT NULL) THEN 'twice' END;
END $$;
COMMENT ON FUNCTION pay.late_heard(pay.fee_refund_sends, text) IS 'การคืนนอกกติกาที่ไม่ผ่านไปแล้วสำเร็จภายหลัง: จดยอดที่ลูกค้าได้เกินไว้ที่การโอนการคืนเต็ม (0168)';
REVOKE ALL ON FUNCTION pay.late_for(uuid), pay.late_heard(pay.fee_refund_sends, text) FROM PUBLIC;

/* ปิดเรื่องด้วยยอดที่เห็น: p_amount = ยอดที่เกินและยังไม่ปิดทั้งหมดของการโอนนี้ ไม่ตรง = ไม่ปิดอะไรเลย · ล็อกเดียวกับที่จดยอดใหม่ (pay.lock_money) */
DROP FUNCTION pay.twice_done(uuid, text);
CREATE FUNCTION pay.twice_done(p_transfer uuid, p_amount bigint, p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t pay.hand_transfers; v_whole boolean; v_open bigint;
BEGIN
  PERFORM pay.deciding(p_reason);
  PERFORM pay.lock_money(ARRAY(SELECT x.send_id FROM pay.hand_transfers x WHERE x.id = p_transfer));
  SELECT * INTO t FROM pay.hand_transfers WHERE id = p_transfer FOR UPDATE;
  v_whole := coalesce(t.twice_at IS NOT NULL AND t.twice_done_at IS NULL, false);
  v_open := (SELECT coalesce(sum(l.amount), 0) FROM pay.late_refunds l WHERE l.transfer_id = p_transfer AND l.done_at IS NULL) + CASE WHEN v_whole THEN t.amount ELSE 0 END;
  IF v_open = 0 THEN PERFORM pay.no('not_waiting'); END IF;
  IF p_amount IS DISTINCT FROM v_open THEN PERFORM pay.no('items_changed'); END IF;
  UPDATE pay.late_refunds SET done_at = clock_timestamp(), done_by = app.user_id(), done_reason = trim(p_reason) WHERE transfer_id = p_transfer AND done_at IS NULL;
  UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = p_transfer AND v_whole;
  PERFORM pay.decided(t.send_id, 'twice_done', p_reason, jsonb_build_object('amount', v_open));
END $$;
COMMENT ON FUNCTION pay.twice_done(uuid, bigint, text) IS 'admin ปิดเรื่องที่ลูกค้าอาจได้เงินคืนสองทาง ด้วยยอดที่เห็น (0148, 0168)';
REVOKE ALL ON FUNCTION pay.twice_done(uuid, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.twice_done(uuid, bigint, text) TO chounngang_admin;

/* แก้บนฉบับที่ใช้อยู่ ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.transfer_for(uuid)', $a$FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.debt_id = s.debt_id AND x.fee_charge_id = s.fee_charge_id AND x.amount = s.amount
   WHERE s.id = p_send AND x.status IN ('manual', 'planned', 'needs_approval', 'ready') AND coalesce(x.stop_reason, '') NOT IN ('closed', 'never_came')
     AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status IN ('succeeded', 'transferred', 'sending', 'sent', 'unknown')) ORDER BY x.id = s.id DESC$a$,
        $a$FROM pay.stand_ins(p_send) x
   WHERE x.status IN ('manual', 'planned', 'needs_approval', 'ready') AND coalesce(x.stop_reason, '') NOT IN ('closed', 'never_came')
     AND NOT EXISTS (SELECT 1 FROM pay.stand_ins(p_send) o WHERE o.status IN ('succeeded', 'transferred', 'sending', 'sent', 'unknown')) ORDER BY x.id = p_send DESC$a$),
    (2, 'pay.transfer_why(uuid, uuid)', $a$FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status = 'transferred'$a$, $a$FROM pay.stand_ins(s.id) o WHERE o.status = 'transferred'$a$),
    (3, 'pay.transfer_why(uuid, uuid)', $a$FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status IN$a$, $a$FROM pay.stand_ins(s.id) o WHERE o.status IN$a$),
    (4, 'pay.opening_state(uuid)', $a$FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount) d$a$, $a$FROM pay.stand_ins(s.id) o) d$a$),
    (5, 'pay.opened_to_send(uuid, uuid, timestamptz)', $a$JOIN pay.fee_refund_sends x ON x.debt_id = s.debt_id AND x.fee_charge_id = s.fee_charge_id AND x.amount = s.amount JOIN$a$, $a$JOIN LATERAL pay.stand_ins(s.id) x ON true JOIN$a$),
    (6, 'pay.refunded_after_all(uuid, text, text)', $a$FROM pay.fee_refund_sends x WHERE x.fee_charge_id = s.fee_charge_id AND x.id <> s.id AND x.amount = s.amount AND x.debt_id = s.debt_id AND x.status IN$a$, $a$FROM pay.stand_ins(s.id) x WHERE x.id <> s.id AND x.status IN$a$),
    (7, 'pay.transfer_failed(uuid, uuid, uuid, jsonb, text)', $a$FROM pay.fee_refund_sends x JOIN pay.fee_refund_sends m ON m.id = t.send_id AND x.debt_id = m.debt_id AND x.fee_charge_id = m.fee_charge_id AND x.amount = m.amount WHERE x.status$a$, $a$FROM pay.stand_ins(t.send_id) x WHERE x.status$a$),
    (8, 'pay.refund_found(uuid)', $a$(x.fee_charge_id, x.amount, x.debt_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.debt_id)$a$, $a$NOT EXISTS (SELECT 1 FROM pay.stand_ins(s.id) y WHERE y.id = x.id)$a$),
    (9, 'pay.refunded_after_all(uuid, text, text)', $a$  IF m.id IS NULL THEN RETURN NULL; END IF;$a$, $a$  IF m.id IS NULL THEN RETURN CASE WHEN p_status = 'SUCCEEDED' THEN pay.late_heard(s, p_refund) END; END IF;$a$),
    (10, 'pay.transfer_why(uuid, uuid)', $a$IF 'refunded' = ANY (pay.books_say(s.id)) AND NOT$a$, $a$IF ('refunded' = ANY (pay.books_say(s.id)) OR EXISTS (SELECT 1 FROM pay.late_for(s.id))) AND NOT$a$),
    /* ได้ยินก่อนบันทึกว่าโอนแล้ว: เกินเท่ายอดนอกกติกา · เกินทั้งยอดเมื่อมีเหตุอื่นด้วย */
    (11, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$v_never boolean := false;$a$, $a$v_never boolean := false; v_late bigint;$a$),
    (12, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$    IF v_for IS NULL OR v_why && ARRAY['disputed', 'refunded'] THEN$a$, $a$    UPDATE pay.late_refunds l SET transfer_id = v_id FROM pay.late_for(v_for) y WHERE l.id = y.id;
    v_late := (SELECT coalesce(sum(l.amount), 0) FROM pay.late_refunds l WHERE l.transfer_id = v_id);
    IF v_late > 0 THEN v_twice := v_twice + v_late; PERFORM pay.alert('refund', 'refund_twice', v_id || '|refund_twice|late', v_late, v_booking); END IF;
    IF v_for IS NULL OR 'disputed' = ANY (v_why) OR ('refunded' = ANY (v_why) AND (v_late = 0 OR v_refund IS NOT NULL OR 'refunded' = ANY (pay.books_say(x.send)))) THEN$a$),
    /* เด้งกลับ: ยังโอนอีกครั้งอยู่ = เรื่องย้ายไปที่ครั้งนั้น · ไม่มีแล้ว = ผู้ให้บริการคืนไปแล้วบางส่วน ต้องใส่เลขก่อนโอนส่วนที่เหลือ */
    (13, 'pay.transfer_failed(uuid, uuid, uuid, jsonb, text)', $a$      IF e.id IS NOT NULL THEN   -- $a$, $a$      UPDATE pay.late_refunds SET transfer_id = e.id WHERE transfer_id = t.id AND done_at IS NULL;
      IF FOUND AND e.id IS NULL THEN UPDATE pay.fee_refund_sends SET stop_reason = 'mismatch' WHERE id = t.send_id; END IF;
      IF e.id IS NOT NULL THEN   -- $a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
