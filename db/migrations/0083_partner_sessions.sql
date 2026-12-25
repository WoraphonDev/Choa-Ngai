-- 0083 เว็บร้านล็อกอินแยกจากเว็บลูกค้า (KickRent ข้อ 3.12: เว็บร้านอยู่ที่ partner. ของตัวเอง)
-- "signInApp" (0040) มีค่าเพิ่ม: 'partner' = เข้าสู่ระบบที่เว็บร้าน (PARTNER_URL, server/lib/partner-site.js)
-- API ของร้านรับเฉพาะ session 'partner' และ session 'partner' เปิดข้อมูลฝั่งลูกค้าหรือหลังบ้านไม่ได้ แม้ส่งเป็น Bearer token
-- session เดิมเป็น 'site' ทั้งหมด: ร้านที่เข้าสู่ระบบไว้ที่เว็บหลักต้องเข้าสู่ระบบที่เว็บร้านใหม่หนึ่งครั้ง ด้วยบัญชีเดิม

ALTER TABLE auth.session DROP CONSTRAINT "session_signInApp_check";
ALTER TABLE auth.session ADD CONSTRAINT "session_signInApp_check" CHECK ("signInApp" IN ('site', 'admin', 'partner'));
COMMENT ON COLUMN auth.session."signInApp" IS 'เว็บที่เข้าสู่ระบบ: site (เว็บลูกค้า และเว็บร้านเมื่อไม่ได้ตั้ง PARTNER_URL), partner (เว็บร้านที่ PARTNER_URL) หรือ admin (หน้าที่อยู่ที่ ADMIN_URL) · แต่ละเว็บรับเฉพาะ session ของตัวเอง · Default: site';
