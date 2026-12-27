-- 0172 ส่วนที่ลูกค้าได้เกินขึ้นในรายการเดียวกัน ไม่ว่ามาจากการโอนของเราหรือไม่ (KickRent รอบ 2 · สเปกข้อ 3.15)
--   ขึ้นใน "ลูกค้าอาจได้เงินสองทาง" ด้วย: ที่คนคืนเองที่ผู้ให้บริการเกินรายการที่รอ (0170) เสมอ · ที่ของเรากลับสำเร็จ เมื่อหนี้เรื่องนั้นหรือเงินก้อนนั้นเกินจริง
--   ปิดด้วยยอดที่เห็นเหมือนกัน (pay.twice_done) · จดเป็นส่วนของรายการอื่นครบแล้ว = หายจากรายการเอง
--   ลำดับการล็อก: 0126

BEGIN;

ALTER TABLE pay.late_refunds DROP CONSTRAINT late_refunds_done, ADD CONSTRAINT late_refunds_done CHECK ((done_at IS NULL) = (done_reason IS NULL));

/* ส่วนที่เกินและไม่ได้มาจากการโอนของเรา ยังไม่ปิด */
CREATE FUNCTION pay.beyond(l pay.late_refunds) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT l.transfer_id IS NULL AND l.done_at IS NULL AND l.covered < l.amount AND (l.fee_charge_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM pay.fee_refund_sends s WHERE s.id = l.send_id AND s.status = 'failed' AND pay.over_by('{}', ARRAY[s.id]) > 0)) $$;
COMMENT ON FUNCTION pay.beyond(pay.late_refunds) IS 'ส่วนนี้ทำให้ลูกค้าได้เกิน ไม่ได้มาจากการโอนของเรา และยังไม่ปิด (0172)';

/* เรื่องได้เกินที่ยังไม่ปิดทั้งหมด · transfer_id Null = ไม่ได้มาจากการโอนของเรา */
CREATE FUNCTION pay.twice_open() RETURNS TABLE (id uuid, transfer_id uuid, amount bigint, transferred bigint, booking_id uuid, transferred_at timestamptz, refund_id text, heard_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.id, t.id, (CASE WHEN x.whole THEN t.amount ELSE 0 END + coalesce(l.amount, 0))::bigint, t.amount, s.booking_id, t.transferred_at, coalesce(CASE WHEN x.whole THEN t.twice_refund END, l.refunds[1]), least(CASE WHEN x.whole THEN t.twice_at END, l.at)
    FROM pay.hand_transfers t CROSS JOIN LATERAL (SELECT t.twice_at IS NOT NULL AND t.twice_done_at IS NULL AS whole) x
      CROSS JOIN LATERAL (SELECT sum(r.amount - r.covered) AS amount, min(r.created_at) AS at, array_agg(r.refund_id ORDER BY r.created_at, r.id) AS refunds FROM pay.late_refunds r WHERE r.transfer_id = t.id AND r.done_at IS NULL) l JOIN pay.fee_refund_sends s ON s.id = t.send_id
   WHERE x.whole OR l.amount IS NOT NULL
  UNION ALL
  SELECT l.id, NULL, l.amount - l.covered, NULL, coalesce(s.booking_id, k.booking_id), NULL, l.refund_id, l.created_at
    FROM pay.late_refunds l LEFT JOIN pay.fee_refund_sends s ON s.id = l.send_id LEFT JOIN pay.fee_charges c ON c.id = l.fee_charge_id LEFT JOIN pay.fee_links k ON k.id = c.link_id
   WHERE l.transfer_id IS NULL AND l.done_at IS NULL AND l.covered < l.amount AND pay.beyond(l) $$;
COMMENT ON FUNCTION pay.twice_open() IS 'ลูกค้าได้เกินเท่าไรและยังไม่ปิด จากทุกทาง (0172)';

DROP FUNCTION pay.twice_done(uuid, bigint, text);
/* p_id = การโอน หรือแถวของ pay.late_refunds ที่ไม่ผูกกับการโอน · p_amount = ยอดที่เห็น ไม่ตรง = ไม่ปิดอะไรเลย (0168) */
CREATE FUNCTION pay.twice_done(p_id uuid, p_amount bigint, p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t pay.hand_transfers; l pay.late_refunds; v_charge uuid; v_send uuid; v_whole boolean; v_open bigint;
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT s.fee_charge_id INTO v_charge FROM pay.fee_refund_sends s WHERE s.id = coalesce((SELECT x.send_id FROM pay.hand_transfers x WHERE x.id = p_id), (SELECT y.send_id FROM pay.late_refunds y WHERE y.id = p_id));
  v_charge := coalesce(v_charge, (SELECT y.fee_charge_id FROM pay.late_refunds y WHERE y.id = p_id));
  PERFORM pay.lock_money('{}', '{}', array_remove(ARRAY[v_charge], NULL));   -- ล็อกเดียวกับที่จดยอดใหม่
  SELECT * INTO t FROM pay.hand_transfers WHERE id = p_id FOR UPDATE;
  IF t.id IS NOT NULL THEN
    v_send := t.send_id; v_whole := coalesce(t.twice_at IS NOT NULL AND t.twice_done_at IS NULL, false);
    v_open := (SELECT coalesce(sum(y.amount - y.covered), 0) FROM pay.late_refunds y WHERE y.transfer_id = p_id AND y.done_at IS NULL) + CASE WHEN v_whole THEN t.amount ELSE 0 END;
  ELSE
    SELECT * INTO l FROM pay.late_refunds WHERE id = p_id FOR UPDATE;
    v_open := CASE WHEN l.id IS NOT NULL AND pay.beyond(l) THEN l.amount - l.covered ELSE 0 END;
    v_send := coalesce(l.send_id, (SELECT s.id FROM pay.fee_refund_sends s WHERE s.fee_charge_id = l.fee_charge_id AND s.provider_refund_id = l.refund_id ORDER BY s.id LIMIT 1));   -- ที่คนคืนเอง: รายการที่ปิดด้วยเลขนั้น
  END IF;
  IF v_open = 0 THEN PERFORM pay.no('not_waiting'); END IF;
  IF p_amount IS DISTINCT FROM v_open THEN PERFORM pay.no('items_changed'); END IF;
  UPDATE pay.late_refunds SET done_at = clock_timestamp(), done_by = app.user_id(), done_reason = trim(p_reason) WHERE (transfer_id = p_id OR id = l.id) AND done_at IS NULL;
  UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = p_id AND v_whole;
  PERFORM pay.decided(v_send, 'twice_done', p_reason, jsonb_build_object('amount', v_open));
  PERFORM pay.release_over(ARRAY[v_charge]);   -- ลูกค้าคืนส่วนเกินแล้ว: รายการที่หยุดเพราะเกินไปต่อได้
END $$;
COMMENT ON FUNCTION pay.twice_done(uuid, bigint, text) IS 'admin ปิดเรื่องที่ลูกค้าได้เกิน ด้วยยอดที่เห็น (0148, 0168, 0172)';
REVOKE ALL ON FUNCTION pay.beyond(pay.late_refunds), pay.twice_open(), pay.twice_done(uuid, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.twice_open(), pay.twice_done(uuid, bigint, text) TO chounngang_admin;

COMMIT;
