-- 0091 เครื่องที่เคยล็อกอินเว็บร้าน (KickRent ข้อ 3.13 หัวข้อ 3 · server/lib/shop-devices.js)
-- ล็อกอินสำเร็จจากเครื่องที่บัญชีนั้นไม่เคยใช้ = อีเมลถึงเจ้าของร้านทุกคนของร้านที่คนนั้นอยู่
-- รู้จักเครื่องจากค่าสุ่มใน cookie ของเว็บร้านเท่านั้น เก็บที่นี่เป็น SHA-256 ไม่เก็บชนิดเครื่อง เบราว์เซอร์ หรือ IP
-- ชื่อคอลัมน์เป็นแบบของตารางอื่นใน schema auth (camelCase)
CREATE TABLE auth."shopDevice" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "userId" text NOT NULL REFERENCES auth."user" ("id") ON DELETE CASCADE,
  "tokenHash" text CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  "sessionId" text UNIQUE REFERENCES auth.session ("id") ON DELETE CASCADE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "lastSignInAt" timestamptz,
  UNIQUE ("userId", "tokenHash"),
  CONSTRAINT "shopDevice_known_or_waiting" CHECK (("tokenHash" IS NULL) <> ("sessionId" IS NULL))
);
CREATE INDEX "shopDevice_tokenHash_idx" ON auth."shopDevice" ("tokenHash");
COMMENT ON TABLE auth."shopDevice" IS 'เครื่อง (เบราว์เซอร์) ที่แต่ละบัญชีเคยล็อกอินเว็บร้านสำเร็จ (0091) · ลบ cookie แล้วนับเป็นเครื่องใหม่';
COMMENT ON COLUMN auth."shopDevice"."tokenHash" IS 'SHA-256 ของค่าสุ่มใน cookie ของเว็บร้าน · Null = เครื่องที่ล็อกอินค้างอยู่ตอนเปิดใช้ ยังไม่ได้รับ cookie';
COMMENT ON COLUMN auth."shopDevice"."sessionId" IS 'การล็อกอินที่ค้างอยู่ตอนเปิดใช้ (0091) · ครั้งถัดไปที่เปิดเว็บร้านจะได้ cookie โดยไม่ส่งอีเมล แล้วช่องนี้เป็น Null · การล็อกอินนั้นจบก่อน = แถวหายไปด้วย';
COMMENT ON COLUMN auth."shopDevice"."lastSignInAt" IS 'ล็อกอินครั้งล่าสุดจากเครื่องนี้';
GRANT SELECT, INSERT, UPDATE, DELETE ON auth."shopDevice" TO chounngang_worker;

-- เครื่องที่ล็อกอินเว็บร้านค้างอยู่ตอนนี้ถือว่ารู้จักแล้ว
INSERT INTO auth."shopDevice" ("userId", "sessionId", "createdAt")
SELECT "userId", "id", "createdAt" FROM auth.session
 WHERE "signInApp" = 'partner' AND "signInMethod" IN ('passkey', 'totp') AND "expiresAt" > now();

-- ทีมงานล้างวิธีเข้าเว็บร้าน (0084): ลืมเครื่องทั้งหมดด้วย เพราะอาจมีเครื่องของคนที่แย่งบัญชีไป · ที่เหลือเหมือน 0084
CREATE OR REPLACE FUNCTION auth.reset_shop_sign_in(p_user uuid) RETURNS TABLE (passkeys integer, app boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM auth."user" WHERE id = p_user::text FOR UPDATE;
  SELECT count(*)::int INTO passkeys FROM auth."shopPasskey" WHERE "userId" = p_user::text;
  SELECT coalesce(bool_or(verified), false) INTO app FROM auth."shopTwoFactor" WHERE "userId" = p_user::text;
  DELETE FROM auth."shopPasskey" WHERE "userId" = p_user::text;
  DELETE FROM auth."shopTwoFactor" WHERE "userId" = p_user::text;
  DELETE FROM auth."shopDevice" WHERE "userId" = p_user::text;
  DELETE FROM auth.session WHERE "userId" = p_user::text AND "signInApp" = 'partner';
  UPDATE auth."user" SET "shopTwoFactorEnabled" = false, "updatedAt" = now() WHERE id = p_user::text;
  RETURN NEXT;
END $$;
