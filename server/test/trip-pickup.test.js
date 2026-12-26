/* Where a trip's organiser picks the traveller up, given while booking a bike: a trip added to it, and the trip of a package. The
   organiser reads it once the booking is confirmed. Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { day, SKIP, world } from './hold-world.js';

describe('ที่พักให้ผู้จัดไปรับ', { skip: SKIP }, () => {
  let w, shop, trip;
  before(async () => { w = await world(); shop = await w.newShop({ units: 5 }); trip = await w.newTrip(shop, { seats: 20 }); await w.owner`update tour.trips set pickup = true where id = ${trip.id}`; });
  after(() => w?.close());
  const seen = async () => (await w.shopApi(shop, `/tour-bookings?day=${day(30)}`)).text;

  it('is the organiser’s to read, for a trip added to a bike booking and for a package', async () => {
    const one = await w.newUser('added'), b = await w.hold(shop, one);
    const added = await w.bookTrip(trip, one, { bikeRef: b.refNo, pickupAddress: 'โรงแรมริมน้ำ ห้อง 204' }); assert.equal(added.status, 201, added.text); assert.equal((await w.pay(b.refNo, one)).status, 200);
    const two = await w.newUser('pack');
    const p = await w.hold(shop, two, { package: { id: trip.packageId, departureId: trip.departureId, day: day(30), adults: 1, children: 0, pickupAddress: 'บ้านพักเขาหลัก 7' } }); assert.equal((await w.pay(p.refNo, two)).status, 200);
    const [kept] = await w.owner`select pickup_address from tour.bookings where customer_id = ${two.id}`; assert.equal(kept.pickupAddress, 'บ้านพักเขาหลัก 7');
    const text = await seen(); for (const place of ['โรงแรมริมน้ำ ห้อง 204', 'บ้านพักเขาหลัก 7']) assert.ok(text.includes(place), text.slice(0, 400));
  });
});
