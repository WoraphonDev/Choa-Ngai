/* After its JavaScript a page keeps the title and h1 the server sent (src/seo-titles.js): the app's own pages, loaded without
   a browser on the same API and database, against the server's HTML. One process per address language, as the app reads the
   language once. Skipped without DATABASE_URL. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const APP = `
  import { createServer } from 'vite';
  import { createApp } from './server/app.js';
  import { connect } from './server/db.js';
  const L = process.argv[1], site = 'https://easyrent.example', sql = connect(process.env.DATABASE_URL, { max: 2 });
  const app = createApp({ sql, auth: { api: { getSession: async () => null }, methods: {} }, siteUrl: site, template: () => '<html lang="th"><head></head><body><div id="app"></div></body></html>' });
  const plain = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const sent = async (path) => { const r = await app.request(path), t = await r.text(); return { title: plain(t.match(/<title>([^<]*)/)[1]), h1: plain(t.match(/<h1>([^<]*)/)[1]) }; };
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.location = new URL(site + '/' + L + '#/home'); globalThis.window = globalThis;
  globalThis.history = { state: null, replaceState() {} }; globalThis.addEventListener = () => {};
  const real = globalThis.fetch;
  globalThis.fetch = (u, o) => (String(u).startsWith('/api') ? app.request(String(u), { method: o?.method, headers: o?.headers, body: o?.body }) : real(u, o));
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  const page = async (p) => (await vite.ssrLoadModule('/src/apps/customer/pages/' + p + '.js')).default;
  const { REMOTE } = await vite.ssrLoadModule('/src/remote.js'), { fullTitle } = await vite.ssrLoadModule('/src/seo-titles.js');
  const area = await page('area'), areaSub = await page('area-sub'), shop = await page('shop'), home = await page('home');
  const locs = [...(await (await app.request('/sitemap.xml')).text()).matchAll(/<loc>([^<]+)/g)].map((m) => new URL(m[1]).pathname);
  const paths = [...new Set([...locs.filter((p) => p.startsWith('/en/')).map((p) => p.replace('/en/', '/' + L + '/')), '/' + L, ...(L === 'zh' ? [] : ['/']), '/' + L + '/rent/krabi', '/' + L + '/rent/pai'])];
  const out = [];
  for (const path of paths) {
    const [, , kind, slug, sub] = path.split('/');
    globalThis.location = new URL(site + path);
    const def = !kind ? home : kind === 'shop' ? shop : sub ? areaSub : area, route = { params: kind === 'shop' ? { shop: slug } : { slug, sub }, query: new URLSearchParams() };
    route.data = await def.load?.(route);
    out.push([path, await sent(path), { title: fullTitle(def.meta(route).title), h1: def.head(undefined, null, route).title }]);
  }
  await vite.close(); await sql.end();
  process.stdout.write('\\n' + JSON.stringify({ remote: REMOTE, out }), () => process.exit(0));`;

for (const L of ['th', 'en', 'zh']) test(`/${L}: the home page, every destination, district, place and shop keep their title and h1 in the app`, { skip: !process.env.DATABASE_URL && 'set DATABASE_URL (scripts/db/local-db.sh start)' }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', APP, L], { cwd: fileURLToPath(new URL('../..', import.meta.url)), maxBuffer: 1 << 26 });
  const { remote, out } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(remote, true, 'on the API, not on sample data');
  assert.ok(out.length > 40, `${out.length} pages`);
  for (const [path, server, app] of out) assert.deepEqual(app, server, path);
});
