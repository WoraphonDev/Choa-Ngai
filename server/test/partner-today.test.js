/* docs/SYSTEM-CHECK.md ข้อ 1: a shop booked months ahead still sees today's and this week's bookings. The list the
   partner pages load (GET /partner/bookings?detail=1) puts the bookings still going on first, soonest first, then
   the others nearest to today; the overview's cards and chart come from the server over every booking. Reads the
   dev database's demo shop (nimman-wheels) and changes nothing. Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const ACTIVE = ['confirmed', 'picked_up'];

describe('today first for the shop (SYSTEM-CHECK ข้อ 1)', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL' }, () => {
  let sql, worker, app, demo, nimman;
  const call = async (path) => {
    const res = await app.request(path, { headers: { authorization: `Bearer ${demo}`, 'x-shop-id': nimman } });
    return { status: res.status, json: await res.json() };
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    const res = await app.request('/api/auth/dev/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'demo@example.com' }) });
    demo = (await res.json()).token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
  });
  after(async () => { await Promise.all([sql?.end(), worker?.end()]); });

  it('loads the bookings still going on first, soonest first, then the rest nearest to today', async () => {
    const r = await call('/api/partner/bookings?detail=1&limit=200');
    assert.equal(r.status, 200);
    const list = r.json.bookings, active = list.filter((b) => ACTIVE.includes(b.status));
    const [{ n }] = await worker`select count(*)::int as n from booking.bookings where shop_id = ${nimman} and status in ('confirmed', 'picked_up')`;
    assert.equal(active.length, Math.min(n, 200), 'every booking still going on is in the first page');
    const firstOther = list.findIndex((b) => !ACTIVE.includes(b.status));
    if (firstOther >= 0) assert.ok(list.slice(firstOther).every((b) => !ACTIVE.includes(b.status)), 'the others come after');
    for (let i = 1; i < active.length; i++) assert.ok(active[i - 1].pickAt <= active[i].pickAt, 'soonest first');
    const gap = (b) => Math.abs(new Date(b.pickAt) - Date.now());
    const others = list.slice(Math.max(0, firstOther));
    for (let i = 1; i < others.length; i++) assert.ok(gap(others[i - 1]) <= gap(others[i]) + 1000, 'the others nearest to today first');

    /* the tab วันนี้: every booking it counts is on the first page */
    const today = list.filter((b) => (b.status === 'confirmed' && new Date(b.pickAt) < endOfToday()) || (b.status === 'picked_up' && new Date(b.returnAt) < endOfToday()));
    assert.equal(today.length, r.json.counts.today);
  });

  it('gives the overview its cards and the money of each of the last 14 days', async () => {
    const r = await call('/api/partner/overview');
    assert.equal(r.status, 200);
    const { daily, soon, returnsDue, pickupsToday } = r.json;
    assert.equal(daily.length, 14);
    const todayTh = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
    assert.equal(daily.at(-1).day, todayTh);
    const [{ total }] = await worker`select coalesce(sum(total_amount), 0)::bigint as total from booking.bookings
      where shop_id = ${nimman} and status not in ('cancelled', 'awaiting_payment', 'no_show')
        and (pick_at at time zone 'Asia/Bangkok')::date between (now() at time zone 'Asia/Bangkok')::date - 13 and (now() at time zone 'Asia/Bangkok')::date`;
    assert.equal(daily.reduce((n, d) => n + Number(d.total), 0), Number(total));
    assert.ok(soon.length <= 5 && soon.every((b) => b.fromDay > todayTh));
    for (let i = 1; i < soon.length; i++) assert.ok(soon[i - 1].pickAt <= soon[i].pickAt);
    assert.ok(returnsDue.every((b) => b.toDay <= todayTh) && pickupsToday.every((b) => b.fromDay === todayTh));
    for (const b of [...soon, ...returnsDue]) assert.ok(b.refNo && b.model && b.rentalDays > 0, 'what a row shows');
  });
});

/** the end of today in Thailand, as a Date */
function endOfToday() {
  const d = new Date(Date.now() + 7 * 36e5); d.setUTCHours(24, 0, 0, 0);
  return new Date(d.getTime() - 7 * 36e5);
}
