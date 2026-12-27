/* Everything any email may say, for the tests that write them all (shop-word, mail-out): a new email that needs more gets it here. */
const at = '2026-12-18T03:00:00Z', to = '2026-12-21T03:00:00Z';
export const payload = (name) => ({ to: 'a@example.com', name: 'สมชาย', ref: '4827.193.551', bookingRef: '4827.193.551', pin: '7302', code: '482913', shopName: name, slug: 'test', shops: [name, 'นิมมาน วีลส์'],
  shop: { name, slug: 'test', area: 'นิมมานเหมินท์', address: 'ซอย 9', phone: '+66530000000', open: '08:00', close: '20:00', lat: 18.8, lng: 98.97 }, guest: { name: 'สมชาย ใจดี', phone: '+66811112222', email: 'b@example.com', country: 'TH', licence: 'th' },
  pickAt: at, returnAt: to, startAt: at, at, day: '2026-12-18', days: 3, items: [{ qty: 1, model: 'Honda Click 125i', plan: 'ยืดหยุ่น', amount: 75000 }], addons: [], added: [{ name: 'กล่องท้าย', amount: 5000 }], addedAmount: 5000,
  total: 75000, discount: 0, payNow: 0, payAtShop: 75000, deposit: 200000, commission: 0, cancelFee: 0, bookingFee: { amount: 9000 }, fee: { paid: 9000, refund: 9000 }, refund: 9000, amount: 9000, freeCancelUntil: '2099-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', expiredAt: at, deadline: at, dueAt: at,
  before: { pickAt: at, returnAt: at, days: 1, total: 25000 }, title: 'ทริป', meeting: 'หน้าร้าน', pricing: 'person', adults: 1, children: 0, start: '09:00', label: '18 ธ.ค.', end: to, handover: { bikes: [], at, docsChecked: [] }, buyer: 'ผู้ซื้อ', seller: 'ผู้ขาย', docNo: 'A-1', issuedOn: '2026-12-18', openToken: 't', tax: null,
  reason: 'tax_id', reasons: ['เอกสารไม่ครบ'], message: 'ข้อความ', note: 'เหตุผล', rate: 12, from: 10, startsOn: '2026-12-18', endsOn: '2027-01-01', kind: 'base', link: '/partner/#/overview', event: 'message', body: 'ข้อความ', closesOn: '2026-12-31', bookings: 1, part: 'identity', role: 'manager', fromRole: 'staff', by: 'ทีมงาน',
  passkeys: 1, account: 'a@example.com', device: 'Chrome', what: 'reset', inviter: 'สมหญิง', invited: 'c@example.com', fields: ['ชื่อร้าน'], bikes: [{ plate: '1กก 1', kind: 'tax', what: 'tax', day: '2026-12-31', on: '2026-12-31' }], extension: { was: to, returnAt: '2026-12-23T03:00:00Z', days: 2, amount: 50000, collect: 125000 }, result: 'accepted', audience: 'customer', outcome: 'refund', failing: [{ name: 'คะแนนรีวิว', need: '8', have: '7' }] });
/* what changes the words around the shop's name */
export const WAYS = [{}, { byTeam: true }, { byTeam: true, moved: true }, { cannotSupply: true, unanswered: true, cancelledBy: 'shop' }, { cancelledBy: 'shop' }, { paidLate: true }, { movedFrom: true }, { movedFrom: true, byTeam: true }, { self: true }, { role: 'staff' }, { kind: 'deal' }, { audience: 'shop' }, { neverPicked: true }, { topUp: 6000 },
  ...['accepted', 'declined', 'sold_out', 'expired'].map((result) => ({ result }))];   // how a request for more days ended (email.booking_extension)
/* what one of them says under a name another uses for something else */
export const OF_TYPE = {
  'email.booking_payout_ask': { step: 3 }, 'email.booking_payout_account': { amount: undefined, bank: 'Kasikornbank', last4: '7890', changed: true }, 'email.booking_payout_done': { bank: 'Kasikornbank', last4: '7890', abroad: true }, 'email.booking_payout_failed': { step: 0 }, 'email.booking_payout_refused': { why: 'not_theirs' },
  'email.staff_hand_transfer': { what: 'changed', why: ['account_changed', 'disputed'], twice: 12000, ref: 'CN-1', by: 'สมหญิง', amount: 12000, reason: 'โอนก่อนเห็นว่าเปลี่ยน' },
  'email.staff_admin_way': { who: 'สมหญิง', role: 'admin', what: 'passkey_added', from: '2026-12-19T03:00:00Z' },
  'email.staff_new_owner': { who: 'สมหญิง', whoEmail: 'owner@example.com' }, 'email.staff_approved_alone': { by: 'สมหญิง', items: 3, refs: ['4827.193.551', '4827.193.552'], total: 9000 },
  'email.staff_money_setting': { key: 'money.late_minutes', name: 'เงินมาช้าได้กี่นาที', by: null, what: 'waits', was: 60, value: 90, dropped: null },
  'email.staff_team_change': { who: 'สมหญิง', whoEmail: 'new@example.com', role: 'support', fromRole: null, by: 'สมชาย' }, 'email.staff_wrong_codes': { who: 'สมหญิง', whoEmail: 'new@example.com', times: 5 },
  'email.staff_money_alert': { kind: 'review', count: 2, times: 1, items: [{ what: 'review', ref: '4827.193.551', amount: 3000 }] },
};
