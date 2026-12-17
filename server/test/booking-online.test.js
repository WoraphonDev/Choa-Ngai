/* Paying for a booking online (0050, 0052) against a real database with the demo seed, with Stripe stubbed:
   a traveller can cancel a booking still waiting for its payment, and a paid no-show is settled like a return.
   Skipped when the database URLs are not set. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays } from '../lib/pricing.js';
import { bangkokWeek } from '../lib/weekly-booking-transfers.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('paying for a booking online', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, demo, staff;
  const made = [];
  const from = addDays(todayTh(), 170 + Math.floor(Math.random() * 30)), to = addDays(from, 2);
  /* Stripe, as the test wants it to answer: the checkout session made, then what closing it says */
  let stripe = { expire: { ok: true, status: 'expired' }, get: { status: 'expired' } };
  let session = null;   // the last session made (each run its own: session ids are unique in the database)
  const stripeFetch = async (url) => {
    const reply = (ok, body) => ({ ok, json: async () => ({ livemode: false, ...body }) });
    if (url.endsWith('/checkout/sessions')) {
      session = `cs_test_${Date.now()}${Math.floor(Math.random() * 1e6)}`;
      return reply(true, { id: session, url: `https://checkout.stripe.com/c/pay/${session}` });
    }
    if (url.endsWith('/expire')) return reply(stripe.expire.ok, { id: session, status: stripe.expire.status });
    return reply(true, { id: session, status: stripe.get.status });
  };
  const env = { ...process.env, BOOKING_ONLINE: 'on', STRIPE_BOOKING_MODE: 'test', STRIPE_BOOKING_CHECKOUT_KEY: 'sk_test_fixture',
    STRIPE_BOOKING_SHOPS: JSON.stringify({ 'nimman-wheels': 'acct_test1' }) };
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const api = (path, init) => call(app, `/api${path}`, init);
  const adm = (path, init) => call(admin, `/api/admin${path}`, init);
  /* end a test booking and give its bikes back: booking.release_inventory wants the status changed in the same
     transaction, by its traveller (or its shop) */
  const end = async (id, status = 'cancelled') => {
    const [b] = await worker`select customer_id from booking.bookings where id = ${id}`;
    await withCtx(worker, { userId: b.customerId }, async (tx) => {
      if (status === 'no_show') await tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${id}`;
      else await tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'platform', cancel_fee = 0 where id = ${id}`;
      await tx`select booking.release_inventory(${id})`;
    });
  };
  const book = async () => {
    const r = await api('/bookings', { token: demo, method: 'POST', body: {
      shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], paymentMode: 'pay_now',
      guest: { firstName: 'A', lastName: 'B', email: 'demo@example.com', phone: '+66812345678', countryCode: 'TH', licenceType: 'th' } } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    made.push(r.json.booking.refNo);
    return r.json.booking;
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', env, stripeFetch, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    demo = (await api('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    staff = (await api('/auth/dev/sign-in', { method: 'POST', body: { email: 'admin@example.com' } })).json.token;
    /* a hold left by an earlier run would block booking online (one at a time) */
    const left = await worker`select b.id from booking.bookings b join core.users u on u.id = b.customer_id
      where u.email = 'demo@example.com' and b.status = 'awaiting_payment'`;
    for (const { id } of left) await end(id);
  });
  after(async () => {
    /* give the test days back for the next run */
    for (const refNo of made) {
      const [b] = await worker`select id, status from booking.bookings where ref_no = ${refNo}`;
      if (b && !['cancelled', 'no_show'].includes(b.status)) await end(b.id);
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('a traveller cancels a booking still waiting for payment: no fee, the bikes go back on sale', async () => {
    const b = await book();
    assert.equal(b.status, 'awaiting_payment');
    const r = await api(`/bookings/${b.refNo}/cancel`, { token: demo, method: 'POST', body: { reason: 'เปลี่ยนใจ' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.booking.status, 'cancelled');
    const [row] = await worker`select cancel_fee, cancelled_by from booking.bookings where ref_no = ${b.refNo}`;
    assert.deepEqual({ ...row }, { cancelFee: 0, cancelledBy: 'guest' });
    assert.equal((await api(`/bookings/${b.refNo}/checkout`, { token: demo, method: 'POST' })).json.error, 'checkout_unavailable');
  });

  it('an open Stripe page is closed first; one Stripe will not close keeps the booking', async () => {
    const b = await book();
    const pay = await api(`/bookings/${b.refNo}/checkout`, { token: demo, method: 'POST' });
    assert.equal(pay.status, 200, JSON.stringify(pay.json));
    stripe = { expire: { ok: false, status: 'complete' }, get: { status: 'complete' } };   // paid already: Stripe refuses
    const refused = await api(`/bookings/${b.refNo}/cancel`, { token: demo, method: 'POST', body: {} });
    assert.equal(refused.status, 409);
    assert.equal(refused.json.error, 'payment_in_progress');
    assert.equal((await worker`select status from booking.bookings where ref_no = ${b.refNo}`)[0].status, 'awaiting_payment');
    stripe = { expire: { ok: true, status: 'expired' }, get: { status: 'expired' } };
    const r = await api(`/bookings/${b.refNo}/cancel`, { token: demo, method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.booking.status, 'cancelled');
  });

  it('a paid no-show is transferred to the shop less the commission, and shows in the weekly report', async () => {
    const b = await book();
    const [row] = await worker`select b.id, b.commission_amount, p.amount from booking.bookings b join pay.booking_checkouts p on p.booking_id = b.id
      where b.ref_no = ${b.refNo}`;
    await worker`update pay.booking_checkouts set payment_intent = ${'pi_test_' + row.id.replaceAll('-', '')}, paid_at = now() where booking_id = ${row.id}`;
    await end(row.id, 'no_show');
    const r = await adm(`/booking-money/${row.id}`, { token: staff, method: 'POST', body: { reason: 'ลูกค้าไม่มารับรถ' } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const [op] = await adminDb`select kind, amount from pay.booking_money_operations where booking_id = ${row.id}`;
    assert.deepEqual({ ...op }, { kind: 'transfer', amount: Number(row.amount) - Number(row.commissionAmount) });
    const week = await adm(`/weekly-booking-transfers?week=${bangkokWeek()}`, { token: staff });
    assert.equal(week.status, 200, JSON.stringify(week.json));
    assert.ok(week.json.rows.some((x) => x.bookingRef === b.refNo) || week.json.hasMore);
  });
});
