-- 0096 ช่องทางติดต่อในแชตและในการจอง (KickRent ข้อ 3.5, 3.6, 3.13, 3.14 ข้อ 15-16)
--   บังตอนบันทึก (server/lib/chat.js): msg.messages.body คือข้อความที่บังแล้ว · ต้นฉบับของข้อความที่ถูกบังอยู่ใน msg.message_originals
--   ซึ่งเว็บลูกค้าและเว็บร้านไม่มีสิทธิ์อ่าน หลังบ้านอ่านได้ตอนเปิดดูแชต (ใส่เหตุผลและลงประวัติเหมือนเดิม)
--   ข้อความเดิมไม่ถูกแก้: contact_open เป็น Null และแสดงตามที่พิมพ์
--   ถอยกลับโดยไม่เสียต้นฉบับ: UPDATE msg.messages m SET body = o.body FROM msg.message_originals o WHERE o.message_id = m.id;

-- ---------- 1) ข้อความ ----------
ALTER TABLE msg.messages
  ADD COLUMN contact_open boolean,
  ADD COLUMN hidden_kinds text[],
  ADD COLUMN image_key text,
  ADD COLUMN client_key uuid,
  ADD CONSTRAINT messages_hidden_kinds_check CHECK (hidden_kinds <@ ARRAY['phone', 'account', 'email', 'link'] AND cardinality(hidden_kinds) > 0),
  ADD CONSTRAINT messages_image_key_check CHECK (image_key ~ ('^private/chat/' || shop_id::text || '/[0-9a-f-]{36}\.jpg$'));
COMMENT ON COLUMN msg.messages.body IS 'ข้อความที่ร้านและลูกค้าเห็น · ส่วนที่ถูกบังเป็นข้อความแทน (0096) ต้นฉบับอยู่ใน msg.message_originals';
COMMENT ON COLUMN msg.messages.contact_open IS 'ตอนส่ง ลูกค้ามีการจองที่ยืนยันกับร้านนี้ไหม (0096) · false = บังช่องทางติดต่อทั้งหมด · true = บังเฉพาะลิงก์ที่ไม่ใช่ Google Maps · Null = ข้อความก่อน 0096 ไม่ถูกบัง';
COMMENT ON COLUMN msg.messages.hidden_kinds IS 'ชนิดที่ถูกบังตอนส่ง (0096) ไม่เก็บเบอร์หรือชื่อบัญชี · Null = ไม่ถูกบัง';
COMMENT ON COLUMN msg.messages.image_key IS 'รูปที่ส่ง ที่เก็บส่วนตัว (0096) · ส่งและดูได้เมื่อมีการจองที่ยืนยันกับร้านนี้ · Null = ไม่มีรูป';
COMMENT ON COLUMN msg.messages.client_key IS 'รหัสของการกดส่งครั้งนั้น (header Idempotency-Key) ส่งซ้ำตอนเน็ตหลุดจึงได้ข้อความเดียว (0096)';
CREATE UNIQUE INDEX messages_client_key_idx ON msg.messages (sender_user_id, client_key) WHERE client_key IS NOT NULL;

CREATE TABLE msg.message_originals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  message_id bigint NOT NULL UNIQUE REFERENCES msg.messages (id) ON DELETE CASCADE,
  body text NOT NULL,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT message_originals_body_len_check CHECK (length(body) <= 4000)
);
CREATE INDEX message_originals_shop_id_idx ON msg.message_originals (shop_id);
COMMENT ON TABLE msg.message_originals IS 'ต้นฉบับของข้อความแชตที่ถูกบัง (0096) · ร้านและลูกค้าอ่านไม่ได้ ทีมงานอ่านกรณีร้องเรียน';
COMMENT ON COLUMN msg.message_originals.shop_id IS 'ร้านของบทสนทนา';
COMMENT ON COLUMN msg.message_originals.message_id IS 'ข้อความที่ถูกบัง → msg.messages.id';
COMMENT ON COLUMN msg.message_originals.body IS 'ข้อความตามที่พิมพ์';
COMMENT ON COLUMN msg.message_originals.created_by IS 'ผู้ส่ง (ตอบอัตโนมัติ = ลูกค้าที่ทักมา)';
COMMENT ON COLUMN msg.message_originals.created_at IS 'เวลาที่ส่ง';
ALTER TABLE msg.message_originals ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy และไม่ GRANT ให้ chounngang_app
GRANT SELECT ON msg.message_originals TO chounngang_admin;

CREATE FUNCTION msg.keep_original(p_message bigint, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO msg.message_originals (shop_id, message_id, body)
  SELECT m.shop_id, m.id, p_body FROM msg.messages m WHERE m.id = p_message AND m.created_by = app.user_id() AND m.hidden_kinds IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
END $$;
COMMENT ON FUNCTION msg.keep_original(bigint, text) IS 'เก็บต้นฉบับของข้อความที่ผู้เรียกเพิ่งส่งและถูกบัง (0096)';
REVOKE ALL ON FUNCTION msg.keep_original(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.keep_original(bigint, text) TO chounngang_app;

-- ---------- 2) ลูกค้ากับร้านติดต่อกันได้เมื่อไร ----------
-- การจองรถ: ยืนยัน รับรถ หรือคืนรถแล้ว · ทริป: ยืนยันหรือไปแล้ว · ไม่นับที่รอจ่าย หมดเวลาจ่าย ยกเลิก และไม่มารับ
CREATE FUNCTION msg.pair_open(p_shop uuid, p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member())) IS TRUE AND (
    EXISTS (SELECT 1 FROM booking.bookings b WHERE b.customer_id = p_customer AND b.shop_id = p_shop AND NOT b.unconfirmed
               AND b.status IN ('confirmed', 'picked_up', 'returned') AND b.archived_at IS NULL)
    OR EXISTS (SELECT 1 FROM tour.bookings t WHERE t.customer_id = p_customer AND t.shop_id = p_shop AND NOT t.unconfirmed
               AND t.status IN ('confirmed', 'attended')))
$$;
COMMENT ON FUNCTION msg.pair_open(uuid, uuid) IS 'ลูกค้ามีการจองที่ยืนยันกับร้านนี้อย่างน้อย 1 รายการไหม (0096) · ตอบเฉพาะลูกค้าคนนั้นและทีมของร้าน คนอื่นได้ false';
REVOKE ALL ON FUNCTION msg.pair_open(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.pair_open(uuid, uuid) TO chounngang_app;

-- ชื่อที่ร้านเห็นในแชต: ก่อนการจองยืนยันเห็นแค่ชื่อแรก ไม่มีนามสกุล แม้ตั้งชื่อเป็นชื่อเต็มหรือขึ้นต้นด้วยนามสกุล
CREATE FUNCTION msg.chat_name(p_shop uuid, p_customer uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH u AS (SELECT id, display_name, last_name FROM core.users
              WHERE id = p_customer AND (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member()))),
  l AS (SELECT DISTINCT lower(btrim(x.n)) AS n FROM (
          SELECT last_name AS n FROM u
          UNION ALL SELECT g.last_name FROM booking.booking_guests g JOIN booking.bookings b ON b.id = g.booking_id
                     WHERE b.customer_id = p_customer AND b.shop_id = p_shop) x WHERE length(btrim(x.n)) >= 2)
  SELECT CASE WHEN msg.pair_open(p_shop, p_customer) THEN u.display_name ELSE (
    SELECT nullif(coalesce((SELECT left(w.t, length(w.t) - length(l.n)) FROM l WHERE length(w.t) > length(l.n) AND right(lower(w.t), length(l.n)) = l.n LIMIT 1), w.t), '')
      FROM regexp_split_to_table(btrim(u.display_name), '\s+') WITH ORDINALITY w(t, i)
     WHERE w.t <> '' AND lower(w.t) NOT IN (SELECT n FROM l) ORDER BY w.i LIMIT 1) END
  FROM u
$$;
COMMENT ON FUNCTION msg.chat_name(uuid, uuid) IS 'ชื่อลูกค้าที่ร้านเห็น (0096) · ชื่อเต็มเมื่อมีการจองที่ยืนยันกับร้านนี้ ก่อนนั้นเฉพาะชื่อแรก · Null = ไม่มีชื่อที่บอกได้';
REVOKE ALL ON FUNCTION msg.chat_name(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.chat_name(uuid, uuid) TO chounngang_app;

CREATE OR REPLACE FUNCTION app.shop_customers(p_ids uuid[]) RETURNS TABLE (id uuid, display_name text, country_code char(2))
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT u.id, msg.chat_name(app.shop_id(), u.id), u.country_code FROM core.users u
   WHERE u.id = ANY (p_ids) AND app.is_member()
     AND (EXISTS (SELECT 1 FROM msg.threads t WHERE t.customer_id = u.id AND t.shop_id = app.shop_id())
       OR EXISTS (SELECT 1 FROM booking.bookings b WHERE b.customer_id = u.id AND b.shop_id = app.shop_id())) $$;

-- ร้านที่ลูกค้าส่งข้อความหาได้: ร้านที่เปิดอยู่ หรือร้านที่กำลังปิดซึ่งลูกค้ามีการจองอยู่ (บั๊ก ลค-15)
CREATE FUNCTION msg.shop_to_write(p_slug text) RETURNS TABLE (id uuid, auto_reply_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.id, s.auto_reply_enabled FROM shop.shops s
   WHERE s.slug = p_slug AND s.archived_at IS NULL AND app.user_id() IS NOT NULL
     AND (s.status = 'active' OR (s.status = 'closing' AND (
           EXISTS (SELECT 1 FROM booking.bookings b WHERE b.shop_id = s.id AND b.customer_id = app.user_id())
           OR EXISTS (SELECT 1 FROM tour.bookings t WHERE t.shop_id = s.id AND t.customer_id = app.user_id()))))
$$;
COMMENT ON FUNCTION msg.shop_to_write(text) IS 'ร้านที่ลูกค้าคนนี้ส่งข้อความหาได้ (0096) · ร้านที่กำลังปิดเฉพาะลูกค้าที่มีการจอง · ไม่มีแถว = ส่งไม่ได้';
REVOKE ALL ON FUNCTION msg.shop_to_write(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg.shop_to_write(text) TO chounngang_app;

-- ---------- 3) ช่องทางติดต่อของร้าน (ไม่บังคับ) ----------
ALTER TABLE shop.shops
  ADD COLUMN line_contact text, ADD COLUMN facebook_url text, ADD COLUMN instagram_url text, ADD COLUMN tiktok_url text,
  ADD CONSTRAINT shops_line_contact_check CHECK (line_contact ~ '^(@?[a-z0-9][a-z0-9._-]{2,29}|https://line\.me/[A-Za-z0-9@/_~%.-]{1,200})$'),
  ADD CONSTRAINT shops_facebook_url_check CHECK (facebook_url ~ '^https://www\.facebook\.com/([A-Za-z0-9._/%-]{1,200}|profile\.php\?id=[0-9]{1,30})$'),
  ADD CONSTRAINT shops_instagram_url_check CHECK (instagram_url ~ '^https://www\.instagram\.com/[A-Za-z0-9._]{1,60}$'),
  ADD CONSTRAINT shops_tiktok_url_check CHECK (tiktok_url ~ '^https://www\.tiktok\.com/@[A-Za-z0-9._]{1,60}$');
GRANT UPDATE (line_contact, facebook_url, instagram_url, tiktok_url) ON shop.shops TO chounngang_app;   -- สิทธิ์รายช่อง เหมือน phone และ email (0014)
COMMENT ON COLUMN shop.shops.line_contact IS 'LINE ของร้าน: ไอดี หรือลิงก์ line.me (0096) · ลูกค้าเห็นหลังการจองยืนยัน · Null = ไม่ได้กรอก';
COMMENT ON COLUMN shop.shops.facebook_url IS 'หน้า Facebook ของร้าน เฉพาะ facebook.com (0096) · ลูกค้าเห็นหลังการจองยืนยัน · Null = ไม่ได้กรอก';
COMMENT ON COLUMN shop.shops.instagram_url IS 'หน้า Instagram ของร้าน เฉพาะ instagram.com (0096) · ลูกค้าเห็นหลังการจองยืนยัน · Null = ไม่ได้กรอก';
COMMENT ON COLUMN shop.shops.tiktok_url IS 'หน้า TikTok ของร้าน เฉพาะ tiktok.com (0096) · ลูกค้าเห็นหลังการจองยืนยัน · Null = ไม่ได้กรอก';

-- หาการจองด้วยเลขและ PIN: ช่องทางติดต่อร้านเฉพาะการจองที่ยืนยัน รับรถ หรือคืนรถแล้ว · ที่เหลือเหมือน 0088
CREATE OR REPLACE FUNCTION booking.find_booking(p_ref text, p_pin_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT jsonb_build_object(
     'refNo', b.ref_no, 'status', b.status, 'pickAt', b.pick_at, 'returnAt', b.return_at, 'rentalDays', b.rental_days,
     'bikeCount', b.bike_count, 'totalAmount', b.total_amount, 'payAtShopAmount', b.pay_at_shop_amount, 'depositAmount', b.deposit_amount,
     'freeCancelUntil', b.free_cancel_until, 'deliveryAddress', b.delivery_address IS NOT NULL,
     'shop', jsonb_build_object('slug', s.slug, 'nameTh', s.name_th, 'nameEn', s.name_en, 'area', s.area_name,
                                'openTime', s.open_time, 'closeTime', s.close_time)
       || CASE WHEN b.status IN ('confirmed', 'picked_up', 'returned')
            THEN jsonb_build_object('phone', s.phone, 'contact', jsonb_build_object('email', s.email, 'line', s.line_contact, 'facebook', s.facebook_url, 'instagram', s.instagram_url, 'tiktok', s.tiktok_url))
            ELSE jsonb_build_object('phone', NULL, 'contact', NULL) END,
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
   WHERE b.ref_no = p_ref AND b.pin_hash = p_pin_hash AND b.archived_at IS NULL AND NOT b.unconfirmed $$;
