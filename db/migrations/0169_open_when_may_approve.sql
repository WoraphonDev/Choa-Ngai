-- 0169 เปิดเลขบัญชีเต็มได้เฉพาะ admin ที่อนุมัติเงินออกได้แล้ว (KickRent รอบ 2 · สเปกข้อ 3.15)
--   เวลาเดียวกับการอนุมัติ (core.approves_from, 0146): เป็น admin ครบ 7 วันและวิธีเข้าใหม่สุดครบ 24 ชั่วโมง · เจ้าของใช้เวลาของเจ้าของ
--   ยังไม่ถึงเวลา: ไม่ได้เลข ไม่ถามผู้ให้บริการ และไม่จดว่าเปิด · ตอบรหัสเดียวกับตอนอนุมัติยังไม่ได้ พร้อมเวลาที่เปิดได้
--   เลขที่เปิดไว้ก่อนแล้วยังบอกผลได้ทุกทาง (0157)

BEGIN;

DO $do$
DECLARE
  d text := pg_get_functiondef('pay.open_payout_account(uuid, boolean)'::regprocedure); n text;
  c_was text := $a$PERFORM pay.deciding('เปิดดูเลขบัญชี'); $a$;
BEGIN
  n := replace(d, c_was, c_was || $a$
  IF NOT coalesce(core.approves_from(app.user_id()) <= clock_timestamp(), false) THEN
    RETURN jsonb_build_object('wait', jsonb_build_object('from', core.approves_from(app.user_id()), 'why', CASE WHEN core.is_platform_owner(app.user_id()) THEN 'owner_waits'
      WHEN EXISTS (SELECT 1 FROM core.platform_staff p WHERE p.user_id = app.user_id() AND p.admin_since + interval '7 days' > clock_timestamp()) THEN 'approver_too_new' ELSE 'approver_waits' END));
  END IF;
  $a$);
  IF (length(d) - length(replace(d, c_was, ''))) <> length(c_was) THEN RAISE EXCEPTION 'pay.open_payout_account is not as expected'; END IF;
  EXECUTE n;
END $do$;
COMMENT ON FUNCTION pay.open_payout_account(uuid, boolean) IS 'admin ที่อนุมัติเงินออกได้แล้ว เปิดเลขบัญชีเต็มไปโอน หลังอนุมัติครบ และผู้ให้บริการเพิ่งตอบว่าโอนได้ ลงประวัติทุกครั้ง และต้องบอกผล (0148, 0157, 0165, 0169)';

COMMIT;
