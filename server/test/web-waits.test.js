/* No request of the site waits for what somebody else has in hand (0139 booking.expire_due; server/db.js LIMITS; lib/trouble.js): what ran out of time and is held by
   another is passed over and let go at the next request, a row that is truly needed is waited for a little and then the answer is 503 `busy`, with nothing done, and
   letters go out whatever other work is held up. Against a real database; skipped without one. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { authPool } from '../better-auth.js';
import { LIMITS, connect, connectFor } from '../db.js';
import { createOutbox } from '../outbox.js';
import { createReminders } from '../reminders.js';
import { SKIP, day, world } from './hold-world.js';
import { rides } from './riding.js';

let w, R, app, admin, quiet; const open = [], T = (name, fn) => test(name, { skip: SKIP }, fn);
const soon = { ...LIMITS.web, lock_timeout: 300 }, db = (url, connection = soon, max = 6) => { const d = connect(url, { max, connection }); open.push(d); return d; };
before(async () => {
  if (SKIP) return; w = await world(); R = rides(w); quiet = { error() {}, warn() {}, info() {} };
  app = createApp({ sql: db(process.env.DATABASE_URL), worker: db(process.env.DATABASE_WORKER_URL), auth: w.auth, devLogin: true, siteUrl: 'http://localhost:5192', log: quiet, env: { ...process.env } });
  admin = createAdminApp({ db: db(process.env.DATABASE_ADMIN_URL), secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: quiet });
});
after(async () => { await Promise.all(open.map((d) => d.end())); await w?.close(); });
/** somebody has it in hand until let go (which may be asked twice) */
const holding = async (q) => { let go; const gate = new Promise((ok) => { go = ok; }); let has; const got = new Promise((ok, no) => { has = ok; w.owner.begin(async (tx) => { await q(tx); ok(); await gate; }).then(() => done(), no); }); let done; const over = new Promise((ok) => { done = ok; }); await got; has(); return async () => { go(); await over; }; };
const call = (path, init) => w.call(app, path, init), adm = (path, init) => w.call(admin, `/api/admin${path}`, { token: w.staff, ...init });
const took = async (fn) => { const t = performance.now(), r = await fn(); return [Math.round(performance.now() - t), r]; };
const due = () => w.worker`select booking.expire_due() as n`, deadlocks = async () => (await w.owner`select deadlocks from pg_stat_database where datname = current_database()`)[0].deadlocks;

/* ---------- what ran out of time and is held ---------- */
T('bookings whose time is over, held by somebody: every page of the site and of the back office answers at once; let go, they end at the next request', async () => {
  const shop = await w.newShop({ units: 20 }), stuck = []; for (let i = 0; i < 6; i++) stuck.push(await w.hold(shop, await w.newUser('stuck'))); const free = await w.newShop({ units: 3 }), who = await w.newUser('other'), mine = await w.hold(free, who);
  for (const b of stuck) await w.endsIn(b.refNo, 0); const go = await holding((tx) => tx`select 1 from booking.bookings where id = any(${stuck.map((b) => b.id)}::uuid[]) for update`);
  try {
    const period = `from=${day(30)}&to=${day(31)}`, token = who.token, partner = { token: w.boss.token, shop: free.id };
    const asks = { home: () => call('/'), 'home th': () => call('/th'), cities: () => call('/api/cities'), search: () => call(`/api/search?city=cnx&${period}`), shop: () => call(`/api/shops/${shop.slug}?${period}`), 'shop page': () => call(`/en/shop/${shop.slug}`),
      book: () => w.book(free, who, { from: day(40), to: day(41) }, { on: app }), pay: () => call(`/api/bookings/${mine.refNo}/simulate-payment`, { token, method: 'POST', body: {} }), 'my bookings': () => call('/api/me/bookings?tab=all&detail=1', { token }), 'my data': () => call('/api/me/export', { token }),
      'the shop’s bookings': () => call('/api/partner/bookings', partner), 'the shop’s calendar': () => call('/api/partner/details', partner), 'back office': () => adm('/shops'), 'its bookings': () => adm('/bookings'), 'before opening': () => adm('/go-live') };
    for (const [name, ask] of Object.entries(asks)) { const [ms, r] = await took(ask); assert.ok([200, 201].includes(r.status), `${name}: ${r.status} ${r.text.slice(0, 200)}`); assert.ok(ms < 1500, `${name} took ${ms} ms`); }
    const [ms] = await took(due); assert.ok(ms < 150, `${ms} ms with six of them held`);
    for (const b of stuck) assert.equal((await w.row(b.refNo)).status, 'awaiting_payment'); assert.equal(await w.sold(shop), 6);
  } finally { await go(); }
  assert.equal((await call('/api/cities')).status, 200); for (const b of stuck) assert.equal((await w.row(b.refNo)).status, 'payment_expired'); assert.equal(await w.sold(shop), 0);
  for (const b of stuck) assert.equal((await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_payment_expired').length, 1);
});
T('the days of a bike held by somebody: passed over after a moment, however many there are, and everything else is let go', async () => {
  const shop = await w.newShop({ units: 40 }), other = await w.newShop({ units: 2 }), all = []; for (let i = 0; i < 30; i++) all.push(await w.hold(shop, await w.newUser('days'))); const last = await w.hold(other, await w.newUser('days'));   // made last: its turn is after all of them
  for (const b of [...all, last]) await w.endsIn(b.refNo, 0); const go = await holding((tx) => tx`select 1 from shop.inventory_days where fleet_line_id = ${shop.line} for update`);
  try { const [ms] = await took(due); assert.ok(ms < 700, `${ms} ms`); assert.equal((await w.row(last.refNo)).status, 'payment_expired'); assert.equal((await w.row(all[0].refNo)).status, 'awaiting_payment'); } finally { await go(); }
  await due(); for (const b of all) assert.equal((await w.row(b.refNo)).status, 'payment_expired'); assert.equal(await w.sold(shop), 0); assert.equal((await w.owner`select current_setting('lock_timeout') as t`)[0].t, '0');
});
T('days added to a rental: its first booking is taken before them, and held by somebody both wait for another round', async () => {
  const b = await R.riding({ free: false }), p = await R.held(b, 2); await w.endsIn(p.ref, 0); let go = await holding((tx) => tx`select 1 from booking.bookings where id = ${p.firstId} for update`);
  try { const [ms] = await took(due); assert.ok(ms < 150, `${ms} ms`); assert.equal((await w.row(p.ref)).status, 'awaiting_payment'); } finally { await go(); }
  /* whoever has the first and asks for the second is never met half-way */
  go = null; const was = await deadlocks(), more = []; for (let i = 0; i < 3; i++) { const x = await R.held(await R.riding({ free: false }), 2); await w.endsIn(x.ref, 0); more.push(x); }
  await Promise.all([...more.flatMap((x) => Array.from({ length: 6 }, () => w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${x.firstId} for update`; await tx`select pg_sleep(0.01)`; await tx`select 1 from booking.bookings where id = ${x.id} for update`; }))), ...Array.from({ length: 12 }, due)]);
  await due(); assert.equal(await deadlocks(), was); for (const x of [p, ...more]) { assert.equal((await w.row(x.ref)).status, 'payment_expired'); assert.equal((await w.row(x.first)).status, 'picked_up'); }
});
T('new dates and a request for more days whose time is over, held as well: passed over, and over at the next request', async () => {
  const shop = await R.shopAt(1, 2500), who = await w.newUser('dates'), h = await w.hold(shop, who), to = { from: day(30), to: day(33), pick: '10:00', drop: '10:00' }; await w.pay(h.refNo, who);
  const q = (await w.api(`/bookings/${h.refNo}/change-dates?${new URLSearchParams(to)}`, { token: who.token })).json, r = await R.post(`/bookings/${h.refNo}/change-dates`, who, { ...to, expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds } }); assert.equal(r.status, 202, r.text);
  const state = async () => (await w.owner`select status from booking.date_changes where booking_id = ${h.id}`)[0].status; await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.date_changes set expires_at = clock_timestamp() where booking_id = ${h.id}`; });
  const go = await holding((tx) => tx`select 1 from booking.bookings where id = ${h.id} for update`); try { const [ms] = await took(due); assert.ok(ms < 150, `${ms} ms`); assert.equal(await state(), 'awaiting_payment'); } finally { await go(); } await due(); assert.equal(await state(), 'expired');
});

T('many come at once when some are held and some are not: each sees everything let go that can be, and none waits for the held', async () => {
  const shop = await w.newShop({ units: 20 }), all = []; for (let i = 0; i < 10; i++) all.push(await w.hold(shop, await w.newUser('many'))); for (const b of all) await w.endsIn(b.refNo, 0);
  const held = all.slice(0, 3), go = await holding((tx) => tx`select 1 from booking.bookings where id = any(${held.map((b) => b.id)}::uuid[]) for update`);
  try { const [ms, left] = await took(() => Promise.all(Array.from({ length: 12 }, async () => { await due(); return w.sold(shop); }))); assert.deepEqual([...new Set(left)], [3]); assert.ok(ms < 1500, `${ms} ms`); } finally { await go(); }
  await due(); assert.equal(await w.sold(shop), 0);
});

/* ---------- what is truly needed and held ---------- */
T('a row that is needed: waited for a little, then 503 and nothing done; pressed again with the same key it is done once', async () => {
  const shop = await w.newShop({ units: 5 }), who = await w.newUser('busy'), key = crypto.randomUUID(), count = async () => (await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${who.id}`)[0].n, mails = async () => (await w.owner`select count(*)::int as n from sys.outbox`)[0].n;
  let go = await holding((tx) => tx`select 1 from shop.inventory_days where fleet_line_id = ${shop.line} for update`), before = await mails();
  try { const [ms, r] = await took(() => w.book(shop, who, {}, { on: app, key })); assert.deepEqual([r.status, r.json], [503, { error: 'busy' }]); assert.ok(ms < 3000, `${ms} ms`); assert.equal(await count(), 0); assert.equal(await mails(), before); assert.equal((await call(`/api/me/requests/${key}`, { token: who.token })).json.booking, null); } finally { await go(); }
  const one = await w.book(shop, who, {}, { on: app, key }), two = await w.book(shop, who, {}, { on: app, key }); assert.deepEqual([one.status, two.status, two.json.booking.refNo], [201, 201, one.json.booking.refNo]); assert.equal(await count(), 1); assert.equal(await w.sold(shop), 1);
  const ref = one.json.booking.refNo; go = await holding((tx) => tx`select 1 from booking.bookings where ref_no = ${ref} for update`); before = await mails();
  try { for (const [path, body] of [[`/api/bookings/${ref}/cancel`, {}], [`/api/bookings/${ref}/simulate-payment`, {}]]) { const res = await app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` } }); assert.equal(res.status, 503, path); assert.equal(res.headers.get('retry-after'), '3'); assert.deepEqual(await res.json(), { error: 'busy' }); } } finally { await go(); }
  assert.equal((await w.row(ref)).status, 'awaiting_payment'); assert.equal(await mails(), before); assert.equal((await call(`/api/bookings/${ref}/simulate-payment`, { token: who.token, method: 'POST', body: {} })).status, 200);
});
T('a page for whoever opened one, in the language of its address, and never an error as it is; the API and the back office say `busy`', async () => {
  const go = await holding((tx) => tx`lock table shop.shops in access exclusive mode`), shop = 'nimman-wheels';
  try {
    for (const [path, says, not] of [[`/th/shop/${shop}`, /ลองอีกครั้งในอีกสักครู่/, /Please|请/], [`/en/shop/${shop}`, /Please try again in a moment/, /ลองอีก|请/], [`/zh/shop/${shop}`, /请稍后再试/, /ลองอีก|Please/], ['/sitemap.xml', /ลองอีกครั้ง[\s\S]*Please try[\s\S]*请稍后/, /busy/]]) {
      const r = await call(path); assert.equal(r.status, 503, path); assert.match(r.text, /^<!doctype html>/); assert.match(r.text, says); assert.doesNotMatch(r.text, not); assert.doesNotMatch(r.text, /lock|timeout|55P03|select/i);
    }
    assert.equal((await call('/')).status, 200, 'the site itself opens'); assert.deepEqual((await call(`/api/shops/${shop}`)).json, { error: 'busy' }); const a = await adm('/shops'); assert.deepEqual([a.status, a.json], [503, { error: 'busy' }]);
  } finally { await go(); }
  assert.equal((await call(`/th/shop/${shop}`)).status, 200); assert.equal((await adm('/shops')).status, 200);
});
T('closing an account is all or nothing', async () => {
  const who = await w.newUser('bye'), kept = async () => (await w.owner`select (select archived_at is null from core.users where id = ${who.id}) as open, (select count(*)::int from core.saved_shops where user_id = ${who.id} and archived_at is null) as saved`)[0]; assert.ok((await call('/api/me/saved/nimman-wheels', { token: who.token, method: 'PUT' })).status < 300);
  const go = await holding((tx) => tx`select 1 from auth."user" where id = ${who.id} for update`), bye = () => call('/api/me/delete', { token: who.token, method: 'POST', body: { confirm: 'DELETE' } });
  try { const r = await bye(); assert.deepEqual([r.status, r.json.error], [503, 'busy']); } finally { await go(); } assert.deepEqual({ ...await kept() }, { open: true, saved: 1 }); assert.equal((await bye()).status, 200); assert.deepEqual({ ...await kept() }, { open: false, saved: 0 });
});

/* ---------- the work nobody waits for ---------- */
T('letters go out while other work is held up, and one reminder that fails holds up none of the others', async () => {
  await w.owner`update sys.outbox set next_attempt_at = 'infinity' where published_at is null`; const jobs = db(process.env.DATABASE_WORKER_URL, LIMITS.jobs, 1), sent = [], box = createOutbox({ worker: connectFor('mail', process.env.DATABASE_WORKER_URL, { max: 2 }), senders: { 'email.': async (m) => { sent.push(m.to); return 'x'; } }, siteUrl: 'http://localhost:5192', log: quiet });
  const hung = jobs`select pg_sleep(1.5)`.execute(), to = `letter-${Date.now()}@example.com`; await w.owner`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.sign_in_code', 'email', ${crypto.randomUUID()}, ${w.owner.json({ to, code: '123456', expiresAt: new Date(Date.now() + 6e5).toISOString() })})`;
  const [ms, did] = await took(() => box.once()); assert.ok(sent.includes(to), JSON.stringify(did)); assert.ok(ms < 1000, `${ms} ms`); await hung;
  const shop = await w.newShop({ units: 2 }), who = await w.newUser('remind'), b = await w.hold(shop, who); await w.pay(b.refNo, who); await w.owner`update core.users set email_trip_ideas = false where id = ${who.id}`; await w.owner`update booking.bookings set pick_at = now() + interval '3 hours', return_at = now() + interval '27 hours', created_at = now() - interval '5 hours' where id = ${b.id}`;
  const said = [], go = await holding((tx) => tx`lock table tour.bookings in access exclusive mode`); try { await createReminders({ worker: db(process.env.DATABASE_WORKER_URL, { ...LIMITS.jobs, lock_timeout: 200 }), log: { error: (...a) => said.push(a[0]) } }).runOnce(); } finally { await go(); }
  assert.ok(said.includes('trip reminders:'), said.join()); assert.equal((await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_reminder_pickup').length, 1);
});
T('each kind of connection has its limits, signing in too, and the servers use them', async () => {
  const of = async (d) => { const [s] = await d`select current_setting('lock_timeout') as l, current_setting('statement_timeout') as s, current_setting('idle_in_transaction_session_timeout') as i`; return [s.l, s.s, s.i]; }, kind = (k) => { const d = connectFor(k, process.env.DATABASE_WORKER_URL, { max: 1 }); open.push(d); return d; };
  assert.deepEqual([await of(kind('web')), await of(kind('admin')), await of(kind('jobs')), await of(kind('mail'))], [['4s', '20s', '1min'], ['4s', '1min', '1min'], ['5s', '5min', '5min'], ['3s', '15s', '30s']]);
  const pool = authPool(process.env.DATABASE_WORKER_URL, quiet); try { const { rows: [s] } = await pool.query("select current_setting('lock_timeout') as l, current_setting('statement_timeout') as s, current_setting('search_path') as p"); assert.deepEqual(s, { l: '4s', s: '20s', p: 'auth' }); } finally { await pool.end(); }
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8'), api = src('../index.js'); assert.match(src('../admin/index.js'), /connectFor\('admin'/); for (const x of [/sql = connectFor\('web'/, /worker = connectFor\('web'/, /createReminders\(\{ worker: jobs/, /createHoldSweep\(\{ worker: jobs/, /outbox = createOutbox\(\{ worker: mail/, /createPmsEngine\(\{ worker: pmsDb/]) assert.match(api, x);
});
