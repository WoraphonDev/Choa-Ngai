/* Codex, 2026-12-15. Local configuration check. Never prints secret values or contacts services. */
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { feeProvider } from '../server/lib/holds.js';
import { siteKind } from '../server/lib/site-kind.js';
import { trialMailTo } from '../server/lib/trial.js';
import { payoutKeyMissing } from '../server/pay/payout-secret.js';
import { payProblems } from '../server/pay/provider.js';

/* env values the API reads before a setting the team changes in the back office (server/routes/customer.js): the tests
   raise the booking limits with them (scripts/db/test-api.sh). Set in production, a change under หลังบ้าน ›
   ค่าตั้งค่ากลาง would quietly do nothing. server/test/production-config.test.js finds them in the server's source */
const REPLACES = { BOOKING_MAX_OPEN: 'booking.max_open_bookings', BOOKING_MAX_OPEN_BIKES: 'booking.max_open_bikes',
  BOOKING_MAX_OPEN_BIKES_PER_SHOP: 'booking.max_open_bikes_per_shop' };

/* the payment provider's (server/pay/): the API's alone */
const BEAM = ['BEAM_MODE', 'BEAM_MERCHANT_ID', 'BEAM_API_KEY', 'BEAM_WEBHOOK_KEY', 'BEAM_WEBHOOK_KEY_OLD'];

/* service: 'all' checks deploy/.env as a whole (the default); 'api' and 'admin' check what one container was given
   (deploy/docker-compose.yml): each must hold its own settings and not the other's (QA M15) */
export function checkProductionConfig(env, { service = 'all' } = {}) {
  const errors = [], warnings = [];
  const admin = service !== 'api';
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
  if (siteKind(env) === 'unknown') errors.push('SITE_KIND is empty or trial, and trial never at an address customers use (kickrent.com, www, partner, admin)');
  const notHere = (keys, why) => { for (const key of keys) if (env[key]?.trim()) errors.push(`${key} must not be set ${why}`); };
  if (service === 'admin') {
    notHere(['DATABASE_URL', 'DATABASE_WORKER_URL', 'PMS_SECRET_KEY', 'PIN_HASH_KEY', 'RESEND_API_KEY', 'GOOGLE_CLIENT_SECRET',
      'LINE_CHANNEL_SECRET', 'STRIPE_CHECKOUT_KEY', 'STRIPE_BOOKING_CHECKOUT_KEY', 'STRIPE_BOOKING_WEBHOOK_SECRET', 'DB_OWNER_PASSWORD', 'TRIAL_MAIL_TO', ...BEAM], 'in the back office container');
    return adminChecks(env, errors, warnings, httpsUrl, requireValue);
  }
  if (service === 'api') notHere(['DATABASE_ADMIN_URL', 'STRIPE_BOOKING_MONEY_KEY', 'STRIPE_INVOICE_WEBHOOK_SECRET', 'DB_OWNER_PASSWORD', 'DB_ADMIN_PASSWORD',
    'ADMIN_S3_SECRET_ACCESS_KEY'], 'in the API container');
  const site = httpsUrl('PUBLIC_URL'), auth = httpsUrl('BETTER_AUTH_URL'), adminUrl = httpsUrl('ADMIN_URL'), partner = httpsUrl('PARTNER_URL');
  /* the back office too: with the main site's host name it would share the sign-in cookie (server/lib/admin-site.js) */
  for (const [name, url] of [['PUBLIC_URL', site], ['BETTER_AUTH_URL', auth]]) {
    if (adminUrl && url?.hostname === adminUrl.hostname) errors.push(`ADMIN_URL must have another host name than ${name}: the team signs in apart from customers`);
  }
  /* the shop site: its own host name (cookies go by it), and the one Caddy answers on (PARTNER_HOST, deploy/.env) */
  if (partner) {
    if (partner.pathname !== '/' || partner.search || partner.hash || env.PARTNER_URL.trim().endsWith('/')) errors.push('PARTNER_URL must end with the host name (https://partner.example.com)');
    for (const [name, url] of [['PUBLIC_URL', site], ['BETTER_AUTH_URL', auth], ['ADMIN_URL', adminUrl]]) {
      if (url?.hostname === partner.hostname) errors.push(`PARTNER_URL must have another host name than ${name}: shops sign in apart from customers`);
    }
    if (env.PARTNER_HOST?.trim() && env.PARTNER_HOST.trim().toLowerCase() !== partner.host) errors.push('PARTNER_HOST must be the host name of PARTNER_URL');
  }
  for (const key of ['DATABASE_URL', 'DATABASE_WORKER_URL', ...(admin ? ['DATABASE_ADMIN_URL'] : [])]) {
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
    for (const [name, url] of [['PUBLIC_URL', site], ['BETTER_AUTH_URL', auth], ['ADMIN_URL', adminUrl]]) {   // not PARTNER_URL: the shop site's passkeys are tied to its own host name
      if (url && url.hostname !== rp && !url.hostname.endsWith('.' + rp)) errors.push(`PASSKEY_RP_ID must cover ${name}`);
    }
  }
  payoutSecret(env, errors, warnings);
  storage(env, errors, httpsUrl, requireValue);
  if (env.RESEND_API_KEY && !env.MAIL_FROM?.trim()) errors.push('MAIL_FROM is required when RESEND_API_KEY is configured');
  if (!env.RESEND_API_KEY) warnings.push('Email delivery needs RESEND_API_KEY and MAIL_FROM');
  trialMail(env, errors, warnings);
  for (const provider of ['GOOGLE', 'LINE']) {
    const a = !!env[`${provider}_${provider === 'GOOGLE' ? 'CLIENT_ID' : 'CHANNEL_ID'}`];
    const b = !!env[`${provider}_${provider === 'GOOGLE' ? 'CLIENT_SECRET' : 'CHANNEL_SECRET'}`];
    if (a !== b) errors.push(`${provider} OAuth configuration is incomplete`);
    else if (!a) warnings.push(`${provider} login is disabled`);
  }
  proxies(env, errors);
  /* the page search engines get is made from this file (server/seo.js); a wrong path quietly gives a page with no app in it.
     Not set: dist/index.html of the build */
  const template = env.SITE_TEMPLATE?.trim();
  if (template && !existsSync(template)) errors.push('SITE_TEMPLATE names a file that is not there (leave it empty for dist/index.html)');
  else if (template && !/<div id="app">/.test(readFileSync(template, 'utf8'))) errors.push('SITE_TEMPLATE is not a page of this site: it has no <div id="app"> (use the built dist/index.html)');
  /* a shop's PMS address may point inside the VPS only on a developer's machine */
  if (env.PMS_ALLOW_PRIVATE === '1') errors.push('PMS_ALLOW_PRIVATE must be off');
  /* closed for the launch (server/lib/switches.js, KickRent spec 3.9, 3.11 and 3.14 no. 17): opening any needs work first */
  for (const key of ['PMS_LINKS', 'SELL_PLANS', 'SHOP_PAYOUTS', 'INVOICE_CHECKOUT']) if (env[key]?.trim()) errors.push(`${key} must not be set: it is not ready for real shops yet`);
  /* nobody to take the booking fee: the API stops at start (server/lib/holds.js feePaymentsFrom). True of every setting of the real site until Beam is in; a trial machine takes fees at Beam's trial system */
  if (!feeProvider({ ...env, NODE_ENV: 'production' })) errors.push('FEE_PAYMENTS names no payment provider that is ready: bookings cannot be paid, so the API will not start (simulate and beam-mock are for test machines only)');
  if (env.BOOKING_ONLINE?.trim().toLowerCase() === 'on') errors.push('BOOKING_ONLINE must be off: it is the older way of paying online, and the API does not start with it');
  for (const problem of payProblems(env)) if (!problem.startsWith('SITE_KIND') && !problem.startsWith('FEE_PAYMENTS')) errors.push(problem);   // those two are said above
  if (BEAM.some((key) => env[key]?.trim()) && env.FEE_PAYMENTS?.trim() !== 'beam') warnings.push('BEAM_* is set and not used: FEE_PAYMENTS is not beam');
  if (env.HOST && !['0.0.0.0', '::'].includes(env.HOST.trim())) warnings.push('HOST is set: the API must listen where Caddy reaches it');
  stripe(env, errors, [['STRIPE_CHECKOUT_KEY', 'STRIPE_CHECKOUT_MODE'], ['STRIPE_BOOKING_CHECKOUT_KEY', 'STRIPE_BOOKING_MODE']]);
  for (const [key, setting] of Object.entries(REPLACES)) {   // 0 or not a number: the API takes the setting
    if (Number(env[key])) warnings.push(`${key} is set: it replaces the setting ${setting}, so changing that one in the back office does nothing. Remove it`);
  }
  otherMails(env, warnings);
  if (admin) {
    adminChecks(env, errors, warnings, httpsUrl, requireValue, { urls: false });
    if (env.STORAGE?.trim().toLowerCase() === 's3') {
      for (const key of ['ADMIN_S3_ACCESS_KEY_ID', 'ADMIN_S3_SECRET_ACCESS_KEY']) requireValue(key);
      if (env.ADMIN_S3_ACCESS_KEY_ID?.trim() && env.ADMIN_S3_ACCESS_KEY_ID.trim() === env.S3_ACCESS_KEY_ID?.trim()) {
        errors.push('ADMIN_S3_ACCESS_KEY_ID must be a key of its own, not the API\'s (S3_ACCESS_KEY_ID)');
      }
    }
  }
  if (service === 'all' && env.BACKUP_BUCKET?.trim() && (env.BACKUP_PASSPHRASE || '').length < 24) {
    errors.push('BACKUP_PASSPHRASE must have at least 24 characters: copies are encrypted before going to R2');
  }
  return { errors, warnings };
}

/* how many addresses that are not its own one account may book for in a day (server/routes/customer.js, QA L16): each
   gets a confirmation mailed from our name. It has no setting in the back office, so this value is the only way to
   change it, and the API reads it as Number(value) || 5. The tests raise it to 100000 (scripts/db/test-api.sh): copied
   into deploy/.env, that would switch the limit off without a word */
const OTHER_MAILS_TOP = 50;
function otherMails(env, warnings) {
  const key = 'BOOKING_OTHER_EMAILS_PER_DAY', value = env[key]?.trim();
  if (!value) return;   // not set: 5 a day
  if (!/^[1-9]\d*$/.test(value)) {
    warnings.push(`${key} must be a whole number above 0: the API reads 0 or a word as 5, and a number below 0 refuses every booking made for another address`);
  } else if (Number(value) > OTHER_MAILS_TOP) {
    warnings.push(`${key} is above ${OTHER_MAILS_TOP}: one account could have the site mail that many strangers a day (5 when not set). Lower it or remove it`);
  }
}

/* the visitor's address behind Cloudflare and Caddy: without the number every sign-in limit counts one address (QA L15), and
   the team's history keeps the proxy's address for everyone. Both containers need it, and neither starts without it */
function proxies(env, errors) {
  if (!/^[1-5]$/.test(env.TRUST_PROXY?.trim() || '')) errors.push('TRUST_PROXY must be the number of proxies in front (2: Cloudflare and Caddy)');
}

/* who a trial machine may write to (server/lib/trial.js): the API's setting, and never the real site's */
function trialMail(env, errors, warnings) {
  const kind = siteKind({ ...env, NODE_ENV: 'production' }), set = !!env.TRIAL_MAIL_TO?.trim();
  if (set && kind === 'real') errors.push('TRIAL_MAIL_TO must not be set on the real site: it does not start with it');
  if (set) try { trialMailTo(env); } catch (e) { errors.push(e.message); }
  else if (kind === 'trial') warnings.push('TRIAL_MAIL_TO is not set: this trial machine sends no email at all, so nobody can sign in with a code sent by email');
}

/* the accounts travellers give for refunds the team transfers (server/pay/payout-secret.js): the same key in both containers, and no other's */
function payoutSecret(env, errors, warnings) {
  const key = env.PAYOUT_SECRET_KEY?.trim();
  if (payoutKeyMissing({ ...env, NODE_ENV: 'production' })) { errors.push('Missing PAYOUT_SECRET_KEY: with FEE_PAYMENTS=beam neither server starts without it, because a payment older than 60 days could not be given back'); return; }
  if (!key) { warnings.push('PAYOUT_SECRET_KEY is not set: no bank account can be taken for a refund that the team transfers. It must be set before real payments are taken'); return; }
  if (Buffer.from(key, 'base64').length !== 32) errors.push('PAYOUT_SECRET_KEY must decode to 32 bytes');
  if ([env.PMS_SECRET_KEY, env.PIN_HASH_KEY, env.BETTER_AUTH_SECRET].some((x) => x?.trim() === key)) errors.push('PAYOUT_SECRET_KEY must be a key of its own');
}

/* where files go. Both containers get the same buckets, each with a key of its own: the back office's is ADMIN_S3_* in
   deploy/.env and S3_* inside its container, so a missing one is named both ways there */
function storage(env, errors, httpsUrl, requireValue, { backOffice = false } = {}) {
  if (env.STORAGE?.trim().toLowerCase() !== 's3') { errors.push('Set STORAGE=s3 for shared production storage'); return; }
  for (const key of ['S3_BUCKET', 'S3_PRIVATE_BUCKET']) requireValue(key);
  for (const key of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
    if (!backOffice) requireValue(key);
    else if (!env[key]?.trim()) errors.push(`Missing ${key} (ADMIN_${key} in deploy/.env)`);
  }
  // Codex: match the runtime's HTTP(S) endpoint check without logging its value.
  if (requireValue('S3_ENDPOINT')) {
    let protocol;
    try { protocol = new URL(env.S3_ENDPOINT.trim()).protocol; } catch { /* reported below */ }
    if (!['http:', 'https:'].includes(protocol)) errors.push('S3_ENDPOINT must be an HTTP(S) URL');
  }
  httpsUrl('UPLOAD_PUBLIC_URL');
  if (env.S3_BUCKET && env.S3_BUCKET === env.S3_PRIVATE_BUCKET) errors.push('Public and private buckets must differ');
}

/* a Stripe key with its mode: both or neither, the key of that mode (sk_live_… for live), live in production */
function stripe(env, errors, pairs) {
  for (const [keyName, modeName] of pairs) {
    const key = env[keyName]?.trim(), mode = env[modeName]?.trim();
    if (!key) continue;
    if (!['test', 'live'].includes(mode)) errors.push(`${modeName} must be test or live when ${keyName} is set`);
    else if (!new RegExp(`^(sk|rk)_${mode}_`).test(key)) errors.push(`${keyName} is not a ${mode} key`);
    else if (mode === 'test') errors.push(`${modeName} is test: production takes live keys`);
  }
}

/* the back office: its own database login, its session length, money keys and the invoice PDF settings */
function adminChecks(env, errors, warnings, httpsUrl, requireValue, { urls = true } = {}) {
  if (urls) payoutSecret(env, errors, warnings);   // not twice, when all of deploy/.env is looked at
  if (urls) {
    if (env.NODE_ENV !== 'production') errors.push('NODE_ENV must be production');
    if (env.DEV_LOGIN === '1') errors.push('DEV_LOGIN must be off');
    httpsUrl('ADMIN_URL');
    proxies(env, errors);
    storage(env, errors, httpsUrl, requireValue, { backOffice: true });
    if (requireValue('BETTER_AUTH_SECRET') && env.BETTER_AUTH_SECRET.length < 32) errors.push('BETTER_AUTH_SECRET must have at least 32 characters');
    if (requireValue('DATABASE_ADMIN_URL')) {
      try { if (!['postgres:', 'postgresql:'].includes(new URL(env.DATABASE_ADMIN_URL).protocol)) throw new Error(); }
      catch { errors.push('DATABASE_ADMIN_URL must be a PostgreSQL URL'); }
    }
  }
  const hours = Number(env.ADMIN_SESSION_HOURS || 12);
  if (!Number.isInteger(hours) || hours < 1 || hours > 24) errors.push('ADMIN_SESSION_HOURS must be 1 to 24');
  stripe(env, errors, [['STRIPE_BOOKING_MONEY_KEY', 'STRIPE_BOOKING_MODE']]);
  if (env.STRIPE_CHECKOUT_MODE?.trim() && !env.STRIPE_INVOICE_WEBHOOK_SECRET?.trim() && env.STRIPE_CHECKOUT_KEY?.trim()) {
    errors.push('STRIPE_INVOICE_WEBHOOK_SECRET is needed when invoices are paid with Stripe');
  }
  /* invoice PDFs: all of the issuer's details or none (none: the back office makes no PDF) */
  const issuer = ['INVOICE_ISSUER_NAME', 'INVOICE_ISSUER_ADDRESS', 'INVOICE_ISSUER_TAX_ID', 'INVOICE_VAT_BPS'];
  const given = issuer.filter((k) => env[k]?.trim());
  if (given.length && given.length < issuer.length) errors.push(`Invoice settings are incomplete: ${issuer.filter((k) => !env[k]?.trim()).join(', ')}`);
  if (env.INVOICE_ISSUER_TAX_ID?.trim() && !/^\d{13}$/.test(env.INVOICE_ISSUER_TAX_ID.trim())) errors.push('INVOICE_ISSUER_TAX_ID must be 13 digits');
  if (env.INVOICE_VAT_BPS?.trim() && !/^\d{1,4}$/.test(env.INVOICE_VAT_BPS.trim())) errors.push('INVOICE_VAT_BPS must be basis points (700 = 7%)');
  if (given.length === issuer.length && !env.INVOICE_CHROMIUM?.trim()) errors.push('INVOICE_CHROMIUM must point at Chromium for invoice PDFs');
  if (!given.length) warnings.push('Invoice PDFs are off (no INVOICE_ISSUER_* settings)');
  return { errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = process.argv.find((a) => a.startsWith('--service='))?.split('=')[1] || 'all';
  const { errors, warnings } = checkProductionConfig(process.env, { service });
  for (const e of errors) console.error('ERROR', e);
  for (const w of warnings) console.log('WARN', w);
  if (!errors.length) console.log('Configuration checks passed. Verify external services separately.');
  process.exitCode = errors.length ? 1 : 0;
}
