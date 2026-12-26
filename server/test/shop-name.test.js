/* A shop's name reads the same wherever a traveller meets it (server/lib/shop-text.js: shownName, shopNames), before and after
   paying. A shop with a phone, a LINE and a link in both its names, two travellers (Thai, English) who write to it and book, and
   then every GET the site answers them with, every page, their bell as it is stored, every email queued for them and the file
   of their data. A new GET route has to be put in ASK below, or this fails.
   Against a real database with the demo seed; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SKIP, day, world } from './hold-world.js';
import { rides } from './riding.js';
import { createReminders } from '../reminders.js';
import { bellRow, hideContacts, shopNames, shownName } from '../lib/shop-text.js';
import { EVENTS, render } from '../messages.js';

const PHONE = '081-777-6655', TH = `ร้านชื่อเดียว โทร ${PHONE} LINE kicktest77 www.kicktest77.com`, EN = `One Name Rental call ${PHONE} line: kicktest77 https://kicktest77.com`;
const AREA = 'นิมมาน 089-222-3344';
const plain = (text) => String(text).replace(/[\s-]/g, '').toLowerCase();
const shows = (text) => ['0817776655', '817776655', 'kicktest77'].find((x) => plain(text).includes(x));
const clean = (text, where) => assert.equal(shows(text), undefined, `${where} shows a contact from the shop's name: ${String(text).slice(0, 600)}`);

describe('the name, on its own', () => {
  it('one function for a row, one for an answer or an email', () => {
    clean(shownName({ shopName: TH }), 'th'); clean(shownName({ shopName: TH, shopNameEn: EN }, true), 'en');
    assert.equal(shownName({ nameTh: 'นิมมาน วีลส์', nameEn: '' }, true), 'นิมมาน วีลส์');
    const shop = { slug: 'moto-0817776655', name: { th: TH, en: EN }, contact: { line: 'kicktest77' }, phone: PHONE }, out = shopNames({ shop, list: [{ shopName: TH, day: new Date(0) }], savedShops: [{ nameTh: TH }] });
    clean(JSON.stringify([out.shop.name, out.list, out.savedShops]), 'shopNames');
    assert.deepEqual([out.shop.slug, out.shop.contact, out.shop.phone], [shop.slug, shop.contact, PHONE]);   // the address of its page, and what a paid booking gives
    const same = { shop: { name: 'นิมมาน วีลส์' } }; assert.equal(shopNames(same), same);
    clean(JSON.stringify(shopNames({ shop: TH, movedFrom: { shop: EN } }, { mail: true })), 'an email');
  });
  it('a row of the bell keeps the number of a tax invoice and where a trip meets', () => {
    for (const row of [{ title: 'ร้าน ก ออกใบกำกับภาษีแล้ว', body: 'เลขที่ SHOP/001 · เปิดได้ในหน้าการจอง', link: '#/trips/1' }, { title: 'A issued your tax invoice', body: 'No. SHOP/001 · Open it from your booking', link: '#/trips/1' },
      { title: 'พรุ่งนี้ไปทริป: ดำน้ำ', body: `09:00 น. · ท่าเรือ โทร ${PHONE}`, link: '#/tours/booking/1' }]) assert.deepEqual(bellRow(row), row);
    clean(JSON.stringify(bellRow({ title: `${TH} ยกเลิก`, body: `${TH} · 1234.567.890`, link: '#/trips/1' })), 'the bell');
  });
  it('every email that is not a shop\'s own', () => {
    const at = '2026-12-18T03:00:00Z', name = TH, s = { name, th: TH, en: EN, slug: 'x', area: TH, open: '08:00', close: '20:00' };
    const p = { to: 'a@example.com', name: 'สมชาย', ref: '4827.193.551', bookingRef: '4827.193.551', code: '1', shopName: TH, pickAt: at, returnAt: at, startAt: at, start: '09:00', at, expiredAt: at, expiresAt: at, dueAt: at, deadline: at, sentAt: at, days: 1, items: [{ qty: 1, model: 'Click', plan: 'x', amount: 1 }], addons: [], total: 1, payAtShop: 1, deposit: 1,
      title: 'ทริป', meeting: 'หน้าร้าน', pricing: 'person', adults: 1, children: 0, handover: { bikes: [], at, docsChecked: [] }, extension: { was: at, returnAt: at, days: 1, amount: 1 }, before: { pickAt: at, returnAt: at }, amount: 1, issuedOn: '2026-12-18', reason: 'tax_id', result: 'accepted', kind: 'message', message: 'x',
      messages: [], count: 1, slug: 'x', trips: [{ title: 'ทริป', shop: TH, price: 1, url: '/' }], openToken: 'x', buyer: 'x', docNo: '1', audience: 'guest', why: 'twice' };
    let named = 0;
    for (const event of EVENTS.filter((e) => /^email\.(booking|tour|review|tax|chat|complaint)_/.test(e))) for (const lang of ['th', 'en']) for (const more of [{}, { movedFrom: { ref: '1', shop: TH } }, { cancelledBy: 'shop', cannotSupply: true }]) {
      const m = render(event, { ...p, lang, shop: ['email.chat_unread', 'email.complaint_update'].includes(event) ? TH : s, ...(event === 'email.booking_payment_expired' && { trips: ['ทริป'] }), ...more }, { siteUrl: 'https://example.test' }), all = `${m.subject}\n${m.text}\n${m.html}`;
      clean(all, event); named += /ซ่อนช่องทางติดต่อ|contact hidden/.test(all);
    }
    assert.ok(named > 60, `${named}`);
    /* and a shop reads its own as it typed it */
    assert.ok(shows(render('email.shop_opened', { ...p, shop: s }, { siteUrl: 'https://example.test' }).text));
  });
});

/* every GET a traveller can ask, by its route, with what to put in it · x: what this traveller has. null: nothing of a shop is in it, and why */
const period = `from=${day(30)}&to=${day(31)}`;
const ASK = {
  '/api/settings': () => ['/api/settings'], '/api/choices': () => ['/api/choices'], '/api/faqs': () => ['/api/faqs'], '/api/sponsors': () => ['/api/sponsors'], '/api/health': () => ['/api/health'], '/api/config': () => ['/api/config'],
  '/api/cities': () => ['/api/cities'], '/api/models': () => ['/api/models'], '/api/area-texts/:city': () => ['/api/area-texts/cnx'], '/api/sign-in-methods': () => ['/api/sign-in-methods'],
  '/api/shops': () => ['/api/shops'], '/api/search': () => [`/api/search?${period}`, `/api/search?city=cnx&${period}&all=1`],
  '/api/shops/:slug': (x) => [`/api/shops/${x.shop}`, `/api/shops/${x.shop}?${period}`], '/api/shops/:slug/reviews': (x) => [`/api/shops/${x.shop}/reviews`], '/api/shops/:slug/questions': (x) => [`/api/shops/${x.shop}/questions`],
  '/api/me': () => ['/api/me'], '/api/booking-online/:shop': (x) => [`/api/booking-online/${x.shop}`],
  '/api/bookings/:ref/payment': (x) => [`/api/bookings/${x.ref}/payment`], '/api/me/requests/:key': (x) => [`/api/me/requests/${x.key}`, `/api/me/requests/${x.tripKey}`],
  '/api/me/bookings': () => ['upcoming', 'past', 'cancelled', 'all'].flatMap((t) => [`/api/me/bookings?tab=${t}`, `/api/me/bookings?tab=${t}&detail=1`]),
  '/api/bookings/:ref': (x) => x.refs.map((r) => `/api/bookings/${r}`), '/api/bookings/:ref/alternatives': (x) => x.refs.map((r) => `/api/bookings/${r}/alternatives`),
  '/api/bookings/:ref/change-dates': (x) => x.refs.map((r) => `/api/bookings/${r}/change-dates?${period}`), '/api/bookings/:ref/extension': (x) => x.refs.map((r) => `/api/bookings/${r}/extension?to=${day(33)}&drop=10:00`),
  '/api/me/saved': () => ['/api/me/saved'], '/api/me/threads': () => ['/api/me/threads', '/api/me/threads?messages=1'], '/api/me/threads/:id': (x) => [`/api/me/threads/${x.thread}`], '/api/me/questions': () => ['/api/me/questions'],
  '/api/me/shop-applications': () => ['/api/me/shop-applications'],
  '/pay/back/:ref/:what{dates}?': (x) => [`/pay/back/${x.ref}`, `/pay/back/${x.ref}/dates`],
  '/api/bookings/:ref/tax-invoice': (x) => x.refs.map((r) => `/api/bookings/${r}/tax-invoice`), '/api/bookings/:ref/tax-invoice/later': (x) => x.refs.map((r) => `/api/bookings/${r}/tax-invoice/later`),
  '/api/me/profile': () => ['/api/me/profile'], '/api/me/notifications': () => ['/api/me/notifications?limit=100'], '/api/me/export': () => ['/api/me/export'],
  '/api/guides/:city{[a-z0-9-]{1,60}}': (x) => [`/api/guides/${x.city}`], '/api/tours': (x) => ['/api/tours?city=cnx', `/api/tours?shop=${x.shop}`],
  '/api/tours/:city{[a-z0-9-]{1,60}}/:slug': (x) => [`/api/tours/cnx/${x.trip}`], '/api/tours/:city{[a-z0-9-]{1,60}}/:slug/days': (x) => [`/api/tours/cnx/${x.trip}/days?${period}`],
  '/api/me/tour-bookings': () => ['/api/me/tour-bookings'], '/api/tour-bookings/:ref': (x) => x.tripRefs.map((r) => `/api/tour-bookings/${r}`), '/api/packages': (x) => ['/api/packages?city=cnx', `/api/packages?shop=${x.shop}`],
  '/': () => ['/'], '/:lang{th|en|zh}': () => ['/th', '/en', '/zh'], '/:lang{th|en|zh}/help': () => ['/th/help'], '/sitemap.xml': () => ['/sitemap.xml'], '/robots.txt': () => ['/robots.txt'],
  '/:lang{th|en|zh}/rent/:slug{[a-z0-9-]{1,60}}': (x) => ['th', 'en', 'zh'].map((L) => `/${L}/rent/${x.city}`), '/:lang{th|en|zh}/rent/:slug{[a-z0-9-]{1,60}}/:sub{[a-z0-9-]{1,60}}': (x) => [`/th/rent/${x.city}/nimmanhaemin`, `/en/rent/${x.city}/chiang-mai-airport`],
  '/:lang{th|en|zh}/shop/:slug{[a-z0-9-]{1,60}}': (x) => ['th', 'en', 'zh'].map((L) => `/${L}/shop/${x.shop}`),
  '/api/auth/*': null,   // Better Auth's own: the account, never a shop
  '/api/rates': null,   // exchange rates, from outside
  '/api/dev/last-code': null, '/api/dev/emails': null, '/api/dev/emails/:id': null,   // a developer's machine only; the emails are read below
  '/api/me/threads/images/:message': null, '/uploads/*': null,   // a picture
  '/api/bookings/:ref/tax-invoice/file': null, '/api/bookings/:ref/tax-invoice/later/:id/file': null,   // the shop's own document, as it issued it
  '/api/me/shop-applications/:id/documents': null,   // what the applicant sent about a shop of their own
};

describe('everywhere a traveller reads it', { skip: SKIP }, () => {
  let w, ride, shop, trip, city;
  const people = [];
  const ask = (path, x, init) => w.call(w.app, path, { token: x.who.token, ...init });
  const send = async (path, x, body, init = {}) => { const r = await ask(`/api${path}`, x, { method: 'POST', body, ...init }); assert.ok(r.status < 300, `${path} ${r.text}`); clean(r.text, `POST ${path}`); return r.json; };
  const ofShop = async (path, body = {}, method = 'POST') => { const r = await w.shopApi(shop, path, { method, body }); assert.ok(r.status < 300, `${path} ${r.text}`); return r.json; };
  const seen = async (x, more = null) => {
    const routes = [...new Set(w.app.routes.filter((r) => (r.method === 'GET' || (r.method === 'ALL' && !r.path.includes('*'))) && !r.path.startsWith('/api/partner')).map((r) => r.path))].filter((p) => !(p === '/*'));
    assert.deepEqual(routes.filter((p) => !(p in ASK)), [], 'a new GET route: say in ASK how a traveller asks it');
    const answers = new Set();
    for (const path of routes) for (const url of ASK[path]?.(x) ?? []) {
      const r = await ask(url, x);
      assert.ok(r.status < 500 && r.status !== 404 && r.status !== 400 && r.status !== 401, `${url} ${r.status} ${r.text.slice(0, 200)}`);
      clean(r.text, url); more?.(r.text, url);
      if (/ซ่อนช่องทางติดต่อ|contact hidden/.test(r.text)) answers.add(path);
    }
    return answers;
  };
  /* the bell as it is stored, and every email to them as it is sent */
  const told = async (x) => {
    const bell = await w.owner`select title, body, link from core.notifications where user_id = ${x.who.id} and shop_id is null`, mails = await w.owner`select event_type, payload from sys.outbox where payload->>'to' = ${x.who.email} and event_type like 'email.%'`;
    for (const n of bell) clean(`${n.title}\n${n.body}`, `the bell (${n.link})`);
    for (const m of mails) { const r = render(m.eventType, m.payload, { siteUrl: 'http://localhost:5192' }); clean(`${r.subject}\n${r.text}\n${r.html}`, m.eventType); }
    return { bell, events: new Set(mails.map((m) => m.eventType)) };
  };

  before(async () => {
    w = await world(); ride = rides(w);
    shop = await w.newShop({ units: 30 }); trip = await w.newTrip(shop, { seats: 40 });
    [{ slug: city }] = await w.owner`select slug from catalog.cities where id = ${shop.cityId}`;
    await w.owner`update shop.shops set name_th = ${TH}, name_en = ${EN}, area_name = ${AREA}, listed_at = now() where id = ${shop.id}`;
    for (const language of ['th', 'en']) people.push({ who: await w.newUser('name', { language }), shop: shop.slug, city, trip: trip.slug, refs: [], tripRefs: [] });
  });
  after(() => w?.close());

  it('not paid for yet: a chat with its answer, a question, a saved shop, a bike held, a trip', async () => {
    for (const x of people) {
      x.thread = (await send('/me/threads', x, { shop: shop.slug, body: 'มีรถไหม' })).threadId;
      await ofShop(`/threads/${x.thread}/messages`, { body: 'มีค่ะ' });
      await send(`/shops/${shop.slug}/questions`, x, { body: 'เปิดกี่โมงคะ' });
      const [q] = await w.owner`select id from shop.questions where shop_id = ${shop.id} and customer_id = ${x.who.id}`;
      await ofShop(`/questions/${q.id}/answer`, { body: 'เปิดทั้งวันค่ะ' }, 'PUT');
      assert.ok((await ask(`/api/me/saved/${shop.slug}`, x, { method: 'PUT' })).status < 300);
      x.key = crypto.randomUUID(); x.tripKey = crypto.randomUUID();
      const held = await w.hold(shop, x.who, {}, { key: x.key }), gone = await w.hold(shop, x.who, { from: day(50), to: day(51) }), left = await w.hold(shop, x.who, { from: day(60), to: day(61) });
      x.ref = held.refNo; x.refs = [held.refNo, gone.refNo, left.refNo];
      await w.endsIn(gone.refNo, -1); await w.worker`select booking.expire_due()`;
      await send(`/bookings/${left.refNo}/cancel`, x, {});
      const t = await w.bookTrip(trip, x.who, {}, { key: x.tripKey }); assert.equal(t.status, 201, t.text); clean(t.text, 'POST /tour-bookings');
      x.tripRefs = [t.json.booking.ref];
      const answers = await seen(x, (text, url) => assert.ok(!plain(text).includes('0892223344'), `${url} shows the number in the shop's area`));
      for (const path of ['/api/me/threads', '/api/me/bookings', '/api/bookings/:ref', '/api/me/notifications', '/api/me/export', '/api/me/saved', '/api/me/tour-bookings', '/api/shops/:slug', '/api/search', '/api/tours', '/:lang{th|en|zh}/shop/:slug{[a-z0-9-]{1,60}}']) assert.ok(answers.has(path), `${path} was asked with the shop in it`);
      const { bell, events } = await told(x);
      assert.ok(bell.length >= 4, `${bell.length}`); assert.ok(bell.some((n) => /ตอบคำถามของคุณ/.test(n.title) && /ซ่อนช่องทางติดต่อ/.test(n.title)));
      for (const e of ['email.booking_payment_expired', 'email.tour_booked']) assert.ok(events.has(e), e);
    }
  });

  it('and nothing else the shop typed has a way to reach it, before paying, after the time ran out and after cancelling: add-ons, the trip, the package, the address', async () => {
    const own = await w.newShop({ units: 30 }), t = await w.newTrip(own, { seats: 40 }), mark = {}, dirty = (key, words) => { const n = `08${String(30000000 + Object.keys(mark).length * 1111)}`; mark[key] = n; return `${words} ${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`; };
    await w.owner`update shop.shops set address = ${dirty('address', '99 ถนนนิมมาน')}, area_name = ${dirty('area', 'นิมมาน')}, description_th = ${dirty('about', 'ร้านดี')}, listed_at = now() where id = ${own.id}`;
    await w.owner`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per, note_th) values (${own.id}, 'x-own', ${dirty('addon', 'กล่องท้าย')}, ${dirty('addon_en', 'Top box')}, 5000, 'rental', ${dirty('addon_note', 'ใส่ของได้')})`;
    await w.owner`update tour.trips set title_th = ${dirty('title', 'ทริปดำน้ำ')}, title_en = ${dirty('title_en', 'Dive trip')}, summary_th = ${dirty('summary', 'สนุก')}, meeting_point_th = ${dirty('meeting', 'หน้าร้าน')}, meeting_point_en = ${dirty('meeting_en', 'At the shop')}, includes_th = ${dirty('includes', 'อาหาร')} where id = ${t.id}`;
    await w.owner`update tour.departures set label_th = ${dirty('label', 'เรือเร็ว')}, label_en = ${dirty('label_en', 'Speedboat')} where id = ${t.departureId}`;
    await w.owner`update tour.packages set title_th = ${dirty('package', 'รถและทริป')}, title_en = ${dirty('package_en', 'Bike and trip')} where id = ${t.packageId}`;
    const none = (text, where) => { for (const [key, n] of Object.entries(mark)) assert.ok(!plain(text).includes(n), `${where} shows the number in the shop's ${key}`); };
    for (const language of ['th', 'en']) {
      const who = await w.newUser('typed', { language }), key = crypto.randomUUID(), x = { who, shop: own.slug, city, trip: t.slug, refs: [], tripRefs: [], key, tripKey: key };
      x.thread = (await send('/me/threads', x, { shop: own.slug, body: 'มีรถไหม' })).threadId;
      const pack = (n) => ({ from: day(n), to: day(n + 1), addons: ['x-own'], package: { id: t.packageId, departureId: t.departureId, day: day(n), adults: 1 } });
      const held = await w.hold(own, who, pack(30), { key }), gone = await w.hold(own, who, pack(40)), paid = await w.hold(own, who, pack(50)); x.ref = held.refNo; x.refs = [held.refNo, gone.refNo, paid.refNo];
      await w.endsIn(gone.refNo, -1); await w.worker`select booking.expire_due()`;
      assert.equal((await w.pay(paid.refNo, who)).status, 200); const terms = (await w.read(paid.refNo, who)).cancelNow, before = (await w.owner`select coalesce(max(id), 0)::text as id from sys.outbox`)[0].id;
      await send(`/bookings/${paid.refNo}/cancel`, x, { expected: { refund: terms.refund, fee: terms.fee } });
      const trips = await w.owner`select ref_no, id from tour.bookings where customer_id = ${who.id}`; x.tripRefs = trips.map((r) => r.refNo); assert.equal(trips.length, 3);
      await w.owner`update tour.bookings set cancelled_by = 'shop', cancel_reason = ${dirty(`reason_${language}`, 'เรือเสีย')} where customer_id = ${who.id} and status = 'cancelled'`;
      await seen(x, none);
      const mails = await w.owner`select event_type, payload from sys.outbox where payload->>'to' = ${who.email} and event_type like 'email.%' and (id > ${before}::bigint or event_type = 'email.booking_payment_expired')`;
      for (const m of mails) { const r = render(m.eventType, m.payload, { siteUrl: 'https://example.test' }); none(`${r.subject}\n${r.text}\n${r.html}`, m.eventType); }
      for (const e of ['email.booking_payment_expired', 'email.booking_cancelled', 'email.tour_cancelled']) assert.ok(mails.some((m) => m.eventType === e), `${e} was sent`);
    }
  });

  it('paid, moved, taken out, brought back, called off: the same name', async () => {
    for (const x of people) {
      const paid = await w.pay(x.ref, x.who); assert.equal(paid.status, 200, paid.text); clean(paid.text, 'paying');
      const b = await w.hold(shop, x.who, { from: day(70), to: day(72) }), c = await w.hold(shop, x.who, { from: day(80), to: day(82) }), d = await w.hold(shop, x.who, { from: day(90), to: day(92) });
      for (const h of [b, c, d]) { assert.equal((await w.pay(h.refNo, x.who)).status, 200); x.refs.push(h.refNo); }
      const no = (await w.read(b.refNo, x.who)).cancelNow; await send(`/bookings/${b.refNo}/cancel`, x, no ? { expected: { refund: no.refund, fee: no.fee } } : {});
      await ofShop(`/bookings/${c.refNo}/cannot-supply`, { reason: 'รถเสียทั้งหมด' });
      assert.ok((await w.adm(`/bookings/${d.refNo}/cancel`, { method: 'POST', body: { who: 'guest', reason: 'flight', fee: 'terms', notifyGuest: true, notifyShop: false } })).status < 300);
      const r = await ride.riding({ shop, who: x.who }); x.refs.push(r.ref);
      const asked = await ride.ask(r, ride.at(r, 1)); assert.ok(asked.status < 300, asked.text); clean(asked.text, 'asking for more days');
      const [e] = await w.owner`select id from booking.extensions where booking_id = ${r.id} and status = 'waiting'`;
      if (e) { const ok = await ride.answer(r, e.id); assert.equal(ok.status, 200, ok.text); }
      await ofShop(`/bookings/${r.ref}/return`);
      const { review } = await send(`/bookings/${r.ref}/review`, x, { score: 9, body: 'ดีมาก' }); await ofShop(`/reviews/${review.id}/reply`, { body: 'ขอบคุณค่ะ' }, 'PUT');
      const soon = await w.hold(shop, x.who, { from: day(100), to: day(102) }); assert.equal((await w.pay(soon.refNo, x.who)).status, 200); x.refs.push(soon.refNo);
      await w.owner`update booking.bookings set pick_at = now() + interval '3 hours', return_at = now() + interval '50 hours', created_at = now() - interval '5 hours' where ref_no = ${soon.refNo}`;
    }
    await createReminders({ worker: w.worker, log: { error: () => {} } }).runOnce();
    for (const x of people) {
      await seen(x);
      const { bell, events } = await told(x);
      assert.ok(bell.filter((n) => /ซ่อนช่องทางติดต่อ|contact hidden/.test(`${n.title}${n.body}`)).length >= 8, JSON.stringify(bell));
      for (const e of ['email.booking_confirmed', 'email.booking_cancelled', 'email.booking_overbooked', 'email.booking_reminder_pickup']) assert.ok(events.has(e), e);
    }
    /* a paid booking still says how to reach the shop, in its own place */
    const b = await w.read(people[0].ref, people[0].who);
    assert.equal(b.shopPhone, '0899999999'); assert.equal(b.shopName, hideContacts(TH));
  });

  it('a row of the bell from before reads the same; the shop and the team read the name as it was typed', async () => {
    const x = people[0];
    await w.owner`insert into core.notifications (user_id, kind, title, body, link) values (${x.who.id}, 'booking', ${`${TH} ยืนยันการจองของคุณแล้ว`}, ${`${TH} · 1234.567.890`}, ${`#/trips/${x.ref}`})`;
    for (const path of ['/api/me/notifications?limit=100', '/api/me/export']) clean((await ask(path, x)).text, path);
    assert.ok(shows((await w.shopApi(shop, '/details')).text) && shows((await w.adm(`/shops/${shop.id}/page`)).text));
    /* and the shop is on the team's list to have it fixed, in both languages, and in what is left before opening */
    const mine = (await w.adm('/shop-text')).json.shops.find((s) => s.id === shop.id);
    assert.ok(mine.fields.some((f) => f.field === 'name_th') && mine.fields.some((f) => f.field === 'name_en'));
    const n = (await w.adm('/go-live')).json.shopText.shops; assert.ok(n >= 1);
    await w.owner`update shop.shops set name_th = 'ร้านชื่อเดียว', name_en = 'One Name Rental', area_name = 'นิมมาน' where id = ${shop.id}`;
    assert.equal((await w.adm('/go-live')).json.shopText.shops, n - 1);
  });
});
