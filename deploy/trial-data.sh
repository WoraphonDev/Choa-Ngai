#!/bin/sh
# Fills a trial machine with made-up shops, bikes, trips, bookings and reviews (db/seed/demo.sql), so that there is something to try.
#   cd deploy
#   ./trial-data.sh
# Only on a machine whose deploy/.env says SITE_KIND=trial, and only while its database has no shop: it never touches a site that is in use. All of it or nothing.
# What is not taken from the sample: the sample's team accounts (the first admin is made with ./make-admin.sh) and its sponsors. Every shop and trip says in its name that it is
# a trial one, and every phone number is one that cannot be called: no Thai number begins with +66 1.
# Database: in the docker of deploy/ · DATABASE_OWNER_URL with SITE_KIND for another one (a test machine)
set -eu
[ $# -eq 0 ] || { echo 'usage: ./trial-data.sh' >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
of() { if [ -f "$here/.env" ]; then sed -n "s/^$1=//p" "$here/.env" | tail -1 | tr -d "\"' \r"; fi; }
if [ -n "${DATABASE_OWNER_URL:-}" ]; then kind="${SITE_KIND:-}" hosts="${SITE_HOST:-} ${PUBLIC_URL:-}"; else kind=$(of SITE_KIND) hosts="$(of SITE_HOST) $(of PUBLIC_URL)"; fi
[ "$kind" = trial ] || { echo 'หยุด: เครื่องนี้ไม่ใช่เครื่องทดลอง (deploy/.env ต้องมี SITE_KIND=trial) ไม่ได้ใส่อะไร' >&2; exit 1; }
for h in $hosts; do
  case "$(printf %s "$h" | tr 'A-Z' 'a-z' | sed 's|^[a-z]*://||; s|[/:].*||; s|\.*$||')" in
    kickrent.com | www.kickrent.com) echo 'หยุด: ที่อยู่ของเครื่องนี้เป็นของเว็บจริง ไม่ได้ใส่อะไร' >&2; exit 1 ;;
  esac
done
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
# the sample, as one transaction of its own (BEGIN … COMMIT are in the file):
#   catalog.*, content.media   there already since the first start (db/seed/reference.sql): those rows stay as they are
#   core.platform_staff, ads.sponsors   left out
sample() {
  sed -E "s/'\+66[0-9]([0-9]{7,8})'/'+661\1'/g; s/'0[0-9]([0-9]{8})'/'01\1'/g" "$here/../db/seed/demo.sql" | awk '
    /^BEGIN;$/ { print; print "DO $$ BEGIN LOCK TABLE shop.shops IN SHARE ROW EXCLUSIVE MODE; IF EXISTS (SELECT 1 FROM shop.shops) THEN RAISE EXCEPTION USING MESSAGE = '\''there are shops already'\'', ERRCODE = '\''P0001'\''; END IF; END $$;"; next }
    /^COMMIT;$/ {
      print "UPDATE shop.shops SET name_th = name_th || '\'' (ทดลอง)'\'', name_en = name_en || '\'' (Test)'\'';"
      print "UPDATE shop.applications SET shop_name = shop_name || '\'' (ทดลอง)'\'';"
      print "UPDATE tour.trips SET title_th = title_th || '\'' (ทดลอง)'\'', title_en = title_en || '\'' (Test)'\'';"
      print; next }
    /^INSERT INTO (core\.platform_staff|ads\.sponsors) / { skip = 1 }
    /^INSERT INTO (catalog\.|content\.media )/ { keep = 1 }
    skip { if (/;$/) skip = 0; next }
    keep && /;$/ { sub(/;$/, " ON CONFLICT DO NOTHING;"); keep = 0 }
    { print }'
}
if ! said=$(sample | run -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -o /dev/null -f - 2>&1); then
  case "$said" in
    *'there are shops already'*) echo 'หยุด: ฐานข้อมูลนี้มีร้านอยู่แล้ว ไม่ได้ใส่อะไร' >&2 ;;
    *) printf '%s\n' "$said" | grep -E 'ERROR|FATAL|error|not running' | head -5 >&2; echo 'ใส่ไม่สำเร็จ ไม่มีอะไรค้างในฐานข้อมูล' >&2 ;;
  esac
  exit 1
fi
run -X -q -tA -c "select 'ใส่ข้อมูลสมมติแล้ว: ' || (select count(*) from shop.shops) || ' ร้าน ' || (select sum(units) from shop.fleet_lines) || ' คัน ' || (select count(*) from tour.trips) || ' ทริป ' || (select count(*) from booking.bookings) || ' การจอง'"
