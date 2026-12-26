/* ปิดร้านถาวร และค้นประวัติการแก้ไข (0059, admin/shop-close.js, lib/shop-closing.js, admin/audit-search.js): a shop that stops
   taking bookings and closes by itself once the last is over, one closed at once (what was waiting is cancelled with no
   fee), the way back for both, and the history searched with its counts. Against a real database with the demo seed, on
   lamai-two-wheels (no other test uses it), which it leaves open. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { closeShops } from '../lib/shop-closing.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const SLUG = 'lamai-two-wheels';

describe('closing a shop for good, and the history search', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff, support, owner, ownerEmail, ownerId, traveller, email, shopId, memberId;
  const made = [];
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (who) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
  const newUser = async (tag) => {
    const e = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    const [u] = await worker`insert into core.users (email, display_name, first_name) values (${e}, ${`${tag} T.`}, ${tag}) returning id`;
    return { email: e, id: u.id, token: await login(e) };
  };
  const book = async (n) => {
    const r = await api('/bookings', { token: traveller, method: 'POST', body: {
      shop: SLUG, from: day(n), to: day(n + 1), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Close', lastName: 'Tester', email, phone: '+66800000016', countryCode: 'AU', licenceType: 'idp' },
    } });
    made.push(r.json?.booking?.refNo);
    return r;
  };
  const status = async () => (await worker`select status, closes_on::text, closed_at, close_reason from shop.shops where id = ${shopId}`)[0];
  const mails = (kind) => worker`select payload from sys.outbox where event_type = 'email.shop_closing' and payload->>'to' = ${ownerEmail} and payload->>'kind' = ${kind}`;
  const mine = async () => (await api('/me', { token: owner })).json.shops.find((s) => s.shopId === shopId);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    support = await login('support@example.com');
    [{ id: shopId }] = await worker`select id from shop.shops where slug = ${SLUG}`;
    ({ email: ownerEmail, id: ownerId, token: owner } = await newUser('closeowner'));   // the sample shop has no members: an owner for the test
    [{ id: memberId }] = await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${ownerId}, 'owner') returning id`;
    ({ email, token: traveller } = await newUser('closetrip'));
  });
  after(async () => {
    if (worker && shopId) {
      const s = await status();
      if (s?.status === 'closing') await adm(`/shops/${shopId}/close`, { method: 'DELETE', body: { reason: 'test cleanup' } });
      if (s?.status === 'closed') await adm(`/shops/${shopId}/reopen`, { method: 'POST', body: { reason: 'test cleanup' } });
      for (const ref of made.filter(Boolean)) await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } }).catch(() => {});
      if (memberId) await worker`update shop.shop_members set archived_at = now() where id = ${memberId}`;   // rows are kept, not deleted
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('asks for an admin, a reason, and a few words for "other"', async () => {
    assert.equal((await adm(`/shops/${shopId}/close`, { token: support, method: 'POST', body: { mode: 'now', reason: 'owner' } })).json.error, 'admin_only');
    assert.equal((await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'now', reason: 'other' } })).status, 422);
    assert.equal((await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'soon', reason: 'owner' } })).status, 422);
    assert.equal((await adm(`/shops/${shopId}/close`, { method: 'DELETE', body: { reason: 'not closing' } })).json.error, 'not_closing');
    assert.equal((await status()).status, 'active');
  });

  it('stops new bookings, keeps the ones it has, and closes by itself after the last', async () => {
    const a = await book(70), b = await book(90);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.equal(b.status, 201, JSON.stringify(b.json));
    const r = await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'wind_down', reason: 'quit', detail: 'เจ้าของย้ายไปต่างจังหวัด' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.shop.status, r.json.shop.closesOn, r.json.cancelled], ['closing', day(91), 0]);
    const s = await status();
    assert.equal(s.closeReason, 'เลิกกิจการ · เจ้าของย้ายไปต่างจังหวัด');
    /* gone for travellers: no page, no new booking; the bookings it has are still there */
    assert.equal((await api(`/shops/${SLUG}`)).status, 404);
    assert.notEqual((await book(120)).status, 201);
    assert.equal((await worker`select status from booking.bookings where ref_no = ${a.json.booking.refNo}`)[0].status, 'confirmed');
    /* the owner: an email with the day and the reason, the bell, and the day in /me for the orange bar */
    const [m] = await mails('closing');
    assert.deepEqual([m?.payload.closesOn, m?.payload.bookings, m?.payload.note], [day(91), 2, 'เลิกกิจการ · เจ้าของย้ายไปต่างจังหวัด']);
    const me = await mine();
    assert.deepEqual([me.status, me.closesOn, me.closeReason], ['closing', day(91), 'เลิกกิจการ · เจ้าของย้ายไปต่างจังหวัด']);
    const bell = await api('/partner/notifications', { token: owner, shop: shopId });
    assert.ok(bell.json.items.some((x) => x.title.endsWith('หยุดรับจองใหม่แล้ว')));
    /* the shop page in the back office knows what is left */
    const p = await adm(`/shops/${shopId}/page`);
    assert.deepEqual([p.json.shop.status, p.json.live.live, p.json.live.lastReturn], ['closing', 2, day(91)]);
    assert.ok(p.json.history.some((h) => h.action === 'shop.closing'));
    /* a second close, or suspending, is refused while it is closing */
    assert.equal((await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'now', reason: 'owner' } })).json.error, 'not_closable');

    /* the timed job: the last booking goes, the day moves back to the one left */
    assert.equal((await api(`/bookings/${b.json.booking.refNo}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } })).status, 200);
    await worker.begin((tx) => closeShops(tx));
    assert.deepEqual([(await status()).status, (await status()).closesOn], ['closing', day(71)]);
    assert.equal((await mails('reminder')).length, 0);   // still weeks away
    /* none left: closed, by the system, with the email */
    assert.equal((await api(`/bookings/${a.json.booking.refNo}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } })).status, 200);
    await worker.begin((tx) => closeShops(tx));
    const c = await status();
    assert.equal(c.status, 'closed');
    assert.ok(c.closedAt);
    const [log] = await worker`select action, program_name, risk, after from sys.audit_log where shop_id = ${shopId} order by id desc limit 1`;
    assert.deepEqual([log.action, log.programName, log.risk, log.after.by], ['shop.close', 'worker:shops', 'risky', 'last_booking_over']);
    assert.equal((await mails('closed')).length, 1);
    assert.equal((await mine()).status, 'closed');

    /* open again */
    assert.equal((await adm(`/shops/${shopId}/reopen`, { method: 'POST', body: { reason: 'x' } })).status, 422);
    const o = await adm(`/shops/${shopId}/reopen`, { method: 'POST', body: { reason: 'เจ้าของกลับมาเปิด' } });
    assert.equal(o.status, 200, JSON.stringify(o.json));
    assert.deepEqual([(await status()).status, (await status()).closeReason], ['active', null]);
    assert.equal((await api(`/shops/${SLUG}`)).status, 200);
  });

  it('reminds the owner a week before, and a closing shop can go back to taking bookings', async () => {
    const a = await book(3);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.equal((await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'wind_down', reason: 'owner', notify: false } })).status, 200);
    assert.equal((await mails('closing')).length, 1);   // notify off: only the one from the test before
    await worker.begin((tx) => closeShops(tx));
    await worker.begin((tx) => closeShops(tx));
    assert.equal((await mails('reminder')).length, 1);   // within 7 days, once
    const back = await adm(`/shops/${shopId}/close`, { method: 'DELETE', body: { reason: 'เจ้าของเปลี่ยนใจ' } });
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.deepEqual([back.json.shop.status, back.json.shop.closesOn], ['active', null]);
    assert.equal((await api(`/shops/${SLUG}`)).status, 200);
    assert.equal((await api(`/bookings/${a.json.booking.refNo}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } })).status, 200);
  });

  it('closes at once: cancels what waits for pick-up with no fee, never while a bike is out', async () => {
    const a = await book(40), b = await book(50);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    await worker`update booking.bookings set status = 'picked_up', picked_up_at = now() where ref_no = ${b.json.booking.refNo}`;   // a bike out on the road
    const out = await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'now', reason: 'breach' } });
    assert.deepEqual([out.status, out.json.error, out.json.count], [409, 'bikes_out', 1]);
    await worker`update booking.bookings set status = 'confirmed', picked_up_at = null where ref_no = ${b.json.booking.refNo}`;
    const r = await adm(`/shops/${shopId}/close`, { method: 'POST', body: { mode: 'now', reason: 'breach' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.shop.status, r.json.cancelled], ['closed', 2]);
    const rows = await worker`select status, cancel_fee, cancelled_by, cancel_reason from booking.bookings where ref_no = any(${[a.json.booking.refNo, b.json.booking.refNo]})`;
    assert.ok(rows.every((x) => x.status === 'cancelled' && Number(x.cancelFee) === 0 && x.cancelledBy === 'platform' && x.cancelReason.includes('ผิดข้อตกลงซ้ำ')));
    const [{ id: aId }] = await worker`select id from booking.bookings where ref_no = ${a.json.booking.refNo}`;
    const guest = await worker`select event_type from sys.outbox where aggregate_id = ${aId} and payload->>'to' = ${email}`;
    assert.ok(guest.length >= 1, 'the traveller hears');
    assert.equal((await mails('closed')).length, 2);
    assert.equal((await adm(`/shops/${shopId}/reopen`, { method: 'POST', body: { reason: 'test cleanup' } })).status, 200);
  });

  it('searches the history, with counts that leave their own filter out', async () => {
    const r = await adm(`/audit?shops=${shopId}&kinds=status&who=team&since=today`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const acts = r.json.entries.map((e) => e.action);
    for (const a of ['shop.closing', 'shop.reopen', 'shop.closing_cancel', 'shop.close']) assert.ok(acts.includes(a), a);
    assert.ok(r.json.entries.every((e) => e.kind === 'status' && e.who === 'team' && e.shopId === shopId));
    assert.equal(r.json.total, r.json.entries.length);
    /* the "who" counts ignore the who filter: the worker's close shows as the system */
    assert.ok(r.json.facets.who.system >= 1 && r.json.facets.who.team === r.json.total);
    assert.ok(r.json.facets.shops.some((s) => s.id === shopId && s.n === r.json.total));
    /* search: a booking's number finds its cancellation; risky only */
    const [{ refNo }] = await worker`select ref_no from booking.bookings where shop_id = ${shopId} and cancelled_by = 'platform' order by cancelled_at desc limit 1`;
    const q = await adm(`/audit?q=${encodeURIComponent(refNo)}`);
    assert.ok(q.json.entries.some((e) => e.action === 'booking.cancel' && e.bookingRef === refNo));
    const risky = await adm(`/audit?shops=${shopId}&risky=1&since=today`);
    assert.ok(risky.json.entries.length && risky.json.entries.every((e) => e.risk === 'risky'));
    assert.equal((await adm('/audit?who=nobody')).status, 422);
    assert.equal((await adm('/audit?shops=not-a-uuid')).status, 422);
  });
});
