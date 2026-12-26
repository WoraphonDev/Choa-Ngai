-- 0148 ทีมงานโอนคืนเอง (KickRent รอบ 2 · สเปกข้อ 3.3 และ 3.15)
--   ใช้กับการคืนที่ผู้ให้บริการคืนให้ไม่ได้แล้วเท่านั้น: pay.fee_refund_sends ที่เป็น manual (จ่ายมาเกินกำหนด หรือถูกปฏิเสธครบ 3 ครั้งและคนยืนยันแล้ว)
--   รอลูกค้าใส่บัญชี (account) → ครบ 24 ชั่วโมง (wait) → รออนุมัติ (approve) → รอโอน (transfer) → โอนแล้ว (done, สถานะ transferred) · โอนไม่สำเร็จหรือเงินเด้งกลับ → account
--   1) pay.payout_accounts บัญชีที่ลูกค้าใส่ ทุกครั้งที่เปลี่ยนเป็นแถวใหม่ เลขเก็บแบบเข้ารหัส (server/pay/payout-secret.js) ฐานข้อมูลอ่านเลขไม่ออก
--   2) pay.hand_approvals คำอนุมัติของการคืน 1 รายการ เข้าบัญชีนี้ ยอดนี้ · เปลี่ยนบัญชีแล้วคำอนุมัติเดิมไม่นับ
--   3) pay.hand_transfers การโอนแต่ละครั้ง · โอนแล้วต้องมีสลิปและเลขอ้างอิงที่ไม่ซ้ำ และต้องอนุมัติก่อนเวลาที่โอน
--   4) pay.payout_nudges อีเมลขอบัญชีที่ส่งไปแล้ว: ทันที แล้ว 3, 7, 14 และ 30 วัน
--   ทาง manual ไม่มีทางกลับไปส่งผ่านผู้ให้บริการ จึงคืนสองทางไม่ได้ · ลำดับการล็อก: 0126 (บัญชีและการโอนอ่านหลังล็อกการคืนแล้ว)

BEGIN;

DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      ALTER VIEW pay.refund_items OWNER TO CURRENT_USER;   -- ล็อกตัว view อย่างเดียว ไม่เปลี่ยนอะไร
      LOCK TABLE pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- สถานะ ----------
ALTER TABLE pay.fee_refund_sends ADD COLUMN manual_at timestamptz,
  DROP CONSTRAINT fee_refund_sends_status_check, ADD CONSTRAINT fee_refund_sends_status_check CHECK (status IN ('planned', 'needs_approval', 'ready', 'sending', 'sent', 'succeeded', 'failed', 'unknown', 'manual', 'transferred', 'cancelled')),
  DROP CONSTRAINT fee_refund_sends_finished, ADD CONSTRAINT fee_refund_sends_finished CHECK ((status IN ('succeeded', 'failed', 'cancelled', 'transferred')) = (finished_at IS NOT NULL)),
  DROP CONSTRAINT fee_refund_sends_allowed, ADD CONSTRAINT fee_refund_sends_allowed CHECK (CASE WHEN status IN ('planned', 'needs_approval') THEN authorised_via IS NULL WHEN status IN ('manual', 'transferred', 'cancelled') THEN true ELSE authorised_via IS NOT NULL END);
COMMENT ON COLUMN pay.fee_refund_sends.manual_at IS 'เข้าคิวให้ทีมงานโอนเองเมื่อไร (0148) · โอนไม่สำเร็จแล้วเริ่มนับใหม่ · ใช้นับวันเตือนให้ใส่บัญชี';
CREATE INDEX fee_refund_sends_manual_idx ON pay.fee_refund_sends (booking_id) WHERE status IN ('manual', 'transferred');
DO $do$
DECLARE
  d text := (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = 'pay.fee_refund_sends'::regclass AND tgname = 'fee_refund_sends_1_guard'); n text;
BEGIN
  n := replace(replace(d, 'ready>manual''', 'ready>manual manual!transferred transferred!manual manual!cancelled'''), 'cap_day queued_at''', 'cap_day queued_at manual_at''');
  IF n NOT LIKE '%manual!cancelled''%' OR n NOT LIKE '%queued_at manual_at''%' THEN RAISE EXCEPTION 'fee_refund_sends_1_guard is not as expected'; END IF;
  DROP TRIGGER fee_refund_sends_1_guard ON pay.fee_refund_sends;
  EXECUTE n;
  /* ที่รออยู่ก่อนไฟล์นี้: นับจากที่ย้ายมา */
  SET LOCAL session_replication_role = replica;
  UPDATE pay.fee_refund_sends SET manual_at = coalesce(updated_at, created_at) WHERE status = 'manual';
  SET LOCAL session_replication_role = origin;
END $do$;

-- ---------- 1) ----------
CREATE TABLE pay.payout_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('thai', 'foreign')),
  holder_name text NOT NULL CHECK (length(holder_name) BETWEEN 1 AND 120),
  bank_code text CHECK (bank_code ~ '^[a-z][a-z0-9_]{1,29}$'),
  bank_name text NOT NULL CHECK (length(bank_name) BETWEEN 2 AND 120),
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  sealed text CHECK (sealed ~ '^enc:v1:[A-Za-z0-9+/=]+$'),
  last4 text NOT NULL CHECK (last4 ~ '^[A-Z0-9]{4}$'),
  name_match boolean NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  replaced_at timestamptz,
  replaced_why text CHECK (replaced_why IN ('changed', 'failed')),
  cleared_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT payout_accounts_bank CHECK ((kind = 'thai') = (bank_code IS NOT NULL) AND (kind <> 'thai' OR country = 'TH')),
  CONSTRAINT payout_accounts_replaced CHECK ((replaced_at IS NULL) = (replaced_why IS NULL)),
  CONSTRAINT payout_accounts_cleared CHECK ((sealed IS NULL) = (cleared_at IS NOT NULL))
);
CREATE UNIQUE INDEX payout_accounts_now ON pay.payout_accounts (booking_id) WHERE replaced_at IS NULL;
CREATE INDEX payout_accounts_user_idx ON pay.payout_accounts (user_id);
COMMENT ON TABLE pay.payout_accounts IS 'บัญชีที่ลูกค้าใส่ให้ทีมงานโอนคืน (0148) · 1 แถวต่อการใส่หรือเปลี่ยน 1 ครั้ง ไม่เขียนทับ · การจองละ 1 บัญชีที่ใช้อยู่ · ร้านและลูกค้าอ่านตารางไม่ได้ ลูกค้าเห็นผ่าน pay.payout_of · เขียนผ่าน pay.set_payout_account เท่านั้น';
COMMENT ON COLUMN pay.payout_accounts.booking_id IS 'การจองที่ลูกค้าเปิดอยู่: การจองแรกของการเช่า และการจองสุดท้ายหลังย้ายร้าน (pay.payout_home)';
COMMENT ON COLUMN pay.payout_accounts.user_id IS 'ลูกค้าเจ้าของการจองซึ่งเป็นคนใส่';
COMMENT ON COLUMN pay.payout_accounts.kind IS 'thai = บัญชีธนาคารไทย · foreign = บัญชีต่างประเทศ';
COMMENT ON COLUMN pay.payout_accounts.holder_name IS 'ชื่อบัญชี ตรงกับชื่อผู้จอง หรือคนละภาษา';
COMMENT ON COLUMN pay.payout_accounts.bank_code IS 'รหัสธนาคารไทย (catalog.choices bank) · Null = ต่างประเทศ';
COMMENT ON COLUMN pay.payout_accounts.bank_name IS 'ชื่อธนาคารตอนใส่';
COMMENT ON COLUMN pay.payout_accounts.country IS 'ประเทศของธนาคาร (ISO 2 ตัว)';
COMMENT ON COLUMN pay.payout_accounts.sealed IS 'เลขบัญชีหรือ IBAN, SWIFT และที่อยู่เจ้าของบัญชี เข้ารหัสด้วย PAYOUT_SECRET_KEY ซึ่งไม่อยู่ในฐานข้อมูล · Null = ลบแล้วเมื่อครบกำหนด';
COMMENT ON COLUMN pay.payout_accounts.last4 IS '4 ตัวท้าย ที่เดียวที่หน้าเว็บและอีเมลแสดง';
COMMENT ON COLUMN pay.payout_accounts.name_match IS 'ชื่อตรงกับผู้จอง · false = คนละภาษา คนอนุมัติต้องเทียบเอง';
COMMENT ON COLUMN pay.payout_accounts.accepted_at IS 'ลูกค้ายอมรับว่าได้เงินทางบัญชีแทนช่องทางเดิมเมื่อ';
COMMENT ON COLUMN pay.payout_accounts.replaced_at IS 'เลิกใช้เมื่อ · Null = ที่ใช้อยู่';
COMMENT ON COLUMN pay.payout_accounts.replaced_why IS 'changed = ลูกค้าเปลี่ยน · failed = โอนไม่สำเร็จหรือเงินเด้งกลับ';
COMMENT ON COLUMN pay.payout_accounts.cleared_at IS 'ลบเลขเต็มเมื่อ เหลือ 4 ตัวท้าย (pay.clear_payout_accounts)';

-- ---------- 2) ----------
CREATE TABLE pay.hand_approvals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  send_id uuid NOT NULL REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES pay.payout_accounts (id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  user_id uuid NOT NULL DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE RESTRICT,
  admin_since timestamptz NOT NULL,
  owner_since timestamptz,
  ask_id uuid REFERENCES pay.approval_asks (id) ON DELETE RESTRICT,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hand_approvals_once UNIQUE NULLS NOT DISTINCT (send_id, account_id, user_id, admin_since, owner_since)
);
CREATE INDEX hand_approvals_account_idx ON pay.hand_approvals (account_id);
CREATE INDEX hand_approvals_user_idx ON pay.hand_approvals (user_id);
COMMENT ON TABLE pay.hand_approvals IS 'ใครอนุมัติให้โอนคืนรายการไหน เข้าบัญชีไหน ยอดเท่าไร (0148) · เจ้าของคนเดียว หรือ admin อื่น 2 คน เหมือน pay.fee_refund_approvals · เพิ่มได้อย่างเดียว';
COMMENT ON COLUMN pay.hand_approvals.send_id IS 'การคืนที่อนุมัติ';
COMMENT ON COLUMN pay.hand_approvals.account_id IS 'บัญชีที่เห็นตอนอนุมัติ · เปลี่ยนบัญชีแล้วไม่นับ';
COMMENT ON COLUMN pay.hand_approvals.amount IS 'ยอดที่เห็นตอนอนุมัติ (สตางค์)';
COMMENT ON COLUMN pay.hand_approvals.user_id IS 'คนที่อนุมัติ';
COMMENT ON COLUMN pay.hand_approvals.admin_since IS 'เป็น admin ตั้งแต่เมื่อไร · ถอดแล้วเพิ่มกลับ คำอนุมัติเดิมไม่นับ';
COMMENT ON COLUMN pay.hand_approvals.owner_since IS 'อนุมัติในฐานะเจ้าของ ซึ่งเป็นตั้งแต่เมื่อไร · Null = ในฐานะ admin';
COMMENT ON COLUMN pay.hand_approvals.ask_id IS 'คำขออนุมัติคนเดียวของเจ้าของที่ยืนยันตัวใหม่แล้ว';

-- ---------- 3) ----------
CREATE TABLE pay.hand_transfers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  send_id uuid NOT NULL REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES pay.payout_accounts (id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL CHECK (status IN ('done', 'failed')),
  bank_ref text CHECK (bank_ref ~ '^[A-Z0-9-]{4,60}$'),
  slip_key text CHECK (slip_key ~ '^private/slips/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|jpg|png)$'),
  slip_sha256 text CHECK (slip_sha256 ~ '^[0-9a-f]{64}$'),
  transferred_at timestamptz,
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  bounced_at timestamptz,
  bounced_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  bounce_reason text CHECK (length(bounce_reason) BETWEEN 5 AND 300),
  told_at timestamptz,
  twice_at timestamptz,
  twice_refund text CHECK (twice_refund ~ '^[A-Za-z0-9_-]{4,100}$'),
  twice_done_at timestamptz,
  twice_done_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  twice_reason text CHECK (length(twice_reason) BETWEEN 5 AND 300),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT hand_transfers_proof CHECK (CASE WHEN status = 'done' THEN num_nulls(bank_ref, slip_key, slip_sha256, transferred_at) = 0 ELSE num_nonnulls(bank_ref, slip_key, slip_sha256, transferred_at, bounced_at) = 0 END),
  CONSTRAINT hand_transfers_twice CHECK ((twice_at IS NULL) = (twice_refund IS NULL) AND (twice_done_at IS NULL) = (twice_reason IS NULL) AND (twice_done_at IS NULL OR twice_at IS NOT NULL)),
  CONSTRAINT hand_transfers_bounced CHECK ((bounced_at IS NULL) = (bounce_reason IS NULL))
);
CREATE UNIQUE INDEX hand_transfers_ref ON pay.hand_transfers (bank_ref) WHERE bank_ref IS NOT NULL;
CREATE UNIQUE INDEX hand_transfers_one ON pay.hand_transfers (send_id) WHERE status = 'done' AND bounced_at IS NULL;
CREATE INDEX hand_transfers_send_idx ON pay.hand_transfers (send_id);
CREATE INDEX hand_transfers_account_idx ON pay.hand_transfers (account_id);
COMMENT ON TABLE pay.hand_transfers IS 'การโอนคืนโดยทีมงานแต่ละครั้ง และผล (0148) · การคืน 1 รายการมีการโอนที่สำเร็จได้ครั้งเดียว · เขียนผ่าน pay.record_transfer และ pay.transfer_failed เท่านั้น';
COMMENT ON COLUMN pay.hand_transfers.send_id IS 'การคืนรายการไหน';
COMMENT ON COLUMN pay.hand_transfers.account_id IS 'โอนเข้าบัญชีไหน';
COMMENT ON COLUMN pay.hand_transfers.amount IS 'ยอดที่โอน (สตางค์) เท่ากับที่ต้องคืนเสมอ ค่าโอนเราออก';
COMMENT ON COLUMN pay.hand_transfers.status IS 'done = โอนแล้ว · failed = โอนไม่ได้';
COMMENT ON COLUMN pay.hand_transfers.bank_ref IS 'เลขอ้างอิงของธนาคาร ตัวพิมพ์ใหญ่ ไม่มีช่องว่าง ซ้ำกับรายการอื่นไม่ได้';
COMMENT ON COLUMN pay.hand_transfers.slip_key IS 'ไฟล์สลิปในที่เก็บส่วนตัว เปิดได้เฉพาะ admin';
COMMENT ON COLUMN pay.hand_transfers.slip_sha256 IS 'แฮชของไฟล์สลิป';
COMMENT ON COLUMN pay.hand_transfers.transferred_at IS 'โอนเมื่อ ตามสลิป';
COMMENT ON COLUMN pay.hand_transfers.reason IS 'หมายเหตุของคนที่บันทึก';
COMMENT ON COLUMN pay.hand_transfers.bounced_at IS 'เงินเด้งกลับเมื่อ (บันทึกหลังโอนแล้ว)';
COMMENT ON COLUMN pay.hand_transfers.bounced_by IS 'ใครบันทึกว่าเงินเด้งกลับ';
COMMENT ON COLUMN pay.hand_transfers.bounce_reason IS 'เหตุผลที่เงินเด้งกลับ';
COMMENT ON COLUMN pay.hand_transfers.told_at IS 'บอกลูกค้าว่าโอนแล้วเมื่อ ครั้งเดียว';
COMMENT ON COLUMN pay.hand_transfers.twice_at IS 'ผู้ให้บริการแจ้งว่าคืนรายการนี้สำเร็จหลังจากเราโอนไปแล้วเมื่อ: ลูกค้าอาจได้สองทาง คนต้องตรวจ';
COMMENT ON COLUMN pay.hand_transfers.twice_refund IS 'เลขการคืนของผู้ให้บริการที่แจ้งมา';
COMMENT ON COLUMN pay.hand_transfers.twice_done_at IS 'คนปิดเรื่องได้เงินสองทางเมื่อ';
COMMENT ON COLUMN pay.hand_transfers.twice_done_by IS 'ใครปิดเรื่อง';
COMMENT ON COLUMN pay.hand_transfers.twice_reason IS 'ปิดเรื่องเพราะอะไร เช่น ลูกค้าคืนแล้ว';

-- ---------- 4) ----------
CREATE TABLE pay.payout_nudges (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  since timestamptz NOT NULL,
  step smallint NOT NULL CHECK (step IN (0, 3, 7, 14, 30)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payout_nudges_once UNIQUE (booking_id, since, step)
);
COMMENT ON TABLE pay.payout_nudges IS 'อีเมลขอให้ลูกค้าใส่บัญชีที่ส่งไปแล้ว (0148) · ส่งครั้งละ 1 ขั้น ครบ 30 วันแล้วหยุด รายการยังค้างเป็นเงินที่ต้องคืน';
COMMENT ON COLUMN pay.payout_nudges.booking_id IS 'การจองที่ขอบัญชี';
COMMENT ON COLUMN pay.payout_nudges.since IS 'เริ่มรอบัญชีเมื่อไร มีรายการใหม่หรือโอนไม่สำเร็จแล้วเริ่มนับใหม่';
COMMENT ON COLUMN pay.payout_nudges.step IS 'ครั้งของวันที่เท่าไร 0 = ทันที';

COMMENT ON COLUMN pay.payout_accounts.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN pay.payout_accounts.created_by IS 'ใครเพิ่ม';
COMMENT ON COLUMN pay.payout_accounts.created_at IS 'เพิ่มเมื่อ';
COMMENT ON COLUMN pay.payout_accounts.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.payout_accounts.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.payout_accounts.row_version IS 'เลขรุ่นของแถว';
COMMENT ON COLUMN pay.hand_transfers.archived_at IS 'ปิดใช้งานเมื่อ (ยังไม่ใช้)';
COMMENT ON COLUMN pay.hand_transfers.created_by IS 'ใครเพิ่ม';
COMMENT ON COLUMN pay.hand_transfers.created_at IS 'เพิ่มเมื่อ';
COMMENT ON COLUMN pay.hand_transfers.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.hand_transfers.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.hand_transfers.row_version IS 'เลขรุ่นของแถว';
COMMENT ON COLUMN pay.hand_approvals.created_by IS 'ใครเพิ่ม';
COMMENT ON COLUMN pay.hand_approvals.created_at IS 'อนุมัติเมื่อ';
COMMENT ON COLUMN pay.payout_nudges.created_at IS 'ส่งเมื่อ';

DO $do$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payout_accounts', 'hand_approvals', 'hand_transfers', 'payout_nudges'] LOOP
    EXECUTE format('COMMENT ON COLUMN pay.%I.id IS %L', t, 'รหัสแถว (uuidv7)');
    EXECUTE format('ALTER TABLE pay.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON pay.%I FOR EACH ROW EXECUTE FUNCTION pay.never_delete()', t || '_kept', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON pay.%I FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete()', t || '_not_emptied', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['payout_accounts', 'hand_transfers'] LOOP EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON pay.%I FOR EACH ROW EXECUTE FUNCTION sys.touch_row()', t || '_touch', t); END LOOP;
END $do$;
CREATE TRIGGER payout_accounts_1_guard BEFORE UPDATE ON pay.payout_accounts FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'replaced_at replaced_why cleared_at', 'sealed', '', '', '');
CREATE TRIGGER hand_approvals_1_guard BEFORE UPDATE ON pay.hand_approvals FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', '', '', '', '');
CREATE TRIGGER hand_transfers_1_guard BEFORE UPDATE ON pay.hand_transfers FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'bounced_at bounced_by bounce_reason told_at twice_at twice_refund twice_done_at twice_done_by twice_reason', '', '', '', '');
CREATE TRIGGER payout_nudges_1_guard BEFORE UPDATE ON pay.payout_nudges FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', '', '', '', '');
/* หลังบ้านอ่านได้ทุกอย่างยกเว้นเลขที่เข้ารหัส ซึ่งเปิดผ่าน pay.open_payout_account ที่ลงประวัติทุกครั้ง */
GRANT SELECT (id, booking_id, user_id, kind, holder_name, bank_code, bank_name, country, last4, name_match, accepted_at, replaced_at, replaced_why, cleared_at, created_at) ON pay.payout_accounts TO chounngang_admin, chounngang_worker;
GRANT SELECT ON pay.hand_approvals, pay.hand_transfers, pay.payout_nudges TO chounngang_admin;
CREATE POLICY payout_accounts_team ON pay.payout_accounts FOR SELECT TO chounngang_admin, chounngang_worker USING (true);
CREATE POLICY hand_approvals_team ON pay.hand_approvals FOR SELECT TO chounngang_admin USING (true);
CREATE POLICY payout_nudges_team ON pay.payout_nudges FOR SELECT TO chounngang_admin USING (true);
CREATE POLICY hand_transfers_team ON pay.hand_transfers FOR SELECT TO chounngang_admin USING (true);

-- ---------- อยู่ขั้นไหน ----------
/* การจองที่ลูกค้าเปิดอยู่: การจองแรกของการเช่า แล้วตามการย้ายร้านไปจนถึงสุดท้าย */
CREATE FUNCTION pay.payout_home(p_booking uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH RECURSIVE line AS (SELECT coalesce(b.rental_id, b.id) AS id, 0 AS n FROM booking.bookings b WHERE b.id = p_booking
    UNION ALL SELECT x.moved_to_booking_id, line.n + 1 FROM line JOIN booking.bookings x ON x.id = line.id WHERE x.moved_to_booking_id IS NOT NULL AND line.n < 50) SELECT id FROM line ORDER BY n DESC LIMIT 1 $$;
COMMENT ON FUNCTION pay.payout_home(uuid) IS 'การจองที่เก็บบัญชีรับเงินคืนของการจองนี้ (0148)';

/* การคืนทุกรายการที่ทีมงานโอนเอง ของการจองนี้ การจองก่อนย้ายร้าน และวันที่ต่อ */
CREATE FUNCTION pay.payout_sends(p_home uuid) RETURNS SETOF pay.fee_refund_sends
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH RECURSIVE line AS (SELECT p_home AS id UNION SELECT b.id FROM line JOIN booking.bookings b ON b.moved_to_booking_id = line.id),
  every AS (SELECT id FROM line UNION SELECT b.id FROM booking.bookings b JOIN line ON b.rental_id = line.id)
  SELECT s.* FROM pay.fee_refund_sends s JOIN every ON every.id = s.booking_id WHERE s.status IN ('manual', 'transferred') $$;
COMMENT ON FUNCTION pay.payout_sends(uuid) IS 'การคืนที่ทีมงานโอนเองของการจองนี้ทั้งหมด (0148)';

/* บัญชีที่ใช้กับการคืนนี้ตอนนี้ */
CREATE FUNCTION pay.hand_account(p_send uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT a.id FROM pay.fee_refund_sends s JOIN pay.payout_accounts a ON a.booking_id = pay.payout_home(s.booking_id) AND a.replaced_at IS NULL WHERE s.id = p_send $$;
COMMENT ON FUNCTION pay.hand_account(uuid) IS 'บัญชีที่ลูกค้าใช้อยู่สำหรับการคืนนี้ (0148)';

/* อนุมัติครบเมื่อไร ให้โอนรายการนี้เข้าบัญชีนี้ · Null = ยังไม่ครบ · นับเฉพาะคนที่ยังเป็น admin อยู่ เหมือน pay.approved_by */
CREATE FUNCTION pay.hand_yes_at(p_send uuid, p_account uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH good AS (SELECT a.user_id, a.owner_since, min(a.created_at) AS at FROM pay.hand_approvals a JOIN pay.fee_refund_sends s ON s.id = a.send_id AND s.amount = a.amount
      JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL AND p.admin_since = a.admin_since WHERE a.send_id = p_send AND a.account_id = p_account GROUP BY a.user_id, a.owner_since)
  SELECT least((SELECT min(g.at) FROM good g JOIN core.owner_now() o ON o.user_id = g.user_id AND o.owner_since = g.owner_since),
               (SELECT g.at FROM good g WHERE g.owner_since IS NULL AND NOT core.is_platform_owner(g.user_id) ORDER BY g.at OFFSET 1 LIMIT 1)) $$;
COMMENT ON FUNCTION pay.hand_yes_at(uuid, uuid) IS 'อนุมัติครบให้โอนเข้าบัญชีนี้เมื่อไร Null = ยังไม่ครบ (0148)';

/* 24 ชั่วโมงหลังใส่หรือเปลี่ยนบัญชี: เจ้าของตัวจริงมีเวลาเห็นอีเมลก่อนเงินออก ถ้ามีคนเข้าบัญชีลูกค้าได้ */
CREATE FUNCTION pay.hand_state(p_send uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN s.status = 'transferred' THEN 'done' WHEN s.status <> 'manual' OR s.stop_reason = 'closed' THEN NULL
      WHEN s.stop_reason NOT IN ('over_days', 'cannot') OR pay.dispute_open(s.fee_charge_id, s.disputes_ok) THEN 'held' WHEN s.booking_id IS NULL THEN 'no_booking' WHEN a.id IS NULL THEN 'account'
      WHEN pay.hand_yes_at(s.id, a.id) IS NOT NULL THEN 'transfer' WHEN a.created_at + interval '24 hours' > clock_timestamp() THEN 'wait' ELSE 'approve' END
    FROM pay.fee_refund_sends s LEFT JOIN pay.payout_accounts a ON a.booking_id = pay.payout_home(s.booking_id) AND a.replaced_at IS NULL WHERE s.id = p_send $$;
COMMENT ON FUNCTION pay.hand_state(uuid) IS 'การคืนที่ทีมงานโอนเองอยู่ขั้นไหน: account, wait, approve, transfer, done, held, no_booking (0148)';

-- ---------- ลูกค้า ----------
/* ล็อกการคืนทุกรายการของการจองนี้พร้อมกัน: เปลี่ยนบัญชี อนุมัติ และบันทึกโอน ทำพร้อมกันไม่ได้ */
CREATE FUNCTION pay.hold_payouts(p_home uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT pay.lock_money(ARRAY(SELECT s.id FROM pay.payout_sends(p_home) s), '{}', '{}', ARRAY[p_home]) $$;
COMMENT ON FUNCTION pay.hold_payouts(uuid) IS 'ล็อกการคืนที่ทีมงานโอนเองของการจองนี้ ตามลำดับ 0126 (0148)';

CREATE FUNCTION pay.set_payout_account(p_booking uuid, p_kind text, p_name text, p_bank_code text, p_bank_name text, p_country text, p_sealed text, p_last4 text, p_match boolean, OUT account_id uuid, OUT changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_home uuid := pay.payout_home(p_booking); v_old uuid;
BEGIN
  IF app.shop_id() IS NOT NULL OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = p_booking AND customer_id = app.user_id()) OR NOT EXISTS (SELECT 1 FROM booking.bookings WHERE id = v_home AND customer_id = app.user_id()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  PERFORM pay.hold_payouts(v_home);
  IF NOT EXISTS (SELECT 1 FROM pay.payout_sends(v_home) s WHERE pay.hand_state(s.id) IN ('account', 'wait', 'approve', 'transfer')) THEN PERFORM pay.no('no_payout_waiting'); END IF;
  IF (SELECT count(*) FROM pay.payout_accounts WHERE booking_id = v_home AND created_at > clock_timestamp() - interval '24 hours') >= 10 THEN PERFORM pay.no('too_many_accounts'); END IF;   -- ทุกครั้งมีอีเมล 1 ฉบับ
  SELECT id INTO v_old FROM pay.payout_accounts WHERE booking_id = v_home AND replaced_at IS NULL FOR UPDATE;
  UPDATE pay.payout_accounts SET replaced_at = clock_timestamp(), replaced_why = 'changed' WHERE id = v_old;
  INSERT INTO pay.payout_accounts (booking_id, user_id, kind, holder_name, bank_code, bank_name, country, sealed, last4, name_match)
  VALUES (v_home, app.user_id(), p_kind, p_name, p_bank_code, p_bank_name, p_country, p_sealed, p_last4, p_match) RETURNING id INTO account_id;
  changed := v_old IS NOT NULL;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)   -- ไม่มีเลขบัญชี แม้แต่ 4 ตัวท้าย
  VALUES (app.user_id(), 'payment.payout_account', 'pay.payout_accounts', account_id::text, 'risky', jsonb_build_object('booking', (SELECT ref_no FROM booking.bookings WHERE id = v_home), 'changed', changed), 'ลูกค้าใส่บัญชีรับเงินคืน', 'api:customer');
END $$;
COMMENT ON FUNCTION pay.set_payout_account(uuid, text, text, text, text, text, text, text, boolean) IS 'ลูกค้าใส่หรือเปลี่ยนบัญชีรับเงินคืนของการจองตัวเอง (0148)';

/* ที่ลูกค้าเห็น: ยอดที่รอโอน บัญชีที่ใส่ (4 ตัวท้าย) และที่โอนแล้ว · ไม่บอกเหตุผลภายใน */
CREATE FUNCTION pay.payout_of(p_booking uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH home AS (SELECT pay.payout_home(b.id) AS id FROM booking.bookings b WHERE b.id = p_booking AND app.shop_id() IS NULL AND b.customer_id = app.user_id()),
  s AS (SELECT x.id, x.amount, pay.hand_state(x.id) AS state FROM home, pay.payout_sends(home.id) x),
  w AS (SELECT coalesce(sum(amount) FILTER (WHERE state IN ('account', 'wait', 'approve', 'transfer')), 0) AS amount, bool_or(state = 'account') AS asks, bool_and(state = 'transfer') FILTER (WHERE state IN ('wait', 'approve', 'transfer')) AS all_yes FROM s),
  d AS (SELECT jsonb_agg(jsonb_build_object('amount', t.amount, 'at', t.transferred_at, 'last4', a.last4, 'bank', a.bank_name, 'bankCode', a.bank_code) ORDER BY t.transferred_at) AS done FROM s JOIN pay.hand_transfers t ON t.send_id = s.id AND t.status = 'done' AND t.bounced_at IS NULL JOIN pay.payout_accounts a ON a.id = t.account_id WHERE s.state = 'done')
  SELECT jsonb_build_object('amount', w.amount, 'state', CASE WHEN w.amount = 0 THEN 'done' WHEN w.asks THEN 'account' WHEN w.all_yes THEN 'transfer' ELSE 'checking' END,
           'failed', w.asks AND EXISTS (SELECT 1 FROM pay.payout_accounts a WHERE a.booking_id = home.id AND a.replaced_why = 'failed'),
           'account', (SELECT jsonb_build_object('kind', a.kind, 'name', a.holder_name, 'bank', a.bank_name, 'bankCode', a.bank_code, 'country', a.country, 'last4', a.last4, 'since', a.created_at) FROM pay.payout_accounts a WHERE a.booking_id = home.id AND a.replaced_at IS NULL AND w.amount > 0),
           'done', coalesce(d.done, '[]'))
    FROM home, w, d WHERE w.amount > 0 OR d.done IS NOT NULL $$;
COMMENT ON FUNCTION pay.payout_of(uuid) IS 'การคืนที่ทีมงานโอนเอง ตามที่เจ้าของการจองเห็น (0148)';

/* ค่าจองที่ยังไม่ได้คืนของการจองนี้ จะคืนทางไหนเท่าไรถ้าคืนตอนนี้ · นับ 60 วันแยกแต่ละก้อน */
CREATE FUNCTION pay.refund_ways(p_booking uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('hand', coalesce((SELECT sum(c.amount - c.refund_amount) FROM pay.fee_charges c WHERE c.target_id = ANY (p.targets) AND c.outcome = 'applied' AND pay.too_old(c.paid_at)), 0), 'pretend', greatest(p.pretend, 0))
    FROM pay.paid_for(p_booking) p $$;
COMMENT ON FUNCTION pay.refund_ways(uuid) IS 'ค่าจองที่ยังไม่ได้คืน ส่วนที่ทีมงานต้องโอนเอง และส่วนที่จ่ายจำลอง (0148)';
/* ลูกค้าถามของการจองตัวเอง · p_part = ส่วนต่างที่จะคืนเข้าบัตรเมื่อเปลี่ยนวัน: ก้อนที่จ่ายมานานเกินไปทีมงานโอน */
CREATE FUNCTION pay.ways_for_me(p_booking uuid, p_part bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_part IS NULL THEN pay.refund_ways(b.id) ELSE jsonb_build_object('hand', (SELECT coalesce(sum(x.amount), 0) FROM pay.card_parts(b.id, p_part) x JOIN pay.fee_charges c ON c.id = x.fee_charge_id WHERE pay.too_old(c.paid_at)), 'pretend', 0) END
    FROM booking.bookings b WHERE b.id = p_booking AND (session_user IN ('chounngang_admin', 'chounngang_worker') OR (app.shop_id() IS NULL AND b.customer_id = app.user_id())) $$;
COMMENT ON FUNCTION pay.ways_for_me(uuid, bigint) IS 'ก่อนยกเลิกหรือเปลี่ยนวัน: เงินคืนส่วนไหนทีมงานต้องโอนเอง เฉพาะเจ้าของการจองและทีมงาน (0148)';

/* มีเงินที่ต้องโอนเข้าบัญชี แต่ยังไม่มีบัญชี: ปิดบัญชีผู้ใช้แล้วจะใส่ไม่ได้อีก จึงให้ใส่ก่อน (server/routes/account.js) */
CREATE FUNCTION pay.payout_needed(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (session_user = 'chounngang_worker' OR p_user = app.user_id()) AND EXISTS (SELECT 1 FROM pay.fee_refund_sends s JOIN booking.bookings b ON b.id = s.booking_id JOIN pay.fee_charges c ON c.id = s.fee_charge_id
    WHERE b.customer_id = p_user AND (s.status = 'manual' AND s.stop_reason IN ('over_days', 'cannot') OR s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND pay.too_old(c.paid_at)) AND pay.hand_account(s.id) IS NULL) $$;
COMMENT ON FUNCTION pay.payout_needed(uuid) IS 'ลูกค้าคนนี้ยังต้องใส่บัญชีรับเงินคืนไหม (0148)';

-- ---------- ทีมงาน ----------
/* เปิดดูเลขเต็ม: admin เท่านั้น ลงประวัติทุกครั้งในธุรกรรมเดียวกัน · คืนข้อความที่เข้ารหัสไว้ เซิร์ฟเวอร์ถอดเอง */
CREATE FUNCTION pay.open_payout_account(p_account uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  a pay.payout_accounts;
BEGIN
  PERFORM pay.deciding('เปิดดูเลขบัญชี');
  SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account;
  IF a.id IS NULL THEN PERFORM pay.no('no_account'); END IF;
  IF a.sealed IS NULL THEN PERFORM pay.no('account_cleared'); END IF;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.payout_opened', 'pay.payout_accounts', a.id::text, 'risky', jsonb_build_object('booking', (SELECT ref_no FROM booking.bookings WHERE id = a.booking_id)), 'เปิดดูเลขบัญชีที่ลูกค้าใส่เพื่อโอนคืน', 'api:admin');
  RETURN a.sealed;
END $$;
COMMENT ON FUNCTION pay.open_payout_account(uuid) IS 'admin เปิดเลขบัญชีเต็มเพื่อโอนคืน ลงประวัติทุกครั้ง (0148)';

/* คำอนุมัติ 1 คน: ตรวจทุกอย่างหลังล็อก · คืนขั้นที่อยู่ตอนนี้ */
CREATE FUNCTION pay.yes_by_hand(p_send uuid, p_account uuid, p_amount bigint, p_ask uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_state text;
BEGIN
  s := pay.hold_send(p_send); PERFORM pay.hold_payouts(pay.payout_home(s.booking_id));
  v_state := pay.hand_state(p_send);
  IF v_state = 'wait' THEN PERFORM pay.no('account_too_new'); END IF;
  IF v_state IS DISTINCT FROM 'approve' THEN PERFORM pay.no('not_waiting'); END IF;
  IF pay.hand_account(p_send) IS DISTINCT FROM p_account OR s.amount IS DISTINCT FROM p_amount THEN PERFORM pay.no('items_changed'); END IF;
  INSERT INTO pay.hand_approvals (send_id, account_id, amount, user_id, ask_id) VALUES (p_send, p_account, p_amount, app.user_id(), p_ask) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN PERFORM pay.no('already_approved'); END IF;
  v_state := pay.hand_state(p_send);
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.transfer_approved', 'pay.fee_refund_sends', p_send::text, 'risky', jsonb_build_object('amount', s.amount, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id), 'alone', p_ask IS NOT NULL, 'enough', v_state = 'transfer'), trim(p_reason), 'api:admin');
  RETURN v_state;
END $$;
COMMENT ON FUNCTION pay.yes_by_hand(uuid, uuid, bigint, uuid, text) IS 'จดคำอนุมัติให้โอนคืนเข้าบัญชีนี้ 1 คน (0148) · เรียกจาก pay.approve_transfer และ pay.approve_alone เท่านั้น';
CREATE FUNCTION pay.approve_transfer(p_send uuid, p_account uuid, p_amount bigint, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pay.deciding(p_reason);
  IF core.is_platform_owner(app.user_id()) THEN PERFORM pay.no('owner_needs_proof'); END IF;   -- เจ้าของยืนยันตัวใหม่ก่อน (pay.approve_alone)
  RETURN pay.yes_by_hand(p_send, p_account, p_amount, NULL, p_reason);
END $$;
COMMENT ON FUNCTION pay.approve_transfer(uuid, uuid, bigint, text) IS 'admin ที่ไม่ใช่เจ้าของอนุมัติการโอนคืน ครบ 2 คนจึงโอนได้ (0148)';

/* การโอนที่บันทึก: ฐานข้อมูลตรวจเองอีกครั้งไม่ว่าเขียนมาทางไหน */
CREATE FUNCTION pay.transfer_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; a pay.payout_accounts; v_yes timestamptz;
BEGIN
  IF num_nonnulls(NEW.bounced_at, NEW.bounced_by, NEW.bounce_reason, NEW.told_at, NEW.twice_at, NEW.twice_done_at) > 0 THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = NEW.send_id; SELECT * INTO a FROM pay.payout_accounts WHERE id = NEW.account_id;
  IF s.status <> 'manual' OR NEW.amount <> s.amount OR a.booking_id IS DISTINCT FROM pay.payout_home(s.booking_id) THEN RAISE EXCEPTION 'transfer_other' USING ERRCODE = '23514'; END IF;
  v_yes := pay.hand_yes_at(s.id, a.id);
  IF v_yes IS NULL THEN RAISE EXCEPTION 'transfer_not_approved' USING ERRCODE = '23514'; END IF;
  IF NEW.status = 'done' AND (NEW.transferred_at < date_trunc('minute', v_yes) OR NEW.transferred_at > clock_timestamp() + interval '1 minute' OR (a.replaced_at IS NOT NULL AND NEW.transferred_at >= a.replaced_at)) THEN RAISE EXCEPTION 'transfer_time' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.transfer_rules() IS 'การโอนคืนต้องตรงกับรายการ ยอด บัญชี และคำอนุมัติ (0148)';
CREATE TRIGGER hand_transfers_2_rules BEFORE INSERT ON pay.hand_transfers FOR EACH ROW EXECUTE FUNCTION pay.transfer_rules();

/* โอนแล้ว · บัญชีที่ลูกค้าเปลี่ยนหลังโอน: บันทึกได้ถ้าโอนก่อนเปลี่ยน เพราะเงินออกไปแล้วจริง */
CREATE FUNCTION pay.record_transfer(p_send uuid, p_account uuid, p_amount bigint, p_ref text, p_at timestamptz, p_slip text, p_sha256 text, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; a pay.payout_accounts; v_id uuid; v_state text; v_yes timestamptz; v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '\s', '', 'g'));
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send); PERFORM pay.hold_payouts(pay.payout_home(s.booking_id));
  IF p_slip IS NULL OR p_sha256 IS NULL THEN PERFORM pay.no('slip_needed'); END IF;
  v_state := pay.hand_state(p_send);
  IF v_state IS NULL OR v_state IN ('done', 'held', 'no_booking') THEN PERFORM pay.no('not_waiting'); END IF;
  IF p_amount IS DISTINCT FROM s.amount THEN PERFORM pay.no('items_changed'); END IF;
  SELECT * INTO a FROM pay.payout_accounts WHERE id = p_account AND booking_id = pay.payout_home(s.booking_id);
  IF a.id IS NULL THEN PERFORM pay.no('items_changed'); END IF;
  v_yes := pay.hand_yes_at(p_send, p_account);
  IF v_yes IS NULL THEN PERFORM pay.no('not_approved'); END IF;
  IF a.replaced_at IS NOT NULL AND (a.replaced_why <> 'changed' OR p_at >= a.replaced_at) THEN PERFORM pay.no('account_changed'); END IF;
  IF p_at IS NULL OR p_at < date_trunc('minute', v_yes) OR p_at > clock_timestamp() + interval '1 minute' THEN PERFORM pay.no('transfer_time'); END IF;
  IF EXISTS (SELECT 1 FROM pay.hand_transfers t WHERE t.bank_ref = v_ref) THEN PERFORM pay.no('bank_ref_used'); END IF;
  INSERT INTO pay.hand_transfers (send_id, account_id, amount, status, bank_ref, slip_key, slip_sha256, transferred_at, reason) VALUES (p_send, p_account, s.amount, 'done', v_ref, p_slip, p_sha256, p_at, trim(p_reason)) RETURNING id INTO v_id;
  UPDATE pay.fee_refund_sends SET status = 'transferred' WHERE id = p_send;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.transfer_done', 'pay.hand_transfers', v_id::text, 'risky', jsonb_build_object('amount', s.amount, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id), 'bankRef', v_ref, 'slip', p_sha256,
    'approvedBy', (SELECT jsonb_agg(coalesce(u.display_name, u.email) ORDER BY u.id) FROM core.users u WHERE u.id IN (SELECT h.user_id FROM pay.hand_approvals h WHERE h.send_id = p_send AND h.account_id = p_account)),
    'alone', EXISTS (SELECT 1 FROM pay.hand_approvals h JOIN core.owner_now() o ON o.user_id = h.user_id AND o.owner_since = h.owner_since WHERE h.send_id = p_send AND h.account_id = p_account)), trim(p_reason), 'api:admin');
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN PERFORM pay.no('bank_ref_used'); RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.record_transfer(uuid, uuid, bigint, text, timestamptz, text, text, text) IS 'admin บันทึกว่าโอนคืนแล้ว พร้อมสลิปและเลขอ้างอิง (0148)';

/* โอนไม่ได้ (อนุมัติแล้วแต่ธนาคารไม่รับ) หรือเงินเด้งกลับหลังบันทึกว่าโอนแล้ว: บัญชีนั้นเลิกใช้ รอลูกค้าใส่ใหม่ และต้องอนุมัติใหม่ */
CREATE FUNCTION pay.transfer_failed(p_send uuid, p_account uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_home uuid; v_state text; v_id uuid;
BEGIN
  PERFORM pay.deciding(p_reason); s := pay.hold_send(p_send); v_home := pay.payout_home(s.booking_id); PERFORM pay.hold_payouts(v_home);
  v_state := pay.hand_state(p_send);
  IF v_state = 'done' THEN
    UPDATE pay.hand_transfers SET bounced_at = clock_timestamp(), bounced_by = app.user_id(), bounce_reason = trim(p_reason) WHERE send_id = p_send AND account_id = p_account AND status = 'done' AND bounced_at IS NULL RETURNING id INTO v_id;
    IF v_id IS NULL THEN PERFORM pay.no('items_changed'); END IF;
    UPDATE pay.fee_refund_sends SET status = 'manual' WHERE id = p_send;
  ELSIF v_state = 'transfer' AND pay.hand_account(p_send) = p_account THEN
    INSERT INTO pay.hand_transfers (send_id, account_id, amount, status, reason) VALUES (p_send, p_account, s.amount, 'failed', trim(p_reason)) RETURNING id INTO v_id;
    UPDATE pay.fee_refund_sends SET manual_at = clock_timestamp() WHERE id = p_send;
  ELSE PERFORM pay.no(CASE WHEN v_state = 'transfer' THEN 'items_changed' ELSE 'not_waiting' END); END IF;
  UPDATE pay.payout_accounts SET replaced_at = clock_timestamp(), replaced_why = 'failed' WHERE id = p_account AND replaced_at IS NULL;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.transfer_failed', 'pay.hand_transfers', v_id::text, 'risky', jsonb_build_object('amount', s.amount, 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id), 'bounced', v_state = 'done'), trim(p_reason), 'api:admin');
  RETURN v_id;
END $$;
COMMENT ON FUNCTION pay.transfer_failed(uuid, uuid, text) IS 'admin บันทึกว่าโอนคืนไม่สำเร็จหรือเงินเด้งกลับ กลับไปรอบัญชีใหม่ (0148)';

/* การคืนที่เราคิดว่าไม่ผ่าน ผู้ให้บริการแจ้งผลใหม่ ทั้งที่รายการแทนย้ายมาโอนเองแล้ว (server/pay/refunds.js, pay.close_refunded)
     SUCCEEDED ยังไม่ได้โอน → closed: รายการเดิมคืนสำเร็จ รายการโอนเองจบ โอนไม่ได้อีก · โอนไปแล้ว → twice: ไม่แก้ผล จดไว้และเตือน ลูกค้าอาจได้สองทาง
     PENDING → held: หยุดไว้จนรู้ผล · FAILED หลังจากหยุดไว้ → back: กลับไปรอโอนเหมือนเดิม · Null = ไม่มีรายการโอนเองของหนี้เดียวกัน */
CREATE FUNCTION pay.refunded_after_all(p_send uuid, p_refund text, p_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; m pay.fee_refund_sends; v_transfer uuid; v_ref text;
BEGIN
  PERFORM pay.lock_money(ARRAY[p_send]); SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  IF s.status IS DISTINCT FROM 'failed' OR p_refund IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO m FROM pay.fee_refund_sends x WHERE x.fee_charge_id = s.fee_charge_id AND x.id <> s.id AND x.amount = s.amount AND (x.fee_refund_id, x.part_refund_id) IS NOT DISTINCT FROM (s.fee_refund_id, s.part_refund_id) AND x.status IN ('manual', 'transferred') ORDER BY x.id DESC LIMIT 1;
  IF m.id IS NULL THEN RETURN NULL; END IF;
  v_ref := (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id);
  IF p_status = 'SUCCEEDED' AND m.status = 'manual' THEN
    UPDATE pay.fee_refund_sends SET status = 'cancelled', stop_reason = NULL WHERE id = m.id;
    UPDATE pay.fee_refund_sends SET provider_refund_id = coalesce(provider_refund_id, p_refund), status = 'succeeded' WHERE id = s.id;
    RETURN 'closed';
  ELSIF p_status = 'SUCCEEDED' THEN
    UPDATE pay.hand_transfers SET twice_at = clock_timestamp(), twice_refund = p_refund WHERE send_id = m.id AND status = 'done' AND bounced_at IS NULL AND twice_at IS NULL RETURNING id INTO v_transfer;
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
COMMENT ON FUNCTION pay.refunded_after_all(uuid, text, text) IS 'ผู้ให้บริการแจ้งผลของการคืนที่ย้ายมาโอนเองแล้ว: ปิดรายการ หรือเตือนว่าได้สองทาง (0148)';

/* การแจ้งหาย แต่บัญชีรายวันของผู้ให้บริการมีการคืนที่เราคิดว่าไม่ผ่าน (เรื่อง state ใน pay.book_diffs): ผลเดียวกัน */
CREATE FUNCTION pay.close_refunded() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  x record; n int := 0;
BEGIN
  FOR x IN SELECT d.send_id, d.about FROM pay.book_diffs d JOIN pay.fee_refund_sends s ON s.id = d.send_id AND s.status = 'failed' WHERE d.kind = 'state' AND d.type = 'REFUND' AND d.resolved_at IS NULL AND abs(d.theirs) = s.amount
      AND EXISTS (SELECT 1 FROM pay.fee_refund_sends m WHERE m.fee_charge_id = s.fee_charge_id AND m.status IN ('manual', 'transferred')) ORDER BY d.send_id LIMIT 50 LOOP
    IF pay.refunded_after_all(x.send_id, x.about, 'SUCCEEDED') = 'closed' THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.close_refunded() IS 'ปิดรายการโอนเองที่บัญชีของผู้ให้บริการบอกว่าคืนสำเร็จแล้ว (0148)';

/* คนตรวจแล้วว่าลูกค้าได้สองทางจริงไหม และจัดการแล้ว · ไม่มีเงินขยับจากตรงนี้ */
CREATE FUNCTION pay.twice_done(p_transfer uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t pay.hand_transfers;
BEGIN
  PERFORM pay.deciding(p_reason);
  SELECT * INTO t FROM pay.hand_transfers WHERE id = p_transfer FOR UPDATE;
  IF t.twice_at IS NULL OR t.twice_done_at IS NOT NULL THEN PERFORM pay.no('not_waiting'); END IF;
  UPDATE pay.hand_transfers SET twice_done_at = clock_timestamp(), twice_done_by = app.user_id(), twice_reason = trim(p_reason) WHERE id = p_transfer;
  PERFORM pay.decided(t.send_id, 'twice_done', p_reason);
END $$;
COMMENT ON FUNCTION pay.twice_done(uuid, text) IS 'admin ปิดเรื่องที่ลูกค้าอาจได้เงินคืนสองทาง (0148)';

-- ---------- งานเบื้องหลัง (server/pay/hand.js) ----------
/* ลูกค้าที่ยังไม่ใส่บัญชีและถึงรอบบอก: ขั้นล่าสุดที่ถึงแล้วขั้นเดียว · จดก่อนส่งในธุรกรรมเดียวกัน หลายเครื่องจึงส่งครั้งเดียว */
CREATE FUNCTION pay.payouts_to_ask() RETURNS TABLE (booking_id uuid, customer_id uuid, since timestamptz, step int, amount bigint, failed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH w AS (SELECT pay.payout_home(s.booking_id) AS home, max(s.manual_at) AS since, sum(s.amount)::bigint AS amount FROM pay.fee_refund_sends s WHERE s.status = 'manual' AND s.booking_id IS NOT NULL AND pay.hand_state(s.id) = 'account' GROUP BY 1),
  d AS (SELECT w.*, (SELECT max(x) FROM unnest(ARRAY[0, 3, 7, 14, 30]) x WHERE w.since + make_interval(days => x) <= clock_timestamp()) AS step FROM w)
  SELECT d.home, b.customer_id, d.since, d.step, d.amount, EXISTS (SELECT 1 FROM pay.payout_accounts a WHERE a.booking_id = d.home AND a.replaced_why = 'failed') FROM d JOIN booking.bookings b ON b.id = d.home
   WHERE d.step IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pay.payout_nudges n WHERE n.booking_id = d.home AND n.since = d.since AND n.step >= d.step) ORDER BY d.since LIMIT 100 $$;
COMMENT ON FUNCTION pay.payouts_to_ask() IS 'ใครต้องได้อีเมลขอบัญชีรับเงินคืนตอนนี้ (0148)';
CREATE FUNCTION pay.payout_asked(p_booking uuid, p_since timestamptz, p_step int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO pay.payout_nudges (booking_id, since, step) VALUES (p_booking, p_since, p_step) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;
COMMENT ON FUNCTION pay.payout_asked(uuid, timestamptz, int) IS 'จดว่าขอบัญชีครั้งนี้แล้ว false = เครื่องอื่นจดไปก่อน (0148)';

/* โอนแล้วและยังไม่ได้บอกลูกค้า */
CREATE FUNCTION pay.transfers_to_tell() RETURNS TABLE (transfer_id uuid, booking_id uuid, customer_id uuid, amount bigint, bank text, bank_code text, last4 text, foreign_bank boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.id, a.booking_id, b.customer_id, t.amount, a.bank_name, a.bank_code, a.last4, a.kind = 'foreign' FROM pay.hand_transfers t JOIN pay.payout_accounts a ON a.id = t.account_id JOIN booking.bookings b ON b.id = a.booking_id
   WHERE t.status = 'done' AND t.told_at IS NULL AND t.bounced_at IS NULL ORDER BY t.id LIMIT 100 $$;
COMMENT ON FUNCTION pay.transfers_to_tell() IS 'การโอนคืนที่ลูกค้ายังไม่รู้ (0148)';
CREATE FUNCTION pay.transfer_told(p_transfer uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE pay.hand_transfers SET told_at = clock_timestamp() WHERE id = p_transfer AND told_at IS NULL AND bounced_at IS NULL;
  RETURN FOUND;
END $$;
COMMENT ON FUNCTION pay.transfer_told(uuid) IS 'จดว่าบอกลูกค้าแล้ว false = เครื่องอื่นบอกไปก่อน (0148)';

/* ลบเลขเต็ม เหลือ 4 ตัวท้าย: 180 วันหลังโอนสำเร็จ · ที่เลิกใช้หรือไม่ได้ใช้โอน 180 วันหลังเลิกใช้ · ที่ยังรอโอนไม่ลบ */
CREATE FUNCTION pay.clear_payout_accounts() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n int;
BEGIN
  UPDATE pay.payout_accounts a SET sealed = NULL, cleared_at = clock_timestamp()
   WHERE a.sealed IS NOT NULL AND greatest(a.created_at, a.replaced_at, (SELECT max(t.created_at) FROM pay.hand_transfers t WHERE t.account_id = a.id AND t.status = 'done')) < clock_timestamp() - interval '180 days'
     AND (a.replaced_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM pay.payout_sends(a.booking_id) s WHERE s.status = 'manual' AND s.stop_reason IS DISTINCT FROM 'closed'));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.clear_payout_accounts() IS 'ลบเลขบัญชีเต็มที่ครบ 180 วัน (0148)';

-- ---------- ของเดิม ----------
/* view เขียนใหม่ทั้งตัว จึงต้องเป็นฉบับของ 0143 ที่ลอกมา */
DO $do$
BEGIN
  IF md5(regexp_replace(pg_get_viewdef('pay.refund_items'::regclass), '\s', '', 'g')) <> 'adbc4a6404438c4bae42a075a9be9810' THEN RAISE EXCEPTION 'pay.refund_items is not the one of 0143'; END IF;
END $do$;
/* เหมือน 0143 เพิ่ม by_hand: ทีมงานโอนเอง หรือจะเป็นอย่างนั้นเพราะจ่ายมานานเกินไปแล้ว */
CREATE OR REPLACE VIEW pay.refund_items AS
WITH sending AS (SELECT coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'money.send_on' AND archived_at IS NULL), false) AS is_on),
sends AS (
  SELECT s.id, s.booking_id, s.fee_refund_id, s.fee_charge_id, s.mode, s.amount, coalesce(r.created_at, q.created_at, c.decided_at, s.created_at) AS since, s.part_refund_id,
         s.status = 'transferred' OR (s.status = 'manual' AND s.stop_reason IN ('over_days', 'cannot') AND NOT pay.dispute_open(c.id, s.disputes_ok)) OR (s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND pay.too_old(c.paid_at)) AS by_hand,
         CASE WHEN s.status IN ('succeeded', 'transferred') THEN 'done' WHEN s.stop_reason IS NOT NULL THEN s.stop_reason WHEN s.status = 'manual' THEN 'over_days' WHEN s.status <> 'sent' AND pay.dispute_open(c.id, s.disputes_ok) THEN 'disputed'
              WHEN s.status = 'needs_approval' THEN CASE WHEN s.needs_people IS NULL THEN 'over_cap' ELSE 'approval' END WHEN s.status = 'unknown' THEN 'unknown' WHEN s.status = 'sent' THEN CASE WHEN s.first_sent_at < now() - interval '7 days' THEN 'late' ELSE 'going' END
              WHEN NOT x.is_on THEN 'stopped' WHEN EXISTS (SELECT 1 FROM pay.refund_pauses p WHERE p.mode = s.mode AND p.paused_until > now()) THEN 'paused'
              WHEN s.status = 'sending' AND s.attempts >= 3 THEN 'no_answer' WHEN s.created_at < now() - interval '1 day' THEN 'late' ELSE 'going' END AS why
    FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id LEFT JOIN booking.fee_refunds r ON r.id = s.fee_refund_id LEFT JOIN booking.fee_part_refunds q ON q.id = s.part_refund_id, sending x
   WHERE s.status NOT IN ('failed', 'cancelled')),
items AS (
  SELECT id, booking_id, fee_refund_id, fee_charge_id, mode, amount, since, why, part_refund_id, by_hand FROM sends
  UNION ALL
  SELECT coalesce(p.id, r.id), r.booking_id, r.id, NULL, NULL, r.amount - x.live, r.created_at, CASE WHEN p.id IS NOT NULL THEN p.state WHEN r.created_at > now() - interval '1 hour' THEN 'going' ELSE 'not_planned' END, NULL::uuid, false
    FROM booking.fee_refunds r LEFT JOIN pay.fee_refund_plans p ON p.fee_refund_id = r.id, LATERAL (SELECT coalesce(sum(s.amount), 0) AS live FROM pay.fee_refund_sends s WHERE s.fee_refund_id = r.id AND s.status NOT IN ('failed', 'cancelled')) x
   WHERE (p.id IS NULL OR p.state <> 'planned') AND r.amount > x.live   -- ที่มีรายการคืนอยู่แล้วนับจากรายการนั้น ไม่นับสองครั้ง
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.simulated_amount, r.created_at, 'pretend', NULL, false FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id WHERE p.state = 'planned' AND p.simulated_amount > 0
  UNION ALL
  SELECT p.id, r.booking_id, r.id, NULL, NULL, p.real_amount - x.live, r.created_at, CASE WHEN x.disputed THEN 'disputed' ELSE 'missing' END, NULL, false FROM pay.fee_refund_plans p JOIN booking.fee_refunds r ON r.id = p.fee_refund_id,
         LATERAL (SELECT coalesce(sum(s.amount) FILTER (WHERE s.status NOT IN ('failed', 'cancelled')), 0) AS live, bool_or(c.charged_back_at IS NOT NULL) AS disputed FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.fee_refund_id = r.id) x
   WHERE p.state = 'planned' AND p.real_amount > x.live
  UNION ALL
  SELECT q.id, q.booking_id, NULL, NULL, NULL, q.amount - x.live, q.created_at, CASE WHEN x.disputed THEN 'disputed' ELSE 'missing' END, q.id, false FROM booking.fee_part_refunds q,
         LATERAL (SELECT coalesce(sum(s.amount) FILTER (WHERE s.status NOT IN ('failed', 'cancelled')), 0) AS live, bool_or(c.charged_back_at IS NOT NULL) AS disputed FROM pay.fee_refund_sends s JOIN pay.fee_charges c ON c.id = s.fee_charge_id WHERE s.part_refund_id = q.id) x
   WHERE q.amount > x.live
  UNION ALL
  SELECT c.id, l.booking_id, NULL, c.id, c.mode, c.amount - c.refund_amount, c.decided_at, CASE WHEN c.outcome = 'review' THEN 'review' WHEN c.charged_back_at IS NOT NULL THEN 'disputed' ELSE 'missing' END, NULL, false
    FROM pay.fee_charges c LEFT JOIN pay.fee_links l ON l.id = c.link_id WHERE c.outcome IN ('refund', 'review') AND c.refund_amount < c.amount)
SELECT i.id, i.booking_id, i.fee_refund_id, i.fee_charge_id, i.mode, i.amount, i.since, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN i.why ELSE 'stuck' END AS state, CASE WHEN i.why IN ('done', 'going', 'pretend', 'closed') THEN NULL ELSE i.why END AS reason, i.part_refund_id, i.by_hand FROM items i;

/* ที่คืนเพราะยกเลิก: เหมือน 0122 และแยกที่ทีมงานโอน (hand รอโอน, handed โอนแล้ว) กับที่จ่ายจำลอง · ยังไม่ทันวางรายการคืน บอกตามทางที่จะคืนจริง */
CREATE OR REPLACE FUNCTION pay.refund_state(p_booking uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH r AS (SELECT f.id, f.amount, pay.refund_ways(f.booking_id) AS ways, EXISTS (SELECT 1 FROM pay.fee_refund_plans p WHERE p.fee_refund_id = f.id) AS planned FROM booking.fee_refunds f JOIN booking.bookings b ON b.id = f.booking_id
              WHERE f.booking_id = p_booking AND app.shop_id() IS NULL AND b.customer_id = app.user_id()),
  x AS (SELECT coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND NOT i.by_hand), 0) AS sent, coalesce(sum(i.amount) FILTER (WHERE i.state = 'going' AND NOT i.by_hand), 0) AS going, coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck' AND NOT i.by_hand), 0) AS held,
               coalesce(sum(i.amount) FILTER (WHERE i.state <> 'done' AND i.by_hand), 0) AS hand, coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND i.by_hand), 0) AS handed, coalesce(sum(i.amount) FILTER (WHERE i.state = 'pretend'), 0) AS pretend, coalesce(sum(i.amount) FILTER (WHERE i.state <> 'pretend'), 0) AS real FROM pay.refund_items i JOIN r ON r.id = i.fee_refund_id)
  SELECT CASE WHEN r.planned THEN CASE WHEN x.real > 0 THEN jsonb_build_object('sent', x.sent, 'going', x.going, 'held', x.held) || x.more END
      WHEN (r.ways ->> 'pretend')::bigint >= r.amount THEN NULL
      WHEN x.held > 0 THEN jsonb_build_object('sent', 0, 'going', 0, 'held', x.held)
      ELSE jsonb_build_object('sent', 0, 'going', greatest(r.amount - (r.ways ->> 'hand')::bigint - (r.ways ->> 'pretend')::bigint, 0), 'held', 0) || CASE WHEN (r.ways ->> 'hand')::bigint > 0 THEN jsonb_build_object('hand', r.ways -> 'hand', 'handed', 0) ELSE '{}' END || CASE WHEN (r.ways ->> 'pretend')::bigint > 0 THEN jsonb_build_object('pretend', r.ways -> 'pretend') ELSE '{}' END END
    FROM r, (SELECT y.*, CASE WHEN y.hand + y.handed > 0 THEN jsonb_build_object('hand', y.hand, 'handed', y.handed) ELSE '{}' END || CASE WHEN y.pretend > 0 THEN jsonb_build_object('pretend', y.pretend) ELSE '{}' END AS more FROM x y) x $$;


/* แก้บนฉบับที่ใช้อยู่ ไม่เขียนทับทั้งตัว · ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* จบด้วยการโอนได้เมื่อมีการโอนที่บันทึกไว้เท่านั้น · เข้าคิวโอนเองเมื่อไร ใช้นับวันเตือน */
    (1, 'pay.refund_steps()', $a$BEGIN
  IF NEW.status = 'sending' THEN$a$, $a$BEGIN
  IF NEW.status = 'manual' THEN NEW.manual_at := clock_timestamp(); NEW.finished_at := NULL; END IF;
  IF NEW.status = 'transferred' THEN
    IF NOT EXISTS (SELECT 1 FROM pay.hand_transfers t WHERE t.send_id = NEW.id AND t.status = 'done' AND t.bounced_at IS NULL AND t.amount = NEW.amount) THEN RAISE EXCEPTION 'transfer_first' USING ERRCODE = '23514'; END IF;
    NEW.finished_at := clock_timestamp();
  ELSIF NEW.status = 'sending' THEN$a$),
    /* โต้แย้งระหว่างรอโอน: หยุดเหมือนการคืนอื่น · โอนแล้ว = คืนไปแล้ว */
    (2, 'pay.note_dispute(uuid, text, boolean)', $a$s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL AND s.needs_people$a$, $a$(s.status IN ('planned', 'needs_approval', 'ready') AND s.stop_reason IS NULL OR s.status = 'manual' AND s.stop_reason IN ('over_days', 'cannot')) AND s.needs_people$a$),
    (3, 'pay.note_dispute(uuid, text, boolean)', $a$FILTER (WHERE status = 'succeeded'), 0)$a$, $a$FILTER (WHERE status IN ('succeeded', 'transferred')), 0)$a$),
    (4, 'pay.note_dispute(uuid, text, boolean)', $a$FILTER (WHERE status <> 'succeeded'), 0)$a$, $a$FILTER (WHERE status NOT IN ('succeeded', 'transferred')), 0)$a$),
    (5, 'pay.note_dispute(uuid, text, boolean)', $a$status IN ('sending', 'sent', 'unknown', 'succeeded')$a$, $a$status IN ('sending', 'sent', 'unknown', 'succeeded', 'transferred')$a$),
    (6, 'pay.close_dispute(uuid, uuid, text)', $a$s.status NOT IN ('planned', 'needs_approval', 'ready') THEN$a$, $a$s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual') THEN$a$),
    (7, 'pay.refund_anyway(uuid, uuid, text)', $a$s.status NOT IN ('planned', 'needs_approval', 'ready') THEN$a$, $a$s.status NOT IN ('planned', 'needs_approval', 'ready', 'manual') THEN$a$),
    (8, 'pay.replace_send(pay.fee_refund_sends, text, text, text[])', $a$IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE$a$, $a$IF s.status IN ('planned', 'needs_approval', 'ready') OR (s.status = 'manual' AND s.stop_reason IN ('disputed', 'mismatch')) THEN UPDATE$a$),
    /* รอโอนเอง แล้วมีการคืนก้อนนี้ที่ผู้ให้บริการซึ่งไม่ตรงกับของเรา (mismatch): คนตัดสินได้เหมือนการคืนอื่น */
    (9, 'pay.not_refunded(uuid, uuid, text)', $a$s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT$a$, $a$s.status IN ('succeeded', 'failed', 'cancelled', 'transferred') OR (s.status = 'manual' AND s.stop_reason IS DISTINCT FROM 'mismatch') OR NOT$a$),
    (10, 'pay.refund_found(uuid)', $a$s.status IN ('succeeded', 'failed', 'cancelled', 'manual') OR NOT$a$, $a$s.status IN ('succeeded', 'failed', 'cancelled', 'transferred') OR (s.status = 'manual' AND s.stop_reason IS DISTINCT FROM 'mismatch') OR NOT$a$),
    (11, 'pay.refund_found(uuid)', $a$
    IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE$a$, $a$
    IF s.status IN ('planned', 'needs_approval', 'ready', 'manual') THEN UPDATE$a$),
    (12, 'pay.refund_found(uuid)', $a$
  IF s.status IN ('planned', 'needs_approval', 'ready') THEN UPDATE$a$, $a$
  IF s.status IN ('planned', 'needs_approval', 'ready', 'manual') THEN UPDATE$a$),
    /* การโอนเอง (มี account) อนุมัติทางเดียวกับเงินออกอื่น */
    (13, 'pay.ask_alone(jsonb)', $a$SELECT count(*), count(DISTINCT s.id), sum(s.amount) INTO v_n, v_good, v_total FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint) LEFT JOIN pay.fee_refund_sends s ON s.id = x.id AND s.amount = x.amount AND s.status = 'needs_approval' AND s.stop_reason IS NULL;$a$, $a$SELECT count(*), count(DISTINCT s.id), sum(s.amount) INTO v_n, v_good, v_total FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint, account uuid) LEFT JOIN pay.fee_refund_sends s ON s.id = x.id AND s.amount = x.amount
    AND CASE WHEN x.account IS NULL THEN s.status = 'needs_approval' AND s.stop_reason IS NULL ELSE pay.hand_state(s.id) = 'approve' AND pay.hand_account(s.id) = x.account END;$a$),
    (14, 'pay.ask_alone(jsonb)', $a$SELECT jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount) ORDER BY x.id), v_total, clock_timestamp() + interval '5 minutes' FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint)$a$, $a$SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', x.id, 'amount', x.amount, 'account', x.account)) ORDER BY x.id), v_total, clock_timestamp() + interval '5 minutes' FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint, account uuid)$a$),
    (15, 'pay.approve_alone(uuid, text, text)', $a$FOR x IN SELECT i.id, i.amount FROM jsonb_to_recordset(k.items) AS i (id uuid, amount bigint) ORDER BY i.id LOOP$a$, $a$FOR x IN SELECT i.id, i.amount, i.account FROM jsonb_to_recordset(k.items) AS i (id uuid, amount bigint, account uuid) ORDER BY i.id LOOP
    IF x.account IS NOT NULL THEN
      IF pay.yes_by_hand(x.id, x.account, x.amount, k.id, p_reason) <> 'transfer' THEN RAISE EXCEPTION 'items_changed' USING ERRCODE = 'P0001', HINT = 'items_changed'; END IF;
      v_refs := v_refs || (SELECT b.ref_no::text FROM pay.fee_refund_sends s JOIN booking.bookings b ON b.id = s.booking_id WHERE s.id = x.id); n := n + 1; CONTINUE;
    END IF;$a$),
    /* ยอดที่ทีมงานโอนเอง และยอดที่จ่ายจำลอง แยกจากที่คืนเข้าช่องทางเดิม */
    (16, 'booking.queue_guest_mail(uuid, text, jsonb)', $a$jsonb_build_object('paid', f.paid_amount, 'refund', coalesce(r.amount, 0)))$a$, $a$jsonb_build_object('paid', f.paid_amount, 'refund', coalesce(r.amount, 0)) || CASE WHEN r.id IS NULL THEN '{}'::jsonb ELSE pay.refund_ways(p_booking) END)$a$),
    (17, 'booking.queue_guest_mail(uuid, text, jsonb)', $a$CASE WHEN f.paid_via = 'simulated' THEN '{"feePretend": true}'::jsonb$a$, $a$CASE WHEN f.paid_via = 'simulated' AND (r.id IS NULL OR (pay.refund_ways(p_booking) ->> 'pretend')::bigint >= r.amount) THEN '{"feePretend": true}'::jsonb$a$),
    /* ที่ทีมงานโอนเองแยกออกมา ไม่บอกว่าเข้าช่องทางเดิม */
    (18, 'pay.fee_money(uuid)', $a$v_checking boolean; v_out bigint;$a$, $a$v_checking boolean; v_hand bigint; v_handed bigint; v_out bigint;$a$),
    (19, 'pay.fee_money(uuid)', $a$FILTER (WHERE status NOT IN ('succeeded', 'failed', 'cancelled')), 0)$a$, $a$FILTER (WHERE status NOT IN ('succeeded', 'transferred', 'failed', 'cancelled')), 0)$a$),
    (20, 'pay.fee_money(uuid)', $a$  IF NOT v_checking AND v_out + v_done = 0 THEN RETURN NULL; END IF;$a$, $a$  SELECT coalesce(sum(amount) FILTER (WHERE state <> 'done'), 0), coalesce(sum(amount) FILTER (WHERE state = 'done'), 0) INTO v_hand, v_handed FROM pay.refund_items WHERE booking_id = p_booking AND fee_refund_id IS NULL AND part_refund_id IS NULL AND by_hand;
  v_out := v_out - v_hand;
  IF NOT v_checking AND v_out + v_done + v_hand + v_handed = 0 THEN RETURN NULL; END IF;$a$),
    (21, 'pay.fee_money(uuid)', $a$AND state = 'stuck' AND reason <> 'review';$a$, $a$AND state = 'stuck' AND reason <> 'review' AND NOT by_hand;$a$),
    (22, 'pay.fee_money(uuid)', $a$'returned', v_done, 'held', v_held)$a$, $a$'returned', v_done, 'held', v_held) || CASE WHEN v_hand + v_handed > 0 THEN jsonb_build_object('hand', v_hand, 'handed', v_handed) ELSE '{}' END$a$),
    (23, 'pay.part_state(uuid)', $a$coalesce(sum(i.amount) FILTER (WHERE i.state = 'done'), 0) AS sent, coalesce(sum(i.amount) FILTER (WHERE i.state = 'going'), 0) AS going, coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck'), 0) AS held$a$, $a$coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND NOT i.by_hand), 0) AS sent, coalesce(sum(i.amount) FILTER (WHERE i.state = 'going' AND NOT i.by_hand), 0) AS going, coalesce(sum(i.amount) FILTER (WHERE i.state = 'stuck' AND NOT i.by_hand), 0) AS held,
                         coalesce(sum(i.amount) FILTER (WHERE i.state <> 'done' AND i.by_hand), 0) AS hand, coalesce(sum(i.amount) FILTER (WHERE i.state = 'done' AND i.by_hand), 0) AS handed$a$),
    (24, 'pay.part_state(uuid)', $a$'sent', x.sent, 'going', x.going, 'held', x.held)$a$, $a$'sent', x.sent, 'going', x.going, 'held', x.held) || CASE WHEN x.hand + x.handed > 0 THEN jsonb_build_object('hand', x.hand, 'handed', x.handed) ELSE '{}' END$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;
CREATE TRIGGER hand_approvals_2_self BEFORE INSERT ON pay.hand_approvals FOR EACH ROW EXECUTE FUNCTION pay.approver_is_self();

DO $do$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'pay'::regnamespace AND p.proname IN ('payout_home', 'payout_sends', 'hand_account', 'hand_yes_at', 'hand_state', 'hold_payouts', 'set_payout_account', 'payout_of', 'refund_ways', 'ways_for_me', 'open_payout_account',
      'yes_by_hand', 'approve_transfer', 'transfer_rules', 'record_transfer', 'transfer_failed', 'payouts_to_ask', 'payout_asked', 'clear_payout_accounts', 'payout_needed', 'transfers_to_tell', 'transfer_told', 'refunded_after_all', 'close_refunded', 'twice_done') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); END LOOP;
END $do$;
GRANT EXECUTE ON FUNCTION pay.set_payout_account(uuid, text, text, text, text, text, text, text, boolean), pay.payout_of(uuid), pay.ways_for_me(uuid, bigint) TO chounngang_app;
GRANT EXECUTE ON FUNCTION pay.payout_needed(uuid) TO chounngang_app, chounngang_worker;
ALTER FUNCTION pay.too_old(timestamptz) SECURITY DEFINER;
GRANT EXECUTE ON FUNCTION pay.too_old(timestamptz) TO chounngang_admin, chounngang_worker;   -- pay.refund_items ถามด้วยสิทธิ์ของคนอ่าน
GRANT EXECUTE ON FUNCTION pay.payout_home(uuid) TO chounngang_app, chounngang_admin, chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.payout_of(uuid), pay.ways_for_me(uuid, bigint), pay.refund_ways(uuid), pay.hand_state(uuid), pay.hand_account(uuid), pay.hand_yes_at(uuid, uuid) TO chounngang_admin, chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.open_payout_account(uuid), pay.approve_transfer(uuid, uuid, bigint, text), pay.record_transfer(uuid, uuid, bigint, text, timestamptz, text, text, text), pay.transfer_failed(uuid, uuid, text), pay.twice_done(uuid, text) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.payouts_to_ask(), pay.payout_asked(uuid, timestamptz, int), pay.clear_payout_accounts(), pay.transfers_to_tell(), pay.transfer_told(uuid), pay.refunded_after_all(uuid, text, text), pay.close_refunded() TO chounngang_worker;

COMMIT;
