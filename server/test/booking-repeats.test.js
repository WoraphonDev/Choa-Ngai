/* Three old bugs found while testing (6 ทดสอบ/ชุดเต็ม/คำถาม-ลูกค้า.md): a booking sent twice was made twice (ลค-08, 0089), a trip
   on a day the bike is not rented went along with it (ลค-12), and an account could be closed with a trip still to go on, or
   a booking being paid for (ลค-16). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { day, SKIP, world } from './hold-world.js';

describe('old bugs around booking', { skip: SKIP }, () => {
  let w, shop, trip;
  before(async () => { w = await world(); shop = await w.newShop({ units: 50 }); trip = await w.newTrip(shop, { seats: 50 }); });
  after(() => w?.close());
  const count = async (who) => (await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${who.id}`)[0].n;

  it('ลค-08 · the same request sent again gets the first booking, not another', async () => {
    const who = await w.newUser(), key = randomUUID(), sold = await w.sold(shop);
    const [a, b] = [await w.book(shop, who, {}, { key }), await w.book(shop, who, {}, { key })];
    assert.deepEqual([a.status, b.status], [201, 201], b.text);
    assert.equal(b.json.booking.refNo, a.json.booking.refNo);
    assert.equal(await count(who), 1);
    assert.equal(await w.sold(shop), sold + 1);
    assert.equal(b.json.booking.feePayment.expiresAt, a.json.booking.feePayment.expiresAt);   // and no more time
  });
  it('ลค-08 · two presses at the same moment: one booking', async () => {
    const who = await w.newUser(), key = randomUUID();
    const all = await Promise.all([1, 2, 3, 4].map(() => w.book(shop, who, {}, { key })));
    assert.deepEqual(all.map((r) => r.status), [201, 201, 201, 201], all.map((r) => r.text).join());
    assert.equal(new Set(all.map((r) => r.json.booking.refNo)).size, 1);
    assert.equal(await count(who), 1);
  });
  it('ลค-08 · the same key for something else is refused, and a key opens nothing of anyone else', async () => {
    const who = await w.newUser(), other = await w.newUser('other'), key = randomUUID();
    const a = await w.book(shop, who, {}, { key });
    const changed = await w.book(shop, who, { to: day(33) }, { key });
    assert.deepEqual([changed.status, changed.json.error], [409, 'request_key_used']);
    assert.equal(changed.text.includes(a.json.booking.refNo), false);
    const theirs = await w.book(shop, other, {}, { key });   // their own booking, not a look at the first
    assert.equal(theirs.status, 201, theirs.text);
    assert.notEqual(theirs.json.booking.refNo, a.json.booking.refNo);
    assert.equal((await w.api(`/bookings/${a.json.booking.refNo}`, { token: other.token })).status, 404);
    assert.equal((await w.book(shop, who, {}, { key: 'not-a-key' })).status, 422);
  });
  it('ลค-08 · a refused request keeps no key: the same one goes through once it can', async () => {
    const who = await w.newUser(), key = randomUUID(), one = await w.newShop({ units: 1 });
    const first = await w.hold(one, await w.newUser('first'));
    assert.equal((await w.book(one, who, {}, { key })).json.error, 'sold_out');
    await w.endsIn(first.refNo, 0);
    assert.equal((await w.book(one, who, {}, { key })).status, 201);
  });
  it('ลค-08 · a trip chosen with the bikes too', async () => {
    const who = await w.newUser(), key = randomUUID();
    const [a, b] = [await w.bookTrip(trip, who, {}, { key }), await w.bookTrip(trip, who, {}, { key })];
    assert.deepEqual([a.status, b.status], [201, 201], b.text);
    assert.equal(b.json.booking.ref, a.json.booking.ref);
    assert.equal((await w.owner`select count(*)::int as n from tour.bookings where customer_id = ${who.id}`)[0].n, 1);
  });

  it('ลค-12 · a trip booked with bikes is on a day they are rented, the first and last included', async () => {
    const who = await w.newUser(), bike = await w.hold(shop, who, { from: day(30), to: day(32) });
    for (const d of [day(29), day(33)]) {
      const r = await w.bookTrip(trip, who, { day: d, bikeRef: bike.refNo });
      assert.deepEqual([r.status, r.json.error], [422, 'trip_outside_rental'], d);
    }
    for (const d of [day(30), day(32)]) assert.equal((await w.bookTrip(trip, who, { day: d, bikeRef: bike.refNo })).status, 201, d);
    assert.equal((await w.bookTrip(trip, who, { day: day(40) })).status, 201);   // a trip on its own goes any day
  });

  it('ลค-16 · an account with a trip to come, or a booking being paid for, is not closed', async () => {
    const shut = (who) => w.api('/me/delete', { token: who.token, method: 'POST', body: { confirm: 'DELETE' } });
    const traveller = await w.newUser(), payer = await w.newUser(), late = await w.newUser();
    const t = await w.bookTrip(trip, traveller);
    let r = await shut(traveller);
    assert.deepEqual([r.status, r.json.error, r.json.count], [409, 'active_bookings', 1]);
    assert.equal((await w.api(`/tour-bookings/${t.json.booking.ref}/cancel`, { token: traveller.token, method: 'POST', body: {} })).status, 200);
    assert.equal((await shut(traveller)).status, 200);
    await w.hold(shop, payer);
    r = await shut(payer);
    assert.deepEqual([r.status, r.json.error], [409, 'active_bookings']);
    await w.endsIn((await w.hold(shop, late)).refNo, 0);   // nobody paid: over
    assert.equal((await shut(late)).status, 200);
  });
});
