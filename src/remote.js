/* The web app on the real backend (server/, docs/API.md). When /api answers, the store keeps its shape but takes
   its bookings, availability, saved shops, chats and the partner's shop from the API; when it does not (a static
   host, no server running) the app runs on its own sample data in localStorage as before.
   ?data=local in the address forces the sample data. Money from the API is in satang; the pages work in baht. */

import { applySettings } from './config.js';
import { applyChoices } from './data/choices.js';
import { applySponsors } from './data/sponsors.js';
import { t, LANG } from './i18n.js';

const T = 1500;
async function detect() {
  if (typeof location === 'undefined') return false;   // no browser (the seed script loads the store): the sample data
  if (new URLSearchParams(location.search).get('data') === 'local' || import.meta.env?.VITE_DATA === 'local') return false;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), T);
    const r = await fetch('/api/health', { signal: ctl.signal, credentials: 'same-origin' }); clearTimeout(t);
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

export class ApiError extends Error {
  /* our API answers { error }, Better Auth's endpoints { code, message } */
  constructor(status, body) { const code = body?.error || body?.code || `http_${status}`; super(code); this.status = status; this.code = code; this.body = body; }
}
/* risky shop work wants a recent sign-in (server/lib/reauth.js): src/reauth.js registers the box that asks for it */
let reauth = null;
/** the person closed that box: nothing was done, and there is nothing to tell them */
export const quiet = (e) => e?.code === 'reauth_cancelled';
export const onReauth = (fn) => { reauth = fn; };

/** fetch /api/<path> as JSON with the session cookie; errors become ApiError { status, code }.
    403 reauth_required: confirm it is you (src/reauth.js), then the same request once more */
export async function api(path, { method = 'GET', body, shop, again = false } = {}) {
  const r = await fetch(`/api${path}`, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }), ...(shop && { 'x-shop-id': shop }) },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,   // a FormData: files (shop photos)
  });
  const json = await r.json().catch(() => ({}));
  if (r.status === 403 && json?.error === 'reauth_required' && reauth && !again) {
    if (await reauth({ path, method })) return api(path, { method, body, shop, again: true });
    throw new ApiError(403, { error: 'reauth_cancelled' });
  }
  if (!r.ok) throw new ApiError(r.status, json);
  return json;
}

/** POST a FormData (a file) to /api/<path> with upload progress (fetch has none): progress(0…1), signal aborts.
    Resolves the JSON answer; errors become ApiError { status, code } as with api(). */
export const upload = (path, form, { progress, signal } = {}) => new Promise((resolve, reject) => {
  const x = new XMLHttpRequest();
  x.open('POST', `/api${path}`);
  x.withCredentials = true;
  x.responseType = 'json';
  if (progress) x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
  x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x.response || {}) : reject(new ApiError(x.status, x.response || {})));
  x.onerror = () => reject(new ApiError(0, { error: 'network' }));
  x.onabort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError', code: 'aborted' }));
  signal?.addEventListener('abort', () => x.abort(), { once: true });
  x.send(form);
});

export const REMOTE = await detect();
/** the signed-in user and the shops they work for, or null */
/** what the server offers: { payments } (paying online when booking) */
export const config = REMOTE ? await api('/config').catch(() => ({ payments: false })) : { payments: true };
/* the platform's settings from the back office (commission, insurance prices, review days...): src/config.js keeps the
   defaults for the demo without a server and for when this call fails */
if (REMOTE) await Promise.all([api('/settings').then((r) => applySettings(r.settings), () => {}),
  /* and the lists people pick from (src/data/choices.js keeps the starting rows for the same cases) */
  api('/choices').then((r) => applyChoices(r.choices), () => {}),
  /* the sponsors showing today (หลังบ้าน › ผู้สนับสนุน): only the customer site shows them; none when the call fails */
  ...(/^\/(partner|admin)(\/|$)/.test(location.pathname) ? [] : [api('/sponsors').then((r) => applySponsors(r.sponsors, LANG), () => applySponsors([]))])]);
export let me = REMOTE ? await api('/me').then((r) => (r.user ? r : null), () => null) : null;

export const baht = (satang) => (satang == null ? null : satang / 100);
const satang = (b) => Math.round(b * 100);

/* ---------- shapes: the API's → the ones the pages were written for ---------- */
const TH = 7 * 36e5;
const dayTh = (iso) => new Date(new Date(iso).getTime() + TH).toISOString().slice(0, 10);
const timeTh = (iso) => new Date(new Date(iso).getTime() + TH).toISOString().slice(11, 16);
const STATUS = { confirmed: 'confirmed', picked_up: 'riding', returned: 'done', no_show: 'noshow', cancelled: 'cancelled' };
const PINS = 'choungang:pins';   // the PIN is shown once by the API (it keeps only a hash): this browser remembers its own
/* kept for the account that booked: { who: user id, pins: { ref: pin } }. Another account signing in on this browser
   (without signing out first) finds them gone, not a traveller's PINs (QA-01) */
let pinOwner = null;
const stored = () => { try { const s = JSON.parse(localStorage.getItem(PINS)); return s && typeof s.pins === 'object' ? s : null; } catch { return null; } };
const pins = () => { const s = stored(); return s && pinOwner && s.who === pinOwner ? s.pins : {}; };
export const rememberPin = (ref, pin) => { if (!pinOwner) return; try { localStorage.setItem(PINS, JSON.stringify({ who: pinOwner, pins: { ...pins(), [ref]: pin } })); } catch {} };
/** signing out: the next person on this browser does not get the PINs (QA L14) */
export const forgetPins = () => { try { localStorage.removeItem(PINS); } catch {} };
/** who is signed in now (store.js): the PINs of anyone else are dropped */
export const pinsFor = (userId) => {
  pinOwner = userId || null;
  let had = null; try { had = localStorage.getItem(PINS); } catch {}
  const s = stored();
  if (had && (!s || s.who !== pinOwner)) forgetPins();   // another account's, or kept the old way (no owner)
};
pinsFor(me?.user?.id);

/** a fleet line with its plans → the store's availability entry { line, model, left, plans: [{ id, perDay, total, was, save, deal }] } */
export const availOf = (l, MODELS) => ({
  line: { model: l.model, units: l.units, price: baht(l.basePricePerDay), id: l.id },
  model: MODELS[l.model] || { id: l.model, name: l.modelName, type: l.type, cc: l.engineCc, gear: l.gear, tank: 5, note: '', color: '#8c8f9b' },
  left: l.left,
  plans: l.plans.map((p) => ({ id: p.code, perDay: baht(p.quote.perDay), total: baht(p.quote.total), was: baht(p.quote.was), save: baht(p.quote.save),
    deal: p.quote.deal ? { pct: p.quote.deal.discountPct, label: t(p.quote.deal.labelTh) } : null })),
});

/** a booking from the API → the store's booking */
export const bookingOf = (b, { shop = false } = {}) => ({
  /* the shop's view never shows a PIN this browser kept: the traveller tells it to the shop at pick-up (QA-01) */
  id: b.refNo, uuid: b.id, pin: shop ? null : b.pin || pins()[b.refNo] || null, shopId: b.shopSlug,
  /* the shop as the booking knows it: the pages show a shop that is no longer listed (closed, suspended) from this */
  shopCard: b.shopName ? { slug: b.shopSlug, nameTh: b.shopName, nameEn: b.shopNameEn, areaName: b.areaName, city: b.shopCity, lat: b.shopLat, lng: b.shopLng,
    openTime: b.openTime, closeTime: b.closeTime } : null,
  from: dayTh(b.pickAt), to: dayTh(b.returnAt), pick: timeTh(b.pickAt), drop: timeTh(b.returnAt), days: b.rentalDays,
  lines: b.items.map((i) => ({ model: i.model, modelName: i.modelName, plan: i.ratePlanCode, planName: i.planName ? (LANG === 'en' && i.planNameEn ? i.planNameEn : i.planName) : null, qty: i.quantity, perDay: baht(i.pricePerDay), total: baht(i.lineAmount), was: baht(i.wasAmount) || 0 })),
  addons: b.addons.map((a) => ({ id: a.code, label: t(a.name), price: baht(a.unitPrice), per: a.chargePer === 'day' ? 'day' : 'once', total: baht(a.lineAmount) })),
  returnedAt: b.returnedAt || null,   // when the shop took the bike back (the review window counts from it)
  bikes: b.bikeCount, rent: baht(b.rentAmount), extra: baht(b.addonsAmount), total: baht(b.totalAmount), save: baht(b.discountAmount),
  payNow: baht(b.payNowAmount), payAtShop: baht(b.payAtShopAmount), deposit: baht(b.depositAmount), commission: baht(b.commissionAmount),
  status: STATUS[b.status] || b.status, apiStatus: b.status, pay: b.paymentMode === 'pay_now' ? 'now' : 'shop',
  guest: b.guest && { first: b.guest.firstName, last: b.guest.lastName, email: b.guest.email || '', phone: b.guest.phone || '', country: b.guest.countryCode, licence: b.guest.licenceType,
    hidden: !!b.guest.contactHidden,   // over for more than a week: the shop no longer gets the contact (server/lib/contact.js)
    rider: b.guest.riderFirstName ? { first: b.guest.riderFirstName, last: b.guest.riderLastName } : null },   // booked for someone else
  stay: b.deliveryAddress || '', arrival: b.arrivalNote || '', note: b.specialRequest || '', createdAt: b.createdAt,
  cancelledAt: b.cancelledAt, fee: baht(b.cancelFee) ?? 0, cancelFeeNow: baht(b.cancelFeeNow),
  freeCancelUntil: b.freeCancelUntil,
  rules: b.rules || null, rulesAsBooked: !!b.rulesAsBooked,   // the shop's rules as booked (0065): the booking page and the return's charges
  packageOff: baht(b.packageDiscount) || 0, package: b.packageId ? { id: b.packageId } : null,   // booked as a package: its discount (0026)
  /* the shop's PMS: pending, synced, conflict (overbooked: the shop has until the deadline, then the traveller may cancel free or move) */
  pmsStatus: b.pmsStatus, cancelledBy: b.cancelledBy || null, movedTo: b.movedToBookingId ? true : null,
  pmsShort: (b.overbookingShort || []).map((x) => ({ model: x.model, qty: x.qty })),
  overbooking: b.overbooking ? { deadline: b.overbooking.deadline, late: b.overbooking.late } : null,
  review: b.review && { score: Number(b.review.score), text: b.review.body || '', at: b.review.publishedAt, hidden: b.review.status !== 'published',
    reply: b.review.shopReply || '', repliedAt: b.review.shopRepliedAt || null },
});

/** what the booking page sends → POST /api/bookings */
export const bookingIn = ({ shopId, search, lines, addons, guest, payAll, stay, arrival, note, package: pack }) => ({
  shop: shopId, from: search.from, to: search.to, pick: search.pick, drop: search.drop,
  lines: lines.filter((l) => l.qty > 0).map((l) => ({ model: l.model, plan: l.plan, qty: l.qty })),
  addons: addons || [],
  guest: { firstName: guest.first, lastName: guest.last, email: guest.email, phone: guest.phone.replace(/\s+/g, '') || guest.phone,
    countryCode: /^[A-Za-z]{2}$/.test(guest.country || '') ? guest.country.toUpperCase() : 'ZZ', licenceType: guest.licence || 'th' },   // ZZ: a country not on the list
  ...(guest.rider && { rider: { firstName: guest.rider.first, lastName: guest.rider.last } }),
  paymentMode: payAll ? 'pay_now' : 'at_shop',
  ...(stay && { deliveryAddress: stay }), ...(stay && arrival && { arrivalNote: arrival }), ...(note && { specialRequest: note }),
  /* a package (0026): the server books its trip in the same transaction and prices the discount itself */
  ...(pack && { package: { id: pack.uuid, departureId: pack.departureId, day: pack.day, adults: pack.adults, children: pack.children || 0, ...(pack.pickupAddress && { pickupAddress: pack.pickupAddress }) } }),
});
export { satang };
