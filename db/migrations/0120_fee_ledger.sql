-- 0120 สมุดบัญชีของค่าจองที่จ่ายผ่านผู้ให้บริการ (KickRent รอบ 2 · สเปกข้อ 3.3, 3.13 และ 3.15) · ยังไม่มีโค้ดของเว็บเรียกใช้
--   booking.* ยังเก็บว่าการจองเป็นอย่างไร ส่วน pay.fee_* เก็บว่าเงินแต่ละก้อนมาจากไหนและไปไหน
--     pay.fee_links              ลิงก์จ่ายเงิน 1 อัน · id คือเลขอ้างอิงของเราที่ส่งไปกับลิงก์
--     pay.fee_charges            เงินที่เข้าสำเร็จ 1 ก้อน · จบที่ ใช้กับการจอง คืน หรือรอคนตรวจ
--     pay.provider_events        เรื่องที่ผู้ให้บริการแจ้ง 1 เรื่อง เฉพาะช่องที่ใช้ ไม่เก็บเนื้อหาดิบ
--     pay.fee_refund_sends       การคืนเงิน 1 ก้อน 1 ครั้ง · id คือเลขการคืนของเราที่ส่งไปกับคำขอ
--     pay.fee_refund_approvals   แอดมิน 1 คนอนุมัติการคืน 1 รายการ
--     pay.refund_days            ยอดที่ระบบคืนเองในวันนั้น (เวลาไทย)
--     pay.provider_transactions  รายการบัญชีของผู้ให้บริการ ใช้เทียบยอด
--   booking.fee_refunds (0093) คงเดิม: คำตัดสินว่าการจองนี้ต้องคืนเท่าไร
--   กติกาอยู่ที่ตาราง ไม่ขึ้นกับว่าโค้ดไหนเขียน: ลบไม่ได้ ยอดและเลขแก้ไม่ได้ สถานะเปลี่ยนได้ตามลำดับที่เขียนไว้ที่ trigger ของแต่ละตาราง
--   mode แยกเงินจริง (live) จากระบบทดลองของผู้ให้บริการ (playground) และตัวจำลองของเรา (mock) · แถวคนละ mode ผูกกันไม่ได้
--   ลำดับการล็อก: การจอง → ลิงก์ → เงินที่เข้า → การคืน → วัน · จะเปลี่ยนสถานะการคืน ให้ล็อกแถวเงินที่เข้าก่อน
--   ไม่เก็บชื่อ เบอร์ อีเมล ที่อยู่ หรือเลขบัตรส่วนใด

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE booking.bookings IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE booking.booking_fees, booking.date_changes IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE booking.fee_refunds, core.users IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE sys.settings IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

ALTER TABLE booking.booking_fees DROP CONSTRAINT booking_fees_paid_via_check, ADD CONSTRAINT booking_fees_paid_via_check CHECK (paid_via IN ('simulated', 'beam'));
ALTER TABLE booking.date_changes DROP CONSTRAINT date_changes_paid_via_check, ADD CONSTRAINT date_changes_paid_via_check CHECK (paid_via IN ('simulated', 'beam'));
COMMENT ON COLUMN booking.booking_fees.paid_via IS 'จ่ายทางไหน · simulated = จำลองบนเครื่องทดลอง ไม่มีเงินจริง · beam = ผ่าน Beam เงินแต่ละก้อนอยู่ที่ pay.fee_charges (0120) · Null = ยังไม่ได้จ่าย (0088)';
COMMENT ON COLUMN booking.date_changes.paid_via IS 'จ่ายทางไหน · simulated = จำลองบนเครื่องทดลอง · beam = ผ่าน Beam (0120)';

-- ---------- ค่าตั้งค่า ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('money.collect_on', 'booking', 'รับเงินค่าจองผ่านผู้ให้บริการ', 'ปิด = หยุดรับเงิน ไม่สร้างลิงก์จ่ายเงินใหม่ · การจองที่ยืนยันแล้วไม่เปลี่ยน และยังรับการแจ้งของเงินที่จ่ายเข้ามาแล้ว · ไม่เกี่ยวกับการจำลองว่าจ่ายแล้วบนเครื่องทดลอง', 'boolean', 'false', 'false', NULL, NULL, NULL, 20),
  ('money.send_on', 'booking', 'คืนเงินผ่านผู้ให้บริการ', 'ปิด = หยุดเงินออก รายการที่ต้องคืนยังจดไว้ครบแต่ไม่ส่ง รวมรายการที่อนุมัติแล้ว · รายการที่ส่งไปแล้วหยุดไม่ได้', 'boolean', 'false', 'false', NULL, NULL, NULL, 21),
  ('money.refund_day_cap', 'booking', 'เพดานคืนเงินอัตโนมัติต่อวัน', 'ยอดรวมทั้งระบบที่คืนเองได้ใน 1 วันตามเวลาไทย · รายการที่ทำให้เกินรอทีมงานอนุมัติ · 0 = ทุกรายการรออนุมัติ', 'money', '300000', '300000', 0, 10000000, NULL, 22),
  ('money.late_minutes', 'booking', 'เงินมาช้ายังยืนยันการจองให้', 'เงินที่เข้าหลังหมดเวลาจ่ายไม่เกินเท่านี้ ยังยืนยันให้ถ้ารถยังว่างและยังไม่ถึงเวลารับรถ นานกว่านี้คืนเต็ม · 0 = คืนทุกรายการที่มาช้า', 'integer', '60', '60', 0, 1440, 'นาที', 23);
ALTER TABLE sys.settings ADD CONSTRAINT settings_money CHECK (CASE
  WHEN key IN ('money.collect_on', 'money.send_on') THEN jsonb_typeof(value) = 'boolean'
  WHEN key = 'money.refund_day_cap' THEN jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^(0|[1-9][0-9]{0,7})$'
  WHEN key = 'money.late_minutes' THEN jsonb_typeof(value) = 'number' AND value #>> '{}' ~ '^(0|[1-9][0-9]{0,3})$'
  ELSE true END);

/* ปุ่มหยุด อ่านจากตารางทุกครั้ง · FOR SHARE: กดหยุดแล้วได้คำตอบว่าบันทึกแล้ว แปลว่าไม่มีรายการใดผ่านไปหลังจากนั้น · ไม่มีค่านี้ = หยุด */
CREATE FUNCTION pay.switch_on(p_key text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v jsonb;
BEGIN
  SELECT value INTO v FROM sys.settings WHERE key = p_key AND archived_at IS NULL FOR SHARE;
  RETURN coalesce(v = 'true'::jsonb, false);
END $$;
COMMENT ON FUNCTION pay.switch_on(text) IS 'ปุ่มหยุดรับเงิน (money.collect_on) และหยุดเงินออก (money.send_on) เปิดอยู่หรือไม่ ณ ตอนนี้ (0120)';

-- ---------- ตัวคุมแถว ----------
/* ใช้กับทุกตารางเงิน · อาร์กิวเมนต์ (คั่นด้วยช่องว่าง):
     1 คอลัมน์ที่แก้ได้  2 ตั้งได้ครั้งเดียวจาก Null  3 แก้ได้เฉพาะฟังก์ชันของฐานข้อมูล  4 คอลัมน์สถานะ  5 สถานะแรก  6 ลำดับสถานะ: a>b ใครก็ได้ที่มีสิทธิ์เขียน a!b เฉพาะฟังก์ชันของฐานข้อมูล
   คอลัมน์ที่ไม่ได้เขียนไว้แก้ไม่ได้ คอลัมน์ที่เพิ่มทีหลังจึงแก้ไม่ได้จนกว่าจะระบุ */
CREATE FUNCTION pay.guard_row() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_owner boolean := current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID);
  v_free text[] := string_to_array(TG_ARGV[0], ' ') || '{updated_by,updated_at,row_version}'; v_once text[] := string_to_array(TG_ARGV[1], ' ');
  v_own text[] := string_to_array(TG_ARGV[2], ' ') || '{created_by}'; v_status text := TG_ARGV[3]; v_steps text[] := string_to_array(TG_ARGV[5], ' ');
  o jsonb; n jsonb := to_jsonb(NEW); k text; v_step text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_status <> '' AND n ->> v_status IS DISTINCT FROM TG_ARGV[4] THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501', DETAIL = TG_TABLE_NAME; END IF;
    RETURN NEW;
  END IF;
  o := to_jsonb(OLD);
  FOR k IN SELECT key FROM jsonb_each(n) WHERE value IS DISTINCT FROM o -> key LOOP
    IF k = v_status THEN
      v_step := (o ->> k) || '>' || (n ->> k);
      IF NOT (v_step = ANY (v_steps) OR (v_owner AND replace(v_step, '>', '!') = ANY (v_steps))) THEN
        RAISE EXCEPTION 'money_status_order' USING ERRCODE = '42501', DETAIL = TG_TABLE_NAME || ' ' || v_step;
      END IF;
    ELSIF NOT (k = ANY (v_free) OR (k = ANY (v_once) AND o ->> k IS NULL) OR (k = ANY (v_own) AND v_owner)) THEN
      RAISE EXCEPTION 'money_row_fixed' USING ERRCODE = '42501', DETAIL = TG_TABLE_NAME || ' ' || k;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.guard_row() IS 'แถวเงิน: แก้ได้เฉพาะคอลัมน์ที่ระบุ และสถานะเปลี่ยนตามลำดับเท่านั้น (0120)';
CREATE FUNCTION pay.never_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'money_row_kept' USING ERRCODE = '42501', DETAIL = TG_TABLE_NAME;
END $$;
COMMENT ON FUNCTION pay.never_delete() IS 'แถวเงินลบไม่ได้ ไม่ว่า role ใด (0120)';

-- ---------- ลิงก์ ----------
CREATE TABLE pay.fee_links (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('booking', 'dates', 'part')),
  change_id uuid REFERENCES booking.date_changes (id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  idem_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  expires_at timestamptz NOT NULL,
  provider_link_id text CHECK (provider_link_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  url text CHECK (url ~ '^https?://[^\s]+$' AND length(url) <= 500),
  status text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating', 'open', 'closing', 'paid', 'expired', 'disabled', 'failed')),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fee_links_change CHECK ((kind = 'dates') = (change_id IS NOT NULL)),
  CONSTRAINT fee_links_open CHECK (status <> 'open' OR num_nulls(provider_link_id, url) = 0),
  CONSTRAINT fee_links_id_mode UNIQUE (id, provider, mode)
);
CREATE UNIQUE INDEX fee_links_provider_key ON pay.fee_links (provider, mode, provider_link_id);
CREATE UNIQUE INDEX fee_links_one_booking ON pay.fee_links (booking_id) WHERE change_id IS NULL AND status IN ('creating', 'open', 'closing');
CREATE UNIQUE INDEX fee_links_one_change ON pay.fee_links (change_id) WHERE status IN ('creating', 'open', 'closing');
CREATE INDEX fee_links_booking_idx ON pay.fee_links (booking_id, created_at);
CREATE INDEX fee_links_change_idx ON pay.fee_links (change_id) WHERE change_id IS NOT NULL;
CREATE INDEX fee_links_live_idx ON pay.fee_links (expires_at) WHERE status IN ('creating', 'open', 'closing');
COMMENT ON TABLE pay.fee_links IS 'ลิงก์จ่ายค่าจอง 1 อัน (0120) · ที่ยังใช้ได้มีทีละ 1 ต่อการจองหรือคำขอเลื่อนวัน · ร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_links.id IS 'เลขอ้างอิงของเรา ส่งไปกับลิงก์ จึงจับคู่เงินได้แม้ยังไม่ได้จดเลขของผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_links.provider IS 'ผู้ให้บริการรับเงิน';
COMMENT ON COLUMN pay.fee_links.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.fee_links.booking_id IS 'การจองที่จ่าย';
COMMENT ON COLUMN pay.fee_links.kind IS 'booking = ค่าจอง · dates = ส่วนต่างตอนเลื่อนวัน · part = ค่าจองของวันที่เกินวันต่อฟรี';
COMMENT ON COLUMN pay.fee_links.change_id IS 'คำขอเลื่อนวันที่จ่าย · มีค่าเมื่อ kind = dates เท่านั้น';
COMMENT ON COLUMN pay.fee_links.amount IS 'ยอดที่ต้องจ่าย (สตางค์) ต้องเท่ากับยอดที่การจองหรือคำขอค้างอยู่ตอนสร้าง';
COMMENT ON COLUMN pay.fee_links.idem_key IS 'กุญแจกันสร้างลิงก์ซ้ำเมื่อส่งคำขอเดิมอีกครั้ง';
COMMENT ON COLUMN pay.fee_links.expires_at IS 'ลิงก์หมดอายุเมื่อ ไม่เกินเวลาที่ต้องจ่ายของการจองหรือคำขอ';
COMMENT ON COLUMN pay.fee_links.provider_link_id IS 'เลขลิงก์ของผู้ให้บริการ · Null = ยังไม่รู้';
COMMENT ON COLUMN pay.fee_links.url IS 'หน้าจ่ายเงินของผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_links.status IS 'creating = จดไว้ก่อนขอลิงก์ · open = จ่ายได้ · closing = กำลังสั่งปิด · paid = จ่ายแล้ว · expired = หมดอายุ · disabled = ปิดแล้ว · failed = สร้างไม่สำเร็จ';
COMMENT ON COLUMN pay.fee_links.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.fee_links.created_by IS 'ลูกค้าที่กดจ่าย';
COMMENT ON COLUMN pay.fee_links.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.fee_links.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_links.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_links.row_version IS 'เลขรุ่นของแถว';

/* ลิงก์ใหม่ต้องเป็นยอดที่ค้างจ่ายอยู่จริง: การจองที่จ่ายแล้วไม่ว่าทางไหน จบแล้ว หรือยอดไม่ตรง สร้างลิงก์ไม่ได้ */
CREATE FUNCTION pay.link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_due bigint; v_until timestamptz;
BEGIN
  IF NOT pay.switch_on('money.collect_on') THEN RAISE EXCEPTION 'collecting_stopped' USING ERRCODE = 'P0001', HINT = 'collecting_stopped'; END IF;
  IF NEW.kind = 'dates' THEN
    SELECT c.due_amount, c.expires_at INTO v_due, v_until FROM booking.date_changes c WHERE c.id = NEW.change_id AND c.booking_id = NEW.booking_id AND c.status = 'awaiting_payment';
  ELSE
    SELECT f.fee_amount, f.expires_at INTO v_due, v_until FROM booking.booking_fees f JOIN booking.bookings b ON b.id = f.booking_id
     WHERE b.id = NEW.booking_id AND b.status = 'awaiting_payment' AND b.unconfirmed AND f.paid_at IS NULL AND (NEW.kind = 'part') = (b.rental_id IS NOT NULL);
  END IF;
  IF v_due IS NULL OR v_until IS NULL THEN RAISE EXCEPTION 'nothing_due' USING ERRCODE = 'P0001', HINT = 'nothing_due'; END IF;
  IF NEW.amount <> v_due THEN RAISE EXCEPTION 'link_amount' USING ERRCODE = '23514'; END IF;
  IF NEW.expires_at > v_until THEN RAISE EXCEPTION 'link_too_long' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.link_rules() IS 'ลิงก์ใหม่: ยังรับเงินอยู่ ยอดตรงกับที่ค้างจ่าย และไม่อยู่นานกว่าเวลาที่ต้องจ่าย (0120)';
CREATE TRIGGER fee_links_1_guard BEFORE INSERT OR UPDATE ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  '', 'provider_link_id url', '', 'status', 'creating', 'creating>open creating>closing creating>paid creating>expired creating>failed open>closing open>paid open>expired open>disabled closing>paid closing>expired closing>disabled closing>failed expired>paid disabled>paid failed>paid');
CREATE TRIGGER fee_links_2_rules BEFORE INSERT ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION pay.link_rules();
CREATE TRIGGER fee_links_touch BEFORE UPDATE ON pay.fee_links FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- เงินที่เข้า ----------
CREATE TABLE pay.fee_charges (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  link_id uuid,
  target_id uuid,
  charge_id text NOT NULL CHECK (charge_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  amount bigint NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method ~ '^[A-Z_]{2,40}$'),
  paid_at timestamptz NOT NULL,
  outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'applied', 'refund', 'review')),
  outcome_reason text CHECK (outcome_reason ~ '^[a-z_]{3,40}$'),
  decided_at timestamptz,
  refund_amount bigint NOT NULL DEFAULT 0,
  charged_back_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fee_charges_link FOREIGN KEY (link_id, provider, mode) REFERENCES pay.fee_links (id, provider, mode) ON DELETE RESTRICT,
  CONSTRAINT fee_charges_provider_key UNIQUE (provider, mode, charge_id),
  CONSTRAINT fee_charges_id_mode UNIQUE (id, provider, mode),
  CONSTRAINT fee_charges_refund_within CHECK (refund_amount BETWEEN 0 AND amount),
  CONSTRAINT fee_charges_decided CHECK ((outcome = 'pending') = (decided_at IS NULL)),
  CONSTRAINT fee_charges_target CHECK ((link_id IS NULL) = (target_id IS NULL)),
  CONSTRAINT fee_charges_applied CHECK (outcome <> 'applied' OR link_id IS NOT NULL)
);
CREATE UNIQUE INDEX fee_charges_one_applied ON pay.fee_charges (target_id) WHERE outcome = 'applied';   -- ข้ามลิงก์: ก้อนที่สองของการจองหรือคำขอเดียวกันใช้ไม่ได้ แม้ตัดสินพร้อมกัน
CREATE INDEX fee_charges_link_idx ON pay.fee_charges (link_id);
CREATE INDEX fee_charges_undecided_idx ON pay.fee_charges (created_at) WHERE outcome IN ('pending', 'review');
COMMENT ON TABLE pay.fee_charges IS 'เงินที่เข้าสำเร็จ 1 ก้อน (0120) · ทุกก้อนจบที่ applied, refund หรือ review · ที่ยังไม่จบ: outcome in (pending, review) · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_charges.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.fee_charges.provider IS 'ผู้ให้บริการรับเงิน';
COMMENT ON COLUMN pay.fee_charges.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.fee_charges.link_id IS 'ลิงก์ที่จ่าย · Null = จับคู่กับลิงก์ของเราไม่ได้ ต้องให้คนตรวจ';
COMMENT ON COLUMN pay.fee_charges.target_id IS 'จ่ายเพื่ออะไร: คำขอเลื่อนวัน หรือการจอง (ค่าจองหรือส่วนที่เกิน) ของลิงก์ · ฐานข้อมูลตั้งเอง · ใช้ได้ (applied) 1 ก้อนต่อเป้าหมาย';
COMMENT ON COLUMN pay.fee_charges.charge_id IS 'เลขรายการจ่ายของผู้ให้บริการ ใช้อ้างตอนคืนเงิน';
COMMENT ON COLUMN pay.fee_charges.amount IS 'ยอดที่เข้า (สตางค์)';
COMMENT ON COLUMN pay.fee_charges.method IS 'ช่องทางจ่าย เช่น CARD, QR_PROMPT_PAY · ใช้ดูว่าคืนบางส่วนได้ไหม';
COMMENT ON COLUMN pay.fee_charges.paid_at IS 'เวลาที่จ่ายสำเร็จตามผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_charges.outcome IS 'pending = ยังไม่ตัดสิน · applied = ใช้กับการจอง · refund = คืนเต็มก้อน · review = รอคนตรวจ';
COMMENT ON COLUMN pay.fee_charges.outcome_reason IS 'ตัดสินแบบนั้นเพราะอะไร เป็นรหัส เช่น late, duplicate, amount_mismatch';
COMMENT ON COLUMN pay.fee_charges.decided_at IS 'ตัดสินเมื่อ · Null = ยังไม่ตัดสิน';
COMMENT ON COLUMN pay.fee_charges.refund_amount IS 'ยอดคืนรวมของก้อนนี้ (สตางค์) ไม่นับที่ล้มเหลวหรือยกเลิก · ไม่เกินยอดที่เข้า · ฐานข้อมูลปรับเองตามการคืน';
COMMENT ON COLUMN pay.fee_charges.charged_back_at IS 'ลูกค้าโต้แย้งรายการกับธนาคารเมื่อ · มีค่าแล้วส่งคืนก้อนนี้ไม่ได้';
COMMENT ON COLUMN pay.fee_charges.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.fee_charges.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.fee_charges.created_at IS 'จดเมื่อ';
COMMENT ON COLUMN pay.fee_charges.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_charges.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_charges.row_version IS 'เลขรุ่นของแถว';

CREATE FUNCTION pay.charge_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.refund_amount <> 0 OR NEW.decided_at IS NOT NULL OR NEW.outcome_reason IS NOT NULL OR NEW.charged_back_at IS NOT NULL THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
    NEW.target_id := (SELECT coalesce(l.change_id, l.booking_id) FROM pay.fee_links l WHERE l.id = NEW.link_id);
    RETURN NEW;
  END IF;
  IF NEW.outcome = OLD.outcome THEN
    IF NEW.outcome_reason IS DISTINCT FROM OLD.outcome_reason THEN RAISE EXCEPTION 'money_row_fixed' USING ERRCODE = '42501', DETAIL = 'fee_charges outcome_reason'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.outcome = 'applied' AND NEW.amount IS DISTINCT FROM (SELECT l.amount FROM pay.fee_links l WHERE l.id = NEW.link_id) THEN RAISE EXCEPTION 'charge_amount' USING ERRCODE = '23514'; END IF;
  NEW.decided_at := clock_timestamp();
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.charge_rules() IS 'เงินที่เข้า: ใช้กับการจองได้เมื่อยอดตรงกับลิงก์ และจดเวลาที่ตัดสินกับเป้าหมายของเงิน (0120)';
/* บอกว่าคืน ต้องมีรายการคืนที่ยังไม่ล้มเหลวและไม่ถูกยกเลิกครบทั้งก้อนเสมอ ตรวจเมื่อ commit ทุกครั้งที่ผลหรือยอดคืนของก้อนเปลี่ยน: ไม่มีเงินที่ถูกบอกว่าคืนแต่ไม่มีใครส่ง
   ยกเลิกหรือล้มเหลวแล้วต้องสร้างรายการใหม่ในธุรกรรมเดียวกัน · ก้อนที่ลูกค้าโต้แย้งกับธนาคารแล้วไม่ต้องมี เพราะคืนซ้ำไม่ได้ */
CREATE FUNCTION pay.refund_planned() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pay.fee_charges c WHERE c.id = NEW.id AND c.outcome = 'refund' AND c.charged_back_at IS NULL AND c.refund_amount <> c.amount) THEN
    RAISE EXCEPTION 'refund_not_planned' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION pay.refund_planned() IS 'เงินที่ตัดสินว่าคืน ต้องมีรายการคืนที่ยังใช้ได้ครบทั้งก้อนทุกครั้งที่ commit (0120)';
CREATE TRIGGER fee_charges_1_guard BEFORE INSERT OR UPDATE ON pay.fee_charges FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'outcome_reason', 'charged_back_at', 'refund_amount', 'outcome', 'pending', 'pending>applied pending>refund pending>review review>applied review>refund');
CREATE TRIGGER fee_charges_2_rules BEFORE INSERT OR UPDATE ON pay.fee_charges FOR EACH ROW EXECUTE FUNCTION pay.charge_rules();
CREATE TRIGGER fee_charges_touch BEFORE UPDATE ON pay.fee_charges FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- เรื่องที่ผู้ให้บริการแจ้ง ----------
CREATE TABLE pay.provider_events (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  event text NOT NULL CHECK (event ~ '^[a-z_]{2,40}\.[a-z_]{2,40}$'),
  resource_id text NOT NULL CHECK (resource_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  reference_id uuid,
  source_id text CHECK (source_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  resource_status text CHECK (resource_status ~ '^[A-Z_]{2,40}$'),
  amount bigint,
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text CHECK (last_error ~ '^[A-Za-z0-9_]{1,60}$'),
  processed_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT provider_events_once UNIQUE (provider, mode, event, resource_id)
);
CREATE INDEX provider_events_waiting_idx ON pay.provider_events (created_at) WHERE processed_at IS NULL;
COMMENT ON TABLE pay.provider_events IS 'เรื่องที่ผู้ให้บริการแจ้ง 1 เรื่อง (0120) · แจ้งซ้ำไม่เกิดแถวใหม่ · เก็บเฉพาะช่องที่ใช้ ไม่เก็บเนื้อหาดิบ · ยังไม่ได้ทำ: processed_at is null · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.provider_events.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.provider_events.provider IS 'ผู้ให้บริการที่แจ้ง';
COMMENT ON COLUMN pay.provider_events.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.provider_events.event IS 'ชนิดของเรื่อง เช่น charge.succeeded';
COMMENT ON COLUMN pay.provider_events.resource_id IS 'เลขของรายการที่แจ้ง (ลิงก์ เงินที่เข้า การคืน หรือรายการบัญชี)';
COMMENT ON COLUMN pay.provider_events.reference_id IS 'เลขอ้างอิงของเราที่ส่งกลับมา = pay.fee_links.id · ไม่ผูกเป็น FK เพราะต้องจดได้แม้จับคู่ไม่ได้';
COMMENT ON COLUMN pay.provider_events.source_id IS 'เลขลิงก์ของผู้ให้บริการที่เป็นต้นทาง';
COMMENT ON COLUMN pay.provider_events.resource_status IS 'สถานะของรายการตามที่แจ้ง';
COMMENT ON COLUMN pay.provider_events.amount IS 'ยอดตามที่แจ้ง (สตางค์)';
COMMENT ON COLUMN pay.provider_events.body_sha256 IS 'แฮชของเนื้อหาที่ได้รับ ใช้เทียบว่าเป็นเรื่องเดียวกัน';
COMMENT ON COLUMN pay.provider_events.attempts IS 'ลองทำไปแล้วกี่ครั้ง';
COMMENT ON COLUMN pay.provider_events.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด ไม่มีข้อความจากผู้ให้บริการ';
COMMENT ON COLUMN pay.provider_events.processed_at IS 'ทำเสร็จเมื่อ · Null = ยังไม่ได้ทำ';
COMMENT ON COLUMN pay.provider_events.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.provider_events.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.provider_events.created_at IS 'ได้รับครั้งแรกเมื่อ';
COMMENT ON COLUMN pay.provider_events.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.provider_events.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.provider_events.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER provider_events_1_guard BEFORE INSERT OR UPDATE ON pay.provider_events FOR EACH ROW EXECUTE FUNCTION pay.guard_row('attempts last_error', 'processed_at', '', '', '', '');
CREATE TRIGGER provider_events_touch BEFORE UPDATE ON pay.provider_events FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- การคืน ----------
CREATE TABLE pay.refund_days (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  day date NOT NULL,
  auto_amount bigint NOT NULL DEFAULT 0 CHECK (auto_amount >= 0),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT refund_days_once UNIQUE (mode, day)
);
COMMENT ON TABLE pay.refund_days IS 'ยอดที่ระบบคืนเองใน 1 วันตามเวลาไทย (0120) · pay.reserve_refund ล็อกแถวนี้ก่อนเพิ่มยอด เพดานจึงไม่เกินแม้หลายรายการมาพร้อมกัน · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.refund_days.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.refund_days.mode IS 'เงินจริงกับเงินทดลองนับแยกกัน';
COMMENT ON COLUMN pay.refund_days.day IS 'วันตามเวลาไทย';
COMMENT ON COLUMN pay.refund_days.auto_amount IS 'ยอดรวมที่จองไว้ให้คืนเอง (สตางค์) ไม่นับรายการที่ทีมงานอนุมัติ และที่ล้มเหลวหรือยกเลิก';
COMMENT ON COLUMN pay.refund_days.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.refund_days.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.refund_days.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.refund_days.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.refund_days.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.refund_days.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER refund_days_1_guard BEFORE INSERT OR UPDATE ON pay.refund_days FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', 'auto_amount', '', '', '');
CREATE TRIGGER refund_days_touch BEFORE UPDATE ON pay.refund_days FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

CREATE TABLE pay.fee_refund_sends (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  fee_charge_id uuid NOT NULL,
  booking_id uuid REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  fee_refund_id uuid REFERENCES booking.fee_refunds (id) ON DELETE RESTRICT,
  retry_of uuid UNIQUE REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason ~ '^[a-z_]{3,40}$'),
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'needs_approval', 'ready', 'sending', 'sent', 'succeeded', 'failed', 'unknown', 'manual', 'cancelled')),
  authorised_via text CHECK (authorised_via IN ('cap', 'two_people', 'wait')),
  authorised_at timestamptz,
  cap_day date,
  queued_at timestamptz,
  idem_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  first_sent_at timestamptz,
  lease_until timestamptz,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider_refund_id text CHECK (provider_refund_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  last_error text CHECK (last_error ~ '^[A-Za-z0-9_]{1,60}$'),
  finished_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fee_refund_sends_charge FOREIGN KEY (fee_charge_id, provider, mode) REFERENCES pay.fee_charges (id, provider, mode) ON DELETE RESTRICT,
  CONSTRAINT fee_refund_sends_id_mode UNIQUE (id, provider, mode),
  CONSTRAINT fee_refund_sends_provider_key UNIQUE (provider, mode, provider_refund_id),
  CONSTRAINT fee_refund_sends_authorised CHECK ((authorised_via IS NULL) = (authorised_at IS NULL) AND (authorised_via IS NOT DISTINCT FROM 'cap') = (cap_day IS NOT NULL)),
  CONSTRAINT fee_refund_sends_allowed CHECK (CASE WHEN status IN ('planned', 'needs_approval') THEN authorised_via IS NULL WHEN status IN ('manual', 'cancelled') THEN true ELSE authorised_via IS NOT NULL END),
  CONSTRAINT fee_refund_sends_sent CHECK (status NOT IN ('sending', 'sent', 'succeeded', 'failed', 'unknown') OR first_sent_at IS NOT NULL),
  CONSTRAINT fee_refund_sends_number CHECK (status NOT IN ('sent', 'succeeded') OR provider_refund_id IS NOT NULL),
  CONSTRAINT fee_refund_sends_finished CHECK ((status IN ('succeeded', 'failed', 'cancelled')) = (finished_at IS NOT NULL))
);
CREATE INDEX fee_refund_sends_charge_idx ON pay.fee_refund_sends (fee_charge_id);
CREATE INDEX fee_refund_sends_booking_idx ON pay.fee_refund_sends (booking_id, created_at);
CREATE INDEX fee_refund_sends_refund_idx ON pay.fee_refund_sends (fee_refund_id);
CREATE INDEX fee_refund_sends_open_idx ON pay.fee_refund_sends (status, created_at) WHERE status NOT IN ('succeeded', 'failed', 'cancelled');
COMMENT ON TABLE pay.fee_refund_sends IS 'การคืนเงิน 1 ก้อน 1 ครั้ง (0120) · ชี้ไปที่เงินที่เข้าจริงเสมอ การจองที่จ่ายจำลองจึงไม่มีแถวที่นี่ · ล้มเหลวแล้วลองใหม่ = แถวใหม่ที่ retry_of ชี้แถวเดิม · ลูกค้าเห็นยอดและสถานะของตัวเอง ร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_refund_sends.id IS 'เลขการคืนของเรา ส่งไปกับคำขอทุกครั้ง ใช้หารายการเดิมเมื่อไม่รู้ผล';
COMMENT ON COLUMN pay.fee_refund_sends.provider IS 'ผู้ให้บริการที่รับเงินก้อนนี้';
COMMENT ON COLUMN pay.fee_refund_sends.mode IS 'ต้องตรงกับของเงินที่เข้า';
COMMENT ON COLUMN pay.fee_refund_sends.fee_charge_id IS 'คืนจากเงินก้อนไหน';
COMMENT ON COLUMN pay.fee_refund_sends.booking_id IS 'การจองที่ต้องคืน: การจองที่จ่าย หรือการจองที่ย้ายร้านต่อมาจากนั้น · Null = เงินที่จับคู่กับการจองไม่ได้';
COMMENT ON COLUMN pay.fee_refund_sends.fee_refund_id IS 'คำตัดสินว่าต้องคืนเมื่อยกเลิก · Null = คืนด้วยเหตุอื่น เช่น จ่ายซ้ำหรือเงินมาช้า';
COMMENT ON COLUMN pay.fee_refund_sends.retry_of IS 'ลองใหม่แทนรายการไหนที่ล้มเหลว';
COMMENT ON COLUMN pay.fee_refund_sends.reason IS 'คืนเพราะอะไร เป็นรหัส เช่น cancelled, late, duplicate';
COMMENT ON COLUMN pay.fee_refund_sends.amount IS 'ยอดที่คืน (สตางค์) มากกว่า 0 เสมอ';
COMMENT ON COLUMN pay.fee_refund_sends.status IS 'planned = รอดูเพดานของวัน · needs_approval = รออนุมัติ · ready = ส่งได้ · sending = กำลังส่ง · sent = ผู้ให้บริการรับคำขอแล้ว · succeeded = ผู้ให้บริการส่งคืนแล้ว · failed = ไม่สำเร็จแน่นอน · unknown = ไม่รู้ผล รอคนตรวจ · manual = ทีมงานโอนเอง · cancelled = ไม่ส่งแล้ว';
COMMENT ON COLUMN pay.fee_refund_sends.authorised_via IS 'ส่งได้เพราะ: cap = อยู่ในเพดานของวัน · two_people = แอดมิน 2 คน · wait = แอดมิน 1 คนและรอครบเวลา';
COMMENT ON COLUMN pay.fee_refund_sends.authorised_at IS 'ได้สิทธิ์ส่งเมื่อ';
COMMENT ON COLUMN pay.fee_refund_sends.cap_day IS 'นับในเพดานของวันไหน (เวลาไทย) · มีค่าเมื่อ authorised_via = cap';
COMMENT ON COLUMN pay.fee_refund_sends.queued_at IS 'เข้าคิวรออนุมัติเมื่อ';
COMMENT ON COLUMN pay.fee_refund_sends.idem_key IS 'กุญแจกันคืนซ้ำเมื่อส่งคำขอเดิมอีกครั้ง';
COMMENT ON COLUMN pay.fee_refund_sends.first_sent_at IS 'เริ่มส่งครั้งแรกเมื่อ · จดก่อนเรียกผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_refund_sends.lease_until IS 'เครื่องที่กำลังส่งถือรายการนี้ถึงเมื่อไร';
COMMENT ON COLUMN pay.fee_refund_sends.attempts IS 'ส่งไปแล้วกี่ครั้งด้วยกุญแจเดิม';
COMMENT ON COLUMN pay.fee_refund_sends.provider_refund_id IS 'เลขการคืนของผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_refund_sends.last_error IS 'รหัสของความผิดพลาดครั้งล่าสุด ไม่มีข้อความจากผู้ให้บริการ';
COMMENT ON COLUMN pay.fee_refund_sends.finished_at IS 'จบเมื่อ (สำเร็จ ล้มเหลว หรือยกเลิก)';
COMMENT ON COLUMN pay.fee_refund_sends.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.fee_refund_sends.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.fee_refund_sends.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.fee_refund_sends.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_refund_sends.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.fee_refund_sends.row_version IS 'เลขรุ่นของแถว';

CREATE FUNCTION pay.today() RETURNS date LANGUAGE sql VOLATILE AS $$ SELECT (clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date $$;
COMMENT ON FUNCTION pay.today() IS 'วันนี้ตามเวลาไทย (0120)';

/* รายการใหม่: ต้องเป็นเงินที่ตัดสินแล้ว ของการจองนั้นหรือการจองที่ย้ายร้านต่อมา · ยอดรวมของก้อนเพิ่มที่แถวเงินที่เข้า ซึ่งมี CHECK ว่าไม่เกินยอดที่เข้า
   สองรายการที่มาพร้อมกันจึงต่อคิวกันที่แถวนั้น และรายการที่ทำให้เกินไม่ผ่าน */
CREATE FUNCTION pay.refund_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c pay.fee_charges; r pay.fee_refund_sends; v_from uuid; v_ours boolean; v_owed bigint;
BEGIN
  IF num_nonnulls(NEW.authorised_via, NEW.first_sent_at, NEW.provider_refund_id, NEW.finished_at, NEW.queued_at) > 0 THEN RAISE EXCEPTION 'money_first_status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM pay.fee_charges WHERE id = NEW.fee_charge_id FOR UPDATE;
  IF c.outcome IN ('pending', 'review') THEN RAISE EXCEPTION 'charge_undecided' USING ERRCODE = '23514'; END IF;
  IF c.charged_back_at IS NOT NULL THEN RAISE EXCEPTION 'charged_back' USING ERRCODE = '23514'; END IF;
  SELECT l.booking_id INTO v_from FROM pay.fee_links l WHERE l.id = c.link_id;
  v_ours := CASE WHEN v_from IS NULL THEN NEW.booking_id IS NULL ELSE EXISTS (
    WITH RECURSIVE line AS (SELECT v_from AS id UNION SELECT b.moved_to_booking_id FROM line JOIN booking.bookings b ON b.id = line.id WHERE b.moved_to_booking_id IS NOT NULL)
    SELECT 1 FROM line WHERE line.id = NEW.booking_id) END;
  IF NOT v_ours THEN
    RAISE EXCEPTION 'refund_other_booking' USING ERRCODE = '23514';
  END IF;
  IF NEW.retry_of IS NOT NULL THEN
    SELECT * INTO r FROM pay.fee_refund_sends WHERE id = NEW.retry_of;
    IF r.status IS DISTINCT FROM 'failed' OR (r.fee_charge_id, r.amount, r.reason) IS DISTINCT FROM (NEW.fee_charge_id, NEW.amount, NEW.reason)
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
COMMENT ON FUNCTION pay.refund_rules() IS 'การคืนใหม่: เงินก้อนที่ตัดสินแล้ว ของการจองเดียวกัน และรวมแล้วไม่เกินยอดที่เข้า (0120)';

/* เปลี่ยนสถานะ: เริ่มส่งได้เมื่อไม่ได้กดหยุดเงินออก และยอดนับอยู่ในเพดานของวันนี้ · ล้มเหลวแน่นอนหรือยกเลิก = คืนยอดให้ก้อนเงินและเพดานของวันที่นับไว้ */
CREATE FUNCTION pay.refund_steps() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'sending' THEN
    IF NOT pay.switch_on('money.send_on') THEN RAISE EXCEPTION 'sending_stopped' USING ERRCODE = 'P0001', HINT = 'sending_stopped'; END IF;
    IF NEW.authorised_via = 'cap' AND NEW.cap_day <> pay.today() THEN RAISE EXCEPTION 'refund_day_over' USING ERRCODE = 'P0001', HINT = 'refund_day_over'; END IF;
    IF EXISTS (SELECT 1 FROM pay.fee_charges WHERE id = NEW.fee_charge_id AND charged_back_at IS NOT NULL) THEN RAISE EXCEPTION 'charged_back' USING ERRCODE = '23514'; END IF;
    NEW.first_sent_at := coalesce(NEW.first_sent_at, clock_timestamp());
  ELSIF NEW.status IN ('succeeded', 'failed', 'cancelled') THEN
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
COMMENT ON FUNCTION pay.refund_steps() IS 'การคืนเปลี่ยนสถานะ: ตรวจปุ่มหยุดและวันก่อนส่ง คืนยอดเมื่อไม่ได้คืนจริง (0120)';
CREATE TRIGGER fee_refund_sends_1_guard BEFORE INSERT OR UPDATE ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.guard_row(
  'lease_until attempts last_error', 'provider_refund_id', 'authorised_via authorised_at cap_day queued_at', 'status', 'planned',
  'planned!needs_approval planned!ready needs_approval!ready ready!needs_approval ready>sending sending>sent sending>succeeded sending>failed sending>unknown sent>succeeded sent>failed unknown>sent unknown>succeeded unknown!failed planned>cancelled needs_approval>cancelled ready>cancelled planned>manual needs_approval>manual ready>manual');
CREATE TRIGGER fee_refund_sends_2_rules BEFORE INSERT ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.refund_rules();
CREATE TRIGGER fee_refund_sends_2_steps BEFORE UPDATE OF status ON pay.fee_refund_sends FOR EACH ROW WHEN (OLD.status <> NEW.status) EXECUTE FUNCTION pay.refund_steps();
CREATE TRIGGER fee_refund_sends_touch BEFORE UPDATE ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE CONSTRAINT TRIGGER fee_charges_refund_planned AFTER UPDATE OF outcome, refund_amount ON pay.fee_charges DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.outcome = 'refund') EXECUTE FUNCTION pay.refund_planned();

/* จองยอดของวันให้การคืน 1 รายการ เรียกก่อนส่ง → ready (ส่งได้) · needs_approval (ทำให้เกินเพดาน) · หรือสถานะปัจจุบันเมื่อไม่ได้รออยู่ (ไม่เปลี่ยนอะไร) · Null = ไม่มีรายการนี้
   ล็อกแถวของวันก่อนอ่านยอดและเพดาน · ที่จองไว้วันก่อนแต่ยังไม่ได้ส่ง ย้ายมานับวันนี้ · ลองใหม่แทนรายการที่ทีมงานอนุมัติแล้ว ใช้คำอนุมัติเดิม */
CREATE FUNCTION pay.reserve_refund(p_send uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_via text; v_day date; v_used bigint; v_cap bigint;
BEGIN
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF s.id IS NULL THEN RETURN NULL; END IF;
  v_day := pay.today();
  IF s.status NOT IN ('planned', 'ready') OR (s.status = 'ready' AND (s.authorised_via <> 'cap' OR s.cap_day = v_day)) THEN RETURN s.status; END IF;
  IF s.status = 'planned' AND s.retry_of IS NOT NULL THEN
    SELECT o.authorised_via INTO v_via FROM pay.fee_refund_sends o WHERE o.id = s.retry_of AND o.authorised_via <> 'cap';
    IF v_via IS NOT NULL THEN
      UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = v_via, authorised_at = clock_timestamp() WHERE id = p_send;
      RETURN 'ready';
    END IF;
  END IF;
  INSERT INTO pay.refund_days (mode, day) VALUES (s.mode, v_day) ON CONFLICT (mode, day) DO NOTHING;
  PERFORM 1 FROM pay.refund_days WHERE mode = s.mode AND day IN (v_day, s.cap_day) ORDER BY day FOR UPDATE;
  IF s.cap_day IS NOT NULL THEN UPDATE pay.refund_days SET auto_amount = auto_amount - s.amount WHERE mode = s.mode AND day = s.cap_day; END IF;
  SELECT auto_amount INTO v_used FROM pay.refund_days WHERE mode = s.mode AND day = v_day;
  SELECT (value #>> '{}')::bigint INTO v_cap FROM sys.settings WHERE key = 'money.refund_day_cap' AND archived_at IS NULL FOR SHARE;
  IF v_used + s.amount <= coalesce(v_cap, 0) THEN
    UPDATE pay.refund_days SET auto_amount = auto_amount + s.amount WHERE mode = s.mode AND day = v_day;
    UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = 'cap', authorised_at = clock_timestamp(), cap_day = v_day WHERE id = p_send;
    RETURN 'ready';
  END IF;
  UPDATE pay.fee_refund_sends SET status = 'needs_approval', authorised_via = NULL, authorised_at = NULL, cap_day = NULL, queued_at = clock_timestamp() WHERE id = p_send;
  RETURN 'needs_approval';
END $$;
COMMENT ON FUNCTION pay.reserve_refund(uuid) IS 'จองยอดของวันให้การคืน 1 รายการ เกินเพดานแล้วรอทีมงานอนุมัติ (0120)';

-- ---------- อนุมัติ ----------
CREATE TABLE pay.fee_refund_approvals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  send_id uuid NOT NULL REFERENCES pay.fee_refund_sends (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE RESTRICT,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fee_refund_approvals_once UNIQUE (send_id, user_id)
);
CREATE INDEX fee_refund_approvals_user_idx ON pay.fee_refund_approvals (user_id);
COMMENT ON TABLE pay.fee_refund_approvals IS 'แอดมิน 1 คนอนุมัติการคืน 1 รายการ (0120) · คนเดิมอนุมัติซ้ำไม่ได้ · เขียนผ่าน pay.approve_refund เท่านั้น แก้และลบไม่ได้ · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_refund_approvals.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.fee_refund_approvals.send_id IS 'การคืนที่อนุมัติ';
COMMENT ON COLUMN pay.fee_refund_approvals.user_id IS 'คนที่อนุมัติ = คนที่ล็อกอินอยู่ ณ ตอนกด';
COMMENT ON COLUMN pay.fee_refund_approvals.created_by IS 'คนที่อนุมัติ';
COMMENT ON COLUMN pay.fee_refund_approvals.created_at IS 'อนุมัติเมื่อ';
CREATE FUNCTION pay.approver_is_self() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'approver' USING ERRCODE = '42501'; END IF;
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.approver_is_self() IS 'อนุมัติแทนคนอื่นไม่ได้ และเวลาเป็นของฐานข้อมูล (0120)';
CREATE TRIGGER fee_refund_approvals_1_guard BEFORE UPDATE ON pay.fee_refund_approvals FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', '', '', '', '', '');
CREATE TRIGGER fee_refund_approvals_2_self BEFORE INSERT ON pay.fee_refund_approvals FOR EACH ROW EXECUTE FUNCTION pay.approver_is_self();

/* แอดมินที่ล็อกอินอยู่อนุมัติการคืน 1 รายการ → ready เมื่อครบ 2 คน · needs_approval เมื่อยังไม่ครบ
   ไม่รับว่าใครเป็นคนอนุมัติจากผู้เรียก · นับเฉพาะคนที่ยังเป็นแอดมินอยู่ */
CREATE FUNCTION pay.approve_refund(p_send uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_status text; n int;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT status INTO v_status FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF v_status IS DISTINCT FROM 'needs_approval' THEN RAISE EXCEPTION 'not_waiting' USING ERRCODE = 'P0001', HINT = 'not_waiting'; END IF;
  INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id()) ON CONFLICT (send_id, user_id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'already_approved' USING ERRCODE = 'P0001', HINT = 'already_approved'; END IF;
  SELECT count(*) INTO n FROM pay.fee_refund_approvals a JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL WHERE a.send_id = p_send;
  IF n < 2 THEN RETURN 'needs_approval'; END IF;
  UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = 'two_people', authorised_at = clock_timestamp() WHERE id = p_send;
  RETURN 'ready';
END $$;
COMMENT ON FUNCTION pay.approve_refund(uuid) IS 'แอดมินที่ล็อกอินอยู่อนุมัติการคืนที่เกินเพดาน ครบ 2 คนจึงส่งได้ (0120)';

-- ---------- รายการบัญชีของผู้ให้บริการ ----------
CREATE TABLE pay.provider_transactions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  provider text NOT NULL CHECK (provider IN ('beam')),
  mode text NOT NULL CHECK (mode IN ('mock', 'playground', 'live')),
  transaction_id text NOT NULL CHECK (transaction_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  type text NOT NULL CHECK (type ~ '^[A-Z_]{2,40}$'),
  gross_amount bigint NOT NULL,
  fee_amount bigint NOT NULL,
  vat_amount bigint NOT NULL,
  net_amount bigint NOT NULL,
  reference_id uuid,
  source_id text CHECK (source_id ~ '^[A-Za-z0-9_-]{4,100}$'),
  transaction_at timestamptz NOT NULL,
  fee_charge_id uuid,
  send_id uuid,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT provider_transactions_once UNIQUE (provider, mode, transaction_id, type),
  CONSTRAINT provider_transactions_charge FOREIGN KEY (fee_charge_id, provider, mode) REFERENCES pay.fee_charges (id, provider, mode) ON DELETE RESTRICT,
  CONSTRAINT provider_transactions_send FOREIGN KEY (send_id, provider, mode) REFERENCES pay.fee_refund_sends (id, provider, mode) ON DELETE RESTRICT
);
CREATE INDEX provider_transactions_charge_idx ON pay.provider_transactions (fee_charge_id);
CREATE INDEX provider_transactions_send_idx ON pay.provider_transactions (send_id);
CREATE INDEX provider_transactions_at_idx ON pay.provider_transactions (transaction_at);
CREATE INDEX provider_transactions_unmatched_idx ON pay.provider_transactions (transaction_at) WHERE fee_charge_id IS NULL AND send_id IS NULL;
COMMENT ON TABLE pay.provider_transactions IS 'รายการบัญชีของผู้ให้บริการ 1 รายการ (0120) · ใช้เทียบยอดรายวันและค่าธรรมเนียม · ที่ยังจับคู่ไม่ได้: fee_charge_id และ send_id เป็น Null ทั้งคู่ · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.provider_transactions.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.provider_transactions.provider IS 'ผู้ให้บริการ';
COMMENT ON COLUMN pay.provider_transactions.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.provider_transactions.transaction_id IS 'เลขรายการของผู้ให้บริการ';
COMMENT ON COLUMN pay.provider_transactions.type IS 'ชนิดตามผู้ให้บริการ เช่น PAYMENT, REFUND, VOID, CHARGEBACK · ชนิดที่ไม่รู้จักจดได้';
COMMENT ON COLUMN pay.provider_transactions.gross_amount IS 'ยอดก่อนหักค่าธรรมเนียม (สตางค์)';
COMMENT ON COLUMN pay.provider_transactions.fee_amount IS 'ค่าธรรมเนียม (สตางค์)';
COMMENT ON COLUMN pay.provider_transactions.vat_amount IS 'VAT ของค่าธรรมเนียม (สตางค์)';
COMMENT ON COLUMN pay.provider_transactions.net_amount IS 'ยอดสุทธิ (สตางค์) ตามที่ผู้ให้บริการบอก';
COMMENT ON COLUMN pay.provider_transactions.reference_id IS 'เลขอ้างอิงของเราที่ส่งกลับมา = pay.fee_links.id';
COMMENT ON COLUMN pay.provider_transactions.source_id IS 'เลขลิงก์ของผู้ให้บริการที่เป็นต้นทาง';
COMMENT ON COLUMN pay.provider_transactions.transaction_at IS 'เวลาของรายการตามผู้ให้บริการ';
COMMENT ON COLUMN pay.provider_transactions.fee_charge_id IS 'ตรงกับเงินที่เข้าก้อนไหน';
COMMENT ON COLUMN pay.provider_transactions.send_id IS 'ตรงกับการคืนรายการไหน';
COMMENT ON COLUMN pay.provider_transactions.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.provider_transactions.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.provider_transactions.created_at IS 'จดเมื่อ';
COMMENT ON COLUMN pay.provider_transactions.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.provider_transactions.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.provider_transactions.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER provider_transactions_1_guard BEFORE INSERT OR UPDATE ON pay.provider_transactions FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'fee_charge_id send_id', '', '', '', '');
CREATE TRIGGER provider_transactions_touch BEFORE UPDATE ON pay.provider_transactions FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- ลบไม่ได้ และใครอ่านเขียนได้ ----------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fee_links', 'fee_charges', 'provider_events', 'refund_days', 'fee_refund_sends', 'fee_refund_approvals', 'provider_transactions'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON pay.%I FOR EACH ROW EXECUTE FUNCTION pay.never_delete()', t || '_kept', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON pay.%I FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete()', t || '_not_emptied', t);
    EXECUTE format('ALTER TABLE pay.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON pay.%I TO chounngang_worker, chounngang_admin', t);
  END LOOP;
END $$;
-- งานเบื้องหลังเขียน · หลังบ้านอ่าน และเปลี่ยนได้ผ่านฟังก์ชันเท่านั้น · ยอดของวัน การอนุมัติ และสิทธิ์ส่ง ไม่มี role ใดเขียนตรงได้
GRANT INSERT (id, provider, mode, booking_id, kind, change_id, amount, expires_at), UPDATE (provider_link_id, url, status) ON pay.fee_links TO chounngang_worker;
GRANT INSERT (id, provider, mode, link_id, charge_id, amount, method, paid_at), UPDATE (outcome, outcome_reason, charged_back_at) ON pay.fee_charges TO chounngang_worker;
GRANT INSERT (id, provider, mode, event, resource_id, reference_id, source_id, resource_status, amount, body_sha256), UPDATE (attempts, last_error, processed_at) ON pay.provider_events TO chounngang_worker;
GRANT INSERT (id, provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount), UPDATE (status, lease_until, attempts, provider_refund_id, last_error) ON pay.fee_refund_sends TO chounngang_worker;
GRANT INSERT (id, provider, mode, transaction_id, type, gross_amount, fee_amount, vat_amount, net_amount, reference_id, source_id, transaction_at, fee_charge_id, send_id), UPDATE (fee_charge_id, send_id) ON pay.provider_transactions TO chounngang_worker;

-- ลูกค้า: ลิงก์และการคืนของตัวเอง เฉพาะช่องที่หน้าเว็บใช้ · เปิดร้านอยู่ (app.shop_id) ไม่เห็นแม้เป็นการจองของตัวเอง
CREATE POLICY fee_links_customer ON pay.fee_links FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
CREATE POLICY fee_refund_sends_customer ON pay.fee_refund_sends FOR SELECT TO chounngang_app
  USING (app.shop_id() IS NULL AND EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.customer_id = app.user_id()));
GRANT SELECT (id, booking_id, kind, change_id, amount, expires_at, url, status, created_at) ON pay.fee_links TO chounngang_app;
GRANT SELECT (id, booking_id, amount, status, created_at, finished_at) ON pay.fee_refund_sends TO chounngang_app;

REVOKE ALL ON FUNCTION pay.switch_on(text), pay.guard_row(), pay.never_delete(), pay.link_rules(), pay.charge_rules(), pay.refund_planned(), pay.today(), pay.refund_rules(), pay.refund_steps(),
  pay.reserve_refund(uuid), pay.approver_is_self(), pay.approve_refund(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.switch_on(text) TO chounngang_worker, chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.reserve_refund(uuid) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.approve_refund(uuid) TO chounngang_admin;

COMMIT;
