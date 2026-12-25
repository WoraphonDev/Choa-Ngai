/* Monthly operational commission summary. Codex, 2026-12-15.
   This report uses returned bookings and their original commission amounts. It does not create invoices.
   plus: ร้านแนะนำพลัส of the same bookings (0103), apart from the commission; a shop reads its own through booking.my_plus. */
import { z } from 'zod';
import { parse } from './http.js';

export const currentReportMonth = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
export const reportQuery = (query) => parse(z.object({
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).default(currentReportMonth()),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
}), query);

export async function commissionReport(tx, { month, offset = 0 }, shopId = null) {
  const rows = await tx`
    select b.shop_id, s.name_th, b.currency, count(*) filter (where b.rental_id is null)::int as bookings,
           coalesce(sum(b.commission_amount), 0)::bigint as commission, coalesce(sum(p.amount), 0)::bigint as plus,
           coalesce(sum((select sum(e.total_amount) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted')), 0)::bigint as extended,   -- their extensions (0099): the shop's alone, no commission on them
           count(*) over ()::int as total
    from booking.bookings b join shop.shops s on s.id = b.shop_id
    ${shopId ? tx`left join lateral booking.my_plus(b.id) p on true` : tx`left join lateral (select booking.plus_amount(f.base_amount, t.rate) as amount
      from booking.plus_terms t join booking.booking_fees f on f.booking_id = t.booking_id where t.booking_id = b.id and t.archived_at is null) p on true`}
    where b.status = 'returned' and b.archived_at is null
      and b.returned_at >= ${month + '-01'}::date
      and b.returned_at < (${month + '-01'}::date + interval '1 month')
      ${shopId ? tx`and b.shop_id = ${shopId}` : tx``}
    group by b.shop_id, s.name_th, b.currency
    order by s.name_th, b.shop_id, b.currency
    limit 100 offset ${offset}`;
  return { month, rows: rows.map(({ total, ...row }) => row), total: rows[0]?.total ?? 0 };
}
