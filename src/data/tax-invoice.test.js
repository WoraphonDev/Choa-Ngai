import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bahtText, mayAskTax, nextNo, splitVat, taxIdText, taxState, validEmail } from './tax-invoice.js';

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
    const next = (no) => nextNo(no, 2026);
    assert.deepEqual(['NW-2569-0043', 'IV9', 'SHOP/001', 'INV-2569', 'NW69-0043', 'เล่มหนึ่ง'].map(next), ['NW-2569-0044', 'IV10', 'SHOP/002', 'INV-2570', 'NW69-0044', 'เล่มหนึ่ง-2']);
    /* the year after the number stays as it is */
    assert.deepEqual(['001/2569', 'A-099/2569', 'INV-12/2026', '0043/69'].map(next), ['002/2569', 'A-100/2569', 'INV-13/2026', '0044/69']);
    /* a book and its number, a branch and its number, a month: the shop says which */
    assert.deepEqual(['43/69', 'A1-2569', '001/12/2569'].map(next), ['', '', '']);
    assert.equal(taxIdText('0105556012341'), '0-1055-56012-34-1');
  });

  it('a number that carries the year starts again with the new one', () => {
    const next = (no) => nextNo(no, 2026, 2027);
    assert.deepEqual(['NW-2569-0043', '001/2569', 'INV-12/2026', 'NW1-2569-0043', '0043/69'].map(next), ['NW-2570-0001', '001/2570', 'INV-01/2027', 'NW1-2570-0001', '0001/70']);
    assert.deepEqual(['IV9', 'SHOP/0451'].map(next), ['IV10', 'SHOP/0452']);   // no year in it: it goes on
    assert.deepEqual(['NW69-0043', '2569/12/001', '256912001'].map(next), ['', '', '']);
    assert.equal(nextNo('NW-2570-0001', 2027), 'NW-2570-0002');
  });

  it('an email the server takes too', () => {
    assert.deepEqual(['a@b.co', 'acc.th+vat@shop.co.th', 'somchai@gmail', 'a..b@gmail.com', '.a@gmail.com', 'a b@gmail.com', ''].map(validEmail), [true, true, false, false, false, false, false]);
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
    /* paid while the shop was not registered for VAT: it can never issue it */
    assert.deepEqual(['no', 'wait', 'yes'].map((taxCan) => at('requested', { ...online, status: 'confirmed', taxCan })), ['unable', 'todo', 'todo']);
    assert.equal(at('fix', { ...shop, status: 'confirmed', taxCan: 'no' }), 'unable');
    assert.equal(at('issued', { ...online, status: 'returned', taxCan: 'no' }), 'done');
    assert.equal(mayAskTax({ status: 'picked_up', taxCan: 'no' }), false);
    /* added days (0100): paid at the shop once they begin, never when the bikes were back first */
    const part = { ...shop, ...out, partOf: { ref: '1' } };
    assert.deepEqual([at('requested', { ...part, status: 'confirmed' }), at('requested', { ...part, status: 'picked_up' }), at('requested', { ...part, status: 'returned', returnedAt: '2026-12-25T03:00:00Z' }), at('requested', { ...part, status: 'returned', returnedAt: null }), at('fix', { ...part, status: 'returned', returnedAt: null })], ['later', 'todo', 'todo', 'gone', 'gone']);
    assert.equal(at('issued', { ...online, status: 'confirmed' }), 'done');
    assert.equal(at('issued', { ...online, status: 'cancelled' }), 'credit');
    assert.deepEqual(['awaiting_payment', 'confirmed', 'picked_up', 'returned', 'cancelled'].map((status) => mayAskTax({ status })), [true, true, true, false, false]);
  });
});
