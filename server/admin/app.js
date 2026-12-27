import { mountBookingMoney } from './booking-money.js';
/* The back office API: /api/admin/... for the platform's team (src/apps/admin/). A server of its own (server/admin/index.js,
   npm run admin), on its own database role chounngang_admin (0013_back_office.sql): it reads every shop's bookings,
   reviews and questions, and changes only the status columns that role was given. It has no access to payments.
   Every change goes into sys.audit_log in the same transaction, with the reason the team member gave. */
import { Hono } from 'hono';
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { answerTrouble } from '../lib/trouble.js';
import { body, parse, ref, uuid } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { bookingDetail } from '../routes/customer.js';
import { staffOnly, SESSION_HOURS } from './session.js';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { mountMaster } from './master.js';
import { mountContent } from './content.js';
import { mountGuides } from './guides.js';
import { mountTours } from './tours.js';
import { mountGoLive } from './go-live.js';
import { mountStaff } from './staff.js';
import { mountApprovals } from './approvals.js';
import { mountBooks } from './books.js';
import { mountMoney } from './money.js';
import { mountRefunds } from './refunds.js';
import { mountTransfers } from './transfers.js';
import { mountStripeInvoiceWebhook, stripeInvoiceWebhookPath } from './stripe-invoice-webhook.js';
import { mountInvoiceReceipts } from './invoice-receipts.js';
import { mountChargeDrafts } from './charge-drafts.js';
import { mountCustomers } from './customers.js';
import { mountBookingActions, staffNotesOf } from './booking-actions.js';
import { onTeamList, TEAM_LIST_DAYS } from '../lib/late-return.js';
import { choicesOf, nameNow } from '../lib/choices.js';
import { mountShopClose } from './shop-close.js';
import { mountAuditSearch } from './audit-search.js';
import { mountReports } from './reports.js';
import { mountShopPage } from './shop-page.js';
import { mountShopTextCheck } from './shop-text.js';
import { mountShopSignals } from './shop-signals.js';
import { mountShopBadges } from './shop-badges.js';
import { rejectReasonsNow, reasonTexts } from '../lib/application-review.js';
import { settingsOf } from '../lib/settings.js';
import { collected, feeRow } from '../lib/booking-fee.js';
import { settingNow } from '../lib/cancel.js';
import { policyOfHours } from '../../src/data/cancel-policy.js';
import { payoutsOpen } from '../lib/switches.js';
import { commissionReport, reportQuery } from '../lib/commission-report.js';
import { setupOf, freeSlug, photosOf } from '../lib/onboarding.js';
import { storageFromEnv, PRIVATE_KEY } from '../lib/storage.js';
import { completeness, documentsOf, KIND_NAMES } from '../lib/documents.js';
import { PART_TABLE, businessOf, forTeam, holdParts, identityOf, partStatuses, partWaiting, payoutOf, pick, vatOf } from '../lib/business.js';
import { bookFile, bookHeaders, vatFile } from '../routes/partner-business.js';
import { adminOriginFrom } from '../lib/admin-site.js';
import { ownOrigins, sameOrigin, securityHeaders, sizeLimit } from '../lib/guard.js';
import { siteKind } from '../lib/site-kind.js';
import { requestInfo, currentRequest } from '../lib/request-info.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) });

/* one transaction as this team member: app.user_id fills updated_by (sys.touch_row) and created_by in the audit log; app.session is
   the sign-in itself, which an approval of money going out is checked against (0155) */
const as = (db, c, fn) => db`select booking.expire_due()`.then(() => db.begin(async (tx) => {   // what ran out unpaid first, as db.js withCtx
  const { ip, ua } = currentRequest();   // the audit log's ip and user_agent (0035)
  await tx`select set_config('app.user_id', ${c.get('userId')}, true), set_config('app.sign_in', ${c.get('signInMethod') ?? ''}, true), set_config('app.session', ${c.get('sessionToken') ?? ''}, true), set_config('app.ip', ${ip}, true),
                  set_config('app.user_agent', ${ua}, true), set_config('timezone', 'Asia/Bangkok', true)`;
  return fn(tx);
}));
const audit = (tx, c, { shopId = null, action, entityType, entityId, before, after, why = null, risky = false }) => tx`
  insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
  values (${shopId}, ${c.get('userId')}, ${action}, ${entityType}, ${String(entityId)}, ${risky ? 'risky' : 'normal'},
          ${before ? tx.json(before) : null}, ${after ? tx.json(after) : null}, ${why}, 'api:admin')`;
/* the shop's owner hears about it: an email (when the account has one) and the bell on the site */
const tell = async (tx, userId, event, payload, bell, { mail = true } = {}) => {
  const [u] = await tx`select email, archived_at from core.users where id = ${userId}`;
  if (!u || u.archivedAt) return;
  if (u.email && mail) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${event}, 'core.users', ${userId}, ${tx.json({ to: u.email, ...payload })})`;
  if (bell) await tx`insert into core.notifications (user_id, shop_id, kind, title, body, link, event) values (${userId}, ${bell.shopId ?? null}, 'system', ${bell.title}, ${bell.body}, ${bell.link ?? null}, ${bell.event ?? null})`;   // shopId: the shop's bell on /partner/ (0037)
};
/* a shop's emails are in the language it chose (shop.shops.language, 0023): its English name too, when it has one */
const shopLang = (shop) => (shop.language === 'en' ? { lang: 'en', shopName: shop.nameEn || shop.nameTh } : { shopName: shop.nameTh });
const ownersOf = (tx, shopId) => tx`select user_id from shop.shop_members where shop_id = ${shopId} and role = 'owner' and archived_at is null`;

/* approving an application: a shop for it (not open yet), its owner, and the plan most shops use */
const createShop = async (tx, c, a) => {
  const [city] = await tx`select code, centre_point from catalog.cities where id = ${a.cityId}`;
  const st = await settingsOf(tx), rate = st['new_shop.commission_rate'], notice = st['new_shop.free_cancel_hours'];   // a new shop's rate (0085), 0%: not commission.rate, which the older shops go by; the shop keeps it until changed
  /* hours, deposit and free-cancel notice the shop starts with (หลังบ้าน › ค่าตั้งค่ากลาง › ค่าเริ่มต้นร้านใหม่, 0061); the shop changes them later.
     The notice is on the shop, which its page shows, and on its plan, which a booking is made on: the same in both (A-0068) */
  const [shop] = await tx`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, open_time, close_time, deposit_per_bike, commission_rate, cancel_policy, cancel_notice_hours, status)
    values (${await freeSlug(tx, `new shop ${city.code}`)}, ${a.shopName}, '', ${a.cityId}, '', ${city.centrePoint}, ${a.phone}, ${st['new_shop.open_time']}, ${st['new_shop.close_time']}, ${st['new_shop.deposit']}, ${rate}, ${policyOfHours(notice)}, ${notice}, 'pending')
    returning id, slug`;
  await tx`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${a.userId}, 'owner')`;
  await tx`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days)
           values (${shop.id}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', ${notice}, 0)`;
  await tx`select shop.seed_quick_replies(${shop.id})`;   // the inbox's ready answers (0064)
  await tx`update shop.applications set shop_id = ${shop.id} where id = ${a.id}`;
  await audit(tx, c, { shopId: shop.id, action: 'shop.create', entityType: 'shop.shops', entityId: shop.id, after: { slug: shop.slug, status: 'pending', from: a.id } });
  return shop;
};

const adminOnly = (c) => { if (c.get('staffRole') !== 'admin') fail(403, 'admin_only'); };
/* work that moves money, opens a shop to the public, takes a shop down or changes who is on the team: an admin, who
   signed in with a passkey in the last 10 minutes (the page asks for it over the button and goes on, src/reauth.js), so
   a back office tab left open, or a session someone took, cannot do it (QA M9, L7). Reading stays as it was. */
const adminRisky = (c) => { adminOnly(c); if (c.req.method !== 'GET') needFresh(c); };

/* adminUrl (ADMIN_URL): the back office's own address, e.g. https://admin.example.com. Then only its pages may change
   things here, and only sessions signed in on it get in (session.js). Without it /admin/ is a page of the main site: a developer's
   machine only, production stops here (lib/admin-site.js). */
/* sessionHours (ADMIN_SESSION_HOURS, default 12): how long after signing in a back office session still opens it */
export function createAdminApp({ db, secret, devLogin = false, log = console, storage = storageFromEnv(), adminUrl = process.env.ADMIN_URL,
  stripeFetch, sessionHours = Number(process.env.ADMIN_SESSION_HOURS) || SESSION_HOURS }) {
  const app = new Hono().basePath('/api/admin');
  const production = process.env.NODE_ENV === 'production';
  const adminOrigin = adminOriginFrom({ NODE_ENV: process.env.NODE_ENV, ADMIN_URL: adminUrl });
  app.use('*', securityHeaders({ hsts: production, hidden: siteKind() === 'trial' }));
  app.use('*', requestInfo());   // IP and user agent for the audit log (lib/request-info.js)
  app.use('*', sizeLimit({ json: 1024 * 1024 }));   // 1 MB (long guides); 20 MB on the routes that take a file (QA audit M2)
  app.use('*', sameOrigin({ origins: adminOrigin ? [adminOrigin] : ownOrigins({ env: process.env }), dev: !production }));
  /* the container's health check (deploy/docker-compose.yml): before the staff check, says nothing but up or down */
  app.get('/health', async (c) => { try { await db`select 1`; return c.json({ ok: true }); } catch { return c.json({ ok: false }, 503); } });
  const requireStaff = staffOnly(db, { secret, devLogin, adminOrigin, maxHours: sessionHours });
  app.use('*', (c, next) => c.req.method === 'POST' && c.req.path === stripeInvoiceWebhookPath ? next() : requireStaff(c, next));
  const r = app;

  // Codex: staff can read the cross-shop commission summary.
  r.get('/commission-report', (c) => as(db, c, async (tx) =>
    c.json(await commissionReport(tx, reportQuery(c.req.query())))));

  /* who is signed in to the back office */
  r.get('/me', (c) => as(db, c, async (tx) => {
    const [u] = await tx`select id, email, display_name from core.users where id = ${c.get('userId')}`;
    /* the payments taken before the booking fees were: their page is in the menu while there is any (booking-money.js) */
    const [{ old }] = c.get('staffRole') === 'admin' ? await tx`select exists (select 1 from pay.booking_checkouts p join booking.bookings b on b.id = p.booking_id where p.paid_at is not null and b.status in ('cancelled', 'returned', 'no_show')) as old` : [{ old: false }];
    return c.json({ user: u, role: c.get('staffRole'), oldMoney: old, signInMethod: c.get('signInMethod'), sessionEndsAt: c.get('sessionEndsAt') });
  }));

  /* what needs the team today */
  r.get('/overview', (c) => as(db, c, async (tx) => {
    /* the lines the team set (หลังบ้าน › ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน, 0061): sent back so the tiles say the same numbers */
    const st = await settingsOf(tx), late = st['admin.pickup_overdue_hours'], low = st['admin.low_review_score'], waiting = st['admin.question_waiting_days'];
    const [n] = await tx`select
      (select count(*) from shop.applications where status = 'new' and archived_at is null)::int as applications_new,
      (select count(*) from shop.shops where status = 'pending' and open_requested_at is not null and archived_at is null)::int as shops_to_open,
      (select count(*) from shop.change_requests where status = 'pending' and archived_at is null)::int as changes_to_review,
      (select count(*) from shop.shops where status = 'active' and archived_at is null)::int as shops_active,
      (select count(*) from shop.shops where status = 'suspended' and archived_at is null)::int as shops_suspended,
      (select count(*) from booking.bookings where not unconfirmed and rental_id is null and created_at > now() - interval '7 days')::int as bookings_week,
      (select count(*) from booking.bookings where status = 'cancelled' and not unconfirmed and rental_id is null and cancelled_at > now() - interval '7 days')::int as cancelled_week,
      (select count(*) from booking.bookings where status = 'confirmed' and rental_id is null and pick_at::date = current_date)::int as pickups_today,
      (select count(*) from booking.bookings where status = 'confirmed' and rental_id is null and pick_at < now() - make_interval(hours => ${late}))::int as pickups_overdue,
      (select count(*) from booking.bookings b where ${onTeamList(tx)})::int as returns_overdue,
      (select count(*) from booking.bookings where status = 'confirmed' and pms_status = 'conflict')::int as overbooked,
      (select count(*) from booking.bookings where status = 'confirmed' and pms_status = 'conflict' and overbooking_escalated_at is not null)::int as overbooked_late,
      (select count(*) from booking.reviews where status = 'published' and score < ${low} and created_at > now() - interval '30 days')::int as low_reviews,
      (select count(*) from shop.questions where status = 'open' and created_at < now() - make_interval(days => ${waiting}))::int as questions_waiting`;
    const recent = await tx`
      select a.id, a.action, a.entity_type, a.entity_id, a.reason, a.created_at, u.display_name as actor, s.name_th as shop
      from sys.audit_log a left join core.users u on u.id = a.actor_user_id left join shop.shops s on s.id = a.shop_id
      where a.program_name = 'api:admin' and a.action <> 'application.document.view' order by a.created_at desc limit 8`;   // views are in the history, not changes
    return c.json({ counts: n, recent, lines: { returnDays: TEAM_LIST_DAYS, overdueHours: late, lowScore: low, waitingDays: waiting } });
  }));

  /* ---------- shops that applied (the "ลงทะเบียนร้านเช่า" form) ---------- */
  r.get('/applications', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ status: z.enum(['new', 'contacted', 'needs_fix', 'approved', 'rejected', 'open', 'all']).default('open') }), c.req.query());
    const where = q.status === 'all' ? tx`true` : q.status === 'open' ? tx`a.status in ('new', 'contacted')` : tx`a.status = ${q.status}`;
    const rows = await tx`
      select a.id, a.shop_name, a.bike_count, a.phone, a.status, a.remark as staff_note, a.verified_at as handled_at, a.created_at,   -- the API keeps its names (0036)
             a.fix_items, a.review_message, a.reject_reasons, a.fix_due_at, a.resent_at,   -- the review sent to the applicant (0058)
            
             ci.name_th as city, u.display_name as applicant, u.email as applicant_email, h.display_name as handled_by,
             (select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'fileName', d.file_name, 'mime', d.mime, 'byteSize', d.byte_size, 'createdAt', d.created_at)
                                       order by array_position(array['id', 'business', 'insurance'], d.kind)), '[]'::json)
              from shop.application_documents d where d.application_id = a.id and d.archived_at is null) as documents
      from shop.applications a join catalog.cities ci on ci.id = a.city_id join core.users u on u.id = a.user_id
      left join core.users h on h.id = a.verified_by
      where a.archived_at is null and ${where} order by a.created_at ${q.status === 'open' ? tx`asc` : tx`desc`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from shop.applications a where a.archived_at is null and ${where}`;
    await choicesOf(tx);   // the reasons' words (catalog.choices 'reject_reason')
    return c.json({ applications: rows.map((a) => ({ ...a, rejectReasonTexts: reasonTexts(a.rejectReasons), documentsComplete: completeness(a.documents).complete, documentsMissing: completeness(a.documents).missing })),
      total, rejectReasons: rejectReasonsNow(), minBikes: (await settingsOf(tx))['new_shop.min_bikes'] });   // ค่าตั้งค่ากลาง › ค่าเริ่มต้นร้านใหม่ (0066)
  }));
  r.put('/applications/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ status: z.enum(['new', 'contacted', 'approved', 'rejected']), note: z.string().trim().max(1000).optional() }), await body(c));
    if (input.status === 'approved') adminRisky(c);   // approving makes a shop: an admin's (support notes and rejects)
    return as(db, c, async (tx) => {
      const [a] = await tx`select id, user_id, shop_name, city_id, phone, status, remark as staff_note, shop_id from shop.applications where id = ${id} and archived_at is null for update`;
      if (!a) fail(404, 'not_found');
      if (a.status === 'approved' && input.status !== 'approved') fail(409, 'already_approved');   // its shop exists: close the shop instead
      /* approving without the papers is allowed (the team may have seen them at the shop; the page asks first): the history says so */
      const papers = input.status === 'approved' && a.status !== 'approved' ? completeness(await documentsOf(tx, id)) : null;
      const [after] = await tx`update shop.applications set status = ${input.status}, remark = ${input.note ?? a.staffNote},
                                 verified_by = ${c.get('userId')}, verified_at = now() where id = ${id} returning id, status, remark as staff_note, verified_at as handled_at`;
      await audit(tx, c, { action: `application.${input.status}`, entityType: 'shop.applications', entityId: id,
        before: { status: a.status, staffNote: a.staffNote }, after: { status: after.status, staffNote: after.staffNote, ...(papers && { documents: papers }) },
        why: papers && !papers.complete ? `อนุมัติโดยเอกสารยังไม่ครบ ขาด: ${papers.missing.map((k) => KIND_NAMES[k]).join(', ')}` : null });
      let shop = null;
      if (input.status === 'approved' && !a.shopId) {
        shop = await createShop(tx, c, a);
        await tell(tx, a.userId, 'email.shop_application_approved', { shopName: a.shopName },
          { title: `อนุมัติ ${a.shopName} แล้ว`, body: 'ตั้งค่าร้านในเว็บสำหรับร้านเช่า แล้วส่งให้ทีมตรวจเพื่อเปิดร้าน', link: '/partner/', shopId: shop.id });
      }
      if (input.status === 'rejected' && a.status !== 'rejected') await tell(tx, a.userId, 'email.shop_application_rejected', { shopName: a.shopName });
      return c.json({ application: { ...after, shopId: shop?.id ?? a.shopId } });
    });
  });

  /* ---------- the papers an application came with (0021, lib/documents.js): listed, and opened one at a time ---------- */
  r.get('/applications/:id/documents', (c) => as(db, c, async (tx) => {
    const id = parse(uuid, c.req.param('id'));
    const [a] = await tx`select id, status from shop.applications where id = ${id} and archived_at is null`;
    if (!a) fail(404, 'not_found');
    const documents = await documentsOf(tx, id);
    return c.json({ documents, ...completeness(documents), status: a.status });
  }));
  /* the file itself, for the page to show in place (an image in the lightbox, a PDF in a dialog). Every view goes into
     the change history: who opened which paper of which application. Never cached, never run as a page. */
  r.get('/applications/:id/documents/:doc/file', (c) => as(db, c, async (tx) => {
    const id = parse(uuid, c.req.param('id')), docId = parse(uuid, c.req.param('doc'));
    const [d] = await tx`select d.id, d.kind, d.storage_key, d.mime, d.byte_size from shop.application_documents d join shop.applications a on a.id = d.application_id
                         where d.id = ${docId} and d.application_id = ${id} and d.archived_at is null and d.purged_at is null and a.archived_at is null`;
    if (!d || !PRIVATE_KEY.test(d.storageKey)) fail(404, 'not_found');
    const bytes = await storage.get(d.storageKey);
    if (!bytes) fail(404, 'file_missing');
    await audit(tx, c, { action: 'application.document.view', entityType: 'shop.application_documents', entityId: d.id,
      after: { applicationId: id, kind: d.kind, mime: d.mime } });
    const ext = d.storageKey.slice(d.storageKey.lastIndexOf('.') + 1);
    return c.body(bytes, 200, {
      'content-type': d.mime, 'content-length': String(bytes.length),
      /* a PDF is kept as sent and may carry script: opened by address it downloads, and the page's CSP sandboxes it
         (the back office shows it from a fetched copy, applications.js) (QA L12) */
      'content-disposition': `${d.mime === 'application/pdf' ? 'attachment' : 'inline'}; filename="${d.kind}.${ext}"`,
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
    });
  }));

  /* spam or a duplicate: out of every list (kept, archived, with the reason) */
  r.delete('/applications/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ reason }), await body(c));
    return as(db, c, async (tx) => {
      const [a] = await tx`update shop.applications set archived_at = now() where id = ${id} and archived_at is null returning id, status`;
      if (!a) fail(404, 'not_found');
      await audit(tx, c, { action: 'application.archive', entityType: 'shop.applications', entityId: id, before: { archived: false }, after: { archived: true }, why: input.reason });
      return c.json({ ok: true });
    });
  });

  /* ---------- shops: every shop, and suspending one (admins only) ---------- */
  r.get('/shops', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ status: z.enum(['active', 'suspended', 'pending', 'closing', 'closed', 'all']).default('all'), q: z.string().trim().max(80).optional(),
      business: z.enum(['submitted']).optional() }), c.req.query());
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, '\\$&')}%` : null;
    const where = tx`s.archived_at is null ${q.status === 'all' ? tx`` : tx`and s.status = ${q.status}`}
      ${like ? tx`and (s.name_th ilike ${like} or s.name_en ilike ${like} or s.slug ilike ${like} or s.phone ilike ${like})` : tx``}
      ${q.business ? tx`and ${partWaiting(tx)}` : tx``}`;
    const rows = await tx`
      select s.id, s.slug, s.name_th, s.name_en, s.status, s.phone, s.review_score, s.review_count, s.is_recommended, ci.name_th as city,
        (select u.email from shop.shop_members m join core.users u on u.id = m.user_id where m.shop_id = s.id and m.role = 'owner' and m.archived_at is null limit 1) as owner_email,
        (select count(*) from booking.bookings b where b.shop_id = s.id and b.rental_id is null and b.created_at > now() - interval '30 days')::int as bookings_30d,
        (select count(*) from shop.own_cancels(array[s.id], now() - interval '30 days'))::int as shop_cancels_30d,
        (select count(*) from booking.bookings b where b.shop_id = s.id and b.rental_id is null and b.status = 'confirmed' and b.pick_at > now())::int as upcoming,
        s.open_requested_at, s.review_note, s.created_at,
        ${partStatuses(tx)}
      from shop.shops s join catalog.cities ci on ci.id = s.city_id
      where ${where} order by s.open_requested_at is null, s.status <> 'suspended', s.status <> 'pending', s.name_th limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from shop.shops s where ${where}`;
    const [{ businessWaiting }] = await tx`select count(*)::int as business_waiting from shop.shops s where s.archived_at is null and ${partWaiting(tx)}`;
    return c.json({ shops: rows, total, businessWaiting });
  }));
  /* a new shop the owner has set up: everything it will show, and what is still missing */
  r.get('/shops/:id/setup', (c) => as(db, c, async (tx) => {
    const st = await setupOf(tx, parse(uuid, c.req.param('id')));
    if (!st) fail(404, 'not_found');
    const lines = await tx`select m.name as model_name, f.units, f.base_price_per_day from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
                           where f.shop_id = ${st.shop.id} and f.archived_at is null order by f.base_price_per_day`;
    const owners = await tx`select u.display_name, u.email, u.phone from shop.shop_members m join core.users u on u.id = m.user_id
                            where m.shop_id = ${st.shop.id} and m.archived_at is null`;
    return c.json({ ...st, lines, owners, photos: await photosOf(tx, st.shop.id, storage) });
  }));
  /* open it: in search from now on, and the owner hears about it */
  r.put('/shops/:id/open', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ reason }), await body(c));   // what the team checked, e.g. called the owner, papers seen
    return as(db, c, async (tx) => {
      const st = await setupOf(tx, id);
      if (!st) fail(404, 'not_found');
      if (st.shop.status !== 'pending') fail(409, 'not_pending', { status: st.shop.status });
      if (!st.ready) fail(409, 'not_ready', { missing: st.steps.filter((x) => !x.done).map((x) => x.key) });
      await tx`update shop.shops set status = 'active', listed_at = now(), verified_by = ${c.get('userId')}, verified_at = now(),
               open_requested_at = null, review_note = null where id = ${id}`;
      await audit(tx, c, { shopId: id, action: 'shop.open', entityType: 'shop.shops', entityId: id, before: { status: 'pending' }, after: { status: 'active' }, why: input.reason, risky: true });
      for (const o of await ownersOf(tx, id)) {
        await tell(tx, o.userId, 'email.shop_opened', { ...shopLang(st.shop), slug: st.shop.slug },
          { ...inShopsLanguage(st.shop, { th: (n) => ({ title: `${n} เปิดรับจองแล้ว`, body: 'ร้านของคุณขึ้นในผลค้นหาแล้ว' }), en: (n) => ({ title: `${n} is open for bookings`, body: 'Your shop is now in search results' }) }), link: '/partner/', shopId: id });
      }
      return c.json({ shop: { id, status: 'active' } });
    });
  });
  /* not yet: back to the owner with what to fix */
  r.put('/shops/:id/return', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ note: z.string().trim().min(5, 'note').max(1000) }), await body(c));
    return as(db, c, async (tx) => {
      const [s] = await tx`select status, name_th, name_en, language from shop.shops where id = ${id}`;
      if (!s) fail(404, 'not_found');
      if (s.status !== 'pending') fail(409, 'not_pending', { status: s.status });
      await tx`update shop.shops set open_requested_at = null, review_note = ${input.note} where id = ${id}`;
      await audit(tx, c, { shopId: id, action: 'shop.return', entityType: 'shop.shops', entityId: id, after: { reviewNote: input.note }, why: input.note });
      for (const o of await ownersOf(tx, id)) {
        await tell(tx, o.userId, 'email.shop_returned', { ...shopLang(s), note: input.note },
          { title: inShopsLanguage(s, { th: (n) => `ทีมงานขอให้แก้ไข ${n}`, en: (n) => `Our team asks for changes to ${n}` }), body: input.note.slice(0, 300), link: '/partner/', shopId: id });
      }
      return c.json({ shop: { id, status: 'pending' } });
    });
  });

  /* an approved shop that never took a booking and will not open (the owner changed their mind): out of every list */
  r.delete('/shops/:id', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ reason }), await body(c));
    return as(db, c, async (tx) => {
      const [s] = await tx`select status, (select count(*) from booking.bookings b where b.shop_id = shops.id)::int as bookings from shop.shops where id = ${id} and archived_at is null`;
      if (!s) fail(404, 'not_found');
      if (s.bookings > 0) fail(409, 'has_bookings', { bookings: s.bookings });   // suspend it instead
      await tx`update shop.shop_members set archived_at = now() where shop_id = ${id} and archived_at is null`;
      await tx`update shop.shops set archived_at = now() where id = ${id}`;
      await audit(tx, c, { shopId: id, action: 'shop.archive', entityType: 'shop.shops', entityId: id, before: { status: s.status }, after: { archived: true }, why: input.reason, risky: true });
      return c.json({ ok: true });
    });
  });

  r.put('/shops/:id/status', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ status: z.enum(['active', 'suspended']), reason }), await body(c));
    return as(db, c, async (tx) => {
      const [s] = await tx`select status, name_th, name_en, language from shop.shops where id = ${id} and archived_at is null`;
      if (!s) fail(404, 'not_found');
      if (!['active', 'suspended'].includes(s.status)) fail(409, 'not_changeable', { status: s.status });
      const before = { status: s.status }, off = input.status === 'suspended';
      const [after] = await tx`update shop.shops set status = ${input.status} where id = ${id} returning id, status`;
      await audit(tx, c, { shopId: id, action: off ? 'shop.suspend' : 'shop.reinstate', entityType: 'shop.shops', entityId: id,
        before, after: { status: after.status }, why: input.reason, risky: true });
      /* the shop hears about it: the whole team in the shop's bell, the owners by email too. The reason of a suspension
         is shown to the shop as the team typed it (also in the red bar on its site, 0039 app.my_shops) */
      if (s.status !== after.status) {
        const say = inShopsLanguage(s, { th: (n) => (off ? [`${n} ถูกระงับชั่วคราว`] : [`${n} เปิดรับจองอีกครั้งแล้ว`, 'ร้านกลับมาอยู่ในผลค้นหาและรับจองได้ตามปกติ']),
          en: (n) => (off ? [`${n} is suspended for now`] : [`${n} is open again`, 'Your shop is back in search and takes bookings as before']) });
        await tx`select shop.notify_team(${id}, 'system', ${say[0]}, ${off ? input.reason.slice(0, 300) : say[1]}, '/partner/#/overview', false)`;
        for (const o of await ownersOf(tx, id)) {
          await tell(tx, o.userId, off ? 'email.shop_suspended' : 'email.shop_reinstated', { ...shopLang(s), ...(off && { note: input.reason }) });
        }
      }
      return c.json({ shop: after });
    });
  });

  /* ---------- ธุรกิจและบัญชีรับเงิน (0053, 0079, lib/business.js): the team checks each part the owner sent on its own (who
     the shop is, its VAT registration against the ภ.พ.20, its payout account against the page of the bank book), then
     approves it or sends it back with what to fix. The account and the ภ.พ.20 are checked against the registered name
     and tax ID, so those are approved first. Every look at a file and every decision goes into the change history. ---------- */
  const PART_OF = { identity: identityOf, payout: payoutOf, vat: async (tx, id) => { const { open, inForce } = await vatOf(tx, id); return open || inForce; } };
  const PART_SAYS = {
    th: { identity: { yes: ['ข้อมูลผู้ประกอบการผ่านการตรวจแล้ว', 'ใช้ในเอกสารภาษีของร้าน'], no: 'ขอให้แก้ข้อมูลผู้ประกอบการ' },
      vat: { yes: ['ทะเบียน VAT ผ่านการตรวจแล้ว', 'ร้านออกใบกำกับภาษีให้ลูกค้าได้'], no: 'ขอให้แก้ข้อมูล VAT' },
      payout: { yes: ['บัญชีรับเงินผ่านการตรวจแล้ว', 'ใช้รับเงินค่าเช่าในรอบโอนถัดไป'], no: 'ขอให้แก้ข้อมูลบัญชีรับเงิน' } },
    en: { identity: { yes: ['Business details approved', 'They are used on your shop\'s tax papers'], no: 'Please check your business details' },
      vat: { yes: ['VAT registration approved', 'Your shop can issue tax invoices to customers'], no: 'Please check your VAT details' },
      payout: { yes: ['Payout account approved', 'It receives the rental money from the next payout'], no: 'Please check your payout account' } },
  };
  r.get('/shops/:id/business', (c) => as(db, c, async (tx) => {
    const id = parse(uuid, c.req.param('id'));
    const [s] = await tx`select id, name_th, status from shop.shops where id = ${id} and archived_at is null`;
    if (!s) fail(404, 'not_found');
    const all = forTeam(await businessOf(tx, id));
    const owners = await tx`select u.display_name, u.email, u.phone from shop.shop_members m join core.users u on u.id = m.user_id
                            where m.shop_id = ${id} and m.role = 'owner' and m.archived_at is null`;
    const history = await tx`select a.action, a.reason, a.created_at, coalesce(u.display_name, u.email) as actor
                             from sys.audit_log a left join core.users u on u.id = a.actor_user_id
                             where a.shop_id = ${id} and a.action like 'business.%' and a.action not like '%.view'
                             order by a.created_at desc limit 12`;
    await choicesOf(tx);
    return c.json({ ...all, bankName: all.payout?.bankCode ? nameNow('bank', all.payout.bankCode) : null, shop: s, owners, history });
  }));
  const paper = (path, part, find) => r.get(path, (c) => as(db, c, async (tx) => {
    const id = parse(uuid, c.req.param('id')), f = await find(tx, id);
    if (!f?.key || !PRIVATE_KEY.test(f.key)) fail(404, 'not_found');
    const bytes = await storage.get(f.key);
    if (!bytes) fail(404, 'file_missing');
    await audit(tx, c, { shopId: id, action: part === 'vat' ? 'business.vat.view' : 'business.book.view', entityType: PART_TABLE[part], entityId: f.id, after: { mime: f.mime, sha256: f.sha256 } });
    return c.body(bytes, 200, bookHeaders(f.mime, bytes.length, f.key, f.as));
  }));
  paper('/shops/:id/business/payout/book', 'payout', async (tx, id) => (payoutsOpen() ? bookFile(tx, id) : null));   // the account is on it
  paper('/shops/:id/business/vat/doc', 'vat', vatFile);
  r.put('/shops/:id/business/review', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    /* note: what was checked when approving (the change history wants it for risky work), what to fix when sending back */
    const input = parse(z.object({ part: z.enum(['identity', 'vat', 'payout']), decision: z.enum(['approve', 'reject']), note: z.string().trim().min(5, 'note').max(1000), version: z.number().int() }), await body(c));
    if (input.decision === 'approve') adminRisky(c);   // the account the shop's money goes to, and what it is checked against: an admin's (support sends back)
    return as(db, c, async (tx) => {
      const { part } = input;
      await holdParts(tx, id, part);   // an owner's change made at this moment is waited for, then seen below as 'changed'
      const before = await PART_OF[part](tx, id);
      if (!before) fail(404, 'not_found');
      if (before.status !== 'submitted') fail(409, 'not_submitted', { status: before.status });
      if (before.rowVersion !== input.version) fail(409, 'changed');   // the owner changed it while it was open here
      const ok = input.decision === 'approve';
      if (ok && part !== 'identity' && (await identityOf(tx, id))?.status !== 'approved') fail(409, 'identity_first');
      /* the new ภ.พ.20 takes the place of the one in force */
      if (ok && part === 'vat') await tx`update shop.vat_registrations set archived_at = now() where shop_id = ${id} and status = 'approved' and archived_at is null`;
      await tx`update ${tx(PART_TABLE[part])} set status = ${ok ? 'approved' : 'rejected'}, review_note = ${ok ? null : input.note},
               verified_by = ${c.get('userId')}, verified_at = now() where id = ${before.id}`;
      const after = await PART_OF[part](tx, id);
      const verb = ok ? 'approve' : 'reject';
      await audit(tx, c, { shopId: id, action: part === 'payout' ? `business.${verb}` : `business.${part}.${verb}`, entityType: PART_TABLE[part], entityId: before.id,
        before: pick(part, before), after: pick(part, after), why: input.note, risky: ok });
      const [s] = await tx`select name_th, name_en, language from shop.shops where id = ${id}`;
      const said = inShopsLanguage(s, PART_SAYS)[part], [title, bodyText] = ok ? said.yes : [said.no, input.note.slice(0, 300)];
      for (const o of await ownersOf(tx, id)) {
        await tell(tx, o.userId, ok ? 'email.business_approved' : 'email.business_returned', { ...shopLang(s), part, ...(!ok && { note: input.note }) },
          { title, body: bodyText, link: '/partner/#/business', shopId: id });
      }
      return c.json(forTeam(await businessOf(tx, id)));
    });
  });

  /* a photo that should not be on the site (a person's face, someone else's shop, an advert): hidden, with the reason */
  r.delete('/shops/:id/photos/:photo', async (c) => {
    const id = parse(uuid, c.req.param('id')), photo = parse(uuid, c.req.param('photo'));
    const input = parse(z.object({ reason }), await body(c));
    return as(db, c, async (tx) => {
      const [p] = await tx`update shop.shop_photos set archived_at = now() where id = ${photo} and shop_id = ${id} and archived_at is null returning id, media_id`;
      if (!p) fail(404, 'not_found');
      await audit(tx, c, { shopId: id, action: 'photo.hide', entityType: 'shop.shop_photos', entityId: photo, after: { hidden: true }, why: input.reason });
      return c.json({ ok: true });
    });
  });

  /* ---------- an open shop asks to change its name, area, address or place (0015) ---------- */
  const FIELD = { nameTh: 'ชื่อไทย', nameEn: 'ชื่ออังกฤษ', areaName: 'ย่าน', address: 'ที่อยู่', lat: 'ตำแหน่งบนแผนที่' };
  const FIELD_EN = { nameTh: 'Thai name', nameEn: 'English name', areaName: 'area', address: 'address', lat: 'map location' };
  const fieldsOf = (ch, en = false) => Object.keys(ch).filter((k) => k !== 'lng').map((k) => (en ? FIELD_EN : FIELD)[k] || k).join(', ');
  r.get('/changes', (c) => as(db, c, async (tx) => {
    const rows = await tx`
      select cr.id, cr.changes, cr.created_at, s.id as shop_id, s.slug, s.name_th, s.name_en, s.area_name, s.address,
             st_y(s.location::geometry) as lat, st_x(s.location::geometry) as lng, ci.name_th as city, u.display_name as asked_by
      from shop.change_requests cr join shop.shops s on s.id = cr.shop_id join catalog.cities ci on ci.id = s.city_id
      left join core.users u on u.id = cr.created_by
      where cr.status = 'pending' and cr.archived_at is null order by cr.created_at`;
    return c.json({ changes: rows });
  }));
  r.put('/changes/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().trim().max(1000).optional() }), await body(c));
    if (input.decision === 'rejected' && (input.note?.length ?? 0) < 5) fail(422, 'note_required');
    return as(db, c, async (tx) => {
      const [cr] = await tx`select cr.id, cr.shop_id, cr.changes, cr.status, s.name_th, s.name_en, s.area_name, s.address, s.language
                            from shop.change_requests cr join shop.shops s on s.id = cr.shop_id where cr.id = ${id} for update of cr`;
      if (!cr) fail(404, 'not_found');
      if (cr.status !== 'pending') fail(409, 'not_pending', { status: cr.status });
      const ch = cr.changes;
      if (input.decision === 'approved') {
        // the shop's link (slug) stays: links people saved and search engines know keep working
        await tx`update shop.shops set name_th = ${ch.nameTh ?? cr.nameTh}, name_en = ${ch.nameEn ?? cr.nameEn}, area_name = ${ch.areaName ?? cr.areaName},
                 address = ${ch.address ?? cr.address} where id = ${cr.shopId}`;
        if (ch.lat != null) await tx`update shop.shops set location = ${`POINT(${ch.lng} ${ch.lat})`}::geography where id = ${cr.shopId}`;
      }
      await tx`update shop.change_requests set status = ${input.decision}, remark = ${input.note || null}, verified_by = ${c.get('userId')}, verified_at = now() where id = ${id}`;
      await audit(tx, c, { shopId: cr.shopId, action: `shop.change_${input.decision === 'approved' ? 'approve' : 'reject'}`, entityType: 'shop.change_requests', entityId: id,
        before: { nameTh: cr.nameTh, nameEn: cr.nameEn, areaName: cr.areaName, address: cr.address }, after: ch, why: input.note || null });
      const shopName = ch.nameTh && input.decision === 'approved' ? ch.nameTh : cr.nameTh, fields = fieldsOf(ch);
      for (const o of await ownersOf(tx, cr.shopId)) {
        const [w] = await tx`select shop.notify_wants(${cr.shopId}, ${o.userId}, 'owner', 'change_result', 'email') as mail, shop.notify_wants(${cr.shopId}, ${o.userId}, 'owner', 'change_result', 'bell') as bell`;   // their settings (0060)
        const en = cr.language === 'en', name = en ? ((input.decision === 'approved' && ch.nameEn) || cr.nameEn || shopName) : shopName;
        await tell(tx, o.userId, `email.shop_change_${input.decision}`, { ...(en ? { lang: 'en' } : {}), shopName: name, fields: fieldsOf(ch, en), note: input.note || null },
          input.decision === 'approved'
            ? w.bell && { title: en ? `${name}: details updated` : `แก้ข้อมูล ${shopName} แล้ว`, body: en ? `Approved by our team: ${fieldsOf(ch, en)}` : `ทีมงานอนุมัติ: ${fields}`, link: '/partner/#/details', shopId: cr.shopId, event: 'change_result' }
            : w.bell && { title: en ? `${name}: details not changed yet` : `ยังแก้ข้อมูล ${shopName} ไม่ได้`, body: input.note.slice(0, 300), link: '/partner/#/details', shopId: cr.shopId, event: 'change_result' }, { mail: w.mail });
      }
      return c.json({ change: { id, status: input.decision } });
    });
  });

  /* ---------- bookings of every shop: search, and one in full with its history ---------- */
  r.get('/bookings', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ q: z.string().trim().max(80).optional(), shop: z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
      status: z.enum(['awaiting_payment', 'payment_expired', 'confirmed', 'picked_up', 'returned', 'cancelled', 'no_show', 'overdue', 'overbooked', 'return_overdue', 'all']).default('all') }), c.req.query());
    const text = q.q || '', digits = text.replace(/\D/g, '');
    const like = `%${text.replace(/[%_\\]/g, '\\$&')}%`;
    const match = !text ? tx`true` : tx`(b.ref_no like ${`${text}%`}
      or g.email ilike ${like} or (g.first_name || ' ' || g.last_name) ilike ${like} or (g.rider_first_name || ' ' || g.rider_last_name) ilike ${like}
      ${digits.length >= 4 ? tx`or regexp_replace(g.phone, '\\D', '', 'g') like ${`%${digits}%`}` : tx``})`;
    const where = tx`${match} ${q.shop ? tx`and s.slug = ${q.shop}` : tx``}
      ${q.status === 'all' ? tx`` : q.status === 'overdue' ? tx`and b.rental_id is null and b.status = 'confirmed' and b.pick_at < now() - make_interval(hours => ${(await settingsOf(tx))['admin.pickup_overdue_hours']})`
        : q.status === 'return_overdue' ? tx`and ${onTeamList(tx)}`
        : q.status === 'overbooked' ? tx`and b.status = 'confirmed' and b.pms_status = 'conflict'` : tx`and b.status = ${q.status}`}`;
    const rows = await tx`
      select b.ref_no, b.status, b.pick_at, b.return_at, b.rental_days, b.total_amount, b.created_at, s.slug as shop_slug, s.name_th as shop,
             (select f.ref_no from booking.bookings f where f.id = b.rental_id) as part_of,
             b.pms_status, b.overbooking_deadline, b.overbooking_escalated_at, b.cannot_supply_at, s.phone as shop_phone,
             g.first_name || ' ' || g.last_name as guest, g.email, g.phone, g.rider_first_name || ' ' || g.rider_last_name as rider
      from booking.bookings b join shop.shops s on s.id = b.shop_id left join booking.booking_guests g on g.booking_id = b.id
      where ${where} order by ${q.status === 'overbooked' ? tx`b.overbooking_deadline` : q.status === 'return_overdue' ? tx`b.return_at, b.id` : tx`b.created_at desc`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from booking.bookings b join shop.shops s on s.id = b.shop_id left join booking.booking_guests g on g.booking_id = b.id where ${where}`;
    return c.json({ bookings: rows, total });
  }));
  r.get('/bookings/:ref', (c) => as(db, c, async (tx) => {
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))}`);
    if (!b) fail(404, 'not_found');
    const events = await tx`select e.kind, e.actor_type, e.before, e.after, e.created_at,
        case when e.actor_type = 'platform' then (select coalesce(u.display_name, u.email) from core.users u where u.id = e.created_by) end as staff
      from booking.booking_events e where e.booking_id = ${b.id} order by e.created_at, e.id`;
    const [account] = await tx`select email, phone, display_name, archived_at is not null as closed from core.users where id = ${b.customerId}`;
    /* the team's notes and looks at the chat (0057), and what the side column needs to cancel or set a no-show */
    const [chat] = await tx`select count(*)::int as messages from msg.messages m join msg.threads t on t.id = m.thread_id
                            where t.shop_id = ${b.shopId} and t.customer_id = ${b.customerId}`;
    const [history] = await tx`select count(*)::int as bookings, count(*) filter (where status = 'no_show')::int as no_shows
                               from booking.bookings where customer_id = ${b.customerId} and rental_id is null and (not unconfirmed or id = ${b.id})`;
    /* the booking fee with its terms (0085), for the team only · null: booked before the fee */
    /* and what is owed back of it (0093): null: nothing */
    const [refund] = await tx`select amount, reason, created_at from booking.fee_refunds where booking_id = ${b.id}`;
    if (refund) refund.parts = await tx`select state, reason, sum(amount)::bigint as amount from pay.refund_items where booking_id = ${b.id} and fee_refund_id is not null group by state, reason order by state`;   // where it is by now (0122)
    /* new dates waiting for the rest of the fee, or that did (0095) */
    const dateChanges = await tx`select status, pick_at, return_at, rental_days, total_amount, due_amount, expires_at, paid_at, created_at from booking.date_changes where booking_id = ${b.id} order by created_at desc, id desc limit 20`;
    /* new dates with a lower fee, taken without the difference (0114): never in the events, which the shop can read */
    const feeKept = await tx`select paid_amount, fee_amount, kept_amount, pick_was, return_was, pick_at, return_at, created_at from booking.fee_kept where booking_id = ${b.id} order by created_at, id`;
    /* new dates with a lower fee, and the difference given back to the card (0142): each time, and where it is by now */
    const feePartRefunds = await tx`select id, paid_amount, fee_amount, amount, pick_was, return_was, pick_at, return_at, created_at,
        (select json_agg(json_build_object('state', i.state, 'reason', i.reason, 'amount', i.amount) order by i.state, i.id) from pay.refund_items i where i.part_refund_id = p.id) as parts
      from booking.fee_part_refunds p where booking_id = ${b.id} order by created_at, id`;
    /* more days asked for, and how each ended (0099); the ones agreed to are in booking.extension too */
    const extensions = await tx`select status, from_at, return_at, days, over_days, over_return_at, rent_amount, addons_amount, total_amount, created_at, ended_at from booking.extensions where booking_id = ${b.id} order by created_at desc, id desc limit 20`;
    /* recorded by our team for the shop (0087): one return for the whole rental, so a part of it says so too */
    const [byTeam] = await tx`select 1 from booking.team_returns where booking_id = ${b.rentalId ?? b.id} and archived_at is null`;
    return c.json({ booking: b, returnedByTeam: !!byTeam, dateChanges, feeKept, feePartRefunds, extensions, bookingFee: collected(await feeRow(tx, b.id)), feeRefund: refund ?? null, noShowHours: await settingNow(tx, 'booking.no_show_hours', 2), events, account: account ?? null, notes: await staffNotesOf(tx, b.id), chatMessages: chat.messages,
      customer: history, reasons: (await choicesOf(tx)).cancel_reason.filter((x) => !x.archived).map(({ code, nameTh, audiences }) => ({ code, name: nameTh, audiences })),
      now: new Date().toISOString() });
  }));

  /* ---------- reviews and questions: hiding what breaks the rules, showing again ---------- */
  r.get('/reviews', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ filter: z.enum(['low', 'hidden', 'all']).default('low') }), c.req.query());
    const low = (await settingsOf(tx))['admin.low_review_score'];
    const where = q.filter === 'hidden' ? tx`r.status = 'hidden'` : q.filter === 'low' ? tx`r.status = 'published' and r.score < ${low}` : tx`true`;
    const rows = await tx`
      select r.id, r.score, r.body, r.language, r.status, r.created_at, r.shop_reply, s.slug as shop_slug, s.name_th as shop,
             u.display_name as reviewer, b.ref_no
      from booking.reviews r join shop.shops s on s.id = r.shop_id join core.users u on u.id = r.customer_id join booking.bookings b on b.id = r.booking_id
      where ${where} order by r.created_at desc limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from booking.reviews r where ${where}`;
    return c.json({ reviews: rows, total });
  }));
  r.put('/reviews/:id/status', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ status: z.enum(['published', 'hidden']), reason }), await body(c));
    return as(db, c, async (tx) => {
      const [before] = await tx`select status, shop_id from booking.reviews where id = ${id}`;
      if (!before) fail(404, 'not_found');
      const [after] = await tx`update booking.reviews set status = ${input.status} where id = ${id} returning id, status`;   // the shop's score follows (0008)
      await audit(tx, c, { shopId: before.shopId, action: input.status === 'hidden' ? 'review.hide' : 'review.show', entityType: 'booking.reviews', entityId: id,
        before: { status: before.status }, after: { status: after.status }, why: input.reason });
      return c.json({ review: after });
    });
  });
  r.get('/questions', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ filter: z.enum(['open', 'hidden', 'all']).default('all') }), c.req.query());
    const where = q.filter === 'all' ? tx`true` : tx`q.status = ${q.filter}`;
    const rows = await tx`
      select q.id, q.body, q.language, q.status, q.answer, q.created_at, q.answered_at, s.slug as shop_slug, s.name_th as shop, u.display_name as asker
      from shop.questions q join shop.shops s on s.id = q.shop_id join core.users u on u.id = q.customer_id
      where ${where} order by q.created_at desc limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from shop.questions q where ${where}`;
    return c.json({ questions: rows, total });
  }));
  r.put('/questions/:id/status', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ hidden: z.boolean(), reason }), await body(c));
    return as(db, c, async (tx) => {
      const [before] = await tx`select status, shop_id, answer is not null as answered from shop.questions where id = ${id}`;
      if (!before) fail(404, 'not_found');
      const status = input.hidden ? 'hidden' : before.answered ? 'answered' : 'open';   // shown again: as it was before hiding
      const [after] = await tx`update shop.questions set status = ${status} where id = ${id} returning id, status`;
      await audit(tx, c, { shopId: before.shopId, action: input.hidden ? 'question.hide' : 'question.show', entityType: 'shop.questions', entityId: id,
        before: { status: before.status }, after: { status }, why: input.reason });
      return c.json({ question: after });
    });
  });

  /* ---------- the change history: every shop's and the team's ---------- */
  mountReports(r, { db, as });   // รายงาน: bookings by month and city, and the cancellations (reports.js, A11)
  mountAuditSearch(r, { db, as });   // ประวัติการแก้ไข: filters with counts and a search (audit-search.js, 0059)

  /* settings and the catalog (server/admin/master.js) */
  mountMaster(r, { db, as, audit, adminOnly, storage, tell, adminLink: adminOrigin ? `${adminOrigin}/admin/` : null });   // storage: a destination's cover photo (0076)
  mountContent(r, { db, as, audit, adminOnly, storage });   // คำถามที่พบบ่อย คู่มือจุดหมาย ผู้สนับสนุน โฆษณาของร้าน (content.js, 0063)
  mountChargeDrafts(r, { db, as, audit, adminOnly: adminRisky });
  mountBookingMoney(r, { db, as, audit, adminOnly: adminRisky, stripeFetch });
  mountInvoiceReceipts(r, { db, as, audit, adminOnly: adminRisky });
  mountApprovals(r, { db, as, adminOnly, adminRisky, secret });   // อนุมัติเงินออก: เจ้าของคนเดียว หรือ admin อื่น 2 คน (0123)
  mountTransfers(r, { db, as, audit, storage, adminOnly, adminRisky });   // ทีมงานโอนคืนเอง (0148)
  mountMoney(r, { db, as, adminOnly, adminRisky });   // เงินที่รอคนตัดสิน (0124)
  mountBooks(r, { db, as, adminOnly });   // เทียบยอด และเรื่องที่แจ้งทีมงาน (0125)
  mountRefunds(r, { db, as, adminOnly });   // เงินที่ต้องคืน: อ่านอย่างเดียว (0122)
  mountStripeInvoiceWebhook(r, { db, as, audit });
  /* customers and complaints (server/admin/customers.js, 0055) */
  mountCustomers(r, { db, as, audit, storage, tell, adminRisky });
  mountShopPage(r, { db, as, audit, tell, ownersOf, shopLang, storage, adminOnly });
  mountShopTextCheck(r, { db, as, audit, tell, ownersOf, shopLang });   // ข้อความที่มีช่องทางติดต่อ (lib/shop-text.js)
  mountShopSignals(r, { db, as, audit, tell, ownersOf, shopLang, adminRisky });   // สัญญาณร้าน (0097)
  mountShopBadges(r, { db, as, adminRisky });   // ป้ายร้านแนะนำ (0102)
  mountShopClose(r, { db, as, audit, adminOnly: adminRisky });   // ปิดร้านถาวร: ทันที หรือหยุดรับจองแล้วปิดเอง (0059)
  mountBookingActions(r, { db, as, audit, storage });   // ยกเลิกแทน ไม่มารับรถ บันทึกทีมงาน เปิดดูแชต (0057)
  /* tips shops write for the guide pages (server/admin/guides.js) */
  mountGuides(r, { db, as, audit });
  /* trips and activities shops sell, checked before they show (server/admin/tours.js) */
  mountTours(r, { db, as, audit, storage });
  /* หลังบ้าน › ก่อนเปิดใช้จริง: what is still missing before the site opens (server/admin/go-live.js, 0069) */
  mountGoLive(r, { db, as });
  /* the back office's own team: who may come in, and as what (server/admin/staff.js) */
  mountStaff(r, { db, as, audit, adminOnly: adminRisky, tell, adminLink: adminOrigin ? `${adminOrigin}/admin/` : null });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError(answerTrouble(log));
  return app;
}
