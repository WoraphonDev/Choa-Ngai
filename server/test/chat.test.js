/* Contacts between a traveller and a shop, by where their booking stands (0096; KickRent 3.5, 3.6, 3.13, 3.14 no. 15 and 16):
   what the chat hides from each side, the bell and its email, the original kept for the team alone, pictures, the shop's
   LINE and social pages, the traveller's phone for the shop, and a message sent twice kept once. The codes are the test
   cases'. Whole answers are searched, not only the field a page shows. Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { cancelUnanswered } from '../lib/cancel.js';
import { hideInChat } from '../lib/chat.js';
import { HIDDEN_CONTACT, HIDDEN_IMAGE, HIDDEN_LINK } from '../../src/data/chat-words.js';
import { facebookOf, instagramOf, lineOf, tiktokOf } from '../../src/data/shop-contact.js';
import { createStorage } from '../lib/storage.js';
import { render } from '../messages.js';
import { day, SKIP, world } from './hold-world.js';

const NUMBER = '081-234-5678', LEFT = /0812345678|081-234-5678|\+66812345678/;

describe('what stands in for a contact', () => {
  const own = 'https://maps.google.com/?q=18.79,98.97';
  const as = (text, open, sender = 'shop') => hideInChat(text, { open, sender, own });
  it('is not read as a contact itself, and says nothing about the number', () => {
    for (const w of [HIDDEN_CONTACT, HIDDEN_LINK, HIDDEN_IMAGE]) for (const sender of ['guest', 'shop']) for (const open of [true, false]) assert.deepEqual(as(w, open, sender), { text: w, kinds: [] });
    assert.deepEqual(as(`โทร ${NUMBER} ได้เลย`, false, 'guest'), { text: `โทร ${HIDDEN_CONTACT} ได้เลย`, kinds: ['phone'] });
  });
  it('3.14 no. 15 · before paying, only the link the site makes from the shop\'s own place goes through, by itself', () => {
    for (const t of [`ร้านอยู่ตามแผนที่นี้ครับ ${own}`, own, `${own} ครับ`, `(${own})`, `แผนที่${own}ครับ`]) assert.deepEqual(as(t, false), { text: t, kinds: [] });
    for (const t of ['https://maps.app.goo.gl/abc', 'https://maps.google.com/?q=18.7,98.9', `${own}12`, `${own}.example.com`, `${own}&u=https://pay.example`, `https://pay.example/${own}`, `https://a@${own}`])
      assert.doesNotMatch(as(t, false).text, /https?:|example/, t);
    assert.doesNotMatch(as(own, false, 'guest').text, /https/);           // a traveller has no such link
    assert.equal(as(`${own} ${NUMBER}`, false).text, `${own} ${HIDDEN_CONTACT}`);
  });
  it('a long message stays within what the table takes', () => {
    const { text } = as('https://a.co '.repeat(300), false);
    assert.ok(text.length <= 4000); assert.doesNotMatch(text, /a\.co/);
  });
});

describe('a shop\'s LINE and social pages', () => {
  it('C-0749 · an id or a line.me link', () => {
    assert.deepEqual(['@ChiangMaiBike', 'somchai99', 'line.me/R/ti/p/@abc', 'https://line.me/ti/p/AbC-12~x?u=evil', ' ', undefined].map(lineOf), ['@chiangmaibike', 'somchai99', 'https://line.me/R/ti/p/@abc', 'https://line.me/ti/p/AbC-12~x', '', '']);
    for (const bad of ['https://line.me.example.com/ti/p/x', 'https://pay.example/line.me', 'pay-here.com', 'https://line.me@pay.example/ti/p/x', 'https://line.me/R/msg/text', 'http://line.me:81/ti/p/x', 'javascript:alert(1)', 'โทร 081']) assert.equal(lineOf(bad), null, bad);
  });
  it('only a page of facebook.com, instagram.com or tiktok.com, never an address of theirs that sends people on', () => {
    assert.deepEqual([facebookOf('facebook.com/cmbike/?ref=x'), facebookOf('https://m.facebook.com/profile.php?id=123&next=http://a'), instagramOf('http://instagram.com/cm.bike/'), tiktokOf('www.tiktok.com/@cm_bike?lang=th'), facebookOf('')],
      ['https://www.facebook.com/cmbike', 'https://www.facebook.com/profile.php?id=123', 'https://www.instagram.com/cm.bike', 'https://www.tiktok.com/@cm_bike', '']);
    for (const bad of ['https://l.facebook.com/l.php?u=https://pay.example', 'https://www.facebook.com/l.php?u=https://pay.example', 'https://facebook.com.pay.example/x', 'https://facebook.com@pay.example/x', 'https://pay.example/?facebook.com/x', 'https://facebооk.com/x', 'facebook.com', 'https://fb.me/x']) assert.equal(facebookOf(bad), null, bad);
    for (const bad of ['https://instagram.com/p/', 'https://l.instagram.com/?u=x', 'https://bit.ly/x']) assert.equal(instagramOf(bad), null, bad);
    for (const bad of ['https://vm.tiktok.com/abc', 'https://tiktok.com/link/v2?target=x']) assert.equal(tiktokOf(bad), null, bad);
  });
});

describe('contacts by where the booking stands', { skip: SKIP }, () => {
  let w, dir, shop, trip, png;
  const CONTACT = { line: '@cmbike', facebook: 'https://www.facebook.com/cmbike', instagram: 'https://www.instagram.com/cmbike', tiktok: 'https://www.tiktok.com/@cmbike' };
  const say = (who, text, more = {}) => w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body: text, ...more.body }, key: more.key });
  const thread = async (who) => (await w.owner`select id from msg.threads where shop_id = ${shop.id} and customer_id = ${who.id} order by created_at limit 1`)[0].id;
  const answer = async (who, text, more = {}) => w.shopApi(shop, `/threads/${await thread(who)}/messages`, { method: 'POST', body: { body: text }, ...more });
  /** everything the shop is sent about this traveller's chat, and everything the traveller is */
  const shopSees = async (who) => { const id = await thread(who); const all = (await w.shopApi(shop, '/threads?messages=1')).json.threads.find((t) => t.id === id);
    return { all, text: JSON.stringify([all, (await w.shopApi(shop, `/threads/${id}`)).json, (await w.shopApi(shop, '/threads')).json.threads.find((t) => t.id === id)]) }; };
  const guestSees = async (who) => { const r = await w.api('/me/threads?messages=1', { token: who.token }), list = await w.api('/me/threads', { token: who.token }), one = await w.api(`/me/threads/${await thread(who)}`, { token: who.token });
    return { all: r.json.threads[0], text: r.text + list.text + one.text }; };
  const last = (x) => x.all.messages.at(-1).body;
  const confirmed = async (tag = 'pay', extra) => { const who = await w.newUser(tag), b = await w.hold(shop, who, extra); const r = await w.pay(b.refNo, who); assert.equal(r.status, 200, r.text); return { who, ref: b.refNo }; };
  const set = (ref, status, more = {}) => w.owner`update booking.bookings set ${w.owner({ status, ...(status === 'cancelled' && { cancelled_at: new Date(), cancelled_by: 'guest' }), ...(status === 'returned' && { returned_at: new Date() }), ...more })} where ref_no = ${ref}`;
  const upload = (path, who, more = {}) => { const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'a.png'); if (more.slug) fd.append('shop', more.slug);
    return w.app.request(path, { method: 'POST', body: fd, headers: { authorization: `Bearer ${who.token}`, ...(more.shop && { 'x-shop-id': more.shop }), ...(more.key && { 'idempotency-key': more.key }) } }); };
  const raw = (path, who, shopId) => w.app.request(path, { headers: { authorization: `Bearer ${who.token}`, ...(shopId && { 'x-shop-id': shopId }) } });
  const files = async () => (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.jpg')).length;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cn-chat-'));
    w = await world({ storage: createStorage({ dir }) });
    shop = await w.newShop({ units: 80 });
    trip = await w.newTrip(shop, { seats: 40 });
    png = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#486' } }).png().toBuffer();
  });
  after(async () => { await w?.close(); if (dir) await rm(dir, { recursive: true, force: true }); });

  /* ---------- the chat ---------- */
  it('C-0797 C-0810 C-0811 S-0427 · before paying the shop gets the rest of the message, not the number: in the chat, the list, the bell and its email', async () => {
    const who = await w.newUser('ask', { name: 'สมชาย ใจดี' });
    await w.owner`insert into shop.notify_prefs (shop_id, user_id, event, bell, email) values (${shop.id}, ${w.boss.id}, 'message', true, true)`;
    const r = await say(who, `โทรมาที่ ${NUMBER} ได้เลย`);
    assert.equal(r.status, 201, r.text);
    assert.deepEqual([r.json.open, r.json.message.body], [false, `โทรมาที่ ${HIDDEN_CONTACT} ได้เลย`]);
    const s = await shopSees(who);
    assert.equal(last(s), `โทรมาที่ ${HIDDEN_CONTACT} ได้เลย`);
    assert.doesNotMatch(s.text + (await guestSees(who)).text, LEFT);
    const bell = await w.owner`select title, body from core.notifications where shop_id = ${shop.id} and link like ${`%${await thread(who)}`}`;
    const mail = await w.owner`select payload from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${shop.id}`;
    assert.ok(bell.length && mail.length); assert.doesNotMatch(JSON.stringify([bell, mail]), LEFT);
    /* a number cut in two by the bell's length is still a number to whoever reads it */
    await say(who, `${'ก'.repeat(134)} 0812345678`);
    assert.doesNotMatch(JSON.stringify(await w.owner`select body from core.notifications where shop_id = ${shop.id}`), /0812/);
  });

  it('C-0844 to C-0849 S-0366 · nor does the traveller get the shop\'s, in the chat, the list or the bell', async () => {
    const who = await w.newUser('get'); await say(who, 'สวัสดีครับ');
    for (const [text, gone] of [['โทรหาร้านได้ที่ 081-234-5678', /234-5678/], ['แอดไลน์ chiangmaibike', /chiangmaibike/], ['ทักมาที่ @chiangmaibike', /chiangmaibike/], ['ส่งมาที่ shop@example.com', /shop@example/], ['จ่ายที่ https://example.com/pay', /example\.com/], ['https://maps.app.goo.gl/abc123', /goo\.gl/]]) {
      assert.equal((await answer(who, text)).status, 201);
      const bell = JSON.stringify(await w.api('/me/notifications', { token: who.token }));
      assert.doesNotMatch((await guestSees(who)).text + bell, gone, text);
    }
  });

  it('C-0842 S-0394 to S-0400 · prices, dates and booking numbers arrive letter for letter', async () => {
    const who = await w.newUser('plain');
    for (const t of ['ราคา 250 บาท 3 วัน 750', '01-12-2026 09:00 ถึง 03-12-2026 18:00', 'การจอง 2612.123.456 พร้อมแล้ว', 'เจอกัน @ สนามบิน 10.30 น.ครับ', 'จอง online ก่อน deadline 18:00', '99/12 ม.3 ต.สุเทพ อ.เมือง 50200']) {
      await say(who, t); assert.equal(last(await shopSees(who)), t);
      await answer(who, t); assert.equal(last(await guestSees(who)), t);
    }
  });

  it('C-0850 to C-0868 S-0401 to S-0409 · once confirmed, contacts and Google Maps pass and any other link is hidden, saying it is for safety', async () => {
    const { who } = await confirmed();
    await say(who, 'สวัสดี');
    for (const t of [NUMBER, 'ไลน์ somchai99', 'somchai@example.com', 'https://maps.app.goo.gl/abc123', 'https://www.google.co.th/maps/place/Chiang+Mai']) {
      await say(who, t); assert.equal(last(await shopSees(who)), t);
      await answer(who, t); assert.equal(last(await guestSees(who)), t);
    }
    for (const t of ['https://example.com/pay', 'https://www.google.com@example.com/maps', 'https://maps.app.goo.gl.example.com/abc', 'https://www.google.com/url?q=https://example.com', 'https://bit.ly/abc123']) {
      await answer(who, t); assert.equal(last(await guestSees(who)), HIDDEN_LINK, t);
    }
    /* the bell carries no contact even now: its row stays when the booking is cancelled */
    await answer(who, `โทร ${NUMBER}`);
    assert.doesNotMatch(JSON.stringify(await w.api('/me/notifications', { token: who.token })), LEFT);
  });

  it('C-0870 C-0871 C-0872 C-0873 S-0423 · hidden before paying stays hidden; sent after it, hidden once the last booking is cancelled; one other confirmed keeps it open', async () => {
    const who = await w.newUser('both'); await say(who, `ก่อน ${NUMBER}`);
    const one = await w.hold(shop, who), two = await w.hold(shop, who, { from: '2027-03-01', to: '2027-03-02' }).catch(() => null);
    await say(who, `รอจ่าย ${NUMBER}`);
    assert.doesNotMatch((await shopSees(who)).text, LEFT);                       // waiting for the payment is not paid
    await w.pay(one.refNo, who);
    await say(who, `หลัง ${NUMBER}`); await answer(who, `ร้าน ${NUMBER} https://maps.app.goo.gl/abc123`);
    const bodies = async (see) => (await see(who)).all.messages.map((m) => m.body);
    assert.deepEqual(await bodies(shopSees), [`ก่อน ${HIDDEN_CONTACT}`, `รอจ่าย ${HIDDEN_CONTACT}`, `หลัง ${NUMBER}`, `ร้าน ${NUMBER} https://maps.app.goo.gl/abc123`]);
    if (two) { await w.pay(two.refNo, who); await set(one.refNo, 'cancelled'); assert.match((await guestSees(who)).text, LEFT); await set(two.refNo, 'cancelled'); } else await set(one.refNo, 'cancelled');
    for (const see of [shopSees, guestSees]) { const x = await see(who); assert.equal(x.all.open, false); assert.doesNotMatch(x.text, LEFT); assert.doesNotMatch(x.text, /goo\.gl/); }
    await say(who, NUMBER); assert.doesNotMatch((await shopSees(who)).text, LEFT);
  });

  it('C-0874 C-0875 C-0878 S-0424 to S-0426 · returned stays open, not picked up closes, a trip alone opens', async () => {
    const { who, ref } = await confirmed('back');
    await set(ref, 'returned'); await say(who, NUMBER); assert.equal(last(await shopSees(who)), NUMBER);
    await set(ref, 'no_show', { returned_at: null, no_show_at: new Date() }); assert.equal(last(await shopSees(who)), HIDDEN_CONTACT);
    const t = await w.newUser('trip'), b = await w.bookTrip(trip, t); assert.equal(b.status, 201, b.text);
    await say(t, NUMBER); assert.equal(last(await shopSees(t)), NUMBER);
    await answer(t, `โทร ${NUMBER}`); assert.equal(last(await guestSees(t)), `โทร ${NUMBER}`);
  });

  it('the original is kept for the team alone, who give a reason and leave it in the history; which kinds were hidden is kept without the number', async () => {
    const { who, ref } = await confirmed('case'); await set(ref, 'cancelled');
    await say(who, `แจ้งเรื่อง ${NUMBER} หรือ a@example.com`);
    const [m] = await w.owner`select m.*, o.body as original from msg.messages m join msg.message_originals o on o.message_id = m.id where m.sender_user_id = ${who.id}`;
    assert.deepEqual([m.contactOpen, m.hiddenKinds, m.original], [false, ['phone', 'email'], `แจ้งเรื่อง ${NUMBER} หรือ a@example.com`]);
    assert.doesNotMatch(m.body, LEFT);
    for (const ctx of [{ user: who.id, shop: '' }, { user: w.boss.id, shop: shop.id }]) await assert.rejects(w.sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${ctx.user}, true), set_config('app.shop_id', ${ctx.shop}, true)`; return tx`select body from msg.message_originals`; }), { code: '42501' });
    await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true)`; return tx`select msg.keep_original(${m.id}, 'x')`; }), { code: '42501' });
    const seen = await w.adm(`/bookings/${ref}/chat`, { method: 'POST', body: { reason: 'ลูกค้าร้องเรียน' } });
    assert.deepEqual([seen.json.messages.at(-1).body, seen.json.messages.at(-1).hidden], [`แจ้งเรื่อง ${NUMBER} หรือ a@example.com`, ['phone', 'email']]);
    assert.ok((await w.owner`select 1 from sys.audit_log where action = 'booking.chat_view' and shop_id = ${shop.id}`).length);
    /* the traveller's copy of their data is what they may read, not the shop's number */
    await answer(who, `ร้าน ${NUMBER}`);
    assert.doesNotMatch(JSON.stringify((await w.api('/me/export', { token: who.token })).json.messages), LEFT);
  });

  it('a message from before 0096 reads as it did, and going back loses nothing', async () => {
    const who = await w.newUser('old'); await say(who, 'ใหม่');
    const id = await thread(who);
    await w.owner`insert into msg.messages (shop_id, thread_id, sender_type, sender_user_id, body) values (${shop.id}, ${id}, 'guest', ${who.id}, ${`เก่า ${NUMBER} https://example.com`})`;
    assert.equal(last(await shopSees(who)), `เก่า ${NUMBER} https://example.com`);
    await say(who, `ซ่อน ${NUMBER}`);
    await w.owner.begin(async (tx) => {
      await tx`update msg.messages m set body = o.body from msg.message_originals o where o.message_id = m.id`;
      assert.equal((await tx`select body from msg.messages where thread_id = ${id} order by id desc limit 1`)[0].body, `ซ่อน ${NUMBER}`);
      throw new Error('undo');
    }).catch((e) => assert.equal(e.message, 'undo'));
  });

  it('S-0435 S-0430 · a ready answer that sends itself: the shop\'s number is hidden before paying, its own map link is not', async () => {
    const who = await w.newUser('auto');
    await w.owner`update shop.shops set auto_reply_enabled = true where id = ${shop.id}`;
    await w.owner`insert into msg.quick_replies (shop_id, title, body, is_auto_reply, keywords) values (${shop.id}, 'เบอร์', ${`โทร ${NUMBER}`}, true, ${['ขอเบอร์']}), (${shop.id}, 'ที่ตั้ง', 'ร้านอยู่ที่นี่ {แผนที่}', true, ${['อยู่ไหน']})`;
    assert.equal((await say(who, 'ขอเบอร์หน่อย')).json.autoReply.body, `โทร ${HIDDEN_CONTACT}`);
    const map = (await say(who, 'ร้านอยู่ไหน')).json.autoReply.body;
    assert.match(map, /^ร้านอยู่ที่นี่ https:\/\/maps\.google\.com\/\?q=[\d.]+,[\d.]+$/);
    /* sent by hand it is the same link; another place is not */
    await answer(who, map); assert.equal(last(await guestSees(who)), map);
    await answer(who, 'https://maps.google.com/?q=1.5,2.5'); assert.equal(last(await guestSees(who)), HIDDEN_CONTACT);
    await w.owner`update shop.shops set auto_reply_enabled = false where id = ${shop.id}`;
  });

  it('C-0881 S-0116 · before a booking is confirmed the shop reads a first name: no surname, whichever way round, and no number', async () => {
    for (const [name, surname, gone, shown] of [['สมชาย ใจดี', 'ใจดี', /ใจดี/, 'สมชาย'], ['Jaidee Somchai', 'Jaidee', /jaidee/i, 'Somchai'], ['สมชายใจดี', 'ใจดี', /ใจดี/, 'สมชาย'], ['สมชาย 0812345678', null, LEFT, 'สมชาย'], ['0812345678', null, LEFT, '[contact hidden]']]) {
      const who = await w.newUser('name', { name }); if (surname) await w.owner`update core.users set last_name = ${surname} where id = ${who.id}`;
      await say(who, 'สวัสดี');
      const s = await shopSees(who), bell = await w.owner`select title from core.notifications where shop_id = ${shop.id} and link like ${`%${await thread(who)}`}`;
      assert.doesNotMatch(s.text + JSON.stringify(bell), gone, name); assert.equal(s.all.customer, shown);
    }
    const { who } = await confirmed('full'); await w.owner`update core.users set display_name = 'สมชาย ใจดี' where id = ${who.id}`;
    await say(who, 'สวัสดี'); assert.equal((await shopSees(who)).all.customer, 'สมชาย ใจดี');
  });

  it('C-0881 S-0116 · a title before the name is passed over: the first name is shown, never the title alone while there is one, and no surname', async () => {
    const names = [['นาย สมชาย ใจดีมาก', 'สมชาย'], ['Mr. John Smith', 'John', 'Smith'], ['MR John Smith', 'John', 'Smith'], ['นางสาว สมหญิง ใจดีมาก', 'สมหญิง'], ['น.ส. สมหญิง ใจดีมาก', 'สมหญิง'], ['นส สมหญิง ใจดีมาก', 'สมหญิง'], ['นาง สมศรี ใจดีมาก', 'สมศรี'],
      ['ด.ช. ก้อง ใจดีมาก', 'ก้อง'], ['ด.ญ. แก้ว ใจดีมาก', 'แก้ว'], ['คุณ สมชาย ใจดีมาก', 'สมชาย'], ['mrs Jane Smith', 'Jane', 'Smith'], ['Ms. Jane Smith', 'Jane', 'Smith'], ['Miss Jane Smith', 'Jane', 'Smith'], ['Dr. Jane Smith', 'Jane', 'Smith'], ['Mr. Smith John', 'John', 'Smith'],
      /* nothing but the title is left: as before. Of "Mr. Smith" the one word is more likely a surname nobody told us of */
      ['นาย ใจดีมาก', 'นาย'], ['นาย', 'นาย'], ['Mr. Smith', 'Mr.', null], ['Mr. & Mrs. Smith', 'Mr.', null],
      /* a name on another site is none of the name, wherever it stands (0113); nothing else left: no name */
      ['คุณ @somchai99 LINE', 'LINE'], ['คุณ @somchai99', 'คุณ'], ['@somchai99 สมชาย ใจดีมาก', 'สมชาย'], ['สมชาย @somchai99', 'สมชาย'], ['Mr. Smith @somchai99', 'Mr.', null], ['นาย (@somchai99)', 'นาย'], ['＠somchai99 สมชาย', 'สมชาย'], ['@somchai99', null], ['@somchai99 @somchai98', null],
      /* no title: a name that only begins like one */
      ['นายก สมชาย', 'นายก'], ['Drew Barry', 'Drew', 'Barry'], ['นายสมชาย ใจดีมาก', 'นายสมชาย']];
    for (const [name, shown, surname = 'ใจดีมาก'] of names) {
      /* the surname is known from a booking here not paid for, not from the account */
      const who = await w.newUser('title', { name }); await w.hold(shop, who, { guest: w.guest(who, surname ? { lastName: surname } : { lastName: 'สมิท' }) }); await say(who, 'สวัสดี');
      const s = await shopSees(who); assert.equal(s.all.customer, shown, name); assert.doesNotMatch(s.text, /ใจดีมาก|Smith|Barry|somchai9/, name);
    }
    const { who } = await confirmed('titled'); await w.owner`update core.users set display_name = 'นาย สมชาย ใจดีมาก' where id = ${who.id}`;
    await say(who, 'สวัสดี'); assert.equal((await shopSees(who)).all.customer, 'นาย สมชาย ใจดีมาก');
  });

  it('C-0879 C-0880 · pictures go through after paying, refused before, and are gone with the booking', async () => {
    const early = await w.newUser('early'); await say(early, 'สวัสดี');
    for (const r of [await upload('/api/me/threads/images', early, { slug: shop.slug }), await upload(`/api/partner/threads/${await thread(early)}/images`, w.boss, { shop: shop.id })]) assert.deepEqual([r.status, (await r.json()).error], [409, 'chat_images_closed']);
    assert.equal(await files(), 0);
    const { who, ref } = await confirmed('pic'), key = randomUUID();
    const sent = await upload('/api/me/threads/images', who, { slug: shop.slug, key }); assert.equal(sent.status, 201);
    assert.equal((await upload('/api/me/threads/images', who, { slug: shop.slug, key })).status, 201);
    assert.equal(await files(), 1);                                              // sent twice, kept once
    const s = await shopSees(who), m = s.all.messages.at(-1);
    assert.deepEqual([m.image, s.all.messages.length, 'imageKey' in m], [true, 1, false]);
    const seen = await raw(`/api/partner/threads/images/${m.id}`, w.boss, shop.id);
    assert.deepEqual([seen.status, seen.headers.get('content-type'), seen.headers.get('cache-control')], [200, 'image/jpeg', 'no-store']);
    assert.equal((await raw(`/api/me/threads/images/${m.id}`, early)).status, 404);           // nobody else's
    assert.equal((await w.adm(`/bookings/${ref}/chat/images/${m.id}`)).status, 404);          // the team gives a reason first
    await w.adm(`/bookings/${ref}/chat`, { method: 'POST', body: { reason: 'ลูกค้าร้องเรียน' } });
    assert.equal((await w.adm(`/bookings/${ref}/chat/images/${m.id}`)).status, 200);
    await set(ref, 'cancelled');
    assert.equal(last(await shopSees(who)), HIDDEN_IMAGE);
    for (const [p, u, sid] of [[`/api/partner/threads/images/${m.id}`, w.boss, shop.id], [`/api/me/threads/images/${m.id}`, who]]) assert.equal((await raw(p, u, sid)).status, 404);
  });

  /** the bike came back `days` ago */
  const over = (ref, days) => set(ref, 'returned', { returned_at: new Date(Date.now() - days * 864e5) });
  const bells = async (who) => JSON.stringify(await w.owner`select title, body from core.notifications where shop_id = ${shop.id} and link like ${`%${await thread(who)}`}`);
  it('7 days after the bike came back the shop reads the traveller\'s contacts, pictures and surname no more; the traveller still reads the shop\'s; a new paid booking opens them again', async () => {
    const { who, ref } = await confirmed('done'); await w.owner`update core.users set display_name = 'สมชาย ใจดี' where id = ${who.id}`;
    const mine = `เบอร์ผม ${NUMBER} ไลน์ somchai99`, theirs = 'โทรหาร้านที่ 089-999-9999';
    await say(who, mine); await answer(who, theirs);
    const pic = (await (await upload('/api/me/threads/images', who, { slug: shop.slug })).json()).message.id, ours = (await (await upload(`/api/partner/threads/${await thread(who)}/images`, w.boss, { shop: shop.id })).json()).message.id;
    const status = async () => [(await raw(`/api/partner/threads/images/${pic}`, w.boss, shop.id)).status, (await raw(`/api/partner/threads/images/${ours}`, w.boss, shop.id)).status, (await raw(`/api/me/threads/images/${pic}`, who)).status, (await raw(`/api/me/threads/images/${ours}`, who)).status];
    await over(ref, 6.9);
    let s = await shopSees(who); assert.match(s.text, LEFT); assert.deepEqual([s.all.customer, s.all.open, s.all.sendOpen], ['สมชาย ใจดี', true, true]); assert.deepEqual(await status(), [200, 200, 200, 200]);

    await over(ref, 7.1); s = await shopSees(who);
    assert.doesNotMatch(s.text, LEFT); assert.doesNotMatch(s.text, /somchai99|ใจดี/); assert.match(s.text, /089-999-9999/);   // its own stays
    assert.deepEqual([s.all.customer, s.all.open, s.all.sendOpen, s.all.messages.find((m) => m.id === pic).body, 'image' in s.all.messages.find((m) => m.id === pic)], ['สมชาย', false, true, HIDDEN_IMAGE, false]);
    assert.deepEqual(await status(), [404, 200, 200, 200]);
    let g = await guestSees(who); assert.match(g.text, /089-999-9999/); assert.match(g.text, LEFT); assert.deepEqual([g.all.open, g.all.sendOpen], [true, false]);

    /* written now: hidden from the one who may not read it, in the bell and its email too */
    await w.owner`delete from core.notifications where shop_id = ${shop.id}`; await w.owner`delete from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${shop.id}`;
    const sent = await say(who, `ลืมของไว้ โทร ${NUMBER}`); assert.deepEqual([sent.json.message.body, sent.json.open, sent.json.sendOpen], [`ลืมของไว้ โทร ${HIDDEN_CONTACT}`, true, false]);
    const mail = JSON.stringify(await w.owner`select payload from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${shop.id}`);
    assert.match(await bells(who), /สมชาย/); assert.doesNotMatch(await bells(who) + mail + (await shopSees(who)).text, /ใจดี|0812345678|081-234-5678/);
    const rung = await w.owner`select event_type, payload from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${shop.id}`; assert.ok(rung.length);   // as it is read, not only as it is kept
    for (const m of rung) { const x = render(m.eventType, m.payload, { siteUrl: 'https://example.test', shopUrl: 'https://example.test/partner/', partnerUrl: 'https://example.test/partner/' }); assert.match(x.text, /สมชาย/); assert.doesNotMatch(x.subject + x.text + x.html, /ใจดี|0812345678|081-234-5678/); }
    const no = await upload('/api/me/threads/images', who, { slug: shop.slug }); assert.deepEqual([no.status, (await no.json()).error], [409, 'chat_images_closed']);
    const said = await answer(who, `โทร ${NUMBER} ได้เลย`); assert.equal(said.json.message.body, `โทร ${NUMBER} ได้เลย`); assert.equal(last(await guestSees(who)), `โทร ${NUMBER} ได้เลย`);
    assert.equal((await upload(`/api/partner/threads/${await thread(who)}/images`, w.boss, { shop: shop.id })).status, 201);

    /* back again: a booking waiting for its payment opens nothing, a paid one does */
    const b = await w.hold(shop, who, { from: day(50), to: day(51) }); assert.equal((await shopSees(who)).all.open, false);
    await w.pay(b.refNo, who); s = await shopSees(who); assert.ok(s.text.includes(mine)); assert.deepEqual([s.all.customer, s.all.open], ['สมชาย ใจดี', true]); assert.deepEqual(await status(), [200, 200, 200, 200]);
    assert.ok(!s.text.includes(`ลืมของไว้ โทร ${NUMBER}`));   // what was hidden when it was sent stays so
  });
  it('the days are those of the settings; a bike not back yet is not over; a trip counts from its day', async () => {
    const { who, ref } = await confirmed('late'); await say(who, NUMBER); const open = async (x = who) => (await shopSees(x)).all.open;
    await set(ref, 'picked_up', { picked_up_at: new Date(Date.now() - 30 * 864e5), return_at: new Date(Date.now() - 20 * 864e5), pick_at: new Date(Date.now() - 30 * 864e5) }); assert.equal(await open(), true);
    await over(ref, 9); assert.equal(await open(), false); await w.set('booking.contact_days', 10); assert.equal(await open(), true); await w.set('booking.contact_days', 7);
    const t = await w.newUser('trip'), r = await w.bookTrip(trip, t); assert.equal(r.status, 201, r.text);
    const tripRef = r.json.booking.ref ?? r.json.booking.refNo;
    await w.owner`update tour.bookings set unconfirmed = false, status = 'confirmed' where ref_no = ${tripRef}`; await say(t, NUMBER); assert.equal(await open(t), true);
    for (const status of ['confirmed', 'attended']) for (const [days, is] of [[6, true], [8, false]]) { await w.owner`update tour.bookings set status = ${status}, start_at = now() - make_interval(days => ${days}) where ref_no = ${tripRef}`; assert.equal(await open(t), is, `${status} ${days}`); }
    /* nobody else is told */
    const db = async (user, sid) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${user}, true), set_config('app.shop_id', ${sid}, true)`; return (await tx`select msg.shop_open(${shop.id}, ${who.id}) as o`)[0].o; });
    await over(ref, 1); assert.equal(await db(who.id, ''), true); assert.equal(await db(t.id, ''), false); assert.equal(await db(w.boss.id, shop.id), true); assert.equal(await db(t.id, shop.id), false);
  });

  it('S-0365 · a message sent again because the answer never came is kept once, and rings once', async () => {
    const who = await w.newUser('twice'), key = randomUUID();
    const [a, b] = await Promise.all([say(who, 'สวัสดี', { key }), say(who, 'สวัสดี', { key })]);
    assert.deepEqual([a.status, b.status, a.json.message.id === b.json.message.id], [201, 201, true]);
    const k2 = randomUUID(); await answer(who, 'ครับ', { key: k2 }); await answer(who, 'ครับ', { key: k2 });
    assert.deepEqual((await guestSees(who)).all.messages.map((m) => m.body), ['สวัสดี', 'ครับ']);
    assert.deepEqual([(await guestSees(who)).all.unread, (await say(who, 'สวัสดี')).status], [0, 201]);
  });

  it('bug ลค-15 · a traveller with a booking writes to a shop that is closing, from its page too; nobody else does', async () => {
    const { who } = await confirmed('late'), t = await w.newUser('latetrip'); await w.bookTrip(trip, t);
    const other = await w.newUser('other');
    await w.owner`update shop.shops set status = 'closing', closes_on = current_date + 60 where id = ${shop.id}`;
    try {
      assert.deepEqual([(await say(who, 'รับรถกี่โมง')).status, (await say(t, 'เจอกันที่ไหน')).status, (await say(other, 'สวัสดี')).status], [201, 201, 404]);
    } finally { await w.owner`update shop.shops set status = 'active', closes_on = null where id = ${shop.id}`; }
  });

  /* ---------- the shop's contacts ---------- */
  it('the shop fills in its LINE and pages, all optional; anything else is refused', async () => {
    const base = { phone: '0899999999', email: `${shop.slug}@example.com`, openTime: '00:00', closeTime: '23:59', depositPerBike: 200000 };
    const put = (more) => w.shopApi(shop, '/details', { method: 'PUT', body: { ...base, ...more } });
    const bad = await put({ facebook: 'https://pay.example/facebook.com' });
    assert.deepEqual([bad.status, bad.json.issues[0].message], [422, 'bad_facebook']);
    const good = await put({ line: '@CMbike', facebook: 'facebook.com/cmbike', instagram: 'instagram.com/cmbike', tiktok: 'tiktok.com/@cmbike' });
    assert.equal(good.status, 200, good.text);
    const four = (s) => ({ line: s.line, facebook: s.facebook, instagram: s.instagram, tiktok: s.tiktok });
    assert.deepEqual(four(good.json.shop), CONTACT);
    assert.deepEqual(four((await put({})).json.shop), CONTACT);                   // an older page leaves them as they are
    await assert.rejects(w.owner`update shop.shops set facebook_url = 'https://pay.example/x' where id = ${shop.id}`, { code: '23514' });
    const pub = (await w.api(`/shops/${shop.slug}`)).text + (await w.api('/search?city=cnx&from=2027-02-01&to=2027-02-02')).text;
    assert.doesNotMatch(pub, /cmbike|0899999999/);                               // C-0757
  });

  const REACH = /0899999999|cmbike/;
  it('C-0736 C-0748 to C-0755 C-0762 C-0767 C-0768 C-0769 · the traveller reads them while confirmed, out or returned, and in no other answer', async () => {
    const who = await w.newUser('see'), b = await w.hold(shop, who), get = async () => (await w.api(`/bookings/${b.refNo}`, { token: who.token }));
    assert.doesNotMatch((await get()).text, REACH);
    const paid = await w.pay(b.refNo, who), pin = paid.json.booking.pin;
    assert.deepEqual([paid.json.booking.shopPhone, paid.json.booking.shopContact], ['0899999999', { email: `${shop.slug}@example.com`, ...CONTACT }]);
    const find = () => w.api('/bookings/find', { method: 'POST', body: { ref: b.refNo, pin } });
    for (const [status, shown, more] of [['confirmed', true], ['picked_up', true], ['returned', true], ['no_show', false, { no_show_at: new Date() }], ['confirmed', true, { no_show_at: null }], ['cancelled', false]]) {
      await set(b.refNo, status, more);
      for (const r of [await get(), await find(), await w.api('/me/bookings?tab=all&detail=1', { token: who.token }), await w.api('/me/export', { token: who.token })]) {
        const own = r.text.replace(/"messages":.*/s, '');
        assert.equal(/0899999999/.test(own), shown, `${status} ${own.slice(0, 200)}`); assert.equal(/facebook\.com\/cmbike/.test(own), shown, status);
      }
    }
    const [mail] = await w.owner`select payload from sys.outbox where event_type = 'email.booking_confirmed' and payload->>'ref' = ${b.refNo}`;
    const said = render('email.booking_confirmed', mail.payload, { siteUrl: 'http://x' });
    for (const part of [said.text, said.html]) { for (const x of ['0899999999', '@cmbike', `${shop.slug}@example.com`, 'facebook.com/cmbike', 'WhatsApp']) assert.ok(part.includes(x), x); }   // C-0752 C-0889
    /* only what the shop filled in: no empty lines (C-0756) */
    const bare = render('email.booking_confirmed', { ...mail.payload, shop: { ...mail.payload.shop, contact: { email: null, line: null, facebook: null, instagram: null, tiktok: null } } }, { siteUrl: 'http://x' });
    assert.doesNotMatch(bare.text, /LINE:|Facebook|undefined|null/);
  });

  it('C-0771 S-0123 · cancelled: neither email says how to reach the other, and the shop\'s pages do not either', async () => {
    const { who, ref } = await confirmed('gone', { specialRequest: `โทร ${NUMBER} ก่อนนะครับ` });
    const shopText = async () => (await w.shopApi(shop, `/bookings/${ref}`)).text + JSON.stringify((await w.shopApi(shop, '/bookings?detail=1&limit=200')).json.bookings.find((x) => x.refNo === ref));
    assert.match(await shopText(), /0898765432/); assert.match(await shopText(), LEFT);
    assert.equal((await w.api(`/bookings/${ref}/cancel`, { token: who.token, method: 'POST', body: {} })).status, 200);
    assert.doesNotMatch(await shopText(), /0898765432|0812345678|081-234-5678/); assert.doesNotMatch(await shopText(), new RegExp(who.email));
    const mails = await w.owner`select event_type, payload from sys.outbox where payload->>'ref' = ${ref} and event_type like '%cancelled'`;
    assert.ok(mails.length >= 2);
    for (const m of mails) {
      const out = render(m.eventType, m.payload, { siteUrl: 'http://x', shopUrl: 'http://y/' }), guest = m.eventType === 'email.booking_cancelled';
      assert.doesNotMatch(out.text + out.html, guest ? REACH : /0898765432|081-234-5678/, m.eventType); assert.doesNotMatch(out.text + out.html, /undefined|>null|: null/);
      if (!guest) assert.doesNotMatch(out.text + out.html, new RegExp(who.email));
    }
  });

  it('S-0126 to S-0129 bug รล-02 · the shop reads the traveller\'s phone for 7 days from the real return; a late bike is not over', async () => {
    const { ref } = await confirmed('seven'), ago = (days, hours = 0) => new Date(Date.now() - days * 864e5 - hours * 36e5);
    const g = async () => (await w.shopApi(shop, `/bookings/${ref}`)).json.booking.guest;
    const due = (x) => ({ pick_at: new Date(x.getTime() - 864e5), return_at: x });
    await set(ref, 'picked_up', due(ago(8))); assert.equal((await g()).phone, '0898765432');
    await set(ref, 'returned', { ...due(ago(20)), returned_at: ago(6, 23) }); assert.equal((await g()).phone, '0898765432');
    await set(ref, 'returned', { ...due(ago(1)), returned_at: ago(7, 1) }); const old = await g();
    assert.deepEqual([old.phone, old.email, old.contactHidden, old.contactWhy, old.firstName], [null, null, true, 'over', 'สมชาย']);
    await set(ref, 'no_show', { returned_at: null, no_show_at: new Date() }); assert.deepEqual([(await g()).phone, (await g()).contactWhy], [null, 'status']);
  });

  /* ---------- with what ends a booking (0093): a shop with no bike, a move, a no-show taken back ---------- */
  const GUEST = /0898765432/, CHANGED = 'โทรยืนยันกับทั้งสองฝ่ายแล้ว';
  /** what each side is sent of this booking and may do in the chat: [traveller sees the shop, shop sees the traveller, the chat is open] */
  const reach = async (at, who, ref, phone) => {
    const mine = (await w.api(`/bookings/${ref}`, { token: who.token })).text, theirs = (await w.shopApi(at, `/bookings/${ref}`)).text + JSON.stringify((await w.shopApi(at, '/bookings?detail=1&limit=200')).json.bookings.find((x) => x.refNo === ref));
    const said = await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: at.slug, body: `โทร ${NUMBER}` } }); assert.equal(said.status, 201, said.text);
    assert.equal(LEFT.test(said.json.message.body), said.json.open);
    return [mine.includes(phone), GUEST.test(theirs), said.json.open];
  };
  const ALL = [true, true, true], NONE = [false, false, false];
  const mailsOf = async (ref, event) => (await w.owner`select event_type, payload from sys.outbox where payload->>'ref' = ${ref} and event_type = ${event} order by id desc`).map((m) => { const r = render(m.eventType, m.payload, { siteUrl: 'http://x', partnerUrl: 'http://y/', shopUrl: 'http://y/' }); return r.text + r.html; });
  const pair = async (tag) => {   // two shops with a number each, a confirmed booking at the first, which then has no bike
    const [a, b] = [await w.newShop({ units: 3 }), await w.newShop({ units: 3 })];
    await w.owner`update shop.shops set phone = '0811111111' where id = ${a.id}`; await w.owner`update shop.shops set phone = '0822222222' where id = ${b.id}`;
    const who = await w.newUser(tag), { refNo: ref } = await w.hold(a, who); assert.equal((await w.pay(ref, who)).status, 200);
    return { a, b, who, ref };
  };
  const cannot = (a, ref) => w.shopApi(a, `/bookings/${ref}/cannot-supply`, { method: 'POST', body: { reason: 'รถเสียก่อนวันรับ' } });

  it('a shop with no bike: both still reach each other while the traveller chooses, and not once it is cancelled, by them or by the clock', async () => {
    const { a, who, ref } = await pair('cant'), r = await cannot(a, ref);
    assert.equal(r.status, 200, r.text); assert.match(r.text, GUEST);            // they have to talk about it
    const b = (await w.api(`/bookings/${ref}`, { token: who.token })).json.booking;
    assert.deepEqual([b.shopPhone, b.shopContact.email, b.cannotSupplyReason, typeof b.cancelNow.refund, 'feePayment' in b], ['0811111111', `${a.slug}@example.com`, 'รถเสียก่อนวันรับ', 'number', true]);
    assert.deepEqual(await reach(a, who, ref, '0811111111'), ALL);
    const [told] = await mailsOf(ref, 'email.booking_overbooked'); assert.match(told, /0811111111/);
    assert.equal((await w.api(`/bookings/${ref}/cancel`, { token: who.token, method: 'POST', body: { expected: { refund: b.cancelNow.refund, fee: b.cancelNow.fee } } })).status, 200);
    assert.deepEqual(await reach(a, who, ref, '0811111111'), NONE);
    const x = (await w.api(`/bookings/${ref}`, { token: who.token })).json.booking; assert.equal('feeRefund' in x || 'feePayment' in x, true);
    for (const e of ['email.booking_cancelled', 'email.shop_booking_cancelled']) for (const m of await mailsOf(ref, e)) assert.doesNotMatch(m, e.includes('shop_') ? GUEST : /0811111111/, e);
    /* nobody chose by the pick-up time */
    const late = await pair('clock'); await cannot(late.a, late.ref);
    await w.owner`update booking.bookings set pick_at = now() - interval '1 minute' where ref_no = ${late.ref}`;
    await cancelUnanswered(w.worker, { log: { error: () => {} } });
    assert.deepEqual(await reach(late.a, late.who, late.ref, '0811111111'), NONE);
    const [gone] = await mailsOf(late.ref, 'email.booking_cancelled'); assert.ok(gone); assert.doesNotMatch(gone, /0811111111/);
  });

  for (const by of ['the traveller', 'the team']) it(`C-0661 S-0221 · moved by ${by}: the first shop and the traveller lose each other, the new shop and they have each other at once`, async () => {
    const { a, b, who, ref } = await pair('move'); await cannot(a, ref);
    await reach(a, who, ref, '0811111111');                                      // a number sent while it was open
    const lines = [{ model: b.model, plan: 'flex', qty: 1 }];
    const r = by === 'the team' ? await w.adm(`/bookings/${ref}/move`, { method: 'POST', body: { shop: b.slug, lines, agreed: true, reason: CHANGED } })
      : await w.api(`/bookings/${ref}/move`, { token: who.token, method: 'POST', body: { shop: b.slug, lines } });
    assert.equal(r.status, 201, r.text);
    const now = r.json.booking.refNo; assert.notEqual(now, ref);
    if (by === 'the traveller') assert.equal(r.json.booking.shopPhone, '0822222222');
    assert.deepEqual([await reach(a, who, ref, '0811111111'), await reach(b, who, now, '0822222222')], [NONE, ALL]);
    const old = (await w.shopApi(a, '/threads?messages=1')).text; assert.doesNotMatch(old, LEFT);   // nor in what was sent before
    assert.doesNotMatch((await w.api(`/bookings/${ref}`, { token: who.token })).text, /0822222222/);
    const [yes] = await mailsOf(now, 'email.booking_confirmed'); assert.match(yes, /0822222222/); assert.doesNotMatch(yes, /0811111111/);
    const first = await mailsOf(ref, 'email.shop_booking_cancelled'), next = await mailsOf(now, 'email.shop_booking_new');
    assert.ok(first.length && next.length); for (const m of first) assert.doesNotMatch(m, GUEST); for (const m of next) assert.match(m, GUEST);
  });

  it('C-0769 · a no-show closes it, in the answer to the shop too; taken back by the team, both sides and the chat are open again', async () => {
    const { a, who, ref } = await pair('undo');
    await w.owner`update booking.bookings set pick_at = now() - interval '3 hours', return_at = now() + interval '21 hours' where ref_no = ${ref}`;
    await reach(a, who, ref, '0811111111');
    const gone = await w.shopApi(a, `/bookings/${ref}/no-show`, { method: 'POST', body: {} }); assert.equal(gone.status, 200, gone.text); assert.doesNotMatch(gone.text, GUEST);
    assert.deepEqual(await reach(a, who, ref, '0811111111'), NONE);
    assert.doesNotMatch(JSON.stringify((await w.api('/me/threads?messages=1', { token: who.token })).json), LEFT);
    for (const [e, re] of [['email.booking_no_show', /0811111111/], ['email.shop_booking_no_show', GUEST]]) { const all = await mailsOf(ref, e); assert.ok(all.length, e); for (const m of all) { assert.doesNotMatch(m, re, e); assert.doesNotMatch(m, /undefined|: null/); } }
    const back = await w.adm(`/bookings/${ref}/undo-no-show`, { method: 'POST', body: { reason: CHANGED } }); assert.equal(back.status, 200, back.text);
    assert.deepEqual(await reach(a, who, ref, '0811111111'), ALL);
    const bodies = (await w.api('/me/threads?messages=1', { token: who.token })).json.threads[0].messages.map((m) => LEFT.test(m.body));
    assert.deepEqual(bodies, [true, false, true]);                               // the one sent while it was closed stays hidden
    for (const [e, re] of [['email.booking_restored', /0811111111/], ['email.shop_booking_restored', GUEST]]) { const all = await mailsOf(ref, e); assert.ok(all.length, e); for (const m of all) assert.match(m, re, e); }
  });

  it('C-0772 to C-0775 · a trip alone shows them when booked and not once cancelled; with a bike, when the bike is confirmed', async () => {
    const who = await w.newUser('t1'), b = await w.bookTrip(trip, who), ref = b.json.booking.ref, get = async () => (await w.api(`/tour-bookings/${ref}`, { token: who.token })).text;
    assert.match(await get(), REACH);
    const [mail] = await w.owner`select payload from sys.outbox where event_type = 'email.tour_booked' and payload->>'ref' = ${ref}`;
    assert.match(render('email.tour_booked', mail.payload, { siteUrl: 'http://x' }).text, /@cmbike[\s\S]*WhatsApp/);
    const r = await w.api(`/tour-bookings/${ref}/cancel`, { token: who.token, method: 'POST', body: {} }); assert.equal(r.status, 200, r.text);
    assert.doesNotMatch(await get(), REACH);
    for (const m of await w.owner`select event_type, payload from sys.outbox where payload->>'ref' = ${ref} and event_type like '%tour_cancelled'`) assert.doesNotMatch(render(m.eventType, m.payload, { siteUrl: 'http://x', shopUrl: 'http://y/' }).text, /0899999999|cmbike|0898765432|null|undefined/);
    const pack = await w.newUser('t2'), held = await w.hold(shop, pack, { package: { id: trip.packageId, departureId: trip.departureId, day: w.want(shop, pack).from, adults: 1 } });
    const mine = async () => (await w.api('/tour-bookings', { token: pack.token })).text + (await w.api(`/bookings/${held.refNo}`, { token: pack.token })).text;
    assert.doesNotMatch(await mine(), REACH);
    await w.pay(held.refNo, pack); assert.match(await mine(), REACH);
  });
});
