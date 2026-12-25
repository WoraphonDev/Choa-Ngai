/* The back office's own address (ADMIN_URL, lib/admin-site.js): production does not start without it, on either server. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { createAdminApp } from '../admin/app.js';
import { adminOriginFrom } from '../lib/admin-site.js';

const SITE = 'https://example.com', ADMIN = 'https://admin.example.com';

test('ADMIN_URL: needed in production, and a host name of its own', () => {
  assert.equal(adminOriginFrom({}), null);   // a developer's machine
  assert.throws(() => adminOriginFrom({ NODE_ENV: 'production' }), /ADMIN_URL must be set in production/);
  assert.throws(() => adminOriginFrom({ NODE_ENV: 'production', ADMIN_URL: '  ' }), /ADMIN_URL must be set in production/);
  assert.equal(adminOriginFrom({ NODE_ENV: 'production', ADMIN_URL: ADMIN, PUBLIC_URL: SITE }), ADMIN);
  for (const bad of ['admin.example.com', 'ftp://admin.example.com']) assert.throws(() => adminOriginFrom({ ADMIN_URL: bad }), /ADMIN_URL must be an address/, bad);
  assert.throws(() => adminOriginFrom({ NODE_ENV: 'production', ADMIN_URL: `${SITE}/admin/`, PUBLIC_URL: SITE }), /different host names/);
});

test('the back office app itself refuses production without the address', () => {
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try { assert.throws(() => createAdminApp({ db: null, secret: 'x'.repeat(40), storage: {}, adminUrl: '' }), /ADMIN_URL must be set in production/); }
  finally { if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was; }
});

const start = (file, env) => new Promise((done) => {
  const p = spawn(process.execPath, [file], { cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', BETTER_AUTH_SECRET: 'x'.repeat(40), ...env } });
  let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
  const t = setTimeout(() => p.kill('SIGKILL'), 20000);
  p.on('close', (code) => { clearTimeout(t); done({ code, text }); });
});
test('neither server starts in production without ADMIN_URL, and each says what to set', async () => {
  const db = 'postgres://x:x@127.0.0.1:1/x';
  const [api, admin] = await Promise.all([start('server/index.js', { BETTER_AUTH_URL: SITE, PARTNER_URL: 'https://partner.example.com', DATABASE_URL: db, DATABASE_WORKER_URL: db, PORT: '0' }),
    start('server/admin/index.js', { DATABASE_ADMIN_URL: db, ADMIN_PORT: '0' })]);
  for (const out of [api, admin]) { assert.equal(out.code, 1, out.text); assert.match(out.text, /ADMIN_URL must be set in production/); }
});

test('the config check and docker compose ask for it', () => {
  const errors = (env, service) => checkProductionConfig({ NODE_ENV: 'production', PUBLIC_URL: SITE, BETTER_AUTH_URL: SITE, PARTNER_URL: 'https://partner.example.com', PASSKEY_RP_ID: 'example.com', ...env }, { service }).errors.filter((e) => /(?<!DATABASE_)ADMIN_URL/.test(e));
  for (const service of ['api', 'admin']) { assert.deepEqual(errors({}, service), ['Missing ADMIN_URL']); assert.deepEqual(errors({ ADMIN_URL: ADMIN }, service), []); }
  assert.match(errors({ ADMIN_URL: SITE }, 'api')[0], /another host name/);
  assert.equal(readFileSync(new URL('../../deploy/docker-compose.yml', import.meta.url), 'utf8').match(/ ADMIN_URL: \$\{ADMIN_URL:\?/g).length, 2);
});
