/* A shop nobody has reviewed yet, on the pages search engines read (C-1214): the words of its card in the search results, and no
   score anywhere, the data for Google included. Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SKIP, world } from './hold-world.js';

const WORDS = { th: 'ยังไม่มีรีวิว', en: 'No reviews yet', zh: '暂无评价' };
let w, shop;
before(async () => { if (!SKIP) { w = await world(); shop = await w.newShop(); } });
after(() => w?.close());

test('no reviews, no score: destination, district and shop pages in every language', { skip: SKIP }, async () => {
  const get = async (path) => { const r = await w.app.request(path); assert.equal(r.status, 200, path); return r.text(); };
  const zero = (html, path) => { assert.doesNotMatch(html, /(?<![\d.])0\.0(?![\d.])/, path); assert.doesNotMatch(html, /"(ratingValue|reviewCount)":\s*"?0/, path); };
  const [{ slug: city }] = await w.owner`select slug from core.cities where id = ${shop.cityId}`.catch(() => w.owner`select slug from catalog.cities where id = ${shop.cityId}`);
  for (const [l, words] of Object.entries(WORDS)) {
    const html = await get(`/${l}/rent/${city}`), at = html.indexOf(`<a href="/${l}/shop/${shop.slug}"`);
    assert.ok(at > 0, 'the shop is listed'); assert.ok(html.slice(at, at + 400).split('<br>')[0].includes(words), html.slice(at, at + 400)); zero(html, `/${l}/rent/${city}`);
    const subs = [...new Set([...html.matchAll(new RegExp(`href="(/${l}/rent/${city}/[^"#?]+)"`, 'g'))].map((m) => m[1]))];
    assert.ok(subs.length, 'districts and places are linked');
    let seen = 0;
    for (const p of subs) { const sub = await get(p); zero(sub, p); if (sub.includes(`/shop/${shop.slug}"`)) { seen++; assert.ok(sub.includes(words), p); } }
    assert.ok(seen, 'the shop is on a district or place page');
    const own = await get(`/${l}/shop/${shop.slug}`);
    assert.ok(own.includes(`<b>${words}</b>`)); zero(own, 'shop'); assert.doesNotMatch(own, /aggregateRating/);
  }
});
