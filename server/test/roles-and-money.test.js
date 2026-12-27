/* What the database checks by itself of money going out (KickRent spec 3.15; 0155), whoever asks: a yes is of somebody who has just signed in, the back
   office asks about one sign-in at a time, money used for a booking goes back for a decision, the difference of a change of dates is that of the booking
   as it is then, and each side cancels in its own name. With the pretend Beam. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

const WHY = 'ตรวจแล้ว คืนได้';
let R, w, mock, db, a, b2, shops;
before(async () => {
  if (SKIP) return;
  R = await refundWorld(); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 3 }); await noOwner();
  const admin = async () => { const u = await w.newUser('roles'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, 'admin')`; await w.adminFor(u.id, 30); return u; };
  a = await admin(); b2 = await admin(); shops = [await R.shopAt(1), await R.shopAt(1)];
});
after(async () => { if (SKIP) return; await noOwner(); await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id])}`; await db.end(); await R.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await noOwner(); await fn(); });
const noOwner = () => R.past((tx) => tx`delete from core.platform_owner`);
const code = (s, m) => (e) => e.code === s && (!m || m.test(e.message)), FIXED = '42501', RULE = '23514';
const at = (days, from = 30) => ({ from: day(from), to: day(from + days), pick: '10:00', drop: '10:00' });

/* ---------- who says yes ---------- */
/** a refund that waits for two people */
const waiting = async () => { const was = await w.set('money.refund_day_cap', 0); try { const b = await R.owed(); await R.run(b); const [s] = await R.sends(b); assert.equal(s.status, 'needs_approval'); return s; } finally { await w.set('money.refund_day_cap', was); } };
const by = (who, how, fn) => db.begin(async (tx) => { if (how) await w.signedIn(tx, how.of ?? who.id, how); await tx`select set_config('app.user_id', ${who.id}, true)`; return fn(tx); });
const count = async (id) => (await w.owner`select 1 from pay.fee_refund_approvals where send_id = ${id}`).length;
T('a yes to money going out is of the one who has just signed in, with a passkey or the app, on the team’s own site', async () => {
  const s = await waiting(), yes = (who, how) => by(who, how, async (tx) => (await tx`select pay.approve_refund(${s.id}, ${WHY}) as r`)[0].r), no = code('P0001', /fresh_sign_in_required/);
  await assert.rejects(yes(a, null), no, 'no sign-in at all'); await assert.rejects(yes(a, { method: 'passkey', of: b2.id }), no, 'somebody else’s'); await assert.rejects(yes(a, { method: 'passkey', minutes: 11 }), no, 'not a recent one'); await assert.rejects(yes(a, { method: 'passkey', app: 'partner' }), no, 'the shops’ site');
  for (const method of ['email', 'phone', 'google', 'line', 'backup_code']) await assert.rejects(yes(a, { method }), no, method);
  await assert.rejects(db.begin(async (tx) => { const token = await w.signedIn(tx, a.id, { method: 'passkey' }); await w.owner`update auth.session set "expiresAt" = now() - interval '1 second' where token = ${token}`; await tx`select pay.approve_refund(${s.id}, ${WHY})`; }), no, 'signed out since');
  assert.equal(await count(s.id), 0); assert.equal(await yes(a, { method: 'passkey', minutes: 9 }), 'needs_approval'); assert.equal(await yes(b2, { method: 'totp', app: 'admin' }), 'ready');
});
T('the same for a transfer the team makes itself, and through the API as before', async () => {
  const i = await waiting(); const r = await w.adm('/approvals', { method: 'POST', token: a.token, body: { items: [{ id: i.id, amount: Number(i.amount) }], reason: WHY } }); assert.equal(r.status, 200, r.text); assert.equal(await count(i.id), 1);
  /* both tables of approvals are checked in the one place */
  const on = await w.owner`select tgrelid::regclass::text as t from pg_trigger where tgfoid = 'pay.approver_is_self()'::regprocedure and tgenabled = 'O' order by 1`; assert.deepEqual(on.map((x) => x.t), ['pay.fee_refund_approvals', 'pay.hand_approvals']);
  await assert.rejects(w.owner.begin(async (tx) => { await tx`select set_config('app.user_id', ${b2.id}, true)`; await tx`insert into pay.hand_approvals (send_id, account_id, amount) values (${i.id}, ${i.id}, 1)`; }), code('P0001', /fresh_sign_in_required/));
});
T('who asks for a refund counts as the first yes only when just signed in; what they asked for waits for people either way', async () => {
  for (const [how, n] of [[null, 0], [{ method: 'passkey', minutes: 11 }, 0], [{ method: 'passkey' }, 1]]) {
    const b = await R.paid(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b);
    const [{ ids }] = await by(a, how, (tx) => tx`select pay.refund_off_rule(${b.ref}, 3000, ${WHY}) as ids`); assert.equal(await count(ids[0]), n); await R.run(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId)], [['needs_approval'], 0]);
  }
});

/* ---------- the sign-ins ---------- */
T('the back office asks about one sign-in and is told of that one; it cannot read the codes of the others', async () => {
  const token = a.token.split('.')[0]; await assert.rejects(db`select token from auth.session limit 1`, code(FIXED)); await assert.rejects(db`select 1 from auth.session where token = ${token}`, code(FIXED));
  const rows = await db`select * from auth.session_by(${token})`; assert.deepEqual([rows.length, rows[0].userId, 'token' in rows[0]], [1, a.id, false]); for (const t of ['', '%', null, 'no']) assert.equal((await db`select 1 from auth.session_by(${t})`).length, 0);
  for (const on of [w.sql, w.worker]) await assert.rejects(on`select 1 from auth.session_by(${token})`, code(FIXED)); for (const on of [db, w.sql, w.worker]) await assert.rejects(on`select pay.proven_sign_in(${a.id})`, code(FIXED));
  assert.equal((await w.adm('/me', { token: a.token })).status, 200); assert.equal((await db`select "createdAt" from auth.session where "userId" = ${a.id} limit 1`).length, 1, 'when they last signed in is still shown');
});

/* ---------- money used for a booking ---------- */
T('money used for a booking goes back for a decision written down, or for one that people must say yes to; the worker writes neither', async () => {
  const b = await R.paid(), [c] = await w.owner`select * from pay.fee_charges where charge_id = ${b.chargeId}`, put = (on, over = {}) => on`insert into pay.fee_refund_sends ${on({ provider: c.provider, mode: c.mode, feeChargeId: c.id, bookingId: b.id, reason: 'cancelled', amount: 1000, ...over })} returning id`;
  for (const on of [w.worker, w.owner]) await assert.rejects(put(on), code(RULE, /refund_no_decision/)); await assert.rejects(put(w.worker, { needsPeople: 'off_rule' }), code(FIXED)); await R.run(b); assert.deepEqual([await R.states(b), await R.out(b.chargeId)], [[], 0]);
  /* called off before anybody said yes: sent again, it would go without them */
  const [s] = await put(w.owner, { needsPeople: 'off_rule' }); await w.worker`update pay.fee_refund_sends set status = 'cancelled' where id = ${s.id}`; await assert.rejects(put(w.worker, { retryOf: s.id }), code(RULE, /refund_no_decision/));
  await R.cancel(b); await R.run(b); assert.equal(await R.out(b.chargeId), 3000, 'owed for the cancellation: as before');
});
T('what two people said yes to and failed goes again without asking them twice', async () => {
  const b = await R.paid(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b); const [{ ids }] = await by(a, { method: 'passkey' }, (tx) => tx`select pay.refund_off_rule(${b.ref}, 3000, ${WHY}) as ids`);
  await by(b2, { method: 'passkey' }, (tx) => tx`select pay.approve_refund(${ids[0]}, ${WHY})`); await R.run(b); await R.end(b, false); await R.run(b); await R.run(b); await R.run(b); assert.deepEqual((await R.states(b))[0], 'failed'); assert.equal((await R.sends(b)).length, 2); assert.equal(await R.out(b.chargeId), 3000);
});

/* ---------- the difference of a change of dates ---------- */
T('the difference that goes back is of the dates and the rent the booking has when it is written down', async () => {
  const b = await R.paid({}, { extra: at(4) }), as = (fn) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${b.who.id}, true)`; return fn(tx); }), was = await w.row(b.ref), T3 = [`${day(30)} 10:00+07`, `${day(33)} 10:00+07`];
  const part = (tx, base, n, [p, r]) => tx`select booking.refund_part(${b.id}, ${base}, ${n}, ${p}::timestamptz, ${r}::timestamptz)`, rent = (tx, n) => tx`update booking.bookings set rent_amount = ${n}, total_amount = ${n}, pay_at_shop_amount = ${n} where id = ${b.id}`, days = (tx) => tx`select booking.change_dates(${b.id}, ${T3[0]}::timestamptz, ${T3[1]}::timestamptz, 3)`;
  await assert.rejects(as((tx) => part(tx, 75000, 3000, T3)), code(RULE, /part_other_dates/), 'the booking keeps its days'); await assert.rejects(as(async (tx) => { await part(tx, 75000, 3000, [was.pickAt, was.returnAt]); await rent(tx, 75000); }), code(RULE, /part_other_dates/), 'no other days');
  await assert.rejects(as(async (tx) => { await part(tx, 75000, 3000, T3); await days(tx); }), code(RULE, /part_other_rent/), 'the rent is as it was');
  assert.equal((await w.owner`select 1 from booking.fee_part_refunds where booking_id = ${b.id}`).length, 0);
  const q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q, r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } }); assert.equal(r.status, 200, r.text); await R.run(b); assert.equal(await R.out(b.chargeId), 3000);
});
T('an add-on asked for since is not in the rent the fee is of: the difference still goes back', async () => {
  const b = await R.paid({}, { extra: at(4) }); await R.past(async (tx) => { const [x] = await tx`select id, shop_id from booking.bookings where id = ${b.id}`, [ad] = await tx`select id from shop.addons limit 1`;
    await tx`insert into booking.booking_addons (shop_id, booking_id, addon_id, name_snapshot, unit_price, charge_per, quantity, line_amount) values (${x.shopId}, ${b.id}, ${ad.id}, 'x', 5000, 'rental', 1, 5000)`; await tx`update booking.bookings set addons_amount = 5000, total_amount = total_amount + 5000, pay_at_shop_amount = pay_at_shop_amount + 5000 where id = ${b.id}`; });
  const q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, { totalAmount, due, freeEnds, refund, keep } = q, r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount, due, freeEnds, refund, keep } }); assert.equal(r.status, 200, r.text);
  const [f] = await w.owner`select base_amount from booking.booking_fees where booking_id = ${b.id}`; assert.ok(totalAmount - f.baseAmount > 0); assert.equal(refund, 3000);
});

/* ---------- who cancelled ---------- */
const site = (user, shop, fn) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${user.id}, true), set_config('app.shop_id', ${shop?.id ?? ''}, true)`; return fn(tx); });
const cancelled = (b, whom) => (tx) => tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = ${whom}, cancel_fee = 0 where id = ${b.id} returning id`;
T('the traveller’s side cancels as the traveller and the shop’s as the shop', async () => {
  const b = await R.paid({}, { shop: shops[0] }); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`;
  for (const whom of ['shop', 'platform']) await assert.rejects(site(b.who, null, cancelled(b, whom)), code(FIXED, /cancelled_by/), whom); for (const whom of ['guest', 'platform']) await assert.rejects(site(w.boss, b.shop, cancelled(b, whom)), code(FIXED, /cancelled_by/), whom);
  await assert.rejects(site(b.who, null, (tx) => tx`update booking.bookings set pms_status = 'conflict' where id = ${b.id}`), code(FIXED, /pms_status/)); assert.equal(await R.state(b), 'confirmed');
  assert.equal((await site(b.who, null, cancelled(b, 'guest'))).length, 1); await R.run(b); assert.equal(await R.out(b.chargeId), 0, 'past the free time');
});
T('a traveller whose shop said it has no bike moves, or cancels, as the shop’s doing; without that word there is no moving', async () => {
  const [from, to] = shops, move = (b) => R.post(`/bookings/${b.ref}/move`, b.who, { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }], expected: { freeEnds: true } }), said = async (b) => { const r = await w.shopApi(b.shop, `/bookings/${b.ref}/cannot-supply`, { method: 'POST', body: { reason: 'รถเสียก่อนวันรับ' } }); assert.equal(r.status, 200, r.text); };
  const x = await R.paid({}, { shop: from, extra: at(2, 40) }); assert.equal((await move(x)).status, 409); await said(x); const r = await move(x); assert.equal(r.status, 201, r.text); assert.equal((await w.row(x.ref)).cancelledBy, 'shop');
  const y = await R.paid({}, { shop: from, extra: at(2, 50) }); await said(y); await R.cancel(y); assert.equal((await w.row(y.ref)).cancelledBy, 'shop'); await R.run(y); assert.equal(await R.out(y.chargeId), 6000, 'all of it: two days');
});
