#!/bin/sh
# Makes someone a back-office admin and prints their setup code (0130): the first admin, before anyone can do it from
# หลังบ้าน › ทีมงาน, or an admin nobody else is left to help. They must have signed up on the site first (an account with this email).
#   cd deploy
#   ./make-admin.sh you@your-domain.com            the first admin, or a new code while they have not set up their sign-in yet
#   ./make-admin.sh --reset you@your-domain.com    an admin who can't get in any more: removes the passkeys and the app they had, signs them out everywhere
# The code is shown here once and works once, for 24 hours. Every admin gets an email that it was made; the code is not in it.
# Database: in the docker of deploy/ · DATABASE_OWNER_URL for another one (a test machine)
set -eu
usage='usage: ./make-admin.sh [--reset] <email of an account on the site>'
reset=off
[ "${1:-}" = --reset ] && { reset=on; shift; }
email="${1:?$usage}"
case "$email" in -*) echo "$usage" >&2; exit 2 ;; esac
[ $# -eq 1 ] || { echo "$usage" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
url="${ADMIN_URL:-$([ -f "$here/.env" ] && sed -n 's/^ADMIN_URL=//p' "$here/.env" | tail -1 || true)}"
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
run -X -q -v ON_ERROR_STOP=1 -v email="$email" -v reset="$reset" -v url="${url%/}" <<'SQL'
\set code ''
SELECT result, coalesce(code, '') AS code, result = 'no_account' AS missing, result = 'ready' AS ready
  FROM core.make_admin_on_server(:'email', :'reset'::boolean, nullif(:'url', '') || '/admin/') \gset
\if :missing
  \set VERBOSITY terse
  \echo ไม่พบบัญชีอีเมลนี้ สมัครที่เว็บหลักก่อน แล้วรันอีกครั้ง
  DO $$ BEGIN RAISE EXCEPTION 'no account with that email'; END $$;
\elif :ready
  \echo บัญชีนี้เป็น admin และตั้งวิธีเข้าแล้ว จึงไม่ได้สร้างรหัส
  \echo ถ้าเข้าไม่ได้แล้ว สั่ง ./make-admin.sh --reset อีเมล จะลบ passkey และแอปเดิม แล้วสร้างรหัสใหม่
\else
  \echo เป็น admin แล้ว รหัสตั้งค่า (ใช้ได้ครั้งเดียวใน 24 ชั่วโมง แสดงที่นี่ครั้งเดียว):
  \echo
  \echo '   ' :code
  \echo
  \echo เปิดหลังบ้านที่โดเมน admin. เข้าด้วยรหัสทางอีเมล ใส่รหัสตั้งค่านี้ แล้วเพิ่ม passkey หรือแอปยืนยันในหน้านั้น
\endif
SQL
