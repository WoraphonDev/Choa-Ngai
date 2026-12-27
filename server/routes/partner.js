import { exactBaht } from '../../src/data/baht.js';
import { weeklyBookingTransfers } from '../lib/weekly-booking-transfers.js';
import { mountInvoiceCheckout } from './invoice-checkout.js';
import { stripeClientConfig } from '../lib/stripe-checkout.js';
/* The shop side (Extranet): staff of a shop pick it with the X-Shop-Id header. Every query runs with app.shop_id set,
   and RLS shows only that shop's rows, and only to its members; a request for a shop the user does not work for
   gets 403 before anything is read. */
import { pinError, tryPin } from '../lib/pin.js';
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { FIRST, notAPart } from '../lib/rental-parts.js';
import { fail } from '../lib/errors.js';
import { refuseContact, shownName } from '../lib/shop-text.js';
import { body, CALENDAR_DAYS, day, parse, phone, plainName, ref, todayTh, userId, uuid } from '../lib/http.js';
import { diffDays, MIN_DAY_PRICE } from '../lib/pricing.js';
import { bookingDetail, queueBookingMail } from './customer.js';
import { shopChat } from './chat.js';
import { checkNoShow } from '../lib/cancel.js';
import { guestReadsEn, notifyStep } from '../lib/notify.js';
import { setupOf, freeSlug, photosOf, pendingChangeOf } from '../lib/onboarding.js';
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { cleanPhoto, MAX_UPLOAD } from '../lib/images.js';
import { pmsRoutes } from './partner-pms.js';
import { businessRoutes } from './partner-business.js';
import { shopTaxInvoiceRoutes } from './tax-invoices.js';
import { shopExtensionRoutes } from './extensions.js';
import { bikesRoutes } from './partner-bikes.js';
import { walkInRoutes } from './partner-walk-ins.js';
import { clashOf } from '../lib/walk-ins.js';
import { hoursRoutes } from './partner-hours.js';
import { ratesRoutes } from './partner-rates.js';
import { servicesRoutes } from './partner-services.js';
import { rulesRoutes } from './partner-rules.js';
import { PickupIn, ReturnIn, handoverLog, recordPickup, recordReturn } from '../lib/handover.js';
import { needFresh } from '../lib/reauth.js';
import { forShop } from '../lib/contact.js';
import { namesFor } from '../lib/guest-name.js';
import { myBadge, SHOWN } from '../lib/shop-badge.js';
import { settingsOf } from '../lib/settings.js';
import { invoiceCheckoutOpen, pmsOpen } from '../lib/switches.js';
import { CONTACT_FIELDS } from '../../src/data/shop-contact.js';
import { CANCEL_HOURS } from '../../src/data/cancel-policy.js';
import { commissionReport, reportQuery } from '../lib/commission-report.js';

const audit = (tx, c, action, entityType, entityId, before, after, reason = null) => tx`
  insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
  values (${c.get('shopId')}, ${c.get('userId')}, ${action}, ${entityType}, ${String(entityId)}, 'normal',
          ${before ? tx.json(before) : null}, ${after ? tx.json(after) : null}, ${reason}, 'api:partner')`;

export function partnerRoutes(sql, { storage, pms = null, siteUrl = '', partnerUrl, onQueued = () => {}, env = process.env, stripeFetch } = {}) {
  const r = new Hono();

  /* the shop being managed, checked once per request inside the same transaction as the work */
  r.use('*', async (c, next) => {
    userId(c);
    if (c.req.path.endsWith('/partner/shops')) return next();
    c.set('shopId', parse(uuid, c.req.header('x-shop-id') || ''));
    return next();
  });
  const asShop = (c, fn) => withCtx(sql, { userId: c.get('userId'), shopId: c.get('shopId') }, async (tx) => {
    const [{ ok }] = await tx`select app.is_member() as ok`;
    if (!ok) fail(403, 'not_a_member');
    await settingsOf(tx);   // a minute's cache: the plain functions below read it (lib/contact.js, settingNow)
    return fn(tx);
  });

  pmsRoutes(r, { asShop, audit, pms, siteUrl, onQueued });   // จัดการร้าน › เชื่อมต่อ PMS, and settling an overbooking
  businessRoutes(r, { asShop, audit, storage });   // ธุรกิจและบัญชีรับเงิน (0053), the owner only
  shopExtensionRoutes(r, { asShop, audit, onQueued });   // ตอบคำขอเช่าต่อ (0099), the whole team
  shopTaxInvoiceRoutes(r, { asShop, audit, storage, onQueued });   // ใบกำกับภาษี (0082), the owner and managers

  r.get('/shops', (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => c.json({ shops: await tx`select * from app.my_shops()` })));

  /* ---------- overview: money of the last 30 days, today's pick-ups and returns, bikes out today, overbookings ---------- */
  r.get('/overview', (c) => asShop(c, async (tx) => {
    const sid = c.get('shopId');
    /* the rows of รับรถวันนี้ คืนรถวันนี้ การจองที่กำลังจะถึง, as the page draws them (SYSTEM-CHECK ข้อ 1): Thai days */
    const EXT = tx`((select coalesce(sum(e.days), 0) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')
             + (select coalesce(sum(x.rental_days), 0) from booking.bookings x where x.rental_id = b.id and x.status in ('confirmed', 'picked_up', 'returned')))::int as extended_days`;   // beside the days it was booked for (0099)
    const ROW = tx`b.ref_no, b.pick_at, b.return_at, b.bike_count, b.rental_days, ${EXT}, b.total_amount, b.delivery_address,
             to_char((b.pick_at at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD') as from_day, to_char((b.return_at at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD') as to_day,
             coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest,
             (select m.code from booking.booking_items i join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = b.id order by i.id limit 1) as model`;
    const TODAY = tx`(now() at time zone 'Asia/Bangkok')::date`;
    const [[money], pickups, returns, [fleet], overbooked, soon, daily, [tax], asks] = await Promise.all([
      /* a no-show paid nothing at the shop and owes no commission (commission-report.js counts returned bookings):
         left out of the 30-day money as the 14-day chart leaves it out (QA L2) */
      tx`select count(*) filter (where rental_id is null and created_at > now() - interval '30 days')::int as bookings_30d,
                coalesce(sum(total_amount) filter (where status not in ('cancelled','awaiting_payment','no_show') and pick_at > now() - interval '30 days' and pick_at <= now()), 0) as revenue_30d,
                coalesce(sum(commission_amount) filter (where status not in ('cancelled','awaiting_payment','no_show') and pick_at > now() - interval '30 days' and pick_at <= now()), 0) as commission_30d,
                (select coalesce(sum(e.total_amount), 0) from booking.extensions e where e.shop_id = ${sid} and e.status = 'accepted' and e.ended_at > now() - interval '30 days')::bigint as extended_30d,   /* paid at the shop beside the revenue, no commission on it (0099) */
                coalesce(sum(total_amount - commission_amount) filter (where status not in ('cancelled','awaiting_payment') and pick_at > now()), 0) as upcoming_payout
         from booking.bookings where shop_id = ${sid} and not unconfirmed and not (rental_id is not null and status = 'returned' and returned_at is null)`,   /* nor days that never began (0100) */   /* never one whose booking fee was not paid (0088) */
      tx`select ${ROW} from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
         where b.shop_id = ${sid} and b.rental_id is null and b.status = 'confirmed' and (b.pick_at at time zone 'Asia/Bangkok')::date = ${TODAY} order by b.pick_at`,
      tx`select ${ROW}, b.return_at <= now() as late, (select array_agg(distinct i.fleet_line_id) from booking.booking_items i where i.booking_id = b.id) as line_ids
         from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
         where b.shop_id = ${sid} and b.rental_id is null and b.status = 'picked_up' and (b.return_at at time zone 'Asia/Bangkok')::date <= ${TODAY} order by b.return_at`,
      tx`select coalesce(sum(units_total), 0)::int as units, coalesce(sum(units_total - shop.units_free(i)), 0)::int as out
         from shop.inventory_days i where shop_id = ${sid} and day = ${TODAY}`,
      tx`select b.ref_no, b.pick_at, b.return_at, b.bike_count, b.overbooked_at, b.overbooking_deadline, b.overbooking_escalated_at, b.overbooking_short, b.cannot_supply_at, b.cannot_supply_reason,
                (select tb.day::text from tour.bookings tb join tour.packages p on p.id = b.package_id and p.trip_id = tb.trip_id
                  where tb.bike_booking_id = b.id and tb.status = 'confirmed' limit 1) as package_trip_day,   -- cancelling cancels the package's trip too (0027)
                g.first_name, g.last_name, g.rider_first_name, g.rider_last_name, g.phone
         from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
         where b.shop_id = ${sid} and b.pms_status = 'conflict' and b.status = 'confirmed' order by b.overbooking_deadline`,
      tx`select ${ROW} from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
         where b.shop_id = ${sid} and b.rental_id is null and b.status = 'confirmed' and (b.pick_at at time zone 'Asia/Bangkok')::date > ${TODAY} order by b.pick_at limit 5`,
      /* the money of each of the last 14 days by pick-up day, as revenue_30d counts it (กราฟรายได้ 14 วันล่าสุด) */
      tx`select to_char(d, 'YYYY-MM-DD') as day, coalesce(sum(b.total_amount), 0)::bigint as total
         from generate_series(${TODAY} - 13, ${TODAY}, interval '1 day') d
         left join booking.bookings b on b.shop_id = ${sid} and not b.unconfirmed and b.status not in ('cancelled', 'awaiting_payment', 'no_show') and not (b.rental_id is not null and b.status = 'returned' and b.returned_at is null)
              and (b.pick_at at time zone 'Asia/Bangkok')::date = d::date
         group by d order by d`,
      /* tax invoices the shop can issue now (0082), as taxState says: asked for, and paid. None for its staff (RLS) */
      tx`select count(*)::int as todo from booking.tax_invoices t join booking.bookings b on b.id = coalesce(t.booking_id, t.later_booking_id)   -- the second: for an extension (0099)
         where t.shop_id = ${sid} and t.archived_at is null and t.status = 'requested' and not b.unconfirmed and b.status not in ('awaiting_payment', 'cancelled')
           and case when b.rental_id is not null then b.status = 'picked_up' or b.returned_at is not null else b.payment_mode = 'pay_now' or b.picked_up_at is not null end and booking.tax_invoice_can(b.id) <> 'no'`,
      /* travellers riding now who wait for an answer to more days (0099), the first to run out first: it ends by itself at the return time as it is (from_at) */
      tx`select b.ref_no, coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest, e.days, e.return_at, e.from_at as answer_by
         from booking.extensions e join booking.bookings b on b.id = e.booking_id left join booking.booking_guests g on g.booking_id = b.id
         where b.shop_id = ${sid} and e.status = 'waiting' order by e.from_at, e.id`,
    ]);
    /* a bike that is late holds today and tomorrow (0161): whose paid booking it is in the way of, as for a rental at the counter (lib/walk-ins.js) */
    const clashes = new Map();
    for (const id of new Set(returns.filter((b) => b.late).flatMap((b) => b.lineIds))) clashes.set(id, await clashOf(tx, sid, id));
    const due = returns.map(({ lineIds, ...b }) => ({ ...b, clash: b.late ? lineIds.map((id) => clashes.get(id)).find(Boolean) ?? null : null }));
    return c.json({ ...money, pickupsToday: pickups, returnsDue: due, fleetToday: fleet, overbookings: overbooked, soon, daily, taxTodo: tax.todo, extensionsWaiting: asks });
  }));

  // Codex: read-only monthly commission summary, scoped to the selected shop.
  /* what the shop pays the platform: the owner's and managers' business, like the invoices (QA L8) */
  r.get('/commission-report', (c) => asShop(c, async (tx) => {
    await manager(tx);
    return c.json(await commissionReport(tx, reportQuery(c.req.query()), c.get('shopId')));
  }));

  // Codex: invoice documents are visible to owners and managers of the issuing shop.
  r.get('/weekly-booking-transfers', (c) => asShop(c, async (tx) => {
    await manager(tx);
    return c.json(await weeklyBookingTransfers(tx, c.req.query()));
  }));
  /* how to pay by bank transfer, from the settings: null until the bank, the name and the number are all there */
  const transferTo = async (tx) => {
    const st = await settingsOf(tx), [bank, name, no] = ['bank_name', 'account_name', 'account_no'].map((k) => st[`billing.${k}`]);
    return bank && name && no ? { bank, name, no } : null;
  };
  r.get('/invoices', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const offset = parse(z.coerce.number().int().min(0).max(1000000).default(0), c.req.query('offset'));
    const invoices = await tx`
      select i.id, i.number, i.period_month::text, i.issued_on::text, i.due_on::text, i.subtotal, i.vat, i.due_on < current_date as past_due,
        (i.due_on - current_date)::int as days_to_due, d.commission, d.advertising, d.plus_fee, d.booking_count,
        i.subtotal + i.vat - coalesce((select sum(r.amount) from pay.shop_invoice_receipts r where r.invoice_id = i.id), 0)::bigint as balance
      from pay.shop_invoices i join pay.shop_charge_drafts d on d.id = i.draft_id where i.shop_id = ${c.get('shopId')}
      order by issued_on desc, id desc limit 51 offset ${offset}`;
    return c.json({ invoices: invoices.slice(0, 50), hasMore: invoices.length > 50, checkoutEnabled: invoiceCheckoutOpen(env) && !!stripeClientConfig(env), transfer: await transferTo(tx) });
  }));
  r.get('/invoices/:id/pdf', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const id = parse(uuid, c.req.param('id'));
    const [invoice] = await tx`select number, pdf from pay.shop_invoices where id = ${id} and shop_id = ${c.get('shopId')}`;
    if (!invoice) fail(404, 'not_found');
    return c.body(new Uint8Array(invoice.pdf), 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${invoice.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    });
  }));

  // Codex: list receipt metadata and download the stored PDF through the invoice's shop scope.
  r.get('/invoices/:id/receipts', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const id = parse(uuid, c.req.param('id'));
    const offset = parse(z.coerce.number().int().min(0).max(1000000).default(0), c.req.query('offset'));
    const [invoice] = await tx`select id from pay.shop_invoices where id = ${id} and shop_id = ${c.get('shopId')}`;
    if (!invoice) fail(404, 'not_found');
    const receipts = await tx`
      select id, number, amount, paid_on::text from pay.shop_invoice_receipts
      where invoice_id = ${id} order by id desc limit 51 offset ${offset}`;
    return c.json({ receipts: receipts.slice(0, 50), hasMore: receipts.length > 50 });
  }));
  r.get('/invoices/:id/receipts/:receiptId/pdf', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const id = parse(uuid, c.req.param('id'));
    const receiptId = parse(uuid, c.req.param('receiptId'));
    const [receipt] = await tx`
      select r.number, r.pdf from pay.shop_invoice_receipts r join pay.shop_invoices i on i.id = r.invoice_id
      where r.id = ${receiptId} and i.id = ${id} and i.shop_id = ${c.get('shopId')}`;
    if (!receipt) fail(404, 'not_found');
    return c.body(new Uint8Array(receipt.pdf), 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${receipt.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    });
  }));

  /* ---------- bookings ---------- */
  /* bikes held while their booking fee is paid, and those whose time ran out in the last 7 days (0088). A shop reads no such booking
     (RLS): it gets the models, the days and times, and the name the traveller uses in the chat, and nothing to act on */
  const holdsOf = async (tx, refNo = null, { ends = false } = {}) => {
    const rows = await tx`select * from booking.shop_holds_of(${refNo})`, names = rows.length ? await namesFor(tx, (await tx`select app.shop_id() as id`)[0].id, rows.map((h) => h.customerId)) : null;
    return rows.map(({ continuesRef, expiresAt, customerId, ...h }) => ({ ...h, ...(continuesRef && { continuesRef }), ...(ends && expiresAt && { expiresAt }), customer: names.get(customerId) ?? null }));
  };
  const ListQ = z.object({ status: z.enum(['confirmed', 'picked_up', 'returned', 'cancelled', 'no_show']).optional(), from: day.optional(), to: day.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
  /* ร้านแนะนำพลัส of a booking (0103): what the monthly invoice will have for it once the bikes are back; null with none, or when it never happened */
  const plusOf = async (tx, b) => (['cancelled', 'no_show'].includes(b.status) || b.unused || (b.rentalId && b.status === 'returned' && !b.returnedAt) ? null : (await tx`select rate::float8, amount from booking.my_plus(${b.id})`)[0] ?? null);
  r.get('/holds', (c) => asShop(c, async (tx) => c.json({ holds: await holdsOf(tx, null, { ends: true }) })));   // with when each ends; the calendar asks again by itself: a hold lasts minutes
  r.get('/bookings', (c) => asShop(c, async (tx) => {
    const q = parse(ListQ, c.req.query());
    if (c.req.query('detail') === '1') {   // in full, the way the web app's partner pages use them
      const ids = await tx`select b.id from booking.bookings b where b.shop_id = ${c.get('shopId')} and b.rental_id is null and not b.unconfirmed and b.status <> 'awaiting_payment'
        ${q.status ? tx`and b.status = ${q.status}` : tx``} ${q.from ? tx`and b.return_at >= ${q.from}::date` : tx``} ${q.to ? tx`and b.pick_at < (${q.to}::date + 1)` : tx``}
        order by (b.status in ('confirmed', 'picked_up')) desc,
                 case when b.status in ('confirmed', 'picked_up') then b.pick_at end,
                 abs(extract(epoch from b.pick_at - now())), b.id
        limit ${q.limit} offset ${q.offset}`;
      /* (SYSTEM-CHECK ข้อ 1) the bookings still going on come first, soonest first, then the others nearest to today:
         a shop booked months ahead still gets today's and this week's in the first page, not the farthest ones */
      /* how many each tab of การจอง holds, over every booking of the shop (the page loads them 200 at a time) · Thai days */
      const [counts] = await tx`with b as (select status, (pick_at at time zone 'Asia/Bangkok')::date as d_from, (return_at at time zone 'Asia/Bangkok')::date as d_to,
                                                (now() at time zone 'Asia/Bangkok')::date as t
                                         from booking.bookings where shop_id = ${c.get('shopId')} and rental_id is null and not unconfirmed and status <> 'awaiting_payment')
        select count(*) filter (where status = 'confirmed')::int as upcoming,
               count(*) filter (where (status = 'confirmed' and d_from <= t) or (status = 'picked_up' and d_to <= t))::int as today,
               count(*) filter (where status = 'picked_up')::int as riding,
               count(*) filter (where status in ('returned', 'no_show'))::int as past,
               count(*) filter (where status = 'cancelled')::int as cancelled,
               count(*)::int as all
        from b`;
      return c.json({ bookings: await Promise.all((await Promise.all(ids.map((x) => bookingDetail(tx, tx`b.id = ${x.id}`))))
        .map(async (b) => ({ ...forShop(b), plus: await plusOf(tx, b) }))), counts, holds: await holdsOf(tx) });
    }
    return c.json({ bookings: await tx`
      select b.ref_no, b.status, b.pick_at, b.return_at, b.rental_days, b.bike_count, b.total_amount, b.pay_at_shop_amount, b.commission_amount,
             (select coalesce(sum(e.days), 0) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')::int as extended_days,
             (select coalesce(sum(e.total_amount), 0) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')::bigint as extended_amount,   -- 0099: beside the booking's own
             b.pms_status, b.created_at, coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest, g.country_code,
             (select string_agg(i.quantity || ' × ' || m.name, ', ' order by i.id) from booking.booking_items i
               join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = b.id) as bikes
      from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id
      where b.shop_id = ${c.get('shopId')} and b.rental_id is null and not b.unconfirmed and b.status <> 'awaiting_payment'
        ${q.status ? tx`and b.status = ${q.status}` : tx``}
        ${q.from ? tx`and b.return_at >= ${q.from}::date` : tx``}
        ${q.to ? tx`and b.pick_at < (${q.to}::date + 1)` : tx``}
      order by b.pick_at desc limit ${q.limit} offset ${q.offset}`, holds: await holdsOf(tx) });
  }));

  r.get('/bookings/:ref', (c) => asShop(c, async (tx) => {
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.shop_id = ${c.get('shopId')} and not b.unconfirmed and b.status <> 'awaiting_payment'`);
    if (b) return c.json({ booking: { ...forShop(b), plus: await plusOf(tx, b), parts: await Promise.all(b.parts.map(async (x) => ({ ...x, plus: await plusOf(tx, x) }))) } });
    const [held] = await holdsOf(tx, c.req.param('ref'));
    return held ? c.json({ booking: { ...held, limited: true } }) : fail(404, 'unknown_booking');
  }));

  /* the bike handed over, brought back, or the traveller never came (their bikes go back on sale) */
  const STEPS = {
    pickup: { from: 'confirmed', to: 'picked_up', set: (tx) => tx`picked_up_at = now()`, kind: 'picked_up' },
    return: { from: 'picked_up', to: 'returned', set: (tx) => tx`returned_at = now()`, kind: 'returned' },
    'no-show': { from: 'confirmed', to: 'no_show', set: (tx) => tx`no_show_at = now()`, kind: 'no_show' },
  };
  /* the PIN the traveller tells the shop at hand-over: only its keyed hash is kept, so it is checked here (server/lib/pin.js).
     Hand-over takes { pin } (checked, and recorded as checked) or nothing (the shop checked ID instead).
     5 wrong PINs in a row lock that booking's PIN for 15 minutes: counted in a transaction of its own, so it sticks */
  const PinIn = z.object({ pin: z.string().regex(/^\d{4,8}$/).optional() });
  const checkPin = async (c, pin) => {
    const v = await asShop(c, (tx) => tryPin(tx, 'booking.bookings', tx`ref_no = ${parse(ref, c.req.param('ref'))} and shop_id = ${c.get('shopId')}`, pin));
    if (!v) fail(404, 'unknown_booking');
    return v;
  };
  r.post('/bookings/:ref/check-pin', async (c) => {
    const { pin } = parse(PinIn.required(), await body(c));
    const v = await checkPin(c, pin);
    if (v.locked && !v.ok && v.triesLeft === 0) fail(429, 'pin_locked', { retryAt: v.retryAt });
    return c.json({ ok: v.ok, ...(v.ok ? {} : { triesLeft: v.triesLeft }) });
  });

  /* pickup and return may carry the hand-over record (0054, lib/handover.js): { handover: PickupIn | ReturnIn }.
     The web app always sends it; without it (an older client, a shop's own system) the step is saved as before. */
  const StepIn = PinIn.extend({ handover: z.unknown().optional() });
  r.post('/bookings/:ref/:step{pickup|return|no-show}', async (c) => {
    const { pin, handover: raw } = parse(StepIn, await c.req.json().catch(() => ({})));
    const step = STEPS[c.req.param('step')];
    const record = raw == null || step.to === 'no_show' ? null : parse(step.to === 'picked_up' ? PickupIn : ReturnIn, raw);
    if (pin && step.to === 'picked_up') { const v = await checkPin(c, pin); if (!v.ok) pinError(v, fail); }
    return asShop(c, async (tx) => {
    const [b] = await tx`select id, shop_id, status, pick_at, bike_count, deposit_amount, rental_id from booking.bookings
      where ${step.to === 'returned' ? tx`id = ${FIRST(tx, tx`x.ref_no = ${parse(ref, c.req.param('ref'))}`)}` : tx`ref_no = ${parse(ref, c.req.param('ref'))}`} and shop_id = ${c.get('shopId')} for update`;   // a return is the whole rental's, whichever of its numbers is open
    if (!b) fail(404, 'unknown_booking');
    notAPart(b);
    if (b.status !== step.from) fail(409, 'wrong_status', { status: b.status });
    const was = await bookingDetail(tx, tx`b.id = ${b.id}`);   // read after the lock: its readAt is the time this is judged by
    if (step.to === 'no_show') await checkNoShow(tx, was);
    if (step.to === 'picked_up' && was.overbooking?.cannotSupply) fail(409, 'shop_cannot_supply');   // the traveller may have chosen another shop by now: taken back first
    /* a hand-over from the day before at the earliest, not weeks ahead (QA M10) */
    if (step.to === 'picked_up' && new Date(b.pickAt).getTime() - Date.now() > 24 * 36e5) fail(409, 'too_early_for_pickup', { pickAt: b.pickAt });
    /* bikes handed over on record come back on record: a return without it would leave them "out" for good (QA H7) */
    if (step.to === 'returned' && !record) {
      const [out] = await tx`select 1 from booking.booking_handovers where booking_id = ${b.id} and archived_at is null limit 1`;
      if (out) fail(422, 'return_record_needed');
    }
    await tx`update booking.bookings set status = ${step.to}, ${step.set(tx)} where id = ${b.id}`;
    const handover = record ? await (step.to === 'picked_up' ? recordPickup : recordReturn)(tx, b, record) : null;
    const after = { status: step.to, ...(step.to === 'picked_up' ? { pinChecked: !!pin } : {}), ...(handover ? { handover: handoverLog(handover, step.to) } : {}) };
    await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
             values (${c.get('shopId')}, ${b.id}, ${step.kind}, 'shop', ${tx.json({ status: b.status })}, ${tx.json(after)})`;
    await audit(tx, c, `booking.${step.kind}`, 'booking.bookings', b.id, { status: b.status }, after);
    if (step.to === 'no_show') await tx`select booking.release_inventory(${b.id})`;
    const done = await bookingDetail(tx, tx`b.id = ${b.id}`);
    await notifyStep(tx, done);
    /* part of the deposit kept: the traveller's bell says how much and for what (the return email lists it too, FIX-07) */
    if (step.to === 'returned' && handover && Number(handover.depositAmount) > Number(handover.depositReturned)) {
      const en = await guestReadsEn(tx, b.id), kept = (Number(handover.depositAmount) - Number(handover.depositReturned)) / 100;
      const why = [[handover.fuelCharge, en ? 'Fuel' : 'ค่าน้ำมัน'], [handover.lateCharge, en ? 'Late return' : 'ค่าคืนรถช้า'], [handover.damageCharge, en ? 'Damage' : 'ค่าเสียหาย']].filter(([n]) => Number(n) > 0).map(([n, t]) => `${t} ${exactBaht(Number(n) / 100)}`).join(' · ');
      await tx`select core.notify_customer(${b.id}, null, 'booking', ${`${en ? 'The shop kept from your deposit:' : 'ร้านหักมัดจำ'} ${exactBaht(kept)}`}, ${why || (en ? 'See the details in your booking' : 'ดูรายละเอียดในหน้าการจอง')})`;
    }
    if (step.to === 'no_show') await queueBookingMail(tx, 'no_show', b.id, { bell: false });
    if (handover) await queueBookingMail(tx, step.to === 'picked_up' ? 'handover' : 'return_summary', b.id, { bell: false, handover });   // the traveller's own copy
    return c.json({ booking: forShop(done), handover });   // a no-show takes the contact with it at once
    });
  });

  /* ---------- fleet: units, base price, on sale ----------
     while PMS links are closed (lib/switches.js) a line that came from one is the shop's own to run, as every other */
  r.get('/fleet', (c) => asShop(c, async (tx) => c.json({ vatDeclared: (await tx`select shop.vat_declared(${c.get('shopId')}) as yes`)[0].yes, lines: await tx`
    select f.id, m.code as model, m.name as model_name, t.code as type, m.engine_cc, f.units, f.base_price_per_day, f.is_on_sale, case when ${pmsOpen()} then f.source else 'manual' end as source, f.row_version,
           (${pmsOpen()} and f.source = 'pms' and exists (select 1 from pms.connections c where c.shop_id = f.shop_id and c.archived_at is null and c.price_source = 'pms')) as price_from_pms
    from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id join catalog.bike_types t on t.id = m.bike_type_id
    where f.shop_id = ${c.get('shopId')} and f.archived_at is null order by f.base_price_per_day` })));

  const FleetIn = z.object({ units: z.number().int().min(0).max(999).optional(), basePricePerDay: z.number().int().min(MIN_DAY_PRICE).max(10_000_000).optional(),
    isOnSale: z.boolean().optional(), rowVersion: z.number().int().optional() });
  r.patch('/fleet/:model', async (c) => {
    const input = parse(FleetIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);   // prices and bike counts: owner or manager (staff see them)
      const [line] = await tx`select f.id, f.units, f.base_price_per_day, f.is_on_sale, f.row_version, f.source from shop.fleet_lines f
                              join catalog.bike_models m on m.id = f.bike_model_id
                              where f.shop_id = ${c.get('shopId')} and m.code = ${c.req.param('model')} and f.archived_at is null`;
      if (!line) fail(404, 'unknown_model');
      if (input.rowVersion != null && input.rowVersion !== line.rowVersion) fail(409, 'changed_by_someone_else', { rowVersion: line.rowVersion });
      if (pmsOpen() && line.source === 'pms' && input.units != null && input.units !== line.units) fail(409, 'units_from_pms');   // the PMS's bikes are the count
      if (input.units != null && input.units !== line.units) {
        /* the days are held first, as a booking holds them: one made at this moment is counted. Rented at the counter and not back yet count too (0160) */
        await tx`select 1 from shop.inventory_days where fleet_line_id = ${line.id} and day >= current_date order by day for update`;
        const [{ sold }] = await tx`select coalesce(max(units_sold + units_walkin + shop.late_units(fleet_line_id, day)), 0)::int as sold from shop.inventory_days where fleet_line_id = ${line.id} and day >= current_date`;
        if (input.units < sold) fail(409, 'units_below_sold', { sold });
        await tx`update shop.inventory_days set units_total = ${input.units} where fleet_line_id = ${line.id} and day >= current_date`;
      }
      const next = { units: input.units ?? line.units, basePricePerDay: input.basePricePerDay ?? line.basePricePerDay, isOnSale: input.isOnSale ?? line.isOnSale };
      if (next.isOnSale && next.basePricePerDay < MIN_DAY_PRICE) fail(422, 'price_too_low', { min: MIN_DAY_PRICE });   // a PMS line with no price yet
      /* only what was asked for: a count and the switch saved at the same moment do not undo each other */
      const [after] = await tx`update shop.fleet_lines set units = coalesce(${input.units ?? null}::int, units), base_price_per_day = coalesce(${input.basePricePerDay ?? null}::bigint, base_price_per_day), is_on_sale = coalesce(${input.isOnSale ?? null}::boolean, is_on_sale)
                               where id = ${line.id} returning units, base_price_per_day, is_on_sale, row_version`;
      if (pmsOpen() && line.source === 'pms' && next.basePricePerDay !== line.basePricePerDay) {   // a price set here goes to the PMS too, when the shop chose that (server/pms/engine.js pushRate)
        await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('pms.rate', 'shop.fleet_lines', ${line.id}, ${tx.json({ shopId: c.get('shopId'), fleetLineId: line.id })})`;
      }
      await audit(tx, c, 'fleet.update', 'shop.fleet_lines', line.id,
        { units: line.units, basePricePerDay: line.basePricePerDay, isOnSale: line.isOnSale }, next);
      return c.json({ line: after });
    });
  });

  /* ---------- long-stay discounts: rent N days or more, the price per day drops X% (shop.long_stay_discounts) ----------
     The shop keeps up to 3 tiers; a longer tier must take off more. Saving sends the whole list: tiers left out are archived
     (the app role may not delete), a tier brought back is un-archived. Bookings already made keep their price. */
  const dealsOf = (tx, shopId) => tx`select min_days, discount_pct::float8 as discount_pct, label_th, row_version from shop.long_stay_discounts
                                     where shop_id = ${shopId} and archived_at is null order by min_days`;
  r.get('/long-stay', (c) => asShop(c, async (tx) => c.json({ discounts: await dealsOf(tx, c.get('shopId')) })));

  const dealLabel = (n) => (n >= 28 ? 'ดีลรายเดือน' : n >= 7 ? 'ดีลรายสัปดาห์' : 'ดีลเช่าหลายวัน');
  const LongStayIn = z.object({ discounts: z.array(z.object({ minDays: z.number().int().min(2).max(90), discountPct: z.number().int().min(1).max(50) })).max(3) });
  r.put('/long-stay', async (c) => {
    const input = parse(LongStayIn, await body(c));
    const tiers = [...input.discounts].sort((a, b) => a.minDays - b.minDays);
    if (new Set(tiers.map((d) => d.minDays)).size !== tiers.length) fail(422, 'same_days_twice');
    if (tiers.some((d, i) => i && d.discountPct <= tiers[i - 1].discountPct)) fail(422, 'longer_must_save_more');
    return asShop(c, async (tx) => {
      await manager(tx);   // prices: owner or manager
      const shopId = c.get('shopId');
      const before = await dealsOf(tx, shopId);
      const keep = tiers.map((d) => d.minDays);
      await tx`update shop.long_stay_discounts set archived_at = now() where shop_id = ${shopId} and archived_at is null and not (min_days = any(${keep}::smallint[]))`;
      for (const d of tiers) {
        await tx`insert into shop.long_stay_discounts (shop_id, min_days, discount_pct, label_th) values (${shopId}, ${d.minDays}, ${d.discountPct}, ${dealLabel(d.minDays)})
                 on conflict (shop_id, min_days) do update set discount_pct = excluded.discount_pct, label_th = excluded.label_th, archived_at = null`;
      }
      const after = await dealsOf(tx, shopId);
      await audit(tx, c, 'long_stay.update', 'shop.shops', shopId,
        { discounts: before.map(({ minDays, discountPct }) => ({ minDays, discountPct })) }, { discounts: tiers });
      return c.json({ discounts: after });
    });
  });

  /* ---------- calendar: bikes and price per day ---------- */
  const RangeQ = z.object({ from: day, to: day });
  r.get('/inventory', (c) => asShop(c, async (tx) => {
    const q = parse(RangeQ, c.req.query());
    if (diffDays(q.from, q.to) < 0 || diffDays(q.from, q.to) > 92) fail(422, 'bad_range');
    return c.json({ days: await tx`
      select m.code as model, i.day::text as day, i.units_total, i.units_sold, i.units_blocked, i.units_walkin, shop.units_free(i) as units_free, i.price_per_day, i.stop_sell, i.min_rental_days
      from shop.inventory_days i join shop.fleet_lines f on f.id = i.fleet_line_id join catalog.bike_models m on m.id = f.bike_model_id
      where i.shop_id = ${c.get('shopId')} and i.day between ${q.from}::date and ${q.to}::date and i.archived_at is null
      order by m.code, i.day` });
  }));

  const InventoryIn = RangeQ.extend({ model: z.string().max(30), pricePerDay: z.number().int().min(MIN_DAY_PRICE).max(10_000_000).nullable().optional(),
    stopSell: z.boolean().optional(), minRentalDays: z.number().int().min(1).max(60).nullable().optional() });
  r.put('/inventory', async (c) => {
    const input = parse(InventoryIn, await body(c));
    if (diffDays(input.from, input.to) < 0 || diffDays(input.from, input.to) > 366) fail(422, 'bad_range');
    if (input.to < todayTh()) fail(422, 'past_date');   // days gone by stay as they were sold (QA L10)
    if (input.from < todayTh()) input.from = todayTh();
    const changes = {};
    if (input.pricePerDay !== undefined) changes.price_per_day = input.pricePerDay;
    if (input.stopSell !== undefined) changes.stop_sell = input.stopSell;
    if (input.minRentalDays !== undefined) changes.min_rental_days = input.minRentalDays;
    if (!Object.keys(changes).length) fail(422, 'nothing_to_change');
    return asShop(c, async (tx) => {
      await manager(tx);   // the calendar's prices, stop-sell and minimum days: owner or manager
      const [line] = await tx`select f.id, f.units from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
                              where f.shop_id = ${c.get('shopId')} and m.code = ${input.model} and f.archived_at is null`;
      if (!line) fail(404, 'unknown_model');
      /* days of the range that have no row yet get one first, so a price can be set far ahead */
      await tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
               select ${c.get('shopId')}, ${line.id}, d::date, ${line.units}
               from generate_series(${input.from}::date, ${input.to}::date, interval '1 day') d
               on conflict (fleet_line_id, day) do nothing`;
      const set = Object.entries(changes).map(([k, v]) => tx`${tx(k)} = ${v}`).reduce((a, b) => tx`${a}, ${b}`);
      const rows = await tx`update shop.inventory_days set ${set} where fleet_line_id = ${line.id} and day between ${input.from}::date and ${input.to}::date returning day`;
      await audit(tx, c, 'inventory.update', 'shop.inventory_days', line.id, null, { model: input.model, from: input.from, to: input.to, ...changes });
      return c.json({ updated: rows.length });
    });
  });

  /* ---------- a new shop (approved, not open yet): its details, place and bikes, then "send to the team" (0014) ---------- */
  const manager = async (tx) => {
    const [{ role }] = await tx`select app.shop_role() as role`;
    if (!['owner', 'manager'].includes(role)) fail(403, 'owner_only');
  };
  mountInvoiceCheckout(r, { asShop, manager, siteUrl, partnerUrl, env, stripeFetch });
  hoursRoutes(r, { asShop, audit, manager });   // เวลาเปิดปิดรายวัน วันหยุด ส่วนเสริม (0056)
  ratesRoutes(r, { asShop, audit, manager });   // ราคาตามวัน: ทุกรุ่น × หลายวัน (S6)
  servicesRoutes(r, { asShop, audit, manager });   // บริการของร้าน (S9) and each person's notifications (S10), 0060
  rulesRoutes(r, { asShop, audit, manager, env });   // กฎและแพ็กเกจของร้าน, คำตอบสำเร็จรูป (เฟส 4, 0064)
  bikesRoutes(r, { asShop, audit, storage, manager });   // รถแต่ละคัน and the hand-over photos (0054)
  walkInRoutes(r, { asShop, audit, storage });   // เช่าหน้าร้าน (0160), the whole team
  const pendingShop = async (tx, c) => {
    const st = await setupOf(tx, c.get('shopId'));
    if (!st) fail(404, 'unknown_shop');
    if (st.shop.status !== 'pending') fail(409, 'shop_open');   // an open shop's details are changed with the team, for now
    return st;
  };
  r.get('/setup', (c) => asShop(c, async (tx) => {
    const st = await setupOf(tx, c.get('shopId'));
    if (!st) fail(404, 'unknown_shop');
    const lines = await tx`select m.code as model, m.name as model_name, f.units, f.base_price_per_day from shop.fleet_lines f
                           join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${c.get('shopId')} and f.archived_at is null order by m.name`;
    return c.json({ ...st, lines });
  }));

  const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
  const ProfileIn = z.object({
    nameTh: plainName(2, 150), nameEn: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 '&.,()-]{1,149}$/, 'latin'),
    areaName: plainName(2, 100), address: plainName(5, 500),
    lat: z.number().min(5).max(21), lng: z.number().min(97).max(106),   // Thailand
    phone, email: z.string().trim().email().max(254).optional().or(z.literal('')),
    openTime: time, closeTime: time, depositPerBike: z.number().int().min(0).max(5_000_000),
    descriptionTh: z.string().trim().max(2000).optional(), descriptionEn: z.string().trim().max(2000).optional(),
    establishedYear: z.number().int().min(1950).max(2100).nullable().optional(),
  });
  r.put('/profile', async (c) => {
    const v = parse(ProfileIn, await body(c));
    if (v.closeTime <= v.openTime) fail(422, 'close_before_open');
    return asShop(c, async (tx) => {
      await manager(tx);
      const { shop: before } = await pendingShop(tx, c);
      const slug = before.nameEn === v.nameEn ? before.slug : await freeSlug(tx, v.nameEn, { except: before.id });   // its address follows the English name until it opens
      await tx`update shop.shops set slug = ${slug}, name_th = ${v.nameTh}, name_en = ${v.nameEn}, area_name = ${v.areaName}, address = ${v.address},
               location = ${`POINT(${v.lng} ${v.lat})`}::geography, phone = ${v.phone}, email = ${v.email || null},
               open_time = ${v.openTime}, close_time = ${v.closeTime}, deposit_per_bike = ${v.depositPerBike},
               description_th = ${v.descriptionTh || null}, description_en = ${v.descriptionEn || null}, established_year = ${v.establishedYear ?? null}
               where id = ${before.id}`;
      await audit(tx, c, 'shop.profile', 'shop.shops', before.id, { slug: before.slug, nameTh: before.nameTh, nameEn: before.nameEn }, { slug, nameTh: v.nameTh, nameEn: v.nameEn });
      return c.json(await setupOf(tx, before.id));
    });
  });

  /* add a model to the shop (or bring one back): a year of days in the calendar, so travellers can book it */
  r.post('/fleet', async (c) => {
    const input = parse(z.object({ model: z.string().max(30), units: z.number().int().min(1).max(999), basePricePerDay: z.number().int().min(MIN_DAY_PRICE).max(10_000_000) }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const [m] = await tx`select id from catalog.bike_models where code = ${input.model} and archived_at is null`;
      if (!m) fail(404, 'unknown_model');
      const [line] = await tx`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day)
        values (${c.get('shopId')}, ${m.id}, ${input.units}, ${input.basePricePerDay})
        on conflict (shop_id, bike_model_id) do update set units = excluded.units, base_price_per_day = excluded.base_price_per_day, is_on_sale = true, archived_at = null
          where shop.fleet_lines.archived_at is not null
        returning id`;
      if (!line) fail(409, 'model_exists');   // already on sale: change it on "รุ่นรถและราคา"
      await tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
               select ${c.get('shopId')}, ${line.id}, d::date, ${input.units}
               from generate_series(current_date, current_date + ${CALENDAR_DAYS}::int, interval '1 day') d   -- then lib/calendar.js keeps it that long (FIX-02)
               on conflict (fleet_line_id, day) do update set units_total = excluded.units_total, archived_at = null`;
      await audit(tx, c, 'fleet.add', 'shop.fleet_lines', line.id, null, input);
      return c.json({ line: { id: line.id, ...input } }, 201);
    });
  });
  /* take a model off a shop that is not open yet (an open shop stops selling it instead: there may be bookings) */
  r.delete('/fleet/:model', (c) => asShop(c, async (tx) => {
    await manager(tx);
    await pendingShop(tx, c);
    needFresh(c);   // a model and its prices gone: confirm it is you (lib/reauth.js)
    const [line] = await tx`update shop.fleet_lines f set archived_at = now() from catalog.bike_models m
                            where m.id = f.bike_model_id and f.shop_id = ${c.get('shopId')} and m.code = ${c.req.param('model')} and f.archived_at is null returning f.id`;
    if (!line) fail(404, 'unknown_model');
    await audit(tx, c, 'fleet.remove', 'shop.fleet_lines', line.id, { model: c.req.param('model') }, null);
    return c.json({ ok: true });
  }));

  /* everything is in: the team checks it and opens the shop (back office) */
  r.post('/setup/submit', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const st = await pendingShop(tx, c);
    if (!st.ready) fail(409, 'not_ready', { missing: st.steps.filter((x) => !x.done).map((x) => x.key) });
    if (st.shop.openRequestedAt) fail(409, 'already_sent');
    await tx`update shop.shops set open_requested_at = now() where id = ${st.shop.id}`;
    await audit(tx, c, 'shop.request_open', 'shop.shops', st.shop.id, null, { openRequested: true });
    return c.json(await setupOf(tx, st.shop.id));
  }));

  /* ---------- the shop's photos (0015): any shop, new or open; files are cleaned (lib/images.js) before they are kept ---------- */
  r.get('/photos', (c) => asShop(c, async (tx) => c.json({ photos: await photosOf(tx, c.get('shopId'), storage) })));

  r.post('/photos', bodyLimit({ maxSize: MAX_UPLOAD + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    await asShop(c, manager);                                   // before the work of reading the photo
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    const file = form.file;
    if (!file || typeof file === 'string') fail(422, 'no_file');
    const caption = parse(z.string().trim().max(200).optional(), typeof form.caption === 'string' ? form.caption : undefined);
    refuseContact('photo_caption', caption);   // before the photo is kept
    const img = await cleanPhoto(Buffer.from(await file.arrayBuffer())).catch((e) => fail(422, e.code || 'not_an_image'));
    const key = `uploads/shops/${c.get('shopId')}/${randomUUID()}.jpg`;
    await storage.put(key, img.bytes);
    try {
      return await asShop(c, async (tx) => {
        await manager(tx);
        const [{ id }] = await tx`select shop.add_photo(${key}, ${img.mime}, ${img.width}, ${img.height}, ${img.bytes.length}, ${img.sha256}, ${caption ?? null}) as id`;
        const [p] = (await photosOf(tx, c.get('shopId'), storage)).filter((x) => x.id === id);
        if (p.src !== storage.url(key)) await storage.remove(key);     // the same photo was here before: its first file is kept
        await audit(tx, c, 'photo.add', 'shop.shop_photos', id, null, { width: img.width, height: img.height });
        return c.json({ photo: p }, 201);
      });
    } catch (e) {
      await storage.remove(key).catch(() => {});
      throw e;
    }
  });

  r.patch('/photos/:id', async (c) => {
    const v = parse(z.object({ caption: z.string().trim().max(200) }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const [p] = await tx`update shop.shop_photos set caption = ${v.caption || null} where id = ${parse(uuid, c.req.param('id'))} and shop_id = ${c.get('shopId')} and archived_at is null returning id`;
      if (!p) fail(404, 'unknown_photo');
      return c.json({ ok: true });
    });
  });

  /* the order on the shop's page: the first is its cover in search */
  r.put('/photos/order', async (c) => {
    const v = parse(z.object({ ids: z.array(uuid).min(1).max(30) }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const have = (await photosOf(tx, c.get('shopId'), storage)).map((p) => p.id);
      if (have.length !== v.ids.length || !have.every((id) => v.ids.includes(id))) fail(422, 'photos_changed');
      for (const [i, id] of v.ids.entries()) await tx`update shop.shop_photos set sort_order = ${i} where id = ${id} and sort_order <> ${i}`;
      await audit(tx, c, 'photo.order', 'shop.shops', c.get('shopId'), null, { ids: v.ids });
      return c.json({ photos: await photosOf(tx, c.get('shopId'), storage) });
    });
  });

  r.delete('/photos/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const key = await asShop(c, async (tx) => {
      await manager(tx);
      const [p] = await tx`select id from shop.shop_photos where id = ${id} and shop_id = ${c.get('shopId')} and archived_at is null`;
      if (!p) fail(404, 'unknown_photo');
      const [{ key }] = await tx`select shop.remove_photo(${id}) as key`;
      await audit(tx, c, 'photo.remove', 'shop.shop_photos', id, null, null);
      return key;
    });
    if (key && storage) await storage.remove(key).catch(() => {});   // no other shop uses the file: it goes once the row is gone
    return c.json({ ok: true });
  });

  /* ---------- an open shop's details (0015): phone, hours, deposit, about change at once; name, area, address and
     place go to the team first (a shop must not turn into another shop under its reviews) ---------- */
  r.get('/details', (c) => asShop(c, async (tx) => {
    const st = await setupOf(tx, c.get('shopId'));
    if (!st) fail(404, 'unknown_shop');
    const [last] = await tx`select status, remark as staff_note, verified_at as handled_at from shop.change_requests
                            where shop_id = ${c.get('shopId')} and status in ('approved', 'rejected') order by verified_at desc nulls last limit 1`;
    return c.json({ shop: st.shop, change: await pendingChangeOf(tx, c.get('shopId')), lastChange: last ?? null });
  }));

  const contactField = (read, k) => z.string().max(300).nullish().transform((x, ctx) => {
    const kept = x == null ? x : read(x);
    if (x != null && kept === null) ctx.addIssue({ code: 'custom', message: `bad_${k}` });
    return x === null ? '' : kept;
  });
  const DetailsIn = ProfileIn.pick({ phone: true, email: true, openTime: true, closeTime: true, depositPerBike: true, descriptionTh: true, descriptionEn: true, establishedYear: true })
    .extend({ language: z.enum(['th', 'en']).optional(),   // the language of the emails to the shop (0023)
      ...Object.fromEntries(Object.entries(CONTACT_FIELDS).map(([k, read]) => [k, contactField(read, k)])),   // LINE and social pages (0096)
      openTime: ProfileIn.shape.openTime.optional(), closeTime: ProfileIn.shape.closeTime.optional() });   // the hours now live in PUT /partner/hours (0056)
  r.put('/details', async (c) => {
    const v = parse(DetailsIn, await body(c));
    if (v.openTime && v.closeTime && v.closeTime <= v.openTime) fail(422, 'close_before_open');
    return asShop(c, async (tx) => {
      await manager(tx);
      const [before] = await tx`select phone, email, to_char(open_time, 'HH24:MI') as open_time, to_char(close_time, 'HH24:MI') as close_time, deposit_per_bike, language, line_contact as line, facebook_url as facebook, instagram_url as instagram, tiktok_url as tiktok
                                from shop.shops where id = ${c.get('shopId')}`;
      const links = Object.fromEntries(Object.keys(CONTACT_FIELDS).map((k) => [k, v[k] === undefined ? before[k] : v[k] || null]));   // left out (an older page): as they are
      v.openTime ??= before.openTime; v.closeTime ??= before.closeTime;
      if (v.closeTime <= v.openTime) fail(422, 'close_before_open');
      await tx`update shop.shops set phone = ${v.phone}, email = ${v.email || null}, open_time = ${v.openTime}, close_time = ${v.closeTime},
               deposit_per_bike = ${v.depositPerBike}, description_th = ${v.descriptionTh || null}, description_en = ${v.descriptionEn || null},
               established_year = ${v.establishedYear ?? null}, language = coalesce(${v.language ?? null}, language),
               line_contact = ${links.line}, facebook_url = ${links.facebook}, instagram_url = ${links.instagram}, tiktok_url = ${links.tiktok} where id = ${c.get('shopId')}`;
      await audit(tx, c, 'shop.details', 'shop.shops', c.get('shopId'), before,
        { phone: v.phone, email: v.email || null, openTime: v.openTime, closeTime: v.closeTime, depositPerBike: v.depositPerBike, language: v.language ?? before.language, ...links });
      return c.json({ shop: (await setupOf(tx, c.get('shopId'))).shop });
    });
  });
  /* the language of the emails to the shop alone (0023): the shop site offers it when someone switches the site to English;
     a pending shop can set it too (its setup page has no details form) */
  r.put('/language', async (c) => {
    const v = parse(z.object({ language: z.enum(['th', 'en']) }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const [before] = await tx`select language from shop.shops where id = ${sid}`;
      await tx`update shop.shops set language = ${v.language} where id = ${sid}`;
      await audit(tx, c, 'shop.language', 'shop.shops', sid, before, { language: v.language });
      return c.json({ language: v.language });
    });
  });

  /* ---------- until when cancelling is free (0022): one of four presets or the shop's own hours; 0: until the pick-up time.
     For the plans paid at the shop (the non-refundable plan stays as it is) and new bookings only (booking_items keep the
     terms booked on). Late, the traveller loses the booking fee and owes the shop nothing (spec 3.3, 0093): feeDays is always
     0 and no longer read; what a shop had set before stays in its columns until it saves again ---------- */
  const policyOf = async (tx, sid) => {
    const [s] = await tx`select cancel_policy, cancel_notice_hours from shop.shops where id = ${sid}`;
    return { policy: s.cancelPolicy, hours: s.cancelNoticeHours, feeDays: 0 };
  };
  r.get('/policy', (c) => asShop(c, async (tx) => c.json(await policyOf(tx, c.get('shopId')))));
  const PolicyIn = z.object({ policy: z.enum([...Object.keys(CANCEL_HOURS), 'custom']),
    hours: z.number().int().min(0).max(720).optional() });
  r.put('/policy', async (c) => {
    const v = parse(PolicyIn, await body(c));
    await asShop(c, manager);   // staff hear owner_only, not a request to confirm
    needFresh(c);   // what every traveller pays to cancel: confirm it is you
    const hours = v.policy === 'custom' ? v.hours : CANCEL_HOURS[v.policy];
    if (hours == null) fail(422, 'custom_needs_terms');
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId'), before = await policyOf(tx, sid);
      await tx`update shop.shops set cancel_policy = ${v.policy}, cancel_notice_hours = ${hours}, cancel_fee_days = 0 where id = ${sid}`;
      await tx`update shop.rate_plans set free_cancel_hours = ${hours}, late_cancel_fee_days = 0
               where shop_id = ${sid} and payment_timing = 'at_shop' and archived_at is null`;
      const after = await policyOf(tx, sid);
      await audit(tx, c, 'shop.cancel_policy', 'shop.shops', sid, before, after);
      return c.json(after);
    });
  });

  /* ---------- โปรโมตร้าน: the badge from the shop's work (0102, lib/shop-badge.js: free, nothing to join), พลัส for a better place (0103), the old Preferred
     programme and sponsored places (0029), with the last 30 days of the shop's ads. The programme moves no shop in the
     search any more, so a shop can only leave it. Leaving it changes the shop's commission to the platform's rate for it (ads.set_preferred, which also
     checks the score and open overbookings); bookings made before keep theirs. Clicks are priced at the bid of the moment;
     nothing is charged yet (docs/FINANCE-PLAN.md). ---------- */
  const promoOf = async (tx, sid) => {
    const [x] = await tx`
      select s.is_preferred, ${SHOWN(tx)} as recommended, s.in_plus as plus, s.commission_rate, shop.commission_now(s.id) as commission_now, s.review_score, coalesce(p.ads_enabled, false) as ads_enabled, coalesce(p.bid_per_click, 0) as bid_per_click, p.daily_budget,
             (select coalesce(sum(cost), 0) from ads.ad_events e where e.shop_id = s.id
               and e.created_at >= (date_trunc('day', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok'))::bigint as spent_today,
             exists (select 1 from booking.bookings b where b.shop_id = s.id and b.status = 'confirmed' and b.pms_status = 'conflict') as overbooking_open,
             (select count(*) filter (where kind = 'view') from ads.ad_events e where e.shop_id = s.id and e.created_at > now() - interval '30 days')::int as views,
             (select count(*) filter (where kind = 'click') from ads.ad_events e where e.shop_id = s.id and e.created_at > now() - interval '30 days')::int as clicks,
             (select coalesce(sum(cost), 0) from ads.ad_events e where e.shop_id = s.id and e.created_at > now() - interval '30 days')::bigint as cost
      from shop.shops s left join ads.shop_promotions p on p.shop_id = s.id and p.archived_at is null where s.id = ${sid}`;
    const st = await settingsOf(tx);
    return { preferred: x.isPreferred, recommended: x.recommended, plus: x.plus, plusRate: Number(st['plus.rate']), ads: x.adsEnabled, bid: Number(x.bidPerClick), dailyBudget: x.dailyBudget == null ? null : Number(x.dailyBudget), spentToday: Number(x.spentToday),
      commissionRate: Number(x.commissionNow), baseRate: Number(x.commissionRate),   // what a booking made now is charged: a promo rate (0058) while one runs, else the base rate
      score: x.reviewScore == null ? null : Number(x.reviewScore), overbookingOpen: x.overbookingOpen,
      stats: { days: 30, views: x.views, clicks: x.clicks, cost: Number(x.cost) } };
  };
  r.get('/badge', (c) => asShop(c, async (tx) => c.json(await myBadge(tx, c.get('shopId')))));
  r.get('/promote', (c) => asShop(c, async (tx) => c.json(await promoOf(tx, c.get('shopId')))));
  const PromoIn = z.object({ preferred: z.boolean().optional(), plus: z.boolean().optional(), ads: z.boolean().optional(),
    dailyBudget: z.number().int().min(0).max(100000000).nullable().optional(),
    bid: z.number().int().min(1).max(10000000).optional() });   // satang; the range is the platform's (ads.bid_min–ads.bid_max, 0061), checked below
  r.put('/promote', async (c) => {
    const v = parse(PromoIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId'), before = await promoOf(tx, sid), st = await settingsOf(tx);
      if (v.bid !== undefined && (v.bid < st['ads.bid_min'] || v.bid > st['ads.bid_max'])) fail(422, 'bid_out_of_range', { min: st['ads.bid_min'], max: st['ads.bid_max'] });
      if (v.preferred === true && !before.preferred) fail(409, 'programme_closed');   // the 15% programme takes nobody new (0103, KickRent 7.2); the database refuses too
      if (v.plus !== undefined && v.plus !== before.plus) await tx`select shop.set_plus(${v.plus})`;   // needs the badge: 409 no_badge
      if (v.preferred !== undefined && v.preferred !== before.preferred) await tx`select ads.set_preferred(${v.preferred})`;
      if (v.ads !== undefined || v.bid !== undefined || v.dailyBudget !== undefined) {
        const clamp = (x) => Math.min(st['ads.bid_max'], Math.max(st['ads.bid_min'], x));
        const ads = v.ads ?? before.ads, bid = v.bid ?? (before.bid || clamp(st['ads.bid_default']));
        const dailyBudget = v.dailyBudget === undefined ? before.dailyBudget : v.dailyBudget;
        await tx`insert into ads.shop_promotions (shop_id, ads_enabled, bid_per_click, daily_budget) values (${sid}, ${ads}, ${bid}, ${dailyBudget})
                 on conflict (shop_id) do update set ads_enabled = coalesce(${v.ads ?? null}::boolean, ads.shop_promotions.ads_enabled),
                   bid_per_click = coalesce(${v.bid ?? null}::bigint, ads.shop_promotions.bid_per_click),
                   daily_budget = case when ${v.dailyBudget !== undefined} then excluded.daily_budget else ads.shop_promotions.daily_budget end,
                   updated_by = app.user_id()`;
      }
      const after = await promoOf(tx, sid);
      const keep = ({ preferred, plus, ads, bid, dailyBudget, baseRate }) => ({ preferred, plus, ads, bid, dailyBudget, commissionRate: baseRate });   // the rate this may change: joining the programme moves the base rate, never a promo's
      await audit(tx, c, 'shop.promote', 'ads.shop_promotions', sid, keep(before), keep(after));
      return c.json(after);
    });
  });

  /* ---------- ตอบอัตโนมัติ: the inbox answers common questions from the shop's facts (server/routes/customer.js answerFor) ---------- */
  r.get('/auto-reply', (c) => asShop(c, async (tx) => {
    const [x] = await tx`select auto_reply_enabled from shop.shops where id = ${c.get('shopId')}`;
    return c.json({ on: x.autoReplyEnabled });
  }));
  r.put('/auto-reply', async (c) => {
    const v = parse(z.object({ on: z.boolean() }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const [x] = await tx`update shop.shops s set auto_reply_enabled = ${v.on} from shop.shops old where s.id = old.id and s.id = ${sid} returning old.auto_reply_enabled as before`;
      if (x.before !== v.on) await audit(tx, c, 'shop.auto_reply', 'shop.shops', sid, { on: x.before }, { on: v.on });
      return c.json({ on: v.on });
    });
  });

  /* ---------- พนักงาน (0030): the team, invitations by email, roles. The owner manages managers and staff, a manager staff
     only, staff only see the list. Every write is a definer function that checks the same rules again. ---------- */
  const teamOf = async (tx) => {
    const [{ role }] = await tx`select app.shop_role() as role`;
    const members = (await tx`select * from shop.team_members()`).map((m) => ({ id: m.id, name: m.displayName, email: m.email, role: m.role,
      since: m.since, me: m.isMe }));
    const invites = role === 'staff' ? [] : (await tx`select i.id, i.email::text as email, i.role, i.expires_at, i.sent_at, i.created_at
      from shop.shop_invites i where i.shop_id = app.shop_id() and i.accepted_at is null and i.archived_at is null order by i.created_at`)
      .map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt, sentAt: i.sentAt, expired: i.expiresAt <= new Date() }));
    return { role, members, invites };
  };
  const notStaff = async (tx) => {
    const [{ role }] = await tx`select app.shop_role() as role`;
    if (!['owner', 'manager'].includes(role)) fail(403, 'owner_only');
    return role;
  };
  r.get('/team', (c) => asShop(c, async (tx) => c.json(await teamOf(tx))));
  const InviteIn = z.object({ email: z.string().trim().toLowerCase().email().max(200), role: z.enum(['manager', 'staff']) });
  r.post('/team/invites', async (c) => {
    const v = parse(InviteIn, await body(c));
    return asShop(c, async (tx) => {
      const mine = await notStaff(tx);
      if (mine === 'manager' && v.role !== 'staff') fail(403, 'owner_only_role');
      /* a manager runs the shop's prices, details and money settings: inviting one is as risky as making one (FIX-10) */
      if (v.role === 'manager') needFresh(c);
      const [{ id }] = await tx`select shop.invite_member(${v.email}::citext, ${v.role}) as id`;
      const [shop] = await tx`select name_th, language from shop.shops where id = ${c.get('shopId')}`;
      const [me] = await tx`select display_name from core.users where id = ${c.get('userId')}`;
      const [inv] = await tx`select expires_at from shop.shop_invites where id = ${id}`;
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
               values ('email.shop_invite', 'shop.shop_invites', ${id},
                       ${tx.json({ to: v.email, shopName: shop.nameTh, role: v.role, inviter: me?.displayName ?? null, expiresAt: inv.expiresAt, lang: shop.language })})`;
      await audit(tx, c, 'shop.team_invite', 'shop.shop_invites', id, null, { email: v.email, role: v.role });
      /* the shop's other owners hear of a new manager invited (FIX-10) */
      if (v.role === 'manager') {
        const owners = (await tx`select * from shop.team_members()`).filter((m) => m.role === 'owner' && !m.isMe && m.email && !/\.invalid$/.test(m.email));
        for (const o of owners) {
          await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                   values ('email.shop_manager_invited', 'shop.shop_invites', ${id},
                           ${tx.json({ to: o.email, lang: shop.language === 'en' ? 'en' : 'th', shopName: shop.nameTh, invited: v.email, inviter: me?.displayName ?? null })})`;
        }
      }
      onQueued();
      return c.json(await teamOf(tx), 201);
    });
  });
  r.delete('/team/invites/:id', (c) => asShop(c, async (tx) => {
    await notStaff(tx);
    const id = parse(uuid, c.req.param('id'));
    await tx`select shop.revoke_invite(${id})`;
    await audit(tx, c, 'shop.team_invite_revoke', 'shop.shop_invites', id, null, null);
    return c.json(await teamOf(tx));
  }));
  r.put('/team/members/:id', async (c) => {
    const v = parse(z.object({ role: z.enum(['manager', 'staff']) }), await body(c));
    return asShop(c, async (tx) => {
      if ((await notStaff(tx)) !== 'owner') fail(403, 'owner_only_role');
      needFresh(c);   // making or unmaking a manager: confirm it is you (lib/reauth.js)
      const id = parse(uuid, c.req.param('id'));
      const [{ before }] = await tx`select shop.set_member_role(${id}, ${v.role}) as before`;
      if (before !== v.role) await audit(tx, c, 'shop.team_role', 'shop.shop_members', id, { role: before }, { role: v.role });
      return c.json(await teamOf(tx));
    });
  });
  r.delete('/team/members/:id', (c) => asShop(c, async (tx) => {
    await notStaff(tx);
    const id = parse(uuid, c.req.param('id'));
    const [who] = await tx`select role from shop.shop_members where id = ${id} and shop_id = ${c.get('shopId')} and archived_at is null`;
    if (who?.role === 'manager') needFresh(c);   // taking a manager off the team: confirm it is you; staff come and go
    const [{ before }] = await tx`select shop.remove_member(${id}) as before`;
    await audit(tx, c, 'shop.team_remove', 'shop.shop_members', id, { role: before }, null);
    return c.json(await teamOf(tx));
  }));

  const ChangeIn = ProfileIn.pick({ nameTh: true, nameEn: true, areaName: true, address: true, lat: true, lng: true }).partial();
  r.post('/details/change', async (c) => {
    const v = parse(ChangeIn, await body(c));
    if ((v.lat == null) !== (v.lng == null)) fail(422, 'lat_lng_together');
    return asShop(c, async (tx) => {
      await manager(tx);
      const st = await setupOf(tx, c.get('shopId'));
      if (st.shop.status === 'pending') fail(409, 'shop_pending');   // not open yet: "ตั้งค่าร้าน" changes it directly
      if (await pendingChangeOf(tx, c.get('shopId'))) fail(409, 'change_pending');
      const s = st.shop, changes = {};
      for (const k of ['nameTh', 'nameEn', 'areaName', 'address']) if (v[k] != null && v[k] !== s[k]) changes[k] = v[k];
      if (v.lat != null && (Math.abs(v.lat - s.lat) > 1e-6 || Math.abs(v.lng - s.lng) > 1e-6)) Object.assign(changes, { lat: v.lat, lng: v.lng });
      if (!Object.keys(changes).length) fail(422, 'no_change');
      const [row] = await tx`insert into shop.change_requests (shop_id, changes) values (${s.id}, ${tx.json(changes)}) returning id, changes, created_at`;
      await audit(tx, c, 'shop.change_request', 'shop.change_requests', row.id, null, changes);
      return c.json({ change: row }, 201);
    });
  });

  r.delete('/details/change', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const [row] = await tx`update shop.change_requests set status = 'withdrawn' where shop_id = ${c.get('shopId')} and status = 'pending' returning id`;
    if (!row) fail(404, 'no_change');
    await audit(tx, c, 'shop.change_withdraw', 'shop.change_requests', row.id, null, null);
    return c.json({ ok: true });
  }));

  shopChat(r, { asShop, storage });   // chats with travellers: routes/chat.js

  /* ---------- reviews: what travellers wrote, and the shop's public reply (shown under the review on the shop page) ---------- */
  const REVIEW = (tx) => tx`r.id, r.score, r.body, r.language, r.status, r.published_at, r.shop_reply, r.shop_replied_at, r.customer_id,
    b.ref_no as booking_ref, b.rental_days,
    (select coalesce(jsonb_object_agg(rs.aspect, rs.score), '{}') from booking.review_scores rs where rs.review_id = r.id) as aspects`;
  const named = async (tx, rows) => {
    const ids = [...new Set(rows.map((x) => x.customerId))];
    const people = new Map((ids.length ? await tx`select * from app.shop_customers(${ids})` : []).map((u) => [u.id, u])), names = ids.length ? await namesFor(tx, (await tx`select app.shop_id() as id`)[0].id, ids) : people;
    return rows.map(({ customerId, ...x }) => ({ ...x, reviewer: names.get(customerId) || null, countryCode: people.get(customerId)?.countryCode || null }));
  };
  r.get('/reviews', (c) => asShop(c, async (tx) => {
    const p = parse(z.object({ filter: z.enum(['all', 'unanswered']).default('all'),
      limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) }), c.req.query());
    const sid = c.get('shopId'), open = p.filter === 'unanswered';
    const [rows, [n]] = await Promise.all([
      tx`select ${REVIEW(tx)} from booking.reviews r join booking.bookings b on b.id = r.booking_id
         where r.shop_id = ${sid} and r.archived_at is null and (${!open} or (r.shop_reply is null and r.status = 'published'))
         order by r.published_at desc, r.id limit ${p.limit} offset ${p.offset}`,
      tx`select count(*)::int as total, count(*) filter (where shop_reply is null and status = 'published')::int as unanswered,
                round(avg(score) filter (where status = 'published' and counted), 1) as average,
                (select json_build_object('slug', slug, 'reviewScore', review_score, 'reviewCount', review_count) from shop.shops where id = ${sid}) as shop
         from booking.reviews where shop_id = ${sid} and archived_at is null`,
    ]);
    /* shop: the overall score and count travellers see (base + published reviews, migration 0008) */
    return c.json({ reviews: await named(tx, rows), total: open ? n.unanswered : n.total, unanswered: n.unanswered, average: n.average, shop: n.shop });
  }));
  /* reply, change the reply, or take it away (an empty body): one reply per review, public, so it is in the audit log */
  r.put('/reviews/:id/reply', async (c) => {
    const input = parse(z.object({ body: z.string().trim().max(1000) }), await body(c));
    return asShop(c, async (tx) => {
      const id = parse(uuid, c.req.param('id'));
      const [was] = await tx`select r.id, r.shop_reply, r.booking_id, r.status from booking.reviews r
                             where r.id = ${id} and r.shop_id = ${c.get('shopId')} and r.archived_at is null for update`;
      if (!was) fail(404, 'unknown_review');
      if (was.status !== 'published') fail(409, 'review_hidden');
      const text = input.body || null;
      await tx`update booking.reviews set shop_reply = ${text}, shop_replied_at = ${text ? tx`now()` : null}
               where id = ${id}`;
      await audit(tx, c, text ? 'review.reply' : 'review.reply_removed', 'booking.reviews', id, { reply: was.shopReply }, { reply: text });
      if (text && !was.shopReply) {   // the first reply tells the traveller; edits don't ring the bell again
        const [s] = await tx`select name_th, name_en from shop.shops where id = ${c.get('shopId')}`, en = await guestReadsEn(tx, was.bookingId);
        await tx`select core.notify_customer(${was.bookingId}, null, 'review', ${en ? `${shownName(s, en)} replied to your review` : `${shownName(s)} ตอบรีวิวของคุณ`}, ${text.length > 140 ? `${text.slice(0, 139)}…` : text})`;
      }
      const [row] = await tx`select ${REVIEW(tx)} from booking.reviews r join booking.bookings b on b.id = r.booking_id where r.id = ${id}`;
      return c.json({ review: (await named(tx, [row]))[0] });
    });
  });

  /* ---------- questions travellers ask on the shop's page: answered ones are public (migration 0011) ---------- */
  const QUESTION = (tx) => tx`q.id, q.body, q.language, q.status, q.answer, q.created_at as asked_at, q.answered_at`;
  /* ---------- the shop's bell (0037): what the team should know, each member's own rows for the shop that is open ---------- */
  r.get('/notifications', (c) => asShop(c, async (tx) => {
    const limit = parse(z.coerce.number().int().min(1).max(100).default(30), c.req.query('limit'));
    const mine = tx`user_id = ${c.get('userId')} and shop_id = ${c.get('shopId')}`;
    const [items, [{ n }]] = await Promise.all([
      tx`select id, kind, title, body, link, read_at, created_at from core.notifications where ${mine} order by created_at desc, id desc limit ${limit}`,
      tx`select count(*)::int as n from core.notifications where ${mine} and read_at is null`,
    ]);
    return c.json({ items: items.map((x) => ({ ...x, id: String(x.id) })), unread: n });
  }));
  /* { ids: [...] } marks those read; no ids marks every one of this shop's */
  r.post('/notifications/read', async (c) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().regex(/^\d{1,18}$/)).max(200).optional() }), await c.req.json().catch(() => ({})));
    return asShop(c, async (tx) => {
      const done = await tx`update core.notifications set read_at = now() where user_id = ${c.get('userId')} and shop_id = ${c.get('shopId')} and read_at is null
                            ${ids ? tx`and id = any(${ids}::bigint[])` : tx``}`;
      return c.json({ marked: done.count });
    });
  });

  r.get('/questions', (c) => asShop(c, async (tx) => {
    const p = parse(z.object({ filter: z.enum(['open', 'all']).default('open'),
      limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) }), c.req.query());
    const sid = c.get('shopId'), open = p.filter === 'open';
    const [rows, [n]] = await Promise.all([
      tx`select ${QUESTION(tx)} from shop.questions q where q.shop_id = ${sid} and q.archived_at is null and (${!open} or q.status = 'open')
         order by ${open ? tx`q.created_at asc` : tx`q.created_at desc`}, q.id limit ${p.limit} offset ${p.offset}`,   // open: the oldest waiting first
      tx`select count(*)::int as total, count(*) filter (where status = 'open')::int as open from shop.questions where shop_id = ${sid} and archived_at is null`,
    ]);
    return c.json({ questions: rows, total: open ? n.open : n.total, open: n.open });
  }));
  /* answer, change or take away the answer (empty body), or hide it: shop.answer_question() checks the shop and rings the asker's bell */
  r.put('/questions/:id/answer', async (c) => {
    const input = parse(z.object({ body: z.string().trim().max(1000).default(''), hide: z.boolean().default(false) }), await body(c));
    return asShop(c, async (tx) => {
      const id = parse(uuid, c.req.param('id'));
      const [was] = await tx`select id, answer, status from shop.questions where id = ${id} and shop_id = ${c.get('shopId')} and archived_at is null`;
      if (!was) fail(404, 'unknown_question');
      const [s] = await tx`select name_th from shop.shops where id = ${c.get('shopId')}`;
      await tx`select shop.answer_question(${id}, ${input.body || null}, ${input.hide}, ${shownName(s)})`;
      const action = input.hide ? 'question.hide' : input.body ? 'question.answer' : 'question.answer_removed';
      await audit(tx, c, action, 'shop.questions', id, { status: was.status, answer: was.answer }, { answer: input.hide ? was.answer : input.body || null });
      const [q] = await tx`select ${QUESTION(tx)} from shop.questions q where q.id = ${id}`;
      return c.json({ question: q });
    });
  });

  return r;
}
