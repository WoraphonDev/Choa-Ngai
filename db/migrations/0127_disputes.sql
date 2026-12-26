-- 0127 ลูกค้าโต้แย้งรายการกับธนาคาร: รู้ทันที และเป็นรายการให้คนตัดสิน (KickRent รอบ 2 · A-0714 · สเปกข้อ 3.13 และ 3.15)
--   1) pay.disputes: 1 การโต้แย้ง = 1 แถว ไม่ว่ารู้จากการแจ้ง จากการเทียบยอดรายวัน หรือตอนตรวจก่อนส่งคืน จึงแจ้งทีมงานครั้งเดียว
--   2) รู้เมื่อไรก็ได้: ก่อนคืน กำลังส่ง หรือคืนไปแล้ว · ที่ยังไม่ส่งหยุดเหมือนเดิม (0125) ระบบไม่คืนเพิ่มและไม่บล็อกลูกค้า
--   3) จับคู่กับเงินที่เข้าไม่ได้ก็ต้องแจ้ง · ไม่ใช่ยอดเงินที่ต้องคืน จึงไม่อยู่ใน pay.refund_items และไม่นับซ้ำกับการคืน
--   4) ฟังก์ชันของคนตัดสิน (0124) ตอบให้ตรงเมื่อค่าที่เทียบว่างอยู่: ถามเรื่องการคืนที่ไม่ได้รอคน = not_waiting · ผลการถามที่ไม่ครบ = check_unclear
--   ลำดับการล็อก: 0126 แล้วจึงแถวโต้แย้ง

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE core.users, pay.fee_charges IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

CREATE TABLE pay.disputes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  mark text NOT NULL CHECK (length(mark) <= 200),
  transaction_id text NOT NULL CHECK (transaction_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  amount bigint NOT NULL CHECK (amount >= 0),
  happened_at timestamptz NOT NULL,
  fee_charge_id uuid REFERENCES pay.fee_charges (id) ON DELETE RESTRICT,
  heard_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  heard_by text NOT NULL CHECK (heard_by IN ('message', 'books', 'look')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'decided')),
  decided_at timestamptz,
  decided_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  decided_reason text CHECK (length(decided_reason) BETWEEN 5 AND 300),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT disputes_once UNIQUE (provider, mode, mark),
  CONSTRAINT disputes_decided CHECK ((status = 'decided') = (decided_at IS NOT NULL) AND (status = 'decided') = (decided_reason IS NOT NULL))
);
COMMENT ON TABLE pay.disputes IS 'ลูกค้าโต้แย้งรายการจ่ายกับธนาคาร 1 ครั้ง (0127) · รู้จากหลายทางก็แถวเดียว · เขียนผ่าน pay.hear_dispute และ pay.dispute_done เท่านั้น ลบไม่ได้ · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.disputes.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.disputes.provider IS 'ผู้ให้บริการ';
COMMENT ON COLUMN pay.disputes.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.disputes.mark IS 'เลขรายการ|เวลา|ยอด ตามผู้ให้บริการ = การโต้แย้งเดียวกัน · ค่าเดียวกับใน pay.fee_charges.disputes';
COMMENT ON COLUMN pay.disputes.transaction_id IS 'เลขรายการของผู้ให้บริการ';
COMMENT ON COLUMN pay.disputes.amount IS 'ยอดที่โต้แย้ง (สตางค์)';
COMMENT ON COLUMN pay.disputes.happened_at IS 'เวลาที่เกิดตามผู้ให้บริการ';
COMMENT ON COLUMN pay.disputes.fee_charge_id IS 'เงินที่เข้าก้อนไหนของเรา · Null = ยังจับคู่ไม่ได้';
COMMENT ON COLUMN pay.disputes.heard_at IS 'เรารู้ครั้งแรกเมื่อ';
COMMENT ON COLUMN pay.disputes.heard_by IS 'รู้ครั้งแรกจาก: message = ผู้ให้บริการแจ้ง · books = เทียบยอดรายวัน · look = ตรวจก่อนส่งคืน';
COMMENT ON COLUMN pay.disputes.status IS 'open = รอคนตัดสิน · decided = ตัดสินแล้ว';
COMMENT ON COLUMN pay.disputes.decided_at IS 'ตัดสินเมื่อ';
COMMENT ON COLUMN pay.disputes.decided_by IS 'ใครตัดสิน';
COMMENT ON COLUMN pay.disputes.decided_reason IS 'เหตุผลที่ผู้ตัดสินใส่';
COMMENT ON COLUMN pay.disputes.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.disputes.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.disputes.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.disputes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.disputes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.disputes.row_version IS 'เลขรุ่นของแถว';
CREATE INDEX disputes_charge_idx ON pay.disputes (fee_charge_id);
CREATE INDEX disputes_open_idx ON pay.disputes (heard_at) WHERE status = 'open';
CREATE TRIGGER disputes_1_guard BEFORE INSERT OR UPDATE ON pay.disputes FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'fee_charge_id decided_at decided_by decided_reason', '', 'status', 'open', 'open>decided');
CREATE TRIGGER disputes_touch BEFORE UPDATE ON pay.disputes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER disputes_kept BEFORE DELETE ON pay.disputes FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER disputes_not_emptied BEFORE TRUNCATE ON pay.disputes FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
ALTER TABLE pay.disputes ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON pay.disputes TO chounngang_worker, chounngang_admin;

/* ที่รู้อยู่ก่อนหน้านี้ */
INSERT INTO pay.disputes (provider, mode, mark, transaction_id, amount, happened_at, fee_charge_id, heard_at, heard_by)
SELECT c.provider, c.mode, m, split_part(m, '|', 1), abs(split_part(m, '|', 3)::bigint), split_part(m, '|', 2)::timestamptz, c.id, coalesce(c.charged_back_at, clock_timestamp()), 'look'
  FROM pay.fee_charges c, unnest(c.disputes) m WHERE m ~ '^[A-Za-z0-9_-]{4,100}\|\d{4}-\d\d-\d\dT[0-9:.]+Z\|-?\d{1,15}$' ON CONFLICT (provider, mode, mark) DO NOTHING;

/* เหมือน 0125 และ 0126 · ประวัติบอกยอดที่โต้แย้ง เวลาที่รู้ และคืนไปแล้วหรือกำลังคืนเท่าไร · p_told = แจ้งทีมงานเรื่องนี้ไปแล้วตอนที่ยังจับคู่ไม่ได้ */
CREATE FUNCTION pay.note_dispute(p_charge uuid, p_mark text, p_told boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; v_back bigint; v_going bigint;
BEGIN
  PERFORM pay.lock_money('{}', '{}', ARRAY[p_charge]);
  SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge;
  IF c.id IS NULL OR p_mark = ANY (c.disputes) THEN RETURN false; END IF;
  UPDATE pay.fee_charges SET charged_back_at = coalesce(charged_back_at, clock_timestamp()), disputes = disputes || p_mark WHERE id = c.id;
  UPDATE pay.fee_refund_sends s SET stop_reason = 'disputed' WHERE s.fee_charge_id = c.id AND s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND s.needs_people IS DISTINCT FROM 'close' AND pay.dispute_open(c.id, s.disputes_ok);
  SELECT coalesce(sum(amount) FILTER (WHERE status = 'succeeded'), 0), coalesce(sum(amount) FILTER (WHERE status <> 'succeeded'), 0) INTO v_back, v_going FROM pay.fee_refund_sends WHERE fee_charge_id = c.id AND status IN ('sending', 'sent', 'unknown', 'succeeded');
  INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES ('payment.disputed', 'pay.fee_charges', c.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('amount', CASE WHEN p_mark ~ '\|-?\d{1,15}$' THEN abs(split_part(p_mark, '|', 3)::bigint) ELSE c.amount END, 'payment', c.amount, 'refunded', v_back + v_going, 'returned', v_back, 'heard', clock_timestamp(), 'told', nullif(p_told, false),
            'booking', (SELECT b.ref_no FROM pay.fee_links l JOIN booking.bookings b ON b.id = l.booking_id WHERE l.id = c.link_id))),
    CASE WHEN v_back + v_going > 0 THEN 'ลูกค้าโต้แย้งรายการนี้กับธนาคาร ทั้งที่เราคืนไปแล้วหรือกำลังคืน ส่งหลักฐานการคืนโต้กลับ ระบบไม่คืนเพิ่ม' ELSE 'ลูกค้าโต้แย้งรายการนี้กับธนาคาร ระบบหยุดคืนก้อนนี้เพื่อไม่ให้จ่ายสองต่อ ต้องให้คนตัดสิน' END, 'worker:payments');
  RETURN true;
END $$;
COMMENT ON FUNCTION pay.note_dispute(uuid, text, boolean) IS 'จดการโต้แย้งที่เงินก้อนนั้น หยุดการคืนที่ยังไม่ส่ง และลงประวัติ (0125, 0127)';
CREATE OR REPLACE FUNCTION pay.note_dispute(p_charge uuid, p_mark text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT pay.note_dispute(p_charge, p_mark, false) $$;

/* รู้ว่ามีการโต้แย้ง ไม่ว่าทางไหน → true เมื่อเป็นเรื่องใหม่ · p_charge = Null: จับคู่กับเงินที่เข้าไม่ได้ · look = ตรวจก่อนส่งคืน ซึ่งหยุดการคืนนั้นและลงประวัติเอง (server/pay/refunds.js) */
CREATE FUNCTION pay.hear_dispute(p_provider text, p_mode text, p_charge uuid, p_mark text, p_by text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  d pay.disputes; v_new boolean;
BEGIN
  IF p_charge IS NOT NULL THEN PERFORM pay.lock_money('{}', '{}', ARRAY[p_charge]); END IF;
  INSERT INTO pay.disputes (provider, mode, mark, transaction_id, amount, happened_at, fee_charge_id, heard_by)
  VALUES (p_provider, p_mode, p_mark, split_part(p_mark, '|', 1), abs(split_part(p_mark, '|', 3)::bigint), split_part(p_mark, '|', 2)::timestamptz, p_charge, p_by) ON CONFLICT (provider, mode, mark) DO NOTHING RETURNING * INTO d;
  v_new := FOUND;
  IF NOT v_new THEN
    SELECT * INTO d FROM pay.disputes WHERE provider = p_provider AND mode = p_mode AND mark = p_mark FOR UPDATE;
    IF p_charge IS NULL OR d.fee_charge_id IS NOT NULL THEN RETURN false; END IF;
    UPDATE pay.disputes SET fee_charge_id = p_charge WHERE id = d.id;   -- เพิ่งจับคู่ได้
  END IF;
  IF p_charge IS NULL THEN
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.disputed', 'pay.disputes', d.id::text, 'risky', jsonb_build_object('amount', d.amount, 'refund', d.transaction_id, 'heard', d.heard_at), 'ลูกค้าโต้แย้งรายการจ่ายที่ระบบจับคู่กับเงินของเราไม่ได้ ต้องให้คนตรวจกับผู้ให้บริการ', 'worker:payments');
  ELSIF p_by <> 'look' THEN PERFORM pay.note_dispute(p_charge, p_mark, NOT v_new);
  END IF;
  RETURN v_new;
END $$;
COMMENT ON FUNCTION pay.hear_dispute(text, text, uuid, text, text) IS 'จดว่ามีการโต้แย้ง 1 เรื่อง แถวเดียวและแจ้งครั้งเดียวไม่ว่ารู้จากกี่ทาง (0127)';

/* จบเรื่องที่ไม่มีการคืนค้างให้ตัดสิน: คืนไปแล้ว ใช้กับการจองแล้ว หรือจับคู่ไม่ได้ · ไม่มีเงินขยับ admin คนเดียว */
CREATE FUNCTION pay.dispute_done(p_dispute uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  d pay.disputes; v_charge uuid;
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT fee_charge_id INTO v_charge FROM pay.disputes WHERE id = p_dispute;
  IF v_charge IS NOT NULL THEN PERFORM pay.lock_money('{}', '{}', ARRAY[v_charge]); END IF;
  SELECT * INTO d FROM pay.disputes WHERE id = p_dispute FOR UPDATE;
  IF d.status IS DISTINCT FROM 'open' THEN PERFORM pay.no('not_waiting'); END IF;
  IF EXISTS (SELECT 1 FROM pay.fee_refund_sends s WHERE s.fee_charge_id = d.fee_charge_id AND s.stop_reason = 'disputed' AND s.status NOT IN ('succeeded', 'failed', 'cancelled')) THEN PERFORM pay.no('refund_waits'); END IF;
  UPDATE pay.disputes SET status = 'decided', decided_at = clock_timestamp(), decided_by = app.user_id(), decided_reason = trim(p_reason) WHERE id = d.id;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.decided', 'pay.disputes', d.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('what', 'dispute_done', 'amount', d.amount, 'booking', (SELECT b.ref_no FROM pay.fee_charges c JOIN pay.fee_links l ON l.id = c.link_id JOIN booking.bookings b ON b.id = l.booking_id WHERE c.id = d.fee_charge_id))), trim(p_reason), 'api:admin');
END $$;
COMMENT ON FUNCTION pay.dispute_done(uuid, text) IS 'admin จบเรื่องโต้แย้งที่ไม่มีการคืนค้างอยู่ (0127)';

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* ตัดสินที่การคืนแล้ว = ตัดสินเรื่องโต้แย้งที่เห็นตอนนั้นด้วย */
    (1, 'pay.decided(uuid, text, text, jsonb)', $a$FROM pay.fee_refund_sends s WHERE s.id = p_send $a$, $a$FROM pay.fee_refund_sends s WHERE s.id = p_send;
  UPDATE pay.disputes d SET status = 'decided', decided_at = clock_timestamp(), decided_by = app.user_id(), decided_reason = trim(p_reason) FROM pay.fee_refund_sends s WHERE p_what IN ('close', 'refund_anyway') AND s.id = p_send AND d.fee_charge_id = s.fee_charge_id AND d.status = 'open' $a$),
    /* ที่จับคู่ไม่ได้ก็แจ้ง · ที่แจ้งไปแล้วตอนจับคู่ไม่ได้ ไม่แจ้งอีก */
    (2, 'pay.alert_note()', $a$IF NEW.action = 'payment.disputed' AND (NEW.entity_type <> 'pay.fee_charges' OR$a$, $a$IF NEW.action = 'payment.disputed' AND NEW.entity_type = 'pay.disputes' THEN v_what := 'unknown_payment'; END IF;
  IF NEW.action = 'payment.disputed' AND (NEW.entity_type NOT IN ('pay.fee_charges', 'pay.disputes') OR NEW.after ? 'told' OR$a$),
    (3, 'pay.alert_note()', $a$((NEW.after ->> 'refunded')::bigint = 0 AND EXISTS (SELECT 1 FROM pay.fee_refund_sends s$a$, $a$(NEW.entity_type = 'pay.fee_charges' AND (NEW.after ->> 'refunded')::bigint = 0 AND EXISTS (SELECT 1 FROM pay.fee_refund_sends s$a$),
    /* การโต้แย้งที่จับคู่ไม่ได้เป็นเรื่องของ pay.disputes แล้ว ไม่แจ้งซ้ำเป็นยอดไม่ตรง */
    (4, 'pay.match_books(uuid)', $a$((t.type IN ('PAYMENT', 'CHARGEBACK') AND t.fee_charge_id IS NULL) OR$a$, $a$((t.type = 'PAYMENT' AND t.fee_charge_id IS NULL) OR$a$),
    (5, 'pay.ask_provider(uuid, text, text)', $a$IF NOT (s.status = 'unknown' OR s.stop_reason IN ('mismatch', 'disputed', 'closed')) OR$a$, $a$IF NOT (s.status = 'unknown' OR coalesce(s.stop_reason, '') IN ('mismatch', 'disputed', 'closed')) OR$a$),
    (6, 'pay.ask_provider(uuid, text, text)', $a$NOT (s.status = 'unknown' OR s.stop_reason = 'mismatch'))$a$, $a$NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch'))$a$),
    (7, 'pay.refund_again(uuid, text, text, integer)', $a$AND (p_why <> 'failed' OR$a$, $a$AND (p_why IS DISTINCT FROM 'failed' OR$a$),
    (8, 'pay.not_refunded(uuid, uuid, text)', $a$IF (k ->> 'unread')::int > 0 OR NOT (k ->> 'seen')::boolean THEN$a$, $a$IF coalesce((k ->> 'unread')::int, 1) > 0 OR NOT coalesce((k ->> 'seen')::boolean, false) OR coalesce(jsonb_typeof(k -> 'refunds'), '') <> 'array' THEN$a$),
    (9, 'pay.refund_anyway(uuid, uuid, text)', $a$IF (k ->> 'unread')::int > 0 OR NOT (k ->> 'seen')::boolean THEN$a$, $a$IF coalesce((k ->> 'unread')::int, 1) > 0 OR NOT coalesce((k ->> 'seen')::boolean, false) OR coalesce(jsonb_typeof(k -> 'disputes'), '') <> 'array' THEN$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION pay.note_dispute(uuid, text, boolean), pay.hear_dispute(text, text, uuid, text, text), pay.dispute_done(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.hear_dispute(text, text, uuid, text, text) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.dispute_done(uuid, text) TO chounngang_admin;

COMMIT;
