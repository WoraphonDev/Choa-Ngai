-- 0006 อีเมลแจ้งร้าน (การจองใหม่ เปลี่ยนวัน ยกเลิก) · เขียนเอง (เหมือน 0002, 0003)
-- การจองทำในชื่อลูกค้าใต้ Row Level Security ซึ่งไม่เห็นอีเมลของเจ้าของร้าน (ถูกต้องแล้ว) ฟังก์ชันนี้จึงเขียนอีเมลลง sys.outbox ให้เอง
-- โดยไม่ส่งที่อยู่อีเมลกลับไปให้ผู้เรียก · ผู้เรียกต้องเป็นลูกค้าของการจองนั้น หรือพนักงานของร้านนั้น
-- ผู้รับ: อีเมลของร้าน (shop.shops.email) และอีเมลของเจ้าของและผู้จัดการร้าน ไม่ซ้ำกัน · หนึ่งแถวต่อผู้รับ จึงส่งพลาดแยกกันได้

CREATE FUNCTION booking.queue_shop_mail(p_booking uuid, p_event text, p_payload jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; n int;
BEGIN
  SELECT id, shop_id, customer_id INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_event NOT LIKE 'email.shop\_%' THEN
    RAISE EXCEPTION 'bad_event' USING ERRCODE = '22023';
  END IF;
  INSERT INTO sys.outbox (event_type, aggregate_type, aggregate_id, payload)
  SELECT p_event, 'booking.bookings', p_booking, p_payload || jsonb_build_object('to', r.email)
  FROM (
    SELECT lower(s.email::text) AS email FROM shop.shops s WHERE s.id = b.shop_id AND s.email IS NOT NULL
    UNION
    SELECT lower(u.email::text) FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
    WHERE m.shop_id = b.shop_id AND m.archived_at IS NULL AND m.role IN ('owner', 'manager')
      AND u.email IS NOT NULL AND u.archived_at IS NULL
  ) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;   -- how many people at the shop it went to (0: the shop has no email yet)
END $$;

REVOKE ALL ON FUNCTION booking.queue_shop_mail(uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.queue_shop_mail(uuid, text, jsonb) TO chounngang_app;
COMMENT ON FUNCTION booking.queue_shop_mail(uuid, text, jsonb) IS 'เขียนอีเมลแจ้งร้านลง sys.outbox หนึ่งแถวต่อผู้รับ (อีเมลร้าน เจ้าของ ผู้จัดการ) โดยไม่เปิดเผยที่อยู่ให้ผู้เรียก';
