/* A page opened while the server cannot tell who is signed in says the system is in trouble, with a way to try again: it is not drawn for
   someone signed out, whom it would ask to sign in. A visitor who is signed out gets the page as ever. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = (app, status, body) => `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  const retry = { addEventListener() {} }, box = { innerHTML: '', querySelector: (q) => (q === '[data-retry]' && box.innerHTML.includes('data-retry') ? retry : null) };
  globalThis.location = new URL('http://localhost/');
  globalThis.document = { documentElement: { dataset: { app: '${app}' } }, body: box, getElementById: () => box, querySelector: () => null, addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, append() {} }), head: { append() {} }, title: '' };
  const said = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (u) => (u === '/api/health' ? said(200, { ok: true }) : u === '/api/me' ? said(${status}, ${JSON.stringify(body)}) : said(200, { settings: {}, choices: {}, sponsors: [] }));
  const end = (out) => process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));
  setTimeout(() => end({ page: box.innerHTML, title: document.title }), 6000);
  const { me } = await vite.ssrLoadModule('/src/remote.js'); end({ me, page: box.innerHTML });`;
const open = async (...a) => JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE(...a)], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1));

test('the sign-in cannot be checked: said so on the customer and the shop site, never taken for signed out', async () => {
  for (const out of await Promise.all(['', 'partner'].map((app) => open(app, 503, { error: 'unavailable' })).concat([open('', 502, {}), open('', 504, {})]))) {
    assert.ok(!('me' in out), 'nothing goes on as if nobody were signed in');
    assert.match(out.page, /ระบบของเราขัดข้องชั่วคราว|Our system is having trouble/); assert.match(out.page, /data-retry/);
  }
});
test('an answer that something went wrong with this account: a customer goes on as a visitor, the shop site says so', async () => {
  const [site, shop] = await Promise.all(['', 'partner'].map((app) => open(app, 500, { error: 'server_error' })));
  assert.equal(site.me, null); assert.doesNotMatch(site.page, /data-retry/);
  assert.ok(!('me' in shop)); assert.match(shop.page, /data-retry/);
});
test('nobody signed in: the page goes on', async () => {
  const out = await open('', 200, { user: null, shops: [] });
  assert.equal(out.me, null); assert.doesNotMatch(out.page, /data-retry/);
});
