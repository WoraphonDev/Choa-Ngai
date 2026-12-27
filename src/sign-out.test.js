/* Signed out is said by the page only once the server has ended the session (src/sign-out.js) */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { signOutOf } from './sign-out.js';

test('the server ended it: the page goes on; it could not: said so, and the page stays', async () => {
  const run = async (logout) => { const did = []; return [await signOutOf({ logout }, { say: () => did.push('say'), go: () => did.push('go') }), did]; };
  assert.deepEqual(await run(async () => {}), [true, ['go']]); for (const e of [{ status: 503, code: 'busy' }, new TypeError('Failed to fetch')]) assert.deepEqual(await run(async () => { throw e; }), [false, ['say']]);
});
test('the three apps sign out through it, and the store passes the refusal on', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8'), store = read('./store.js'); assert.match(store, /logout: async \(\) => \{ await api\('\/auth\/sign-out', \{ method: 'POST', body: \{\} \}\);/);
  for (const p of ['./apps/shell.js', './apps/admin/main.js']) assert.doesNotMatch(read(p), /store\.logout/, p); assert.match(read('./apps/shell.js'), /label: T\('ออกจากระบบ'\), run: signOut \}/); assert.match(read('./apps/admin/main.js'), /mountSetup\(setup, \{ method: gateMethod, signOut \}\)/);
});
