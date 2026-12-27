/* The booking fee paid at the provider (KickRent spec 3.3, 3.13, 3.15; server/pay/links.js, settle.js, runner.js, routes/pay-link.js; 0121), with the pretend
   Beam: the link, every way money can come in and whichever way we hear of it, dying half-way, and two things at the same moment. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { ASKS, nextAsk } from '../pay/runner.js';
import { beamWorld } from './beam-world.js';
import { day, SKIP } from './hold-world.js';

let B, w, mock;
before(async () => { if (SKIP) return; B = await beamWorld(); ({ w, mock } = B); });
after(async () => { await B?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const made = () => mock.requests.filter((r) => r.method === 'POST' && r.path === 'payment-links');
const mailsOf = async (b, type) => (await w.mails(b.firstId ?? b.id)).concat(b.firstId ? await w.mails(b.id) : []).filter((m) => m.eventType === type);
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const eachWay = (name, fn) => { for (const how of ['message', 'asking', 'both']) T(`${name} · ${how}`, () => fn((b) => B.WAYS[how](b), how)); };

/* ---------- the link ---------- */
T('pressed: written down first, asked for with nothing locked, and the address is told to its traveller alone', async () => {
  const b = await B.booking(); let seen;
  const slow = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, createLink: async (x) => { seen = await w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${b.id} for update nowait`; await tx`select 1 from booking.booking_fees where booking_id = ${b.id} for update nowait`; return tx`select status, provider_link_id from pay.fee_links where id = ${x.reference} for update nowait`; }); return B.pay.createLink(x); } };
  const r = await B.press(b, B.appWith(B.runnerWith({ pay: slow }))); assert.equal(r.status, 200, r.text); assert.deepEqual([...seen], [{ status: 'creating', providerLinkId: null }]);
  const l = await B.link(b); assert.deepEqual([l.status, l.kind, l.amount, l.url, l.createdBy], ['open', 'booking', 3000, r.json.url, b.who.id]); assert.equal(r.json.state, 'open'); assert.ok(r.json.leftSeconds > 800 && r.json.leftSeconds <= 900); assert.equal(new Date(r.json.expiresAt).getTime(), l.expiresAt.getTime()); assert.equal(l.expiresAt - l.askAt, 60_000, 'asked about a minute before its end, whoever wrote it down');
  const page = mock.page(l.providerLinkId); assert.deepEqual([page.amount, page.methods, page.back], [3000, ['CARD', 'QR_PROMPT_PAY'], `https://site.example/pay/back/${b.ref}`]);
  const other = await B.person(); assert.equal((await B.press({ ...b, who: other })).status, 404); assert.equal((await w.call(B.app, `/api/bookings/${b.ref}/pay`, { method: 'POST', body: {} })).status, 401);
  for (const p of [`/bookings/${b.ref}`, `/bookings/${b.ref}/payment`, '/bookings']) assert.ok(!(await B.get(p, b.who)).text.includes('beam-mock.invalid'), p);
  assert.ok(!B.said.join().includes('invalid')); const [{ n }] = await w.owner`select count(*)::int as n from sys.audit_log where after::text like '%beam-mock.invalid%'`; assert.equal(n, 0);
  const p = (await B.get(`/bookings/${b.ref}/payment`, b.who)).json; assert.deepEqual([p.simulate, p.payHere, p.feeMoney], [false, true, null]); assert.equal((await B.post(`/bookings/${b.ref}/simulate-payment`, b.who)).status, 404, 'nothing is pretended here');
});
T('pressed many times at once, in tabs and at other copies of the server: one link, and the same one after', async () => {
  const b = await B.booking(), n = made().length, copies = [B.app, B.appWith(B.runnerWith()), B.appWith(B.runnerWith())], r = await Promise.all(Array.from({ length: 9 }, (_, i) => B.press(b, copies[i % 3])));
  assert.ok(r.every((x) => [200, 202].includes(x.status)), r.map((x) => x.text).join()); assert.equal(r.filter((x) => x.status === 200).length >= 1, true); assert.equal(made().length, n + 1); assert.equal((await B.links(b)).length, 1);
  const again = await B.press(b); assert.equal(again.status, 200); assert.equal(again.json.url, r.find((x) => x.status === 200).json.url); assert.equal(made().length, n + 1);
});
T('no answer, whichever kind: being prepared, not an error; the same request word for word until there is one, and never a second link', async () => {
  for (const kind of ['before', 'after', 'server_error', 'server_error_after', 'busy', 'strange_code', 'not_json', 'slow']) {
    const b = await B.booking(), n = made().length; mock.trouble(kind, { on: 'payment-links' }); const r = await B.press(b); assert.deepEqual([r.status, r.json], [202, { state: 'preparing' }], kind); assert.equal((await B.link(b)).status, 'creating');
    assert.equal((await B.press(b)).status, 202, 'its turn is not up'); assert.equal(made().length, n + 1); await B.due(); await B.runner.runOnce(); const l = await B.link(b), sent = made().slice(n); assert.equal(l.status, 'open', kind); assert.equal(sent.length, 2); assert.deepEqual(sent[1], sent[0]); assert.equal((await B.links(b)).length, 1);
    const p = await B.press(b); assert.equal(p.json.url, l.url); assert.equal(sent[0].key, l.idemKey);
  }
});
T('the server died after writing the link down: the next one asks, and a press whose turn has come does too', async () => {
  const a = await B.booking(), b = await B.booking(); for (const x of [a, b]) assert.equal((await B.runner.links.prepare({ customerId: x.who.id, bookingId: x.id })).state, 'make'); assert.equal((await B.press(a)).status, 202);
  await B.due(); assert.equal((await B.press(a)).status, 200); await B.runner.runOnce(); assert.equal((await B.link(b)).status, 'open');
});
T('the provider answered and it could not be written down: being prepared, no word of the database in the log, and the same link at the next turn', async () => {
  const b = await B.booking(), n = made().length; await w.owner.unsafe("create function pay.test_break() returns trigger language plpgsql as $$ begin raise exception 'broken with %', new.url; end $$; create trigger zz_test_break before update of url on pay.fee_links for each row when (new.url is not null) execute function pay.test_break()");
  try { assert.deepEqual((await B.press(b)).json, { state: 'preparing' }); } finally { await w.owner.unsafe('drop trigger zz_test_break on pay.fee_links; drop function pay.test_break()'); }
  assert.doesNotMatch(B.said.join(), /broken with|invalid/); await B.due(); await B.runner.runOnce(); assert.equal((await B.link(b)).status, 'open'); assert.deepEqual(made()[n + 1], made()[n]);
});
T('refused by the provider: said so, the team hears, and not a storm of tries', async () => {
  const no = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, createLink: (x) => B.pay.createLink({ ...x, amount: 1 }) }, app = B.appWith(B.runnerWith({ pay: no })), b = await B.booking();
  for (let i = 0; i < 3; i++) { const r = await B.press(b, app); assert.deepEqual([r.status, r.json.error], [503, 'payment_unavailable']); } const l = await B.links(b); assert.equal(l.length, 1); assert.deepEqual([l[0].status, l[0].lastError], ['failed', 'amount']);
  assert.equal((await w.owner`select risk from sys.audit_log where action = 'payment.link_refused' and entity_id = ${l[0].id}`)[0].risk, 'risky'); assert.equal((await w.owner`select pay.had_link(${b.id}) as x`)[0].x, false, 'they were never given a way to pay');
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.fee_links set updated_at = now() - interval '1 minute' where id = ${l[0].id}`; }); assert.equal((await B.press(b)).status, 200, 'and it may be tried again later');
});
T('the booking ended while the provider was thinking: the address is told to nobody, and the link is closed as soon as its number is known', async () => {
  for (const end of ['cancel', 'timeout', 'stop']) {
    const b = await B.booking(), slow = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, createLink: async (x) => { const l = await B.pay.createLink(x);
      if (end === 'cancel') assert.equal((await B.post(`/bookings/${b.ref}/cancel`, b.who)).status, 200); else if (end === 'timeout') await B.expired(b, 1); else await w.set('money.collect_on', false); return l; } };
    const r = await B.press(b, B.appWith(B.runnerWith({ pay: slow }))); assert.deepEqual([r.status, r.json], [202, { state: 'preparing' }], end); const l = await B.link(b); assert.equal(l.status, 'closing'); assert.ok(l.providerLinkId);
    if (end === 'stop') { await w.set('money.collect_on', true); assert.equal((await B.press(b)).status, 202, 'not a second one while the first may still be paid'); } mock.advance(3000); await B.due(); await B.runner.runOnce(); mock.advance(3000); await B.due(); await B.runner.runOnce(); assert.equal((await B.link(b)).status, 'disabled', end); assert.equal(mock.page(l.providerLinkId).status, 'DISABLED');
  }
});
T('over: cancelled, given up, no bike to give, returned, or run out: the link is closing in the same moment, and asked to close until the provider says so', async () => {
  const ends = { cancel: [B.booking, (b) => B.post(`/bookings/${b.ref}/cancel`, b.who)], given_up: [B.dates, (b) => B.post(`/bookings/${b.ref}/change-dates/cancel`, b.who)], no_bike: [B.dates, (b) => B.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })],
    returned: [B.part, (b) => B.R.step({ ...b, ref: b.first }, 'return')], ran_out: [B.booking, (b) => B.expired(b)], dates_ran_out: [B.dates, (b) => B.expired(b)], part_ran_out: [B.part, (b) => B.expired(b)] };
  for (const [name, [make, end]] of Object.entries(ends)) {
    const b = await make(); await B.opened(b); const r = await end(b); if (r) assert.equal(r.status, 200, `${name} ${r.text}`); let l = await B.link(b); assert.equal(l.status, 'closing', name);
    mock.trouble('server_error', { on: 'payment-links' }); await B.runner.runOnce(); l = await B.link(b); assert.equal(l.status, 'closing'); assert.ok(l.workAt > new Date(), 'later'); mock.advance(3000); await B.due(); await B.runner.runOnce(); mock.advance(3000); await B.due(); await B.runner.runOnce(); assert.equal((await B.link(b)).status, 'disabled', name);
    const p = await B.press(b); assert.equal(p.status, 409, p.text); assert.match(p.json.error, /payment_expired|change_expired|payment_not_needed/);
  }
});
T('collecting stopped: nothing is held, open links are closed, and money that came in is decided as ever', async () => {
  const shop = await B.shopAt(1), who = await B.person(), paid = await B.booking(), left = await B.booking(), rich = await B.shopAt(1, 2500), d = await w.hold(rich, who), ride = await B.R.riding({ free: false });
  await w.pay(d.refNo, who); const id = await B.opened(paid); await B.opened(left); mock.pay(id); await w.set('money.collect_on', false);
  try {
    const r = await w.book(shop, who, {}, { on: B.app }); assert.deepEqual([r.status, r.json.error], [503, 'fee_payments_off']); assert.equal(await w.sold(shop), 0); assert.equal((await B.press(left)).json.error, 'fee_payments_off');
    const to = { from: day(30), to: day(33), pick: '10:00', drop: '10:00' }, q = (await B.get(`/bookings/${d.refNo}/change-dates?${new URLSearchParams(to)}`, who)).json; assert.equal((await B.post(`/bookings/${d.refNo}/change-dates`, who, { ...to, expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds } })).json.error, 'fee_payments_off');
    assert.equal((await B.post(`/bookings/${ride.ref}/parts`, ride.who, { to: day(3), drop: '10:00', expected: { days: 2, totalAmount: 50000, bookingFee: 3000 } })).json.error, 'fee_payments_off'); assert.equal((await B.get(`/bookings/${left.ref}/payment`, left.who)).json.payHere, false);
    await B.hear(); await B.runner.runOnce(); assert.equal(await B.state(paid), 'confirmed'); assert.deepEqual(await B.outcome(paid), ['applied']); assert.equal((await B.link(left)).status, 'closing');
  } finally { await w.set('money.collect_on', true); }
  mock.advance(3000); await B.due(); await B.runner.runOnce(); assert.equal((await B.link(left)).status, 'disabled'); assert.equal((await B.press(left)).status, 200, 'opened again: a new link'); assert.equal((await B.links(left)).length, 2);
});

/* ---------- money in time ---------- */
eachWay('paid in time: a booking, a difference for new dates, days past the free ones', async (know) => {
  for (const kind of ['booking', 'dates', 'part']) {
    const b = await B.made[kind](), id = await B.opened(b); mock.pay(id, { method: 'QR_PROMPT_PAY' }); await know(b); assert.deepEqual(await B.outcome(b), ['applied'], kind); assert.equal(await B.state(b), kind === 'dates' ? 'paid' : 'confirmed'); assert.equal((await B.link(b)).status, 'paid');
    if (kind === 'booking') { const r = await w.row(b.ref); assert.deepEqual([r.paidVia, r.paidAmount], ['beam', 3000]); const m = await mailsOf(b, 'email.booking_confirmed'); assert.equal(m.length, 1); assert.match(m[0].payload.pin, /^\d{4,8}$/); assert.equal(m[0].payload.late, undefined); }
    if (kind === 'dates') { const [r] = await w.owner`select paid_via, due_amount from booking.date_changes where id = ${b.change}`; assert.deepEqual([r.paidVia, r.dueAmount], ['beam', b.due]); assert.equal((await mailsOf(b, 'email.booking_dates_changed')).length, 1); assert.equal((await w.row(b.ref)).rentalDays, 3); }
    if (kind === 'part') { assert.equal(await B.R.back({ id: b.firstId }), B.R.is(b, 2)); assert.equal((await mailsOf(b, 'email.booking_extension')).filter((m) => m.payload.result === 'part').length, 1); }
    await B.sane(b); await know(b); assert.equal((await B.charges(b)).length, 1, 'told again: nothing more'); assert.equal((await B.press(b)).json.error, 'payment_not_needed');
  }
});
T('the messages in any order, twice, some lost, and before we wrote the link’s number down: one end', async () => {
  for (const o of [{ shuffle: true, twice: true }, { drop: 'charge.succeeded' }, { drop: 'payment_link.paid' }]) { const b = await B.booking(), id = await B.opened(b); mock.pay(id); await B.hear(o); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), ['applied'], JSON.stringify(o)); await B.sane(b); }
  const b = await B.booking(); mock.trouble('after', { on: 'payment-links' }); assert.equal((await B.press(b)).status, 202); const l = await B.link(b), sent = made().at(-1).body, found = { id: (await B.pay.createLink({ reference: l.id, key: l.idemKey, amount: 3000, expiresAt: l.expiresAt, description: sent.order.description, returnUrl: sent.redirectUrl })).linkId };
  assert.equal(l.providerLinkId, null); mock.pay(found.id); await B.hear(); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), ['applied']); assert.deepEqual([(await B.link(b)).status, (await B.link(b)).providerLinkId], ['paid', found.id]);
});
T('a payment that failed, or was left half-way, changes nothing and the link goes on', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id, { succeeds: false }); const c = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); await B.WAYS.both(b); assert.deepEqual(await B.outcome(b), []); assert.equal(await B.state(b), 'awaiting_payment'); assert.equal((await B.press(b)).status, 200); mock.settle(c); await B.WAYS.message(b); assert.equal(await B.state(b), 'confirmed');
});
T('with the provider’s own API down a signed message is enough; with no message at all, asking finds it', async () => {
  const none = () => { throw new Error('asked'); }, deaf = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, chargesOf: none, readLink: none, createLink: none, disableLink: none }, b = await B.booking(), late = await B.booking(), id = await B.opened(b), id2 = await B.opened(late);
  await B.expired(late); mock.pay(id); mock.pay(id2); await B.hear({ drop: 'payment_link.paid' }); await B.runnerWith({ pay: deaf }).runOnce(); for (const x of [b, late]) assert.equal(await B.state(x), 'confirmed');
  const c = await B.booking(); mock.pay(await B.opened(c)); mock.take(); await B.runner.runOnce(); assert.equal(await B.state(c), 'awaiting_payment', 'not its time to be asked'); assert.equal((await B.post(`/bookings/${c.ref}/pay/check`, c.who)).status, 202); await B.runner.runOnce(); assert.equal(await B.state(c), 'confirmed');
});
T('back from the page: asked sooner, a few seconds apart, and no proof of anything', async () => {
  const b = await B.booking(); await B.opened(b); const asks = () => mock.requests.filter((r) => r.path === 'charges').length, n = asks(); for (let i = 0; i < 6; i++) { assert.equal((await B.post(`/bookings/${b.ref}/pay/check`, b.who)).status, 202); await B.runner.runOnce(); }
  assert.equal(asks(), n + 1); assert.equal(await B.state(b), 'awaiting_payment'); assert.equal((await B.post(`/bookings/${b.ref}/pay/check`, await B.person())).status, 404);
});

/* ---------- money late ---------- */
eachWay('late, and the bikes and the trip’s seats still free: all of it back, a PIN, and an email that says so', async (know) => {
  const shop = await B.shopAt(1), trip = await w.newTrip(shop), who = await B.person(), b = await B.booking({ shop, who, extra: { package: { id: trip.packageId, departureId: trip.departureId, day: day(30), adults: 2 } } }), id = await B.opened(b); await B.expired(b, 600);
  assert.deepEqual([await B.state(b), await w.sold(shop), await w.seats(trip)], ['payment_expired', 0, 0]); mock.pay(id); await know(b); assert.deepEqual(await B.outcome(b), ['applied late']); assert.equal(await B.state(b), 'confirmed'); assert.deepEqual([await w.sold(shop), await w.seats(trip)], [1, 2]);
  const m = await mailsOf(b, 'email.booking_confirmed'); assert.equal(m.length, 1); assert.equal(m[0].payload.late, true); assert.match(m[0].payload.pin, /^\d{4,8}$/); assert.ok((await B.bells(b)).some((x) => x.startsWith('ได้รับเงินแล้ว ยืนยันการจองให้คุณแล้ว')));
  const [t] = await w.owner`select status, unconfirmed from tour.bookings where bike_booking_id = ${b.id}`; assert.deepEqual([t.status, t.unconfirmed], ['confirmed', false]); await B.sane(b); const p = await w.shopApi(shop, `/bookings/${b.ref}`); assert.equal(p.status, 200);
  for (const s of [p.text, JSON.stringify(await mailsOf(b, 'email.shop_booking_new'))]) assert.doesNotMatch(s, /"late"|beam|bookingFee|feeMoney/i, 'the shop is told nothing of it');
});
/** a late payment that cannot be used: the booking stays over, all of it is on its way back, and the traveller is told that and no more */
const backs = async (b, know, reason, { state = 'payment_expired', sends = 1, why } = {}) => {
  const id = (await B.link(b)).providerLinkId; mock.pay(id); await know(b); const c = (await B.charges(b)).at(-1); assert.deepEqual([c.outcome, c.outcomeReason, c.sends.length, c.sends[0]?.status], ['refund', reason, sends, 'planned'], reason); assert.equal(await B.state(b), state, reason); await B.sane(b, { stock: false });
  const m = await mailsOf(b, 'email.booking_fee_returning'); assert.equal(m.length, 1, reason); if (why) assert.equal(m[0].payload.why, why); assert.equal((await B.bells(b)).filter((x) => x.startsWith('ได้รับเงินแล้ว กำลังคืนให้คุณ')).length, 1);
  const f = (await B.get(`/bookings/${b.ref}`, b.who)).json.booking.feeMoney; assert.deepEqual([f.returning, f.returned], [c.amount, 0]);
};
eachWay('late, and one thing or another in the way: all of it goes back', async (know) => {
  { const b = await B.booking(); await B.opened(b); await B.expired(b); assert.equal((await w.book(b.shop, await B.person())).status, 201); await backs(b, know, 'sold_out', { why: 'late' }); assert.equal(await w.sold(b.shop), 1); }
  { const shop = await B.shopAt(2), trip = await w.newTrip(shop, { seats: 2 }), pack = { package: { id: trip.packageId, departureId: trip.departureId, day: day(30), adults: 2 } }, b = await B.booking({ shop, extra: pack }); await B.opened(b); await B.expired(b); assert.equal((await w.bookTrip(trip, await B.person(), { adults: 1 })).status, 201); await backs(b, know, 'sold_out'); assert.deepEqual([await w.sold(shop), await w.seats(trip)], [0, 1], 'not the bikes alone'); }
  { const b = await B.booking(); await B.opened(b); await B.expired(b, 3700); await backs(b, know, 'too_late'); }
  { const b = await B.booking(); await B.opened(b); await B.expired(b); await w.owner`update booking.bookings set pick_at = now() - interval '1 minute' where id = ${b.id}`; await backs(b, know, 'pickup_passed'); }
  { const b = await B.booking(); await B.opened(b); await B.expired(b); await w.owner`update shop.shops set status = 'suspended' where id = ${b.shop.id}`; await backs(b, know, 'shop_closed'); await w.owner`update shop.shops set status = 'active' where id = ${b.shop.id}`; }
  { const b = await B.booking(); await B.opened(b); await B.expired(b); await w.owner`insert into core.customer_blocks (user_id, reason) values (${b.who.id}, 'ทดสอบ')`; await backs(b, know, 'customer_blocked'); }
  { const b = await B.booking(), other = await B.shopAt(1); await B.opened(b); await B.expired(b); await w.hold(other, b.who); await backs(b, know, 'booked_again'); }
});
T('late: the limits on one account, and a day the shop has closed since, are a new booking’s; another day’s booking is not in the way', async () => {
  const later = { from: day(50), to: day(51) }, late = async (o) => { const b = await B.booking(o); await B.opened(b); await B.expired(b); return b; };
  for (const [limit, qty] of [[{ BOOKING_MAX_OPEN: '1' }, 1], [{ BOOKING_MAX_OPEN_BIKES: '2' }, 2], [{ BOOKING_MAX_OPEN_BIKES_PER_SHOP: '2' }, 2]]) {
    const shop = await B.shopAt(9), b = await late({ shop, extra: { lines: [{ model: shop.model, plan: 'flex', qty }] } }), at = limit.BOOKING_MAX_OPEN_BIKES_PER_SHOP ? null : later; if (at) await w.hold(shop, b.who, at); mock.pay((await B.link(b)).providerLinkId); await B.hear(); const run = B.runnerWith({ env: { ...B.env, ...limit, ...(at ? {} : { BOOKING_MAX_OPEN_BIKES_PER_SHOP: '1' }) } });
    await run.runOnce(); assert.deepEqual(await B.outcome(b), ['refund limits'], JSON.stringify(limit)); assert.equal(await w.sold(shop), 0); await B.sane(b);
  }
  const c = await late(); await w.hold(await B.shopAt(1), c.who, later); mock.pay((await B.link(c)).providerLinkId); await B.WAYS.message(c); assert.deepEqual(await B.outcome(c), ['applied late']);
  const d = await late(); assert.equal((await w.shopApi(d.shop, '/closures', { method: 'POST', body: { from: day(30), to: day(30), reason: 'หยุด' } })).status < 300, true); mock.pay((await B.link(d)).providerLinkId); await B.WAYS.message(d); assert.deepEqual(await B.outcome(d), ['refund shop_closed']); assert.equal(await w.sold(d.shop), 0);
});
T('paid in time and heard of long after, our server having been down: judged by when it was paid', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.advance(-5 * 3600_000); mock.pay(id); mock.advance(5 * 3600_000); await B.expired(b, 4 * 3600); mock.take(); await B.WAYS.asking(b); assert.deepEqual(await B.outcome(b), ['applied late']); assert.equal(await B.state(b), 'confirmed'); await B.sane(b);
  const c = await B.booking(), id2 = await B.opened(c); mock.advance(-5 * 3600_000); mock.pay(id2); mock.advance(5 * 3600_000); await B.expired(c, 4 * 3600); await w.hold(c.shop, await B.person()); await B.WAYS.message(c); assert.deepEqual(await B.outcome(c), ['refund sold_out']);
});
eachWay('never brought back: cancelled, dates that ended, and days added to a rental that is over or has changed', async (know) => {
  { const b = await B.booking(); await B.opened(b); await B.post(`/bookings/${b.ref}/cancel`, b.who); await backs(b, know, 'cancelled', { state: 'cancelled', why: 'cancelled' }); await B.sane(b); }
  { const b = await B.dates(); await B.opened(b); await B.expired(b); await backs(b, know, 'change_over', { state: 'expired', why: 'dates' }); assert.equal((await w.row(b.ref)).rentalDays, 1); await B.sane(b); }
  { const b = await B.dates(); await B.opened(b); await B.post(`/bookings/${b.ref}/change-dates/cancel`, b.who); await backs(b, know, 'change_over', { state: 'cancelled' }); }
  { const b = await B.part(); await B.opened(b); assert.equal((await B.R.step({ ...b, ref: b.first }, 'return')).status, 200); await backs(b, know, 'rental_changed', { why: 'part' }); }
});
eachWay('days added, paid late while still riding: added; not when the shop has said no more or others have the bike', async (know) => {
  { const b = await B.part(); await B.opened(b); await B.expired(b); mock.pay((await B.link(b)).providerLinkId); await know(b); assert.deepEqual(await B.outcome(b), ['applied late']); assert.equal(await B.R.back({ id: b.firstId }), B.R.is(b, 2)); const m = (await mailsOf(b, 'email.booking_extension')).filter((x) => x.payload.result === 'part'); assert.equal(m.length, 1); assert.equal(m[0].payload.late, true); await B.sane(b); }
  { const b = await B.part(); await B.opened(b); await B.expired(b); assert.equal((await w.book(b.shop, await B.person(), { from: day(2), to: day(3) })).status, 201); await backs(b, know, 'sold_out', { why: 'part' }); assert.equal(await B.R.back({ id: b.firstId }), B.R.is(b, 0)); }
  { const b = await B.part(); await B.opened(b); await B.expired(b); await B.R.held({ ...b, ref: b.first, id: b.firstId }, 1); await backs(b, know, 'rental_changed'); }
});
T('the shop had no bike and they moved, with the difference for new dates still on its way: given back, and it does not follow them', async () => {
  const b = await B.dates(), id = await B.opened(b), other = await B.shopAt(1), c = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); assert.equal((await B.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200);
  const m = await B.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] }); assert.ok([200, 201].includes(m.status), m.text); mock.settle(c); await B.WAYS.both(b); assert.deepEqual(await B.outcome(b), ['refund change_over']); await B.sane(b); assert.equal((await w.row(m.json.booking.refNo)).paidAmount, 30000);
});

/* ---------- more than one, and odd ones ---------- */
eachWay('paid twice, on one link or two: the first is used and the second goes back', async (know) => {
  const b = await B.booking(), id = await B.opened(b), left = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); mock.pay(id); await know(b); mock.settle(left); await know(b); assert.deepEqual(await B.outcome(b), ['applied', 'refund duplicate']); await B.sane(b); assert.equal((await mailsOf(b, 'email.booking_fee_returning'))[0].payload.why, 'twice'); assert.equal((await mailsOf(b, 'email.booking_confirmed')).length, 1);
  const x = await B.booking(), one = await B.opened(x), old = mock.pay(one, { method: 'QR_PROMPT_PAY', leave: true }); await w.set('money.collect_on', false); await B.runner.runOnce(); await w.set('money.collect_on', true); mock.advance(3000); await B.due(); await B.runner.runOnce();
  const two = await B.opened(x); assert.notEqual(two, one); mock.settle(old); mock.pay(two); mock.take(); await B.askNow(x); await Promise.all([B.runner.runOnce(), B.runnerWith().runOnce()]); assert.deepEqual((await B.outcome(x)).sort(), ['applied', 'refund duplicate']); await B.sane(x);
});
T('another amount, or no link of ours: not confirmed, not given back, a person is told, and no second payment is asked for', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id); const [m] = mock.take(), bad = mock.sign('charge.succeeded', JSON.stringify({ ...JSON.parse(m.body), amount: 2900 })); await B.send(bad); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), ['review amount_mismatch']); assert.equal(await B.state(b), 'awaiting_payment');
  const [c] = await B.charges(b); assert.equal(c.sends.length, 0); assert.equal((await w.owner`select risk from sys.audit_log where action = 'payment.review' and entity_id = ${c.id}`)[0].risk, 'risky'); assert.equal((await B.press(b)).json.error, 'payment_checking'); assert.equal((await B.get(`/bookings/${b.ref}`, b.who)).json.booking.feeMoney.checking, true);
  const { randomUUID } = await import('node:crypto'), l = await B.pay.createLink({ reference: randomUUID(), key: randomUUID(), amount: 5000, expiresAt: new Date(Date.now() + 9e5), returnUrl: 'https://site.example/' }), ch = mock.pay(l.linkId), n = mock.requests.filter((r) => r.path === 'charges').length; await B.hear(); await B.runner.runOnce();
  const [x] = await w.owner`select * from pay.fee_charges where charge_id = ${ch}`; assert.deepEqual([x.outcome, x.outcomeReason, x.linkId, x.targetId], ['review', 'no_link', null, null]); assert.ok(mock.requests.filter((r) => r.path === 'charges').length > n, 'the provider is asked before that');
});
T('told two different things of one payment: the provider is asked, and what it says is what counts', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id); const [m] = mock.take(), alter = (o) => mock.sign('charge.succeeded', JSON.stringify({ ...JSON.parse(m.body), ...o })); await B.send(alter({ amount: 100 })); await B.send(m); mock.trouble('server_error', { on: 'charges' }); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), [], 'no answer: not decided');
  await B.due(); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), ['applied']); assert.equal(await B.state(b), 'confirmed');
});
T('a payment that cannot be read at the provider: a person looks, it is asked again and never taken for "none"', async () => {
  const b = await B.booking(); await B.opened(b); const odd = { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, chargesOf: async () => ({ charges: [], paid: 'unknown', unread: 0, doubtful: 1 }) }; await B.askNow(b); const run = B.runnerWith({ pay: odd }); await run.runOnce(); await B.askNow(b); await run.runOnce();
  const l = await B.link(b); assert.equal(l.answeredAt, null); assert.ok(l.askAt); assert.equal((await w.owner`select 1 from sys.audit_log where action = 'payment.doubtful' and entity_id = ${l.id}`).length, 1);
});

T('our reference on another link’s payment: not taken for ours until the provider bears it out', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id); const [m] = mock.take(); await B.send(mock.sign('charge.succeeded', JSON.stringify({ ...JSON.parse(m.body), sourceId: 'another-link-1' }))); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), []); assert.equal(await B.state(b), 'awaiting_payment');
  assert.equal((await w.owner`select last_error from pay.provider_events where source_id = 'another-link-1'`)[0].lastError, 'not_there_yet'); await B.WAYS.asking(b); assert.deepEqual(await B.outcome(b), ['applied']);
});

/* ---------- asking ---------- */
test('when a link is asked about: a minute before its end, at its end, then further and further apart; seven days, or thirty while a payment is on its way', () => {
  const end = Date.UTC(2027, 0, 1), at = []; let now = end - 9e5; for (let i = 0; i < 60; i++) { const n = nextAsk(end, now); if (!n) break; at.push((n - end) / 1000); now = n.getTime(); } assert.deepEqual(at.slice(0, ASKS.length), ASKS); assert.deepEqual(at.slice(ASKS.length), [2, 3, 4, 5, 6, 7].map((d) => d * 86400));
  now = end; let last; for (let n; (n = nextAsk(end, now, true)); now = n.getTime()) last = n; assert.equal((last - end) / 864e5, 30);
});
T('it does not stop at a question nobody answered, and one that never got its number is asked about by ours', async () => {
  const b = await B.booking(); mock.trouble('after', { on: 'payment-links' }); await B.press(b); await B.expired(b, 8 * 86400); await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.fee_links set status = 'expired', created_at = expires_at - interval '15 minutes' where booking_id = ${b.id}`; }); mock.trouble('server_error', { on: 'charges' }); await B.askNow(b); await B.runner.runOnce(); let l = await B.link(b); assert.equal(l.answeredAt, null); assert.ok(l.askAt - Date.now() > 3500_000 && l.askAt - Date.now() < 3700_000, 'an hour, no longer');
  assert.equal((await B.get(`/bookings/${b.ref}`, b.who)).json.booking.feeMoney.checking, true); const n = mock.requests.length; await B.askNow(b); await B.runner.runOnce(); l = await B.link(b); assert.equal(l.askAt, null, 'answered, and over'); assert.ok(l.answeredAt); assert.ok(mock.requests.slice(n).some((r) => r.search.includes(`referenceId=${l.id}`))); assert.equal((await B.get(`/bookings/${b.ref}`, b.who)).json.booking.feeMoney, undefined);
  const c = await B.booking(); mock.pay(await B.opened(c), { method: 'QR_PROMPT_PAY', leave: true }); await B.expired(c, 8 * 86400); await B.askNow(c); await B.runner.runOnce(); await B.runner.runOnce(); assert.ok((await B.link(c)).askAt > new Date(), 'a payment is still on its way');
});
T('one that fails holds up no other, is tried later and later, and the team hears once', async () => {
  const bad = await B.booking(), good = await B.booking(), idBad = await B.opened(bad), idGood = await B.opened(good); mock.pay(idBad); mock.pay(idGood); await B.hear({ drop: 'payment_link.paid' });
  await w.owner.unsafe(`create or replace function pay.test_break() returns trigger language plpgsql as $$ begin if new.booking_id = '${bad.id}' then raise exception 'broken for a test'; end if; return new; end $$; create trigger zz_test_break before update of paid_at on booking.booking_fees for each row execute function pay.test_break()`);
  try { await B.runner.runOnce(); assert.equal(await B.state(good), 'confirmed'); assert.equal(await B.state(bad), 'awaiting_payment'); assert.deepEqual(await B.outcome(bad), [], 'nothing half done'); await w.owner`update pay.provider_events set attempts = 9 where source_id = ${idBad}`; await B.due(); await B.runner.runOnce(); await B.due(); await B.runner.runOnce();
    const [e] = await w.owner`select * from pay.provider_events where source_id = ${idBad} and event = 'charge.succeeded'`; assert.equal(e.lastError, 'db_P0001'); assert.ok(e.nextAttemptAt - Date.now() > 1200_000); assert.equal((await w.owner`select 1 from sys.audit_log where action = 'payment.stuck' and entity_id = ${e.id}`).length, 1);
  } finally { await w.owner.unsafe('drop trigger zz_test_break on booking.booking_fees; drop function pay.test_break()'); }
  await B.due(); await B.runner.runOnce(); assert.equal(await B.state(bad), 'confirmed'); assert.ok(!B.said.join().includes('broken for a test'), 'codes only in the log');
});

/* ---------- dying half-way ---------- */
/** a worker whose n-th statement inside a transaction never happens: the server is gone */
const dying = (n) => { let left = n; const wrap = (tx) => new Proxy(tx, { apply: (f, self, args) => { if (Array.isArray(args[0]) && args[0].raw && --left < 0) throw new Error('died'); return Reflect.apply(f, self, args); }, get: (f, k) => (k === 'savepoint' ? (fn) => f.savepoint((sp) => fn(wrap(sp))) : f[k]) });
  return { db: new Proxy(w.worker, { get: (f, k) => (k === 'begin' ? (fn) => f.begin((tx) => fn(wrap(tx))) : typeof f[k] === 'function' ? f[k].bind(f) : f[k]) }), dead: () => left < 0 }; };
T('dying between any two steps of deciding: nothing is half done, and the next one finishes it once', async () => {
  const { settle } = await import('../pay/settle.js'); let deaths = 0;
  for (const [kind, prepare, end, state] of [['booking', null, 'applied', 'confirmed'], ['booking', (b) => B.expired(b), 'applied late', 'confirmed'], ['booking', async (b) => { await B.expired(b); await w.hold(b.shop, await B.person()); }, 'refund sold_out', 'payment_expired'], ['dates', null, 'applied', 'paid']]) {
    const b = await B.made[kind](), id = await B.opened(b); await prepare?.(b); const before = await B.state(b), sold = await w.sold(b.shop), chargeId = mock.pay(id), charge = (await B.pay.chargesOf({ linkId: id })).charges.find((c) => c.chargeId === chargeId), mails = (await w.mails(b.id)).length; mock.take();
    for (let n = 0; ; n += n < 14 ? 1 : 5) { const d = dying(n); let died = false; try { await settle({ worker: d.db, pay: B.pay, env: B.env }, charge); } catch (e) { died = true; assert.equal(e.message, 'died'); } if (!d.dead()) { assert.equal(died, false); break; } deaths++; assert.deepEqual([await B.outcome(b), await B.state(b), await w.sold(b.shop), (await w.mails(b.id)).length], [[], before, sold, mails], `${kind} at ${n}`); }
    assert.deepEqual([await B.outcome(b), await B.state(b)], [[end], state]); assert.equal(await settle({ worker: w.worker, pay: B.pay, env: B.env }, charge), 'decided'); await B.sane(b); if (state === 'confirmed') assert.equal((await mailsOf(b, 'email.booking_confirmed')).length, 1);
  }
  assert.ok(deaths > 60, String(deaths));
});
T('dying after it was decided and before the message was crossed off, or with a message taken and nothing done: done once', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id); await B.hear(); await w.owner`update pay.provider_events set next_attempt_at = now() + interval '1 minute', attempts = 1 where source_id = ${id}`; await B.runner.runOnce(); assert.equal(await B.state(b), 'awaiting_payment', 'taken by the one that died'); await B.due(); await B.runner.runOnce(); assert.equal(await B.state(b), 'confirmed');
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update pay.provider_events set processed_at = null, next_attempt_at = now() where source_id = ${id}`; }); await B.runner.runOnce(); assert.equal((await B.charges(b)).length, 1); assert.equal((await mailsOf(b, 'email.booking_confirmed')).length, 1); await B.sane(b);
});

/* ---------- at the same moment ---------- */
T('the time runs out just before we look: let go first, then judged as late', async () => {
  const { settle } = await import('../pay/settle.js'), b = await B.booking(), id = await B.opened(b), chargeId = mock.pay(id), charge = (await B.pay.chargesOf({ linkId: id })).charges.find((c) => c.chargeId === chargeId); mock.take(); await B.over(b, 1); let n = 0;
  const blind = new Proxy(w.worker, { apply: (f, self, args) => (args[0].raw?.[0].includes('expire_due') && !n++ ? Promise.resolve([]) : Reflect.apply(f, self, args)), get: (f, k) => (typeof f[k] === 'function' ? f[k].bind(f) : f[k]) }); assert.equal(await settle({ worker: blind, pay: B.pay, env: B.env }, charge), 'applied'); assert.equal(n, 2); assert.deepEqual(await B.outcome(b), ['applied late']); await B.sane(b);
});
T('late money waits for what else the same account is doing', async () => {
  const b = await B.booking(), id = await B.opened(b); await B.expired(b); mock.pay(id); await B.hear(); let go; const gate = new Promise((ok) => { go = ok; }), held = new Promise((ok) => { w.owner.begin(async (tx) => { await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${b.who.id}, 0))`; ok(); await gate; }); }); await held;
  const run = B.runner.runOnce(); await pause(300); assert.deepEqual(await B.outcome(b), []); go(); await run; assert.deepEqual(await B.outcome(b), ['applied late']);
});
const race = (id, ...jobs) => B.R.race(id, ...jobs), told = async (b, how) => { mock.pay((await B.link(b)).providerLinkId, how); await B.hear({ drop: 'payment_link.paid' }); };
T('paid as the time runs out, as it is cancelled, and by two at once: one end each time', async () => {
  for (const first of ['pay', 'other']) {
    { const b = await B.booking(); await B.opened(b); await told(b); await B.over(b, -0.25); const jobs = [() => B.runner.runOnce(), async () => { await pause(300); return w.worker`select booking.expire_due()`; }]; await race(b.id, ...(first === 'pay' ? jobs : jobs.reverse())); await B.due(); await B.runner.runOnce(); assert.equal(await B.state(b), 'confirmed'); assert.match((await B.outcome(b)).join(), /^applied( late)?$/); await B.sane(b); }
    { const b = await B.booking(); await B.opened(b); await told(b); const jobs = [() => B.runner.runOnce(), () => B.post(`/bookings/${b.ref}/cancel`, b.who)]; await race(b.id, ...(first === 'pay' ? jobs : jobs.reverse())); await B.due(); await B.runner.runOnce(); const s = `${await B.state(b)} ${await B.outcome(b)}`; assert.ok(['confirmed applied', 'cancelled refund cancelled', 'cancelled applied'].includes(s), s); await B.sane(b);
      if (s === 'cancelled applied') assert.equal((await w.owner`select amount from booking.fee_refunds where booking_id = ${b.id}`)[0].amount, 3000, 'paid first, then cancelled for free: owed as any other'); }
  }
  const b = await B.booking(), id = await B.opened(b), other = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); mock.pay(id); mock.settle(other); await B.hear({ drop: 'payment_link.paid', twice: true }); await race(b.id, ...Array.from({ length: 4 }, () => () => B.runnerWith().runOnce())); assert.deepEqual((await B.outcome(b)).sort(), ['applied', 'refund duplicate']); assert.equal((await mailsOf(b, 'email.booking_confirmed')).length, 1); await B.sane(b);
});
T('late money and someone else for the last bike; late money and the same traveller booking anew: never both', async () => {
  const seen = new Set();
  for (let i = 0; i < 8; i++) { const b = await B.booking(), other = await B.person(); await B.opened(b); await B.expired(b); await told(b); const go = [() => B.runner.runOnce(), () => w.book(b.shop, other)], [x, y] = await Promise.all((i % 2 ? go : go.reverse()).map((f) => f())), r = i % 2 ? y : x; assert.ok([201, 409].includes(r.status), r.text); await B.due(); await B.runner.runOnce(); const s = await B.outcome(b); assert.equal(s[0], r.status === 201 ? 'refund sold_out' : 'applied late'); assert.equal(await w.sold(b.shop), 1); seen.add(r.status); await B.sane(b); }
  for (let i = 0; i < 6; i++) { const shop = await B.shopAt(3), b = await B.booking({ shop }); await B.opened(b); await B.expired(b); await told(b); const [, r] = await Promise.all([B.runner.runOnce(), pause(i * 6).then(() => w.book(shop, b.who))]); await B.due(); await B.runner.runOnce(); const s = (await B.outcome(b))[0], [n] = await w.owner`select created_at from booking.bookings where customer_id = ${b.who.id} and id <> ${b.id}`; const [c] = await B.charges(b);
    assert.ok(s === 'refund booked_again' || (s === 'applied late' && (!n || c.decidedAt < n.createdAt || r.status === 201)), s); await B.sane(b); }
});
T('days added are paid for as the return is recorded: added and closed with the rental, or given back', async () => {
  for (const late of [false, true]) for (const first of [0, 1]) { const b = await B.part(); await B.opened(b); if (late) await B.expired(b); await told(b); const jobs = [() => B.runner.runOnce(), () => B.R.step({ ...b, ref: b.first }, 'return')], r = await race(b.firstId, ...(first ? jobs.reverse() : jobs)); assert.equal(r[first ? 0 : 1].status, 200); await B.due(); await B.runner.runOnce();
    const s = `${await B.state(b)} ${await B.outcome(b)}`; assert.ok(['returned applied', 'returned applied late', 'payment_expired refund rental_changed'].includes(s), s); await B.sane(b); }
});
T('everything at once on one shop, at four copies: no deadlock, and the calendar is right every day', async () => {
  const shop = await B.shopAt(3), all = await Promise.all(Array.from({ length: 3 }, () => B.booking({ shop }))), copies = [B.runner, B.runnerWith(), B.runnerWith(), B.runnerWith()]; for (const b of all) await B.opened(b); await B.expired(all[0]); await B.expired(all[1]); for (const b of all) await told(b); const before = (await w.owner`select deadlocks from pg_stat_database where datname = current_database()`)[0].deadlocks;
  await Promise.all([...copies.map((c) => c.runOnce()), ...Array.from({ length: 4 }, async () => w.book(shop, await B.person())), B.post(`/bookings/${all[2].ref}/cancel`, all[2].who), ...Array.from({ length: 5 }, () => w.worker`select booking.expire_due()`)]); await B.due(); await B.runner.runOnce(); for (const b of all) { assert.equal((await B.charges(b)).length, 1); await B.sane(b); }
  await pause(300); assert.equal((await w.owner`select deadlocks from pg_stat_database where datname = current_database()`)[0].deadlocks, before); assert.ok(await w.sold(shop) <= 3);
});

/* ---------- the database, and what is said ---------- */
T('"paid by the provider" with no money behind it cannot be written, whoever writes it; a moved booking and one first pretended still can', async () => {
  const b = await B.booking(), id = await B.opened(b), sham = (via, amount) => w.worker.begin(async (tx) => { await tx`select set_config('app.user_id', ${b.who.id}, true)`; await tx`select booking.confirm_paid(${b.id}, ${amount}, ${via}, 'x')`; }); await assert.rejects(sham('beam', 3000), /paid_without_money/); assert.equal(await B.state(b), 'awaiting_payment');
  const d = await B.dates(); await assert.rejects(w.worker.begin(async (tx) => { await tx`select set_config('app.user_id', ${d.who.id}, true)`; await tx`select booking.pay_dates(${d.change}, ${d.due}, 'beam')`; }), /paid_without_money/); mock.pay(id); await B.WAYS.message(b); await assert.rejects(w.owner`update booking.booking_fees set paid_amount = paid_amount + 1000 where booking_id = ${b.id}`, /paid_without_money|check|fixed/);
  const other = await B.shopAt(1); assert.equal((await B.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200); const m = await B.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] }); assert.ok([200, 201].includes(m.status), m.text); assert.equal((await w.row(m.json.booking.refNo)).paidVia, 'beam');
  const p = await B.part(); await B.expired(p); await assert.rejects(w.owner`update booking.bookings set status = 'awaiting_payment' where id = ${p.id}`, /part_fixed/, 'only a late payment brings one back');
  mock.pay(await B.opened(d)); await B.WAYS.message(d); assert.equal((await w.row(d.ref)).paidVia, 'simulated'); assert.equal(await B.state(d), 'paid');
});
T('told the truth when the time runs out: whoever had a way to pay may have paid', async () => {
  for (const kind of ['booking', 'dates', 'part']) for (const had of [true, false]) { const b = await B.made[kind](); if (had) await B.opened(b); else if (kind === 'dates') await w.owner`update booking.date_changes set expires_at = now() where id = ${b.change}`; if (had) await B.expired(b); else { await B.over(b); await w.worker`select booking.expire_due()`; }
    const bell = (await B.bells(b)).at(-1); if (had) assert.match(bell, /ถ้าคุณจ่าย.*แล้ว เราจะตรวจสอบ/); else assert.doesNotMatch(bell, /เราจะตรวจสอบ/); if (kind === 'dates') continue; const m = (await mailsOf(b, kind === 'booking' ? 'email.booking_payment_expired' : 'email.booking_extension')).at(-1), t = render(m.eventType, m.payload, SITE).text; if (had) { assert.match(t, /ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำ.* เราจะตรวจสอบ/); assert.doesNotMatch(t, /ยังไม่มีการเก็บเงิน/); } else assert.match(t, /ยังไม่มีการเก็บเงิน/);  if (kind === 'booking') { assert.ok(t.includes(had ? `/#/booking-payment/${b.ref}` : `/#/search/${b.shop.slug}`), t); assert.equal(t.includes('/#/search/'), !had); } }
});
T('in English too, and never that money was sent back', async () => {
  const en = await B.person('pay', { language: 'en' }), b = await B.booking({ who: en }); await B.opened(b); await B.expired(b); let m = (await w.mails(b.id)).at(-1); assert.match(render(m.eventType, m.payload, SITE).text, /If you did pay, do not pay or book again: we will check it and either confirm your booking or refund you in full/); await w.hold(b.shop, await B.person()); mock.pay((await B.link(b)).providerLinkId); await B.WAYS.message(b); assert.ok((await B.bells(b)).some((x) => /^We received your payment and are refunding it \| .*฿30 in full/.test(x)));
  for (const lang of ['th', 'en']) for (const why of ['twice', 'cancelled', 'dates', 'part', 'late']) { const x = render('email.booking_fee_returning', { to: 'a@example.com', name: 'สมชาย', lang, ref: 'CN-1', amount: 3000, why, shop: { name: 'ร้านทดสอบ' } }, SITE), all = `${x.subject} ${x.text} ${x.html}`; assert.doesNotMatch(all, /undefined|คืนเงินแล้ว|คืนให้แล้ว|refunded you|has been refunded|have refunded/); assert.match(all, lang === 'en' ? /refunding the full ฿30/ : /กำลังคืนเงินเต็มจำนวน ฿30/); }
  const c = await B.booking({ who: await B.person('pay', { language: 'en' }) }); await B.opened(c); await B.expired(c); mock.pay((await B.link(c)).providerLinkId); await B.WAYS.message(c); [m] = await mailsOf(c, 'email.booking_confirmed'); assert.match(render(m.eventType, m.payload, SITE).text, /came in after the time to pay, and the bikes were still free/);
});

/* ---------- told where the link leads ---------- */
T('the bell and the email lead to a page that has the money on it: a booking, new dates, days added, in both languages', async () => {
  const at = (ref) => `#/trips/${ref}`;
  for (const lang of ['th', 'en']) for (const kind of ['booking', 'dates', 'part']) {
    const b = await B[kind]();
    await B.opened(b); await B.expired(b); if (kind !== 'dates') await w.owner`insert into core.customer_blocks (user_id, reason) values (${b.who.id}, 'ทดสอบ')`;
    mock.pay((await B.link(b)).providerLinkId); await B.WAYS.message(b); const c = (await B.charges(b)).at(-1); assert.equal(c.outcome, 'refund', `${kind} ${c.outcomeReason}`); if (kind !== 'dates') await w.owner`delete from core.customer_blocks where user_id = ${b.who.id}`;
    const [m] = await mailsOf(b, 'email.booking_fee_returning'), ref = b.first ?? b.ref, out = render(m.eventType, { ...m.payload, lang }, SITE); assert.ok(out.text.includes(`https://example.test/${at(ref)}`), `${kind} ${lang}`);
    const [n] = await w.owner`select link from core.notifications where user_id = ${b.who.id} and (title like 'ได้รับเงินแล้ว%' or title like 'We received your payment%')`; assert.equal(n.link, at(ref), kind);
    const page = (await B.get(`/bookings/${ref}`, b.who)).json.booking; assert.deepEqual([page.feeMoney?.returning, page.feeMoney?.returned, page.feeMoney?.checking], [c.amount, 0, false], `${kind}: said where the link leads`);
    if (kind === 'booking') assert.equal((await B.get(`/bookings/${ref}/payment`, b.who)).json.feeMoney.returning, c.amount);
  }
});
T('new dates that wait say whether their traveller was ever given a way to pay the difference', async () => {
  const b = await B.dates(), said = async () => (await B.get(`/bookings/${b.ref}`, b.who)).json.booking.dateChange.linked; assert.equal(await said(), false); await B.opened(b); assert.equal(await said(), true);
});
