-- สร้างจาก scripts/data-dictionary (tables.py) ชุดเดียวกับ docs/data-dictionary.xlsx: แก้ที่ tables.py แล้วสร้างใหม่ อย่าแก้ไฟล์นี้ตรงๆ

-- 0000 โครงสร้าง: extension, schema, ฟังก์ชันกลาง, ตารางทั้งหมด, foreign key, index, trigger, คำอธิบายตารางและคอลัมน์
-- ต้องใช้ PostgreSQL 18 ขึ้นไป (uuidv7() ในตัว) และ PostGIS

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS "app";
CREATE SCHEMA IF NOT EXISTS "catalog";
CREATE SCHEMA IF NOT EXISTS "content";
CREATE SCHEMA IF NOT EXISTS "core";
CREATE SCHEMA IF NOT EXISTS "shop";
CREATE SCHEMA IF NOT EXISTS "booking";
CREATE SCHEMA IF NOT EXISTS "pay";
CREATE SCHEMA IF NOT EXISTS "msg";
CREATE SCHEMA IF NOT EXISTS "pms";
CREATE SCHEMA IF NOT EXISTS "ads";
CREATE SCHEMA IF NOT EXISTS "search";
CREATE SCHEMA IF NOT EXISTS "sys";

-- ---------- ผู้ใช้และร้านของคำขอนี้: API ตั้งต่อ transaction ด้วย set_config('app.user_id', ..., true) ----------
CREATE FUNCTION app.user_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION app.shop_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.shop_id', true), '')::uuid $$;

-- ---------- footer: updated_at, updated_by และ row_version ตั้งที่นี่ที่เดียว ----------
-- กันบันทึกทับกัน: แอปส่ง UPDATE ... WHERE id = $1 AND row_version = $2 ถ้าได้ 0 แถว แปลว่ามีคนแก้ไปก่อนแล้ว
CREATE FUNCTION sys.touch_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := coalesce(app.user_id(), NEW.updated_by);
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;

-- ---------- บัญชีคู่: ผลรวมของแต่ละกลุ่มรายการต้องเป็น 0 ตรวจตอน commit ----------
CREATE FUNCTION pay.check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(amount) FROM pay.ledger_entries WHERE entry_group_id = NEW.entry_group_id) <> 0 THEN
    RAISE EXCEPTION 'ledger entry group % does not balance', NEW.entry_group_id;
  END IF;
  RETURN NULL;
END $$;

-- catalog.cities: จุดหมาย (เมือง/เกาะ) ที่ค้นหาได้ และใช้สร้างคู่มือจุดหมาย
CREATE TABLE "catalog"."cities" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"slug" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"name_zh" text,
	"centre_name_th" text NOT NULL,
	"centre_name_en" text NOT NULL,
	"centre_point" geography(Point,4326) NOT NULL,
	"is_island" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cities_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "cities_code_len_check" CHECK (length(code) <= 10),
	CONSTRAINT "cities_slug_len_check" CHECK (length(slug) <= 60),
	CONSTRAINT "cities_name_th_len_check" CHECK (length(name_th) <= 100),
	CONSTRAINT "cities_name_en_len_check" CHECK (length(name_en) <= 100),
	CONSTRAINT "cities_name_zh_len_check" CHECK (length(name_zh) <= 100),
	CONSTRAINT "cities_centre_name_th_len_check" CHECK (length(centre_name_th) <= 100),
	CONSTRAINT "cities_centre_name_en_len_check" CHECK (length(centre_name_en) <= 100)
);

-- catalog.bike_types: ประเภทรถ ใช้เป็นตัวกรองและหมวดในหน้าแรก
CREATE TABLE "catalog"."bike_types" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"icon" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bike_types_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "bike_types_code_len_check" CHECK (length(code) <= 20),
	CONSTRAINT "bike_types_name_th_len_check" CHECK (length(name_th) <= 60),
	CONSTRAINT "bike_types_name_en_len_check" CHECK (length(name_en) <= 60),
	CONSTRAINT "bike_types_icon_len_check" CHECK (length(icon) <= 30)
);

-- catalog.bike_models: รุ่นรถกลางของแพลตฟอร์ม ทุกร้านอ้างรุ่นเดียวกัน (เหมือน room type มาตรฐาน)
CREATE TABLE "catalog"."bike_models" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"bike_type_id" uuid NOT NULL,
	"engine_cc" integer NOT NULL,
	"gear" text NOT NULL,
	"tank_litres" numeric(4,1),
	"seats" smallint DEFAULT 2 NOT NULL,
	"needs_big_bike_licence" boolean GENERATED ALWAYS AS (engine_cc > 400) STORED NOT NULL,
	"description_th" text,
	"description_en" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bike_models_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "bike_models_code_len_check" CHECK (length(code) <= 30),
	CONSTRAINT "bike_models_name_len_check" CHECK (length(name) <= 100),
	CONSTRAINT "bike_models_engine_cc_check" CHECK (engine_cc > 0),
	CONSTRAINT "bike_models_gear_check" CHECK (gear in ('auto', 'semi', 'manual')),
	CONSTRAINT "bike_models_seats_check" CHECK (seats between 1 and 3),
	CONSTRAINT "bike_models_description_th_len_check" CHECK (length(description_th) <= 500),
	CONSTRAINT "bike_models_description_en_len_check" CHECK (length(description_en) <= 500)
);

-- catalog.bike_model_photos: รูปของรุ่นรถ (รูปกลาง ใช้เมื่อร้านไม่มีรูปของตัวเอง)
CREATE TABLE "catalog"."bike_model_photos" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"bike_model_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bike_model_photos_pkey" PRIMARY KEY ("id")
);

-- catalog.city_photos: รูปของจุดหมาย ใช้ในหน้าแรก คู่มือจุดหมาย และเป็นรูปปกของร้านที่ยังไม่มีรูป
CREATE TABLE "catalog"."city_photos" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"city_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "city_photos_pkey" PRIMARY KEY ("id")
);

-- catalog.facilities: บริการและสิ่งอำนวยความสะดวกของร้าน ใช้เป็นตัวกรอง
CREATE TABLE "catalog"."facilities" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"icon" text,
	"is_popular_filter" boolean DEFAULT false NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "facilities_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "facilities_code_len_check" CHECK (length(code) <= 30),
	CONSTRAINT "facilities_name_th_len_check" CHECK (length(name_th) <= 100),
	CONSTRAINT "facilities_name_en_len_check" CHECK (length(name_en) <= 100),
	CONSTRAINT "facilities_icon_len_check" CHECK (length(icon) <= 30)
);

-- content.media: ไฟล์รูปทุกไฟล์ (รูปรุ่นรถ รูปร้าน รูปจุดหมาย) พร้อมเครดิตตามสัญญาอนุญาต
CREATE TABLE "content"."media" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"byte_size" bigint NOT NULL,
	"sha256" text NOT NULL,
	"author" text,
	"licence" text,
	"source_url" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "media_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "media_storage_key_len_check" CHECK (length(storage_key) <= 300),
	CONSTRAINT "media_mime_type_len_check" CHECK (length(mime_type) <= 50),
	CONSTRAINT "media_width_check" CHECK (width > 0),
	CONSTRAINT "media_height_check" CHECK (height > 0),
	CONSTRAINT "media_byte_size_check" CHECK (byte_size >= 0),
	CONSTRAINT "media_sha256_len_check" CHECK (length(sha256) <= 64),
	CONSTRAINT "media_author_len_check" CHECK (length(author) <= 200),
	CONSTRAINT "media_licence_len_check" CHECK (length(licence) <= 30),
	CONSTRAINT "media_source_url_len_check" CHECK (length(source_url) <= 500)
);

-- content.area_contents: เนื้อหาเสริมของคู่มือจุดหมายที่คนในพื้นที่เขียน (ส่วนที่สร้างจากข้อมูลร้านไม่ต้องเก็บ)
CREATE TABLE "content"."area_contents" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"city_id" uuid NOT NULL,
	"language" text NOT NULL,
	"section_code" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamptz,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"verified_by" uuid,
	"verified_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "area_contents_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "area_contents_language_check" CHECK (language in ('th', 'en', 'zh')),
	CONSTRAINT "area_contents_section_code_len_check" CHECK (length(section_code) <= 40),
	CONSTRAINT "area_contents_title_len_check" CHECK (length(title) <= 200),
	CONSTRAINT "area_contents_body_len_check" CHECK (length(body) <= 5000),
	CONSTRAINT "area_contents_status_check" CHECK (status in ('draft', 'reviewed', 'published')),
	CONSTRAINT "area_contents_remark_len_check" CHECK (length(remark) <= 1000)
);

-- core.users: ผู้ใช้ (ลูกค้าและพนักงานร้าน) · ข้อมูลล็อกอินอยู่ใน schema auth ของ Better Auth ไม่อยู่ในเอกสารนี้
CREATE TABLE "core"."users" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"email" citext,
	"phone" text,
	"display_name" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"country_code" char(2),
	"language" text DEFAULT 'th' NOT NULL,
	"currency" char(3) DEFAULT 'THB' NOT NULL,
	"marketing_opt_in" boolean DEFAULT false NOT NULL,
	"licence_type" text,
	"email_reminders" boolean DEFAULT true NOT NULL,
	"email_review_requests" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamptz,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "users_email_len_check" CHECK (length(email) <= 254),
	CONSTRAINT "users_phone_len_check" CHECK (length(phone) <= 30),
	CONSTRAINT "users_display_name_len_check" CHECK (length(display_name) <= 100),
	CONSTRAINT "users_first_name_len_check" CHECK (length(first_name) <= 100),
	CONSTRAINT "users_last_name_len_check" CHECK (length(last_name) <= 100),
	CONSTRAINT "users_language_check" CHECK (language in ('th', 'en', 'zh')),
	CONSTRAINT "users_licence_type_check" CHECK (licence_type in ('th', 'idp', 'none')),
	CONSTRAINT "users_contact_check" CHECK (email is not null or phone is not null)
);

-- core.saved_shops: ร้านที่ลูกค้ากดหัวใจบันทึกไว้
CREATE TABLE "core"."saved_shops" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "saved_shops_pkey" PRIMARY KEY ("id")
);

-- core.notifications: การแจ้งเตือนในแอป (กระดิ่ง)
CREATE TABLE "core"."notifications" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "notifications_kind_check" CHECK (kind in ('booking', 'message', 'review', 'pms', 'system')),
	CONSTRAINT "notifications_title_len_check" CHECK (length(title) <= 200),
	CONSTRAINT "notifications_body_len_check" CHECK (length(body) <= 1000),
	CONSTRAINT "notifications_link_len_check" CHECK (length(link) <= 300)
);

-- shop.shops: ร้านเช่า (เทียบได้กับ property ของ Booking.com) เป็น tenant ของข้อมูลฝั่งร้านทั้งหมด
-- ตารางนี้คือ tenant: RLS ใช้ id ของแถวเอง
CREATE TABLE "shop"."shops" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"city_id" uuid NOT NULL,
	"area_name" text NOT NULL,
	"address" text,
	"location" geography(Point,4326) NOT NULL,
	"phone" text NOT NULL,
	"email" citext,
	"open_time" time NOT NULL,
	"close_time" time NOT NULL,
	"established_year" smallint,
	"description_th" text,
	"description_en" text,
	"deposit_per_bike" bigint NOT NULL,
	"cancel_notice_hours" smallint DEFAULT 24 NOT NULL,
	"commission_rate" numeric(5,4) DEFAULT 0.1200 NOT NULL,
	"is_preferred" boolean DEFAULT false NOT NULL,
	"auto_reply_enabled" boolean DEFAULT false NOT NULL,
	"review_score" numeric(3,1),
	"review_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"listed_at" timestamptz,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"verified_by" uuid,
	"verified_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shops_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "shops_slug_len_check" CHECK (length(slug) <= 80),
	CONSTRAINT "shops_name_th_len_check" CHECK (length(name_th) <= 150),
	CONSTRAINT "shops_name_en_len_check" CHECK (length(name_en) <= 150),
	CONSTRAINT "shops_area_name_len_check" CHECK (length(area_name) <= 100),
	CONSTRAINT "shops_address_len_check" CHECK (length(address) <= 500),
	CONSTRAINT "shops_phone_len_check" CHECK (length(phone) <= 30),
	CONSTRAINT "shops_email_len_check" CHECK (length(email) <= 254),
	CONSTRAINT "shops_description_th_len_check" CHECK (length(description_th) <= 2000),
	CONSTRAINT "shops_description_en_len_check" CHECK (length(description_en) <= 2000),
	CONSTRAINT "shops_deposit_per_bike_check" CHECK (deposit_per_bike >= 0),
	CONSTRAINT "shops_cancel_notice_hours_check" CHECK (cancel_notice_hours >= 0),
	CONSTRAINT "shops_commission_rate_check" CHECK (commission_rate between 0 and 1),
	CONSTRAINT "shops_review_score_check" CHECK (review_score between 0 and 10),
	CONSTRAINT "shops_review_count_check" CHECK (review_count >= 0),
	CONSTRAINT "shops_status_check" CHECK (status in ('pending', 'active', 'suspended', 'closed')),
	CONSTRAINT "shops_remark_len_check" CHECK (length(remark) <= 1000)
);

-- shop.shop_members: ผู้ใช้ที่จัดการร้านได้ และบทบาท
CREATE TABLE "shop"."shop_members" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shop_members_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "shop_members_role_check" CHECK (role in ('owner', 'manager', 'staff'))
);

-- shop.shop_facilities: บริการที่ร้านมี
CREATE TABLE "shop"."shop_facilities" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"facility_id" uuid NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shop_facilities_pkey" PRIMARY KEY ("id")
);

-- shop.shop_photos: รูปของร้าน (หน้าร้าน รถของร้าน)
CREATE TABLE "shop"."shop_photos" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"caption" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shop_photos_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "shop_photos_caption_len_check" CHECK (length(caption) <= 200)
);

-- shop.fleet_lines: รุ่นรถที่ร้านขาย: จำนวนคันและราคาพื้นฐาน (เทียบได้กับ room type ของโรงแรม)
CREATE TABLE "shop"."fleet_lines" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"bike_model_id" uuid NOT NULL,
	"units" integer NOT NULL,
	"base_price_per_day" bigint NOT NULL,
	"is_on_sale" boolean DEFAULT true NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "fleet_lines_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "fleet_lines_units_check" CHECK (units >= 0),
	CONSTRAINT "fleet_lines_base_price_per_day_check" CHECK (base_price_per_day >= 0),
	CONSTRAINT "fleet_lines_source_check" CHECK (source in ('manual', 'pms'))
);

-- shop.inventory_days: รถว่างและราคารายวันของแต่ละรุ่น (ปฏิทินแบบ Extranet) · การจองตัด units_sold ใน transaction เดียวกัน
-- ตอนจอง: UPDATE ... SET units_sold = units_sold + n WHERE units_total - units_sold - units_blocked >= n ถ้าไม่ได้ครบทุกวัน ให้ rollback (ไม่ใส่เป็น CHECK เพราะ PMS ปิดรถหลังขายแล้วได้ = จองซ้อน)
CREATE TABLE "shop"."inventory_days" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"fleet_line_id" uuid NOT NULL,
	"day" date NOT NULL,
	"units_total" integer NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"units_blocked" integer DEFAULT 0 NOT NULL,
	"price_per_day" bigint,
	"stop_sell" boolean DEFAULT false NOT NULL,
	"min_rental_days" smallint,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "inventory_days_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "inventory_days_units_total_check" CHECK (units_total >= 0),
	CONSTRAINT "inventory_days_units_sold_check" CHECK (units_sold >= 0),
	CONSTRAINT "inventory_days_units_blocked_check" CHECK (units_blocked >= 0),
	CONSTRAINT "inventory_days_price_per_day_check" CHECK (price_per_day >= 0),
	CONSTRAINT "inventory_days_min_rental_days_check" CHECK (min_rental_days > 0)
);

-- shop.rate_plans: แพ็กเกจราคาและเงื่อนไขการยกเลิกของร้าน (ยืดหยุ่น / รวมประกัน / ไม่คืนเงิน)
CREATE TABLE "shop"."rate_plans" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"payment_timing" text NOT NULL,
	"free_cancel_hours" smallint,
	"late_cancel_fee_days" smallint DEFAULT 1 NOT NULL,
	"discount_pct" numeric(5,2) DEFAULT 0 NOT NULL,
	"includes_insurance" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "rate_plans_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "rate_plans_code_len_check" CHECK (length(code) <= 20),
	CONSTRAINT "rate_plans_name_th_len_check" CHECK (length(name_th) <= 100),
	CONSTRAINT "rate_plans_name_en_len_check" CHECK (length(name_en) <= 100),
	CONSTRAINT "rate_plans_payment_timing_check" CHECK (payment_timing in ('at_shop', 'at_booking')),
	CONSTRAINT "rate_plans_free_cancel_hours_check" CHECK (free_cancel_hours >= 0),
	CONSTRAINT "rate_plans_late_cancel_fee_days_check" CHECK (late_cancel_fee_days >= 0),
	CONSTRAINT "rate_plans_discount_pct_check" CHECK (discount_pct between 0 and 100),
	CONSTRAINT "rate_plans_nonref_check" CHECK (payment_timing = 'at_booking' or free_cancel_hours is not null)
);

-- shop.long_stay_discounts: ส่วนลดเช่ายาว เช่น 7 วันขึ้นไปลด 10%
CREATE TABLE "shop"."long_stay_discounts" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"min_days" smallint NOT NULL,
	"discount_pct" numeric(5,2) NOT NULL,
	"label_th" text NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "long_stay_discounts_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "long_stay_discounts_min_days_check" CHECK (min_days > 1),
	CONSTRAINT "long_stay_discounts_discount_pct_check" CHECK (discount_pct between 0 and 100),
	CONSTRAINT "long_stay_discounts_label_th_len_check" CHECK (length(label_th) <= 60)
);

-- shop.addons: บริการเสริมที่เลือกได้ตอนจอง
CREATE TABLE "shop"."addons" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_th" text NOT NULL,
	"name_en" text NOT NULL,
	"price" bigint NOT NULL,
	"charge_per" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "addons_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "addons_code_len_check" CHECK (length(code) <= 30),
	CONSTRAINT "addons_name_th_len_check" CHECK (length(name_th) <= 100),
	CONSTRAINT "addons_name_en_len_check" CHECK (length(name_en) <= 100),
	CONSTRAINT "addons_price_check" CHECK (price >= 0),
	CONSTRAINT "addons_charge_per_check" CHECK (charge_per in ('day', 'rental'))
);

-- shop.partner_applications: คำขอลงทะเบียนร้านใหม่ (ปุ่ม "ลงทะเบียนร้านเช่า")
CREATE TABLE "shop"."partner_applications" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_name" text NOT NULL,
	"contact_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" citext,
	"city_id" uuid NOT NULL,
	"bike_count" integer NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"shop_id" uuid,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"verified_by" uuid,
	"verified_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "partner_applications_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "partner_applications_shop_name_len_check" CHECK (length(shop_name) <= 150),
	CONSTRAINT "partner_applications_contact_name_len_check" CHECK (length(contact_name) <= 150),
	CONSTRAINT "partner_applications_phone_len_check" CHECK (length(phone) <= 30),
	CONSTRAINT "partner_applications_email_len_check" CHECK (length(email) <= 254),
	CONSTRAINT "partner_applications_bike_count_check" CHECK (bike_count >= 0),
	CONSTRAINT "partner_applications_status_check" CHECK (status in ('new', 'reviewing', 'approved', 'rejected')),
	CONSTRAINT "partner_applications_remark_len_check" CHECK (length(remark) <= 1000)
);

-- booking.bookings: การจอง 1 ครั้ง (1 ร้าน 1 ช่วงเวลา หลายรุ่นหลายคันได้)
CREATE TABLE "booking"."bookings" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"ref_no" text NOT NULL,
	"pin_hash" text NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"pick_at" timestamptz NOT NULL,
	"return_at" timestamptz NOT NULL,
	"rental_days" smallint NOT NULL,
	"bike_count" smallint NOT NULL,
	"currency" char(3) DEFAULT 'THB' NOT NULL,
	"rent_amount" bigint NOT NULL,
	"addons_amount" bigint NOT NULL,
	"discount_amount" bigint NOT NULL,
	"total_amount" bigint NOT NULL,
	"pay_now_amount" bigint NOT NULL,
	"pay_at_shop_amount" bigint NOT NULL,
	"deposit_amount" bigint NOT NULL,
	"payment_mode" text NOT NULL,
	"free_cancel_until" timestamptz,
	"delivery_address" text,
	"special_request" text,
	"commission_rate" numeric(5,4) NOT NULL,
	"commission_amount" bigint NOT NULL,
	"pms_status" text DEFAULT 'not_required' NOT NULL,
	"cancelled_at" timestamptz,
	"cancelled_by" text,
	"cancel_reason" text,
	"cancel_fee" bigint,
	"picked_up_at" timestamptz,
	"returned_at" timestamptz,
	"no_show_at" timestamptz,
	"reminded_pickup_at" timestamptz,
	"reminded_return_at" timestamptz,
	"review_asked_at" timestamptz,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	"locked_by" uuid,
	"locked_at" timestamptz,
	CONSTRAINT "bookings_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "bookings_ref_no_len_check" CHECK (length(ref_no) <= 20),
	CONSTRAINT "bookings_pin_hash_len_check" CHECK (length(pin_hash) <= 100),
	CONSTRAINT "bookings_status_check" CHECK (status in ('confirmed', 'picked_up', 'returned', 'cancelled', 'no_show')),
	CONSTRAINT "bookings_rental_days_check" CHECK (rental_days > 0),
	CONSTRAINT "bookings_bike_count_check" CHECK (bike_count > 0),
	CONSTRAINT "bookings_rent_amount_check" CHECK (rent_amount >= 0),
	CONSTRAINT "bookings_addons_amount_check" CHECK (addons_amount >= 0),
	CONSTRAINT "bookings_discount_amount_check" CHECK (discount_amount >= 0),
	CONSTRAINT "bookings_total_amount_check" CHECK (total_amount >= 0),
	CONSTRAINT "bookings_pay_now_amount_check" CHECK (pay_now_amount >= 0),
	CONSTRAINT "bookings_pay_at_shop_amount_check" CHECK (pay_at_shop_amount >= 0),
	CONSTRAINT "bookings_deposit_amount_check" CHECK (deposit_amount >= 0),
	CONSTRAINT "bookings_payment_mode_check" CHECK (payment_mode in ('at_shop', 'pay_now')),
	CONSTRAINT "bookings_delivery_address_len_check" CHECK (length(delivery_address) <= 300),
	CONSTRAINT "bookings_special_request_len_check" CHECK (length(special_request) <= 1000),
	CONSTRAINT "bookings_commission_rate_check" CHECK (commission_rate between 0 and 1),
	CONSTRAINT "bookings_commission_amount_check" CHECK (commission_amount >= 0),
	CONSTRAINT "bookings_pms_status_check" CHECK (pms_status in ('not_required', 'pending', 'synced', 'conflict')),
	CONSTRAINT "bookings_cancelled_by_check" CHECK (cancelled_by in ('guest', 'shop', 'platform')),
	CONSTRAINT "bookings_cancel_reason_len_check" CHECK (length(cancel_reason) <= 500),
	CONSTRAINT "bookings_cancel_fee_check" CHECK (cancel_fee >= 0),
	CONSTRAINT "bookings_remark_len_check" CHECK (length(remark) <= 1000),
	CONSTRAINT "bookings_dates_check" CHECK (return_at > pick_at),
	CONSTRAINT "bookings_total_check" CHECK (total_amount = rent_amount + addons_amount),
	CONSTRAINT "bookings_split_check" CHECK (pay_now_amount + pay_at_shop_amount = total_amount),
	CONSTRAINT "bookings_cancel_check" CHECK ((status = 'cancelled') = (cancelled_at is not null))
);

-- booking.booking_items: รายการรถในการจอง: รุ่น × แพ็กเกจ × จำนวนคัน
CREATE TABLE "booking"."booking_items" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"fleet_line_id" uuid NOT NULL,
	"bike_model_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"rate_plan_code" text NOT NULL,
	"quantity" smallint NOT NULL,
	"price_per_day" bigint NOT NULL,
	"was_amount" bigint,
	"line_amount" bigint NOT NULL,
	"deal_code" text,
	"insurance_per_day" bigint NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_items_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "booking_items_rate_plan_code_len_check" CHECK (length(rate_plan_code) <= 20),
	CONSTRAINT "booking_items_quantity_check" CHECK (quantity > 0),
	CONSTRAINT "booking_items_price_per_day_check" CHECK (price_per_day >= 0),
	CONSTRAINT "booking_items_was_amount_check" CHECK (was_amount >= 0),
	CONSTRAINT "booking_items_line_amount_check" CHECK (line_amount >= 0),
	CONSTRAINT "booking_items_deal_code_check" CHECK (deal_code in ('weekly', 'monthly')),
	CONSTRAINT "booking_items_insurance_per_day_check" CHECK (insurance_per_day >= 0)
);

-- booking.booking_addons: บริการเสริมในการจอง
CREATE TABLE "booking"."booking_addons" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"addon_id" uuid NOT NULL,
	"name_snapshot" text NOT NULL,
	"unit_price" bigint NOT NULL,
	"charge_per" text NOT NULL,
	"quantity" smallint DEFAULT 1 NOT NULL,
	"line_amount" bigint NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_addons_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "booking_addons_name_snapshot_len_check" CHECK (length(name_snapshot) <= 100),
	CONSTRAINT "booking_addons_unit_price_check" CHECK (unit_price >= 0),
	CONSTRAINT "booking_addons_charge_per_check" CHECK (charge_per in ('day', 'rental')),
	CONSTRAINT "booking_addons_quantity_check" CHECK (quantity > 0),
	CONSTRAINT "booking_addons_line_amount_check" CHECK (line_amount >= 0)
);

-- booking.booking_guests: ผู้ขับขี่หลักของการจอง (เก็บแยกจากบัญชีผู้ใช้ เพราะจองให้คนอื่นได้)
CREATE TABLE "booking"."booking_guests" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" citext NOT NULL,
	"phone" text NOT NULL,
	"country_code" char(2) NOT NULL,
	"licence_type" text NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_guests_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "booking_guests_first_name_len_check" CHECK (length(first_name) <= 100),
	CONSTRAINT "booking_guests_last_name_len_check" CHECK (length(last_name) <= 100),
	CONSTRAINT "booking_guests_email_len_check" CHECK (length(email) <= 254),
	CONSTRAINT "booking_guests_phone_len_check" CHECK (length(phone) <= 30),
	CONSTRAINT "booking_guests_licence_type_check" CHECK (licence_type in ('th', 'idp', 'none'))
);

-- booking.booking_events: ประวัติของการจอง (สร้าง เปลี่ยนวัน ยกเลิก รับรถ ส่ง PMS) เขียนเพิ่มอย่างเดียว
CREATE TABLE "booking"."booking_events" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"actor_type" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"amount_change" bigint,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "booking_events_kind_check" CHECK (kind in ('created', 'dates_changed', 'cancelled', 'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled')),
	CONSTRAINT "booking_events_actor_type_check" CHECK (actor_type in ('guest', 'shop', 'platform', 'system'))
);

-- booking.reviews: รีวิวหลังคืนรถ คะแนนเต็ม 10 (1 การจอง 1 รีวิว)
CREATE TABLE "booking"."reviews" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"score" numeric(3,1) NOT NULL,
	"body" text,
	"language" text NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"published_at" timestamptz,
	"shop_reply" text,
	"shop_replied_at" timestamptz,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "reviews_score_check" CHECK (score between 1 and 10),
	CONSTRAINT "reviews_body_len_check" CHECK (length(body) <= 2000),
	CONSTRAINT "reviews_language_check" CHECK (language in ('th', 'en', 'zh')),
	CONSTRAINT "reviews_status_check" CHECK (status in ('published', 'hidden')),
	CONSTRAINT "reviews_shop_reply_len_check" CHECK (length(shop_reply) <= 1000),
	CONSTRAINT "reviews_remark_len_check" CHECK (length(remark) <= 1000)
);

-- booking.review_scores: คะแนนย่อย 5 ด้านของรีวิว
CREATE TABLE "booking"."review_scores" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"aspect" text NOT NULL,
	"score" smallint NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "review_scores_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "review_scores_aspect_check" CHECK (aspect in ('bike', 'clean', 'staff', 'value', 'handover')),
	CONSTRAINT "review_scores_score_check" CHECK (score between 1 and 10)
);

-- pay.payments: การรับชำระเงินจากลูกค้า (ตอนจอง หรือบันทึกว่าจ่ายที่ร้าน)
CREATE TABLE "pay"."payments" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"method" text NOT NULL,
	"provider" text,
	"provider_ref" text,
	"idempotency_key" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" char(3) DEFAULT 'THB' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"paid_at" timestamptz,
	"failure_reason" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "payments_method_check" CHECK (method in ('promptpay', 'card', 'cash_at_shop', 'transfer')),
	CONSTRAINT "payments_provider_len_check" CHECK (length(provider) <= 30),
	CONSTRAINT "payments_provider_ref_len_check" CHECK (length(provider_ref) <= 100),
	CONSTRAINT "payments_idempotency_key_len_check" CHECK (length(idempotency_key) <= 100),
	CONSTRAINT "payments_amount_check" CHECK (amount > 0),
	CONSTRAINT "payments_status_check" CHECK (status in ('pending', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "payments_failure_reason_len_check" CHECK (length(failure_reason) <= 300)
);

-- pay.refunds: การคืนเงินให้ลูกค้า (ต้องมีคนอนุมัติ)
CREATE TABLE "pay"."refunds" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"provider_ref" text,
	"refunded_at" timestamptz,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"verified_by" uuid,
	"verified_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "refunds_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "refunds_amount_check" CHECK (amount > 0),
	CONSTRAINT "refunds_reason_len_check" CHECK (length(reason) <= 300),
	CONSTRAINT "refunds_status_check" CHECK (status in ('requested', 'approved', 'sent', 'failed')),
	CONSTRAINT "refunds_provider_ref_len_check" CHECK (length(provider_ref) <= 100),
	CONSTRAINT "refunds_remark_len_check" CHECK (length(remark) <= 1000)
);

-- pay.payouts: รอบจ่ายเงินให้ร้านรายสัปดาห์ (จันทร์–อาทิตย์) ยอดจองหักคอมมิชชันและค่าโฆษณา
CREATE TABLE "pay"."payouts" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"gross_amount" bigint NOT NULL,
	"commission_amount" bigint NOT NULL,
	"ad_fee_amount" bigint NOT NULL,
	"net_amount" bigint NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"paid_at" timestamptz,
	"bank_ref" text,
	"remark" text,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"verified_by" uuid,
	"verified_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payouts_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "payouts_gross_amount_check" CHECK (gross_amount >= 0),
	CONSTRAINT "payouts_commission_amount_check" CHECK (commission_amount >= 0),
	CONSTRAINT "payouts_ad_fee_amount_check" CHECK (ad_fee_amount >= 0),
	CONSTRAINT "payouts_status_check" CHECK (status in ('draft', 'approved', 'paid', 'failed')),
	CONSTRAINT "payouts_bank_ref_len_check" CHECK (length(bank_ref) <= 100),
	CONSTRAINT "payouts_remark_len_check" CHECK (length(remark) <= 1000),
	CONSTRAINT "payouts_period_check" CHECK (extract(isodow from period_start) = 1 and period_end = period_start + 6),
	CONSTRAINT "payouts_net_check" CHECK (net_amount = gross_amount - commission_amount - ad_fee_amount)
);

-- pay.ledger_entries: บัญชีแยกประเภทแบบบัญชีคู่ ทุกการเคลื่อนไหวของเงิน เขียนเพิ่มอย่างเดียว ห้ามแก้
-- ผลรวมต่อ entry_group_id = 0 ตรวจด้วย constraint trigger (CHECK ข้ามแถวไม่ได้)
CREATE TABLE "pay"."ledger_entries" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid,
	"entry_group_id" uuid NOT NULL,
	"account" text NOT NULL,
	"booking_id" uuid,
	"payout_id" uuid,
	"amount" bigint NOT NULL,
	"currency" char(3) DEFAULT 'THB' NOT NULL,
	"description" text NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "ledger_entries_account_check" CHECK (account in ('guest_receivable', 'shop_payable', 'platform_commission', 'platform_ads', 'payment_fees', 'refunds_payable', 'cash')),
	CONSTRAINT "ledger_entries_amount_check" CHECK (amount <> 0),
	CONSTRAINT "ledger_entries_description_len_check" CHECK (length(description) <= 300)
);

-- msg.threads: บทสนทนาระหว่างลูกค้ากับร้าน
CREATE TABLE "msg"."threads" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"booking_id" uuid,
	"last_message_at" timestamptz,
	"guest_unread_count" integer DEFAULT 0 NOT NULL,
	"shop_unread_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "threads_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "threads_guest_unread_count_check" CHECK (guest_unread_count >= 0),
	CONSTRAINT "threads_shop_unread_count_check" CHECK (shop_unread_count >= 0),
	CONSTRAINT "threads_status_check" CHECK (status in ('open', 'closed'))
);

-- msg.messages: ข้อความในบทสนทนา เขียนเพิ่มอย่างเดียว
CREATE TABLE "msg"."messages" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"sender_type" text NOT NULL,
	"sender_user_id" uuid,
	"body" text NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "messages_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "messages_sender_type_check" CHECK (sender_type in ('guest', 'shop', 'auto_reply', 'system')),
	CONSTRAINT "messages_body_len_check" CHECK (length(body) <= 4000)
);

-- msg.quick_replies: คำตอบสำเร็จรูปของร้าน และคำตอบอัตโนมัติ
CREATE TABLE "msg"."quick_replies" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"is_auto_reply" boolean DEFAULT false NOT NULL,
	"keywords" text[],
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "quick_replies_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "quick_replies_title_len_check" CHECK (length(title) <= 100),
	CONSTRAINT "quick_replies_body_len_check" CHECK (length(body) <= 1000)
);

-- pms.connections: การเชื่อมต่อ PMS ของร้าน (ร้านละ 1 การเชื่อมต่อ) · ไม่เก็บ API key จริงในฐานข้อมูล
CREATE TABLE "pms"."connections" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_ref" text NOT NULL,
	"webhook_secret_ref" text NOT NULL,
	"pull_interval_minutes" smallint DEFAULT 5 NOT NULL,
	"price_source" text DEFAULT 'pms' NOT NULL,
	"status" text DEFAULT 'disconnected' NOT NULL,
	"event_cursor" text,
	"last_sync_at" timestamptz,
	"last_error" text,
	"connected_at" timestamptz,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "connections_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "connections_kind_check" CHECK (kind in ('mock', 'rest')),
	CONSTRAINT "connections_base_url_len_check" CHECK (length(base_url) <= 300),
	CONSTRAINT "connections_api_key_ref_len_check" CHECK (length(api_key_ref) <= 200),
	CONSTRAINT "connections_webhook_secret_ref_len_check" CHECK (length(webhook_secret_ref) <= 200),
	CONSTRAINT "connections_pull_interval_minutes_check" CHECK (pull_interval_minutes in (0, 1, 5, 15)),
	CONSTRAINT "connections_price_source_check" CHECK (price_source in ('pms', 'chounngang')),
	CONSTRAINT "connections_status_check" CHECK (status in ('connected', 'error', 'disconnected')),
	CONSTRAINT "connections_event_cursor_len_check" CHECK (length(event_cursor) <= 100),
	CONSTRAINT "connections_last_error_len_check" CHECK (length(last_error) <= 500)
);

-- pms.units: รถรายคันตามที่ PMS ส่งมา และการจับคู่กับรุ่นที่ขายบนเช่าง่าย
CREATE TABLE "pms"."units" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"model_name" text NOT NULL,
	"bike_type" text,
	"engine_cc" integer,
	"rate" bigint,
	"status" text NOT NULL,
	"mapping_mode" text DEFAULT 'auto' NOT NULL,
	"fleet_line_id" uuid,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "units_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "units_external_id_len_check" CHECK (length(external_id) <= 60),
	CONSTRAINT "units_name_len_check" CHECK (length(name) <= 100),
	CONSTRAINT "units_model_name_len_check" CHECK (length(model_name) <= 100),
	CONSTRAINT "units_bike_type_len_check" CHECK (length(bike_type) <= 30),
	CONSTRAINT "units_rate_check" CHECK (rate >= 0),
	CONSTRAINT "units_status_check" CHECK (status in ('active', 'maintenance')),
	CONSTRAINT "units_mapping_mode_check" CHECK (mapping_mode in ('auto', 'manual', 'ignore')),
	CONSTRAINT "units_mapping_check" CHECK ((mapping_mode = 'ignore') = (fleet_line_id is null))
);

-- pms.unit_blocks: วันที่รถแต่ละคันไม่ว่างตาม PMS (ใช้คำนวณ inventory_days.units_blocked)
CREATE TABLE "pms"."unit_blocks" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"day" date NOT NULL,
	"source" text DEFAULT 'pms' NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "unit_blocks_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "unit_blocks_source_check" CHECK (source in ('pms', 'walk_in'))
);

-- pms.reservations: การจองที่ส่งเข้า PMS (1 reservation ต่อ 1 คัน)
CREATE TABLE "pms"."reservations" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"booking_item_id" uuid NOT NULL,
	"unit_id" uuid,
	"external_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamptz,
	"cancelled_at" timestamptz,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "reservations_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "reservations_external_id_len_check" CHECK (length(external_id) <= 60),
	CONSTRAINT "reservations_status_check" CHECK (status in ('pending', 'sent', 'cancelled', 'conflict')),
	CONSTRAINT "reservations_attempts_check" CHECK (attempts >= 0),
	CONSTRAINT "reservations_last_error_len_check" CHECK (length(last_error) <= 500)
);

-- pms.inbound_events: เหตุการณ์ที่ได้จาก PMS (webhook หรือ GET /events) เก็บไว้กันประมวลผลซ้ำ
CREATE TABLE "pms"."inbound_events" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"processed_at" timestamptz,
	"error" text,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_events_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "inbound_events_external_event_id_len_check" CHECK (length(external_event_id) <= 100),
	CONSTRAINT "inbound_events_event_type_check" CHECK (event_type in ('availability.updated', 'unit.updated', 'reservation.cancelled')),
	CONSTRAINT "inbound_events_error_len_check" CHECK (length(error) <= 500)
);

-- pms.sync_logs: บันทึกกิจกรรมการเชื่อมต่อที่ร้านเห็นในหน้า "เชื่อมต่อ PMS"
CREATE TABLE "pms"."sync_logs" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"level" text NOT NULL,
	"message" text NOT NULL,
	"meta" jsonb,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "sync_logs_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "sync_logs_level_check" CHECK (level in ('info', 'good', 'warn', 'bad')),
	CONSTRAINT "sync_logs_message_len_check" CHECK (length(message) <= 500)
);

-- ads.shop_promotions: การตั้งค่าโปรโมตของร้าน: โปรแกรมร้านแนะนำ และโฆษณาในผลการค้นหา
CREATE TABLE "ads"."shop_promotions" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"shop_id" uuid NOT NULL,
	"preferred_enabled" boolean DEFAULT false NOT NULL,
	"preferred_since" timestamptz,
	"ads_enabled" boolean DEFAULT false NOT NULL,
	"bid_per_click" bigint NOT NULL,
	"daily_budget" bigint,
	"archived_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamptz,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "shop_promotions_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "shop_promotions_bid_per_click_check" CHECK (bid_per_click >= 0),
	CONSTRAINT "shop_promotions_daily_budget_check" CHECK (daily_budget >= 0)
);

-- ads.ad_events: การแสดงและการคลิกการ์ดโฆษณา ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน หรือย้ายไป ClickHouse
CREATE TABLE "ads"."ad_events" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"placement" text NOT NULL,
	"city_id" uuid,
	"session_hash" text NOT NULL,
	"cost" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "ad_events_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "ad_events_kind_check" CHECK (kind in ('view', 'click')),
	CONSTRAINT "ad_events_placement_check" CHECK (placement in ('search_top', 'search_inline')),
	CONSTRAINT "ad_events_session_hash_len_check" CHECK (length(session_hash) <= 64),
	CONSTRAINT "ad_events_cost_check" CHECK (cost >= 0)
);

-- search.search_queries: การค้นหา ใช้ดูความต้องการที่ยังไม่มีรถรองรับ ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน
CREATE TABLE "search"."search_queries" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"city_id" uuid,
	"pick_date" date NOT NULL,
	"return_date" date NOT NULL,
	"rental_days" smallint NOT NULL,
	"sort" text NOT NULL,
	"filters" jsonb,
	"results_count" integer NOT NULL,
	"session_hash" text NOT NULL,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "search_queries_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "search_queries_rental_days_check" CHECK (rental_days > 0),
	CONSTRAINT "search_queries_sort_check" CHECK (sort in ('recommended', 'price', 'score', 'distance')),
	CONSTRAINT "search_queries_results_count_check" CHECK (results_count >= 0),
	CONSTRAINT "search_queries_session_hash_len_check" CHECK (length(session_hash) <= 64)
);

-- sys.audit_log: ประวัติการแก้ไขข้อมูลทุกตาราง: ใคร ทำอะไร จากไหน ค่าก่อน–หลัง (รับ updwrkstn, vrfwrkstn, pgmnam จาก template เดิม)
CREATE TABLE "sys"."audit_log" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"shop_id" uuid,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"risk" text DEFAULT 'normal' NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"ip" inet,
	"user_agent" text,
	"program_name" text,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "audit_log_action_len_check" CHECK (length(action) <= 60),
	CONSTRAINT "audit_log_entity_type_len_check" CHECK (length(entity_type) <= 60),
	CONSTRAINT "audit_log_entity_id_len_check" CHECK (length(entity_id) <= 60),
	CONSTRAINT "audit_log_risk_check" CHECK (risk in ('normal', 'risky')),
	CONSTRAINT "audit_log_reason_len_check" CHECK (length(reason) <= 300),
	CONSTRAINT "audit_log_user_agent_len_check" CHECK (length(user_agent) <= 300),
	CONSTRAINT "audit_log_program_name_len_check" CHECK (length(program_name) <= 60),
	CONSTRAINT "audit_log_reason_check" CHECK (risk <> 'risky' or reason is not null)
);

-- sys.outbox: เหตุการณ์ที่รอส่งออก (อีเมล LINE PMS) เขียนใน transaction เดียวกับข้อมูล แล้ว worker ส่งทีหลัง
CREATE TABLE "sys"."outbox" (
	"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"event_type" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamptz DEFAULT now() NOT NULL,
	"last_error" text,
	"published_at" timestamptz,
	"created_by" uuid DEFAULT app.user_id(),
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_pkey" PRIMARY KEY ("id"),
	CONSTRAINT "outbox_event_type_len_check" CHECK (length(event_type) <= 100),
	CONSTRAINT "outbox_aggregate_type_len_check" CHECK (length(aggregate_type) <= 60),
	CONSTRAINT "outbox_attempts_check" CHECK (attempts >= 0),
	CONSTRAINT "outbox_last_error_len_check" CHECK (length(last_error) <= 1000)
);

-- ---------- foreign keys (หลังสร้างครบทุกตาราง ไม่ต้องเรียงลำดับ) · ไม่ลบจริง จึงเป็น restrict ยกเว้นคอลัมน์ผู้แก้ไข ----------
ALTER TABLE "catalog"."cities" ADD CONSTRAINT "cities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."cities" ADD CONSTRAINT "cities_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_types" ADD CONSTRAINT "bike_types_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_types" ADD CONSTRAINT "bike_types_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_models" ADD CONSTRAINT "bike_models_bike_type_id_bike_types_id_fk" FOREIGN KEY ("bike_type_id") REFERENCES "catalog"."bike_types"("id") ON DELETE restrict;
ALTER TABLE "catalog"."bike_models" ADD CONSTRAINT "bike_models_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_models" ADD CONSTRAINT "bike_models_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_model_photos" ADD CONSTRAINT "bike_model_photos_bike_model_id_bike_models_id_fk" FOREIGN KEY ("bike_model_id") REFERENCES "catalog"."bike_models"("id") ON DELETE restrict;
ALTER TABLE "catalog"."bike_model_photos" ADD CONSTRAINT "bike_model_photos_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "content"."media"("id") ON DELETE restrict;
ALTER TABLE "catalog"."bike_model_photos" ADD CONSTRAINT "bike_model_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."bike_model_photos" ADD CONSTRAINT "bike_model_photos_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."city_photos" ADD CONSTRAINT "city_photos_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "catalog"."city_photos" ADD CONSTRAINT "city_photos_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "content"."media"("id") ON DELETE restrict;
ALTER TABLE "catalog"."city_photos" ADD CONSTRAINT "city_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."city_photos" ADD CONSTRAINT "city_photos_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."facilities" ADD CONSTRAINT "facilities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "catalog"."facilities" ADD CONSTRAINT "facilities_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "content"."media" ADD CONSTRAINT "media_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "content"."media" ADD CONSTRAINT "media_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "content"."area_contents" ADD CONSTRAINT "area_contents_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "content"."area_contents" ADD CONSTRAINT "area_contents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "content"."area_contents" ADD CONSTRAINT "area_contents_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "content"."area_contents" ADD CONSTRAINT "area_contents_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "core"."users" ADD CONSTRAINT "users_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "core"."users" ADD CONSTRAINT "users_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "core"."saved_shops" ADD CONSTRAINT "saved_shops_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "core"."saved_shops" ADD CONSTRAINT "saved_shops_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "core"."saved_shops" ADD CONSTRAINT "saved_shops_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "core"."saved_shops" ADD CONSTRAINT "saved_shops_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "core"."notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "core"."notifications" ADD CONSTRAINT "notifications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shops" ADD CONSTRAINT "shops_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "shop"."shops" ADD CONSTRAINT "shops_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shops" ADD CONSTRAINT "shops_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shops" ADD CONSTRAINT "shops_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_members" ADD CONSTRAINT "shop_members_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_members" ADD CONSTRAINT "shop_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_members" ADD CONSTRAINT "shop_members_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_members" ADD CONSTRAINT "shop_members_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_facilities" ADD CONSTRAINT "shop_facilities_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_facilities" ADD CONSTRAINT "shop_facilities_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "catalog"."facilities"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_facilities" ADD CONSTRAINT "shop_facilities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_facilities" ADD CONSTRAINT "shop_facilities_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_photos" ADD CONSTRAINT "shop_photos_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_photos" ADD CONSTRAINT "shop_photos_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "content"."media"("id") ON DELETE restrict;
ALTER TABLE "shop"."shop_photos" ADD CONSTRAINT "shop_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."shop_photos" ADD CONSTRAINT "shop_photos_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."fleet_lines" ADD CONSTRAINT "fleet_lines_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."fleet_lines" ADD CONSTRAINT "fleet_lines_bike_model_id_bike_models_id_fk" FOREIGN KEY ("bike_model_id") REFERENCES "catalog"."bike_models"("id") ON DELETE restrict;
ALTER TABLE "shop"."fleet_lines" ADD CONSTRAINT "fleet_lines_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."fleet_lines" ADD CONSTRAINT "fleet_lines_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."inventory_days" ADD CONSTRAINT "inventory_days_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."inventory_days" ADD CONSTRAINT "inventory_days_fleet_line_id_fleet_lines_id_fk" FOREIGN KEY ("fleet_line_id") REFERENCES "shop"."fleet_lines"("id") ON DELETE restrict;
ALTER TABLE "shop"."inventory_days" ADD CONSTRAINT "inventory_days_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."inventory_days" ADD CONSTRAINT "inventory_days_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."rate_plans" ADD CONSTRAINT "rate_plans_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."rate_plans" ADD CONSTRAINT "rate_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."rate_plans" ADD CONSTRAINT "rate_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."long_stay_discounts" ADD CONSTRAINT "long_stay_discounts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."long_stay_discounts" ADD CONSTRAINT "long_stay_discounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."long_stay_discounts" ADD CONSTRAINT "long_stay_discounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."addons" ADD CONSTRAINT "addons_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."addons" ADD CONSTRAINT "addons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."addons" ADD CONSTRAINT "addons_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."partner_applications" ADD CONSTRAINT "partner_applications_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "shop"."partner_applications" ADD CONSTRAINT "partner_applications_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "shop"."partner_applications" ADD CONSTRAINT "partner_applications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."partner_applications" ADD CONSTRAINT "partner_applications_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "shop"."partner_applications" ADD CONSTRAINT "partner_applications_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."bookings" ADD CONSTRAINT "bookings_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."bookings" ADD CONSTRAINT "bookings_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "booking"."bookings" ADD CONSTRAINT "bookings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."bookings" ADD CONSTRAINT "bookings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."bookings" ADD CONSTRAINT "bookings_locked_by_users_id_fk" FOREIGN KEY ("locked_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_fleet_line_id_fleet_lines_id_fk" FOREIGN KEY ("fleet_line_id") REFERENCES "shop"."fleet_lines"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_bike_model_id_bike_models_id_fk" FOREIGN KEY ("bike_model_id") REFERENCES "catalog"."bike_models"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_rate_plan_id_rate_plans_id_fk" FOREIGN KEY ("rate_plan_id") REFERENCES "shop"."rate_plans"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_items" ADD CONSTRAINT "booking_items_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_addons" ADD CONSTRAINT "booking_addons_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_addons" ADD CONSTRAINT "booking_addons_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_addons" ADD CONSTRAINT "booking_addons_addon_id_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "shop"."addons"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_addons" ADD CONSTRAINT "booking_addons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_addons" ADD CONSTRAINT "booking_addons_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_guests" ADD CONSTRAINT "booking_guests_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_guests" ADD CONSTRAINT "booking_guests_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_guests" ADD CONSTRAINT "booking_guests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_guests" ADD CONSTRAINT "booking_guests_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."booking_events" ADD CONSTRAINT "booking_events_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "booking"."booking_events" ADD CONSTRAINT "booking_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."reviews" ADD CONSTRAINT "reviews_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."reviews" ADD CONSTRAINT "reviews_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "booking"."reviews" ADD CONSTRAINT "reviews_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "booking"."reviews" ADD CONSTRAINT "reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."reviews" ADD CONSTRAINT "reviews_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "booking"."review_scores" ADD CONSTRAINT "review_scores_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "booking"."review_scores" ADD CONSTRAINT "review_scores_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "booking"."reviews"("id") ON DELETE restrict;
ALTER TABLE "booking"."review_scores" ADD CONSTRAINT "review_scores_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."payments" ADD CONSTRAINT "payments_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pay"."payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "pay"."payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."payments" ADD CONSTRAINT "payments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "pay"."payments"("id") ON DELETE restrict;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."refunds" ADD CONSTRAINT "refunds_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."payouts" ADD CONSTRAINT "payouts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pay"."payouts" ADD CONSTRAINT "payouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."payouts" ADD CONSTRAINT "payouts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."payouts" ADD CONSTRAINT "payouts_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pay"."ledger_entries" ADD CONSTRAINT "ledger_entries_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pay"."ledger_entries" ADD CONSTRAINT "ledger_entries_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "pay"."ledger_entries" ADD CONSTRAINT "ledger_entries_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "pay"."payouts"("id") ON DELETE restrict;
ALTER TABLE "pay"."ledger_entries" ADD CONSTRAINT "ledger_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "msg"."threads" ADD CONSTRAINT "threads_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "msg"."threads" ADD CONSTRAINT "threads_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "msg"."threads" ADD CONSTRAINT "threads_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "booking"."bookings"("id") ON DELETE restrict;
ALTER TABLE "msg"."threads" ADD CONSTRAINT "threads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "msg"."threads" ADD CONSTRAINT "threads_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "msg"."messages" ADD CONSTRAINT "messages_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "msg"."messages" ADD CONSTRAINT "messages_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "msg"."threads"("id") ON DELETE restrict;
ALTER TABLE "msg"."messages" ADD CONSTRAINT "messages_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "msg"."messages" ADD CONSTRAINT "messages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "msg"."quick_replies" ADD CONSTRAINT "quick_replies_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "msg"."quick_replies" ADD CONSTRAINT "quick_replies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "msg"."quick_replies" ADD CONSTRAINT "quick_replies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."connections" ADD CONSTRAINT "connections_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."connections" ADD CONSTRAINT "connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."connections" ADD CONSTRAINT "connections_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."units" ADD CONSTRAINT "units_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."units" ADD CONSTRAINT "units_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "pms"."connections"("id") ON DELETE restrict;
ALTER TABLE "pms"."units" ADD CONSTRAINT "units_fleet_line_id_fleet_lines_id_fk" FOREIGN KEY ("fleet_line_id") REFERENCES "shop"."fleet_lines"("id") ON DELETE restrict;
ALTER TABLE "pms"."units" ADD CONSTRAINT "units_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."units" ADD CONSTRAINT "units_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."unit_blocks" ADD CONSTRAINT "unit_blocks_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."unit_blocks" ADD CONSTRAINT "unit_blocks_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "pms"."units"("id") ON DELETE restrict;
ALTER TABLE "pms"."unit_blocks" ADD CONSTRAINT "unit_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."reservations" ADD CONSTRAINT "reservations_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."reservations" ADD CONSTRAINT "reservations_booking_item_id_booking_items_id_fk" FOREIGN KEY ("booking_item_id") REFERENCES "booking"."booking_items"("id") ON DELETE restrict;
ALTER TABLE "pms"."reservations" ADD CONSTRAINT "reservations_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "pms"."units"("id") ON DELETE restrict;
ALTER TABLE "pms"."reservations" ADD CONSTRAINT "reservations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."reservations" ADD CONSTRAINT "reservations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."inbound_events" ADD CONSTRAINT "inbound_events_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."inbound_events" ADD CONSTRAINT "inbound_events_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "pms"."connections"("id") ON DELETE restrict;
ALTER TABLE "pms"."inbound_events" ADD CONSTRAINT "inbound_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "pms"."sync_logs" ADD CONSTRAINT "sync_logs_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "pms"."sync_logs" ADD CONSTRAINT "sync_logs_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "pms"."connections"("id") ON DELETE restrict;
ALTER TABLE "pms"."sync_logs" ADD CONSTRAINT "sync_logs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "ads"."shop_promotions" ADD CONSTRAINT "shop_promotions_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "ads"."shop_promotions" ADD CONSTRAINT "shop_promotions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "ads"."shop_promotions" ADD CONSTRAINT "shop_promotions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "ads"."ad_events" ADD CONSTRAINT "ad_events_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "ads"."ad_events" ADD CONSTRAINT "ad_events_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "ads"."ad_events" ADD CONSTRAINT "ad_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "search"."search_queries" ADD CONSTRAINT "search_queries_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "catalog"."cities"("id") ON DELETE restrict;
ALTER TABLE "search"."search_queries" ADD CONSTRAINT "search_queries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "sys"."audit_log" ADD CONSTRAINT "audit_log_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "shop"."shops"("id") ON DELETE restrict;
ALTER TABLE "sys"."audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "core"."users"("id") ON DELETE restrict;
ALTER TABLE "sys"."audit_log" ADD CONSTRAINT "audit_log_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;
ALTER TABLE "sys"."outbox" ADD CONSTRAINT "outbox_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE set null;

-- ---------- indexes ----------
CREATE UNIQUE INDEX "cities_code_key" ON "catalog"."cities" USING btree ("code");
CREATE UNIQUE INDEX "cities_slug_key" ON "catalog"."cities" USING btree ("slug");
CREATE UNIQUE INDEX "bike_types_code_key" ON "catalog"."bike_types" USING btree ("code");
CREATE UNIQUE INDEX "bike_models_code_key" ON "catalog"."bike_models" USING btree ("code");
CREATE INDEX "bike_models_bike_type_id_idx" ON "catalog"."bike_models" USING btree ("bike_type_id");
CREATE UNIQUE INDEX "bike_model_photos_bike_model_id_media_id_key" ON "catalog"."bike_model_photos" USING btree ("bike_model_id", "media_id");
CREATE INDEX "bike_model_photos_media_id_idx" ON "catalog"."bike_model_photos" USING btree ("media_id");
CREATE UNIQUE INDEX "city_photos_city_id_media_id_key" ON "catalog"."city_photos" USING btree ("city_id", "media_id");
CREATE INDEX "city_photos_media_id_idx" ON "catalog"."city_photos" USING btree ("media_id");
CREATE UNIQUE INDEX "facilities_code_key" ON "catalog"."facilities" USING btree ("code");
CREATE UNIQUE INDEX "media_storage_key_key" ON "content"."media" USING btree ("storage_key");
CREATE UNIQUE INDEX "media_sha256_key" ON "content"."media" USING btree ("sha256");
CREATE UNIQUE INDEX "area_contents_city_id_language_section_code_key" ON "content"."area_contents" USING btree ("city_id", "language", "section_code");
CREATE UNIQUE INDEX "users_email_key" ON "core"."users" USING btree ("email");
CREATE UNIQUE INDEX "saved_shops_user_id_shop_id_key" ON "core"."saved_shops" USING btree ("user_id", "shop_id");
CREATE INDEX "saved_shops_shop_id_idx" ON "core"."saved_shops" USING btree ("shop_id");
CREATE INDEX "notifications_user_id_created_at_idx" ON "core"."notifications" USING btree ("user_id", "created_at");
CREATE UNIQUE INDEX "shops_slug_key" ON "shop"."shops" USING btree ("slug");
CREATE INDEX "shops_city_id_status_idx" ON "shop"."shops" USING btree ("city_id", "status");
CREATE UNIQUE INDEX "shop_members_shop_id_user_id_key" ON "shop"."shop_members" USING btree ("shop_id", "user_id");
CREATE INDEX "shop_members_user_id_idx" ON "shop"."shop_members" USING btree ("user_id");
CREATE UNIQUE INDEX "shop_facilities_shop_id_facility_id_key" ON "shop"."shop_facilities" USING btree ("shop_id", "facility_id");
CREATE INDEX "shop_facilities_facility_id_idx" ON "shop"."shop_facilities" USING btree ("facility_id");
CREATE UNIQUE INDEX "shop_photos_shop_id_media_id_key" ON "shop"."shop_photos" USING btree ("shop_id", "media_id");
CREATE INDEX "shop_photos_media_id_idx" ON "shop"."shop_photos" USING btree ("media_id");
CREATE UNIQUE INDEX "fleet_lines_shop_id_bike_model_id_key" ON "shop"."fleet_lines" USING btree ("shop_id", "bike_model_id");
CREATE INDEX "fleet_lines_bike_model_id_idx" ON "shop"."fleet_lines" USING btree ("bike_model_id");
CREATE UNIQUE INDEX "inventory_days_fleet_line_id_day_key" ON "shop"."inventory_days" USING btree ("fleet_line_id", "day");
CREATE INDEX "inventory_days_shop_id_day_idx" ON "shop"."inventory_days" USING btree ("shop_id", "day");
CREATE UNIQUE INDEX "rate_plans_shop_id_code_key" ON "shop"."rate_plans" USING btree ("shop_id", "code");
CREATE UNIQUE INDEX "long_stay_discounts_shop_id_min_days_key" ON "shop"."long_stay_discounts" USING btree ("shop_id", "min_days");
CREATE UNIQUE INDEX "addons_shop_id_code_key" ON "shop"."addons" USING btree ("shop_id", "code");
CREATE INDEX "partner_applications_status_created_at_idx" ON "shop"."partner_applications" USING btree ("status", "created_at");
CREATE INDEX "partner_applications_city_id_idx" ON "shop"."partner_applications" USING btree ("city_id");
CREATE INDEX "partner_applications_shop_id_idx" ON "shop"."partner_applications" USING btree ("shop_id");
CREATE UNIQUE INDEX "bookings_ref_no_key" ON "booking"."bookings" USING btree ("ref_no");
CREATE INDEX "bookings_shop_id_pick_at_idx" ON "booking"."bookings" USING btree ("shop_id", "pick_at");
CREATE INDEX "bookings_customer_id_pick_at_idx" ON "booking"."bookings" USING btree ("customer_id", "pick_at");
CREATE INDEX "bookings_status_pick_at_idx" ON "booking"."bookings" USING btree ("status", "pick_at");
CREATE INDEX "booking_items_shop_id_idx" ON "booking"."booking_items" USING btree ("shop_id");
CREATE INDEX "booking_items_booking_id_idx" ON "booking"."booking_items" USING btree ("booking_id");
CREATE INDEX "booking_items_fleet_line_id_idx" ON "booking"."booking_items" USING btree ("fleet_line_id");
CREATE INDEX "booking_items_bike_model_id_idx" ON "booking"."booking_items" USING btree ("bike_model_id");
CREATE INDEX "booking_items_rate_plan_id_idx" ON "booking"."booking_items" USING btree ("rate_plan_id");
CREATE UNIQUE INDEX "booking_addons_booking_id_addon_id_key" ON "booking"."booking_addons" USING btree ("booking_id", "addon_id");
CREATE INDEX "booking_addons_shop_id_idx" ON "booking"."booking_addons" USING btree ("shop_id");
CREATE INDEX "booking_addons_addon_id_idx" ON "booking"."booking_addons" USING btree ("addon_id");
CREATE UNIQUE INDEX "booking_guests_booking_id_key" ON "booking"."booking_guests" USING btree ("booking_id");
CREATE INDEX "booking_guests_shop_id_idx" ON "booking"."booking_guests" USING btree ("shop_id");
CREATE INDEX "booking_events_booking_id_created_at_idx" ON "booking"."booking_events" USING btree ("booking_id", "created_at");
CREATE INDEX "booking_events_shop_id_idx" ON "booking"."booking_events" USING btree ("shop_id");
CREATE UNIQUE INDEX "reviews_booking_id_key" ON "booking"."reviews" USING btree ("booking_id");
CREATE INDEX "reviews_shop_id_published_at_idx" ON "booking"."reviews" USING btree ("shop_id", "published_at");
CREATE INDEX "reviews_customer_id_idx" ON "booking"."reviews" USING btree ("customer_id");
CREATE UNIQUE INDEX "review_scores_review_id_aspect_key" ON "booking"."review_scores" USING btree ("review_id", "aspect");
CREATE INDEX "review_scores_shop_id_idx" ON "booking"."review_scores" USING btree ("shop_id");
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "pay"."payments" USING btree ("idempotency_key");
CREATE INDEX "payments_booking_id_idx" ON "pay"."payments" USING btree ("booking_id");
CREATE INDEX "payments_status_created_at_idx" ON "pay"."payments" USING btree ("status", "created_at");
CREATE INDEX "payments_shop_id_idx" ON "pay"."payments" USING btree ("shop_id");
CREATE INDEX "refunds_shop_id_idx" ON "pay"."refunds" USING btree ("shop_id");
CREATE INDEX "refunds_payment_id_idx" ON "pay"."refunds" USING btree ("payment_id");
CREATE INDEX "refunds_booking_id_idx" ON "pay"."refunds" USING btree ("booking_id");
CREATE UNIQUE INDEX "payouts_shop_id_period_start_key" ON "pay"."payouts" USING btree ("shop_id", "period_start");
CREATE INDEX "ledger_entries_entry_group_id_idx" ON "pay"."ledger_entries" USING btree ("entry_group_id");
CREATE INDEX "ledger_entries_shop_id_created_at_idx" ON "pay"."ledger_entries" USING btree ("shop_id", "created_at");
CREATE INDEX "ledger_entries_booking_id_idx" ON "pay"."ledger_entries" USING btree ("booking_id");
CREATE INDEX "ledger_entries_payout_id_idx" ON "pay"."ledger_entries" USING btree ("payout_id");
CREATE UNIQUE INDEX "threads_shop_id_customer_id_booking_id_key" ON "msg"."threads" USING btree ("shop_id", "customer_id", "booking_id") NULLS NOT DISTINCT;
CREATE INDEX "threads_shop_id_last_message_at_idx" ON "msg"."threads" USING btree ("shop_id", "last_message_at");
CREATE INDEX "threads_customer_id_last_message_at_idx" ON "msg"."threads" USING btree ("customer_id", "last_message_at");
CREATE INDEX "threads_booking_id_idx" ON "msg"."threads" USING btree ("booking_id");
CREATE INDEX "messages_thread_id_created_at_idx" ON "msg"."messages" USING btree ("thread_id", "created_at");
CREATE INDEX "messages_shop_id_idx" ON "msg"."messages" USING btree ("shop_id");
CREATE INDEX "messages_sender_user_id_idx" ON "msg"."messages" USING btree ("sender_user_id");
CREATE INDEX "quick_replies_shop_id_idx" ON "msg"."quick_replies" USING btree ("shop_id");
CREATE UNIQUE INDEX "connections_shop_id_key" ON "pms"."connections" USING btree ("shop_id");
CREATE UNIQUE INDEX "units_connection_id_external_id_key" ON "pms"."units" USING btree ("connection_id", "external_id");
CREATE INDEX "units_shop_id_idx" ON "pms"."units" USING btree ("shop_id");
CREATE INDEX "units_fleet_line_id_idx" ON "pms"."units" USING btree ("fleet_line_id");
CREATE UNIQUE INDEX "unit_blocks_unit_id_day_key" ON "pms"."unit_blocks" USING btree ("unit_id", "day");
CREATE INDEX "unit_blocks_shop_id_idx" ON "pms"."unit_blocks" USING btree ("shop_id");
CREATE INDEX "reservations_status_created_at_idx" ON "pms"."reservations" USING btree ("status", "created_at");
CREATE INDEX "reservations_shop_id_idx" ON "pms"."reservations" USING btree ("shop_id");
CREATE INDEX "reservations_booking_item_id_idx" ON "pms"."reservations" USING btree ("booking_item_id");
CREATE INDEX "reservations_unit_id_idx" ON "pms"."reservations" USING btree ("unit_id");
CREATE UNIQUE INDEX "inbound_events_connection_id_external_event_id_key" ON "pms"."inbound_events" USING btree ("connection_id", "external_event_id");
CREATE INDEX "inbound_events_shop_id_idx" ON "pms"."inbound_events" USING btree ("shop_id");
CREATE INDEX "sync_logs_connection_id_created_at_idx" ON "pms"."sync_logs" USING btree ("connection_id", "created_at");
CREATE INDEX "sync_logs_shop_id_idx" ON "pms"."sync_logs" USING btree ("shop_id");
CREATE UNIQUE INDEX "shop_promotions_shop_id_key" ON "ads"."shop_promotions" USING btree ("shop_id");
CREATE INDEX "ad_events_shop_id_created_at_idx" ON "ads"."ad_events" USING btree ("shop_id", "created_at");
CREATE INDEX "ad_events_city_id_idx" ON "ads"."ad_events" USING btree ("city_id");
CREATE INDEX "search_queries_city_id_pick_date_idx" ON "search"."search_queries" USING btree ("city_id", "pick_date");
CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "sys"."audit_log" USING btree ("entity_type", "entity_id");
CREATE INDEX "audit_log_shop_id_created_at_idx" ON "sys"."audit_log" USING btree ("shop_id", "created_at");
CREATE INDEX "audit_log_actor_user_id_idx" ON "sys"."audit_log" USING btree ("actor_user_id");
CREATE INDEX "outbox_published_at_next_attempt_at_idx" ON "sys"."outbox" USING btree ("published_at", "next_attempt_at");

-- ---------- triggers ----------
CREATE TRIGGER "cities_touch" BEFORE UPDATE ON "catalog"."cities" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "bike_types_touch" BEFORE UPDATE ON "catalog"."bike_types" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "bike_models_touch" BEFORE UPDATE ON "catalog"."bike_models" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "bike_model_photos_touch" BEFORE UPDATE ON "catalog"."bike_model_photos" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "city_photos_touch" BEFORE UPDATE ON "catalog"."city_photos" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "facilities_touch" BEFORE UPDATE ON "catalog"."facilities" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "media_touch" BEFORE UPDATE ON "content"."media" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "area_contents_touch" BEFORE UPDATE ON "content"."area_contents" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "users_touch" BEFORE UPDATE ON "core"."users" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "saved_shops_touch" BEFORE UPDATE ON "core"."saved_shops" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "shops_touch" BEFORE UPDATE ON "shop"."shops" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "shop_members_touch" BEFORE UPDATE ON "shop"."shop_members" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "shop_facilities_touch" BEFORE UPDATE ON "shop"."shop_facilities" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "shop_photos_touch" BEFORE UPDATE ON "shop"."shop_photos" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "fleet_lines_touch" BEFORE UPDATE ON "shop"."fleet_lines" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "inventory_days_touch" BEFORE UPDATE ON "shop"."inventory_days" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "rate_plans_touch" BEFORE UPDATE ON "shop"."rate_plans" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "long_stay_discounts_touch" BEFORE UPDATE ON "shop"."long_stay_discounts" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "addons_touch" BEFORE UPDATE ON "shop"."addons" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "partner_applications_touch" BEFORE UPDATE ON "shop"."partner_applications" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "bookings_touch" BEFORE UPDATE ON "booking"."bookings" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "booking_items_touch" BEFORE UPDATE ON "booking"."booking_items" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "booking_addons_touch" BEFORE UPDATE ON "booking"."booking_addons" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "booking_guests_touch" BEFORE UPDATE ON "booking"."booking_guests" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "reviews_touch" BEFORE UPDATE ON "booking"."reviews" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "payments_touch" BEFORE UPDATE ON "pay"."payments" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "refunds_touch" BEFORE UPDATE ON "pay"."refunds" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "payouts_touch" BEFORE UPDATE ON "pay"."payouts" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE CONSTRAINT TRIGGER "ledger_entries_balanced" AFTER INSERT ON "pay"."ledger_entries" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pay.check_balanced();
CREATE TRIGGER "threads_touch" BEFORE UPDATE ON "msg"."threads" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "quick_replies_touch" BEFORE UPDATE ON "msg"."quick_replies" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "connections_touch" BEFORE UPDATE ON "pms"."connections" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "units_touch" BEFORE UPDATE ON "pms"."units" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "reservations_touch" BEFORE UPDATE ON "pms"."reservations" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER "shop_promotions_touch" BEFORE UPDATE ON "ads"."shop_promotions" FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

-- ---------- คำอธิบาย (ชุดเดียวกับ Data Dictionary ดูได้ด้วย \d+ ใน psql) ----------
COMMENT ON TABLE "catalog"."cities" IS 'จุดหมาย (เมือง/เกาะ) ที่ค้นหาได้ และใช้สร้างคู่มือจุดหมาย';
COMMENT ON COLUMN "catalog"."cities"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."cities"."code" IS 'รหัสเมือง เช่น cnx, hkt';
COMMENT ON COLUMN "catalog"."cities"."slug" IS 'ใช้ใน URL ของคู่มือจุดหมาย เช่น chiang-mai';
COMMENT ON COLUMN "catalog"."cities"."name_th" IS 'ชื่อภาษาไทย';
COMMENT ON COLUMN "catalog"."cities"."name_en" IS 'ชื่อภาษาอังกฤษ';
COMMENT ON COLUMN "catalog"."cities"."name_zh" IS 'ชื่อภาษาจีน';
COMMENT ON COLUMN "catalog"."cities"."centre_name_th" IS 'จุดอ้างอิงระยะทาง เช่น ประตูท่าแพ';
COMMENT ON COLUMN "catalog"."cities"."centre_name_en" IS 'จุดอ้างอิงระยะทาง (อังกฤษ)';
COMMENT ON COLUMN "catalog"."cities"."centre_point" IS 'พิกัดจุดอ้างอิง ใช้คำนวณ "ห่างจากใจกลาง"';
COMMENT ON COLUMN "catalog"."cities"."is_island" IS 'เป็นเกาะ (ใช้คำว่า "บน" แทน "ใน") · Default: false';
COMMENT ON COLUMN "catalog"."cities"."sort_order" IS 'ลำดับการแสดง · Default: 0';
COMMENT ON COLUMN "catalog"."cities"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."cities"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."cities"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."cities"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."cities"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."cities"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "catalog"."bike_types" IS 'ประเภทรถ ใช้เป็นตัวกรองและหมวดในหน้าแรก';
COMMENT ON COLUMN "catalog"."bike_types"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."bike_types"."code" IS 'รหัส เช่น scooter, maxi, adventure';
COMMENT ON COLUMN "catalog"."bike_types"."name_th" IS 'ชื่อภาษาไทย';
COMMENT ON COLUMN "catalog"."bike_types"."name_en" IS 'ชื่อภาษาอังกฤษ';
COMMENT ON COLUMN "catalog"."bike_types"."icon" IS 'ชื่อไอคอนใน Gecko UI Kit';
COMMENT ON COLUMN "catalog"."bike_types"."sort_order" IS 'ลำดับการแสดง · Default: 0';
COMMENT ON COLUMN "catalog"."bike_types"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."bike_types"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."bike_types"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."bike_types"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."bike_types"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."bike_types"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "catalog"."bike_models" IS 'รุ่นรถกลางของแพลตฟอร์ม ทุกร้านอ้างรุ่นเดียวกัน (เหมือน room type มาตรฐาน)';
COMMENT ON COLUMN "catalog"."bike_models"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."bike_models"."code" IS 'รหัสรุ่น เช่น click125, pcx160';
COMMENT ON COLUMN "catalog"."bike_models"."name" IS 'ชื่อรุ่น เช่น Honda Click 125i';
COMMENT ON COLUMN "catalog"."bike_models"."bike_type_id" IS 'ประเภทรถ → catalog.bike_types.id';
COMMENT ON COLUMN "catalog"."bike_models"."engine_cc" IS 'ขนาดเครื่องยนต์ (cc)';
COMMENT ON COLUMN "catalog"."bike_models"."gear" IS 'ระบบเกียร์ · ค่า: auto, semi, manual';
COMMENT ON COLUMN "catalog"."bike_models"."tank_litres" IS 'ความจุถังน้ำมัน (ลิตร)';
COMMENT ON COLUMN "catalog"."bike_models"."seats" IS 'จำนวนที่นั่ง · Default: 2';
COMMENT ON COLUMN "catalog"."bike_models"."needs_big_bike_licence" IS 'ต้องใช้ใบขับขี่บิ๊กไบค์ · คำนวณอัตโนมัติ: engine_cc > 400';
COMMENT ON COLUMN "catalog"."bike_models"."description_th" IS 'คำอธิบายรุ่น (ไทย)';
COMMENT ON COLUMN "catalog"."bike_models"."description_en" IS 'คำอธิบายรุ่น (อังกฤษ)';
COMMENT ON COLUMN "catalog"."bike_models"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."bike_models"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."bike_models"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."bike_models"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."bike_models"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."bike_models"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "catalog"."bike_model_photos" IS 'รูปของรุ่นรถ (รูปกลาง ใช้เมื่อร้านไม่มีรูปของตัวเอง)';
COMMENT ON COLUMN "catalog"."bike_model_photos"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."bike_model_photos"."bike_model_id" IS 'รุ่นรถ → catalog.bike_models.id';
COMMENT ON COLUMN "catalog"."bike_model_photos"."media_id" IS 'ไฟล์รูป → content.media.id';
COMMENT ON COLUMN "catalog"."bike_model_photos"."sort_order" IS 'ลำดับในแกลเลอรี (0 = รูปปก) · Default: 0';
COMMENT ON COLUMN "catalog"."bike_model_photos"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."bike_model_photos"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."bike_model_photos"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."bike_model_photos"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."bike_model_photos"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."bike_model_photos"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "catalog"."city_photos" IS 'รูปของจุดหมาย ใช้ในหน้าแรก คู่มือจุดหมาย และเป็นรูปปกของร้านที่ยังไม่มีรูป';
COMMENT ON COLUMN "catalog"."city_photos"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."city_photos"."city_id" IS 'เมือง / จุดหมาย → catalog.cities.id';
COMMENT ON COLUMN "catalog"."city_photos"."media_id" IS 'ไฟล์รูป → content.media.id';
COMMENT ON COLUMN "catalog"."city_photos"."sort_order" IS 'ลำดับ (0 = รูปปก) · Default: 0';
COMMENT ON COLUMN "catalog"."city_photos"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."city_photos"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."city_photos"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."city_photos"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."city_photos"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."city_photos"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "catalog"."facilities" IS 'บริการและสิ่งอำนวยความสะดวกของร้าน ใช้เป็นตัวกรอง';
COMMENT ON COLUMN "catalog"."facilities"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "catalog"."facilities"."code" IS 'รหัส เช่น delivery, nopassport';
COMMENT ON COLUMN "catalog"."facilities"."name_th" IS 'ชื่อภาษาไทย';
COMMENT ON COLUMN "catalog"."facilities"."name_en" IS 'ชื่อภาษาอังกฤษ';
COMMENT ON COLUMN "catalog"."facilities"."icon" IS 'ชื่อไอคอนใน Gecko UI Kit';
COMMENT ON COLUMN "catalog"."facilities"."is_popular_filter" IS 'แสดงใน "ตัวกรองยอดนิยม" · Default: false';
COMMENT ON COLUMN "catalog"."facilities"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "catalog"."facilities"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "catalog"."facilities"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "catalog"."facilities"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "catalog"."facilities"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "catalog"."facilities"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "content"."media" IS 'ไฟล์รูปทุกไฟล์ (รูปรุ่นรถ รูปร้าน รูปจุดหมาย) พร้อมเครดิตตามสัญญาอนุญาต';
COMMENT ON COLUMN "content"."media"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "content"."media"."storage_key" IS 'ที่อยู่ไฟล์ใน object storage';
COMMENT ON COLUMN "content"."media"."mime_type" IS 'ชนิดไฟล์ เช่น image/jpeg';
COMMENT ON COLUMN "content"."media"."width" IS 'ความกว้าง (px)';
COMMENT ON COLUMN "content"."media"."height" IS 'ความสูง (px)';
COMMENT ON COLUMN "content"."media"."byte_size" IS 'ขนาดไฟล์ (byte)';
COMMENT ON COLUMN "content"."media"."sha256" IS 'checksum กันอัปโหลดไฟล์ซ้ำ';
COMMENT ON COLUMN "content"."media"."author" IS 'ช่างภาพ ต้องแสดงถ้าสัญญาอนุญาตเป็น CC BY / CC BY-SA';
COMMENT ON COLUMN "content"."media"."licence" IS 'สัญญาอนุญาต เช่น CC BY-SA 4.0 · Null = รูปของร้านเอง';
COMMENT ON COLUMN "content"."media"."source_url" IS 'ลิงก์ต้นฉบับ (เช่น Wikimedia Commons)';
COMMENT ON COLUMN "content"."media"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "content"."media"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "content"."media"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "content"."media"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "content"."media"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "content"."media"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "content"."area_contents" IS 'เนื้อหาเสริมของคู่มือจุดหมายที่คนในพื้นที่เขียน (ส่วนที่สร้างจากข้อมูลร้านไม่ต้องเก็บ)';
COMMENT ON COLUMN "content"."area_contents"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "content"."area_contents"."city_id" IS 'เมือง / จุดหมาย → catalog.cities.id';
COMMENT ON COLUMN "content"."area_contents"."language" IS 'ภาษา · ค่า: th, en, zh';
COMMENT ON COLUMN "content"."area_contents"."section_code" IS 'หัวข้อตาม SECTIONS ใน src/data/places.js';
COMMENT ON COLUMN "content"."area_contents"."title" IS 'หัวข้อ';
COMMENT ON COLUMN "content"."area_contents"."body" IS 'เนื้อหา';
COMMENT ON COLUMN "content"."area_contents"."status" IS 'สถานะ · ค่า: draft, reviewed, published · Default: draft';
COMMENT ON COLUMN "content"."area_contents"."published_at" IS 'เผยแพร่เมื่อ';
COMMENT ON COLUMN "content"."area_contents"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "content"."area_contents"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "content"."area_contents"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "content"."area_contents"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "content"."area_contents"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "content"."area_contents"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "content"."area_contents"."verified_by" IS 'ผู้ตรวจ/อนุมัติ (แทน vrfby) → core.users.id';
COMMENT ON COLUMN "content"."area_contents"."verified_at" IS 'ตรวจ/อนุมัติเมื่อ';
COMMENT ON COLUMN "content"."area_contents"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "core"."users" IS 'ผู้ใช้ (ลูกค้าและพนักงานร้าน) · ข้อมูลล็อกอินอยู่ใน schema auth ของ Better Auth ไม่อยู่ในเอกสารนี้';
COMMENT ON COLUMN "core"."users"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "core"."users"."email" IS 'อีเมล (ไม่สนตัวพิมพ์เล็กใหญ่)';
COMMENT ON COLUMN "core"."users"."phone" IS 'เบอร์โทร รูปแบบ E.164 เช่น +66812345678';
COMMENT ON COLUMN "core"."users"."display_name" IS 'ชื่อที่แสดง';
COMMENT ON COLUMN "core"."users"."first_name" IS 'ชื่อ (ตามบัตร) ใช้เติมฟอร์มจองอัตโนมัติ';
COMMENT ON COLUMN "core"."users"."last_name" IS 'นามสกุล (ตามบัตร)';
COMMENT ON COLUMN "core"."users"."country_code" IS 'ประเทศ ISO 3166-1 เช่น TH';
COMMENT ON COLUMN "core"."users"."language" IS 'ภาษาที่ใช้ · ค่า: th, en, zh · Default: th';
COMMENT ON COLUMN "core"."users"."currency" IS 'สกุลเงินที่แสดง ISO 4217 · Default: THB';
COMMENT ON COLUMN "core"."users"."marketing_opt_in" IS 'ยินยอมรับข่าวสาร (PDPA) · Default: false';
COMMENT ON COLUMN "core"."users"."licence_type" IS 'ใบขับขี่ที่ใช้บ่อย ใช้เติมฟอร์มจองอัตโนมัติ · ค่า: th, idp, none';
COMMENT ON COLUMN "core"."users"."email_reminders" IS 'รับอีเมลเตือนก่อนวันรับรถและวันคืนรถ · Default: true';
COMMENT ON COLUMN "core"."users"."email_review_requests" IS 'รับอีเมลชวนรีวิวหลังคืนรถ · Default: true';
COMMENT ON COLUMN "core"."users"."last_login_at" IS 'เข้าสู่ระบบล่าสุด';
COMMENT ON COLUMN "core"."users"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "core"."users"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "core"."users"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "core"."users"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "core"."users"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "core"."users"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "core"."saved_shops" IS 'ร้านที่ลูกค้ากดหัวใจบันทึกไว้';
COMMENT ON COLUMN "core"."saved_shops"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "core"."saved_shops"."user_id" IS 'ผู้ใช้ → core.users.id';
COMMENT ON COLUMN "core"."saved_shops"."shop_id" IS 'ร้านที่บันทึก → shop.shops.id';
COMMENT ON COLUMN "core"."saved_shops"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "core"."saved_shops"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "core"."saved_shops"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "core"."saved_shops"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "core"."saved_shops"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "core"."saved_shops"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "core"."notifications" IS 'การแจ้งเตือนในแอป (กระดิ่ง)';
COMMENT ON COLUMN "core"."notifications"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "core"."notifications"."user_id" IS 'ผู้รับ → core.users.id';
COMMENT ON COLUMN "core"."notifications"."kind" IS 'ประเภท · ค่า: booking, message, review, pms, system';
COMMENT ON COLUMN "core"."notifications"."title" IS 'หัวข้อ';
COMMENT ON COLUMN "core"."notifications"."body" IS 'ข้อความ';
COMMENT ON COLUMN "core"."notifications"."link" IS 'ลิงก์ในแอป เช่น #/trips/5538.622.088';
COMMENT ON COLUMN "core"."notifications"."read_at" IS 'อ่านเมื่อ (Null = ยังไม่อ่าน)';
COMMENT ON COLUMN "core"."notifications"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "core"."notifications"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "shop"."shops" IS 'ร้านเช่า (เทียบได้กับ property ของ Booking.com) เป็น tenant ของข้อมูลฝั่งร้านทั้งหมด';
COMMENT ON COLUMN "shop"."shops"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."shops"."slug" IS 'ใช้ใน URL เช่น nimman-wheels';
COMMENT ON COLUMN "shop"."shops"."name_th" IS 'ชื่อร้าน (ไทย)';
COMMENT ON COLUMN "shop"."shops"."name_en" IS 'ชื่อร้าน (อังกฤษ)';
COMMENT ON COLUMN "shop"."shops"."city_id" IS 'เมือง / จุดหมาย → catalog.cities.id';
COMMENT ON COLUMN "shop"."shops"."area_name" IS 'ย่าน เช่น นิมมานเหมินท์';
COMMENT ON COLUMN "shop"."shops"."address" IS 'ที่อยู่เต็ม';
COMMENT ON COLUMN "shop"."shops"."location" IS 'พิกัดร้าน ใช้กับแผนที่และระยะทาง';
COMMENT ON COLUMN "shop"."shops"."phone" IS 'เบอร์โทรร้าน';
COMMENT ON COLUMN "shop"."shops"."email" IS 'อีเมลร้าน';
COMMENT ON COLUMN "shop"."shops"."open_time" IS 'เวลาเปิด';
COMMENT ON COLUMN "shop"."shops"."close_time" IS 'เวลาปิด';
COMMENT ON COLUMN "shop"."shops"."established_year" IS 'ปีที่เปิดร้าน (ค.ศ.)';
COMMENT ON COLUMN "shop"."shops"."description_th" IS 'เกี่ยวกับร้าน (ไทย)';
COMMENT ON COLUMN "shop"."shops"."description_en" IS 'เกี่ยวกับร้าน (อังกฤษ)';
COMMENT ON COLUMN "shop"."shops"."deposit_per_bike" IS 'มัดจำต่อคันที่ร้านเก็บตอนรับรถ (สตางค์)';
COMMENT ON COLUMN "shop"."shops"."cancel_notice_hours" IS 'ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง (ค่าเริ่มต้นของแพ็กเกจยืดหยุ่น) · Default: 24';
COMMENT ON COLUMN "shop"."shops"."commission_rate" IS 'ค่าคอมมิชชัน 0.1200 = 12% · Default: 0.1200';
COMMENT ON COLUMN "shop"."shops"."is_preferred" IS 'อยู่ในโปรแกรมร้านแนะนำ (คอมมิชชันสูงกว่า) · Default: false';
COMMENT ON COLUMN "shop"."shops"."auto_reply_enabled" IS 'เปิดตอบอัตโนมัติสำหรับคำถามที่พบบ่อย · Default: false';
COMMENT ON COLUMN "shop"."shops"."review_score" IS 'คะแนนรีวิวเฉลี่ยเต็ม 10 (คำนวณจาก booking.reviews)';
COMMENT ON COLUMN "shop"."shops"."review_count" IS 'จำนวนรีวิว · Default: 0';
COMMENT ON COLUMN "shop"."shops"."status" IS 'สถานะร้าน · ค่า: pending, active, suspended, closed · Default: pending';
COMMENT ON COLUMN "shop"."shops"."listed_at" IS 'เปิดขายบนแพลตฟอร์มเมื่อ';
COMMENT ON COLUMN "shop"."shops"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "shop"."shops"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."shops"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."shops"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."shops"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."shops"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."shops"."verified_by" IS 'ผู้ตรวจ/อนุมัติ (แทน vrfby) → core.users.id';
COMMENT ON COLUMN "shop"."shops"."verified_at" IS 'ตรวจ/อนุมัติเมื่อ';
COMMENT ON COLUMN "shop"."shops"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."shop_members" IS 'ผู้ใช้ที่จัดการร้านได้ และบทบาท';
COMMENT ON COLUMN "shop"."shop_members"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."shop_members"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."shop_members"."user_id" IS 'ผู้ใช้ → core.users.id';
COMMENT ON COLUMN "shop"."shop_members"."role" IS 'บทบาท · ค่า: owner, manager, staff';
COMMENT ON COLUMN "shop"."shop_members"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."shop_members"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."shop_members"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."shop_members"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."shop_members"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."shop_members"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."shop_facilities" IS 'บริการที่ร้านมี';
COMMENT ON COLUMN "shop"."shop_facilities"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."shop_facilities"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."shop_facilities"."facility_id" IS 'บริการ → catalog.facilities.id';
COMMENT ON COLUMN "shop"."shop_facilities"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."shop_facilities"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."shop_facilities"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."shop_facilities"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."shop_facilities"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."shop_facilities"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."shop_photos" IS 'รูปของร้าน (หน้าร้าน รถของร้าน)';
COMMENT ON COLUMN "shop"."shop_photos"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."shop_photos"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."shop_photos"."media_id" IS 'ไฟล์รูป → content.media.id';
COMMENT ON COLUMN "shop"."shop_photos"."caption" IS 'คำบรรยายรูป';
COMMENT ON COLUMN "shop"."shop_photos"."sort_order" IS 'ลำดับในแกลเลอรี (0 = รูปปก) · Default: 0';
COMMENT ON COLUMN "shop"."shop_photos"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."shop_photos"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."shop_photos"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."shop_photos"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."shop_photos"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."shop_photos"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."fleet_lines" IS 'รุ่นรถที่ร้านขาย: จำนวนคันและราคาพื้นฐาน (เทียบได้กับ room type ของโรงแรม)';
COMMENT ON COLUMN "shop"."fleet_lines"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."fleet_lines"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."fleet_lines"."bike_model_id" IS 'รุ่นรถ → catalog.bike_models.id';
COMMENT ON COLUMN "shop"."fleet_lines"."units" IS 'จำนวนคันที่เปิดขาย';
COMMENT ON COLUMN "shop"."fleet_lines"."base_price_per_day" IS 'ราคาต่อวันพื้นฐาน (ก่อนส่วนลดและแพ็กเกจ) (สตางค์)';
COMMENT ON COLUMN "shop"."fleet_lines"."is_on_sale" IS 'เปิดขาย (ปิดชั่วคราวได้) · Default: true';
COMMENT ON COLUMN "shop"."fleet_lines"."source" IS 'manual = ร้านตั้งเอง · pms = จำนวนคันมาจาก PMS · ค่า: manual, pms · Default: manual';
COMMENT ON COLUMN "shop"."fleet_lines"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."fleet_lines"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."fleet_lines"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."fleet_lines"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."fleet_lines"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."fleet_lines"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."inventory_days" IS 'รถว่างและราคารายวันของแต่ละรุ่น (ปฏิทินแบบ Extranet) · การจองตัด units_sold ใน transaction เดียวกัน';
COMMENT ON COLUMN "shop"."inventory_days"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."inventory_days"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."inventory_days"."fleet_line_id" IS 'รุ่นรถของร้าน → shop.fleet_lines.id';
COMMENT ON COLUMN "shop"."inventory_days"."day" IS 'วันที่ (Transaction Date)';
COMMENT ON COLUMN "shop"."inventory_days"."units_total" IS 'จำนวนคันที่เปิดขายวันนั้น';
COMMENT ON COLUMN "shop"."inventory_days"."units_sold" IS 'จองผ่านเช่าง่ายแล้ว · Default: 0';
COMMENT ON COLUMN "shop"."inventory_days"."units_blocked" IS 'ไม่ว่างจาก PMS หรือขายหน้าร้าน · Default: 0';
COMMENT ON COLUMN "shop"."inventory_days"."price_per_day" IS 'ราคาของวันนั้น (สตางค์) · Null = ใช้ base_price_per_day';
COMMENT ON COLUMN "shop"."inventory_days"."stop_sell" IS 'ปิดขายวันนั้น · Default: false';
COMMENT ON COLUMN "shop"."inventory_days"."min_rental_days" IS 'เช่าขั้นต่ำถ้ารับรถวันนี้';
COMMENT ON COLUMN "shop"."inventory_days"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."inventory_days"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."inventory_days"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."inventory_days"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."inventory_days"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."inventory_days"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."rate_plans" IS 'แพ็กเกจราคาและเงื่อนไขการยกเลิกของร้าน (ยืดหยุ่น / รวมประกัน / ไม่คืนเงิน)';
COMMENT ON COLUMN "shop"."rate_plans"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."rate_plans"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."rate_plans"."code" IS 'รหัสแพ็กเกจในร้าน เช่น flex, full, nonref';
COMMENT ON COLUMN "shop"."rate_plans"."name_th" IS 'ชื่อแพ็กเกจ (ไทย)';
COMMENT ON COLUMN "shop"."rate_plans"."name_en" IS 'ชื่อแพ็กเกจ (อังกฤษ)';
COMMENT ON COLUMN "shop"."rate_plans"."payment_timing" IS 'จ่ายเมื่อไร · ค่า: at_shop, at_booking';
COMMENT ON COLUMN "shop"."rate_plans"."free_cancel_hours" IS 'ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง · Null = ไม่คืนเงิน';
COMMENT ON COLUMN "shop"."rate_plans"."late_cancel_fee_days" IS 'ค่ายกเลิกหลังหมดเวลา (จำนวนวันเช่าต่อคัน) · Default: 1';
COMMENT ON COLUMN "shop"."rate_plans"."discount_pct" IS 'ส่วนลดจากราคาพื้นฐาน เช่น 10.00 · Default: 0';
COMMENT ON COLUMN "shop"."rate_plans"."includes_insurance" IS 'รวมประกันเต็มรูปแบบ · Default: false';
COMMENT ON COLUMN "shop"."rate_plans"."is_active" IS 'เปิดใช้แพ็กเกจนี้ · Default: true';
COMMENT ON COLUMN "shop"."rate_plans"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."rate_plans"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."rate_plans"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."rate_plans"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."rate_plans"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."rate_plans"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."long_stay_discounts" IS 'ส่วนลดเช่ายาว เช่น 7 วันขึ้นไปลด 10%';
COMMENT ON COLUMN "shop"."long_stay_discounts"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."long_stay_discounts"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."long_stay_discounts"."min_days" IS 'จำนวนวันขั้นต่ำ';
COMMENT ON COLUMN "shop"."long_stay_discounts"."discount_pct" IS 'ส่วนลด (%)';
COMMENT ON COLUMN "shop"."long_stay_discounts"."label_th" IS 'ชื่อที่แสดง เช่น ดีลรายสัปดาห์';
COMMENT ON COLUMN "shop"."long_stay_discounts"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."long_stay_discounts"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."long_stay_discounts"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."long_stay_discounts"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."long_stay_discounts"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."long_stay_discounts"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."addons" IS 'บริการเสริมที่เลือกได้ตอนจอง';
COMMENT ON COLUMN "shop"."addons"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."addons"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "shop"."addons"."code" IS 'รหัส เช่น helmet2, delivery';
COMMENT ON COLUMN "shop"."addons"."name_th" IS 'ชื่อ (ไทย)';
COMMENT ON COLUMN "shop"."addons"."name_en" IS 'ชื่อ (อังกฤษ)';
COMMENT ON COLUMN "shop"."addons"."price" IS 'ราคา · 0 = ฟรี (สตางค์)';
COMMENT ON COLUMN "shop"."addons"."charge_per" IS 'คิดเงินต่อ · ค่า: day, rental';
COMMENT ON COLUMN "shop"."addons"."is_active" IS 'เปิดให้เลือก · Default: true';
COMMENT ON COLUMN "shop"."addons"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."addons"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."addons"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."addons"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."addons"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."addons"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "shop"."partner_applications" IS 'คำขอลงทะเบียนร้านใหม่ (ปุ่ม "ลงทะเบียนร้านเช่า")';
COMMENT ON COLUMN "shop"."partner_applications"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "shop"."partner_applications"."shop_name" IS 'ชื่อร้าน';
COMMENT ON COLUMN "shop"."partner_applications"."contact_name" IS 'ชื่อผู้ติดต่อ';
COMMENT ON COLUMN "shop"."partner_applications"."phone" IS 'เบอร์โทร';
COMMENT ON COLUMN "shop"."partner_applications"."email" IS 'อีเมล';
COMMENT ON COLUMN "shop"."partner_applications"."city_id" IS 'เมือง / จุดหมาย → catalog.cities.id';
COMMENT ON COLUMN "shop"."partner_applications"."bike_count" IS 'จำนวนรถโดยประมาณ';
COMMENT ON COLUMN "shop"."partner_applications"."status" IS 'สถานะคำขอ · ค่า: new, reviewing, approved, rejected · Default: new';
COMMENT ON COLUMN "shop"."partner_applications"."shop_id" IS 'ร้านที่สร้างเมื่ออนุมัติ → shop.shops.id';
COMMENT ON COLUMN "shop"."partner_applications"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "shop"."partner_applications"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "shop"."partner_applications"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "shop"."partner_applications"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "shop"."partner_applications"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "shop"."partner_applications"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "shop"."partner_applications"."verified_by" IS 'ผู้ตรวจ/อนุมัติ (แทน vrfby) → core.users.id';
COMMENT ON COLUMN "shop"."partner_applications"."verified_at" IS 'ตรวจ/อนุมัติเมื่อ';
COMMENT ON COLUMN "shop"."partner_applications"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "booking"."bookings" IS 'การจอง 1 ครั้ง (1 ร้าน 1 ช่วงเวลา หลายรุ่นหลายคันได้)';
COMMENT ON COLUMN "booking"."bookings"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."bookings"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."bookings"."customer_id" IS 'ลูกค้าที่จอง (ต้องล็อกอินก่อนจอง) → core.users.id';
COMMENT ON COLUMN "booking"."bookings"."ref_no" IS 'หมายเลขการจองที่ลูกค้าเห็น เช่น 5538.622.088';
COMMENT ON COLUMN "booking"."bookings"."pin_hash" IS 'PIN 4 หลัก (แจ้งร้านตอนรับรถ) เก็บแบบ hash';
COMMENT ON COLUMN "booking"."bookings"."status" IS 'สถานะการจอง · ค่า: confirmed, picked_up, returned, cancelled, no_show · Default: confirmed';
COMMENT ON COLUMN "booking"."bookings"."pick_at" IS 'วันเวลารับรถ';
COMMENT ON COLUMN "booking"."bookings"."return_at" IS 'วันเวลาคืนรถ';
COMMENT ON COLUMN "booking"."bookings"."rental_days" IS 'จำนวนวันเช่า (รอบ 24 ชม. ตาม rentalDays)';
COMMENT ON COLUMN "booking"."bookings"."bike_count" IS 'จำนวนคันรวม';
COMMENT ON COLUMN "booking"."bookings"."currency" IS 'สกุลเงิน · Default: THB';
COMMENT ON COLUMN "booking"."bookings"."rent_amount" IS 'ค่าเช่ารวมทุกคัน (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."addons_amount" IS 'บริการเสริมรวม (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."discount_amount" IS 'ส่วนลดรวม (แสดงเป็น "ประหยัด") (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."total_amount" IS 'ยอดรวมที่ลูกค้าจ่าย (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."pay_now_amount" IS 'ส่วนที่จ่ายตอนจอง (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."pay_at_shop_amount" IS 'ส่วนที่จ่ายที่ร้าน (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."deposit_amount" IS 'มัดจำที่ร้านเก็บ (ได้คืน ไม่รวมใน total) (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."payment_mode" IS 'วิธีจ่ายที่ลูกค้าเลือก · ค่า: at_shop, pay_now';
COMMENT ON COLUMN "booking"."bookings"."free_cancel_until" IS 'ยกเลิกฟรีได้ถึง · Null = ไม่คืนเงิน';
COMMENT ON COLUMN "booking"."bookings"."delivery_address" IS 'ที่พักให้ส่งรถ';
COMMENT ON COLUMN "booking"."bookings"."special_request" IS 'คำขอพิเศษถึงร้าน';
COMMENT ON COLUMN "booking"."bookings"."commission_rate" IS 'อัตราคอมมิชชัน ณ วันจอง';
COMMENT ON COLUMN "booking"."bookings"."commission_amount" IS 'ค่าคอมมิชชันของการจองนี้ (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."pms_status" IS 'สถานะการส่งเข้า PMS ของร้าน · ค่า: not_required, pending, synced, conflict · Default: not_required';
COMMENT ON COLUMN "booking"."bookings"."cancelled_at" IS 'ยกเลิกเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."cancelled_by" IS 'ใครยกเลิก · ค่า: guest, shop, platform';
COMMENT ON COLUMN "booking"."bookings"."cancel_reason" IS 'เหตุผลการยกเลิก';
COMMENT ON COLUMN "booking"."bookings"."cancel_fee" IS 'ค่าธรรมเนียมยกเลิก (สตางค์)';
COMMENT ON COLUMN "booking"."bookings"."picked_up_at" IS 'รับรถจริงเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."returned_at" IS 'คืนรถจริงเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."no_show_at" IS 'ร้านแจ้งลูกค้าไม่มารับรถเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."reminded_pickup_at" IS 'ส่งอีเมลเตือนก่อนวันรับรถแล้วเมื่อ (server/reminders.js) ส่งครั้งเดียว';
COMMENT ON COLUMN "booking"."bookings"."reminded_return_at" IS 'ส่งอีเมลเตือนวันคืนรถแล้วเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."review_asked_at" IS 'ส่งอีเมลชวนรีวิวแล้วเมื่อ';
COMMENT ON COLUMN "booking"."bookings"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "booking"."bookings"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "booking"."bookings"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."bookings"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "booking"."bookings"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "booking"."bookings"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "booking"."bookings"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON COLUMN "booking"."bookings"."locked_by" IS 'ผู้ที่กำลังแก้ไข ตั้งเมื่อเปิดฟอร์ม ล้างเมื่อบันทึกหรือหมดเวลา (แทน lockBy) → core.users.id';
COMMENT ON COLUMN "booking"."bookings"."locked_at" IS 'เริ่มล็อกเมื่อ ใช้ปลดล็อกที่ค้างอัตโนมัติ (แทน lockDte)';
COMMENT ON TABLE "booking"."booking_items" IS 'รายการรถในการจอง: รุ่น × แพ็กเกจ × จำนวนคัน';
COMMENT ON COLUMN "booking"."booking_items"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."booking_items"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."booking_items"."booking_id" IS 'การจอง → booking.bookings.id';
COMMENT ON COLUMN "booking"."booking_items"."fleet_line_id" IS 'รุ่นรถของร้าน → shop.fleet_lines.id';
COMMENT ON COLUMN "booking"."booking_items"."bike_model_id" IS 'รุ่นรถ (เก็บไว้เผื่อร้านเลิกขายรุ่นนี้) → catalog.bike_models.id';
COMMENT ON COLUMN "booking"."booking_items"."rate_plan_id" IS 'แพ็กเกจที่เลือก → shop.rate_plans.id';
COMMENT ON COLUMN "booking"."booking_items"."rate_plan_code" IS 'รหัสแพ็กเกจ ณ วันจอง (snapshot)';
COMMENT ON COLUMN "booking"."booking_items"."quantity" IS 'จำนวนคัน';
COMMENT ON COLUMN "booking"."booking_items"."price_per_day" IS 'ราคาต่อคันต่อวันหลังส่วนลด (สตางค์)';
COMMENT ON COLUMN "booking"."booking_items"."was_amount" IS 'ราคาก่อนส่วนลด (สตางค์) · Null = ไม่มีส่วนลด';
COMMENT ON COLUMN "booking"."booking_items"."line_amount" IS 'ราคารวมรายการนี้ (สตางค์)';
COMMENT ON COLUMN "booking"."booking_items"."deal_code" IS 'ส่วนลดที่ได้ · ค่า: weekly, monthly';
COMMENT ON COLUMN "booking"."booking_items"."insurance_per_day" IS 'ค่าประกันต่อคันต่อวันที่รวมอยู่ (0 = ไม่มี) (สตางค์)';
COMMENT ON COLUMN "booking"."booking_items"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "booking"."booking_items"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."booking_items"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "booking"."booking_items"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "booking"."booking_items"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "booking"."booking_items"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "booking"."booking_addons" IS 'บริการเสริมในการจอง';
COMMENT ON COLUMN "booking"."booking_addons"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."booking_addons"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."booking_addons"."booking_id" IS 'การจอง → booking.bookings.id';
COMMENT ON COLUMN "booking"."booking_addons"."addon_id" IS 'บริการเสริม → shop.addons.id';
COMMENT ON COLUMN "booking"."booking_addons"."name_snapshot" IS 'ชื่อ ณ วันจอง';
COMMENT ON COLUMN "booking"."booking_addons"."unit_price" IS 'ราคาต่อหน่วย ณ วันจอง (สตางค์)';
COMMENT ON COLUMN "booking"."booking_addons"."charge_per" IS 'คิดเงินต่อ · ค่า: day, rental';
COMMENT ON COLUMN "booking"."booking_addons"."quantity" IS 'จำนวน · Default: 1';
COMMENT ON COLUMN "booking"."booking_addons"."line_amount" IS 'ราคารวม (สตางค์)';
COMMENT ON COLUMN "booking"."booking_addons"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "booking"."booking_addons"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."booking_addons"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "booking"."booking_addons"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "booking"."booking_addons"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "booking"."booking_addons"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "booking"."booking_guests" IS 'ผู้ขับขี่หลักของการจอง (เก็บแยกจากบัญชีผู้ใช้ เพราะจองให้คนอื่นได้)';
COMMENT ON COLUMN "booking"."booking_guests"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."booking_guests"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."booking_guests"."booking_id" IS 'การจอง (1 การจองมีผู้ขับขี่หลัก 1 คน) → booking.bookings.id';
COMMENT ON COLUMN "booking"."booking_guests"."first_name" IS 'ชื่อตามบัตร';
COMMENT ON COLUMN "booking"."booking_guests"."last_name" IS 'นามสกุลตามบัตร';
COMMENT ON COLUMN "booking"."booking_guests"."email" IS 'อีเมลรับใบยืนยัน';
COMMENT ON COLUMN "booking"."booking_guests"."phone" IS 'เบอร์มือถือ';
COMMENT ON COLUMN "booking"."booking_guests"."country_code" IS 'ประเทศ ISO 3166-1';
COMMENT ON COLUMN "booking"."booking_guests"."licence_type" IS 'ใบขับขี่ · ค่า: th, idp, none';
COMMENT ON COLUMN "booking"."booking_guests"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "booking"."booking_guests"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."booking_guests"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "booking"."booking_guests"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "booking"."booking_guests"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "booking"."booking_guests"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "booking"."booking_events" IS 'ประวัติของการจอง (สร้าง เปลี่ยนวัน ยกเลิก รับรถ ส่ง PMS) เขียนเพิ่มอย่างเดียว';
COMMENT ON COLUMN "booking"."booking_events"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "booking"."booking_events"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."booking_events"."booking_id" IS 'การจอง → booking.bookings.id';
COMMENT ON COLUMN "booking"."booking_events"."kind" IS 'เหตุการณ์ · ค่า: created, dates_changed, cancelled, picked_up, returned, no_show, pms_sent, pms_conflict, conflict_settled';
COMMENT ON COLUMN "booking"."booking_events"."actor_type" IS 'ใครทำ · ค่า: guest, shop, platform, system';
COMMENT ON COLUMN "booking"."booking_events"."before" IS 'ค่าก่อนเปลี่ยน';
COMMENT ON COLUMN "booking"."booking_events"."after" IS 'ค่าหลังเปลี่ยน';
COMMENT ON COLUMN "booking"."booking_events"."amount_change" IS 'ยอดที่เปลี่ยน (สตางค์ ติดลบได้)';
COMMENT ON COLUMN "booking"."booking_events"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."booking_events"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "booking"."reviews" IS 'รีวิวหลังคืนรถ คะแนนเต็ม 10 (1 การจอง 1 รีวิว)';
COMMENT ON COLUMN "booking"."reviews"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."reviews"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."reviews"."booking_id" IS 'การจองที่รีวิว (ต้องคืนรถแล้ว) → booking.bookings.id';
COMMENT ON COLUMN "booking"."reviews"."customer_id" IS 'ผู้รีวิว (เจ้าของการจอง) → core.users.id';
COMMENT ON COLUMN "booking"."reviews"."score" IS 'คะแนนรวม 1–10';
COMMENT ON COLUMN "booking"."reviews"."body" IS 'ข้อความรีวิว';
COMMENT ON COLUMN "booking"."reviews"."language" IS 'ภาษาของรีวิว · ค่า: th, en, zh';
COMMENT ON COLUMN "booking"."reviews"."status" IS 'สถานะ · ค่า: published, hidden · Default: published';
COMMENT ON COLUMN "booking"."reviews"."published_at" IS 'เผยแพร่เมื่อ';
COMMENT ON COLUMN "booking"."reviews"."shop_reply" IS 'คำตอบจากร้าน';
COMMENT ON COLUMN "booking"."reviews"."shop_replied_at" IS 'ร้านตอบเมื่อ';
COMMENT ON COLUMN "booking"."reviews"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "booking"."reviews"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "booking"."reviews"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."reviews"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "booking"."reviews"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "booking"."reviews"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "booking"."reviews"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "booking"."review_scores" IS 'คะแนนย่อย 5 ด้านของรีวิว';
COMMENT ON COLUMN "booking"."review_scores"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "booking"."review_scores"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "booking"."review_scores"."review_id" IS 'รีวิว → booking.reviews.id';
COMMENT ON COLUMN "booking"."review_scores"."aspect" IS 'ด้านที่ให้คะแนน · ค่า: bike, clean, staff, value, handover';
COMMENT ON COLUMN "booking"."review_scores"."score" IS 'คะแนน 1–10';
COMMENT ON COLUMN "booking"."review_scores"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "booking"."review_scores"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "pay"."payments" IS 'การรับชำระเงินจากลูกค้า (ตอนจอง หรือบันทึกว่าจ่ายที่ร้าน)';
COMMENT ON COLUMN "pay"."payments"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pay"."payments"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pay"."payments"."booking_id" IS 'การจอง → booking.bookings.id';
COMMENT ON COLUMN "pay"."payments"."method" IS 'ช่องทาง · ค่า: promptpay, card, cash_at_shop, transfer';
COMMENT ON COLUMN "pay"."payments"."provider" IS 'ผู้ให้บริการรับเงิน เช่น omise, 2c2p';
COMMENT ON COLUMN "pay"."payments"."provider_ref" IS 'เลขอ้างอิงจากผู้ให้บริการ';
COMMENT ON COLUMN "pay"."payments"."idempotency_key" IS 'กันเรียกเก็บเงินซ้ำเมื่อส่งคำขอซ้ำ';
COMMENT ON COLUMN "pay"."payments"."amount" IS 'จำนวนเงิน (สตางค์)';
COMMENT ON COLUMN "pay"."payments"."currency" IS 'สกุลเงิน · Default: THB';
COMMENT ON COLUMN "pay"."payments"."status" IS 'สถานะ · ค่า: pending, succeeded, failed, cancelled · Default: pending';
COMMENT ON COLUMN "pay"."payments"."paid_at" IS 'ชำระสำเร็จเมื่อ';
COMMENT ON COLUMN "pay"."payments"."failure_reason" IS 'เหตุผลที่ไม่สำเร็จ';
COMMENT ON COLUMN "pay"."payments"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pay"."payments"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pay"."payments"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pay"."payments"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pay"."payments"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pay"."payments"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pay"."refunds" IS 'การคืนเงินให้ลูกค้า (ต้องมีคนอนุมัติ)';
COMMENT ON COLUMN "pay"."refunds"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pay"."refunds"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pay"."refunds"."payment_id" IS 'รายการรับเงินที่คืน → pay.payments.id';
COMMENT ON COLUMN "pay"."refunds"."booking_id" IS 'การจอง → booking.bookings.id';
COMMENT ON COLUMN "pay"."refunds"."amount" IS 'จำนวนเงินที่คืน (สตางค์)';
COMMENT ON COLUMN "pay"."refunds"."reason" IS 'เหตุผล';
COMMENT ON COLUMN "pay"."refunds"."status" IS 'สถานะ · ค่า: requested, approved, sent, failed · Default: requested';
COMMENT ON COLUMN "pay"."refunds"."provider_ref" IS 'เลขอ้างอิงการคืนเงิน';
COMMENT ON COLUMN "pay"."refunds"."refunded_at" IS 'คืนเงินสำเร็จเมื่อ';
COMMENT ON COLUMN "pay"."refunds"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "pay"."refunds"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pay"."refunds"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pay"."refunds"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pay"."refunds"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pay"."refunds"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pay"."refunds"."verified_by" IS 'ผู้ตรวจ/อนุมัติ (แทน vrfby) → core.users.id';
COMMENT ON COLUMN "pay"."refunds"."verified_at" IS 'ตรวจ/อนุมัติเมื่อ';
COMMENT ON COLUMN "pay"."refunds"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pay"."payouts" IS 'รอบจ่ายเงินให้ร้านรายสัปดาห์ (จันทร์–อาทิตย์) ยอดจองหักคอมมิชชันและค่าโฆษณา';
COMMENT ON COLUMN "pay"."payouts"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pay"."payouts"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pay"."payouts"."period_start" IS 'วันเริ่มรอบ (วันจันทร์)';
COMMENT ON COLUMN "pay"."payouts"."period_end" IS 'วันสิ้นสุดรอบ (วันอาทิตย์ = period_start + 6)';
COMMENT ON COLUMN "pay"."payouts"."gross_amount" IS 'ยอดจองที่ผ่านแพลตฟอร์ม (สตางค์)';
COMMENT ON COLUMN "pay"."payouts"."commission_amount" IS 'ค่าคอมมิชชัน (สตางค์)';
COMMENT ON COLUMN "pay"."payouts"."ad_fee_amount" IS 'ค่าโฆษณา (สตางค์)';
COMMENT ON COLUMN "pay"."payouts"."net_amount" IS 'ยอดโอนให้ร้าน (สตางค์ ติดลบได้ = ร้านค้างจ่าย)';
COMMENT ON COLUMN "pay"."payouts"."status" IS 'สถานะ · ค่า: draft, approved, paid, failed · Default: draft';
COMMENT ON COLUMN "pay"."payouts"."paid_at" IS 'โอนเงินเมื่อ';
COMMENT ON COLUMN "pay"."payouts"."bank_ref" IS 'เลขอ้างอิงการโอน';
COMMENT ON COLUMN "pay"."payouts"."remark" IS 'หมายเหตุ (แทน remark เดิม)';
COMMENT ON COLUMN "pay"."payouts"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pay"."payouts"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pay"."payouts"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pay"."payouts"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pay"."payouts"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pay"."payouts"."verified_by" IS 'ผู้ตรวจ/อนุมัติ (แทน vrfby) → core.users.id';
COMMENT ON COLUMN "pay"."payouts"."verified_at" IS 'ตรวจ/อนุมัติเมื่อ';
COMMENT ON COLUMN "pay"."payouts"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pay"."ledger_entries" IS 'บัญชีแยกประเภทแบบบัญชีคู่ ทุกการเคลื่อนไหวของเงิน เขียนเพิ่มอย่างเดียว ห้ามแก้';
COMMENT ON COLUMN "pay"."ledger_entries"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "pay"."ledger_entries"."shop_id" IS 'ร้านที่เกี่ยวข้อง (Null = รายการของแพลตฟอร์ม) → shop.shops.id';
COMMENT ON COLUMN "pay"."ledger_entries"."entry_group_id" IS 'กลุ่มรายการคู่ ผลรวม amount ในกลุ่มต้องเป็น 0';
COMMENT ON COLUMN "pay"."ledger_entries"."account" IS 'บัญชี · ค่า: guest_receivable, shop_payable, platform_commission, platform_ads, payment_fees, refunds_payable, cash';
COMMENT ON COLUMN "pay"."ledger_entries"."booking_id" IS 'การจองที่เกี่ยวข้อง → booking.bookings.id';
COMMENT ON COLUMN "pay"."ledger_entries"."payout_id" IS 'รอบจ่ายเงินที่เกี่ยวข้อง → pay.payouts.id';
COMMENT ON COLUMN "pay"."ledger_entries"."amount" IS 'จำนวนเงิน (สตางค์) บวก = เดบิต ลบ = เครดิต';
COMMENT ON COLUMN "pay"."ledger_entries"."currency" IS 'สกุลเงิน · Default: THB';
COMMENT ON COLUMN "pay"."ledger_entries"."description" IS 'คำอธิบายรายการ';
COMMENT ON COLUMN "pay"."ledger_entries"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pay"."ledger_entries"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "msg"."threads" IS 'บทสนทนาระหว่างลูกค้ากับร้าน';
COMMENT ON COLUMN "msg"."threads"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "msg"."threads"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "msg"."threads"."customer_id" IS 'ลูกค้า → core.users.id';
COMMENT ON COLUMN "msg"."threads"."booking_id" IS 'การจองที่คุยถึง (Null = ถามก่อนจอง) → booking.bookings.id';
COMMENT ON COLUMN "msg"."threads"."last_message_at" IS 'ข้อความล่าสุดเมื่อ ใช้เรียงกล่องข้อความ';
COMMENT ON COLUMN "msg"."threads"."guest_unread_count" IS 'ข้อความที่ลูกค้ายังไม่อ่าน · Default: 0';
COMMENT ON COLUMN "msg"."threads"."shop_unread_count" IS 'ข้อความที่ร้านยังไม่อ่าน · Default: 0';
COMMENT ON COLUMN "msg"."threads"."status" IS 'สถานะ · ค่า: open, closed · Default: open';
COMMENT ON COLUMN "msg"."threads"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "msg"."threads"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "msg"."threads"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "msg"."threads"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "msg"."threads"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "msg"."threads"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "msg"."messages" IS 'ข้อความในบทสนทนา เขียนเพิ่มอย่างเดียว';
COMMENT ON COLUMN "msg"."messages"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "msg"."messages"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "msg"."messages"."thread_id" IS 'บทสนทนา → msg.threads.id';
COMMENT ON COLUMN "msg"."messages"."sender_type" IS 'ผู้ส่ง · ค่า: guest, shop, auto_reply, system';
COMMENT ON COLUMN "msg"."messages"."sender_user_id" IS 'ผู้ใช้ที่ส่ง (Null = ระบบหรือตอบอัตโนมัติ) → core.users.id';
COMMENT ON COLUMN "msg"."messages"."body" IS 'ข้อความ';
COMMENT ON COLUMN "msg"."messages"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "msg"."messages"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "msg"."quick_replies" IS 'คำตอบสำเร็จรูปของร้าน และคำตอบอัตโนมัติ';
COMMENT ON COLUMN "msg"."quick_replies"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "msg"."quick_replies"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "msg"."quick_replies"."title" IS 'ชื่อที่แสดงบนปุ่ม';
COMMENT ON COLUMN "msg"."quick_replies"."body" IS 'ข้อความที่ส่ง';
COMMENT ON COLUMN "msg"."quick_replies"."is_auto_reply" IS 'ใช้ตอบอัตโนมัติเมื่อตรงคำค้น · Default: false';
COMMENT ON COLUMN "msg"."quick_replies"."keywords" IS 'คำที่ทำให้ตอบอัตโนมัติ เช่น {มัดจำ,deposit}';
COMMENT ON COLUMN "msg"."quick_replies"."sort_order" IS 'ลำดับ · Default: 0';
COMMENT ON COLUMN "msg"."quick_replies"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "msg"."quick_replies"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "msg"."quick_replies"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "msg"."quick_replies"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "msg"."quick_replies"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "msg"."quick_replies"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pms"."connections" IS 'การเชื่อมต่อ PMS ของร้าน (ร้านละ 1 การเชื่อมต่อ) · ไม่เก็บ API key จริงในฐานข้อมูล';
COMMENT ON COLUMN "pms"."connections"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pms"."connections"."shop_id" IS 'ร้าน (1 ร้าน 1 การเชื่อมต่อ) → shop.shops.id';
COMMENT ON COLUMN "pms"."connections"."kind" IS 'ชนิดระบบ · ค่า: mock, rest';
COMMENT ON COLUMN "pms"."connections"."base_url" IS 'API Base URL ของ PMS';
COMMENT ON COLUMN "pms"."connections"."api_key_ref" IS 'ที่อยู่ของ API key ใน secret store (OpenBao)';
COMMENT ON COLUMN "pms"."connections"."webhook_secret_ref" IS 'ที่อยู่ของ signing secret ใน secret store';
COMMENT ON COLUMN "pms"."connections"."pull_interval_minutes" IS 'ดึงอัปเดตทุกกี่นาที (0 = ซิงก์เอง) · Default: 5';
COMMENT ON COLUMN "pms"."connections"."price_source" IS 'ราคาหลักมาจากไหน · ค่า: pms, chounngang · Default: pms';
COMMENT ON COLUMN "pms"."connections"."status" IS 'สถานะ · ค่า: connected, error, disconnected · Default: disconnected';
COMMENT ON COLUMN "pms"."connections"."event_cursor" IS 'id ของเหตุการณ์ล่าสุดที่ดึงแล้ว (GET /events)';
COMMENT ON COLUMN "pms"."connections"."last_sync_at" IS 'ซิงก์สำเร็จล่าสุด';
COMMENT ON COLUMN "pms"."connections"."last_error" IS 'ข้อผิดพลาดล่าสุด';
COMMENT ON COLUMN "pms"."connections"."connected_at" IS 'เชื่อมต่อเมื่อ';
COMMENT ON COLUMN "pms"."connections"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pms"."connections"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."connections"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pms"."connections"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pms"."connections"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pms"."connections"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pms"."units" IS 'รถรายคันตามที่ PMS ส่งมา และการจับคู่กับรุ่นที่ขายบนเช่าง่าย';
COMMENT ON COLUMN "pms"."units"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pms"."units"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pms"."units"."connection_id" IS 'การเชื่อมต่อ → pms.connections.id';
COMMENT ON COLUMN "pms"."units"."external_id" IS 'id ใน PMS เช่น U-101';
COMMENT ON COLUMN "pms"."units"."name" IS 'ชื่อใน PMS เช่น Honda Scoopy i #1';
COMMENT ON COLUMN "pms"."units"."model_name" IS 'ชื่อรุ่นตาม PMS (ใช้จับคู่อัตโนมัติ)';
COMMENT ON COLUMN "pms"."units"."bike_type" IS 'ประเภทตาม PMS';
COMMENT ON COLUMN "pms"."units"."engine_cc" IS 'ขนาดเครื่องตาม PMS';
COMMENT ON COLUMN "pms"."units"."rate" IS 'ราคาต่อวันตาม PMS (สตางค์)';
COMMENT ON COLUMN "pms"."units"."status" IS 'สถานะใน PMS · ค่า: active, maintenance';
COMMENT ON COLUMN "pms"."units"."mapping_mode" IS 'auto = จับคู่จากชื่อรุ่น · manual = ร้านเลือก · ignore = ไม่ซิงก์ · ค่า: auto, manual, ignore · Default: auto';
COMMENT ON COLUMN "pms"."units"."fleet_line_id" IS 'รุ่นที่ขายบนเช่าง่าย (Null เมื่อ ignore) → shop.fleet_lines.id';
COMMENT ON COLUMN "pms"."units"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pms"."units"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."units"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pms"."units"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pms"."units"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pms"."units"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pms"."unit_blocks" IS 'วันที่รถแต่ละคันไม่ว่างตาม PMS (ใช้คำนวณ inventory_days.units_blocked)';
COMMENT ON COLUMN "pms"."unit_blocks"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "pms"."unit_blocks"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pms"."unit_blocks"."unit_id" IS 'รถใน PMS → pms.units.id';
COMMENT ON COLUMN "pms"."unit_blocks"."day" IS 'วันที่ไม่ว่าง';
COMMENT ON COLUMN "pms"."unit_blocks"."source" IS 'ที่มา · ค่า: pms, walk_in · Default: pms';
COMMENT ON COLUMN "pms"."unit_blocks"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."unit_blocks"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "pms"."reservations" IS 'การจองที่ส่งเข้า PMS (1 reservation ต่อ 1 คัน)';
COMMENT ON COLUMN "pms"."reservations"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "pms"."reservations"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pms"."reservations"."booking_item_id" IS 'รายการรถในการจอง → booking.booking_items.id';
COMMENT ON COLUMN "pms"."reservations"."unit_id" IS 'คันที่ PMS รับ (Null = ยังส่งไม่สำเร็จ) → pms.units.id';
COMMENT ON COLUMN "pms"."reservations"."external_id" IS 'เลข reservation ใน PMS';
COMMENT ON COLUMN "pms"."reservations"."status" IS 'สถานะ · ค่า: pending, sent, cancelled, conflict · Default: pending';
COMMENT ON COLUMN "pms"."reservations"."attempts" IS 'ส่งไปแล้วกี่ครั้ง · Default: 0';
COMMENT ON COLUMN "pms"."reservations"."last_error" IS 'ข้อผิดพลาดล่าสุด เช่น 409 คันนี้ไม่ว่าง';
COMMENT ON COLUMN "pms"."reservations"."sent_at" IS 'PMS รับเมื่อ';
COMMENT ON COLUMN "pms"."reservations"."cancelled_at" IS 'ยกเลิกใน PMS เมื่อ';
COMMENT ON COLUMN "pms"."reservations"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "pms"."reservations"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."reservations"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "pms"."reservations"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "pms"."reservations"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "pms"."reservations"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "pms"."inbound_events" IS 'เหตุการณ์ที่ได้จาก PMS (webhook หรือ GET /events) เก็บไว้กันประมวลผลซ้ำ';
COMMENT ON COLUMN "pms"."inbound_events"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "pms"."inbound_events"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pms"."inbound_events"."connection_id" IS 'การเชื่อมต่อ → pms.connections.id';
COMMENT ON COLUMN "pms"."inbound_events"."external_event_id" IS 'id ของเหตุการณ์ใน PMS';
COMMENT ON COLUMN "pms"."inbound_events"."event_type" IS 'ชนิด · ค่า: availability.updated, unit.updated, reservation.cancelled';
COMMENT ON COLUMN "pms"."inbound_events"."payload" IS 'ข้อมูลที่ได้รับทั้งก้อน';
COMMENT ON COLUMN "pms"."inbound_events"."processed_at" IS 'ประมวลผลเสร็จเมื่อ (Null = รอคิว)';
COMMENT ON COLUMN "pms"."inbound_events"."error" IS 'ข้อผิดพลาดตอนประมวลผล';
COMMENT ON COLUMN "pms"."inbound_events"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."inbound_events"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "pms"."sync_logs" IS 'บันทึกกิจกรรมการเชื่อมต่อที่ร้านเห็นในหน้า "เชื่อมต่อ PMS"';
COMMENT ON COLUMN "pms"."sync_logs"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "pms"."sync_logs"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "pms"."sync_logs"."connection_id" IS 'การเชื่อมต่อ → pms.connections.id';
COMMENT ON COLUMN "pms"."sync_logs"."level" IS 'ระดับ · ค่า: info, good, warn, bad';
COMMENT ON COLUMN "pms"."sync_logs"."message" IS 'ข้อความ';
COMMENT ON COLUMN "pms"."sync_logs"."meta" IS 'รายละเอียดเพิ่ม เช่น id ของการจอง';
COMMENT ON COLUMN "pms"."sync_logs"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "pms"."sync_logs"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "ads"."shop_promotions" IS 'การตั้งค่าโปรโมตของร้าน: โปรแกรมร้านแนะนำ และโฆษณาในผลการค้นหา';
COMMENT ON COLUMN "ads"."shop_promotions"."id" IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN "ads"."shop_promotions"."shop_id" IS 'ร้าน (1 ร้าน 1 แถว) → shop.shops.id';
COMMENT ON COLUMN "ads"."shop_promotions"."preferred_enabled" IS 'สมัครโปรแกรมร้านแนะนำ · Default: false';
COMMENT ON COLUMN "ads"."shop_promotions"."preferred_since" IS 'เข้าโปรแกรมเมื่อ';
COMMENT ON COLUMN "ads"."shop_promotions"."ads_enabled" IS 'เปิดโฆษณาในผลการค้นหา · Default: false';
COMMENT ON COLUMN "ads"."shop_promotions"."bid_per_click" IS 'ราคาประมูลต่อคลิก (สตางค์)';
COMMENT ON COLUMN "ads"."shop_promotions"."daily_budget" IS 'งบต่อวัน (สตางค์) · Null = ไม่จำกัด';
COMMENT ON COLUMN "ads"."shop_promotions"."archived_at" IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN "ads"."shop_promotions"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "ads"."shop_promotions"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN "ads"."shop_promotions"."updated_by" IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN "ads"."shop_promotions"."updated_at" IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN "ads"."shop_promotions"."row_version" IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer) · Default: 1';
COMMENT ON TABLE "ads"."ad_events" IS 'การแสดงและการคลิกการ์ดโฆษณา ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน หรือย้ายไป ClickHouse';
COMMENT ON COLUMN "ads"."ad_events"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "ads"."ad_events"."shop_id" IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security → shop.shops.id';
COMMENT ON COLUMN "ads"."ad_events"."kind" IS 'เหตุการณ์ (view = การ์ดอยู่บนจอครึ่งหนึ่งนาน 1 วินาที) · ค่า: view, click';
COMMENT ON COLUMN "ads"."ad_events"."placement" IS 'ตำแหน่ง · ค่า: search_top, search_inline';
COMMENT ON COLUMN "ads"."ad_events"."city_id" IS 'เมืองที่ค้นหา → catalog.cities.id';
COMMENT ON COLUMN "ads"."ad_events"."session_hash" IS 'hash ของ session ใช้นับไม่ซ้ำ (ไม่ใช่ข้อมูลส่วนตัว)';
COMMENT ON COLUMN "ads"."ad_events"."cost" IS 'ค่าใช้จ่ายของเหตุการณ์นี้ (สตางค์ คิดเฉพาะคลิก) · Default: 0';
COMMENT ON COLUMN "ads"."ad_events"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "ads"."ad_events"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "search"."search_queries" IS 'การค้นหา ใช้ดูความต้องการที่ยังไม่มีรถรองรับ ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน';
COMMENT ON COLUMN "search"."search_queries"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "search"."search_queries"."city_id" IS 'จุดหมายที่ค้นหา (Null = ทุกจุดหมาย) → catalog.cities.id';
COMMENT ON COLUMN "search"."search_queries"."pick_date" IS 'วันรับรถ';
COMMENT ON COLUMN "search"."search_queries"."return_date" IS 'วันคืนรถ';
COMMENT ON COLUMN "search"."search_queries"."rental_days" IS 'จำนวนวันเช่า';
COMMENT ON COLUMN "search"."search_queries"."sort" IS 'การเรียง · ค่า: recommended, price, score, distance';
COMMENT ON COLUMN "search"."search_queries"."filters" IS 'ตัวกรองที่ใช้';
COMMENT ON COLUMN "search"."search_queries"."results_count" IS 'จำนวนร้านที่มีรถว่าง';
COMMENT ON COLUMN "search"."search_queries"."session_hash" IS 'hash ของ session';
COMMENT ON COLUMN "search"."search_queries"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "search"."search_queries"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "sys"."audit_log" IS 'ประวัติการแก้ไขข้อมูลทุกตาราง: ใคร ทำอะไร จากไหน ค่าก่อน–หลัง (รับ updwrkstn, vrfwrkstn, pgmnam จาก template เดิม)';
COMMENT ON COLUMN "sys"."audit_log"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "sys"."audit_log"."shop_id" IS 'ร้านที่เกี่ยวข้อง (Null = ข้อมูลกลาง) → shop.shops.id';
COMMENT ON COLUMN "sys"."audit_log"."actor_user_id" IS 'ผู้ทำ (Null = ระบบ) → core.users.id';
COMMENT ON COLUMN "sys"."audit_log"."action" IS 'การกระทำ เช่น booking.cancel, fleet.price_change';
COMMENT ON COLUMN "sys"."audit_log"."entity_type" IS 'ตาราง เช่น booking.bookings';
COMMENT ON COLUMN "sys"."audit_log"."entity_id" IS 'id ของแถวที่ถูกแก้';
COMMENT ON COLUMN "sys"."audit_log"."risk" IS 'ระดับความเสี่ยง · ค่า: normal, risky · Default: normal';
COMMENT ON COLUMN "sys"."audit_log"."before" IS 'ค่าก่อนแก้';
COMMENT ON COLUMN "sys"."audit_log"."after" IS 'ค่าหลังแก้';
COMMENT ON COLUMN "sys"."audit_log"."reason" IS 'เหตุผล (บังคับสำหรับรายการเสี่ยง)';
COMMENT ON COLUMN "sys"."audit_log"."ip" IS 'IP ของผู้ทำ (แทน working station)';
COMMENT ON COLUMN "sys"."audit_log"."user_agent" IS 'เบราว์เซอร์ / อุปกรณ์';
COMMENT ON COLUMN "sys"."audit_log"."program_name" IS 'หน้าจอหรือโปรแกรมที่แก้ (แทน pgmnam)';
COMMENT ON COLUMN "sys"."audit_log"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "sys"."audit_log"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON TABLE "sys"."outbox" IS 'เหตุการณ์ที่รอส่งออก (อีเมล LINE PMS) เขียนใน transaction เดียวกับข้อมูล แล้ว worker ส่งทีหลัง';
COMMENT ON COLUMN "sys"."outbox"."id" IS 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว) · Default: GENERATED ALWAYS AS IDENTITY';
COMMENT ON COLUMN "sys"."outbox"."event_type" IS 'ชนิด เช่น booking.confirmed';
COMMENT ON COLUMN "sys"."outbox"."aggregate_type" IS 'ตารางต้นเรื่อง เช่น booking.bookings';
COMMENT ON COLUMN "sys"."outbox"."aggregate_id" IS 'id ของแถวต้นเรื่อง';
COMMENT ON COLUMN "sys"."outbox"."payload" IS 'ข้อมูลที่ส่ง';
COMMENT ON COLUMN "sys"."outbox"."attempts" IS 'ส่งไปแล้วกี่ครั้ง · Default: 0';
COMMENT ON COLUMN "sys"."outbox"."next_attempt_at" IS 'ส่งได้ตั้งแต่เมื่อไร: ตอนเขียนคือทันที ส่งไม่สำเร็จจะเลื่อนออกไปเรื่อย ๆ · Default: now()';
COMMENT ON COLUMN "sys"."outbox"."last_error" IS 'ข้อผิดพลาดของการส่งครั้งล่าสุด (Null = ยังไม่เคยพลาด หรือส่งสำเร็จแล้ว)';
COMMENT ON COLUMN "sys"."outbox"."published_at" IS 'ส่งสำเร็จเมื่อ (Null = รอส่ง)';
COMMENT ON COLUMN "sys"."outbox"."created_by" IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN "sys"."outbox"."created_at" IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
