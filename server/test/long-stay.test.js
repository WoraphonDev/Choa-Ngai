/* A shop's long-rental discounts (shop.long_stay_discounts): the owner sets up to 3 tiers on /partner/, a longer tier
   takes off more, an empty list turns them off, and the search prices from the shop's own tiers.
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const SEED = [{ minDays: 7, discountPct: 10 }, { minDays: 28, discountPct: 25 }];

describe('long-rental discounts', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, auth, app, owner, traveller, shopId;
  const call = async (path, { token = owner, shop = shopId, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, token: null, shop: null })).json.token;
  const put = (discounts, token) => call('/partner/long-stay', { method: 'PUT', body: { discounts }, ...(token && { token }) });
  const tiers = async () => (await call('/partner/long-stay')).json.discounts.map(({ minDays, discountPct }) => ({ minDays, discountPct }));
  /* what the search shows for nimman-wheels over n days */
  const dealFor = async (n) => {
    const from = day(200), to = day(200 + n);
    const r = await call(`/search?city=cnx&from=${from}&to=${to}`, { token: null, shop: null });
    return r.json.results.find((s) => s.id === 'nimman-wheels' || s.slug === 'nimman-wheels')?.cheapest?.quote?.deal ?? null;
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    owner = await login('demo@example.com');
    const email = `long-stay-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Long Stay', 'Long')`;
    traveller = await login(email);
    shopId = (await call('/me', { shop: null })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
  });
  after(async () => {
    if (app && shopId) await put(SEED).catch(() => {});   // the demo's own tiers back
    await sql?.end(); await worker?.end(); await auth?.close?.();
  });

  it('lets the owner set the tiers, and the search prices from them', async () => {
    const r = await put([{ minDays: 14, discountPct: 20 }, { minDays: 5, discountPct: 8 }]);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(await tiers(), [{ minDays: 5, discountPct: 8 }, { minDays: 14, discountPct: 20 }]);   // the 7 and 28 days ones archived
    assert.equal((await dealFor(14))?.discountPct, 20);
    assert.equal((await dealFor(6))?.discountPct, 8);
    assert.equal(await dealFor(4), null);
    const [row] = await worker`select label_th from shop.long_stay_discounts where shop_id = ${shopId} and min_days = 14 and archived_at is null`;
    assert.equal(row.labelTh, 'ดีลรายสัปดาห์');
  });

  it('turns them off with an empty list, and brings an archived tier back', async () => {
    assert.equal((await put([])).status, 200);
    assert.deepEqual(await tiers(), []);
    assert.equal(await dealFor(30), null);
    assert.equal((await put(SEED)).status, 200);
    assert.deepEqual(await tiers(), SEED);
    assert.equal((await dealFor(30))?.discountPct, 25);
  });

  it('refuses tiers that make no sense, and anyone who is not on the team', async () => {
    assert.equal((await put([{ minDays: 7, discountPct: 20 }, { minDays: 28, discountPct: 10 }])).json.error, 'longer_must_save_more');
    assert.equal((await put([{ minDays: 7, discountPct: 10 }, { minDays: 7, discountPct: 20 }])).json.error, 'same_days_twice');
    assert.equal((await put([{ minDays: 3, discountPct: 5 }, { minDays: 7, discountPct: 10 }, { minDays: 14, discountPct: 15 }, { minDays: 28, discountPct: 25 }])).status, 422);
    assert.equal((await put([{ minDays: 7, discountPct: 60 }])).status, 422);
    assert.equal((await put([{ minDays: 1, discountPct: 5 }])).status, 422);
    assert.ok([401, 403].includes((await put([], traveller)).status));
    assert.deepEqual(await tiers(), SEED);   // nothing changed
  });
});
