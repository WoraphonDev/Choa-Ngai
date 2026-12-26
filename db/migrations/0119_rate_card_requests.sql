-- 0119 คำขอเรทการ์ดโฆษณาจากหน้าสิทธิพิเศษ (server/routes/ad-requests.js)
--   เก็บทุกคำขอ และส่งอีเมลถึงทีมงานใน transaction เดียวกัน · ลูกค้าและร้านอ่านไม่ได้
BEGIN;

CREATE TABLE ads.rate_card_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid REFERENCES core.users (id) ON DELETE SET NULL,
  brand text NOT NULL CHECK (length(btrim(brand)) BETWEEN 1 AND 120),
  contact_name text NOT NULL CHECK (length(btrim(contact_name)) BETWEEN 1 AND 100),
  email text NOT NULL CHECK (length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text CHECK (length(phone) <= 30),
  message text CHECK (length(message) <= 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE ads.rate_card_requests IS 'คำขอเรทการ์ดโฆษณาจากหน้าสิทธิพิเศษ (0119) · ส่งอีเมลถึงทีมงานพร้อมกับที่เก็บ';
COMMENT ON COLUMN ads.rate_card_requests.user_id IS 'บัญชีที่ส่งคำขอ · Null = ไม่ได้เข้าสู่ระบบ';
COMMENT ON COLUMN ads.rate_card_requests.brand IS 'แบรนด์หรือบริษัท';
COMMENT ON COLUMN ads.rate_card_requests.contact_name IS 'ชื่อผู้ติดต่อ';
COMMENT ON COLUMN ads.rate_card_requests.email IS 'อีเมลที่ทีมงานใช้ตอบกลับ ตัวพิมพ์เล็ก';
COMMENT ON COLUMN ads.rate_card_requests.phone IS 'เบอร์โทร (ไม่บังคับ)';
COMMENT ON COLUMN ads.rate_card_requests.message IS 'สิ่งที่อยากได้ (ไม่บังคับ)';
COMMENT ON COLUMN ads.rate_card_requests.archived_at IS 'เวลาที่เก็บออก (ไม่ลบจริง)';
COMMENT ON COLUMN ads.rate_card_requests.created_by IS 'ผู้สร้าง';
COMMENT ON COLUMN ads.rate_card_requests.created_at IS 'เวลาที่ส่งคำขอ';
COMMENT ON COLUMN ads.rate_card_requests.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN ads.rate_card_requests.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN ads.rate_card_requests.row_version IS 'เลขรุ่นของแถว กันการแก้ทับกัน';
CREATE INDEX rate_card_requests_email_idx ON ads.rate_card_requests (email, created_at);
CREATE INDEX rate_card_requests_user_id_idx ON ads.rate_card_requests (user_id);
CREATE TRIGGER rate_card_requests_touch BEFORE UPDATE ON ads.rate_card_requests FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE ads.rate_card_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON ads.rate_card_requests TO chounngang_worker;
GRANT SELECT ON ads.rate_card_requests TO chounngang_admin;
GRANT SELECT (role) ON core.platform_staff TO chounngang_worker;   -- ไม่ได้ตั้งอีเมลทีมงานไว้ ส่งถึง admin ทุกคน

COMMIT;
