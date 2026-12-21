#!/bin/sh
# Makes someone a back-office admin (core.platform_staff, 0013/0041): the first one, before anyone can do it from
# หลังบ้าน › ทีมงาน. They must have signed up on the site first (an account with this email).
#   cd deploy && ./make-admin.sh you@your-domain.com
set -eu
email="${1:?usage: ./make-admin.sh <email of an account on the site>}"
docker compose exec -T db psql -U postgres -d chounngang -v ON_ERROR_STOP=1 -v email="$email" <<'SQL'
\set QUIET on
SELECT count(*) AS found FROM core.users WHERE email = :'email' AND archived_at IS NULL \gset
\if :found
  INSERT INTO core.platform_staff (user_id, role, note)
  SELECT id, 'admin', 'คนแรกของระบบ (deploy/make-admin.sh)' FROM core.users WHERE email = :'email' AND archived_at IS NULL
  ON CONFLICT (user_id) DO UPDATE SET role = 'admin', archived_at = NULL;
  \echo ทำเป็น admin แล้ว: เข้าหลังบ้านที่โดเมน admin. ด้วย passkey (เพิ่มได้ที่เว็บหลัก › บัญชีของฉัน › ความปลอดภัย)
\else
  \echo ไม่พบบัญชีอีเมลนี้ สมัครที่เว็บหลักก่อน แล้วรันอีกครั้ง
  DO $$ BEGIN RAISE EXCEPTION 'no account with that email'; END $$;
\endif
SQL
