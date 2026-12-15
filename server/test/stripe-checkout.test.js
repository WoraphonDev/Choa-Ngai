/* Codex: exercise the raw-body signature checks without making Stripe requests. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { signedStripeEvent, stripeClientConfig } from '../lib/stripe-checkout.js';

test('accepts a current matching Stripe signature and rejects changed or expired events', () => {
  const timestamp = 1797309000;
  const raw = Buffer.from('{"type":"checkout.session.completed"}');
  const secret = 'whsec_test_fixture';
  const valid = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex');
  const header = `t=${timestamp},v1=${'0'.repeat(64)},v1=${valid}`;

  assert.equal(signedStripeEvent(raw, header, secret, timestamp * 1000)?.type, 'checkout.session.completed');
  assert.equal(signedStripeEvent(Buffer.from(' { "type": "checkout.session.completed" }'), header, secret, timestamp * 1000), null);
  assert.equal(signedStripeEvent(raw, header, secret, (timestamp + 301) * 1000), null);
});

test('enables checkout only when the key and explicit mode agree', () => {
  assert.equal(stripeClientConfig({ STRIPE_CHECKOUT_MODE: 'live', STRIPE_CHECKOUT_KEY: 'sk_test_fixture' }), null);
  assert.equal(stripeClientConfig({ STRIPE_CHECKOUT_MODE: 'test', STRIPE_CHECKOUT_KEY: 'rk_test_fixture' })?.mode, 'test');
});
