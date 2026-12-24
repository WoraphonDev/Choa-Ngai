import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shopShare } from './shop-share.js';

describe('what a shop is left with from a price', () => {
  it('registered for VAT: the VAT inside the price is handed on, less the VAT on the commission', () => {
    assert.deepEqual(shopShare(250, { rate: 0.15, registered: true }), { price: 250, fee: 37.5, feeVat: 2.63, vat: 16.36, left: 196.14 });
  });
  it('not registered: the VAT on the commission is the shop\'s own cost', () => {
    assert.deepEqual(shopShare(250, { rate: 0.15, registered: false }), { price: 250, fee: 37.5, feeVat: 2.63, vat: 0, left: 209.87 });
  });
  it('the parts always add up to the price', () => {
    for (const price of [1, 99, 180, 233, 250, 1290]) for (const rate of [0, 0.12, 0.15]) for (const registered of [true, false]) {
      const s = shopShare(price, { rate, registered });
      assert.equal(Math.round((s.left + s.fee + (registered ? s.vat : s.feeVat)) * 100), price * 100, `${price} ${rate} ${registered}`);
    }
  });
});
