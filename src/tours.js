/* Trips and activities shops sell (snorkelling, dives, island boats, fishing, trips on land): book now, pay the
   organiser on the day. On the API they come from the database (server/routes/tours.js, 0024_tours.sql); on the sample
   data (no server) from SAMPLE_TOURS in src/data/tours.js, the same rows the seed writes, with bookings and the shop's
   own trips kept in this browser. Every page reads trips in one shape (prices in baht):
     { id (slug), uuid, city, citySlug, category, shopId, shop: { slug, name: { th, en } }, title, summary, itinerary,
       includes, excludes, pricing: person | group, adult, child, childAges, minAge, groupMax, seats, minutes, meeting,
       pickup, pickupNote, cancelHours, photos, departures: [{ id, start, end, days, label, seats }], status, reviewNote } */
import { SHOPS, iso, addDays, today } from './data/catalog.js';
import { PLACES } from './data/places.js';
import { SAMPLE_TOURS, SAMPLE_PACKAGES, TOUR_LIMITS, PACKAGE_LIMITS, packageOff, tourPhotos } from './data/tours.js';
import { REMOTE, api, madeAfterAll, postOnce, pinOf, rememberPin } from './remote.js';
import { lost } from './lost.js';
import { store, MY_SHOP } from './store.js';
import { SETTINGS } from './config.js';

export { tourCategories, categoryName, CANCEL_CHOICES, WEEKDAYS_TH, ALL_DAYS, TOUR_LIMITS, PACKAGE_LIMITS, packageOff, tourPhotos } from './data/tours.js';

const KEY = 'choungang:tours';
const EMPTY = () => ({ trips: [], status: {}, bookings: [], closed: {}, packages: [], packageStatus: {} });
const local = () => { try { return { ...EMPTY(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return EMPTY(); } };
const keep = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
const SETTINGS_REVIEW = () => SETTINGS['review.packages'] !== false, SETTINGS_MAX = () => SETTINGS['pricing.package_max_discount'];
const refuse = (code, extra = {}) => { throw Object.assign(new Error(code), { code, ...extra }); };
const listeners = new Set();
/** pages that show trip bookings redraw when one is made or cancelled */
export const onTours = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const changed = () => listeners.forEach((fn) => { try { fn(); } catch {} });

const citySlugOf = (code) => PLACES.find((p) => p.city === code)?.id || code;
const shopName = (slug) => { const s = SHOPS.find((x) => x.id === slug); return { th: s?.nameTh || slug, en: s?.en || s?.nameTh || slug }; };
const baht = (satang) => (satang == null ? null : Number(satang) / 100);

/* ---------- shapes ---------- */
const fromSample = (t) => ({
  ...t, uuid: t.uuid || t.id, citySlug: citySlugOf(t.city), shop: { slug: t.shopId, name: shopName(t.shopId) },
  departures: t.departures.map((d, j) => ({ id: d.id || `${t.id}:${j}`, ...d })), photos: tourPhotos(t), status: t.status || 'published', reviewNote: t.reviewNote || null,
});
const fromApi = (t) => ({
  id: t.id, uuid: t.uuid || t.id, city: t.city, citySlug: t.citySlug, category: t.category, shopId: t.shopId, shop: t.shop, title: t.title, summary: t.summary,
  itinerary: t.itinerary || [], includes: t.includes, excludes: t.excludes, pricing: t.pricing, adult: baht(t.adultPrice), child: baht(t.childPrice),
  childAges: t.childAges, minAge: t.minAge, groupMax: t.groupMax, seats: t.seats, minutes: t.minutes, meeting: t.meeting, pickup: t.pickup, pickupNote: t.pickupNote,
  cancelHours: t.cancelHours, photos: t.photos?.length ? t.photos : tourPhotos(t), uploaded: t.photos?.length || 0, departures: t.departures,
  status: t.status || 'published', reviewNote: t.reviewNote || null, upcoming: t.upcoming || 0, bookedWeek: t.bookedWeek || 0, rowVersion: t.rowVersion,
});
/* shop: the shop's own list never shows a PIN this browser kept, the traveller tells it on the day (as bookingOf in remote.js, QA-01) */
/* a trip whose shop has put up no photo gets its kind's picture, as on its card */
const bookingFromApi = (b, { shop = false } = {}) => ({ ...b, trip: { ...b.trip, photo: b.trip.photo || tourPhotos(b.trip)[0] }, adultPrice: baht(b.adultPrice), childPrice: baht(b.childPrice), total: baht(b.total), pin: shop ? null : b.pin || pinOf(b.ref) });

/* ---------- the sample data: every trip there is, the shop's own included ---------- */
const sampleAll = () => {
  const s = local();
  return [...SAMPLE_TOURS, ...s.trips].map((t) => fromSample({ ...t, status: s.status[t.id] || t.status }));
};

/** the price of a party: person (adults × adult + children × child) or group (the boat) */
export const priceOf = (t, adults, children = 0) => (t.pricing === 'group' ? t.adult : adults * t.adult + children * (t.child || 0));
/** the lowest price a card shows, and per what */
export const fromPrice = (t) => ({ price: t.adult, per: t.pricing === 'group' ? 'group' : 'person' });
/** whether a departure runs on a day (YYYY-MM-DD) */
export const runsOn = (d, day) => d.days.includes(new Date(`${day}T00:00:00`).getDay());

/* ---------- what the traveller's pages read ---------- */
const cache = new Map();
/** published trips of a destination (city code) or a shop (slug), optionally of one kind */
export function toursOf({ city, shop, category } = {}) {
  if (!REMOTE) return Promise.resolve(sampleAll().filter((t) => t.status === 'published' && (!city || t.city === city) && (!shop || t.shopId === shop) && (!category || t.category === category)));
  const q = new URLSearchParams({ ...(city && { city }), ...(shop && { shop }), ...(category && { category }) }).toString();
  if (!cache.has(q)) cache.set(q, api(`/tours?${q}`).then((r) => r.tours.map(fromApi)).catch((e) => { cache.delete(q); throw e; }));
  return cache.get(q);
}
/** every published trip on the site (the activities page): one list per destination, put together; each trip carries
    bookedWeek, the bookings made in the last 7 days (on the sample data: the ones made in this browser) */
export async function allTours() {
  if (!REMOTE) {
    const week = Date.now() - 7 * 864e5, mine = local().bookings.filter((b) => b.status !== 'cancelled' && new Date(b.createdAt).getTime() > week);
    return (await toursOf()).map((t) => ({ ...t, bookedWeek: mine.filter((b) => b.trip.id === t.id && b.trip.city === t.city).length }));
  }
  const got = await Promise.allSettled(PLACES.map((p) => toursOf({ city: p.city })));
  if (got.every((r) => r.status === 'rejected')) throw got[0].reason;   // nothing came: the page says so (one destination failing only hides its trips)
  return got.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}
/** one published trip */
export async function tourOf(city, slug) {
  if (!REMOTE) return sampleAll().find((t) => t.city === city && t.id === slug && t.status === 'published') || null;
  return api(`/tours/${city}/${slug}`).then((r) => fromApi(r.tour), (e) => (e.status === 404 ? null : Promise.reject(e)));
}

/** seats left per departure on each day from..to: { 'YYYY-MM-DD': [{ departureId, start, left, closed }] } */
export async function daysOfTour(t, from, to) {
  if (REMOTE) return (await api(`/tours/${t.city}/${t.id}/days?from=${from}&to=${to}`)).days;
  const s = local(), out = {}, now = Date.now();
  for (let d = from; d <= to; d = iso(addDays(d, 1))) {
    for (const dep of t.departures) {
      if (!runsOn(dep, d) || new Date(`${d}T${dep.start}:00`).getTime() < now + 36e5) continue;
      const sold = s.bookings.filter((b) => b.departureId === dep.id && b.day === d && b.status === 'confirmed').reduce((n, b) => n + b.units, 0);
      (out[d] ||= []).push({ departureId: dep.id, start: dep.start, left: Math.max(0, (dep.seats || t.seats) - sold), closed: !!s.closed[`${dep.id}:${d}`] });
    }
  }
  return out;
}

/** book a departure: { trip, departureId, day, adults, children, guest: { firstName, lastName, email, phone, countryCode }, pickupAddress, note, bikeRef }
    → the booking with its PIN (shown once; this browser remembers it like the bike bookings' PINs) */
export async function bookTour(input) {
  const t = input.trip;
  if (REMOTE) {
    const as = `/tour-bookings/${t.uuid}/${input.day}`;
    const r = await postOnce('/tour-bookings', { city: t.city, trip: t.id, departureId: input.departureId, day: input.day, adults: input.adults,
      children: input.children || 0, guest: input.guest, pickupAddress: input.pickupAddress || undefined, note: input.note || undefined, bikeRef: input.bikeRef || undefined }, as)
      .catch(async (e) => { if (!lost(e)) throw e; const made = await madeAfterAll(as); if (!made) throw e; return { booking: made.tourBooking }; });   // no answer: what this very request made, if anything
    if (r.booking.pin) rememberPin(r.booking.ref, r.booking.pin);   // none while it waits with its bike
    changed();
    return bookingFromApi(r.booking);
  }
  const dep = t.departures.find((d) => d.id === input.departureId) || refuse('no_departure');
  const days = await daysOfTour(t, input.day, input.day);
  const slot = days[input.day]?.find((x) => x.departureId === dep.id) || refuse('too_late');
  if (slot.closed) refuse('departure_closed');
  const units = t.pricing === 'group' ? 1 : input.adults + (input.children || 0);
  if (t.pricing === 'person' && input.adults < 1) refuse('adult_needed');
  if (t.pricing === 'group' && (input.adults + (input.children || 0) > t.groupMax)) refuse('group_size');
  if (slot.left < units) refuse('sold_out', { left: slot.left });
  const startAt = new Date(`${input.day}T${dep.start}:00`).toISOString();
  const b = {
    ref: `${String(Math.floor(1e9 + Math.random() * 9e9)).replace(/^(\d{4})(\d{3})(\d{3})$/, '$1.$2.$3')}`, pin: String(Math.floor(1000 + Math.random() * 9000)),
    status: 'confirmed', day: input.day, start: dep.start, end: dep.end, startAt, departureId: dep.id,
    trip: { id: t.id, city: t.city, category: t.category, pricing: t.pricing, title: t.title, meeting: t.meeting, minutes: t.minutes, photo: t.photos[0] },
    label: dep.label, shop: t.shop, adults: input.adults, children: input.children || 0, units, adultPrice: t.adult, childPrice: t.child,
    total: priceOf(t, input.adults, input.children || 0), guest: input.guest, pickupAddress: input.pickupAddress || null, note: input.note || null,
    freeCancelUntil: new Date(new Date(startAt).getTime() - t.cancelHours * 36e5).toISOString(), bikeRef: input.bikeRef || null, createdAt: new Date().toISOString(),
  };
  const s = local(); s.bookings.push(b); keep(s); changed();
  return b;
}

/** the traveller's trip bookings, newest trip first */
export async function myTourBookings() {
  if (REMOTE) { if (!store.me()) return []; return (await api('/me/tour-bookings')).bookings.map((b) => bookingFromApi(b)); }
  return local().bookings.slice().sort((a, b) => b.startAt.localeCompare(a.startAt));
}
export async function tourBooking(ref) {
  if (REMOTE) return api(`/tour-bookings/${ref}`).then((r) => bookingFromApi(r.booking), (e) => (e.status === 404 ? null : Promise.reject(e)));
  return local().bookings.find((b) => b.ref === ref) || null;
}
/** cancel, free until freeCancelUntil */
export async function cancelTourBooking(ref, reason) {
  if (REMOTE) { const r = await api(`/tour-bookings/${ref}/cancel`, { method: 'POST', body: { reason: reason || undefined } }); changed(); return bookingFromApi(r.booking); }
  const s = local(), b = s.bookings.find((x) => x.ref === ref) || refuse('unknown_booking');
  if (b.status !== 'confirmed') refuse('not_cancellable');
  if (new Date(b.freeCancelUntil) <= new Date()) refuse('too_late_to_cancel');
  Object.assign(b, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: 'guest', cancelReason: reason || null });
  keep(s);
  /* the trip of a package: without it the bike goes back to its full price (as the server does: dropPackageDiscount) */
  const bike = b.bikeRef && store.booking(b.bikeRef);
  if (bike?.packageOff && bike.status === 'confirmed' && dropsPackage(b)) {   // only the package's own trip
    const total = bike.total + bike.packageOff;
    store.updateBooking(bike.id, { total, payAtShop: total - bike.payNow, save: Math.max(0, (bike.save || 0) - bike.packageOff), packageOff: 0 });
  }
  changed();
  return b;
}
/** whether cancelling this trip takes a package's discount off its bike booking (the panel says so before) */
export const dropsPackage = (b) => {
  if (!b.bikeRef) return false;
  if (REMOTE) return !!b.inPackage;
  const bike = store.booking(b.bikeRef);
  return !!(bike?.packageOff && samplePackages().find((p) => p.id === bike.package?.id && p.shopId === bike.shopId)?.trip?.id === b.trip?.id);
};
/** the trip of a bike booking's package that is still on, or null: cancelling the bike cancels it too (0027) */
export async function packageTripOf(bike) {
  if (!bike?.package) return null;
  const all = await myTourBookings().catch(() => []);
  const tripId = REMOTE ? null : samplePackages().find((p) => p.id === bike.package.id && p.shopId === bike.shopId)?.trip?.id;
  return all.find((t) => t.bikeRef === bike.id && t.status === 'confirmed' && (REMOTE ? t.inPackage : t.trip?.id === tripId)) || null;
}
/** the sample data: cancel a package's trip with its bike (the server does it in the bike's cancellation) → undo */
export function cancelPackageTripHere(ref) {
  const s = local(), b = s.bookings.find((x) => x.ref === ref); if (!b || b.status !== 'confirmed') return () => {};
  const before = { status: b.status, cancelledAt: b.cancelledAt, cancelledBy: b.cancelledBy, cancelReason: b.cancelReason };
  Object.assign(b, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: 'guest', cancelReason: 'ยกเลิกพร้อมการจองรถในแพ็กเกจ' });
  keep(s); changed();
  return () => { const t = local(), x = t.bookings.find((y) => y.ref === ref); if (x) { Object.assign(x, before); keep(t); changed(); } };
}
/** whether a booking can still be cancelled on the site */
export const cancellable = (b) => b.status === 'confirmed' && new Date(b.freeCancelUntil) > new Date();

/* ---------- the shop's side (/partner/#/tours) ---------- */
const shopHeader = () => store.me()?.shops?.[0]?.shopId;
const asShop = (path, init = {}) => api(`/partner${path}`, { ...init, shop: shopHeader() });

/** the shop's trips, every status but withdrawn: { city: { code, slug, name }, tours } */
export async function myTours() {
  if (REMOTE) {
    const r = await asShop('/tours');
    return { city: { code: r.city.code, slug: r.city.slug, name: { th: r.city.nameTh, en: r.city.nameEn } }, tours: r.tours.map(fromApi) };
  }
  const shop = store.shop(MY_SHOP), s = local();
  const tours = sampleAll().filter((t) => t.shopId === MY_SHOP && t.status !== 'withdrawn')
    .map((t) => ({ ...t, upcoming: s.bookings.filter((b) => b.trip.id === t.id && b.status === 'confirmed' && b.startAt > new Date().toISOString()).length }));
  return { city: { code: shop.city, slug: citySlugOf(shop.city), name: { th: shop.city, en: shop.city } }, tours };
}

/** the form's values → what the API takes (prices in baht; the server keeps satang) */
const formBody = (f) => ({
  category: f.category, titleTh: f.titleTh, titleEn: f.titleEn || undefined, summaryTh: f.summaryTh || undefined, summaryEn: f.summaryEn || undefined,
  itinerary: (f.itinerary || []).filter((x) => x.th?.trim()).map((x) => ({ time: x.time || '', th: x.th.trim(), en: (x.en || '').trim() })),
  includesTh: f.includesTh || undefined, includesEn: f.includesEn || undefined, excludesTh: f.excludesTh || undefined, excludesEn: f.excludesEn || undefined,
  pricing: f.pricing, adultPrice: Number(f.adult), childPrice: f.pricing === 'person' && f.child !== '' && f.child != null ? Number(f.child) : null,
  childMinAge: f.childAges?.[0] ?? null, childMaxAge: f.childAges?.[1] ?? null, minAge: f.minAge === '' || f.minAge == null ? null : Number(f.minAge),
  groupMax: f.pricing === 'group' ? Number(f.groupMax) : null, seats: Number(f.seats), minutes: Number(f.minutes),
  meetingTh: f.meetingTh, meetingEn: f.meetingEn || undefined, pickup: !!f.pickup, pickupNoteTh: f.pickupNoteTh || undefined, pickupNoteEn: f.pickupNoteEn || undefined,
  cancelHours: Number(f.cancelHours), departures: f.departures.map((d) => ({ ...(d.id && !String(d.id).includes(':') ? { id: d.id } : {}), start: d.start, end: d.end || null, days: d.days,
    labelTh: d.labelTh || undefined, labelEn: d.labelEn || undefined, seats: d.seats ? Number(d.seats) : null })), rowVersion: f.rowVersion,
});
/** add (no id) or change a trip; either way it waits for the team before it shows (again) */
export async function saveTour(f, id = null) {
  if (REMOTE) {
    const r = await asShop(id ? `/tours/${id}` : '/tours', { method: id ? 'PUT' : 'POST', body: formBody(f) });
    cache.clear(); changed();
    return fromApi(r.tour);
  }
  const s = local(), shop = store.shop(MY_SHOP);
  if (!id && s.trips.filter((t) => (s.status[t.id] || t.status) === 'pending').length >= TOUR_LIMITS.pendingMax) refuse('too_many_pending');
  const b = formBody(f);
  const slug = id || `${(f.titleEn || 'trip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'trip'}-${Date.now().toString(36)}`;
  const row = { id: slug, shopId: MY_SHOP, city: shop.city, category: b.category, status: 'pending',
    title: { th: b.titleTh, en: b.titleEn || '' }, summary: { th: b.summaryTh || '', en: b.summaryEn || '' }, itinerary: b.itinerary,
    includes: { th: b.includesTh || '', en: b.includesEn || '' }, excludes: { th: b.excludesTh || '', en: b.excludesEn || '' },
    pricing: b.pricing, adult: b.adultPrice, child: b.childPrice, childAges: b.childPrice != null ? [b.childMinAge, b.childMaxAge] : null, minAge: b.minAge, groupMax: b.groupMax,
    seats: b.seats, minutes: b.minutes, cancelHours: b.cancelHours, meeting: { th: b.meetingTh, en: b.meetingEn || '' }, pickup: b.pickup,
    pickupNote: { th: b.pickupNoteTh || '', en: b.pickupNoteEn || '' }, photos: f.uploadedPhotos || [],
    departures: b.departures.map((d) => ({ start: d.start, end: d.end, days: d.days, label: { th: d.labelTh || '', en: d.labelEn || '' }, seats: d.seats })) };
  if (id && SAMPLE_TOURS.some((t) => t.id === id)) refuse('sample');   // the sample trips are the seed's: copy one to change it
  s.trips = [...s.trips.filter((t) => t.id !== id), row]; delete s.status[slug]; keep(s); changed();
  return fromSample(row);
}
/** pause, show again (once the team passed it) or withdraw */
export async function setTourStatus(id, status) {
  if (REMOTE) { await asShop(`/tours/${id}/status`, { method: 'POST', body: { status } }); cache.clear(); changed(); return; }
  const s = local(), t = sampleAll().find((x) => x.id === id) || refuse('not_found');
  const ok = (t.status === 'published' && ['paused', 'withdrawn'].includes(status)) || (t.status === 'paused' && ['published', 'withdrawn'].includes(status))
    || (['pending', 'rejected'].includes(t.status) && status === 'withdrawn');
  if (!ok) refuse('bad_status');
  s.status[id] = status; keep(s); changed();
}
export async function addTourPhoto(id, file) {
  if (!REMOTE) refuse('no_storage');
  const form = new FormData(); form.append('file', file);
  const r = await asShop(`/tours/${id}/photos`, { method: 'POST', body: form });
  cache.clear();
  return fromApi(r.tour);
}
export async function removeTourPhoto(id, n) {
  if (!REMOTE) refuse('no_storage');
  const r = await asShop(`/tours/${id}/photos/${n}`, { method: 'DELETE' });
  cache.clear();
  return fromApi(r.tour);
}

/** the shop's departures on a day, each with its bookings */
export async function dayBookings(day) {
  if (REMOTE) {
    const r = await asShop(`/tour-bookings?day=${day}`);
    return r.departures.map((d) => ({ ...d, bookings: d.bookings.map((b) => bookingFromApi(b, { shop: true })) }));
  }
  const s = local(), mine = sampleAll().filter((t) => t.shopId === MY_SHOP && ['published', 'paused'].includes(t.status));
  return mine.flatMap((t) => t.departures.filter((d) => runsOn(d, day)).map((d) => {
    const list = s.bookings.filter((b) => b.departureId === d.id && b.day === day);
    return { id: d.id, trip: t.id, title: t.title, pricing: t.pricing, start: d.start, end: d.end, label: d.label, seats: d.seats || t.seats,
      sold: list.filter((b) => ['confirmed', 'attended'].includes(b.status)).reduce((n, b) => n + b.units, 0), closed: !!s.closed[`${d.id}:${day}`], closeReason: s.closed[`${d.id}:${day}`] || null, bookings: list };
  })).sort((a, b) => a.start.localeCompare(b.start));
}
export async function checkTourPin(ref, pin) {
  if (REMOTE) return asShop(`/tour-bookings/${ref}/check-pin`, { method: 'POST', body: { pin } });   // { ok, triesLeft } · 429 pin_locked
  return { ok: local().bookings.find((b) => b.ref === ref)?.pin === pin };
}
/** the traveller came (attended, with the PIN when checked) or did not (no_show) */
export async function markTourBooking(ref, status, pin) {
  if (REMOTE) { const r = await asShop(`/tour-bookings/${ref}/${status === 'attended' ? 'attended' : 'no-show'}`, { method: 'POST', body: pin ? { pin } : {} }); return bookingFromApi(r.booking, { shop: true }); }
  const s = local(), b = s.bookings.find((x) => x.ref === ref) || refuse('unknown_booking');
  if (b.status !== 'confirmed') refuse('not_confirmed');
  if (pin && b.pin !== pin) refuse('wrong_pin');
  if (status === 'no_show' && new Date(b.startAt) > new Date()) refuse('not_started');
  b.status = status; keep(s); changed();
  return b;
}
/** close a departure on a day (weather): its bookings are cancelled and the travellers told → how many */
export async function closeDeparture(id, day, reason) {
  if (REMOTE) { const r = await asShop(`/tour-departures/${id}/close`, { method: 'POST', body: { day, reason } }); changed(); return r.cancelled; }
  const s = local();
  if (s.closed[`${id}:${day}`]) refuse('already_closed');
  s.closed[`${id}:${day}`] = reason;
  let n = 0;
  for (const b of s.bookings) if (b.departureId === id && b.day === day && b.status === 'confirmed') { Object.assign(b, { status: 'cancelled', cancelledBy: 'shop', cancelReason: reason, cancelledAt: new Date().toISOString() }); n++; }
  keep(s); changed();
  return n;
}
export async function openDeparture(id, day) {
  if (REMOTE) { await asShop(`/tour-departures/${id}/open`, { method: 'POST', body: { day } }); changed(); return; }
  const s = local(); delete s.closed[`${id}:${day}`]; keep(s); changed();
}

/* ---------- แพ็กเกจรถ + ทริป (0026): a bike of the shop + a trip of the shop, at a discount ----------
   One shape for every page (prices in baht): { id (slug), uuid, shopId, shop: { slug, name }, city, citySlug, model, modelName,
   perDay (the line's base price a day), minDays, off: { type: baht | percent, value }, title: { th, en } | null, trip }
   and for the shop's own: status, reviewNote, booked, given (the discount given so far). */
const pkgFromApi = (p) => ({
  id: p.id, uuid: p.uuid, shopId: p.shopId, shop: p.shop, city: p.city, citySlug: p.citySlug, model: p.model, modelName: p.modelName,
  perDay: baht(p.perDay), minDays: p.minDays, off: { type: p.off.type, value: p.off.type === 'baht' ? baht(p.off.value) : p.off.value },
  title: p.title, trip: p.trip ? fromApi(p.trip) : null, tripUuid: p.tripUuid || null, fee: p.bookingFee ? baht(p.bookingFee.amount) : null, was: p.payWas ? baht(p.payWas) : null,   // of packageFrom's rent (public packages)
  status: p.status || 'published', reviewNote: p.reviewNote || null, booked: p.booked || 0, given: baht(p.given || 0), rowVersion: p.rowVersion,
});
const pkgFromSample = (p, trips = sampleAll(), status = local().packageStatus) => {
  const shop = store.shop(p.shopId), line = shop?.fleet.find((f) => f.model === p.model), trip = trips.find((t) => t.id === p.trip && t.shopId === p.shopId);
  const rent = line && trip ? line.price * p.minDays : 0;
  return { id: p.id, uuid: p.id, shopId: p.shopId, fee: rent ? store.feeOn(p.shopId, rent - packageOff(p.off, rent, trip.adult)) : null, was: rent ? rent + trip.adult + store.feeOn(p.shopId, rent) : null, shop: { slug: p.shopId, name: shopName(p.shopId) }, city: p.city, citySlug: citySlugOf(p.city),
    model: p.model, modelName: null, perDay: line?.price ?? null, minDays: p.minDays, off: p.off, title: p.title || null, trip: trip || null, tripUuid: trip?.id || null,
    status: status[p.id] || p.status || 'published', reviewNote: p.reviewNote || null, createdAt: p.createdAt || null };
};
const samplePackages = () => { const s = local(), trips = sampleAll(); return [...SAMPLE_PACKAGES, ...s.packages].map((p) => pkgFromSample(p, trips, s.packageStatus)); };
const pkgCache = new Map();
/** published packages of a destination (city code) or a shop (slug), or every one (the activities page) */
export function packagesOf({ city, shop } = {}) {
  if (!REMOTE) return Promise.resolve(samplePackages().filter((p) => p.status === 'published' && p.trip?.status === 'published' && p.perDay != null
    && (!city || p.city === city) && (!shop || p.shopId === shop)));
  const q = new URLSearchParams({ ...(city && { city }), ...(shop && { shop }) }).toString();
  if (!pkgCache.has(q)) pkgCache.set(q, api(`/packages?${q}`).then((r) => r.packages.map(pkgFromApi)).catch((e) => { pkgCache.delete(q); throw e; }));
  return pkgCache.get(q);
}
/** a package's price at its minimum: the bike for minDays on its base price, its booking fee (the server's), + the trip for one
    person (or the boat). full: without the shop's discount */
export const packageFrom = (p) => { const rent = p.perDay * p.minDays, trip = p.trip.adult, off = packageOff(p.off, rent, trip), price = rent + trip - off + (p.fee || 0); return { full: p.was ?? price + off, off, price }; };

/* the package being booked: the panel puts it here and opens the bike booking, which reads it (this tab only) */
const PICK = 'choungang:package';
/** { pkg, departureId, day, start, end, label, adults, children, tripTotal } */
export const packagePick = () => { try { return JSON.parse(sessionStorage.getItem(PICK) || 'null'); } catch { return null; } };
export const setPackagePick = (v) => { try { v ? sessionStorage.setItem(PICK, JSON.stringify(v)) : sessionStorage.removeItem(PICK); } catch {} };

/** the shop's packages, every status but withdrawn, with what it can pair: { packages, bikes: [{ model, name, perDay }],
    trips: [{ uuid, id, title, pricing, adult, status }], needsReview, maxDiscount } */
export async function myPackages() {
  if (REMOTE) {
    const r = await asShop('/packages');
    return { packages: r.packages.map(pkgFromApi), bikes: r.bikes.map((b) => ({ ...b, perDay: baht(b.perDay) })),
      trips: r.trips.map((t) => ({ uuid: t.uuid, id: t.id, title: t.title, pricing: t.pricing, adult: baht(t.adultPrice), status: t.status })), needsReview: r.needsReview, maxDiscount: r.maxDiscount };
  }
  const shop = store.shop(MY_SHOP), mine = store.bookings().filter((b) => b.shopId === MY_SHOP && b.package && b.status !== 'cancelled');
  return {
    packages: samplePackages().filter((p) => p.shopId === MY_SHOP && p.status !== 'withdrawn')
      .map((p) => ({ ...p, booked: mine.filter((b) => b.package.id === p.id).length, given: mine.filter((b) => b.package.id === p.id).reduce((n, b) => n + (b.packageOff || 0), 0) })),
    bikes: shop.fleet.map((f) => ({ model: f.model, name: null, perDay: f.price, units: f.units })),
    trips: sampleAll().filter((t) => t.shopId === MY_SHOP && t.status !== 'withdrawn').map((t) => ({ uuid: t.id, id: t.id, title: t.title, pricing: t.pricing, adult: t.adult, status: t.status })),
    needsReview: SETTINGS_REVIEW(), maxDiscount: SETTINGS_MAX(),
  };
}
/** add (no id) or change a package: { trip (uuid), model, minDays, offType, offValue (whole baht or %), titleTh, titleEn } */
export async function savePackage(f, id = null) {
  const body = { trip: f.trip, model: f.model, minDays: Number(f.minDays), offType: f.offType, offValue: Number(f.offValue), titleTh: f.titleTh || null, titleEn: f.titleEn || null, rowVersion: f.rowVersion };
  if (REMOTE) { const r = await asShop(id ? `/packages/${id}` : '/packages', { method: id ? 'PUT' : 'POST', body }); pkgCache.clear(); changed(); return pkgFromApi(r.package); }
  const s = local(), all = samplePackages(), mine = all.filter((p) => p.shopId === MY_SHOP);
  if (!id && mine.filter((p) => p.status === 'pending').length >= PACKAGE_LIMITS.pendingMax) refuse('too_many_pending');
  if (id && SAMPLE_PACKAGES.some((p) => p.id === id)) refuse('sample');   // the seed's: add a new one to change it
  if (mine.some((p) => p.id !== id && p.status !== 'withdrawn' && p.trip?.id === body.trip && p.model === body.model)) refuse('package_exists');
  const shop = store.shop(MY_SHOP), line = shop.fleet.find((x) => x.model === body.model) || refuse('unknown_model');
  const trip = sampleAll().find((t) => t.id === body.trip && t.shopId === MY_SHOP) || refuse('unknown_trip');
  const full = line.price * body.minDays + trip.adult, off = body.offType === 'baht' ? body.offValue : Math.round((full * body.offValue) / 100);
  if (off > Math.floor(full * SETTINGS_MAX())) refuse('discount_too_big', { max: Math.round(SETTINGS_MAX() * 100) });
  const slug = id || `${body.model}-${trip.id}`.slice(0, 70);
  const row = { id: slug, shopId: MY_SHOP, city: shop.city, model: body.model, trip: trip.id, minDays: body.minDays, off: { type: body.offType, value: body.offValue },
    title: body.titleTh ? { th: body.titleTh, en: body.titleEn || '' } : null, status: SETTINGS_REVIEW() ? 'pending' : 'published', createdAt: new Date().toISOString() };
  s.packages = [...s.packages.filter((p) => p.id !== slug), row]; delete s.packageStatus[slug]; keep(s); changed();
  return pkgFromSample(row);
}
/** pause, show again (once the team passed it) or withdraw */
export async function setPackageStatus(id, status) {
  if (REMOTE) { await asShop(`/packages/${id}/status`, { method: 'POST', body: { status } }); pkgCache.clear(); changed(); return; }
  const s = local(), p = samplePackages().find((x) => x.id === id) || refuse('not_found');
  const ok = (p.status === 'published' && ['paused', 'withdrawn'].includes(status)) || (p.status === 'paused' && ['published', 'withdrawn'].includes(status))
    || (['pending', 'rejected'].includes(p.status) && status === 'withdrawn');
  if (!ok) refuse('bad_status');
  s.packageStatus[id] = status; keep(s); changed();
}

/** the next n days from a day (the date strip of the trip panel) */
export const nextDays = (from, n) => Array.from({ length: n }, (_, i) => iso(addDays(from, i)));
export { today };
