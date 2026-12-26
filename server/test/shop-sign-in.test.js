/* Signing in to the shop site: a passkey made there, or an emailed code with an authenticator app (lib/shop-sign-in.js, 0084).
   Every case of the KickRent spec's "กรณีบัญชีร้าน", and the ways round it. The codes are the real ones, read from the outbox. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it, test } from 'node:test';
import { createOTP } from '@better-auth/utils/otp';
import { base32 } from '@better-auth/utils/base32';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { authPathAllowed, createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { deviceName } from '../lib/shop-devices.js';
import { strongForShop } from '../lib/shop-sign-in.js';
import { render } from '../messages.js';
import { fakePasskey } from './fake-passkey.js';

const SITE = 'https://example.com', SHOP = 'https://partner.example.com', ADMIN = 'https://admin.example.com';
const SECRET = 'test-secret-'.padEnd(40, 'x'), WHY = 'ตรวจบัตรประชาชนทางวิดีโอแล้ว มือถือหาย';
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

test('the strong ways in: a passkey or the app. An emailed or SMS code, Google and LINE are a first step', () => {
  for (const m of ['passkey', 'totp']) assert.ok(strongForShop(m), m);
  for (const m of ['email', 'phone', 'google', 'line', 'other', 'dev', null, undefined]) assert.ok(!strongForShop(m), String(m));
  assert.ok(strongForShop('dev', true) && !strongForShop('email', true));
});

test('the shop site does not answer the plugin\'s own ways to change the app', () => {
  for (const p of ['/two-factor/enable', '/two-factor/disable', '/two-factor/get-totp-uri', '/two-factor/send-otp', '/shop-sign-in/anything']) assert.ok(!authPathAllowed(p, { forShops: true }), p);
  assert.ok(authPathAllowed('/two-factor/enable') && !authPathAllowed('/shop-sign-in/app/start'));   // the customer site: as it was
});

test('a device in a few of our own words, whatever the browser says of itself', () => {
  const says = {
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36': 'Chrome · Android',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1': 'Safari · iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1': 'Chrome · iPhone',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0': 'Edge · Windows',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15': 'Safari · Mac',
  };
  for (const [ua, name] of Object.entries(says)) assert.equal(deviceName(ua), name);
  for (const odd of [undefined, '', '<b>call 081 234 5678</b>', 'curl/8.7']) assert.equal(deviceName(odd), '');
});

test('the emails about a new device and two-step sign-in, in both languages', () => {
  const ctx = { siteUrl: SITE, partnerUrl: SHOP };
  for (const lang of ['th', 'en']) {
    for (const self of [true, false]) {
      const m = render('email.shop_new_device', { to: 'a@example.com', lang, self, shops: ['Nimman Wheels'], name: 'Nok', account: 'nok@example.com', device: '', at: '2026-12-25T03:00:00Z' }, ctx);
      assert.ok(m.text.includes(`${SHOP}/#/${self ? 'sign-in' : 'team'}`) && m.text.includes(`${SITE}/#/help`) && m.text.includes('nok@example.com') && m.text.includes('10:00'));
      assert.doesNotMatch(m.subject + m.text + m.html, /undefined|null/);
    }
    const [on, off] = [true, false].map((x) => render('email.account_two_factor', { to: 'a@example.com', lang, on: x }, ctx));
    assert.notEqual(on.subject, off.subject);
    assert.ok([on, off].every((m) => m.text.includes(`${SITE}/#/account/security`) && !/undefined/.test(m.text + m.html)));
  }
});

test('the account\'s owner is told of each change, in both languages', () => {
  for (const lang of ['th', 'en']) for (const what of ['passkey_added', 'passkey_removed', 'app_added', 'app_changed', 'app_removed', 'codes_new', 'reset']) {
    const m = render('email.shop_sign_in', { to: 'a@example.com', lang, what }, { siteUrl: SITE, partnerUrl: SHOP });
    assert.ok(m.subject && m.text.includes(`${SHOP}/#/sign-in`) && !/undefined/.test(m.text + m.html), `${lang} ${what}`);
  }
});

describe('signing in to the shop site', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, partnerAuth, app, admin, nimman, options, n = 0;
  const partner = { origin: SHOP, host: 'partner.example.com' };
  const env = { ...process.env, NODE_ENV: 'test', ADMIN_URL: ADMIN, PARTNER_URL: SHOP, PASSKEY_RP_ID: 'example.com', TRUSTED_ORIGINS: SITE, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };

  /** a browser at one site: keeps its cookies */
  const browser = (at, { ua, on } = {}) => {
    const jar = new Map();
    const call = async (path, { method = 'GET', body, shop, headers } = {}) => {
      const res = await (on ?? app).request(`${at}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', origin: at, ...(ua && { 'user-agent': ua }),
        ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...(shop && { 'x-shop-id': shop }), ...headers } });
      for (const c of res.headers.getSetCookie()) { const [pair, ...rest] = c.split(';'), i = pair.indexOf('='); if (rest.some((x) => /^\s*max-age=0$/i.test(x))) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1)); }
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a redirect */ }
      return { status: res.status, json, headers: res.headers, code: json?.code || json?.error };
    };
    const post = (path, body = {}) => call(path, { method: 'POST', body });
    const token = () => decodeURIComponent(jar.get('__Secure-chounngang.session_token') || '').split('.')[0];
    return { at, jar, call, post, token };
  };
  const codeFor = async (email) => {
    await worker`update sys.outbox set created_at = created_at - interval '2 hours' where event_type = 'email.sign_in_code' and payload->>'to' = ${email}`;   // the limit of one a minute is for people
    const r = await browser(SITE).post('/auth/email-otp/send-verification-otp', { email, type: 'sign-in' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return (await worker`select payload->>'code' as code from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${email} order by id desc limit 1`)[0].code;
  };
  const byCode = async (b, email) => b.post('/auth/sign-in/email-otp', { email, otp: await codeFor(email) });
  const secretOf = (uri) => new TextDecoder().decode(base32.decode(new URL(uri).searchParams.get('secret')));
  const numberNow = (secret) => createOTP(secret, { digits: 6, period: 30 }).totp();
  /** the app's next number: each works once (0131), so as if the 30 seconds of the last one had gone by */
  const numberOf = async (secret) => { await worker`update auth."shopTwoFactor" set "lastUsedStep" = null`; await worker`update auth."twoFactor" set "lastUsedStep" = null`; return numberNow(secret); };
  const wrong = (number) => String((Number(number) + 123457) % 1000000).padStart(6, '0');

  /** a new account that works for the shop nimman-wheels (role), or for none */
  const person = async (role) => {
    const email = `shop-sign-in-${Date.now()}-${n += 1}@example.com`;
    const [{ id }] = await worker`insert into core.users (email, display_name) values (${email}, ${`คนทดสอบ ${n}`}) returning id`;
    if (role) await worker`insert into shop.shop_members (shop_id, user_id, role) values (${nimman}, ${id}, ${role})`;
    return { id, email };
  };
  const setApp = async (b) => {
    const s = await b.post('/auth/shop-sign-in/app/start');
    assert.equal(s.status, 200, JSON.stringify(s.json));
    const secret = secretOf(s.json.totpURI), r = await b.post('/auth/shop-sign-in/app/confirm', { code: await numberOf(secret) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return { secret, codes: r.json.backupCodes };
  };
  const addKey = async (b, key = fakePasskey(), over = {}) => {
    const o = await b.call('/auth/passkey/generate-register-options');
    if (o.status !== 200) return { key, r: o };
    return { key, options: o.json, r: await b.post('/auth/passkey/verify-registration', { response: key.attest({ challenge: o.json.challenge, rpId: o.json.rp.id, origin: b.at, ...over }) }) };
  };
  const useKey = async (b, key, over = {}) => {
    const o = await b.call('/auth/passkey/generate-authenticate-options');
    return b.post('/auth/passkey/verify-authentication', { response: key.assert({ challenge: o.json.challenge, rpId: o.json.rpId, origin: b.at, ...over }) });
  };
  const overview = (b, how) => b.call('/partner/overview', { shop: nimman, ...how });
  const methodOf = async (b) => (await worker`select "signInMethod" as m, "signInApp" as app from auth.session where token = ${b.token()}`)[0];
  const mails = async (who) => (await worker`select payload->>'what' as what from sys.outbox where event_type = 'email.shop_sign_in' and payload->>'to' = ${who.email} order by id`).map((x) => x.what);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 }); worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 }); adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    options = { workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: SITE, secret: SECRET, devLogin: false, env, partner, log: { info: () => {}, error: () => {} } };
    auth = createAuth(options); partnerAuth = createAuth({ ...options, forShops: true });
    app = createApp({ sql, worker, auth, partner, partnerAuth, devLogin: false, siteUrl: SITE, env, log: { error: console.error } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, adminUrl: ADMIN, log: { error: console.error } });
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
  });
  after(async () => {
    await worker`update shop.shop_members set archived_at = now() where user_id in (select id from core.users where email like 'shop-sign-in-%')`.catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end(), auth?.close(), partnerAuth?.close()]);
  });

  for (const role of ['owner', 'manager', 'staff']) it(`the first time, with an emailed code (${role}): only setting up opens, and then the shop`, async () => {
    const who = await person(role), b = browser(SHOP);
    assert.equal((await byCode(b, who.email)).status, 200);
    /* the shop's data, and what only someone with no shop does first */
    for (const path of ['/partner/overview', '/partner/shops', '/partner/bookings', '/partner/threads', '/partner/tours', '/partner/guides', '/partner/packages', '/partner/tax-invoices', '/me/shop-applications', '/me/profile']) {
      const r = await b.call(path, { shop: nimman });
      assert.deepEqual([r.status, r.code], [403, 'shop_sign_in_setup_required'], path);
    }
    const me = (await b.call('/me')).json;
    assert.deepEqual([me.shops, me.invites, me.signIn], [[], [], { strong: false, set: false, passkeys: 0, app: false, hasShop: true }]);
    const old = b.token();
    const { codes } = await setApp(b);
    assert.equal(codes.length, 10);
    assert.deepEqual({ ...await methodOf(b) }, { m: 'totp', app: 'partner' });
    assert.notEqual(b.token(), old);   // a new session: the one from the code is gone
    assert.equal((await worker`select 1 from auth.session where token = ${old}`).length, 0);
    assert.equal((await overview(b)).status, 200);
    assert.equal((await b.call('/me')).json.shops[0].shopId, nimman);
    assert.deepEqual(await mails(who), ['app_added']);
  });

  it('a session made with a code before this, as a cookie or a Bearer token, opens no shop data', async () => {
    const who = await person('owner'), b = browser(SHOP);
    await byCode(b, who.email);
    const bearer = await app.request(`${SHOP}/api/partner/overview`, { headers: { authorization: `Bearer ${b.token()}`, 'x-shop-id': nimman } });
    assert.deepEqual([bearer.status, (await bearer.json()).error], [403, 'shop_sign_in_setup_required']);
    /* nor one marked with any other weak way */
    for (const m of ['phone', 'google', 'line', 'other', 'dev', null]) {
      await worker`update auth.session set "signInMethod" = ${m} where token = ${b.token()}`;
      assert.equal((await overview(b)).status, 403, String(m));
    }
  });

  it('with the app set up: a code and then the app\'s number, never the code alone', async () => {
    const who = await person('owner'), first = browser(SHOP);
    await byCode(first, who.email);
    const { secret } = await setApp(first), b = browser(SHOP);
    const step1 = await byCode(b, who.email);
    assert.deepEqual([step1.status, step1.json], [200, { twoFactorRedirect: true, twoFactorMethods: ['totp'] }]);
    assert.equal(b.token(), '');
    assert.equal((await overview(b)).status, 401);
    assert.equal((await worker`select 1 from auth.session where "userId" = ${who.id} and "signInMethod" = 'email'`).length, 0);
    /* setting up another way with the code alone: there is no session to do it with */
    assert.equal((await b.post('/auth/shop-sign-in/app/start')).status, 401);
    assert.equal((await b.call('/auth/passkey/generate-register-options')).status, 401);
    const good = await numberOf(secret);
    assert.equal((await b.post('/auth/two-factor/verify-totp', { code: wrong(good) })).code, 'INVALID_CODE');
    assert.equal((await b.post('/auth/two-factor/verify-totp', { code: good, trustDevice: true })).status, 200);
    assert.equal((await methodOf(b)).m, 'totp');
    assert.equal((await overview(b)).status, 200);
    /* "remember this device" is not taken: the next sign-in on this browser asks again */
    await b.post('/auth/sign-out');
    assert.ok(![...b.jar.keys()].some((k) => k.includes('trust_device')));
    assert.equal((await byCode(b, who.email)).json.twoFactorRedirect, true);
  });

  it('a "remember this device" cookie of the customer site does not skip the app here', async () => {
    const who = await person('owner'), first = browser(SHOP);
    await byCode(first, who.email); await setApp(first);
    const c = browser(SITE); await byCode(c, who.email);
    const uri = (await c.post('/auth/two-factor/enable')).json.totpURI;
    await c.post('/auth/two-factor/verify-totp', { code: await numberOf(secretOf(uri)) });
    await c.post('/auth/sign-out'); await byCode(c, who.email);
    assert.equal((await c.post('/auth/two-factor/verify-totp', { code: await numberOf(secretOf(uri)), trustDevice: true })).status, 200);
    const trust = [...c.jar].filter(([k]) => k.includes('trust_device'));
    assert.equal(trust.length, 1);
    const b = browser(SHOP); trust.forEach(([k, v]) => b.jar.set(k, v));
    assert.equal((await byCode(b, who.email)).json.twoFactorRedirect, true);
  });

  it('a passkey made on the shop site opens it, first time and after; it is tied to that site', async () => {
    const who = await person('staff'), b = browser(SHOP);
    await byCode(b, who.email);
    const { key, options, r } = await addKey(b);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([options.rp.id, options.authenticatorSelection.userVerification, options.authenticatorSelection.residentKey], ['partner.example.com', 'required', 'required']);
    assert.equal(r.json.backupCodes.length, 10);
    assert.ok(!('session' in r.json) && !JSON.stringify(r.json).includes(b.token()));   // the session goes in the cookie only
    assert.deepEqual({ ...await methodOf(b) }, { m: 'passkey', app: 'partner' });
    assert.equal((await overview(b)).status, 200);
    const again = browser(SHOP), into = await useKey(again, key);
    assert.equal(into.status, 200, JSON.stringify(into.json));
    assert.ok(!JSON.stringify(into.json).includes(again.token()));
    assert.equal((await overview(again)).status, 200);
    /* a device that did not check who holds it */
    assert.notEqual((await useKey(browser(SHOP), key, { verified: false })).status, 200);
    /* a code alone: only the passkey or a backup code goes on from there */
    const c = browser(SHOP);
    assert.deepEqual((await byCode(c, who.email)).json, { twoFactorRedirect: true, twoFactorMethods: [] });
    assert.equal((await overview(c)).status, 401);
    assert.equal((await c.post('/auth/two-factor/verify-backup-code', { code: r.json.backupCodes[0] })).status, 200);
    assert.equal((await overview(c)).status, 200);
    /* and it is no way in to the customer site */
    assert.equal((await useKey(browser(SITE), key)).code, 'PASSKEY_NOT_FOUND');
    assert.deepEqual(await mails(who), ['passkey_added']);
  });

  it('a passkey added on the customer site never opens the shop site, whatever it signs', async () => {
    const who = await person('owner'), first = browser(SHOP);
    await byCode(first, who.email); await setApp(first);
    /* someone who got into the customer site adds a key of their own there */
    const c = browser(SITE); await byCode(c, who.email);
    const { key, r } = await addKey(c);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await useKey(browser(SITE), key)).status, 200);
    /* and signs for the shop site: its address, its RP ID, its challenge, all right */
    for (const rpId of ['partner.example.com', 'example.com']) {
      const b = browser(SHOP), got = await useKey(b, key, { rpId });
      assert.deepEqual([got.status, got.code], [401, 'PASSKEY_NOT_FOUND'], rpId);
      assert.equal((await overview(b)).status, 401);
    }
    /* registering it with the shop's address through the customer site is refused, and leaves nothing on the shop's side */
    for (const over of [{ origin: SHOP }, { origin: SHOP, rpId: 'partner.example.com' }, { rpId: 'partner.example.com' }]) assert.notEqual((await addKey(c, fakePasskey(), over)).r.status, 200, JSON.stringify(over));
    assert.equal((await worker`select 1 from auth."shopPasskey" where "userId" = ${who.id}`).length, 0);
    /* nor does the customer site's session add one on the shop site */
    const stolen = browser(SHOP); for (const [k, v] of c.jar) stolen.jar.set(k, v);
    assert.equal((await stolen.call('/auth/passkey/generate-register-options')).code, 'OTHER_SITE_SESSION');
    assert.equal((await stolen.post('/auth/shop-sign-in/app/start')).code, 'OTHER_SITE_SESSION');
  });

  it('a session from a code alone cannot add or change a way in once there is one', async () => {
    const who = await person('owner'), weak = browser(SHOP), first = browser(SHOP);
    await byCode(first, who.email); await byCode(weak, who.email);
    await weak.post('/auth/shop-sign-in/app/start');   // begun before the account had anything
    const { key, r } = await addKey(first);
    assert.equal(r.status, 200);
    assert.equal((await weak.call('/me')).json.user, null);   // signed out by it
    /* and if such a session were there all the same */
    await worker`update auth.session set "signInMethod" = 'email' where token = ${first.token()}`;
    const id = (await worker`select id from auth."shopPasskey" where "userId" = ${who.id}`)[0].id;
    for (const [path, method, body] of [['/auth/passkey/generate-register-options', 'GET'], ['/auth/passkey/verify-registration', 'POST', { response: {} }], ['/auth/passkey/delete-passkey', 'POST', { id }], ['/auth/passkey/update-passkey', 'POST', { id, name: 'x' }],
      ['/auth/two-factor/generate-backup-codes', 'POST', {}], ['/auth/shop-sign-in/app/start', 'POST', {}], ['/auth/shop-sign-in/app/confirm', 'POST', { code: '123456' }], ['/auth/shop-sign-in/app/remove', 'POST', {}]]) {
      const x = await first.call(path, { method, body });
      assert.deepEqual([x.status, x.code], [403, 'SHOP_STRONG_SIGN_IN_REQUIRED'], path);
    }
    assert.deepEqual([(await overview(first)).code, (await first.call('/me')).json.signIn.set], ['shop_strong_sign_in_required', true]);
    /* a strong Bearer token beside a weak cookie does not carry it through */
    const strong = browser(SHOP); await useKey(strong, key);
    assert.equal((await first.call('/auth/passkey/generate-register-options', { headers: { authorization: `Bearer ${strong.token()}` } })).code, 'SHOP_STRONG_SIGN_IN_REQUIRED');
    for (const path of ['/auth/two-factor/enable', '/auth/two-factor/disable', '/auth/two-factor/get-totp-uri']) assert.equal((await strong.post(path)).status, 404, path);
  });

  it('turning the app on, off or over on the customer site changes nothing on the shop site', async () => {
    const who = await person('owner'), b = browser(SHOP);
    await byCode(b, who.email);
    const { secret } = await setApp(b);
    const c = browser(SITE);
    assert.ok(!(await byCode(c, who.email)).json.twoFactorRedirect);   // the shop's app is not asked for on the customer site
    const on = await c.post('/auth/two-factor/enable');
    const theirs = secretOf(on.json.totpURI);
    assert.equal((await c.post('/auth/two-factor/verify-totp', { code: await numberOf(theirs) })).status, 200);
    const mine = browser(SHOP);
    assert.equal((await byCode(mine, who.email)).json.twoFactorRedirect, true);
    assert.equal((await mine.post('/auth/two-factor/verify-totp', { code: await numberOf(theirs) })).code, 'INVALID_CODE');   // the customer site's app
    assert.equal((await mine.post('/auth/two-factor/verify-backup-code', { code: on.json.backupCodes[0] })).code, 'INVALID_BACKUP_CODE');
    assert.equal((await c.post('/auth/two-factor/disable')).status, 200);
    const after = browser(SHOP);
    assert.equal((await byCode(after, who.email)).json.twoFactorRedirect, true);
    assert.equal((await after.post('/auth/two-factor/verify-totp', { code: await numberOf(secret) })).status, 200);
  });

  it('each backup code works once; new ones need a strong sign-in of the last 10 minutes, and end the old', async () => {
    const who = await person('manager'), b = browser(SHOP);
    await byCode(b, who.email);
    const { codes } = await setApp(b);
    const by = async (code) => { const x = browser(SHOP); await byCode(x, who.email); return { x, r: await x.post('/auth/two-factor/verify-backup-code', { code }) }; };
    const one = await by(codes[0]);
    assert.equal(one.r.status, 200, JSON.stringify(one.r.json));
    assert.equal((await overview(one.x)).status, 200);
    assert.equal((await by(codes[0])).r.code, 'INVALID_BACKUP_CODE');
    await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${b.token()}`;
    for (const path of ['/auth/two-factor/generate-backup-codes', '/auth/shop-sign-in/app/start', '/auth/shop-sign-in/app/remove']) assert.equal((await b.post(path)).code, 'REAUTH_REQUIRED', path);
    assert.equal((await b.call('/auth/passkey/generate-register-options')).code, 'REAUTH_REQUIRED');
    const fresh = await one.x.post('/auth/two-factor/generate-backup-codes');
    assert.equal(fresh.json.backupCodes.length, 10);
    assert.equal((await by(codes[1])).r.code, 'INVALID_BACKUP_CODE');
    assert.equal((await by(fresh.json.backupCodes[0])).r.status, 200);
    assert.deepEqual(await mails(who), ['app_added', 'codes_new']);
  });

  it('wrong numbers run out: 5 for one sign-in, 10 in a row lock the account for 15 minutes', async () => {
    const who = await person('owner'), first = browser(SHOP);
    await byCode(first, who.email);
    const { secret, codes } = await setApp(first);
    const attempts = async () => { const b = browser(SHOP), said = []; await byCode(b, who.email); for (let i = 0; i < 6; i += 1) said.push((await b.post('/auth/two-factor/verify-totp', { code: wrong(await numberOf(secret)) })).code); return said; };
    assert.deepEqual(await attempts(), [...Array(5).fill('INVALID_CODE'), 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE']);
    assert.deepEqual((await attempts()).slice(0, 5), Array(5).fill('INVALID_CODE'));
    const b = browser(SHOP); await byCode(b, who.email);
    assert.equal((await b.post('/auth/two-factor/verify-totp', { code: await numberOf(secret) })).code, 'ACCOUNT_TEMPORARILY_LOCKED');   // the right one too
    assert.equal((await b.post('/auth/two-factor/verify-backup-code', { code: codes[0] })).code, 'ACCOUNT_TEMPORARILY_LOCKED');
    /* someone already signed in cannot use the page to try numbers without a count */
    assert.equal((await first.post('/auth/two-factor/verify-totp', { code: '000000' })).code, 'ALREADY_SIGNED_IN');
    await worker`update auth."shopTwoFactor" set "lockedUntil" = now() - interval '1 second' where "userId" = ${who.id}`;
    const later = browser(SHOP); await byCode(later, who.email);
    assert.equal((await later.post('/auth/two-factor/verify-totp', { code: await numberOf(secret) })).status, 200);
  });

  it('changing the app keeps the old one until the new one works; the last way in cannot be removed', async () => {
    const who = await person('owner'), b = browser(SHOP);
    await byCode(b, who.email);
    const old = await setApp(b);
    assert.equal((await b.post('/auth/shop-sign-in/app/remove')).code, 'LAST_SHOP_METHOD');
    const start = await b.post('/auth/shop-sign-in/app/start'), next = secretOf(start.json.totpURI);
    assert.equal((await b.post('/auth/shop-sign-in/app/confirm', { code: wrong(await numberOf(next)) })).code, 'INVALID_CODE');
    const mid = browser(SHOP); await byCode(mid, who.email);
    assert.equal((await mid.post('/auth/two-factor/verify-totp', { code: await numberOf(old.secret) })).status, 200);
    const token = b.token();
    assert.equal((await b.post('/auth/shop-sign-in/app/confirm', { code: await numberOf(next) })).status, 200);
    assert.equal(b.token(), token);   // it was a strong session already
    const now = browser(SHOP); await byCode(now, who.email);
    assert.equal((await now.post('/auth/two-factor/verify-totp', { code: await numberOf(old.secret) })).code, 'INVALID_CODE');
    assert.equal((await now.post('/auth/two-factor/verify-totp', { code: await numberOf(next) })).status, 200);
    /* a passkey beside it: then the app can go, and then the passkey is the last */
    const { r } = await addKey(b);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(!('backupCodes' in r.json));   // it keeps the codes it has
    assert.equal((await b.post('/auth/shop-sign-in/app/remove')).status, 200);
    const [{ id }] = (await b.call('/auth/passkey/list-user-passkeys')).json;
    assert.equal((await b.post('/auth/passkey/delete-passkey', { id })).code, 'LAST_SHOP_METHOD');
    const last = browser(SHOP);
    assert.deepEqual((await byCode(last, who.email)).json.twoFactorMethods, []);   // still not the code alone
    assert.notEqual((await last.post('/auth/two-factor/verify-totp', { code: await numberOf(next) })).status, 200);
    assert.deepEqual(await mails(who), ['app_added', 'app_changed', 'passkey_added', 'app_removed']);
  });

  it('someone with no shop applies, or joins one, before setting up; then sets up before seeing it', async () => {
    const who = await person(), b = browser(SHOP);
    await byCode(b, who.email);
    assert.deepEqual((await b.call('/me')).json.signIn, { strong: false, set: false, passkeys: 0, app: false, hasShop: false });
    assert.equal((await b.call('/me/shop-applications')).status, 200);
    assert.equal((await b.post('/shop-applications', { shopName: 'ร้านทดสอบล็อกอิน', city: 'cnx', bikes: 2, phone: '0812223344' })).status, 201);
    assert.equal((await b.call('/partner/shops')).code, 'shop_sign_in_setup_required');
const boss = browser(SHOP); await byCode(boss, (await person('owner')).email); await setApp(boss);
    const invited = await boss.call('/partner/team/invites', { method: 'POST', shop: nimman, body: { email: who.email, role: 'staff' } });
    assert.ok(invited.status < 300, JSON.stringify(invited.json));
    const { id } = (await b.call('/me')).json.invites[0];
    assert.equal((await b.call('/me')).json.invites.length, 1);
    assert.equal((await b.post(`/me/invites/${id}/accept`)).status, 200);
    for (const path of ['/partner/overview', '/me/shop-applications']) assert.equal((await b.call(path, { shop: nimman })).code, 'shop_sign_in_setup_required', path);
    await setApp(b);
    assert.equal((await overview(b)).status, 200);
  });

  it('Google (or LINE), when it is turned on: a first step like the code, with the second after it', async () => {
    const who = await person('owner'), first = browser(SHOP);
    const google = async (b) => {   // Google itself is played here: its answer to the code, and who it says signed in
      const go = await b.post('/auth/sign-in/social', { provider: 'google', callbackURL: `${SHOP}/` });
      const asked = new URL(go.json.url), real = globalThis.fetch, part = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
      const now = Math.floor(Date.now() / 1000), nonce = asked.searchParams.get('nonce');
      const idToken = `${part({ alg: 'none' })}.${part({ iss: 'https://accounts.google.com', aud: 'g', sub: who.id, email: who.email, email_verified: true, name: 'G', iat: now, exp: now + 600, ...(nonce && { nonce }) })}.x`;
      globalThis.fetch = async (url) => Response.json(String(url).includes('token') ? { access_token: 'a', id_token: idToken, token_type: 'Bearer', expires_in: 600 } : {});
      try { return await b.call(`/auth/callback/google?code=c&state=${asked.searchParams.get('state')}`); } finally { globalThis.fetch = real; }
    };
    const one = await google(first);
    assert.equal(one.status, 302, JSON.stringify(one.json));
    assert.equal((await methodOf(first))?.m, 'google', one.headers.get('location'));
    assert.equal((await overview(first)).code, 'shop_sign_in_setup_required');
    const { secret } = await setApp(first), b = browser(SHOP), two = await google(b);
    assert.deepEqual([two.status, two.headers.get('location')], [302, `${SHOP}/?signin=app`]);
    assert.equal(b.token(), '');
    assert.equal((await b.post('/auth/two-factor/verify-totp', { code: await numberOf(secret) })).status, 200);
    assert.equal((await overview(b)).status, 200);
  });

  describe('a sign-in from a new device (0091)', () => {
    const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    const COOKIE = '__Host-cn-shop-device';
    let shopId, owner;
    /* a shop of its own for each test, so its owners hear of nobody else */
    const shop = async (...owners) => {
      const [s] = await worker`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, open_time, close_time, deposit_per_bike, commission_rate, status)
        select ${`device-${Date.now()}-${n += 1}`}, ${`ร้านเครื่อง ${n}`}, ${`Device Shop ${n}`}, city_id, area_name, location, phone, open_time, close_time, deposit_per_bike, commission_rate, 'pending' from shop.shops where id = ${nimman} returning id, name_th`;
      for (const o of owners) await worker`insert into shop.shop_members (shop_id, user_id, role) values (${s.id}, ${o.id}, 'owner')`;
      return s;
    };
    const joins = (who, id, role = 'staff') => worker`insert into shop.shop_members (shop_id, user_id, role) values (${id}, ${who.id}, ${role})`;
    const told = async (o) => (await worker`select payload, aggregate_id from sys.outbox where event_type = 'email.shop_new_device' and payload->>'to' = ${o.email} order by id`).map((x) => x.payload);
    const devices = (who) => worker`select * from auth."shopDevice" where "userId" = ${who.id}`;
    /* signed in for the first time on `b`, with the app and a passkey set up */
    const start = async (b, who) => { await byCode(b, who.email); const app1 = await setApp(b); return { ...app1, key: (await addKey(b)).key }; };
    const again = async (b, how) => { await b.post('/auth/sign-out'); return how(b); };

    before(async () => { owner = await person(); shopId = (await shop(owner)).id; });

    it('S-0080 S-0081 · the owner hears once of each new device, by any way in; the same one again says nothing', async () => {
      const who = await person(), a = browser(SHOP); await joins(who, shopId);
      const { secret, codes, key } = await start(a, who);
      assert.equal((await told(owner)).length, 1);   // the very first, where an outsider with the email would come in
      /* the same browser: out, and in again by each of the three */
      const byApp = async (b) => { await byCode(b, who.email); return b.post('/auth/two-factor/verify-totp', { code: await numberOf(secret) }); };
      const byBackup = (code) => async (b) => { await byCode(b, who.email); return b.post('/auth/two-factor/verify-backup-code', { code }); };
      const byKey = (b) => useKey(b, key);
      for (const way of [byApp, byBackup(codes[0]), byKey]) assert.equal((await again(a, way)).status, 200);
      assert.equal((await told(owner)).length, 1);
      /* three others, one way each */
      for (const [i, way] of [byApp, byBackup(codes[1]), byKey].entries()) {
        const b = browser(SHOP, { ua: PHONE });
        assert.equal((await way(b)).status, 200);
        assert.equal((await told(owner)).length, i + 2);
        assert.equal((await again(b, way === byKey ? way : byKey)).status, 200);
        assert.equal((await told(owner)).length, i + 2, 'the same one again');
      }
      const last = (await told(owner)).at(-1);
      assert.deepEqual([last.device, last.account, last.self, last.shops.length], ['Chrome · Android', who.email, false, 1]);
      assert.ok(Math.abs(Date.now() - new Date(last.at)) < 60_000);
      assert.deepEqual(Object.keys(last).sort(), ['account', 'at', 'device', 'lang', 'name', 'self', 'shops', 'to']);   // no address, no whole user agent
      assert.equal((await told(who)).length, 0);   // staff are not told
    });

    it('keeps a hash of the cookie, sent to the shop site\'s own address only', async () => {
      const who = await person(), b = browser(SHOP); await joins(who, shopId);
      await start(b, who);
      const value = b.jar.get(COOKIE), rows = await devices(who);
      assert.match(value, /^[\w-]{43}$/);
      assert.equal(rows.length, 1);
      assert.ok(!JSON.stringify(rows).includes(value));
      const { key } = await addKey(b);
      await b.post('/auth/sign-out');
      const res = await useKey(b, key), set = res.headers.getSetCookie().find((c) => c.startsWith(COOKIE));
      for (const part of [/HttpOnly/i, /Secure/i, /SameSite=Lax/i, /Path=\/(;|$)/i, /Max-Age=34560000/i]) assert.match(set, part);
      assert.doesNotMatch(set, /Domain=/i);
      /* a value we never gave out is not taken over */
      const c = browser(SHOP), planted = 'x'.repeat(43); c.jar.set(COOKIE, planted);
      await useKey(c, key);
      assert.notEqual(c.jar.get(COOKIE), planted);
    });

    it('a sign-in that is not finished is no known device, and tells nobody', async () => {
      const who = await person(), a = browser(SHOP); await joins(who, shopId);
      const { secret, key } = await start(a, who), was = (await told(owner)).length;
      const b = browser(SHOP);
      await byCode(b, who.email);
      assert.notEqual((await b.post('/auth/two-factor/verify-totp', { code: wrong(await numberOf(secret)) })).status, 200);
      assert.notEqual((await useKey(browser(SHOP), fakePasskey())).status, 200);
      assert.deepEqual([b.jar.has(COOKIE), (await devices(who)).length, (await told(owner)).length], [false, 1, was]);
      assert.equal((await useKey(b, key)).status, 200);
      assert.equal((await told(owner)).length, was + 1);   // and then it is new
    });

    it('each owner hears of their own shops only; an owner of two gets one email; an owner hears of themselves', async () => {
      const [one, two, both, off] = [await person(), await person(), await person(), await person()];
      const [s1, s2] = [await shop(one, both), await shop(two, both)];
      await joins(off, s1.id, 'owner'); await worker`update shop.shop_members set archived_at = now() where user_id = ${off.id}`;   // no longer one
      const who = await person(); await joins(who, s1.id); await joins(who, s2.id, 'manager');
      await start(browser(SHOP), who);
      assert.deepEqual((await told(one)).map((m) => m.shops), [[s1.nameTh]]);
      assert.deepEqual((await told(two)).map((m) => m.shops), [[s2.nameTh]]);
      assert.deepEqual((await told(both)).map((m) => m.shops.sort()), [[s1.nameTh, s2.nameTh].sort()]);
      assert.equal((await told(off)).length, 0);
      await start(browser(SHOP), one);
      assert.deepEqual((await told(one)).map((m) => m.self), [false, true]);
      assert.equal((await told(both)).at(-1).account, one.email);
      assert.equal((await told(two)).length, 1);
    });

    it('two people on one browser are each new to it once', async () => {
      const [x, y] = [await person(), await person()], b = browser(SHOP); await joins(x, shopId); await joins(y, shopId);
      const was = (await told(owner)).length, kx = (await start(b, x)).key;
      await b.post('/auth/sign-out');
      const ky = (await start(b, y)).key;
      for (const k of [kx, ky, kx]) assert.equal((await again(b, () => useKey(b, k))).status, 200);
      assert.equal((await told(owner)).length, was + 2);
    });

    it('signed in already when this began: known from the next visit, with no email', async () => {
      const who = await person(), b = browser(SHOP), gone = browser(SHOP); await joins(who, shopId);
      const { key } = await start(b, who); await useKey(gone, key);
      /* as before 0091: no device kept, no cookie. Then the migration's own line */
      await worker`delete from auth."shopDevice" where "userId" = ${who.id}`; b.jar.delete(COOKIE); gone.jar.delete(COOKIE);
      const file = await readFile(new URL('../../db/migrations/0091_shop_devices.sql', import.meta.url), 'utf8');
      const [line] = file.match(/INSERT INTO auth\."shopDevice"[^;]+/);
      await worker.unsafe(`${line} AND "userId" = '${who.id}'`);
      const was = (await told(owner)).length;
      assert.equal((await devices(who)).length, 2);
      await gone.post('/auth/sign-out');   // before it came back: forgotten with its sign-in
      assert.equal((await b.call('/me')).status, 200);
      assert.match(b.jar.get(COOKIE), /^[\w-]{43}$/);
      const cookie = b.jar.get(COOKIE); await b.call('/me');
      assert.equal(b.jar.get(COOKIE), cookie);   // given once
      assert.deepEqual((await devices(who)).map((d) => [!!d.tokenHash, d.sessionId]), [[true, null]]);
      assert.equal((await again(b, () => useKey(b, key))).status, 200);
      assert.equal((await told(owner)).length, was);
      await useKey(gone, key);
      assert.equal((await told(owner)).length, was + 1);
    });

    it('when it cannot be written down, the sign-in still works', async () => {
      const who = await person(), a = browser(SHOP); await joins(who, shopId);
      const { key } = await start(a, who), logged = [];
      const broken = new Proxy(worker, { get: (t, k) => (k === 'begin' ? async () => { throw new Error('no devices today'); } : t[k]) });
      const auth2 = createAuth({ ...options, worker: broken, forShops: true, log: { info: () => {}, error: (m) => logged.push(m) } });
      const b = browser(SHOP, { on: createApp({ sql, worker, auth, partner, partnerAuth: auth2, devLogin: false, siteUrl: SITE, env, log: { error: console.error } }) });
      assert.equal((await useKey(b, key)).status, 200);
      assert.equal((await b.call('/me')).json.user.id, who.id);
      assert.ok(logged.some((m) => m.includes('no devices today')) && !b.jar.has(COOKIE));
      await auth2.close();
    });

    it('the customer site gives no such cookie and tells no owner; clearing someone\'s sign-in forgets their devices', async () => {
      const who = await person(), c = browser(SITE), b = browser(SHOP); await joins(who, shopId);
      const was = (await told(owner)).length;
      assert.equal((await byCode(c, who.email)).status, 200);
      await c.call('/me');
      assert.deepEqual([[...c.jar.keys()].some((k) => k.includes('device')), (await told(owner)).length], [false, was]);
      await start(b, who);
      assert.equal((await devices(who)).length, 1);
      await adminDb`select * from auth.reset_shop_sign_in(${who.id})`;
      assert.equal((await devices(who)).length, 0);
      await start(b, who);
      assert.equal((await told(owner)).length, was + 2);
    });
  });

  it('a customer who turns two-step sign-in on or off is emailed; signing in with it is not', async () => {
    const who = await person(), c = browser(SITE);
    const notes = async () => (await worker`select payload->'on' as on from sys.outbox where event_type = 'email.account_two_factor' and payload->>'to' = ${who.email} order by id`).map((x) => x.on);
    await byCode(c, who.email);
    const uri = (await c.post('/auth/two-factor/enable')).json.totpURI, number = () => numberOf(secretOf(uri));
    assert.deepEqual(await notes(), []);   // not on until the first number is right
    assert.notEqual((await c.post('/auth/two-factor/verify-totp', { code: wrong(await number()) })).status, 200);
    assert.deepEqual(await notes(), []);
    assert.equal((await c.post('/auth/two-factor/verify-totp', { code: await number() })).status, 200);
    assert.deepEqual(await notes(), [true]);
    /* in again on another browser, and "confirm it's you" on this one: neither turns anything on */
    for (const b of [browser(SITE), c]) { await byCode(b, who.email); assert.equal((await b.post('/auth/two-factor/verify-totp', { code: await number() })).status, 200); }
    assert.deepEqual(await notes(), [true]);
    assert.equal((await c.post('/auth/two-factor/disable')).status, 200);
    assert.deepEqual(await notes(), [true, false]);
  });

  describe('the team clears it, when phone and backup codes are both gone', () => {
    const team = async (email) => {
      const b = browser(ADMIN);
      const [u] = await worker`select id from core.users where email = ${email}`;
      const r = await byCode({ ...b, post: async (path, body) => { const x = await app.request(`${SITE}/api${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: ADMIN } }); b.jar.set('s', x.headers.getSetCookie().find((c) => c.includes('session_token=')).split(';')[0].split('=').slice(1).join('=')); return { status: x.status }; } }, email);
      assert.equal(r.status, 200);
      const token = decodeURIComponent(b.jar.get('s')).split('.')[0];
      const call = async (path, body) => { const x = await admin.request(`${ADMIN}/api/admin${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } }); return { status: x.status, json: await x.json() }; };
      return { id: u.id, token, call };
    };

    it('an admin, with a reason and a recent sign-in: the person starts again with an emailed code', async () => {
      const who = await person('owner'), b = browser(SHOP), c = browser(SITE);
      await byCode(b, who.email); const { codes } = await setApp(b); const { key } = await addKey(b);
      await byCode(c, who.email); const theirs = await addKey(c);
      const boss = await team('admin@example.com'), path = `/customers/${who.id}/shop-sign-in/reset`;
      const seen = (await boss.call(`/customers/${who.id}`)).json.shopSignIn;
      assert.deepEqual([seen.set, seen.passkeys, seen.app, seen.shops[0].role], [true, 1, true, 'owner']);
      assert.ok((await boss.call(path, { reason: '' })).status >= 400);
      await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${boss.token}`;
      assert.equal((await boss.call(path, { reason: WHY })).json.error, 'reauth_required');
      await worker`update auth.session set "createdAt" = now() where token = ${boss.token}`;
      const done = await boss.call(path, { reason: WHY });
      assert.deepEqual([done.status, done.json.shopSignIn?.set], [200, false], JSON.stringify(done.json));
      assert.equal((await overview(b)).status, 401);   // signed out there
      assert.equal((await c.call('/me')).json.user.id, who.id);   // the customer site stays as it was
      assert.equal((await useKey(browser(SITE), theirs.key)).status, 200);
      assert.equal((await useKey(browser(SHOP), key)).code, 'PASSKEY_NOT_FOUND');
      const [log] = await worker`select risk, reason, actor_user_id, before from sys.audit_log where action = 'shop.sign_in_reset' and entity_id = ${who.id}`;
      assert.deepEqual([log.risk, log.reason, log.actorUserId, log.before], ['risky', WHY, boss.id, { passkeys: 1, app: true }]);
      assert.equal((await mails(who)).at(-1), 'reset');
      const again = browser(SHOP);
      assert.ok(!(await byCode(again, who.email)).json.twoFactorRedirect);
      assert.equal((await overview(again)).code, 'shop_sign_in_setup_required');
      const next = await setApp(again);
      assert.ok(!next.codes.includes(codes[0]));
      assert.equal((await boss.call(`/customers/${boss.id}/shop-sign-in/reset`, { reason: WHY })).json.error, 'self');
    });

    it('not support, and not for someone who has nothing set up; the back office\'s role reads no keys', async () => {
      const who = await person('owner'), support = await team('support@example.com'), boss = await team('admin@example.com'), path = `/customers/${who.id}/shop-sign-in/reset`;
      assert.equal((await support.call(path, { reason: WHY })).json.error, 'admin_only');
      assert.equal((await boss.call(path, { reason: WHY })).json.error, 'shop_sign_in_not_set');
      for (const q of ['select secret from auth."shopTwoFactor"', 'select "backupCodes" from auth."shopTwoFactor"', 'select "publicKey" from auth."shopPasskey"', 'delete from auth."shopPasskey"', 'update auth."user" set "shopTwoFactorEnabled" = false']) {
        await assert.rejects(adminDb.unsafe(q), /permission denied/, q);
      }
      for (const q of ['select 1 from auth."shopPasskey"', `select auth.reset_shop_sign_in('${who.id}')`]) await assert.rejects(sql.unsafe(q), /permission denied/, q);
    });
  });
});
