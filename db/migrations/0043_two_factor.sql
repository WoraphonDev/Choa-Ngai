-- 0043 ยืนยัน 2 ขั้นตอน (แอป Authenticator) และการเข้าหลังบ้านด้วย Google หรือรหัส + แอป (server/better-auth.js)
-- ทุกคนเปิดเองได้ที่หน้าความปลอดภัย: เปิดแล้ว เข้าด้วยรหัสทางอีเมลหรือ SMS ต้องใส่เลข 6 หลักจากแอป (หรือรหัสสำรอง) ต่อ
-- ตารางของ plugin two-factor ของ Better Auth (สร้างด้วย scripts/db/better-auth-sql.mjs) · ชื่อคอลัมน์แบบ Better Auth
-- (camelCase) เหมือนตารางอื่นใน schema auth ไม่ใช่ตามกติกาใน Data Dictionary
-- auth.session."signInMethod" มีค่าใหม่: totp (รหัสแล้วตามด้วยแอปหรือรหัสสำรอง), google, line (แทน social เดิม)
-- หลังบ้านรับ passkey, google, totp (server/admin/session.js)

SET search_path TO auth;

alter table "user" add column "twoFactorEnabled" boolean default false;

create table "twoFactor" ("id" text not null primary key, "secret" text not null, "backupCodes" text not null, "userId" text not null references "user" ("id") on delete cascade, "verified" boolean, "failedVerificationCount" integer, "lockedUntil" timestamptz);

create index "twoFactor_secret_idx" on "twoFactor" ("secret");

create index "twoFactor_userId_idx" on "twoFactor" ("userId");

RESET search_path;

COMMENT ON COLUMN auth."user"."twoFactorEnabled" IS 'เปิดยืนยัน 2 ขั้นตอนแล้ว (ใส่เลขจากแอปถูกครั้งแรก)';
COMMENT ON TABLE auth."twoFactor" IS 'รหัสลับของแอป Authenticator และรหัสสำรอง (เข้ารหัสด้วย BETTER_AUTH_SECRET) หนึ่งแถวต่อผู้ใช้';
COMMENT ON COLUMN auth."twoFactor".verified IS 'false = เริ่มตั้งแต่ยังไม่ได้ใส่เลขจากแอป ยังไม่ใช้ตอนเข้าสู่ระบบ';
COMMENT ON COLUMN auth."twoFactor"."failedVerificationCount" IS 'ใส่เลขผิดติดกันกี่ครั้ง (ล็อกชั่วคราวเมื่อผิดมาก)';
COMMENT ON COLUMN auth."twoFactor"."lockedUntil" IS 'ล็อกการใส่เลขถึงเวลานี้';
COMMENT ON COLUMN auth.session."signInMethod" IS 'passkey, email, phone, totp (รหัสแล้วตามด้วยแอป), google, line, dev · หลังบ้านรับเฉพาะ passkey, google, totp (ยกเว้นเครื่องทดลอง)';

GRANT SELECT, INSERT, UPDATE, DELETE ON auth."twoFactor" TO chounngang_worker;
-- หน้าทีมงานในหลังบ้านแสดงว่าใครเปิดยืนยัน 2 ขั้นตอนแล้ว
GRANT SELECT (id, "twoFactorEnabled") ON auth."user" TO chounngang_admin;
