/* A back office team member's ways in (KickRent spec 3.13 "บัญชีทีมงาน"; lib/staff-setup.js, lib/last-way.js, lib/app-number.js,
   0130, 0131): the first one takes a setup code, the last one stays, and a number from the app works once. Production's rules
   (no DEV_LOGIN), each site on its own address, the emailed codes read from the outbox. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { stepOf } from '../lib/app-number.js';
import { plainCode } from '../lib/staff-setup.js';
import { render } from '../messages.js';
import { fakePasskey } from './fake-passkey.js';

const SITE = 'https://example.com', SHOP = 'https://partner.example.com', ADMIN = 'https://admin.example.com';
const SECRET = 'test-secret-'.padEnd(40, 'x'), WHY = 'โทรยืนยันกับเจ้าตัวแล้ว', SCRIPT = fileURLToPath(new URL('../../deploy/make-admin.sh', import.meta.url));
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

test('a setup code is read as people say and type it', () => {
  assert.equal(plainCode(' abcd-0ol1 xyz9 '), 'ABCD0011XYZ9');
});
test('a number from the app belongs to its own 30 seconds, one before and one after for a clock a little off', async () => {
  const otp = createOTP('a secret', { digits: 6, period: 30 }), at = 1_800_000_015_000, now = Math.floor(at / 30000);
  for (const i of [-1, 0, 1]) assert.equal(await stepOf('a secret', await otp.hotp(now + i), at), now + i);
  for (const i of [-2, 2]) assert.equal(await stepOf('a secret', await otp.hotp(now + i), at), null);
  assert.equal(await stepOf('a secret', undefined, at), null);
});
test('the emails say who, what and when, in both languages, and never undefined', () => {
  for (const lang of ['th', 'en']) for (const self of [true, false]) for (const server of [true, false]) for (const what of ['made', 'reset', 'used', 'failed', 'done']) {
    const m = render('email.staff_setup', { to: 'a@example.com', lang, what, self, server, name: 'Nok', account: 'nok@example.com', by: server ? null : 'Somchai', way: 'app', note: WHY, at: '2026-12-26T03:00:00Z', adminUrl: `${ADMIN}/admin/` }, { siteUrl: SITE });
    assert.ok(m.subject && m.text.includes(`${ADMIN}/admin/`) && m.text.includes('10:00') && !/undefined|null/.test(m.subject + m.text + m.html), `${lang} ${what}`);
    assert.equal(m.text.includes('nok@example.com'), !self);
  }
});

describe('the back office team signs in', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, owner, ownerUrl, auth, partnerAuth, app, admin, dev, devAuth, devAdmin, boss, nimman, n = 0;
  const partner = { origin: SHOP, host: 'partner.example.com' }, logged = [];
  const env = { ...process.env, NODE_ENV: 'test', ADMIN_URL: ADMIN, PARTNER_URL: SHOP, PASSKEY_RP_ID: 'example.com', TRUSTED_ORIGINS: SITE, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };
  const log = Object.fromEntries(['info', 'warn', 'error', 'log'].map((k) => [k, (...x) => logged.push(x.map(String).join(' '))]));

  /** a browser at one site: keeps its cookies. /admin is the back office's own server */
  const browser = (at = ADMIN) => {
    const jar = new Map();
    const call = async (path, { method = 'GET', body, headers } = {}) => {
      const res = await (path.startsWith('/admin') ? admin : app).request(`${at}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', origin: at, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...headers } });
      for (const c of res.headers.getSetCookie()) { const [pair, ...rest] = c.split(';'), i = pair.indexOf('='); if (rest.some((x) => /^\s*max-age=0$/i.test(x))) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1)); }
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a redirect */ }
      return { status: res.status, json, headers: res.headers, code: json?.code || json?.error };
    };
    return { at, jar, call, post: (path, body = {}) => call(path, { method: 'POST', body }), token: () => decodeURIComponent(jar.get('__Secure-chounngang.session_token') || '').split('.')[0] };
  };
  const byCode = async (b, who) => {
    await worker`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code' and payload->>'to' = ${who.email}`;   // one a minute is for people
    assert.equal((await b.post('/auth/email-otp/send-verification-otp', { email: who.email, type: 'sign-in' })).status, 200);
    const [{ code }] = await worker`select payload->>'code' as code from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${who.email} order by id desc limit 1`;
    return b.post('/auth/sign-in/email-otp', { email: who.email, otp: code });
  };
  const inBy = async (who, at) => { const b = browser(at), r = await byCode(b, who); assert.equal(r.status, 200, JSON.stringify(r.json)); return b; };
  const options = (b) => b.call('/auth/passkey/generate-register-options');
  const addKey = async (b, key = fakePasskey()) => {
    const o = await options(b);
    return { key, r: o.status === 200 ? await b.post('/auth/passkey/verify-registration', { response: key.attest({ challenge: o.json.challenge, rpId: o.json.rp.id, origin: b.at }) }) : o };
  };
  const useKey = async (b, key) => { const o = await b.call('/auth/passkey/generate-authenticate-options'); return b.post('/auth/passkey/verify-authentication', { response: key.assert({ challenge: o.json.challenge, rpId: o.json.rpId, origin: b.at }) }); };
  const secretOf = (uri) => new TextDecoder().decode(base32.decode(new URL(uri).searchParams.get('secret')));
  const numberNow = (secret) => createOTP(secret, { digits: 6, period: 30 }).totp();
  const later = () => worker`update auth."twoFactor" set "lastUsedStep" = null`;   // as if the 30 seconds of the last number had gone by
  const setApp = async (b) => { const s = await b.post('/auth/two-factor/enable'); if (s.status !== 200) return { r: s }; const secret = secretOf(s.json.totpURI); return { secret, codes: s.json.backupCodes, r: await b.post('/auth/two-factor/verify-totp', { code: await numberNow(secret) }) }; };
  const byApp = async (who, secret, at) => { const b = browser(at); assert.equal((await byCode(b, who)).json.twoFactorRedirect, true); await later(); const r = await b.post('/auth/two-factor/verify-totp', { code: await numberNow(secret) }); assert.equal(r.status, 200, JSON.stringify(r.json)); return b; };
  const me = async (b) => { const r = await b.call('/admin/me'); return r.status === 200 ? r.json.role : r.code; };
  const use = (b, code) => b.post('/auth/staff-setup/code', { code });

  /** a new account. role: on the team, added on the team page by the boss */
  const person = async (role) => {
    const email = `staff-setup-${Date.now()}-${n += 1}@example.com`, [{ id }] = await worker`insert into core.users (email, display_name) values (${email}, ${`คนทดสอบ ${n}`}) returning id`;
    const who = { id, email }; if (role) await join(who, role); return who;
  };
  const join = async (who, role = 'support') => { const r = await boss.b.post('/admin/staff', { email: who.email, role, reason: WHY }); assert.equal(r.status, 201, JSON.stringify(r.json)); };
  const leave = async (who) => { const [{ v }] = await owner`select row_version as v from core.platform_staff where user_id = ${who.id}`; assert.equal((await boss.b.call(`/admin/staff/${who.id}`, { method: 'DELETE', body: { reason: WHY, rowVersion: v } })).status, 200); };
  const make = (who, body = {}, b = boss.b) => b.post(`/admin/staff/${who.id}/setup-code`, { reason: WHY, ...body });
  const code = async (who, body) => { const r = await make(who, body); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.code; };
  /** the whole way in: added, a code made, used, a passkey */
  const ready = async (role = 'support') => { const who = await person(role), b = await inBy(who); assert.equal((await use(b, await code(who))).status, 200); const { key, r } = await addKey(b); assert.equal(r.status, 200, JSON.stringify(r.json)); return { ...who, b, key }; };
  const has = async (who) => { const [r] = await owner`select (select count(*)::int from auth.passkey where "userId" = ${who.id}) as keys, coalesce((select "twoFactorEnabled" from auth."user" where id = ${who.id}), false) as app`; return [r.keys, r.app]; };
  const mails = async (who, to = who) => (await owner`select payload->>'what' as what from sys.outbox where event_type = 'email.staff_setup' and aggregate_id = ${who.id} and payload->>'to' = ${to.email} order by id`).map((x) => x.what);
  const history = async (who) => (await owner`select action from sys.audit_log where entity_type = 'core.platform_staff' and entity_id = ${who.id} order by id`).map((x) => x.action);
  const wrong = (c) => c.replace(/^./, (x) => (x === 'A' ? 'B' : 'A'));
  const age = (who, minutes) => owner`update auth.session set "createdAt" = now() - make_interval(mins => ${minutes}) where "userId" = ${who.id}`;
  const server = (...args) => spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, DATABASE_OWNER_URL: ownerUrl, ADMIN_URL: ADMIN } });

  before(async () => {
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = ''; ownerUrl = u.href; owner = connect(ownerUrl, { max: 2 });
    sql = connect(process.env.DATABASE_URL, { max: 4 }); worker = connect(process.env.DATABASE_WORKER_URL, { max: 8 }); adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 3 });
    const base = { workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: SITE, secret: SECRET, devLogin: false, env, partner, log };
    auth = createAuth(base); partnerAuth = createAuth({ ...base, forShops: true });
    app = createApp({ sql, worker, auth, partner, partnerAuth, devLogin: false, siteUrl: SITE, env, log });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: false, adminUrl: ADMIN, log });
    devAuth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log });
    dev = createApp({ sql, worker, auth: devAuth, devLogin: true, siteUrl: 'http://localhost:5192', log }); devAdmin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, adminUrl: '', log });
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    /* the first admin, from the server */
    const who = await person(), out = server(who.email); assert.equal(out.status, 0, out.stderr);
    const b = await inBy(who); assert.equal((await use(b, out.stdout.match(/\w{4}-\w{4}-\w{4}/)[0])).status, 200);
    const { key, r } = await addKey(b); assert.equal(r.status, 200, JSON.stringify(r.json)); boss = { ...who, b, key };
  });
  after(async () => {
    await owner`update core.platform_staff set archived_at = now() where archived_at is null and user_id in (select id from core.users where email like 'staff-setup-%')`.catch(() => {});
    await owner`update shop.shop_members set archived_at = now() where user_id in (select id from core.users where email like 'staff-setup-%')`.catch(() => {});
    await Promise.all([sql, worker, adminDb, owner].map((x) => x?.end())); await Promise.all([auth, partnerAuth, devAuth].map((x) => x?.close()));
  });

  /* ---------- the first way in ---------- */
  it('someone new: an emailed code, the setup code, a passkey, and the back office opens with their role; every admin hears of it', async () => {
    const who = await person('support'), b = await inBy(who);
    assert.equal(await me(b), 'staff_setup_required');
    assert.deepEqual((await b.call('/auth/staff-setup/status')).json, { open: false });
    const c = await code(who); assert.match(c, /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
    assert.equal((await use(b, ` ${c.toLowerCase().replaceAll('-', ' ')} `)).status, 200);
    assert.deepEqual((await b.call('/auth/staff-setup/status')).json, { open: true });
    assert.equal(await me(b), 'staff_setup_required');   // not before there is a way in
    const { key, r } = await addKey(b); assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await me(b), 'support');
    const again = browser(); assert.equal((await useKey(again, key)).status, 200); assert.equal(await me(again), 'support');
    assert.deepEqual(await mails(who, boss), ['made', 'used', 'done']); assert.deepEqual(await mails(who), ['made', 'used', 'done']);
    assert.deepEqual(await history(who), ['staff.add', 'staff.setup_made', 'staff.setup_used', 'staff.passkey_add']);
  });
  it('the authenticator app as the first way in', async () => {
    const who = await person('admin'), b = await inBy(who); await use(b, await code(who));
    const a = await setApp(b); assert.equal(a.r.status, 200, JSON.stringify(a.r.json)); assert.equal(a.codes.length, 10);
    assert.equal(await me(b), 'admin'); assert.equal(await me(await byApp(who, a.secret)), 'admin');
    assert.equal((await owner`select payload->>'way' as way from sys.outbox where event_type = 'email.staff_setup' and aggregate_id = ${who.id} and payload->>'what' = 'done' limit 1`)[0].way, 'app');
  });
  it('without the code nothing is added, on any site and by any sign-in, and the back office stays shut', async () => {
    const who = await person('support');
    for (const at of [ADMIN, SITE]) for (const how of ['email', 'phone', 'google', 'line', 'passkey', 'totp', 'other']) {
      const b = await inBy(who, at); await owner`update auth.session set "signInMethod" = ${how} where token = ${b.token()}`;
      for (const r of [await options(b), await b.post('/auth/passkey/verify-registration', { response: {} }), await b.post('/auth/two-factor/enable'), await b.post('/auth/two-factor/verify-totp', { code: '123456' })]) assert.deepEqual([r.status, r.code], [403, 'STAFF_SETUP_CODE_REQUIRED'], `${at} ${how}`);
      assert.equal(await me(b), at === ADMIN ? 'staff_setup_required' : 'admin_sign_in_required');
    }
    assert.deepEqual(await has(who), [0, false]);
  });
  it('the code goes with an emailed code only: not signed in, or signed in by Google, LINE or an older passkey, it is not used', async () => {
    const who = await person('support'), c = await code(who), b = await inBy(who);
    assert.equal((await use(browser(), c)).status, 401);
    for (const how of ['google', 'line', 'phone', 'passkey', 'other']) { await owner`update auth.session set "signInMethod" = ${how} where token = ${b.token()}`; assert.equal((await use(b, c)).code, 'EMAIL_SIGN_IN_REQUIRED', how); }
    await owner`update auth.session set "signInMethod" = 'email' where token = ${b.token()}`; await age(who, 11);
    assert.equal((await use(b, c)).code, 'REAUTH_REQUIRED');
    assert.equal((await use(await inBy(who), c)).status, 200);
  });
  it('a passkey or an app the account had before joining opens nothing; the code removes both and signs it out everywhere', async () => {
    const who = await person(), site = await inBy(who, SITE), { key, r } = await addKey(site); assert.equal(r.status, 200);
    const old = await setApp(site); assert.equal(old.r.status, 200);
    await join(who);
    const b = browser(); assert.equal((await useKey(b, key)).status, 200); assert.equal(await me(b), 'staff_setup_required');
    for (const x of [b, site]) { assert.equal((await options(x)).code, 'STAFF_SETUP_CODE_REQUIRED'); assert.equal((await x.post('/auth/two-factor/disable')).code, 'STAFF_SETUP_CODE_REQUIRED'); }
    const own = await byApp(who, old.secret); assert.equal(await me(own), 'staff_setup_required');   // still theirs to sign in with, until the code
    assert.equal((await use(own, await code(who))).status, 200); assert.deepEqual(await has(who), [0, false]);
    for (const x of [b, site]) assert.equal((await x.call('/auth/get-session')).json, null);
    assert.equal((await useKey(browser(), key)).status, 401);
    const mine = await addKey(own); assert.equal(mine.r.status, 200); assert.equal(await me(own), 'support');
  });
  it('taken off the team and added again: a new code, and what was set up before or meanwhile counts for nothing', async () => {
    const who = await ready(), waiting = await person('support'), c = await code(waiting);
    await leave(waiting); assert.equal((await use(await inBy(waiting), c)).code, 'SETUP_CODE_NONE');   // a code not used yet ends with it
    await join(waiting); assert.equal((await use(await inBy(waiting), c)).code, 'SETUP_CODE_NONE');
    await leave(who); assert.equal(await me(who.b), 'not_staff');
    const meanwhile = await addKey(await inBy(who, SITE)); assert.equal(meanwhile.r.status, 200);
    await join(who);
    for (const key of [who.key, meanwhile.key]) { const b = browser(); await useKey(b, key); assert.equal(await me(b), 'staff_setup_required'); }
    const b = await inBy(who); await use(b, await code(who)); assert.equal((await addKey(b)).r.status, 200); assert.equal(await me(b), 'support'); assert.deepEqual(await has(who), [1, false]);
  });
  it('sessions from before change nothing: those of a traveller now on the team, and those made while the owner of the account set up', async () => {
    const who = await person(), before1 = await inBy(who, SITE); await join(who);
    const other = await inBy(who), b = await inBy(who); await use(b, await code(who));
    const during = await inBy(who); assert.equal((await options(during)).code, 'STAFF_SETUP_CODE_REQUIRED'); assert.equal((await setApp(during)).r.code, 'STAFF_SETUP_CODE_REQUIRED');   // the ticket is this browser's own
    const { key } = await addKey(b), [{ id }] = await owner`select id from auth.passkey where "userId" = ${who.id}`;
    for (const x of [before1, other, during, await inBy(who), await inBy(who, SITE)]) {
      assert.notEqual((await options(x)).status, 200); assert.notEqual((await x.post('/auth/passkey/delete-passkey', { id })).status, 200); assert.notEqual(await me(x), 'support');
    }
    assert.deepEqual(await has(who), [1, false]); const again = browser(); await useKey(again, key); assert.equal(await me(again), 'support');
  });

  it('in and out of the team, up and down, in any order: since when someone is an admin (0122) and whether they are set up (0130) each keep their own count', async () => {
    const row = async (w) => (await owner`select role, archived_at, admin_since, sign_in_ready_at, row_version from core.platform_staff where user_id = ${w.id}`)[0];
    const is = async (w) => { const r = await row(w); return [r.role, !!r.archivedAt, !!r.adminSince, !!r.signInReadyAt]; }, role = async (w, to) => { const r = await boss.b.call(`/admin/staff/${w.id}`, { method: 'PUT', body: { role: to, note: null, reason: WHY, rowVersion: (await row(w)).rowVersion } }); assert.equal(r.status, 200, JSON.stringify(r.json)); };
    const setUp = async (w) => { const b = await inBy(w); assert.equal((await use(b, await code(w))).status, 200); assert.equal((await addKey(b)).r.status, 200); return b; };
    const who = await person('support'); assert.deepEqual(await is(who), ['support', false, false, false]);
    await role(who, 'admin'); assert.deepEqual(await is(who), ['admin', false, true, false]); const since = (await row(who)).adminSince;
    const b = await setUp(who); assert.deepEqual([await is(who), (await row(who)).adminSince], [['admin', false, true, true], since]);   // setting up does not start the week again
    await role(who, 'support'); assert.deepEqual(await is(who), ['support', false, false, true]); assert.equal(await me(b), 'support');
    await role(who, 'admin'); assert.deepEqual(await is(who), ['admin', false, true, true]); assert.ok((await row(who)).adminSince > since); assert.equal(await me(b), 'admin');
    const second = (await row(who)).adminSince; await leave(who); assert.deepEqual(await is(who), ['admin', true, false, false]); assert.equal(await me(b), 'not_staff');
    await join(who, 'admin'); assert.deepEqual(await is(who), ['admin', false, true, false]); assert.ok((await row(who)).adminSince > second);
    await leave(who); await join(who, 'support'); assert.deepEqual(await is(who), ['support', false, false, false]);
    /* the same from the server: made an admin, back after leaving, and cleared, which leaves the week as it is */
    assert.equal(server(who.email).status, 0); assert.deepEqual(await is(who), ['admin', false, true, false]);
    await setUp(who); const third = (await row(who)).adminSince; assert.equal(server('--reset', who.email).status, 0); assert.deepEqual([await is(who), (await row(who)).adminSince], [['admin', false, true, false], third]);
    await leave(who); assert.equal(server(who.email).status, 0); assert.deepEqual(await is(who), ['admin', false, true, false]); assert.ok((await row(who)).adminSince > third);
    /* every admin hears of a new one, from the back office (three times) or made on the server (twice, 0132), and of each code (0130) */
    const told = await owner`select event_type as type, payload->>'to' as to from sys.outbox where aggregate_id = ${boss.id} and event_type = 'email.staff_new_admin' and payload->>'whoEmail' = ${who.email}`; assert.equal(told.length, 5); assert.ok(told.every((x) => x.to === boss.email)); assert.ok((await mails(who, boss)).includes('made'));
  });

  /* ---------- the code itself ---------- */
  it('five wrong ones and the right one is refused too; four, and it still works; a slip in its length does not count', async () => {
    const a = await person('support'), b = await inBy(a), c = await code(a);
    assert.equal((await use(b, c.slice(0, 9))).code, 'SETUP_CODE_SHAPE');
    for (const left of [4, 3, 2, 1]) { const r = await use(b, wrong(c)); assert.deepEqual([r.status, r.code, r.json.left], [400, 'SETUP_CODE_WRONG', left]); }
    assert.equal((await use(b, wrong(c))).code, 'SETUP_CODE_LOCKED'); assert.equal((await use(b, c)).code, 'SETUP_CODE_LOCKED');
    assert.deepEqual(await mails(a, boss), ['made', 'failed']); assert.deepEqual(await mails(a), ['made', 'failed']); assert.ok((await history(a)).includes('staff.setup_failed'));
    const d = await person('support'), e = await inBy(d), f = await code(d); for (let i = 0; i < 4; i += 1) await use(e, wrong(f));
    assert.equal((await use(e, f)).status, 200);
  });
  it('it works for 24 hours, once, and a new one ends the one before', async () => {
    const who = await person('support'), first = await code(who), second = await code(who), b = await inBy(who);
    assert.equal((await use(b, first)).code, 'SETUP_CODE_WRONG');
    const at = (gap) => owner`update core.staff_setup_codes set expires_at = created_at + interval '24 hours' - ${gap}::interval where user_id = ${who.id} and archived_at is null`;
    await owner`update core.staff_setup_codes set created_at = now() - interval '24 hours 1 minute' where user_id = ${who.id} and archived_at is null`; await at('0'); assert.equal((await use(b, second)).code, 'SETUP_CODE_EXPIRED');
    await owner`update core.staff_setup_codes set created_at = now() - interval '23 hours 59 minutes' where user_id = ${who.id} and archived_at is null`; await at('0'); assert.equal((await use(b, second)).status, 200);
    assert.equal((await use(await inBy(who), second)).code, 'SETUP_CODE_NONE');
    assert.equal((await addKey(b)).r.status, 200); assert.equal((await use(await inBy(who), second)).code, 'SETUP_CODE_NONE'); assert.deepEqual(await has(who), [1, false]);
  });
  it('one person\'s code is nothing to another, and stays good for its own', async () => {
    const a = await person('support'), b = await person('support'), c = await code(a);
    assert.equal((await use(await inBy(b), c)).code, 'SETUP_CODE_NONE'); await code(b); assert.equal((await use(await inBy(b), c)).code, 'SETUP_CODE_WRONG');
    assert.equal((await use(await inBy(a), c)).status, 200);
  });
  it('sent from several browsers at once: one gets in, and wrong ones are counted together', async () => {
    const who = await person('support');
    for (let round = 0; round < 20; round += 1) {
      const c = await code(who), bs = await Promise.all([1, 2].map(async () => { const b = browser(), s = await owner`insert into auth.session (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "signInMethod", "signInApp") select ${crypto.randomUUID()}, ${who.id}, ${crypto.randomUUID()}, now() + interval '1 day', now(), now(), 'email', 'admin' where exists (select 1 from auth."user" where id = ${who.id}) returning token`; b.bearer = s[0]?.token; return b; }));
      if (!bs[0].bearer) { await inBy(who); round -= 1; continue; }   // the account's first sign-in makes its row
      const got = await Promise.all(bs.map((b) => b.call('/auth/staff-setup/code', { method: 'POST', body: { code: c }, headers: { authorization: `Bearer ${b.bearer}` } })));
      assert.deepEqual(got.map((r) => r.status === 200).sort(), [false, true], JSON.stringify(got.map((r) => r.json)));
    }
    const c = await code(who), bs = []; for (let i = 0; i < 5; i += 1) bs.push(await inBy(who));
    const all = await Promise.all(Array.from({ length: 50 }, (_, i) => use(bs[i % 5], wrong(c))));
    assert.equal(all.filter((r) => r.code === 'SETUP_CODE_WRONG').length, 4); assert.ok(all.every((r) => r.status >= 400)); assert.equal((await use(bs[0], c)).code, 'SETUP_CODE_LOCKED');
    assert.equal((await owner`select count(*)::int as n from sys.outbox where event_type = 'email.staff_setup' and aggregate_id = ${who.id} and payload->>'what' = 'failed' and payload->>'to' = ${who.email}`)[0].n, 1);
  });
  it('made by another admin who signed in within 10 minutes, with a reason; not by support, not for oneself, and not for someone set up', async () => {
    const who = await person('support'), helper = await ready('support'), done = await ready();
    assert.equal((await make(who, {}, helper.b)).code, 'admin_only'); assert.equal((await make(boss)).code, 'self'); assert.equal((await make(boss, { clear: true })).code, 'self');
    assert.equal((await make(who, { reason: 'x' })).status, 422); assert.equal((await make(done)).code, 'already_set_up');
    assert.equal((await make(await person())).code, 'not_staff');
    await age(boss, 11); assert.equal((await make(who)).code, 'reauth_required'); assert.equal((await owner`select 1 from core.staff_setup_codes where user_id = ${who.id}`).length, 0);
    await age(boss, 0); const r = await make(who); assert.equal(r.status, 201); assert.equal(r.headers.get('cache-control'), 'no-store');
    /* the page shows that one is waiting, never which */
    const row = (await boss.b.call('/admin/staff')).json.staff.find((s) => s.userId === who.id); assert.deepEqual([row.ready, !!row.codeUntil], [false, true]); assert.ok(!JSON.stringify(row).includes(r.json.code));
  });
  it('the code is in no email, history, log or table', async () => {
    const who = await person('support'), c = await code(who), b = await inBy(who); await use(b, wrong(c)); await use(b, c);
    for (const [{ schema, name }] of (await owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('core', 'auth', 'sys')`).map((x) => [x])) {
      const [{ hit }] = await owner`select exists (select 1 from ${owner.unsafe(`"${schema}"."${name}"`)} t where t::text ilike ${`%${c}%`} or t::text ilike ${`%${c.replaceAll('-', '')}%`}) as hit`; assert.equal(hit, false, `${schema}.${name}`);
    }
    assert.ok(!logged.some((l) => l.includes(c) || l.includes(c.replaceAll('-', '')))); assert.deepEqual(await mails(who, boss), ['made', 'used']);
  });
  it('every admin gets one email, and one line in the history', async () => {
    const more = [await ready('admin'), await ready('admin')], who = await person('support'), sum = async () => (await history(who)).filter((x) => x === 'staff.setup_made').length;
    await code(who); for (const a of [boss, ...more]) assert.deepEqual(await mails(who, a), ['made']); assert.equal(await sum(), 1);
  });

  /* ---------- all lost ---------- */
  it('all lost: another admin clears the ways in and makes a code; the old ones stop, everywhere is signed out, a new one is set', async () => {
    const who = await ready(), a = await setApp(who.b); assert.equal(a.r.status, 200); const site = await byApp(who, a.secret, SITE);
    const c = await code(who, { clear: true });
    assert.equal(await me(who.b), 'not_signed_in'); assert.equal((await site.call('/auth/get-session')).json, null); assert.deepEqual(await has(who), [0, false]);
    assert.equal((await useKey(browser(), who.key)).status, 401);
    const b = browser(), step = await byCode(b, who); assert.equal(step.json.twoFactorRedirect, undefined);   // no app to ask for any more, and no backup codes
    assert.equal(await me(b), 'staff_setup_required'); assert.equal((await use(b, c)).status, 200); assert.equal((await addKey(b)).r.status, 200); assert.equal(await me(b), 'support');
    assert.deepEqual(await mails(who, boss), ['made', 'used', 'done', 'reset', 'used', 'done']); assert.ok((await history(who)).includes('staff.setup_reset'));
  });
  it('from the server: a new code for an admin who cannot get in, once; an admin who can is left as they are', async () => {
    const who = await ready('admin'), plain = server(who.email); assert.equal(plain.status, 0, plain.stderr); assert.doesNotMatch(plain.stdout, /\w{4}-\w{4}-\w{4}/); assert.equal(await me(who.b), 'admin');
    const out = server('--reset', who.email.toUpperCase()); assert.equal(out.status, 0, out.stderr); const c = out.stdout.match(/\w{4}-\w{4}-\w{4}/)[0];
    assert.equal(await me(who.b), 'not_signed_in'); const b = await inBy(who); assert.equal((await use(b, c)).status, 200); assert.equal((await addKey(b)).r.status, 200); assert.equal(await me(b), 'admin');
    assert.equal((await use(await inBy(who), c)).code, 'SETUP_CODE_NONE');
    const [log1] = await owner`select actor_user_id, program_name from sys.audit_log where entity_id = ${who.id} and action = 'staff.setup_reset'`; assert.deepEqual([log1.actorUserId, log1.programName], [null, 'deploy/make-admin.sh']);
    assert.ok((await mails(who, boss)).includes('reset'));
    for (const bad of [['nobody-here@example.com'], ['--other', who.email], []]) assert.notEqual(server(...bad).status, 0);
    for (const role of [sql, worker, adminDb]) await assert.rejects(role`select * from core.make_admin_on_server(${who.email}, true)`, /permission denied/);
    for (const role of [sql, worker]) await assert.rejects(role`select * from core.new_staff_code(${who.id}, true, ${WHY}, null)`, /permission denied/);
    await assert.rejects(adminDb`update core.platform_staff set sign_in_ready_at = now() where user_id = ${who.id}`, /permission denied/);
  });

  /* ---------- changing them later, and the last one ---------- */
  it('set up: another way is added or removed only when signed in with a passkey or a code and the app. Google and LINE are neither, nor do they open the back office', async () => {
    const who = await ready(), [{ id }] = await owner`select id from auth.passkey where "userId" = ${who.id}`;
    for (const at of [ADMIN, SITE]) for (const how of ['email', 'google', 'line', 'phone', 'other']) {
      const b = await inBy(who, at); await owner`update auth.session set "signInMethod" = ${how} where token = ${b.token()}`;
      for (const r of [await options(b), await b.post('/auth/two-factor/enable'), await b.post('/auth/passkey/delete-passkey', { id })]) assert.deepEqual([r.status, r.code], [403, 'PASSKEY_SESSION_REQUIRED'], how);
      if (at === ADMIN) assert.equal(await me(b), 'strong_sign_in_required', how);
    }
    assert.deepEqual(await has(who), [1, false]); assert.ok(!('adminGoogle' in (await browser(SITE).call('/sign-in-methods')).json));
    assert.equal((await addKey(who.b)).r.status, 200); assert.deepEqual(await has(who), [2, false]);
  });
  it('the last way in stays, whichever it is; with two, one goes', async () => {
    const who = await ready(), keyId = async () => (await owner`select id from auth.passkey where "userId" = ${who.id}`)[0]?.id, del = async () => who.b.post('/auth/passkey/delete-passkey', { id: await keyId() });
    assert.deepEqual([(await del()).code, await me(who.b)], ['LAST_SIGN_IN_METHOD', 'support']);
    const a = await setApp(who.b); assert.equal(a.r.status, 200); assert.equal((await del()).status, 200);
    const off = await who.b.post('/auth/two-factor/disable'); assert.deepEqual([off.status, off.code], [409, 'LAST_SIGN_IN_METHOD']); assert.deepEqual(await has(who), [0, true]);
    assert.equal((await byCode(browser(), who)).json.twoFactorRedirect, true);
    assert.equal((await addKey(who.b)).r.status, 200); assert.equal((await who.b.post('/auth/two-factor/disable')).status, 200); assert.deepEqual(await has(who), [1, false]);
    assert.equal((await owner`select count(*)::int as n from sys.outbox where event_type = 'email.staff_passkey' and aggregate_id = ${who.id} and payload->>'added' = 'false'`)[0].n, 1);
  });
  it('the last two asked to go at once, 20 times over: one stays, on the back office and on the shop site', async () => {
    const who = await ready(), key = (id, table = 'passkey') => owner`insert into auth.${owner.unsafe(`"${table}"`)} (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt") values (${id}, 't', 'x', ${who.id}, ${id}, 0, 'singleDevice', false, now()) on conflict (id) do nothing`;
    const del = (b, id) => b.post('/auth/passkey/delete-passkey', { id });
    for (let i = 0; i < 20; i += 1) {
      await owner`delete from auth.passkey where "userId" = ${who.id}`; await key(`a${i}`); await key(`b${i}`);
      assert.deepEqual((await Promise.all([del(who.b, `a${i}`), del(who.b, `b${i}`)])).map((r) => r.status).sort(), [200, 409]); assert.deepEqual(await has(who), [1, false]);
      await owner`delete from auth.passkey where "userId" = ${who.id}`; await key(`c${i}`); await owner`update auth."user" set "twoFactorEnabled" = true where id = ${who.id}`;
      await owner`insert into auth."twoFactor" (id, secret, "backupCodes", "userId", verified) values (${`t${i}`}, 'x', 'x', ${who.id}, true)`;
      assert.deepEqual((await Promise.all([del(who.b, `c${i}`), who.b.post('/auth/two-factor/disable')])).map((r) => r.status).sort(), [200, 409]);
      assert.equal((await has(who)).filter(Boolean).length, 1); await owner`delete from auth."twoFactor" where "userId" = ${who.id}`; await owner`update auth."user" set "twoFactorEnabled" = false where id = ${who.id}`;
    }
    const shop = await person(); await worker`insert into shop.shop_members (shop_id, user_id, role) values (${nimman}, ${shop.id}, 'owner')`;
    const b = await inBy(shop, SHOP); assert.equal((await addKey(b)).r.status, 200);
    const left = async () => (await owner`select (select count(*) from auth."shopPasskey" where "userId" = ${shop.id})::int + (select count(*) from auth."shopTwoFactor" where "userId" = ${shop.id} and verified)::int as n`)[0].n;
    for (let i = 0; i < 20; i += 1) {
      await owner`delete from auth."shopPasskey" where "userId" = ${shop.id}`; await owner`insert into auth."shopPasskey" (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt") values (${`s${i}`}, 't', 'x', ${shop.id}, ${`s${i}`}, 0, 'singleDevice', false, now())`; await owner`update auth."shopTwoFactor" set verified = true where "userId" = ${shop.id}`;
      assert.deepEqual((await Promise.all([del(b, `s${i}`), b.post('/auth/shop-sign-in/app/remove')])).map((r) => r.status).sort(), [200, 409]); assert.equal(await left(), 1);
    }
  });
  it('a traveller may remove the last one, and someone in a shop their own at the customer site', async () => {
    for (const member of [false, true]) {
      const who = await person(); if (member) await worker`insert into shop.shop_members (shop_id, user_id, role) values (${nimman}, ${who.id}, 'staff')`;
      const b = await inBy(who, SITE); await addKey(b); const [{ id }] = await owner`select id from auth.passkey where "userId" = ${who.id}`;
      assert.equal((await b.post('/auth/passkey/delete-passkey', { id })).status, 200); assert.deepEqual(await has(who), [0, false]);
    }
  });
  it('someone in a shop too: the shop site asks for no setup code, and its ways in open no back office', async () => {
    const who = await person('support'); await worker`insert into shop.shop_members (shop_id, user_id, role) values (${nimman}, ${who.id}, 'staff')`;
    const b = await inBy(who, SHOP), { key, r } = await addKey(b); assert.equal(r.status, 200, JSON.stringify(r.json));
    const bearer = await admin.request(`${ADMIN}/api/admin/me`, { headers: { authorization: `Bearer ${b.token()}` } }); assert.equal((await bearer.json()).error, 'admin_sign_in_required');
    assert.equal((await useKey(browser(), key)).status, 401); assert.equal(await me(await inBy(who)), 'staff_setup_required'); assert.deepEqual(await has(who), [0, false]);
  });
  it('an account on the team is not closed until it is off it; closed and signed up again, it is another account and not on the team', async () => {
    const who = await ready(), b = await inBy(who, SITE); assert.equal((await b.post('/me/delete', { confirm: 'DELETE' })).code, 'staff_member');
    await leave(who); assert.equal((await (await (async () => b)()).post('/me/delete', { confirm: 'DELETE' })).status, 200);
    const again = await inBy(who); assert.equal(await me(again), 'not_staff'); assert.equal((await addKey(await inBy(who, SITE))).r.status, 200);
  });
  it('a remembered device does not skip the app for the team, and asking for a code says the same whoever it is', async () => {
    const who = await person('support'), b = await inBy(who); await use(b, await code(who)); const { secret } = await setApp(b);
    const s = browser(SITE); await byCode(s, who); await later(); await s.post('/auth/two-factor/verify-totp', { code: await numberNow(secret), trustDevice: true }); await s.post('/auth/sign-out'); assert.equal((await byCode(s, who)).json.twoFactorRedirect, true);
    const answers = []; for (const x of [who, await person('support'), await person(), { email: `nobody-${Date.now()}@example.com` }]) { await owner`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code'`; const r = await browser().post('/auth/email-otp/send-verification-otp', { email: x.email, type: 'sign-in' }); answers.push(JSON.stringify([r.status, r.json])); }
    assert.equal(new Set(answers).size, 1);
  });

  /* ---------- a number from the app, once ---------- */
  it('a number from the app signs in once, on any device; the same one again is told to wait, and is no wrong guess', async () => {
    const who = await person(), b = await inBy(who, SITE), { secret, codes, r } = await setApp(b); assert.equal(r.status, 200);
    const half = async () => { const x = browser(SITE); assert.equal((await byCode(x, who)).json.twoFactorRedirect, true); return x; }, send = (x, c) => x.post('/auth/two-factor/verify-totp', { code: c });
    await later(); const [x, y] = [await half(), await half()], c = await numberNow(secret);
    assert.equal((await send(x, c)).status, 200);
    for (let i = 0; i < 6; i += 1) { const again = await send(y, c); assert.deepEqual([again.status, again.code], [409, 'APP_NUMBER_USED']); }
    assert.equal((await owner`select coalesce("failedVerificationCount", 0) as n from auth."twoFactor" where "userId" = ${who.id}`)[0].n, 0);
    await later(); assert.equal((await send(y, await numberNow(secret))).status, 200);   // the next one works, on the same first step
    /* an older number than the last used is no newer for being unused */
    const z = await half(); await owner`update auth."twoFactor" set "lastUsedStep" = ${Math.floor(Date.now() / 30000) + 1} where "userId" = ${who.id}`; assert.equal((await send(z, await numberNow(secret))).code, 'APP_NUMBER_USED');
    /* several at once: one */
    const all = [await half(), await half(), await half(), await half()]; await later(); const same = await numberNow(secret);
    assert.deepEqual((await Promise.all(all.map((q) => send(q, same)))).map((q) => q.status).sort(), [200, 409, 409, 409]);
    /* a backup code likewise */
    const two = [await half(), await half()]; const spent = await Promise.all(two.map((q) => q.post('/auth/two-factor/verify-backup-code', { code: codes[0] })));
    assert.equal(spent.filter((q) => q.status === 200).length, 1); assert.notEqual((await (await half()).post('/auth/two-factor/verify-backup-code', { code: codes[0] })).status, 200);
  });
  it('the number that set the app up is used by that, on the customer site and on the shop site', async () => {
    const who = await person(), b = await inBy(who, SITE), { secret } = await setApp(b), x = browser(SITE); await byCode(x, who); assert.equal((await x.post('/auth/two-factor/verify-totp', { code: await numberNow(secret) })).code, 'APP_NUMBER_USED');
    const shop = await person(); await worker`insert into shop.shop_members (shop_id, user_id, role) values (${nimman}, ${shop.id}, 'staff')`; const s = await inBy(shop, SHOP);
    const key = secretOf((await s.post('/auth/shop-sign-in/app/start')).json.totpURI), c = await numberNow(key); assert.equal((await s.post('/auth/shop-sign-in/app/confirm', { code: c })).status, 200);
    const y = browser(SHOP); await byCode(y, shop); assert.equal((await y.post('/auth/two-factor/verify-totp', { code: c })).code, 'APP_NUMBER_USED');
    await owner`update auth."shopTwoFactor" set "lastUsedStep" = null where "userId" = ${shop.id}`; assert.equal((await y.post('/auth/two-factor/verify-totp', { code: await numberNow(key) })).status, 200);
  });

  /* ---------- wrong sign-in codes (0140) ---------- */
  const seen = async (who) => (await owner`select row_version as n, wrong_at, told_at from core.staff_wrong_codes where user_id = ${who.id}`)[0] ?? null;
  /** counted beside the answer, not before it: until n of them are */
  const counted = async (who, n) => { for (let i = 0; i < 200; i += 1) { if (((await seen(who))?.n ?? 1) - 1 >= n) break; await new Promise((r) => { setTimeout(r, 10); }); } assert.equal((await seen(who)).n - 1, n); };
  const warned = async (who) => { const all = (await owner`select u.id, u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null and u.email is not null order by u.id`), m = await owner`select aggregate_id as id, payload from sys.outbox where event_type = 'email.staff_wrong_codes' and payload->>'whoEmail' = ${who.email} order by id`, b = await owner`select user_id as id, title, body from core.notifications where event = 'team_wrong_codes' and body like ${`${who.email}%`}`;
    assert.ok(all.length > 0); for (const x of all) assert.equal(b.filter((y) => y.id === x.id).length, m.filter((y) => y.id === x.id).length); assert.equal(m.length % all.length, 0, 'every admin alike'); assert.equal(b.length, m.length); return { times: m.length / all.length, mails: m, bells: b }; };
  const guess = (who, code = '000000', at = ADMIN) => browser(at).post('/auth/sign-in/email-otp', { email: who.email, otp: code });
  const ago = (who, gap) => owner`update core.staff_wrong_codes set wrong_at = array(select t - ${gap}::interval from unnest(wrong_at) t order by t), told_at = told_at - ${gap}::interval where user_id = ${who.id}`;
  it('five wrong codes within 15 minutes on a team account: every admin has one email and one line in the bell, which name the account and not what was typed', async () => {
    const who = await person('support'); for (let i = 0; i < 4; i += 1) assert.equal((await guess(who, '918273')).code, 'INVALID_OTP'); await counted(who, 4); assert.equal((await warned(who)).times, 0);
    await guess(who, '918273', SITE); await counted(who, 5); const w = await warned(who); assert.equal(w.times, 1);
    for (const lang of ['th', 'en']) { const m = render('email.staff_wrong_codes', { ...w.mails[0].payload, lang }, { siteUrl: SITE }); assert.ok(m.text.includes(who.email) && /5/.test(m.subject)); assert.doesNotMatch(m.subject + m.text, /918273|undefined|null/); } assert.doesNotMatch(JSON.stringify([w.mails, w.bells]), /918273/);
    /* and however many more */
    await Promise.all(Array.from({ length: 25 }, () => guess(who))); await counted(who, 30); assert.equal((await warned(who)).times, 1); assert.equal((await seen(who)).wrongAt.length, 5);
  });
  it('sent all at once: still one', async () => { const who = await person('admin'); await Promise.all(Array.from({ length: 20 }, () => guess(who))); await counted(who, 20); assert.equal((await warned(who)).times, 1); });
  it('five that took longer than 15 minutes are nothing; quiet for 15 minutes and then five more is another time; without a break, once a day', async () => {
    const who = await person('support'); for (let i = 0; i < 3; i += 1) await guess(who); await counted(who, 3); await ago(who, '15 minutes'); for (let i = 0; i < 4; i += 1) await guess(who); await owner`select 1`; for (let i = 0; i < 100 && (await seen(who)).wrongAt.length < 4; i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.equal((await warned(who)).times, 0);
    await guess(who); for (let i = 0; i < 100 && (await seen(who)).wrongAt.length < 5; i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.equal((await warned(who)).times, 1);
    const five = async () => { const { n } = await seen(who); for (let i = 0; i < 5; i += 1) await guess(who); await counted(who, n - 1 + 5); };
    await ago(who, '14 minutes'); await five(); assert.equal((await warned(who)).times, 1, 'it never stopped'); await ago(who, '15 minutes'); await five(); assert.equal((await warned(who)).times, 2);
    await owner`update core.staff_wrong_codes set told_at = told_at - interval '24 hours' where user_id = ${who.id}`; await five(); assert.equal((await warned(who)).times, 3);
  });
  it('the numbers of the app and the backup codes count too, with the emailed ones; a right code, one used twice and somebody not on the team do not', async () => {
    const who = await person('support'), b = await inBy(who); assert.equal((await use(b, await code(who))).status, 200); const { secret, r } = await setApp(b); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(await seen(who), null);
    const x = browser(); assert.equal((await byCode(x, who)).json.twoFactorRedirect, true); const now = await numberNow(secret), bad = now === '000000' ? '111111' : '000000'; await later(); assert.equal(await seen(who), null);
    for (let i = 0; i < 2; i += 1) assert.equal((await x.post('/auth/two-factor/verify-totp', { code: bad })).code, 'INVALID_CODE'); assert.equal((await x.post('/auth/two-factor/verify-backup-code', { code: 'aaaaa-aaaaa' })).code, 'INVALID_BACKUP_CODE'); await counted(who, 3);
    await guess(who); await guess(who); await counted(who, 5); assert.equal((await warned(who)).times, 1);
    const other = await person(); await inBy(other, SITE); const said = await guess(other), staff = await guess(who); assert.deepEqual([said.status, said.json], [staff.status, staff.json], 'the answer does not tell who is on the team'); for (let i = 0; i < 6; i += 1) await guess(other); await guess(who); await counted(who, 7); assert.equal(await seen(other), null); assert.equal((await warned(who)).times, 1);
    await leave(who); await guess(who); await new Promise((r2) => { setTimeout(r2, 100); }); assert.equal((await seen(who)).n - 1, 7, 'no longer on the team');
    await assert.rejects(sql`select core.wrong_staff_code(${who.id}::uuid, null, null)`, /permission denied/); await assert.rejects(adminDb`select * from core.staff_wrong_codes`, /permission denied/);
  });

  /* ---------- a test machine ---------- */
  it('with DEV_LOGIN the sample accounts, and anyone added there, get in as before', async () => {
    const who = await person('support'), signIn = async (email) => (await (await dev.request('/api/auth/dev/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })).json()).token;
    for (const email of ['admin@example.com', 'support@example.com', who.email]) assert.equal((await devAdmin.request('/api/admin/me', { headers: { authorization: `Bearer ${await signIn(email)}` } })).status, 200, email);
    const token = await signIn(who.email); assert.equal((await dev.request('/api/auth/passkey/generate-register-options', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  });
});
