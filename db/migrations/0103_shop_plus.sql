-- 0103 ร้านแนะนำพลัส (KickRent ข้อ 7.3 และ 3.14 ลำดับ 8, 18)
--   ร้านที่มีป้ายจ่าย 3% ของฐานค่าจองเพื่ออยู่อันดับแรก · ลูกค้าไม่จ่ายเพิ่ม และไม่หักจากเงินที่ร้านได้รับ เก็บในใบแจ้งหนี้รายเดือน
--   ใครอยู่ในพลัส: shop.shops.in_plus (0102) · อัตราเก็บกับการจองตอนจอง แยกจากค่าคอม

-- ---------- เงื่อนไขพลัสของการจอง ----------
CREATE TABLE booking.plus_terms (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL UNIQUE REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  rate numeric NOT NULL CHECK (rate > 0 AND rate <= 1),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE booking.plus_terms IS 'การจองที่เกิดตอนร้านอยู่ในร้านแนะนำพลัส (0103) · มีแถว = คิดค่าพลัสเมื่อคืนรถแล้ว แม้ร้านออกจากพลัสทีหลัง · ยอด = booking.plus_amount(ฐานค่าจองล่าสุด, อัตรา)';
COMMENT ON COLUMN booking.plus_terms.shop_id IS 'ร้านของการจอง';
COMMENT ON COLUMN booking.plus_terms.booking_id IS 'การจอง';
COMMENT ON COLUMN booking.plus_terms.rate IS 'อัตราค่าพลัส ณ วันจอง 0.03 = 3% (ค่าตั้ง plus.rate)';
CREATE INDEX plus_terms_shop_idx ON booking.plus_terms (shop_id, created_at DESC);
CREATE TRIGGER plus_terms_touch BEFORE UPDATE ON booking.plus_terms FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.plus_terms ENABLE ROW LEVEL SECURITY;   -- ลูกค้าไม่เห็น ร้านถามผ่าน booking.my_plus
GRANT SELECT ON booking.plus_terms TO chounngang_admin, chounngang_worker;

CREATE FUNCTION booking.plus_amount(p_base bigint, p_rate numeric) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT floor(p_base * p_rate + 0.5)::bigint $$;
COMMENT ON FUNCTION booking.plus_amount(bigint, numeric) IS 'ค่าพลัส (สตางค์) = ฐานของค่าจอง × อัตรา ครึ่งสตางค์ปัดขึ้น (0103)';
REVOKE ALL ON FUNCTION booking.plus_amount(bigint, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.plus_amount(bigint, numeric) TO chounngang_admin, chounngang_worker;

-- เก็บตอนที่ค่าจองของการจองถูกเก็บ จึงครบทุกทางที่เกิดการจอง รวมการย้ายมาจากร้านอื่น (ใช้ร้านใหม่) · การจองที่ไม่มีค่าจองไม่มีค่าพลัส
CREATE FUNCTION booking.keep_plus() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO booking.plus_terms (shop_id, booking_id, rate)
  SELECT s.id, b.id, r.rate
    FROM booking.bookings b JOIN shop.shops s ON s.id = b.shop_id,
         (SELECT coalesce((SELECT (value #>> '{}')::numeric FROM sys.settings WHERE key = 'plus.rate' AND archived_at IS NULL), 0.03) AS rate) r
   WHERE b.id = NEW.booking_id AND s.in_plus AND s.is_recommended AND s.status = 'active' AND r.rate > 0
     AND coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'badge.on'), true)
  ON CONFLICT (booking_id) DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION booking.keep_plus() FROM PUBLIC;
CREATE TRIGGER booking_fees_keep_plus AFTER INSERT ON booking.booking_fees FOR EACH ROW EXECUTE FUNCTION booking.keep_plus();

-- ค่าพลัสของการจอง สำหรับร้านนั้นเท่านั้น: ร้านไม่เห็นค่าจองหรือฐานของค่าจอง (0085)
CREATE FUNCTION booking.my_plus(p_booking uuid) RETURNS TABLE (rate numeric, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.rate, booking.plus_amount(f.base_amount, p.rate)
    FROM booking.plus_terms p JOIN booking.booking_fees f ON f.booking_id = p.booking_id
   WHERE p.booking_id = p_booking AND p.archived_at IS NULL AND p.shop_id = app.shop_id() AND app.is_member()
$$;
COMMENT ON FUNCTION booking.my_plus(uuid) IS 'ค่าพลัสของการจองนี้ถ้าคืนรถแล้ว (0103) ตอบเฉพาะร้านของการจอง · ไม่มีแถว = ไม่คิด';
REVOKE ALL ON FUNCTION booking.my_plus(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.my_plus(uuid) TO chounngang_app;

-- ---------- ร้านเข้าและออก: เจ้าของหรือผู้จัดการ เฉพาะร้านที่มีป้าย ----------
CREATE FUNCTION shop.set_plus(p_on boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  s record;
BEGIN
  IF app.shop_id() IS NULL OR coalesce(app.shop_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'owner_only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT is_recommended, status INTO s FROM shop.shops WHERE id = app.shop_id() FOR NO KEY UPDATE;   -- ชนกับการถอดป้าย: รอกันที่แถวนี้
  IF p_on AND (NOT s.is_recommended OR s.status <> 'active') THEN RAISE EXCEPTION 'no_badge' USING HINT = 'no_badge'; END IF;
  IF p_on AND NOT coalesce((SELECT value = 'true'::jsonb FROM sys.settings WHERE key = 'badge.on'), true) THEN RAISE EXCEPTION 'badges_off' USING HINT = 'badges_off'; END IF;
  UPDATE shop.shops SET in_plus = p_on, updated_by = app.user_id() WHERE id = app.shop_id() AND in_plus <> p_on;
  RETURN p_on;
END $$;
COMMENT ON FUNCTION shop.set_plus(boolean) IS 'ร้านเข้าหรือออกจากร้านแนะนำพลัส (0103): เจ้าของหรือผู้จัดการ เข้าได้เฉพาะร้านที่มีป้าย';
REVOKE ALL ON FUNCTION shop.set_plus(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.set_plus(boolean) TO chounngang_app;

-- ---------- ร่างยอดเรียกเก็บ: ค่าพลัสเป็นยอดของตัวเอง ----------
ALTER TABLE pay.shop_charge_drafts ADD COLUMN plus_fee bigint NOT NULL DEFAULT 0 CHECK (plus_fee >= 0);
COMMENT ON COLUMN pay.shop_charge_drafts.plus_fee IS 'ค่าร้านแนะนำพลัสของการจองที่คืนรถในเดือนนั้น (สตางค์ 0103) แยกจากค่าคอมและค่าโฆษณา';
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid = 'pay.shop_charge_drafts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ 'commission \+ advertising\) > 0';
  EXECUTE format('ALTER TABLE pay.shop_charge_drafts DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE pay.shop_charge_drafts ADD CONSTRAINT shop_charge_drafts_something_due CHECK (commission + advertising + plus_fee > 0);
GRANT SELECT (plus_fee) ON pay.shop_charge_drafts TO chounngang_app;   -- ร้านอ่านใบของตัวเองผ่าน policy เดิม
ALTER TABLE pay.shop_charge_draft_bookings
  ADD COLUMN plus_base bigint CHECK (plus_base >= 0),
  ADD COLUMN plus_rate numeric CHECK (plus_rate BETWEEN 0 AND 1),
  ADD COLUMN plus_amount bigint NOT NULL DEFAULT 0 CHECK (plus_amount >= 0),
  ADD CONSTRAINT shop_charge_draft_bookings_plus CHECK ((plus_base IS NULL) = (plus_rate IS NULL) AND (plus_base IS NOT NULL OR plus_amount = 0));
COMMENT ON COLUMN pay.shop_charge_draft_bookings.plus_base IS 'ฐานของค่าพลัส (สตางค์ 0103) = ฐานของค่าจองล่าสุด · Null = การจองนี้ไม่มีค่าพลัส';
COMMENT ON COLUMN pay.shop_charge_draft_bookings.plus_rate IS 'อัตราค่าพลัส ณ วันจอง (0103)';
COMMENT ON COLUMN pay.shop_charge_draft_bookings.plus_amount IS 'ค่าพลัส (สตางค์ 0103)';

-- เหมือน 0046 บวกค่าพลัส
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
    SELECT b.ref_no, b.total_amount, b.commission_rate, b.commission_amount,
           CASE WHEN p.rate IS NOT NULL THEN f.base_amount END AS plus_base, p.rate AS plus_rate, coalesce(booking.plus_amount(f.base_amount, p.rate), 0) AS plus_amount
    FROM booking.bookings b
    LEFT JOIN booking.booking_fees f ON f.booking_id = b.id
    LEFT JOIN booking.plus_terms p ON p.booking_id = b.id AND p.archived_at IS NULL AND f.id IS NOT NULL
    WHERE b.shop_id = p_shop AND b.status = 'returned' AND b.payment_mode = 'at_shop'
      AND b.archived_at IS NULL AND b.currency = 'THB'
      AND b.returned_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
      AND b.returned_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')
  ), totals AS (
    SELECT count(*)::int AS booking_count, coalesce(sum(commission_amount), 0)::bigint AS commission, coalesce(sum(plus_amount), 0)::bigint AS plus_fee,
      (SELECT coalesce(sum(cost), 0)::bigint FROM ads.ad_events WHERE shop_id = p_shop
        AND created_at >= (p_month::timestamp AT TIME ZONE 'Asia/Bangkok')
        AND created_at < ((p_month + interval '1 month') AT TIME ZONE 'Asia/Bangkok')) AS advertising
    FROM bookings
  ), new_draft AS (
    INSERT INTO pay.shop_charge_drafts
      (shop_id, period_month, booking_count, commission, advertising, plus_fee, created_by, has_booking_snapshot)
    SELECT p_shop, p_month, booking_count, commission, advertising, plus_fee, p_actor, true
    FROM totals WHERE commission + advertising + plus_fee > 0
    ON CONFLICT (shop_id, period_month) WHERE status = 'draft' DO NOTHING
    RETURNING id
  ), snapshots AS (
    INSERT INTO pay.shop_charge_draft_bookings
      (draft_id, booking_ref, total_amount, commission_rate, commission_amount, plus_base, plus_rate, plus_amount)
    SELECT new_draft.id, b.ref_no, b.total_amount, b.commission_rate, b.commission_amount, b.plus_base, b.plus_rate, b.plus_amount
    FROM new_draft CROSS JOIN bookings b
  )
  SELECT id INTO draft_id FROM new_draft;
  RETURN draft_id;
END $$;

-- ---------- โปรแกรมเดิม 15%: เข้าใหม่ไม่ได้แล้ว ออกได้ · ร้านที่ยังอยู่คงอัตราเดิมจนถึงวันสั่ง deploy/launch-commission.sh ----------
CREATE OR REPLACE FUNCTION ads.set_preferred(p_on boolean) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_shop uuid := app.shop_id();
  v_rate numeric;
BEGIN
  IF v_shop IS NULL OR coalesce(app.shop_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'owner_only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_on THEN RAISE EXCEPTION 'programme_closed' USING HINT = 'programme_closed'; END IF;
  SELECT coalesce((SELECT (value #>> '{}')::numeric FROM sys.settings WHERE key = 'commission.rate' AND archived_at IS NULL), 0.12) INTO v_rate;
  UPDATE shop.shops SET is_preferred = false, commission_rate = v_rate, updated_by = app.user_id() WHERE id = v_shop AND is_preferred;
  UPDATE ads.shop_promotions SET preferred_enabled = false, preferred_since = NULL, updated_by = app.user_id() WHERE shop_id = v_shop AND preferred_enabled;
  RETURN (SELECT commission_rate FROM shop.shops WHERE id = v_shop);
END $$;
COMMENT ON FUNCTION ads.set_preferred(boolean) IS 'ร้านออกจากโปรแกรมเดิมที่จ่ายค่าคอมสูงกว่า (0029) · เข้าใหม่ไม่ได้แล้ว (0103)';
UPDATE sys.settings SET archived_at = now() WHERE key IN ('commission.preferred_rate', 'preferred.min_score');

-- ---------- ค่าตั้งค่ากลาง ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('plus.rate', 'badge', 'ค่าร้านแนะนำพลัส', 'คิดจากฐานของค่าจอง เก็บจากร้านในใบแจ้งหนี้รายเดือนเมื่อคืนรถแล้ว · การจองที่มีอยู่คงอัตราตอนจอง', 'percent', '0.03', '0.03', 0, 0.2, NULL, 17),
  ('billing.bank_name', 'company', 'ธนาคารที่รับโอนค่าใบแจ้งหนี้', 'ร้านเห็นในหน้าใบแจ้งหนี้ · ตั้งครบทั้งธนาคาร ชื่อบัญชี และเลขบัญชีจึงแสดง ไม่อย่างนั้นบอกให้ติดต่อทีมงาน', 'text', '""', '""', NULL, NULL, NULL, 9),
  ('billing.account_name', 'company', 'ชื่อบัญชีที่รับโอนค่าใบแจ้งหนี้', 'ร้านเห็นในหน้าใบแจ้งหนี้', 'text', '""', '""', NULL, NULL, NULL, 10),
  ('billing.account_no', 'company', 'เลขบัญชีที่รับโอนค่าใบแจ้งหนี้', 'ร้านเห็นในหน้าใบแจ้งหนี้ · ตัวเลข 10–15 หลัก ใส่ขีดได้', 'text', '""', '""', NULL, NULL, NULL, 11);
