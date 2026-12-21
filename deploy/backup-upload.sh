#!/bin/sh
# Copies the daily database copies to a Cloudflare R2 bucket every hour (the "backup-upload" service), so a lost VPS
# loses at most a day. Old copies on R2 go by the bucket's own lifecycle rule (deploy/README.md). Not set up: it waits.
set -eu
if [ -z "${BACKUP_BUCKET:-}" ]; then
  echo "BACKUP_BUCKET not set: database copies stay on the VPS only"; exec sleep infinity
fi
while true; do
  rclone copy /backups "r2:${BACKUP_BUCKET}/db" --include 'chounngang-*.dump' --max-age 72h --s3-no-check-bucket && echo "uploaded to r2:${BACKUP_BUCKET}/db"
  sleep 3600
done
