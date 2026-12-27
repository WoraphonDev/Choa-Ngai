/* Every email and SMS there is, from the queue to who delivers it (server/outbox.js, server/messages.js): written into sys.outbox, taken and sent
   by the background's own role, with the real sender and a provider that only listens. What the code and the database can queue is read from both:
   one that is not in TYPES below, or a kind of row (aggregate_type) that is not in ROWS, fails here.
   Against a real database; skipped without one. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { EVENTS } from '../messages.js';
import { createOutbox } from '../outbox.js';
import { resend } from '../senders.js';
import { SKIP, world } from './hold-world.js';
import { OF_TYPE, WAYS, payload } from './mail-payload.js';

const TYPES = `account_passkey account_two_factor billing_account_changed booking_cancelled booking_confirmed booking_dates_changed booking_extension booking_fee_checking booking_fee_returning
  booking_handover booking_no_show booking_overbooked booking_payment_expired booking_payout_account booking_payout_ask booking_payout_done booking_payout_failed booking_payout_refused booking_refund_sent booking_reminder_pickup booking_reminder_return booking_restored booking_return_summary
  booking_returned_by_team booking_supplied business_approved business_returned chat_unread complaint_update rate_card_request review_request shop_application_approved
  shop_application_needs_fix shop_application_rejected shop_badge_ended shop_badge_given shop_badge_removed shop_badge_warned shop_bell shop_bike_papers shop_booking_addons_added
  shop_booking_cancelled shop_booking_dates_changed shop_booking_new shop_booking_no_show shop_booking_restored shop_change_approved shop_change_rejected shop_closing
  shop_commission_changed shop_contact_text shop_extended shop_extension_asked shop_invite shop_manager_invited shop_new_device shop_opened shop_overbooking shop_reinstated
  shop_return_overdue shop_returned shop_returned_by_team shop_sign_in shop_suspended shop_tax_invoice shop_tour_booked shop_tour_cancelled shop_warned sign_in_code staff_added
  staff_admin_way staff_approved_alone staff_hand_transfer staff_money_alert staff_money_setting staff_new_admin staff_new_owner staff_passkey staff_removed staff_role_changed staff_setup staff_team_change staff_two_factor staff_wrong_codes tax_invoice_fix tax_invoice_issued tour_booked tour_cancelled tour_reminder`.split(/\s+/).map((t) => `email.${t}`).concat('sms.sign_in_code');
/* names made from a part: what may stand there */
const MADE = { 'email.shop_change_': ['approved', 'rejected'], 'email.shop_badge_': ['given', 'warned', 'ended', 'removed'] };
const ROWS = ['ads.rate_card_requests', 'booking.bookings', 'booking.complaints', 'core.users', 'email', 'msg.threads', 'phone', 'shop.shop_invites', 'shop.shops', 'tour.bookings'];

let w, shop, ids, heard, said, box;
const T = (name, fn) => test(name, { skip: SKIP }, fn);
/** what the code and the functions of the database as they are now can write */
const written = async () => {
  const js = (dir) => readdirSync(new URL(dir, import.meta.url), { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.js') && !`${f.parentPath ?? f.path}/`.includes('/test/') && f.name !== 'messages.js').map((f) => readFileSync(`${f.parentPath ?? f.path}/${f.name}`, 'utf8'));
  const sql = (await w.owner`select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname not in ('pg_catalog', 'information_schema')`).map((x) => x.prosrc);
  const all = [...js('..'), ...sql], names = new Set(), rows = new Set(), parts = new Set();
  for (const text of all) {
    for (const [, name, more] of text.matchAll(/['`]((?:email|sms)\.[a-z]+_[a-z_]*)(\$\{|'\s*\|\||(?=['`]))/g)) (more ? parts : names).add(name);
    for (const [, head] of text.matchAll(/insert into sys\.outbox([\s\S]{0,400})/gi)) if (!/^[^;]{0,160}['`]pms\./.test(head)) { const m = /(?:values\s*\(|select)\s*[^,]{1,80},\s*(?:case[\s\S]{0,80}?then\s*)?'([a-z_]+(?:\.[a-z_]+)?)'/i.exec(head); rows.add(m ? m[1] : `? ${head.replace(/\s+/g, ' ').slice(0, 160)}`); }
  }
  for (const p of parts) { assert.ok(MADE[p], `an email named from ${p}…: say in MADE what may follow`); for (const x of MADE[p]) names.add(p + x); }
  return { names, rows };
};
/** put in the queue, and sent until nothing of it waits → what was heard */
const send = async (rows) => {
  heard.length = 0; said.length = 0;
  const made = await w.owner`insert into sys.outbox ${w.owner(rows.map((r) => ({ event_type: r.type, aggregate_type: r.of, aggregate_id: ids[r.of], payload: w.owner.json(r.payload) })), 'event_type', 'aggregate_type', 'aggregate_id', 'payload')} returning id`;
  while ((await box.once()).length);
  const left = await w.owner`select event_type, aggregate_type, last_error from sys.outbox where id = any(${made.map((r) => r.id)}::bigint[]) and (published_at is null or last_error is not null)`;
  assert.deepEqual(left.map((r) => `${r.eventType} · ${r.aggregateType}: ${r.lastError}`), [], 'not sent');
};

before(async () => {
  if (SKIP) return;
  w = await world(); shop = await w.newShop({ units: 5 }); await w.newShop();   // whoever is in both: a link then says which
  const who = await w.newUser('mail'), b = await w.hold(shop, who), trip = await w.newTrip(shop), t = await w.bookTrip(trip, who), one = (rows) => rows[0].id; assert.equal(t.status, 201, t.text);
  ids = { email: crypto.randomUUID(), phone: crypto.randomUUID(), 'booking.bookings': b.id, 'shop.shops': shop.id, 'core.users': w.boss.id, 'tour.bookings': one(await w.owner`select id from tour.bookings where customer_id = ${who.id}`),
    'booking.complaints': one(await w.owner`insert into booking.complaints (booking_id, shop_id, customer_id, raised_by, kind, title, detail, created_by) values (${b.id}, ${shop.id}, ${who.id}, 'customer', 'service', 'ทดสอบเรื่อง', 'ทดสอบเรื่องร้องเรียน', ${who.id}) returning id`),
    'shop.shop_invites': one(await w.owner`insert into shop.shop_invites (shop_id, email, role, created_by) values (${shop.id}, ${`invite-${Date.now()}@example.com`}, 'staff', ${w.boss.id}) returning id`),
    'msg.threads': one(await w.owner`insert into msg.threads (shop_id, customer_id) values (${shop.id}, ${who.id}) returning id`),
    'ads.rate_card_requests': one(await w.owner`insert into ads.rate_card_requests (brand, contact_name, email) values ('แบรนด์', 'สมหญิง', 'ads@example.com') returning id`) };
  /* what other tests left in the queue is not this file's */
  await w.owner`update sys.outbox set next_attempt_at = 'infinity' where published_at is null`;
  heard = []; said = [];
  const listens = async (url, { body, headers }) => { const m = JSON.parse(body); heard.push({ url, key: headers['idempotency-key'], ...m }); return new Response(JSON.stringify({ id: `sent-${heard.length}` }), { status: 200 }); };
  box = createOutbox({ worker: w.worker, siteUrl: 'https://example.test', partnerUrl: 'https://partner.example.test', log: { warn: (x) => said.push(x), error: (x) => said.push(x) }, batch: 50,
    senders: { 'email.': resend({ apiKey: 'none', from: 'KickRent <no-reply@example.test>', fetch: listens }), 'sms.': async (m) => { heard.push({ sms: true, ...m }); return 'sms'; } } });
});
after(() => w?.close());

T('every type that can be queued is in this test, and has its words', async () => {
  const { names, rows } = await written();
  assert.deepEqual([...names].filter((n) => !TYPES.includes(n)), [], 'a new type: put it in TYPES, and what it says in mail-payload.js (OF_TYPE when a name is taken)');
  assert.deepEqual(TYPES.filter((n) => !names.has(n)), [], 'nobody writes these any more'); assert.deepEqual([...TYPES].sort(), [...EVENTS].sort());
  assert.deepEqual([...rows].filter((r) => !ROWS.includes(r)), [], 'a new kind of row: put one in ROWS and ids'); assert.deepEqual(Object.keys(ids).sort(), [...ROWS].sort());
});
T('each of them goes out, whatever it is about and in either language, by the role the background has', async () => {
  const [{ who }] = await w.worker`select current_user as who`; assert.equal(who, 'chounngang_worker'); assert.equal((await w.worker`select rolsuper from pg_roles where rolname = current_user`)[0].rolsuper, false);
  const soon = new Date(Date.now() + 864e5).toISOString(), rows = [];
  for (const type of TYPES) for (const of of ROWS) for (const lang of ['th', 'en']) rows.push({ type, of, payload: { ...payload('ร้านทดสอบ'), ...OF_TYPE[type], lang, expiresAt: soon, to: type.startsWith('sms.') ? '+66812345678' : `${type.slice(6)}@example.com` } });
  await send(rows); assert.equal(heard.length, rows.length); assert.deepEqual(said, []); assert.equal(new Set(heard.filter((m) => !m.sms).map((m) => m.key)).size, heard.filter((m) => !m.sms).length);
  for (const m of heard) { const text = m.sms ? m.text : `${m.subject}\n${m.text}\n${m.html}`; assert.ok(text.length > 20 && (m.sms || (m.to.length === 1 && m.subject && m.text && m.html))); }
});
T('and in each way its words can turn', async () => {
  const rows = TYPES.flatMap((type) => WAYS.map((way) => ({ type, of: 'booking.bookings', payload: { ...payload('ร้านทดสอบ'), expiresAt: new Date(Date.now() + 864e5).toISOString(), ...way, ...OF_TYPE[type], ...(way.movedFrom && { movedFrom: { shop: 'ร้านเดิม', ref: '1111.222.333' } }) } })));
  await send(rows); assert.equal(heard.length, rows.length); assert.deepEqual(said, []);
});
T('a complaint and an invitation, as they are really made: they arrive, and the link says which shop', async () => {
  const who = await w.newUser('case'), b = await w.hold(shop, who); assert.equal((await w.pay(b.refNo, who)).status, 200); await w.owner`update sys.outbox set next_attempt_at = 'infinity' where published_at is null`; heard.length = 0; said.length = 0;
  const made = await w.adm('/complaints', { method: 'POST', body: { bookingRef: b.refNo, raisedBy: 'customer', kind: 'service', title: 'รถสกปรก', detail: 'ลูกค้าแจ้งว่ารถสกปรก' } }); assert.ok(made.status < 300, made.text);
  const [{ refNo }] = await w.owner`select ref_no from booking.complaints where booking_id = ${b.id}`;
  for (const audience of ['customer', 'shop']) { const r = await w.adm(`/complaints/${refNo}/events`, { method: 'POST', body: { kind: 'message', audience, body: 'ทีมงานกำลังตรวจสอบ' } }); assert.ok(r.status < 300, r.text); }
  const to = `invited-${Date.now()}@example.com`, inv = await w.shopApi(shop, '/team/invites', { method: 'POST', body: { email: to, role: 'staff' } }); assert.equal(inv.status, 201, inv.text);
  while ((await box.once()).length);
  assert.deepEqual(said, []); for (const m of heard) assert.doesNotMatch(`${m.subject}\n${m.text}\n${m.html}`, /undefined|\[object|NaN|Invalid Date/); assert.ok(heard.some((m) => m.to[0] === who.email && m.text.includes(refNo))); assert.ok(heard.some((m) => m.to[0] === to));
  const forShop = heard.find((m) => m.to[0] !== who.email && m.text.includes(refNo)); assert.ok(forShop.text.includes(`?shop=${shop.slug}`), forShop.text);
  assert.equal((await w.owner`select 1 from sys.outbox where published_at is null and isfinite(next_attempt_at)`).length, 0);
});
T('the background reads of these which shop they are of, and nothing else', async () => {
  for (const [table, cols] of [['booking.complaints', ['title', 'detail', 'customer_id']], ['shop.shop_invites', ['email', 'role']]]) {
    assert.equal((await w.worker.unsafe(`select id, shop_id from ${table} limit 1`)).length, 1); for (const c of cols) await assert.rejects(w.worker.unsafe(`select ${c} from ${table} limit 1`), { code: '42501' }, `${table}.${c}`);
  }
});
T('when the shop of a link cannot be told, for any reason, the letter goes with a link that names none, and the log has a code alone', async () => {
  await w.owner`revoke select (id, shop_id) on booking.complaints from chounngang_worker`;
  try {
    heard.length = 0; said.length = 0; await w.owner`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.complaint_update', 'booking.complaints', ${ids['booking.complaints']}, ${w.owner.json({ ...payload('ร้านลับ'), audience: 'shop', shop: 'ร้านลับ', to: 'shop@example.com' })})`;
    assert.deepEqual((await box.once()).map((r) => r.result), ['sent']); assert.equal(heard.length, 1); assert.doesNotMatch(heard[0].text, /\?shop=/); assert.match(heard[0].text, /#\/bookings\//);
    assert.equal(said.length, 1); assert.match(said[0], /^\[outbox\] email\.complaint_update #\d+ shop_not_found 42501$/);
  } finally { await w.owner`grant select (id, shop_id) on booking.complaints to chounngang_worker`; }
});
