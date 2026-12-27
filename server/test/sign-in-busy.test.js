/* Signing in and out while a row or a table is held (server/lib/auth-busy.js, code-kept.js): signed out is said only when it is so; a code that was right is
   good again when the answer was "try again"; a backup code signs in and does nothing else; and what the database did is not said to be a refusal. The three sites
   with production's rules, and the pretend Google and LINE. Against a real database; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createOTP } from '@better-auth/utils/otp';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connectFor } from '../db.js';
import { SKIP, world } from './hold-world.js';
import { ADMIN, SHOP, SITE, teamBrowsers } from './team-browser.js';

const DEV = 'http://localhost:5193', real = globalThis.fetch; let w, B, sql, worker, db, auth, app, n = 0; const said = [];
const T = (name, fn) => test(name, { skip: SKIP }, fn), log = Object.fromEntries(['info', 'warn', 'error', 'log'].map((k) => [k, (...a) => said.push(a.map(String).join(' '))]));
before(async () => { if (SKIP) return; w = await world(); sql = connectFor('web', process.env.DATABASE_URL, { max: 4 }); worker = connectFor('web', process.env.DATABASE_WORKER_URL, { max: 8 }); db = connectFor('admin', process.env.DATABASE_ADMIN_URL, { max: 4 }); B = teamBrowsers({ sql, worker, adminDb: db, owner: w.owner });
  const env = { ...process.env, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's', LINE_CHANNEL_ID: 'l', LINE_CHANNEL_SECRET: 's' }; auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: DEV, secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log, env }); app = createApp({ sql, worker, auth, devLogin: true, siteUrl: DEV, log, env }); });
after(async () => { globalThis.fetch = real; await B?.close(); await auth?.close(); await Promise.all([sql, worker, db].map((d) => d?.end())); await w?.close(); });
/** held by somebody else meanwhile: what this statement locks */
const held = async (lock, fn) => { let go, has; const gate = new Promise((ok) => { go = ok; }), got = new Promise((ok) => { has = ok; }); const over = w.owner.begin(async (tx) => { await lock(tx); has(); await gate; }); await got; try { return await fn(); } finally { go(); await over; } };
const table = (name) => (tx) => tx`lock table ${tx.unsafe(name)} in access exclusive mode`, theirSession = (who) => (tx) => tx`select 1 from auth.session where "userId" = ${who.id} for update`;
const isBusy = (r) => { assert.deepEqual([r.status, r.json?.error], [503, 'busy'], r.text); }, sessions = async (who) => (await w.owner`select count(*)::int as n from auth.session where "userId" = ${who.id}`)[0].n;
const person = async () => { const u = await w.newUser(`busy${++n}`); await w.owner`delete from auth.session where "userId" = ${u.id}`; return u; };   // signed in nowhere yet
const onTheTeam = async (u) => { await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.owner`update core.platform_staff set sign_in_ready_at = now() where user_id = ${u.id}`; };
/** on the customer site: an app, and its backup codes */
const withApp = async (who) => { const b = B.browser(SITE); assert.equal((await B.byCode(b, who)).status, 200); return { ...await B.setApp(b), browser: b }; };
const number = (secret) => createOTP(secret, { digits: 6, period: 30 }).totp(), later = (who) => w.owner`update auth."twoFactor" set "lastUsedStep" = null where "userId" = ${who.id}`;
/** a browser on the test machine's site, which has the phone, Google and LINE */
const browser = () => { const jar = new Map(); return async (path, body) => { const res = await app.request(`${DEV}/api/auth${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', origin: DEV, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }) } });
  for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'), i = pair.indexOf('='); jar.set(pair.slice(0, i), pair.slice(i + 1)); } const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: res.status, json, text, headers: res.headers, code: json?.code }; }; };

/* ---------- signing out ---------- */
T('signing out while the session’s row is held: not signed out, and not said to be, on all three sites; let go, it is', async () => {
  for (const at of [SITE, SHOP, ADMIN]) { const who = await person(), b = B.browser(at); assert.equal((await B.byCode(b, who)).status, 200); const out = await held(theirSession(who), () => b.post('/auth/sign-out')); isBusy(out); assert.equal((await b.call('/auth/get-session')).json.user.id, who.id, `${at}: still signed in, cookie and all`); assert.equal(await sessions(who), 1);
    assert.equal((await b.post('/auth/sign-out')).status, 200); assert.equal(await sessions(who), 0); assert.equal((await b.call('/auth/get-session')).json, null); assert.equal((await b.post('/auth/sign-out')).status, 200, 'signed out already'); }
});
T('signing out ends this session alone, and what comes after it being held takes nothing away', async () => {
  const who = await person(), one = B.browser(SITE), two = B.browser(SITE); await B.byCode(one, who); await B.byCode(two, who); assert.equal((await one.post('/auth/sign-out')).status, 200); assert.equal((await two.call('/auth/get-session')).json.user.id, who.id); await held(table('auth.account'), () => two.post('/auth/sign-out')); assert.equal(await sessions(who), 0);
});

/* ---------- a backup code signs in, and nothing else ---------- */
T('a backup code from a session: refused and not used, however they signed in and on whichever site; the step after the code, and the box that asks who you are, take it', async () => {
  const who = await person(), a = await withApp(who), key = await B.addKey(await B.byApp(who, a, SITE)); await onTheTeam(who); await later(who);
  const left = async () => { const b = B.browser(SITE); await B.byCode(b, who); return b; };
  for (const at of [SITE, ADMIN]) for (const b of [await B.byKey(key, at), await B.byApp(who, a, at), a.browser]) { const r = await b.post('/auth/two-factor/verify-backup-code', { code: a.codes[0] }); assert.deepEqual([r.status, r.code], [400, 'BACKUP_CODE_SIGNS_IN'], r.text); await later(who); }
  const box = await B.byKey(key, SITE); assert.equal((await B.byCode(box, who)).json.twoFactorRedirect, true); const r = await box.post('/auth/two-factor/verify-backup-code', { code: a.codes[0] }); assert.equal(r.status, 200, `it was not used: ${r.text}`); assert.equal(await B.method(who), 'backup_code'); assert.equal((await box.call('/auth/get-session')).json.user.id, who.id);
  assert.equal((await (await left()).post('/auth/two-factor/verify-backup-code', { code: a.codes[0] })).code, 'INVALID_BACKUP_CODE', 'once'); const shop = B.browser(SHOP), other = await person(); await B.byCode(shop, other); assert.equal((await shop.post('/auth/two-factor/verify-backup-code', { code: 'abcde-12345' })).code, 'BACKUP_CODE_SIGNS_IN');
});

/* ---------- a code that was right is good again ---------- */
T('the emailed code, with no session to be made or the account’s row out of reach: try again, and the same code signs in, once', async () => {
  for (const what of ['auth.session', 'core.users']) for (const known of [true, false]) { const email = `kept-${++n}-${Date.now()}@example.com`, b = browser(), send = () => b('/email-otp/send-verification-otp', { email, type: 'sign-in' }), last = async () => (await w.owner`select payload->>'code' as code from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${email} order by id desc limit 1`)[0].code, again = () => w.owner`update sys.outbox set created_at = created_at - interval '2 hours' where payload->>'to' = ${email}`;
    if (known) { await send(); assert.equal((await b('/sign-in/email-otp', { email, otp: await last() })).status, 200); await again(); } assert.equal((await send()).status, 200); const otp = await last(), x = browser(); assert.equal((await x('/sign-in/email-otp', { email, otp: otp === '000000' ? '111111' : '000000' })).code, 'INVALID_OTP');
    const was = await w.owner`select identifier, value from auth.verification where identifier = ${`sign-in-otp-${email}`}`; const r = await held(table(what), () => x('/sign-in/email-otp', { email, otp })); isBusy(r); assert.equal(r.headers.getSetCookie().length, 0); assert.deepEqual([...await w.owner`select identifier, value from auth.verification where identifier = ${`sign-in-otp-${email}`}`], [...was], `${what}: the code, with its wrong guesses counted`);
    const two = await Promise.all([x, browser()].map((y) => y('/sign-in/email-otp', { email, otp }))); assert.deepEqual(two.map((y) => y.status).sort(), [200, 400], two.map((y) => y.text).join()); assert.equal((await browser()('/sign-in/email-otp', { email, otp })).code, 'INVALID_OTP'); assert.equal((await w.owner`select 1 from core.users where email = ${email}`).length, 1); }
});
T('the code by SMS: the same', async () => {
  for (const what of ['auth.session', 'core.users']) { const phoneNumber = `+668${String(Date.now()).slice(-7)}${++n % 10}`, b = browser(); assert.equal((await b('/phone-number/send-otp', { phoneNumber })).status, 200); const [{ code }] = await w.owner`select payload->>'code' as code from sys.outbox where event_type = 'sms.sign_in_code' and payload->>'to' = ${phoneNumber} order by id desc limit 1`;
    isBusy(await held(table(what), () => b('/phone-number/verify', { phoneNumber, code }))); const r = await b('/phone-number/verify', { phoneNumber, code }); assert.equal(r.status, 200, `${what}: ${r.text}`); assert.notEqual((await browser()('/phone-number/verify', { phoneNumber, code })).status, 200); }
});
T('a backup code, or the app’s number, with no session to be made: the same step goes on with the same one, and it is used once', async () => {
  const who = await person(), a = await withApp(who), codes = async () => (await w.owner`select "backupCodes" as c from auth."twoFactor" where "userId" = ${who.id}`)[0].c;
  for (const what of ['auth.session', 'core.users']) { const b = B.browser(SITE), code = a.codes.shift(); assert.equal((await B.byCode(b, who)).json.twoFactorRedirect, true); isBusy(await held(table(what), () => b.post('/auth/two-factor/verify-backup-code', { code }))); assert.equal((await b.post('/auth/two-factor/verify-backup-code', { code: 'aaaaa-aaaaa' })).code, 'INVALID_BACKUP_CODE'); const kept = await codes(), r = await b.post('/auth/two-factor/verify-backup-code', { code }); assert.equal(r.status, 200, `${what}: ${r.text}`); assert.notEqual(await codes(), kept);
    const c = B.browser(SITE); await B.byCode(c, who); assert.equal((await c.post('/auth/two-factor/verify-backup-code', { code })).code, 'INVALID_BACKUP_CODE'); await later(who); const num = await number(a.secret); isBusy(await held(table(what), () => c.post('/auth/two-factor/verify-totp', { code: num }))); const y = await c.post('/auth/two-factor/verify-totp', { code: num }); assert.equal(y.status, 200, `${what}: ${y.text}`); const d = B.browser(SITE); await B.byCode(d, who); assert.equal((await d.post('/auth/two-factor/verify-totp', { code: num })).code, 'APP_NUMBER_USED'); }
});
T('two backup codes at once, both held up: both are good again, and each is used once', async () => {
  const who = await person(), a = await withApp(who), [x, y] = [B.browser(SITE), B.browser(SITE)]; await B.byCode(x, who); await B.byCode(y, who); const [one, two] = a.codes; const rs = await held(table('auth.session'), () => Promise.all([x.post('/auth/two-factor/verify-backup-code', { code: one }), y.post('/auth/two-factor/verify-backup-code', { code: two })])); assert.ok(rs.every((r) => [503, 409].includes(r.status)), rs.map((r) => r.text).join());
  assert.equal((await x.post('/auth/two-factor/verify-backup-code', { code: one })).status, 200); const z = B.browser(SITE); await B.byCode(z, who); assert.equal((await z.post('/auth/two-factor/verify-backup-code', { code: one })).code, 'INVALID_BACKUP_CODE'); assert.equal((await z.post('/auth/two-factor/verify-backup-code', { code: two })).status, 200);
});
T('another backup code used while this one is held up: this one is put back, and the other stays used', async () => {
  const who = await person(), a = await withApp(who), [one, two] = a.codes, codes = async () => (await w.owner`select "backupCodes" as c from auth."twoFactor" where "userId" = ${who.id}`)[0].c, put = (c) => w.owner`update auth."twoFactor" set "backupCodes" = ${c} where "userId" = ${who.id}`, step = async () => { const b = B.browser(SITE); await B.byCode(b, who); return b; }, use = (b, code) => b.post('/auth/two-factor/verify-backup-code', { code });
  const all = await codes(); for (const code of [one, two]) assert.equal((await use(await step(), code)).status, 200); const neither = await codes(); await put(all); const x = await step();
  isBusy(await held(table('auth.session'), async () => { const r = use(x, one); for (let i = 0; i < 100 && await codes() === all; i++) await new Promise((ok) => { setTimeout(ok, 20); }); assert.notEqual(await codes(), all); await put(neither); return r; }));
  assert.equal((await use(await step(), two)).code, 'INVALID_BACKUP_CODE'); assert.equal((await use(x, one)).status, 200);
});

/* ---------- why ---------- */
T('back from Google or LINE with the accounts’ table held: a page that says to try again, not "no user could be made"; let go, one account', async () => {
  const profile = { sub: `s${Date.now()}`, email: `social-${Date.now()}@example.com`, email_verified: true, name: 'Mali', aud: 'g', iss: 'https://accounts.google.com', exp: 4e9 }, jwt = (p) => ['{"alg":"none"}', JSON.stringify(p), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.'); let provider;
  globalThis.fetch = async (url, o) => (/oauth2\.googleapis\.com|api\.line\.me/.test(String(url?.url ?? url)) ? Response.json({ access_token: 'x', token_type: 'Bearer', expires_in: 3600, id_token: jwt({ ...profile, sub: `${provider}-${profile.sub}`, email: `${provider}-${profile.email}` }) }) : real(url, o));
  try { for (provider of ['google', 'line']) { const go = async () => { const b = browser(), s = await b('/sign-in/social', { provider, callbackURL: DEV, errorCallbackURL: DEV }), state = new URL(s.json.url).searchParams.get('state'); return () => b(`/callback/${provider}?state=${state}&code=x`); }, back = await go(), r = await held(table('core.users'), back); assert.equal(r.status, 503, r.headers.get('location')); assert.match(r.text, /ลองอีกครั้ง[\s\S]*Try again/); assert.equal(r.headers.getSetCookie().length, 0);
    const over = await back(), page = await browser()(new URL(over.headers.get('location'), DEV).href.replace(`${DEV}/api/auth`, '')); assert.match(over.headers.get('location'), /\/api\/auth\/error\?error=state_mismatch/, 'the same page loaded again'); assert.equal(page.status, 400, page.text); assert.match(page.headers.get('content-type'), /text\/html/); assert.match(page.text, /ต้องเริ่มเข้าสู่ระบบใหม่[\s\S]*Please start signing in again/); assert.equal(page.text.match(/href="\/#\/signin"/g).length, 3); assert.equal(page.headers.get('cache-control'), 'no-store');
    const ok = await (await go())(); assert.equal(ok.status, 302, ok.text); assert.doesNotMatch(ok.headers.get('location'), /error=/); assert.equal((await w.owner`select 1 from auth.account where "accountId" = ${`${provider}-${profile.sub}`}`).length, 1); } } finally { globalThis.fetch = real; }
});
T('on the shop site it leads to the shop’s sign-in; what is not about a sign-in that is over is not said to be', async () => {
  for (const [at, href] of [[SITE, '/#/signin'], [SHOP, '/']]) for (const error of ['state_mismatch', 'state_not_found', 'state_invalid']) { const r = await B.browser(at).call(`/auth/error?error=${error}`); assert.equal(r.status, 400); assert.ok(r.text.includes(`href="${href}"`), r.text); }
  assert.doesNotMatch((await browser()('/error?error=access_denied')).text, /เริ่มเข้าสู่ระบบใหม่/);
});
T('a passkey with the accounts’ table held: try again, and not that it did not work; then it signs in', async () => {
  const who = await person(), b = B.browser(SITE); await B.byCode(b, who); const key = await B.addKey(b), x = B.browser(SITE), sign = async () => { const o = await x.call('/auth/passkey/generate-authenticate-options'); return () => x.post('/auth/passkey/verify-authentication', { response: key.assert({ challenge: o.json.challenge, rpId: o.json.rpId, origin: SITE }) }); };
  isBusy(await held(table('core.users'), await sign())); assert.equal((await (await sign())()).status, 200); const o = await x.call('/auth/passkey/generate-authenticate-options'); assert.equal((await x.post('/auth/passkey/verify-authentication', { response: key.assert({ challenge: 'bm90IGl0', rpId: o.json.rpId, origin: SITE }) })).code, 'AUTHENTICATION_FAILED', 'what is not right is still said to be');
});
T('no code and nothing of the database in the log', () => { assert.doesNotMatch(said.filter((x) => /busy/.test(x)).join('\n'), /\d{6}|relation|select |insert |auth\.|core\./i); });
