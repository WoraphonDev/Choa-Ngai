/* No way to reach a shop in what anyone can see before booking (KickRent spec 3.5–3.7, lib/shop-text.js, 0092): not its phone,
   not one it typed into its own text, and nothing with one can be saved. What is stored stays as typed. And a review by
   someone on the shop's team is refused, or not counted when it was there already.
   Against a real database with the demo seed, like api.test.js; skipped without one. Case numbers: C-0732–C-0758,
   C-0883–C-0886, C-0904, S-0436–S-0449, S-0457, S-0458, A-0150–A-0153, A-0169, A-0247, A-0248. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { contactIn, hideContacts, publicText } from '../lib/shop-text.js';
import { createStorage } from '../lib/storage.js';
import { render } from '../messages.js';
import { SHOP_TEXT } from '../../src/data/shop-text.js';
import { errorText } from '../../src/error-words.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const BAD = 'โทร 081-234-5678';

describe('text a shop types', () => {
  it('hides the contact only, in the language around it, and copies nothing it does not change', () => {
    assert.equal(hideContacts('ร้านดี โทร 081-234-5678 เปิดทุกวัน'), 'ร้านดี โทร [ซ่อนช่องทางติดต่อ] เปิดทุกวัน');
    assert.equal(hideContacts('Call us at +66 81 234 5678 any time'), 'Call us at [contact hidden] any time');
    const rows = [{ nameTh: 'ร้านดี', lat: 18.8, listedAt: new Date(), lines: [{ note: null }] }];
    assert.equal(publicText(rows), rows);
    const guest = { guest: new Set(['body']) };
    assert.equal(publicText({ body: 'meet @airport_taxi' }, guest).body, 'meet @airport_taxi');   // a traveller's @
    assert.notEqual(publicText({ note: 'ทักมาที่ @nimman_wheels' }).note, 'ทักมาที่ @nimman_wheels');
    assert.equal(publicText({ slug: 'shop-0812345678', src: 'https://example.com/a.jpg' }).src, 'https://example.com/a.jpg');   // addresses the page needs
  });

  it('S-0447 · lets normal text through: prices, hours, dates, house numbers, post codes, Buddhist years, models', () => {
    for (const text of ['เปิด 08:00-20:00 เริ่ม 250 บาท อยู่ 99/12 ม.3 50200', 'เปิดร้านตั้งแต่ปี พ.ศ. 2560', '123/45-46 หมู่ 5 ถ.นิมมานเหมินท์ ซ.9 ต.สุเทพ อ.เมือง จ.เชียงใหม่ 50200',
      'ปิด 13-15 เม.ย. 2570 สงกรานต์', 'ปิด 13/04/2570 - 15/04/2570', 'Honda PCX 160, Click 125i, ADV 350 และ Scoopy i 2568', 'เช่า 7 วัน 1,400 บาท 30 วัน 4,500 บาท มัดจำ 2,000',
      'รัศมี 5 กม. ฟรี เกินกิโลเมตรละ 15 บาท', '09:00 รับจากที่พัก 10.30 ถึงท่าเรือ 12.00 อาหารกลางวัน', 'รถ 31 คัน 6 รุ่น คะแนน 9.2 จาก 486 รีวิว', 'Free delivery within 5 km, 100 THB beyond. Open 8.00-20.00',
      'Room 1204, 88/8 Moo 10, Karon, Phuket 83100', 'ใกล้แยกทางหลวง 1095 กม. 42+500', 'ติดต่อเราทางแชตได้เลย ตอบภายใน 1 ชม.', 'มีหมวก 2 ใบ ไซซ์ M/L ที่จับมือถือ และ USB', 'รับที่สนามบิน CNX ชั้น 1 ประตู 1 หรือท่ารถ อาเขต 2',
      'Line the bike up at gate 3', 'ประกันชั้น 1 คุ้มครอง 100,000 บาท ค่าเสียหายส่วนแรก 3,000-5,000 บาท', 'ขอบคุณค่ะ คุณ Leon ไว้มาเช่าใหม่นะคะ 555', 'หมุด 18.7966, 98.9676']) {
      assert.equal(hideContacts(text), text);
      assert.equal(contactIn('PUT', '/api/partner/details', { descriptionTh: text }), null, text);
    }
  });

  it('every field has a rule that names it', () => {
    const b = { titleTh: BAD, summaryTh: BAD, itinerary: [{ th: BAD }], includesTh: BAD, excludesTh: BAD, meetingTh: BAD, pickupNoteTh: BAD, departures: [{ labelTh: BAD }] };
    const only = (k) => ({ [k]: b[k] }), X = 'abc', named = new Set();
    for (const [method, path, body] of [['PUT', 'profile', { nameTh: BAD }], ['PUT', 'profile', { nameEn: 'Call 0812345678' }], ['PUT', 'profile', { areaName: BAD }], ['POST', 'details/change', { address: BAD }],
      ['PUT', 'details', { descriptionTh: BAD }], ['PUT', 'details', { descriptionEn: BAD }], ['PATCH', `photos/${X}`, { caption: BAD }], ['PUT', 'services', { items: [{ code: 'a', note: 'ok' }, { code: 'b', note: BAD }] }],
      ['POST', 'addons', { nameTh: BAD }], ['PUT', `addons/${X}`, { noteEn: BAD }], ['POST', 'closures', { reason: BAD }], ['POST', `tour-departures/${X}/close`, { reason: BAD }],
      ['POST', 'packages', { titleTh: BAD }], ['PUT', `packages/${X}`, { titleEn: BAD }], ['POST', 'guides/tips', { body: BAD }], ['PUT', `reviews/${X}/reply`, { body: BAD }], ['PUT', `questions/${X}/answer`, { body: BAD }],
      ...Object.keys(b).flatMap((k) => [['POST', 'tours', only(k)], ['PUT', `tours/${X}`, only(k)]])]) {
      const bad = contactIn(method, `/api/partner/${path}`, body);
      assert.ok(bad, `${method} ${path} ${Object.keys(body)}`);
      named.add(bad.field);
    }
    assert.deepEqual([...named].sort(), Object.keys(SHOP_TEXT).sort());
    assert.equal(contactIn('POST', '/api/shop-applications', { shopName: BAD }).field, 'name_th');
    /* and these stay open: the shop's own phone and email, its ready answers, the chat */
    assert.equal(contactIn('PUT', '/api/partner/details', { phone: '0812345678', email: 'a@example.com', descriptionTh: 'ร้านดี' }), null);
    for (const path of ['quick-replies', 'threads/abc/messages']) assert.equal(contactIn('POST', `/api/partner/${path}`, { title: 'เบอร์', body: BAD }), null);
  });

  it('the email names the fields and no contact, in both languages', () => {
    for (const lang of ['th', 'en']) {
      const m = render('email.shop_contact_text', { to: 'a@example.com', lang, shopName: 'Nimman Wheels', fields: ['คำอธิบายร้าน (ไทย)', 'Photo caption'] }, { siteUrl: 'https://example.test' });
      assert.ok(m.text.includes('คำอธิบายร้าน (ไทย)') && m.text.includes('Photo caption') && m.text.includes('/#/details'));
      assert.doesNotMatch(m.text, /undefined|null/);
    }
  });
});

describe('what the public sees, and the shop saves', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, jobs, worker, adminDb, auth, app, admin, owner, staff, shopId, slug, city, dir, n = 0;
  const PHONE = '+66612345999', MAIL = 'secret-shop@example.com';
  /* what one shop typed, each piece with a mark of its own to look for */
  const mark = {}, dirty = (key, words = 'ยินดีต้อนรับ') => { const d = String(10000000 + Object.keys(mark).length * 1111).slice(-8); mark[key] = `08${d}`; return `${words} 08${d[0]}-${d.slice(1, 4)}-${d.slice(4)} ทุกวัน`; };
  const call = paying(async (path, { token, shop, on = app, ...init } = {}) => {
    const res = await on.request(path.startsWith('/') && !path.startsWith('/api') && !/^\/(th|en|zh)\b/.test(path) ? `/api${path}` : path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
    return { status: res.status, json, text };
  });
  const mine = (path, method = 'GET', body = undefined) => call(`/partner${path}`, { token: owner, shop: shopId, method, body });
  const adm = (path, init) => call(`/admin${path}`, { token: staff, on: admin, ...init });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const person = async (over = {}) => { const email = `text-${Date.now()}-${n += 1}@example.com`; const [u] = await worker`insert into core.users ${worker({ email, display_name: `คน ${n}`, ...over })} returning id, email`; return u; };
  /* a rental of `who` at the shop that is over; with a review: written straight into the table, as one from before */
  const rental = async (who, { score = null, reply = null, body = null, guest = {} } = {}) => {
    const [b] = await worker`insert into booking.bookings (ref_no, pin_hash, shop_id, customer_id, status, pick_at, return_at, rental_days, bike_count, rent_amount, addons_amount, discount_amount, pay_now_amount, deposit_amount, total_amount, pay_at_shop_amount, commission_rate, commission_amount, payment_mode, picked_up_at, returned_at)
      values (${`${2000 + n}.${String(Math.floor(Math.random() * 1e3)).padStart(3, '0')}.${String(Math.floor(Math.random() * 1e3)).padStart(3, '0')}`}, 'x', ${shopId}, ${who.id}, 'returned', now() - interval '4 days', now() - interval '2 days', 2, 1, 50000, 0, 0, 0, 0, 50000, 50000, 0.1, 5000, 'at_shop', now() - interval '4 days', now() - interval '2 days') returning id, ref_no`;
    n += 1;
    await worker`insert into booking.booking_guests ${worker({ booking_id: b.id, shop_id: shopId, first_name: 'ก', last_name: 'ข', email: who.email, phone: '+66899999999', country_code: 'TH', licence_type: 'th', ...guest })}`;
    if (score != null) await worker`insert into booking.reviews (shop_id, booking_id, customer_id, score, body, language, published_at, shop_reply, shop_replied_at) values (${shopId}, ${b.id}, ${who.id}, ${score}, ${body}, 'th', now(), ${reply}, ${reply && new Date()})`;
    return b;
  };
  const scoreOf = async () => { const [s] = await worker`select review_score, review_count from shop.shops where id = ${shopId}`; return [s.reviewScore == null ? null : Number(s.reviewScore), s.reviewCount]; };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 }); jobs = connect(process.env.DATABASE_WORKER_URL, { max: 2 }); adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    /* what these tests put straight into the tables: the old text no page would take any more. As the local database's own user */
    worker = connect(process.env.DATABASE_WORKER_URL.replace(/\/\/[^@]*@/, '//postgres@'), { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker: jobs, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-text-'));
    app = createApp({ sql, worker: jobs, auth, storage: createStorage({ dir }), devLogin: true, log: { error: console.error }, siteUrl: 'http://localhost:5192' });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: console.error } });
    staff = await login('admin@example.com');
    const boss = await person({ phone: `+6687${String(Date.now()).slice(-7)}` });
    slug = `text-${Date.now()}`;
    [{ id: shopId, city }] = await worker`insert into shop.shops (slug, name_th, name_en, city_id, area_name, address, location, phone, email, open_time, close_time, deposit_per_bike, commission_rate, status, listed_at, description_th, description_en)
      select ${slug}, ${dirty('name_th', 'ร้าน')}, 'Text Shop', city_id, ${dirty('area', 'นิมมาน')}, ${dirty('address', '99/12 ม.3 50200')}, location, ${PHONE}, ${MAIL}, open_time, close_time, deposit_per_bike, commission_rate, 'active', now(),
             ${dirty('description_th', 'ร้านเปิดปี 2560')}, ${'Find us on IG: text.shop99, mail text.shop@example.com or www.textshop.example.com'}
      from shop.shops where slug = 'nimman-wheels' returning id, (select c.slug from catalog.cities c where c.id = city_id) as city`;
    await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${boss.id}, 'owner')`;
    owner = await login(boss.email);
    const [src] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    await worker`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days) values (${shopId}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', 24, 1)`;
    await worker`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day, is_on_sale) select ${shopId}, bike_model_id, 9, base_price_per_day, true from shop.fleet_lines where shop_id = ${src.id} limit 1`;
    await worker`insert into shop.shop_photos (shop_id, media_id, caption) select ${shopId}, media_id, ${dirty('photo_caption')} from shop.shop_photos limit 1`;
    await worker`insert into shop.shop_facilities (shop_id, facility_id, note) select ${shopId}, id, ${dirty('service_note', 'ฟรี')} from catalog.facilities limit 1`;
    await worker`insert into shop.addons (shop_id, code, name_th, name_en, price, charge_per, note_th, note_en) values (${shopId}, 'x-text', ${dirty('addon_name', 'หมวก')}, 'Helmet', 0, 'day', ${dirty('addon_note')}, 'line: helmet_99')`;
    await worker`insert into shop.closures (shop_id, starts_on, ends_on, reason) values (${shopId}, ${day(40)}, ${day(41)}, ${dirty('closure_reason', 'หยุด')})`;
    const [t] = await worker`insert into tour.trips (slug, city_id, shop_id, category, title_th, title_en, summary_th, itinerary, includes_th, excludes_th, pricing, adult_price, seats, duration_minutes, meeting_point_th, pickup, pickup_note_th, status, verified_at, verified_by)
      select ${`trip-${slug}`}, city_id, ${shopId}, category, ${dirty('trip_title', 'ทริป')}, 'Island trip', ${dirty('trip_summary')}, ${worker.json([{ time: '09:00', th: dirty('trip_itinerary'), en: 'WhatsApp +66 81 111 2222' }])}, ${dirty('trip_includes')}, ${dirty('trip_excludes')}, 'person', 50000, 9, 240,
             ${dirty('trip_meeting')}, true, ${dirty('trip_pickup')}, 'published', now(), ${boss.id}::uuid from tour.trips where shop_id = ${src.id} limit 1 returning id`;
    await worker`insert into tour.departures (trip_id, shop_id, start_time, weekdays, label_th) values (${t.id}, ${shopId}, '09:00', '{0,1,2,3,4,5,6}', ${dirty('trip_label', 'เรือ')})`;
    await worker`insert into tour.packages (slug, shop_id, trip_id, bike_model_id, min_days, discount_type, discount_value, title_th, status, verified_at, verified_by)
      select ${`pack-${slug}`}, ${shopId}, t.id, f.bike_model_id, 2, 'percent', 5, ${dirty('package_title', 'แพ็ก')}, 'published', now(), ${boss.id}::uuid from tour.trips t, shop.fleet_lines f where t.id = ${t.id} and f.shop_id = ${shopId}`;
    await worker`insert into content.area_tips (shop_id, city_id, section_code, language, body, status, verified_at, verified_by) select ${shopId}, city_id, 'tips', 'th', ${dirty('area_tip', 'ขับช้าๆ บนดอย ถนนลื่นหน้าฝน')}, 'published', now(), ${boss.id}::uuid from shop.shops where id = ${shopId}`;
    const guest = await person({ display_name: dirty('reviewer', 'ลีออน') });
    await rental(guest, { score: 8, body: dirty('review_body', 'ร้านดี'), reply: dirty('review_reply', 'ขอบคุณค่ะ') });
    await worker`insert into shop.questions (shop_id, customer_id, body, language, status, answer, answered_at) values (${shopId}, ${guest.id}, ${dirty('question_body', 'มีรถไหม')}, 'th', 'answered', ${dirty('question_answer', 'มีค่ะ')}, now())`;
  });
  after(async () => { await worker`update shop.shops set status = 'closed', archived_at = now() where id = ${shopId}`.catch(() => {}); await Promise.all([sql?.end(), jobs?.end(), worker?.end(), adminDb?.end()]); await auth?.close(); await rm(dir, { recursive: true, force: true }); });

  it('C-0732–C-0747 C-0757 C-0883 C-0886 · no public answer has a contact, whoever is signed in; the address and the pin stay', async () => {
    const [rest] = await worker`select ci.code from shop.shops s join catalog.cities ci on ci.id = s.city_id where s.id = ${shopId}`;
    const seen = {}, period = `from=${day(3)}&to=${day(5)}`;
    await call(`/me/saved/${slug}`, { token: owner, method: 'PUT' });
    for (const token of [undefined, owner]) for (const path of ['/shops', `/search?city=${rest.code}&${period}&all=1`, `/search?${period}`, `/shops/${slug}`, `/shops/${slug}?${period}`, `/shops/${slug}?from=${day(40)}&to=${day(42)}`, `/shops/${slug}/reviews`, `/shops/${slug}/questions`,
      `/tours?city=${rest.code}`, `/tours?shop=${slug}`, `/tours/${rest.code}/trip-${slug}`, `/packages?city=${rest.code}`, `/packages?shop=${slug}`, `/guides/${city}`, ...(token ? ['/me/saved'] : []),
      ...['th', 'en', 'zh'].flatMap((L) => [`/${L}/shop/${slug}`, `/${L}/rent/${city}`])]) {
      const r = await call(path, { token });
      assert.equal(r.status, 200, `${path} ${r.text.slice(0, 200)}`);
      const flat = r.text.replace(/[\s-]/g, '');
      for (const [key, digits] of Object.entries(mark)) assert.ok(!flat.includes(digits) && !flat.includes(digits.slice(1)), `${path} shows ${key}`);
      for (const x of [PHONE.slice(3), MAIL, 'text.shop99', 'text.shop@example.com', 'textshop.example', 'helmet_99', '811112222']) assert.ok(!r.text.replace(/[ -]/g, '').includes(x), `${path} shows ${x}`);
      if (r.text.includes(slug)) seen[path.split('?')[0]] = r;
    }
    assert.ok(Object.keys(seen).length >= 14, Object.keys(seen).join(' '));   // it was really there to be shown
    const page = seen[`/shops/${slug}`].json.shop;
    assert.equal(page.address, '99/12 ม.3 50200 [ซ่อนช่องทางติดต่อ] ทุกวัน');
    assert.match(page.descriptionTh, /^ร้านเปิดปี 2560 \[ซ่อน/);
    assert.ok(Number(page.lat) && Number(page.lng) && !('phone' in page) && !('email' in page));
    const html = seen[`/th/shop/${slug}`].text;
    assert.ok(html.includes('"streetAddress"') && html.includes('"latitude"'));
    assert.doesNotMatch(html, /"(telephone|email|sameAs)"/);
    /* the stored text is as it was, for the shop and the team */
    assert.ok((await mine('/details')).text.replace(/-/g, '').includes(mark.description_th));
    const [d] = await worker`select description_th from shop.shops where id = ${shopId}`;
    assert.ok(d.descriptionTh.replace(/-/g, '').includes(mark.description_th));
  });

  it('the shop reads its own reply as typed, but not the number a traveller wrote; the team reads all', async () => {
    const plain = (r) => r.text.replace(/-/g, '');
    const reviews = await mine('/reviews'), questions = await mine('/questions?filter=all');
    assert.ok(plain(reviews).includes(mark.review_reply) && plain(questions).includes(mark.question_answer));
    for (const [r, key] of [[reviews, 'review_body'], [reviews, 'reviewer'], [questions, 'question_body']]) assert.ok(!plain(r).includes(mark[key]), key);
    const all = await adm('/reviews?filter=all&limit=100');
    assert.ok(plain(all).includes(mark.review_body));
  });

  it('S-0436–S-0446 S-0448 A-0169 · a contact cannot be saved: the field is named and the old text stays', async () => {
    const at = async () => (await worker`select name_th, address, description_th, description_en, phone from shop.shops where id = ${shopId}`)[0], was = await at();
    const save = { phone: '0812345678', email: '', depositPerBike: 100000, descriptionTh: 'ร้านดี', descriptionEn: '' };
    for (const text of [BAD, 'โทร ๐๘๑-๒๓๔-๕๖๗๘', 'ไลน์ somchai99', 'somchai@example.com', 'www.example.com', 'ทัก @nimman_wheels']) {
      const r = await mine('/details', 'PUT', { ...save, descriptionTh: text });
      assert.deepEqual([r.status, r.json.error, r.json.field], [422, 'contact_in_text', 'description_th'], text);
    }
    const change = await mine('/details/change', 'POST', { address: `99 ถนนนิมมาน ${BAD}` });
    assert.deepEqual([change.status, change.json.field], [422, 'address']);
    assert.equal((await worker`select count(*)::int as n from shop.change_requests where shop_id = ${shopId}`)[0].n, 0);
    assert.deepEqual(await at(), was);
    const [rv] = await worker`select id, shop_reply from booking.reviews where shop_id = ${shopId}`;
    assert.equal((await mine(`/reviews/${rv.id}/reply`, 'PUT', { body: BAD })).json.field, 'review_reply');
    assert.equal((await worker`select shop_reply from booking.reviews where id = ${rv.id}`)[0].shopReply, rv.shopReply);
    assert.equal((await mine('/closures', 'POST', { from: day(60), to: day(60), reason: BAD })).json.field, 'closure_reason');
    assert.equal((await mine('/services', 'PUT', { items: [{ code: 'wifi', note: BAD }] })).json.field, 'service_note');
    /* clean text saves, the shop's own phone with it */
    const good = 'เปิด 08:00-20:00 เริ่ม 250 บาท อยู่ 99/12 ม.3 50200';
    assert.equal((await mine('/details', 'PUT', { ...save, descriptionTh: good })).status, 200);
    assert.deepEqual([(await at()).phone, (await call(`/shops/${slug}`)).json.shop.descriptionTh], ['0812345678', good]);
    await worker`update shop.shops set description_th = ${was.descriptionTh}, description_en = ${was.descriptionEn}, phone = ${PHONE} where id = ${shopId}`;
    assert.equal((await call('/shop-applications', { token: owner, method: 'POST', body: { shopName: `ร้าน ${BAD}`, city: 'cnx', bikes: 5, phone: '0812345678' } })).json.error, 'contact_in_text');
    assert.equal((await mine('/quick-replies', 'POST', { title: 'เบอร์', body: BAD })).status < 300, true);
  });

  it('a shop\'s own name caught for a dot or an @: signing up and changing it both say a space will do, and it does', async () => {
    const apply = (shopName) => call('/shop-applications', { token: owner, method: 'POST', body: { shopName, city: 'cnx', bikes: 5, phone: '0812345678' } }), change = (body) => mine('/details/change', 'POST', body);
    for (const [name, space] of [['MOTO.RENT', true], ['Take Off Rental @Phuket Airport', true], [`ร้าน ${BAD}`, false], ['ร้าน 081.234.5678', false], ['ร้าน a@example.com', false], ['ร้าน https://moto.rent', false], ['ร้าน www.moto.rent', false], ['ร้าน line.me/moto', false], ['ร้านไลน์ somchai99', false]])
      for (const r of [await apply(name), await change({ nameTh: name })]) assert.deepEqual([r.status, r.json.error, r.json.field, !!r.json.useSpace], [422, 'contact_in_text', 'name_th', space], name);
    assert.equal((await change({ nameEn: 'MOTO.RENT' })).json.useSpace, true);
    assert.equal((await change({ address: '99 MOTO.RENT ถนนนิมมาน' })).json.useSpace, undefined);   // only the name
    for (const name of ['MOTO RENT', 'Take Off Rental Phuket Airport']) assert.equal(contactIn('POST', '/api/shop-applications', { shopName: name }), null);
    const said = (useSpace) => errorText({ code: 'contact_in_text', body: { field: 'name_th', found: 'MOTO.RENT', useSpace } });
    assert.match(said(true), /เอา MOTO\.RENT ออก.*ใช้เว้นวรรคแทนจุดหรือ @ ได้ เช่น MOTO RENT$/); assert.doesNotMatch(said(undefined), /เว้นวรรค|undefined/);
  });

  it('a booking still has the shop\'s phone: its page, the look-up by number, the confirmation email', async () => {
    const who = await person(), token = await login(who.email);
    const [line] = await worker`select m.code from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${shopId}`;
    await worker`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${shopId}, f.id, d::date, 9 from shop.fleet_lines f, generate_series(current_date, current_date + 30, interval '1 day') d where f.shop_id = ${shopId} on conflict do nothing`;
    const r = await call('/bookings', { token, method: 'POST', body: { shop: slug, from: day(10), to: day(12), lines: [{ model: line.code, plan: 'flex', qty: 1 }], guest: { firstName: 'Ann', lastName: 'Bee', email: who.email, phone: '+66811110000', countryCode: 'GB', licenceType: 'idp' } } });
    assert.equal(r.status, 201, r.text);
    const { refNo, pin } = r.json.booking;
    assert.equal((await call(`/bookings/${refNo}`, { token })).json.booking.shopPhone, PHONE);
    assert.equal((await call('/bookings/find', { method: 'POST', body: { ref: refNo, pin } })).json.booking.shop.phone, PHONE);
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_confirmed' and payload->>'ref' = ${refNo}`;
    assert.equal(mail.payload.shop.phone, PHONE);
    assert.ok(!(await call(`/shops/${slug}`, { token })).text.includes(PHONE));   // C-0757: the public page still not
  });

  it('A-0150–A-0153 S-0449 · the back office lists the shop and its fields without the contact, and tells the owner when asked', async () => {
    const r = await adm('/shop-text'), row = r.json.shops.find((s) => s.id === shopId);
    assert.deepEqual(row.fields.map((f) => f.field).sort(), Object.keys(SHOP_TEXT).filter((k) => !['name_en', 'trip_close'].includes(k)).sort());
    assert.deepEqual(row.fields.find((f) => f.field === 'description_en').kinds.sort(), ['account', 'email', 'link']);
    for (const digits of Object.values(mark)) assert.ok(!r.text.replace(/-/g, '').includes(digits));
    assert.ok(!r.text.includes('text.shop99'));
    assert.equal(r.json.shops.some((s) => s.slug === 'nimman-wheels'), false);   // the demo's shops are clean
    const mails = () => worker`select payload from sys.outbox where event_type = 'email.shop_contact_text' and payload->>'shopName' = (select name_th from shop.shops where id = ${shopId})`;
    assert.equal((await mails()).length, 0);   // nothing by itself
    assert.equal(row.toldAt, null);
    const t = await adm(`/shop-text/${shopId}/tell`, { method: 'POST', body: {} });
    assert.deepEqual([t.status, t.json.told], [200, 1], t.text);
    const [mail] = await mails();
    assert.ok(mail.payload.fields.includes('เกี่ยวกับร้าน (ไทย)'));
    const bell = (await mine('/notifications')).json.items.find((x) => /มีช่องทางติดต่อ/.test(x.title));
    assert.match(bell.body, /เกี่ยวกับร้าน/);
    const [log] = await worker`select after from sys.audit_log where shop_id = ${shopId} and action = 'shop.contact_text_told'`;
    assert.ok(log.after.fields.includes('description_th'));
    assert.ok((await adm('/shop-text')).json.shops.find((s) => s.id === shopId).toldAt);
    const [clean] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    assert.equal((await adm(`/shop-text/${clean.id}/tell`, { method: 'POST', body: {} })).json.error, 'nothing_to_fix');
    assert.ok((await call('/admin/shop-text', { token: owner, on: admin })).status >= 401);
  });

  it('C-0884 C-0885 · a new review with a contact is kept, and hidden on the page and in the shop\'s bell', async () => {
    const who = await person(), token = await login(who.email), b = await rental(who), was = await scoreOf();
    const r = await call(`/bookings/${b.refNo}/review`, { token, method: 'POST', body: { score: 8, body: 'ร้านดี ไลน์ somchai99 ดูที่ https://example.com/x' } });
    assert.equal(r.status, 201, r.text);
    for (const x of [await call(`/shops/${slug}/reviews`), await mine('/notifications')]) { assert.match(x.text, /ร้านดี/); assert.doesNotMatch(x.text, /somchai99|example\.com/); }
    assert.deepEqual(await scoreOf(), [8, was[1] + 1]);
  });

  it('C-0904 S-0457 S-0458 · the shop\'s team cannot review it: by account, by email or by phone', async () => {
    const own = await person(), pal = await person({ phone: `+6686${String(Date.now()).slice(-7)}` }), was = await scoreOf();
    await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${own.id}, 'staff'), (${shopId}, ${pal.id}, 'staff')`;
    const other = await person(), third = await person(), local = `0${(await worker`select phone from core.users where id = ${pal.id}`)[0].phone.slice(3)}`;
    for (const [who, guest] of [[own, {}], [other, { email: pal.email.toUpperCase() }], [third, { phone: local.replace(/^(\d{3})(\d{3})/, '$1-$2-') }]]) {
      const b = await rental(who, { guest }), r = await call(`/bookings/${b.refNo}/review`, { token: await login(who.email), method: 'POST', body: { score: 10 } });
      assert.deepEqual([r.status, r.json.error], [403, 'own_shop_review']);
    }
    assert.deepEqual(await scoreOf(), was);
    /* someone on another shop's team is a traveller here */
    const [{ id: demoId }] = await worker`select id from core.users where email = 'demo@example.com'`;
    const b = await rental({ id: demoId, email: 'demo@example.com' });
    assert.equal((await call(`/bookings/${b.refNo}/review`, { token: await login('demo@example.com'), method: 'POST', body: { score: 8 } })).status, 201);
  });

  it('someone who has left the team cannot review it either', async () => {
    const who = await person(), was = await scoreOf();
    await worker`insert into shop.shop_members (shop_id, user_id, role, archived_at) values (${shopId}, ${who.id}, 'staff', now())`;
    const b = await rental(who), r = await call(`/bookings/${b.refNo}/review`, { token: await login(who.email), method: 'POST', body: { score: 10 } });
    assert.deepEqual([r.status, r.json.error], [403, 'own_shop_review']);
    assert.deepEqual(await scoreOf(), was);
  });

  it('a customer who gave a bad score and joins the team later: the score stays, and when they leave too', async () => {
    const who = await person(), b = await rental(who), before = await scoreOf();
    assert.equal((await call(`/bookings/${b.refNo}/review`, { token: await login(who.email), method: 'POST', body: { score: 1, body: 'รถเสียกลางทาง' } })).status, 201);
    const bad = await scoreOf();
    assert.ok(bad[1] === before[1] + 1 && bad[0] < before[0], `${before} ${bad}`);
    await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${who.id}, 'staff')`;
    const again = async () => { for (const status of ['hidden', 'published']) await worker`update booking.reviews set status = ${status} where customer_id = ${who.id}`; };   // worked out afresh
    await again(); assert.deepEqual(await scoreOf(), bad);
    await worker`update shop.shop_members set archived_at = now() where shop_id = ${shopId} and user_id = ${who.id}`;
    await again(); assert.deepEqual(await scoreOf(), bad);
  });

  it('A-0247 A-0248 · a team member\'s review that is there stays on the page and is not counted, also after they leave', async () => {
    const who = await person(), was = await scoreOf();
    await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${who.id}, 'staff')`;
    await rental(who, { score: 10, body: 'ร้านนี้ดีที่สุด' });   // straight into the table
    assert.deepEqual(await scoreOf(), was);
    assert.match((await call(`/shops/${slug}/reviews`)).text, /ร้านนี้ดีที่สุด/);
    await worker`update shop.shop_members set archived_at = now() where shop_id = ${shopId} and user_id = ${who.id}`;
    for (const status of ['hidden', 'published']) await worker`update booking.reviews set status = ${status} where customer_id = ${who.id}`;
    assert.deepEqual(await scoreOf(), was);
  });

  it('S-0437 · a photo sent with a number in its caption is refused, and nothing is kept', async () => {
    const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#486' } }).png().toBuffer();
    const send = (caption) => { const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'a.png'); fd.append('caption', caption); return app.request('/api/partner/photos', { method: 'POST', body: fd, headers: { authorization: `Bearer ${owner}`, 'x-shop-id': shopId } }); };
    const count = async () => (await worker`select count(*)::int as n from shop.shop_photos where shop_id = ${shopId} and archived_at is null`)[0].n;
    const was = await count(), files = async () => (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.jpg')).length;
    const no = await send(BAD), said = await no.json();
    assert.deepEqual([no.status, said.error, said.field, await count(), await files()], [422, 'contact_in_text', 'photo_caption', was, 0]);
    const yes = await send('หน้าร้าน เปิด 08:00-20:00');
    assert.deepEqual([yes.status, await count(), await files()], [201, was + 1, 1]);
  });

  it('every other shop\'s score is what its base and its reviews make', async () => {
    const off = await worker`select s.slug from shop.shops s left join booking.reviews r on r.shop_id = s.id and r.status = 'published'
      group by s.id having bool_and(coalesce(r.counted, true)) and s.review_count <> s.review_base_count + count(r.id)`;
    assert.deepEqual([...off], []);
  });
});
