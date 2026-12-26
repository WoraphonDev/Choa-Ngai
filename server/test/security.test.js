/* The second pentest (2026-12-21): each finding that was fixed, tried again the way the tester did it.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { CLIENT_IP_HEADER } from '../lib/client-ip.js';
import { addDays } from '../lib/pricing.js';
import { paying } from './pay.js';

const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const nowTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(11, 16);
const guest = { firstName: 'Pentest', lastName: 'Two', email: 'pentest2@example.com', phone: '+66800000077', countryCode: 'DE', licenceType: 'idp' };

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;

describe('pentest round 2', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo;
  const refs = [];
  const call = paying(async (path, { token, shop, headers = {}, ...init } = {}) => {
    const h = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }), ...headers };
    const res = await app.request(`/api${path}`, { ...init, headers: h, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
  });
  after(async () => {
    for (const r of refs) await call(`/bookings/${r}/cancel`, { token: demo, method: 'POST', body: { reason: 'test' } });   // the bikes go back on sale
    await sql?.end(); await worker?.end();
  });
  const book = (period) => call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest, ...period } });

  describe('S1 · sign-in limits', () => {
    /* what Better Auth is handed: a stand-in that answers with the IP header it got */
    const seen = (env) => createApp({ sql, worker, auth: { handler: (req) => Response.json({ ip: req.headers.get(CLIENT_IP_HEADER) }) }, env, log: { error: () => {} } });
    const ipOf = async (env, headers) => (await (await seen(env).request('/api/auth/email-otp/send-verification-otp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })).json()).ip;

    it('Better Auth gets the IP TRUST_PROXY believes, never one the visitor wrote', async () => {
      /* no proxy: the connection's own address, whatever X-Forwarded-For says (app.request() has no socket: 'local') */
      assert.equal(await ipOf({}, { 'x-forwarded-for': '6.6.6.6' }), 'local');
      /* behind Cloudflare + Caddy (TRUST_PROXY=2): the entry Cloudflare added, not the made-up one in front of it */
      assert.equal(await ipOf({ TRUST_PROXY: '2' }, { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 172.18.0.4' }), '203.0.113.7');
      /* our own header sent by the visitor is written over */
      assert.equal(await ipOf({ TRUST_PROXY: '2' }, { 'x-forwarded-for': '203.0.113.7, 172.18.0.4', [CLIENT_IP_HEADER]: '1.1.1.1' }), '203.0.113.7');
    });

    it('one code a minute and six an hour to an email address, from any IP', async () => {
      const email = `limit-${Date.now()}@example.test`;
      const send = (ip) => call('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' }, headers: { 'x-forwarded-for': ip } });
      const age = (by) => worker`update sys.outbox set created_at = created_at - ${by}::interval where event_type = 'email.sign_in_code' and payload->>'to' = ${email}`;
      try {
        assert.equal((await send('6.6.6.1')).status, 200);
        const again = await send('6.6.6.2');
        assert.deepEqual([again.status, again.json?.code], [429, 'WAIT_BEFORE_RESEND']);
        for (let i = 0; i < 5; i++) { await age('61 seconds'); assert.equal((await send(`6.6.7.${i}`)).status, 200); }
        await age('61 seconds');
        const flood = await send('6.6.8.1');
        assert.deepEqual([flood.status, flood.json?.code], [429, 'TOO_MANY_CODES']);
        assert.equal((await worker`select count(*)::int as n from sys.outbox where event_type = 'email.sign_in_code' and payload->>'to' = ${email}`)[0].n, 6);
      } finally {
        await age('1 day');   // the worker may not delete from the outbox: its codes just count as long gone
      }
    });
  });

  it('B1 · a pick-up today at a time already gone is refused, for a booking and for new dates', { skip: nowTh() < '00:31' && 'just after midnight there is no earlier time today' }, async () => {
    const t = todayTh(), [h, m] = nowTh().split(':').map(Number), mins = h * 60 + m - 30;
    const gone = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    const r = await book({ from: t, to: addDays(t, 2), pick: gone, drop: '10:00' });
    assert.deepEqual([r.status, r.json.error], [422, 'past_time']);
    /* moving a booking onto today at that time: refused the same way */
    const from = addDays(t, 200 + Math.floor(Math.random() * 30)), b = await book({ from, to: addDays(from, 2) });
    assert.equal(b.status, 201, JSON.stringify(b.json)); refs.push(b.json.booking.refNo);
    const peek = await call(`/bookings/${b.json.booking.refNo}/change-dates?from=${t}&to=${addDays(t, 2)}&pick=${gone}&drop=10:00`, { token: demo });
    assert.deepEqual([peek.status, peek.json.error], [422, 'past_time']);
  });

  it('S2 · past free cancellation the dates cannot move, so the booking fee cannot be had back', async () => {
    /* a pick-up within the next 24 hours (the plans' free cancellation), in opening hours (08:00–20:00): late now */
    const at = Date.now() + 7 * 36e5, slots = [];
    for (const d of [todayTh(), addDays(todayTh(), 1)]) for (let m = 8 * 60; m < 20 * 60; m += 30) slots.push({ from: d, pick: `${String(m / 60 | 0).padStart(2, '0')}:${m % 60 ? '30' : '00'}` });
    const ahead = (x) => Date.parse(`${x.from}T${x.pick}:00Z`) - at;
    let b;
    for (const x of slots.filter((x) => ahead(x) > 20 * 6e4 && ahead(x) < 22 * 36e5)) {
      b = await book({ from: x.from, to: addDays(x.from, 2), pick: x.pick, drop: x.pick });
      if (b.status === 201) break;
    }
    assert.equal(b?.status, 201, JSON.stringify(b?.json));
    const ref = b.json.booking.refNo; refs.push(ref);
    const terms = (await call(`/bookings/${ref}`, { token: demo })).json.booking.cancelNow;   // what is at stake since 0093 (spec 3.3): the booking fee, not a fee of the shop's
    assert.ok(terms.paid > 0 && terms.refund === 0 && terms.fee === 0, JSON.stringify(terms));
    const later = addDays(todayTh(), 260 + Math.floor(Math.random() * 30));
    const peek = await call(`/bookings/${ref}/change-dates?from=${later}&to=${addDays(later, 2)}`, { token: demo });
    assert.deepEqual([peek.status, peek.json.error, peek.json.reason], [409, 'not_changeable', 'late']);
    const move = await call(`/bookings/${ref}/change-dates`, { token: demo, method: 'POST', body: { from: later, to: addDays(later, 2) } });
    assert.deepEqual([move.status, move.json.reason], [409, 'late']);
    /* cancelling still costs what it would have */
    const cancel = await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: { reason: 'test', expected: { refund: 0, fee: 0 } } });
    assert.equal(cancel.status, 200); refs.pop();
    assert.deepEqual(cancel.json.booking.feeRefund, { amount: 0 });
  });

  describe('H3 M11–M13 · accounts', () => {
    const signIn = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
    const age = (t) => worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${t.split('.')[0]}`;

    it('H3 · no password endpoint runs: no reset by email code, no phone + password sign-in', async () => {
      for (const [path, body] of [['/auth/email-otp/reset-password', { email: 'demo@example.com', otp: '123456', password: 'Hijack-123456' }],
        ['/auth/forget-password/email-otp', { email: 'demo@example.com' }], ['/auth/sign-in/phone-number', { phoneNumber: '+66812345678', password: 'Hijack-123456' }],
        ['/auth/phone-number/request-password-reset', { phoneNumber: '+66812345678' }], ['/auth/sign-up/email', { email: 'x@example.test', password: 'Hijack-123456', name: 'x' }],
        ['/auth/change-password', { currentPassword: 'a', newPassword: 'Hijack-123456' }], ['/auth/delete-user', {}]]) {
        assert.equal((await call(path, { method: 'POST', body })).status, 404, path);
      }
    });

    it('M13 · the device list and the session never show a token, and a device is signed out by its id', async () => {
      const a = await signIn('reviewer2@example.com'), b = await signIn('reviewer2@example.com');
      const list = (await call('/auth/list-sessions', { token: a })).json;
      const raw = [a, b].map((t) => t.split('.')[0]);
      assert.ok(list.length >= 2);
      assert.ok(list.every((x) => !raw.includes(x.token) && x.token === x.id), 'ids, not tokens');
      const now = (await call('/auth/get-session', { token: a })).json;
      assert.ok(now.session.token && !raw.includes(now.session.token));
      const [bId] = await worker`select id from auth.session where token = ${raw[1]}`;
      assert.equal((await call('/auth/revoke-session', { token: a, method: 'POST', body: { token: bId.id } })).status, 200);
      assert.equal((await call('/me', { token: b })).json.user, null, 'b is signed out');
    });

    it('M12 · turning the authenticator app off needs a recent sign-in', async () => {
      const t = await signIn('reviewer2@example.com');
      await age(t);
      const r = await call('/auth/two-factor/disable', { token: t, method: 'POST', body: {} });
      assert.deepEqual([r.status, r.json?.error], [403, 'reauth_required']);
    });

    it('FIX-01 · adding or removing a passkey needs a sign-in from the last 10 minutes', async () => {
      const t = await signIn('reviewer3@example.com');
      await age(t);
      const opts = await call('/auth/passkey/generate-register-options', { token: t });
      assert.deepEqual([opts.status, opts.json?.error], [403, 'reauth_required']);
      const reg = await call('/auth/passkey/verify-registration', { token: t, method: 'POST', body: { response: {} } });
      assert.deepEqual([reg.status, reg.json?.error], [403, 'reauth_required']);
      const del = await call('/auth/passkey/delete-passkey', { token: t, method: 'POST', body: { id: 'x' } });
      assert.deepEqual([del.status, del.json?.error], [403, 'reauth_required']);
      const fresh = await signIn('reviewer3@example.com');   // signed in just now: the options come
      assert.equal((await call('/auth/passkey/generate-register-options', { token: fresh })).status, 200);
    });

    it('FIX-01 · a passkey added or removed is emailed to anyone, not only the team', async () => {
      const { noteStaffPasskey } = await import('../better-auth.js');
      const [u] = await worker`select id from core.users where email = 'reviewer4@example.com'`;
      const before = (await worker`select count(*)::int as n from sys.outbox where event_type = 'email.account_passkey' and payload->>'to' = 'reviewer4@example.com'`)[0].n;
      await noteStaffPasskey(worker, { path: '/passkey/verify-registration', context: { returned: { id: 'k' }, session: { user: { id: u.id }, session: { signInMethod: 'email_otp' } } }, headers: new Headers() }, { siteUrl: 'http://localhost:5192', secret: 'x'.repeat(40), log: { error: () => {} } });
      const [after] = await worker`select count(*)::int as n, (array_agg(payload->>'added' order by id desc))[1] as added from sys.outbox
                                   where event_type = 'email.account_passkey' and payload->>'to' = 'reviewer4@example.com'`;
      assert.equal(after.n, before + 1);
      assert.equal(after.added, 'true');
      const { render } = await import('../messages.js');
      assert.match(render('email.account_passkey', { to: 'a@example.com', lang: 'th', added: true, passkeys: 1 }).subject, /passkey/);
    });

    it('FIX-10 · inviting a manager needs a recent sign-in; inviting staff does not', async () => {
      const t = await signIn('demo@example.com');
      await age(t);
      const nimman = (await sql`select id from shop.shops where slug = 'nimman-wheels'`)[0].id;
      const mgr = await call('/partner/team/invites', { token: t, shop: nimman, method: 'POST', body: { email: `mgr-${Date.now()}@example.test`, role: 'manager' } });
      assert.deepEqual([mgr.status, mgr.json?.error], [403, 'reauth_required']);
      const email = `staff-${Date.now()}@example.test`;
      const st = await call('/partner/team/invites', { token: t, shop: nimman, method: 'POST', body: { email, role: 'staff' } });
      assert.equal(st.status, 201);
      const inv = st.json.invites.find((i) => i.email === email);
      if (inv) await call(`/partner/team/invites/${inv.id}`, { token: t, shop: nimman, method: 'DELETE' });
    });

    it('M11 · closing the account needs a recent sign-in', async () => {
      const t = await signIn('reviewer2@example.com');
      await age(t);
      const r = await call('/me/delete', { token: t, method: 'POST', body: { confirm: 'DELETE' } });
      assert.deepEqual([r.status, r.json?.error], [403, 'reauth_required']);
    });
  });

  it('LM2 · a code or PIN never sent leaves the mail queue after a day, and the row is given up', async () => {
    const { createOutbox, MAX_ATTEMPTS } = await import('../outbox.js');
    const [row] = await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload, created_at)
      values ('sms.sign_in_code', 'auth.user', gen_random_uuid(), ${worker.json({ to: '+66800000000', code: '123456', pin: '9876' })}, now() - interval '25 hours') returning id`;
    const [fresh] = await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
      values ('sms.sign_in_code', 'auth.user', gen_random_uuid(), ${worker.json({ to: '+66800000000', code: '654321' })}) returning id`;
    const box = createOutbox({ worker, senders: {}, log: { error: () => {} } });
    assert.ok(await box.sweep() >= 1);
    const [old] = await worker`select payload, attempts, last_error from sys.outbox where id = ${row.id}`;
    assert.deepEqual(old.payload, { to: '+66800000000' });
    assert.equal(old.attempts, MAX_ATTEMPTS);
    assert.match(old.lastError, /removed/);
    const [now] = await worker`select payload from sys.outbox where id = ${fresh.id}`;
    assert.equal(now.payload.code, '654321', 'a code still in its time stays');
    await worker`update sys.outbox set payload = payload - 'code', attempts = ${MAX_ATTEMPTS} where id = ${fresh.id}`;
  });

  it('M6 · a PMS address that is IPv4 inside IPv6 is refused like the IPv4 address', async () => {
    const { checkPmsUrl } = await import('../pms/guard.js');
    for (const url of ['https://[::ffff:127.0.0.1]/', 'https://[::ffff:7f00:1]/', 'https://[::ffff:a9fe:a9fe]/latest/meta-data', 'https://[64:ff9b::a00:1]/', 'https://[2002:c0a8:101::]/', 'https://[fd12::1]/']) {
      await assert.rejects(checkPmsUrl(url, { allowPrivate: false }), (e) => e.code === 'private_address', url);
    }
    assert.equal((await checkPmsUrl('https://[2606:4700:4700::1111]/', { allowPrivate: false })).hostname, '[2606:4700:4700::1111]');
  });

  describe('the lows', () => {
    let nimman;
    before(async () => { nimman = (await sql`select id from shop.shops where slug = 'nimman-wheels'`)[0].id; });

    it('L16 · confirmations to other people\'s addresses: at most 5 a day from one account', async () => {
      /* the suite books for many addresses with the demo account, so test-api.sh raises the limit; here it is the real 5 */
      const strict = createApp({ sql, worker, auth, devLogin: true, env: { ...process.env, BOOKING_OTHER_EMAILS_PER_DAY: '5' }, log: { error: () => {} } });
      const who = 'reviewer9@example.com';
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
      const made = [];
      const bookFor = async (email, n) => {
        const from = addDays(todayTh(), 40 + n);
        const res = await strict.request('/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest: { ...guest, email }, from, to: addDays(from, 1), pick: '10:00', drop: '10:00' }) });
        const r = { status: res.status, json: await res.json().catch(() => null) };
        if (r.status === 201) made.push(r.json.booking.ref);
        return r;
      };
      try {
        for (let i = 0; i < 5; i += 1) assert.equal((await bookFor(`friend${i}@example.test`, i)).status, 201, `friend ${i}`);
        const sixth = await bookFor('stranger@example.test', 6);
        assert.deepEqual([sixth.status, sixth.json?.error], [429, 'too_many_bookings']);
        assert.equal((await bookFor('friend0@example.test', 7)).status, 201, 'an address used today still works');
        assert.equal((await bookFor(who, 8)).status, 201, 'the account\'s own address always works');
      } finally {
        for (const r of made) await call(`/bookings/${r}/cancel`, { token, method: 'POST', body: { reason: 'test' } });
      }
    });

    it('L22 · a NUL character is a 422, not a 500 · L6 · no constraint names in errors', async () => {
      const r = await call('/me/profile', { token: demo, method: 'PATCH', body: { displayName: 'a\u0000b' } });
      assert.deepEqual([r.status, r.json?.error], [422, 'invalid_text']);
      const { fromDb } = await import('../lib/errors.js');
      const e = fromDb({ code: '23505', constraint_name: 'handover_photos_one_per_side' });
      assert.deepEqual([e.status, e.code, e.extra], [409, 'conflict', {}]);
    });

    it('L10 · no stock or prices for days gone by · L11 · no two closures on the same day', async () => {
      const past = addDays(todayTh(), -3);
      const inv = await call('/partner/inventory', { token: demo, shop: nimman, method: 'PUT', body: { model: 'scoopy', from: past, to: addDays(todayTh(), -1), stopSell: true } });
      assert.deepEqual([inv.status, inv.json?.error], [422, 'past_date']);
      const from = addDays(todayTh(), 200);
      const first = await call('/partner/closures', { token: demo, shop: nimman, method: 'POST', body: { from, to: addDays(from, 3), reason: 'ปิดซ่อมร้าน' } });
      assert.equal(first.status, 200, JSON.stringify(first.json));
      try {
        const over = await call('/partner/closures', { token: demo, shop: nimman, method: 'POST', body: { from: addDays(from, 2), to: addDays(from, 5), reason: 'ปิดซ้ำ' } });
        assert.deepEqual([over.status, over.json?.error], [409, 'closure_overlap']);
        assert.equal((await call('/partner/closures', { token: demo, shop: nimman, method: 'POST', body: { from: addDays(from, 4), to: addDays(from, 5), reason: 'ต่อจากเดิม' } })).status, 200);
      } finally {
        for (const k of await sql`select id from shop.closures where shop_id = ${nimman} and starts_on >= ${from}::date and archived_at is null`) {
          await call(`/partner/closures/${k.id}`, { token: demo, shop: nimman, method: 'DELETE' });
        }
      }
    });

    it('L21 · ten questions at once still leave at most three open · L30 · at most 20 messages in 10 minutes', async () => {
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'reviewer7@example.com' } })).json.token;
      const asked = await Promise.all(Array.from({ length: 10 }, (_, i) => call('/shops/oldcity-riders/questions', { token, method: 'POST', body: { body: `race question number ${i}` } })));
      const [{ open }] = await sql`select count(*)::int as open from shop.questions q join shop.shops s on s.id = q.shop_id
                                   join core.users u on u.id = q.customer_id where s.slug = 'oldcity-riders' and u.email = 'reviewer7@example.com' and q.status = 'open'`;
      assert.ok(open <= 3, `open ${open}`);
      assert.ok(asked.some((r) => r.status === 429));
      let last;
      for (let i = 0; i < 21; i += 1) last = await call('/me/threads', { token, method: 'POST', body: { shop: 'nimman-wheels', body: `hello ${i}` } });
      assert.deepEqual([last.status, last.json?.error], [429, 'too_many_messages']);
    });

    it('L25 · the export has questions, the bell, trips, applications and devices (no session keys) · L24 · no internal fields', async () => {
      const r = await call('/me/export', { token: demo });
      assert.equal(r.status, 200);
      for (const k of ['questions', 'notifications', 'tourBookings', 'shopApplications', 'devices']) assert.ok(Array.isArray(r.json[k]), k);
      assert.ok(r.json.devices.length >= 1 && r.json.devices.every((d) => !('token' in d)));
      assert.ok(r.json.bookings.length && r.json.bookings.every((b) => !('commissionAmount' in b) && !('createdBy' in b) && !('remark' in b)));
    });

    it('L26 · a name: invisible and right-to-left characters go, markup and the team\'s name are refused', async () => {
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'reviewer6@example.com' } })).json.token;
      const set = (displayName) => call('/me/profile', { token, method: 'PATCH', body: { displayName } });
      const before = (await call('/me/profile', { token })).json.profile.displayName;
      try {
        assert.deepEqual([(await set('ทีมงานเช่าง่าย')).json?.error], ['name_not_allowed']);
        assert.equal((await set('Easy Rent Official')).status, 422);
        assert.equal((await set('<b>Anna</b>')).status, 422);
        const ok = await set('\u202eAnna\u200b K.');
        assert.equal(ok.json?.profile?.displayName, 'Anna K.');
      } finally { await set(before); }
    });

    it('L12 · a stored PDF downloads and is sandboxed when opened by its address', async () => {
      const { bookHeaders } = await import('../routes/partner-business.js');
      const pdf = bookHeaders('application/pdf', 10, 'x/book.pdf'), jpg = bookHeaders('image/jpeg', 10, 'x/book.jpg');
      assert.match(pdf['content-disposition'], /^attachment/);
      assert.match(jpg['content-disposition'], /^inline/);
      assert.match(pdf['content-security-policy'], /sandbox/);
    });
  });

  describe('round 3', () => {
    it('QA-09 · the per-IP limit on sign-in codes works when turned on (it runs in production by itself)', async () => {
      const limited = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, rateLimit: true, log: { info: () => {} } });
      const site = createApp({ sql, worker, auth: limited, devLogin: true, env: { ...process.env, TRUST_PROXY: '1' }, log: { error: () => {} } });
      const ip = `203.0.113.${Math.floor(Math.random() * 200) + 20}`;
      const send = (n) => site.request('/api/auth/phone-number/send-otp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ phoneNumber: `+6681000${String(n).padStart(4, '0')}` }) });
      const codes = [];
      for (let i = 0; i < 4; i += 1) codes.push((await send(Date.now() % 1000 + i)).status);
      assert.deepEqual(codes.slice(0, 3), [200, 200, 200]);
      assert.equal(codes[3], 429);
    });

    it('QA-07 · a booker\'s name with markup is refused · QA-02 · PINs and numbers come from the secure source', async () => {
      const r = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
        guest: { ...guest, firstName: '<b>Big</b>' }, from: addDays(todayTh(), 60), to: addDays(todayTh(), 61), pick: '10:00', drop: '10:00' } });
      assert.equal(r.status, 422);
      const { readFileSync } = await import('node:fs');
      const src = readFileSync(new URL('../lib/pricing.js', import.meta.url), 'utf8');
      assert.ok(!/Math\.random/.test(src) && /randomInt/.test(src));
    });
  });

  describe('fix plan 2026-12-22', () => {
    it('FIX-02 · every bike stays bookable as far ahead as a booking can reach, topped up each day', async () => {
      const { topUpCalendar } = await import('../lib/calendar.js');
      const { CALENDAR_DAYS } = await import('../lib/http.js');
      const [line] = await worker`select f.id, f.units from shop.fleet_lines f join shop.shops s on s.id = f.shop_id join catalog.bike_models m on m.id = f.bike_model_id
                                  where s.slug = 'nimman-wheels' and m.code = 'click125'`;
      await topUpCalendar(worker);
      const [after] = await worker`select (max(day) - current_date)::int as reach,
                                          count(*) filter (where day between current_date and current_date + ${CALENDAR_DAYS}::int)::int as days,
                                          bool_and(units_total = ${line.units}) filter (where day between current_date + 367 and current_date + ${CALENDAR_DAYS}::int) as units_ok
                                   from shop.inventory_days where fleet_line_id = ${line.id}`;
      assert.ok(after.reach >= CALENDAR_DAYS);   // a price set far ahead may have made a later day already
      assert.equal(after.days, CALENDAR_DAYS + 1);   // every day to the horizon, no gaps
      assert.equal(after.units_ok ?? after.unitsOk, true);
      assert.equal(await topUpCalendar(worker), 0);   // run again: nothing added twice
      const from = addDays(todayTh(), 364);
      const r = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'click125', plan: 'flex', qty: 1 }], guest, from, to: addDays(from, 3), pick: '10:00', drop: '10:00' } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      refs.push(r.json.booking.refNo);
    });

    it('FIX-06 · one account holds at most 3 pay-at-shop bookings not picked up yet, and 10 bikes in them', async () => {
      /* the suite keeps many bookings open with one account, so test-api.sh raises the limits; here they are the real ones */
      const env = { ...process.env }; delete env.BOOKING_MAX_OPEN; delete env.BOOKING_MAX_OPEN_BIKES;
      const strict = createApp({ sql, worker, auth, devLogin: true, env, log: { error: () => {} } });
      const who = 'reviewer10@example.com';
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
      const made = [];
      const bookN = async (n, qty = 1, model = 'click125') => {
        const from = addDays(todayTh(), 100 + n * 4);
        const res = await strict.request('/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ shop: 'nimman-wheels', lines: [{ model, plan: 'flex', qty }], guest: { ...guest, email: who }, from, to: addDays(from, 2), pick: '10:00', drop: '10:00' }) });
        const r = { status: res.status, json: await res.json().catch(() => null) };
        if (r.status === 201) made.push(r.json.booking.refNo);
        return r;
      };
      const cancel = (ref) => call(`/bookings/${ref}/cancel`, { token, method: 'POST', body: { reason: 'test' } });
      try {
        for (let i = 0; i < 3; i += 1) assert.equal((await bookN(i)).status, 201, `booking ${i + 1}`);
        const fourth = await bookN(3);
        assert.deepEqual([fourth.status, fourth.json?.error, fourth.json?.max, fourth.json?.open], [409, 'too_many_open_bookings', 3, 3]);
        const [log] = await worker`select count(*)::int as n from sys.audit_log a join core.users u on u.id = a.actor_user_id where u.email = ${who} and a.action = 'booking.limit_hit'`;
        assert.ok(log.n >= 1, 'the team sees the account that hit the limit');
        /* a booking cancelled no longer counts */
        assert.equal((await cancel(made.pop())).status, 200);
        assert.equal((await bookN(4)).status, 201);
        /* bikes: 2 held after one more is cancelled, 9 more would be 11 */
        assert.equal((await cancel(made.pop())).status, 200);
        const many = await bookN(5, 9);
        assert.deepEqual([many.status, many.json?.error, many.json?.max], [409, 'too_many_open_bikes', 10]);
      } finally { for (const r of made) await cancel(r); }
    });

    it('FIX-06 · and at one shop at most 6 bikes on days that overlap, in one booking or in several', async () => {
      /* the real limits, the shop's included; then the same with 2 at one shop, so that the steps below ask for a bike or
         two each: how many bikes the sample shops have free changes from week to week. `loose`: no limits, as test-api.sh */
      const appWith = (over) => { const env = { ...process.env, ...over }; for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
        return createApp({ sql, worker, auth, devLogin: true, env, log: { error: () => {} } }); };
      const real = { BOOKING_MAX_OPEN: undefined, BOOKING_MAX_OPEN_BIKES: undefined };
      const strict = appWith({ ...real, BOOKING_MAX_OPEN_BIKES_PER_SHOP: undefined }), two = appWith({ ...real, BOOKING_MAX_OPEN_BIKES_PER_SHOP: '2' });
      const loose = appWith({ BOOKING_MAX_OPEN: '100000', BOOKING_MAX_OPEN_BIKES: '100000', BOOKING_MAX_OPEN_BIKES_PER_SHOP: '100000' });
      const who = 'reviewer7@example.com';
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
      const made = [], from = addDays(todayTh(), 150);
      const post = paying(async (app, path, { body }) => {
        const res = await app.request(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
        return { status: res.status, json: await res.json().catch(() => null) };
      });
      /* three days from `start`, 10:00 to 10:00 */
      const bookAt = async (shop, bikes, start = from, app = two) => {
        const r = await post(app, '/bookings', { method: 'POST', body: { shop, lines: bikes.map(([model, qty]) => ({ model, plan: 'flex', qty })), guest: { ...guest, email: who }, from: start, to: addDays(start, 3), pick: '10:00', drop: '10:00' } });
        if (r.status === 201) made.push(r.json.booking.refNo);
        return r;
      };
      const move = (ref, start) => post(two, `/bookings/${ref}/change-dates`, { body: { from: start, to: addDays(start, 3), pick: '10:00', drop: '10:00' } });
      const refused = (r) => [r.status, r.json?.error, r.json?.max, r.json?.open, r.json?.asking];
      const cancel = (ref) => call(`/bookings/${ref}/cancel`, { token, method: 'POST', body: { reason: 'test' } });
      try {
        /* the tester's account emptied three of the shop's models with seven bikes: seven in one booking is refused (0075) */
        assert.deepEqual(refused(await bookAt('nimman-wheels', [['scoopy', 3], ['click125', 2], ['click160', 2]], from, strict)), [409, 'too_many_open_bikes_at_shop', 6, 0, 7]);
        /* from here the limit is 2. One bike; two more in a second booking, on days that overlap the first: refused, and the team sees it */
        assert.equal((await bookAt('nimman-wheels', [['scoopy', 1]])).status, 201);
        assert.deepEqual(refused(await bookAt('nimman-wheels', [['click125', 2]], addDays(from, 2))), [409, 'too_many_open_bikes_at_shop', 2, 1, 2]);
        const [log] = await worker`select count(*)::int as n from sys.audit_log a join core.users u on u.id = a.actor_user_id
          where u.email = ${who} and a.action = 'booking.limit_hit' and a.after->>'code' = 'too_many_open_bikes_at_shop'`;
        assert.ok(log.n >= 2, 'the team sees the account that hit the limit');
        /* one more fits */
        assert.equal((await bookAt('nimman-wheels', [['click125', 1]], addDays(from, 2))).status, 201);
        /* another shop is counted apart */
        const other = await bookAt('oldcity-riders', [['scoopy', 1], ['click125', 1]]);
        assert.equal(other.status, 201, JSON.stringify(other.json));
        assert.equal((await cancel(made.pop())).status, 200);
        /* and so are days that do not overlap: from the hour the first booking ends, only the second one's bike is in the way */
        assert.equal((await bookAt('nimman-wheels', [['scoopy', 1]], addDays(from, 3))).status, 201);
        /* nor do two bookings made for different days come together later: the third, moved onto the days of the first */
        const third = made.at(-1);
        assert.deepEqual(refused(await move(third, from)), [409, 'too_many_open_bikes_at_shop', 2, 2, 1]);
        assert.equal((await move(third, addDays(from, 10))).status, 200);   // days of its own: it moves
        /* a booking larger than the limit (made while the limit was higher) still moves when no other is in its way: it
           takes no more bikes than it has */
        const big = await bookAt('oldcity-riders', [['scoopy', 1], ['click125', 2]], addDays(from, 20), loose);
        assert.equal(big.status, 201, JSON.stringify(big.json));
        assert.equal((await move(made.at(-1), addDays(from, 24))).status, 200);
        assert.deepEqual(refused(await bookAt('oldcity-riders', [['scoopy', 1]])).slice(0, 2), [409, 'too_many_open_bookings']);   // the account's own limits stay
      } finally { for (const r of made) await cancel(r); }
    });

    it('FIX-22 · forty PIN tries sent at once: five are checked, the rest are refused', async () => {
      const ref = `7${String(Date.now()).slice(-9)}`.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1.$2.$3');
      const tries = await Promise.all(Array.from({ length: 40 }, (_, i) => call('/bookings/find', { method: 'POST', body: { ref, pin: String(1000 + i) }, headers: { 'x-forwarded-for': '198.51.100.9' } })));
      const by = (st) => tries.filter((r) => r.status === st).length;
      assert.deepEqual([by(404), by(429)], [5, 35]);
    });

    it('FIX-20 · a blocked customer cannot book, nor move an overbooked booking to another shop', async () => {
      const email = `blocked-${Date.now()}@example.com`;
      const [{ id: userId }] = await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Blocked B.', 'Blocked') returning id`;
      const token = (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
      const from = addDays(todayTh(), 310), period = { from, to: addDays(from, 2), pick: '10:00', drop: '10:00' };
      const lines = [{ model: 'scoopy', plan: 'flex', qty: 1 }];
      const book = () => call('/bookings', { token, method: 'POST', body: { shop: 'nimman-wheels', lines, guest: { ...guest, email }, ...period } });
      const mine = await book();
      assert.equal(mine.status, 201, JSON.stringify(mine.json));
      const ref = mine.json.booking.refNo;
      /* the shop has no bike for it and let its time run out: the traveller may move it free of charge */
      await worker`update booking.bookings set pms_status = 'conflict', overbooked_at = now() - interval '1 day', overbooking_deadline = now() - interval '1 hour', overbooking_escalated_at = now() where ref_no = ${ref}`;
      const alt = await call(`/bookings/${ref}/alternatives`, { token });
      const to = alt.json.shops?.[0];
      assert.ok(to, JSON.stringify(alt.json));
      const move = () => call(`/bookings/${ref}/move`, { token, method: 'POST', body: { shop: to.slug, lines: [{ model: to.lines[0].model, plan: to.lines[0].plans[0].code, qty: 1 }] } });
      const team = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });   // only the back office's role writes blocks
      try {
        await team`insert into core.customer_blocks (user_id, reason) values (${userId}, 'ทดสอบ FIX-20')`;
        for (const r of [await book(), await move()]) assert.deepEqual([r.status, r.json?.error], [403, 'customer_blocked']);
        assert.equal((await worker`select status from booking.bookings where ref_no = ${ref}`)[0].status, 'confirmed');   // the one they had stays
        /* the block is what stopped it: lifted, the same request goes through */
        await team`update core.customer_blocks set lifted_at = now(), lifted_by = user_id, lift_reason = 'ทดสอบ FIX-20' where user_id = ${userId}`;
        const yes = await move();
        assert.equal(yes.status, 201, JSON.stringify(yes.json));
        await call(`/bookings/${yes.json.booking.refNo}/cancel`, { token, method: 'POST', body: { reason: 'test' } });
      } finally { await team.end(); }
    });

    it('FIX-13 · a large body is refused before it is read: 256 kB of JSON, sign-in endpoints included; uploads keep their own limit', async () => {
      const big = JSON.stringify({ ref: '1234.567.890', pin: '1234', pad: 'x'.repeat(300 * 1024) });
      const post = (path, body, type = 'application/json') => app.request(`/api${path}`, { method: 'POST', headers: { 'content-type': type, 'content-length': String(Buffer.byteLength(body)) }, body });
      const find = await post('/bookings/find', big);
      assert.deepEqual([find.status, (await find.json()).error], [413, 'too_large']);
      const otp = await post('/auth/email-otp/send-verification-otp', JSON.stringify({ email: 'a@example.test', type: 'sign-in', pad: 'x'.repeat(300 * 1024) }));
      assert.equal(otp.status, 413);
      /* no Content-Length (sent in pieces): counted while it streams in */
      const chunks = new ReadableStream({ start(c) { for (let i = 0; i < 40; i += 1) c.enqueue(new TextEncoder().encode('x'.repeat(10 * 1024))); c.close(); } });
      const streamed = await app.request('/api/bookings/find', { method: 'POST', headers: { 'content-type': 'application/json' }, body: chunks, duplex: 'half' });
      assert.equal(streamed.status, 413);
      assert.notEqual((await call('/bookings/find', { method: 'POST', body: { ref: '1234.567.890', pin: '1234' } })).status, 413);
      /* a 2 MB file is under the 20 MB of an upload: the route itself answers (401 without a sign-in), not the limit */
      const fd = new FormData(); fd.append('file', new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'image/jpeg' }), 'a.jpg');
      const up = await app.request('/api/partner/photos', { method: 'POST', body: fd });
      assert.notEqual(up.status, 413);
    });

    it('FIX-30 · control characters and direction marks leave a booking\'s free text; line breaks stay', async () => {
      const { note } = await import('../lib/http.js');
      assert.equal(note(100).parse('ห้อง 12\u0000\u0007\u202e\nตึก B '), 'ห้อง 12\nตึก B');
      assert.equal(note(5).safeParse('abcdef').success, false);
      const from = addDays(todayTh(), 70);
      const r = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest,
        from, to: addDays(from, 1), pick: '10:00', drop: '10:00', specialRequest: 'ขอหมวก 2 ใบ\u202e\u0007\nไซซ์ L' } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      refs.push(r.json.booking.refNo);
      const [row] = await worker`select special_request from booking.bookings where ref_no = ${r.json.booking.refNo}`;
      assert.equal(row.specialRequest, 'ขอหมวก 2 ใบ\nไซซ์ L');
    });

    it('FIX-12 · an email a provider did not confirm (LINE) is not taken as the account\'s address', async () => {
      const { withTrustedEmail } = await import('../better-auth.js');
      const line = withTrustedEmail({ name: 'Anna', email: 'demo@example.com', emailVerified: false });
      assert.match(line.email, /^unconfirmed-[0-9a-f-]{36}@social\.invalid$/);   // not the address of an existing account or an invitation
      assert.equal(line.name, 'Anna');
      const google = { name: 'Anna', email: 'anna@example.com', emailVerified: true };
      assert.equal(withTrustedEmail(google), google);   // confirmed by the provider: kept
      const phone = { email: '66812345678@phone.invalid', emailVerified: false, phoneNumber: '+66812345678' };
      assert.equal(withTrustedEmail(phone), phone);   // a phone sign-up's stand-in: as it was
      /* a code sign-up of a new address still gets that address (Better Auth marks it confirmed) */
      const mail = `fix12-${Date.now()}@example.test`;
      await call('/auth/email-otp/send-verification-otp', { method: 'POST', body: { email: mail, type: 'sign-in' } });
      const code = (await call(`/dev/last-code?email=${encodeURIComponent(mail)}`)).json?.code;
      const signed = await call('/auth/sign-in/email-otp', { method: 'POST', body: { email: mail, otp: code } });
      assert.equal(signed.status, 200, JSON.stringify(signed.json));
      const [row] = await worker`select email from core.users where email = ${mail}`;
      assert.equal(row?.email, mail);
    });

    it('FIX-28 · an invoice number is given back when issuing fails: the next one follows on, no gap', async () => {
      const { nextInvoiceNumber } = await import('../admin/charge-drafts.js');
      const adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });
      try {
        let first;
        await adminDb.begin(async (tx) => { first = (await nextInvoiceNumber(tx)).number; throw new Error('the PDF could not be made'); }).catch(() => {});
        const again = await adminDb.begin((tx) => nextInvoiceNumber(tx));
        assert.match(first, /^INV-\d{6}-\d+$/);
        assert.equal(again.number, first);
      } finally { await adminDb.end(); }
    });

    it('FIX-03 · a shop\'s name, area and address refuse markup and lose invisible characters', async () => {
      const { plainName } = await import('../lib/http.js');
      assert.equal(plainName(2, 100).safeParse('<a href=//evil.test>คลิก</a>').success, false);
      assert.equal(plainName(2, 100).safeParse('<img src=x onerror=alert(1)>').success, false);
      assert.equal(plainName(2, 100).parse('  นิมมาน\u200bเหมินท์ \u202e'), 'นิมมานเหมินท์');
      assert.equal(plainName(2, 100).safeParse('x').success, false);   // still at least two characters
      const nimman = (await sql`select id from shop.shops where slug = 'nimman-wheels'`)[0].id;
      const r = await call('/partner/details/change', { token: demo, shop: nimman, method: 'POST', body: { areaName: '<b>x</b>' } });
      assert.equal(r.status, 422);   // the change request is refused before it reaches the team
    });
  });
});

