/* Signs of a shop taking bookings outside the site (0097, admin/shop-signals.js; KickRent 3.8). The codes are the test cases'.
   Shares are of shops of its own, so every other shop's bookings are put out of the 90 days while the median is asked for,
   in a transaction that is undone. Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { DAYS } from '../admin/shop-signals.js';
import { render } from '../messages.js';
import { SKIP, world } from './hold-world.js';

const NUMBER = '081-234-5678';

describe('signals of a shop', { skip: SKIP }, () => {
  let w;
  before(async () => { w = await world(); });
  after(async () => { await w?.close(); });
  const list = async () => { const r = await w.adm('/shop-signals'); assert.equal(r.status, 200, r.text); return r.json; };
  const of = async (shop) => (await list()).shops.find((s) => s.id === shop.id);
  const detail = async (shop) => (await w.adm(`/shop-signals/${shop.id}`)).json;
  const step = (shop, body) => w.adm(`/shop-signals/${shop.id}/steps`, { method: 'POST', body });
  /** a traveller who wrote to the shop, and the shop's answer to them */
  const chat = async (shop, tag = 'sig') => {
    const who = await w.newUser(tag), r = await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body: 'สวัสดีครับ' } });
    assert.equal(r.status, 201, r.text);
    return { who, thread: r.json.threadId, say: async (text) => { const x = await w.shopApi(shop, `/threads/${r.json.threadId}/messages`, { method: 'POST', body: { body: text } }); assert.equal(x.status, 201, x.text); return x.json.message; } };
  };
  /** n confirmed bookings straight in the table, each its own traveller's · over: columns, by index */
  const bookings = async (shop, n, over = () => ({})) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const [u] = await w.owner`insert into core.users (email, display_name) values (${`s-${shop.slug}-${Math.random()}@example.com`}, 'S') returning id`;
      out.push(await one(shop, u.id, over(i)));
    }
    return out;
  };
  const one = async (shop, customer, over = {}) => (await w.owner`insert into booking.bookings ${w.owner({ shop_id: shop.id, customer_id: customer, ref_no: `${1000 + Math.floor(Math.random() * 9000)}.${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}.${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`,
    pin_hash: 'x'.repeat(64), status: 'confirmed', pick_at: at(-240), return_at: at(-264), rental_days: 1, bike_count: 1, rent_amount: 25000, addons_amount: 0, discount_amount: 0, total_amount: 25000, pay_now_amount: 0, pay_at_shop_amount: 25000, deposit_amount: 0, currency: 'THB',
    commission_rate: 0, commission_amount: 0, payment_mode: 'at_shop', free_cancel_until: at(-216), created_at: at(48), ...over })} returning id, ref_no, customer_id`)[0];
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 36e5);
  const gone = (over = {}) => ({ status: 'cancelled', cancelled_by: 'guest', cancelled_at: at(40), ...over });
  const share = async (shop) => { const s = await of(shop); return [s.cancelled, s.booked]; };

  /* ---------- 1) contacts before paying ---------- */
  it('A-0465 to A-0472 · one a message of the shop\'s, however much was in it; not the traveller\'s, a price, a map, nor anything after paying', async () => {
    const shop = await w.newShop({ units: 9 }), c = await chat(shop);
    assert.equal((await of(shop)).contacts, 0);
    await c.say('วันละ 250 บาท รับ 25/12/2026'); await c.say('https://maps.app.goo.gl/abc123');
    await w.api('/me/threads', { token: c.who.token, method: 'POST', body: { shop: shop.slug, body: `เบอร์ผม ${NUMBER}` } });
    assert.equal((await of(shop)).contacts, 0);
    await c.say(`โทร ${NUMBER} หรือไลน์ somchai99`); assert.equal((await of(shop)).contacts, 1);
    await c.say(NUMBER); await c.say(`https://maps.app.goo.gl/abc123 ${NUMBER}`); assert.equal((await of(shop)).contacts, 3);
    const paid = await chat(shop, 'paid'), b = await w.hold(shop, paid.who); await w.pay(b.refNo, paid.who);
    await paid.say(NUMBER); await paid.say('https://example.com'); assert.equal((await of(shop)).contacts, 3);
  });

  it('what the shop\'s automatic answers sent is told beside it, not counted: a traveller\'s question sends those', async () => {
    const shop = await w.newShop(); await w.owner`update shop.shops set auto_reply_enabled = true where id = ${shop.id}`;
    await w.owner`insert into msg.quick_replies (shop_id, title, body, is_auto_reply, keywords) values (${shop.id}, 'เบอร์', ${`โทร ${NUMBER}`}, true, ${['สวัสดี']})`;
    await chat(shop);
    const s = await of(shop); assert.deepEqual([s.contacts, s.auto], [0, 1]);
    assert.deepEqual((await detail(shop)).messages.map((m) => m.auto), [true]);
  });

  it('A-0473 to A-0476 · 90 days back; a chat with no booking by its own number, one with a booking by the booking\'s; the number hidden is nowhere', async () => {
    const shop = await w.newShop({ units: 9 }), c = await chat(shop), held = await chat(shop, 'held');
    const [a, b] = [await c.say(NUMBER), await c.say(NUMBER)];
    await w.owner`update msg.messages set created_at = now() - interval '89 days' where id = ${a.id}`; await w.owner`update msg.messages set created_at = now() - interval '91 days' where id = ${b.id}`;
    assert.equal((await of(shop)).contacts, 1);
    const { refNo } = await w.hold(shop, held.who); await held.say(NUMBER);
    const d = await detail(shop);
    assert.deepEqual(d.messages.map((m) => [m.ref, m.chat]), [[refNo, null], [null, c.thread]]);
    assert.equal((await of(shop)).contacts, 2);
    const kept = [d, await list(), await w.owner`select * from sys.audit_log where shop_id = ${shop.id}`, await w.owner`select hidden_kinds, contact_open, body from msg.messages where shop_id = ${shop.id}`];
    assert.doesNotMatch(JSON.stringify(kept), /081-234-5678|0812345678/);
  });

  /* ---------- 2) cancelled in the free time ---------- */
  it('A-0477 A-0479 A-0480 A-0481 A-0484 · of the bookings confirmed in 90 days, those the traveller cancelled in the free time', async () => {
    const shop = await w.newShop();
    const all = await bookings(shop, 10, (i) => (i < 2 ? gone() : {}));
    assert.deepEqual(await share(shop), [2, 10]);
    await bookings(shop, 5, () => ({ status: 'payment_expired', unconfirmed: true })); assert.deepEqual(await share(shop), [2, 10]);
    const set = (i, v) => w.owner`update booking.bookings set ${w.owner(v)} where id = ${all[i].id}`;
    await set(2, gone({ cancelled_by: 'shop' })); await set(3, gone({ cannot_supply_at: at(41), cannot_supply_reason: 'รถเสียก่อนวันรับ' })); await set(4, gone({ moved_to_booking_id: all[9].id }));
    await set(5, gone({ free_cancel_until: at(41) })); await set(6, gone({ cancelled_by: 'platform' })); await set(7, { status: 'no_show' });
    assert.deepEqual(await share(shop), [2, 10]);
    await set(5, gone({ free_cancel_until: at(40) })); await w.owner`update booking.bookings set free_cancel_until = cancelled_at where id = ${all[5].id}`;
    assert.deepEqual(await share(shop), [3, 10]);                                 // the last moment of it is still free
    const none = await w.newShop(); await bookings(none, 3); await bookings(none, 1, () => gone({ created_at: at(24 * (DAYS + 2)), cancelled_at: at(24 * (DAYS + 1)) }));
    const s = await of(none); assert.deepEqual([s.cancelled, s.booked, s.share], [0, 3, 0]);
    assert.equal((await detail(shop)).cancellations.length, 3);
  });

  it('A-0482 A-0483 · booked here again within 24 hours of cancelling it is not counted; a minute later it is, and a hold never paid for is no booking', async () => {
    const shop = await w.newShop(), [a] = await bookings(shop, 10, (i) => (i ? {} : gone({ cancelled_at: at(40) })));
    const again = await one(shop, a.customerId, { created_at: at(40 - 24 + 1 / 60) });
    assert.deepEqual(await share(shop), [0, 11]);
    await w.owner`update booking.bookings set created_at = ${at(40 - 24 - 1 / 60)} where id = ${again.id}`; assert.deepEqual(await share(shop), [1, 11]);
    await w.owner`update booking.bookings set created_at = ${at(39)}, status = 'payment_expired', unconfirmed = true where id = ${again.id}`; assert.deepEqual(await share(shop), [1, 10]);
    const other = await w.newShop(); await one(other, a.customerId, { created_at: at(39) }); assert.deepEqual(await share(shop), [1, 10]);
  });

  it('booked here again first and cancelled the old one after, as the site says to for fewer days: not counted within 24 hours; when the new one goes too, that one is', async () => {
    const shop = await w.newShop(), [a] = await bookings(shop, 10, (i) => (i ? {} : gone({ cancelled_at: at(20) })));
    const again = await one(shop, a.customerId, { created_at: at(21) }); assert.deepEqual(await share(shop), [0, 11]);
    await w.owner`update booking.bookings set created_at = ${at(20 + 24 + 1 / 60)} where id = ${again.id}`; assert.deepEqual(await share(shop), [1, 11]);
    await w.owner`update booking.bookings set created_at = ${at(21)}, status = 'cancelled', cancelled_by = 'guest', cancelled_at = ${at(10)} where id = ${again.id}`; assert.deepEqual(await share(shop), [1, 11]);
  });

  it('A-0478 A-0485 · beside the median, not the average; a shop with no booking has no share and is not in it', async () => {
    /* only these shops' bookings are inside the 90 days, for the length of a transaction that is undone */
    const alone = async (counts) => {
      const shops = []; for (const n of counts) { const s = await w.newShop(); if (n != null) await bookings(s, 10, (i) => (i < n ? gone() : {})); shops.push(s); }
      let seen;
      await w.owner.begin(async (tx) => {
        await tx`update booking.bookings set created_at = now() - interval '200 days' where shop_id <> all(${shops.map((s) => s.id)}::uuid[])`; await tx`update booking.booking_fees set paid_at = now() - interval '200 days' where paid_at is not null`;
        const app = createAdminApp({ db: Object.assign((...a) => tx(...a), { begin: (fn) => tx.savepoint(fn), json: tx.json }), secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { error: () => {}, info: () => {} } });
        const res = await app.request('/api/admin/shop-signals', { headers: { authorization: `Bearer ${w.staff}` } });
        seen = await res.json(); assert.equal(res.status, 200, JSON.stringify(seen));
        throw new Error('undo');
      }).catch((e) => { if (e.message !== 'undo') throw e; });
      return { median: seen.median, shares: shops.map((s) => seen.shops.find((x) => x.id === s.id).share) };
    };
    const five = await alone([0, 1, 2, 3, 6]); assert.equal(five.median, 0.2); assert.deepEqual(five.shares, [0, 0.1, 0.2, 0.3, 0.6]);
    const three = await alone([null, 1, 2, 3]); assert.equal(three.median, 0.2); assert.equal(three.shares[0], null);
    assert.equal((await alone([null])).median, null);
  });

  /* ---------- 3) for the team, who decide ---------- */
  it('A-0486 A-0487 · twenty of them change nothing about the shop: its status, its badge, its place in the search', async () => {
    const shop = await w.newShop({ units: 9 }); await w.owner`update shop.shops set is_preferred = true where id = ${shop.id}`;
    const order = async () => (await w.api('/search?city=cnx&from=2027-02-10&to=2027-02-11')).json.results.map((s) => s.shop?.slug ?? s.slug), was = await order();
    assert.ok(was.includes(shop.slug));
    const c = await chat(shop); for (let i = 0; i < 20; i++) await c.say(NUMBER);
    assert.equal((await of(shop)).contacts, 20); assert.deepEqual(await order(), was);
    const [s] = await w.owner`select status, is_preferred from shop.shops where id = ${shop.id}`; assert.deepEqual([s.status, s.isPreferred], ['active', true]);
  });

  it('A-0488 A-0489 · neither a shop nor a traveller opens it, nor reads the steps in the history', async () => {
    const shop = await w.newShop(), who = await w.newUser('nosy'); await step(shop, { step: 'talk', reason: 'โทรคุยกับเจ้าของแล้ว' });
    for (const token of [w.boss.token, who.token, undefined]) for (const path of ['/shop-signals', `/shop-signals/${shop.id}`]) { const r = await w.adm(path, { token }); assert.ok([401, 403].includes(r.status), `${r.status}`); assert.doesNotMatch(r.text, /\d/); }
    assert.equal((await w.shopApi(shop, '/shop-signals')).status, 404);
    await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${shop.id}, true)`; return tx`select * from sys.audit_log`; }), { code: '42501' });
  });

  it('A-0490 A-0491 A-0493 A-0494 · talking, warning and suspending are kept with who, when and why; a warning reaches the owner in the team\'s words', async () => {
    const shop = await w.newShop(), REASON = 'ร้านส่งเบอร์ก่อนลูกค้าจ่ายหลายครั้ง';
    for (const s of ['talk', 'warn']) assert.equal((await step(shop, { step: s, reason: ' ' })).status, 422);
    assert.equal((await step(shop, { step: 'other', reason: REASON })).status, 422);
    assert.equal((await step(shop, { step: 'talk', reason: 'โทรคุยกับเจ้าของแล้ว' })).status, 201);
    const told = async () => [await w.owner`select payload from sys.outbox where event_type = 'email.shop_warned' and payload->>'to' = ${w.boss.email}`, await w.owner`select title, body from core.notifications where shop_id = ${shop.id} and title = 'คำเตือนจากทีมงาน'`];
    assert.deepEqual((await told()).map((x) => x.length), [0, 0]);                // talking is written down, the shop is not told
    const r = await step(shop, { step: 'warn', reason: REASON }); assert.equal(r.status, 201, r.text);
    const [mails, bells] = await told(); assert.deepEqual([mails.length, bells.map((b) => b.body)], [1, [REASON]]);
    for (const lang of ['th', 'en']) { const m = render('email.shop_warned', { ...mails[0].payload, lang }, { siteUrl: 'http://x', shopUrl: 'http://y/' }); assert.ok(m.text.includes(REASON) && m.html.includes(REASON)); }
    assert.equal((await w.adm(`/shops/${shop.id}/status`, { method: 'PUT', body: { status: 'suspended', reason: REASON } })).status, 200);
    const steps = (await detail(shop)).steps;
    assert.deepEqual(steps.map((x) => [x.action, x.reason]), [['shop.suspend', REASON], ['shop.signal_warn', REASON], ['shop.signal_talk', 'โทรคุยกับเจ้าของแล้ว']]);
    assert.ok(steps.every((x) => x.staff && x.createdAt)); assert.equal((await of(shop)).step.action, 'shop.suspend');
    const history = (await w.adm(`/shops/${shop.id}/page`)).json.history.map((h) => h.action);
    for (const a of ['shop.signal_talk', 'shop.signal_warn', 'shop.suspend']) assert.ok(history.includes(a), a);
    await w.owner`update shop.shop_members set archived_at = now() where shop_id = ${shop.id}`;
    assert.deepEqual([(await step(shop, { step: 'warn', reason: REASON })).json.error], ['no_owner']);
  });
});
