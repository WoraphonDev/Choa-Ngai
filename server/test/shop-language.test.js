/* The language of a shop's emails (0023_shop_language.sql): Thai by default, English once the shop picks it in its
   details (PUT /partner/details) or on its own (PUT /partner/language); the booking emails to the shop then go out in
   English, with the shop's English name. The demo shop is put back as it was at the end. Skipped without
   DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays } from '../lib/pricing.js';
import { render } from '../messages.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('the language of a shop\'s emails', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, nimman, saved, ref;
  const from = addDays(todayTh(), 55 + Math.floor(Math.random() * 15)), to = addDays(from, 2);
  const call = paying(async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });
  const shopMails = (event) => worker`select payload from sys.outbox where event_type = ${event} and payload->>'ref' = ${ref} order by id`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    [saved] = await worker`select language from shop.shops where id = ${nimman}`;
  });
  after(async () => {
    if (worker) {
      if (ref) await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: {} });
      await worker`update shop.shops set language = ${saved.language} where id = ${nimman}`;
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('is Thai until the shop changes it, and the details form saves it with an audit row', async () => {
    await worker`update shop.shops set language = 'th' where id = ${nimman}`;
    const d = await call('/partner/details', { token: demo, shop: nimman });
    assert.equal(d.status, 200, JSON.stringify(d.json));
    assert.equal(d.json.shop.language, 'th');
    const s = d.json.shop;
    const put = await call('/partner/details', { token: demo, shop: nimman, method: 'PUT', body: { phone: s.phone, email: s.email || '', openTime: s.openTime.slice(0, 5),
      closeTime: s.closeTime.slice(0, 5), depositPerBike: s.depositPerBike, descriptionTh: s.descriptionTh || '', descriptionEn: s.descriptionEn || '',
      establishedYear: s.establishedYear ?? null, language: 'en' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal(put.json.shop.language, 'en');
    const [a] = await worker`select before, after from sys.audit_log where action = 'shop.details' and entity_id = ${nimman} order by id desc limit 1`;
    assert.deepEqual([a.before.language, a.after.language], ['th', 'en']);
    assert.equal((await call('/partner/language', { token: demo, shop: nimman, method: 'PUT', body: { language: 'fr' } })).status, 422);
  });

  it('sends the booking email to the shop in English once the shop chose English', async () => {
    const b = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', from, to, lines: [{ model: 'click160', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Language', lastName: 'Test', email: 'language-test@example.com', phone: '+66800000003', countryCode: 'TH', licenceType: 'th' } } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    ref = b.json.booking.refNo;
    const mails = await shopMails('email.shop_booking_new');
    assert.ok(mails.length >= 1, 'the shop email is queued');
    for (const { payload } of mails) {
      assert.equal(payload.lang, 'en');
      assert.equal(payload.shop.name, 'Nimman Wheels');
      const m = render('email.shop_booking_new', payload);
      assert.match(m.subject, new RegExp(`^New booking ${ref} · `));
      assert.match(m.text, /Booking number: /);
      assert.doesNotMatch(m.subject + m.text, /[ก-ฺเ-๛]/, 'no Thai left in the English email');
    }
    /* the traveller's own email keeps the traveller's language: not the shop's */
    const [guest] = await worker`select payload from sys.outbox where event_type = 'email.booking_confirmed' and payload->>'ref' = ${ref}`;
    assert.notEqual(guest?.payload.lang, undefined);
  });

  it('goes back to Thai with PUT /partner/language, audited', async () => {
    const r = await call('/partner/language', { token: demo, shop: nimman, method: 'PUT', body: { language: 'th' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const [a] = await worker`select before, after from sys.audit_log where action = 'shop.language' and entity_id = ${nimman} order by id desc limit 1`;
    assert.deepEqual([a.before.language, a.after.language], ['en', 'th']);
    const c = await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: {} });
    assert.equal(c.status, 200, JSON.stringify(c.json));
    const [{ payload }] = await shopMails('email.shop_booking_cancelled');
    assert.equal(payload.lang, 'th');
    assert.match(render('email.shop_booking_cancelled', payload).subject, /^ยกเลิกแล้ว /);
    ref = null;
  });
});
