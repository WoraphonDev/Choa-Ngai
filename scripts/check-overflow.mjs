// Nothing runs out of its box or off the screen: the customer pages at 360, 390, 768, 1024 and 1230 px in Thai and English.
// With an account also the page where the booking fee is paid, in what it can be (its answer from the server is made up here, no booking
// is made): nothing runs out, a phone has the amount and the button on its first screen and no tab bar, and the bar is back once it is left.
// Run against a local Vite server with the API running (scripts/try.sh, or npm run api and npm run dev):
//   node scripts/check-overflow.mjs http://localhost:5192 [account@example.com] [#/one/page]   (#/booking-payment: that part alone)
// The account signs in the way a test machine allows (DEV_LOGIN=1). One that has rented from a shop before shows the longest labels
// on its card in the results (the booking fee at half), so give one of those.
import { launch } from './customer-guide/cdp.mjs';

const [origin = 'http://localhost:5192', email, only] = process.argv.slice(2);
const payOnly = only === '#/booking-payment', PAGES = payOnly ? [] : only ? [only] : ['#/home', '#/search?city=cnx', '#/search/nimman-wheels', '#/activities', '#/area/chiang-mai', '#/trips', '#/help'];
const b = await launch({ port: 9448, dpr: 1, mobile: false });
let bad = 0;
const wrong = (where, list) => { if (list.length) { bad++; console.log(`FAIL ${where}\n  ${list.join('\n  ')}`); } };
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
    const r = e.getBoundingClientRect(), card = e.closest('.cn-pay__card, .cn-res, .gk-card, .cn-kc, .cn-trip'); if (!r.width || getComputedStyle(e).visibility === 'hidden') continue;
    if (r.right > innerWidth + 1 && !sideways(e, null)) seen(e, r.right - innerWidth, 'off the screen');
    else if (card && card !== e && r.right > card.getBoundingClientRect().right + 1 && !sideways(e, card)) seen(e, r.right - card.getBoundingClientRect().right, 'out of its card');
  }
  const wide = document.documentElement.scrollWidth - innerWidth; if (wide > 1) out.push('the page scrolls sideways ' + wide + 'px');
  return [...new Set(out)].slice(0, 8);`;
for (const width of [360, 390, 768, 1024, 1230]) for (const lang of ['th', 'en']) for (const page of PAGES) {
  await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
  await b.goto('about:blank', 30); await b.goto(`${origin}/?lang=${lang}${page}`, 500);
  for (let i = 0; i < 40 && await b.eval(`return !document.querySelector('main') || !!document.querySelector('main .cn-loading')`).catch(() => true); i++) await b.sleep(150);
  await b.sleep(250);
  const found = await b.eval(LOOK);
  wrong(`${width} ${lang} ${page}`, found);
}

/* ---------- paying the booking fee ---------- */
const PAY = '#/booking-payment/1234.567.890', soon = () => new Date(Date.now() + 14 * 6e4).toISOString();
const held = (x = {}, fee = {}) => ({ refNo: '1234.567.890', status: 'awaiting_payment', shop: { slug: 'nimman-wheels', nameTh: 'นิมมาน วีลส์', nameEn: 'Nimman Wheels' }, items: [{ model: 'scoopy', modelName: 'Honda Scoopy i', quantity: 1 }], rentalDays: 2, pickAt: '2027-01-15T03:00:00Z', returnAt: '2027-01-17T03:00:00Z',
  trips: [], partOf: null, payAtShopAmount: 44000, payTotal: 49000, bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate: false, noRefund: false, feeMoney: null, ...x, feePayment: { status: 'awaiting', amount: 5000, paidAmount: 0, leftSeconds: 840, expiresAt: soon(), linked: false, ...fee } });
const half = { payTotal: 46500, bookingFee: { amount: 2500, saved: 2500 } };
const KINDS = {   // first: the button has to be on the first screen of a phone
  waiting: { first: true, d: held() }, 'no money yet': { first: true, d: held({}, { linked: true }), facts: { answered: 0 } }, pretend: { first: true, d: held({ simulate: true }) }, again: { first: true, d: held(half, { amount: 2500 }) },
  'no refund': { d: held({ noRefund: true }) }, 'days added': { d: held({ ...half, partOf: { ref: '1111.222.333', returnAt: '2027-01-15T03:00:00Z' } }, { amount: 2500 }) }, closed: { d: held({ payHere: false }, { linked: true }) },
  much: { d: held({ shop: { slug: 'nimman-wheels', nameTh: 'ร้านเช่ามอเตอร์ไซค์นิมมานเหมินท์เชียงใหม่บริการรับส่งถึงที่พักทุกวัน', nameEn: 'Nimmanhaemin Chiang Mai Motorbike Rental and Delivery Service' }, payAtShopAmount: 12840000, payTotal: 14380000, bookingFee: { amount: 1540000, saved: 0 },
    items: [['scoopy', 'Honda Scoopy i', 2], ['nmax', 'Yamaha NMAX 155', 1], ['click', 'Honda Click 125i', 1]].map(([model, modelName, quantity]) => ({ model, modelName, quantity })), trips: [{ titleTh: 'ดอยอินทนนท์และเส้นทางกิ่วแม่ปานแบบเต็มวัน', titleEn: 'Doi Inthanon and the Kew Mae Pan trail, full day', day: '2027-01-15' }] }, { amount: 1540000 }) },
  confirmed: { d: held({ status: 'confirmed' }, { status: 'paid', paidAmount: 5000, linked: true }) }, 'out of time': { d: held({ status: 'payment_expired' }, { status: 'unpaid', linked: true }) }, refunding: { d: held({ status: 'cancelled', feeMoney: { checking: false, returning: 5000, returned: 0, held: 0 } }, { status: 'unpaid', linked: true }) },
};
const TAB = `const e = document.querySelector('.cn-lqwrap'); return !!e && e.getClientRects().length > 0`;
if (email && (!only || payOnly)) for (const width of [360, 390, 768, 1024, 1230]) {
  const height = { 360: 740, 390: 844 }[width] ?? 900, phone = width <= 760;
  await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
  for (const lang of ['th', 'en']) for (const [name, { d, facts = {}, first }] of Object.entries(KINDS)) {
    const { identifier } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const real = fetch, says = (x) => Promise.resolve(new Response(JSON.stringify(x))); window.fetch = (u, o) => (/\\/bookings\\/1234[^/]*\\/payment$/.test(u) ? says(${JSON.stringify(d)}) : /\\/bookings\\/1234[^/]*\\/pay(\\/check)?$/.test(u) ? says(${JSON.stringify(facts)}) : real(u, o)); }` });
    await b.goto('about:blank', 30); await b.goto(`${origin}/?lang=${lang}${PAY}`, 400);
    const there = name === 'no money yet' ? '.cn-pay__says' : '.cn-pay__what'; let up = false;
    for (let i = 0; i < 40 && !(up = await b.eval(`return !!document.querySelector('${there}')`).catch(() => false)); i++) await b.sleep(150);
    if (name === 'no money yet') await b.sleep(4500);   // "still looking" comes first
    await b.sleep(250);
    const list = up ? await b.eval(LOOK) : ['the page did not come up'];
    if (up && phone && await b.eval(TAB)) list.push('the tab bar is over the page');
    if (up && phone && first) { const low = await b.eval(`return Math.max(...['[data-paynow]', '[data-pay], [data-simulate]'].map((s) => document.querySelector(s)?.getBoundingClientRect().bottom ?? 1e4))`); if (low > height) list.push(`the amount or the button is ${Math.round(low - height)}px under the first screen`); }
    if (up && name === 'waiting') { await b.eval(`location.hash = '#/trips/upcoming'`); await b.sleep(1200); if (await b.eval(TAB) !== phone) list.push(phone ? 'the tab bar did not come back' : 'a tab bar on a computer'); }
    await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    wrong(`${width} ${lang} paying: ${name}`, list);
  }
}
console.log(bad ? `${bad} pages with something out of place` : `PASS ${PAGES.length} pages${email && (!only || payOnly) ? ` and paying in ${Object.keys(KINDS).length} states` : ''}, 5 widths, 2 languages`);
await b.close();
process.exit(bad ? 1 : 0);
