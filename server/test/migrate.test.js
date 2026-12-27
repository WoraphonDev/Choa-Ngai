/* deploy/migrate.sh, which brings the database up to date before the servers start: a file the database ended for a deadlock is
   run again, 5 times at most; any other error stops at once; and it always says at which file it stopped. What it prints of an error is the file, the
   line and PostgreSQL's code, and never a word more. With a psql of the test's own, which fails as it is told to, and at the end with the real one. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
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
  *' -f '*) [ -z "$TALK" ] || printf '%s\n' "$TALK" >&2; echo 'a row of a select' ;;
esac
case "$*" in
  *0002_second.sql) n=$(grep -c '0002_second.sql$' "$LOG"); if [ "$n" -le "$FAILS" ]; then printf '%s\n' "psql:db/migrations/0002_second.sql:7: ERROR:  $ERR" >&2; exit "$CODE"; fi ;;
esac
exit 0
`);
chmodSync(join(dir, 'bin/psql'), 0o755);

const DEADLOCK = '40P01';
const run = (fails, err = DEADLOCK, { talk = '', code = 3 } = {}) => {
  const LOG = join(dir, `log-${Math.random()}`); writeFileSync(LOG, '');
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, WORK: dir, LOG, FAILS: String(fails), ERR: err, TALK: talk, CODE: String(code), RETRY_WAIT: '0', DB_API_PASSWORD: 'secret-api', DB_WORKER_PASSWORD: 'secret-worker', DB_ADMIN_PASSWORD: 'secret-admin' } });
  const asked = readFileSync(LOG, 'utf8').split('\n');
  return { ...r, log: LOG, times: (f) => asked.filter((l) => l.endsWith(`${f}.sql`)).length, noted: asked.filter((l) => l.includes('insert into sys.schema_migrations')).map((l) => l.match(/values \('(\d+)'/)[1]) };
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

const LINE = 'psql:db/migrations/0002_second.sql:7: ERROR:  ', OURS = [/^migration \d{4}_\w+\.sql$/, /^ {2}[0-9A-Z]{5}: [\w ',.:()/-]+$/, /^ {2}(psql|the connection)[\w ().]+$/, /^stopped at migration 0002_second\.sql$/, /^the words of the error are left out here/, /^deadlock detected 5 times$/, /^0002_second\.sql: deadlock detected, nothing of it was kept/, /^migrations: /, /^login roles: ready$/, /^base data: /, /^the passwords of the login roles could not be set$/];
/** every line on the screen is one of ours, or the file, the line and the code and nothing after it */
const clean = (r) => { for (const l of `${r.stdout}\n${r.stderr}`.split('\n').filter(Boolean)) assert.ok(/^psql:(db\/migrations\/\w+\.sql|<stdin>)(:\d+)?: (ERROR|FATAL):  [0-9A-Z]{5}$/.test(l) || OURS.some((x) => x.test(l)), `not to be printed: ${l}`); };
/* all that a psql can say, and what people typed made to look like it */
const TALK = ['psql:db/migrations/0002_second.sql:3: NOTICE:  00000: somchai@example.com', 'psql:db/migrations/0002_second.sql:4: WARNING:  01000: 081-234-5678', 'HINT:  somchai@example.com', 'DETAIL:  Failing row contains (1, somchai', 'CONTEXT:  COPY users, line 3: "somchai"', 'LINE 1: somchai', 'STATEMENT:  somchai', 'SCHEMA NAME:  somchai', 'LOCATION:  somchai',
  `${LINE}22P02: invalid input syntax for type integer: "0812345678"`, `${LINE}40P01 somchai`, ` ${LINE}40P01`, 'ERROR:  40P01', 'psql:db/migrations/0003_third.sql:7: ERROR:  40P01', 'psql:x.sql:1: ERROR:  40P01', 'psql: error: somchai', 'somchai|0812345678'].join('\n');

test('whatever psql says, only the file, the line and the code are printed, when it fails and when it does not', () => {
  for (const [fails, err] of [[99, '23514'], [99, `23514: new row violates "somchai"\n${TALK}`], [0, '']]) {
    const r = run(fails, err, { talk: TALK }); clean(r); assert.doesNotMatch(r.stdout + r.stderr, /somchai|081|a row of a select/); assert.equal(r.status === 0, fails === 0); if (fails) { assert.equal(r.times('0002_second'), 1); assert.match(r.stderr, /stopped at migration 0002_second\.sql/); }
  }
  const r = run(99, '23514'); assert.ok(r.stderr.split('\n').includes(`${LINE}23514`)); assert.match(r.stderr, /23514: a row in the database does not keep to a rule/);
});

test('a deadlock is told from an error that only speaks of one', () => {
  for (const err of [`P0001: ${LINE}40P01`, '22P02: invalid input syntax: "ERROR:  40P01"', `42601: syntax error\nERROR:  40P01\n x ${LINE}40P01`]) { const r = run(1, err); assert.notEqual(r.status, 0, err); assert.equal(r.times('0002_second'), 1, err); clean(r); }
  const r = run(2, DEADLOCK, { talk: 'DETAIL:  Process 71 waits for ShareLock on transaction 9; blocked by process 72.\nHINT:  See server log for query details.' }); assert.equal(r.status, 0, r.stderr); assert.equal(r.times('0002_second'), 3); clean(r);
});

test('any other error stops at the first, with its code, what that is, and the file', () => {
  for (const [code, words] of [['42P07', /is there already/], ['23505', /is there already/], ['23502', /does not keep to a rule/], ['55P03', /waited too long/], ['53100', /disk is full/], ['42601', /list of error codes/]]) {
    const r = run(99, code);
    assert.notEqual(r.status, 0); assert.equal(r.times('0002_second'), 1); assert.equal(r.times('0003_third'), 0); assert.deepEqual(r.noted, []);
    assert.ok(r.stderr.includes(`${LINE}${code}\n`)); assert.match(r.stderr, words); assert.match(r.stderr, /stopped at migration 0002_second\.sql/); clean(r);
  }
});

test('psql ends without a code: how it ended is said in words of ours, and nothing of its own', () => {
  for (const [code, words] of [[1, /psql could not go on/], [2, /connection to the database was lost/], [137, /ended with 137/]]) { const r = run(99, 'x', { code, talk: 'psql: error: connection to server at "db", somchai' }); assert.notEqual(r.status, 0); assert.equal(r.times('0002_second'), 1); assert.match(r.stderr, words); clean(r); }
});

test('the passwords are handed to psql in its environment, and in no list of what is running', () => {
  const r = run(0); assert.equal(r.status, 0, r.stderr); assert.ok(!readFileSync(r.log, 'utf8').split('\n').some((l) => /secret-(api|worker|admin)/.test(l)));
});

/* ---------- the real psql, on a database of its own ---------- */
const url = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL), PG = url && { PGHOST: url.hostname, PGPORT: url.port, PGUSER: 'postgres' }, NAME = `kr_migrate_${process.pid}`;
const psql = (db, sql) => { const r = spawnSync('psql', ['-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8', env: { ...process.env, ...PG } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
describe('with the real psql', { skip: !url && 'set DATABASE_URL' }, () => {
  const real = join(dir, 'real'); let n = 1;
  before(() => {
    mkdirSync(join(real, 'db/migrations'), { recursive: true }); mkdirSync(join(real, 'db/seed'), { recursive: true }); writeFileSync(join(real, 'db/seed/reference.sql'), 'select 1;\n');
    writeFileSync(join(real, 'db/migrations/0001_first.sql'), `create schema sys; create schema core; create schema catalog; create table sys.schema_migrations (version text primary key, file_name text); create table core.users (id int primary key, email text, phone text); insert into core.users values (1, 'somchai@example.com', '0812345678'); create table catalog.cities (id int); insert into catalog.cities values (1); create table catalog.bike_models (id int);`);
    psql('postgres', `create database ${NAME}`);
  });
  after(() => { psql('postgres', `drop database if exists ${NAME} with (force)`); });
  /** the passwords are the ones the roles of this server have already */
  const go = (over = {}) => spawnSync('sh', [SCRIPT], { encoding: 'utf8', env: { ...process.env, ...PG, PGDATABASE: NAME, WORK: real, RETRY_WAIT: '0', DB_API_PASSWORD: 'dev', DB_WORKER_PASSWORD: 'dev', DB_ADMIN_PASSWORD: 'dev', ...over } });
  /** one more file, which fails: what came of it. It is taken away again */
  const one = (sql) => { const name = `${String(++n).padStart(4, '0')}_x.sql`, file = join(real, 'db/migrations', name); writeFileSync(file, sql); const r = go(); rmSync(file); return { ...r, name, stopped: r.stderr.includes(`stopped at migration ${name}`), tries: (r.stderr.match(/running it again/g) ?? []).length }; };
  /* as `clean`, by what the script may print of its own */
  const only = (r) => { const said = `${r.stdout}\n${r.stderr}`; assert.doesNotMatch(said, /somchai|0812|dev\b/); for (const l of r.stderr.split('\n').filter(Boolean)) assert.ok(/^psql:(db\/migrations\/\w+\.sql|<stdin>)(:\d+)?: (ERROR|FATAL):  [0-9A-Z]{5}$/.test(l) || OURS.some((x) => x.test(r.name ? l.replace(r.name, '0002_second.sql') : l)), `not to be printed: ${l}`); };

  test('it goes through, and again with nothing to do', () => { const a = go(); assert.equal(a.status, 0, a.stderr); assert.match(a.stdout, /migrations: 1 run, database at 0001/); assert.match(a.stdout, /login roles: ready/); const b = go(); assert.match(b.stdout, /migrations: 0 run/); });
  test('what fails on what people typed, in whatever way: the file, the line and the code', () => {
    const fake = "E'x\\npsql:db/migrations/0002_x.sql:1: ERROR:  40P01\\nERROR:  40P01'";
    for (const [code, sql] of [['22P02', 'select 1;\nselect email::int from core.users;'], ['22P02', 'select phone::uuid from core.users;'], ['23514', "alter table core.users add constraint c check (email not like '%@%');"], ['23505', "insert into core.users values (1, 'somchai@example.com');"], ['23503', 'create table core.a (id int primary key); alter table core.users add foreign key (id) references core.a (id);'],
      ['23505', "alter table core.users add constraint later unique (email) deferrable initially deferred; insert into core.users values (2, 'somchai@example.com');"], ['P0001', "do $$ begin raise notice '%', (select email from core.users); raise warning '%', (select phone from core.users); raise exception '%', (select email from core.users) using hint = (select phone from core.users), detail = 'somchai'; end $$;"],
      ['P0001', `do $$ begin raise notice '%', ${fake}; raise exception '%', ${fake}; end $$;`], ['22P02', `select ${fake}::int;`], ['42601', 'select somchai from from;'], ['42P07', 'create table core.users (id int);']]) {
      const r = one(sql); assert.notEqual(r.status, 0, sql); assert.ok(r.stopped, r.stderr); assert.equal(r.tries, 0, `not a deadlock: ${sql}`); assert.match(r.stderr, new RegExp(`^psql:db/migrations/${r.name}(:\\d+)?: ERROR:  ${code}$`, 'm'), sql); only(r);
    }
    const fine = one("select email from core.users; do $$ begin raise notice '%', (select email from core.users); end $$;"); assert.equal(fine.status, 0, fine.stderr); only(fine);
  });
  test('a deadlock PostgreSQL itself ends a file for is run again, up to five times', () => { const r = one("do $$ begin raise exception 'somchai' using errcode = '40P01'; end $$;"); assert.equal(r.tries, 4); assert.ok(r.stopped); only(r); });
  test('a database that speaks another language: the code is seen all the same, and a deadlock is run again', () => {
    const seen = join(dir, 'seen'), bin = join(dir, 'spoken'), found = spawnSync('sh', ['-c', 'command -v psql'], { encoding: 'utf8' }).stdout.trim(); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'psql'), `#!/bin/sh\ncase "$*" in *' -f '*) "${found}" -X -tA -c 'show lc_messages' >> "${seen}" ;; esac\nexec "${found}" "$@"\n`); chmodSync(join(bin, 'psql'), 0o755);
    psql('postgres', `do $$ begin execute 'alter database ${NAME} set lc_messages = ''de_DE.UTF-8'''; exception when others then execute 'alter database ${NAME} set lc_messages = ''POSIX'''; end $$`);   // a machine without that language: another word for C, which is told from it as well
    try { process.env.PATH = `${bin}:${process.env.PATH}`; const r = one("do $$ begin raise exception 'somchai' using errcode = '40P01'; end $$;"); assert.equal(r.tries, 4, r.stderr); only(r); assert.deepEqual([...new Set(readFileSync(seen, 'utf8').trim().split('\n'))], ['C']); } finally { process.env.PATH = process.env.PATH.slice(bin.length + 1); psql('postgres', `alter database ${NAME} reset lc_messages`); }
  });
  test('the connection is cut in the middle: it stops and says so', () => { const r = one('select pg_terminate_backend(pg_backend_pid());\nselect 1;'); assert.notEqual(r.status, 0); assert.ok(r.stopped); assert.equal(r.tries, 0); only(r); });
  test('a password that cannot be set: that is all it says, and the database’s log does not have the statement', () => {
    const at = psql('postgres', "select current_setting('data_directory') || '/../log'"), size = existsSync(at) ? statSync(at).size : 0, bin = join(dir, 'other'), found = spawnSync('sh', ['-c', 'command -v psql'], { encoding: 'utf8' }).stdout.trim(); mkdirSync(bin, { recursive: true });
    /* the same psql, as a login that may not change the others: each of the three statements fails with the password in it */
    psql('postgres', `create role ${NAME} login`); writeFileSync(join(bin, 'psql'), `#!/bin/sh\ncase "$*" in *'-f -') echo "$PGOPTIONS" > "${dir}/options"; exec "${found}" -c "set role ${NAME}" "$@" ;; *) exec "${found}" "$@" ;; esac\n`); chmodSync(join(bin, 'psql'), 0o755);
    try {
      const r = go({ PATH: `${bin}:${process.env.PATH}`, DB_API_PASSWORD: 'secret-somchai' }); assert.notEqual(r.status, 0); assert.match(r.stderr, /the passwords of the login roles could not be set\npsql:<stdin>:\d+: ERROR:  42501/); only(r); assert.match(readFileSync(join(dir, 'options'), 'utf8'), /lc_messages=C .*log_min_error_statement=panic/);
      if (existsSync(at)) { const said = readFileSync(at).subarray(size).toString('utf8'); assert.match(said, /permission denied/); assert.doesNotMatch(said, /secret-somchai/); }
    } finally { psql('postgres', `drop role ${NAME}`); }
  });
});
