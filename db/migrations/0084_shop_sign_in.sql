-- 0084 เว็บร้านรับเฉพาะการเข้าสู่ระบบแบบเข้ม (KickRent ข้อ 3.13 "บัญชีร้าน" · server/lib/shop-sign-in.js)
-- passkey ที่ตั้งบนเว็บร้าน หรือรหัสทางอีเมลคู่กับแอปยืนยัน (Google Authenticator) ของเว็บร้าน
-- เว็บร้านเก็บวิธีเข้าสู่ระบบในตารางของตัวเอง แยกจาก auth.passkey และ auth."twoFactor" ของเว็บลูกค้าและหลังบ้าน:
--   · passkey ตั้งที่เว็บไหนดูได้จากตารางที่อยู่ ตัวล็อกอินของเว็บลูกค้าไม่เคยเขียนหรืออ่านตารางของเว็บร้าน (และกลับกัน)
--     passkey เดิมทั้งหมดอยู่ใน auth.passkey จึงเป็นของเว็บลูกค้า
--   · ปิดหรือเปลี่ยนแอปยืนยันที่เว็บลูกค้า ไม่แตะของเว็บร้าน
-- "shopTwoFactorEnabled" = ตั้งวิธีเข้าเว็บร้านแล้ว (passkey หรือแอป): รหัสทางอีเมลอย่างเดียวเข้าเว็บร้านไม่ได้อีก
-- ตั้งแล้วไม่มีทางกลับเป็น false นอกจากทีมงานล้างให้ (auth.reset_shop_sign_in)
-- ชื่อคอลัมน์เป็นแบบของ Better Auth (camelCase) เหมือนตารางอื่นใน schema auth ไม่ใช่ตามกติกาใน Data Dictionary

ALTER TABLE auth."user" ADD COLUMN "shopTwoFactorEnabled" boolean DEFAULT false NOT NULL;

CREATE TABLE auth."shopPasskey" (
  "id" text PRIMARY KEY, "name" text, "publicKey" text NOT NULL,
  "userId" text NOT NULL REFERENCES auth."user" ("id") ON DELETE CASCADE,
  "credentialID" text NOT NULL, "counter" integer NOT NULL, "deviceType" text NOT NULL, "backedUp" boolean NOT NULL,
  "transports" text, "createdAt" timestamptz, "aaguid" text);
CREATE INDEX "shopPasskey_userId_idx" ON auth."shopPasskey" ("userId");
CREATE UNIQUE INDEX "shopPasskey_credentialID_key" ON auth."shopPasskey" ("credentialID");

CREATE TABLE auth."shopTwoFactor" (
  "id" text PRIMARY KEY, "secret" text NOT NULL, "backupCodes" text NOT NULL,
  "userId" text NOT NULL REFERENCES auth."user" ("id") ON DELETE CASCADE,
  "verified" boolean DEFAULT false NOT NULL, "failedVerificationCount" integer DEFAULT 0, "lockedUntil" timestamptz);
CREATE INDEX "shopTwoFactor_secret_idx" ON auth."shopTwoFactor" ("secret");
CREATE UNIQUE INDEX "shopTwoFactor_userId_key" ON auth."shopTwoFactor" ("userId");

COMMENT ON COLUMN auth."user"."shopTwoFactorEnabled" IS 'ตั้งวิธีเข้าเว็บร้านแล้ว (passkey หรือแอปยืนยัน) รหัสทางอีเมลอย่างเดียวเข้าเว็บร้านไม่ได้ · Default: false';
COMMENT ON TABLE auth.passkey IS 'passkey ของผู้ใช้ที่ตั้งบนเว็บลูกค้าหรือหลังบ้าน · ใช้เข้าเว็บร้านไม่ได้ (เว็บร้านดูที่ auth."shopPasskey")';
COMMENT ON TABLE auth."shopPasskey" IS 'passkey ที่ตั้งบนเว็บร้าน (PARTNER_URL) · ใช้เข้าเว็บลูกค้าหรือหลังบ้านไม่ได้';
COMMENT ON TABLE auth."shopTwoFactor" IS 'แอปยืนยันและรหัสสำรองของเว็บร้าน (เข้ารหัสด้วย BETTER_AUTH_SECRET) หนึ่งแถวต่อผู้ใช้ที่ตั้งวิธีเข้าเว็บร้านแล้ว';
COMMENT ON COLUMN auth."shopTwoFactor".verified IS 'true = ใช้แอปยืนยันได้ · false = มีแต่ passkey และรหัสสำรอง (secret เป็นค่าสุ่มที่ไม่มีใครรู้)';
COMMENT ON COLUMN auth."shopTwoFactor"."failedVerificationCount" IS 'ใส่เลขหรือรหัสสำรองผิดติดกันกี่ครั้ง (ครบ 10 ล็อก 15 นาที)';
COMMENT ON COLUMN auth."shopTwoFactor"."lockedUntil" IS 'ล็อกการใส่เลขและรหัสสำรองถึงเวลานี้';

GRANT SELECT, INSERT, UPDATE, DELETE ON auth."shopPasskey", auth."shopTwoFactor" TO chounngang_worker;
-- หลังบ้านเห็นแค่ว่าใครตั้งอะไรไว้ ไม่เห็นกุญแจ รหัสลับ หรือรหัสสำรอง
GRANT SELECT ("id", "userId") ON auth."shopPasskey" TO chounngang_admin;
GRANT SELECT ("userId", "verified") ON auth."shopTwoFactor" TO chounngang_admin;
GRANT SELECT ("shopTwoFactorEnabled") ON auth."user" TO chounngang_admin;

-- ทีมงานล้างวิธีเข้าเว็บร้านให้คนที่ไม่เหลือทั้งมือถือและรหัสสำรอง (server/admin/customers.js ตรวจสิทธิ์และลงประวัติ)
-- ออกจากเว็บร้านทุกเครื่องด้วย · หลังบ้านจึงไม่ต้องมีสิทธิ์ลบหรือแก้ตารางใน schema auth เอง
CREATE FUNCTION auth.reset_shop_sign_in(p_user uuid) RETURNS TABLE (passkeys integer, app boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM auth."user" WHERE id = p_user::text FOR UPDATE;
  SELECT count(*)::int INTO passkeys FROM auth."shopPasskey" WHERE "userId" = p_user::text;
  SELECT coalesce(bool_or(verified), false) INTO app FROM auth."shopTwoFactor" WHERE "userId" = p_user::text;
  DELETE FROM auth."shopPasskey" WHERE "userId" = p_user::text;
  DELETE FROM auth."shopTwoFactor" WHERE "userId" = p_user::text;
  DELETE FROM auth.session WHERE "userId" = p_user::text AND "signInApp" = 'partner';
  UPDATE auth."user" SET "shopTwoFactorEnabled" = false, "updatedAt" = now() WHERE id = p_user::text;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION auth.reset_shop_sign_in(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.reset_shop_sign_in(uuid) TO chounngang_admin;
COMMENT ON FUNCTION auth.reset_shop_sign_in(uuid) IS 'ล้าง passkey แอปยืนยัน และรหัสสำรองของเว็บร้านของผู้ใช้หนึ่งคน แล้วออกจากเว็บร้านทุกเครื่อง · คืนจำนวนที่ล้าง · เฉพาะหลังบ้าน';
