/* The pages search engines read (server/seo.js), against the demo seed. Skipped without DATABASE_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { forgetSettings } from '../lib/settings.js';
import { PAY } from '../../src/pay-words.js';
import { REFUND_TIME } from '../../src/data/refund-time.js';

const ok = process.env.DATABASE_URL;
const SITE = 'https://easyrent.example';
const TEMPLATE = () => '<!doctype html>\n<html lang="th">\n<head>\n  <title>old</title>\n  <meta name="description" content="old">\n</head>\n<body>\n  <div id="app"></div>\n  <script type="module" src="/main.js"></script>\n</body>\n</html>';

describe('pages for search engines', { skip: !ok && 'set DATABASE_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, app;
  /* the shops' own tables are closed to the back office's role: as the owner of the test database (as in hold-world.js) */
  const asOwner = () => { const u = new URL(process.env.DATABASE_ADMIN_URL); u.username = 'postgres'; u.password = ''; return connect(u.href, { max: 1 }); };
  const get = async (path) => { const r = await app.request(path); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };
  const tag = (html, re) => html.match(re)?.[1];
  const ld = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

  before(() => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    app = createApp({ sql, auth: null, siteUrl: SITE, template: TEMPLATE, log: { error: () => {} } });
  });
  after(async () => { await sql?.end(); });

  it('a shop page has its own title, description, canonical, languages, text and structured data', async () => {
    const r = await get('/en/shop/nimman-wheels');
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/html/);
    assert.equal(tag(r.text, /<html lang="([^"]+)"/), 'en');
    assert.equal(tag(r.text, /<title>([^<]+)/), 'Nimman Wheels: motorbike rental in Chiang Mai · KickRent');
    assert.equal((r.text.match(/<title>/g) || []).length, 1, 'the template’s own title is replaced');
    assert.match(tag(r.text, /<meta name="description" content="([^"]+)"/), /Nimmanhaemin, Chiang Mai: 6 models from ฿\d+\/day/);
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/en/shop/nimman-wheels`);
    assert.match(r.text, /hreflang="th" href="https:\/\/easyrent\.example\/th\/shop\/nimman-wheels"/);
    assert.match(r.text, /hreflang="x-default" href="https:\/\/easyrent\.example\/en\/shop\/nimman-wheels"/);
    assert.match(r.text, /<div id="app"><main class="cn-ssr">[\s\S]*<h1>Nimman Wheels<\/h1>/);
    assert.match(r.text, /<b>Honda Scoopy i<\/b> · Scooter · 110 cc/);
    assert.match(r.text, /src="\/main\.js"/, 'the app still starts');
    assert.doesNotMatch(r.text, /name="robots"/);
    const business = ld(r.text).find((x) => x['@type'] === 'AutoRental');
    assert.equal(business.name, 'Nimman Wheels');
    assert.equal(business.aggregateRating.bestRating, 10);
    assert.ok(business.aggregateRating.reviewCount > 0);
    assert.equal(ld(r.text).find((x) => x['@type'] === 'BreadcrumbList').itemListElement.length, 3);
  });

  it('the Thai page of the same shop is in Thai', async () => {
    const r = await get('/th/shop/nimman-wheels');
    assert.equal(tag(r.text, /<html lang="([^"]+)"/), 'th');
    assert.equal(tag(r.text, /<title>([^<]+)/), 'นิมมาน วีลส์ เช่ามอเตอร์ไซค์เชียงใหม่ · KickRent');
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/th/shop/nimman-wheels`);
  });

  it('a destination lists its shops with links to their pages, and its common questions', async () => {
    const r = await get('/en/rent/chiang-mai');
    assert.equal(r.status, 200);
    assert.match(tag(r.text, /<title>([^<]+)/), /^Motorbike rental in Chiang Mai: 3 shops from ฿\d+\/day · KickRent$/);
    for (const s of ['nimman-wheels', 'oldcity-riders', 'doi-bigbike']) assert.match(r.text, new RegExp(`href="/en/shop/${s}"`));
    const data = ld(r.text);
    assert.equal(data.find((x) => x['@type'] === 'ItemList').itemListElement.length, 3);
    assert.ok(data.find((x) => x['@type'] === 'FAQPage').mainEntity.length >= 2);
    assert.doesNotMatch(r.text, /name="robots"/, 'enough bikes to be indexed');
  });

  it('a destination with no shops yet (launch day) says so instead of "0 shops from /day", and stays out of search', { skip: !process.env.DATABASE_ADMIN_URL && 'set DATABASE_ADMIN_URL' }, async () => {
    const adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });
    const [city] = await adminDb`insert into catalog.cities (code, slug, name_th, name_en, centre_name_th, centre_name_en, centre_point, sort_order)
      values ('zzt', 'test-empty', 'เมืองทดสอบ', 'Test Town', 'กลางเมือง', 'Town centre', 'POINT(100.5 13.7)'::geography, 99) returning id`;
    try {
      const r = await get('/en/rent/test-empty');
      assert.equal(r.status, 200);
      assert.equal(tag(r.text, /<title>([^<]+)/), 'Motorbike rental in Test Town · KickRent');
      assert.match(tag(r.text, /<meta name="description" content="([^"]+)"/), /^Rental shops in Test Town are joining/);
      assert.match(r.text, /No rental shop in Test Town takes bookings yet/);
      assert.ok(r.text.includes(PAY.en.rule)); assert.doesNotMatch(r.text, /\d+ hours before/, 'no hours without a shop to ask');
      assert.doesNotMatch(r.text, /\b0 shops|from \/day|฿0|<h2>Rental shops in Test Town/);
      assert.match(r.text, /<meta name="robots" content="noindex, follow">/);
      const faq = ld(r.text).find((x) => x['@type'] === 'FAQPage').mainEntity.map((q) => q.name);
      assert.ok(!faq.some((q) => /How much does it cost/.test(q)), 'no price question without a price');
      const th = await get('/th/rent/test-empty');
      assert.match(th.text, /ยังไม่มีร้านเช่าในเมืองทดสอบที่เปิดรับจอง/);
      assert.doesNotMatch(th.text, /0 ร้าน/);
      /* linked from the home pages all the same, so it is found before its first shop */
      for (const p of ['/', '/th']) assert.match((await get(p)).text, /<li><a href="\/th\/rent\/test-empty">เช่ามอเตอร์ไซค์เมืองทดสอบ<\/a><\/li>/, p);
    } finally {
      await adminDb`update catalog.cities set archived_at = now() where id = ${city.id}`;
      await adminDb.end();
    }
  });

  it('English uses the singular for one shop', async () => {
    assert.match(tag((await get('/en/rent/krabi')).text, /<title>([^<]+)/), /: 1 shop from/);
  });

  it('the home page of a language links to every destination', async () => {
    const r = await get('/th');
    assert.equal(r.status, 200);
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/th`);
    assert.equal((r.text.match(/href="\/th\/rent\//g) || []).length, 8);
  });

  it('the address / is a short page in both languages with the way in to every destination, and the site\'s name for Google', async () => {
    const r = await get('/');
    assert.equal(r.status, 200);
    assert.equal((r.text.match(/<h1>/g) || []).length, 1);
    assert.equal(tag(r.text, /<title>([^<]+)/), 'จองรถมอเตอร์ไซค์เช่าทั่วไทย · Motorbike rentals across Thailand · KickRent');
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/`);
    for (const L of ['th', 'en']) { assert.match(r.text, new RegExp(`<a href="/${L}">`)); assert.equal((r.text.match(new RegExp(`href="/${L}/rent/`, 'g')) || []).length, 8); }
    assert.doesNotMatch(r.text, /\/zh|noindex/);
    assert.deepEqual(ld(r.text).map((x) => [x['@type'], x.name, x.url]), [['WebSite', 'KickRent', `${SITE}/`], ['Organization', 'KickRent', `${SITE}/`]]);
    assert.match(r.text, /จ่ายค่าจองออนไลน์ตอนจอง/); assert.match(r.text, /pay the booking fee online/); assert.match(r.text, /ยืนยันทันทีเมื่อจ่ายค่าจอง/);
    for (const L of ['th', 'en']) assert.match(r.text, new RegExp(`href="/${L}/help"`));
    assert.match(r.text, /src="\/main\.js"/, 'the app still starts');
    /* the three home pages name each other, and / for everyone else */
    for (const p of ['/', '/th', '/en']) {
      const t = (await get(p)).text;
      assert.deepEqual([...t.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => m.slice(1)), [['th', `${SITE}/th`], ['en', `${SITE}/en`], ['x-default', `${SITE}/`]], p);
      if (p !== '/') assert.equal(ld(t).length, 0, 'the site itself is described at / only');
    }
  });

  it('/ has the same security headers and caching as /th', async () => {
    const [a, b] = await Promise.all(['/', '/th'].map(async (p) => Object.fromEntries((await app.request(p)).headers)));
    assert.deepEqual(a, b);
    for (const p of ['/', '/th', '/en', '/th/rent/chiang-mai', '/th/rent/chiang-mai/nimmanhaemin', '/en/rent/chiang-mai/chiang-mai-airport', '/en/shop/nimman-wheels'])
      assert.equal((await app.request(p)).headers.get('cache-control'), 'no-cache', `${p}: a copy kept past a release would ask for files that are gone`);
    assert.equal(a['x-frame-options'], 'DENY');
  });

  it('without the database / is still the built page, not kept by anyone; the other pages say there is an error', async () => {
    const gone = connect('postgres://nobody@127.0.0.1:1/none', { max: 1 });
    const down = createApp({ sql: gone, auth: null, siteUrl: SITE, template: TEMPLATE, log: { error: () => {} } });
    try {
      const r = await down.request('/');
      assert.deepEqual([r.status, r.headers.get('cache-control'), await r.text()], [200, 'no-cache', TEMPLATE()]);
      assert.equal((await down.request('/th')).status, 500);
    } finally { await gone.end({ timeout: 0 }); }
  });

  it('an address with a / at the end goes to the one without it, for good', async () => {
    for (const [from, to] of [['/th/', '/th'], ['/en/rent/chiang-mai/', '/en/rent/chiang-mai'], ['/th/rent/chiang-mai/old-city/?a=1', '/th/rent/chiang-mai/old-city?a=1'], ['/en/shop/nimman-wheels//', '/en/shop/nimman-wheels']]) {
      const r = await app.request(from);
      assert.deepEqual([r.status, r.headers.get('location')], [301, to], from);
    }
    assert.equal((await app.request('/fr/')).status, 404);
  });

  it('a shop nobody has reviewed has no score anywhere; the others keep theirs', { skip: !process.env.DATABASE_ADMIN_URL && 'set DATABASE_ADMIN_URL' }, async () => {
    const adminDb = asOwner();
    const [was] = await adminDb`select review_score, review_count from shop.shops where slug = 'nimman-wheels'`;
    const line = (html) => html.match(/<li><a href="[^"]*\/shop\/nimman-wheels">.*?<\/li>/s)[0];
    try {
      /* never reviewed (null), and a 0 left behind: both are "no reviews" */
      for (const score of [null, 0]) {
        await adminDb`update shop.shops set review_score = ${score}, review_count = 0 where slug = 'nimman-wheels'`;
        for (const [L, words] of [['th', /คะแนน|รีวิว/], ['en', /rated|review/i], ['zh', /评价|分/]]) {
          for (const p of ['/rent/chiang-mai', '/rent/chiang-mai/nimmanhaemin', '/rent/chiang-mai/chiang-mai-airport']) assert.doesNotMatch(line((await get(`/${L}${p}`)).text), /\b0\.0\b|0 (รีวิว|review|条)/, L + p);
          const t = (await get(`/${L}/shop/nimman-wheels`)).text;
          assert.doesNotMatch(tag(t, /<meta name="description" content="([^"]+)"/), words, L);
          assert.doesNotMatch(t, /\b0\.0\b|aggregateRating/, L);
        }
      }
      assert.match((await get('/en/rent/chiang-mai')).text, /oldcity-riders"><b>[^<]+<\/b><\/a> · \d\.\d /);
    } finally {
      await adminDb`update shop.shops set review_score = ${was.reviewScore}, review_count = ${was.reviewCount} where slug = 'nimman-wheels'`;
      await adminDb.end();
    }
  });

  /* paying and cancelling (KickRent spec 3.3): the wording the team agreed, word for word */
  const RULE = 'ตอนจองจ่ายออนไลน์เฉพาะค่าจอง ค่าเช่าและมัดจำจ่ายที่ร้านตอนรับรถ ยกเลิกก่อนเวลาที่ร้านกำหนด ได้ค่าจองคืนเต็มจำนวน หลังจากนั้นหรือไม่มารับรถ ไม่คืนค่าจอง ถ้าร้านจัดรถให้ไม่ได้ ย้ายร้านโดยใช้ค่าจองเดิมหรือรับคืนเต็มจำนวนได้';
  const PAGES = ['/rent/chiang-mai', '/rent/chiang-mai/nimmanhaemin', '/rent/chiang-mai/chiang-mai-airport', '/rent/chiang-mai/arcade-bus-terminal', '/shop/nimman-wheels'];

  it('a destination, a district, a place and a shop say what is paid when and until when the booking fee comes back', async () => {
    assert.equal(PAY.th.rule, RULE);
    for (const L of ['th', 'en', 'zh']) for (const p of PAGES) {
      const { text } = await get(`/${L}${p}`);
      assert.ok(text.includes(PAY[L].rule), L + p);
      if (p.startsWith('/rent')) assert.equal(ld(text).find((x) => x['@type'] === 'FAQPage').mainEntity.filter((q) => q.acceptedAnswer.text.includes(PAY[L].rule)).length, 1, L + p);
      assert.match(text, { th: /มัดจำ ฿[\d,]+/, en: /[Dd]eposit (of )?฿[\d,]+/, zh: /押金 ?฿?[\d,]*|฿[\d,]+ 押金/ }[L], `${L}${p}: the deposit`);
      assert.doesNotMatch(text, /12 ?%/, 'the rate of the booking fee is not said');
      /* confirmed only once the booking fee is paid, wherever it is said */
      assert.doesNotMatch(text, /ยืนยันทันที(?!เมื่อจ่ายค่าจอง)|instant confirmation|confirmed at once|(?<!支付预订费后)即时确认/i, L + p);
    }
  });

  it('the free hours are those of the shops on the page: one number when they agree, else from the least to the most', async () => {
    const owner = asOwner(), before = await owner`select s.id, s.slug, s.cancel_notice_hours as h from shop.shops s join catalog.cities c on c.id = s.city_id where c.slug = 'chiang-mai' and s.status = 'active' and s.archived_at is null`;
    const set = async (hours) => { for (const s of before) await owner`update shop.shops set cancel_notice_hours = ${hours[s.slug] ?? 24} where id = ${s.id}`; };
    const says = async (p, words) => assert.ok((await get(p)).text.includes(words), `${p}: ${words}`);
    try {
      await set({});
      await says('/th/rent/chiang-mai', 'ยกเลิกฟรีได้ถึง 24 ชั่วโมงก่อนเวลารับรถ ตอนจองจ่ายออนไลน์');
      await says('/en/rent/chiang-mai/nimmanhaemin', 'You can cancel for free up to 24 hours before pick-up. When you book');
      await set({ 'nimman-wheels': 48, 'doi-bigbike': 72 });
      await says('/th/rent/chiang-mai', 'ยกเลิกฟรีได้ถึง 24 ชั่วโมง – 3 วันก่อนเวลารับรถ แล้วแต่ร้าน');
      await says('/en/rent/chiang-mai/chiang-mai-airport', 'up to 24 hours – 3 days before pick-up, depending on the shop.');
      await says('/th/rent/chiang-mai/nimmanhaemin', 'ยกเลิกฟรีได้ถึง 24–48 ชั่วโมงก่อนเวลารับรถ แล้วแต่ร้าน');   // the third shop is too far to be on this page
      await says('/th/shop/nimman-wheels', 'ยกเลิกฟรีได้ถึง 48 ชั่วโมงก่อนเวลารับรถ');
      await set({ 'nimman-wheels': 0 });
      await says('/en/shop/nimman-wheels', 'You can cancel for free until the pick-up time.');
    } finally { for (const s of before) await owner`update shop.shops set cancel_notice_hours = ${s.h} where id = ${s.id}`; await owner.end(); }
  });

  it('the deposit where some shops take none, or none does: on a destination, a district, a place and a shop', async () => {
    const owner = asOwner(), before = await owner`select s.id, s.slug, s.deposit_per_bike as d from shop.shops s join catalog.cities c on c.id = s.city_id where c.slug = 'chiang-mai' and s.status = 'active' and s.archived_at is null`;
    const set = async (d) => { for (const s of before) await owner`update shop.shops set deposit_per_bike = ${d[s.slug] ?? 0} where id = ${s.id}`; };
    const pages = ['/rent/chiang-mai', '/rent/chiang-mai/nimmanhaemin', '/rent/chiang-mai/chiang-mai-airport'];
    const about = (html) => ld(html).find((x) => x['@type'] === 'FAQPage').mainEntity.find((q) => /มัดจำเท่าไร|the deposit|押金多少/.test(q.name)).acceptedAnswer.text;
    try {
      await set({ 'nimman-wheels': 150000 });
      for (const p of pages) {
        assert.match(about((await get(`/th${p}`)).text), /เก็บมัดจำไม่เกิน ฿1,500 ต่อคัน.* บางร้านไม่เก็บมัดจำ$/, p);
        assert.match(about((await get(`/en${p}`)).text), /deposit of up to ฿1,500 per bike.* Some shops take no deposit\.$/, p);
        assert.match(about((await get(`/zh${p}`)).text), /最高 ฿1,500.*部分车行不收押金。$/, p);
      }
      await set({});
      for (const p of pages) assert.deepEqual([about((await get(`/th${p}`)).text), about((await get(`/en${p}`)).text)], [PAY.th.none, PAY.en.none], p);
      assert.ok((await get('/th/shop/nimman-wheels')).text.includes(PAY.th.noneShop));
    } finally { for (const s of before) await owner`update shop.shops set deposit_per_bike = ${s.d} where id = ${s.id}`; await owner.end(); }
  });

  it('a place or district without a shop keeps only the answers that need none', async () => {
    const owner = asOwner(), ids = (await owner`select s.id from shop.shops s join catalog.cities c on c.id = s.city_id where c.slug = 'krabi' and s.status = 'active' and s.archived_at is null`).map((x) => x.id);
    try {
      await owner`update shop.shops set status = 'suspended' where id = any(${ids}::uuid[])`;
      for (const p of ['/rent/krabi/krabi-airport', '/rent/krabi/ao-nang']) for (const L of ['th', 'en', 'zh']) {
        const faq = ld((await get(`/${L}${p}`)).text).find((x) => x['@type'] === 'FAQPage').mainEntity;
        assert.equal(faq.length, 2, `${L}${p}: paying and cancelling, and the licence`);
        for (const q of faq) assert.doesNotMatch(q.acceptedAnswer.text, /–|\b0\b|\{/, `${L}${p}`);
      }
    } finally { await owner`update shop.shops set status = 'active' where id = any(${ids}::uuid[])`; await owner.end(); }
  });

  it('questions in Thai only: /th/help is found and points to no English page; the foot of the app is told', async () => {
    const owner = asOwner(), rows = await owner`select id, question_en, answer_en, question_zh, answer_zh from content.faqs where status = 'published' and archived_at is null`;
    const api = createApp({ sql, auth: { api: { getSession: async () => null } }, siteUrl: SITE, template: TEMPLATE, log: { error: () => {} } });
    const help = async () => (await (await api.request('/api/settings')).json()).help;
    try {
      assert.equal((await help()).en, true); assert.ok((await help()).codes.includes('passport'));
      await owner`update content.faqs set question_en = null, answer_en = null, question_zh = null, answer_zh = null where id = any(${rows.map((x) => x.id)}::uuid[])`;
      const { status, text } = await get('/th/help'), map = (await get('/sitemap.xml')).text;
      assert.equal(status, 200); assert.equal((await get('/en/help')).status, 404);
      assert.deepEqual([...text.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => m.slice(1)), [['th', `${SITE}/th/help`], ['x-default', `${SITE}/th/help`]]);
      assert.match(map, /<loc>https:\/\/easyrent\.example\/th\/help<\/loc>/); assert.doesNotMatch(map, /\/en\/help/);
      assert.equal((await help()).en, false);
      await owner`update content.faqs set status = 'draft' where id = any(${rows.map((x) => x.id)}::uuid[])`;
      assert.deepEqual(await help(), { codes: [], en: false });
    } finally { for (const x of rows) await owner`update content.faqs set status = 'published', question_en = ${x.questionEn}, answer_en = ${x.answerEn}, question_zh = ${x.questionZh}, answer_zh = ${x.answerZh} where id = ${x.id}`; await owner.end(); }
  });

  it('a shop selling a plan without free cancellation, should one be opened again: the text is left out', async () => {
    const was = process.env.SELL_PLANS;
    try {
      process.env.SELL_PLANS = 'nonref';
      const [shop] = await sql`select s.slug from shop.shops s join shop.rate_plans p on p.shop_id = s.id where p.free_cancel_hours is null and p.is_active and p.archived_at is null and s.status = 'active' limit 1`;
      assert.ok(shop, 'the demo has such a plan');
      const { text } = await get(`/th/shop/${shop.slug}`);
      assert.ok(!text.includes(RULE)); assert.match(text, /แพ็กเกจยืดหยุ่นยกเลิกฟรีก่อนเวลารับรถ \d+ ชั่วโมง/);
    } finally { if (was === undefined) delete process.env.SELL_PLANS; else process.env.SELL_PLANS = was; }
  });

  it('the help page has every published question, its own address in each language, and links to it', async () => {
    const faqs = await sql`select question_th, question_en from content.faqs where status = 'published' and archived_at is null and (shows_when is null or shows_when = 'payments_off')`;
    for (const [L, other] of [['th', 'en'], ['en', 'th']]) {
      const { status, text } = await get(`/${L}/help`);
      assert.equal(status, 200);
      assert.equal(tag(text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/${L}/help`);
      assert.ok(text.includes(`hreflang="${other}" href="${SITE}/${other}/help"`));
      const page = ld(text).find((x) => x['@type'] === 'FAQPage').mainEntity;
      assert.deepEqual(page.map((q) => q.name).sort(), faqs.map((f) => (L === 'th' ? f.questionTh : f.questionEn)).sort());
      for (const q of page) assert.doesNotMatch(q.acceptedAnswer.text, /\]\(|\{[a-z_.]+\}/, 'no markup, no setting left unfilled');
      assert.equal((text.match(/<h3>/g) || []).length, faqs.length);
      /* how long a refund takes comes from the one place it is written, in the page and in what search engines read */
      assert.equal(text.split(REFUND_TIME[L].slice(0, 30)).length, 3, L); assert.ok(page.some((q) => q.acceptedAnswer.text === REFUND_TIME[L]), L);
      assert.doesNotMatch(text, /noindex|\{booking\./);
      assert.match(text, /href="https:\/\/easyrent\.example\/partner\/#\/join"/);
      for (const p of [`/${L}`, `/${L}/rent/chiang-mai`, `/${L}/rent/chiang-mai/old-city`, `/${L}/shop/nimman-wheels`]) assert.match((await get(p)).text, new RegExp(`href="/${L}/help"`), p);
    }
    const map = (await get('/sitemap.xml')).text;
    assert.match(map, /<loc>https:\/\/easyrent\.example\/th\/help<\/loc>/); assert.match(map, /<loc>https:\/\/easyrent\.example\/en\/help<\/loc>/);
    assert.match((await get('/zh/help')).text, /<meta name="robots" content="noindex, follow">/);
    assert.equal((await app.request('/en/help/')).headers.get('location'), '/en/help');
  });

  it('with no published question there is no help page, no link to it and no line in the sitemap; without the database it is an error', async () => {
    const owner = asOwner(), ids = (await owner`select id from content.faqs where status = 'published' and archived_at is null`).map((x) => x.id);
    try {
      await owner`update content.faqs set status = 'draft' where id = any(${ids}::uuid[])`;
      const r = await get('/th/help');
      assert.equal(r.status, 404); assert.match(r.text, /noindex/); assert.match(r.text, /<a href="\/th">/);
      for (const p of ['/', '/th', '/en/rent/chiang-mai', '/sitemap.xml']) assert.doesNotMatch((await get(p)).text, /\/help/, p);
    } finally { await owner`update content.faqs set status = 'published' where id = any(${ids}::uuid[])`; await owner.end(); }
    const gone = connect('postgres://nobody@127.0.0.1:1/none', { max: 1 });
    try { assert.equal((await createApp({ sql: gone, auth: null, siteUrl: SITE, template: TEMPLATE, log: { error: () => {} } }).request('/th/help')).status, 500); } finally { await gone.end({ timeout: 0 }); }
  });

  it('every page has a picture for a shared link', async () => {
    for (const p of ['/', '/th', '/en']) assert.equal(tag((await get(p)).text, /<meta property="og:image" content="([^"]+)"/), `${SITE}/og-home.jpg`, p);
    for (const p of ['/th/rent/chiang-mai', '/th/rent/chiang-mai/nimmanhaemin', '/en/rent/chiang-mai/chiang-mai-airport']) assert.match(tag((await get(p)).text, /<meta property="og:image" content="([^"]+)"/), /\/photos\/places\/cnx-1\.jpg$/, p);
  });

  it('links to districts end without a comma, and shops that bring the bike are counted only where there are some', async () => {
    assert.match((await get('/en/rent/chiang-mai')).text, />Motorbike rental in Nimmanhaemin<\/a>/);
    for (const p of ['/en/rent/chiang-mai', '/th/rent/chiang-mai', '/zh/rent/chiang-mai', '/en/rent/chiang-mai/old-city']) assert.doesNotMatch((await get(p)).text, /[,，]\s*<\/a>/, p);
    assert.doesNotMatch((await get('/en/rent/chiang-mai/chiang-mai-airport')).text, /\b0 shops/);   // none there offers it
    assert.doesNotMatch((await get('/th/rent/chiang-mai/chiang-mai-airport')).text, /<p>0 ร้าน/);
    assert.match((await get('/en/rent/phuket/phuket-airport')).text, /<p>[1-9]\d* shops? offer/);
  });

  it('an unknown shop or destination is a 404 that is not indexed', async () => {
    for (const p of ['/en/shop/no-such-shop', '/th/rent/atlantis']) {
      const r = await get(p);
      assert.equal(r.status, 404, p);
      assert.match(r.text, /<meta name="robots" content="noindex/);
    }
    assert.equal((await get('/fr/shop/nimman-wheels')).status, 404);
  });

  /* districts and places (0020): their own pages under the destination */
  it('a district lists the shops within 3 km, nearest first, with its tips and questions', async () => {
    const r = await get('/th/rent/chiang-mai/nimmanhaemin');
    assert.equal(r.status, 200);
    assert.equal(tag(r.text, /<h1>([^<]+)/), 'เช่ามอเตอร์ไซค์ย่านนิมมานเหมินท์ เชียงใหม่');
    assert.match(tag(r.text, /<title>([^<]+)/), /^เช่ามอเตอร์ไซค์ย่านนิมมานเหมินท์ เชียงใหม่ \d+ ร้าน เริ่มต้น ฿\d+\/วัน · KickRent$/);
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/th/rent/chiang-mai/nimmanhaemin`);
    assert.match(r.text, /hreflang="en" href="https:\/\/easyrent\.example\/en\/rent\/chiang-mai\/nimmanhaemin"/);
    assert.ok(r.text.indexOf('href="/th/shop/nimman-wheels"') < r.text.indexOf('href="/th/shop/oldcity-riders"'), 'nearest first');
    assert.doesNotMatch(r.text, /href="\/th\/shop\/doi-bigbike"/, 'over 3 km away');
    assert.match(r.text, /One Nimman/, 'the published tip');
    assert.match(r.text, /นิมมาน วีลส์ · ตรวจแล้ว/);
    const data = ld(r.text);
    const crumbs = data.find((x) => x['@type'] === 'BreadcrumbList').itemListElement;
    assert.deepEqual(crumbs.map((x) => x.name), ['KickRent', 'เช่ามอเตอร์ไซค์เชียงใหม่', 'นิมมานเหมินท์']);
    assert.equal(data.find((x) => x['@type'] === 'ItemList').itemListElement[0].url, `${SITE}/th/shop/nimman-wheels`);
    assert.ok(data.find((x) => x['@type'] === 'FAQPage'));
    assert.equal(data.find((x) => x['@type'] === 'Place').geo.latitude > 18, true);
    assert.doesNotMatch(r.text, /name="robots"/);
  });

  it('an airport page lists the nearest shops in a straight line, as an Airport', async () => {
    const r = await get('/en/rent/chiang-mai/chiang-mai-airport');
    assert.equal(r.status, 200);
    assert.equal(tag(r.text, /<h1>([^<]+)/), 'Motorbike rental near Chiang Mai Airport (CNX)');
    assert.match(tag(r.text, /<title>([^<]+)/), /^Motorbike rental near Chiang Mai Airport \(CNX\): nearest shop [\d.]+ km, from ฿\d+\/day · KickRent$/);
    assert.match(r.text, /in a straight line/);
    const airport = ld(r.text).find((x) => x['@type'] === 'Airport');
    assert.equal(airport.iataCode, 'CNX');
    assert.equal(airport.containedInPlace.name, 'Chiang Mai');
    assert.equal(ld(r.text).find((x) => x['@type'] === 'BreadcrumbList').itemListElement.length, 3);
    assert.equal(ld(r.text).find((x) => x['@type'] === 'ItemList').itemListElement.length, 3);
    assert.equal((await get('/en/rent/chiang-mai/patong')).status, 404, 'a district of another destination');
    assert.equal((await get('/en/rent/atlantis/old-city')).status, 404);
  });

  it('a destination links to its districts and places', async () => {
    const r = await get('/th/rent/chiang-mai');
    for (const p of ['nimmanhaemin', 'old-city', 'chang-khlan', 'chiang-mai-airport', 'arcade-bus-terminal']) assert.match(r.text, new RegExp(`href="/th/rent/chiang-mai/${p}"`));
    assert.match(r.text, /dlt\.go\.th/, 'the city tip with its official source');
  });

  it('the Chinese pages exist but stay out of search until a translator has checked them', async () => {
    for (const p of ['/zh', '/zh/rent/chiang-mai', '/zh/rent/chiang-mai/nimmanhaemin', '/zh/shop/nimman-wheels']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.equal(tag(r.text, /<html lang="([^"]+)"/), 'zh-Hans', p);
      assert.match(r.text, /<meta name="robots" content="noindex, follow">/, p);
    }
    assert.equal(tag((await get('/zh/rent/chiang-mai')).text, /<h1>([^<]+)/), '清迈摩托车租赁');
    assert.doesNotMatch((await get('/th/rent/chiang-mai')).text, /hreflang="zh-Hans"/, 'no page points to the draft');
    assert.doesNotMatch((await get('/sitemap.xml')).text, /easyrent\.example\/zh/);
  });

  it('once seo.zh_reviewed is on, the Chinese pages are indexed, linked and in the sitemap', { skip: !process.env.DATABASE_ADMIN_URL && 'set DATABASE_ADMIN_URL' }, async () => {
    const adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });
    try {
      await adminDb`update sys.settings set value = 'true'::jsonb where key = 'seo.zh_reviewed'`;
      forgetSettings();
      const zh = await get('/zh/rent/chiang-mai/chiang-mai-airport');
      assert.doesNotMatch(zh.text, /name="robots"/);
      assert.match((await get('/th/shop/nimman-wheels')).text, /hreflang="zh-Hans" href="https:\/\/easyrent\.example\/zh\/shop\/nimman-wheels"/);
      assert.match((await get('/sitemap.xml')).text, /<loc>https:\/\/easyrent\.example\/zh\/shop\/nimman-wheels<\/loc>/);
    } finally {
      await adminDb`update sys.settings set value = 'false'::jsonb where key = 'seo.zh_reviewed'`;
      forgetSettings();
      await adminDb.end();
    }
  });

  it('the sitemap lists both languages of every page, and robots.txt points to it', async () => {
    const r = await get('/sitemap.xml');
    assert.match(r.type, /xml/);
    const shops = Number((await sql`select count(*)::int as n from shop.shops where status = 'active' and archived_at is null`)[0].n);
    assert.equal((r.text.match(/<loc>[^<]*\/shop\//g) || []).length, shops * 2);
    assert.match(r.text, /<loc>https:\/\/easyrent\.example\/th\/shop\/nimman-wheels<\/loc>.*hreflang="en" href="https:\/\/easyrent\.example\/en\/shop\/nimman-wheels"/);
    assert.match(r.text, /<loc>https:\/\/easyrent\.example\/en\/rent\/chiang-mai\/chiang-mai-airport<\/loc>/, 'districts and places with enough bikes');
    assert.match(r.text, /<loc>https:\/\/easyrent\.example\/<\/loc>.*hreflang="x-default" href="https:\/\/easyrent\.example\/"/);
    assert.match(r.text, /<loc>https:\/\/easyrent\.example\/guide\/<\/loc>/);
    const robots = await get('/robots.txt');
    assert.match(robots.text, /Disallow: \/api\//);
    assert.match(robots.text, /Sitemap: https:\/\/easyrent\.example\/sitemap\.xml/);
  });
});
