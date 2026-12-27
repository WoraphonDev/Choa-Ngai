/* A trial machine (SITE_KIND=trial): set up as the real one, with Beam's trial system and made-up data. Whoever opens it is told what it is, no search engine
   keeps it, its letters go to the addresses it is told and nowhere else, and none of this is on the real site or a developer's machine. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { TRIAL_WORDS, forTrial, isTrialPage } from '../../src/trial-site.js';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { checkPages, checkTrial, trialMailTo, trialSenders } from '../lib/trial.js';
import { MAX_ATTEMPTS, createOutbox } from '../outbox.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)), read = (p) => readFileSync(join(ROOT, p), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'kr-trial-')), KEY = Buffer.alloc(32, 5).toString('base64');
after(() => rmSync(dir, { recursive: true, force: true }));
const TRIAL = { SITE_KIND: 'trial', NODE_ENV: 'production', PUBLIC_URL: 'https://test.example.com' }, REAL = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com' };
const BEAM = { FEE_PAYMENTS: 'beam', BEAM_MERCHANT_ID: 'made-up-merchant', BEAM_API_KEY: 'made-up-for-a-test', BEAM_WEBHOOK_KEY: KEY };

/* ---------- the pages ---------- */
const built = {}, build = (kind) => { const out = join(dir, kind || 'plain'), r = spawnSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir'], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, ...(kind && { SITE_KIND: kind }) } }); assert.equal(r.status, 0, r.stderr); return out; };
before(() => { built.trial = build('trial'); built.plain = build(''); });
const pagesOf = (d) => readdirSync(d, { recursive: true }).filter((f) => f.endsWith('.html')).sort();
test('every page of a trial build says at its top what it is, in three languages, before anything else and with no way to close it', () => {
  const pages = pagesOf(built.trial); assert.deepEqual(pages, ['404.html', 'admin/index.html', 'guide/index.html', 'index.html', 'partner/index.html']);
  for (const p of pages) {
    const html = readFileSync(join(built.trial, p), 'utf8'), body = html.slice(html.indexOf('<body')); assert.match(body, /^<body[^>]*>\s*<div class="trial-bar" role="note">/, p); assert.equal(body.match(/class="trial-bar"/g).length, 1, p); assert.match(html, /<meta name="robots" content="noindex/, p);
    const bar = body.slice(body.indexOf('<div class="trial-bar"'), body.indexOf('</div>')); for (const [l, text] of Object.entries(TRIAL_WORDS)) assert.ok(bar.includes(`<span lang="${l}">${text}</span>`), `${p} ${l}`); assert.doesNotMatch(bar, /button|<a |onclick/);
  }
  assert.match(TRIAL_WORDS.th, /^เว็บทดลอง ข้อมูลสมมติ ไม่มีการเช่าจริงและไม่มีเงินจริง$/); assert.equal(readFileSync(join(built.trial, 'robots.txt'), 'utf8'), 'User-agent: *\nDisallow: /\n');
});
test('any other build has nothing of it: the same pages, and no file more', () => {
  const files = (d) => readdirSync(d, { recursive: true }).sort(), extra = files(built.trial).filter((f) => !files(built.plain).includes(f)); assert.deepEqual(extra, ['robots.txt', 'trial.caddy']);
  for (const p of pagesOf(built.plain)) { const html = readFileSync(join(built.plain, p), 'utf8'); assert.doesNotMatch(html, /trial/, p); assert.equal(readFileSync(join(built.trial, p), 'utf8'), forTrial(html), p); }
  const page = '<!doctype html><html lang="en"><head></head><body><div id="app"></div></body></html>'; assert.equal(forTrial(forTrial(page)), forTrial(page)); for (const x of ['<html><head></head><body></body></html>', '<html lang="th"><head></head></html>']) assert.throws(() => forTrial(x), /no place for the bar/);
});
test('pages of the wrong kind stop the server: a trial site that does not say so, and the real one that says it is a trial', () => {
  const [plain, trial] = ['plain', 'trial'].map((k) => readFileSync(join(built[k], 'index.html'), 'utf8')); assert.throws(() => checkPages(plain, TRIAL), /built without SITE_KIND=trial/); assert.throws(() => checkPages(trial, REAL), /built for a trial site/); checkPages(trial, TRIAL); checkPages(plain, REAL); checkPages(plain, {});
  const yml = read('deploy/docker-compose.yml'); assert.equal((yml.match(/^ {6,8}SITE_KIND: \$\{SITE_KIND:-\}/gm) ?? []).length, 4, 'both images are built with it, and both servers run with it'); assert.match(read('Dockerfile'), /ARG SITE_KIND=\nENV SITE_KIND=\$SITE_KIND\nRUN npm run build/);
});

/* ---------- what the servers say ---------- */
const quiet = { log() {}, warn() {}, error() {} };
describe('the API', { skip: !process.env.DATABASE_URL && 'set DATABASE_URL' }, () => {
  let sql; const app = (env) => createApp({ sql, auth: null, siteUrl: 'https://test.example.com', log: quiet, env, template: () => readFileSync(join(built[env.SITE_KIND === 'trial' ? 'trial' : 'plain'], 'index.html'), 'utf8') });
  before(() => { sql = connect(process.env.DATABASE_URL, { max: 2 }); }); after(() => sql?.end());
  test('on a trial machine every answer is kept out of search, robots.txt lets nobody in, there is no sitemap, and the pages made for search engines have the bar', async () => {
    const a = app(TRIAL); for (const p of ['/', '/th', '/en/rent/chiang-mai', '/zh/shop/nimman-wheels', '/en/shop/none', '/robots.txt', '/sitemap.xml', '/nope', '/api/health', '/api/config', '/api/nope', '/pay/back/1234.567.890', '/pay/back/x/dates', '/uploads/none.jpg']) assert.equal((await a.request(p)).headers.get('x-robots-tag'), 'noindex, nofollow', p);
    assert.equal(await (await a.request('/robots.txt')).text(), 'User-agent: *\nDisallow: /\n'); assert.equal((await a.request('/sitemap.xml')).status, 404);
    for (const [p, l] of [['/', 'th|en'], ['/th/shop/nimman-wheels', 'th'], ['/en/rent/chiang-mai', 'en'], ['/zh', 'zh'], ['/en/shop/none', 'en']]) { const html = await (await a.request(p)).text(); assert.match(html, new RegExp(`<html lang="(${l})[^"]*" data-site="trial"`), p); assert.match(html, /<body>\s*<div class="trial-bar"/, p); assert.match(html, /<main class="cn-ssr">/, p); }
    /* back from paying there is no page: it goes on to the site's own, which has the bar */
    const back = await a.request('/pay/back/1234.567.890'); assert.deepEqual([back.status, back.headers.get('location')], [302, '/#/booking-payment/1234.567.890?back=pay']);
  });
  test('the real site and a developer’s machine answer as before', async () => {
    for (const env of [REAL, {}]) { const a = app(env); for (const p of ['/th', '/robots.txt', '/api/health', '/nope']) assert.equal((await a.request(p)).headers.get('x-robots-tag'), null, p); assert.match(await (await a.request('/robots.txt')).text(), /^User-agent: \*\nAllow: \/\n[\s\S]*Sitemap: /); const map = await a.request('/sitemap.xml'); assert.equal(map.status, 200); assert.ok(!isTrialPage(await (await a.request('/th')).text())); }
  });
});

/* ---------- at start ---------- */
const start = (file, env) => spawnSync(process.execPath, [join(ROOT, file)], { encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, TRUST_PROXY: '2', STORAGE: 'disk', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', BETTER_AUTH_SECRET: 'x'.repeat(40), SITE_TEMPLATE: join(built.trial, 'index.html'), ...env } });
const NOWHERE = 'postgres://x:x@127.0.0.1:9/x', BOTH = ['server/index.js', 'server/admin/index.js'];
test('where the fee is taken at Beam neither server starts without PAYOUT_SECRET_KEY, and says which setting is missing; the check before a deploy says so too', () => {
  const play = { ...TRIAL, ...BEAM, BEAM_MODE: 'playground' }, live = { ...REAL, ...BEAM, BEAM_MODE: 'live' };
  for (const [file, env] of [[BOTH[0], play], [BOTH[1], play], [BOTH[1], live]]) { const r = start(file, env); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /PAYOUT_SECRET_KEY must be set where FEE_PAYMENTS=beam/, file); }
  const said = (env, service) => checkProductionConfig(env, { service }).errors.filter((m) => /PAYOUT/.test(m)); for (const env of [play, live]) for (const s of ['api', 'admin', 'all']) { assert.equal(said(env, s).length, 1, s); assert.deepEqual(said({ ...env, PAYOUT_SECRET_KEY: KEY }, s), []); } assert.deepEqual(said(REAL, 'api'), []);
  assert.match(read('deploy/docker-compose.yml').split(/^ {2}admin:$/m)[1].split(/^ {2}web:$/m)[0], /FEE_PAYMENTS: /, 'the back office is told who takes the fee');
});
test('PAYOUT_SECRET_KEY set wrongly: neither server starts, and it is named without its value; the back office opens without one', () => {
  for (const file of BOTH) for (const bad of ['canary-not-a-key', Buffer.alloc(16, 9).toString('base64')]) { const r = start(file, { ...TRIAL, ...BEAM, BEAM_MODE: 'playground', PMS_SECRET_KEY: Buffer.alloc(32, 6).toString('base64'), PIN_HASH_KEY: Buffer.alloc(32, 7).toString('base64'), DATABASE_URL: NOWHERE, DATABASE_WORKER_URL: NOWHERE, DATABASE_ADMIN_URL: NOWHERE, PAYOUT_SECRET_KEY: bad }), said = r.stderr + r.stdout; assert.equal(r.status, 1, `${file}: ${said}`); assert.match(said, /PAYOUT_SECRET_KEY must be 32 bytes/, file); assert.ok(!said.includes(bad), file); }
  for (const more of [{}, { PAYOUT_SECRET_KEY: '' }]) { const r = spawnSync(process.execPath, [join(ROOT, BOTH[1])], { encoding: 'utf8', timeout: 4000, env: { PATH: process.env.PATH, TRUST_PROXY: '2', ADMIN_URL: 'https://admin.example.com', BETTER_AUTH_SECRET: 'x'.repeat(40), STORAGE: 'disk', DATABASE_ADMIN_URL: NOWHERE, ADMIN_PORT: '0', ...REAL, ...more } }); assert.match(r.stdout, /หลังบ้าน API/, r.stderr); }
});
test('the real site still does not start with Beam, whatever is set', () => {
  assert.match(read('server/lib/holds.js'), /^const REAL = \[\];$/m); const all = { ...REAL, ...BEAM, BEAM_MODE: 'live', PAYOUT_SECRET_KEY: KEY, PMS_SECRET_KEY: Buffer.alloc(32, 6).toString('base64'), PIN_HASH_KEY: Buffer.alloc(32, 7).toString('base64'), SITE_TEMPLATE: join(built.plain, 'index.html') };
  const r = start(BOTH[0], all); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /No payment provider for the booking fee/); assert.ok(checkProductionConfig(all, { service: 'api' }).errors.some((m) => /^FEE_PAYMENTS /.test(m)));
  const t = checkProductionConfig({ ...TRIAL, ...BEAM, BEAM_MODE: 'playground', PAYOUT_SECRET_KEY: KEY }, { service: 'api' }).errors; assert.deepEqual(t.filter((m) => /FEE_|BEAM|SITE_KIND|PAYOUT/.test(m)), [], 'and a trial machine may');
});
test('a trial machine whose pages do not say so does not start', () => {
  const r = start(BOTH[0], { ...TRIAL, ...BEAM, BEAM_MODE: 'playground', PAYOUT_SECRET_KEY: KEY, SITE_TEMPLATE: join(built.plain, 'index.html') }); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /built without SITE_KIND=trial/);
});

/* ---------- letters ---------- */
test('TRIAL_MAIL_TO: addresses and domains; anything else, or on the real site, stops both servers', () => {
  assert.deepEqual(trialMailTo({ TRIAL_MAIL_TO: ' A@Example.com, @team.example.com ,' }), ['a@example.com', '@team.example.com']); assert.deepEqual(trialMailTo({}), []); for (const bad of ['*', 'example.com', '@', '@com', 'a@b', 'a b@example.com', 'a@example.com;b@example.com', '*@example.com, @']) assert.throws(() => checkTrial({ ...TRIAL, TRIAL_MAIL_TO: bad }), /TRIAL_MAIL_TO must be/, bad);
  for (const file of BOTH) { const r = start(file, { ...REAL, TRIAL_MAIL_TO: 'a@example.com' }); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /TRIAL_MAIL_TO is for a trial machine only/); assert.ok(!r.stderr.includes('a@example.com')); }
  const said = (env, k = 'errors') => checkProductionConfig(env, { service: 'api' })[k].filter((m) => /TRIAL_MAIL_TO/.test(m)).length; assert.deepEqual([said({ ...REAL, TRIAL_MAIL_TO: 'a@example.com' }), said({ ...TRIAL, TRIAL_MAIL_TO: 'x' }), said({ ...TRIAL, TRIAL_MAIL_TO: 'a@example.com' }), said(TRIAL), said(TRIAL, 'warnings'), said(REAL, 'warnings')], [1, 1, 0, 0, 1, 0]);
});
test('a letter goes to an address that is named and to no other, however it is written; without the setting to nobody', async () => {
  const sent = [], real = { 'email.': async (m) => { sent.push(m.to); return 'id'; } }, to = (env, address) => trialSenders(real, env)['email.']({ to: address }, {}), set = { ...TRIAL, TRIAL_MAIL_TO: 'me@example.com,@team.example.com' };
  for (const ok of ['me@example.com', 'ME@Example.com', 'any.one@team.example.com']) assert.equal(await to(set, ok), 'id'); assert.equal(sent.length, 3);
  for (const no of ['you@example.com', 'me@example.com.example.net', 'x@sub.team.example.com', 'x@xteam.example.com', 'you@example.net,me@example.com', 'you@example.net <me@example.com>', '"you@example.net"@team.example.com', '@team.example.com', '', undefined]) await assert.rejects(to(set, no), (e) => e.permanent && /^not sent: a trial machine/.test(e.message), String(no));
  await assert.rejects(to(TRIAL, 'me@example.com'), { permanent: true }); assert.equal(sent.length, 3); assert.equal(trialSenders(real, REAL), real); assert.equal(trialSenders(real, {}), real); await assert.rejects(trialSenders({}, set)['email.']({ to: 'me@example.com' }, {}), /without RESEND_API_KEY/);
});
describe('a letter that may not go', { skip: !process.env.DATABASE_WORKER_URL && 'set DATABASE_WORKER_URL' }, () => {
  test('is given up at once, the row says why, and the sign-in code in it is gone', async () => {
    const worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 }), sent = [], kinds = `email.sign_in_code`;
    try {
      const put = async (to) => (await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${kinds}, 'core.users', ${crypto.randomUUID()}, ${worker.json({ to, code: '482913', expiresAt: new Date(Date.now() + 6e5).toISOString() })}) returning id`)[0].id;
      const no = await put('trial-no@example.net'), yes = await put('trial-yes@example.com'); await worker`update sys.outbox set next_attempt_at = 'infinity' where published_at is null and id <> all(${[no, yes]})`;
      const box = createOutbox({ worker, log: quiet, batch: 50, senders: trialSenders({ 'email.': async (m) => { sent.push(m.to); return 'id'; } }, { ...TRIAL, TRIAL_MAIL_TO: '@example.com' }) }); await box.once(); await box.once();
      assert.equal(sent.length, 1); const [n] = await worker`select published_at, attempts, last_error, payload from sys.outbox where id = ${no}`, [y] = await worker`select published_at from sys.outbox where id = ${yes}`; assert.deepEqual(sent, ['trial-yes@example.com']); assert.ok(y.publishedAt); assert.deepEqual([n.publishedAt, n.attempts, 'code' in n.payload], [null, MAX_ATTEMPTS, false]); assert.match(n.lastError, /^not sent: a trial machine/);
      await worker`update sys.outbox set next_attempt_at = now() where next_attempt_at = 'infinity'`;
    } finally { await worker.end(); }
  });
});

/* ---------- the made-up data ---------- */
const url = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL), NAME = `kr_trial_${process.pid}`, owner = url && `postgres://postgres@${url.host}/`;
describe('deploy/trial-data.sh', { skip: !url && 'set DATABASE_URL' }, () => {
  const psql = (db, args, input) => { const r = spawnSync('psql', ['-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-d', owner + db, ...args], { encoding: 'utf8', input, maxBuffer: 1e8, env: { ...process.env, PGOPTIONS: '-c client_min_messages=error' } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); }, ask = (sql) => psql(NAME, ['-c', sql]);
  const go = (env = {}) => spawnSync('sh', [join(ROOT, 'deploy/trial-data.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_OWNER_URL: owner + NAME, SITE_KIND: 'trial', SITE_HOST: 'test.example.com', ...env } });
  before(() => {   // as a new server is after its first start: every migration, and the base data
    psql('postgres', ['-c', `create database ${NAME}`]); const files = readdirSync(join(ROOT, 'db/migrations')).filter((f) => f.endsWith('.sql')).sort(), shim = psql('postgres', ['-c', "select count(*) from pg_available_extensions where name = 'postgis'"]) === '0';
    if (shim) psql(NAME, ['-f', join(ROOT, 'db/dev/postgis-shim.sql')]); for (const f of files) { let text = read(`db/migrations/${f}`); if (shim && f.startsWith('0000_')) text = text.replace('CREATE EXTENSION IF NOT EXISTS postgis;', '').replaceAll('geography(Point,4326)', 'geography'); psql(NAME, ['-1', '-f', '-'], text); }
    psql(NAME, ['-f', join(ROOT, 'db/seed/reference.sql')]);
  });
  after(() => { psql('postgres', ['-c', `drop database if exists ${NAME} with (force)`]); });
  test('only on a trial machine, never at the real site’s address, and only while there is no shop; all of it or nothing', () => {
    for (const env of [{ SITE_KIND: '' }, { SITE_KIND: 'real' }, { SITE_HOST: 'kickrent.com' }, { SITE_HOST: 'WWW.KickRent.com.' }, { PUBLIC_URL: 'https://kickrent.com/' }]) { const r = go(env); assert.equal(r.status, 1); assert.match(r.stderr, /^หยุด: /); } assert.equal(ask('select count(*) from shop.shops'), '0');
    const cities = ask('select count(*) from catalog.cities'), r = go(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /ใส่ข้อมูลสมมติแล้ว: 16 ร้าน \d+ คัน 10 ทริป/); assert.equal(ask('select count(*) from catalog.cities'), cities);
    const n = ask('select count(*) from booking.bookings'), again = go(); assert.equal(again.status, 1); assert.match(again.stderr, /มีร้านอยู่แล้ว ไม่ได้ใส่อะไร/); assert.equal(ask('select count(*) from booking.bookings'), n);
  });
  test('nothing in it can be taken for a real shop, rings a real phone or opens the back office', () => {
    assert.equal(ask("select count(*) from shop.shops where name_th not like '%(ทดลอง)' or name_en not like '%(Test)'"), '0'); assert.equal(ask('select count(*) from core.platform_staff'), '0'); assert.equal(ask("select count(*) from core.users where email !~ '@example\\.com$'"), '0');
    const phones = ask('select phone from shop.shops union select phone from core.users union select phone from shop.applications union select phone from booking.booking_guests').split('\n').filter(Boolean); assert.ok(phones.length > 20); for (const p of phones) assert.match(p, /^(\+661|01)\d+$/);
  });
  test('and then the command of the opening day, as the guide has it: looked at first, then every shop at 0%, and the bookings as they were', () => {
    const run = (...args) => spawnSync('sh', [join(ROOT, 'deploy/launch-commission.sh'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_OWNER_URL: owner + NAME, PGOPTIONS: '-c client_min_messages=error' } }), rates = () => ask('select distinct commission_rate::float8 from shop.shops order by 1'), booked = ask('select md5(string_agg(id::text || commission_rate, chr(44) order by id)) from booking.bookings'), was = rates();
    assert.notEqual(was, '0'); let r = run(); assert.equal(r.status, 0, r.stderr); assert.equal(rates(), was, 'nothing is kept of a rehearsal'); r = run('--apply'); assert.equal(r.status, 0, r.stderr); assert.equal(rates(), '0'); assert.equal(ask('select md5(string_agg(id::text || commission_rate, chr(44) order by id)) from booking.bookings'), booked); assert.notEqual(run('--apply').status, 0, 'once');
  });
});

/* ---------- Caddy ---------- */
const CADDY = process.env.CADDY || 'caddy', has = spawnSync(CADDY, ['version']).status === 0;
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
describe('Caddy in front of the pages', { skip: !has && 'set CADDY (the caddy program)' }, () => {
  const started = []; let api;
  const open = async (dist, name) => {
    const port = await freePort(), home = join(dir, `caddy-${name}`), file = join(dir, `Caddyfile-${name}`), at = `127.0.0.1:${api.address().port}`;
    writeFileSync(file, read('deploy/Caddyfile').replaceAll('api:8787', at).replaceAll('admin:8789', at).replaceAll('/srv/dist', dist));
    const p = spawn(CADDY, ['run', '--config', file, '--adapter', 'caddyfile'], { stdio: 'ignore', env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, SITE_HOST: `test.localhost:${port}`, ADMIN_HOST: `test-admin.localhost:${port}`, PARTNER_HOST: `test-partner.localhost:${port}`, PARTNER_URL: 'https://test-partner.example.com' } }); started.push(p);
    const get = (host, path) => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port, path, headers: { host: `${host}.localhost:${port}` } }, (r) => { let text = ''; r.on('data', (d) => { text += d; }).on('end', () => ok({ status: r.statusCode, text, tags: r.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === 'x-robots-tag').length, tag: r.headers['x-robots-tag'] })); }).on('error', no); });
    for (let i = 0; i < 100; i++) { if (await get('test', '/boot.js').then((r) => r.status === 200, () => false)) return get; await new Promise((ok) => { setTimeout(ok, 50); }); } throw new Error('Caddy did not start');
  };
  before(async () => { api = http.createServer((q, r) => { r.writeHead(q.url.includes('nope') ? 404 : 200, { 'content-type': 'text/plain', ...(q.url.startsWith('/pay/back') && { 'x-robots-tag': 'noindex' }) }); r.end(`API ${q.url}`); }); await new Promise((ok) => { api.listen(0, '127.0.0.1', ok); }); });
  after(async () => { for (const p of started) { const gone = new Promise((ok) => { p.once('exit', ok); }); p.kill(); await gone; } api?.closeAllConnections(); api?.close(); });
  const ALL = [['test', ['/', '/th', '/api/health', '/api/nope', '/robots.txt', '/boot.js', '/guide/', '/guide', '/nope', '/pay/back/1', '/partner/', '/admin', '/api/admin/x', '/trial.caddy']], ['test-partner', ['/', '/robots.txt', '/boot.js', '/api/partner/x', '/sitemap.xml', '/partner/x', '/trial.caddy']], ['test-admin', ['/', '/admin/', '/robots.txt', '/api/admin/x', '/api/x', '/api/webhooks/payments', '/nope', '/trial.caddy']]];
  test('a trial machine: every answer of all three sites says it once, and each robots.txt lets nobody in', async () => {
    const get = await open(built.trial, 'trial'); for (const [host, paths] of ALL) for (const p of paths) { const r = await get(host, p); assert.deepEqual([r.tag, r.tags], ['noindex, nofollow', 1], `${host} ${p} ${r.status}`); if (p === '/trial.caddy') assert.doesNotMatch(r.text, /made by npm/); }
    for (const h of ['test-partner', 'test-admin']) assert.equal((await get(h, '/robots.txt')).text, 'User-agent: *\nDisallow: /\n', h); for (const [h, p] of [['test-partner', '/'], ['test-partner', '/any/thing'], ['test-admin', '/admin/'], ['test', '/guide/'], ['test', '/nope']]) assert.match((await get(h, p)).text, /<div class="trial-bar"/, `${h} ${p}`);
  });
  test('the real site: the same file, and nothing of it', async () => {
    const get = await open(built.plain, 'plain'); for (const [host, paths] of ALL) for (const p of paths) if (!p.startsWith('/pay/back')) assert.equal((await get(host, p)).tag, undefined, `${host} ${p}`); assert.equal((await get('test-admin', '/robots.txt')).status, 404); assert.equal((await get('test', '/trial.caddy')).status, 404);
  });
});
