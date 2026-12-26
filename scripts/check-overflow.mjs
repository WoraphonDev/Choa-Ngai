// Nothing runs out of its box or off the screen: the customer pages at 390, 768, 1024 and 1230 px in Thai and English.
// Run against a local Vite server with the API running (scripts/try.sh, or npm run api and npm run dev):
//   node scripts/check-overflow.mjs http://localhost:5192 [account@example.com] [#/one/page]
// The account signs in the way a test machine allows (DEV_LOGIN=1). One that has rented from a shop before shows the longest labels
// on its card in the results (the booking fee at half), so give one of those.
import { launch } from './customer-guide/cdp.mjs';

const [origin = 'http://localhost:5192', email, only] = process.argv.slice(2);
const PAGES = only ? [only] : ['#/home', '#/search?city=cnx', '#/search/nimman-wheels', '#/activities', '#/area/chiang-mai', '#/trips', '#/help'];
const b = await launch({ port: 9448, dpr: 1, mobile: false });
let bad = 0;
if (email) {
  await b.goto(`${origin}/`, 1500);
  await b.eval(`const r = await fetch('/api/auth/dev/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)} }) }); if (!r.ok) throw new Error('sign-in ' + r.status);`);
}
/* text and buttons past the right edge of the screen, or of the card they are in. What sits in a row that scrolls sideways is meant to,
   and a heading only screen readers have is in a box of 1 px */
const LOOK = `
  const sideways = (e, stop) => { for (let x = e; x && x !== stop; x = x.parentElement) { const s = getComputedStyle(x); if (x.getBoundingClientRect().width <= 2 || /auto|scroll/.test(s.overflowX) || s.position === 'fixed' || x.matches('.gk-cr, .gk-lst__track, [aria-hidden=true]')) return true; } return false; };
  const out = [], seen = (e, by, what) => out.push(what + ' ' + Math.round(by) + 'px: ' + (e.innerText || e.getAttribute('aria-label') || e.className).replace(/\\s+/g, ' ').slice(0, 60));
  for (const e of document.querySelectorAll('main *, header *')) {
    if (!e.getClientRects().length || !(e.matches('button, a, input, img') || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))) continue;
    const r = e.getBoundingClientRect(), card = e.closest('.cn-res, .gk-card, .cn-kc, .cn-trip'); if (!r.width || getComputedStyle(e).visibility === 'hidden') continue;
    if (r.right > innerWidth + 1 && !sideways(e, null)) seen(e, r.right - innerWidth, 'off the screen');
    else if (card && card !== e && r.right > card.getBoundingClientRect().right + 1 && !sideways(e, card)) seen(e, r.right - card.getBoundingClientRect().right, 'out of its card');
  }
  const wide = document.documentElement.scrollWidth - innerWidth; if (wide > 1) out.push('the page scrolls sideways ' + wide + 'px');
  return [...new Set(out)].slice(0, 8);`;
for (const width of [390, 768, 1024, 1230]) for (const lang of ['th', 'en']) for (const page of PAGES) {
  await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
  await b.goto('about:blank', 30); await b.goto(`${origin}/?lang=${lang}${page}`, 500);
  for (let i = 0; i < 40 && await b.eval(`return !document.querySelector('main') || !!document.querySelector('main .cn-loading')`).catch(() => true); i++) await b.sleep(150);
  await b.sleep(250);
  const found = await b.eval(LOOK);
  if (found.length) { bad++; console.log(`FAIL ${width} ${lang} ${page}\n  ${found.join('\n  ')}`); }
}
console.log(bad ? `${bad} pages with something out of place` : `PASS ${PAGES.length} pages, 4 widths, 2 languages`);
await b.close();
process.exit(bad ? 1 : 0);
