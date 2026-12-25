/* The traveller's bell (core.notifications without a shop): what the team does to a booking reaches it (it was written as
   the shop's), in the account's language like the emails (ลค-10), with the right day in a reminder (ลค-18); and the
   complaint email does not ask for a reply it says cannot be read (ลค-22).
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createReminders } from '../reminders.js';
import { dayWord, notifySelf } from '../lib/notify.js';
import { render } from '../messages.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const THAI = /[\u0E01-\u0E3A\u0E40-\u0E5B]/;   // letters, not ฿

describe('words that need no database', () => {
  it('ลค-18 · today, tomorrow or neither, by the calendar in Thailand', () => {
    const now = Date.parse('2026-12-25T08:00:00+07:00');
    assert.equal(dayWord('2026-12-25T18:00:00+07:00', false, now), 'วันนี้');
    assert.equal(dayWord('2026-12-26T00:30:00+07:00', false, now), 'พรุ่งนี้');
    assert.equal(dayWord('2026-12-26T00:30:00+07:00', true, now), 'tomorrow');
    assert.equal(dayWord('2026-12-27T01:00:00+07:00', false, Date.parse('2026-12-25T23:30:00+07:00')), '');
  });
  it('ลค-10 · every change of one\'s own has English words', async () => {
    const at = '2026-12-30T03:00:00Z', b = { customerLanguage: 'en', shopName: 'นิมมาน วีลส์', shopNameEn: 'Nimman Wheels', refNo: '1234.567.890', pickAt: at, returnAt: at, items: [{ quantity: 2, modelName: 'Honda Scoopy i' }] };
    const written = [], tx = async (_, ...v) => { written.push(v); };
    const x = { cancelFee: 25000, added: [{ name: 'หมวก', nameEn: 'Helmet' }], addedAmount: 5000 };
    const kinds = ['confirmed', 'dates_changed', 'cancelled', 'addons_added', 'overbooked'];
    for (const k of kinds) await notifySelf(tx, k, b, x);
    await notifySelf(tx, 'cancelled', { ...b, cancelledBy: 'shop' });
    assert.equal(written.length, kinds.length + 1);
    for (const v of written) { assert.doesNotMatch(v.join(' '), THAI); assert.doesNotMatch(v.join(' '), /undefined|null/); }
    await notifySelf(tx, 'confirmed', { ...b, customerLanguage: 'th' });
    assert.match(written.at(-1)[0], /นิมมาน วีลส์ ยืนยันการจองของคุณแล้ว/);
  });
  it('ลค-22 · the complaint email says how to reach the team, not to reply', () => {
    for (const lang of ['th', 'en']) for (const audience of ['guest', 'shop']) {
      const m = render('email.complaint_update', { to: 'a@example.com', lang, audience, kind: 'message', ref: 'C-1042', bookingRef: '1234.567.890', shop: 'Nimman Wheels', title: 'Deposit', message: 'Hello' }, { siteUrl: 'https://example.test' });
      assert.doesNotMatch(m.text, /ตอบกลับอีเมลนี้|Reply to this email/);
      assert.ok(m.text.includes('https://example.test/#/help') && m.html.includes('https://example.test/#/help'));
    }
  });
});

describe('the traveller\'s bell', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, owner, staff, shopId;
  const guest = {};
  const call = paying(async (path, { token, shop, on = app, ...init } = {}) => {
    const res = await on.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  });
  const adm = (path, body) => call(`/admin${path}`, { token: staff, on: admin, method: 'POST', body });
  const asOwner = (path, body = {}, method = 'POST') => call(`/partner${path}`, { token: owner, shop: shopId, method, body });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const book = async (lang) => {
    for (let i = 0; i < 8; i += 1) {
      const n = 20 + Math.floor(Math.random() * 300);
      const r = await call('/bookings', { token: guest[lang], method: 'POST', body: { shop: 'nimman-wheels', from: day(n), to: day(n + 2), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
        guest: { firstName: 'Bell', lastName: 'Test', email: 'bell-test@example.com', phone: '+66800000013', countryCode: 'GB', licenceType: 'idp' } } });
      if (r.json.error === 'sold_out') continue;
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return r.json.booking.refNo;
    }
    return assert.fail('no days left');
  };
  /* what the customer site shows of a booking, newest first */
  const bell = async (lang, ref) => (await call('/me/notifications?limit=100', { token: guest[lang] })).json.items.filter((n) => !ref || n.link === `#/trips/${ref}`);
  const move = (ref, pick, ret) => worker`update booking.bookings set pick_at = now() + make_interval(mins => ${pick}), return_at = now() + make_interval(mins => ${ret}) where ref_no = ${ref}`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    owner = await login('demo@example.com');
    staff = await login('admin@example.com');
    for (const lang of ['th', 'en']) {
      const email = `bell-${lang}-${Date.now()}@example.com`;
      await worker`insert into core.users (email, display_name, first_name, language) values (${email}, 'Bell Test', 'Bell', ${lang})`;
      guest[lang] = await login(email);
    }
    shopId = (await call('/me', { token: owner })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
  });
  after(async () => { await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]); await auth?.close(); });

  for (const lang of ['th', 'en']) {
    const words = (n) => { assert.ok(n, 'in the bell of the customer site'); assert.equal(THAI.test(n.title), lang === 'th', n.title); if (lang === 'en') assert.doesNotMatch(n.body, THAI); };

    it(`${lang} · the team cancels, or records a no-show`, async () => {
      const gone = await book(lang), missed = await book(lang);
      words((await bell(lang, gone))[0]);   // booked
      assert.equal((await adm(`/bookings/${gone}/cancel`, { who: 'guest', reason: 'flight', fee: 'terms', notifyGuest: true, notifyShop: false })).status, 200);
      await move(missed, -120, 2760);
      assert.equal((await adm(`/bookings/${missed}/no-show`, { who: 'shop', reason: 'called three times' })).status, 200);
      for (const ref of [gone, missed]) { const rows = await bell(lang, ref); assert.equal(rows.length, 2, ref); words(rows[0]); }
      /* and it is not in the shop's bell */
      const [{ n }] = await worker`select count(*)::int as n from core.notifications where shop_id is not null and link like '#/trips/%' and created_at > now() - interval '1 minute'`;
      assert.equal(n, 0);
    });

    it(`${lang} · the shop hands over, takes back, and answers a review and a message`, async () => {
      const ref = await book(lang);
      await move(ref, 60, 2940);
      assert.equal((await asOwner(`/bookings/${ref}/pickup`)).status, 200);
      words((await bell(lang, ref))[0]);
      assert.equal((await asOwner(`/bookings/${ref}/return`)).status, 200);
      words((await bell(lang, ref))[0]);
      const rev = await call(`/bookings/${ref}/review`, { token: guest[lang], method: 'POST', body: { score: 9 } });
      assert.equal(rev.status, 201);
      const reply = await asOwner(`/reviews/${rev.json.review.id}/reply`, { body: 'Thank you' }, 'PUT');
      assert.equal(reply.status, 200, JSON.stringify(reply.json));
      words((await bell(lang, ref))[0]);
      const [t] = await worker`insert into msg.threads (shop_id, customer_id) select shop_id, customer_id from booking.bookings where ref_no = ${ref} on conflict do nothing returning id`;
      const id = t?.id ?? (await worker`select t.id from msg.threads t join booking.bookings b on b.shop_id = t.shop_id and b.customer_id = t.customer_id where b.ref_no = ${ref}`)[0].id;
      assert.equal((await asOwner(`/threads/${id}/messages`, { body: 'See you soon' })).status, 201);
      words((await bell(lang)).find((n) => n.kind === 'message'));
    });

    it(`${lang} · the reminder names the day it is`, async () => {
      const ref = await book(lang);
      await move(ref, 150, 3030);   // 2 hours 30 from now
      await worker`update booking.bookings set created_at = now() - interval '3 hours' where ref_no = ${ref}`;
      await createReminders({ worker, log: { error: () => {} } }).runOnce();
      const [n] = await bell(lang, ref), [{ pickAt }] = await worker`select pick_at from booking.bookings where ref_no = ${ref}`;
      words(n);
      const word = dayWord(pickAt, lang === 'en');   // today, but for the last 2½ hours of a day
      assert.ok(n.title.includes(word), `${n.title} · ${word}`);
      if (word === 'วันนี้') assert.doesNotMatch(n.title, /พรุ่งนี้/);
    });
  }

  it('only the shop of a chat learns the language of its customer', async () => {
    const [t] = await worker`select t.id from msg.threads t where t.shop_id <> ${shopId} limit 1`;
    const [mine] = await worker`select t.id from msg.threads t where t.shop_id = ${shopId} limit 1`;
    const [{ id: uid }] = await worker`select id from core.users where email = 'demo@example.com'`;
    const read = (id) => sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${uid}, true), set_config('app.shop_id', ${shopId}, true)`; return (await tx`select msg.customer_language(${id}) as l`)[0].l; });
    assert.ok(await read(mine.id));
    if (t) assert.equal(await read(t.id), null);
  });
});
