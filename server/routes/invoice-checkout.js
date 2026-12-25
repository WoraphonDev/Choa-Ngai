/* Codex: reserve the balance before creating a Stripe-hosted checkout. */
import { parse, uuid } from '../lib/http.js';
import { fail } from '../lib/errors.js';
import { invoiceCheckoutOpen } from '../lib/switches.js';
import { shopHome } from '../lib/partner-site.js';
import { checkoutUrl, createCheckout, MIN_CHECKOUT_SECONDS, stripeClientConfig } from '../lib/stripe-checkout.js';

export function mountInvoiceCheckout(r, { asShop, manager, siteUrl, partnerUrl, env, stripeFetch }) {
  r.post('/invoices/:id/checkout', async (c) => {
    if (!invoiceCheckoutOpen(env)) fail(503, 'checkout_disabled');   // by bank transfer until Beam is in (lib/switches.js)
    const id = parse(uuid, c.req.param('id')).toLowerCase();
    const config = stripeClientConfig(env);
    if (!config || !siteUrl) fail(503, 'checkout_disabled');

    const { invoice, attempt } = await asShop(c, async (tx) => {
      await manager(tx);
      await tx`select pg_advisory_xact_lock(hashtextextended('invoice-receipts:' || ${id}, 0))`;
      const [invoice] = await tx`
        select i.number, i.subtotal + i.vat - coalesce((select sum(r.amount)
          from pay.shop_invoice_receipts r where r.invoice_id = i.id),0)::bigint as balance
        from pay.shop_invoices i where id = ${id} and shop_id = ${c.get('shopId')}`;
      if (!invoice) fail(404, 'not_found');
      if (invoice.balance <= 0) fail(409, 'invoice_paid');
      /* an attempt that never got a Stripe session (Stripe failed or timed out) and is past, or too near, its expiry can never
         be paid: close it, or it blocks paying online and recording payments for good (0052) */
      await tx`update pay.invoice_checkouts set state = 'closed' where invoice_id = ${id} and state = 'active'
        and session_id is null and expires_at < extract(epoch from now())::bigint + ${MIN_CHECKOUT_SECONDS}`;
      const [active] = await tx`select * from pay.invoice_checkouts where invoice_id = ${id} and state = 'active'`;
      if (active) return { invoice, attempt: active };
      const expiresAt = Math.floor(Date.now() / 1000) + 3600;
      const [attempt] = await tx`
        insert into pay.invoice_checkouts (invoice_id, amount, expires_at) values (${id}, ${invoice.balance}, ${expiresAt}) returning *`;
      return { invoice, attempt };
    });

    if (attempt.expiresAt <= Date.now() / 1000) fail(409, 'checkout_pending');
    if (checkoutUrl(attempt.checkoutUrl)) return c.json({ url: attempt.checkoutUrl });
    let session;
    try { session = await createCheckout(attempt, invoice, shopHome({ siteUrl, partnerUrl }), config, stripeFetch); }
    catch { fail(502, 'checkout_unavailable'); }
    await asShop(c, async (tx) => {
      const [bound] = await tx`update pay.invoice_checkouts set session_id = ${session.id}, checkout_url = ${session.url}
        where id = ${attempt.id} and (session_id is null or session_id = ${session.id}) returning id`;
      if (!bound) fail(409, 'checkout_pending');
    });
    return c.json({ url: session.url });
  });
}
