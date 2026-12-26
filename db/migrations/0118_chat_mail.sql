-- 0118 อีเมลถึงลูกค้าเมื่อร้านทักแชตแล้วยังไม่ได้อ่าน (server/lib/chat-mail.js)
--   ส่ง 1 ฉบับหลังข้อความแรกที่ยังไม่อ่าน 10 นาที แล้วไม่ส่งอีกจนกว่าลูกค้าจะเปิดอ่านแชตนั้น · ปิดได้ในบัญชี (core.users.email_messages)
--   นับเฉพาะข้อความที่เพิ่ม guest_unread_count คือที่คนในร้านส่ง ไม่ใช่คำตอบอัตโนมัติ · แชตที่ค้างอยู่ก่อนมีไฟล์นี้ไม่ส่งย้อนหลัง
BEGIN;

-- msg.threads ก่อน core.users เหมือนลำดับที่หน้าแชตใช้ ไฟล์นี้จึงรันขณะมีคนแชตอยู่ได้
ALTER TABLE msg.threads ADD COLUMN guest_mail_due timestamptz, ADD COLUMN guest_mailed_at timestamptz;
COMMENT ON COLUMN msg.threads.guest_mail_due IS 'เวลาที่จะส่งอีเมลบอกลูกค้าถ้ายังไม่อ่าน = ข้อความแรกที่ยังไม่อ่านจากคนในร้าน + 10 นาที (0118) · Null = ไม่มีอะไรรอส่ง';
COMMENT ON COLUMN msg.threads.guest_mailed_at IS 'ส่งอีเมลบอกลูกค้าแล้วเมื่อ (0118) · ไม่ส่งอีกจนกว่าลูกค้าจะเปิดอ่าน ซึ่งล้างช่องนี้';
CREATE INDEX threads_guest_mail_due_idx ON msg.threads (guest_mail_due) WHERE guest_mail_due IS NOT NULL;

ALTER TABLE core.users ADD COLUMN email_messages boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN core.users.email_messages IS 'รับอีเมลเมื่อร้านส่งข้อความในแชตแล้วยังไม่ได้อ่าน (0118) · ปิดได้ในบัญชี › อีเมลแจ้งเตือน · Default: true';

CREATE FUNCTION msg.mark_guest_mail() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.guest_unread_count = 0 THEN
    NEW.guest_mail_due := NULL; NEW.guest_mailed_at := NULL;
  ELSIF NEW.guest_unread_count > OLD.guest_unread_count AND NEW.guest_mail_due IS NULL AND NEW.guest_mailed_at IS NULL THEN
    NEW.guest_mail_due := now() + interval '10 minutes';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION msg.mark_guest_mail() IS 'ตั้งและล้างเวลาส่งอีเมลบอกลูกค้า เมื่อจำนวนข้อความที่ยังไม่อ่านเปลี่ยน (0118)';
REVOKE ALL ON FUNCTION msg.mark_guest_mail() FROM PUBLIC;
CREATE TRIGGER threads_guest_mail BEFORE UPDATE OF guest_unread_count ON msg.threads FOR EACH ROW EXECUTE FUNCTION msg.mark_guest_mail();

GRANT SELECT ON core.customer_blocks TO chounngang_worker;   -- ลูกค้าที่ถูกบล็อกไม่ได้อีเมลนี้

COMMIT;
