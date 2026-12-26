/* deploy/rollback-holds.sh, the step before the code of before round 1 is started again (deploy/README.md): bookings never paid for
   end as cancelled, days past the free ones (0100) among them, and what is paid for is not touched. The one trigger it switches off is
   on again however it ends. It does nothing at all while a booking or a request is left that the older code would lose money or days
   on, and the guide's own commands find and record the fees lost there. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { day, SKIP, world } from './hold-world.js';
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

/** what other test files left waiting is settled first, as the guide has the team do: the script would stop for it, rightly */
const settleOthers = async () => {
  await w.owner`update booking.bookings b set pms_status = 'resolved', cannot_supply_at = null, cannot_supply_reason = null, overbooked_at = null, overbooking_deadline = null, overbooking_escalated_at = null
    from booking.booking_fees f where f.booking_id = b.id and f.paid_at is not null and b.status = 'confirmed' and b.pms_status = 'conflict' and b.rental_id is null`;
  await w.owner`update booking.date_changes set expires_at = clock_timestamp() - interval '1 second' where status = 'awaiting_payment'`; await w.owner`select booking.expire_due()`;
};
/** a paid booking from day 30 for a day, of a shop of its own */
const paid = async (tag, { shop, who } = {}) => { shop ??= await w.newShop({ units: 2 }); who ??= await w.newUser(tag); const h = await w.hold(shop, who), r = await w.pay(h.refNo, who); assert.equal(r.status, 200, r.text); return { id: h.id, ref: h.refNo, shop, who }; };
const cant = async (b) => { const r = await R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' }); assert.equal(r.status, 200, r.text); return b; };
/** a double booking the shop's PMS told of · late: the shop's time to settle it is over */
const doubled = (b, late) => w.owner`update booking.bookings set pms_status = 'conflict', overbooked_at = now(), overbooking_deadline = now() + make_interval(hours => ${late ? -1 : 2}), overbooking_escalated_at = ${late ? new Date() : null} where id = ${b.id}`;
/* refused: nothing in the database is changed, and it says which booking and what to do */
const refused = async (says, ...refs) => {
  const was = await all(), r = run('--apply');
  assert.notEqual(r.status, 0, r.stdout); assert.equal(await all(), was); assert.equal(await guard(), 'O');
  assert.match(r.stderr, /หยุดก่อนเปลี่ยนอะไร/); assert.match(r.stdout, says); assert.doesNotMatch(r.stdout, /บันทึกแล้ว/);
  for (const x of refs) assert.ok(r.stdout.includes(x), `${x} is not in\n${r.stdout}`);
  return r;
};

before(async () => {
  if (SKIP) return;
  w = await world(); R = rides(w); await settleOthers();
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

test('a booking the shop has no bike for, its fee paid: refused until the team has settled each; one with no fee paid does not stand in the way', { skip: SKIP }, async () => {
  const told = await cant(await paid('told')), late = await paid('late'), soon = await paid('soon'), old = await paid('old');
  await doubled(late, true); await doubled(soon, false); await doubled(old, true); await w.owner`delete from booking.booking_fees where booking_id = ${old.id}`;   // as one booked before the fee
  const r = await refused(/docker compose start admin/, told.ref, late.ref, soon.ref);
  assert.ok(!r.stdout.includes(old.ref)); assert.match(r.stderr, /จัดรถให้ไม่ได้ 3 รายการ รอจ่ายส่วนต่าง 0 รายการ/);
  /* the rehearsal warns of the same, and still shows the rest */
  const was = await all(), look = run(); assert.equal(look.status, 0, look.stderr); assert.equal(await all(), was);
  for (const x of [told, late, soon, made.waiting]) assert.ok(look.stdout.includes(x.ref)); assert.match(look.stdout, /ทำจริงยังไม่ได้/);
  /* settled in the back office, one after another: moved, cancelled, cancelled · the fee is with the new booking or owed back */
  const to = await w.newShop({ units: 2 }), team = (b, what, body) => w.adm(`/bookings/${b.ref}/${what}`, { method: 'POST', body: { reason: 'โทรยืนยันกับลูกค้าและร้านแล้ว', ...body } });
  { const m = await team(told, 'move', { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }], agreed: true }); assert.equal(m.status, 201, m.text); }
  for (const b of [late, soon]) { await refused(/docker compose start admin/, b.ref); const c = await team(b, 'cancel', { who: 'shop', reason: 'no_bike', fee: 'terms' }); assert.equal(c.status, 200, c.text); assert.equal((await w.owner`select amount from booking.fee_refunds where booking_id = ${b.id}`).length, 1); }
  assert.doesNotMatch(run().stdout, /ยังทำจริงไม่ได้/);
});

test('new dates still waiting for the rest of the fee: refused until they have run out and are closed', { skip: SKIP }, async () => {
  const b = await paid('dates'), to = { from: day(30), to: day(36), pick: '10:00', drop: '10:00' };
  const { totalAmount, due, freeEnds } = (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: b.who.token })).json;
  const asked = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...to, expected: { totalAmount, due, freeEnds } }); assert.equal(asked.status, 202, asked.text);
  await refused(/booking\.expire_due\(\)/, b.ref);
  await w.owner`update booking.date_changes set expires_at = clock_timestamp() - interval '1 second' where booking_id = ${b.id}`;
  await refused(/booking\.expire_due\(\)/, b.ref);   // out of time but not closed yet: its days are still held
  await w.owner`select booking.expire_due()`; assert.doesNotMatch(run().stdout, /ยังทำจริงไม่ได้/);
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

test('a fee paid above the one worked out, a free time that is not the shop’s own, and days given back early (0114): not touched, and still right after it', { skip: SKIP }, async () => {
  const send = (b, path, body) => R.post(`/bookings/${b.ref}/${path}`, b.who, body), cancel = async (b) => { const { refund, fee } = (await w.read(b.ref, b.who)).cancelNow; assert.equal((await send(b, 'cancel', { expected: { refund, fee } })).status, 200); return Number((await w.owner`select amount from booking.fee_refunds where booking_id = ${b.id}`)[0]?.amount ?? 0); };
  /* 140 paid, new dates worth 90, the difference left */
  const shop = await R.shopAt(1, 400), who = await w.newUser('left'); await w.owner`update shop.inventory_days set price_per_day = 25000 where fleet_line_id = ${shop.line} and day >= ${day(40)}::date`;
  const h = await w.hold(shop, who, { to: day(33) }); await w.pay(h.refNo, who); const left = { shop, who, ref: h.refNo, id: h.id }; assert.equal((await send(left, 'change-dates', { from: day(40), to: day(43), pick: '10:00', drop: '10:00', expected: { totalAmount: 75000, due: 0, freeEnds: false, keep: 5000 } })).status, 200);
  /* moved from 24 hours to a shop of 7 days */
  const from = await cant(await paid('free')), to = await w.newShop(); await w.owner`update shop.rate_plans set free_cancel_hours = 168 where shop_id = ${to.id}`; const m = await send(from, 'move', { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] }); assert.equal(m.status, 201, m.text); const moved = { shop: to, who: from.who, ref: m.json.booking.refNo, id: m.json.booking.id };
  /* back early, one of its days booked by someone else since */
  const back = await R.riding({ back: 3 }); await R.step(back, 'return'); const next = await w.newUser('next'), n = await w.hold(back.shop, next, { from: day(1), to: day(2) }); await w.pay(n.refNo, next);
  const rows = async () => JSON.stringify([await w.owner`select * from booking.bookings where id = any(${[left.id, moved.id, back.id, n.id]}::uuid[]) order by id`, await w.owner`select * from booking.booking_fees where booking_id = any(${[left.id, moved.id]}::uuid[]) order by booking_id`, await w.owner`select * from booking.fee_kept where booking_id = ${left.id}`, await w.owner`select * from shop.inventory_days where shop_id = any(${[shop.id, to.id, back.shop.id]}::uuid[]) order by id`]), was = await rows();
  const r = run('--apply'); assert.equal(r.status, 0, r.stderr + r.stdout); assert.equal(await rows(), was); assert.equal(await R.out(back.shop, 3), '100');
  const x = await w.row(moved.ref); assert.equal((x.pickAt - x.freeCancelUntil) / 36e5, 24); assert.deepEqual([await cancel(left), await cancel(moved)], [14000, Number(x.paidAmount)]);
});

/* the commands as they stand in the guide */
const guide = (start) => { const all = [...readFileSync(new URL('../../deploy/README.md', import.meta.url), 'utf8').matchAll(/ -c "([^"]+)"/g)].map((m) => m[1].trim()).filter((q) => q.startsWith(start)); assert.equal(all.length, 1, start); return all[0]; };
test('the guide finds a fee left behind by a move on the older code, not one that went along, and records it as owed back once', { skip: SKIP }, async () => {
  const find = async () => w.owner.unsafe(guide('with recursive lost')), earlier = new Set((await find()).map((x) => x.paidBooking)), found = async () => (await find()).filter((x) => !earlier.has(x.paidBooking));
  const lines = (s) => [{ model: s.model, plan: 'flex', qty: 1 }];
  const move = async (b) => { const to = await w.newShop({ units: 2 }), r = await R.post(`/bookings/${b.ref}/move`, b.who, { shop: to.slug, lines: lines(to) }); assert.equal(r.status, 201, r.text); return { id: r.json.booking.id, ref: r.json.booking.refNo, shop: to, who: b.who }; };
  /** as the older code does it: the new booking has no fee, and nobody is told of one */
  const moveBefore = async (b) => { const to = await move(b); await w.owner`delete from booking.booking_fees where booking_id = ${to.id}`; return to; };
  const kept = await move(await cant(await paid('kept'))), lost = await cant(await paid('lost')), now = await moveBefore(lost);
  const twice = await cant(await move(await cant(await paid('twice')))), after = await moveBefore(twice);   // with round 1 first: the fee was with the second booking
  const same = (rows, want) => assert.deepEqual(rows.map((x) => [x.paidBooking, x.bookingNow, Number(x.baht)]).sort(), want.sort());
  const fee = Number((await w.row(lost.ref)).paidAmount) / 100;
  same(await found(), [[lost.ref, now.ref, fee], [twice.ref, after.ref, fee]]);
  { const { ref } = await moveBefore(await (async () => { await doubled(now, true); return now; })()); same(await found(), [[lost.ref, ref, fee], [twice.ref, after.ref, fee]]); }   // moved on again: the latest one
  const record = () => w.owner.unsafe(guide('with back as')), wrote = (await record()).map((x) => x.refNo);
  assert.deepEqual(wrote.filter((x) => !earlier.has(x)).sort(), [lost.ref, twice.ref].sort());
  const owed = async () => (await w.owner`select b.ref_no, r.amount, r.reason from booking.fee_refunds r join booking.bookings b on b.id = r.booking_id where b.id = any(${[lost.id, twice.id, kept.id, now.id, after.id]}::uuid[])`).map((x) => [x.refNo, Number(x.amount) / 100, x.reason]).sort();
  assert.deepEqual(await owed(), [[lost.ref, fee, 'shop'], [twice.ref, fee, 'shop']].sort());
  assert.deepEqual([(await find()).length, (await record()).length], [0, 0]); assert.equal((await owed()).length, 2);
});
