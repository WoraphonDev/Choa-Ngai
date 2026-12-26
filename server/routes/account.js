/* บัญชีของฉัน: the traveller's own details and preferences, a copy of everything we keep about them, and closing the account
   (PDPA: the right to access and to erasure). Sign-in methods, devices and passkeys are Better Auth's own endpoints
   (/api/auth/list-sessions, /revoke-other-sessions, /passkey/list-user-passkeys, /passkey/delete-passkey). */
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { body, parse, personName, posesAsTeam, userId } from '../lib/http.js';
import { chatsOf } from '../lib/chat.js';
import { needFresh } from '../lib/reauth.js';
import { bellRow, hideContacts } from '../lib/shop-text.js';
import { CURRENCIES } from '../../src/currency-list.js';
import { travellerDetail } from './customer.js';
import { wiped } from '../lib/tax-invoice.js';
import { BRAND } from '../../src/data/brand.js';

const PROFILE = (tx) => tx`id, email, phone, display_name, first_name, last_name, country_code, language, licence_type,
  marketing_opt_in, email_reminders, email_review_requests, email_trip_ideas, email_messages, created_at`;

/** closing an account waits for what is still on: a booking being paid for, confirmed or ridden, and a trip to go on */
const checkIdle = async (tx, uid) => {
  const [busy] = await tx`select (select count(*) from booking.bookings where customer_id = ${uid} and status in ('awaiting_payment', 'confirmed', 'picked_up'))::int
    + (select count(*) from tour.bookings where customer_id = ${uid} and status = 'confirmed' and start_at > now())::int as n`;
  if (busy.n) fail(409, 'active_bookings', { count: busy.n });
  const [{ owed }] = await tx`select pay.payout_waiting(${uid}) as owed`;   // money the team has still to transfer (0148): closed, they could neither give an account nor another one
  if (Number(owed)) fail(409, 'refund_waiting', { amount: Number(owed) });
};

const ProfileIn = z.object({
  firstName: personName().nullable().optional(),
  lastName: personName().nullable().optional(),
  displayName: personName().pipe(z.string().min(1)).optional(),
  countryCode: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
  language: z.enum(['th', 'en']).optional(),
  currency: z.enum(CURRENCIES.map(([c]) => c)).optional(),   // the currency prices are shown in (bookings are in baht)
  licenceType: z.enum(['th', 'idp', 'none']).nullable().optional(),
  marketingOptIn: z.boolean().optional(),
  emailReminders: z.boolean().optional(),
  emailReviewRequests: z.boolean().optional(),
  emailTripIdeas: z.boolean().optional(),   // trip ideas in the pickup reminder (0024)
  emailMessages: z.boolean().optional(),   // a shop's message in the chat not read yet (0118)
}).strict();
const COLUMN = { firstName: 'first_name', lastName: 'last_name', displayName: 'display_name', countryCode: 'country_code', language: 'language', currency: 'currency',
  licenceType: 'licence_type', marketingOptIn: 'marketing_opt_in', emailReminders: 'email_reminders', emailReviewRequests: 'email_review_requests', emailTripIdeas: 'email_trip_ideas', emailMessages: 'email_messages' };

export function accountRoutes(sql, worker) {
  const r = new Hono();
  const as = (c, fn) => withCtx(sql, { userId: userId(c) }, fn);

  r.get('/me/profile', (c) => as(c, async (tx) => {
    const [me] = await tx`select ${PROFILE(tx)} from core.users where id = ${c.get('userId')}`;
    return c.json({ profile: me });
  }));

  r.patch('/me/profile', async (c) => {
    const input = parse(ProfileIn, await body(c));
    const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => [COLUMN[k], v === '' ? null : v]));
    if (!Object.keys(set).length) fail(422, 'nothing_to_change');
    return as(c, async (tx) => {
      /* a name the reviews would show as the platform's own team: not for a traveller to pick (QA L26) */
      const named = ['first_name', 'last_name', 'display_name'].filter((k) => posesAsTeam(set[k]));
      if (named.length) {
        const [was] = await tx`select first_name, last_name, display_name from core.users where id = ${c.get('userId')}`;
        const old = { first_name: was?.firstName, last_name: was?.lastName, display_name: was?.displayName };
        if (named.some((k) => set[k] !== old[k])) fail(422, 'name_not_allowed');
      }
      const [me] = await tx`update core.users set ${tx(set)} where id = ${c.get('userId')} returning ${PROFILE(tx)}`;
      /* the name on the sign-in record follows, so the account menu and emails agree */
      if (set.display_name) await worker`update auth."user" set name = ${set.display_name}, "updatedAt" = now() where id = ${c.get('userId')}`;
      return c.json({ profile: me });
    });
  });

  /* the bell: newest first, and how many are unread · the person's own (shop_id is null): a shop's are in its bell on /partner/ (0037) */
  r.get('/me/notifications', (c) => as(c, async (tx) => {
    const limit = Math.min(Number(c.req.query('limit')) || 30, 100);
    const items = await tx`select id, kind, title, body, link, read_at, created_at from core.notifications
                           where user_id = ${c.get('userId')} and shop_id is null order by created_at desc, id desc limit ${limit}`;
    const [{ n }] = await tx`select count(*)::int as n from core.notifications where user_id = ${c.get('userId')} and shop_id is null and read_at is null`;
    return c.json({ items: items.map((x) => ({ ...bellRow(x), id: String(x.id) })), unread: n });
  }));
  /* { ids: [...] } marks those read; no ids marks every one */
  r.post('/me/notifications/read', async (c) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().regex(/^\d{1,18}$/)).max(200).optional() }), await c.req.json().catch(() => ({})));
    return as(c, async (tx) => {
      const done = ids
        ? await tx`update core.notifications set read_at = now() where user_id = ${c.get('userId')} and shop_id is null and read_at is null and id = any(${ids}::bigint[])`
        : await tx`update core.notifications set read_at = now() where user_id = ${c.get('userId')} and shop_id is null and read_at is null`;
      return c.json({ marked: done.count });
    });
  });

  /* everything we keep about you, as one JSON file */
  r.get('/me/export', (c) => as(c, async (tx) => {
    const uid = c.get('userId');
    const [profile] = await tx`select ${PROFILE(tx)} from core.users where id = ${uid}`;
    const ids = await tx`select id from booking.bookings where customer_id = ${uid} order by created_at`;
    const bookings = await Promise.all(ids.map((x) => travellerDetail(tx, tx`b.id = ${x.id}`)));
    const saved = await tx`select s.slug, s.name_th, ss.created_at from core.saved_shops ss join shop.shops s on s.id = ss.shop_id where ss.user_id = ${uid} and ss.archived_at is null`;
    /* as the chat shows them now (lib/chat.js): a contact sent while a booking stood is hidden again once none does */
    const threads = await tx`select t.id, t.shop_id, s.slug as shop from msg.threads t join shop.shops s on s.id = t.shop_id where t.customer_id = ${uid}`;
    const chats = await chatsOf(tx, threads, 'guest');
    const messages = threads.flatMap((t) => chats.get(t.id).messages.map((m) => ({ threadId: t.id, shop: t.shop, senderType: m.senderType, body: m.body, createdAt: m.createdAt })))
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const signIn = await worker`select "providerId" as provider, "createdAt" as linked_at from auth.account where "userId" = ${uid}`;
    /* the rest of what is kept about you (PDPA right of access, QA L25): questions to shops, the bell, trip bookings,
       shop applications and the devices signed in (no session keys) */
    const questions = await tx`select s.slug as shop, q.body, q.language, q.status, q.answer, q.answered_at, q.created_at
      from shop.questions q join shop.shops s on s.id = q.shop_id where q.customer_id = ${uid} order by q.created_at`;
    const notifications = (await tx`select kind, title, body, link, read_at, created_at, shop_id is null as mine from core.notifications where user_id = ${uid} order by created_at`)
      .map(({ mine, ...x }) => (mine ? bellRow(x) : x));   // a shop's own bell as it reads there
    const tourBookings = (await tx`select b.ref_no, s.slug as shop, b.day, b.start_at, b.adults, b.children, b.total_amount, b.currency, b.first_name, b.last_name,
        b.email, b.phone, b.country_code, b.pickup_address, b.note, b.status, b.cancelled_at, b.cancelled_by, b.cancel_reason, b.created_at
      from tour.bookings b join shop.shops s on s.id = b.shop_id where b.customer_id = ${uid} order by b.created_at`)
      .map((b) => (b.cancelledBy === 'shop' ? { ...b, cancelReason: hideContacts(b.cancelReason) } : b));
    const applications = await tx`select shop_name, bike_count, phone, status, review_message, created_at from shop.applications
      where user_id = ${uid} and archived_at is null order by created_at`;
    const taxInvoices = await tx`select b.ref_no, t.buyer_type, t.buyer_name, t.buyer_tax_id, t.buyer_branch_code, t.house_no, t.moo, t.building, t.soi, t.road, t.subdistrict, t.district, t.province,
        t.postcode, t.email, t.status, t.requested_at, t.doc_no, t.issued_on::text as issued_on, t.total_amount
      from booking.tax_invoices t join booking.bookings b on b.id = coalesce(t.booking_id, t.later_booking_id) where b.customer_id = ${uid} and t.archived_at is null order by t.created_at`;
    /* new dates with a lower booking fee, where the traveller chose to move without the difference back (0114): what was paid and what was let go, in satang */
    const feeKept = await tx`select b.ref_no, k.paid_amount, k.kept_amount, k.created_at as chosen_at
      from booking.fee_kept k join booking.bookings b on b.id = k.booking_id where b.customer_id = ${uid} and k.archived_at is null order by k.created_at`;
    /* and where the difference went back to the card (0142) */
    const feePartRefunds = await tx`select b.ref_no, p.paid_amount, p.fee_amount, p.amount, p.created_at as decided_at
      from booking.fee_part_refunds p join booking.bookings b on b.id = p.booking_id where b.customer_id = ${uid} and p.archived_at is null order by p.created_at`;
    /* the accounts given for refunds the team transfers (0148): the last 4, as everywhere */
    const payoutAccounts = await worker`select b.ref_no, a.kind, a.holder_name, a.bank_name, a.country, a.last4, a.created_at, a.replaced_at from pay.payout_accounts a join booking.bookings b on b.id = a.booking_id where a.user_id = ${uid} order by a.created_at`;
    const devices = await worker`select "createdAt" as signed_in_at, "expiresAt" as expires_at, "ipAddress" as ip_address, "userAgent" as user_agent,
        "signInMethod" as method from auth.session where "userId" = ${uid} order by "createdAt"`;
    c.header('content-disposition', `attachment; filename="${BRAND.toLowerCase()}-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ exportedAt: new Date().toISOString(), profile, signInMethods: signIn, devices, bookings, feeKept, feePartRefunds, payoutAccounts, taxInvoices, tourBookings, savedShops: saved, messages,
      questions, notifications, shopApplications: applications });
  }));

  /* close the account: what can go goes now; the bookings stay with the shop (they must keep them by law), without your account */
  r.post('/me/delete', async (c) => {
    parse(z.object({ confirm: z.literal('DELETE') }), await body(c));
    const uid = userId(c);
    needFresh(c);   // a sign-in in the last few minutes: not from a browser someone else got into (pentest round 2, M11)
    const [team] = await worker`select 1 from core.platform_staff where user_id = ${uid} and archived_at is null`;
    await withCtx(worker, { userId: uid }, async (tx) => {   // all of it or none
      /* the lock that booking (routes/customer.js) and a payment coming in (pay/settle.js) take: nothing is held or paid for by an account that is being closed */
      await tx`select pg_advisory_xact_lock(hashtextextended('booking-open:' || ${uid}, 0))`;
      /* a booking still being paid for and a trip still to go on count too: closed, nobody could cancel them any more, and the
         seats would stay taken (bug ลค-16). A trip whose day has passed does not: the shop may never mark who came */
      await checkIdle(tx, uid);
      if (team) fail(409, 'staff_member');   // another admin takes them off the team first
      const shops = await tx`select s.slug from shop.shop_members m join shop.shops s on s.id = m.shop_id where m.user_id = ${uid} and m.archived_at is null and s.archived_at is null order by s.name_th`;
      if (shops.length) fail(409, 'shop_member', { shops: shops.map((s) => s.slug) });
      await tx`update core.saved_shops set archived_at = now() where user_id = ${uid} and archived_at is null`;
      /* the buyer's details of a tax invoice never issued go too; an issued one is the shop's paper and stays */
      await tx`update booking.tax_invoices t set ${wiped(tx)} from booking.bookings b
                where b.id = coalesce(t.booking_id, t.later_booking_id) and b.customer_id = ${uid} and t.status <> 'issued' and t.archived_at is null`;
      await tx`update core.users set email = ${`deleted-${uid}@deleted.invalid`}, phone = null, first_name = null, last_name = null,
                 display_name = 'บัญชีที่ปิดแล้ว', country_code = null, licence_type = null, marketing_opt_in = false,
                 email_reminders = false, email_review_requests = false, email_trip_ideas = false, email_messages = false, archived_at = now() where id = ${uid}`;
      const [u] = await tx`select email, "phoneNumber" as phone from auth."user" where id = ${uid}`;
      if (u) await tx`delete from auth.verification where identifier = any(${[u.email, u.phone, `sign-in-otp-${u.email}`].filter(Boolean)})`;
      await tx`delete from auth.passkey where "userId" = ${uid}`;
      await tx`delete from auth.account where "userId" = ${uid}`;
      await tx`delete from auth.session where "userId" = ${uid}`;
      await tx`delete from auth."user" where id = ${uid}`;
      await tx`insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, reason, program_name)
               values (${uid}, 'user.closed', 'core.users', ${uid}, 'risky', 'ผู้ใช้ปิดบัญชีเอง', 'api:account')`;
    });
    return c.json({ closed: true });
  });

  return r;
}
