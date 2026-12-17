-- Codex: issued invoices and their immutable PDF, scoped to the invoiced shop.
BEGIN;
CREATE SEQUENCE pay.shop_invoice_number;
CREATE TABLE pay.shop_invoices (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  draft_id uuid NOT NULL UNIQUE REFERENCES pay.shop_charge_drafts(id),
  shop_id uuid NOT NULL REFERENCES shop.shops(id),
  number text NOT NULL UNIQUE,
  period_month date NOT NULL,
  issued_on date NOT NULL,
  due_on date NOT NULL CHECK (due_on >= issued_on),
  subtotal bigint NOT NULL CHECK (subtotal > 0),
  vat bigint NOT NULL CHECK (vat >= 0),
  pdf bytea NOT NULL CHECK (octet_length(pdf) > 0),
  issued_by uuid NOT NULL REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shop_invoices_by_shop ON pay.shop_invoices(shop_id, issued_on DESC, id DESC);
ALTER TABLE pay.shop_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_invoice_read ON pay.shop_invoices FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));
GRANT SELECT ON pay.shop_invoices TO chounngang_app, chounngang_admin;
GRANT INSERT ON pay.shop_invoices TO chounngang_admin;
GRANT USAGE ON SEQUENCE pay.shop_invoice_number TO chounngang_admin;
-- Row locks serialize issuance and voiding. Only the admin service may write drafts.
COMMIT;
