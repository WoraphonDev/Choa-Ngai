-- 0042 passkey ของทีมงานหลังบ้าน (server/better-auth.js guardStaffPasskeys, noteStaffPasskey)
-- หลังบ้านเข้าได้ด้วย passkey เท่านั้น แต่เดิมใครที่เข้าอีเมลของทีมงานได้ ก็เข้าเว็บด้วยรหัสทางอีเมล แล้วเพิ่ม passkey ของตัวเอง
-- เพื่อเปิดหลังบ้านได้ · ตอนนี้ทีมงานที่มี passkey อยู่แล้ว เพิ่มหรือลบ passkey ได้เฉพาะจาก session ที่เข้าด้วย passkey
-- และทุกครั้งที่ passkey ของทีมงานเปลี่ยน ระบบบันทึกลง sys.audit_log และส่งอีเมลบอกเจ้าของบัญชี
-- การเข้าสู่ระบบทำงานเป็น role worker จึงต้องอ่านได้ว่าใครอยู่ในทีม · โครงตารางไม่เปลี่ยน เพิ่มเฉพาะสิทธิ์

GRANT SELECT (user_id, archived_at) ON core.platform_staff TO chounngang_worker;
