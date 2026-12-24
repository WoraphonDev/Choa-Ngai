-- 0081 ข้อความข้างราคา: "รวม VAT แล้ว" หรือ "ราคาสุทธิ" ตามร้าน (docs/FINANCE-PLAN.md)
--   ใบทะเบียน VAT อ่านได้เฉพาะเจ้าของร้าน (0079) แต่ลูกค้าต้องรู้ว่าราคามี VAT อยู่หรือไม่ และผู้จัดการร้านต้องรู้ตอนตั้งราคา
--   สองฟังก์ชันนี้จึงตอบแค่ ใช่/ไม่ใช่ ไม่บอกวันที่ ไฟล์ สถานะการตรวจ หรือข้อความจากทีมงาน
--     shop.vat_registered   ทุกคนถามได้: ทีมงานตรวจ ภ.พ.20 ผ่านแล้ว (approved) · ใบใหม่ที่รอตรวจไม่ทำให้เปลี่ยน (0080)
--     shop.vat_declared     เฉพาะทีมของร้านที่เปิดอยู่: ร้านแจ้งว่าจด VAT แล้ว รวมใบที่ยังรอตรวจ เพราะ VAT อยู่ในราคาตั้งแต่วันที่ร้านจด ไม่ใช่วันที่เราตรวจ
--   ไม่แตะข้อมูลและไม่เพิ่มคอลัมน์

BEGIN;

CREATE FUNCTION shop.vat_registered(p_shop uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM shop.vat_registrations v WHERE v.shop_id = p_shop AND v.status = 'approved' AND v.archived_at IS NULL)
$$;
COMMENT ON FUNCTION shop.vat_registered(uuid) IS 'ร้านจด VAT และทีมงานตรวจ ภ.พ.20 ผ่านแล้วหรือไม่ (0081) · ใช้กับข้อความข้างราคาที่ลูกค้าเห็น';

CREATE FUNCTION shop.vat_declared(p_shop uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_shop = app.shop_id() AND app.is_member()
     AND EXISTS (SELECT 1 FROM shop.vat_registrations v WHERE v.shop_id = p_shop AND v.archived_at IS NULL)
$$;
COMMENT ON FUNCTION shop.vat_declared(uuid) IS 'ร้านแจ้งว่าจด VAT แล้วหรือไม่ รวมใบที่ยังรอตรวจ (0081) · ตอบเฉพาะทีมของร้านที่เปิดอยู่ ใช้ในหน้ารุ่นรถและราคา';

REVOKE ALL ON FUNCTION shop.vat_registered(uuid), shop.vat_declared(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.vat_registered(uuid), shop.vat_declared(uuid) TO chounngang_app;

COMMIT;
