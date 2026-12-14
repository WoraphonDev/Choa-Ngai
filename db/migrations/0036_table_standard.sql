-- 0036 ตาราง 14 ตัวที่เขียนเองใน 0011–0030 ให้ตรงมาตรฐานเดียวกับ 0000_init (scripts/data-dictionary/build.py)
-- 1. ชื่อคอลัมน์ตามชุดที่กำหนด: คนตรวจหรืออนุมัติ = verified_by/at · บันทึกของทีม = remark · ยกเลิกหรือเลิกใช้ = archived_at · คนสร้าง = created_by
--    (policy, index และ constraint ตามชื่อใหม่เอง · ฟังก์ชันที่อ้างชื่อในเนื้อความเขียนใหม่ด้านล่าง)
--    API ยังตอบชื่อเดิม (reviewedAt, handledBy, staffNote) ด้วย alias ใน SQL เพื่อไม่ให้สัญญา API เปลี่ยน
-- 2. footer ที่ขาด · 3. index ของ FK ที่ขาด · 4. PK ใช้ uuidv7() · 5. ชื่อ constraint/index ตามรูปแบบ <table>_<field>_check/_key/_idx

-- 1. เปลี่ยนชื่อ ------------------------------------------------------------------------------------------
ALTER TABLE shop.applications RENAME COLUMN handled_by TO verified_by;
ALTER TABLE shop.applications RENAME COLUMN handled_at TO verified_at;
ALTER TABLE shop.applications RENAME COLUMN staff_note TO remark;
ALTER TABLE shop.applications RENAME CONSTRAINT applications_handled_by_fkey TO applications_verified_by_fkey;
ALTER TABLE shop.applications RENAME CONSTRAINT applications_staff_note_check TO applications_remark_check;

ALTER TABLE shop.change_requests RENAME COLUMN handled_by TO verified_by;
ALTER TABLE shop.change_requests RENAME COLUMN handled_at TO verified_at;
ALTER TABLE shop.change_requests RENAME COLUMN staff_note TO remark;
ALTER TABLE shop.change_requests RENAME CONSTRAINT change_requests_handled_by_fkey TO change_requests_verified_by_fkey;
ALTER TABLE shop.change_requests RENAME CONSTRAINT change_requests_staff_note_check TO change_requests_remark_check;

ALTER TABLE content.area_tips RENAME COLUMN reviewed_by TO verified_by;
ALTER TABLE content.area_tips RENAME COLUMN reviewed_at TO verified_at;
ALTER TABLE content.area_tips RENAME CONSTRAINT area_tips_reviewed_by_fkey TO area_tips_verified_by_fkey;
ALTER TABLE content.area_tips RENAME CONSTRAINT area_tips_reviewed TO area_tips_verified_check;
ALTER TABLE content.area_tips RENAME CONSTRAINT area_tips_one_scope TO area_tips_scope_check;

ALTER TABLE tour.trips RENAME COLUMN reviewed_by TO verified_by;
ALTER TABLE tour.trips RENAME COLUMN reviewed_at TO verified_at;
ALTER TABLE tour.trips RENAME CONSTRAINT trips_reviewed_by_fkey TO trips_verified_by_fkey;
ALTER TABLE tour.trips RENAME CONSTRAINT trips_reviewed TO trips_verified_check;

ALTER TABLE tour.packages RENAME COLUMN reviewed_by TO verified_by;
ALTER TABLE tour.packages RENAME COLUMN reviewed_at TO verified_at;
ALTER TABLE tour.packages RENAME CONSTRAINT packages_reviewed_by_fkey TO packages_verified_by_fkey;

-- เอกสารผู้สมัคร: คนอัปโหลดคือคนสร้างแถว
ALTER TABLE shop.application_documents RENAME COLUMN uploaded_by TO created_by;
ALTER TABLE shop.application_documents RENAME CONSTRAINT application_documents_uploaded_by_fkey TO application_documents_created_by_fkey;
ALTER TABLE shop.application_documents RENAME CONSTRAINT application_documents_uploaded_by_not_null TO application_documents_created_by_not_null;
ALTER INDEX shop.application_documents_one_per_kind RENAME TO application_documents_application_kind_key;

-- คำเชิญที่ยกเลิกแล้ว = เลิกใช้ (archived_at) เหมือนตารางอื่น
ALTER TABLE shop.shop_invites RENAME COLUMN revoked_at TO archived_at;

ALTER INDEX shop.change_requests_one_pending RENAME TO change_requests_shop_pending_key;

-- ฟังก์ชันที่อ้างชื่อเดิมในเนื้อความ (ตรวจสถานะทริป/แพ็กเกจ และคำเชิญ) เขียนใหม่ด้วยชื่อใหม่ เนื้อหาเดิมทุกอย่าง
CREATE OR REPLACE FUNCTION app.my_invites()
 RETURNS TABLE(id uuid, shop_id uuid, slug text, name_th text, role text, invited_by text, expires_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT i.id, s.id, s.slug, s.name_th, i.role, inviter.display_name, i.expires_at
   FROM shop.shop_invites i
   JOIN core.users me ON me.id = app.user_id() AND me.email = i.email AND me.archived_at IS NULL
   JOIN shop.shops s ON s.id = i.shop_id AND s.archived_at IS NULL
   LEFT JOIN core.users inviter ON inviter.id = i.created_by
   WHERE i.accepted_at IS NULL AND i.archived_at IS NULL AND i.expires_at > now()
     AND NOT EXISTS (SELECT 1 FROM shop.shop_members m WHERE m.shop_id = i.shop_id AND m.user_id = me.id AND m.archived_at IS NULL)
   ORDER BY i.created_at DESC $function$
;
CREATE OR REPLACE FUNCTION app.answer_invite(p_id uuid, p_accept boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE inv shop.shop_invites; me uuid := app.user_id();
BEGIN
  SELECT i.* INTO inv FROM shop.shop_invites i JOIN core.users u ON u.id = me AND u.email = i.email
   WHERE i.id = p_id AND i.accepted_at IS NULL AND i.archived_at IS NULL FOR UPDATE OF i;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such invite' USING HINT = 'unknown_invite'; END IF;
  IF inv.expires_at <= now() THEN RAISE EXCEPTION 'expired' USING HINT = 'invite_expired'; END IF;
  IF NOT p_accept THEN
    UPDATE shop.shop_invites SET archived_at = now() WHERE id = p_id;
    RETURN inv.shop_id;
  END IF;
  INSERT INTO shop.shop_members (shop_id, user_id, role, created_by) VALUES (inv.shop_id, me, inv.role, inv.created_by)
  ON CONFLICT (shop_id, user_id) DO UPDATE
    SET role = CASE WHEN shop.shop_members.archived_at IS NULL THEN shop.shop_members.role ELSE excluded.role END,
        archived_at = NULL;
  UPDATE shop.shop_invites SET accepted_at = now(), accepted_by = me WHERE id = p_id;
  RETURN inv.shop_id;
END $function$
;
CREATE OR REPLACE FUNCTION shop.invite_member(p_email citext, p_role text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE sid uuid := app.shop_id(); inv shop.shop_invites; n int;
BEGIN
  IF NOT shop.may_manage(p_role) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
             WHERE m.shop_id = sid AND m.archived_at IS NULL AND u.email = p_email) THEN
    RAISE EXCEPTION 'already a member' USING HINT = 'already_member';
  END IF;
  SELECT * INTO inv FROM shop.shop_invites
   WHERE shop_id = sid AND email = p_email AND accepted_at IS NULL AND archived_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF NOT shop.may_manage(inv.role) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
    IF inv.sent_at > now() - interval '2 minutes' THEN RAISE EXCEPTION 'sent just now' USING HINT = 'invite_just_sent'; END IF;
    UPDATE shop.shop_invites SET role = p_role, sent_at = now(), expires_at = now() + interval '7 days' WHERE id = inv.id;
    RETURN inv.id;
  END IF;
  SELECT (SELECT count(*) FROM shop.shop_members WHERE shop_id = sid AND archived_at IS NULL)
       + (SELECT count(*) FROM shop.shop_invites WHERE shop_id = sid AND accepted_at IS NULL AND archived_at IS NULL AND expires_at > now())
    INTO n;
  IF n >= 30 THEN RAISE EXCEPTION 'team full' USING HINT = 'team_full'; END IF;
  INSERT INTO shop.shop_invites (shop_id, email, role) VALUES (sid, p_email, p_role) RETURNING id INTO inv.id;
  RETURN inv.id;
END $function$
;
CREATE OR REPLACE FUNCTION shop.revoke_invite(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r text;
BEGIN
  SELECT role INTO r FROM shop.shop_invites
   WHERE id = p_id AND shop_id = app.shop_id() AND accepted_at IS NULL AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such invite' USING HINT = 'unknown_invite'; END IF;
  IF NOT shop.may_manage(r) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  UPDATE shop.shop_invites SET archived_at = now() WHERE id = p_id;
END $function$
;
CREATE OR REPLACE FUNCTION tour.guard_trip()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF current_user IN ('chounngang_admin', 'chounngang_worker', 'postgres') THEN RETURN NEW; END IF;
  IF (NEW.title_th, NEW.title_en, NEW.summary_th, NEW.summary_en, NEW.itinerary, NEW.includes_th, NEW.includes_en, NEW.excludes_th, NEW.excludes_en,
      NEW.category, NEW.meeting_point_th, NEW.meeting_point_en, NEW.photos, NEW.min_age)
     IS DISTINCT FROM
     (OLD.title_th, OLD.title_en, OLD.summary_th, OLD.summary_en, OLD.itinerary, OLD.includes_th, OLD.includes_en, OLD.excludes_th, OLD.excludes_en,
      OLD.category, OLD.meeting_point_th, OLD.meeting_point_en, OLD.photos, OLD.min_age)
     AND OLD.status IN ('published', 'paused', 'rejected') AND NEW.status <> 'withdrawn' THEN
    NEW.status := 'pending';
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'published' AND NEW.status IN ('paused', 'withdrawn'))
    OR (OLD.status = 'paused' AND NEW.status = 'published' AND OLD.verified_at IS NOT NULL)
    OR (OLD.status = 'paused' AND NEW.status = 'withdrawn')
    OR (OLD.status IN ('pending', 'rejected') AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'bad_status' USING ERRCODE = 'P0001', HINT = 'bad_status', DETAIL = OLD.status || ' -> ' || NEW.status;
  END IF;
  RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION tour.guard_package()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  free boolean;
BEGIN
  IF current_user IN ('chounngang_admin', 'chounngang_worker', 'postgres') THEN RETURN NEW; END IF;
  free := NOT tour.packages_need_review();
  IF TG_OP = 'INSERT' THEN
    IF free THEN NEW.status := 'published'; NEW.verified_at := now(); END IF;
    RETURN NEW;
  END IF;
  IF (NEW.trip_id, NEW.bike_model_id, NEW.min_days, NEW.discount_type, NEW.discount_value, NEW.title_th, NEW.title_en)
     IS DISTINCT FROM (OLD.trip_id, OLD.bike_model_id, OLD.min_days, OLD.discount_type, OLD.discount_value, OLD.title_th, OLD.title_en)
     AND OLD.status IN ('published', 'paused', 'rejected') AND NEW.status <> 'withdrawn' THEN
    NEW.status := CASE WHEN free THEN 'published' ELSE 'pending' END;
    NEW.review_note := NULL;
    NEW.verified_by := NULL;
    NEW.verified_at := CASE WHEN free THEN now() END;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'published' AND NEW.status IN ('paused', 'withdrawn'))
    OR (OLD.status = 'paused' AND NEW.status = 'published' AND OLD.verified_at IS NOT NULL)
    OR (OLD.status = 'paused' AND NEW.status = 'withdrawn')
    OR (OLD.status IN ('pending', 'rejected') AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'bad_status' USING ERRCODE = 'P0001', HINT = 'bad_status', DETAIL = OLD.status || ' -> ' || NEW.status;
  END IF;
  RETURN NEW;
END $function$
;


-- 2. footer ที่ขาด ---------------------------------------------------------------------------------------
ALTER TABLE tour.departure_days
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN created_by uuid DEFAULT app.user_id(),
  ADD CONSTRAINT departure_days_created_by_fkey FOREIGN KEY (created_by) REFERENCES core.users(id) ON DELETE SET NULL;
COMMENT ON COLUMN tour.departure_days.archived_at IS 'เลิกใช้แถวนี้ (ไม่ลบจริง)';
COMMENT ON COLUMN tour.departure_days.created_by IS 'ผู้สร้างแถว';

ALTER TABLE core.platform_staff
  ALTER COLUMN created_by SET DEFAULT app.user_id(),
  ADD CONSTRAINT platform_staff_created_by_fkey FOREIGN KEY (created_by) REFERENCES core.users(id) ON DELETE SET NULL,
  ADD CONSTRAINT platform_staff_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES core.users(id) ON DELETE SET NULL;

-- 3. index ของ FK ที่ขาด (ยกเว้น created_by/updated_by ของ footer ตามกติกาเดิม) ----------------------------
CREATE INDEX applications_city_id_idx ON shop.applications (city_id);
CREATE INDEX applications_verified_by_idx ON shop.applications (verified_by);
CREATE INDEX change_requests_verified_by_idx ON shop.change_requests (verified_by);
CREATE INDEX questions_answered_by_idx ON shop.questions (answered_by);
CREATE INDEX shop_invites_accepted_by_idx ON shop.shop_invites (accepted_by);
CREATE INDEX application_documents_created_by_idx ON shop.application_documents (created_by);
CREATE INDEX area_tips_district_id_idx ON content.area_tips (district_id);
CREATE INDEX area_tips_place_id_idx ON content.area_tips (place_id);
CREATE INDEX area_tips_verified_by_idx ON content.area_tips (verified_by);
CREATE INDEX bookings_trip_id_idx ON tour.bookings (trip_id);
CREATE INDEX packages_bike_model_id_idx ON tour.packages (bike_model_id);
CREATE INDEX packages_verified_by_idx ON tour.packages (verified_by);
CREATE INDEX trips_verified_by_idx ON tour.trips (verified_by);
CREATE INDEX departure_days_shop_id_idx ON tour.departure_days (shop_id);

-- 4. PK ------------------------------------------------------------------------------------------------
ALTER TABLE shop.applications ALTER COLUMN id SET DEFAULT uuidv7();
