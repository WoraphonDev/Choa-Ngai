/* The back office's master data: the platform's settings (sys.settings, 0016_settings.sql) and the catalog every shop
   picks from (cities, bike types, bike models, shop facilities). Everyone on the team reads them; only admins change
   them, with a reason, and each change goes into sys.audit_log in the same transaction as the other back office edits.
   Mounted by server/admin/app.js, which passes its helpers (one transaction as the team member, the audit row, admin only). */
import { randomUUID } from 'node:crypto';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { cleanPhoto } from '../lib/images.js';
import { mediaUrl } from '../lib/storage.js';
import { body, parse, personName, plainName, uuid } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { forgetSettings } from '../lib/settings.js';
import { twoDecimals } from '../../src/percent.js';
import { forgetChoices } from '../lib/choices.js';
import { holdRule, ruleChanged } from '../lib/shop-badge.js';
import { LISTS } from '../../src/data/choices.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const version = z.number().int().min(1);

/* ---------- settings: the value must fit its type and range ---------- */
/* text settings the code reads in a set shape (0061): '' always passes (not set yet, so the pages show nothing) */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const TEXT_RULES = {
  'company.email': [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'email'], 'company.dpo_email': [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'email'],
  'company.phone': [/^[+\d][\d\s-]{5,19}$/, 'phone'],
  'support.open_time': [HHMM, 'time'], 'support.close_time': [HHMM, 'time'],
  'new_shop.open_time': [HHMM, 'time', true], 'new_shop.close_time': [HHMM, 'time', true],   // true: may not be empty
  'billing.account_no': [/^\d[\d-]{8,18}\d$/, 'account_no'],   // where shops pay their invoices (0103)
  'badge.stage': [/^(launch|later)$/, 'stage', true],   // which set of the badge's criteria (0102)
  'legal.updated_on': [/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'date', true],
};
/* settings that go in pairs: the new value against its partner's (key → [partner, the new one must be ≤ or ≥ it]) */
const PAIRS = {
  'ads.bid_min': ['ads.bid_max', '<='], 'ads.bid_max': ['ads.bid_min', '>='],
  'new_shop.open_time': ['new_shop.close_time', '<'], 'new_shop.close_time': ['new_shop.open_time', '>'],
  'support.open_time': ['support.close_time', '<'], 'support.close_time': ['support.open_time', '>'],
};
const inPair = (key, v, other) => {
  const [, op] = PAIRS[key];
  if (v === '' || other === '' || other == null) return true;
  return op === '<=' ? v <= other : op === '>=' ? v >= other : op === '<' ? v < other : v > other;
};
const valueOf = (s, v) => {
  if (s.valueType === 'boolean') return typeof v === 'boolean' ? v : fail(422, 'invalid', { issues: [{ path: 'value', message: 'boolean' }] });
  if (s.valueType === 'text') {
    if (typeof v !== 'string' || v.length > 500) fail(422, 'invalid', { issues: [{ path: 'value', message: 'text' }] });
    const x = v.trim(), rule = TEXT_RULES[s.key];
    if (rule && (x !== '' || rule[2]) && !rule[0].test(x)) fail(422, 'invalid', { issues: [{ path: 'value', message: rule[1] }] });
    return x;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(422, 'invalid', { issues: [{ path: 'value', message: 'number' }] });
  if (['integer', 'money'].includes(s.valueType) && !Number.isInteger(v)) fail(422, 'invalid', { issues: [{ path: 'value', message: 'integer' }] });
  if (s.valueType === 'percent' && !twoDecimals(v * 100)) fail(422, 'invalid', { issues: [{ path: 'value', message: 'two_decimals' }] });   // 0.011 is 1.1%: what the columns that keep a rate hold
  if ((s.minValue != null && v < s.minValue) || (s.maxValue != null && v > s.maxValue)) fail(422, 'out_of_range', { min: s.minValue, max: s.maxValue });
  return v;
};

/* the money settings (0123): raising the day's cap, the days a payment can be given back or the minutes a late one is taken counts a day later. The
   database decides (sys.money_setting) and writes to every admin; here a row is read as it counts now, and with what waits: { value, at, by } */
const inForce = (tx) => tx`case when s.next_at <= clock_timestamp() then s.next_value else s.value end`;
const waiting = (tx) => tx`case when s.next_at > clock_timestamp() then jsonb_build_object('value', s.next_value, 'at', s.next_at, 'by', (select display_name from core.users where id = s.next_by)) end`;
const later = (after) => (after.next ? { value: after.next.value, from: after.next.at } : null);
const SWITCHES = ['money.collect_on', 'money.send_on'];

/* ---------- the catalog: what each kind has, which fields may change, and what uses a row ---------- */
const opt = (max) => z.string().trim().max(max).optional().nullable().transform((x) => x || null);
/* a name every visitor reads: no < >, invisible and right-to-left marks taken out, as for the names a shop types
   (lib/http.js plainName, FIX-03). The pages escape names too; this keeps markup from being stored in the first place */
const name = (max) => plainName(1, max);
const optName = (max) => personName(max).optional().nullable().transform((x) => x || null);
const sort = z.number().int().min(0).max(9999).default(0);
const KINDS = {
  cities: {
    table: (tx) => tx`catalog.cities`,
    fields: {
      code: z.string().regex(/^[a-z]{2,10}$/, 'code'), slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug').max(60),
      nameTh: name(100), nameEn: name(100), nameZh: optName(100), centreNameTh: name(100), centreNameEn: name(100),
      lat: z.number().min(5).max(21), lng: z.number().min(97).max(106),   // Thailand
      isIsland: z.boolean().default(false), sortOrder: sort,
    },
    fixed: ['code', 'slug'],   // the code reads the code, and URLs carry the slug (/th/rent/<slug>)
    list: (tx) => tx`select c.id, c.code, c.slug, c.name_th, c.name_en, c.name_zh, c.centre_name_th, c.centre_name_en,
        st_y(c.centre_point::geometry) as lat, st_x(c.centre_point::geometry) as lng, c.is_island, c.sort_order, c.archived_at, c.row_version,
        (select count(*) from shop.shops s where s.city_id = c.id and s.archived_at is null)::int as used,
        (select json_build_object('key', md.storage_key, 'width', md.width, 'height', md.height, 'author', md.author, 'licence', md.licence,
                                  'at', coalesce(cp.updated_at, cp.created_at), 'by', u.display_name)
           from catalog.city_photos cp join content.media md on md.id = cp.media_id left join core.users u on u.id = coalesce(cp.updated_by, cp.created_by)
           where cp.city_id = c.id and cp.archived_at is null and md.archived_at is null order by cp.sort_order, cp.created_at desc limit 1) as photo,
        exists (select 1 from catalog.city_photos cp join content.media md on md.id = cp.media_id
           where cp.city_id = c.id and cp.archived_at is not null and cp.sort_order = 0 and md.storage_key like 'photos/%' and md.archived_at is null) as has_start_photo
      from catalog.cities c order by c.archived_at is not null, c.sort_order, c.name_th`,
    used: (tx, id) => tx`select count(*)::int as n from shop.shops where city_id = ${id} and archived_at is null`,
    /* the cover photo as the page shows it (0076): where it loads from, whether the team uploaded it (own), and whether
       the photo the site started with is still there to go back to (canReset) */
    out: (rows, storage) => rows.map(({ photo: p, hasStartPhoto, ...x }) => {
      const own = !!p && p.key.startsWith('uploads/');
      return { ...x, photo: p ? { url: mediaUrl(storage, p.key), own, width: p.width, height: p.height, credit: [p.author, p.licence].filter(Boolean).join(' · ') || null,
        at: own ? p.at : null, by: own ? p.by : null, canReset: own && hasStartPhoto } : null };
    }),
  },
  'bike-types': {
    table: (tx) => tx`catalog.bike_types`,
    fields: { code: z.string().regex(/^[a-z][a-z0-9_]{1,19}$/, 'code'), nameTh: name(60), nameEn: name(60), icon: opt(30), sortOrder: sort },
    fixed: ['code'],
    list: (tx) => tx`select t.id, t.code, t.name_th, t.name_en, t.icon, t.sort_order, t.archived_at, t.row_version,
        (select count(*) from catalog.bike_models m where m.bike_type_id = t.id and m.archived_at is null)::int as used
      from catalog.bike_types t order by t.archived_at is not null, t.sort_order, t.name_th`,
    used: (tx, id) => tx`select count(*)::int as n from catalog.bike_models where bike_type_id = ${id} and archived_at is null`,
  },
  'bike-models': {
    table: (tx) => tx`catalog.bike_models`,
    fields: {
      code: z.string().regex(/^[a-z0-9][a-z0-9_]{1,29}$/, 'code'), name: name(100), bikeTypeId: uuid,
      engineCc: z.number().int().min(50).max(3000), powerKw: z.number().min(0.1).max(300).multipleOf(0.01).optional().nullable(), gear: z.enum(['auto', 'semi', 'manual']),
      tankLitres: z.number().min(0).max(99.9).optional().nullable(), seats: z.number().int().min(1).max(3).default(2),
      descriptionTh: opt(500), descriptionEn: opt(500),
    },
    fixed: ['code'],
    list: (tx) => tx`select m.id, m.code, m.name, m.bike_type_id, t.name_th as type_name, m.engine_cc, m.power_kw, m.gear, m.tank_litres, m.seats,
        m.needs_big_bike_licence, m.description_th, m.description_en, m.archived_at, m.row_version,
        (select count(*) from shop.fleet_lines f where f.bike_model_id = m.id and f.archived_at is null)::int as used,
        (select coalesce(json_agg(json_build_object('id', bp.id, 'key', md.storage_key, 'width', md.width, 'height', md.height, 'author', md.author, 'licence', md.licence,
                                  'at', coalesce(bp.updated_at, bp.created_at), 'by', u.display_name) order by bp.sort_order, bp.created_at), '[]'::json)
           from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id left join core.users u on u.id = coalesce(bp.updated_by, bp.created_by)
           where bp.bike_model_id = m.id and bp.archived_at is null and md.archived_at is null) as photos,
        exists (select 1 from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
           where bp.bike_model_id = m.id and bp.archived_at is not null and md.storage_key like 'photos/%' and md.archived_at is null) as has_start_photos
      from catalog.bike_models m join catalog.bike_types t on t.id = m.bike_type_id
      order by m.archived_at is not null, t.sort_order, m.engine_cc, m.name`,
    used: (tx, id) => tx`select count(*)::int as n from shop.fleet_lines where bike_model_id = ${id} and archived_at is null`,
    /* the model's photos in their order (0077): each with where it loads from and whether the team uploaded it (own);
       canResetPhotos: a photo the site started with was taken off and can come back */
    out: (rows, storage) => rows.map(({ photos, hasStartPhotos, ...x }) => ({ ...x, maxPhotos: MODEL_PHOTOS, canResetPhotos: hasStartPhotos,
      photos: (photos || []).map((p) => { const own = p.key.startsWith('uploads/');
        return { id: p.id, url: mediaUrl(storage, p.key), own, width: p.width, height: p.height, credit: [p.author, p.licence].filter(Boolean).join(' · ') || null,
          at: own ? p.at : null, by: own ? p.by : null }; }) })),
  },
  facilities: {
    table: (tx) => tx`catalog.facilities`,
    fields: { code: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'code'), nameTh: name(100), nameEn: name(100), icon: opt(30), isPopularFilter: z.boolean().default(false) },
    fixed: ['code'],
    list: (tx) => tx`select f.id, f.code, f.name_th, f.name_en, f.icon, f.is_popular_filter, f.archived_at, f.row_version,
        (select count(*) from shop.shop_facilities sf where sf.facility_id = f.id and sf.archived_at is null)::int as used
      from catalog.facilities f order by f.archived_at is not null, f.is_popular_filter desc, f.name_th`,
    used: (tx, id) => tx`select count(*)::int as n from shop.shop_facilities where facility_id = ${id} and archived_at is null`,
  },
};
const kindOf = (c) => KINDS[c.req.param('kind')] || fail(404, 'not_found');

/* ---------- a destination's cover photo (0076, แบบ B in output/design/city-photos) ---------- */
/* The cover is the live row of catalog.city_photos at sort_order 0: the home page's "จุดหมายยอดนิยม" cards and the city
   pages read it (routes/public.js /cities, seo.js). A landscape photo of at least 1200 × 800 px and at most 5 MB, made a
   JPEG of at most 1600 px with nothing of the original file kept (lib/images.js). */
const COVER_MAX = 5 * 1024 * 1024;
const cleanCover = async (bytes) => {
  const img = await cleanPhoto(bytes, { max: 1600, min: 800 });
  if (img.width <= img.height) throw Object.assign(new Error('not_landscape'), { code: 'not_landscape' });
  if (img.width < 1200) throw Object.assign(new Error('image_too_small'), { code: 'image_too_small' });
  return img;
};
const coversOf = (tx, cityId) => tx`select cp.id, cp.media_id, md.storage_key as key from catalog.city_photos cp join content.media md on md.id = cp.media_id
  where cp.city_id = ${cityId} and cp.archived_at is null and cp.sort_order = 0 order by cp.created_at`;
/* take a photo off (table: catalog.city_photos or catalog.bike_model_photos): its row is archived, and its file goes
   too once no shop, model or destination shows it (content.media is shared, as in shop.remove_photo 0015).
   → the storage key to delete, or null */
const dropPhoto = async (tx, table, photo) => {
  await tx`update ${table} set archived_at = now() where id = ${photo.id}`;
  const [m] = await tx`update content.media md set archived_at = now() where md.id = ${photo.mediaId} and md.archived_at is null and md.storage_key like 'uploads/%'
    and not exists (select 1 from catalog.city_photos x where x.media_id = md.id and x.archived_at is null)
    and not exists (select 1 from catalog.bike_model_photos x where x.media_id = md.id and x.archived_at is null)
    and not exists (select 1 from shop.shop_photos x where x.media_id = md.id and x.archived_at is null)
    returning md.storage_key`;
  return m?.storageKey || null;
};
const dropCover = (tx, cover) => dropPhoto(tx, tx`catalog.city_photos`, cover);
const cityRow = async (tx, id, storage) => KINDS.cities.out((await KINDS.cities.list(tx)).filter((x) => x.id === id), storage)[0];

/* ---------- a bike model's photos (0077, output/design/model-photos) ---------- */
/* The live rows of catalog.bike_model_photos in their order, at most MODEL_PHOTOS of them: the site's search results,
   shop pages and bookings read them from /api/models (routes/public.js; a shop page shows every one). A photo is
   landscape or square, at least 960 × 720 px and at most 5 MB (the site cuts it 1:1 and 4:3), cleaned as a cover is. */
const MODEL_PHOTOS = 4;
const cleanModelPhoto = async (bytes) => {
  const img = await cleanPhoto(bytes, { max: 1600, min: 720 });
  if (img.width < img.height) throw Object.assign(new Error('portrait'), { code: 'portrait' });
  if (img.width < 960) throw Object.assign(new Error('image_too_small'), { code: 'image_too_small' });
  return img;
};
const modelPhotosOf = (tx, modelId) => tx`select bp.id, bp.media_id, bp.sort_order, md.storage_key as key from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
  where bp.bike_model_id = ${modelId} and bp.archived_at is null and md.archived_at is null order by bp.sort_order, bp.created_at`;
const dropModelPhoto = (tx, photo) => dropPhoto(tx, tx`catalog.bike_model_photos`, photo);
const modelRow = async (tx, id, storage) => KINDS['bike-models'].out((await KINDS['bike-models'].list(tx)).filter((x) => x.id === id), storage)[0];
const AUDIT_TABLE = { cities: 'catalog.cities', 'bike-types': 'catalog.bike_types', 'bike-models': 'catalog.bike_models', facilities: 'catalog.facilities' };

/* the row's columns from the input: lat/lng become the city's point */
const columns = (row) => {
  const { lat, lng, ...rest } = row;
  return lat != null && lng != null ? { ...rest, centrePoint: `POINT(${lng} ${lat})` } : rest;
};

/* ---------- the lists people pick from (catalog.choices, 0062) ---------- */
/* what uses a code: the count next to each row, and why a row in use still may be archived (old records keep its name) */
const USED = {
  cancel_reason: (tx) => tx`select after->>'reasonCode' as code, count(*)::int as n from sys.audit_log where action = 'booking.cancel' and after ? 'reasonCode' group by 1`,
  close_reason: (tx) => tx`select after->>'reasonCode' as code, count(*)::int as n from sys.audit_log where action in ('shop.close', 'shop.closing') and after ? 'reasonCode' group by 1`,
  reject_reason: (tx) => tx`select x as code, count(*)::int as n from shop.applications, unnest(reject_reasons) x group by 1`,
  case_kind: (tx) => tx`select kind as code, count(*)::int as n from booking.complaints group by 1`,
  case_outcome: (tx) => tx`select outcome as code, count(*)::int as n from booking.complaints where outcome is not null group by 1`,
  contact_channel: (tx) => tx`select channel as code, count(*)::int as n from shop.contact_notes group by 1`,
  bank: (tx) => tx`select bank_code as code, count(*)::int as n from shop.payout_accounts where bank_code is not null and archived_at is null group by 1`,
  handover_doc: (tx) => tx`select x as code, count(*)::int as n from booking.booking_handovers, unnest(docs_checked) x group by 1`,
  tour_category: (tx) => tx`select category as code, count(*)::int as n from tour.trips where archived_at is null group by 1`,
  faq_group: (tx) => tx`select group_code as code, count(*)::int as n from content.faqs where archived_at is null group by 1`,
  sponsor_category: (tx) => tx`select category_code as code, count(*)::int as n from ads.sponsors where archived_at is null group by 1`,
};
const FIXED_LISTS = ['case_outcome'];   // what each outcome means for the money is in the code: names change, rows do not
const listOf = (c) => (LISTS.includes(c.req.param('list')) ? c.req.param('list') : fail(404, 'not_found'));
const ChoiceText = {
  nameTh: name(120), nameEn: name(120), nameZh: optName(120), detailTh: optName(300), detailEn: optName(300),
  audiences: z.array(z.enum(['guest', 'shop', 'team'])).min(1).max(3).nullable().optional()
    .transform((a) => (a && a.length < 3 ? [...new Set(a)] : null)),   // all three = everyone
};

/* Changing a setting needs a sign-in in the last 10 minutes, like the other money work (adminRisky, app.js; QA audit M3),
   unless it is one of these, which reach no price, fee, deposit, commission or invoice. A list of the harmless ones, so a
   new setting asks until someone says it need not: a list of the money ones had missed booking.late_day_minutes (how many
   days are paid for), new_shop.deposit and .free_cancel_hours, company.* (who the invoices are from), pms.overbooking_*
   (when a cancellation becomes free) and booking.max_open_* (how many bikes one account can hold) (FIX-11) */
const HARMLESS = /^(admin\.|review\.|seo\.|site\.|support\.|reminder\.|legal\.|shop_closing\.|booking\.(addons_cutoff_hours|contact_days)$|new_shop\.(open_time|close_time|min_bikes)$)/;
export const settingNeedsFresh = (key) => !HARMLESS.test(key);
/* the badge's criteria (0102): after a change, shops with the badge that fail now are warned in the same transaction */
const badgeRule = (key) => /^badge\./.test(key) && !['badge.on', 'badge.new_shop_days'].includes(key);
/* the account shops pay their invoices to (0103): when it changes, every admin hears who did it, when, and the last four digits of
   the number before and after, the one who did it too: whoever got into a team member's account cannot do it unseen */
const BILLING = ['billing.account_no', 'billing.bank_name', 'billing.account_name'];
const last4 = (no) => String(no ?? '').replace(/\D/g, '').slice(-4);
const noNumbers = (x) => String(x ?? '').replace(/\d[\d\s-]{5,}\d/g, (n) => `…${last4(n)}`);   // a number typed in the reason or a name is not sent whole either

export function mountMaster(r, { db, as, audit, adminOnly, storage, tell, adminLink = null }) {
  /** was, now: { key: value } of the settings just changed */
  const tellBilling = async (tx, c, was, now, why) => {
    const keys = BILLING.filter((k) => k in now); if (!keys.length) return;
    const [no] = await tx`select value #>> '{}' as value from sys.settings where key = 'billing.account_no'`, [by] = await tx`select display_name, email from core.users where id = ${c.get('userId')}`;
    const names = keys.filter((k) => k !== 'billing.account_no').map((k) => ({ what: k.slice(8), from: noNumbers(was[k]), to: noNumbers(now[k]) }));
    const said = { by: by?.displayName || 'ทีมงาน', byEmail: by?.email ?? null, at: new Date().toISOString(), oldEnd: last4('billing.account_no' in now ? was['billing.account_no'] : no?.value), newEnd: last4(no?.value), number: 'billing.account_no' in now, names, note: noNumbers(why), adminUrl: adminLink };
    for (const a of await tx`select p.user_id, u.language from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null order by p.user_id`)
      await tell(tx, a.userId, 'email.billing_account_changed', { lang: a.language === 'en' ? 'en' : 'th', ...said });
  };

  r.get('/choices', (c) => as(db, c, async (tx) => {
    const rows = await tx`select k.id, k.list_code, k.code, k.name_th, k.name_en, k.name_zh, k.detail_th, k.detail_en, k.audiences, k.is_system,
        k.sort_order, k.archived_at, k.updated_at, k.row_version, u.display_name as updated_by
      from catalog.choices k left join core.users u on u.id = k.updated_by order by k.list_code, k.archived_at is not null, k.sort_order, k.name_th`;
    const used = Object.fromEntries(await Promise.all(LISTS.map(async (l) => [l, Object.fromEntries((await USED[l](tx)).map((x) => [x.code, x.n]))])));
    return c.json({ lists: Object.fromEntries(LISTS.map((l) => [l, rows.filter((x) => x.listCode === l).map((x) => ({ ...x, used: used[l][x.code] || 0 }))])),
      fixed: FIXED_LISTS });
  }));

  r.post('/choices/:list', async (c) => {
    adminOnly(c);
    const list = listOf(c);
    if (FIXED_LISTS.includes(list)) fail(409, 'fixed_list');
    const input = parse(z.object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'code'), ...ChoiceText, reason }), await body(c));
    const { reason: why, ...row } = input;
    const out = await as(db, c, async (tx) => {
      const [dup] = await tx`select 1 from catalog.choices where list_code = ${list} and code = ${row.code}`;
      if (dup) fail(409, 'code_taken');
      const [{ next }] = await tx`select coalesce(max(sort_order) filter (where code <> 'other'), 0) + 1 as next from catalog.choices where list_code = ${list}`;
      const [made] = await tx`insert into catalog.choices ${tx({ listCode: list, ...row, sortOrder: Math.min(next, 9998) })} returning id, code, row_version`;
      await audit(tx, c, { action: 'choice.create', entityType: 'catalog.choices', entityId: made.id, after: { list, ...row }, why });
      return made;
    });
    forgetChoices();
    return c.json({ row: out }, 201);
  });

  r.put('/choices/:list/order', async (c) => {
    adminOnly(c);
    const list = listOf(c);
    const input = parse(z.object({ ids: z.array(uuid).min(1).max(200) }), await body(c));
    await as(db, c, async (tx) => {
      const have = await tx`select id from catalog.choices where list_code = ${list} and archived_at is null and code <> 'other'`;
      if (have.length !== input.ids.length || have.some((h) => !input.ids.includes(h.id))) fail(409, 'changed');
      for (const [i, id] of input.ids.entries()) await tx`update catalog.choices set sort_order = ${i + 1} where id = ${id} and sort_order <> ${i + 1}`;
      await audit(tx, c, { action: 'choice.order', entityType: 'catalog.choices', entityId: list, after: { ids: input.ids }, why: 'เรียงลำดับใหม่' });
    });
    forgetChoices();
    return c.json({ ok: true });
  });

  r.put('/choices/:list/:id', async (c) => {
    adminOnly(c);
    const list = listOf(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ ...ChoiceText, reason, rowVersion: version }), await body(c));
    const { reason: why, rowVersion, ...row } = input;
    const out = await as(db, c, async (tx) => {
      const [before] = await tx`select name_th, name_en, name_zh, detail_th, detail_en, audiences, row_version from catalog.choices where id = ${id} and list_code = ${list} for update`;
      if (!before) fail(404, 'not_found');
      if (before.rowVersion !== rowVersion) fail(409, 'changed', { rowVersion: before.rowVersion });
      const was = Object.fromEntries(Object.keys(row).map((f) => [f, before[f] ?? null]));
      if (JSON.stringify(was) === JSON.stringify(Object.fromEntries(Object.keys(row).map((f) => [f, row[f] ?? null])))) fail(422, 'unchanged');
      const [after] = await tx`update catalog.choices set ${tx(row, Object.keys(row))} where id = ${id} returning id, row_version`;
      await audit(tx, c, { action: 'choice.update', entityType: 'catalog.choices', entityId: id, before: was, after: row, why });
      return after;
    });
    forgetChoices();
    return c.json({ row: out });
  });

  /* out of the list for new picks (old records keep reading its name), or back; never a row the code reads, nor the last live one */
  r.put('/choices/:list/:id/archived', async (c) => {
    adminOnly(c);
    const list = listOf(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ archived: z.boolean(), reason }), await body(c));
    const out = await as(db, c, async (tx) => {
      const [k] = await tx`select is_system, archived_at from catalog.choices where id = ${id} and list_code = ${list} for update`;
      if (!k) fail(404, 'not_found');
      if (input.archived && k.isSystem) fail(409, 'system');
      if ((k.archivedAt != null) === input.archived) fail(422, 'unchanged');
      if (input.archived) {
        const [{ n }] = await tx`select count(*)::int as n from catalog.choices where list_code = ${list} and archived_at is null`;
        if (n <= 1) fail(409, 'last_one');   // a list nobody can pick from would stop the pages that use it
      }
      const [row] = input.archived
        ? await tx`update catalog.choices set archived_at = now() where id = ${id} returning id, archived_at, row_version`
        : await tx`update catalog.choices set archived_at = null, sort_order = (select coalesce(max(sort_order) filter (where code <> 'other'), 0) + 1
            from catalog.choices where list_code = ${list} and archived_at is null) where id = ${id} returning id, archived_at, row_version`;
      await audit(tx, c, { action: input.archived ? 'choice.archive' : 'choice.restore', entityType: 'catalog.choices', entityId: id,
        before: { archived: !input.archived }, after: { archived: input.archived }, why: input.reason });
      return row;
    });
    forgetChoices();
    return c.json({ row: out });
  });

  /* ---------- settings ---------- */
  r.get('/settings', (c) => as(db, c, async (tx) => c.json({ settings: await tx`
    select s.key, s.group_code, s.name_th, s.description_th, s.value_type, ${inForce(tx)} as value, ${waiting(tx)} as next, s.default_value, s.min_value, s.max_value,
           s.unit_th, s.updated_at, s.row_version, u.display_name as updated_by
    from sys.settings s left join core.users u on u.id = s.updated_by
    where s.archived_at is null order by s.group_code, s.sort_order, s.key` })));

  r.put('/settings/:key', async (c) => {
    const key = parse(z.string().regex(/^[a-z][a-z0-9_.]{2,59}$/), c.req.param('key')), sent = await body(c);
    if (!(SWITCHES.includes(key) && sent?.value === false)) adminOnly(c);   // anyone on the team may stop the money; starting it again is an admin's (A-0689)
    if (settingNeedsFresh(key)) needFresh(c);
    const input = parse(z.object({ value: z.unknown(), reason, rowVersion: version }), sent);
    const out = await as(db, c, async (tx) => {
      if (badgeRule(key)) await holdRule(tx);
      const [s] = await tx`select key, value_type, ${inForce(tx)} as value, min_value, max_value, row_version from sys.settings s where key = ${key} and archived_at is null for update`;
      if (!s) fail(404, 'not_found');
      if (s.rowVersion !== input.rowVersion) fail(409, 'changed', { rowVersion: s.rowVersion });   // someone else saved first
      const value = valueOf(s, input.value);
      if (JSON.stringify(value) === JSON.stringify(s.value)) fail(422, 'unchanged');
      if (PAIRS[key]) {
        const [p] = await tx`select value, name_th from sys.settings where key = ${PAIRS[key][0]} and archived_at is null`;
        if (p && !inPair(key, value, p.value)) fail(422, 'pair', { other: PAIRS[key][0], otherName: p.nameTh, op: PAIRS[key][1] });
      }
      await tx`update sys.settings set value = ${tx.json(value)} where key = ${key}`;
      const [after] = await tx`select key, ${inForce(tx)} as value, ${waiting(tx)} as next, row_version, updated_at from sys.settings s where key = ${key}`;
      await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: key, before: { value: s.value }, after: later(after) ?? { value }, why: input.reason, risky: true });
      if (badgeRule(key)) await ruleChanged(tx, c.get('userId'));
      await tellBilling(tx, c, { [key]: s.value }, { [key]: value }, input.reason);
      return after;
    });
    forgetSettings();   // this process; the customer and shop API picks it up within a minute (server/lib/settings.js)
    return c.json({ setting: out });
  });

  /* what waits to count (0123) is called off, by any admin */
  r.post('/settings/:key/drop-next', async (c) => {
    adminOnly(c); needFresh(c);
    const key = parse(z.string().regex(/^money\.[a-z_]{2,40}$/), c.req.param('key')), input = parse(z.object({ reason }), await body(c));
    const out = await as(db, c, async (tx) => {
      const [{ dropped }] = await tx`select sys.drop_next_setting(${key}) as dropped`;
      if (dropped == null) fail(409, 'nothing_waits');
      const [after] = await tx`select key, ${inForce(tx)} as value, ${waiting(tx)} as next, row_version, updated_at from sys.settings s where key = ${key}`;
      await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: key, before: { value: after.value, waiting: dropped }, after: { value: after.value }, why: input.reason, risky: true });
      return after;
    });
    return c.json({ setting: out });
  });

  /* several settings in one go with one reason, e.g. the company's six (หลังบ้าน › ก่อนเปิดใช้จริง): all or none */
  r.put('/settings', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ reason, changes: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_.]{2,59}$/), value: z.unknown(), rowVersion: version }))
      .min(1).max(20).refine((a) => new Set(a.map((x) => x.key)).size === a.length, 'duplicate') }), await body(c));
    if (input.changes.some((x) => settingNeedsFresh(x.key))) needFresh(c);
    const rule = input.changes.some((x) => badgeRule(x.key));
    const out = await as(db, c, async (tx) => {
      if (rule) await holdRule(tx);
      const rows = await tx`select key, value_type, ${inForce(tx)} as value, min_value, max_value, row_version from sys.settings s
        where key = any(${input.changes.map((x) => x.key)}) and archived_at is null order by key for update`;
      const now = Object.fromEntries(rows.map((s) => [s.key, s]));
      const next = {};
      for (const ch of input.changes) {
        const s = now[ch.key];
        if (!s) fail(404, 'not_found', { key: ch.key });
        if (s.rowVersion !== ch.rowVersion) fail(409, 'changed', { key: ch.key, rowVersion: s.rowVersion });
        next[ch.key] = valueOf(s, ch.value);
      }
      const changed = input.changes.filter((ch) => JSON.stringify(next[ch.key]) !== JSON.stringify(now[ch.key].value));
      if (!changed.length) fail(422, 'unchanged');
      for (const ch of changed) {
        if (!PAIRS[ch.key]) continue;
        const partner = PAIRS[ch.key][0];
        const [p] = partner in next ? [{ value: next[partner] }] : await tx`select value, name_th from sys.settings where key = ${partner} and archived_at is null`;
        if (p && !inPair(ch.key, next[ch.key], p.value)) fail(422, 'pair', { key: ch.key, other: partner, otherName: p.nameTh, op: PAIRS[ch.key][1] });
      }
      const saved = [];
      for (const ch of changed) {
        await tx`update sys.settings set value = ${tx.json(next[ch.key])} where key = ${ch.key}`;
        const [after] = await tx`select key, ${inForce(tx)} as value, ${waiting(tx)} as next, row_version, updated_at from sys.settings s where key = ${ch.key}`;
        await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: ch.key, before: { value: now[ch.key].value }, after: later(after) ?? { value: next[ch.key] }, why: input.reason, risky: true });
        saved.push(after);
      }
      if (changed.some((x) => badgeRule(x.key))) await ruleChanged(tx, c.get('userId'));
      await tellBilling(tx, c, Object.fromEntries(changed.map((x) => [x.key, now[x.key].value])), Object.fromEntries(changed.map((x) => [x.key, next[x.key]])), input.reason);
      return saved;
    });
    forgetSettings();
    return c.json({ settings: out });
  });

  /* ---------- catalog ---------- */
  r.get('/catalog/:kind', (c) => as(db, c, async (tx) => { const k = kindOf(c), rows = await k.list(tx); return c.json({ rows: k.out ? k.out(rows, storage) : rows }); }));

  /* A new cover photo: the file goes up on its own (not with the form's บันทึก) and shows on the site at once. The cover
     before it is archived; a photo the team uploaded earlier is deleted from the storage, the one the site started with
     (photos/places/…) is kept so the destination can go back to it. A reason may come with the file. */
  r.post('/catalog/cities/:id/photo', bodyLimit({ maxSize: COVER_MAX + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    adminOnly(c);
    if (!storage) fail(503, 'no_storage');
    const id = parse(uuid, c.req.param('id'));
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    if (!form.file || typeof form.file === 'string') fail(422, 'no_file');
    if (form.file.size > COVER_MAX) fail(413, 'file_too_large');
    const img = await cleanCover(Buffer.from(await form.file.arrayBuffer())).catch((e) => fail(422, e.code || 'not_an_image'));
    const why = typeof form.reason === 'string' && form.reason.trim().length >= 5 ? form.reason.trim().slice(0, 300) : 'อัปโหลดรูปปกจุดหมาย';
    const key = `uploads/cities/${id}/${randomUUID()}.jpg`;
    await storage.put(key, img.bytes);
    try {
      const done = await as(db, c, async (tx) => {
        const [city] = await tx`select id from catalog.cities where id = ${id} and archived_at is null for update`;
        if (!city) fail(404, 'not_found');
        const was = await coversOf(tx, id), gone = [];
        /* the same picture is stored once (content.media.sha256): one already there is used again, with its own file */
        let [media] = await tx`select id, storage_key, archived_at from content.media where sha256 = ${img.sha256}`;
        if (media && !media.archivedAt && was.some((w) => w.mediaId === media.id)) fail(422, 'unchanged');
        let used = key;
        if (!media) [media] = await tx`insert into content.media ${tx({ storageKey: key, mimeType: img.mime, width: img.width, height: img.height, byteSize: img.bytes.length, sha256: img.sha256 })} returning id`;
        else if (media.archivedAt) await tx`update content.media set archived_at = null, storage_key = ${key}, byte_size = ${img.bytes.length} where id = ${media.id}`;   // removed before, its file deleted
        else used = media.storageKey;
        for (const w of was) { const k = await dropCover(tx, w); if (k) gone.push(k); }
        await tx`insert into catalog.city_photos ${tx({ cityId: id, mediaId: media.id, sortOrder: 0 })}
                 on conflict (city_id, media_id) do update set archived_at = null, sort_order = 0`;
        await audit(tx, c, { action: 'catalog.photo', entityType: 'catalog.cities', entityId: id, before: { photo: was[0]?.key ?? null },
          after: { photo: used, width: img.width, height: img.height }, why });
        return { row: await cityRow(tx, id, storage), used, gone };
      });
      for (const k of [...done.gone, ...(done.used === key ? [] : [key])]) await storage.remove(k).catch(() => {});
      return c.json({ row: done.row }, 201);
    } catch (e) { await storage.remove(key).catch(() => {}); throw e; }
  });

  /* back to the photo the site started with (a destination added later has none: the pages draw one). Only a photo the
     team uploaded can be taken off, and its file is deleted */
  r.delete('/catalog/cities/:id/photo', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const why = parse(reason, c.req.query('reason'));
    const done = await as(db, c, async (tx) => {
      const [city] = await tx`select id from catalog.cities where id = ${id} for update`;
      if (!city) fail(404, 'not_found');
      const own = (await coversOf(tx, id)).filter((w) => w.key.startsWith('uploads/')), gone = [];
      if (!own.length) fail(422, 'unchanged');
      for (const w of own) { const k = await dropCover(tx, w); if (k) gone.push(k); }
      const [back] = await tx`update catalog.city_photos set archived_at = null where id = (
          select cp.id from catalog.city_photos cp join content.media md on md.id = cp.media_id
          where cp.city_id = ${id} and cp.archived_at is not null and cp.sort_order = 0 and md.storage_key like 'photos/%' and md.archived_at is null
          order by cp.created_at limit 1) returning media_id`;
      const [start] = back ? await tx`select storage_key from content.media where id = ${back.mediaId}` : [];
      await audit(tx, c, { action: 'catalog.photo_reset', entityType: 'catalog.cities', entityId: id, before: { photo: own[0].key }, after: { photo: start?.storageKey ?? null }, why });
      return { row: await cityRow(tx, id, storage), gone };
    });
    if (storage) for (const k of done.gone) await storage.remove(k).catch(() => {});
    return c.json({ row: done.row });
  });

  /* One more photo for a model, or a new one in the place of one it has (form field replace: that photo's id). The file
     goes up on its own, apart from the form's บันทึก, and shows on the site at once. A photo taken out of its place is
     archived: the team's own upload is deleted from the storage, one the site started with (photos/models/…) is kept
     so the model can go back to it. A reason may come with the file. */
  r.post('/catalog/bike-models/:id/photos', bodyLimit({ maxSize: COVER_MAX + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    adminOnly(c);
    if (!storage) fail(503, 'no_storage');
    const id = parse(uuid, c.req.param('id'));
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    if (!form.file || typeof form.file === 'string') fail(422, 'no_file');
    if (form.file.size > COVER_MAX) fail(413, 'file_too_large');
    const replace = typeof form.replace === 'string' && form.replace ? parse(uuid, form.replace) : null;
    const img = await cleanModelPhoto(Buffer.from(await form.file.arrayBuffer())).catch((e) => fail(422, e.code || 'not_an_image'));
    const why = typeof form.reason === 'string' && form.reason.trim().length >= 5 ? form.reason.trim().slice(0, 300) : replace ? 'เปลี่ยนรูปรุ่นรถ' : 'เพิ่มรูปรุ่นรถ';
    const key = `uploads/models/${id}/${randomUUID()}.jpg`;
    await storage.put(key, img.bytes);
    try {
      const done = await as(db, c, async (tx) => {
        const [model] = await tx`select id from catalog.bike_models where id = ${id} and archived_at is null for update`;
        if (!model) fail(404, 'not_found');
        const live = await modelPhotosOf(tx, id), old = replace ? live.find((p) => p.id === replace) : null;
        if (replace && !old) fail(409, 'changed');   // someone took that photo off first
        if (!old && live.length >= MODEL_PHOTOS) fail(409, 'too_many', { max: MODEL_PHOTOS });
        /* the same picture is stored once (content.media.sha256): one already there is used again, with its own file */
        let [media] = await tx`select id, storage_key, archived_at from content.media where sha256 = ${img.sha256}`;
        if (media && !media.archivedAt && live.some((p) => p.mediaId === media.id)) fail(422, 'unchanged');   // the model shows this picture already
        let used = key;
        if (!media) [media] = await tx`insert into content.media ${tx({ storageKey: key, mimeType: img.mime, width: img.width, height: img.height, byteSize: img.bytes.length, sha256: img.sha256 })} returning id`;
        else if (media.archivedAt) await tx`update content.media set archived_at = null, storage_key = ${key}, byte_size = ${img.bytes.length} where id = ${media.id}`;   // removed before, its file deleted
        else used = media.storageKey;
        const gone = old ? [await dropModelPhoto(tx, old)].filter(Boolean) : [];
        const at = old ? old.sortOrder : live.length ? Math.max(...live.map((p) => p.sortOrder)) + 1 : 0;
        await tx`insert into catalog.bike_model_photos ${tx({ bikeModelId: id, mediaId: media.id, sortOrder: at })}
                 on conflict (bike_model_id, media_id) do update set archived_at = null, sort_order = excluded.sort_order`;
        await audit(tx, c, { action: 'catalog.model_photo', entityType: 'catalog.bike_models', entityId: id, before: { photo: old?.key ?? null },
          after: { photo: used, width: img.width, height: img.height, photos: live.length + (old ? 0 : 1) }, why });
        return { row: await modelRow(tx, id, storage), used, gone };
      });
      for (const k of [...done.gone, ...(done.used === key ? [] : [key])]) await storage.remove(k).catch(() => {});
      return c.json({ row: done.row }, 201);
    } catch (e) { await storage.remove(key).catch(() => {}); throw e; }
  });

  /* back to the photos the site started with: every upload of the team goes (its file too) and each starting photo
     taken off comes back. A model added later has none to go back to: its photos are taken off one at a time */
  r.delete('/catalog/bike-models/:id/photos', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const why = parse(reason, c.req.query('reason'));
    const done = await as(db, c, async (tx) => {
      const [model] = await tx`select id from catalog.bike_models where id = ${id} for update`;
      if (!model) fail(404, 'not_found');
      const back = await tx`select bp.id, md.storage_key as key from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
        where bp.bike_model_id = ${id} and bp.archived_at is not null and md.storage_key like 'photos/%' and md.archived_at is null`;
      if (!back.length) fail(422, 'unchanged');
      const live = await modelPhotosOf(tx, id), gone = [];
      for (const p of live.filter((x) => x.key.startsWith('uploads/'))) { const k = await dropModelPhoto(tx, p); if (k) gone.push(k); }
      await tx`update catalog.bike_model_photos set archived_at = null where id = any(${back.map((x) => x.id)}::uuid[])`;
      await audit(tx, c, { action: 'catalog.model_photo_reset', entityType: 'catalog.bike_models', entityId: id,
        before: { photos: live.map((p) => p.key) }, after: { photos: (await modelPhotosOf(tx, id)).map((p) => p.key) }, why });
      return { row: await modelRow(tx, id, storage), gone };
    });
    if (storage) for (const k of done.gone) await storage.remove(k).catch(() => {});
    return c.json({ row: done.row });
  });

  /* take one photo off a model. The team's own upload is deleted; a starting photo is kept and can come back (above) */
  r.delete('/catalog/bike-models/:id/photos/:photoId', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id')), photoId = parse(uuid, c.req.param('photoId'));
    const why = parse(reason, c.req.query('reason'));
    const done = await as(db, c, async (tx) => {
      const [model] = await tx`select id from catalog.bike_models where id = ${id} for update`;
      if (!model) fail(404, 'not_found');
      const live = await modelPhotosOf(tx, id), photo = live.find((p) => p.id === photoId);
      if (!photo) fail(404, 'not_found');
      const k = await dropModelPhoto(tx, photo);
      await audit(tx, c, { action: 'catalog.model_photo_remove', entityType: 'catalog.bike_models', entityId: id, before: { photo: photo.key }, after: { photo: null, photos: live.length - 1 }, why });
      return { row: await modelRow(tx, id, storage), gone: k ? [k] : [] };
    });
    if (storage) for (const k of done.gone) await storage.remove(k).catch(() => {});
    return c.json({ row: done.row });
  });

  r.post('/catalog/:kind', async (c) => {
    adminOnly(c);
    const k = kindOf(c);
    const input = parse(z.object({ ...k.fields, reason }), await body(c));
    const { reason: why, ...row } = input;
    return as(db, c, async (tx) => {
      const cols = columns(row);
      const [made] = await tx`insert into ${k.table(tx)} ${tx(cols, Object.keys(cols))} returning id, code, row_version`;
      await audit(tx, c, { action: 'catalog.create', entityType: AUDIT_TABLE[c.req.param('kind')], entityId: made.id, after: row, why });
      return c.json({ row: made }, 201);
    });
  });

  r.put('/catalog/:kind/:id', async (c) => {
    adminOnly(c);
    const k = kindOf(c);
    const id = parse(uuid, c.req.param('id'));
    const editable = Object.fromEntries(Object.entries(k.fields).filter(([f]) => !k.fixed.includes(f)));
    const input = parse(z.object({ ...editable, reason, rowVersion: version }), await body(c));
    const { reason: why, rowVersion, ...row } = input;
    return as(db, c, async (tx) => {
      const [before] = (await k.list(tx)).filter((x) => x.id === id);
      if (!before) fail(404, 'not_found');
      if (before.rowVersion !== rowVersion) fail(409, 'changed', { rowVersion: before.rowVersion });
      const cols = columns(row);
      const [after] = await tx`update ${k.table(tx)} set ${tx(cols, Object.keys(cols))} where id = ${id} and row_version = ${rowVersion} returning id, row_version`;
      if (!after) fail(409, 'changed');
      const was = Object.fromEntries(Object.keys(row).map((f) => [f, before[f] ?? null]));
      await audit(tx, c, { action: 'catalog.update', entityType: AUDIT_TABLE[c.req.param('kind')], entityId: id, before: was, after: row, why });
      return c.json({ row: after });
    });
  });

  /* out of every list for shops and customers (kept, archived), or back: not while shops still use it */
  r.put('/catalog/:kind/:id/archived', async (c) => {
    adminOnly(c);
    const k = kindOf(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ archived: z.boolean(), reason }), await body(c));
    return as(db, c, async (tx) => {
      if (input.archived) {
        const [{ n }] = await k.used(tx, id);
        if (n > 0) fail(409, 'in_use', { used: n });
      }
      const [row] = await tx`update ${k.table(tx)} set archived_at = ${input.archived ? tx`now()` : null}
                             where id = ${id} and (archived_at is null) = ${input.archived} returning id, archived_at, row_version`;
      if (!row) fail(404, 'not_found');
      await audit(tx, c, { action: input.archived ? 'catalog.archive' : 'catalog.restore', entityType: AUDIT_TABLE[c.req.param('kind')], entityId: id,
        before: { archived: !input.archived }, after: { archived: input.archived }, why: input.reason });
      return c.json({ row });
    });
  });
}
