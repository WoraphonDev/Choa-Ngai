/* The shop site may be on an address of its own (PARTNER_URL): a link written '/#/…' there opens the shop site's own page of that
   name, which it does not have (bug S-0489). Links to the customer site go through linkTo('customer', …). */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const HERE = new URL('./', import.meta.url);

test('no page of the shop site links to the customer site by a path of its own', () => {
  const files = readdirSync(HERE, { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  assert.ok(files.length > 20);
  const bad = files.flatMap((f) => readFileSync(new URL(f, HERE), 'utf8').split('\n').flatMap((l, i) => (/["'`]\/#\//.test(l) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(bad, []);
});
