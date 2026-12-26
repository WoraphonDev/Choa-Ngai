-- 0144 หน้าช่วยเหลือ "เปลี่ยนวันได้ไหม": จ่ายด้วยบัตร คืนส่วนต่างเข้าบัตร (0143 · ข้อความเดียวกับ src/data/faqs.js)
-- แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิม (0114) ดูแยกทีละภาษา: คำตอบที่ทีมงานแก้เองแล้วไม่ทับ

BEGIN;

WITH said (code, lang, old, new) AS (VALUES
  ('change_dates', 'th', $z$ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลงโดยไม่ได้ลดจำนวนวัน เลือกได้ว่าจะเปลี่ยนเลยโดยไม่คืนส่วนต่าง หรือยกเลิกแล้วจองใหม่ ถ้าลดจำนวนวัน ให้ยกเลิกแล้วจองใหม่$z$,
   $z$ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลงและคุณจ่ายด้วยบัตร เราคืนส่วนต่างเข้าบัตรให้ และบอกยอดก่อนยืนยัน ถ้าคืนเฉพาะส่วนต่างไม่ได้ เช่น จ่ายด้วยพร้อมเพย์ หรือคืนส่วนต่างของการจองนี้ครบ 3 ครั้งแล้ว และไม่ได้ลดจำนวนวัน เลือกได้ว่าจะเปลี่ยนเลยโดยไม่คืนส่วนต่าง หรือยกเลิกแล้วจองใหม่ ถ้าลดจำนวนวัน ให้ยกเลิกแล้วจองใหม่$z$),
  ('change_dates', 'en', $z$Yes, before pick-up and while you can still cancel for free. In My bookings, choose "Change dates". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down and you keep as many days, choose: change now without getting the difference back, or cancel and book again. For fewer days, cancel and book again.$z$,
   $z$Yes, before pick-up and while you can still cancel for free. In My bookings, choose "Change dates". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down and you paid by card, we refund the difference to your card and show the amount before you confirm. If the difference cannot be refunded by itself, for example when you paid with PromptPay or it was already refunded 3 times for this booking, and you keep as many days, choose: change now without getting the difference back, or cancel and book again. For fewer days, cancel and book again.$z$),
  ('change_dates', 'zh', $z$可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少而天数没有减少，您可以选择直接改期（差额不退），或取消后重新预订。如果减少天数，请取消后重新预订。$z$,
   $z$可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少且您使用银行卡付款，我们会将差额退回您的银行卡，并在您确认前显示金额。如果无法单独退还差额（例如使用 PromptPay 付款，或该预订已退过 3 次差额），而天数没有减少，您可以选择直接改期（差额不退），或取消后重新预订；如果减少天数，请取消后重新预订。$z$)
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
