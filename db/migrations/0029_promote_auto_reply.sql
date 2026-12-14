-- 0029 — โปรโมตร้าน และตอบอัตโนมัติ ย้ายจากเบราว์เซอร์มาเก็บที่เซิร์ฟเวอร์
--   - โปรแกรมร้านแนะนำ: ร้าน (เจ้าของหรือผู้จัดการ) เข้าหรือออกเองได้ ค่าคอมมิชชันเปลี่ยนตามค่าตั้งค่ากลาง
--     (commission.preferred_rate / commission.rate) ร้านเลือกอัตราเองไม่ได้ จึงทำผ่านฟังก์ชันนี้ที่เดียว
--     เพราะ role ของ API แก้ is_preferred และ commission_rate ของร้านตรง ๆ ไม่ได้ (0014)
--     การจองที่มีอยู่แล้วคงอัตราตอนจองไว้ (booking.bookings.commission_rate)
--   - โฆษณาในผลการค้นหา: ราคาต่อคลิกและเปิด/ปิด อยู่ใน ads.shop_promotions (RLS ให้เฉพาะสมาชิกร้าน)
--     การแสดงผลและการคลิกบันทึกด้วย ads.record_event ที่คิดราคาคลิกจากราคาของร้านตอนนั้น
--     ยังไม่มีการเรียกเก็บเงินจริงและงบต่อวัน (รอส่วนการเงิน docs/FINANCE-PLAN.md)
--   - ตอบอัตโนมัติ: ใช้คอลัมน์ shop.shops.auto_reply_enabled ที่มีอยู่แล้ว (ร้านแก้ได้ตั้งแต่ 0014)
BEGIN;

-- ---------- ร้านเข้าหรือออกจากโปรแกรมร้านแนะนำ → ค่าคอมมิชชันใหม่ของร้าน ----------
-- เงื่อนไขการเข้า (คะแนนขั้นต่ำ ไม่มีการจองซ้อนค้าง) ตรวจที่นี่ด้วย ไม่ใช่แค่ใน API
CREATE FUNCTION ads.set_preferred(p_on boolean) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS
$$
DECLARE
  v_shop uuid := app.shop_id();
  v_rate numeric;
  v_min numeric;
  v_score numeric;
BEGIN
  IF v_shop IS NULL OR coalesce(app.shop_role(), '') NOT IN ('owner', 'manager') THEN   -- not a member: null role
    RAISE EXCEPTION 'owner_only' USING ERRCODE = 'insufficient_privilege';   -- 403 forbidden
  END IF;
  IF p_on THEN
    SELECT coalesce((SELECT (value #>> '{}')::numeric FROM sys.settings WHERE key = 'preferred.min_score' AND archived_at IS NULL), 8.0) INTO v_min;
    SELECT review_score INTO v_score FROM shop.shops WHERE id = v_shop;
    IF coalesce(v_score, 0) < v_min THEN
      RAISE EXCEPTION 'not preferred: score' USING HINT = 'score_too_low';   -- 409, as server/lib/errors.js names it
    END IF;
    IF EXISTS (SELECT 1 FROM booking.bookings WHERE shop_id = v_shop AND status = 'confirmed' AND pms_status = 'conflict') THEN
      RAISE EXCEPTION 'not preferred: overbooking' USING HINT = 'overbooking_open';
    END IF;
  END IF;
  SELECT coalesce((SELECT (value #>> '{}')::numeric FROM sys.settings
                   WHERE key = CASE WHEN p_on THEN 'commission.preferred_rate' ELSE 'commission.rate' END AND archived_at IS NULL),
                  CASE WHEN p_on THEN 0.15 ELSE 0.12 END) INTO v_rate;
  UPDATE shop.shops SET is_preferred = p_on, commission_rate = v_rate, updated_by = app.user_id() WHERE id = v_shop;
  INSERT INTO ads.shop_promotions (shop_id, preferred_enabled, preferred_since, bid_per_click)
  VALUES (v_shop, p_on, CASE WHEN p_on THEN now() END, 0)
  ON CONFLICT (shop_id) DO UPDATE SET
    preferred_enabled = p_on,
    preferred_since = CASE WHEN p_on THEN coalesce(ads.shop_promotions.preferred_since, now()) END,
    updated_by = app.user_id();
  RETURN v_rate;
END $$;
REVOKE ALL ON FUNCTION ads.set_preferred(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ads.set_preferred(boolean) TO chounngang_app;

-- ---------- ร้านที่ซื้อตำแหน่งโฆษณา: p_city เป็น null = ทุกจุดหมาย (หน้าค้นหาโหลดทุกเมืองในครั้งเดียว) ----------
CREATE OR REPLACE FUNCTION ads.sponsored_shops(p_city uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT p.shop_id FROM ads.shop_promotions p JOIN shop.shops s ON s.id = p.shop_id
   WHERE (p_city IS NULL OR s.city_id = p_city) AND s.status = 'active' AND s.archived_at IS NULL
     AND p.ads_enabled AND p.bid_per_click > 0 AND p.archived_at IS NULL
   ORDER BY p.bid_per_click DESC, p.shop_id $$;

-- ---------- การแสดงผลหรือการคลิกการ์ดโฆษณาของร้าน (ไม่ต้องเข้าระบบ ไม่เก็บข้อมูลส่วนตัว) ----------
-- p_session คือค่าสุ่มของแท็บเบราว์เซอร์ที่ API แฮชแล้ว · นับการแสดงผล 1 ครั้งต่อร้านต่อชั่วโมงต่อแท็บ
-- และคลิกที่คิดเงิน 1 ครั้งต่อร้านต่อวันต่อแท็บ (คลิกซ้ำบันทึกเป็น 0 บาท) ร้านที่ปิดโฆษณาแล้วไม่บันทึก
-- → true เมื่อบันทึก
CREATE FUNCTION ads.record_event(p_shop text, p_kind text, p_placement text, p_session text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS
$$
DECLARE
  v_shop uuid; v_city uuid; v_bid bigint; v_cost bigint := 0;
BEGIN
  SELECT s.id, s.city_id, p.bid_per_click INTO v_shop, v_city, v_bid
  FROM shop.shops s JOIN ads.shop_promotions p ON p.shop_id = s.id
  WHERE s.slug = p_shop AND s.status = 'active' AND s.archived_at IS NULL AND p.ads_enabled AND p.archived_at IS NULL;
  IF v_shop IS NULL THEN RETURN false; END IF;
  IF p_kind = 'view' THEN
    IF EXISTS (SELECT 1 FROM ads.ad_events WHERE shop_id = v_shop AND kind = 'view' AND session_hash = p_session
               AND created_at > now() - interval '1 hour') THEN RETURN false; END IF;
  ELSIF p_kind = 'click' THEN
    IF NOT EXISTS (SELECT 1 FROM ads.ad_events WHERE shop_id = v_shop AND kind = 'click' AND session_hash = p_session
                   AND cost > 0 AND created_at > now() - interval '1 day') THEN v_cost := v_bid; END IF;
  ELSE
    RETURN false;
  END IF;
  INSERT INTO ads.ad_events (shop_id, kind, placement, city_id, session_hash, cost, created_by)
  VALUES (v_shop, p_kind, p_placement, v_city, p_session, v_cost, NULL);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ads.record_event(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ads.record_event(text, text, text, text) TO chounngang_app;

-- อ่านสถิติของร้านตัวเอง และการคลิกซ้ำของแท็บเดียวกัน ได้เร็ว
CREATE INDEX ad_events_shop_created_idx ON ads.ad_events (shop_id, created_at);

-- ร้านในโปรแกรมร้านแนะนำของข้อมูลตัวอย่าง: ให้สองที่ตรงกัน (shop.shops.is_preferred คือค่าที่ลูกค้าเห็น)
UPDATE ads.shop_promotions p SET preferred_enabled = s.is_preferred,
       preferred_since = CASE WHEN s.is_preferred THEN coalesce(p.preferred_since, now()) END
FROM shop.shops s WHERE s.id = p.shop_id AND p.preferred_enabled IS DISTINCT FROM s.is_preferred;

COMMENT ON FUNCTION ads.set_preferred(boolean) IS 'ร้านเข้า/ออกโปรแกรมร้านแนะนำ: is_preferred และค่าคอมมิชชันจากค่าตั้งค่ากลาง · เฉพาะเจ้าของหรือผู้จัดการ · คืนอัตราใหม่';
COMMENT ON FUNCTION ads.record_event(text, text, text, text) IS 'บันทึกการแสดงผล/คลิกการ์ดโฆษณาของร้าน ราคาคลิกจาก bid_per_click ตอนนั้น · กันนับซ้ำต่อแท็บ';

COMMIT;
