/* Codex: exercise the raw-body signature checks without making Stripe requests. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { checkoutExpiry, createCheckout, expireCheckout, signedStripeEvent, stripeClientConfig } from '../lib/stripe-checkout.js';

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

test('a late checkout gets an expiry Stripe accepts, and the same one on every retry', () => {
  const now = 1797309000 * 1000;
  assert.equal(checkoutExpiry(1797309000 + 3600, now), 1797309000 + 3600);   // plenty of time: the attempt's own
  const late = checkoutExpiry(1797309000 + 600, now);                          // 10 minutes left: too soon for Stripe
  assert.ok(late >= 1797309000 + 31 * 60 && late % 600 === 0);
  assert.equal(checkoutExpiry(1797309000 + 600, now + 20000), late);           // a retry 20 s later sends the same request
});

test('a late checkout sends the later expiry with its own idempotency key', async () => {
  const sent = [];
  const request = async (url, init) => { sent.push(init); return { ok: true, json: async () => ({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', livemode: false }) }; };
  const config = { key: 'sk_test_fixture', mode: 'test' };
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  await createCheckout({ id: 'a1', amount: 1000, expiresAt }, { number: 'B1' }, 'https://example.test', config, request, true);
  const stripeExpiry = Number(sent[0].body.get('expires_at'));
  assert.ok(stripeExpiry >= Math.floor(Date.now() / 1000) + 30 * 60);
  assert.equal(sent[0].headers['Idempotency-Key'], `easy-rent-booking-a1-${stripeExpiry}`);
});

test('closing a checkout succeeds only once Stripe says it is expired', async () => {
  const config = { key: 'sk_test_fixture', mode: 'test' };
  const answer = (status, ok = true) => async () => ({ ok, json: async () => ({ id: 'cs_test_1', status, livemode: false }) });
  assert.equal(await expireCheckout('cs_test_1', config, answer('expired')), true);
  assert.equal(await expireCheckout('cs_test_1', config, answer('complete', false)), false);
  let calls = 0;   // already expired: the POST is refused, the GET shows it expired
  const refusedThenExpired = async (url, init) => ({ ok: init.method === 'GET', json: async () => (++calls, { id: 'cs_test_1', status: 'expired', livemode: false }) });
  assert.equal(await expireCheckout('cs_test_1', config, refusedThenExpired), true);
  assert.equal(await expireCheckout('cs_test_1', config, async () => { throw new Error('offline'); }), false);
});
