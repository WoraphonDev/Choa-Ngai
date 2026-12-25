import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chargedPrice, priceToGet, shopShare, vatIn } from './shop-share.js';

describe('what a shop receives from a price', () => {
  it('no commission: the price itself, registered for VAT or not; the VAT to hand on is told beside it', () => {
    assert.deepEqual(shopShare(250, { rate: 0, registered: true }), { price: 250, fee: 0, feeVat: 0, left: 250, vat: 16.36 });
    for (const price of [1, 99, 750, 850, 2500]) for (const registered of [true, false]) assert.equal(shopShare(price, { rate: 0, registered }).left, price);
  });
  it('with a commission: it and its VAT come off, the same for both; the VAT to hand on is less the VAT paid on it', () => {
    assert.deepEqual(shopShare(250, { rate: 0.15, registered: true }), { price: 250, fee: 37.5, feeVat: 2.63, left: 209.87, vat: 13.73 });
  });
  it('not registered: the VAT on the commission is the shop\'s own cost', () => {
    assert.deepEqual(shopShare(250, { rate: 0.15, registered: false }), { price: 250, fee: 37.5, feeVat: 2.63, left: 209.87, vat: 0 });
  });
  it('the parts always add up to the price', () => {
    for (const price of [1, 99, 180, 233, 250, 1290]) for (const rate of [0, 0.12, 0.15]) for (const registered of [true, false]) {
      const s = shopShare(price, { rate, registered });
      assert.equal(Math.round((s.left + s.fee + s.feeVat) * 100), price * 100, `${price} ${rate} ${registered}`);
    }
  });
});

describe('what to ask to be left with an amount', () => {
  it('the lowest price that leaves it, in the steps the site charges', () => {
    assert.deepEqual([priceToGet(250, { rate: 0 }), priceToGet(250, { rate: 0, step: 5 })], [250, 250]);   // no commission: what is asked is what is received
    assert.deepEqual([priceToGet(250, { rate: 0.15 }), priceToGet(250, { rate: 0.15, step: 5 })], [298, 300]);
    for (const left of [1, 50, 99, 172, 250, 999, 12345]) for (const rate of [0, 0.12, 0.15, 0.3]) for (const step of [1, 5, 10]) {
      const price = priceToGet(left, { rate, step }), of = (p) => shopShare(p, { rate }).left;
      assert.ok(price % step === 0 && of(price) >= left, `${left} ${rate} ${step}: ${price} leaves ${of(price)}`);
      assert.ok(price === step || of(price - step) < left, `${left} ${rate} ${step}: ${price - step} would do`);
    }
  });
  it('never under the lowest price a shop may set, and none when the commission takes everything', () => {
    assert.equal(priceToGet(1, { rate: 0.15, step: 5, min: 50 }), 50);
    assert.equal(priceToGet(100, { rate: 0.95 }), null);
  });
  it('a price between two steps is charged at the nearest one', () => {
    assert.deepEqual([317, 318, 320].map((p) => chargedPrice(p, 5)), [315, 320, 320]);
  });
  it('the VAT inside a price and what is left of it add up to the price', () => {
    assert.equal(vatIn(660), 43.18);
    for (const p of [1, 99, 198, 660, 1290.5]) assert.equal(Math.round((p - vatIn(p) + vatIn(p)) * 100), Math.round(p * 100));
  });
});
