-- 0168 ส่วนที่แยกจากกันเป็นคนละเงิน แม้ยอดเท่ากัน (KickRent รอบ 2 · สเปกข้อ 3.15)
--   การคืนสองรายการแทนกันได้เมื่อเป็นหนี้เรื่องเดียวกัน ของเงินก้อนเดียวกัน และยอดเท่ากัน (0157)
--   ส่วนที่จดว่าคืนแล้วตอนแยกรายการ (0163) ไม่แทนรายการอื่น และไม่มีรายการอื่นแทน
--   เงื่อนไขนี้อยู่ที่ pay.stand_ins ที่เดียว ทุกที่ที่ถามว่ารายการไหนแทนกันใช้ฟังก์ชันนี้

BEGIN;

CREATE FUNCTION pay.stand_ins(p_send uuid) RETURNS SETOF pay.fee_refund_sends LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT x.* FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.fee_charge_id = s.fee_charge_id AND x.debt_id = s.debt_id AND x.amount = s.amount
   WHERE s.id = p_send AND (x.id = s.id OR NOT EXISTS (SELECT 1 FROM (VALUES (s.split_of, s.authorised_via), (x.split_of, x.authorised_via)) AS y (split_of, via) WHERE y.split_of IS NOT NULL AND y.via = 'outside')) $$;
COMMENT ON FUNCTION pay.stand_ins(uuid) IS 'การคืนที่แทนกันได้กับรายการนี้ รวมตัวเอง: หนี้ เงินก้อน และยอดเดียวกัน ยกเว้นส่วนที่จดว่าคืนแล้วตอนแยกรายการ (0168)';
REVOKE ALL ON FUNCTION pay.stand_ins(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.stand_ins(uuid) TO chounngang_admin;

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
    (8, 'pay.refund_found(uuid)', $a$(x.fee_charge_id, x.amount, x.debt_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.debt_id)$a$, $a$NOT EXISTS (SELECT 1 FROM pay.stand_ins(s.id) y WHERE y.id = x.id)$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
