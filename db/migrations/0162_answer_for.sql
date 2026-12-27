-- 0162 ตอบแทนคนที่เปิดเลขบัญชีไปโอน ต้องยืนยัน และ admin ทุกคนรู้ทันที (KickRent รอบ 2 · สเปกข้อ 3.15)
--   คนที่ไม่ได้เปิดเลขไว้เองตอบแทนคนอื่นได้ (0157) ทั้งโอนแล้ว โอนไม่สำเร็จ และยังไม่ได้โอน · ต้องส่งรายชื่อคนที่จะถูกตอบแทนตามที่เห็น (p_for) ตรงกับที่เปิดค้างอยู่ตอนนั้น
--   ไม่ส่งหรือรายชื่อเปลี่ยนไป → { for: [{ by, at }] } ไม่มีอะไรเปลี่ยน · ทำแล้วลงประวัติว่าตอบแทนใคร และส่งอีเมลถึง admin ทุกคน ฉบับเดียวต่อครั้ง
--   ตรวจซ้ำใน pay.end_openings ทุกทางที่จบการเปิดเลขจึงข้ามไม่ได้ · ตอบของตัวเองไม่ต้องยืนยัน · ลำดับการล็อก: 0126, 0157

BEGIN;

/* คำตอบนี้จะจบการเปิดเลขของใครบ้างที่ไม่ใช่คนตอบ · Null = ไม่มี (ตอบของตัวเอง หรือเพิ่งตอบของตัวเองไป) · p_sends Null = ทุกรายการของบัญชีนี้ */
CREATE FUNCTION pay.answers_for(p_account uuid, p_sends uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_agg(jsonb_build_object('by', x.name, 'at', x.at) ORDER BY x.at, x.name) FROM (
    SELECT coalesce(u.display_name, u.email) AS name, min(o.created_at) AS at FROM pay.hand_openings o LEFT JOIN core.users u ON u.id = o.created_by WHERE o.account_id = p_account AND o.ended_at IS NULL AND (p_sends IS NULL OR o.send_id = ANY (p_sends)) GROUP BY o.created_by, u.display_name, u.email) x
   WHERE NOT EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.account_id = p_account AND o.created_by = app.user_id() AND (o.ended_at IS NULL OR (o.ended_by = app.user_id() AND o.ended_at > clock_timestamp() - interval '1 minute'))) $$;
COMMENT ON FUNCTION pay.answers_for(uuid, uuid[]) IS 'คำตอบนี้ตอบแทนใครบ้างที่เปิดเลขบัญชีค้างอยู่ Null = ไม่ได้ตอบแทนใคร (0162)';
/* รายชื่อที่คนตอบเห็น ตรงกับที่จะถูกตอบแทนจริงไหม · เวลาเทียบเป็นเวลา ไม่ใช่ข้อความ */
CREATE FUNCTION pay.same_openers(p_seen jsonb, p_now jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT p_now IS NULL OR coalesce(jsonb_typeof(p_seen) = 'array' AND (SELECT array_agg((x.by, x.at) ORDER BY x.at, x.by) FROM jsonb_to_recordset(p_seen) AS x (by text, at timestamptz)) = (SELECT array_agg((x.by, x.at) ORDER BY x.at, x.by) FROM jsonb_to_recordset(p_now) AS x (by text, at timestamptz)), false) $$;
COMMENT ON FUNCTION pay.same_openers(jsonb, jsonb) IS 'รายชื่อคนที่เปิดเลขค้างอยู่ยังเหมือนที่คนตอบเห็นไหม (0162)';

/* แก้บนฉบับที่ใช้อยู่ ไม่เจอข้อความที่คาดไว้พอดี 1 แห่ง = หยุดทั้งไฟล์ (0143) · รูปแบบคำสั่งเปลี่ยน จึงเป็นฟังก์ชันใหม่ แล้วเลิกของเดิม */
DO $do$
DECLARE
  g record; f record; d text; n text;
BEGIN
  FOR g IN SELECT * FROM (VALUES (1, 'pay.end_openings(uuid, uuid[], text, text)'), (2, 'pay.not_sent(uuid, text)'), (3, 'pay.transfer_failed(uuid, uuid, uuid, text)'), (4, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], text)')) AS x (no, name) ORDER BY no LOOP
    n := pg_get_functiondef(g.name::regprocedure);
    FOR f IN SELECT * FROM (VALUES
      (1, 1, $a$p_outcome text, p_reason text)$a$, $a$p_outcome text, p_for jsonb, p_reason text)$a$),
      (1, 2, $a$v_ids uuid[]; x record;$a$, $a$v_ids uuid[]; x record; v_for jsonb; v_amount bigint; v_ref text;$a$),
      (1, 3, $a$  UPDATE pay.hand_openings SET ended_at$a$, $a$  v_for := pay.answers_for(p_account, p_sends);
  IF NOT pay.same_openers(p_for, v_for) THEN PERFORM pay.no('answer_for'); END IF;
  UPDATE pay.hand_openings SET ended_at$a$),
      (1, 4, $a$  RETURN cardinality(v_ids);$a$, $a$  IF v_for IS NOT NULL THEN
    v_ref := (SELECT b.ref_no FROM pay.payout_accounts a JOIN booking.bookings b ON b.id = a.booking_id WHERE a.id = p_account); v_amount := (SELECT sum(y.amount) FROM (SELECT DISTINCT o.send_id, o.amount FROM pay.hand_openings o WHERE o.id = ANY (v_ids)) y);
    INSERT INTO sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
    VALUES (app.user_id(), 'payment.answered_for', 'pay.payout_accounts', p_account::text, 'risky', jsonb_build_object('booking', v_ref, 'amount', v_amount, 'outcome', CASE p_outcome WHEN 'sent' THEN 'transferred' ELSE p_outcome END, 'insteadOf', (SELECT jsonb_agg(x2 -> 'by') FROM jsonb_array_elements(v_for) x2)), trim(p_reason), 'api:admin');
    PERFORM sys.tell_admins('email.staff_hand_transfer', jsonb_build_object('what', 'answered_for', 'answer', p_outcome, 'opened', v_for, 'ref', v_ref, 'amount', v_amount, 'by', sys.who(), 'reason', trim(p_reason), 'at', clock_timestamp()));
  END IF;
  RETURN cardinality(v_ids);$a$),
      (2, 1, $a$p_reason text)$a$, $a$p_for jsonb, p_reason text)$a$),
      (2, 2, $a$RETURNS void$a$, $a$RETURNS jsonb$a$),
      (2, 3, $a$  IF pay.end_openings(p_account, NULL, 'not_sent', p_reason) = 0$a$, $a$  IF NOT pay.same_openers(p_for, pay.answers_for(p_account, NULL)) THEN RETURN jsonb_build_object('for', pay.answers_for(p_account, NULL)); END IF;
  IF pay.end_openings(p_account, NULL, 'not_sent', p_for, p_reason) = 0$a$),
      (2, 4, $a$trim(p_reason), 'api:admin');
END$a$, $a$trim(p_reason), 'api:admin');
  RETURN '{}';
END$a$),
      (3, 1, $a$p_transfer uuid, p_reason text)$a$, $a$p_transfer uuid, p_for jsonb, p_reason text)$a$),
      (3, 2, $a$RETURNS uuid$a$, $a$RETURNS jsonb$a$),
      (3, 3, $a$    v_total := s.amount; v_n := 1;$a$, $a$    IF NOT pay.same_openers(p_for, pay.answers_for(p_account, NULL)) THEN RETURN jsonb_build_object('for', pay.answers_for(p_account, NULL)); END IF;
    v_total := s.amount; v_n := 1;$a$),
      (3, 4, $a$pay.end_openings(p_account, NULL, 'failed', p_reason)$a$, $a$pay.end_openings(p_account, NULL, 'failed', p_for, p_reason)$a$),
      (3, 5, $a$  RETURN v_id;$a$, $a$  RETURN jsonb_build_object('id', v_id);$a$),
      (4, 1, $a$p_confirmed text[], p_reason text)$a$, $a$p_confirmed text[], p_for jsonb, p_reason text)$a$),
      (4, 2, $a$  IF NOT v_all <@ coalesce(p_confirmed$a$, $a$  IF NOT pay.same_openers(p_for, pay.answers_for(p_account, v_sends)) THEN RETURN jsonb_build_object('for', pay.answers_for(p_account, v_sends)); END IF;
  IF NOT v_all <@ coalesce(p_confirmed$a$),
      (4, 3, $a$pay.end_openings(p_account, v_sends, 'sent', p_reason)$a$, $a$pay.end_openings(p_account, v_sends, 'sent', p_for, p_reason)$a$)
    ) AS x (fn, no, was, now) WHERE x.fn = g.no ORDER BY x.no LOOP
      d := n; n := replace(d, f.was, f.now);
      IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', g.name, f.no; END IF;
    END LOOP;
    EXECUTE n;
  END LOOP;
END $do$;
DROP FUNCTION pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], text);
DROP FUNCTION pay.transfer_failed(uuid, uuid, uuid, text);
DROP FUNCTION pay.not_sent(uuid, text);
DROP FUNCTION pay.end_openings(uuid, uuid[], text, text);
COMMENT ON FUNCTION pay.end_openings(uuid, uuid[], text, jsonb, text) IS 'จดผลของการเปิดเลขบัญชีไปโอน · ตอบแทนคนอื่นต้องส่งรายชื่อที่เห็น และ admin ทุกคนได้อีเมล (0157, 0162)';
COMMENT ON FUNCTION pay.not_sent(uuid, jsonb, text) IS 'admin บอกว่าเปิดเลขบัญชีแล้วแต่ยังไม่ได้โอน → {} หรือ { for } ต้องยืนยันว่าตอบแทนใคร (0157, 0162)';
COMMENT ON FUNCTION pay.transfer_failed(uuid, uuid, uuid, jsonb, text) IS 'admin บันทึกว่าการโอนที่กำลังทำไม่ผ่าน หรือเงินของการโอนที่ระบุเด้งกลับ → { id } หรือ { for } ต้องยืนยันว่าตอบแทนใคร (0148, 0157, 0162)';
COMMENT ON FUNCTION pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text) IS 'admin บันทึกว่าโอนคืนแล้ว 1 ครั้ง ครอบได้หลายรายการ พร้อมสลิปและเลขอ้างอิง → { id }, { answer }, { for } ต้องยืนยันว่าตอบแทนใคร หรือ { confirm } (0148, 0157, 0162)';
REVOKE ALL ON FUNCTION pay.answers_for(uuid, uuid[]), pay.same_openers(jsonb, jsonb), pay.end_openings(uuid, uuid[], text, jsonb, text), pay.not_sent(uuid, jsonb, text), pay.transfer_failed(uuid, uuid, uuid, jsonb, text), pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.not_sent(uuid, jsonb, text), pay.transfer_failed(uuid, uuid, uuid, jsonb, text), pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text) TO chounngang_admin;

COMMIT;
