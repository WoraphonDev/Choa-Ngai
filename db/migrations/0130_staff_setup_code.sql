-- 0130 รหัสตั้งค่าของทีมงานหลังบ้าน (KickRent ข้อ 3.13 "บัญชีทีมงาน" · server/lib/staff-setup.js, server/admin/staff.js, deploy/make-admin.sh)
-- ทีมงานตั้งวิธีเข้าหลังบ้านครั้งแรก หรือตั้งใหม่เมื่อหายหมด ด้วยรหัสทางอีเมลคู่กับรหัสตั้งค่าที่ admin อีกคนสร้างและบอกกันเอง
--   · core.platform_staff.sign_in_ready_at = ตั้งวิธีเข้าแล้วเมื่อไร · Null = ยังเข้าหลังบ้านไม่ได้ ไม่ว่าบัญชีจะมี passkey หรือแอปอยู่ก่อนหรือไม่
--   · รหัสมีแค่ค่าที่เข้ารหัสทางเดียว ใช้ได้ครั้งเดียวใน 24 ชั่วโมง ใส่ผิดได้ 5 ครั้ง ใช้ถูกแล้วลบวิธีเดิมทั้งหมดและออกจากระบบทุกเครื่อง
--   · ทุกอย่างทำผ่านฟังก์ชันในไฟล์นี้ role ของเซิร์ฟเวอร์เขียนตารางและคอลัมน์นี้เองไม่ได้
-- ทีมงานที่มี passkey หรือแอปอยู่แล้วตอนรันไฟล์นี้ ใช้ของเดิมต่อได้ ไม่ต้องใช้รหัส

ALTER TABLE core.platform_staff ADD COLUMN sign_in_ready_at timestamptz;
COMMENT ON COLUMN core.platform_staff.sign_in_ready_at IS 'ตั้งวิธีเข้าหลังบ้านแล้วเมื่อ (0130) · Null = ต้องใช้รหัสตั้งค่าก่อน · เพิ่มกลับเข้าทีมแล้วกลับเป็น Null';
UPDATE core.platform_staff p SET sign_in_ready_at = now()
 WHERE p.archived_at IS NULL AND (EXISTS (SELECT 1 FROM auth.passkey k WHERE k."userId" = p.user_id::text) OR EXISTS (SELECT 1 FROM auth."user" u WHERE u.id = p.user_id::text AND u."twoFactorEnabled"));
GRANT SELECT (sign_in_ready_at) ON core.platform_staff TO chounngang_worker;

CREATE TABLE core.staff_setup_codes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES core.users (id) ON DELETE CASCADE,
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 5),
  used_at timestamptz,
  ticket_hash text CHECK (ticket_hash ~ '^[0-9a-f]{64}$'),
  ticket_until timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT staff_setup_codes_ticket CHECK ((used_at IS NULL) = (ticket_hash IS NULL) AND (used_at IS NULL) = (ticket_until IS NULL))
);
CREATE UNIQUE INDEX staff_setup_codes_live_key ON core.staff_setup_codes (user_id) WHERE archived_at IS NULL;
CREATE TRIGGER staff_setup_codes_touch BEFORE UPDATE ON core.staff_setup_codes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.staff_setup_codes ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy ให้ chounngang_app
GRANT SELECT (user_id, expires_at, tries, used_at, archived_at, created_at) ON core.staff_setup_codes TO chounngang_admin;
COMMENT ON TABLE core.staff_setup_codes IS 'รหัสตั้งค่าของทีมงานหลังบ้าน (0130) · คนละไม่เกิน 1 รหัสที่ยังไม่ปิด · เก็บเฉพาะค่าที่เข้ารหัสทางเดียว';
COMMENT ON COLUMN core.staff_setup_codes.user_id IS 'ทีมงานที่ใช้รหัสนี้ได้';
COMMENT ON COLUMN core.staff_setup_codes.code_hash IS 'SHA-256 ของรหัส · ไม่มีรหัสตัวจริงอยู่ที่ไหนในระบบ';
COMMENT ON COLUMN core.staff_setup_codes.expires_at IS 'ใช้ได้ถึงเวลานี้ (24 ชั่วโมงหลังสร้าง)';
COMMENT ON COLUMN core.staff_setup_codes.tries IS 'ใส่ผิดไปแล้วกี่ครั้ง ครบ 5 ใช้ไม่ได้อีก';
COMMENT ON COLUMN core.staff_setup_codes.used_at IS 'ใส่ถูกเมื่อ · Null = ยังไม่ได้ใช้';
COMMENT ON COLUMN core.staff_setup_codes.ticket_hash IS 'SHA-256 ของตั๋วในเบราว์เซอร์ที่ใส่รหัสถูก: เฉพาะเบราว์เซอร์นั้นตั้งวิธีเข้าได้';
COMMENT ON COLUMN core.staff_setup_codes.ticket_until IS 'ตั้งวิธีเข้าได้ถึงเวลานี้ (30 นาทีหลังใส่รหัสถูก) · ตั้งเสร็จแล้ว = เวลาที่ตั้งเสร็จ';
COMMENT ON COLUMN core.staff_setup_codes.archived_at IS 'ปิดเมื่อ: สร้างรหัสใหม่แทน หรือออกจากทีม';
COMMENT ON COLUMN core.staff_setup_codes.created_by IS 'admin ที่สร้าง · Null = คำสั่งบนเครื่องเซิร์ฟเวอร์';
COMMENT ON COLUMN core.staff_setup_codes.created_at IS 'เวลาที่สร้าง';
COMMENT ON COLUMN core.staff_setup_codes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN core.staff_setup_codes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN core.staff_setup_codes.row_version IS 'เลขรุ่นของแถว';

/* ออกจากทีม: รหัสที่ค้างใช้ไม่ได้ · เข้าหรือกลับเข้าทีม: เริ่มใหม่ด้วยรหัสตั้งค่าเสมอ */
CREATE FUNCTION core.staff_membership_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  NEW.sign_in_ready_at := NULL;
  UPDATE core.staff_setup_codes SET archived_at = now() WHERE user_id = NEW.user_id AND archived_at IS NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.staff_membership_changed() FROM PUBLIC;
CREATE TRIGGER platform_staff_membership BEFORE UPDATE OF archived_at ON core.platform_staff FOR EACH ROW
  WHEN ((OLD.archived_at IS NULL) <> (NEW.archived_at IS NULL)) EXECUTE FUNCTION core.staff_membership_changed();

/* ประวัติ 1 รายการ และอีเมลถึง admin ทุกคนกับเจ้าของบัญชี คนละฉบับ · ไม่มีรหัสอยู่ในทั้งสองที่
   p_what: made สร้างรหัส · reset ล้างวิธีเข้าและสร้างรหัส · used ใส่รหัสถูก · failed ใส่ผิดครบ · done ตั้งวิธีเข้าเสร็จ (ประวัติของ done คือการเพิ่ม passkey หรือแอป ที่ลงไว้แล้ว) */
CREATE FUNCTION core.note_staff_setup(p_user uuid, p_what text, p_reason text, p_program text, p_url text, p_way text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t record; v_by text; v_self boolean := p_what IN ('used', 'failed', 'done');
BEGIN
  SELECT display_name, email INTO t FROM core.users WHERE id = p_user;
  SELECT display_name INTO v_by FROM core.users WHERE id = app.user_id();
  IF p_what <> 'done' THEN
    INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, reason, program_name)
    VALUES (CASE WHEN v_self THEN p_user ELSE app.user_id() END, 'staff.setup_' || p_what, 'core.platform_staff', p_user::text, 'risky', p_reason, p_program);
  END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT 'email.staff_setup', 'core.users', p_user, jsonb_build_object('to', u.email, 'lang', CASE WHEN u.language = 'en' THEN 'en' ELSE 'th' END, 'what', p_what, 'self', u.id = p_user,
           'name', coalesce(t.display_name, t.email), 'account', t.email, 'by', v_by, 'server', NOT v_self AND app.user_id() IS NULL, 'way', p_way,
           'note', CASE WHEN v_self THEN NULL ELSE p_reason END, 'at', now(), 'adminUrl', p_url)
    FROM core.users u
   WHERE u.archived_at IS NULL AND u.email IS NOT NULL AND u.email::text !~* '\.invalid$'
     AND (u.id = p_user OR EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = u.id AND p.role = 'admin' AND p.archived_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION core.note_staff_setup(uuid, text, text, text, text, text) FROM PUBLIC;
COMMENT ON FUNCTION core.note_staff_setup(uuid, text, text, text, text, text) IS 'ลงประวัติและแจ้ง admin ทุกคนกับเจ้าของบัญชีเรื่องรหัสตั้งค่าของทีมงาน (0130)';

/* passkey แอปยืนยัน รหัสสำรอง และเครื่องที่จำไว้ ของเว็บลูกค้าและหลังบ้าน กับทุกเซสชัน · วิธีเข้าเว็บร้านอยู่คนละตาราง ไม่แตะ */
CREATE FUNCTION auth.clear_staff_ways(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM auth."user" WHERE id = p_user::text FOR UPDATE;
  DELETE FROM auth.passkey WHERE "userId" = p_user::text;
  DELETE FROM auth."twoFactor" WHERE "userId" = p_user::text;
  UPDATE auth."user" SET "twoFactorEnabled" = false, "updatedAt" = now() WHERE id = p_user::text;
  DELETE FROM auth.verification WHERE value = p_user::text;
  DELETE FROM auth.session WHERE "userId" = p_user::text;
END $$;
REVOKE ALL ON FUNCTION auth.clear_staff_ways(uuid) FROM PUBLIC;
COMMENT ON FUNCTION auth.clear_staff_ways(uuid) IS 'ลบวิธีเข้าแบบเข้มของเว็บลูกค้าและหลังบ้านของหนึ่งคน และออกจากระบบทุกเครื่อง (0130)';

/* รหัสใหม่ 12 ตัว (60 บิต) จากตัวอักษรที่ไม่สับสนเมื่ออ่านให้กันฟัง ไม่มี I L O U · รหัสเดิมของคนนี้ปิด · เรียกจากฟังก์ชันข้างล่างเท่านั้น */
CREATE FUNCTION core.make_staff_code(p_user uuid, p_clear boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r bytea := substring(uuid_send(gen_random_uuid()) FROM 1 FOR 6) || substring(uuid_send(gen_random_uuid()) FROM 1 FOR 6); v text := '';
BEGIN
  PERFORM 1 FROM core.platform_staff p JOIN core.users u ON u.id = p.user_id WHERE p.user_id = p_user AND p.archived_at IS NULL AND u.archived_at IS NULL FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_staff' USING ERRCODE = 'P0001', HINT = 'not_staff'; END IF;
  IF p_clear THEN
    PERFORM auth.clear_staff_ways(p_user);
    UPDATE core.platform_staff SET sign_in_ready_at = NULL WHERE user_id = p_user;
  END IF;
  FOR i IN 0..11 LOOP v := v || substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(r, i) & 31) + 1, 1); END LOOP;
  UPDATE core.staff_setup_codes SET archived_at = now() WHERE user_id = p_user AND archived_at IS NULL;
  INSERT INTO core.staff_setup_codes (user_id, code_hash, expires_at) VALUES (p_user, encode(sha256(convert_to(v, 'UTF8')), 'hex'), now() + interval '24 hours');
  RETURN substr(v, 1, 4) || '-' || substr(v, 5, 4) || '-' || substr(v, 9, 4);
END $$;
REVOKE ALL ON FUNCTION core.make_staff_code(uuid, boolean) FROM PUBLIC;
COMMENT ON FUNCTION core.make_staff_code(uuid, boolean) IS 'สร้างรหัสตั้งค่าให้ทีมงานหนึ่งคน คืนรหัสตัวจริงครั้งเดียว (0130) · ผู้เรียกตรวจสิทธิ์แล้ว';

/* หลังบ้าน: admin คนอื่นสร้างให้ (server/admin/staff.js ตรวจว่าเพิ่งยืนยันตัว) · p_clear: ล้างวิธีเข้าเดิมด้วย · คนที่ตั้งวิธีเข้าแล้วต้องล้างก่อนเท่านั้น */
CREATE FUNCTION core.new_staff_code(p_user uuid, p_clear boolean, p_reason text, p_url text) RETURNS TABLE (code text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ready timestamptz;
BEGIN
  IF session_user <> 'chounngang_admin' OR NOT EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.role = 'admin' AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_user = app.user_id() THEN RAISE EXCEPTION 'self' USING ERRCODE = 'P0001', HINT = 'self'; END IF;
  SELECT p.sign_in_ready_at INTO v_ready FROM core.platform_staff p WHERE p.user_id = p_user AND p.archived_at IS NULL FOR UPDATE;
  IF v_ready IS NOT NULL AND NOT p_clear THEN RAISE EXCEPTION 'already_set_up' USING ERRCODE = 'P0001', HINT = 'already_set_up'; END IF;
  code := core.make_staff_code(p_user, p_clear);
  PERFORM core.note_staff_setup(p_user, CASE WHEN p_clear THEN 'reset' ELSE 'made' END, p_reason, 'api:admin', p_url);
  SELECT c.expires_at INTO expires_at FROM core.staff_setup_codes c WHERE c.user_id = p_user AND c.archived_at IS NULL;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION core.new_staff_code(uuid, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.new_staff_code(uuid, boolean, text, text) TO chounngang_admin;
COMMENT ON FUNCTION core.new_staff_code(uuid, boolean, text, text) IS 'admin สร้างรหัสตั้งค่าให้ทีมงานคนอื่น หรือล้างวิธีเข้าแล้วสร้างรหัส (0130)';

/* ใส่รหัส: ล็อกแถวก่อน จึงนับครั้งที่ผิดครบและใช้สำเร็จได้ครั้งเดียว แม้ส่งมาพร้อมกันหลายที่ · ผู้เรียกตรวจแล้วว่าเข้าด้วยรหัสทางอีเมล
   ถูก: ลบวิธีเข้าเดิมทั้งหมด ออกจากระบบทุกเครื่อง และตั๋ว 30 นาทีให้เบราว์เซอร์ที่ใส่
   → ok · wrong (เหลือ tries_left) · locked · expired · none */
CREATE FUNCTION core.use_staff_code(p_user uuid, p_hash text, p_ticket text, p_url text) RETURNS TABLE (result text, tries_left integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k core.staff_setup_codes;
BEGIN
  result := 'none'; tries_left := 0;
  PERFORM 1 FROM core.platform_staff p JOIN core.users u ON u.id = p.user_id
    WHERE p.user_id = p_user AND p.archived_at IS NULL AND p.sign_in_ready_at IS NULL AND u.archived_at IS NULL FOR UPDATE OF p;
  IF NOT FOUND THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO k FROM core.staff_setup_codes WHERE user_id = p_user AND archived_at IS NULL AND used_at IS NULL FOR UPDATE;
  IF k.id IS NULL THEN RETURN NEXT; RETURN; END IF;
  IF k.expires_at <= clock_timestamp() THEN result := 'expired'; RETURN NEXT; RETURN; END IF;
  IF k.tries >= 5 THEN result := 'locked'; RETURN NEXT; RETURN; END IF;
  IF k.code_hash IS DISTINCT FROM p_hash THEN
    UPDATE core.staff_setup_codes SET tries = tries + 1 WHERE id = k.id;
    tries_left := 4 - k.tries;
    result := CASE WHEN tries_left = 0 THEN 'locked' ELSE 'wrong' END;
    IF tries_left = 0 THEN PERFORM core.note_staff_setup(p_user, 'failed', 'ใส่รหัสตั้งค่าผิดครบ 5 ครั้ง รหัสนี้ใช้ไม่ได้แล้ว', 'api:auth', p_url); END IF;
    RETURN NEXT; RETURN;
  END IF;
  UPDATE core.staff_setup_codes SET used_at = clock_timestamp(), ticket_hash = p_ticket, ticket_until = clock_timestamp() + interval '30 minutes' WHERE id = k.id;
  PERFORM auth.clear_staff_ways(p_user);
  PERFORM core.note_staff_setup(p_user, 'used', 'ใส่รหัสตั้งค่าถูก วิธีเข้าเดิมถูกลบและออกจากระบบทุกเครื่อง', 'api:auth', p_url);
  result := 'ok'; RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION core.use_staff_code(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.use_staff_code(uuid, text, text, text) TO chounngang_worker;
COMMENT ON FUNCTION core.use_staff_code(uuid, text, text, text) IS 'ทีมงานใส่รหัสตั้งค่า (0130)';

/* ตั๋วของเบราว์เซอร์นี้ยังตั้งวิธีเข้าได้ไหม */
CREATE FUNCTION core.staff_ticket_open(p_user uuid, p_ticket text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM core.staff_setup_codes c JOIN core.platform_staff p ON p.user_id = c.user_id
                  WHERE c.user_id = p_user AND c.archived_at IS NULL AND c.ticket_hash = p_ticket AND c.ticket_until > clock_timestamp() AND p.archived_at IS NULL AND p.sign_in_ready_at IS NULL)
$$;
REVOKE ALL ON FUNCTION core.staff_ticket_open(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.staff_ticket_open(uuid, text) TO chounngang_worker;
COMMENT ON FUNCTION core.staff_ticket_open(uuid, text) IS 'เบราว์เซอร์ที่ใส่รหัสตั้งค่าถูกยังตั้งวิธีเข้าได้ไหม (0130)';

/* วิธีแรกตั้งเสร็จ (p_way: passkey หรือ app): เข้าหลังบ้านได้ ตั๋วหมดหน้าที่ · เซสชันนี้ผ่านครบทั้งรหัสทางอีเมลและวิธีใหม่แล้ว เซสชันที่มีแค่รหัสจบทั้งหมด */
CREATE FUNCTION core.finish_staff_setup(p_user uuid, p_ticket text, p_way text, p_session text, p_url text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM core.platform_staff WHERE user_id = p_user FOR UPDATE;
  IF NOT core.staff_ticket_open(p_user, p_ticket) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.passkey WHERE "userId" = p_user::text) AND NOT EXISTS (SELECT 1 FROM auth."user" WHERE id = p_user::text AND "twoFactorEnabled") THEN RETURN false; END IF;
  UPDATE core.platform_staff SET sign_in_ready_at = clock_timestamp() WHERE user_id = p_user;
  UPDATE core.staff_setup_codes SET ticket_until = clock_timestamp() WHERE user_id = p_user AND archived_at IS NULL;
  UPDATE auth.session SET "signInMethod" = CASE p_way WHEN 'app' THEN 'totp' ELSE 'passkey' END WHERE token = p_session AND "userId" = p_user::text;
  DELETE FROM auth.session WHERE "userId" = p_user::text AND coalesce("signInMethod", '') NOT IN ('passkey', 'totp');
  PERFORM core.note_staff_setup(p_user, 'done', NULL, 'api:auth', p_url, p_way);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION core.finish_staff_setup(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.finish_staff_setup(uuid, text, text, text, text) TO chounngang_worker;
COMMENT ON FUNCTION core.finish_staff_setup(uuid, text, text, text, text) IS 'ทีมงานตั้งวิธีเข้าหลังบ้านวิธีแรกเสร็จ (0130)';

/* คำสั่งบนเครื่องเซิร์ฟเวอร์ (deploy/make-admin.sh) เจ้าของฐานข้อมูลเท่านั้น: ทำให้บัญชีนี้เป็น admin และสร้างรหัส · p_clear: admin ที่เข้าไม่ได้แล้ว ล้างวิธีเข้าเดิมก่อน
   → made · reset · ready (ตั้งวิธีเข้าแล้ว ไม่ได้สร้างรหัส) · no_account */
CREATE FUNCTION core.make_admin_on_server(p_email text, p_clear boolean, p_url text DEFAULT NULL) RETURNS TABLE (result text, code text)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid; s core.platform_staff; v_note text := 'สร้างจากเครื่องเซิร์ฟเวอร์ (deploy/make-admin.sh)';
BEGIN
  SELECT id INTO v_user FROM core.users WHERE lower(email::text) = lower(btrim(p_email)) AND archived_at IS NULL;
  IF v_user IS NULL THEN result := 'no_account'; RETURN NEXT; RETURN; END IF;
  SELECT * INTO s FROM core.platform_staff WHERE user_id = v_user FOR UPDATE;
  IF s.user_id IS NULL OR s.archived_at IS NOT NULL OR s.role <> 'admin' THEN
    INSERT INTO core.platform_staff (user_id, role, note) VALUES (v_user, 'admin', v_note) ON CONFLICT (user_id) DO UPDATE SET role = 'admin', archived_at = NULL;
    INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, before, after, reason, program_name)
    VALUES (CASE WHEN s.user_id IS NULL OR s.archived_at IS NOT NULL THEN 'staff.add' ELSE 'staff.change' END, 'core.platform_staff', v_user::text, 'risky',
            CASE WHEN s.user_id IS NOT NULL THEN jsonb_build_object('role', s.role, 'note', s.note, 'removed', s.archived_at IS NOT NULL) END, jsonb_build_object('role', 'admin', 'note', coalesce(s.note, v_note), 'removed', false), v_note, 'deploy/make-admin.sh');
    SELECT * INTO s FROM core.platform_staff WHERE user_id = v_user;
  END IF;
  IF s.sign_in_ready_at IS NOT NULL AND NOT p_clear THEN result := 'ready'; RETURN NEXT; RETURN; END IF;
  result := CASE WHEN p_clear THEN 'reset' ELSE 'made' END;
  code := core.make_staff_code(v_user, p_clear);
  PERFORM core.note_staff_setup(v_user, result, v_note, 'deploy/make-admin.sh', p_url);
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION core.make_admin_on_server(text, boolean, text) FROM PUBLIC;
COMMENT ON FUNCTION core.make_admin_on_server(text, boolean, text) IS 'admin คนแรก หรือ admin ที่เข้าไม่ได้ จากเครื่องเซิร์ฟเวอร์ (0130)';
