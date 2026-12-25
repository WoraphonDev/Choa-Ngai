-- 0107 เกณฑ์ป้ายร้านนับส่วนที่เกินวันต่อฟรีเป็นการเช่าเดียวกับการจองแรก (KickRent รอบ 1 ชุดที่ 5 · สเปกข้อ 3.1)
--   เหมือน 0102 เพิ่มเงื่อนไขเดียว: ไม่นับแถวของส่วนที่เกิน (0100) · ครบกำหนดคืนใช้ return_at ของการจองแรก ซึ่งเป็นวันคืนล่าสุดของทั้งการเช่าอยู่แล้ว

BEGIN;

CREATE OR REPLACE VIEW booking.shop_rentals AS
SELECT b.id AS booking_id, b.shop_id, b.ref_no,
       coalesce(f.paid_at, b.created_at) AS confirmed_at,
       b.return_at AS due_at,
       CASE WHEN b.status = 'returned' THEN b.returned_at END AS returned_at,
       EXISTS (SELECT 1 FROM booking.team_returns t WHERE t.booking_id = b.id AND t.archived_at IS NULL) AS returned_by_team,
       b.cannot_supply_at,
       (b.status = 'picked_up' OR (b.status = 'confirmed' AND b.cannot_supply_at IS NULL)) AS not_back
  FROM booking.bookings b LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
 WHERE NOT b.unconfirmed AND b.archived_at IS NULL AND b.rental_id IS NULL;
COMMENT ON VIEW booking.shop_rentals IS 'การเช่าของร้านสำหรับเกณฑ์ป้าย (0102, 0107): ยืนยันเมื่อ ครบกำหนดคืนเมื่อ คืนเมื่อ · not_back = ยังไม่มีใครกดคืนรถ · ส่วนที่เกินวันต่อฟรีไม่นับเป็นอีกครั้ง';

COMMIT;
