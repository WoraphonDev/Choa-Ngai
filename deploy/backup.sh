#!/bin/sh
# A copy of the whole database every day (the "backup" service in deploy/docker-compose.yml): pg_dump in its own
# format into the backups volume, the last BACKUP_KEEP_DAYS days kept there; "backup-upload" copies them to R2.
# Restore: deploy/README.md › กู้ข้อมูลคืน
set -eu
mkdir -p /backups
while true; do
  f="/backups/chounngang-$(date -u +%Y%m%d-%H%M%S).dump"
  if pg_dump -Fc -f "$f.part"; then
    mv "$f.part" "$f"
    echo "backup $(basename "$f") $(du -h "$f" | cut -f1)"
  else
    rm -f "$f.part"; echo "backup failed" >&2
  fi
  find /backups -name 'chounngang-*.dump' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  sleep "${BACKUP_EVERY_SECONDS:-86400}"
done
