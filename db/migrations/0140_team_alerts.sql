-- 0140 เรื่องที่ admin ทุกคนต้องรู้ (KickRent รอบ 2 · สเปกข้อ 3.13 หัวข้อ 2, 5, 6 และ 3.14 เรื่องที่ 22)
--   1) ส่งคืนแล้วผู้ให้บริการยังไม่บอกผลเกิน 1 วัน: อีเมลและกระดิ่งวันละครั้ง รวมทุกรายการที่ค้าง จนกว่าจะรู้ผล
--   2) ชนเพดานคืนเงินของวัน: บอกยอดที่คืนเองไปแล้ววันนี้ และจำนวนที่รออนุมัติ
--   3) เพิ่มทีมงานหรือเปลี่ยนบทบาท ทุกบทบาท: ใครทำ กับใคร บทบาทอะไร
--   4) บัญชีทีมงานถูกใส่รหัสผิดครบ 5 ครั้งใน 15 นาที: บอกบัญชีที่ถูกลอง ไม่บอกและไม่เก็บรหัสที่ใส่ · ลองต่อเนื่องไม่หยุดเตือนอีกวันละครั้ง

BEGIN;

/* กระดิ่งของ admin ทุกคน ตามภาษาของบัญชี */
CREATE FUNCTION sys.bell_admins(p_event text, p_th text, p_th_body text, p_en text, p_en_body text) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n int;
BEGIN
  INSERT INTO core.notifications (user_id, kind, title, body, link, event)
  SELECT u.id, 'system', left(CASE WHEN u.language = 'en' THEN p_en ELSE p_th END, 200), left(CASE WHEN u.language = 'en' THEN p_en_body ELSE p_th_body END, 1000), NULL, p_event
    FROM core.platform_staff s JOIN core.users u ON u.id = s.user_id AND u.archived_at IS NULL WHERE s.role = 'admin' AND s.archived_at IS NULL ORDER BY u.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION sys.bell_admins(text, text, text, text, text) FROM PUBLIC;
COMMENT ON FUNCTION sys.bell_admins(text, text, text, text, text) IS 'กระดิ่งถึง admin ทุกคน ไทยหรืออังกฤษตามบัญชี (0140)';

-- ---------- 1) ----------
ALTER TABLE pay.team_alerts DROP CONSTRAINT team_alerts_kind_check, ADD CONSTRAINT team_alerts_kind_check CHECK (kind IN ('review', 'refund', 'approval', 'paused', 'dispute', 'books', 'unread', 'stuck', 'decided', 'false_message', 'money_in', 'no_result'));

/* ครั้งละทุกรายการที่ยังไม่รู้ผล ห่างจากครั้งก่อน 24 ชั่วโมง · เรียกจาก pay.send_alerts ซึ่งทำทีละเครื่อง */
CREATE FUNCTION pay.tell_no_result() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  n int; v_at timestamptz := clock_timestamp();
BEGIN
  IF EXISTS (SELECT 1 FROM pay.team_alerts WHERE kind = 'no_result' AND created_at > v_at - interval '24 hours') THEN RETURN 0; END IF;
  INSERT INTO pay.team_alerts (kind, what, key, amount, booking_ref)
  SELECT 'no_result', 'no_result', s.id || '|' || extract(epoch FROM v_at), s.amount, b.ref_no
    FROM pay.fee_refund_sends s LEFT JOIN booking.bookings b ON b.id = s.booking_id
   WHERE s.status IN ('sending', 'sent', 'unknown') AND s.stop_reason IS NULL AND s.first_sent_at <= v_at - interval '1 day' ORDER BY s.first_sent_at, s.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION pay.tell_no_result() FROM PUBLIC;
COMMENT ON FUNCTION pay.tell_no_result() IS 'การคืนที่ส่งไปเกิน 1 วันแล้วยังไม่รู้ผล จดให้แจ้งวันละครั้ง (0140)';

-- ---------- 2) ----------
/* p_ids: เรื่องที่อยู่ในอีเมลฉบับนี้ · Null = ไม่มีเรื่องที่ชนเพดาน */
CREATE FUNCTION pay.cap_today(p_ids uuid[]) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH m AS (SELECT DISTINCT s.mode FROM pay.team_alerts a JOIN pay.fee_refund_sends s ON s.id = split_part(a.key, '|', 1)::uuid WHERE a.id = ANY (p_ids) AND a.kind = 'approval' AND a.what = 'over_cap')
  SELECT jsonb_build_object('today', (SELECT coalesce(sum(d.auto_amount), 0) FROM pay.refund_days d WHERE d.day = pay.today() AND d.mode IN (SELECT mode FROM m)),
           'waiting', (SELECT count(*) FROM pay.fee_refund_sends s WHERE s.status = 'needs_approval' AND s.needs_people IS NULL AND s.stop_reason IS NULL AND s.mode IN (SELECT mode FROM m)))
   WHERE EXISTS (SELECT 1 FROM m) $$;
REVOKE ALL ON FUNCTION pay.cap_today(uuid[]) FROM PUBLIC;
COMMENT ON FUNCTION pay.cap_today(uuid[]) IS 'ชนเพดาน: ยอดที่ระบบคืนเองไปแล้ววันนี้ และจำนวนที่รออนุมัติตอนนี้ (0140)';

/* แก้เฉพาะข้อความที่เกี่ยวบนฉบับที่ใช้อยู่ ไม่ตรงกับที่คาดไว้ก็หยุด (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.send_alerts()', $a$  PERFORM pay.tell_undecided();
$a$, $a$  PERFORM pay.tell_undecided();
  PERFORM pay.tell_no_result();
$a$),
    (2, 'pay.send_alerts()', $a$  k record; v_ids uuid[]; n int := 0; p jsonb;$a$, $a$  k record; v_ids uuid[]; n int := 0; p jsonb; v_cap jsonb;$a$),
    (3, 'pay.send_alerts()', $a$    PERFORM sys.tell_admins('email.staff_money_alert', p);$a$, $a$    v_cap := CASE WHEN k.kind = 'approval' THEN pay.cap_today(v_ids) END; p := p || coalesce(v_cap, '{}');
    PERFORM sys.tell_admins('email.staff_money_alert', p);$a$),
    (4, 'pay.send_alerts()', $a$CASE WHEN u.language = 'en' THEN cardinality(v_ids) || ' new · open Money in the back office' ELSE 'มี ' || cardinality(v_ids) || ' เรื่องใหม่ · เปิดหลังบ้านส่วนการเงิน' END$a$,
      $a$CASE WHEN u.language = 'en' THEN coalesce('฿' || to_char((v_cap ->> 'today')::bigint / 100.0, 'FM999,999,999,990.00') || ' refunded automatically today · ' || (v_cap ->> 'waiting') || ' waiting for approval · ', cardinality(v_ids) || ' new · ') || 'open Money in the back office'
             ELSE coalesce('วันนี้ระบบคืนเองไปแล้ว ฿' || to_char((v_cap ->> 'today')::bigint / 100.0, 'FM999,999,999,990.00') || ' · รออนุมัติ ' || (v_cap ->> 'waiting') || ' รายการ · ', 'มี ' || cardinality(v_ids) || ' เรื่องใหม่ · ') || 'เปิดหลังบ้านส่วนการเงิน' END$a$),
    (5, 'pay.alert_title(text)', $a$('money_in', $a$, $a$('no_result', 'ส่งคืนแล้วยังไม่รู้ผลเกิน 1 วัน', 'No result of a refund for over 1 day'), ('money_in', $a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

-- ---------- 3) ----------
/* จากประวัติ จึงเกิดในธุรกรรมเดียวกับการเปลี่ยน ไม่ว่าเปลี่ยนจากหลังบ้านหรือบนเครื่องเซิร์ฟเวอร์ · คนที่ถูกเปลี่ยนมีอีเมลของตัวเองอยู่แล้ว (server/admin/staff.js)
   ได้เป็น admin ใหม่: อีเมลถึง admin ทุกคนมีอยู่แล้ว (staff_new_admin, 0122, 0132) ที่นี่เพิ่มแค่กระดิ่ง */
CREATE FUNCTION core.tell_team_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_role text := NEW.after ->> 'role'; v_was text := CASE WHEN NEW.action = 'staff.change' THEN NEW.before ->> 'role' END; v_by text; v_who text; v_email text;
BEGIN
  IF v_role IS NULL OR v_role IS NOT DISTINCT FROM v_was THEN RETURN NULL; END IF;   -- แก้แค่โน้ต
  SELECT coalesce(display_name, email::text), email::text INTO v_who, v_email FROM core.users WHERE id = NEW.entity_id::uuid;
  SELECT coalesce(display_name, email::text) INTO v_by FROM core.users WHERE id = NEW.actor_user_id;
  PERFORM sys.bell_admins('team_change', CASE WHEN v_was IS NULL THEN 'เพิ่มทีมงาน: ' || v_who || ' เป็น ' || v_role ELSE 'เปลี่ยนบทบาท: ' || v_who || ' จาก ' || v_was || ' เป็น ' || v_role END,
    concat_ws(' · ', 'โดย ' || coalesce(v_by, 'คำสั่งบนเครื่องเซิร์ฟเวอร์'), v_email, 'ถ้าไม่ถูกต้อง แก้ที่หน้าทีมงาน'),
    CASE WHEN v_was IS NULL THEN 'Added to the team: ' || v_who || ' as ' || v_role ELSE 'Role changed: ' || v_who || ' from ' || v_was || ' to ' || v_role END,
    concat_ws(' · ', 'By ' || coalesce(v_by, 'a command on the server'), v_email, 'If this is not right, change it on the team page'));
  IF v_role <> 'admin' THEN
    PERFORM sys.tell_admins('email.staff_team_change', jsonb_build_object('who', v_who, 'whoEmail', v_email, 'role', v_role, 'fromRole', v_was, 'by', v_by, 'note', NEW.reason));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION core.tell_team_change() FROM PUBLIC;
COMMENT ON FUNCTION core.tell_team_change() IS 'เพิ่มทีมงานหรือเปลี่ยนบทบาทแล้วบอก admin ทุกคน (0140)';
CREATE TRIGGER audit_log_team_change AFTER INSERT ON sys.audit_log FOR EACH ROW WHEN (NEW.entity_type = 'core.platform_staff' AND NEW.action IN ('staff.add', 'staff.change')) EXECUTE FUNCTION core.tell_team_change();

-- ---------- 4) ----------
CREATE TABLE core.staff_wrong_codes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL UNIQUE REFERENCES core.users (id) ON DELETE CASCADE,
  wrong_at timestamptz[] NOT NULL DEFAULT '{}' CHECK (cardinality(wrong_at) <= 5),
  told_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
CREATE TRIGGER staff_wrong_codes_touch BEFORE UPDATE ON core.staff_wrong_codes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.staff_wrong_codes ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy: เขียนผ่าน core.wrong_staff_code เท่านั้น
COMMENT ON TABLE core.staff_wrong_codes IS 'การใส่รหัสเข้าสู่ระบบผิดของบัญชีทีมงาน 1 แถวต่อ 1 บัญชี (0140) · ไม่มีรหัสที่ใส่ และไม่มีแถวของคนที่ไม่ใช่ทีมงาน';
COMMENT ON COLUMN core.staff_wrong_codes.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN core.staff_wrong_codes.user_id IS 'บัญชีทีมงานที่ถูกลอง';
COMMENT ON COLUMN core.staff_wrong_codes.wrong_at IS 'เวลาที่ใส่ผิด 5 ครั้งล่าสุด เฉพาะที่ไม่เกิน 15 นาที';
COMMENT ON COLUMN core.staff_wrong_codes.told_at IS 'บอก admin เมื่อ ในช่วงที่ยังลองต่อเนื่อง · Null = ช่วงนี้ยังไม่ได้บอก';
COMMENT ON COLUMN core.staff_wrong_codes.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN core.staff_wrong_codes.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN core.staff_wrong_codes.created_at IS 'เวลาที่สร้าง';
COMMENT ON COLUMN core.staff_wrong_codes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN core.staff_wrong_codes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN core.staff_wrong_codes.row_version IS 'เลขรุ่นของแถว';

/* ใส่รหัสผิด 1 ครั้งที่บัญชีนี้ (รู้จากเลขบัญชี อีเมล หรือเบอร์) → บอก admin ครั้งนี้ไหม
   ครบ 5 ครั้งใน 15 นาที: บอก 1 ครั้งต่อช่วง · ช่วงจบเมื่อไม่มีการใส่ผิดเลย 15 นาที · ลองต่อเนื่องไม่หยุด: เตือนอีกเมื่อครบ 24 ชั่วโมง */
CREATE FUNCTION core.wrong_staff_code(p_user uuid, p_email text, p_phone text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  u record; r core.staff_wrong_codes; v_now timestamptz; v_wrong timestamptz[]; v_told timestamptz; v_tell boolean;
BEGIN
  SELECT x.id, coalesce(x.display_name, x.email::text) AS who, x.email::text AS email INTO u FROM core.users x JOIN core.platform_staff p ON p.user_id = x.id AND p.archived_at IS NULL
   WHERE x.archived_at IS NULL AND CASE WHEN p_user IS NOT NULL THEN x.id = p_user WHEN p_email IS NOT NULL THEN lower(x.email::text) = lower(btrim(p_email)) ELSE x.phone = p_phone END;
  IF u.id IS NULL THEN RETURN false; END IF;
  INSERT INTO core.staff_wrong_codes (user_id) VALUES (u.id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO r FROM core.staff_wrong_codes WHERE user_id = u.id FOR UPDATE;
  v_now := clock_timestamp();
  v_wrong := ARRAY(SELECT t FROM unnest(r.wrong_at) t WHERE t > v_now - interval '15 minutes' ORDER BY t);
  v_told := CASE WHEN cardinality(v_wrong) > 0 THEN r.told_at END;
  v_wrong := (v_wrong || v_now)[greatest(1, cardinality(v_wrong) - 3):];
  v_tell := cardinality(v_wrong) = 5 AND (v_told IS NULL OR v_told <= v_now - interval '24 hours');
  UPDATE core.staff_wrong_codes SET wrong_at = v_wrong, told_at = CASE WHEN v_tell THEN v_now ELSE v_told END WHERE id = r.id;
  IF v_tell THEN
    PERFORM sys.tell_admins('email.staff_wrong_codes', jsonb_build_object('who', u.who, 'whoEmail', u.email, 'times', 5, 'at', v_now));
    PERFORM sys.bell_admins('team_wrong_codes', 'ใส่รหัสเข้าสู่ระบบผิด 5 ครั้งที่บัญชีทีมงาน ' || u.who, concat_ws(' · ', u.email, 'ภายใน 15 นาที', 'ถามเจ้าของบัญชีว่าใส่เองไหม'),
      'Wrong sign-in codes 5 times on the team account of ' || u.who, concat_ws(' · ', u.email, 'within 15 minutes', 'ask its owner whether it was them'));
  END IF;
  RETURN v_tell;
END $$;
REVOKE ALL ON FUNCTION core.wrong_staff_code(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.wrong_staff_code(uuid, text, text) TO chounngang_worker;
COMMENT ON FUNCTION core.wrong_staff_code(uuid, text, text) IS 'นับการใส่รหัสเข้าสู่ระบบผิดของบัญชีทีมงาน ครบ 5 ครั้งใน 15 นาทีบอก admin ทุกคน (0140)';

COMMIT;
