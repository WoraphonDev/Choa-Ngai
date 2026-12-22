/* FIX-34: the typefaces come from this site. No page asks Google Fonts for anything, every font file a rule names is in
   public/fonts, and the built pages' CSP no longer lets another host serve a stylesheet or a font. Reads files only: no
   database, no server. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PAGES = ['index.html', 'partner/index.html', 'admin/index.html', 'public/guide/index.html'];
const css = read('src/fonts.css');
const files = [...css.matchAll(/url\(\/fonts\/([^)]+)\)/g)].map((m) => m[1]);

describe('FIX-34 · fonts from this site', () => {
  it('no page, and not the CSP, names Google Fonts', () => {
    for (const p of [...PAGES, 'vite.config.js', 'csp.config.js', 'src/styles.css', 'src/fonts.css', 'scripts/customer-guide/build-guide.mjs'])
      assert.doesNotMatch(read(p), /fonts\.(googleapis|gstatic)\.com/, p);
  });

  it('the CSP takes styles and fonts from this site only', () => {
    const cfg = read('csp.config.js');
    assert.match(cfg, /"style-src 'self' 'unsafe-inline'"/);
    assert.match(cfg, /"font-src 'self' data:"/);
  });

  it('every font file a rule names is in public/fonts, and every file there is named by a rule', () => {
    assert.ok(files.length >= 30);
    for (const f of new Set(files)) {
      assert.ok(existsSync(new URL(`../../public/fonts/${f}`, import.meta.url)), f);
      assert.equal(readFileSync(new URL(`../../public/fonts/${f}`, import.meta.url)).subarray(0, 4).toString('latin1'), 'wOF2', f);
    }
    const onDisk = readdirSync(new URL('../../public/fonts/', import.meta.url)).filter((f) => f.endsWith('.woff2'));
    assert.deepEqual(onDisk.sort(), [...new Set(files)].sort());
  });

  it('the three families keep the weights the pages use, and text shows before a font arrives', () => {
    const weights = (family) => [...css.matchAll(new RegExp(`font-family: "${family}";[^}]*?font-weight: ([^;]+);`, 'g'))].map((m) => m[1]);
    assert.deepEqual([...new Set(weights('Plus Jakarta Sans'))], ['400', '500', '600', '700', '800']);
    assert.deepEqual([...new Set(weights('Anuphan'))], ['400', '500', '600', '700']);
    assert.deepEqual([...new Set(weights('Noto Sans Thai'))], ['400 800']);
    assert.equal((css.match(/@font-face/g) || []).length, (css.match(/font-display: swap/g) || []).length);
  });

  it('each font carries its licence', () => {
    for (const f of ['plusjakartasans', 'anuphan', 'notosansthai'])
      assert.match(read(`public/fonts/OFL-${f}.txt`), /SIL OPEN FONT LICENSE Version 1\.1/);
  });

  it('the three apps preload files that exist, and load the rules before the kit', () => {
    for (const p of PAGES.slice(0, 3)) {
      const pre = [...read(p).matchAll(/<link rel="preload" href="\/fonts\/([^"]+)" as="font" type="font\/woff2" crossorigin>/g)].map((m) => m[1]);
      assert.equal(pre.length, 3, p);
      for (const f of pre) assert.ok(files.includes(f), `${p}: ${f}`);
    }
    const shell = read('src/apps/shell.js');
    assert.ok(shell.indexOf("import '../fonts.css'") > 0 && shell.indexOf("import '../fonts.css'") < shell.indexOf('@gecko-ui-kit/tokens/style.css'));
  });

  it('the guide page has the same rules as the app, minus the family it does not use', () => {
    const guide = read('public/guide/index.html');
    for (const l of css.split('\n').filter((x) => x.startsWith('@font-face') && !x.includes('Noto Sans Thai')))
      assert.ok(guide.includes(l.replace(/\s*\/\*.*\*\/$/, '')), l.slice(0, 90));
  });
});
