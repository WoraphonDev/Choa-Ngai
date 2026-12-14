-- 0010 หาการจองด้วยหมายเลขการจองและ PIN โดยไม่ต้องเข้าสู่ระบบ (เหมือน "Manage booking" ของ Booking.com) · เขียนเอง
-- คนที่ยังไม่ได้เข้าสู่ระบบอ่านการจองไม่ได้ตาม Row Level Security (ถูกต้องแล้ว) ฟังก์ชันนี้จึงตอบเฉพาะเมื่อหมายเลขและ PIN ตรงกัน
-- และตอบแค่สรุปสำหรับอ่าน: ร้าน วันเวลา รถ สถานะ ยอดเงิน และบัญชีที่ใช้จอง (ปิดบางส่วน) เพื่อเข้าสู่ระบบไปจัดการต่อ
-- ไม่มีชื่อ เบอร์ หรืออีเมลเต็มของลูกค้า · API จำกัดจำนวนครั้งที่ลองผิด (server/routes/customer.js)

CREATE FUNCTION booking.find_booking(p_ref text, p_pin_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT jsonb_build_object(
     'refNo', b.ref_no, 'status', b.status, 'pickAt', b.pick_at, 'returnAt', b.return_at, 'rentalDays', b.rental_days,
     'bikeCount', b.bike_count, 'totalAmount', b.total_amount, 'payAtShopAmount', b.pay_at_shop_amount, 'depositAmount', b.deposit_amount,
     'freeCancelUntil', b.free_cancel_until, 'deliveryAddress', b.delivery_address IS NOT NULL,
     'shop', jsonb_build_object('slug', s.slug, 'nameTh', s.name_th, 'nameEn', s.name_en, 'area', s.area_name, 'phone', s.phone,
                                'openTime', s.open_time, 'closeTime', s.close_time),
     'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('model', m.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
               FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id WHERE i.booking_id = b.id),
     -- the account to sign in with: enough to recognise it, not enough to read it
     'account', CASE WHEN u.email IS NOT NULL
                     THEN left(u.email::text, 1) || '•••' || substring(u.email::text from '@.*$')
                     WHEN u.phone IS NOT NULL THEN left(u.phone, 3) || ' •••• ' || right(u.phone, 4) END,
     'accountKind', CASE WHEN u.email IS NOT NULL THEN 'email' WHEN u.phone IS NOT NULL THEN 'phone' END)
   FROM booking.bookings b
   JOIN shop.shops s ON s.id = b.shop_id
   LEFT JOIN core.users u ON u.id = b.customer_id
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL $$;
REVOKE ALL ON FUNCTION booking.find_booking(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.find_booking(text, text) TO chounngang_app;
COMMENT ON FUNCTION booking.find_booking(text, text) IS 'สรุปการจองสำหรับอ่าน เมื่อหมายเลขการจองและ hash ของ PIN ตรงกัน (หาการจองโดยไม่เข้าสู่ระบบ)';
