/* ลูกค้า and เรื่องร้องเรียน in the back office (0055, docs/CONTENT-AUDIT.md A2 + A3).
     GET  /customers                     everyone with an account: bookings, no-shows, cancellations, spent; search and filters
     GET  /customers/:id                 one customer: bookings at every shop, the block, team notes, complaints
     POST /customers/:id/block           { reason } — no new bookings anywhere (POST /api/bookings answers customer_blocked)
     POST /customers/:id/unblock         { reason }
     POST /customers/:id/notes           { body } — the team's own note, the customer never sees it
     POST /customers/:id/shop-sign-in/reset { reason } — an admin clears how the person signs in to the shop site (lost phone and
                                         backup codes): they start again with an emailed code (0084, lib/shop-sign-in.js)
     GET  /complaints                    the queue: open, mine, nobody on it yet, closed
     POST /complaints                    { bookingRef, raisedBy, kind, title, detail, amount } — the team opens it for whoever called
     GET  /complaints/:ref               the case with the booking's hand-over record (0054) as its evidence, and its timeline
     GET  /complaints/:ref/photos/:id    a hand-over photo of the case's booking
     PUT  /complaints/:ref               { status, assigneeId, rowVersion } — take it, hand it on, wait for someone
     POST /complaints/:ref/events        { kind: note|message, audience, body } — a message goes to the traveller or the shop by email
     POST /complaints/:ref/close         { outcome, outcomeAmount, outcomeNote } — both sides get the outcome by email
     POST /complaints/:ref/reopen        { reason }
   An outcome is recorded only: money goes back through คืนเงินและโอนให้ร้าน (booking-money.js), as before. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, ref, uuid } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { handoverOf, photosOf } from '../lib/handover.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { mustChoose } from '../lib/choices.js';
import { bookHeaders } from '../routes/partner-business.js';
import { settingsOf } from '../lib/settings.js';

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) });
const reason = z.string().trim().min(5).max(300);
const caseRef = z.string().regex(/^C-\d{4,9}$/);
/* complaint kinds: catalog.choices 'case_kind' (0062) · outcomes stay fixed: what each means for the money is below */
const OUTCOMES = ['shop_right', 'partial_refund', 'full_refund', 'customer_pays', 'withdrawn'];
const WITH_AMOUNT = ['partial_refund', 'full_refund', 'customer_pays'];
const like = (s) => `%${s.replace(/[%_\\]/g, '\\$&')}%`;

export function mountCustomers(r, { db, as, audit, storage, tell, adminRisky }) {
  /* ---------- customers ---------- */
  const stats = (tx) => tx`
    select count(*) filter (where not b.unconfirmed and b.rental_id is null)::int as bookings,   -- one never paid for is no booking of theirs (0088)
           count(*) filter (where b.status = 'no_show')::int as no_shows,
           count(*) filter (where b.status = 'cancelled' and not b.unconfirmed and b.rental_id is null)::int as cancelled,
           coalesce(sum(b.total_amount) filter (where b.status in ('confirmed', 'picked_up', 'returned') and not (b.rental_id is not null and b.status = 'returned' and b.returned_at is null)), 0)::bigint as spent,
           max(b.pick_at) filter (where not b.unconfirmed) as last_pick_at`;
  r.get('/customers', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ q: z.string().trim().max(80).optional(), filter: z.enum(['all', 'noshow', 'case', 'blocked']).default('all') }), c.req.query());
    const text = q.q || '', digits = text.replace(/\D/g, '');
    const match = !text ? tx`true` : /^\d{4}\.\d{3}\.\d{3}$/.test(text)
      ? tx`u.id in (select customer_id from booking.bookings where ref_no = ${text})`
      : tx`(u.email ilike ${like(text)} or u.display_name ilike ${like(text)} or (coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) ilike ${like(text)}
            ${digits.length >= 4 ? tx`or regexp_replace(coalesce(u.phone, ''), '\\D', '', 'g') like ${`%${digits}%`}` : tx``})`;
    const filter = q.filter === 'noshow' ? tx`s.no_shows > 0` : q.filter === 'blocked' ? tx`k.id is not null`
      : q.filter === 'case' ? tx`exists (select 1 from booking.complaints x where x.customer_id = u.id and x.status <> 'closed' and x.archived_at is null)` : tx`true`;
    const from = tx`from core.users u
      cross join lateral (${stats(tx)} from booking.bookings b where b.customer_id = u.id) s
      left join core.customer_blocks k on k.user_id = u.id and k.lifted_at is null and k.archived_at is null
      where u.archived_at is null and not exists (select 1 from core.platform_staff p where p.user_id = u.id and p.archived_at is null)
        and ${match} and ${filter}`;
    const rows = await tx`
      select u.id, u.display_name, u.email, u.phone, u.country_code, u.created_at, s.*, k.id is not null as blocked,
             (select count(*)::int from booking.complaints x where x.customer_id = u.id and x.status <> 'closed' and x.archived_at is null) as open_cases
      ${from} order by s.last_pick_at desc nulls last, u.created_at desc limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total ${from}`;
    const noShowDays = (await settingsOf(tx))['admin.no_show_days'];   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0061)
    const [kpi] = q.offset ? [null] : await tx`
      with s as (select u.id, u.created_at, count(b.*) as n, count(b.*) filter (where b.status = 'no_show' and b.pick_at > now() - make_interval(days => ${noShowDays})) as ns
                 from core.users u left join booking.bookings b on b.customer_id = u.id and not b.unconfirmed
                 where u.archived_at is null and not exists (select 1 from core.platform_staff p where p.user_id = u.id and p.archived_at is null) group by u.id, u.created_at)
      select count(*)::int as customers, count(*) filter (where n >= 2)::int as repeat, count(*) filter (where ns > 0)::int as no_show_90,
             count(*) filter (where ns >= 2)::int as no_show_twice,
             (select count(*)::int from core.customer_blocks where lifted_at is null and archived_at is null) as blocked,
             count(*) filter (where created_at > now() - interval '30 days')::int as new_30 from s`;
    return c.json({ customers: rows.map((x) => ({ ...x, spent: Number(x.spent) })), total, kpi: kpi && { ...kpi, noShowDays } });
  }));

  const customerOf = async (tx, id) => {
    const [u] = await tx`select id, display_name, first_name, last_name, email, phone, country_code, language, created_at from core.users where id = ${id} and archived_at is null`;
    if (!u) fail(404, 'not_found');
    return u;
  };
  /* how they sign in to the shop site, for someone who works for a shop or has set it up: { shops, set, passkeys, app }, else null */
  const shopSignInOf = async (tx, id) => {
    const shops = await tx`select s.name_th as name, m.role from shop.shop_members m join shop.shops s on s.id = m.shop_id where m.user_id = ${id} and m.archived_at is null order by s.name_th`;
    const [x] = await tx`select a."shopTwoFactorEnabled" as set, (select count(*) from auth."shopPasskey" k where k."userId" = a.id)::int as passkeys,
                                exists (select 1 from auth."shopTwoFactor" t where t."userId" = a.id and t.verified) as app from auth."user" a where a.id = ${String(id)}`;
    return shops.length || x?.set ? { shops, set: !!x?.set || x?.passkeys > 0, passkeys: x?.passkeys ?? 0, app: !!x?.app } : null;
  };
  r.get('/customers/:id', (c) => as(db, c, async (tx) => {
    const u = await customerOf(tx, parse(uuid, c.req.param('id')));
    const [[s], bookings, blocks, notes, cases, [lic], signIn] = await Promise.all([
      tx`${stats(tx)} from booking.bookings b where b.customer_id = ${u.id}`,
      tx`select b.ref_no, b.status, b.pick_at, b.return_at, b.rental_days, b.total_amount, s.name_th as shop,
                (select string_agg(m.name, ', ' order by m.name) from booking.booking_items i join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = b.id) as models
         from booking.bookings b join shop.shops s on s.id = b.shop_id where b.customer_id = ${u.id} and b.rental_id is null order by b.pick_at desc limit 8`,
      tx`select k.id, k.reason, k.blocked_at, k.lifted_at, k.lift_reason, bu.display_name as blocked_by, lu.display_name as lifted_by
         from core.customer_blocks k left join core.users bu on bu.id = k.blocked_by left join core.users lu on lu.id = k.lifted_by
         where k.user_id = ${u.id} and k.archived_at is null order by k.blocked_at desc`,
      tx`select n.id, n.body, n.created_at, a.display_name as author from core.customer_notes n left join core.users a on a.id = n.created_by
         where n.user_id = ${u.id} and n.archived_at is null order by n.created_at desc limit 50`,
      tx`select x.ref_no, x.title, x.status, x.created_at, s.name_th as shop from booking.complaints x join shop.shops s on s.id = x.shop_id
         where x.customer_id = ${u.id} and x.archived_at is null order by x.created_at desc`,
      tx`select g.licence_type from booking.booking_guests g join booking.bookings b on b.id = g.booking_id where b.customer_id = ${u.id} order by g.created_at desc limit 1`,
      shopSignInOf(tx, u.id),
    ]);
    return c.json({ customer: { ...u, licenceType: lic?.licenceType ?? null, ...s, spent: Number(s.spent) }, bookings, blocks, notes, complaints: cases, shopSignIn: signIn });
  }));

  /* someone of a shop with neither their phone nor a backup code left: an admin, once sure who is asking, clears their ways
     in to the shop site and signs them out there. The next sign-in there is their first again. Risky: a reason, a sign-in in
     the last 10 minutes, the history, and an email to the account's owner */
  r.post('/customers/:id/shop-sign-in/reset', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id')), why = parse(z.object({ reason }), await body(c)).reason;
    if (id === c.get('userId')) fail(409, 'self');   // another admin does it, as with the team's own access (staff.js)
    return as(db, c, async (tx) => {
      const u = await customerOf(tx, id), before = await shopSignInOf(tx, id);
      if (!before?.set) fail(409, 'shop_sign_in_not_set');
      const [gone] = await tx`select * from auth.reset_shop_sign_in(${id})`;
      await audit(tx, c, { action: 'shop.sign_in_reset', entityType: 'core.users', entityId: id, before: { passkeys: gone.passkeys, app: gone.app }, after: { passkeys: 0, app: false }, why, risky: true });
      await tell(tx, id, 'email.shop_sign_in', { what: 'reset', lang: u.language === 'en' ? 'en' : 'th' });
      return c.json({ ok: true, shopSignIn: await shopSignInOf(tx, id) });
    });
  });

  r.post('/customers/:id/block', async (c) => {
    const id = parse(uuid, c.req.param('id')), why = parse(z.object({ reason }), await body(c)).reason;
    needFresh(c);   // stops a person booking anywhere: a sign-in in the last 10 minutes (QA audit L4)
    return as(db, c, async (tx) => {
      await customerOf(tx, id);
      const [staff] = await tx`select 1 from core.platform_staff where user_id = ${id} and archived_at is null`;
      if (staff) fail(422, 'is_staff');
      const [k] = await tx`insert into core.customer_blocks (user_id, reason) values (${id}, ${why})
                           on conflict (user_id) where lifted_at is null and archived_at is null do nothing returning id, blocked_at`;
      if (!k) fail(409, 'already_blocked');
      await audit(tx, c, { action: 'customer.block', entityType: 'core.users', entityId: id, after: { blocked: true }, why, risky: true });
      return c.json({ block: k }, 201);
    });
  });
  r.post('/customers/:id/unblock', async (c) => {
    const id = parse(uuid, c.req.param('id')), why = parse(z.object({ reason }), await body(c)).reason;
    return as(db, c, async (tx) => {
      const [k] = await tx`update core.customer_blocks set lifted_at = now(), lifted_by = app.user_id(), lift_reason = ${why}
                           where user_id = ${id} and lifted_at is null and archived_at is null returning id`;
      if (!k) fail(409, 'not_blocked');
      await audit(tx, c, { action: 'customer.unblock', entityType: 'core.users', entityId: id, before: { blocked: true }, after: { blocked: false }, why });
      return c.json({ ok: true });
    });
  });
  r.post('/customers/:id/notes', async (c) => {
    const id = parse(uuid, c.req.param('id')), text = parse(z.object({ body: z.string().trim().min(1).max(1000) }), await body(c)).body;
    return as(db, c, async (tx) => {
      await customerOf(tx, id);
      const [n] = await tx`insert into core.customer_notes (user_id, body) values (${id}, ${text}) returning id, body, created_at`;
      return c.json({ note: n }, 201);
    });
  });

  /* ---------- complaints ---------- */
  const caseOf = async (tx, refNo) => {
    const [x] = await tx`
      select x.*, b.ref_no as booking_ref, b.status as booking_status, b.pick_at, b.return_at, b.rental_days, b.total_amount, b.deposit_amount,
             s.name_th as shop, s.slug as shop_slug, s.phone as shop_phone, s.email as shop_email, s.language as shop_language,
             g.first_name || ' ' || g.last_name as customer, g.email as customer_email, g.phone as customer_phone, u.country_code, u.language as customer_language,
             a.display_name as assignee
      from booking.complaints x join booking.bookings b on b.id = x.booking_id join shop.shops s on s.id = x.shop_id
        left join booking.booking_guests g on g.booking_id = b.id left join core.users u on u.id = x.customer_id left join core.users a on a.id = x.assignee_id
      where x.ref_no = ${parse(caseRef, refNo)} and x.archived_at is null`;
    if (!x) fail(404, 'not_found');
    return x;
  };
  const event = (tx, id, e) => tx`insert into booking.complaint_events (complaint_id, kind, audience, body, before, after)
    values (${id}, ${e.kind}, ${e.audience || 'team'}, ${e.body ?? null}, ${e.before ? tx.json(e.before) : null}, ${e.after ? tx.json(e.after) : null})`;
  /* an email to the traveller or to the shop (its address and its owners and managers) */
  const mail = async (tx, x, audience, payload) => {
    const base = { ref: x.refNo, bookingRef: x.bookingRef, title: x.title, shop: x.shop, audience, ...payload };
    if (audience === 'customer') {
      if (x.customerEmail) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
        values ('email.complaint_update', 'booking.complaints', ${x.id}, ${tx.json({ to: x.customerEmail, lang: x.customerLanguage === 'th' ? 'th' : 'en', ...base })})`;
      return;
    }
    const team = await tx`select u.email from shop.shop_members m join core.users u on u.id = m.user_id
                          where m.shop_id = ${x.shopId} and m.role in ('owner', 'manager') and m.archived_at is null and u.email is not null`;
    for (const to of new Set([x.shopEmail, ...team.map((t) => t.email)].filter(Boolean))) {
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
        values ('email.complaint_update', 'booking.complaints', ${x.id}, ${tx.json({ to, lang: x.shopLanguage === 'en' ? 'en' : 'th', ...base })})`;
    }
  };

  r.get('/complaints', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ q: z.string().trim().max(80).optional(), filter: z.enum(['open', 'mine', 'unassigned', 'closed', 'all']).default('open') }), c.req.query());
    const text = q.q || '';
    const match = !text ? tx`true` : tx`(x.ref_no ilike ${like(text)} or b.ref_no like ${`${text}%`} or x.title ilike ${like(text)} or s.name_th ilike ${like(text)}
      or (g.first_name || ' ' || g.last_name) ilike ${like(text)} or g.email ilike ${like(text)})`;
    const filter = { open: tx`x.status <> 'closed'`, mine: tx`x.status <> 'closed' and x.assignee_id = app.user_id()`, unassigned: tx`x.status <> 'closed' and x.assignee_id is null`,
      closed: tx`x.status = 'closed'`, all: tx`true` }[q.filter];
    const from = tx`from booking.complaints x join booking.bookings b on b.id = x.booking_id join shop.shops s on s.id = x.shop_id
      left join booking.booking_guests g on g.booking_id = b.id left join core.users a on a.id = x.assignee_id
      where x.archived_at is null and ${filter} and ${match}`;
    const rows = await tx`select x.ref_no, x.kind, x.title, x.raised_by, x.amount, x.status, x.due_at, x.created_at, x.closed_at, x.outcome, x.outcome_amount,
                                 b.ref_no as booking_ref, s.name_th as shop, g.first_name || ' ' || g.last_name as customer, a.display_name as assignee
                          ${from} order by ${q.filter === 'closed' ? tx`x.closed_at desc` : tx`x.due_at`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total ${from}`;
    const [kpi] = q.offset ? [null] : await tx`
      select count(*) filter (where status <> 'closed')::int as open, count(*) filter (where status <> 'closed' and assignee_id is null)::int as unassigned,
             count(*) filter (where status <> 'closed' and assignee_id = app.user_id())::int as mine,
             count(*) filter (where status <> 'closed' and due_at < now())::int as overdue,
             count(*) filter (where status = 'closed' and closed_at > now() - interval '30 days')::int as closed_30,
             coalesce(avg(extract(epoch from closed_at - created_at) / 86400) filter (where status = 'closed' and closed_at > now() - interval '30 days'), 0)::float8 as days_30,
             coalesce(sum(outcome_amount) filter (where outcome in ('partial_refund', 'full_refund') and closed_at > now() - interval '30 days'), 0)::bigint as refunded_30
      from booking.complaints where archived_at is null`;
    const dueDays = (await settingsOf(tx))['admin.complaint_due_days'];   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0066)
    return c.json({ complaints: rows, total, kpi: kpi && { ...kpi, refunded30: Number(kpi.refunded30), dueDays } });
  }));

  const OpenIn = z.object({ bookingRef: ref, raisedBy: z.enum(['customer', 'shop']), kind: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), title: z.string().trim().min(3).max(120),
    detail: z.string().trim().min(5).max(2000), amount: z.number().int().min(0).max(100_000_000).nullable().optional() });
  r.post('/complaints', async (c) => {
    const input = parse(OpenIn, await body(c));
    return as(db, c, async (tx) => {
      await mustChoose(tx, 'case_kind', input.kind);
      const [b] = await tx`select id, shop_id, customer_id from booking.bookings where ref_no = ${input.bookingRef}`;
      if (!b) fail(404, 'booking_not_found');
      const due = (await settingsOf(tx))['admin.complaint_due_days'];   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0066)
      const [x] = await tx`insert into booking.complaints (booking_id, shop_id, customer_id, raised_by, kind, title, detail, amount, assignee_id, status, due_at)
        values (${b.id}, ${b.shopId}, ${b.customerId}, ${input.raisedBy}, ${input.kind}, ${input.title}, ${input.detail}, ${input.amount ?? null}, app.user_id(), 'in_review',
                now() + make_interval(days => ${due}))
        returning id, ref_no`;
      await event(tx, x.id, { kind: 'opened', body: input.detail, after: { raisedBy: input.raisedBy, kind: input.kind } });
      await audit(tx, c, { shopId: b.shopId, action: 'complaint.open', entityType: 'booking.complaints', entityId: x.id, after: { ref: x.refNo, booking: input.bookingRef, kind: input.kind } });
      return c.json({ complaint: { refNo: x.refNo } }, 201);
    });
  });

  r.get('/complaints/:ref', (c) => as(db, c, async (tx) => {
    const x = await caseOf(tx, c.req.param('ref'));
    const [handover, photos, events, staff, others] = await Promise.all([
      handoverOf(tx, x.bookingId), photosOf(tx, x.bookingId),
      tx`select e.id, e.kind, e.audience, e.body, e.before, e.after, e.created_at, u.display_name as author
         from booking.complaint_events e left join core.users u on u.id = e.created_by where e.complaint_id = ${x.id} and e.archived_at is null order by e.created_at desc`,
      tx`select p.user_id as id, u.display_name as name from core.platform_staff p join core.users u on u.id = p.user_id where p.archived_at is null order by u.display_name`,
      tx`select count(*)::int as n from booking.complaints where customer_id = ${x.customerId} and id <> ${x.id} and archived_at is null`,
    ]);
    const { customerEmail, shopEmail, ...shown } = x;
    return c.json({ complaint: { ...shown, amount: x.amount == null ? null : Number(x.amount), outcomeAmount: x.outcomeAmount == null ? null : Number(x.outcomeAmount),
      customerEmail, otherCases: others[0].n }, handover, photos, events, staff });
  }));

  r.get('/complaints/:ref/photos/:id', (c) => as(db, c, async (tx) => {
    const x = await caseOf(tx, c.req.param('ref'));
    const [p] = await tx`select file_key, file_mime from booking.handover_photos where id = ${parse(uuid, c.req.param('id'))} and booking_id = ${x.bookingId}`;
    if (!p || !PRIVATE_KEY.test(p.fileKey) || !storage) fail(404, 'not_found');
    const bytes = await storage.get(p.fileKey);
    if (!bytes) fail(404, 'file_missing');
    return c.body(bytes, 200, { ...bookHeaders(p.fileMime, bytes.length, p.fileKey), 'content-disposition': p.fileMime === 'application/pdf' ? 'attachment' : 'inline' });
  }));

  const ChangeIn = z.object({ status: z.enum(['in_review', 'waiting_shop', 'waiting_customer']).optional(), assigneeId: uuid.nullable().optional(), rowVersion: z.number().int() });
  r.put('/complaints/:ref', async (c) => {
    const input = parse(ChangeIn, await body(c));
    return as(db, c, async (tx) => {
      const x = await caseOf(tx, c.req.param('ref'));
      if (x.rowVersion !== input.rowVersion) fail(409, 'changed_by_someone_else', { rowVersion: x.rowVersion });
      if (x.status === 'closed') fail(409, 'closed');
      if (input.assigneeId) {
        const [s] = await tx`select 1 from core.platform_staff where user_id = ${input.assigneeId} and archived_at is null`;
        if (!s) fail(422, 'not_staff');
      }
      const status = input.status ?? (x.status === 'new' && input.assigneeId ? 'in_review' : x.status);
      const assignee = input.assigneeId === undefined ? x.assigneeId : input.assigneeId;
      const [after] = await tx`update booking.complaints set status = ${status}, assignee_id = ${assignee} where id = ${x.id} returning status, assignee_id, row_version`;
      if (status !== x.status) await event(tx, x.id, { kind: 'status', before: { status: x.status }, after: { status } });
      if (assignee !== x.assigneeId) await event(tx, x.id, { kind: 'assign', before: { assigneeId: x.assigneeId }, after: { assigneeId: assignee } });
      await audit(tx, c, { shopId: x.shopId, action: 'complaint.update', entityType: 'booking.complaints', entityId: x.id,
        before: { status: x.status, assigneeId: x.assigneeId }, after: { status, assigneeId: assignee } });
      return c.json({ complaint: after });
    });
  });

  const EventIn = z.object({ kind: z.enum(['note', 'message']), audience: z.enum(['team', 'customer', 'shop']).default('team'), body: z.string().trim().min(1).max(2000) })
    .refine((e) => (e.kind === 'note') === (e.audience === 'team'), 'audience');
  r.post('/complaints/:ref/events', async (c) => {
    const input = parse(EventIn, await body(c));
    return as(db, c, async (tx) => {
      const x = await caseOf(tx, c.req.param('ref'));
      await event(tx, x.id, input);
      if (input.kind === 'message') await mail(tx, x, input.audience, { kind: 'message', message: input.body });
      if (x.status === 'new') await tx`update booking.complaints set status = 'in_review', assignee_id = coalesce(assignee_id, app.user_id()) where id = ${x.id}`;
      return c.json({ ok: true }, 201);
    });
  });

  const CloseIn = z.object({ outcome: z.enum(OUTCOMES), outcomeAmount: z.number().int().min(0).max(100_000_000).nullable().optional(), outcomeNote: z.string().trim().min(5).max(500) })
    .refine((v) => WITH_AMOUNT.includes(v.outcome) === (v.outcomeAmount != null), 'outcomeAmount');
  r.post('/complaints/:ref/close', async (c) => {
    const input = parse(CloseIn, await body(c));
    return as(db, c, async (tx) => {
      const x = await caseOf(tx, c.req.param('ref'));
      if (x.status === 'closed') fail(409, 'closed');
      await tx`update booking.complaints set status = 'closed', outcome = ${input.outcome}, outcome_amount = ${input.outcomeAmount ?? null}, outcome_note = ${input.outcomeNote},
                 closed_at = now(), closed_by = app.user_id(), assignee_id = coalesce(assignee_id, app.user_id()) where id = ${x.id}`;
      await event(tx, x.id, { kind: 'closed', body: input.outcomeNote, before: { status: x.status }, after: { outcome: input.outcome, amount: input.outcomeAmount ?? null } });
      for (const who of ['customer', 'shop']) await mail(tx, x, who, { kind: 'closed', outcome: input.outcome, amount: input.outcomeAmount ?? null, message: input.outcomeNote });
      await audit(tx, c, { shopId: x.shopId, action: 'complaint.close', entityType: 'booking.complaints', entityId: x.id,
        before: { status: x.status }, after: { outcome: input.outcome, amount: input.outcomeAmount ?? null }, why: input.outcomeNote, risky: WITH_AMOUNT.includes(input.outcome) });
      return c.json({ ok: true });
    });
  });
  r.post('/complaints/:ref/reopen', async (c) => {
    const why = parse(z.object({ reason }), await body(c)).reason;
    return as(db, c, async (tx) => {
      const x = await caseOf(tx, c.req.param('ref'));
      if (x.status !== 'closed') fail(409, 'not_closed');
      await tx`update booking.complaints set status = 'in_review', outcome = null, outcome_amount = null, outcome_note = null, closed_at = null, closed_by = null,
                 due_at = now() + make_interval(days => ${(await settingsOf(tx))['admin.complaint_due_days']}) where id = ${x.id}`;
      await event(tx, x.id, { kind: 'reopened', body: why, before: { outcome: x.outcome } });
      await audit(tx, c, { shopId: x.shopId, action: 'complaint.reopen', entityType: 'booking.complaints', entityId: x.id, before: { outcome: x.outcome }, why });
      return c.json({ ok: true });
    });
  });
}
