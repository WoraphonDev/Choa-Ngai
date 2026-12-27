/* A booking made on the site whose bike is late (KickRent spec 3.16, 0161): the shop has not recorded the return, so the bike is not back. It holds today and
   tomorrow, by the same count as a rental at the counter (shop.late_units), until the return is recorded; the days after stay on sale.
   Against a real database, each shop of its own; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SKIP, day, world } from './hold-world.js';
import { rides } from './riding.js';

let w, R, next;
before(async () => { if (SKIP) return; w = await world(); R = rides(w); next = await w.newUser('next'); });
after(() => w?.close());
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const free = async (s, days) => (await w.owner`select shop.units_free(i) as n from shop.inventory_days i where fleet_line_id = ${s.line} and day = any(${days.map(day)}::date[]) order by day`).map((x) => x.n);
const book = (s, from, to) => w.book(s, next, { from: day(from), to: day(to), pick: '23:50', drop: '23:50' });

T('its return time gone by and no return recorded: nobody else can book the bike for tomorrow', async () => {
  const b = await R.riding({ back: -1 });
  assert.equal((await R.row(b)).status, 'picked_up');
  assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, 0, 1]);
  const r = await book(b.shop, 1, 2); assert.deepEqual([r.status, r.json.error, r.json.late], [409, 'sold_out', true], r.text);
  const s = await w.newShop({ units: 1 }); assert.equal((await book(s, 1, 2)).status, 201); const taken = await book(s, 1, 2); assert.deepEqual([taken.status, taken.json.error, taken.json.late], [409, 'sold_out', undefined], 'booked by somebody: not late');
});

T('today and tomorrow, day after day, with no job run; the later days stay on sale; the return frees them at once and the calendar is as it was', async () => {
  for (const back of [-1, -6]) {
    const b = await R.riding({ back, units: 3, qty: 2 }), sold = () => w.owner`select day::text, units_sold from shop.inventory_days where fleet_line_id = ${b.shop.line} order by day`, was = await sold();
    assert.deepEqual(await free(b.shop, [0, 1, 2, 3]), [1, 1, 3, 3]); assert.equal((await w.shopApi(b.shop, '/overview')).json.fleetToday.out, 2);
    assert.deepEqual((await w.shopApi(b.shop, `/bookings/${b.ref}/handover`)).json.opens, [day(0), day(1)]);   // what the shop is told before it presses: the days the bikes were held for being late
    const [late] = (await w.shopApi(b.shop, '/overview')).json.returnsDue; assert.deepEqual([late.refNo, late.late, late.clash], [b.ref, true, null]);
    assert.equal((await R.step(b, 'return')).status, 200); assert.deepEqual(await free(b.shop, [0, 1, 2]), [3, 3, 3]); assert.deepEqual(await sold(), was);
  }
});

T('the team records the return for the shop: free at once too', async () => {
  const b = await R.riding({ back: -4 }); assert.deepEqual(await free(b.shop, [0, 1]), [0, 0]);
  assert.equal((await w.adm(`/bookings/${b.ref}/return`, { method: 'POST', body: { reason: 'โทรยืนยันกับร้านแล้ว' } })).status, 200); assert.deepEqual(await free(b.shop, [0, 1]), [1, 1]);
});

T('before its return time it holds what it always held; extended, it is late from its new time', async () => {
  const b = await R.riding({ back: 1, days: 3 }); assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, 1, 1]);
  const x = await R.ask(b, R.at(b, 1)); assert.equal(x.status, 201, x.text); const l = await R.look(b); assert.equal((await R.answer(b, l.waiting?.id ?? x.json.booking?.extension?.waiting?.id ?? (await w.owner`select id from booking.extensions where booking_id = ${b.id}`)[0].id)).status, 200);
  assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, 0, 1]);
  await w.owner`update booking.bookings set return_at = now() - interval '1 minute' where id = ${b.id}`;   // its new time is over: today and tomorrow are its own days still, counted once
  assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, 0, 1]);
});

T('in the way of a booking somebody paid for: the shop is told whose, and a rental at the counter is refused the same days', async () => {
  const b = await R.riding({ back: 1 }), h = await w.hold(b.shop, next, { from: day(1), to: day(3), pick: '23:50', drop: '23:50' }); assert.equal((await w.pay(h.refNo, next)).status, 200);
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set pick_at = pick_at - interval '3 days', return_at = return_at - interval '3 days' where id = ${b.id}`; await tx`update shop.inventory_days set units_sold = 0 where fleet_line_id = ${b.shop.line} and day = ${day(0)}`; });
  assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, -1, 0]);
  const [late] = (await w.shopApi(b.shop, '/overview')).json.returnsDue; assert.deepEqual([late.refNo, late.clash.days, late.clash.bookings.map((x) => x.refNo)], [b.ref, [day(1)], [h.refNo]]);
  const r = await w.shopApi(b.shop, '/walk-ins', { method: 'POST', body: { model: b.shop.model, quantity: 1, from: day(0), to: day(1) } }); assert.deepEqual([r.status, r.json.error, r.json.days], [409, 'walk_in_short', [{ day: day(0), left: 0 }]]);
  assert.equal((await R.step(b, 'return')).status, 200); assert.deepEqual(await free(b.shop, [0, 1, 2]), [1, 0, 0]);
});

T('nobody recorded the hand-over either: that bike never left as far as anyone wrote down, and holds only the days booked', async () => {
  const s = await R.shopAt(1), h = await w.hold(s, next, { from: day(5), to: day(6) }); assert.equal((await w.pay(h.refNo, next)).status, 200);
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set pick_at = pick_at - interval '8 days', return_at = return_at - interval '8 days' where ref_no = ${h.refNo}`; await tx`update shop.inventory_days set units_sold = 0 where fleet_line_id = ${s.line}`; });
  assert.deepEqual(await free(s, [0, 1]), [1, 1]);
});
