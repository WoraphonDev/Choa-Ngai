/* The sample data without a server (npm run dev with ?data=local): what a shop saves there is kept and told to the page.
   Five of these called a function that did not exist and failed after saving (found by npm run lint). */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

describe('the sample data store', () => {
  let vite, store, had;
  before(async () => {
    had = globalThis.localStorage;
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
    ({ store } = await vite.ssrLoadModule('/src/store.js'));
  });
  after(async () => { await vite?.close(); globalThis.localStorage = had; });

  it('saving the long-stay prices and the shop\'s rules works, and the page hears of it', async () => {
    let told = 0;
    const off = store.on(() => { told += 1; });
    assert.deepEqual(await store.saveLongStay([{ minDays: 7, pct: 10 }]), [{ minDays: 7, pct: 10 }]);
    const { plans, ...rules } = await store.shopRules();
    assert.ok(await store.saveShopRules({ ...rules, plans }));
    assert.ok(told >= 2, String(told));
    off();
  });
});
