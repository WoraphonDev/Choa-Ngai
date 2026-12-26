/* The forms anyone can send without signing in are counted by the visitor's network (lib/client-ip.js networkOf): one IPv4
   address, or a whole IPv6 /64. Against a real database; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAuth } from '../better-auth.js';
import { createReminders } from '../reminders.js';
import { SKIP, world } from './hold-world.js';

describe('forms open to everyone are counted by network', { skip: SKIP }, () => {
  let w, one, two;
  const hex = () => Math.floor(Math.random() * 65535).toString(16), net = () => `2001:db8:${hex()}:${hex()}`;
  const send = (app, path, ip, body) => w.call({ request: (p, init) => app.request(p, { ...init, headers: { ...init.headers, 'x-forwarded-for': ip } }) }, `/api${path}`, { method: 'POST', body });
  const card = (app, ip, email = `net-${crypto.randomUUID().slice(0, 12)}@example.com`) => send(app, '/ad-requests', ip, { brand: 'กาแฟดอย', name: 'สมหญิง ใจดี', email });
  const proxy = process.env.TRUST_PROXY;
  before(async () => { process.env.TRUST_PROXY = '1'; w = await world(); one = w.make(); two = w.make(); });
  after(async () => { if (proxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = proxy; await w?.close(); });

  it('the ad rate card: five an hour from one network, whichever server is asked and whichever of its addresses asks', async () => {
    const mine = net(), got = [];
    for (let i = 1; i <= 5; i++) got.push((await card(i % 2 ? one : two, `${mine}::${i}`)).status);
    assert.deepEqual(got, [201, 201, 201, 201, 201]);
    for (const app of [one, two]) { const r = await card(app, `${mine}:a:b:c:d`); assert.deepEqual([r.status, r.json.error], [429, 'too_many_requests']); }
    assert.equal((await card(one, `${net()}::1`)).status, 201, 'another network is not kept out');
    const v4 = `203.0.113.${20 + Math.floor(Math.random() * 200)}`; assert.equal((await card(two, v4)).status, 201);
  });

  it('sent at the same moment to both servers, no more than five get in; pressing the same one again is no new request', async () => {
    const mine = net(), email = `net-same-${Date.now()}@example.com`;
    assert.deepEqual([(await card(one, `${mine}::1`, email)).status, (await card(two, `${mine}::2`, email)).json.already], [201, true]);
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => card(i % 2 ? one : two, `${mine}::${i}`)));
    assert.equal(all.filter((r) => r.status === 201).length, 4); assert.equal(all.filter((r) => r.status === 429).length, 8);
  });

  it('what is counted under is no address, lasts under a day, and is cleared when its time is over', async () => {
    const mine = net(), addr = `${mine}::7`; await card(one, addr);
    const rows = await w.owner`select key, expires_at - created_at < interval '24 hours' as short from sys.rate_counters where key like 'rate-card:%'`;
    assert.ok(rows.length && rows.every((r) => r.short && /^rate-card:(new|again):[0-9a-f]{32}$/.test(r.key)));
    const { createHash } = await import('node:crypto');
    for (const x of [addr, `${mine}::/64`]) assert.ok(!rows.some((r) => r.key.includes(createHash('sha256').update(x).digest('hex').slice(0, 32))), 'a hash without a key can be guessed');
    await w.owner`update sys.rate_counters set expires_at = now() - interval '1 minute' where key like 'rate-card:%'`;
    await createReminders({ worker: w.worker, log: { error: () => {} } }).runOnce();
    assert.equal((await w.owner`select 1 from sys.rate_counters where expires_at < now()`).length, 0);
  });

  it('looking a booking up by its number, and a sponsor seen: one allowance for the whole network', async () => {
    const mine = net(), find = (app, i, from = mine) => send(app, '/bookings/find', `${from}::${i.toString(16)}`, { ref: String(6000000000 + Math.floor(Math.random() * 9e8)), pin: '1234' });
    const tries = []; for (let i = 1; i <= 31; i++) tries.push((await find(i % 2 ? one : two, i)).status);
    assert.deepEqual([tries.slice(0, 30).every((s) => s === 404), tries[30]], [true, 429]); assert.equal((await find(one, 1, net())).status, 404);
    const seen = (i, from = mine) => send(one, '/sponsors/events', `${from}::${i.toString(16)}`, { sponsor: 'nobody', kind: 'view', placement: 'bar', session: `s${i}`.padEnd(20, 'x') });
    const got = []; for (let i = 1; i <= 121; i++) got.push((await seen(i)).status);
    assert.deepEqual([got.slice(0, 120).every((s) => s === 200), got[120]], [true, 429]); assert.equal((await seen(1, net())).status, 200);
  });

  it('sign-in codes: five a minute for the whole network', async () => {
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker: w.worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, rateLimit: true, log: { info: () => {} } });
    try {
      const { createApp } = await import('../app.js'), app = createApp({ sql: w.sql, worker: w.worker, auth, devLogin: true, env: { ...process.env }, log: { error: () => {} } });
      const mine = net(), code = (ip) => send(app, '/auth/email-otp/send-verification-otp', ip, { email: `net-${crypto.randomUUID().slice(0, 12)}@example.com`, type: 'sign-in' });
      const got = []; for (let i = 1; i <= 6; i++) got.push((await code(`${mine}:${i}:2:3:4`)).status);
      assert.deepEqual(got, [200, 200, 200, 200, 200, 429]); assert.equal((await code(`${net()}::1`)).status, 200);
    } finally { await auth.close(); }
  });
});
