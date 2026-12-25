/* What shops and the team read once the traveller pays the booking fee to the site (KickRent 3.4, 3.6), and the small bugs that
   went with it: contacts in the "my data" file (S-0419, C-0872), the fee apart from the rent in the report (A-0378), a new
   question published at once (รล-15), the shop's bell in its language, no email that asks for a reply (S-0601), that the
   customer paid without how much, and no address for a delivery that was taken out (ลค-03). */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { posesAsTeam } from '../lib/http.js';
import { render } from '../messages.js';
import { SKIP, world } from './hold-world.js';

const said = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const jsIn = (dir) => readdirSync(new URL(`../../${dir}`, import.meta.url), { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => `${dir}/${f}`);

describe('words and names', () => {
  it('C-0044 · nobody is called KickRent, however it is spaced; the old names stay taken', () => {
    for (const n of ['KickRent', 'kick rent', 'KICK  RENT', 'K i c k R e n t', 'kick-rent', 'Kick.Rent Team', 'คิกเรนท์', 'คิก เรนต์', 'Easy Rent', 'เช่าง่าย']) assert.equal(posesAsTeam(n), true, n);
    for (const n of ['Nick Brent', 'Kick Buttowski', 'Rick Rento', 'สมชาย ใจดี']) assert.equal(posesAsTeam(n), false, n);
  });
  it('S-0601 · no email asks for an answer to it, in either language; those that did name the help page', () => {
    assert.doesNotMatch(said('server/messages.js'), /ตอบกลับอีเมล|[Rr]eply to this email/);
    assert.doesNotMatch(said('src/apps/admin/pages/applications.js'), /ตอบกลับอีเมล/);
    const ctx = { siteUrl: 'http://x', shopUrl: 'http://x/partner/' }, p = { to: 'a@example.com', shopName: 'A', kind: 'closed', note: 'x', reasons: [] };
    for (const e of ['email.shop_suspended', 'email.shop_closing']) for (const lang of ['th', 'en']) for (const t of Object.values(render(e, { ...p, lang }, ctx)).slice(2)) assert.match(t, /http:\/\/x\/#\/help/, `${e} ${lang}`);
    const no = render('email.shop_application_rejected', p, ctx).text;
    assert.match(no, /partner\/#\/join/); assert.match(no, /#\/help/);
    assert.doesNotMatch(render('email.shop_suspended', { ...p, lang: 'en' }, ctx).text, /cancel if you must/);
  });
  it('รล-16 · no page reads the pressed button off its event after waiting for something', () => {
    for (const f of [...jsIn('src/apps'), 'src/login.js', 'src/reauth.js']) assert.doesNotMatch(said(f), /catch[^\n]*\.currentTarget\.|\} catch \([^)]*\) \{ e\.currentTarget/, f);
  });
  it('the sign-up page takes a new shop\'s own rate, and says nothing of the traveller\'s', () => {
    const page = said('src/apps/partner/pages/partner-join.js');
    assert.match(page, /new_shop\.commission_rate/); assert.doesNotMatch(page, /\bCOMMISSION\b|12 ?%/);
  });
});

describe('what the shop and the team are told', { skip: SKIP }, () => {
  let w, shop, other;
  before(async () => {
    w = await world(); shop = await w.newShop({ units: 6 }); other = await w.newShop({ units: 6 });
    await w.owner`update shop.shops set language = 'en', name_en = 'English Shop' where id = ${shop.id}`;
    await w.owner`insert into shop.shop_members (shop_id, user_id, role) select ${shop.id}, ${w.boss.id}, 'owner' where not exists (select 1 from shop.shop_members where shop_id = ${shop.id} and user_id = ${w.boss.id})`;
    await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per) values (${shop.id}, 'delivery', 'ส่งรถถึงที่พัก', 'Delivery', 0, 'rental')`;
  });
  after(() => w.close());
  const booked = async (tag, extra) => { const who = await w.newUser(tag), b = await w.hold(shop, who, extra), r = await w.pay(b.refNo, who); assert.equal(r.status, 200, r.text); return { who, ref: b.refNo, id: (await w.row(b.refNo)).id }; };
  const cancel = async (x) => { const r = await w.api(`/bookings/${x.ref}/cancel`, { token: x.who.token, method: 'POST', body: {} }); assert.equal(r.status, 200, r.text); };

  it('the "my data" file hides a number once the only booking is cancelled, as the chat does', async () => {
    const x = await booked('export');
    await w.api('/me/threads', { token: x.who.token, method: 'POST', body: { shop: shop.slug, body: 'สวัสดีครับ' } });
    const [{ id }] = await w.owner`select id from msg.threads where shop_id = ${shop.id} and customer_id = ${x.who.id}`;
    assert.equal((await w.shopApi(shop, `/threads/${id}/messages`, { method: 'POST', body: { body: 'โทร 081-234-5678 ได้เลย' } })).status, 201);
    const file = async () => w.api('/me/export', { token: x.who.token });
    const open = await file();
    assert.match(open.text, /081-234-5678/);
    assert.deepEqual(open.json.messages.map((m) => [m.threadId, m.shop, m.senderType]), [[id, shop.slug, 'guest'], [id, shop.slug, 'staff']].map((r, i) => [r[0], r[1], open.json.messages[i].senderType]));
    await cancel(x);
    const shut = await file();
    assert.doesNotMatch(shut.text, /081-?234-?5678/);
    assert.equal(shut.json.messages.length, 2);
  });

  it('A-0378 · the report has the fee apart from the rent; a refund comes off; a booking moved to another shop is counted once', async () => {
    const report = async (q = '') => (await w.adm(`/reports?range=3${q}`)).json, was = await report();
    const grew = (now, k) => Math.round(now.totals.fees[k] - was.totals.fees[k]);
    const kept = await booked('rep-kept'), back = await booked('rep-back'), moved = await booked('rep-moved');
    let now = await report();
    assert.deepEqual([Math.round(now.totals.value - was.totals.value), grew(now, 'collected'), grew(now, 'refunds'), grew(now, 'net')], [750, 90, 0, 90]);
    await cancel(back);
    assert.equal((await w.shopApi(shop, `/bookings/${moved.ref}/cannot-supply`, { method: 'POST', body: { reason: 'รถเสียก่อนวันรับ' } })).status, 200);
    const to = await w.api(`/bookings/${moved.ref}/move`, { token: moved.who.token, method: 'POST', body: { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] } });
    assert.equal(to.status, 201, to.text);
    assert.equal((await w.owner`select count(*)::int as n from booking.booking_fees where paid_at is not null and booking_id in (${moved.id}, (select id from booking.bookings where ref_no = ${to.json.booking.refNo}))`)[0].n, 2);   // both rows say paid
    now = await report();
    assert.deepEqual([grew(now, 'collected'), grew(now, 'refunds'), grew(now, 'net')], [90, 30, 60]);
    const add = (rows, k) => Math.round(rows.reduce((n, x) => n + x.fees[k], 0));
    for (const k of ['collected', 'refunds', 'net']) for (const rows of [now.months, now.byCity]) assert.equal(add(rows, k), Math.round(now.totals.fees[k]), k);
    /* booked before there was a fee: nothing, and nothing breaks */
    await w.owner`delete from booking.booking_fees where booking_id = ${kept.id}`;
    assert.deepEqual(grew(await report(), 'collected'), 60);
  });

  it('the shop sees that the customer paid the site, never how much; a booking from before the fee says nothing', async () => {
    const x = await booked('paid'), one = async () => (await w.shopApi(shop, `/bookings/${x.ref}`));
    const r = await one();
    assert.equal(r.json.booking.customerPaid, true);
    assert.doesNotMatch(r.text, /feeAmount|bookingFee|feePayment|payTotal|\b28000\b/);   // (3000 is this test shop's commission)
    assert.equal('customerPaid' in (await w.read(x.ref, x.who)), false);
    const mail = (await w.mails(x.id)).find((m) => m.eventType === 'email.shop_booking_new');
    const text = render(mail.eventType, mail.payload, { siteUrl: 'http://x', shopUrl: 'http://x/partner/' }).text;
    assert.match(text, /Booking fee: Paid by the customer to the site/); assert.doesNotMatch(text, /฿280/);
    assert.equal((await w.sql.begin(async (tx) => { await tx`select set_config('app.shop_id', ${other.id}, true)`; return tx`select booking.customer_paid(${x.id}) as ok`; }))[0].ok, false);   // another shop learns nothing
    await w.owner`delete from booking.booking_fees where booking_id = ${x.id}`;
    assert.equal((await one()).json.booking.customerPaid, false);
  });

  it('ลค-03 · the place to bring the bike goes to the shop only with the delivery booked', async () => {
    const without = await booked('nodel', { deliveryAddress: 'โรงแรมลับ 12', arrivalNote: 'TG 225' }), withIt = await booked('del', { addons: ['delivery'], deliveryAddress: 'โรงแรมลับ 12', arrivalNote: 'TG 225' });
    const row = async (x) => { const b = await w.row(x.ref); return [b.deliveryAddress, b.arrivalNote]; };
    assert.deepEqual(await row(without), [null, null]);
    assert.deepEqual(await row(withIt), ['โรงแรมลับ 12', 'TG 225']);
    const long = await w.book(shop, await w.newUser('long'), { addons: ['delivery'], deliveryAddress: 'ก'.repeat(301) });
    assert.deepEqual([long.status, long.json.issues.map((i) => i.path)], [422, ['deliveryAddress']]);   // the page says it at its field (ลค-05)
  });

  it('the bell the team rings is in the shop\'s language, as its email is', async () => {
    const x = await booked('bell');
    const r = await w.adm(`/bookings/${x.ref}/cancel`, { method: 'POST', body: { who: 'team', reason: 'other', detail: 'test only', fee: 'waive', waiveReason: 'test only', notifyGuest: false, notifyShop: true } });
    assert.ok([200, 201].includes(r.status), r.text);
    const bell = async (id) => (await w.owner`select title, body from core.notifications where shop_id = ${id} order by id desc limit 1`)[0];
    assert.match((await bell(shop.id)).title, /^Our team cancelled booking /);
    for (const [id, open, shut] of [[shop.id, /^English Shop is open again$/, /^English Shop is suspended for now$/], [other.id, /เปิดรับจองอีกครั้งแล้ว$/, /ถูกระงับชั่วคราว$/]]) {
      if (id === other.id) await w.owner`insert into shop.shop_members (shop_id, user_id, role) select ${id}, ${w.boss.id}, 'owner' where not exists (select 1 from shop.shop_members where shop_id = ${id} and user_id = ${w.boss.id})`;
      for (const [status, title] of [['suspended', shut], ['active', open]]) {
        const s = await w.adm(`/shops/${id}/status`, { method: 'PUT', body: { status, reason: 'ทดสอบภาษา' } });
        assert.equal(s.status, 200, s.text);
        assert.match((await bell(id)).title, title);
      }
    }
  });

  it('รล-15 · a new question can be published as it is made', async () => {
    const code = `new_q_${Date.now().toString(36)}`;
    const r = await w.adm('/faqs', { method: 'POST', body: { code, groupCode: 'booking', questionTh: 'คำถามใหม่ไหม', answerTh: 'ใช่ คำถามใหม่', publish: true, reason: 'ทดสอบเผยแพร่' } });
    assert.ok([200, 201].includes(r.status), r.text);
    const [q] = await w.owner`select status, published_at from content.faqs where code = ${code}`;
    assert.equal(q.status, 'published'); assert.ok(q.publishedAt);
    assert.ok((await w.api('/faqs')).json.faqs.some((f) => f.code === code));
    await w.owner`delete from content.faqs where code = ${code}`;
  });
});
