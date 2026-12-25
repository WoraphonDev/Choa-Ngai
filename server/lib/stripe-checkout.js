/* Codex: Stripe-hosted invoice checkout and signed event validation. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { BRAND } from '../../src/data/brand.js';

export function stripeClientConfig(env, keyName = 'STRIPE_CHECKOUT_KEY', modeName = 'STRIPE_CHECKOUT_MODE') {
  const key = env[keyName];
  const mode = env[modeName];
  if (!['test', 'live'].includes(mode) || !new RegExp(`^(sk|rk)_${mode}_`).test(key || '')) return null;
  return { key, mode };
}

/* Stripe takes an expires_at 30 minutes to 24 hours after the session is made. An attempt resumed late (a first try that
   failed, then a retry) gets a later expiry, rounded to 10 minutes so that retries send the same request with the same key. */
export const MIN_CHECKOUT_SECONDS = 31 * 60;
export function checkoutExpiry(attemptExpiresAt, now = Date.now()) {
  const soonest = Math.floor(now / 1000) + MIN_CHECKOUT_SECONDS;
  return attemptExpiresAt >= soonest ? attemptExpiresAt : Math.ceil(soonest / 600) * 600;
}

/** home: where the page to come back to lives: the customer site for a booking, the shop's pages for an invoice (partner-site.js shopHome) */
export async function createCheckout(attempt, invoice, home, config, request = fetch, booking = false) {
  const expiresAt = checkoutExpiry(attempt.expiresAt);
  const returnUrl = new URL(booking ? `/#/booking-payment/${invoice.number}` : '#/invoices', home).href;
  const body = new URLSearchParams({
    mode: 'payment',
    success_url: returnUrl,
    cancel_url: returnUrl,
    expires_at: String(expiresAt),
    'payment_method_types[0]': booking ? 'card' : 'promptpay',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'thb',
    'line_items[0][price_data][unit_amount]': String(attempt.amount),
    'line_items[0][price_data][product_data][name]': `${BRAND} ${invoice.number}`,
    [booking ? 'metadata[easy_rent_booking_checkout]' : 'metadata[easy_rent_invoice_checkout]']: attempt.id,
  });
  if (!booking) body.set('payment_method_types[1]', 'card');
  const response = await request('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', body, signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${config.key}`, 'Idempotency-Key': `easy-rent-${booking ? 'booking' : 'invoice'}-${attempt.id}${expiresAt === attempt.expiresAt ? '' : `-${expiresAt}`}` },
  });
  if (!response.ok) throw new Error('Stripe Checkout request failed');
  const session = await response.json();
  if (!/^cs_[a-zA-Z0-9_]+$/.test(session.id || '') || !checkoutUrl(session.url)
      || session.livemode !== (config.mode === 'live')) throw new Error('Invalid Stripe Checkout response');
  return session;
}

/* Close an open Checkout Session so it can no longer be paid. → true once Stripe says it is expired, false if it was paid
   or is still open (or Stripe could not be reached). */
export async function expireCheckout(sessionId, config, request = fetch) {
  const call = async (path, method) => {
    try {
      const response = await request(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}${path}`, {
        method, signal: AbortSignal.timeout(8000), headers: { Authorization: `Bearer ${config.key}` } });
      const session = response.ok ? await response.json() : null;
      return session?.id === sessionId && session.livemode === (config.mode === 'live') ? session : null;
    } catch { return null; }
  };
  const closed = await call('/expire', 'POST');
  if (closed?.status === 'expired') return true;
  return (await call('', 'GET'))?.status === 'expired';   // already expired: the POST is refused, the session says so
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
