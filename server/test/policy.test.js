/* A shop's own cancellation terms (0022_cancel_policy.sql): a preset or its own, applied to the plans paid at the shop,
   new bookings only (a booking keeps the terms it was made on), and the fee rule "the whole rental". The demo shop is
   put back as it was at the end. Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays, cancelFee } from '../lib/pricing.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('the late fee', () => {
  it('charges the whole rental when the terms say so (null), else so many days', () => {
    const late = new Date('2027-01-01T00:00:00Z'), pickAt = '2027-01-01T03:00:00Z';
    const item = { lineAmount: 90000, pricePerDay: 30000, quantity: 1, freeCancelHours: 24 };
    assert.equal(cancelFee([{ ...item, lateCancelFeeDays: null }], pickAt, late), 90000);
    assert.equal(cancelFee([{ ...item, lateCancelFeeDays: 2 }], pickAt, late), 60000);
    assert.equal(cancelFee([{ ...item, lateCancelFeeDays: 1 }], pickAt, new Date('2026-12-01T00:00:00Z')), 0);
  });
});

describe('cancellation terms', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, nimman, saved, ref;
  const from = addDays(todayTh(), 40 + Math.floor(Math.random() * 15)), to = addDays(from, 2);
  const call = paying(async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    [saved] = await worker`select cancel_policy, cancel_notice_hours, cancel_fee_days from shop.shops where id = ${nimman}`;
  });
  after(async () => {
    if (worker) {
      if (ref) await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: {} });
      await worker`update shop.shops set cancel_policy = ${saved.cancelPolicy}, cancel_notice_hours = ${saved.cancelNoticeHours}, cancel_fee_days = ${saved.cancelFeeDays} where id = ${nimman}`;
      await worker`update shop.rate_plans set free_cancel_hours = ${saved.cancelNoticeHours}, late_cancel_fee_days = ${saved.cancelFeeDays}
                   where shop_id = ${nimman} and payment_timing = 'at_shop' and archived_at is null`;
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('sets a preset on the plans paid at the shop, and the public shop shows it', async () => {
    const r = await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'strict7' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json, { policy: 'strict7', hours: 168, feeDays: 0 });
    const plans = await worker`select code, free_cancel_hours, late_cancel_fee_days from shop.rate_plans where shop_id = ${nimman} and archived_at is null order by code`;
    for (const p of plans.filter((x) => x.code !== 'nonref')) assert.deepEqual([p.freeCancelHours, p.lateCancelFeeDays], [168, 0]);   // no fee of the shop's since 0093 (spec 3.3): 0, never empty, which is the whole rental
    assert.equal(plans.find((x) => x.code === 'nonref')?.freeCancelHours ?? null, null);   // non-refundable stays non-refundable
    const pub = await call('/shops/nimman-wheels');
    assert.equal(pub.json.shop.cancelPolicy, 'strict7');
    assert.equal(pub.json.shop.cancelNoticeHours, 168);
    const [a] = await worker`select risk from sys.audit_log where action = 'shop.cancel_policy' and entity_id = ${nimman} order by id desc limit 1`;
    assert.equal(a.risk, 'normal');
  });

  it('keeps the terms a booking was made on when the shop changes them', async () => {
    await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'flex24' } });
    const b = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', from, to, lines: [{ model: 'click160', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Policy', lastName: 'Test', email: 'policy-test@example.com', phone: '+66800000002', countryCode: 'TH', licenceType: 'th' } } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    ref = b.json.booking.refNo;
    const c = await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'custom', hours: 72, feeDays: 2 } });
    assert.deepEqual(c.json, { policy: 'custom', hours: 72, feeDays: 0 });   // an older page's fee is not kept
    const mine = await call(`/bookings/${ref}`, { token: demo });
    assert.deepEqual(mine.json.booking.items.map((i) => [i.freeCancelHours, i.lateCancelFeeDays]), [[24, 0]]);
  });

  it('asks a custom choice for its hours and refuses odd values', async () => {
    assert.equal((await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'custom' } })).status, 422);
    assert.equal((await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'custom', hours: 9999, feeDays: 1 } })).status, 422);
    assert.equal((await call('/partner/policy', { token: demo, shop: nimman, method: 'PUT', body: { policy: 'lenient' } })).status, 422);
  });
});
