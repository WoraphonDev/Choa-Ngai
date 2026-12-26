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

  it('its prices have the booking fee in them, by the server\'s formula (KickRent 3.1)', async () => {
    const { feeOf } = await vite.ssrLoadModule('/src/data/booking-fee.js');
    const iso = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10), search = { city: 'cnx', from: iso(40), to: iso(43), pick: '10:00', drop: '10:00' };
    const shop = store.shops().find((s) => s.city === 'cnx' && !store.bookings().some((b) => b.shopId === s.id && b.status === 'done'));
    const terms = { rate: 0.12, min: 3000, round: 10, repeatDiscount: 0.5 };
    for (const a of store.avail(shop, search)) for (const p of a.plans) assert.deepEqual([p.fee * 100, p.payTotal], [feeOf(p.total * 100, terms).fee, p.total + p.fee]);
    const lines = [{ model: shop.fleet[0].model, plan: 'flex', qty: 2 }], q = store.payQuote({ shopId: shop.id, search, lines, addons: [] });
    assert.equal(q.fee * 100, feeOf(q.total * 100, terms).fee);   // once on both bikes, not two fees added up
    for (const l of shop.fleet) assert.ok(l.oneDay >= l.price * 0.9 + 30, l.model);
  });
});
