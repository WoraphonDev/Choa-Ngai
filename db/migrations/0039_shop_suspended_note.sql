-- 0039 ร้านที่ถูกระงับเห็นว่าถูกระงับเมื่อไรและเพราะอะไร (แถบแจ้งในเว็บร้าน /partner/)
-- เหตุผลอยู่ใน sys.audit_log (action 'shop.suspend' ที่หลังบ้านเขียนตอนกดระงับ) ซึ่ง chounngang_app อ่านไม่ได้
-- และไม่ควรอ่านได้ทั้งแถว (มี IP และเบราว์เซอร์ของทีมงาน) app.my_shops() จึงส่งให้แค่เวลาและเหตุผลของการระงับครั้งล่าสุด
-- เฉพาะร้านที่ผู้เรียกเป็นสมาชิก และเฉพาะตอนที่ร้านยังถูกระงับอยู่ (ร้านอื่นได้ null)

DROP FUNCTION app.my_shops();
CREATE FUNCTION app.my_shops() RETURNS TABLE (shop_id uuid, slug text, name_th text, status text, role text,
                                              suspended_at timestamptz, suspended_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT s.id, s.slug, s.name_th, s.status, m.role, a.created_at, a.reason
   FROM shop.shop_members m JOIN shop.shops s ON s.id = m.shop_id
   LEFT JOIN LATERAL (
     SELECT l.created_at, l.reason FROM sys.audit_log l
     WHERE l.shop_id = s.id AND l.action = 'shop.suspend' AND l.entity_type = 'shop.shops'
     ORDER BY l.created_at DESC, l.id DESC LIMIT 1
   ) a ON s.status = 'suspended'
   WHERE m.user_id = app.user_id() AND m.archived_at IS NULL AND s.archived_at IS NULL
   ORDER BY s.name_th $$;
REVOKE ALL ON FUNCTION app.my_shops() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_shops() TO chounngang_app;
COMMENT ON FUNCTION app.my_shops() IS 'ร้านที่ผู้ใช้เป็นสมาชิก พร้อมบทบาท · ร้านที่ถูกระงับได้เวลาและเหตุผลของการระงับครั้งล่าสุดจาก sys.audit_log (ไม่ส่งคอลัมน์อื่นของประวัติ)';

-- ใช้ index audit_log_shop_id_created_at_idx ที่มีอยู่แล้ว (ประวัติของร้านเดียวมีไม่กี่แถว)
