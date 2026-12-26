/* A new shop's way in (0014): what is still missing before the team can open it. The shop's own page (/partner/,
   status pending) shows it as a checklist, and the back office opens a shop only when nothing is missing. */
import { mediaUrl } from './storage.js';

const LATIN = /^[A-Za-z0-9][A-Za-z0-9 '&.,()-]{1,149}$/;

/** { steps: [{ key, done }], ready, shop } for one shop; null when there is no such shop (or RLS hides it) */
export async function setupOf(tx, shopId) {
  const [s] = await tx`
    select s.id, s.slug, s.status, s.name_th, s.name_en, s.area_name, s.address, s.phone, s.email, s.line_contact as line, s.facebook_url as facebook, s.instagram_url as instagram, s.tiktok_url as tiktok, s.open_time::text as open_time,
           s.close_time::text as close_time, s.deposit_per_bike, s.description_th, s.description_en, s.established_year, s.language,
           s.open_requested_at, s.review_note, s.listed_at, ci.code as city, ci.name_th as city_name, ci.name_en as city_name_en,
           st_y(s.location::geometry) as lat, st_x(s.location::geometry) as lng,
           s.location::text is distinct from ci.centre_point::text as located,
           (select count(*) from shop.fleet_lines f where f.shop_id = s.id and f.archived_at is null and f.units > 0 and f.base_price_per_day > 0)::int as bike_lines,
           (select coalesce(sum(f.units), 0) from shop.fleet_lines f where f.shop_id = s.id and f.archived_at is null)::int as bikes
    from shop.shops s join catalog.cities ci on ci.id = s.city_id where s.id = ${shopId}`;
  if (!s) return null;
  const steps = [
    { key: 'profile', done: !!(s.nameTh && LATIN.test(s.nameEn || '') && s.areaName && s.phone && s.openTime && s.closeTime) },
    { key: 'location', done: !!(s.located && s.address) },
    { key: 'bikes', done: s.bikeLines > 0 },
  ];
  return { shop: s, steps, ready: steps.every((x) => x.done) };
}

/** 'Kata Surf Bikes' → 'kata-surf-bikes' (a free one: -2, -3… when taken) */
export async function freeSlug(tx, name, { except = null } = {}) {
  const base = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'shop';
  const taken = async (slug) => (await tx`select app.slug_taken(${slug}, ${except}) as t`)[0].t;   // every shop, hidden ones too
  if (!(await taken(base))) return base;
  for (let i = 2; ; i++) if (!(await taken(`${base}-${i}`))) return `${base}-${i}`;
}

/** a shop's photos, in order; src is where pages load each one (storage.url: the API's /uploads/... or a bucket) */
export const photosOf = async (tx, shopId, storage = null) => (await tx`
  select sp.id, md.storage_key, sp.caption, sp.sort_order, md.width, md.height, md.author, md.licence
  from shop.shop_photos sp join content.media md on md.id = sp.media_id
  where sp.shop_id = ${shopId} and sp.archived_at is null order by sp.sort_order, sp.created_at`)
  .map(({ id, storageKey, ...p }) => ({ id, src: mediaUrl(storage, storageKey), ...p }));

/** what an open shop asks the team to change: name, area, address, place (0015) */
export const pendingChangeOf = async (tx, shopId) => (await tx`
  select id, changes, created_at from shop.change_requests where shop_id = ${shopId} and status = 'pending'`)[0] ?? null;
