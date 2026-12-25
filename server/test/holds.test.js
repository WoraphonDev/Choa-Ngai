/* Bikes held while the booking fee is paid (KickRent รอบ 1 ชุดที่ 2; lib/holds.js, 0088_payment_holds.sql), by the cases of
   6 ทดสอบ/ชุดเต็ม (C-0361–C-0416, S-0115–S-0120, A-0116…): how long, what ends it, who sees what meanwhile, the limits and
   the hour before pick-up. No background job runs here, so whatever is free again is so without one. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHoldSweep, feePaymentsFrom, feeProvider, tooSoon } from '../lib/holds.js';
import { render } from '../messages.js';
import { day, REAL_LIMITS, SKIP, world } from './hold-world.js';

describe('the rules, without a database', () => {
  it('an hour before pick-up: exactly is fine, a second less is not (C-0388–C-0391)', () => {
    const at = '2027-01-10T14:00:00+07:00';
    for (const [now, soon] of [['12:59:59', false], ['13:00:00', false], ['13:00:01', true], ['14:01:00', true]]) assert.equal(tooSoon(at, `2027-01-10T${now}+07:00`, 1), soon, now);
    assert.equal(tooSoon(at, '2027-01-10T12:30:00+07:00', 2), true);
    assert.equal(tooSoon(at, '2027-01-10T06:30:00Z', 1), true);   // 13:30 in Thailand, wherever it is said from (C-0396)
  });
  it('pretending to pay: off unless asked for, and never on a real site, however it is switched', () => {
    assert.equal(feeProvider({}), null);
    assert.equal(feeProvider({ FEE_PAYMENTS: 'simulate' }), 'simulate');
    assert.equal(feeProvider({ FEE_PAYMENTS: 'simulate', PUBLIC_URL: 'http://localhost:5192' }), 'simulate');
    for (const env of [{ NODE_ENV: 'production' }, { PUBLIC_URL: 'https://kickrent.com' }, { BETTER_AUTH_URL: 'https://www.kickrent.com' }, { PARTNER_URL: 'https://partner.kickrent.com' }]) assert.equal(feeProvider({ ...env, FEE_PAYMENTS: 'simulate' }), null);
    assert.equal(feeProvider({ FEE_PAYMENTS: 'beam' }), null);   // not there yet
  });
  it('a real site does not start with nobody to take the fee', () => {
    for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'production', FEE_PAYMENTS: 'simulate' }, { PUBLIC_URL: 'https://kickrent.com' }]) assert.throws(() => feePaymentsFrom(env), /No payment provider for the booking fee/);
    assert.equal(feePaymentsFrom({}), null);   // a developer's machine starts, and books nothing
    /* the server itself, with everything else it asks for in place */
    const start = (FEE_PAYMENTS) => spawnSync(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { encoding: 'utf8', timeout: 20000,
      env: { PATH: process.env.PATH, NODE_ENV: 'production', TRUST_PROXY: '2', STORAGE: 'disk', PARTNER_URL: 'https://partner.example.com', ADMIN_URL: 'https://admin.example.com', FEE_PAYMENTS } });
    for (const name of ['', 'simulate']) { const r = start(name); assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /No payment provider for the booking fee/); }
  });
});

describe('bikes held while the booking fee is paid', { skip: SKIP }, () => {
  let w;
  before(async () => { w = await world(); });
  after(() => w?.close());

  describe('the 15 minutes', () => {
    it('confirming holds the bike: waiting, until 15 minutes later, with no PIN and nobody told (C-0361, C-0363, C-0364, C-0662)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), other = await w.newUser();
      const r = await w.book(shop, who);
      assert.equal(r.status, 201, r.text);
      const b = r.json.booking, row = await w.row(b.refNo);
      assert.equal(b.status, 'awaiting_payment');
      assert.equal(new Date(b.feePayment.expiresAt) - new Date(b.createdAt), 15 * 60_000);
      assert.deepEqual([b.feePayment.status, b.feePayment.amount, b.feePayment.paidAmount], ['awaiting', 3000, 0]);
      assert.ok(b.feePayment.leftSeconds > 890 && b.feePayment.leftSeconds <= 900);
      assert.equal(b.paymentMode, 'at_shop');
      assert.doesNotMatch(r.text, /"pin"|0899999999/);   // no PIN, and not the shop's number either (C-0740)
      assert.equal(b.shopPhone, null);
      assert.deepEqual((await w.mails(row.id)).map((m) => m.eventType), []);
      assert.equal((await w.shopApi(shop, '/notifications')).text.includes(b.refNo), false);
      assert.equal(await w.free(shop), 0);
      const late = await w.book(shop, other);
      assert.deepEqual([late.status, late.json.error], [409, 'sold_out']);
      assert.equal((await w.owner`select count(*)::int as n from booking.bookings where customer_id = ${other.id}`)[0].n, 0);
    });
    it('reading it again, or later, gives no more time (C-0372, C-0373)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      await w.endsIn(b.refNo, 300);
      const at = (await w.row(b.refNo)).expiresAt;
      for (let i = 0; i < 2; i++) { const x = await w.read(b.refNo, who); assert.equal(new Date(x.feePayment.expiresAt).getTime(), at.getTime()); assert.ok(x.feePayment.leftSeconds <= 300); }
      const mine = (await w.api('/me/bookings?tab=upcoming', { token: who.token })).json.bookings;
      assert.deepEqual(mine.map((x) => [x.refNo, x.status]), [[b.refNo, 'awaiting_payment']]);
      const page = (await w.api(`/bookings/${b.refNo}/payment`, { token: who.token })).json;
      assert.deepEqual([page.simulate, page.feePayment.amount, page.payTotal, page.payAtShopAmount], [true, 3000, 28000, 25000]);
      assert.equal((await w.api(`/bookings/${b.refNo}/payment`, { token: (await w.newUser()).token })).status, 404);
    });
    it('the moment it ends is too late, a millisecond before is not', async () => {
      const [x] = await w.owner`select booking.hold_open('2027-01-01 10:15+07', '2027-01-01 10:14:59.999+07') as before, booking.hold_open('2027-01-01 10:15+07', '2027-01-01 10:15+07') as at,
        booking.hold_open('2027-01-01 10:15+07', '2027-01-01 10:15:01+07') as past`;
      assert.deepEqual({ ...x }, { before: true, at: false, past: false });
    });
    it('not paid: "หมดเวลาจ่าย", not cancelled, and free for others at once everywhere (C-0365–C-0367, C-0377)', async () => {
      const shop = await w.newShop({ units: 3 }), who = await w.newUser(), other = await w.newUser();
      const b = await w.hold(shop, who, { lines: [{ model: 'scoopy', plan: 'flex', qty: 3 }] });
      await w.endsIn(b.refNo, 0);
      assert.equal(await w.sold(shop), 3);   // the tables still say taken: nothing has run
      assert.equal(await w.free(shop), 3);   // and the first who looks finds them free
      assert.equal(await w.sold(shop), 0);
      const now = await w.read(b.refNo, who);
      assert.deepEqual([now.status, now.cancelledAt, now.feePayment.status, now.feePayment.leftSeconds], ['payment_expired', null, 'expired', 0]);
      assert.equal(now.shopPhone, null);
      assert.equal((await w.book(shop, other)).json.booking.status, 'awaiting_payment');
      const tabs = async (t) => (await w.api(`/me/bookings?tab=${t}`, { token: who.token })).json.bookings.map((x) => x.status);
      assert.deepEqual([await tabs('upcoming'), await tabs('cancelled')], [[], ['payment_expired']]);
    });
    it('every way of looking finds them free first: a search, a price, a booking, a change of dates, the shop\'s calendar', async () => {
      const looks = {
        search: async (shop) => { const r = await w.api(`/search?city=cnx&from=${day(30)}&to=${day(31)}`); assert.equal(r.json.results.find((x) => x.slug === shop.slug).soldOut, false); },
        price: async (shop) => assert.equal((await w.api('/bookings/quote', { method: 'POST', body: (({ guest: _, ...q }) => q)(w.want(shop, { email: 'x@example.com' })) })).status, 200),
        booking: async (shop) => assert.equal((await w.book(shop, await w.newUser())).status, 201),
        dates: async (shop, mover) => { const r = await w.api(`/bookings/${mover}/change-dates?from=${day(30)}&to=${day(31)}&pick=10:00&drop=10:00`, { token: moverUser.token }); assert.equal(r.json.available, true, r.text); },
        calendar: async (shop) => assert.equal((await w.shopApi(shop, `/inventory?from=${day(30)}&to=${day(30)}`)).json.days[0].unitsSold, 0),
        overview: async (shop) => assert.equal((await w.shopApi(shop, '/overview')).status, 200),
      };
      let moverUser;
      for (const [name, look] of Object.entries(looks)) {
        const shop = await w.newShop();
        moverUser = await w.newUser();
        const other = await w.hold(shop, moverUser, { from: day(40), to: day(41) });
        await w.pay(other.refNo, moverUser);
        const b = await w.hold(shop, await w.newUser());
        await w.endsIn(b.refNo, 0);
        await look(shop, other.refNo);
        assert.equal((await w.row(b.refNo)).status, 'payment_expired', name);
      }
    });
    it('one email says so, with the booking number, and the bell (C-0381)', async () => {
      const shop = await w.newShop();
      for (const language of ['th', 'en']) {
        const who = await w.newUser('late', { language }), b = await w.hold(shop, who);
        await w.endsIn(b.refNo, -5);
        const sweep = createHoldSweep({ worker: w.worker, log: console });
        await Promise.all([sweep.runOnce(), w.read(b.refNo, who), w.free(shop), w.read(b.refNo, who)]);
        await sweep.runOnce();
        const mails = await w.mails((await w.row(b.refNo)).id);
        assert.deepEqual(mails.map((m) => [m.eventType, m.payload.to]), [['email.booking_payment_expired', who.email]]);
        const m = render(mails[0].eventType, mails[0].payload, { siteUrl: 'https://site.example' });
        assert.ok(m.subject.includes(b.refNo));
        assert.match(m.text, language === 'en' ? /time|Nothing was charged/ : /ปล่อยรถ.*ยังไม่มีการเก็บเงิน/);
        assert.match(m.html, new RegExp(`site\\.example/#/search/${shop.slug}`));
        assert.doesNotMatch(m.text + m.html, /undefined|0899999999|\[object/);
        const bell = await w.owner`select title, body from core.notifications where user_id = ${who.id} and link = ${`#/trips/${b.refNo}`}`;
        assert.equal(bell.length, 1);
        assert.match(bell[0].title, language === 'en' ? /Payment time ran out/ : /หมดเวลาจ่ายค่าจอง/);
      }
      assert.equal((await w.owner`select count(*)::int as n from core.notifications where shop_id = ${shop.id}`)[0].n, 0);   // the shop hears nothing
    });
    it('cancelled while waiting: cancelled, nothing taken or owed, free at once, no one told (C-0375, C-0376)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      const r = await w.api(`/bookings/${b.refNo}/cancel`, { token: who.token, method: 'POST', body: { reason: 'เปลี่ยนใจ' } });
      assert.equal(r.status, 200, r.text);
      const x = r.json.booking;
      assert.deepEqual([x.status, x.cancelledBy, x.cancelFee, x.feePayment.status, x.feePayment.paidAmount, x.shopPhone], ['cancelled', 'guest', 0, 'unpaid', 0, null]);
      assert.equal(await w.sold(shop), 0);
      assert.equal((await w.book(shop, await w.newUser())).status, 201);
      assert.equal(await w.sold(shop), 1);
      assert.deepEqual([(await w.pay(b.refNo, who)).status, (await w.api(`/bookings/${b.refNo}/cancel`, { token: who.token, method: 'POST', body: {} })).status], [409, 409]);
      assert.equal(await w.sold(shop), 1);   // given back once
      assert.deepEqual((await w.mails((await w.row(b.refNo)).id)).length, 0);
      const mine = await w.shopApi(shop, `/bookings/${b.refNo}`);
      assert.equal(mine.status, 404);        // the shop never heard of it, and does not now
      assert.equal((await w.shopApi(shop, '/bookings?detail=1&status=cancelled')).json.bookings.length, 0);
    });
    it('the team changes the minutes: those waiting keep theirs, the next get the new (C-0378, C-0379, A-0313–A-0336)', async () => {
      const shop = await w.newShop({ units: 5 }), was = await w.hold(shop, await w.newUser()), before = (await w.row(was.refNo)).expiresAt;
      const list = (await w.adm('/settings')).json.settings.find((x) => x.key === 'booking.hold_minutes');
      assert.deepEqual([list.nameTh, list.value], ['เวลาจ่ายค่าจอง', 15]);
      assert.equal((await w.adm('/settings/booking.hold_minutes', { method: 'PUT', body: { value: 0, reason: 'ทดสอบ', rowVersion: list.rowVersion } })).status, 422);
      try {
        for (const minutes of [5, 1]) {
          await w.set('booking.hold_minutes', minutes);
          const b = await w.hold(shop, await w.newUser());
          assert.equal(new Date(b.feePayment.expiresAt) - new Date(b.createdAt), minutes * 60_000);
        }
        assert.equal((await w.row(was.refNo)).expiresAt.getTime(), before.getTime());
      } finally { await w.set('booking.hold_minutes', 15); }
    });
  });

  describe('paying', () => {
    it('in time: confirmed, the PIN once, one email each and the shop told; and it stays (C-0369, C-0370)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      await w.endsIn(b.refNo, 1.5);   // the last moment
      const r = await w.pay(b.refNo, who);
      assert.equal(r.status, 200, r.text);
      assert.deepEqual([r.json.booking.status, r.json.booking.shopPhone, r.json.booking.feePayment.status, r.json.booking.feePayment.paidAmount], ['confirmed', '0899999999', 'paid', 3000]);
      assert.match(r.json.booking.pin, /^\d{4}$/);
      await new Promise((ok) => setTimeout(ok, 1600));
      await w.free(shop);
      const row = await w.row(b.refNo);
      assert.deepEqual([row.status, row.unconfirmed, row.paidVia, row.paidAmount, await w.sold(shop)], ['confirmed', false, 'simulated', 3000, 1]);
      const mails = await w.mails(row.id);
      assert.deepEqual(mails.map((m) => m.eventType).sort(), ['email.booking_confirmed', 'email.shop_booking_new', 'email.shop_booking_new']);
      assert.equal(mails.find((m) => m.eventType === 'email.booking_confirmed').payload.pin, r.json.booking.pin);
      assert.equal('pin' in await w.read(b.refNo, who), false);
      const found = await w.api('/bookings/find', { method: 'POST', body: { ref: b.refNo, pin: r.json.booking.pin } });
      assert.equal(found.json.booking.status, 'confirmed');
      /* the shop: the booking whole, and still no fee anywhere */
      const theirs = await w.shopApi(shop, `/bookings/${b.refNo}`);
      assert.equal(theirs.json.booking.guest.phone, '0898765432');
      for (const path of [`/bookings/${b.refNo}`, '/bookings?detail=1', '/bookings', '/overview']) assert.doesNotMatch((await w.shopApi(shop, path)).text, /bookingFee|feePayment|feeAmount|expiresAt/, path);
      assert.equal((await w.shopApi(shop, `/bookings/${b.refNo}/check-pin`, { method: 'POST', body: { pin: r.json.booking.pin } })).json.ok, true);
    });
    it('again changes nothing: no second email, no other PIN', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      const all = await Promise.all([1, 2, 3].map(() => w.pay(b.refNo, who)));
      assert.deepEqual(all.map((r) => r.status).sort(), [200, 409, 409], all.map((r) => r.text).join());
      assert.equal((await w.mails((await w.row(b.refNo)).id)).filter((m) => m.eventType === 'email.booking_confirmed').length, 1);
    });
    it('too late: never confirmed, whether or not someone else has the bike by now (C-0371)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), other = await w.newUser(), b = await w.hold(shop, who);
      await w.endsIn(b.refNo, 0);
      const r = await w.pay(b.refNo, who);
      assert.deepEqual([r.status, r.json.error], [409, 'payment_expired']);
      const theirs = await w.hold(shop, other);
      assert.equal((await w.pay(theirs.refNo, other)).status, 200);
      assert.equal((await w.pay(b.refNo, who)).status, 409);
      const rows = await w.owner`select status from booking.bookings where shop_id = ${shop.id} order by created_at`;
      assert.deepEqual(rows.map((x) => x.status), ['payment_expired', 'confirmed']);
      assert.equal(await w.sold(shop), 1);
    });
    it('the payment and the end of the time at the same moment, on two connections: one outcome each time', async () => {
      const shop = await w.newShop({ units: 40 }), seen = { confirmed: 0, payment_expired: 0 };
      let inTime = 0;
      for (let i = 0; i < 30; i++) {
        const who = await w.newUser(), b = await w.hold(shop, who), had = await w.sold(shop), row = await w.row(b.refNo);
        /* the two transactions start together around the moment it ends, each on its own connection */
        await w.endsIn(b.refNo, 0.012);
        const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        const [paid] = await Promise.all([
          wait(5 + (i % 10)).then(() => w.worker`select booking.confirm_paid(${row.id}, 3000, 'simulated', 'x') as state`),
          wait(12).then(() => w.sql`select booking.expire_due()`), wait(13).then(() => w.owner`select booking.expire_due()`)]);
        await w.owner`select booking.expire_due()`;
        const now = await w.row(b.refNo);
        seen[now.status]++;
        if (paid[0].state === 'confirmed') inTime++;
        assert.equal(now.status, paid[0].state === 'confirmed' ? 'confirmed' : 'payment_expired', `${paid[0].state} but ${now.status}`);
        assert.equal(!!now.paidAt, now.status === 'confirmed');
        if (now.paidAt) assert.ok(now.paidAt <= now.expiresAt);   // in whole milliseconds here
        assert.equal(await w.sold(shop), now.status === 'confirmed' ? had : had - 1);   // given back once, or not at all
      }
      assert.ok(seen.confirmed && seen.payment_expired, `both ways were tried: ${JSON.stringify(seen)}`);
      assert.equal(seen.confirmed, inTime);
      assert.equal(await w.sold(shop), seen.confirmed);
    });
    it('whoever has the row first decides: the other waits and finds it done', async () => {
      const shop = await w.newShop({ units: 5 });
      /* the payment holds the row; the time runs out while it does; the release waits and then leaves it alone */
      let b = await w.hold(shop, await w.newUser()), id = (await w.row(b.refNo)).id, release;
      await w.endsIn(b.refNo, 0.3);
      await w.worker.begin(async (tx) => {
        assert.equal((await tx`select booking.confirm_paid(${id}, 3000, 'simulated', 'x') as s`)[0].s, 'confirmed');
        await new Promise((ok) => setTimeout(ok, 400));
        release = w.sql`select booking.expire_due() as n`.execute();
        await new Promise((ok) => setTimeout(ok, 100));
      });
      assert.equal((await release)[0].n, 0);
      assert.deepEqual([(await w.row(b.refNo)).status, await w.sold(shop)], ['confirmed', 1]);
      /* and the other way round: the release holds it, the payment waits and is refused */
      b = await w.hold(shop, await w.newUser()); id = (await w.row(b.refNo)).id;
      await w.endsIn(b.refNo, 0);
      let pay;
      await w.owner.begin(async (tx) => {
        await tx`select booking.expire_due()`;
        pay = w.worker`select booking.confirm_paid(${id}, 3000, 'simulated', 'x') as s`.execute();
        await new Promise((ok) => setTimeout(ok, 150));
      });
      assert.equal((await pay)[0].s, 'payment_expired');
      assert.deepEqual([(await w.row(b.refNo)).status, await w.sold(shop)], ['payment_expired', 1]);
    });
    it('moved to another shop because the first had no bike: still confirmed, and still paid', async () => {
      const shop = await w.newShop(), to = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      await w.pay(b.refNo, who);
      const paid = await w.row(b.refNo);
      await w.owner`update booking.bookings set pms_status = 'conflict', overbooked_at = now() - interval '1 day', overbooking_deadline = now() - interval '1 hour', overbooking_escalated_at = now() where ref_no = ${b.refNo}`;
      const r = await w.api(`/bookings/${b.refNo}/move`, { token: who.token, method: 'POST', body: { shop: to.slug, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }] } });
      assert.equal(r.status, 201, r.text);
      const now = await w.row(r.json.booking.refNo);
      assert.deepEqual([now.status, now.unconfirmed, now.paidAmount, now.paidVia, now.paidAt.getTime(), now.expiresAt.getTime()], ['confirmed', false, 3000, 'simulated', paid.paidAt.getTime(), paid.expiresAt.getTime()]);
      assert.equal(r.json.booking.feePayment.status, 'paid');
      await w.owner`select booking.expire_due()`;
      assert.deepEqual([(await w.row(r.json.booking.refNo)).status, await w.sold(shop), await w.sold(to)], ['confirmed', 0, 1]);
      assert.doesNotMatch((await w.shopApi(to, `/bookings/${r.json.booking.refNo}`)).text, /feePayment|paidAmount|feeAmount/);
    });
    it('another amount than the fee confirms nothing', async () => {
      const shop = await w.newShop(), b = await w.hold(shop, await w.newUser()), id = (await w.row(b.refNo)).id;
      assert.equal((await w.worker`select booking.confirm_paid(${id}, 100, 'simulated', 'x') as s`)[0].s, 'amount_mismatch');
      assert.equal((await w.row(b.refNo)).status, 'awaiting_payment');
    });
    it('nobody confirms a held booking any other way, not even the servers\' own logins', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who), id = (await w.row(b.refNo)).id;
      const asUser = (fn) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${who.id}, true)`; return fn(tx); });
      await assert.rejects(asUser((tx) => tx`update booking.bookings set status = 'confirmed' where id = ${id}`), /bookings_unconfirmed_check/);
      await assert.rejects(asUser((tx) => tx`update booking.bookings set status = 'confirmed', unconfirmed = false where id = ${id}`), /permission denied|confirmed_only_when_paid/);
      await assert.rejects(w.worker`update booking.bookings set status = 'confirmed', unconfirmed = false where id = ${id}`, /permission denied|confirmed_only_when_paid/);
      await assert.rejects(asUser((tx) => tx`select booking.confirm_paid(${id}, 3000, 'simulated', 'x')`), /permission denied/);
      await assert.rejects(asUser((tx) => tx`update booking.booking_fees set paid_at = now() where booking_id = ${id}`), /permission denied/);
      await assert.rejects(asUser((tx) => tx`update booking.booking_fees set expires_at = now() + interval '1 day' where booking_id = ${id}`), /permission denied/);
      await assert.rejects(asUser((tx) => tx`select booking.expire_one(${id})`), /permission denied/);
    });
    it('on a machine set up as the real one there is no such address, whatever the switch says (C-0380)', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      for (const env of [{ NODE_ENV: 'production', FEE_PAYMENTS: 'simulate' }, { PUBLIC_URL: 'https://kickrent.com', FEE_PAYMENTS: 'simulate' }, { FEE_PAYMENTS: '' }]) {
        const real = w.make(env);
        const r = await w.pay(b.refNo, who, real);
        assert.deepEqual([r.status, r.json.error], [404, 'not_found'], JSON.stringify(env));
        const made = await w.book(shop, who, { from: day(60), to: day(61) }, { on: real });   // and nothing is held or given away there either
        assert.deepEqual([made.status, made.json.error], [503, 'fee_payments_off']);
      }
      assert.equal((await w.row(b.refNo)).status, 'awaiting_payment');
      assert.equal((await w.pay(b.refNo, await w.newUser('stranger'))).status, 404);   // someone else's booking
    });
  });

  describe('trips chosen with the bikes', () => {
    it('wait with them, and are confirmed with them, each with its PIN and email', async () => {
      const shop = await w.newShop(), trip = await w.newTrip(shop), who = await w.newUser(), b = await w.hold(shop, who);
      const t = await w.bookTrip(trip, who, { bikeRef: b.refNo, adults: 2 });
      assert.equal(t.status, 201, t.text);
      assert.deepEqual([t.json.booking.status, t.json.booking.shop.phone, 'pin' in t.json.booking, await w.seats(trip)], ['awaiting_payment', null, false, 2]);
      const [{ id }] = await w.owner`select id from tour.bookings where ref_no = ${t.json.booking.ref}`;
      assert.equal((await w.mails(id)).length, 0);
      assert.equal((await w.shopApi(shop, `/tour-bookings?day=${day(30)}`)).text.includes(t.json.booking.ref), false);
      const paid = await w.pay(b.refNo, who);
      assert.deepEqual(paid.json.tourBookings.map((x) => x.ref), [t.json.booking.ref]);
      const now = (await w.api(`/tour-bookings/${t.json.booking.ref}`, { token: who.token })).json.booking;
      assert.deepEqual([now.status, now.shop.phone], ['confirmed', '0899999999']);
      const mails = await w.mails(id);
      assert.equal(mails.find((m) => m.eventType === 'email.tour_booked').payload.pin, paid.json.tourBookings[0].pin);
      assert.ok(mails.some((m) => m.eventType === 'email.shop_tour_booked'));
      assert.equal((await w.shopApi(shop, `/tour-bookings/${t.json.booking.ref}/check-pin`, { method: 'POST', body: { pin: paid.json.tourBookings[0].pin } })).json.ok, true);
    });
    it('and are let go with them, seats and all, a package\'s trip and one chosen beside it', async () => {
      const shop = await w.newShop(), trip = await w.newTrip(shop), more = await w.newTrip(shop), who = await w.newUser();
      const r = await w.book(shop, who, { package: { id: trip.packageId, departureId: trip.departureId, day: day(30), adults: 3 } });
      assert.equal(r.status, 201, r.text);
      assert.deepEqual([r.json.booking.status, Object.keys(r.json.tourBooking)], ['awaiting_payment', ['ref']]);
      const own = await w.bookTrip(more, who, { bikeRef: r.json.booking.refNo });
      assert.deepEqual([await w.seats(trip), await w.seats(more)], [3, 1]);
      /* the package's own trip is part of what is being paid for; the other can still be dropped, and was never announced */
      assert.equal((await w.api(`/tour-bookings/${r.json.tourBooking.ref}/cancel`, { token: who.token, method: 'POST', body: {} })).status, 409);
      assert.equal((await w.api(`/tour-bookings/${own.json.booking.ref}/cancel`, { token: who.token, method: 'POST', body: {} })).status, 200);
      const again = await w.bookTrip(more, who, { bikeRef: r.json.booking.refNo });
      assert.deepEqual([again.status, await w.seats(more)], [201, 1]);
      await w.endsIn(r.json.booking.refNo, 0);
      const left = (await w.api(`/tours/cnx/${trip.slug}/days?from=${day(30)}&to=${day(30)}`)).json.days[day(30)][0].left;   // someone looks at the trip alone
      assert.equal(left, 4);
      assert.deepEqual([await w.seats(trip), await w.seats(more), await w.sold(shop)], [0, 0, 0]);
      const mine = (await w.api('/me/tour-bookings', { token: who.token })).json.bookings.map((x) => x.status).sort();
      assert.deepEqual(mine, ['cancelled', 'payment_expired', 'payment_expired']);
      const late = await w.bookTrip(more, who, { bikeRef: r.json.booking.refNo });
      assert.deepEqual([late.status, late.json.error], [409, 'booking_over']);
      const mails = await w.mails((await w.row(r.json.booking.refNo)).id);
      assert.equal(mails.length, 1);
      assert.equal(mails[0].payload.trips.length, 2);
    });
    it('cancelling the bikes while they wait lets the trips go too', async () => {
      const shop = await w.newShop(), trip = await w.newTrip(shop), who = await w.newUser(), b = await w.hold(shop, who);
      await w.bookTrip(trip, who, { bikeRef: b.refNo });
      assert.equal((await w.api(`/bookings/${b.refNo}/cancel`, { token: who.token, method: 'POST', body: {} })).status, 200);
      assert.equal(await w.seats(trip), 0);
    });
    it('a departure the shop closes takes the waiting trip along, and says so; the bikes can still be paid', async () => {
      const shop = await w.newShop(), trip = await w.newTrip(shop), who = await w.newUser(), b = await w.hold(shop, who);
      const t = await w.bookTrip(trip, who, { bikeRef: b.refNo });
      const r = await w.shopApi(shop, `/tour-departures/${trip.departureId}/close`, { method: 'POST', body: { day: day(30), reason: 'คลื่นลมแรง' } });
      assert.deepEqual([r.status, r.json.cancelled], [200, 0], r.text);   // none the shop knows of
      assert.equal(await w.seats(trip), 0);
      const [x] = await w.owner`select id, status, cancelled_by from tour.bookings where ref_no = ${t.json.booking.ref}`;
      assert.deepEqual([x.status, x.cancelledBy], ['cancelled', 'shop']);
      const [mail] = await w.mails(x.id);
      assert.doesNotMatch(render(mail.eventType, mail.payload).text, /undefined|null/);
      const paid = await w.pay(b.refNo, who);
      assert.deepEqual([paid.json.booking.status, paid.json.tourBookings], ['confirmed', []]);
    });
  });

  describe('what the shop sees before it is paid (S-0115–S-0120, S-0551, C-0882)', () => {
    const SECRETS = /ใจดีมาก|0898765432|898765432|secret-|@example\.com|0812345678|ที่พักลับ/;
    it('the models, the days and the name of the chat; no surname, number, email, address or request, in any answer', async () => {
      const shop = await w.newShop({ units: 2 }), who = await w.newUser('secret', { name: 'สมชาย ใจดีมาก' });
      const trip = await w.newTrip(shop);
      const extra = { specialRequest: 'โทร 0812345678', deliveryAddress: 'ที่พักลับ 99' };
      const b = await w.hold(shop, who, extra), t = await w.bookTrip(trip, who, { bikeRef: b.refNo, note: 'โทร 0812345678' });
      const id = (await w.row(b.refNo)).id;
      const look = async (status) => {
        for (const path of ['/bookings', '/bookings?detail=1', `/bookings/${b.refNo}`, '/overview', '/hours', '/notifications', `/tour-bookings?day=${day(30)}`, '/packages', '/tax-invoices', `/inventory?from=${day(30)}&to=${day(31)}`, `/bookings/${b.refNo}/handover`]) {
          const r = await w.shopApi(shop, path);
          assert.doesNotMatch(r.text, SECRETS, path);
          assert.doesNotMatch(r.text, /feeAmount|bookingFee|feePayment/, path);
          if (!path.includes(b.refNo)) assert.ok(!r.text.includes(b.refNo) && !r.text.includes(t.json.booking.ref) && !r.text.includes(id), path);
        }
        const list = (await w.shopApi(shop, '/bookings?detail=1')).json;
        assert.equal(list.bookings.length, 0);
        assert.equal(list.counts.all, 0);
        const h = list.holds.find((x) => x.status === status);
        assert.deepEqual(Object.keys(h).sort(), ['bikeCount', 'bikes', 'customer', 'pickAt', 'rentalDays', 'returnAt', 'status']);
        assert.deepEqual([h.customer, h.bikes], ['สมชาย', [{ model: 'scoopy', modelName: h.bikes[0].modelName, quantity: 1 }]]);
        const one = await w.shopApi(shop, `/bookings/${b.refNo}`);
        assert.deepEqual([one.status, one.json.booking.status, one.json.booking.limited], [200, status, true]);
        /* the tables themselves, as the shop's session reads them */
        await w.sql.begin(async (tx) => {
          await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${shop.id}, true)`;
          for (const q of [tx`select 1 from booking.bookings where id = ${id}`, tx`select 1 from booking.booking_guests where booking_id = ${id}`, tx`select 1 from booking.booking_items where booking_id = ${id}`,
            tx`select 1 from booking.booking_events where booking_id = ${id}`, tx`select 1 from booking.booking_fees where booking_id = ${id}`, tx`select 1 from tour.bookings where bike_booking_id = ${id}`]) assert.equal((await q).length, 0);
        });
        assert.equal((await w.owner`select count(*)::int as n from sys.audit_log where entity_id = ${id} and shop_id is not null`)[0].n, 0);
        /* nothing to press */
        for (const [path, body] of [['pickup', {}], ['return', {}], ['no-show', {}], ['check-pin', { pin: '1234' }]]) assert.equal((await w.shopApi(shop, `/bookings/${b.refNo}/${path}`, { method: 'POST', body })).status, 404, path);
        assert.equal((await w.shopApi(shop, `/tour-bookings/${t.json.booking.ref}/attended`, { method: 'POST', body: {} })).status, 404);
        assert.equal((await w.row(b.refNo)).status, status);
      };
      await look('awaiting_payment');
      await w.endsIn(b.refNo, 0);
      await look('payment_expired');
      assert.equal((await w.owner`select count(*)::int as n from sys.outbox where event_type like 'email.shop%' and payload::text like ${`%${b.refNo}%`}`)[0].n, 0);
      assert.equal((await w.owner`select count(*)::int as n from core.notifications where shop_id = ${shop.id}`)[0].n, 0);
    });
    it('another shop sees none of it, and neither does its own staff without that shop open', async () => {
      const shop = await w.newShop(), other = await w.newShop(), b = await w.hold(shop, await w.newUser());
      assert.equal((await w.shopApi(other, `/bookings/${b.refNo}`)).status, 404);
      assert.equal((await w.shopApi(other, '/bookings')).json.holds.length, 0);
    });
  });

  it('nothing to reach the shop by before it is paid, not even in what it typed; all of it after (C-0736–C-0774)', async () => {
    const shop = await w.newShop({ units: 3 }), trip = await w.newTrip(shop), who = await w.newUser('reach', { name: 'โทร 0812345678' });
    await w.owner`update shop.shops set name_th = 'ร้านเก่า โทร 081-111-2222', name_en = 'Old shop +66 81 111 2222', area_name = 'ไลน์ oldshop99' where id = ${shop.id}`;
    await w.owner`update tour.trips set title_th = 'ทริปเก่า โทร 081-111-2222', meeting_point_th = 'โทร 081-111-2222' where id = ${trip.id}`;
    const REACH = /0899999999|111-?2222|111 2222|oldshop99/;
    const b = await w.hold(shop, who), t = await w.bookTrip(trip, who, { bikeRef: b.refNo }), look = (path) => w.api(path, { token: who.token });
    const all = [`/bookings/${b.refNo}`, `/bookings/${b.refNo}/payment`, '/me/bookings?tab=all&detail=1', `/tour-bookings/${t.json.booking.ref}`, '/me/tour-bookings'];
    assert.doesNotMatch(t.text, REACH);
    for (const path of all) assert.doesNotMatch((await look(path)).text, REACH, path);
    for (const path of ['/bookings', '/bookings?detail=1', `/bookings/${b.refNo}`]) assert.doesNotMatch((await w.shopApi(shop, path)).text, /0812345678/, path);   // nor the shop the traveller's, typed as a name
    const late = await w.hold(shop, who); await w.endsIn(late.refNo, 0);
    assert.doesNotMatch((await look(`/bookings/${late.refNo}`)).text, REACH);
    const [mail] = await w.mails((await w.row(late.refNo)).id), said = render(mail.eventType, mail.payload);
    assert.doesNotMatch(said.text + said.html + said.subject, REACH);
    /* paid: the page of the bikes, the one of the trip, and both emails */
    await w.pay(b.refNo, who);
    assert.equal((await look(`/bookings/${b.refNo}`)).json.booking.shopPhone, '0899999999');
    assert.equal((await look(`/tour-bookings/${t.json.booking.ref}`)).json.booking.shop.phone, '0899999999');
    const [{ id }] = await w.owner`select id from tour.bookings where ref_no = ${t.json.booking.ref}`;
    for (const [mails, event] of [[await w.mails((await w.row(b.refNo)).id), 'email.booking_confirmed'], [await w.mails(id), 'email.tour_booked']]) assert.match(render(event, mails.find((m) => m.eventType === event).payload).text, /0899999999/, event);
  });

  describe('booking too close to pick-up', () => {
    /* pick-up tomorrow at 10:00, and a lead of as many hours as are left till then: a minute under and over the line */
    const until = (hhmm, d) => (Date.parse(`${d}T${hhmm}:00+07:00`) - Date.now()) / 36e5;
    it('less than the set hours is refused with the number of hours; nothing is held (C-0390–C-0398)', async () => {
      const shop = await w.newShop(), who = await w.newUser();
      const soon = new Date(Date.now() + 7 * 36e5 + 100 * 60_000).toISOString(), at = { from: soon.slice(0, 10), pick: soon.slice(11, 16), to: day(3), drop: '10:00' };
      const near = new Date(Date.now() + 7 * 36e5 + 59 * 60_000).toISOString(), close = { from: near.slice(0, 10), pick: near.slice(11, 16), to: day(3), drop: '10:00' };
      assert.ok(until(at.pick, at.from) > 1.6);
      for (const [path, init] of [['/bookings', { token: who.token, body: w.want(shop, who, close) }], ['/bookings/quote', { body: (({ guest: _, ...q }) => q)(w.want(shop, who, close)) }]]) {
        const r = await w.api(path, { method: 'POST', ...init });
        assert.deepEqual([r.status, r.json.error, r.json.hours], [422, 'too_soon', 1], r.text);
      }
      assert.equal((await w.owner`select coalesce(sum(units_sold), 0)::int as n from shop.inventory_days where fleet_line_id = ${shop.line}`)[0].n, 0);
      try {
        await w.set('booking.lead_hours', 2);
        const r = await w.book(shop, who, at);
        assert.deepEqual([r.status, r.json.error, r.json.hours], [422, 'too_soon', 2], r.text);
      } finally { await w.set('booking.lead_hours', 1); }
      const ok = await w.hold(shop, who, at);   // 100 minutes ahead: the old two hours are gone (C-0392)
      /* confirmed in time and paid with less than the hour left is still confirmed (C-0397) */
      await w.set('booking.lead_hours', 2);
      try { assert.equal((await w.pay(ok.refNo, who)).status, 200); } finally { await w.set('booking.lead_hours', 1); }
    });
    it('an earlier pick-up on a booking has the same rule; a later one does not', async () => {
      const shop = await w.newShop({ units: 3 }), who = await w.newUser(), b = await w.hold(shop, who, { from: day(3), to: day(5) });
      await w.owner`update booking.booking_items set free_cancel_hours = 0 where booking_id = (select id from booking.bookings where ref_no = ${b.refNo})`;
      await w.pay(b.refNo, who);
      const near = new Date(Date.now() + 7 * 36e5 + 40 * 60_000).toISOString();
      const move = (body) => w.api(`/bookings/${b.refNo}/change-dates`, { token: who.token, method: 'POST', body });
      const r = await move({ from: near.slice(0, 10), pick: near.slice(11, 16), to: day(5), drop: '10:00' });
      assert.deepEqual([r.status, r.json.error, r.json.hours], [422, 'too_soon', 1], r.text);
      await w.set('booking.lead_hours', 72);
      try {
        assert.equal((await move({ from: day(2), pick: '10:00', to: day(5), drop: '10:00' })).json.error, 'too_soon');
        assert.equal((await move({ from: day(3), pick: '11:00', to: day(5), drop: '11:00' })).status, 200);
      } finally { await w.set('booking.lead_hours', 1); }
    });
  });

  describe('the limits count bookings being paid for', () => {
    const bikes = (qty, extra = {}) => ({ lines: [{ model: 'scoopy', plan: 'flex', qty }], ...extra });
    const no = async (r, code) => { r = await r; assert.deepEqual([r.status, r.json.error], [409, code], r.text); return r; };
    const yes = async (r) => { r = await r; assert.equal(r.status, 201, r.text); return r.json.booking; };
    let shop, other, on;
    before(async () => { shop = await w.newShop({ units: 60 }); other = await w.newShop({ units: 60 }); on = { on: w.limited }; });

    it('6 bikes at one shop on the same days, in one booking or several (C-0399–C-0407)', async () => {
      const a = await w.newUser(), b = await w.newUser(), sold = await w.sold(shop);
      await no(w.book(shop, a, bikes(7), on), 'too_many_open_bikes_at_shop');
      assert.equal(await w.sold(shop), sold);
      const six = await yes(w.book(shop, a, bikes(6), on));
      await no(w.book(shop, a, bikes(1), on), 'too_many_open_bikes_at_shop');   // while it waits (C-0404)
      assert.equal((await w.pay(six.refNo, a)).status, 200);
      await no(w.book(shop, a, bikes(1), on), 'too_many_open_bikes_at_shop');   // and once it is paid (C-0405)
      await yes(w.book(shop, a, bikes(1, { from: day(50), to: day(52) }), on));
      await yes(w.book(other, a, bikes(1), on));
      await yes(w.book(shop, b, bikes(4), on));
      await no(w.book(shop, b, bikes(3), on), 'too_many_open_bikes_at_shop');
      await yes(w.book(shop, b, bikes(2), on));
    });
    it('10 bikes in all (C-0408, C-0409)', async () => {
      const a = await w.newUser();
      await yes(w.book(shop, a, bikes(6), on));
      await no(w.book(other, a, bikes(5), on), 'too_many_open_bikes');
      await yes(w.book(other, a, bikes(4), on));
    });
    it('3 bookings not picked up; a cancelled, a run out and a picked up one leave room (C-0410–C-0414)', async () => {
      const a = await w.newUser(), at = (n) => bikes(1, { from: day(30 + n * 3), to: day(31 + n * 3) });
      const three = [];
      for (let i = 0; i < 3; i++) three.push(await yes(w.book(shop, a, at(i), on)));
      await no(w.book(shop, a, at(4), on), 'too_many_open_bookings');
      assert.equal((await w.api(`/bookings/${three[0].refNo}/cancel`, { token: a.token, method: 'POST', body: {} })).status, 200);
      const next = await yes(w.book(shop, a, at(5), on));
      await no(w.book(shop, a, at(6), on), 'too_many_open_bookings');
      await w.endsIn(next.refNo, 0);
      await yes(w.book(shop, a, at(7), on));
      await w.pay(three[1].refNo, a);
      await w.owner`update booking.bookings set status = 'picked_up', picked_up_at = now() where ref_no = ${three[1].refNo}`;
      await yes(w.book(shop, a, at(8), on));
    });
    it('two requests at the same moment do not slip past (C-0415)', async () => {
      for (let i = 0; i < 5; i++) {
        const a = await w.newUser(), r = await Promise.all([w.book(shop, a, bikes(4), on), w.book(shop, a, bikes(4), on)]);
        assert.deepEqual(r.map((x) => x.status).sort(), [201, 409], r.map((x) => x.text).join());
      }
    });
    it('the team raises the limit of a shop to 8 (C-0416)', async () => {
      const app = w.make({ ...REAL_LIMITS, BOOKING_MAX_OPEN_BIKES_PER_SHOP: '8' });
      await yes(w.book(shop, await w.newUser(), bikes(7), { on: app }));
    });
  });

  describe('the last bikes', () => {
    it('two people at once, 20 times: one gets it, the other hears it is gone (C-0382, C-0383)', async () => {
      const [a, b] = [await w.newUser(), await w.newUser()], shop = await w.newShop();
      for (let i = 0; i < 20; i++) {
        const at = { from: day(30 + i * 2), to: day(31 + i * 2) };
        const r = await Promise.all([w.book(shop, a, at), w.book(shop, b, at)]);
        assert.deepEqual(r.map((x) => x.status).sort(), [201, 409], r.map((x) => x.text).join());
        assert.equal(r.find((x) => x.status === 409).json.error, 'sold_out');
        assert.equal(await w.sold(shop, at.from), 1);
      }
    });
    it('five for two bikes; three asked of two left: none (C-0384, C-0387)', async () => {
      const shop = await w.newShop({ units: 2 }), r = await Promise.all((await Promise.all([1, 2, 3, 4, 5].map(() => w.newUser()))).map((u) => w.book(shop, u)));
      assert.deepEqual(r.map((x) => x.status).sort(), [201, 201, 409, 409, 409]);
      const two = await w.newShop({ units: 2 }), all = await w.book(two, await w.newUser(), { lines: [{ model: 'scoopy', plan: 'flex', qty: 3 }] });
      assert.deepEqual([all.status, all.json.error, await w.sold(two)], [409, 'sold_out', 0]);
    });
    it('everyone looking when many holds run out together: each given back once', async () => {
      const shop = await w.newShop({ units: 12 });
      const held = [];
      for (let i = 0; i < 12; i++) held.push(await w.hold(shop, await w.newUser()));
      for (const b of held) await w.endsIn(b.refNo, 0);
      const seen = await Promise.all(Array.from({ length: 10 }, () => w.free(shop)));
      assert.deepEqual([...new Set(seen)], [12]);
      assert.equal(await w.sold(shop), 0);
      assert.equal((await w.owner`select count(*)::int as n from sys.outbox where event_type = 'email.booking_payment_expired' and payload->'shop'->>'slug' = ${shop.slug}`)[0].n, 12);
    });
  });

  describe('the back office and the numbers', () => {
    it('sees a waiting booking whole, finds one that ran out by its own status, and counts neither (A-0176, A-0177, A-0377, C-0270)', async () => {
      const shop = await w.newShop({ units: 9 }), who = await w.newUser('counted');
      const report = async () => { const r = (await w.adm('/reports')).json; return r.totals ?? r; };
      const before = await report();
      const [paid, late, gone, held] = [await w.hold(shop, who), await w.hold(shop, who), await w.hold(shop, who), await w.hold(shop, who)];
      await w.pay(paid.refNo, who);
      await w.endsIn(late.refNo, 0);
      await w.api(`/bookings/${gone.refNo}/cancel`, { token: who.token, method: 'POST', body: {} });
      const one = (await w.adm(`/bookings/${held.refNo}`)).json;
      assert.deepEqual([one.booking.status, one.booking.guest.phone, one.account.email], ['awaiting_payment', '0898765432', who.email]);
      const by = async (status) => (await w.adm(`/bookings?shop=${shop.slug}&status=${status}`)).json.bookings.map((x) => x.refNo);
      assert.deepEqual([await by('cancelled'), await by('payment_expired'), await by('awaiting_payment')], [[gone.refNo], [late.refNo], [held.refNo]]);
      const after = await report();
      assert.deepEqual([after.bookings - before.bookings, after.cancelled - before.cancelled], [1, 0], JSON.stringify([before, after]).slice(0, 400));
      const s = (await w.adm(`/customers?q=${encodeURIComponent(who.email)}`)).json.customers[0];
      assert.deepEqual([s.bookings, s.cancelled], [1, 0]);
      assert.equal((await w.api(`/shops/${shop.slug}`)).json.bookedLast24h, 1);
      const o = (await w.shopApi(shop, '/overview')).json;
      assert.deepEqual([o.bookings30d, Number(o.upcomingPayout)], [1, 22000]);
      const q = await w.api('/bookings/quote', { token: who.token, method: 'POST', body: (({ guest: _, ...x }) => x)(w.want(shop, who)) });
      assert.equal(q.json.quote.bookingFee.saved, 0);   // no lower fee for bookings that never were
    });
    it('a shop is not closed at once while someone is paying (A-0116)', async () => {
      const shop = await w.newShop(), b = await w.hold(shop, await w.newUser());
      const shut = () => w.adm(`/shops/${shop.id}/close`, { method: 'POST', body: { mode: 'now', reason: 'owner_request', notify: false } });
      let r = await shut();
      if (r.json?.error === 'bad_choice' || r.status === 422) r = await w.adm(`/shops/${shop.id}/close`, { method: 'POST', body: { mode: 'now', reason: (await w.owner`select code from catalog.choices where list_code = 'close_reason' limit 1`)[0].code, notify: false } });
      assert.deepEqual([r.status, r.json.error, r.json.count], [409, 'paying', 1], r.text);
      assert.equal((await w.row(b.refNo)).status, 'awaiting_payment');
    });
    it('reviews, add-ons and new dates are for confirmed bookings', async () => {
      const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
      const post = (path, body) => w.api(`/bookings/${b.refNo}/${path}`, { token: who.token, method: 'POST', body });
      assert.equal((await post('review', { score: 9 })).status, 409);
      assert.equal((await post('addons', { addons: ['delivery'] })).status, 409);
      assert.equal((await post('change-dates', { from: day(31), to: day(32), pick: '10:00', drop: '10:00' })).status, 409);
    });
  });

  it('a booking from before all this is as it was: no fee row, no time, everything still works', async () => {
    const shop = await w.newShop(), who = await w.newUser(), b = await w.hold(shop, who);
    await w.pay(b.refNo, who);
    await w.owner`delete from booking.booking_fees where booking_id = (select id from booking.bookings where ref_no = ${b.refNo})`;
    await w.owner`select booking.expire_due()`;
    const x = await w.read(b.refNo, who);
    assert.deepEqual([x.status, 'feePayment' in x, 'bookingFee' in x, x.shopPhone], ['confirmed', false, false, '0899999999']);
    assert.equal((await w.api(`/bookings/${b.refNo}/cancel`, { token: who.token, method: 'POST', body: {} })).status, 200);
    assert.equal(await w.sold(shop), 0);
  });
});
