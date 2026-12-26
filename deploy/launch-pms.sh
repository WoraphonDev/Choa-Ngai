#!/bin/sh
# ก่อนเปิดใช้จริง: ตัดการเชื่อมต่อ PMS เดิมทุกร้าน (สเปก KickRent ข้อ 3.11) · รถที่มาจาก PMS กลับเป็นรถที่ร้านดูแลเอง
#   cd deploy
#   ./launch-pms.sh                     ซ้อม: ทำทุกขั้น พิมพ์รถที่จะเปลี่ยนมือ แล้วย้อนทั้งหมด ไม่บันทึกอะไร
#   ./launch-pms.sh --apply             ทำจริง ในธุรกรรมเดียว สั่งซ้ำได้ (ครั้งที่สองไม่มีอะไรเปลี่ยน)
#   ./launch-pms.sh --free-blocked      เพิ่มได้ทั้งตอนซ้อมและทำจริง: เปิดวันที่ PMS เคยปิดไว้ให้ลูกค้าจองได้ด้วย รถว่างจึงเพิ่มขึ้น
#                                       ไม่ใส่ = วันที่ปิดไว้ยังปิดอยู่ จำนวนรถว่างเท่าเดิมทุกวัน
#   ./launch-pms.sh --undo [--apply]    ย้อนครั้งล่าสุด (ไม่ใส่ --apply = ซ้อม) เว้นของที่มีคนแก้หลังจากนั้น (พิมพ์บอก)
# ไม่แตะ: กุญแจเชื่อมต่อ (ยังเข้ารหัสอยู่ที่เดิม) ราคา จำนวนรถ และการจองที่มีอยู่ · ไม่ส่งอีเมลถึงร้าน
# ฐานข้อมูล: ใน docker ของ deploy/ · ตั้ง DATABASE_OWNER_URL เพื่อใช้ฐานอื่น เช่นเครื่องทดลอง (role เจ้าของตาราง)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
undo=off; apply=off; free=off
for a in "$@"; do
  case "$a" in
    --apply) apply=on ;;
    --undo) undo=on ;;
    --free-blocked) free=on ;;
    *) echo "usage: ./launch-pms.sh [--free-blocked | --undo] [--apply]" >&2; exit 2 ;;
  esac
done
if [ "$undo$free" = onon ]; then echo "--free-blocked goes with the command itself, not with --undo (which puts those days back by itself)" >&2; exit 2; fi
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
run -X -q -v ON_ERROR_STOP=1 -v undo="$undo" -v apply="$apply" -v free="$free" < "$here/launch-pms.sql"
