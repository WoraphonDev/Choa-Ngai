-- 0030 · พนักงานร้าน (จัดการร้าน › พนักงาน): เชิญด้วยอีเมล เปลี่ยนบทบาท เอาออก
--   เจ้าของ (owner)  เชิญได้ทั้งผู้จัดการและพนักงาน เปลี่ยนบทบาท เอาใครออกก็ได้ (ยกเว้นเจ้าของ)
--   ผู้จัดการ (manager) เชิญและเอาออกได้เฉพาะพนักงาน
--   พนักงาน (staff)  ดูรายชื่อได้อย่างเดียว
-- คำเชิญผูกกับอีเมล: ผู้รับเข้าสู่ระบบด้วยอีเมลนั้น (รหัสทางอีเมลพิสูจน์ว่าเป็นเจ้าของอีเมล) แล้วกดรับเอง
-- ไม่เข้าร่วมร้านให้อัตโนมัติ ทุกการเขียน shop_members ผ่านฟังก์ชันในไฟล์นี้ (แอปเขียนตรงไม่ได้แล้ว)

-- ---------- คำเชิญ ----------
CREATE TABLE "shop"."shop_invites" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"email" citext NOT NULL,
	"role" text NOT NULL,
	"expires_at" timestamptz DEFAULT now() + interval '7 days' NOT NULL,
	"sent_at" timestamptz DEFAULT now() NOT NULL,
	"accepted_at" timestamptz,
	"accepted_by" uuid,
	"revoked_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shop_invites_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "shop_invites_role_check" CHECK (role in ('manager', 'staff')),
	CONSTRAINT "shop_invites_email_check" CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
ALTER TABLE "shop"."shop_invites" ADD CONSTRAINT "shop_invites_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_invites" ADD CONSTRAINT "shop_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_invites" ADD CONSTRAINT "shop_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_invites" ADD CONSTRAINT "shop_invites_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
-- one open invitation per shop and email (an expired one is still "open": sending again renews it)
CREATE UNIQUE INDEX "shop_invites_open_key" ON "shop"."shop_invites" USING btree ("shop_id", "email") WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX "shop_invites_email_idx" ON "shop"."shop_invites" USING btree ("email") WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE TRIGGER "shop_invites_touch" BEFORE UPDATE ON "shop"."shop_invites" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

COMMENT ON TABLE "shop"."shop_invites" IS 'คำเชิญเข้าร่วมทีมของร้าน ผูกกับอีเมล ผู้รับกดรับเองหลังเข้าสู่ระบบด้วยอีเมลนั้น';
COMMENT ON COLUMN "shop"."shop_invites"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."shop_invites"."shop_id" IS 'ร้านที่เชิญ ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."shop_invites"."email" IS 'อีเมลของผู้ได้รับเชิญ (ไม่สนตัวพิมพ์)';
COMMENT ON COLUMN "shop"."shop_invites"."role" IS 'บทบาทเมื่อรับคำเชิญ · ค่า: manager, staff (เจ้าของเชิญไม่ได้)';
COMMENT ON COLUMN "shop"."shop_invites"."expires_at" IS 'หมดอายุเมื่อ ส่งอีกครั้งแล้วต่ออายุ · Default: now() + 7 วัน';
COMMENT ON COLUMN "shop"."shop_invites"."sent_at" IS 'ส่งอีเมลเชิญล่าสุดเมื่อ ใช้กันส่งถี่ · Default: now()';
COMMENT ON COLUMN "shop"."shop_invites"."accepted_at" IS 'รับคำเชิญเมื่อ · Null = ยังไม่รับ';
COMMENT ON COLUMN "shop"."shop_invites"."accepted_by" IS 'ผู้ใช้ที่รับคำเชิญ → core.users.id';
COMMENT ON COLUMN "shop"."shop_invites"."revoked_at" IS 'ยกเลิก (โดยร้าน) หรือปฏิเสธ (โดยผู้รับ) เมื่อ · Null = ยังเปิดอยู่';
COMMENT ON COLUMN "shop"."shop_invites"."created_by" IS 'ผู้เชิญ · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."shop_invites"."created_at" IS 'วันเวลาที่สร้าง · Default: now()';
COMMENT ON COLUMN "shop"."shop_invites"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger → core.users.id';
COMMENT ON COLUMN "shop"."shop_invites"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger';
COMMENT ON COLUMN "shop"."shop_invites"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้';

ALTER TABLE "shop"."shop_invites" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "shop_invites_shop_member" ON "shop"."shop_invites" FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() and app.is_member());
GRANT SELECT ON "shop"."shop_invites" TO chounngang_app;
GRANT SELECT ON "shop"."shop_invites" TO chounngang_admin;

-- members change only through the functions below (any member could write the table before: the policy is FOR ALL)
REVOKE INSERT, UPDATE ON "shop"."shop_members" FROM chounngang_app;

-- ---------- the team of the shop being managed, with names and emails (core.users is private) ----------
CREATE FUNCTION shop.team_members()
RETURNS TABLE (id uuid, user_id uuid, display_name text, email text, role text, since timestamptz, is_me boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT m.id, m.user_id, coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.display_name)::text,
          u.email::text, m.role, m.created_at, m.user_id = app.user_id()
   FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
   WHERE m.shop_id = app.shop_id() AND m.archived_at IS NULL AND app.is_member()
   ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, m.created_at $$;

-- who may manage whom: the owner everyone but an owner; a manager only staff
CREATE FUNCTION shop.may_manage(p_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT CASE coalesce(app.shop_role(), '')
            WHEN 'owner' THEN p_role IN ('manager', 'staff')
            WHEN 'manager' THEN p_role = 'staff'
            ELSE false END $$;

-- ---------- invite (or send again: same email renews the open invitation, with the role given) ----------
CREATE FUNCTION shop.invite_member(p_email citext, p_role text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE sid uuid := app.shop_id(); inv shop.shop_invites; n int;
BEGIN
  IF NOT shop.may_manage(p_role) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM shop.shop_members m JOIN core.users u ON u.id = m.user_id
             WHERE m.shop_id = sid AND m.archived_at IS NULL AND u.email = p_email) THEN
    RAISE EXCEPTION 'already a member' USING HINT = 'already_member';
  END IF;
  SELECT * INTO inv FROM shop.shop_invites
   WHERE shop_id = sid AND email = p_email AND accepted_at IS NULL AND revoked_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF NOT shop.may_manage(inv.role) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
    IF inv.sent_at > now() - interval '2 minutes' THEN RAISE EXCEPTION 'sent just now' USING HINT = 'invite_just_sent'; END IF;
    UPDATE shop.shop_invites SET role = p_role, sent_at = now(), expires_at = now() + interval '7 days' WHERE id = inv.id;
    RETURN inv.id;
  END IF;
  SELECT (SELECT count(*) FROM shop.shop_members WHERE shop_id = sid AND archived_at IS NULL)
       + (SELECT count(*) FROM shop.shop_invites WHERE shop_id = sid AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now())
    INTO n;
  IF n >= 30 THEN RAISE EXCEPTION 'team full' USING HINT = 'team_full'; END IF;
  INSERT INTO shop.shop_invites (shop_id, email, role) VALUES (sid, p_email, p_role) RETURNING id INTO inv.id;
  RETURN inv.id;
END $$;

CREATE FUNCTION shop.revoke_invite(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r text;
BEGIN
  SELECT role INTO r FROM shop.shop_invites
   WHERE id = p_id AND shop_id = app.shop_id() AND accepted_at IS NULL AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such invite' USING HINT = 'unknown_invite'; END IF;
  IF NOT shop.may_manage(r) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  UPDATE shop.shop_invites SET revoked_at = now() WHERE id = p_id;
END $$;

-- ---------- a member: change role (owner only, between manager and staff), or take off the team ----------
CREATE FUNCTION shop.set_member_role(p_member uuid, p_role text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE m shop.shop_members;
BEGIN
  SELECT * INTO m FROM shop.shop_members WHERE id = p_member AND shop_id = app.shop_id() AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such member' USING HINT = 'unknown_member'; END IF;
  IF m.user_id = app.user_id() THEN RAISE EXCEPTION 'not yourself' USING HINT = 'not_yourself'; END IF;
  IF coalesce(app.shop_role(), '') <> 'owner' OR m.role = 'owner' OR p_role NOT IN ('manager', 'staff') THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE shop.shop_members SET role = p_role WHERE id = p_member;
  RETURN m.role;   -- the role before
END $$;

CREATE FUNCTION shop.remove_member(p_member uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE m shop.shop_members;
BEGIN
  SELECT * INTO m FROM shop.shop_members WHERE id = p_member AND shop_id = app.shop_id() AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such member' USING HINT = 'unknown_member'; END IF;
  IF m.user_id = app.user_id() THEN RAISE EXCEPTION 'not yourself' USING HINT = 'not_yourself'; END IF;
  IF NOT shop.may_manage(m.role) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  UPDATE shop.shop_members SET archived_at = now() WHERE id = p_member;
  RETURN m.role;
END $$;

-- ---------- the invitee: open invitations for the signed-in user's email, accept or decline ----------
CREATE FUNCTION app.my_invites()
RETURNS TABLE (id uuid, shop_id uuid, slug text, name_th text, role text, invited_by text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
$$ SELECT i.id, s.id, s.slug, s.name_th, i.role, inviter.display_name, i.expires_at
   FROM shop.shop_invites i
   JOIN core.users me ON me.id = app.user_id() AND me.email = i.email AND me.archived_at IS NULL
   JOIN shop.shops s ON s.id = i.shop_id AND s.archived_at IS NULL
   LEFT JOIN core.users inviter ON inviter.id = i.created_by
   WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
     AND NOT EXISTS (SELECT 1 FROM shop.shop_members m WHERE m.shop_id = i.shop_id AND m.user_id = me.id AND m.archived_at IS NULL)
   ORDER BY i.created_at DESC $$;

CREATE FUNCTION app.answer_invite(p_id uuid, p_accept boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE inv shop.shop_invites; me uuid := app.user_id();
BEGIN
  SELECT i.* INTO inv FROM shop.shop_invites i JOIN core.users u ON u.id = me AND u.email = i.email
   WHERE i.id = p_id AND i.accepted_at IS NULL AND i.revoked_at IS NULL FOR UPDATE OF i;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such invite' USING HINT = 'unknown_invite'; END IF;
  IF inv.expires_at <= now() THEN RAISE EXCEPTION 'expired' USING HINT = 'invite_expired'; END IF;
  IF NOT p_accept THEN
    UPDATE shop.shop_invites SET revoked_at = now() WHERE id = p_id;
    RETURN inv.shop_id;
  END IF;
  INSERT INTO shop.shop_members (shop_id, user_id, role, created_by) VALUES (inv.shop_id, me, inv.role, inv.created_by)
  ON CONFLICT (shop_id, user_id) DO UPDATE
    SET role = CASE WHEN shop.shop_members.archived_at IS NULL THEN shop.shop_members.role ELSE excluded.role END,
        archived_at = NULL;
  UPDATE shop.shop_invites SET accepted_at = now(), accepted_by = me WHERE id = p_id;
  RETURN inv.shop_id;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['shop.team_members()', 'shop.may_manage(text)', 'shop.invite_member(citext, text)', 'shop.revoke_invite(uuid)',
                           'shop.set_member_role(uuid, text)', 'shop.remove_member(uuid)', 'app.my_invites()', 'app.answer_invite(uuid, boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO chounngang_app', f);
  END LOOP;
END $$;
COMMENT ON FUNCTION shop.team_members() IS 'ทีมของร้านที่กำลังจัดการ พร้อมชื่อและอีเมล (เฉพาะสมาชิกของร้าน)';
COMMENT ON FUNCTION shop.invite_member(citext, text) IS 'เชิญด้วยอีเมล หรือส่งอีกครั้ง (ต่ออายุ 7 วัน) เจ้าของเชิญผู้จัดการ/พนักงาน ผู้จัดการเชิญพนักงาน';
COMMENT ON FUNCTION app.answer_invite(uuid, boolean) IS 'ผู้ได้รับเชิญรับหรือปฏิเสธคำเชิญที่ส่งถึงอีเมลของตัวเอง';
