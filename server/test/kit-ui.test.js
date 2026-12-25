/* Two things the UI kit does that this app does not want, checked against the installed kit so an upgrade cannot bring
   them back unseen. Reads files only: no database, no server.
   - text under 12px: Thai vowels and tone marks above and below the line cannot be read (src/styles.css raises it)
   - "ลงทะเบียนร้านเช่า" in the menus of an account that already has a shop, while /partner/#/join still opens */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createRouter } from '../../node_modules/@gecko-ui-kit/shell/src/router.js';

const root = new URL('../../', import.meta.url), KIT = 'node_modules/@gecko-ui-kit';
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const files = (dir, ext) => readdirSync(new URL(dir, root), { recursive: true }).map(String).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/* [selector, declarations] of every plain rule (the ones inside @media too) */
const rules = (css) => [...noComments(css).matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim().replace(/\s+/g, ' '), m[2]]);
/* the font size a rule sets, in px; a size in em counts from the 14px this app's controls use */
const sizeOf = (decl) => {
  const v = (decl.match(/(?:^|;)\s*font-size\s*:\s*([^;]+)/) || decl.match(/(?:^|;)\s*font\s*:\s*([^;]+)/) || [])[1];
  if (!v) return null;
  const m = v.match(/(?<![\w.-])(\d*\.?\d+)(px|em|rem)\b/);
  return m ? Number(m[1]) * { px: 1, em: 14, rem: 16 }[m[2]] : null;
};
const app = files('src', '.js').map(read).join('\n');
const styles = read('src/styles.css');
/* a selector is raised when styles.css, which loads after the kit, sets the same one to 12px or more */
const raised = new Set(rules(styles).filter(([, d]) => /font-size\s*:\s*(12px|max\(12px|var\(--gk-fs-xs\))/.test(d)).flatMap(([s]) => s.split(',').map((x) => x.trim())));
const small = (css) => rules(css).filter(([, d]) => { const n = sizeOf(d); return n != null && n > 0 && n < 12; }).flatMap(([s]) => s.split(',').map((x) => x.trim()));
const DIGITS_ONLY = new Set(['.gk-bell__n']);   // the number on the bell

describe('the kit\'s small text', () => {
  it('the kit\'s smallest size is 12px here', () => assert.match(noComments(styles), /:root \{[^}]*--gk-fs-xs: 12px;/));

  it('menus, dropdowns, ⌘K, the sidebar and the bottom bars set nothing under 12px', () => {
    const left = ['overlays/style.css', 'shell/style.css', 'motion/motion.css'].flatMap((f) => small(read(`${KIT}/${f}`))).filter((s) => !raised.has(s) && !DIGITS_ONLY.has(s));
    /* .gk-lq__tab is raised where it shows (.cn-lqwrap .gk-lq__tab) */
    assert.deepEqual(left.filter((s) => !raised.has(`.cn-lqwrap ${s}`)), []);
  });

  it('nor does any other part of the kit the app uses', () => {
    const missing = [];
    for (const css of files(`${KIT}/components/css`, '.css')) {
      const part = css.split('/').pop().replace('.css', ''), js = `${KIT}/components/src/${part}.js`;
      if (!existsSync(new URL(js, root))) { missing.push(...small(read(css)).map((s) => `${part} (no source): ${s}`)); continue; }
      const made = [...read(js).matchAll(/export (?:async )?(?:function|const) (\w+)/g)].map((m) => m[1]);
      if (part !== 'core' && !made.some((f) => new RegExp(`\\bC\\.${f}\\b|import \\{[^}]*\\b${f}\\b[^}]*\\} from '@gecko-ui-kit/components'`).test(app))) continue;   // not used
      missing.push(...small(read(css)).filter((s) => !raised.has(s) && !DIGITS_ONLY.has(s)).map((s) => `${part}: ${s}`));
    }
    assert.deepEqual(missing, []);
  });
});

describe('ลงทะเบียนร้านเช่า (/partner/#/join) for an account that has a shop', () => {
  const main = read('src/apps/partner/main.js');
  /* the menu lists handed to the kit: nav for an account without a shop, nav for one with a shop, end */
  const nav = main.slice(main.indexOf(' : joining ? [{'), main.indexOf('  end: ')), end = main.slice(main.indexOf('  end: '), main.indexOf('  user: account('));
  const [applying, shop] = [nav.slice(0, nav.indexOf('] : pending')), nav.slice(nav.indexOf('] : pending'))];

  it('is in no menu list: the sidebar, "เพิ่มเติม" on a phone and ⌘K all draw from these', () => {
    assert.ok(shop.includes("id: 'overview'") && end.includes("id: 'customer-site'"));   // the slices are the right ones
    assert.doesNotMatch(shop, /id: 'join'/);
    assert.doesNotMatch(end, /id: 'join'/);
  });

  it('is still the menu and the home of an account that is applying', () => {
    assert.match(applying, /id: 'join'/);
    assert.match(main, /home: securing \? 'sign-in' : joining \? 'join' : 'overview'/);
  });

  it('still opens, for a shop that is open and one waiting to open: the kit\'s own router finds it', () => {
    assert.match(main, /const JOIN_PAGE = \{ 'join\/\*': page\(join\) \};/);
    assert.equal(main.match(/^ {4}\.\.\.JOIN_PAGE,$/gm)?.length, 2);
    const router = createRouter({ order: ['overview', 'bookings', 'customer-site'], subs: {}, home: 'overview', pages: { overview: {}, bookings: {}, 'join/*': {}, 404: {} } });
    for (const path of ['join', '#/join', 'join?from=mail']) {
      const r = router.resolve(path);
      assert.deepEqual([r.page, r.key, r.notFound], ['join', 'join/*', false], path);
    }
    assert.equal(router.resolve('joinx').notFound, true);
    assert.equal(router.resolve('bookings').key, 'bookings');
  });
});

describe('สมัครสมาชิก (#/signup) for someone signed in', () => {
  const main = read('src/apps/customer/main.js'), end = main.slice(main.indexOf('\n  end: ['), main.indexOf('\n  ],', main.indexOf('\n  end: [')));

  it('is in the menu lists only of someone signed out: ⌘K shows every entry it is given', () => {
    const out = end.slice(end.indexOf('...(signedIn ? [] : ['), end.indexOf('...(!signedIn ? [] : ['));
    assert.ok(out.includes("id: 'signin'") && out.includes("id: 'signup'"));   // the slice is the right one
    assert.equal(main.match(/id: 'signup'/g).length, 1);
  });

  it('still opens for them, its second step (the name) included', () => {
    assert.match(main, /const SIGNUP = signedIn \? \{ 'signup\/\*': page\(signupPage\) \} : \{ signup: page\(signupPage\) \};/);
    const router = createRouter({ order: ['home', 'account'], subs: {}, home: 'home', pages: { home: {}, account: {}, 'signup/*': {}, 404: {} } });
    const r = router.resolve('signup?step=name&next=%23/trips');
    assert.deepEqual([r.page, r.key, r.notFound, r.query.get('step'), r.query.get('next')], ['signup', 'signup/*', false, 'name', '#/trips']);
  });
});
