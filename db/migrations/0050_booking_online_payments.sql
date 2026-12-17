-- Codex: booking checkout and two-person approval of provider money operations.
BEGIN;
ALTER TABLE booking.bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE booking.bookings ADD CHECK (status IN ('awaiting_payment','confirmed','picked_up','returned','cancelled','no_show'));
ALTER TABLE booking.booking_events DROP CONSTRAINT booking_events_kind_check;
ALTER TABLE booking.booking_events ADD CONSTRAINT booking_events_kind_check CHECK (kind IN ('created','dates_changed','cancelled',
  'picked_up','returned','no_show','pms_sent','pms_conflict','conflict_settled','conflict_escalated','moved','addons_added','package_dropped','payment_confirmed'));
CREATE UNIQUE INDEX booking_one_pending_payment ON booking.bookings(customer_id) WHERE status='awaiting_payment';

CREATE TABLE pay.booking_checkouts (
  booking_id uuid PRIMARY KEY REFERENCES booking.bookings(id),
  amount bigint NOT NULL CHECK (amount > 0),
  destination text NOT NULL CHECK (destination ~ '^acct_[A-Za-z0-9]+$'),
  expires_at bigint NOT NULL,
  session_id text UNIQUE,
  checkout_url text,
  payment_intent text UNIQUE,
  paid_at timestamptz,
  CHECK ((session_id IS NULL) = (checkout_url IS NULL)),
  CHECK ((payment_intent IS NULL) = (paid_at IS NULL))
);
ALTER TABLE pay.booking_checkouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_checkout_own ON pay.booking_checkouts TO chounngang_app
  USING (EXISTS (SELECT FROM booking.bookings b WHERE b.id=booking_id AND b.customer_id=app.user_id()))
  WITH CHECK (EXISTS (SELECT FROM booking.bookings b WHERE b.id=booking_id AND b.customer_id=app.user_id() AND b.status='awaiting_payment'));
GRANT SELECT ON pay.booking_checkouts TO chounngang_app, chounngang_admin, chounngang_worker;
GRANT INSERT (booking_id, amount, destination, expires_at) ON pay.booking_checkouts TO chounngang_app;
GRANT UPDATE (session_id, checkout_url) ON pay.booking_checkouts TO chounngang_app;
GRANT UPDATE (payment_intent, paid_at) ON pay.booking_checkouts TO chounngang_worker;
GRANT EXECUTE ON FUNCTION booking.release_inventory(uuid) TO chounngang_worker;

CREATE TABLE pay.booking_money_operations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES pay.booking_checkouts(booking_id),
  kind text NOT NULL CHECK (kind IN ('refund','transfer')),
  amount bigint NOT NULL CHECK (amount > 0),
  created_by uuid NOT NULL REFERENCES core.users(id),
  approved_by uuid REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  first_sent_at timestamptz,
  provider_id text UNIQUE,
  provider_status text CHECK (provider_status IN ('pending','succeeded','failed')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  UNIQUE (booking_id),
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (first_sent_at IS NULL OR approved_by IS NOT NULL),
  CHECK ((provider_id IS NULL) = (provider_status IS NULL))
);
ALTER TABLE pay.booking_money_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_refund_customer_read ON pay.booking_money_operations FOR SELECT TO chounngang_app
  USING (kind='refund' AND EXISTS (SELECT FROM booking.bookings b WHERE b.id=booking_id AND b.customer_id=app.user_id()));
GRANT SELECT (booking_id, kind, amount, provider_status) ON pay.booking_money_operations TO chounngang_app;
GRANT SELECT, INSERT ON pay.booking_money_operations TO chounngang_admin;
GRANT UPDATE (approved_by, approved_at, first_sent_at, provider_id, provider_status) ON pay.booking_money_operations TO chounngang_admin;
COMMIT;
