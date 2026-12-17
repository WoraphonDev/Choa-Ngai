-- Codex: run after 0046 on a development database. All changes are rolled back.
BEGIN;
DO $test$
DECLARE sid uuid; actor uuid; month_start date; first_id uuid; duplicate_id uuid; next_id uuid;
BEGIN
  SELECT b.shop_id, date_trunc('month', b.returned_at AT TIME ZONE 'Asia/Bangkok')::date
    INTO sid, month_start FROM booking.bookings b
    WHERE b.status = 'returned' AND b.payment_mode = 'at_shop' AND b.currency = 'THB'
      AND b.commission_amount > 0 AND b.archived_at IS NULL
      AND b.returned_at < (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok')
    ORDER BY b.returned_at DESC LIMIT 1;
  SELECT id INTO actor FROM core.users WHERE archived_at IS NULL LIMIT 1;
  IF sid IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'missing test fixture'; END IF;
  IF has_table_privilege('chounngang_app', 'pay.shop_charge_drafts', 'SELECT')
     OR has_table_privilege('chounngang_app', 'pay.shop_charge_draft_bookings', 'SELECT')
     OR NOT has_table_privilege('chounngang_admin', 'pay.shop_charge_draft_bookings', 'SELECT')
     OR has_function_privilege('chounngang_app', 'pay.create_shop_charge_draft(uuid,date,uuid)', 'EXECUTE')
     OR has_function_privilege('chounngang_worker', 'pay.create_shop_charge_draft(uuid,date,uuid)', 'EXECUTE')
  THEN RAISE EXCEPTION 'unexpected access'; END IF;
  IF EXISTS (SELECT 1 FROM pay.shop_charge_drafts WHERE shop_id = sid AND period_month = month_start AND status = 'draft')
  THEN RAISE EXCEPTION 'fixture already has a draft'; END IF;
  first_id := pay.create_shop_charge_draft(sid, month_start, actor);
  IF first_id IS NULL THEN RAISE EXCEPTION 'draft not created'; END IF;
  duplicate_id := pay.create_shop_charge_draft(sid, month_start, actor);
  IF duplicate_id IS NOT NULL THEN RAISE EXCEPTION 'duplicate draft created'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pay.shop_charge_drafts WHERE id = first_id AND commission > 0 AND status = 'draft')
  THEN RAISE EXCEPTION 'incorrect snapshot'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pay.shop_charge_drafts d
    WHERE d.id = first_id AND d.has_booking_snapshot
      AND d.booking_count = (SELECT count(*) FROM pay.shop_charge_draft_bookings WHERE draft_id = first_id)
      AND d.commission = (SELECT sum(commission_amount) FROM pay.shop_charge_draft_bookings WHERE draft_id = first_id))
  THEN RAISE EXCEPTION 'snapshot totals differ from draft'; END IF;
  IF EXISTS (
    SELECT ref_no, total_amount, commission_rate, commission_amount FROM booking.bookings
    WHERE shop_id = sid AND status = 'returned' AND payment_mode = 'at_shop'
      AND archived_at IS NULL AND currency = 'THB'
      AND returned_at >= (month_start::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND returned_at < ((month_start + interval '1 month') AT TIME ZONE 'Asia/Bangkok')
    EXCEPT
    SELECT booking_ref, total_amount, commission_rate, commission_amount
      FROM pay.shop_charge_draft_bookings WHERE draft_id = first_id
  ) THEN RAISE EXCEPTION 'booking evidence differs from source'; END IF;
  UPDATE pay.shop_charge_drafts SET status = 'void', voided_by = actor, voided_at = now(), void_reason = 'test correction'
    WHERE id = first_id;
  next_id := pay.create_shop_charge_draft(sid, month_start, actor);
  IF next_id IS NULL OR next_id = first_id THEN RAISE EXCEPTION 'replacement draft failed'; END IF;
END $test$;
ROLLBACK;
