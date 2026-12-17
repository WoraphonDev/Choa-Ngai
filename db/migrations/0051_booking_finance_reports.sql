-- Codex: limited reporting data for shop managers and verified transfer observations.
BEGIN;
ALTER TABLE pay.booking_money_operations
  ADD COLUMN reconciled_at timestamptz,
  ADD COLUMN reversed_amount bigint NOT NULL DEFAULT 0
    CHECK (reversed_amount BETWEEN 0 AND amount AND (kind = 'transfer' OR reversed_amount = 0));
GRANT UPDATE (reconciled_at, reversed_amount) ON pay.booking_money_operations TO chounngang_admin;

CREATE FUNCTION pay.weekly_booking_transfers(p_week date)
RETURNS TABLE (
  shop_id uuid, shop_name text, booking_ref text, return_day date, gross bigint,
  commission bigint, net bigint, transferred bigint, reversed bigint, state text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.shop_id, s.name_th, b.ref_no::text, (b.returned_at AT TIME ZONE 'Asia/Bangkok')::date,
    p.amount, b.commission_amount, greatest(0, p.amount - b.commission_amount),
    CASE WHEN o.provider_status = 'succeeded' THEN o.amount ELSE 0 END,
    coalesce(o.reversed_amount, 0),
    CASE WHEN o.reversed_amount > 0 THEN 'reversed'
         WHEN o.provider_status IS NOT NULL THEN o.provider_status
         WHEN o.first_sent_at IS NOT NULL THEN 'unconfirmed'
         WHEN o.approved_by IS NOT NULL THEN 'approved'
         WHEN o.id IS NOT NULL THEN 'review'
         ELSE 'not_prepared' END
  FROM booking.bookings b
  JOIN shop.shops s ON s.id = b.shop_id
  JOIN pay.booking_checkouts p ON p.booking_id = b.id
  LEFT JOIN pay.booking_money_operations o ON o.booking_id = b.id AND o.kind = 'transfer'
  WHERE extract(isodow FROM p_week) = 1 AND b.status = 'returned' AND p.paid_at IS NOT NULL
    AND b.returned_at >= (p_week::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND b.returned_at < ((p_week + 7)::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND (pg_has_role(session_user, 'chounngang_admin', 'USAGE')
         OR (b.shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')))
$$;
REVOKE ALL ON FUNCTION pay.weekly_booking_transfers(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.weekly_booking_transfers(date) TO chounngang_app, chounngang_admin;
COMMIT;
