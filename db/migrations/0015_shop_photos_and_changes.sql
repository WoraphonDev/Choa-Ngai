-- 0015 รูปร้านที่ร้านอัปโหลดเอง และการแก้ข้อมูลร้านที่เปิดแล้ว
--   รูป: API ย่อรูปและลบข้อมูลในไฟล์ (GPS ฯลฯ) ก่อนเก็บ แล้วบันทึกผ่าน shop.add_photo / shop.remove_photo ด้านล่าง
--   ข้อมูลร้าน: เบอร์ เวลา มัดจำ คำอธิบาย ร้านแก้ได้ทันที · ชื่อ ย่าน ที่อยู่ ตำแหน่ง เป็นคำขอให้ทีมงานอนุมัติ (shop.change_requests)

-- 1) รูปร้าน: ใส่รูป (ใช้ไฟล์เดิมถ้าเคยมีรูปเดียวกัน) และเอารูปออก ทำผ่านฟังก์ชันเพราะ content.media ใช้ร่วมกันทุกร้าน
--    (role ของ API อ่าน media ได้อย่างเดียว)
CREATE FUNCTION shop.add_photo(p_key text, p_mime text, p_width int, p_height int, p_bytes bigint, p_sha text, p_caption text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_shop uuid := app.shop_id(); v_media uuid; v_photo uuid; v_n int;
BEGIN
  IF v_shop IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'not a member' USING ERRCODE = '42501'; END IF;
  IF p_key !~ ('^uploads/shops/' || v_shop::text || '/[0-9a-f-]{36}\.(jpg|webp)$') THEN RAISE EXCEPTION 'bad storage key' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO v_n FROM shop.shop_photos WHERE shop_id = v_shop AND archived_at IS NULL;
  IF v_n >= 30 THEN RAISE EXCEPTION 'too many photos' USING ERRCODE = 'P0001', HINT = 'too_many_photos'; END IF;
  SELECT id INTO v_media FROM content.media WHERE sha256 = p_sha;
  IF v_media IS NULL THEN
    INSERT INTO content.media (storage_key, mime_type, width, height, byte_size, sha256, created_by)
    VALUES (p_key, p_mime, p_width, p_height, p_bytes, p_sha, app.user_id()) RETURNING id INTO v_media;
  ELSE
    -- removed before (its file deleted): back, with the file just written
    UPDATE content.media SET archived_at = NULL, storage_key = p_key, byte_size = p_bytes WHERE id = v_media AND archived_at IS NOT NULL;
  END IF;
  INSERT INTO shop.shop_photos (shop_id, media_id, caption, sort_order, created_by)
  VALUES (v_shop, v_media, nullif(left(p_caption, 200), ''),
          coalesce((SELECT max(sort_order) + 1 FROM shop.shop_photos WHERE shop_id = v_shop AND archived_at IS NULL), 0), app.user_id())
  ON CONFLICT (shop_id, media_id) DO UPDATE SET archived_at = NULL,
    sort_order = coalesce((SELECT max(sort_order) + 1 FROM shop.shop_photos WHERE shop_id = v_shop AND archived_at IS NULL), 0)
    WHERE shop.shop_photos.archived_at IS NOT NULL
  RETURNING id INTO v_photo;
  IF v_photo IS NULL THEN RAISE EXCEPTION 'photo already in shop' USING ERRCODE = 'P0001', HINT = 'duplicate_photo'; END IF;
  RETURN v_photo;
END $$;
COMMENT ON FUNCTION shop.add_photo(text, text, int, int, bigint, text, text) IS 'ร้านเพิ่มรูป (ร้านของ app.shop_id เท่านั้น สูงสุด 30 รูป) คืน id ของ shop_photos';

-- เอารูปออก: คืน storage_key เมื่อไฟล์ไม่มีร้านไหนใช้แล้ว (ให้ API ลบไฟล์) ไม่งั้นคืน null
CREATE FUNCTION shop.remove_photo(p_photo uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_shop uuid := app.shop_id(); v_media uuid; v_key text;
BEGIN
  IF v_shop IS NULL OR NOT app.is_member() THEN RAISE EXCEPTION 'not a member' USING ERRCODE = '42501'; END IF;
  UPDATE shop.shop_photos SET archived_at = now() WHERE id = p_photo AND shop_id = v_shop AND archived_at IS NULL RETURNING media_id INTO v_media;
  IF v_media IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM shop.shop_photos WHERE media_id = v_media AND archived_at IS NULL)
     OR EXISTS (SELECT 1 FROM catalog.bike_model_photos WHERE media_id = v_media AND archived_at IS NULL)
     OR EXISTS (SELECT 1 FROM catalog.city_photos WHERE media_id = v_media AND archived_at IS NULL) THEN RETURN NULL; END IF;
  UPDATE content.media SET archived_at = now() WHERE id = v_media AND storage_key LIKE 'uploads/%' RETURNING storage_key INTO v_key;
  RETURN v_key;
END $$;
REVOKE ALL ON FUNCTION shop.add_photo(text, text, int, int, bigint, text, text), shop.remove_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.add_photo(text, text, int, int, bigint, text, text), shop.remove_photo(uuid) TO chounngang_app;

-- 2) คำขอแก้ข้อมูลร้านที่เปิดแล้ว (ชื่อ ย่าน ที่อยู่ ตำแหน่ง): ร้านละไม่เกิน 1 คำขอที่รออยู่
CREATE TABLE shop.change_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object' AND changes <> '{}'::jsonb AND length(changes::text) <= 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  staff_note text CHECK (length(staff_note) <= 1000),
  handled_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  handled_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE shop.change_requests IS 'ร้านที่เปิดแล้วขอแก้ชื่อ ย่าน ที่อยู่ หรือตำแหน่ง · changes = ค่าใหม่ {nameTh, nameEn, areaName, address, lat, lng} · ทีมงานอนุมัติในหลังบ้าน';
CREATE UNIQUE INDEX change_requests_one_pending ON shop.change_requests (shop_id) WHERE status = 'pending';
CREATE INDEX change_requests_status_idx ON shop.change_requests (status, created_at);
CREATE TRIGGER change_requests_touch BEFORE UPDATE ON shop.change_requests FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.change_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON shop.change_requests TO chounngang_app;
GRANT UPDATE (status, updated_by, updated_at, row_version) ON shop.change_requests TO chounngang_app;
CREATE POLICY change_requests_shop_read ON shop.change_requests FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY change_requests_shop_insert ON shop.change_requests FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND status = 'pending' AND staff_note IS NULL AND handled_by IS NULL);
CREATE POLICY change_requests_shop_withdraw ON shop.change_requests FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND status = 'pending')
  WITH CHECK (status = 'withdrawn');
GRANT SELECT ON shop.change_requests TO chounngang_worker;

-- 3) หลังบ้าน: อนุมัติคำขอ (แก้ชื่อ ย่าน ที่อยู่ ตำแหน่งของร้าน) และซ่อนรูปที่ไม่เหมาะสม
GRANT SELECT ON shop.change_requests, content.media TO chounngang_admin;
GRANT UPDATE (status, staff_note, handled_by, handled_at, updated_by, updated_at, row_version) ON shop.change_requests TO chounngang_admin;
GRANT UPDATE (name_th, name_en, area_name, address, location) ON shop.shops TO chounngang_admin;
GRANT UPDATE (archived_at, updated_by, updated_at, row_version) ON shop.shop_photos, content.media TO chounngang_admin;
GRANT USAGE ON SCHEMA content TO chounngang_admin;
