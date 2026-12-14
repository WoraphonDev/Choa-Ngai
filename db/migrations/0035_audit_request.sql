-- 0035 audit_log เก็บ IP และ user agent ของคนที่ทำ
-- เดิมมีคอลัมน์ ip และ user_agent แต่ไม่มีที่ไหนเติม · ตอนนี้ API ตั้ง app.ip และ app.user_agent ทุก transaction
-- (server/db.js withCtx และหลังบ้าน) แล้วค่าเริ่มต้นของคอลัมน์อ่านจากตรงนั้น ทุกจุดที่ insert ไม่ต้องแก้
-- งานเบื้องหลัง (worker) ไม่มีคำขอจากใคร: ค่าว่างเป็น NULL

-- IP ของคำขอนี้ · ค่าที่ไม่ใช่ IP (เช่น 'local' ตอนเทสต์) เป็น NULL ไม่ทำให้ insert พัง
CREATE OR REPLACE FUNCTION sys.request_ip() RETURNS inet
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN nullif(current_setting('app.ip', true), '')::inet;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION sys.request_user_agent() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT left(nullif(current_setting('app.user_agent', true), ''), 300) $$;

GRANT EXECUTE ON FUNCTION sys.request_ip(), sys.request_user_agent() TO chounngang_app, chounngang_worker, chounngang_admin;

ALTER TABLE sys.audit_log
  ALTER COLUMN ip SET DEFAULT sys.request_ip(),
  ALTER COLUMN user_agent SET DEFAULT sys.request_user_agent();

COMMENT ON COLUMN sys.audit_log.ip IS 'IP ของคนที่ทำ (จาก app.ip ที่ API ตั้งต่อคำขอ ตาม TRUST_PROXY)';
COMMENT ON COLUMN sys.audit_log.user_agent IS 'เบราว์เซอร์หรือแอปที่ใช้ (จาก app.user_agent ไม่เกิน 300 ตัวอักษร)';
