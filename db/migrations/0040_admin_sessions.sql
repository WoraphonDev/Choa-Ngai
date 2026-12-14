-- 0040 หลังบ้านใช้ session ของตัวเอง (docs/FINANCE-PLAN.md ข้อ 3: หลังบ้านอยู่โดเมนย่อยของตัวเอง session ไม่ใช้ร่วมกับฝั่งลูกค้า)
-- แต่ละ session จำว่าเข้าสู่ระบบจากเว็บไหน: 'admin' เมื่อหน้าที่กดเข้าสู่ระบบอยู่ที่ ADMIN_URL (server/better-auth.js ดูจาก Origin)
-- 'site' สำหรับเว็บลูกค้าและเว็บร้าน · เมื่อตั้ง ADMIN_URL หลังบ้าน (server/admin/session.js) รับเฉพาะ session 'admin'
-- คุกกี้ของแต่ละโดเมนไม่ถูกส่งข้ามกันอยู่แล้ว (ไม่ได้ตั้ง domain ของคุกกี้) คอลัมน์นี้กันอีกชั้น เช่น token แบบ Bearer ที่ได้มาจากเว็บลูกค้า
-- auth.session เป็นตารางของ Better Auth (ชื่อคอลัมน์แบบ camelCase ของมัน) จึงไม่อยู่ใน scripts/data-dictionary/tables.py เหมือน "signInMethod" (0013)

ALTER TABLE auth.session ADD COLUMN "signInApp" text DEFAULT 'site' NOT NULL;
ALTER TABLE auth.session ADD CONSTRAINT "session_signInApp_check" CHECK ("signInApp" IN ('site', 'admin'));
COMMENT ON COLUMN auth.session."signInApp" IS 'เว็บที่เข้าสู่ระบบ: site (ลูกค้าและร้าน) หรือ admin (หน้าที่อยู่ที่ ADMIN_URL) · เมื่อตั้ง ADMIN_URL หลังบ้านรับเฉพาะ admin · Default: site';

GRANT SELECT ("signInApp") ON auth.session TO chounngang_admin;
