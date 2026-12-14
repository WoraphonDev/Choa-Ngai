-- 0002 สิ่งที่ API ต้องใช้ · ไฟล์นี้เขียนเอง ไม่ได้สร้างจาก scripts/data-dictionary (0000 และ 0001 สร้างใหม่ได้ ไฟล์นี้ไม่ทับ)
-- 1) auth.sessions: session ของผู้ใช้ จนกว่าจะเปลี่ยนไปใช้ Better Auth (ตารางของ Better Auth จะอยู่ใน schema auth เหมือนกัน)
-- 2) ฟังก์ชัน SECURITY DEFINER สำหรับงานที่ข้ามร้าน: ลูกค้าจองร้านไหนก็ได้ แต่ RLS ให้แก้รถว่างได้เฉพาะพนักงานร้าน
--    ฟังก์ชันจึงตรวจเองว่าผู้เรียกมีสิทธิ์ และแตะเฉพาะการจองที่เพิ่งสร้างหรือเพิ่งยกเลิกในธุรกรรมเดียวกัน
-- 3) ข้อมูลสาธารณะที่ RLS ปิดไว้: ชื่อผู้รีวิว ร้านที่ซื้อโฆษณา ร้านที่ผู้ใช้เป็นพนักงาน

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO chounngang_app, chounngang_worker;

-- ---------- sessions ----------
CREATE TABLE auth.sessions (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"last_seen_at" timestamptz,
	"revoked_at" timestamptz,
	"ip" inet,
	"user_agent" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "sessions_user_agent_len_check" CHECK (length(user_agent) <= 300),
	CONSTRAINT "sessions_expiry_check" CHECK (expires_at > created_at)
);
ALTER TABLE auth.sessions ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
CREATE UNIQUE INDEX "sessions_token_hash_key" ON auth.sessions USING btree ("token_hash");
CREATE INDEX "sessions_user_id_idx" ON auth.sessions USING btree ("user_id");
COMMENT ON TABLE auth.sessions IS 'session ของผู้ใช้ เก็บเฉพาะ sha256 ของ token · สร้างโดยขั้นตอนล็อกอิน (role worker) · ชั่วคราวจนกว่าจะใช้ Better Auth';

-- the app reads and revokes (logs out) only its own sessions; only the login flow (worker) creates them
ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON auth.sessions TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON auth.sessions TO chounngang_worker;
CREATE POLICY "sessions_own" ON auth.sessions FOR ALL TO chounngang_app
  USING (user_id = app.user_id()) WITH CHECK (user_id = app.user_id());

-- who is calling: the only way to read a session before the user is known
CREATE FUNCTION auth.session_user(p_token_hash text) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS
$$ UPDATE auth.sessions SET last_seen_at = now()
   WHERE token_hash = p_token_hash AND revoked_at IS NULL AND expires_at > now()
   RETURNING user_id $$;
REVOKE ALL ON FUNCTION auth.session_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.session_user(text) TO chounngang_app;

-- ---------- shops the user works for (a pending shop is not public, so a plain join cannot see it) ----------
CREATE FUNCTION app.my_shops() RETURNS TABLE (shop_id uuid, slug text, name_th text, status text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT s.id, s.slug, s.name_th, s.status, m.role
   FROM shop.shop_members m JOIN shop.shops s ON s.id = m.shop_id
   WHERE m.user_id = app.user_id() AND m.archived_at IS NULL AND s.archived_at IS NULL
   ORDER BY s.name_th $$;
REVOKE ALL ON FUNCTION app.my_shops() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_shops() TO chounngang_app;

-- ---------- rental days of a booking, in the shop's time zone ----------
CREATE FUNCTION booking.rental_dates(p_pick timestamptz, p_days int) RETURNS SETOF date
LANGUAGE sql IMMUTABLE AS
$$ SELECT ((p_pick AT TIME ZONE 'Asia/Bangkok')::date + g)::date FROM generate_series(0, p_days - 1) AS g $$;

-- ---------- take bikes for a booking made in this transaction (all days or none) ----------
CREATE FUNCTION booking.take_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record; n int;
BEGIN
  SELECT id, customer_id, pick_at, rental_days, status, (xmin = pg_current_xact_id()::xid) AS fresh
    INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM app.user_id() OR NOT b.fresh OR b.status <> 'confirmed' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR it IN SELECT fleet_line_id, quantity FROM booking.booking_items WHERE booking_id = p_booking ORDER BY id LOOP
    UPDATE shop.inventory_days d SET units_sold = d.units_sold + it.quantity
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days))
       AND NOT d.stop_sell AND d.archived_at IS NULL
       AND d.units_total - d.units_sold - d.units_blocked >= it.quantity;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> b.rental_days THEN
      RAISE EXCEPTION 'sold_out' USING ERRCODE = 'P0001', DETAIL = it.fleet_line_id::text;
    END IF;
  END LOOP;
END $$;

-- ---------- give the bikes back when a booking ends early (cancelled, no-show) in this transaction ----------
CREATE FUNCTION booking.release_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record;
BEGIN
  SELECT id, shop_id, customer_id, pick_at, rental_days, status, (xmin = pg_current_xact_id()::xid) AS fresh
    INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT b.fresh OR b.status NOT IN ('cancelled', 'no_show')
     OR NOT (b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR it IN SELECT fleet_line_id, quantity FROM booking.booking_items WHERE booking_id = p_booking LOOP
    UPDATE shop.inventory_days d SET units_sold = greatest(0, d.units_sold - it.quantity)
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days));
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION booking.take_inventory(uuid), booking.release_inventory(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.take_inventory(uuid), booking.release_inventory(uuid), booking.rental_dates(timestamptz, int) TO chounngang_app;

-- ---------- published reviews with the reviewer's display name and country (users are private under RLS) ----------
CREATE FUNCTION booking.public_reviews(p_shop uuid, p_limit int DEFAULT 10, p_offset int DEFAULT 0)
RETURNS TABLE (id uuid, score numeric, body text, language text, published_at timestamptz, shop_reply text,
               reviewer text, country_code char(2), model text, rental_days smallint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT r.id, r.score, r.body, r.language, r.published_at, r.shop_reply, u.display_name, u.country_code,
          (SELECT m.name FROM booking.booking_items i JOIN catalog.bike_models m ON m.id = i.bike_model_id
            WHERE i.booking_id = r.booking_id ORDER BY i.id LIMIT 1), b.rental_days
   FROM booking.reviews r
   JOIN core.users u ON u.id = r.customer_id
   JOIN booking.bookings b ON b.id = r.booking_id
   WHERE r.shop_id = p_shop AND r.status = 'published' AND r.archived_at IS NULL
   ORDER BY r.published_at DESC, r.id
   LIMIT least(greatest(p_limit, 1), 50) OFFSET greatest(p_offset, 0) $$;
REVOKE ALL ON FUNCTION booking.public_reviews(uuid, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking.public_reviews(uuid, int, int) TO chounngang_app;

-- ---------- shops buying a sponsored place in a city, highest bid first (the bids themselves stay private) ----------
CREATE FUNCTION ads.sponsored_shops(p_city uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT p.shop_id FROM ads.shop_promotions p JOIN shop.shops s ON s.id = p.shop_id
   WHERE s.city_id = p_city AND s.status = 'active' AND p.ads_enabled AND p.archived_at IS NULL
   ORDER BY p.bid_per_click DESC, p.shop_id $$;
REVOKE ALL ON FUNCTION ads.sponsored_shops(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ads.sponsored_shops(uuid) TO chounngang_app;

-- ---------- the shop's own customers by name (users are private under RLS; a shop sees those who wrote or booked) ----------
CREATE FUNCTION app.shop_customers(p_ids uuid[]) RETURNS TABLE (id uuid, display_name text, country_code char(2))
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT u.id, u.display_name, u.country_code FROM core.users u
   WHERE u.id = ANY (p_ids) AND app.is_member()
     AND (EXISTS (SELECT 1 FROM msg.threads t WHERE t.customer_id = u.id AND t.shop_id = app.shop_id())
       OR EXISTS (SELECT 1 FROM booking.bookings b WHERE b.customer_id = u.id AND b.shop_id = app.shop_id())) $$;
REVOKE ALL ON FUNCTION app.shop_customers(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.shop_customers(uuid[]) TO chounngang_app;
