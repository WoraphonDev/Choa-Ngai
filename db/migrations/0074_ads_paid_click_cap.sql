-- 0074 เพดานคลิกโฆษณาที่คิดเงินต่อร้านต่อชั่วโมง (ตรวจซ้ำ 22 ธ.ค. 2026 ข้อ 4, ต่อจาก FIX-05)
--   เดิมคิดเงินคลิกแรกของแต่ละที่อยู่ IP ต่อร้านต่อวัน คนที่มีที่อยู่จำนวนมากจึงยังเผางบของร้านคู่แข่งได้
--   ตอนนี้ร้านหนึ่งจ่ายค่าคลิกไม่เกิน ads.max_paid_clicks_hour ครั้งในหนึ่งชั่วโมงที่ผ่านมา รวมทุกที่อยู่ คลิกที่เกินยังบันทึกไว้แต่ไม่คิดเงิน
--   ทีมงานจึงยังเห็นการยิงคลิก (ads.click_spike) · งบต่อวันของร้านทำงานตามเดิม
--   ไม่มีตารางหรือคอลัมน์ใหม่ · ทีมงาน admin แก้ค่าได้ที่ หลังบ้าน › ค่าตั้งค่ากลาง › โฆษณา

BEGIN;

INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('ads.max_paid_clicks_hour', 'ads', 'คลิกที่คิดเงินต่อร้านต่อชั่วโมง', 'ร้านหนึ่งจ่ายค่าคลิกไม่เกินเท่านี้ในหนึ่งชั่วโมง รวมผู้เข้าชมทุกคน · กันคู่แข่งยิงคลิกเผางบ · คลิกที่เกินยังนับไว้แต่ไม่คิดเงิน', 'integer', '60', '60', 1, 10000, 'คลิก', 4)
ON CONFLICT (key) DO NOTHING;

/* as 0044, with the hourly cap: a click past it is kept with no cost. The promotion row is locked above, so two clicks at
   once cannot both be the last one paid */
CREATE OR REPLACE FUNCTION ads.record_event(p_shop text, p_kind text, p_placement text, p_session text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS
$$
DECLARE
  v_shop uuid; v_city uuid; v_bid bigint; v_budget bigint; v_cost bigint := 0; v_spent numeric; v_cap integer;
BEGIN
  -- Serialize clicks with each other and with changes to this shop's promotion.
  SELECT s.id, s.city_id, p.bid_per_click, p.daily_budget INTO v_shop, v_city, v_bid, v_budget
  FROM shop.shops s JOIN ads.shop_promotions p ON p.shop_id = s.id
  WHERE s.slug = p_shop AND s.status = 'active' AND s.archived_at IS NULL
    AND p.ads_enabled AND p.archived_at IS NULL AND p.bid_per_click > 0
  FOR UPDATE OF p;
  IF v_shop IS NULL THEN RETURN false; END IF;
  IF v_budget IS NOT NULL THEN
    SELECT coalesce(sum(cost), 0) INTO v_spent FROM ads.ad_events WHERE shop_id = v_shop
      AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok');
    IF v_spent + v_bid > v_budget THEN RETURN false; END IF;
  END IF;
  IF p_kind = 'view' THEN
    IF EXISTS (SELECT 1 FROM ads.ad_events WHERE shop_id = v_shop AND kind = 'view' AND session_hash = p_session
               AND created_at > now() - interval '1 hour') THEN RETURN false; END IF;
  ELSIF p_kind = 'click' THEN
    IF NOT EXISTS (SELECT 1 FROM ads.ad_events WHERE shop_id = v_shop AND kind = 'click' AND session_hash = p_session
                   AND cost > 0 AND created_at > now() - interval '1 day') THEN
      SELECT coalesce((SELECT (s.value #>> '{}')::integer FROM sys.settings s WHERE s.key = 'ads.max_paid_clicks_hour' AND s.archived_at IS NULL), 60) INTO v_cap;
      IF (SELECT count(*) FROM ads.ad_events WHERE shop_id = v_shop AND kind = 'click' AND cost > 0
          AND created_at > now() - interval '1 hour') < v_cap THEN v_cost := v_bid; END IF;
    END IF;
  ELSE
    RETURN false;
  END IF;
  INSERT INTO ads.ad_events (shop_id, kind, placement, city_id, session_hash, cost, created_by)
  VALUES (v_shop, p_kind, p_placement, v_city, p_session, v_cost, NULL);
  RETURN true;
END $$;
COMMENT ON FUNCTION ads.record_event(text, text, text, text) IS
  'บันทึกการเห็น/คลิกโฆษณาของร้าน ล็อกทีละร้าน: ไม่เกินงบต่อวัน (0044) และคิดเงินไม่เกิน ads.max_paid_clicks_hour คลิกต่อชั่วโมง (0074)';

COMMIT;
