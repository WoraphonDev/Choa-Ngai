-- Codex: confirmed external payments and their immutable receipts.
BEGIN;
CREATE SEQUENCE pay.shop_receipt_number;
CREATE TABLE pay.shop_invoice_receipts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  invoice_id uuid NOT NULL REFERENCES pay.shop_invoices(id),
  number text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount > 0),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  channel text NOT NULL CHECK (channel IN ('transfer', 'cash')),
  reference text NOT NULL CHECK (reference = upper(btrim(reference)) AND length(reference) BETWEEN 1 AND 100),
  paid_on date NOT NULL,
  issued_on date NOT NULL CHECK (issued_on >= paid_on),
  pdf bytea NOT NULL CHECK (octet_length(pdf) > 0),
  recorded_by uuid NOT NULL REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, reference)
);
CREATE INDEX shop_invoice_receipts_invoice ON pay.shop_invoice_receipts(invoice_id, id);
ALTER TABLE pay.shop_invoice_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_invoice_receipts_read ON pay.shop_invoice_receipts FOR SELECT TO chounngang_app
  USING (EXISTS (SELECT FROM pay.shop_invoices i WHERE i.id = invoice_id AND i.shop_id = app.shop_id()));
GRANT SELECT ON pay.shop_invoice_receipts TO chounngang_app, chounngang_admin;
GRANT INSERT ON pay.shop_invoice_receipts TO chounngang_admin;
GRANT USAGE ON SEQUENCE pay.shop_receipt_number TO chounngang_admin;
COMMIT;
