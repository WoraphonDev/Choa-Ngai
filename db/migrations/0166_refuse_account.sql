-- 0166 ไม่รับบัญชีที่ลูกค้าใส่ และสลิปกับเลขอ้างอิงที่ซ้ำ (KickRent รอบ 2 · สเปกข้อ 3.15)
--   admin คนเดียวบอกว่าไม่รับบัญชีที่ใช้อยู่ได้ ก่อนโอน ไม่มีเงินขยับ: บัญชีเลิกใช้ (replaced_why = refused) คำอนุมัติที่ผูกกับบัญชีนั้นจึงไม่นับ และรายการกลับไปรอบัญชีใหม่
--   ลูกค้ารู้แค่ประเภทเหตุผล (refused_why) · ข้อความที่ admin พิมพ์อยู่ในประวัติและอีเมลของทีมงานเท่านั้น
--   มีคนเปิดเลขบัญชีนี้ค้างอยู่ ต้องบอกผลก่อน (0157)
--   บันทึกว่าโอนแล้ว: เลขอ้างอิงเทียบโดยไม่สนเครื่องหมายและช่องว่าง ซ้ำ = ไม่รับ · สลิปไฟล์เดียวกับการโอนครั้งอื่น = ต้องยืนยัน (slip_used)
--   ลำดับการล็อก: 0126 แล้วสลิป (pay.hold_slip) หลังสุด

BEGIN;

ALTER TABLE pay.payout_accounts ADD COLUMN refused_why text CHECK (refused_why IN ('name', 'not_theirs', 'other')),
  DROP CONSTRAINT payout_accounts_replaced_why_check, ADD CONSTRAINT payout_accounts_replaced_why_check CHECK (replaced_why IN ('changed', 'failed', 'refused')),
  ADD CONSTRAINT payout_accounts_refused CHECK ((replaced_why IS NOT DISTINCT FROM 'refused') = (refused_why IS NOT NULL));
COMMENT ON COLUMN pay.payout_accounts.replaced_why IS 'changed = ลูกค้าเปลี่ยน · failed = โอนไม่สำเร็จหรือเงินเด้งกลับ · refused = ทีมงานไม่รับ (0166)';
COMMENT ON COLUMN pay.payout_accounts.refused_why IS 'ทีมงานไม่รับเพราะ: name = ชื่อบัญชีไม่ตรงกับชื่อผู้จอง · not_theirs = มีคนแจ้งว่าไม่ได้ใส่บัญชีนี้เอง · other = อื่นๆ ลูกค้าไม่เห็นเหตุผล (0166)';
GRANT SELECT (refused_why) ON pay.payout_accounts TO chounngang_admin, chounngang_worker;
DROP TRIGGER payout_accounts_1_guard ON pay.payout_accounts;
CREATE TRIGGER payout_accounts_1_guard BEFORE UPDATE ON pay.payout_accounts FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'replaced_at replaced_why refused_why cleared_at', 'sealed opened_at booking_id', '', '', '');
/* เพิ่มค่าลงในรายการที่ใช้อยู่ ไม่เขียนทับ: ไฟล์อื่นเพิ่มค่าของตัวเองไว้แล้ว (0165) */
DO $do$
DECLARE
  v_all text[] := ARRAY(SELECT m[1] FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m WHERE c.conrelid = 'pay.hand_transfers'::regclass AND c.conname = 'hand_transfers_confirmed_check');
BEGIN
  IF NOT v_all @> ARRAY['account_changed', 'said_failed', 'cancelled'] THEN RAISE EXCEPTION 'hand_transfers_confirmed_check is not as expected'; END IF;
  v_all := ARRAY(SELECT DISTINCT x FROM unnest(v_all || ARRAY['account_refused', 'slip_used']) x ORDER BY x);
  EXECUTE format('ALTER TABLE pay.hand_transfers DROP CONSTRAINT hand_transfers_confirmed_check, ADD CONSTRAINT hand_transfers_confirmed_check CHECK (confirmed <@ ARRAY[%s])', (SELECT string_agg(quote_literal(x), ', ' ORDER BY x) FROM unnest(v_all) x));
END $do$;

/* เลขอ้างอิงที่ใช้เทียบ: ตัวอักษรและตัวเลขเท่านั้น · FT/2026-12 กับ ft 202612 คือเลขเดียวกัน · ที่เก็บไว้คือที่พิมพ์มา */
CREATE FUNCTION pay.plain_ref(p_ref text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT regexp_replace(upper(p_ref), '[^A-Z0-9]', '', 'g') $$;
COMMENT ON FUNCTION pay.plain_ref(text) IS 'เลขอ้างอิงธนาคารที่ตัดเครื่องหมายและช่องว่างออก ใช้เทียบว่าซ้ำไหม (0166)';
DROP INDEX pay.hand_transfers_ref;
CREATE UNIQUE INDEX hand_transfers_ref ON pay.hand_transfers (pay.plain_ref(bank_ref)) WHERE bank_ref IS NOT NULL AND batch_id = id;   -- แถวแรกของแต่ละครั้ง (0148)
CREATE INDEX hand_transfers_slip_idx ON pay.hand_transfers (slip_sha256) WHERE slip_sha256 IS NOT NULL;
/* สลิปไฟล์นี้ทีละคน จนจบธุรกรรม: สองการจองส่งไฟล์เดียวกันพร้อมกัน คนหลังต้องเห็นของคนแรก · ฐานหลุดตอนยืนยัน คนที่ถามว่าบันทึกไปแล้วไหมจึงรอคำตอบจริง */
CREATE FUNCTION pay.hold_slip(p_sha256 text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT pg_advisory_xact_lock(hashtextextended('slip:' || p_sha256, 0)) $$;
COMMENT ON FUNCTION pay.hold_slip(text) IS 'ล็อกสลิปไฟล์นี้จนจบธุรกรรม (0166)';
/* ไฟล์นี้เป็นหลักฐานของการโอนครั้งไหน · Null = ไม่มีแถวไหนอ้างถึง */
CREATE FUNCTION pay.transfer_with_slip(p_key text, p_sha256 text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pay.hold_slip(p_sha256);
  RETURN (SELECT t.batch_id FROM pay.hand_transfers t WHERE t.slip_key = p_key LIMIT 1);
END $$;
COMMENT ON FUNCTION pay.transfer_with_slip(text, text) IS 'การโอนที่อ้างถึงไฟล์สลิปนี้ ถามก่อนลบไฟล์ (0166)';
REVOKE ALL ON FUNCTION pay.plain_ref(text), pay.hold_slip(text), pay.transfer_with_slip(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.transfer_with_slip(text, text) TO chounngang_admin;

/* → { home, customer, amount, closed } ให้เซิร์ฟเวอร์ส่งอีเมลขอบัญชีใหม่ในธุรกรรมเดียวกัน หรือ { answer: { account, by, at } } = มีคนเปิดเลขบัญชีนี้และยังไม่บอกผล */
CREATE FUNCTION pay.refuse_account(p_account uuid, p_why text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  a pay.payout_accounts; v_home uuid := (SELECT booking_id FROM pay.payout_accounts WHERE id = p_account); v_sends uuid[]; v_amount bigint; v_ref text; v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM pay.deciding(p_reason);
  IF v_home IS NULL THEN PERFORM pay.no('no_account'); END IF;
  PERFORM pay.hold_payouts(v_home);
  SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account;
  SELECT array_agg(s.id), sum(s.amount) INTO v_sends, v_amount FROM pay.payout_sends(v_home) s WHERE pay.hand_state(s.id) IN ('wait', 'approve', 'transfer');
  IF a.replaced_at IS NOT NULL OR a.booking_id <> v_home OR v_sends IS NULL THEN PERFORM pay.no('not_waiting'); END IF;
  IF pay.opened_now(a.id) IS NOT NULL THEN RETURN jsonb_build_object('answer', pay.opened_now(a.id) - 'mine' - 'others' || jsonb_build_object('account', a.id)); END IF;
  UPDATE pay.payout_accounts SET replaced_at = v_now, replaced_why = 'refused', refused_why = p_why WHERE id = a.id;
  UPDATE pay.fee_refund_sends SET manual_at = v_now WHERE id = ANY (v_sends);   -- เริ่มนับวันขอบัญชีใหม่
  INSERT INTO pay.payout_nudges (booking_id, since, step) VALUES (v_home, v_now, 0) ON CONFLICT DO NOTHING;   -- อีเมลที่บอกว่าไม่รับ ขอบัญชีใหม่แล้ว
  v_ref := (SELECT ref_no FROM booking.bookings WHERE id = v_home);
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.payout_refused', 'pay.payout_accounts', a.id::text, 'risky', jsonb_build_object('booking', v_ref, 'amount', v_amount, 'refusedWhy', CASE p_why WHEN 'name' THEN 'name_mismatch' ELSE p_why END), trim(p_reason), 'api:admin');
  PERFORM sys.tell_admins('email.staff_hand_transfer', jsonb_build_object('what', 'refused', 'refusedWhy', p_why, 'ref', v_ref, 'amount', v_amount, 'by', sys.who(), 'reason', trim(p_reason), 'at', v_now));
  RETURN jsonb_build_object('home', v_home, 'customer', a.user_id, 'amount', v_amount, 'closed', (SELECT u.archived_at IS NOT NULL FROM booking.bookings b JOIN core.users u ON u.id = b.customer_id WHERE b.id = v_home));
END $$;
COMMENT ON FUNCTION pay.refuse_account(uuid, text, text) IS 'admin ไม่รับบัญชีรับเงินคืนที่ใช้อยู่ ก่อนโอน แล้วขอบัญชีใหม่ (0166)';
REVOKE ALL ON FUNCTION pay.refuse_account(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.refuse_account(uuid, text, text) TO chounngang_admin;

/* แก้บนฉบับที่ใช้อยู่ ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* ลูกค้าเห็นว่าบัญชีล่าสุดไม่รับเพราะอะไร จนกว่าจะใส่ใหม่ */
    (1, 'pay.payout_of(uuid)', $a$           'account', (SELECT$a$, $a$           'refused', CASE WHEN w.asks THEN (SELECT a.refused_why FROM pay.payout_accounts a WHERE a.booking_id = home.id ORDER BY a.replaced_at DESC NULLS FIRST, a.id DESC LIMIT 1) END,
           'account', (SELECT$a$),
    /* เปิดเลขไปโอนแล้ว บอกว่ายังไม่ได้โอน แล้วไม่รับบัญชี และพบทีหลังว่าโอนไปแล้ว */
    (2, 'pay.transfer_why(uuid, uuid)', $a$THEN v := v || 'said_failed'::text; END IF;$a$, $a$THEN v := v || 'said_failed'::text; ELSIF a.replaced_why = 'refused' THEN v := v || 'account_refused'::text; END IF;$a$),
    (3, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$WHERE t.bank_ref = v_ref) THEN PERFORM pay.no('bank_ref_used'); END IF;$a$, $a$WHERE t.batch_id = t.id AND t.bank_ref IS NOT NULL AND pay.plain_ref(t.bank_ref) = pay.plain_ref(v_ref)) THEN PERFORM pay.no('bank_ref_used'); END IF;
  PERFORM pay.hold_slip(p_sha256);
  IF EXISTS (SELECT 1 FROM pay.hand_transfers t WHERE t.slip_sha256 = p_sha256) THEN v_all := v_all || 'slip_used'::text; END IF;   -- ก่อนจดแถวแรกของครั้งนี้: หลายรายการในการโอนครั้งเดียวใช้สลิปเดียวกันได้$a$),
    (4, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', $a$v_why := pay.transfer_why(x.send, p_account);$a$, $a$v_why := pay.transfer_why(x.send, p_account) || CASE WHEN 'slip_used' = ANY (v_all) THEN ARRAY['slip_used'] ELSE '{}' END;$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
