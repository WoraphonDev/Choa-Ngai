-- 0034 นับครั้งที่ลองค้นหาการจอง (เลขการจอง + PIN) ใน Postgres แทนหน่วยความจำของแต่ละเครื่อง
-- เดิมนับในเครื่อง API: มีหลายเครื่องก็ลองได้หลายเท่า และรีสตาร์ทแล้วนับใหม่ (server/lib/limit.js)
-- นับเป็นช่วงเวลาคงที่ (bucket) ต่อ key · key เป็น hash ของเลขการจองหรือ IP ไม่เก็บค่าจริง
-- ตารางเทคนิค: ไม่มี footer มาตรฐาน (archived_at created_by ...) เพราะไม่ใช่ข้อมูลของใคร แถวเก่าลบทิ้งเอง

CREATE TABLE sys.rate_counters (
  id uuid NOT NULL DEFAULT uuidv7(),
  key text NOT NULL,
  bucket_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rate_counters_pkey PRIMARY KEY (id),
  CONSTRAINT rate_counters_key_bucket_key UNIQUE (key, bucket_start),
  CONSTRAINT rate_counters_key_check CHECK (length(key) <= 200),
  CONSTRAINT rate_counters_hits_check CHECK (hits >= 0)
);
CREATE INDEX rate_counters_expires_idx ON sys.rate_counters (expires_at);
COMMENT ON TABLE sys.rate_counters IS 'ตัวนับจำกัดความถี่ (ค้นหาการจองด้วย PIN) ต่อ key ต่อช่วงเวลา ใช้ร่วมกันทุกเครื่อง API';

-- ยังไม่เกินไหม (ไม่นับเพิ่ม)
CREATE FUNCTION sys.rate_ok(p_key text, p_window_seconds int, p_max int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT hits < p_max FROM sys.rate_counters
                   WHERE key = p_key AND bucket_start = to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds)), true) $$;

-- นับเพิ่มหนึ่งครั้ง → จำนวนในช่วงนี้ · บางครั้งลบแถวที่หมดอายุไปด้วย
CREATE FUNCTION sys.rate_hit(p_key text, p_window_seconds int) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b timestamptz := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds); n int;
BEGIN
  INSERT INTO sys.rate_counters (key, bucket_start, hits, expires_at) VALUES (p_key, b, 1, b + make_interval(secs => p_window_seconds))
  ON CONFLICT (key, bucket_start) DO UPDATE SET hits = sys.rate_counters.hits + 1 RETURNING hits INTO n;
  IF random() < 0.02 THEN DELETE FROM sys.rate_counters WHERE expires_at < now(); END IF;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION sys.rate_ok(text, int, int), sys.rate_hit(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sys.rate_ok(text, int, int), sys.rate_hit(text, int) TO chounngang_app;
-- worker: ล้างแถวหมดอายุตามรอบ และเทสต์ใช้ล้างตัวนับก่อนเริ่ม
GRANT SELECT, DELETE ON sys.rate_counters TO chounngang_worker;
