/* Codex: post a receipt only for a verified, paid Stripe invoice session. */
import { bodyLimit } from 'hono/body-limit';
import { fail } from '../lib/errors.js';
import { uuid } from '../lib/http.js';
import { signedStripeEvent } from '../lib/stripe-checkout.js';
import { invoiceConfig, receiptPdf } from '../lib/invoice-pdf.js';

export const stripeInvoiceWebhookPath = '/api/admin/webhooks/stripe-invoices';

export function mountStripeInvoiceWebhook(r, { db, as, audit, env = process.env }) {
  r.post('/webhooks/stripe-invoices', bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    const mode = env.STRIPE_CHECKOUT_MODE;
    const secret = env.STRIPE_INVOICE_WEBHOOK_SECRET;
    if (!secret || !['test', 'live'].includes(mode)) fail(503, 'checkout_disabled');
    const raw = Buffer.from(await c.req.arrayBuffer());
    const event = signedStripeEvent(raw, c.req.header('stripe-signature'), secret);
    if (!event || event.livemode !== (mode === 'live')) fail(400, 'stripe_event_invalid');
    const session = event.data?.object;
    const attemptId = uuid.safeParse(session?.metadata?.easy_rent_invoice_checkout);
    if (!attemptId.success || session.object !== 'checkout.session') return c.json({ ok: true });
    const closed = ['checkout.session.expired', 'checkout.session.async_payment_failed'].includes(event.type);
    const paid = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)
      && session.payment_status === 'paid' && session.mode === 'payment';
    if (!closed && !paid) return c.json({ ok: true });
    if (paid && !Number.isSafeInteger(event.created)) fail(422, 'stripe_event_invalid');
    c.set('userId', null);
    return as(db, c, async (tx) => {
      const [target] = await tx`select invoice_id from pay.invoice_checkouts where id = ${attemptId.data}`;
      if (!target) fail(409, 'checkout_pending');
      await tx`select pg_advisory_xact_lock(hashtextextended('invoice-receipts:' || ${target.invoiceId}, 0))`;
      const [attempt] = await tx`select * from pay.invoice_checkouts where id = ${attemptId.data}`;
      if (!attempt.sessionId || attempt.sessionId !== session.id) fail(409, 'checkout_pending');
      if (attempt.state === 'paid') return c.json({ ok: true });
      if (closed) {
        await tx`update pay.invoice_checkouts set state='closed' where id = ${attempt.id}`;
        return c.json({ ok: true });
      }
      if (attempt.state !== 'active' || session.currency !== 'thb' || session.amount_total !== attempt.amount) {
        fail(409, 'checkout_amount_mismatch');
      }
      const [invoice] = await tx`
        select i.shop_id, i.number as invoice_number, i.subtotal + i.vat as total,
          s.name_th as shop_name, s.address as shop_address, current_date::text as issued_on,
          i.subtotal + i.vat - coalesce((select sum(r.amount) from pay.shop_invoice_receipts r where r.invoice_id=i.id),0)::bigint as balance
        from pay.shop_invoices i join shop.shops s on s.id=i.shop_id where i.id=${attempt.invoiceId}`;
      if (!invoice || invoice.balance !== attempt.amount) fail(409, 'checkout_amount_mismatch');
      const config = invoiceConfig(env);
      if (!config) fail(503, 'invoice_not_configured');
      const [{ number, paidOn }] = await tx`
        select 'RC-' || to_char(current_date, 'YYYYMM') || '-' || nextval('pay.shop_receipt_number')::text as number,
          (to_timestamp(${event.created}) at time zone 'Asia/Bangkok')::date::text as paid_on`;
      const reference = session.id.toUpperCase();
      const pdf = await receiptPdf({ ...invoice, number, paidOn, amount: attempt.amount, balanceAfter: 0, reference, channel: 'stripe' }, config);
      const [receipt] = await tx`insert into pay.shop_invoice_receipts
        (invoice_id, number, amount, balance_after, channel, reference, paid_on, issued_on, pdf, recorded_by)
        values (${attempt.invoiceId}, ${number}, ${attempt.amount}, 0, 'stripe', ${reference},
          ${paidOn}, ${invoice.issuedOn}, ${pdf}, null) returning id`;
      await tx`update pay.invoice_checkouts set state='paid' where id = ${attempt.id}`;
      await audit(tx, c, { shopId: invoice.shopId, action: 'invoice.record_payment', entityType: 'pay.shop_invoice_receipts',
        entityId: receipt.id, after: { invoiceId: attempt.invoiceId, number, amount: attempt.amount, balanceAfter: 0, channel: 'stripe' },
        why: 'ยืนยันการรับชำระจาก Stripe', risky: true });
      return c.json({ ok: true });
    });
  });
}
