/* Codex: the checkout key is separate from the back office's money-movement key. */
import { stripeClientConfig } from './stripe-checkout.js';

export const bookingStripe = (env = process.env) => env.BOOKING_ONLINE === 'on'
  ? stripeClientConfig(env, 'STRIPE_BOOKING_CHECKOUT_KEY', 'STRIPE_BOOKING_MODE') : null;

export function shopDestination(shop, env = process.env) {
  try {
    const destination = JSON.parse(env.STRIPE_BOOKING_SHOPS || '{}')?.[shop];
    return typeof destination === 'string' && /^acct_[A-Za-z0-9]+$/.test(destination) ? destination : null;
  } catch { return null; }
}
