/* Codex: record already-confirmed payments and issue one receipt per payment. */
import { z } from 'zod';
import { body, parse, uuid } from '../lib/http.js';
import { fail } from '../lib/errors.js';
import { invoiceConfig, receiptPdf } from '../lib/invoice-pdf.js';

const Payment = z.object({
  amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/),
  channel: z.enum(['transfer', 'cash']),
  reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9 ._/-]{0,99}$/),
  paidOn: z.iso.date(),
});

/** The next receipt number, inside the transaction that makes the receipt: one more than the last receipt's, under a
    lock, so two payments recorded at the same moment (by the team, or by Stripe) cannot take the same one. The sequence
    it replaces (pay.shop_receipt_number, 0048, dropped in 0078) did not go back when the receipt was not made (the PDF
    failed, or the payment was already recorded), which left gaps in the numbers; this one is given back with the
    transaction (FIX-28, as nextInvoiceNumber in charge-drafts.js). Callers hold the invoice's own lock first, always in
    that order. */
export async function nextReceiptNumber(tx) {
  await tx`select pg_advisory_xact_lock(hashtextextended('pay.shop_invoice_receipts.number', 0))`;
  const [{ number }] = await tx`
    select 'RC-' || to_char(current_date, 'YYYYMM') || '-' || (coalesce(max(split_part(number, '-', 3)::bigint), 0) + 1)::text as number
    from pay.shop_invoice_receipts`;
  return number;
}

export function mountInvoiceReceipts(r, { db, as, audit, adminOnly }) {
  // Codex: outstanding invoices across all shops, sorted by due date.
  r.get('/invoices/outstanding', (c) => {
    adminOnly(c);
    const { filter, offset } = parse(z.object({
      filter: z.enum(['all', 'overdue']).default('all'),
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
    }), c.req.query());
    return as(db, c, async (tx) => {
      const rows = await tx`
        select i.id, i.number, s.name_th, i.due_on::text, i.due_on < current_date as overdue,
          i.subtotal + i.vat - p.paid as balance,
          exists(select from pay.invoice_checkouts a where a.invoice_id=i.id and a.state='active'
            and (a.session_id is not null or a.expires_at > extract(epoch from now())::bigint)) as checkout_pending
        from pay.shop_invoices i join shop.shops s on s.id=i.shop_id
        cross join lateral (select coalesce(sum(amount),0)::bigint as paid
          from pay.shop_invoice_receipts where invoice_id=i.id) p
        where p.paid < i.subtotal + i.vat and (${filter} = 'all' or i.due_on < current_date)
        order by i.due_on, i.id limit 51 offset ${offset}`;
      return c.json({ rows: rows.slice(0, 50), hasMore: rows.length > 50 });
    });
  });
  r.post('/invoices/:id/receipts', async (c) => {
    adminOnly(c);
    const invoiceId = parse(uuid, c.req.param('id')).toLowerCase();
    const v = parse(Payment, await body(c));
    const [baht, satang = ''] = v.amount.split('.');
    const amount = Number(baht) * 100 + Number(satang.padEnd(2, '0'));
    if (amount <= 0) fail(422, 'invalid_payment_amount');
    return as(db, c, async (tx) => {
      // Lock the invoice's payment stream. The unique reference also handles races across invoices.
      await tx`select pg_advisory_xact_lock(hashtextextended('invoice-receipts:' || ${invoiceId}, 0))`;
      const [invoice] = await tx`
        select i.shop_id, i.number, i.issued_on::text as invoice_date, i.subtotal + i.vat as total,
          s.name_th as shop_name, s.address as shop_address, current_date::text as issued_on
        from pay.shop_invoices i join shop.shops s on s.id = i.shop_id where i.id = ${invoiceId}`;
      if (!invoice) fail(404, 'not_found');

      const findReference = async () => {
        const [existing] = await tx`
          select id, invoice_id, number, amount, paid_on::text, balance_after
          from pay.shop_invoice_receipts where channel = ${v.channel} and reference = ${v.reference}`;
        if (!existing) return null;
        if (existing.invoiceId !== invoiceId || existing.amount !== amount || existing.paidOn !== v.paidOn) {
          fail(409, 'payment_reference_in_use');
        }
        return { id: existing.id, number: existing.number, balanceAfter: existing.balanceAfter };
      };
      const existing = await findReference();
      if (existing) return c.json(existing);
      // An online attempt that never got a Stripe session and has expired cannot be paid any more (invoice-checkout.js).
      await tx`update pay.invoice_checkouts set state = 'closed' where invoice_id = ${invoiceId} and state = 'active'
        and session_id is null and expires_at <= extract(epoch from now())::bigint`;
      if ((await tx`select id from pay.invoice_checkouts where invoice_id = ${invoiceId} and state = 'active'`).length) {
        fail(409, 'checkout_pending');
      }
      if (v.paidOn < invoice.invoiceDate || v.paidOn > invoice.issuedOn) fail(422, 'bad_payment_date');
      const [{ paid }] = await tx`select coalesce(sum(amount), 0)::bigint as paid from pay.shop_invoice_receipts where invoice_id = ${invoiceId}`;
      const balanceAfter = invoice.total - paid - amount;
      if (balanceAfter < 0) fail(409, 'payment_exceeds_balance');
      const config = invoiceConfig(process.env);
      if (!config) fail(503, 'invoice_not_configured');
      const number = await nextReceiptNumber(tx);
      const pdf = await receiptPdf({ ...invoice, ...v, invoiceNumber: invoice.number, number, amount, balanceAfter }, config);
      const [receipt] = await tx`
        insert into pay.shop_invoice_receipts
          (invoice_id, number, amount, balance_after, channel, reference, paid_on, issued_on, pdf, recorded_by)
        values (${invoiceId}, ${number}, ${amount}, ${balanceAfter}, ${v.channel}, ${v.reference},
          ${v.paidOn}, ${invoice.issuedOn}, ${pdf}, ${c.get('userId')})
        on conflict (channel, reference) do nothing returning id, number, balance_after`;
      if (!receipt) return c.json(await findReference());
      await audit(tx, c, { shopId: invoice.shopId, action: 'invoice.record_payment', entityType: 'pay.shop_invoice_receipts',
        entityId: receipt.id, after: { invoiceId, number, amount, balanceAfter, channel: v.channel, paidOn: v.paidOn },
        why: 'บันทึกรายการรับชำระที่ตรวจแล้ว', risky: true });
      return c.json(receipt, 201);
    });
  });
}
