/* หลังบ้าน › ประวัติการแก้ไข: search sys.audit_log (0059, docs/CONTENT-AUDIT.md A9 B, mockup output/design/close-shop-audit-search).
     GET /audit ? who=team,shop,customer,system  shops=<uuid>,…  kinds=booking,…  since=today|7|30|all  risky=1  q=text
                  limit offset
   → { entries, total, facets: { who, kinds, since, risky, shops } }
   Each facet counts with every other filter on and its own off, so the counts say what a click would give.
   q looks in what the row says: the shop, who did it, the reason, the ids, the before and after, and the booking's or
   the complaint's number. who and kinds are sys.audit_who / sys.audit_kind (0059). */
import { z } from 'zod';
import { auditForTeam } from '../lib/business.js';
import { parse } from '../lib/http.js';

const list = (re) => z.string().max(2000).optional().transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []))
  .pipe(z.array(z.string().regex(re)).max(20));
const WHO = ['team', 'shop', 'customer', 'system'];
const KINDS = ['booking', 'fleet', 'shop', 'commission', 'status', 'money', 'complaint', 'content', 'application', 'team'];
const AuditQ = z.object({
  who: list(new RegExp(`^(${WHO.join('|')})$`)),
  kinds: list(new RegExp(`^(${KINDS.join('|')})$`)),
  shops: list(/^[0-9a-f-]{36}$/i),
  since: z.enum(['today', '7', '30', 'all']).default('all'),
  risky: z.enum(['0', '1']).default('0'),
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

export function mountAuditSearch(r, { db, as }) {
  r.get('/audit', (c) => as(db, c, async (tx) => {
    const q = parse(AuditQ, c.req.query());
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, '\\$&')}%` : null;
    const from = {
      today: tx`(date_trunc('day', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok')`,
      7: tx`now() - interval '7 days'`, 30: tx`now() - interval '30 days'`, all: null,
    };
    /* every filter but one: the facet of that one */
    const cond = {
      who: q.who.length ? tx`x.w = any(${q.who})` : null,
      kinds: q.kinds.length ? tx`x.k = any(${q.kinds})` : null,
      shops: q.shops.length ? tx`x.shop_id = any(${q.shops}::uuid[])` : null,
      since: from[q.since] ? tx`x.created_at >= ${from[q.since]}` : null,
      risky: q.risky === '1' ? tx`x.risk = 'risky'` : null,
    };
    const where = (but) => Object.entries(cond).filter(([k, f]) => f && k !== but).reduce((acc, [, f]) => tx`${acc} and ${f}`, tx`true`);
    const was = auditForTeam(tx, tx`a.before`), now = auditForTeam(tx, tx`a.after`);   // nor found by an account's number while it is not shown
    const [row] = await tx`
      with x as materialized (
        select a.id, a.shop_id, a.action, a.entity_type, a.entity_id, a.risk, ${was} as before, ${now} as after, a.reason, a.program_name, a.created_at,
               sys.audit_kind(a.action) as k, sys.audit_who(a.program_name, a.entity_type) as w,
               u.display_name as actor, s.name_th as shop, bk.ref_no as booking_ref, cp.ref_no as case_ref, coalesce(st.name_th, pu.display_name, pu.email) as about, st.value_type = 'money' as money   -- a setting kept in satang
        from sys.audit_log a
        left join core.users u on u.id = a.actor_user_id
        left join shop.shops s on s.id = a.shop_id
        left join booking.bookings bk on a.entity_type = 'booking.bookings' and bk.id::text = a.entity_id
        left join sys.settings st on a.entity_type = 'sys.settings' and st.key = a.entity_id
        left join core.users pu on a.entity_type = 'core.platform_staff' and pu.id::text = a.entity_id   -- whose account it is
        left join booking.complaints cp on a.entity_type = 'booking.complaints' and cp.id::text = a.entity_id
        ${like ? tx`where (s.name_th ilike ${like} or s.name_en ilike ${like} or u.display_name ilike ${like} or a.reason ilike ${like}
                    or a.entity_id ilike ${like} or bk.ref_no ilike ${like} or cp.ref_no ilike ${like} or a.action ilike ${like} or st.name_th ilike ${like}
                    or (${was})::text ilike ${like} or (${now})::text ilike ${like})` : tx``}
      )
      select
        (select coalesce(json_agg(e order by e.created_at desc, e.id desc), '[]') from (
           select x.id, x.shop_id, x.action, x.entity_type, x.entity_id, x.risk,
                  case when x.action = 'staff.owner_set' then jsonb_build_object('owner', (select coalesce(u.display_name, u.email) from core.users u where u.id::text = x.before ->> 'owner')) else x.before end as before,
                  case when x.action = 'staff.owner_set' then jsonb_build_object('owner', x.about) else x.after end as after, x.reason,   -- the owner by name x.program_name, x.created_at,
                  x.k as kind, x.w as who, x.actor, x.shop, x.booking_ref, x.case_ref, x.about, x.money
           from x where ${where()} order by x.created_at desc, x.id desc limit ${q.limit} offset ${q.offset}) e) as entries,
        (select count(*) from x where ${where()})::int as total,
        (select coalesce(json_object_agg(w, n), '{}') from (select x.w, count(*) as n from x where ${where('who')} group by x.w) t) as who,
        (select coalesce(json_object_agg(k, n), '{}') from (select x.k, count(*) as n from x where ${where('kinds')} group by x.k) t) as kinds,
        (select json_build_object('today', count(*) filter (where x.created_at >= ${from.today}), '7', count(*) filter (where x.created_at >= ${from[7]}),
                                  '30', count(*) filter (where x.created_at >= ${from[30]}), 'all', count(*)) from x where ${where('since')}) as since,
        (select count(*) from x where ${where('risky')} and x.risk = 'risky')::int as risky,
        (select coalesce(json_agg(t order by t.n desc, t.name), '[]') from (
           select x.shop_id as id, min(x.shop) as name, count(*)::int as n from x where ${where('shops')} and x.shop_id is not null
           group by x.shop_id order by (x.shop_id = any(${q.shops}::uuid[])) desc, count(*) desc limit ${6 + q.shops.length}) t) as shops`;
    /* json_agg skips the camelCase transform: name the keys the way the rest of the API does */
    const camel = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase()), v]));
    return c.json({ entries: row.entries.map(camel), total: row.total,
      facets: { who: row.who, kinds: row.kinds, since: row.since, risky: row.risky, shops: row.shops } });
  }));
}
