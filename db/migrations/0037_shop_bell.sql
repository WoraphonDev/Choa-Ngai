-- 0037 กระดิ่งของร้าน: แยกการแจ้งเตือนของร้านออกจากกระดิ่งส่วนตัว
-- เดิมเรื่องของร้าน (จองซ้อน ผลตรวจทริป เคล็ดลับ) เขียนลง core.notifications ของเจ้าของและผู้จัดการ ปนกับกระดิ่งลูกค้าในเว็บลูกค้า
-- ตอนนี้ทุกแถวของร้านมี shop_id: เว็บลูกค้าแสดงเฉพาะ shop_id is null · เว็บร้านแสดงเฉพาะร้านที่เปิดอยู่
-- ยังเป็นหนึ่งแถวต่อหนึ่งคน (อ่านแล้วของใครของมัน RLS เดิม notifications_own_rows ใช้ได้ต่อ)

ALTER TABLE core.notifications ADD COLUMN shop_id uuid;
ALTER TABLE core.notifications ADD CONSTRAINT notifications_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES shop.shops (id) ON DELETE restrict;
CREATE INDEX notifications_shop_id_idx ON core.notifications USING btree (shop_id);
COMMENT ON COLUMN core.notifications.shop_id IS 'ร้านที่เรื่องนี้เป็นของ (Null = กระดิ่งส่วนตัวในเว็บลูกค้า) · เว็บร้านแสดงเฉพาะของร้านที่เปิดอยู่';

-- แถวเดิมที่ลิงก์ไปเว็บร้าน: ของร้านแรกที่คนนั้นอยู่
UPDATE core.notifications n SET shop_id = (
  SELECT m.shop_id FROM shop.shop_members m WHERE m.user_id = n.user_id AND m.archived_at IS NULL ORDER BY m.created_at LIMIT 1)
WHERE n.link LIKE '/partner/%' AND n.shop_id IS NULL;

-- แจ้งทีมร้าน: หนึ่งแถวต่อสมาชิกที่ยังอยู่ (ไม่รวมคนที่ทำเรื่องนั้นเอง) · managers: เฉพาะเจ้าของและผู้จัดการ
-- ผู้เรียกเป็นลูกค้าได้ (จอง ส่งข้อความ ถาม รีวิว) ซึ่ง RLS ไม่ให้เขียนแถวของคนอื่น ฟังก์ชันนี้จึงเขียนให้
-- ลิงก์ต้องชี้ไปในเว็บร้านเท่านั้น · ข้อความจากลูกค้ารวมเป็นแถวเดียวต่อบทสนทนาจนกว่าจะอ่าน
CREATE FUNCTION shop.notify_team(p_shop uuid, p_kind text, p_title text, p_body text, p_link text, p_managers boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_n integer := 0; v_more integer;
BEGIN
  IF p_kind NOT IN ('booking', 'message', 'review', 'question', 'pms', 'system') THEN
    RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023';
  END IF;
  IF p_link IS NOT NULL AND (p_link !~ '^/partner/#/[A-Za-z0-9/._?=&%-]*$' OR length(p_link) > 300) THEN
    RAISE EXCEPTION 'bad_link' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops s WHERE s.id = p_shop) THEN
    RAISE EXCEPTION 'unknown_shop' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'message' AND p_link IS NOT NULL THEN
    UPDATE core.notifications SET title = left(p_title, 200), body = left(p_body, 1000), created_at = now(), created_by = app.user_id()
    WHERE shop_id = p_shop AND kind = 'message' AND link = p_link AND read_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  INSERT INTO core.notifications (user_id, shop_id, kind, title, body, link, created_by)
  SELECT m.user_id, p_shop, p_kind, left(p_title, 200), left(p_body, 1000), p_link, app.user_id()
  FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id AND u.archived_at IS NULL
  WHERE m.shop_id = p_shop AND m.archived_at IS NULL
    AND (NOT p_managers OR m.role IN ('owner', 'manager'))
    AND m.user_id IS DISTINCT FROM app.user_id()
    AND NOT (p_kind = 'message' AND EXISTS (SELECT 1 FROM core.notifications x WHERE x.user_id = m.user_id AND x.shop_id = p_shop
                                             AND x.kind = 'message' AND x.link = p_link AND x.read_at IS NULL));
  GET DIAGNOSTICS v_more = ROW_COUNT;
  RETURN v_n + v_more;
END $$;

REVOKE ALL ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean) TO chounngang_app, chounngang_worker, chounngang_admin;
COMMENT ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean) IS 'แจ้งทีมร้านในกระดิ่งของเว็บร้าน: หนึ่งแถวต่อสมาชิก ไม่รวมคนที่ทำเรื่องนั้นเอง ลิงก์ต้องอยู่ในเว็บร้าน';
