-- 0069 หลังบ้าน › ก่อนเปิดใช้จริง (docs/SYSTEM-CHECK.md "ก่อนเปิดใช้จริง" · แบบ B ใน output/design/go-live/)
--   หน้านี้อ่านสถานะอีเมลจากคิวส่ง (sys.outbox) ได้เฉพาะคอลัมน์ที่บอกว่าส่งแล้วหรือยัง ส่งไม่ได้เพราะอะไร
--   ไม่เห็น payload (อีเมลผู้รับ เนื้อหา รหัสผ่านครั้งเดียว) ไม่มีตารางใหม่

BEGIN;

GRANT SELECT (id, event_type, attempts, next_attempt_at, last_error, published_at, created_at) ON sys.outbox TO chounngang_admin;

COMMIT;
