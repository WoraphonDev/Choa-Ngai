/* Extending a rental with free days (KickRent spec 3.1; 0099, lib/extension.js): what a traveller may ask for, who may answer,
   one end to every request however many press at once, every bike for every day or none, and not a satang of the booking moved. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { withCtx } from '../db.js';
import { clearOldRequests } from '../lib/tax-invoice.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { extendDays } from '../../src/data/extension.js';
import { day, SKIP, world } from './hold-world.js';

let w, clerk;
before(async () => { if (!SKIP) { w = await world(); clerk = await w.newUser('clerk'); } });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };

const shopAt = async (units = 1, baht = 250) => { const s = await w.newShop({ units }); await w.owner`update shop.fleet_lines set base_price_per_day = ${baht * 100} where id = ${s.line}`; return s; };
const post = (path, who, body = {}, init = {}) => w.api(path, { token: who.token, method: 'POST', body, ...init });
/** a booking of `days` whose bikes are out now: back at `clock` in `back` days. `out: false` leaves it confirmed */
const riding = async ({ shop, who, days = 3, units = 1, qty = 1, back = 1, clock = '10:00', extra = {}, out = true, before = null } = {}) => {
  shop ??= await shopAt(units); who ??= await w.newUser('more');
  const h = await w.hold(shop, who, { from: day(40), to: day(40 + days), lines: [{ model: shop.model, plan: 'flex', qty }], ...extra }), r = await w.pay(h.refNo, who); assert.equal(r.status, 200, r.text);
  const b = { shop, who, ref: h.refNo, id: h.id };
  await before?.(b);
  const [{ n }] = await w.owner`select rental_days as n from booking.bookings where id = ${b.id}`, end = `${day(back)} ${clock}:00+07`;
  await w.owner.begin(async (tx) => {
    const units = (k) => tx`update shop.inventory_days d set units_sold = units_sold + ${k * qty}::int from booking.bookings x where x.id = ${b.id} and d.fleet_line_id = ${shop.line} and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
    await units(-1); await tx`update booking.bookings set pick_at = ${end}::timestamptz - make_interval(days => ${n}), return_at = ${end}::timestamptz where id = ${b.id}`; await units(1);
  });
  if (out) { const p = await step(b, 'pickup'); assert.equal(p.status, 200, p.text); }
  return b;
};
const step = (b, name, body = {}, init = {}) => w.shopApi(b.shop, `/bookings/${b.ref}/${name}`, { method: 'POST', body, ...init });
const look = async (b, to) => w.api(`/bookings/${b.ref}/extension${to ? `?${new URLSearchParams(to)}` : ''}`, { token: b.who.token });
const at = (back, drop = '10:00') => ({ to: day(1 + back), drop });
/** asked as the page does: what it shows, agreed to */
const ask = async (b, to, init) => { const p = (await look(b, to)).json; return post(`/bookings/${b.ref}/extension`, b.who, { ...to, expected: { days: p.days ?? 1, totalAmount: p.totalAmount ?? 0 } }, init); };
const asked = async (b, n, drop) => { const r = await ask(b, at(n, drop)); assert.equal(r.status, 201, r.text); return r.json.booking.extension.waiting.id; };
const answer = (b, id, yes = true, init) => step(b, `extension/${yes ? 'accept' : 'decline'}`, { id }, init);
const extended = async (b, n, drop) => { const id = await asked(b, n, drop), r = await answer(b, id); assert.equal(r.status, 200, r.text); return id; };
const read = (b) => w.read(b.ref, b.who);
const shopRead = async (b) => (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking;
const status = async (b) => (await w.owner`select status from booking.extensions where booking_id = ${b.id} order by created_at, id`).map((x) => x.status).join(' ');
const back = async (b) => new Date(new Date((await w.owner`select return_at from booking.bookings where id = ${b.id}`)[0].returnAt).getTime() + 7 * 36e5).toISOString().slice(0, 16);
const is = (n, clock = '10:00') => `${day(1 + n)}T${clock}`;
const mails = async (b, type) => (await w.mails(b.id)).filter((m) => m.eventType === type);
const code = (r, status, error) => assert.deepEqual([r.status, r.json?.error], [status, error], r.text);
/** the calendar says what the live bookings hold, every day from today */
const stock = async (shop) => {
  const off = await w.owner`select d.day::text, d.units_sold as sold, x.held from shop.inventory_days d,
      lateral (select coalesce(sum(b.bike_count), 0)::int as held from booking.bookings b where b.shop_id = ${shop.id} and b.status in ('awaiting_payment', 'confirmed', 'picked_up') and d.day in (select booking.held_dates(b.id))) x
    where d.fleet_line_id = ${shop.line} and d.day > ${day(0)}::date and d.units_sold <> x.held`;
  assert.deepEqual([...off], []);
};
const out = async (shop, n = 7) => { const o = []; for (let i = 1; i <= n; i++) o.push(await w.sold(shop, day(i))); return o.join(''); };
/** the return time, and the request about it, `secs` from now */
const endsIn = (b, secs) => w.owner.begin(async (tx) => {
  await tx`update booking.extensions e set return_at = e.return_at - e.from_at + n.at, from_at = n.at from (select clock_timestamp() + make_interval(secs => ${secs}) as at offset 0) n where e.booking_id = ${b.id} and e.status = 'waiting'`;
  await tx`update booking.bookings b set return_at = coalesce((select from_at from booking.extensions where booking_id = b.id and status = 'waiting'), clock_timestamp() + make_interval(secs => ${secs})) where id = ${b.id}`;
});
const holding = async (id) => { let go; const gate = new Promise((r) => { go = r; }); let locked; const got = new Promise((r) => { locked = r; });
  const done = w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${id} for update`; locked(); await gate; }); await got; return async () => { go(); await done; }; };
/** all of them waiting for the booking's row at the same moment, in an order that is not theirs to choose */
const race = async (id, ...jobs) => { const release = await holding(id); const all = jobs.map((j) => j()); await new Promise((r) => setTimeout(r, 120)); await release(); return Promise.all(all); };
const flip = (n, a, b) => (n % 2 ? [a, b] : [b, a]);
const money = async (b) => (await w.owner`select to_jsonb(b) - 'return_at' - 'updated_at' - 'updated_by' - 'row_version' - 'reminded_return_at' as booking,
  (select to_jsonb(f) from booking.booking_fees f where f.booking_id = b.id) as fee, (select jsonb_agg(to_jsonb(i) order by i.id) from booking.booking_items i where i.booking_id = b.id) as items,
  (select jsonb_agg(to_jsonb(a) order by a.id) from booking.booking_addons a where a.booking_id = b.id) as addons,
  (select to_jsonb(p) from booking.plus_terms p where p.booking_id = b.id) as plus,
  (select jsonb_agg(to_jsonb(t) - 'later_booking_id' order by t.id) from booking.tax_invoices t where t.booking_id = b.id) as papers from booking.bookings b where b.id = ${b.id}`)[0];

/* ---------- asking ---------- */
T('3 days at 250: 3 free, two more are 500 at the shop and nothing of a booking fee; nothing moves until the shop says yes', async () => {
  const b = await riding(), was = await money(b), p = (await look(b, at(2))).json;
  assert.deepEqual([p.freeLeft, p.maxDays, p.days, p.totalAmount, p.bookingFee, p.shopTotal, p.closed, p.overFree, p.short], [3, 3, 2, 50000, 0, 125000, null, false, false]);
  assert.equal(await out(b.shop), '0000000'); const free = await w.free(b.shop, { from: day(1), to: day(3) });
  const r = await ask(b, at(2)); assert.equal(r.status, 201, r.text);
  assert.deepEqual([await back(b), r.json.booking.extension.waiting.days, r.json.booking.extension.freeLeft, await out(b.shop), await w.free(b.shop, { from: day(1), to: day(3) })], [is(0), 2, 3, '0000000', free], 'a request holds no bike');
  const seen = await shopRead(b); assert.deepEqual([seen.extension.waiting.days, seen.extension.waiting.totalAmount, seen.totalAmount], [2, 50000, 75000]);
  const yes = await answer(b, seen.extension.waiting.id); assert.equal(yes.status, 200, yes.text);
  const now = await read(b), e = now.extension;
  assert.deepEqual([await back(b), e.usedDays, e.freeLeft, e.amount, e.waiting, e.last, now.rentalDays, now.totalAmount, now.payTotal, now.bookingFee.amount, await out(b.shop)], [is(2), 2, 1, 50000, null, null, 3, 75000, 84000, 9000, '1100000']);
  assert.equal(new Date(e.returnWas).getTime(), Date.parse(`${day(1)}T10:00:00+07:00`));
  assert.deepEqual(await money(b), was, 'the whole of the booking, its fee, bikes and add-ons are as they were'); await stock(b.shop);
});
T('a part of a day is a whole one, across midnight too, and as many days are held as are paid for', async () => {
  for (const [clock, n, drop, days] of [['23:59', 1, '00:00', 1], ['10:00', 0, '15:00', 1], ['10:00', 1, '10:00', 1], ['10:00', 1, '10:01', 2], ['10:00', 1, '11:00', 2]]) {
    const b = await riding({ clock }), p = (await look(b, at(n, drop))).json;
    assert.deepEqual([p.days, p.totalAmount], [days, days * 25000], `${clock} → +${n} ${drop}`);
    assert.equal(extendDays(`${day(1)}T${clock}:00+07:00`, `${day(1 + n)}T${drop}:00+07:00`), days);
    await extended(b, n, drop);
    const held = (await w.owner`select held_days::text[] as d from booking.extensions where booking_id = ${b.id}`)[0].d;
    assert.deepEqual(held, Array.from({ length: days }, (_, i) => day(1 + i)), 'from the day after the last one it had'); await stock(b.shop);
    assert.equal(await back(b), is(n, drop));
  }
  /* back later in the day than it went out: that day is held and paid for already, so the first added day is the next one */
  const b = await riding({ extra: { drop: '15:00' } }); assert.equal((await money(b)).booking.rental_days, 4);
  await w.owner`update shop.inventory_days set units_sold = 0 where fleet_line_id = ${b.shop.line}`;
  await w.owner`update booking.bookings set pick_at = ${`${day(-2)} 10:00:00+07`}, return_at = ${`${day(1)} 15:00:00+07`} where id = ${b.id}`; await w.owner`update shop.inventory_days set units_sold = 1 where fleet_line_id = ${b.shop.line} and day between ${day(-2)} and ${day(1)}`;
  assert.equal(await out(b.shop, 3), '100'); await extended(b, 1, '15:00'); assert.equal(await out(b.shop, 3), '110'); await stock(b.shop);
});
T('the free days are the ones booked, over every extension, and never grow with them', async () => {
  const b = await riding();
  await extended(b, 1); assert.equal((await read(b)).extension.freeLeft, 2);
  code(await post(`/bookings/${b.ref}/extension`, b.who, { ...at(4), expected: { days: 3, totalAmount: 75000 } }), 409, 'extension_over_free');
  await extended(b, 3); const e = (await read(b)).extension; assert.deepEqual([e.usedDays, e.freeLeft, e.freeDays, e.amount], [3, 0, 3, 75000]);
  const more = await look(b, at(4)); assert.deepEqual([more.json.maxDays, more.json.overFree], [0, true]);
  code(await post(`/bookings/${b.ref}/extension`, b.who, { ...at(4), expected: { days: 1, totalAmount: 25000 } }), 409, 'extension_over_free');
  assert.equal(await back(b), is(3)); await stock(b.shop);
  const four = await riding(); code(await post(`/bookings/${four.ref}/extension`, four.who, { ...at(4), expected: { days: 4, totalAmount: 100000 } }), 409, 'extension_over_free'); assert.deepEqual([(await read(four)).extension.freeLeft, await back(four)], [3, is(0)]);
});
T('days added before the pick-up count; the cap is the one it was booked with, half days are rounded down, and none may be 0', async () => {
  const b = await riding({ before: async (x) => { const to = { from: day(40), to: day(45), pick: '10:00', drop: '10:00' }, p = (await w.api(`/bookings/${x.ref}/change-dates?${new URLSearchParams(to)}`, { token: x.who.token })).json;
    const r = await post(`/bookings/${x.ref}/change-dates`, x.who, { ...to, expected: { totalAmount: p.totalAmount, due: p.due, freeEnds: p.freeEnds } });
    if (r.status === 202) assert.equal((await post(`/bookings/${x.ref}/change-dates/simulate-payment`, x.who, { id: r.json.booking.dateChange.id })).status, 200); } });
  assert.equal((await read(b)).extension.freeLeft, 5);
  const old = await riding(), was = await w.set('booking.extend_free_times', 2);
  try {
    assert.equal((await read(old)).extension.freeLeft, 3, 'booked before the change'); assert.equal((await read(await riding())).extension.freeLeft, 6);
    await w.set('booking.extend_free_times', 1.5); const half = await riding(); assert.equal((await read(half)).extension.freeLeft, 4); assert.equal((await look(half)).json.maxDays, 4);
    await w.set('booking.extend_free_times', 0); const none = await riding(); assert.equal((await read(none)).extension.freeLeft, 0);
    code(await post(`/bookings/${none.ref}/extension`, none.who, { ...at(1), expected: { days: 1, totalAmount: 25000 } }), 409, 'extension_over_free');
    const [s] = (await w.adm('/settings')).json.settings.filter((x) => x.key === 'booking.extend_free_times'), bad = await w.adm('/settings/booking.extend_free_times', { method: 'PUT', body: { value: -1, reason: 'ทดสอบค่าติดลบ', rowVersion: s.rowVersion } });
    assert.equal(bad.status, 422, bad.text); assert.equal((await w.owner`select value from sys.settings where key = 'booking.extend_free_times'`)[0].value, 0);
  } finally { await w.set('booking.extend_free_times', was); }
});
T('the booked price and add-ons by the day, whatever the shop asks now; once-only add-ons are not asked for twice', async () => {
  const shop = await shopAt(3);
  await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${shop.id}, 'phone', 'ที่จับมือถือ', 'Phone holder', 5000, 'day'), (${shop.id}, 'box', 'กล่องท้าย', 'Box', 10000, 'rental')`;
  const b = await riding({ shop, qty: 2, extra: { addons: ['phone', 'box'] } });
  await w.owner`update shop.fleet_lines set base_price_per_day = 30000 where id = ${shop.line}`; await w.owner`update shop.addons set price = 8000 where shop_id = ${shop.id}`;
  const p = (await look(b, at(2))).json;
  assert.deepEqual([p.rentAmount, p.addonsAmount, p.totalAmount, p.bikes], [100000, 10000, 110000, 2]); assert.deepEqual(p.lines.map((l) => [l.kind, l.qty, l.perDay, l.amount]), [['bike', 2, 25000, 100000], ['addon', 1, 5000, 10000]]);
  await extended(b, 2); assert.equal(await out(shop, 3), '220'); assert.equal((await read(b)).extension.amount, 110000); await stock(shop);
});
T('who may ask, when, and for what', async () => {
  const b = await riding(), body = { ...at(1), expected: { days: 1, totalAmount: 25000 } }, path = `/bookings/${b.ref}/extension`;
  const other = await w.newUser('other'); code(await post(path, other, body), 404, 'unknown_booking'); code(await w.api(path, { token: other.token }), 404, 'unknown_booking');
  assert.equal((await w.api(path, { method: 'POST', body })).status, 401);
  code(await post(path, b.who, { ...at(0), expected: { days: 0, totalAmount: 0 } }), 422, 'extension_not_later');
  code(await post(path, b.who, { ...at(-1), expected: { days: -1, totalAmount: -25000 } }), 422, 'extension_not_later');
  assert.equal((await post(path, b.who, { ...at(1) })).status, 422, 'what the page showed is always sent');
  code(await post(path, b.who, { ...at(1), expected: { days: 1, totalAmount: 100 } }), 409, 'extension_terms');
  const conf = await riding({ out: false }), r = await post(`/bookings/${conf.ref}/extension`, conf.who, body); code(r, 409, 'extension_not_riding');
  const done = await riding(); await step(done, 'return'); code(await post(`/bookings/${done.ref}/extension`, done.who, body), 409, 'extension_not_riding');
  const off = await riding({ out: false }); await w.owner`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest' where id = ${off.id}`; code(await post(`/bookings/${off.ref}/extension`, off.who, body), 409, 'extension_not_riding');
  await w.owner`insert into shop.closures (shop_id, starts_on, ends_on, reason) values (${b.shop.id}, ${day(3)}, ${day(3)}, 'หยุด')`;
  code(await post(path, b.who, { ...at(2), expected: { days: 2, totalAmount: 50000 } }), 422, 'shop_closed'); assert.equal((await look(b, at(2))).json.closed.code, 'shop_closed');
  await w.owner`update shop.shops set close_time = '18:00' where id = ${b.shop.id}`; code(await post(path, b.who, { ...at(1, '19:00'), expected: { days: 2, totalAmount: 50000 } }), 422, 'outside_hours');
  await asked(b, 1); code(await post(path, b.who, body), 409, 'extension_waiting'); assert.equal(await status(b), 'waiting'); assert.equal(await back(b), is(0));
  await endsIn(done, -5); const late = await riding(); await endsIn(late, -5); code(await post(`/bookings/${late.ref}/extension`, late.who, body), 409, 'extension_too_late');
});
T('how far it can go: up to the day someone else has a bike, a day off sale or past the free days', async () => {
  const b = await riding(), next = await w.newUser('next');
  await w.hold(b.shop, next, { from: day(2), to: day(3) }); assert.deepEqual([(await look(b)).json.maxDays, (await look(b, at(2))).json.short], [1, true]);
  code(await post(`/bookings/${b.ref}/extension`, b.who, { ...at(2), expected: { days: 2, totalAmount: 50000 } }), 409, 'sold_out');
  const two = await riding(); await w.owner`update shop.inventory_days set stop_sell = true where fleet_line_id = ${two.shop.line} and day = ${day(3)}`; assert.equal((await look(two)).json.maxDays, 2);
});
T('sent again with the same key it is asked once, even after it was withdrawn; another body with that key is refused', async () => {
  const b = await riding(), key = crypto.randomUUID(), body = { ...at(1), expected: { days: 1, totalAmount: 25000 } }, send = (x) => post(`/bookings/${b.ref}/extension`, b.who, x, { key });
  const [one, two] = await Promise.all([send(body), send(body)]); assert.deepEqual([one.status, two.status].sort(), [200, 201]); assert.equal(await status(b), 'waiting');
  await post(`/bookings/${b.ref}/extension/withdraw`, b.who, { id: (await read(b)).extension.waiting.id }); assert.equal((await send(body)).status, 200); assert.equal(await status(b), 'withdrawn');
  code(await send({ ...body, ...at(2) }), 409, 'request_key_used');
});

/* ---------- the shop's answer ---------- */
T('anyone on the team answers, for their own shop alone; the traveller never does', async () => {
  const b = await riding(), id = await asked(b, 1), far = await shopAt();
  await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${b.shop.id}, ${clerk.id}, 'staff')`;
  code(await w.shopApi(far, `/bookings/${b.ref}/extension/accept`, { method: 'POST', body: { id } }), 404, 'unknown_extension');
  code(await w.shopApi(b.shop, `/bookings/${b.ref}/extension/accept`, { method: 'POST', body: { id }, token: b.who.token }), 403, 'not_a_member');
  const direct = (ctx, fn) => assert.rejects(withCtx(w.sql, ctx, fn), (e) => ['42501'].includes(e.code));
  await direct({ userId: b.who.id }, (tx) => tx`select booking.answer_extension(${id}, true)`); await direct({ userId: w.boss.id, shopId: far.id }, (tx) => tx`select booking.answer_extension(${id}, true)`); await direct({}, (tx) => tx`select booking.answer_extension(${id}, true)`);
  await direct({ userId: w.boss.id, shopId: b.shop.id }, (tx) => tx`select booking.withdraw_extension(${id})`); await direct({ userId: w.boss.id, shopId: b.shop.id }, (tx) => tx`select booking.ask_extension(${b.id}, now() + interval '9 days', 1, 1)`);
  for (const ctx of [{ userId: b.who.id }, { userId: w.boss.id, shopId: b.shop.id }]) {
    await direct(ctx, (tx) => tx`update booking.extensions set total_amount = 0, rent_amount = 0 where id = ${id}`); await direct(ctx, (tx) => tx`select booking.end_extension(${id}, 'accepted', 'shop')`);
    await direct(ctx, (tx) => tx`update booking.bookings set return_at = return_at + interval '1 day' where id = ${b.id}`); await direct(ctx, (tx) => tx`update booking.bookings set extend_free_times = 9 where id = ${b.id}`);
  }
  assert.equal(await status(b), 'waiting'); assert.equal((await answer(b, id, true, { token: clerk.token })).status, 200); assert.equal(await back(b), is(1));
  const c = await riding({ shop: await shopAt() }); await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${c.shop.id}, ${clerk.id}, 'staff')`;
  const no = await answer(c, await asked(c, 1), false, { token: clerk.token }); assert.deepEqual([no.status, no.json.booking.extension.last.status, await back(c), (await read(c)).extension.freeLeft], [200, 'declined', is(0), 3]);
  const open = await w.owner`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'booking' and has_function_privilege('public', p.oid, 'execute')
    and p.proname in ('ask_extension', 'answer_extension', 'withdraw_extension', 'end_extension', 'expire_extension', 'extension_plan', 'held_dates', 'rental_over', 'extensions_on_paper', 'keep_extend_terms', 'tax_can_on')`; assert.deepEqual([...open], []);
});
T('someone booked those days first: the shop cannot say yes, both hear, and the request is over with nothing changed', async () => {
  const b = await riding(), id = await asked(b, 2), next = await w.newUser('next'), o = await w.hold(b.shop, next, { from: day(2), to: day(3) });
  code(await answer(b, id), 409, 'extension_sold_out'); assert.deepEqual([await status(b), await back(b), await out(b.shop, 3), (await read(b)).extension.freeLeft], ['sold_out', is(0), '010', 3]); assert.equal((await w.row(o.refNo)).status, 'awaiting_payment');
  const [m, ...more] = await mails(b, 'email.booking_extension'); assert.deepEqual([m.payload.result, more.length], ['sold_out', 0]); await stock(b.shop);
  assert.equal((await ask(b, at(1))).status, 201, 'fewer days can be asked for');
});
T('withdrawn before the answer it is over, its days are not used, and an old page cannot answer it; answered, it cannot be withdrawn', async () => {
  const b = await riding(), id = await asked(b, 2), drop = (who, x = id) => post(`/bookings/${b.ref}/extension/withdraw`, who, { id: x });
  assert.equal((await drop(await w.newUser('other'))).status, 404); assert.equal(await status(b), 'waiting');
  const r = await drop(b.who); assert.deepEqual([r.status, r.json.booking.extension.waiting, r.json.booking.extension.freeLeft], [200, null, 3]); code(await answer(b, id), 409, 'extension_answered');
  assert.equal(await back(b), is(0)); const two = await extended(b, 1); const asks = async () => (await mails(b, 'email.shop_extension_asked')).length, each = (await asks()) / 2; code(await drop(b.who, two), 409, 'extension_answered'); assert.equal(await back(b), is(1));
  for (let i = 0; i < 3; i++) await drop(b.who, await asked(b, 2)); assert.equal(await asks(), each * 3, 'no more than three emails a day to the shop about one booking');
});
T('at the old return time an unanswered request is over at once, with nothing in the background: one email, one bell', async () => {
  const b = await riding(), id = await asked(b, 1); await endsIn(b, 0.4); await new Promise((r) => setTimeout(r, 500));
  assert.equal(await status(b), 'waiting', 'nobody has asked for anything yet');
  code(await answer(b, id), 409, 'extension_expired'); assert.equal(await status(b), 'expired');
  await Promise.all([read(b), read(b), w.worker`select booking.expire_due()`]);
  const m = await mails(b, 'email.booking_extension'); assert.deepEqual(m.map((x) => x.payload.result), ['expired']);
  assert.equal((await w.owner`select count(*)::int as n from core.notifications where user_id = ${b.who.id} and title = 'ร้านไม่ได้ตอบคำขอเช่าต่อ'`)[0].n, 1); assert.equal((await read(b)).extension.freeLeft, 3);
  /* decided by the clock after the lock, not by when it was pressed */
  const c = await riding(), cid = await asked(c, 1), was = await money(c); await endsIn(c, 0.3); const release = await holding(c.id), late = answer(c, cid); await new Promise((r) => setTimeout(r, 500)); await release();
  assert.equal((await late).status, 409); await read(c); assert.equal(await status(c), 'expired'); assert.deepEqual(await money(c), was);
});

/* ---------- at the same moment ---------- */
T('two of the team say yes at once: once, two days used', async () => {
  for (let i = 0; i < 6; i++) { const b = await riding(), id = await asked(b, 2), r = await race(b.id, () => answer(b, id), () => answer(b, id)); assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
    assert.deepEqual([await back(b), (await read(b)).extension.freeLeft, (await mails(b, 'email.booking_extension')).length], [is(2), 1, 1]); await stock(b.shop); }
});
T('two requests at once: one waits', async () => {
  for (let i = 0; i < 4; i++) { const b = await riding(), r = await race(b.id, () => ask(b, at(2)), () => ask(b, at(2))); assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]); assert.equal(await status(b), 'waiting'); }
});
T('yes and withdrawn at once: one of them', async () => {
  const seen = new Set();
  for (let i = 0; i < 8; i++) { const b = await riding(), id = await asked(b, 2); await race(b.id, ...flip(i, () => answer(b, id), () => post(`/bookings/${b.ref}/extension/withdraw`, b.who, { id })));
    const s = await status(b); seen.add(s); assert.ok(['accepted', 'withdrawn'].includes(s), s); assert.equal(await back(b), is(s === 'accepted' ? 2 : 0)); await stock(b.shop); }
});
T('yes and the last bike booked by someone else at once: one has it, and every day adds up', async () => {
  for (let i = 0; i < 10; i++) { const b = await riding(), id = await asked(b, 2), next = await w.newUser('next');
    const [a, o] = await Promise.all(i % 2 ? [answer(b, id), w.book(b.shop, next, { from: day(1), to: day(3) })] : (([x, y]) => [y, x])([w.book(b.shop, next, { from: day(1), to: day(3) }), answer(b, id)]));
    assert.deepEqual([a.status, o.status].sort(), a.status === 200 ? [200, 409] : [201, 409], `${a.text} ${o.text}`); assert.equal(await out(b.shop, 3), '110'); assert.equal(await back(b), is(a.status === 200 ? 2 : 0)); await stock(b.shop); }
});
T('yes and the bikes back at once, by the shop or by our team: returned, no request left, no bike kept', async () => {
  const seen = new Set();
  for (let i = 0; i < 8; i++) { const b = await riding(), id = await asked(b, 2), [x, y] = await race(b.id, ...flip(i, () => answer(b, id), () => step(b, 'return'))); void x; void y;
    const s = await status(b); seen.add(s); assert.ok(['accepted', 'closed'].includes(s), s); assert.equal((await w.row(b.ref)).status, 'returned'); assert.equal(await out(b.shop), '0000000'); }
  for (let i = 0; i < 4; i++) { const b = await riding(), id = await asked(b, 1); await endsIn(b, 0.25); const release = await holding(b.id), all = [answer(b, id), new Promise((r) => setTimeout(r, 300)).then(() => w.adm(`/bookings/${b.ref}/return`, { method: 'POST', body: { reason: 'ร้านไม่กดคืนรถ' } }))];
    await new Promise((r) => setTimeout(r, 450)); await release(); const [, t] = await Promise.all(all); assert.equal(t.status, 200, t.text); assert.equal((await w.row(b.ref)).status, 'returned'); assert.notEqual(await status(b), 'waiting'); assert.equal(await out(b.shop), '0000000'); }
});
T('yes and the end of its time at once: one outcome', async () => {
  for (let i = 0; i < 6; i++) { const b = await riding(), id = await asked(b, 1); await endsIn(b, 0.12); const release = await holding(b.id), all = [answer(b, id), w.worker`select booking.expire_due()`]; await new Promise((r) => setTimeout(r, 60 + i * 25)); await release(); await Promise.all(all);
    await new Promise((r) => setTimeout(r, 100)); await read(b); const s = await status(b); assert.ok(['accepted', 'expired'].includes(s), s); assert.equal((await mails(b, 'email.booking_extension')).length, 1); assert.equal((await read(b)).extension.usedDays, s === 'accepted' ? 1 : 0); assert.equal(await out(b.shop, 2), s === 'accepted' ? '10' : '00'); }
});

/* ---------- the return ---------- */
T('back on time, early or by our team: the days left are free again once, the old ones and the added ones; a request goes with it', async () => {
  const early = await riding({ back: 2 }); await extended(early, 4); assert.equal(await out(early.shop), '1111000'.replace(/^1{4}/, '1111')); assert.equal((await step(early, 'return')).status, 200); assert.equal(await out(early.shop), '0000000'); code(await step(early, 'return'), 409, 'wrong_status'); assert.equal(await out(early.shop), '0000000');
  const next = await w.newUser('next'); assert.equal((await w.book(early.shop, next, { from: day(1), to: day(5) })).status, 201); assert.equal(await out(early.shop), '1111000');
  const team = await riding(); await extended(team, 2); await endsIn(team, -60); assert.equal((await w.adm(`/bookings/${team.ref}/return`, { method: 'POST', body: { reason: 'ร้านไม่กดคืนรถ' } })).status, 200); assert.equal(await out(team.shop), '0000000');
  const waits = await riding(); await asked(waits, 2); await step(waits, 'return'); assert.deepEqual([await status(waits), (await w.row(waits.ref)).status], ['closed', 'returned']); code(await answer(waits, (await w.owner`select id from booking.extensions where booking_id = ${waits.id}`)[0].id), 409, 'extension_answered');
  const plain = await riding({ back: 3 }); assert.equal(await out(plain.shop), '1100000'); await step(plain, 'return'); assert.equal(await out(plain.shop), '1100000', 'never extended: the calendar at a return is as it always was');
});

/* ---------- the return time everywhere ---------- */
T('reminders, the forgotten return and the lists follow the new return time, though the old one was reminded of', async () => {
  const b = await riding(), rem = createReminders({ worker: w.worker, log: { error() {} } }), pass = () => rem.runOnce(), told = async () => (await mails(b, 'email.booking_reminder_return')).length;
  const today = async (d) => (await w.shopApi(b.shop, '/overview')).json.returnsDue.some((x) => x.refNo === b.ref && x.toDay === d);
  await w.owner`update booking.bookings set reminded_return_at = now() where id = ${b.id}`; const id = await asked(b, 1); await answer(b, id);
  assert.equal((await w.owner`select reminded_return_at from booking.bookings where id = ${b.id}`)[0].remindedReturnAt, null); assert.equal(await today(day(1)), false);
  await pass(); assert.equal(await told(), 0, 'not a day ahead of the new one'); await endsIn(b, 5 * 3600); await pass(); await pass(); assert.equal(await told(), 1);
  await endsIn(b, -25 * 3600); await pass(); await pass(); assert.equal(new Set((await mails(b, 'email.shop_return_overdue')).map((m) => m.payload.to)).size, (await mails(b, 'email.shop_return_overdue')).length); assert.ok((await mails(b, 'email.shop_return_overdue')).length > 0);
  const c = await riding({ back: 1 }); await extended(c, 1); const list = async (to) => (await w.shopApi(c.shop, `/bookings?from=${to}`)).json.bookings.length; assert.deepEqual([await list(day(2)), await list(day(3))], [1, 0]);
  const adm = (await w.adm(`/bookings/${c.ref}`)).json; assert.deepEqual([adm.extensions.map((x) => [x.status, x.days, x.totalAmount]), adm.booking.extension.amount], [[['accepted', 1, 25000]], 25000]);
});
T('the emails: one each, in the reader’s language, and the shop’s never say a booking fee', async () => {
  const en = await w.newUser('eng', { language: 'en' }), b = await riding({ who: en }); await extended(b, 2);
  const [g, ...again] = await mails(b, 'email.booking_extension'); assert.equal(again.length, 0); const m = render(g.eventType, g.payload, SITE); assert.match(m.text, /Your rental is extended/); assert.match(m.text, /฿500/); assert.ok(!/[฀-๿]/.test(m.text.replace(/ร้าน \S+|฿/g, '')), m.text);
  for (const type of ['email.shop_extension_asked', 'email.shop_extended']) { const all = await mails(b, type); assert.equal(all.length, new Set(all.map((x) => x.payload.to)).size); assert.ok(all.length > 0, type);
    const text = render(type, all[0].payload, SITE).text; assert.match(text, /฿500/); assert.match(text, /1,250/); assert.ok(!/ค่าจอง|฿90\b|฿840/.test(text), text); assert.ok(!/bookingFee|feePaid|payTotal/i.test(JSON.stringify(all[0].payload))); assert.ok(render(type, { ...all[0].payload, lang: 'en' }, SITE).text.includes('Collect at the shop')); }
  const events = JSON.stringify(await w.owner`select before, after, amount_change from booking.booking_events where booking_id = ${b.id}`); assert.ok(!/fee/i.test(events), events);
  assert.ok(!/bookingFee|payTotal|feePayment/.test(JSON.stringify(await shopRead(b))));
  const bell = await w.owner`select title, event from core.notifications where shop_id = ${b.shop.id} and event = 'booking_extension'`; assert.equal(bell.length, 1); assert.match(bell[0].title, /ขอเช่าต่อ 2 วัน/);
  await step(b, 'return'); await w.owner`insert into shop.notify_prefs (shop_id, user_id, event, email, bell) values (${b.shop.id}, ${w.boss.id}, 'booking_extension', false, false)`;
  const quietOne = await riding({ shop: b.shop }); await asked(quietOne, 1); assert.ok((await mails(quietOne, 'email.shop_extension_asked')).every((x) => x.payload.to !== w.boss.email)); assert.equal((await w.owner`select count(*)::int as n from core.notifications where shop_id = ${b.shop.id} and event = 'booking_extension'`)[0].n, 1);
});
T('switched off: no new request, by the page or straight to the server; the one waiting is answered and the added days stay', async () => {
  const one = await riding(), two = await riding(), id = await asked(one, 1); await extended(two, 1); await w.set('booking.extend_open', false);
  try {
    assert.equal((await read(two)).extendOpen, false); code(await ask(two, at(2)), 409, 'extension_off'); assert.equal((await look(two)).json.open, false);
    await assert.rejects(withCtx(w.sql, { userId: two.who.id }, (tx) => tx`select booking.ask_extension(${two.id}, ${`${day(3)} 10:00:00+07`}, 1, 25000)`), /extension_off/);
    assert.deepEqual([(await read(two)).extension.amount, await back(two)], [25000, is(1)]); assert.equal((await answer(one, id)).status, 200);
  } finally { await w.set('booking.extend_open', true); }
  assert.equal((await ask(two, at(2))).status, 201);
  const support = await w.newUser('support'); await w.owner`insert into core.platform_staff (user_id, role) values (${support.id}, 'support')`; code(await w.adm('/settings/booking.extend_open', { token: support.token, method: 'PUT', body: { value: false, reason: 'ทดสอบสิทธิ์', rowVersion: 1 } }), 403, 'admin_only');
});
T('A-0543, S-0498: the commission, the plus of it and the shop’s bill are of the booking alone; the added rent has a column of its own', async () => {
  const b = await riding(); await w.owner`insert into booking.plus_terms (shop_id, booking_id, rate, base_amount) select ${b.shop.id}, ${b.id}, 0.03, base_amount from booking.booking_fees where booking_id = ${b.id} on conflict (booking_id) do update set rate = 0.03`;
  const was = await money(b); await extended(b, 2); await step(b, 'return'); const now = await money(b); assert.deepEqual(now.plus, was.plus);
  assert.deepEqual([now.booking.commission_amount, now.booking.total_amount, now.fee], [was.booking.commission_amount, 75000, was.fee]); assert.equal(now.booking.commission_amount, 9000);
  const month = day(0).slice(0, 7), r = (await w.shopApi(b.shop, `/commission-report?month=${month}`)).json.rows[0]; assert.deepEqual([r.commission, r.plus, r.extended, r.bookings], [9000, 2250, 50000, 1], 'plus is 22.50, of the 750 it was booked for');
  const o = (await w.shopApi(b.shop, '/overview')).json; assert.equal(Number(o.extended30d), 50000);
  await w.owner`update booking.bookings set returned_at = date_trunc('month', now()) - interval '3 days' where id = ${b.id}`;
  const last = new Date(Date.now() + 7 * 36e5); last.setUTCDate(0); const d = await w.adm('/charge-drafts', { method: 'POST', body: { shopId: b.shop.id, month: last.toISOString().slice(0, 7) } }); assert.equal(d.status, 201, d.text);
  const [bill] = await w.owner`select commission, plus_fee, booking_count from pay.shop_charge_drafts where id = ${d.json.id}`; assert.deepEqual([bill.commission, bill.plusFee, bill.bookingCount], [9000, 2250, 1]); assert.equal(Number((await w.adm(`/shops/${b.shop.id}/page`)).json.kpi.extended), 50000);
});

T('A-0522: a shop that takes the bike back by the new time is on time, and it is one rental (booking.shop_rentals)', async () => {
  const b = await riding(), rental = () => w.owner`select due_at, returned_at, not_back from booking.shop_rentals where shop_id = ${b.shop.id}`; await extended(b, 2);
  let [r, ...more] = await rental(); assert.deepEqual([more.length, new Date(r.dueAt).getTime(), r.notBack], [0, Date.parse(`${day(3)}T10:00:00+07:00`), true]);
  /* back two days after the time it was booked with, on the new one: 48 hours late by the old time, which counts as late, and not by the new */
  await step(b, 'return'); await w.owner`update booking.bookings set pick_at = now() - interval '6 days', return_at = now() - interval '1 day', returned_at = now() - interval '1 day' where id = ${b.id}`; await w.owner`update booking.extensions set from_at = now() - interval '3 days', return_at = now() - interval '1 day' where booking_id = ${b.id}`;
  [r, ...more] = await rental(); assert.deepEqual([more.length, r.notBack, +r.returnedAt <= +r.dueAt], [0, false, true]);
  const n = (await w.adm(`/shops/${b.shop.id}/badge`)).json.numbers; assert.deepEqual([n.returnsDue, n.returnsOk], [1, 1]);
});

/* ---------- the tax invoice ---------- */
const BUYER = { type: 'person', name: 'สมชาย ใจดี', taxId: '', email: 'tax@example.com', address: { houseNo: '99', moo: '', building: '', soi: '', road: 'ถนนพระราม 1', province: 'กรุงเทพมหานคร', district: 'ปทุมวัน', subdistrict: 'ปทุมวัน', postcode: '10330' } };
const vatShop = async () => { const s = await shopAt();
  await w.owner`insert into shop.business_profiles (shop_id, entity_type, legal_name, tax_id, branch_code, house_no, subdistrict, district, province, postcode) values (${s.id}, 'company', 'บริษัท ร้านต่อ จำกัด', '0105556012341', '00000', '12', 'สุเทพ', 'เมืองเชียงใหม่', 'เชียงใหม่', '50200')`;
  await w.owner`insert into shop.vat_registrations (shop_id, registered_on, status, doc_key, doc_name, doc_mime, doc_size, doc_sha256, submitted_at, verified_by, verified_at)
    values (${s.id}, ${day(-300)}, 'approved', ${`private/shops/${s.id}/${crypto.randomUUID()}.pdf`}, 'vat.pdf', 'application/pdf', 1, repeat('a', 64), now(), ${w.boss.id}, now())`; return s; };
const issue = async (b, no, more = {}) => { const list = (await w.shopApi(b.shop, '/tax-invoices')).json.items.filter((x) => x.refNo === b.ref && x.state === 'todo'); assert.equal(list.length, 1, JSON.stringify((await w.shopApi(b.shop, '/tax-invoices')).json)); const t = (await w.shopApi(b.shop, `/tax-invoices/${list[0].id}`)).json; assert.equal(Number(list[0].total), t.doc.total);
  const form = new FormData(); form.append('data', JSON.stringify({ docNo: no, issuedOn: t.maxOn, rowVersion: t.rowVersion, total: t.doc.total, ...more })); const res = await w.app.request(`/api/partner/tax-invoices/${t.id}/issue`, { method: 'POST', headers: { authorization: `Bearer ${w.boss.token}`, 'x-shop-id': b.shop.id }, body: form }); return { status: res.status, json: await res.json(), id: t.id }; };
const put = (b, path = '') => w.api(`/bookings/${b.ref}/tax-invoice${path}`, { token: b.who.token, method: 'PUT', body: BUYER });
T('not issued yet: one paper with the added days on lines of their own; issued: a second for them alone, and the first as it was to the letter', async () => {
  const b = await riding({ shop: await vatShop() }); assert.equal((await put(b)).status, 200); await extended(b, 1);
  const p = (await w.api(`/bookings/${b.ref}/tax-invoice`, { token: b.who.token })).json.doc; assert.deepEqual([p.total, p.items.map((i) => [i.kind, i.amount]), p.period.days], [100000, [['bike', 75000], ['bike_more', 25000]], 4]);
  code(await put(b, '/later'), 409, 'tax_invoice_nothing_new');
  const one = await issue(b, 'A-1'); assert.equal(one.status, 200, JSON.stringify(one.json)); assert.deepEqual([one.json.doc.total, one.json.doc.base + one.json.doc.vat, 'extensions' in one.json.doc], [100000, 100000, false]);
  const first = async () => (await w.owner`select to_jsonb(t) as t from booking.tax_invoices t where t.id = ${one.id}`)[0].t, was = await first(), rows = await money(b);
  code(await put(b, '/later'), 409, 'tax_invoice_nothing_new'); await extended(b, 3); assert.equal((await w.api(`/bookings/${b.ref}/tax-invoice/later`, { token: b.who.token })).json.amount, 50000);
  const later = await put(b, '/later'); assert.equal(later.status, 200, later.text); assert.deepEqual([later.json.papers[0].request.state, later.json.papers[0].doc.total, later.json.papers[0].doc.items.map((i) => i.kind)], ['todo', 50000, ['bike_more']]);
  const two = await issue(b, 'A-2'); assert.deepEqual([two.status, two.json.doc.total, two.json.doc.deposit, two.json.later], [200, 50000, 0, true]); assert.deepEqual(await first(), was); assert.deepEqual(await money(b), rows);
  code(await put(b, '/later'), 409, 'tax_invoice_nothing_new'); assert.equal((await read(b)).laterTaxInvoices.length, 1); assert.equal((await read(b)).taxInvoice.docNo, 'A-1');
  assert.deepEqual((await w.owner`select tax_invoice_id from booking.extensions where booking_id = ${b.id} order by created_at`).map((x) => x.taxInvoiceId), [one.id, two.id]);
  /* on one paper only, whatever asks: the database refuses a second */
  await assert.rejects(w.owner`insert into booking.tax_invoices (shop_id, later_booking_id, buyer_type, buyer_name, house_no, subdistrict, district, province, postcode, email) values (${b.shop.id}, ${b.id}, 'person', 'ซ้ำ ซ้ำ', '1', 'ก', 'ข', 'ค', '10330', 'a@b.co') returning id`.then(async ([t]) => w.owner`update booking.tax_invoices set status = 'issued', doc_no = 'A-3', issued_on = current_date, issued_at = now(), source = 'form', base_amount = 1, vat_amount = 49999, total_amount = 50000, open_token_hash = repeat('a', 64),
    snapshot = ${w.owner.json({ extensions: [(await w.owner`select id from booking.extensions where booking_id = ${b.id} order by created_at desc limit 1`)[0].id] })} where id = ${t.id}`), /extension_on_paper/);
});
/* the rent of the added days in whole baht (0101): the booked price per day is an average after the long-stay discount */
const priced = (shop, satang) => riding({ shop, before: (b) => w.owner`update booking.booking_items set price_per_day = ${satang} where booking_id = ${b.id}` });
T('the price per day of added days is whole baht, half a baht up: 7 days for 1,620 then 2 more are 231 × 2 = 462', async () => {
  const shop = await shopAt(); await w.owner`insert into shop.long_stay_discounts (shop_id, min_days, discount_pct, label_th) values (${shop.id}, 7, 10, 'รายสัปดาห์')`;
  await w.owner`update shop.inventory_days set price_per_day = 27500 where fleet_line_id = ${shop.line} and day in (${day(45)}::date, ${day(46)}::date)`;   // 5 × 250 + 2 × 275 = 1,800, less 10%
  const b = await riding({ shop, days: 7 }), own = await w.owner`select b.total_amount, i.price_per_day from booking.bookings b join booking.booking_items i on i.booking_id = b.id where b.id = ${b.id}`; assert.deepEqual([own[0].totalAmount, own[0].pricePerDay], [162000, 23143]);
  const p = (await look(b, at(2))).json; assert.deepEqual([p.totalAmount, p.rentAmount, p.lines.map((l) => [l.perDay, l.qty, l.amount])], [46200, 46200, [[23100, 1, 46200]]]);
  code(await post(`/bookings/${b.ref}/extension`, b.who, { ...at(2), expected: { days: 2, totalAmount: 46286 } }), 409, 'extension_terms'); await extended(b, 2);
  assert.deepEqual([(await read(b)).extension.amount, (await shopRead(b)).extension.amount, (await read(b)).totalAmount], [46200, 46200, 162000]);
  for (const [satang, perDay] of [[23150, 23200], [23149, 23100], [25000, 25000], [25001, 25000], [24999, 25000]]) { const x = (await look(await priced(await shopAt(), satang), at(3))).json; assert.deepEqual([x.lines[0].perDay, x.totalAmount], [perDay, perDay * 3], String(satang)); }
});
T('two models and an add-on by the day: every line is its price × how many × days, on the paper and in the emails too, and the lines add up', async () => {
  const shop = await vatShop(); await w.owner`update shop.fleet_lines set units = 3 where id = ${shop.line}`; await w.owner`update shop.inventory_days set units_total = 3 where fleet_line_id = ${shop.line}`;
  const [{ id: two }] = await w.owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${shop.id}, id, 2, 30000 from catalog.bike_models where code = 'click125' returning id`; await w.owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${shop.id}, ${two}, d::date, 2 from generate_series(current_date - 1, current_date + 200, interval '1 day') d`;
  await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${shop.id}, 'phone', 'ที่จับมือถือ', 'Phone holder', 4950, 'day')`;
  const b = await riding({ shop, qty: 2, extra: { addons: ['phone'], lines: [{ model: 'scoopy', plan: 'flex', qty: 2 }, { model: 'click125', plan: 'flex', qty: 1 }] }, before: (x) => w.owner`update booking.booking_items set price_per_day = case when fleet_line_id = ${two} then 30050 else 23143 end where booking_id = ${x.id}` });
  await put(b); await extended(b, 2);
  const want = [['bike', 23100, 2, 92400], ['bike', 30100, 1, 60200], ['addon', 5000, 1, 10000]], [e] = await w.owner`select lines, rent_amount, addons_amount, total_amount from booking.extensions where booking_id = ${b.id}`;
  assert.deepEqual(e.lines.map((l) => [l.kind, l.perDay, l.qty, l.amount]).sort((x, y) => y[3] - x[3]), want); assert.deepEqual([e.rentAmount, e.addonsAmount, e.totalAmount], [152600, 10000, 162600]);
  const { doc } = (await w.api(`/bookings/${b.ref}/tax-invoice`, { token: b.who.token })).json, more = doc.items.filter((i) => i.kind.endsWith('_more')); assert.deepEqual(more.map((i) => [i.price, i.qty, i.amount]).sort((x, y) => y[2] - x[2]), [[46200, 2, 92400], [60200, 1, 60200], [10000, 1, 10000]]);
  assert.equal(doc.items.reduce((n, i) => n + i.amount, 0) - (doc.discount || 0), doc.total); assert.equal((await issue(b, 'R-1')).status, 200);
  const mails = (await w.mails(b.id)).filter((m) => ['email.booking_extension', 'email.shop_extended'].includes(m.eventType)); assert.equal(new Set(mails.map((m) => m.eventType)).size, 2); for (const m of mails) assert.match(render(m.eventType, m.payload, SITE).text, /1,626(?!\.)/, m.eventType);
});
T('a request made before the rounding keeps the sum its traveller agreed to when the shop says yes', async () => {
  const b = await priced(await vatShop(), 23143), id = await asked(b, 2); await put(b);
  await w.owner`update booking.extensions set lines = jsonb_set(jsonb_set(lines, '{0,perDay}', '23143'), '{0,amount}', '46286'), rent_amount = 46286, total_amount = 46286 where id = ${id}`;
  assert.equal((await shopRead(b)).extension.waiting.totalAmount, 46286); assert.equal((await answer(b, id)).status, 200); assert.equal((await read(b)).extension.amount, 46286);
  const paper = await issue(b, 'R-2'); assert.deepEqual([paper.status, paper.json.doc.total, paper.json.doc.items.at(-1).amount], [200, 121286, 46286]);
});
T('an extension agreed to while the shop looks at the paper: it is shown again, never issued for another sum', async () => {
  const b = await riding({ shop: await vatShop() }); await put(b); code(await issue(b, 'B-1', { total: 74900 }), 409, 'changed'); await extended(b, 1); code(await issue(b, 'B-1', { total: 75000 }), 409, 'changed'); assert.equal((await issue(b, 'B-1')).status, 200);
  for (let i = 0; i < 4; i++) { const c = await riding({ shop: await vatShop() }); await put(c); const id = await asked(c, 1), [r, a] = await race(c.id, ...flip(i, () => issue(c, `C-${i}`), () => answer(c, id))).then((x) => flip(i, ...x)); assert.equal(a.status, 200, a.text);
    const [t] = await w.owner`select status, total_amount from booking.tax_invoices where booking_id = ${c.id}`, [e] = await w.owner`select tax_invoice_id from booking.extensions where booking_id = ${c.id}`; if (r.status === 200) assert.equal(Number(t.totalAmount), e.taxInvoiceId ? 100000 : 75000); else assert.equal(t.status, 'requested'); }
});
T('the second request: taken back with its details, and cleared with the others long after', async () => {
  const b = await riding({ shop: await vatShop() }); await put(b); await issue(b, 'D-1'); await extended(b, 1); await put(b, '/later'); const gone = await w.api(`/bookings/${b.ref}/tax-invoice/later`, { token: b.who.token, method: 'DELETE' }); assert.deepEqual([gone.status, gone.json.papers, gone.json.amount], [200, [], 25000]);
  await put(b, '/later'); await step(b, 'return'); await w.owner`update booking.bookings set returned_at = now() - interval '91 days' where id = ${b.id}`; await clearOldRequests(w.worker); assert.equal((await w.owner`select count(*)::int as n from booking.tax_invoices where later_booking_id = ${b.id} and archived_at is null`)[0].n, 0); assert.equal((await w.owner`select buyer_name from booking.tax_invoices where booking_id = ${b.id}`)[0].buyerName, BUYER.name);
});

/* ---------- what came with it ---------- */
T('a change of dates that ran out of time counts with the holds that did: five in a day stop both, not a change that costs nothing nor the same press sent again', async () => {
  const who = await w.newUser('count'), shop = await shopAt(9), pay = async (n) => { const h = await w.hold(shop, who, { from: day(n), to: day(n + 3) }); await w.pay(h.refNo, who); return { ref: h.refNo, id: h.id, who, shop }; };
  const b = await pay(50), wants = async (from, days, init) => { const to = { from: day(from), to: day(from + days), pick: '10:00', drop: '10:00' }, p = (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(to)}`, { token: who.token })).json; return post(`/bookings/${b.ref}/change-dates`, who, { ...to, expected: { totalAmount: p.totalAmount, due: p.due, freeEnds: p.freeEnds } }, init); };
  const key = crypto.randomUUID(); let first;
  for (let i = 0; i < 5; i++) { const r = await wants(50, 10, i ? {} : { key }); assert.equal(r.status, 202, r.text); first ??= r; if (i === 2) { await post(`/bookings/${b.ref}/change-dates/cancel`, who); const again = await wants(50, 10); assert.equal(again.status, 202, 'given up is not counted'); }
    await w.owner`update booking.date_changes set expires_at = clock_timestamp() - interval '1 second' where booking_id = ${b.id} and status = 'awaiting_payment'`; await read(b); }
  code(await wants(50, 10), 409, 'too_many_expired_holds'); code(await w.book(shop, who, { from: day(80), to: day(81) }), 409, 'too_many_expired_holds'); assert.equal((await wants(52, 3)).status, 200, 'nothing more to pay holds no bike');
  void first; const to = { from: day(50), to: day(60), pick: '10:00', drop: '10:00' }; assert.equal((await post(`/bookings/${b.ref}/change-dates`, who, { ...to, expected: { totalAmount: 250000, due: 21000, freeEnds: false } }, { key })).status, 200);
});
T('what a change of dates says was saved is only what renting again saved', async () => {
  const shop = await shopAt(), who = await w.newUser('saved'), h = await w.hold(shop, who, { from: day(40), to: day(43) }); await w.pay(h.refNo, who); await w.owner`update shop.inventory_days set price_per_day = 45000 where fleet_line_id = ${shop.line} and day = ${day(50)}`;
  const p = (await w.api(`/bookings/${h.refNo}/change-dates?${new URLSearchParams({ from: day(50), to: day(53), pick: '10:00', drop: '10:00' })}`, { token: who.token })).json; assert.deepEqual([p.totalAmount, p.bookingFee.amount, p.bookingFee.saved, p.due], [95000, 9000, 0, 0]);
});

T('the overview tells the shop who waits for an answer: its own only, the first to run out first, no phone, and gone once answered', async () => {
  const shop = await shopAt(3), other = await shopAt(1), waiting = async (s = shop) => { const r = await w.shopApi(s, '/overview'); assert.equal(r.status, 200, r.text); return r.json.extensionsWaiting; };
  const late = await riding({ shop, back: 2 }), soon = await riding({ shop, back: 1 }), quiet = await riding({ shop, back: 1 });
  assert.deepEqual(await waiting(), []);
  const idLate = await asked(late, 2), idSoon = await asked(soon, 1);
  const list = await waiting();
  assert.deepEqual(list.map((x) => x.refNo), [soon.ref, late.ref]);
  assert.ok(!list.some((x) => x.refNo === quiet.ref));
  const b = (await w.read(soon.ref, soon.who));
  assert.deepEqual([list[0].days, list[0].answerBy, list[0].returnAt], [b.extension.waiting.days, b.returnAt, b.extension.waiting.returnAt]);
  assert.equal(list[0].guest, 'สมชาย ใจดีมาก');
  assert.doesNotMatch(JSON.stringify(list), /0898765432|@example/);
  assert.deepEqual(await waiting(other), []);
  /* the same ones the list of bookings marks "ขอเช่าต่อ รอตอบ" */
  const marked = (await w.shopApi(shop, '/bookings?detail=1')).json.bookings.filter((x) => x.extension?.waiting).map((x) => x.refNo);
  assert.deepEqual(new Set(marked), new Set(list.map((x) => x.refNo)));
  assert.equal((await answer(soon, idSoon)).status, 200); assert.deepEqual((await waiting()).map((x) => x.refNo), [late.ref]);
  assert.equal((await answer(late, idLate, false)).status, 200); assert.deepEqual(await waiting(), []);
});
