/* After its JavaScript a page keeps the title and h1 the server sent (src/seo-titles.js): the app's own pages, loaded without
   a browser on the same API and database, against the server's HTML. One process per address language, as the app reads the
   language once. Skipped without DATABASE_URL. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { DISTRICT_KM, NEAREST_SHOPS } from '../../src/data/guides.js';

const APP = `
  import { createServer } from 'vite';
  import { createApp } from './server/app.js';
  import { connect } from './server/db.js';
  const L = process.argv[1], site = 'https://easyrent.example', sql = connect(process.env.DATABASE_URL, { max: 2 });
  const app = createApp({ sql, auth: { api: { getSession: async () => null }, methods: {} }, siteUrl: site, template: () => '<html lang="th"><head></head><body><div id="app"></div></body></html>' });
  const plain = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const sent = async (path) => { const r = await app.request(path), t = await r.text(); return { title: plain(t.match(/<title>([^<]*)/)[1]), h1: plain(t.match(/<h1>([^<]*)/)[1]), shops: (JSON.parse('[' + [...t.matchAll(/ld\\+json">(.*?)<\\/script>/gs)].map((m) => m[1]).join(',') + ']').find((x) => x['@type'] === 'ItemList')?.itemListElement ?? []).map((x) => x.url.split('/').at(-1)) }; };
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.location = new URL(site + '/' + L + '#/home'); globalThis.window = globalThis;
  globalThis.history = { state: null, replaceState() {} }; globalThis.addEventListener = () => {};
  const real = globalThis.fetch;
  globalThis.fetch = (u, o) => (String(u).startsWith('/api') ? app.request(String(u), { method: o?.method, headers: o?.headers, body: o?.body }) : real(u, o));
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  const page = async (p) => (await vite.ssrLoadModule('/src/apps/customer/pages/' + p + '.js')).default;
  const { REMOTE } = await vite.ssrLoadModule('/src/remote.js'), { fullTitle } = await vite.ssrLoadModule('/src/seo-titles.js'), { subFacts, subOf } = await vite.ssrLoadModule('/src/guides.js');
  const area = await page('area'), areaSub = await page('area-sub'), shop = await page('shop'), home = await page('home'), help = await page('help');
  const locs = [...(await (await app.request('/sitemap.xml')).text()).matchAll(/<loc>([^<]+)/g)].map((m) => new URL(m[1]).pathname);
  const paths = [...new Set([...locs.filter((p) => p.startsWith('/en/')).map((p) => p.replace('/en/', '/' + L + '/')), '/' + L, ...(L === 'zh' ? [] : ['/']), '/' + L + '/rent/krabi', '/' + L + '/rent/pai'])];
  const out = [];
  for (const path of paths) {
    const [, , kind, slug, sub] = path.split('/');
    globalThis.location = new URL(site + path);
    const def = !kind ? home : kind === 'help' ? help : kind === 'shop' ? shop : sub ? areaSub : area, route = { params: kind === 'shop' ? { shop: slug } : { slug, sub }, query: new URLSearchParams() };
    route.data = await def.load?.(route);
    const server = await sent(path);
    /* the shops a district or place lists, in order (a destination's own page has another order in the app) */
    out.push([path, server, { shops: sub ? subFacts(subOf(route.data, sub)).shops.map((x) => x.id) : server.shops, title: fullTitle(def.meta(route).title), h1: def.head(undefined, null, route).title }]);
  }
  /* a destination that is not there: the server's 404 and the app both say so */
  const lost = { params: { slug: 'no-such-city' }, query: new URLSearchParams() }; globalThis.location = new URL(site + '/' + L + '/rent/no-such-city');
  const gone = { status: (await app.request('/' + L + '/rent/no-such-city')).status, server: (await sent('/' + L + '/rent/no-such-city')).title, app: fullTitle(area.head(undefined, null, lost).title), body: area.body(undefined, null, lost) };
  await vite.close(); await sql.end();
  process.stdout.write('\\n' + JSON.stringify({ remote: REMOTE, out, gone }), () => process.exit(0));`;

describe('titles, headings and shops: the server and the app say the same', { skip: !process.env.DATABASE_URL && 'set DATABASE_URL (scripts/db/local-db.sh start)' }, () => {
  /* eight more shops in Chiang Mai: more than a place page lists, some outside a district's radius, two at one spot */
  const AT = [[98.9700, 18.7900], [98.9700, 18.7900], [98.9600, 18.7800], [98.9750, 18.7700], [98.9900, 18.7700], [99.0300, 18.8300], [99.0600, 18.8600], [98.9665, 18.8265]];
  let owner, sql, app, ids = [];
  before(async () => {
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = '';
    owner = connect(u.href, { max: 1 }); sql = connect(process.env.DATABASE_URL, { max: 2 });
    app = createApp({ sql, auth: { api: { getSession: async () => null } }, siteUrl: 'https://easyrent.example', log: { error: () => {} } });
    for (const [i, [lng, lat]] of AT.entries()) {
      const slug = `near-${i}`;
      const [s] = await owner`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, email, open_time, close_time, deposit_per_bike, commission_rate, status)
        select ${slug}, ${`ร้านใกล้ ${i}`}, ${`Near ${i}`}, city_id, area_name, ${`POINT(${lng} ${lat})`}::geography, '0899999999', ${`${slug}@example.com`}, '00:00', '23:59', 200000, 0.12, 'active' from shop.shops where slug = 'nimman-wheels' returning id`;
      ids.push(s.id);
      await owner`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days) values (${s.id}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', 24, 0)`;
      await owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${s.id}, id, 2, ${10000 + i * 1000} from catalog.bike_models where code = 'scoopy'`;
    }
  });
  after(async () => {
    if (ids.length) await owner`update shop.shops set status = 'closed', archived_at = now() where id = any(${ids}::uuid[])`;
    await owner?.end(); await sql?.end();
  });

  it('GET /api/guides/:city names only the shops each page lists, nearest first', async () => {
    const { districts, places } = await (await app.request('/api/guides/chiang-mai')).json();
    const [{ n }] = await owner`select count(*)::int as n from shop.shops s join catalog.cities c on c.id = s.city_id where c.slug = 'chiang-mai' and s.status = 'active' and s.archived_at is null`;
    assert.ok(n > NEAREST_SHOPS, `${n} shops`);
    for (const p of places) assert.equal(p.shops.length, NEAREST_SHOPS, p.slug);
    for (const d of districts) { assert.ok(d.shops.length > 0 && d.shops.length < n, `${d.slug}: some are too far`); assert.ok(d.shops.every((s) => s.m <= DISTRICT_KM * 1000), d.slug); }
    for (const x of [...districts, ...places]) assert.deepEqual(x.shops.map((s) => s.m), x.shops.map((s) => s.m).sort((a, b) => a - b), x.slug);
  });

  for (const L of ['th', 'en', 'zh']) it(`/${L}: the home page, every destination, district, place and shop keep their title, h1 and shops in the app`, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', APP, L], { cwd: fileURLToPath(new URL('../..', import.meta.url)), maxBuffer: 1 << 26 });
  const { remote, out, gone } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(remote, true, 'on the API, not on sample data');
  assert.ok(out.length > 40, `${out.length} pages`);
  for (const [path, server, app] of out) assert.deepEqual(app, server, path);
  assert.equal(gone.status, 404); assert.match(gone.body, L === 'th' ? /ไม่พบจุดหมายนี้/ : /Destination not found|ไม่พบจุดหมายนี้/); assert.doesNotMatch(gone.body, /cn-dests/);
  if (L !== 'zh') assert.equal(gone.app, gone.server);   // the site's own words are Thai or English only
});
});
