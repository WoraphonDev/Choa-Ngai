/* The guide below a destination (0020_area_guides.sql): its districts and the places people arrive at, and the tips
   shops write about them.
     GET    /api/guides/:city                 anyone: districts, places, published tips (the guide pages in the web app)
     GET    /api/partner/guides               the shop's destination, its districts and places, and every tip it wrote
     POST   /api/partner/guides/tips          a new tip, waiting for the team (back office: server/admin/guides.js)
     DELETE /api/partner/guides/tips/:id      take a tip back (waiting or published)
   The shop side picks the shop with X-Shop-Id like server/routes/partner.js; only owners and managers write, as a tip
   shows under the shop's name. RLS keeps a shop to its own tips and its own destination. A tip on the law (documents:
   licence, helmet, insurance) carries a link to an official address (officialUrl in src/data/guides.js). */
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { body, parse, slug, userId, uuid } from '../lib/http.js';
import { TIP_SECTIONS, LEGAL_SECTIONS, TIP_MIN, TIP_MAX, TIP_PENDING_MAX, nearShops, officialUrl } from '../../src/data/guides.js';

const CITY = '[a-z0-9-]{1,60}';

/** a destination's districts and places, as the pages and the shop's form list them */
export const districtsOf = (tx, cityId) => tx`
  select d.id, d.slug, d.name_th, d.name_en, d.name_zh, st_y(d.centre_point::geometry) as lat, st_x(d.centre_point::geometry) as lng, d.sort_order
  from catalog.districts d where d.city_id = ${cityId} and d.archived_at is null order by d.sort_order, d.name_en`;
export const placesOf = (tx, cityId) => tx`
  select p.id, p.slug, p.kind, p.code, p.name_th, p.name_en, p.name_zh, st_y(p.point::geometry) as lat, st_x(p.point::geometry) as lng, p.sort_order
  from catalog.places p where p.city_id = ${cityId} and p.archived_at is null order by p.sort_order, p.name_en`;
/** tips with where they apply (city, district or place and its slug) and the shop that wrote them */
export const tipsWhere = (tx, where) => tx`
  select t.id, t.section_code as section, case when t.district_id is not null then 'district' when t.place_id is not null then 'place' else 'city' end as scope,
         coalesce(d.slug, p.slug) as area, t.language, t.body, t.source_url, t.status, t.review_note, t.verified_at as reviewed_at, t.created_at,   -- the API keeps reviewedAt (0036)
        
         s.slug as shop_slug, s.name_th as shop_name_th, s.name_en as shop_name_en
  from content.area_tips t join shop.shops s on s.id = t.shop_id
  left join catalog.districts d on d.id = t.district_id left join catalog.places p on p.id = t.place_id
  where t.archived_at is null and ${where}
  order by t.verified_at desc nulls first, t.created_at desc`;

/** how far each open shop of a destination is from each of its districts and places, in whole metres: the pages list and count
    the shops by the database's own distance, as the pages for search engines do (server/seo.js) */
const distancesOf = (tx, cityId) => tx`
  select x.slug, s.slug as shop, round(st_distance(s.location, x.pt::geography)::numeric)::int as m
  from (select d.slug, d.centre_point::text as pt from catalog.districts d where d.city_id = ${cityId} and d.archived_at is null
        union all select p.slug, p.point::text from catalog.places p where p.city_id = ${cityId} and p.archived_at is null) x
  join shop.shops s on s.city_id = ${cityId} and s.status = 'active' and s.archived_at is null
  order by m, s.slug`;

const url = z.string().trim().max(500).refine((x) => { try { return /^https?:$/.test(new URL(x).protocol); } catch { return false; } }, 'url');
const TipIn = z.object({
  section: z.enum(TIP_SECTIONS),
  scope: z.enum(['city', 'district', 'place']).default('city'),
  area: slug.optional(),
  language: z.enum(['th', 'en']).default('th'),
  body: z.string().trim().min(TIP_MIN, 'too_short').max(TIP_MAX, 'too_long'),
  sourceUrl: url.optional(),
});

const audit = (tx, c, action, entityId, before, after) => tx`
  insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, program_name)
  values (${c.get('shopId')}, ${c.get('userId')}, ${action}, 'content.area_tips', ${String(entityId)}, 'normal',
          ${before ? tx.json(before) : null}, ${after ? tx.json(after) : null}, 'api:partner')`;

export function guideRoutes(sql) {
  const r = new Hono();

  /* ---------- anyone: what the guide pages need besides the shops ---------- */
  r.get(`/guides/:city{${CITY}}`, (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => {
    const [city] = await tx`select id, code, slug, name_th, name_en, name_zh from catalog.cities where slug = ${c.req.param('city')} and archived_at is null`;
    if (!city) fail(404, 'not_found');
    const [districts, places, distances, tips] = await Promise.all([districtsOf(tx, city.id), placesOf(tx, city.id), distancesOf(tx, city.id),
      tipsWhere(tx, tx`t.city_id = ${city.id} and t.status = 'published' and s.status = 'active'`)]);
    const { id, ...out } = city;
    const near = (kind, x) => nearShops(kind, distances.filter((d) => d.slug === x.slug)).map((d) => ({ shop: d.shop, m: d.m }));   // only the ones its page lists, nearest first
    c.header('cache-control', 'public, max-age=60');
    return c.json({ city: out, districts: districts.map(({ id: _, ...d }) => ({ ...d, shops: near('district', d) })), places: places.map(({ id: _, ...p }) => ({ ...p, shops: near(p.kind, p) })),
      tips: tips.map(({ reviewNote, status, ...t }) => t) });
  }));

  /* ---------- the shop: its own tips ---------- */
  const asShop = (c, fn, { write = false } = {}) => {
    userId(c);
    c.set('shopId', parse(uuid, c.req.header('x-shop-id') || ''));
    return withCtx(sql, { userId: c.get('userId'), shopId: c.get('shopId') }, async (tx) => {
      const [{ role }] = await tx`select app.shop_role() as role`;
      if (!role) fail(403, 'not_a_member');
      if (write && !['owner', 'manager'].includes(role)) fail(403, 'owner_only');
      return fn(tx);
    });
  };
  const cityOfShop = async (tx, shopId) => (await tx`select c.id, c.code, c.slug, c.name_th, c.name_en from shop.shops s join catalog.cities c on c.id = s.city_id where s.id = ${shopId}`)[0];

  r.get('/partner/guides', (c) => asShop(c, async (tx) => {
    const city = await cityOfShop(tx, c.get('shopId'));
    const [districts, places, tips] = await Promise.all([districtsOf(tx, city.id), placesOf(tx, city.id),
      tipsWhere(tx, tx`t.shop_id = ${c.get('shopId')} and t.status <> 'withdrawn'`)]);
    const count = (st) => tips.filter((t) => t.status === st).length;
    return c.json({ city: { code: city.code, slug: city.slug, nameTh: city.nameTh, nameEn: city.nameEn },
      districts, places, tips, counts: { pending: count('pending'), published: count('published'), rejected: count('rejected') } });
  }));

  r.post('/partner/guides/tips', async (c) => {
    const input = parse(TipIn, await body(c));
    if (LEGAL_SECTIONS.includes(input.section) && !input.sourceUrl) fail(422, 'source_required');
    if (LEGAL_SECTIONS.includes(input.section) && !officialUrl(input.sourceUrl)) fail(422, 'source_not_official');   // the law from an official address only
    if (input.scope !== 'city' && !input.area) fail(422, 'unknown_area');
    return asShop(c, async (tx) => {
      const sid = c.get('shopId'), city = await cityOfShop(tx, sid);
      let districtId = null, placeId = null;
      if (input.scope === 'district') [{ id: districtId } = {}] = await tx`select id from catalog.districts where city_id = ${city.id} and slug = ${input.area} and archived_at is null`;
      if (input.scope === 'place') [{ id: placeId } = {}] = await tx`select id from catalog.places where city_id = ${city.id} and slug = ${input.area} and archived_at is null`;
      if (input.scope !== 'city' && !districtId && !placeId) fail(422, 'unknown_area');
      const [{ n }] = await tx`select count(*)::int as n from content.area_tips where shop_id = ${sid} and status = 'pending' and archived_at is null`;
      if (n >= TIP_PENDING_MAX) fail(409, 'too_many_pending', { max: TIP_PENDING_MAX });
      const [row] = await tx`
        insert into content.area_tips (shop_id, city_id, district_id, place_id, section_code, language, body, source_url)
        values (${sid}, ${city.id}, ${districtId}, ${placeId}, ${input.section}, ${input.language}, ${input.body}, ${input.sourceUrl ?? null})
        returning id`;
      await audit(tx, c, 'tip.create', row.id, null, { section: input.section, scope: input.scope, area: input.area ?? null });
      const [tip] = await tipsWhere(tx, tx`t.id = ${row.id}`);
      return c.json({ tip }, 201);
    }, { write: true });
  });

  r.delete('/partner/guides/tips/:id', (c) => {
    const id = parse(uuid, c.req.param('id'));
    return asShop(c, async (tx) => {
      const [before] = await tx`select status from content.area_tips where id = ${id} and shop_id = ${c.get('shopId')} and status in ('pending', 'published')`;
      if (!before) fail(404, 'not_found');
      await tx`update content.area_tips set status = 'withdrawn' where id = ${id}`;
      await audit(tx, c, 'tip.withdraw', id, { status: before.status }, { status: 'withdrawn' });
      return c.json({ ok: true });
    }, { write: true });
  });

  return r;
}
