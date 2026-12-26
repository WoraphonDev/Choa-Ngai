-- 0128 เงินที่เข้าแล้วต้องไม่เงียบ (KickRent รอบ 2 · สเปกข้อ 3.13 และ 3.15)
--   1) pay.undecided: เงินเข้าแล้วแต่ระบบยังตัดสินไม่ได้ · เกิน 2 นาทีจากครั้งแรกแจ้งทีมงานครั้งเดียว ระบบยังลองต่อ
--   2) การเตือนชนิด money_in รอรวมฉบับไม่เกิน 2 นาที จึงถึงทีมงานภายใน 5 นาทีจากครั้งแรกเสมอ
--   3) เทียบยอด: เงินที่เราใช้หรือจะคืนแล้ว แต่ผู้ให้บริการไม่มี · ถามด้วยเลขของก้อนนั้นอีกครั้งก่อนสรุป (server/pay/books.js) แจ้งแยกชนิด และไม่ส่งคืนจนกว่าจะพบ ไม่ยกเลิกการจองเอง
--      รอบที่อ่านไม่ครบ (unread > 0) ไม่รู้ว่าขาดจริงไหม: ไม่เพิ่มเรื่อง not_there ไม่ปิดเรื่องไหน และไม่ปล่อยการคืนที่หยุดไว้ บอกแค่ว่าอ่านไม่ครบ รอบถัดไปที่อ่านครบเป็นตัวสรุป

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE core.users IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE pay.team_alerts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
CREATE TABLE pay.undecided (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  about text NOT NULL CHECK (about ~ '^[A-Za-z0-9_-]{4,100}$'),
  times integer NOT NULL DEFAULT 1 CHECK (times > 0),
  last_error text CHECK (last_error ~ '^[A-Za-z0-9_]{1,60}$'),
  told_at timestamptz,
  over_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT undecided_once UNIQUE (provider, mode, about)
);
COMMENT ON TABLE pay.undecided IS 'เงินที่ผู้ให้บริการบอกว่าเข้าแล้ว แต่ระบบยังตัดสินไม่สำเร็จ (0128) · เขียนผ่าน pay.money_waits และ pay.tell_undecided เท่านั้น · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.undecided.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.undecided.provider IS 'ผู้ให้บริการ';
COMMENT ON COLUMN pay.undecided.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.undecided.about IS 'เลขของเงินที่เข้า หรือของลิงก์เมื่อยังไม่รู้เลขของเงิน ตามผู้ให้บริการ';
COMMENT ON COLUMN pay.undecided.times IS 'ตัดสินไม่สำเร็จกี่ครั้ง';
COMMENT ON COLUMN pay.undecided.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด';
COMMENT ON COLUMN pay.undecided.told_at IS 'แจ้งทีมงานเมื่อ · Null = ยังไม่ได้แจ้ง';
COMMENT ON COLUMN pay.undecided.over_at IS 'ตัดสินได้แล้วเมื่อ · Null = ยัง';
COMMENT ON COLUMN pay.undecided.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.undecided.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.undecided.created_at IS 'ไม่สำเร็จครั้งแรกเมื่อ';
COMMENT ON COLUMN pay.undecided.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.undecided.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.undecided.row_version IS 'เลขรุ่นของแถว';
CREATE INDEX undecided_open_idx ON pay.undecided (created_at) WHERE over_at IS NULL;
CREATE TRIGGER undecided_touch BEFORE UPDATE ON pay.undecided FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER undecided_kept BEFORE DELETE ON pay.undecided FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER undecided_not_emptied BEFORE TRUNCATE ON pay.undecided FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
ALTER TABLE pay.undecided ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON pay.undecided TO chounngang_worker, chounngang_admin;

CREATE FUNCTION pay.money_waits(p_provider text, p_mode text, p_about text, p_error text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO pay.undecided (provider, mode, about, last_error) VALUES (p_provider, p_mode, p_about, p_error)
  ON CONFLICT (provider, mode, about) DO UPDATE SET times = least(pay.undecided.times::bigint + 1, 2000000000)::int, last_error = EXCLUDED.last_error, over_at = NULL $$;
COMMENT ON FUNCTION pay.money_waits(text, text, text, text) IS 'เงินเข้าแล้วแต่ตัดสินไม่สำเร็จ 1 ครั้ง (0128)';

/* ที่ตัดสินได้แล้วจบ ที่เกิน 2 นาทียังไม่ได้ แจ้งครั้งเดียว → กี่เรื่อง · เรียกจาก pay.send_alerts จึงไม่ขึ้นกับว่าจะลองใหม่เมื่อไร */
CREATE FUNCTION pay.tell_undecided() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  u record; n int := 0;
BEGIN
  UPDATE pay.undecided x SET over_at = clock_timestamp() WHERE x.over_at IS NULL AND (
    EXISTS (SELECT 1 FROM pay.fee_charges c WHERE c.provider = x.provider AND c.mode = x.mode AND c.charge_id = x.about AND c.outcome <> 'pending')
    OR EXISTS (SELECT 1 FROM pay.fee_links l JOIN pay.fee_charges c ON c.link_id = l.id AND c.outcome <> 'pending' WHERE l.provider = x.provider AND l.mode = x.mode AND l.provider_link_id = x.about AND c.decided_at >= x.created_at));
  FOR u IN SELECT x.*, (SELECT b.ref_no FROM booking.bookings b WHERE b.id = coalesce((SELECT l.booking_id FROM pay.fee_links l WHERE l.provider = x.provider AND l.mode = x.mode AND l.provider_link_id = x.about),
             (SELECT l.booking_id FROM pay.provider_events e JOIN pay.fee_links l ON l.id = e.reference_id OR (l.provider = e.provider AND l.mode = e.mode AND l.provider_link_id = e.source_id) WHERE e.provider = x.provider AND e.mode = x.mode AND e.resource_id = x.about LIMIT 1))) AS ref,
             (SELECT e.amount FROM pay.provider_events e WHERE e.provider = x.provider AND e.mode = x.mode AND e.resource_id = x.about AND e.amount IS NOT NULL ORDER BY e.id LIMIT 1) AS amount
             FROM pay.undecided x WHERE x.over_at IS NULL AND x.told_at IS NULL AND x.created_at <= clock_timestamp() - interval '2 minutes' ORDER BY x.id FOR UPDATE OF x LOOP
    UPDATE pay.undecided SET told_at = clock_timestamp() WHERE id = u.id;
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.undecided', 'pay.undecided', u.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('refund', u.about, 'amount', u.amount, 'code', u.last_error, 'times', u.times, 'booking', u.ref)), 'เงินเข้าแล้วแต่ระบบตัดสินไม่สำเร็จเกิน 2 นาที ระบบยังลองต่อ ต้องให้คนตรวจ', 'worker:payments');
    PERFORM pay.alert('money_in', 'undecided', u.id::text, u.amount, u.ref); n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.tell_undecided() IS 'แจ้งทีมงานว่าเงินเข้าแล้วแต่ยังตัดสินไม่ได้ เกิน 2 นาที (0128)';

ALTER TABLE pay.team_alerts DROP CONSTRAINT team_alerts_kind_check, ADD CONSTRAINT team_alerts_kind_check CHECK (kind IN ('review', 'refund', 'approval', 'paused', 'dispute', 'books', 'unread', 'stuck', 'decided', 'false_message', 'money_in'));
CREATE OR REPLACE FUNCTION pay.alert_title(p_kind text) RETURNS TABLE (th text, en text) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT x.th, x.en FROM (VALUES ('review', 'มีเงินเข้าที่รอคนตรวจ', 'Money came in that needs checking'), ('refund', 'มีการคืนเงินที่ต้องให้คนทำ', 'Refunds need a person'), ('approval', 'มีเงินออกรออนุมัติ', 'Money going out waits for approval'),
    ('paused', 'พักการส่งเงินคืน', 'Refunds are paused'), ('dispute', 'ลูกค้าโต้แย้งรายการกับธนาคาร', 'A customer disputed a payment'), ('books', 'เทียบยอดกับผู้ให้บริการไม่ตรง', 'The books do not match the provider''s'), ('unread', 'มีเรื่องจากผู้ให้บริการที่ระบบอ่านไม่ออก', 'Something from the provider could not be read'),
    ('stuck', 'งานเรื่องเงินค้าง', 'Payment work is stuck'), ('decided', 'มีการตัดสินเรื่องเงิน', 'A decision about money was made'), ('false_message', 'มีการแจ้งปลอมส่งเข้ามา', 'False payment messages came in'),
    ('money_in', 'เงินเข้าแล้วแต่ระบบยังตัดสินไม่ได้', 'Money came in and is not dealt with yet')) AS x (kind, th, en) WHERE x.kind = p_kind $$;

-- ---------- 3) ----------
ALTER TABLE pay.fee_refund_sends DROP CONSTRAINT fee_refund_sends_stop_reason_check, ADD CONSTRAINT fee_refund_sends_stop_reason_check CHECK (stop_reason IN ('disputed', 'mismatch', 'failed_three', 'over_days', 'cannot', 'closed', 'not_received'));
COMMENT ON COLUMN pay.fee_refund_sends.stop_reason IS 'หยุดรอคนเพราะ: disputed = ลูกค้าโต้แย้งกับธนาคาร · mismatch = ผลไม่ตรงกับที่ส่ง · failed_three = ไม่ผ่านครบ 3 ครั้ง · over_days = จ่ายมานานเกินที่คืนได้ · cannot = ผู้ให้บริการไม่ให้คืน · closed = ปิดเรื่องโดยไม่คืน · not_received = ผู้ให้บริการไม่มีเงินก้อนนี้ (0128) พบเมื่อไรส่งต่อเอง';

/* ก้อนที่รอบนี้ไม่เห็นในบัญชีของผู้ให้บริการ และเกิดก่อนเริ่มรอบเกิน 1 ชั่วโมง: ถามด้วยเลขของก้อนอีกครั้งก่อนสรุป */
CREATE FUNCTION pay.books_missing(p_run uuid) RETURNS TABLE (id uuid, charge_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.id, c.charge_id FROM pay.book_runs r JOIN pay.fee_charges c ON c.provider = r.provider AND c.mode = r.mode AND c.paid_at < r.created_at - interval '1 hour' AND c.created_at < r.created_at - interval '1 hour'
   WHERE r.id = p_run AND r.unread = 0 AND NOT EXISTS (SELECT 1 FROM pay.provider_transactions t WHERE t.seen_run_id = r.id AND t.type = 'PAYMENT' AND t.transaction_id = c.charge_id) ORDER BY c.id $$;
COMMENT ON FUNCTION pay.books_missing(uuid) IS 'เงินที่เข้าของเราที่รอบนี้ไม่เห็นในบัญชีของผู้ให้บริการ (0128)';

/* การคืนที่หยุดเพราะผู้ให้บริการไม่มีเงินก้อนนั้น ส่งต่อได้เมื่อรอบที่อ่านครบและเริ่มหลังหยุด ไม่บอกว่าขาดแล้ว → กี่รายการ · ธุรกรรมของตัวเองหลัง pay.match_books เพราะต้องล็อกการจองก่อนเงินและการคืน (0126)
   เรียกทุกรอบของงาน (server/pay/books.js) ดับหลังเทียบเสร็จแต่ก่อนถึงตรงนี้จึงไม่ค้าง */
CREATE INDEX fee_refund_sends_not_received_idx ON pay.fee_refund_sends (id) WHERE stop_reason = 'not_received';
CREATE FUNCTION pay.release_received(p_provider text, p_mode text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ids uuid[]; n int;
BEGIN
  SELECT array_agg(s.id) INTO v_ids FROM pay.fee_refund_sends s WHERE s.provider = p_provider AND s.mode = p_mode AND s.stop_reason = 'not_received' AND pay.received_again(s);
  IF v_ids IS NULL THEN RETURN 0; END IF;
  PERFORM pay.lock_money(v_ids);
  UPDATE pay.fee_refund_sends s SET stop_reason = NULL, lease_until = NULL WHERE s.id = ANY (v_ids) AND s.stop_reason = 'not_received' AND pay.received_again(s);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.release_received(text, text) IS 'การคืนที่หยุดเพราะผู้ให้บริการไม่มีเงินก้อนนั้น ส่งต่อเมื่อพบแล้ว (0128)';
CREATE FUNCTION pay.received_again(s pay.fee_refund_sends) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.status NOT IN ('succeeded', 'failed', 'cancelled') AND NOT EXISTS (SELECT 1 FROM pay.book_diffs x WHERE x.fee_charge_id = s.fee_charge_id AND x.kind = 'not_there' AND x.type = 'PAYMENT' AND x.resolved_at IS NULL)
     AND EXISTS (SELECT 1 FROM pay.book_runs r WHERE r.provider = s.provider AND r.mode = s.mode AND r.status = 'done' AND r.unread = 0 AND r.created_at > coalesce(s.updated_at, s.created_at)) $$;
COMMENT ON FUNCTION pay.received_again(pay.fee_refund_sends) IS 'รอบเทียบยอดที่อ่านครบและเริ่มหลังการคืนนี้หยุด ไม่บอกว่าเงินก้อนนี้ขาด (0128)';

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.send_alerts()', $a$THEN RETURN 0; END IF;$a$, $a$THEN RETURN 0; END IF;
  PERFORM pay.tell_undecided();$a$),
    (2, 'pay.send_alerts()', $a$CASE a.kind WHEN 'false_message' THEN interval '1 hour'$a$, $a$CASE a.kind WHEN 'money_in' THEN interval '2 minutes' WHEN 'false_message' THEN interval '1 hour'$a$),
    /* เงินเข้าที่ตัดสินไม่ได้ แจ้งจาก pay.tell_undecided แล้ว ไม่แจ้งอีกเมื่อครบ 10 ครั้ง */
    (3, 'pay.alert_note()', $a$IF v_kind IS NULL OR$a$, $a$IF NEW.action = 'payment.stuck' AND NEW.after ->> 'event' IN ('charge.succeeded', 'payment_link.paid') THEN RETURN NULL; END IF;
  IF v_kind IS NULL OR$a$),
    /* ใช้กับการจองแล้ว หรือกำลังจะคืน แต่ผู้ให้บริการไม่มี */
    (4, 'pay.alert_diff()', $a$'books', NEW.kind, NEW.id::text,$a$, $a$'books', CASE WHEN NEW.kind = 'not_there' AND NEW.type = 'PAYMENT' THEN coalesce((SELECT CASE c.outcome WHEN 'applied' THEN 'not_there_used' WHEN 'refund' THEN 'not_there_refund' END FROM pay.fee_charges c WHERE c.id = NEW.fee_charge_id), 'not_there') ELSE NEW.kind END, NEW.id::text,$a$),
    (5, 'pay.begin_refund(uuid)', $a$IF pay.dispute_open(c.id, s.disputes_ok) THEN$a$, $a$IF EXISTS (SELECT 1 FROM pay.book_diffs x WHERE x.fee_charge_id = c.id AND x.kind = 'not_there' AND x.type = 'PAYMENT' AND x.resolved_at IS NULL) THEN   -- ห้ามคืนเงินที่ไม่เคยเข้า (0128)
    UPDATE pay.fee_refund_sends SET stop_reason = 'not_received' WHERE id = p_send;
    step := 'held'; RETURN;
  END IF;
  IF pay.dispute_open(c.id, s.disputes_ok) THEN$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
  /* p_there = ก้อนที่ถามด้วยเลขแล้วผู้ให้บริการยืนยันว่าเข้าแล้ว แม้ยังไม่ลงบัญชี · โค้ดรุ่นก่อนเรียกด้วยค่าเดียวได้เหมือนเดิม */
  d := pg_get_functiondef('pay.match_books(uuid)'::regprocedure);
  n := replace(replace(replace(replace(d, 'pay.match_books(p_run uuid)', $a$pay.match_books(p_run uuid, p_there uuid[] DEFAULT '{}')$a$),
    $a$AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type = 'PAYMENT' AND t.transaction_id = c.charge_id)$a$, $a$AND r.unread = 0 AND c.id <> ALL (p_there) AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type = 'PAYMENT' AND t.transaction_id = c.charge_id)$a$),
    $a$AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type IN ('REFUND', 'VOID') AND t.transaction_id = s.provider_refund_id)$a$, $a$AND r.unread = 0 AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type IN ('REFUND', 'VOID') AND t.transaction_id = s.provider_refund_id)$a$),
    $a$AND resolved_at IS NULL AND last_run_id <> r.id;$a$, $a$AND resolved_at IS NULL AND last_run_id <> r.id AND (r.unread = 0 OR kind = 'unread');$a$);
  IF position('p_there uuid[]' IN n) = 0 OR position('ALL (p_there)' IN n) = 0 OR (length(n) - length(replace(n, 'r.unread = 0', ''))) <> 3 * length('r.unread = 0') THEN RAISE EXCEPTION 'pay.match_books is not as expected'; END IF;
  DROP FUNCTION pay.match_books(uuid);
  EXECUTE n;
END $do$;
COMMENT ON FUNCTION pay.match_books(uuid, uuid[]) IS 'จดที่บัญชีไม่ตรงกันของรอบนี้ → เรื่องใหม่กี่เรื่อง (0125, 0126, 0128)';

REVOKE ALL ON FUNCTION pay.money_waits(text, text, text, text), pay.tell_undecided(), pay.books_missing(uuid), pay.match_books(uuid, uuid[]), pay.release_received(text, text), pay.received_again(pay.fee_refund_sends) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.money_waits(text, text, text, text), pay.books_missing(uuid), pay.match_books(uuid, uuid[]), pay.release_received(text, text) TO chounngang_worker;

COMMIT;
