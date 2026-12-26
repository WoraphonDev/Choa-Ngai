/* หลังบ้าน › ร้านเช่า › หน้าร้าน (0058, docs/CONTENT-AUDIT.md A5 A6 A7, mockups A5 B · A6 C · A7 C in
   output/design/shop-page-commission-reject).
     GET    /shops/:id/page                  the shop in full: who and how to reach them, numbers of 30 days, what waits,
                                             the commission (base, the rate now, promos) and the history the team keeps
     POST   /shops/:id/notes                 { channel, body } a contact the team had with the shop; the shop never sees it
     PUT    /shops/:id/commission            { rate, reason, notify } the shop's base rate (percent), from now on (admins only, as the promos)
     POST   /shops/:id/commission-deals      { rate, startsOn, endsOn, reason, notify } a promo rate for some days, then
                                             back to the base rate by itself; promos of one shop never overlap
     DELETE /shops/:id/commission-deals/:d   { reason } a promo not started goes; one running ends yesterday
     POST   /applications/:id/review         { outcome: fix | reject, items?, reasons?, message?, dueDays?, note? }
                                             send an application back with what to fix (it stays open until the date), or
                                             turn it down with reasons; the applicant reads both in the email
   Bookings keep the rate they were made with (booking.bookings.commission_rate): shop.commission_now gives new ones the
   promo while it runs. Every change goes to sys.audit_log with its reason; the shop's owners get an email and the bell. */
import { z } from 'zod';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { reasonTexts, FIX_DAYS } from '../lib/application-review.js';
import { choicesOf, mustChoose, namesOf } from '../lib/choices.js';
import { photosOf } from '../lib/onboarding.js';
import { liveOf } from '../lib/shop-closing.js';
import { settingsOf } from '../lib/settings.js';
import { auditForTeam, partStatuses } from '../lib/business.js';
import { twoDecimals } from '../../src/percent.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const percent = z.number().min(0).max(50).refine(twoDecimals, 'two_decimals');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/* contact channels and close reasons: catalog.choices 'contact_channel', 'close_reason' (0062) */
const live = (all, list) => namesOf({ [list]: all[list].filter((x) => !x.archived) }, list);
/* what the history of a shop shows, besides the team's own notes */
const HISTORY = ['shop.create', 'shop.open', 'shop.return', 'shop.suspend', 'shop.reinstate', 'shop.archive', 'shop.signal_talk', 'shop.signal_warn', 'shop.badge_given', 'shop.badge_warned', 'shop.badge_cleared', 'shop.badge_ended', 'shop.badge_removed', 'shop.badge_allowed', 'shop.commission',
  'shop.commission_deal', 'shop.commission_deal_cancel', 'business.approve', 'business.reject', 'business.identity.approve', 'business.identity.reject', 'business.vat.approve', 'business.vat.reject', 'business.vat.end', 'photo.hide', 'shop.closing', 'shop.closing_cancel', 'shop.close', 'shop.reopen'];
const pct = (rate) => Math.round(Number(rate) * 10000) / 100;   // 0.1200 → 12

export function mountShopPage(r, { db, as, audit, tell, ownersOf, shopLang, storage, adminOnly }) {
  const shopOf = async (tx, c) => {
    const [s] = await tx`select id, slug, name_th, name_en, language, status, commission_rate from shop.shops
                         where id = ${parse(uuid, c.req.param('id'))} and archived_at is null`;
    if (!s) fail(404, 'not_found');
    return s;
  };
  /* the owners hear about a new rate: email in the shop's language, and the bell of the whole team */
  const tellRate = async (tx, s, payload, says) => {
    for (const o of await ownersOf(tx, s.id)) await tell(tx, o.userId, 'email.shop_commission_changed', { ...shopLang(s), ...payload });
    const [title, line] = inShopsLanguage(s, says);
    await tx`select shop.notify_team(${s.id}, 'system', ${title}, ${line.slice(0, 300)}, '/partner/#/overview', false)`;
  };
  const commissionOf = async (tx, id) => {
    const [{ now, today }] = await tx`select shop.commission_now(${id}) as now, (now() at time zone 'Asia/Bangkok')::date::text as today`;
    const deals = await tx`select d.id, d.rate, d.starts_on::text, d.ends_on::text, d.reason, d.created_at, d.archived_at, u.display_name as staff
                           from shop.commission_deals d left join core.users u on u.id = d.created_by
                           where d.shop_id = ${id} order by d.starts_on desc, d.created_at desc limit 20`;
    const changes = await tx`select a.before, a.after, a.reason, a.created_at, u.display_name as staff from sys.audit_log a
                             left join core.users u on u.id = a.actor_user_id
                             where a.shop_id = ${id} and a.action = 'shop.commission' order by a.created_at desc limit 20`;
    return { now: Number(now), today, deals: deals.map((d) => ({ ...d, rate: Number(d.rate) })), changes };
  };
  const notesOf = (tx, id) => tx`
    select * from (
      select n.id::text, 'note' as type, n.channel as action, n.body as text, null::jsonb as before, null::jsonb as after, n.created_at, u.display_name as staff
      from shop.contact_notes n left join core.users u on u.id = n.created_by where n.shop_id = ${id} and n.archived_at is null
      union all
      select a.id::text, 'change', a.action, a.reason, ${auditForTeam(tx, tx`a.before`)}, ${auditForTeam(tx, tx`a.after`)}, a.created_at, u.display_name   -- the payout account's steps are among them (A-0160)
      from sys.audit_log a left join core.users u on u.id = a.actor_user_id where a.shop_id = ${id} and a.action = any(${HISTORY})
    ) x order by created_at desc limit 100`;

  r.get('/shops/:id/page', (c) => as(db, c, async (tx) => {
    const id = parse(uuid, c.req.param('id'));
    const [shop] = await tx`
      select s.id, s.slug, s.name_th, s.name_en, s.status, s.phone, s.email, s.area_name, s.address, s.is_preferred, s.is_recommended, s.review_score, s.review_count,
             s.open_time, s.close_time, s.deposit_per_bike, s.created_at, s.listed_at, s.open_requested_at, s.review_note, s.commission_rate, s.language,
             s.closing_since, s.closes_on::text, s.closed_at, s.close_reason,
             ci.name_th as city,
             ${partStatuses(tx)}
      from shop.shops s join catalog.cities ci on ci.id = s.city_id where s.id = ${id} and s.archived_at is null`;
    if (!shop) fail(404, 'not_found');
    const owners = await tx`select u.id, u.display_name, u.email, u.phone, m.role from shop.shop_members m join core.users u on u.id = m.user_id
                            where m.shop_id = ${id} and m.archived_at is null order by m.role = 'owner' desc, m.created_at`;
    const [k] = await tx`
      select count(*) filter (where b.rental_id is null and b.created_at > now() - interval '30 days')::int as bookings,
             count(*) filter (where b.rental_id is null and b.created_at between now() - interval '60 days' and now() - interval '30 days')::int as bookings_before,
             coalesce(sum(b.total_amount) filter (where b.created_at > now() - interval '30 days' and b.status <> 'cancelled'), 0)::bigint as sales,
             coalesce(sum(b.commission_amount) filter (where b.created_at > now() - interval '30 days' and b.status <> 'cancelled'), 0)::bigint as commission,
             (select coalesce(sum(e.total_amount), 0) from booking.extensions e where e.shop_id = ${id} and e.status = 'accepted' and e.ended_at > now() - interval '30 days')::bigint as extended,   -- beside the sales (0099)
             (select count(*) from shop.own_cancels(array[${id}::uuid], now() - interval '30 days'))::int as shop_cancels,   -- as the badge counts them (0108)
             count(*) filter (where b.rental_id is null and b.status = 'confirmed' and b.pick_at > now())::int as upcoming,
             count(*) filter (where b.status = 'confirmed' and b.pms_status = 'conflict')::int as overbooked
      from booking.bookings b where b.shop_id = ${id} and not b.unconfirmed and not (b.rental_id is not null and b.status = 'returned' and b.returned_at is null)`;   // bookings, not bikes held for a payment that never came (0088)
    const [fleet] = await tx`select count(*)::int as models, coalesce(sum(units), 0)::int as units from shop.fleet_lines where shop_id = ${id} and archived_at is null`;
    const complaints = await tx`select ref_no, title, kind, status, due_at from booking.complaints where shop_id = ${id} and status <> 'closed' and archived_at is null order by due_at limit 5`;
    const expiring = await tx`select plate_no, plate_province, least(insurance_expires_on, tax_expires_on)::text as day,
                                     case when insurance_expires_on <= tax_expires_on then 'insurance' else 'tax' end as what
                              from shop.bikes where shop_id = ${id} and archived_at is null
                                and least(insurance_expires_on, tax_expires_on) <= current_date + 30 order by 3 limit 10`;
    const [{ notes }] = await tx`select count(*)::int as notes from shop.contact_notes where shop_id = ${id} and archived_at is null`;
    const [photo] = await photosOf(tx, id, storage);
    const all = await choicesOf(tx);
    k.cancelMax = (await settingsOf(tx))['admin.shop_cancel_max'];   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0066)
    return c.json({ shop: { ...shop, photo: photo?.src ?? null }, owners, kpi: k, fleet, complaints, expiring, notesCount: notes,
      commission: await commissionOf(tx, id), history: await notesOf(tx, id), channels: Object.keys(live(all, 'contact_channel')), channelNames: namesOf(all, 'contact_channel'),
      live: await liveOf(tx, id), closeReasons: live(all, 'close_reason') });
  }));

  r.post('/shops/:id/notes', async (c) => {
    const input = parse(z.object({ channel: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), body: z.string().trim().min(1).max(1000) }), await body(c));
    return as(db, c, async (tx) => {
      const s = await shopOf(tx, c);
      await mustChoose(tx, 'contact_channel', input.channel);
      const [n] = await tx`insert into shop.contact_notes (shop_id, channel, body) values (${s.id}, ${input.channel}, ${input.body}) returning id`;
      await audit(tx, c, { shopId: s.id, action: 'shop.note', entityType: 'shop.contact_notes', entityId: n.id, after: { channel: input.channel } });
      return c.json({ history: await notesOf(tx, s.id) }, 201);
    });
  });

  r.put('/shops/:id/commission', async (c) => {
    adminOnly(c); needFresh(c);   // a shop's commission is money: a recent sign-in (QA audit M3)   // money: admins only, like suspending a shop
    const input = parse(z.object({ rate: percent, reason, notify: z.boolean().default(true) }), await body(c));
    return as(db, c, async (tx) => {
      const s = await shopOf(tx, c);
      const before = pct(s.commissionRate);
      if (before === input.rate) fail(409, 'same_rate');
      await tx`update shop.shops set commission_rate = ${input.rate / 100} where id = ${s.id}`;
      await audit(tx, c, { shopId: s.id, action: 'shop.commission', entityType: 'shop.shops', entityId: s.id,
        before: { rate: before }, after: { rate: input.rate }, why: input.reason, risky: true });
      if (input.notify) await tellRate(tx, s, { kind: 'base', rate: input.rate, from: before, reason: input.reason },
        { th: () => [`ค่าคอมของร้านเปลี่ยนเป็น ${input.rate}%`, `ใช้กับการจองใหม่ตั้งแต่ตอนนี้ · ${input.reason}`], en: () => [`Your commission is now ${input.rate}%`, `For new bookings from now on · ${input.reason}`] });
      return c.json({ commission: await commissionOf(tx, s.id) });
    });
  });

  r.post('/shops/:id/commission-deals', async (c) => {
    adminOnly(c); needFresh(c);   // a shop's commission is money: a recent sign-in (QA audit M3)
    const input = parse(z.object({ rate: percent, startsOn: isoDay, endsOn: isoDay, reason, notify: z.boolean().default(true) }), await body(c));
    return as(db, c, async (tx) => {
      const s = await shopOf(tx, c);
      const [{ today, days }] = await tx`select (now() at time zone 'Asia/Bangkok')::date::text as today, (${input.endsOn}::date - ${input.startsOn}::date) as days`;
      if (input.startsOn < today) fail(422, 'starts_in_past');
      if (days < 0 || days > 365) fail(422, 'bad_range');
      const [clash] = await tx`select id, starts_on::text, ends_on::text from shop.commission_deals where shop_id = ${s.id} and archived_at is null
                               and daterange(starts_on, ends_on, '[]') && daterange(${input.startsOn}::date, ${input.endsOn}::date, '[]') limit 1`;
      if (clash) fail(409, 'deal_overlap', { startsOn: clash.startsOn, endsOn: clash.endsOn });
      const [d] = await tx`insert into shop.commission_deals (shop_id, rate, starts_on, ends_on, reason)
                           values (${s.id}, ${input.rate / 100}, ${input.startsOn}, ${input.endsOn}, ${input.reason}) returning id`;
      const base = pct(s.commissionRate);
      await audit(tx, c, { shopId: s.id, action: 'shop.commission_deal', entityType: 'shop.commission_deals', entityId: d.id,
        after: { rate: input.rate, base, startsOn: input.startsOn, endsOn: input.endsOn }, why: input.reason, risky: true });
      if (input.notify) await tellRate(tx, s, { kind: 'deal', rate: input.rate, from: base, startsOn: input.startsOn, endsOn: input.endsOn, reason: input.reason },
        { th: () => [`ค่าคอมโปร ${input.rate}% ${input.startsOn} ถึง ${input.endsOn}`, `แล้วกลับเป็น ${base}% เอง · ${input.reason}`], en: () => [`${input.rate}% commission from ${input.startsOn} to ${input.endsOn}`, `Then back to ${base}% by itself · ${input.reason}`] });
      return c.json({ commission: await commissionOf(tx, s.id) }, 201);
    });
  });

  r.delete('/shops/:id/commission-deals/:deal', async (c) => {
    adminOnly(c); needFresh(c);   // a shop's commission is money: a recent sign-in (QA audit M3)
    const input = parse(z.object({ reason }), await body(c));
    return as(db, c, async (tx) => {
      const s = await shopOf(tx, c);
      const [d] = await tx`select id, rate, starts_on::text, ends_on::text, (now() at time zone 'Asia/Bangkok')::date::text as today
                           from shop.commission_deals where id = ${parse(uuid, c.req.param('deal'))} and shop_id = ${s.id} and archived_at is null for update`;
      if (!d) fail(404, 'not_found');
      if (d.endsOn < d.today) fail(409, 'deal_over');
      const running = d.startsOn < d.today;   // started before today: today's bookings go back to the base rate
      if (running) await tx`update shop.commission_deals set ends_on = ${d.today}::date - 1 where id = ${d.id}`;
      else await tx`update shop.commission_deals set archived_at = now() where id = ${d.id}`;
      await audit(tx, c, { shopId: s.id, action: 'shop.commission_deal_cancel', entityType: 'shop.commission_deals', entityId: d.id,
        before: { rate: pct(d.rate), startsOn: d.startsOn, endsOn: d.endsOn }, after: running ? { endsOn: 'yesterday' } : { archived: true }, why: input.reason, risky: true });
      await tellRate(tx, s, { kind: 'deal_cancelled', rate: pct(s.commissionRate), from: pct(d.rate), startsOn: d.startsOn, endsOn: d.endsOn, reason: input.reason },
        { th: () => [`ยกเลิกค่าคอมโปร ${pct(d.rate)}%`, `การจองใหม่ใช้ ${pct(s.commissionRate)}% · ${input.reason}`], en: () => [`The ${pct(d.rate)}% commission promo has ended`, `New bookings use ${pct(s.commissionRate)}% · ${input.reason}`] });
      return c.json({ commission: await commissionOf(tx, s.id) });
    });
  });

  /* ---------- A7: send an application back to fix, or turn it down with reasons ---------- */
  r.post('/applications/:id/review', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.discriminatedUnion('outcome', [
      z.object({ outcome: z.literal('fix'), items: z.array(z.string().trim().min(3).max(200)).min(1).max(10),
        message: z.string().trim().max(1000).optional(), dueDays: z.union(FIX_DAYS.map((n) => z.literal(n))), note: z.string().trim().max(1000).optional() }),
      z.object({ outcome: z.literal('reject'), reasons: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,29}$/)).min(1).max(7),
        message: z.string().trim().max(1000).optional(), note: z.string().trim().max(1000).optional() }),
    ]), await body(c));
    if (input.outcome === 'reject' && input.reasons.includes('other') && !input.message) fail(422, 'message_required');
    return as(db, c, async (tx) => {
      if (input.outcome === 'reject') await mustChoose(tx, 'reject_reason', input.reasons);   // also warms the names reasonTexts reads
      const [a] = await tx`select id, user_id, shop_name, status, remark from shop.applications where id = ${id} and archived_at is null for update`;
      if (!a) fail(404, 'not_found');
      if (!['new', 'contacted'].includes(a.status)) fail(409, 'not_open', { status: a.status });
      const fix = input.outcome === 'fix';
      const [after] = await tx`
        update shop.applications set status = ${fix ? 'needs_fix' : 'rejected'},
          fix_items = ${fix ? input.items : null}, reject_reasons = ${fix ? null : [...new Set(input.reasons)]},
          review_message = ${input.message || null}, fix_due_at = ${fix ? tx`now() + make_interval(days => ${input.dueDays})` : null},
          remark = ${input.note ?? a.remark}, verified_by = ${c.get('userId')}, verified_at = now()
        where id = ${id} returning id, status, fix_items, reject_reasons, review_message, fix_due_at`;
      await audit(tx, c, { action: fix ? 'application.needs_fix' : 'application.rejected', entityType: 'shop.applications', entityId: id,
        before: { status: a.status }, after: { status: after.status, ...(fix ? { items: input.items, dueDays: input.dueDays } : { reasons: after.rejectReasons }) },
        why: input.message || null });
      if (fix) {
        await tell(tx, a.userId, 'email.shop_application_needs_fix', { shopName: a.shopName, items: input.items, message: input.message || null, dueAt: after.fixDueAt },
          { title: `ขอให้แก้ใบสมัคร ${a.shopName}`, body: input.items.join(' · ').slice(0, 300), link: '/partner/#/join' });
      } else {
        await tell(tx, a.userId, 'email.shop_application_rejected', { shopName: a.shopName, reasons: reasonTexts(after.rejectReasons), message: input.message || null },
          { title: `ผลการสมัคร ${a.shopName}`, body: reasonTexts(after.rejectReasons).join(' · ').slice(0, 300), link: '/partner/#/join' });
      }
      return c.json({ application: after });
    });
  });
}
