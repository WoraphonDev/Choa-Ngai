/* What the booking fees came to, month by month (admin/reports.js), and the VAT in them (lib/booking-fee.js collected): money is
   counted on the day it came in or was written down as owed, once however often a booking moved, and VAT is of what was
   paid. Months are this one and the two before, told apart by moving paid_at. Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { day, SKIP, world } from './hold-world.js';

describe('booking fees in the report', { skip: SKIP }, () => {
  let w;
  before(async () => { w = await world(); });
  after(async () => { await w?.close(); });
  const post = (path, who, body = {}) => w.api(path, { token: who.token, method: 'POST', body });
  const at = (from, days) => ({ from: day(from), to: day(from + days), pick: '10:00', drop: '10:00' });
  const booked = async (shop) => { const who = await w.newUser('fees'), b = await w.hold(shop, who, { to: day(33) }), r = await w.pay(b.refNo, who); assert.equal(r.status, 200, r.text); return { shop, who, ref: b.refNo, id: b.id }; };
  /** new dates, and the difference paid */
  const longer = async (b, from, days) => {
    const q = at(from, days), p = (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(q)}`, { token: b.who.token })).json;
    const r = await post(`/bookings/${b.ref}/change-dates`, b.who, { ...q, expected: { totalAmount: p.totalAmount, due: p.due, freeEnds: p.freeEnds } }); if (!p.due) { assert.equal(r.status, 200, r.text); return null; }
    assert.equal(r.status, 202, r.text); const id = r.json.booking.dateChange.id, paid = await post(`/bookings/${b.ref}/change-dates/simulate-payment`, b.who, { id }); assert.equal(paid.status, 200, paid.text);
    return { id, due: p.due };
  };
  /* the middle of the month `n` before this one */
  const mid = (n) => w.owner`(date_trunc('month', now() at time zone 'Asia/Bangkok') - make_interval(months => ${n}) + interval '14 days') at time zone 'Asia/Bangkok'`;
  const paidIn = (b, n) => w.owner`update booking.booking_fees set paid_at = ${mid(n)} where booking_id = ${b.id}`;
  const changeIn = (c, n) => w.owner`update booking.date_changes set paid_at = ${mid(n)} where id = ${c.id}`;
  const report = async (q = '') => { const r = await w.adm(`/reports?range=3${q}`); assert.equal(r.status, 200, r.text); return r.json; };
  /** the last three months against `was`, oldest first: [collected, refunds] in baht */
  const grew = async (was, q) => { const now = await report(q); return now.months.map((m, i) => ['collected', 'refunds'].map((k) => Math.round(m.fees[k] - was.months[i].fees[k]))); };
  const adds = (d) => { for (const k of ['collected', 'refunds', 'net']) for (const rows of [d.months, d.byCity]) assert.equal(Math.round(rows.reduce((n, x) => n + x.fees[k], 0)), Math.round(d.totals.fees[k]), k); };

  it('90 paid last month and 60 for new dates this month: each in its own; the refund is this month\'s too, and last month stays', async () => {
    const was = await report(), b = await booked(await w.newShop({ units: 3 })); await paidIn(b, 1);
    assert.deepEqual(await grew(was), [[0, 0], [90, 0], [0, 0]]);
    const c = await longer(b, 30, 5); assert.equal(c.due, 6000);
    assert.deepEqual(await grew(was), [[0, 0], [90, 0], [60, 0]]);
    const now = (await w.read(b.ref, b.who)).cancelNow; assert.equal((await post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund: now.refund, fee: now.fee } })).status, 200);
    assert.deepEqual(await grew(was), [[0, 0], [90, 0], [60, 150]]); adds(await report());
  });

  it('moved to another shop, with a difference paid before and another after: every baht once, and all of it is the last booking\'s paid_amount', async () => {
    const [first, second, third] = [await w.newShop({ units: 3 }), await w.newShop({ units: 3 }), await w.newShop({ units: 3 })], was = await report();
    const b = await booked(first); await paidIn(b, 2); await changeIn(await longer(b, 30, 5), 1);
    const move = async (x, to) => {
      assert.equal((await w.shopApi(x.shop, `/bookings/${x.ref}/cannot-supply`, { method: 'POST', body: { reason: 'รถเสียก่อนวันรับ' } })).status, 200);
      const r = await post(`/bookings/${x.ref}/move`, x.who, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] }); assert.equal(r.status, 201, r.text); return { shop: to, who: x.who, ref: r.json.booking.refNo, id: r.json.booking.id };
    };
    const n = await move(b, second); assert.deepEqual(await grew(was), [[90, 0], [60, 0], [0, 0]]);
    const more = await longer(n, 30, 7), last = await move(n, third), paid = (await w.row(last.ref)).paidAmount / 100;
    const months = await grew(was); assert.deepEqual(months, [[90, 0], [60, 0], [more.due / 100, 0]]);
    assert.equal(months.reduce((s, [x]) => s + x, 0), paid); assert.equal(paid, 210); adds(await report());
    /* the last shop is in another city: what was paid at the first one stays in its city */
    const [other] = await w.owner`select id from catalog.cities where id <> ${first.cityId} and archived_at is null limit 1`, home = await report(`&city=${first.cityId}`), away = await report(`&city=${other.id}`);
    await w.owner`update shop.shops set city_id = ${other.id} where id = ${third.id}`;
    assert.deepEqual([await grew(home, `&city=${first.cityId}`), await grew(away, `&city=${other.id}`)], [[[0, 0], [0, 0], [0, 0]], [[0, 0], [0, 0], [0, 0]]]);
  });

  /* as booking.refund_part leaves it (0143) */
  const lower = async (b, fee, n) => {
    const [f] = await w.owner`select paid_amount, pick_at, return_at from booking.booking_fees join booking.bookings b on b.id = booking_id where booking_id = ${b.id}`;
    await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`insert into booking.fee_part_refunds (booking_id, paid_amount, fee_amount, amount, pick_was, return_was, pick_at, return_at, created_at) values (${b.id}, ${f.paidAmount}, ${fee}, ${f.paidAmount - fee}, ${f.pickAt}, ${f.returnAt}, ${f.pickAt}, ${f.returnAt}, ${mid(n)})`; });   // pretended here: no refund of a real payment stands behind it
    await w.owner`update booking.booking_fees set paid_amount = ${fee} where booking_id = ${b.id}`;
  };
  it('part of it given back for new dates: the month it was paid in keeps all of it, the part is in the month it was written down (A-0719)', async () => {
    const was = await report(), b = await booked(await w.newShop({ units: 3 })); await paidIn(b, 2);
    const c = await longer(b, 30, 5); await changeIn(c, 2); assert.deepEqual(await grew(was), [[150, 0], [0, 0], [0, 0]]);
    await lower(b, 12000, 1); assert.deepEqual(await grew(was), [[150, 0], [0, 30], [0, 0]], 'the month that is over is as it was');
    await lower(b, 9000, 0); assert.deepEqual(await grew(was), [[150, 0], [0, 30], [0, 30]]);
    const now = (await w.read(b.ref, b.who)).cancelNow; assert.equal(now.refund, 9000); assert.equal((await post(`/bookings/${b.ref}/cancel`, b.who, { expected: { refund: now.refund, fee: now.fee } })).status, 200);
    assert.deepEqual(await grew(was), [[150, 0], [0, 30], [0, 120]], 'all that came in went back, once'); adds(await report());
  });

  it('money for a booking made before the months shown still has its city in the table', async () => {
    const shop = await w.newShop({ units: 3 }), [city] = await w.owner`select c.id from catalog.cities c where c.archived_at is null and not exists (select 1 from shop.shops s join booking.bookings b on b.shop_id = s.id where s.city_id = c.id) limit 1`;
    const b = await booked(shop); await w.owner`update booking.bookings set created_at = now() - interval '200 days' where id = ${b.id}`; if (city) await w.owner`update shop.shops set city_id = ${city.id} where id = ${shop.id}`;
    adds(await report());
  });

  it('VAT is of what was paid: 90 paid and 110 worked out is 5.89, for the team as for the traveller; not paid yet, of what is due', async () => {
    await w.set('booking_fee.vat_registered', true);
    try {
      const shop = await w.newShop({ units: 3 }), b = await booked(shop); await w.owner`update shop.inventory_days set price_per_day = 45000 where fleet_line_id = ${shop.line} and day = ${day(40)}`;
      const seen = async (ref) => { const { feeAmount, vatAmount, netAmount } = (await w.adm(`/bookings/${ref}`)).json.bookingFee; return [feeAmount, vatAmount, netAmount]; };
      assert.equal(await longer(b, 40, 3), null); const row = await w.row(b.ref); assert.deepEqual([row.feeAmount, row.paidAmount], [11000, 9000]);
      assert.deepEqual(await seen(b.ref), [9000, 589, 8411]);
      const mine = (await w.read(b.ref, b.who)).bookingFee; assert.deepEqual([mine.amount, mine.vatAmount, mine.netAmount], [9000, 589, 8411]);
      const waiting = await w.hold(shop, await w.newUser('due'), { to: day(33) }); assert.deepEqual(await seen(waiting.refNo), [9000, 589, 8411]);
    } finally { await w.set('booking_fee.vat_registered', false); }
  });
});
