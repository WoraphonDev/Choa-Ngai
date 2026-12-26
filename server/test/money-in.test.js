/* Money that comes in, and what a machine and an account must be for it (server/lib/holds.js, server/lib/booking-online.js,
   server/pay/runner.js and settle.js, server/routes/account.js; KickRent spec 3.3, 3.13): the older way of paying online beside the
   provider of the booking fee, a payment still on its way when the time runs out, and an account that is closed. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { onlineOffered } from '../lib/booking-online.js';
import { feePaymentsFrom } from '../lib/holds.js';
import { beamWorld } from './beam-world.js';
import { SKIP, day } from './hold-world.js';

let B, w, mock;
before(async () => { if (SKIP) return; B = await beamWorld(); ({ w, mock } = B); });
after(async () => { await B?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const STRIPE = { BOOKING_ONLINE: 'on', STRIPE_BOOKING_CHECKOUT_KEY: 'sk_test_fixture', STRIPE_BOOKING_MODE: 'test' };

/* ---------- the older way of paying online ---------- */
test('a real or a trial site does not start with BOOKING_ONLINE=on, and says why; a developer’s machine does', () => {
  const REAL = { NODE_ENV: 'production' }, TRIAL = { SITE_KIND: 'trial', NODE_ENV: 'production', PUBLIC_URL: 'https://trial.example.com' };
  for (const site of [REAL, TRIAL, { PUBLIC_URL: 'https://kickrent.com' }]) for (const said of ['on', ' ON ']) assert.throws(() => feePaymentsFrom({ ...site, BOOKING_ONLINE: said }), /^Error: BOOKING_ONLINE=on .* does not start/);
  for (const said of ['', 'off', undefined]) assert.throws(() => feePaymentsFrom({ ...REAL, BOOKING_ONLINE: said }), /No payment provider/, 'and otherwise as before');
  assert.equal(feePaymentsFrom({ ...STRIPE, FEE_PAYMENTS: 'simulate' }), 'simulate');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', STORAGE: 'disk', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', ...STRIPE } });
  assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /BOOKING_ONLINE=on is the older way/); assert.doesNotMatch(r.stderr, /sk_test_fixture/);
  const about = (env) => checkProductionConfig({ NODE_ENV: 'production', ...env }, { service: 'api' }).errors.filter((m) => /^BOOKING_ONLINE/.test(m)).length; assert.deepEqual([about(STRIPE), about({ BOOKING_ONLINE: 'off' }), about({})], [1, 0, 0]);
});
T('with a provider for the booking fee nothing is paid the older way: refused, offered nowhere, and no bike is held, stopped or not', async () => {
  const shop = await B.shopAt(1), who = await B.person(), env = { ...STRIPE, FEE_PAYMENTS: 'beam-mock', STRIPE_BOOKING_SHOPS: JSON.stringify({ [shop.slug]: 'acct_1' }) }, on = w.make(env, { pay: B.pay, money: { links: B.runner.links, nudge() {} } });
  assert.deepEqual([onlineOffered(env), onlineOffered({ ...env, FEE_PAYMENTS: 'simulate' }), onlineOffered({ ...env, FEE_PAYMENTS: '' }), onlineOffered({ ...env, BOOKING_ONLINE: 'off', FEE_PAYMENTS: '' })], [false, true, true, false]);
  assert.equal((await w.call(on, `/api/booking-online/${shop.slug}`)).json.enabled, false);
  try {
    for (const collect of [true, false]) {
      await w.set('money.collect_on', collect); const r = await w.book(shop, who, { paymentMode: 'pay_now' }, { on }); assert.deepEqual([r.status, r.json.error], [422, 'payments_not_ready'], r.text);
    }
  } finally { await w.set('money.collect_on', true); }
  assert.equal((await w.owner`select 1 from booking.bookings where customer_id = ${who.id}`).length, 0); assert.equal(await w.sold(shop), 0);
  const fee = await w.book(shop, who, {}, { on }); assert.equal(fee.status, 201, fee.text); assert.equal(fee.json.booking.feePayment.amount, 3000);
});

/* ---------- a payment still on its way ---------- */
const money = async (b) => (await B.get(`/bookings/${b.first ?? b.ref}`, b.who)).json.booking.feeMoney ?? null;
const look = async (b) => { await B.askNow(b); await B.runner.runOnce(); };
T('the time ran out with a payment on its way: being checked until it ends, for a booking, new dates and days added', async () => {
  for (const kind of ['booking', 'dates', 'part']) {
    const b = await B[kind](), id = await B.opened(b), c = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); await look(b);
    assert.equal((await B.link(b)).answeredAt, null, 'before the end too: it is no answer');
    await B.expired(b, 60); for (let i = 0; i < 3; i++) { await look(b); assert.equal((await money(b))?.checking, true, `${kind}, looked ${i + 1} times`); }
    const l = await B.link(b); assert.ok(l.askAt > new Date(), 'and it is asked about again'); assert.equal(l.lastError, 'payment_pending');
    if (kind === 'booking') { const p = (await B.get(`/bookings/${b.ref}/payment`, b.who)).json; assert.deepEqual([p.status, p.feeMoney.checking], ['payment_expired', true]); assert.equal((await B.get(`/bookings/${b.ref}/pay`, b.who)).json.answered, null); }
    mock.settle(c, false); mock.take(); await look(b); assert.equal(await money(b), null, `${kind}: it ended, and no money came in`); assert.equal((await B.link(b)).lastError, null); await B.sane(b);
  }
});
T('one that is paid after all is used or given back as ever, and is not being checked any more', async () => {
  for (const taken of [false, true]) {
    const b = await B.booking(), id = await B.opened(b), c = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); await B.expired(b, 60); await look(b); assert.equal((await money(b)).checking, true);
    if (taken) await w.hold(b.shop, await B.person()); mock.settle(c); await B.WAYS.asking(b);
    assert.deepEqual(await B.outcome(b), [taken ? 'refund sold_out' : 'applied late']); assert.equal((await money(b))?.checking ?? false, false); await B.sane(b);
  }
});
T('with none on its way the first answer after the end settles it; one that shows up later opens it again', async () => {
  const b = await B.booking(), id = await B.opened(b), c = mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }), blind = B.runnerWith({ pay: { ...B.pay, provider: B.pay.provider, mode: B.pay.mode, chargesOf: async () => ({ charges: [], doubtful: 0 }) } });
  await B.expired(b, 60); await B.askNow(b); await blind.runOnce(); await blind.runOnce(); assert.equal(await money(b), null); await look(b); assert.equal((await money(b)).checking, true); mock.settle(c, false); mock.take(); await look(b); assert.equal(await money(b), null);
});
T('one that is on its way for thirty days is asked about no more, and the team is told', async () => {
  const b = await B.booking(), id = await B.opened(b); mock.pay(id, { method: 'QR_PROMPT_PAY', leave: true }); await B.expired(b, 31 * 86400); await look(b); const l = await B.link(b); assert.equal(l.askAt, null); assert.equal((await money(b)).checking, true);
  const [n] = await w.owner`select after from sys.audit_log where action = 'payment.stuck' and entity_id = ${l.id}`; assert.equal(n.after.code, 'payment_pending');
});

/* ---------- an account that is closed ---------- */
const close = (who) => B.post('/me/delete', who, { confirm: 'DELETE' }), closed = async (who) => (await w.owner`select archived_at is not null as yes from core.users where id = ${who.id}`)[0].yes;
for (const how of ['message', 'asking', 'both']) T(`money that comes in late for an account closed since: all of it goes back and nothing is confirmed · ${how}`, async () => {
  const b = await B.booking(); await B.opened(b); await B.expired(b); const bye = await close(b.who); assert.equal(bye.status, 200, bye.text);
  mock.pay((await B.link(b)).providerLinkId); await B.WAYS[how](b);
  assert.deepEqual(await B.outcome(b), ['refund account_closed']); assert.equal(await B.state(b), 'payment_expired'); assert.equal(await w.sold(b.shop), 0); await B.sane(b);
  assert.equal((await w.mails(b.id)).filter((m) => m.eventType === 'email.booking_fee_returning').length, 1);
});
T('an account is not closed while something of it waits to be paid for, whichever it is', async () => {
  for (const kind of ['booking', 'dates', 'part']) { const b = await B[kind](); await B.opened(b); const r = await close(b.who); assert.deepEqual([r.status, r.json.error], [409, 'active_bookings'], kind); assert.equal(await closed(b.who), false); }
});
T('closed at the same moment as a booking is made, or as money comes in: never a closed account with a booking of its own', async () => {
  for (let i = 0; i < 8; i++) {
    const shop = await B.shopAt(1), who = await B.person(), [r, bye] = await Promise.all([w.book(shop, who, {}, { on: B.app }), close(who)]);
    assert.ok(r.status === 201 ? bye.status === 409 : bye.status === 200 && r.status === 401, `${r.status} ${bye.status} ${r.text}`); assert.equal(await closed(who), bye.status === 200); assert.equal(await w.sold(shop), r.status === 201 ? 1 : 0);
  }
  for (let i = 0; i < 6; i++) {
    const b = await B.booking(); await B.opened(b); await B.expired(b); mock.pay((await B.link(b)).providerLinkId); await B.hear(); const [, bye] = await Promise.all([B.runnerWith().runOnce(), close(b.who)]);
    assert.deepEqual([await B.state(b), await B.outcome(b)], bye.status === 200 ? ['payment_expired', ['refund account_closed']] : ['confirmed', ['applied late']], bye.text); assert.equal(await closed(b.who), bye.status === 200); await B.sane(b);
  }
});
T('a booking made while the account is being closed waits for it, and is refused', async () => {
  const shop = await B.shopAt(1), who = await B.person(); let go; const gate = new Promise((ok) => { go = ok; }); let held; const has = new Promise((ok) => { held = ok; });
  const closing = w.owner.begin(async (tx) => { await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${who.id}::text, 0))`; await tx`update core.users set archived_at = now() where id = ${who.id}`; held(); await gate; });
  await has; const r = w.book(shop, who, { from: day(33), to: day(34) }, { on: B.app }); await new Promise((ok) => { setTimeout(ok, 150); }); go(); await closing;
  assert.deepEqual([(await r).status, (await r).json.error], [401, 'unauthenticated']); assert.equal(await w.sold(shop, day(33)), 0);
});
