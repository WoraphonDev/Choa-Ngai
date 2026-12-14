-- 0011 คำถามจากนักเดินทาง (แบบ "Travellers are asking" ของ Booking.com) · เขียนเอง (เหมือน 0002–0010)
-- ลูกค้าที่เข้าสู่ระบบถามร้านในหน้าร้านได้ ร้านตอบ แล้วคำถามกับคำตอบแสดงให้ทุกคนเห็นในหน้าร้าน
-- (คำถามที่ยังไม่ได้ตอบหรือที่ร้านซ่อน มีแค่คนถามกับร้านที่เห็น) · ไม่แสดงชื่อคนถาม
-- ลูกค้าเพิ่มและอ่านคำถามของตัวเองได้ตาม Row Level Security แต่แก้ไม่ได้ ร้านอ่านคำถามของร้านตัวเองได้
-- แต่ไม่มีสิทธิ์แก้ตาราง: ตอบ แก้คำตอบ ลบคำตอบ หรือซ่อน ผ่าน shop.answer_question() เท่านั้น
-- ซึ่งตรวจว่าเป็นพนักงานของร้านนั้น แก้ได้แค่คำตอบกับสถานะ (แก้คำถามของลูกค้าไม่ได้) และแจ้งคนถามในกระดิ่งตอนตอบครั้งแรก

CREATE TABLE shop.questions (
  id uuid DEFAULT uuidv7() NOT NULL,
  shop_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  body text NOT NULL,
  language text DEFAULT 'th' NOT NULL,
  status text DEFAULT 'open' NOT NULL,
  answer text,
  answered_at timestamptz,
  answered_by uuid,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id(),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_by uuid,
  updated_at timestamptz,
  row_version integer DEFAULT 1 NOT NULL,
  CONSTRAINT questions_pkey PRIMARY KEY (id),
  CONSTRAINT questions_shop_id_fk FOREIGN KEY (shop_id) REFERENCES shop.shops(id) ON DELETE restrict,
  CONSTRAINT questions_customer_id_fk FOREIGN KEY (customer_id) REFERENCES core.users(id) ON DELETE restrict,
  CONSTRAINT questions_answered_by_fk FOREIGN KEY (answered_by) REFERENCES core.users(id) ON DELETE restrict,
  CONSTRAINT questions_body_len_check CHECK (length(body) between 5 and 500),
  CONSTRAINT questions_language_check CHECK (language in ('th', 'en', 'zh')),
  CONSTRAINT questions_status_check CHECK (status in ('open', 'answered', 'hidden')),
  CONSTRAINT questions_answer_len_check CHECK (length(answer) <= 1000),
  CONSTRAINT questions_answered_check CHECK ((status = 'answered') = (answer IS NOT NULL) OR status = 'hidden')
);
CREATE INDEX questions_shop_id_status_idx ON shop.questions (shop_id, status, answered_at);
CREATE INDEX questions_customer_id_idx ON shop.questions (customer_id, created_at);
CREATE TRIGGER questions_touch BEFORE UPDATE ON shop.questions FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

COMMENT ON TABLE shop.questions IS 'คำถามจากนักเดินทางถึงร้าน และคำตอบของร้าน (แสดงในหน้าร้านเมื่อร้านตอบแล้ว)';
COMMENT ON COLUMN shop.questions.body IS 'คำถาม 5–500 ตัวอักษร · ลูกค้าเขียน แก้ไม่ได้หลังส่ง';
COMMENT ON COLUMN shop.questions.status IS 'open = รอร้านตอบ · answered = ตอบแล้ว แสดงต่อสาธารณะ · hidden = ร้านซ่อน (ไม่เกี่ยวกับร้าน ซ้ำ หรือไม่เหมาะสม) · Default: open';
COMMENT ON COLUMN shop.questions.answer IS 'คำตอบของร้าน ไม่เกิน 1000 ตัวอักษร · ตั้งผ่าน shop.answer_question() เท่านั้น';

GRANT SELECT, INSERT ON shop.questions TO chounngang_app;
GRANT SELECT ON shop.questions TO chounngang_worker;
ALTER TABLE shop.questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY questions_customer_read ON shop.questions FOR SELECT TO chounngang_app USING (customer_id = app.user_id());
CREATE POLICY questions_customer_ask ON shop.questions FOR INSERT TO chounngang_app
  WITH CHECK (customer_id = app.user_id() AND status = 'open' AND answer IS NULL AND answered_at IS NULL AND answered_by IS NULL AND archived_at IS NULL);
CREATE POLICY questions_shop_read ON shop.questions FOR SELECT TO chounngang_app USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY questions_public_read ON shop.questions FOR SELECT TO chounngang_app USING (status = 'answered' AND archived_at IS NULL);

-- the bell gets its own kind for answers
ALTER TABLE core.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE core.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind in ('booking', 'message', 'review', 'question', 'pms', 'system'));

/* answer (or change the answer), take the answer away (p_answer null or empty: back to open), or hide (p_hide).
   Only staff of the question's shop. The first answer tells the person who asked. Returns the row as it is now. */
CREATE FUNCTION shop.answer_question(p_id uuid, p_answer text, p_hide boolean DEFAULT false) RETURNS shop.questions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  q shop.questions; v_text text := nullif(btrim(p_answer), ''); v_shop text;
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
    SELECT name_th INTO v_shop FROM shop.shops WHERE id = q.shop_id;
    INSERT INTO core.notifications (user_id, kind, title, body, link, created_by)
    SELECT q.customer_id, 'question', left(v_shop || ' ตอบคำถามของคุณ', 200), left(v_text, 1000),
           '#/search/' || s.slug || '?questions=1&q=' || p_id::text, app.user_id()
    FROM shop.shops s JOIN core.users u ON u.id = q.customer_id AND u.archived_at IS NULL
    WHERE s.id = q.shop_id;
  END IF;
  RETURN q;
END $$;
REVOKE ALL ON FUNCTION shop.answer_question(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.answer_question(uuid, text, boolean) TO chounngang_app;
COMMENT ON FUNCTION shop.answer_question(uuid, text, boolean) IS 'ร้านตอบ แก้คำตอบ ลบคำตอบ หรือซ่อนคำถามของร้านตัวเอง และแจ้งคนถามตอนตอบครั้งแรก (SECURITY DEFINER: ร้านไม่มีสิทธิ์แก้ตารางเอง)';
