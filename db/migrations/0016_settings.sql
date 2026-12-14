-- สร้างจาก scripts/data-dictionary (tables.py) ชุดเดียวกับ docs/data-dictionary.xlsx: แก้ที่ tables.py แล้วสร้างใหม่ อย่าแก้ไฟล์นี้ตรงๆ

-- 0016 sys.settings (ตาราง สิทธิ์ และ RLS สร้างจาก tables.py · ส่วนท้ายจาก after/0016_settings.sql)

-- sys.settings: ค่าตั้งค่ากลางของแพลตฟอร์ม เช่น ค่าคอมมิชชัน ค่าประกัน ระยะเวลารีวิว: ทีมงาน admin แก้ในหลังบ้านได้โดยไม่ต้อง deploy · ทุกการแก้ลง sys.audit_log พร้อมเหตุผล · ห้ามเก็บความลับ (คีย์ รหัสผ่าน อยู่ใน .env) เพราะทุกคนอ่านได้
CREATE TABLE "sys"."settings" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"group_code" text NOT NULL,
	"name_th" text NOT NULL,
	"description_th" text,
	"value_type" text NOT NULL,
	"value" jsonb NOT NULL,
	"default_value" jsonb NOT NULL,
	"min_value" numeric,
	"max_value" numeric,
	"unit_th" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "settings_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "settings_key_check" CHECK (key ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$'),
	CONSTRAINT "settings_key_len_check" CHECK (length(key) <= 60),
	CONSTRAINT "settings_group_code_check" CHECK (group_code in ('commission', 'pricing', 'review', 'seo', 'legal')),
	CONSTRAINT "settings_name_th_len_check" CHECK (length(name_th) <= 100),
	CONSTRAINT "settings_description_th_len_check" CHECK (length(description_th) <= 500),
	CONSTRAINT "settings_value_type_check" CHECK (value_type in ('number', 'integer', 'percent', 'money', 'boolean', 'text')),
	CONSTRAINT "settings_unit_th_len_check" CHECK (length(unit_th) <= 20),
	CONSTRAINT "settings_value_kind_check" CHECK (jsonb_typeof(value) = (case value_type when 'boolean' then 'boolean' when 'text' then 'string' else 'number' end) and jsonb_typeof(default_value) = jsonb_typeof(value) and (case when value_type in ('integer', 'money') and jsonb_typeof(value) = 'number' and jsonb_typeof(default_value) = 'number' then (value)::numeric = trunc((value)::numeric) and (default_value)::numeric = trunc((default_value)::numeric) else true end)),
	CONSTRAINT "settings_range_check" CHECK (min_value is null or max_value is null or min_value <= max_value),
	CONSTRAINT "settings_in_range_check" CHECK (case when jsonb_typeof(value) <> 'number' then true else (min_value is null or (value)::numeric >= min_value) and (max_value is null or (value)::numeric <= max_value) end)
);

-- ---------- foreign keys (หลังสร้างครบทุกตาราง ไม่ต้องเรียงลำดับ) · ไม่ลบจริง จึงเป็น restrict ยกเว้นคอลัมน์ผู้แก้ไข ----------
ALTER TABLE "sys"."settings" ADD CONSTRAINT "settings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "sys"."settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;

-- ---------- indexes ----------
CREATE UNIQUE INDEX "settings_key_key" ON "sys"."settings" USING btree ("key");
CREATE INDEX "settings_group_code_sort_order_idx" ON "sys"."settings" USING btree ("group_code", "sort_order");

-- ---------- triggers ----------
CREATE TRIGGER "settings_touch" BEFORE UPDATE ON "sys"."settings" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- คำอธิบาย (ชุดเดียวกับ Data Dictionary ดูได้ด้วย \d+ ใน psql) ----------
COMMENT ON TABLE "sys"."settings" IS 'ค่าตั้งค่ากลางของแพลตฟอร์ม เช่น ค่าคอมมิชชัน ค่าประกัน ระยะเวลารีวิว: ทีมงาน admin แก้ในหลังบ้านได้โดยไม่ต้อง deploy · ทุกการแก้ลง sys.audit_log พร้อมเหตุผล · ห้ามเก็บความลับ (คีย์ รหัสผ่าน อยู่ใน .env) เพราะทุกคนอ่านได้';
COMMENT ON COLUMN "sys"."settings"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "sys"."settings"."key" IS 'รหัสที่โค้ดใช้อ้าง เช่น commission.rate · เพิ่มรหัสใหม่ด้วย migration พร้อมโค้ดที่ใช้';
COMMENT ON COLUMN "sys"."settings"."group_code" IS 'หมวด ใช้จัดกลุ่มในหน้าตั้งค่า · ค่า: commission, pricing, review, seo, legal';
COMMENT ON COLUMN "sys"."settings"."name_th" IS 'ชื่อที่แสดงในหลังบ้าน';
COMMENT ON COLUMN "sys"."settings"."description_th" IS 'ค่านี้มีผลกับอะไร';
COMMENT ON COLUMN "sys"."settings"."value_type" IS 'ชนิดค่า ใช้ตรวจตอนแก้ · percent เก็บเป็นสัดส่วน 0–1 · money เก็บเป็นสตางค์ · ค่า: number, integer, percent, money, boolean, text';
COMMENT ON COLUMN "sys"."settings"."value" IS 'ค่าที่ใช้อยู่ (ตัวเลข true/false หรือข้อความ ตาม value_type)';
COMMENT ON COLUMN "sys"."settings"."default_value" IS 'ค่าเริ่มต้นจาก migration ใช้กับปุ่ม "คืนค่าเริ่มต้น"';
COMMENT ON COLUMN "sys"."settings"."min_value" IS 'ค่าต่ำสุดที่รับ (ชนิดตัวเลข) · Null = ไม่จำกัด';
COMMENT ON COLUMN "sys"."settings"."max_value" IS 'ค่าสูงสุดที่รับ (ชนิดตัวเลข) · Null = ไม่จำกัด';
COMMENT ON COLUMN "sys"."settings"."unit_th" IS 'หน่วยที่แสดง เช่น วัน, คัน, คะแนน';
COMMENT ON COLUMN "sys"."settings"."sort_order" IS 'ลำดับในหมวด · Default: 0';
COMMENT ON COLUMN "sys"."settings"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "sys"."settings"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "sys"."settings"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "sys"."settings"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "sys"."settings"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "sys"."settings"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';

-- ---------- สิทธิ์ของ chounngang_app และ chounngang_worker (ตารางใหม่ไม่ได้สิทธิ์จาก GRANT ... ON ALL TABLES ใน 0001) ----------
GRANT SELECT ON "sys"."settings" TO chounngang_app;
GRANT SELECT, INSERT, UPDATE ON "sys"."settings" TO chounngang_worker;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA "sys" TO chounngang_app, chounngang_worker;

-- ---------- ค่าเริ่มต้น: ค่าเดียวกับที่เคยเขียนไว้ใน src/config.js และ server/lib/pricing.js ----------
-- โค้ดยังมีค่าเหล่านี้เป็นค่าสำรอง (เดโมที่ไม่ต่อเซิร์ฟเวอร์ และตอนอ่านตารางไม่ได้) จึงต้องแก้ให้ตรงกันถ้าเปลี่ยนค่าเริ่มต้น
INSERT INTO sys.settings (key, group_code, name_th, description_th, value_type, value, default_value, min_value, max_value, unit_th, sort_order) VALUES
  ('commission.rate', 'commission', 'ค่าคอมมิชชันปกติ',
   'อัตราที่ร้านใหม่ได้ตอนอนุมัติใบสมัคร และที่แสดงในหน้าข้อกำหนด · ร้านที่เปิดอยู่แล้วใช้อัตราของร้านตัวเอง (shop.shops.commission_rate) และการจองเก็บอัตราไว้ตอนจอง แก้แล้วไม่กระทบการจองเก่า',
   'percent', '0.12', '0.12', 0, 0.5, NULL, 10),
  ('commission.preferred_rate', 'commission', 'ค่าคอมมิชชันร้านแนะนำ (Preferred)',
   'อัตราของร้านที่เข้าโปรแกรมร้านแนะนำ: จ่ายมากขึ้นเพื่อได้ตำแหน่งดีขึ้นใน "แนะนำ" (ตอนนี้ใช้ในหน้าร้านเช่าแบบเดโม)',
   'percent', '0.15', '0.15', 0, 0.5, NULL, 20),
  ('preferred.min_score', 'commission', 'คะแนนรีวิวขั้นต่ำของร้านแนะนำ',
   'ร้านต้องมีคะแนนรีวิวอย่างน้อยเท่านี้ (เต็ม 10) จึงเข้าโปรแกรมร้านแนะนำได้',
   'number', '8.0', '8.0', 0, 10, 'คะแนน', 30),
  ('insurance.small_per_day', 'pricing', 'ค่าประกันเต็มรูปแบบ: รถไม่เกิน 160cc',
   'ราคาต่อวันที่บวกในแพ็กเกจที่รวมประกัน (rate plan ที่ includes_insurance) สำหรับรถไม่เกิน 160cc · การจองเก็บค่าที่ใช้ไว้ตอนจอง',
   'money', '8000', '8000', 0, 500000, NULL, 10),
  ('insurance.mid_per_day', 'pricing', 'ค่าประกันเต็มรูปแบบ: รถ 161–400cc',
   'ราคาต่อวันที่บวกในแพ็กเกจที่รวมประกัน สำหรับรถ 161–400cc',
   'money', '15000', '15000', 0, 500000, NULL, 20),
  ('insurance.big_per_day', 'pricing', 'ค่าประกันเต็มรูปแบบ: รถเกิน 400cc',
   'ราคาต่อวันที่บวกในแพ็กเกจที่รวมประกัน สำหรับรถเกิน 400cc (บิ๊กไบค์)',
   'money', '25000', '25000', 0, 500000, NULL, 30),
  ('review.days', 'review', 'รีวิวได้ภายในกี่วันหลังคืนรถ',
   'หลังจากนี้ API ไม่รับรีวิวของการจองนั้นแล้ว (review_closed)',
   'integer', '30', '30', 1, 365, 'วัน', 10),
  ('seo.index_min', 'seo', 'จำนวนรถขั้นต่ำที่ให้ Google เก็บหน้าจุดหมาย',
   'หน้าจุดหมาย (/th/rent/<เมือง>) ที่มีรถน้อยกว่านี้จะบอก search engine ว่าอย่าเพิ่งเก็บ (noindex) และไม่อยู่ใน sitemap',
   'integer', '10', '10', 0, 1000, 'คัน', 10),
  ('legal.booking_records_years', 'legal', 'เก็บข้อมูลการจองกี่ปีหลังวันเช่า',
   'แสดงในนโยบายความเป็นส่วนตัว (เพื่อบัญชีและภาษี) · ตรวจกับนักบัญชีก่อนเปลี่ยน',
   'integer', '5', '5', 1, 20, 'ปี', 10);

-- ---------- หลังบ้าน (chounngang_admin): แก้ค่าตั้งค่า และข้อมูลกลางใน catalog ----------
-- ค่าตั้งค่า: แก้ได้แค่ค่า (รหัส ชนิด และช่วงค่ากำหนดด้วย migration พร้อมโค้ดที่ใช้) · sys.touch_row เติม updated_*
GRANT SELECT ON sys.settings TO chounngang_admin;
GRANT UPDATE (value, updated_by, updated_at, row_version) ON sys.settings TO chounngang_admin;
-- ข้อมูลกลาง: เพิ่ม แก้ และปิดใช้งาน (archived_at) ได้ ไม่มีสิทธิ์ลบ · API หลังบ้านไม่ให้เปลี่ยน code และ slug หลังสร้าง (โค้ดและ URL อ้างอยู่)
GRANT SELECT, INSERT, UPDATE ON catalog.cities, catalog.bike_types, catalog.bike_models, catalog.facilities TO chounngang_admin;
-- นับว่ามีร้านใช้อยู่ไหม ก่อนปิดใช้งาน
GRANT SELECT ON shop.shop_facilities TO chounngang_admin;
