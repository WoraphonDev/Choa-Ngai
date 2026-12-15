/* Codex, 2026-12-15. Local configuration check. Never prints secret values or contacts services. */
import { pathToFileURL } from 'node:url';

export function checkProductionConfig(env) {
  const errors = [], warnings = [];
  const requireValue = (key) => { if (!env[key]?.trim()) { errors.push(`Missing ${key}`); return false; } return true; };
  const httpsUrl = (key) => {
    if (!requireValue(key)) return null;
    try {
      const u = new URL(env[key]);
      if (u.protocol !== 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.username || u.password) throw new Error();
      return u;
    } catch { errors.push(`${key} must be a public HTTPS URL`); return null; }
  };
  if (env.NODE_ENV !== 'production') errors.push('NODE_ENV must be production');
  if (env.DEV_LOGIN === '1') errors.push('DEV_LOGIN must be off');
  if (env.OUTBOX === 'off') errors.push('OUTBOX must be enabled');
  const site = httpsUrl('PUBLIC_URL'), auth = httpsUrl('BETTER_AUTH_URL'), admin = httpsUrl('ADMIN_URL');
  for (const key of ['DATABASE_URL', 'DATABASE_WORKER_URL', 'DATABASE_ADMIN_URL']) {
    if (requireValue(key)) {
      try { if (!['postgres:', 'postgresql:'].includes(new URL(env[key]).protocol)) throw new Error(); }
      catch { errors.push(`${key} must be a PostgreSQL URL`); }
    }
  }
  if (requireValue('BETTER_AUTH_SECRET') && env.BETTER_AUTH_SECRET.length < 32) errors.push('BETTER_AUTH_SECRET must have at least 32 characters');
  for (const key of ['PMS_SECRET_KEY', 'PIN_HASH_KEY']) {
    if (requireValue(key) && Buffer.from(env[key], 'base64').length !== 32) errors.push(`${key} must decode to 32 bytes`);
  }
  if (requireValue('PASSKEY_RP_ID')) {
    const rp = env.PASSKEY_RP_ID.trim().toLowerCase();
    for (const [name, url] of [['PUBLIC_URL', site], ['BETTER_AUTH_URL', auth], ['ADMIN_URL', admin]]) {
      if (url && url.hostname !== rp && !url.hostname.endsWith('.' + rp)) errors.push(`PASSKEY_RP_ID must cover ${name}`);
    }
  }
  if (env.STORAGE !== 's3') errors.push('Set STORAGE=s3 for shared production storage');
  else {
    for (const key of ['S3_BUCKET', 'S3_PRIVATE_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) requireValue(key);
    // Codex: match the runtime's HTTP(S) endpoint check without logging its value.
    if (requireValue('S3_ENDPOINT')) {
      let protocol;
      try { protocol = new URL(env.S3_ENDPOINT.trim()).protocol; } catch { /* reported below */ }
      if (!['http:', 'https:'].includes(protocol)) errors.push('S3_ENDPOINT must be an HTTP(S) URL');
    }
    httpsUrl('UPLOAD_PUBLIC_URL');
    if (env.S3_BUCKET && env.S3_BUCKET === env.S3_PRIVATE_BUCKET) errors.push('Public and private buckets must differ');
  }
  if (env.RESEND_API_KEY && !env.MAIL_FROM?.trim()) errors.push('MAIL_FROM is required when RESEND_API_KEY is configured');
  if (!env.RESEND_API_KEY) warnings.push('Email delivery needs RESEND_API_KEY and MAIL_FROM');
  for (const provider of ['GOOGLE', 'LINE']) {
    const a = !!env[`${provider}_${provider === 'GOOGLE' ? 'CLIENT_ID' : 'CHANNEL_ID'}`];
    const b = !!env[`${provider}_${provider === 'GOOGLE' ? 'CLIENT_SECRET' : 'CHANNEL_SECRET'}`];
    if (a !== b) errors.push(`${provider} OAuth configuration is incomplete`);
    else if (!a) warnings.push(`${provider} login is disabled`);
  }
  return { errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { errors, warnings } = checkProductionConfig(process.env);
  for (const e of errors) console.error('ERROR', e);
  for (const w of warnings) console.log('WARN', w);
  if (!errors.length) console.log('Configuration checks passed. Verify external services separately.');
  process.exitCode = errors.length ? 1 : 0;
}
