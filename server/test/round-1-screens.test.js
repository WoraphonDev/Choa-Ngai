/* What the round-1 screens were missing from the server: that a fee paid now does not come back, when a hold ends, the shop
   writing first from a booking, and the shop's address on its page. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SKIP, day, world } from './hold-world.js';
import { rides } from './riding.js';

let w, shop, other;
before(async () => { if (SKIP) return; w = await world(); shop = await w.newShop({ units: 30 }); other = await w.newShop({ units: 5 }); });
after(async () => { await w?.close(); });

const payment = async (ref, who) => (await w.api(`/bookings/${ref}/payment`, { token: who.token })).json;
const booked = async (who, at = shop, extra) => { const h = await w.hold(at, who, extra); assert.equal((await w.pay(h.refNo, who)).status, 200); return h; };
const write = (ref, body, { at = shop, key } = {}) => w.shopApi(at, `/bookings/${ref}/messages`, { method: 'POST', key, body: { body } });
const threads = (who) => w.owner`select t.id, t.booking_id, t.guest_unread_count from msg.threads t where t.customer_id = ${who.id}`;

test('C-0575: the page that takes the fee knows whether it would come back', { skip: SKIP }, async () => {
  const who = await w.newUser('nofee'), h = await w.hold(shop, who);
  assert.equal((await payment(h.refNo, who)).noRefund, false);
  await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 minute' where ref_no = ${h.refNo}`;
  assert.equal((await payment(h.refNo, who)).noRefund, true);
});

test('S-0115: the shop is told when a hold ends, without the phone, email or last name, and it goes by itself', { skip: SKIP }, async () => {
  const who = await w.newUser('holdbar', { name: 'สมชาย ใจดีมาก' }), h = await w.hold(shop, who);
  const read = async () => (await w.shopApi(shop, '/holds')).json.holds.filter((x) => x.status === 'awaiting_payment' && x.customer === 'สมชาย');
  const [bar] = await read();
  assert.ok(bar, 'the hold is there');
  assert.equal(new Date(bar.expiresAt).getTime(), new Date((await w.row(h.refNo)).expiresAt).getTime());
  assert.equal(bar.bikes[0].model, shop.model);
  assert.doesNotMatch(JSON.stringify(bar), /ใจดีมาก|0898765432|@example|amount/i);
  assert.equal((await w.shopApi(other, '/holds')).json.holds.length, 0, 'no other shop reads it');
  await w.endsIn(h.refNo, -1);
  assert.equal((await read()).length, 0);
});

test('S-0219: the shop writes first from a confirmed booking: one conversation, the bell, links hidden', { skip: SKIP }, async () => {
  const who = await w.newUser('first'), h = await booked(who), key = crypto.randomUUID();
  assert.deepEqual((({ threadId, canWrite }) => ({ threadId, canWrite }))((await w.shopApi(shop, `/bookings/${h.refNo}/thread`)).json), { threadId: null, canWrite: true });
  const r = await write(h.refNo, 'พบกันที่ร้านนะครับ https://evil.example.com', { key });
  assert.equal(r.status, 201, r.text);
  assert.doesNotMatch(r.json.message.body, /evil/);
  const again = await write(h.refNo, 'พบกันที่ร้านนะครับ https://evil.example.com', { key });
  assert.equal(again.json.message.id, r.json.message.id, 'sent again with the same key: kept once');
  const [t, ...more] = await threads(who);
  assert.equal(more.length, 0); assert.equal(t.id, r.json.threadId); assert.equal(t.guestUnreadCount, 1);
  const bell = await w.owner`select title, body from core.notifications where user_id = ${who.id} and kind = 'message'`;
  assert.equal(bell.length, 1); assert.match(bell[0].title, /^ข้อความจาก /); assert.doesNotMatch(bell[0].body, /evil/);
  /* the second goes to the same conversation, and so does one from another booking of the two */
  const h2 = await booked(who, shop, { from: day(40), to: day(41) });
  assert.equal((await write(h2.refNo, 'อีกเรื่องหนึ่ง')).json.threadId, t.id);
  assert.equal((await threads(who)).length, 1);
  /* the traveller sees it and answers there */
  const mine = (await w.api('/me/threads?messages=1', { token: who.token })).json.threads;
  assert.equal(mine.length, 1); assert.equal(mine[0].messages.length, 2);
});

test('S-0219: the shop writes first, the traveller answers from the chat or from the booking, the shop answers back: one conversation, and the shop has answered', { skip: SKIP }, async () => {
  const at = await w.newShop({ units: 9 }), chats = async () => { const n = (await w.adm(`/shops/${at.id}/badge`)).json.numbers; return [n.chats, n.chatsOk]; };
  for (const [i, about] of [undefined, 'booking'].entries()) {
    const who = await w.newUser('answers'), h = await booked(who, at), first = await write(h.refNo, 'รับรถ 9 โมงได้ไหมครับ', { at }); assert.equal(first.status, 201, first.text);
    const back = await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: at.slug, ...(about && { booking: h.refNo }), body: 'ได้ค่ะ ฝากหมวก 2 ใบ' } }); assert.equal(back.status, 201, back.text);
    assert.equal(back.json.threadId, first.json.threadId);
    const theirs = (await w.shopApi(at, '/threads?messages=1')).json.threads.filter((t) => t.customerId === who.id), mine = (await w.api('/me/threads?messages=1', { token: who.token })).json.threads;
    assert.deepEqual([theirs.length, theirs[0].messages.map((m) => m.senderType), theirs[0].unread], [1, ['shop', 'guest'], 1]); assert.deepEqual([mine.length, mine[0].messages.length], [1, 2]);
    assert.equal((await write(h.refNo, 'เตรียมไว้ให้แล้วครับ', { at })).json.threadId, first.json.threadId);
    assert.deepEqual([(await threads(who)).length, await chats()], [1, [i + 1, i + 1]]);
  }
  /* both at the same moment, neither having written before */
  const who = await w.newUser('both'), h = await booked(who, at);
  const all = await Promise.all([write(h.refNo, 'สวัสดีครับ', { at }), write(h.refNo, 'ถึงร้านแล้วโทรได้', { at }), ...['chat', 'booking'].map((x) => w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: at.slug, ...(x === 'booking' && { booking: h.refNo }), body: 'สวัสดีค่ะ' } }))]);
  for (const r of all) assert.equal(r.status, 201, r.text); assert.equal(new Set(all.map((r) => r.json.threadId)).size, 1);
});

test('S-0115: an account whose name is spelt another way than the booking shows the shop its first name alone before the fee is paid', { skip: SKIP }, async () => {
  const at = await w.newShop({ units: 9 }), who = await w.newUser('latin', { name: 'Somchai Jaideemak' }), h = await w.hold(at, who);   // booked as สมชาย ใจดีมาก
  for (const path of ['/holds', '/bookings?detail=1', `/bookings/${h.refNo}`]) { const r = await w.shopApi(at, path); assert.equal(r.status, 200, r.text); assert.match(r.text, /"Somchai"/, path); assert.doesNotMatch(r.text, /Jaideemak/, path); }
  await w.pay(h.refNo, who); assert.match((await w.shopApi(at, `/bookings/${h.refNo}`)).text, /ใจดีมาก/);
});

test('S-0219: a traveller who closed their account: the shop cannot write, from the booking or in the conversation, and is told so', { skip: SKIP }, async () => {
  const at = await w.newShop({ units: 9 }), who = await w.newUser('closed'), h = await booked(who, at), { threadId } = (await write(h.refNo, 'พบกันครับ', { at })).json, silent = await w.newUser('closed2'), h2 = await booked(silent, at);
  const thread = async (ref) => { const { canWrite, closed } = (await w.shopApi(at, `/bookings/${ref}/thread`)).json; return { canWrite, closed }; }; assert.deepEqual(await thread(h.refNo), { canWrite: true, closed: false });
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set status = 'returned', returned_at = now() - interval '1 day' where shop_id = ${at.id}`; });
  for (const x of [who, silent]) { const bye = await w.api('/me/delete', { token: x.token, method: 'POST', body: { confirm: 'DELETE' } }); assert.equal(bye.status, 200, bye.text); }
  assert.deepEqual([await thread(h.refNo), await thread(h2.refNo)], [{ canWrite: false, closed: true }, { canWrite: false, closed: true }]);
  const count = async () => (await w.owner`select count(*)::int as n from msg.messages where shop_id = ${at.id}`)[0].n, was = await count();
  for (const r of [await write(h.refNo, 'ลืมของไว้ครับ', { at }), await write(h2.refNo, 'ลืมของไว้ครับ', { at }), await w.shopApi(at, `/threads/${threadId}/messages`, { method: 'POST', body: { body: 'ลืมของไว้ครับ' } })]) assert.deepEqual([r.status, r.json.error], [409, 'customer_gone'], r.text);
  assert.equal(await count(), was); const [t] = (await w.shopApi(at, '/threads?messages=1')).json.threads; assert.deepEqual([t.closed, t.messages.length], [true, 1]);
  const open = await w.owner`select p.proname from pg_proc p where p.proname in ('closed_customers', 'shop_holds') and has_function_privilege('public', p.oid, 'execute')`; assert.deepEqual([...open], []);
});

test('S-0219: a conversation the traveller began is used again', { skip: SKIP }, async () => {
  const who = await w.newUser('began');
  const t = (await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body: 'มีรถไหม' } })).json;
  const h = await booked(who);
  assert.equal((await w.shopApi(shop, `/bookings/${h.refNo}/thread`)).json.threadId, t.threadId);
  assert.equal((await write(h.refNo, 'มีครับ')).json.threadId, t.threadId);
});

test('S-0219: refused before the fee is paid, once cancelled, 7 days after the return, and from another shop', { skip: SKIP }, async () => {
  const who = await w.newUser('shut'), h = await w.hold(shop, who);
  assert.equal((await write(h.refNo, 'สวัสดี')).status, 404, 'not paid');
  await w.pay(h.refNo, who);
  assert.equal((await write(h.refNo, 'สวัสดี', { at: other })).status, 404, 'another shop');
  const set = (status, back = null) => w.owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update booking.bookings set status = ${status}, returned_at = ${back}, cancelled_at = ${status === 'cancelled' ? new Date() : null}, cancelled_by = ${status === 'cancelled' ? 'guest' : null} where ref_no = ${h.refNo}`;
  });
  for (const [status, back] of [['cancelled', null], ['no_show', null], ['returned', new Date(Date.now() - 8 * 864e5)]]) {
    await set(status, back);
    const r = await write(h.refNo, 'สวัสดี');
    assert.equal(r.status, 409, `${status}: ${r.text}`); assert.equal(r.json.error, 'chat_not_open');
    assert.equal((await w.shopApi(shop, `/bookings/${h.refNo}/thread`)).json.canWrite, false);
  }
  assert.equal((await threads(who)).length, 0, 'nothing was made');
  await set('returned', new Date(Date.now() - 6 * 864e5));
  assert.equal((await write(h.refNo, 'ลืมหมวกไว้ครับ')).status, 201);
});

test('S-0219: a message nobody asked for is no wait for the badge, and answers none', { skip: SKIP }, async () => {
  const who = await w.newUser('nowait'), h = await booked(who), { threadId } = (await write(h.refNo, 'พบกันพรุ่งนี้')).json;
  const waits = () => w.owner`select asked_at, answered_at from msg.chat_waits(array[${shop.id}::uuid], now() - interval '1 day') where thread_id = ${threadId}`;
  assert.equal((await waits()).length, 0);
  await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body: 'ร้านอยู่ตรงไหนคะ' } });
  const all = await w.owner`select answered_at from msg.chat_waits(array[${shop.id}::uuid], now() - interval '1 day') x join msg.threads t on t.id = x.thread_id where t.customer_id = ${who.id}`;
  assert.equal(all.length, 1); assert.equal(all[0].answeredAt, null);
});

test('C-0742: the address is on the shop page before booking, with a phone or link in it hidden', { skip: SKIP }, async () => {
  const read = async () => (await w.api(`/shops/${shop.slug}`)).json.shop.address;
  await w.owner`update shop.shops set address = '99/1 ถนนนิมมานเหมินท์ ต.สุเทพ' where id = ${shop.id}`;
  assert.equal(await read(), '99/1 ถนนนิมมานเหมินท์ ต.สุเทพ');
  await w.owner`update shop.shops set address = '99/1 ถนนนิมมาน โทร 0812223333 www.myshop.com' where id = ${shop.id}`;
  assert.match(await read(), /ถนนนิมมาน/); assert.doesNotMatch(await read(), /0812223333|myshop/);
});

test('days past the free ones: held on the calendar with the first booking, and the chat is that booking\'s', { skip: SKIP }, async () => {
  const { riding, held, paid } = rides(w), b = await riding({ free: false }), p = await held(b, 2);
  const [bar] = (await w.shopApi(b.shop, '/holds')).json.holds;
  assert.equal(bar.continuesRef, b.ref); assert.ok(bar.expiresAt);
  await w.pay(p.ref, b.who);
  assert.equal((await write(p.ref, 'คืนรถวันใหม่ได้เลยครับ', { at: b.shop })).status, 201);
  const [t] = await threads(b.who);
  assert.equal(t.bookingId, b.id, 'the first booking of the rental');
  /* back before the days added begin: the 7 days run from the real return, not from the end of what was never used */
  const c = await riding({ free: false }); await paid(c, 5);
  const back = await w.shopApi(c.shop, `/bookings/${c.ref}/return`, { method: 'POST', body: {} }); assert.equal(back.status, 200, back.text);
  await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.bookings set returned_at = now() - interval '8 days' where id = ${c.id}`; });
  assert.equal((await write(c.ref, 'สวัสดี', { at: c.shop })).status, 409);
  const [{ open }] = await w.owner.begin(async (tx) => { await tx`select set_config('app.user_id', ${c.who.id}, true)`; return tx`select msg.shop_open(${c.shop.id}, ${c.who.id}) as open`; });
  assert.equal(open, false);
});
