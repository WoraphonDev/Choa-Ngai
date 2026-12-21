/* The pages search engines read (server/seo.js), against the demo seed. Skipped without DATABASE_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { forgetSettings } from '../lib/settings.js';

const ok = process.env.DATABASE_URL;
const SITE = 'https://easyrent.example';
const TEMPLATE = () => '<!doctype html>\n<html lang="th">\n<head>\n  <title>old</title>\n  <meta name="description" content="old">\n</head>\n<body>\n  <div id="app"></div>\n  <script type="module" src="/main.js"></script>\n</body>\n</html>';

describe('pages for search engines', { skip: !ok && 'set DATABASE_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, app;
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
    assert.equal(tag(r.text, /<title>([^<]+)/), 'Nimman Wheels: motorbike rental in Chiang Mai · Easy Rent');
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
    assert.equal(tag(r.text, /<title>([^<]+)/), 'นิมมาน วีลส์ เช่ามอเตอร์ไซค์เชียงใหม่ · เช่าง่าย');
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/th/shop/nimman-wheels`);
  });

  it('a destination lists its shops with links to their pages, and its common questions', async () => {
    const r = await get('/en/rent/chiang-mai');
    assert.equal(r.status, 200);
    assert.match(tag(r.text, /<title>([^<]+)/), /^Motorbike rental in Chiang Mai: 3 shops from ฿\d+\/day · Easy Rent$/);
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
      assert.equal(tag(r.text, /<title>([^<]+)/), 'Motorbike rental in Test Town · Easy Rent');
      assert.match(tag(r.text, /<meta name="description" content="([^"]+)"/), /^Rental shops in Test Town are joining/);
      assert.match(r.text, /No rental shop in Test Town takes bookings yet/);
      assert.doesNotMatch(r.text, /\b0 shops|from \/day|฿0|<h2>Rental shops in Test Town/);
      assert.match(r.text, /<meta name="robots" content="noindex, follow">/);
      const faq = ld(r.text).find((x) => x['@type'] === 'FAQPage').mainEntity.map((q) => q.name);
      assert.ok(!faq.some((q) => /How much does it cost/.test(q)), 'no price question without a price');
      const th = await get('/th/rent/test-empty');
      assert.match(th.text, /ยังไม่มีร้านเช่าในเมืองทดสอบที่เปิดรับจอง/);
      assert.doesNotMatch(th.text, /0 ร้าน/);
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
    assert.match(tag(r.text, /<title>([^<]+)/), /^เช่ามอเตอร์ไซค์ย่านนิมมานเหมินท์ เชียงใหม่ \d+ ร้าน เริ่มต้น ฿\d+\/วัน · เช่าง่าย$/);
    assert.equal(tag(r.text, /<link rel="canonical" href="([^"]+)"/), `${SITE}/th/rent/chiang-mai/nimmanhaemin`);
    assert.match(r.text, /hreflang="en" href="https:\/\/easyrent\.example\/en\/rent\/chiang-mai\/nimmanhaemin"/);
    assert.ok(r.text.indexOf('href="/th/shop/nimman-wheels"') < r.text.indexOf('href="/th/shop/oldcity-riders"'), 'nearest first');
    assert.doesNotMatch(r.text, /href="\/th\/shop\/doi-bigbike"/, 'over 3 km away');
    assert.match(r.text, /One Nimman/, 'the published tip');
    assert.match(r.text, /นิมมาน วีลส์ · ตรวจแล้ว/);
    const data = ld(r.text);
    const crumbs = data.find((x) => x['@type'] === 'BreadcrumbList').itemListElement;
    assert.deepEqual(crumbs.map((x) => x.name), ['เช่าง่าย', 'เช่ามอเตอร์ไซค์เชียงใหม่', 'นิมมานเหมินท์']);
    assert.equal(data.find((x) => x['@type'] === 'ItemList').itemListElement[0].url, `${SITE}/th/shop/nimman-wheels`);
    assert.ok(data.find((x) => x['@type'] === 'FAQPage'));
    assert.equal(data.find((x) => x['@type'] === 'Place').geo.latitude > 18, true);
    assert.doesNotMatch(r.text, /name="robots"/);
  });

  it('an airport page lists the nearest shops in a straight line, as an Airport', async () => {
    const r = await get('/en/rent/chiang-mai/chiang-mai-airport');
    assert.equal(r.status, 200);
    assert.equal(tag(r.text, /<h1>([^<]+)/), 'Motorbike rental near Chiang Mai Airport (CNX)');
    assert.match(tag(r.text, /<title>([^<]+)/), /^Motorbike rental near Chiang Mai Airport \(CNX\): nearest shop [\d.]+ km, from ฿\d+\/day · Easy Rent$/);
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
    const robots = await get('/robots.txt');
    assert.match(robots.text, /Disallow: \/api\//);
    assert.match(robots.text, /Sitemap: https:\/\/easyrent\.example\/sitemap\.xml/);
  });
});
