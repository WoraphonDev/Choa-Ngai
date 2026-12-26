#!/bin/sh
# Sets the platform's owner (core.platform_owner, 0123): the one account that may approve money going out alone. Setting or changing it is only possible
# here, on the server: nobody can from the back office, which cannot take the owner off the team either. The account must be a back-office admin already
# (make-admin.sh, or หลังบ้าน › ทีมงาน). Every admin gets an email.
#   cd deploy && ./make-owner.sh you@your-domain.com
# Database: in the docker of deploy/ · DATABASE_OWNER_URL for another one (a test machine)
set -eu
usage='usage: ./make-owner.sh <email of a back-office admin>'
email="${1:?$usage}"
case "$email" in -*) echo "$usage" >&2; exit 2 ;; esac
[ $# -eq 1 ] || { echo "$usage" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
run -X -q -v ON_ERROR_STOP=1 -v email="$email" <<'SQL'
SELECT result, result = 'set' AS made, result = 'same' AS same FROM (SELECT core.set_platform_owner(:'email') AS result) x \gset
SELECT coalesce(max(to_char(t.at AT TIME ZONE 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI')), '') AS waits, count(*) > 0 AND :'result' <> 'not_admin' AS must_wait
  FROM (SELECT core.owner_alone_from(o.user_id) AS at FROM core.platform_owner o) t WHERE t.at > clock_timestamp() \gset
\if :made
  \echo ตั้งเป็นเจ้าของแล้ว admin ทุกคนได้อีเมล
\elif :same
  \echo บัญชีนี้เป็นเจ้าของอยู่แล้ว ไม่ได้เปลี่ยนอะไร
\else
  \set VERBOSITY terse
  \echo บัญชีนี้ยังไม่ได้เป็น admin ของหลังบ้าน เพิ่มก่อนด้วย ./make-admin.sh หรือที่หน้าทีมงาน แล้วรันอีกครั้ง
  DO $$ BEGIN RAISE EXCEPTION 'not a back-office admin'; END $$;
\endif
\if :must_wait
  \echo วิธีเข้าของบัญชีนี้เพิ่งถูกล้างหรือเพิ่งเพิ่ม อนุมัติเงินออกคนเดียวได้ตั้งแต่ :waits น. ก่อนหน้านั้นใช้ admin อื่น 2 คน
\endif
SQL
