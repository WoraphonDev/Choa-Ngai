-- 0107 เกณฑ์ป้ายร้านและคำถามที่พบบ่อยหลังมีส่วนที่เกินวันต่อฟรี: ป้ายร้านนับส่วนที่เกินวันต่อฟรีเป็นการเช่าเดียวกับการจองแรก (KickRent รอบ 1 ชุดที่ 5 · สเปกข้อ 3.1)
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

-- คำถามที่พบบ่อย: เช่าต่อหลังรับรถ (ข้อความเดียวกับ src/data/faqs.js · 0105 แก้คำตอบชุดเดียวกันก่อนหน้านี้)
INSERT INTO content.faqs (code, group_code, question_th, question_en, question_zh, answer_th, answer_en, answer_zh, status, published_at, sort_order)
VALUES ('extend_rental', 'payment', $z$รับรถแล้ว อยากเช่าต่อทำอย่างไร$z$, $z$Can I keep the bike longer after pick-up?$z$, $z$取车后可以续租吗？$z$,
  $z$ได้ หลังรับรถและก่อนถึงเวลาคืนรถ เปิดหน้าการจองแล้วกด "ขอเช่าต่อ" หน้านั้นบอกจำนวนวันต่อฟรีที่เหลือ ซึ่งไม่เสียค่าจองเพิ่ม เมื่อร้านยืนยันแล้ววันคืนรถจะเปลี่ยนทันที ถ้าต่อเกินวันฟรี จ่ายค่าจองเฉพาะวันที่เกินในเว็บ โดยเห็นยอดก่อนกด วันที่เกินยกเลิกหรือเปลี่ยนวันไม่ได้ และไม่คืนค่าจอง ค่าเช่าของวันที่ต่อทั้งหมดจ่ายที่ร้าน$z$,
  $z$Yes, after pick-up and before your return time. Open your booking and choose "Ask for more days". It shows how many free extra days you have left, with no extra booking fee. Your return time changes as soon as the shop agrees. To go past the free days, you pay a booking fee here for those days only, and you see the amount first. Those days cannot be cancelled or moved, and their booking fee is not refunded. You pay the rental for all the added days at the shop.$z$,
  $z$可以，须在取车后、还车时间之前。打开您的预订并选择续租，页面会显示剩余的免费续租天数，这些天数无需再付预订费。商家同意后，还车时间立即更新。如需超出免费天数，只需在网站上为超出的天数支付预订费，付款前会显示金额。超出的天数不能取消或更改日期，预订费不予退还。所有续租天数的租金均在店内支付。$z$, 'published', now(), 5)
ON CONFLICT (code) DO NOTHING;

COMMIT;
