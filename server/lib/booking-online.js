/* Codex: the checkout key is separate from the back office's money-movement key. */
import { stripeClientConfig } from './stripe-checkout.js';

export const bookingStripe = (env = process.env) => env.BOOKING_ONLINE === 'on'
  ? stripeClientConfig(env, 'STRIPE_BOOKING_CHECKOUT_KEY', 'STRIPE_BOOKING_MODE') : null;

/** the older way of paying online is offered here at all: never beside a provider that takes the booking fee (lib/holds.js), which has its own
    stop and its own fee. A booking made that way before keeps its own routes (bookingStripe) */
export const onlineOffered = (env = process.env) => ['', 'simulate'].includes(String(env.FEE_PAYMENTS || '').trim()) && !!bookingStripe(env);

export function shopDestination(shop, env = process.env) {
  try {
    const destination = JSON.parse(env.STRIPE_BOOKING_SHOPS || '{}')?.[shop];
    return typeof destination === 'string' && /^acct_[A-Za-z0-9]+$/.test(destination) ? destination : null;
  } catch { return null; }
}
