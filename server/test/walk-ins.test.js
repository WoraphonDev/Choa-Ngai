/* เช่าหน้าร้าน (0160, KickRent spec 3.16): a bike rented at the counter is taken off the site for its days and no others, comes back when the shop says so and not by
   itself, and one that is late holds today and tomorrow with no job having run. The last bike goes to one of two who press at the same moment. A bike is out on
   one rental at a time, whichever way it went. Staff may do all of it, another shop none of it, and no money, review or badge moves.
   Against a real database, each shop of its own (hold-world.js); skipped without one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createStorage } from '../lib/storage.js';
import { closeShops } from '../lib/shop-closing.js';
import { walkInReminders } from '../lib/walk-ins.js';
import { SKIP, day, world } from './hold-world.js';

let w, dir, png, guest, clerk;
before(async () => {
  if (SKIP) return;
  dir = await mkdtemp(join(tmpdir(), 'cn-walk-'));
  w = await world({ storage: createStorage({ dir }) });
  png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 40, g: 120, b: 90 } } }).png().toBuffer();
  guest = await w.newUser('walk'); clerk = await w.newUser('clerk');
});
after(async () => { await w?.close(); if (dir) await rm(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);

/** a shop with `units` bikes on record, and a member of staff: neither owner nor manager */
const shopOf = async (units = 5) => {
  const s = await w.newShop({ units });
  await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${s.id}, ${clerk.id}, 'staff')`;
  s.bikes = (await w.owner`insert into shop.bikes (shop_id, fleet_line_id, plate_no, plate_province, odometer_km)
    select ${s.id}, ${s.line}, '9วก ' || (1000 + n), 'เชียงใหม่', 100 from generate_series(1, ${units}::int) n returning id, plate_no`).map((k) => k.id);
  return s;
};
const at = (s, path, { who = clerk, ...init } = {}) => w.api(`/partner${path}`, { token: who.token, shop: s.id, ...init });
const post = (s, path, body = {}, more = {}) => at(s, path, { method: 'POST', body, ...more });
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text); return r.json; };
const no = (r, status, error) => { assert.deepEqual([r.status, r.json?.error], [status, error], r.text); return r.json; };
const add = (s, from = 0, to = from + 3, quantity = 1, more = {}) => post(s, '/walk-ins', { model: s.model, quantity, from: day(from), to: day(to), ...more });
const made = async (...a) => ok(await add(...a), 201).walkIn;
/** what a traveller is told is left, day by day: the shop's page asked for one day at a time */
const left = async (s, days) => { const out = []; for (const d of days) out.push(ok(await w.api(`/shops/${s.slug}?from=${day(d)}&to=${day(d + 1)}&pick=23:50&drop=23:50`)).lines[0].left); return out; };
/** and what the database counts, negative when more is promised than there is */
const free = async (s, days) => (await w.owner`select shop.units_free(i) as n from shop.inventory_days i where fleet_line_id = ${s.line} and day = any(${days.map(day)}::date[]) order by day`).map((x) => x.n);
const walkin = async (s, days) => (await w.owner`select units_walkin as n from shop.inventory_days where fleet_line_id = ${s.line} and day = any(${days.map(day)}::date[]) order by day`).map((x) => x.n);
const photo = async (s, path, stage, slot, side, who = clerk) => {
  const fd = new FormData();
  fd.append('file', new Blob([png], { type: 'image/png' }), `${side}.png`); fd.append('stage', stage); fd.append('slot', String(slot)); fd.append('side', side);
  const r = await w.app.request(`/api/partner${path}/photos`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${who.token}`, 'x-shop-id': s.id } });
  return { status: r.status, json: await r.json() };
};
const sides = async (s, path, slots) => { for (const slot of slots) for (const side of ['front', 'back', 'left', 'right']) assert.equal((await photo(s, path, 'out', slot, side)).status, 201); };
const record = (bikes, more = {}) => ({ docs: ['id_card', 'licence_th'], depositMethod: 'cash', depositAmount: 300000, bikes: bikes.map((bikeId, slot) => ({ slot, bikeId, odometerKm: 1000, fuel: 4, marks: null })), ...more });
const out = async (s, x, bikes = s.bikes.slice(0, x.quantity), more) => { await sides(s, `/walk-ins/${x.id}`, bikes.map((_, i) => i)); return ok(await post(s, `/walk-ins/${x.id}/out`, { handover: record(bikes, more) })).walkIn; };
const back = (s, x, slots = [0], more = {}) => post(s, `/walk-ins/${x.id}/return`, { handover: { bikes: slots.map((slot) => ({ slot, odometerKm: 1100, fuel: 4, damage: null })), fuelCharge: 0, lateCharge: 0, damageCharge: 0, depositReturned: 300000, ...more } });
/** move a rental that is out `n` days into the past, days and times together, as if they had gone by: nothing runs in between */
const pass = (x, n) => w.owner.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`update shop.walk_ins set from_day = from_day - ${n}::int, to_day = to_day - ${n}::int, out_at = out_at - make_interval(days => ${n}), return_at = return_at - make_interval(days => ${n}) - interval '1 minute' where id = ${x.id}`;
  await tx`update booking.booking_handovers set out_at = out_at - make_interval(days => ${n}) where walk_in_id = ${x.id}`;
  await tx`select shop.walk_in_sync(fleet_line_id, array(select (now() at time zone 'Asia/Bangkok')::date - 1 + g from generate_series(0, 120) g)) from shop.walk_ins where id = ${x.id}`;
});
const paid = async (s, from, to = from + 1, qty = 1) => { const h = await w.hold(s, guest, { from: day(from), to: day(to), pick: '23:50', drop: '23:50', lines: [{ model: s.model, plan: 'flex', qty }] }); ok(await w.pay(h.refNo, guest)); return h.refNo; };

T('5 bikes, 1 written down for 3 days: travellers see 4 on those days and 5 on the others', async () => {
  const s = await shopOf(5);
  assert.deepEqual(await left(s, [1, 2, 3, 4, 5]), [5, 5, 5, 5, 5]);
  const x = await made(s, 2, 5, 1, { note: ' ลูกค้าโทรมา ' });
  assert.deepEqual([x.status, x.quantity, x.fromDay, x.toDay, x.note, x.open, x.late, x.createdBy], ['booked', 1, day(2), day(5), 'ลูกค้าโทรมา', 1, false, 'clerk T.']);
  assert.deepEqual(await left(s, [1, 2, 3, 4, 5]), [5, 4, 4, 4, 5]);   // the return day is free, as a booking's is
  const m = ok(await at(s, `/walk-ins/free?from=${day(1)}&to=${day(4)}`)).models[0];
  assert.deepEqual([m.model, m.units, m.left, m.days.map((d) => d.left)], [s.model, 5, 4, [5, 4, 4]]);
});

T('too few bikes on some days: which days, how many are left, and nothing is saved', async () => {
  const s = await shopOf(3);
  await made(s, 3, 5, 2); await w.hold(s, guest, { from: day(4), to: day(5) });   // a traveller has 15 minutes to pay: that bike is not free
  const r = no(await add(s, 2, 6, 2), 409, 'walk_in_short');
  assert.deepEqual(r.days, [{ day: day(3), left: 1 }, { day: day(4), left: 0 }]);
  assert.deepEqual(await free(s, [2, 3, 4, 5]), [3, 1, 0, 3]);
  assert.equal(ok(await at(s, '/walk-ins')).walkIns.length, 1);
});

T('the days: from today to 365 ahead, 1 to 90 long, a real model of this shop, 1 to 50 bikes', async () => {
  const s = await shopOf(1);
  no(await add(s, -1, 1), 409, 'bad_period'); no(await add(s, 366, 367), 409, 'bad_period'); no(await add(s, 1, 1), 409, 'bad_period'); no(await add(s, 1, 92), 409, 'bad_period'); no(await add(s, 1, 2, 0), 422, 'invalid');
  no(await add(s, 1, 2, 1, { model: 'xmax300' }), 404, 'unknown_model');
  no(await add(s, 199, 203), 409, 'walk_in_short');   // past the end of this shop's calendar
  assert.equal((await w.owner`select count(*)::int as n from shop.walk_ins where shop_id = ${s.id}`)[0].n, 0);
});

T('the same press sent twice is written down once', async () => {
  const s = await shopOf(2), key = crypto.randomUUID();
  const a = await made(s, 1, 2, 1, { key }), b = ok(await add(s, 1, 2, 1, { key })).walkIn;
  assert.equal(a.id, b.id); assert.deepEqual(await free(s, [1]), [1]);
  /* the answer was lost and the form changed before the next press: never "saved" for what was not */
  for (const [from, to, qty, more] of [[1, 2, 2, {}], [1, 3, 1, {}], [2, 3, 1, {}], [1, 2, 1, { note: 'โทรมา' }]]) {
    const r = no(await add(s, from, to, qty, { key, ...more }), 409, 'walk_in_saved_already'); assert.deepEqual([r.walkIn.id, r.walkIn.quantity, r.walkIn.toDay], [a.id, 1, day(2)]);
  }
  const line2 = (await w.owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${s.id}, id, 1, 25000 from catalog.bike_models where code = 'pcx160' returning id`)[0].id;
  await w.owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) values (${s.id}, ${line2}, ${day(1)}, 1)`; no(await add(s, 1, 2, 1, { key, model: 'pcx160' }), 409, 'walk_in_saved_already');
  assert.deepEqual(await free(s, [1, 2]), [1, 2]);
  /* both presses on their way at once: one is written, and the other is told of it or asks again */
  const k2 = crypto.randomUUID(), both = await Promise.all([add(s, 5, 6, 1, { key: k2 }), add(s, 5, 6, 1, { key: k2 })]);
  assert.ok(both.some((r) => r.status === 201) && both.every((r) => [200, 201].includes(r.status)), both.map((r) => r.text).join()); assert.deepEqual(await free(s, [5]), [1]);
  assert.equal((await w.owner`select count(*)::int as n from sys.audit_log where entity_id = ${a.id} and action = 'walk_in.add'`)[0].n, 1);
});

T('the lock takes every day asked for, not the first alone', async () => {
  const s = await shopOf(1), days = [3, 4, 5, 6, 7]; let go; const held = new Promise((r) => { go = r; }); let locked; const ready = new Promise((r) => { locked = r; });
  const one = w.owner.begin(async (tx) => { await tx`select shop.walk_in_lock_days(${s.line}, ${days.map(day)}::date[])`; locked(); await held; });
  await ready; const open = await w.owner`select day::text from shop.inventory_days where fleet_line_id = ${s.line} and day between ${day(2)} and ${day(9)} order by day for update skip locked`; go(); await one;
  assert.deepEqual(open.map((x) => x.day), [day(2), day(8), day(9)]);
});

T('several days that meet on the last one only: whoever is first keeps it, the shop or a traveller, and two of the staff too', async () => {
  const s = await shopOf(1);
  /* the first holds its days open while the second asks · who: what the second is told */
  const after1 = async (first, second) => { let go; const held = new Promise((r) => { go = r; }); let there; const ready = new Promise((r) => { there = r; });
    const one = w.owner.begin(async (tx) => { await tx`select set_config('app.user_id', ${clerk.id}, true), set_config('app.shop_id', ${s.id}, true)`; await first(tx); there(); await held; });
    await ready; const two = second(); await new Promise((r) => { setTimeout(r, 300); }); go(); await one; return two; };
  const counter = (a, b) => (tx) => tx`select shop.walk_in_add(${s.line}, 1, ${day(a)}, ${day(b)}, null)`;
  no(await after1(counter(10, 14), () => w.book(s, guest, { from: day(13), to: day(17) })), 409, 'sold_out'); assert.deepEqual(await free(s, [12, 13, 14, 15]), [0, 0, 1, 1]);
  const web = (tx) => tx`update shop.inventory_days set units_sold = 1 where fleet_line_id = ${s.line} and day between ${day(23)} and ${day(26)}`;
  assert.deepEqual(no(await after1(web, () => add(s, 20, 24)), 409, 'walk_in_short').days, [{ day: day(23), left: 0 }]); assert.deepEqual(await free(s, [20, 21, 22, 23]), [1, 1, 1, 0]);
  assert.deepEqual(no(await after1(counter(30, 34), () => add(s, 33, 36)), 409, 'walk_in_short').days, [{ day: day(33), left: 0 }]); assert.deepEqual(await free(s, [32, 33, 34]), [0, 0, 1]);
  for (let i = 0; i < 12; i += 1) {   // and with nobody held back: the real calls, several days, meeting at either end
    const d = 40 + i * 9, pair = [() => add(s, d, d + 4), i % 3 ? () => add(s, d + 3, d + 7, 1, { key: crypto.randomUUID() }) : () => w.book(s, guest, { from: day(d + 3), to: day(d + 7) })];
    const r = await Promise.all((i % 2 ? pair.reverse() : pair).map((f) => f())); assert.deepEqual(r.map((x) => x.status).sort(), [201, 409], r.map((x) => x.text).join());
    assert.equal(Math.min(...await free(s, [d, d + 1, d + 2, d + 3, d + 4, d + 5, d + 6])), 0);
    const web2 = r.find((x) => x.status === 201 && x.json.booking); if (web2) await w.api(`/bookings/${web2.json.booking.refNo}/cancel`, { token: guest.token, method: 'POST', body: {} });
  }
});

T('a shop closed for good with a bike still out at the counter: its people take it back all the same', async () => {
  const s = await shopOf(1), x = await out(s, await made(s, 0, 1));
  await w.owner`update shop.shops set status = 'closing', closing_since = now(), closes_on = current_date, close_reason = 'ทดสอบ' where id = ${s.id}`;
  await w.worker.begin((tx) => closeShops(tx)); assert.equal((await w.owner`select status from shop.shops where id = ${s.id}`)[0].status, 'closed');
  assert.ok((await w.api('/me', { token: clerk.token })).json.shops.some((y) => y.shopId === s.id && y.status === 'closed'));
  assert.equal(ok(await at(s, '/walk-ins')).walkIns[0].open, 1); assert.equal(ok(await back(s, x)).walkIn.status, 'returned');
});

T('the last bike, the shop and a traveller at the same moment: one of them gets it, every time', async () => {
  const s = await shopOf(1), won = { shop: 0, web: 0 };
  for (let i = 0; i < 24; i += 1) {
    const d = 10 + i * 3, web = () => w.book(s, guest, { from: day(d), to: day(d + 2) }), counter = () => add(s, d, d + 2);
    const [a, b] = i % 2 ? (await Promise.all([web(), counter()])).reverse() : await Promise.all([counter(), web()]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409], `${a.text} ${b.text}`);
    won[a.status === 201 ? 'shop' : 'web'] += 1;
    assert.deepEqual(await free(s, [d, d + 1]), [0, 0]);
    if (b.status === 201) await w.api(`/bookings/${b.json.booking.refNo}/cancel`, { token: guest.token, method: 'POST', body: {} });
  }
  /* and in both orders on purpose: whoever has the days first makes the other wait, and then say no */
  for (const first of ['shop', 'web']) {
    const d = first === 'shop' ? 100 : 104; let go; const held = new Promise((r) => { go = r; });
    const one = w.owner.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${clerk.id}, true), set_config('app.shop_id', ${s.id}, true)`;
      if (first === 'shop') await tx`select shop.walk_in_add(${s.line}, 1, ${day(d)}, ${day(d + 1)}, null)`;
      else await tx`update shop.inventory_days set units_sold = 1 where fleet_line_id = ${s.line} and day = ${day(d)}`;
      await held;
    });
    const two = first === 'shop' ? w.book(s, guest, { from: day(d), to: day(d + 1) }) : add(s, d, d + 1);
    await new Promise((r) => { setTimeout(r, 300); }); go(); await one;
    no(await two, 409, first === 'shop' ? 'sold_out' : 'walk_in_short');
  }
  assert.ok(won.shop + won.web === 24);
});

T('handed over with the booking’s form and no PIN: four photos, the papers, the bike; due back on its day at the time it went', async () => {
  const s = await shopOf(2), x = await made(s, 0, 2);
  const seen = ok(await at(s, `/walk-ins/${x.id}`));
  assert.deepEqual([seen.handover, seen.photos, seen.returns, seen.perDay, seen.deposit, seen.bikes.map((k) => k.why)], [null, [], [], 25000, 200000, [null, null]]);
  const h = record([s.bikes[0]], { depositAmount: 900000 });   // the shop's own figure: no booked deposit to keep under
  assert.equal(no(await post(s, `/walk-ins/${x.id}/out`, { handover: h }), 422, 'photos_missing').missing.length, 4);
  await sides(s, `/walk-ins/${x.id}`, [0]);
  assert.equal((await photo(s, `/walk-ins/${x.id}`, 'out', 1, 'front')).json.error, 'bike_count');
  assert.equal((await photo(s, `/walk-ins/${x.id}`, 'in', 0, 'front')).json.error, 'wrong_status');
  no(await post(s, `/walk-ins/${x.id}/out`, { handover: { ...h, docs: [] } }), 422, 'invalid');
  no(await post(s, `/walk-ins/${x.id}/out`, { handover: { ...h, depositMethod: 'none' } }), 422, 'deposit_method');
  no(await post(s, `/walk-ins/${x.id}/return`, { handover: { bikes: [{ slot: 0, odometerKm: 1, fuel: 1 }], depositReturned: 0 } }), 409, 'wrong_status');
  const t0 = Date.now(), gone = ok(await post(s, `/walk-ins/${x.id}/out`, { handover: h })).walkIn;
  assert.deepEqual([gone.status, gone.open, gone.late, gone.outBy, gone.bikes.map((k) => [k.slot, k.bikeId, k.back])], ['out', 1, false, 'clerk T.', [[0, s.bikes[0], false]]]);
  assert.ok(Math.abs(new Date(gone.returnAt) - (t0 + 2 * 864e5)) < 60_000, gone.returnAt);
  const pic = ok(await at(s, `/walk-ins/${x.id}`)).photos[0];
  assert.equal((await w.app.request(`/api/partner/walk-ins/${x.id}/photos/${pic.id}`, { headers: { authorization: `Bearer ${clerk.token}`, 'x-shop-id': s.id } })).status, 200);
  assert.deepEqual(await free(s, [0, 1, 2]), [1, 1, 2]);   // still its own days, once each
});

T('a photo from a phone is several MB: taken for a rental at the counter as for a booking', async () => {
  const s = await shopOf(1), x = await made(s, 0, 1), fd = new FormData(), noise = Buffer.from(Array.from({ length: 1300 * 1000 * 3 }, () => Math.floor(Math.random() * 256)));
  const big = await sharp(noise, { raw: { width: 1300, height: 1000, channels: 3 } }).png().toBuffer(); assert.ok(big.length > 2_000_000);
  fd.append('file', new Blob([big], { type: 'image/png' }), 'a.png'); fd.append('stage', 'out'); fd.append('slot', '0'); fd.append('side', 'front');
  const r = await w.app.request(`/api/partner/walk-ins/${x.id}/photos`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${clerk.token}`, 'x-shop-id': s.id } });
  assert.equal(r.status, 201, await r.text());
});

T('late: today and tomorrow are held with no job run, day after day, the later days stay on sale, and the return frees them at once', async () => {
  const s = await shopOf(2), x = await out(s, await made(s, 0, 2));
  for (const n of [2, 1, 5]) {   // due today a minute ago, then yesterday, then six days ago
    await pass(x, n);
    assert.deepEqual(await free(s, [0, 1, 2, 3]), [1, 1, 2, 2]); assert.deepEqual(await left(s, [1, 2]), [1, 2]);
    const l = ok(await at(s, '/walk-ins')).walkIns[0]; assert.deepEqual([l.late, l.status, l.clash], [true, 'out', null]);
  }
  for (let i = 0; i < 3; i += 1) await w.worker.begin((tx) => walkInReminders(tx));   // run, and run again: only the bell
  assert.deepEqual(await free(s, [0, 1, 2, 3]), [1, 1, 2, 2]);
  assert.equal((await w.book(s, guest, { from: day(1), to: day(2), lines: [{ model: s.model, plan: 'flex', qty: 2 }] })).json.error, 'sold_out');
  assert.equal(ok(await back(s, x)).walkIn.status, 'returned');
  assert.deepEqual(await free(s, [0, 1, 2]), [2, 2, 2]); assert.deepEqual(await left(s, [1]), [2]);
});

T('late and in the way of a paid booking: the shop is told whose, and cannot extend; once it is back the clash is over', async () => {
  const s = await shopOf(1), x = await out(s, await made(s, 0, 1));
  const ref = await paid(s, 1, 3);
  await pass(x, 1);
  assert.deepEqual(await free(s, [0, 1, 2]), [0, -1, 0]); assert.deepEqual(await left(s, [1]), [0]);
  const l = ok(await at(s, '/walk-ins')).walkIns[0];
  assert.deepEqual([l.late, l.clash.days, l.clash.bookings.map((b) => [b.refNo, b.guest])], [true, [day(1)], [[ref, 'สมชาย ใ.']]]);
  const r = no(await post(s, `/walk-ins/${x.id}/extend`, { to: day(1) }), 409, 'walk_in_short');   // not even to the day before
  assert.deepEqual([r.days, r.bookings.map((b) => b.refNo)], [[{ day: day(1), left: 0 }], [ref]]);
  ok(await back(s, x)); assert.deepEqual(await free(s, [0, 1, 2]), [1, 0, 0]);
});

T('extending: more days if there are bikes, refused with the days and the booking if not, and a late one is late no more', async () => {
  const s = await shopOf(1), x = await out(s, await made(s, 0, 1)), ref = await paid(s, 4, 6);
  no(await post(s, `/walk-ins/${x.id}/extend`, { to: day(1) }), 409, 'bad_period'); no(await post(s, `/walk-ins/${x.id}/extend`, { to: day(91) }), 409, 'bad_period');
  const r = no(await post(s, `/walk-ins/${x.id}/extend`, { to: day(6) }), 409, 'walk_in_short');
  assert.deepEqual([r.days, r.bookings.map((b) => b.refNo)], [[{ day: day(4), left: 0 }, { day: day(5), left: 0 }], [ref]]);
  assert.deepEqual(await free(s, [0, 1, 2, 3, 4]), [0, 1, 1, 1, 0]);
  const y = ok(await post(s, `/walk-ins/${x.id}/extend`, { to: day(3) })).walkIn;
  assert.deepEqual([y.toDay, new Date(y.returnAt) - new Date(x.returnAt)], [day(3), 2 * 864e5]);
  assert.deepEqual(await free(s, [0, 1, 2, 3, 4]), [0, 0, 0, 1, 0]);
  await pass(x, 3); assert.deepEqual(await free(s, [0, 1, 2, 3]), [0, 0, 1, 1]);
  const z = ok(await post(s, `/walk-ins/${x.id}/extend`, { to: day(2) })).walkIn;
  assert.deepEqual([z.late, z.toDay], [false, day(2)]); assert.deepEqual(await free(s, [0, 1, 2, 3]), [0, 0, 1, 1]);
});

T('back early: the days left are free at once, today too; cancelled and changed: every day right, none below zero', async () => {
  const s = await shopOf(2), x = await out(s, await made(s, 0, 5));
  assert.deepEqual(await free(s, [0, 1, 4, 5]), [1, 1, 1, 2]);
  ok(await back(s, x)); assert.deepEqual(await walkin(s, [0, 1, 2, 3, 4, 5]), [0, 0, 0, 0, 0, 0]);
  const a = await made(s, 3, 6, 2), b = ok(await at(s, `/walk-ins/${a.id}`, { method: 'PATCH', body: { from: day(5), to: day(8) } })).walkIn;
  assert.deepEqual([b.fromDay, b.toDay], [day(5), day(8)]); assert.deepEqual(await walkin(s, [3, 4, 5, 6, 7, 8]), [0, 0, 2, 2, 2, 0]);
  const ref = await paid(s, 9, 10);
  const r = no(await at(s, `/walk-ins/${a.id}`, { method: 'PATCH', body: { from: day(7), to: day(10) } }), 409, 'walk_in_short');
  assert.deepEqual([r.days, r.bookings.map((x2) => x2.refNo)], [[{ day: day(9), left: 1 }], [ref]]); assert.deepEqual(await walkin(s, [5, 6, 7, 8, 9]), [2, 2, 2, 0, 0]);
  ok(await post(s, `/walk-ins/${a.id}/cancel`)); no(await post(s, `/walk-ins/${a.id}/cancel`), 409, 'wrong_status');
  assert.deepEqual(await walkin(s, [3, 4, 5, 6, 7, 8]), [0, 0, 0, 0, 0, 0]);
});

T('two bikes, one back: that one is free at once and the other still held; the deposit is squared over both returns', async () => {
  const s = await shopOf(2), x = await out(s, await made(s, 0, 3, 2));
  assert.deepEqual(await free(s, [0, 1, 2, 3]), [0, 0, 0, 2]);
  no(await back(s, x, [0], { depositReturned: 300001 }), 409, 'deposit_back_too_much');
  const one = ok(await back(s, x, [0], { depositReturned: 100000 })).walkIn;
  assert.deepEqual([one.status, one.open, one.bikes.map((k) => k.back)], ['out', 1, [true, false]]);
  assert.deepEqual(await free(s, [0, 1, 2, 3]), [1, 1, 1, 2]);
  assert.deepEqual(ok(await at(s, '/bikes')).bikes.map((k) => k.ready).sort(), [false, true]);
  no(await back(s, x, [0]), 409, 'bike_back_already');
  no(await back(s, x, [1], { depositReturned: 200001 }), 409, 'deposit_back_too_much');
  no(await back(s, x, [1], { depositReturned: 100000 }), 409, 'deposit_kept_without_charge');
  await pass(x, 3); assert.deepEqual(await free(s, [0, 1, 2]), [1, 1, 2]);   // late with one: one held
  const both = ok(await back(s, x, [1], { depositReturned: 100000, lateCharge: 60000, fuelCharge: 40000, note: 'ถังพร่อง' })).walkIn;
  assert.deepEqual([both.status, both.open], ['returned', 0]); assert.deepEqual(await free(s, [0, 1, 2]), [2, 2, 2]);
  const d = ok(await at(s, `/walk-ins/${x.id}`));
  assert.deepEqual([d.handover.depositReturned, d.handover.lateCharge, d.handover.fuelCharge, d.returns.map((r) => [r.slots, r.depositReturned])], [200000, 60000, 40000, [[[0], 100000], [[1], 100000]]]);
});

T('cancelled until it is out, on its own day too; once it is out, only a return ends it', async () => {
  const s = await shopOf(1), a = await made(s, 0, 2);
  ok(await post(s, `/walk-ins/${a.id}/cancel`)); assert.deepEqual(await free(s, [0, 1]), [1, 1]);
  const b = await out(s, await made(s, 0, 2));
  no(await post(s, `/walk-ins/${b.id}/cancel`), 409, 'wrong_status'); no(await at(s, `/walk-ins/${b.id}`, { method: 'PATCH', body: { from: day(1), to: day(2) } }), 409, 'wrong_status');
  assert.deepEqual(await free(s, [0, 1]), [0, 0]);
});

T('a bike is out on one rental at a time: not to a booking while it is out at the counter, nor the other way', async () => {
  const s = await shopOf(3), x = await out(s, await made(s, 0, 2));
  const ref = await paid(s, 1, 2); await w.owner`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${ref}`;
  await sides(s, `/bookings/${ref}`, [0]);
  const give = (k) => post(s, `/bookings/${ref}/pickup`, { handover: record([k], { depositAmount: 0, depositMethod: 'none' }) });
  no(await give(s.bikes[0]), 409, 'bike_out');
  assert.equal(ok(await at(s, `/bookings/${ref}/handover`)).bikes.find((k) => k.id === s.bikes[0]).why, 'bike_out');
  no(await at(s, `/bikes/${s.bikes[0]}`, { method: 'DELETE', who: w.boss }), 409, 'bike_out');
  ok(await give(s.bikes[1]));
  const y = await made(s, 0, 1); await sides(s, `/walk-ins/${y.id}`, [0]);
  for (const k of [s.bikes[0], s.bikes[1]]) no(await post(s, `/walk-ins/${y.id}/out`, { handover: record([k]) }), 409, 'bike_out');
  ok(await back(s, x)); assert.equal(ok(await post(s, `/walk-ins/${y.id}/out`, { handover: record([s.bikes[0]]) })).walkIn.status, 'out');
});

T('handed over a day early holds today too; two days early or after its days are over, the dates are changed first', async () => {
  const s = await shopOf(1);
  const a = await made(s, 2, 4); await sides(s, `/walk-ins/${a.id}`, [0]);
  no(await post(s, `/walk-ins/${a.id}/out`, { handover: record([s.bikes[0]]) }), 409, 'too_early_for_pickup');
  ok(await at(s, `/walk-ins/${a.id}`, { method: 'PATCH', body: { from: day(1), to: day(3) } }));
  const b = await made(s, 0, 1); no(await post(s, `/walk-ins/${a.id}/out`, { handover: record([s.bikes[0]]) }), 409, 'walk_in_short');   // today's bike is another's
  ok(await post(s, `/walk-ins/${b.id}/cancel`));
  const c = ok(await post(s, `/walk-ins/${a.id}/out`, { handover: record([s.bikes[0]]) })).walkIn;
  assert.equal(c.fromDay, day(0)); assert.deepEqual(await free(s, [0, 1, 2, 3]), [0, 0, 0, 1]);
  const s2 = await shopOf(1), d = await made(s2, 0, 1); await sides(s2, `/walk-ins/${d.id}`, [0]); await pass(d, 1);
  assert.deepEqual(await free(s2, [0, 1]), [1, 1]);   // nobody came: past its days it holds nothing, the bike never left
  no(await post(s2, `/walk-ins/${d.id}/out`, { handover: record([s2.bikes[0]]) }), 409, 'walk_in_over');
});

T('fewer bikes on sale than are promised is refused, the counter’s and the late ones counted', async () => {
  const s = await shopOf(4), x = await out(s, await made(s, 0, 1, 2), s.bikes.slice(0, 2)); await made(s, 5, 6, 1);
  const units = (n) => at(s, `/fleet/${s.model}`, { who: w.boss, method: 'PATCH', body: { units: n } });
  assert.equal(no(await units(1), 409, 'units_below_sold').sold, 2);
  await pass(x, 3); assert.equal(no(await units(1), 409, 'units_below_sold').sold, 2);
  ok(await units(2)); ok(await back(s, x, [0, 1])); assert.equal(no(await units(0), 409, 'units_below_sold').sold, 1);
});


T('staff do all of it; another shop sees and changes nothing; the table itself takes no writing from the site', async () => {
  const s = await shopOf(1), other = await shopOf(1), stranger = await w.newUser('stranger'), x = await out(s, await made(s, 0, 2)), pic = ok(await at(s, `/walk-ins/${x.id}`)).photos[0].id;
  const rec = { bikes: [{ slot: 0, odometerKm: 1100, fuel: 4 }], depositReturned: 0 };
  assert.deepEqual(ok(await at(other, '/walk-ins')).walkIns, []);
  for (const [path, init] of [['', {}], ['/out', { method: 'POST', body: { handover: record([other.bikes[0]]) } }], ['/extend', { method: 'POST', body: { to: day(5) } }], ['/return', { method: 'POST', body: { handover: rec } }],
    ['/cancel', { method: 'POST', body: {} }], ['', { method: 'PATCH', body: { from: day(1), to: day(2) } }], [`/photos/${pic}`, {}]]) no(await at(other, `/walk-ins/${x.id}${path}`, init), 404, 'unknown_walk_in');
  assert.equal((await photo(other, `/walk-ins/${x.id}`, 'in', 0, 'front')).json.error, 'unknown_walk_in');
  for (const path of ['/walk-ins', `/walk-ins/${x.id}`, `/walk-ins/free?from=${day(0)}&to=${day(1)}`]) assert.equal((await at(s, path, { who: stranger })).status, 403);
  assert.equal((await at(s, `/walk-ins/${x.id}/cancel`, { who: stranger, method: 'POST', body: {} })).status, 403); assert.equal((await w.api('/partner/walk-ins', { shop: s.id })).status, 401);
  /* another shop's bike cannot be handed over by naming it */
  const y = await made(other, 0, 1); await sides(other, `/walk-ins/${y.id}`, [0]); no(await post(other, `/walk-ins/${y.id}/out`, { handover: record([s.bikes[0]]) }), 422, 'unknown_bike');
  const as = (u, sid, fn) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${u.id}, true), set_config('app.shop_id', ${sid}, true)`; return fn(tx); });
  await assert.rejects(as(clerk, s.id, (tx) => tx`update shop.walk_ins set status = 'returned' where id = ${x.id}`), { code: '42501' });
  await assert.rejects(as(clerk, s.id, (tx) => tx`insert into shop.walk_ins (shop_id, fleet_line_id, quantity, from_day, to_day) values (${s.id}, ${s.line}, 1, ${day(1)}, ${day(2)})`), { code: '42501' });
  await assert.rejects(as(clerk, s.id, (tx) => tx`select shop.walk_in_sync(${s.line}, array[${day(1)}::date])`), { code: '42501' });
  await assert.rejects(as(stranger, s.id, (tx) => tx`select shop.walk_in_add(${s.line}, 1, ${day(3)}, ${day(4)}, null)`), { hint: 'unknown_model' });
  await assert.rejects(as(clerk, other.id, (tx) => tx`select shop.walk_in_add(${s.line}, 1, ${day(3)}, ${day(4)}, null)`), { hint: 'unknown_model' });
  assert.equal((await as(guest, '', (tx) => tx`select 1 from shop.walk_ins`)).length, 0);
});

T('the bell: once a day while it is late, once a day while nobody came for it, and both languages', async () => {
  const s = await shopOf(3), x = await out(s, await made(s, 0, 1)), y = await made(s, 0, 4);
  const told = async () => (await w.owner`select n.title, n.link, n.event from core.notifications n where n.shop_id = ${s.id} and n.user_id = ${w.boss.id} order by n.created_at`);
  const run = () => w.worker.begin((tx) => walkInReminders(tx));
  await run(); assert.equal((await told()).length, 0);
  await pass(x, 1); await run(); await run();
  const [a, ...more] = await told(); assert.equal(more.length, 0); assert.match(a.title, /^เลยกำหนดคืน .+ · 9วก 1001 เชียงใหม่$/); assert.deepEqual([a.link, a.event], [`/partner/#/calendar/${x.id}`, 'return_overdue']);
  await w.owner`update shop.walk_ins set reminded_on = reminded_on - 1 where id = ${x.id}`; await w.owner`update shop.shops set language = 'en' where id = ${s.id}`; await pass(y, 1); await run(); await run();
  const awake = new Date(Date.now() + 7 * 36e5).getUTCHours() >= 8, all = await told();   // the reminders of the following days wait for the morning
  assert.deepEqual(all.slice(1).map((n) => n.title.split(':')[0]).sort(), awake ? ['Not handed over', 'Overdue'] : []);
  await pass(y, 5); await w.owner`update shop.walk_ins set reminded_on = null where id = ${y.id}`; const n = (await told()).length; await run(); assert.equal((await told()).length, n);   // its days are over: it holds nothing
});

T('who did what is kept; the money, invoices, reviews and badge do not move', async () => {
  const s = await shopOf(2);
  const money = async () => { const o = ok(await at(s, '/overview', { who: w.boss })); return [o.bookings30D ?? o.bookings30d, o.revenue30D ?? o.revenue30d, o.commission30D ?? o.commission30d, o.upcomingPayout, o.pickupsToday, o.returnsDue]; };
  const rows = async () => (await w.owner`select (select count(*) from booking.bookings where shop_id = ${s.id})::int as bookings, (select count(*) from pay.shop_charge_drafts where shop_id = ${s.id})::int as drafts,
    (select count(*) from booking.reviews where shop_id = ${s.id})::int as reviews, (select count(*) from sys.outbox where aggregate_id = ${s.id})::int as mail`)[0];
  const was = [await money(), await rows(), ok(await at(s, `/commission-report?month=${day(0).slice(0, 7)}&offset=0`, { who: w.boss }))];
  const x = await out(s, await made(s, 0, 1)); assert.equal(ok(await at(s, '/overview')).fleetToday.out, 1);
  ok(await post(s, `/walk-ins/${x.id}/extend`, { to: day(2) })); ok(await back(s, x)); const y = await made(s, 1, 2); ok(await at(s, `/walk-ins/${y.id}`, { method: 'PATCH', body: { from: day(2), to: day(3) } })); ok(await post(s, `/walk-ins/${y.id}/cancel`));
  assert.deepEqual([await money(), await rows(), ok(await at(s, `/commission-report?month=${day(0).slice(0, 7)}&offset=0`, { who: w.boss }))], was);
  const log = await w.owner`select action, actor_user_id from sys.audit_log where shop_id = ${s.id} and action like 'walk_in.%' order by id`;
  assert.deepEqual(log.map((l) => l.action), ['add', 'out', 'extend', 'return', 'add', 'dates', 'cancel'].map((a) => `walk_in.${a}`)); assert.ok(log.every((l) => l.actorUserId === clerk.id));
});
