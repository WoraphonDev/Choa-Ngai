-- 0007 การแจ้งเตือนในกระดิ่งของลูกค้า · เขียนเอง (เหมือน 0002, 0003, 0006)
-- ลูกค้าเขียนการแจ้งเตือนถึงตัวเองได้ตาม Row Level Security (notifications_own_rows) แต่เมื่อร้านทำอะไรกับการจอง
-- (คืนรถ ลูกค้าไม่มารับรถ) หรือตอบข้อความ ร้านต้องแจ้งลูกค้าคนอื่นซึ่ง RLS ไม่ยอม ฟังก์ชันนี้จึงเขียนให้
-- โดยแจ้งได้เฉพาะลูกค้าของการจองหรือบทสนทนาของร้านตัวเอง และลิงก์ถูกกำหนดที่นี่ ผู้เรียกเลือกลิงก์เองไม่ได้

CREATE FUNCTION core.notify_customer(p_booking uuid, p_thread uuid, p_kind text, p_title text, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid; v_shop uuid; v_link text;
BEGIN
  IF (p_booking IS NULL) = (p_thread IS NULL) THEN
    RAISE EXCEPTION 'one_of_booking_or_thread' USING ERRCODE = '22023';
  END IF;
  IF p_kind NOT IN ('booking', 'message', 'review') THEN
    RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023';
  END IF;
  IF p_booking IS NOT NULL THEN
    SELECT b.customer_id, b.shop_id, '#/trips/' || b.ref_no INTO v_user, v_shop, v_link FROM booking.bookings b WHERE b.id = p_booking;
  ELSE
    SELECT t.customer_id, t.shop_id, '#/messages/' || s.slug INTO v_user, v_shop, v_link
    FROM msg.threads t JOIN shop.shops s ON s.id = t.shop_id WHERE t.id = p_thread;
  END IF;
  IF v_user IS NULL OR NOT (v_shop = app.shop_id() AND app.is_member()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  -- replies from a shop fold into one unread row per conversation: the bell says the latest, not one row per message
  IF p_kind = 'message' THEN
    UPDATE core.notifications SET title = left(p_title, 200), body = left(p_body, 1000), created_at = now(), created_by = app.user_id()
    WHERE user_id = v_user AND kind = 'message' AND link = v_link AND read_at IS NULL;
    IF FOUND THEN RETURN; END IF;
  END IF;
  INSERT INTO core.notifications (user_id, kind, title, body, link, created_by)
  SELECT v_user, p_kind, left(p_title, 200), left(p_body, 1000), v_link, app.user_id()
  FROM core.users u WHERE u.id = v_user AND u.archived_at IS NULL;   -- a closed account gets nothing
END $$;

REVOKE ALL ON FUNCTION core.notify_customer(uuid, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.notify_customer(uuid, uuid, text, text, text) TO chounngang_app;
COMMENT ON FUNCTION core.notify_customer(uuid, uuid, text, text, text) IS 'ร้านแจ้งลูกค้าของการจองหรือบทสนทนาของร้านตัวเองในกระดิ่ง ลิงก์ชี้ไปที่การจองหรือข้อความนั้นเสมอ';
