-- 0064 กฎและแพ็กเกจของร้าน (docs/DATA-SOURCE-AUDIT.md ข้อ 2.4 เฟส 4, mockup B ใน output/design/shop-rules):
--   shop.shop_rules (ใหม่) ร้านละ 1 แถว: น้ำมัน ระยะทาง อายุขั้นต่ำ ค่าคืนช้า วิธีรับเงิน ภาษาที่พูด
--     แทนข้อความที่เขียนตายทุกร้านใน src/apps/customer/pages/shop.js (D19) · ร้านที่ยังไม่มีแถวใช้ค่าเริ่มต้นของคอลัมน์
--     แถวของร้านเดิมสร้างจากสิ่งที่หน้าร้านแสดงอยู่วันนี้ ลูกค้าจึงเห็นเหมือนเดิมจนกว่าร้านจะแก้
--   shop.rate_plans (มีแล้ว) ร้านเปิด/ปิด "ยืดหยุ่น + ประกัน" และ "ไม่คืนเงิน" และตั้งส่วนลดแพ็กเกจไม่คืนเงินเองได้ (D14)
--   msg.quick_replies (มีแล้ว 0000 ยังไม่เคยใช้) คำตอบสำเร็จรูปในกล่องข้อความ แทนข้อความที่เขียนตายใน partner-more.js (D9)
--     ใส่ค่าจากข้อมูลร้านได้ เช่น {มัดจำ} · ร้านเดิมและร้านใหม่ได้ชุดเริ่มต้นจาก shop.seed_quick_replies()

BEGIN;

/* ---------- กฎของร้าน ---------- */
CREATE TABLE shop.shop_rules (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  fuel_policy text NOT NULL DEFAULT 'full' CONSTRAINT shop_rules_fuel_policy_check CHECK (fuel_policy IN ('full', 'same', 'none')),
  fuel_price_per_quarter bigint CONSTRAINT shop_rules_fuel_price_per_quarter_check CHECK (fuel_price_per_quarter BETWEEN 0 AND 100000),
  km_per_day smallint CONSTRAINT shop_rules_km_per_day_check CHECK (km_per_day BETWEEN 50 AND 2000),
  may_leave_province boolean NOT NULL DEFAULT true,
  min_age smallint NOT NULL DEFAULT 18 CONSTRAINT shop_rules_min_age_check CHECK (min_age BETWEEN 15 AND 30),
  min_age_big_bike smallint NOT NULL DEFAULT 21 CONSTRAINT shop_rules_min_age_big_bike_check CHECK (min_age_big_bike BETWEEN 15 AND 30),
  late_grace_minutes smallint NOT NULL DEFAULT 60 CONSTRAINT shop_rules_late_grace_minutes_check CHECK (late_grace_minutes BETWEEN 0 AND 240),
  late_fee_per_hour bigint CONSTRAINT shop_rules_late_fee_per_hour_check CHECK (late_fee_per_hour BETWEEN 0 AND 1000000),
  late_full_day_hours smallint CONSTRAINT shop_rules_late_full_day_hours_check CHECK (late_full_day_hours BETWEEN 1 AND 24),
  pay_methods text[] NOT NULL DEFAULT '{cash,transfer}'
    CONSTRAINT shop_rules_pay_methods_check CHECK (cardinality(pay_methods) >= 1 AND pay_methods <@ array['cash', 'transfer', 'card', 'wallet']::text[]),
  languages text[] NOT NULL DEFAULT '{th}'
    CONSTRAINT shop_rules_languages_check CHECK (cardinality(languages) >= 1 AND languages <@ array['th', 'en', 'zh', 'ja', 'ko', 'ru', 'fr', 'de']::text[]),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT shop_rules_shop_id_key UNIQUE (shop_id),
  CONSTRAINT shop_rules_age_order_check CHECK (min_age_big_bike >= min_age),
  CONSTRAINT shop_rules_late_day_check CHECK (late_full_day_hours IS NULL OR late_fee_per_hour IS NOT NULL)
);
COMMENT ON TABLE shop.shop_rules IS 'กฎของร้านที่ลูกค้าเห็นในหน้าร้าน (ก่อนเช่า) ร้านละ 1 แถว · ร้านแก้ใน กฎและแพ็กเกจของร้าน · ไม่มีแถว = ใช้ค่าเริ่มต้น';
COMMENT ON COLUMN shop.shop_rules.id IS 'Primary key · Default: uuidv7()';
COMMENT ON COLUMN shop.shop_rules.shop_id IS 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security (ร้านละ 1 แถว) → shop.shops.id';
COMMENT ON COLUMN shop.shop_rules.fuel_policy IS 'น้ำมัน · full รับเต็ม คืนเต็ม, same รับเท่าไรคืนเท่านั้น, none ไม่ต้องเติมคืน · Default: full';
COMMENT ON COLUMN shop.shop_rules.fuel_price_per_quarter IS 'ค่าน้ำมันที่ขาดต่อ 1/4 ถัง (สตางค์) ใช้คิดให้อัตโนมัติตอนรับรถคืน · Null = ไม่ตั้ง (ร้านใส่เองตอนรับคืน)';
COMMENT ON COLUMN shop.shop_rules.km_per_day IS 'ระยะทางสูงสุดต่อวัน (กม.) · Null = ไม่จำกัด';
COMMENT ON COLUMN shop.shop_rules.may_leave_province IS 'ขับออกนอกจังหวัดได้ (แจ้งร้านก่อน) · Default: true';
COMMENT ON COLUMN shop.shop_rules.min_age IS 'อายุผู้ขับขี่ขั้นต่ำ รถต่ำกว่า 300 cc · Default: 18';
COMMENT ON COLUMN shop.shop_rules.min_age_big_bike IS 'อายุผู้ขับขี่ขั้นต่ำ รถ 300 cc ขึ้นไป (ไม่น้อยกว่า min_age) · Default: 21';
COMMENT ON COLUMN shop.shop_rules.late_grace_minutes IS 'คืนรถช้าได้กี่นาทีโดยไม่คิดเงิน · Default: 60';
COMMENT ON COLUMN shop.shop_rules.late_fee_per_hour IS 'ค่าคืนช้าต่อชั่วโมงหลังหมดเวลาผ่อนผัน (สตางค์) · Null = คิดเพิ่ม 1 วันทันทีที่เกินเวลาผ่อนผัน';
COMMENT ON COLUMN shop.shop_rules.late_full_day_hours IS 'ช้าเกินกี่ชั่วโมงคิดเป็น 1 วันตามราคารถ (ใช้เมื่อมีค่าต่อชั่วโมง) · Null = คิดรายชั่วโมงตลอด';
COMMENT ON COLUMN shop.shop_rules.pay_methods IS 'วิธีรับเงินที่ร้าน · ค่า: cash เงินสด, transfer โอน/พร้อมเพย์, card บัตรเครดิต/เดบิต, wallet Alipay/WeChat Pay · card ตรงกับบริการ card ใน shop.shop_facilities (ตัวกรองค้นหา)';
COMMENT ON COLUMN shop.shop_rules.languages IS 'ภาษาที่พนักงานพูดได้ · ค่า: th, en, zh, ja, ko, ru, fr, de · en ตรงกับบริการ english ใน shop.shop_facilities (ตัวกรองค้นหา)';
COMMENT ON COLUMN shop.shop_rules.archived_at IS 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)';
COMMENT ON COLUMN shop.shop_rules.created_by IS 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby) · Default: app.user_id() → core.users.id';
COMMENT ON COLUMN shop.shop_rules.created_at IS 'วันเวลาที่สร้าง (แทน crtdte) · Default: now()';
COMMENT ON COLUMN shop.shop_rules.updated_by IS 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby) → core.users.id';
COMMENT ON COLUMN shop.shop_rules.updated_at IS 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)';
COMMENT ON COLUMN shop.shop_rules.row_version IS 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันการบันทึกทับกัน · Default: 1';
CREATE TRIGGER shop_rules_touch BEFORE UPDATE ON shop.shop_rules FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

ALTER TABLE shop.shop_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_rules_shop_member ON shop.shop_rules FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member())
  WITH CHECK (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY shop_rules_public_read ON shop.shop_rules FOR SELECT TO chounngang_app USING (archived_at IS NULL);
GRANT SELECT, INSERT, UPDATE ON shop.shop_rules TO chounngang_app;
GRANT SELECT ON shop.shop_rules TO chounngang_admin, chounngang_worker;

/* every shop as its page reads today: full tank, no distance limit, 18 / 21, cash and transfer (+ card, + English from its services) */
INSERT INTO shop.shop_rules (shop_id, pay_methods, languages, created_by)
SELECT s.id,
       CASE WHEN EXISTS (SELECT 1 FROM shop.shop_facilities sf JOIN catalog.facilities f ON f.id = sf.facility_id
                         WHERE sf.shop_id = s.id AND sf.archived_at IS NULL AND f.code = 'card')
            THEN '{cash,transfer,card}'::text[] ELSE '{cash,transfer}'::text[] END,
       CASE WHEN EXISTS (SELECT 1 FROM shop.shop_facilities sf JOIN catalog.facilities f ON f.id = sf.facility_id
                         WHERE sf.shop_id = s.id AND sf.archived_at IS NULL AND f.code = 'english')
            THEN '{th,en}'::text[] ELSE '{th}'::text[] END,
       NULL
FROM shop.shops s;

/* ---------- คำตอบสำเร็จรูป ---------- */
COMMENT ON COLUMN msg.quick_replies.body IS 'ข้อความที่ส่ง · ใส่ค่าจากข้อมูลร้านได้: {เวลาเปิด} {เวลาปิด} {มัดจำ} {ค่าส่งรถ} {แผนที่} (แสดงเป็นค่าปัจจุบันตอนกดใช้)';
ALTER TABLE msg.quick_replies ADD CONSTRAINT quick_replies_title_check CHECK (length(btrim(title)) >= 1);
ALTER TABLE msg.quick_replies ADD CONSTRAINT quick_replies_body_check CHECK (length(btrim(body)) >= 1);

/* the ready answers partner-more.js wrote for every shop, as rows the shop can change (delivery only where the shop delivers) */
CREATE FUNCTION shop.seed_quick_replies(p_shop uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO msg.quick_replies (shop_id, title, body, sort_order, created_by)
  SELECT p_shop, x.title, x.body, x.n, NULL
  FROM (VALUES (1, 'รับทราบ', 'รับทราบครับ เตรียมรถไว้ให้ตามที่แจ้งครับ'),
               (2, 'เวลาเปิด', 'ร้านเปิด {เวลาเปิด}–{เวลาปิด} น. ครับ'),
               (3, 'มัดจำ', 'มัดจำ {มัดจำ} ต่อคัน คืนเต็มจำนวนตอนคืนรถครับ'),
               (4, 'ส่งรถถึงที่พัก', 'ส่งรถถึงที่พักได้ครับ ค่าบริการ {ค่าส่งรถ} แจ้งชื่อที่พักและเวลาที่สะดวกได้เลยครับ'),
               (5, 'ที่ตั้งร้าน', 'ร้านอยู่ตามแผนที่นี้ครับ {แผนที่}'),
               (6, 'See you', 'Sure, no problem. See you at the shop!')) AS x(n, title, body)
  WHERE NOT EXISTS (SELECT 1 FROM msg.quick_replies q WHERE q.shop_id = p_shop)
    AND (x.n <> 4 OR EXISTS (SELECT 1 FROM shop.addons a WHERE a.shop_id = p_shop AND a.code = 'delivery' AND a.is_active AND a.archived_at IS NULL)
                  OR EXISTS (SELECT 1 FROM shop.shop_facilities sf JOIN catalog.facilities f ON f.id = sf.facility_id
                             WHERE sf.shop_id = p_shop AND sf.archived_at IS NULL AND f.code = 'delivery'));
$$;
COMMENT ON FUNCTION shop.seed_quick_replies(uuid) IS 'ใส่คำตอบสำเร็จรูปชุดเริ่มต้นให้ร้านที่ยังไม่มี (ร้านเดิมใน 0064 และร้านใหม่ตอนหลังบ้านสร้างร้าน)';
GRANT EXECUTE ON FUNCTION shop.seed_quick_replies(uuid) TO chounngang_admin;
GRANT SELECT, INSERT ON msg.quick_replies TO chounngang_admin;
GRANT SELECT ON shop.addons, shop.shop_facilities, catalog.facilities TO chounngang_admin;
SELECT count(shop.seed_quick_replies(id)) AS shops_seeded FROM shop.shops;

COMMIT;
