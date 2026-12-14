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
