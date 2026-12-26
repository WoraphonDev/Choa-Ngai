-- 0137 งานเบื้องหลังที่ส่งอีเมล (server/outbox.js) อ่านได้ว่าเรื่องร้องเรียนและคำเชิญเข้าทีมเป็นของร้านไหน
--   ใช้ใส่ชื่อร้านในลิงก์ไปเว็บร้านเท่านั้น จึงให้แค่ 2 คอลัมน์ ไม่เห็นเนื้อเรื่องหรืออีเมลของคนที่ถูกเชิญ
GRANT SELECT (id, shop_id) ON booking.complaints TO chounngang_worker;
GRANT SELECT (id, shop_id) ON shop.shop_invites TO chounngang_worker;
