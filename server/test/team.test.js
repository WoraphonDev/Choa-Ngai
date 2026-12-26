/* พนักงานร้าน on the server (0030_shop_team.sql): the owner invites by email, the invitee accepts after signing in with
   that email, roles and who may change what (owner › manager › staff), and that nobody can write the team another way.
   Two test accounts (team-*@example.test) join the demo shop and are taken off again at the end.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';
import { render } from '../messages.js';

process.env.PMS_LINKS = 'on';   // closed for the launch (lib/switches.js): these tests are of who may link one
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const MGR = 'team-manager@example.test', STAFF = 'team-staff@example.test', GONE = 'team-revoked@example.test';

describe('พนักงานร้าน', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, guest, mgr, staff, nimman;
  const call = async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const signIn = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const team = (token) => call('/partner/team', { token, shop: nimman });
  const memberOf = async (email) => (await team(demo)).json.members.find((m) => m.email === email);
  /* takes the test accounts off the team and cancels their invitations, so the test can run again */
  const tidy = async () => {
    const t = (await team(demo)).json;
    for (const m of t.members.filter((x) => [MGR, STAFF].includes(x.email))) await call(`/partner/team/members/${m.id}`, { token: demo, shop: nimman, method: 'DELETE' });
    for (const i of t.invites.filter((x) => [MGR, STAFF, GONE].includes(x.email))) await call(`/partner/team/invites/${i.id}`, { token: demo, shop: nimman, method: 'DELETE' });
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    for (const [email, name] of [[MGR, 'ทดสอบ ผู้จัดการ'], [STAFF, 'ทดสอบ พนักงาน']]) {   // dev sign-in needs an account that exists
      await worker`insert into core.users (email, display_name) select ${email}, ${name} where not exists (select 1 from core.users where email = ${email})`;
    }
    demo = await signIn('demo@example.com');
    guest = await signIn('reviewer1@example.com');
    mgr = await signIn(MGR);
    staff = await signIn(STAFF);
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    await tidy();
  });
  after(async () => {
    if (app && nimman) await tidy().catch(() => {});
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('shows the team to its members only', async () => {
    const r = await team(demo);
    assert.equal(r.status, 200);
    assert.equal(r.json.role, 'owner');
    const me = r.json.members.find((m) => m.me);
    assert.deepEqual([me.email, me.role], ['demo@example.com', 'owner']);
    assert.equal((await team(guest)).status, 403);
  });

  it('invites by email, sends the email, and does not invite twice at once or invite a member', async () => {
    const r = await call('/partner/team/invites', { token: demo, shop: nimman, method: 'POST', body: { email: MGR.toUpperCase(), role: 'manager' } });
    assert.equal(r.status, 201);
    const inv = r.json.invites.find((i) => i.email === MGR);
    assert.equal(inv.role, 'manager');
    assert.equal(inv.expired, false);
    const [mail] = await worker`select event_type, payload from sys.outbox where aggregate_id = ${inv.id} order by id desc limit 1`;
    assert.equal(mail.eventType, 'email.shop_invite');
    assert.equal(mail.payload.to, MGR);
    const m = render(mail.eventType, mail.payload, { siteUrl: 'http://localhost:5192' });
    assert.match(m.subject, /นิมมาน|Nimman/i);
    assert.match(m.text, /ผู้จัดการ|manager/);
    assert.equal((await call('/partner/team/invites', { token: demo, shop: nimman, method: 'POST', body: { email: MGR, role: 'manager' } })).json.error, 'invite_just_sent');
    assert.equal((await call('/partner/team/invites', { token: demo, shop: nimman, method: 'POST', body: { email: 'demo@example.com', role: 'staff' } })).json.error, 'already_member');
    assert.equal((await call('/partner/team/invites', { token: demo, shop: nimman, method: 'POST', body: { email: 'not-an-email', role: 'staff' } })).status, 422);
    const [a] = await worker`select after from sys.audit_log where shop_id = ${nimman} and action = 'shop.team_invite' order by created_at desc limit 1`;
    assert.equal(a.after.email, MGR);
  });

  it('lets the invitee accept after signing in with that email, once', async () => {
    const me = (await call('/me', { token: mgr })).json;
    const inv = me.invites.find((i) => i.shopId === nimman);
    assert.equal(inv.role, 'manager');
    assert.equal((await call('/me', { token: guest })).json.invites.some((i) => i.shopId === nimman), false);   // another email does not see it
    assert.equal((await call(`/me/invites/${inv.id}/accept`, { token: guest, method: 'POST', body: {} })).json.error, 'unknown_invite');
    const r = await call(`/me/invites/${inv.id}/accept`, { token: mgr, method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.json.shops.find((s) => s.shopId === nimman).role, 'manager');
    assert.equal((await call(`/me/invites/${inv.id}/accept`, { token: mgr, method: 'POST', body: {} })).json.error, 'unknown_invite');
    assert.equal((await team(demo)).json.invites.some((i) => i.email === MGR), false);
  });

  it('lets a manager invite and remove staff only', async () => {
    assert.equal((await team(mgr)).json.role, 'manager');
    assert.equal((await call('/partner/team/invites', { token: mgr, shop: nimman, method: 'POST', body: { email: STAFF, role: 'manager' } })).json.error, 'owner_only_role');
    assert.equal((await call('/partner/team/invites', { token: mgr, shop: nimman, method: 'POST', body: { email: STAFF, role: 'staff' } })).status, 201);
    const inv = (await call('/me', { token: staff })).json.invites.find((i) => i.shopId === nimman);
    assert.equal((await call(`/me/invites/${inv.id}/accept`, { token: staff, method: 'POST', body: {} })).status, 200);
    const owner = (await team(mgr)).json.members.find((m) => m.role === 'owner');
    assert.equal((await call(`/partner/team/members/${owner.id}`, { token: mgr, shop: nimman, method: 'DELETE' })).status, 403);
    const s = await memberOf(STAFF);
    assert.equal((await call(`/partner/team/members/${s.id}`, { token: mgr, shop: nimman, method: 'PUT', body: { role: 'manager' } })).json.error, 'owner_only_role');
  });

  it('keeps prices, the calendar and cancelling an overbooking to the owner or a manager', async () => {
    const day = new Date(Date.now() + 7 * 36e5 + 200 * 864e5).toISOString().slice(0, 10);
    assert.equal((await call('/partner/fleet/scoopy', { token: staff, shop: nimman, method: 'PATCH', body: { basePricePerDay: 15000 } })).json.error, 'owner_only');
    assert.equal((await call('/partner/inventory', { token: staff, shop: nimman, method: 'PUT', body: { model: 'scoopy', from: day, to: day, stopSell: true } })).json.error, 'owner_only');
    assert.equal((await call('/partner/bookings/0000.000.000/overbooking', { token: staff, shop: nimman, method: 'POST', body: { how: 'cancel' } })).json.error, 'owner_only');
    assert.equal((await call('/partner/bookings/0000.000.000/overbooking', { token: staff, shop: nimman, method: 'POST', body: { how: 'replaced' } })).json.error, 'unknown_booking');   // staff may say a bike was found
    assert.equal((await call('/partner/fleet', { token: staff, shop: nimman })).status, 200);   // and still see the prices
    const ok = await call('/partner/inventory', { token: mgr, shop: nimman, method: 'PUT', body: { model: 'scoopy', from: day, to: day, stopSell: false } });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    /* and in the database (0032): staff read the rows, but an UPDATE reaches none of them; a manager's does */
    const [{ id: staffId }] = await worker`select id from core.users where email = ${STAFF}`;
    const [{ id: mgrId }] = await worker`select id from core.users where email = ${MGR}`;
    const as = (userId, q) => withCtx(sql, { userId, shopId: nimman }, q);
    const seen = await as(staffId, (tx) => tx`select count(*)::int as n from shop.fleet_lines where shop_id = ${nimman}`);
    assert.ok(seen[0].n > 0);
    for (const t of ['shop.fleet_lines', 'shop.inventory_days', 'shop.addons']) {
      const r = await as(staffId, (tx) => tx`update ${tx(t)} set updated_at = updated_at where shop_id = ${nimman}`);
      assert.equal(r.count, 0, t);
    }
    await assert.rejects(as(staffId, (tx) => tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
      select shop_id, id, ${day}::date + 1, units from shop.fleet_lines where shop_id = ${nimman} limit 1`), (e) => e.code === '42501');
    const m = await as(mgrId, (tx) => tx`update shop.fleet_lines set updated_at = updated_at where shop_id = ${nimman}`);
    assert.ok(m.count > 0);
    /* bookings and reviews (0033): even a manager cannot touch the money, the commission rate or a review's score */
    const no = (q) => assert.rejects(as(mgrId, q), (e) => e.code === '42501');
    await no((tx) => tx`update booking.bookings set total_amount = total_amount - 100 where shop_id = ${nimman}`);
    await no((tx) => tx`update booking.bookings set commission_amount = 0 where shop_id = ${nimman}`);
    await no((tx) => tx`update booking.bookings set commission_rate = 0 where shop_id = ${nimman}`);
    await no((tx) => tx`update booking.bookings set cancel_fee = 999 where shop_id = ${nimman}`);
    await no((tx) => tx`update booking.reviews set score = 10 where shop_id = ${nimman}`);
  });

  it('lets staff see the team but change nothing, on the API or in the database', async () => {
    const r = await team(staff);
    assert.equal(r.json.role, 'staff');
    assert.deepEqual(r.json.invites, []);
    assert.equal((await call('/partner/team/invites', { token: staff, shop: nimman, method: 'POST', body: { email: GONE, role: 'staff' } })).json.error, 'owner_only');
    const m = await memberOf(MGR);
    assert.equal((await call(`/partner/team/members/${m.id}`, { token: staff, shop: nimman, method: 'DELETE' })).json.error, 'owner_only');
    const [{ id: staffId }] = await worker`select id from core.users where email = ${STAFF}`;
    await assert.rejects(withCtx(sql, { userId: staffId, shopId: nimman }, (tx) => tx`update shop.shop_members set role = 'owner' where shop_id = ${nimman} and user_id = ${staffId}`),
      (e) => e.code === '42501');
    await assert.rejects(withCtx(sql, { userId: staffId, shopId: nimman }, (tx) => tx`select shop.invite_member(${GONE}::citext, 'staff')`), (e) => e.code === '42501');
  });

  it('asks for a recent sign-in before making a manager, changing the cancel policy or linking a real PMS', async () => {
    const old = await signIn('demo@example.com');
    const r = await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]} returning id`;
    assert.equal(r.length, 1, 'the session to age');
    const m = await memberOf(MGR);
    const asOld = (path, method, body) => call(path, { token: old, shop: nimman, method, body });
    for (const [path, method, body] of [
      [`/partner/team/members/${m.id}`, 'PUT', { role: 'staff' }],
      ['/partner/policy', 'PUT', { policy: 'flex24' }],
      ['/partner/pms', 'PUT', { kind: 'rest', baseUrl: 'https://pms.example.com/v1', apiKey: 'k'.repeat(24), priceSource: 'pms', pullIntervalMinutes: 15 }],
      ['/partner/pms', 'DELETE'],
      ['/partner/bookings/0000.000.000/overbooking', 'POST', { how: 'cancel' }],
    ]) {
      const res = await asOld(path, method, body);
      assert.equal(res.status, 403, `${method} ${path} ${JSON.stringify(res.json)}`);
      assert.equal(res.json.error, 'reauth_required');
      assert.equal(res.json.minutes, 10);
    }
    assert.equal((await asOld(`/partner/team/members/${m.id}`, 'DELETE')).json.error, 'reauth_required');   // a manager taken off
    assert.equal((await asOld('/partner/team', 'GET')).status, 200);   // everyday work needs nothing more
    /* staff still hear that it is not theirs, not a request to confirm */
    assert.equal((await call('/partner/policy', { token: staff, shop: nimman, method: 'PUT', body: { policy: 'flex24' } })).json.error, 'owner_only');
  });

  it('writes the IP (behind TRUST_PROXY) and user agent into the audit log', async () => {
    const proxied = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', env: { ...process.env, TRUST_PROXY: '1' }, log: { error: () => {} } });
    const res = await proxied.request('/api/partner/team/invites', { method: 'POST', body: JSON.stringify({ email: GONE, role: 'staff' }),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${demo}`, 'x-shop-id': nimman, 'user-agent': 'AuditTest/1.0', 'x-forwarded-for': '198.51.100.7, 203.0.113.9' } });
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    const [row] = await worker`select host(ip) as ip, user_agent from sys.audit_log where action = 'shop.team_invite' and shop_id = ${nimman} order by id desc limit 1`;
    assert.equal(row.ip, '203.0.113.9', 'the address the one trusted proxy saw, not what the visitor wrote');
    assert.equal(row.userAgent, 'AuditTest/1.0');
    const sent = (await team(demo)).json.invites.find((i) => i.email === GONE);   // only this invitation: the next tests need the team as it is
    await call(`/partner/team/invites/${sent.id}`, { token: demo, shop: nimman, method: 'DELETE' });
  });

  it('gives the shop a traveller\'s email and phone only until a week after the booking ends', async () => {
    const [old] = await worker`select b.ref_no from booking.bookings b join booking.booking_guests g on g.booking_id = b.id
                               where b.shop_id = ${nimman} and b.return_at < now() - interval '8 days' and g.phone is not null order by b.return_at limit 1`;
    const [now] = await worker`select b.ref_no from booking.bookings b join booking.booking_guests g on g.booking_id = b.id
                               where b.shop_id = ${nimman} and b.return_at > now() and g.phone is not null order by b.return_at limit 1`;
    const g1 = (await call(`/partner/bookings/${old.refNo}`, { token: demo, shop: nimman })).json.booking.guest;
    assert.equal(g1.phone, null); assert.equal(g1.email, null); assert.equal(g1.contactHidden, true);
    assert.ok(g1.firstName, 'the name stays');
    const g2 = (await call(`/partner/bookings/${now.refNo}`, { token: demo, shop: nimman })).json.booking.guest;
    assert.ok(g2.phone && g2.email && !g2.contactHidden);
    const before = new Date(Date.now() + 7 * 36e5 - 20 * 864e5).toISOString().slice(0, 10);
    const list = (await call(`/partner/bookings?detail=1&status=returned&to=${before}&limit=20`, { token: demo, shop: nimman })).json.bookings;
    /* counted from when the bike really came back: one of long ago whose return was recorded just now is not over yet */
    assert.ok(list.length && list.every((b) => !!b.guest?.contactHidden === new Date(b.returnedAt) < new Date(Date.now() - 7 * 864e5)), 'the list hides them too');
    assert.ok(list.some((b) => b.guest?.contactHidden));
  });

  it('lets the owner change roles, but not their own', async () => {
    const s = await memberOf(STAFF);
    let r = await call(`/partner/team/members/${s.id}`, { token: demo, shop: nimman, method: 'PUT', body: { role: 'manager' } });
    assert.equal(r.json.members.find((m) => m.id === s.id).role, 'manager');
    const [a] = await worker`select before, after from sys.audit_log where shop_id = ${nimman} and action = 'shop.team_role' order by created_at desc limit 1`;
    assert.deepEqual([a.before.role, a.after.role], ['staff', 'manager']);
    r = await call(`/partner/team/members/${s.id}`, { token: demo, shop: nimman, method: 'PUT', body: { role: 'staff' } });
    assert.equal(r.json.members.find((m) => m.id === s.id).role, 'staff');
    const me = (await team(demo)).json.members.find((m) => m.me);
    assert.equal((await call(`/partner/team/members/${me.id}`, { token: demo, shop: nimman, method: 'DELETE' })).json.error, 'not_yourself');
    assert.equal((await call(`/partner/team/members/${me.id}`, { token: demo, shop: nimman, method: 'PUT', body: { role: 'staff' } })).json.error, 'not_yourself');
  });

  it('QA M8 M14 LM1 L8 L9 · staff use the shop; prices, replies, reports, the PMS and closing a trip are a manager\'s', async () => {
    const as = (token) => (path, init = {}) => call(path, { token, shop: nimman, ...init });
    const st = as(staff), mg = as(mgr);
    /* M8: no ฿0 a day, from anyone */
    assert.equal((await mg('/partner/fleet/scoopy', { method: 'PATCH', body: { basePricePerDay: 0 } })).status, 422);
    /* M14: closing a departure cancels every traveller's booking that day */
    const dep = '00000000-0000-4000-8000-000000000000', day = new Date(Date.now() + 7 * 36e5 + 9 * 864e5).toISOString().slice(0, 10);
    assert.equal((await st(`/partner/tour-departures/${dep}/close`, { method: 'POST', body: { day, reason: 'คลื่นลมแรง' } })).json.error, 'owner_only');
    assert.equal((await st(`/partner/tour-departures/${dep}/open`, { method: 'POST', body: { day } })).json.error, 'owner_only');
    assert.equal((await mg(`/partner/tour-departures/${dep}/close`, { method: 'POST', body: { day, reason: 'คลื่นลมแรง' } })).json.error, 'not_found');   // a manager gets as far as the trip
    /* LM1: what the shop says to every traveller */
    const reply = { title: 'โอนมัดจำ', body: 'โอนที่ลิงก์นี้', auto: false, keywords: [] };
    assert.equal((await st('/partner/quick-replies', { method: 'POST', body: reply })).json.error, 'owner_only');
    assert.equal((await st('/partner/quick-replies')).status, 200);   // and still use them
    const made = await mg('/partner/quick-replies', { method: 'POST', body: reply });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const mine = made.json.replies.find((r) => r.title === 'โอนมัดจำ');
    assert.equal((await st(`/partner/quick-replies/${mine.id}`, { method: 'DELETE' })).json.error, 'owner_only');
    assert.equal((await mg(`/partner/quick-replies/${mine.id}`, { method: 'DELETE' })).status, 200);
    /* the database says the same, whatever the API does: a staff member's insert is refused */
    const { withCtx } = await import('../db.js');
    const [{ id: staffId }] = await worker`select id from core.users where email = ${STAFF}`;
    await assert.rejects(withCtx(sql, { userId: staffId, shopId: nimman }, (tx) => tx`insert into msg.quick_replies (shop_id, title, body) values (${nimman}, 'x', 'y')`), /row-level security/);
    /* L8, L9 */
    assert.equal((await st('/partner/commission-report')).json.error, 'owner_only');
    assert.equal((await mg('/partner/commission-report')).status, 200);
    assert.equal((await st('/partner/pms/sync', { method: 'POST' })).status >= 400, true);
    assert.notEqual((await st('/partner/pms/sync', { method: 'POST' })).json?.error, 'not_connected');   // stopped before it looks
  });

  it('cancels an invitation, and takes people off the team', async () => {
    let r = await call('/partner/team/invites', { token: demo, shop: nimman, method: 'POST', body: { email: GONE, role: 'staff' } });
    const inv = r.json.invites.find((i) => i.email === GONE);
    r = await call(`/partner/team/invites/${inv.id}`, { token: demo, shop: nimman, method: 'DELETE' });
    assert.equal(r.json.invites.some((i) => i.email === GONE), false);
    assert.equal((await call(`/partner/team/invites/${inv.id}`, { token: demo, shop: nimman, method: 'DELETE' })).json.error, 'unknown_invite');
    const s = await memberOf(STAFF);
    r = await call(`/partner/team/members/${s.id}`, { token: mgr, shop: nimman, method: 'DELETE' });   // a manager takes off staff
    assert.equal(r.status, 200);
    assert.equal((await call('/me', { token: staff })).json.shops.some((x) => x.shopId === nimman), false);
    assert.equal((await team(staff)).status, 403);
    const m = await memberOf(MGR);
    assert.equal((await call(`/partner/team/members/${m.id}`, { token: demo, shop: nimman, method: 'DELETE' })).status, 200);
    assert.equal((await team(mgr)).status, 403);
  });
});
