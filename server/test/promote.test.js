/* โปรโมตร้าน and ตอบอัตโนมัติ on the server (0029_promote_auto_reply.sql): the Preferred programme and its commission,
   sponsored places (bid, the search's sponsored list, views and clicks counted once per tab), and the inbox answering a
   traveller from the shop's facts. The demo shop is put back as it was at the end.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { autoAnswer, AUTO_ACK } from '../../src/data/auto-reply.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;

describe('the automatic answers', () => {
  const shop = { facilities: ['delivery', 'nopassport'], deposit: 2000, open: '08:00', close: '20:00', cancelHours: 24 };
  const T = (th, vars) => (vars ? th.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m) : th), money = (n) => `฿${n}`;
  it('answers from the shop\'s facts, and nothing for anything else', () => {
    assert.match(autoAnswer(shop, 'มัดจำเท่าไหร่คะ', T, money), /฿2000.*ไม่เก็บพาสปอร์ต/);
    assert.match(autoAnswer(shop, 'What time do you open?', T, money), /08:00–20:00/);
    assert.match(autoAnswer(shop, 'deliver to my hotel?', T, money), /ฟรี/);
    assert.equal(autoAnswer(shop, 'สวัสดีครับ', T, money), null);
    assert.ok(AUTO_ACK.length > 10);
  });
  it('answers fuel, distance, age, late returns, payment and languages from the shop\'s rules (defaults when it set none)', () => {
    const rules = { fuelPolicy: 'same', fuelPricePerQuarter: 4000, kmPerDay: 200, mayLeaveProvince: false, minAge: 20, minAgeBigBike: 23,
      lateGraceMinutes: 30, lateFeePerHour: 5000, lateFullDayHours: 4, payMethods: ['cash', 'wallet'], languages: ['th', 'zh'] };
    const own = { ...shop, rules };
    assert.match(autoAnswer(own, 'ต้องเติมน้ำมันคืนไหม', T, money), /ระดับน้ำมันเท่าตอนรับ.*฿40 ต่อ 1\/4 ถัง/);
    assert.match(autoAnswer(own, 'Is there a km limit?', T, money), /200 กม.*ภายในจังหวัด/);
    assert.match(autoAnswer(own, 'อายุ 19 เช่าได้ไหม', T, money), /20 ปี.*300 cc.*23 ปี/);
    assert.match(autoAnswer(own, 'what if I return late?', T, money), /30 นาที.*฿50\/ชม.*4 ชม/);
    assert.match(autoAnswer(own, 'จ่ายด้วยบัตรได้ไหม', T, money), /เงินสด, Alipay/);
    assert.match(autoAnswer(own, 'Do you speak Chinese?', T, money), /ไทย, 中文/);
    assert.match(autoAnswer(own, 'ต้องจ่ายมัดจำไหม', T, money), /มัดจำ ฿2000/);   // the deposit, not the ways to pay
    assert.match(autoAnswer(shop, 'fuel?', T, money), /เต็มถัง/);
    assert.match(autoAnswer({ ...shop, facilities: ['card', 'english'] }, 'can I pay by card', T, money), /บัตรเครดิต/);
    assert.match(autoAnswer(shop, 'อายุเท่าไหร่ถึงเช่าได้', T, money), /18 ปี.*21 ปี/);
  });
});

describe('โปรโมตร้าน and ตอบอัตโนมัติ', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, guest, nimman, saved, savedPromo;
  const call = async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const started = new Date();

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
    guest = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'reviewer1@example.com' } })).json.token;
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    [saved] = await worker`select is_preferred, commission_rate, auto_reply_enabled, review_score from shop.shops where id = ${nimman}`;
    [savedPromo] = await worker`select preferred_enabled, preferred_since, ads_enabled, bid_per_click from ads.shop_promotions where shop_id = ${nimman}`;
  });
  after(async () => {
    if (worker) {
      await worker`update shop.shops set is_preferred = ${saved.isPreferred}, commission_rate = ${saved.commissionRate}, auto_reply_enabled = ${saved.autoReplyEnabled},
                   review_score = ${saved.reviewScore} where id = ${nimman}`;
      await worker`update ads.shop_promotions set preferred_enabled = ${savedPromo.preferredEnabled}, preferred_since = ${savedPromo.preferredSince},
                   ads_enabled = ${savedPromo.adsEnabled}, bid_per_click = ${savedPromo.bidPerClick} where shop_id = ${nimman}`;
      /* the test's own views and clicks out of the shop's 30 days (no role may delete them); its messages stay, as in api.test.js */
      await worker`update ads.ad_events set created_at = created_at - interval '40 days' where shop_id = ${nimman} and created_at >= ${started}`;
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('shows the shop its promotion, and only to its staff', async () => {
    const r = await call('/partner/promote', { token: demo, shop: nimman });
    assert.equal(r.status, 200);
    assert.equal(typeof r.json.preferred, 'boolean');
    assert.ok(r.json.minScore > 0 && r.json.stats.days === 30);
    assert.equal((await call('/partner/promote', { token: guest, shop: nimman })).status, 403);
  });

  it('leaves and joins the Preferred programme, with the commission of the platform\'s settings', async () => {
    let r = await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { preferred: false } });
    assert.equal(r.status, 200);
    assert.equal(r.json.preferred, false);
    assert.equal(r.json.commissionRate, 0.12);
    r = await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { preferred: true } });
    assert.equal(r.json.preferred, true);
    assert.equal(r.json.commissionRate, 0.15);
    const [s] = await worker`select s.is_preferred, s.commission_rate, p.preferred_enabled from shop.shops s join ads.shop_promotions p on p.shop_id = s.id where s.id = ${nimman}`;
    assert.deepEqual([s.isPreferred, Number(s.commissionRate), s.preferredEnabled], [true, 0.15, true]);
    const [a] = await worker`select after from sys.audit_log where shop_id = ${nimman} and action = 'shop.promote' order by created_at desc limit 1`;
    assert.equal(a.after.preferred, true);
  });

  it('refuses the programme below the minimum score, and the shop cannot set its commission another way', async () => {
    await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { preferred: false } });
    await worker`update shop.shops set review_score = 7.0 where id = ${nimman}`;
    const r = await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { preferred: true } });
    assert.deepEqual([r.status, r.json.error], [409, 'score_too_low']);
    await worker`update shop.shops set review_score = ${saved.reviewScore} where id = ${nimman}`;
    /* the database refuses too, past the API */
    await assert.rejects(sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', (select id::text from core.users where email = 'reviewer1@example.com'), true), set_config('app.shop_id', ${nimman}, true)`;
      await tx`select ads.set_preferred(true)`;
    }));
  });

  it('sets the bid and sponsored places; the search lists the shop and counts a view once per tab', async () => {
    let r = await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { ads: true, bid: 2000 } });
    assert.deepEqual([r.json.ads, r.json.bid], [true, 2000]);
    assert.equal((await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { bid: 5 } })).status, 422);
    const day = new Date(Date.now() + (60 + 7) * 864e5).toISOString().slice(0, 10);
    const all = await call(`/search?from=${day}&to=${day}&pick=10:00&drop=18:00&all=1`);
    const city = await call(`/search?city=cnx&from=${day}&to=${day}&pick=10:00&drop=18:00`);
    for (const s of [all, city]) if (s.json.results.some((x) => x.slug === 'nimman-wheels' && !x.soldOut)) assert.equal(s.json.sponsored[0], 'nimman-wheels');   // the highest bid
    const session = 'test' + Math.random().toString(36).slice(2).padEnd(20, 'x');
    /* a view or click counts only with the token the search gave its place; a click only a second or more after (QA audit M1) */
    const shown = all.json.adTokens?.['nimman-wheels'] ?? city.json.adTokens?.['nimman-wheels'];
    assert.ok(shown, 'the search gives the sponsored place a token');
    const { adToken } = await import('../lib/ad-token.js');
    const earlier = adToken(process.env.BETTER_AUTH_SECRET, 'nimman-wheels', Date.now() - 5000);
    const ev = (kind, token = earlier, s = session) => call('/ads/events', { method: 'POST', body: { shop: 'nimman-wheels', kind, placement: 'search_inline', session: s, token } });
    assert.equal((await ev('view', '')).json.ok, false);   // no token: not counted
    assert.equal((await ev('click', adToken(process.env.BETTER_AUTH_SECRET, 'nimman-wheels'))).json.ok, false);   // clicked at the moment it was shown: not a person (a token of this moment: a slow machine may be a second past the search)
    assert.equal((await ev('click', adToken('someone-else', 'nimman-wheels', Date.now() - 5000))).json.ok, false);   // a token this server did not give
    assert.equal((await ev('view', shown)).json.ok, true);
    assert.equal((await ev('view', shown)).json.ok, false);   // the same tab within the hour
    /* a script making up a new tab id for each click: one paid click a day from its address */
    await ev('click', earlier, session); await ev('click', earlier, session + 'new');
    r = await call('/partner/promote', { token: demo, shop: nimman });
    assert.ok(r.json.stats.views >= 1 && r.json.stats.clicks >= 2);
    const costs = await worker`select cost from ads.ad_events where shop_id = ${nimman} and kind = 'click' and created_at >= ${started} order by id`;
    assert.deepEqual(costs.map((x) => Number(x.cost)).slice(-2), [2000, 0]);   // a second click from the same address is free, whatever tab id it says
    /* a burst of clicks is noted for the team once (FIX-05): forty from one address, one of them paid */
    for (let i = 0; i < 40; i += 1) await ev('click', earlier, `${session}-${i}`);
    const paid = await worker`select count(*)::int as n from ads.ad_events where shop_id = ${nimman} and kind = 'click' and cost > 0 and created_at >= ${started}`;
    assert.equal(paid[0].n, 1);
    const { adClickAlerts } = await import('../reminders.js');
    assert.equal(await adClickAlerts(worker), 1);
    assert.equal(await adClickAlerts(worker), 0);   // once an hour per shop
    await call('/partner/promote', { token: demo, shop: nimman, method: 'PUT', body: { ads: false } });
    assert.equal((await call('/ads/events', { method: 'POST', body: { shop: 'nimman-wheels', kind: 'view', placement: 'search_top', session: session + 'b', token: earlier } })).json.ok, false);
  });

  it('answers a traveller by itself when the shop turned it on', async () => {
    assert.equal((await call('/partner/auto-reply', { token: demo, shop: nimman, method: 'PUT', body: { on: true } })).json.on, true);
    assert.equal((await call('/partner/auto-reply', { token: demo, shop: nimman })).json.on, true);
    let r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'มัดจำเท่าไหร่คะ' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.autoReply.senderType, 'auto_reply');
    assert.match(r.json.autoReply.body, /มัดจำ ฿2,000 ต่อคัน/);
    r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'What time do you open?' } });
    assert.match(r.json.autoReply.body, /open/i);
    r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'Do you speak English?' } });
    assert.match(r.json.autoReply.body, /Our staff speak Thai, English/);   // the shop's own rules (shop.shop_rules), in English
    /* anything else: "a person answers soon", once in a while only */
    const first = (await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'สวัสดีครับ' } })).json.autoReply;
    const again = (await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'อยู่ไหมครับ' } })).json.autoReply;
    assert.ok(first === null || /พนักงาน/.test(first.body));
    assert.equal(again, null);
    /* the shop sees the traveller's messages waiting, with the automatic answers among them */
    const th = await call('/partner/threads?messages=1', { token: demo, shop: nimman });
    const mine = th.json.threads.find((t) => t.messages.some((m) => m.body === 'มัดจำเท่าไหร่คะ'));
    assert.ok(mine.messages.some((m) => m.senderType === 'auto_reply'));
    await call('/partner/auto-reply', { token: demo, shop: nimman, method: 'PUT', body: { on: false } });
    r = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'มัดจำเท่าไหร่คะ' } });
    assert.equal(r.json.autoReply, null);
  });
});
