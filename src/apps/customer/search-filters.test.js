/* The search page's filters: five groups of bikes that every model falls into, links made before the groups, how many shops
   each filter has, which ones are left out and which only dimmed. The page's own functions on the sample shops, without a browser. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { translate } from '../../i18n/with-dicts.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const cat = await vite.ssrLoadModule('/src/data/catalog.js'), { store } = await vite.ssrLoadModule('/src/store.js'), { searchParts: P } = await vite.ssrLoadModule('/src/apps/customer/pages/search.js');
  const { MODELS, KINDS, TYPES, kindsOf, kindsFromLink, bigBike } = cat, made = (type, cc, x) => ({ type, cc, gear: 'auto', ...x });
  const out = { kinds: KINDS.map(([id, name, sub]) => [id, name, sub]), models: Object.fromEntries(Object.values(MODELS).map((m) => [m.id, kindsOf(m)])), made: {}, big: {}, links: {}, count: {} };
  for (const [k, m] of Object.entries({ atv: made('atv', 700), adv150: made('adventure', 150), adv400: made('adventure', 400), naked249: made('naked', 249), naked250: made('naked', 250), sport300: made('sport', 300), maxi350: made('maxi', 350), maxi560: made('maxi', 560),
    cc125: made('scooter', 125), cc126: made('scooter', 126), strong: made('classic', 390, { bigLicence: true }), unknown: made('electric', 0) })) { out.made[k] = kindsOf(m); out.big[k] = bigBike(m); }
  for (const w of [...TYPES.map(([id]) => id), 'small', 'mid', 'big', 'offroad', 'atv', 'small,big', 'nothing', '', '<img src=x>']) out.links[w] = kindsFromLink(w);
  const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10), s = { ...store.search(), city: '', from: day(20), to: day(23) }, set = (f) => { P.view.f = { ...P.blank(), ...f }; };
  const shops = (f) => P.compute(s, { ...P.blank(), ...f }).filter((r) => !r.soldOut).map((r) => ({ id: r.shop.id, kinds: [...new Set(r.offers.flatMap((o) => kindsOf(o.model)))], gears: [...new Set(r.offers.map((o) => o.model.gear))], score: r.shop.score }));
  out.small = shops({ types: ['small'] }); out.big1 = shops({ types: ['big'] }); out.both = shops({ types: ['small', 'big'] }); out.auto = shops({ types: ['offroad', 'small'], gears: ['auto'] }); out.nine = shops({ score: ['9'] }); out.all = shops({});
  set({}); out.count.none = Object.fromEntries(['small', 'mid', 'big', 'offroad', 'atv'].map((k) => [k, P.countWith(s, 'types', k)]));
  set({ types: ['small'] }); out.count.smallOn = Object.fromEntries(['small', 'big'].map((k) => [k, P.countWith(s, 'types', k)]));
  set({ gears: ['auto'] }); out.count.autoOn = P.countWith(s, 'types', 'offroad');   // no automatic one is rented
  set({ fac: ['delivery'] }); out.count.fac = [P.countWith(s, 'fac', 'nopassport'), shops({ fac: ['delivery', 'nopassport'] }).length];
  set({ gears: ['auto'] }); out.offered = Object.fromEntries(['small', 'offroad', 'atv'].map((k) => [k, P.offered(s, 'types', k)]));
  /* the browser's history: a page opened anew has no state, one come Back to has what was left on it */
  const open = (type, state = null) => { globalThis.history = { state, replaceState(x) { this.state = x; } }; P.sync({ query: new URLSearchParams({ type, from: s.from, to: s.to }) }); return globalThis.history.state; };
  open('maxi'); out.fromLink = P.view.f.types; open('<b>'); out.fromBad = P.view.f.types;
  const place = open('big'); P.view.f = P.blank(); open('big'); out.again = P.view.f.types;   // taken off, then pressed again on the home page
  P.view.f = { ...P.blank(), types: ['small'], score: ['8'] }; open('big', place); out.back = [P.view.f.types, P.view.f.score];   // Back from a shop, after picking others
  P.view.f = P.blank(); open('big', { ...place, cnTyped: 'another visit' }); out.reload = P.view.f.types;   // a reload keeps the state, not the picks
  /* a shop whose big bikes are all out while the rest are free, one with nothing at all, and one that rents them only for longer */
  const real = store.avail, one = shops({ types: ['big'] })[0].id, gone = (when) => (shop, q) => real(shop, q).map((a) => (shop.id === one && when(a) ? { ...a, left: 0 } : a)), look = () => { const r = P.compute(s, { ...P.blank(), types: ['big'] }).find((x) => x.shop.id === one); return P.card(r, s, 3); };
  store.avail = gone((a) => kindsOf(a.model).includes('big')); out.partly = look(); store.avail = gone(() => true); out.wholly = look();
  store.avail = (shop, q) => real(shop, q).map((a) => (shop.id === one && kindsOf(a.model).includes('big') ? { ...a, left: 0, minDays: 7 } : a)); out.longer = look(); store.avail = real;
  /* the places nearby, under a short list */
  const near = (f) => { set(f); return P.nearby({ ...s, city: 'cnx' }).map((x) => ({ city: x.n.city, best: x.best.map((r) => ({ city: r.shop.city, kinds: [...new Set(r.offers.flatMap((o) => kindsOf(o.model)))], score: r.shop.score })) })); };
  out.near = { none: near({}), offroad: near({ types: ['offroad'] }), small: near({ types: ['small'], score: ['8'] }), nobody: near({ types: ['atv'] }) };
  set({ types: ['small', 'big'], gears: ['auto'], score: ['8'], price: [100, 500] }); out.html = P.filtersHTML(); out.picked = P.pickedHTML(); set({}); out.nonePicked = P.pickedHTML();
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;

let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: ROOT, maxBuffer: 1 << 26 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });
const ids = (list) => list.map((x) => x.id).sort();

test('every model is in a group, and in the one its size and type say', () => {
  assert.deepEqual(at.models, { scoopy: ['small'], click125: ['small'], click160: ['mid'], filano: ['small'], zoomerx: ['small'], pcx160: ['mid'], nmax155: ['mid'], adv160: ['mid'], xmax300: ['mid'], forza350: ['mid'],
    wave110: ['small'], supercub: ['small'], vespa: ['mid'], xsr155: ['mid'], mt03: ['big'], ninja400: ['big'], crf300l: ['offroad'], cb500x: ['big', 'offroad'] });
  assert.deepEqual(at.made, { atv: ['atv'], adv150: ['offroad'], adv400: ['big', 'offroad'], naked249: ['mid'], naked250: ['big'], sport300: ['big'], maxi350: ['mid'], maxi560: ['big'], cc125: ['small'], cc126: ['mid'], strong: ['big'], unknown: ['small'] });
});

test('the models the database starts with are the ones grouped above', () => {
  const seed = readFileSync(`${ROOT}/db/seed/reference.sql`, 'utf8'), part = seed.slice(seed.indexOf('catalog.bike_models'));
  const codes = [...part.slice(0, part.indexOf(';')).matchAll(/\('[0-9a-f-]{36}', '([a-z0-9]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length >= 18); assert.deepEqual(codes.filter((c) => !at.models[c]?.length), []);
});

test('the big-bike licence starts at 400 cc, or where the back office says so', () => { assert.deepEqual([at.big.adv400, at.big.maxi350, at.big.strong, at.big.sport300], [true, false, true, false]); });

test('a link from before the groups ticks the groups of its type; a new one its own; nonsense none', () => {
  assert.deepEqual(at.links, { scooter: ['small', 'mid'], maxi: ['mid'], cub: ['small'], classic: ['mid'], naked: ['big'], sport: ['big'], adventure: ['offroad'], small: ['small'], mid: ['mid'], big: ['big'], offroad: ['offroad'], atv: ['atv'], 'small,big': ['small', 'big'], nothing: [], '': [], '<img src=x>': [] });
  assert.deepEqual([at.fromLink, at.fromBad], [['mid'], []]);
});

test('several groups at once show the shops of any of them; the gear narrows the bikes, not only the shops', () => {
  assert.ok(at.small.length && at.big1.length); assert.deepEqual(ids(at.both), [...new Set([...ids(at.small), ...ids(at.big1)])].sort());
  for (const x of at.both) assert.ok(x.kinds.some((k) => ['small', 'big'].includes(k))); for (const x of at.small) assert.deepEqual(x.kinds, ['small']);
  for (const x of at.auto) assert.deepEqual([x.gears, x.kinds], [['auto'], ['small']]); assert.ok(at.nine.every((x) => x.score >= 9) && at.nine.length < at.all.length);
});

test('the number beside a group is the shops that have it, whichever other group is picked; services add up', () => {
  assert.equal(at.count.none.small, at.small.length); assert.equal(at.count.none.big, at.big1.length); assert.deepEqual(at.count.smallOn, { small: at.small.length, big: at.big1.length }); assert.equal(at.count.fac[0], at.count.fac[1]);
});

test('what nobody has is left out; what another filter rules out stays, at none', () => { assert.equal(at.count.none.atv, 0); assert.equal(at.offered.atv, false); assert.equal(at.count.autoOn, 0); assert.equal(at.offered.offroad, true); assert.equal(at.offered.small, true); });

test('the panel and the row of picked filters', () => {
  const order = ['data-price', 'ประเภทรถ', 'เฉพาะเกียร์ออโต้', 'บริการที่อยากได้', 'คะแนนรีวิว', 'data-clear'].map((w) => at.html.indexOf(w)); assert.ok(order.every((x, i) => x > (order[i - 1] ?? -1)), String(order));
  assert.doesNotMatch(at.html, /ระบบเกียร์|ขนาดเครื่องยนต์|data-g="cc"/); assert.match(at.html, /data-g="types" value="small" checked/); assert.match(at.html, /data-v="8" aria-pressed="true"/);
  assert.deepEqual([...at.picked.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]), ['฿100 – ฿500', 'มอเตอร์ไซค์ขนาดเล็ก', 'บิ๊กไบค์', 'เฉพาะเกียร์ออโต้', 'คะแนน 8 ขึ้นไป']); assert.match(at.picked, /aria-label="เอาออก: บิ๊กไบค์"/); assert.equal(at.nonePicked, '');
});

test('the words the owner gave, and their English', () => {
  assert.deepEqual(at.kinds, [['small', 'มอเตอร์ไซค์ขนาดเล็ก', 'ไม่เกิน 125 cc เช่น Scoopy'], ['mid', 'มอเตอร์ไซค์ขนาดกลาง', '126–350 cc เช่น PCX, XMAX'], ['big', 'บิ๊กไบค์', 'เครื่องใหญ่ เช่น Ninja, MT'], ['offroad', 'วิบาก & แอดเวนเจอร์', 'ลุยทางดิน ขึ้นดอย เช่น CRF'], ['atv', 'ATV', '']]);
  for (const w of [...at.kinds.flat().filter((x) => /[ก-๙]/.test(x)), 'เฉพาะเกียร์ออโต้', 'สำหรับคนที่เข้าเกียร์ไม่เป็น', 'บริการที่อยากได้', 'ดูบริการอื่นอีก {n} อย่าง', 'ย่อบริการอื่น', '8 ขึ้นไป', '9 ขึ้นไป', 'คะแนน {n} ขึ้นไป', 'ตัวกรองที่เลือกอยู่', 'ที่นั่ง', 'นั่งได้ {n} คน']) assert.doesNotMatch(translate('en', w), /[ก-๙]/, w);
});

test('a kind pressed on the home page filters every time; Back keeps what was picked since; a reload filters again', () => {
  assert.deepEqual(at.again, ['big']); assert.deepEqual(at.back, [['small'], ['8']]); assert.deepEqual(at.reload, ['big']);
});

test('a shop out of the bikes asked for says only that, while it has others free', () => {
  assert.match(at.partly, /รุ่นที่คุณกรองไว้เต็มในวันที่เลือก ร้านยังมีรุ่นอื่นว่าง/); assert.doesNotMatch(at.partly, /รถเต็มทุกรุ่น/);
  assert.match(at.longer, /รุ่นที่คุณกรองไว้ต้องเช่าอย่างน้อย 7 วัน/); assert.match(at.wholly, /รถเต็มทุกรุ่นในวันที่คุณเลือก/);
});

test('the places nearby follow the filters, and one with no such bike is not shown', () => {
  assert.ok(at.near.none.length); assert.deepEqual(at.near.nobody, []);
  for (const x of at.near.offroad.flatMap((n) => n.best)) assert.ok(x.kinds.every((k) => ['offroad', 'big'].includes(k)), x.kinds.join());
  assert.ok(at.near.small.length); for (const x of at.near.small.flatMap((n) => n.best)) assert.ok(x.score >= 8 && x.kinds.join() === 'small'); assert.ok(at.near.offroad.length <= at.near.none.length);
});
