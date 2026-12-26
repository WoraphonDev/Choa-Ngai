/* Writes db/seed/demo.sql: the demo's sample data (src/data/*, the sample state in src/store.js) as rows for the
   PostgreSQL schema in db/migrations. Run from the project folder:  node scripts/seed/build-seed.mjs
   The data files are loaded through Vite (they import JSON and use import.meta.env), so what is seeded is exactly
   what the demo shows. Ids are derived from names, so every run writes the same file for the same data; dates are
   written relative to current_date, so the seed never goes stale. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { BRAND } from '../../src/data/brand.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };   // store.js starts from its sample state
const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false });
const cat = await vite.ssrLoadModule('/src/data/catalog.js');
const { PLACES } = await vite.ssrLoadModule('/src/data/places.js');
const { store, price } = await vite.ssrLoadModule('/src/store.js');
const { sampleQuestions } = await vite.ssrLoadModule('/src/data/questions.js');
const PREFERRED_COMMISSION = 0.15;   // the old programme's rate, for the sample shops still in it
const { SAMPLE_BID, COMMISSION } = await vite.ssrLoadModule('/src/config.js');
const guides = await vite.ssrLoadModule('/src/guides.js');   // districts and places of each destination (0020)
const { SAMPLE_TIPS } = await vite.ssrLoadModule('/src/data/guides.js');
const { SAMPLE_TOURS, SAMPLE_PACKAGES } = await vite.ssrLoadModule('/src/data/tours.js');
const { DEMO_SPONSORS, DEMO_ADS, DEMO_EN } = await vite.ssrLoadModule('/src/data/sponsors.js');   // made-up brands for the demo only (ads.sponsors, 0063)   // trips and activities shops sell (0024), packages of a bike + a trip (0026)
await vite.close();
const photos = JSON.parse(readFileSync('src/data/photos.json', 'utf8'));

/* ---------- helpers ---------- */
/** a stable uuid (version 5 layout) from a kind and a key */
const uid = (kind, key) => {
  const b = createHash('sha1').update(`chounngang:${kind}:${key}`).digest();
  b[6] = (b[6] & 0x0f) | 0x50; b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};
const raw = (sql) => ({ sql });
const lit = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object' && 'sql' in v) return v.sql;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};
const satang = (baht) => Math.round(baht * 100);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const today = cat.today();
/** a day relative to today, as SQL */
const dayOf = (isoDay) => { const n = cat.diffDays(today, isoDay); return raw(n === 0 ? 'current_date' : `current_date ${n < 0 ? '-' : '+'} ${Math.abs(n)}`); };
/** a local (Asia/Bangkok) moment on a day relative to today, as SQL */
const at = (isoDay, time = '00:00') => raw(`((${dayOf(isoDay).sql}) + time '${time}') AT TIME ZONE 'Asia/Bangkok'`);
/** a moment some seconds before the script ran, as SQL */
const ago = (iso) => raw(`now() - interval '${Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))} seconds'`);
const localDay = (iso) => cat.iso(new Date(iso));

const out = [];
const insert = (table, cols, rows) => {
  if (!rows.length) return;
  out.push(`-- ${table}: ${rows.length} แถว`);
  out.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES\n${rows.map((r) => `  (${r.map(lit).join(', ')})`).join(',\n')};`, '');
};

/* ---------- names the demo only has in Thai ---------- */
const CENTRE_EN = { 'ประตูท่าแพ': 'Tha Phae Gate', 'ถนนคนเดินปาย': 'Pai Walking Street', 'หาดป่าตอง': 'Patong Beach', 'หาดอ่าวนาง': 'Ao Nang Beach',
  'หาดเฉวง': 'Chaweng Beach', 'ท่าเรือแม่หาด': 'Mae Haad Pier', 'อนุสาวรีย์ชัยฯ': 'Victory Monument', 'หาดพัทยา': 'Pattaya Beach' };
const TYPE_EN = { scooter: 'Scooter', maxi: 'Maxi scooter', cub: 'Family bike', classic: 'Classic', naked: 'Naked', sport: 'Sport', adventure: 'Adventure' };
const FAC_EN = { delivery: 'Free delivery to your stay', port: 'Airport / pier pick-up', helmet2: '2 free helmets', nopassport: 'No passport held',
  roadside: '24-hour roadside help', english: 'English-speaking staff', card: 'Cards accepted', rain: 'Free rain gear', holder: 'Free phone holder',
  luggage: 'Luggage storage', newbikes: 'Bikes under 2 years old', late: 'Out-of-hours pick-up and return' };
const ADDON_EN = { helmet2: 'Second helmet', holder: 'Phone holder + USB charger', rain: 'Rain suits (2 sets)', box: 'Top box 30 L', delivery: 'Delivery to your stay and pick-up' };
const PLAN_EN = { flex: 'Flexible', full: 'Flexible + full insurance', nonref: 'Special price, non-refundable' };
const COUNTRY = { 'ไทย': 'TH', 'เยอรมนี': 'DE', 'ฝรั่งเศส': 'FR', 'จีน': 'CN', 'สเปน': 'ES', 'สหราชอาณาจักร': 'GB', 'ญี่ปุ่น': 'JP' };
const STATUS = { confirmed: 'confirmed', riding: 'picked_up', done: 'returned', cancelled: 'cancelled' };
const ASPECTS = ['bike', 'clean', 'staff', 'value', 'handover'];

/* ---------- catalog ---------- */
const placeOfCity = (code) => PLACES.find((p) => p.city === code);
insert('catalog.cities', ['id', 'code', 'slug', 'name_th', 'name_en', 'name_zh', 'centre_name_th', 'centre_name_en', 'centre_point', 'is_island', 'sort_order'],
  cat.CITIES.map((c, i) => { const p = placeOfCity(c.id);
    return [uid('city', c.id), c.id, p.id, c.name, c.en, p.name.zh, c.centre, CENTRE_EN[c.centre] ?? c.centre, `POINT(${c.at[1]} ${c.at[0]})`, p.island, i]; }));

/* the guide below each destination (0020): districts from the shops' area names, places people arrive at from src/data/nearby.js */
const districtId = (city, slug) => uid('district', `${city}:${slug}`), placeId = (city, slug) => uid('place', `${city}:${slug}`);
insert('catalog.districts', ['id', 'city_id', 'slug', 'name_th', 'name_en', 'name_zh', 'centre_point', 'sort_order'],
  cat.CITIES.flatMap((c) => guides.sampleDistricts(c.id).map((d) => [districtId(c.id, d.slug), uid('city', c.id), d.slug, d.name.th, d.name.en, d.name.zh, `POINT(${d.at[1]} ${d.at[0]})`, d.sort])));
insert('catalog.places', ['id', 'city_id', 'slug', 'kind', 'code', 'name_th', 'name_en', 'name_zh', 'point', 'sort_order'],
  cat.CITIES.flatMap((c) => guides.samplePlaces(c.id).map((p) => [placeId(c.id, p.slug), uid('city', c.id), p.slug, p.kind, p.code, p.name.th, p.name.en, p.name.zh, `POINT(${p.at[1]} ${p.at[0]})`, p.sort])));
insert('catalog.bike_types', ['id', 'code', 'name_th', 'name_en', 'icon', 'sort_order'],
  cat.TYPES.map(([id, th, icon], i) => [uid('type', id), id, th, TYPE_EN[id], icon, i]));
insert('catalog.bike_models', ['id', 'code', 'name', 'bike_type_id', 'engine_cc', 'power_kw', 'gear', 'tank_litres', 'seats', 'description_th'],
  Object.values(cat.MODELS).map((m) => [uid('model', m.id), m.id, m.name, uid('type', m.type), m.cc, m.kw, m.gear, m.tank, 2, m.note || null]));
insert('catalog.facilities', ['id', 'code', 'name_th', 'name_en', 'icon'],
  Object.entries(cat.FACILITIES).map(([k, [th, icon]]) => [uid('facility', k), k, th, FAC_EN[k] ?? th, icon]));

/* ---------- photos and their credits ---------- */
const media = new Map();   // src → id
const mediaRows = [];
for (const group of ['models', 'places']) for (const list of Object.values(photos[group])) for (const p of list) {
  if (media.has(p.src)) continue;
  const file = readFileSync(`public/${p.src}`);
  media.set(p.src, uid('media', p.src));
  mediaRows.push([media.get(p.src), p.src, 'image/jpeg', p.w, p.h, file.length, createHash('sha256').update(file).digest('hex'), p.author || null, p.license || null, p.page || null]);
}
insert('content.media', ['id', 'storage_key', 'mime_type', 'width', 'height', 'byte_size', 'sha256', 'author', 'licence', 'source_url'], mediaRows);
insert('catalog.bike_model_photos', ['id', 'bike_model_id', 'media_id', 'sort_order'],
  Object.entries(photos.models).filter(([m]) => cat.MODELS[m]).flatMap(([m, list]) => list.map((p, i) => [uid('model_photo', p.src), uid('model', m), media.get(p.src), i])));
insert('catalog.city_photos', ['id', 'city_id', 'media_id', 'sort_order'],
  Object.entries(photos.places).flatMap(([c, list]) => list.map((p, i) => [uid('city_photo', p.src), uid('city', c), media.get(p.src), i])));

/* everything above is the base data a real database needs too (db/seed/reference.sql): places, bikes, facilities and photos */
const REF_END = out.length;

/* ---------- sponsors (0063): the demo's made-up brands, never in a real database (the migration adds none).
   After the cities: a sponsor may be shown in one city only (city_id). After the base data, so it stays out of reference.sql ---------- */
const sponsorAd = (id) => DEMO_ADS.find((a) => a.sponsor === id);
insert('ads.sponsors', ['id', 'code', 'name', 'tier', 'category_code', 'icon', 'color', 'tagline_th', 'offer_th', 'promo_code', 'cta_th',
  'ad_title_th', 'ad_text_th', 'tagline_en', 'offer_en', 'cta_en', 'ad_title_en', 'ad_text_en', 'placements', 'city_id', 'starts_on', 'ends_on', 'sort_order'],
  DEMO_SPONSORS.map((sp, i) => { const ad = sponsorAd(sp.id), en = DEMO_EN[sp.id] || {};
    return [uid('sponsor', sp.id), sp.id, sp.name, sp.tier, sp.cat, sp.icon, sp.color, sp.sub, sp.offer, sp.code, sp.cta, ad?.title ?? null, ad?.text ?? null,
      en.sub ?? null, en.offer ?? null, en.cta ?? null, ad ? en.title ?? null : null, ad ? en.text ?? null : null,
      raw(`'{${(ad?.places || []).join(',')}}'`), sp.city ? uid('city', sp.city) : null, raw('current_date - 14'),
      raw(sp.tier === 'main' ? 'current_date + 120' : sp.tier === 'gold' ? 'current_date + 60' : 'NULL'), i + 1]; }));
/* ---------- people ---------- */
const DEMO = uid('user', 'demo');
const STAFF = uid('user', 'platform-staff');   // the back office's sample team member (admin@example.com)
const SUPPORT = uid('user', 'platform-support');   // and one at the support level (support@example.com): what support may and may not do
const reviewers = new Map();   // name → { id, country, ... }
const reviews = cat.SHOPS.flatMap((s) => cat.reviewsOf(s).map((r) => ({ ...r, shop: s })));
for (const r of reviews) if (!reviewers.has(r.name)) {
  const thai = /[฀-๿]/.test(r.name);
  const [first, ...rest] = r.name.split(' ');
  reviewers.set(r.name, { id: uid('user', r.name), name: r.name, first, last: rest.join(' ') || '-', country: COUNTRY[r.from] ?? null,
    language: thai ? 'th' : COUNTRY[r.from] === 'CN' ? 'zh' : 'en', email: `reviewer${reviewers.size + 1}@example.com`, phone: `+6680000${String(reviewers.size + 1).padStart(4, '0')}` });
}
insert('core.users', ['id', 'email', 'phone', 'display_name', 'first_name', 'last_name', 'country_code', 'language', 'currency'], [
  [DEMO, 'demo@example.com', '+66812345678', 'ผู้ใช้ทดลอง', 'ผู้ใช้', 'ทดลอง', 'TH', 'th', 'THB'],
  [STAFF, 'admin@example.com', '+66899999999', `ทีมงาน ${BRAND}`, 'ทีมงาน', BRAND, 'TH', 'th', 'THB'],
  [SUPPORT, 'support@example.com', '+66899999998', 'ทีมดูแลลูกค้า', 'ทีมดูแล', 'ลูกค้า', 'TH', 'th', 'THB'],
  ...[...reviewers.values()].map((u) => [u.id, u.email, u.phone, u.name, u.first, u.last, u.country, u.language, 'THB']),
]);

/* ---------- shops ---------- */
/* the demo's score and count stand for reviews from before the platform; the sample reviews below are part of them.
   The base is the rest, so that once the reviews are in (the trigger in 0008 adds them up) the shop shows the same numbers. */
const baseOf = (s) => { const mine = reviews.filter((r) => r.shop.id === s.id), sum = mine.reduce((n, r) => n + r.score, 0);
  return [Math.max(s.reviews - mine.length, 0), Math.max(Math.round((s.score * s.reviews - sum) * 10) / 10, 0)]; };
const shopId = (id) => uid('shop', id);
const promo = store.promo();   // the demo's partner shop (nimman-wheels) sets its own
insert('shop.shops', ['id', 'slug', 'name_th', 'name_en', 'city_id', 'area_name', 'location', 'phone', 'open_time', 'close_time', 'established_year',
  'description_th', 'deposit_per_bike', 'cancel_notice_hours', 'commission_rate', 'is_preferred', 'auto_reply_enabled', 'review_score', 'review_count', 'review_base_count', 'review_base_sum', 'status', 'listed_at'],
  cat.SHOPS.map((s, i) => [shopId(s.id), s.id, s.name, s.en, uid('city', s.city), s.area, `POINT(${s.at[1]} ${s.at[0]})`, `+6620000${String(i + 1).padStart(3, '0')}`,
    s.open, s.close, s.since, s.desc, satang(s.deposit), s.cancelHours, s.recommended ? PREFERRED_COMMISSION : COMMISSION, s.recommended,
    s.id === 'nimman-wheels' ? store.autoReply() : false, s.score, s.reviews, ...baseOf(s), 'active', raw(`make_date(${s.since}, 1, 1)::timestamptz`)]));
insert('shop.shop_members', ['id', 'shop_id', 'user_id', 'role'], [[uid('member', 'nimman-wheels:demo'), shopId('nimman-wheels'), DEMO, 'owner']]);
insert('shop.shop_facilities', ['id', 'shop_id', 'facility_id'],
  cat.SHOPS.flatMap((s) => s.facilities.map((f) => [uid('shop_facility', `${s.id}:${f}`), shopId(s.id), uid('facility', f)])));
insert('shop.shop_photos', ['id', 'shop_id', 'media_id', 'caption', 'sort_order'],
  cat.SHOPS.map((s) => [s, cat.shopCover(s).replace(/^\//, '')]).filter(([, src]) => media.has(src))
    .map(([s, src]) => [uid('shop_photo', s.id), shopId(s.id), media.get(src), `${s.area}, ${cat.cityOf(s.city).name}`, 0]));
const lineId = (shop, model) => uid('fleet', `${shop}:${model}`);
insert('shop.fleet_lines', ['id', 'shop_id', 'bike_model_id', 'units', 'base_price_per_day', 'is_on_sale', 'source'],
  cat.SHOPS.flatMap((s) => s.fleet.map((l) => [lineId(s.id, l.model), shopId(s.id), uid('model', l.model), l.units, satang(l.price), true, 'manual'])));
const planId = (shop, plan) => uid('plan', `${shop}:${plan}`);
insert('shop.rate_plans', ['id', 'shop_id', 'code', 'name_th', 'name_en', 'payment_timing', 'free_cancel_hours', 'late_cancel_fee_days', 'discount_pct', 'includes_insurance'],
  cat.SHOPS.flatMap((s) => s.plans.map((p) => [planId(s.id, p), shopId(s.id), p, cat.PLANS[p].name, PLAN_EN[p],
    p === 'nonref' ? 'at_booking' : 'at_shop', p === 'nonref' ? null : s.cancelHours, 1, p === 'nonref' ? 10 : 0, p === 'full'])));
const LONG = [7, 28].map((d) => [d, cat.longStay(d)]);
insert('shop.long_stay_discounts', ['id', 'shop_id', 'min_days', 'discount_pct', 'label_th'],
  cat.SHOPS.flatMap((s) => LONG.map(([d, deal]) => [uid('long_stay', `${s.id}:${d}`), shopId(s.id), d, deal.pct, deal.label])));
insert('shop.addons', ['id', 'shop_id', 'code', 'name_th', 'name_en', 'price', 'charge_per'],
  cat.SHOPS.flatMap((s) => cat.addonsOf(s).map((a) => [uid('addon', `${s.id}:${a.id}`), shopId(s.id), a.id, a.label, ADDON_EN[a.id] ?? a.label, satang(a.price), a.per === 'day' ? 'day' : 'rental'])));
insert('ads.shop_promotions', ['id', 'shop_id', 'preferred_enabled', 'preferred_since', 'ads_enabled', 'bid_per_click', 'daily_budget'],
  cat.SHOPS.map((s) => { const mine = s.id === 'nimman-wheels';
    const preferred = mine ? !!promo.recommended : s.recommended, ads = mine ? !!promo.ads : !!s.ads;
    return [uid('promo', s.id), shopId(s.id), preferred, preferred ? raw("now() - interval '180 days'") : null, ads,
      satang(mine ? promo.bid : ads ? SAMPLE_BID : 0), mine ? satang(promo.budget) : null]; }));
insert('core.saved_shops', ['id', 'user_id', 'shop_id'], store.saved().map((s) => [uid('saved', `demo:${s}`), DEMO, shopId(s)]));

/* ---------- bookings: the demo's own four, then one past booking behind every sample review ---------- */
const bookings = [], items = [], addons = [], guests = [], events = [];
const refs = new Set();
function addBooking(b, { customer, guest, status, reviewKey }) {
  const shop = cat.shopOf(b.shopId), id = uid('booking', b.id);
  if (refs.has(b.id)) throw new Error(`duplicate booking ref ${b.id}`);
  refs.add(b.id);
  const rate = shop.recommended ? PREFERRED_COMMISSION : COMMISSION;
  const nonref = b.lines.some((l) => l.plan === 'nonref');
  const pick = at(b.from, b.pick), back = at(b.to, b.drop);
  const cancelled = status === 'cancelled';
  bookings.push([id, shopId(shop.id), customer, b.id, sha256(b.pin), status, pick, back, b.days, b.bikes, 'THB',
    satang(b.rent), satang(b.extra), satang(b.save), satang(b.total), satang(b.payNow), satang(b.payAtShop), satang(b.deposit),
    b.payNow > 0 ? 'pay_now' : 'at_shop',
    nonref ? null : raw(`${pick.sql} - interval '${shop.cancelHours} hours'`),
    b.stay || null, b.note || null, rate, Math.round(satang(b.total) * rate), 'not_required',
    cancelled ? at(localDay(b.cancelledAt), '12:00') : null, cancelled ? 'guest' : null, null, cancelled ? satang(b.fee || 0) : null,
    ['picked_up', 'returned'].includes(status) ? pick : null, status === 'returned' ? back : null,
    at(localDay(b.createdAt), '09:00')]);
  b.lines.forEach((l, i) => {
    const deal = cat.longStay(b.days);
    items.push([uid('item', `${b.id}:${i}`), shopId(shop.id), id, lineId(shop.id, l.model), uid('model', l.model), planId(shop.id, l.plan), l.plan, l.qty,
      satang(l.perDay), l.was ? satang(l.was) : null, satang(l.total), deal ? (b.days >= 28 ? 'monthly' : 'weekly') : null,
      l.plan === 'full' ? satang(cat.insurancePerDay(cat.MODELS[l.model])) : 0]);
  });
  b.addons.forEach((a) => addons.push([uid('booking_addon', `${b.id}:${a.id}`), shopId(shop.id), id, uid('addon', `${shop.id}:${a.id}`), a.label, satang(a.price),
    a.per === 'day' ? 'day' : 'rental', 1, satang(a.total)]));
  guests.push([uid('guest', b.id), shopId(shop.id), id, guest.first, guest.last, guest.email, guest.phone, guest.country, guest.licence]);
  events.push([shopId(shop.id), id, 'created', 'guest', null, raw(`jsonb_build_object('ref_no', ${lit(b.id)})`), null, at(localDay(b.createdAt), '09:00')]);
  if (cancelled) events.push([shopId(shop.id), id, 'cancelled', 'guest', null, raw(`jsonb_build_object('cancel_fee', ${satang(b.fee || 0)})`), null, at(localDay(b.cancelledAt), '12:00')]);
  return id;
}
const demoGuest = { first: 'ผู้ใช้', last: 'ทดลอง', email: 'demo@example.com', phone: '+66812345678', country: 'TH', licence: 'th' };
const demoBookings = store.bookings();
for (const b of demoBookings) addBooking(b, { customer: DEMO, guest: demoGuest, status: STATUS[b.status] ?? b.status });

/* a stable "1234.567.890" from a key */
const refOf = (key) => { const n = BigInt('0x' + sha256(key).slice(0, 15)) % 9000000000n + 1000000000n; const s = String(n); return `${s.slice(0, 4)}.${s.slice(4, 7)}.${s.slice(7)}`; };
const reviewRows = [], scoreRows = [];
for (const r of reviews) {
  const model = cat.modelByName(r.model), u = reviewers.get(r.name);
  const to = cat.iso(cat.addDays(r.date, -1)), from = cat.iso(cat.addDays(to, -r.days));
  const priced = price(r.shop, { from, to, pick: '10:00', drop: '10:00' }, [{ model: model.id, plan: 'flex', qty: 1 }], []);
  const b = { id: refOf(r.id), pin: refOf(`pin:${r.id}`).slice(0, 4), shopId: r.shop.id, from, to, pick: '10:00', drop: '10:00', ...priced,
    createdAt: cat.addDays(from, -7).toISOString() };
  const bookingId = addBooking(b, { customer: u.id, status: 'returned',
    guest: { first: u.first, last: u.last, email: u.email, phone: u.phone, country: u.country ?? 'TH', licence: u.country === 'TH' ? 'th' : 'idp' } });
  const reviewId = uid('review', r.id);
  reviewRows.push([reviewId, shopId(r.shop.id), bookingId, u.id, r.score, r.text, 'th', 'published', at(r.date, '12:00'), at(r.date, '12:00')]);
  const h = createHash('sha1').update(r.id).digest();
  ASPECTS.forEach((a, i) => scoreRows.push([uid('review_score', `${r.id}:${a}`), shopId(r.shop.id), reviewId, a, Math.max(1, Math.min(10, r.score + (h[i] % 3) - 1)), at(r.date, '12:00')]));
}
insert('booking.bookings', ['id', 'shop_id', 'customer_id', 'ref_no', 'pin_hash', 'status', 'pick_at', 'return_at', 'rental_days', 'bike_count', 'currency',
  'rent_amount', 'addons_amount', 'discount_amount', 'total_amount', 'pay_now_amount', 'pay_at_shop_amount', 'deposit_amount', 'payment_mode', 'free_cancel_until',
  'delivery_address', 'special_request', 'commission_rate', 'commission_amount', 'pms_status', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'cancel_fee',
  'picked_up_at', 'returned_at', 'created_at'], bookings);
insert('booking.booking_items', ['id', 'shop_id', 'booking_id', 'fleet_line_id', 'bike_model_id', 'rate_plan_id', 'rate_plan_code', 'quantity',
  'price_per_day', 'was_amount', 'line_amount', 'deal_code', 'insurance_per_day'], items);
insert('booking.booking_addons', ['id', 'shop_id', 'booking_id', 'addon_id', 'name_snapshot', 'unit_price', 'charge_per', 'quantity', 'line_amount'], addons);
insert('booking.booking_guests', ['id', 'shop_id', 'booking_id', 'first_name', 'last_name', 'email', 'phone', 'country_code', 'licence_type'], guests);
insert('booking.booking_events', ['shop_id', 'booking_id', 'kind', 'actor_type', '"before"', '"after"', 'amount_change', 'created_at'], events);
insert('booking.reviews', ['id', 'shop_id', 'booking_id', 'customer_id', 'score', 'body', 'language', 'status', 'published_at', 'created_at'], reviewRows);
insert('booking.review_scores', ['id', 'shop_id', 'review_id', 'aspect', 'score', 'created_at'], scoreRows);

/* ---------- questions travellers asked on the shops' pages, answered (src/data/questions.js; asked by sample travellers) ---------- */
const askers = [...reviewers.values()];
insert('shop.questions', ['id', 'shop_id', 'customer_id', 'body', 'language', 'status', 'answer', 'answered_at', 'created_at'],
  cat.SHOPS.flatMap((s) => sampleQuestions(s).map((q, i) => [uid('question', q.id), shopId(s.id), askers[(s.id.length * 7 + i * 13) % askers.length].id,
    q.q, q.lang, 'answered', q.a, at(q.answeredAt.slice(0, 10), q.answeredAt.slice(11, 16)), at(q.askedAt.slice(0, 10), q.askedAt.slice(11, 16))])));

/* ---------- chats ---------- */
const threads = [], messages = [];
const lastAt = (ms) => ms.reduce((a, m) => (Date.parse(m.time) > Date.parse(a) ? m.time : a), ms[0].time);
const bookingFor = (shop) => demoBookings.find((b) => b.shopId === shop && ['confirmed', 'riding'].includes(b.status));
for (const [shop, ms] of Object.entries(store.threads())) {
  if (!ms.length) continue;
  const tid = uid('thread', `demo:${shop}`), bk = bookingFor(shop);
  threads.push([tid, shopId(shop), DEMO, bk ? uid('booking', bk.id) : null, ago(lastAt(ms)), store.unread(shop), 0, 'open']);
  ms.forEach((m) => messages.push([shopId(shop), tid, m.from === 'me' ? 'guest' : 'shop', m.from === 'me' ? DEMO : null, m.text, ago(m.time)]));
}
for (const g of store.guestThreads().filter((x) => x.id !== 'me')) {
  const u = reviewers.get(g.name); if (!u) continue;
  const tid = uid('thread', `${g.id}:nimman-wheels`);
  threads.push([tid, shopId('nimman-wheels'), u.id, null, ago(lastAt(g.messages)), 0, store.partnerUnread(g.id), 'open']);
  g.messages.forEach((m) => messages.push([shopId('nimman-wheels'), tid, m.from === 'guest' ? 'guest' : 'shop', m.from === 'guest' ? u.id : null, m.text, ago(m.time)]));
}
/* ---------- the back office (0013): a sample team member, and shops that applied through "ลงทะเบียนร้านเช่า" ---------- */
insert('core.platform_staff', ['user_id', 'role', 'note', 'created_by', 'sign_in_ready_at'], [[STAFF, 'admin', 'บัญชีตัวอย่าง ใช้บนเครื่องทดลองเท่านั้น', null, raw('now()')],   // set up already (0130): no setup code asked
  [SUPPORT, 'support', 'บัญชีตัวอย่างระดับ support ใช้บนเครื่องทดลองเท่านั้น', STAFF, raw('now()')]]);
{
  const [a, b] = [...reviewers.values()].filter((u) => u.language === 'th');
  insert('shop.applications', ['id', 'user_id', 'shop_name', 'city_id', 'bike_count', 'phone', 'status', 'remark', 'verified_by', 'verified_at', 'created_at'], [
    [uid('application', 'krabi'), a.id, 'อ่าวนาง ไบค์', uid('city', 'kbi'), 12, '0812223344', 'new', null, null, null, raw("now() - interval '1 day'")],
    [uid('application', 'pattaya'), b.id, 'พัทยา สกู๊ตเตอร์', uid('city', 'pty'), 25, '0898887766', 'contacted', 'โทรคุยแล้ว ขอเอกสารทะเบียนพาณิชย์และรูปรถ', STAFF, raw("now() - interval '2 days'"), raw("now() - interval '4 days'")],
  ]);
}

/* ---------- tips a shop wrote about its destination, checked by the sample team member (0020) ---------- */
insert('content.area_tips', ['id', 'shop_id', 'city_id', 'district_id', 'place_id', 'section_code', 'language', 'body', 'source_url', 'status', 'verified_by', 'verified_at', 'created_by', 'created_at'],
  SAMPLE_TIPS.map((x) => [uid('area_tip', x.key), shopId(x.shop), uid('city', x.city), x.scope === 'district' ? districtId(x.city, x.area) : null,
    x.scope === 'place' ? placeId(x.city, x.area) : null, x.section, x.lang, x.body, x.url || null, 'published', STAFF,
    raw(`now() - interval '${x.reviewedDaysAgo} days'`), DEMO, raw(`now() - interval '${x.reviewedDaysAgo + 1} days'`)]));

/* ---------- trips and activities (0024): published ones went through the team; one waits for it ---------- */
const tourId = (t) => uid('tour', t.id);
const tourText = (o) => (o && o.trim() ? o : null);
insert('tour.trips', ['id', 'shop_id', 'city_id', 'slug', 'category', 'title_th', 'title_en', 'summary_th', 'summary_en', 'itinerary', 'includes_th', 'includes_en',
  'excludes_th', 'excludes_en', 'pricing', 'adult_price', 'child_price', 'child_min_age', 'child_max_age', 'min_age', 'group_max', 'seats', 'duration_minutes',
  'meeting_point_th', 'meeting_point_en', 'pickup', 'pickup_note_th', 'pickup_note_en', 'cancel_hours', 'status', 'verified_by', 'verified_at', 'created_by', 'created_at'],
  SAMPLE_TOURS.map((t, i) => [tourId(t), shopId(t.shopId), uid('city', t.city), t.id, t.category, t.title.th, t.title.en, t.summary.th, t.summary.en,
    raw(`${lit(JSON.stringify(t.itinerary))}::jsonb`), tourText(t.includes.th), tourText(t.includes.en), tourText(t.excludes.th), tourText(t.excludes.en),
    t.pricing, satang(t.adult), t.child == null ? null : satang(t.child), t.childAges?.[0] ?? null, t.childAges?.[1] ?? null, t.minAge ?? null, t.groupMax ?? null,
    t.seats, t.minutes, t.meeting.th, t.meeting.en, t.pickup, tourText(t.pickupNote.th), tourText(t.pickupNote.en), t.cancelHours, t.status,
    t.status === 'published' ? STAFF : null, t.status === 'published' ? raw(`now() - interval '${20 + i} days'`) : null, DEMO, raw(`now() - interval '${22 + i} days'`)]));
insert('tour.departures', ['id', 'trip_id', 'shop_id', 'start_time', 'end_time', 'weekdays', 'label_th', 'label_en', 'seats'],
  SAMPLE_TOURS.flatMap((t) => t.departures.map((d, j) => [uid('tour_departure', `${t.id}:${j}`), tourId(t), shopId(t.shopId), d.start, d.end,
    raw(`'{${d.days.join(',')}}'::smallint[]`), tourText(d.label.th), tourText(d.label.en), d.seats])));
/* packages: a bike + a trip of the same shop (0026), each through the team */
insert('tour.packages', ['id', 'shop_id', 'trip_id', 'bike_model_id', 'slug', 'min_days', 'discount_type', 'discount_value', 'status', 'verified_by', 'verified_at', 'created_by', 'created_at'],
  SAMPLE_PACKAGES.map((p, i) => [uid('package', p.id), shopId(p.shopId), tourId({ id: p.trip }), uid('model', p.model), p.id, p.minDays, p.off.type,
    p.off.type === 'baht' ? satang(p.off.value) : p.off.value, 'published', STAFF, raw(`now() - interval '${5 + i} days'`), DEMO, raw(`now() - interval '${6 + i} days'`)]));

insert('msg.threads', ['id', 'shop_id', 'customer_id', 'booking_id', 'last_message_at', 'guest_unread_count', 'shop_unread_count', 'status'], threads);
insert('msg.messages', ['shop_id', 'thread_id', 'sender_type', 'sender_user_id', 'body', 'created_at'], messages);

/* ---------- bikes free per day: 60 days back to 180 ahead ---------- */
const sold = demoBookings.filter((b) => ['confirmed', 'riding'].includes(b.status))
  .flatMap((b) => cat.daysOf(b.from, b.to, b.pick, b.drop).flatMap((d) => b.lines.map((l) => [lineId(b.shopId, l.model), dayOf(d), l.qty])));
out.push(`-- shop.inventory_days: ทุกรุ่นของทุกร้าน ตั้งแต่ 60 วันก่อนถึง 365 วันข้างหน้า (เท่ากับที่ร้านได้เมื่อเพิ่มรุ่นรถ: POST /partner/fleet)
-- units_blocked = รถที่ออกจากหน้าร้านหรือ PMS: ระดับความยุ่งต่อสัปดาห์ 0–75% (+8% ศุกร์–อาทิตย์) แบบเดียวกับ outOn() ในเดโม
-- แต่คำนวณด้วย hashtext() ของ Postgres ตัวเลขรายวันจึงไม่ตรงกับเดโมทุกวัน
INSERT INTO shop.inventory_days (shop_id, fleet_line_id, day, units_total, units_blocked)
SELECT f.shop_id, f.id, d::date, f.units,
       least(f.units, floor((((hashtext(f.id::text || ':' || floor(extract(epoch FROM d) / 604800)::text) & 2147483647) % 1000) / 1000.0 * 0.75
             + CASE WHEN extract(isodow FROM d) IN (5, 6, 7) THEN 0.08 ELSE 0 END) * f.units)::int)
FROM shop.fleet_lines f
CROSS JOIN generate_series(current_date - 60, current_date + 365, interval '1 day') AS d;
`);
if (sold.length) out.push(`-- รถที่การจองตัวอย่างที่ยังไม่จบใช้อยู่
UPDATE shop.inventory_days d SET units_sold = d.units_sold + x.qty
FROM (VALUES\n${sold.map((r) => `  (${r.map(lit).join(', ')})`).join(',\n')}\n) AS x(fleet_line_id, day, qty)
WHERE d.fleet_line_id = x.fleet_line_id::uuid AND d.day = x.day;
UPDATE shop.inventory_days SET units_blocked = units_total - units_sold WHERE units_blocked > units_total - units_sold;
`);

const head = `-- สร้างจาก scripts/seed/build-seed.mjs (ข้อมูลตัวอย่างของเดโม: src/data/*, ค่าเริ่มต้นใน src/store.js) อย่าแก้ไฟล์นี้ตรงๆ
-- โหลดหลัง db/migrations ทั้งหมด ลงฐานข้อมูลว่าง ด้วย role เจ้าของตารางหรือ superuser (ข้าม Row Level Security)
--   psql "$DATABASE_OWNER_URL" -v ON_ERROR_STOP=1 -f db/seed/demo.sql
-- id ทุกแถวคำนวณจากชื่อ (ไม่สุ่ม) ไฟล์จึงเหมือนเดิมทุกครั้งที่สร้างจากข้อมูลชุดเดิม · วันที่ทั้งหมดอิง current_date จึงไม่ล้าสมัย
-- เงินเป็นสตางค์ · เบอร์โทรร้านและผู้รีวิวเป็นเบอร์สมมติ · pin_hash เป็น sha256 ของ PIN เพื่อเดโมเท่านั้น ระบบจริงต้องใช้ hash แบบช้าที่มี salt
-- shops.review_score / review_count เป็นตัวเลขของเดโม: รีวิวตัวอย่าง 8 รายการต่อร้านเป็นส่วนหนึ่ง ที่เหลือเก็บใน review_base_* (trigger ใน 0008 รวมให้)

BEGIN;
SET LOCAL TIME ZONE 'Asia/Bangkok';
`;
mkdirSync('db/seed', { recursive: true });
/* ---------- shop rules and ready answers (0064): the migration fills them for the shops already there when it runs, and the
   seed loads after every migration, so the demo's shops get the same here: full tank, 18 / 21, cash and transfer
   (+ card, + English from the shop's services), and the starting ready answers ---------- */
out.push(`-- shop.shop_rules และ msg.quick_replies: ชุดเริ่มต้นของทุกร้าน แบบเดียวกับที่ 0064_shop_rules.sql ใส่ให้ร้านที่มีอยู่ตอนรัน
INSERT INTO shop.shop_rules (shop_id, pay_methods, languages, created_by)
SELECT s.id,
       CASE WHEN EXISTS (SELECT 1 FROM shop.shop_facilities sf JOIN catalog.facilities f ON f.id = sf.facility_id
                         WHERE sf.shop_id = s.id AND sf.archived_at IS NULL AND f.code = 'card')
            THEN '{cash,transfer,card}'::text[] ELSE '{cash,transfer}'::text[] END,
       CASE WHEN EXISTS (SELECT 1 FROM shop.shop_facilities sf JOIN catalog.facilities f ON f.id = sf.facility_id
                         WHERE sf.shop_id = s.id AND sf.archived_at IS NULL AND f.code = 'english')
            THEN '{th,en}'::text[] ELSE '{th}'::text[] END,
       NULL
FROM shop.shops s
ON CONFLICT DO NOTHING;
DO $$ BEGIN PERFORM shop.seed_quick_replies(id) FROM shop.shops; END $$;
`);

writeFileSync('db/seed/demo.sql', head + '\n' + out.join('\n') + '\nCOMMIT;\n');
/* the base data alone, for a real database (deploy/README.md): no sample people, shops, bookings or sponsors */
const refHead = `-- สร้างจาก scripts/seed/build-seed.mjs: ข้อมูลตั้งต้นที่ระบบจริงต้องมี (จุดหมาย ย่าน สถานที่ ประเภทและรุ่นรถ บริการของร้าน รูปและเครดิต)
-- ส่วนแรกของ db/seed/demo.sql ชุดเดียวกัน แต่ไม่มีผู้ใช้ ร้าน การจอง หรือผู้สนับสนุนตัวอย่าง · โหลดครั้งเดียวหลัง migration ทั้งหมด
--   psql "$DATABASE_OWNER_URL" -v ON_ERROR_STOP=1 -f db/seed/reference.sql   (deploy/migrate.sh ทำให้เมื่อฐานข้อมูลยังไม่มีจุดหมาย)

BEGIN;
SET LOCAL TIME ZONE 'Asia/Bangkok';
`;
writeFileSync('db/seed/reference.sql', refHead + '\n' + out.slice(0, REF_END).join('\n') + '\nCOMMIT;\n');
console.log(`wrote db/seed/demo.sql: ${bookings.length} bookings (${demoBookings.length} from the demo, ${reviewRows.length} behind reviews), ${cat.SHOPS.length} shops, ${mediaRows.length} photos, ${threads.length} chats`);
