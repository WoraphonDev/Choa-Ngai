/* What a request made, asked by the key it was sent with (GET /api/me/requests/:key): for a page that never got the answer. Two devices of one
   account may book the same shop, days and bikes. Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SKIP, world } from './hold-world.js';

describe('คำขอนี้ได้การจองใบไหน', { skip: SKIP }, () => {
  let w, shop, trip;
  before(async () => { w = await world(); shop = await w.newShop({ units: 6 }); trip = await w.newTrip(shop, { seats: 20 }); });
  after(() => w?.close());
  const key = () => crypto.randomUUID();
  const ask = async (who, k) => { const r = await w.api(`/me/requests/${k}`, { token: who.token }); assert.equal(r.status, 200, r.text); return [r.json.booking?.refNo ?? null, r.json.tourBooking?.ref ?? null]; };

  it('two devices, the same shop, days and bikes: each is told of its own', async () => {
    const who = await w.newUser('two'), phone = key(), laptop = key(), lines = [{ model: shop.model, plan: 'flex', qty: 2 }];
    const a = await w.hold(shop, who, { lines }, { key: laptop });
    assert.deepEqual(await ask(who, phone), [null, null], 'the phone’s never reached the server');
    const b = await w.hold(shop, who, {}, { key: phone });
    assert.notEqual(a.refNo, b.refNo);
    assert.deepEqual([await ask(who, laptop), await ask(who, phone), await ask(who, phone.toUpperCase())], [[a.refNo, null], [b.refNo, null], [b.refNo, null]]);
    const again = await w.book(shop, who, {}, { key: phone }); assert.equal(again.json.booking.refNo, b.refNo, 'sent again: the same booking');
  });

  it('only the account that sent it is told', async () => {
    const who = await w.newUser('mine'), other = await w.newUser('other'), k = key();
    await w.hold(shop, who, {}, { key: k });
    assert.deepEqual(await ask(other, k), [null, null]);
    assert.equal((await w.api(`/me/requests/${k}`)).status, 401);
    assert.equal((await w.api('/me/requests/nonsense', { token: who.token })).status, 422);
  });

  it('a request that was refused made nothing', async () => {
    const who = await w.newUser('refused'), k = key(), r = await w.book(shop, who, { lines: [{ model: shop.model, plan: 'flex', qty: 50 }] }, { key: k });
    assert.ok(r.status >= 400); assert.deepEqual(await ask(who, k), [null, null]);
  });

  it('waits for the one still being saved', async () => {
    const who = await w.newUser('slow'), k = key(), [r, made] = await Promise.all([w.hold(shop, who, {}, { key: k }), new Promise((ok) => { setTimeout(ok, 15); }).then(() => ask(who, k))]);
    assert.ok(made[0] === r.refNo || made[0] === null); assert.deepEqual(await ask(who, k), [r.refNo, null]);
  });

  it('a trip', async () => {
    const who = await w.newUser('trip'), k = key(), none = key(), r = await w.bookTrip(trip, who, {}, { key: k }); assert.equal(r.status, 201, r.text);
    await w.bookTrip(trip, who, { adults: 2 }, { key: key() });
    assert.deepEqual([await ask(who, k), await ask(who, none)], [[null, r.json.booking.ref], [null, null]]);
  });

  it('a move to another shop: made once, and told by its key', async () => {
    const who = await w.newUser('move'), to = await w.newShop({ units: 3 }), b = await w.hold(shop, who); assert.equal((await w.pay(b.refNo, who)).status, 200);
    await w.owner`update booking.bookings set pms_status = 'conflict', overbooked_at = now() - interval '5 hours', overbooking_deadline = now() - interval '1 hour', overbooking_escalated_at = now() where ref_no = ${b.refNo}`;
    const k = key(), move = () => w.api(`/bookings/${b.refNo}/move`, { token: who.token, method: 'POST', key: k, body: { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] } });
    const one = await move(); assert.equal(one.status, 201, one.text);
    const two = await move(); assert.deepEqual([two.status, two.json.booking.refNo], [201, one.json.booking.refNo]);
    assert.deepEqual(await ask(who, k), [one.json.booking.refNo, null]);
    assert.equal((await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${who.id}`)[0].n, 2);
  });
});
