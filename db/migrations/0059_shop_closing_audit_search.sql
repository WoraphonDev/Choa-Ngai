-- 0059 ปิดร้านถาวร (A10 B) และค้นประวัติการแก้ไข (A9 B) · docs/CONTENT-AUDIT.md · mockup output/design/close-shop-audit-search
--
-- ปิดร้านถาวร: ทีมงานเลือก "ปิดทันที" (ยกเลิกการจองที่ยังไม่ถึงวันรับรถ แล้วร้านเป็น closed) หรือ "หยุดรับจองใหม่ แล้วปิดเอง"
-- (ร้านเป็น closing: หายจากผลค้นหาและจองใหม่ไม่ได้ เพราะทุกที่ที่ลูกค้าเห็นร้านใช้ status = 'active' อยู่แล้ว
--  การจองที่มีอยู่เดินต่อ เมื่อไม่เหลือการจองที่ยังไม่จบ งานเบื้องหลัง (server/reminders.js closeShops) เปลี่ยนเป็น closed เอง)
-- ระหว่าง closing ทีมงานยกเลิกการปิดได้ ร้านที่ปิดแล้ว admin เปิดคืนได้

ALTER TABLE shop.shops DROP CONSTRAINT shops_status_check;
ALTER TABLE shop.shops ADD CONSTRAINT shops_status_check CHECK (status IN ('pending', 'active', 'suspended', 'closing', 'closed'));

ALTER TABLE shop.shops
  ADD COLUMN closing_since timestamptz,
  ADD COLUMN closes_on date,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN close_reason text CONSTRAINT shops_close_reason_len_check CHECK (length(close_reason) BETWEEN 5 AND 500),
  ADD COLUMN close_reminded_on date;
COMMENT ON COLUMN shop.shops.closing_since IS 'เวลาที่ทีมงานสั่งหยุดรับจองเพื่อปิดร้าน (status closing) · ว่าง = ไม่ได้กำลังปิด';
COMMENT ON COLUMN shop.shops.closes_on IS 'วันที่คาดว่าร้านจะปิด = วันคืนรถของการจองสุดท้ายที่ยังไม่จบ (เวลาไทย) · งานเบื้องหลังปรับตามการจองที่เหลือ';
COMMENT ON COLUMN shop.shops.closed_at IS 'เวลาที่ร้านปิดถาวร (status closed) · ว่างเมื่อเปิดคืน';
COMMENT ON COLUMN shop.shops.close_reason IS 'เหตุผลที่ปิดร้าน 5–500 ตัวอักษร ส่งให้เจ้าของร้านในอีเมลและแสดงในแถบบนเว็บร้าน';
COMMENT ON COLUMN shop.shops.close_reminded_on IS 'วันที่ส่งอีเมลเตือน 7 วันก่อนร้านปิด · กันส่งซ้ำ';

GRANT UPDATE (closing_since, closes_on, closed_at, close_reason, close_reminded_on) ON shop.shops TO chounngang_admin, chounngang_worker;

-- เว็บร้านต้องรู้ว่ากำลังปิดหรือปิดแล้ว วันไหน และเพราะอะไร (แถบบนเว็บร้าน)
DROP FUNCTION app.my_shops();
CREATE FUNCTION app.my_shops() RETURNS TABLE (shop_id uuid, slug text, name_th text, status text, role text,
                                              suspended_at timestamptz, suspended_reason text,
                                              closes_on text, closed_at timestamptz, close_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT s.id, s.slug, s.name_th, s.status, m.role, a.created_at, a.reason,
          CASE WHEN s.status = 'closing' THEN s.closes_on::text END, CASE WHEN s.status = 'closed' THEN s.closed_at END,
          CASE WHEN s.status IN ('closing', 'closed') THEN s.close_reason END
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
COMMENT ON FUNCTION app.my_shops() IS 'ร้านที่ผู้ใช้เป็นสมาชิก พร้อมบทบาท · ร้านที่ถูกระงับได้เวลาและเหตุผลของการระงับครั้งล่าสุดจาก sys.audit_log (ไม่ส่งคอลัมน์อื่นของประวัติ) · ร้านที่กำลังปิดหรือปิดแล้วได้วันปิดและเหตุผล (0059)';

-- ค้นประวัติการแก้ไข: แต่ละรายการอยู่กลุ่มไหน (ตัวกรอง "เรื่อง") และใครทำ (ตัวกรอง "ใคร") ใช้ทั้งกรองและนับ
CREATE FUNCTION sys.audit_kind(p_action text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS
$$ SELECT CASE
     WHEN p_action LIKE 'shop.commission%' THEN 'commission'
     WHEN p_action IN ('shop.suspend', 'shop.reinstate', 'shop.closing', 'shop.closing_cancel', 'shop.close', 'shop.reopen',
                       'shop.create', 'shop.request_open', 'shop.open', 'shop.return', 'shop.archive', 'shop.promote') THEN 'status'
     WHEN split_part(p_action, '.', 1) IN ('business', 'charge_draft', 'invoice', 'payout') THEN 'money'
     WHEN split_part(p_action, '.', 1) IN ('booking', 'tour_booking') THEN 'booking'
     WHEN split_part(p_action, '.', 1) IN ('inventory', 'fleet', 'long_stay', 'bike', 'pms', 'package') THEN 'fleet'
     WHEN split_part(p_action, '.', 1) IN ('shop', 'photo', 'tour') THEN 'shop'
     WHEN split_part(p_action, '.', 1) IN ('complaint', 'customer') THEN 'complaint'
     WHEN split_part(p_action, '.', 1) IN ('review', 'question', 'tip') THEN 'content'
     WHEN split_part(p_action, '.', 1) = 'application' THEN 'application'
     ELSE 'team' END $$;
COMMENT ON FUNCTION sys.audit_kind(text) IS 'กลุ่มของรายการในประวัติการแก้ไข (0059): commission status money booking fleet shop complaint content application team (ทีมและตั้งค่า)';

CREATE FUNCTION sys.audit_who(p_program text, p_entity_type text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS
$$ SELECT CASE
     WHEN p_program = 'api:admin' OR p_entity_type = 'core.platform_staff' THEN 'team'
     WHEN p_program = 'api:partner' THEN 'shop'
     WHEN p_program IN ('api:customer', 'api:me', 'api:account', 'api:auth') THEN 'customer'
     ELSE 'system' END $$;
COMMENT ON FUNCTION sys.audit_who(text, text) IS 'ใครทำรายการในประวัติการแก้ไข (0059): team หลังบ้าน · shop เว็บร้าน · customer เว็บลูกค้าและบัญชี · system งานเบื้องหลัง';
GRANT EXECUTE ON FUNCTION sys.audit_kind(text), sys.audit_who(text, text) TO chounngang_admin;

CREATE INDEX audit_log_created_at_idx ON sys.audit_log (created_at DESC, id DESC);
