/* Trips and activities shops sell (0024_tours.sql): snorkelling, dives, island boats, fishing, trips on land.
   The traveller books a departure on a day and pays the organiser on the day (no online payment yet); the PIN shown once
   after booking (and in the email) is what they give at the boat.
     anyone      GET  /api/tours?city=&shop=&category=          published trips of a destination or a shop
                 GET  /api/tours/:city/:slug                    one trip with its departures
                 GET  /api/tours/:city/:slug/days?from=&to=     seats left per departure per day (62 days at most)
     traveller   POST /api/tour-bookings                        book (optionally with a bike booking: bikeRef)
                 GET  /api/me/tour-bookings                     their trip bookings
                 GET  /api/tour-bookings/:ref                   one of them
                 POST /api/tour-bookings/:ref/cancel            free until free_cancel_until, then only the organiser can
     the shop    GET/POST /api/partner/tours, PUT /api/partner/tours/:id, POST /api/partner/tours/:id/status
                 POST/DELETE /api/partner/tours/:id/photos[/:n]  photos (cleaned like the shop's photos)
                 GET  /api/partner/tour-bookings?day=            the day's departures with their bookings
                 POST /api/partner/tour-bookings/:ref/check-pin, /attended, /no-show
                 POST /api/partner/tour-departures/:id/close, /open   close a departure on a day (bad weather): its
                      bookings are cancelled, the travellers get an email and a bell
   A new trip and every change to what a published trip says waits for the team (server/admin/tours.js; the trigger
   tour.guard_trip sends it back to pending). Prices out of here are satang, like the rest of the API. */
import { randomUUID } from 'node:crypto';
import { hashPin, pinError, tryPin } from '../lib/pin.js';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { notAPart } from '../lib/rental-parts.js';
import { fail } from '../lib/errors.js';
import { needFresh } from '../lib/reauth.js';
import { body, day, guestName, note as cleanText, parse, phone, ref, slug, time, todayTh, userId, uuid } from '../lib/http.js';
import { newPin, newRef } from '../lib/pricing.js';
import { mediaUrl } from '../lib/storage.js';
import { cleanPhoto, MAX_UPLOAD } from '../lib/images.js';
import { contactShown, forShop, guestForShop, shopContactOf } from '../lib/contact.js';
import { MOVED_AWAY } from '../lib/booking-fields.js';
import { settingsOf } from '../lib/settings.js';
import { shortName, teamBell } from '../lib/shop-bell.js';
import { when as whenIn } from '../lib/notify.js';
import { TOUR_LIMITS as L } from '../../src/data/tours.js';
import { hideContacts, publicText, shownName } from '../lib/shop-text.js';
import { keepKey, keyOf, madeBefore } from '../lib/request-key.js';
import { mustChoose } from '../lib/choices.js';   // trip categories: catalog.choices 'tour_category' (0062)

const CITY = '[a-z0-9-]{1,60}';
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const WHEN = new Intl.DateTimeFormat('th-TH', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const when = (d) => `${WHEN.format(new Date(d))} น.`;

/* ---------- reading trips ---------- */
export const TRIP_SQL = (tx) => tx`
  select t.*, ci.code as city_code, ci.slug as city_slug, s.slug as shop_slug, s.name_th as shop_name_th, s.name_en as shop_name_en, s.phone as shop_phone,
         coalesce((select json_agg(json_build_object('id', d.id, 'start', to_char(d.start_time, 'HH24:MI'), 'end', to_char(d.end_time, 'HH24:MI'),
                    'days', d.weekdays, 'labelTh', d.label_th, 'labelEn', d.label_en, 'seats', d.seats) order by d.start_time)
                   from tour.departures d where d.trip_id = t.id and d.archived_at is null), '[]') as departures
  from tour.trips t join catalog.cities ci on ci.id = t.city_id join shop.shops s on s.id = t.shop_id`;

/** a trip as the pages show it (the same shape as SAMPLE_TOURS in src/data/tours.js, with prices in satang) */
export const tripOut = (t, storage, { mine = false } = {}) => ({
  id: t.slug, uuid: mine ? t.id : undefined, city: t.cityCode, citySlug: t.citySlug, category: t.category,
  shopId: t.shopSlug, shop: { slug: t.shopSlug, name: { th: t.shopNameTh, en: t.shopNameEn || t.shopNameTh } },
  title: { th: t.titleTh, en: t.titleEn || '' }, summary: { th: t.summaryTh || '', en: t.summaryEn || '' }, itinerary: t.itinerary || [],
  includes: { th: t.includesTh || '', en: t.includesEn || '' }, excludes: { th: t.excludesTh || '', en: t.excludesEn || '' },
  pricing: t.pricing, adultPrice: Number(t.adultPrice), childPrice: t.childPrice == null ? null : Number(t.childPrice),
  childAges: t.childMinAge == null ? null : [t.childMinAge, t.childMaxAge], minAge: t.minAge, groupMax: t.groupMax, seats: t.seats, minutes: t.durationMinutes,
  meeting: { th: t.meetingPointTh, en: t.meetingPointEn || '' }, pickup: t.pickup, pickupNote: { th: t.pickupNoteTh || '', en: t.pickupNoteEn || '' },
  cancelHours: t.cancelHours, photos: (t.photos || []).map((k) => mediaUrl(storage, k)), photoKeys: mine ? t.photos : undefined,
  departures: (t.departures || []).map((d) => ({ id: d.id, start: d.start, end: d.end, days: d.days, label: { th: d.labelTh || '', en: d.labelEn || '' }, seats: d.seats })),
  ...(mine ? { status: t.status, reviewNote: t.reviewNote, reviewedAt: t.verifiedAt, createdAt: t.createdAt, rowVersion: t.rowVersion } : {}),
});

/** seats left per departure on each day from..to that is not over (an hour before it leaves at the latest) */
export const daysOf = (tx, tripId, from, to) => tx`
  select g.day::date::text as day, d.id as departure_id, to_char(d.start_time, 'HH24:MI') as start,
         greatest(0, coalesce(d.seats, t.seats) - coalesce(dd.seats_sold, 0)) as seats_left, dd.closed_at is not null as closed, dd.close_reason
  from tour.trips t join tour.departures d on d.trip_id = t.id and d.archived_at is null
  cross join generate_series(${from}::date, ${to}::date, interval '1 day') g(day)
  left join tour.departure_days dd on dd.departure_id = d.id and dd.day = g.day::date
  where t.id = ${tripId} and extract(dow from g.day)::smallint = any (d.weekdays)
    and ((g.day::date + d.start_time) at time zone 'Asia/Bangkok') > now() + interval '1 hour'
  order by g.day, d.start_time`;

/* ---------- a booking as the traveller and the shop see it ---------- */
const BOOKING_SQL = (tx) => tx`
  select b.*, t.slug as trip_slug, t.title_th, t.title_en, t.category, t.pricing, t.meeting_point_th, t.meeting_point_en, t.duration_minutes, t.photos,
         ci.code as city_code, s.slug as shop_slug, s.name_th as shop_name_th, s.name_en as shop_name_en, s.phone as shop_phone,
         s.email as shop_email, s.line_contact as shop_line, s.facebook_url as shop_facebook, s.instagram_url as shop_instagram, s.tiktok_url as shop_tiktok,
         to_char(d.start_time, 'HH24:MI') as start, to_char(d.end_time, 'HH24:MI') as end_time, d.label_th, d.label_en,
         (select bb.ref_no from booking.bookings bb where bb.id = b.bike_booking_id) as bike_ref,
         coalesce((select bb.package_discount > 0 from booking.bookings bb join tour.packages p on p.id = bb.package_id where bb.id = b.bike_booking_id and p.trip_id = b.trip_id), false) as in_package,   -- the trip of a package (0026), not another trip booked with the bike
         coalesce((select bb.moved_to_booking_id is not null and bb.cancel_reason = b.cancel_reason from booking.bookings bb where bb.id = b.bike_booking_id), false) as bike_moved   -- ended with its bike, by the move to another shop
  from tour.bookings b join tour.trips t on t.id = b.trip_id join tour.departures d on d.id = b.departure_id
  join catalog.cities ci on ci.id = t.city_id join shop.shops s on s.id = b.shop_id`;
const bookingOut = (b, storage, how = {}) => (how.shop || contactShown(b) ? bookingShape(b, storage, how) : { ...publicText(bookingShape(b, storage, how)), note: b.note, ...(b.cancelledBy === 'shop' && { cancelReason: hideContacts(b.cancelReason) }) });   // not paid for, cancelled, not there: nothing to reach the shop by, as on its page
const guestOf = (b) => ({ firstName: b.firstName, lastName: b.lastName, email: b.email, phone: b.phone, countryCode: b.countryCode });
/** what the shop may read of who comes: with their email and phone until a week after the trip, not when it is cancelled or nobody came */
const tripForShop = (b) => {
  const x = forShop({ status: b.status === 'attended' ? 'returned' : b.status, unconfirmed: b.unconfirmed, guest: b.status === 'confirmed' ? guestForShop(guestOf(b), b.startAt || b.day) : guestOf(b),
    returnedAt: b.startAt || b.day, deliveryAddress: b.pickupAddress, specialRequest: b.note });
  return { guest: x.guest, pickupAddress: x.deliveryAddress, note: x.specialRequest };
};
/** why a trip was cancelled, as its organiser reads it: gone with a bike booking moved to another shop, not which shop (lib/booking-fields.js) */
const reasonForShop = (b, lang = 'th') => (b.bikeMoved ? MOVED_AWAY[lang === 'en' ? 'en' : 'th'] : b.cancelReason);
const bookingShape = (b, storage, { shop = false } = {}) => ({
  ref: b.refNo, status: b.status, day: typeof b.day === 'string' ? b.day : new Date(b.day).toISOString().slice(0, 10), start: b.start, end: b.endTime, startAt: b.startAt,
  trip: { id: b.tripSlug, city: b.cityCode, category: b.category, pricing: b.pricing, title: { th: b.titleTh, en: b.titleEn || '' },
    meeting: { th: b.meetingPointTh, en: b.meetingPointEn || '' }, minutes: b.durationMinutes, photo: b.photos?.[0] ? mediaUrl(storage, b.photos[0]) : null },
  label: { th: b.labelTh || '', en: b.labelEn || '' },
  shop: { slug: b.shopSlug, name: { th: b.shopNameTh, en: b.shopNameEn || b.shopNameTh }, phone: contactShown(b) ? b.shopPhone : null, contact: shopContactOf(b) },   // not before its bike booking is paid (spec 3.5)
  adults: b.adults, children: b.children, units: b.units, adultPrice: Number(b.adultPrice), childPrice: b.childPrice == null ? null : Number(b.childPrice), total: Number(b.totalAmount),
  ...(shop ? tripForShop(b) : { guest: guestOf(b), pickupAddress: b.pickupAddress, note: b.note }), freeCancelUntil: b.freeCancelUntil, bikeRef: b.bikeRef, inPackage: !!b.inPackage,
  cancelledAt: b.cancelledAt, cancelledBy: b.cancelledBy, cancelReason: shop ? reasonForShop(b) : b.cancelReason, attendedAt: b.attendedAt, createdAt: b.createdAt,
  ...(shop ? { departureId: b.departureId } : {}),
});

/** what the trip emails need (server/messages.js), in the reader's language */
const mailOf = (b, lang, extra = {}) => {
  const en = lang === 'en';
  return { lang: en ? 'en' : 'th', ref: b.refNo, name: b.firstName, title: (en && b.titleEn) || b.titleTh, category: b.category,
    shop: { name: (en && b.shopNameEn) || b.shopNameTh, phone: contactShown(b) ? b.shopPhone : null, contact: shopContactOf(b) }, startAt: b.startAt, start: b.start, end: b.endTime,
    label: (en ? b.labelEn : b.labelTh) || null, meeting: (en && b.meetingPointEn) || b.meetingPointTh, pickupAddress: b.pickupAddress, note: b.note,
    adults: b.adults, children: b.children, pricing: b.pricing, total: Number(b.totalAmount), freeCancelUntil: b.freeCancelUntil,
    cancelledBy: b.cancelledBy, cancelReason: b.cancelReason, ...extra };
};
const shopMailExtra = (b, lang) => { const { guest: g, pickupAddress, note } = tripForShop(b); return { guest: { name: `${b.firstName} ${b.lastName}`.trim(), email: g.email, phone: g.phone, country: b.countryCode }, pickupAddress, note, cancelReason: reasonForShop(b, lang) }; };

/* ---------- what the shop writes ---------- */
const text = (max) => z.string().trim().max(max).optional().transform((x) => x || null);
/* what a traveller writes for the organiser: no control characters or invisible direction marks (lib/http.js note, FIX-30) */
const guestText = (max) => cleanText(max).optional().transform((x) => x || null);
const baht = z.number().min(L.price[0]).max(L.price[1]);
const DepartureIn = z.object({
  id: uuid.optional(), start: time, end: time.optional().nullable(),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7), labelTh: text(60), labelEn: text(60),
  seats: z.number().int().min(L.seats[0]).max(L.seats[1]).optional().nullable(),
});
const TripIn = z.object({
  slug: slug.optional(),
  category: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/),
  titleTh: z.string().trim().min(L.title[0], 'too_short').max(L.title[1]), titleEn: text(L.title[1]),
  summaryTh: text(L.summary), summaryEn: text(L.summary),
  itinerary: z.array(z.object({ time: time.or(z.literal('')).default(''), th: z.string().trim().min(1).max(200), en: z.string().trim().max(200).default('') })).max(L.itinerary).default([]),
  includesTh: text(L.list), includesEn: text(L.list), excludesTh: text(L.list), excludesEn: text(L.list),
  pricing: z.enum(['person', 'group']).default('person'),
  adultPrice: baht, childPrice: baht.optional().nullable(), childMinAge: z.number().int().min(0).max(17).optional().nullable(), childMaxAge: z.number().int().min(0).max(17).optional().nullable(),
  minAge: z.number().int().min(0).max(99).optional().nullable(), groupMax: z.number().int().min(L.group[0]).max(L.group[1]).optional().nullable(),
  seats: z.number().int().min(L.seats[0]).max(L.seats[1]), minutes: z.number().int().min(L.minutes[0]).max(L.minutes[1]),
  meetingTh: z.string().trim().min(L.meeting[0]).max(L.meeting[1]), meetingEn: text(L.meeting[1]),
  pickup: z.boolean().default(false), pickupNoteTh: text(L.pickupNote), pickupNoteEn: text(L.pickupNote),
  cancelHours: z.number().int().min(L.cancelHours[0]).max(L.cancelHours[1]).default(24),
  departures: z.array(DepartureIn).min(1).max(8),
  rowVersion: z.number().int().optional(),
}).superRefine((t, ctx) => {
  if (t.pricing === 'group' && !t.groupMax) ctx.addIssue({ code: 'custom', path: ['groupMax'], message: 'required' });
  if (t.childPrice != null && (t.pricing === 'group' || t.childMinAge == null || t.childMaxAge == null || t.childMinAge > t.childMaxAge)) ctx.addIssue({ code: 'custom', path: ['childMinAge'], message: 'child_ages' });
});
/** the trip's columns from the form (satang, nulls where the kind of price does not use them) */
const columnsOf = (t) => ({
  category: t.category, title_th: t.titleTh, title_en: t.titleEn, summary_th: t.summaryTh, summary_en: t.summaryEn,
  itinerary: t.itinerary.map((x) => ({ time: x.time, th: x.th, en: x.en })),
  includes_th: t.includesTh, includes_en: t.includesEn, excludes_th: t.excludesTh, excludes_en: t.excludesEn,
  pricing: t.pricing, adult_price: Math.round(t.adultPrice * 100),
  child_price: t.pricing === 'person' && t.childPrice != null ? Math.round(t.childPrice * 100) : null,
  child_min_age: t.pricing === 'person' && t.childPrice != null ? t.childMinAge : null, child_max_age: t.pricing === 'person' && t.childPrice != null ? t.childMaxAge : null,
  min_age: t.minAge ?? null, group_max: t.pricing === 'group' ? t.groupMax : null, seats: t.seats, duration_minutes: t.minutes,
  meeting_point_th: t.meetingTh, meeting_point_en: t.meetingEn, pickup: t.pickup, pickup_note_th: t.pickup ? t.pickupNoteTh : null, pickup_note_en: t.pickup ? t.pickupNoteEn : null,
  cancel_hours: t.cancelHours,
});
const cols = (tx, t) => { const v = columnsOf(t); return { ...v, itinerary: tx.json(v.itinerary) }; };
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

const BookingIn = z.object({
  city: z.string().regex(new RegExp(`^${CITY}$`)), trip: slug, departureId: uuid, day,
  adults: z.number().int().min(0).max(60), children: z.number().int().min(0).max(60).default(0),
  guest: z.object({ firstName: guestName, lastName: guestName, email: z.string().trim().email().max(254),
    phone, countryCode: z.string().regex(/^[A-Z]{2}$/).optional().nullable() }),
  pickupAddress: guestText(300), note: guestText(500), bikeRef: ref.optional(),
});

/** a published trip by its destination (code or slug) and its slug, with its departures */
export const tripBy = async (tx, city, s) => (await tx`${TRIP_SQL(tx)} where (ci.code = ${city} or ci.slug = ${city}) and t.slug = ${s} and t.status = 'published' and t.archived_at is null`)[0];

/** what a party pays for a trip, worked out here and never taken from the page → { units (seats), total (satang) } */
export function partyPrice(t, adults, children = 0) {
  if (t.pricing === 'group') {
    if (adults + children < 1 || adults + children > t.groupMax) fail(422, 'group_size', { max: t.groupMax });
    return { units: 1, total: Number(t.adultPrice) };
  }
  if (adults < 1) fail(422, 'adult_needed');
  if (children > 0 && t.childPrice == null) fail(422, 'no_child_price');
  return { units: adults + children, total: adults * Number(t.adultPrice) + children * Number(t.childPrice || 0) };
}

/** a booked trip told to the traveller (email with its PIN, bell) and to the shop: when it is confirmed, never while the bike
    booking it came with waits for its payment */
export async function tellTourBooked(tx, id, pin) {
  const [b] = await tx`${BOOKING_SQL(tx)} where b.id = ${id}`;
  const [me] = await tx`select language from core.users where id = ${b.customerId}`;
  await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
           values ('email.tour_booked', 'tour.bookings', ${id}, ${tx.json({ ...mailOf(b, me?.language, { pin }), to: b.email })})`;
  const [shop] = await tx`select language from shop.shops where id = ${b.shopId}`;
  await tx`select tour.queue_shop_mail(${id}, 'email.shop_tour_booked', ${tx.json({ ...mailOf(b, shop?.language), ...shopMailExtra(b) })})`;
  await teamBell(tx, b.shopId, 'booking', `จองทริปใหม่ · ${shortName(b.firstName, b.lastName)}`,
    `${b.titleTh} · ${when(b.startAt)} · ${b.adults + (b.children || 0)} คน`, '/partner/#/tours/day', { event: 'tour_booked' });
  const en = me?.language === 'en';
  await tx`insert into core.notifications (user_id, kind, title, body, link, created_by)
           values (${b.customerId}, 'booking', ${en ? `Trip booked: ${b.titleEn || b.titleTh}` : `จองทริปแล้ว: ${b.titleTh}`},
                   ${en ? `${whenIn(b.startAt, en)} · ${shownName(b, en)} · Pay the organiser on the day` : `${when(b.startAt)} · ${shownName(b)} · จ่ายที่ผู้จัดวันเดินทาง`}, ${`#/tours/booking/${b.refNo}`}, ${b.customerId})`;
  return b;
}

/** The bike booking a trip is booked with, its row held so it is not paid or let go in between: the traveller's own, still
    on, and rented on the trip's day (bug ลค-12: the first and the last day count). → { id, held } */
async function bikeFor(tx, uid, refNo, tripDay) {
  const [b] = await tx`select id, status, unconfirmed, rental_id, to_char(pick_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as from, to_char(return_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as to
                       from booking.bookings where ref_no = ${refNo} and customer_id = ${uid} for update`;
  if (!b) fail(404, 'unknown_booking');
  notAPart(b);   // with the rental's first booking, on any day until the latest return
  const [{ open }] = b.unconfirmed ? await tx`select booking.hold_open(expires_at) as open from booking.booking_fees where booking_id = ${b.id}` : [{ open: true }];
  const status = b.status === 'awaiting_payment' && !open ? 'payment_expired' : b.status;
  if (!['awaiting_payment', 'confirmed', 'picked_up'].includes(status)) fail(409, 'booking_over', { status });
  if (tripDay < b.from || tripDay > b.to) fail(422, 'trip_outside_rental', { from: b.from, to: b.to });
  return { id: b.id, held: b.unconfirmed };
}

/** a trip booking as its traveller reads it, by its id */
export const tourBookingOut = async (tx, id, storage) => { const [b] = await tx`${BOOKING_SQL(tx)} where b.id = ${id}`; return b ? bookingOut(b, storage) : null; };

/** Book a departure in the caller's transaction (on its own, or with a bike booking: bikeId; a package books both in one):
    the seats for the whole party or nothing (sold_out / departure_closed), the emails and the traveller's bell.
    held: its bike booking waits for its payment, so this waits with it: the seats are taken, nobody is told, and there is no
    PIN yet (0088: confirmed or let go together).
    input: { departureId, day, adults, children, guest, pickupAddress, note } → { id, pin, b } */
export async function insertTourBooking(tx, uid, t, input, { bikeId = null, held = false } = {}) {
  /* blocked by the team (core.customer_blocks, 0055): no trips either, as no bikes (server/routes/customer.js) (QA M7) */
  const [blocked] = await tx`select 1 from core.customer_blocks where user_id = ${uid} and lifted_at is null and archived_at is null`;
  if (blocked) fail(403, 'customer_blocked');
  const today = todayTh();
  if (input.day < today || input.day > addDays(today, L.ahead)) fail(422, 'bad_day');
  const dep = t.departures.find((d) => d.id === input.departureId);
  if (!dep) fail(422, 'no_departure');
  const { units, total } = partyPrice(t, input.adults, input.children || 0);
  if (input.pickupAddress && !t.pickup) fail(422, 'no_pickup');
  const [{ startAt, ok }] = await tx`select ((${input.day}::date + ${dep.start}::time) at time zone 'Asia/Bangkok') as start_at,
                                            ((${input.day}::date + ${dep.start}::time) at time zone 'Asia/Bangkok') > now() + interval '1 hour' as ok`;
  if (!ok) fail(422, 'too_late');
  const pin = newPin();
  const freeUntil = new Date(new Date(startAt).getTime() - t.cancelHours * 36e5);
  let id;
  for (let tries = 0; !id; tries++) {
    try {
      [{ id }] = await tx`insert into tour.bookings (ref_no, pin_hash, trip_id, departure_id, shop_id, customer_id, bike_booking_id, day, start_at, adults, children, units,
                            adult_price, child_price, total_amount, first_name, last_name, email, phone, country_code, pickup_address, note, free_cancel_until, status, unconfirmed)
        values (${newRef()}, ${hashPin(pin)}, ${t.id}, ${dep.id}, ${t.shopId}, ${uid}, ${bikeId}, ${input.day}, ${startAt}, ${input.adults}, ${input.children || 0}, ${units},
                ${t.adultPrice}, ${t.childPrice}, ${total}, ${input.guest.firstName}, ${input.guest.lastName}, ${input.guest.email.toLowerCase()}, ${input.guest.phone},
                ${input.guest.countryCode || null}, ${input.pickupAddress || null}, ${input.note || null}, ${freeUntil}, ${held ? 'awaiting_payment' : 'confirmed'}, ${held}) returning id`;
    } catch (e) { if (e.code === '23505' && e.constraint_name === 'bookings_ref_no_key' && tries < 3) continue; throw e; }
  }
  await tx`select tour.take_seats(${id})`;   // seats for the whole party, or sold_out / departure_closed
  if (held) { const [b] = await tx`${BOOKING_SQL(tx)} where b.id = ${id}`; return { id, pin: null, b }; }
  const b = await tellTourBooked(tx, id, pin);
  return { id, pin, b };
}

/** The traveller cancelled the trip of a package (0026): without the trip there is no package, so the bike goes back to
    its full price, paid at the shop (the shop gave the discount for both). A departure the shop closed keeps it. */
export async function dropPackageDiscount(tx, tourBookingId) {
  const [bb] = await tx`select bb.id, bb.shop_id, bb.package_discount, bb.total_amount from booking.bookings bb join tour.bookings tb on tb.bike_booking_id = bb.id
                        join tour.packages p on p.id = bb.package_id and p.trip_id = tb.trip_id   -- only the package's own trip: another trip booked with the bike leaves the discount
                        where tb.id = ${tourBookingId} and bb.package_discount > 0 and bb.status = 'confirmed'`;
  if (!bb) return null;
  const total = Number(bb.totalAmount) + Number(bb.packageDiscount);
  await tx`update booking.bookings set discount_amount = discount_amount - ${bb.packageDiscount}, total_amount = ${total}, pay_at_shop_amount = ${total} - pay_now_amount,
             package_discount = 0, commission_amount = round(${total} * commission_rate), updated_by = app.user_id() where id = ${bb.id}`;
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
           values (${bb.shopId}, ${bb.id}, 'package_dropped', 'guest', ${tx.json({ packageDiscount: Number(bb.packageDiscount) })}, ${tx.json({ total })}, ${Number(bb.packageDiscount)})`;
  return bb.id;
}

/** a bike booking of a package was cancelled (by its traveller, by a move to another shop, by the shop or its system):
    the package's trip goes with it (0027), whatever its own free-cancellation time, and its seats go back. The traveller
    and the shop get the trip's cancellation email (the bike's comes from its own path); a cancellation by the shop also
    rings the traveller's bell (in the function, since the shop's system calls it as the worker, not as staff). Other trips booked with the bikes stay. → how many trip bookings were cancelled */
export async function cancelPackageTrip(tx, bikeBookingId, { by = 'guest', reason = null } = {}) {
  const rows = await tx`select tour.cancel_package_trip(${bikeBookingId}, ${by}, ${reason || 'ยกเลิกพร้อมการจองรถในแพ็กเกจ'}) as id`;
  for (const { id } of rows) {
    const [b] = await tx`${BOOKING_SQL(tx)} where b.id = ${id}`;
    const [{ lang }] = await tx`select tour.customer_language(${id}) as lang`;
    const [shop] = await tx`select language from shop.shops where id = ${b.shopId}`;
    await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.tour_cancelled', 'tour.bookings', ${id}, ${tx.json({ ...mailOf(b, lang, { withBike: true }), to: b.email })})`;
    await tx`select tour.queue_shop_mail(${id}, 'email.shop_tour_cancelled', ${tx.json({ ...mailOf(b, shop?.language, { withBike: true }), ...shopMailExtra(b, shop?.language) })})`;
  }
  return rows.length;
}

export function tourRoutes(sql, { storage = null, onQueued = () => {} } = {}) {
  const r = new Hono();
  const anyone = (c, fn) => withCtx(sql, { userId: c.get('userId') }, fn);
  const as = (c, fn) => withCtx(sql, { userId: userId(c) }, fn);

  /* ---------- anyone ---------- */
  r.get('/tours', (c) => anyone(c, async (tx) => {
    const q = parse(z.object({ city: z.string().regex(new RegExp(`^${CITY}$`)).optional(), shop: slug.optional(), category: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/).optional() }), c.req.query());
    if (!q.city && !q.shop) fail(422, 'city_or_shop');
    const rows = await tx`${TRIP_SQL(tx)} where t.status = 'published' and t.archived_at is null
      ${q.city ? tx`and (ci.code = ${q.city} or ci.slug = ${q.city})` : tx``} ${q.shop ? tx`and s.slug = ${q.shop}` : tx``} ${q.category ? tx`and t.category = ${q.category}` : tx``}
      order by t.verified_at desc nulls last, t.slug limit 100`;
    /* bookings made in the last 7 days (not cancelled): the activities page's "popular now" (src/apps/customer/pages/activities.js) */
    const week = rows.length ? await tx`select trip_id, count(*)::int as n from tour.bookings
      where trip_id in ${tx(rows.map((t) => t.id))} and status <> 'cancelled' and not unconfirmed and created_at > now() - interval '7 days' group by trip_id` : [];
    c.header('cache-control', 'public, max-age=60');
    return c.json({ tours: rows.map((t) => ({ ...tripOut(t, storage), bookedWeek: week.find((x) => x.tripId === t.id)?.n || 0 })) });
  }));

  r.get(`/tours/:city{${CITY}}/:slug`, (c) => anyone(c, async (tx) => {
    const t = await tripBy(tx, c.req.param('city'), parse(slug, c.req.param('slug')));
    if (!t) fail(404, 'not_found');
    c.header('cache-control', 'public, max-age=60');
    return c.json({ tour: tripOut(t, storage) });
  }));

  r.get(`/tours/:city{${CITY}}/:slug/days`, (c) => anyone(c, async (tx) => {
    const today = todayTh();
    const q = parse(z.object({ from: day.default(today), to: day.optional() }), c.req.query());
    const from = q.from < today ? today : q.from, last = addDays(today, L.ahead);
    const to = [q.to || addDays(from, 13), addDays(from, 61), last].sort()[0];
    const t = await tripBy(tx, c.req.param('city'), parse(slug, c.req.param('slug')));
    if (!t) fail(404, 'not_found');
    const rows = from > to ? [] : await daysOf(tx, t.id, from, to);
    const days = {};
    for (const x of rows) (days[x.day] ||= []).push({ departureId: x.departureId, start: x.start, left: x.seatsLeft, closed: x.closed });
    return c.json({ from, to, days });
  }));

  /* ---------- the traveller ---------- */
  r.post('/tour-bookings', async (c) => {
    const uid = userId(c);
    const input = parse(BookingIn, await body(c)), key = keyOf(c);
    const today = todayTh();
    if (input.day < today || input.day > addDays(today, L.ahead)) fail(422, 'bad_day');
    const res = await as(c, async (tx) => {
      const before = await madeBefore(tx, uid, key, input);   // sent again: the trip booking it made (bug ลค-08)
      if (before) {
        const [b] = before.tourBookingId ? await tx`${BOOKING_SQL(tx)} where b.id = ${before.tourBookingId}` : fail(409, 'request_key_used');
        return c.json({ booking: bookingOut(b, storage) }, 201);
      }
      const t = await tripBy(tx, input.city, input.trip);
      if (!t) fail(404, 'not_found');
      const bike = input.bikeRef ? await bikeFor(tx, uid, input.bikeRef, input.day) : null;
      const { id, b, pin } = await insertTourBooking(tx, uid, t, input, { bikeId: bike?.id ?? null, held: !!bike?.held });
      await keepKey(tx, uid, key, input, { tourBookingId: id });
      return c.json({ booking: { ...bookingOut(b, storage), ...(pin && { pin }) }, note: pin ? 'pin is shown once here, and in the confirmation email; only its hash is kept' : 'confirmed, with its PIN and email, when the bike booking is paid' }, 201);
    });
    onQueued();
    return res;
  });

  r.get('/me/tour-bookings', (c) => as(c, async (tx) => {
    const rows = await tx`${BOOKING_SQL(tx)} where b.customer_id = ${c.get('userId')} order by b.start_at desc limit 200`;
    return c.json({ bookings: rows.map((b) => bookingOut(b, storage)) });
  }));

  r.get('/tour-bookings/:ref', (c) => as(c, async (tx) => {
    const [b] = await tx`${BOOKING_SQL(tx)} where b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`;
    return b ? c.json({ booking: bookingOut(b, storage) }) : fail(404, 'unknown_booking');
  }));

  r.post('/tour-bookings/:ref/cancel', async (c) => {
    const res = await as(c, async (tx) => {
      const reason = parse(z.object({ reason: text(500) }), await c.req.json().catch(() => ({}))).reason;
      const [b] = await tx`select tb.id, tb.status, tb.unconfirmed, tb.free_cancel_until, tb.shop_id, tb.bike_booking_id,
          exists (select 1 from booking.bookings bb join tour.packages p on p.id = bb.package_id where bb.id = tb.bike_booking_id and p.trip_id = tb.trip_id) as of_package from tour.bookings tb where ref_no = ${parse(ref, c.req.param('ref'))} and customer_id = ${c.get('userId')}`;   // no FOR UPDATE: RLS would hide a booking past cancelling (only confirmed ones may change)
      if (!b) fail(404, 'unknown_booking');
      if (b.unconfirmed) {   // still waiting with its bike: the seats go back, nobody was told of it so nobody is now
        /* a package's trip goes with its bike: taking it off alone would change what is being paid for */
        if (b.status !== 'awaiting_payment' || b.ofPackage) fail(409, 'not_cancellable', { status: b.status });
        await tx`select id from booking.bookings where id = ${b.bikeBookingId} for update`;   // not while it is being paid or let go
        const [done] = await tx`update tour.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest', cancel_reason = ${reason} where id = ${b.id} and status = 'awaiting_payment' returning id`;
        if (!done) fail(409, 'not_cancellable');
        await tx`select tour.release_seats(${b.id})`;
        const [after] = await tx`${BOOKING_SQL(tx)} where b.id = ${b.id}`;
        return c.json({ booking: bookingOut(after, storage) });
      }
      if (b.status !== 'confirmed') fail(409, 'not_cancellable', { status: b.status });
      if (new Date(b.freeCancelUntil) <= new Date()) fail(409, 'too_late_to_cancel');
      const [done] = await tx`update tour.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest', cancel_reason = ${reason} where id = ${b.id} and status = 'confirmed' returning id`;
      if (!done) fail(409, 'not_cancellable');
      await tx`select tour.release_seats(${b.id})`;
      await dropPackageDiscount(tx, b.id);
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
               values (${b.shopId}, ${c.get('userId')}, 'tour_booking.cancel', 'tour.bookings', ${b.id}, 'normal', ${tx.json({ status: 'confirmed' })}, ${tx.json({ status: 'cancelled' })}, ${reason}, 'api:customer')`;
      const [after] = await tx`${BOOKING_SQL(tx)} where b.id = ${b.id}`;
      const [me] = await tx`select language from core.users where id = ${c.get('userId')}`;
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.tour_cancelled', 'tour.bookings', ${b.id}, ${tx.json({ ...mailOf(after, me?.language), to: after.email })})`;
      const [shop] = await tx`select language from shop.shops where id = ${b.shopId}`;
      await tx`select tour.queue_shop_mail(${b.id}, 'email.shop_tour_cancelled', ${tx.json({ ...mailOf(after, shop?.language), ...shopMailExtra(after) })})`;
      await teamBell(tx, b.shopId, 'booking', `${shortName(after.firstName, after.lastName)} ยกเลิกทริป`, `${after.titleTh} · ${when(after.startAt)}`, '/partner/#/tours/day', { event: 'tour_cancelled' });
      return c.json({ booking: bookingOut(after, storage) });
    });
    onQueued();
    return res;
  });

  /* ---------- the shop: X-Shop-Id like server/routes/partner.js · owners and managers write, every member sees the bookings ---------- */
  const asShop = (c, fn, { write = false } = {}) => {
    userId(c);
    c.set('shopId', parse(uuid, c.req.header('x-shop-id') || ''));
    return withCtx(sql, { userId: c.get('userId'), shopId: c.get('shopId') }, async (tx) => {
      const [{ role }] = await tx`select app.shop_role() as role`;
      if (!role) fail(403, 'not_a_member');
      if (write && !['owner', 'manager'].includes(role)) fail(403, 'owner_only');
      await settingsOf(tx);   // a minute's cache: lib/contact.js reads how long the shop sees the traveller's contact
      return fn(tx);
    });
  };
  const audit = (tx, c, action, entityType, entityId, before, after, why = null) => tx`
    insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
    values (${c.get('shopId')}, ${c.get('userId')}, ${action}, ${entityType}, ${String(entityId)}, 'normal',
            ${before ? tx.json(before) : null}, ${after ? tx.json(after) : null}, ${why}, 'api:partner')`;
  const mineBy = async (tx, c, id) => {
    const [t] = await tx`${TRIP_SQL(tx)} where t.id = ${id} and t.shop_id = ${c.get('shopId')} and t.archived_at is null`;
    return t || fail(404, 'not_found');
  };
  const setDepartures = async (tx, c, tripId, list) => {
    const have = (await tx`select id from tour.departures where trip_id = ${tripId} and archived_at is null`).map((x) => x.id);
    for (const d of list) {
      const v = { start_time: d.start, end_time: d.end || null, weekdays: d.days, label_th: d.labelTh, label_en: d.labelEn, seats: d.seats ?? null };
      if (d.id && have.includes(d.id)) await tx`update tour.departures set ${tx(v)} where id = ${d.id}`;
      else await tx`insert into tour.departures ${tx({ ...v, trip_id: tripId, shop_id: c.get('shopId') })}`;
    }
    const keep = list.map((d) => d.id).filter(Boolean);
    const gone = have.filter((id) => !keep.includes(id));
    if (gone.length) await tx`update tour.departures set archived_at = now() where id in ${tx(gone)}`;   // bookings already made stay
  };

  r.get('/partner/tours', (c) => asShop(c, async (tx) => {
    const rows = await tx`${TRIP_SQL(tx)} where t.shop_id = ${c.get('shopId')} and t.archived_at is null and t.status <> 'withdrawn' order by t.created_at desc`;
    const counts = await tx`select trip_id, count(*) filter (where status = 'confirmed' and start_at > now())::int as upcoming from tour.bookings where shop_id = ${c.get('shopId')} group by trip_id`;
    const [shop] = await tx`select c.code, c.slug, c.name_th, c.name_en from shop.shops s join catalog.cities c on c.id = s.city_id where s.id = ${c.get('shopId')}`;
    return c.json({ city: shop, tours: rows.map((t) => ({ ...tripOut(t, storage, { mine: true }), upcoming: counts.find((x) => x.tripId === t.id)?.upcoming || 0 })) });
  }));

  r.post('/partner/tours', async (c) => {
    const input = parse(TripIn, await body(c));
    return asShop(c, async (tx) => {
      const [{ n }] = await tx`select count(*)::int as n from tour.trips where shop_id = ${c.get('shopId')} and status = 'pending'`;
      if (n >= L.pendingMax) fail(429, 'too_many_pending');
      await mustChoose(tx, 'tour_category', input.category);
      const [shop] = await tx`select city_id from shop.shops where id = ${c.get('shopId')}`;
      let s = input.slug || slugify(input.titleEn) || `trip-${randomUUID().slice(0, 8)}`;
      if ((await tx`select 1 from tour.trips where city_id = ${shop.cityId} and slug = ${s}`).length) s = `${s.slice(0, 70)}-${randomUUID().slice(0, 4)}`;
      const [t] = await tx`insert into tour.trips ${tx({ ...cols(tx, input), shop_id: c.get('shopId'), city_id: shop.cityId, slug: s })} returning id`;
      await setDepartures(tx, c, t.id, input.departures);
      await audit(tx, c, 'tour.create', 'tour.trips', t.id, null, { slug: s, title: input.titleTh });
      return c.json({ tour: tripOut(await mineBy(tx, c, t.id), storage, { mine: true }) }, 201);
    }, { write: true });
  });

  r.put('/partner/tours/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(TripIn, await body(c));
    return asShop(c, async (tx) => {
      const before = await mineBy(tx, c, id);
      if (before.status === 'withdrawn') fail(409, 'withdrawn');
      if (input.rowVersion != null && input.rowVersion !== before.rowVersion) fail(409, 'changed_elsewhere');
      if (input.category !== before.category) await mustChoose(tx, 'tour_category', input.category);   // one archived since may stay
      await tx`update tour.trips set ${tx(cols(tx, input))} where id = ${id}`;   // a change to what it says sends it back to the team (tour.guard_trip)
      await setDepartures(tx, c, id, input.departures);
      const after = await mineBy(tx, c, id);
      await audit(tx, c, 'tour.update', 'tour.trips', id, { status: before.status }, { status: after.status });
      return c.json({ tour: tripOut(after, storage, { mine: true }) });
    }, { write: true });
  });

  r.post('/partner/tours/:id/status', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const { status } = parse(z.object({ status: z.enum(['published', 'paused', 'withdrawn']) }), await body(c));
    return asShop(c, async (tx) => {
      const before = await mineBy(tx, c, id);
      await tx`update tour.trips set status = ${status} where id = ${id}`;   // tour.guard_trip says which moves a shop may make (bad_status)
      await audit(tx, c, `tour.${status}`, 'tour.trips', id, { status: before.status }, { status });
      return c.json({ tour: status === 'withdrawn' ? null : tripOut(await mineBy(tx, c, id), storage, { mine: true }) });
    }, { write: true });
  });

  /* photos: added at the end, taken out by position · a change sends a published trip back to the team, like the words */
  r.post('/partner/tours/:id/photos', bodyLimit({ maxSize: MAX_UPLOAD + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    const id = parse(uuid, c.req.param('id'));
    await asShop(c, async (tx) => { const t = await mineBy(tx, c, id); if ((t.photos || []).length >= L.photos) fail(422, 'too_many_photos'); }, { write: true });
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    if (!form.file || typeof form.file === 'string') fail(422, 'no_file');
    const img = await cleanPhoto(Buffer.from(await form.file.arrayBuffer())).catch((e) => fail(422, e.code || 'not_an_image'));
    const key = `uploads/tours/${c.get('shopId')}/${randomUUID()}.jpg`;
    await storage.put(key, img.bytes);
    try {
      return await asShop(c, async (tx) => {
        const t = await mineBy(tx, c, id);
        if ((t.photos || []).length >= L.photos) fail(422, 'too_many_photos');
        await tx`update tour.trips set photos = ${tx.json([...(t.photos || []), key])} where id = ${id}`;
        await audit(tx, c, 'tour.photo_add', 'tour.trips', id, null, { width: img.width, height: img.height });
        return c.json({ tour: tripOut(await mineBy(tx, c, id), storage, { mine: true }) }, 201);
      }, { write: true });
    } catch (e) { await storage.remove(key).catch(() => {}); throw e; }
  });

  r.delete('/partner/tours/:id/photos/:n{[0-9]}', async (c) => {
    const id = parse(uuid, c.req.param('id')), n = Number(c.req.param('n'));
    return asShop(c, async (tx) => {
      const t = await mineBy(tx, c, id);
      const key = (t.photos || [])[n];
      if (!key) fail(404, 'not_found');
      await tx`update tour.trips set photos = ${tx.json(t.photos.filter((_, i) => i !== n))} where id = ${id}`;
      await audit(tx, c, 'tour.photo_remove', 'tour.trips', id, null, null);
      return c.json({ tour: tripOut(await mineBy(tx, c, id), storage, { mine: true }) });   // the file stays: a booking email may show it
    }, { write: true });
  });

  /* the day's departures, each with its bookings (every member: the crew checks people onto the boat) */
  r.get('/partner/tour-bookings', (c) => asShop(c, async (tx) => {
    const d = parse(day.default(todayTh()), c.req.query('day'));
    const deps = await tx`
      select d.id, t.slug as trip, t.title_th, t.title_en, t.pricing, to_char(d.start_time, 'HH24:MI') as start, to_char(d.end_time, 'HH24:MI') as end_time, d.label_th, d.label_en,
             coalesce(d.seats, t.seats) as seats, coalesce(dd.seats_sold, 0) as sold, dd.closed_at, dd.close_reason, d.archived_at
      from tour.departures d join tour.trips t on t.id = d.trip_id
      left join tour.departure_days dd on dd.departure_id = d.id and dd.day = ${d}
      where d.shop_id = ${c.get('shopId')} and t.archived_at is null
        and ((d.archived_at is null and t.status in ('published', 'paused') and extract(dow from ${d}::date)::smallint = any (d.weekdays))
             or exists (select 1 from tour.bookings b where b.departure_id = d.id and b.day = ${d} and not b.unconfirmed))
      order by d.start_time, t.slug`;
    const rows = await tx`${BOOKING_SQL(tx)} where b.shop_id = ${c.get('shopId')} and b.day = ${d} and not b.unconfirmed order by b.created_at`;
    return c.json({ day: d, departures: deps.map((x) => ({ id: x.id, trip: x.trip, title: { th: x.titleTh, en: x.titleEn || '' }, pricing: x.pricing, start: x.start, end: x.endTime,
      label: { th: x.labelTh || '', en: x.labelEn || '' }, seats: x.seats, sold: x.sold, closed: !!x.closedAt, closeReason: x.closeReason,
      bookings: rows.filter((b) => b.departureId === x.id).map((b) => bookingOut(b, storage, { shop: true })) })) });
  }));

  /* a traveller's PIN at the meeting point: keyed hash, 5 wrong in a row lock it for 15 minutes (server/lib/pin.js, 0031) */
  const checkTourPin = async (c, pin) => {
    const v = await asShop(c, (tx) => tryPin(tx, 'tour.bookings', tx`ref_no = ${parse(ref, c.req.param('ref'))} and shop_id = ${c.get('shopId')}`, pin));
    if (!v) fail(404, 'unknown_booking');
    return v;
  };
  r.post('/partner/tour-bookings/:ref/check-pin', async (c) => {
    const { pin } = parse(z.object({ pin: z.string().regex(/^\d{4,8}$/) }), await body(c));
    const v = await checkTourPin(c, pin);
    if (v.locked && !v.ok && v.triesLeft === 0) fail(429, 'pin_locked', { retryAt: v.retryAt });
    return c.json({ ok: v.ok, ...(v.ok ? {} : { triesLeft: v.triesLeft }) });
  });

  for (const [path, status] of [['attended', 'attended'], ['no-show', 'no_show']]) {
    r.post(`/partner/tour-bookings/:ref/${path}`, async (c) => {
      const { pin } = parse(z.object({ pin: z.string().regex(/^\d{4,8}$/).optional() }), await c.req.json().catch(() => ({})));
      if (pin) { const v = await checkTourPin(c, pin); if (!v.ok) pinError(v, fail); }
      return asShop(c, async (tx) => {
        const [b] = await tx`select tb.id, tb.status, tb.start_at, t.title_th, t.title_en from tour.bookings tb join tour.trips t on t.id = tb.trip_id
                             where tb.ref_no = ${parse(ref, c.req.param('ref'))} and tb.shop_id = ${c.get('shopId')}`;   // no FOR UPDATE: RLS would hide one already settled
        if (!b) fail(404, 'unknown_booking');
        if (b.status !== 'confirmed') fail(409, 'not_confirmed', { status: b.status });
        if (status === 'no_show' && new Date(b.startAt) > new Date()) fail(409, 'not_started');
        const [done] = await tx`update tour.bookings set status = ${status}, ${status === 'attended' ? tx`attended_at` : tx`no_show_at`} = now() where id = ${b.id} and status = 'confirmed' returning id`;
        if (!done) fail(409, 'not_confirmed');
        await audit(tx, c, `tour_booking.${status}`, 'tour.bookings', b.id, { status: 'confirmed' }, { status, pinChecked: !!pin });
        if (status === 'no_show') {
          const [{ en }] = await tx`select tour.customer_language(${b.id}) = 'en' as en`;
          await tx`select tour.notify_customer(${b.id}, ${en ? `The organiser recorded that you didn't come: ${b.titleEn || b.titleTh}` : `ผู้จัดบันทึกว่าคุณไม่ได้มา: ${b.titleTh}`},
                   ${en ? 'If this is wrong, contact the organiser from your trip booking' : 'ถ้าไม่ถูกต้อง ติดต่อผู้จัดจากหน้าการจองทริป'})`;
        }
        const [after] = await tx`${BOOKING_SQL(tx)} where b.id = ${b.id}`;
        return c.json({ booking: bookingOut(after, storage, { shop: true }) });
      });
    });
  }

  /* close a departure on a day (weather, the boat): every booking on it is cancelled and told, by email and in the bell */
  r.post('/partner/tour-departures/:id/close', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ day, reason: z.string().trim().min(3).max(300) }), await body(c));
    if (input.day < todayTh()) fail(422, 'bad_day');
    /* it cancels every traveller's booking that day: the owner or a manager, with a recent sign-in (QA M14) */
    const res = await asShop(c, async (tx) => {
      needFresh(c);
      const [d] = await tx`select d.id, t.title_th from tour.departures d join tour.trips t on t.id = d.trip_id where d.id = ${id} and d.shop_id = ${c.get('shopId')}`;
      if (!d) fail(404, 'not_found');
      await tx`insert into tour.departure_days (departure_id, day, shop_id) values (${id}, ${input.day}, ${c.get('shopId')}) on conflict do nothing`;
      const [dd] = await tx`update tour.departure_days set closed_at = now(), close_reason = ${input.reason} where departure_id = ${id} and day = ${input.day} and closed_at is null returning departure_id`;
      if (!dd) fail(409, 'already_closed');
      await tx`select tour.drop_held(${id}, ${input.day}, ${input.reason})`;   // those waiting for a bike booking's payment, which the shop never sees
      const list = await tx`select id from tour.bookings where departure_id = ${id} and day = ${input.day} and status = 'confirmed' for update`;
      const [shop] = await tx`select language from shop.shops where id = ${c.get('shopId')}`;
      for (const { id: bid } of list) {
        await tx`update tour.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = ${input.reason} where id = ${bid}`;
        await tx`select tour.release_seats(${bid})`;
        const [b] = await tx`${BOOKING_SQL(tx)} where b.id = ${bid}`;
        const [{ lang }] = await tx`select tour.customer_language(${bid}) as lang`;
        await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.tour_cancelled', 'tour.bookings', ${bid}, ${tx.json({ ...mailOf(b, lang), to: b.email })})`;
        await tx`select tour.queue_shop_mail(${bid}, 'email.shop_tour_cancelled', ${tx.json({ ...mailOf(b, shop?.language), ...shopMailExtra(b) })})`;
        await tx`select tour.notify_customer(${bid}, ${lang === 'en' ? `The organiser cancelled ${whenIn(b.startAt, true)}: ${b.titleEn || b.titleTh}` : `ผู้จัดยกเลิกรอบ ${when(b.startAt)}: ${b.titleTh}`},
                 ${lang === 'en' ? `Reason: ${input.reason} · Nothing to pay` : `เหตุผล: ${input.reason} · ไม่มีค่าใช้จ่าย`})`;
      }
      await audit(tx, c, 'tour.departure_close', 'tour.departure_days', `${id}:${input.day}`, null, { cancelled: list.length }, input.reason);
      return c.json({ closed: true, cancelled: list.length });
    }, { write: true });
    onQueued();
    return res;
  });

  r.post('/partner/tour-departures/:id/open', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ day }), await body(c));
    return asShop(c, async (tx) => {
      const [dd] = await tx`update tour.departure_days set closed_at = null, close_reason = null where departure_id = ${id} and day = ${input.day} and shop_id = ${c.get('shopId')} and closed_at is not null returning departure_id`;
      if (!dd) fail(404, 'not_closed');
      await audit(tx, c, 'tour.departure_open', 'tour.departure_days', `${id}:${input.day}`, null, null);
      return c.json({ closed: false });   // bookings cancelled when it closed stay cancelled: the travellers were told
    }, { write: true });
  });

  return r;
}

