/* Browsers of the back office's team with production's rules (no DEV_LOGIN), each site on its own address: emailed codes read from the outbox, passkeys and an
   authenticator app of the test's own. For tests of what a way of signing in may do. */
import assert from 'node:assert/strict';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { fakePasskey } from './fake-passkey.js';

export const SITE = 'https://example.com', SHOP = 'https://partner.example.com', ADMIN = 'https://admin.example.com';
const SECRET = 'test-secret-'.padEnd(40, 'x');
export function teamBrowsers({ sql, worker, adminDb, owner }) {
  const partner = { origin: SHOP, host: 'partner.example.com' }, quiet = Object.fromEntries(['info', 'warn', 'error', 'log'].map((k) => [k, () => {}])), env = { ...process.env, NODE_ENV: 'test', ADMIN_URL: ADMIN, PARTNER_URL: SHOP, PASSKEY_RP_ID: 'example.com', TRUSTED_ORIGINS: SITE };
  const base = { workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: SITE, secret: SECRET, devLogin: false, env, partner, log: quiet }, auth = createAuth(base), partnerAuth = createAuth({ ...base, forShops: true }), app = createApp({ sql, worker, auth, partner, partnerAuth, devLogin: false, siteUrl: SITE, env, log: quiet }), admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: false, adminUrl: ADMIN, log: quiet });
  /** a browser at one site: keeps its cookies. /admin is the back office's own server */
  const browser = (at = ADMIN) => {
    const jar = new Map();
    const call = async (path, { method = 'GET', body } = {}) => {
      const res = await (path.startsWith('/admin') ? admin : app).request(`${at}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', origin: at, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }) } });
      for (const c of res.headers.getSetCookie()) { const [pair, ...rest] = c.split(';'), i = pair.indexOf('='); if (rest.some((x) => /^\s*max-age=0$/i.test(x))) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1)); }
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a redirect */ } return { status: res.status, json, text, code: json?.code || json?.error };
    };
    return { at, call, post: (path, body = {}) => call(path, { method: 'POST', body }) };
  };
  const byCode = async (b, who) => {
    await worker`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code' and payload->>'to' = ${who.email}`; assert.equal((await b.post('/auth/email-otp/send-verification-otp', { email: who.email, type: 'sign-in' })).status, 200);
    const [{ code }] = await worker`select payload->>'code' as code from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${who.email} order by id desc limit 1`; return b.post('/auth/sign-in/email-otp', { email: who.email, otp: code });
  };
  const startKey = (b) => b.call('/auth/passkey/generate-register-options');
  const addKey = async (b, key = fakePasskey()) => { const o = await startKey(b); assert.equal(o.status, 200, o.text); const r = await b.post('/auth/passkey/verify-registration', { response: key.attest({ challenge: o.json.challenge, rpId: o.json.rp.id, origin: b.at }) }); assert.equal(r.status, 200, r.text); return key; };
  const byKey = async (key, at) => { const b = browser(at), o = await b.call('/auth/passkey/generate-authenticate-options'), r = await b.post('/auth/passkey/verify-authentication', { response: key.assert({ challenge: o.json.challenge, rpId: o.json.rpId, origin: b.at }) }); assert.equal(r.status, 200, r.text); return b; };
  const number = (secret) => createOTP(secret, { digits: 6, period: 30 }).totp(), later = () => worker`update auth."twoFactor" set "lastUsedStep" = null`;   // as if the 30 seconds of the last number had gone by
  const startApp = async (b) => { const s = await b.post('/auth/two-factor/enable'); assert.equal(s.status, 200, s.text); return { secret: new TextDecoder().decode(base32.decode(new URL(s.json.totpURI).searchParams.get('secret'))), codes: s.json.backupCodes }; };
  const setApp = async (b) => { const a = await startApp(b), r = await b.post('/auth/two-factor/verify-totp', { code: await number(a.secret) }); assert.equal(r.status, 200, r.text); return a; };
  const second = async (who, path, code, at) => { const b = browser(at); assert.equal((await byCode(b, who)).json.twoFactorRedirect, true); await later(); const r = await b.post(path, { code: await code() }); assert.equal(r.status, 200, r.text); return b; };
  const byApp = (who, a, at) => second(who, '/auth/two-factor/verify-totp', () => number(a.secret), at), byBackup = (who, a, at) => second(who, '/auth/two-factor/verify-backup-code', () => a.codes.shift(), at);
  const method = async (who) => (await owner`select "signInMethod" as m from auth.session where "userId" = ${who.id} order by "createdAt" desc limit 1`)[0]?.m;
  return { auth, partnerAuth, browser, byCode, startKey, addKey, byKey, startApp, setApp, byApp, byBackup, method, close: () => Promise.all([auth.close(), partnerAuth.close()]) };
}
