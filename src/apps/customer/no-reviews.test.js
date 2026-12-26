/* A shop nobody has reviewed yet shows no score: not on the guide's cards in any language, on the map, in the panel of all
   reviews, nor in the shop page's description. The pages' own functions, without a browser. */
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
  const { shopOf } = await vite.ssrLoadModule('/src/data/catalog.js'), { default: page, shopParts: P } = await vite.ssrLoadModule('/src/apps/customer/pages/shop.js'), { scoreIn } = await vite.ssrLoadModule('/src/apps/customer/pages/area-sub.js');
  const all = () => { const s = shopOf('nimman-wheels'); return { cards: ['th', 'en', 'zh'].map((l) => scoreIn(s, l)), map: P.reviewed(s), panel: P.reviewed(s, true), about: page.meta({ params: { shop: s.id } }).description }; };
  const had = all(); Object.assign(shopOf('nimman-wheels'), { score: 0, reviews: 0 });
  const out = { had, none: all() };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;

test('no reviews, no score: said in words, and never 0.0', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 });
  const { had, none } = JSON.parse(stdout.trim().split('\n').at(-1));
  for (const c of had.cards) assert.match(c, /cn-score__n">\d\.\d</);
  assert.match(had.panel, /^\S+ \d\.\d · [\d,]+ รีวิว$/); assert.match(had.about, /คะแนน/);
  none.cards.forEach((c, i) => { assert.doesNotMatch(c, /cn-score__n|\d\.\d/); assert.ok(c.includes(['ยังไม่มีรีวิว', 'No reviews yet', '暂无评价'][i])); });
  assert.deepEqual([none.map, none.panel], ['ยังไม่มีรีวิว', 'ยังไม่มีรีวิว']);
  assert.doesNotMatch(none.about, /คะแนน|รีวิว|undefined/);
});
