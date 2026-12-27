-- 0152 ปิดเรื่องการคืนเงินที่ผู้ให้บริการไม่เคยได้รับ (KickRent รอบ 2 · สเปกข้อ 3.13 และ 3.15)
--   1) admin คนเดียวปิดการคืนที่หยุดเพราะ not_received ได้โดยไม่คืน เมื่อครบทุกข้อ: เพิ่งถามผู้ให้บริการด้วยเลขของก้อนนั้น (ไม่เกิน 10 นาที) แล้วยืนยันว่าไม่มี และรอบเทียบยอดล่าสุดที่อ่านครบก็ไม่มี · ฐานข้อมูลตรวจเองทั้งสองข้อ
--      แถวการคืนยังอยู่เต็มยอด (stop_reason = never_came) จึงไม่นับเป็นเงินที่ยังค้างคืน และไม่มีที่ไหนบอกว่าคืนแล้ว · แยกจาก closed ซึ่งเป็นการปิดเรื่องโต้แย้ง
--   2) พบเงินก้อนนั้นภายหลัง จากรอบเทียบยอดหรือการแจ้งของผู้ให้บริการ: ระบบเปิดเรื่องเองครั้งเดียว เต็มยอดเดิม กลับไปรอตามกติกาเดิม (เพดานของวันหรือการอนุมัติ) ลงประวัติ และแจ้ง admin ทุกคน
--   3) คำอนุมัติเงินออกจดค่า ways_cleared_at ของคนอนุมัติ และนับเมื่อค่านั้นยังตรงกับปัจจุบัน แบบเดียวกับ pay.hand_approvals (0148)
--   รอบที่อ่านไม่ครบไม่ปิดและไม่เปิดเรื่องไหน (0128) · ลำดับการล็อก: 0126 · เรื่องที่บัญชีไม่ตรง (pay.book_diffs) แก้เมื่อถือรอบที่กำลังเทียบแล้วเท่านั้น

BEGIN;

/* ล็อกทุกอย่างที่ไฟล์นี้แก้พร้อมกันก่อน ไม่ได้ก็ปล่อยแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก (0126, 0143) */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      ALTER VIEW pay.refund_items OWNER TO CURRENT_USER;   -- ล็อกตัว view อย่างเดียว ไม่เปลี่ยนอะไร
      LOCK TABLE pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE pay.fee_refund_approvals IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE pay.team_alerts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

/* เพิ่มค่าต่อจากที่ใช้อยู่ ไม่เขียนรายการใหม่ทั้งชุด */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES ('pay.fee_refund_sends', 'fee_refund_sends_stop_reason_check', $a$'not_received'::text$a$, $a$'not_received'::text, 'never_came'::text$a$),
                                 ('pay.team_alerts', 'team_alerts_kind_check', $a$'false_message'::text$a$, $a$'false_message'::text, 'came_late'::text$a$)) AS x (tbl, name, was, now) LOOP
    SELECT pg_get_constraintdef(c.oid) INTO d FROM pg_constraint c WHERE c.conrelid = f.tbl::regclass AND c.conname = f.name; n := replace(d, f.was, f.now);
    IF d IS NULL OR (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% is not as expected', f.name; END IF;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s', f.tbl, f.name, f.name, n);
  END LOOP;
END $do$;
COMMENT ON COLUMN pay.fee_refund_sends.stop_reason IS 'หยุดรอคนเพราะ: disputed = ลูกค้าโต้แย้งกับธนาคาร · mismatch = ผลไม่ตรงกับที่ส่ง · failed_three = ไม่ผ่านครบ 3 ครั้ง · over_days = จ่ายมานานเกินที่คืนได้ · cannot = ผู้ให้บริการไม่ให้คืน · closed = ปิดเรื่องโต้แย้งโดยไม่คืน · not_received = ผู้ให้บริการไม่มีเงินก้อนนี้ (0128) พบเมื่อไรส่งต่อเอง · never_came = admin ปิดเรื่องแล้วเพราะเงินไม่เคยเข้า (0152) พบเมื่อไรเปิดเรื่องเอง';
CREATE INDEX fee_refund_sends_never_came_idx ON pay.fee_refund_sends (id) WHERE stop_reason = 'never_came';


-- ---------- 1) ----------
/* เรื่องที่รอบล่าสุดซึ่งอ่านครบบอกว่าผู้ให้บริการไม่มีเงินก้อนนี้ */
CREATE FUNCTION pay.books_lack(p_charge uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pay.fee_charges c JOIN pay.book_diffs d ON d.fee_charge_id = c.id AND d.kind = 'not_there' AND d.type = 'PAYMENT' AND d.resolved_at IS NULL
    WHERE c.id = p_charge AND d.last_run_id = (SELECT r.id FROM pay.book_runs r WHERE r.provider = c.provider AND r.mode = c.mode AND r.status = 'done' AND r.unread = 0 ORDER BY r.created_at DESC, r.id DESC LIMIT 1)) $$;
COMMENT ON FUNCTION pay.books_lack(uuid) IS 'รอบเทียบยอดล่าสุดที่อ่านครบบอกว่าผู้ให้บริการไม่มีเงินก้อนนี้ (0152)';

CREATE FUNCTION pay.close_never_came(p_send uuid, p_check uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; k jsonb;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.stop_reason IS DISTINCT FROM 'not_received' OR s.status IN ('succeeded', 'failed', 'cancelled') THEN PERFORM pay.no('not_waiting'); END IF;
  k := pay.fresh_check(p_check, p_send);
  /* there = ถามด้วยเลขของก้อนเอง · คำตอบที่ขาดข้อไหน อ่านไม่ครบ หรือมีรายการใดของก้อนนี้อยู่ ไม่ใช่คำยืนยันว่าไม่มี */
  IF coalesce((k ->> 'there')::boolean, true) OR coalesce((k ->> 'seen')::boolean, true) THEN PERFORM pay.no('payment_there'); END IF;
  IF coalesce((k ->> 'unread')::int, 1) > 0 OR k -> 'refunds' IS DISTINCT FROM '[]'::jsonb OR k -> 'disputes' IS DISTINCT FROM '[]'::jsonb OR (SELECT c.charged_back_at IS NOT NULL FROM pay.fee_charges c WHERE c.id = s.fee_charge_id) THEN PERFORM pay.no('check_unclear'); END IF;
  IF NOT pay.books_lack(s.fee_charge_id) THEN PERFORM pay.no('books_first'); END IF;
  UPDATE pay.fee_refund_sends SET stop_reason = 'never_came' WHERE id = p_send;
  PERFORM pay.decided(p_send, 'never_came', p_reason);
END $$;
COMMENT ON FUNCTION pay.close_never_came(uuid, uuid, text) IS 'ปิดเรื่องการคืนโดยไม่คืน เพราะผู้ให้บริการไม่เคยได้รับเงินก้อนนี้ (0152)';

-- ---------- 2) ----------
/* ปิดได้เฉพาะเมื่อมีเรื่อง not_there ค้างอยู่ จึงไม่มีเรื่องค้างแล้ว = พบแล้ว ไม่ว่ารอบนั้นเริ่มก่อนหรือหลังปิด */
CREATE FUNCTION pay.reopen_came(p_sends uuid[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; n int := 0; v_ref text; v_id bigint;
BEGIN
  FOR s IN SELECT x.* FROM pay.fee_refund_sends x WHERE x.id = ANY (p_sends) AND x.stop_reason = 'never_came' AND x.status NOT IN ('succeeded', 'failed', 'cancelled')
       AND NOT EXISTS (SELECT 1 FROM pay.book_diffs d WHERE d.fee_charge_id = x.fee_charge_id AND d.kind = 'not_there' AND d.type = 'PAYMENT' AND d.resolved_at IS NULL) ORDER BY x.id LOOP
    UPDATE pay.fee_refund_sends SET stop_reason = NULL, lease_until = NULL WHERE id = s.id;
    SELECT b.ref_no INTO v_ref FROM booking.bookings b WHERE b.id = s.booking_id;
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_reopened', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('amount', s.amount, 'status', s.status, 'booking', v_ref)), 'พบเงินก้อนที่ปิดเรื่องไว้ว่าไม่เคยเข้า ระบบเปิดเรื่องคืนเงินอีกครั้ง', 'worker:payments') RETURNING id INTO v_id;
    PERFORM pay.alert('came_late', 'came_late', s.id || '|' || v_id, s.amount, v_ref); n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.reopen_came(uuid[]) IS 'เปิดเรื่องคืนเงินที่ปิดไว้อีกครั้งเมื่อพบเงินก้อนนั้น · ผู้เรียกล็อกด้วย pay.lock_money ก่อน (0152)';

/* ผู้ให้บริการแจ้งหรือตอบว่าเงินก้อนนี้เข้าแล้ว → เปิดกี่เรื่อง · ถือรอบที่กำลังเทียบก่อน (ข้อ 1 ของ 0126) เรื่องที่บัญชีไม่ตรงจึงไม่ถูกแก้พร้อมกันสองทาง */
CREATE FUNCTION pay.payment_came(p_provider text, p_mode text, p_charge text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ids uuid[]; v_charge uuid;
BEGIN
  SELECT array_agg(s.id), c.id INTO v_ids, v_charge FROM pay.fee_charges c JOIN pay.fee_refund_sends s ON s.fee_charge_id = c.id WHERE c.provider = p_provider AND c.mode = p_mode AND c.charge_id = p_charge AND s.stop_reason = 'never_came' GROUP BY c.id;
  IF v_ids IS NULL THEN RETURN 0; END IF;
  PERFORM 1 FROM pay.book_runs r WHERE r.provider = p_provider AND r.mode = p_mode AND r.status = 'matching' ORDER BY r.id FOR UPDATE;
  PERFORM pay.lock_money(v_ids);
  UPDATE pay.book_diffs SET resolved_at = clock_timestamp() WHERE fee_charge_id = v_charge AND kind = 'not_there' AND type = 'PAYMENT' AND resolved_at IS NULL;
  RETURN pay.reopen_came(v_ids);
END $$;
COMMENT ON FUNCTION pay.payment_came(text, text, text) IS 'ผู้ให้บริการบอกว่าเงินก้อนนี้เข้าแล้ว: เปิดเรื่องคืนเงินที่ปิดไว้ว่าไม่เคยเข้า (0152)';

/* แก้บนฉบับที่ใช้อยู่ · ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.ask_provider(uuid, text, text)', $a$IN ('mismatch', 'disputed', 'closed')) OR$a$, $a$IN ('mismatch', 'disputed', 'closed', 'not_received')) OR$a$),
    (2, 'pay.fee_money(uuid)', $a$AND stop_reason IS DISTINCT FROM 'closed'$a$, $a$AND coalesce(stop_reason, '') NOT IN ('closed', 'never_came')$a$),
    (3, 'pay.alert_send()', $a$OR NEW.stop_reason = 'closed' THEN$a$, $a$OR NEW.stop_reason IN ('closed', 'never_came') THEN$a$),
    /* ที่ปิดเรื่องแล้วและพบภายหลัง เปิดพร้อมกับที่ยังรออยู่ ทุกรอบของงาน */
    (4, 'pay.release_received(text, text)', $a$s.stop_reason = 'not_received' AND pay.received_again(s);
  IF v_ids$a$, $a$(s.stop_reason = 'not_received' AND pay.received_again(s)
    OR s.stop_reason = 'never_came' AND NOT EXISTS (SELECT 1 FROM pay.book_diffs x WHERE x.fee_charge_id = s.fee_charge_id AND x.kind = 'not_there' AND x.type = 'PAYMENT' AND x.resolved_at IS NULL));
  IF v_ids$a$),
    (5, 'pay.release_received(text, text)', $a$  RETURN n;$a$, $a$  RETURN n + pay.reopen_came(v_ids);$a$),
    (6, 'pay.alert_title(text)', $a$'Money came in and is not dealt with yet')$a$, $a$'Money came in and is not dealt with yet'), ('came_late', 'พบเงินที่ปิดเรื่องไว้ว่าไม่เคยเข้า', 'Money that was closed as never received has come')$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
  /* ที่ปิดแล้วไม่ใช่เงินที่ค้างคืน · เหมือน 0143 ที่เหลือ */
  d := pg_get_viewdef('pay.refund_items'::regclass); n := replace(d, $a$WHEN (s.stop_reason IS NOT NULL) THEN s.stop_reason$a$, $a$WHEN (s.stop_reason = 'never_came') THEN 'closed' WHEN (s.stop_reason IS NOT NULL) THEN s.stop_reason$a$);
  IF (length(d) - length(replace(d, $a$WHEN (s.stop_reason IS NOT NULL) THEN s.stop_reason$a$, ''))) <> length($a$WHEN (s.stop_reason IS NOT NULL) THEN s.stop_reason$a$) THEN RAISE EXCEPTION 'pay.refund_items is not as expected'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW pay.refund_items AS ' || n;
END $do$;

-- ---------- 3) ----------
ALTER TABLE pay.fee_refund_approvals ADD COLUMN ways_cleared_at timestamptz;
ALTER TABLE pay.fee_refund_approvals DROP CONSTRAINT fee_refund_approvals_once, ADD CONSTRAINT fee_refund_approvals_once UNIQUE NULLS NOT DISTINCT (send_id, user_id, admin_since, owner_since, ways_cleared_at);
COMMENT ON COLUMN pay.fee_refund_approvals.ways_cleared_at IS 'ค่าของ core.platform_staff ณ ตอนอนุมัติ (0152) · ไม่ตรงกับค่าปัจจุบัน = ไม่นับ ต้องอนุมัติใหม่';
/* แถวที่มีอยู่ก่อนไฟล์นี้ */
ALTER TABLE pay.fee_refund_approvals DISABLE TRIGGER fee_refund_approvals_1_guard;
UPDATE pay.fee_refund_approvals a SET ways_cleared_at = p.ways_cleared_at FROM core.platform_staff p WHERE p.user_id = a.user_id AND p.ways_cleared_at <= a.created_at;
ALTER TABLE pay.fee_refund_approvals ENABLE TRIGGER fee_refund_approvals_1_guard;
CREATE TRIGGER fee_refund_approvals_3_ways BEFORE INSERT ON pay.fee_refund_approvals FOR EACH ROW EXECUTE FUNCTION pay.approval_ways();
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (2, 'pay.approved_by(uuid)', $a$AND p.admin_since = a.admin_since)$a$, $a$AND p.admin_since = a.admin_since AND p.ways_cleared_at IS NOT DISTINCT FROM a.ways_cleared_at)$a$),
    (3, 'pay.approve_refund(uuid, text)', $a$(send_id, user_id, admin_since, owner_since) DO NOTHING$a$, $a$(send_id, user_id, admin_since, owner_since, ways_cleared_at) DO NOTHING$a$),
    (4, 'pay.approve_alone(uuid, text, text)', $a$(send_id, user_id, admin_since, owner_since) DO NOTHING$a$, $a$(send_id, user_id, admin_since, owner_since, ways_cleared_at) DO NOTHING$a$),
    /* ต้องมีวิธีเข้าที่ตั้งเสร็จแล้ว */
    (5, 'pay.approver_is_self()', $a$  ELSIF core.way_from(NEW.user_id) > NEW.created_at THEN$a$, $a$  ELSIF core.way_from(NEW.user_id) > NEW.created_at OR EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = NEW.user_id AND p.ways_cleared_at IS NOT NULL AND p.sign_in_ready_at IS NULL) THEN$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION pay.books_lack(uuid), pay.close_never_came(uuid, uuid, text), pay.reopen_came(uuid[]), pay.payment_came(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.close_never_came(uuid, uuid, text), pay.books_lack(uuid) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.payment_came(text, text, text) TO chounngang_worker;

COMMIT;
