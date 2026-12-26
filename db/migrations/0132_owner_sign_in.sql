-- 0132 เจ้าของกับวิธีเข้าหลังบ้าน (KickRent ข้อ 3.13 "บัญชีทีมงาน" และ 3.15) · ต้องรันหลัง 0123 (เจ้าของ) และ 0130 (รหัสตั้งค่า)
--   1) หลังบ้านสร้างรหัสตั้งค่าหรือล้างวิธีเข้าให้เจ้าของไม่ได้ ทำได้จากคำสั่งบนเครื่องเซิร์ฟเวอร์เท่านั้น · รหัสที่ admin สร้างไว้ก่อนเป็นเจ้าของ ใช้ไม่ได้อีก
--   2) วิธีเข้าของเจ้าของถูกล้าง ไม่ว่าจากทางไหน = อนุมัติคนเดียวไม่ได้ 24 ชั่วโมง และคำอนุมัติคนเดียวที่ให้ไว้ก่อนแต่ยังไม่ได้ส่งไม่นับ (core.platform_owner.owner_since เลื่อนไปข้างหน้า)
--   3) ตั้ง admin จากเครื่องเซิร์ฟเวอร์ admin ทุกคนได้อีเมลเหมือนเพิ่มในหลังบ้าน

/* ล็อกทุกตารางที่ไฟล์นี้แก้พร้อมกันก่อน ตามลำดับของโค้ดที่ใช้งาน (0126) · รอไม่ถึงเวลาที่ฐานข้อมูลนับว่าชนกัน (1 วินาที) ไม่ได้ก็ปล่อยทั้งหมดแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE core.platform_staff IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE core.platform_owner, core.staff_setup_codes, sys.audit_log IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

ALTER TABLE core.platform_staff ADD COLUMN ways_cleared_at timestamptz;
COMMENT ON COLUMN core.platform_staff.ways_cleared_at IS 'วิธีเข้าหลังบ้านถูกล้างล่าสุดเมื่อ (0132) · เจ้าของอนุมัติเงินออกคนเดียวไม่ได้ 24 ชั่วโมงหลังจากนี้ · ฐานข้อมูลตั้งเองเท่านั้น';

/* 1) */
CREATE FUNCTION core.owner_code_on_server() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF core.is_platform_owner(NEW.user_id) AND NOT sys.on_server() THEN RAISE EXCEPTION 'owner_protected' USING ERRCODE = 'P0001', HINT = 'owner_protected'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.owner_code_on_server() FROM PUBLIC;
COMMENT ON FUNCTION core.owner_code_on_server() IS 'รหัสตั้งค่าของเจ้าของสร้างได้จากเครื่องเซิร์ฟเวอร์เท่านั้น (0132)';
CREATE TRIGGER staff_setup_codes_owner BEFORE INSERT ON core.staff_setup_codes FOR EACH ROW EXECUTE FUNCTION core.owner_code_on_server();

/* 2) เหมือน 0130 · เจ้าของ: อนุมัติคนเดียวได้อีกครั้งใน 24 ชั่วโมง ทางที่ล้างวิธีเข้าทุกทางเรียกฟังก์ชันนี้ */
CREATE OR REPLACE FUNCTION auth.clear_staff_ways(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM auth."user" WHERE id = p_user::text FOR UPDATE;
  DELETE FROM auth.passkey WHERE "userId" = p_user::text;
  DELETE FROM auth."twoFactor" WHERE "userId" = p_user::text;
  UPDATE auth."user" SET "twoFactorEnabled" = false, "updatedAt" = now() WHERE id = p_user::text;
  DELETE FROM auth.verification WHERE value = p_user::text;
  DELETE FROM auth.session WHERE "userId" = p_user::text;
  UPDATE core.platform_staff SET ways_cleared_at = clock_timestamp() WHERE user_id = p_user;
  UPDATE core.platform_owner SET owner_since = clock_timestamp() + interval '24 hours' WHERE user_id = p_user;
END $$;

/* ตั้งเจ้าของ: เหมือน 0123 · บัญชีที่เพิ่งถูกล้างวิธีเข้ารอครบ 24 ชั่วโมงเหมือนกัน และรหัสตั้งค่าที่ admin คนอื่นสร้างไว้ใช้ไม่ได้ */
CREATE FUNCTION core.owner_starts() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.user_id <> OLD.user_id THEN
    NEW.owner_since := greatest(NEW.owner_since, (SELECT p.ways_cleared_at + interval '24 hours' FROM core.platform_staff p WHERE p.user_id = NEW.user_id));
    UPDATE core.staff_setup_codes SET archived_at = now() WHERE user_id = NEW.user_id AND archived_at IS NULL AND created_by IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.owner_starts() FROM PUBLIC;
COMMENT ON FUNCTION core.owner_starts() IS 'เจ้าของใหม่: รอ 24 ชั่วโมงถ้าวิธีเข้าเพิ่งถูกล้าง และรหัสตั้งค่าของ admin คนอื่นใช้ไม่ได้ (0132)';
CREATE TRIGGER platform_owner_starts BEFORE INSERT OR UPDATE OF user_id ON core.platform_owner FOR EACH ROW EXECUTE FUNCTION core.owner_starts();

/* 3) ตั้ง admin จากคำสั่งบนเครื่องเซิร์ฟเวอร์: ใน core.make_admin_on_server ไม่มีคนล็อกอิน จึงรู้ได้จากตรงนี้ · เพิ่มในหลังบ้าน server/admin/staff.js ส่งเอง */
CREATE FUNCTION core.tell_admin_on_server() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.action IN ('staff.add', 'staff.change') AND NEW.program_name = 'deploy/make-admin.sh' THEN
    PERFORM sys.tell_admins('email.staff_new_admin', (SELECT jsonb_build_object('who', coalesce(u.display_name, u.email), 'whoEmail', u.email, 'how', CASE NEW.action WHEN 'staff.add' THEN 'added' ELSE 'promoted' END, 'by', NULL) FROM core.users u WHERE u.id = NEW.entity_id::uuid));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION core.tell_admin_on_server() FROM PUBLIC;
COMMENT ON FUNCTION core.tell_admin_on_server() IS 'ตั้ง admin จากเครื่องเซิร์ฟเวอร์แล้วบอก admin ทุกคน (0132)';
CREATE TRIGGER audit_log_admin_on_server AFTER INSERT ON sys.audit_log FOR EACH ROW WHEN (NEW.entity_type = 'core.platform_staff' AND NEW.program_name = 'deploy/make-admin.sh') EXECUTE FUNCTION core.tell_admin_on_server();
