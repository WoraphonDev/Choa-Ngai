/* deploy/rollback-holds.sh, the step before the code of before round 1 is started again (deploy/README.md): bookings never paid for
   end as cancelled, days past the free ones (0100) among them, and what is paid for is not touched. The one trigger it switches off is
   on again however it ends. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKIP, world } from './hold-world.js';
import { rides } from './riding.js';

const SCRIPT = fileURLToPath(new URL('../../deploy/rollback-holds.sh', import.meta.url));
let w, R, made;
const run = (...args) => {
  const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = '';
  return spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, DATABASE_OWNER_URL: u.href } });
};
const guard = async () => (await w.owner`select tgenabled from pg_trigger where tgname = 'bookings_guard_part'`)[0].tgenabled;
/** every booking of the case, the calendar and the log, as they are */
const all = async () => JSON.stringify([await w.owner`select * from booking.bookings order by id`, await w.owner`select fleet_line_id, day, units_sold from shop.inventory_days order by 1, 2`, await w.owner`select count(*)::int from sys.audit_log`]);
const at = async (b) => { const { status, unconfirmed, cancelledBy } = await R.row(b); return [status, unconfirmed, cancelledBy]; };

before(async () => {
  if (SKIP) return;
  w = await world(); R = rides(w);
  const root = () => R.riding({ free: false }), late = async (b, n) => { const p = await R.held(b, n); await w.endsIn(p.ref, -1); await w.owner`select booking.expire_due()`; return p; };
  const shop = await w.newShop({ units: 9 }), hold = async (tag) => { const h = await w.hold(shop, await w.newUser(tag)); return { id: h.id, ref: h.refNo, shop }; };
  const waiting = await hold('waits'), ran = await hold('ran'); await w.endsIn(ran.ref, -1); await w.owner`select booking.expire_due()`;
  const a = await root(), b = await root(), c = await root();
  made = { waiting, ran, partWaits: await R.held(a, 2), partRan: await late(b, 2), rental: c, paid: await R.paid(c, 2) };
  made.alsoRan = await late(c, 4);   // on a rental that has a part paid for too
});
after(async () => { await w?.close(); });

test('the rehearsal says what would change and changes nothing', { skip: SKIP }, async () => {
  const was = await all(), r = run(); assert.equal(r.status, 0, r.stderr);
  for (const k of ['waiting', 'ran', 'partWaits', 'partRan', 'alsoRan']) assert.ok(r.stdout.includes(made[k].ref ?? ''), k);
  assert.ok(!r.stdout.includes(made.paid.ref)); assert.equal(await all(), was); assert.equal(await guard(), 'O');
});

test('stopped halfway by an error: nothing is changed, and the trigger is on', { skip: SKIP }, async () => {
  await w.owner.unsafe(`create function public.stop_here() returns trigger language plpgsql as $$ begin raise exception 'stopped by the test'; end $$;
    create trigger zz_stop_here before update on booking.bookings for each row when (old.id = '${made.partRan.id}' and new.status = 'cancelled') execute function public.stop_here()`);
  try {
    const was = await all(), r = run('--apply'); assert.notEqual(r.status, 0); assert.match(r.stderr, /stopped by the test/);
    assert.equal(await all(), was); assert.equal(await guard(), 'O');
  } finally { await w.owner.unsafe('drop trigger zz_stop_here on booking.bookings; drop function public.stop_here()'); }
});

test('done: every booking never paid for is cancelled and its bikes free, parts too; what is paid for is as it was, and its return closes it all once', { skip: SKIP }, async () => {
  const kept = async () => JSON.stringify([await R.row(made.rental), await R.row(made.paid)]), was = await kept(), r = run('--apply'); assert.equal(r.status, 0, r.stderr);
  for (const k of ['waiting', 'ran', 'partWaits', 'partRan', 'alsoRan']) assert.deepEqual(await at(made[k]), ['cancelled', true, 'platform'], k);
  assert.equal(await kept(), was); assert.equal(await guard(), 'O'); for (const k of ['partWaits', 'partRan', 'rental']) await R.stock(made[k].shop);
  /* the guard is at work again, and a second run finds nothing to do */
  await assert.rejects(w.owner`update booking.bookings set status = 'cancelled' where id = ${made.paid.id}`, /part_fixed/);
  const rows = async () => JSON.stringify(await w.owner`select id, status, cancelled_at, cancelled_by, cancel_reason from booking.bookings order by id`), then = await rows(); assert.equal(run('--apply').status, 0); assert.equal(await rows(), then);
  assert.equal((await R.step(made.rental, 'return')).status, 200); assert.deepEqual([(await R.row(made.rental)).status, (await R.row(made.paid)).status], ['returned', 'returned']); await R.stock(made.rental.shop);
  assert.equal((await R.step(made.rental, 'return')).status, 409);
});
