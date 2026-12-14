-- 0005 เข้าสู่ระบบด้วยเบอร์โทร (SMS OTP): คอลัมน์ของ plugin phone-number ของ Better Auth (สร้างด้วย scripts/db/better-auth-sql.mjs)
-- auth."user"."phoneNumber" รูปแบบ E.164 เท่ากับ core.users.phone · ผู้ใช้ที่มีแต่เบอร์ได้อีเมลแทน <ตัวเลข>@phone.invalid ในตารางนี้เท่านั้น (core.users.email เป็น null)

SET search_path TO auth;

alter table "user" add column "phoneNumber" text;

alter table "user" add column "phoneNumberVerified" boolean;

create unique index "user_phoneNumber_uidx" on "user" ("phoneNumber");

RESET search_path;
COMMENT ON COLUMN auth."user"."phoneNumber" IS 'เบอร์โทร E.164 ที่ยืนยันด้วย SMS แล้ว เท่ากับ core.users.phone';
