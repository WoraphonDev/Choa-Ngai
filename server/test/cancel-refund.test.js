/* Cancelling, no-shows and a shop with no bike to give (KickRent spec 3.3 and 3.14; 0093_cancel_and_refunds.sql):
   what the booking fee owes back, who may do what and until when, by the database's clock. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cancelUnanswered } from '../lib/cancel.js';
import { createHoldSweep } from '../lib/holds.js';
import { lateReturnReminders } from '../lib/late-return.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { day, SKIP, world } from './hold-world.js';

let w;
before(async () => { if (!SKIP) w = await world(); });
after(async () => { await w?.close(); });
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const dayOf = (b) => new Date(new Date(b.pickAt).getTime() + 7 * 36e5).toISOString().slice(0, 10);
const T = (name, fn) => test(name, { skip: SKIP }, fn);

/** a paid booking of a shop of its own · plan: free cancellation until 24 hours before */
const paid = async ({ units = 1, who, shop, extra } = {}) => {
  shop ??= await w.newShop({ units }); who ??= await w.newUser('cancel');
  const { refNo } = await w.hold(shop, who, extra);
  const r = await w.pay(refNo, who); assert.equal(r.status, 200, r.text);
  return { shop, who, ref: refNo, id: (await w.row(refNo)).id };
};
/* a booking put on other days straight in the tables, with the bikes it holds */
const redate = async (id, set) => w.owner.begin(async (tx) => {
  const units = (n) => tx`update shop.inventory_days d set units_sold = units_sold + ${n}::int * i.quantity from booking.booking_items i, booking.bookings b
    where b.id = ${id} and i.booking_id = b.id and d.fleet_line_id = i.fleet_line_id and d.day in (select booking.rental_dates(b.pick_at, b.rental_days))`;
  await units(-1); await set(tx); await units(1);
});
/** pick-up `secs` seconds from now by the database's clock, a day's rental, free until 24 hours before it */
const pickAt = (b, secs) => redate(b.id, (tx) => tx`update booking.bookings set pick_at = clock_timestamp() + make_interval(secs => ${secs}), return_at = clock_timestamp() + make_interval(secs => ${secs + 86400}),
  free_cancel_until = clock_timestamp() + make_interval(secs => ${secs - 86400}) where id = ${b.id}`);
const pickIn = async (ref, hours, secs = 0) => pickAt(await w.row(ref), hours * 3600 + secs);

T('past free cancellation the dates stay: moved far ahead, the booking could be cancelled for its fee back', async () => {
  const b = await paid();
  await pickIn(b.ref, 20);
  const dates = { from: day(60), to: day(61), pick: '10:00', drop: '10:00' };
  const look = await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(dates)}`, { token: b.who.token });
  const r = await w.api(`/bookings/${b.ref}/change-dates`, { token: b.who.token, method: 'POST', body: dates });
  assert.deepEqual([look.status, r.status, r.json.error, r.json.reason], [409, 409, 'not_changeable', 'late'], r.text);
  assert.equal(new Date((await w.row(b.ref)).freeCancelUntil) < new Date(), true, 'the free time did not start again');
});

/* ---------- small helpers ---------- */
const post = (path, who, body = {}) => w.api(path, { token: who.token, method: 'POST', body });
const cancel = (b, body) => post(`/bookings/${b.ref}/cancel`, b.who, body);
const cant = (b, reason = 'รถเสียก่อนวันรับ', init = {}) => w.shopApi(b.shop, `/bookings/${b.ref}/cannot-supply`, { method: 'POST', body: { reason }, ...init });
const back = (b, how = 'replaced') => w.shopApi(b.shop, `/bookings/${b.ref}/overbooking`, { method: 'POST', body: { how } });
const step = (b, name) => w.shopApi(b.shop, `/bookings/${b.ref}/${name}`, { method: 'POST', body: {} });
const team = (b, what, body) => w.adm(`/bookings/${b.ref}/${what}`, { method: 'POST', body });
const REASON = 'โทรยืนยันกับลูกค้าและร้านแล้ว';
const refund = async (id) => (await w.owner`select amount, reason from booking.fee_refunds where booking_id = ${id}`)[0] ?? null;
const terms = async (b) => (await w.read(b.ref, b.who)).cancelNow;
const agree = async (b) => { const { refund: r, fee } = await terms(b); return { expected: { refund: r, fee } }; };
/* the kinds of email about a booking, but the first two: each address got each kind once (a shop's go to the shop and to its owner) */
const once = (mails) => { const all = mails.map((m) => `${m.eventType} ${m.payload.to}`); assert.equal(new Set(all).size, all.length, all.join('\n')); return [...new Set(mails.map((m) => m.eventType))].sort(); };
const kinds = async (id) => once((await w.mails(id)).filter((m) => !/confirmed|booking_new/.test(m.eventType)));
const move = (b, to, qty = 1) => post(`/bookings/${b.ref}/move`, b.who, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty }] });
/* a statement held open on a connection of its own until let go: the row stays locked and the others queue behind it */
const holding = async (id) => { let go; const gate = new Promise((r) => { go = r; }); let locked; const got = new Promise((r) => { locked = r; });
  const done = w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${id} for update`; locked(); await gate; }); await got; return async () => { go(); await done; }; };
/** both asked while the row is locked, then let go together: each is waiting on a connection of its own */
const race = async (id, ...jobs) => { const release = await holding(id); const all = jobs.map((j) => j()); await new Promise((r) => setTimeout(r, 150)); await release(); return Promise.all(all); };

/* ---------- 1) the shop takes no fee ---------- */
T('a shop sets only its hours, 0 up to the pick-up; a new booking keeps fee days 0, not empty, and an old one its own', async () => {
  const old = await paid();
  await w.owner`update booking.booking_items set late_cancel_fee_days = 1 where booking_id = ${old.id}`;   // as one booked before 0093
  const save = (body) => w.shopApi(old.shop, '/policy', { method: 'PUT', body });
  assert.deepEqual((await save({ policy: 'custom', hours: 0, feeDays: 3 })).json, { policy: 'custom', hours: 0, feeDays: 0 });
  assert.deepEqual((await save({ policy: 'strict7' })).json, { policy: 'strict7', hours: 168, feeDays: 0 });
  assert.equal((await save({ policy: 'custom' })).status, 422);
  await save({ policy: 'free' });
  const [plan] = await w.owner`select free_cancel_hours, late_cancel_fee_days from shop.rate_plans where shop_id = ${old.shop.id}`;
  assert.deepEqual({ ...plan }, { freeCancelHours: 0, lateCancelFeeDays: 0 });
  /* a shop that never saved again still has 1 in its plan: the new booking's copy is 0 all the same */
  await w.owner`update shop.rate_plans set late_cancel_fee_days = 1 where shop_id = ${old.shop.id}`;
  const b = (await w.hold(old.shop, await w.newUser(), { from: day(40), to: day(41) }));
  assert.deepEqual(b.items.map((i) => [i.freeCancelHours, i.lateCancelFeeDays]), [[0, 0]]);
  assert.equal(new Date(b.freeCancelUntil).getTime(), new Date(b.pickAt).getTime());
  assert.deepEqual((await w.read(old.ref, old.who)).items.map((i) => [i.freeCancelHours, i.lateCancelFeeDays]), [[24, 1]]);
  await pickIn(old.ref, 20);
  const now = await terms(old), shown = (await w.read(old.ref, old.who)).bookingFee.amount;
  assert.deepEqual(now, { paid: shown, refund: 0, fee: 25000 });   // the terms it was booked on: a day's rent
});

/* ---------- 2) what is owed back ---------- */
T('cancelled in the free time: the whole booking fee is owed back, as it was paid, once', async () => {
  const b = await paid();
  await w.owner`update booking.booking_fees set fee_amount = fee_amount where booking_id = ${b.id}`;
  const { paidAmount } = await w.row(b.ref), t = await terms(b);
  assert.deepEqual(t, { paid: paidAmount, refund: paidAmount, fee: 0 });
  const r = await cancel(b, { expected: { refund: t.refund, fee: 0 } });
  assert.deepEqual([r.status, r.json.booking.feeRefund.amount, r.json.booking.cancelFee], [200, paidAmount, 0], r.text);
  assert.deepEqual({ ...await refund(b.id) }, { amount: paidAmount, reason: 'in_time' });
  assert.equal((await cancel(b, { expected: { refund: t.refund, fee: 0 } })).status, 409);
  assert.equal(await w.sold(b.shop), 0);
  /* paid on a test machine: the traveller's email and bell say that no money goes back; the shop's says nothing of it */
  const mails = await w.mails(b.id), mine = mails.find((m) => m.eventType === 'email.booking_cancelled'), theirs = mails.find((m) => m.eventType === 'email.shop_booking_cancelled');
  const text = render(mine.eventType, mine.payload, SITE).text;
  assert.match(text, /ค่าจองที่คืนให้คุณ: ฿\d+ \(จำลอง ไม่มีเงินจริง\)/); assert.doesNotMatch(text, /โอนให้แล้ว|คืนเงินแล้ว|กำลังคืน|วันทำการ/); assert.equal(mine.payload.feePretend, true);
  assert.deepEqual([theirs.payload.fee, theirs.payload.feePretend], [undefined, undefined]); assert.doesNotMatch(render(theirs.eventType, theirs.payload, SITE).text, /ค่าจอง/);
});
T('the database allows one refund a booking, never of what was not paid', async () => {
  const b = await paid();
  await cancel(b, await agree(b));
  await assert.rejects(w.owner`insert into booking.fee_refunds (booking_id, amount, reason) values (${b.id}, 100, 'team')`, { code: '23505' });
  const shop = await w.newShop(), who = await w.newUser(), held = await w.hold(shop, who);
  assert.equal((await cancel({ ref: held.refNo, who })).status, 200);
  assert.equal(await refund(held.id), null, 'never paid');
  const old = await paid();
  await w.owner`delete from booking.booking_fees where booking_id = ${old.id}`;   // from before the booking fee
  assert.deepEqual(await terms(old), { paid: 0, refund: 0, fee: 0 });
  assert.equal((await cancel(old)).status, 200);
  assert.equal(await refund(old.id), null, 'no fee was ever taken');
});
T('up to the last moment of the free time it is free, and after it is not: by the database', async () => {
  for (const [ms, owed] of [[-1, 0], [0, 1], [1, 1]]) {   // the free time ends this long after the moment of cancelling
    const b = await paid(), { paidAmount } = await w.row(b.ref);
    await w.owner.begin(async (tx) => {
      const [{ now }] = await tx`select date_trunc('milliseconds', clock_timestamp()) as now`;
      await tx`update booking.bookings set free_cancel_until = ${now}::timestamptz + make_interval(secs => ${ms / 1000}) where id = ${b.id}`;
      await tx`update booking.bookings set status = 'cancelled', cancelled_at = ${now}, cancelled_by = 'guest', cancel_fee = 0 where id = ${b.id}`;
    });
    assert.equal((await refund(b.id))?.amount ?? 0, owed * paidAmount, `${ms} ms`);
  }
  const b = await paid(); await pickIn(b.ref, 24, 30);
  assert.equal((await terms(b)).refund > 0, true);
  await pickIn(b.ref, 24, -1);
  assert.equal((await terms(b)).refund, 0);
});
T('terms that changed while the page was open: nothing is cancelled until the traveller says yes to the new ones', async () => {
  const b = await paid(), seen = await agree(b);
  await pickIn(b.ref, 24, -1);   // the free time ended a second ago
  const r = await cancel(b, seen);
  assert.deepEqual([r.status, r.json.error, r.json.terms], [409, 'terms_changed', { paid: seen.expected.refund, refund: 0, fee: 0 }]);
  const quiet = await cancel(b);   // an older page, which says nothing of terms
  assert.deepEqual([quiet.status, quiet.json.error], [409, 'terms_changed']);
  assert.equal((await w.row(b.ref)).status, 'confirmed');
  const yes = await cancel(b, { expected: { refund: 0, fee: 0 } });
  assert.deepEqual([yes.status, yes.json.booking.feeRefund], [200, { amount: 0 }]);
  assert.equal(await refund(b.id), null);
  assert.match(render('email.booking_cancelled', (await w.mails(b.id)).find((m) => m.eventType === 'email.booking_cancelled').payload, SITE).text, /ค่าจอง: ฿\d+ ไม่คืน/);
});
T('the team: for the traveller by their own time, for the shop or itself in full; both sides always hear', async () => {
  for (const [who, reason, late, owed] of [['guest', 'flight', false, 'in_time'], ['guest', 'flight', true, null], ['shop', 'no_bike', true, 'shop'], ['team', 'weather', true, 'team']]) {
    const b = await paid(); if (late) await pickIn(b.ref, 5);
    const r = await team(b, 'cancel', { who, reason, fee: 'terms', notifyGuest: false, notifyShop: false });
    assert.equal(r.status, 200, r.text);
    assert.equal((await refund(b.id))?.reason ?? null, owed, `${who} ${late}`);
    assert.deepEqual(await kinds(b.id), ['email.booking_cancelled', 'email.shop_booking_cancelled']);
    assert.equal((await w.adm(`/bookings/${b.ref}`)).json.feeRefund?.reason ?? null, owed);
  }
});
T('a booking fee given back past the free time, for the shop or by the team, needs a sign-in from the last 10 minutes', async () => {
  const b = await paid(); await pickIn(b.ref, 5);
  const old = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: 'admin@example.com' } })).json.token;
  await w.worker`update auth.session set "createdAt" = now() - interval '2 hours' where token = ${old.split('.')[0]}`;
  const ask = (token, body) => w.adm(`/bookings/${b.ref}/cancel`, { token, method: 'POST', body: { fee: 'terms', ...body } });
  for (const body of [{ who: 'shop', reason: 'no_bike' }, { who: 'team', reason: 'weather' }]) assert.equal((await ask(old, body)).json.error, 'reauth_required');
  assert.equal((await w.row(b.ref)).status, 'confirmed');
  assert.equal((await ask(old, { who: 'guest', reason: 'flight' })).status, 200);   // nothing given: their own late cancellation
  assert.equal(await refund(b.id), null);
});
T('a shop reads no booking fee and no refund: not in the database, its history, emails, bell or answers', async () => {
  const other0 = await w.newShop(); await w.owner`update shop.shops set commission_rate = 0.1 where id = ${other0.id}`;   // else the commission is the same ฿30 as the fee
  const b = await paid({ shop: other0 }); await pickAt(b, -3 * 3600); await step(b, 'no-show');
  const c = await paid({ shop: b.shop }); await cant(c); await cancel(c, await agree(c));
  const { withCtx } = await import('../db.js'), { paidAmount } = await w.row(c.ref);
  const count = (ctx) => withCtx(w.sql, ctx, (tx) => tx`select count(*)::int as n from booking.fee_refunds`).then(([x]) => x.n);
  assert.deepEqual([await count({ userId: w.boss.id, shopId: b.shop.id }), await count({ userId: c.who.id, shopId: b.shop.id }), await count({}), await count({ userId: b.who.id }), await count({ userId: c.who.id })], [0, 0, 0, 0, 1]);
  await assert.rejects(withCtx(w.sql, { userId: c.who.id }, (tx) => tx`update booking.fee_refunds set amount = 1`), { code: '42501' });
  await assert.rejects(withCtx(w.sql, { userId: c.who.id }, (tx) => tx`insert into booking.fee_refunds (booking_id, amount, reason) values (${b.id}, 1, 'team')`), { code: '42501' });
  const SAID = new RegExp(`fee_?refund|"refund"|"paid"|"fee":\\s*\\{|ค่าจอง|\\b${paidAmount}\\b`, 'i');
  for (const x of [b, c]) {
    for (const p of [`/bookings/${x.ref}`, '/bookings?detail=1', '/overview', '/notifications']) assert.doesNotMatch((await w.shopApi(b.shop, p)).text, SAID, p);
    for (const m of (await w.mails(x.id)).filter((m) => m.eventType.startsWith('email.shop_'))) { assert.doesNotMatch(JSON.stringify(m.payload), SAID); assert.doesNotMatch(render(m.eventType, m.payload, SITE).text, SAID); }
    assert.doesNotMatch(JSON.stringify(await w.owner`select before, after from booking.booking_events where booking_id = ${x.id}`), SAID);
    assert.doesNotMatch(JSON.stringify(await w.owner`select before, after, reason from sys.audit_log where entity_id = ${x.id}::text`), SAID);
  }
  /* nobody signed in, or another shop, can queue a traveller's email */
  const other = await w.newShop(), q = (ctx) => withCtx(w.sql, ctx, (tx) => tx`select booking.queue_guest_mail(${c.id}, 'email.booking_cancelled', '{}')`);
  for (const ctx of [{}, { userId: (await w.newUser()).id }, { userId: w.boss.id, shopId: other.id }]) await assert.rejects(q(ctx), { code: '42501' });
});

/* ---------- 3) no-show ---------- */
T('a no-show from 2 hours after the pick-up, exactly then too, by the setting as it is when pressed', async () => {
  const b = await paid();
  await pickAt(b, -7195);
  const early = await step(b, 'no-show');
  assert.deepEqual([early.status, early.json.error, early.json.hours], [409, 'pickup_time_not_reached', 2]);
  assert.equal((await team(b, 'no-show', { who: 'team', reason: REASON })).json.error, 'pickup_time_not_reached');
  const was = await w.set('booking.no_show_hours', 1);
  try { await pickAt(b, -3595); assert.equal((await step(b, 'no-show')).status, 409); await pickAt(b, -3600); assert.equal((await step(b, 'no-show')).status, 200); } finally { await w.set('booking.no_show_hours', was); }
  assert.deepEqual([(await w.row(b.ref)).status, await w.sold(b.shop), await refund(b.id)], ['no_show', 0, null]);
  assert.deepEqual(await kinds(b.id), ['email.booking_no_show', 'email.shop_booking_no_show']);
  const mine = await w.read(b.ref, b.who);
  assert.deepEqual(mine.feeRefund, { amount: 0 });
  assert.equal((await w.owner`select count(*)::int as n from core.notifications where user_id = ${b.who.id} and title like '%ไม่ได้มารับรถ%'`)[0].n, 1);
});
T('the team takes a no-show back with a reason while every bike is free; a shop cannot; full, nothing changes', async () => {
  const b = await paid();
  await pickAt(b, -7300); await step(b, 'no-show');
  assert.equal((await team(b, 'undo-no-show', { reason: 'x' })).status, 422);
  assert.equal((await w.shopApi(b.shop, `/bookings/${b.ref}/undo-no-show`, { method: 'POST', body: { reason: REASON } })).status, 404);
  const r = await team(b, 'undo-no-show', { reason: REASON });
  assert.deepEqual([r.status, r.json.booking?.status, r.json.booking?.noShowAt, await w.sold(b.shop, dayOf(await w.row(b.ref)))], [200, 'confirmed', null, 1], r.text);
  assert.deepEqual((await kinds(b.id)).filter((k) => /restored/.test(k)), ['email.booking_restored', 'email.shop_booking_restored']);
  assert.equal((await w.owner`select actor_type from booking.booking_events where booking_id = ${b.id} and kind = 'no_show_undone'`).length, 1);
  assert.equal((await team(b, 'undo-no-show', { reason: REASON })).json.error, 'wrong_status');
  /* the bike went to someone else meanwhile */
  await step(b, 'no-show');
  await w.owner`update shop.inventory_days set units_blocked = 1 where fleet_line_id = ${b.shop.line} and day = ${dayOf(await w.row(b.ref))}`;
  const full = await team(b, 'undo-no-show', { reason: REASON });
  assert.deepEqual([full.status, full.json.error, (await w.row(b.ref)).status], [409, 'sold_out', 'no_show']);
});

/* ---------- 4) the shop has no bike ---------- */
T('"จัดรถให้ไม่ได้": the owner or a manager, signed in again, with a reason; staff and others cannot', async () => {
  const b = await paid(), staff = await w.newUser('staff');
  await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${b.shop.id}, ${staff.id}, 'staff')`;
  assert.equal((await cant(b, 'รถเสีย ซ่อมไม่ทัน', { token: staff.token })).json.error, 'owner_only');
  assert.equal((await cant(b, 'สั้น')).status, 422);
  const old = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: w.boss.email } })).json.token;
  await w.worker`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${old.split('.')[0]}`;
  assert.equal((await cant(b, 'รถเสีย ซ่อมไม่ทัน', { token: old })).json.error, 'reauth_required');
  const queued = (await w.owner`select count(*)::int as n from sys.outbox where event_type like 'pms.%'`)[0].n;
  const r = await cant(b, 'รถเสีย โทร 081-234-5678 หรือ LINE: bikeshop99');
  assert.equal(r.status, 200, r.text);
  assert.equal((await cant(b)).json.error, 'already_told');
  const mine = await w.read(b.ref, b.who);
  assert.deepEqual([mine.status, mine.overbooking.late, mine.overbooking.cannotSupply, mine.cancelNow.refund === mine.cancelNow.paid], ['confirmed', true, true, true]);
  assert.doesNotMatch(JSON.stringify([mine.cannotSupplyReason, await w.mails(b.id)]), /081-234-5678|bikeshop99/, 'no contact reaches the traveller');
  assert.deepEqual(await kinds(b.id), ['email.booking_overbooked']);
  /* the database asks the same of whoever calls it */
  const { withCtx } = await import('../db.js');
  for (const ctx of [{ userId: b.who.id }, { userId: staff.id, shopId: b.shop.id }, { userId: w.boss.id }]) await assert.rejects(withCtx(w.sql, ctx, (tx) => tx`select booking.supply_again(${b.id})`), { code: '42501' });
  /* while it waits: no pick-up, no no-show, no new dates, no reminder, nothing to a PMS; and the shop cannot cancel it */
  await pickAt(b, 5 * 3600);
  await w.owner`update booking.bookings set created_at = now() - interval '3 days' where id = ${b.id}`;
  await createReminders({ worker: w.worker, log: { error: () => {} } }).runOnce();
  assert.equal((await w.mails(b.id)).some((m) => /reminder/.test(m.eventType)), false);
  assert.equal((await step(b, 'pickup')).json.error, 'shop_cannot_supply');
  assert.equal((await back(b, 'cancel')).json.error, 'traveller_chooses');
  assert.equal((await w.api(`/bookings/${b.ref}/change-dates?from=${day(60)}&to=${day(61)}`, { token: b.who.token })).json.reason, 'cannot_supply');
  assert.equal((await back(b, 'replaced')).status, 200);
  const after = await w.row(b.ref);
  assert.deepEqual([after.status, after.pmsStatus, after.cannotSupplyAt, after.overbookingEscalatedAt], ['confirmed', 'not_required', null, null]);
  assert.equal((await move(b, await w.newShop())).json.error, 'not_overbooked');
  assert.equal((await w.owner`select count(*)::int as n from sys.outbox where event_type like 'pms.%'`)[0].n, queued);
});
T('the traveller cancels a booking the shop cannot supply: the shop\'s doing, everything owed back, however late', async () => {
  const b = await paid(); await pickIn(b.ref, 3); await cant(b);
  const r = await cancel(b, await agree(b));
  assert.deepEqual([r.status, r.json.booking.cancelledBy, (await refund(b.id)).reason], [200, 'shop', 'shop'], r.text);
  const m = (await w.mails(b.id)).find((x) => x.eventType === 'email.booking_cancelled');
  assert.match(render(m.eventType, m.payload, SITE).text, /ร้านเป็นฝ่ายยกเลิก/);
});
T('moved on one device, then pressed on another whose page is older: told where it went, the owner alone', async () => {
  const b = await paid(); assert.equal((await cant(b)).status, 200);
  const to = await w.newShop(), moved = await move(b, to); assert.equal(moved.status, 201, moved.text);
  const ref = moved.json.booking.refNo, again = await move(b, await w.newShop()), look = await w.api(`/bookings/${b.ref}/alternatives`, { token: b.who.token });
  for (const r of [again, look]) assert.deepEqual([r.status, r.json], [409, { error: 'already_moved', ref }]);
  const other = await w.newUser('other'); assert.equal((await post(`/bookings/${b.ref}/move`, other, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] })).json.error, 'unknown_booking');
  assert.equal((await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${b.who.id}`)[0].n, 2);
});
T('moved twice: pressed on the first, it leads to the one that is on now, never to the one in between', async () => {
  const b = await paid(); assert.equal((await cant(b)).status, 200);
  const one = await w.newShop(), first = await move(b, one); assert.equal(first.status, 201, first.text); const mid = { ...b, shop: one, ref: first.json.booking.refNo, id: first.json.booking.id };
  assert.equal((await cant(mid)).status, 200); const second = await move(mid, await w.newShop()); assert.equal(second.status, 201, second.text); const now = second.json.booking.refNo;
  for (const ref of [b.ref, mid.ref]) for (const r of [await move({ ...b, ref }, await w.newShop()), await w.api(`/bookings/${ref}/alternatives`, { token: b.who.token })]) assert.deepEqual([r.status, r.json], [409, { error: 'already_moved', ref: now }], ref);
  for (const ref of [b.ref, mid.ref]) assert.equal((await w.api(`/bookings/${ref}`, { token: b.who.token })).json.booking.movedRef, now, 'its page leads there too'); assert.equal((await w.api(`/bookings/${now}`, { token: b.who.token })).json.booking.movedRef, undefined);
  assert.equal((await w.row(now)).status, 'confirmed');
});

T('moved to another shop, and again, and then cancelled: one payment, one refund, one email each', async () => {
  const who = await w.newUser('mover', { language: 'en' }), a = await paid({ who }), [s2, s3] = [await w.newShop(), await w.newShop()], { paidAmount } = await w.row(a.ref);
  await cant(a);
  assert.equal((await move(a, s2, 2)).json.error, 'too_many_bikes');
  const first = await move(a, s2); assert.equal(first.status, 201, first.text);
  const b = { ref: first.json.booking.refNo, id: first.json.booking.id, shop: s2, who };
  assert.deepEqual([(await w.row(a.ref)).cancelledBy, await refund(a.id), (await w.row(b.ref)).paidAmount, await w.sold(a.shop), await w.sold(s2)], ['shop', null, paidAmount, 0, 1]);
  assert.deepEqual((await w.read(a.ref, who)).feeRefund, undefined);
  assert.deepEqual((await kinds(a.id)).filter((k) => /cancelled/.test(k)), ['email.shop_booking_cancelled'], 'the traveller hears once, about the new one');
  const news = once(await w.mails(b.id));
  assert.deepEqual(news, ['email.booking_confirmed', 'email.shop_booking_new']);
  const [mine, theirs] = news, mails = await w.mails(b.id);
  assert.match(render(mine, mails.find((m) => m.eventType === mine).payload, SITE).text, /has moved to another shop[\s\S]*already paid, nothing more/);
  assert.equal(JSON.stringify(mails.find((m) => m.eventType === theirs).payload).includes('movedFrom'), false);
  await cant(b);
  const second = await move(b, s3); assert.equal(second.status, 201, second.text);
  const c = { ref: second.json.booking.refNo, id: second.json.booking.id, shop: s3, who };
  assert.equal((await cancel(c, await agree(c))).status, 200);
  assert.deepEqual([await refund(a.id), await refund(b.id), (await refund(c.id)).amount], [null, null, paidAmount]);
});
T('the other shop fills up on the way: the booking stays as it was', async () => {
  const b = await paid(), to = await w.newShop();
  await cant(b);
  await w.owner`update shop.inventory_days set units_blocked = 1 where fleet_line_id = ${to.line} and day = ${day(30)}`;
  const r = await move(b, to), x = await w.row(b.ref);
  assert.deepEqual([r.status, r.json.error, x.status, x.movedToBookingId, await w.sold(b.shop), await w.sold(to)], [409, 'sold_out', 'confirmed', null, 1, 0]);
  assert.equal((await w.owner`select count(*)::int as n from booking.bookings where shop_id = ${to.id}`)[0].n, 0);
});
T('the team moves it for the traveller: agreed, with a reason, all or nothing, in the history', async () => {
  const b = await paid(), to = await w.newShop(), { paidAmount } = await w.row(b.ref), body = { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }], agreed: true, reason: REASON };
  assert.equal((await team(b, 'move', body)).json.error, 'not_overbooked');
  await cant(b);
  for (const bad of [{ agreed: false }, { agreed: undefined }, { reason: '' }]) assert.equal((await team(b, 'move', { ...body, ...bad })).status, 422);
  const near = await w.adm(`/bookings/${b.ref}/alternatives`); assert.equal(near.status, 200, near.text);
  await w.owner`update shop.inventory_days set units_blocked = 1 where fleet_line_id = ${to.line} and day = ${day(30)}`;
  assert.deepEqual([(await team(b, 'move', body)).json.error, (await w.row(b.ref)).status], ['sold_out', 'confirmed']);
  await w.owner`update shop.inventory_days set units_blocked = 0 where fleet_line_id = ${to.line}`;
  const r = await team(b, 'move', body); assert.equal(r.status, 201, r.text);
  const made = await w.row(r.json.booking.refNo), was = await w.row(b.ref);
  assert.deepEqual([made.status, made.paidAmount, made.totalAmount, made.customerId, made.freeCancelUntil.getTime()], ['confirmed', paidAmount, 25000, b.who.id, made.pickAt.getTime() - 24 * 36e5]);
  assert.deepEqual([was.status, was.cancelledBy, was.movedToBookingId, await refund(b.id), await w.sold(b.shop), await w.sold(to)], ['cancelled', 'shop', made.id, null, 0, 1]);
  assert.deepEqual([once(await w.mails(made.id)), (await kinds(b.id)).filter((k) => /cancelled/.test(k))], [['email.booking_confirmed', 'email.shop_booking_new'], ['email.shop_booking_cancelled']]);
  assert.match((await w.mails(made.id)).find((m) => m.eventType === 'email.booking_confirmed').payload.pin, /^\d{4}$/);
  assert.equal((await w.owner`select count(*)::int as n from sys.audit_log where action = 'booking.move' and entity_id = ${b.id}::text and reason = ${REASON}`)[0].n, 1);
  assert.equal((await team(b, 'move', body)).status, 409);
});
T('the reason kept when the team moves it says ร้าน once, whatever the new shop is called (0106)', async () => {
  for (const [name, said] of [['ร้านทดสอบ', 'ร้านทดสอบ'], ['  ร้านทดสอบ', 'ร้านทดสอบ'], ['นิมมาน วีลส์', 'ร้าน นิมมาน วีลส์']]) {
    const b = await paid(), to = await w.newShop(); await w.owner`update shop.shops set name_th = ${name} where id = ${to.id}`; await cant(b);
    const r = await team(b, 'move', { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }], agreed: true, reason: REASON }); assert.equal(r.status, 201, r.text);
    assert.equal((await w.row(b.ref)).cancelReason, `ร้านจัดรถให้ไม่ได้ ทีมงานย้ายไป${said} (การจอง ${r.json.booking.refNo})`);
  }
});
T('the back office\'s role got no more of the tables, only functions that ask for the team and a reason', async () => {
  const b = await paid(); await cant(b);
  const { connect } = await import('../db.js'), db = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });
  try {
    for (const q of [(tx) => tx`insert into booking.bookings (shop_id) values (${b.shop.id})`, (tx) => tx`update booking.bookings set picked_up_at = now() where id = ${b.id}`, (tx) => tx`update booking.bookings set moved_to_booking_id = null where id = ${b.id}`,
      (tx) => tx`update booking.booking_fees set paid_amount = 0 where booking_id = ${b.id}`, (tx) => tx`insert into booking.fee_refunds (booking_id, amount, reason) values (${b.id}, 1, 'team')`, (tx) => tx`select booking.take_units(${b.id})`,
      (tx) => tx`select booking.undo_no_show(${b.id}, ${REASON})`]) await assert.rejects(db.begin(q), { code: '42501' });   // the last: nobody of the team is signed in
    const [{ id: admin }] = await w.worker`select id from core.users where email = 'admin@example.com'`;
    const as = (fn) => db.begin(async (tx) => { await tx`select set_config('app.user_id', ${admin}, true)`; return fn(tx); });
    for (const why of ['', '    ', null]) for (const f of ['undo_no_show', 'team_close_unrecorded']) await assert.rejects(as((tx) => tx.unsafe(`select booking.${f}($1, $2)`, [b.id, why])), { hint: 'reason_needed' });
    const open = await w.owner`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'booking' and has_function_privilege('public', p.oid, 'execute')
      and p.proname in ('undo_no_show', 'team_move', 'team_close_unrecorded', 'need_team', 'take_units', 'queue_guest_mail', 'cannot_supply', 'supply_again', 'refund_due')`;
    assert.deepEqual([...open], []);
  } finally { await db.end(); }
});
T('not chosen by the pick-up time: cancelled by itself then, never before, once, all of it owed back', async () => {
  const b = await paid(); await pickAt(b, 3600); await cant(b);
  const sweep = () => createHoldSweep({ worker: w.worker, also: [() => cancelUnanswered(w.worker)] }).runOnce();
  await w.owner`update booking.bookings set overbooking_deadline = now() - interval '5 hours', overbooking_escalated_at = now() - interval '5 hours' where id = ${b.id}`;   // the PMS rule's hours are long over
  await sweep();
  assert.equal((await w.row(b.ref)).status, 'confirmed');
  await pickAt(b, 0);
  assert.equal((await back(b)).json.error, 'choice_over');
  assert.equal((await move(b, await w.newShop())).json.error, 'choice_over');
  await Promise.all([sweep(), sweep(), sweep()]); await sweep();
  const x = await w.row(b.ref);
  assert.deepEqual([x.status, x.cancelledBy, (await refund(b.id)).amount, await w.sold(b.shop)], ['cancelled', 'shop', x.paidAmount, 0]);
  assert.deepEqual((await kinds(b.id)).filter((k) => /cancelled/.test(k)), ['email.booking_cancelled', 'email.shop_booking_cancelled']);
});
T('all three ways count as the shop cancelling, in every count', async () => {
  const shop = await w.newShop({ units: 3 }), all = [await paid({ shop }), await paid({ shop }), await paid({ shop })];
  for (const b of all) await cant(b);
  await cancel(all[0], await agree(all[0])); await move(all[1], await w.newShop()); await pickAt(all[2], 0); await cancelUnanswered(w.worker);
  const list = (await w.adm(`/shops?q=${shop.slug}&status=all`)).json.shops.find((s) => s.slug === shop.slug);
  const [n] = await w.owner`select count(*)::int as n from booking.bookings where shop_id = ${shop.id} and cancelled_by = 'shop'`;
  assert.deepEqual([n.n, list.shopCancels30d], [3, 3], JSON.stringify(list));
  const [{ cityId }] = await w.owner`select city_id from shop.shops where id = ${shop.id}`;
  const report = (await w.adm(`/reports?range=3&city=${cityId}`)).json.cancel;
  assert.ok(report.who.shop >= 3);
});
T('the bell speaks the traveller\'s language', async () => {
  for (const [language, said] of [['en', /can't give you the bike|has your bike after all/], ['th', /จัดรถให้คุณไม่ได้|จัดรถให้คุณแล้ว/]]) {
    const b = await paid({ who: await w.newUser('bell', { language }) }); await cant(b); await back(b);
    const rows = await w.owner`select title from core.notifications where user_id = ${b.who.id} and shop_id is null order by created_at desc limit 2`;
    for (const r of rows) assert.match(r.title, said);
    for (const m of (await w.mails(b.id)).filter((x) => /overbooked|supplied/.test(x.eventType))) assert.equal(m.payload.lang, language);
  }
});

/* ---------- two at once, each on a connection of its own ---------- */
T('the traveller cancels as the shop says it has no bike: one outcome, one refund', async () => {
  for (let i = 0; i < 3; i++) {
    const b = await paid(); await pickIn(b.ref, 5);
    const said = { expected: { refund: 0, fee: 0 } }, [c, s] = await race(b.id, () => cancel(b, said), () => cant(b)), x = await w.row(b.ref), owed = await refund(b.id);
    if (c.status === 200) assert.deepEqual([s.status, x.cancelledBy, owed], [409, 'guest', null]);   // first: late, nothing back, as they agreed
    else { assert.deepEqual([c.json.error, s.status, x.status, owed], ['terms_changed', 200, 'confirmed', null]); }   // second: better terms by now, asked again
    assert.equal(await w.sold(b.shop, dayOf(x)), x.status === 'confirmed' ? 1 : 0);
  }
});
T('the traveller moves as the shop takes it back: one of the two', async () => {
  for (let i = 0; i < 3; i++) {
    const b = await paid(), to = await w.newShop(); await cant(b);
    const [m, s] = await race(b.id, () => move(b, to), () => back(b)), x = await w.row(b.ref);
    assert.deepEqual([m.status, s.status].sort(), m.status === 201 ? [201, 409] : [200, 409], `${m.text} ${s.text}`);
    assert.deepEqual([x.status, await w.sold(b.shop), await w.sold(to)], m.status === 201 ? ['cancelled', 0, 1] : ['confirmed', 1, 0]);
  }
});
T('the traveller chooses as the pick-up time cancels it: once, the bike back once, one refund or a move', async () => {
  for (const way of ['cancel', 'move', 'cancel']) {
    const b = await paid({ units: 2 }), to = await w.newShop(), other = await paid({ shop: b.shop }); await cant(b); await pickAt(b, 0.35);
    const said = await agree(b), at = new Promise((r) => setTimeout(r, 400));
    const [r] = await race(b.id, () => (way === 'move' ? move(b, to) : cancel(b, said)), async () => { await at; await cancelUnanswered(w.worker); });
    await cancelUnanswered(w.worker);
    const x = await w.row(b.ref), rows = await w.owner`select count(*)::int as n from booking.fee_refunds where booking_id = ${b.id}`;
    assert.deepEqual([x.status, x.cancelledBy, rows[0].n], ['cancelled', 'shop', x.movedToBookingId ? 0 : 1], r.text);
    assert.equal((await kinds(b.id)).includes('email.shop_booking_cancelled'), true);
    assert.equal(await w.sold(b.shop), 1, 'the other booking keeps its bike'); assert.equal((await w.row(other.ref)).status, 'confirmed');
  }
});
T('no-show and pick-up pressed at once: the first one', async () => {
  for (let i = 0; i < 3; i++) {
    const b = await paid(); await pickAt(b, -7300);
    const [n, p] = await race(b.id, () => step(b, 'no-show'), () => step(b, 'pickup')), x = await w.row(b.ref);
    assert.deepEqual([n.status, p.status].sort(), [200, 409]);
    assert.deepEqual([x.status, await w.sold(b.shop, dayOf(x))], n.status === 200 ? ['no_show', 0] : ['picked_up', 1]);
  }
});
T('a no-show taken back as someone books the last bike: never two on one bike', async () => {
  for (let i = 0; i < 4; i++) {
    const b = await paid(), at = { from: day(1), to: day(3), pick: '10:00', drop: '10:00' };
    await w.owner`update shop.inventory_days set units_sold = 0 where fleet_line_id = ${b.shop.line}`;
    await w.owner`update booking.bookings set status = 'no_show', no_show_at = now(), pick_at = ${`${day(0)} 00:00:00+07`}, return_at = ${`${day(3)} 00:00:00+07`}, rental_days = 3 where id = ${b.id}`;
    const who = await w.newUser(), [u, n] = await Promise.all([team(b, 'undo-no-show', { reason: REASON }), w.book(b.shop, who, at)]);
    assert.deepEqual([u.status === 200, n.status === 201].sort(), [false, true], `${u.text} ${n.text}`);
    for (const d of [0, 1, 2]) assert.ok(await w.sold(b.shop, day(d)) <= 1, `day ${d}`);
    assert.equal(await w.sold(b.shop, day(1)), 1);
  }
});
T('many travellers cancel, move and book one shop\'s bikes at once: what is sold is what is booked', async () => {
  const shop = await w.newShop({ units: 6 }), to = await w.newShop({ units: 2 }), made = [];
  for (let i = 0; i < 6; i++) made.push(await paid({ shop }));
  await Promise.all(made.slice(0, 4).map((b) => cant(b)));
  const fresh = await Promise.all(Array.from({ length: 5 }, () => w.newUser())), said = await agree(made[5]);
  await Promise.all([...made.slice(0, 4).map((b) => move(b, to)), cancel(made[4], said), cancel(made[5], said), cancel(made[5], said), ...fresh.map((u) => w.book(shop, u))]);
  for (const s of [shop, to]) {
    const [{ n }] = await w.owner`select coalesce(sum(bike_count), 0)::int as n from booking.bookings where shop_id = ${s.id} and status in ('confirmed', 'awaiting_payment')`;
    assert.equal(await w.sold(s), n, s.slug);
  }
  assert.equal(await w.sold(to), 2);
  assert.equal((await w.owner`select count(*)::int as n from booking.bookings where shop_id = ${to.id} and status = 'confirmed'`)[0].n, 2);
});

/* ---------- 5) nobody recorded anything ---------- */
T('neither picked up nor a no-show, and the return time gone: the shop after a day, the team after three, and a way to close it', async () => {
  const b = await paid(), back1 = (days) => w.owner`update booking.bookings set pick_at = now() - make_interval(days => ${days + 1}), return_at = now() - make_interval(days => ${days}) where id = ${b.id}`;
  const told = async () => (await w.mails(b.id)).filter((m) => m.eventType === 'email.shop_return_overdue');
  const pass = () => w.worker.begin((tx) => lateReturnReminders(tx)), listed = async () => (await w.adm('/bookings?status=return_overdue&limit=100')).json.bookings.some((x) => x.refNo === b.ref);
  await redate(b.id, (tx) => tx`update booking.bookings set pick_at = now() - interval '47 hours', return_at = now() - interval '23 hours' where id = ${b.id}`); await pass();
  assert.deepEqual([(await told()).length, await listed()], [0, false]);
  await back1(1); await pass(); await pass();
  assert.deepEqual(once(await told()), ['email.shop_return_overdue']); assert.match(render('email.shop_return_overdue', (await told())[0].payload, SITE).text, /ถ้าลูกค้าไม่ได้มา กดไม่มารับ/);
  assert.equal(await listed(), false);
  await back1(3);
  assert.equal(await listed(), true);
  assert.equal((await team(b, 'return', { reason: '' })).status, 422);
  const r = await team(b, 'return', { reason: REASON }), x = await w.row(b.ref);
  assert.deepEqual([r.status, x.status, x.pickedUpAt.getTime() === x.pickAt.getTime(), !!x.returnedAt, await refund(b.id)], [200, 'returned', true, true, null], r.text);
  const c = await paid(); await w.owner`update booking.bookings set pick_at = now() - interval '5 days', return_at = now() - interval '4 days' where id = ${c.id}`;
  assert.equal((await team(c, 'no-show', { who: 'shop', reason: REASON })).status, 200);
});

/* ---------- 7) held and never paid ---------- */
T('five holds run out in 24 hours: no sixth until 24 hours after the first; their own cancellations are not counted', async () => {
  const shop = await w.newShop({ units: 9 }), who = await w.newUser(), run = async () => { const b = await w.hold(shop, who); await w.endsIn(b.refNo, 0); await w.worker`select booking.expire_due()`; return b; };
  const kept = await w.hold(shop, who); await cancel({ ref: kept.refNo, who });
  const first = await run(); for (let i = 0; i < 3; i++) await run();
  const key = crypto.randomUUID(), sent = await w.book(shop, who, {}, { key }); assert.equal(sent.status, 201, 'four are allowed');
  await w.endsIn(sent.json.booking.refNo, 0); await w.worker`select booking.expire_due()`;
  const no = await w.book(shop, who);
  assert.deepEqual([no.status, no.json.error, no.json.max], [409, 'too_many_expired_holds', 5]);
  assert.equal(new Date(no.json.until).getTime(), (await w.row(first.refNo)).expiresAt.getTime() + 24 * 36e5);
  assert.equal((await w.book(shop, who, {}, { key })).status, 201, 'the same request sent again answers as it did');
  assert.equal((await w.book(shop, await w.newUser())).status, 201, 'only this account');
  await w.endsIn(first.refNo, -24 * 3600);
  assert.equal((await w.book(shop, who)).status, 201);
  const was = await w.set('booking.max_expired_holds', 2); try { assert.equal((await w.book(shop, who)).json.error, 'too_many_expired_holds'); } finally { await w.set('booking.max_expired_holds', was); }
});
