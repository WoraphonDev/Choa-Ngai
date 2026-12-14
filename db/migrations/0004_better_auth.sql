-- 0004 Better Auth: ตารางของการเข้าสู่ระบบ (เขียนเอง แต่ส่วน CREATE TABLE สร้างด้วย scripts/db/better-auth-sql.mjs จากการตั้งค่าใน server/better-auth.js)
-- อยู่ใน schema auth · ชื่อคอลัมน์เป็นแบบของ Better Auth (camelCase) เพราะไลบรารีจัดการตารางเหล่านี้เอง ไม่ใช่ตามกติกาใน Data Dictionary
-- auth."user".id มีค่าเดียวกับ core.users.id (server/better-auth.js ผูกให้ตอนสร้างผู้ใช้)
-- แทน auth.sessions ของ 0002 ที่ใช้ชั่วคราว

DROP FUNCTION IF EXISTS auth.session_user(text);
DROP TABLE IF EXISTS auth.sessions;

SET search_path TO auth;

create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);

create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" boolean not null, "transports" text, "createdAt" timestamptz, "aaguid" text);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "passkey_userId_idx" on "passkey" ("userId");

create index "passkey_credentialID_idx" on "passkey" ("credentialID");

RESET search_path;
COMMENT ON TABLE auth."user" IS 'ผู้ใช้ของ Better Auth · id เท่ากับ core.users.id';
COMMENT ON TABLE auth.session IS 'session ที่เข้าสู่ระบบอยู่ (cookie chounngang.session_token หรือ Bearer)';
COMMENT ON TABLE auth.account IS 'บัญชีที่ผูกไว้ (Google, LINE, อีเมล)';
COMMENT ON TABLE auth.verification IS 'รหัสยืนยันที่ยังไม่หมดอายุ (เก็บแบบ hash)';
COMMENT ON TABLE auth.passkey IS 'passkey ของผู้ใช้';

-- Better Auth works before anyone is known, so it connects as the worker (BYPASSRLS); the API role never touches these
REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM chounngang_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO chounngang_worker;   -- sign-out and used codes are deleted
