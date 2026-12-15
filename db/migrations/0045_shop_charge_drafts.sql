-- Codex, 2026-12-15. Internal charge drafts only. No invoice issuance or payment collection.
BEGIN;
CREATE TABLE pay.shop_charge_drafts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops(id),
  period_month date NOT NULL CHECK (extract(day from period_month) = 1),
  booking_count integer NOT NULL CHECK (booking_count >= 0),
  commission bigint NOT NULL CHECK (commission >= 0),
  advertising bigint NOT NULL CHECK (advertising >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'void')),
  created_by uuid NOT NULL REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES core.users(id),
  voided_at timestamptz,
  void_reason text CHECK (length(void_reason) BETWEEN 5 AND 300),
  CHECK (commission + advertising > 0),
  CHECK ((status = 'draft' AND voided_by IS NULL AND voided_at IS NULL AND void_reason IS NULL)
      OR (status = 'void' AND voided_by IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE UNIQUE INDEX shop_charge_drafts_current ON pay.shop_charge_drafts(shop_id, period_month) WHERE status = 'draft';
ALTER TABLE pay.shop_charge_drafts ENABLE ROW LEVEL SECURITY;
-- Only the back office role may inspect drafts; app and worker have no table grants.
GRANT USAGE ON SCHEMA pay TO chounngang_admin;
GRANT SELECT ON pay.shop_charge_drafts TO chounngang_admin;
GRANT UPDATE (status, voided_by, voided_at, void_reason) ON pay.shop_charge_drafts TO chounngang_admin;

CREATE FUNCTION pay.create_shop_charge_draft(p_shop uuid, p_month date, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer; c bigint; a bigint; draft_id uuid;
BEGIN
  IF p_month IS NULL OR extract(day from p_month) <> 1
     OR p_month >= date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok')::date
     OR p_month < date '2000-01-01' THEN
    RAISE EXCEPTION 'invalid period' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shop.shops WHERE id = p_shop) THEN
    RAISE EXCEPTION 'unknown shop' USING ERRCODE = '22023';
  END IF;
  SELECT count(*)::int, coalesce(sum(commission_amount), 0)::bigint INTO n, c
  FROM booking.bookings WHERE shop_id = p_shop AND status = 'returned' AND payment_mode = 'at_shop'
    AND archived_at IS NULL AND currency = 'THB'
    AND returned_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND returned_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok');
  SELECT coalesce(sum(cost), 0)::bigint INTO a FROM ads.ad_events WHERE shop_id = p_shop
    AND created_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND created_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok');
  IF c + a = 0 THEN RETURN NULL; END IF;
  INSERT INTO pay.shop_charge_drafts(shop_id, period_month, booking_count, commission, advertising, created_by)
  VALUES (p_shop, p_month, n, c, a, p_actor)
  ON CONFLICT (shop_id, period_month) WHERE status = 'draft' DO NOTHING
  RETURNING id INTO draft_id;
  RETURN draft_id;
END $$;
REVOKE ALL ON FUNCTION pay.create_shop_charge_draft(uuid, date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.create_shop_charge_draft(uuid, date, uuid) TO chounngang_admin;
COMMENT ON TABLE pay.shop_charge_drafts IS 'Codex: internal snapshots of shop charges; drafts are not invoices or payments.';
COMMIT;
