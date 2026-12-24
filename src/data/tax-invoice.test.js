import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bahtText, mayAskTax, nextNo, splitVat, taxIdText, taxState } from './tax-invoice.js';

describe('a tax invoice', () => {
  it('the VAT inside a price adds up to the satang', () => {
    assert.deepEqual(splitVat(25000), { base: 23364, vat: 1636 });
    for (let n = 1; n < 5000; n += 7) { const { base, vat } = splitVat(n); assert.equal(base + vat, n); }
  });

  it('an amount in words', () => {
    const say = { 0: 'ศูนย์บาทถ้วน', 25: 'ยี่สิบห้าสตางค์', 100: 'หนึ่งบาทถ้วน', 1100: 'สิบเอ็ดบาทถ้วน', 2100: 'ยี่สิบเอ็ดบาทถ้วน', 10100: 'หนึ่งร้อยเอ็ดบาทถ้วน',
      115271: 'หนึ่งพันหนึ่งร้อยห้าสิบสองบาทเจ็ดสิบเอ็ดสตางค์', 100000000: 'หนึ่งล้านบาทถ้วน', 100000100: 'หนึ่งล้านเอ็ดบาทถ้วน', 1100000000: 'สิบเอ็ดล้านบาทถ้วน' };
    for (const [n, text] of Object.entries(say)) assert.equal(bahtText(Number(n)), text);
  });

  it('the next number keeps the shop\'s own way of writing it', () => {
    assert.deepEqual(['NW-2569-0043', 'IV9', 'A-099/2569', 'เล่มหนึ่ง'].map(nextNo), ['NW-2569-0044', 'IV10', 'A-099/2570', 'เล่มหนึ่ง-2']);
    assert.equal(taxIdText('0105556012341'), '0-1055-56012-34-1');
  });

  it('where a request stands follows its booking', () => {
    const at = (status, booking) => taxState(status, booking);
    const shop = { paymentMode: 'at_shop' }, online = { paymentMode: 'pay_now' }, out = { pickedUpAt: '2026-12-24T03:00:00Z' };
    assert.equal(at('requested', { ...shop, status: 'confirmed' }), 'later');
    assert.equal(at('requested', { ...shop, ...out, status: 'picked_up' }), 'todo');
    assert.equal(at('requested', { ...shop, ...out, status: 'returned' }), 'todo');
    assert.equal(at('requested', { ...online, status: 'confirmed' }), 'todo');
    assert.equal(at('requested', { ...online, status: 'no_show' }), 'todo');   // paid when booking: the shop has the money
    assert.equal(at('requested', { ...shop, status: 'no_show' }), 'gone');
    assert.equal(at('fix', { ...online, status: 'confirmed' }), 'fix');
    assert.equal(at('fix', { ...online, status: 'cancelled' }), 'gone');
    assert.equal(at('issued', { ...online, status: 'confirmed' }), 'done');
    assert.equal(at('issued', { ...online, status: 'cancelled' }), 'credit');
    assert.deepEqual(['awaiting_payment', 'confirmed', 'picked_up', 'returned', 'cancelled'].map((status) => mayAskTax({ status })), [true, true, true, false, false]);
  });
});
