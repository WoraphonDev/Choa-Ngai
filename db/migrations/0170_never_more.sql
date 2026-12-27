-- 0170 เงินหนึ่งก้อนคืนรวมทุกทางไม่เกินที่เข้ามา (KickRent รอบ 2 · สเปกข้อ 3.15)
--   ก่อนเงินออกทุกครั้ง ทั้งส่งผ่านผู้ให้บริการและให้เลขบัญชี: ที่ออกไปแล้ว + ที่กำลังจะออก ต้องไม่เกินยอดของเงินก้อนนั้น และไม่เกินยอดที่ต้องคืนของหนี้เรื่องนั้น (pay.over_by)
--   ที่ออกไปแล้ว = สำเร็จหรือกำลังไปทางผู้ให้บริการ · ครั้งที่จดว่าไม่ผ่านแต่ผู้ให้บริการบอกภายหลังว่าสำเร็จ (pay.late_refunds จดทุกครั้ง) · ที่ทีมงานโอนแล้วและไม่เด้ง หรือเปิดเลขไปแล้วและยังไม่บอกผล
--                  · การคืนที่รอบเทียบยอดเห็นและไม่ตรงกับรายการของเรา · ไม่นับส่วนเกินที่คนปิดเรื่องแล้ว
--   เกิน = หยุดรอคน (mismatch, last_error = over_paid_in) บอกทีมงาน ไม่ส่งและไม่ให้เลข (pay.stop_over) · กลับมาพอแล้ว = รอต่อเหมือนเดิมเอง (pay.release_over)
--   คนใส่เลขของครั้งนั้นกับรายการที่หยุดได้: เท่ากับที่รอ = ปิด · น้อยกว่า = แยก · มากกว่า = ปิด และบอกทีมงานว่าเกินเท่าไร (pay.late_found) เลขเดียวกันจึงอยู่ได้หลายส่วน
--   คนคืนเองที่ผู้ให้บริการมากกว่าที่รอ (pay.hand_found) ใช้ทางเดียวกัน ส่วนที่ยังไม่ได้จดเป็นของรายการไหน ยังนับเป็นเงินที่ออกไปแล้วของเงินก้อนนั้น
--   คำตอบของผู้ให้บริการที่ว่าโอนได้ (0165) ใช้ไม่ได้ เมื่อรอบเทียบยอดพบเรื่องของเงินก้อนนั้นหลังคำตอบ: ถามใหม่ก่อนให้เลข
--   ใส่เลขของส่วนที่คืนแล้วได้แม้รายการนั้นเคยส่ง เมื่อทุกครั้งที่ส่งถูกปฏิเสธชัดเจน หรือไม่รู้ผลจนครบ 11 ชั่วโมงและถามแล้วไม่พบ (pay.may_split)
--   รายการที่หยุดต้องมีทางไปต่อเสมอ: เงินก้อนที่ลูกค้าโต้แย้งและยังไม่มีคนตัดสิน รายการที่ย้ายมาโอนเอง กลับมารอ หรือถูกแทน หยุดเป็น disputed ให้คนตัดสินได้
--   ลำดับการล็อก: 0126

BEGIN;

ALTER TABLE pay.late_refunds ADD COLUMN covered bigint NOT NULL DEFAULT 0, ADD CONSTRAINT late_refunds_covered CHECK (covered BETWEEN 0 AND amount);
COMMENT ON TABLE pay.late_refunds IS 'การคืนที่จดว่าไม่ผ่านแล้วผู้ให้บริการบอกภายหลังว่าสำเร็จ (0168, 0170) · 1 แถวต่อการคืน 1 รายการ · นับเป็นเงินที่ออกไปแล้วจนกว่าจะจดเป็นส่วนของรายการอื่นหรือคนปิดเรื่อง · เขียนผ่านฟังก์ชันของฐานข้อมูลเท่านั้น';
COMMENT ON COLUMN pay.late_refunds.amount IS 'ยอดของการคืนนั้น (สตางค์)';
COMMENT ON COLUMN pay.late_refunds.transfer_id IS 'การโอนที่ทำให้ลูกค้าได้เกิน · Null = ยังไม่มีการโอนที่เกินเพราะรายการนี้';
COMMENT ON COLUMN pay.late_refunds.covered IS 'จดเป็นส่วนที่คืนแล้วของรายการอื่นไปเท่าไร (สตางค์) · ที่เหลือคือส่วนที่ยังไม่รู้ว่าเป็นของเรื่องไหน (0170)';
DROP TRIGGER late_refunds_1_guard ON pay.late_refunds;
CREATE TRIGGER late_refunds_1_guard BEFORE UPDATE ON pay.late_refunds FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'done_at done_by done_reason', 'transfer_id covered', '', '', '');
COMMENT ON COLUMN pay.fee_refund_sends.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด ไม่มีข้อความจากผู้ให้บริการ · over_paid_in = หยุดเพราะออกแล้วจะเกินเงินที่เข้ามาหรือเกินที่ต้องคืน (0170)';
ALTER TABLE pay.late_refunds ALTER COLUMN send_id DROP NOT NULL, ADD COLUMN fee_charge_id uuid REFERENCES pay.fee_charges (id) ON DELETE RESTRICT, ADD CONSTRAINT late_refunds_of CHECK (num_nonnulls(send_id, fee_charge_id) = 1);
COMMENT ON COLUMN pay.late_refunds.send_id IS 'การคืนของเราที่สำเร็จภายหลัง · Null = คนคืนเองที่ผู้ให้บริการ (fee_charge_id)';
COMMENT ON COLUMN pay.late_refunds.fee_charge_id IS 'คนคืนเองที่ผู้ให้บริการมากกว่ารายการที่รอ: ของเงินก้อนไหน (0170) · Null = เป็นรายการของเรา';
CREATE UNIQUE INDEX late_refunds_hand_key ON pay.late_refunds (fee_charge_id, refund_id) WHERE fee_charge_id IS NOT NULL;
CREATE INDEX late_refunds_number_idx ON pay.late_refunds (refund_id);

/* เลขการคืนของผู้ให้บริการ: รายการที่ระบบส่งมีเลขของตัวเอง · ส่วนที่จดจากเลขที่คนใส่ (outside) ใช้เลขเดียวกันได้หลายส่วน และซ้ำกับครั้งที่จดว่าไม่ผ่านได้ */
ALTER TABLE pay.fee_refund_sends DROP CONSTRAINT fee_refund_sends_provider_key;
CREATE UNIQUE INDEX fee_refund_sends_provider_key ON pay.fee_refund_sends (provider, mode, provider_refund_id) WHERE status <> 'failed' AND authorised_via IS DISTINCT FROM 'outside';
CREATE UNIQUE INDEX fee_refund_sends_failed_key ON pay.fee_refund_sends (provider, mode, provider_refund_id) WHERE status = 'failed';
CREATE INDEX fee_refund_sends_number_idx ON pay.fee_refund_sends (provider, mode, provider_refund_id) WHERE provider_refund_id IS NOT NULL;

/* เหตุผลที่ทีมงานต้องโอนรายการนี้เอง · ลูกค้าโต้แย้งและยังไม่มีคนตัดสิน = ให้คนตัดสินก่อน */
CREATE OR REPLACE FUNCTION pay.by_hand_why(s pay.fee_refund_sends) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status <> 'manual' THEN NULL WHEN pay.dispute_open(s.fee_charge_id, s.disputes_ok) THEN 'disputed' WHEN s.cannot_at IS NOT NULL THEN 'cannot' ELSE 'over_days' END $$;

-- ---------- 1) ยังมีที่เหลือไหม ----------
/* หนี้เรื่องไหน: คืนเต็ม ส่วนต่าง หรือรายการของตัวเอง (นอกกติกา เงินเข้าซ้ำ) · นอกกติกาที่รวมในการคืนเต็มแล้วเป็นของการคืนเต็ม */
CREATE FUNCTION pay.owed_as(s pay.fee_refund_sends) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT coalesce(s.fee_refund_id, s.part_refund_id, s.debt_id) $$;
COMMENT ON FUNCTION pay.owed_as(pay.fee_refund_sends) IS 'การคืนนี้เป็นของหนี้เรื่องไหน (0170)';

/* เงินที่ออกไปแล้วหรือกำลังออกด้วยรายการนี้ (สตางค์) */
CREATE FUNCTION pay.gone_out(s pay.fee_refund_sends) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status IN ('sending', 'sent', 'unknown', 'succeeded') OR (s.status = 'manual' AND pay.opening_of(s.id) IS NOT NULL) THEN s.amount
              WHEN s.status = 'failed' THEN coalesce((SELECT l.amount - l.covered FROM pay.late_refunds l WHERE l.send_id = s.id AND l.done_at IS NULL), 0) ELSE 0 END
       + coalesce((SELECT sum(t.amount) FROM pay.hand_transfers t WHERE t.send_id = s.id AND t.status = 'done' AND t.bounced_at IS NULL AND (t.twice_done_at IS NULL OR t.twice_done_at >= t.counts_from)), 0)::bigint $$;
COMMENT ON FUNCTION pay.gone_out(pay.fee_refund_sends) IS 'เงินที่ออกไปแล้วหรือกำลังออกด้วยรายการนี้ ไม่นับส่วนเกินที่คนปิดเรื่องแล้ว (0170)';

/* การคืนที่รอบเทียบยอดเห็น และไม่ใช่ของรายการไหนของเรา: คนคืนเองที่ผู้ให้บริการ · ลิงก์ที่มีเงินเข้าหลายก้อน บอกไม่ได้ว่าของก้อนไหน การถามก่อนเงินออกเป็นคนตัดสิน */
CREATE FUNCTION pay.not_ours(p_charge uuid) RETURNS SETOF pay.provider_transactions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.* FROM pay.fee_charges c JOIN pay.provider_transactions t ON t.provider = c.provider AND t.mode = c.mode AND t.reference_id = c.link_id AND t.type IN ('REFUND', 'VOID') AND t.gone_at IS NULL
   WHERE c.id = p_charge AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = t.provider AND o.mode = t.mode AND o.provider_refund_id = t.transaction_id AND o.status <> 'failed') AND NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.refund_id = t.transaction_id) $$;
COMMENT ON FUNCTION pay.not_ours(uuid) IS 'การคืนของเงินก้อนนี้ที่รอบเทียบยอดเห็นและไม่ตรงกับรายการของเรา (0170)';
/* รอบเทียบยอดพบเรื่องของเงินก้อนนี้หลังเวลานี้ไหม */
CREATE FUNCTION pay.books_since(p_charge uuid, p_since timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pay.not_ours(p_charge) t WHERE t.created_at >= p_since) OR EXISTS (SELECT 1 FROM pay.book_diffs d WHERE d.fee_charge_id = p_charge AND d.kind = 'not_there' AND d.type = 'PAYMENT' AND d.resolved_at IS NULL AND d.created_at >= p_since) $$;
COMMENT ON FUNCTION pay.books_since(uuid, timestamptz) IS 'รอบเทียบยอดพบเรื่องของเงินก้อนนี้หลังเวลานี้ (0170)';

/* ถ้า p_sends ออกพร้อมกัน จะเกินเท่าไร (สตางค์) · 0 = ไม่เกิน · ดูเงินก้อนและหนี้ของ p_about */
CREATE FUNCTION pay.over_by(p_sends uuid[], p_about uuid[]) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH about AS (SELECT s.fee_charge_id, pay.owed_as(s) AS key, s.fee_refund_id, s.part_refund_id, s.debt_id FROM pay.fee_refund_sends s WHERE s.id = ANY (p_about)),
  charges AS (SELECT c.id, c.amount FROM pay.fee_charges c WHERE c.id IN (SELECT fee_charge_id FROM about)),
  keys AS (SELECT DISTINCT a.key, a.fee_refund_id AS full_id, CASE WHEN a.fee_refund_id IS NOT NULL THEN (SELECT f.amount FROM booking.fee_refunds f WHERE f.id = a.fee_refund_id) WHEN a.part_refund_id IS NOT NULL THEN (SELECT p.amount FROM booking.fee_part_refunds p WHERE p.id = a.part_refund_id)
      ELSE (SELECT r.amount FROM pay.fee_refund_sends r WHERE r.id = a.debt_id) END AS amount FROM about a),
  sends AS (SELECT s.id, s.fee_charge_id, pay.owed_as(s) AS key, s.reason, s.fee_refund_id, CASE WHEN s.id = ANY (p_sends) THEN greatest(s.amount, pay.gone_out(s)) ELSE pay.gone_out(s) END AS amount FROM pay.fee_refund_sends s
      WHERE s.fee_charge_id IN (SELECT id FROM charges) OR s.fee_charge_id IN (SELECT x.fee_charge_id FROM pay.fee_refund_sends x JOIN keys k ON k.full_id = x.fee_refund_id))
  SELECT greatest(0, max(x.over))::bigint FROM (
    SELECT (SELECT coalesce(sum(s.amount), 0) FROM sends s WHERE s.fee_charge_id = c.id) - c.amount
           + CASE WHEN (SELECT count(*) FROM pay.fee_charges o WHERE o.link_id = (SELECT q.link_id FROM pay.fee_charges q WHERE q.id = c.id)) = 1 THEN (SELECT coalesce(sum(abs(t.gross_amount)), 0) FROM pay.not_ours(c.id) t) ELSE 0 END
           + (SELECT coalesce(sum(l.amount - l.covered), 0) FROM pay.late_refunds l WHERE l.fee_charge_id = c.id AND l.done_at IS NULL) AS over FROM charges c
    UNION ALL
    /* นอกกติกาที่ยังไม่ได้รวม นับในการคืนเต็มของเงินก้อนเดียวกัน */
    SELECT (SELECT coalesce(sum(s.amount), 0) FROM sends s WHERE s.key = k.key OR (k.full_id IS NOT NULL AND s.reason = 'off_rule' AND s.fee_refund_id IS NULL)) - k.amount FROM keys k WHERE k.amount IS NOT NULL) x $$;
COMMENT ON FUNCTION pay.over_by(uuid[], uuid[]) IS 'ถ้ารายการเหล่านี้ออก เงินก้อนนั้นหรือหนี้เรื่องนั้นจะเกินเท่าไร (0170)';

/* หยุดรายการที่ออกแล้วจะเกิน ทีละรายการตามลำดับ → ที่เพิ่งหยุด · ผู้เรียกล็อกด้วย pay.lock_money ก่อน */
CREATE FUNCTION pay.stop_over(p_charges uuid[]) RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_fit uuid[] := '{}'; v_stopped uuid[] := '{}'; v_over bigint; v_ref text;
BEGIN
  FOR s IN SELECT x.* FROM pay.fee_refund_sends x WHERE x.fee_charge_id = ANY (p_charges) AND x.status IN ('planned', 'needs_approval', 'ready', 'manual') AND coalesce(x.stop_reason, 'cannot') IN ('over_days', 'cannot', 'failed_three') AND x.needs_people IS DISTINCT FROM 'close' ORDER BY x.id LOOP
    v_over := pay.over_by(v_fit || s.id, v_fit || s.id);
    IF v_over = 0 THEN v_fit := v_fit || s.id; CONTINUE; END IF;
    v_ref := (SELECT b.ref_no FROM booking.bookings b WHERE b.id = s.booking_id);
    UPDATE pay.fee_refund_sends SET stop_reason = 'mismatch', last_error = 'over_paid_in' WHERE id = s.id;
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_mismatch', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('amount', s.amount, 'over', v_over, 'booking', v_ref)), 'ถ้าคืนรายการนี้ จะเกินเงินที่เข้ามาหรือเกินที่ต้องคืน ระบบหยุดไว้ ต้องให้คนตรวจ', 'worker:payments');
    PERFORM pay.alert('refund', 'mismatch', s.id || '|mismatch', s.amount, v_ref);
    v_stopped := v_stopped || s.id;
  END LOOP;
  RETURN v_stopped;
END $$;
COMMENT ON FUNCTION pay.stop_over(uuid[]) IS 'หยุดการคืนที่ออกแล้วจะเกินเงินที่เข้ามาหรือเกินที่ต้องคืน (0170)';

/* ที่หยุดเพราะเกินและพอแล้ว: รอต่อเหมือนเดิม · ทางที่เงินออกตรวจซ้ำเสมอ · ผู้เรียกล็อกก่อน */
CREATE FUNCTION pay.release_over(p_charges uuid[]) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_fit uuid[]; n int := 0;
BEGIN
  v_fit := ARRAY(SELECT x.id FROM pay.fee_refund_sends x WHERE x.fee_charge_id = ANY (p_charges) AND x.status IN ('planned', 'needs_approval', 'ready', 'manual') AND coalesce(x.stop_reason, 'cannot') IN ('over_days', 'cannot', 'failed_three') AND x.needs_people IS DISTINCT FROM 'close');
  FOR s IN SELECT x.* FROM pay.fee_refund_sends x WHERE x.fee_charge_id = ANY (p_charges) AND x.status IN ('planned', 'needs_approval', 'ready', 'manual') AND x.stop_reason = 'mismatch' AND x.last_error = 'over_paid_in' ORDER BY x.id LOOP
    IF pay.over_by(v_fit || s.id, v_fit || s.id) = 0 THEN
      UPDATE pay.fee_refund_sends SET stop_reason = pay.by_hand_why(s), last_error = NULL, lease_until = NULL WHERE id = s.id; v_fit := v_fit || s.id; n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.release_over(uuid[]) IS 'ปล่อยการคืนที่เคยหยุดเพราะเกิน เมื่อไม่เกินแล้ว (0170)';
/* ก่อนให้เลขบัญชี: เรียกจากงานเบื้องหลังหลังถามผู้ให้บริการ (server/pay/refunds.js) → หยุดกี่รายการ */
CREATE FUNCTION pay.keep_within(p_send uuid) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pay.lock_money(ARRAY[p_send]);
  PERFORM pay.release_over(ARRAY(SELECT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = p_send));
  RETURN cardinality(pay.stop_over(ARRAY(SELECT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = p_send)));
END $$;
COMMENT ON FUNCTION pay.keep_within(uuid) IS 'หยุดการคืนของเงินก้อนนี้ที่ออกแล้วจะเกิน และปล่อยที่ไม่เกินแล้ว (0170)';

-- ---------- 2) สำเร็จภายหลัง และส่วนที่คืนไปแล้ว ----------
/* รายการนี้แยกได้ไหม: ไม่เคยส่ง ทุกครั้งที่ส่งถูกปฏิเสธชัดเจน หรือไม่รู้ผลจนครบ 11 ชั่วโมง (ผู้เรียกถามผู้ให้บริการแล้วไม่พบ: server/pay/refunds.js) */
CREATE FUNCTION pay.may_split(s pay.fee_refund_sends) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT s.status IN ('planned', 'needs_approval', 'ready', 'manual', 'unknown') AND s.provider_refund_id IS NULL AND (s.first_sent_at IS NULL OR NOT s.doubt OR s.first_sent_at <= clock_timestamp() - interval '11 hours') $$;
COMMENT ON FUNCTION pay.may_split(pay.fee_refund_sends) IS 'จดส่วนที่คืนไปแล้วของรายการนี้แยกจากส่วนที่เหลือได้ไหม (0170)';
/* จบรายการที่ถูกแทน: ที่เคยส่งแล้วจบเป็นไม่ผ่าน */
CREATE FUNCTION pay.end_replaced(s pay.fee_refund_sends) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF s.status = 'unknown' THEN UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told', stop_reason = NULL WHERE id = s.id;
  ELSE UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id; END IF;
END $$;
COMMENT ON FUNCTION pay.end_replaced(pay.fee_refund_sends) IS 'จบรายการที่ถูกแยกหรือถูกแทน (0170)';

/* การคืนเต็มที่นับยอดของครั้งนอกกติกาที่ไม่ผ่านไว้แล้ว: คนละหนี้ ไม่ว่าแถวนั้นย้ายมาแล้วหรือยัง */
CREATE OR REPLACE FUNCTION pay.within_full(x pay.fee_refund_sends, s pay.fee_refund_sends) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT x.reason = 'off_rule' AND x.status = 'failed' AND s.reason <> 'off_rule' AND s.fee_refund_id IS NOT NULL AND x.debt_id <> s.debt_id AND x.fee_charge_id = s.fee_charge_id AND coalesce(x.fee_refund_id, s.fee_refund_id) = s.fee_refund_id $$;

/* ที่ยังไม่ผูกกับการโอนไหน และทำให้การโอนรายการนี้เกิน */
CREATE OR REPLACE FUNCTION pay.late_for(p_send uuid) RETURNS SETOF pay.late_refunds LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT l.* FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.fee_charge_id = s.fee_charge_id AND x.status = 'failed' JOIN pay.late_refunds l ON l.send_id = x.id
   WHERE s.id = p_send AND l.transfer_id IS NULL AND l.done_at IS NULL AND l.covered < l.amount AND pay.over_by('{}', ARRAY[s.id]) > 0
  UNION ALL SELECT l.* FROM pay.fee_refund_sends s JOIN pay.late_refunds l ON l.fee_charge_id = s.fee_charge_id WHERE s.id = p_send AND l.transfer_id IS NULL AND l.done_at IS NULL AND l.covered < l.amount AND pay.over_by('{}', ARRAY[s.id]) > 0 $$;
COMMENT ON FUNCTION pay.late_for(uuid) IS 'การคืนที่สำเร็จภายหลัง ยังไม่ผูกกับการโอน และทำให้รายการนี้ที่โอนไปแล้วเกิน (0168, 0170)';
/* → twice = ขึ้นเป็นเรื่องของการโอนแล้ว · Null = ไม่มีการโอนที่เกิน */
CREATE OR REPLACE FUNCTION pay.late_heard(s pay.fee_refund_sends, p_refund text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t record; l pay.late_refunds; v_ref text := (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id);
BEGIN
  SELECT * INTO l FROM pay.late_refunds WHERE send_id = s.id;
  IF l.transfer_id IS NULL THEN
    SELECT h.id INTO t FROM pay.hand_transfers h JOIN pay.fee_refund_sends n ON n.id = h.send_id AND n.status = 'transferred' WHERE n.fee_charge_id = s.fee_charge_id AND h.status = 'done' AND NOT h.extra AND h.bounced_at IS NULL AND pay.over_by('{}', ARRAY[n.id]) > 0
     ORDER BY n.id IN (SELECT y.id FROM pay.stand_ins(s.id) y) DESC, pay.owed_as(n) = pay.owed_as(s) OR pay.within_full(s, n) DESC, h.id DESC LIMIT 1;
    IF t.id IS NULL THEN RETURN NULL; END IF;
    UPDATE pay.late_refunds SET transfer_id = t.id WHERE id = l.id;
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_twice', 'pay.hand_transfers', t.id::text, 'risky', jsonb_build_object('amount', l.amount - l.covered, 'refund', p_refund, 'booking', v_ref), 'ผู้ให้บริการแจ้งว่าคืนสำเร็จ ทั้งที่ทีมงานโอนคืนไปแล้ว ลูกค้าอาจได้เกินเท่ายอดนี้ ต้องให้คนตรวจ', 'worker:payments');
    PERFORM pay.alert('refund', 'refund_twice', t.id || '|refund_twice|' || s.id, l.amount - l.covered, v_ref);
  END IF;
  RETURN 'twice';
END $$;
COMMENT ON FUNCTION pay.late_heard(pay.fee_refund_sends, text) IS 'การคืนที่จดว่าไม่ผ่านแล้วสำเร็จภายหลัง: ขึ้นเป็นเรื่องได้เกินของการโอน (0168, 0170)';

/* เลขที่คนใส่เป็นของครั้งที่เราจดว่าไม่ผ่าน และครั้งนั้นไม่ได้แทนรายการนี้พอดี: จดเป็นส่วนที่คืนแล้วของรายการที่หยุดอยู่เท่าที่รายการนั้นรับได้ → found · part แล้ว p_left คือส่วนที่เหลือ · p_over = ลูกค้าได้เกินเท่าไร */
CREATE FUNCTION pay.late_found(p_check uuid, OUT outcome text, OUT p_back bigint, OUT p_left uuid, OUT p_over bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks; s pay.fee_refund_sends; x pay.fee_refund_sends; l pay.late_refunds; v_open boolean; v_done uuid; v_ref text;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check AND status = 'waiting';
  s := pay.hold_send(k.send_id);
  IF k.number IS NULL OR s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual', 'unknown') OR s.stop_reason IS DISTINCT FROM 'mismatch' OR s.needs_people IS NOT DISTINCT FROM 'close' THEN outcome := 'changed'; RETURN; END IF;
  SELECT y.* INTO x FROM pay.fee_refund_sends y WHERE y.provider = s.provider AND y.mode = s.mode AND y.fee_charge_id = s.fee_charge_id AND y.provider_refund_id = k.number AND y.status = 'failed';
  SELECT * INTO l FROM pay.late_refunds y WHERE y.send_id = x.id OR (x.id IS NULL AND y.fee_charge_id = s.fee_charge_id AND y.refund_id = k.number);
  IF l.id IS NULL OR NOT pay.may_split(s) THEN outcome := 'amount'; RETURN; END IF;
  /* จดครบแล้ว กำลังตามเงินคืนจากลูกค้า หรือหนี้เรื่องของเลขนั้นยังมีรายการรออยู่เอง */
  IF l.done_at IS NOT NULL OR l.transfer_id IS NOT NULL OR l.covered >= l.amount OR (x.id IS NOT NULL AND pay.owed_as(x) <> pay.owed_as(s) AND NOT coalesce(pay.within_full(x, s), false)
      AND EXISTS (SELECT 1 FROM pay.fee_refund_sends y WHERE y.fee_charge_id = s.fee_charge_id AND pay.owed_as(y) = pay.owed_as(x) AND y.status IN ('planned', 'needs_approval', 'ready', 'manual') AND coalesce(y.stop_reason, '') NOT IN ('closed', 'never_came'))) THEN outcome := 'used'; RETURN; END IF;
  p_back := least(l.amount - l.covered, s.amount); p_over := l.amount - l.covered - p_back;
  v_open := pay.dispute_open(s.fee_charge_id, s.disputes_ok); v_ref := (SELECT b.ref_no FROM booking.bookings b WHERE b.id = s.booking_id);
  PERFORM pay.end_replaced(s);
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, split_of, reason, amount, needs_people, disputes_ok)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, CASE WHEN p_back = s.amount THEN s.id END, CASE WHEN p_back < s.amount THEN s.id END, s.reason, p_back, coalesce(s.needs_people, 'split'), coalesce(s.disputes_ok, '{}')) RETURNING id INTO v_done;
  UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, authorised_via = 'outside', authorised_at = clock_timestamp() WHERE id = v_done;
  UPDATE pay.late_refunds SET covered = covered + p_back WHERE id = l.id;
  IF p_back < s.amount THEN
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, split_of, reason, amount, needs_people, disputes_ok, stop_reason, cannot_at, cannot_by)
    VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount - p_back, coalesce(s.needs_people, 'split'), s.disputes_ok, CASE WHEN v_open THEN 'disputed' END, s.cannot_at, s.cannot_by) RETURNING id INTO p_left;
    IF s.status = 'manual' THEN UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = CASE WHEN v_open THEN 'disputed' WHEN s.cannot_at IS NOT NULL THEN 'cannot' ELSE 'over_days' END WHERE id = p_left;
    ELSIF NOT v_open THEN UPDATE pay.fee_refund_sends SET status = 'needs_approval', queued_at = clock_timestamp() WHERE id = p_left; END IF;
    INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES (k.created_by, 'payment.refund_split', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_build_object('amount', s.amount, 'back', p_back, 'left', s.amount - p_back, 'refund', k.number, 'booking', v_ref), k.reason, 'worker:payments');
  END IF;
  IF p_over > 0 THEN
    INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES (k.created_by, 'payment.refund_twice', 'pay.fee_refund_sends', coalesce(x.id, s.id)::text, 'risky', jsonb_build_object('amount', p_over, 'refund', k.number, 'booking', v_ref), 'ผู้ให้บริการคืนไปแล้วมากกว่าที่เหลือต้องคืน ลูกค้าได้เกินเท่ายอดนี้ ต้องให้คนตรวจ', 'worker:payments');
    PERFORM pay.alert('refund', 'refund_twice', l.id || '|refund_twice|' || p_over, p_over, v_ref);
  END IF;
  PERFORM pay.stop_over(ARRAY[s.fee_charge_id]); PERFORM pay.release_over(ARRAY[s.fee_charge_id]);
  outcome := CASE WHEN p_left IS NULL THEN 'found' ELSE 'part' END;
END $$;
COMMENT ON FUNCTION pay.late_found(uuid) IS 'เลขที่คนใส่เป็นของครั้งที่จดว่าไม่ผ่าน: จดเป็นส่วนที่คืนแล้วของรายการที่หยุดอยู่ (0170)';

/* เลขของการคืนที่คนทำเองที่ผู้ให้บริการ: มากกว่ารายการที่รอ หรือยังมีส่วนที่ไม่ได้จดเป็นของรายการไหน → เหมือน pay.late_found · Null = ไม่ใช่แบบนั้น */
CREATE FUNCTION pay.hand_found(p_check uuid, p_amount bigint, OUT outcome text, OUT p_back bigint, OUT p_left uuid, OUT p_over bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks; s pay.fee_refund_sends;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check AND status = 'waiting';
  s := pay.hold_send(k.send_id);
  IF NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.fee_charge_id = s.fee_charge_id AND l.refund_id = k.number) THEN
    IF k.number IS NULL OR s.stop_reason IS DISTINCT FROM 'mismatch' OR s.needs_people IS NOT DISTINCT FROM 'close' OR NOT pay.may_split(s) OR p_amount IS NULL OR p_amount <= s.amount
       OR EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = s.provider AND o.mode = s.mode AND o.provider_refund_id = k.number) THEN RETURN; END IF;
    INSERT INTO pay.late_refunds (fee_charge_id, refund_id, amount) VALUES (s.fee_charge_id, k.number, p_amount);
  END IF;
  SELECT f.outcome, f.p_back, f.p_left, f.p_over INTO outcome, p_back, p_left, p_over FROM pay.late_found(p_check) f;
END $$;
COMMENT ON FUNCTION pay.hand_found(uuid, bigint) IS 'คนคืนเองที่ผู้ให้บริการมากกว่ารายการที่รอ: ปิดรายการนั้น และจำส่วนที่เกินไว้ (0170)';

CREATE OR REPLACE FUNCTION pay.close_refunded() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record; n int := 0;
BEGIN
  FOR x IN SELECT d.send_id, d.about FROM pay.book_diffs d JOIN pay.fee_refund_sends s ON s.id = d.send_id AND s.status = 'failed' WHERE d.kind = 'state' AND d.type = 'REFUND' AND d.resolved_at IS NULL AND abs(d.theirs) = s.amount
      AND (NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.send_id = s.id) OR EXISTS (SELECT 1 FROM pay.stand_ins(s.id) m WHERE m.status = 'manual')) ORDER BY d.send_id LIMIT 50 LOOP
    IF pay.refunded_after_all(x.send_id, x.about, 'SUCCEEDED') = 'closed' THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION pay.twice_done(p_transfer uuid, p_amount bigint, p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t pay.hand_transfers; v_whole boolean; v_open bigint;
BEGIN
  PERFORM pay.deciding(p_reason);
  PERFORM pay.lock_money(ARRAY(SELECT x.send_id FROM pay.hand_transfers x WHERE x.id = p_transfer));
  SELECT * INTO t FROM pay.hand_transfers WHERE id = p_transfer FOR UPDATE;
  v_whole := coalesce(t.twice_at IS NOT NULL AND t.twice_done_at IS NULL, false);
  v_open := (SELECT coalesce(sum(l.amount - l.covered), 0) FROM pay.late_refunds l WHERE l.transfer_id = p_transfer AND l.done_at IS NULL) + CASE WHEN v_whole THEN t.amount ELSE 0 END;
  IF v_open = 0 THEN PERFORM pay.no('not_waiting'); END IF;
  IF p_amount IS DISTINCT FROM v_open THEN PERFORM pay.no('items_changed'); END IF;
  UPDATE pay.late_refunds SET done_at = clock_timestamp(), done_by = app.user_id(), done_reason = trim(p_reason) WHERE transfer_id = p_transfer AND done_at IS NULL;
  UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = p_transfer AND v_whole;
  PERFORM pay.decided(t.send_id, 'twice_done', p_reason, jsonb_build_object('amount', v_open));
  PERFORM pay.release_over(ARRAY(SELECT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = t.send_id));   -- ลูกค้าคืนส่วนเกินแล้ว: รายการที่หยุดเพราะเกินไปต่อได้
END $$;

REVOKE ALL ON FUNCTION pay.owed_as(pay.fee_refund_sends), pay.gone_out(pay.fee_refund_sends), pay.over_by(uuid[], uuid[]), pay.stop_over(uuid[]), pay.release_over(uuid[]), pay.keep_within(uuid), pay.late_found(uuid), pay.hand_found(uuid, bigint), pay.not_ours(uuid), pay.books_since(uuid, timestamptz), pay.may_split(pay.fee_refund_sends), pay.end_replaced(pay.fee_refund_sends) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.keep_within(uuid), pay.late_found(uuid), pay.hand_found(uuid, bigint) TO chounngang_worker;

-- ---------- 3) ทุกทางที่เงินออก ----------
/* แก้บนฉบับที่ใช้อยู่ ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* ส่งผ่านผู้ให้บริการ */
    (1, 'pay.begin_refund(uuid)', $a$  IF s.status <> 'sending' AND pay.too_old(c.paid_at) THEN$a$, $a$  IF pay.over_by(ARRAY[p_send], ARRAY[p_send]) > 0 THEN   -- เกินเงินที่เข้ามาหรือเกินที่ต้องคืน: ไม่ส่ง · ส่งไปแล้วและยังไม่รู้ผล: ไม่ส่งซ้ำ ถามหาอย่างเดียว
    IF s.status = 'sending' THEN step := 'waiting'; RETURN; END IF;
    PERFORM pay.stop_over(ARRAY[c.id]);
    IF (SELECT x.stop_reason IS NOT NULL FROM pay.fee_refund_sends x WHERE x.id = p_send) THEN step := 'held'; RETURN; END IF;
  END IF;
  IF s.status <> 'sending' AND pay.too_old(c.paid_at) THEN$a$),
    /* ให้เลขบัญชี */
    (2, 'pay.open_payout_account(uuid, boolean)', $a$v_ref text; v_who text;$a$, $a$v_ref text; v_who text; v_list uuid[]; v_stopped uuid[];$a$),
    (3, 'pay.open_payout_account(uuid, boolean)', $a$  IF pay.to_ask(a.booking_id) <> '{}' THEN RETURN jsonb_build_object('ask', to_jsonb(pay.to_ask(a.booking_id))); END IF;
$a$, $a$  IF pay.to_ask(a.booking_id) <> '{}' THEN RETURN jsonb_build_object('ask', to_jsonb(pay.to_ask(a.booking_id))); END IF;
  /* ทุกรายการที่จะโอนพร้อมกัน · หยุดรายการไหน บอกก่อน ยังไม่ให้เลข */
  v_list := ARRAY(SELECT s.id FROM pay.payout_sends(a.booking_id) s WHERE pay.hand_state(s.id) = 'transfer');
  v_stopped := ARRAY(SELECT x FROM unnest(pay.stop_over(ARRAY(SELECT DISTINCT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = ANY (v_list)))) x WHERE x = ANY (v_list));
  IF v_stopped <> '{}' THEN RETURN jsonb_build_object('stopped', (SELECT jsonb_agg(jsonb_build_object('send', s.id, 'amount', s.amount, 'why', 'over') ORDER BY s.id) FROM pay.fee_refund_sends s WHERE s.id = ANY (v_stopped))); END IF;
$a$),
    /* จดทุกครั้งที่กลับสำเร็จ */
    (4, 'pay.refunded_after_all(uuid, text, text)', $a$  SELECT * INTO m FROM pay.stand_ins(s.id) x$a$, $a$  IF p_status = 'SUCCEEDED' THEN
    IF EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.send_id = s.id AND (l.done_at IS NOT NULL OR l.covered >= l.amount)) THEN RETURN 'told'; END IF;   -- จดเป็นของรายการอื่นครบแล้ว หรือคนปิดเรื่องแล้ว
    UPDATE pay.fee_refund_sends SET provider_refund_id = p_refund WHERE id = s.id AND provider_refund_id IS NULL AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.provider = s.provider AND o.mode = s.mode AND o.provider_refund_id = p_refund);
    INSERT INTO pay.late_refunds (send_id, refund_id, amount) VALUES (s.id, p_refund, s.amount) ON CONFLICT (send_id) DO NOTHING;
  END IF;
  SELECT * INTO m FROM pay.stand_ins(s.id) x$a$),
    (5, 'pay.refunded_after_all(uuid, text, text)', $a$  IF m.id IS NULL THEN RETURN CASE WHEN p_status = 'SUCCEEDED' THEN pay.late_heard(s, p_refund) END; END IF;$a$, $a$  IF p_status = 'SUCCEEDED' AND (m.id IS NULL OR m.status = 'transferred') THEN PERFORM pay.stop_over(ARRAY[s.fee_charge_id]); RETURN pay.late_heard(s, p_refund); END IF;
  IF m.id IS NULL THEN RETURN NULL; END IF;$a$),
    (6, 'pay.refunded_after_all(uuid, text, text)', $a$    RETURN 'twice';
  END IF;
  IF p_status = 'SUCCEEDED' AND m.status = 'manual' THEN$a$, $a$    IF p_status = 'SUCCEEDED' THEN PERFORM pay.stop_over(ARRAY[s.fee_charge_id]); END IF;
    RETURN 'twice';
  END IF;
  IF p_status = 'SUCCEEDED' AND m.status = 'manual' THEN$a$),
    (7, 'pay.refunded_after_all(uuid, text, text)', $a$    RETURN 'closed';$a$, $a$    PERFORM pay.stop_over(ARRAY[s.fee_charge_id]); PERFORM pay.release_over(ARRAY[s.fee_charge_id]);
    RETURN 'closed';$a$),
    /* บันทึกว่าโอนแล้ว */
    (8, 'pay.transfer_why(uuid, uuid)', $a$OR EXISTS (SELECT 1 FROM pay.late_for(s.id)))$a$, $a$OR (s.status = 'manual' AND pay.over_by(ARRAY[s.id], ARRAY[s.id]) > 0))$a$),
    (9, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$v_late := (SELECT coalesce(sum(l.amount), 0) FROM$a$, $a$v_late := (SELECT coalesce(sum(l.amount - l.covered), 0) FROM$a$),
    (10, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$(v_late = 0 OR v_refund IS NOT NULL OR 'refunded' = ANY (pay.books_say(x.send)))$a$, $a$('refunded' = ANY (pay.books_say(x.send)) OR (v_late = 0 AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends y WHERE y.id = v_for AND y.last_error = 'over_paid_in')))$a$),
    (11, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$  RETURN jsonb_build_object('id', v_first);$a$, $a$  PERFORM pay.stop_over(ARRAY(SELECT DISTINCT s.fee_charge_id FROM pay.fee_refund_sends s WHERE s.id = ANY (v_sends)));
  RETURN jsonb_build_object('id', v_first);$a$),
    /* เด้งกลับ หรือตอบแล้วว่าไม่ได้โอน */
    (12, 'pay.transfer_failed(uuid, uuid, uuid, jsonb, text)', $a$      IF FOUND AND e.id IS NULL THEN UPDATE pay.fee_refund_sends SET stop_reason = 'mismatch' WHERE id = t.send_id; END IF;
$a$, $a$      IF e.id IS NULL THEN PERFORM pay.refunded_after_all(l.send_id, l.refund_id, 'SUCCEEDED') FROM pay.late_refunds l WHERE l.transfer_id IS NULL AND l.done_at IS NULL AND l.covered < l.amount AND l.send_id IN (SELECT y.id FROM pay.stand_ins(t.send_id) y WHERE y.status = 'failed'); END IF;
$a$),
    (13, 'pay.transfer_failed(uuid, uuid, uuid, jsonb, text)', $a$    PERFORM pay.settle_account(p_account);
$a$, $a$    PERFORM pay.settle_account(p_account);
    PERFORM pay.stop_over(ARRAY[s.fee_charge_id]); PERFORM pay.release_over(ARRAY(SELECT DISTINCT y.fee_charge_id FROM pay.hand_transfers h JOIN pay.fee_refund_sends y ON y.id = h.send_id WHERE h.batch_id = p_transfer));
$a$),
    (14, 'pay.end_openings(uuid, uuid[], text, jsonb, text)', $a$  PERFORM pay.settle_account(p_account);
$a$, $a$  PERFORM pay.settle_account(p_account);
  PERFORM pay.release_over(ARRAY(SELECT DISTINCT s.fee_charge_id FROM pay.hand_openings o JOIN pay.fee_refund_sends s ON s.id = o.send_id WHERE o.id = ANY (v_ids)));
$a$),
    /* เลขเดียวกันอยู่ได้หลายส่วน */
    (15, 'pay.refund_found(uuid)', $a$AND provider_refund_id = k.number AND id <> s.id;$a$, $a$AND provider_refund_id = k.number AND id <> s.id ORDER BY status = 'failed' LIMIT 1;$a$),
    (16, 'pay.refund_part_found(uuid, bigint)', $a$AND x.provider_refund_id = k.number;$a$, $a$AND x.provider_refund_id = k.number ORDER BY x.status = 'failed' LIMIT 1;$a$),
    /* ส่วนที่คืนไปแล้วของรายการที่เคยส่ง */
    (17, 'pay.refund_part_found(uuid, bigint)', $a$s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual') OR$a$, $a$s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual', 'unknown') OR$a$),
    (18, 'pay.refund_part_found(uuid, bigint)', $a$IF s.first_sent_at IS NOT NULL OR p_amount IS NULL$a$, $a$IF NOT pay.may_split(s) OR p_amount IS NULL$a$),
    (19, 'pay.refund_part_found(uuid, bigint)', $a$  UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id;$a$, $a$  PERFORM pay.end_replaced(s);$a$),
    (20, 'pay.refund_rules()', $a$IF r.status IS DISTINCT FROM 'cancelled' OR r.first_sent_at IS NOT NULL OR (r.fee_charge_id$a$, $a$IF NOT coalesce(r.status = 'cancelled' AND r.first_sent_at IS NULL OR r.status = 'failed' AND r.fail_reason = 'told', false) OR (r.fee_charge_id$a$),
    /* คำตอบที่เก่ากว่าเรื่องที่รอบเทียบยอดพบ */
    (21, 'pay.to_ask(uuid)', $a$AND k.checked_at > clock_timestamp() - interval '10 minutes')$a$, $a$AND k.checked_at > clock_timestamp() - interval '10 minutes' AND NOT pay.books_since(s.fee_charge_id, k.checked_at))$a$),
    /* ลูกค้าโต้แย้งอยู่: ให้คนตัดสินได้ */
    (22, 'pay.refund_too_old(uuid)', $a$SET status = 'manual', stop_reason = 'over_days' WHERE$a$, $a$SET status = 'manual', stop_reason = CASE WHEN pay.dispute_open(s.fee_charge_id, s.disputes_ok) THEN 'disputed' ELSE 'over_days' END WHERE$a$),
    (23, 'pay.refunded_after_all(uuid, text, text)', $a$      IF m.stop_reason = 'mismatch' AND s.provider_refund_id = p_refund THEN UPDATE pay.fee_refund_sends SET stop_reason = CASE WHEN m.cannot_at IS NULL THEN 'over_days' ELSE 'cannot' END WHERE$a$, $a$      IF m.stop_reason = 'mismatch' AND s.provider_refund_id = p_refund THEN UPDATE pay.fee_refund_sends SET stop_reason = pay.by_hand_why(m) WHERE$a$),
    (24, 'pay.refunded_after_all(uuid, text, text)', $a$SET stop_reason = CASE WHEN m.cannot_at IS NULL THEN 'over_days' ELSE 'cannot' END WHERE$a$, $a$SET stop_reason = pay.by_hand_why(m) WHERE$a$),
    (25, 'pay.replace_send(pay.fee_refund_sends, text, text, text[])', $a$  v_id uuid;$a$, $a$  v_id uuid; v_stop boolean := p_need NOT IN ('close', 'dispute') AND pay.dispute_open(s.fee_charge_id, coalesce(p_disputes_ok, s.disputes_ok));$a$),
    (26, 'pay.replace_send(pay.fee_refund_sends, text, text, text[])', $a$reason, amount, needs_people, disputes_ok)$a$, $a$reason, amount, needs_people, stop_reason, disputes_ok)$a$),
    (27, 'pay.replace_send(pay.fee_refund_sends, text, text, text[])', $a$s.amount, p_need, CASE$a$, $a$s.amount, p_need, CASE WHEN v_stop THEN 'disputed' END, CASE$a$),
    (28, 'pay.replace_send(pay.fee_refund_sends, text, text, text[])', $a$  PERFORM pay.queue_for_people(v_id, p_reason);$a$, $a$  IF NOT v_stop THEN PERFORM pay.queue_for_people(v_id, p_reason); END IF;$a$),
    /* เลขในรอบเทียบยอด */
    (29, 'pay.link_books(uuid)', $a$AND s.provider_refund_id = t.transaction_id;$a$, $a$AND s.id = (SELECT y.id FROM pay.fee_refund_sends y WHERE y.provider = t.provider AND y.mode = t.mode AND y.provider_refund_id = t.transaction_id ORDER BY y.amount = abs(t.gross_amount) DESC, y.status = 'failed', y.id LIMIT 1);$a$),
    (30, 'pay.match_books(uuid, uuid[])', $a$AND t.send_status IN ('failed', 'cancelled')$a$, $a$AND t.send_status IN ('failed', 'cancelled') AND NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.send_id = t.send_id AND l.covered >= l.amount)$a$),
    (31, 'pay.match_books(uuid, uuid[])', $a$WHERE t.type IN ('REFUND', 'VOID') AND t.sent <> abs(t.gross_amount)$a$, $a$WHERE t.type IN ('REFUND', 'VOID') AND t.sent <> abs(t.gross_amount) AND NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.refund_id = t.transaction_id)$a$),
    (32, 'pay.books_say(uuid)', $a$AND t.reference_id = c.link_id AND$a$, $a$AND t.reference_id = c.link_id AND NOT EXISTS (SELECT 1 FROM pay.late_refunds l WHERE l.refund_id = t.transaction_id) AND$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
