/* กฎของร้านในการจอง และคำตอบที่ส่งเอง (0065_booking_rules.sql): a booking keeps the shop's rules as they were when it
   was made (the booking page, the confirmation email, the return's charges read that copy), and a ready answer the shop
   lets send itself goes to a traveller whose message has one of its keywords, before the answers from the shop's facts.
   Every run puts nimman-wheels back as it found it. Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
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

describe('กฎของร้านในการจอง และคำตอบที่ส่งเอง', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, guest, nimman, start, autoWas;
  const refs = [], made = [];
  const call = paying(async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });
  const shop = (path, init = {}) => call(path, { token: demo, shop: nimman, ...init });
  const setRules = async (patch) => {
    const cur = (await shop('/partner/rules')).json;
    const r = await shop('/partner/rules', { method: 'PUT', body: { ...cur.rules, plans: { full: cur.plans.full, nonref: cur.plans.nonref, nonrefPct: cur.plans.nonrefPct }, ...patch } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    guest = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'reviewer1@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    start = (await shop('/partner/rules')).json;
    autoWas = (await shop('/partner/auto-reply')).json.on;
  });
  after(async () => {
    if (app && nimman && start) {
      for (const ref of refs) await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: {} }).catch(() => {});
      const { rowVersion, ...rules } = start.rules;
      await setRules({ ...rules, plans: { full: start.plans.full, nonref: start.plans.nonref, nonrefPct: start.plans.nonrefPct } }).catch((e) => console.error('rules not restored', e.message));
      for (const id of made) await shop(`/partner/quick-replies/${id}`, { method: 'DELETE' }).catch(() => {});
      await shop('/partner/auto-reply', { method: 'PUT', body: { on: autoWas } }).catch(() => {});
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('keeps the rules a booking was made under: its page, its email and the shop\'s view, whatever the shop changes later', async () => {
    await setRules({ lateGraceMinutes: 30, lateFeePerHour: 5000, lateFullDayHours: 4, fuelPricePerQuarter: 4000 });
    const from = addDays(todayTh(), 80 + Math.floor(Math.random() * 120)), to = addDays(from, 2);
    const guestIn = { firstName: 'Rules', lastName: 'Test', email: 'rules-booking@example.com', phone: '+66800000007', countryCode: 'DE', licenceType: 'idp' };
    const b = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest: guestIn } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    refs.push(b.json.booking.refNo);
    await setRules({ lateFeePerHour: 9900, fuelPricePerQuarter: null });   // the shop changes its rules after the booking

    const mine = (await call(`/bookings/${b.json.booking.refNo}`, { token: demo })).json.booking;
    assert.equal(mine.rulesAsBooked, true);
    assert.equal(Number(mine.rules.lateFeePerHour), 5000);
    assert.equal(Number(mine.rules.fuelPricePerQuarter), 4000);
    assert.equal(mine.shopRules, undefined);   // the copy is given once, as rules
    const theirs = (await shop(`/partner/bookings/${b.json.booking.refNo}`)).json.booking;
    assert.equal(Number(theirs.rules.lateFeePerHour), 5000);   // the return's charges read this

    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_confirmed' and aggregate_id = ${b.json.booking.id}`;
    assert.equal(Number(mail.payload.rules.lateFeePerHour), 5000);
    const th = render('email.booking_confirmed', mail.payload);
    assert.match(th.text, /กฎของร้าน:[\s\S]*ขาดคิด ฿40 ต่อ 1\/4 ถัง[\s\S]*ผ่อนผัน 30 นาที จากนั้น ฿50\/ชม\.[\s\S]*กฎตามวันที่จอง/);
    assert.match(th.html, /กฎของร้าน/);
    const en = render('email.booking_confirmed', { ...mail.payload, lang: 'en' });
    assert.match(en.text, /Shop rules:[\s\S]*Late return: 30 min free, then ฿50\/hr/);
    assert.doesNotMatch(render('email.booking_cancelled', { ...mail.payload, cancelFee: 0 }).text, /กฎของร้าน/);   // a cancelled booking has no rules to keep

    /* a booking made before the copies were kept reads the shop's rules today, and says nothing about the day it was booked */
    await worker`update booking.bookings set shop_rules = null where id = ${b.json.booking.id}`;
    const old = (await call(`/bookings/${b.json.booking.refNo}`, { token: demo })).json.booking;
    assert.equal(old.rulesAsBooked, false);
    assert.equal(Number(old.rules.lateFeePerHour), 9900);
  });

  it('sends a ready answer by itself on its keywords, first in the shop\'s order, before the answers from its facts', async () => {
    const add = async (body) => {
      const r = await shop('/partner/quick-replies', { method: 'POST', body });
      if (r.status === 201) made.push(r.json.replies.at(-1).id);
      return r;
    };
    assert.equal((await add({ title: 'ส่งรถ', body: 'x', auto: true, keywords: [] })).json.error, 'keywords_needed');
    let r = await add({ title: 'ส่งรถ (ทดสอบ)', body: 'ส่งรถถึงโรงแรมได้ครับ มัดจำ {มัดจำ}', auto: true, keywords: [' Hotel ', 'hotel', 'ส่งรถ'] });
    assert.equal(r.status, 201);
    const mine = r.json.replies.at(-1);
    assert.deepEqual([mine.auto, mine.keywords], [true, ['hotel', 'ส่งรถ']]);
    await add({ title: 'ทดสอบที่สอง', body: 'second answer', auto: true, keywords: ['hotel'] });   // matches too, but is lower down

    await shop('/partner/auto-reply', { method: 'PUT', body: { on: true } });
    r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'Can you bring the bike to my HOTEL?' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.autoReply.body, 'ส่งรถถึงโรงแรมได้ครับ มัดจำ ฿2,000');   // the shop's own words, its deposit filled in

    /* not sending itself any more: the answer from the shop's facts again */
    const cur = (await shop('/partner/quick-replies')).json.replies.find((x) => x.id === mine.id);
    r = await shop(`/partner/quick-replies/${mine.id}`, { method: 'PUT', body: { title: cur.title, body: cur.body, auto: false, keywords: [], rowVersion: cur.rowVersion } });
    assert.equal(r.status, 200);
    r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'Can you bring the bike to my HOTEL?' } });
    assert.equal(r.json.autoReply.body, 'second answer');
    const [log] = await worker`select after from sys.audit_log where entity_id = ${mine.id} and action = 'reply.update' order by created_at desc limit 1`;
    assert.equal(log.after.auto, false);
  });
});
