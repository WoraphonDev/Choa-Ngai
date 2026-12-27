-- 0157 เปิดเลขบัญชีไปโอนแล้วต้องบอกผล และเงินที่ออกไปแล้วบันทึกได้เสมอ (KickRent รอบ 2 · สเปกข้อ 3.15)
--   1) เปิดเลขบัญชี = กำลังโอน (pay.hand_openings 1 แถวต่อรายการที่อนุมัติครบแล้วตอนเปิด) จบได้ 3 ทาง: โอนแล้ว โอนไม่สำเร็จ ยังไม่ได้โอน · คนที่เปิดไว้ตอบเฉพาะของตัวเอง คนที่ไม่ได้เปิดตอบแทนทุกคน
--      ยังไม่บอกผล: คนอื่นเปิดซ้ำต้องยืนยัน · บัญชีใหม่เปิดไม่ได้ · ไม่มีคำสั่งไหนจบรายการนั้นได้ · ผู้ให้บริการแจ้งว่าคืนสำเร็จ หยุดรอคำตอบ · ครบ 1 ชั่วโมงเตือน admin ทุกคนครั้งเดียว
--   2) มีหลักฐานว่าเปิดเลขก่อนโอน: บันทึกการโอนได้เสมอ ไม่ว่ารายการเปลี่ยนไปอย่างไร (pay.transfer_why) admin ยืนยันสิ่งที่เปลี่ยน และ admin ทุกคนได้อีเมล
--      เทียบเวลาที่โอนกับการเปิดเลขครั้งแรก ไม่ใช่คำอนุมัติล่าสุด · ลูกค้าได้เกินที่ต้องคืน: แถว extra ขึ้นเป็นเรื่องได้เงินสองทาง ไม่นับในยอดคืน
--   3) ย้ายร้านแล้วบัญชีตามไปที่การจองใหม่ คำอนุมัติผูกกับบัญชีจึงตามไปด้วย
--   ลำดับการล็อก: 0126 · การจองที่เก็บบัญชีล็อก FOR SHARE ก่อน (pay.hold_payouts) การย้ายร้านจึงทำพร้อมกันไม่ได้

BEGIN;

DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE booking.bookings IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.fee_refund_sends IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pay.payout_accounts, pay.hand_transfers, pay.payout_nudges IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
CREATE TABLE pay.hand_openings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id uuid NOT NULL REFERENCES pay.payout_accounts (id) ON DELETE RESTRICT,
  send_id uuid NOT NULL REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  ended_at timestamptz,
  ended_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  outcome text CHECK (outcome IN ('sent', 'failed', 'not_sent')),
  reason text CHECK (length(reason) BETWEEN 5 AND 300),
  warned_at timestamptz,
  refund_id text CHECK (refund_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  refunded_send_id uuid REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hand_openings_ended CHECK (num_nonnulls(ended_at, outcome, reason) IN (0, 3)),
  CONSTRAINT hand_openings_refunded CHECK ((refund_id IS NULL) = (refunded_send_id IS NULL))
);
CREATE INDEX hand_openings_send_idx ON pay.hand_openings (send_id);
CREATE INDEX hand_openings_account_idx ON pay.hand_openings (account_id);
CREATE INDEX hand_openings_refunded_idx ON pay.hand_openings (refunded_send_id) WHERE refunded_send_id IS NOT NULL;
CREATE INDEX hand_openings_open_idx ON pay.hand_openings (created_at) WHERE ended_at IS NULL;
COMMENT ON TABLE pay.hand_openings IS 'admin เปิดเลขบัญชีเต็มไปโอนรายการไหน และผล (0157) · ครั้งละ 1 แถวต่อรายการที่อนุมัติครบแล้วตอนเปิด · ยังไม่บอกผล = อาจกำลังโอนอยู่ · แถวที่จบแล้วยังเป็นหลักฐานว่าเปิดเลขก่อนโอน · เขียนผ่านฟังก์ชันของฐานข้อมูลเท่านั้น';
COMMENT ON COLUMN pay.hand_openings.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.hand_openings.account_id IS 'บัญชีที่เปิด';
COMMENT ON COLUMN pay.hand_openings.send_id IS 'การคืนที่อนุมัติครบแล้วและรอโอนเข้าบัญชีนี้ตอนเปิด';
COMMENT ON COLUMN pay.hand_openings.amount IS 'ยอดที่อนุมัติไว้ (สตางค์)';
COMMENT ON COLUMN pay.hand_openings.ended_at IS 'บอกผลเมื่อ · Null = ยังไม่บอก';
COMMENT ON COLUMN pay.hand_openings.ended_by IS 'ใครบอกผล';
COMMENT ON COLUMN pay.hand_openings.outcome IS 'sent = โอนแล้ว · failed = โอนไม่สำเร็จ · not_sent = ยังไม่ได้โอน';
COMMENT ON COLUMN pay.hand_openings.reason IS 'เหตุผลหรือหมายเหตุของคนที่บอกผล';
COMMENT ON COLUMN pay.hand_openings.warned_at IS 'เตือน admin ทุกคนว่ายังไม่บอกผลเมื่อ ครั้งเดียว';
COMMENT ON COLUMN pay.hand_openings.refund_id IS 'ผู้ให้บริการแจ้งว่าคืนรายการนี้สำเร็จระหว่างที่ยังไม่บอกผล: เลขการคืน';
COMMENT ON COLUMN pay.hand_openings.refunded_send_id IS 'รายการคืนเดิมที่ผู้ให้บริการแจ้งผลใหม่';
COMMENT ON COLUMN pay.hand_openings.created_by IS 'ใครเปิด';
COMMENT ON COLUMN pay.hand_openings.created_at IS 'เปิดเมื่อ';
ALTER TABLE pay.hand_openings ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER hand_openings_kept BEFORE DELETE ON pay.hand_openings FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER hand_openings_not_emptied BEFORE TRUNCATE ON pay.hand_openings FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER hand_openings_1_guard BEFORE UPDATE ON pay.hand_openings FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'ended_at ended_by outcome reason warned_at refund_id refunded_send_id', '', '', '', '');
CREATE POLICY hand_openings_team ON pay.hand_openings FOR SELECT TO chounngang_admin USING (true);
GRANT SELECT ON pay.hand_openings TO chounngang_admin;

/* มีคนเปิดเลขไปโอนรายการนี้และยังไม่บอกผลไหม → บัญชีที่เปิด */
CREATE FUNCTION pay.opening_of(p_send uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT o.account_id FROM pay.hand_openings o WHERE o.send_id = p_send AND o.ended_at IS NULL ORDER BY o.id LIMIT 1 $$;
COMMENT ON FUNCTION pay.opening_of(uuid) IS 'บัญชีที่เปิดเลขไปโอนรายการนี้และยังไม่บอกผล (0157)';
/* ใครเปิดเลขบัญชีนี้ไปโอนและยังไม่บอกผล: ของคนที่ถามก่อน ไม่มีก็คนล่าสุด · others = คนอื่นที่ยังเปิดค้างอยู่ */
CREATE FUNCTION pay.opened_now(p_account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH p AS (SELECT o.created_by, min(o.created_at) AS at FROM pay.hand_openings o WHERE o.account_id = p_account AND o.ended_at IS NULL GROUP BY o.created_by),
  n AS (SELECT coalesce(u.display_name, u.email) AS name, p.at, p.created_by IS NOT DISTINCT FROM app.user_id() AS mine, row_number() OVER (ORDER BY p.created_by IS NOT DISTINCT FROM app.user_id() DESC, p.at DESC) AS no FROM p LEFT JOIN core.users u ON u.id = p.created_by)
  SELECT jsonb_build_object('by', n.name, 'at', n.at, 'mine', n.mine, 'others', (SELECT coalesce(jsonb_agg(jsonb_build_object('by', x.name, 'at', x.at) ORDER BY x.no), '[]') FROM n x WHERE x.no > 1)) FROM n WHERE n.no = 1 $$;
COMMENT ON FUNCTION pay.opened_now(uuid) IS 'ใครเปิดเลขบัญชีนี้ไปโอนและยังไม่บอกผล (0157)';
/* บัญชีเดิมของลูกค้าที่เปิดเลขไปโอนแล้วและยังไม่บอกผล ต้องบอกก่อนใช้บัญชีนี้ · Null = ไม่มี */
CREATE FUNCTION pay.answer_due(p_account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT pay.opened_now(o.account_id) - 'mine' - 'others' || jsonb_build_object('account', o.account_id) FROM pay.payout_accounts a JOIN pay.payout_accounts x ON x.booking_id = a.booking_id AND x.id <> a.id JOIN pay.hand_openings o ON o.account_id = x.id AND o.ended_at IS NULL WHERE a.id = p_account ORDER BY o.id LIMIT 1 $$;
COMMENT ON FUNCTION pay.answer_due(uuid) IS 'บัญชีอื่นของการจองเดียวกันที่ยังไม่บอกผลการโอน (0157)';
/* ตอนนี้การคืนนี้เป็นอะไร รวมที่จบไปแล้วทางอื่น */
CREATE FUNCTION pay.opening_state(p_send uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status = 'manual' THEN coalesce(pay.hand_state(s.id), 'closed') WHEN 'transferred' = ANY (d.all_of) THEN 'done' WHEN 'succeeded' = ANY (d.all_of) THEN 'refunded' WHEN d.waiting IS NOT NULL THEN coalesce(pay.hand_state(d.waiting), 'closed')
      WHEN d.all_of && ARRAY['planned', 'needs_approval', 'ready', 'sending', 'sent', 'unknown'] THEN 'refunding' ELSE 'cancelled' END
    FROM pay.fee_refund_sends s, LATERAL (SELECT array_agg(o.status) AS all_of, (array_agg(o.id) FILTER (WHERE o.status = 'manual'))[1] AS waiting FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount) d WHERE s.id = p_send $$;
COMMENT ON FUNCTION pay.opening_state(uuid) IS 'การคืนที่เคยเปิดเลขไปโอน ตอนนี้อยู่ขั้นไหน: ขั้นของ pay.hand_state หรือ refunded, refunding, closed, cancelled (0157)';
/* หลักฐาน: เปิดเลขบัญชีนี้เพื่อโอนหนี้เรื่องนี้ ก่อนเวลาที่โอน ครั้งแรกเมื่อไร · สลิปไม่มีวินาที */
CREATE FUNCTION pay.opened_to_send(p_send uuid, p_account uuid, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT min(o.created_at) FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.debt_id = s.debt_id AND x.fee_charge_id = s.fee_charge_id AND x.amount = s.amount JOIN pay.hand_openings o ON o.send_id = x.id AND o.amount = s.amount
   WHERE s.id = p_send AND o.account_id = p_account AND date_trunc('minute', o.created_at) <= p_at $$;
COMMENT ON FUNCTION pay.opened_to_send(uuid, uuid, timestamptz) IS 'อนุมัติครบและเปิดเลขบัญชีเพื่อโอนก่อนเวลานี้ ครั้งแรกเมื่อไร Null = ไม่มีหลักฐาน (0157)';

/* บัญชีที่โอนไม่ผ่านหรือเงินเด้งกลับเลิกใช้ เมื่อไม่มีใครเปิดเลขค้างอยู่แล้ว และหลังจากนั้นไม่มีใครโอนเข้าบัญชีนี้สำเร็จ */
CREATE FUNCTION pay.settle_account(p_account uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_bad timestamptz; v_good timestamptz; v_sends uuid[];
BEGIN
  IF pay.opened_now(p_account) IS NOT NULL OR NOT EXISTS (SELECT 1 FROM pay.payout_accounts WHERE id = p_account AND replaced_at IS NULL) THEN RETURN; END IF;
  SELECT max(greatest(t.created_at, t.bounced_at)), array_agg(DISTINCT s.id) INTO v_bad, v_sends FROM pay.hand_transfers t JOIN pay.fee_refund_sends s ON s.id = t.send_id AND s.status = 'manual' WHERE t.account_id = p_account AND NOT t.extra AND (t.status = 'failed' OR t.bounced_at IS NOT NULL);
  SELECT max(t.created_at) INTO v_good FROM pay.hand_transfers t WHERE t.account_id = p_account AND t.status = 'done' AND t.bounced_at IS NULL;
  IF v_bad IS NULL OR v_good > v_bad THEN RETURN; END IF;
  UPDATE pay.payout_accounts SET replaced_at = clock_timestamp(), replaced_why = 'failed' WHERE id = p_account;
  UPDATE pay.fee_refund_sends SET manual_at = clock_timestamp() WHERE id = ANY (v_sends);   -- เริ่มนับวันขอบัญชีใหม่
END $$;
COMMENT ON FUNCTION pay.settle_account(uuid) IS 'เลิกใช้บัญชีที่โอนไม่ผ่าน เมื่อทุกคนที่เปิดเลขบอกผลครบแล้ว (0157)';

/* จดผลของการเปิดเลข: คนตอบเปิดบัญชีนี้ไว้เอง = เฉพาะของตัวเอง · ไม่ได้เปิดไว้ = แทนทุกคน · เพิ่งตอบของตัวเองไปไม่ถึง 1 นาที (กดซ้ำ) = ไม่ตอบแทนคนอื่น → จบกี่แถว
   ทุกคนบอกผลครบ เงินไม่ได้ออก และผู้ให้บริการแจ้งไว้ว่าคืนสำเร็จระหว่างนั้น: ปิดรายการเป็นคืนผ่านผู้ให้บริการ */
CREATE FUNCTION pay.end_openings(p_account uuid, p_sends uuid[], p_outcome text, p_reason text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_own boolean := EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.account_id = p_account AND o.ended_at IS NULL AND o.created_by = app.user_id()); v_ids uuid[]; x record;
BEGIN
  IF NOT v_own AND pay.opened_now(p_account) IS NOT NULL AND EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.account_id = p_account AND o.created_by = app.user_id() AND o.ended_by = app.user_id() AND o.ended_at > clock_timestamp() - interval '1 minute') THEN RETURN 0; END IF;
  v_ids := ARRAY(SELECT o.id FROM pay.hand_openings o WHERE o.account_id = p_account AND o.ended_at IS NULL AND (p_sends IS NULL OR o.send_id = ANY (p_sends)) AND (NOT v_own OR o.created_by = app.user_id()) ORDER BY o.id);
  UPDATE pay.hand_openings SET ended_at = clock_timestamp(), ended_by = app.user_id(), outcome = p_outcome, reason = trim(p_reason) WHERE id = ANY (v_ids);
  FOR x IN SELECT DISTINCT o.refunded_send_id, o.refund_id, o.send_id FROM pay.hand_openings o JOIN pay.fee_refund_sends s ON s.id = o.send_id AND s.status = 'manual' WHERE o.id = ANY (v_ids) AND o.refund_id IS NOT NULL AND pay.opening_of(o.send_id) IS NULL LOOP PERFORM pay.refunded_after_all(x.refunded_send_id, x.refund_id, 'SUCCEEDED'); END LOOP;
  PERFORM pay.settle_account(p_account);
  RETURN cardinality(v_ids);
END $$;
COMMENT ON FUNCTION pay.end_openings(uuid, uuid[], text, text) IS 'จดผลของการเปิดเลขบัญชีไปโอน (0157)';

/* ไม่มีทางไหนจบรายการที่ยังไม่บอกผล: เงินอาจออกไปแล้ว */
CREATE FUNCTION pay.answer_first() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF pay.opening_of(NEW.id) IS NOT NULL THEN PERFORM pay.no('answer_first'); END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.answer_first() IS 'เปิดเลขบัญชีไปโอนแล้วต้องบอกผลก่อนจบรายการ (0157)';
CREATE TRIGGER fee_refund_sends_5_open BEFORE UPDATE OF status ON pay.fee_refund_sends FOR EACH ROW WHEN (OLD.status = 'manual' AND NEW.status = 'cancelled') EXECUTE FUNCTION pay.answer_first();

-- ---------- 3) ----------
DROP TRIGGER payout_accounts_1_guard ON pay.payout_accounts;
CREATE TRIGGER payout_accounts_1_guard BEFORE UPDATE ON pay.payout_accounts FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'replaced_at replaced_why cleared_at', 'sealed opened_at booking_id', '', '', '');
DROP TRIGGER payout_nudges_1_guard ON pay.payout_nudges;
CREATE TRIGGER payout_nudges_1_guard BEFORE UPDATE ON pay.payout_nudges FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', 'booking_id', '', '', '');
CREATE FUNCTION pay.payout_follows(p_old uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_new uuid := pay.payout_home(p_old);
BEGIN
  IF v_new IS NULL OR v_new = p_old THEN RETURN; END IF;
  UPDATE pay.payout_accounts SET replaced_at = clock_timestamp(), replaced_why = 'changed' WHERE booking_id = p_old AND replaced_at IS NULL AND EXISTS (SELECT 1 FROM pay.payout_accounts n WHERE n.booking_id = v_new AND n.replaced_at IS NULL);
  UPDATE pay.payout_accounts SET booking_id = v_new WHERE booking_id = p_old;
  UPDATE pay.payout_nudges n SET booking_id = v_new WHERE n.booking_id = p_old AND NOT EXISTS (SELECT 1 FROM pay.payout_nudges o WHERE o.booking_id = v_new AND o.since = n.since AND o.step = n.step);
END $$;
COMMENT ON FUNCTION pay.payout_follows(uuid) IS 'บัญชีรับเงินคืนและอีเมลที่ขอไปแล้ว ตามไปที่การจองหลังย้ายร้าน (0157)';
CREATE FUNCTION pay.payout_moved() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$ BEGIN PERFORM pay.payout_follows(NEW.id); RETURN NULL; END $$;
COMMENT ON FUNCTION pay.payout_moved() IS 'ย้ายร้าน: บัญชีรับเงินคืนตามไปด้วย (0157)';
CREATE TRIGGER bookings_payout_follows AFTER UPDATE OF moved_to_booking_id ON booking.bookings FOR EACH ROW WHEN (NEW.moved_to_booking_id IS NOT NULL AND NEW.moved_to_booking_id IS DISTINCT FROM OLD.moved_to_booking_id) EXECUTE FUNCTION pay.payout_moved();
SELECT pay.payout_follows(x.booking_id) FROM (SELECT DISTINCT a.booking_id FROM pay.payout_accounts a JOIN booking.bookings b ON b.id = a.booking_id WHERE b.moved_to_booking_id IS NOT NULL) x;
COMMENT ON COLUMN pay.payout_accounts.booking_id IS 'การจองที่ลูกค้าเปิดอยู่ (pay.payout_home) · ย้ายร้านแล้วเปลี่ยนตาม (0157)';
/* ย้ายร้านไปก่อนที่จะล็อกได้: ทำใหม่ทั้งธุรกรรม (server/lib/db-again.js) */
CREATE OR REPLACE FUNCTION pay.hold_payouts(p_home uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM booking.bookings WHERE id = p_home FOR SHARE;
  IF pay.payout_home(p_home) IS DISTINCT FROM p_home THEN RAISE EXCEPTION 'the booking has moved' USING ERRCODE = '40001'; END IF;
  PERFORM pay.lock_money(ARRAY(SELECT s.id FROM pay.payout_sends(p_home) s), '{}', '{}', ARRAY[p_home]);
END $$;

-- ---------- เปิดเลข ----------
DROP FUNCTION pay.open_payout_account(uuid);
/* เหมือน 0148 และจดว่าเปิดไปโอนรายการไหน → { sealed } หรือ { busy: { by, at } } = คนอื่นเปิดไว้และยังไม่บอกผล ต้องยืนยันด้วย p_again หรือ { answer: { account, by, at } } = บัญชีเดิมของลูกค้ายังไม่บอกผล */
CREATE FUNCTION pay.open_payout_account(p_account uuid, p_again boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  a pay.payout_accounts; v_other jsonb; v_ref text; v_who text;
BEGIN
  PERFORM pay.deciding('เปิดดูเลขบัญชี'); PERFORM pay.hold_payouts((SELECT booking_id FROM pay.payout_accounts WHERE id = p_account));   -- ไม่ให้ลูกค้าเปลี่ยน และไม่ให้สองคนเปิด พร้อมกัน
  SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account; v_ref := (SELECT ref_no FROM booking.bookings WHERE id = a.booking_id);
  IF a.id IS NULL THEN PERFORM pay.no('no_account'); END IF;
  IF a.sealed IS NULL THEN PERFORM pay.no('account_cleared'); END IF;
  IF a.replaced_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM pay.payout_sends(a.booking_id) s WHERE pay.hand_state(s.id) = 'transfer') THEN PERFORM pay.no('open_after_yes'); END IF;
  v_other := pay.answer_due(a.id);
  IF v_other IS NOT NULL THEN RETURN jsonb_build_object('answer', v_other); END IF;
  v_other := pay.opened_now(a.id);
  IF (v_other ->> 'mine')::boolean THEN v_other := NULL; END IF;
  IF v_other IS NOT NULL THEN
    IF p_again IS NOT TRUE THEN RETURN jsonb_build_object('busy', v_other - 'mine' - 'others'); END IF;
    PERFORM sys.tell_admins('email.staff_hand_transfer', jsonb_build_object('what', 'opened_again', 'ref', v_ref, 'by', sys.who(), 'first', v_other ->> 'by', 'firstAt', v_other -> 'at', 'at', clock_timestamp()));
  END IF;
  UPDATE pay.payout_accounts SET opened_at = clock_timestamp() WHERE id = a.id;
  INSERT INTO pay.hand_openings (account_id, send_id, amount) SELECT a.id, s.id, s.amount FROM pay.payout_sends(a.booking_id) s
   WHERE pay.hand_state(s.id) = 'transfer' AND NOT EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.send_id = s.id AND o.account_id = a.id AND o.ended_at IS NULL AND o.created_by = app.user_id()) ORDER BY s.id;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.payout_opened', 'pay.payout_accounts', a.id::text, 'risky', jsonb_strip_nulls(jsonb_build_object('booking', v_ref, 'again', CASE WHEN v_other IS NOT NULL THEN true END)), 'เปิดดูเลขบัญชีที่ลูกค้าใส่เพื่อโอนคืน', 'api:admin');
  RETURN jsonb_build_object('sealed', a.sealed);
END $$;
COMMENT ON FUNCTION pay.open_payout_account(uuid, boolean) IS 'admin เปิดเลขบัญชีเต็มไปโอน หลังอนุมัติครบ ลงประวัติทุกครั้ง และต้องบอกผล (0148, 0157)';

/* เปิดเลขแล้วแต่ยังไม่ได้โอน: ไม่มีใครเปิดค้างอยู่แล้ว ลูกค้าเปลี่ยนบัญชีได้ */
CREATE FUNCTION pay.not_sent(p_account uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_home uuid := (SELECT booking_id FROM pay.payout_accounts WHERE id = p_account);
BEGIN
  PERFORM pay.deciding(p_reason); PERFORM pay.hold_payouts(v_home);
  IF pay.opened_now(p_account) IS NULL THEN PERFORM pay.no('not_waiting'); END IF;
  IF pay.end_openings(p_account, NULL, 'not_sent', p_reason) = 0 THEN PERFORM pay.no('not_waiting'); END IF;
  UPDATE pay.payout_accounts SET opened_at = NULL WHERE id = p_account AND opened_at IS NOT NULL AND pay.opened_now(p_account) IS NULL;   -- ยังมีคนอื่นเปิดค้างอยู่ = อาจกำลังโอน
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.payout_not_sent', 'pay.payout_accounts', p_account::text, 'risky', jsonb_build_object('booking', (SELECT ref_no FROM booking.bookings WHERE id = v_home)), trim(p_reason), 'api:admin');
END $$;
COMMENT ON FUNCTION pay.not_sent(uuid, text) IS 'admin บอกว่าเปิดเลขบัญชีแล้วแต่ยังไม่ได้โอน (0157)';

/* เปิดเลขครบ 1 ชั่วโมงแล้วยังไม่บอกผล: เตือน admin ทุกคน ครั้งละ 1 ฉบับต่อการเปิด · หลายเครื่องเตือนครั้งเดียว */
CREATE FUNCTION pay.warn_openings() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record; n int := 0;
BEGIN
  FOR x IN WITH late AS (SELECT o.id FROM pay.hand_openings o WHERE o.ended_at IS NULL AND o.warned_at IS NULL AND o.created_at < clock_timestamp() - interval '1 hour' ORDER BY o.id LIMIT 100 FOR UPDATE SKIP LOCKED),
      told AS (UPDATE pay.hand_openings o SET warned_at = clock_timestamp() FROM late WHERE o.id = late.id RETURNING o.account_id, o.created_by, o.amount, o.created_at)
    SELECT t.account_id, t.created_by, sum(t.amount)::bigint AS amount, min(t.created_at) AS at FROM told t GROUP BY 1, 2 LOOP
    PERFORM sys.tell_admins('email.staff_hand_transfer', jsonb_build_object('what', 'no_answer', 'ref', (SELECT b.ref_no FROM pay.payout_accounts a JOIN booking.bookings b ON b.id = a.booking_id WHERE a.id = x.account_id), 'amount', x.amount, 'by', (SELECT coalesce(u.display_name, u.email) FROM core.users u WHERE u.id = x.created_by), 'at', x.at));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.warn_openings() IS 'เตือนว่าเปิดเลขบัญชีไปโอนแล้วยังไม่บอกผล (0157)';

-- ---------- 2) ----------
ALTER TABLE pay.hand_transfers ADD COLUMN extra boolean NOT NULL DEFAULT false, ADD COLUMN counts_from timestamptz, ADD COLUMN confirmed text[] NOT NULL DEFAULT '{}' CHECK (confirmed <@ ARRAY['account_changed', 'said_failed', 'approval_lapsed', 'disputed', 'refunded', 'transferred', 'cancelled']),
  DROP CONSTRAINT hand_transfers_twice, ADD CONSTRAINT hand_transfers_twice CHECK ((twice_refund IS NULL OR twice_at IS NOT NULL) AND (twice_done_at IS NULL) = (twice_reason IS NULL) AND (twice_done_at IS NULL OR twice_at IS NOT NULL)),
  DROP CONSTRAINT hand_transfers_bank_ref_check, ADD CONSTRAINT hand_transfers_bank_ref_check CHECK (bank_ref ~ '^[A-Z0-9][A-Z0-9/.:_+()-]{3,59}$');
DROP INDEX pay.hand_transfers_one;
CREATE UNIQUE INDEX hand_transfers_one ON pay.hand_transfers (send_id) WHERE status = 'done' AND NOT extra AND bounced_at IS NULL;
DROP TRIGGER hand_transfers_1_guard ON pay.hand_transfers;
CREATE TRIGGER hand_transfers_1_guard BEFORE UPDATE ON pay.hand_transfers FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'bounced_at bounced_by bounce_reason told_at twice_at twice_refund twice_done_at twice_done_by twice_reason counts_from', 'extra', '', '', '');
COMMENT ON COLUMN pay.hand_transfers.extra IS 'โอนออกไปจริง แต่ลูกค้าได้เงินก้อนนี้ทางอื่นแล้ว: ไม่ใช่การคืนที่ต้องคืน ไม่นับในยอดคืน ขึ้นเป็นเรื่องได้เงินสองทาง (twice) (0157)';
COMMENT ON COLUMN pay.hand_transfers.counts_from IS 'เคยเป็นส่วนเกิน แล้วกลายเป็นการคืนรายการนี้เมื่อไร เพราะการโอนอีกครั้งเด้งกลับ · รายงานนับวันนี้ เดือนที่จบแล้วจึงไม่เปลี่ยน · Null = นับวันที่บันทึก (0157)';
COMMENT ON COLUMN pay.hand_transfers.confirmed IS 'รายการเปลี่ยนไปอย่างไรตอนบันทึก ซึ่ง admin เห็นและยืนยัน (pay.transfer_why) · ว่าง = ตามปกติ (0157)';
COMMENT ON COLUMN pay.hand_transfers.twice_at IS 'รู้เมื่อไรว่าลูกค้าอาจได้เงินก้อนนี้สองทาง: ผู้ให้บริการแจ้งว่าคืนสำเร็จ ธนาคารดึงกลับ หรือโอนซ้ำ · คนต้องตรวจ';
COMMENT ON COLUMN pay.hand_transfers.old_account IS 'โอนเข้าบัญชีที่เลิกใช้แล้วตอนบันทึก admin ยืนยันว่าโอนไปจริง และ admin ทุกคนได้อีเมล';

/* การโอนนี้นับเป็นการคืนรายการไหน: รายการนั้นเอง หรือรายการแทนของหนี้เรื่องเดียวกันที่ยังไม่ส่ง · Null = หนี้เรื่องนี้จบหรือกำลังส่งทางอื่นแล้ว เงินที่โอนจึงเป็นส่วนเกิน */
CREATE FUNCTION pay.transfer_for(p_send uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT x.id FROM pay.fee_refund_sends s JOIN pay.fee_refund_sends x ON x.debt_id = s.debt_id AND x.fee_charge_id = s.fee_charge_id AND x.amount = s.amount
   WHERE s.id = p_send AND x.status IN ('manual', 'planned', 'needs_approval', 'ready') AND x.stop_reason IS DISTINCT FROM 'closed'
     AND NOT EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status IN ('succeeded', 'transferred', 'sending', 'sent', 'unknown')) ORDER BY x.id = s.id DESC, x.id DESC LIMIT 1 $$;
COMMENT ON FUNCTION pay.transfer_for(uuid) IS 'การโอนของรายการนี้นับเป็นการคืนรายการไหน Null = ส่วนเกิน (0157)';

/* อะไรเปลี่ยนไปจากตอนเปิดเลข: ให้คนที่บันทึกเห็นและยืนยัน · ว่าง = ตามปกติ */
CREATE FUNCTION pay.transfer_why(p_send uuid, p_account uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; a pay.payout_accounts; v text[] := '{}';
BEGIN
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send; SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account;
  IF a.replaced_why = 'changed' THEN v := v || 'account_changed'::text; ELSIF a.replaced_why = 'failed' THEN v := v || 'said_failed'::text; END IF;
  IF EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status = 'transferred') THEN v := v || 'transferred'::text; END IF;
  IF s.stop_reason = 'mismatch' OR EXISTS (SELECT 1 FROM pay.fee_refund_sends o WHERE o.debt_id = s.debt_id AND o.fee_charge_id = s.fee_charge_id AND o.amount = s.amount AND o.status IN ('succeeded', 'sending', 'sent', 'unknown')) THEN v := v || 'refunded'::text; END IF;
  IF pay.dispute_open(s.fee_charge_id, s.disputes_ok) OR s.stop_reason IN ('disputed', 'closed') THEN v := v || 'disputed'::text; END IF;
  IF s.status NOT IN ('manual', 'transferred') AND NOT v && ARRAY['transferred', 'refunded', 'disputed'] THEN v := v || 'cancelled'::text; END IF;
  IF pay.hand_yes_at(s.id, a.id) IS NULL THEN v := v || 'approval_lapsed'::text; END IF;
  RETURN v;
END $$;
COMMENT ON FUNCTION pay.transfer_why(uuid, uuid) IS 'รายการเปลี่ยนไปอย่างไรตั้งแต่เปิดเลขบัญชี (0157)';

CREATE OR REPLACE FUNCTION pay.transfer_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; a pay.payout_accounts; f pay.hand_transfers; v_yes timestamptz; v_opened timestamptz;
BEGIN
  NEW.batch_id := coalesce(NEW.batch_id, NEW.id);
  IF num_nonnulls(NEW.bounced_at, NEW.bounced_by, NEW.bounce_reason, NEW.told_at, NEW.twice_at, NEW.twice_done_at) > 0 THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = NEW.send_id; SELECT * INTO a FROM pay.payout_accounts WHERE id = NEW.account_id;
  IF (s.status <> 'manual' AND NOT NEW.extra) OR (NEW.extra AND NEW.status <> 'done') OR NEW.amount <> s.amount OR a.booking_id IS DISTINCT FROM pay.payout_home(s.booking_id) THEN RAISE EXCEPTION 'transfer_other' USING ERRCODE = '23514'; END IF;
  IF NEW.batch_id <> NEW.id THEN
    SELECT * INTO f FROM pay.hand_transfers WHERE id = NEW.batch_id;
    IF f.id IS NULL OR f.batch_id <> f.id OR f.bounced_at IS NOT NULL OR f.told_at IS NOT NULL OR (f.status, f.account_id, f.bank_ref, f.slip_key, f.slip_sha256, f.transferred_at) IS DISTINCT FROM ('done'::text, NEW.account_id, NEW.bank_ref, NEW.slip_key, NEW.slip_sha256, NEW.transferred_at) THEN RAISE EXCEPTION 'transfer_other' USING ERRCODE = '23514'; END IF;
  END IF;
  /* อนุมัติครบอยู่ตอนนี้ หรือเคยเปิดเลขหลังอนุมัติครบ · อย่างหลังใช้ได้แม้รายการเปลี่ยนไปแล้ว */
  v_opened := pay.opened_to_send(s.id, a.id, coalesce(NEW.transferred_at, clock_timestamp())); v_yes := pay.hand_yes_at(s.id, a.id);
  IF coalesce(v_opened, v_yes) IS NULL OR (v_opened IS NULL AND NEW.extra) THEN RAISE EXCEPTION 'transfer_not_approved' USING ERRCODE = '23514'; END IF;
  IF NEW.old_account <> (a.replaced_at IS NOT NULL) OR (a.replaced_at IS NOT NULL AND v_opened IS NULL) THEN RAISE EXCEPTION 'transfer_other' USING ERRCODE = '23514'; END IF;
  IF NEW.status = 'done' AND (NEW.transferred_at < date_trunc('minute', least(v_opened, v_yes)) OR NEW.transferred_at > clock_timestamp() + interval '1 minute') THEN RAISE EXCEPTION 'transfer_time' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.transfer_rules() IS 'การโอนคืนต้องตรงกับรายการ ยอด และบัญชี อนุมัติครบหรือเคยเปิดเลขหลังอนุมัติครบ และแถวในครั้งเดียวกันต้องเป็นการโอนเดียวกัน (0148, 0157)';

DROP FUNCTION pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, boolean, text);
/* โอนแล้ว 1 ครั้ง ของการคืน 1 รายการขึ้นไปในการจองเดียวกัน p_items = [{ send, amount }] · บันทึกได้ทุกรายการหรือไม่บันทึกเลย → { id } ของแถวแรก (batch_id)
   บัญชีเดิมของลูกค้ายังไม่บอกผล และบัญชีนี้ไม่เคยเปิดเลข → { answer } เหมือนการเปิดเลข · รายการเปลี่ยนไปจากตอนเปิดเลข → { confirm: [เหตุ] } และไม่บันทึก จนกว่าจะส่งเหตุที่เห็นครบใน p_confirmed · ปฏิเสธเฉพาะที่ข้อมูลผิดจริง: ไม่มีสลิป ยอดหรือบัญชีไม่ตรง เลขอ้างอิงซ้ำ เวลาเป็นอนาคตหรือก่อนเปิดเลข ไม่เคยเปิดเลขและรายการไม่ได้รอโอน */
CREATE FUNCTION pay.record_transfer(p_items jsonb, p_account uuid, p_total bigint, p_ref text, p_at timestamptz, p_slip text, p_sha256 text, p_confirmed text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record; a pay.payout_accounts; v_home uuid; v_id uuid; v_first uuid; v_state text; v_n int; v_total bigint; v_sends uuid[]; v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '\s', '', 'g')); v_booking text; v_opened timestamptz; v_yes timestamptz; v_all text[] := '{}'; v_why text[]; v_for uuid; v_refund text; v_twice bigint := 0;
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT count(*), sum(i.amount), array_agg(DISTINCT i.send) INTO v_n, v_total, v_sends FROM jsonb_to_recordset(p_items) AS i (send uuid, amount bigint);
  IF v_n = 0 OR cardinality(v_sends) <> v_n THEN PERFORM pay.no('items_changed'); END IF;
  SELECT pay.payout_home(s.booking_id) INTO v_home FROM pay.fee_refund_sends s WHERE s.id = v_sends[1]; PERFORM pay.hold_payouts(v_home); PERFORM pay.lock_money(v_sends);
  IF p_slip IS NULL OR p_sha256 IS NULL THEN PERFORM pay.no('slip_needed'); END IF;
  SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account AND booking_id = v_home; v_booking := (SELECT ref_no FROM booking.bookings WHERE id = v_home);
  FOR x IN SELECT i.send, i.amount AS said, s.amount, s.booking_id FROM jsonb_to_recordset(p_items) AS i (send uuid, amount bigint) LEFT JOIN pay.fee_refund_sends s ON s.id = i.send ORDER BY i.send LOOP
    v_opened := pay.opened_to_send(x.send, p_account, p_at); v_state := pay.hand_state(x.send);
    IF v_opened IS NULL AND pay.opened_to_send(x.send, p_account, 'infinity') IS NOT NULL THEN PERFORM pay.no('transfer_time'); END IF;   -- เปิดเลขหลังเวลานี้
    IF v_opened IS NULL AND (v_state IS NULL OR v_state IN ('done', 'held', 'no_booking')) THEN PERFORM pay.no('not_waiting'); END IF;
    IF a.id IS NULL OR x.said IS DISTINCT FROM x.amount OR pay.payout_home(x.booking_id) IS DISTINCT FROM v_home THEN PERFORM pay.no('items_changed'); END IF;
    v_yes := pay.hand_yes_at(x.send, p_account);
    IF v_opened IS NULL THEN
      IF v_yes IS NULL THEN PERFORM pay.no('not_approved'); END IF;
      IF a.replaced_at IS NOT NULL THEN PERFORM pay.no('never_opened'); END IF;
      IF pay.answer_due(p_account) IS NOT NULL THEN RETURN jsonb_build_object('answer', pay.answer_due(p_account)); END IF;   -- บัญชีเดิมเปิดค้างอยู่ และบัญชีนี้ไม่เคยเปิดเลข
      IF p_at IS NULL OR p_at < date_trunc('minute', v_yes) THEN PERFORM pay.no('transfer_time'); END IF;
    ELSE v_all := v_all || pay.transfer_why(x.send, p_account); END IF;
  END LOOP;
  IF p_total IS DISTINCT FROM v_total THEN PERFORM pay.no('wrong_total'); END IF;
  IF p_at > clock_timestamp() + interval '1 minute' THEN PERFORM pay.no('transfer_time'); END IF;
  IF EXISTS (SELECT 1 FROM pay.hand_transfers t WHERE t.bank_ref = v_ref) THEN PERFORM pay.no('bank_ref_used'); END IF;
  v_all := ARRAY(SELECT DISTINCT w FROM unnest(v_all) w ORDER BY w);
  IF NOT v_all <@ coalesce(p_confirmed, '{}') THEN RETURN jsonb_build_object('confirm', to_jsonb(v_all)); END IF;
  FOR x IN SELECT i.send, i.amount FROM jsonb_to_recordset(p_items) AS i (send uuid, amount bigint) ORDER BY i.send LOOP
    v_why := CASE WHEN pay.opened_to_send(x.send, p_account, p_at) IS NULL THEN '{}' ELSE pay.transfer_why(x.send, p_account) END; v_for := pay.transfer_for(x.send);
    SELECT o.refund_id INTO v_refund FROM pay.hand_openings o WHERE o.send_id = x.send AND o.refund_id IS NOT NULL ORDER BY o.id DESC LIMIT 1;
    IF v_for IS NOT NULL THEN UPDATE pay.fee_refund_sends SET status = 'manual', stop_reason = coalesce(stop_reason, 'over_days') WHERE id = v_for AND status <> 'manual'; END IF;   -- รายการแทนที่ยังไม่ส่ง: โอนไปแล้ว จึงไม่ส่งทางอื่นอีก
    INSERT INTO pay.hand_transfers (batch_id, send_id, account_id, amount, status, bank_ref, slip_key, slip_sha256, transferred_at, old_account, extra, confirmed, reason)
    VALUES (v_first, coalesce(v_for, x.send), p_account, x.amount, 'done', v_ref, p_slip, p_sha256, p_at, a.replaced_at IS NOT NULL, v_for IS NULL, v_why, trim(p_reason)) RETURNING id INTO v_id;
    v_first := coalesce(v_first, v_id);
    IF v_for IS NOT NULL THEN UPDATE pay.fee_refund_sends SET status = 'transferred' WHERE id = v_for; END IF;
    IF v_for IS NULL OR v_why && ARRAY['disputed', 'refunded'] THEN
      UPDATE pay.hand_transfers SET twice_at = clock_timestamp(), twice_refund = v_refund WHERE id = v_id; v_twice := v_twice + x.amount;
      PERFORM pay.alert('refund', 'refund_twice', v_id || '|refund_twice', x.amount, v_booking);
    END IF;
  END LOOP;
  PERFORM pay.end_openings(p_account, v_sends, 'sent', p_reason);
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.transfer_done', 'pay.hand_transfers', v_first::text, 'risky', jsonb_build_object('amount', v_total, 'items', v_n, 'booking', v_booking, 'bankRef', v_ref, 'slip', p_sha256, 'oldAccount', a.replaced_at IS NOT NULL, 'confirmed', to_jsonb(v_all), 'twice', v_twice,
    'approvedBy', (SELECT jsonb_agg(coalesce(u.display_name, u.email) ORDER BY u.id) FROM core.users u WHERE u.id IN (SELECT y.user_id FROM unnest(v_sends) z, pay.hand_yes(z, p_account) y UNION SELECT h.user_id FROM pay.hand_approvals h WHERE 'approval_lapsed' = ANY (v_all) AND h.send_id = ANY (v_sends) AND h.account_id = p_account)),
    'alone', EXISTS (SELECT 1 FROM unnest(v_sends) z, pay.hand_yes(z, p_account) y WHERE y.owner)), trim(p_reason), 'api:admin');
  IF v_all <> '{}' THEN PERFORM sys.tell_admins('email.staff_hand_transfer', jsonb_build_object('what', 'changed', 'why', to_jsonb(v_all), 'ref', v_booking, 'amount', v_total, 'twice', v_twice, 'by', sys.who(), 'reason', trim(p_reason), 'at', p_at)); END IF;
  RETURN jsonb_build_object('id', v_first);
EXCEPTION WHEN unique_violation THEN PERFORM pay.no('bank_ref_used'); RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], text) IS 'admin บันทึกว่าโอนคืนแล้ว 1 ครั้ง ครอบได้หลายรายการ พร้อมสลิปและเลขอ้างอิง · รายการเปลี่ยนไปแล้วต้องยืนยัน (0148, 0157)';

DROP FUNCTION pay.transfer_failed(uuid, uuid, text);
/* p_transfer = เงินของการโอนครั้งนั้น (batch_id) เด้งกลับ: ทุกรายการของครั้งนั้น · Null = ครั้งที่กำลังโอนอยู่ไม่ผ่าน ไม่แตะการโอนที่บันทึกแล้ว
   บัญชีเลิกใช้และขอบัญชีใหม่เมื่อทุกคนที่เปิดเลขบอกผลครบแล้ว (pay.settle_account) */
CREATE FUNCTION pay.transfer_failed(p_send uuid, p_account uuid, p_transfer uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; t pay.hand_transfers; e pay.hand_transfers; v_home uuid; v_state text; v_id uuid; v_total bigint := 0; v_n int := 0;
BEGIN
  PERFORM pay.deciding(p_reason); v_home := (SELECT pay.payout_home(booking_id) FROM pay.fee_refund_sends WHERE id = p_send); PERFORM pay.hold_payouts(v_home); s := pay.hold_send(p_send);
  v_state := pay.hand_state(p_send);
  IF p_transfer IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pay.hand_transfers WHERE batch_id = p_transfer AND send_id = p_send AND account_id = p_account AND status = 'done' AND bounced_at IS NULL) THEN PERFORM pay.no('items_changed'); END IF;
    v_id := p_transfer;
    FOR t IN SELECT * FROM pay.hand_transfers WHERE batch_id = p_transfer ORDER BY send_id LOOP
      UPDATE pay.hand_transfers SET bounced_at = clock_timestamp(), bounced_by = app.user_id(), bounce_reason = trim(p_reason) WHERE id = t.id;
      UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = t.id AND twice_at IS NOT NULL AND twice_done_at IS NULL;   -- เงินกลับมาแล้ว ไม่ได้สองทาง
      v_total := v_total + t.amount; v_n := v_n + 1;
      CONTINUE WHEN t.extra;
      UPDATE pay.fee_refund_sends SET status = 'manual' WHERE id = t.send_id;
      /* คนปิดเรื่องส่วนเกินไปแล้ว = ลูกค้าอาจโอนคืนเราแล้ว จึงไม่นับเป็นการคืน: กลับไปรอบัญชีใหม่และอนุมัติใหม่ มีคนตรวจก่อนโอนเสมอ ดีกว่าลูกค้าไม่ได้เงินโดยไม่มีใครรู้ */
      SELECT * INTO e FROM pay.hand_transfers x WHERE x.send_id = t.send_id AND x.extra AND x.status = 'done' AND x.bounced_at IS NULL AND x.twice_done_at IS NULL ORDER BY x.id LIMIT 1;
      IF e.id IS NOT NULL THEN   -- โอนไว้สองครั้ง กลับมาครั้งเดียว: อีกครั้งคือการคืนรายการนี้ ไม่ใช่ส่วนเกินแล้ว
        UPDATE pay.hand_transfers SET extra = false, counts_from = clock_timestamp() WHERE id = e.id;
        IF t.twice_refund IS NOT NULL AND t.twice_done_at IS NULL THEN   -- ผู้ให้บริการคืนไปแล้วด้วย: ยังได้สองทาง เรื่องย้ายมาอยู่ที่ครั้งที่เหลือ
          UPDATE pay.hand_transfers SET twice_refund = t.twice_refund WHERE id = e.id AND twice_refund IS NULL;
        END IF;
        UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = e.id AND twice_refund IS NULL AND twice_done_at IS NULL AND NOT confirmed && ARRAY['disputed', 'refunded'];
        UPDATE pay.fee_refund_sends SET status = 'transferred' WHERE id = t.send_id;
      ELSIF t.twice_refund IS NOT NULL AND t.twice_done_at IS NULL THEN
        PERFORM pay.refunded_after_all((SELECT x.id FROM pay.fee_refund_sends x JOIN pay.fee_refund_sends m ON m.id = t.send_id AND x.debt_id = m.debt_id AND x.fee_charge_id = m.fee_charge_id AND x.amount = m.amount WHERE x.status = 'failed' ORDER BY x.provider_refund_id = t.twice_refund DESC NULLS LAST, x.id DESC LIMIT 1), t.twice_refund, 'SUCCEEDED');
      END IF;
    END LOOP;
    PERFORM pay.settle_account(p_account);
  ELSE
    IF NOT (EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.send_id = p_send AND o.account_id = p_account AND o.ended_at IS NULL) OR coalesce(v_state = 'transfer' AND pay.hand_account(p_send) = p_account, false)) THEN PERFORM pay.no(CASE WHEN v_state = 'transfer' THEN 'items_changed' ELSE 'not_waiting' END); END IF;
    v_total := s.amount; v_n := 1;
    IF s.status = 'manual' THEN INSERT INTO pay.hand_transfers (send_id, account_id, amount, status, old_account, reason) VALUES (p_send, p_account, s.amount, 'failed', EXISTS (SELECT 1 FROM pay.payout_accounts WHERE id = p_account AND replaced_at IS NOT NULL), trim(p_reason)) RETURNING id INTO v_id; END IF;
    IF pay.end_openings(p_account, NULL, 'failed', p_reason) = 0 AND pay.opened_now(p_account) IS NOT NULL THEN PERFORM pay.no('not_waiting'); END IF;   -- กดซ้ำ
  END IF;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.transfer_failed', CASE WHEN v_id IS NULL THEN 'pay.fee_refund_sends' ELSE 'pay.hand_transfers' END, coalesce(v_id, p_send)::text, 'risky', jsonb_build_object('amount', v_total, 'items', v_n, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id), 'bounced', p_transfer IS NOT NULL), trim(p_reason), 'api:admin');
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.transfer_failed(uuid, uuid, uuid, text) IS 'admin บันทึกว่าการโอนที่กำลังทำไม่ผ่าน หรือเงินของการโอนที่ระบุเด้งกลับ (0148, 0157)';

CREATE OR REPLACE FUNCTION pay.refunded_after_all(p_send uuid, p_refund text, p_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; m pay.fee_refund_sends; v_transfer uuid; v_ref text;
BEGIN
  PERFORM pay.lock_money(ARRAY[p_send]); SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  IF s.status IS DISTINCT FROM 'failed' OR p_refund IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO m FROM pay.fee_refund_sends x WHERE x.fee_charge_id = s.fee_charge_id AND x.id <> s.id AND x.amount = s.amount AND x.debt_id = s.debt_id AND x.status IN ('manual', 'transferred') ORDER BY x.id DESC LIMIT 1;
  IF m.id IS NULL THEN RETURN NULL; END IF;
  v_ref := (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id);
  /* ทีมงานเปิดเลขไปโอนแล้วและยังไม่บอกผล: หยุดไว้และจดว่าผู้ให้บริการบอกอะไร ตัดสินเมื่อได้คำตอบ (pay.end_openings) · คืน twice = เรื่องยังไม่จบ ไม่ต้องทำอะไรต่อ */
  IF p_status IN ('SUCCEEDED', 'FAILED') AND m.status = 'manual' AND pay.opening_of(m.id) IS NOT NULL THEN
    IF p_status = 'FAILED' AND NOT EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.send_id = m.id AND o.ended_at IS NULL AND o.refund_id = p_refund) THEN
      IF m.stop_reason = 'mismatch' AND s.provider_refund_id = p_refund THEN UPDATE pay.fee_refund_sends SET stop_reason = CASE WHEN m.cannot_at IS NULL THEN 'over_days' ELSE 'cannot' END WHERE id = m.id; RETURN 'back'; END IF;
      RETURN NULL;
    END IF;
    IF p_status = 'SUCCEEDED' THEN
      UPDATE pay.hand_openings SET refund_id = p_refund, refunded_send_id = s.id WHERE send_id = m.id AND ended_at IS NULL AND refund_id IS NULL;
      IF FOUND THEN
        UPDATE pay.fee_refund_sends SET stop_reason = 'mismatch' WHERE id = m.id AND stop_reason IN ('over_days', 'cannot');
        INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
        VALUES ('payment.refund_while_open', 'pay.fee_refund_sends', m.id::text, 'risky', jsonb_build_object('amount', m.amount, 'refund', p_refund, 'booking', v_ref), 'ผู้ให้บริการแจ้งว่าคืนสำเร็จ ระหว่างที่ทีมงานเปิดเลขบัญชีไปโอนและยังไม่บอกผล ระบบหยุดรอคำตอบ', 'worker:payments');
      END IF;
    END IF;
    RETURN 'twice';
  END IF;
  IF p_status = 'SUCCEEDED' AND m.status = 'manual' THEN
    UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = m.id;
    UPDATE pay.fee_refund_sends SET provider_refund_id = coalesce(provider_refund_id, p_refund), status = 'succeeded' WHERE id = s.id;
    RETURN 'closed';
  ELSIF p_status = 'SUCCEEDED' THEN
    UPDATE pay.hand_transfers SET twice_at = clock_timestamp(), twice_refund = p_refund WHERE send_id = m.id AND status = 'done' AND NOT extra AND bounced_at IS NULL AND twice_at IS NULL RETURNING id INTO v_transfer;
    IF v_transfer IS NOT NULL THEN
      INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
      VALUES ('payment.refund_twice', 'pay.hand_transfers', v_transfer::text, 'risky', jsonb_build_object('amount', m.amount, 'refund', p_refund, 'booking', v_ref), 'ผู้ให้บริการแจ้งว่าคืนสำเร็จ ทั้งที่ทีมงานโอนคืนไปแล้ว ลูกค้าอาจได้เงินสองทาง ต้องให้คนตรวจ', 'worker:payments');
      PERFORM pay.alert('refund', 'refund_twice', v_transfer || '|refund_twice', m.amount, v_ref);
    END IF;
    RETURN 'twice';
  ELSIF p_status = 'PENDING' AND m.status = 'manual' AND m.stop_reason IN ('over_days', 'cannot') THEN
    UPDATE pay.fee_refund_sends SET stop_reason = 'mismatch' WHERE id = m.id; RETURN 'held';
  ELSIF p_status = 'FAILED' AND m.status = 'manual' AND m.stop_reason = 'mismatch' AND s.provider_refund_id = p_refund THEN
    UPDATE pay.fee_refund_sends SET stop_reason = CASE WHEN m.cannot_at IS NULL THEN 'over_days' ELSE 'cannot' END WHERE id = m.id; RETURN 'back';
  END IF;
  RETURN NULL;
END $$;

-- ---------- ของเดิม ----------
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.refund_steps()', $a$t.send_id = NEW.id AND t.status = 'done' AND$a$, $a$t.send_id = NEW.id AND t.status = 'done' AND NOT t.extra AND$a$),
    (2, 'pay.payout_of(uuid)', $a$t.send_id = s.id AND t.status = 'done' AND$a$, $a$t.send_id = s.id AND t.status = 'done' AND NOT t.extra AND$a$),
    (3, 'pay.transfers_to_tell()', $a$WHERE t.status = 'done' AND$a$, $a$WHERE t.status = 'done' AND NOT t.extra AND$a$),
    /* เปิดเลขไปแล้วและยังไม่บอกผล: ต้องบอกผลก่อน ไม่ใช่รอครบ 1 ชั่วโมง */
    (4, 'pay.withdraw_off_rule(uuid, text)', $a$  IF s.status = 'manual' AND pay.payout_locked(pay.payout_home(s.booking_id)) IS NOT NULL THEN PERFORM pay.no('being_transferred'); END IF;
$a$, $a$$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
  /* ส่วนเกินไม่ใช่การคืนที่ต้องคืน */
  d := pg_get_viewdef('pay.money_back'::regclass); n := replace(d, $a$(t.status = 'done'::text)$a$, $a$((t.status = 'done'::text) AND (NOT t.extra))$a$);
  IF length(n) - length(d) <> 2 * length(' AND (NOT t.extra))(') THEN RAISE EXCEPTION 'pay.money_back is not as expected: %', length(n) - length(d); END IF;
  d := n; n := replace(d, $a$t.created_at$a$, $a$COALESCE(t.counts_from, t.created_at)$a$);
  IF length(n) - length(d) <> length('COALESCE(t.counts_from, )') THEN RAISE EXCEPTION 'pay.money_back is not as expected: %', length(n) - length(d); END IF;
  EXECUTE 'CREATE OR REPLACE VIEW pay.money_back AS ' || n;
END $do$;

REVOKE ALL ON FUNCTION pay.answer_due(uuid), pay.opening_state(uuid), pay.settle_account(uuid), pay.transfer_failed(uuid, uuid, uuid, text), pay.opening_of(uuid), pay.opened_now(uuid), pay.opened_to_send(uuid, uuid, timestamptz), pay.end_openings(uuid, uuid[], text, text), pay.answer_first(), pay.payout_follows(uuid), pay.payout_moved(), pay.open_payout_account(uuid, boolean), pay.not_sent(uuid, text), pay.warn_openings(),
  pay.transfer_for(uuid), pay.transfer_why(uuid, uuid), pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.opening_state(uuid), pay.transfer_failed(uuid, uuid, uuid, text), pay.opened_now(uuid), pay.open_payout_account(uuid, boolean), pay.not_sent(uuid, text), pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], text) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.warn_openings() TO chounngang_worker;

COMMIT;
