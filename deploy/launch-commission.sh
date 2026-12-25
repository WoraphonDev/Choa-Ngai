#!/bin/sh
# วันเปิดใช้จริง: ค่าคอมของทุกร้านเป็น 0% (สเปก KickRent ข้อ 3.1 และ 3.10) · สั่งเองครั้งเดียวในวันนั้น ไม่ได้อยู่ใน migration
#   cd deploy
#   ./launch-commission.sh                  ซ้อม: ทำทุกขั้น พิมพ์สิ่งที่จะเปลี่ยน แล้วย้อนทั้งหมด ไม่บันทึกอะไร
#   ./launch-commission.sh --apply          ทำจริง ในธุรกรรมเดียว · ทำไปแล้วและยังไม่ได้ย้อน = หยุดและบอก ไม่ทับอัตราที่ทีมงานตั้งหลังจากนั้น
#   ./launch-commission.sh --undo           ซ้อมการย้อนครั้งล่าสุด
#   ./launch-commission.sh --undo --apply   ย้อนจริง: กลับเป็นค่าก่อนสั่ง เว้นค่าที่มีคนแก้หลังจากนั้น (พิมพ์บอก)
# เปลี่ยน: อัตราของทุกร้าน · โปรค่าคอมที่ค้างอยู่และที่ตั้งไว้ล่วงหน้า · ค่ากลาง commission.rate และ commission.preferred_rate ·
#   ร้านในโปรแกรมร้านแนะนำเดิมออกจากโปรแกรม   ไม่เปลี่ยน: การจองที่มีอยู่ (คงอัตราตอนจอง) และไม่ส่งอีเมลถึงร้าน
# ฐานข้อมูล: ใน docker ของ deploy/ · ตั้ง DATABASE_OWNER_URL เพื่อใช้ฐานอื่น เช่นเครื่องทดลอง (role เจ้าของตาราง)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
undo=off; apply=off
for a in "$@"; do
  case "$a" in
    --apply) apply=on ;;
    --undo) undo=on ;;
    *) echo "usage: ./launch-commission.sh [--undo] [--apply]" >&2; exit 2 ;;
  esac
done
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
run -X -q -v ON_ERROR_STOP=1 -v undo="$undo" -v apply="$apply" < "$here/launch-commission.sql"
