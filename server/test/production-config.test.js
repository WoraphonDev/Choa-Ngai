/* Codex: production config checks do not expose values. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';

test('development config is rejected without exposing values', () => {
  const result = checkProductionConfig({ NODE_ENV: 'development', DEV_LOGIN: '1', BETTER_AUTH_SECRET: 'secret-value' });
  assert.ok(result.errors.some((s) => s.includes('DEV_LOGIN')));
  assert.ok(!JSON.stringify(result).includes('secret-value'));
});

test('valid production configuration passes structural checks', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const env = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com', BETTER_AUTH_URL: 'https://example.com',
    ADMIN_URL: 'https://admin.example.com', PASSKEY_RP_ID: 'example.com', BETTER_AUTH_SECRET: 'x'.repeat(32),
    PMS_SECRET_KEY: key, PIN_HASH_KEY: key, DATABASE_URL: 'postgres://db/app', DATABASE_WORKER_URL: 'postgres://db/worker',
    DATABASE_ADMIN_URL: 'postgres://db/admin', STORAGE: 's3', S3_ENDPOINT: 'https://storage.example.com',
    S3_BUCKET: 'public', S3_PRIVATE_BUCKET: 'private', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'key',
    UPLOAD_PUBLIC_URL: 'https://files.example.com' };
  assert.deepEqual(checkProductionConfig(env).errors, []);
  assert.ok(checkProductionConfig({ ...env, PASSKEY_RP_ID: 'other.com' }).errors.length);
  const invalidEndpoint = checkProductionConfig({ ...env, S3_ENDPOINT: 'invalid-secret-value' });
  assert.ok(invalidEndpoint.errors.some((message) => message.includes('S3_ENDPOINT')));
  assert.ok(!JSON.stringify(invalidEndpoint).includes('invalid-secret-value'));
  assert.ok(checkProductionConfig({ ...env, S3_ENDPOINT: 'ftp://storage.example.com' }).errors.length);
  assert.deepEqual(checkProductionConfig({ ...env, S3_ENDPOINT: 'http://storage:9000' }).errors, []);
  const email = { ...env, RESEND_API_KEY: 'test-email-key' };
  assert.ok(checkProductionConfig(email).errors.some((message) => message.includes('MAIL_FROM')));
  assert.deepEqual(checkProductionConfig({ ...email, MAIL_FROM: 'billing@example.com' }).errors, []);
});
