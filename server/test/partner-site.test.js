/* The shop site on its own address (PARTNER_URL, lib/partner-site.js): its own sign-in, checked here at the API with the
   cookies each site really sets, and as Bearer tokens. Plus what goes with it: old links, links in emails, webhooks, and
   not starting in production without the address. The parts that need the database are skipped without its URLs. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { createAdminApp } from '../admin/app.js';
import { tokensOf } from '../admin/session.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { opens, partnerSiteFrom, shopHome } from '../lib/partner-site.js';
import { addDays } from '../lib/pricing.js';
import { createCheckout } from '../lib/stripe-checkout.js';
import { render } from '../messages.js';

const SITE = 'https://example.com', SHOP = 'https://partner.example.com', ADMIN = 'https://admin.example.com';
const SECRET = 'test-secret-'.padEnd(40, 'x');
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

test('PARTNER_URL: needed in production, an address alone, and a host name no other site of ours has', () => {
  assert.equal(partnerSiteFrom({}), null);   // a developer's machine: /partner/ on the main address
  assert.throws(() => partnerSiteFrom({ NODE_ENV: 'production' }), /PARTNER_URL must be set/);
  assert.deepEqual(partnerSiteFrom({ NODE_ENV: 'production', PARTNER_URL: `${SHOP}/`, PUBLIC_URL: SITE, ADMIN_URL: ADMIN }), { origin: SHOP, host: 'partner.example.com' });
  for (const bad of ['partner.example.com', 'ftp://partner.example.com', `${SHOP}/partner/`, `${SHOP}?x=1`]) assert.throws(() => partnerSiteFrom({ PARTNER_URL: bad }), /PARTNER_URL must be/, bad);
  /* cookies go by host name: another port is the same cookie */
  assert.throws(() => partnerSiteFrom({ PARTNER_URL: 'http://localhost:5193', BETTER_AUTH_URL: 'http://localhost:5192' }), /different host names/);
  assert.throws(() => partnerSiteFrom({ PARTNER_URL: ADMIN, ADMIN_URL: ADMIN }), /different host names/);
});

test('the API does not start in production without PARTNER_URL, and says what to set', async () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const out = await new Promise((done) => {
    const p = spawn(process.execPath, ['server/index.js'], { cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: SITE, ADMIN_URL: ADMIN, PMS_SECRET_KEY: key, PIN_HASH_KEY: key,
        DATABASE_URL: 'postgres://x:x@127.0.0.1:1/x', DATABASE_WORKER_URL: 'postgres://x:x@127.0.0.1:1/x', PORT: '0' } });
    let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
    const t = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.on('close', (code) => { clearTimeout(t); done({ code, text }); });
  });
  assert.equal(out.code, 1, out.text);
  assert.match(out.text, /PARTNER_URL must be set in production/);
});

test('the config check asks for the shop site\'s address', () => {
  const errors = (env) => checkProductionConfig({ NODE_ENV: 'production', PUBLIC_URL: SITE, BETTER_AUTH_URL: SITE, ADMIN_URL: ADMIN, PASSKEY_RP_ID: 'example.com', ...env }, { service: 'api' }).errors.filter((e) => /PARTNER/.test(e));
  assert.deepEqual(errors({ PARTNER_URL: SHOP, PARTNER_HOST: 'partner.example.com' }), []);
  assert.deepEqual(errors({}), ['Missing PARTNER_URL']);
  assert.match(errors({ PARTNER_URL: SITE })[0], /another host name/);
  assert.match(errors({ PARTNER_URL: `${SHOP}/partner/` })[0], /end with the host name/);
  assert.match(errors({ PARTNER_URL: 'https://partner.other.test' })[0], /PASSKEY_RP_ID must cover PARTNER_URL/);
  assert.match(errors({ PARTNER_URL: SHOP, PARTNER_HOST: 'shops.example.com' })[0], /PARTNER_HOST/);
});

test('deploy: both containers are told the address, and the old address sends on with the page kept', () => {
  const compose = read('deploy/docker-compose.yml'), caddy = read('deploy/Caddyfile');
  assert.match(compose, /PARTNER_HOST: \$\{PARTNER_HOST:\?/);
  assert.equal(compose.match(/ PARTNER_URL: /g).length, 2);
  const site = caddy.slice(caddy.indexOf('http://{$SITE_HOST}'), caddy.indexOf('http://{$PARTNER_HOST}')), shop = caddy.slice(caddy.indexOf('http://{$PARTNER_HOST}'), caddy.indexOf('http://{$ADMIN_HOST}'));
  assert.match(site, /handle_path \/partner\/\* \{\s+redir \{\$PARTNER_URL\}\{uri\} 302/);
  assert.match(shop, /^\troot \* \/srv\/dist$/m);   // without it @files finds nothing, and /boot.js and the scripts come back as the page
  assert.match(shop, /@elsewhere path .*\/api\/webhooks\/\*/);   // PMS and payment webhooks: the main address only
});

test('links for a shop go to its own address, a traveller\'s stay', async () => {
  const both = { siteUrl: SITE, partnerUrl: SHOP };
  assert.equal(shopHome(both), `${SHOP}/`);
  assert.equal(shopHome({ siteUrl: `${SITE}/` }), `${SITE}/partner/`);
  const bell = (ctx) => render('email.shop_bell', { to: 'a@example.com', shop: 'ร้าน', event: 'message', title: 'x', body: 'y', link: '/partner/#/inbox?t=1' }, ctx).text;
  assert.ok(bell(both).includes(`${SHOP}/#/inbox?t=1`) && !bell(both).includes('/partner/'));
  assert.ok(bell({ siteUrl: SITE }).includes(`${SITE}/partner/#/inbox?t=1`));
  assert.doesNotMatch(read('server/messages.js'), /siteUrl\}\/partner/);   // no template builds the address itself
  const back = async (home, booking) => {
    let sent; await createCheckout({ id: 'a1', amount: 1000, expiresAt: Math.floor(Date.now() / 1000) + 3600 }, { number: 'B1' }, home, { key: 'k', mode: 'test' },
      async (_, init) => { sent = init.body.get('success_url'); return Response.json({}); }, booking).catch(() => {});
    return sent;
  };
  assert.equal(await back(shopHome(both)), `${SHOP}/#/invoices`);
  assert.equal(await back(shopHome({ siteUrl: SITE })), `${SITE}/partner/#/invoices`);
  assert.equal(await back(SITE, true), `${SITE}/#/booking-payment/B1`);
});

test('a session opens its own site only, and there only that side\'s routes', () => {
  assert.ok(opens('partner', 'partner', '/api/partner/overview') && opens('partner', 'partner', '/api/me'));
  for (const app of ['site', 'admin', undefined]) assert.ok(!opens('partner', app, '/api/partner/overview'), app);
  assert.ok(!opens('site', 'partner', '/api/me/bookings') && !opens('site', 'partner', '/api/me'));
  for (const path of ['/api/me/bookings', '/api/bookings', '/api/me/delete', '/api/me/export', '/api/me/threads', '/api/partner']) assert.ok(!opens('partner', 'partner', path), path);
  assert.ok(opens('site', 'site', '/api/me/bookings') && opens('site', 'admin', '/api/me'));
});

test('a bad Bearer token does not hide the cookie beside it', async () => {
  const { createHmac } = await import('node:crypto');
  const cookie = `__Secure-chounngang.session_token=${encodeURIComponent(`abc.${createHmac('sha256', SECRET).update('abc').digest('base64')}`)}`;
  assert.deepEqual(tokensOf(new Headers({ cookie, authorization: 'Bearer x.y' }), SECRET), ['abc']);
  assert.deepEqual(tokensOf(new Headers({ cookie, authorization: 'Bearer %E0%A4%A' }), SECRET), ['%E0%A4%A', 'abc']);
  assert.deepEqual(tokensOf(new Headers({ authorization: 'Bearer x.y' }), SECRET), []);
});

describe('signing in on two addresses', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, partnerAuth, app, admin, nimman, oldcity;
  const partner = { origin: SHOP, host: 'partner.example.com' };
  const env = { ...process.env, NODE_ENV: 'test', ADMIN_URL: ADMIN, PARTNER_URL: SHOP, PASSKEY_RP_ID: 'example.com', TRUSTED_ORIGINS: `${SITE},${SHOP}` };   // the shop's in the list by mistake: still not trusted
  /** a request as that site's page sends it: cookie or Bearer token, its Origin */
  const call = async (at, path, { cookie, token, shop, origin = at, method = 'GET', body, headers } = {}) => {
    const res = await app.request(`${at}/api${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(origin && { origin }),
      ...(cookie && { cookie }), ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }), ...headers } });
    return { status: res.status, json: await res.json().catch(() => null), cookies: res.headers.getSetCookie() };
  };
  const signIn = async (at, email, origin = at) => {
    const r = await call(at, '/auth/dev/sign-in', { method: 'POST', body: { email }, origin });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const set = r.cookies.find((c) => c.includes('session_token='));
    assert.ok(set.startsWith('__Secure-chounngang.session_token=') && !/;\s*domain=/i.test(set), set);   // no Domain: the browser keeps it to this host
    return { cookie: set.split(';')[0], token: r.json.token };
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const options = { workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: SITE, secret: SECRET, devLogin: true, env, partner, log: { info: () => {}, error: () => {} } };
    auth = createAuth(options); partnerAuth = createAuth({ ...options, forShops: true });
    app = createApp({ sql, worker, auth, partner, partnerAuth, devLogin: true, siteUrl: SITE, env, log: { error: console.error } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, adminUrl: ADMIN, log: { error: () => {} } });
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    [{ id: oldcity }] = await worker`select id from shop.shops where slug = 'oldcity-riders'`;
  });
  after(async () => { await Promise.all([sql?.end(), worker?.end(), adminDb?.end(), auth?.close(), partnerAuth?.close()]); });

  it('one account signs in on both sites, each with its own session', async () => {
    const a = await signIn(SITE, 'demo@example.com'), b = await signIn(SHOP, 'demo@example.com');
    const rows = await worker`select "signInApp" as app, "userId" as who from auth.session where token in (${a.token}, ${b.token}) order by 1`;
    assert.deepEqual(rows.map((r) => r.app), ['partner', 'site']);
    assert.equal(rows[0].who, rows[1].who);
    assert.equal((await call(SITE, '/me/bookings', a)).status, 200);
    assert.equal((await call(SHOP, '/partner/overview', { ...b, shop: nimman })).status, 200);
    assert.equal((await call(SHOP, '/me', b)).json.shops[0].shopId, nimman);
  });

  it('a customer session does not open the shop\'s API, though the account owns the shop', async () => {
    const a = await signIn(SITE, 'demo@example.com');
    for (const how of [{ cookie: a.cookie }, { token: a.token }]) {
      /* on the shop site it is nobody's: sign in there */
      assert.deepEqual((await call(SHOP, '/me', how)).json, { user: null, shops: [] });
      const there = await call(SHOP, '/partner/overview', { ...how, shop: nimman });
      assert.equal(there.status, 401, JSON.stringify(there.json));
      /* the main address does not serve the shop's API, nor applying for one or joining a team */
      for (const [path, method] of [['/partner/overview'], ['/partner/shops'], ['/partner/tours'], ['/partner/guides'], ['/partner/packages'], ['/partner/tax-invoices'], ['/shop-applications', 'POST'],
        ['/me/shop-applications'], ['/me/invites/00000000-0000-4000-8000-000000000000/accept', 'POST']]) {
        const here = await call(SITE, path, { ...how, shop: nimman, method, ...(method && { body: {} }) });
        assert.deepEqual([here.status, here.json.error, here.json.url], [403, 'partner_sign_in_required', `${SHOP}/`], path);
      }
    }
  });

  it('a shop session opens nothing of the customer\'s, on either address, nor the back office', async () => {
    const b = await signIn(SHOP, 'demo@example.com');
    for (const how of [{ cookie: b.cookie }, { token: b.token }]) {
      for (const path of ['/me/bookings', '/me/saved', '/me/threads', '/me/notifications', '/me/export', '/me/tour-bookings', '/me/questions']) {
        for (const at of [SITE, SHOP]) assert.equal((await call(at, path, how)).status, 401, `${at} ${path}`);
      }
      assert.equal((await call(SITE, '/me', how)).json.user, null);
      assert.equal((await call(SHOP, '/cities', how)).status, 200);   // what anyone may read stays open
    }
    const staff = await signIn(SHOP, 'admin@example.com');
    const get = (server, headers) => server.request(`${ADMIN}/api/admin/me`, { headers });
    for (const headers of [{ cookie: staff.cookie }, { authorization: `Bearer ${staff.token}` }]) {
      assert.equal((await (await get(admin, headers)).json()).error, 'admin_sign_in_required');
      /* a back office on the main address takes the customer site's sign-in, still not the shop site's */
      const shared = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
      assert.equal((await (await get(shared, headers)).json()).error, 'admin_sign_in_required');
    }
  });

  it('the sign-in endpoints refuse the other site\'s session and pages', async () => {
    const a = await signIn(SITE, 'demo@example.com'), b = await signIn(SHOP, 'demo@example.com');
    for (const [at, other] of [[SHOP, a], [SITE, b]]) {
      for (const how of [{ cookie: other.cookie }, { token: other.token }, { cookie: other.cookie, headers: { authorization: 'Bearer x.y' } }]) {
        const r = await call(at, '/auth/list-sessions', how);
        assert.deepEqual([r.status, r.json.code], [401, 'OTHER_SITE_SESSION']);
      }
    }
    assert.equal((await call(SHOP, '/auth/list-sessions', b)).status, 200);
    /* a page of the customer site sending with the shop's cookie (to a browser the two are "same site"), and the reverse */
    for (const [at, mine, from] of [[SHOP, b, SITE], [SITE, a, SHOP], [SHOP, b, ADMIN]]) {
      assert.equal((await call(at, '/auth/sign-out', { cookie: mine.cookie, origin: from, method: 'POST', body: {} })).status, 403, `${from} → ${at}`);
      const change = await call(at, '/me/profile', { cookie: mine.cookie, origin: from, method: 'PATCH', body: { language: 'th' } });
      assert.deepEqual([change.status, change.json.error], [403, 'bad_origin'], `${from} → ${at}`);
    }
    assert.equal((await call(SHOP, '/me/profile', { cookie: b.cookie, method: 'PATCH', body: { language: 'th' } })).status, 200);
  });

  it('a new way in needs a recent sign-in, whatever else the request carries', async () => {
    const a = await signIn(SITE, 'reviewer2@example.com');
    await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${a.token}`;
    for (const headers of [{}, { authorization: 'Bearer x.y' }]) {
      const r = await call(SITE, '/auth/passkey/generate-register-options', { cookie: a.cookie, headers });
      assert.deepEqual([r.status, r.json.code], [403, 'REAUTH_REQUIRED'], JSON.stringify(headers));
    }
  });

  it('a passkey added on the main site signs in on the shop site too, from that site\'s own page only', async () => {
    const a = await signIn(SITE, 'reviewer3@example.com');
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' }), id = Buffer.from(`partner-site-${Date.now()}`);
    /* the key as COSE: { 1: 2, 3: -7, -1: 1, -2: x, -3: y } */
    const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
    const [{ who }] = await worker`select "userId" as who from auth.session where token = ${a.token}`;
    /* the camelCase columns written out: connect() turns names into snake_case */
    await worker.unsafe('insert into auth.passkey (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", transports, "createdAt") values ($1,$2,$3,$4,$5,0,$6,true,$7,now())',
      [crypto.randomUUID(), 'test', cose.toString('base64'), who, id.toString('base64url'), 'multiDevice', 'internal']);
    try {
      const use = async (at, page) => {
        const o = await call(at, '/auth/passkey/generate-authenticate-options');
        assert.deepEqual([o.status, o.json.rpId], [200, 'example.com']);
        const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.json.challenge, origin: page, crossOrigin: false }));
        const authData = Buffer.concat([createHash('sha256').update('example.com').digest(), Buffer.from([0x1d]), Buffer.alloc(4)]);
        const signature = sign('sha256', Buffer.concat([authData, createHash('sha256').update(clientData).digest()]), privateKey);
        const b64 = (x) => Buffer.from(x).toString('base64url');
        return call(at, '/auth/passkey/verify-authentication', { method: 'POST', cookie: o.cookies.map((c) => c.split(';')[0]).join('; '),
          body: { response: { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature) } } } });
      };
      for (const [at, app] of [[SITE, 'site'], [SHOP, 'partner']]) {
        const r = await use(at, at);
        assert.equal(r.status, 200, `${at} ${JSON.stringify(r.json)}`);
        const cookie = r.cookies.find((c) => c.includes('session_token=')).split(';')[0];
        const [s] = await worker`select "signInApp" as app, "signInMethod" as method from auth.session where token in ${worker(tokensOf(new Headers({ cookie }), SECRET))}`;
        assert.deepEqual({ ...s }, { app, method: 'passkey' });
      }
      assert.notEqual((await use(SHOP, SITE)).status, 200);   // signed for the customer site's page, handed to the shop site
    } finally { await worker`delete from auth.passkey where "credentialID" = ${id.toString('base64url')}`; }
  });

  it('staff of one shop do not open another\'s, and an account without a shop sees only applying', async () => {
    const b = await signIn(SHOP, 'demo@example.com'), none = await signIn(SHOP, 'reviewer1@example.com');
    for (const path of ['/partner/overview', '/partner/bookings', '/partner/threads', '/partner/tours']) {
      assert.deepEqual([(await call(SHOP, path, { ...b, shop: oldcity })).json.error, (await call(SHOP, path, { ...none, shop: nimman })).json.error], ['not_a_member', 'not_a_member'], path);
    }
    assert.deepEqual((await call(SHOP, '/me', none)).json.shops, []);
    assert.equal((await call(SHOP, '/me/shop-applications', none)).status, 200);
  });

  it('the web app is told where the shop site is; the shop\'s PMS webhook stays on the main address', async () => {
    assert.deepEqual((await call(SITE, '/config')).json, { payments: false, partnerUrl: SHOP, siteUrl: SITE });
    const one = createApp({ sql, worker, auth, siteUrl: SITE, env });
    assert.ok(!('partnerUrl' in await (await one.request(`${SITE}/api/config`)).json()));
    assert.match(read('server/routes/partner-pms.js'), /hookUrl = \(id\) => `\$\{siteUrl/);
  });

  it('from applying to a returned bike: the shop on its address, the traveller on the main one', async () => {
    const email = `partner-site-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ร้านโดเมนใหม่', 'New')`;
    const asCustomer = await signIn(SITE, email);
    assert.equal((await call(SITE, '/shop-applications', { ...asCustomer, method: 'POST', body: {} })).json.error, 'partner_sign_in_required');
    const owner = await signIn(SHOP, email), staff = await signIn(SITE, 'admin@example.com', ADMIN);   // the back office's page signs in through the main API
    const adm = async (path, body) => { const r = await admin.request(`${ADMIN}/api/admin${path}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${staff.token}` } }); const json = await r.json(); assert.equal(r.status, 200, JSON.stringify(json)); return json; };
    const sent = await call(SHOP, '/shop-applications', { ...owner, method: 'POST', body: { shopName: 'ร้านโดเมนใหม่', city: 'cnx', bikes: 3, phone: '0812223344' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.json));
    const shop = (await adm(`/applications/${sent.json.application.id}`, { status: 'approved' })).application.shopId;
    try {
      const P = async (path, method = 'GET', body) => { const r = await call(SHOP, `/partner${path}`, { cookie: owner.cookie, shop, method, body }); assert.ok(r.status < 300, `${path} ${JSON.stringify(r.json)}`); return r.json; };
      const set = await P('/profile', 'PUT', { nameTh: 'ร้านโดเมนใหม่', nameEn: `Own Address ${Date.now() % 100000}`, areaName: 'นิมมาน', address: '1 ถนนทดสอบ', lat: 18.7991, lng: 98.9672, phone: '0812223344', openTime: '08:00', closeTime: '19:00', depositPerBike: 100000 });
      await P('/fleet', 'POST', { model: 'scoopy', units: 2, basePricePerDay: 25000 });
      await P('/setup/submit', 'POST');
      await adm(`/shops/${shop}/open`, { reason: 'ทดสอบเว็บร้านบนโดเมนของตัวเอง' });
      const guest = await signIn(SITE, 'reviewer4@example.com'), from = addDays(new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), 40);
      const booked = await call(SITE, '/bookings', { cookie: guest.cookie, method: 'POST', body: { shop: set.shop.slug, from, to: addDays(from, 2), pick: '10:00', drop: '10:00',
        lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], addons: [], guest: { firstName: 'Lin', lastName: 'W', email: 'reviewer4@example.com', phone: '+66800000004', countryCode: 'CN', licenceType: 'idp' }, paymentMode: 'at_shop' } });
      assert.equal(booked.status, 201, JSON.stringify(booked.json));
      const { refNo, pin } = booked.json.booking;
      await worker`update booking.bookings set pick_at = now() - interval '1 hour', return_at = now() - interval '1 hour' + (return_at - pick_at) where ref_no = ${refNo}`;   // the day has come
      assert.equal((await P('/notifications')).items[0].link, `/partner/#/bookings/${refNo}`);   // kept without a host name: the pages put the shop site's in
      assert.equal((await P(`/bookings/${refNo}/pickup`, 'POST', { pin })).booking.status, 'picked_up');
      assert.equal((await P(`/bookings/${refNo}/return`, 'POST')).booking.status, 'returned');
      assert.equal((await call(SITE, `/bookings/${refNo}`, guest)).json.booking.status, 'returned');
    } finally { await worker`update shop.shops set status = 'suspended', archived_at = now() where id = ${shop}`.catch(() => {}); }
  });
});
