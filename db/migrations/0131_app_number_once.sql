-- 0131 เลขจากแอปยืนยัน 1 เลขใช้ได้ครั้งเดียวต่อบัญชี (server/lib/app-number.js) ทั้งเว็บลูกค้า หลังบ้าน และเว็บร้าน
-- จดช่วง 30 วินาทีล่าสุดที่ใช้แล้ว และรับเฉพาะช่วงที่ใหม่กว่า · ตั้งแอปใหม่ (รหัสลับเปลี่ยน) = เลขคนละชุด เริ่มนับใหม่
-- ชื่อคอลัมน์เป็นแบบของ Better Auth (camelCase) เหมือนคอลัมน์อื่นในตารางเดียวกัน
ALTER TABLE auth."twoFactor" ADD COLUMN "lastUsedStep" bigint;
ALTER TABLE auth."shopTwoFactor" ADD COLUMN "lastUsedStep" bigint;
COMMENT ON COLUMN auth."twoFactor"."lastUsedStep" IS 'ช่วง 30 วินาทีล่าสุด (นับจาก 1970) ที่ใช้เลขจากแอปแล้ว · รับเฉพาะช่วงที่ใหม่กว่า (0131)';
COMMENT ON COLUMN auth."shopTwoFactor"."lastUsedStep" IS 'ช่วง 30 วินาทีล่าสุด (นับจาก 1970) ที่ใช้เลขจากแอปแล้ว · รับเฉพาะช่วงที่ใหม่กว่า (0131)';
CREATE FUNCTION auth.new_app_secret() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW."lastUsedStep" IS NOT DISTINCT FROM OLD."lastUsedStep" THEN NEW."lastUsedStep" := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER two_factor_new_secret BEFORE UPDATE OF secret ON auth."twoFactor" FOR EACH ROW WHEN (OLD.secret IS DISTINCT FROM NEW.secret) EXECUTE FUNCTION auth.new_app_secret();
CREATE TRIGGER shop_two_factor_new_secret BEFORE UPDATE OF secret ON auth."shopTwoFactor" FOR EACH ROW WHEN (OLD.secret IS DISTINCT FROM NEW.secret) EXECUTE FUNCTION auth.new_app_secret();
