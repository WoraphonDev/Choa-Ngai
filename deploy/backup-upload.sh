#!/bin/sh
# Copies the daily database copies to a Cloudflare R2 bucket every hour (the "backup-upload" service), so a lost VPS
# loses at most a day. The copies are encrypted here first (rclone crypt, with BACKUP_PASSPHRASE): the bucket, and
# whoever gets its keys, sees only scrambled files. Copies older than BACKUP_R2_KEEP_DAYS are deleted from R2, so a
# closed account's data does not stay there for ever (QA LM3). Not set up: it waits.
# Restore: deploy/README.md › กู้ข้อมูลคืน (rclone copy from the same encrypted remote decrypts on the way down)
set -eu
if [ -z "${BACKUP_BUCKET:-}" ]; then
  echo "BACKUP_BUCKET not set: database copies stay on the VPS only"; exec sleep infinity
fi
if [ "${#BACKUP_PASSPHRASE}" -lt 24 ]; then
  echo "BACKUP_PASSPHRASE must be set (24+ characters) before copies leave the VPS: nothing uploaded" >&2; exec sleep infinity
fi
# the encrypted remote over the R2 one (RCLONE_CONFIG_R2_* in deploy/docker-compose.yml): file names are encrypted too
export RCLONE_CONFIG_SAFE_TYPE=crypt
export RCLONE_CONFIG_SAFE_REMOTE="r2:${BACKUP_BUCKET}/db-encrypted"
RCLONE_CONFIG_SAFE_PASSWORD="$(rclone obscure "$BACKUP_PASSPHRASE")"
export RCLONE_CONFIG_SAFE_PASSWORD
while true; do
  rclone copy /backups safe: --include 'chounngang-*.dump' --max-age 72h --s3-no-check-bucket && echo "uploaded (encrypted) to r2:${BACKUP_BUCKET}/db-encrypted"
  rclone delete safe: --min-age "${BACKUP_R2_KEEP_DAYS:-35}d" --s3-no-check-bucket && echo "copies older than ${BACKUP_R2_KEEP_DAYS:-35} days removed from R2"
  sleep 3600
done
