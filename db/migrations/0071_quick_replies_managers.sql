-- 0071 คำตอบสำเร็จรูปและข้อความตอบลูกค้าอัตโนมัติ: สร้าง แก้ ลบ ได้เฉพาะเจ้าของร้านและผู้จัดการ (QA LM1)
--   เดิมพนักงานทุกคนเขียนได้ ข้อความอัตโนมัติไปถึงลูกค้าทุกคนในนามร้าน จึงใส่ลิงก์หลอกให้โอนมัดจำได้
--   พนักงานยังอ่านและหยิบไปใช้ตอบลูกค้าได้เหมือนเดิม (API เช็กซ้ำที่ server/routes/partner-rules.js)

BEGIN;

DROP POLICY "quick_replies_shop_member" ON "msg"."quick_replies";
CREATE POLICY "quick_replies_shop_member_read" ON "msg"."quick_replies" FOR SELECT TO chounngang_app
  USING (shop_id = app.shop_id() AND app.is_member());
CREATE POLICY "quick_replies_manager_insert" ON "msg"."quick_replies" FOR INSERT TO chounngang_app
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));
CREATE POLICY "quick_replies_manager_update" ON "msg"."quick_replies" FOR UPDATE TO chounngang_app
  USING (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'))
  WITH CHECK (shop_id = app.shop_id() AND app.shop_role() IN ('owner', 'manager'));

COMMIT;
