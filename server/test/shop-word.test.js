/* "ร้าน" before a shop's name, once: every email is written for a shop called "ร้านทดสอบ", in each way its words can turn,
   and none may read "ร้านร้าน". A shop whose name does not start with the word reads as it always did. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { withShopWord } from '../../src/data/shop-word.js';
import { EVENTS, render } from '../messages.js';

const at = '2026-12-18T03:00:00Z', to = '2026-12-21T03:00:00Z';
const payload = (name) => ({ to: 'a@example.com', name: 'สมชาย', ref: '4827.193.551', bookingRef: '4827.193.551', pin: '7302', code: '482913', shopName: name, slug: 'test', shops: [name, 'นิมมาน วีลส์'],
  shop: { name, slug: 'test', area: 'นิมมานเหมินท์', address: 'ซอย 9', phone: '+66530000000', open: '08:00', close: '20:00', lat: 18.8, lng: 98.97 }, guest: { name: 'สมชาย ใจดี', phone: '+66811112222', email: 'b@example.com', country: 'TH', licence: 'th' },
  pickAt: at, returnAt: to, startAt: at, at, day: '2026-12-18', days: 3, items: [{ qty: 1, model: 'Honda Click 125i', plan: 'ยืดหยุ่น', amount: 75000 }], addons: [], added: [{ name: 'กล่องท้าย', amount: 5000 }], addedAmount: 5000,
  total: 75000, discount: 0, payNow: 0, payAtShop: 75000, deposit: 200000, commission: 0, cancelFee: 0, bookingFee: { amount: 9000 }, fee: { paid: 9000, refund: 9000 }, refund: 9000, amount: 9000, freeCancelUntil: '2099-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', expiredAt: at, deadline: at, dueAt: at,
  before: { pickAt: at, returnAt: at, days: 1, total: 25000 }, title: 'ทริป', meeting: 'หน้าร้าน', pricing: 'person', adults: 1, children: 0, start: '09:00', label: '18 ธ.ค.', end: to, handover: { bikes: [], at, docsChecked: [] }, buyer: 'ผู้ซื้อ', seller: 'ผู้ขาย', docNo: 'A-1', issuedOn: '2026-12-18', openToken: 't', tax: null,
  reason: 'tax_id', reasons: ['เอกสารไม่ครบ'], message: 'ข้อความ', note: 'เหตุผล', rate: 12, from: 10, startsOn: '2026-12-18', endsOn: '2027-01-01', kind: 'base', link: '/partner/#/overview', event: 'message', body: 'ข้อความ', closesOn: '2026-12-31', bookings: 1, part: 'identity', role: 'manager', fromRole: 'staff', by: 'ทีมงาน',
  passkeys: 1, account: 'a@example.com', device: 'Chrome', what: 'reset', inviter: 'สมหญิง', invited: 'c@example.com', fields: ['ชื่อร้าน'], bikes: [{ plate: '1กก 1', kind: 'tax', what: 'tax', day: '2026-12-31', on: '2026-12-31' }], audience: 'customer', outcome: 'refund', failing: [{ name: 'คะแนนรีวิว', need: '8', have: '7' }] });
/* what changes the words around the shop's name */
const WAYS = [{}, { byTeam: true }, { byTeam: true, moved: true }, { cannotSupply: true, unanswered: true, cancelledBy: 'shop' }, { cancelledBy: 'shop' }, { paidLate: true }, { movedFrom: true }, { movedFrom: true, byTeam: true }, { self: true }, { role: 'staff' }, { kind: 'deal' }, { audience: 'shop' }, { neverPicked: true }, { topUp: 6000 }];

it('withShopWord adds the word only to a name that does not start with it', () => {
  assert.deepEqual(['นิมมาน วีลส์', 'ร้านทดสอบ', '  ร้านทดสอบ', 'Bike ร้าน'].map((n) => withShopWord(n)), ['ร้านนิมมาน วีลส์', 'ร้านทดสอบ', 'ร้านทดสอบ', 'ร้านBike ร้าน']);
  assert.deepEqual(['นิมมาน วีลส์', 'ร้านทดสอบ'].map((n) => withShopWord(n, ' ')), ['ร้าน นิมมาน วีลส์', 'ร้านทดสอบ']);
});

it('no email reads "ร้านร้าน" for a shop called "ร้านทดสอบ"', () => {
  let named = 0;
  for (const event of EVENTS) for (const way of WAYS) for (const lang of ['th', 'en']) {
    const p = { ...payload('ร้านทดสอบ'), ...way, lang, ...(way.movedFrom && { movedFrom: { shop: 'ร้านเดิม', ref: '1111.222.333' } }) };
    const m = render(event, p, { siteUrl: 'https://example.test' }), all = [m.subject, m.text, m.html].join('\n');
    assert.doesNotMatch(all, /ร้าน\s*ร้าน(ทดสอบ|เดิม)|ร้านร้าน/, `${event} ${JSON.stringify(way)}`);
    named += /ร้านทดสอบ/.test(all);
  }
  assert.ok(named > 100, `${named}`);
});
