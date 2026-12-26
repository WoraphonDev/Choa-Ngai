-- 0124 เงินที่รอคน (KickRent รอบ 2 · สเปกข้อ 3.3, 3.13 และ 3.15)
--   1) การคืนจำได้ว่าต้องให้คนอนุมัติเพราะอะไร (needs_people) · ทุกเรื่องที่คนตัดสินแล้วเงินจะออก ผ่าน pay.replace_send: รายการเดิมจบ รายการใหม่รออนุมัติ
--      คำอนุมัติของรายการเดิมจึงไม่ติดมา · เจ้าของคนเดียว หรือ admin อื่นครบ 2 คน (0123)
--   2) pay.money_checks: ให้ระบบถามผู้ให้บริการก่อนคนตัดสิน ผลใช้ได้ 10 นาที
--   3) ทางออกของแต่ละเรื่อง: เงินรอตรวจ คืนนอกกติกา ลองใหม่ คืนไม่ได้จริง คืนไปแล้ว ยังไม่ได้คืน และลูกค้าโต้แย้ง
--   4) ลิงก์จ่ายเงินมีเลขครั้งเหมือนการคืน: คำปฏิเสธของครั้งเก่าไม่ทับครั้งที่เริ่มทีหลัง
--   ลำดับการล็อก: เงินที่เข้า → การคืน (เหมือน 0120)

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      ALTER VIEW pay.refund_items OWNER TO CURRENT_USER;   -- ล็อกตัว view อย่างเดียว ไม่เปลี่ยนอะไร
      LOCK TABLE core.users IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.fee_links, pay.fee_charges, pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
ALTER TABLE pay.fee_charges ADD COLUMN disputes text[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN pay.fee_charges.disputes IS 'รายการโต้แย้งที่เห็นในบัญชีของผู้ให้บริการ เลข|เวลา|ยอด (0124) · เพิ่มได้อย่างเดียว';
ALTER TABLE pay.fee_refund_sends
  ADD COLUMN needs_people text CHECK (needs_people IN ('review', 'off_rule', 'retry', 'not_refunded', 'dispute', 'close')),
  ADD COLUMN disputes_ok text[],
  ADD COLUMN cannot_at timestamptz,
  ADD COLUMN cannot_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  ADD CONSTRAINT fee_refund_sends_cannot CHECK (cannot_by IS NULL OR cannot_at IS NOT NULL),
  DROP CONSTRAINT fee_refund_sends_stop_reason_check, ADD CONSTRAINT fee_refund_sends_stop_reason_check CHECK (stop_reason IN ('disputed', 'mismatch', 'failed_three', 'over_days', 'cannot', 'closed')),
  DROP CONSTRAINT fee_refund_sends_fail_reason_check, ADD CONSTRAINT fee_refund_sends_fail_reason_check CHECK (fail_reason IN ('failed', 'refused', 'cannot', 'shared', 'not_sent', 'told')),
  DROP CONSTRAINT fee_refund_sends_authorised_via_check, ADD CONSTRAINT fee_refund_sends_authorised_via_check CHECK (authorised_via IN ('cap', 'two_people', 'owner', 'outside', 'wait'));
COMMENT ON COLUMN pay.fee_refund_sends.needs_people IS 'ต้องให้คนอนุมัติเสมอเพราะอะไร แม้ไม่เกินเพดาน (0124) · review = เงินรอตรวจ · off_rule = คืนนอกกติกา · retry = คนสั่งลองใหม่ · not_refunded = คนยืนยันว่ายังไม่ได้คืน · dispute = คืนต่อหลังลูกค้าโต้แย้ง · close = ปิดเรื่องโต้แย้งโดยไม่คืน ไม่มีเงินออก · Null = ตามเพดานของวัน';
COMMENT ON COLUMN pay.fee_refund_sends.disputes_ok IS 'รายการโต้แย้งที่คนเห็นแล้วตอนสั่งคืนต่อ (0124) · มีรายการใหม่นอกเหนือจากนี้ = หยุดอีก · Null = ยังไม่มีใครตัดสิน';
COMMENT ON COLUMN pay.fee_refund_sends.cannot_at IS 'คนยืนยันกับผู้ให้บริการแล้วว่าคืนไม่ได้จริงเมื่อ (0124) · ต้องมีก่อนย้ายไปโอนเอง';
COMMENT ON COLUMN pay.fee_refund_sends.cannot_by IS 'ใครยืนยัน (0124)';
COMMENT ON COLUMN pay.fee_refund_sends.stop_reason IS 'หยุดรอคนเพราะอะไร · disputed = ลูกค้าโต้แย้งกับธนาคาร · mismatch = ผลที่ได้ไม่ตรงกับที่ส่ง · failed_three = ไม่ผ่านครบ 3 ครั้ง · over_days = จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้ · cannot = ผู้ให้บริการไม่ให้คืนครบ 3 ครั้ง คนต้องยืนยันก่อนว่าคืนไม่ได้จริง · closed = ปิดเรื่องแล้ว ธนาคารคืนให้ลูกค้า ไม่คืนอีก (0124) · Null = ระบบทำต่อเอง';
COMMENT ON COLUMN pay.fee_refund_sends.fail_reason IS 'จบแบบไม่ได้คืนเพราะอะไร · failed = ผู้ให้บริการแจ้งว่าไม่ผ่าน · refused = ไม่รับคำขอ · cannot = ไม่รับคำขอ บอกว่ายังไม่ให้คืนรายการนี้ · shared = ไม่รับคำขอระหว่างที่มีปัญหาหลายก้อนติดกัน ไม่นับเป็นครั้งที่ไม่ผ่าน · not_sent = ไม่เคยส่งถึง ไม่นับเป็นครั้งที่ไม่ผ่าน · told = คนยืนยันว่ายังไม่ได้คืน (0124)';
COMMENT ON COLUMN pay.fee_refund_sends.authorised_via IS 'ส่งได้เพราะ: cap = อยู่ในเพดานของวัน · owner = เจ้าของคนเดียว (0123) · two_people = admin ที่ไม่ใช่เจ้าของครบ 2 คน · outside = คืนไปแล้วนอกระบบ ผู้ให้บริการยืนยันเลขแล้ว (0124) · wait = ไม่ใช้แล้ว';
DROP TRIGGER fee_charges_1_guard ON pay.fee_charges;
CREATE TRIGGER fee_charges_1_guard BEFORE INSERT OR UPDATE ON pay.fee_charges FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'outcome_reason disputes', 'charged_back_at', 'refund_amount', 'outcome', 'pending', 'pending>applied pending>refund pending>review review>applied review>refund');
GRANT UPDATE (disputes) ON pay.fee_charges TO chounngang_worker;
DROP TRIGGER fee_refund_sends_1_guard ON pay.fee_refund_sends;
CREATE TRIGGER fee_refund_sends_1_guard BEFORE INSERT OR UPDATE ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'lease_until attempts last_error doubt doubt_try stop_reason', 'provider_refund_id told_at fail_reason cannot_at cannot_by', 'authorised_via authorised_at cap_day queued_at', 'status', 'planned',
  'planned!needs_approval planned!ready planned!succeeded needs_approval!ready ready!needs_approval ready>sending sending>sent sending>succeeded sending>failed sending>unknown sent>succeeded sent>failed unknown>sent unknown>succeeded unknown!failed failed!succeeded planned>cancelled needs_approval>cancelled ready>cancelled planned>manual needs_approval>manual ready>manual');

/* รายการโต้แย้งของก้อนนี้มีที่คนยังไม่ได้ตัดสินไหม · p_ok = ที่คนเห็นแล้วตอนสั่งคืนต่อ */
CREATE FUNCTION pay.dispute_open(p_charge uuid, p_ok text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT c.charged_back_at IS NOT NULL AND (p_ok IS NULL OR NOT c.disputes <@ p_ok) FROM pay.fee_charges c WHERE c.id = p_charge), false) $$;
COMMENT ON FUNCTION pay.dispute_open(uuid, text[]) IS 'ลูกค้าโต้แย้งก้อนนี้ และยังไม่มีคนตัดสินรายการล่าสุด (0124)';
CREATE FUNCTION pay.keep_disputes() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT OLD.disputes <@ NEW.disputes THEN RAISE EXCEPTION 'money_row_fixed' USING ERRCODE = '42501', DETAIL = 'fee_charges disputes'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.keep_disputes() IS 'รายการโต้แย้งที่เห็นแล้วเอาออกไม่ได้ (0124)';
CREATE TRIGGER fee_charges_3_disputes BEFORE UPDATE OF disputes ON pay.fee_charges FOR EACH ROW EXECUTE FUNCTION pay.keep_disputes();

-- ฟังก์ชันของ 0120 และ 0122 ที่ต้องรู้จัก needs_people และการตัดสินเรื่องโต้แย้ง ที่เหลือเหมือนเดิม
CREATE OR REPLACE FUNCTION pay.refund_steps() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'sending' THEN
    IF NOT pay.switch_on('money.send_on') THEN RAISE EXCEPTION 'sending_stopped' USING ERRCODE = 'P0001', HINT = 'sending_stopped'; END IF;
    IF NEW.authorised_via = 'cap' AND NEW.cap_day <> pay.today() THEN RAISE EXCEPTION 'refund_day_over' USING ERRCODE = 'P0001', HINT = 'refund_day_over'; END IF;
    IF pay.dispute_open(NEW.fee_charge_id, NEW.disputes_ok) THEN RAISE EXCEPTION 'charged_back' USING ERRCODE = '23514'; END IF;
    NEW.first_sent_at := coalesce(NEW.first_sent_at, clock_timestamp());
  ELSIF NEW.status IN ('succeeded', 'failed', 'cancelled') THEN
    IF OLD.status = 'failed' THEN UPDATE pay.fee_charges SET refund_amount = refund_amount + NEW.amount WHERE id = NEW.fee_charge_id; END IF;   -- ที่บอกว่าไม่ผ่าน คืนไปแล้วจริง (pay.refund_found)
    IF OLD.status = 'planned' AND NEW.status = 'succeeded' THEN NEW.first_sent_at := clock_timestamp(); END IF;   -- คืนไปแล้วนอกระบบ
    NEW.finished_at := clock_timestamp();
    IF NEW.status <> 'succeeded' THEN
      UPDATE pay.fee_charges SET refund_amount = refund_amount - NEW.amount WHERE id = NEW.fee_charge_id;
      IF NEW.authorised_via = 'cap' THEN UPDATE pay.refund_days SET auto_amount = auto_amount - NEW.amount WHERE mode = NEW.mode AND day = NEW.cap_day; END IF;
    END IF;
  ELSIF NEW.status = 'manual' AND NEW.authorised_via = 'cap' THEN   -- ทีมงานโอนเอง: ไม่ใช่ยอดที่ระบบคืนของวันนั้นแล้ว
    UPDATE pay.refund_days SET auto_amount = auto_amount - NEW.amount WHERE mode = NEW.mode AND day = NEW.cap_day;
    NEW.authorised_via := NULL; NEW.authorised_at := NULL; NEW.cap_day := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION pay.refund_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; r pay.fee_refund_sends; v_from uuid; v_ours boolean; v_owed bigint;
BEGIN
  IF num_nonnulls(NEW.authorised_via, NEW.first_sent_at, NEW.provider_refund_id, NEW.finished_at, NEW.queued_at) > 0 THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM pay.fee_charges WHERE id = NEW.fee_charge_id FOR UPDATE;
  IF c.outcome IN ('pending', 'review') THEN RAISE EXCEPTION 'charge_undecided' USING ERRCODE = '23514'; END IF;
  IF c.charged_back_at IS NOT NULL AND NEW.stop_reason IS DISTINCT FROM 'disputed' AND NEW.disputes_ok IS NULL THEN RAISE EXCEPTION 'charged_back' USING ERRCODE = '23514'; END IF;
  SELECT l.booking_id INTO v_from FROM pay.fee_links l WHERE l.id = c.link_id;
  v_ours := CASE WHEN v_from IS NULL THEN NEW.booking_id IS NULL ELSE EXISTS (
    WITH RECURSIVE line AS (SELECT v_from AS id UNION SELECT b.moved_to_booking_id FROM line JOIN booking.bookings b ON b.id = line.id WHERE b.moved_to_booking_id IS NOT NULL)
    SELECT 1 FROM line WHERE line.id = NEW.booking_id) END;
  IF NOT v_ours THEN
    RAISE EXCEPTION 'refund_other_booking' USING ERRCODE = '23514';
  END IF;
  IF NEW.retry_of IS NOT NULL THEN
    SELECT * INTO r FROM pay.fee_refund_sends WHERE id = NEW.retry_of;
    IF r.status IS NULL OR r.status NOT IN ('failed', 'cancelled') OR (r.fee_charge_id, r.amount, r.reason) IS DISTINCT FROM (NEW.fee_charge_id, NEW.amount, NEW.reason)
       OR r.booking_id IS DISTINCT FROM NEW.booking_id OR r.fee_refund_id IS DISTINCT FROM NEW.fee_refund_id THEN RAISE EXCEPTION 'refund_retry' USING ERRCODE = '23514'; END IF;
  END IF;
  IF NEW.fee_refund_id IS NOT NULL THEN
    SELECT f.amount INTO v_owed FROM booking.fee_refunds f WHERE f.id = NEW.fee_refund_id AND f.booking_id = NEW.booking_id FOR UPDATE;
    IF v_owed IS NULL OR v_owed < NEW.amount + (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.fee_refund_id = NEW.fee_refund_id AND s.status NOT IN ('failed', 'cancelled')) THEN
      RAISE EXCEPTION 'refund_over_owed' USING ERRCODE = '23514';
    END IF;
  END IF;
  UPDATE pay.fee_charges SET refund_amount = refund_amount + NEW.amount WHERE id = NEW.fee_charge_id;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION pay.refund_again(p_send uuid, p_why text, p_provider_refund text DEFAULT NULL, p_try int DEFAULT NULL) RETURNS uuid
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
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, lease_until, disputes_ok, stop_reason)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount, clock_timestamp() + CASE p_why WHEN 'not_sent' THEN interval '0' ELSE interval '5 minutes' * greatest(n, 1) END, s.disputes_ok,
          CASE WHEN pay.dispute_open(s.fee_charge_id, s.disputes_ok) THEN 'disputed' WHEN v_shared OR n < 3 THEN NULL WHEN p_why = 'cannot' THEN 'cannot' ELSE 'failed_three' END) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
CREATE OR REPLACE FUNCTION pay.plan_refund(p_refund uuid) RETURNS text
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
    IF c.refund_amount <> 0 THEN v_state := 'amount'; END IF;
  END LOOP;
  IF v_state = 'planned' AND (v_pretend < 0 OR v_real + v_pretend <> r.amount) THEN v_state := 'amount'; END IF;
  INSERT INTO pay.fee_refund_plans (fee_refund_id, state, real_amount, simulated_amount) VALUES (p_refund, v_state, v_real, greatest(v_pretend, 0));
  IF v_state = 'planned' THEN
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, reason, amount, stop_reason)
    SELECT x.provider, x.mode, x.id, r.booking_id, r.id, 'cancelled', x.amount, CASE WHEN x.charged_back_at IS NOT NULL THEN 'disputed' END FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied' ORDER BY x.id;
  ELSE
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.refund_not_planned', 'booking.fee_refunds', r.id::text, 'risky', jsonb_build_object('why', v_state, 'owed', r.amount, 'real', v_real, 'simulated', v_pretend, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = r.booking_id),
              'payments', (SELECT jsonb_agg(jsonb_build_object('amount', x.amount, 'refunded', x.refund_amount, 'at', x.paid_at) ORDER BY x.id) FROM pay.fee_charges x WHERE x.target_id = ANY (v_targets) AND x.outcome = 'applied')),
            'ยอดเงินที่เข้าไม่ตรงกับยอดที่ต้องคืน ระบบไม่ส่งคืนเอง ต้องหาสาเหตุในสมุดบัญชีก่อน', 'worker:payments');
  END IF;
  RETURN v_state;
END $$;
CREATE OR REPLACE FUNCTION pay.begin_refund(p_send uuid, OUT step text, OUT attempt int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; s pay.fee_refund_sends;
BEGIN
  SELECT * INTO c FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL OR s.status NOT IN ('planned', 'ready', 'sending') OR s.stop_reason IS NOT NULL OR s.needs_people IS NOT DISTINCT FROM 'close' THEN step := 'held'; RETURN; END IF;
  IF s.status = 'sending' AND clock_timestamp() > s.first_sent_at + interval '11 hours' THEN
    IF NOT s.doubt THEN PERFORM pay.refund_again(p_send, 'not_sent', NULL, s.attempts::int); step := 'again'; RETURN; END IF;
    UPDATE pay.fee_refund_sends SET status = 'unknown' WHERE id = p_send;
    step := 'unknown'; RETURN;
  END IF;
  IF pay.dispute_open(c.id, s.disputes_ok) THEN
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
    IF s.status = 'planned' AND s.needs_people IS NOT NULL
       OR (s.status = 'ready' AND s.authorised_via <> 'cap' OR s.status = 'planned' AND EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.id = s.retry_of AND o.status = 'failed' AND o.authorised_via <> 'cap')) AND NOT pay.still_approved(p_send) THEN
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
/* เหมือน 0123 · ดูคำอนุมัติขึ้นไปถึงรายการที่ต้องให้คนอนุมัติ (needs_people) แล้วหยุด: เรื่องใหม่ไม่ใช้คำอนุมัติของเรื่องเก่า */
CREATE OR REPLACE FUNCTION pay.approved_by(p_send uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH RECURSIVE chain AS (SELECT s.id, s.retry_of, s.needs_people FROM pay.fee_refund_sends s WHERE s.id = p_send
    UNION SELECT x.id, x.retry_of, x.needs_people FROM chain JOIN pay.fee_refund_sends x ON x.id = chain.retry_of WHERE chain.needs_people IS NULL),
  good AS (SELECT a.user_id, a.owner_since FROM chain JOIN pay.fee_refund_approvals a ON a.send_id = chain.id JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL AND p.admin_since = a.admin_since)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM good g JOIN core.owner_now() o ON o.user_id = g.user_id AND o.owner_since = g.owner_since) THEN 'owner'
              WHEN (SELECT count(DISTINCT g.user_id) FROM good g WHERE g.owner_since IS NULL AND NOT core.is_platform_owner(g.user_id)) >= 2 THEN 'two_people' END $$;
/* เหมือน 0123 · ปิดเรื่องโต้แย้ง (close) ที่อนุมัติแล้ว = หยุดถาวร ไม่มีเงินออก */
CREATE OR REPLACE FUNCTION pay.approval_done(p_send uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_via text := pay.approved_by(p_send);
BEGIN
  IF v_via IS NOT NULL THEN UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = v_via, authorised_at = clock_timestamp(), lease_until = NULL, stop_reason = CASE WHEN needs_people = 'close' THEN 'closed' ELSE stop_reason END WHERE id = p_send; END IF;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.refund_approved', 'pay.fee_refund_sends', p_send::text, 'risky', jsonb_build_object('amount', s.amount, 'status', s.status, 'alone', v_via IS NOT DISTINCT FROM 'owner', 'needs', s.needs_people, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id)), p_reason, 'api:admin');
  RETURN s.status;
END $$;

CREATE OR REPLACE VIEW pay.refund_items AS
WITH sending AS (SELECT coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'money.send_on' AND archived_at IS NULL), false) AS is_on),
sends AS (
  SELECT s.id, s.booking_id, s.fee_refund_id, s.fee_charge_id, s.mode, s.amount, coalesce(r.created_at, c.decided_at, s.created_at) AS since,
         CASE WHEN s.status = 'succeeded' THEN 'done' WHEN s.stop_reason IS NOT NULL THEN s.stop_reason WHEN s.status = 'manual' THEN 'over_days' WHEN s.status <> 'sent' AND pay.dispute_open(c.id, s.disputes_ok) THEN 'disputed'
              WHEN s.status = 'needs_approval' THEN CASE WHEN s.needs_people IS NULL THEN 'over_cap' ELSE 'approval' END WHEN s.status = 'unknown' THEN 'unknown' WHEN s.status = 'sent' THEN CASE WHEN s.first_sent_at < now() - interval '7 days' THEN 'late' ELSE 'going' END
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
SELECT i.id, i.booking_id, i.fee_refund_id, i.fee_charge_id, i.mode, i.amount, i.since, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN i.why ELSE 'stuck' END AS state, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN NULL ELSE i.why END AS reason FROM items i;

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
    FROM pay.fee_refund_sends WHERE booking_id = p_booking AND fee_refund_id IS NULL AND stop_reason IS DISTINCT FROM 'closed';
  IF NOT v_checking AND v_out + v_done = 0 THEN RETURN NULL; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_held FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND state = 'stuck' AND reason <> 'review';
  RETURN jsonb_build_object('checking', v_checking, 'returning', v_out, 'returned', v_done, 'held', v_held);
END $$;

-- ---------- 2) ----------
CREATE TABLE pay.money_checks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  send_id uuid NOT NULL REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  number text CHECK (number ~ '^[A-Za-z0-9_-]{4,100}$'),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'no_answer')),
  result jsonb CHECK (jsonb_typeof(result) = 'object'),
  outcome text CHECK (outcome ~ '^[a-z_]{3,40}$'),
  checked_at timestamptz,
  lease_until timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT money_checks_done CHECK ((status = 'waiting') = (checked_at IS NULL) AND (status = 'done') = (result IS NOT NULL))
);
CREATE INDEX money_checks_send_idx ON pay.money_checks (send_id, created_at);
CREATE INDEX money_checks_waiting_idx ON pay.money_checks (created_at) WHERE status = 'waiting';
COMMENT ON TABLE pay.money_checks IS 'admin ให้ระบบถามผู้ให้บริการเรื่องเงิน 1 ก้อนก่อนตัดสิน (0124) · หลังบ้านไม่มีกุญแจของผู้ให้บริการ งานเบื้องหลังเป็นคนถามและจดผล · ใส่เลขการคืนมาด้วย = ถามว่าคืนไปแล้วจริงไหม ใช่แล้วจดว่าคืนแล้วเลย · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.money_checks.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.money_checks.send_id IS 'การคืนที่รอคนตัดสิน';
COMMENT ON COLUMN pay.money_checks.number IS 'เลขการคืนของผู้ให้บริการที่คนพบ · Null = ถามรายการบัญชีของก้อนนั้น';
COMMENT ON COLUMN pay.money_checks.reason IS 'เหตุผลที่คนใส่';
COMMENT ON COLUMN pay.money_checks.status IS 'waiting = รอถาม · done = ได้คำตอบแล้ว · no_answer = ถามไม่ได้ ลองใหม่';
COMMENT ON COLUMN pay.money_checks.result IS '{ disputes: [{ id, at, amount }], refunds: [{ id, status, amount }], unread, seen } · seen = เห็นรายการจ่ายของก้อนนี้เอง · ไม่มีข้อมูลผู้จ่าย';
COMMENT ON COLUMN pay.money_checks.outcome IS 'ผลของการใส่เลข: found = จดว่าคืนแล้ว · not_this = ไม่ใช่ของก้อนนี้ · not_done = ยังไม่สำเร็จ · amount = ไม่เต็มยอด · used = เลขนี้ใช้กับรายการอื่นแล้ว · changed = รายการเปลี่ยนไปแล้ว';
COMMENT ON COLUMN pay.money_checks.checked_at IS 'ได้คำตอบเมื่อ';
COMMENT ON COLUMN pay.money_checks.lease_until IS 'เครื่องที่กำลังถามถือไว้ถึงเมื่อไร';
COMMENT ON COLUMN pay.money_checks.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.money_checks.created_by IS 'ใครให้ถาม';
COMMENT ON COLUMN pay.money_checks.created_at IS 'ให้ถามเมื่อ';
COMMENT ON COLUMN pay.money_checks.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.money_checks.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.money_checks.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER money_checks_1_guard BEFORE UPDATE ON pay.money_checks FOR EACH ROW EXECUTE FUNCTION pay.guard_row('lease_until', 'result outcome checked_at', '', 'status', 'waiting', 'waiting>done waiting>no_answer');
CREATE TRIGGER money_checks_touch BEFORE UPDATE ON pay.money_checks FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER money_checks_kept BEFORE DELETE ON pay.money_checks FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER money_checks_not_emptied BEFORE TRUNCATE ON pay.money_checks FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
ALTER TABLE pay.money_checks ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON pay.money_checks TO chounngang_worker, chounngang_admin;
GRANT UPDATE (status, result, outcome, checked_at, lease_until) ON pay.money_checks TO chounngang_worker;

-- ---------- 3) ----------
/* ทุกฟังก์ชันข้างล่าง: admin ที่ล็อกอินอยู่เท่านั้น และต้องมีเหตุผล · คืนค่าว่าใคร */
CREATE FUNCTION pay.deciding(p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'reason' USING ERRCODE = '23514'; END IF;
  RETURN app.user_id();
END $$;
COMMENT ON FUNCTION pay.deciding(text) IS 'admin ที่ล็อกอินอยู่ และใส่เหตุผลแล้ว (0124)';
CREATE FUNCTION pay.no(p_code text) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$ BEGIN RAISE EXCEPTION '%', p_code USING ERRCODE = 'P0001', HINT = p_code; END $$;
COMMENT ON FUNCTION pay.no(text) IS 'ปฏิเสธพร้อมรหัสที่ API ตอบ (0124)';
CREATE FUNCTION pay.decided(p_send uuid, p_what text, p_reason text, p_more jsonb DEFAULT '{}') RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  SELECT app.user_id(), 'payment.decided', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_build_object('what', p_what, 'amount', s.amount, 'status', s.status, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id)) || p_more, p_reason, 'api:admin' FROM pay.fee_refund_sends s WHERE s.id = p_send $$;
COMMENT ON FUNCTION pay.decided(uuid, text, text, jsonb) IS 'ลงประวัติว่าคนตัดสินเงินก้อนนี้อย่างไร (0124)';

/* การคืนที่ล็อกแล้ว ตามลำดับ เงินที่เข้า → การคืน */
CREATE FUNCTION pay.hold_send(p_send uuid) RETURNS pay.fee_refund_sends LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends;
BEGIN
  PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = p_send) FOR UPDATE;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL THEN PERFORM pay.no('not_waiting'); END IF;
  RETURN s;
END $$;
COMMENT ON FUNCTION pay.hold_send(uuid) IS 'ล็อกเงินที่เข้าแล้วการคืน (0124)';

/* รายการเดิมจบ รายการใหม่รอคนอนุมัติ → รหัสของรายการใหม่ · admin ที่สั่งและไม่ใช่เจ้าของ นับเป็นคนแรกที่อนุมัติเมื่อเป็นมาครบ 7 วัน */
CREATE FUNCTION pay.replace_send(s pay.fee_refund_sends, p_need text, p_reason text, p_disputes_ok text[] DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
BEGIN
  IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled' WHERE id = s.id;
  ELSIF s.status IN ('sent', 'unknown') THEN UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told' WHERE id = s.id;
  ELSE PERFORM pay.no('not_waiting'); END IF;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, needs_people, disputes_ok)
  VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount, p_need, CASE WHEN p_need = 'close' THEN (SELECT c.disputes FROM pay.fee_charges c WHERE c.id = s.fee_charge_id) ELSE coalesce(p_disputes_ok, s.disputes_ok) END) RETURNING id INTO v_id;
  PERFORM pay.queue_for_people(v_id, p_reason);
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.replace_send(pay.fee_refund_sends, text, text, text[]) IS 'รายการเดิมจบ รายการใหม่รอคนอนุมัติ (0124)';
CREATE FUNCTION pay.queue_for_people(p_send uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE pay.fee_refund_sends SET status = 'needs_approval', queued_at = clock_timestamp() WHERE id = p_send;
  IF NOT core.is_platform_owner(app.user_id()) AND EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.admin_since <= clock_timestamp() - interval '7 days') THEN
    INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id());
    PERFORM pay.approval_done(p_send, p_reason);
  END IF;
END $$;
COMMENT ON FUNCTION pay.queue_for_people(uuid, text) IS 'การคืนนี้รอคนอนุมัติ และนับคนที่สั่งเป็นคนแรก (0124)';

/* ผลการถามผู้ให้บริการที่ยังใหม่ ของการคืนนี้ · ไม่มี เก่ากว่า 10 นาที ถามไม่ได้ หรือไม่เห็นรายการจ่ายของก้อนนี้เลย = ตัดสินไม่ได้ */
CREATE FUNCTION pay.fresh_check(p_check uuid, p_send uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check AND send_id = p_send AND status = 'done' AND number IS NULL AND checked_at > clock_timestamp() - interval '10 minutes';
  IF k.id IS NULL THEN PERFORM pay.no('check_first'); END IF;
  RETURN k.result;
END $$;
COMMENT ON FUNCTION pay.fresh_check(uuid, uuid) IS 'ผลการถามผู้ให้บริการที่ยังใหม่ (0124)';

/* ให้ระบบถามผู้ให้บริการ → รหัสของคำถาม · ใส่เลขการคืนที่พบมาด้วยได้ เมื่อไม่รู้ผลหรือผลไม่ตรง */
CREATE FUNCTION pay.ask_provider(p_send uuid, p_number text, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF NOT (s.status = 'unknown' OR s.stop_reason IN ('mismatch', 'disputed', 'closed')) OR s.status IN ('succeeded', 'failed', 'cancelled') OR (p_number IS NOT NULL AND NOT (s.status = 'unknown' OR s.stop_reason = 'mismatch')) THEN PERFORM pay.no('not_waiting'); END IF;
  INSERT INTO pay.money_checks (send_id, number, reason) VALUES (p_send, p_number, trim(p_reason)) RETURNING id INTO v_id;
  PERFORM pay.decided(p_send, CASE WHEN p_number IS NULL THEN 'check' ELSE 'number' END, p_reason, jsonb_strip_nulls(jsonb_build_object('refund', p_number)));
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.ask_provider(uuid, text, text) IS 'admin ให้ระบบถามผู้ให้บริการเรื่องการคืนนี้ (0124)';

/* ผู้ให้บริการยืนยันแล้วว่าเลขนี้เป็นการคืนของก้อนนี้ สำเร็จ และเต็มยอดของรายการ → found · used · changed · เรียกจากงานเบื้องหลังหลังถามแล้วเท่านั้น */
CREATE FUNCTION pay.refund_found(p_check uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.money_checks; s pay.fee_refund_sends; x pay.fee_refund_sends; v_id uuid;
BEGIN
  SELECT * INTO k FROM pay.money_checks WHERE id = p_check;
  s := pay.hold_send(k.send_id);
  IF k.number IS NULL OR s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch') THEN RETURN 'changed'; END IF;
  SELECT * INTO x FROM pay.fee_refund_sends WHERE provider = s.provider AND mode = s.mode AND provider_refund_id = k.number AND id <> s.id FOR UPDATE;
  IF x.id IS NOT NULL THEN   -- รายการก่อนหน้าของก้อนเดียวกันที่ระบบคิดว่าไม่ผ่าน คืนไปแล้วจริง
    IF x.status <> 'failed' OR (x.fee_charge_id, x.amount, x.fee_refund_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.fee_refund_id) THEN RETURN 'used'; END IF;
    IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id; ELSE UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told', stop_reason = NULL WHERE id = s.id; END IF;
    UPDATE pay.fee_refund_sends SET status = 'succeeded' WHERE id = x.id;
    RETURN 'found';
  END IF;
  IF s.status IN ('sent', 'unknown') AND (s.provider_refund_id IS NULL OR s.provider_refund_id = k.number) THEN
    UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, stop_reason = NULL, last_error = NULL WHERE id = s.id;
    RETURN 'found';
  END IF;
  IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = s.id; ELSE UPDATE pay.fee_refund_sends SET status = 'failed', fail_reason = 'told', stop_reason = NULL WHERE id = s.id; END IF;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, disputes_ok) VALUES (s.provider, s.mode, s.fee_charge_id, s.booking_id, s.fee_refund_id, s.id, s.reason, s.amount, coalesce(s.disputes_ok, '{}')) RETURNING id INTO v_id;
  UPDATE pay.fee_refund_sends SET status = 'succeeded', provider_refund_id = k.number, authorised_via = 'outside', authorised_at = clock_timestamp() WHERE id = v_id;
  RETURN 'found';
END $$;
COMMENT ON FUNCTION pay.refund_found(uuid) IS 'คืนไปแล้วจริงตามเลขที่คนพบและผู้ให้บริการยืนยัน (0124)';

/* เงินรอตรวจ: คืนเต็มก้อน รอคนอนุมัติ → รหัสการคืน */
CREATE FUNCTION pay.refund_review(p_charge uuid, p_amount bigint, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT * INTO c FROM pay.fee_charges WHERE id = p_charge FOR UPDATE;
  IF c.outcome IS DISTINCT FROM 'review' THEN PERFORM pay.no('not_waiting'); END IF;
  IF c.amount IS DISTINCT FROM p_amount THEN PERFORM pay.no('items_changed'); END IF;
  UPDATE pay.fee_charges SET outcome = 'refund', outcome_reason = 'after_review' WHERE id = c.id;
  INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, reason, amount, needs_people, stop_reason)
  VALUES (c.provider, c.mode, c.id, (SELECT l.booking_id FROM pay.fee_links l WHERE l.id = c.link_id), 'after_review', c.amount, 'review', CASE WHEN c.charged_back_at IS NOT NULL THEN 'disputed' END) RETURNING id INTO v_id;
  IF c.charged_back_at IS NULL THEN PERFORM pay.queue_for_people(v_id, p_reason); END IF;
  PERFORM pay.decided(v_id, 'review', p_reason);
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.refund_review(uuid, bigint, text) IS 'เงินรอตรวจ: คืนเต็มก้อนเมื่ออนุมัติครบ (0124)';

/* คืนนอกกติกา: การจองที่จบแล้วและลูกค้าไม่มีสิทธิ์ได้คืน · ไม่เกินเงินจริงที่ยังไม่ได้คืนของการจองนั้น ก้อนใหม่ก่อน · คืนบางส่วนของก้อนได้เฉพาะบัตร → รหัสการคืน */
CREATE FUNCTION pay.refund_off_rule(p_ref text, p_amount bigint, p_reason text) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; c pay.fee_charges; v_left bigint := p_amount; v_real bigint := 0; v_take bigint; v_id uuid; v_ids uuid[] := '{}'; v_line uuid[]; v_targets uuid[];
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT * INTO b FROM booking.bookings WHERE ref_no = p_ref FOR UPDATE;
  IF b.id IS NULL THEN PERFORM pay.no('no_booking'); END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN PERFORM pay.no('amount'); END IF;
  IF b.status NOT IN ('cancelled', 'no_show', 'returned') OR b.moved_to_booking_id IS NOT NULL THEN PERFORM pay.no('booking_not_over'); END IF;
  IF EXISTS (SELECT 1 FROM booking.fee_refunds r WHERE r.booking_id = b.id) THEN PERFORM pay.no('already_owed'); END IF;   -- มีสิทธิ์ได้คืนอยู่แล้ว รวมที่ยอดไม่ตรง: ต้องหาสาเหตุก่อน
  WITH RECURSIVE line AS (SELECT b.id AS id UNION SELECT x.id FROM line JOIN booking.bookings x ON x.moved_to_booking_id = line.id) SELECT array_agg(id) INTO v_line FROM line;
  v_targets := v_line || ARRAY(SELECT id FROM booking.date_changes WHERE booking_id = ANY (v_line));
  FOR c IN SELECT * FROM pay.fee_charges WHERE target_id = ANY (v_targets) AND outcome = 'applied' ORDER BY id FOR UPDATE LOOP
    IF pay.dispute_open(c.id, NULL) THEN PERFORM pay.no('charge_disputed'); END IF;
    v_real := v_real + c.amount - c.refund_amount;
  END LOOP;
  IF v_real = 0 THEN PERFORM pay.no('no_real_money'); END IF;
  IF p_amount > v_real THEN PERFORM pay.no('more_than_paid'); END IF;
  FOR c IN SELECT * FROM pay.fee_charges WHERE target_id = ANY (v_targets) AND outcome = 'applied' AND refund_amount < amount ORDER BY paid_at DESC, id DESC LOOP
    EXIT WHEN v_left = 0;
    v_take := least(v_left, c.amount - c.refund_amount);
    CONTINUE WHEN v_take < c.amount AND c.method <> 'CARD';
    INSERT INTO pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, reason, amount, needs_people) VALUES (c.provider, c.mode, c.id, b.id, 'off_rule', v_take, 'off_rule') RETURNING id INTO v_id;
    PERFORM pay.queue_for_people(v_id, p_reason); PERFORM pay.decided(v_id, 'off_rule', p_reason);
    v_ids := v_ids || v_id; v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN PERFORM pay.no('cannot_split'); END IF;
  RETURN v_ids;
END $$;
COMMENT ON FUNCTION pay.refund_off_rule(text, bigint, text) IS 'คืนนอกกติกา ไม่เกินเงินจริงของการจองนั้น เมื่ออนุมัติครบ (0124)';

/* ไม่ผ่านครบ 3 ครั้ง หรือผู้ให้บริการไม่ให้คืน: ลองใหม่อีก 1 ครั้งเมื่ออนุมัติครบ → รหัสของรายการใหม่ */
CREATE FUNCTION pay.try_again(p_send uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.status <> 'planned' OR s.stop_reason IS NULL OR s.stop_reason NOT IN ('failed_three', 'cannot') THEN PERFORM pay.no('not_waiting'); END IF;
  v_id := pay.replace_send(s, 'retry', p_reason); PERFORM pay.decided(v_id, 'retry', p_reason);
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.try_again(uuid, text) IS 'คนสั่งลองคืนใหม่ เมื่ออนุมัติครบ (0124)';

/* คนยืนยันกับผู้ให้บริการแล้วว่าคืนไม่ได้จริง · แล้วจึงย้ายไปรอโอนเองได้ (pay.to_manual) ซึ่งส่งผ่านผู้ให้บริการอีกไม่ได้ · ยังไม่มีเงินออก การโอนต้องอนุมัติอีก */
CREATE FUNCTION pay.confirm_cannot(p_send uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.status <> 'planned' OR s.stop_reason IS NULL OR s.stop_reason NOT IN ('failed_three', 'cannot') OR s.cannot_at IS NOT NULL THEN PERFORM pay.no('not_waiting'); END IF;
  UPDATE pay.fee_refund_sends SET cannot_at = clock_timestamp(), cannot_by = app.user_id() WHERE id = p_send;
  PERFORM pay.decided(p_send, 'cannot', p_reason);
END $$;
COMMENT ON FUNCTION pay.confirm_cannot(uuid, text) IS 'คนยืนยันกับผู้ให้บริการแล้วว่าคืนไม่ได้จริง (0124)';
CREATE FUNCTION pay.to_manual(p_send uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.status <> 'planned' OR s.stop_reason IS NULL OR s.stop_reason NOT IN ('failed_three', 'cannot') THEN PERFORM pay.no('not_waiting'); END IF;
  IF s.cannot_at IS NULL THEN PERFORM pay.no('confirm_first'); END IF;
  UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = 'cannot' WHERE id = p_send;
  PERFORM pay.decided(p_send, 'manual', p_reason);
END $$;
COMMENT ON FUNCTION pay.to_manual(uuid, text) IS 'ย้ายไปรอทีมงานโอนเอง หลังยืนยันแล้วว่าคืนไม่ได้จริง (0124)';

/* ไม่รู้ผล หรือผลไม่ตรง: คนยืนยันว่ายังไม่ได้คืน → รายการใหม่กุญแจใหม่ เมื่ออนุมัติครบ · ต้องเพิ่งถามผู้ให้บริการแล้วไม่พบการคืนของก้อนนี้ที่สำเร็จหรือกำลังรอ และตรวจซ้ำก่อนส่ง (refunds.js) */
CREATE FUNCTION pay.not_refunded(p_send uuid, p_check uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; k jsonb; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT (s.status = 'unknown' OR s.stop_reason IS NOT DISTINCT FROM 'mismatch') THEN PERFORM pay.no('not_waiting'); END IF;
  k := pay.fresh_check(p_check, p_send);
  IF (k ->> 'unread')::int > 0 OR NOT (k ->> 'seen')::boolean THEN PERFORM pay.no('check_unclear'); END IF;
  IF jsonb_path_exists(k, '$.refunds[*] ? (@.status != "FAILED")') THEN PERFORM pay.no('refund_exists'); END IF;
  v_id := pay.replace_send(s, 'not_refunded', p_reason); PERFORM pay.decided(v_id, 'not_refunded', p_reason);
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.not_refunded(uuid, uuid, text) IS 'คนยืนยันว่ายังไม่ได้คืน ส่งใหม่เมื่ออนุมัติครบ (0124)';

/* ลูกค้าโต้แย้งก่อนเราส่งคืน
     ปิดเรื่อง  ธนาคารคืนให้ลูกค้าแล้ว ไม่คืนอีก: admin คนเดียวได้เมื่อเพิ่งถามแล้วเห็นการโต้แย้งเต็มยอดของก้อน ไม่อย่างนั้นรออนุมัติ → closed หรือ needs_approval · เปิดกลับได้
     คืนต่อ    โต้แย้งตกไปหรือลูกค้าถอน: รออนุมัติ · จำรายการโต้แย้งที่เห็นตอนนี้ มีรายการใหม่หลังจากนี้หยุดอีก */
CREATE FUNCTION pay.close_dispute(p_send uuid, p_check uuid, p_reason text) RETURNS TABLE (send_id uuid, state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; k jsonb; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.stop_reason IS DISTINCT FROM 'disputed' OR s.status NOT IN ('planned', 'needs_approval', 'ready') THEN PERFORM pay.no('not_waiting'); END IF;
  k := pay.fresh_check(p_check, p_send);
  IF (k ->> 'unread')::int = 0 AND (k ->> 'seen')::boolean AND (SELECT coalesce(sum(abs((d ->> 'amount')::bigint)), 0) FROM jsonb_array_elements(k -> 'disputes') d) = (SELECT c.amount FROM pay.fee_charges c WHERE c.id = s.fee_charge_id) THEN
    UPDATE pay.fee_refund_sends SET stop_reason = 'closed' WHERE id = p_send; PERFORM pay.decided(p_send, 'close', p_reason, '{"seen": true}');
    RETURN QUERY SELECT p_send, 'closed'::text;
  ELSE
    v_id := pay.replace_send(s, 'close', p_reason); PERFORM pay.decided(v_id, 'close', p_reason, '{"seen": false}');
    RETURN QUERY SELECT v_id, CASE WHEN x.stop_reason = 'closed' THEN 'closed' ELSE x.status END FROM pay.fee_refund_sends x WHERE x.id = v_id;
  END IF;
END $$;
COMMENT ON FUNCTION pay.close_dispute(uuid, uuid, text) IS 'ลูกค้าโต้แย้ง: ปิดเรื่องโดยไม่คืน (0124)';
CREATE FUNCTION pay.reopen_dispute(p_send uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.stop_reason IS DISTINCT FROM 'closed' THEN PERFORM pay.no('not_waiting'); END IF;
  UPDATE pay.fee_refund_sends SET stop_reason = 'disputed' WHERE id = p_send; PERFORM pay.decided(p_send, 'reopen', p_reason);
END $$;
COMMENT ON FUNCTION pay.reopen_dispute(uuid, text) IS 'เปิดเรื่องโต้แย้งที่ปิดไปกลับมารอคนตัดสิน (0124)';
CREATE FUNCTION pay.refund_anyway(p_send uuid, p_check uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; k jsonb; v_id uuid; v_seen text[];
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send);
  IF s.stop_reason IS DISTINCT FROM 'disputed' OR s.status NOT IN ('planned', 'needs_approval', 'ready') THEN PERFORM pay.no('not_waiting'); END IF;
  k := pay.fresh_check(p_check, p_send);
  IF (k ->> 'unread')::int > 0 OR NOT (k ->> 'seen')::boolean THEN PERFORM pay.no('check_unclear'); END IF;
  SELECT coalesce(array_agg(d ->> 'mark'), '{}') INTO v_seen FROM jsonb_array_elements(k -> 'disputes') d;
  IF NOT (SELECT c.disputes <@ v_seen FROM pay.fee_charges c WHERE c.id = s.fee_charge_id) THEN PERFORM pay.no('check_first'); END IF;   -- มีรายการโต้แย้งที่เห็นแล้วแต่ไม่อยู่ในคำตอบนี้
  v_id := pay.replace_send(s, 'dispute', p_reason, v_seen); PERFORM pay.decided(v_id, 'refund_anyway', p_reason, jsonb_build_object('disputes', cardinality(v_seen)));
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.refund_anyway(uuid, uuid, text) IS 'ลูกค้าโต้แย้ง: คืนต่อเมื่ออนุมัติครบ (0124)';

-- ---------- 4) ----------
ALTER TABLE pay.fee_links ADD COLUMN asks smallint NOT NULL DEFAULT 0 CHECK (asks >= 0), ADD COLUMN doubt_ask smallint;
COMMENT ON COLUMN pay.fee_links.asks IS 'ขอผู้ให้บริการสร้างลิงก์นี้ไปแล้วกี่ครั้ง ด้วยกุญแจเดิม (0124)';
COMMENT ON COLUMN pay.fee_links.doubt_ask IS 'ครั้งแรกที่ยังไม่รู้ผล (เลขเดียวกับ asks) (0124) · ผู้ให้บริการไม่รับ = จบได้เฉพาะเมื่อไม่มีครั้งอื่นที่อาจสร้างลิงก์ไว้แล้ว';
DROP TRIGGER fee_links_1_guard ON pay.fee_links;
CREATE TRIGGER fee_links_1_guard BEFORE INSERT OR UPDATE ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'work_at work_tries ask_at asked_at answered_at last_error asks doubt_ask', 'provider_link_id url', '', 'status', 'creating', 'creating>open creating>closing creating>paid creating>expired creating>failed open>closing open>paid open>expired open>disabled closing>paid closing>expired closing>disabled closing>failed expired>paid disabled>paid failed>paid');
GRANT INSERT (asks, doubt_ask), UPDATE (asks, doubt_ask) ON pay.fee_links TO chounngang_worker;

-- ---------- ใครเรียกอะไรได้ ----------
REVOKE ALL ON FUNCTION pay.dispute_open(uuid, text[]), pay.keep_disputes(), pay.deciding(text), pay.no(text), pay.decided(uuid, text, text, jsonb), pay.hold_send(uuid), pay.replace_send(pay.fee_refund_sends, text, text, text[]), pay.queue_for_people(uuid, text), pay.fresh_check(uuid, uuid),
  pay.ask_provider(uuid, text, text), pay.refund_found(uuid), pay.refund_review(uuid, bigint, text), pay.refund_off_rule(text, bigint, text), pay.try_again(uuid, text), pay.confirm_cannot(uuid, text), pay.to_manual(uuid, text), pay.not_refunded(uuid, uuid, text),
  pay.close_dispute(uuid, uuid, text), pay.reopen_dispute(uuid, text), pay.refund_anyway(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.dispute_open(uuid, text[]) TO chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.refund_found(uuid) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.ask_provider(uuid, text, text), pay.refund_review(uuid, bigint, text), pay.refund_off_rule(text, bigint, text), pay.try_again(uuid, text), pay.confirm_cannot(uuid, text), pay.to_manual(uuid, text), pay.not_refunded(uuid, uuid, text),
  pay.close_dispute(uuid, uuid, text), pay.reopen_dispute(uuid, text), pay.refund_anyway(uuid, uuid, text) TO chounngang_admin;

COMMIT;
