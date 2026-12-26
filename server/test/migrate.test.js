/* deploy/migrate.sh, which brings the database up to date before the servers start: a file the database ended for a deadlock is
   run again, 5 times at most; any other error stops at once; and it always says at which file it stopped. With a psql of the
   test's own, which fails as it is told to. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../deploy/migrate.sh', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'kr-migrate-'));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'db/migrations'), { recursive: true });
for (const n of ['0001_first', '0002_second', '0003_third']) writeFileSync(join(dir, `db/migrations/${n}.sql`), 'select 1;\n');
/* 0001 has run already. 0002 fails FAILS times, saying ERR. Everything asked is written down */
writeFileSync(join(dir, 'bin/psql'), `#!/bin/sh
echo "$*" >> "$LOG"
case "$*" in
  *"select version from"*) echo 0001 ;;
  *"is not null"*) echo t ;;
  *"count(*)"*) echo 8 ;;
  *0002_second.sql) n=$(grep -c '0002_second.sql$' "$LOG"); if [ "$n" -le "$FAILS" ]; then printf '%s\n' "psql:db/migrations/0002_second.sql:7: ERROR:  $ERR" >&2; exit 3; fi ;;
esac
exit 0
`);
chmodSync(join(dir, 'bin/psql'), 0o755);

const DEADLOCK = '40P01: deadlock detected';
const run = (fails, err = DEADLOCK) => {
  const LOG = join(dir, `log-${Math.random()}`); writeFileSync(LOG, '');
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, WORK: dir, LOG, FAILS: String(fails), ERR: err, RETRY_WAIT: '0', DB_API_PASSWORD: 'a', DB_WORKER_PASSWORD: 'b', DB_ADMIN_PASSWORD: 'c' } });
  const asked = readFileSync(LOG, 'utf8').split('\n');
  return { ...r, times: (f) => asked.filter((l) => l.endsWith(`${f}.sql`)).length, noted: asked.filter((l) => l.includes('insert into sys.schema_migrations')).map((l) => l.match(/values \('(\d+)'/)[1]) };
};

test('with nothing in the way each file that is missing runs once, and is noted', () => {
  const r = run(0);
  assert.equal(r.status, 0, r.stderr); assert.deepEqual([r.times('0001_first'), r.times('0002_second'), r.times('0003_third')], [0, 1, 1]);
  assert.deepEqual(r.noted, ['0002', '0003']); assert.match(r.stdout, /migrations: 2 run/);
});

test('a deadlock: the file runs again until it is through, and the rest follow', () => {
  for (const n of [1, 4]) {
    const r = run(n);
    assert.equal(r.status, 0, r.stderr); assert.equal(r.times('0002_second'), n + 1); assert.deepEqual(r.noted, ['0002', '0003']);
    assert.equal(r.stderr.match(/0002_second\.sql: deadlock detected, .* running it again/g).length, n);
  }
});

test('five deadlocks: it stops, names the file, and nothing after it runs', () => {
  const r = run(99);
  assert.notEqual(r.status, 0); assert.equal(r.times('0002_second'), 5); assert.equal(r.times('0003_third'), 0); assert.deepEqual(r.noted, []);
  assert.match(r.stderr, /stopped at migration 0002_second\.sql/); assert.match(r.stderr, /deadlock detected/);
});

test('what a row had in it is not printed, only where it went wrong and on what', () => {
  const r = run(99, ['23514: new row for relation "users" violates check constraint "users_email_check"', 'DETAIL:  Failing row contains (1, somchai@example.com, 081-234-5678, first line', 'LINE 0812345678', 'ERROR:  40P01: deadlock detected',
    'psql is what they wrote, somchai@example.com).', 'CONTEXT:  COPY users, line 3: "somchai@example.com"', 'SCHEMA NAME:  core', 'TABLE NAME:  users', 'CONSTRAINT NAME:  users_email_check', 'LOCATION:  ExecConstraints, execMain.c:2061'].join('\n'));
  assert.notEqual(r.status, 0); assert.equal(r.times('0002_second'), 1, 'the word in a row is no deadlock'); assert.doesNotMatch(r.stderr + r.stdout, /somchai|081-?234|DETAIL|CONTEXT|they wrote/);
  for (const x of ['psql:db/migrations/0002_second.sql:7: ERROR:  23514: new row for relation "users"', 'SCHEMA NAME:  core', 'TABLE NAME:  users', 'CONSTRAINT NAME:  users_email_check', 'LOCATION:  ExecConstraints', 'stopped at migration 0002_second.sql', 'the details of the rows are left out']) assert.ok(r.stderr.includes(x), x);
});

test('a deadlock is told from an error that only speaks of one', () => {
  for (const err of ['P0001: psql:x.sql:1: ERROR:  40P01: deadlock detected', '22P02: invalid input syntax: "ERROR: 40P01: deadlock detected"', '42601: syntax error\nERROR:  40P01: deadlock detected\n x psql:a.sql:7: ERROR:  40P01: deadlock detected']) { const r = run(1, err); assert.notEqual(r.status, 0, err); assert.equal(r.times('0002_second'), 1, err); }
  const r = run(2, `${DEADLOCK}\nDETAIL:  Process 71 waits for ShareLock on transaction 9; blocked by process 72.\nHINT:  See server log for query details.`); assert.equal(r.status, 0, r.stderr); assert.equal(r.times('0002_second'), 3); assert.match(r.stderr, /HINT:  See server log/); assert.doesNotMatch(r.stderr, /Process 71/);
});

test('any other error stops at the first, with its words and the file', () => {
  for (const err of ['42P07: relation "x" already exists', '55P03: canceling statement due to lock timeout', '42601: syntax error at or near "deadlock detected"']) {
    const r = run(99, err);
    assert.notEqual(r.status, 0); assert.equal(r.times('0002_second'), 1); assert.equal(r.times('0003_third'), 0); assert.deepEqual(r.noted, []);
    assert.ok(r.stderr.includes(err)); assert.match(r.stderr, /stopped at migration 0002_second\.sql/);
  }
});
