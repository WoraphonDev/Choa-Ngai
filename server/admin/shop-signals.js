/* หลังบ้าน › สัญญาณร้าน (KickRent spec 3.8, 0097): what may show a shop taking its bookings outside the site, for the team to
   look into. Two numbers a shop, over the last 90 days, worked out when the page is opened:
     contacts   its messages that had a phone, LINE, email or link hidden because the traveller had no confirmed booking
                with it (lib/chat.js). One a message, however much was in it. Not a Google Maps link, nor a link hidden after
                paying. What its automatic answers sent is told beside it (auto), not counted: a traveller's question sends those
     cancelled  of the bookings confirmed in those days, how many the traveller cancelled in the free time, as a share of them,
                beside the median of every shop with a booking. Not when the shop had no bike, not when moved to another
                shop, and not when they booked this shop again within 24 hours of cancelling, before or after (the site
                itself tells them to book anew for fewer days)
   It is for the team alone, never shows what was hidden (only a booking number, or the chat's when there is none), punishes
   nobody and moves no shop in the search. What the team does about it is theirs, step by step, each with its reason in the history:
     GET  /shop-signals              { days, median, shops: [{ id, slug, nameTh, city, status, contacts, auto, booked, cancelled, share, step }] }
     GET  /shop-signals/:id          { shop, messages: [{ at, ref | chat, auto }], cancellations: [{ at, ref }], steps }
     POST /shop-signals/:id/steps    { step: talk | warn | badge, reason } · warn: its owners get the reason by email and bell ·
                                     badge: takes the badge ร้านแนะนำ off (admins, lib/shop-badge.js removeBadge)
   Suspending is the shop page's own button (PUT /shops/:id/status), and shows here as a step too. */
import { z } from 'zod';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { removeBadge } from '../lib/shop-badge.js';

export const DAYS = 90, REBOOK_HOURS = 24;
const ACTION = { talk: 'shop.signal_talk', warn: 'shop.signal_warn' };
const STEPS = [...Object.values(ACTION), 'shop.badge_removed', 'shop.badge_allowed', 'shop.suspend', 'shop.reinstate'];
const StepIn = z.object({ step: z.enum(['talk', 'warn', 'badge']), reason: z.string().trim().min(5, 'reason').max(300) });

const LISTED = (tx) => tx`s.archived_at is null and s.status not in ('pending', 'closed')`;
/* m: msg.messages */
const HIDDEN = (tx) => tx`m.sender_type in ('shop', 'auto_reply') and m.contact_open = false and m.hidden_kinds && array['phone', 'account', 'email', 'link']
  and m.created_at > now() - make_interval(days => ${DAYS})`;
/* the bookings confirmed in those days, and whether each counts as cancelled: confirmed when its fee was paid, or when it was made (before the fee, or moved here) */
const BOOKED = (tx) => tx`
  select b.id, b.shop_id, b.ref_no, b.cancelled_at,
         (b.status = 'cancelled' and b.cancelled_by = 'guest' and b.cancelled_at <= b.free_cancel_until
          and b.moved_to_booking_id is null and b.cannot_supply_at is null and b.overbooking_escalated_at is null
          and not exists (select from booking.bookings a where a.customer_id = b.customer_id and a.shop_id = b.shop_id and a.id <> b.id and not a.unconfirmed and a.rental_id is null
                            and a.created_at between b.cancelled_at - make_interval(hours => ${REBOOK_HOURS}) and b.cancelled_at + make_interval(hours => ${REBOOK_HOURS})
                            and (a.cancelled_at is null or a.cancelled_at > b.cancelled_at))) is true as counts
  from booking.bookings b left join booking.booking_fees f on f.booking_id = b.id
  where not b.unconfirmed and b.rental_id is null and b.archived_at is null and coalesce(f.paid_at, b.created_at) > now() - make_interval(days => ${DAYS})`;

const stepsOf = (tx, id) => tx`
  select a.id::text, a.action, a.reason, a.created_at, coalesce(u.display_name, u.email) as staff from sys.audit_log a left join core.users u on u.id = a.actor_user_id
  where a.shop_id = ${id} and a.action = any(${STEPS}) order by a.created_at desc, a.id desc limit 50`;

export function mountShopSignals(r, { db, as, audit, tell, ownersOf, shopLang, adminRisky, onQueued = () => {} }) {
  r.get('/shop-signals', (c) => as(db, c, async (tx) => {
    const rows = await tx`
      with said as (select m.shop_id, count(*) filter (where m.sender_type = 'shop')::int as contacts, count(*) filter (where m.sender_type = 'auto_reply')::int as auto
                    from msg.messages m where ${HIDDEN(tx)} group by m.shop_id),
           b as (${BOOKED(tx)}), taken as (select shop_id, count(*)::int as booked, count(*) filter (where counts)::int as cancelled from b group by shop_id),
           middle as (select percentile_cont(0.5) within group (order by taken.cancelled::float / taken.booked) as median
                      from taken join shop.shops s on s.id = taken.shop_id where ${LISTED(tx)})
      select s.id, s.slug, s.name_th, ci.name_th as city, s.status, coalesce(said.contacts, 0) as contacts, coalesce(said.auto, 0) as auto,
             coalesce(taken.booked, 0) as booked, coalesce(taken.cancelled, 0) as cancelled, taken.cancelled::float / taken.booked as share,
             (select median from middle) as median,
             (select jsonb_build_object('action', a.action, 'at', a.created_at) from sys.audit_log a where a.shop_id = s.id and a.action = any(${STEPS}) order by a.created_at desc, a.id desc limit 1) as step
      from shop.shops s join catalog.cities ci on ci.id = s.city_id left join said on said.shop_id = s.id left join taken on taken.shop_id = s.id
      where ${LISTED(tx)}
      order by contacts desc, share desc nulls last, s.name_th`;
    return c.json({ days: DAYS, median: rows[0]?.median ?? null, shops: rows.map(({ median, ...s }) => s) });
  }));

  const shopOf = async (tx, c) => (await tx`select id, slug, name_th, name_en, language, status, is_recommended from shop.shops where id = ${parse(uuid, c.req.param('id'))} and archived_at is null`)[0] || fail(404, 'not_found');
  r.get('/shop-signals/:id', (c) => as(db, c, async (tx) => {
    const shop = await shopOf(tx, c);
    /* the booking the two of them had by then, if any: the latest made before the message */
    const messages = await tx`
      select m.created_at as at, m.sender_type = 'auto_reply' as auto, b.ref_no as ref, case when b.id is null then t.id end as chat
      from msg.messages m join msg.threads t on t.id = m.thread_id
      left join lateral (select b.id, b.ref_no from booking.bookings b where b.shop_id = t.shop_id and b.customer_id = t.customer_id and b.created_at <= m.created_at
                         order by b.id = t.booking_id desc nulls last, b.created_at desc limit 1) b on true
      where m.shop_id = ${shop.id} and ${HIDDEN(tx)} order by m.created_at desc, m.id desc limit 200`;
    const cancellations = await tx`with b as (${BOOKED(tx)}) select ref_no as ref, cancelled_at as at from b where shop_id = ${shop.id} and counts order by cancelled_at desc limit 200`;
    return c.json({ shop: { id: shop.id, slug: shop.slug, nameTh: shop.nameTh, status: shop.status, isRecommended: shop.isRecommended }, days: DAYS, messages, cancellations, steps: await stepsOf(tx, shop.id) });
  }));

  r.post('/shop-signals/:id/steps', async (c) => {
    const { step, reason } = parse(StepIn, await body(c));
    if (step === 'badge') adminRisky(c);
    const res = await as(db, c, async (tx) => {
      const s = await shopOf(tx, c);
      if (step === 'badge') {
        const did = await removeBadge(tx, s.id, reason, c.get('userId'));
        if (did.already) fail(409, 'badge_already_removed');
        return c.json({ steps: await stepsOf(tx, s.id) }, 201);
      }
      if (step === 'warn') {
        const owners = await ownersOf(tx, s.id);
        if (!owners.length) fail(409, 'no_owner');
        for (const o of owners) await tell(tx, o.userId, 'email.shop_warned', { ...shopLang(s), reason }, { title: inShopsLanguage(s, { th: 'คำเตือนจากทีมงาน', en: 'A warning from our team' }), body: reason, link: '/partner/#/overview', shopId: s.id });
      }
      await audit(tx, c, { shopId: s.id, action: ACTION[step], entityType: 'shop.shops', entityId: s.id, why: reason, risky: step === 'warn' });
      return c.json({ steps: await stepsOf(tx, s.id) }, 201);
    });
    onQueued();
    return res;
  });
}
