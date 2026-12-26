-- 0122 ส่งเงินคืน (KickRent รอบ 2 · สเปกข้อ 3.3, 3.13 ข้อ 2 และ 3.15) · ใช้กับสมุดบัญชี 0120
--   1) ค่าตั้ง money.refund_days: จ่ายมาเกินกี่วันแล้วคืนผ่านผู้ให้บริการไม่ได้
--   2) pay.fee_refund_plans: คำตัดสินว่าต้องคืน (booking.fee_refunds) แตกเป็นเงินก้อนไหนบ้าง ครั้งเดียวต่อ 1 รายการ รวมรายการที่เกิดก่อนหน้านี้
--   3) การคืน 1 รายการจำได้ว่าเคยไม่รู้ผลไหม หยุดเพราะอะไร และบอกลูกค้าแล้วหรือยัง
--   4) pay.begin_refund: ที่เดียวที่ตอบว่าส่งตอนนี้ได้ไหม ถามก่อนส่งทุกครั้ง รวมครั้งที่ส่งซ้ำด้วยกุญแจเดิม
--   5) pay.refund_again: ไม่ผ่านแน่นอนแล้วสร้างรายการแทนในธุรกรรมเดียวกัน ไม่เกิน 3 ครั้ง
--   6) pay.refund_pauses: ผู้ให้บริการมีปัญหาหลายรายการติดกัน พักการส่งทั้งหมดชั่วคราว
--   7) คนที่เพิ่งได้เป็นแอดมินอนุมัติไม่ได้ 7 วัน ถอดแล้วเพิ่มกลับนับใหม่ และคำอนุมัติเดิมไม่นับ
--   8) pay.refund_items: เงินที่ต้องคืนทุกบาทอยู่ที่ไหน ที่เดียวที่หลังบ้านและหน้าลูกค้าอ่าน
--   ลำดับการล็อก: เงินที่เข้า → การคืน → วัน (เหมือน 0120) · ไม่ล็อกการจอง

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE booking.fee_refunds, core.users IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.fee_refund_sends, pay.fee_refund_approvals, sys.settings, core.platform_staff IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('money.refund_days', 'booking', 'คืนผ่านผู้ให้บริการได้กี่วัน', 'นับวันตามเวลาไทยจากวันที่ลูกค้าจ่าย แยกแต่ละก้อน · ครบจำนวนวันนี้พอดียังคืนผ่านผู้ให้บริการ เกินแล้วรอทีมงานโอนเอง', 'integer', '60', '60', 1, 365, 'วัน', 24);
ALTER TABLE sys.settings DROP CONSTRAINT settings_money, ADD CONSTRAINT settings_money CHECK (CASE
  WHEN key IN ('money.collect_on', 'money.send_on') THEN jsonb_typeof(value) = 'boolean'
  WHEN key = 'money.refund_day_cap' THEN jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^(0|[1-9][0-9]{0,7})$'
  WHEN key = 'money.late_minutes' THEN jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^(0|[1-9][0-9]{0,3})$'
  WHEN key = 'money.refund_days' THEN jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^[1-9][0-9]{0,2}$'
  ELSE true END);

-- ---------- 2) ----------
CREATE TABLE pay.fee_refund_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  fee_refund_id uuid NOT NULL UNIQUE REFERENCES booking.fee_refunds (id) ON DELETE RESTRICT,
  state text NOT NULL CHECK (state IN ('planned', 'amount', 'disputed')),
  real_amount bigint NOT NULL CHECK (real_amount >= 0),
  simulated_amount bigint NOT NULL CHECK (simulated_amount >= 0),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE pay.fee_refund_plans IS 'คำตัดสินว่าต้องคืน 1 รายการ แตกเป็นเงินก้อนไหนบ้าง (0122) · ไม่มีแถว = ยังไม่ได้วาง งานเบื้องหลังหยิบมาวางเอง · เขียนผ่าน pay.plan_refund เท่านั้น · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_refund_plans.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.fee_refund_plans.fee_refund_id IS 'คำตัดสินว่าต้องคืน';
COMMENT ON COLUMN pay.fee_refund_plans.state IS 'planned = วางแล้ว · amount = ยอดเงินที่เข้าไม่ตรงกับยอดที่ต้องคืน ไม่ได้วาง รอคนตรวจ · disputed = ลูกค้าโต้แย้งกับธนาคารแล้ว ไม่ได้วาง รอคนตัดสิน';
COMMENT ON COLUMN pay.fee_refund_plans.real_amount IS 'ยอดที่เข้าผ่านผู้ให้บริการจริง (สตางค์) · มีรายการคืนใน pay.fee_refund_sends ครบยอดนี้เสมอเมื่อ state = planned';
COMMENT ON COLUMN pay.fee_refund_plans.simulated_amount IS 'ยอดที่จ่ายจำลอง (สตางค์) ไม่มีเงินจริง จึงไม่มีอะไรให้ส่ง';
COMMENT ON COLUMN pay.fee_refund_plans.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.fee_refund_plans.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.fee_refund_plans.created_at IS 'วางเมื่อ';
COMMENT ON COLUMN pay.fee_refund_plans.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_refund_plans.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_refund_plans.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER fee_refund_plans_1_guard BEFORE UPDATE ON pay.fee_refund_plans FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', 'state', '', '', '');
CREATE TRIGGER fee_refund_plans_touch BEFORE UPDATE ON pay.fee_refund_plans FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- 3) ----------
ALTER TABLE pay.fee_refund_sends
  ADD COLUMN doubt boolean NOT NULL DEFAULT false,
  ADD COLUMN doubt_try smallint,
  ADD COLUMN stop_reason text CHECK (stop_reason IN ('disputed', 'mismatch', 'failed_three', 'over_days', 'cannot')),
  ADD COLUMN fail_reason text CHECK (fail_reason IN ('failed', 'refused', 'cannot', 'shared', 'not_sent')),
  ADD COLUMN told_at timestamptz,
  ADD CONSTRAINT fee_refund_sends_doubt CHECK (doubt = (doubt_try IS NOT NULL));
COMMENT ON COLUMN pay.fee_refund_sends.doubt IS 'เคยส่งแล้วไม่รู้ผล: อาจคืนไปแล้ว จึงสรุปว่าไม่ได้คืนจากคำปฏิเสธครั้งต่อมาไม่ได้ · ตั้งก่อนส่งทุกครั้ง ดับกลางทางจึงนับว่าไม่รู้ผล · ตั้งและลบได้เฉพาะ pay.begin_refund และ pay.refund_answered';
COMMENT ON COLUMN pay.fee_refund_sends.doubt_try IS 'ครั้งแรกที่ยังไม่รู้ผล (เลขเดียวกับ attempts) · ลบได้เฉพาะเมื่อผลของครั้งนั้นเองบอกว่าไม่ได้คืน และไม่มีใครเริ่มส่งอีกหลังครั้งนั้น';
COMMENT ON COLUMN pay.fee_refund_sends.stop_reason IS 'หยุดรอคนเพราะอะไร · disputed = ลูกค้าโต้แย้งกับธนาคาร · mismatch = ผลที่ได้ไม่ตรงกับที่ส่ง · failed_three = ไม่ผ่านครบ 3 ครั้ง · over_days = จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้ · cannot = ผู้ให้บริการไม่ให้คืนครบ 3 ครั้ง คนต้องยืนยันก่อนว่าคืนไม่ได้จริง · Null = ระบบทำต่อเอง';
COMMENT ON COLUMN pay.fee_refund_sends.fail_reason IS 'จบแบบไม่ได้คืนเพราะอะไร · failed = ผู้ให้บริการแจ้งว่าไม่ผ่าน · refused = ไม่รับคำขอ · cannot = ไม่รับคำขอ บอกว่ายังไม่ให้คืนรายการนี้ · shared = ไม่รับคำขอระหว่างที่มีปัญหาหลายก้อนติดกัน ไม่นับเป็นครั้งที่ไม่ผ่าน · not_sent = ไม่เคยส่งถึง ไม่นับเป็นครั้งที่ไม่ผ่าน';
COMMENT ON COLUMN pay.fee_refund_sends.told_at IS 'บอกลูกค้าว่าส่งเงินคืนแล้วเมื่อ · Null = ยังไม่ได้บอก';
COMMENT ON COLUMN pay.fee_refund_sends.lease_until IS 'ทำต่อได้ตั้งแต่เมื่อไร · เลื่อนออกทุกครั้งที่หยิบไปทำ ดับกลางทางจึงมีคนหยิบต่อ · Null = ทำได้เลย';
CREATE INDEX fee_refund_sends_turn_idx ON pay.fee_refund_sends (lease_until) WHERE stop_reason IS NULL AND status IN ('planned', 'ready', 'sending', 'sent', 'unknown');
CREATE INDEX fee_refund_sends_untold_idx ON pay.fee_refund_sends (finished_at) WHERE status = 'succeeded' AND told_at IS NULL;
DROP TRIGGER fee_refund_sends_1_guard ON pay.fee_refund_sends;
CREATE TRIGGER fee_refund_sends_1_guard BEFORE INSERT OR UPDATE ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'lease_until attempts last_error doubt doubt_try stop_reason', 'provider_refund_id told_at fail_reason', 'authorised_via authorised_at cap_day queued_at', 'status', 'planned',
  'planned!needs_approval planned!ready needs_approval!ready ready!needs_approval ready>sending sending>sent sending>succeeded sending>failed sending>unknown sent>succeeded sent>failed unknown>sent unknown>succeeded unknown!failed planned>cancelled needs_approval>cancelled ready>cancelled planned>manual needs_approval>manual ready>manual');
GRANT UPDATE (stop_reason, told_at) ON pay.fee_refund_sends TO chounngang_worker;
REVOKE UPDATE (attempts) ON pay.fee_refund_sends FROM chounngang_worker;   -- เลขครั้งเป็นของฐานข้อมูล

/* วางการคืนของ 1 คำตัดสิน → planned · amount · disputed · Null = ไม่มีรายการนี้ · เรียกซ้ำหรือพร้อมกันได้ผลเดิม
   เงินอยู่กับการจองที่จ่าย การจองที่ย้ายร้านจึงเดินย้อนกลับไปทั้งสาย · ส่วนที่เกินวันต่อฟรีเป็นการจองของตัวเอง ไม่อยู่ในสาย
   ยอดเงินจริงบวกยอดจำลองต้องเท่ากับยอดที่ต้องคืน และทุกก้อนต้องยังไม่ถูกคืน ไม่อย่างนั้นไม่วางเลยสักก้อน */
CREATE FUNCTION pay.plan_refund(p_refund uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r booking.fee_refunds; f booking.booking_fees; c pay.fee_charges; v_line uuid[]; v_targets uuid[]; v_later bigint; v_pretend bigint; v_real bigint := 0; v_state text := 'planned'; n int := 0;
BEGIN
  SELECT * INTO r FROM booking.fee_refunds WHERE id = p_refund FOR UPDATE;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT state INTO v_state FROM pay.fee_refund_plans WHERE fee_refund_id = p_refund;
  IF FOUND THEN RETURN v_state; END IF;
  v_state := 'planned';
  WITH RECURSIVE line AS (SELECT r.booking_id AS id UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id) SELECT array_agg(id) INTO v_line FROM line;
  SELECT * INTO f FROM booking.booking_fees WHERE booking_id = r.booking_id;
  SELECT coalesce(sum(due_amount), 0), coalesce(sum(due_amount) FILTER (WHERE paid_via = 'simulated'), 0) INTO v_later, v_pretend FROM booking.date_changes WHERE booking_id = ANY (v_line) AND status = 'paid';
  IF f.paid_via = 'simulated' THEN v_pretend := v_pretend + f.paid_amount - v_later; END IF;   -- ก้อนแรก = ที่จ่ายรวม ลบส่วนต่างที่จ่ายทีหลัง
  v_targets := v_line || ARRAY(SELECT id FROM booking.date_changes WHERE booking_id = ANY (v_line));
  FOR c IN SELECT * FROM pay.fee_charges WHERE target_id = ANY (v_targets) AND outcome = 'applied' ORDER BY id FOR UPDATE LOOP
    v_real := v_real + c.amount; n := n + 1;
    IF c.charged_back_at IS NOT NULL THEN v_state := 'disputed'; ELSIF c.refund_amount <> 0 AND v_state = 'planned' THEN v_state := 'amount'; END IF;
  END LOOP;
  IF v_state = 'planned' AND (v_pretend < 0 OR v_real + v_pretend <> r.amount) THEN v_state := 'amount'; END IF;
  INSERT INTO pay.fee_refund_plans (fee_refund_id, state, real_amount, simulated_amount) VALUES (p_refund, v_state, v_real, greatest(v_pretend, 0));
  IF v_state = 'planned' THEN
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, reason, amount)
    SELECT x.provider, x.mode, x.id, r.booking_id, r.id, 'cancelled', x.amount FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied' ORDER BY x.id;
  ELSE
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_not_planned', 'booking.fee_refunds', r.id::text, 'risky', jsonb_build_object('why', v_state, 'owed', r.amount, 'real', v_real, 'simulated', v_pretend, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = r.booking_id)),
            CASE v_state WHEN 'disputed' THEN 'ลูกค้าโต้แย้งรายการนี้กับธนาคารแล้ว ระบบไม่คืนซ้ำ ต้องให้คนตัดสิน' ELSE 'ยอดเงินที่เข้าไม่ตรงกับยอดที่ต้องคืน ระบบไม่ส่งคืนเอง ต้องให้คนตรวจ' END, 'worker:payments');
  END IF;
  RETURN v_state;
END $$;
COMMENT ON FUNCTION pay.plan_refund(uuid) IS 'วางรายการคืนของ 1 คำตัดสิน ทีละก้อน ครั้งเดียว (0122)';

/* วางทุกคำตัดสินที่ยังไม่มีแผน และย้ายที่จ่ายมานานเกินไปรอทีมงานโอนเอง → ทำไปกี่รายการ · รายการที่มีปัญหาไม่กั้นรายการอื่น */
CREATE FUNCTION pay.plan_refunds() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid; n int := 0; m int;
BEGIN
  FOR v_id IN SELECT r.id FROM booking.fee_refunds r WHERE NOT EXISTS (SELECT 1 FROM pay.fee_refund_plans p WHERE p.fee_refund_id = r.id) ORDER BY r.id LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      PERFORM pay.plan_refund(v_id); n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'pay.plan_refunds %: %', v_id, SQLERRM;
    END;
  END LOOP;
  FOR v_id IN SELECT s.id FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND pay.too_old(c.paid_at) ORDER BY s.id LIMIT 200 LOOP
    PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = v_id) FOR UPDATE;
    UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = 'over_days' WHERE id = v_id AND status IN ('planned', 'needs_approval', 'ready') AND stop_reason IS NULL;
    GET DIAGNOSTICS m = ROW_COUNT; n := n + m;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.plan_refunds() IS 'วางการคืนที่ยังไม่ได้วาง และย้ายที่จ่ายมานานเกินไปรอทีมงานโอนเอง (0122)';
/* จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้แล้วหรือยัง นับเป็นวันตามเวลาไทย ครบพอดียังไม่เกิน */
CREATE FUNCTION pay.too_old(p_paid timestamptz) RETURNS boolean LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT pay.today() - (p_paid AT TIME ZONE 'Asia/Bangkok')::date > coalesce((SELECT (value #>> '{}')::int FROM sys.settings WHERE key = 'money.refund_days' AND archived_at IS NULL), 60) $$;
COMMENT ON FUNCTION pay.too_old(timestamptz) IS 'จ่ายมาเกิน money.refund_days วันแล้วหรือยัง (0122)';

-- ---------- 6) ----------
CREATE TABLE pay.refund_pauses (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  mode text NOT NULL UNIQUE CHECK (mode IN ('mock', 'playground', 'live')),
  charge_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(charge_ids) <= 3),
  paused_until timestamptz,
  times integer NOT NULL DEFAULT 0 CHECK (times >= 0),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE pay.refund_pauses IS 'การพักส่งเงินคืนชั่วคราว 1 แถวต่อโหมด (0122) · ผู้ให้บริการไม่รับหรือไม่ตอบ 3 ก้อนติดกัน เช่น ยอดคงเหลือไม่พอ = พักทั้งหมด แล้วลองทีละรายการ · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.refund_pauses.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.refund_pauses.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.refund_pauses.charge_ids IS 'เงินก้อนไหนบ้างที่มีปัญหาติดกัน (pay.fee_charges.id) · ก้อนเดิมลองใหม่ไม่นับซ้ำ · ครบ 3 ก้อน = ถือว่าเป็นปัญหาร่วม จนกว่าผู้ให้บริการจะรับสักก้อน แล้วกลับเป็นว่าง';
COMMENT ON COLUMN pay.refund_pauses.paused_until IS 'พักถึงเมื่อไร · Null = ไม่ได้พัก';
COMMENT ON COLUMN pay.refund_pauses.times IS 'พักมาแล้วกี่รอบติดกัน แต่ละรอบนานขึ้น';
COMMENT ON COLUMN pay.refund_pauses.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.refund_pauses.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.refund_pauses.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.refund_pauses.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.refund_pauses.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.refund_pauses.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER refund_pauses_touch BEFORE UPDATE ON pay.refund_pauses FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

/* ผู้ให้บริการไม่รับหรือไม่ตอบ ซึ่งอาจไม่ใช่เรื่องของก้อนนี้ → true เมื่อเพิ่งพัก · นับตามก้อนเงิน ก้อนเดียวที่ลองใหม่กี่ครั้งก็นับ 1 จึงไม่พักของคนอื่น
   ครบ 3 ก้อนพัก 15 นาที แล้วเท่าตัวทุกรอบ ไม่เกิน 4 ชั่วโมง */
CREATE FUNCTION pay.refund_trouble(p_send uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  p pay.refund_pauses; v_mode text; v_charge uuid;
BEGIN
  SELECT mode, fee_charge_id INTO v_mode, v_charge FROM pay.fee_refund_sends WHERE id = p_send;
  INSERT INTO pay.refund_pauses (mode) VALUES (v_mode) ON CONFLICT (mode) DO NOTHING;
  SELECT * INTO p FROM pay.refund_pauses WHERE mode = v_mode FOR UPDATE;
  IF cardinality(p.charge_ids) < 3 AND v_charge <> ALL (p.charge_ids) THEN p.charge_ids := p.charge_ids || v_charge; END IF;
  IF cardinality(p.charge_ids) < 3 OR p.paused_until > clock_timestamp() THEN
    UPDATE pay.refund_pauses SET charge_ids = p.charge_ids WHERE mode = v_mode;
    RETURN false;
  END IF;
  UPDATE pay.refund_pauses SET charge_ids = p.charge_ids, paused_until = clock_timestamp() + least(interval '15 minutes' * power(2, least(p.times, 4)), interval '4 hours'), times = p.times + 1 WHERE mode = v_mode;
  INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name) VALUES ('payment.sending_paused', 'pay.refund_pauses', p.id::text, 'risky', jsonb_build_object('mode', v_mode, 'times', p.times + 1),
    'ผู้ให้บริการไม่รับหรือไม่ตอบการคืนหลายก้อนติดกัน พักการส่งไว้ชั่วคราว ตรวจว่ายอดคงเหลือพอหรือกุญแจยังใช้ได้', 'worker:payments');
  RETURN true;
END $$;
COMMENT ON FUNCTION pay.refund_trouble(uuid) IS 'นับก้อนที่ผู้ให้บริการไม่รับหรือไม่ตอบ ครบ 3 ก้อนติดกันพักการส่งทั้งหมด (0122)';
CREATE FUNCTION pay.refund_fine(p_send uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE pay.refund_pauses SET charge_ids = '{}', paused_until = NULL, times = 0 WHERE mode = (SELECT mode FROM pay.fee_refund_sends WHERE id = p_send) AND (charge_ids <> '{}' OR paused_until IS NOT NULL) $$;
COMMENT ON FUNCTION pay.refund_fine(uuid) IS 'ผู้ให้บริการรับรายการนี้แล้ว เลิกพักการส่ง (0122)';

-- ---------- 5) ----------
/* รายการนี้ไม่ได้คืนแน่นอน: จบ และสร้างรายการแทนในธุรกรรมเดียวกัน → รหัสของรายการแทน · Null = จบไปก่อนแล้ว
     failed, refused, cannot  ลองใหม่ด้วยกุญแจใหม่ นับรวมไม่เกิน 3 ครั้ง ครบแล้วรายการแทนหยุดรอทีมงาน · cannot = ผู้ให้บริการบอกว่ายังไม่ให้คืน ซึ่งอาจเป็นยอดคงเหลือไม่พอ จึงไม่ย้ายไปโอนเองให้
                      ไม่รับคำขอ (refused, cannot) ระหว่างปัญหาร่วม (pay.refund_pauses ครบ 3 ก้อน) ไม่ใช่ความผิดของก้อนนี้: จดเป็น shared ไม่นับ ลองต่อจนผู้ให้บริการรับ
     not_sent         คำขอไม่เคยถูกรับ ไม่นับเป็นครั้งที่ไม่ผ่าน
   เคยไม่รู้ผลแล้ว หรือมีคนเริ่มส่งอีกหลังครั้งที่ p_try สรุปว่าไม่ได้คืนได้เฉพาะเมื่อผู้ให้บริการแจ้งผลของรายการนั้นเอง (มีเลขการคืน) */
CREATE FUNCTION pay.refund_again(p_send uuid, p_why text, p_provider_refund text DEFAULT NULL, p_try int DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_id uuid; n int; v_shared boolean;
BEGIN
  PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.status IN ('succeeded', 'failed', 'cancelled') THEN RETURN NULL; END IF;
  IF s.status NOT IN ('sending', 'sent', 'unknown') THEN RAISE EXCEPTION 'refund_not_sent' USING ERRCODE = '23514'; END IF;
  IF (s.doubt OR s.status <> 'sending' OR p_try IS DISTINCT FROM s.attempts::int) AND (p_why <> 'failed' OR coalesce(p_provider_refund, s.provider_refund_id) IS NULL) THEN RAISE EXCEPTION 'refund_in_doubt' USING ERRCODE = '23514'; END IF;
  v_shared := p_why IN ('refused', 'cannot') AND EXISTS (SELECT 1 FROM pay.refund_pauses WHERE mode = s.mode AND cardinality(charge_ids) >= 3);
  UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = CASE WHEN v_shared THEN 'shared' ELSE p_why END, provider_refund_id = coalesce(provider_refund_id, p_provider_refund), stop_reason = NULL WHERE id = p_send;
  WITH RECURSIVE chain AS (SELECT p_send AS id UNION SELECT x.retry_of FROM chain JOIN pay.fee_refund_sends x ON x.id = chain.id WHERE x.retry_of IS NOT NULL)
  SELECT count(*) INTO n FROM chain JOIN pay.fee_refund_sends x ON x.id = chain.id WHERE x.fail_reason IN ('failed', 'refused', 'cannot');
  IF EXISTS (SELECT 1 FROM pay.fee_charges WHERE id = s.fee_charge_id AND charged_back_at IS NOT NULL) THEN RETURN NULL; END IF;   -- โต้แย้งแล้ว ไม่คืนซ้ำ: pay.refund_items ยังแสดงว่ารอคนตัดสิน
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, lease_until, stop_reason)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount, clock_timestamp() + CASE p_why WHEN 'not_sent' THEN interval '0' ELSE interval '5 minutes' * greatest(n, 1) END,
          CASE WHEN v_shared OR n < 3 THEN NULL WHEN p_why = 'cannot' THEN 'cannot' ELSE 'failed_three' END) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.refund_again(uuid, text, text, int) IS 'การคืนที่ไม่ผ่านแน่นอน: จบและสร้างรายการแทน ไม่เกิน 3 ครั้งแล้วรอทีมงาน (0122)';

/* คำตอบของการส่งครั้งที่ p_try ที่ไม่ใช่การรับคำขอ → true เมื่อรายการนี้ไม่ได้คืนแน่นอน
   p_not_done = คำตอบบอกว่าครั้งนั้นไม่ได้ทำ · แน่นอนทั้งรายการได้เฉพาะเมื่อครั้งนั้นเป็นครั้งแรกที่ยังไม่รู้ผล และไม่มีใครเริ่มส่งอีกหลังจากนั้น
   ครั้งอื่นที่ยังไม่รู้ผลจึงไม่ถูกลบด้วยคำตอบของครั้งนี้ ไม่ว่าคำตอบจะมาช้าแค่ไหน */
CREATE FUNCTION pay.refund_answered(p_send uuid, p_try int, p_not_done boolean, p_error text, p_wait int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_sure boolean;
BEGIN
  PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'sending' THEN RETURN false; END IF;
  v_sure := coalesce(p_not_done AND p_try = s.attempts AND p_try = s.doubt_try, false);
  UPDATE pay.fee_refund_sends SET last_error = p_error, doubt = NOT v_sure, doubt_try = CASE WHEN NOT v_sure THEN coalesce(s.doubt_try, s.attempts) END,
         lease_until = CASE WHEN p_try = s.attempts THEN clock_timestamp() + make_interval(secs => p_wait) ELSE s.lease_until END WHERE id = p_send;
  RETURN v_sure;
END $$;
COMMENT ON FUNCTION pay.refund_answered(uuid, int, boolean, text, int) IS 'จดคำตอบของการส่ง 1 ครั้ง และบอกว่ารายการนี้ไม่ได้คืนแน่นอนไหม (0122)';

-- ---------- 4) ----------
/* ถามก่อนส่งทุกครั้ง หลังดูรายการบัญชีของก้อนนั้นแล้ว · จดว่ากำลังส่งก่อนตอบ ผู้เรียก commit แล้วจึงเรียกผู้ให้บริการ
     go              ส่งได้ (กุญแจของแถว) · go_doubt = ส่งซ้ำของที่เคยไม่รู้ผล · attempt = เลขครั้ง ใช้จดคำตอบของครั้งนี้ (pay.refund_answered)
     stopped         กดหยุดเงินออกอยู่ · paused = พักชั่วคราว · needs_approval = เกินเพดานของวัน
     manual          จ่ายมานานเกินไป · disputed = ลูกค้าโต้แย้งแล้ว · held = รอคน หรือจบไปแล้ว
     unknown         ไม่รู้ผลมาเกิน 11 ชั่วโมง ห้ามส่งอีก (ผู้ให้บริการจำกุญแจ 12 ชั่วโมง) · again = ไม่เคยถูกรับเลยจนครบเวลา สร้างรายการแทนแล้ว */
CREATE FUNCTION pay.begin_refund(p_send uuid, OUT step text, OUT attempt int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; s pay.fee_refund_sends;
BEGIN
  SELECT * INTO c FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL OR s.status NOT IN ('planned', 'ready', 'sending') OR s.stop_reason IS NOT NULL THEN step := 'held'; RETURN; END IF;
  IF s.status = 'sending' AND clock_timestamp() > s.first_sent_at + interval '11 hours' THEN
    IF NOT s.doubt THEN PERFORM pay.refund_again(p_send, 'not_sent', NULL, s.attempts::int); step := 'again'; RETURN; END IF;
    UPDATE pay.fee_refund_sends SET status = 'unknown' WHERE id = p_send;
    step := 'unknown'; RETURN;
  END IF;
  IF c.charged_back_at IS NOT NULL THEN
    UPDATE pay.fee_refund_sends SET stop_reason = 'disputed' WHERE id = p_send;
    step := 'disputed'; RETURN;
  END IF;
  IF s.status <> 'sending' AND pay.too_old(c.paid_at) THEN
    UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = 'over_days' WHERE id = p_send;
    step := 'manual'; RETURN;
  END IF;
  IF NOT pay.switch_on('money.send_on') THEN step := 'stopped'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pay.refund_pauses WHERE mode = s.mode AND paused_until > clock_timestamp()) THEN step := 'paused'; RETURN; END IF;
  IF s.status <> 'sending' THEN
    IF (s.status = 'ready' AND s.authorised_via = 'two_people' OR s.status = 'planned' AND EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.id = s.retry_of AND o.authorised_via = 'two_people')) AND NOT pay.still_approved(p_send) THEN
      UPDATE pay.fee_refund_sends SET status = 'needs_approval', authorised_via = NULL, authorised_at = NULL, cap_day = NULL, queued_at = clock_timestamp() WHERE id = p_send;
      step := 'needs_approval'; RETURN;
    END IF;
    step := pay.reserve_refund(p_send);
    IF step <> 'ready' THEN RETURN; END IF;
    UPDATE pay.fee_refund_sends SET status = 'sending', doubt = true, attempts = attempts + 1, doubt_try = attempts + 1 WHERE id = p_send RETURNING attempts INTO attempt;
    step := 'go'; RETURN;
  END IF;
  UPDATE pay.fee_refund_sends SET doubt = true, attempts = attempts + 1, doubt_try = coalesce(doubt_try, attempts + 1) WHERE id = p_send RETURNING attempts INTO attempt;
  step := CASE WHEN s.doubt THEN 'go_doubt' ELSE 'go' END;
END $$;
COMMENT ON FUNCTION pay.begin_refund(uuid) IS 'ส่งการคืนนี้ตอนนี้ได้ไหม และจดว่ากำลังส่ง ถามทุกครั้งรวมส่งซ้ำ (0122)';

/* คำตัดสินที่วางแล้ว ต้องมีรายการคืนที่ยังไม่ล้มเหลวครบยอดเงินจริงทุกครั้งที่ commit: ไม่มีเงินที่ตกหล่นเพราะรายการล้มเหลวแล้วไม่มีรายการแทน · ก้อนที่โต้แย้งแล้วไม่ต้องมี */
CREATE FUNCTION pay.plan_kept() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pay.fee_refund_plans p WHERE p.fee_refund_id = NEW.fee_refund_id AND p.state = 'planned'
       AND p.real_amount <> (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.fee_refund_id = p.fee_refund_id AND s.status NOT IN ('failed', 'cancelled')))
     AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.fee_refund_id = NEW.fee_refund_id AND c.charged_back_at IS NOT NULL) THEN
    RAISE EXCEPTION 'refund_not_planned' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.plan_kept() IS 'การคืนของคำตัดสินที่วางแล้วต้องครบยอดเสมอ (0122)';
CREATE CONSTRAINT TRIGGER fee_refund_sends_plan_kept AFTER INSERT OR UPDATE OF status ON pay.fee_refund_sends DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.fee_refund_id IS NOT NULL) EXECUTE FUNCTION pay.plan_kept();

-- ---------- 7) ----------
ALTER TABLE core.platform_staff ADD COLUMN admin_since timestamptz;
UPDATE core.platform_staff SET admin_since = created_at WHERE role = 'admin' AND archived_at IS NULL;
COMMENT ON COLUMN core.platform_staff.admin_since IS 'เป็น admin ต่อเนื่องมาตั้งแต่เมื่อไร (0122) · ฐานข้อมูลตั้งเองเท่านั้น ถอดหรือลดสิทธิ์แล้วเพิ่มกลับนับใหม่ · อนุมัติคืนเงินได้เมื่อครบ 7 วัน · Null = ไม่ใช่ admin ที่ใช้งานอยู่ · คนที่เป็นอยู่ก่อน 0122 ใช้วันที่เพิ่มเข้าทีม';
CREATE FUNCTION core.admin_clock() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_now boolean := NEW.role = 'admin' AND NEW.archived_at IS NULL;
BEGIN
  IF NOT v_now THEN NEW.admin_since := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.role <> 'admin' OR OLD.archived_at IS NOT NULL THEN NEW.admin_since := clock_timestamp();
  ELSE NEW.admin_since := OLD.admin_since; END IF;   -- ใครก็แก้ย้อนหลังไม่ได้
  RETURN NEW;
END $$;
COMMENT ON FUNCTION core.admin_clock() IS 'เวลาที่ได้เป็น admin ฐานข้อมูลตั้งเอง (0122)';
CREATE TRIGGER platform_staff_admin_clock BEFORE INSERT OR UPDATE ON core.platform_staff FOR EACH ROW EXECUTE FUNCTION core.admin_clock();
ALTER TABLE core.platform_staff ADD CONSTRAINT platform_staff_admin_since CHECK ((admin_since IS NOT NULL) = (role = 'admin' AND archived_at IS NULL));

ALTER TABLE pay.fee_refund_approvals ADD COLUMN admin_since timestamptz;
ALTER TABLE pay.fee_refund_approvals DISABLE TRIGGER fee_refund_approvals_1_guard;
UPDATE pay.fee_refund_approvals a SET admin_since = coalesce((SELECT p.admin_since FROM core.platform_staff p WHERE p.user_id = a.user_id), a.created_at);
ALTER TABLE pay.fee_refund_approvals ENABLE TRIGGER fee_refund_approvals_1_guard;
ALTER TABLE pay.fee_refund_approvals ALTER COLUMN admin_since SET NOT NULL, DROP CONSTRAINT fee_refund_approvals_once, ADD CONSTRAINT fee_refund_approvals_once UNIQUE (send_id, user_id, admin_since);
COMMENT ON COLUMN pay.fee_refund_approvals.admin_since IS 'เป็น admin ตั้งแต่เมื่อไรตอนที่อนุมัติ (0122) · ถูกถอดแล้วเพิ่มกลับ เวลานี้ไม่ตรงกับปัจจุบัน คำอนุมัติเดิมจึงไม่นับ และอนุมัติใหม่ได้เมื่อครบ 7 วัน';
CREATE OR REPLACE FUNCTION pay.approver_is_self() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'approver' USING ERRCODE = '42501'; END IF;
  NEW.created_at := clock_timestamp();
  SELECT p.admin_since INTO NEW.admin_since FROM core.platform_staff p WHERE p.user_id = NEW.user_id AND p.role = 'admin' AND p.archived_at IS NULL FOR SHARE;
  IF NEW.admin_since IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF NEW.created_at < NEW.admin_since + interval '7 days' THEN RAISE EXCEPTION 'approver_too_new' USING ERRCODE = 'P0001', HINT = 'approver_too_new'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.approver_is_self() IS 'อนุมัติแทนคนอื่นไม่ได้ เวลาเป็นของฐานข้อมูล และต้องเป็น admin มาครบ 7 วัน (0120, 0122)';
-- เหมือน 0120 นับเฉพาะคนที่ยังเป็น admin ต่อเนื่องมาตั้งแต่ตอนอนุมัติ
CREATE OR REPLACE FUNCTION pay.approve_refund(p_send uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_status text; n int;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT status INTO v_status FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF v_status IS DISTINCT FROM 'needs_approval' THEN RAISE EXCEPTION 'not_waiting' USING ERRCODE = 'P0001', HINT = 'not_waiting'; END IF;
  INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id()) ON CONFLICT (send_id, user_id, admin_since) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'already_approved' USING ERRCODE = 'P0001', HINT = 'already_approved'; END IF;
  SELECT count(DISTINCT a.user_id) INTO n FROM pay.fee_refund_approvals a JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL AND p.admin_since = a.admin_since WHERE a.send_id = p_send;
  IF n < 2 THEN RETURN 'needs_approval'; END IF;
  UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = 'two_people', authorised_at = clock_timestamp(), lease_until = NULL WHERE id = p_send;
  RETURN 'ready';
END $$;

/* อนุมัติครบ 2 คนแล้วแต่ยังไม่ได้ส่ง: คนที่อนุมัติยังเป็น admin ต่อเนื่องมาครบ 2 คนไหม · รายการแทนดูคำอนุมัติของรายการที่แทน */
CREATE FUNCTION pay.still_approved(p_send uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH RECURSIVE chain AS (SELECT p_send AS id UNION SELECT x.retry_of FROM chain JOIN pay.fee_refund_sends x ON x.id = chain.id WHERE x.retry_of IS NOT NULL)
  SELECT count(DISTINCT a.user_id) >= 2 FROM chain JOIN pay.fee_refund_approvals a ON a.send_id = chain.id JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL AND p.admin_since = a.admin_since $$;
COMMENT ON FUNCTION pay.still_approved(uuid) IS 'คำอนุมัติ 2 คนของการคืนนี้ยังนับได้ไหม (0122)';

-- ---------- 8) ----------
/* เงินที่ต้องคืนทุกบาท 1 แถวต่อ 1 ส่วน · state: done คืนแล้ว · going กำลังคืน · stuck รอคนหรือรอเปิดปุ่ม · pretend จ่ายจำลอง ไม่มีเงินจริง
   รายการที่ล้มเหลวหรือยกเลิกไม่อยู่ที่นี่ เพราะมีรายการแทน · ถ้าไม่มีรายการแทน ส่วนที่ขาดขึ้นเป็น missing */
CREATE VIEW pay.refund_items AS
WITH sending AS (SELECT coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'money.send_on' AND archived_at IS NULL), false) AS is_on),
sends AS (
  SELECT s.id, s.booking_id, s.fee_refund_id, s.fee_charge_id, s.mode, s.amount, coalesce(r.created_at, c.decided_at, s.created_at) AS since,
         CASE WHEN s.status = 'succeeded' THEN 'done' WHEN s.stop_reason IS NOT NULL THEN s.stop_reason WHEN s.status = 'manual' THEN 'over_days' WHEN c.charged_back_at IS NOT NULL AND s.status <> 'sent' THEN 'disputed'
              WHEN s.status = 'needs_approval' THEN 'over_cap' WHEN s.status = 'unknown' THEN 'unknown' WHEN s.status = 'sent' THEN CASE WHEN s.first_sent_at < now() - interval '7 days' THEN 'late' ELSE 'going' END
              WHEN NOT x.is_on THEN 'stopped' WHEN EXISTS (SELECT 1 FROM pay.refund_pauses p WHERE p.mode = s.mode AND p.paused_until > now()) THEN 'paused'
              WHEN s.status = 'sending' AND s.attempts >= 3 THEN 'no_answer' WHEN s.created_at < now() - interval '1 day' THEN 'late' ELSE 'going' END AS why
    FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id LEFT JOIN booking.fee_refunds r ON r.id = s.fee_refund_id, sending x
   WHERE s.status NOT IN ('failed', 'cancelled')),
items AS (
  SELECT id, booking_id, fee_refund_id, fee_charge_id, mode, amount, since, why FROM sends
  UNION ALL
  SELECT coalesce(p.id, r.id), r.booking_id, r.id, NULL, NULL, r.amount - x.live, r.created_at, CASE WHEN p.id IS NOT NULL THEN p.state WHEN r.created_at > now() - interval '1 hour' THEN 'going' ELSE 'not_planned' END
    FROM booking.fee_refunds r LEFT JOIN pay.fee_refund_plans p ON p.fee_refund_id = r.id, LATERAL (SELECT coalesce(sum(s.amount), 0) AS live FROM pay.fee_refund_sends s WHERE s.fee_refund_id = r.id AND s.status NOT IN ('failed', 'cancelled')) x
   WHERE (p.id IS NULL OR p.state <> 'planned') AND r.amount > x.live   -- ที่มีรายการคืนอยู่แล้วนับจากรายการนั้น ไม่นับสองครั้ง
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.simulated_amount, r.created_at, 'pretend' FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id WHERE p.state = 'planned' AND p.simulated_amount > 0
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.real_amount - x.live, r.created_at, CASE WHEN x.disputed THEN 'disputed' ELSE 'missing' END FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id,
         LATERAL (SELECT coalesce(sum(s.amount) FILTER (WHERE s.status NOT IN ('failed', 'cancelled')), 0) AS live, bool_or(c.charged_back_at IS NOT NULL) AS disputed FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.fee_refund_id = r.id) x
   WHERE p.state = 'planned' AND p.real_amount > x.live
  UNION ALL
  SELECT c.id, l.booking_id, NULL, c.id, c.mode, c.amount - c.refund_amount, c.decided_at, CASE WHEN c.outcome = 'review' THEN 'review' WHEN c.charged_back_at IS NOT NULL THEN 'disputed' ELSE 'missing' END
    FROM pay.fee_charges c LEFT JOIN pay.fee_links l ON l.id = c.link_id WHERE c.outcome IN ('refund', 'review') AND c.refund_amount < c.amount)
SELECT i.id, i.booking_id, i.fee_refund_id, i.fee_charge_id, i.mode, i.amount, i.since, CASE WHEN i.why IN ('done', 'going', 'pretend') THEN i.why ELSE 'stuck' END AS state, CASE WHEN i.why IN ('done', 'going', 'pretend') THEN NULL ELSE i.why END AS reason FROM items i;
COMMENT ON VIEW pay.refund_items IS 'เงินที่ต้องคืนทุกบาทอยู่ที่ไหน (0122) · หลังบ้านอ่าน ลูกค้าเห็นผ่าน pay.refund_state และ pay.fee_money · ร้านอ่านไม่ได้';
GRANT SELECT ON pay.refund_items TO chounngang_admin, chounngang_worker;

/* ค่าจองที่ต้องคืนเพราะยกเลิก อยู่ตรงไหนแล้ว ตามที่เจ้าของการจองเห็น (สตางค์) · held = รอทีมงาน ไม่บอกเหตุผล · Null = ไม่มีอะไรต้องคืน หรือจ่ายจำลองทั้งหมด */
CREATE FUNCTION pay.refund_state(p_booking uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN coalesce(sum(i.amount) FILTER (WHERE i.state <> 'pretend'), 0) > 0 THEN jsonb_build_object('sent', coalesce(sum(i.amount) FILTER (WHERE i.state = 'done'), 0), 'going', coalesce(sum(i.amount) FILTER (WHERE i.state = 'going'), 0),
           'held', coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck'), 0)) END
    FROM pay.refund_items i WHERE i.booking_id = p_booking AND i.fee_refund_id IS NOT NULL AND app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = p_booking AND b.customer_id = app.user_id()) $$;
COMMENT ON FUNCTION pay.refund_state(uuid) IS 'ค่าจองที่ต้องคืนเพราะยกเลิก ส่งแล้ว กำลังส่ง หรือรอทีมงาน เฉพาะเจ้าของการจอง (0122)';
-- เหมือน 0121 เพิ่ม held: ส่วนของ returning ที่รอทีมงาน
CREATE OR REPLACE FUNCTION pay.fee_money(p_booking uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_checking boolean; v_out bigint; v_done bigint; v_held bigint;
BEGIN
  IF app.shop_id() IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id()) THEN RETURN NULL; END IF;
  SELECT coalesce(bool_or(c.outcome IN ('pending', 'review') OR (c.id IS NULL AND l.status NOT IN ('creating', 'open', 'failed') AND (l.answered_at IS NULL OR l.answered_at < l.expires_at)
           AND CASE WHEN l.change_id IS NULL THEN b.status <> 'awaiting_payment' AND f.paid_at IS NULL ELSE d.status NOT IN ('awaiting_payment', 'paid') END)), false) INTO v_checking
    FROM pay.fee_links l JOIN booking.bookings b ON b.id = l.booking_id LEFT JOIN booking.booking_fees f ON f.booking_id = b.id LEFT JOIN booking.date_changes d ON d.id = l.change_id LEFT JOIN pay.fee_charges c ON c.link_id = l.id
   WHERE l.booking_id = p_booking;
  SELECT coalesce(sum(amount) FILTER (WHERE status NOT IN ('succeeded', 'failed', 'cancelled')), 0), coalesce(sum(amount) FILTER (WHERE status = 'succeeded'), 0) INTO v_out, v_done
    FROM pay.fee_refund_sends WHERE booking_id = p_booking AND fee_refund_id IS NULL;
  IF NOT v_checking AND v_out + v_done = 0 THEN RETURN NULL; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_held FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND state = 'stuck' AND reason <> 'review';
  RETURN jsonb_build_object('checking', v_checking, 'returning', v_out, 'returned', v_done, 'held', v_held);
END $$;

-- ---------- ใครทำอะไรได้ ----------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fee_refund_plans', 'refund_pauses'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON pay.%I FOR EACH ROW EXECUTE FUNCTION pay.never_delete()', t || '_kept', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON pay.%I FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete()', t || '_not_emptied', t);
    EXECUTE format('ALTER TABLE pay.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON pay.%I TO chounngang_worker, chounngang_admin', t);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION pay.plan_refund(uuid), pay.plan_refunds(), pay.too_old(timestamptz), pay.refund_trouble(uuid), pay.refund_fine(uuid), pay.refund_again(uuid, text, text, int), pay.refund_answered(uuid, int, boolean, text, int), pay.begin_refund(uuid), pay.still_approved(uuid), pay.plan_kept(), pay.refund_state(uuid), core.admin_clock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.plan_refund(uuid), pay.plan_refunds(), pay.refund_trouble(uuid), pay.refund_fine(uuid), pay.refund_again(uuid, text, text, int), pay.refund_answered(uuid, int, boolean, text, int), pay.begin_refund(uuid) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.refund_state(uuid) TO chounngang_app, chounngang_worker, chounngang_admin;

COMMIT;
