-- 0098 ราคาที่ลูกค้าเห็นรวมค่าจองแล้ว (KickRent สเปก 3.4)
--   1) คำถามที่พบบ่อย 3 ข้อที่เคยบอกว่าไม่มีค่าจอง หรือไม่ต้องจ่ายอะไรตอนจอง
--      แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิมจาก 0063 / 0067 ดูแยกทีละภาษา: คำตอบที่ทีมงานแก้เองแล้วไม่ทับ
--   2) booking.find_booking_fee: หน้า "หาการจองของฉัน" (ไม่ล็อกอิน) บอกยอดรวมค่าจองได้
--      เป็นฟังก์ชันแยก ไม่แก้ booking.find_booking เดิม

BEGIN;

WITH said (code, lang, old, new) AS (VALUES
  ('price_includes', 'th', $z$รวมค่าเช่า หมวกกันน็อก 1 ใบ ประกัน พ.ร.บ. ภาษี และค่าธรรมเนียมทั้งหมด ไม่มีค่าธรรมเนียมการจอง เงินมัดจำจ่ายที่ร้านและได้คืนเมื่อคืนรถ$z$,
   $z$รวมค่าเช่า ค่าจอง (รวมค่าธรรมเนียมชำระเงินแล้ว) หมวกกันน็อก 1 ใบ ประกัน พ.ร.บ. และภาษี ค่าจองจ่ายออนไลน์ตอนจอง ค่าเช่าจ่ายที่ร้าน ส่วนเงินมัดจำจ่ายที่ร้านและได้คืนเมื่อคืนรถ$z$),
  ('price_includes', 'en', $z$Includes the rental, one helmet, compulsory insurance, taxes and all fees. No booking fee. The deposit is paid at the shop and refunded when you return the bike.$z$,
   $z$Includes the rental, the booking fee (payment charges included), one helmet, compulsory insurance and taxes. You pay the booking fee online when you book and the rental at the shop. The deposit is paid at the shop and refunded when you return the bike.$z$),
  ('price_includes', 'zh', $z$包含租金、一顶头盔、强制保险、税费及所有费用。无预订手续费。押金在店里支付，还车时退还。$z$,
   $z$包含租金、预订费（已含支付手续费）、一顶头盔、强制保险和税费。预订费在预订时在线支付，租金到店支付。押金在店里支付，还车时退还。$z$),
  ('pay_online', 'th', $z$แพ็กเกจยืดหยุ่นไม่ต้องจ่ายล่วงหน้า จ่ายที่ร้านตอนรับรถ ส่วนแพ็กเกจราคาพิเศษ (ถูกกว่าตามที่ร้านตั้ง เห็นในหน้าร้าน) ต้องชำระตอนจองและไม่คืนเงิน$z$,
   $z$จ่ายเฉพาะค่าจองตอนจอง ส่วนค่าเช่าของแพ็กเกจยืดหยุ่นจ่ายที่ร้านตอนรับรถ แพ็กเกจราคาพิเศษ (ถูกกว่าตามที่ร้านตั้ง เห็นในหน้าร้าน) ต้องชำระค่าเช่าตอนจองด้วยและไม่คืนเงิน$z$),
  ('pay_online', 'en', $z$The flexible package needs nothing up front: pay at the shop when you pick up. The special-price package (cheaper by what the shop sets, shown on its page) is paid when you book and is non-refundable$z$,
   $z$Only the booking fee. With the flexible package you pay the rental at the shop when you pick up. With the special-price package (cheaper by what the shop sets, shown on its page) you pay the rental when you book too, and it is non-refundable$z$),
  ('pay_online', 'zh', $z$灵活套餐无需预付，取车时在店里付款。特价套餐（优惠幅度由商家设定，显示在商家页面）在预订时付款，且不可退款。$z$,
   $z$预订时只需支付预订费。灵活套餐的租金在取车时到店支付。特价套餐（优惠幅度由商家设定，显示在商家页面）的租金也在预订时付款，且不可退款。$z$),
  ('pay_at_shop', 'th', $z$ไม่ต้อง ตอนนี้ทุกการจองจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง) การชำระเงินออนไลน์จะเปิดเร็วๆ นี้$z$,
   $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$),
  ('pay_at_shop', 'en', $z$No. For now every booking is paid at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop). Online payment is coming soon.$z$,
   $z$Only the booking fee, to confirm the booking. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$),
  ('pay_at_shop', 'zh', $z$不需要。目前所有预订都在取车时到店付款（现金、银行转账或 PromptPay，直接付给商家）。在线支付即将推出。$z$,
   $z$预订时只需支付预订费以确认预订。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$)
), row AS (
  SELECT f.id,
         max(s.new) FILTER (WHERE s.lang = 'th' AND f.answer_th = s.old) AS th,
         max(s.new) FILTER (WHERE s.lang = 'en' AND f.answer_en = s.old) AS en,
         max(s.new) FILTER (WHERE s.lang = 'zh' AND f.answer_zh = s.old) AS zh
  FROM content.faqs f JOIN said s ON s.code = f.code GROUP BY f.id
)
UPDATE content.faqs f SET answer_th = coalesce(row.th, f.answer_th), answer_en = coalesce(row.en, f.answer_en), answer_zh = coalesce(row.zh, f.answer_zh),
       updated_at = now(), row_version = f.row_version + 1
FROM row WHERE row.id = f.id AND (row.th IS NOT NULL OR row.en IS NOT NULL OR row.zh IS NOT NULL);

-- ค่าจองเป็นสตางค์ของการจองที่หมายเลขและ hash ของ PIN ตรงกัน (หลักฐานเดียวกับ find_booking) · Null = ไม่พบ หรือการจองก่อนมีค่าจอง
-- ร้านเรียกแล้วได้ Null เสมอ: ยอดค่าจองไม่ออกทางฝั่งร้าน (ร้านรู้ PIN ตอนส่งมอบรถ)
CREATE FUNCTION booking.find_booking_fee(p_ref text, p_pin_hash text) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT f.fee_amount FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL AND app.shop_id() IS NULL $$;
REVOKE ALL ON FUNCTION booking.find_booking_fee(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.find_booking_fee(text, text) TO chounngang_app;
COMMENT ON FUNCTION booking.find_booking_fee(text, text) IS 'ค่าจอง (สตางค์) เมื่อหมายเลขการจองและ hash ของ PIN ตรงกัน (หาการจองโดยไม่เข้าสู่ระบบ 0098) · ใช้คู่กับ find_booking';

COMMIT;
