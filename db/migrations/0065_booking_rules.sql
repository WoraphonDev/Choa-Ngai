-- 0065 · กฎของร้านในการจอง และคำตอบสำเร็จรูปที่ส่งเอง (docs/DATA-SOURCE-AUDIT.md ข้อ 9, แบบ B ใน output/design/rules-everywhere/)
-- 1) booking.bookings.shop_rules: สำเนากฎของร้าน (shop.shop_rules) ณ วันจอง ร้านแก้กฎภายหลังไม่เปลี่ยนการจองเดิม
--    อีเมลยืนยันการจอง หน้าการจองของลูกค้า และค่าน้ำมัน/ค่าคืนช้าตอนรับรถคืน อ่านจากสำเนานี้
--    การจองก่อน migration นี้เป็น Null = ใช้กฎปัจจุบันของร้าน
-- 2) shop.rules_json(shop): กฎของร้านเป็น jsonb (ชื่อคีย์แบบเดียวกับ API) หรือค่าเริ่มต้นเมื่อร้านยังไม่ได้ตั้ง
-- 3) msg.quick_replies: คำตอบที่ส่งเอง (is_auto_reply) ต้องมีคำค้นอย่างน้อย 1 คำ ไม่เกิน 20 คำ

ALTER TABLE booking.bookings ADD COLUMN IF NOT EXISTS shop_rules jsonb
  CHECK (shop_rules IS NULL OR jsonb_typeof(shop_rules) = 'object');
COMMENT ON COLUMN booking.bookings.shop_rules IS 'สำเนากฎของร้าน ณ วันจอง (shop.rules_json) ใช้ในอีเมล หน้าการจอง และค่าน้ำมัน/ค่าคืนช้าตอนรับคืน · Null = จองก่อนมีสำเนา ใช้กฎปัจจุบันของร้าน';

CREATE OR REPLACE FUNCTION shop.rules_json(p_shop uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('fuelPolicy', r.fuel_policy, 'fuelPricePerQuarter', r.fuel_price_per_quarter, 'kmPerDay', r.km_per_day,
              'mayLeaveProvince', r.may_leave_province, 'minAge', r.min_age, 'minAgeBigBike', r.min_age_big_bike,
              'lateGraceMinutes', r.late_grace_minutes, 'lateFeePerHour', r.late_fee_per_hour, 'lateFullDayHours', r.late_full_day_hours,
              'payMethods', r.pay_methods, 'languages', r.languages)
       FROM shop.shop_rules r WHERE r.shop_id = p_shop AND r.archived_at IS NULL),
    jsonb_build_object('fuelPolicy', 'full', 'fuelPricePerQuarter', null, 'kmPerDay', null, 'mayLeaveProvince', true, 'minAge', 18, 'minAgeBigBike', 21,
      'lateGraceMinutes', 60, 'lateFeePerHour', null, 'lateFullDayHours', null, 'payMethods', jsonb_build_array('cash', 'transfer'), 'languages', jsonb_build_array('th')));
$$;
COMMENT ON FUNCTION shop.rules_json(uuid) IS 'กฎของร้านเป็น jsonb (คีย์เหมือน API: fuelPolicy, kmPerDay, … เงินเป็นสตางค์) หรือค่าเริ่มต้นเมื่อร้านยังไม่ได้ตั้ง';
GRANT EXECUTE ON FUNCTION shop.rules_json(uuid) TO chounngang_app, chounngang_admin, chounngang_worker;

ALTER TABLE msg.quick_replies
  ADD CONSTRAINT quick_replies_keywords_count CHECK (keywords IS NULL OR cardinality(keywords) <= 20),
  ADD CONSTRAINT quick_replies_auto_has_keywords CHECK (NOT is_auto_reply OR cardinality(keywords) >= 1);
COMMENT ON COLUMN msg.quick_replies.is_auto_reply IS 'ส่งให้ลูกค้าเองเมื่อร้านเปิดตอบอัตโนมัติและข้อความมีคำค้น (มาก่อนคำตอบจากข้อมูลร้าน ตรงหลายข้อส่งข้อบนสุด) · Default: false';
COMMENT ON COLUMN msg.quick_replies.keywords IS 'คำค้นที่ทำให้ส่งเอง ไม่สนตัวพิมพ์เล็กใหญ่ เช่น {ส่งรถ,deliver} · 1–20 คำเมื่อ is_auto_reply';

-- 4) คำตอบที่ส่งเองถูกอ่านตอนลูกค้าส่งข้อความ (server/routes/customer.js answerFor ทำงานในสิทธิ์ของลูกค้า): ข้อความเหล่านี้ส่งให้ลูกค้าอยู่แล้ว
CREATE POLICY quick_replies_auto_public_read ON msg.quick_replies FOR SELECT TO chounngang_app USING (is_auto_reply AND archived_at IS NULL);
