/* The chat between a traveller and a shop: both sides' routes. What each may read is decided in lib/chat.js.
     GET  /me/threads            the traveller's conversations (?messages=1: with every message) · open: may read the shop's contacts and pictures · sendOpen: the shop may read theirs
     GET  /me/threads/:id        one, and it is read · POST /me/threads/:id/read
     POST /me/threads            { shop, booking?, body } → { threadId, message, autoReply, open }
     POST /me/threads/images     multipart shop, file → the same · GET /me/threads/images/:message
     the shop writes first, from a booking: GET /partner/bookings/:ref/thread · POST /partner/bookings/:ref/messages { body }
     the shop's: GET /partner/threads, /threads/:id · POST /threads/:id/read, /messages { body }, /images · GET /threads/images/:message
   Idempotency-Key: the page sends the same key when it sends a message again, so it is kept once. */
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { chatsOf, contactsOf, mustBeOpen, newImageKey, openFor, saidTo, saveMessage, sentBefore, shownMessage } from '../lib/chat.js';
import { contactDays, contactOpen, contactShown } from '../lib/contact.js';
import { fail } from '../lib/errors.js';
import { body, parse, ref, slug, uuid } from '../lib/http.js';
import { cleanPhoto, MAX_UPLOAD } from '../lib/images.js';
import { notifyReply } from '../lib/notify.js';
import { keyOf } from '../lib/request-key.js';
import { clip, myChatName, teamBell } from '../lib/shop-bell.js';
import { hideContacts } from '../lib/shop-text.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { plansOpen } from '../lib/switches.js';
import { bookHeaders } from './partner-business.js';
import { autoAnswer, AUTO_ACK } from '../../src/data/auto-reply.js';
import { translate } from '../../src/i18n/with-dicts.js';

const BodyIn = z.string().trim().min(1).max(4000);
const PICTURE = { th: 'ส่งรูป', en: 'Sent a picture' };
const limit = bodyLimit({ maxSize: MAX_UPLOAD + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) });
const photoOf = async (form) => {
  if (!form.file || typeof form.file === 'string') fail(422, 'no_file');
  return cleanPhoto(Buffer.from(await form.file.arrayBuffer()), { min: 40 }).catch((e) => fail(422, e.code || 'not_an_image'));
};
const badForm = () => fail(400, 'bad_form');
/** the conversations with their messages (or only the last one, as the list shows it) */
const withChats = async (tx, threads, side, all) => {
  const chats = await chatsOf(tx, threads, side, { last: !all });
  return threads.map(({ shopId, customerId, ...t }) => {
    const { open, sendOpen, messages } = chats.get(t.id), last = messages.at(-1);
    return { ...t, open, sendOpen, lastMessage: last ? last.body || PICTURE.th : null, ...(all && { messages }) };
  });
};
const sendImage = async (c, tx, storage, id, side, mine) => {
  const [m] = await tx`select m.image_key, m.sender_type, t.shop_id, t.customer_id from msg.messages m join msg.threads t on t.id = m.thread_id
                       where m.id = ${parse(z.string().regex(/^\d{1,18}$/), id)} and ${mine}`;
  if (!m?.imageKey || !PRIVATE_KEY.test(m.imageKey) || !storage || !openFor(side, await contactsOf(tx, m.shopId, m.customerId), m.senderType)) fail(404, 'not_found');
  const bytes = await storage.get(m.imageKey);
  if (!bytes) fail(404, 'file_missing');
  return c.body(bytes, 200, bookHeaders('image/jpeg', bytes.length, m.imageKey));
};
/** the file is kept before the row names it, and goes again when the row is not made */
const keepImage = async (storage, shopId, img, save) => {
  const key = newImageKey(shopId);
  await storage.put(key, img.bytes);
  let used = false;
  try { const r = await save(key); used = r.used; return r.answer; } finally { if (!used) await storage.remove(key).catch(() => {}); }
};

/* ตอบอัตโนมัติ (the shop turned it on): an answer from the shop's own facts, in the language the traveller wrote in
   (Chinese gets the English), sent as the shop's 'auto_reply' and returned to the page that sent the message, so the
   traveller sees it at once (it is not counted unread). Anything else gets "a person answers soon", at most once in
   ACK_HOURS a conversation. The shop still has the traveller's message unread and answers on top. */
const ACK_HOURS = 6;
const answerFor = async (tx, shopId, threadId, text, can) => {
  const [f] = await tx`select deposit_per_bike, cancel_notice_hours, st_y(s.location::geometry) as lat, st_x(s.location::geometry) as lng, to_char(open_time, 'HH24:MI') as open, to_char(close_time, 'HH24:MI') as close,
                              array(select fa.code from shop.shop_facilities sf join catalog.facilities fa on fa.id = sf.facility_id
                                    where sf.shop_id = s.id and sf.archived_at is null) as facilities,
                              (select coalesce(json_agg(json_build_object('code', a.code, 'price', a.price::float / 100, 'per', case when a.charge_per = 'day' then 'day' else 'once' end)), '[]'::json)
                                 from shop.addons a where a.shop_id = s.id and a.is_active and a.archived_at is null) as addons
                       from shop.shops s where s.id = ${shopId}`;
  const [{ rules }] = await tx`select shop.rules_json(${shopId}) as rules`;   /* กฎของร้าน (0064, 0065): the defaults when the shop set none */
  const replies = await tx`select body, keywords from msg.quick_replies where shop_id = ${shopId} and is_auto_reply and archived_at is null order by sort_order, created_at`;   /* ready answers that send themselves (0065) */
  const lang = /[\u0E00-\u0E7F]/.test(text) ? 'th' : 'en', T = (th, vars) => translate(lang, th, vars);
  const money = (n) => `฿${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (!f) return null;
  let reply = autoAnswer({ facilities: f.facilities, deposit: Number(f.depositPerBike) / 100, open: f.open, close: f.close, cancelHours: f.cancelNoticeHours, manyPlans: plansOpen().length > 1, addons: f.addons, rules, replies, at: f.lat != null ? [f.lat, f.lng] : null }, text, T, money);
  const ack = !reply;
  if (ack) {
    const [recent] = await tx`select 1 from msg.messages where thread_id = ${threadId} and sender_type = 'auto_reply' and created_at > now() - make_interval(hours => ${ACK_HOURS})`;
    if (recent) return null;
    reply = T(AUTO_ACK);
  }
  const a = await saveMessage(tx, { shopId, threadId, type: 'auto_reply', text: reply, can, ack });   // a ready answer may hold the shop's number: hidden like any message
  await tx`update msg.threads set last_message_at = now() where id = ${threadId}`;
  return a;
};

/** the one conversation of a shop and a traveller, whoever began it and from which page: the latest there is, or a new one → { id, isNew }.
    One at a time for the two, so that both writing first at the same moment make one. `about`: the booking a new one is from, or null */
const conversation = async (tx, shopId, customerId, about = null) => {
  await tx`select pg_advisory_xact_lock(hashtextextended('conversation:' || ${shopId} || ${customerId}, 0))`;
  const [old] = await tx`select id from msg.threads where shop_id = ${shopId} and customer_id = ${customerId} and archived_at is null order by last_message_at desc nulls last, id desc limit 1`;
  if (old) return { id: old.id, isNew: false };
  const [made] = await tx`insert into msg.threads (shop_id, customer_id, booking_id) values (${shopId}, ${customerId}, ${about})
                          on conflict (shop_id, customer_id, booking_id) do update set archived_at = null, status = 'open' returning id`;
  return { id: made.id, isNew: true };
};
/** which of these travellers closed their account: nobody reads what is written to them (0111) */
const closedOf = async (tx, ids) => new Set((await tx`select id from app.closed_customers(${ids}::uuid[]) id`).map((x) => x.id));

/* ---------- the traveller ---------- */
export function guestChat(r, { as, storage }) {
  const MINE = (tx, c) => tx`t.customer_id = ${c.get('userId')}`;
  r.get('/me/threads', (c) => as(c, async (tx) => {
    const threads = await tx`
      select t.id, t.shop_id, t.customer_id, t.status, t.last_message_at, t.guest_unread_count as unread, s.slug as shop_slug, s.name_th as shop_name, b.ref_no as booking_ref
      from msg.threads t join shop.shops s on s.id = t.shop_id left join booking.bookings b on b.id = t.booking_id
      where ${MINE(tx, c)} and t.archived_at is null order by t.last_message_at desc nulls last`;
    return c.json({ threads: await withChats(tx, threads, 'guest', c.req.query('messages') === '1') });   // every message too, without marking anything read
  }));
  r.post('/me/threads/:id/read', (c) => as(c, async (tx) => {
    const [t] = await tx`update msg.threads set guest_unread_count = 0 where id = ${parse(uuid, c.req.param('id'))} and customer_id = ${c.get('userId')} returning id`;
    return t ? c.json({ ok: true }) : fail(404, 'unknown_thread');
  }));
  r.get('/me/threads/images/:message', (c) => as(c, (tx) => sendImage(c, tx, storage, c.req.param('message'), 'guest', MINE(tx, c))));
  r.get('/me/threads/:id', (c) => as(c, async (tx) => {
    const [t] = await tx`update msg.threads set guest_unread_count = 0 where id = ${parse(uuid, c.req.param('id'))} and customer_id = ${c.get('userId')} returning id, shop_id, customer_id`;
    if (!t) fail(404, 'unknown_thread');
    const { open, sendOpen, messages } = (await chatsOf(tx, [t], 'guest')).get(t.id);
    return c.json({ open, sendOpen, messages });
  }));

  /* write to a shop: the two have one conversation, made on the first message (`conversation` above). A shop that is closing (0059)
     still talks with the travellers it has bookings with, from its page as from the booking (bug ลค-15) */
  const shopOf = async (tx, s) => (await tx`select * from msg.shop_to_write(${s})`)[0] || fail(404, 'unknown_shop');
  const write = async (c, tx, { shop, booking, text = '', imageKey = null }) => {
    const uid = c.get('userId'), key = keyOf(c), s = await shopOf(tx, shop);
    const before = await sentBefore(tx, uid, key), can = await contactsOf(tx, s.id, uid), said = saidTo('guest', can);
    if (before) return { answer: { threadId: before.threadId, message: shownMessage(before, { open: can.pair }), autoReply: null, ...said }, used: false };
    if (imageKey) mustBeOpen(said.sendOpen);
    /* each message rings the shop's team: a traveller sends at most 20 in 10 minutes and 200 a day (QA L30) */
    const [sent] = await tx`select count(*) filter (where created_at > now() - interval '10 minutes')::int as recent, count(*)::int as today
                            from msg.messages where sender_user_id = ${uid} and sender_type = 'guest' and created_at > now() - interval '1 day'`;
    if (sent.recent >= 20 || sent.today >= 200) fail(429, 'too_many_messages');
    let bookingId = null;
    if (booking) {
      [{ id: bookingId } = {}] = await tx`select coalesce(rental_id, id) as id from booking.bookings where ref_no = ${booking} and customer_id = ${uid} and shop_id = ${s.id}`;
      if (!bookingId) fail(404, 'unknown_booking');
    }
    const t = await conversation(tx, s.id, uid, bookingId);
    await tx`update msg.threads set last_message_at = now(), shop_unread_count = shop_unread_count + 1, status = 'open' where id = ${t.id}`;
    const message = await saveMessage(tx, { shopId: s.id, threadId: t.id, type: 'guest', userId: uid, text, imageKey, key, can });
    /* no contact in the bell or its email, paid or not: those stay when the booking is cancelled. Hidden before it is cut short */
    await teamBell(tx, s.id, 'message', `ข้อความจาก ${hideContacts(await myChatName(tx, s.id), 'guest')}`, imageKey ? PICTURE.th : clip(hideContacts(text, 'guest')), `/partner/#/inbox?t=${t.id}`, { event: 'message' });   // one row per conversation until read
    const autoReply = s.autoReplyEnabled && text ? await answerFor(tx, s.id, t.id, text, can) : null;
    return { answer: { threadId: t.id, message, autoReply, ...said }, used: true };
  };
  r.post('/me/threads', async (c) => {
    const input = parse(z.object({ shop: slug, booking: ref.optional(), body: BodyIn }), await body(c));
    return as(c, async (tx) => c.json((await write(c, tx, { shop: input.shop, booking: input.booking, text: input.body })).answer, 201));
  });
  r.post('/me/threads/images', limit, async (c) => {
    if (!storage) fail(503, 'no_storage');
    const form = await c.req.parseBody().catch(badForm), shop = parse(slug, form.shop);
    /* before the picture is read at all */
    const id = await as(c, async (tx) => { const s = await shopOf(tx, shop); mustBeOpen((await contactsOf(tx, s.id, c.get('userId'))).shop); return s.id; });
    return c.json(await keepImage(storage, id, await photoOf(form), (imageKey) => as(c, (tx) => write(c, tx, { shop, imageKey }))), 201);
  });
}

/* ---------- the shop ---------- */
export function shopChat(r, { asShop, storage }) {
  r.get('/threads', (c) => asShop(c, async (tx) => {
    const threads = await tx`
      select t.id, t.shop_id, t.customer_id, t.customer_id as customer, t.status, t.last_message_at, t.shop_unread_count as unread, b.ref_no as booking_ref
      from msg.threads t left join booking.bookings b on b.id = t.booking_id
      where t.shop_id = ${c.get('shopId')} and t.archived_at is null order by t.last_message_at desc nulls last`;
    /* the first name alone until a booking is confirmed and again once its contacts are over (msg.chat_name), and never a number typed as the name then */
    const ids = threads.map((t) => t.customerId), names = new Map((await tx`select * from app.shop_customers(${ids}::uuid[])`).map((u) => [u.id, u])), closed = await closedOf(tx, ids);
    return c.json({ threads: (await withChats(tx, threads, 'shop', c.req.query('messages') === '1')).map(({ customer: id, ...t }) => {
      const u = names.get(id), name = u?.displayName ?? null;
      return { ...t, customerId: id, customer: t.open ? name : hideContacts(name, 'guest'), country: u?.countryCode ?? null, closed: closed.has(id) };
    }) });
  }));
  r.post('/threads/:id/read', (c) => asShop(c, async (tx) => {
    const [t] = await tx`update msg.threads set shop_unread_count = 0 where id = ${parse(uuid, c.req.param('id'))} and shop_id = ${c.get('shopId')} returning id`;
    return t ? c.json({ ok: true }) : fail(404, 'unknown_thread');
  }));
  r.get('/threads/images/:message', (c) => asShop(c, (tx) => sendImage(c, tx, storage, c.req.param('message'), 'shop', tx`t.shop_id = ${c.get('shopId')}`)));
  r.get('/threads/:id', (c) => asShop(c, async (tx) => {
    const [t] = await tx`update msg.threads set shop_unread_count = 0 where id = ${parse(uuid, c.req.param('id'))} and shop_id = ${c.get('shopId')} returning id, shop_id, customer_id`;
    if (!t) fail(404, 'unknown_thread');
    const { open, sendOpen, messages } = (await chatsOf(tx, [t], 'shop')).get(t.id);
    return c.json({ open, sendOpen, messages });
  }));

  const threadOf = async (tx, c) => {
    const [t] = await tx`select id, customer_id from msg.threads where id = ${parse(uuid, c.req.param('id'))} and shop_id = ${c.get('shopId')}`;
    return t || fail(404, 'unknown_thread');
  };
  const reply = async (c, tx, { text = '', imageKey = null }, t = null) => {
    const sid = c.get('shopId'), uid = c.get('userId'), key = keyOf(c); t ??= await threadOf(tx, c);
    const before = await sentBefore(tx, uid, key), can = await contactsOf(tx, sid, t.customerId), said = saidTo('shop', can);
    if (before) return { answer: { message: shownMessage(before, { open: can.pair }), ...said }, used: false };
    if ((await closedOf(tx, [t.customerId])).size) fail(409, 'customer_gone');
    if (imageKey) mustBeOpen(said.sendOpen);
    await tx`update msg.threads set last_message_at = now(), guest_unread_count = guest_unread_count + 1, status = 'open' where id = ${t.id}`;
    const message = await saveMessage(tx, { shopId: sid, threadId: t.id, type: 'shop', userId: uid, text, imageKey, key, can });
    const [s] = await tx`select name_th, name_en from shop.shops where id = ${sid}`;
    await notifyReply(tx, t.id, s, imageKey ? PICTURE : hideContacts(text, 'shop'), { first: t.isNew });
    return { answer: { message, ...said }, used: true };
  };
  r.post('/threads/:id/messages', async (c) => {
    const input = parse(z.object({ body: BodyIn }), await body(c));
    return asShop(c, async (tx) => c.json((await reply(c, tx, { text: input.body })).answer, 201));
  });
  /* the shop writes first: only from a booking of its own whose traveller it may still reach (lib/contact.js), and into the conversation
     the two already have, if any. A rental that went past its free days (0100) is its first booking. A booking still waiting for its payment is not even found (RLS) */
  const fromBooking = async (tx, c) => {
    const [b] = await tx`select r.id, r.customer_id, r.status, r.unconfirmed, r.returned_at, r.return_at from booking.bookings b join booking.bookings r on r.id = coalesce(b.rental_id, b.id)
                         where b.ref_no = ${parse(ref, c.req.param('ref'))} and b.shop_id = ${c.get('shopId')} and r.shop_id = b.shop_id and not b.unconfirmed`;
    if (!b) fail(404, 'unknown_booking');
    const [t] = await tx`select id from msg.threads where shop_id = ${c.get('shopId')} and customer_id = ${b.customerId} and archived_at is null order by last_message_at desc nulls last, id desc limit 1`;
    const closed = (await closedOf(tx, [b.customerId])).size > 0;
    return { ...b, thread: t?.id ?? null, closed, canWrite: !closed && contactShown(b) && (b.status !== 'returned' || contactOpen(b.returnedAt || b.returnAt)) };
  };
  r.get('/bookings/:ref/thread', (c) => asShop(c, async (tx) => {
    const b = await fromBooking(tx, c), can = await contactsOf(tx, c.get('shopId'), b.customerId), said = saidTo('shop', can);
    const [u] = await tx`select display_name from app.shop_customers(${[b.customerId]}::uuid[])`;
    return c.json({ threadId: b.thread, canWrite: b.canWrite, closed: b.closed, customer: said.open ? u?.displayName ?? null : hideContacts(u?.displayName ?? null, 'guest'), ...said });
  }));
  r.post('/bookings/:ref/messages', async (c) => {
    const input = parse(z.object({ body: BodyIn }), await body(c));
    return asShop(c, async (tx) => {
      const b = await fromBooking(tx, c);
      if (b.closed) fail(409, 'customer_gone');
      if (!b.canWrite) fail(409, 'chat_not_open', { days: contactDays() });
      const t = { ...await conversation(tx, c.get('shopId'), b.customerId, b.id), customerId: b.customerId };
      return c.json({ threadId: t.id, ...(await reply(c, tx, { text: input.body }, t)).answer }, 201);
    });
  });
  r.post('/threads/:id/images', limit, async (c) => {
    if (!storage) fail(503, 'no_storage');
    const form = await c.req.parseBody().catch(badForm);
    await asShop(c, async (tx) => mustBeOpen((await contactsOf(tx, c.get('shopId'), (await threadOf(tx, c)).customerId)).pair));
    return c.json(await keepImage(storage, c.get('shopId'), await photoOf(form), (imageKey) => asShop(c, (tx) => reply(c, tx, { imageKey }))), 201);
  });
}
