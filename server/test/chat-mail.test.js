/* The email that a shop wrote in the chat and the traveller has not read it (0118, server/lib/chat-mail.js): one, ten minutes after the
   first message nobody read, and none again until the chat has been read. Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mailUnread } from '../lib/chat-mail.js';
import { render } from '../messages.js';
import { SKIP, world } from './hold-world.js';

describe('อีเมลถึงลูกค้าเมื่อร้านทักแชต', { skip: SKIP }, () => {
  let w, shop;
  before(async () => { w = await world(); shop = await w.newShop(); });
  after(() => w?.close());
  const ask = async (who, body = 'สวัสดีค่ะ') => (await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body } })).json.threadId;
  const reply = async (id, body) => { const r = await w.api(`/partner/threads/${id}/messages`, { token: w.boss.token, shop: shop.id, method: 'POST', body: { body } }); assert.equal(r.status, 201, r.text); };
  const mails = (id) => w.owner`select payload, aggregate_type from sys.outbox where event_type = 'email.chat_unread' and aggregate_id = ${id} order by id`;
  const later = (id, minutes) => w.owner`update msg.threads set guest_mail_due = guest_mail_due - make_interval(mins => ${minutes}) where id = ${id}`;
  const pass = () => mailUnread(w.worker, { batch: 500 });
  /** a chat with one answer in it that nobody read for `minutes` */
  const waiting = async (tag, minutes = 10, body = 'มีรถว่างค่ะ', opts) => { const who = await w.newUser(tag, opts), id = await ask(who); await reply(id, body); await later(id, minutes); return { who, id }; };
  const read = (who, id) => w.api(`/me/threads/${id}`, { token: who.token });

  it('waits ten minutes from the first message not read, then goes once', async () => {
    const { who, id } = await waiting('once', 0);
    const [{ left }] = await w.owner`select extract(epoch from guest_mail_due - now())::int as left from msg.threads where id = ${id}`;
    assert.ok(left > 590 && left <= 600, `${left}`);
    await later(id, 9); await pass(); assert.equal((await mails(id)).length, 0);
    await reply(id, 'รับรถกี่โมงดีคะ');   // another in the meantime does not start the ten minutes again
    await later(id, 1); await pass();
    const [m, ...more] = await mails(id);
    assert.equal(more.length, 0); assert.equal(m.payload.to, who.email); assert.equal(m.payload.count, 2);
    await reply(id, 'ยังอยู่ไหมคะ'); await pass(); await pass();
    assert.equal((await mails(id)).length, 1, 'none again while the chat has not been read');
    assert.equal((await w.owner`select guest_mail_due from msg.threads where id = ${id}`)[0].guestMailDue, null);
  });

  it('does not go when it was read in time; a message after reading starts anew', async () => {
    const { who, id } = await waiting('read', 5);
    await read(who, id); await later(id, 60); await pass(); assert.equal((await mails(id)).length, 0);
    await reply(id, 'ข้อความใหม่'); await later(id, 10); await pass(); assert.equal((await mails(id)).length, 1);
    await w.api(`/me/threads/${id}/read`, { token: who.token, method: 'POST' });
    await reply(id, 'อีกข้อความ'); await later(id, 10); await pass(); assert.equal((await mails(id)).length, 2);
    assert.deepEqual((await mails(id))[1].payload.messages, [{ text: 'อีกข้อความ' }]);
  });

  it('is only for what a person at the shop sent, not the automatic answers', async () => {
    await w.owner`update shop.shops set auto_reply_enabled = true where id = ${shop.id}`;
    const who = await w.newUser('auto'), id = await ask(who, 'ร้านเปิดกี่โมงคะ');
    await w.owner`update shop.shops set auto_reply_enabled = false where id = ${shop.id}`;
    assert.ok((await w.owner`select 1 from msg.messages where thread_id = ${id} and sender_type = 'auto_reply'`).length);
    assert.equal((await w.owner`select guest_mail_due from msg.threads where id = ${id}`)[0].guestMailDue, null);
    await reply(id, 'พิมพ์เองค่ะ'); await later(id, 10); await pass();
    assert.deepEqual((await mails(id))[0].payload.messages, [{ text: 'พิมพ์เองค่ะ' }]);
  });

  it('carries no contact, before paying or after, and says a picture as a picture', async () => {
    const who = await w.newUser('paid'); assert.equal((await w.pay((await w.hold(shop, who)).refNo, who)).status, 200);
    const id = await ask(who);
    await reply(id, 'โทร 0812345678 หรือ LINE: somchai99'); await reply(id, 'ดูที่ https://example.com/x และ a@example.com');
    await w.owner`insert into msg.messages (shop_id, thread_id, sender_type, sender_user_id, body, contact_open, image_key) values (${shop.id}, ${id}, 'shop', ${w.boss.id}, '', true, ${`private/chat/${shop.id}/${crypto.randomUUID()}.jpg`})`;
    await w.owner`update msg.threads set guest_unread_count = guest_unread_count + 1 where id = ${id}`;
    await later(id, 10); await pass();
    const early = await waiting('early', 10, 'โทร 0812345678'), all = [(await mails(id))[0], (await mails(early.id))[0] ?? (await pass(), (await mails(early.id))[0])];
    for (const m of all) for (const lang of ['th', 'en']) {
      const r = render('email.chat_unread', { ...m.payload, lang }, { siteUrl: 'https://example.test' });
      assert.doesNotMatch(JSON.stringify(m.payload.messages) + r.text.replaceAll('https://example.test', '') + r.html.replaceAll('https://example.test', ''), /0812345678|somchai99|example\.com\/x|a@example/);
      assert.ok(r.text.includes(`https://example.test/#/messages/${shop.slug}`));
      if (lang === 'en') assert.doesNotMatch(r.text.replace(m.payload.shop, ''), /ซ่อน|ช่องทางติดต่อ|ส่งรูป/);
    }
    assert.ok((await w.owner`select 1 from msg.messages where thread_id = ${id} and body like '%0812345678%'`).length, 'in the chat itself it is open');
    assert.deepEqual(all[0].payload.messages.at(-1), { picture: true });
  });

  it('is in the traveller’s language, with the shop’s name in it', async () => {
    const { id } = await waiting('en', 10, 'Yes, it is free', { language: 'en' }); await pass();
    const [m] = await mails(id), r = render('email.chat_unread', m.payload, { siteUrl: 'https://example.test' });
    assert.equal(m.payload.lang, 'en'); assert.match(r.subject, new RegExp(`message from ${shop.slug}`)); assert.match(r.text, /Yes, it is free/); assert.match(r.html, /#\/account\/emails/);
  });

  it('never goes to an account that is closed or blocked, has no email or turned these off', async () => {
    const cases = { closed: (u) => w.owner`update core.users set archived_at = now() where id = ${u.id}`,
      blocked: (u) => w.owner`insert into core.customer_blocks (user_id, reason, blocked_by) values (${u.id}, 'ทดสอบ', ${w.boss.id})`,
      nomail: (u) => w.owner`update core.users set email = null where id = ${u.id}`, stand: (u) => w.owner`update core.users set email = ${`x-${u.id}@social.invalid`} where id = ${u.id}`,
      off: async (u) => assert.equal((await w.api('/me/profile', { token: u.token, method: 'PATCH', body: { emailMessages: false } })).json.profile.emailMessages, false) };
    for (const [name, change] of Object.entries(cases)) { const { who, id } = await waiting(name); await change(who); await pass(); assert.equal((await mails(id)).length, 0, name); }
    const lifted = await waiting('lifted'); await cases.blocked(lifted.who); await w.owner`update core.customer_blocks set lifted_at = now(), lift_reason = 'ทดสอบ' where user_id = ${lifted.who.id}`;
    await pass(); assert.equal((await mails(lifted.id)).length, 1);
  });

  it('goes once with many servers at it, and not at all when the one at it stops half way', async () => {
    const many = []; for (let i = 0; i < 5; i++) many.push((await waiting('many')).id);
    await assert.rejects(w.worker.begin(async (tx) => { await mailUnread(tx, { batch: 500 }); throw new Error('stopped'); }), /stopped/);
    for (const id of many) assert.equal((await mails(id)).length, 0);
    await Promise.all(Array.from({ length: 6 }, pass));
    for (const id of many) assert.equal((await mails(id)).length, 1);
  });

  it('says nothing about messages from before it was there', async () => {
    const who = await w.newUser('old'), id = await ask(who);
    await reply(id, 'ข้อความเก่า'); await w.owner`update msg.threads set guest_mail_due = null where id = ${id}`;   // unread, as a chat was then
    await pass(); assert.equal((await mails(id)).length, 0);
    await w.owner`update msg.messages set created_at = now() - interval '3 days' where thread_id = ${id}`;
    await reply(id, 'ข้อความใหม่'); await later(id, 10); await pass();
    assert.deepEqual((await mails(id)).map((m) => m.payload.messages), [[{ text: 'ข้อความใหม่' }]]);
  });
});
