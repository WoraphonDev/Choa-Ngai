/* The signed-in traveller: book, see and cancel bookings, review, saved shops, chats with shops.
   Every query runs as the user (withCtx); RLS lets them touch only their own rows. */
import { hashPin } from '../lib/pin.js';
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { body, checkPeriod, day, guestName, note, parse, period, phone, plainName, ref, slug, userId, uuid } from '../lib/http.js';
import { bookingStripe, onlineOffered, shopDestination } from '../lib/booking-online.js';
import { checkoutUrl, createCheckout, expireCheckout } from '../lib/stripe-checkout.js';
import { loadOffers } from '../lib/offers.js';
import { feeBack, notifySelf } from '../lib/notify.js';
import { bookingBell, clip, myShortName, teamBell } from '../lib/shop-bell.js';
import { addonAmount, daysOf, newPin, newRef, bookingCancelFee } from '../lib/pricing.js';
import { checkOpen, closedFor, hoursOf } from '../lib/hours.js';
import { settingsOf } from '../lib/settings.js';
import { checkLead, feeProvider, holdTerms, mayCollect, trialPay } from '../lib/holds.js';
import { hideContacts, shownName } from '../lib/shop-text.js';
import { contactShown, forShop, shopContactOf, withShopContact } from '../lib/contact.js';
import { keepKey, keyOf, madeBefore, madeWith } from '../lib/request-key.js';
import { copyFee, feeChange, partRefund, waysOf, feeOf, feeOfBooking, feeOut, feeQuoter, feeTerms, refee, paidOf, repeatShops, saveFee, updateFee } from '../lib/booking-fee.js';
import { tellDatesChanged, waitingChange } from '../lib/date-change.js';
import { INTERNAL, MOVED_AWAY, NOT_FOR_TRAVELLER, without } from '../lib/booking-fields.js';
import { extendOpen, stopOf } from '../lib/extension.js';
import { extensionOf, partsOf } from '../../src/data/extension.js';
import { FIRST, isPart, notAPart } from '../lib/rental-parts.js';
import { reasonTexts } from '../lib/application-review.js';
import { choicesOf, nameNow } from '../lib/choices.js';
import { SHOP_FIELDS, shopCard } from './public.js';
import { mediaUrl } from '../lib/storage.js';
import { queueDeliver, queueAfterChange } from '../pms/queue.js';
import { insertTourBooking, cancelPackageTrip, tourBookingOut } from './tours.js';
import { packageForBooking } from './packages.js';
import { cancelForShop, settingNow } from '../lib/cancel.js';
import { packageOff } from '../../src/data/tours.js';
import { TaxInvoiceIn, buyerOf, requestOf, saveRequest } from '../lib/tax-invoice.js';
import { guestChat } from './chat.js';
import { customerExtensionRoutes } from './extensions.js';
import { withShopWord } from '../../src/data/shop-word.js';


/** what is said of the ways a refund goes: only when the team transfers some of it, or some of it was pretended and some not */
const mixedWays = async (tx, id, paid) => { const w = await waysOf(tx, id); return (w.hand > 0 || (w.pretend > 0 && w.pretend < paid)) && w; };
/** where a booking that moved is now: the last of the line, all of them this traveller's */
const movedRef = async (tx, id, customerId) => (await tx`with recursive line as (select id, ref_no, moved_to_booking_id, 1 as n from booking.bookings where id = ${id} and customer_id = ${customerId}
    union all select x.id, x.ref_no, x.moved_to_booking_id, l.n + 1 from line l join booking.bookings x on x.id = l.moved_to_booking_id and x.customer_id = ${customerId} where l.n < 50)
  select ref_no from line order by n desc limit 1`)[0]?.refNo ?? null;
/* what the traveller's own answers and data export leave out (lib/booking-fields.js, QA L24) */
export const forTraveller = (b) => (b ? without(b, [...INTERNAL, ...NOT_FOR_TRAVELLER]) : b);
/** a booking as its traveller sees it, with its booking fee in baht (0085: bookingFee, payTotal; neither on a booking from
    before the fee). bookingDetail itself never has the fee: the shop's pages and emails are made from it */
export async function travellerDetail(tx, where) {
  const b = await bookingDetail(tx, where), money = b && await feeOfBooking(tx, b);
  const paid = money?.feePayment?.paidAmount ?? 0;
  /* paid here for the days past the free ones and not going back, beside this booking's own fee (0100). Never in what the shop reads */
  const [more] = b?.parts.length || b?.partsOff.length ? await tx`select coalesce(sum(f.paid_amount), 0)::bigint as fees from booking.booking_fees f join booking.bookings x on x.id = f.booking_id
    where x.rental_id = ${b.id} and not exists (select 1 from booking.fee_refunds r where r.booking_id = x.id)` : [];
  /* the shop's contacts come with the confirmation and go when it is cancelled (lib/contact.js) */
  /* days being paid for: has money come in that a person looks at (0121)? · moved to another shop: the booking it is now, however many times it moved */
  if (b?.partWaiting) b.partWaiting.review = !!(await tx`select (pay.fee_money(id) ->> 'checking')::boolean as yes from booking.bookings where ref_no = ${b.partWaiting.refNo}`)[0]?.yes;
  return b && { ...forTraveller(withShopContact(b)), ...(b.movedToBookingId && { movedRef: await movedRef(tx, b.movedToBookingId, b.customerId) }), ...money, ...(more && { partFees: Number(more.fees) }),
    /* why the shop had no bike, or cancelled: typed by the shop, so without the contacts in it */
    cannotSupplyReason: hideContacts(b.cannotSupplyReason), ...(b.cancelledBy === 'shop' && { cancelReason: hideContacts(b.cancelReason) }),
    /* what cancelling at this moment would do with the booking fee and cost at the shop (lib/cancel.js). The page shows it and
       sends it back with the cancellation, which goes through only while it is still so */
    ...(b.status === 'confirmed' && { dateChange: await waitingChange(tx, b),   // new dates waiting for the rest of the booking fee (0095); null: none
      cancelNow: { paid, refund: b.cancelFree ? paid : 0, fee: b.cancelFeeNow, ...(b.cancelFree && paid > 0 && await mixedWays(tx, b.id, paid)) } }),   // and which way it goes: transferred by the team when it was paid too long ago (0148)
    ...(isPart(b) && { cancelNow: undefined, cancelFeeNow: null, cancelFree: false }),   // never cancelled by its traveller (0100)
    ...(b.status === 'picked_up' && !isPart(b) && { extendOpen: await extendOpen(tx), partOffer: (await tx`select return_at, days from booking.part_offer(${b.id})`)[0] ?? null, extendStop: await stopOf(tx, b.id) }) };   // may they ask for more days (0099); one already asked goes on either way
}

/** A booking with its shop, bikes, add-ons and main driver, as the traveller (or the shop) sees it. */
export async function bookingDetail(tx, where) {
  const [b] = await tx`
    select b.*, clock_timestamp() as read_at,   -- the database's time as this was read: what a cancellation is judged by
           coalesce(b.shop_rules, shop.rules_json(b.shop_id)) as rules,   -- the shop's rules as booked (0065); older bookings: as they are now
           s.slug as shop_slug, s.name_th as shop_name, s.name_en as shop_name_en, s.area_name, s.phone as shop_phone,
           s.email as shop_email, s.line_contact as shop_line, s.facebook_url as shop_facebook, s.instagram_url as shop_instagram, s.tiktok_url as shop_tiktok,
           (select u.language from core.users u where u.id = b.customer_id) as customer_language,   -- the emails' language (null when RLS hides it: Thai)
           to_char(s.open_time, 'HH24:MI') as open_time, to_char(s.close_time, 'HH24:MI') as close_time,
           (select ci.code from catalog.cities ci where ci.id = s.city_id) as shop_city,   -- the web app shows a shop no longer listed from these
           (select ci.name_en from catalog.cities ci where ci.id = s.city_id) as shop_city_en,   -- an English email's place when the area is typed in Thai
           (select m.code from tour.packages p join catalog.bike_models m on m.id = p.bike_model_id where p.id = b.package_id) as package_model,   -- the bike its discount came off (lib/pricing.js bookingCancelFee)
           (select jsonb_build_object('id', t.id, 'status', t.status, 'requestedAt', t.requested_at, 'fixReason', t.fix_reason, 'docNo', t.doc_no, 'issuedOn', t.issued_on, 'source', t.source)
              from booking.tax_invoices t where t.booking_id = b.id and t.archived_at is null) as tax_invoice,   -- 0082: never the buyer's details (routes/tax-invoices.js); null for a shop's staff
           (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'requestedAt', t.requested_at, 'fixReason', t.fix_reason, 'docNo', t.doc_no, 'issuedOn', t.issued_on, 'source', t.source) order by t.id), '[]')
              from booking.tax_invoices t where t.later_booking_id = b.id and t.archived_at is null) as later_tax_invoices,   -- 0099: for an extension after the first was issued
           floor(b.rental_days * b.extend_free_times)::int as extend_free_days,
           (select jsonb_build_object('ref', f.ref_no, 'returnAt', f.return_at, 'status', f.status, 'returnedAt', f.returned_at) from booking.bookings f where f.id = b.rental_id) as part_of,   -- 0100: days past the free ones; null: a rental's first booking
           (select r.own_end from booking.rental_of(b.id) r where b.rental_id is null) as own_end,
           booking.customer_paid(b.id) as customer_paid,   -- 0104: that the booking fee is paid, never how much: for the shop
           booking.tax_invoice_can(b.id) as tax_can,   -- may the shop issue one for this money (data/tax-invoice.js taxState)
           st_y(s.location::geometry) as shop_lat, st_x(s.location::geometry) as shop_lng
    from booking.bookings b join shop.shops s on s.id = b.shop_id where ${where} limit 1`;
  if (!b) return null;
  const [items, addons, guest, review, extensions, parts] = await Promise.all([
    tx`select i.id, m.code as model, m.name as model_name, m.needs_big_bike_licence, i.rate_plan_code, p.name_th as plan_name, p.name_en as plan_name_en, i.free_cancel_hours, i.late_cancel_fee_days,   -- the terms when booked (0022)
              i.quantity, i.price_per_day, i.was_amount, i.line_amount, i.deal_code, i.insurance_per_day
       from booking.booking_items i join catalog.bike_models m on m.id = i.bike_model_id join shop.rate_plans p on p.id = i.rate_plan_id
       where i.booking_id = ${b.id} order by i.id`,
    tx`select ad.code, a.name_snapshot as name, ad.name_en, a.unit_price, a.charge_per, a.quantity, a.line_amount
       from booking.booking_addons a left join shop.addons ad on ad.id = a.addon_id where a.booking_id = ${b.id} order by a.id`,
    tx`select first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name from booking.booking_guests where booking_id = ${b.id}`,
    tx`select id, score, body, status, published_at, shop_reply, shop_replied_at from booking.reviews where booking_id = ${b.id}`,
    tx`select id, status, from_at, return_at, days, lines, rent_amount, addons_amount, total_amount, over_days, over_return_at, created_at, ended_at, tax_invoice_id is not null as on_paper from booking.extensions where booking_id = ${b.id} order by created_at, id`,
    b.rentalId ? [] : tx`select id, ref_no, status, unconfirmed, pick_at, return_at, rental_days, total_amount, commission_amount, returned_at, cancelled_by, created_at from booking.bookings where rental_id = ${b.id} order by pick_at, created_at`,
  ]);
  const { pinHash, rowVersion, archivedAt, lockedBy, lockedAt, shopRules, extendFreeTimes, extendFreeDays, continuesId, heldDays, ownEnd, ...rest } = b;
  const late = b.pmsStatus === 'conflict' && !!b.overbookingEscalatedAt;   // the shop has no bike and the traveller may choose
  return {
    ...rest, items, addons, guest: guest[0] ?? null, review: review[0] ?? null,
    ownEnd: b.rentalId ? b.returnAt : ownEnd,   // when this booking itself ends: returnAt of a rental's first one is the whole rental's
    ...partsOf(parts),   // parts: the days past the free ones, each a booking (lib/rental-parts.js)
    extension: extensionOf(extensions, extendFreeDays),   // returnAt is the latest; rentalDays and every amount stay as booked (src/data/extension.js)
    rulesAsBooked: shopRules != null,   // rules: the copy kept at booking (0065), or the shop's rules today for an older booking
    /* what cancelling right now would cost: nothing once the shop missed its time to settle an overbooking */
    cancelFeeNow: b.status === 'confirmed' ? (late ? 0 : bookingCancelFee(b, items, b.readAt)) : null,   // after the package discount, at most the total (FIX-08)
    cancelFree: late || (!!b.freeCancelUntil && b.readAt <= b.freeCancelUntil),   // the free time's last moment is still free (0093)
    overbooking: b.pmsStatus === 'conflict' && b.status === 'confirmed'
      ? { since: b.overbookedAt, deadline: b.overbookingDeadline, late, short: b.overbookingShort || [], cannotSupply: !!b.cannotSupplyAt } : null,
  };
}

export const LineIn = z.object({ model: z.string().max(30), plan: z.string().max(20), qty: z.number().int().min(1).max(20) });
const GuestIn = z.object({
  firstName: guestName, lastName: guestName, email: z.string().email().max(254),
  phone, countryCode: z.string().regex(/^[A-Z]{2}$/), licenceType: z.enum(['th', 'idp', 'none']),
});
/* booking for someone else: the person who comes for the bike (shows their own ID and licence); left out when the booker rides */
const RiderIn = z.object({ firstName: guestName, lastName: guestName });
const BookingIn = period.extend({
  shop: slug,
  lines: z.array(LineIn).min(1).max(10),
  addons: z.array(z.string().max(30)).max(10).default([]),
  guest: GuestIn,
  rider: RiderIn.optional(),
  paymentMode: z.enum(['at_shop', 'pay_now']).default('at_shop'),
  deliveryAddress: note(300).optional(),
  arrivalNote: note(120).optional(),   // the flight or boat they arrive on, with a delivery (0025)
  specialRequest: note(1000).optional(),
  taxInvoice: TaxInvoiceIn.optional(),   // the buyer, when they want a full tax invoice from a shop registered for VAT (0082)
  /* a package (0026): its trip is booked with the bikes in the same transaction, and its discount comes off the rent */
  package: z.object({ id: uuid, departureId: uuid, day, adults: z.number().int().min(0).max(60), children: z.number().int().min(0).max(60).default(0),
    pickupAddress: note(300).optional() }).optional(),
  /* what the page showed (satang). When the price is another by now, nothing is booked: 409 price_changed with the new one,
     for the traveller to confirm. Left out (an older page): booked at the price of the moment, as before */
  expected: z.object({ totalAmount: z.number().int().min(0), bookingFee: z.number().int().min(0) }).optional(),
});
/* a price asked for before booking: the same lines, add-ons and package, no names. The package's trip need not have its day and
   departure yet: they change no price */
const QuoteIn = BookingIn.pick({ from: true, to: true, pick: true, drop: true, shop: true, lines: true, addons: true })
  .extend({ package: BookingIn.shape.package.unwrap().partial({ departureId: true, day: true }).optional() });

/** What a booking email needs, kept as it was when the email was queued (server/messages.js writes the email).
    pin only in the confirmation: it is never stored, only its hash. */
export const mailOf = (b, place, pin) => {
  const en = b.customerLanguage === 'en', shown = contactShown(b), typed = shown ? (x) => x : (x) => hideContacts(x);   // the traveller's emails follow their account's language
  return {
    lang: en ? 'en' : 'th',
    to: b.guest.email, name: b.guest.firstName, ref: b.refNo, ...(pin ? { pin } : {}),
    /* the area is what the shop typed, often in Thai: an English email names the city instead (QA L31) */
    shop: { name: typed((en && b.shopNameEn) || b.shopName), area: en && /[\u0E00-\u0E7F]/.test(b.areaName || '') ? (b.shopCityEn || b.areaName) : b.areaName, address: typed(place.address), phone: shown ? b.shopPhone : null, contact: shopContactOf(b), open: b.openTime, close: b.closeTime, lat: place.lat, lng: place.lng },
    pickAt: b.pickAt, returnAt: b.returnAt, days: b.rentalDays + b.extension.usedDays + b.added.days,
    ...(b.added.days && { added: b.added }),   // 0100: days past the free ones, booked on their own
    ...(b.extension.usedDays && { extended: { days: b.extension.usedDays, booked: b.rentalDays, amount: b.extension.amount, returnWas: b.extension.returnWas } }),   // 0099: beside the booking's own total
    items: b.items.map((i) => ({ qty: i.quantity, model: i.modelName, plan: (en && i.planNameEn) || i.planName, planCode: i.ratePlanCode, amount: i.lineAmount })),
    addons: b.addons.map((a) => ({ name: (en && a.nameEn) || a.name, amount: a.lineAmount })),
    total: b.totalAmount, discount: b.discountAmount, payNow: b.payNowAmount, payAtShop: b.payAtShopAmount, deposit: b.depositAmount,
    freeCancelUntil: b.freeCancelUntil, delivery: b.deliveryAddress, arrival: b.arrivalNote || null, request: b.specialRequest,
    rider: b.guest?.riderFirstName ? `${b.guest.riderFirstName} ${b.guest.riderLastName}` : null,   // booked for someone else
    bigBike: b.items.some((i) => i.needsBigBikeLicence),   // one of them needs the big-bike licence (0133)
    licence: b.guest?.licenceType ?? null,   // 'none': the emails ask for an ID only and say what riding without a licence means (QA L49)
    cancelledBy: b.cancelledBy ?? null, rules: b.rules, rulesAsBooked: b.rulesAsBooked,   // the shop's rules (0065): the email lists them
  };
};

/** What the shop needs on top: who is coming and how to reach them, and what the platform takes.
    In the language the shop chose for its emails (shop.shops.language, 0023): place.language. */
const shopMailOf = (b, place) => {
  const { to, name, pin, ...rest } = mailOf({ ...b, customerLanguage: place.language === 'en' ? 'en' : 'th' }, place);
  const g = forShop(b).guest || {};   // no way to reach the traveller of a cancelled booking
  return { ...rest, ...(contactShown(b) ? {} : { request: hideContacts(rest.request, 'guest'), delivery: hideContacts(rest.delivery, 'guest'), arrival: hideContacts(rest.arrival, 'guest') }), guest: { name: `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim(), email: g.email, phone: g.phone, country: g.countryCode, licence: g.licenceType },
    tax: b.taxInvoice ? { asked: true, docNo: b.taxInvoice.docNo } : null,   // a tax invoice is wanted, or was issued (0082)
    commission: b.commissionAmount, cancelReason: b.movedToBookingId ? MOVED_AWAY[place.language === 'en' ? 'en' : 'th'] : hideContacts(b.cancelReason ?? null, 'guest'), cancelledBy: b.cancelledBy ?? null };
};

/* each change to a booking: the traveller's email, and the shop's */
const MAIL = {
  confirmed: ['email.booking_confirmed', 'email.shop_booking_new'],
  dates_changed: ['email.booking_dates_changed', 'email.shop_booking_dates_changed'],
  cancelled: ['email.booking_cancelled', 'email.shop_booking_cancelled'],
  overbooking: [null, 'email.shop_overbooking'],                    // the shop has to act; the traveller is not worried yet
  overbooked: ['email.booking_overbooked', null],                   // past the shop's time: the traveller may cancel free or move
  extension_asked: [null, 'email.shop_extension_asked'],            // more days asked for (0099): the shop answers
  extended: ['email.booking_extension', 'email.shop_extended'],     // it said yes, and the return time moved
  not_extended: ['email.booking_extension', null],                  // it said no, or the bikes were gone (the end of its time: booking.expire_extension)
  part_added: ['email.booking_extension', 'email.shop_extended'],   // days past the free ones, paid for (0100): the same rental goes on
  addons_added: [null, 'email.shop_booking_addons_added'],          // the traveller added add-ons after booking (0025): the shop prepares them
  handover: ['email.booking_handover', null],                       // the hand-over record (0054): what the bike was like when it went out
  return_summary: ['email.booking_return_summary', null],           // and when it came back, with any charges and the deposit returned
  return_overdue: [null, 'email.shop_return_overdue'],              // a day late and the shop has not recorded the return (lib/late-return.js, 0087)
  returned_by_team: ['email.booking_returned_by_team', 'email.shop_returned_by_team'],   // the team recorded it for the shop
  cannot_supply: ['email.booking_overbooked', null],                // the shop says it has no bike to give (0093): the same choice, at once
  supplied: ['email.booking_supplied', null],                       // and that it has one after all
  no_show: ['email.booking_no_show', 'email.shop_booking_no_show'],
  no_show_undone: ['email.booking_restored', 'email.shop_booking_restored'],   // the team took a no-show back
};

/** the booking fee a confirmation or a change of dates names, once it is paid (baht amounts only, no rate). The traveller's email alone: a shop's
    is made from shopMailOf, which never has it */
const feePaidOf = async (tx, b) => {
  const { bookingFee, feePayment } = await feeOfBooking(tx, b);
  return feePayment?.status === 'paid' ? { bookingFee: { amount: feePayment.paidAmount, saved: bookingFee.saved } } : {};
};

/* a shop's session does not see the traveller's account: their language comes from booking.customer_language (0007) */
const inGuestsLanguage = async (tx, b) => (b.customerLanguage ? b : { ...b, customerLanguage: (await tx`select booking.customer_language(${b.id}) as l`)[0].l });

/** Queue a booking's emails in the caller's transaction, so they go out only if the change is made.
    The traveller's goes to the booking's contact email; the shop's to the shop and its owners and managers, through
    booking.queue_shop_mail (0006), which keeps their addresses from the traveller's session.
    extra: what that change adds (the old dates, the cancellation fee); pin: only when booking, never stored.
    guestOnly: what only the traveller's says · guest: false when another email tells them. What was paid of the booking fee
    and is owed back is put in the traveller's by the database (booking.queue_guest_mail, 0093), never in the shop's */
export async function queueBookingMail(tx, kind, bookingId, { pin, bell = true, guest = true, guestOnly = {}, ...extra } = {}) {
  const [guestEvent, shopEvent] = MAIL[kind];
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`));
  const [place] = await tx`select address, st_y(location::geometry) as lat, st_x(location::geometry) as lng, language from shop.shops where id = ${b.shopId}`;
  if (guest && guestEvent && b.guest?.email) await tx`select booking.queue_guest_mail(${bookingId}, ${guestEvent}, ${tx.json({ ...mailOf(b, place, pin), ...(['confirmed', 'dates_changed'].includes(kind) && await feePaidOf(tx, b)), ...extra, ...guestOnly })})`;
  if (shopEvent) {
    await tx`select booking.queue_shop_mail(${bookingId}, ${shopEvent}, ${tx.json({ ...shopMailOf(b, place), ...extra })})`;
    await bookingBell(tx, kind, b, extra);   // and the team's bell on /partner/ (lib/shop-bell.js)
  }
  if (bell) await notifySelf(tx, kind, b, kind === 'cancelled' ? { ...extra, fee: await feeBack(tx, b.id) } : guestOnly.late || guestOnly.feeBack ? { ...extra, late: guestOnly.late, feeBack: guestOnly.feeBack } : extra);   // and a row in the traveller's bell (bell: false when someone else acts)
}

/** a payment that is not used for the booking is on its way back (pay/settle.js): the traveller's email and bell, never the shop's. kind: what it was
    paid for ('booking', 'dates', 'part') · reason: why it could not be used. It says that the money came in, and not that it was sent back */
export async function queueFeeReturning(tx, bookingId, { amount, kind, reason }) {
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`)), en = b.customerLanguage === 'en';
  const why = { duplicate: 'twice', cancelled: 'cancelled', change_over: 'dates' }[reason] ?? (kind === 'part' ? 'part' : 'late'), ref = b.partOf?.ref ?? b.refNo;   // a part is told of by the number of the rental they know
  /* the shop's name as anyone sees it: of a booking that may never have been confirmed, so no way to reach it */
  if (b.guest?.email) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.booking_fee_returning', 'booking.bookings', ${bookingId},
    ${tx.json({ to: b.guest.email, name: b.guest.firstName, lang: en ? 'en' : 'th', ref, amount, why, shop: { name: shownName(b, en) } })})`;
  await notifySelf(tx, 'fee_returning', { ...b, refNo: ref }, { amount, why });
}

/** a payment that a person has to look at first (pay/settle.js): it came in, and need not be made again. Not why, and not what will come of it */
export async function queueFeeChecking(tx, bookingId) {
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`)), en = b.customerLanguage === 'en', ref = b.partOf?.ref ?? b.refNo;
  if (b.guest?.email) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.booking_fee_checking', 'booking.bookings', ${bookingId},
    ${tx.json({ to: b.guest.email, name: b.guest.firstName, lang: en ? 'en' : 'th', ref, shop: { name: shownName(b, en) } })})`;
  await notifySelf(tx, 'fee_checking', { ...b, refNo: ref });
}

/** a refund the team transfers itself (0148): the traveller's email and bell, never the shop's. ask: they are to give an account (step: after how many days) ·
    account: one was given, or changed: it says what to do if that was not them · done: transferred · failed: it did not go through, another account is needed.
    Never that it goes to their card or the way they paid, and of the number the last 4 alone */
const PAYOUT_MAIL = { ask: 'email.booking_payout_ask', account: 'email.booking_payout_account', done: 'email.booking_payout_done', failed: 'email.booking_payout_failed', refused: 'email.booking_payout_refused' };
export async function queuePayoutMail(tx, kind, bookingId, { bankCode = null, ...said }, user = null) {
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`)), en = b.customerLanguage === 'en', ref = b.partOf?.ref ?? b.refNo;
  const more = { ...said, ...(bankCode && { bank: nameNow('bank', bankCode, en ? 'en' : 'th') }) };   // a Thai bank by its name in their language
  if (b.guest?.email) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${PAYOUT_MAIL[kind]}, 'booking.bookings', ${bookingId},
    ${tx.json({ to: b.guest.email, name: b.guest.firstName, lang: en ? 'en' : 'th', ref, ...more, shop: { name: shownName(b, en) } })})`;
  if (!said.closed) await notifySelf(tx, `payout_${kind}`, { ...b, refNo: ref }, more, user);   // closed: their account here is gone, and only the email is left
}

/** the provider has sent the money back (pay/refunds.js): the traveller's email and bell, once, never the shop's. Sent, and not that they have it: their bank is not done */
export async function queueRefundSent(tx, bookingId, { amount, part = false, rest = 0 }) {   // part: the difference of new dates, which takes its own time to reach them
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`)), en = b.customerLanguage === 'en', ref = b.partOf?.ref ?? b.refNo;
  if (b.guest?.email) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.booking_refund_sent', 'booking.bookings', ${bookingId},
    ${tx.json({ to: b.guest.email, name: b.guest.firstName, lang: en ? 'en' : 'th', ref, amount, ...(part && { part }), ...(rest > 0 && { rest }), shop: { name: shownName(b, en) } })})`;
  await notifySelf(tx, 'refund_sent', { ...b, refNo: ref }, { amount });
}

/** The same emails when the platform's team changes a booking (server/admin/booking-actions.js). The back office's role
    writes sys.outbox itself: booking.queue_shop_mail lets only the traveller or the shop's own staff call it.
    guest / shop: who gets one (the team chooses). The shop's go to the shop and its owners and managers, as there. */
export async function queueTeamMail(tx, kind, bookingId, { pin, guest = true, shop = true, guestOnly = {}, ...extra } = {}) {
  const [guestEvent, shopEvent] = MAIL[kind];
  const b = await inGuestsLanguage(tx, await bookingDetail(tx, tx`b.id = ${bookingId}`));
  const [place] = await tx`select address, st_y(location::geometry) as lat, st_x(location::geometry) as lng, language from shop.shops where id = ${b.shopId}`;
  let sent = 0;
  if (guest && guestEvent && b.guest?.email) {
    await tx`select booking.queue_guest_mail(${bookingId}, ${guestEvent}, ${tx.json({ ...mailOf(b, place, pin), ...extra, ...guestOnly })})`;
    sent += 1;
  }
  if (shop && shopEvent) {
    const to = await tx`select email from shop.mail_to(${b.shopId}, shop.notify_event(${shopEvent}))`;   // each person's settings (0060)
    for (const { email } of to) {
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
               values (${shopEvent}, 'booking.bookings', ${bookingId}, ${tx.json({ ...shopMailOf(b, place), ...extra, to: email })})`;
    }
    sent += to.length;
  }
  return sent;
}

/** Fails when `uid` would hold more bookings, or more bikes in all, than one account may, with `asking` bikes more: not counting `except`.
    The caller holds the account's lock ('booking-open:' || uid) */
export async function openLimits(tx, uid, { asking, except = null, env = process.env }) {
  const st = await settingsOf(tx), maxOpen = Number(env.BOOKING_MAX_OPEN) || st['booking.max_open_bookings'], maxBikes = Number(env.BOOKING_MAX_OPEN_BIKES) || st['booking.max_open_bikes'];
  const [held] = await tx`select count(*)::int as open, coalesce(sum(bike_count), 0)::int as bikes from booking.bookings
    where customer_id = ${uid} and status in ('awaiting_payment', 'confirmed') and rental_id is null and return_at > now() and id is distinct from ${except}`;
  const over = held.open >= maxOpen ? ['too_many_open_bookings', { max: maxOpen, open: held.open }]
    : held.bikes + asking > maxBikes ? ['too_many_open_bikes', { max: maxBikes, open: held.bikes }] : null;
  if (over) fail(409, over[0], { ...over[1], asking });
}

/** Fails when `uid` would hold more bikes at one shop, on days that overlap pickAt–returnAt, than
    booking.max_open_bikes_per_shop (0075, FIX-06): the account's limits (0072) still let one free account take seven
    bikes of one shop for the same days, which emptied three of its models. Counted: its bookings there,
    confirmed or being paid for (0088), and not over, but `except`; `asking` is what it wants now. Other days and other shops are counted apart.
    alone (changing one booking's dates): a booking with no other in the way may move, whatever its size, as it takes
    no more bikes than it has. The caller holds the account's lock ('booking-open:' || uid). */
export async function shopLimit(tx, uid, shopId, { pickAt, returnAt, asking, except = null, alone = false, env = process.env }) {
  const max = Number(env.BOOKING_MAX_OPEN_BIKES_PER_SHOP) || (await settingsOf(tx))['booking.max_open_bikes_per_shop'];
  const [here] = await tx`select coalesce(sum(bike_count), 0)::int as bikes from booking.bookings
    where customer_id = ${uid} and shop_id = ${shopId} and status in ('awaiting_payment', 'confirmed') and rental_id is null and return_at > now()   -- not a part: its bikes are with the traveller already (0100)
      and id is distinct from ${except} and ((pick_at < ${returnAt} and return_at > ${pickAt})
        or exists (select 1 from booking.date_changes d where d.booking_id = bookings.id and d.status = 'awaiting_payment' and d.pick_at < ${returnAt} and d.return_at > ${pickAt}))`;   // days it is about to have count too (0095)
  if (alone && !here.bikes) return;
  if (here.bikes + asking > max) fail(409, 'too_many_open_bikes_at_shop', { max, open: here.bikes, asking });
}

/** the days of a booking as they were typed: Thailand's */
export const periodOf = (b) => {
  const th = (t) => new Date(new Date(t).getTime() + 7 * 36e5).toISOString();
  return { from: th(b.pickAt).slice(0, 10), to: th(b.returnAt).slice(0, 10), pick: th(b.pickAt).slice(11, 16), drop: th(b.returnAt).slice(11, 16) };
};
/** shops near that have the bikes of booking b (or the same type) free on its days: for its traveller, and for the team moving it
    for them (server/admin/booking-actions.js) → { period, shops } */
export async function alternativesFor(tx, b, photoUrl = () => null) {
  const p = periodOf(b);
  const days = daysOf(p.from, p.to, p.pick, p.drop);
  const shops = await tx`
    select ${SHOP_FIELDS(tx)}, round((st_distance(s.location, o.location) / 1000)::numeric, 1)::float as away_km
    from shop.shops s join catalog.cities c on c.id = s.city_id join shop.shops o on o.id = ${b.shopId}
    where s.status = 'active' and s.archived_at is null and s.id <> o.id and s.city_id = o.city_id
    order by st_distance(s.location, o.location) limit 40`;
  const offers = await loadOffers(tx, shops.map((s) => s.id), days);
  const want = new Map(b.items.map((i) => [i.model, i.quantity]));
  const types = new Set((await tx`select t.code from catalog.bike_models m join catalog.bike_types t on t.id = m.bike_type_id where m.code = any(${[...want.keys()]}::text[])`).map((x) => x.code));
  const [{ fee }] = await tx`select exists (select 1 from booking.booking_fees where booking_id = ${b.id} and paid_at is not null) as fee`;
  /* free cancellation after the move: the later of what this booking has and the other shop's (booking.better_cancel, 0114) */
  const freeUntil = (hours) => { const all = [hours == null ? null : new Date(b.pickAt).getTime() - hours * 36e5, fee && b.freeCancelUntil ? new Date(b.freeCancelUntil).getTime() : null].filter((x) => x != null); return all.length ? new Date(Math.max(...all)) : null; };
  const out = [];
  for (const s of shops) {
    const lines = (offers.get(s.id) || []).filter((l) => l.available && (want.has(l.model) || types.has(l.type)));
    if (!lines.length) continue;
    const same = [...want].every(([m, q]) => lines.some((l) => l.model === m && l.left >= q));
    out.push({ ...shopCard(s, photoUrl), awayKm: s.awayKm, sameBikes: same,
      lines: lines.map((l) => ({ model: l.model, modelName: l.modelName, type: l.type, left: l.left, photo: photoUrl(l.photo), wanted: want.get(l.model) || 0,
        plans: l.plans.map((pl) => ({ code: pl.code, nameTh: pl.nameTh, nameEn: pl.nameEn, freeCancelHours: pl.freeCancelHours, freeCancelUntil: freeUntil(pl.freeCancelHours), freeCancelOver: !(freeUntil(pl.freeCancelHours) >= b.readAt), total: pl.quote.total, perDay: pl.quote.perDay })) })) });
    if (out.length >= 8) break;
  }
  out.sort((a, z) => (z.sameBikes - a.sameBikes) || (a.awayKm - z.awayKm));
  return { period: p, shops: out };
}

/** Fails for an account that let booking.max_expired_holds of its holds run out unpaid in the last 24 hours (spec 3.14), bookings
    and changes of dates together, saying
    when it may book again: 24 hours after the first of them. One the traveller cancelled themselves is not counted.
    The caller holds the account's lock ('booking-open:' || uid) */
async function checkExpired(tx, uid) {
  const max = await settingNow(tx, 'booking.max_expired_holds', 5);
  const ran = await tx`select x.expires_at from (
      select f.expires_at from booking.bookings b join booking.booking_fees f on f.booking_id = b.id where b.customer_id = ${uid} and b.status = 'payment_expired' and b.rental_id is null   -- a part has a count of its own (lib/rental-parts.js)
      union all select d.expires_at from booking.date_changes d join booking.bookings b on b.id = d.booking_id where b.customer_id = ${uid} and d.status = 'expired') x
    where x.expires_at > clock_timestamp() - interval '24 hours' order by x.expires_at desc limit ${max}`;
  if (ran.length >= max) fail(409, 'too_many_expired_holds', { max, until: new Date(ran[max - 1].expiresAt.getTime() + 24 * 36e5) });
}

/** What these bikes, add-ons and package cost at this shop on these days: worked out here for a booking and for a price asked
    for before it (POST /bookings/quote), so the two agree. Fails as a booking would (sold_out, unknown_plan, closed...). */
/** is it only that a bike is late coming back (0161)? Nobody has booked it: the page says which */
const notBack = async (tx, line, days, wanted) => { const [{ late }] = await tx`select coalesce(max(shop.late_units(${line.id}, d)), 0)::int as late from unnest(${days}::date[]) d`; return late > 0 && line.left + late >= wanted ? { late: true } : {}; };
export async function priceBooking(tx, input, { pack = null, waiting = false, guard = null } = {}) {
    const [shop] = await tx`select id, slug, deposit_per_bike, shop.commission_now(id) as commission_rate from shop.shops where slug = ${input.shop} and status = 'active' and archived_at is null`;   // a promo rate (0058) while one runs
    if (!shop) fail(404, 'unknown_shop');
    await settingsOf(tx);   // rentalDays reads booking.late_day_minutes (0066) from it
    const days = daysOf(input.from, input.to, input.pick, input.drop);
    const pickAt = `${input.from} ${input.pick}:00+07`, returnAt = `${input.to} ${input.drop}:00+07`;
    await guard?.(shop, { pickAt, returnAt });   // booking: the account's limit at this shop, before the bikes are looked at
    const lines = (await loadOffers(tx, [shop.id], days)).get(shop.id);
    const wanted = new Map();
    const items = [];
    for (const l of input.lines) {
      const line = lines.find((x) => x.model === l.model) || fail(422, 'unknown_model', { model: l.model });
      const plan = line.plans.find((p) => p.code === l.plan) || fail(422, 'unknown_plan', { plan: l.plan });
      if (!line.available) fail(409, 'sold_out', { model: l.model, ...await notBack(tx, line, days, l.qty) });
      wanted.set(l.model, (wanted.get(l.model) || 0) + l.qty);
      if (wanted.get(l.model) > line.left) fail(409, 'sold_out', { model: l.model, left: line.left, ...await notBack(tx, line, days, wanted.get(l.model)) });
      items.push({ line, plan, qty: l.qty, q: plan.quote });
    }
    await checkOpen(tx, shop.id, input, fail);   // not a pick-up or return on a day the shop is closed or out of its hours (0056)
    const shopAddons = await tx`select id, code, name_th, price, charge_per, free_from_days from shop.addons where shop_id = ${shop.id} and is_active and archived_at is null`;
    const addons = [...new Set(input.addons)].map((code) => {
      const a = shopAddons.find((x) => x.code === code) || fail(422, 'unknown_addon', { addon: code });
      return { ...a, lineAmount: addonAmount(a, days.length) };
    });
    const rent = items.reduce((n, i) => n + i.q.total * i.qty, 0);
    const addonsAmount = addons.reduce((n, a) => n + a.lineAmount, 0);
    let off = 0;
    if (pack) {
      if (days.length < pack.pkg.minDays) fail(422, 'package_too_short', { minDays: pack.pkg.minDays });
      const it = items.find((i) => i.line.model === pack.pkg.model) || fail(422, 'package_bike_missing', { model: pack.pkg.model });
      off = packageOff({ type: pack.pkg.discountType, value: Number(pack.pkg.discountValue) }, it.q.total, pack.tripTotal, 100);   // one bike's rent
    }
    const gross = rent + addonsAmount;
    const mustPayNow = items.filter((i) => i.plan.paymentTiming === 'at_booking').reduce((n, i) => n + i.q.total * i.qty, 0);
    const payAtShop = Math.max(0, gross - (input.paymentMode === 'pay_now' ? gross : mustPayNow) - off);
    const total = gross - off;
    const payNow = total - payAtShop;
    const refundable = items.filter((i) => i.plan.freeCancelHours != null).map((i) => i.plan.freeCancelHours);
    if (payNow > 0 && !waiting) fail(422, 'payments_not_ready');
    if (waiting && total <= 0) fail(422, 'payments_not_ready');
    const bikes = items.reduce((n, i) => n + i.qty, 0);
    return { shop, days, pickAt, returnAt, items, addons, rent, addonsAmount, off, total, payNow, payAtShop, refundable, bikes,
      discount: items.reduce((n, i) => n + i.q.save * i.qty, 0) + off };
}

/** onQueued: an email was queued (server/outbox.js sends it now rather than at its next look) */
/** Make a booking in the caller's transaction: price it on the server, take the bikes for every day or fail (sold_out).
    Used when booking, and when a traveller moves an overbooked booking to another shop. → { id, refNo, pin }
    A new booking waits for its booking fee (lib/holds.js); one that is moved was confirmed and stays so, its payment going along.
    pin: worth something only for a confirmed one (a held booking gets its own when it is paid).
    pack: a package (packageForBooking): its bike must be in the lines for at least its days; its discount, worked out
    with the rule the pages show (packageOff), comes off what is paid at the shop first, and the commission is on what is left. */
async function createBooking(tx, uid, input, { pack = null, waiting = false, replacing = null, env = process.env } = {}) {
    /* blocked by the team (core.customer_blocks, 0055): no new booking anywhere, also not by moving one to another
       shop (POST /bookings/:ref/move, FIX-20); the ones made stay */
    const [blocked] = await tx`select 1 from core.customer_blocks where user_id = ${uid} and lifted_at is null and archived_at is null`;
    if (blocked) fail(403, 'customer_blocked');
    /* a booking holds its bikes until the pick-up day, and for a while before it is even paid for, so one account could
       empty a shop's calendar. An account holds at most booking.max_open_bookings of them (confirmed or being paid for,
       not picked up yet), with booking.max_open_bikes bikes in all (0072, FIX-06). One whose return time has passed holds no bike any
       more: a shop that never marks "picked up" or "no-show" must not lock its customer out for good.
       `replacing`: the booking a move gives up */
    const asking = input.lines.reduce((n, l) => n + l.qty, 0);
    if (!waiting) {
      await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${uid}, 0))`;
      if (!(await tx`select 1 from core.users where id = ${uid} and archived_at is null`).length) fail(401, 'unauthenticated');   // closed while this was on its way (routes/account.js holds the same lock)
      await openLimits(tx, uid, { asking, except: replacing, env });   // the route writes it into the team's history (limitHit)
      if (!replacing) await checkExpired(tx, uid);
    }
    const { shop, days, pickAt, returnAt, items, addons, rent, addonsAmount, off, total, payNow, payAtShop, refundable, bikes, discount } = await priceBooking(tx, input, { pack, waiting,
      guard: waiting ? null : (at, when) => shopLimit(tx, uid, at.id, { ...when, asking, except: replacing, env }) });   // ...and at this shop, on these days
    /* the booking fee (0085) is on top of the total and never in it: the commission, the shop's papers and what it collects
       stay on the rent. A move keeps the first booking's; the older pay-online bookings (waiting) have none */
    const fee = waiting || replacing ? null : { terms: await feeTerms(tx), repeat: (await repeatShops(tx, uid)).has(shop.id) };
    if (fee) await checkLead(tx, pickAt);   // not a move: the shop had no bike, and the time went by for both
    if (input.expected && fee) {
      const now = feeOf(total, fee.terms, fee.repeat);
      if (input.expected.totalAmount !== total || input.expected.bookingFee !== now.fee) fail(409, 'price_changed', { totalAmount: total, ...feeOut(total, now, fee.terms.vatRegistered) });
    }
    const pin = newPin();
    const delivered = addons.some((a) => a.code === 'delivery');   // where to bring the bike only with the delivery booked: taken out, or not moved along to another shop, the shop is told no address (bug ลค-03)

    let booking;
    for (let attempt = 0; !booking && attempt < 5; attempt++) {
      [booking] = await tx`
        insert into booking.bookings (shop_id, customer_id, ref_no, pin_hash, pick_at, return_at, rental_days, bike_count, rent_amount, addons_amount,
          discount_amount, total_amount, pay_now_amount, pay_at_shop_amount, deposit_amount, payment_mode, free_cancel_until, delivery_address,
          arrival_note, special_request, commission_rate, commission_amount, package_id, package_discount, shop_rules, status, unconfirmed)
        values (${shop.id}, ${uid}, ${newRef()}, ${hashPin(pin)}, ${pickAt}, ${returnAt}, ${days.length}, ${bikes}, ${rent}, ${addonsAmount},
          ${discount}, ${total}, ${payNow}, ${payAtShop}, ${shop.depositPerBike * bikes},
          ${payNow > 0 ? 'pay_now' : 'at_shop'},
          ${refundable.length ? tx`${pickAt}::timestamptz - make_interval(hours => ${Math.min(...refundable)})` : null},
          ${(delivered && input.deliveryAddress) || null}, ${(delivered && input.deliveryAddress && input.arrivalNote) || null}, ${input.specialRequest || null}, ${shop.commissionRate}, ${Math.round(total * shop.commissionRate)},
          ${pack?.pkg.id ?? null}, ${off}, shop.rules_json(${shop.id}), ${fee ? 'awaiting_payment' : 'confirmed'}, ${!!fee})   /* the shop's rules as they are today: later changes leave this booking as it is (0065) */
        on conflict (ref_no) do nothing
        returning id, ref_no, shop_id`;
    }
    if (!booking) fail(503, 'try_again');
    if (fee) await saveFee(tx, booking.id, total, fee.terms, fee.repeat ? 'repeat' : null, (await holdTerms(tx)).minutes);   // held from now, and until then
    if (replacing) await copyFee(tx, replacing, booking.id);
    for (const i of items) {
      await tx`insert into booking.booking_items (shop_id, booking_id, fleet_line_id, bike_model_id, rate_plan_id, rate_plan_code, quantity,
                 price_per_day, was_amount, line_amount, deal_code, insurance_per_day)
               values (${shop.id}, ${booking.id}, ${i.line.id}, (select id from catalog.bike_models where code = ${i.line.model}), ${i.plan.id}, ${i.plan.code},
                 ${i.qty}, ${i.q.perDay}, ${i.q.was ? i.q.was * i.qty : null}, ${i.q.total * i.qty},
                 ${i.q.deal ? (i.q.deal.minDays >= 28 ? 'monthly' : 'weekly') : null}, ${i.q.insurancePerDay})`;
    }
    for (const a of addons) {
      await tx`insert into booking.booking_addons (shop_id, booking_id, addon_id, name_snapshot, unit_price, charge_per, quantity, line_amount)
               values (${shop.id}, ${booking.id}, ${a.id}, ${a.nameTh}, ${a.price}, ${a.chargePer}, 1, ${a.lineAmount})`;
    }
    const g = input.guest;
    const rider = input.rider;
    await tx`insert into booking.booking_guests (shop_id, booking_id, first_name, last_name, email, phone, country_code, licence_type, rider_first_name, rider_last_name)
             values (${shop.id}, ${booking.id}, ${g.firstName}, ${g.lastName}, ${g.email}, ${g.phone}, ${g.countryCode}, ${g.licenceType},
                     ${rider?.firstName ?? null}, ${rider?.lastName ?? null})`;
    if (input.taxInvoice) await saveRequest(tx, { id: booking.id, shopId: shop.id, status: 'confirmed' }, input.taxInvoice);
    await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after)
             values (${shop.id}, ${booking.id}, 'created', 'guest', ${tx.json({ refNo: booking.refNo, total, ...(pack ? { package: pack.pkg.slug, packageDiscount: off } : {}) })})`;
    await tx`select booking.take_inventory(${booking.id})`;   // every day for every bike, or the whole booking fails: sold_out
  if (waiting) await tx`update booking.bookings set status='awaiting_payment' where id=${booking.id}`;
  else if (!fee) await queueDeliver(tx, booking.id);   // held bikes: the shop, its system and the emails hear once it is paid (routes/fee-payment.js)
  return { ...booking, pin, total };
}

export function customerRoutes(sql, { onQueued = () => {}, storage = null, siteUrl, env = process.env, stripeFetch, pay = null } = {}) {
  const photoUrl = (key) => mediaUrl(storage, key);
  const r = new Hono();
  const as = (c, fn) => withCtx(sql, { userId: userId(c) }, fn);

  /* ---------- book: price on the server, take the bikes for every day or fail, all in one transaction ---------- */
  /* an account that hit the open-booking limits: into the team's history (หลังบ้าน › ประวัติการแก้ไข), in a transaction
     of its own because the booking's was rolled back (FIX-06) */
  const limitHit = (c, e, shop) => as(c, (tx) => tx`
    insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
    values (${c.get('userId')}, 'booking.limit_hit', 'core.users', ${c.get('userId')}, 'risky', ${tx.json({ code: e.code, ...e.extra, shop })},
            ${e.code === 'too_many_expired_holds' ? 'บัญชีนี้กันรถแล้วปล่อยให้หมดเวลาจ่ายถึงขีดจำกัด แล้วยังพยายามจองเพิ่ม' : 'บัญชีนี้จองค้างไว้ถึงขีดจำกัดแล้วยังพยายามจองเพิ่ม'}, 'api:customer')`).catch(() => {});
  const LIMITS = new Set(['too_many_open_bookings', 'too_many_open_bikes', 'too_many_open_bikes_at_shop', 'too_many_expired_holds']);

  r.post('/bookings', async (c) => {
    const uid = userId(c);
    const input = parse(BookingIn, await body(c)), key = keyOf(c);
    const waiting = input.paymentMode === 'pay_now';
    if (!waiting && !(await mayCollect(sql, { env, pay }))) fail(503, 'fee_payments_off');   // nobody to take the booking fee: no bikes are held, and nothing is confirmed for free
    const destination = waiting && shopDestination(input.shop, env);
    if (waiting && (!onlineOffered(env) || !destination || input.package)) fail(422, 'payments_not_ready');
    checkPeriod(input, { book: true });
    if (waiting && new Date(`${input.from}T${input.pick}:00+07:00`).getTime() <= Date.now() + 7200000) {
      fail(422, 'online_booking_too_soon');
    }
    const res = await as(c, async (tx) => {
      const before = await madeBefore(tx, uid, key, input);   // sent again: the booking it made (bug ลค-08)
      if (before) return before.bookingId ? c.json({ booking: await travellerDetail(tx, tx`b.id = ${before.bookingId}`) }, 201) : fail(409, 'request_key_used');
      /* the confirmation goes to the address typed, from our name. To someone else's address (a friend who rides) that is
         fine a few times; many would make the site a way to mail strangers (QA L16). So one account books for at most
         BOOKING_OTHER_EMAILS_PER_DAY (5) addresses not its own a day; an address already used today stays allowed */
      const own = (c.get('userEmail') || '').toLowerCase(), to = input.guest.email.toLowerCase();
      if (to !== own) {
        await tx`select pg_advisory_xact_lock(hashtextextended('booking-mail:' || ${uid}, 0))`;
        const [{ others, seen }] = await tx`
          select count(distinct lower(g.email)) filter (where lower(g.email) <> ${own})::int as others, bool_or(lower(g.email) = ${to}) as seen
            from booking.bookings b join booking.booking_guests g on g.booking_id = b.id
           where b.customer_id = ${uid} and b.created_at > now() - interval '1 day'`;
        if (!seen && others >= (Number(env.BOOKING_OTHER_EMAILS_PER_DAY) || 5)) fail(429, 'too_many_bookings');
      }
      if (waiting) {
        await tx`select pg_advisory_xact_lock(hashtextextended('booking-online:' || ${uid}, 0))`;
        const [pending] = await tx`select ref_no from booking.bookings where customer_id=${uid} and status='awaiting_payment' and not unconfirmed`;
        if (pending) fail(409, 'booking_payment_pending', { ref: pending.refNo });
      }
      const pack = input.package ? await packageForBooking(tx, input) : null;
      const booking = await createBooking(tx, uid, input, { pack, waiting, env });
      await keepKey(tx, uid, key, input, { bookingId: booking.id });
      if (waiting) {
        const expiresAt = Math.floor(Date.now() / 1000) + 3600;
        await tx`insert into pay.booking_checkouts (booking_id, amount, destination, expires_at)
          values (${booking.id},${booking.total},${destination},${expiresAt})`;
        return c.json({ booking: await travellerDetail(tx, tx`b.id = ${booking.id}`) }, 201);
      }
      /* a package's trip, in the same transaction: no seats (sold_out, departure_closed) and nothing is booked. It waits for
         the payment with its bike, and is confirmed or let go with it */
      const g = input.guest, trip = pack && await insertTourBooking(tx, uid, pack.trip, { ...input.package,
        guest: { firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone, countryCode: g.countryCode === 'ZZ' ? null : g.countryCode } }, { bikeId: booking.id, held: !waiting });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${booking.id}`), ...(trip ? { tourBooking: { ref: trip.b.refNo } } : {}),
        note: 'held until feePayment.expiresAt: confirmed, with its PIN and the emails, once the booking fee is paid' }, 201);
    }).catch(async (e) => { if (LIMITS.has(e?.code)) await limitHit(c, e, input.shop); throw e; });
    onQueued();
    return res;
  });

  /* what a booking would cost, before booking it: the page's summary. Anyone may ask; signed in, a traveller who rented from
     the shop before sees their lower fee. Books nothing and holds nothing */
  r.post('/bookings/quote', async (c) => {
    const input = checkPeriod(parse(QuoteIn, await body(c)), { book: true });
    const uid = c.get('userId') ?? null;
    return withCtx(sql, { userId: uid }, async (tx) => {
      await checkLead(tx, `${input.from} ${input.pick}:00+07`);
      const p = await priceBooking(tx, input, { pack: input.package ? await packageForBooking(tx, input) : null });
      const terms = await feeTerms(tx), repeat = (await repeatShops(tx, uid)).has(p.shop.id);
      return c.json({ quote: { days: p.days.length, rentAmount: p.rent, addonsAmount: p.addonsAmount, packageDiscount: p.off, totalAmount: p.total,
        payAtShopAmount: p.payAtShop, depositAmount: p.shop.depositPerBike * p.bikes, ...feeOut(p.total, feeOf(p.total, terms, repeat), terms.vatRegistered) } });
    });
  });

  // Codex: a checkout can be resumed from the pending booking after a network failure.
  r.get('/booking-online/:shop', (c) => c.json({ enabled: onlineOffered(env) && !!shopDestination(c.req.param('shop'), env) }));
  r.get('/bookings/:ref/payment', (c) => as(c, async (tx) => {
    /* the booking fee (0088): how long there is to pay it, and how here. simulate: this machine only pretends */
    const b = await travellerDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    if (b?.feePayment) {
      const trips = await tx`select t.title_th, t.title_en, tb.day::text as day, tb.total_amount from tour.bookings tb join tour.trips t on t.id = tb.trip_id where tb.bike_booking_id = ${b.id} order by tb.start_at, tb.id`;
      return c.json({ refNo: b.refNo, status: b.status, feePayment: b.feePayment, bookingFee: b.bookingFee, payTotal: b.payTotal, payAtShopAmount: b.payAtShopAmount, depositAmount: b.depositAmount,
        shop: { slug: b.shopSlug, nameTh: b.shopName, nameEn: b.shopNameEn }, pickAt: b.pickAt, returnAt: b.returnAt, rentalDays: b.rentalDays, partOf: b.partOf,
        noRefund: b.cancelFree === false && !b.partOf,   // paid now, the fee does not come back: said beside the button (a part of a rental has its own words)
        items: b.items.map((i) => ({ model: i.model, modelName: i.modelName, quantity: i.quantity })),
        trips: trips.map((t) => ({ ...t, titleTh: hideContacts(t.titleTh), titleEn: hideContacts(t.titleEn) })), simulate: feeProvider(env) === 'simulate', ...(trialPay(env) && { trial: true }),
        payHere: await mayCollect(tx, { env, pay }), feeMoney: b.feeMoney ?? null });   // payHere: POST /bookings/:ref/pay (or the pretend one) can be asked now
    }
    const [row] = await tx`
      select b.ref_no,b.status,p.amount,p.expires_at,p.paid_at,
        (select o.provider_status from pay.booking_money_operations o where o.booking_id=b.id and o.kind='refund') as refund_status,
        case when b.status='cancelled' and p.paid_at is not null then greatest(0,p.amount-coalesce(b.cancel_fee,0)) else 0 end as refund_amount
      from booking.bookings b join pay.booking_checkouts p on p.booking_id=b.id
      where b.ref_no=${parse(ref,c.req.param('ref'))} and b.customer_id=${c.get('userId')}`;
    if (!row) fail(404, 'unknown_booking');
    return c.json(row);
  }));
  r.post('/bookings/:ref/checkout', async (c) => {
    const config = bookingStripe(env);
    if (!config || !siteUrl) fail(503, 'payments_not_ready');
    const refNo = parse(ref, c.req.param('ref'));
    const attempt = await as(c, async (tx) => {
      const [row] = await tx`select p.*, b.status from pay.booking_checkouts p join booking.bookings b on b.id=p.booking_id
        where b.ref_no=${refNo} and b.customer_id=${c.get('userId')}`;
      if (!row || row.status !== 'awaiting_payment') fail(409, 'checkout_unavailable');
      return row;
    });
    if (attempt.expiresAt <= Date.now() / 1000) fail(409, 'checkout_pending');
    if (checkoutUrl(attempt.checkoutUrl)) return c.json({ url: attempt.checkoutUrl });
    let session;
    try { session = await createCheckout({ ...attempt, id: attempt.bookingId }, { number: refNo }, siteUrl, config, stripeFetch, true); }
    catch { fail(502, 'checkout_unavailable'); }
    return as(c, async (tx) => {
      const [hold] = await tx`select status from booking.bookings where id=${attempt.bookingId} for update`;
      if (hold?.status !== 'awaiting_payment' || attempt.expiresAt <= Date.now() / 1000) fail(409, 'checkout_pending');
      const [bound] = await tx`update pay.booking_checkouts set session_id=${session.id}, checkout_url=${session.url}
        where booking_id=${attempt.bookingId} and (session_id is null or session_id=${session.id}) returning booking_id`;
      if (!bound) fail(409, 'checkout_pending');
      return c.json({ url: session.url });
    });
  });

  /* a booking, a move or a trip was sent and the answer never came: what that very request made, by the key it was sent with. Never
     looked for by its shop, days or bikes: another booking of the same account may have the same (QA end to end, 11f75cb9) */
  r.get('/me/requests/:key', (c) => as(c, async (tx) => {
    const made = await madeWith(tx, c.get('userId'), parse(uuid, c.req.param('key')).toLowerCase());
    return c.json({ booking: made?.bookingId ? await travellerDetail(tx, tx`b.id = ${made.bookingId}`) : null, tourBooking: made?.tourBookingId ? await tourBookingOut(tx, made.tourBookingId, storage) : null });
  }));
  r.get('/me/bookings', (c) => as(c, async (tx) => {
    const tab = parse(z.enum(['upcoming', 'past', 'cancelled', 'all']).default('upcoming'), c.req.query('tab'));
    const cond = { upcoming: tx`b.status in ('awaiting_payment', 'confirmed', 'picked_up')`, past: tx`b.status in ('returned', 'no_show')`, cancelled: tx`b.status in ('cancelled', 'payment_expired')`, all: tx`true` }[tab];
    if (c.req.query('detail') === '1') {   // every booking in full (the web app keeps them all at hand)
      const refs = await tx`select b.id from booking.bookings b where b.customer_id = ${c.get('userId')} and b.rental_id is null and ${cond} order by b.pick_at desc limit 200`;
      return c.json({ bookings: await Promise.all(refs.map((x) => travellerDetail(tx, tx`b.id = ${x.id}`))) });
    }
    return c.json({ bookings: await tx`
      select b.ref_no, b.status, b.pick_at, b.return_at, b.rental_days, b.bike_count, b.total_amount, b.pay_at_shop_amount, b.pms_status, coalesce(f.paid_amount, f.fee_amount) as booking_fee_amount,
             (select coalesce(sum(e.days), 0) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')::int as extended_days,
             (select coalesce(sum(e.total_amount), 0) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')::bigint as extended_amount,
             (select coalesce(jsonb_agg(x.ref_no order by x.pick_at), '[]') from booking.bookings x where x.rental_id = b.id and x.status in ('confirmed', 'picked_up', 'returned')) as part_refs,
             s.slug as shop_slug, s.name_th as shop_name, s.area_name,
             (select string_agg(i.quantity || ' × ' || m.name, ', ' order by i.id) from booking.booking_items i
               join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = b.id) as bikes,
             exists (select 1 from booking.reviews r where r.booking_id = b.id) as reviewed
      from booking.bookings b join shop.shops s on s.id = b.shop_id left join booking.booking_fees f on f.booking_id = b.id
      where b.customer_id = ${c.get('userId')} and b.rental_id is null and ${cond}   -- one rental, one row: its parts are in it (0100)
      order by b.pick_at ${tab === 'upcoming' ? tx`asc` : tx`desc`}` });
  }));

  r.get('/bookings/:ref', (c) => as(c, async (tx) => {
    const b = await travellerDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    return b ? c.json({ booking: b }) : fail(404, 'unknown_booking');
  }));

  /* cancel a booking still waiting for its online payment: nothing was paid, so no fee and no email. An open Stripe
     session is closed first, so it can no longer be paid after the bikes go back on sale; one Stripe will not close
     (paid, or still being paid) leaves the booking as it is: 409 payment_in_progress. */
  const cancelUnpaid = async (c, refNo, reason) => {
    const [hold] = await as(c, (tx) => tx`select b.id, p.session_id from booking.bookings b join pay.booking_checkouts p on p.booking_id = b.id
      where b.ref_no = ${refNo} and b.customer_id = ${c.get('userId')} and b.status = 'awaiting_payment'`);
    if (!hold) return null;
    if (hold.sessionId) {
      const config = bookingStripe(env);
      if (!config || !(await expireCheckout(hold.sessionId, config, stripeFetch))) fail(409, 'payment_in_progress');
    }
    return as(c, async (tx) => {
      const [b] = await tx`select b.id, b.shop_id, b.status, p.session_id, p.paid_at from booking.bookings b
        join pay.booking_checkouts p on p.booking_id = b.id where b.id = ${hold.id} for update of b`;
      if (b.status !== 'awaiting_payment' || b.paidAt || b.sessionId !== hold.sessionId) fail(409, 'payment_in_progress');
      await tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest', cancel_reason = ${reason || null}, cancel_fee = 0
               where id = ${b.id}`;
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
               values (${b.shopId}, ${b.id}, 'cancelled', 'guest', ${tx.json({ status: b.status })}, ${tx.json({ status: 'cancelled', cancelFee: 0 })})`;
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
               values (${b.shopId}, ${c.get('userId')}, 'booking.cancel', 'booking.bookings', ${b.id}, 'normal', ${tx.json({ status: b.status })},
                       ${tx.json({ status: 'cancelled', cancelFee: 0 })}, ${reason || null}, 'api:customer')`;
      await tx`select booking.release_inventory(${b.id})`;
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
    });
  };

  /* cancel a booking still waiting for its booking fee (0088): nothing was paid and nothing is owed, the bikes and the trips
     chosen with them are free at once. The shop never saw it, so it hears nothing, and neither does its history (shop_id
     left out). No email: the traveller did it on the page, seconds after booking. → null: not such a booking */
  const cancelHeld = (c, refNo, reason) => as(c, async (tx) => {
    const [b] = await tx`select id from booking.bookings where ref_no = ${refNo} and customer_id = ${c.get('userId')} and unconfirmed`;
    if (!b) return null;
    const [{ now }] = await tx`select booking.cancel_hold(${b.id}, ${reason || null}) as now`;
    if (now === null) return null;   // paid in between: the ordinary cancellation
    if (now !== 'done') fail(409, 'not_cancellable', { status: now });
    await tx`insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
             values (${c.get('userId')}, 'booking.cancel', 'booking.bookings', ${b.id}, 'normal', ${tx.json({ status: 'awaiting_payment' })},
                     ${tx.json({ status: 'cancelled', cancelFee: 0 })}, ${reason || null}, 'api:customer')`;
    return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
  });

  /* cancel: what the terms say of the booking fee and of the shop's (an older booking's), then the bikes go back on sale.
     expected: what the page showed (cancelNow). Not what it is any more, or left out by an older page while the traveller would
     lose money: 409 terms_changed with the terms now, and nothing is cancelled until they say yes to those */
  const CancelIn = z.object({ reason: z.string().trim().max(500).optional(), expected: z.object({ refund: z.number().int().min(0), fee: z.number().int().min(0) }).optional() });
  r.post('/bookings/:ref/cancel', async (c) => {
    const { reason, expected } = parse(CancelIn, await c.req.json().catch(() => ({})));
    const held = await cancelHeld(c, parse(ref, c.req.param('ref')), reason);
    if (held) return held;
    const unpaid = await cancelUnpaid(c, parse(ref, c.req.param('ref')), reason);
    if (unpaid) return unpaid;
    const res = await as(c, async (tx) => {
    await tx`select id from booking.bookings where ref_no=${parse(ref,c.req.param('ref'))} and customer_id=${c.get('userId')} for update`;
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    if (!b) fail(404, 'unknown_booking');
    notAPart(b);
    if (b.status !== 'confirmed') fail(409, 'not_cancellable', { status: b.status });
    const fee = b.cancelFeeNow, paid = (await feeOfBooking(tx, b)).feePayment?.paidAmount ?? 0, terms = { paid, refund: b.cancelFree ? paid : 0, fee };
    if (expected ? expected.refund !== terms.refund || expected.fee !== fee : terms.refund < paid || fee > 0) fail(409, 'terms_changed', { terms });
    if (b.overbooking?.late) {   // the shop has no bike: its doing, whoever pressed (spec 3.14 #3)
      const why = b.cannotSupplyReason || 'ร้านไม่มีรถว่างตามที่จอง';
      const tripsGone = await cancelForShop(tx, b, { reason: why, by: 'guest', after: { how: 'cannot_supply' } });
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
               values (${b.shopId}, ${c.get('userId')}, 'booking.cancel', 'booking.bookings', ${b.id}, 'normal', ${tx.json({ status: b.status })},
                       ${tx.json({ status: 'cancelled', cancelFee: 0, how: 'cannot_supply' })}, ${reason || why}, 'api:customer')`;
      await queueBookingMail(tx, 'cancelled', b.id, { cancelFee: 0, tripsGone, cannotSupply: true });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
    }
    /* the time it was read at, not now: what the traveller is told, the fee and what the database owes back are one decision */
    await tx`update booking.bookings set status = 'cancelled', cancelled_at = ${b.readAt}, cancelled_by = 'guest', cancel_reason = ${reason || null}, cancel_fee = ${fee}
             where id = ${b.id}`;
    await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
             values (${b.shopId}, ${b.id}, 'cancelled', 'guest', ${tx.json({ status: b.status })}, ${tx.json({ status: 'cancelled', cancelFee: fee })}, ${-(b.totalAmount - fee)})`;
    await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
             values (${b.shopId}, ${c.get('userId')}, 'booking.cancel', 'booking.bookings', ${b.id}, 'normal', ${tx.json({ status: b.status })},
                     ${tx.json({ status: 'cancelled', cancelFee: fee })}, ${reason || null}, 'api:customer')`;
    await tx`select booking.release_inventory(${b.id})`;
    const tripsGone = await cancelPackageTrip(tx, b.id, { by: 'guest' });   // the package's trip goes with its bike (0027)
    await queueAfterChange(tx, b.id, 'cancel');
    await queueBookingMail(tx, 'cancelled', b.id, { cancelFee: fee, tripsGone });
    return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
  }); onQueued(); return res; });

  /* ---------- add-ons after booking (0025): until 2 hours before pick-up, paid at the shop ----------
     Each add-on once per booking, at the shop's price today. The amount goes on what is paid at the shop (pay_now_amount
     stays as paid); the shop gets an email (and its booking list shows them). Delivery needs where to (deliveryAddress). */
  const AddonsIn = z.object({ addons: z.array(z.string().max(30)).min(1).max(10), deliveryAddress: note(300).optional(),
    arrivalNote: note(120).optional() });
  r.post('/bookings/:ref/addons', async (c) => { const res = await as(c, async (tx) => {
    const input = parse(AddonsIn, await body(c));
    /* one at a time per booking: two requests sent together both read the old total, and the second then wrote a
       total that left the first one's add-on out (it was refused, 422). The second now waits and reads what the first
       saved; the same add-on sent twice is "already booked", not added twice (FIX-27) */
    await tx`select id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))} and customer_id = ${c.get('userId')} for update`;
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    if (!b) fail(404, 'unknown_booking');
    notAPart(b);
    if (b.status !== 'confirmed') fail(409, 'not_changeable', { status: b.status });
    if (b.paymentMode === 'pay_now') fail(409, 'online_booking_fixed');
    if (await waitingChange(tx, b)) fail(409, 'change_waiting');   // its new price is agreed already
    const cutoff = (await settingsOf(tx))['booking.addons_cutoff_hours'];   // หลังบ้าน › ค่าตั้งค่ากลาง › การจอง (0061)
    if (new Date(b.pickAt) - Date.now() < cutoff * 36e5) fail(409, 'too_late', { hours: cutoff });
    const shopAddons = await tx`select id, code, name_th, name_en, price, charge_per, free_from_days from shop.addons where shop_id = ${b.shopId} and is_active and archived_at is null`;
    const have = new Set(b.addons.map((a) => a.code));
    const added = [...new Set(input.addons)].map((code) => {
      if (have.has(code)) fail(409, 'addon_already_booked', { addon: code });
      const a = shopAddons.find((x) => x.code === code) || fail(422, 'unknown_addon', { addon: code });
      return { ...a, lineAmount: addonAmount(a, b.rentalDays) };
    });
    const delivery = added.some((a) => a.code === 'delivery');
    if (delivery && !(input.deliveryAddress || b.deliveryAddress)) fail(422, 'delivery_address_required');
    for (const a of added) {
      await tx`insert into booking.booking_addons (shop_id, booking_id, addon_id, name_snapshot, unit_price, charge_per, quantity, line_amount)
               values (${b.shopId}, ${b.id}, ${a.id}, ${a.nameTh}, ${a.price}, ${a.chargePer}, 1, ${a.lineAmount})`;
    }
    const more = added.reduce((n, a) => n + a.lineAmount, 0);
    const total = Number(b.totalAmount) + more;
    await tx`update booking.bookings set addons_amount = addons_amount + ${more}, total_amount = ${total}, pay_at_shop_amount = pay_at_shop_amount + ${more},
               commission_amount = ${Math.round(total * Number(b.commissionRate))},
               ${delivery ? tx`delivery_address = ${input.deliveryAddress || b.deliveryAddress}, arrival_note = ${input.arrivalNote || b.arrivalNote || null},` : tx``}
               updated_by = app.user_id() where id = ${b.id}`;
    await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after, amount_change)
             values (${b.shopId}, ${b.id}, 'addons_added', 'guest', ${tx.json({ addons: added.map((a) => a.code), total })}, ${more})`;
    await queueBookingMail(tx, 'addons_added', b.id, { added: added.map((a) => ({ name: a.nameTh, nameEn: a.nameEn || null, amount: a.lineAmount })), addedAmount: more });
    return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`), added: added.length, amount: more });
  }); onQueued(); return res; });

  /* ---------- an overbooking the shop did not settle in time: shops with the same bikes free on the same days, and moving there ---------- */
  const lateOverbooking = async (tx, c, { lock = false } = {}) => {
    if (lock) await tx`select id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))} and customer_id = ${c.get('userId')} for update`;   // against the shop taking it back, a cancellation and a second press
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    if (!b) fail(404, 'unknown_booking');
    if (b.paymentMode === 'pay_now') fail(409, 'online_booking_fixed');
    if (b.movedToBookingId) fail(409, 'already_moved', { ref: await movedRef(tx, b.movedToBookingId, c.get('userId')) });   // by its owner, on another device or this one
    if (!b.overbooking?.late) fail(409, 'not_overbooked');
    if (b.readAt >= b.pickAt) fail(409, 'choice_over');   // from the pick-up time it is cancelled (lib/cancel.js)
    return b;
  };
  r.get('/bookings/:ref/alternatives', (c) => as(c, async (tx) => {
    const b = await lateOverbooking(tx, c), { bookingFee } = await feeOfBooking(tx, b);
    return c.json({ ...await alternativesFor(tx, b, photoUrl), ...(bookingFee && { bookingFee }) });   // moving keeps the fee as it is, whatever the other shop costs
  }));

  /* expected.freeEnds: they were told that cancelling after the move gives no booking fee back, and said yes (0114) */
  const MoveIn = z.object({ shop: slug, lines: z.array(LineIn).min(1).max(10), expected: z.object({ freeEnds: z.boolean() }).optional() });
  r.post('/bookings/:ref/move', async (c) => {
    const input = parse(MoveIn, await body(c)), key = keyOf(c), asked0 = { move: parse(ref, c.req.param('ref')), ...input };
    const res = await as(c, async (tx) => {
      const before = await madeBefore(tx, c.get('userId'), key, asked0);   // sent again: the booking it was moved to
      if (before) return before.bookingId ? c.json({ booking: await travellerDetail(tx, tx`b.id = ${before.bookingId}`), from: asked0.move }, 201) : fail(409, 'request_key_used');
      const old = await lateOverbooking(tx, c, { lock: true });
      const g = old.guest;
      /* a move takes the bikes the booking had, not more: it is not a way to book more than the limits allow (FIX-20) */
      const asked = input.lines.reduce((n, l) => n + l.qty, 0);
      if (asked > old.bikeCount) fail(422, 'too_many_bikes', { bikes: old.bikeCount });
      /* the tax invoice asked for goes along, if the other shop can give one */
      const tax = await requestOf(tx, old.id), [vat] = tax ? await tx`select shop.vat_registered(id) as ok from shop.shops where slug = ${input.shop}` : [];
      const made = await createBooking(tx, c.get('userId'), {
        ...periodOf(old), shop: input.shop, lines: input.lines, addons: [], paymentMode: 'at_shop',
        guest: { firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone, countryCode: g.countryCode, licenceType: g.licenceType },
        rider: g.riderFirstName ? { firstName: g.riderFirstName, lastName: g.riderLastName } : undefined,
        deliveryAddress: old.deliveryAddress || undefined, specialRequest: old.specialRequest || undefined,
        taxInvoice: vat?.ok ? buyerOf(tax) : undefined,
      }, { replacing: old.id, env });
      if (made.shopId === old.shopId) fail(422, 'same_shop');
      const [to] = await tx`select name_th from shop.shops s join booking.bookings b on b.shop_id = s.id where b.id = ${made.id}`;
      const reason = `ย้ายไปจอง${withShopWord(to.nameTh, ' ')} (การจอง ${made.refNo}) เพราะร้านจัดรถให้ไม่ได้`;
      await tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = ${reason}, cancel_fee = 0,
                 moved_to_booking_id = ${made.id} where id = ${old.id}`;   // the shop's doing; its booking fee went along, so nothing is owed back (0093)
      /* no free cancellation left even by the better of the two shops (booking.better_cancel has just set it): told first, and moved only with
         a yes to it. Asked of the new booking itself, so a page left open while the time ran out is told too. Failing undoes all of this */
      const [end] = await tx`select b.free_cancel_until, f.paid_amount as paid from booking.bookings b join booking.booking_fees f on f.booking_id = b.id and f.paid_at is not null
        where b.id = ${made.id} and (b.free_cancel_until is null or b.free_cancel_until < clock_timestamp())`;
      if (end && !input.expected?.freeEnds) fail(409, 'move_terms', { freeEnds: true, freeCancelUntil: end.freeCancelUntil, paid: end.paid });
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
               values (${old.shopId}, ${old.id}, 'moved', 'guest', ${tx.json({ status: old.status })}, ${tx.json({ status: 'cancelled', movedTo: made.refNo })}, ${-old.totalAmount})`;
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
               values (${old.shopId}, ${c.get('userId')}, 'booking.move', 'booking.bookings', ${old.id}, 'normal', ${tx.json({ status: old.status })},
                       ${tx.json({ status: 'cancelled', movedTo: made.refNo })}, ${reason}, 'api:customer')`;
      await tx`select booking.release_inventory(${old.id})`;
      const tripsGone = await cancelPackageTrip(tx, old.id, { by: 'shop', reason });   // the package was with the first shop: its trip goes too
      await queueAfterChange(tx, old.id, 'cancel');
      /* one email each: the first shop's, the new shop's, and the traveller's about where they go now */
      await queueBookingMail(tx, 'cancelled', old.id, { cancelFee: 0, bell: false, guest: false, tripsGone, moved: true });
      await queueBookingMail(tx, 'confirmed', made.id, { pin: made.pin, guestOnly: { movedFrom: { ref: old.refNo, shop: (old.customerLanguage === 'en' && old.shopNameEn) || old.shopName } } });
      await keepKey(tx, c.get('userId'), key, asked0, { bookingId: made.id });
      return c.json({ booking: { ...(await travellerDetail(tx, tx`b.id = ${made.id}`)), pin: made.pin }, from: old.refNo }, 201);
    });
    onQueued();
    return res;
  });

  /* ---------- change the dates: the same bikes and plans, at today's prices for the new days ----------
     GET answers what it would be (free? the new total?) without changing anything; POST does it. The bikes this
     booking already holds count as free for it, so moving a day or two along does not compete with itself. */
  const changeQ = (c) => checkPeriod(parse(period, c.req.query()), { book: true });
  async function planChange(tx, c, p, { lock = false } = {}) {
    /* the booking, its fee, the account and the payments, in the one order (0126), before any of them is read */
    if (lock) await tx`select booking.hold_for_dates(id) from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))} and customer_id = ${c.get('userId')}`;
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    if (!b) fail(404, 'unknown_booking');
    notAPart(b);
    if (b.status !== 'confirmed') fail(409, 'not_changeable', { status: b.status });
    if (b.paymentMode === 'pay_now') fail(409, 'online_booking_fixed');
    if (b.items.some((i) => i.freeCancelHours == null)) fail(409, 'not_changeable', { reason: 'non_refundable' });
    if (b.packageId && Number(b.packageDiscount) > 0) fail(409, 'not_changeable', { reason: 'package' });
    /* past free cancellation: new dates would start the free time again, so moving them far ahead and then cancelling
       take back the booking fee, or skip an older booking's fee at the shop (pentest round 2, S2). By the booking's own free
       time, not by whether there is a fee: a booking since 0093 has none. An overbooking past the shop's time cancels
       for free, so that one may still move; one the shop said it has no bike for (0093) moves to another shop instead */
    if (b.overbooking?.cannotSupply) fail(409, 'not_changeable', { reason: 'cannot_supply' });
    if (!b.cancelFree || Number(b.cancelFeeNow) > 0) fail(409, 'not_changeable', { reason: 'late' });   // cancel and book again
    if (await waitingChange(tx, b)) fail(409, 'change_waiting');   // one at a time: paid, or given up first
    /* a shop closing for good (0059) keeps the day it closes: no later than that, or than this booking ends already */
    const [{ last } = {}] = await tx`select greatest(closes_on, (${b.returnAt}::timestamptz at time zone 'Asia/Bangkok')::date)::text as last from shop.shops where id = ${b.shopId} and status = 'closing'`;
    if (last && p.to > last) fail(409, 'shop_closes', { last });
    const days = daysOf(p.from, p.to, p.pick, p.drop);
    const pickAt = `${p.from} ${p.pick}:00+07`, returnAt = `${p.to} ${p.drop}:00+07`;
    if (Date.parse(`${p.from}T${p.pick}:00+07:00`) < new Date(b.pickAt).getTime()) await checkLead(tx, pickAt);   // an earlier pick-up is as sudden for the shop as a new booking
    const [offers, free, addons] = await Promise.all([
      loadOffers(tx, [b.shopId], days, { keep: b.items.map((i) => i.ratePlanCode) }),   // its own plans, on sale still or not (lib/switches.js)
      tx`select i.fleet_line_id, count(*)::int as n, coalesce(bool_or(i.stop_sell), false) as closed,
                min(shop.units_free(i)
                    + case when i.day in (select booking.rental_dates(${b.pickAt}, ${b.rentalDays})) then own.qty else 0 end)::int as left
         from shop.inventory_days i
         join (select fleet_line_id, sum(quantity)::int as qty from booking.booking_items where booking_id = ${b.id} group by fleet_line_id) own
           on own.fleet_line_id = i.fleet_line_id
         where i.day = any(${days}::date[]) and i.archived_at is null
         group by i.fleet_line_id`,
      tx`select a.id, a.unit_price as price, a.charge_per, ad.free_from_days, a.created_at > bk.created_at as later   -- later: added after booking (the ones booked with it were written in its own transaction, at the same now())
         from booking.booking_addons a join booking.bookings bk on bk.id = a.booking_id left join shop.addons ad on ad.id = a.addon_id where a.booking_id = ${b.id}`,
    ]);
    const lines = offers.get(b.shopId);
    const items = await tx`select id, fleet_line_id, rate_plan_code, quantity from booking.booking_items where booking_id = ${b.id} order by id`;
    const priced = items.map((i) => {
      const line = lines.find((l) => l.id === i.fleetLineId), plan = line?.plans.find((x) => x.code === i.ratePlanCode);
      if (!plan) fail(409, 'not_changeable', { reason: 'line_or_plan_gone' });
      return { ...i, line, plan, q: plan.quote };
    });
    const need = new Map();
    priced.forEach((i) => need.set(i.fleetLineId, (need.get(i.fleetLineId) || 0) + i.quantity));
    const short = [...need].filter(([id, qty]) => { const f = free.find((x) => x.fleetLineId === id); return !f || f.n !== days.length || f.closed || f.left < qty; })
      .map(([id]) => priced.find((i) => i.fleetLineId === id).line.model);
    /* shorter than the shop rents from that day (ลค-17): said so, not "sold out" */
    const least = Math.max(...priced.map((i) => i.line.minRentalDays ?? 1)), minDays = least > days.length ? least : null;
    const addonLines = addons.map((a) => ({ ...a, lineAmount: addonAmount(a, days.length) }));
    const closed = closedFor((await hoursOf(tx, [b.shopId])).get(b.shopId), p);   // the shop closed on the new pick-up or return day (0056)
    const rent = priced.reduce((n, i) => n + i.q.total * i.quantity, 0);
    const addonsAmount = addonLines.reduce((n, a) => n + a.lineAmount, 0);
    const total = rent + addonsAmount;
    const hours = Math.min(...b.items.map((i) => i.freeCancelHours));   // the terms the traveller booked on, not the shop's current ones
    /* on the terms it was booked with, and without the add-ons added since (สเปก 3.3: they never raise the fee, not by a
       change of dates either) · null: a booking from before the fee, which stays without */
    const feeBase = total - addonLines.reduce((n, a) => n + (a.later ? a.lineAmount : 0), 0), fee = await refee(tx, b.id, feeBase), money = await feeChange(tx, b.id, feeBase);
    const freeUntil = new Date(Date.parse(`${p.from}T${p.pick}:00+07:00`) - hours * 36e5);
    /* what the page shows before the yes, and sends back with it: the rent, what is due of the booking fee now, and whether the
       new dates leave no free cancellation at all */
    const refund = money?.lower ? await partRefund(tx, b.id, feeBase) : 0;   // lower, and paid by card: the difference goes back to it (0143)
    const terms = { totalAmount: total, due: money?.due ?? 0, freeEnds: freeUntil < b.readAt, refund,
      /* the fee came out lower for as many days or more: they may take these dates and leave this much of what they paid (0114). For fewer
         days there is no such choice: cancel, owed all of it, and book again */
      keep: money?.lower && !refund && days.length >= b.rentalDays ? money.spare : 0 };
    const byHand = refund ? (await waysOf(tx, b.id, refund)).hand : 0;   // the part of it that the team transfers: that payment is too old to go back to the card (0148)
    return { terms, byHand, money, minDays, freeUntil, b, days, pickAt, returnAt, priced, addonLines, short, closed, rent, addonsAmount, total, hours, fee, feeBase,
      discount: priced.reduce((n, i) => n + i.q.save * i.quantity, 0),
      same: new Date(b.pickAt).getTime() === Date.parse(`${p.from}T${p.pick}:00+07:00`) && new Date(b.returnAt).getTime() === Date.parse(`${p.to}T${p.drop}:00+07:00`) };
  }

  /** what will have been paid of the fee with the new dates */
  const feeThen = (x) => (x.money ? x.money.paid + x.money.due - x.terms.refund : x.fee.fee);
  const said = (x) => ({ ...x.terms, refundByHand: x.byHand, freeCancelUntil: x.freeUntil, feePaid: x.money?.paid ?? 0, feeLower: !!x.money?.lower });
  r.get('/bookings/:ref/change-dates', (c) => as(c, async (tx) => {
    const x = await planChange(tx, c, changeQ(c));
    /* the other way when the fee is lower: cancelled and booked again, at what a new booking pays now */
    const again = x.money?.lower && !x.terms.refund && await feeQuoter(tx, c.get('userId')).then((q) => q(x.b.shopId, x.total));
    if (again) again.laterAddons = x.addonLines.some((a) => a.later && a.lineAmount > 0);   // a new booking's fee counts the add-ons added since; this one's never did: the page says why the two differ
    const trips = await tx`select t.title_th, t.title_en, to_char(tb.start_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as day from tour.bookings tb join tour.trips t on t.id = tb.trip_id
      where tb.bike_booking_id = ${x.b.id} and tb.status = 'confirmed' order by tb.start_at`;   // they stay on their own day: the page says so
    return c.json({ ...(again && { again }), trips, available: !x.short.length && !x.closed && !x.minDays && (!x.money?.lower || x.terms.refund > 0 || x.terms.keep > 0), short: x.short, closed: x.closed, minDays: x.minDays, same: x.same, days: x.days.length, totalAmount: x.total,
      difference: x.total - x.b.totalAmount, now: (await feeOfBooking(tx, x.b)).payTotal ?? x.b.totalAmount, ...said(x), ...(x.fee && feeOut(x.total, { ...paidOf(feeThen(x), x.fee.vatRegistered), full: feeThen(x) + x.fee.full - x.fee.fee }, x.fee.vatRegistered)) });
  }));

  /* expected: what the page showed. Not so any more, or left out by an older page while there is something to pay or the free
     cancellation would be gone: 409 change_terms with what it is now, and nothing is changed.
     refund: the difference that goes back to their card. A page from before it says none: 409 change_terms too, never changed in silence.
     keep: the difference they agreed not to have back, when it cannot go back by itself. Without it a lower fee is 409 fee_lower and the dates stay.
     200: changed · 202: the difference of the booking fee is to be paid first (booking.dateChange) */
  const ChangeIn = period.extend({ expected: z.object({ totalAmount: z.number().int().min(0), due: z.number().int().min(0), freeEnds: z.boolean(), refund: z.number().int().min(0).default(0), keep: z.number().int().min(0).default(0) }).optional() });
  /** the traveller gives up new dates they have not paid the difference for: the added days are free again */
  r.post('/bookings/:ref/change-dates/cancel', (c) => as(c, async (tx) => {
    const [b] = await tx`select id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))} and customer_id = ${c.get('userId')}`;
    if (!b) fail(404, 'unknown_booking');
    await tx`select booking.cancel_dates(${b.id})`;   // over already (paid, run out): nothing to do, and the answer says what it is
    return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
  }));

  r.post('/bookings/:ref/change-dates', async (c) => {
    const { expected, ...asked } = parse(ChangeIn, await body(c)), p = checkPeriod(asked, { book: true }), key = keyOf(c), refNo = parse(ref, c.req.param('ref'));
    const res = await as(c, async (tx) => {
      const uid = c.get('userId'), input = { change: refNo, ...p, expected };
      const before = await madeBefore(tx, uid, key, input);   // sent again: the booking as it is by now, and nothing changed twice
      if (before) return before.bookingId ? c.json({ booking: await travellerDetail(tx, tx`b.id = ${before.bookingId}`) }) : fail(409, 'request_key_used');
      const x = await planChange(tx, c, p, { lock: true });
      if (x.same) fail(422, 'same_dates');
      if (x.closed) fail(422, x.closed.code, x.closed);
      if (x.minDays) fail(422, 'rental_too_short', { minDays: x.minDays });
      if (x.short.length) fail(409, 'sold_out', { model: x.short[0] });
      /* the part of a fee that was not paid by card cannot be given back by itself (PromptPay and e-wallets): they leave it, saying so, or cancel, owed
         all of it, and book again. Judged here, after the lock, and once more by the database as it is written down (booking.keep_fee) */
      if (x.money?.lower && !x.terms.refund && !(x.terms.keep && expected?.keep)) fail(409, 'fee_lower', { paid: x.money.paid, fee: x.money.fee, keep: x.terms.keep, totalAmount: x.total });
      if (expected ? ['totalAmount', 'due', 'freeEnds', 'refund', 'keep'].some((k) => expected[k] !== x.terms[k]) : x.terms.due > 0 || x.terms.refund > 0 || x.terms.freeEnds) fail(409, 'change_terms', said(x));
      /* not onto the days of another booking of theirs at this shop, past the limit for one shop: two bookings made
         for different weeks and then moved together would hold what one booking may not (FIX-06) */
      await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${c.get('userId')}, 0))`;
      await shopLimit(tx, c.get('userId'), x.b.shopId, { pickAt: x.pickAt, returnAt: x.returnAt, except: x.b.id, alone: true, env,
        asking: x.b.items.reduce((n, i) => n + i.quantity, 0) });
      await keepKey(tx, uid, key, input, { bookingId: x.b.id });
      const deal = (i) => (i.q.deal ? (i.q.deal.minDays >= 28 ? 'monthly' : 'weekly') : null);
      if (x.terms.due > 0) {
        if (!(await mayCollect(tx, { env, pay }))) fail(503, 'fee_payments_off');   // nobody to take the difference: no days are held for it
        await checkExpired(tx, uid);   // it holds bikes too: the same count, for both. Dates with nothing more to pay hold none
        // the booking stays as it is until the difference is paid (lib/date-change.js)
        const { minutes, lead } = await holdTerms(tx);
        await tx`select booking.request_dates(${x.b.id}, ${tx.json({ pickAt: x.pickAt, returnAt: x.returnAt, days: x.days.length, total: x.total, freeUntil: x.freeUntil, feeBase: x.feeBase,
          prices: { rent: x.rent, addons: x.addonsAmount, discount: x.discount, addonLines: x.addonLines.map((a) => ({ id: a.id, amount: a.lineAmount })),
            items: x.priced.map((i) => ({ id: i.id, perDay: i.q.perDay, was: i.q.was ? i.q.was * i.quantity : null, total: i.q.total * i.quantity, deal: deal(i), insurance: i.q.insurancePerDay })) } })}, ${minutes}, ${lead})`;
        return c.json({ booking: await travellerDetail(tx, tx`b.id = ${x.b.id}`) }, 202);
      }
      const was = { pickAt: x.b.pickAt, returnAt: x.b.returnAt, rentalDays: x.b.rentalDays, totalAmount: x.b.totalAmount };
      if (x.terms.keep) await tx`select booking.keep_fee(${x.b.id}, ${x.feeBase}, ${x.terms.keep}, ${x.pickAt}::timestamptz, ${x.returnAt}::timestamptz, ${x.days.length})`;   // where the team sees it and the shop does not
      if (x.terms.refund) await tx`select booking.refund_part(${x.b.id}, ${x.feeBase}, ${x.terms.refund}, ${x.pickAt}::timestamptz, ${x.returnAt}::timestamptz)`;   // written down with the new dates or not at all; sent afterwards (pay/refunds.js)
      await tx`select booking.change_dates(${x.b.id}, ${x.pickAt}::timestamptz, ${x.returnAt}::timestamptz, ${x.days.length})`;   // all days or sold_out
      for (const i of x.priced) {
        await tx`update booking.booking_items set price_per_day = ${i.q.perDay}, was_amount = ${i.q.was ? i.q.was * i.quantity : null},
                   line_amount = ${i.q.total * i.quantity}, deal_code = ${deal(i)},
                   insurance_per_day = ${i.q.insurancePerDay} where id = ${i.id}`;
      }
      for (const a of x.addonLines) await tx`update booking.booking_addons set line_amount = ${a.lineAmount} where id = ${a.id}`;
      const payNow = x.b.paymentMode === 'pay_now' ? x.total : 0;
      await tx`update booking.bookings set rent_amount = ${x.rent}, addons_amount = ${x.addonsAmount}, discount_amount = ${x.discount}, total_amount = ${x.total},
                 pay_now_amount = ${payNow}, pay_at_shop_amount = ${x.total - payNow},
                 free_cancel_until = ${x.pickAt}::timestamptz - make_interval(hours => ${x.hours}),
                 commission_amount = round(${x.total} * commission_rate)
               where id = ${x.b.id}`;
      if (x.fee) await updateFee(tx, x.b.id, x.feeBase, x.fee);   // not in the history below: the shop can read its rows
      const after = { pickAt: x.pickAt, returnAt: x.returnAt, rentalDays: x.days.length, totalAmount: x.total };
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
               values (${x.b.shopId}, ${x.b.id}, 'dates_changed', 'guest', ${tx.json(was)}, ${tx.json(after)}, ${x.total - x.b.totalAmount})`;
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, program_name)
               values (${x.b.shopId}, ${c.get('userId')}, 'booking.change_dates', 'booking.bookings', ${x.b.id}, 'normal', ${tx.json(was)}, ${tx.json(after)}, 'api:customer')`;
      await tellDatesChanged(tx, x.b, { kept: x.terms.keep ? { paid: x.money.paid, spare: x.terms.keep } : null, back: x.terms.refund ? { amount: x.terms.refund, fee: x.money.fee, ...(x.byHand && { hand: x.byHand }) } : null });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${x.b.id}`) });
    }).catch(async (e) => { if (LIMITS.has(e?.code)) await limitHit(c, e); throw e; });
    onQueued();
    return res;
  });

  /* review a booking that was returned, within review.days (sys.settings) of the return: an overall score and, if given, the five aspects */
  const ReviewIn = z.object({
    /* the score as booking.reviews keeps it (numeric(3,1)): one decimal, so the answer, the bell and the page show what is
       stored (9.96 would be kept as 10.0, QA L23) */
    score: z.number().min(1).max(10).transform((x) => Math.round(x * 10) / 10).optional(),
    aspects: z.object({ bike: z.number().int().min(1).max(10), clean: z.number().int().min(1).max(10), staff: z.number().int().min(1).max(10),
      value: z.number().int().min(1).max(10), handover: z.number().int().min(1).max(10) }).partial().optional(),
    body: z.string().trim().max(2000).optional(),
    language: z.enum(['th', 'en', 'zh']).default('th'),
  });
  r.post('/bookings/:ref/review', async (c) => {
    const input = parse(ReviewIn, await body(c));
    return as(c, async (tx) => {
      const days = (await settingsOf(tx))['review.days'];
      const [b] = await tx`select id, shop_id, status, coalesce(returned_at, return_at) < now() - make_interval(days => ${days}) as too_late
                           from booking.bookings where id = ${FIRST(tx, tx`x.ref_no = ${parse(ref, c.req.param('ref'))} and x.customer_id = ${c.get('userId')}`)}`;   // one review for the whole rental
      if (!b) fail(404, 'unknown_booking');
      if (b.status !== 'returned') fail(409, 'not_returned_yet');
      if (b.tooLate) fail(409, 'review_closed');   // reviews are for recent rentals, as on the big booking sites
      if ((await tx`select booking.review_own_shop(${b.id}) as own`)[0].own) fail(403, 'own_shop_review');   // someone who is, or was, on the shop's team (0092)
      const aspects = Object.entries(input.aspects || {});
      const score = input.score ?? (aspects.length ? Math.round((aspects.reduce((n, [, v]) => n + v, 0) / aspects.length) * 10) / 10 : fail(422, 'score_required'));
      const [rev] = await tx`insert into booking.reviews (shop_id, booking_id, customer_id, score, body, language, published_at)
                             values (${b.shopId}, ${b.id}, ${c.get('userId')}, ${score}, ${input.body || null}, ${input.language}, now())
                             on conflict (booking_id) do nothing returning id`;
      if (!rev) fail(409, 'already_reviewed');
      for (const [aspect, v] of aspects) await tx`insert into booking.review_scores (shop_id, review_id, aspect, score) values (${b.shopId}, ${rev.id}, ${aspect}, ${v})`;
      await teamBell(tx, b.shopId, 'review', `รีวิวใหม่ ${score}/10 · ${await myShortName(tx)}`, clip(input.body) || 'ให้คะแนนโดยไม่เขียนข้อความ', '/partner/#/reviews', { event: 'review' });
      return c.json({ review: { id: rev.id, score } }, 201);
    });
  });

  /* ---------- saved shops (unsaving archives the row; saving again brings it back) ---------- */
  r.get('/me/saved', (c) => as(c, async (tx) => c.json({ shops: (await tx`
    select ${SHOP_FIELDS(tx)} from core.saved_shops v join shop.shops s on s.id = v.shop_id join catalog.cities c on c.id = s.city_id
    where v.user_id = ${c.get('userId')} and v.archived_at is null order by v.created_at desc`).map((s) => shopCard(s, photoUrl)) })));
  r.put('/me/saved/:slug', (c) => as(c, async (tx) => {
    const [s] = await tx`select id from shop.shops where slug = ${parse(slug, c.req.param('slug'))} and status = 'active'`;
    if (!s) fail(404, 'unknown_shop');
    await tx`insert into core.saved_shops (user_id, shop_id) values (${c.get('userId')}, ${s.id})
             on conflict (user_id, shop_id) do update set archived_at = null`;
    return c.json({ saved: true });
  }));
  r.delete('/me/saved/:slug', (c) => as(c, async (tx) => {
    await tx`update core.saved_shops v set archived_at = now() from shop.shops s
             where s.id = v.shop_id and s.slug = ${parse(slug, c.req.param('slug'))} and v.user_id = ${c.get('userId')} and v.archived_at is null`;
    return c.json({ saved: false });
  }));

  customerExtensionRoutes(r, { as, env, onQueued, pay });   // more days while they have the bikes (0099)
  guestChat(r, { as, storage });   // chats with shops: routes/chat.js
  /* ask a shop a public question (shown on its page once the shop answers); a few open ones per shop, a few a day */
  const QUESTION = (tx) => tx`q.id, q.body, q.language, q.status, q.answer, q.created_at as asked_at, q.answered_at`;
  r.get('/me/questions', (c) => as(c, async (tx) => {
    const shopSlug = c.req.query('shop') ? parse(slug, c.req.query('shop')) : null;
    return c.json({ questions: await tx`select ${QUESTION(tx)}, s.slug as shop from shop.questions q join shop.shops s on s.id = q.shop_id
      where q.customer_id = ${c.get('userId')} and q.archived_at is null and (${shopSlug}::text is null or s.slug = ${shopSlug})
      order by q.created_at desc limit 50` });
  }));
  r.post('/shops/:slug/questions', async (c) => {
    const input = parse(z.object({ body: z.string().trim().min(5).max(500), language: z.enum(['th', 'en', 'zh']).default('th') }), await body(c));
    return as(c, async (tx) => {
      const [shop] = await tx`select id from shop.shops where slug = ${parse(slug, c.req.param('slug'))} and archived_at is null`;
      if (!shop) fail(404, 'unknown_shop');
      /* count, then add: one at a time per traveller, or ten sent at once all see the same count and all pass (QA L21) */
      await tx`select pg_advisory_xact_lock(hashtextextended('question:' || ${c.get('userId')}, 0))`;
      const [n] = await tx`select count(*) filter (where shop_id = ${shop.id} and status = 'open')::int as open,
                                  count(*) filter (where created_at > now() - interval '1 day')::int as today
                           from shop.questions where customer_id = ${c.get('userId')}`;
      if (n.open >= 3 || n.today >= 10) fail(429, 'too_many_questions');
      const [q] = await tx`insert into shop.questions as q (shop_id, customer_id, body, language)
                           values (${shop.id}, ${c.get('userId')}, ${input.body}, ${input.language}) returning ${QUESTION(tx)}`;
      await teamBell(tx, shop.id, 'question', 'คำถามใหม่ในหน้าร้าน', clip(input.body), '/partner/#/questions', { event: 'question' });
      return c.json({ question: q }, 201);
    });
  });

  /* ---------- "ลงทะเบียนร้านเช่า": a shop applying to join; the team takes it from the back office (0013) ---------- */
  /* needs_fix (0058): the team sent it back with what to fix by fix_due_at; past that date it reads as turned down (expired) */
  r.get('/me/shop-applications', (c) => as(c, async (tx) => (await choicesOf(tx)) && c.json({ applications: (await tx`
    select a.id, a.shop_name, ci.code as city, a.bike_count, a.phone, a.status, a.created_at,
           a.fix_items, a.review_message, a.reject_reasons, a.fix_due_at, a.resent_at,
           (a.status = 'needs_fix' and a.fix_due_at < now()) as expired
    from shop.applications a join catalog.cities ci on ci.id = a.city_id where a.archived_at is null order by a.created_at desc`)
    .map(({ rejectReasons, ...a }) => ({ ...a, rejectReasons: reasonTexts(rejectReasons) })) })));
  r.post('/me/shop-applications/:id/resend', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ bikes: z.number().int().min(1).max(500), phone }), await body(c));
    return as(c, async (tx) => {
      try { await tx`select shop.resend_application(${id}, ${input.bikes}, ${input.phone})`; } catch (e) {
        if (e.code === 'P0002') fail(404, 'unknown_application');
        if (e.code === '55000') fail(409, e.message);
        throw e;
      }
      return c.json({ application: { id, status: 'new' } });
    });
  });
  r.post('/shop-applications', async (c) => {
    const input = parse(z.object({ shopName: plainName(2, 120), city: z.string().regex(/^[a-z]{3}$/),
      bikes: z.number().int().min(1).max(500), phone }), await body(c));
    return as(c, async (tx) => {
      const [city] = await tx`select id from catalog.cities where code = ${input.city}`;
      if (!city) fail(422, 'unknown_city');
      const [open] = await tx`select id from shop.applications where (status in ('new', 'contacted') or (status = 'needs_fix' and fix_due_at > now())) and archived_at is null limit 1`;   // RLS: this user's only
      if (open) fail(409, 'already_applied', { id: open.id });
      const [a] = await tx`insert into shop.applications (user_id, shop_name, city_id, bike_count, phone)
                           values (${c.get('userId')}, ${input.shopName}, ${city.id}, ${input.bikes}, ${input.phone}) returning id, status, created_at`;
      return c.json({ application: a }, 201);
    });
  });

  return r;
}
