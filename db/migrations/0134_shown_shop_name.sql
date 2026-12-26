-- 0134 ชื่อร้านในกระดิ่งของลูกค้าตอนร้านตอบคำถาม เป็นชื่อเดียวกับที่ลูกค้าเห็นทั้งเว็บ (server/lib/shop-text.js shownName)
--   เซิร์ฟเวอร์ส่งชื่อมาเป็น p_shop · โค้ดรุ่นก่อนเรียกด้วย 3 ค่าได้เหมือนเดิม จะได้คำว่า ร้าน แทนชื่อ · อย่างอื่นเหมือน 0011

DROP FUNCTION shop.answer_question(uuid, text, boolean);
CREATE FUNCTION shop.answer_question(p_id uuid, p_answer text, p_hide boolean DEFAULT false, p_shop text DEFAULT NULL) RETURNS shop.questions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  q shop.questions; v_text text := nullif(btrim(p_answer), '');
BEGIN
  SELECT * INTO q FROM shop.questions WHERE id = p_id AND archived_at IS NULL FOR UPDATE;
  IF q.id IS NULL OR NOT (q.shop_id = app.shop_id() AND app.is_member()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF length(v_text) > 1000 THEN
    RAISE EXCEPTION 'answer_too_long' USING ERRCODE = '22023';
  END IF;
  IF p_hide THEN
    UPDATE shop.questions SET status = 'hidden' WHERE id = p_id RETURNING * INTO q;
    RETURN q;
  END IF;
  UPDATE shop.questions
     SET answer = v_text, status = CASE WHEN v_text IS NULL THEN 'open' ELSE 'answered' END,
         answered_at = CASE WHEN v_text IS NULL THEN NULL ELSE coalesce(answered_at, now()) END,
         answered_by = CASE WHEN v_text IS NULL THEN NULL ELSE app.user_id() END
   WHERE id = p_id RETURNING * INTO q;
  IF v_text IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM core.notifications n WHERE n.user_id = q.customer_id AND n.kind = 'question' AND n.link LIKE '%&q=' || p_id::text) THEN
    INSERT INTO core.notifications (user_id, kind, title, body, link, created_by)
    SELECT q.customer_id, 'question', left(coalesce(nullif(btrim(p_shop), ''), 'ร้าน') || ' ตอบคำถามของคุณ', 200), left(v_text, 1000),
           '#/search/' || s.slug || '?questions=1&q=' || p_id::text, app.user_id()
    FROM shop.shops s JOIN core.users u ON u.id = q.customer_id AND u.archived_at IS NULL
    WHERE s.id = q.shop_id;
  END IF;
  RETURN q;
END $$;
REVOKE ALL ON FUNCTION shop.answer_question(uuid, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.answer_question(uuid, text, boolean, text) TO chounngang_app;
COMMENT ON FUNCTION shop.answer_question(uuid, text, boolean, text) IS 'ร้านตอบ แก้คำตอบ ลบคำตอบ หรือซ่อนคำถามของร้านตัวเอง และแจ้งคนถามตอนตอบครั้งแรก ด้วยชื่อร้านที่เซิร์ฟเวอร์ส่งมา (0011, 0134)';

