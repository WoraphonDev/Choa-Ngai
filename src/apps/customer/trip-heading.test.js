/* A booking's page says "ยืนยันการจองแล้ว" and that the shop has the bike ready only while that is so: not over one cancelled right
   after paying, moved to another shop, or whose shop says it has no bike. The page's own head and body, without a browser. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { store } = await vite.ssrLoadModule('/src/store.js'), { default: trip } = await vite.ssrLoadModule('/src/apps/customer/pages/trip.js');
  const base = store.bookings().find((b) => b.status === 'confirmed'), shop = store.shop(base.shopId).name;
  const say = (change, isNew = true) => { store.booking = () => ({ ...base, ...change }); const route = { params: { id: base.id }, query: new URLSearchParams(isNew ? 'new=1' : '') };
    return [trip.head(undefined, null, route).title, /cn-done__tick/.test(trip.body(undefined, null, route))]; };
  const out = { shop, made: say({}), later: say({}, false), cancelled: say({ status: 'cancelled', cancelledAt: new Date().toISOString() }), moved: say({ status: 'cancelled', cancelledAt: new Date().toISOString(), movedTo: 'x' }),
    noBike: say({ pmsStatus: 'conflict', pmsShort: [], overbooking: { deadline: new Date().toISOString(), late: true, cannotSupply: true } }), out: say({ status: 'riding' }) };
  await vite.close(); console.log('\\n' + JSON.stringify(out)); process.exit(0);`;

test('"confirmed" is said over a booking just made, and never over one that no longer is', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)) });
  const { shop, made, ...rest } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.deepEqual(made, ['ยืนยันการจองแล้ว', true]);
  for (const [k, v] of Object.entries(rest)) assert.deepEqual(v, [shop, false], k);
});
