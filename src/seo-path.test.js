/* The address and the page on screen stay together (src/seo-path.js), on a small stand-in for the browser's history. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

let visit = 0;
/** a page loaded at `path`: its own copy of the module, with what the app would see. ld: the server's JSON-LD on the page */
async function load(path) {
  const on = { hashchange: [], popstate: [] }, seen = [], ld = ['server'];
  globalThis.location = new URL(`https://x.example${path}`);
  globalThis.localStorage = { setItem() {} };
  globalThis.history = { state: null, replaceState: (_, __, to) => { globalThis.location = new URL(to, globalThis.location); } };
  globalThis.document = { querySelectorAll: (q) => (/ld\+json/.test(q) ? ld.map(() => ({ remove: () => ld.pop() })) : []) };
  globalThis.HashChangeEvent = class { constructor(type) { this.type = type; } };
  globalThis.addEventListener = (type, f) => on[type].push(f);
  globalThis.dispatchEvent = (e) => on[e.type].forEach((f) => f(e));
  const mod = await import(`./seo-path.js?visit=${++visit}`);
  addEventListener('hashchange', () => seen.push(location.pathname + location.hash));   // the shell draws on this
  const go = (to, type) => { globalThis.location = new URL(to, globalThis.location); dispatchEvent({ type }); };
  return { mod, seen, ld, click: (hash) => go(hash, 'hashchange'), back: (to) => go(to, 'popstate') };
}

test('Back after a reload: the page the address names is drawn (it was left as it was)', async () => {
  const first = await load('/th/rent/chiang-mai');
  assert.equal(location.hash, '#/area/chiang-mai');
  first.click('#/search/nimman-wheels');
  assert.equal(location.pathname + location.hash, '/#/search/nimman-wheels');
  const again = await load('/#/search/nimman-wheels');   // the visitor reloads
  again.back('/th/rent/chiang-mai#/area/chiang-mai');
  assert.deepEqual(again.seen, ['/th/rent/chiang-mai#/area/chiang-mai']);
  again.click('#/help');
  assert.equal(location.pathname + location.hash, '/#/help', 'and from there the address goes back to / as ever');
});

test('Back within /, and to the same page: the browser tells of the hash itself, nothing is sent twice', async () => {
  const p = await load('/#/home');
  p.back('/#/help');
  assert.deepEqual(p.seen, []);
});

test('a page with JSON-LD of its own takes the server\'s away, but not that of the site itself at /', async () => {
  const city = await load('/th/rent/chiang-mai'); city.mod.dropServerLd(); assert.deepEqual(city.ld, []);
  const root = await load('/#/area/chiang-mai'); root.mod.dropServerLd(); assert.deepEqual(root.ld, ['server']);
});
