/* Codex: production config checks do not expose values. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';

/* until there is a payment provider for the booking fee, no setting of the API is complete (0088, server/lib/holds.js): that one
   is checked by itself below, and left out here */
const FEE = /^FEE_PAYMENTS /;
const others = ({ errors }) => { assert.equal(errors.filter((m) => FEE.test(m)).length, 1); return errors.filter((m) => !FEE.test(m)); };
test('the booking fee has nobody to take it yet: refused, pretending to pay above all', () => {
  for (const FEE_PAYMENTS of [undefined, '', 'simulate', 'beam']) assert.equal(checkProductionConfig({ NODE_ENV: 'production', FEE_PAYMENTS }, { service: 'api' }).errors.filter((m) => FEE.test(m)).length, 1);
  assert.equal(checkProductionConfig({ NODE_ENV: 'production' }, { service: 'admin' }).errors.filter((m) => FEE.test(m)).length, 0);   // the back office takes no bookings
});

test('development config is rejected without exposing values', () => {
  const result = checkProductionConfig({ NODE_ENV: 'development', DEV_LOGIN: '1', BETTER_AUTH_SECRET: 'secret-value' });
  assert.ok(result.errors.some((s) => s.includes('DEV_LOGIN')));
  assert.ok(!JSON.stringify(result).includes('secret-value'));
});

test('valid production configuration passes structural checks', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const env = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com', BETTER_AUTH_URL: 'https://example.com', PARTNER_URL: 'https://partner.example.com',
    ADMIN_URL: 'https://admin.example.com', PASSKEY_RP_ID: 'example.com', BETTER_AUTH_SECRET: 'x'.repeat(32),
    PMS_SECRET_KEY: key, PIN_HASH_KEY: key, DATABASE_URL: 'postgres://db/app', DATABASE_WORKER_URL: 'postgres://db/worker',
    DATABASE_ADMIN_URL: 'postgres://db/admin', STORAGE: 's3', S3_ENDPOINT: 'https://storage.example.com',
    S3_BUCKET: 'public', S3_PRIVATE_BUCKET: 'private', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'key',
    UPLOAD_PUBLIC_URL: 'https://files.example.com', TRUST_PROXY: '2', ADMIN_S3_ACCESS_KEY_ID: 'admin-id', ADMIN_S3_SECRET_ACCESS_KEY: 'admin-key' };
  assert.deepEqual(others(checkProductionConfig(env)), []);
  assert.ok(checkProductionConfig({ ...env, PASSKEY_RP_ID: 'other.com' }).errors.length);
  const invalidEndpoint = checkProductionConfig({ ...env, S3_ENDPOINT: 'invalid-secret-value' });
  assert.ok(invalidEndpoint.errors.some((message) => message.includes('S3_ENDPOINT')));
  assert.ok(!JSON.stringify(invalidEndpoint).includes('invalid-secret-value'));
  assert.ok(checkProductionConfig({ ...env, S3_ENDPOINT: 'ftp://storage.example.com' }).errors.length);
  assert.deepEqual(others(checkProductionConfig({ ...env, S3_ENDPOINT: 'http://storage:9000' })), []);
  /* the template of the pages search engines read (CN-56): not set, or a built page of this site */
  assert.ok(checkProductionConfig({ ...env, SITE_TEMPLATE: '/no/such/index.html' }).errors.some((m) => m.includes('SITE_TEMPLATE')));
  assert.ok(checkProductionConfig({ ...env, SITE_TEMPLATE: new URL('../../package.json', import.meta.url).pathname.replaceAll('%20', ' ') }).errors.some((m) => m.includes('id="app"')));
  assert.deepEqual(others(checkProductionConfig({ ...env, SITE_TEMPLATE: new URL('../../index.html', import.meta.url).pathname.replaceAll('%20', ' ') })), []);
  const email = { ...env, RESEND_API_KEY: 'test-email-key' };
  assert.ok(checkProductionConfig(email).errors.some((message) => message.includes('MAIL_FROM')));
  assert.deepEqual(others(checkProductionConfig({ ...email, MAIL_FROM: 'billing@example.com' })), []);
});

test('QA L15 M15 · the proxy count, a private PMS, Stripe keys, invoice settings, and each container holding only its own', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const env = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com', BETTER_AUTH_URL: 'https://example.com', PARTNER_URL: 'https://partner.example.com',
    ADMIN_URL: 'https://admin.example.com', PASSKEY_RP_ID: 'example.com', BETTER_AUTH_SECRET: 'x'.repeat(32),
    PMS_SECRET_KEY: key, PIN_HASH_KEY: key, DATABASE_URL: 'postgres://db/app', DATABASE_WORKER_URL: 'postgres://db/worker',
    STORAGE: 's3', S3_ENDPOINT: 'https://storage.example.com', S3_BUCKET: 'public', S3_PRIVATE_BUCKET: 'private',
    S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'key', UPLOAD_PUBLIC_URL: 'https://files.example.com', TRUST_PROXY: '2' };
  const has = (e, word, opts) => checkProductionConfig(e, opts).errors.some((m) => m.includes(word));
  assert.deepEqual(others(checkProductionConfig(env, { service: 'api' })), []);
  assert.ok(has({ ...env, TRUST_PROXY: '' }, 'TRUST_PROXY', { service: 'api' }));
  assert.ok(has({ ...env, PMS_ALLOW_PRIVATE: '1' }, 'PMS_ALLOW_PRIVATE', { service: 'api' }));
  assert.ok(has({ ...env, DATABASE_ADMIN_URL: 'postgres://db/admin' }, 'DATABASE_ADMIN_URL', { service: 'api' }));
  assert.ok(has({ ...env, STRIPE_CHECKOUT_KEY: 'sk_test_x', STRIPE_CHECKOUT_MODE: 'test' }, 'live keys', { service: 'api' }));
  assert.ok(has({ ...env, STRIPE_CHECKOUT_KEY: 'sk_test_x', STRIPE_CHECKOUT_MODE: 'live' }, 'not a live key', { service: 'api' }));
  assert.ok(!JSON.stringify(checkProductionConfig({ ...env, STRIPE_CHECKOUT_KEY: 'sk_test_secretvalue', STRIPE_CHECKOUT_MODE: 'live' })).includes('secretvalue'));
  const admin = { NODE_ENV: 'production', ADMIN_URL: 'https://admin.example.com', BETTER_AUTH_SECRET: 'x'.repeat(32), DATABASE_ADMIN_URL: 'postgres://db/admin', TRUST_PROXY: '2',
    STORAGE: 's3', S3_ENDPOINT: 'https://storage.example.com', S3_BUCKET: 'public', S3_PRIVATE_BUCKET: 'private', S3_ACCESS_KEY_ID: 'admin-id', S3_SECRET_ACCESS_KEY: 'admin-key', UPLOAD_PUBLIC_URL: 'https://files.example.com' };
  assert.deepEqual(checkProductionConfig(admin, { service: 'admin' }).errors, []);
  assert.ok(has({ ...admin, TRUST_PROXY: '' }, 'TRUST_PROXY', { service: 'admin' }));
  assert.equal(checkProductionConfig({ ...env, DATABASE_ADMIN_URL: 'postgres://db/admin', TRUST_PROXY: '' }).errors.filter((m) => m.includes('TRUST_PROXY')).length, 1);   // the whole file: said once
  assert.ok(has({ ...admin, PIN_HASH_KEY: key }, 'PIN_HASH_KEY', { service: 'admin' }));
  assert.ok(has({ ...admin, DATABASE_URL: 'postgres://db/app' }, 'DATABASE_URL', { service: 'admin' }));
  assert.ok(has({ ...admin, INVOICE_ISSUER_NAME: 'x' }, 'incomplete', { service: 'admin' }));
  const invoice = { ...admin, INVOICE_ISSUER_NAME: 'บริษัท', INVOICE_ISSUER_ADDRESS: 'เชียงใหม่', INVOICE_ISSUER_TAX_ID: '0105555555555', INVOICE_VAT_BPS: '700' };
  assert.ok(has(invoice, 'INVOICE_CHROMIUM', { service: 'admin' }));
  assert.deepEqual(checkProductionConfig({ ...invoice, INVOICE_CHROMIUM: '/usr/bin/chromium' }, { service: 'admin' }).errors, []);
  assert.ok(has({ ...invoice, INVOICE_CHROMIUM: '/usr/bin/chromium', INVOICE_ISSUER_TAX_ID: '123' }, '13 digits', { service: 'admin' }));
  assert.ok(has({ ...env, DATABASE_ADMIN_URL: 'postgres://db/admin', BACKUP_BUCKET: 'b', BACKUP_PASSPHRASE: 'short' }, 'BACKUP_PASSPHRASE'));
});

test('an env value that takes the place of a back-office setting is warned about', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const env = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com', BETTER_AUTH_URL: 'https://example.com', PARTNER_URL: 'https://partner.example.com',
    ADMIN_URL: 'https://admin.example.com', PASSKEY_RP_ID: 'example.com', BETTER_AUTH_SECRET: 'x'.repeat(32),
    PMS_SECRET_KEY: key, PIN_HASH_KEY: key, DATABASE_URL: 'postgres://db/app', DATABASE_WORKER_URL: 'postgres://db/worker',
    STORAGE: 's3', S3_ENDPOINT: 'https://storage.example.com', S3_BUCKET: 'public', S3_PRIVATE_BUCKET: 'private',
    S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'key', UPLOAD_PUBLIC_URL: 'https://files.example.com', TRUST_PROXY: '2' };
  const about = (extra, word) => checkProductionConfig({ ...env, ...extra }, { service: 'api' }).warnings.filter((w) => w.includes(word));
  /* every place the server reads an env value before a setting (Number(env.X) || settings['a.b']), found in its source:
     a new one fails here until the check knows it */
  const dir = new URL('../', import.meta.url);
  const found = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js') && !/^(test|node_modules)\//.test(f))
    .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/Number\(env\.([A-Z_]+)\) \|\| (?:\w+|\(await settingsOf\(\w+\)\))\['([a-z_.]+)'\]/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(found.map(([k]) => k).sort(), ['BOOKING_MAX_OPEN', 'BOOKING_MAX_OPEN_BIKES', 'BOOKING_MAX_OPEN_BIKES_PER_SHOP']);
  assert.deepEqual(about({}, 'BOOKING_MAX'), []);   // not set: nothing said
  for (const [name, setting] of found) {
    const said = about({ [name]: '100000' }, name + ' ');
    assert.equal(said.length, 1, name);
    assert.ok(said[0].includes(setting), `${name} names ${setting}`);
    assert.ok(!said[0].includes('100000'));   // the value is not printed
    assert.deepEqual(about({ [name]: '0' }, name + ' '), [], `${name}=0 replaces nothing`);   // the server takes the setting then
    assert.deepEqual(others(checkProductionConfig({ ...env, [name]: '100000' }, { service: 'api' })), []);   // a warning, the check still passes
  }
});

test('the limit on bookings for other addresses is warned about when it is switched off or cannot be read', () => {
  const NAME = 'BOOKING_OTHER_EMAILS_PER_DAY';
  const about = (value, service = 'api') => checkProductionConfig({ NODE_ENV: 'production', ...(value === undefined ? {} : { [NAME]: value }) }, { service })
    .warnings.filter((w) => w.includes(NAME));
  /* every limit the server reads from env alone, with its default in the code (Number(env.X) || 5), found in its source:
     a new one fails here until the check knows it */
  const dir = new URL('../', import.meta.url);
  const found = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js') && !/^(test|node_modules)\//.test(f))
    .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/Number\(env\.([A-Z_]+)\) \|\| (\d+)/g)].map((m) => `${m[1]}=${m[2]}`));
  assert.deepEqual(found, [`${NAME}=5`]);

  for (const ok of [undefined, '', '1', '5', '20', '50']) assert.deepEqual(about(ok), [], `${ok} is fine`);
  /* the tests' own value (scripts/db/test-api.sh) and anything else that is no limit at all */
  for (const high of ['51', '100000']) {
    const said = about(high);
    assert.equal(said.length, 1, high);
    assert.match(said[0], /above 50/);
    assert.match(said[0], /5 when not set/);
    assert.ok(!said[0].includes('100000'));   // the value is not printed
  }
  /* the API would read these as 5 (0, a word) or refuse every booking for a friend (below 0) */
  for (const bad of ['0', 'off', '-1', '2.5', '1e3']) {
    const said = about(bad);
    assert.equal(said.length, 1, bad);
    assert.match(said[0], /whole number above 0/);
  }
  assert.deepEqual(checkProductionConfig({ NODE_ENV: 'production', [NAME]: '100000' }, { service: 'api' }).errors
    .filter((e) => e.includes(NAME)), []);   // a warning: it does not stop the start
  assert.equal(about('100000', 'all').length, 1);     // deploy/.env as a whole
  assert.deepEqual(about('100000', 'admin'), []);     // the back office does not take bookings
});
