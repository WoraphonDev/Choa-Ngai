-- 0041 หน้าทีมงานหลังบ้าน (/admin/#/staff, server/admin/staff.js): ทีมงานระดับ admin เพิ่มคน เปลี่ยนบทบาท แก้หมายเหตุ
-- และเอาคนออกจากทีมได้เองจากหลังบ้าน (ก่อนหน้านี้ต้องแก้ด้วย SQL) · ทุกการเปลี่ยนลง sys.audit_log พร้อมเหตุผล
-- เอาออก = ใส่ archived_at (ไม่ลบแถว) ซึ่ง session.js เช็กทุกคำขอ คนนั้นจึงหลุดจากหลังบ้านทันที
-- โครงตารางไม่เปลี่ยน (ตรงมาตรฐานแล้วตั้งแต่ 0036) เพิ่มเฉพาะสิทธิ์ของ role หลังบ้าน

-- 1) role หลังบ้านเขียนได้เฉพาะคอลัมน์ที่หน้านี้ใช้ (created_by, updated_by, row_version มาจาก default และ sys.touch_row)
GRANT INSERT (user_id, role, note) ON core.platform_staff TO chounngang_admin;
GRANT UPDATE (role, note, archived_at) ON core.platform_staff TO chounngang_admin;

-- 2) อ่านได้ว่าแต่ละคนมี passkey กี่อัน (ต้องมีถึงเข้าหลังบ้านได้) และเข้าสู่ระบบล่าสุดเมื่อไร · ไม่ให้อ่าน public key หรือ token
GRANT SELECT ("userId") ON auth.passkey TO chounngang_admin;
GRANT SELECT ("createdAt") ON auth.session TO chounngang_admin;
