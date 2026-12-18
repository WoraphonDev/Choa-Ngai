-- 0063 หน้าเนื้อหาและโฆษณาในหลังบ้าน (docs/DATA-SOURCE-AUDIT.md ข้อ 2.3 เฟส 3, mockup B ใน output/design/new-admin-pages):
--   คำถามที่พบบ่อย   content.faqs (ใหม่) แทน FAQ ที่เขียนตายใน src/apps/customer/pages/help.js · หมวดอยู่ใน catalog.choices 'faq_group'
--   ผู้สนับสนุน      ads.sponsors (ใหม่) แทนแบรนด์สมมติใน src/data/sponsors.js (D27) · หมวดสิทธิพิเศษอยู่ใน catalog.choices 'sponsor_category'
--                    ads.sponsor_events (ใหม่) การแสดงและการคลิก ไม่เก็บข้อมูลส่วนตัว (แบบเดียวกับ ads.ad_events)
--   คู่มือจุดหมาย    content.area_contents (มีแล้ว 0000) ให้สิทธิ์หลังบ้านแก้
--   โฆษณาของร้าน    ads.shop_promotions + ads.ad_events (มีแล้ว) หลังบ้านอ่านอย่างเดียว ไม่ต้องเปลี่ยนตาราง
--   ไม่มีแบรนด์สมมติในฐานข้อมูลจริง: เดโมใส่ผ่าน db/seed/demo.sql (scripts/seed/build-seed.mjs)

BEGIN;

/* ---------- two more lists in หลังบ้าน › รายการตัวเลือก ---------- */
ALTER TABLE catalog.choices DROP CONSTRAINT choices_list_code_check;
ALTER TABLE catalog.choices ADD CONSTRAINT choices_list_code_check CHECK (list_code IN ('cancel_reason', 'close_reason', 'reject_reason', 'case_kind',
  'case_outcome', 'contact_channel', 'bank', 'handover_doc', 'tour_category', 'faq_group', 'sponsor_category'));
COMMENT ON COLUMN catalog.choices.list_code IS 'รายการ · ค่า: cancel_reason เหตุผลยกเลิกการจอง, close_reason เหตุผลปิดร้าน, reject_reason เหตุผลไม่อนุมัติใบสมัคร, case_kind ประเภทเรื่องร้องเรียน, case_outcome ผลสรุปเรื่องร้องเรียน, contact_channel ช่องทางติดต่อร้าน, bank ธนาคาร, handover_doc เอกสารที่ตรวจตอนส่งมอบรถ, tour_category หมวดทริป, faq_group หมวดคำถามที่พบบ่อย, sponsor_category หมวดสิทธิพิเศษ';

INSERT INTO catalog.choices (list_code, code, name_th, name_en, name_zh, is_system, sort_order) VALUES
  -- หมวดคำถามที่พบบ่อย (เดิมหัวข้อใน help.js)
  ('faq_group', 'booking', 'การจอง', 'Booking', '预订', false, 1),
  ('faq_group', 'payment', 'การชำระเงินและการยกเลิก', 'Payment and cancellation', '付款与取消', false, 2),
  ('faq_group', 'pickup', 'วันรับรถ', 'Pick-up day', '取车当天', false, 3),
  ('faq_group', 'shop', 'สำหรับร้านเช่า', 'For rental shops', '租车店', false, 4),
  -- หมวดสิทธิพิเศษ (เดิม CATS ใน src/data/sponsors.js) · ไอคอนอยู่ในโค้ด หมวดที่เพิ่มทีหลังใช้ไอคอนดาว
  ('sponsor_category', 'safety', 'ความปลอดภัย', 'Safety', '安全', false, 1),
  ('sponsor_category', 'net', 'เน็ตและแผนที่', 'Internet and maps', '网络与地图', false, 2),
  ('sponsor_category', 'fuel', 'น้ำมัน', 'Fuel', '加油', false, 3),
  ('sponsor_category', 'stop', 'ที่พักและจุดแวะ', 'Places to stay and stop', '住宿与歇脚', false, 4);

/* ---------- คำถามที่พบบ่อย ---------- */
CREATE TABLE content.faqs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  code text NOT NULL CONSTRAINT faqs_code_check CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  group_code text NOT NULL,
  question_th text NOT NULL CONSTRAINT faqs_question_th_check CHECK (length(btrim(question_th)) BETWEEN 3 AND 200),
  question_en text CONSTRAINT faqs_question_en_check CHECK (length(btrim(question_en)) BETWEEN 3 AND 200),
  question_zh text CONSTRAINT faqs_question_zh_check CHECK (length(btrim(question_zh)) BETWEEN 1 AND 200),
  answer_th text NOT NULL CONSTRAINT faqs_answer_th_check CHECK (length(btrim(answer_th)) BETWEEN 3 AND 2000),
  answer_en text CONSTRAINT faqs_answer_en_check CHECK (length(btrim(answer_en)) BETWEEN 3 AND 2000),
  answer_zh text CONSTRAINT faqs_answer_zh_check CHECK (length(btrim(answer_zh)) BETWEEN 1 AND 2000),
  shows_when text CONSTRAINT faqs_shows_when_check CHECK (shows_when IN ('payments_on', 'payments_off')),
  status text NOT NULL DEFAULT 'draft' CONSTRAINT faqs_status_check CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0 CONSTRAINT faqs_sort_order_check CHECK (sort_order BETWEEN 0 AND 9999),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT faqs_code_key UNIQUE (code),
  CONSTRAINT faqs_en_pair_check CHECK ((question_en IS NULL) = (answer_en IS NULL)),
  CONSTRAINT faqs_zh_pair_check CHECK ((question_zh IS NULL) = (answer_zh IS NULL)),
  CONSTRAINT faqs_published_at_check CHECK (status <> 'published' OR published_at IS NOT NULL)
);
COMMENT ON TABLE content.faqs IS 'คำถามที่พบบ่อยในหน้าช่วยเหลือ ทีมงานแก้ในหลังบ้าน › คำถามที่พบบ่อย · ร่างไม่ขึ้นเว็บ · ภาษาที่ยังไม่มีใช้ภาษาไทย (จีนใช้อังกฤษก่อน)';
COMMENT ON COLUMN content.faqs.code IS 'รหัสคงที่ ใช้ทำลิงก์ #/help?q=<code> (ท้ายเว็บ) · ตั้งตอนสร้าง เปลี่ยนไม่ได้';
COMMENT ON COLUMN content.faqs.group_code IS 'หมวด: รหัสใน catalog.choices รายการ faq_group';
COMMENT ON COLUMN content.faqs.answer_th IS 'คำตอบ · ใส่ลิงก์ได้แบบ [ข้อความ](partner:join) [ข้อความ](#/trips) [ข้อความ](https://…) · {คีย์ค่าตั้งค่า} แสดงเป็นค่าปัจจุบัน';
COMMENT ON COLUMN content.faqs.shows_when IS 'แสดงเฉพาะเมื่อ · payments_on เปิดจ่ายเงินออนไลน์, payments_off ยังไม่เปิด · Null = แสดงเสมอ';
COMMENT ON COLUMN content.faqs.status IS 'สถานะ · draft ร่าง (ไม่ขึ้นเว็บ), published เผยแพร่';
COMMENT ON COLUMN content.faqs.sort_order IS 'ลำดับในหมวด (น้อยขึ้นก่อน)';
CREATE TRIGGER faqs_touch BEFORE UPDATE ON content.faqs FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER faqs_group_code_choice BEFORE INSERT OR UPDATE OF group_code ON content.faqs FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('faq_group', 'group_code');
CREATE INDEX faqs_group_code_sort_order_idx ON content.faqs (group_code, sort_order);
GRANT SELECT ON content.faqs TO chounngang_app, chounngang_worker;
GRANT SELECT, INSERT, UPDATE ON content.faqs TO chounngang_admin;

/* the questions help.js had, as they read today (the English from src/i18n/en.js) */
INSERT INTO content.faqs (code, group_code, question_th, question_en, answer_th, answer_en, shows_when, status, published_at, sort_order) VALUES
  ('guaranteed', 'booking', 'จองแล้วได้รถแน่นอนไหม', 'Is my bike guaranteed once I book?',
   'ได้ ทุกการจองยืนยันทันทีจากจำนวนรถว่างของร้าน คุณจะได้หมายเลขการจองและรหัส PIN ไว้แจ้งร้านตอนรับรถ',
   'Yes. Every booking is confirmed instantly from the shop''s live availability. You get a booking number and a PIN to give the shop at pick-up.', NULL, 'published', now(), 1),
  ('price_includes', 'booking', 'ราคาที่เห็นรวมอะไรบ้าง', 'What''s included in the price?',
   'รวมค่าเช่า หมวกกันน็อก 1 ใบ ประกัน พ.ร.บ. ภาษี และค่าธรรมเนียมทั้งหมด ไม่มีค่าธรรมเนียมการจอง เงินมัดจำจ่ายที่ร้านและได้คืนเมื่อคืนรถ',
   'Includes the rental, one helmet, compulsory insurance, taxes and all fees. No booking fee. The deposit is paid at the shop and refunded when you return the bike.', NULL, 'published', now(), 2),
  ('rental_days', 'booking', 'วันเช่านับอย่างไร', 'How are rental days counted?',
   'นับเป็นรอบ 24 ชั่วโมงจากเวลารับรถ เช่น รับ 10:00 น. คืน 10:00 น. อีก 3 วันถัดไป = 3 วัน หากคืนช้ากว่าเวลารับเกิน 1 ชั่วโมง นับเพิ่ม 1 วัน',
   'Days are counted in 24-hour blocks from pick-up. For example, pick up at 10:00 and return at 10:00 three days later = 3 days. Returning more than 1 hour after the pick-up time adds one day.', NULL, 'published', now(), 3),
  ('several_bikes', 'booking', 'เช่าหลายคันในการจองเดียวได้ไหม', 'Can I rent several bikes in one booking?',
   'ได้ เลือกจำนวนของแต่ละรุ่นและแพ็กเกจในรายการรถที่ว่างของร้าน แล้วจองรวมกันครั้งเดียว',
   'Yes. Choose the number of each model and plan in the shop''s list of available bikes, then book them together.', NULL, 'published', now(), 4),
  ('pay_online', 'payment', 'ต้องจ่ายเงินตอนจองไหม', 'Do I have to pay when I book?',
   'แพ็กเกจยืดหยุ่นไม่ต้องจ่ายล่วงหน้า จ่ายที่ร้านตอนรับรถ ส่วนแพ็กเกจราคาพิเศษ (ถูกกว่าตามที่ร้านตั้ง เห็นในหน้าร้าน) ต้องชำระตอนจองและไม่คืนเงิน',
   'The flexible package needs nothing up front: pay at the shop when you pick up. The special-price package (cheaper by what the shop sets, shown on its page) is paid when you book and is non-refundable', 'payments_on', 'published', now(), 1),
  ('pay_at_shop', 'payment', 'ต้องจ่ายเงินตอนจองไหม', 'Do I have to pay when I book?',
   'ไม่ต้อง ตอนนี้ทุกการจองจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง) การชำระเงินออนไลน์จะเปิดเร็วๆ นี้',
   'No. For now every booking is paid at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop). Online payment is coming soon.', 'payments_off', 'published', now(), 2),
  ('cancel_free', 'payment', 'ยกเลิกฟรีถึงเมื่อไร', 'Until when can I cancel for free?',
   'แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถตามที่แต่ละร้านตั้ง เวลาที่แน่นอนและค่าธรรมเนียมหลังจากนั้นแสดงใต้แพ็กเกจในหน้าร้านและในใบยืนยัน',
   'The flexible package cancels free up to a time each shop sets before pick-up. The exact time, and the fee after it, show under the package on the shop page and in your confirmation', NULL, 'published', now(), 3),
  ('change_dates', 'payment', 'เปลี่ยนวันได้ไหม', 'Can I change dates?',
   'ได้ ในหน้าการจองของฉัน เลือก "เปลี่ยนวันที่" ระบบจะตรวจรถว่างและคำนวณราคาใหม่ให้ก่อนยืนยัน',
   'Yes. In My bookings, choose "Change dates". We check availability and work out the new price before you confirm.', NULL, 'published', now(), 4),
  ('documents', 'pickup', 'ต้องใช้เอกสารอะไร', 'What documents do I need?',
   'บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A รถเกิน 400 cc ต้องมีใบขับขี่ที่ตรงกับขนาดรถ',
   'ID card or passport and an original motorcycle licence. Visitors from abroad need an International Driving Permit (IDP) with category A. Bikes over 400 cc need a licence class that covers them.', NULL, 'published', now(), 1),
  ('passport', 'pickup', 'ร้านยึดพาสปอร์ตไหม', 'Do shops keep my passport?',
   'ร้านที่มีป้าย "ไม่ยึดพาสปอร์ต" ใช้สำเนาและเงินมัดจำแทน กรองร้านแบบนี้ได้ในหน้าผลการค้นหา',
   'Shops marked "No passport held" take a copy and a deposit instead. You can filter for them in the search results.', NULL, 'published', now(), 2),
  ('breakdown', 'pickup', 'ถ้ารถมีปัญหาระหว่างทาง', 'If the bike has a problem on the road',
   'โทรหาร้านจากเบอร์ในใบยืนยัน ร้านที่มีบริการช่วยเหลือฉุกเฉิน 24 ชม. จะส่งช่างหรือเปลี่ยนรถให้ หากติดต่อร้านไม่ได้ ทีมงานของเราช่วยประสานให้',
   'Call the shop on the number in your confirmation. Shops with 24-hour roadside assistance will send a mechanic or swap the bike. If you can''t reach the shop, our team will help.', NULL, 'published', now(), 3),
  ('shop_fee', 'shop', 'ลงทะเบียนร้านมีค่าใช้จ่ายไหม', 'Does it cost anything to list a shop?',
   'ไม่มีค่าแรกเข้าและค่ารายเดือน ค่าธรรมเนียมและเงื่อนไขทั้งหมดอยู่ในหน้าลงทะเบียนร้านเช่า [ไปหน้าลงทะเบียนร้านเช่า](partner:join)',
   'No sign-up or monthly fees. All fees and terms are on the shop sign-up page. [Go to shop sign-up](partner:join)', NULL, 'published', now(), 1),
  ('walk_ins', 'shop', 'กันรถซ้อนกับลูกค้าหน้าร้านอย่างไร', 'How do you avoid double-booking with walk-in customers?',
   'ใช้ปฏิทินรถในเมนูจัดการร้าน ปรับจำนวนรถที่เปิดขายหรือปิดการขายรุ่นใดก็ได้ ผลการค้นหาของลูกค้าเปลี่ยนตามทันที',
   'Use the bike calendar in the shop menu to change how many bikes are on sale or close any model. Customers'' search results update immediately.', NULL, 'published', now(), 2);

/* ---------- ผู้สนับสนุน ---------- */
CREATE TABLE ads.sponsors (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  code text NOT NULL CONSTRAINT sponsors_code_check CHECK (code ~ '^[a-z][a-z0-9-]{1,39}$'),
  name text NOT NULL CONSTRAINT sponsors_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  tier text NOT NULL CONSTRAINT sponsors_tier_check CHECK (tier IN ('main', 'gold', 'partner')),
  category_code text NOT NULL,
  icon text NOT NULL DEFAULT 'sparkle' CONSTRAINT sponsors_icon_check CHECK (icon ~ '^[a-z0-9-]{1,40}$'),
  color text NOT NULL CONSTRAINT sponsors_color_check CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  tagline_th text NOT NULL CONSTRAINT sponsors_tagline_th_check CHECK (length(btrim(tagline_th)) BETWEEN 1 AND 80),
  tagline_en text CONSTRAINT sponsors_tagline_en_check CHECK (length(btrim(tagline_en)) BETWEEN 1 AND 80),
  offer_th text NOT NULL CONSTRAINT sponsors_offer_th_check CHECK (length(btrim(offer_th)) BETWEEN 3 AND 200),
  offer_en text CONSTRAINT sponsors_offer_en_check CHECK (length(btrim(offer_en)) BETWEEN 3 AND 200),
  promo_code text CONSTRAINT sponsors_promo_code_check CHECK (promo_code ~ '^[A-Za-z0-9_-]{2,30}$'),
  cta_th text NOT NULL CONSTRAINT sponsors_cta_th_check CHECK (length(btrim(cta_th)) BETWEEN 1 AND 40),
  cta_en text CONSTRAINT sponsors_cta_en_check CHECK (length(btrim(cta_en)) BETWEEN 1 AND 40),
  url text CONSTRAINT sponsors_url_check CHECK (url ~ '^https://[^\s]+$' AND length(url) <= 500),
  ad_title_th text CONSTRAINT sponsors_ad_title_th_check CHECK (length(btrim(ad_title_th)) BETWEEN 3 AND 80),
  ad_title_en text CONSTRAINT sponsors_ad_title_en_check CHECK (length(btrim(ad_title_en)) BETWEEN 3 AND 80),
  ad_text_th text CONSTRAINT sponsors_ad_text_th_check CHECK (length(btrim(ad_text_th)) BETWEEN 3 AND 160),
  ad_text_en text CONSTRAINT sponsors_ad_text_en_check CHECK (length(btrim(ad_text_en)) BETWEEN 3 AND 160),
  placements text[] NOT NULL DEFAULT '{}' CONSTRAINT sponsors_placements_check CHECK (placements <@ ARRAY['feed', 'detail', 'saved']::text[]),
  city_id uuid REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  starts_on date NOT NULL DEFAULT current_date,
  ends_on date,
  paused_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0 CONSTRAINT sponsors_sort_order_check CHECK (sort_order BETWEEN 0 AND 9999),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT sponsors_code_key UNIQUE (code),
  CONSTRAINT sponsors_period_check CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT sponsors_ad_pair_check CHECK ((ad_title_th IS NULL) = (ad_text_th IS NULL)),
  CONSTRAINT sponsors_ad_placements_check CHECK (cardinality(placements) = 0 OR ad_title_th IS NOT NULL)
);
COMMENT ON TABLE ads.sponsors IS 'แบรนด์ที่จ่ายเพื่อแสดงในเว็บลูกค้า (แถบผู้สนับสนุน หน้าสิทธิพิเศษ และการ์ดโฆษณาในผลค้นหา) · แสดงเมื่อเปิดสวิตช์ site.sponsors อยู่ในช่วงสัญญา และไม่ได้พัก';
COMMENT ON COLUMN ads.sponsors.code IS 'ส่วนของลิงก์ #/sponsors/<code> · ตั้งตอนสร้าง เปลี่ยนไม่ได้';
COMMENT ON COLUMN ads.sponsors.tier IS 'ระดับ · main ผู้สนับสนุนหลัก (การ์ดใหญ่ ป้ายแนะนำ), gold ผู้สนับสนุน, partner พาร์ทเนอร์';
COMMENT ON COLUMN ads.sponsors.category_code IS 'หมวดในหน้าสิทธิพิเศษ: รหัสใน catalog.choices รายการ sponsor_category';
COMMENT ON COLUMN ads.sponsors.icon IS 'ไอคอนในโลโก้ (ชื่อไอคอนของ @gecko-ui-kit/icons)';
COMMENT ON COLUMN ads.sponsors.color IS 'สีแบรนด์ #RRGGBB ใช้กับโลโก้และภาพโฆษณาที่สร้างจากสี';
COMMENT ON COLUMN ads.sponsors.promo_code IS 'โค้ดส่วนลดที่ลูกค้าคัดลอก · Null = ไม่มีโค้ด';
COMMENT ON COLUMN ads.sponsors.url IS 'ลิงก์ไปเว็บแบรนด์ (https เท่านั้น) · Null = ไม่มีลิงก์ออก';
COMMENT ON COLUMN ads.sponsors.placements IS 'ที่ที่การ์ดโฆษณาแสดง · feed ผลค้นหา, detail หน้าร้าน, saved หน้าที่บันทึก · ว่าง = ไม่มีการ์ดโฆษณา (แสดงแค่แถบและหน้าสิทธิพิเศษ)';
COMMENT ON COLUMN ads.sponsors.city_id IS 'แสดงเฉพาะเมืองนี้ · Null = ทุกเมือง';
COMMENT ON COLUMN ads.sponsors.ends_on IS 'วันสุดท้ายของสัญญา · Null = ไม่มีวันหมด';
COMMENT ON COLUMN ads.sponsors.paused_at IS 'พักการแสดงเมื่อ · Null = ไม่ได้พัก';
CREATE TRIGGER sponsors_touch BEFORE UPDATE ON ads.sponsors FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
CREATE TRIGGER sponsors_category_code_choice BEFORE INSERT OR UPDATE OF category_code ON ads.sponsors FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('sponsor_category', 'category_code');
CREATE INDEX sponsors_city_id_idx ON ads.sponsors (city_id);
GRANT USAGE ON SCHEMA ads TO chounngang_admin;   -- the back office reads the ad tables (it bypasses RLS) and writes sponsors
GRANT SELECT ON ads.sponsors TO chounngang_app, chounngang_worker;
GRANT SELECT, INSERT, UPDATE ON ads.sponsors TO chounngang_admin;

CREATE TABLE ads.sponsor_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sponsor_id uuid NOT NULL REFERENCES ads.sponsors (id) ON DELETE RESTRICT,
  kind text NOT NULL CONSTRAINT sponsor_events_kind_check CHECK (kind IN ('view', 'click')),
  placement text NOT NULL CONSTRAINT sponsor_events_placement_check CHECK (placement IN ('bar', 'page', 'feed', 'detail', 'saved')),
  city_id uuid REFERENCES catalog.cities (id) ON DELETE RESTRICT,
  session_hash text NOT NULL CONSTRAINT sponsor_events_session_hash_len_check CHECK (length(session_hash) <= 64),
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ads.sponsor_events IS 'การแสดงและการคลิกของผู้สนับสนุน ไม่เก็บข้อมูลส่วนตัว (session เก็บเป็น hash) · ใช้นับสถิติในหลังบ้าน › ผู้สนับสนุน';
COMMENT ON COLUMN ads.sponsor_events.placement IS 'ที่ที่เห็น · bar แถบบนสุด, page หน้าสิทธิพิเศษ, feed ผลค้นหา, detail หน้าร้าน, saved หน้าที่บันทึก';
CREATE INDEX sponsor_events_sponsor_id_created_at_idx ON ads.sponsor_events (sponsor_id, created_at);
CREATE INDEX sponsor_events_city_id_idx ON ads.sponsor_events (city_id);
GRANT SELECT ON ads.sponsor_events TO chounngang_admin;

/* a sponsor seen or clicked, from anyone (no sign-in): only a live one, a view once an hour and a click once a day per tab,
   sponsor and place (the same rule as ads.record_event). The site writes only through this, never the table */
CREATE FUNCTION ads.record_sponsor_event(p_sponsor text, p_kind text, p_placement text, p_city text, p_session text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS
$$
DECLARE
  v_sponsor uuid; v_city uuid;
BEGIN
  IF p_kind NOT IN ('view', 'click') OR p_placement NOT IN ('bar', 'page', 'feed', 'detail', 'saved') THEN RETURN false; END IF;
  SELECT s.id INTO v_sponsor FROM ads.sponsors s
  WHERE s.code = p_sponsor AND s.archived_at IS NULL AND s.paused_at IS NULL
    AND s.starts_on <= (now() AT TIME ZONE 'Asia/Bangkok')::date AND (s.ends_on IS NULL OR s.ends_on >= (now() AT TIME ZONE 'Asia/Bangkok')::date);
  IF v_sponsor IS NULL THEN RETURN false; END IF;
  IF p_city IS NOT NULL THEN SELECT c.id INTO v_city FROM catalog.cities c WHERE c.code = p_city; END IF;
  IF EXISTS (SELECT 1 FROM ads.sponsor_events e WHERE e.sponsor_id = v_sponsor AND e.kind = p_kind AND e.placement = p_placement
             AND e.session_hash = p_session AND e.created_at > now() - CASE p_kind WHEN 'view' THEN interval '1 hour' ELSE interval '1 day' END) THEN
    RETURN false;
  END IF;
  INSERT INTO ads.sponsor_events (sponsor_id, kind, placement, city_id, session_hash, created_by) VALUES (v_sponsor, p_kind, p_placement, v_city, p_session, NULL);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ads.record_sponsor_event(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ads.record_sponsor_event(text, text, text, text, text) TO chounngang_app;
COMMENT ON FUNCTION ads.record_sponsor_event(text, text, text, text, text) IS 'บันทึกการแสดง/คลิกของผู้สนับสนุนที่กำลังแสดงอยู่ · การแสดงนับชั่วโมงละครั้ง การคลิกวันละครั้ง ต่อแท็บ ผู้สนับสนุน และตำแหน่ง';

/* ---------- คู่มือจุดหมาย: the back office writes, checks and publishes (the table is from 0000) ---------- */
GRANT SELECT, INSERT, UPDATE ON content.area_contents TO chounngang_admin;

/* ---------- โฆษณาของร้าน: the back office reads ---------- */
GRANT SELECT ON ads.shop_promotions, ads.ad_events TO chounngang_admin;

COMMIT;
