/* Codex: internal charge drafts and invoice issuance. */
import { z } from 'zod';
import { parse, body, uuid } from '../lib/http.js';
import { fail } from '../lib/errors.js';
import { invoiceConfig, invoicePdf } from '../lib/invoice-pdf.js';
import { currentReportMonth } from '../lib/commission-report.js';

/** The next invoice number, taken inside the caller's transaction: one more than the last invoice issued, under a lock
    so two admins cannot take the same one. A sequence does not go back when the transaction fails (the PDF could not be
    made), which left gaps in the numbers; this one is given back with the transaction (FIX-28). The sequence it
    replaced, pay.shop_invoice_number (0047), is dropped in 0078. */
export async function nextInvoiceNumber(tx) {
  await tx`select pg_advisory_xact_lock(hashtextextended('pay.shop_invoices.number', 0))`;
  const [row] = await tx`
    select current_date::text as issued_on,
      'INV-' || to_char(current_date, 'YYYYMM') || '-' || (coalesce(max(split_part(number, '-', 3)::bigint), 0) + 1)::text as number
    from pay.shop_invoices`;
  return row;
}

export function mountChargeDrafts(r, { db, as, audit, adminOnly }) {
  r.get('/charge-drafts/shops', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => c.json({ shops: await tx`select id, name_th from shop.shops order by name_th, id` }));
  });
  r.get('/charge-drafts', (c) => {
    adminOnly(c);
    const offset = parse(z.coerce.number().int().min(0).max(1000000).default(0), c.req.query('offset'));
    const month = parse(z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(), c.req.query('month'));
    return as(db, c, async (tx) => c.json({ vatBps: invoiceConfig(process.env)?.vatBps ?? null, drafts: await tx`
      select d.*, s.name_th, i.number as invoice_number, i.id as invoice_id, i.due_on::text as due_on,
        i.due_on < current_date as past_due, i.vat as invoice_vat, i.subtotal + i.vat as invoice_total,
        i.issued_on::text as invoice_date, i.subtotal + i.vat - coalesce((
          select sum(r.amount) from pay.shop_invoice_receipts r where r.invoice_id = i.id
        ), 0)::bigint as balance from pay.shop_charge_drafts d join shop.shops s on s.id = d.shop_id
      left join pay.shop_invoices i on i.draft_id = d.id
      where (${month ?? null}::text is null or d.period_month = (${month ?? null} || '-01')::date)
      order by d.created_at desc, d.id desc limit 101 offset ${offset}` }));
  });
  // Codex: inspect the recorded booking amounts behind a draft.
  r.get('/charge-drafts/:id/bookings', (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const offset = parse(z.coerce.number().int().min(0).default(0), c.req.query('offset'));
    return as(db, c, async (tx) => {
      const [draft] = await tx`select has_booking_snapshot, booking_count from pay.shop_charge_drafts where id = ${id}`;
      if (!draft) fail(404, 'not_found');
      const rows = await tx`
        select booking_ref, total_amount, commission_rate, commission_amount, plus_base, plus_rate, plus_amount
        from pay.shop_charge_draft_bookings where draft_id = ${id}
        order by booking_ref limit 100 offset ${offset}`;
      return c.json({ ...draft, rows });
    });
  });
  r.post('/charge-drafts', async (c) => {
    adminOnly(c);
    const v = parse(z.object({ shopId: uuid, month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) }), await body(c));
    if (v.month >= currentReportMonth()) fail(422, 'closed_month_required');
    return as(db, c, async (tx) => {
      const [shop] = await tx`select id from shop.shops where id = ${v.shopId}`;
      if (!shop) fail(404, 'not_found');
      const [{ id }] = await tx`select pay.create_shop_charge_draft(${v.shopId}::uuid, ${v.month + '-01'}::date, ${c.get('userId')}::uuid) as id`;
      if (!id) fail(409, 'empty_or_duplicate_draft');
      await audit(tx, c, { shopId: v.shopId, action: 'charge_draft.create', entityType: 'pay.shop_charge_drafts',
        entityId: id, after: { month: v.month }, why: 'สร้างร่างยอดเรียกเก็บ', risky: true });
      return c.json({ id }, 201);
    });
  });
  // Codex: the issuing admin explicitly confirms review of this draft.
  r.post('/charge-drafts/:id/invoice', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const { dueOn } = parse(z.object({ dueOn: z.iso.date(), reviewed: z.literal(true) }), await body(c));
    const config = invoiceConfig(process.env);
    if (!config) fail(503, 'invoice_not_configured');
    return as(db, c, async (tx) => {
      const [draft] = await tx`
        select d.*, to_char(d.period_month, 'YYYY-MM') as month, s.name_th as shop_name, s.address as shop_address
        from pay.shop_charge_drafts d join shop.shops s on s.id = d.shop_id
        where d.id = ${id} for update of d`;
      if (!draft || draft.status !== 'draft') fail(409, 'draft_not_active');
      const [existing] = await tx`select number from pay.shop_invoices where draft_id = ${id}`;
      if (existing) fail(409, 'invoice_already_issued');
      if (!draft.hasBookingSnapshot && draft.bookingCount > 0) fail(409, 'draft_booking_snapshot_missing');
      if (!draft.shopAddress?.trim()) fail(422, 'missing_shop_billing_address');
      const { issuedOn, number } = await nextInvoiceNumber(tx);
      if (dueOn < issuedOn) fail(422, 'bad_invoice_due_date');
      const subtotal = draft.commission + draft.advertising + draft.plusFee;
      const vat = Number((BigInt(subtotal) * BigInt(config.vatBps) + 5000n) / 10000n);
      const commissionLines = await tx`
        select commission_rate as rate, count(*)::int as bookings, sum(total_amount)::bigint as basis,
          sum(commission_amount)::bigint as amount
        from pay.shop_charge_draft_bookings where draft_id = ${id}
        group by commission_rate order by commission_rate`;
      const plusLines = await tx`
        select plus_rate as rate, count(*)::int as bookings, sum(plus_base)::bigint as basis, sum(plus_amount)::bigint as amount
        from pay.shop_charge_draft_bookings where draft_id = ${id} and plus_rate is not null group by plus_rate order by plus_rate`;
      const pdf = await invoicePdf({ ...draft, commissionLines, plusLines, subtotal, vat, number, issuedOn, dueOn }, config);
      const [invoice] = await tx`
        insert into pay.shop_invoices (draft_id, shop_id, number, period_month, issued_on, due_on, subtotal, vat, pdf, issued_by)
        values (${id}, ${draft.shopId}, ${number}, ${draft.month + '-01'}, ${issuedOn}, ${dueOn}, ${subtotal}, ${vat}, ${pdf}, ${c.get('userId')})
        returning id, number`;
      await audit(tx, c, { shopId: draft.shopId, action: 'invoice.issue', entityType: 'pay.shop_invoices',
        entityId: invoice.id, after: { draftId: id, number, dueOn, subtotal, vat }, why: 'ตรวจร่างและออกใบแจ้งหนี้', risky: true });
      return c.json(invoice, 201);
    });
  });
  r.post('/charge-drafts/:id/void', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(300) }), await body(c));
    return as(db, c, async (tx) => {
      const [draft] = await tx`select status from pay.shop_charge_drafts where id = ${id} for update`;
      if (!draft || draft.status !== 'draft') fail(409, 'draft_not_active');
      if ((await tx`select id from pay.shop_invoices where draft_id = ${id}`).length) fail(409, 'invoice_already_issued');
      const [d] = await tx`update pay.shop_charge_drafts set status = 'void', voided_by = ${c.get('userId')},
        voided_at = now(), void_reason = ${reason} where id = ${id} and status = 'draft' returning shop_id`;
      if (!d) fail(409, 'draft_not_active');
      await audit(tx, c, { shopId: d.shopId, action: 'charge_draft.void', entityType: 'pay.shop_charge_drafts',
        entityId: id, before: { status: 'draft' }, after: { status: 'void' }, why: reason, risky: true });
      return c.json({ ok: true });
    });
  });
}
