#!/bin/sh
# Brings the database up to date, then exits (the "migrate" service in deploy/docker-compose.yml runs it before the
# servers start, on every start). Safe to run again: it only runs what is missing.
#   1. db/migrations/*.sql not yet in sys.schema_migrations (0070), in order, each in one transaction. One that the database
#      ended for a deadlock with someone using the site is run again, 5 times at most; any other error stops here
#   2. the login roles the servers use, with the passwords from deploy/.env (changing a password there and
#      starting again changes it in the database too)
#   3. the base data (db/seed/reference.sql: destinations, bikes, photos), once, while there are no destinations
# A database built before 0070 (no record of what ran): run once with BASELINE=<its last migration>, e.g. BASELINE=0069.
set -eu
cd "${WORK:-/work}"
# the database says ERROR and not a word of another language, whatever it is set to: that is what is looked for below
export PGOPTIONS="${PGOPTIONS:-} -c lc_messages=C"
PSQL="psql -v ON_ERROR_STOP=1 -q -X"
q() { psql -X -tA -c "$1"; }

: "${DB_API_PASSWORD:?set DB_API_PASSWORD in deploy/.env}"
: "${DB_WORKER_PASSWORD:?set DB_WORKER_PASSWORD in deploy/.env}"
: "${DB_ADMIN_PASSWORD:?set DB_ADMIN_PASSWORD in deploy/.env}"

tracked=$(q "select to_regclass('sys.schema_migrations') is not null")
built=$(q "select to_regclass('core.users') is not null")
if [ "$tracked" = t ]; then
  applied=$(q "select version from sys.schema_migrations")
elif [ "$built" = t ]; then
  if [ -z "${BASELINE:-}" ]; then
    echo "This database has tables but no sys.schema_migrations: start once with BASELINE=<its last migration, e.g. 0069>" >&2
    exit 1
  fi
  applied=$(ls db/migrations | cut -c1-4 | awk -v b="$BASELINE" '$1 <= b')
else
  applied=""
fi

# what is printed of what psql said: that something went wrong, in which file, at which line, and PostgreSQL's code for it. The whole line has to be that and
# nothing else, so no word of the database's, and nothing people typed, is ever in it. VERBOSITY=sqlstate: psql is not told to say more either
codes() {
  at=$(printf '%s\n' "$2" | grep -E "^psql:$(printf '%s' "$1" | sed 's/[][\.*^$]/\\&/g'):[0-9]+: (ERROR|FATAL|PANIC):  [0-9A-Z]{5}\$" || true)
  # what is only looked at when all of the file is through (a deferred rule) comes with no line, and is the last thing psql says
  if [ -z "$at" ]; then at=$(printf '%s\n' "$2" | tail -n 1 | grep -E '^(ERROR|FATAL|PANIC):  [0-9A-Z]{5}$' | sed "s|^|psql:$1: |" || true); fi
  if [ -n "$at" ]; then printf '%s\n' "$at"; fi
}

# the code in words of ours, for those that are met now and then
means() {
  case "$1" in
    42P07 | 42710 | 42701 | 42723 | 23505) echo "  $1: something this file makes, or a row it adds, is there already. The file may have been run before (deploy/README.md)" ;;
    23514 | 23502 | 23503) echo "  $1: a row in the database does not keep to a rule this file adds" ;;
    55P03) echo "  $1: waited too long for something that is in use. Stop api and admin, and start again" ;;
    40P01) echo "  $1: deadlock detected: this file and somebody using the site waited for each other" ;;
    53100) echo "  $1: the disk is full" ;;
    *) echo "  $1: see PostgreSQL's list of error codes" ;;
  esac
}
# psql ended without a code: its own number says how
ended() {
  case "$1" in
    1) echo "  psql could not go on (it ended with 1)" ;;
    2) echo "  the connection to the database was lost (psql ended with 2)" ;;
    *) echo "  psql ended with $1 and gave no code" ;;
  esac
}
# what went wrong, in the lines above: what psql said, how it ended
tell() {
  if [ -n "$2" ]; then printf '%s\n' "$2"; means "$(printf '%s\n' "$2" | tail -n 1 | sed 's/.*  //')"; else ended "$1"; fi
}

# one file, all of it or none. 40P01: PostgreSQL ended it to let someone else's transaction through, and nothing of it is left
run_file() {
  try=1
  while :; do
    how=0; said=$($PSQL -v VERBOSITY=sqlstate -1 -f "$1" 2>&1 >/dev/null) || how=$?
    if [ "$how" = 0 ]; then return 0; fi
    said=$(codes "$1" "$said"); tell "$how" "$said" >&2
    case "$said" in *"ERROR:  40P01") ;; *) break ;; esac
    if [ "$try" -ge 5 ]; then echo "deadlock detected $try times" >&2; break; fi
    echo "$2: deadlock detected, nothing of it was kept, running it again ($((try + 1)) of 5)" >&2
    sleep "${RETRY_WAIT:-$try}"
    try=$((try + 1))
  done
  echo "stopped at migration $2" >&2
  echo "the words of the error are left out here: see the database's own log (deploy/README.md)" >&2
  return 1
}

ran=0
for f in db/migrations/0*.sql; do
  name=$(basename "$f"); v=$(echo "$name" | cut -c1-4)
  if echo "$applied" | grep -qx "$v"; then continue; fi
  echo "migration $name"
  run_file "$f" "$name"
  if [ "$(q "select to_regclass('sys.schema_migrations') is not null")" = t ]; then
    $PSQL -c "insert into sys.schema_migrations (version, file_name) values ('$v', '$name') on conflict (version) do nothing"
  fi
  ran=$((ran + 1))
done
echo "migrations: $ran run, database at $(q "select max(version) from sys.schema_migrations")"

# the servers' own logins (0001_security.sql, 0013_back_office.sql make the roles they belong to)
# psql reads the passwords from its environment, so they are in no list of what is running; and should one of these fail, the database does not write the
# statement, which has the password in it, into its log
logins() {
  PGOPTIONS="$PGOPTIONS -c log_min_error_statement=panic" $PSQL -v VERBOSITY=sqlstate -f - <<'SQL'
\getenv api DB_API_PASSWORD
\getenv worker DB_WORKER_PASSWORD
\getenv admin DB_ADMIN_PASSWORD
SELECT 'CREATE ROLE chounngang_api LOGIN IN ROLE chounngang_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'chounngang_api') \gexec
ALTER ROLE chounngang_api LOGIN PASSWORD :'api';
ALTER ROLE chounngang_worker LOGIN PASSWORD :'worker';
ALTER ROLE chounngang_admin LOGIN PASSWORD :'admin';
SQL
}
how=0; said=$(logins 2>&1 >/dev/null) || how=$?
if [ "$how" != 0 ]; then
  echo "the passwords of the login roles could not be set" >&2
  tell "$how" "$(codes '<stdin>' "$said")" >&2
  exit 1
fi
echo "login roles: ready"

if [ "$(q "select count(*) from catalog.cities")" = 0 ]; then
  echo "base data: loading db/seed/reference.sql"
  $PSQL -f db/seed/reference.sql
fi
echo "base data: $(q "select count(*) from catalog.cities") destinations, $(q "select count(*) from catalog.bike_models") bike models"
