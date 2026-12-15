-- Codex, 2026-12-15. Limit recorded ad costs by Thailand calendar day.
-- Null means unlimited, zero pauses delivery. No payment is collected here.
BEGIN;

CREATE OR REPLACE FUNCTION ads.sponsored_shops(p_city uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT p.shop_id FROM ads.shop_promotions p JOIN shop.shops s ON s.id = p.shop_id
   WHERE (p_city IS NULL OR s.city_id = p_city) AND s.status = 'active' AND s.archived_at IS NULL
     AND p.ads_enabled AND p.bid_per_click > 0 AND p.archived_at IS NULL
     AND (p.daily_budget IS NULL OR p.daily_budget >= p.bid_per_click + coalesce((
       SELECT sum(e.cost) FROM ads.ad_events e WHERE e.shop_id = p.shop_id
         AND e.created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok')
     ), 0))
   ORDER BY p.bid_per_click DESC, p.shop_id $$;

CREATE OR REPLACE FUNCTION ads.record_event(p_shop text, p_kind text, p_placement text, p_session text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS
$$
DECLARE
  v_shop uuid; v_city uuid; v_bid bigint; v_budget bigint; v_cost bigint := 0; v_spent numeric;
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
                   AND cost > 0 AND created_at > now() - interval '1 day') THEN v_cost := v_bid; END IF;
  ELSE
    RETURN false;
  END IF;
  INSERT INTO ads.ad_events (shop_id, kind, placement, city_id, session_hash, cost, created_by)
  VALUES (v_shop, p_kind, p_placement, v_city, p_session, v_cost, NULL);
  RETURN true;
END $$;
COMMENT ON FUNCTION ads.record_event(text, text, text, text) IS
  'Codex 0044: record ad events with serialized daily budget enforcement in Asia/Bangkok.';
COMMIT;
