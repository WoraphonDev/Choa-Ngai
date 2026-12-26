/* Who is signed in: every account has its profile, however it signs in, and a sign-in that cannot be checked is not one that is not
   there (server/auth.js session, server/lib/profile.js). Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { ensureProfile } from '../lib/profile.js';
import { SKIP, world } from './hold-world.js';

const SECRET = 'test-secret-'.padEnd(40, 'x'), NOWHERE = 'postgres://x:x@127.0.0.1:1/x', quiet = { error() {}, warn() {}, info() {} };

describe('คนที่เข้าสู่ระบบอยู่', { skip: SKIP }, () => {
  let w, auth;
  before(async () => { w = await world(); auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker: w.worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: quiet }); });
  after(async () => { await auth?.close(); await w?.close(); });
  let n = 0;
  /** a sign-in record with no profile beside it */
  const account = async (over = {}) => {
    const id = crypto.randomUUID(), email = over.email ?? `lone-${Date.now()}-${++n}@example.com`;
    await w.worker`insert into auth."user" (id, name, email, "emailVerified", "phoneNumber", "createdAt", "updatedAt") values (${id}, ${over.name ?? 'สมหญิง ใจดี'}, ${email}, ${over.verified ?? true}, ${over.phone ?? null}, now(), now())`;
    return { id, email };
  };
  const profile = async (id) => (await w.owner`select id, email, phone, display_name, language, archived_at from core.users where id = ${id}`)[0] ?? null;
  const newSession = async (id, path = '/sign-in/email-otp', params) => (await (await auth.$context).internalAdapter.createSession(id, false, {}, false, { path, params, headers: new Headers({ cookie: 'cn-lang=en' }) }))?.token;

  it('has a profile after any way of signing in', async () => {
    for (const [path, params] of [['/sign-in/email-otp'], ['/callback/:id', { id: 'google' }], ['/callback/:id', { id: 'line' }], ['/passkey/verify-authentication'], ['/phone-number/verify']]) {
      const a = await account();
      await newSession(a.id, path, params);
      const p = await profile(a.id);
      assert.deepEqual([p?.email, p?.displayName, p?.archivedAt], [a.email, 'สมหญิง ใจดี', null], path);
    }
  });

  it('has one from the next request of a session it holds already, and can book with it', async () => {
    const a = await account(), token = crypto.randomUUID().replaceAll('-', '');
    await w.worker`insert into auth.session (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "signInMethod", "signInApp") values (${crypto.randomUUID()}, ${a.id}, ${token}, now() + interval '1 day', now(), now(), 'email', 'site')`;
    const me = await w.api('/me', { token });
    assert.deepEqual([me.status, me.json.user?.id, me.json.user?.email], [200, a.id, a.email]);
    const shop = await w.newShop();
    const b = await w.hold(shop, { id: a.id, email: a.email, token });
    assert.ok(b, 'the booking is made');
  });

  it('is made once, whoever asks and however often, and leaves what is there alone', async () => {
    const a = await account();
    const made = await Promise.all(Array.from({ length: 6 }, () => ensureProfile(w.worker, a.id)));
    assert.equal(made.filter(Boolean).length, 1);
    await w.owner`update core.users set display_name = 'ชื่อใหม่', language = 'en' where id = ${a.id}`;
    assert.equal(await ensureProfile(w.worker, a.id), false);
    assert.deepEqual([(await profile(a.id)).displayName, (await profile(a.id)).language], ['ชื่อใหม่', 'en']);
  });

  it('never takes an address or number that is another person’s, nor a stand-in address', async () => {
    const other = await w.newUser('owner'), phone = `+668${String(Date.now()).slice(-8)}`;
    await w.owner`update core.users set phone = ${phone} where id = ${other.id}`;
    await w.worker`update auth."user" set email = ${`moved-${other.email}`} where id = ${other.id}`;   // free on the sign-in side
    const a = await account({ email: other.email, phone }), b = await account({ email: `unconfirmed-${crypto.randomUUID()}@social.invalid`, name: '' });
    await ensureProfile(w.worker, a.id); await ensureProfile(w.worker, b.id);
    assert.deepEqual([(await profile(a.id)).email, (await profile(a.id)).phone, (await profile(b.id)).email, (await profile(b.id)).displayName], [null, null, null, 'ผู้ใช้ใหม่']);
    assert.equal((await profile(other.id)).email, other.email);
  });

  it('takes an email only when it was confirmed', async () => {
    const a = await account({ verified: false }), b = await account();
    await ensureProfile(w.worker, a.id); await ensureProfile(w.worker, b.id);
    assert.deepEqual([(await profile(a.id)).email, (await profile(b.id)).email], [null, b.email]);
    assert.equal((await profile(a.id)).displayName, 'สมหญิง ใจดี');
  });

  it('a closed account stays closed and a blocked one blocked', async () => {
    const gone = await w.newUser('gone'), stopped = await w.newUser('stopped');
    await w.owner`update core.users set archived_at = now(), display_name = 'บัญชีที่ปิดแล้ว' where id = ${gone.id}`;
    await w.owner`insert into core.customer_blocks (user_id, reason, blocked_by) values (${stopped.id}, 'ทดสอบ', ${w.boss.id})`;
    for (const u of [gone, stopped]) { await newSession(u.id); await w.api('/me', { token: u.token }); assert.equal(await ensureProfile(w.worker, u.id), false); }
    const p = await profile(gone.id);
    assert.ok(p.archivedAt); assert.equal(p.displayName, 'บัญชีที่ปิดแล้ว');
    assert.equal((await w.owner`select count(*)::int as n from core.customer_blocks where user_id = ${stopped.id} and lifted_at is null`)[0].n, 1);
    assert.equal(await ensureProfile(w.worker, crypto.randomUUID()), false, 'no account, no profile');
  });

  it('hears that the system is in trouble when the sign-in cannot be checked, and keeps the cookie', async () => {
    const away = createAuth({ workerUrl: NOWHERE, worker: w.worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: quiet }), db = connect(NOWHERE, { max: 1 });
    const app = createApp({ sql: w.sql, worker: w.worker, auth: away, devLogin: true, siteUrl: 'http://localhost:5192', log: quiet }), admin = createAdminApp({ db, secret: SECRET, devLogin: true, log: quiet });
    const u = await w.newUser('away'), shop = await w.newShop();
    const ask = async (a, path, token) => { const r = await a.request(`/api${path}`, { headers: { 'x-shop-id': shop.id, ...(token && { authorization: `Bearer ${token}` }) } }); return { status: r.status, cookie: r.headers.get('set-cookie'), json: await r.json().catch(() => null) }; };
    try {
      for (const path of ['/me', '/me/bookings?tab=all', '/me/saved', '/partner/overview', '/partner/bookings', '/partner/shops']) {
        const r = await ask(app, path, u.token);
        assert.deepEqual([r.status, r.json, r.cookie], [503, { error: 'unavailable' }, null], path);
      }
      for (const path of ['/me', '/overview']) { const r = await ask(admin, `/admin${path}`, w.staff); assert.ok(r.status >= 500 && !r.cookie, `admin ${path} ${r.status}`); }
      const s = await ask(app, '/auth/get-session', u.token);
      assert.ok(s.status >= 500 && !s.cookie);
      /* what is the same for everyone still answers, and so does a visitor's own request */
      assert.equal((await ask(app, '/config', u.token)).status, 200);
      assert.deepEqual((await ask(app, '/me')).json, { user: null, shops: [] });
    } finally { await away.close(); await db.end(); }
  });

  it('is told to sign in when nobody is, or the session is over', async () => {
    const u = await w.newUser('over');
    assert.equal((await w.api('/me/bookings', { token: u.token })).status, 200);
    await w.worker`delete from auth.session where "userId" = ${u.id}`;
    for (const token of [undefined, u.token, 'made-up']) {
      assert.equal((await w.api('/me/bookings', { token })).status, 401);
      assert.equal((await w.api('/me', { token })).json.user, null);
    }
    assert.equal((await w.adm('/me', { token: 'made-up' })).status, 401);
  });
});
