-- Codex: run with psql after migration 0044 on a development database with an active ad fixture.
-- All changes are rolled back.
BEGIN;
DO $test$
DECLARE s text; sid uuid; bid bigint; spent bigint; ok boolean;
BEGIN
  SELECT sh.slug, p.shop_id, p.bid_per_click INTO s, sid, bid
    FROM ads.shop_promotions p JOIN shop.shops sh ON sh.id=p.shop_id
    WHERE p.ads_enabled AND p.bid_per_click > 0 AND sh.status='active' AND sh.archived_at IS NULL AND p.archived_at IS NULL LIMIT 1;
  IF sid IS NULL THEN RAISE EXCEPTION 'no active ad fixture'; END IF;
  SELECT coalesce(sum(cost),0) INTO spent FROM ads.ad_events WHERE shop_id=sid
    AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok');
  UPDATE ads.shop_promotions SET daily_budget=spent+bid WHERE shop_id=sid;
  SELECT ads.record_event(s,'click','search_top', 'codex-test-' || gen_random_uuid()::text) INTO ok;
  IF NOT ok THEN RAISE EXCEPTION 'first click rejected'; END IF;
  SELECT ads.record_event(s,'click','search_top', 'codex-test-' || gen_random_uuid()::text) INTO ok;
  IF ok THEN RAISE EXCEPTION 'budget exceeded'; END IF;
  IF EXISTS (SELECT 1 FROM ads.sponsored_shops(null) x WHERE x=sid) THEN RAISE EXCEPTION 'exhausted shop still sponsored'; END IF;
  UPDATE ads.shop_promotions SET daily_budget=0 WHERE shop_id=sid;
  IF ads.record_event(s,'view','search_top','codex-test') THEN RAISE EXCEPTION 'zero budget accepted'; END IF;
END $test$;

ROLLBACK;
