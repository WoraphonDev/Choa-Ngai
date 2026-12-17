-- Review fixes to the Codex finance workflow (0049-0051).
-- 1) A shop's invoice checkout attempt that never got a Stripe session (Stripe failed or timed out) used to stay 'active'
--    for good: no new attempt could be made (one active per invoice) and the back office could not record a payment.
--    The shop's API may now close such an attempt, and only such an attempt (server/routes/invoice-checkout.js).
-- 2) Paid no-show bookings are settled like returned ones: transferred to the shop less the commission, so they show in
--    the weekly transfer report on the day the shop marked the no-show.
-- 3) The shop's invoice page shows how an invoice adds up (commission, bookings, advertising). The shop may read those
--    columns of its own drafts, and only once an invoice was issued from them: unissued drafts stay back-office only.
BEGIN;
GRANT UPDATE (state) ON pay.invoice_checkouts TO chounngang_app;
CREATE POLICY invoice_checkout_close_unbound ON pay.invoice_checkouts FOR UPDATE TO chounngang_app
  USING (state = 'active' AND session_id IS NULL AND EXISTS (SELECT FROM pay.shop_invoices i WHERE i.id = invoice_id))
  WITH CHECK (state = 'closed' AND session_id IS NULL);

GRANT SELECT (id, shop_id, commission, advertising, booking_count) ON pay.shop_charge_drafts TO chounngang_app;
CREATE POLICY shop_charge_draft_invoiced_read ON pay.shop_charge_drafts FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND EXISTS (SELECT FROM pay.shop_invoices i WHERE i.draft_id = shop_charge_drafts.id));

CREATE OR REPLACE FUNCTION pay.weekly_booking_transfers(p_week date)
RETURNS TABLE (
  shop_id uuid, shop_name text, booking_ref text, return_day date, gross bigint,
  commission bigint, net bigint, transferred bigint, reversed bigint, state text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.shop_id, s.name_th, b.ref_no::text, (coalesce(b.returned_at, b.no_show_at) AT TIME ZONE 'Asia/Bangkok')::date,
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
  WHERE extract(isodow FROM p_week) = 1 AND b.status IN ('returned', 'no_show') AND p.paid_at IS NOT NULL
    AND coalesce(b.returned_at, b.no_show_at) >= (p_week::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND coalesce(b.returned_at, b.no_show_at) < ((p_week + 7)::timestamp AT TIME ZONE 'Asia/Bangkok')
    AND (pg_has_role(session_user, 'chounngang_admin', 'USAGE')
         OR (b.shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager')))
$$;
COMMIT;
