-- 0146 วิธีเข้าของเจ้าของและ admin กับการอนุมัติเงินออก (KickRent สเปกข้อ 3.15 "วิธีเข้าของเจ้าของ")
--   1) core.newest_ways: วิธีเข้าใหม่สุดของแต่ละบัญชีเพิ่มเมื่อไร ฐานข้อมูลจดเอง ไม่ขึ้นกับว่าเพิ่มจากหน้าไหน · นับเมื่อ passkey ลงทะเบียนสำเร็จ และเมื่อแอปใช้ได้จริงหรือรหัสลับเปลี่ยน
--      การใช้รหัสสำรอง เลขจากแอป ชื่อหรือตัวนับของ passkey ไม่ใช่วิธีเข้าใหม่
--   2) เจ้าของอนุมัติคนเดียวได้เมื่อวิธีเข้าใหม่สุดมีอายุครบ 24 ชั่วโมง ไม่ว่าเพิ่มก่อนหรือหลังเป็นเจ้าของ ตรวจตอนขอและตอนอนุมัติ · คำอนุมัติที่ให้ไว้แล้วยังนับ (ต่างจากตอนถูกล้างใน 0132 ซึ่งเหมือนเดิม)
--      admin อื่นใช้กติกาเดียวกัน: นับเป็น 1 ใน 2 คนได้เมื่อวิธีเข้าใหม่สุดครบ 24 ชั่วโมง เพิ่มจากการเป็น admin มาครบ 7 วัน (approver_waits) · ยังไม่ครบก็สั่งคืนเงินได้ แต่ไม่นับเป็นคนแรก
--   3) การเข้าด้วยรหัสสำรองของแอป (auth.session."signInMethod" = backup_code) ใช้อนุมัติเงินออกไม่ได้ และไม่ทำให้คนสั่งนับเป็นคนอนุมัติคนแรก
--   4) วิธีเข้าของบัญชี admin ไหน (รวมเจ้าของ) เพิ่มหรือถูกลบ มีคนเข้าด้วยรหัสสำรอง หรือสร้างรหัสสำรองชุดใหม่ admin ทุกคนได้อีเมลในธุรกรรมเดียวกัน · การล้างทั้งหมดมีอีเมลของตัวเองอยู่แล้ว (0130)
--   ลำดับการล็อก: 0126 · แถวใน auth ก่อน แล้ว core.newest_ways แล้วอีเมล

BEGIN;

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE core.users, auth.passkey, auth."twoFactor", auth.session IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
CREATE TABLE core.newest_ways (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL UNIQUE REFERENCES core.users (id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE core.newest_ways IS 'passkey หรือแอปยืนยันที่ใหม่ที่สุดของบัญชีเพิ่มเมื่อไร (0146) · ฐานข้อมูลเขียนเองจาก auth.passkey และ auth."twoFactor" · ลบวิธีเข้าแล้วเวลานี้ไม่ย้อนกลับ · ไม่มีแถว = ไม่เคยมีวิธีเข้า';
COMMENT ON COLUMN core.newest_ways.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN core.newest_ways.user_id IS 'บัญชีไหน';
COMMENT ON COLUMN core.newest_ways.added_at IS 'เพิ่มเมื่อ ตามนาฬิกาฐานข้อมูล · บัญชีที่มีแอปอยู่ก่อน 0146 นับจากวันที่รัน 0146 เพราะไม่มีเวลาที่ตั้งเก็บไว้';
COMMENT ON COLUMN core.newest_ways.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN core.newest_ways.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN core.newest_ways.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN core.newest_ways.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN core.newest_ways.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN core.newest_ways.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER newest_ways_touch BEFORE UPDATE ON core.newest_ways FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.newest_ways ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON core.newest_ways TO chounngang_admin, chounngang_worker;

/* ที่มีอยู่ก่อน: passkey ใช้เวลาที่ลงทะเบียน (ไม่มีหรืออยู่ในอนาคต = ตอนนี้) · แอปไม่มีเวลาเก็บไว้ = ตอนนี้ จึงไม่ทำให้อนุมัติได้เร็วขึ้น */
INSERT INTO core.newest_ways (user_id, added_at)
SELECT u.id, max(w.at) FROM (SELECT k."userId" AS who, least(coalesce(k."createdAt", clock_timestamp()), clock_timestamp()) AS at FROM auth.passkey k
    UNION ALL SELECT t."userId", clock_timestamp() FROM auth."twoFactor" t WHERE t.verified IS NOT FALSE) w JOIN core.users u ON u.id::text = w.who GROUP BY u.id;

/* แจ้ง admin ทุกคนเรื่องวิธีเข้าของบัญชี admin (รวมเจ้าของ) · ไม่ใช่ admin กำลังล้างทั้งหมด (0130 แจ้งแล้ว) หรือยังตั้งครั้งแรกไม่เสร็จ (0130 แจ้งเมื่อเสร็จ) = ไม่ส่ง */
CREATE FUNCTION core.tell_admin_way(p_user text, p_what text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  u core.users; v_from timestamptz;
BEGIN
  SELECT x.* INTO u FROM core.platform_staff p JOIN core.users x ON x.id = p.user_id WHERE p.user_id::text = p_user AND p.role = 'admin' AND p.archived_at IS NULL AND (p.sign_in_ready_at IS NOT NULL OR p_what = 'backup_code');
  IF u.id IS NULL OR current_setting('app.ways_cleared', true) IS NOT DISTINCT FROM p_user THEN RETURN; END IF;
  v_from := core.approves_from(u.id);
  PERFORM sys.tell_admins('email.staff_admin_way', jsonb_build_object('what', p_what, 'role', CASE WHEN core.is_platform_owner(u.id) THEN 'owner' ELSE 'admin' END, 'who', coalesce(u.display_name, u.email), 'at', clock_timestamp(), 'from', CASE WHEN v_from > clock_timestamp() THEN v_from END));
END $$;

CREATE FUNCTION core.way_added(p_user text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO core.newest_ways (user_id, added_at) SELECT u.id, clock_timestamp() FROM core.users u WHERE u.id::text = p_user
  ON CONFLICT (user_id) DO UPDATE SET added_at = greatest(core.newest_ways.added_at, EXCLUDED.added_at) $$;
CREATE FUNCTION auth.way_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'passkey' THEN
    IF TG_OP = 'INSERT' THEN PERFORM core.way_added(NEW."userId"); PERFORM core.tell_admin_way(NEW."userId", 'passkey_added'); ELSE PERFORM core.tell_admin_way(OLD."userId", 'passkey_removed'); END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.verified IS NOT FALSE THEN PERFORM core.tell_admin_way(OLD."userId", 'app_removed'); END IF;
  ELSIF NEW.verified IS NOT FALSE THEN
    IF TG_OP = 'UPDATE' AND OLD.verified IS NOT FALSE AND OLD.secret IS NOT DISTINCT FROM NEW.secret AND OLD."userId" = NEW."userId" THEN RETURN NULL; END IF;   -- รหัสสำรอง เลขที่ใช้แล้ว หรือการล็อก ไม่ใช่แอปใหม่
    PERFORM core.way_added(NEW."userId"); PERFORM core.tell_admin_way(NEW."userId", 'app_added');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER passkey_way_changed AFTER INSERT OR DELETE ON auth.passkey FOR EACH ROW EXECUTE FUNCTION auth.way_changed();
/* กุญแจของ passkey ที่มีอยู่ถูกแทน หรือย้ายไปบัญชีอื่น = วิธีเข้าใหม่ */
CREATE FUNCTION auth.passkey_replaced() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$ BEGIN PERFORM core.way_added(NEW."userId"); PERFORM core.tell_admin_way(NEW."userId", 'passkey_added'); RETURN NULL; END $$;
CREATE TRIGGER passkey_replaced AFTER UPDATE ON auth.passkey FOR EACH ROW WHEN ((OLD."publicKey", OLD."credentialID", OLD."userId") IS DISTINCT FROM (NEW."publicKey", NEW."credentialID", NEW."userId")) EXECUTE FUNCTION auth.passkey_replaced();
CREATE TRIGGER two_factor_way_changed AFTER INSERT OR UPDATE OR DELETE ON auth."twoFactor" FOR EACH ROW EXECUTE FUNCTION auth.way_changed();

-- ---------- 2) ----------
/* วิธีเข้าใหม่สุดของบัญชีนี้ครบ 24 ชั่วโมงเมื่อไร · Null = ไม่เคยมีวิธีเข้า */
CREATE FUNCTION core.way_from(p_user uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT n.added_at + interval '24 hours' FROM core.newest_ways n WHERE n.user_id = p_user $$;
COMMENT ON FUNCTION core.way_from(uuid) IS 'วิธีเข้าใหม่สุดของบัญชีครบ 24 ชั่วโมงเมื่อไร (0146)';
/* เจ้าของคนนี้อนุมัติคนเดียวได้ตั้งแต่เมื่อไร = ช้ากว่าระหว่าง ถูกล้างวิธีเข้า (0132) กับ วิธีเข้าใหม่สุดครบ 24 ชั่วโมง */
CREATE FUNCTION core.owner_alone_from(p_user uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT greatest(o.owner_since, core.way_from(o.user_id)) FROM core.platform_owner o WHERE o.user_id = p_user $$;
COMMENT ON FUNCTION core.owner_alone_from(uuid) IS 'เจ้าของอนุมัติเงินออกคนเดียวได้ตั้งแต่เมื่อไร (0146)';
/* admin คนนี้อนุมัติได้ตั้งแต่เมื่อไร: เจ้าของ = คนเดียว · admin อื่น = นับเป็น 1 ใน 2 คน เป็น admin มาครบ 7 วันและวิธีเข้าใหม่สุดครบ 24 ชั่วโมง · ใช้บอกคน ตัวที่ตัดสินคือ pay.approver_is_self กับ pay.approve_alone */
CREATE FUNCTION core.approves_from(p_user uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN core.is_platform_owner(p_user) THEN core.owner_alone_from(p_user) ELSE (SELECT greatest(p.admin_since + interval '7 days', core.way_from(p_user)) FROM core.platform_staff p WHERE p.user_id = p_user AND p.role = 'admin' AND p.archived_at IS NULL) END $$;
COMMENT ON FUNCTION core.approves_from(uuid) IS 'บัญชี admin นี้อนุมัติเงินออกได้ตั้งแต่เมื่อไร (0146)';
/* เหมือน 0132 · บอก trigger ข้างบนว่ากำลังล้างทั้งหมด */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'auth.clear_staff_ways(uuid)', $a$DELETE FROM auth.passkey WHERE "userId" = p_user::text;$a$, $a$PERFORM set_config('app.ways_cleared', p_user::text, true);
  DELETE FROM auth.passkey WHERE "userId" = p_user::text;$a$),
    (2, 'auth.clear_staff_ways(uuid)', $a$DELETE FROM auth.verification$a$, $a$PERFORM set_config('app.ways_cleared', '', true);
  DELETE FROM auth.verification$a$),
    (3, 'pay.ask_alone(jsonb)', $a$IF EXISTS (SELECT 1 FROM core.owner_now() o WHERE o.owner_since > clock_timestamp()) THEN$a$, $a$IF core.owner_alone_from(app.user_id()) > clock_timestamp() THEN$a$),
    (4, 'pay.approve_alone(uuid, text, text)', $a$IF o.owner_since > clock_timestamp() THEN$a$, $a$IF core.owner_alone_from(o.user_id) > clock_timestamp() THEN$a$),
    /* 3) คนที่เข้าด้วยรหัสสำรองสั่งได้ แต่ไม่นับเป็นคนอนุมัติ */
    (5, 'pay.queue_for_people(uuid, text)', $a$IF NOT core.is_platform_owner(app.user_id()) AND EXISTS$a$, $a$IF NOT core.is_platform_owner(app.user_id()) AND NOT pay.by_backup_code() AND EXISTS$a$),
    (6, 'pay.approver_is_self()', $a$NEW.created_at := clock_timestamp();$a$, $a$IF pay.by_backup_code() THEN RAISE EXCEPTION 'proof_sign_in_required' USING ERRCODE = 'P0001', HINT = 'proof_sign_in_required'; END IF;
  NEW.created_at := clock_timestamp();$a$),
    (7, 'pay.approver_is_self()', $a$HINT = 'approver_too_new';$a$, $a$HINT = 'approver_too_new';
  ELSIF core.way_from(NEW.user_id) > NEW.created_at THEN RAISE EXCEPTION 'approver_waits' USING ERRCODE = 'P0001', HINT = 'approver_waits';$a$),
    /* วิธีเข้าใหม่สุดยังไม่ครบ 24 ชั่วโมง: สั่งได้ แต่ไม่นับ */
    (8, 'pay.queue_for_people(uuid, text)', $a$    INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id());$a$, $a$    BEGIN
      INSERT INTO pay.fee_refund_approvals (send_id, user_id) VALUES (p_send, app.user_id());
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'approver_waits' THEN RAISE; END IF;
      RETURN;
    END;$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;
/* การเข้าสู่ระบบที่เรียกอยู่ตอนนี้ใช้รหัสสำรอง (หลังบ้านบอกมาทุกคำขอ server/admin/app.js) */
CREATE FUNCTION pay.by_backup_code() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT coalesce(current_setting('app.sign_in', true), '') = 'backup_code' $$;
COMMENT ON FUNCTION pay.by_backup_code() IS 'เข้าหลังบ้านด้วยรหัสสำรองของแอป จึงอนุมัติเงินออกไม่ได้ (0146)';

-- ---------- 4) ----------
CREATE FUNCTION auth.backup_code_used() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id::text = NEW."userId" AND p.archived_at IS NULL) THEN
    INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES (NEW."userId"::uuid, 'staff.backup_code', 'core.platform_staff', NEW."userId", 'risky', jsonb_build_object('signInMethod', NEW."signInMethod"), 'เข้าสู่ระบบด้วยรหัสสำรองของแอปยืนยัน', 'api:auth');
    PERFORM core.tell_admin_way(NEW."userId", 'backup_code');
  END IF;
  RETURN NULL;
END $$;
/* สร้างรหัสสำรองชุดใหม่: ลงประวัติและแจ้ง admin ทุกคน เรียกในธุรกรรมเดียวกับที่บันทึกชุดใหม่ (server/better-auth.js) บันทึกไม่ได้ = ไม่ออกรหัส · ไม่ใช่วิธีเข้าใหม่ เวลารอไม่เริ่ม
   ไม่ทำเป็น trigger เพราะการใช้รหัสสำรอง 1 ตัวแก้คอลัมน์เดียวกัน */
CREATE FUNCTION core.staff_codes_made(p_user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = p_user AND p.archived_at IS NULL) THEN RETURN; END IF;
  INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, reason, program_name) VALUES (p_user, 'staff.backup_codes_made', 'core.platform_staff', p_user::text, 'risky', 'สร้างรหัสสำรองของแอปยืนยันชุดใหม่', 'api:auth');
  PERFORM core.tell_admin_way(p_user::text, 'codes_made');
END $$;
COMMENT ON FUNCTION core.staff_codes_made(uuid) IS 'ทีมงานสร้างรหัสสำรองของแอปชุดใหม่: ประวัติและอีเมลถึง admin ทุกคน (0146)';
CREATE TRIGGER session_backup_code AFTER INSERT ON auth.session FOR EACH ROW WHEN (NEW."signInMethod" = 'backup_code') EXECUTE FUNCTION auth.backup_code_used();
COMMENT ON COLUMN auth.session."signInMethod" IS 'passkey, email, phone, totp (รหัสแล้วตามด้วยเลขจากแอป), backup_code (รหัสแล้วตามด้วยรหัสสำรองของแอป 0146), google, line, dev · หลังบ้านรับ passkey, totp และ backup_code · อนุมัติเงินออกรับ passkey และ totp';

REVOKE ALL ON FUNCTION core.staff_codes_made(uuid), core.tell_admin_way(text, text), core.way_added(text), auth.way_changed(), auth.passkey_replaced(), core.way_from(uuid), core.owner_alone_from(uuid), core.approves_from(uuid), pay.by_backup_code(), auth.backup_code_used() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.staff_codes_made(uuid) TO chounngang_worker;
GRANT EXECUTE ON FUNCTION core.approves_from(uuid) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION pay.by_backup_code() TO chounngang_admin, chounngang_worker;

COMMIT;
