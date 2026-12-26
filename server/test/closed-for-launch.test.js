/* What is built but closed for the launch (lib/switches.js; KickRent 3.9, 3.11): only the flexible plan is sold, whatever a
   shop turned on before and whether money is taken online or not; bookings already on the others keep their terms and
   may still move. No shop links a PMS and nothing goes to one or comes from one, for shops linked before too. Then
   deploy/launch-pms.sh, which ends the old links: rehearsed, done, done again, undone. Each test opens a switch only to
   make what was there before. Skipped without the three DATABASE_ addresses; the command only on this machine. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMockPms } from '../../mock-pms/core.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { topUpCalendar } from '../lib/calendar.js';
import { plansClosed, plansOpen, pmsOpen } from '../lib/switches.js';
import { createOutbox } from '../outbox.js';
import { createPmsEngine } from '../pms/engine.js';
import { open, sign } from '../pms/secrets.js';
import { paying } from './pay.js';

describe('the switches', () => {
  it('are off unless set, each by its own name; taking money online opens no plan', () => {
    const online = { PAYMENTS: 'on', BOOKING_ONLINE: 'on', STRIPE_BOOKING_MODE: 'live' };
    for (const env of [{}, online, { SELL_PLANS: '' }, { SELL_PLANS: 'gold' }, { PMS_LINKS: '1' }]) {
      assert.deepEqual([plansOpen(env), plansClosed(env), pmsOpen(env)], [['flex'], ['full', 'nonref'], false]);
    }
    assert.deepEqual(plansOpen({ SELL_PLANS: 'nonref, full' }), ['flex', 'full', 'nonref']);
    assert.equal(pmsOpen({ PMS_LINKS: 'on' }), true);
  });
});

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const here = ok && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname);
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('closed for the launch', { skip: !here && 'set the three DATABASE_ addresses, on this machine' }, () => {
  let sql, worker, owner, url, auth, app, pms, mock, demo, nimman, sent, kept;
  const call = paying(async (path, { token = demo, shop, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  });
  const mine = (path, init) => call(`/partner${path}`, { shop: nimman, ...init });
  const guest = { firstName: 'Closed', lastName: 'Test', email: 'demo@example.com', phone: '+66812345678', countryCode: 'TH', licenceType: 'th' };
  const want = (at, model, plan, extra = {}) => ({ shop: 'nimman-wheels', from: day(at), to: day(at + 2), pick: '10:00', drop: '10:00', lines: [{ model, plan, qty: 1 }], ...extra });
  const book = (at, model = 'scoopy', plan = 'flex') => call('/bookings', { method: 'POST', body: { ...want(at, model, plan), guest } });
  const opened = async (env, fn) => { Object.assign(process.env, env); try { return await fn(); } finally { for (const k of Object.keys(env)) delete process.env[k]; } };
  const left = async (at, model = 'scoopy') => (await call(`/shops/nimman-wheels?from=${day(at)}&to=${day(at + 2)}`)).json.lines.find((l) => l.model === model).left;

  before(async () => {
    delete process.env.SELL_PLANS; delete process.env.PMS_LINKS;
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 5 });
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = ''; url = u.href;
    owner = connect(url, { max: 1 });
    await owner`select set_config('timezone', 'Asia/Bangkok', false)`;
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    mock = createMockPms({ latency: false });
    sent = [];
    const watched = { ...mock, handle: (req) => { sent.push(req); return mock.handle(req); } };
    pms = createPmsEngine({ worker, mock: watched, log: { warn: () => {}, error: () => {} } });
    app = createApp({ sql, worker, pms, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { token: null, method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    kept = await owner`select id, units, base_price_per_day, source, is_on_sale, archived_at from shop.fleet_lines where shop_id = ${nimman}`;
  });
  after(async () => {
    /* the shop's own bikes again, for the test files after this one */
    if (kept) {
      await owner`update pms.connections set status = 'disconnected', archived_at = coalesce(archived_at, now()) where shop_id = ${nimman}`;
      await owner`update shop.fleet_lines set source = 'manual', archived_at = now() where shop_id = ${nimman} and not (id = any(${kept.map((l) => l.id)}::uuid[]))`;
      for (const l of kept) {
        await owner`update shop.fleet_lines set units = ${l.units}, base_price_per_day = ${l.basePricePerDay}, source = ${l.source}, is_on_sale = ${l.isOnSale}, archived_at = ${l.archivedAt} where id = ${l.id}`;
        await owner`update shop.inventory_days set units_total = ${l.units}, units_blocked = 0 where fleet_line_id = ${l.id} and day >= current_date`;
      }
    }
    await pms?.stop(); await Promise.all([sql?.end(), worker?.end(), owner?.end()]); await auth?.close();
  });

  /* ---------- plans ---------- */
  const ONLINE = { PAYMENTS: 'on', BOOKING_ONLINE: 'on', STRIPE_BOOKING_MODE: 'test', STRIPE_BOOKING_CHECKOUT_KEY: 'sk_test_fixture', STRIPE_BOOKING_SHOPS: JSON.stringify({ 'nimman-wheels': 'acct_test1' }) };
  const codesOf = async (at = 40) => {
    const q = `from=${day(at)}&to=${day(at + 2)}`, shops = [(await call('/shops')).json.shops, (await call(`/search?${q}&all=1`)).json.results].flat();
    const lines = [...shops.flatMap((s) => [...(s.lines || []), ...(s.offers || [])]), ...(await call(`/shops/nimman-wheels?${q}`)).json.lines, ...(await call('/shops/nimman-wheels')).json.lines];
    return new Set([...lines.flatMap((l) => l.plans.map((p) => p.code)), ...shops.filter((s) => s.cheapest).map((s) => s.cheapest.code)]);
  };

  it('SRV-3.9-02, 06 · a shop that sold all three shows one, also while money is taken online', async () => {
    const [{ n }] = await worker`select count(*)::int as n from shop.rate_plans where shop_id = ${nimman} and is_active and code in ('full', 'nonref')`;
    assert.equal(n, 2, 'the seed shop has both on');
    assert.deepEqual([...await opened({ ...ONLINE, SELL_PLANS: 'full,nonref' }, () => codesOf())].sort(), ['flex', 'full', 'nonref']);   // what it was: the test sees them when they are there
    assert.deepEqual([...await codesOf()], ['flex']);
    assert.deepEqual([...await opened(ONLINE, () => codesOf())], ['flex']);
    assert.deepEqual((await call('/config')).json, { payments: false });   // and nothing tells the pages of them
  });

  it('SRV-3.9-01, 06 · none is quoted or booked by asking the server, nor a name that is not a plan; the bikes stay free', async () => {
    const free = await left(44);
    for (const env of [{}, ONLINE]) await opened(env, async () => {
      for (const plan of ['full', 'nonref', 'gold']) {
        assert.deepEqual([(await call('/bookings/quote', { method: 'POST', body: want(44, 'scoopy', plan) })).json.error, (await book(44, 'scoopy', plan)).json.error], ['unknown_plan', 'unknown_plan'], plan);
        const now = await call('/bookings', { method: 'POST', body: { ...want(44, 'scoopy', plan), guest, paymentMode: 'pay_now' } });
        assert.ok(now.status === 422 && ['unknown_plan', 'payments_not_ready'].includes(now.json.error), now.text);
      }
    });
    assert.equal(await left(44), free);
  });

  it('a package of a bike and a trip is sold on the flexible plan only', async () => {
    const pkg = (await call('/packages?city=cnx')).json.packages.find((p) => p.id === 'adv160-mon-jam');
    let at = 60; while (new Date(`${day(at)}T00:00:00Z`).getUTCDay() !== 6) at++;
    const body = (plan) => ({ ...want(at, 'adv160', plan), package: { id: pkg.uuid, departureId: pkg.trip.departures[0].id, day: day(at), adults: 1 } });
    assert.equal((await call('/bookings/quote', { method: 'POST', body: body('flex') })).status, 200);
    for (const plan of ['full', 'nonref']) assert.equal((await call('/bookings/quote', { method: 'POST', body: body(plan) })).json.error, 'unknown_plan');
  });

  it('SRV-3.9-04 · the shop cannot turn one on, and what it had stays on record', async () => {
    const cur = (await mine('/rules')).json, { rowVersion, ...rules } = cur.rules;
    assert.deepEqual([cur.plans, cur.openPlans], [{ flex: true, full: false, nonref: false, nonrefPct: 10 }, ['flex']]);
    const rows = () => worker`select code, is_active, discount_pct from shop.rate_plans where shop_id = ${nimman} order by code`;
    const had = await rows(), save = (plans) => mine('/rules', { method: 'PUT', body: { ...rules, rowVersion, plans: { full: false, nonref: false, nonrefPct: 30, ...plans } } });
    for (const plans of [{ full: true }, { nonref: true }]) assert.deepEqual([(await save(plans)).json.error, await rows()], ['plan_closed', had]);
    assert.equal((await save({})).status, 200);   // the page's own save: the rules only
    assert.deepEqual(await rows(), had);
    assert.deepEqual([...await codesOf()], ['flex']);
  });

  it('SRV-3.9-03, 05 · a booking made on the insured plan reads, moves and cancels as before', async () => {
    const made = await opened({ SELL_PLANS: 'full' }, () => book(48, 'click125', 'full')), b = made.json.booking;
    assert.equal(made.status, 201, made.text);
    const now = (await call(`/bookings/${b.refNo}`)).json.booking, shops = (await mine(`/bookings/${b.refNo}`)).json.booking;
    for (const x of [now, shops]) assert.deepEqual([x.items[0].ratePlanCode, x.items[0].planName, x.items[0].insurancePerDay, x.totalAmount], ['full', b.items[0].planName, 8000, b.totalAmount]);
    const q = { from: day(52), to: day(55), pick: '10:00', drop: '10:00' };
    assert.equal((await call(`/bookings/${b.refNo}/change-dates?${new URLSearchParams(q)}`)).json.totalAmount, 3 * 33000);   // ฿250 + ฿80 of insurance a day
    const moved = (await call(`/bookings/${b.refNo}/change-dates`, { method: 'POST', body: { ...q, plan: 'nonref', lines: [{ model: 'click125', plan: 'nonref', qty: 1 }] } })).json.booking;
    assert.deepEqual([moved.items[0].ratePlanCode, moved.totalAmount, moved.items[0].insurancePerDay], ['full', 99000, 8000]);   // another plan sent along changes nothing
    const flex = (await book(48)).json.booking;
    assert.equal((await call(`/bookings/${flex.refNo}/change-dates`, { method: 'POST', body: { ...q, plan: 'full' } })).json.booking.items[0].ratePlanCode, 'flex');
    for (const ref of [b.refNo, flex.refNo]) assert.equal((await call(`/bookings/${ref}/cancel`, { method: 'POST', body: {} })).json.booking.cancelFee, 0);
  });

  it('SRV-3.9-05 · a booking made on the non-refundable plan keeps its terms: no new dates, and the whole price to cancel', async () => {
    const b = (await book(56)).json.booking;
    await owner`update booking.booking_items i set rate_plan_id = p.id, rate_plan_code = 'nonref', free_cancel_hours = null, late_cancel_fee_days = 1
      from shop.rate_plans p where i.booking_id = ${b.id} and p.shop_id = ${nimman} and p.code = 'nonref'`;   // as one booked before; none can be made now
    await owner`update booking.bookings set free_cancel_until = null where id = ${b.id}`;
    const now = (await call(`/bookings/${b.refNo}`)).json.booking;
    assert.deepEqual([now.items[0].ratePlanCode, now.totalAmount, now.cancelFeeNow], ['nonref', b.totalAmount, b.totalAmount]);
    const move = await call(`/bookings/${b.refNo}/change-dates?from=${day(58)}&to=${day(60)}`);
    assert.deepEqual([move.status, move.json.reason], [409, 'non_refundable']);
    /* it costs them money, so it goes through only with the terms they saw (spec 3.3, 0093) */
    const said = await call(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: {} });
    assert.deepEqual([said.status, said.json.error, said.json.terms.fee], [409, 'terms_changed', b.totalAmount]);
    const { refund, fee } = said.json.terms;
    assert.equal((await call(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: { expected: { refund, fee } } })).json.booking.cancelFee, b.totalAmount);
  });

  it('an overbooked booking moves to another shop on the flexible plan only', async () => {
    const b = (await book(62)).json.booking;
    await worker`update booking.bookings set pms_status = 'conflict', overbooked_at = now() - interval '1 day', overbooking_deadline = now() - interval '1 hour', overbooking_escalated_at = now() where id = ${b.id}`;
    const { shops } = (await call(`/bookings/${b.refNo}/alternatives`)).json;
    assert.deepEqual([...new Set(shops.flatMap((s) => s.lines.flatMap((l) => l.plans.map((p) => p.code))))], ['flex']);
    const to = (plan) => call(`/bookings/${b.refNo}/move`, { method: 'POST', body: { shop: shops[0].slug, lines: [{ model: shops[0].lines[0].model, plan, qty: 1 }] } });
    assert.deepEqual([(await to('full')).json.error, (await to('nonref')).json.error], ['unknown_plan', 'unknown_plan']);
    const moved = await to('flex');
    assert.equal(moved.status, 201, moved.text);
    await call(`/bookings/${moved.json.booking.refNo}/cancel`, { method: 'POST', body: {} });
  });

  it('a shop with nothing but closed plans is listed as sold out, and breaks no search', async () => {
    const [s] = await worker`select id, slug from shop.shops where slug <> 'nimman-wheels' and status = 'active' order by slug limit 1`;
    await owner`update shop.rate_plans set is_active = false where shop_id = ${s.id} and code = 'flex'`;
    try {
      const r = await call(`/search?from=${day(40)}&to=${day(42)}&sort=price&all=1`), found = r.json.results.find((x) => x.slug === s.slug);
      assert.deepEqual([r.status, found.soldOut, found.cheapest, found.lines.every((l) => !l.available && !l.left && !l.plans.length)], [200, true, null, true]);
      for (const p of ['/shops', `/shops/${s.slug}`, `/shops/${s.slug}?from=${day(40)}&to=${day(42)}`]) assert.equal((await call(p)).status, 200, p);
    } finally { await owner`update shop.rate_plans set is_active = true where shop_id = ${s.id} and code = 'flex'`; }
  });

  /* ---------- PMS ---------- */
  const lines = () => worker`select f.id, m.code, f.source, f.units, f.base_price_per_day as price from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${nimman} and f.archived_at is null order by m.code`;
  const stock = () => owner`select fleet_line_id, day::text, units_total, units_sold, units_blocked, stop_sell from shop.inventory_days where shop_id = ${nimman} and day >= current_date order by 1, 2`;
  const link = () => worker`select * from pms.connections where shop_id = ${nimman}`.then(([x]) => x);
  let early, waiting;   // bookings made while the link was open: delivered, and still to be delivered

  it('SRV-3.11-01 · a shop that never linked one cannot: no page, test, link, sync, mapping or simulation, and nothing is kept', async () => {
    const had = await link();
    for (const [path, method, body] of [['/pms', 'GET'], ['/pms/test', 'POST', { kind: 'mock' }], ['/pms', 'PUT', { kind: 'mock' }], ['/pms', 'PUT', { kind: 'rest', baseUrl: 'https://pms.example.com/v1', apiKey: 'k'.repeat(20) }],
      ['/pms', 'DELETE'], ['/pms/sync', 'POST'], ['/pms/units/00000000-0000-4000-8000-000000000000', 'PUT', { mode: 'ignore' }], ['/pms/simulate', 'POST', { kind: 'walkin' }]]) {
      const r = await mine(path, { method, body });
      assert.deepEqual([r.status, r.json], [409, { error: 'pms_closed' }], `${method} ${path}`);
    }
    assert.deepEqual((await mine(`/pms/calendar?from=${day(0)}&to=${day(20)}`)).json, { units: [], reservations: [] });   // the calendar page falls back to the shop's own bikes
    assert.deepEqual([await link(), sent.length], [had, 0]);
  });

  it('a shop linked before: its bikes come from the PMS, with days it closed, one booking delivered and one waiting', async () => {
    await opened({ PMS_LINKS: 'on' }, async () => {
      const r = await mine('/pms', { method: 'PUT', body: { kind: 'mock', priceSource: 'chounngang', pullIntervalMinutes: 5 } });
      assert.equal(r.status, 200, r.text);
      early = (await book(70)).json.booking; waiting = (await book(74)).json.booking;
      assert.deepEqual([early.pmsStatus, waiting.pmsStatus], ['pending', 'pending']);
      assert.equal((await pms.deliver(early.id)).status, 'synced');
      await pms.receive(await link(), { id: `evt_${Date.now()}`, type: 'availability.updated', data: { unit_id: 'U-102', blocked: [day(90), day(91)] } });
    });
    assert.ok(sent.length > 10, 'the test sees the calls when there are any');
    assert.ok((await lines()).some((l) => l.source === 'pms'));
    assert.ok((await stock()).some((d) => d.unitsBlocked > 0));
  });

  it('SRV-3.11-02 · nothing goes to it any more: booked, moved, cancelled or a new price, and what was waiting ends', async () => {
    sent.length = 0;
    const queued = async () => (await worker`select count(*)::int as n from sys.outbox where event_type like 'pms.%'`)[0].n, n = await queued();
    const b = (await book(78)).json.booking;
    assert.equal(b.pmsStatus, 'not_required');
    assert.equal((await call(`/bookings/${early.refNo}/change-dates`, { method: 'POST', body: { from: day(80), to: day(82), pick: '10:00', drop: '10:00' } })).status, 200);
    for (const ref of [b.refNo, early.refNo]) assert.equal((await call(`/bookings/${ref}/cancel`, { method: 'POST', body: {} })).status, 200);
    const [scoopy] = (await mine('/fleet')).json.lines.filter((l) => l.model === 'scoopy');
    assert.equal((await mine('/fleet/scoopy', { method: 'PATCH', body: { basePricePerDay: scoopy.basePricePerDay + 1000 } })).status, 200);
    assert.equal((await mine('/fleet/scoopy', { method: 'PATCH', body: { basePricePerDay: scoopy.basePricePerDay } })).status, 200);
    assert.equal(await queued(), n, 'nothing queued');
    /* the booking left waiting: its work ends at the next look, not tried again and again */
    await worker`update sys.outbox set next_attempt_at = now() where event_type like 'pms.%' and published_at is null`;
    const outbox = createOutbox({ worker, senders: { 'pms.': pms.sender }, log: {} });
    while ((await outbox.once()).length);
    const open_ = await worker`select id from sys.outbox where event_type like 'pms.%' and published_at is null and attempts < 8`;
    assert.equal(open_.length, 0);
    assert.equal((await call(`/bookings/${waiting.refNo}`)).json.booking.pmsStatus, 'not_required');
    await worker`update pms.connections set last_pull_at = null, last_sync_at = null where shop_id = ${nimman}`;
    await pms.tick();
    assert.equal(await pms.pull(nimman), 0);
    await assert.rejects(pms.sync(nimman), { code: 'not_connected' });
    assert.deepEqual(sent, [], 'not one call to the PMS');
  });

  it('SRV-3.11-03 · its webhook is not there any more, even with the right signature', async () => {
    const c = await link(), had = await stock(), now = Math.floor(Date.now() / 1000);
    const raw = JSON.stringify({ id: `evt_late_${Date.now()}`, type: 'availability.updated', data: { unit_id: 'U-102', blocked: [day(100)] } });
    const r = await app.request(`/api/webhooks/pms/${c.id}`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-chounngang-signature': sign(open(c.webhookSecretRef), raw, now), 'x-chounngang-timestamp': String(now) } });
    assert.equal(r.status, 404);
    assert.deepEqual(await stock(), had);
  });

  it('an overbooking still open runs out, and is settled, as before', async () => {
    const b = (await book(84)).json.booking;
    await worker`update booking.bookings set pms_status = 'conflict', overbooked_at = now(), overbooking_deadline = now() - interval '1 minute' where id = ${b.id}`;
    await pms.tick();
    assert.equal((await call(`/bookings/${b.refNo}`)).json.booking.overbooking.late, true);
    assert.equal((await mine(`/bookings/${b.refNo}/overbooking`, { method: 'POST', body: { how: 'replaced' } })).json.booking.pmsStatus, 'resolved');
    await call(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: {} });
  });

  it('until the command is run, bikes that came from it are the shop\'s to run already, and their calendar still grows', async () => {
    const f = (await mine('/fleet')).json.lines;
    assert.ok(f.every((l) => l.source === 'manual' && !l.priceFromPms));
    const [l] = (await lines()).filter((x) => x.source === 'pms');
    assert.equal((await mine(`/fleet/${l.code}`, { method: 'PATCH', body: { units: l.units + 1 } })).status, 200);
    assert.equal((await mine(`/fleet/${l.code}`, { method: 'PATCH', body: { units: l.units } })).status, 200);
    await owner`delete from shop.inventory_days where fleet_line_id = ${l.id} and day = current_date + 400`;
    await worker.begin((tx) => topUpCalendar(tx));
    assert.equal((await owner`select 1 from shop.inventory_days where fleet_line_id = ${l.id} and day = current_date + 400`).length, 1);
  });

  /* ---------- deploy/launch-pms.sh ---------- */
  const SCRIPT = fileURLToPath(new URL('../../deploy/launch-pms.sh', import.meta.url));
  const run = (...args) => {
    const r = spawnSync('sh', [SCRIPT, ...args], { env: { ...process.env, DATABASE_OWNER_URL: url }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  /* everything it may touch, and every booking (without the columns any update moves) */
  const state = async () => ({
    links: await owner`select id, shop_id, kind, base_url, api_key_ref, webhook_secret_ref, status, archived_at from pms.connections order by id`,
    lines: await owner`select id, units, base_price_per_day, source, is_on_sale from shop.fleet_lines order by id`,
    stock: (await owner`select md5(string_agg(format('%s %s %s %s %s %s', fleet_line_id, day, units_total, units_sold, units_blocked, stop_sell), ',' order by fleet_line_id, day)) as sum from shop.inventory_days where day >= current_date`)[0].sum,
    bookings: (await owner`select md5(string_agg((to_jsonb(b) - 'updated_at' - 'updated_by' - 'row_version')::text, ',' order by id)) as sum from booking.bookings b`)[0].sum,
    outbox: await owner`select id, attempts, last_error, published_at from sys.outbox where event_type like 'pms.%' order by id`,
  });
  const audits = async () => (await owner`select count(*)::int as n from sys.audit_log`)[0].n;
  let was;

  it('launch-pms.sh rehearses by default: names the bikes that change hands, keeps nothing', async () => {
    /* one booking and its work still waiting, as when the switch closes in the middle */
    await opened({ PMS_LINKS: 'on' }, async () => { waiting = (await book(86)).json.booking; });
    was = await state();
    const n = await audits(), out = run();
    for (const words of [/นิมมาน วีลส์ \(PMS จำลอง\)\s*\|\s*เชื่อมต่อ\s*\|\s*ตัด \(เก็บกุญแจไว้\)/, /รถที่เปลี่ยนมือ\s*\|\s*นิมมาน วีลส์ · Honda Scoopy.* 3 คัน\s*\|\s*จำนวนจาก PMS\s*\|\s*ร้านดูแลเอง/, /คัน-วัน\s*\|\s*ยังปิดอยู่/,
      new RegExp(waiting.refNo), /1 งาน\s*\|\s*รอส่ง\s*\|\s*เลิกส่ง/, /ซ้อม: \d+ รายการ ยังไม่ได้บันทึกอะไร/]) assert.match(out, words);
    assert.deepEqual([await state(), await audits()], [was, n]);
  });

  it('S-0557 · does it: links end with their keys kept, the bikes are the shop\'s, and every day has as many free as before', async () => {
    assert.match(run('--apply'), /ทำจริงแล้ว: \d+ รายการ/);
    const s = await state();
    assert.ok(s.links.length && s.links.every((x, i) => x.status === 'disconnected' && x.archivedAt && x.apiKeyRef === was.links[i].apiKeyRef && x.webhookSecretRef === was.links[i].webhookSecretRef));
    assert.ok(s.lines.every((l) => l.source === 'manual'));
    assert.deepEqual(s.lines.map(({ source, ...l }) => l), was.lines.map(({ source, ...l }) => l));   // counts and prices as they were
    assert.equal(s.stock, was.stock);
    const [b] = await worker`select pms_status, status from booking.bookings where id = ${waiting.id}`;
    assert.deepEqual([b.pmsStatus, b.status], ['not_required', 'confirmed']);
    assert.ok(s.outbox.every((o) => o.publishedAt || o.attempts === 8));
    /* even with the switch on again, nothing of the old link comes back by itself */
    sent.length = 0;
    await opened({ PMS_LINKS: 'on' }, async () => { await pms.tick(); assert.equal((await mine('/pms')).json.connection, null); });
    assert.deepEqual(sent, []);
  });

  it('done again, changes nothing and writes nothing', async () => {
    const s = await state(), n = await audits();
    assert.match(run('--apply'), /ทำจริงแล้ว: 0 รายการ/);
    assert.deepEqual([await state(), await audits()], [s, n]);
  });

  it('is undone, rehearsed first: all as it was, once', async () => {
    const s = await state();
    assert.match(run('--undo'), /ซ้อม: \d+ รายการ/);
    assert.deepEqual(await state(), s);
    run('--undo', '--apply');
    assert.deepEqual(await state(), was);
    assert.match(run('--undo', '--apply'), /ทำจริงแล้ว: 0 รายการ/);
  });

  it('--free-blocked opens the days the PMS had closed, and only then; undone, they close again', async () => {
    const free = await left(90);
    assert.match(run('--free-blocked'), /คัน-วัน\s*\|\s*เปิดให้จองได้/);
    assert.equal(await left(90), free);
    run('--free-blocked', '--apply');
    assert.equal(await left(90), free + 1);
    assert.ok((await stock()).every((d) => d.unitsBlocked === 0));
    run('--undo', '--apply');
    assert.deepEqual(await state(), was);
    assert.equal(spawnSync('sh', [SCRIPT, '--undo', '--free-blocked'], { env: { ...process.env, DATABASE_OWNER_URL: url } }).status, 2);
    assert.equal(spawnSync('sh', [SCRIPT, '--aply'], { env: { ...process.env, DATABASE_OWNER_URL: url } }).status, 2);
  });

  it('undone after the shop changed a count: the shop\'s number stays, and it says so', async () => {
    run('--apply');
    const l = (await lines()).find((x) => x.code === 'scoopy');
    assert.equal((await mine('/fleet/scoopy', { method: 'PATCH', body: { units: l.units + 2 } })).status, 200);
    assert.match(run('--undo', '--apply'), /ข้าม: ร้านแก้จำนวนรถหลังจากนั้น\s*\|\s*นิมมาน วีลส์ · Honda Scoopy/);
    const now = (await lines()).find((x) => x.code === 'scoopy');
    assert.deepEqual([now.source, now.units], ['manual', l.units + 2]);
    assert.ok((await lines()).some((x) => x.source === 'pms'));
    run('--apply');   // left closed, as every other test file expects a shop's own bikes
  });
});
