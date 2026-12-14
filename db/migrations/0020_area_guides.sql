-- 0020 คู่มือจุดหมายระดับย่านและสถานที่ เคล็ดลับจากร้านในพื้นที่ และหน้าภาษาจีนสำหรับ search engine · เขียนเอง (เหมือน 0013–0015, 0017)
-- 1) catalog.districts: ย่านของแต่ละจุดหมาย (นิมมานเหมินท์ ป่าตอง …) จุดกลางย่าน ใช้หาร้านในรัศมี 3 กม. (DISTRICT_KM ใน src/data/guides.js)
-- 2) catalog.places: สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ ของแต่ละจุดหมาย ใช้หาร้านที่ใกล้ที่สุด (ระยะเส้นตรง)
--    ย่านและสถานที่อยู่ใต้ URL เดียวกัน (/th/rent/<เมือง>/<slug>) slug จึงห้ามซ้ำกันทั้งสองตารางในเมืองเดียวกัน (trigger ด้านล่าง)
--    ข้อมูลตัวอย่างมาจาก db/seed/demo.sql (scripts/seed/build-seed.mjs: ย่านจากชื่อย่านของร้าน สถานที่จาก src/data/nearby.js)
--    ฐานข้อมูลที่มีจุดหมายอยู่แล้วแต่ไม่โหลด seed ใหม่ ให้รัน 0020 แล้วเพิ่มแถวด้วย SQL (ยังไม่มีหน้าจัดการในหลังบ้าน)
-- 3) content.area_tips: เคล็ดลับที่ร้านเขียนเกี่ยวกับจุดหมายของตัวเอง (ทั้งเมือง ย่าน หรือสถานที่) รอทีมงานตรวจในหลังบ้าน
--    pending → published / rejected (ทีมงาน) · ร้านถอนเองได้ (withdrawn) · หัวข้อกฎหมาย (documents) ต้องมีลิงก์แหล่งทางการ
-- 4) sys.settings seo.zh_reviewed: หน้าภาษาจีน (/zh/...) เป็นร่าง จึง noindex และไม่อยู่ใน sitemap จนกว่าทีมงานตั้งเป็น true
-- พิกัดเป็น geography แบบไม่ระบุชนิด เพื่อให้รันได้ทั้ง PostGIS จริงและตัวแทนบนเครื่องพัฒนา (db/dev/postgis-shim.sql)
-- ถ้ามี PostGIS จะเปลี่ยนเป็น geography(Point,4326) แบบเดียวกับ catalog.cities ท้ายไฟล์

-- 1) ย่าน
CREATE TABLE catalog.districts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  city_id uuid NOT NULL REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 60),
  name_th text NOT NULL CHECK (length(btrim(name_th)) BETWEEN 1 AND 100),
  name_en text NOT NULL CHECK (length(btrim(name_en)) BETWEEN 1 AND 100),
  name_zh text CHECK (length(name_zh) <= 100),
  centre_point geography NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (city_id, slug),
  UNIQUE (id, city_id)   -- ให้ content.area_tips อ้าง (ย่าน, เมือง) คู่กัน: เคล็ดลับของย่านต้องอยู่เมืองเดียวกับย่าน
);
COMMENT ON TABLE catalog.districts IS 'ย่านของจุดหมาย มีหน้าคู่มือของตัวเอง /th|en|zh/rent/<เมือง>/<slug> · ร้านในรัศมี 3 กม. จาก centre_point (src/data/guides.js DISTRICT_KM)';
COMMENT ON COLUMN catalog.districts.slug IS 'ส่วนของ URL ตามชื่ออังกฤษ (nimmanhaemin) · ไม่ซ้ำกับ slug ของ catalog.places ในเมืองเดียวกัน · เปลี่ยนแล้วลิงก์เดิมเสีย';
COMMENT ON COLUMN catalog.districts.name_th IS 'ชื่อย่านภาษาไทย ตรงกับ shop.shops.area_name ของร้านในย่าน';
COMMENT ON COLUMN catalog.districts.name_zh IS 'ชื่อภาษาจีน (ตัวย่อ) · Null = ใช้ชื่ออังกฤษจนกว่าผู้แปลตรวจ';
COMMENT ON COLUMN catalog.districts.centre_point IS 'จุดกลางย่าน (ค่าประมาณ) ใช้วัดระยะถึงร้าน';
CREATE TRIGGER districts_touch BEFORE UPDATE ON catalog.districts FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- 2) สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ
CREATE TABLE catalog.places (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  city_id uuid NOT NULL REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 60),
  kind text NOT NULL CHECK (kind IN ('airport', 'pier', 'bus', 'train')),
  code text CHECK (code ~ '^[A-Z]{3}$'),
  name_th text NOT NULL CHECK (length(btrim(name_th)) BETWEEN 1 AND 100),
  name_en text NOT NULL CHECK (length(btrim(name_en)) BETWEEN 1 AND 100),
  name_zh text CHECK (length(name_zh) <= 100),
  point geography NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  UNIQUE (city_id, slug),
  UNIQUE (id, city_id)
);
COMMENT ON TABLE catalog.places IS 'ที่ที่นักเดินทางมาถึง (สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ) มีหน้าคู่มือ "เช่ามอเตอร์ไซค์ใกล้<สถานที่>" · ร้านเรียงตามระยะเส้นตรง';
COMMENT ON COLUMN catalog.places.kind IS 'airport, pier, bus (สถานีขนส่ง), train (สถานีรถไฟ) · ใช้เลือกคำ ไอคอน และชนิด schema.org (Airport, BoatTerminal, BusStation, TrainStation)';
COMMENT ON COLUMN catalog.places.code IS 'รหัสสนามบิน IATA (CNX) · Null = ไม่ใช่สนามบิน';
COMMENT ON COLUMN catalog.places.point IS 'ตำแหน่ง (ค่าประมาณ อาคารผู้โดยสารหรือท่าเรือ) ใช้วัดระยะเส้นตรงถึงร้าน';
CREATE TRIGGER places_touch BEFORE UPDATE ON catalog.places FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- slug ของย่านและสถานที่อยู่ใต้ /rent/<เมือง>/ เดียวกัน: ห้ามซ้ำข้ามตาราง
CREATE FUNCTION catalog.check_guide_slug() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_TABLE_NAME = 'districts' AND EXISTS (SELECT 1 FROM catalog.places WHERE city_id = NEW.city_id AND slug = NEW.slug))
     OR (TG_TABLE_NAME = 'places' AND EXISTS (SELECT 1 FROM catalog.districts WHERE city_id = NEW.city_id AND slug = NEW.slug)) THEN
    RAISE EXCEPTION 'slug % already used in this city', NEW.slug USING ERRCODE = '23505', CONSTRAINT = 'guide_slug_taken';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER districts_slug BEFORE INSERT OR UPDATE OF slug, city_id ON catalog.districts FOR EACH ROW EXECUTE FUNCTION catalog.check_guide_slug();
CREATE TRIGGER places_slug BEFORE INSERT OR UPDATE OF slug, city_id ON catalog.places FOR EACH ROW EXECUTE FUNCTION catalog.check_guide_slug();

-- 3) เคล็ดลับจากร้าน
CREATE TABLE content.area_tips (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  city_id uuid NOT NULL REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  district_id uuid,
  place_id uuid,
  section_code text NOT NULL CHECK (section_code IN ('intro', 'roads', 'documents', 'fuel', 'seasons', 'tips')),
  language text NOT NULL DEFAULT 'th' CHECK (language IN ('th', 'en', 'zh')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 20 AND 1000),
  source_url text CHECK (source_url ~ '^https?://[^\s]{4,}$' AND length(source_url) <= 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected', 'withdrawn')),
  review_note text CHECK (length(review_note) <= 1000),
  reviewed_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (district_id, city_id) REFERENCES catalog.districts (id, city_id) ON DELETE RESTRICT,
  FOREIGN KEY (place_id, city_id) REFERENCES catalog.places (id, city_id) ON DELETE RESTRICT,
  CONSTRAINT area_tips_one_scope CHECK (district_id IS NULL OR place_id IS NULL),
  CONSTRAINT area_tips_legal_source CHECK (section_code <> 'documents' OR source_url IS NOT NULL),
  CONSTRAINT area_tips_rejected_note CHECK (status <> 'rejected' OR review_note IS NOT NULL),
  CONSTRAINT area_tips_reviewed CHECK (status NOT IN ('published', 'rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
COMMENT ON TABLE content.area_tips IS 'เคล็ดลับที่ร้านเขียนเกี่ยวกับจุดหมายของตัวเอง ขึ้นในคู่มือจุดหมายพร้อมชื่อร้านและวันที่ทีมงานตรวจ · pending → published/rejected (หลังบ้าน) · withdrawn = ร้านถอนเอง';
COMMENT ON COLUMN content.area_tips.city_id IS 'จุดหมายของร้าน (ร้านเขียนได้เฉพาะเมืองของตัวเอง: policy ด้านล่าง)';
COMMENT ON COLUMN content.area_tips.district_id IS 'เคล็ดลับของย่านนี้ · Null ทั้ง district_id และ place_id = ทั้งเมือง';
COMMENT ON COLUMN content.area_tips.place_id IS 'เคล็ดลับของสนามบิน ท่าเรือ หรือสถานีนี้';
COMMENT ON COLUMN content.area_tips.section_code IS 'หัวข้อตาม SECTIONS ใน src/data/places.js: intro, roads, documents (ใบขับขี่ หมวก ประกัน: ต้องมี source_url), fuel, seasons, tips';
COMMENT ON COLUMN content.area_tips.language IS 'ภาษาที่ร้านเขียน แสดงเฉพาะในหน้าภาษานั้น';
COMMENT ON COLUMN content.area_tips.source_url IS 'ลิงก์แหล่งข้อมูล · บังคับสำหรับหัวข้อกฎหมาย (แหล่งทางการ เช่น กรมการขนส่งทางบก)';
COMMENT ON COLUMN content.area_tips.review_note IS 'ข้อความจากทีมงานถึงร้าน (บังคับเมื่อไม่อนุมัติ)';
COMMENT ON COLUMN content.area_tips.reviewed_at IS 'วันที่ทีมงานตรวจ แสดงในหน้าคู่มือ ("ตรวจแล้ว 10 ธ.ค. 2026")';
CREATE INDEX area_tips_city_idx ON content.area_tips (city_id, status) WHERE archived_at IS NULL;
CREATE INDEX area_tips_shop_idx ON content.area_tips (shop_id, created_at);
CREATE INDEX area_tips_waiting_idx ON content.area_tips (created_at) WHERE status = 'pending';
CREATE TRIGGER area_tips_touch BEFORE UPDATE ON content.area_tips FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- สิทธิ์: API ของลูกค้าและร้าน (chounngang_app) ----------
-- ย่านและสถานที่เป็นข้อมูลกลางที่ทุกคนอ่านได้ (เหมือน catalog.cities ไม่มี RLS)
GRANT SELECT ON catalog.districts, catalog.places TO chounngang_app, chounngang_worker;
-- เคล็ดลับ: ทุกคนเห็นที่เผยแพร่แล้ว · ร้านเห็นของตัวเองทุกสถานะ เขียนใหม่ได้ (รอตรวจ) และถอนได้
ALTER TABLE content.area_tips ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON content.area_tips TO chounngang_app;
GRANT UPDATE (status, updated_by, updated_at, row_version) ON content.area_tips TO chounngang_app;
GRANT SELECT ON content.area_tips TO chounngang_worker;
CREATE POLICY area_tips_public_read ON content.area_tips FOR SELECT TO chounngang_app
  USING (status = 'published' AND archived_at IS NULL);
CREATE POLICY area_tips_shop_read ON content.area_tips FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY area_tips_shop_insert ON content.area_tips FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status = 'pending'
              AND review_note IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL
              AND city_id = (SELECT s.city_id FROM shop.shops s WHERE s.id = app.shop_id()));
CREATE POLICY area_tips_shop_withdraw ON content.area_tips FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager') AND status IN ('pending', 'published'))
  WITH CHECK (status = 'withdrawn');

-- ---------- หลังบ้าน (chounngang_admin): อ่านทุกร้าน อนุมัติหรือไม่อนุมัติ (แก้ได้แค่คอลัมน์ผลการตรวจ) ----------
GRANT USAGE ON SCHEMA content TO chounngang_admin;
GRANT SELECT ON catalog.districts, catalog.places, content.area_tips TO chounngang_admin;
GRANT UPDATE (status, review_note, reviewed_by, reviewed_at, updated_by, updated_at, row_version) ON content.area_tips TO chounngang_admin;

-- ---------- 4) ค่าตั้งค่า: หน้าภาษาจีนสำหรับ search engine ----------
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('seo.zh_reviewed', 'seo', 'หน้าภาษาจีนผ่านการตรวจแล้ว',
   'ปิด: หน้า /zh/... (หน้าแรก จุดหมาย ย่าน สถานที่ ร้าน) บอก search engine ว่าอย่าเพิ่งเก็บ (noindex) ไม่อยู่ใน sitemap และหน้าภาษาอื่นไม่ชี้มา (hreflang) เพราะคำแปลจีนยังเป็นร่าง · เปิดเมื่อผู้แปลตรวจคำใน server/seo.js และชื่อภาษาจีนแล้ว',
   'boolean', 'false', 'false', NULL, NULL, NULL, 20)
ON CONFLICT (key) DO NOTHING;

-- ---------- PostGIS จริง: ชนิดพิกัดแบบเดียวกับ catalog.cities ----------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    ALTER TABLE catalog.districts ALTER COLUMN centre_point TYPE geography(Point, 4326);
    ALTER TABLE catalog.places ALTER COLUMN point TYPE geography(Point, 4326);
  END IF;
END $$;
