/* แพ็กเกจรถ + ทริป (0026_packages.sql): a bike model of the shop + a trip of the same shop, rented at least minDays days,
   at a discount the shop gives (baht off, or a % of the bike rent + the trip; never more than the rent).
     anyone     GET  /api/packages?city=&shop=            published packages, each with its trip (departures included) and bike
     the shop   GET  /api/partner/packages                its packages, what it can pair (its bikes, its trips) and how many were booked
                POST /api/partner/packages                add one: waits for the team, or shows at once (review.packages in sys.settings)
                PUT  /api/partner/packages/:id            change one: back to the team, the same way (trigger tour.guard_package)
                POST /api/partner/packages/:id/status     pause, show again, withdraw
   Booking one is POST /api/bookings with `package` (server/routes/customer.js): the bikes and the trip in one transaction,
   both or nothing. The checks are packageForBooking below; the price rule is packageOff in src/data/tours.js, the same one
   the pages show. Prices out of here are satang, like the rest of the API (a baht discount's value too). */
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { body, parse, slug, userId, uuid } from '../lib/http.js';
import { settingsOf } from '../lib/settings.js';
import { TRIP_SQL, tripOut, partyPrice } from './tours.js';
import { feeQuoter } from '../lib/booking-fee.js';
import { PACKAGE_LIMITS as L, packageOff } from '../../src/data/tours.js';

const PACKAGE_SQL = (tx) => tx`
  select p.*, m.code as model, m.name as model_name, s.slug as shop_slug, s.name_th as shop_name_th, s.name_en as shop_name_en,
         ci.code as city_code, ci.slug as city_slug,
         (select min(f.base_price_per_day) from shop.fleet_lines f
           where f.shop_id = p.shop_id and f.bike_model_id = p.bike_model_id and f.is_on_sale and f.archived_at is null) as per_day
  from tour.packages p join catalog.bike_models m on m.id = p.bike_model_id join shop.shops s on s.id = p.shop_id
  join catalog.cities ci on ci.id = s.city_id`;

/** the trips of these packages by id (the public ones only, unless the shop reads its own) */
const tripsOf = async (tx, rows, { mine = false } = {}) => {
  const ids = [...new Set(rows.map((p) => p.tripId))];
  if (!ids.length) return new Map();
  const list = await tx`${TRIP_SQL(tx)} where t.id in ${tx(ids)} ${mine ? tx`` : tx`and t.status = 'published' and t.archived_at is null`}`;
  return new Map(list.map((t) => [t.id, t]));
};

/** a package as the pages show it (the shape of SAMPLE_PACKAGES with its trip and bike filled in) */
const packageOut = (p, trip, storage, { mine = false, counts = null } = {}) => ({
  id: p.slug, uuid: p.id, shopId: p.shopSlug, shop: { slug: p.shopSlug, name: { th: p.shopNameTh, en: p.shopNameEn || p.shopNameTh } },
  city: p.cityCode, citySlug: p.citySlug, model: p.model, modelName: p.modelName, perDay: p.perDay == null ? null : Number(p.perDay),
  minDays: p.minDays, off: { type: p.discountType, value: Number(p.discountValue) },
  title: p.titleTh ? { th: p.titleTh, en: p.titleEn || '' } : null,
  trip: trip ? tripOut(trip, storage, { mine }) : null,
  ...(mine ? { tripUuid: p.tripId, status: p.status, reviewNote: p.reviewNote, reviewedAt: p.verifiedAt, createdAt: p.createdAt, rowVersion: p.rowVersion,
    booked: counts?.booked || 0, given: Number(counts?.given || 0) } : {}),
});

/** the rent of a package at its least, its discount taken off (what the booking fee is on): the card's price has that fee */
const leastRent = (p) => { const rent = p.perDay * p.minDays; return rent - packageOff(p.off, rent, p.trip.adultPrice, 100); };

/** The package a booking asks for: published, of the shop booked, the trip still on sale, its day within the rental, the
    party priced here. The bike being in the lines and the days being enough are checked where the bikes are priced
    (createBooking). → { pkg, trip, tripTotal } */
export async function packageForBooking(tx, input) {
  const want = input.package;
  const [pkg] = await tx`${PACKAGE_SQL(tx)} where p.id = ${want.id} and p.status = 'published' and p.archived_at is null`;
  if (!pkg || pkg.shopSlug !== input.shop) fail(404, 'unknown_package');
  if (want.day && (want.day < input.from || want.day > input.to)) fail(422, 'package_day_outside', { from: input.from, to: input.to });
  const [trip] = await tx`${TRIP_SQL(tx)} where t.id = ${pkg.tripId} and t.status = 'published' and t.archived_at is null`;
  if (!trip) fail(409, 'package_trip_gone');
  const { total } = partyPrice(trip, want.adults, want.children || 0);
  return { pkg, trip, tripTotal: total };
}

const text = (max) => z.string().trim().max(max).optional().nullable().transform((x) => x || null);
const PackageIn = z.object({
  trip: uuid, model: z.string().trim().min(1).max(30),
  minDays: z.number().int().min(L.minDays[0]).max(L.minDays[1]),
  offType: z.enum(['baht', 'percent']), offValue: z.number().int().positive(),   // whole baht, or a whole %
  titleTh: text(120), titleEn: text(120),
  rowVersion: z.number().int().optional(),
}).superRefine((p, ctx) => {
  if (p.offType === 'percent' && (p.offValue < L.percent[0] || p.offValue > L.percent[1])) ctx.addIssue({ code: 'custom', path: ['offValue'], message: 'percent' });
  if (p.offType === 'baht' && p.offValue > L.baht[1]) ctx.addIssue({ code: 'custom', path: ['offValue'], message: 'too_big' });
  for (const k of ['titleTh', 'titleEn']) if (p[k] && p[k].length < 5) ctx.addIssue({ code: 'custom', path: [k], message: 'too_short' });
});
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);

export function packageRoutes(sql, { storage = null } = {}) {
  const r = new Hono();
  const anyone = (c, fn) => withCtx(sql, { userId: c.get('userId') }, fn);
  /* the shop: X-Shop-Id like server/routes/partner.js · owners and managers write, every member reads */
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
  const audit = (tx, c, action, id, before, after) => tx`
    insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, program_name)
    values (${c.get('shopId')}, ${c.get('userId')}, ${action}, 'tour.packages', ${String(id)}, 'normal',
            ${before ? tx.json(before) : null}, ${after ? tx.json(after) : null}, 'api:partner')`;
  const mineBy = async (tx, c, id) => {
    const [p] = await tx`${PACKAGE_SQL(tx)} where p.id = ${id} and p.shop_id = ${c.get('shopId')} and p.archived_at is null`;
    return p || fail(404, 'not_found');
  };
  const outMine = async (tx, c, p) => packageOut(p, (await tripsOf(tx, [p], { mine: true })).get(p.tripId), storage, { mine: true });

  /* ---------- anyone ---------- */
  r.get('/packages', (c) => anyone(c, async (tx) => {
    const q = parse(z.object({ city: z.string().regex(/^[a-z0-9-]{1,60}$/).optional(), shop: slug.optional() }), c.req.query());
    const rows = await tx`${PACKAGE_SQL(tx)} where p.status = 'published' and p.archived_at is null and s.status = 'active'
      ${q.city ? tx`and (ci.code = ${q.city} or ci.slug = ${q.city})` : tx``} ${q.shop ? tx`and s.slug = ${q.shop}` : tx``}
      order by p.verified_at desc nulls last, p.created_at desc limit 200`;
    const trips = await tripsOf(tx, rows);
    const feeAt = await feeQuoter(tx, c.get('userId'));   // one read for them all
    /* a signed-in traveller's fees are their own (lower where they rented before) */
    c.header('cache-control', 'no-store'); c.header('vary', 'Cookie, Authorization', { append: true });
    return c.json({ packages: rows.filter((p) => p.perDay != null && trips.has(p.tripId)).map((p) => {
      const out = packageOut(p, trips.get(p.tripId), storage);
      const rent = out.perDay * out.minDays;   // payWas: the bike and the trip booked apart, the fee on the rent as it is then
      return { ...out, bookingFee: feeAt(p.shopId, leastRent(out)).bookingFee, payWas: feeAt(p.shopId, rent).payTotal + out.trip.adultPrice };
    }) });
  }));

  /* ---------- the shop ---------- */
  /** the money check: a whole %, or a baht discount, at most pricing.package_max_discount of the full price at the minimum */
  const check = async (tx, c, input, selfId = null) => {
    const [trip] = await tx`select id, slug, pricing, adult_price, status from tour.trips where id = ${input.trip} and shop_id = ${c.get('shopId')} and archived_at is null`;
    if (!trip || trip.status === 'withdrawn') fail(422, 'unknown_trip');
    const [bike] = await tx`select m.id, m.code, min(f.base_price_per_day) as per_day from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
                            where f.shop_id = ${c.get('shopId')} and m.code = ${input.model} and f.archived_at is null group by m.id`;
    if (!bike) fail(422, 'unknown_model', { model: input.model });
    const max = Number((await settingsOf(tx))['pricing.package_max_discount']);
    const full = Number(bike.perDay) * input.minDays + Number(trip.adultPrice);
    const off = input.offType === 'baht' ? input.offValue * 100 : Math.round((full * input.offValue) / 100);
    if (off > Math.floor(full * max)) fail(422, 'discount_too_big', { max: Math.round(max * 100), full });
    const [twin] = await tx`select id from tour.packages where shop_id = ${c.get('shopId')} and trip_id = ${trip.id} and bike_model_id = ${bike.id}
                              and status <> 'withdrawn' and archived_at is null ${selfId ? tx`and id <> ${selfId}` : tx``}`;
    if (twin) fail(409, 'package_exists');
    return { trip, bike, cols: { trip_id: trip.id, bike_model_id: bike.id, min_days: input.minDays, discount_type: input.offType,
      discount_value: input.offType === 'baht' ? input.offValue * 100 : input.offValue, title_th: input.titleTh, title_en: input.titleTh ? input.titleEn : null } };
  };

  r.get('/partner/packages', (c) => asShop(c, async (tx) => {
    const sid = c.get('shopId');
    const [rows, counts, bikes, trips, settings] = await Promise.all([
      tx`${PACKAGE_SQL(tx)} where p.shop_id = ${sid} and p.archived_at is null and p.status <> 'withdrawn' order by p.created_at desc`,
      tx`select package_id, count(*) filter (where status <> 'cancelled' and not unconfirmed)::int as booked, coalesce(sum(package_discount) filter (where status <> 'cancelled' and not unconfirmed), 0)::bigint as given
         from booking.bookings where shop_id = ${sid} and package_id is not null group by package_id`,
      tx`select m.code as model, m.name, min(f.base_price_per_day) as per_day, sum(f.units)::int as units from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
         where f.shop_id = ${sid} and f.archived_at is null group by m.id order by min(f.base_price_per_day), m.name`,
      tx`select id, slug, title_th, title_en, pricing, adult_price, status from tour.trips where shop_id = ${sid} and archived_at is null and status <> 'withdrawn' order by created_at desc`,
      settingsOf(tx),
    ]);
    const tripMap = await tripsOf(tx, rows, { mine: true });
    return c.json({
      packages: rows.map((p) => packageOut(p, tripMap.get(p.tripId), storage, { mine: true, counts: counts.find((x) => x.packageId === p.id) })),
      bikes: bikes.map((b) => ({ model: b.model, name: b.name, perDay: Number(b.perDay), units: b.units })),
      trips: trips.map((t) => ({ uuid: t.id, id: t.slug, title: { th: t.titleTh, en: t.titleEn || '' }, pricing: t.pricing, adultPrice: Number(t.adultPrice), status: t.status })),
      needsReview: settings['review.packages'] !== false, maxDiscount: Number(settings['pricing.package_max_discount']),
    });
  }));

  r.post('/partner/packages', async (c) => {
    const input = parse(PackageIn, await body(c));
    return asShop(c, async (tx) => {
      const [{ n, all }] = await tx`select count(*) filter (where status = 'pending')::int as n, count(*) filter (where status <> 'withdrawn')::int as all
                                     from tour.packages where shop_id = ${c.get('shopId')} and archived_at is null`;
      if (n >= L.pendingMax) fail(429, 'too_many_pending');
      if (all >= L.perShop) fail(429, 'too_many_packages');
      const { trip, cols } = await check(tx, c, input);
      let s = slugify(`${input.model}-${trip.slug}`) || `package-${randomUUID().slice(0, 8)}`;
      if ((await tx`select 1 from tour.packages where shop_id = ${c.get('shopId')} and slug = ${s}`).length) s = `${s.slice(0, 70)}-${randomUUID().slice(0, 4)}`;
      const [{ need }] = await tx`select tour.packages_need_review() as need`;   // the trigger decides too; the row has to say the same
      const [p] = await tx`insert into tour.packages ${tx({ ...cols, shop_id: c.get('shopId'), slug: s, status: need ? 'pending' : 'published' })} returning id, status`;
      await audit(tx, c, 'package.create', p.id, null, { slug: s, status: p.status });
      return c.json({ package: await outMine(tx, c, await mineBy(tx, c, p.id)) }, 201);
    }, { write: true });
  });

  r.put('/partner/packages/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(PackageIn, await body(c));
    return asShop(c, async (tx) => {
      const before = await mineBy(tx, c, id);
      if (before.status === 'withdrawn') fail(409, 'withdrawn');
      if (input.rowVersion != null && input.rowVersion !== before.rowVersion) fail(409, 'changed_elsewhere');
      const { cols } = await check(tx, c, input, id);
      await tx`update tour.packages set ${tx(cols)} where id = ${id}`;   // a change sends it back to the team, or keeps it on (tour.guard_package)
      const after = await mineBy(tx, c, id);
      await audit(tx, c, 'package.update', id, { status: before.status }, { status: after.status });
      return c.json({ package: await outMine(tx, c, after) });
    }, { write: true });
  });

  r.post('/partner/packages/:id/status', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const { status } = parse(z.object({ status: z.enum(['published', 'paused', 'withdrawn']) }), await body(c));
    return asShop(c, async (tx) => {
      const before = await mineBy(tx, c, id);
      await tx`update tour.packages set status = ${status} where id = ${id}`;   // tour.guard_package says which moves a shop may make (bad_status)
      await audit(tx, c, `package.${status}`, id, { status: before.status }, { status });
      return c.json({ package: status === 'withdrawn' ? null : await outMine(tx, c, await mineBy(tx, c, id)) });
    }, { write: true });
  });

  return r;
}
