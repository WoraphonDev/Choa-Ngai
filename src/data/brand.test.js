/* The site's name is KickRent, and it is written in one place (src/data/brand.js). This reads every text people see (pages,
   emails, sample data, settings examples) and fails on an old name, on the name typed out by hand, or on Thai run together
   with it. Comments in the code are not read. Run: npm run test:web */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { BRAND } from './brand.js';
import { translate } from '../i18n/translate.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/* as people read it; easy_rent_… and easy-rent-booking-… are keys Stripe keeps for payments already made */
const OLD = /เช่าง่าย|easy[\s_-]*rent(?!_\w|-(?:booking|invoice|\$))|choa[\s_-]*ngai/i;
/* the old names left on purpose: file → what a line must hold to be let through, and why */
const KEPT = {
  'server/lib/http.js': /const OURS = /,   // names a customer may not take, the old ones too, so nobody poses as us
  'deploy/README.md': /WoraphonDev\/Choa-Ngai\.git/,   // the repo's address, which is not renamed
};
/* cannot import brand.js, so the name is typed in them: they must say the same one */
const TYPED = ['.env.example', 'deploy/.env.example', 'deploy/README.md', 'README.md', 'db/seed/demo.sql'];
/* the picture guide's page is made by scripts/customer-guide/make.sh together with its pictures: once that has run, drop this line and add the page to TYPED */
const LATER = /^public\/guide\//;

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'src', 'server', 'public', 'partner', 'admin', 'index.html', 'mock-pms',
  'db/migrations', 'db/seed', 'scripts/seed', 'scripts/customer-guide', 'vite.config.js', ...TYPED], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter((f) => /\.(m?js|html|css|json|sql|md|svg|txt|webmanifest|example)$/.test(f) && !/(^server\/test\/|\.test\.js$)/.test(f) && !LATER.test(f) && existsSync(ROOT + f));
const blank = (s) => s.replace(/[^\n]/g, ' ');   // keeps the line numbers
/** the file without its comments */
function shown(f) {
  const s = readFileSync(ROOT + f, 'utf8');
  if (/\.sql$/.test(f)) return s.replace(/^\s*--.*$/gm, blank).replace(/^COMMENT ON .*$/gm, blank);   // a table's notes, for us only
  if (/\.html$/.test(f)) return s.replace(/<!--[\s\S]*?-->/g, blank);
  if (/\.css$/.test(f)) return s.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (!/\.m?js$/.test(f)) return s;
  const { comments, errors } = parseSync(f, s);
  assert.deepEqual(errors, [], f);
  return comments.reduceRight((t, c) => t.slice(0, c.start) + blank(t.slice(c.start, c.end)) + t.slice(c.end), s);
}
const TEXTS = files.map((f) => [f, shown(f)]);
const find = (re, skip = () => false) => TEXTS.flatMap(([f, s]) => s.split('\n').flatMap((l, i) => (re.test(l) && !skip(f, l) ? [`${f}:${i + 1}  ${l.trim().slice(0, 160)}`] : [])));

test('no text people see has an old name', () => {
  assert.ok(files.length > 150, `only ${files.length} files read`);
  assert.deepEqual(find(OLD, (f, l) => KEPT[f]?.test(l)), [], 'use {brand} in T(…) or ${BRAND} (src/data/brand.js)');
  for (const [f, re] of Object.entries(KEPT)) assert.ok(readFileSync(ROOT + f, 'utf8').split('\n').some((l) => re.test(l) && OLD.test(l)), `${f} has no old name left: take it off KEPT`);
});

test('the name is typed in one place', () => {
  assert.deepEqual(find(new RegExp(`${BRAND}(?!\\\\?\\.com)`, 'i'), (f) => f === 'src/data/brand.js' || TYPED.includes(f)), [], 'read it from src/data/brand.js: {brand} in T(…), ${BRAND} elsewhere, %BRAND% in the three index.html');
  for (const f of TYPED) assert.ok(readFileSync(ROOT + f, 'utf8').includes(BRAND), `${f} says another name`);
});

test('Thai text keeps a space before and after the name', () => {
  const NAME = `(?:\\$?\\{(?:brand|BRAND)\\}|%BRAND%|${BRAND})`;
  assert.deepEqual(find(new RegExp(`[\\u0E00-\\u0E7F]${NAME}|${NAME}[\\u0E00-\\u0E7F]`)), []);
});

test('a text says the name by itself, and still takes another value for it', () => {
  assert.equal(translate('th', 'ทีมงาน {brand}'), `ทีมงาน ${BRAND}`);
  assert.equal(translate('th', '{brand} · {n} คัน · {x}', { n: 2 }), `${BRAND} · 2 คัน · {x}`);
  assert.equal(translate('th', 'ทีมงาน {brand}', { brand: 'อื่น' }), 'ทีมงาน อื่น');
});
