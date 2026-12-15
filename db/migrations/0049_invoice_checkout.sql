-- Codex: keep one active Stripe checkout per invoice, including delayed payments.
BEGIN;
CREATE TABLE pay.invoice_checkouts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  invoice_id uuid NOT NULL REFERENCES pay.shop_invoices(id),
  amount bigint NOT NULL CHECK (amount > 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paid', 'closed')),
  expires_at bigint NOT NULL,
  session_id text UNIQUE,
  checkout_url text,
  CHECK ((session_id IS NULL) = (checkout_url IS NULL))
);
CREATE UNIQUE INDEX invoice_checkout_active ON pay.invoice_checkouts(invoice_id) WHERE state = 'active';
ALTER TABLE pay.invoice_checkouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoice_checkout_read ON pay.invoice_checkouts FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT FROM pay.shop_invoices i WHERE i.id = invoice_id));
CREATE POLICY invoice_checkout_insert ON pay.invoice_checkouts FOR INSERT TO chounngang_app
  WITH CHECK (state = 'active' AND session_id IS NULL AND EXISTS (SELECT FROM pay.shop_invoices i WHERE i.id = invoice_id));
CREATE POLICY invoice_checkout_bind ON pay.invoice_checkouts FOR UPDATE TO chounngang_app
  USING (state = 'active' AND EXISTS (SELECT FROM pay.shop_invoices i WHERE i.id = invoice_id));
GRANT SELECT ON pay.invoice_checkouts TO chounngang_app, chounngang_admin;
GRANT INSERT (invoice_id, amount, expires_at) ON pay.invoice_checkouts TO chounngang_app;
GRANT UPDATE (session_id, checkout_url) ON pay.invoice_checkouts TO chounngang_app;
GRANT UPDATE (state) ON pay.invoice_checkouts TO chounngang_admin;
ALTER TABLE pay.shop_invoice_receipts DROP CONSTRAINT shop_invoice_receipts_channel_check;
ALTER TABLE pay.shop_invoice_receipts ADD CHECK (channel IN ('transfer', 'cash', 'stripe'));
ALTER TABLE pay.shop_invoice_receipts ALTER COLUMN recorded_by DROP NOT NULL;
ALTER TABLE pay.shop_invoice_receipts ADD CHECK ((channel = 'stripe') = (recorded_by IS NULL));
COMMIT;
