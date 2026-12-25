/* The back office's check of the trips shops sell (tour.trips, 0024_tours.sql; the shop side is server/routes/tours.js).
     GET /tours?status=pending|published|rejected|paused|all   waiting ones oldest first, the others newest first
     PUT /tours/:id { decision: published | rejected, note }   publish, say why not (note to the shop, required),
                                                              or take a published or paused one down (rejected)
   What to check: the trip is real and legal (a licensed operator for boats and dives), the price is the whole price
   (fees paid on the day named in "not included"), and the words and photos match. Every decision goes into
   sys.audit_log in the same transaction, and the shop's owners and managers hear about it in their bell.
   Packages (a bike + a trip of the shop at a discount, 0026_packages.sql) the same way:
     GET /packages?status=pending|published|rejected|paused|all    PUT /packages/:id { decision, note }
   What to check: the discount is real (not a price raised first) and the trip is one the team passed. Whether a new one
   waits at all is review.packages in ตั้งค่า. */
import { z } from 'zod';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { mediaUrl } from '../lib/storage.js';
import { packageOff } from '../../src/data/tours.js';
import { choicesOf, nameNow } from '../lib/choices.js';

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) });

export function mountTours(r, { db, as, audit, storage = null }) {
  r.get('/tours', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ status: z.enum(['pending', 'published', 'rejected', 'paused', 'all']).default('pending') }), c.req.query());
    const where = q.status === 'all' ? tx`t.status <> 'withdrawn'` : tx`t.status = ${q.status}`;
    const rows = await tx`
      select t.id, t.slug, t.category, t.title_th, t.title_en, t.summary_th, t.summary_en, t.itinerary, t.includes_th, t.excludes_th,
             t.pricing, t.adult_price, t.child_price, t.child_min_age, t.child_max_age, t.min_age, t.group_max, t.seats, t.duration_minutes,
             t.meeting_point_th, t.pickup, t.pickup_note_th, t.cancel_hours, t.photos, t.status, t.review_note, t.verified_at as reviewed_at, t.created_at, t.updated_at,
             ci.code as city_code, ci.name_th as city, s.id as shop_id, s.slug as shop_slug, s.name_th as shop, u.display_name as author, rv.display_name as reviewed_by,
             coalesce((select json_agg(json_build_object('start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'), 'days', d.weekdays,
                        'label', d.label_th, 'seats', d.seats) order by d.start_time) from tour.departures d where d.trip_id = t.id and d.archived_at is null), '[]') as departures
      from tour.trips t join shop.shops s on s.id = t.shop_id join catalog.cities ci on ci.id = t.city_id
      left join core.users u on u.id = t.created_by left join core.users rv on rv.id = t.verified_by
      where t.archived_at is null and ${where}
      order by ${q.status === 'pending' ? tx`coalesce(t.updated_at, t.created_at) asc` : tx`coalesce(t.verified_at, t.created_at) desc`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from tour.trips t where t.archived_at is null and ${where}`;
    const [{ pending }] = await tx`select count(*)::int as pending from tour.trips where status = 'pending' and archived_at is null`;
    return c.json({ tours: rows.map((t) => ({ ...t, adultPrice: Number(t.adultPrice), childPrice: t.childPrice == null ? null : Number(t.childPrice),
      photos: (t.photos || []).map((k) => mediaUrl(storage, k)) })), total, pending });
  }));

  r.put('/tours/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ decision: z.enum(['published', 'rejected']), note: z.string().trim().max(1000).optional() }), await body(c));
    if (input.decision === 'rejected' && (input.note?.length ?? 0) < 5) fail(422, 'note_required');
    return as(db, c, async (tx) => {
      const [t] = await tx`select t.id, t.shop_id, t.status, t.title_th, t.title_en, t.category, s.name_th as shop, s.name_th, s.name_en, s.language from tour.trips t join shop.shops s on s.id = t.shop_id
                           where t.id = ${id} and t.archived_at is null for update of t`;
      if (!t) fail(404, 'not_found');
      const allowed = input.decision === 'published' ? ['pending'] : ['pending', 'published', 'paused'];
      if (!allowed.includes(t.status)) fail(409, 'not_pending', { status: t.status });
      const [after] = await tx`update tour.trips set status = ${input.decision}, review_note = ${input.note || null},
                                 verified_by = ${c.get('userId')}, verified_at = now() where id = ${id} returning id, status, verified_at as reviewed_at`;
      await audit(tx, c, { shopId: t.shopId, action: input.decision === 'published' ? 'tour.publish' : t.status === 'pending' ? 'tour.reject' : 'tour.unpublish',
        entityType: 'tour.trips', entityId: id, before: { status: t.status }, after: { status: after.status }, why: input.note ? input.note.slice(0, 300) : null });
      const bell = input.decision === 'published'
        ? inShopsLanguage(t, { th: { title: `ทริป "${t.titleTh}" ขึ้นเว็บแล้ว`, body: `${(await choicesOf(tx)) && nameNow('tour_category', t.category)} · ลูกค้าจองได้ในคู่มือจุดหมาย หน้าร้าน และตอนจองรถ` },
          en: { title: `Your trip "${t.titleEn || t.titleTh}" is on the site`, body: `${nameNow('tour_category', t.category, 'en')} · Customers can book it from the destination guide, your shop page and when booking a bike` } })
        : { title: inShopsLanguage(t, { th: t.status === 'pending' ? `ทริป "${t.titleTh}" ยังไม่ผ่านการตรวจ` : `ทีมงานเอาทริป "${t.titleTh}" ออกจากเว็บ`,
          en: t.status === 'pending' ? `Your trip "${t.titleEn || t.titleTh}" was not approved yet` : `Our team took your trip "${t.titleEn || t.titleTh}" off the site` }), body: input.note.slice(0, 300) };
      await tx`insert into core.notifications (user_id, shop_id, kind, title, body, link)
               select m.user_id, m.shop_id, 'system', ${bell.title}, ${bell.body}, '/partner/#/tours' from shop.shop_members m join core.users u on u.id = m.user_id
               where m.shop_id = ${t.shopId} and m.role in ('owner', 'manager') and m.archived_at is null and u.archived_at is null`;
      return c.json({ tour: after });
    });
  });

  /* ---------- packages ---------- */
  r.get('/packages', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ status: z.enum(['pending', 'published', 'rejected', 'paused', 'all']).default('pending') }), c.req.query());
    const where = q.status === 'all' ? tx`p.status <> 'withdrawn'` : tx`p.status = ${q.status}`;
    const rows = await tx`
      select p.id, p.slug, p.min_days, p.discount_type, p.discount_value, p.title_th, p.title_en, p.status, p.review_note, p.verified_at as reviewed_at, p.created_at, p.updated_at,
             m.code as model, m.name as model_name, t.id as trip_id, t.slug as trip_slug, t.title_th as trip_title, t.category, t.pricing, t.adult_price, t.status as trip_status, t.photos,
             ci.code as city_code, ci.name_th as city, s.id as shop_id, s.slug as shop_slug, s.name_th as shop, u.display_name as author, rv.display_name as reviewed_by,
             (select min(f.base_price_per_day) from shop.fleet_lines f where f.shop_id = p.shop_id and f.bike_model_id = p.bike_model_id and f.archived_at is null) as per_day,
             (select count(*)::int from booking.bookings bb where bb.package_id = p.id and bb.status <> 'cancelled' and not bb.unconfirmed) as booked
      from tour.packages p join tour.trips t on t.id = p.trip_id join catalog.bike_models m on m.id = p.bike_model_id
      join shop.shops s on s.id = p.shop_id join catalog.cities ci on ci.id = s.city_id
      left join core.users u on u.id = p.created_by left join core.users rv on rv.id = p.verified_by
      where p.archived_at is null and ${where}
      order by ${q.status === 'pending' ? tx`coalesce(p.updated_at, p.created_at) asc` : tx`coalesce(p.verified_at, p.created_at) desc`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from tour.packages p where p.archived_at is null and ${where}`;
    const [{ pending }] = await tx`select count(*)::int as pending from tour.packages where status = 'pending' and archived_at is null`;
    return c.json({ packages: rows.map((p) => {
      const perDay = p.perDay == null ? null : Number(p.perDay), full = perDay == null ? null : perDay * p.minDays + Number(p.adultPrice);
      const off = full == null ? null : packageOff({ type: p.discountType, value: Number(p.discountValue) }, perDay * p.minDays, Number(p.adultPrice), 100);
      return { ...p, discountValue: Number(p.discountValue), adultPrice: Number(p.adultPrice), perDay, full, off, photos: (p.photos || []).map((k) => mediaUrl(storage, k)) };
    }), total, pending });
  }));

  r.put('/packages/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ decision: z.enum(['published', 'rejected']), note: z.string().trim().max(1000).optional() }), await body(c));
    if (input.decision === 'rejected' && (input.note?.length ?? 0) < 5) fail(422, 'note_required');
    return as(db, c, async (tx) => {
      const [p] = await tx`select p.id, p.shop_id, p.status, coalesce(p.title_th, m.name || ' + ' || t.title_th) as title,
                             coalesce(nullif(p.title_en, ''), m.name || ' + ' || coalesce(nullif(t.title_en, ''), t.title_th)) as title_en, t.status as trip_status,
                             (select s.language from shop.shops s where s.id = p.shop_id) as language
                           from tour.packages p join tour.trips t on t.id = p.trip_id join catalog.bike_models m on m.id = p.bike_model_id
                           where p.id = ${id} and p.archived_at is null for update of p`;
      if (!p) fail(404, 'not_found');
      const allowed = input.decision === 'published' ? ['pending'] : ['pending', 'published', 'paused'];
      if (!allowed.includes(p.status)) fail(409, 'not_pending', { status: p.status });
      if (input.decision === 'published' && p.tripStatus !== 'published') fail(409, 'trip_not_published');   // the trip first: a package shows only with it
      const [after] = await tx`update tour.packages set status = ${input.decision}, review_note = ${input.note || null},
                                 verified_by = ${c.get('userId')}, verified_at = now() where id = ${id} returning id, status, verified_at as reviewed_at`;
      await audit(tx, c, { shopId: p.shopId, action: input.decision === 'published' ? 'package.publish' : p.status === 'pending' ? 'package.reject' : 'package.unpublish',
        entityType: 'tour.packages', entityId: id, before: { status: p.status }, after: { status: after.status }, why: input.note ? input.note.slice(0, 300) : null });
      const bell = input.decision === 'published'
        ? inShopsLanguage(p, { th: { title: `แพ็กเกจ "${p.title}" ขึ้นเว็บแล้ว`, body: 'ลูกค้าจองรถกับทริปพร้อมกันได้ในหน้ากิจกรรมและหน้าร้าน' },
          en: { title: `Your package "${p.titleEn}" is on the site`, body: 'Customers can book the bike and the trip together from the activities page and your shop page' } })
        : { title: inShopsLanguage(p, { th: p.status === 'pending' ? `แพ็กเกจ "${p.title}" ยังไม่ผ่านการตรวจ` : `ทีมงานเอาแพ็กเกจ "${p.title}" ออกจากเว็บ`,
          en: p.status === 'pending' ? `Your package "${p.titleEn}" was not approved yet` : `Our team took your package "${p.titleEn}" off the site` }), body: input.note.slice(0, 300) };
      await tx`insert into core.notifications (user_id, shop_id, kind, title, body, link)
               select m.user_id, m.shop_id, 'system', ${bell.title}, ${bell.body}, '/partner/#/tours/packages' from shop.shop_members m join core.users u on u.id = m.user_id
               where m.shop_id = ${p.shopId} and m.role in ('owner', 'manager') and m.archived_at is null and u.archived_at is null`;
      return c.json({ package: after });
    });
  });
}
