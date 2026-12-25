/* The outbox sender and the email it sends. Resend is never called: its sender gets a fake fetch.
   Needs the local database (scripts/db/local-db.sh start) for the outbox parts. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { connect } from '../db.js';
import { render } from '../messages.js';
import { langFrom } from '../better-auth.js';
import { createOutbox, MAX_ATTEMPTS } from '../outbox.js';
import { resend } from '../senders.js';

describe('messages', () => {
  it('a sign-in code email: the code in the subject, the text and the page, and how long it lasts', () => {
    const m = render('email.sign_in_code', { to: 'a@example.com', code: '482913', expiresAt: new Date(Date.now() + 600e3).toISOString() });
    assert.equal(m.to, 'a@example.com');
    assert.match(m.subject, /482913/);
    assert.match(m.text, /482913[\s\S]*10 นาที/);
    assert.match(m.html, /<html lang="th">[\s\S]*482913/);
  });
  it('the back office team emails (0041): who did it, the reason, the back office link (none once removed), in their language', () => {
    const p = { to: 'a@example.com', by: 'ทีมงานเช่าง่าย', role: 'admin', fromRole: 'support', note: 'ดูแลการระงับร้าน' };
    const added = render('email.staff_added', { ...p, adminUrl: 'https://admin.example.com/admin/' });
    assert.match(added.subject, /หลังบ้าน.*admin/);
    assert.match(added.text, /ทีมงานเช่าง่าย เพิ่มบัญชีนี้[\s\S]*passkey[\s\S]*ไม่ได้คาดว่า[\s\S]*เหตุผล: ดูแลการระงับร้าน[\s\S]*https:\/\/admin\.example\.com\/admin\//);
    assert.match(render('email.staff_role_changed', p).text, /จาก support เป็น admin[\s\S]*http:\/\/localhost:5192\/admin\//);   // no ADMIN_URL: the main site's /admin/
    const gone = render('email.staff_removed', { ...p, lang: 'en' });
    assert.match(gone.subject, /taken off/);
    assert.match(gone.html, /<html lang="en">[\s\S]*ดูแลการระงับร้าน/);
    assert.doesNotMatch(gone.text, /\/admin\//);
  });
  it('a passkey added to or removed from a team member: told at once, with a link to the account\'s passkeys', () => {
    const added = render('email.staff_passkey', { to: 'a@example.com', added: true, passkeys: 2, securityUrl: 'https://example.test/#/account/security' });
    assert.match(added.subject, /เพิ่ม passkey/);
    assert.match(added.text, /มี passkey 2 อัน[\s\S]*ไม่ได้คาดว่า[\s\S]*https:\/\/example\.test\/#\/account\/security/);
    const removed = render('email.staff_passkey', { to: 'a@example.com', lang: 'en', added: false, passkeys: 1 });
    assert.match(removed.subject, /removed/);
    assert.match(removed.text, /now has 1 passkey\.[\s\S]*\/#\/account\/security/);
  });
  it('a booking confirmation: number, PIN, when, the shop, the money, and a link back', () => {
    const p = {
      to: 'a@example.com', name: 'สมชาย', ref: '4827.193.551', pin: '7302',
      shop: { name: 'นิมมาน วีลส์', area: 'นิมมานเหมินท์', address: 'ซอย 9 <b>', phone: '+66530000000', open: '08:00', close: '20:00', lat: 18.8, lng: 98.97 },
      pickAt: '2026-12-18T03:00:00Z', returnAt: '2026-12-21T03:00:00Z', days: 3,
      items: [{ qty: 2, model: 'Honda Click 125i', plan: 'ยกเลิกฟรี', amount: 198000 }], addons: [{ name: 'กล่องท้าย', amount: 15000 }],
      total: 213000, discount: 0, payNow: 0, payAtShop: 213000, deposit: 400000, freeCancelUntil: '2099-01-01T00:00:00Z',
    };
    const m = render('email.booking_confirmed', p, { siteUrl: 'https://chounngang.example' });
    assert.equal(m.to, 'a@example.com');
    assert.match(m.subject, /4827\.193\.551.*นิมมาน วีลส์.*18 ธ\.ค\..*21 ธ\.ค\./);
    for (const part of [m.text, m.html]) {
      assert.match(part, /7302/);
      assert.match(part, /ศุกร์ 18 ธ\.ค\. 2026 10:00/);   // 03:00 UTC is 10:00 in Thailand
      assert.match(part, /฿2,130/);
      assert.match(part, /฿4,000/);
      assert.match(part, /ยกเลิกฟรีได้ถึง/);
      assert.match(part, /https:\/\/chounngang\.example\/#\/trips\/4827\.193\.551/);
      assert.match(part, /google\.com\/maps\/search\/\?api=1(&|&amp;)query=18\.8,98\.97/);
    }
    assert.doesNotMatch(m.html, /ซอย 9 <b>/);
    assert.throws(() => render('email.booking_confirmed', { ...p, to: null }), (e) => e.permanent);

    /* new dates: the old ones and the old price beside the new; no PIN (it is not kept) but a pointer to it */
    const { pin, ...later } = p;
    const moved = render('email.booking_dates_changed', { ...later, pickAt: '2026-12-20T03:00:00Z', returnAt: '2026-12-27T03:00:00Z', days: 7, total: 250000,
      before: { pickAt: p.pickAt, returnAt: p.returnAt, days: 3, total: 213000 } }, { siteUrl: 'https://chounngang.example' });
    assert.match(moved.subject, /เปลี่ยนวันแล้ว.*4827\.193\.551.*20 ธ\.ค\..*27 ธ\.ค\./);
    for (const part of [moved.text, moved.html]) {
      assert.match(part, /วันเดิม[\s\S]*18 ธ\.ค\. 2026[\s\S]*วันใหม่[\s\S]*20 ธ\.ค\. 2026/);
      assert.match(part, /฿2,130 → (<b>)?฿2,500(<\/b>)? \(เพิ่ม ฿370\)/);
      assert.match(part, /PIN ยังเป็นชุดเดิม/);
      assert.doesNotMatch(part, /7302/);
    }

    /* cancelled: the fee, no pick-up advice or map, a way to book again */
    const gone = render('email.booking_cancelled', { ...later, cancelFee: 0 }, { siteUrl: 'https://chounngang.example' });
    assert.match(gone.subject, /ยกเลิกการจอง 4827\.193\.551 แล้ว/);
    for (const part of [gone.text, gone.html]) {
      assert.match(part, /ค่ายกเลิก[\s\S]{0,20}ฟรี/);
      assert.match(part, /https:\/\/chounngang\.example\/#\/search/);
      assert.doesNotMatch(part, /google\.com\/maps|ใบขับขี่|ยกเลิกฟรีได้ถึง|มัดจำที่ร้าน/);
    }
    assert.match(render('email.booking_cancelled', { ...later, cancelFee: 25000 }).text, /ค่ายกเลิก: ฿250/);

    /* the shop's: who is coming and how to reach them, what to collect, the platform's cut; never a PIN */
    const forShop = { ...later, to: 'shop@example.com', guest: { name: 'สมชาย ใจดี', email: 'somchai@example.com', phone: '+66811112222', country: 'TH', licence: 'none' },
      payAtShop: 213000, commission: 25560, delivery: 'โรงแรม <ดี>', request: 'ขอหมวกเด็ก' };
    const fresh = render('email.shop_booking_new', forShop, { siteUrl: 'https://chounngang.example' });
    assert.equal(fresh.to, 'shop@example.com');
    assert.match(fresh.subject, /การจองใหม่ 4827\.193\.551 · 2 × Honda Click 125i · 18 ธ\.ค\.–21 ธ\.ค\./);
    for (const part of [fresh.text, fresh.html]) {
      assert.match(part, /สมชาย ใจดี/);
      assert.match(part, /\+66811112222/);
      assert.match(part, /ไม่มีใบขับขี่/);
      assert.match(part, /เก็บที่ร้านตอนรับรถ[\s\S]{0,120}฿2,130/);
      assert.match(part, /฿4,000/);
      assert.match(part, /฿255\.6/);
      assert.match(part, /ขอหมวกเด็ก/);
      assert.match(part, /https:\/\/chounngang\.example\/partner\/#\/bookings\/4827\.193\.551/);
      assert.doesNotMatch(part, /7302/);
    }
    assert.doesNotMatch(fresh.html, /โรงแรม <ดี>/);
    const shopGone = render('email.shop_booking_cancelled', { ...forShop, cancelFee: 0, cancelReason: 'เปลี่ยนแผน' });
    assert.match(shopGone.subject, /ยกเลิกแล้ว 4827\.193\.551 · สมชาย ใจดี/);
    assert.match(shopGone.text, /เหตุผล: เปลี่ยนแผน[\s\S]*ค่ายกเลิกที่เรียกเก็บ: ไม่มี\n[\s\S]*กลับมาว่างในปฏิทิน/);
    assert.doesNotMatch(shopGone.text, /เก็บที่ร้าน/);
    const shopMoved = render('email.shop_booking_dates_changed', { ...forShop, before: { pickAt: '2026-12-17T03:00:00Z', returnAt: '2026-12-20T03:00:00Z', days: 3, total: 200000 } });
    assert.match(shopMoved.text, /วันเดิม: [^\n]*17 ธ\.ค\.[\s\S]*วันใหม่: [^\n]*18 ธ\.ค\.[\s\S]*ยอด: ฿2,000 → ฿2,130/);
  });

  it('reminders and the review request: the right day, no PIN, and a way to turn them off', () => {
    const soon = new Date(Date.now() + 20 * 36e5).toISOString();
    const p = { to: 'a@example.com', name: 'สมชาย', ref: '4827.193.551',
      shop: { name: 'นิมมาน วีลส์', area: 'นิมมานเหมินท์', address: 'ซอย 9', phone: '+66530000000', open: '08:00', close: '20:00', lat: 18.8, lng: 98.9 },
      pickAt: soon, returnAt: new Date(Date.now() + 92 * 36e5).toISOString(), days: 3,
      items: [{ qty: 1, model: 'Honda Click 125i', plan: 'ยกเลิกฟรี', amount: 99000 }], addons: [],
      total: 99000, discount: 0, payNow: 0, payAtShop: 99000, deposit: 0, freeCancelUntil: null };
    const ctx = { siteUrl: 'https://chounngang.example' };
    const pick = render('email.booking_reminder_pickup', p, ctx);
    const dayWord = new Date(Date.parse(soon) + 7 * 36e5).toISOString().slice(0, 10) === new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10) ? 'วันนี้' : 'พรุ่งนี้';
    assert.match(pick.subject, new RegExp(`^${dayWord}รับรถที่ นิมมาน วีลส์`));
    assert.match(pick.text, /฿990/);
    assert.doesNotMatch(pick.text, /รหัส PIN \(แจ้งร้าน/);
    for (const m of [pick, render('email.booking_reminder_return', p, ctx), render('email.review_request', p, ctx)]) {
      assert.match(m.text, /chounngang\.example\/#\/account\/emails/);
      assert.match(m.html, /chounngang\.example\/#\/account\/emails/);
    }
    assert.match(render('email.review_request', p, ctx).html, /เขียนรีวิว/);
  });

  it("a traveller's emails in English when their account is: words, dates, the shop's English name; the shop's stay Thai", () => {
    const p = { lang: 'en', to: 'a@example.com', name: 'Anna', ref: '4827.193.551', pin: '7302',
      shop: { name: 'Nimman Wheels', area: 'นิมมานเหมินท์', address: null, phone: '+66530000000', open: '08:00', close: '20:00', lat: 18.8, lng: 98.9 },
      pickAt: '2026-12-18T03:00:00Z', returnAt: '2026-12-21T03:00:00Z', days: 3,
      items: [{ qty: 1, model: 'Honda Click 125i', plan: 'Flexible', amount: 99000 }], addons: [],
      total: 99000, discount: 0, payNow: 0, payAtShop: 99000, deposit: 200000, freeCancelUntil: '2099-01-01T00:00:00Z' };
    const ctx = { siteUrl: 'https://chounngang.example' };
    const ok = render('email.booking_confirmed', p, ctx);
    assert.match(ok.subject, /^Booking confirmed 4827\.193\.551 · Nimman Wheels · 18 Dec–21 Dec$/);
    assert.match(ok.text, /^Hi Anna,\nYour booking is confirmed\. Nimman Wheels has your bike ready\./);
    assert.match(ok.text, /PIN \(give it to the shop at pick-up\): 7302/);
    assert.match(ok.text, /Pick-up: Fri, 18 Dec 2026, 10:00/);
    assert.match(ok.text, /Return: Mon, 21 Dec 2026, 10:00 \(3 days\)/);
    assert.match(ok.html, /<html lang="en">[\s\S]*Easy Rent[\s\S]*Deposit at the shop \(refunded on return\)/);
    assert.doesNotMatch(ok.text, /รับรถ|ยกเลิก|มัดจำ/);
    assert.match(render('email.booking_cancelled', { ...p, cancelFee: 0 }, ctx).text, /Cancellation fee: Free/);
    assert.match(render('email.booking_dates_changed', { ...p, total: 120000, before: { pickAt: '2026-12-17T03:00:00Z', returnAt: '2026-12-20T03:00:00Z', total: 99000 } }, ctx).text, /Old dates: [^\n]*17 Dec[\s\S]*Price: ฿990 → ฿1,200 \(up ฿210\)/);
    assert.match(render('email.review_request', p, ctx).html, /Write a review[\s\S]*Turn them off in My account/);
    assert.match(render('email.sign_in_code', { to: 'a@example.com', code: '123456', lang: 'en' }).subject, /^Your Easy Rent sign-in code: 123456$/);
    assert.match(render('sms.sign_in_code', { to: '+66811112222', code: '123456', lang: 'en' }).text, /^Your Easy Rent sign-in code is 123456/);
    assert.match(render('email.booking_confirmed', { ...p, lang: undefined }, ctx).subject, /^ยืนยันการจอง/);   // no language: Thai
  });

  it("the language a code or a new account gets: the site's cookie, else the browser's", () => {
    assert.equal(langFrom(new Headers({ cookie: 'a=1; cn-lang=en' })), 'en');
    assert.equal(langFrom(new Headers({ cookie: 'cn-lang=th', 'accept-language': 'en-US' })), 'th');
    assert.equal(langFrom(new Headers({ 'accept-language': 'th-TH,th;q=0.9' })), 'th');
    assert.equal(langFrom(new Headers({ 'accept-language': 'de-DE,de;q=0.9' })), 'en');
    assert.equal(langFrom(undefined), 'th');
  });

  it('escapes what goes into the page', () => {
    assert.doesNotMatch(render('email.sign_in_code', { to: 'a@example.com', code: '<b>' }).html, /<b>/);
  });
  it('an event with no wording is refused for good', () => {
    assert.throws(() => render('email.nothing', {}), (e) => e.permanent === true);
  });
});

describe('Resend', () => {
  const fake = (status, body) => {
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
    return { calls, send: resend({ apiKey: 're_test', from: 'เช่าง่าย <no-reply@example.com>', replyTo: 'help@example.com', fetch }) };
  };
  const msg = { to: 'a@example.com', subject: 's', text: 't', html: '<p>h</p>' };

  it('posts the email with the key and an idempotency key, and returns its id', async () => {
    const { calls, send } = fake(200, { id: 'em_1' });
    assert.equal(await send(msg, { key: 'chounngang-outbox-7' }), 'em_1');
    const [{ url, init }] = calls;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.headers.authorization, 'Bearer re_test');
    assert.equal(init.headers['idempotency-key'], 'chounngang-outbox-7');
    assert.deepEqual(JSON.parse(init.body), { from: 'เช่าง่าย <no-reply@example.com>', to: ['a@example.com'], subject: 's', text: 't', html: '<p>h</p>', reply_to: 'help@example.com' });
  });
  it('a refusal (bad address, bad key) is not retried; busy or down is', async () => {
    await assert.rejects(fake(422, { message: 'invalid to' }).send(msg, { key: 'k' }), (e) => e.permanent === true && /422/.test(e.message));
    await assert.rejects(fake(429, {}).send(msg, { key: 'k' }), (e) => e.permanent === false);
    await assert.rejects(fake(503, {}).send(msg, { key: 'k' }), (e) => e.permanent === false);
  });
});

const ok = !!process.env.DATABASE_WORKER_URL;
describe('outbox', { skip: !ok && 'set DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let worker;
  before(() => { worker = connect(process.env.DATABASE_WORKER_URL, { max: 4 }); });
  after(async () => { await worker?.end(); });

  const queue = async (type, payload) => (await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
    values (${type}, 'test', ${randomUUID()}, ${worker.json(payload)}) returning id`)[0].id;
  const row = async (id) => (await worker`select * from sys.outbox where id = ${id}`)[0];
  const soon = (s = 600) => new Date(Date.now() + s * 1000).toISOString();
  const quiet = { warn: () => {}, error: () => {} };
  /* other tests leave email rows too: each test answers only for its own addresses, and sends the rest as normal */
  const outboxWith = (mine) => createOutbox({ worker, log: quiet, batch: 50, senders: { 'email.': async (m, ctx) => (mine[m.to] ? mine[m.to](m, ctx) : 'other') } });
  /* every round until nothing is due: with no email key nothing sends while testing, so the API tests leave more
     rows waiting than one round of 50 takes, and a test's own row (the newest) would be left for a later round */
  const drain = async (box) => { const all = []; for (let res; (res = await box.once()).length;) all.push(...res); return all; };

  it('sends what is due, records it as sent, and keeps no working code', async () => {
    const to = `sent-${Date.now()}@example.com`;
    const id = await queue('email.sign_in_code', { to, code: '135790', expiresAt: soon() });
    let got;
    const res = await drain(outboxWith({ [to]: async (m, ctx) => { got = { m, ctx }; return 'em_9'; } }));
    assert.deepEqual(res.find((r) => r.id === id), { id, result: 'sent' });
    assert.match(got.m.subject, /135790/);
    assert.equal(got.ctx.key, `chounngang-outbox-${id}`);
    const r = await row(id);
    assert.ok(r.publishedAt);
    assert.equal(r.payload.code, undefined);
    assert.equal(r.payload.sentId, 'em_9');
    const pinId = await queue('email.booking_confirmed', { to, ref: '0000.000.000', pin: '1234', shop: { name: 'x', area: 'y', phone: '1', open: '08:00', close: '20:00' },
      pickAt: soon(86400), returnAt: soon(172800), days: 1, items: [], addons: [], total: 0 });
    await drain(outboxWith({ [to]: async () => 'em_10' }));
    assert.equal((await row(pinId)).payload.pin, undefined);   // no PIN kept once emailed
    assert.equal(r.attempts, 1);
  });

  it('a failure is tried again later, not at once', async () => {
    const to = `retry-${Date.now()}@example.com`;
    const id = await queue('email.sign_in_code', { to, code: '111111', expiresAt: soon() });
    const box = outboxWith({ [to]: async () => { throw new Error('Resend 503'); } });
    assert.equal((await drain(box)).find((r) => r.id === id).result, 'retry');
    const r = await row(id);
    assert.equal(r.publishedAt, null);
    assert.equal(r.lastError, 'Resend 503');
    assert.equal(r.payload.code, '111111');   // still needed for the next try
    assert.ok(r.nextAttemptAt > new Date(Date.now() + 5000));
    assert.equal((await drain(box)).find((x) => x.id === id), undefined);   // not due yet
  });

  it('a refusal is given up at once, and so is a code that has already expired', async () => {
    const to = `refused-${Date.now()}@example.com`;
    const refused = await queue('email.sign_in_code', { to, code: '222222', expiresAt: soon() });
    const expired = await queue('email.sign_in_code', { to: `late-${to}`, code: '333333', expiresAt: soon(-1) });
    let sentLate = false;
    const res = await drain(outboxWith({
      [to]: async () => { throw Object.assign(new Error('Resend 422 invalid to'), { permanent: true }); },
      [`late-${to}`]: async () => { sentLate = true; },
    }));
    assert.equal(res.find((r) => r.id === refused).result, 'failed');
    assert.equal(res.find((r) => r.id === expired).result, 'expired');
    assert.equal(sentLate, false);
    for (const id of [refused, expired]) {
      const r = await row(id);
      assert.equal(r.attempts, MAX_ATTEMPTS);
      assert.equal(r.publishedAt, null);
      assert.equal(r.payload.code, undefined);
    }
  });

  it('events with no sender wait (no SMS provider yet)', async () => {
    const id = await queue('sms.sign_in_code', { to: '+66800000999', code: '444444', expiresAt: soon() });
    await outboxWith({}).once();
    const r = await row(id);
    assert.equal(r.attempts, 0);
    assert.equal(r.publishedAt, null);
  });

  it('two senders at once send each email once', async () => {
    const stamp = Date.now();
    const tos = Array.from({ length: 6 }, (_, i) => `pair-${stamp}-${i}@example.com`);
    for (const to of tos) await queue('email.sign_in_code', { to, code: '555555', expiresAt: soon() });
    const sent = [];
    const mine = Object.fromEntries(tos.map((to) => [to, async () => { sent.push(to); await new Promise((r) => setTimeout(r, 20)); }]));
    await Promise.all([outboxWith(mine).once(), outboxWith(mine).once()]);
    assert.deepEqual([...sent].sort(), [...tos].sort());
  });

  it('runs on its own once started, and sends at once when nudged', async () => {
    const to = `nudge-${Date.now()}@example.com`;
    let resolveSent;
    const sentNow = new Promise((r) => { resolveSent = r; });
    const box = createOutbox({ worker, log: quiet, every: 60_000, senders: { 'email.': async (m) => { if (m.to === to) resolveSent(Date.now()); } } }).start();
    await new Promise((r) => setTimeout(r, 300));   // the first round finds nothing of ours
    const queuedAt = Date.now();
    await queue('email.sign_in_code', { to, code: '666666', expiresAt: soon() });
    box.nudge();
    const at = await Promise.race([sentNow, new Promise((r) => setTimeout(() => r(null), 5000))]);
    await box.stop();
    assert.ok(at && at - queuedAt < 3000, 'sent well before the next 60-second look');
  });
});
