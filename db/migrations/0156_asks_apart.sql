-- 0156 งานเงินที่ต้องถามผู้ให้บริการแยกจากงานที่ตัดสินได้เลย และการเตือนตามจริง (KickRent รอบ 2 · สเปกข้อ 3.13)
--   1) pay.provider_events.to_ask: เรื่องที่แจ้งมาแต่ต้องถามผู้ให้บริการก่อน ไปอยู่ชนิดงาน told_ask · ชนิดงาน told ไม่รอผู้ให้บริการเลย
--   2) ตัวทำงานเงียบ: นับจากที่ระบบเปิดอยู่จริง (pay.runner_watch) ปิดเครื่องไว้ไม่ใช่งานค้าง · หยุดไปนานเกิน 15 นาที บอก 1 ครั้งเมื่อกลับมาทำงานแล้ว
--   3) การคืนที่ไม่เห็นในบัญชีของผู้ให้บริการ ถามด้วยเลขการคืนก่อนเตือน เหมือนเงินที่เข้า (0128)
--   4) คืนส่วนต่างเข้าบัตร: เลือกก้อนก่อนจดส่วนต่าง ยอดที่บอกกับที่คืนได้จึงเท่ากัน แม้ก้อนแรกเป็นเงินจำลอง

BEGIN;

/* ล็อกตารางที่แก้ก่อน ไม่ได้ก็ปล่อยแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก (0124) */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE pay.provider_events IN ACCESS EXCLUSIVE MODE; LOCK TABLE pay.team_alerts IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the tables are in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
ALTER TABLE pay.provider_events ADD COLUMN to_ask boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN pay.provider_events.to_ask IS 'ตัดสินจากการแจ้งอย่างเดียวไม่ได้ ต้องถามผู้ให้บริการก่อน (0156) · ทำในชนิดงาน told_ask';
CREATE INDEX provider_events_to_ask_idx ON pay.provider_events (next_attempt_at) WHERE processed_at IS NULL AND to_ask;
DROP TRIGGER provider_events_1_guard ON pay.provider_events;
CREATE TRIGGER provider_events_1_guard BEFORE INSERT OR UPDATE ON pay.provider_events FOR EACH ROW EXECUTE FUNCTION pay.guard_row('attempts last_error next_attempt_at to_ask', 'processed_at', '', '', '', '');
GRANT UPDATE (to_ask) ON pay.provider_events TO chounngang_worker;

-- ---------- 2) ----------
CREATE TABLE pay.runner_watch (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  mode text NOT NULL UNIQUE CHECK (mode IN ('mock', 'playground', 'live')),
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  up_since timestamptz NOT NULL DEFAULT '-infinity',
  down_from timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE pay.runner_watch IS 'ระบบเปิดอยู่ต่อเนื่องตั้งแต่เมื่อไร 1 แถวต่อโหมด นับรวมทุกเครื่อง (0156) · รู้จากคนเฝ้าตัวทำงานเงิน (server/pay/alerts.js) ซึ่งดูทุก 15 วินาที · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.runner_watch.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN pay.runner_watch.mode IS 'live = เงินจริง · playground = ระบบทดลองของผู้ให้บริการ · mock = ตัวจำลองของเรา';
COMMENT ON COLUMN pay.runner_watch.seen_at IS 'มีคนเฝ้าดูล่าสุดเมื่อ';
COMMENT ON COLUMN pay.runner_watch.up_since IS 'เปิดต่อเนื่องตั้งแต่เมื่อไร · -infinity = ยังไม่เคยเห็นว่าหยุด';
COMMENT ON COLUMN pay.runner_watch.down_from IS 'หยุดไปนานเกิน 15 นาทีตั้งแต่เมื่อไร และยังไม่ได้บอกทีมงานว่ากลับมาแล้ว';
COMMENT ON COLUMN pay.runner_watch.archived_at IS 'ยังไม่ใช้';
COMMENT ON COLUMN pay.runner_watch.created_by IS 'ผู้สร้าง · Null = ระบบ';
COMMENT ON COLUMN pay.runner_watch.created_at IS 'สร้างเมื่อ';
COMMENT ON COLUMN pay.runner_watch.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN pay.runner_watch.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN pay.runner_watch.row_version IS 'เลขรุ่นของแถว';
CREATE TRIGGER runner_watch_touch BEFORE UPDATE ON pay.runner_watch FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE pay.runner_watch ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy: เขียนผ่าน pay.runner_quiet เท่านั้น

/* → ระบบเปิดต่อเนื่องตั้งแต่เมื่อไร · ไม่มีใครเฝ้าเกิน 1 นาที = ระบบหยุดไป */
CREATE FUNCTION pay.watching(p_mode text) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w pay.runner_watch; v_now timestamptz;
BEGIN
  INSERT INTO pay.runner_watch (mode) VALUES (p_mode) ON CONFLICT (mode) DO NOTHING;
  SELECT * INTO w FROM pay.runner_watch WHERE mode = p_mode FOR UPDATE; v_now := clock_timestamp();
  IF w.seen_at < v_now - interval '1 minute' THEN
    w.up_since := v_now; IF w.seen_at < v_now - interval '15 minutes' THEN w.down_from := coalesce(w.down_from, w.seen_at); END IF;
  END IF;
  /* กลับมาทำงานแล้ว = งานที่ลูกค้ารออยู่ทำครบรอบหลังเปิด */
  IF w.down_from IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pay.runner_beats b WHERE b.mode = p_mode AND b.lane IN ('told', 'stop') AND b.beat_at < w.up_since) THEN
    INSERT INTO pay.team_alerts (kind, what, key, times) VALUES ('back', 'back', p_mode || '|' || w.down_from, greatest(1, round(extract(epoch FROM w.up_since - w.down_from) / 60)::int)) ON CONFLICT (kind, key) DO NOTHING;
    w.down_from := NULL;
  END IF;
  UPDATE pay.runner_watch SET seen_at = v_now, up_since = w.up_since, down_from = w.down_from WHERE id = w.id;
  RETURN w.up_since;
END $$;
COMMENT ON FUNCTION pay.watching(text) IS 'จดว่ามีคนเฝ้าอยู่ และระบบเปิดต่อเนื่องตั้งแต่เมื่อไร · หยุดไปนานเกิน 15 นาทีแล้วกลับมาทำงาน บอกทีมงาน 1 ครั้ง (0156)';
REVOKE ALL ON FUNCTION pay.watching(text) FROM PUBLIC;

-- ---------- 3) ----------
CREATE FUNCTION pay.books_missing_refunds(p_run uuid) RETURNS TABLE (id uuid, refund_id text, charge_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.id, s.provider_refund_id, c.charge_id FROM pay.book_runs r JOIN pay.fee_refund_sends s ON s.provider = r.provider AND s.mode = r.mode AND s.status = 'succeeded' AND s.finished_at < r.created_at - interval '1 hour' JOIN pay.fee_charges c ON c.id = s.fee_charge_id
   WHERE r.id = p_run AND r.unread = 0 AND s.provider_refund_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pay.provider_transactions t WHERE t.seen_run_id = r.id AND t.type IN ('REFUND', 'VOID') AND t.transaction_id = s.provider_refund_id) ORDER BY s.id $$;
COMMENT ON FUNCTION pay.books_missing_refunds(uuid) IS 'การคืนที่สำเร็จแล้วแต่รอบนี้ไม่เห็นในบัญชีของผู้ให้บริการ ถามด้วยเลขการคืนก่อนเตือน (0156)';
/* แถวที่รอบก่อนหน้าเคยเห็น นับจากรอบล่าสุดที่อ่านครบ แล้วรอบนี้ยังไม่เห็น แปลว่ารอบนี้อ่านไม่ครบ
   ไม่นับที่เก่ากว่ารายการเก่าสุดที่รอบนี้เห็น (หลุดจากช่วงที่ผู้ให้บริการแสดง) และที่รอบนี้เห็นเลขกับชนิดเดียวกันด้วยเวลาหรือยอดอื่น (เขาแก้รายการนั้น): สองแบบนี้จะไม่กลับมาอีก รอบต่อไปต้องยังครบได้ */
CREATE FUNCTION pay.books_lost(p_run uuid, p_pass int) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH r AS (SELECT * FROM pay.book_runs WHERE id = p_run),
  whole AS (SELECT x.id, x.created_at FROM pay.book_runs x, r WHERE x.provider = r.provider AND x.mode = r.mode AND x.id <> r.id AND x.status = 'done' AND x.unread = 0 ORDER BY x.created_at DESC, x.id DESC LIMIT 1),
  seen AS (SELECT t.transaction_id, t.type, t.transaction_at FROM pay.provider_transactions t, r WHERE t.seen_run_id = r.id AND t.seen_pass = p_pass)
  SELECT count(*)::int FROM pay.provider_transactions t, r WHERE t.provider = r.provider AND t.mode = r.mode
     AND (t.seen_run_id = r.id AND t.seen_pass < p_pass OR t.seen_run_id IN (SELECT x.id FROM pay.book_runs x, whole w WHERE x.provider = r.provider AND x.mode = r.mode AND x.id <> r.id AND (x.created_at, x.id) >= (w.created_at, w.id)))
     AND t.transaction_at >= coalesce((SELECT min(s.transaction_at) FROM seen s), '-infinity') AND NOT EXISTS (SELECT 1 FROM seen s WHERE s.transaction_id = t.transaction_id AND s.type = t.type) $$;
COMMENT ON FUNCTION pay.books_lost(uuid, int) IS 'กี่แถวที่เคยเห็นในบัญชีของผู้ให้บริการแล้วรอบนี้หายไป (0156)';
REVOKE ALL ON FUNCTION pay.books_missing_refunds(uuid), pay.books_lost(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.books_missing_refunds(uuid), pay.books_lost(uuid, int) TO chounngang_worker;

-- ---------- แก้บนฉบับที่ใช้อยู่ ----------
/* ไม่ตรงกับที่คาดไว้ก็หยุด (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO d FROM pg_constraint c WHERE c.conrelid = 'pay.team_alerts'::regclass AND c.conname = 'team_alerts_kind_check'; n := replace(d, $a$'money_in'::text$a$, $a$'money_in'::text, 'back'::text$a$);
  IF d IS NULL OR n = d THEN RAISE EXCEPTION 'team_alerts_kind_check is not as expected'; END IF;
  EXECUTE 'ALTER TABLE pay.team_alerts DROP CONSTRAINT team_alerts_kind_check, ADD CONSTRAINT team_alerts_kind_check ' || n;
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.runner_lanes()', $a$('told', interval '2 minutes'), $a$, $a$('told', interval '2 minutes'), ('told_ask', interval '10 minutes'), $a$),
    (2, 'pay.runner_quiet(text)', $a$  r record; v_quiet boolean := false;$a$, $a$  r record; v_quiet boolean := false; v_up timestamptz;$a$),
    (3, 'pay.runner_quiet(text)', $a$  FOR r IN SELECT CASE$a$, $a$  v_up := pay.watching(p_mode);   -- เงียบเพราะปิดเครื่องไว้ไม่ใช่งานค้าง (0156)
  FOR r IN SELECT CASE$a$),
    (4, 'pay.runner_quiet(text)', $a$AND b.beat_at <= clock_timestamp() - l.quiet_after GROUP BY$a$, $a$AND greatest(b.beat_at, v_up) <= clock_timestamp() - l.quiet_after GROUP BY$a$),
    (5, 'pay.alert_title(text)', $a$('money_in', $a$, $a$('back', 'งานเรื่องเงินกลับมาทำงานแล้ว', 'Payment work is running again'), ('money_in', $a$),
    (6, 'pay.match_books(uuid, uuid[])', $a$s.finished_at < r.created_at - interval '1 hour'$a$, $a$s.finished_at < r.created_at - interval '1 hour' AND s.id <> ALL (p_there)$a$),
    (7, 'booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz)', $a$  b booking.bookings; f record; v_id uuid;$a$, $a$  b booking.bookings; f record; v_id uuid; v_parts jsonb;$a$),
    (8, 'booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz)', $a$  INSERT INTO booking.fee_part_refunds ($a$, $a$  SELECT jsonb_agg(to_jsonb(x)) INTO v_parts FROM pay.card_parts(p_booking, p_amount) x;   -- ก่อนจดส่วนต่าง: ยอดที่คิดจากส่วนต่างที่จดแล้วเป็นของหลังคืน (0156)
  INSERT INTO booking.fee_part_refunds ($a$),
    (9, 'booking.refund_part(uuid, bigint, bigint, timestamptz, timestamptz)', $a$FROM pay.card_parts(p_booking, p_amount) x JOIN$a$, $a$FROM jsonb_to_recordset(v_parts) AS x (fee_charge_id uuid, amount bigint) JOIN$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
