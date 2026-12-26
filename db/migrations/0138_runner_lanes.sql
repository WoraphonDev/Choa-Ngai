-- 0138 ตัวทำงานเงิน (server/pay/runner.js) มีรอบของตัวเองต่อชนิดงาน แต่ละชนิดบอกว่าทำครบรอบเมื่อไร และเงียบได้นานเท่าไรก่อนเตือน (0125)
--   รับแจ้ง (told) และหยุดรับเงิน (stop) เงียบเกิน 2 นาที = เตือน · งานอื่นเกิน 10 นาทีเหมือนเดิม
--   ชนิดงานใหม่ต้องเพิ่มใน pay.runner_lanes ด้วย (server/test/money-lanes.test.js เทียบกับโค้ด)

ALTER TABLE pay.runner_beats ADD COLUMN lane text NOT NULL DEFAULT 'told' CHECK (lane ~ '^[a-z_]{2,30}$');
ALTER TABLE pay.runner_beats ALTER COLUMN lane DROP DEFAULT;
ALTER TABLE pay.runner_beats DROP CONSTRAINT runner_beats_mode_key;
ALTER TABLE pay.runner_beats ADD CONSTRAINT runner_beats_mode_lane_key UNIQUE (mode, lane);
COMMENT ON TABLE pay.runner_beats IS 'ตัวทำงานเงินทำครบรอบล่าสุดเมื่อไร 1 แถวต่อโหมดต่อชนิดงาน นับรวมทุกเครื่อง (0125, 0138) · ลูกค้าและร้านอ่านไม่ได้';
COMMENT ON COLUMN pay.runner_beats.lane IS 'ชนิดงาน เช่น told = รับแจ้ง · stop = หยุดรับเงิน (0138)';
GRANT INSERT (lane) ON pay.runner_beats TO chounngang_worker;

CREATE FUNCTION pay.runner_lanes() RETURNS TABLE (lane text, quiet_after interval) LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT x.lane, x.quiet_after FROM (VALUES ('told', interval '2 minutes'), ('stop', interval '2 minutes'), ('close', interval '10 minutes'), ('link', interval '10 minutes'), ('ask', interval '10 minutes'), ('nameless', interval '10 minutes'),
    ('plan', interval '10 minutes'), ('refund', interval '10 minutes'), ('follow', interval '10 minutes'), ('search', interval '10 minutes'), ('check', interval '10 minutes'), ('books', interval '10 minutes'), ('tell', interval '10 minutes'), ('alerts', interval '10 minutes')) AS x (lane, quiet_after) $$;
COMMENT ON FUNCTION pay.runner_lanes() IS 'ชนิดงานของตัวทำงานเงิน และเงียบได้นานเท่าไรก่อนเตือน (0138)';

/* งานที่ลูกค้ารออยู่ (told, stop) แจ้งแยกแต่ละชนิด · ที่เหลือแจ้งรวมเป็นเรื่องเดียว นับจากชนิดที่เงียบนานที่สุด · 1 ครั้งต่อการค้าง 1 ครั้ง */
CREATE OR REPLACE FUNCTION pay.runner_quiet(p_mode text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r record; v_quiet boolean := false;
BEGIN
  INSERT INTO pay.runner_beats (mode, lane) SELECT p_mode, l.lane FROM pay.runner_lanes() l ORDER BY l.lane ON CONFLICT (mode, lane) DO NOTHING;   -- ครั้งแรก: เริ่มนับจากนี้
  FOR r IN SELECT CASE WHEN b.lane IN ('told', 'stop') THEN 'runner_' || b.lane ELSE 'runner' END AS what, min(b.beat_at) AS since
             FROM pay.runner_beats b JOIN pay.runner_lanes() l ON l.lane = b.lane WHERE b.mode = p_mode AND b.beat_at <= clock_timestamp() - l.quiet_after GROUP BY 1 LOOP
    PERFORM pay.alert('stuck', r.what, p_mode || '|' || r.what || '|' || r.since);
    v_quiet := true;
  END LOOP;
  RETURN v_quiet;
END $$;
COMMENT ON FUNCTION pay.runner_quiet(text) IS 'ตัวทำงานเงินชนิดไหนเงียบนานเกินไหม ใช่แล้วเตือน 1 ครั้งต่อการค้าง 1 ครั้ง (0125, 0138)';
REVOKE ALL ON FUNCTION pay.runner_lanes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.runner_lanes() TO chounngang_worker;
