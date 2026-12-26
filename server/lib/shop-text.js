/* Contacts (phone, LINE, email, links) kept off everything a traveller sees before booking (KickRent spec 3.5, 3.6).
   What people type is read by contact-mask.js; here is where that applies:
     mountShopText(app)   a shop cannot save public text with a contact in it (SAVES), and what the public pages, and the
                          shop's lists of reviews and questions, are sent has the old ones hidden (SHOWS). Nothing stored changes
     publicText(rows)     the same hiding for the pages search engines read (server/seo.js)
     hideContacts(text)   one text, such as a review in the shop's bell
     shownName(shop, en)  a shop's name as a traveller reads it. The same everywhere, before and after paying: a phone has a place of its
                          own on a paid booking. What goes in the traveller's bell is written with it
     shopNames(value)     the same for every shop's name in an answer or an email: mountShopText does it to everything the API tells a
                          traveller, a new route too, and messages.js to every email that is not a shop's own
     scanShops(tx)        the shops whose stored text still has one, by field (server/admin/shop-text.js)
   The team sees everything as typed, and a shop its own words where it edits them.
   A new public field goes in three places here: SAVES, KEYS and SCAN (server/test/shop-text.test.js fills every field). */
import { checkShopText, findContacts, maskContacts } from './contact-mask.js';
import { fail } from './errors.js';

/* ---------- hiding ---------- */
/* in the language of the text around it, so an answer kept in a cache suits whoever reads it */
const WORD = { th: '[ซ่อนช่องทางติดต่อ]', en: '[contact hidden]' };
const kept = { shop: new Map(), guest: new Map() };   // the same names and notes go out with every search: read once
const KEEP = 20_000;

/** text with its contacts hidden. sender: who typed it, 'shop' (also takes @name) or 'guest' */
export function hideContacts(text, sender = 'shop') {
  if (typeof text !== 'string' || text.length < 5) return text;
  const seen = kept[sender].get(text);
  if (seen !== undefined) return seen;
  const word = /[\u0e01-\u0e5b]/.test(text) ? WORD.th : WORD.en;
  const out = maskContacts(text, { mode: 'before', words: { contact: word }, sender }).text;
  if (kept[sender].size >= KEEP) kept[sender].clear();
  if (text.length <= 2000) kept[sender].set(text, out);
  return out;
}

/* the keys, in the API's answers, of text a person typed. th and en: a trip's { th, en } */
const KEYS = new Set(['nameTh', 'nameEn', 'areaName', 'address', 'descriptionTh', 'descriptionEn', 'caption', 'note', 'noteTh', 'noteEn', 'reason', 'closeReason',
  'th', 'en', 'labelTh', 'labelEn', 'body', 'shopReply', 'reviewer', 'answer', 'shopName', 'shopNameTh', 'shopNameEn']);
const NONE = new Set();

/** a copy of an answer with contacts hidden in the text under `keys`; under `guest` keys a traveller typed it. What has none is not copied */
export function publicText(value, { keys = KEYS, guest = NONE } = {}) {
  const walk = (v, key) => {
    if (typeof v === 'string') return guest.has(key) ? hideContacts(v, 'guest') : keys.has(key) ? hideContacts(v) : v;
    if (!v || typeof v !== 'object' || v instanceof Date) return v;
    let out = v;
    for (const k of Object.keys(v)) {
      const was = v[k], now = walk(was, Array.isArray(v) ? key : k);
      if (now !== was) { if (out === v) out = Array.isArray(v) ? [...v] : { ...v }; out[k] = now; }
    }
    return out;
  };
  return walk(value, '');
}

/* ---------- a shop's name, wherever a traveller reads it ---------- */
/** shop: a row with shopName or shopNameTh or nameTh, and its English one · en: in English when it has one */
export const shownName = (shop, en = false) => hideContacts((en && (shop.shopNameEn || shop.nameEn)) || shop.shopName || shop.shopNameTh || shop.nameTh);

const NAMES = new Set(['shopName', 'shopNameTh', 'shopNameEn', 'areaName']), IN_SHOP = new Set(['name', 'nameTh', 'nameEn', 'area', 'th', 'en']);
const SHOPS = new Set(['shop', 'shops', 'savedShops']);
/* what the person typed about a shop of their own, as they typed it */
const OWN = new Set(['shopApplications']);
/** a copy with contacts hidden in every shop's name and area: under shopName…, or the name of a `shop`. mail: a `shop` that is a text is its name
    (in the API it is the shop's address on the site). What has none is not copied */
export function shopNames(value, { mail = false } = {}) {
  const walk = (v, key, inShop) => {
    if (typeof v === 'string') return NAMES.has(key) || (inShop && IN_SHOP.has(key)) || (mail && key === 'shop') ? hideContacts(v) : v;
    if (!v || typeof v !== 'object' || v instanceof Date || OWN.has(key)) return v;
    let out = v;
    for (const k of Object.keys(v)) {
      const now = Array.isArray(v) ? walk(v[k], key, inShop) : walk(v[k], k, SHOPS.has(k) || SHOPS.has(key) || (inShop && key === 'name'));
      if (now !== v[k]) { if (out === v) out = Array.isArray(v) ? [...v] : { ...v }; out[k] = now; }
    }
    return out;
  };
  return walk(value, '', false);
}
/** what else the shop typed that an email of a booking or a trip has, hidden while the two may not reach each other (lib/contact.js contactShown): the
    email then has neither the shop's phone nor its other contacts */
export function mailText(p) {
  if (!p.shop || typeof p.shop !== 'object' || p.shop.phone || p.shop.contact) return p;
  const text = (v) => (typeof v === 'string' ? hideContacts(v) : v), out = { ...p, shop: { ...p.shop, ...(p.shop.address && { address: text(p.shop.address) }) } };
  for (const k of ['title', 'label', 'meeting', ...(p.cancelledBy === 'shop' ? ['cancelReason'] : [])]) if (out[k]) out[k] = text(out[k]);
  if (Array.isArray(p.addons)) out.addons = p.addons.map((a) => ({ ...a, name: text(a.name) }));
  if (Array.isArray(p.trips)) out.trips = p.trips.map(text);
  return out;
}
/* the API's answers to a shop about itself, and to someone about the shop they sign up: as typed */
const TO_SHOP = /^\/api\/(partner|admin|auth|shop-applications|me\/shop-applications)(\/|$)|^\/api\/me$/;

/** a row of the traveller's bell as they read it. New rows are written this way already; this is for the older ones.
    A trip's row may say where to meet, with a number to call, and a tax invoice's its number, which may look like a link
    ("SHOP/001"): their text stays */
const PAPER = /^(No\.|เลขที่) .+ · (Open it from your booking|เปิดได้ในหน้าการจอง)$/;
export const bellRow = (x) => ({ ...x, title: hideContacts(x.title), body: x.link?.startsWith('#/tours/') || PAPER.test(x.body ?? '') ? x.body : hideContacts(x.body) });

/* which answers: a path → { keys, guest }. The first that fits */
const BY_GUEST = new Set(['body', 'reviewer']);
const SHOWS = [
  [/^\/api\/shops(\/[^/]+(\/(reviews|questions))?)?$/, { guest: BY_GUEST }],
  [/^\/api\/(search|tours|packages|me\/saved)$|^\/api\/(tours|guides)\/|^\/api\/bookings\/[^/]+\/alternatives$/, {}],
  [/^\/api\/me\/questions$/, { keys: new Set(['answer']) }],
  /* a shop reads its own replies as typed, not the traveller's number beside them */
  [/^\/api\/partner\/(reviews|questions)(\/|$)/, { keys: NONE, guest: BY_GUEST }],
];

/* ---------- before a shop saves ---------- */
const names = (b) => [['name_th', b.nameTh], ['name_en', b.nameEn], ['area', b.areaName], ['address', b.address]];
const about = (b) => [['description_th', b.descriptionTh], ['description_en', b.descriptionEn]];
const addon = (b) => [['addon_name', b.nameTh], ['addon_name', b.nameEn], ['addon_note', b.noteTh], ['addon_note', b.noteEn]];
const each = (list, fn) => (Array.isArray(list) ? list.flatMap((x) => fn(x || {})) : []);
const trip = (b) => [['trip_title', b.titleTh], ['trip_title', b.titleEn], ['trip_summary', b.summaryTh], ['trip_summary', b.summaryEn],
  ...each(b.itinerary, (x) => [['trip_itinerary', x.th], ['trip_itinerary', x.en]]), ['trip_includes', b.includesTh], ['trip_includes', b.includesEn],
  ['trip_excludes', b.excludesTh], ['trip_excludes', b.excludesEn], ['trip_meeting', b.meetingTh], ['trip_meeting', b.meetingEn],
  ['trip_pickup', b.pickupNoteTh], ['trip_pickup', b.pickupNoteEn], ...each(b.departures, (x) => [['trip_label', x.labelTh], ['trip_label', x.labelEn]])];
const ID = '[^/]+';
/* the shop's own phone and email have fields of their own and are not here; nor are its ready answers in the chat, hidden when sent */
const SAVES = [
  ['POST', '/api/shop-applications', (b) => [['name_th', b.shopName]]],
  ['PUT', '/api/partner/profile', (b) => [...names(b), ...about(b)]],
  ['PUT', '/api/partner/details', about],
  ['POST', '/api/partner/details/change', names],
  ['PATCH', `/api/partner/photos/${ID}`, (b) => [['photo_caption', b.caption]]],
  ['PUT', '/api/partner/services', (b) => each(b.items, (x) => [['service_note', x.note]])],
  ['POST', '/api/partner/addons', addon], ['PUT', `/api/partner/addons/${ID}`, addon],
  ['POST', '/api/partner/closures', (b) => [['closure_reason', b.reason]]],
  ['POST', '/api/partner/tours', trip], ['PUT', `/api/partner/tours/${ID}`, trip],
  ['POST', `/api/partner/tour-departures/${ID}/close`, (b) => [['trip_close', b.reason]]],
  ['POST', '/api/partner/packages', (b) => [['package_title', b.titleTh], ['package_title', b.titleEn]]],
  ['PUT', `/api/partner/packages/${ID}`, (b) => [['package_title', b.titleTh], ['package_title', b.titleEn]]],
  ['POST', '/api/partner/guides/tips', (b) => [['area_tip', b.body]]],
  ['PUT', `/api/partner/reviews/${ID}/reply`, (b) => [['review_reply', b.body]]],
  ['PUT', `/api/partner/questions/${ID}/answer`, (b) => (b.hide ? [] : [['question_answer', b.body]])],
].map(([method, path, fields]) => ({ method, path: new RegExp(`^${path}$`), fields }));

/** the first field of a request with a contact in it: { field, kinds, found } or null */
export function contactIn(method, path, body) {
  const rule = body && typeof body === 'object' && SAVES.find((x) => x.method === method && x.path.test(path));
  if (!rule) return null;
  for (const [field, text] of rule.fields(body)) { const bad = contactOf(field, text); if (bad) return bad; }
  return null;
}
/* a shop's own name may read as a site or an account only for its dot or @ ("MOTO.RENT", "Rental @Phuket"): its owner is told a
   space will do. Not for an address typed whole, an email or a phone, where a space is no help */
const spaceWillDo = (field, { kind, text }) => ['name_th', 'name_en'].includes(field) && ['link', 'account'].includes(kind) && /[.@]/.test(text) && !/[/:]|^www\d?\./i.test(text);
function contactOf(field, text) {
  const { ok, kinds, found } = checkShopText(text);
  return ok ? null : { field, kinds, found: found[0].text.slice(0, 80), ...(spaceWillDo(field, found[0]) && { useSpace: true }) };
}
/** the same refusal for a route that reads a form with a file (a photo and its caption): the check before the routes reads JSON only */
export const refuseContact = (field, text) => { const bad = contactOf(field, text); if (bad) fail(422, 'contact_in_text', bad); };

/** after the session is known (server/app.js) and before every route */
export function mountShopText(app) {
  app.use('/api/*', async (c, next) => {
    const { method } = c.req, path = c.req.path;
    if (method !== 'GET' && c.get('userId') && SAVES.some((x) => x.method === method && x.path.test(path))) {
      /* the route reads the same body again from what the request kept */
      const bad = contactIn(method, path, await c.req.json().catch(() => null));
      if (bad) return c.json({ error: 'contact_in_text', ...bad }, 422);
    }
    const rule = SHOWS.find(([re]) => re.test(path))?.[1], names = !TO_SHOP.test(path);
    /* every c.json of these routes goes through here, so a route cannot forget (json is a getter in Hono: defined over it) */
    if (rule || names) {
      const { json } = c, shown = (body) => { const b = names ? shopNames(body) : body; return rule ? publicText(b, rule) : b; };
      Object.defineProperty(c, 'json', { configurable: true, value: (body, ...rest) => json.call(c, shown(body), ...rest) });
    }
    return next();
  });
}

/* ---------- what is stored already ---------- */
/* every shop still on the site or on its way there, and each public text it typed */
const SCAN = (tx) => tx`
  with s as (select id from shop.shops where archived_at is null and status <> 'closed')
  select x.shop_id, x.field, x.text from (
    select id as shop_id, f.field, f.text from shop.shops, lateral (values ('name_th', name_th), ('name_en', name_en), ('area', area_name), ('address', address),
      ('description_th', description_th), ('description_en', description_en)) f(field, text)
    union all select shop_id, 'photo_caption', caption from shop.shop_photos where archived_at is null
    union all select shop_id, 'service_note', note from shop.shop_facilities where archived_at is null
    union all select shop_id, f.field, f.text from shop.addons, lateral (values ('addon_name', name_th), ('addon_name', name_en), ('addon_note', note_th), ('addon_note', note_en)) f(field, text)
      where archived_at is null and is_active
    union all select shop_id, 'closure_reason', reason from shop.closures where archived_at is null and ends_on >= (now() at time zone 'Asia/Bangkok')::date
    union all select shop_id, f.field, f.text from tour.trips, lateral (values ('trip_title', title_th), ('trip_title', title_en), ('trip_summary', summary_th), ('trip_summary', summary_en),
      ('trip_includes', includes_th), ('trip_includes', includes_en), ('trip_excludes', excludes_th), ('trip_excludes', excludes_en),
      ('trip_meeting', meeting_point_th), ('trip_meeting', meeting_point_en), ('trip_pickup', pickup_note_th), ('trip_pickup', pickup_note_en)) f(field, text)
      where archived_at is null and status <> 'withdrawn'
    union all select t.shop_id, 'trip_itinerary', i.x->>k from tour.trips t, jsonb_array_elements(case when jsonb_typeof(t.itinerary) = 'array' then t.itinerary else '[]' end) i(x), unnest(array['th', 'en']) k
      where t.archived_at is null and t.status <> 'withdrawn'
    union all select t.shop_id, 'trip_label', l from tour.departures d join tour.trips t on t.id = d.trip_id, lateral (values (d.label_th), (d.label_en)) v(l)
      where d.archived_at is null and t.archived_at is null and t.status <> 'withdrawn'
    union all select shop_id, 'package_title', l from tour.packages, lateral (values (title_th), (title_en)) v(l) where archived_at is null and status <> 'withdrawn'
    union all select shop_id, 'area_tip', body from content.area_tips where archived_at is null and status in ('pending', 'published')
    union all select shop_id, 'review_reply', shop_reply from booking.reviews where archived_at is null and status = 'published'
    union all select shop_id, 'question_answer', answer from shop.questions where archived_at is null and status = 'answered'
  ) x join s on s.id = x.shop_id where length(x.text) >= 5`;

/** shops whose stored text has a contact: Map shopId → [{ field, count, kinds }]. Never the contact itself. shopId: that one only */
export async function scanShops(tx, shopId = null) {
  const out = new Map();
  for (const { shopId: id, field, text } of await SCAN(tx)) {
    if (shopId && id !== shopId) continue;
    const found = findContacts(text, { sender: 'shop' });
    if (!found.length) continue;
    if (!out.has(id)) out.set(id, []);
    let f = out.get(id).find((x) => x.field === field);
    if (!f) out.get(id).push(f = { field, count: 0, kinds: [] });
    f.count += 1;
    f.kinds = [...new Set([...f.kinds, ...found.map((x) => x.kind)])];
  }
  return out;
}
