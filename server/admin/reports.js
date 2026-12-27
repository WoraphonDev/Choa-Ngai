/* หลังบ้าน › รายงาน (docs/CONTENT-AUDIT.md A11; mockup output/design/reports: A, with B's cancellations as a second tab).
     GET /reports ? range=3|6|12|year  city=<uuid>
   → { range: { from, to, prevFrom, prevTo }, cities, totals, previous, months, byCity (each with fees: { collected, refunds, net, pulled }, baht), cancel: { who, noShow, noticeDays, shops } }
   What counts:
   - a booking is one that was paid for: holds the payment never came for (cancelled by the platform with no team event)
     are left out, and so are bookings still awaiting payment;
   - each booking counts in the month it was made (Thai time), cancelled or not; the value and the commission are of the
     bookings that were not cancelled, in baht;
   - the previous period is as long and ends as many months before (the same days a year ago for "year").
   The booking fee (0085) is counted apart from the rent (KickRent 3.4): what came in, what is owed back (booking.fee_refunds,
   0093: not sent yet) and what is left, each by the day it happened, so a month that is over does not change: the fee when it
   was paid, the difference for new dates when that was (booking.date_changes), what is owed back when it was written down, all
   of it (booking.fee_refunds) or the part that new dates made too much (booking.fee_part_refunds, 0142). Also what the team gave back outside the rules, the day it
   went (its bank transfer too), and what a bank took back, the day we heard; the same money once (pay.money_back, 0153). pulled: how much of refunds the banks took.
   A booking moved to another shop took its fee along, and both rows still say it was paid: the money is counted where it was
   paid, once. Added up, what came in less those parts is the paid_amount of the last one in its line. A booking from before the fee has none.
   Who cancelled: guest (by themselves), moved (the shop had no bike, the traveller moved to another shop), shop, team.
   A no-show is not a cancellation and is counted on its own. */
import { z } from 'zod';
import { parse } from '../lib/http.js';

const ReportQ = z.object({
  range: z.enum(['3', '6', '12', 'year']).default('12'),
  city: z.string().uuid().optional(),
});

export function mountReports(r, { db, as }) {
  r.get('/reports', (c) => as(db, c, async (tx) => {
    const q = parse(ReportQ, c.req.query());
    const back = q.range === 'year' ? 12 : Number(q.range);
    const start = q.range === 'year' ? tx`date_trunc('year', now() at time zone 'Asia/Bangkok')` : tx`date_trunc('month', now() at time zone 'Asia/Bangkok') - ${`${back - 1} months`}::interval`;
    const [range] = await tx`select (${start}) at time zone 'Asia/Bangkok' as from, now() as to,
                                    ((${start}) - ${`${back} months`}::interval) at time zone 'Asia/Bangkok' as prev_from, now() - ${`${back} months`}::interval as prev_to`;
    const city = q.city ? tx`and s.city_id = ${q.city}` : tx``;
    /* the bookings of the report, with what the report needs of each */
    const rows = (from, to) => tx`
      select b.id, b.shop_id, s.city_id, b.status, b.cancelled_by, b.moved_to_booking_id, b.created_at, b.cancelled_at, b.pick_at,
             b.total_amount, b.commission_amount, b.rental_id is null as rental   -- days past the free ones add to the money, not to the count (0100)
      from booking.bookings b join shop.shops s on s.id = b.shop_id
      where b.archived_at is null and not b.unconfirmed and b.status <> 'awaiting_payment' and b.created_at >= ${from} and b.created_at < ${to} ${city}
        and not (b.rental_id is not null and b.status in ('returned', 'cancelled') and b.returned_at is null)   -- never begun, or cancelled: neither
        and not (b.status = 'cancelled' and b.cancelled_by = 'platform'
                 and not exists (select 1 from booking.booking_events e where e.booking_id = b.id and e.kind = 'cancelled' and e.actor_type = 'platform'))`;
    const sum = (from, to) => tx`
      select count(*) filter (where rental)::int as bookings, count(*) filter (where status = 'cancelled')::int as cancelled,
             count(*) filter (where status = 'no_show')::int as no_show,
             coalesce(sum(total_amount) filter (where status <> 'cancelled'), 0) / 100 as value,
             coalesce(sum(commission_amount) filter (where status <> 'cancelled'), 0) / 100 as commission
      from (${rows(from, to)}) x`;
    /* paid_amount grows with each difference paid and goes down with each part given back: what the first payment was is what is left without either. A booking something
       was moved to has its paid_at and amount copied from the one before (booking.move_fee), so only its own differences count */
    const money = (from, to) => tx`
      select m.at, s.city_id, m.paid, m.back, m.pulled from (
        select f.booking_id, f.paid_at as at, f.paid_amount - coalesce((select sum(d.due_amount) from booking.date_changes d where d.booking_id = f.booking_id and d.status = 'paid'), 0)
               + coalesce((select sum(p.amount) from booking.fee_part_refunds p where p.booking_id = f.booking_id), 0) as paid, 0::numeric as back, 0::numeric as pulled
        from booking.booking_fees f where f.paid_at is not null and not exists (select 1 from booking.bookings o where o.moved_to_booking_id = f.booking_id)
        union all select d.booking_id, d.paid_at, d.due_amount, 0, 0 from booking.date_changes d where d.status = 'paid'
        union all select k.booking_id, k.at, 0, k.amount, k.pulled from pay.money_back k) m
      join booking.bookings b on b.id = m.booking_id join shop.shops s on s.id = b.shop_id
      where m.at >= ${from} and m.at < ${to} and b.archived_at is null ${city}`;
    const FEES = tx`coalesce(sum(paid), 0) / 100 as collected, coalesce(sum(back), 0) / 100 as refunds, coalesce(sum(paid - back), 0) / 100 as net, coalesce(sum(pulled), 0) / 100 as pulled`;
    const feesOf = (r) => ({ collected: Number(r?.collected ?? 0), refunds: Number(r?.refunds ?? 0), net: Number(r?.net ?? 0), ...(Number(r?.pulled ?? 0) && { pulled: Number(r.pulled) }) });
    const [[fees], [feesBefore], feeMonths, feeCities] = await Promise.all([
      tx`select ${FEES} from (${money(range.from, range.to)}) x`, tx`select ${FEES} from (${money(range.prevFrom, range.prevTo)}) x`,
      tx`select to_char(at at time zone 'Asia/Bangkok', 'YYYY-MM') as month, ${FEES} from (${money(range.from, range.to)}) x group by 1`,
      tx`select city_id as id, ${FEES} from (${money(range.from, range.to)}) x group by 1`]);
    const [[totals], [previous]] = await Promise.all([sum(range.from, range.to), sum(range.prevFrom, range.prevTo)]);
    const months = await tx`
      select to_char(m, 'YYYY-MM') as month, count(x.id) filter (where x.rental)::int as bookings, count(x.id) filter (where x.status = 'cancelled')::int as cancelled,
             coalesce(sum(x.total_amount) filter (where x.status <> 'cancelled'), 0) / 100 as value
      from generate_series((${start})::date, (now() at time zone 'Asia/Bangkok')::date, interval '1 month') m
      left join (${rows(range.from, range.to)}) x on date_trunc('month', x.created_at at time zone 'Asia/Bangkok') = m
      group by m order by m`;
    const byCity = await tx`
      select ci.id, ci.name_th, ci.name_en,
             (select count(*) from shop.shops s2 where s2.city_id = ci.id and s2.status = 'active' and s2.archived_at is null)::int as shops,
             count(x.id) filter (where x.rental)::int as bookings, count(x.id) filter (where x.status = 'cancelled')::int as cancelled,
             coalesce(sum(x.total_amount) filter (where x.status <> 'cancelled'), 0) / 100 as value
      from catalog.cities ci left join (${rows(range.from, range.to)}) x on x.city_id = ci.id
      where x.id is not null or ci.id = any(${feeCities.map((f) => f.id)}::uuid[])   /* money may come in for a booking made before the range */
      group by ci.id order by count(x.id) filter (where x.rental) desc, ci.name_th`;
    const [cancel] = await tx`
      select count(*) filter (where status = 'cancelled' and moved_to_booking_id is null and cancelled_by = 'guest')::int as guest,
             count(*) filter (where status = 'cancelled' and moved_to_booking_id is not null and cancelled_by is distinct from 'shop')::int as moved,
             count(*) filter (where status = 'cancelled' and cancelled_by = 'shop')::int as shop,
             count(*) filter (where status = 'cancelled' and moved_to_booking_id is null and (cancelled_by = 'platform' or cancelled_by is null))::int as team,
             count(*) filter (where status = 'no_show')::int as no_show,
             round((avg(extract(epoch from pick_at - cancelled_at)) filter (where status = 'cancelled' and cancelled_by = 'guest' and moved_to_booking_id is null
                                                                             and cancelled_at < pick_at) / 86400)::numeric, 1) as notice_days
      from (${rows(range.from, range.to)}) x`;
    /* the shops that cancelled most themselves, with how much of their bookings that is */
    const shops = await tx`
      select s.id, s.name_th, ci.name_th as city, count(*) filter (where x.status = 'cancelled' and x.cancelled_by = 'shop')::int as cancelled,
             count(*) filter (where x.rental)::int as bookings
      from (${rows(range.from, range.to)}) x join shop.shops s on s.id = x.shop_id left join catalog.cities ci on ci.id = s.city_id
      group by s.id, ci.name_th having count(*) filter (where x.status = 'cancelled' and x.cancelled_by = 'shop') > 0
      order by 4 desc, 5 desc limit 5`;
    const cities = await tx`select ci.id, ci.name_th from catalog.cities ci where ci.archived_at is null
                              and exists (select 1 from shop.shops s where s.city_id = ci.id and s.archived_at is null) order by ci.name_th`;
    const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
    return c.json({
      range, cities, totals: { ...num(totals), fees: feesOf(fees) }, previous: { ...num(previous), fees: feesOf(feesBefore) },
      months: months.map((m) => ({ month: m.month, bookings: m.bookings, cancelled: m.cancelled, value: Number(m.value), fees: feesOf(feeMonths.find((x) => x.month === m.month)) })),
      byCity: byCity.map((x) => ({ ...x, value: Number(x.value), fees: feesOf(feeCities.find((f) => f.id === x.id)) })),
      cancel: { who: { guest: cancel.guest, moved: cancel.moved, shop: cancel.shop, team: cancel.team }, noShow: cancel.noShow,
        noticeDays: cancel.noticeDays == null ? null : Number(cancel.noticeDays), shops },
    });
  }));
}
