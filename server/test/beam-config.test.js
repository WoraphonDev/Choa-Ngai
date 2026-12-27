/* Which machine may use which payment provider (server/lib/site-kind.js, server/pay/provider.js), and where its keys may be: the
   containers' settings, the image and the built pages. Values are made up, and no test here has a network. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { feePaymentsFrom, feeProvider, trialPay } from '../lib/holds.js';
import { siteKind } from '../lib/site-kind.js';
import { payProblems, payProvider } from '../pay/provider.js';

const ROOT = new URL('../../', import.meta.url), read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const KEYS = { BEAM_MERCHANT_ID: 'made-up-merchant', BEAM_API_KEY: 'made-up-for-a-test', BEAM_WEBHOOK_KEY: randomBytes(32).toString('base64') };
const LIVE = { FEE_PAYMENTS: 'beam', BEAM_MODE: 'live', ...KEYS }, PLAY = { FEE_PAYMENTS: 'beam', BEAM_MODE: 'playground', ...KEYS }, MOCK = { FEE_PAYMENTS: 'beam-mock' }, TRIAL = { SITE_KIND: 'trial', NODE_ENV: 'production', PUBLIC_URL: 'https://trial.example.com' };
const opens = async (env) => { try { return !!(await payProvider(env, { fetch: () => { throw new Error('asked'); } })); } catch (e) { assert.match(e.message, /^The payment provider is not opened/); return false; } };
const ADDRESSES = ['PUBLIC_URL', 'BETTER_AUTH_URL', 'PARTNER_URL', 'ADMIN_URL', 'SITE_HOST', 'PARTNER_HOST', 'ADMIN_HOST', 'VITE_SITE_URL', 'TRUSTED_ORIGINS'];

test('a machine is the real one as soon as one of its addresses says so, whichever', () => {
  assert.equal(siteKind({}), 'dev'); assert.equal(siteKind({ PUBLIC_URL: 'http://localhost:5192', TRUSTED_ORIGINS: 'http://127.0.0.1:5180,http://admin.localhost:5180' }), 'dev'); assert.equal(siteKind({ NODE_ENV: 'production' }), 'real');
  for (const k of ADDRESSES) for (const v of ['https://kickrent.com', 'https//kickrent.com', 'https://partner.kickrent.com/', 'HTTPS://KickRent.com', 'https://kickrent.com.', 'kickrent.com', 'www.kickrent.com:443', 'https://other.kickrent.com']) assert.equal(siteKind({ [k]: v }), 'real', `${k} ${v}`);
  assert.equal(siteKind({ TRUSTED_ORIGINS: 'http://localhost:1, https://kickrent.com' }), 'real'); for (const v of ['https://kickrent.com.example', 'https://notkickrent.com', 'https://example.com/kickrent.com']) assert.equal(siteKind({ PUBLIC_URL: v }), 'dev', v);
});
test('a trial machine says so, and never at an address customers use; another word is no kind of machine', () => {
  assert.equal(siteKind(TRIAL), 'trial'); assert.equal(siteKind({ ...TRIAL, PUBLIC_URL: 'https://trial.kickrent.com', ADMIN_URL: 'https://admin-trial.kickrent.com' }), 'trial');
  for (const k of ADDRESSES) for (const h of ['kickrent.com', 'www.kickrent.com', 'partner.kickrent.com', 'admin.kickrent.com', 'ADMIN.KICKRENT.COM', 'kickrent.com.']) for (const v of [`https://${h}`, h]) assert.equal(siteKind({ ...TRIAL, [k]: v }), 'unknown', `${k} ${v}`);
  for (const v of ['https://', 'https//trial.example.com', '//x', 'a b']) assert.equal(siteKind({ ...TRIAL, ADMIN_URL: v }), 'unknown', `cannot be read: ${v}`); for (const v of ['Trial', 'trail', 'real', 'dev', 'true', '1', 'staging']) for (const e of [{}, { NODE_ENV: 'production' }]) { assert.equal(siteKind({ ...e, SITE_KIND: v }), 'unknown', v); assert.throws(() => feePaymentsFrom({ ...e, SITE_KIND: v, FEE_PAYMENTS: 'simulate' }), /SITE_KIND/); }
});
test('real money on the real site only, and nothing else there; the pretend one on a developer’s machine only', async () => {
  const real = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com' }, named = { PUBLIC_URL: 'https://kickrent.com' }, dev = {}, lost = { SITE_KIND: 'trail' };
  for (const [what, env, yes] of [['live real', { ...LIVE, ...real }, true], ['live by address', { ...LIVE, ...named }, true], ['live trial', { ...LIVE, ...TRIAL }, false], ['live dev', { ...LIVE, ...dev }, false], ['live lost', { ...LIVE, ...real, ...lost }, false],
    ['play real', { ...PLAY, ...real }, false], ['play by address', { ...PLAY, ...named }, false], ['play trial', { ...PLAY, ...TRIAL }, true], ['play dev', { ...PLAY, ...dev }, true], ['play lost', { ...PLAY, ...lost }, false],
    ['mock real', { ...MOCK, ...real }, false], ['mock by address', { ...MOCK, ...named }, false], ['mock trial', { ...MOCK, ...TRIAL }, false], ['mock dev', { ...MOCK, ...dev }, true], ['mock lost', { ...MOCK, ...lost }, false], ['mock with a mode', { ...MOCK, BEAM_MODE: 'playground' }, false]]) assert.equal(await opens(env), yes, what);
  for (const k of ADDRESSES) { assert.equal(await opens({ ...MOCK, [k]: 'https://kickrent.com' }), false, k); assert.equal(await opens({ ...PLAY, [k]: 'https://kickrent.com' }), false, k); }
});
test('a word spelt wrong, or a key missing or not a key, opens nothing, and the value is not repeated', async () => {
  for (const x of [{ FEE_PAYMENTS: 'Beam' }, { FEE_PAYMENTS: 'beam_mock' }, { FEE_PAYMENTS: 'stripe' }, { BEAM_MODE: '' }, { BEAM_MODE: 'Live' }, { BEAM_MODE: 'test' }, { BEAM_MODE: 'mock' }, { BEAM_MERCHANT_ID: '' }, { BEAM_MERCHANT_ID: 'a:b12345' }, { BEAM_API_KEY: '' }, { BEAM_API_KEY: 'with a space' }, { BEAM_API_KEY: 'two\nlines-of-key' }, { BEAM_WEBHOOK_KEY: '' }, { BEAM_WEBHOOK_KEY: 'c2hvcnQ=' }, { BEAM_WEBHOOK_KEY: 'not base64 at all!!' }, { BEAM_WEBHOOK_KEY_OLD: 'zzz-canary-zzz' }]) {
    const env = { ...PLAY, ...x }; assert.equal(await opens(env), false, JSON.stringify(x)); const [v] = Object.values(x), text = payProblems(env).join(); assert.ok(text.length > 5); for (const secret of [KEYS.BEAM_API_KEY, KEYS.BEAM_WEBHOOK_KEY, ...(v.length > 7 ? [v] : [])]) assert.ok(!text.includes(secret));
  }
  for (const env of [{}, { FEE_PAYMENTS: '' }, { FEE_PAYMENTS: 'simulate' }]) assert.equal(await payProvider(env), null);
});
test('Beam itself takes no fee yet on the real site; the pretend one does on a developer’s machine alone, and simulate as before', () => {
  for (const env of [{ ...LIVE, NODE_ENV: 'production' }, { ...MOCK, ...TRIAL }, { ...MOCK, NODE_ENV: 'production' }, { ...MOCK, BEAM_MODE: 'live' }]) assert.equal(feeProvider(env), null); assert.equal(feeProvider(PLAY), 'beam', 'its trial system, on a developer’s machine: no real money'); assert.equal(feeProvider(MOCK), 'beam-mock'); assert.equal(feeProvider({ FEE_PAYMENTS: 'simulate' }), 'simulate'); assert.equal(feeProvider({ FEE_PAYMENTS: 'simulate', ...TRIAL }), null, 'nothing is pretended on a trial machine'); assert.throws(() => feePaymentsFrom(TRIAL), /No payment provider/);
  const js = (dir) => readdirSync(new URL(dir, ROOT), { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.m?js$/.test(f.name)).map((f) => `${f.parentPath ?? f.path}/${f.name}`);
  const uses = js('server').filter((f) => !f.includes('/test/') && !f.includes('/server/pay/')).filter((f) => /pay\/(provider|beam)|mock-beam/.test(readFileSync(f, 'utf8'))); assert.deepEqual(uses.map((f) => f.split('/').slice(-2).join('/')), ['server/index.js', 'lib/holds.js'], 'opened at start and handed on; the settings are looked at before a booking is taken'); assert.doesNotMatch(readFileSync(new URL('server/lib/holds.js', ROOT), 'utf8'), /payProvider|createBeam/);
  for (const f of ['links', 'settle', 'runner', 'webhook']) assert.doesNotMatch(read(`server/pay/${f}.js`), /beam\.js|'beam/i, `${f}: any provider would do`);
  const names = [...js('server').filter((f) => !f.includes('/test/')), ...js('src')].filter((f) => /beamcheckout|x-beam-/i.test(readFileSync(f, 'utf8'))); assert.deepEqual(names.map((f) => f.split('/').slice(-2).join('/')), ['pay/beam.js'], 'one file knows Beam');
  assert.match(read('scripts/try.sh'), /FEE_PAYMENTS=beam-mock/); assert.doesNotMatch(read('scripts/try.sh'), /BEAM_|FEE_PAYMENTS=beam /, 'the owner’s own copy to try: pretended, whatever is set on the computer');
});
test('Beam’s trial system takes fees on a trial machine and a developer’s and nowhere else, and nothing real by any setting', async () => {
  for (const env of [PLAY, { ...PLAY, ...TRIAL }, { ...PLAY, SITE_KIND: 'trial' }]) assert.deepEqual([feeProvider(env), feePaymentsFrom(env), trialPay(env)], ['beam', 'beam', true]); const real = [{ NODE_ENV: 'production' }, { PUBLIC_URL: 'https://kickrent.com' }, { BETTER_AUTH_URL: 'https://www.kickrent.com' }, { ADMIN_URL: 'https://admin.kickrent.com' }, { TRUSTED_ORIGINS: 'https://partner.kickrent.com' }];
  const shut = [...real.map((x) => ({ ...PLAY, ...x })), { ...PLAY, ...TRIAL, ADMIN_URL: 'https://admin.kickrent.com' }, { ...PLAY, SITE_KIND: 'dev' }, ...[{}, TRIAL, { SITE_KIND: 'trial' }, ...real].map((x) => ({ ...LIVE, ...x })), ...['', 'Live', 'PLAYGROUND', 'mock', 'play'].map((m) => ({ ...PLAY, BEAM_MODE: m })), ...Object.keys(KEYS).flatMap((k) => ['', 'x'].map((v) => ({ ...PLAY, [k]: v }))), { ...PLAY, FEE_PAYMENTS: 'Beam' }];
  for (const env of shut) { const what = JSON.stringify({ ...env, ...Object.fromEntries(Object.keys(KEYS).map((k) => [k, !!env[k]])) }); assert.equal(feeProvider(env), null, what); assert.equal(trialPay(env), false, what); }
  /* keys of the real system, and a page that is not the trial's: asked for at the trial's address alone, and there is no link */
  const at = [], no = async (url) => { at.push(new URL(url).hostname); return new Response(JSON.stringify({ error: { errorCode: 'INVALID_CREDENTIALS_ERROR' } }), { status: 401 }); }, want = { reference: '01900000-0000-7000-8000-000000000001', key: 'k'.repeat(20), amount: 3000, expiresAt: new Date(Date.now() + 9e5), returnUrl: 'http://localhost/' };
  await assert.rejects((await payProvider(PLAY, { fetch: no })).createLink(want), { code: 'INVALID_CREDENTIALS_ERROR', kind: 'refused' }); assert.deepEqual(at, ['playground.api.beamcheckout.com']);
  for (const host of ['pay.beamcheckout.com', 'playground-pay.beamcheckout.com.example.com', 'example.com']) await assert.rejects((await payProvider(PLAY, { fetch: async () => new Response(JSON.stringify({ id: 'linkabc1', url: `https://${host}/m/linkabc1` }), { status: 201 }) })).createLink(want), { code: 'bad_answer' }, host);
});
/* the day Beam may take fees its name is put in REAL (lib/holds.js). These say what happens then; it is not there now */
test('with Beam allowed to take fees: right settings open, wrong ones stop a real and a trial site, and a developer’s machine goes on without', () => {
  const then = ['beam'], real = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com' }; assert.match(read('server/lib/holds.js'), /^const REAL = \[\];$/m, 'not yet');
  for (const [what, env] of [['live real', { ...LIVE, ...real }], ['play trial', { ...PLAY, ...TRIAL }], ['play dev', PLAY]]) { assert.equal(feePaymentsFrom(env, then), 'beam', what); assert.equal(feeProvider(env, then), 'beam'); if (what === 'live real') assert.throws(() => feePaymentsFrom(env), /No payment provider/, `${what} today`); }
  for (const [what, env] of [['live on trial', { ...LIVE, ...TRIAL }], ['playground on real', { ...PLAY, ...real }], ['mock on real', { ...MOCK, ...real }], ['mock on trial', { ...MOCK, ...TRIAL }], ...Object.keys(KEYS).flatMap((k) => [[`${k} real`, { ...LIVE, ...real, [k]: '' }], [`${k} trial`, { ...PLAY, ...TRIAL, [k]: 'x' }]]), ['no mode', { ...LIVE, ...real, BEAM_MODE: '' }], ['spelt wrong', { ...LIVE, ...real, FEE_PAYMENTS: 'Beam' }]]) {
    for (const list of [then, undefined]) assert.throws(() => feePaymentsFrom(env, list), (e) => /set wrong/.test(e.message) && ![KEYS.BEAM_API_KEY, KEYS.BEAM_WEBHOOK_KEY].some((v) => e.message.includes(v)), what); assert.equal(feeProvider(env, then), null); }
  for (const env of [{ ...PLAY, BEAM_API_KEY: '' }, { ...LIVE }, { FEE_PAYMENTS: 'Beam' }]) assert.equal(feePaymentsFrom(env, then), null, 'a developer’s machine');
});
test('the API itself, started with a provider set wrong on a real or a trial site: it stops, with no value in what it says', () => {
  const base = { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', STORAGE: 'disk', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', BETTER_AUTH_SECRET: 'x'.repeat(40) };
  for (const env of [{ ...LIVE, BEAM_API_KEY: '' }, { ...PLAY }, { ...MOCK }, { ...LIVE, ...TRIAL }, { ...PLAY, ...TRIAL, BEAM_WEBHOOK_KEY: 'zzz-canary-zzz' }]) { const r = spawnSync(process.execPath, [fileURLToPath(new URL('server/index.js', ROOT))], { encoding: 'utf8', timeout: 20000, env: { ...base, ...env } }); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /The payment provider is set wrong/); assert.doesNotMatch(r.stderr + r.stdout, /canary|made-up-for-a-test/); }
});
test('both servers stop at a SITE_KIND that is not one, before anything opens', () => {
  for (const file of ['server/index.js', 'server/admin/index.js']) for (const env of [{ SITE_KIND: 'trail' }, { SITE_KIND: 'trial', ADMIN_URL: 'https://admin.kickrent.com' }]) {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL(file, ROOT))], { encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', STORAGE: 'disk', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', BETTER_AUTH_SECRET: 'x'.repeat(40), ...env } }); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /SITE_KIND is empty or "trial"/, file); }
});
test('the check before a deploy says what is wrong with them, without a value; the back office may hold none', () => {
  const said = (env, service = 'api') => checkProductionConfig({ NODE_ENV: 'production', ...env }, { service }), about = (r) => r.errors.filter((m) => /BEAM_|SITE_KIND/.test(m));
  assert.deepEqual(about(said(LIVE)), []); assert.deepEqual(about(said({ ...PLAY, ...TRIAL })), []); assert.equal(about(said(PLAY)).length, 1); assert.equal(about(said({ ...LIVE, ...TRIAL })).length, 1); assert.equal(about(said({ FEE_PAYMENTS: 'beam' })).length, 4); assert.equal(about(said({ SITE_KIND: 'trail' })).length, 1); assert.equal(about(said({ SITE_KIND: 'trail' }, 'admin')).length, 1); assert.ok(said(KEYS).warnings.some((m) => /BEAM_\* is set and not used/.test(m)));
  assert.ok(said(MOCK).errors.some((m) => /^FEE_PAYMENTS /.test(m))); for (const k of ['BEAM_MODE', 'BEAM_MERCHANT_ID', 'BEAM_API_KEY', 'BEAM_WEBHOOK_KEY', 'BEAM_WEBHOOK_KEY_OLD']) assert.ok(said({ [k]: 'canary-value-1' }, 'admin').errors.includes(`${k} must not be set in the back office container`), k);
  assert.doesNotMatch(JSON.stringify([said({ ...LIVE, ...TRIAL }), said(LIVE, 'admin'), said({ ...LIVE, BEAM_WEBHOOK_KEY_OLD: 'canary-value-1' })]), new RegExp(`made-up|canary|${KEYS.BEAM_WEBHOOK_KEY.replaceAll(/[+/]/g, '.')}`));
});
test('only the API’s container is given Beam’s keys, no page is built with them, and the pretend one is in no image', () => {
  const yml = read('deploy/docker-compose.yml'), parts = Object.fromEntries(yml.split(/^ {2}(?=[a-z]+:$)/m).map((p) => [p.match(/^([a-z]+):/)?.[1], p])); assert.ok(parts.api && parts.admin && parts.web && parts.migrate);
  for (const [name, text] of Object.entries(parts)) assert.equal((text.match(/^ +BEAM_[A-Z_]+:/gm) ?? []).length, name === 'api' ? 5 : 0, name); assert.equal((yml.match(/BEAM_[A-Z_]+: /g) ?? []).length, 5); for (const s of ['api', 'admin']) assert.match(parts[s], /SITE_KIND: \$\{SITE_KIND:-\}/);
  const docker = read('Dockerfile'); assert.doesNotMatch(docker, /BEAM_/); assert.ok(!docker.split('\n').some((l) => /^COPY/.test(l) && /mock-beam/.test(l))); assert.match(read('.dockerignore'), /^mock-beam$/m);
  assert.doesNotMatch(read('server/pay/provider.js') + read('server/index.js') + read('server/app.js'), /^import .*mock-beam/m); assert.match(read('server/index.js'), /feePayments === 'beam-mock' \? \(await import\('\.\.\/mock-beam\/page\.js'\)\)/); assert.match(read('server/pay/provider.js'), /await import\('\.\.\/\.\.\/mock-beam\/core\.js'\)/);
  for (const f of ['vite.config.js', 'csp.config.js', 'index.html', 'partner/index.html', 'admin/index.html']) assert.doesNotMatch(read(f), /BEAM_|mock-beam/, f); for (const f of ['.env.example', 'deploy/.env.example']) assert.ok([...read(f).matchAll(/^BEAM_[A-Z_]+=(.*)$/gm)].length === 5 && [...read(f).matchAll(/^BEAM_[A-Z_]+=(.*)$/gm)].every((m) => m[1] === ''), `${f}: names, and no values`);
});
