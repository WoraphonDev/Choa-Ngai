-- Codex: preserve booking evidence alongside each new charge draft.
BEGIN;
ALTER TABLE pay.shop_charge_drafts ADD COLUMN has_booking_snapshot boolean NOT NULL DEFAULT false;

CREATE TABLE pay.shop_charge_draft_bookings (
  draft_id uuid NOT NULL REFERENCES pay.shop_charge_drafts(id),
  booking_ref text NOT NULL,
  total_amount bigint NOT NULL CHECK (total_amount >= 0),
  commission_rate numeric NOT NULL CHECK (commission_rate BETWEEN 0 AND 1),
  commission_amount bigint NOT NULL CHECK (commission_amount >= 0),
  PRIMARY KEY (draft_id, booking_ref)
);
ALTER TABLE pay.shop_charge_draft_bookings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON pay.shop_charge_draft_bookings TO chounngang_admin;

CREATE OR REPLACE FUNCTION pay.create_shop_charge_draft(p_shop uuid, p_month date, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE draft_id uuid;
BEGIN
  IF p_month IS NULL OR extract(day from p_month) <> 1
     OR p_month >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date
     OR p_month < date '2000-01-01' THEN
    RAISE EXCEPTION 'invalid period' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops WHERE id = p_shop) THEN
    RAISE EXCEPTION 'unknown shop' USING ERRCODE = '22023';
  END IF;
  WITH bookings AS MATERIALIZED (
    SELECT ref_no, total_amount, commission_rate, commission_amount
    FROM booking.bookings WHERE shop_id = p_shop AND status = 'returned' AND payment_mode = 'at_shop'
      AND archived_at IS NULL AND currency = 'THB'
      AND returned_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND returned_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')
  ), totals AS (
    SELECT count(*)::int AS booking_count, coalesce(sum(commission_amount), 0)::bigint AS commission,
      (SELECT coalesce(sum(cost), 0)::bigint FROM ads.ad_events WHERE shop_id = p_shop
        AND created_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
        AND created_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')) AS advertising
    FROM bookings
  ), new_draft AS (
    INSERT INTO pay.shop_charge_drafts
      (shop_id, period_month, booking_count, commission, advertising, created_by, has_booking_snapshot)
    SELECT p_shop, p_month, booking_count, commission, advertising, p_actor, true
    FROM totals WHERE commission + advertising > 0
    ON CONFLICT (shop_id, period_month) WHERE status = 'draft' DO NOTHING
    RETURNING id
  ), snapshots AS (
    INSERT INTO pay.shop_charge_draft_bookings
      (draft_id, booking_ref, total_amount, commission_rate, commission_amount)
    SELECT new_draft.id, b.ref_no, b.total_amount, b.commission_rate, b.commission_amount
    FROM new_draft CROSS JOIN bookings b
  )
  SELECT id INTO draft_id FROM new_draft;
  RETURN draft_id;
END $$;
COMMIT;
