-- 0155 เงินออก: กติกาที่ฐานข้อมูลตรวจเอง (KickRent รอบ 2 · สเปกข้อ 3.15)
--   1) คำอนุมัติเงินออกทุกทางต้องมาจากการเข้าสู่ระบบของคนนั้นเอง ด้วย passkey หรือแอป ไม่เกิน 10 นาที เหมือนที่เว็บตรวจ (server/admin/session.js, server/lib/reauth.js)
--   2) หลังบ้านถามการเข้าสู่ระบบได้ทีละรหัส และได้เฉพาะแถวของรหัสนั้น
--   3) เงินที่ใช้กับการจองแล้ว คืนได้เมื่อมีสิทธิ์ที่บันทึกไว้ หรือเมื่อคนอนุมัติ
--   4) ส่วนต่างที่คืนตอนเปลี่ยนวัน ต้องตรงกับการจองตอนจบรายการ
--   5) ลูกค้ายกเลิกในนามลูกค้า ร้านยกเลิกในนามร้าน · ยกเว้นเมื่อร้านหรือระบบบันทึกไว้แล้วว่าไม่มีรถ

BEGIN;

-- ---------- 2) ----------
CREATE FUNCTION auth.session_by(p_token text) RETURNS TABLE (user_id text, method text, app text, auth_at timestamptz, expires_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s."userId", s."signInMethod", s."signInApp", s."createdAt", s."expiresAt" FROM auth.session s WHERE s.token = p_token AND s."expiresAt" > now() $$;
COMMENT ON FUNCTION auth.session_by(text) IS 'การเข้าสู่ระบบของรหัสนี้ที่ยังไม่หมดอายุ (0155)';
REVOKE ALL ON FUNCTION auth.session_by(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.session_by(text) TO chounngang_admin;
REVOKE SELECT (token) ON auth.session FROM chounngang_admin;

-- ---------- 1) ----------
/* รหัสมาทาง app.session พร้อม app.user_id (server/admin/app.js) · 'dev' มีได้เฉพาะเครื่องทดสอบ */
CREATE FUNCTION pay.proven_sign_in(p_user uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM auth.session s WHERE s.token = nullif(current_setting('app.session', true), '') AND s."userId" = p_user::text AND s."expiresAt" > clock_timestamp()
     AND s."createdAt" > clock_timestamp() - interval '10 minutes' AND s."signInApp" IS DISTINCT FROM 'partner' AND s."signInMethod" IN ('passkey', 'totp', 'dev')) $$;
COMMENT ON FUNCTION pay.proven_sign_in(uuid) IS 'คนนี้เพิ่งเข้าสู่ระบบด้วยวิธีที่อนุมัติเงินออกได้ (0155)';
REVOKE ALL ON FUNCTION pay.proven_sign_in(uuid) FROM PUBLIC;

-- ---------- 4) ----------
CREATE FUNCTION booking.part_fits() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b booking.bookings; v_base bigint; v_later bigint;
BEGIN
  SELECT * INTO b FROM booking.bookings WHERE id = NEW.booking_id;
  SELECT f.base_amount INTO v_base FROM booking.booking_fees f WHERE f.booking_id = NEW.booking_id;
  SELECT coalesce(sum(a.line_amount), 0) INTO v_later FROM booking.booking_addons a WHERE a.booking_id = NEW.booking_id AND a.created_at > b.created_at;   -- เพิ่มหลังจอง: ไม่คิดค่าจอง
  IF (NEW.pick_at, NEW.return_at) IS NOT DISTINCT FROM (NEW.pick_was, NEW.return_was) OR (b.pick_at, b.return_at) IS DISTINCT FROM (NEW.pick_at, NEW.return_at) THEN RAISE EXCEPTION 'part_other_dates' USING ERRCODE = '23514'; END IF;
  IF v_base IS DISTINCT FROM b.total_amount - v_later THEN RAISE EXCEPTION 'part_other_rent' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION booking.part_fits() IS 'ส่วนต่างที่คืนตอนเปลี่ยนวัน: วันและค่าเช่าของการจองต้องเป็นตามที่คิดไว้ (0155)';
REVOKE ALL ON FUNCTION booking.part_fits() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fee_part_refunds_then_fits AFTER INSERT ON booking.fee_part_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION booking.part_fits();

-- ---------- 5) ----------
/* session_user: ฟังก์ชันที่ทำงานแทนก็ยังนับเป็นผู้เรียก · ยกเว้นเฉพาะงานเบื้องหลัง ทีมงาน และเจ้าของตาราง ชื่ออื่นทุกชื่ออยู่ในกติกานี้ */
CREATE FUNCTION booking.cancelled_by_whom() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_no_bike boolean := OLD.cannot_supply_at IS NOT NULL OR (OLD.pms_status = 'conflict' AND OLD.overbooking_escalated_at IS NOT NULL);
BEGIN
  IF session_user IN ('chounngang_worker', 'chounngang_admin') OR session_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID) THEN RETURN NEW; END IF;
  IF NEW.cancelled_by IS DISTINCT FROM OLD.cancelled_by AND NEW.cancelled_by IS NOT NULL
     AND NOT (CASE WHEN app.shop_id() IS NOT NULL THEN NEW.cancelled_by = 'shop' ELSE NEW.cancelled_by = 'guest' OR (NEW.cancelled_by = 'shop' AND v_no_bike) END) THEN
    RAISE EXCEPTION 'cancelled_by' USING ERRCODE = '42501';
  END IF;
  IF NEW.pms_status = 'conflict' AND OLD.pms_status IS DISTINCT FROM 'conflict' AND NEW.cannot_supply_at IS NULL THEN RAISE EXCEPTION 'pms_status' USING ERRCODE = '42501'; END IF;   -- ระบบเป็นคนพบ หรือร้านเป็นคนบอก (booking.cannot_supply)
  RETURN NEW;
END $$;
COMMENT ON FUNCTION booking.cancelled_by_whom() IS 'เว็บบันทึกว่าใครยกเลิกได้เฉพาะฝั่งของตัวเอง (0155)';
REVOKE ALL ON FUNCTION booking.cancelled_by_whom() FROM PUBLIC;
CREATE TRIGGER bookings_cancelled_by BEFORE UPDATE OF cancelled_by, pms_status ON booking.bookings FOR EACH ROW EXECUTE FUNCTION booking.cancelled_by_whom();

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* 1) ตรวจที่เดียว: ตารางคำอนุมัติทั้งสองใช้ฟังก์ชันนี้ */
    (1, 'pay.approver_is_self()', $a$HINT = 'approver_waits';
  END IF;$a$, $a$HINT = 'approver_waits';
  END IF;
  IF NOT pay.proven_sign_in(NEW.user_id) THEN RAISE EXCEPTION 'fresh_sign_in_required' USING ERRCODE = 'P0001', HINT = 'fresh_sign_in_required'; END IF;$a$),
    /* คนสั่งที่ยังไม่ได้เข้าสู่ระบบใหม่: สั่งได้ แต่ไม่นับเป็นคนแรก เหมือน 0146 */
    (2, 'pay.queue_for_people(uuid, text)', $a$IF SQLERRM <> 'approver_waits' THEN$a$, $a$IF SQLERRM NOT IN ('approver_waits', 'fresh_sign_in_required') THEN$a$),
    /* เจ้าของอนุมัติคนเดียว: รหัสที่เพิ่งตรวจข้างบน */
    (3, 'pay.approve_alone(uuid, text, text)', $a$UPDATE pay.approval_asks SET used_at$a$, $a$PERFORM set_config('app.session', p_token, true);
  UPDATE pay.approval_asks SET used_at$a$),
    /* 3) ส่งใหม่แทนรายการที่อนุญาตแล้ว ใช้คำอนุญาตเดิม */
    (4, 'pay.refund_rules()', $a$  UPDATE pay.fee_charges SET refund_amount = refund_amount + NEW.amount$a$, $a$  IF c.outcome = 'applied' AND num_nonnulls(NEW.fee_refund_id, NEW.part_refund_id, NEW.needs_people, r.authorised_via) = 0 THEN RAISE EXCEPTION 'refund_no_decision' USING ERRCODE = '23514'; END IF;
  UPDATE pay.fee_charges SET refund_amount = refund_amount + NEW.amount$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
