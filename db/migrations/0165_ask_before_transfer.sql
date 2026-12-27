-- 0165 ถามผู้ให้บริการก่อนเปิดเลขบัญชีไปโอนทุกครั้ง (KickRent รอบ 2 · สเปกข้อ 3.15)
--   เปิดเลขบัญชีเต็มได้เมื่อการคืนทุกรายการที่รอโอนเข้าบัญชีนั้น มีคำตอบของผู้ให้บริการไม่เกิน 10 นาทีว่าโอนได้ รวมการเปิดซ้ำ
--   คำถามอยู่ใน pay.money_checks (for_transfer) คนถามคือ server/admin/transfers.js คนตอบคือ server/pay/refunds.js ซึ่งหยุดรายการตามทางเดิมถ้าโอนไม่ได้
--   บันทึกผลของการโอน (0157) ไม่ต้องถามก่อน · บันทึกว่าโอนแล้วได้เฉพาะบัญชีที่เคยเปิดเลขหลังอนุมัติครบ เวลาตามสลิปอยู่ก่อนเปิดเลขได้ ถ้าหลังอนุมัติครบ
--   รอบเทียบยอดพบเรื่องของเงินก้อนนั้นหลังเปิดเลข: ต้องยืนยันก่อนบันทึก (pay.transfer_why)
--   รายการที่ทีมงานโอนเองและหยุดเพราะผู้ให้บริการไม่มีเงินก้อนนี้: ปิดเรื่องได้ (0152) และพบเงินแล้วกลับไปรอโอนด้วยเหตุผลเดิม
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

/* เหตุผลที่ทีมงานต้องโอนรายการนี้เอง · รายการที่ไม่ได้โอนเอง: ไม่มี */
CREATE FUNCTION pay.by_hand_why(s pay.fee_refund_sends) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status <> 'manual' THEN NULL WHEN s.cannot_at IS NOT NULL THEN 'cannot' ELSE 'over_days' END $$;
COMMENT ON FUNCTION pay.by_hand_why(pay.fee_refund_sends) IS 'เหตุผลที่ทีมงานต้องโอนรายการนี้เอง (0165)';

/* รอบเทียบยอดเห็นอะไรของเงินก้อนนี้ที่คนยังไม่รู้: not_received = ผู้ให้บริการไม่มีเงินก้อนนี้ · refunded = มีการคืนที่ไม่ใช่รายการอื่นของเรา */
CREATE FUNCTION pay.books_say(p_send uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT array_remove(ARRAY[
      CASE WHEN EXISTS (SELECT 1 FROM pay.book_diffs d WHERE d.fee_charge_id = c.id AND d.kind = 'not_there' AND d.type = 'PAYMENT' AND d.resolved_at IS NULL) THEN 'not_received' END,
      CASE WHEN EXISTS (SELECT 1 FROM pay.provider_transactions t LEFT JOIN pay.fee_refund_sends o ON o.provider = t.provider AND o.mode = t.mode AND o.provider_refund_id = t.transaction_id
          WHERE t.provider = c.provider AND t.mode = c.mode AND t.type IN ('REFUND', 'VOID') AND t.gone_at IS NULL AND t.reference_id = c.link_id AND (o.id IS NULL OR (o.status IN ('failed', 'cancelled') AND o.debt_id = s.debt_id))) THEN 'refunded' END], NULL)
    FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.id = p_send $$;
COMMENT ON FUNCTION pay.books_say(uuid) IS 'รอบเทียบยอดพบเรื่องของเงินก้อนนี้ที่ต้องยืนยันก่อนบันทึกว่าโอนแล้ว (0165)';

ALTER TABLE pay.hand_transfers DROP CONSTRAINT hand_transfers_confirmed_check,
  ADD CONSTRAINT hand_transfers_confirmed_check CHECK (confirmed <@ ARRAY['account_changed', 'said_failed', 'approval_lapsed', 'disputed', 'refunded', 'transferred', 'cancelled', 'not_received']);

REVOKE ALL ON FUNCTION pay.to_ask(uuid), pay.ask_before_transfer(uuid), pay.came_before(uuid), pay.by_hand_why(pay.fee_refund_sends), pay.books_say(uuid) FROM PUBLIC;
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
$a$),
    /* บันทึกว่าโอนแล้ว: เคยเปิดเลขบัญชีนี้หลังอนุมัติครบเท่านั้น */
    (2, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$v_twice bigint := 0;$a$, $a$v_twice bigint := 0; v_never boolean := false;$a$),
    (3, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$    v_opened := pay.opened_to_send(x.send, p_account, p_at); v_state := pay.hand_state(x.send);
    IF v_opened IS NULL AND pay.opened_to_send(x.send, p_account, 'infinity') IS NOT NULL THEN PERFORM pay.no('transfer_time'); END IF;   -- เปิดเลขหลังเวลานี้
$a$, $a$    v_opened := pay.opened_to_send(x.send, p_account, 'infinity'); v_state := pay.hand_state(x.send);
    IF v_opened IS NOT NULL AND (p_at IS NULL OR p_at < date_trunc('minute', least(v_opened, pay.hand_yes_at(x.send, p_account)))) THEN PERFORM pay.no('transfer_time'); END IF;   -- ก่อนอนุมัติครบ
$a$),
    (4, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$      IF p_at IS NULL OR p_at < date_trunc('minute', v_yes) THEN PERFORM pay.no('transfer_time'); END IF;
$a$, $a$      v_never := true;
$a$),
    (5, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$  END LOOP;
  IF p_total IS DISTINCT FROM$a$, $a$  END LOOP;
  IF v_never THEN PERFORM pay.no('open_first'); END IF;
  IF p_total IS DISTINCT FROM$a$),
    (6, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$v_why := CASE WHEN pay.opened_to_send(x.send, p_account, p_at) IS NULL THEN '{}' ELSE pay.transfer_why(x.send, p_account) END;$a$, $a$v_why := pay.transfer_why(x.send, p_account);$a$),
    (7, 'pay.transfer_rules()', $a$pay.opened_to_send(s.id, a.id, coalesce(NEW.transferred_at, clock_timestamp()))$a$, $a$pay.opened_to_send(s.id, a.id, 'infinity')$a$),
    (8, 'pay.transfer_rules()', $a$(v_opened IS NULL AND NEW.extra)$a$, $a$(v_opened IS NULL AND NEW.status = 'done')$a$),
    (9, 'pay.transfer_why(uuid, uuid)', $a$  IF s.status NOT IN ('manual', 'transferred') AND NOT v &&$a$, $a$  IF 'refunded' = ANY (pay.books_say(s.id)) AND NOT 'refunded' = ANY (v) THEN v := v || 'refunded'::text; END IF;
  IF s.stop_reason IN ('not_received', 'never_came') OR 'not_received' = ANY (pay.books_say(s.id)) THEN v := v || 'not_received'::text; END IF;
  IF s.status NOT IN ('manual', 'transferred') AND NOT v &&$a$),
    /* พบเงินแล้ว: รายการที่ทีมงานโอนเองกลับไปรอโอนด้วยเหตุผลเดิม · ที่โอนไปแล้วไม่ใช่เรื่องที่รอเงิน */
    (10, 'pay.release_received(text, text)', $a$SET stop_reason = NULL, lease_until$a$, $a$SET stop_reason = pay.by_hand_why(s), lease_until$a$),
    (11, 'pay.reopen_came(uuid[])', $a$SET stop_reason = NULL, lease_until$a$, $a$SET stop_reason = pay.by_hand_why(s), lease_until$a$),
    (12, 'pay.received_again(pay.fee_refund_sends)', $a$s.status NOT IN ('succeeded', 'failed', 'cancelled')$a$, $a$s.status NOT IN ('succeeded', 'failed', 'cancelled', 'transferred')$a$),
    (13, 'pay.reopen_came(uuid[])', $a$x.status NOT IN ('succeeded', 'failed', 'cancelled')$a$, $a$x.status NOT IN ('succeeded', 'failed', 'cancelled', 'transferred')$a$),
    /* ปิดเรื่องเงินที่ไม่เคยเข้า: เปิดเลขไปโอนแล้วต้องบอกผลก่อน (0157) · ปิดแล้วไม่ใช่เงินที่รอโอน */
    (14, 'pay.close_never_came(uuid, uuid, text)', $a$s.status IN ('succeeded', 'failed', 'cancelled') THEN PERFORM pay.no('not_waiting'); END IF;$a$, $a$s.status IN ('succeeded', 'failed', 'cancelled', 'transferred') THEN PERFORM pay.no('not_waiting'); END IF;
  IF pay.opening_of(p_send) IS NOT NULL THEN PERFORM pay.no('answer_first'); END IF;$a$),
    (15, 'pay.hand_state(uuid)', $a$s.stop_reason = 'closed' THEN NULL$a$, $a$s.stop_reason IN ('closed', 'never_came') THEN NULL$a$),
    (16, 'pay.transfer_for(uuid)', $a$x.stop_reason IS DISTINCT FROM 'closed'$a$, $a$coalesce(x.stop_reason, '') NOT IN ('closed', 'never_came')$a$),
    (17, 'pay.payout_waiting(uuid)', $a$s.stop_reason IS DISTINCT FROM 'closed'$a$, $a$coalesce(s.stop_reason, '') NOT IN ('closed', 'never_came')$a$),
    (18, 'pay.clear_payout_accounts()', $a$s.stop_reason IS DISTINCT FROM 'closed'$a$, $a$coalesce(s.stop_reason, '') NOT IN ('closed', 'never_came')$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
