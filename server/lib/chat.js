/* Contacts in the chat between a traveller and a shop (KickRent spec 3.6, 3.13; contact-mask.js finds them). Two states:
     closed  the traveller has no confirmed booking with the shop: phone, LINE, email and links are hidden, and no pictures
     open    at least one confirmed, picked up or returned (or a trip): only links are hidden, but not Google Maps
   The shop reads the traveller's only until booking.contact_days after the bike came back, like the booking's page
   (lib/contact.js, 0108); the traveller reads the shop's with no end. So there are two answers, contactsOf:
     pair  the traveller may read the shop's        shop  the shop may read the traveller's (never without pair)
   and each side is told open (what it may read of the other) and sendOpen (whether the other may read what it sends).
   A message is hidden as the state is for the one who receives it when it is sent, before it is stored, so what was hidden stays hidden after paying,
   and the original goes where only the team can read it (msg.message_originals). One sent while open is hidden again when
   it is read, once the last booking is cancelled or not picked up. The bell and its email never carry a contact at all.
   A message from before 0096 (contact_open null) is shown as it was typed.
   What stands in for a contact is kept in Thai; the pages say it in the reader's language (src/chat-room.js). */
import { randomUUID } from 'node:crypto';
import { replyFacts } from '../../src/data/rules.js';
import { isCourtesy } from '../../src/data/courtesy.js';
import { HIDDEN_CONTACT, HIDDEN_IMAGE, HIDDEN_LINK } from '../../src/data/chat-words.js';
import { KINDS, maskContacts } from './contact-mask.js';
import { fail } from './errors.js';

const MAX = 4000;
const words = { contact: HIDDEN_CONTACT, link: HIDDEN_LINK };
const senderOf = (type) => (type === 'guest' ? 'guest' : 'shop');

/** text as the other side may read it → { text, kinds: what was hidden, 'map' for a real Google Maps link (0097) }. own: the map link the site itself makes from the shop's place, which
    a shop may send at any time (its address is public) */
export function hideInChat(text, { open, sender, own = null }) {
  const mask = (t) => { const r = maskContacts(t, { mode: open ? 'after' : 'before', words, sender }); return [r.text, r.found.map((x) => (x.maps ? 'map' : x.kind))]; };
  const parts = !open && own && sender === 'shop' ? splitOwn(text, own) : [text];
  const done = parts.map((p, i) => (i % 2 ? [p, []] : mask(p)));
  const out = done.map(([t]) => t).join(''), found = new Set(done.flatMap(([, k]) => k));
  return { text: out.length > MAX ? `${out.slice(0, MAX - 1)}…` : out, kinds: [...KINDS, 'map'].filter((k) => found.has(k)) };
}
/* [before, link, between, link, after]: only the link by itself, never one glued to something longer */
function splitOwn(text, own) {
  const parts = [];
  let from = 0;
  for (let at = text.indexOf(own); at > -1; at = text.indexOf(own, at + own.length)) {
    const end = at + own.length;
    if (!/(^|[\s(:\u0e00-\u0e7f])$/.test(text.slice(0, at)) || !/^($|[\s),\u0e00-\u0e7f]|[.!?](\s|$))/.test(text.slice(end))) continue;
    parts.push(text.slice(from, at), own);
    from = end;
  }
  return [...parts, text.slice(from)];
}

/** the map link of the shop's place, exactly as a ready answer's {แผนที่} becomes it (src/data/rules.js) */
export const ownMapOf = async (tx, shopId) => {
  const [s] = await tx`select st_y(location::geometry) as lat, st_x(location::geometry) as lng from shop.shops where id = ${shopId}`;
  return s?.lat == null ? null : replyFacts({ at: [s.lat, s.lng] }, null, { T: (x) => x, money: String }).map;
};
/** { pair, shop }: who may read the other's contacts and pictures now */
export const contactsOf = async (tx, shopId, customerId) => (await tx`select msg.pair_open(${shopId}, ${customerId}) as pair, msg.shop_open(${shopId}, ${customerId}) as shop`)[0];
/** the same as one side is told it. side: 'guest' or 'shop' */
export const saidTo = (side, can) => (side === 'guest' ? { open: can.pair, sendOpen: can.shop } : { open: can.shop, sendOpen: can.pair });
/** is this message open to the side that reads it: the traveller reads all of the chat by pair, the shop the traveller's by shop */
export const openFor = (side, can, type) => (side === 'shop' && type === 'guest' ? can.shop : can.pair);

/** keep a message: hidden as the state is now, the original apart → the row the page gets. ack: the automatic "we got your message",
    which answers nothing; it and a traveller's bare thanks are left out when a shop's answers are timed (0102) */
export async function saveMessage(tx, { shopId, threadId, type, userId = null, text = '', imageKey = null, key = null, can, ack = false }) {
  const open = type === 'guest' ? can.shop : can.pair;   // as the one who receives it may read it
  const own = type === 'guest' ? null : await ownMapOf(tx, shopId);
  const { text: body, kinds } = hideInChat(text, { open, sender: senderOf(type), own });
  const [m] = await tx`insert into msg.messages (shop_id, thread_id, sender_type, sender_user_id, body, contact_open, hidden_kinds, image_key, client_key, is_courtesy)
    values (${shopId}, ${threadId}, ${type}, ${userId}, ${body}, ${open}, ${kinds.length ? kinds : null}, ${imageKey}, ${key}, ${ack || (type === 'guest' && !imageKey && isCourtesy(text))})
    returning id, sender_type, body, created_at, contact_open, hidden_kinds, image_key`;
  if (kinds.length) await tx`select msg.keep_original(${m.id}, ${text})`;
  return shownMessage(m, { open, own });
}

/** the message this press of "send" already made, when it is sent again because the answer never came */
export async function sentBefore(tx, userId, key) {
  await tx`select pg_advisory_xact_lock(hashtextextended('message:' || ${userId}, 0))`;   // one at a time per sender
  if (!key) return null;
  const [m] = await tx`select id, thread_id, sender_type, body, created_at, contact_open, hidden_kinds, image_key from msg.messages where sender_user_id = ${userId} and client_key = ${key}`;
  return m ?? null;
}

/** a message as either side may read it now */
export const shownMessage = (m, { open, own = null }) => {
  const again = m.contactOpen === true && !open;
  return { id: m.id, senderType: m.senderType, createdAt: m.createdAt, ...(m.imageKey && open && { image: true }),
    body: m.imageKey && !open ? HIDDEN_IMAGE : again ? hideInChat(m.body, { open: false, sender: senderOf(m.senderType), own }).text : m.body };
};

/** every message of these threads ([{ id, shopId }]) as this side may read them now → Map(thread id → { open, sendOpen, messages }) */
export async function chatsOf(tx, threads, side, { last = false } = {}) {
  const ids = threads.map((t) => t.id), out = new Map();
  if (!ids.length) return out;
  const rows = last
    ? await tx`select distinct on (thread_id) id, thread_id, sender_type, body, created_at, contact_open, image_key from msg.messages where thread_id = any(${ids}::uuid[]) order by thread_id, id desc`
    : await tx`select id, thread_id, sender_type, body, created_at, contact_open, image_key from msg.messages where thread_id = any(${ids}::uuid[]) order by id`;
  const cans = new Map((await tx`select t.id, msg.pair_open(t.shop_id, t.customer_id) as pair, msg.shop_open(t.shop_id, t.customer_id) as shop from msg.threads t where t.id = any(${ids}::uuid[])`).map((x) => [x.id, x])), maps = new Map();
  for (const t of threads) {
    const can = cans.get(t.id) ?? { pair: false, shop: false };
    if (!can.pair && !maps.has(t.shopId)) maps.set(t.shopId, await ownMapOf(tx, t.shopId));
    out.set(t.id, { ...saidTo(side, can), can, own: maps.get(t.shopId) ?? null, messages: [] });
  }
  for (const m of rows) { const c = out.get(m.threadId); c.messages.push(shownMessage(m, { open: openFor(side, c.can, m.senderType), own: c.own })); }
  return out;
}

/* ---------- pictures: only while open, kept privately ---------- */
export const newImageKey = (shopId) => `private/chat/${shopId}/${randomUUID()}.jpg`;
export const mustBeOpen = (open) => { if (!open) fail(409, 'chat_images_closed'); };
