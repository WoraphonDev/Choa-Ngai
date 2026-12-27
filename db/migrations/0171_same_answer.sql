-- 0171 กดคำตอบเดิมซ้ำใน 1 นาทีไม่ถามและไม่เปลี่ยนอะไร เฉพาะเมื่อเป็นคำตอบเดียวกัน (KickRent รอบ 2 · สเปกข้อ 3.15)
--   คนที่เพิ่งตอบของตัวเอง แล้วให้คำตอบอื่น ขณะที่คนอื่นยังเปิดเลขค้าง = ตอบแทนคนนั้น: ต้องยืนยันรายชื่อ และ admin ทุกคนได้อีเมล (0162)
--   pay.answers_for จึงรับคำตอบที่กำลังให้ด้วย · ไม่แตะข้อความที่ 0170 แก้ ใช้ได้ทั้งก่อนและหลัง 0170

BEGIN;

/* คำตอบนี้จะจบการเปิดเลขของใครบ้างที่ไม่ใช่คนตอบ · Null = ไม่มี (ตอบของตัวเอง หรือเพิ่งให้คำตอบเดียวกันนี้ของตัวเองไป) · p_sends Null = ทุกรายการของบัญชีนี้ */
CREATE FUNCTION pay.answers_for(p_account uuid, p_sends uuid[], p_outcome text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_agg(jsonb_build_object('by', x.name, 'at', x.at) ORDER BY x.at, x.name) FROM (
    SELECT coalesce(u.display_name, u.email) AS name, min(o.created_at) AS at FROM pay.hand_openings o LEFT JOIN core.users u ON u.id = o.created_by WHERE o.account_id = p_account AND o.ended_at IS NULL AND (p_sends IS NULL OR o.send_id = ANY (p_sends)) GROUP BY o.created_by, u.display_name, u.email) x
   WHERE NOT EXISTS (SELECT 1 FROM pay.hand_openings o WHERE o.account_id = p_account AND o.created_by = app.user_id() AND (o.ended_at IS NULL OR (o.ended_by = app.user_id() AND o.outcome = p_outcome AND o.ended_at > clock_timestamp() - interval '1 minute'))) $$;
COMMENT ON FUNCTION pay.answers_for(uuid, uuid[], text) IS 'คำตอบนี้ตอบแทนใครบ้างที่เปิดเลขบัญชีค้างอยู่ Null = ไม่ได้ตอบแทนใคร (0162, 0171)';
REVOKE ALL ON FUNCTION pay.answers_for(uuid, uuid[], text) FROM PUBLIC;

/* แก้บนฉบับที่ใช้อยู่ จำนวนที่เจอไม่ตรงกับที่คาดไว้ = หยุดทั้งไฟล์ (0143) */
DO $do$
DECLARE
  f record; d text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.end_openings(uuid, uuid[], text, jsonb, text)', 1, $a$o.ended_by = app.user_id() AND o.ended_at > clock_timestamp() - interval '1 minute') THEN RETURN 0;$a$, $a$o.ended_by = app.user_id() AND o.outcome = p_outcome AND o.ended_at > clock_timestamp() - interval '1 minute') THEN RETURN 0;$a$),
    (2, 'pay.end_openings(uuid, uuid[], text, jsonb, text)', 1, $a$pay.answers_for(p_account, p_sends)$a$, $a$pay.answers_for(p_account, p_sends, p_outcome)$a$),
    (3, 'pay.not_sent(uuid, jsonb, text)', 2, $a$pay.answers_for(p_account, NULL)$a$, $a$pay.answers_for(p_account, NULL, 'not_sent')$a$),
    (4, 'pay.transfer_failed(uuid, uuid, uuid, jsonb, text)', 2, $a$pay.answers_for(p_account, NULL)$a$, $a$pay.answers_for(p_account, NULL, 'failed')$a$),
    (5, 'pay.record_transfer(jsonb, uuid, bigint, text, timestamptz, text, text, text[], jsonb, text)', 2, $a$pay.answers_for(p_account, v_sends)$a$, $a$pay.answers_for(p_account, v_sends, 'sent')$a$)
  ) AS x (no, name, times, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure);
    IF length(d) - length(replace(d, f.was, '')) <> f.times * length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE replace(d, f.was, f.now);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'pay'::regnamespace AND p.prokind = 'f' AND p.prosrc ~ 'answers_for\([^,()]+, [^,()]+\)') THEN RAISE EXCEPTION 'pay.answers_for is still asked without the answer given'; END IF;
END $do$;
DROP FUNCTION pay.answers_for(uuid, uuid[]);

COMMIT;
