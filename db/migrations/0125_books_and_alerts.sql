-- 0125 เทียบยอดกับผู้ให้บริการทุกวัน และการเตือนเรื่องเงิน (KickRent รอบ 2 · สเปกข้อ 3.13 ข้อ 6 และ 3.15)
--   1) pay.book_runs: ดึงรายการบัญชีทั้งหมดวันละรอบ ทีละหน้า ดับกลางทางทำต่อได้ · pay.book_diffs: เรื่องที่ไม่ตรงกัน เรื่องเดิมไม่แจ้งซ้ำ
--   2) ลูกค้าโต้แย้งกับธนาคาร: จดที่ก้อนนั้น และหยุดการคืนที่ยังไม่ส่ง แม้เกิดหลังคืนแล้ว
--   3) pay.team_alerts: ทุกเรื่องที่ admin ต้องรู้ เกิดในธุรกรรมเดียวกับเรื่องนั้นจึงไม่หาย · ส่งทันทีเมื่อเป็นเรื่องแรกของชนิดนั้น ที่มารัวๆ รวมเป็นฉบับเดียว
--   การเทียบยอดไม่แก้เงินหรือการจองเอง นอกจากจดการโต้แย้ง · เงินที่เข้าแต่เราไม่เคยรู้ ไปทางตัดสินปกติ (settle.js)

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE core.users, pay.fee_charges, pay.fee_refund_sends IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.provider_transactions IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE sys.audit_log IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) เทียบยอด ----------
CREATE TABLE pay.book_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  day date NOT NULL,
  status text NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'matching', 'done')),
  pass smallint NOT NULL DEFAULT 1 CHECK (pass BETWEEN 1 AND 30000),
  next_offset integer NOT NULL DEFAULT 0 CHECK (next_offset >= 0),
  total integer CHECK (total >= 0),
  unread integer NOT NULL DEFAULT 0 CHECK (unread >= 0),
  tries smallint NOT NULL DEFAULT 0 CHECK (tries >= 0),
  last_error text CHECK (last_error ~ '^[A-Za-z0-9_]{1,60}$'),
  lease_until timestamptz,
  finished_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT book_runs_day UNIQUE (provider, mode, day),
  CONSTRAINT book_runs_finished CHECK ((status = 'done') = (finished_at IS NOT NULL))
);
COMMENT ON TABLE pay.book_runs IS 'การเทียบยอดกับผู้ให้บริการ 1 รอบของ 1 วันตามเวลาไทย (0125) · ดึงรายการทั้งหมดทุกรอบ รายการที่มาช้าจึงไม่พลาด · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.book_runs.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.book_runs.provider IS 'ผู้ให้บริการ';
COMMENT ON COLUMN pay.book_runs.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.book_runs.day IS 'รอบของวันไหน (เวลาไทย)';
COMMENT ON COLUMN pay.book_runs.status IS 'reading = กำลังดึงรายการ · matching = ดึงครบแล้ว กำลังจับคู่ · done = เสร็จ';
COMMENT ON COLUMN pay.book_runs.pass IS 'ดึงครบทั้งรายการมาแล้วกี่เที่ยว · มีรายการแทรกระหว่างดึงจนนับไม่ครบ = ดึงใหม่อีกเที่ยว';
COMMENT ON COLUMN pay.book_runs.next_offset IS 'หน้าถัดไปเริ่มที่รายการไหน ดับกลางทางทำต่อจากตรงนี้';
COMMENT ON COLUMN pay.book_runs.total IS 'ผู้ให้บริการบอกว่ามีทั้งหมดกี่รายการ ตามหน้าล่าสุด';
COMMENT ON COLUMN pay.book_runs.unread IS 'กี่แถวที่อ่านไม่ออกในเที่ยวนี้';
COMMENT ON COLUMN pay.book_runs.tries IS 'ถามไม่ได้ติดกันกี่ครั้ง';
COMMENT ON COLUMN pay.book_runs.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด ไม่มีข้อความจากผู้ให้บริการ';
COMMENT ON COLUMN pay.book_runs.lease_until IS 'เครื่องที่กำลังทำถือไว้ถึงเมื่อไร';
COMMENT ON COLUMN pay.book_runs.finished_at IS 'เสร็จเมื่อ';
COMMENT ON COLUMN pay.book_runs.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.book_runs.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.book_runs.created_at IS 'เริ่มเมื่อ';
COMMENT ON COLUMN pay.book_runs.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.book_runs.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.book_runs.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER book_runs_touch BEFORE UPDATE ON pay.book_runs FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

ALTER TABLE pay.provider_transactions ADD COLUMN seen_run_id uuid REFERENCES pay.book_runs (id) ON DELETE RESTRICT, ADD COLUMN seen_pass smallint,
  DROP CONSTRAINT provider_transactions_once, ADD CONSTRAINT provider_transactions_once UNIQUE (provider, mode, transaction_id, type, transaction_at, gross_amount);
CREATE INDEX provider_transactions_seen_idx ON pay.provider_transactions (seen_run_id, seen_pass);
COMMENT ON COLUMN pay.provider_transactions.seen_run_id IS 'เห็นล่าสุดในรอบไหน (0125)';
COMMENT ON COLUMN pay.provider_transactions.seen_pass IS 'เห็นในเที่ยวที่เท่าไรของรอบนั้น (0125)';
DROP TRIGGER provider_transactions_1_guard ON pay.provider_transactions;
CREATE TRIGGER provider_transactions_1_guard BEFORE INSERT OR UPDATE ON pay.provider_transactions FOR EACH ROW EXECUTE FUNCTION pay.guard_row('seen_run_id seen_pass', 'fee_charge_id send_id', '', '', '', '');
GRANT INSERT (seen_run_id, seen_pass), UPDATE (seen_run_id, seen_pass) ON pay.provider_transactions TO chounngang_worker;

CREATE TABLE pay.book_diffs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  kind text NOT NULL CHECK (kind IN ('not_here', 'not_there', 'amount', 'state', 'unread', 'new_type')),
  about text NOT NULL CHECK (length(about) <= 140),
  type text CHECK (type ~ '^[A-Z_]{2,40}$'),
  ours bigint,
  theirs bigint,
  fee_charge_id uuid REFERENCES pay.fee_charges (id) ON DELETE RESTRICT,
  send_id uuid REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  last_run_id uuid NOT NULL REFERENCES pay.book_runs (id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX book_diffs_open ON pay.book_diffs (provider, mode, kind, about) WHERE resolved_at IS NULL;
CREATE INDEX book_diffs_charge_idx ON pay.book_diffs (fee_charge_id);
CREATE INDEX book_diffs_send_idx ON pay.book_diffs (send_id);
CREATE INDEX book_diffs_run_idx ON pay.book_diffs (last_run_id);
COMMENT ON TABLE pay.book_diffs IS 'เรื่องที่บัญชีของเรากับของผู้ให้บริการไม่ตรงกัน (0125) · เรื่องเดิมที่ยังอยู่ = แถวเดิม · รอบต่อมาไม่พบแล้ว = resolved_at · ระบบไม่แก้เงินเอง · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.book_diffs.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.book_diffs.provider IS 'ผู้ให้บริการ';
COMMENT ON COLUMN pay.book_diffs.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.book_diffs.kind IS 'not_here = ผู้ให้บริการมี เราไม่มี · not_there = เรามี ผู้ให้บริการไม่มี · amount = ยอดไม่ตรง · state = เขามีการคืนที่เราคิดว่าไม่สำเร็จ · unread = มีแถวที่อ่านไม่ออก · new_type = ชนิดที่ไม่รู้จัก';
COMMENT ON COLUMN pay.book_diffs.about IS 'เลขรายการที่ไม่ตรง (ของผู้ให้บริการ) หรือวันที่ของรอบ เมื่อเป็นเรื่องแถวที่อ่านไม่ออก';
COMMENT ON COLUMN pay.book_diffs.type IS 'ชนิดของรายการตามผู้ให้บริการ เช่น PAYMENT, REFUND, CHARGEBACK';
COMMENT ON COLUMN pay.book_diffs.ours IS 'ยอดของเรา (สตางค์) · Null = ไม่มี';
COMMENT ON COLUMN pay.book_diffs.theirs IS 'ยอดของผู้ให้บริการ (สตางค์) · Null = ไม่มี';
COMMENT ON COLUMN pay.book_diffs.fee_charge_id IS 'เงินที่เข้าก้อนไหนของเรา';
COMMENT ON COLUMN pay.book_diffs.send_id IS 'การคืนรายการไหนของเรา';
COMMENT ON COLUMN pay.book_diffs.last_run_id IS 'พบล่าสุดในรอบไหน';
COMMENT ON COLUMN pay.book_diffs.resolved_at IS 'รอบไหนไม่พบแล้ว เมื่อ · Null = ยังไม่ตรงอยู่';
COMMENT ON COLUMN pay.book_diffs.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.book_diffs.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.book_diffs.created_at IS 'พบครั้งแรกเมื่อ';
COMMENT ON COLUMN pay.book_diffs.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.book_diffs.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.book_diffs.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER book_diffs_touch BEFORE UPDATE ON pay.book_diffs FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

/* จับคู่รายการของรอบนี้กับของเรา แล้วจดที่ไม่ตรง → เรื่องใหม่กี่เรื่อง · เรื่องที่รอบนี้ไม่พบแล้ว = จบ · ที่เพิ่งเกิดไม่ถึง 1 ชั่วโมงก่อนเริ่มรอบยังไม่นับว่าขาด ไม่ว่าฝั่งไหน เพราะอาจยังมาไม่ถึง */
CREATE FUNCTION pay.match_books(p_run uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r pay.book_runs; n int;
BEGIN
  SELECT * INTO r FROM pay.book_runs WHERE id = p_run FOR UPDATE;
  IF r.status IS DISTINCT FROM 'matching' THEN RETURN 0; END IF;
  UPDATE pay.provider_transactions t SET fee_charge_id = c.id FROM pay.fee_charges c WHERE t.provider = r.provider AND t.mode = r.mode AND t.fee_charge_id IS NULL AND t.type IN ('PAYMENT', 'CHARGEBACK') AND c.provider = t.provider AND c.mode = t.mode AND c.charge_id = t.transaction_id;
  UPDATE pay.provider_transactions t SET send_id = s.id, fee_charge_id = coalesce(t.fee_charge_id, s.fee_charge_id) FROM pay.fee_refund_sends s WHERE t.provider = r.provider AND t.mode = r.mode AND t.send_id IS NULL AND t.type IN ('REFUND', 'VOID') AND s.provider = t.provider AND s.mode = t.mode AND s.provider_refund_id = t.transaction_id;
  WITH theirs AS (SELECT t.*, c.amount AS charged, s.amount AS sent, s.status AS send_status FROM pay.provider_transactions t LEFT JOIN pay.fee_charges c ON c.id = t.fee_charge_id LEFT JOIN pay.fee_refund_sends s ON s.id = t.send_id WHERE t.seen_run_id = r.id),
  found AS (
    SELECT 'new_type' AS kind, t.transaction_id AS about, t.type, NULL::bigint AS ours, t.gross_amount AS theirs, t.fee_charge_id, t.send_id FROM theirs t WHERE t.type NOT IN ('PAYMENT', 'REFUND', 'VOID', 'CHARGEBACK')
    UNION ALL SELECT 'not_here', t.transaction_id, t.type, NULL, t.gross_amount, NULL, NULL FROM theirs t WHERE t.transaction_at < r.created_at - interval '1 hour' AND ((t.type IN ('PAYMENT', 'CHARGEBACK') AND t.fee_charge_id IS NULL) OR (t.type IN ('REFUND', 'VOID') AND t.send_id IS NULL))
    UNION ALL SELECT 'amount', t.transaction_id, t.type, t.charged, t.gross_amount, t.fee_charge_id, NULL FROM theirs t WHERE t.type = 'PAYMENT' AND t.charged <> t.gross_amount
    UNION ALL SELECT 'amount', t.transaction_id, t.type, t.sent, t.gross_amount, t.fee_charge_id, t.send_id FROM theirs t WHERE t.type IN ('REFUND', 'VOID') AND t.sent <> abs(t.gross_amount)
    UNION ALL SELECT 'state', t.transaction_id, t.type, t.sent, t.gross_amount, t.fee_charge_id, t.send_id FROM theirs t WHERE t.type IN ('REFUND', 'VOID') AND t.send_status IN ('failed', 'cancelled')
    UNION ALL SELECT 'not_there', c.charge_id, 'PAYMENT', c.amount, NULL, c.id, NULL FROM pay.fee_charges c WHERE c.provider = r.provider AND c.mode = r.mode AND c.paid_at < r.created_at - interval '1 hour' AND c.created_at < r.created_at - interval '1 hour'
       AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type = 'PAYMENT' AND t.transaction_id = c.charge_id)
    UNION ALL SELECT 'not_there', s.provider_refund_id, 'REFUND', s.amount, NULL, s.fee_charge_id, s.id FROM pay.fee_refund_sends s WHERE s.provider = r.provider AND s.mode = r.mode AND s.status = 'succeeded' AND s.finished_at < r.created_at - interval '1 hour'
       AND NOT EXISTS (SELECT 1 FROM theirs t WHERE t.type IN ('REFUND', 'VOID') AND t.transaction_id = s.provider_refund_id)
    UNION ALL SELECT 'unread', to_char(r.day, 'YYYY-MM-DD'), NULL, NULL, NULL, NULL, NULL WHERE r.unread > 0),
  one AS (SELECT DISTINCT ON (kind, about) * FROM found ORDER BY kind, about),
  kept AS (INSERT INTO pay.book_diffs (provider, mode, kind, about, type, ours, theirs, fee_charge_id, send_id, last_run_id) SELECT r.provider, r.mode, o.kind, o.about, o.type, o.ours, o.theirs, o.fee_charge_id, o.send_id, r.id FROM one o
    ON CONFLICT (provider, mode, kind, about) WHERE resolved_at IS NULL DO UPDATE SET last_run_id = r.id, ours = EXCLUDED.ours, theirs = EXCLUDED.theirs RETURNING (xmax = 0) AS fresh)
  SELECT count(*) FILTER (WHERE fresh) INTO n FROM kept;
  UPDATE pay.book_diffs SET resolved_at = clock_timestamp() WHERE provider = r.provider AND mode = r.mode AND resolved_at IS NULL AND last_run_id <> r.id;
  UPDATE pay.book_runs SET status = 'done', finished_at = clock_timestamp(), lease_until = NULL, last_error = NULL WHERE id = r.id;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.match_books(uuid) IS 'จับคู่รายการบัญชีของรอบนี้ และจดที่ไม่ตรง (0125)';

-- ---------- 2) ลูกค้าโต้แย้ง ----------
/* จดการโต้แย้งที่ก้อนนั้น และหยุดการคืนที่ยังไม่ส่ง → true เมื่อเป็นรายการใหม่ · p_mark = เลข|เวลา|ยอด */
CREATE FUNCTION pay.note_dispute(p_charge uuid, p_mark text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; v_back bigint;
BEGIN
  SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge FOR UPDATE;
  IF c.id IS NULL OR p_mark = ANY (c.disputes) THEN RETURN false; END IF;
  UPDATE pay.fee_charges SET charged_back_at = coalesce(charged_back_at, clock_timestamp()), disputes = disputes || p_mark WHERE id = c.id;
  UPDATE pay.fee_refund_sends s SET stop_reason = 'disputed' WHERE s.fee_charge_id = c.id AND s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND s.needs_people IS DISTINCT FROM 'close' AND pay.dispute_open(c.id, s.disputes_ok);
  SELECT coalesce(sum(amount), 0) INTO v_back FROM pay.fee_refund_sends WHERE fee_charge_id = c.id AND status IN ('sending', 'sent', 'unknown', 'succeeded');
  INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES ('payment.disputed', 'pay.fee_charges', c.id::text, 'risky', jsonb_build_object('amount', c.amount, 'refunded', v_back, 'booking', (SELECT b.ref_no FROM pay.fee_links l JOIN booking.bookings b ON b.id = l.booking_id WHERE l.id = c.link_id)),
    CASE WHEN v_back > 0 THEN 'ลูกค้าโต้แย้งรายการนี้กับธนาคาร ทั้งที่เราคืนไปแล้วหรือกำลังคืน ส่งหลักฐานการคืนโต้กลับ ระบบไม่คืนเพิ่ม' ELSE 'ลูกค้าโต้แย้งรายการนี้กับธนาคาร ระบบหยุดคืนก้อนนี้เพื่อไม่ให้จ่ายสองต่อ ต้องให้คนตัดสิน' END, 'worker:payments');
  RETURN true;
END $$;
COMMENT ON FUNCTION pay.note_dispute(uuid, text) IS 'จดการโต้แย้งกับธนาคาร และหยุดการคืนที่ยังไม่ส่ง (0125)';

-- ---------- 3) การเตือน ----------
CREATE TABLE pay.team_alerts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  kind text NOT NULL CHECK (kind IN ('review', 'refund', 'approval', 'paused', 'dispute', 'books', 'unread', 'stuck', 'decided', 'false_message')),
  what text NOT NULL CHECK (what ~ '^[a-z_]{3,40}$'),
  key text NOT NULL CHECK (length(key) <= 200),
  times integer NOT NULL DEFAULT 1 CHECK (times > 0),
  amount bigint,
  booking_ref text,
  sent_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT team_alerts_once UNIQUE (kind, key)
);
CREATE INDEX team_alerts_waiting_idx ON pay.team_alerts (kind, created_at) WHERE sent_at IS NULL;
CREATE INDEX team_alerts_sent_idx ON pay.team_alerts (kind, sent_at) WHERE sent_at IS NOT NULL;
COMMENT ON TABLE pay.team_alerts IS 'เรื่องเงินที่ admin ต้องรู้ 1 เรื่อง (0125) · เรื่องเดียวกันมีแถวเดียว จึงแจ้งครั้งเดียว · เกิดในธุรกรรมเดียวกับเรื่องนั้น · อีเมล 1 ฉบับรวมทุกเรื่องชนิดเดียวกันที่ยังไม่ได้ส่ง · ไม่มีข้อมูลลูกค้า · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.team_alerts.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.team_alerts.kind IS 'review = เงินรอตรวจ · refund = การคืนที่ต้องให้คนทำ · approval = รออนุมัติ รวมที่ชนเพดาน · paused = พักการส่ง · dispute = ลูกค้าโต้แย้ง · books = เทียบยอดไม่ตรง · unread = เรื่องที่อ่านไม่ออก · stuck = งานเงินค้าง · decided = มีคนตัดสินแล้ว · false_message = การแจ้งปลอม';
COMMENT ON COLUMN pay.team_alerts.what IS 'เรื่องอะไรในชนิดนั้น เป็นรหัส';
COMMENT ON COLUMN pay.team_alerts.key IS 'เรื่องไหน ไม่ซ้ำในชนิดเดียวกัน';
COMMENT ON COLUMN pay.team_alerts.times IS 'กี่ครั้ง (การแจ้งปลอม)';
COMMENT ON COLUMN pay.team_alerts.amount IS 'ยอด (สตางค์) · Null = ไม่มี';
COMMENT ON COLUMN pay.team_alerts.booking_ref IS 'เลขการจอง · Null = ไม่รู้หรือไม่เกี่ยว';
COMMENT ON COLUMN pay.team_alerts.sent_at IS 'อยู่ในอีเมลที่ส่งเมื่อ · Null = ยังไม่ได้ส่ง';
COMMENT ON COLUMN pay.team_alerts.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.team_alerts.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.team_alerts.created_at IS 'เกิดเมื่อ';
COMMENT ON COLUMN pay.team_alerts.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.team_alerts.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.team_alerts.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER team_alerts_touch BEFORE UPDATE ON pay.team_alerts FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

CREATE FUNCTION pay.alert(p_kind text, p_what text, p_key text, p_amount bigint DEFAULT NULL, p_ref text DEFAULT NULL) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO pay.team_alerts (kind, what, key, amount, booking_ref) VALUES (p_kind, p_what, left(p_key, 200), p_amount, p_ref) ON CONFLICT (kind, key) DO NOTHING $$;
COMMENT ON FUNCTION pay.alert(text, text, text, bigint, text) IS 'จดเรื่องที่ admin ต้องรู้ เรื่องเดียวกันครั้งเดียว (0125)';

/* การคืนมาถึงจุดที่ต้องให้คนทำ */
CREATE FUNCTION pay.alert_send() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_kind text; v_what text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status AND NEW.stop_reason IS NOT DISTINCT FROM OLD.stop_reason THEN RETURN NULL; END IF;
  IF NEW.status IN ('succeeded', 'failed', 'cancelled') OR NEW.stop_reason = 'closed' THEN RETURN NULL; END IF;
  IF NEW.stop_reason = 'disputed' THEN v_kind := 'dispute'; v_what := 'before_refund';
  ELSIF NEW.status = 'manual' THEN v_kind := 'refund'; v_what := CASE WHEN NEW.stop_reason = 'cannot' THEN 'manual_cannot' ELSE 'manual' END;
  ELSIF NEW.stop_reason IS NOT NULL THEN v_kind := 'refund'; v_what := NEW.stop_reason;
  ELSIF NEW.status = 'unknown' THEN v_kind := 'refund'; v_what := 'unknown';
  ELSIF NEW.status = 'needs_approval' THEN v_kind := 'approval'; v_what := coalesce(NEW.needs_people, 'over_cap'); END IF;
  IF v_kind IS NOT NULL THEN PERFORM pay.alert(v_kind, v_what, NEW.id || '|' || v_what, NEW.amount, (SELECT ref_no FROM booking.bookings WHERE id = NEW.booking_id)); END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.alert_send() IS 'การคืนที่ต้องให้คนทำ admin ต้องรู้ (0125)';
CREATE TRIGGER fee_refund_sends_alert AFTER INSERT OR UPDATE OF status, stop_reason ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.alert_send();

/* เรื่องเงินที่ลงประวัติว่าต้องให้คนตรวจ */
CREATE FUNCTION pay.alert_note() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_kind text; v_what text := substr(NEW.action, 9); v_key text := coalesce(NEW.entity_id, '') || '|' || substr(NEW.action, 9); v_times int := (NEW.after ->> 'times')::int;
BEGIN
  v_kind := CASE NEW.action WHEN 'payment.review' THEN 'review' WHEN 'payment.refund_not_planned' THEN 'refund' WHEN 'payment.refund_conflict' THEN 'refund' WHEN 'payment.refund_not_ours' THEN 'refund'
    WHEN 'payment.doubtful' THEN 'unread' WHEN 'payment.message_unread' THEN 'unread' WHEN 'payment.message_differs' THEN 'unread' WHEN 'payment.stuck' THEN 'stuck' WHEN 'payment.link_refused' THEN 'stuck' WHEN 'payment.link_left_open' THEN 'stuck'
    WHEN 'payment.sending_paused' THEN 'paused' WHEN 'payment.disputed' THEN 'dispute' WHEN 'payment.decided' THEN 'decided' END;
  /* การโต้แย้งที่หยุดการคืนไว้แล้ว แจ้งจากการคืนนั้น (pay.alert_send) ไม่แจ้งสองครั้ง */
  IF NEW.action = 'payment.disputed' AND (NEW.entity_type <> 'pay.fee_charges' OR ((NEW.after ->> 'refunded')::bigint = 0 AND EXISTS (SELECT 1 FROM pay.fee_refund_sends s WHERE s.fee_charge_id = NEW.entity_id::uuid AND s.stop_reason = 'disputed'))) THEN RETURN NULL; END IF;
  IF v_kind IS NULL OR (v_kind = 'decided' AND NEW.after ->> 'what' IN ('check', 'number')) THEN RETURN NULL; END IF;
  IF v_kind = 'paused' THEN IF v_times <> 1 AND v_times % 6 <> 0 THEN RETURN NULL; END IF; v_key := v_key || '|' || NEW.id; END IF;   -- พักต่อเนื่อง: ครั้งแรก แล้วราววันละครั้ง
  IF v_kind IN ('decided', 'dispute') OR NEW.action = 'payment.message_differs' THEN v_key := v_key || '|' || NEW.id; END IF;
  PERFORM pay.alert(v_kind, CASE WHEN v_kind = 'decided' THEN 'decided_' || (NEW.after ->> 'what') WHEN v_kind = 'dispute' AND (NEW.after ->> 'refunded')::bigint > 0 THEN 'after_refund' ELSE v_what END, v_key,
    CASE WHEN NEW.after ->> 'amount' ~ '^\d{1,15}$' THEN (NEW.after ->> 'amount')::bigint WHEN NEW.after ->> 'owed' ~ '^\d{1,15}$' THEN (NEW.after ->> 'owed')::bigint END, NEW.after ->> 'booking');
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.alert_note() IS 'เรื่องเงินในประวัติที่ admin ต้องรู้ (0125)';
CREATE TRIGGER audit_log_money_alert AFTER INSERT ON sys.audit_log FOR EACH ROW WHEN (NEW.action LIKE 'payment.%') EXECUTE FUNCTION pay.alert_note();
CREATE FUNCTION pay.alert_diff() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pay.alert('books', NEW.kind, NEW.id::text, coalesce(NEW.theirs, NEW.ours), (SELECT b.ref_no FROM pay.fee_charges c JOIN pay.fee_links l ON l.id = c.link_id JOIN booking.bookings b ON b.id = l.booking_id WHERE c.id = NEW.fee_charge_id));
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.alert_diff() IS 'เทียบยอดไม่ตรง admin ต้องรู้ (0125)';
CREATE TRIGGER book_diffs_alert AFTER INSERT ON pay.book_diffs FOR EACH ROW EXECUTE FUNCTION pay.alert_diff();

/* การแจ้งที่ลายเซ็นไม่ถูก: นับรวมทุกเครื่องในแถวที่ยังไม่ได้ส่ง */
CREATE FUNCTION pay.false_messages(p_n int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_n IS NULL OR p_n < 1 THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pay.false_messages', 0));
  UPDATE pay.team_alerts SET times = least(times::bigint + p_n, 2000000000)::int WHERE kind = 'false_message' AND sent_at IS NULL;
  IF NOT FOUND THEN INSERT INTO pay.team_alerts (kind, what, key, times) VALUES ('false_message', 'false_message', uuidv7()::text, p_n); END IF;
END $$;
COMMENT ON FUNCTION pay.false_messages(int) IS 'นับการแจ้งปลอม (0125)';

/* ตัวทำงานเงินบอกว่ายังทำงานอยู่ · เงียบเกิน 10 นาที = ค้าง */
CREATE TABLE pay.runner_beats (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  mode text NOT NULL UNIQUE CHECK (mode IN ('mock', 'playground', 'live')),
  beat_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE pay.runner_beats IS 'ตัวทำงานเงินทำครบรอบล่าสุดเมื่อไร 1 แถวต่อโหมด นับรวมทุกเครื่อง (0125) · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.runner_beats.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.runner_beats.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.runner_beats.beat_at IS 'ทำครบรอบล่าสุดเมื่อ';
COMMENT ON COLUMN pay.runner_beats.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.runner_beats.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.runner_beats.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.runner_beats.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.runner_beats.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.runner_beats.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER runner_beats_touch BEFORE UPDATE ON pay.runner_beats FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE FUNCTION pay.runner_quiet(p_mode text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_at timestamptz;
BEGIN
  INSERT INTO pay.runner_beats (mode) VALUES (p_mode) ON CONFLICT (mode) DO NOTHING;   -- ครั้งแรก: เริ่มนับจากนี้
  SELECT beat_at INTO v_at FROM pay.runner_beats WHERE mode = p_mode;
  IF v_at > clock_timestamp() - interval '10 minutes' THEN RETURN false; END IF;
  PERFORM pay.alert('stuck', 'runner', p_mode || '|' || v_at);
  RETURN true;
END $$;
COMMENT ON FUNCTION pay.runner_quiet(text) IS 'ตัวทำงานเงินเงียบเกิน 10 นาทีไหม ใช่แล้วเตือน 1 ครั้งต่อการค้าง 1 ครั้ง (0125)';

/* ส่งที่รออยู่: ชนิดละไม่เกิน 1 ฉบับต่อ 10 นาที (การแจ้งปลอม 1 ชั่วโมง) เรื่องแรกของชนิดส่งทันที · ทุกเรื่องที่รวมอยู่ถูกจดว่าส่งแล้วในธุรกรรมเดียวกัน → กี่ฉบับ */
CREATE FUNCTION pay.send_alerts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k record; v_ids uuid[]; n int := 0; p jsonb;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('pay.send_alerts', 0)) THEN RETURN 0; END IF;
  FOR k IN SELECT a.kind FROM pay.team_alerts a WHERE a.sent_at IS NULL GROUP BY a.kind
     HAVING NOT EXISTS (SELECT 1 FROM pay.team_alerts x WHERE x.kind = a.kind AND x.sent_at > clock_timestamp() - CASE a.kind WHEN 'false_message' THEN interval '1 hour' ELSE interval '10 minutes' END) ORDER BY a.kind LOOP
    SELECT array_agg(w.id ORDER BY w.created_at, w.id) INTO v_ids FROM (SELECT id, created_at FROM pay.team_alerts WHERE kind = k.kind AND sent_at IS NULL FOR UPDATE) w;
    SELECT jsonb_build_object('kind', k.kind, 'count', count(*), 'times', sum(a.times), 'total', coalesce(sum(a.amount), 0),
        'what', (SELECT jsonb_agg(jsonb_build_object('what', y.what, 'n', y.n) ORDER BY y.what) FROM (SELECT what, count(*) AS n FROM pay.team_alerts WHERE id = ANY (v_ids) GROUP BY what) y),
        'items', (SELECT jsonb_agg(jsonb_build_object('what', y.what, 'amount', y.amount, 'ref', y.booking_ref) ORDER BY y.created_at, y.id) FROM (SELECT * FROM pay.team_alerts WHERE id = ANY (v_ids) ORDER BY created_at, id LIMIT 20) y))
      INTO p FROM pay.team_alerts a WHERE a.id = ANY (v_ids);
    PERFORM sys.tell_admins('email.staff_money_alert', p);
    INSERT INTO core.notifications (user_id, kind, title, body, link, event)
    SELECT u.id, 'system', CASE WHEN u.language = 'en' THEN t.en ELSE t.th END, CASE WHEN u.language = 'en' THEN cardinality(v_ids) || ' new · open Money in the back office' ELSE 'มี ' || cardinality(v_ids) || ' เรื่องใหม่ · เปิดหลังบ้านส่วนการเงิน' END, NULL, 'money_' || k.kind
      FROM core.platform_staff s JOIN core.users u ON u.id = s.user_id AND u.archived_at IS NULL, pay.alert_title(k.kind) t WHERE s.role = 'admin' AND s.archived_at IS NULL;
    UPDATE pay.team_alerts SET sent_at = clock_timestamp() WHERE id = ANY (v_ids);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.send_alerts() IS 'อีเมลและกระดิ่งถึง admin เรื่องเงินที่รออยู่ รวมตามชนิด (0125)';
CREATE FUNCTION pay.alert_title(p_kind text) RETURNS TABLE (th text, en text) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT x.th, x.en FROM (VALUES ('review', 'มีเงินเข้าที่รอคนตรวจ', 'Money came in that needs checking'), ('refund', 'มีการคืนเงินที่ต้องให้คนทำ', 'Refunds need a person'), ('approval', 'มีเงินออกรออนุมัติ', 'Money going out waits for approval'),
    ('paused', 'พักการส่งเงินคืน', 'Refunds are paused'), ('dispute', 'ลูกค้าโต้แย้งรายการกับธนาคาร', 'A customer disputed a payment'), ('books', 'เทียบยอดกับผู้ให้บริการไม่ตรง', 'The books do not match the provider''s'), ('unread', 'มีเรื่องจากผู้ให้บริการที่ระบบอ่านไม่ออก', 'Something from the provider could not be read'),
    ('stuck', 'งานเรื่องเงินค้าง', 'Payment work is stuck'), ('decided', 'มีการตัดสินเรื่องเงิน', 'A decision about money was made'), ('false_message', 'มีการแจ้งปลอมส่งเข้ามา', 'False payment messages came in')) AS x (kind, th, en) WHERE x.kind = p_kind $$;
COMMENT ON FUNCTION pay.alert_title(text) IS 'หัวข้อของการเตือนแต่ละชนิด (0125)';

-- ที่รอคนอยู่ก่อนหน้านี้ก็ต้องแจ้ง
INSERT INTO pay.team_alerts (kind, what, key, amount, booking_ref)
SELECT x.kind, x.what, x.id || '|' || x.what, x.amount, b.ref_no FROM (
  SELECT s.id, s.amount, s.booking_id, CASE WHEN s.stop_reason = 'disputed' THEN 'dispute' WHEN s.status = 'needs_approval' AND s.stop_reason IS NULL THEN 'approval' ELSE 'refund' END AS kind,
         CASE WHEN s.stop_reason = 'disputed' THEN 'before_refund' WHEN s.status = 'manual' THEN CASE WHEN s.stop_reason = 'cannot' THEN 'manual_cannot' ELSE 'manual' END WHEN s.stop_reason IS NOT NULL THEN s.stop_reason WHEN s.status = 'unknown' THEN 'unknown' ELSE coalesce(s.needs_people, 'over_cap') END AS what
    FROM pay.fee_refund_sends s WHERE s.status NOT IN ('succeeded', 'failed', 'cancelled') AND s.stop_reason IS DISTINCT FROM 'closed' AND (s.stop_reason IS NOT NULL OR s.status IN ('manual', 'unknown', 'needs_approval'))
  UNION ALL SELECT c.id, c.amount, l.booking_id, 'review', 'review' FROM pay.fee_charges c LEFT JOIN pay.fee_links l ON l.id = c.link_id WHERE c.outcome = 'review') x LEFT JOIN booking.bookings b ON b.id = x.booking_id;

-- ---------- ใครทำอะไรได้ ----------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['book_runs', 'book_diffs', 'team_alerts', 'runner_beats'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON pay.%I FOR EACH ROW EXECUTE FUNCTION pay.never_delete()', t || '_kept', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON pay.%I FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete()', t || '_not_emptied', t);
    EXECUTE format('ALTER TABLE pay.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON pay.%I TO chounngang_worker, chounngang_admin', t);
  END LOOP;
END $$;
GRANT INSERT (provider, mode, day), UPDATE (status, pass, next_offset, total, unread, tries, last_error, lease_until) ON pay.book_runs TO chounngang_worker;
GRANT INSERT (mode), UPDATE (beat_at) ON pay.runner_beats TO chounngang_worker;
REVOKE ALL ON FUNCTION pay.match_books(uuid), pay.note_dispute(uuid, text), pay.alert(text, text, text, bigint, text), pay.alert_send(), pay.alert_note(), pay.alert_diff(), pay.false_messages(int), pay.runner_quiet(text), pay.send_alerts(), pay.alert_title(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.today(), pay.match_books(uuid), pay.note_dispute(uuid, text), pay.false_messages(int), pay.runner_quiet(text), pay.send_alerts() TO chounngang_worker;

COMMIT;
