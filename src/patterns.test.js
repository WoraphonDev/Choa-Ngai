/* Every pattern="…" of the pages, compiled the way a browser does it: with the v flag, where ( ) [ ] { } / - \ | inside [ ] need a backslash.
   One that does not compile is not checked at all, and only the console says so. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const found = readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).flatMap((f) => {
  const text = readFileSync(`${SRC}/${f}`, 'utf8');
  /* as written in a string or a template: \\d is \d once read, &amp; is & once in the page */
  const read = (s) => s.replace(/\\(.)/g, '$1').replaceAll('&amp;', '&');
  return [...text.matchAll(/\bpattern="((?:[^"\\]|\\.)*)"/g), ...text.matchAll(/\bpattern: '((?:[^'\\]|\\.)*)'/g)].map((m) => ({ f, p: read(m[1]) })).filter((x) => !x.p.startsWith('${'));
});
const re = (p) => new RegExp(`^(?:${p})$`, 'v');

test('every pattern compiles as in a browser', () => {
  assert.ok(found.length >= 14, `found ${found.length}`);
  for (const { f, p } of found) assert.doesNotThrow(() => re(p), `${f}: ${p}`);
});

test('a shop’s English name: the same in the first set-up and in the details', () => {
  const names = found.filter((x) => /partner-(setup|details)/.test(x.f)); assert.equal(names.length, 2); assert.equal(names[0].p, names[1].p);
  for (const good of ['Nimman Wheels', "Joe's Bikes & Co. (Pai)", 'A-1, Chiang Mai']) assert.match(good, re(names[0].p));
  for (const bad of ['ร้านเช่า', ' Wheels', 'A', 'Wheels/2', 'Wheels [1]']) assert.doesNotMatch(bad, re(names[0].p));
});
