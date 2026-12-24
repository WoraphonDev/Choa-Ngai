-- 0080 เปลี่ยนชื่อตามทะเบียนหรือเลขภาษี แล้ว ภ.พ.20 ที่ผ่านแล้วต้องไม่หายไปเพราะใบใหม่ที่ทีมงานส่งกลับ
--   เดิม (0079): มีใบอื่นที่ยังไม่ผ่านอยู่ ใบที่ผ่านแล้วถูกปิดเสมอ ถ้าใบอื่นนั้นถูกส่งกลับ (rejected) หรือยังเป็นร่าง
--   ร้านจึงไม่เหลือ VAT ที่ใช้ได้ และทีมงานไม่มีใบให้ตรวจ ทั้งที่หน้าจอบอกร้านว่าทีมงานจะตรวจใหม่
--   ตอนนี้: ใบใหม่รอตรวจอยู่ (submitted) = ปิดใบเดิม เหลือใบใหม่ให้ตรวจ (เหมือนเดิม)
--           ใบใหม่ถูกส่งกลับหรือเป็นร่าง   = ปิดใบใหม่ แล้วใบที่เคยผ่านกลับไปรอตรวจกับชื่อใหม่
--   แก้เฉพาะฟังก์ชัน ไม่แตะข้อมูล · ไฟล์ของใบที่ปิดยังอยู่ (ปิดแถว ไม่ลบ)

BEGIN;

CREATE OR REPLACE FUNCTION shop.recheck_business_parts() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE shop.payout_accounts SET status = 'submitted', submitted_at = now(), verified_by = NULL, verified_at = NULL
   WHERE shop_id = NEW.shop_id AND archived_at IS NULL AND status = 'approved';
  -- มี ภ.พ.20 ใบใหม่รอตรวจอยู่แล้ว: ใบเดิมปิดไป เหลือใบใหม่ให้ตรวจใบเดียว
  UPDATE shop.vat_registrations v SET archived_at = now()
   WHERE v.shop_id = NEW.shop_id AND v.archived_at IS NULL AND v.status = 'approved'
     AND EXISTS (SELECT 1 FROM shop.vat_registrations o WHERE o.shop_id = NEW.shop_id AND o.archived_at IS NULL AND o.status = 'submitted');
  -- ใบใหม่ถูกส่งกลับหรือยังเป็นร่าง: ปิดใบนั้น ใบที่เคยผ่านกลับไปรอตรวจแทน
  UPDATE shop.vat_registrations v SET archived_at = now()
   WHERE v.shop_id = NEW.shop_id AND v.archived_at IS NULL AND v.status IN ('draft', 'rejected')
     AND EXISTS (SELECT 1 FROM shop.vat_registrations o WHERE o.shop_id = NEW.shop_id AND o.archived_at IS NULL AND o.status = 'approved');
  UPDATE shop.vat_registrations SET status = 'submitted', submitted_at = now(), verified_by = NULL, verified_at = NULL
   WHERE shop_id = NEW.shop_id AND archived_at IS NULL AND status = 'approved';
  RETURN NULL;
END $$;

COMMENT ON FUNCTION shop.recheck_business_parts() IS 'ชื่อตามทะเบียนหรือเลขภาษีเปลี่ยน: บัญชีรับเงินและ VAT ที่อนุมัติแล้วกลับไปรอทีมงานตรวจ (0079, 0080)';

COMMIT;
