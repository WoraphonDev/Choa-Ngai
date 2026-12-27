/* The shop's PMS from the server (server/pms/), end to end against the demo database and the pretend PMS in this
   process: connect, map, deliver a booking, an overbooking that runs past the shop's time (free cancel, moving to
   another shop), the shop settling one, a signed webhook, a cancel reaching the PMS. The demo shop is put back as it
   was at the end. Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays } from '../lib/pricing.js';
import { createPmsEngine } from '../pms/engine.js';
import { createMockPms } from '../../mock-pms/core.js';
import { sign, seal, open } from '../pms/secrets.js';
import { isPrivateIp, checkPmsUrl } from '../pms/guard.js';
import { publicLookup, safeFetch } from '../pms/safe-fetch.js';
import { createServer } from 'node:http';
import { pmsProblem } from '../routes/partner-pms.js';
import { paying } from './pay.js';

process.env.PMS_LINKS = 'on';   // closed for the launch (lib/switches.js): these tests are of the link itself

describe('PMS errors shown to the shop', () => {
  it('turns a PMS failure into a code, never its own message', () => {
    assert.equal(pmsProblem({ status: 401, message: 'bad key for tenant 42 at 10.0.0.5' }), 'pms_unauthorized');
    assert.equal(pmsProblem({ code: 'timeout' }), 'pms_timeout');
    assert.equal(pmsProblem({ code: 'network' }), 'pms_unreachable');
    assert.equal(pmsProblem({ code: 'private_address' }), 'private_address');
    assert.equal(pmsProblem(new Error('ECONNRESET at /srv/app/pms.js:12')), 'pms_failed');
    assert.equal(pmsProblem({ status: 500, code: 'internal_server_error', message: 'stack...' }), 'pms_failed');
  });
});

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('secrets and addresses', () => {
  it('seals a key so the database copy alone does not give it away', () => {
    const s = seal('my-api-key');
    assert.match(s, /^enc:v1:/);
    assert.ok(!s.includes('my-api-key'));
    assert.equal(open(s), 'my-api-key');
    assert.throws(() => open(s.slice(0, -4) + 'AAAA'));
  });
  it('refuses private and non-https PMS addresses', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isPrivateIp(ip), ip);
    assert.ok(!isPrivateIp('8.8.8.8'));
    const code = (u, o) => checkPmsUrl(u, { allowPrivate: false, ...o }).then(() => 'ok', (e) => e.code);
    assert.equal(await code('http://pms.example.com'), 'https_only');
    assert.equal(await code('https://169.254.169.254/latest'), 'private_address');
    assert.equal(await code('https://internal.example', { resolve: async () => [{ address: '10.0.0.5' }] }), 'private_address');
    assert.equal(await code('https://pms.example.com', { resolve: async () => [{ address: '93.184.216.34' }] }), 'ok');
    assert.equal(await code('https://user:pw@pms.example.com'), 'bad_url');
  });
  it('checks the address again when it connects, so a name that turns private later is refused (DNS rebinding)', async () => {
    /* the name was public when the shop saved it; now it answers 127.0.0.1 */
    const rebound = (host, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]);
    const err = await new Promise((r) => publicLookup(rebound)('pms.example.com', {}, (e) => r(e)));
    assert.equal(err?.code, 'private_address');
    const mixed = (host, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]);
    assert.equal((await new Promise((r) => publicLookup(mixed)('pms.example.com', {}, (e) => r(e))))?.code, 'private_address');
    const good = (host, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]);
    assert.equal(await new Promise((r) => publicLookup(good)('pms.example.com', {}, (e, a) => r(a))), '93.184.216.34');
    const f = safeFetch({ allowPrivate: false, resolve: rebound });
    await assert.rejects(f('https://pms.example.com/health'), (e) => e.code === 'private_address');
    await assert.rejects(f('https://169.254.169.254/latest'), (e) => e.code === 'private_address');
    await assert.rejects(f('http://pms.example.com/health'), (e) => e.code === 'https_only');
  });
  it('answers a PMS call as a standard Response and follows no redirect', async () => {
    const srv = createServer((req, res) => {
      if (req.url === '/move') { res.writeHead(302, { location: 'http://169.254.169.254/' }); return res.end(); }
      let b = ''; req.on('data', (x) => { b += x; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization, body: b })); });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const f = safeFetch({ allowPrivate: true });   // a developer's machine (PMS_ALLOW_PRIVATE=1)
      const r = await f(`${base}/x`, { method: 'POST', headers: { Authorization: 'Bearer k', 'content-type': 'application/json' }, body: '{"a":1}' });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { method: 'POST', auth: 'Bearer k', body: '{"a":1}' });
      const moved = await f(`${base}/move`);
      assert.equal(moved.status, 302);   // given back as it is, not followed
      await assert.rejects(safeFetch({ allowPrivate: false })(`${base}/x`), (e) => e.code === 'https_only' || e.code === 'private_address');
    } finally { srv.close(); }
  });
});

describe('PMS on the server', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, pms, mock, demo, nimman, saved;
  const offset = 60 + Math.floor(Math.random() * 40);   // 2–3 months ahead: inside every seeded shop's calendar, apart from api.test.js's days
  const from = addDays(todayTh(), offset), to = addDays(from, 2);
  const call = paying(async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });
  const guest = { firstName: 'Pms', lastName: 'Test', email: 'pms-test@example.com', phone: '+66800000001', countryCode: 'TH', licenceType: 'th' };
  const book = (model, qty = 1, dates = { from, to }) => call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', ...dates, lines: [{ model, plan: 'flex', qty }], guest } });
  const idOf = async (refNo) => (await worker`select id from booking.bookings where ref_no = ${refNo}`)[0].id;
  const made = [];

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 4 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 4 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    mock = createMockPms({ latency: false });
    pms = createPmsEngine({ worker, mock, log: { warn: () => {}, error: () => {} } });
    app = createApp({ sql, worker, pms, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    saved = {
      conn: (await worker`select * from pms.connections where shop_id = ${nimman}`)[0] ?? null,
      lines: await worker`select id, units, base_price_per_day, source, is_on_sale, archived_at from shop.fleet_lines where shop_id = ${nimman}`,
      knew: (await worker`select count(*)::int as n from pms.units u join pms.connections c on c.id = u.connection_id where c.shop_id = ${nimman}`)[0].n > 0,
    };
  });
  after(async () => {
    if (worker) {
      for (const refNo of made) {
        const [b] = await worker`select id, status from booking.bookings where ref_no = ${refNo}`;
        if (b?.status === 'confirmed') await call(`/bookings/${refNo}/cancel`, { token: demo, method: 'POST', body: {} });
      }
      await call('/partner/pms', { token: demo, shop: nimman, method: 'DELETE' });
      if (saved.conn) await worker`update pms.connections set ${worker({ kind: saved.conn.kind, baseUrl: saved.conn.baseUrl, apiKeyRef: saved.conn.apiKeyRef, status: saved.conn.status, archivedAt: saved.conn.archivedAt })} where id = ${saved.conn.id}`;
      for (const l of saved.lines) {
        await worker`update shop.fleet_lines set units = ${l.units}, base_price_per_day = ${l.basePricePerDay}, source = ${l.source}, is_on_sale = ${l.isOnSale}, archived_at = ${l.archivedAt} where id = ${l.id}`;
        await worker`update shop.inventory_days set units_total = ${l.units}, units_blocked = 0 where fleet_line_id = ${l.id} and day >= current_date`;
      }
      await worker`update shop.fleet_lines set archived_at = now() where shop_id = ${nimman} and not (id = any(${saved.lines.map((l) => l.id)}::uuid[]))`;
    }
    await pms?.stop(); await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('refuses an address the server must not call, before saving anything', async () => {
    const r = await call('/partner/pms/test', { token: demo, shop: nimman, method: 'POST', body: { kind: 'rest', baseUrl: 'https://169.254.169.254/v1', apiKey: 'abcd1234' } });
    assert.equal(r.status, 422);
    assert.equal(r.json.error, 'private_address');
  });

  it('connects the pretend PMS: units mapped to models by name, the key sealed and never sent back', async () => {
    const r = await call('/partner/pms', { token: demo, shop: nimman, method: 'PUT', body: { kind: 'mock', priceSource: 'chounngang', pullIntervalMinutes: 5 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.sync.units, 16);
    const g = await call('/partner/pms', { token: demo, shop: nimman });
    assert.equal(g.json.connection.status, 'connected');
    assert.match(g.json.connection.webhookSecret, /^whsec_/);
    assert.ok(!JSON.stringify(g.json).includes('demo-key'));
    const giorno = g.json.units.find((u) => u.externalId === 'U-701');
    assert.equal(giorno.mappingMode, 'ignore');   // not in the catalog: not sold, and the log says so
    assert.ok(saved.knew || g.json.logs.some((l) => l.level === 'warn' && l.message.includes('Giorno')));   // said when first seen
    assert.equal(g.json.units.find((u) => u.externalId === 'U-101').model, 'scoopy');
    const [c] = await worker`select api_key_ref, webhook_secret_ref from pms.connections where shop_id = ${nimman}`;
    assert.match(c.apiKeyRef, /^enc:v1:/);
    const [x] = await worker`select f.units, f.source from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${nimman} and m.code = 'scoopy'`;
    assert.deepEqual([x.units, x.source], [3, 'pms']);
  });

  it('a booking is confirmed at once, then delivered to the PMS by the worker', async () => {
    const r = await book('scoopy');
    assert.equal(r.status, 201, JSON.stringify(r.json));
    made.push(r.json.booking.refNo);
    assert.equal(r.json.booking.pmsStatus, 'pending');
    const id = await idOf(r.json.booking.refNo);
    const [q] = await worker`select event_type from sys.outbox where aggregate_id = ${id} and event_type like 'pms.%'`;
    assert.equal(q.eventType, 'pms.deliver');
    assert.equal(await pms.sender({ bookingId: id }, { type: 'pms.deliver' }), 'synced');
    const rs = await worker`select r.status, u.external_id from pms.reservations r join pms.units u on u.id = r.unit_id join booking.booking_items i on i.id = r.booking_item_id where i.booking_id = ${id}`;
    assert.equal(rs.length, 1);
    assert.equal(rs[0].status, 'sent');
    /* the unit is now closed in our copy on those days, but for our own booking: not counted twice */
    const [d] = await worker`select i.units_total, i.units_sold, i.units_blocked from shop.inventory_days i join shop.fleet_lines f on f.id = i.fleet_line_id
                             join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${nimman} and m.code = 'scoopy' and i.day = ${from}::date`;
    assert.equal(d.unitsBlocked, 0);
    assert.ok(d.unitsSold >= 1);
  });

  let late;
  it('the PMS has no bike: overbooking, with the shop given until a deadline; past it the traveller cancels free or moves', async () => {
    /* the counter rented both Click 160s on those days and the PMS did not tell us yet */
    for (const u of ['U-301', 'U-302']) await mock.handle({ method: 'POST', url: '/mock-pms/v1/reservations', authorization: 'Bearer demo-key', body: { unit_id: u, start: from, end: to, external_id: `walkin-${u}-${from}` } });
    const r = await book('click160');
    assert.equal(r.status, 201, JSON.stringify(r.json));
    late = r.json.booking.refNo; made.push(late);
    const id = await idOf(late);
    const out = await pms.deliver(id);
    assert.equal(out.status, 'conflict');
    assert.deepEqual(out.short, [{ model: 'Honda Click 160', qty: 1 }]);
    const hours = (new Date(out.deadline) - Date.now()) / 36e5;
    assert.ok(hours > 1.9 && hours <= 2.01, `deadline in ${hours} h`);
    const [mail] = await worker`select count(*)::int as n from sys.outbox where aggregate_id = ${id} and event_type = 'email.shop_overbooking'`;
    assert.ok(mail.n >= 1);
    const o = await call('/partner/overview', { token: demo, shop: nimman });
    assert.ok(o.json.overbookings.some((x) => x.refNo === late && x.overbookingDeadline));
    let t = (await call(`/bookings/${late}`, { token: demo })).json.booking;
    assert.equal(t.overbooking.late, false);
    assert.equal((await call(`/bookings/${late}/alternatives`, { token: demo })).status, 409);   // not yet: the shop still has time

    await worker`update booking.bookings set overbooking_deadline = now() - interval '1 minute' where id = ${id}`;
    assert.ok(await pms.escalate() >= 1);
    t = (await call(`/bookings/${late}`, { token: demo })).json.booking;
    assert.equal(t.overbooking.late, true);
    assert.equal(t.cancelFeeNow, 0);
    const [m2] = await worker`select count(*)::int as n from sys.outbox where aggregate_id = ${id} and event_type = 'email.booking_overbooked'`;
    assert.equal(m2.n, 1);
    const alt = await call(`/bookings/${late}/alternatives`, { token: demo });
    assert.equal(alt.status, 200);
    assert.ok(alt.json.shops.length > 0, 'other shops in the city with bikes free');
    assert.ok(alt.json.shops.every((s) => s.slug !== 'nimman-wheels'));
    const to2 = alt.json.shops[0], line = to2.lines[0];
    /* a move takes the bikes the booking had (one), not more (FIX-20) */
    const more = await call(`/bookings/${late}/move`, { token: demo, method: 'POST', body: { shop: to2.slug, lines: [{ model: line.model, plan: line.plans[0].code, qty: 3 }] } });
    assert.deepEqual([more.status, more.json.error, more.json.bikes], [422, 'too_many_bikes', 1]);
    const mv = await call(`/bookings/${late}/move`, { token: demo, method: 'POST', body: { shop: to2.slug, lines: [{ model: line.model, plan: line.plans[0].code, qty: 1 }] } });
    assert.equal(mv.status, 201, JSON.stringify(mv.json));
    made.push(mv.json.booking.refNo);
    assert.match(mv.json.booking.pin, /^\d{4}$/);
    const [old] = await worker`select status, cancel_fee, moved_to_booking_id from booking.bookings where id = ${id}`;
    assert.deepEqual([old.status, Number(old.cancelFee), !!old.movedToBookingId], ['cancelled', 0, true]);
  });

  it('the shop settles an overbooking itself: a bike found outside the PMS', async () => {
    for (const u of ['U-501', 'U-502']) await mock.handle({ method: 'POST', url: '/mock-pms/v1/reservations', authorization: 'Bearer demo-key', body: { unit_id: u, start: from, end: to, external_id: `walkin-${u}-${from}` } });
    const r = await book('adv160');
    made.push(r.json.booking.refNo);
    assert.equal((await pms.deliver(await idOf(r.json.booking.refNo))).status, 'conflict');
    const s = await call(`/partner/bookings/${r.json.booking.refNo}/overbooking`, { token: demo, shop: nimman, method: 'POST', body: { how: 'replaced' } });
    assert.equal(s.status, 200, JSON.stringify(s.json));
    assert.equal(s.json.booking.pmsStatus, 'resolved');
    assert.equal(s.json.booking.status, 'confirmed');
  });

  it('a webhook is taken only with the right signature, and only once', async () => {
    const [c] = await worker`select id, webhook_secret_ref from pms.connections where shop_id = ${nimman}`;
    const event = { id: `evt_hook_${Date.now()}`, type: 'availability.updated', created_at: new Date().toISOString(), data: { unit_id: 'U-102', blocked: [addDays(from, 10)], reason: 'walk-in' } };
    const raw = JSON.stringify(event);
    const now = Math.floor(Date.now() / 1000);
    const post = (sig, ts = now) => app.request(`/api/webhooks/pms/${c.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chounngang-signature': sig, 'x-chounngang-timestamp': String(ts) }, body: raw });
    assert.equal((await post('00'.repeat(32))).status, 401);
    /* the time is signed: an old request sent again is refused, and so is a new time on an old signature (QA L13) */
    const old = now - 600;
    assert.equal((await post(sign(open(c.webhookSecretRef), raw, old), old)).status, 401);
    assert.equal((await post(sign(open(c.webhookSecretRef), raw, old), now)).status, 401);
    const good = sign(open(c.webhookSecretRef), raw, now);
    const a = await post(good);
    assert.equal(a.status, 200);
    assert.equal((await a.json()).duplicate, false);
    assert.equal((await (await post(good)).json()).duplicate, true);
    const [d] = await worker`select i.units_blocked from shop.inventory_days i join shop.fleet_lines f on f.id = i.fleet_line_id
                             join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${nimman} and m.code = 'scoopy' and i.day = ${addDays(from, 10)}::date`;
    assert.equal(d.unitsBlocked, 1);
    /* a bike rented at the counter (0160) has a count of its own: the PMS writing its blocked days again, twice over, leaves it alone */
    const counter = await call('/partner/walk-ins', { token: demo, shop: nimman, method: 'POST', body: { model: 'scoopy', quantity: 1, from: addDays(from, 10), to: addDays(from, 11) } });
    assert.equal(counter.status, 201, JSON.stringify(counter.json));
    const both = async () => (await worker`select i.units_blocked, i.units_walkin, i.units_total - i.units_sold - shop.units_free(i) as off from shop.inventory_days i join shop.fleet_lines f on f.id = i.fleet_line_id
      join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${nimman} and m.code = 'scoopy' and i.day = ${addDays(from, 10)}::date`)[0];
    for (let n = 0; n < 2; n += 1) { await pms.refresh(nimman); assert.deepEqual({ ...(await both()) }, { unitsBlocked: 1, unitsWalkin: 1, off: 2 }); }
    assert.equal((await call(`/partner/walk-ins/${counter.json.walkIn.id}/cancel`, { token: demo, shop: nimman, method: 'POST', body: {} })).status, 200);
    assert.deepEqual({ ...(await both()) }, { unitsBlocked: 1, unitsWalkin: 0, off: 1 });
    /* each answer means what it says (QA-04, QA-05, QA-06) */
    const send = (obj) => { const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
      return app.request(`/api/webhooks/pms/${c.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chounngang-signature': sign(open(c.webhookSecretRef), body, now), 'x-chounngang-timestamp': String(now) }, body }); };
    const unknown = await send({ id: `evt_other_${Date.now()}`, type: 'invoice.paid', data: {} });
    assert.deepEqual(await unknown.json(), { ok: true, duplicate: false, ignored: true });
    const broken = await send({ id: `evt_bad_${Date.now()}`, type: 'unit.updated', data: { unit: { id: 'U-102' } } });
    assert.equal(broken.status, 422);
    assert.equal((await broken.json()).error, 'invalid_event');
    const [kept] = await worker`select count(*)::int as n from pms.inbound_events where connection_id = ${c.id} and external_event_id like 'evt_bad_%'`;
    assert.equal(kept.n, 0);
    assert.equal((await send({ type: 'availability.updated' })).status, 422);   // no id
    const huge = await send({ id: 'evt_big', type: 'availability.updated', data: { unit_id: 'U-102', reason: 'x'.repeat(300 * 1024) } });
    assert.equal(huge.status, 413);
  });

  /* an event apply() cannot use: a blocked day that is not a date (Feb 30, inside the year kept in step) makes the insert throw */
  const badDay = (() => { const t = todayTh(), y = Number(t.slice(0, 4)); return `${y}-02-30` >= t ? `${y}-02-30` : `${y + 1}-02-30`; })();
  const stored = async (connId, eventId) => (await worker`select attempts, error, processed_at, retry_at, payload from pms.inbound_events
                                                          where connection_id = ${connId} and external_event_id = ${eventId}`)[0];

  it('an event that fails is tried again on a later tick, once its wait is over, and applied', async () => {
    const conn = await pms.connOf(worker, nimman);
    const event = { id: `evt_retry_once_${Date.now()}`, type: 'availability.updated', data: { unit_id: 'U-103', blocked: [badDay] } };
    assert.equal(await pms.receive(conn, event), 'new');
    let row = await stored(conn.id, event.id);
    assert.deepEqual([row.attempts, row.processedAt], [1, null]);
    assert.ok(row.error);
    assert.ok(row.retryAt > new Date(), 'waits before the next try');
    await pms.tick();
    assert.equal((await stored(conn.id, event.id)).attempts, 1, 'not tried before its wait is over');

    /* what broke it is gone, and the wait is over: the next tick applies it */
    const day = addDays(from, 12);
    await worker`update pms.inbound_events set payload = ${worker.json({ ...event, data: { ...event.data, blocked: [day] } })}, retry_at = now()
                 where connection_id = ${conn.id} and external_event_id = ${event.id}`;
    await pms.tick();
    row = await stored(conn.id, event.id);
    assert.ok(row.processedAt, 'applied');
    assert.deepEqual([row.attempts, row.error, row.retryAt], [2, null, null]);
    const [k] = await worker`select count(*)::int as n from pms.unit_blocks k join pms.units u on u.id = k.unit_id
                             where u.connection_id = ${conn.id} and u.external_id = 'U-103' and k.day = ${day}::date`;
    assert.equal(k.n, 1);
  });

  it('an event that keeps failing stops after 5 tries, and the shop sees a warning in the sync log', async () => {
    const conn = await pms.connOf(worker, nimman);
    const event = { id: `evt_retry_never_${Date.now()}`, type: 'availability.updated', data: { unit_id: 'U-103', blocked: [badDay] } };
    await pms.receive(conn, event);
    for (let n = 2; n <= 5; n++) {
      await worker`update pms.inbound_events set retry_at = now() where connection_id = ${conn.id} and external_event_id = ${event.id}`;
      await pms.tick();
      assert.equal((await stored(conn.id, event.id)).attempts, n);
    }
    const row = await stored(conn.id, event.id);
    assert.deepEqual([row.processedAt, row.retryAt], [null, null], 'given up: not applied, not tried again');
    assert.ok(row.error);
    await pms.tick();
    assert.equal((await stored(conn.id, event.id)).attempts, 5);
    const logs = await worker`select level, message, meta from pms.sync_logs where connection_id = ${conn.id} and meta->>'event' = ${event.id}`;
    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'warn');
    assert.equal(logs[0].meta.attempts, 5);
    assert.match(logs[0].message, /ลอง 5 ครั้ง/);
    assert.ok(!logs[0].message.includes(row.error), 'the technical error is not shown to the shop');
    assert.equal(logs[0].meta.error, row.error);   // it is kept in the row's meta
    const g = await call('/partner/pms', { token: demo, shop: nimman });   // บันทึกการซิงก์ on the PMS page
    assert.ok(g.json.logs.some((l) => l.level === 'warn' && l.message === logs[0].message));
  });

  it('a cancel reaches the PMS; a cancel in the PMS cancels the booking, with no fee', async () => {
    const first = made[0];
    const id = await idOf(first);
    const cx = await call(`/bookings/${first}/cancel`, { token: demo, method: 'POST', body: {} });
    assert.equal(cx.status, 200);
    assert.equal(await pms.sender({ bookingId: id }, { type: 'pms.cancel' }), null);
    const [r] = await worker`select r.status, r.external_id from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id where i.booking_id = ${id}`;
    assert.equal(r.status, 'cancelled');
    assert.equal((await mock.handle({ method: 'GET', url: '/mock-pms/v1/events', authorization: 'Bearer demo-key' })).status, 200);

    const b = await book('pcx160');
    made.push(b.json.booking.refNo);
    const bid = await idOf(b.json.booking.refNo);
    await pms.deliver(bid);
    const sim = await call('/partner/pms/simulate', { token: demo, shop: nimman, method: 'POST', body: { kind: 'cancel' } });
    assert.equal(sim.status, 200, JSON.stringify(sim.json));
    const [after] = await worker`select status, cancelled_by, cancel_fee from booking.bookings where id = ${bid}`;
    assert.deepEqual([after.status, after.cancelledBy, Number(after.cancelFee)], ['cancelled', 'shop', 0]);
  });

  it('a PMS number given out again: its cancel reaches the newest booking with it, not an old record', async () => {
    const b = await book('pcx160');
    made.push(b.json.booking.refNo);
    const bid = await idOf(b.json.booking.refNo);
    await pms.deliver(bid);
    const [mine] = await worker`select r.id, r.external_id from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id where i.booking_id = ${bid}`;
    /* an older record still marked sent with the same number, as after the PMS was reset (its booking was cancelled here) */
    const [old] = await worker`select r.id from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id where i.booking_id = ${await idOf(made[0])}`;
    await worker`update pms.reservations set external_id = ${mine.externalId}, status = 'sent', cancelled_at = null, created_at = now() - interval '1 day' where id = ${old.id}`;
    const sim = await call('/partner/pms/simulate', { token: demo, shop: nimman, method: 'POST', body: { kind: 'cancel' } });
    assert.equal(sim.status, 200, JSON.stringify(sim.json));
    const [after] = await worker`select status, cancelled_by from booking.bookings where id = ${bid}`;
    assert.deepEqual([after.status, after.cancelledBy], ['cancelled', 'shop']);
    const [stale] = await worker`select status from pms.reservations where id = ${old.id}`;
    assert.equal(stale.status, 'sent', 'the old record is left alone');
    await worker`update pms.reservations set status = 'cancelled', cancelled_at = now() where id = ${old.id}`;
  });
});
