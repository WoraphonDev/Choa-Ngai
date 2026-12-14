-- 0032 ราคา จำนวนรถ ปฏิทิน และบริการเสริม: แก้ได้เฉพาะเจ้าของหรือผู้จัดการ ในฐานข้อมูลด้วย ไม่ใช่แค่ใน API (0031)
-- เดิมใช้ policy เดียว FOR ALL ที่เช็กแค่ "เป็นสมาชิกร้าน" พนักงานที่เขียน SQL ได้ตรงจึงแก้ราคาได้
-- แยกเป็น อ่าน = สมาชิกทุกคน · เพิ่ม/แก้/ลบ = owner หรือ manager (app.shop_role(), 0030)
-- งานที่ไม่ผ่าน policy นี้: จองและคืนรถ (booking.take_inventory / release_inventory / change_dates เป็น SECURITY DEFINER)
-- และ PMS sync (chounngang_worker ข้าม RLS)

DROP POLICY fleet_lines_shop_member ON shop.fleet_lines;
CREATE POLICY fleet_lines_shop_read ON shop.fleet_lines FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY fleet_lines_shop_manager ON shop.fleet_lines FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'));

DROP POLICY inventory_days_shop_member ON shop.inventory_days;
CREATE POLICY inventory_days_shop_read ON shop.inventory_days FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY inventory_days_shop_manager ON shop.inventory_days FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'));

DROP POLICY addons_shop_member ON shop.addons;
CREATE POLICY addons_shop_read ON shop.addons FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY addons_shop_manager ON shop.addons FOR ALL TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.is_member() AND app.shop_role() IN ('owner', 'manager'));
