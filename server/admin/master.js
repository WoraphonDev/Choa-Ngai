/* The back office's master data: the platform's settings (sys.settings, 0016_settings.sql) and the catalog every shop
   picks from (cities, bike types, bike models, shop facilities). Everyone on the team reads them; only admins change
   them, with a reason, and each change goes into sys.audit_log in the same transaction as the other back office edits.
   Mounted by server/admin/app.js, which passes its helpers (one transaction as the team member, the audit row, admin only). */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { forgetSettings } from '../lib/settings.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const version = z.number().int().min(1);

/* ---------- settings: the value must fit its type and range ---------- */
const valueOf = (s, v) => {
  if (s.valueType === 'boolean') return typeof v === 'boolean' ? v : fail(422, 'invalid', { issues: [{ path: 'value', message: 'boolean' }] });
  if (s.valueType === 'text') return typeof v === 'string' && v.length <= 500 ? v.trim() : fail(422, 'invalid', { issues: [{ path: 'value', message: 'text' }] });
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(422, 'invalid', { issues: [{ path: 'value', message: 'number' }] });
  if (['integer', 'money'].includes(s.valueType) && !Number.isInteger(v)) fail(422, 'invalid', { issues: [{ path: 'value', message: 'integer' }] });
  if ((s.minValue != null && v < s.minValue) || (s.maxValue != null && v > s.maxValue)) fail(422, 'out_of_range', { min: s.minValue, max: s.maxValue });
  return v;
};

/* ---------- the catalog: what each kind has, which fields may change, and what uses a row ---------- */
const text = (max) => z.string().trim().min(1).max(max);
const opt = (max) => z.string().trim().max(max).optional().nullable().transform((x) => x || null);
const sort = z.number().int().min(0).max(9999).default(0);
const KINDS = {
  cities: {
    table: (tx) => tx`catalog.cities`,
    fields: {
      code: z.string().regex(/^[a-z]{2,10}$/, 'code'), slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug').max(60),
      nameTh: text(100), nameEn: text(100), nameZh: opt(100), centreNameTh: text(100), centreNameEn: text(100),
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
    fields: { code: z.string().regex(/^[a-z][a-z0-9_]{1,19}$/, 'code'), nameTh: text(60), nameEn: text(60), icon: opt(30), sortOrder: sort },
    fixed: ['code'],
    list: (tx) => tx`select t.id, t.code, t.name_th, t.name_en, t.icon, t.sort_order, t.archived_at, t.row_version,
        (select count(*) from catalog.bike_models m where m.bike_type_id = t.id and m.archived_at is null)::int as used
      from catalog.bike_types t order by t.archived_at is not null, t.sort_order, t.name_th`,
    used: (tx, id) => tx`select count(*)::int as n from catalog.bike_models where bike_type_id = ${id} and archived_at is null`,
  },
  'bike-models': {
    table: (tx) => tx`catalog.bike_models`,
    fields: {
      code: z.string().regex(/^[a-z0-9][a-z0-9_]{1,29}$/, 'code'), name: text(100), bikeTypeId: uuid,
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
    fields: { code: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'code'), nameTh: text(100), nameEn: text(100), icon: opt(30), isPopularFilter: z.boolean().default(false) },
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

export function mountMaster(r, { db, as, audit, adminOnly }) {
  /* ---------- settings ---------- */
  r.get('/settings', (c) => as(db, c, async (tx) => c.json({ settings: await tx`
    select s.key, s.group_code, s.name_th, s.description_th, s.value_type, s.value, s.default_value, s.min_value, s.max_value,
           s.unit_th, s.updated_at, s.row_version, u.display_name as updated_by
    from sys.settings s left join core.users u on u.id = s.updated_by
    where s.archived_at is null order by s.group_code, s.sort_order, s.key` })));

  r.put('/settings/:key', async (c) => {
    adminOnly(c);
    const key = parse(z.string().regex(/^[a-z][a-z0-9_.]{2,59}$/), c.req.param('key'));
    const input = parse(z.object({ value: z.unknown(), reason, rowVersion: version }), await body(c));
    const out = await as(db, c, async (tx) => {
      const [s] = await tx`select key, value_type, value, min_value, max_value, row_version from sys.settings where key = ${key} and archived_at is null for update`;
      if (!s) fail(404, 'not_found');
      if (s.rowVersion !== input.rowVersion) fail(409, 'changed', { rowVersion: s.rowVersion });   // someone else saved first
      const value = valueOf(s, input.value);
      if (JSON.stringify(value) === JSON.stringify(s.value)) fail(422, 'unchanged');
      const [after] = await tx`update sys.settings set value = ${tx.json(value)} where key = ${key} returning key, value, row_version, updated_at`;
      await audit(tx, c, { action: 'setting.change', entityType: 'sys.settings', entityId: key, before: { value: s.value }, after: { value }, why: input.reason, risky: true });
      return after;
    });
    forgetSettings();   // this process; the customer and shop API picks it up within a minute (server/lib/settings.js)
    return c.json({ setting: out });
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
