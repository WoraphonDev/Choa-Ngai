/* The web app on the real backend (server/, docs/API.md). When /api answers, the store keeps its shape but takes
   its bookings, availability, saved shops, chats and the partner's shop from the API.
   While developing (vite dev): when it does not answer the app runs on its own sample data in localStorage, and
   ?data=local in the address forces that. On the built site there is no sample data: a visitor would see made-up
   bookings and income with nothing saying so, and "book" something that exists only in their browser. There, an API
   that does not answer shows "cannot connect" with a way to try again (FIX-14). A build made to be a demo with no
   server at all says so itself (VITE_DATA=local). Money from the API is in satang; the pages work in baht. */

import { ADMIN, PARTNER } from './app-id.js';
import { applySettings } from './config.js';
import { thaiClock, thaiDay } from './thai-time.js';
import { applyChoices } from './data/choices.js';
import { applySponsors } from './data/sponsors.js';
import { taxState } from './data/tax-invoice.js';
import { dataMode } from './data-mode.js';
import { t, LANG } from './i18n.js';
import { chosenFirst } from './shop-choice.js';
import { noAnswer, nobodyThere, whyOf } from './shop-live.js';

const BUILT = !!import.meta.env?.PROD, DEMO_BUILD = import.meta.env?.VITE_DATA === 'local';
let sick = false;   // the server answered the last look, and could not
async function healthy(ms) {
  sick = false;
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), ms);
    const r = await fetch('/api/health', { signal: ctl.signal, credentials: 'same-origin' }); clearTimeout(timer);
    sick = r.status >= 500;
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}
/* the built site with no API: said plainly, in place of the page, with a button that tries again. The shop site also comes here when the
   server answers but the shop's data does not come (store.js): an empty shop would look like one with no bookings. why: shop-live.js */
const online = () => globalThis.navigator?.onLine !== false;
export async function cannotConnect(why = !online() ? 'offline' : sick ? 'server' : null) {
  const C = await import('@gecko-ui-kit/components');   // only when needed: the seed script loads this file without a browser
  const box = document.getElementById('app') || document.body;
  box.innerHTML = `<main class="cn-offline">${C.empty('alert', t('เชื่อมต่อระบบไม่ได้ในตอนนี้'), why === 'server' ? t(PARTNER ? 'ระบบของเราขัดข้องชั่วคราว ลองอีกครั้งในอีกสักครู่ ข้อมูลของร้านยังอยู่ครบ' : 'ระบบของเราขัดข้องชั่วคราว ลองอีกครั้งในอีกสักครู่ ข้อมูลการจองของคุณยังอยู่ครบ')
    : t('ตรวจอินเทอร์เน็ตของคุณ แล้วลองอีกครั้ง ข้อมูลการจองของคุณยังอยู่ครบ'),
    `<button type="button" class="gk-btn gk-btn--primary" data-retry>${t('ลองอีกครั้ง')}</button>`)}</main>`;
  box.querySelector('[data-retry]').addEventListener('click', () => location.reload());
  document.title = t('เชื่อมต่อระบบไม่ได้ในตอนนี้');
  if (PARTNER) setInterval(async () => { if (await healthy(6000)) location.reload(); }, 10_000);   // the server is back: the page opens by itself
}
/* the shop site opening while the server hangs: words on the page instead of a white one, and after a while the way to try again */
if (PARTNER && typeof document !== 'undefined') {
  const app = () => document.getElementById('app'), empty = () => app() && !app().querySelector('.gk-top, .cn-offline');
  setTimeout(() => { if (empty()) app().innerHTML = `<main class="cn-offline"><p class="cn-busy"><span>${t('กำลังเปิด…')}</span></p></main>`; }, 1500);
  setTimeout(() => { if (app() && !app().querySelector('.gk-top, [data-retry]')) cannotConnect(); }, 25_000);
}
async function detect() {
  if (typeof location === 'undefined') return false;   // no browser (the seed script loads the store): the sample data
  const mode = (health) => dataMode({ isProd: BUILT, demoBuild: DEMO_BUILD, search: location.search, health });
  let now = mode();
  /* the built site: a slow phone network gets its time (6 s, then 10 s more) */
  for (const ms of BUILT ? [6000, 10000] : [1500]) if (now !== 'api' && now !== 'sample') now = mode(await healthy(ms));
  if (now !== 'unreachable') return now === 'api';
  await cannotConnect();
  return new Promise(() => {});   // nothing else starts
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
/* a request nobody answered (or the server could not): the shop site looks whether the rest of what it shows still loads (store.js) */
let unanswered = () => {};
export const onUnanswered = (fn) => { unanswered = fn; };

/** fetch /api/<path> as JSON with the session cookie; errors become ApiError { status, code }.
    403 reauth_required: confirm it is you (src/reauth.js), then the same request once more */
export async function api(path, { method = 'GET', body, shop, key, again = false } = {}) {
  const sending = fetch(`/api${path}`, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }), ...(shop && { 'x-shop-id': shop }), ...(key && { 'idempotency-key': key }) },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,   // a FormData: files (shop photos)
  });
  const r = await sending.catch((e) => { unanswered(e); throw e; });
  const json = await r.json().catch(() => ({}));
  if (r.status === 403 && json?.error === 'reauth_required' && reauth && !again) {
    if (await reauth({ path, method })) return api(path, { method, body, shop, key, again: true });
    throw new ApiError(403, { error: 'reauth_cancelled' });
  }
  if (!r.ok) { const e = new ApiError(r.status, json); if (noAnswer(e) || (r.status === 401 && shop)) unanswered(e); throw e; }
  return json;
}

/* a booking sent twice is made once (bug ลค-08; server/lib/request-key.js): the same content sent again, because the answer
   never came, carries the key it had. Another content, or the next booking after one that was made, gets a new one */
const sent = new Map();
export const randomKey = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;   // a UUID, also where crypto.randomUUID is not (a page over plain http)
  return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join(''); };
export async function postOnce(path, body, as = path) {
  const text = JSON.stringify(body);
  if (sent.get(as)?.text !== text) sent.set(as, { text, key: randomKey() });
  const r = await api(path, { method: 'POST', body, key: sent.get(as).key });
  sent.delete(as);
  return r;
}
/** the answer never came: what that very request made, asked by its own key (server/lib/request-key.js) → { booking } or { tourBooking }, or null: it
    made nothing. Throws when the server cannot be asked. as: what it was sent as (postOnce) */
export async function askMade(as) {
  const key = sent.get(as)?.key; if (!key) return null;
  const r = await api(`/me/requests/${key}`);
  if (!r.booking && !r.tourBooking) return null;
  sent.delete(as);
  return r;
}
/** the same, asked for up to about 4 seconds: the request may still be on its way. Cannot be asked at all: { code: 'unsure' } is thrown */
export async function madeAfterAll(as) {
  let asked = false;
  for (const wait of [0, 1500, 2500]) {
    if (wait) await new Promise((ok) => { setTimeout(ok, wait); });
    try { const r = await askMade(as); if (r) return r; asked = true; } catch { asked = false; }
  }
  if (!asked) throw Object.assign(new Error('unsure'), { code: 'unsure' });
  return null;
}
/** the answer never came but the booking says it was done: the same content asked for later is a new request */
export const forgetOnce = (start) => { for (const k of sent.keys()) if (k.startsWith(start)) sent.delete(k); };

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
/** help: the questions the help page has, { codes, en: some are in English } (told with the settings; undefined: not told, all are taken as there).
    what the server offers: { payments } (paying online when booking) · { partnerUrl, siteUrl } when the shop site has its own
    address and its own sign-in (server/lib/partner-site.js) */
export const config = REMOTE ? await api('/config').catch(() => ({ payments: false })) : { payments: true };
/* the platform's settings from the back office (commission, insurance prices, review days...): src/config.js keeps the
   defaults for the demo without a server and for when this call fails */
if (REMOTE) await Promise.all([api('/settings').then((r) => { applySettings(r.settings); config.help = r.help; }, () => {}),
  /* and the lists people pick from (src/data/choices.js keeps the starting rows for the same cases) */
  api('/choices').then((r) => applyChoices(r.choices), () => {}),
  /* the sponsors showing today (หลังบ้าน › ผู้สนับสนุน): only the customer site shows them; none when the call fails */
  ...(PARTNER || ADMIN ? [] : [api('/sponsors').then((r) => applySponsors(r.sponsors, LANG), () => applySponsors([]))])]);
/** the person as the server knows them, the shop this tab shows first of their shops (shop-choice.js). null: signed out.
    shopGone: this tab showed a shop they are not in the team of any more, and what it was called */
export const whoAmI = async () => { const r = await api('/me'); return r.user ? inOrder(r) : null; };
export const inOrder = (m) => { const { shops, gone } = chosenFirst(m.user.id, m.shops, undefined, { keep: PARTNER }); return { ...m, shops, shopGone: gone }; };
/* "no answer" is not "signed out": it would ask someone who is signed in to sign in again, or someone with a shop to apply for one.
   A 500 stops the shop site only: a customer goes on as a visitor, or one account's trouble would close the whole site to them.
   The back office asks its own server who it is (src/apps/admin/main.js) */
const meOrStop = async (tries = 2) => {
  try { return await whoAmI(); } catch (e) {
    if (ADMIN || !(PARTNER ? noAnswer : nobodyThere)(e)) return null;
    if (tries) { await new Promise((ok) => { setTimeout(ok, 1500); }); return meOrStop(tries - 1); }
    await cannotConnect(whyOf(e, online()));
    return new Promise(() => {});
  }
};
export let me = REMOTE ? await meOrStop() : null;

/** which side's signed-in data this page may ask for: both on one address, else only its own (the server refuses the rest) */
export const SHOP_SIDE = !config.partnerUrl || PARTNER, GUEST_SIDE = !config.partnerUrl || !PARTNER;

export const baht = (satang) => (satang == null ? null : satang / 100);
export const satang = (b) => Math.round(b * 100);

/* ---------- shapes: the API's → the ones the pages were written for ---------- */
const STATUS = { confirmed: 'confirmed', picked_up: 'riding', returned: 'done', no_show: 'noshow', cancelled: 'cancelled' };
const PINS = 'choungang:pins';   // the PIN is shown once by the API (it keeps only a hash): this tab remembers its own
/* kept for this tab's session only (sessionStorage), and for the account that booked: { who: user id, pins: { ref: pin } }.
   Nothing stays on the device after the tab is closed: the booking page then says the PIN is in the confirmation email
   (FIX-23). Another account signing in in the same tab finds them gone, not a traveller's PINs (QA-01) */
let pinOwner = null;
const box = () => { try { return sessionStorage; } catch { return null; } };
const stored = () => { try { const s = JSON.parse(box()?.getItem(PINS)); return s && typeof s.pins === 'object' ? s : null; } catch { return null; } };
const pins = () => { const s = stored(); return s && pinOwner && s.who === pinOwner ? s.pins : {}; };
export const rememberPin = (ref, pin) => { if (!pinOwner) return; try { box()?.setItem(PINS, JSON.stringify({ who: pinOwner, pins: { ...pins(), [ref]: pin } })); } catch {} };
/** the PIN of a booking this account made in this tab, or null: a bike's (bookingOf below) and a trip's (src/tours.js) alike */
export const pinOf = (ref) => pins()[ref] || null;
/** signing out: the next person on this browser does not get the PINs (QA L14) */
export const forgetPins = () => { try { box()?.removeItem(PINS); localStorage.removeItem(PINS); } catch {} };
/** who is signed in now (store.js): the PINs of anyone else are dropped */
export const pinsFor = (userId) => {
  pinOwner = userId || null;
  try { localStorage.removeItem(PINS); } catch {}   // what earlier versions kept on the device
  const s = stored();
  if (box()?.getItem(PINS) && (!s || s.who !== pinOwner)) forgetPins();
};
pinsFor(me?.user?.id);

/** a fleet line with its plans → the store's availability entry { line, model, left, plans: [{ id, perDay, total, was, save, deal }] } */
export const availOf = (l, MODELS) => ({
  line: { model: l.model, units: l.units, price: baht(l.basePricePerDay), id: l.id },
  model: MODELS[l.model] || { id: l.model, name: l.modelName, type: l.type, cc: l.engineCc, gear: l.gear, tank: 5, note: '', color: '#8c8f9b' },
  left: l.left, minDays: l.minRentalDays || 1,
  /* total, perDay, was: the rent. payTotal: with the booking fee, for one bike; payPerDay and payWas go beside it */
  plans: l.plans.map((p) => ({ id: p.code, perDay: baht(p.quote.perDay), total: baht(p.quote.total), was: baht(p.quote.was), save: baht(p.quote.save),
    fee: baht(p.bookingFee.amount), feeSaved: baht(p.bookingFee.saved), payTotal: baht(p.payTotal), payPerDay: baht(p.payPerDay), payWas: baht(p.payWas) || 0,
    deal: p.quote.deal ? { pct: p.quote.deal.discountPct, label: t(p.quote.deal.labelTh) } : null })),
});

/** a booking's extensions (server: src/data/extension.js extensionOf) in baht, with days and clocks as the pages show them */
const extOf = (x) => {
  if (!x) return null;
  const one = (e) => e && { id: e.id, status: e.status, days: e.days, amount: baht(e.totalAmount), to: thaiDay(e.returnAt), drop: thaiClock(e.returnAt), wasTo: thaiDay(e.fromAt), wasDrop: thaiClock(e.fromAt), lines: e.lines, over: e.overDays > 0 ? { days: e.overDays, to: thaiDay(e.overReturnAt), drop: thaiClock(e.overReturnAt) } : null };
  return { freeLeft: x.freeLeft, usedDays: x.usedDays, amount: baht(x.amount), was: x.returnWas ? [thaiDay(x.returnWas), thaiClock(x.returnWas)] : null, waiting: one(x.waiting), last: one(x.last),
    noPaper: x.accepted.filter((e) => !e.onPaper).reduce((n, e) => n + baht(e.totalAmount), 0) };   // on no tax invoice yet
};
/** days past the free ones (0100): on a rental's first booking its parts, the one being paid for and the one the shop's yes left to book;
    on a part, whose it is. more: what was added to this rental, beside its own total */
const spanOf = (x) => ({ from: thaiDay(x.pickAt), pick: thaiClock(x.pickAt), to: thaiDay(x.returnAt), drop: thaiClock(x.returnAt), days: x.rentalDays });
const partsIn = (b) => ({
  partOf: b.partOf ? { id: b.partOf.ref, to: thaiDay(b.partOf.returnAt), drop: thaiClock(b.partOf.returnAt) } : null,
  parts: (b.parts || []).map((x) => ({ id: x.refNo, ...spanOf(x), total: baht(x.totalAmount), status: STATUS[x.status] || x.status, unused: x.unused, commission: baht(x.commissionAmount), plus: x.plus ? x.plus.amount / 100 : 0 })),
  added: { days: b.added?.days || 0, amount: baht(b.added?.amount || 0) }, more: baht((b.extension?.amount || 0) + (b.added?.amount || 0)), partFees: baht(b.partFees || 0),
  partWaiting: b.partWaiting ? { id: b.partWaiting.refNo, review: !!b.partWaiting.review, ...spanOf(b.partWaiting) } : null,
  partOffer: b.partOffer ? { to: thaiDay(b.partOffer.returnAt), drop: thaiClock(b.partOffer.returnAt), days: b.partOffer.days } : null,
});
/** a booking from the API → the store's booking */
export const bookingOf = (b, { shop = false } = {}) => ({
  /* the shop's view never shows a PIN this browser kept: the traveller tells it to the shop at pick-up (QA-01) */
  id: b.refNo, uuid: b.id, pin: shop ? null : b.pin || pinOf(b.refNo), shopId: b.shopSlug,
  /* the shop as the booking knows it: the pages show a shop that is no longer listed (closed, suspended) from this */
  shopPhone: b.shopPhone || '', shopContact: b.shopContact || null,   // only while the booking is confirmed, out or returned
  shopCard: b.shopName ? { slug: b.shopSlug, nameTh: b.shopName, nameEn: b.shopNameEn, areaName: b.areaName, city: b.shopCity, lat: b.shopLat, lng: b.shopLng,
    openTime: b.openTime, closeTime: b.closeTime } : null,
  from: thaiDay(b.pickAt), to: thaiDay(b.returnAt), pick: thaiClock(b.pickAt), drop: thaiClock(b.returnAt), days: b.rentalDays + (b.extension?.usedDays || 0) + (b.added?.days || 0),
  ...partsIn(b),
  bookedDays: b.rentalDays, ext: extOf(b.extension), extendOpen: !!b.extendOpen, extendStop: b.extendStop || { part: null, last: null },   // days: until the return as it is now; every amount below is of the booked ones, and ext.amount beside them (0099)
  lines: b.items.map((i) => ({ model: i.model, big: !!i.needsBigBikeLicence, modelName: i.modelName, plan: i.ratePlanCode, planName: i.planName ? (LANG === 'en' && i.planNameEn ? i.planNameEn : i.planName) : null, qty: i.quantity, perDay: baht(i.pricePerDay), total: baht(i.lineAmount), was: baht(i.wasAmount) || 0 })),
  addons: b.addons.map((a) => ({ id: a.code, label: (LANG === 'en' && a.nameEn) || t(a.name), price: baht(a.unitPrice), per: a.chargePer === 'day' ? 'day' : 'once', total: baht(a.lineAmount) })),
  returnedAt: b.returnedAt || null,   // when the shop took the bike back (the review window counts from it)
  bikes: b.bikeCount, rent: baht(b.rentAmount), extra: baht(b.addonsAmount), total: baht(b.totalAmount), save: baht(b.discountAmount),
  payNow: baht(b.payNowAmount), payAtShop: baht(b.payAtShopAmount), deposit: baht(b.depositAmount), commission: baht(b.commissionAmount),
  ...(b.plus && { plus: { rate: b.plus.rate, amount: baht(b.plus.amount) } }),   // ร้านแนะนำพลัส, on the shop's side only (0103)
  status: STATUS[b.status] || b.status, apiStatus: b.status, pay: b.paymentMode === 'pay_now' ? 'now' : 'shop',
  guest: b.guest && { first: b.guest.firstName, last: b.guest.lastName, email: b.guest.email || '', phone: b.guest.phone || '', country: b.guest.countryCode, licence: b.guest.licenceType,
    hidden: !!b.guest.contactHidden, hiddenWhy: b.guest.contactWhy || null,   // over for more than a week, cancelled or not picked up: the shop does not get the contact (server/lib/contact.js)
    rider: b.guest.riderFirstName ? { first: b.guest.riderFirstName, last: b.guest.riderLastName } : null },   // booked for someone else
  stay: b.deliveryAddress || '', arrival: b.arrivalNote || '', note: b.specialRequest || '', createdAt: b.createdAt,
  customerPaid: !!b.customerPaid,   // the shop's pages: the booking fee is paid, never how much (0104)
  cancelledAt: b.cancelledAt, fee: baht(b.cancelFee) ?? 0, cancelFeeNow: baht(b.cancelFeeNow),
  cancelNow: b.cancelNow ? { paid: baht(b.cancelNow.paid), refund: baht(b.cancelNow.refund), fee: baht(b.cancelNow.fee), hand: baht(b.cancelNow.hand || 0), pretend: baht(b.cancelNow.pretend || 0) } : null,   // what cancelling would do as this was read (0093)
  /* new dates waiting for the rest of the booking fee (0095). endsAt: on this page's own stopwatch, so a wrong clock counts the same */
  dateChange: b.dateChange ? { id: b.dateChange.id, from: thaiDay(b.dateChange.pickAt), to: thaiDay(b.dateChange.returnAt), pick: thaiClock(b.dateChange.pickAt), drop: thaiClock(b.dateChange.returnAt), days: b.dateChange.rentalDays,
    total: baht(b.dateChange.totalAmount), due: baht(b.dateChange.due), payBy: b.dateChange.expiresAt, endsAt: performance.now() + b.dateChange.leftSeconds * 1000, simulate: b.dateChange.simulate, trial: !!b.dateChange.trial, payHere: !!b.dateChange.payHere, linked: !!b.dateChange.linked,
    freeUntilNow: b.dateChange.freeUntilNow } : null,
  refundAt: b.feeRefund?.sent != null ? { sent: baht(b.feeRefund.sent), going: baht(b.feeRefund.going), held: baht(b.feeRefund.held), hand: baht(b.feeRefund.hand || 0), handed: baht(b.feeRefund.handed || 0), pretend: baht(b.feeRefund.pretend || 0) } : null,   // where it is by now (0122); null: only pretended
  /* given back by the team though the rules did not ask for it, once it is agreed (0153): the same shape as refundAt */
  feeGiven: b.feeGiven ? { amount: baht(b.feeGiven.amount), sent: baht(b.feeGiven.sent), going: baht(b.feeGiven.going), held: baht(b.feeGiven.held), hand: baht(b.feeGiven.hand || 0), handed: baht(b.feeGiven.handed || 0) } : null,
  feeRefund: b.feeRefund ? baht(b.feeRefund.amount) : null,   // cancelled after the booking fee was paid: what is owed back, 0 for none
  feeParts: (b.feePartRefunds || []).map((x) => ({ amount: baht(x.amount), sent: baht(x.sent), going: baht(x.going), held: baht(x.held), hand: baht(x.hand || 0), handed: baht(x.handed || 0) })),
  /* a refund the team transfers itself, and the account it goes to: the last 4 (0148) */
  payout: b.payout ? { ...b.payout, amount: baht(b.payout.amount), done: b.payout.done.map((d) => ({ ...d, amount: baht(d.amount) })) } : null,   // given back to the card for new dates that cost less, each time by itself (0143)
  freeCancelUntil: b.freeCancelUntil,
  bookingFee: b.bookingFee ? baht(b.bookingFee.amount) : null, feeSaved: b.bookingFee ? baht(b.bookingFee.saved) : 0,   // payTotalOf (booking-status.js) is the rent with it
  feePaid: b.feePayment?.status === 'paid' ? baht(b.feePayment.paidAmount) : null, payBy: b.feePayment?.status === 'awaiting' ? b.feePayment.expiresAt : null,   // 0088
  feeMoney: b.feeMoney ? { checking: b.feeMoney.checking, returning: baht(b.feeMoney.returning), returned: baht(b.feeMoney.returned), held: baht(b.feeMoney.held || 0), hand: baht(b.feeMoney.hand || 0), handed: baht(b.feeMoney.handed || 0) } : null, feeLinked: !!b.feePayment?.linked,   // money that came in and is not used for it; given a way to pay at the provider (0121)
  rules: b.rules || null, rulesAsBooked: !!b.rulesAsBooked,   // the shop's rules as booked (0065): the booking page and the return's charges
  packageOff: baht(b.packageDiscount) || 0, package: b.packageId ? { id: b.packageId } : null,   // booked as a package: its discount (0026)
  /* the shop's PMS: pending, synced, conflict (overbooked: the shop has until the deadline, then the traveller may cancel free or move) */
  pmsStatus: b.pmsStatus, cancelledBy: b.cancelledBy || null, movedTo: b.movedToBookingId || b.moved ? true : null, movedRef: b.movedRef || null,   // moved: all the first shop is told
  pmsShort: (b.overbookingShort || []).map((x) => ({ model: x.model, qty: x.qty })),
  overbooking: b.overbooking ? { deadline: b.overbooking.deadline, late: b.overbooking.late, cannotSupply: !!b.overbooking.cannotSupply } : null, supplyReason: b.cannotSupplyReason || '',
  taxInvoice: b.taxInvoice ? { ...b.taxInvoice, state: taxState(b.taxInvoice.status, b) } : null,   // a tax invoice asked for (0082); never the buyer's details
  laterTax: (b.laterTaxInvoices || []).map((t) => ({ ...t, state: t.status === 'issued' ? 'done' : t.status === 'fix' ? 'fix' : 'todo' })),   // for extensions agreed to after the first was issued (0099)
  taxCan: b.taxCan || null,
  review: b.review && { score: Number(b.review.score), text: b.review.body || '', at: b.review.publishedAt, hidden: b.review.status !== 'published',
    reply: b.review.shopReply || '', repliedAt: b.review.shopRepliedAt || null },
});

/** the bikes, add-ons and package a price is asked for → POST /api/bookings/quote */
export const quoteIn = ({ shopId, search, lines, addons, package: pack }) => ({
  shop: shopId, from: search.from, to: search.to, pick: search.pick, drop: search.drop,
  lines: lines.filter((l) => l.qty > 0).map((l) => ({ model: l.model, plan: l.plan, qty: l.qty })), addons: addons || [],
  ...(pack && { package: { id: pack.uuid, adults: pack.adults, children: pack.children || 0, ...(pack.departureId && { departureId: pack.departureId }), ...(pack.day && { day: pack.day }) } }),
});

/** what the booking page sends → POST /api/bookings. expected: the price the traveller saw (baht); another by now → 409 price_changed */
export const bookingIn = ({ shopId, search, lines, addons, guest, payAll, stay, arrival, note, package: pack, taxInvoice, expected }) => ({
  shop: shopId, from: search.from, to: search.to, pick: search.pick, drop: search.drop,
  lines: lines.filter((l) => l.qty > 0).map((l) => ({ model: l.model, plan: l.plan, qty: l.qty })),
  addons: addons || [],
  guest: { firstName: guest.first, lastName: guest.last, email: guest.email, phone: guest.phone.replace(/\s+/g, '') || guest.phone,
    countryCode: /^[A-Za-z]{2}$/.test(guest.country || '') ? guest.country.toUpperCase() : 'ZZ', licenceType: guest.licence || 'th' },   // ZZ: a country not on the list
  ...(guest.rider && { rider: { firstName: guest.rider.first, lastName: guest.rider.last } }),
  paymentMode: payAll ? 'pay_now' : 'at_shop',
  ...(stay && { deliveryAddress: stay }), ...(stay && arrival && { arrivalNote: arrival }), ...(note && { specialRequest: note }),
  ...(expected && { expected: { totalAmount: satang(expected.total), bookingFee: satang(expected.fee) } }),
  ...(taxInvoice && { taxInvoice }),   // the buyer, for a full tax invoice (0082)
  /* a package (0026): the server books its trip in the same transaction and prices the discount itself */
  ...(pack && { package: { id: pack.uuid, departureId: pack.departureId, day: pack.day, adults: pack.adults, children: pack.children || 0, ...(pack.pickupAddress && { pickupAddress: pack.pickupAddress }) } }),
});

