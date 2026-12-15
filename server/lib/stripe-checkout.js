/* Codex: Stripe-hosted invoice checkout and signed event validation. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export function stripeClientConfig(env, keyName = 'STRIPE_CHECKOUT_KEY', modeName = 'STRIPE_CHECKOUT_MODE') {
  const key = env[keyName];
  const mode = env[modeName];
  if (!['test', 'live'].includes(mode) || !new RegExp(`^(sk|rk)_${mode}_`).test(key || '')) return null;
  return { key, mode };
}

export async function createCheckout(attempt, invoice, siteUrl, config, request = fetch, booking = false) {
  const returnUrl = new URL(booking ? `/#/booking-payment/${invoice.number}` : '/partner/#/invoices', siteUrl).href;
  const body = new URLSearchParams({
    mode: 'payment',
    success_url: returnUrl,
    cancel_url: returnUrl,
    expires_at: String(attempt.expiresAt),
    'payment_method_types[0]': booking ? 'card' : 'promptpay',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'thb',
    'line_items[0][price_data][unit_amount]': String(attempt.amount),
    'line_items[0][price_data][product_data][name]': `Easy Rent ${invoice.number}`,
    [booking ? 'metadata[easy_rent_booking_checkout]' : 'metadata[easy_rent_invoice_checkout]']: attempt.id,
  });
  if (!booking) body.set('payment_method_types[1]', 'card');
  const response = await request('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', body, signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${config.key}`, 'Idempotency-Key': `easy-rent-${booking ? 'booking' : 'invoice'}-${attempt.id}` },
  });
  if (!response.ok) throw new Error('Stripe Checkout request failed');
  const session = await response.json();
  if (!/^cs_[a-zA-Z0-9_]+$/.test(session.id || '') || !checkoutUrl(session.url)
      || session.livemode !== (config.mode === 'live')) throw new Error('Invalid Stripe Checkout response');
  return session;
}

export function checkoutUrl(value) {
  try { return new URL(value).origin === 'https://checkout.stripe.com'; } catch { return false; }
}

export function signedStripeEvent(raw, signature, secret, now = Date.now()) {
  const parts = (signature || '').split(',').map((entry) => entry.trim().split('='));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  if (!/^\d+$/.test(timestamp || '') || Math.abs(now / 1000 - Number(timestamp)) > 300) return null;
  const digest = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest();
  const matches = parts.some(([key, value]) => key === 'v1' && /^[a-f0-9]{64}$/i.test(value || '')
      && timingSafeEqual(digest, Buffer.from(value, 'hex')));
  if (!matches) return null;
  try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
}
