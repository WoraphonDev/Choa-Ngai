/* A shop that forgets to record a return (0087, lib/late-return.js, KickRent spec 4.7): it is told once a day after the
   return time, the back office lists it after three days, and the team can record it for the shop with a reason and a
   fresh sign-in. The hand-over is closed so the bike can go out again, and no figure is made up.
   Against a real database with the demo seed, like api.test.js; skipped without one. Case numbers: KickRent S-0195–S-0198,
   A-0049, A-0207–A-0209, A-0211, A-0212. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createStorage } from '../lib/storage.js';
import { createReminders } from '../reminders.js';
import { render } from '../messages.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const reason = 'โทรยืนยันกับร้านแล้ว';

describe('a return the shop forgot to record', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, storage, dir, owner, staff, traveller, shopId, scoopy, reminders;
  const call = paying(async (path, { token = owner, shop = shopId, on = app, ...init } = {}) => {
    const res = await on.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  });
  const adm = (path, init) => call(`/admin${path}`, { token: staff, shop: null, on: admin, ...init });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, token: null, shop: null })).json.token;
  const returnFor = (ref, body = { reason }, init = {}) => adm(`/bookings/${ref}/return`, { method: 'POST', body, ...init });
  const book = async () => {
    let r;
    for (let tries = 0; tries < 8; tries += 1) {
      const d = 20 + Math.floor(Math.random() * 300);
      r = await call('/bookings', { token: traveller, shop: null, method: 'POST', body: {
        shop: 'nimman-wheels', from: day(d), to: day(d + 2), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
        guest: { firstName: 'Late', lastName: 'Return', email: 'late-return@example.com', phone: '+66800000012', countryCode: 'GB', licenceType: 'idp' } } });
      if (r.json?.error !== 'sold_out') break;
    }
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.booking.refNo;
  };
  /* due back `hours` ago */
  const due = (ref, hours) => worker`update booking.bookings set pick_at = now() - make_interval(hours => ${hours + 48}), return_at = now() - make_interval(hours => ${hours}) where ref_no = ${ref}`;
  /* picked up without a hand-over record (an older client), due back `hours` ago */
  const riding = async (hours) => {
    const ref = await book();
    await worker`update booking.bookings set status = 'picked_up', picked_up_at = now() - make_interval(hours => ${hours + 48}) where ref_no = ${ref}`;
    await due(ref, hours);
    return ref;
  };
  /* handed over on record, with a bike of the shop's own */
  const handOver = async (ref, bikeId, km = 8000) => {
    await worker`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${ref}`;
    const img = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#286' } }).png().toBuffer();
    for (const side of ['front', 'back', 'left', 'right']) {
      const fd = new FormData();
      fd.append('file', new Blob([img], { type: 'image/png' }), `${side}.png`); fd.append('stage', 'out'); fd.append('slot', '0'); fd.append('side', side);
      const res = await app.request(`/api/partner/bookings/${ref}/photos`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${owner}`, 'x-shop-id': shopId } });
      assert.equal(res.status, 201);
    }
    return call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: { docs: ['passport', 'licence_intl'], depositMethod: 'cash', depositAmount: 200000,
      bikes: [{ slot: 0, bikeId, odometerKm: km, fuel: 4 }] } } });
  };
  const newBike = async () => (await call('/partner/bikes', { method: 'POST', body: { fleetLineId: scoopy, plateNo: `8ทส ${Math.floor(1000 + Math.random() * 8999)}`, plateProvince: 'เชียงใหม่',
    odometerKm: 8000, insuranceExpiresOn: day(200), taxExpiresOn: day(200) } })).json.bike;
  const mails = (ref, event) => worker`select o.payload from sys.outbox o join booking.bookings b on b.id = o.aggregate_id where b.ref_no = ${ref} and o.event_type = ${event} order by o.id`;
  const bells = (ref, event = 'return_overdue') => worker`select n.user_id, n.title, n.body from core.notifications n where n.shop_id = ${shopId} and n.link = ${`/partner/#/bookings/${ref}`} and n.event is not distinct from ${event}`;
  const statusOf = async (ref) => (await worker`select status from booking.bookings where ref_no = ${ref}`)[0].status;
  const listed = async (ref) => (await adm('/bookings?status=return_overdue&limit=100')).json.bookings.some((b) => b.refNo === ref);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-late-'));
    storage = createStorage({ dir });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    /* a failing pass must fail the test: the loop only logs it */
    reminders = createReminders({ worker, log: { error: (...a) => assert.fail(a.join(' ')) } });
    owner = await login('demo@example.com');
    staff = await login('admin@example.com');
    const email = `late-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Late Return', 'Late')`;
    traveller = await login(email);
    shopId = (await call('/me', { shop: null })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
    scoopy = (await call('/partner/fleet')).json.lines.find((l) => l.model === 'scoopy').id;
    await reminders.runOnce();   // the demo's own late returns, out of the way
  });
  after(async () => {
    /* nothing of these tests stays late for another file's reminders */
    await worker`update booking.bookings set status = 'returned', returned_at = now() where status = 'picked_up' and customer_id = (select customer_id from booking.bookings b join booking.booking_guests g on g.booking_id = b.id where g.email = 'late-return@example.com' limit 1)`.catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('S-0195 S-0196 S-0197 · tells the shop once, a day after the return time, and changes nothing', async () => {
    const [late, soon, done] = [await riding(24), await riding(23), await riding(48)];
    assert.equal((await call(`/partner/bookings/${done}/return`, { method: 'POST', body: {} })).status, 200);
    await reminders.runOnce(); await reminders.runOnce();
    const sent = await mails(late, 'email.shop_return_overdue');
    assert.ok(sent.length >= 1);
    assert.equal(new Set(sent.map((m) => m.payload.to)).size, sent.length, 'one email a person');
    const rung = await bells(late);
    assert.ok(rung.length >= 1);
    assert.equal(new Set(rung.map((n) => n.userId)).size, rung.length, 'one bell a person');
    assert.ok(rung[0].title.includes(late));
    for (const ref of [soon, done]) assert.deepEqual([(await mails(ref, 'email.shop_return_overdue')).length, (await bells(ref)).length], [0, 0], ref);
    assert.equal(await statusOf(late), 'picked_up');
    for (const lang of ['th', 'en']) {
      const m = render('email.shop_return_overdue', { ...sent[0].payload, lang }, { siteUrl: 'https://example.test' });
      assert.ok(m.text.includes(late) && m.text.includes(`#/bookings/${late}`));
      assert.doesNotMatch(m.text, /undefined|null/);
    }
  });

  it('tells again for a new return time only', async () => {
    const ref = await riding(30);
    await reminders.runOnce();
    const n = (await mails(ref, 'email.shop_return_overdue')).length;
    await worker`update booking.bookings set return_at = now() + interval '5 hours' where ref_no = ${ref}`;   // rented on
    await reminders.runOnce();
    assert.equal((await mails(ref, 'email.shop_return_overdue')).length, n);
    await due(ref, 25);
    await reminders.runOnce(); await reminders.runOnce();
    assert.equal((await mails(ref, 'email.shop_return_overdue')).length, n * 2);
  });

  it('follows what each person chose, and no choice at all still tells nobody twice', async () => {
    const set = (email, bell) => call('/partner/notify', { method: 'PUT', body: { prefs: [{ event: 'return_overdue', email, bell }] } });
    assert.equal((await set(false, false)).status, 200);
    try {
      const ref = await riding(26);
      const [{ id }] = await worker`select id from core.users where email = 'demo@example.com'`;
      await reminders.runOnce();
      assert.ok(!(await mails(ref, 'email.shop_return_overdue')).some((m) => m.payload.to === 'demo@example.com'));
      assert.ok(!(await bells(ref)).some((n) => n.userId === id));
    } finally { await set(true, true); }
  });

  it('what was already late when 0087 ran is not told about, but is on the team\'s list', async () => {
    const ref = await riding(24 * 40);
    const file = await readFile(new URL('../../db/migrations/0087_late_returns.sql', import.meta.url), 'utf8');
    const [seed] = file.match(/INSERT INTO booking\.return_reminders[^;]+;/);
    await worker.unsafe(seed.replace(';', ' ON CONFLICT DO NOTHING;'));   // the migration's own line, with this one now among the old
    await reminders.runOnce();
    assert.equal((await mails(ref, 'email.shop_return_overdue')).length, 0);
    assert.equal(await listed(ref), true);
  });

  it('A-0049 A-0212 · the team\'s list starts at three days and lets go when the shop records the return', async () => {
    const count = async () => (await adm('/overview')).json.counts.returnsOverdue;
    const was = await count();
    const [almost, over] = [await riding(71), await riding(72)];
    assert.equal(await count(), was + 1);
    assert.deepEqual([await listed(almost), await listed(over)], [false, true]);
    assert.equal((await call(`/partner/bookings/${over}/return`, { method: 'POST', body: {} })).status, 200);   // the shop still can
    assert.equal(await listed(over), false);
    assert.equal(await count(), was);
  });

  it('A-0208 A-0211 · needs a reason, a bike that is out, and the return time past', async () => {
    const ref = await riding(96);
    for (const body of [{}, { reason: '' }, { reason: '    a    ' }]) assert.equal((await returnFor(ref, body)).status, 422);
    assert.equal(await statusOf(ref), 'picked_up');
    const ended = await riding(96);   // a booking still 'confirmed' may be closed too since 0093 (spec 3.14 #24, cancel-refund.test.js)
    await returnFor(ended);
    assert.deepEqual([(await returnFor(ended)).json.error, await statusOf(ended)], ['wrong_status', 'returned']);
    const early = await riding(-1);
    assert.deepEqual([(await returnFor(early)).json.error, await statusOf(early)], ['return_time_not_reached', 'picked_up']);
    assert.equal((await returnFor('9999.999.999')).status, 404);
  });

  it('needs a sign-in from the last 10 minutes, and the back office', async () => {
    const ref = await riding(96);
    const old = await login('admin@example.com');
    await worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]}`;
    assert.deepEqual([(await returnFor(ref, { reason }, { token: old })).json.error, await statusOf(ref)], ['reauth_required', 'picked_up']);
    assert.ok((await returnFor(ref, { reason }, { token: owner })).status >= 401);
    assert.equal(await statusOf(ref), 'picked_up');
  });

  it('S-0198 A-0207 A-0209 · the team records it: closed without figures, everyone told, reviewed once, and the bike goes out again', async () => {
    const bike = await newBike(), ref = await book();
    assert.equal((await handOver(ref, bike.id)).status, 200);
    await due(ref, 1);   // as soon as the return time has passed
    const r = await returnFor(ref);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.booking.status, 'returned');

    /* kept: who and when, for the shop's badge (spec 7.1), the history and the audit log */
    const [row] = await worker`select t.*, u.email, b.returned_at, b.return_at from booking.team_returns t join core.users u on u.id = t.created_by join booking.bookings b on b.id = t.booking_id where b.ref_no = ${ref}`;
    assert.deepEqual([row.email, row.reason, +row.createdAt, +row.dueAt], ['admin@example.com', reason, +row.returnedAt, +row.returnAt]);
    const ev = (await adm(`/bookings/${ref}`)).json.events.find((e) => e.kind === 'returned');
    assert.deepEqual([ev.actorType, ev.after.reason, !!ev.staff], ['platform', reason, true]);
    const [log] = await worker`select risk, reason from sys.audit_log where action = 'booking.return_for_shop' and entity_id = ${row.bookingId}`;
    assert.deepEqual([log.risk, log.reason], ['risky', reason]);

    /* no figure made up */
    const h = (await call(`/partner/bookings/${ref}/handover`)).json;
    assert.equal(h.teamReturn.reason, reason);
    assert.deepEqual(Object.keys(h.teamReturn).sort(), ['at', 'reason']);   // not who on the team
    assert.ok(h.handover.closedAt);
    for (const k of ['inAt', 'fuelCharge', 'lateCharge', 'damageCharge', 'depositReturned']) assert.equal(h.handover[k], null, k);
    assert.deepEqual([h.handover.bikes[0].inKm, h.handover.bikes[0].inFuel], [null, null]);

    /* the traveller and the shop hear; the traveller is not shown the reason */
    const [toGuest] = await mails(ref, 'email.booking_returned_by_team'), toShop = await mails(ref, 'email.shop_returned_by_team');
    assert.ok(toGuest && toShop.length >= 1);
    for (const lang of ['th', 'en']) {
      const a = render('email.booking_returned_by_team', { ...toGuest.payload, lang }, { siteUrl: 'https://example.test' });
      const b = render('email.shop_returned_by_team', { ...toShop[0].payload, lang }, { siteUrl: 'https://example.test' });
      assert.ok(!a.text.includes(reason) && b.text.includes(reason));
      assert.doesNotMatch(a.text + b.text, /undefined|null/);
    }
    assert.ok((await bells(ref, null)).some((n) => n.body === reason));
    const mine = (await call('/me/notifications', { token: traveller, shop: null })).json.items;
    assert.ok(mine.some((n) => n.link === `#/trips/${ref}` && /ทีมงานบันทึกว่าคืนรถ/.test(n.title)));
    assert.ok(!JSON.stringify((await call(`/bookings/${ref}`, { token: traveller, shop: null })).json).includes(reason));

    /* once: neither the shop nor the team again */
    const again = await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { bikes: [{ slot: 0, odometerKm: 8100, fuel: 4 }], depositReturned: 200000 } } });
    assert.deepEqual([again.status, again.json.error], [409, 'wrong_status']);
    assert.equal((await returnFor(ref)).json.error, 'wrong_status');

    /* reviewed, once */
    const review = () => call(`/bookings/${ref}/review`, { token: traveller, shop: null, method: 'POST', body: { score: 9 } });
    assert.equal((await review()).status, 201);
    assert.equal((await review()).json.error, 'already_reviewed');

    /* the same bike to the next traveller, one at a time still, and its odometer known from what was recorded */
    const list = (await call('/partner/bikes')).json.bikes.find((k) => k.id === bike.id);
    assert.deepEqual([list.outRef, list.ready, list.km], [null, true, 8000]);
    const next = await book(), third = await book();
    assert.equal((await handOver(next, bike.id, 8300)).status, 200);
    assert.equal((await handOver(third, bike.id, 8300)).json.error, 'bike_out');
    const back = await call(`/partner/bookings/${next}/return`, { method: 'POST', body: { handover: { bikes: [{ slot: 0, odometerKm: 8350, fuel: 4 }], depositReturned: 200000 } } });
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal((await call(`/partner/bookings/${next}/handover`)).json.teamReturn, null);
  });

  it('the shop and the team at the same moment: one of them records it', async () => {
    const ref = await riding(80);
    const both = await Promise.all([returnFor(ref), call(`/partner/bookings/${ref}/return`, { method: 'POST', body: {} })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const [n] = await worker`select count(*)::int as n from booking.booking_events e join booking.bookings b on b.id = e.booking_id where b.ref_no = ${ref} and e.kind = 'returned'`;
    assert.equal(n.n, 1);
  });

  it('another shop cannot read why the team stepped in', async () => {
    const seen = await sql.begin(async (tx) => {
      const [m] = await tx`select set_config('app.user_id', ${'00000000-0000-4000-8000-000000000000'}, true), set_config('app.shop_id', ${shopId}, true)`;
      assert.ok(m);
      return tx`select id from booking.team_returns`;
    });
    assert.equal(seen.length, 0);
  });
});
