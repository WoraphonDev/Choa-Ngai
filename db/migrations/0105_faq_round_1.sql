-- 0105 คำถามที่พบบ่อยให้ตรงกับรอบ 1 (KickRent สเปก 3.2, 3.3, 3.9)
--   guaranteed    ยืนยันเมื่อจ่ายค่าจองแล้ว ไม่ใช่ทันทีที่กดจอง
--   pay_online    แพ็กเกจราคาพิเศษเลิกขายแล้ว ค่าเช่าทุกการจองจ่ายที่ร้าน
--   cancel_free   ยกเลิกช้าเสียแค่ค่าจอง ร้านไม่คิดค่ายกเลิก
--   change_dates  เปลี่ยนได้ก่อนหมดเวลายกเลิกฟรีเท่านั้น และอาจมีส่วนต่างค่าจอง
-- แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิม (0063, 0067, 0098) ดูแยกทีละภาษา: คำตอบที่ทีมงานแก้เองแล้วไม่ทับ เหมือน 0098
-- {booking.hold_minutes} เป็นค่าตั้งค่ากลาง หน้าช่วยเหลือเติมให้ตอนแสดง (src/data/faqs.js)

BEGIN;

WITH said (code, lang, old, new) AS (VALUES
  ('guaranteed', 'th', $z$ได้ ทุกการจองยืนยันทันทีจากจำนวนรถว่างของร้าน คุณจะได้หมายเลขการจองและรหัส PIN ไว้แจ้งร้านตอนรับรถ$z$,
   $z$ได้ เมื่อจ่ายค่าจองแล้ว การจองยืนยันทันทีจากจำนวนรถว่างของร้าน ระบบกันรถไว้ให้ {booking.hold_minutes} นาทีระหว่างที่คุณจ่าย แล้วคุณจะได้หมายเลขการจองและรหัส PIN ไว้แจ้งร้านตอนรับรถ ถ้าร้านจัดรถให้ไม่ได้ คุณย้ายไปร้านอื่นได้โดยไม่เสียค่าจองเพิ่ม หรือยกเลิกและได้ค่าจองคืนเต็มจำนวน$z$),
  ('guaranteed', 'en', $z$Yes. Every booking is confirmed instantly from the shop's live availability. You get a booking number and a PIN to give the shop at pick-up.$z$,
   $z$Yes. Once you pay the booking fee, your booking is confirmed at once from the shop's live availability. We hold the bikes for {booking.hold_minutes} minutes while you pay, and then you get a booking number and a PIN to give the shop at pick-up. If the shop can't provide the bike, you can move to another shop with no extra booking fee, or cancel and get the booking fee back in full.$z$),
  ('guaranteed', 'zh', $z$是的。每笔预订都按商家的实时库存即时确认。您会收到预订编号和一个 PIN 码，取车时交给商家。$z$,
   $z$是的。支付预订费后，预订会按商家的实时库存立即确认。付款期间我们为您保留车辆 {booking.hold_minutes} 分钟，付款后您会收到预订编号和一个 PIN 码，取车时交给商家。如果商家无法提供车辆，您可以换到其他商家而无需再付预订费，或取消并获得预订费全额退款。$z$),
  ('pay_online', 'th', $z$จ่ายเฉพาะค่าจองตอนจอง ส่วนค่าเช่าของแพ็กเกจยืดหยุ่นจ่ายที่ร้านตอนรับรถ แพ็กเกจราคาพิเศษ (ถูกกว่าตามที่ร้านตั้ง เห็นในหน้าร้าน) ต้องชำระค่าเช่าตอนจองด้วยและไม่คืนเงิน$z$,
   $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$),
  ('pay_online', 'en', $z$Only the booking fee. With the flexible package you pay the rental at the shop when you pick up. With the special-price package (cheaper by what the shop sets, shown on its page) you pay the rental when you book too, and it is non-refundable$z$,
   $z$Only the booking fee, to confirm the booking. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$),
  ('pay_online', 'zh', $z$预订时只需支付预订费。灵活套餐的租金在取车时到店支付。特价套餐（优惠幅度由商家设定，显示在商家页面）的租金也在预订时付款，且不可退款。$z$,
   $z$预订时只需支付预订费以确认预订。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$),
  ('cancel_free', 'th', $z$แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถตามที่แต่ละร้านตั้ง เวลาที่แน่นอนและค่าธรรมเนียมหลังจากนั้นแสดงใต้แพ็กเกจในหน้าร้านและในใบยืนยัน$z$,
   $z$ยกเลิกฟรีได้จนถึงเวลาที่แต่ละร้านตั้งไว้ก่อนรับรถ และได้ค่าจองคืนเต็มจำนวน เวลาที่แน่นอนแสดงในหน้าร้านและในใบยืนยัน หลังจากนั้นยกเลิกได้แต่ไม่คืนค่าจอง ร้านไม่คิดค่ายกเลิก$z$),
  ('cancel_free', 'en', $z$The flexible package cancels free up to a time each shop sets before pick-up. The exact time, and the fee after it, show under the package on the shop page and in your confirmation$z$,
   $z$You can cancel for free up to the time each shop sets before pick-up, and the booking fee is refunded in full. The exact time shows on the shop page and in your confirmation. After that you can still cancel, but the booking fee is not refunded. The shop charges no cancellation fee.$z$),
  ('cancel_free', 'zh', $z$灵活套餐可在取车前商家设定的时间之前免费取消。具体时间及之后的费用，显示在商家页面的套餐下方和您的确认单中。$z$,
   $z$在每家商家设定的取车前截止时间之前可以免费取消，预订费全额退还。具体时间显示在商家页面和您的确认单中。之后仍可取消，但预订费不予退还。商家不收取取消费。$z$),
  ('change_dates', 'th', $z$ได้ ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและคำนวณราคาใหม่ให้ก่อนยืนยัน$z$,
   $z$ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลง ให้ยกเลิกแล้วจองใหม่$z$),
  ('change_dates', 'en', $z$Yes. In My bookings, choose "Change dates". We check availability and work out the new price before you confirm.$z$,
   $z$Yes, before pick-up and while you can still cancel for free. In My bookings, choose "Change dates". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down, cancel and book again.$z$),
  ('change_dates', 'zh', $z$可以。在“我的预订”中选择“更改日期”。我们会先确认是否有车并算出新价格，再由您确认。$z$,
   $z$可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少，请取消后重新预订。$z$)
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

COMMIT;
