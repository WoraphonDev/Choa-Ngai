import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cancelledLine, cheapest, loadProblem, shopTooShort, tooShort, wayIn } from './page-words.js';

describe('words where there is no plain number (ลค-01 ลค-06 ลค-07 ลค-23 รล-04)', () => {
  it('a shop with every model off sale has no "from" price, not ฿∞', () => {
    assert.equal(cheapest({ fleet: [] }), null);
    assert.equal(cheapest({ fleet: [{ price: 250 }, { price: 220 }] }), 220);
  });
  it('dates too short for the shop\'s minimum are not "sold out"', () => {
    assert.equal(tooShort({ left: 0, minDays: 5 }, 2), 5);
    assert.equal(tooShort({ left: 0, minDays: 5 }, 5), null);   // long enough and none left: sold out
    assert.equal(tooShort({ left: 0, minDays: 1 }, 2), null);
    assert.equal(tooShort({ left: 0 }, 2), null);               // the sample data has no minimum
    assert.equal(tooShort({ left: 3, minDays: 1 }, 2), null);
    assert.equal(shopTooShort([{ left: 0, minDays: 7 }, { left: 0, minDays: 3 }, { left: 0, minDays: 1 }], 2), 3);
    assert.equal(shopTooShort([{ left: 0, minDays: 1 }], 2), null);
  });
  it('more than 90 days is said as that, and only a lost connection as the connection', () => {
    assert.match(loadProblem({ code: 'period_too_long', body: {} }), /90 วัน/);
    for (const e of [new TypeError('Failed to fetch'), { code: 'http_500' }]) assert.match(loadProblem(e), /ตรวจการเชื่อมต่อ/);
  });
  it('signing in names the phone only where it works', () => {
    assert.match(wayIn({ email: true, phone: true }), /เบอร์โทร/);
    assert.doesNotMatch(wayIn({ email: true, phone: false }), /เบอร์โทร/);
  });
  it('the shop reads who cancelled', () => {
    const line = (cancelledBy) => cancelledLine({ cancelledBy }, '25 ธ.ค. 10:00', 'KickRent');
    assert.deepEqual(['guest', 'shop', 'platform', null].map(line), ['ลูกค้ายกเลิกเมื่อ 25 ธ.ค. 10:00', 'ร้านยกเลิกเมื่อ 25 ธ.ค. 10:00', 'KickRent ยกเลิกเมื่อ 25 ธ.ค. 10:00', 'ยกเลิกเมื่อ 25 ธ.ค. 10:00']);
  });
});
