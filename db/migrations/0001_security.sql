-- สร้างจาก scripts/data-dictionary (tables.py) ชุดเดียวกับ docs/data-dictionary.xlsx: แก้ที่ tables.py แล้วสร้างใหม่ อย่าแก้ไฟล์นี้ตรงๆ

-- 0001 ความปลอดภัยชั้นฐานข้อมูล (แบบเดียวกับ Motocycle)
-- 1) API ต่อด้วย login role ที่เป็นสมาชิกของ chounngang_app ซึ่งอยู่ใต้ RLS เสมอ และไม่ใช่เจ้าของตาราง
--    เช่น CREATE ROLE chounngang_api LOGIN PASSWORD '...' IN ROLE chounngang_app;  (สร้างนอก migration)
-- 2) งานเบื้องหลัง (รับเงิน PMS จ่ายเงินร้าน) ใช้ chounngang_worker ซึ่งข้าม RLS ได้ · การสร้าง role ที่ BYPASSRLS ต้องใช้ superuser
-- 3) ข้อมูลร้านกั้นด้วย app.shop_id() + การเป็นพนักงานร้าน (shop.shop_members) · ข้อมูลลูกค้ากั้นด้วย app.user_id()
-- 4) ไม่มีใครได้สิทธิ์ DELETE: ปิดใช้งานด้วย archived_at · ตารางประวัติและล็อกได้แค่ SELECT, INSERT

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'chounngang_app') THEN
    CREATE ROLE chounngang_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'chounngang_worker') THEN
    CREATE ROLE chounngang_worker NOLOGIN BYPASSRLS;
  END IF;
END $$;

-- public เก็บ PostGIS และ citext: ทุก role ใช้ฟังก์ชันและชนิดข้อมูลในนั้นได้ แต่สร้างของใหม่ไม่ได้
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA "public", "app", "catalog", "content", "core", "shop", "booking", "pay", "msg", "pms", "ads", "search", "sys" TO chounngang_app, chounngang_worker;

-- ---------- พนักงานร้าน: definer เพื่อไม่ให้ policy ของ shop_members วนเรียกตัวเอง ----------
CREATE FUNCTION app.shop_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT m.role FROM shop.shop_members m
   WHERE m.shop_id = app.shop_id() AND m.user_id = app.user_id() AND m.archived_at IS NULL $$;
CREATE FUNCTION app.is_member() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT app.shop_role() IS NOT NULL $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO chounngang_app, chounngang_worker;

-- ---------- สิทธิ์ของ chounngang_app ทีละตาราง (คอลัมน์ GRANT ในแผ่น Constraints & Indexes) ----------
GRANT SELECT ON "catalog"."cities" TO chounngang_app;
GRANT SELECT ON "catalog"."bike_types" TO chounngang_app;
GRANT SELECT ON "catalog"."bike_models" TO chounngang_app;
GRANT SELECT ON "catalog"."bike_model_photos" TO chounngang_app;
GRANT SELECT ON "catalog"."city_photos" TO chounngang_app;
GRANT SELECT ON "catalog"."facilities" TO chounngang_app;
GRANT SELECT ON "content"."media" TO chounngang_app;
GRANT SELECT ON "content"."area_contents" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "core"."users" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "core"."saved_shops" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "core"."notifications" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."shops" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."shop_members" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."shop_facilities" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."shop_photos" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."fleet_lines" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."inventory_days" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."rate_plans" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."long_stay_discounts" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "shop"."addons" TO chounngang_app;
GRANT INSERT ON "shop"."partner_applications" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "booking"."bookings" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "booking"."booking_items" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "booking"."booking_addons" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "booking"."booking_guests" TO chounngang_app;
GRANT SELECT, INSERT ON "booking"."booking_events" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "booking"."reviews" TO chounngang_app;
GRANT SELECT, INSERT ON "booking"."review_scores" TO chounngang_app;
GRANT SELECT ON "pay"."payments" TO chounngang_app;
GRANT SELECT ON "pay"."refunds" TO chounngang_app;
GRANT SELECT ON "pay"."payouts" TO chounngang_app;
GRANT SELECT ON "pay"."ledger_entries" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "msg"."threads" TO chounngang_app;
GRANT SELECT, INSERT ON "msg"."messages" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "msg"."quick_replies" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "pms"."connections" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "pms"."units" TO chounngang_app;
GRANT SELECT ON "pms"."unit_blocks" TO chounngang_app;
GRANT SELECT ON "pms"."reservations" TO chounngang_app;
GRANT SELECT ON "pms"."inbound_events" TO chounngang_app;
GRANT SELECT ON "pms"."sync_logs" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "ads"."shop_promotions" TO chounngang_app;
GRANT SELECT, INSERT ON "ads"."ad_events" TO chounngang_app;
GRANT INSERT ON "search"."search_queries" TO chounngang_app;
GRANT INSERT ON "sys"."audit_log" TO chounngang_app;
GRANT INSERT ON "sys"."outbox" TO chounngang_app;

-- ---------- chounngang_worker: ข้าม RLS แต่ก็ไม่ได้สิทธิ์ DELETE ----------
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "catalog", "content", "core", "shop", "booking", "pay", "msg", "pms", "ads", "search", "sys" TO chounngang_worker;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA "catalog", "content", "core", "shop", "booking", "pay", "msg", "pms", "ads", "search", "sys" TO chounngang_app, chounngang_worker;

-- ---------- Row Level Security ----------
-- core.users
ALTER TABLE "core"."users" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users_self" ON "core"."users" FOR ALL TO chounngang_app
  USING (id = app.user_id())
  WITH CHECK (id = app.user_id());
-- core.saved_shops
ALTER TABLE "core"."saved_shops" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "saved_shops_own_rows" ON "core"."saved_shops" FOR ALL TO chounngang_app
  USING (user_id = app.user_id())
  WITH CHECK (user_id = app.user_id());
-- core.notifications
ALTER TABLE "core"."notifications" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notifications_own_rows" ON "core"."notifications" FOR ALL TO chounngang_app
  USING (user_id = app.user_id())
  WITH CHECK (user_id = app.user_id());
-- shop.shops
ALTER TABLE "shop"."shops" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shops_shop_member" ON "shop"."shops" FOR ALL TO chounngang_app
  USING (id = app.shop_id() and app.is_member())
  WITH CHECK (id = app.shop_id() and app.is_member());
CREATE POLICY "shops_public_read" ON "shop"."shops" FOR SELECT TO chounngang_app
  USING (status = 'active' and archived_at is null);
-- shop.shop_members
ALTER TABLE "shop"."shop_members" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shop_members_shop_member" ON "shop"."shop_members" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "shop_members_own_rows" ON "shop"."shop_members" FOR SELECT TO chounngang_app
  USING (user_id = app.user_id());
-- shop.shop_facilities
ALTER TABLE "shop"."shop_facilities" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shop_facilities_shop_member" ON "shop"."shop_facilities" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "shop_facilities_public_read" ON "shop"."shop_facilities" FOR SELECT TO chounngang_app
  USING (archived_at is null);
-- shop.shop_photos
ALTER TABLE "shop"."shop_photos" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shop_photos_shop_member" ON "shop"."shop_photos" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "shop_photos_public_read" ON "shop"."shop_photos" FOR SELECT TO chounngang_app
  USING (archived_at is null);
-- shop.fleet_lines
ALTER TABLE "shop"."fleet_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fleet_lines_shop_member" ON "shop"."fleet_lines" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "fleet_lines_public_read" ON "shop"."fleet_lines" FOR SELECT TO chounngang_app
  USING (is_on_sale and archived_at is null);
-- shop.inventory_days
ALTER TABLE "shop"."inventory_days" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "inventory_days_shop_member" ON "shop"."inventory_days" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "inventory_days_public_read" ON "shop"."inventory_days" FOR SELECT TO chounngang_app
  USING (archived_at is null);
-- shop.rate_plans
ALTER TABLE "shop"."rate_plans" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rate_plans_shop_member" ON "shop"."rate_plans" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "rate_plans_public_read" ON "shop"."rate_plans" FOR SELECT TO chounngang_app
  USING (is_active and archived_at is null);
-- shop.long_stay_discounts
ALTER TABLE "shop"."long_stay_discounts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "long_stay_discounts_shop_member" ON "shop"."long_stay_discounts" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "long_stay_discounts_public_read" ON "shop"."long_stay_discounts" FOR SELECT TO chounngang_app
  USING (archived_at is null);
-- shop.addons
ALTER TABLE "shop"."addons" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "addons_shop_member" ON "shop"."addons" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "addons_public_read" ON "shop"."addons" FOR SELECT TO chounngang_app
  USING (is_active and archived_at is null);
-- booking.bookings
ALTER TABLE "booking"."bookings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "bookings_shop_member" ON "booking"."bookings" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "bookings_customer_access" ON "booking"."bookings" FOR ALL TO chounngang_app
  USING (customer_id = app.user_id())
  WITH CHECK (customer_id = app.user_id());
-- booking.booking_items
ALTER TABLE "booking"."booking_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "booking_items_shop_member" ON "booking"."booking_items" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "booking_items_customer_access" ON "booking"."booking_items" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- booking.booking_addons
ALTER TABLE "booking"."booking_addons" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "booking_addons_shop_member" ON "booking"."booking_addons" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "booking_addons_customer_access" ON "booking"."booking_addons" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- booking.booking_guests
ALTER TABLE "booking"."booking_guests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "booking_guests_shop_member" ON "booking"."booking_guests" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "booking_guests_customer_access" ON "booking"."booking_guests" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- booking.booking_events
ALTER TABLE "booking"."booking_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "booking_events_shop_member" ON "booking"."booking_events" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "booking_events_customer_access" ON "booking"."booking_events" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- booking.reviews
ALTER TABLE "booking"."reviews" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "reviews_shop_member" ON "booking"."reviews" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "reviews_customer_access" ON "booking"."reviews" FOR ALL TO chounngang_app
  USING (customer_id = app.user_id())
  WITH CHECK (customer_id = app.user_id());
CREATE POLICY "reviews_public_read" ON "booking"."reviews" FOR SELECT TO chounngang_app
  USING (status = 'published' and archived_at is null);
-- booking.review_scores
ALTER TABLE "booking"."review_scores" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "review_scores_shop_member" ON "booking"."review_scores" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "review_scores_customer_access" ON "booking"."review_scores" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.reviews p where p.id = review_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.reviews p where p.id = review_id and p.customer_id = app.user_id()));
CREATE POLICY "review_scores_public_read" ON "booking"."review_scores" FOR SELECT TO chounngang_app
  USING (exists (select 1 from booking.reviews r where r.id = review_id and r.status = 'published'));
-- pay.payments
ALTER TABLE "pay"."payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payments_shop_member" ON "pay"."payments" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "payments_customer_access" ON "pay"."payments" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- pay.refunds
ALTER TABLE "pay"."refunds" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "refunds_shop_member" ON "pay"."refunds" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "refunds_customer_access" ON "pay"."refunds" FOR ALL TO chounngang_app
  USING (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from booking.bookings p where p.id = booking_id and p.customer_id = app.user_id()));
-- pay.payouts
ALTER TABLE "pay"."payouts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payouts_shop_member" ON "pay"."payouts" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pay.ledger_entries
ALTER TABLE "pay"."ledger_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ledger_entries_shop_member" ON "pay"."ledger_entries" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- msg.threads
ALTER TABLE "msg"."threads" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "threads_shop_member" ON "msg"."threads" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "threads_customer_access" ON "msg"."threads" FOR ALL TO chounngang_app
  USING (customer_id = app.user_id())
  WITH CHECK (customer_id = app.user_id());
-- msg.messages
ALTER TABLE "msg"."messages" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "messages_shop_member" ON "msg"."messages" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "messages_customer_access" ON "msg"."messages" FOR ALL TO chounngang_app
  USING (exists (select 1 from msg.threads p where p.id = thread_id and p.customer_id = app.user_id()))
  WITH CHECK (exists (select 1 from msg.threads p where p.id = thread_id and p.customer_id = app.user_id()));
-- msg.quick_replies
ALTER TABLE "msg"."quick_replies" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "quick_replies_shop_member" ON "msg"."quick_replies" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.connections
ALTER TABLE "pms"."connections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "connections_shop_member" ON "pms"."connections" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.units
ALTER TABLE "pms"."units" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "units_shop_member" ON "pms"."units" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.unit_blocks
ALTER TABLE "pms"."unit_blocks" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "unit_blocks_shop_member" ON "pms"."unit_blocks" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.reservations
ALTER TABLE "pms"."reservations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "reservations_shop_member" ON "pms"."reservations" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.inbound_events
ALTER TABLE "pms"."inbound_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "inbound_events_shop_member" ON "pms"."inbound_events" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- pms.sync_logs
ALTER TABLE "pms"."sync_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sync_logs_shop_member" ON "pms"."sync_logs" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- ads.shop_promotions
ALTER TABLE "ads"."shop_promotions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shop_promotions_shop_member" ON "ads"."shop_promotions" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
-- ads.ad_events
ALTER TABLE "ads"."ad_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ad_events_shop_member" ON "ads"."ad_events" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "ad_events_insert_any" ON "ads"."ad_events" FOR INSERT TO chounngang_app
  WITH CHECK (true);
-- sys.audit_log
ALTER TABLE "sys"."audit_log" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audit_log_shop_member" ON "sys"."audit_log" FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member())
  WITH CHECK (shop_id = app.shop_id() and app.is_member());
CREATE POLICY "audit_log_insert_own" ON "sys"."audit_log" FOR INSERT TO chounngang_app
  WITH CHECK (actor_user_id = app.user_id());
