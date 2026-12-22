-- 0073 ตัวนับจำกัดความถี่ (0034) นับแบบหน้าต่างเลื่อน (แผนแก้ไข 22 ธ.ค. 2026 FIX-22)
--   เดิมนับเป็นช่วงเวลาคงที่: ลองครบโควตาตอนท้ายช่วง แล้วลองอีกครบโควตาตอนต้นช่วงถัดไป ได้สองเท่าในเวลาสั้น ๆ
--   ตอนนี้ rate_ok นับช่วงนี้ + ช่วงก่อนหน้าตามสัดส่วนเวลาที่ยังเหลือ (ประมาณหน้าต่างเลื่อน) จึงไม่มีรอยต่อให้ได้สองเท่า
--   rate_hit เก็บแถวไว้สองช่วง (เดิมช่วงเดียว) เพื่อให้ช่วงก่อนหน้ายังอยู่ตอนนับ
--   ไม่มีตารางหรือคอลัมน์ใหม่ · การกันยิงพร้อมกัน (ตรวจแล้วค่อยนับ) แก้ที่ server/routes/public.js ด้วยการล็อกต่อเลขการจอง

BEGIN;

CREATE OR REPLACE FUNCTION sys.rate_ok(p_key text, p_window_seconds int, p_max int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH w AS (SELECT to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds) AS b)
  SELECT coalesce((SELECT c.hits FROM sys.rate_counters c, w WHERE c.key = p_key AND c.bucket_start = w.b), 0)
       + coalesce((SELECT c.hits FROM sys.rate_counters c, w WHERE c.key = p_key AND c.bucket_start = w.b - make_interval(secs => p_window_seconds)), 0)
         * (1 - extract(epoch FROM now() - (SELECT b FROM w)) / p_window_seconds)
       < p_max $$;

CREATE OR REPLACE FUNCTION sys.rate_hit(p_key text, p_window_seconds int) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b timestamptz := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds); n int;
BEGIN
  INSERT INTO sys.rate_counters (key, bucket_start, hits, expires_at) VALUES (p_key, b, 1, b + make_interval(secs => 2 * p_window_seconds))
  ON CONFLICT (key, bucket_start) DO UPDATE SET hits = sys.rate_counters.hits + 1 RETURNING hits INTO n;
  IF random() < 0.02 THEN DELETE FROM sys.rate_counters WHERE expires_at < now(); END IF;
  RETURN n;
END $$;

COMMIT;
