// Capture every screen of the customer guide (needs the dev server on 5192 and, for the sign-in screens, the API).
// node scripts/customer-guide/shoot.mjs [main,review,cancel,shop,refund,misc,tours,pkg,signin]
// Capture every screen of the customer guide. Demo data (?data=local) for flows, the real API only for read-only sign-in pages.
import { launch } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
const OUT = process.env.OUT || `${tmpdir()}/customer-guide-raw`;   // raw PNGs; make-images.mjs turns them into public/guide/img
mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? process.argv[2].split(',') : null;
const O = 'http://localhost:5192/?data=local&lang=th';

const HL = `.__hl{outline:3px solid #2563eb !important;outline-offset:4px !important;border-radius:14px;box-shadow:0 0 0 9px rgba(37,99,235,.18) !important;position:relative;z-index:5}
.cn-sim{display:none !important}
body.__notab .cn-lqwrap{display:none !important}`;

async function session(fn) {
  const p = await launch(process.env.PORT ? { port: +process.env.PORT } : {});
  p.hl = async (css, text) => { await p.eval(`document.querySelectorAll('.__hl').forEach(e=>e.classList.remove('__hl')); const e=[...document.querySelectorAll(${JSON.stringify(css)})].filter(e=>e.getClientRects().length).find(e=>${text ? `(e.innerText||e.textContent||e.value||'').includes(${JSON.stringify(text)})` : 'true'}); if(e) e.classList.add('__hl'); return !!e;`); };
  p.unhl = () => p.eval(`document.querySelectorAll('.__hl').forEach(e=>e.classList.remove('__hl'))`);
  p.s = async (name, clip, { tab = false } = {}) => { await p.eval(`document.body.classList.toggle('__notab', ${!tab})`); await p.css(HL); await p.sleep(250); await p.shot(`${OUT}/${name}.png`, clip); console.log('  ✓', name); };
  p.store = (code) => p.eval(`const u = performance.getEntriesByType('resource').map(e=>e.name).find(n=>/\\/src\\/store\\.js/.test(n)) || '/src/store.js'; const { store } = await import(u); ${code}`);
  p.reopen = async (h) => { await p.hash('#/home', 600); await p.hash(h, 1400); };
  try { await fn(p); } finally { if (p.logs.length) console.log('  page errors:', p.logs.slice(0, 3)); await p.close(); }
}

/** search → shop → pick the first model's plan row (0 flex, 1 flex+insurance, 2 non-refundable) → details → pay → book. Returns the booking id. */
async function book(p, { row = 0, pay = 'shop', shots = false, first = 'สมชาย' } = {}) {
  await p.goto(O + '#/search/nimman-wheels', 2500);
  await p.scrollTo('h2', 'รถที่ว่าง');
  await p.eval(`document.querySelectorAll('.gk-qty__add')[${row}].scrollIntoView({block:'center'})`); await p.sleep(400);
  if (shots) { await p.eval(`const b=document.querySelectorAll('.gk-qty__add')[${row}]; b.scrollIntoView({block:'center'}); window.scrollBy(0, 120);`); await p.sleep(500); await p.hl('.gk-qty__add'); await p.s('m07-plans'); }
  await p.eval(`document.querySelectorAll('.gk-qty__add')[${row}].click()`); await p.sleep(900);
  if (shots) { await p.hl('button, a', 'จอง · '); await p.s('m08-picked'); }
  await p.click('button, a', 'จอง · ', 2000);
  await p.eval(`const set=(n,v)=>{const e=document.querySelector('[name='+n+']'); e.value=v; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));}; set('first',${JSON.stringify(first)}); set('last','ใจดี'); set('email','somchai@example.com'); set('phone','0812345678');`);
  if (shots) {
    await p.scrollTo('h2, h3, b', 'แนะนำสำหรับทริปนี้', 'start', -90); await p.s('m09a-recommend');
    await p.scrollTo('h2', 'กรอกข้อมูลของคุณ', 'start', -90); await p.s('m09-form');
    await p.scrollTo('label', 'ฉันเป็นผู้ขับขี่หลัก', 'start', -90); await p.s('m09b-driver');
    await p.eval(`document.querySelector('[name=addons][value=rain]').click()`); await p.sleep(300);
    await p.scrollTo('h2', 'บริการเสริม', 'start', -80); await p.hl('button[type=submit]'); await p.s('m10-addons');
  }
  await p.click('button[type=submit]', 'ถัดไป', 1500);
  if (pay !== 'shop') { await p.eval(`document.querySelector('[name=pay][value=${pay}]').click()`); await p.sleep(400); }
  for (let i = 0; i < 30 && !(await p.eval(`return [...document.querySelectorAll('main label')].some(l=>l.innerText.includes('ฉันอ่านและยอมรับ'))`)); i++) await p.sleep(250);
  await p.eval(`const l=[...document.querySelectorAll('main label')].find(l=>l.innerText.includes('ฉันอ่านและยอมรับ')); const i=l.querySelector('input')||document.getElementById(l.htmlFor); if(!i.checked) i.click();`); await p.sleep(300);
  if (shots === 'pay' || shots === true) { await p.scrollTo('h2', 'คุณต้องการชำระเงินอย่างไร', 'start', -80); await p.s(shots === true ? 'm11-pay' : 'r01-pay'); await p.scrollTo('h2', 'ตรวจสอบก่อนยืนยัน', 'start', -80); await p.hl('button', 'จองให้เสร็จสมบูรณ์'); await p.s(shots === true ? 'm11b-submit' : 'r01b-submit'); }
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 3000);
  return p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`);
}

const want = (k) => !only || only.includes(k);

/* ---------- 1 · main flow: search to booked ---------- */
if (want('main')) await session(async (p) => {
  console.log('main');
  await p.goto(O + '#/home', 2500);
  await p.s('m01-home', null, { tab: true });
  await p.hl('.cn-sbox__f, button', 'จุดหมาย'); await p.s('m01b-home-dest');
  await p.click('button', 'จุดหมาย', 900); await p.s('m02-dest');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(500);
  await p.click('button', 'วันรับรถ – วันคืนรถ', 900); await p.s('m03-dates');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(500);
  await p.click('button', 'เวลารับ – คืน', 900); await p.s('m03b-time');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(500);
  await p.goto(O + '#/home', 2000);
  await p.click('button[type=submit]', 'ค้นหา', 2200);
  await p.scrollTo('h1, h2', 'ร้านที่มีรถว่าง', 'start', -80); await p.hl('button', 'ตัวกรอง'); await p.s('m04-results');
  await p.unhl(); await p.click('button', 'ตัวกรอง', 1000); await p.s('m04b-filters');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.sleep(600);
  await p.goto(O + '#/search?city=chiang-mai', 2500);
  await p.scrollTo('a', 'ดูรถที่ว่าง', 'center'); await p.hl('a', 'ดูรถที่ว่าง'); await p.s('m04c-card');
  await p.goto(O + '#/search/nimman-wheels', 2500); await p.s('m05-shop');
  await p.scrollTo('h2', 'รีวิว', 'start', -130); await p.s('m06-reviews');
  const id = await book(p, { shots: true });
  await p.s('m12-confirmed');
  await p.scrollTo('h2, h3, b', 'รายละเอียดการจอง', 'start', -80); await p.s('m13-pin');
  await p.scrollTo('b, h2, h3, strong', 'สิ่งที่ต้องเตรียมวันรับรถ', 'start', -90); await p.s('m14-prepare');
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.s('m14b-manage');
  console.log('booking', id);
  await p.hash('#/trips/upcoming', 1500); await p.s('m15-trips', null, { tab: true });
  /* the shop hands the bike over (the shop does this in its own web; the demo button stands in) */
  await p.reopen(`#/trips/${id}`);
  await p.store(`await store.shopStep(${JSON.stringify(id)}, 'pickup')`); await p.reopen(`#/trips/${id}`); await p.s('m16-riding');
  await p.store(`await store.shopStep(${JSON.stringify(id)}, 'return')`); await p.reopen(`#/trips/${id}`); await p.s('m17-done');
  await p.scrollTo('b', 'การเช่าครั้งนี้เป็นอย่างไร', 'start', -90); await p.hl('button', 'เขียนรีวิว'); await p.s('m17b-review-btn');
  await p.unhl(); await p.click('[data-act=review]', null, 1500); console.log(await p.eval(`return [...document.querySelectorAll('body > *')].map(e=>e.tagName+'.'+e.className).join(' ; ')`)); await p.s('m18-review');
  console.log(await p.eval(`return [...document.querySelectorAll('.gk-modal button, .gk-modal input, .gk-modal textarea, dialog button, dialog input, dialog textarea')].map(e=>e.tagName+'|'+(e.name||'')+'|'+(e.getAttribute('aria-label')||e.innerText||e.value||'').slice(0,40)).join('\\n')`));
});

/* ---------- 2 · review: fill and send ---------- */
if (want('review')) await session(async (p) => {
  console.log('review');
  const id = await book(p);
  await p.store(`await store.shopStep(${JSON.stringify(id)}, 'pickup'); await store.shopStep(${JSON.stringify(id)}, 'return')`);
  await p.reopen(`#/trips/${id}`);
  await p.click('[data-act=review]', null, 1500); console.log(await p.eval(`return [...document.querySelectorAll('body > *')].map(e=>e.tagName+'.'+e.className).join(' ; ')`));
  /* the stars: tap the right half of the last star (10/10), then the text */
  const st = await p.eval(`const s=[...document.querySelectorAll('[data-stars] *')].filter(e=>e.getClientRects().length && e.children.length===0 || e.tagName==='svg'); const box=document.querySelector('[data-stars]').getBoundingClientRect(); return {x:box.right-6, y:box.top+box.height/2, html: document.querySelector('[data-stars]').innerHTML.slice(0,300)};`);
  console.log(st.html);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: st.x, y: st.y, button: 'left', clickCount: 1 });
  await p.sleep(400);
  await p.eval(`const ta=document.querySelector('.cn-reviewform textarea'); ta.value='รถสะอาด พนักงานใจดี ส่งรถตรงเวลา แนะนำเลยครับ'; ta.dispatchEvent(new Event('input',{bubbles:true}));`);
  await p.sleep(500); await p.s('m18b-review-filled');
  await p.hl('button', 'ส่งรีวิว'); await p.s('m18c-review-send');
  await p.unhl(); await p.click('button', 'ส่งรีวิว', 1500); await p.s('m19-reviewed-toast');
  await p.sleep(1500); await p.reopen(`#/trips/${id}`); await p.scrollTo('.cn-bsum__title', 'รีวิวของคุณ', 'start', -90); await p.s('m19b-reviewed');
});

/* ---------- 3 · I cancel ---------- */
if (want('cancel')) await session(async (p) => {
  console.log('cancel');
  const id = await book(p);
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.hl('button', 'ยกเลิกการจอง'); await p.s('c01-manage');
  await p.unhl(); await p.click('button', 'ยกเลิกการจอง', 1000); await p.s('c02-confirm');
  await p.click('.gk-pop button, dialog button, [role=dialog] button, [role=alertdialog] button', 'ยกเลิกการจอง', 900); await p.reopen(`#/trips/${id}`); await p.sleep(7000); await p.s('c03-cancelled');
  await p.hash('#/trips/cancelled', 1500); await p.s('c04-list');
  /* change dates (on a fresh booking) */
  const id2 = await book(p, { first: 'สมหญิง' });
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.hl('button', 'เปลี่ยนวันที่'); await p.s('d01-manage');
  await p.unhl(); await p.click('button', 'เปลี่ยนวันที่', 1500); await p.s('d02-dates');

  /* late cancel fee: a booking whose free-cancel time has passed */
  await p.store(`store.updateBooking(${JSON.stringify(id2)}, { freeCancelUntil: new Date(Date.now()-3600e3).toISOString() })`);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await p.reopen(`#/trips/${id2}`); await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.s('c05-late');
  await p.click('button', 'ยกเลิกการจอง', 1000); await p.s('c06-late-confirm');
});

/* ---------- 4 · the shop cancels / cannot find a bike / no-show ---------- */
if (want('shop')) await session(async (p) => {
  console.log('shop');
  const id = await book(p);
  await p.store(`store.updateBooking(${JSON.stringify(id)}, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: 0, cancelledBy: 'shop' })`);
  await p.reopen(`#/trips/${id}`); await p.s('x01-shop-cancelled');
  await p.scrollTo('button', 'จองร้านนี้อีกครั้ง', 'center'); await p.s('x02-again');
  /* overbooking: still within the shop's time to find a bike */
  const id2 = await book(p, { first: 'สมศักดิ์' });
  await p.store(`store.updateBooking(${JSON.stringify(id2)}, { overbooking: { deadline: new Date(Date.now()+3*3600e3).toISOString(), late: false } })`);
  await p.reopen(`#/trips/${id2}`); await p.s('o01-waiting');
  await p.store(`store.updateBooking(${JSON.stringify(id2)}, { overbooking: { deadline: new Date(Date.now()-600e3).toISOString(), late: true } })`);
  await p.reopen(`#/trips/${id2}`); await p.sleep(1500); await p.s('o02-late');
  await p.scrollTo('h2', 'ร้านอื่นที่มีรถว่างวันเดียวกัน', 'start', -80); await p.sleep(800); await p.hl('.cn-alts button, .cn-alts a', 'ดูรถว่าง'); await p.s('o03-alts'); await p.unhl();
  console.log(await p.eval(`return [...document.querySelectorAll('.cn-alts button, .cn-alts a')].map(e=>(e.innerText||'').trim().slice(0,40)).join(' | ')`));
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.s('o04-free-cancel');

  /* no-show */
  const id3 = await book(p, { first: 'สมปอง' });
  await p.store(`await store.shopStep(${JSON.stringify(id3)}, 'no-show')`);
  await p.reopen(`#/trips/${id3}`); await p.s('n01-noshow');
  await p.scrollTo('button', 'ส่งข้อความถึงร้าน', 'center'); await p.hl('button', 'ส่งข้อความถึงร้าน'); await p.s('n02-message');
  await p.unhl(); await p.click('button', 'ส่งข้อความถึงร้าน', 1800); await p.s('h01-chat');
});

/* ---------- 5 · paid online, then cancel: the refund ---------- */
if (want('refund')) await session(async (p) => {
  console.log('refund');
  const id = await book(p, { pay: 'promptpay', shots: 'pay' });
  await p.s('r02-after-pay');
  console.log((await p.text()).slice(0, 600));
  await p.scrollTo('h2, b', 'การชำระเงิน', 'start', -90); await p.s('r03-paid');
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90);
  await p.click('button', 'ยกเลิกการจอง', 1000); await p.s('r04-cancel-refund');
  await p.click('.gk-pop button, dialog button, [role=dialog] button, [role=alertdialog] button', 'ยกเลิกการจอง', 1500); await p.s('r05-cancelled');
  /* the non-refundable price */
  const id2 = await book(p, { row: 2, pay: 'promptpay', first: 'สมใจ' });
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.s('r06-nonref');
  await p.click('button', 'ยกเลิกการจอง', 1000); await p.s('r07-nonref-confirm');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  const id3 = await book(p, { pay: 'promptpay', first: 'สมพร' });
  await p.store(`store.updateBooking(${JSON.stringify(id3)}, { freeCancelUntil: new Date(Date.now()-3600e3).toISOString() })`);
  await p.reopen(`#/trips/${id3}`); await p.scrollTo('b', 'จัดการการจอง', 'start', -90);
  await p.click('button', 'ยกเลิกการจอง', 1000); await p.s('r08-partial-refund');
});

/* ---------- 6 · help, notifications ---------- */
if (want('misc')) await session(async (p) => {
  console.log('misc');
  await p.goto(O + '#/help', 2500); await p.s('h02-help');
  await p.scrollTo('h2, h3, b, p', 'ยังหาคำตอบไม่เจอ', 'center'); await p.s('h03-contact');
  await p.goto(O + '#/home', 2000); await p.click('button[aria-label="การแจ้งเตือน"]', null, 1200).catch((e) => console.log(e.message)); await p.s('h04-notif');
});


const clickN = async (p, css, text, wait = 800) => { const ok = await p.eval(`const e=[...document.querySelectorAll(${JSON.stringify(css)})].filter(e=>e.getClientRects().length).find(e=>(e.textContent||'').replace(/\\s+/g,' ').includes(${JSON.stringify(text)})); if(!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true;`); if (!ok) throw new Error('no ' + text); await p.sleep(wait); };
const fill = (p, scope, v) => p.eval(`const d=document.querySelector(${JSON.stringify(scope)}); const set=(n,x)=>{const e=d.querySelector('[name='+n+']'); if(!e) return; e.value=x; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));}; ${Object.entries(v).map(([k, x]) => `set(${JSON.stringify(k)},${JSON.stringify(x)});`).join('')}`);
const PERSON = { first: 'สมชาย', last: 'ใจดี', email: 'somchai@example.com', phone: '0812345678' };

/* ---------- 8 · a trip with the bike, add-ons after booking, the activities page ---------- */
if (want('tours')) await session(async (p) => {
  console.log('tours');
  await p.goto(O + '#/search/nimman-wheels', 3000);
  await p.scrollTo('h2', 'รถที่ว่าง'); await p.sleep(800); await p.click('.gk-qty__add', null, 1500);
  await p.click('button, a', 'จอง · ', 2500);
  await fill(p, 'main', PERSON);
  await p.scrollTo('h2, h3', 'ทริปในวันที่คุณอยู่', 'start', -90); await p.hl('button', 'เลือกวัน'); await p.s('t01-trip-row');
  await p.unhl(); await p.click('button', 'เลือกวัน', 1500); await p.s('t02-trip-detail');
  await p.click('[data-day="2026-12-20"]', null, 900); await clickN(p, '[role=dialog] button', '08:00–14:00');
  await p.scrollTo('[role=dialog] *', 'เลือกวัน', 'start', 0).catch(() => {}); await p.hl('[role=dialog] button', 'เพิ่มในการจอง'); await p.s('t03-trip-pick');
  await p.unhl(); await p.click('[role=dialog] button', 'เพิ่มในการจอง', 3500);
  await p.scrollTo('h2, h3', 'ทริปในวันที่คุณอยู่', 'start', -90); await p.s('t04-trip-added');
  await p.click('button[type=submit]', 'ถัดไป', 1500);
  for (let i = 0; i < 30 && !(await p.eval(`return [...document.querySelectorAll('main label')].some(l=>l.innerText.includes('ฉันอ่านและยอมรับ'))`)); i++) await p.sleep(250);
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมกัน', 'start', -90); await p.s('t05-trip-review');
  await p.eval(`const l=[...document.querySelectorAll('main label')].find(l=>l.innerText.includes('ฉันอ่านและยอมรับ')); const i=l.querySelector('input')||document.getElementById(l.htmlFor); if(!i.checked) i.click();`); await p.sleep(300);
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 3500);
  const id = await p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`);
  await p.reopen(`#/trips/${id}`); await p.sleep(1500);
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90); await p.s('t06-trip-on-booking');
  /* add-ons after booking */
  await p.scrollTo('b', 'จัดการการจอง', 'start', -90); await p.hl('button', 'เพิ่มบริการเสริม'); await p.s('u01-manage');
  await p.unhl(); await p.click('button', 'เพิ่มบริการเสริม', 1500); await p.s('u02-addons');
  await clickN(p, '[role=dialog] label', 'เสื้อกันฝน', 500); await p.hl('[role=dialog] button', 'เพิ่มในการจอง'); await p.s('u03-picked');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'เพิ่มในการจอง', 1200); await p.s('u04-added');
  await p.sleep(5000); await p.reopen(`#/trips/${id}`); await p.scrollTo('h2, h3, b', 'รถที่จอง', 'start', -90); await p.s('u05-updated');

  /* the activities page: a trip on its own */
  await p.goto(O + '#/activities', 3000); await p.s('a01-activities', null, { tab: true });
  await p.eval(`const a=[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.trim().startsWith('ดำน้ำตื้นรอบเกาะเต่า')); a.scrollIntoView({block:'center'}); (a.closest('li, article, .gk-lst__item')||a).classList.add('__hl');`); await p.sleep(500);
  await p.s('a02-card');
  await p.unhl(); await p.eval(`[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.trim().startsWith('ดำน้ำตื้นรอบเกาะเต่า')).click()`); await p.sleep(1800); await p.s('a03-trip');
  await p.click('[role=dialog] [data-day="2026-12-19"]', null, 900); await clickN(p, '[role=dialog] button', '09:00–16:00');
  await p.scrollTo('[role=dialog] *', 'เลือกวัน', 'start', 0).catch(() => {}); await p.s('a04-pick');
  await fill(p, '[role=dialog]', { ...PERSON, pickup: 'แม่หาด รีสอร์ท' });
  await p.eval(`const e=[...document.querySelectorAll('[role=dialog] *')].find(e=>!e.children.length && e.textContent.trim()==='ข้อมูลผู้จอง'); e && e.scrollIntoView({block:'start'});`); await p.sleep(400); await p.hl('[role=dialog] button', 'จองทริปนี้'); await p.s('a05-form');
  await p.unhl(); await p.click('[role=dialog] button', 'จองทริปนี้', 2500); await p.s('a06-booked');
  await clickN(p, '[role=dialog] a, [role=dialog] button', 'ดูในการจองของฉัน', 2500);
  await p.eval(`const b=[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง'); b.scrollIntoView({block:'center'}); b.classList.add('__hl');`); await p.sleep(400);
  await p.s('a07-list', null, { tab: true });
  await p.unhl(); await p.eval(`[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง').click()`); await p.sleep(1800);
  await p.scrollTo('[role=dialog] button', 'ยกเลิกการจองทริป', 'center').catch(() => {}); await p.hl('[role=dialog] button', 'ยกเลิกการจองทริป'); await p.s('a08-panel');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'ยกเลิกการจองทริป', 1200); await p.s('a09-cancel');
  await clickN(p, 'button', 'ไม่ยกเลิก', 800).catch((e) => console.log(e.message));
  /* the organizer closes the round (weather): the booking is cancelled for free */
  await p.eval(`const k='choungang:tours'; const s=JSON.parse(localStorage.getItem(k)); const b=s.bookings[s.bookings.length-1]; Object.assign(b,{status:'cancelled',cancelledBy:'shop',cancelReason:'คลื่นลมแรง เรือออกไม่ได้',cancelledAt:new Date().toISOString()}); localStorage.setItem(k, JSON.stringify(s));`);
  await p.goto(O + '#/trips/cancelled', 3000);
  await p.scrollTo('*', 'ผู้จัดยกเลิกรอบนี้', 'center').catch(() => {}); await p.s('a10-shop-cancelled', null, { tab: true });
});

/* ---------- 9 · a bike + trip package ---------- */
if (want('pkg')) await session(async (p) => {
  console.log('pkg');
  const dlgScroll = (text) => p.eval(`const e=[...document.querySelectorAll('[role=dialog] *')].find(e=>!e.children.length && e.textContent.trim()===${JSON.stringify(text)}); e && e.scrollIntoView({block:'start'});`).then(() => p.sleep(400));
  await p.goto(O + '#/activities', 3000);
  await p.scrollTo('h2, h3', 'แพ็กเกจรถ + ทริป', 'start', -80);
  await p.eval(`const a=[...document.querySelectorAll('.gk-lst__link')].find(e=>e.innerText.includes('Honda ADV 160 + ขี่รถเที่ยวม่อนแจ่ม')); a.scrollIntoView({block:'center', inline:'center'}); (a.closest('li, article, .gk-lst__item')||a).classList.add('__hl');`); await p.sleep(500);
  await p.s('k01-row');
  await p.unhl(); await p.click('.gk-lst__link', 'Honda ADV 160 + ขี่รถเที่ยวม่อนแจ่ม', 2000); await p.s('k02-panel');
  await dlgScroll('แพ็กเกจราคารถ'); await p.s('k03-plan');
  await dlgScroll('ทริปในแพ็กเกจ'); await p.s('k04-trip');
  await dlgScroll('สรุปราคา'); await p.hl('[role=dialog] button', 'จองแพ็กเกจ'); await p.s('k05-sum');
  await p.unhl(); await p.click('[role=dialog] button', 'จองแพ็กเกจ', 3000);
  console.log('URL', await p.eval('return location.hash')); console.log((await p.text()).slice(0, 1500));
  await p.s('k06-book');
  await fill(p, 'main', PERSON);
  await p.click('button[type=submit]', 'ถัดไป', 1500);
  for (let i = 0; i < 30 && !(await p.eval(`return [...document.querySelectorAll('main label')].some(l=>l.innerText.includes('ฉันอ่านและยอมรับ'))`)); i++) await p.sleep(250);
  await p.scrollTo('h2, h3, b', 'สรุปราคา', 'start', -90).catch((e) => console.log(e.message)); await p.s('k07-summary');
  await p.eval(`const l=[...document.querySelectorAll('main label')].find(l=>l.innerText.includes('ฉันอ่านและยอมรับ')); const i=l.querySelector('input')||document.getElementById(l.htmlFor); if(!i.checked) i.click();`); await p.sleep(300);
  await p.click('button', 'จองให้เสร็จสมบูรณ์', 3500);
  const id = await p.eval(`return decodeURIComponent(location.hash.split('/')[2].split('?')[0])`);
  console.log('booked', id); await p.reopen(`#/trips/${id}`); await p.sleep(1500);
  console.log((await p.text()).slice(0, 2500));
  await p.s('k08-booked');
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90).catch((e) => console.log(e.message)); await p.s('k09-trip');
  await p.scrollTo('h2, h3, b', 'การชำระเงิน', 'start', -90).catch((e) => console.log(e.message)); await p.s('k10-pay');
  /* cancel the trip of the package: the panel warns about the discount */
  await p.scrollTo('h2, h3, b', 'ทริปที่จองพร้อมรถ', 'start', -90);
  await p.eval(`[...document.querySelectorAll('button, a')].filter(e=>e.getClientRects().length).find(e=>e.textContent.replace(/\\s+/g,' ').trim()==='ดูการจอง').click()`); await p.sleep(1800);
  console.log('panel', (await p.eval(`return document.querySelector('[role=dialog]')?.innerText||'NO'`)).slice(0, 1200));
  await p.scrollTo('[role=dialog] button', 'ยกเลิกการจองทริป', 'center').catch(() => {}); await p.hl('[role=dialog] button', 'ยกเลิกการจองทริป'); await p.s('k11-panel');
  await p.unhl(); await clickN(p, '[role=dialog] button', 'ยกเลิกการจองทริป', 1200); await p.s('k12-cancel');
  console.log('confirm', await p.eval(`return [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].map(d=>d.innerText).join(' /// ').slice(-700)`));
});

/* ---------- 7 · sign-in and find a booking without an account (real API, read only, not signed in) ---------- */
if (want('signin')) await session(async (p) => {
  console.log('signin');
  await p.goto('http://localhost:5192/?lang=th#/signin', 3000);
  await p.click('main button, main [role=tab]', 'อีเมล', 600);
  /* the phone tab and the sample accounts are only on this test machine (SMS comes later, DEV_LOGIN): not what customers see */
  await p.eval(`[...document.querySelectorAll('main details, main summary')].filter(e=>/บัญชีตัวอย่าง/.test(e.innerText)).forEach(e=>(e.closest('details')||e).style.display='none'); const t=[...document.querySelectorAll('main button, main [role=tab]')].find(b=>b.innerText.trim()==='อีเมล'); const g=t?.closest('[role=tablist], .gk-seg'); if(g) g.style.display='none';`);
  await p.s('s01-signin');
  await p.eval(`const i=document.querySelector('main input[type=email], main input[name=email]'); if(i){i.value='somchai@example.com'; i.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await p.hl('main button', 'ส่งรหัส'); await p.s('s02-email');
  await p.goto('http://localhost:5192/?lang=th#/find', 3000); await p.s('s03-find');
});
