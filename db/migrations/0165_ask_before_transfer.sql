-- 0165 ถามผู้ให้บริการก่อนเปิดเลขบัญชีไปโอนทุกครั้ง (KickRent รอบ 2 · สเปกข้อ 3.15)
--   เปิดเลขบัญชีเต็มได้เมื่อการคืนทุกรายการที่รอโอนเข้าบัญชีนั้น มีคำตอบของผู้ให้บริการไม่เกิน 10 นาทีว่าโอนได้ รวมการเปิดซ้ำ
--   คำถามอยู่ใน pay.money_checks (for_transfer) คนถามคือ server/admin/transfers.js คนตอบคือ server/pay/refunds.js ซึ่งหยุดรายการตามทางเดิมถ้าโอนไม่ได้
--   บันทึกผลของการโอน (0157) ไม่ต้องถามก่อน
--   ลำดับการล็อก: 0126

BEGIN;

ALTER TABLE pay.money_checks ADD COLUMN for_transfer boolean NOT NULL DEFAULT false;
CREATE INDEX money_checks_transfer_idx ON pay.money_checks (send_id, checked_at DESC) WHERE for_transfer;
COMMENT ON COLUMN pay.money_checks.for_transfer IS 'ระบบถามเองก่อนเปิดเลขบัญชีไปโอน (0165) · ไม่ใช่การตัดสินของคน';
COMMENT ON COLUMN pay.money_checks.outcome IS 'ผลของการใส่เลข: found = จดว่าคืนแล้ว · part = คืนไปแล้วบางส่วน แยกส่วนที่เหลือไว้รออนุมัติ (0163) · not_this = ไม่ใช่ของก้อนนี้ · not_done = ยังไม่สำเร็จ · amount = ไม่เต็มยอด · used = เลขนี้ใช้กับรายการอื่นแล้ว · changed = รายการนี้เปลี่ยนไปแล้ว · ก่อนโอน (0165): clear = โอนได้ · stopped = หยุดแล้ว · unclear = คำตอบไม่ครบ · อื่นๆ = ถามไม่ได้เพราะอะไร';

/* การคืนที่รอโอนเข้าบัญชีของการจองนี้ และยังไม่มีคำตอบสดว่าโอนได้ */
CREATE FUNCTION pay.to_ask(p_home uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}') FROM pay.payout_sends(p_home) s WHERE pay.hand_state(s.id) = 'transfer'
     AND NOT EXISTS (SELECT 1 FROM pay.money_checks k WHERE k.send_id = s.id AND k.for_transfer AND k.status = 'done' AND k.outcome = 'clear' AND k.checked_at > clock_timestamp() - interval '10 minutes') $$;
COMMENT ON FUNCTION pay.to_ask(uuid) IS 'การคืนที่ต้องถามผู้ให้บริการก่อนเปิดเลขบัญชี (0165)';

/* ถามที่ยังไม่มีคำตอบ · มีคนถามอยู่แล้วใช้คำถามเดิม: หลายคนกดพร้อมกันจึงถามครั้งเดียว */
CREATE FUNCTION pay.ask_before_transfer(p_account uuid) RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_home uuid; v_send uuid; v_id uuid; v_ids uuid[] := '{}';
BEGIN
  PERFORM pay.deciding('ถามก่อนเปิดเลขบัญชี'); SELECT booking_id INTO v_home FROM pay.payout_accounts WHERE id = p_account AND replaced_at IS NULL;
  IF v_home IS NULL THEN PERFORM pay.no('no_account'); END IF;
  PERFORM pay.hold_payouts(v_home);
  FOREACH v_send IN ARRAY pay.to_ask(v_home) LOOP
    SELECT k.id INTO v_id FROM pay.money_checks k WHERE k.send_id = v_send AND k.for_transfer AND k.status = 'waiting' ORDER BY k.created_at LIMIT 1;
    IF v_id IS NULL THEN INSERT INTO pay.money_checks (send_id, reason, for_transfer) VALUES (v_send, 'ระบบถามก่อนเปิดเลขบัญชีไปโอน', true) RETURNING id INTO v_id; END IF;
    v_ids := v_ids || v_id;
  END LOOP;
  RETURN v_ids;
END $$;
COMMENT ON FUNCTION pay.ask_before_transfer(uuid) IS 'ให้ถามผู้ให้บริการเรื่องการคืนที่จะโอนเข้าบัญชีนี้ (0165)';

/* เงินที่จ่ายมานาน ผู้ให้บริการอาจไม่แสดงแล้ว: รอบเทียบยอดของเราเคยเห็น และไม่มีเรื่องค้างว่าไม่มีเงินก้อนนี้ = เคยเข้าจริง */
CREATE FUNCTION pay.came_before(p_charge uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pay.fee_charges c JOIN pay.provider_transactions t ON t.provider = c.provider AND t.mode = c.mode AND t.type = 'PAYMENT' AND t.transaction_id = c.charge_id WHERE c.id = p_charge)
     AND NOT EXISTS (SELECT 1 FROM pay.book_diffs d WHERE d.fee_charge_id = p_charge AND d.kind = 'not_there' AND d.type = 'PAYMENT' AND d.resolved_at IS NULL) $$;
COMMENT ON FUNCTION pay.came_before(uuid) IS 'รอบเทียบยอดเคยเห็นเงินก้อนนี้ และไม่มีเรื่องค้างว่าหาย (0165)';

REVOKE ALL ON FUNCTION pay.to_ask(uuid), pay.ask_before_transfer(uuid), pay.came_before(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.ask_before_transfer(uuid) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.came_before(uuid) TO chounngang_worker;

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* ก่อนแจ้งใครและก่อนจดอะไร */
    (1, 'pay.open_payout_account(uuid, boolean)', $a$  IF v_other IS NOT NULL THEN
    IF p_again IS NOT TRUE THEN RETURN jsonb_build_object('busy', v_other - 'mine' - 'others'); END IF;
$a$, $a$  IF v_other IS NOT NULL AND p_again IS NOT TRUE THEN RETURN jsonb_build_object('busy', v_other - 'mine' - 'others'); END IF;
  IF pay.to_ask(a.booking_id) <> '{}' THEN RETURN jsonb_build_object('ask', to_jsonb(pay.to_ask(a.booking_id))); END IF;
  IF v_other IS NOT NULL THEN
$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
