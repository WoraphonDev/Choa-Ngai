/* Signing in while the database is held up (server/lib/auth-busy.js, lib/trouble.js): 503 `busy`, as for every other request, and never a blank answer or a refusal that is
   not true; let go, the same is asked again and goes through. Against a real database; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connectFor } from '../db.js';
import { SKIP, world } from './hold-world.js';

const SITE = 'http://localhost:5192'; let w, auth, app, sql, worker; const said = [];
const T = (name, fn) => test(name, { skip: SKIP }, fn);
before(async () => { if (SKIP) return; w = await world(); sql = connectFor('web', process.env.DATABASE_URL, { max: 4 }); worker = connectFor('web', process.env.DATABASE_WORKER_URL, { max: 8 }); const log = Object.fromEntries(['info', 'warn', 'error'].map((k) => [k, (...a) => said.push(a.map(String).join(' '))])), env = { ...process.env, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };
  auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: SITE, secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log, env }); app = createApp({ sql, worker, auth, devLogin: true, siteUrl: SITE, log, env }); });
after(async () => { await auth?.close(); await Promise.all([sql, worker].map((d) => d?.end())); await w?.close(); });
/** nobody else can use this table meanwhile */
const held = async (table, fn) => { let go, has; const gate = new Promise((ok) => { go = ok; }), got = new Promise((ok) => { has = ok; }); const over = w.owner.begin(async (tx) => { await tx`lock table ${tx.unsafe(table)} in access exclusive mode`; has(); await gate; }); await got; try { return await fn(); } finally { go(); await over; } };
const browser = () => { const jar = new Map(); return async (path, body) => { const res = await app.request(`${SITE}/api/auth${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', origin: SITE, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }) } });
  for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'), i = pair.indexOf('='); jar.set(pair.slice(0, i), pair.slice(i + 1)); } const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: res.status, json, text, headers: res.headers, code: json?.code }; }; };
const isBusy = (r) => { assert.deepEqual([r.status, r.json?.error, r.json?.code, r.headers.get('retry-after')], [503, 'busy', 'busy', '3'], r.text); assert.equal(r.headers.getSetCookie().length, 0); };
const codeFor = async (b, email) => { await w.worker`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code' and payload->>'to' = ${email}`; const r = await b('/email-otp/send-verification-otp', { email, type: 'sign-in' }); assert.equal(r.status, 200, r.text); return (await w.worker`select payload->>'code' as code from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${email} order by id desc limit 1`)[0].code; };
const sessions = async (email) => (await w.owner`select count(*)::int as n from auth.session s join auth."user" u on u.id = s."userId" where u.email = ${email}`)[0].n;

T('the emailed code: asked for, or typed, while its table is held: try again; let go, the same code signs in', async () => {
  const email = `busy-${Date.now()}@example.com`, b = browser(), code = await codeFor(b, email);
  const [typed, asked] = await held('auth.verification', () => Promise.all([b('/sign-in/email-otp', { email, otp: code }), browser()('/email-otp/send-verification-otp', { email: `two-${email}`, type: 'sign-in' })])); isBusy(typed); isBusy(asked);
  const r = await b('/sign-in/email-otp', { email, otp: code }); assert.equal(r.status, 200, r.text); assert.equal(await sessions(email), 1);
  /* what was right is not said to be busy, and a wrong code is a wrong code */
  assert.equal((await browser()('/sign-in/email-otp', { email, otp: '000000' })).code, 'INVALID_OTP');
});
T('no session can be written: try again, and nobody is half signed in; let go, a code signs in', async () => {
  const email = `half-${Date.now()}@example.com`, b = browser(); assert.equal((await b('/sign-in/email-otp', { email, otp: await codeFor(b, email) })).status, 200); const x = browser(), code = await codeFor(x, email), was = await sessions(email);
  const [r, mine] = await held('auth.session', () => Promise.all([x('/sign-in/email-otp', { email, otp: code }), b('/get-session')])); isBusy(r); isBusy(mine); assert.equal(await sessions(email), was);
  assert.equal((await b('/get-session')).json.user.email, email, 'still signed in'); assert.equal((await x('/sign-in/email-otp', { email, otp: await codeFor(x, email) })).status, 200);
});
T('the number from the app, after the code: not "this step is over" but try again, and then the same step goes on', async () => {
  const email = `app-${Date.now()}@example.com`, b = browser(); assert.equal((await b('/sign-in/email-otp', { email, otp: await codeFor(b, email) })).status, 200); const on = await b('/two-factor/enable', {}); assert.equal(on.status, 200, on.text);
  const secret = new TextDecoder().decode(base32.decode(new URL(on.json.totpURI).searchParams.get('secret'))), number = () => createOTP(secret, { digits: 6, period: 30 }).totp(), again = () => w.owner`update auth."twoFactor" set "lastUsedStep" = null`; assert.equal((await b('/two-factor/verify-totp', { code: await number() })).status, 200); await again();
  const x = browser(); assert.equal((await x('/sign-in/email-otp', { email, otp: await codeFor(x, email) })).json.twoFactorRedirect, true); const r = await held('auth.verification', async () => x('/two-factor/verify-totp', { code: await number() })); isBusy(r);
  await again(); const ok = await x('/two-factor/verify-totp', { code: await number() }); assert.equal(ok.status, 200, ok.text);
});
T('back from Google: a page that says to try again, not a blank one, and it begins again from the first page', async () => {
  const b = browser(), start = await b('/sign-in/social', { provider: 'google', callbackURL: SITE, errorCallbackURL: SITE }), state = new URL(start.json.url).searchParams.get('state'); const r = await held('auth.verification', () => b(`/callback/google?state=${state}&code=x`));
  assert.equal(r.status, 503, r.headers.get('location')); assert.match(r.headers.get('content-type'), /text\/html/); assert.match(r.text, /ลองอีกครั้ง[\s\S]*Try again/); assert.match(r.text, /href="\/"/); assert.equal(r.headers.get('cache-control'), 'no-store');
});
T('nothing of the database is told, there or in the log', () => { const all = said.join('\n'); assert.match(all, /\[busy\]/); assert.doesNotMatch(all, /auth\.verification|relation|select |insert /i); });
