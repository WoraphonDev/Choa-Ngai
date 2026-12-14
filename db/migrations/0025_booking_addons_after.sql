-- 0025 ขายเพิ่มตอนจองและหลังจอง · เขียนเอง (เหมือน 0013–0015, 0017, 0020, 0024)
-- 1) booking.bookings.arrival_note: เที่ยวบินหรือเที่ยวเรือที่ลูกค้ามาถึง (ไม่บังคับ) ใช้คู่กับการส่งรถถึงที่พัก
--    ร้านดูเวลามาถึงจริงถ้าเครื่องบินหรือเรือล่าช้า
-- 2) ลูกค้าเพิ่มบริการเสริมในการจองที่ยืนยันแล้วได้จนถึง 2 ชั่วโมงก่อนรับรถ (POST /api/bookings/:ref/addons)
--    จ่ายที่ร้านตอนรับรถ: ยอดเพิ่มเข้า addons_amount, total_amount และ pay_at_shop_amount · pay_now_amount ไม่เปลี่ยน
--    ใช้สิทธิ์เดิมของลูกค้า (insert booking_addons และ update bookings ของตัวเองได้อยู่แล้วตาม RLS)
-- 3) booking.booking_events.kind เพิ่ม 'addons_added'

ALTER TABLE booking.bookings ADD COLUMN IF NOT EXISTS arrival_note text CHECK (length(arrival_note) <= 120);
COMMENT ON COLUMN booking.bookings.arrival_note IS 'เที่ยวบินหรือเที่ยวเรือที่มาถึง (ไม่บังคับ) ใช้กับการส่งรถถึงที่พัก (0025)';

ALTER TABLE booking.booking_events DROP CONSTRAINT IF EXISTS booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created', 'dates_changed', 'cancelled', 'picked_up', 'returned',
  'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled', 'conflict_escalated', 'moved', 'addons_added'));
