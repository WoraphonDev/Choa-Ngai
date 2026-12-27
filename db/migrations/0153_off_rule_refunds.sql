-- 0153 คืนนอกกติกา: ยอดครบ ลูกค้าเห็นเมื่ออนุมัติครบ ถอนคำขอได้ และเข้ารายงาน (KickRent รอบ 2 · สเปกข้อ 3.15)
--   1) คืนนอกกติกาไปบางส่วน แล้วต่อมาลูกค้ามีสิทธิ์ได้คืนเต็ม: คำขอที่ยังไม่ส่งยกเลิกและลงประวัติ · ที่ส่งไปแล้ว ไม่รู้ผล รอทีมงานโอน หรือคืนแล้ว ย้ายมาเป็นส่วนหนึ่งของเงินที่ต้องคืน (fee_refund_id) แล้ววางส่วนที่เหลือ
--      จบแบบไหนก็ใช้ทางเดิมของการคืนเต็ม รวมแล้วจึงเท่ากับที่จ่ายเสมอ (pay.plan_kept) · ยอดไม่ตรงด้วยเหตุอื่นยังหยุดให้คนตรวจ
--   2) ลูกค้าเห็นการคืนนอกกติกาเมื่ออนุมัติครบแล้วเท่านั้น และเห็นที่เดียว (pay.given_back) แยกจากเงินที่ไม่ได้ใช้กับการจอง (pay.fee_money) · จ่ายมานานเกินที่ผู้ให้บริการคืนได้ ขอบัญชีหลังอนุมัติครบ
--   3) admin คนไหนก็ถอนคำขอได้ก่อนเงินออก พร้อมเหตุผล (pay.withdraw_off_rule)
--   4) pay.money_back: เงินค่าจองที่ออกจากเรา ตามวันที่เกิด ให้รายงานใช้ · pay.charge_disputes: ธนาคารดึงเงินกลับเท่าไร เรารู้เมื่อไร
--   5) admin ใส่บัญชีแทนลูกค้าที่ปิดบัญชีเว็บไปแล้วได้ทุกครั้งที่ยังมีเงินรอโอน (pay.may_enter_account)
--   ลำดับการล็อก: 0126 · แก้ของเดิมด้วยการแทนข้อความบนฉบับที่ใช้อยู่ ไม่ตรงกับที่คาดไว้ก็หยุดทั้งไฟล์ (0143)

BEGIN;

DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE pay.fee_charges IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
/* ย้ายเรื่องได้เฉพาะฟังก์ชันของฐานข้อมูล · ใครอื่นยังแก้ไม่ได้ */
DO $do$
DECLARE
  d text := (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = 'pay.fee_refund_sends'::regclass AND tgname = 'fee_refund_sends_1_guard'); n text;
BEGIN
  n := replace(d, 'queued_at manual_at''', 'queued_at manual_at fee_refund_id booking_id''');
  IF length(n) <> length(d) + length(' fee_refund_id booking_id') THEN RAISE EXCEPTION 'fee_refund_sends_1_guard is not as expected'; END IF;
  DROP TRIGGER fee_refund_sends_1_guard ON pay.fee_refund_sends;
  EXECUTE n;
END $do$;
/* ทางเดียวที่ย้ายได้: คืนนอกกติกาที่ยังไม่ใช่ของใคร → เงินที่ต้องคืนของการจองนั้น */
CREATE FUNCTION pay.debt_moves() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.reason <> 'off_rule' OR OLD.fee_refund_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.fee_refunds r WHERE r.id = NEW.fee_refund_id AND r.booking_id = NEW.booking_id) THEN
    RAISE EXCEPTION 'money_row_fixed' USING ERRCODE = '42501', DETAIL = 'fee_refund_sends fee_refund_id';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.debt_moves() IS 'รายการคืนย้ายเรื่องได้ทางเดียว: คืนนอกกติกากลายเป็นส่วนหนึ่งของการคืนเต็ม (0153)';
CREATE TRIGGER fee_refund_sends_4_debt BEFORE UPDATE ON pay.fee_refund_sends FOR EACH ROW WHEN ((OLD.fee_refund_id, OLD.booking_id) IS DISTINCT FROM (NEW.fee_refund_id, NEW.booking_id)) EXECUTE FUNCTION pay.debt_moves();
/* แต่ละส่วนยังเป็นหนี้คนละเรื่อง (debt_id เดิม): ผลของครั้งก่อนที่มาช้าแทนได้เฉพาะส่วนของตัวเอง ไม่ใช่ส่วนที่เหลือ */
ALTER TABLE pay.fee_refund_sends DROP CONSTRAINT fee_refund_sends_debt, ADD CONSTRAINT fee_refund_sends_debt CHECK (debt_id = coalesce(fee_refund_id, part_refund_id, debt_id) OR reason = 'off_rule');
COMMENT ON COLUMN pay.fee_refund_sends.debt_id IS 'หนี้เรื่องไหน ฐานข้อมูลใส่ให้: fee_refund_id หรือ part_refund_id หรือเลขของรายการแรก · รายการที่ลองใหม่ได้ค่าของรายการเดิม · 2 รายการเป็นหนี้เดียวกันเมื่อค่านี้เท่ากันเท่านั้น · คืนนอกกติกาที่กลายเป็นส่วนหนึ่งของการคืนเต็มยังใช้ค่าเดิม (0153)';

/* การคืนนอกกติกาของเงินก้อนเหล่านี้ กลายเป็นส่วนหนึ่งของเงินที่ต้องคืน p_refund · ผู้เรียกล็อกเงินที่เข้าและการคืนไว้แล้ว (pay.plan_refund) */
CREATE FUNCTION pay.take_off_rule(p_refund uuid, p_booking uuid, p_targets uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_ref text := (SELECT ref_no FROM booking.bookings WHERE id = p_booking);
BEGIN
  FOR s IN SELECT x.* FROM pay.fee_refund_sends x JOIN pay.fee_charges c ON c.id = x.fee_charge_id WHERE c.target_id = ANY (p_targets) AND c.outcome = 'applied' AND x.reason = 'off_rule' AND x.fee_refund_id IS NULL AND x.status NOT IN ('failed', 'cancelled') ORDER BY x.id LOOP
    IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE pay.fee_refund_sends SET status = 'cancelled' WHERE id = s.id;
    ELSE UPDATE pay.fee_refund_sends SET fee_refund_id = p_refund, booking_id = p_booking WHERE debt_id = s.debt_id; END IF;   -- ทั้งสาย รวมครั้งที่ไม่ผ่านแล้ว
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES ('payment.off_rule_over', 'pay.fee_refund_sends', s.id::text, 'risky', jsonb_build_object('amount', s.amount, 'status', CASE WHEN s.status IN ('planned', 'needs_approval', 'ready') THEN 'cancelled' ELSE s.status END, 'was', s.status, 'booking', v_ref),
      'ลูกค้ามีสิทธิ์ได้ค่าจองคืนเต็มแล้ว ระบบคืนส่วนที่เหลือตามกติกาปกติ', 'worker:payments');
  END LOOP;
END $$;
COMMENT ON FUNCTION pay.take_off_rule(uuid, uuid, uuid[]) IS 'คืนนอกกติกาไปแล้ว และลูกค้ามีสิทธิ์ได้คืนเต็ม: ยกเลิกที่ยังไม่ส่ง และนับที่ส่งไปแล้วเป็นส่วนหนึ่ง (0153)';

-- ---------- 2) ----------
/* หนี้เรื่องนี้เคยอนุมัติครบแล้วไหม · ลองใหม่และรออนุมัติอีกครั้งยังนับ เพราะลูกค้าเห็นไปแล้ว */
CREATE FUNCTION pay.off_rule_agreed(p_debt uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.debt_id = p_debt AND o.authorised_via IS NOT NULL) $$;
COMMENT ON FUNCTION pay.off_rule_agreed(uuid) IS 'คำขอคืนนอกกติกานี้อนุมัติครบแล้วไหม (0153)';
CREATE FUNCTION pay.is_off_rule(p_send uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT EXISTS (SELECT 1 FROM pay.fee_refund_sends s WHERE s.id = p_send AND s.reason = 'off_rule' AND s.fee_refund_id IS NULL) $$;
COMMENT ON FUNCTION pay.is_off_rule(uuid) IS 'การคืนนี้เป็นการคืนนอกกติกาไหม (0153)';

/* เงินที่ทีมงานคืนให้นอกกติกา ตามที่เจ้าของการจองเห็น · Null = ไม่มี ยังไม่อนุมัติครบ ถอนไปแล้ว หรือลูกค้ามีสิทธิ์ได้คืนเต็มแล้ว ซึ่งบอกเรื่องคืนเต็มอย่างเดียว (pay.refund_state) */
CREATE FUNCTION pay.given_back(p_booking uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('amount', sum(i.amount), 'sent', coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND NOT i.by_hand), 0), 'going', coalesce(sum(i.amount) FILTER (WHERE i.state = 'going' AND NOT i.by_hand), 0), 'held', coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck' AND NOT i.by_hand), 0))
         || CASE WHEN bool_or(i.by_hand) THEN jsonb_build_object('hand', coalesce(sum(i.amount) FILTER (WHERE i.state <> 'done' AND i.by_hand), 0), 'handed', coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND i.by_hand), 0)) ELSE '{}' END
    FROM booking.bookings b JOIN pay.refund_items i ON i.booking_id = b.id JOIN pay.fee_refund_sends s ON s.id = i.id
   WHERE b.id = p_booking AND app.shop_id() IS NULL AND b.customer_id = app.user_id() AND s.reason = 'off_rule' AND s.fee_refund_id IS NULL AND i.state <> 'closed' AND pay.off_rule_agreed(s.debt_id)
     AND NOT EXISTS (WITH RECURSIVE line AS (SELECT p_booking AS id UNION SELECT x.moved_to_booking_id FROM line JOIN booking.bookings x ON x.id = line.id WHERE x.moved_to_booking_id IS NOT NULL) SELECT 1 FROM booking.fee_refunds r JOIN line ON line.id = r.booking_id) HAVING count(*) > 0 $$;
COMMENT ON FUNCTION pay.given_back(uuid) IS 'ค่าจองที่ทีมงานคืนให้นอกกติกา ตามที่เจ้าของการจองเห็น (0153)';

-- ---------- 3) ----------
CREATE FUNCTION pay.withdraw_off_rule(p_send uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends;
BEGIN
  PERFORM pay.deciding(p_reason); PERFORM pay.lock_money(ARRAY[p_send]);
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  IF s.id IS NULL OR s.reason <> 'off_rule' OR s.fee_refund_id IS NOT NULL OR s.stop_reason IN ('closed', 'mismatch') OR s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual') THEN PERFORM pay.no('not_waiting'); END IF;   -- mismatch: เงินอาจออกไปแล้ว ต้องหาคำตอบก่อน
  IF s.status = 'manual' AND pay.payout_locked(pay.payout_home(s.booking_id)) IS NOT NULL THEN PERFORM pay.no('being_transferred'); END IF;
  UPDATE pay.fee_refund_sends SET status = 'cancelled' WHERE id = p_send;
  PERFORM pay.decided(p_send, 'off_rule_withdrawn', p_reason);
END $$;
COMMENT ON FUNCTION pay.withdraw_off_rule(uuid, text) IS 'admin ถอนคำขอคืนนอกกติกาก่อนเงินออก ไม่มีเงินขยับ ขอใหม่ได้ (0153)';

-- ---------- 4) ----------
CREATE TABLE pay.charge_disputes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  fee_charge_id uuid NOT NULL REFERENCES pay.fee_charges (id) ON DELETE RESTRICT,
  mark text NOT NULL,
  amount bigint NOT NULL CHECK (amount >= 0),
  heard_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT charge_disputes_once UNIQUE (fee_charge_id, mark)
);
COMMENT ON TABLE pay.charge_disputes IS 'ธนาคารดึงเงินกลับเพราะลูกค้าโต้แย้ง ครั้งละ 1 แถว (0153) · ฐานข้อมูลเพิ่มเองเมื่อ pay.fee_charges.disputes มีรายการใหม่ · รายงานนับวันที่เรารู้ จึงไม่เปลี่ยนย้อนหลัง';
COMMENT ON COLUMN pay.charge_disputes.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.charge_disputes.fee_charge_id IS 'เงินที่เข้าก้อนไหน';
COMMENT ON COLUMN pay.charge_disputes.mark IS 'เลข|เวลา|ยอด ตามบัญชีของผู้ให้บริการ เหมือนใน fee_charges.disputes';
COMMENT ON COLUMN pay.charge_disputes.amount IS 'ยอดที่ถูกดึงกลับ (สตางค์) รวมทุกครั้งไม่เกินยอดของก้อน';
COMMENT ON COLUMN pay.charge_disputes.heard_at IS 'เรารู้เมื่อไร';
COMMENT ON COLUMN pay.charge_disputes.created_by IS 'ใครเพิ่ม';
COMMENT ON COLUMN pay.charge_disputes.created_at IS 'เพิ่มเมื่อ';
ALTER TABLE pay.charge_disputes ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER charge_disputes_kept BEFORE DELETE ON pay.charge_disputes FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER charge_disputes_not_emptied BEFORE TRUNCATE ON pay.charge_disputes FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER charge_disputes_1_guard BEFORE UPDATE ON pay.charge_disputes FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', '', '', '', '');
CREATE POLICY charge_disputes_team ON pay.charge_disputes FOR SELECT TO chounngang_admin USING (true);
GRANT SELECT ON pay.charge_disputes TO chounngang_admin;

CREATE FUNCTION pay.dispute_heard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  m text;
BEGIN
  FOREACH m IN ARRAY NEW.disputes LOOP
    INSERT INTO pay.charge_disputes (fee_charge_id, mark, amount)
    SELECT NEW.id, m, least(CASE WHEN m ~ '\|-?\d{1,15}$' THEN abs(split_part(m, '|', 3)::bigint) ELSE NEW.amount END, NEW.amount - coalesce(sum(d.amount), 0)) FROM pay.charge_disputes d WHERE d.fee_charge_id = NEW.id
    ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.dispute_heard() IS 'จดว่าธนาคารดึงเงินกลับเท่าไร เรารู้เมื่อไร (0153)';
CREATE TRIGGER fee_charges_4_disputes AFTER UPDATE OF disputes ON pay.fee_charges FOR EACH ROW WHEN (OLD.disputes IS DISTINCT FROM NEW.disputes) EXECUTE FUNCTION pay.dispute_heard();
/* ที่รู้ก่อนไฟล์นี้: นับวันที่รู้ครั้งแรกของก้อนนั้น */
INSERT INTO pay.charge_disputes (fee_charge_id, mark, amount, heard_at)
SELECT x.id, x.mark, greatest(least(x.took, x.amount - x.before), 0), x.charged_back_at FROM (
  SELECT c.id, c.amount, c.charged_back_at, m.mark, t.took, coalesce(sum(t.took) OVER (PARTITION BY c.id ORDER BY m.no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
    FROM pay.fee_charges c, unnest(c.disputes) WITH ORDINALITY AS m (mark, no), LATERAL (SELECT CASE WHEN m.mark ~ '\|-?\d{1,15}$' THEN abs(split_part(m.mark, '|', 3)::bigint) ELSE c.amount END AS took) t WHERE c.charged_back_at IS NOT NULL) x;

/* เงินค่าจองที่ออกจากเรา หรือที่ต้องออก ตามวันที่เกิด (สตางค์) · แถวของวันที่ผ่านไปแล้วไม่เปลี่ยน · pulled = ส่วนที่ธนาคารดึงกลับ
     ต้องคืน (owed): เต็มจำนวนเมื่อบันทึกว่าต้องคืน · ส่วนต่างของการเปลี่ยนวัน · คืนนอกกติกาเมื่อคืนสำเร็จหรือทีมงานโอนแล้ว (เงินเด้งกลับหักวันที่เด้ง) และหักออกจากการคืนเต็มที่ตามมา
     การจองที่ธนาคารดึงเงินกลับ: ไม่นับเงินเดียวกันสองครั้ง = ค่าที่มากกว่าระหว่าง ที่ต้องคืน กับ ที่ออกไปแล้วจริง (คืนสำเร็จ + ธนาคารดึงกลับ) ณ แต่ละวัน */
CREATE VIEW pay.money_back AS
WITH RECURSIVE went AS (   -- การคืนที่ออกไปจริง และที่เด้งกลับ · เฉพาะของเงินที่ใช้กับการจอง: จ่ายซ้ำหรือมาช้าแล้วคืนไป ไม่เคยนับเป็นเงินที่เก็บได้ จึงไม่นับว่าคืน
  SELECT s.id, s.booking_id, s.fee_charge_id, s.fee_refund_id, s.reason, s.finished_at AS at, s.amount FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id AND c.outcome = 'applied' WHERE s.status = 'succeeded'
  UNION ALL SELECT s.id, s.booking_id, s.fee_charge_id, s.fee_refund_id, s.reason, t.created_at, t.amount FROM pay.hand_transfers t JOIN pay.fee_refund_sends s ON s.id = t.send_id JOIN pay.fee_charges c ON c.id = s.fee_charge_id AND c.outcome = 'applied' WHERE t.status = 'done'
  UNION ALL SELECT s.id, s.booking_id, s.fee_charge_id, s.fee_refund_id, s.reason, t.bounced_at, -t.amount FROM pay.hand_transfers t JOIN pay.fee_refund_sends s ON s.id = t.send_id JOIN pay.fee_charges c ON c.id = s.fee_charge_id AND c.outcome = 'applied' WHERE t.status = 'done' AND t.bounced_at IS NOT NULL),
given AS (SELECT w.*, r.created_at AS owed_at FROM went w LEFT JOIN booking.fee_refunds r ON r.id = w.fee_refund_id WHERE w.reason = 'off_rule' AND (r.id IS NULL OR w.at < r.created_at)),
owed AS (
  SELECT r.booking_id, r.created_at AS at, r.amount FROM booking.fee_refunds r WHERE r.archived_at IS NULL
  UNION ALL SELECT p.booking_id, p.created_at, p.amount FROM booking.fee_part_refunds p
  UNION ALL SELECT g.booking_id, g.at, g.amount FROM given g
  UNION ALL SELECT g.booking_id, g.owed_at, -g.amount FROM given g WHERE g.owed_at IS NOT NULL),
pulled AS (SELECT coalesce(b.id, d.booking_id) AS booking_id, x.heard_at AS at, x.amount FROM pay.charge_disputes x JOIN pay.fee_charges c ON c.id = x.fee_charge_id AND c.outcome = 'applied' LEFT JOIN booking.bookings b ON b.id = c.target_id LEFT JOIN booking.date_changes d ON d.id = c.target_id),
line AS (   -- การจองที่ถูกดึงเงินกลับ และการจองก่อนหรือหลังย้ายร้าน เป็นเงินชุดเดียวกัน
  SELECT p.booking_id AS root, p.booking_id AS id FROM pulled p
  UNION SELECT l.root, x.id FROM line l JOIN booking.bookings b ON b.id = l.id JOIN booking.bookings x ON x.id = b.moved_to_booking_id OR x.moved_to_booking_id = b.id),
set_of AS (SELECT id, min(root::text) AS key FROM line GROUP BY id),
ev AS (
  SELECT k.key, o.booking_id, o.at, 1 AS turn, o.amount AS owes, 0::bigint AS gone, false AS bank FROM owed o JOIN set_of k ON k.id = o.booking_id
  UNION ALL SELECT k.key, w.booking_id, w.at, 2, 0, w.amount, false FROM went w JOIN set_of k ON k.id = w.booking_id
  UNION ALL SELECT k.key, p.booking_id, p.at, 3, 0, p.amount, true FROM pulled p JOIN set_of k ON k.id = p.booking_id),
runs AS (SELECT e.*, greatest(sum(e.owes) OVER w, sum(e.gone) OVER w) AS total, row_number() OVER w AS no FROM ev e WINDOW w AS (PARTITION BY e.key ORDER BY e.at, e.turn, e.owes, e.gone, e.booking_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)),
steps AS (SELECT r.booking_id, r.at, r.bank, (r.total - coalesce(lag(r.total) OVER (PARTITION BY r.key ORDER BY r.no), 0))::bigint AS amount FROM runs r)
SELECT o.booking_id, o.at, o.amount, 0::bigint AS pulled FROM owed o WHERE NOT EXISTS (SELECT 1 FROM set_of k WHERE k.id = o.booking_id)
UNION ALL SELECT s.booking_id, s.at, s.amount, CASE WHEN s.bank THEN s.amount ELSE 0 END FROM steps s WHERE s.amount <> 0;
COMMENT ON VIEW pay.money_back IS 'ค่าจองที่ต้องคืนหรือถูกดึงกลับ แต่ละครั้ง ตามวันที่เกิด (0153) · ใช้ในรายงานหลังบ้าน';
REVOKE ALL ON pay.money_back FROM PUBLIC;
GRANT SELECT ON pay.money_back TO chounngang_admin;

-- ---------- ของเดิม ----------
COMMENT ON FUNCTION pay.may_enter_account(uuid) IS 'admin ใส่บัญชีแทนลูกค้าของการจองนี้ได้ไหม: ลูกค้าปิดบัญชีเว็บแล้ว (0148, 0153)';
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* คืนนอกกติกานับเป็นที่รู้อยู่แล้ว ยอดรวมจึงยังต้องตรง */
    (1, 'pay.plan_refund(uuid)', $a$s.part_refund_id IS NOT NULL AND s.status NOT IN ('failed', 'cancelled');$a$, $a$(s.part_refund_id IS NOT NULL OR s.reason = 'off_rule') AND s.status NOT IN ('failed', 'cancelled');$a$),
    (2, 'pay.plan_refund(uuid)', $a$    v_real := v_real + c.amount - c.refund_amount;$a$, $a$    v_real := v_real + c.amount - c.refund_amount + (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.fee_charge_id = c.id AND s.reason = 'off_rule' AND s.status NOT IN ('failed', 'cancelled'));$a$),
    (3, 'pay.plan_refund(uuid)', $a$  IF v_state = 'planned' THEN
    INSERT INTO pay.fee_refund_sends$a$, $a$  IF v_state = 'planned' THEN
    PERFORM pay.take_off_rule(r.id, r.booking_id, v_targets);
    INSERT INTO pay.fee_refund_sends$a$),
    /* คืนนอกกติกาไม่ใช่เงินที่ไม่ได้ใช้กับการจอง (ลูกค้าเห็นผ่าน pay.given_back) */
    (4, 'pay.fee_money(uuid)', $a$FROM pay.fee_refund_sends WHERE booking_id = p_booking AND$a$, $a$FROM pay.fee_refund_sends WHERE reason <> 'off_rule' AND booking_id = p_booking AND$a$),
    (5, 'pay.fee_money(uuid)', $a$FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND by_hand;$a$, $a$FROM pay.refund_items WHERE NOT pay.is_off_rule(id) AND booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND by_hand;$a$),
    (6, 'pay.fee_money(uuid)', $a$FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND state$a$, $a$FROM pay.refund_items WHERE NOT pay.is_off_rule(id) AND booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND state$a$),
    /* คำขอที่ยังไม่อนุมัติไม่ย้ายไปให้ทีมงานโอน จึงยังไม่มีใครขอบัญชีจากลูกค้า */
    (7, 'pay.refunds_to_plan()', $a$AND s.stop_reason IS NULL AND pay.too_old(c.paid_at)$a$, $a$AND s.stop_reason IS NULL AND NOT (s.status = 'needs_approval' AND pay.is_off_rule(s.id)) AND pay.too_old(c.paid_at)$a$),
    (8, 'pay.refund_too_old(uuid)', $a$AND s.stop_reason IS NULL AND pay.too_old($a$, $a$AND s.stop_reason IS NULL AND NOT (s.status = 'needs_approval' AND pay.is_off_rule(s.id)) AND pay.too_old($a$),
    (9, 'pay.payout_waiting(uuid)', $a$AND s.stop_reason IS NULL AND pay.too_old(c.paid_at)$a$, $a$AND s.stop_reason IS NULL AND NOT (s.status = 'needs_approval' AND pay.is_off_rule(s.id)) AND pay.too_old(c.paid_at)$a$),
    /* ส่วนที่คืนนอกกติกาไปแล้ว ไม่บอกว่ากำลังคืนอีก */
    (10, 'pay.refund_ways(uuid)', $a$SELECT sum(c.amount - c.refund_amount) FROM$a$, $a$SELECT sum(c.amount - c.refund_amount + (SELECT coalesce(sum(s.amount), 0) FROM pay.fee_refund_sends s WHERE s.fee_charge_id = c.id AND s.reason = 'off_rule' AND s.status IN ('planned', 'needs_approval', 'ready', 'manual'))) FROM$a$),
    (11, 'pay.refund_ways(uuid)', $a$'pretend', greatest(p.pretend, 0))$a$, $a$'pretend', greatest(p.pretend, 0)) || (SELECT CASE WHEN sum(s.amount) > 0 THEN jsonb_build_object('back', sum(s.amount)) ELSE '{}' END FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id
      WHERE c.target_id = ANY (p.targets) AND c.outcome = 'applied' AND s.reason = 'off_rule' AND s.status IN ('succeeded', 'transferred'))$a$),
    (12, 'pay.refund_state(uuid)', $a$jsonb_build_object('sent', 0, 'going', greatest(r.amount - (r.ways ->> 'hand')::bigint - (r.ways ->> 'pretend')::bigint, 0), 'held', 0)$a$, $a$jsonb_build_object('sent', coalesce((r.ways ->> 'back')::bigint, 0), 'going', greatest(r.amount - (r.ways ->> 'hand')::bigint - (r.ways ->> 'pretend')::bigint - coalesce((r.ways ->> 'back')::bigint, 0), 0), 'held', 0)$a$),
    /* ปิดบัญชีเว็บแล้วใส่หรือเปลี่ยนเองไม่ได้ ไม่ว่าเงินมารอโอนด้วยเหตุไหน */
    (13, 'pay.may_enter_account(uuid)', $a$
    AND EXISTS (SELECT 1 FROM pay.payout_accounts a WHERE a.booking_id = p_home AND a.replaced_why = 'failed')
    AND NOT EXISTS (SELECT 1 FROM pay.payout_accounts a WHERE a.booking_id = p_home AND a.replaced_at IS NULL AND a.entered_by IS NULL)$a$, $a$$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION pay.take_off_rule(uuid, uuid, uuid[]), pay.off_rule_agreed(uuid), pay.is_off_rule(uuid), pay.given_back(uuid), pay.withdraw_off_rule(uuid, text), pay.dispute_heard(), pay.debt_moves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.given_back(uuid) TO chounngang_app, chounngang_admin, chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.withdraw_off_rule(uuid, text) TO chounngang_admin;

COMMIT;
