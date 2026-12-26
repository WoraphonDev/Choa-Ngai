-- 0123 ใครอนุมัติเงินออก และค่าตั้งของเงิน (KickRent รอบ 2 · สเปกข้อ 3.13 ข้อ 2 และ 3.15)
--   1) core.platform_owner: เจ้าของ 1 บัญชี ตั้งหรือเปลี่ยนได้จากคำสั่งบนเครื่องเซิร์ฟเวอร์เท่านั้น (deploy/make-owner.sh) หลังบ้านถอด ลดสิทธิ์ หรือปิดบัญชีเจ้าของไม่ได้
--   2) อนุมัติการคืน: เจ้าของคนเดียว หรือ admin อื่นครบ 2 คน · เจ้าของต้องยืนยันตัวใหม่หลังจากเห็นรายการและยอด หลักฐานใช้ได้ครั้งเดียว
--   3) เพิ่มเพดานคืนต่อวัน จำนวนวันที่คืนผ่านผู้ให้บริการได้ หรือเวลารับเงินมาช้า มีผลหลัง 24 ชั่วโมง · ลดหรือหยุดมีผลทันที · แก้ค่าของเงินทุกตัว admin ทุกคนได้อีเมล
--   ทุกข้อฐานข้อมูลเป็นคนตัดสิน role ของหลังบ้านและงานเบื้องหลังเขียนข้ามไม่ได้
--   ลำดับการล็อก: คำขออนุมัติ → เงินที่เข้า → การคืน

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
      LOCK TABLE pay.fee_refund_sends, pay.fee_refund_approvals, sys.settings IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE core.platform_staff IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

/* คำสั่งบนเครื่องเซิร์ฟเวอร์ (เจ้าของฐานข้อมูล) หรือเปล่า · API ทุกตัวไม่ใช่ แม้อยู่ในฟังก์ชันของเจ้าของฐานข้อมูล */
CREATE FUNCTION sys.on_server() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT rolsuper FROM pg_roles WHERE rolname = session_user $$;
COMMENT ON FUNCTION sys.on_server() IS 'เรียกจากคำสั่งบนเครื่องเซิร์ฟเวอร์ ไม่ใช่จาก API (0123)';

/* อีเมล 1 ฉบับถึง admin ทุกคนที่ใช้งานอยู่ ภาษาของแต่ละคน → กี่ฉบับ · อยู่ในธุรกรรมเดียวกับเรื่องที่แจ้ง */
CREATE FUNCTION sys.tell_admins(p_event text, p_payload jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n int;
BEGIN
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT p_event, 'core.users', u.id, p_payload || jsonb_build_object('to', u.email, 'lang', CASE WHEN u.language = 'en' THEN 'en' ELSE 'th' END)
    FROM core.platform_staff p JOIN core.users u ON u.id = p.user_id WHERE p.role = 'admin' AND p.archived_at IS NULL AND u.archived_at IS NULL AND u.email IS NOT NULL ORDER BY u.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
COMMENT ON FUNCTION sys.tell_admins(text, jsonb) IS 'อีเมลถึง admin ทุกคน (0123)';
/* ใครเป็นคนทำ ตามที่เขียนในอีเมล · Null = คำสั่งบนเครื่องเซิร์ฟเวอร์ */
CREATE FUNCTION sys.who() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT coalesce(display_name, email) FROM core.users WHERE id = app.user_id() $$;
COMMENT ON FUNCTION sys.who() IS 'ชื่อของคนที่ล็อกอินอยู่ (0123)';

-- ---------- 1) เจ้าของ ----------
CREATE TABLE core.platform_owner (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  only_one boolean NOT NULL DEFAULT true UNIQUE CHECK (only_one),
  user_id uuid NOT NULL REFERENCES core.platform_staff (user_id) ON DELETE RESTRICT,
  owner_since timestamptz NOT NULL DEFAULT clock_timestamp(),
  dev_sign_in boolean NOT NULL DEFAULT false,
  archived_at timestamptz CHECK (archived_at IS NULL),
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE core.platform_owner IS 'เจ้าของแพลตฟอร์ม ไม่เกิน 1 แถว (0123) · อนุมัติเงินออกคนเดียวได้ · ไม่มีแถว = ใช้ admin 2 คน · เขียนได้เฉพาะ core.set_platform_owner บนเครื่องเซิร์ฟเวอร์ ไม่มี role ของ API ใดเขียนได้';
COMMENT ON COLUMN core.platform_owner.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN core.platform_owner.only_one IS 'เป็น true เสมอ และไม่ซ้ำ จึงมีได้แถวเดียว';
COMMENT ON COLUMN core.platform_owner.user_id IS 'เจ้าของ ต้องอยู่ในทีมงานและเป็น admin';
COMMENT ON COLUMN core.platform_owner.owner_since IS 'อนุมัติคนเดียวได้ตั้งแต่เมื่อไร · เปลี่ยนเจ้าของ หรือล้างวิธีเข้าของเจ้าของ (อีก 24 ชั่วโมงข้างหน้า) เวลานี้เปลี่ยน คำอนุมัติเดิมจึงไม่นับ';
COMMENT ON COLUMN core.platform_owner.dev_sign_in IS 'เครื่องพัฒนาเท่านั้น: การเข้าสู่ระบบแบบบัญชีตัวอย่างนับเป็นการยืนยันตัวใหม่ (scripts/try.sh) · เครื่องจริงไม่มีการเข้าสู่ระบบแบบนั้น';
COMMENT ON COLUMN core.platform_owner.archived_at IS 'ไม่ใช้ เป็น Null เสมอ';
COMMENT ON COLUMN core.platform_owner.created_by IS 'ผู้สร้าง · Null = คำสั่งบนเครื่องเซิร์ฟเวอร์';
COMMENT ON COLUMN core.platform_owner.created_at IS 'ตั้งครั้งแรกเมื่อ';
COMMENT ON COLUMN core.platform_owner.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN core.platform_owner.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN core.platform_owner.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER platform_owner_touch BEFORE UPDATE ON core.platform_owner FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.platform_owner ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON core.platform_owner TO chounngang_admin, chounngang_worker;

/* เจ้าของที่ใช้สิทธิ์ได้ตอนนี้: ยังเป็น admin และบัญชียังเปิดอยู่ · ไม่มีแถว = ยังไม่ได้ตั้ง */
CREATE FUNCTION core.owner_now() RETURNS TABLE (user_id uuid, owner_since timestamptz, dev_sign_in boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT o.user_id, o.owner_since, o.dev_sign_in FROM core.platform_owner o JOIN core.platform_staff p ON p.user_id = o.user_id AND p.role = 'admin' AND p.archived_at IS NULL JOIN core.users u ON u.id = o.user_id AND u.archived_at IS NULL $$;
COMMENT ON FUNCTION core.owner_now() IS 'เจ้าของที่ใช้สิทธิ์ได้ตอนนี้ (0123)';
CREATE FUNCTION core.is_platform_owner(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT EXISTS (SELECT 1 FROM core.platform_owner WHERE user_id = p_user) $$;
COMMENT ON FUNCTION core.is_platform_owner(uuid) IS 'บัญชีนี้เป็นเจ้าของไหม (0123)';

/* ตั้งหรือเปลี่ยนเจ้าของ: เรียกจากเครื่องเซิร์ฟเวอร์เท่านั้น · บัญชีต้องเป็น admin อยู่แล้ว · admin ทุกคนได้อีเมล → set · same (เป็นอยู่แล้ว) · not_admin */
CREATE FUNCTION core.set_platform_owner(p_email text, p_dev boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  u core.users; v_was uuid;
BEGIN
  IF NOT sys.on_server() THEN RAISE EXCEPTION 'server_only' USING ERRCODE = '42501'; END IF;
  SELECT * INTO u FROM core.users WHERE lower(email) = lower(trim(p_email)) AND archived_at IS NULL;
  PERFORM 1 FROM core.platform_staff WHERE user_id = u.id AND role = 'admin' AND archived_at IS NULL FOR UPDATE;   -- แถวทีมงานก่อนแถวเจ้าของและรหัสตั้งค่า เหมือนทุกทางที่แตะ 3 ตารางนี้
  IF NOT FOUND THEN RETURN 'not_admin'; END IF;
  SELECT user_id INTO v_was FROM core.platform_owner FOR UPDATE;
  IF v_was = u.id THEN RETURN 'same'; END IF;
  INSERT INTO core.platform_owner (user_id, dev_sign_in) VALUES (u.id, p_dev) ON CONFLICT (only_one) DO UPDATE SET user_id = EXCLUDED.user_id, owner_since = clock_timestamp(), dev_sign_in = EXCLUDED.dev_sign_in;
  INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, before, after, reason, program_name)
  VALUES ('staff.owner_set', 'core.platform_staff', u.id::text, 'risky', jsonb_build_object('owner', v_was), jsonb_build_object('owner', u.id), 'ตั้งเจ้าของจากคำสั่งบนเครื่องเซิร์ฟเวอร์', 'server:make-owner');
  PERFORM sys.tell_admins('email.staff_new_owner', jsonb_build_object('who', coalesce(u.display_name, u.email), 'whoEmail', u.email));
  RETURN 'set';
END $$;
COMMENT ON FUNCTION core.set_platform_owner(text, boolean) IS 'ตั้งหรือเปลี่ยนเจ้าของ จากเครื่องเซิร์ฟเวอร์เท่านั้น (0123, deploy/make-owner.sh)';

CREATE FUNCTION core.keep_owner() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_owner boolean; v_bad boolean;
BEGIN
  IF TG_TABLE_NAME = 'platform_staff' THEN
    v_owner := core.is_platform_owner(OLD.user_id);
    v_bad := TG_OP = 'DELETE' OR NEW.user_id <> OLD.user_id OR NEW.role <> 'admin' OR NEW.archived_at IS NOT NULL;
  ELSE
    v_owner := core.is_platform_owner(OLD.id);
    v_bad := TG_OP = 'DELETE' OR NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.email IS DISTINCT FROM OLD.email;
  END IF;
  IF v_owner AND v_bad AND NOT sys.on_server() THEN RAISE EXCEPTION 'owner_protected' USING ERRCODE = 'P0001', HINT = 'owner_protected'; END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
COMMENT ON FUNCTION core.keep_owner() IS 'ถอด ลดสิทธิ์ ปิดบัญชี หรือเปลี่ยนอีเมลของเจ้าของไม่ได้ ยกเว้นจากเครื่องเซิร์ฟเวอร์ (0123)';
CREATE TRIGGER platform_staff_keep_owner BEFORE UPDATE OR DELETE ON core.platform_staff FOR EACH ROW EXECUTE FUNCTION core.keep_owner();
CREATE TRIGGER users_keep_owner BEFORE UPDATE OF email, archived_at OR DELETE ON core.users FOR EACH ROW EXECUTE FUNCTION core.keep_owner();

-- ---------- 2) อนุมัติ ----------
/* เจ้าของเห็นรายการและยอด แล้วขออนุมัติคนเดียว · ต้องเข้าสู่ระบบใหม่หลังจากนี้ด้วย passkey หรือแอป จึงใช้ได้ ครั้งเดียว */
CREATE TABLE pay.approval_asks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE RESTRICT,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 100),
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  session_sha256 text UNIQUE CHECK (session_sha256 ~ '^[0-9a-f]{64}$'),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT approval_asks_used CHECK ((used_at IS NULL) = (session_sha256 IS NULL))
);
COMMENT ON TABLE pay.approval_asks IS 'เจ้าของขออนุมัติเงินออกคนเดียว 1 ครั้ง (0123) · ผูกกับรายการและยอดที่เห็น ใช้ได้ครั้งเดียวภายใน 5 นาที หลังเข้าสู่ระบบใหม่ด้วย passkey หรือแอป · เขียนผ่าน pay.ask_alone และ pay.approve_alone เท่านั้น · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.approval_asks.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.approval_asks.user_id IS 'คนที่ขอ = คนที่ล็อกอินอยู่ ณ ตอนกด';
COMMENT ON COLUMN pay.approval_asks.items IS 'รายการและยอดที่เห็นตอนกด [{ id, amount }] (สตางค์)';
COMMENT ON COLUMN pay.approval_asks.total_amount IS 'ยอดรวม (สตางค์)';
COMMENT ON COLUMN pay.approval_asks.expires_at IS 'ใช้ได้ถึงเมื่อไร';
COMMENT ON COLUMN pay.approval_asks.used_at IS 'ใช้ไปเมื่อ · Null = ยังไม่ได้ใช้';
COMMENT ON COLUMN pay.approval_asks.session_sha256 IS 'แฮชของการเข้าสู่ระบบที่ใช้ยืนยัน · ไม่ซ้ำ: การยืนยันตัว 1 ครั้งใช้กับคำขอเดียว';
COMMENT ON COLUMN pay.approval_asks.archived_at IS 'ยังไม่ใช้ (แถวเงินปิดใช้งานไม่ได้)';
COMMENT ON COLUMN pay.approval_asks.created_by IS 'ผู้สร้าง';
COMMENT ON COLUMN pay.approval_asks.created_at IS 'ขอเมื่อ ตามนาฬิกาฐานข้อมูล';
COMMENT ON COLUMN pay.approval_asks.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.approval_asks.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.approval_asks.row_version IS 'เลขรุ่นของแถว';
CREATE INDEX approval_asks_user_idx ON pay.approval_asks (user_id);
CREATE TRIGGER approval_asks_1_guard BEFORE UPDATE ON pay.approval_asks FOR EACH ROW EXECUTE FUNCTION pay.guard_row('', 'used_at session_sha256', '', '', '', '');
CREATE TRIGGER approval_asks_touch BEFORE UPDATE ON pay.approval_asks FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER approval_asks_kept BEFORE DELETE ON pay.approval_asks FOR EACH ROW EXECUTE FUNCTION pay.never_delete();
CREATE TRIGGER approval_asks_not_emptied BEFORE TRUNCATE ON pay.approval_asks FOR EACH STATEMENT EXECUTE FUNCTION pay.never_delete();
ALTER TABLE pay.approval_asks ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON pay.approval_asks TO chounngang_worker, chounngang_admin;

ALTER TABLE pay.fee_refund_sends DROP CONSTRAINT fee_refund_sends_authorised_via_check, ADD CONSTRAINT fee_refund_sends_authorised_via_check CHECK (authorised_via IN ('cap', 'two_people', 'owner', 'wait'));
COMMENT ON COLUMN pay.fee_refund_sends.authorised_via IS 'ส่งได้เพราะ: cap = อยู่ในเพดานของวัน · owner = เจ้าของคนเดียว (0123) · two_people = admin ที่ไม่ใช่เจ้าของครบ 2 คน · wait = ไม่ใช้แล้ว';
ALTER TABLE pay.fee_refund_approvals ADD COLUMN ask_id uuid REFERENCES pay.approval_asks (id) ON DELETE RESTRICT, ADD COLUMN owner_since timestamptz,
  ADD CONSTRAINT fee_refund_approvals_alone CHECK ((ask_id IS NULL) = (owner_since IS NULL)),
  DROP CONSTRAINT fee_refund_approvals_once, ADD CONSTRAINT fee_refund_approvals_once UNIQUE NULLS NOT DISTINCT (send_id, user_id, admin_since, owner_since);
CREATE INDEX fee_refund_approvals_ask_idx ON pay.fee_refund_approvals (ask_id);
COMMENT ON TABLE pay.fee_refund_approvals IS 'admin 1 คนอนุมัติการคืน 1 รายการ (0120, 0123) · คนเดิมอนุมัติซ้ำไม่ได้ · เขียนผ่าน pay.approve_refund และ pay.approve_alone เท่านั้น แก้และลบไม่ได้ · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.fee_refund_approvals.ask_id IS 'เจ้าของอนุมัติคนเดียวด้วยคำขอไหน (0123) · Null = อนุมัติแบบ 2 คน';
COMMENT ON COLUMN pay.fee_refund_approvals.owner_since IS 'เป็นเจ้าของตั้งแต่เมื่อไรตอนที่อนุมัติคนเดียว (0123) · เปลี่ยนเจ้าของแล้วไม่ตรงกับปัจจุบัน คำอนุมัติเดิมจึงไม่นับ';

-- เหมือน 0122 · เจ้าของที่อนุมัติคนเดียวไม่ต้องรอ 7 วัน
CREATE OR REPLACE FUNCTION pay.approver_is_self() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'approver' USING ERRCODE = '42501'; END IF;
  NEW.created_at := clock_timestamp();
  SELECT p.admin_since INTO NEW.admin_since FROM core.platform_staff p WHERE p.user_id = NEW.user_id AND p.role = 'admin' AND p.archived_at IS NULL FOR SHARE;
  IF NEW.admin_since IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  NEW.owner_since := NULL;
  IF NEW.ask_id IS NOT NULL THEN
    SELECT o.owner_since INTO NEW.owner_since FROM core.owner_now() o WHERE o.user_id = NEW.user_id;
    IF NEW.owner_since IS NULL THEN RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001', HINT = 'not_owner'; END IF;
  ELSIF NEW.created_at < NEW.admin_since + interval '7 days' THEN RAISE EXCEPTION 'approver_too_new' USING ERRCODE = 'P0001', HINT = 'approver_too_new';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION pay.approver_is_self() IS 'อนุมัติแทนคนอื่นไม่ได้ เวลาเป็นของฐานข้อมูล · admin ต้องเป็นมาครบ 7 วัน เจ้าของไม่ต้องรอ (0120, 0122, 0123)';

/* คำอนุมัติของการคืนนี้ยังนับได้ไหม: เจ้าของคนปัจจุบันอนุมัติคนเดียว หรือ admin ที่ไม่ใช่เจ้าของครบ 2 คน ที่ยังเป็นต่อเนื่องมาตั้งแต่ตอนอนุมัติ → owner · two_people · Null = ยังไม่ครบ
   รายการแทนดูคำอนุมัติของรายการที่แทน */
CREATE FUNCTION pay.approved_by(p_send uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH RECURSIVE chain AS (SELECT p_send AS id UNION SELECT x.retry_of FROM chain JOIN pay.fee_refund_sends x ON x.id = chain.id WHERE x.retry_of IS NOT NULL),
  good AS (SELECT a.user_id, a.owner_since FROM chain JOIN pay.fee_refund_approvals a ON a.send_id = chain.id JOIN core.platform_staff p ON p.user_id = a.user_id AND p.role = 'admin' AND p.archived_at IS NULL AND p.admin_since = a.admin_since)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM good g JOIN core.owner_now() o ON o.user_id = g.user_id AND o.owner_since = g.owner_since) THEN 'owner'
              WHEN (SELECT count(DISTINCT g.user_id) FROM good g WHERE g.owner_since IS NULL AND NOT core.is_platform_owner(g.user_id)) >= 2 THEN 'two_people' END $$;
COMMENT ON FUNCTION pay.approved_by(uuid) IS 'คำอนุมัติที่นับได้ตอนนี้ครบแบบไหน (0123)';
CREATE OR REPLACE FUNCTION pay.still_approved(p_send uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT pay.approved_by(p_send) IS NOT NULL $$;
COMMENT ON FUNCTION pay.still_approved(uuid) IS 'คำอนุมัติของการคืนนี้ยังนับได้ไหม (0122, 0123)';

/* ของที่อนุมัติแล้ว: ส่งได้ และลงประวัติ */
CREATE FUNCTION pay.approval_done(p_send uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s pay.fee_refund_sends; v_via text := pay.approved_by(p_send);
BEGIN
  IF v_via IS NOT NULL THEN UPDATE pay.fee_refund_sends SET status = 'ready', authorised_via = v_via, authorised_at = clock_timestamp(), lease_until = NULL WHERE id = p_send; END IF;
  SELECT * INTO s FROM pay.fee_refund_sends WHERE id = p_send;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  VALUES (app.user_id(), 'payment.refund_approved', 'pay.fee_refund_sends', p_send::text, 'risky', jsonb_build_object('amount', s.amount, 'status', s.status, 'alone', v_via IS NOT DISTINCT FROM 'owner', 'booking', (SELECT ref_no FROM booking.bookings WHERE id = s.booking_id)), p_reason, 'api:admin');
  RETURN s.status;
END $$;
COMMENT ON FUNCTION pay.approval_done(uuid, text) IS 'อนุมัติครบแล้วส่งได้ และลงประวัติ (0123)';

/* admin ที่ไม่ใช่เจ้าของอนุมัติการคืน 1 รายการ → ready เมื่อครบ 2 คน · needs_approval เมื่อยังไม่ครบ · เจ้าของใช้ pay.approve_alone */
CREATE FUNCTION pay.approve_refund(p_send uuid, p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_status text;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF core.is_platform_owner(app.user_id()) THEN RAISE EXCEPTION 'owner_needs_proof' USING ERRCODE = 'P0001', HINT = 'owner_needs_proof'; END IF;
  SELECT status INTO v_status FROM pay.fee_refund_sends WHERE id = p_send FOR UPDATE;
  IF v_status IS DISTINCT FROM 'needs_approval' THEN RAISE EXCEPTION 'not_waiting' USING ERRCODE = 'P0001', HINT = 'not_waiting'; END IF;
  INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id()) ON CONFLICT (send_id, user_id, admin_since, owner_since) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'already_approved' USING ERRCODE = 'P0001', HINT = 'already_approved'; END IF;
  RETURN pay.approval_done(p_send, p_reason);
END $$;
COMMENT ON FUNCTION pay.approve_refund(uuid, text) IS 'admin ที่ล็อกอินอยู่อนุมัติการคืน 1 รายการ ครบ 2 คนจึงส่งได้ (0120, 0122, 0123)';
CREATE OR REPLACE FUNCTION pay.approve_refund(p_send uuid) RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT pay.approve_refund(p_send, 'อนุมัติการคืนเงิน') $$;
COMMENT ON FUNCTION pay.approve_refund(uuid) IS 'เหมือน pay.approve_refund(uuid, text) โดยไม่ใส่เหตุผลเอง (0120, 0123)';

/* เจ้าของขออนุมัติคนเดียว กับรายการและยอดที่เห็นอยู่ [{ id, amount }] · ยังไม่อนุมัติอะไร: ยืนยันตัวใหม่แล้วเรียก pay.approve_alone */
CREATE FUNCTION pay.ask_alone(p_items jsonb) RETURNS TABLE (id uuid, expires_at timestamptz, total_amount bigint, items int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_n int; v_good int; v_total bigint;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.owner_now() o WHERE o.user_id = app.user_id()) THEN RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001', HINT = 'not_owner'; END IF;
  IF EXISTS (SELECT 1 FROM core.owner_now() o WHERE o.owner_since > clock_timestamp()) THEN RAISE EXCEPTION 'owner_waits' USING ERRCODE = 'P0001', HINT = 'owner_waits'; END IF;
  SELECT count(*), count(DISTINCT s.id), sum(s.amount) INTO v_n, v_good, v_total FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint) LEFT JOIN pay.fee_refund_sends s ON s.id = x.id AND s.amount = x.amount AND s.status = 'needs_approval' AND s.stop_reason IS NULL;
  IF v_n = 0 OR v_n <> v_good THEN RAISE EXCEPTION 'items_changed' USING ERRCODE = 'P0001', HINT = 'items_changed'; END IF;
  RETURN QUERY INSERT INTO pay.approval_asks AS a (items, total_amount, expires_at) SELECT jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount) ORDER BY x.id), v_total, clock_timestamp() + interval '5 minutes' FROM jsonb_to_recordset(p_items) AS x (id uuid, amount bigint)
    RETURNING a.id, a.expires_at, a.total_amount, v_n;
END $$;
COMMENT ON FUNCTION pay.ask_alone(jsonb) IS 'เจ้าของขออนุมัติคนเดียว ผูกกับรายการและยอดที่เห็น (0123)';

/* เจ้าของอนุมัติทุกรายการของคำขอนั้น หลังเข้าสู่ระบบใหม่ด้วย passkey หรือแอป → กี่รายการ · p_token = การเข้าสู่ระบบที่เรียกอยู่ตอนนี้
     owner_waits             วิธีเข้าของเจ้าของเพิ่งถูกล้าง ยังอนุมัติคนเดียวไม่ได้ · ใช้ admin อื่น 2 คนได้
     ask_over                ไม่ใช่คำขอของคนนี้ ใช้ไปแล้ว หรือเกิน 5 นาที
     fresh_sign_in_required  ไม่ได้เข้าสู่ระบบใหม่หลังจากขอ หรือไม่ใช่ passkey หรือแอป หรือใช้การยืนยันนี้ไปแล้ว
     items_changed           มีรายการที่ยอดหรือสถานะไม่เหมือนตอนที่ขอ ไม่อนุมัติเลยสักรายการ */
CREATE FUNCTION pay.approve_alone(p_ask uuid, p_token text, p_reason text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k pay.approval_asks; o record; x record; n int := 0; v_refs text[] := '{}';
BEGIN
  IF session_user <> 'chounngang_admin' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM core.owner_now() w WHERE w.user_id = app.user_id();
  IF o.user_id IS NULL THEN RAISE EXCEPTION 'not_owner' USING ERRCODE = 'P0001', HINT = 'not_owner'; END IF;
  IF o.owner_since > clock_timestamp() THEN RAISE EXCEPTION 'owner_waits' USING ERRCODE = 'P0001', HINT = 'owner_waits'; END IF;
  SELECT * INTO k FROM pay.approval_asks WHERE id = p_ask AND user_id = o.user_id FOR UPDATE;
  IF k.id IS NULL OR k.used_at IS NOT NULL OR k.expires_at <= clock_timestamp() OR k.created_at < o.owner_since THEN RAISE EXCEPTION 'ask_over' USING ERRCODE = 'P0001', HINT = 'ask_over'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.session s WHERE s.token = p_token AND s."userId" = o.user_id::text AND s."createdAt" > k.created_at AND s."expiresAt" > clock_timestamp() AND s."signInApp" IS DISTINCT FROM 'partner'
       AND (s."signInMethod" IN ('passkey', 'totp') OR (o.dev_sign_in AND s."signInMethod" = 'dev')))
     OR EXISTS (SELECT 1 FROM pay.approval_asks a WHERE a.session_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')) THEN RAISE EXCEPTION 'fresh_sign_in_required' USING ERRCODE = 'P0001', HINT = 'fresh_sign_in_required'; END IF;
  UPDATE pay.approval_asks SET used_at = clock_timestamp(), session_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') WHERE id = k.id;
  FOR x IN SELECT i.id, i.amount FROM jsonb_to_recordset(k.items) AS i (id uuid, amount bigint) ORDER BY i.id LOOP
    PERFORM 1 FROM pay.fee_charges WHERE id = (SELECT fee_charge_id FROM pay.fee_refund_sends WHERE id = x.id) FOR UPDATE;
    PERFORM 1 FROM pay.fee_refund_sends s WHERE s.id = x.id AND s.amount = x.amount AND s.status = 'needs_approval' AND s.stop_reason IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'items_changed' USING ERRCODE = 'P0001', HINT = 'items_changed'; END IF;
    INSERT INTO pay.fee_refund_approvals (send_id, user_id, ask_id) VALUES (x.id, o.user_id, k.id) ON CONFLICT (send_id, user_id, admin_since, owner_since) DO NOTHING;
    IF pay.approval_done(x.id, p_reason) <> 'ready' THEN RAISE EXCEPTION 'items_changed' USING ERRCODE = 'P0001', HINT = 'items_changed'; END IF;
    v_refs := v_refs || (SELECT b.ref_no FROM pay.fee_refund_sends s JOIN booking.bookings b ON b.id = s.booking_id WHERE s.id = x.id); n := n + 1;
  END LOOP;
  PERFORM sys.tell_admins('email.staff_approved_alone', jsonb_build_object('by', sys.who(), 'items', n, 'total', k.total_amount, 'refs', to_jsonb(v_refs[1:20]), 'at', clock_timestamp(), 'note', p_reason));
  RETURN n;
END $$;
COMMENT ON FUNCTION pay.approve_alone(uuid, text, text) IS 'เจ้าของอนุมัติคนเดียวหลังยืนยันตัวใหม่ ใช้คำขอได้ครั้งเดียว (0123)';

-- ที่อนุมัติแล้วแต่ยังไม่ได้ส่ง ถามใหม่ก่อนส่งว่าคำอนุมัติยังนับได้ ทั้งแบบเจ้าของและแบบ 2 คน (pay.begin_refund ของ 0122 ที่เหลือเหมือนเดิม)
DO $do$
DECLARE
  d text := pg_get_functiondef('pay.begin_refund(uuid)'::regprocedure); o text := d;
BEGIN
  d := replace(d, $a$s.authorised_via = 'two_people'$a$, $a$s.authorised_via <> 'cap'$a$); d := replace(d, $a$o.authorised_via = 'two_people'$a$, $a$o.authorised_via <> 'cap'$a$);
  IF length(d) = length(o) OR position('two_people' IN d) > 0 THEN RAISE EXCEPTION 'pay.begin_refund is not the one of 0122'; END IF;
  EXECUTE d;
END $do$;

-- ---------- 3) ค่าตั้งของเงิน ----------
CREATE FUNCTION sys.money_value_ok(p_key text, p_value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_key IN ('money.collect_on', 'money.send_on') THEN jsonb_typeof(p_value) = 'boolean'
              WHEN p_key = 'money.refund_day_cap' THEN jsonb_typeof(p_value) = 'number' AND p_value #>> '{}' ~ '^(0|[1-9][0-9]{0,7})$'
              WHEN p_key = 'money.late_minutes' THEN jsonb_typeof(p_value) = 'number' AND p_value #>> '{}' ~ '^(0|[1-9][0-9]{0,3})$'
              WHEN p_key = 'money.refund_days' THEN jsonb_typeof(p_value) = 'number' AND p_value #>> '{}' ~ '^[1-9][0-9]{0,2}$'
              ELSE true END $$;
COMMENT ON FUNCTION sys.money_value_ok(text, jsonb) IS 'ค่าของเงินอยู่ในรูปที่ใช้ได้ (0123)';
ALTER TABLE sys.settings ADD COLUMN next_value jsonb, ADD COLUMN next_at timestamptz, ADD COLUMN next_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  DROP CONSTRAINT settings_money, ADD CONSTRAINT settings_money CHECK (sys.money_value_ok(key, value) AND (next_value IS NULL OR sys.money_value_ok(key, next_value))),
  ADD CONSTRAINT settings_next CHECK ((next_value IS NULL) = (next_at IS NULL) AND (next_by IS NULL OR next_at IS NOT NULL));
COMMENT ON COLUMN sys.settings.value IS 'ค่าที่ใช้อยู่ (ตัวเลข true/false หรือข้อความ ตาม value_type) · มี next_at ที่ถึงเวลาแล้ว = ใช้ next_value แทน จึงให้อ่านผ่าน sys.setting_now';
COMMENT ON COLUMN sys.settings.next_value IS 'ค่าที่รอมีผล (0123) · เฉพาะการเพิ่ม money.refund_day_cap, money.refund_days, money.late_minutes · Null = ไม่มี';
COMMENT ON COLUMN sys.settings.next_at IS 'ค่าที่รอมีผลเมื่อไร ฐานข้อมูลตั้งเอง 24 ชั่วโมงหลังแก้ (0123)';
COMMENT ON COLUMN sys.settings.next_by IS 'ใครตั้งค่าที่รอ · Null = คำสั่งบนเครื่องเซิร์ฟเวอร์ หรือไม่มีค่าที่รอ (0123)';

/* ค่าที่มีผลแล้วของแถวนี้ และของรหัสนี้ · ทุกที่ที่ใช้ค่าของเงินอ่านผ่านนี่ */
CREATE FUNCTION sys.in_force(s sys.settings) RETURNS jsonb LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$ SELECT CASE WHEN s.next_at <= clock_timestamp() THEN s.next_value ELSE s.value END $$;
COMMENT ON FUNCTION sys.in_force(sys.settings) IS 'ค่าที่มีผลแล้วของแถวค่าตั้ง (0123)';
CREATE FUNCTION sys.setting_now(p_key text) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT sys.in_force(s) FROM sys.settings s WHERE s.key = p_key AND s.archived_at IS NULL $$;
COMMENT ON FUNCTION sys.setting_now(text) IS 'ค่าที่มีผลแล้ว (0123)';

/* แก้ค่าของเงิน: admin เท่านั้น support ได้แค่ปิดปุ่ม · เพิ่ม 3 ค่าที่ทำให้เงินออกหรือเข้าง่ายขึ้น = รอ 24 ชั่วโมง ไม่ว่าเขียนมาทางไหน · ลดหรือเท่าเดิม = มีผลทันทีและยกเลิกค่าที่รอ */
CREATE FUNCTION sys.money_setting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_now jsonb := sys.in_force(OLD); v_role text;
BEGIN
  IF sys.on_server() THEN
    IF NEW.next_at IS NOT DISTINCT FROM OLD.next_at THEN NEW.next_value := NULL; NEW.next_at := NULL; NEW.next_by := NULL; END IF;
    RETURN NEW;
  END IF;
  SELECT p.role INTO v_role FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.archived_at IS NULL;
  IF v_role IS DISTINCT FROM 'admin' AND NOT (v_role IS NOT DISTINCT FROM 'support' AND OLD.key IN ('money.collect_on', 'money.send_on') AND NEW.value = 'false'::jsonb) THEN RAISE EXCEPTION 'admin_only' USING ERRCODE = 'P0001', HINT = 'admin_only'; END IF;
  IF OLD.key IN ('money.refund_day_cap', 'money.refund_days', 'money.late_minutes') AND sys.money_value_ok(OLD.key, NEW.value) AND (NEW.value #>> '{}')::numeric > (v_now #>> '{}')::numeric THEN
    NEW.next_value := NEW.value; NEW.next_at := clock_timestamp() + interval '24 hours'; NEW.next_by := app.user_id(); NEW.value := v_now;
  ELSE
    NEW.next_value := NULL; NEW.next_at := NULL; NEW.next_by := NULL;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION sys.money_setting() IS 'แก้ค่าของเงิน: ใครแก้ได้ และการเพิ่มมีผลหลัง 24 ชั่วโมง (0123)';
CREATE TRIGGER settings_1_money BEFORE UPDATE OF value ON sys.settings FOR EACH ROW WHEN (OLD.key LIKE 'money.%') EXECUTE FUNCTION sys.money_setting();

/* แก้ค่าของเงินแล้ว admin ทุกคนได้อีเมล ในธุรกรรมเดียวกัน ไม่ว่าเขียนมาทางไหน */
CREATE FUNCTION sys.money_setting_told() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_was jsonb := sys.in_force(OLD); v_now jsonb := sys.in_force(NEW); v_waited boolean := OLD.next_at > clock_timestamp(); v_what text;
BEGIN
  v_what := CASE WHEN v_now <> v_was THEN 'now' WHEN NEW.next_at IS NOT NULL AND NEW.next_at IS DISTINCT FROM OLD.next_at THEN 'waits' WHEN v_waited AND NEW.next_at IS NULL THEN 'dropped' END;
  IF v_what IS NOT NULL THEN
    PERFORM sys.tell_admins('email.staff_money_setting', jsonb_build_object('key', NEW.key, 'name', NEW.name_th, 'what', v_what, 'was', v_was, 'value', CASE v_what WHEN 'now' THEN v_now WHEN 'waits' THEN NEW.next_value ELSE OLD.next_value END,
      'at', NEW.next_at, 'dropped', CASE WHEN v_waited AND v_what <> 'dropped' THEN OLD.next_value END, 'by', sys.who()));
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION sys.money_setting_told() IS 'แก้ค่าของเงินแล้วบอก admin ทุกคน (0123)';
CREATE TRIGGER settings_money_told AFTER UPDATE ON sys.settings FOR EACH ROW WHEN (OLD.key LIKE 'money.%') EXECUTE FUNCTION sys.money_setting_told();

/* admin คนไหนก็ยกเลิกค่าที่รออยู่ได้ → ค่าที่ยกเลิก · Null = ไม่มีค่าที่รอ */
CREATE FUNCTION sys.drop_next_setting(p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s sys.settings;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM sys.settings WHERE key = p_key AND archived_at IS NULL FOR UPDATE;
  IF s.next_at IS NULL OR s.next_at <= clock_timestamp() THEN RETURN NULL; END IF;
  UPDATE sys.settings SET next_value = NULL, next_at = NULL, next_by = NULL WHERE key = p_key;
  RETURN s.next_value;
END $$;
COMMENT ON FUNCTION sys.drop_next_setting(text) IS 'ยกเลิกค่าที่รอมีผล (0123)';

-- 3 ที่ที่ใช้ค่าเหล่านี้ อ่านค่าที่มีผลแล้วเท่านั้น
CREATE OR REPLACE FUNCTION pay.too_old(p_paid timestamptz) RETURNS boolean LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $$
  SELECT pay.today() - (p_paid AT TIME ZONE 'Asia/Bangkok')::date > coalesce((sys.setting_now('money.refund_days') #>> '{}')::int, 60) $$;
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('pay.reserve_refund(uuid)', $a$SELECT (value #>> '{}')::bigint INTO v_cap FROM sys.settings WHERE key = 'money.refund_day_cap' AND archived_at IS NULL FOR SHARE;$a$,
      $a$SELECT (sys.in_force(s2) #>> '{}')::bigint INTO v_cap FROM sys.settings s2 WHERE s2.key = 'money.refund_day_cap' AND s2.archived_at IS NULL FOR SHARE;$a$),
    ('booking.confirm_late(uuid, bigint, text, text, timestamptz)', $a$SELECT (value #>> '{}')::int INTO v_late FROM sys.settings WHERE key = 'money.late_minutes' AND archived_at IS NULL;$a$,
      $a$v_late := (sys.setting_now('money.late_minutes') #>> '{}')::int;$a$)) AS x (name, was, now) LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF n = d THEN RAISE EXCEPTION '% does not read its setting as expected', f.name; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

-- ---------- ใครเรียกอะไรได้ ----------
REVOKE ALL ON FUNCTION sys.on_server(), sys.tell_admins(text, jsonb), sys.who(), core.owner_now(), core.is_platform_owner(uuid), core.set_platform_owner(text, boolean), core.keep_owner(), pay.approved_by(uuid), pay.approval_done(uuid, text), pay.approve_refund(uuid, text),
  pay.ask_alone(jsonb), pay.approve_alone(uuid, text, text), sys.money_value_ok(text, jsonb), sys.in_force(sys.settings), sys.setting_now(text), sys.money_setting(), sys.money_setting_told(), sys.drop_next_setting(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.owner_now(), core.is_platform_owner(uuid), pay.approved_by(uuid) TO chounngang_admin, chounngang_worker;
GRANT EXECUTE ON FUNCTION pay.approve_refund(uuid, text), pay.ask_alone(jsonb), pay.approve_alone(uuid, text, text), sys.drop_next_setting(text) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION sys.money_value_ok(text, jsonb) TO chounngang_admin;
REVOKE INSERT, UPDATE ON sys.settings FROM chounngang_worker;   -- ไม่มีงานเบื้องหลังไหนเขียนค่าตั้ง และเขียนได้ = ข้าม 24 ชั่วโมงได้

COMMIT;
