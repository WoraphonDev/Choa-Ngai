-- 0090 ภาษาของลูกค้าในบทสนทนา เมื่อร้านเป็นคนตอบ (กระดิ่งของลูกค้าเป็นภาษาที่ลูกค้าใช้ · server/lib/notify.js notifyReply)
-- เหมือน booking.customer_language (0082) และ tour.customer_language (0024): บัญชีลูกค้าอยู่ใต้ RLS ร้านอ่านเองไม่ได้
CREATE FUNCTION msg.customer_language(p_thread uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.language FROM msg.threads t JOIN core.users u ON u.id = t.customer_id
   WHERE t.id = p_thread AND t.shop_id = app.shop_id() AND app.is_member()
$$;
COMMENT ON FUNCTION msg.customer_language(uuid) IS 'ภาษาของลูกค้าในบทสนทนา (0090) · ตอบเฉพาะทีมของร้านที่เปิดอยู่';
REVOKE ALL ON FUNCTION msg.customer_language(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.customer_language(uuid) TO chounngang_app;
