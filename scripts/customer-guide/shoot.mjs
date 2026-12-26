// Every screen of the customer guide, from the real site on sample data: its own database, API and web server, started and
// stopped by make.sh (run that, not this file). GUIDE_DB is that throwaway database: what a shop or the clock would do
// (hand the bike over, let the time run out) is written straight into it.
//   node scripts/customer-guide/shoot.mjs [main,pay,extend,change,cancel,shop,review,misc,tours,pkg,signin]     no set = all
import { launch } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import postgres from 'postgres';
const OUT = process.env.OUT || `${tmpdir()}/customer-guide-raw`;   // raw PNGs; make-images.mjs turns them into public/guide/img
mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? process.argv[2].split(',') : null;
const SITE = process.env.GUIDE_SITE || 'http://localhost:5111';
const O = `${SITE}/?lang=th`;
if (!/^postgres:\/\/postgres@localhost:\d+\/chounngang$/.test(process.env.GUIDE_DB || '')) throw new Error('GUIDE_DB must be the throwaway database make.sh starts');
const sql = postgres(process.env.GUIDE_DB, { max: 2, onnotice: () => {} });
/* every real shop types its address in; the sample one has none (made up, as the rest of it) */
await sql`update shop.shops set address = '99/9 ซอยตัวอย่าง ถนนนิมมานเหมินท์ ตำบลสุเทพ อำเภอเมืองเชียงใหม่ เชียงใหม่ 50200' where slug = 'nimman-wheels'`;
/** one change to the sample data, past the triggers that keep a real booking honest */
const put = (fn) => sql.begin(async (tx) => { await tx`set local session_replication_role = replica`; await fn(tx); });

/* what a customer never sees is left out of the pictures: the pretend payment of a test machine, and the shop's own shortcuts */
const HL = `.__hl{outline:3px solid #2563eb !important;outline-offset:4px !important;border-radius:14px;box-shadow:0 0 0 9px rgba(37,99,235,.18) !important;position:relative;z-index:5}
li.__hl,article.__hl,.gk-lst__item.__hl{outline-offset:-3px !important;box-shadow:none !important} /* in a row that scrolls sideways, a ring outside the card is cut off */
.cn-sim,.cn-demo,[data-simulate],[data-act=paydates]{display:none !important}
body.__notab .cn-lqwrap{display:none !important}`;

let port = +(process.env.PORT || 9333), failed = 0;
const people = new Map();
/** a new customer for each set, so one set's bookings never stop another's (an account may have 3 open) */
async function customer(set) {
  if (people.has(set)) return people.get(set);
  const email = `somchai-${set}@example.com`;
  await sql`insert into core.users (email, display_name, first_name, last_name, country_code, language, currency) values (${email}, 'สมชาย', 'สมชาย', 'ใจดี', 'TH', 'th', 'THB')`;
  people.set(set, email); return email;
}

const want = (k) => !only || only.includes(k);
const sets = [];
const session = (name, fn, opts) => { if (want(name)) sets.push(() => run(name, fn, opts)); };
async function run(name, fn, { signedIn = true } = {}) {
  console.log(name);
  const p = await launch({ port: port++ });
  p.hl = async (css, text) => { await p.eval(`document.querySelectorAll('.__hl').forEach(e=>e.classList.remove('__hl')); const e=[...document.querySelectorAll(${JSON.stringify(css)})].filter(e=>e.getClientRects().length).find(e=>${text ? `(e.innerText||e.textContent||e.value||'').includes(${JSON.stringify(text)})` : 'true'}); if(e) e.classList.add('__hl'); return !!e;`); };
  p.unhl = () => p.eval(`document.querySelectorAll('.__hl').forEach(e=>e.classList.remove('__hl'))`);
  p.s = async (file, clip, { tab = false } = {}) => { await p.eval(`document.body.classList.toggle('__notab', ${!tab})`); await p.css(HL); await p.sleep(250); await p.shot(`${OUT}/${file}.png`, clip); console.log(`  ✓ ${name} ${file}`); };
  p.until = async (expr, ms = 10000) => { for (let t = 0; t < ms; t += 200) { if (await p.eval(`return !!(${expr})`).catch(() => false)) return; await p.sleep(200); } throw new Error(`never came: ${expr}`); };
  /** a page of the site, loaded afresh (what the database says now); ready = what must be on it */
  p.page = async (hash, ready = "document.querySelector('main') && document.querySelector('main').innerText.length > 80") => { await p.send('Page.navigate', { url: 'about:blank' }); await p.goto(O + hash, 700); await p.until(ready); await p.sleep(700); };
  p.trip = (ref) => p.page(`#/trips/${ref}`, "document.querySelector('.cn-track')");
  p.esc = async () => { await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(500); };
  try {
    p.email = signedIn ? await customer(name) : null;
    await p.goto(O + '#/home', 1500);
    if (signedIn) await p.eval(`const r = await fetch('/api/auth/dev/sign-in',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:${JSON.stringify(p.email)}})}); if(!r.ok) throw new Error('sign-in '+r.status);`);
    await fn(p);
  } catch (e) { failed++; console.log(`  ✗ ${name}: ${e.message.split('\n')[0]}`); await p.shot(`${OUT}/_failed-${name}.png`).catch(() => {}); }   // the other sets still run; the exit code says it
  finally { if (p.logs.length) console.log('  page errors:', p.logs.slice(0, 3)); await p.close(); }
}

const clickN = async (p, css, text, wait = 800) => { const ok = await p.eval(`const e=[...document.querySelectorAll(${JSON.stringify(css)})].filter(e=>e.getClientRects().length).find(e=>(e.textContent||'').replace(/\\s+/g,' ').includes(${JSON.stringify(text)})); if(!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true;`); if (!ok) throw new Error('no ' + text); await p.sleep(wait); };
const fill = (p, scope, v) => p.eval(`const d=document.querySelector(${JSON.stringify(scope)}); const set=(n,x)=>{const e=d.querySelector('[name='+n+']'); if(!e) return; e.value=x; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));}; ${Object.entries(v).map(([k, x]) => `set(${JSON.stringify(k)},${JSON.stringify(x)});`).join('')}`);
const PERSON = { first: 'สมชาย', last: 'ใจดี', email: 'somchai@example.com', phone: '0800000000' };   // plainly nobody's, and not a phone of the shop's team: they may not review their own shop
const dayIn = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const atTen = (n) => new Date(`${dayIn(n)}T10:00:00+07:00`);
/* a shop has a few of each bike, so every set books days of its own */
const daysFrom = (n) => `from=${dayIn(n)}&to=${dayIn(n + 3)}&pick=10:00&drop=10:00`;
const DAYS = daysFrom(20);
/* a pick-up less than a day away, whatever the time this runs: no free cancellation left */
const soon = (() => { const t = new Date(Date.now() + 7 * 36e5 + 12 * 36e5), late = t.getUTCHours() < 10 || t.getUTCHours() > 17; const d = (n) => new Date(t.getTime() + n * 864e5).toISOString().slice(0, 10);
  const pick = t.getUTCHours() < 10 ? '10:00' : late ? '17:00' : `${t.getUTCHours()}:00`; return `from=${d(0)}&to=${d(3)}&pick=${pick}&drop=${pick}`; })();
const agree = (p) => p.eval(`const l=[...document.querySelectorAll('main label')].find(l=>l.innerText.includes('ฉันอ่านและยอมรับ')); const i=l.querySelector('input')||document.getElementById(l.htmlFor); if(!i.checked) i.click();`).then(() => p.sleep(300));
const lastStep = (p) => p.until(`[...document.querySelectorAll('main label')].some(l=>l.innerText.includes('ฉันอ่านและยอมรับ'))`);
const ON_PAY = "document.querySelector('[data-booking-payment] [data-left]')";

/** search → shop → the first bike → details → book: up to the page where the booking fee is paid. Returns the booking number. */
async function hold(p, { shots = false, late = '', shop = 'nimman-wheels', days = DAYS } = {}) {
  await p.page(`#/search?city=cnx&${days}`, "document.querySelector('.cn-res__price')");   // the search sets the days; the shop's page follows it
  await p.page(`#/search/${shop}`, "document.querySelector('.gk-qty__add')");
  await p.eval(`const b=document.querySelector('.gk-qty__add'); b.scrollIntoView({block:'center'}); window.scrollBy(0, 120);`); await p.sleep(500);
  if (shots) { await p.hl('.gk-qty:has(.gk-qty__add)'); await p.s('m07-plans'); }
  await p.click('.gk-qty__add', null, 1200);
  if (shots) { await p.hl('button, a', 'จอง · '); await p.s('m08-picked'); await p.unhl(); await p.click('#cn-reserve .cn-vatwhy', null, 700); await p.s('m08b-inside'); await p.esc();
    await p.scrollTo('.gk-qty', null, 'center'); }   // back up: the booking bar is away while the summary is in sight
  await p.click('button, a', 'จอง · ', 1500); await p.until("document.querySelector('[name=first]')");
  await fill(p, 'main', PERSON);
  if (shots) {
    await p.scrollTo('h2, h3, b', 'แนะนำสำหรับทริปนี้', 'start', -90); await p.s('m09a-recommend');
    await p.scrollTo('h2', 'กรอกข้อมูลของคุณ', 'start', -90); await p.s('m09-form');
    await p.scrollTo('label', 'ฉันเป็นผู้ขับขี่หลัก', 'start', -90); await p.s('m09b-driver');
    await p.scrollTo('h2', 'บริการเสริม', 'start', -80); await p.hl('button[type=submit]'); await p.s('m10-addons'); await p.unhl();
  }
  await p.click('button[type=submit]', 'ถัดไป', 1200); await lastStep(p); await agree(p);
  if (shots) { await p.scrollTo('#cn-money, h2', shots && 'สรุปราคา', 'start', -90); await p.s('m11-price'); await p.scrollTo('h2', 'ตรวจสอบก่อนยืนยัน', 'start', -80); await p.hl('button', 'จองให้เสร็จสมบูรณ์'); await p.s('m11b-submit'); await p.unhl(); }
  if (late) { await p.until("!document.querySelector('#cn-late').hidden"); await p.scrollTo('#cn-done', null, 'center'); await p.hl('#cn-done'); await p.s(late); await p.unhl(); }
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 1000); await p.until(ON_PAY); await p.sleep(500);
  return p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`);
}
/** pays the booking fee on this page at the pretend provider (mock-beam/page.js): no real money. open: then the booking's page, as it is right after */
async function payFee(p, { open = true } = {}) {
  const ref = await p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`);
  await p.eval(`const post = (u, o) => fetch(u, { method: 'POST', ...o }), json = { 'content-type': 'application/json' }, nap = () => new Promise((ok) => setTimeout(ok, 500)); let url;
    for (let i = 0; i < 20 && !url; i++) { url = (await post('/api/bookings/${ref}/pay', { headers: json, body: '{}' }).then((r) => r.json())).url; if (!url) await nap(); }
    if (!url) throw new Error('no way to pay ${ref}');
    await post(url, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=promptpay' });
    for (let i = 0; i < 40; i++) { if ((await fetch('/api/bookings/${ref}/payment').then((r) => r.json())).status === 'confirmed') return; await nap(); }
    throw new Error('paid, and never confirmed: ${ref}');`);
  if (open) { await p.page(`#/trips/${ref}?new=1`, "document.querySelector('.cn-done') || document.querySelector('.cn-track')"); await p.sleep(500); }
}
async function book(p, o) { const ref = await hold(p, o); await payFee(p); return ref; }
const setBooking = (ref, cols) => put((tx) => tx`update booking.bookings set ${tx(cols)} where ref_no = ${ref}`);
/** the free-cancellation time is over, the rental still ahead */
const freeOver = (ref) => setBooking(ref, { free_cancel_until: new Date(Date.now() - 36e5) });
/** the shop says yes to the request to rent on, from its own side */
async function shopSays(ref) {
  const call = async (path, { token, shop, body } = {}) => { const r = await fetch(`${SITE}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${path} ${r.status} ${j.error}`); return j; };
  const [x] = await sql`select e.id, e.shop_id from booking.extensions e join booking.bookings b on b.id = e.booking_id where b.ref_no = ${ref} and e.status = 'waiting'`;
  const { token } = await call('/auth/dev/sign-in', { body: { email: 'demo@example.com' } });
  await call(`/partner/bookings/${ref}/extension/accept`, { token, shop: x.shop_id, body: { id: x.id } });
}
const manage = (p) => p.scrollTo('b', 'จัดการการจอง', 'start', -90);
const POP = '.gk-pop button, dialog button, [role=dialog] button, [role=alertdialog] button';

/** in a trip's panel: a day it runs with seats left, a few days ahead where there is a choice (still free to cancel) */
async function firstDay(p) {
  const free = "[...document.querySelectorAll('[role=dialog] [data-day]')].filter((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true')";
  await p.until(`${free}.length`);
  await p.eval(`const d = ${free}; const e = d[Math.min(3, d.length - 1)]; e.scrollIntoView({ block: 'center' }); e.click();`); await p.sleep(1000);
}

/* ---------- 1 · search to booked, the rental, the way back to it ---------- */
session('main', async (p) => {
  await p.page(`#/search?city=cnx&${DAYS}`, "document.querySelector('.cn-res__price')");   // the days booked below, so the home page's box has them too
  await p.page('#/home'); await p.s('m01-home', null, { tab: true });
  await p.click('button', 'จุดหมาย', 900); await p.s('m02-dest'); await p.esc();
  await p.click('button', 'วันรับรถ – วันคืนรถ', 900); await p.s('m03-dates'); await p.esc();
  await p.click('button', 'เวลารับ – คืน', 900); await p.s('m03b-time'); await p.esc();
  await p.page(`#/search?city=cnx&${DAYS}`, "document.querySelector('.cn-res__price')");
  await p.scrollTo('h1, h2', 'ร้านที่มีรถว่าง', 'start', -80); await p.hl('button', 'ตัวกรอง'); await p.s('m04-results');
  await p.unhl(); await p.click('button', 'ตัวกรอง', 1000); await p.s('m04b-filters'); await p.esc();
  await p.scrollTo('a', 'ดูรถที่ว่าง', 'center'); await p.hl('a', 'ดูรถที่ว่าง'); await p.s('m04c-card');
  await p.page(`#/search/nimman-wheels?${DAYS}`, "document.querySelector('.gk-qty__add')"); await p.s('m05-shop');
  await p.until("document.querySelector('.cn-shopaddr')"); await p.scrollTo('#cn-where', null, 'start', -60); await p.sleep(2500); await p.s('m05b-where');
  await p.scrollTo('h2', 'รีวิว', 'start', -130); await p.s('m06-reviews');
  const ref = await hold(p, { shots: true });
  await p.s('p01-pay');
  await payFee(p); await p.s('m12-confirmed');
  await p.scrollTo('h2, h3, b', 'รายละเอียดการจอง', 'start', -80); await p.s('m13-pin');
  await p.scrollTo('b, h2, h3, strong', 'สิ่งที่ต้องเตรียมวันรับรถ', 'start', -90); await p.s('m14-prepare');
  await p.scrollTo('.cn-bshop', null, 'start', -90); await p.s('m14c-contact');
  await manage(p); await p.s('m14b-manage');
  await p.scrollTo('.cn-bsum__title', 'การชำระเงิน', 'start', -90); await p.s('r03-paid');
  await p.page('#/trips/upcoming', "document.querySelector('.cn-trip__side')"); await p.s('m15-trips', null, { tab: true });
  await setBooking(ref, { status: 'picked_up', picked_up_at: new Date(), pick_at: atTen(0), return_at: atTen(3) }); await p.trip(ref); await p.s('m16-riding');
  await p.click('button', 'ส่งข้อความถึงร้าน', 1800); await p.s('h01-chat');
  await setBooking(ref, { status: 'returned', returned_at: new Date(), pick_at: atTen(-3), return_at: atTen(0) }); await p.trip(ref); await p.s('m17-done');
});

/* ---------- 2 · the 15 minutes run out ---------- */
session('pay', async (p) => {
  const ref = await hold(p, { days: daysFrom(25) });
  await put((tx) => tx`update booking.booking_fees set expires_at = now() - interval '1 second' where booking_id = (select id from booking.bookings where ref_no = ${ref})`);
  await p.page(`#/booking-payment/${ref}`, "document.querySelector('[data-booking-payment] .is-bad')"); await p.s('p02-expired');
  await hold(p, { days: soon, late: 'm11c-late' });
  await p.until("!document.querySelector('[data-norefund]').hidden"); await p.scrollTo('[data-norefund]', null, 'center'); await p.s('p01b-late');
});

/* ---------- renting on: free days, the shop's yes, and days past the free ones ---------- */
session('extend', async (p) => {
  const ref = await book(p, { days: daysFrom(77) });
  /* the bike went out yesterday, and is due back in two days; its days in the shop's calendar move with it */
  await put(async (tx) => {
    const move = (n) => tx`update shop.inventory_days d set units_sold = units_sold + ${n}::int from booking.bookings b join booking.booking_items i on i.booking_id = b.id
      where b.ref_no = ${ref} and d.fleet_line_id = i.fleet_line_id and d.day >= (b.pick_at at time zone 'Asia/Bangkok')::date and d.day < (b.return_at at time zone 'Asia/Bangkok')::date`;
    await move(-1); await tx`update booking.bookings set status = 'picked_up', picked_up_at = ${atTen(-1)}, pick_at = ${atTen(-1)}, return_at = ${atTen(2)} where ref_no = ${ref}`; await move(1);
  });
  const open = async (n) => { await p.click('[data-act=extend]', null, 900); await p.until("document.querySelector('[role=dialog] [data-to]')");
    await p.eval(`const s=document.querySelector('[role=dialog] [data-to]'); s.value=${JSON.stringify(dayIn(n))}; s.dispatchEvent(new Event('change',{bubbles:true}));`); await p.sleep(700); await p.until("!document.querySelector('[role=dialog] [data-ok]').disabled"); };
  await p.trip(ref); await p.scrollTo('.cn-manage', null, 'center'); await p.hl('[data-act=extend]'); await p.s('e01-button'); await p.unhl();
  await open(5); await p.hl('[role=dialog] [data-ok]'); await p.s('e02-free'); await p.unhl();
  await p.click('[role=dialog] [data-ok]', null, 1500); await p.trip(ref); await p.until("document.querySelector('[data-extwait]')"); await p.scrollTo('.cn-manage', null, 'center'); await p.s('e03-wait');
  await shopSays(ref); await p.trip(ref); await p.s('e04-new-return');
  await manage(p); await open(7); await p.hl('[role=dialog] [data-ok]'); await p.s('e05-over'); await p.unhl();
  await p.click('[role=dialog] [data-ok]', null, 1200); await p.until(ON_PAY); await p.sleep(500); await p.s('e06-over-pay');
  await payFee(p, { open: false }); await p.trip(ref); await p.until("document.querySelector('[data-parts]')");
  await p.scrollTo('[data-parts]', null, 'center'); await p.s('e07-added');
});

/* ---------- 3 · new dates: with a difference to pay, and with a smaller fee ---------- */
session('change', async (p) => {
  let n = 30; while (+dayIn(n).slice(8) > 20) n++;   // the 1st to the 20th: room for a longer rental in the same month
  const ref = await book(p, { days: daysFrom(n) });
  /* the kit's calendar numbers its days from 1970 (data-n); it opens on the month of the booking, so the new days are in that month too */
  const pickDays = async (from, to) => {
    for (const d of [from, to]) {
      const day = `[role=dialog] .gk-rp__d[data-n="${Date.parse(d) / 864e5}"]`;
      await p.click(day, null, 700);
    }
  };
  await p.trip(ref); await manage(p); await p.hl('button', 'เปลี่ยนวันที่'); await p.s('d01-manage'); await p.unhl();
  await p.click('button', 'เปลี่ยนวันที่', 1500); await pickDays(dayIn(n), dayIn(n + 8)); await p.sleep(1200); await p.hl('[role=dialog] [data-ok]'); await p.s('d02-dates'); await p.unhl();
  await p.click('[role=dialog] [data-ok]', null, 1800); await p.trip(ref); await manage(p); await p.s('d03-hold');
  await put((tx) => tx`delete from booking.date_changes where booking_id = (select id from booking.bookings where ref_no = ${ref})`);
  await p.trip(ref); await manage(p); await p.click('button', 'เปลี่ยนวันที่', 1500); await pickDays(dayIn(n), dayIn(n + 1)); await p.sleep(1200); await p.hl('[role=dialog] [data-ok]'); await p.s('d04-less'); await p.unhl();
  /* as many days, cheaper ones (the shop's price for them is lower): two ways to choose from */
  await put((tx) => tx`update shop.inventory_days d set price_per_day = 16000 from booking.bookings b join booking.booking_items i on i.booking_id = b.id
    where b.ref_no = ${ref} and d.fleet_line_id = i.fleet_line_id and d.day >= ${dayIn(n + 4)}::date and d.day < ${dayIn(n + 7)}::date`);
  await p.trip(ref); await manage(p); await p.click('button', 'เปลี่ยนวันที่', 1500); await pickDays(dayIn(n + 4), dayIn(n + 7)); await p.until("document.querySelector('[role=dialog] [data-ways] [role=radio], [role=dialog] [data-ways] input')"); await p.sleep(600);
  await p.scrollTo('[role=dialog] [data-ways]', null, 'end'); await p.hl('[role=dialog] [data-ways]'); await p.s('d05-ways'); await p.unhl();
});

/* ---------- 4 · I cancel: in time, and too late ---------- */
session('cancel', async (p) => {
  const ref = await book(p, { days: daysFrom(52) });
  await p.trip(ref); await manage(p); await p.hl('button', 'ยกเลิกการจอง'); await p.s('c01-manage'); await p.unhl();
  await p.click('.cn-manage button', 'ยกเลิกการจอง', 1200); await p.s('c02-confirm');
  await p.click(POP, 'ยกเลิกการจอง', 1800); await p.trip(ref); await p.s('c03-cancelled');
  await p.scrollTo('.cn-warnbox', null, 'start', -90); await p.s('r05-cancelled');
  await p.page('#/trips/cancelled', "document.querySelector('.cn-trip__side')"); await p.s('c04-list');
  const late = await book(p, { days: daysFrom(57) }); await freeOver(late);
  await p.trip(late); await manage(p); await p.s('c05-late');
  await p.click('.cn-manage button', 'ยกเลิกการจอง', 1200); await p.s('c06-late-confirm');
});

/* ---------- 5 · the shop has no bike · nobody came ---------- */
session('shop', async (p) => {
  const ref = await book(p, { days: daysFrom(62) });
  await setBooking(ref, { cannot_supply_at: new Date(), cannot_supply_reason: 'รถเสียกะทันหัน ซ่อมไม่ทันวันรับรถ', pms_status: 'conflict', overbooked_at: new Date(), overbooking_deadline: new Date(), overbooking_escalated_at: new Date() });
  await p.trip(ref); await p.until("document.querySelector('.cn-alts a, .cn-alts button')"); await p.s('o02-late');
  await p.scrollTo('h2', 'ร้านอื่นที่มีรถว่างวันเดียวกัน', 'start', -80); await p.sleep(600); await p.hl('.cn-alts button, .cn-alts a', 'ดูรถว่าง'); await p.s('o03-alts'); await p.unhl();
  await manage(p); await p.s('o04-free-cancel');
  const gone = await book(p, { days: daysFrom(67) }); await setBooking(gone, { status: 'no_show', no_show_at: new Date() });
  await p.trip(gone); await p.s('n01-noshow');
  await p.scrollTo('button', 'ส่งข้อความถึงร้าน', 'center'); await p.hl('button', 'ส่งข้อความถึงร้าน'); await p.s('n02-message');
});

/* ---------- 6 · a review ---------- */
session('review', async (p) => {
  const ref = await book(p, { days: daysFrom(72) }); await setBooking(ref, { status: 'returned', pick_at: atTen(-3), return_at: atTen(0), picked_up_at: atTen(-3), returned_at: new Date() });
  await p.trip(ref); await p.scrollTo('b', 'การเช่าครั้งนี้เป็นอย่างไร', 'start', -90); await p.hl('button', 'เขียนรีวิว'); await p.s('m17b-review-btn');
  await p.unhl(); await p.click('[data-act=review]', null, 1500);
  const st = await p.eval(`const box=document.querySelector('[data-stars]').getBoundingClientRect(); return {x:box.right-6, y:box.top+box.height/2};`);   // the right half of the last star: 10/10
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: st.x, y: st.y, button: 'left', clickCount: 1 });
  await p.eval(`const ta=document.querySelector('.cn-reviewform textarea'); ta.value='รถสะอาด พนักงานใจดี ส่งรถตรงเวลา แนะนำเลยครับ'; ta.dispatchEvent(new Event('input',{bubbles:true}));`);
  await p.sleep(500); await p.s('m18b-review-filled');
  await p.hl('button', 'ส่งรีวิว'); await p.s('m18c-review-send'); await p.unhl(); await p.click('button', 'ส่งรีวิว', 2000);
  await p.trip(ref); await p.scrollTo('.cn-bsum__title', 'รีวิวของคุณ', 'start', -90); await p.s('m19b-reviewed');
});

/* ---------- 7 · help ---------- */
session('misc', async (p) => {
  await p.page('#/help'); await p.s('h02-help');
  await p.scrollTo('h2, h3, b, p', 'ยังหาคำตอบไม่เจอ', 'center'); await p.s('h03-contact');
});

/* ---------- 8 · a trip with the bike, add-ons after booking, the activities page ---------- */
session('tours', async (p) => {
  await p.page(`#/search?city=cnx&${daysFrom(12)}`, "document.querySelector('.cn-res__price')");
  await p.page('#/search/nimman-wheels', "document.querySelector('.gk-qty__add')"); await p.click('.gk-qty__add', null, 1500);
  await p.click('button, a', 'จอง · ', 2500);
  await fill(p, 'main', PERSON);
  await p.scrollTo('h2, h3', 'ทริปในวันที่คุณอยู่', 'start', -90); await p.hl('button', 'เลือกวัน'); await p.s('t01-trip-row');
  await p.unhl(); await p.click('button', 'เลือกวัน', 1500); await p.s('t02-trip-detail');
  await firstDay(p);
  await p.scrollTo('[role=dialog] *', 'เลือกวัน', 'start', 0); await p.hl('[role=dialog] button', 'เพิ่มในการจอง'); await p.s('t03-trip-pick');
  await p.unhl(); await p.click('[role=dialog] button', 'เพิ่มในการจอง', 3500);
  await p.scrollTo('h2, h3', 'ทริปในวันที่คุณอยู่', 'start', -90); await p.s('t04-trip-added');
  await p.click('button[type=submit]', 'ถัดไป', 1500);
  await lastStep(p);
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมกัน', 'start', -90); await p.s('t05-trip-review');
  await agree(p);
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 1000); await p.until(ON_PAY);
  const id = await p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`); await payFee(p);
  await p.trip(id); await p.sleep(1200);
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90); await p.s('t06-trip-on-booking');
  /* add-ons after booking */
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.hl('button', 'เพิ่มบริการเสริม'); await p.s('u01-manage');
  await p.unhl(); await p.click('button', 'เพิ่มบริการเสริม', 1500); await p.s('u02-addons');
  await clickN(p, '[role=dialog] label', 'เสื้อกันฝน', 500); await p.hl('[role=dialog] button', 'เพิ่มในการจอง'); await p.s('u03-picked');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'เพิ่มในการจอง', 1200); await p.s('u04-added');
  await p.trip(id); await p.scrollTo('h2, h3, b', 'รถที่จอง', 'start', -90); await p.s('u05-updated');

  /* the activities page: a trip on its own */
  await p.page('#/activities', "document.querySelector('.gk-lst__link')"); await p.s('a01-activities', null, { tab: true });
  await p.eval(`const a=[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.trim().startsWith('ดำน้ำตื้นรอบเกาะเต่า')); a.scrollIntoView({block:'center'}); (a.closest('li, article, .gk-lst__item')||a).classList.add('__hl');`); await p.sleep(500);
  await p.s('a02-card');
  await p.unhl(); await p.eval(`[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.trim().startsWith('ดำน้ำตื้นรอบเกาะเต่า')).click()`); await p.sleep(1800); await p.s('a03-trip');
  await firstDay(p);
  await p.scrollTo('[role=dialog] *', 'เลือกวัน', 'start', 0); await p.s('a04-pick');
  await fill(p, '[role=dialog]', { ...PERSON, pickup: 'แม่หาด รีสอร์ท' });
  await p.eval(`const e=[...document.querySelectorAll('[role=dialog] *')].find(e=>!e.children.length && e.textContent.trim()==='ข้อมูลผู้จอง'); e && e.scrollIntoView({block:'start'});`); await p.sleep(400); await p.hl('[role=dialog] button', 'จองทริปนี้'); await p.s('a05-form');
  await p.unhl(); await p.click('[role=dialog] button', 'จองทริปนี้', 2500); await p.s('a06-booked');
  await clickN(p, '[role=dialog] a, [role=dialog] button', 'ดูในการจองของฉัน', 2500);
  await p.eval(`const b=[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง'); b.scrollIntoView({block:'center'}); b.classList.add('__hl');`); await p.sleep(400);
  await p.s('a07-list', null, { tab: true });
  await p.unhl(); await p.eval(`[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง').click()`); await p.sleep(1800);
  await p.scrollTo('[role=dialog] button', 'ยกเลิกการจองทริป', 'center'); await p.hl('[role=dialog] button', 'ยกเลิกการจองทริป'); await p.s('a08-panel');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'ยกเลิกการจองทริป', 1200); await p.s('a09-cancel');
  await clickN(p, 'button', 'ไม่ยกเลิก', 800);
  /* the organizer closes the round (weather): the booking is cancelled for free */
  await put((tx) => tx`update tour.bookings set status = 'cancelled', cancelled_by = 'shop', cancel_reason = 'คลื่นลมแรง เรือออกไม่ได้', cancelled_at = now() where bike_booking_id is null and customer_id = (select id from core.users where email = ${p.email})`);
  await p.page('#/trips/cancelled'); await p.sleep(800);
  await p.scrollTo('*', 'ผู้จัดยกเลิกรอบนี้', 'center'); await p.s('a10-shop-cancelled', null, { tab: true });
});

/* ---------- 9 · a bike + trip package ---------- */
session('pkg', async (p) => {
  const dlgScroll = (text) => p.eval(`const e=[...document.querySelectorAll('[role=dialog] *')].find(e=>!e.children.length && e.textContent.trim()===${JSON.stringify(text)}); e && e.scrollIntoView({block:'start'});`).then(() => p.sleep(400));
  await p.page('#/activities', "document.querySelector('.gk-lst__link')");
  await p.scrollTo('h2, h3', 'แพ็กเกจรถ + ทริป', 'start', -80);
  await p.eval(`const a=[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.includes('Honda ADV 160 + ขี่รถเที่ยวม่อนแจ่ม')); a.scrollIntoView({block:'center', inline:'center'}); (a.closest('li, article, .gk-lst__item')||a).classList.add('__hl');`); await p.sleep(500);
  await p.s('k01-row');
  await p.unhl(); await p.click('.gk-lst__link', 'Honda ADV 160 + ขี่รถเที่ยวม่อนแจ่ม', 2000); await p.s('k02-panel');
  await dlgScroll('ทริปในแพ็กเกจ'); await p.s('k04-trip');
  await dlgScroll('สรุปราคา'); await p.hl('[role=dialog] button', 'จองแพ็กเกจ'); await p.s('k05-sum');
  await p.unhl(); await p.click('[role=dialog] button', 'จองแพ็กเกจ', 3000);
  await p.s('k06-book');
  await fill(p, 'main', PERSON);
  await p.click('button[type=submit]', 'ถัดไป', 1500);
  await lastStep(p);
  await p.scrollTo('h2, h3, b', 'สรุปราคา', 'start', -90); await p.s('k07-summary');
  await agree(p);
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 1000); await p.until(ON_PAY);
  const id = await p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`); await payFee(p);
  await p.trip(id); await p.sleep(1200);
  await p.s('k08-booked');
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90); await p.s('k09-trip');
  await p.scrollTo('h2, h3, b', 'การชำระเงิน', 'start', -90); await p.s('k10-pay');
  /* cancel the trip of the package: the panel warns about the discount */
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90);
  await p.eval(`[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง').click()`); await p.sleep(1800);
  await p.scrollTo('[role=dialog] button', 'ยกเลิกการจองทริป', 'center'); await p.hl('[role=dialog] button', 'ยกเลิกการจองทริป'); await p.s('k11-panel');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'ยกเลิกการจองทริป', 1200); await p.s('k12-cancel');
});

/* ---------- 10 · signing in, and finding a booking without an account ---------- */
session('signin', async (p) => {
  await p.page('#/signin', "document.querySelector('main button')");
  await p.click('main button, main [role=tab]', 'อีเมล', 600);
  /* the sample accounts are only on this test machine; SMS comes later: neither is what customers see */
  await p.eval(`[...document.querySelectorAll('main details, main summary')].filter(e=>/บัญชีตัวอย่าง/.test(e.innerText)).forEach(e=>(e.closest('details')||e).style.display='none'); const t=[...document.querySelectorAll('main button, main [role=tab]')].find(b=>b.innerText.trim()==='อีเมล'); const g=t?.closest('[role=tablist], .gk-seg'); if(g) g.style.display='none';`);
  await p.s('s01-signin');
  await p.eval(`const i=[...document.querySelectorAll('main input[type=email], main input[name=email]')].find(e=>e.getClientRects().length); if(i){i.value='somchai@example.com'; i.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await p.hl('main button', 'ส่งรหัส'); await p.s('s02-email');
  await p.page('#/find', "document.querySelector('main input')"); await p.s('s03-find');
}, { signedIn: false });

/* two browsers at a time: each set has its own customer, so they do not meet */
await Promise.all([0, 1].map(async () => { while (sets.length) await sets.shift()(); }));
await sql.end();
if (failed) { console.log(`${failed} sets failed: see _failed-*.png in ${OUT}`); process.exit(1); }
