/* The back office's master data: the platform's settings (sys.settings, 0016_settings.sql) and the catalog every shop
   picks from (cities, bike types, bike models, shop facilities). Everyone on the team reads them; only admins change
   them, with a reason, and each change goes into sys.audit_log in the same transaction as the other back office edits.
   Mounted by server/admin/app.js, which passes its helpers (one transaction as the team member, the audit row, admin only). */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, personName, plainName, uuid } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { forgetSettings } from '../lib/settings.js';
import { forgetChoices } from '../lib/choices.js';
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
  if ((s.minValue != null && v < s.minValue) || (s.maxValue != null && v > s.maxValue)) fail(422, 'out_of_range', { min: s.minValue, max: s.maxValue });
  return v;
};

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
        (select count(*) from shop.shops s where s.city_id = c.id and s.archived_at is null)::int as used
      from catalog.cities c order by c.archived_at is not null, c.sort_order, c.name_th`,
    used: (tx, id) => tx`select count(*)::int as n from shop.shops where city_id = ${id} and archived_at is null`,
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
      engineCc: z.number().int().min(50).max(3000), gear: z.enum(['auto', 'semi', 'manual']),
      tankLitres: z.number().min(0).max(99.9).optional().nullable(), seats: z.number().int().min(1).max(3).default(2),
      descriptionTh: opt(500), descriptionEn: opt(500),
    },
    fixed: ['code'],
    list: (tx) => tx`select m.id, m.code, m.name, m.bike_type_id, t.name_th as type_name, m.engine_cc, m.gear, m.tank_litres, m.seats,
        m.needs_big_bike_licence, m.description_th, m.description_en, m.archived_at, m.row_version,
        (select count(*) from shop.fleet_lines f where f.bike_model_id = m.id and f.archived_at is null)::int as used
      from catalog.bike_models m join catalog.bike_types t on t.id = m.bike_type_id
      order by m.archived_at is not null, t.sort_order, m.engine_cc, m.name`,
    used: (tx, id) => tx`select count(*)::int as n from shop.fleet_lines where bike_model_id = ${id} and archived_at is null`,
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
  bank: (tx) => tx`select bank_code as code, count(*)::int as n from shop.business_profiles where bank_code is not null and archived_at is null group by 1`,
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
export function mountMaster(r, { db, as, audit, adminOnly }) {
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
    select s.key, s.group_code, s.name_th, s.description_th, s.value_type, s.value, s.default_value, s.min_value, s.max_value,
           s.unit_th, s.updated_at, s.row_version, u.display_name as updated_by
    from sys.settings s left join core.users u on u.id = s.updated_by
    where s.archived_at is null order by s.group_code, s.sort_order, s.key` })));

  r.put('/settings/:key', async (c) => {
    adminOnly(c);
    const key = parse(z.string().regex(/^[a-z][a-z0-9_.]{2,59}$/), c.req.param('key'));
    if (settingNeedsFresh(key)) needFresh(c);
    const input = parse(z.object({ value: z.unknown(), reason, rowVersion: version }), await body(c));
    const out = await as(db, c, async (tx) => {
      const [s] = await tx`select key, value_type, value, min_value, max_value, row_version from sys.settings where key = ${key} and archived_at is null for update`;
      if (!s) fail(404, 'not_found');
      if (s.rowVersion !== input.rowVersion) fail(409, 'changed', { rowVersion: s.rowVersion });   // someone else saved first
      const value = valueOf(s, input.value);
      if (JSON.stringify(value) === JSON.stringify(s.value)) fail(422, 'unchanged');
      if (PAIRS[key]) {
        const [p] = await tx`select value, name_th from sys.settings where key = ${PAIRS[key][0]} and archived_at is null`;
        if (p && !inPair(key, value, p.value)) fail(422, 'pair', { other: PAIRS[key][0], otherName: p.nameTh, op: PAIRS[key][1] });
      }
      const [after] = await tx`update sys.settings set value = ${tx.json(value)} where key = ${key} returning key, value, row_version, updated_at`;
      await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: key, before: { value: s.value }, after: { value }, why: input.reason, risky: true });
      return after;
    });
    forgetSettings();   // this process; the customer and shop API picks it up within a minute (server/lib/settings.js)
    return c.json({ setting: out });
  });

  /* several settings in one go with one reason, e.g. the company's six (หลังบ้าน › ก่อนเปิดใช้จริง): all or none */
  r.put('/settings', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ reason, changes: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_.]{2,59}$/), value: z.unknown(), rowVersion: version }))
      .min(1).max(20).refine((a) => new Set(a.map((x) => x.key)).size === a.length, 'duplicate') }), await body(c));
    if (input.changes.some((x) => settingNeedsFresh(x.key))) needFresh(c);
    const out = await as(db, c, async (tx) => {
      const rows = await tx`select key, value_type, value, min_value, max_value, row_version from sys.settings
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
        const [after] = await tx`update sys.settings set value = ${tx.json(next[ch.key])} where key = ${ch.key} returning key, value, row_version, updated_at`;
        await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: ch.key, before: { value: now[ch.key].value }, after: { value: next[ch.key] }, why: input.reason, risky: true });
        saved.push(after);
      }
      return saved;
    });
    forgetSettings();
    return c.json({ settings: out });
  });

  /* ---------- catalog ---------- */
  r.get('/catalog/:kind', (c) => as(db, c, async (tx) => c.json({ rows: await kindOf(c).list(tx) })));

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
