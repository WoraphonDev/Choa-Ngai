-- 0135 ข้อความเรื่องการจ่ายและคืนค่าจองให้ตรงกับรอบ 2 (ข้อความเดียวกับ src/data/faqs.js)
--   pay_online, pay_at_shop   จ่ายด้วยอะไร ที่ไหน และเราไม่เห็นเลขบัตร
--   documents                 ใบขับขี่บิ๊กไบค์ตามกฎ: 400 cc ขึ้นไป หรือ 35 กิโลวัตต์ขึ้นไป
--   paid_not_confirmed        (ใหม่) จ่ายแล้วแต่หน้าเว็บยังไม่ยืนยัน
--   refund_when               (ใหม่) ได้ค่าจองคืนเมื่อไร · {refund.time} เติมตอนแสดงจาก src/data/refund-time.js ที่เดียว
--   shop_payments             (ใหม่ หมวดร้าน) ลูกค้าจ่ายเงินอย่างไร
-- แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิม (0063, 0067, 0105) ดูแยกทีละภาษา: คำตอบที่ทีมงานแก้เองแล้วไม่ทับ · ข้อใหม่ที่ทีมงานสร้างด้วยรหัสเดียวกันไว้แล้วไม่ทับ
-- อีเมลยกเลิกบอกได้ว่าค่าจองที่คืนเป็นเงินจริงหรือการจำลอง: feePretend ในอีเมลของลูกค้าเท่านั้น

BEGIN;

WITH said (code, lang, old, new) AS (VALUES
  ('pay_online', 'th', $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$,
   $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ด้วยบัตรหรือพร้อมเพย์บนหน้าของผู้ให้บริการชำระเงิน เว็บเราไม่เห็นและไม่เก็บเลขบัตร ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$),
  ('pay_online', 'en', $z$Only the booking fee, to confirm the booking. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$,
   $z$Only the booking fee, to confirm the booking, by card or PromptPay on the payment provider's page. We never see or keep your card number. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$),
  ('pay_online', 'zh', $z$预订时只需支付预订费以确认预订。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$,
   $z$预订时只需支付预订费以确认预订，在支付服务商的页面上使用银行卡或 PromptPay 付款。我们看不到也不保存您的卡号。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$),
  ('pay_at_shop', 'th', $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$,
   $z$จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ด้วยบัตรหรือพร้อมเพย์บนหน้าของผู้ให้บริการชำระเงิน เว็บเราไม่เห็นและไม่เก็บเลขบัตร ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)$z$),
  ('pay_at_shop', 'en', $z$Only the booking fee, to confirm the booking. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$,
   $z$Only the booking fee, to confirm the booking, by card or PromptPay on the payment provider's page. We never see or keep your card number. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).$z$),
  ('pay_at_shop', 'zh', $z$预订时只需支付预订费以确认预订。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$,
   $z$预订时只需支付预订费以确认预订，在支付服务商的页面上使用银行卡或 PromptPay 付款。我们看不到也不保存您的卡号。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。$z$),
  ('documents', 'th', $z$บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A รถเกิน 400 cc ต้องมีใบขับขี่ที่ตรงกับขนาดรถ$z$,
   $z$บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A รถ 400 cc ขึ้นไป หรือกำลัง 35 กิโลวัตต์ขึ้นไป ต้องมีใบขับขี่บิ๊กไบค์$z$),
  ('documents', 'en', $z$ID card or passport and an original motorcycle licence. Visitors from abroad need an International Driving Permit (IDP) with category A. Bikes over 400 cc need a licence class that covers them.$z$,
   $z$ID card or passport and an original motorcycle licence. Visitors from abroad need an International Driving Permit (IDP) with category A. Bikes of 400 cc or more, or 35 kW or more, need a big-bike licence.$z$),
  ('documents', 'zh', $z$身份证或护照，以及摩托车驾照原件。外国游客需要持有含 A 类的国际驾照（IDP）。400cc 以上的车需要相应等级的驾照。$z$,
   $z$身份证或护照，以及摩托车驾照原件。外国游客需要持有含 A 类的国际驾照（IDP）。排量 400cc 及以上或功率 35 千瓦及以上的摩托车需要大排量摩托车驾照。$z$)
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

INSERT INTO content.faqs (code, group_code, question_th, question_en, question_zh, answer_th, answer_en, answer_zh, status, published_at, sort_order) VALUES
  ('paid_not_confirmed', 'payment', $z$จ่ายแล้วแต่หน้าเว็บยังไม่ยืนยัน ทำอย่างไร$z$, $z$I paid, but the page does not say confirmed. What do I do?$z$, $z$已付款但页面仍未显示确认，怎么办？$z$,
   $z$ไม่ต้องจ่ายซ้ำ หน้านั้นจะเปลี่ยนเองเมื่อเงินเข้า และเราส่งอีเมลบอกผล ถ้าเงินเข้าหลังหมดเวลาจ่ายไม่นานและรถยังว่าง เรายืนยันให้ ถ้ายืนยันให้ไม่ได้ เราคืนเงินเต็มจำนวน$z$,
   $z$Do not pay again. The page changes by itself when the payment comes in, and we email you the result. If the payment comes in shortly after the time to pay and the bikes are still free, we confirm your booking. If we can't confirm it, we refund you in full.$z$,
   $z$请勿重复付款。款项到账后页面会自动更新，我们也会通过电子邮件通知您结果。如果款项在付款时限过后不久到账且车辆仍有空，我们会为您确认预订；如无法确认，我们会全额退款。$z$, 'published', now(), 2),
  ('refund_when', 'payment', $z$ได้ค่าจองคืนเมื่อไร$z$, $z$When do I get my booking fee back?$z$, $z$预订费什么时候退回？$z$,
   $z${refund.time}$z$,
   $z${refund.time}$z$,
   $z${refund.time}$z$, 'published', now(), 3),
  ('shop_payments', 'shop', $z$ลูกค้าจ่ายเงินอย่างไร$z$, $z$How do customers pay?$z$, $z$客人如何付款？$z$,
   $z$ลูกค้าจ่ายค่าจองกับเว็บตอนจอง และจ่ายค่าเช่าที่ร้านตอนรับรถ ร้านไม่ต้องเก็บหรือคืนค่าจอง และไม่เห็นยอดค่าจอง ถ้าลูกค้าจ่ายค่าจองไม่ทันเวลา รถกลับมาว่างให้คนอื่นจอง ถ้าเงินเข้าช้าและรถยังว่าง การจองอาจกลับมายืนยันได้ ร้านได้รับแจ้งเหมือนการจองใหม่$z$,
   $z$Customers pay the booking fee to the website when they book, and the rental at your shop at pick-up. Your shop does not collect or refund the booking fee, and does not see its amount. If a customer does not pay the booking fee in time, the bikes are free for others again. If the payment comes in late and the bikes are still free, the booking may be confirmed after all. You are told as with any new booking.$z$,
   $z$客人在预订时向网站支付预订费，取车时到店支付租金。商家无需收取或退还预订费，也看不到预订费金额。如果客人未按时支付预订费，车辆会重新开放给他人预订。如果款项稍后到账且车辆仍有空，预订可能会恢复确认，商家会像收到新预订一样收到通知。$z$, 'published', now(), 3)
ON CONFLICT (code) DO NOTHING;

-- เหมือน 0093 เพิ่มแค่ feePretend: ค่าจองนี้จ่ายแบบจำลอง ไม่มีเงินจริงให้คืน
CREATE OR REPLACE FUNCTION booking.queue_guest_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record;
BEGIN
  SELECT id, shop_id, customer_id INTO b FROM booking.bookings WHERE id = p_booking;
  -- coalesce: คนที่ยังไม่ล็อกอิน (user_id ว่าง) ต้องได้ false ไม่ใช่ Null
  IF b.id IS NULL OR NOT coalesce(session_user IN ('chounngang_worker', 'chounngang_admin') OR b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.booking\_%' THEN RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023'; END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  VALUES (p_event, 'booking.bookings', p_booking, p_payload || CASE WHEN p_event NOT IN ('email.booking_cancelled', 'email.booking_overbooked', 'email.booking_no_show') AND NOT p_payload ? 'movedFrom' THEN '{}' ELSE coalesce(
    (SELECT jsonb_build_object('fee', jsonb_build_object('paid', f.paid_amount, 'refund', coalesce(r.amount, 0))) || CASE WHEN f.paid_via = 'simulated' THEN '{"feePretend": true}'::jsonb ELSE '{}' END
       FROM booking.booking_fees f LEFT JOIN booking.fee_refunds r ON r.booking_id = f.booking_id WHERE f.booking_id = p_booking AND f.paid_at IS NOT NULL), '{}') END);
END $$;
COMMENT ON FUNCTION booking.queue_guest_mail(uuid, text, jsonb) IS 'เข้าคิวอีเมลของลูกค้าพร้อมยอดค่าจองที่จ่ายและต้องคืน (0093) และเป็นการจำลองหรือไม่ (0135) · ร้านเรียกได้แต่ไม่เห็นยอด';

COMMIT;
