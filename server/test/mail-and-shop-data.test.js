/* What the review of round 1 found in the emails and in what a shop is sent (KickRent spec 3.1, 3.3, 3.13):
   an email says one thing about money and only what is still to come; more days are asked for on the site; the email of a move
   warns as a confirmation does; and a shop gets neither the platform's own columns nor where a customer went. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { INTERNAL } from '../lib/booking-fields.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { day, SKIP, world } from './hold-world.js';

let w;
before(async () => { if (!SKIP) w = await world(); });
after(async () => { await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const REASON = 'โทรยืนยันกับลูกค้าและร้านแล้ว';
const LANGS = ['th', 'en'];

const paid = async ({ lang = 'th', shop, extra } = {}) => {
  shop ??= await w.newShop(); const who = await w.newUser('mail', { language: lang });
  const { refNo } = await w.hold(shop, who, extra), r = await w.pay(refNo, who); assert.equal(r.status, 200, r.text);
  return { shop, who, ref: refNo, id: (await w.row(refNo)).id };
};
const shopDo = (b, name, body = {}) => w.shopApi(b.shop, `/bookings/${b.ref}/${name}`, { method: 'POST', body });
const cant = async (b) => { const r = await shopDo(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' }); assert.equal(r.status, 200, r.text); };
const freeOver = (b) => w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`;
/** the text and the page of the one email of this kind, tags taken out */
const mail = async (id, kind) => {
  const all = (await w.mails(id)).filter((m) => m.eventType === `email.${kind}`); assert.equal(all.length, 1, kind);
  const m = render(all[0].eventType, all[0].payload, SITE);
  return [m.text, m.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')];
};
const sample = (extra = {}) => ({ to: 'a@example.com', name: 'Lin', ref: '1234.567.890', shop: { name: 'Shop', area: 'Area', open: '08:00', close: '20:00', phone: '+6620000001' }, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z',
  days: 2, items: [{ qty: 1, model: 'Scoopy', plan: 'Flex', amount: 50000 }], addons: [], total: 50000, discount: 0, payNow: 0, payAtShop: 50000, deposit: 200000, freeCancelUntil: '2020-01-01T00:00:00Z', rider: 'Ann Rider', ...extra });
const bodies = (kind, p) => { const m = render(`email.${kind}`, p, SITE); return [m.text, m.html]; };

/* cancelling, its time and its cost · new dates · what to bring to a pick-up */
const CANCEL = /ยกเลิกฟรีได้ถึง|พ้นเวลายกเลิกฟรีแล้ว|จะไม่ได้ค่าจองคืน|Free cancellation (until|has ended)|booking fee is not refunded/;
const CHANGE = /เปลี่ยนวัน|Change dates|change or cancel/i;
const BRING = /แสดงหมายเลขการจองและ PIN|นำบัตรประชาชนหรือพาสปอร์ต|Show your booking number and PIN|show your booking number and PIN|brings their own ID/;
const SAFE = { th: /จะไม่ขอให้จ่ายเงินหรือกรอกบัตรผ่านแชต/, en: /will never ask you to pay or enter card details in the chat/ };

/* ---------- 1) one story about the money, and only what is still to come ---------- */
T('the shop has no bike, past free cancellation: the email says all of the fee is refunded, and nothing against it', async () => {
  for (const lang of LANGS) {
    const b = await paid({ lang }); await freeOver(b); await cant(b);
    for (const s of await mail(b.id, 'booking_overbooked')) {
      assert.match(s, lang === 'th' ? /ได้ค่าจองคืนเต็มจำนวน/ : /get the full ฿\S+ booking fee back/);
      for (const no of [CANCEL, CHANGE, BRING]) assert.doesNotMatch(s, no, lang);
      assert.match(s, lang === 'th' ? /ย้ายไปร้านอื่นหรือยกเลิก|ย้ายไปร้านอื่น หรือยกเลิก/ : /Move to another shop,? or cancel/, 'what they can do from the booking');
    }
  }
});
test('the bike is out or back, or the shop has none: nothing of cancelling late, new dates or bringing the PIN', () => {
  const handover = { bikes: [], docsChecked: [], depositAmount: 200000, depositReturned: 200000, depositType: 'cash' };
  for (const lang of LANGS) {
    /* nothing taken, nothing to give back: no line of ฿0 */
    const back = (h) => bodies('booking_return_summary', sample({ lang, licence: 'th', handover: { ...handover, ...h } })).join(' ');
    assert.match(back({}), /คืนมัดจำ|Deposit returned/); assert.doesNotMatch(back({ depositAmount: 0, depositReturned: 0, depositMethod: 'none' }), /คืนมัดจำ|Deposit returned|฿0(?!\d)/);
    for (const [kind, extra] of [['booking_handover', { handover }], ['booking_return_summary', { handover }], ['booking_returned_by_team', {}], ['booking_reminder_return', { extendOpen: true }], ['booking_reminder_return', {}],
      ['booking_overbooked', { cannotSupply: true }], ['booking_overbooked', {}]]) {
      for (const licence of ['th', 'none']) for (const s of bodies(kind, sample({ lang, licence, ...extra }))) for (const no of [CANCEL, CHANGE, BRING]) assert.doesNotMatch(s, no, `${kind} ${lang}`);
    }
    /* still to be picked up: all of it stays */
    for (const kind of ['booking_confirmed', 'booking_reminder_pickup', 'booking_supplied', 'booking_restored']) for (const s of bodies(kind, sample({ lang, payAtShop: 0 }))) for (const yes of [CANCEL, CHANGE, BRING]) assert.match(s, yes, `${kind} ${lang}`);
  }
});

/* ---------- 2) more days are asked for on the site ---------- */
T('the reminder to return sends them to the booking page for more days, and to the chat only when late; closed by the team, it says nothing of it', async () => {
  const due = async (lang) => {
    const b = await paid({ lang });
    await w.owner`update booking.bookings set status = 'picked_up', picked_up_at = now() - interval '1 day', pick_at = now() - interval '1 day', return_at = now() + interval '3 hours' where id = ${b.id}`;
    await createReminders({ worker: w.worker, log: { error: () => {} } }).runOnce();
    return mail(b.id, 'booking_reminder_return');
  };
  const ASK = { th: /กด "ขอเช่าต่อ" ในหน้าการจองก่อนเวลาคืนรถ/, en: /press "Ask for more days" on your booking page before the return time/ };
  const LATE = { th: /ถ้าจะคืนช้า ส่งข้อความถึงร้านก่อน/, en: /If you will be late, message the shop first/ };
  const was = await w.set('booking.extend_open', true);
  try {
    for (const lang of LANGS) for (const s of await due(lang)) { assert.match(s.replace(/&quot;/g, '"'), ASK[lang]); assert.match(s, LATE[lang]); assert.doesNotMatch(s, /อยากเช่าต่อหรือจะคืนช้า|keep it longer or return late/); }
    await w.set('booking.extend_open', false);
    for (const lang of LANGS) for (const s of await due(lang)) { assert.match(s, LATE[lang]); assert.doesNotMatch(s, /เช่าต่อ|keep (it|the bike) longer|more days/); }
  } finally { await w.set('booking.extend_open', was); }
});

/* ---------- 3) a move is a confirmation: the same warning ---------- */
const MOVES = {
  'by the traveller': (b, to) => w.api(`/bookings/${b.ref}/move`, { token: b.who.token, method: 'POST', body: { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }] } }),
  'by the team': (b, to) => w.adm(`/bookings/${b.ref}/move`, { method: 'POST', body: { shop: to.slug, lines: [{ model: to.model, plan: 'flex', qty: 1 }], agreed: true, reason: REASON } }),
};
for (const [how, move] of Object.entries(MOVES)) {
  T(`moved ${how}: the new shop's confirmation warns about paying in the chat, in both languages`, async () => {
    for (const lang of LANGS) {
      const b = await paid({ lang }); await cant(b);
      const r = await move(b, await w.newShop()); assert.equal(r.status, 201, r.text);
      for (const s of await mail(r.json.booking.id, 'booking_confirmed')) assert.match(s, SAFE[lang]);
    }
  });

  /* ---------- 4) the first shop is not told where they went ---------- */
  T(`moved ${how}: the first shop reads that the customer went to another shop, not which, nor the new number`, async () => {
    for (const language of LANGS) {
      const shop = await w.newShop(), trip = await w.newTrip(shop); await w.owner`update shop.shops set language = ${language} where id = ${shop.id}`;
      const b = await paid({ shop, extra: { package: { id: trip.packageId, departureId: trip.departureId, day: day(30), adults: 1 } } }), to = await w.newShop();
      /* the chat with the first shop: open while booked, and its bell and email on */
      await w.owner`insert into shop.notify_prefs (shop_id, user_id, event, bell, email) values (${shop.id}, ${w.boss.id}, 'message', true, true) on conflict do nothing`;
      const say = async (body) => { const x = await w.api('/me/threads', { token: b.who.token, method: 'POST', body: { shop: shop.slug, booking: b.ref, body } }); assert.equal(x.status, 201, x.text); return x.json; };
      const { threadId } = await say('เบอร์ผม 081-234-5678');
      await cant(b);
      const r = await move(b, to); assert.equal(r.status, 201, r.text);
      const made = r.json.booking, [tb] = await w.owner`select id from tour.bookings where bike_booking_id = ${b.id}`;
      const secret = [made.refNo, made.id, to.slug, `ร้าน ${to.slug}`], keeps = (what, text) => { for (const s of secret) assert.equal(text.includes(s), false, `${what}: ${s}`); };
      const one = await w.shopApi(shop, `/bookings/${b.ref}`); assert.equal(one.status, 200, one.text);
      assert.deepEqual([one.json.booking.status, one.json.booking.cancelledBy, one.json.booking.moved, one.json.booking.cancelReason], ['cancelled', 'shop', true, 'ลูกค้าย้ายไปร้านอื่น']);
      const tours = await w.shopApi(shop, `/tour-bookings?day=${day(30)}`);
      const gone = tours.json.departures.flatMap((d) => d.bookings); assert.equal(gone.length, 1); assert.match(gone[0].cancelReason, /ไปร้านอื่น/);
      for (const [what, x] of [['booking', one], ['list', await w.shopApi(shop, '/bookings?detail=1')], ['short list', await w.shopApi(shop, '/bookings')], ['overview', await w.shopApi(shop, '/overview')], ['bell', await w.shopApi(shop, '/notifications?limit=30')], ['trips', tours]]) {
        assert.equal(x.status, 200, `${what} ${x.text}`); keeps(what, x.text);
      }
      /* nor by the chat, before or after they write again, nor in what is written down for its months */
      await say('ขอบคุณครับ โทร 081-234-5678');
      for (const path of ['/threads?messages=1', '/threads', `/threads/${threadId}`, '/notifications?limit=30', '/commission-report', '/badge']) { const x = await w.shopApi(shop, path); assert.equal(x.status, 200, `${path} ${x.text}`); keeps(path, x.text); assert.doesNotMatch(x.text, /081-234-5678/, path); }
      const rang = await w.owner`select event_type, payload from sys.outbox where aggregate_id = ${shop.id} and event_type = 'email.shop_bell'`; assert.ok(rang.length);
      for (const m of rang) { const x = render(m.eventType, m.payload, SITE); keeps('bell email', x.subject + x.text + x.html); assert.doesNotMatch(x.subject + x.text + x.html, /081-234-5678/); }
      const sent = [...await w.mails(b.id), ...await w.mails(tb.id)].filter((m) => m.eventType.startsWith('email.shop_'));
      assert.deepEqual([...new Set(sent.map((m) => m.eventType))].filter((k) => /cancelled/.test(k)).sort(), ['email.shop_booking_cancelled', ...(how === 'by the traveller' ? ['email.shop_tour_cancelled'] : [])]);   // moved by the team, the trip is named in the first email
      for (const m of sent) { keeps(m.eventType, JSON.stringify(m.payload)); const x = render(m.eventType, m.payload, SITE); keeps(m.eventType, x.subject + x.text + x.html); }
      assert.match(sent.filter((m) => m.eventType === 'email.shop_booking_cancelled').map((m) => render(m.eventType, m.payload, SITE).text).join(), language === 'th' ? /ย้ายไปร้านอื่นแล้ว/ : /has moved to another shop/);
      /* the traveller and the team read all of it, as before */
      const mine = await w.read(b.ref, b.who), team = (await w.adm(`/bookings/${b.ref}`)).json;
      assert.deepEqual([mine.movedToBookingId, team.booking.movedToBookingId], [made.id, made.id]);
      assert.ok(mine.cancelReason.includes(made.refNo) && team.booking.cancelReason.includes(made.refNo));
      assert.equal(team.events.find((e) => e.kind === 'moved').after.movedTo, made.refNo);
    }
  });
}

T('a shop\'s answers carry none of the platform\'s own columns, wherever a booking is in them; what its pages use stays', async () => {
  const b = await paid();
  await w.owner`update booking.bookings set remark = 'โน้ตทีมงาน', pin_failed_count = 2 where id = ${b.id}`;
  const seen = { one: (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking, list: (await w.shopApi(b.shop, '/bookings?detail=1')).json.bookings.find((x) => x.refNo === b.ref) };
  await cant(b); seen.supplied = (await shopDo(b, 'overbooking', { how: 'replaced' })).json.booking;
  await w.owner`update booking.bookings set pick_at = now() + interval '1 hour', return_at = now() + interval '25 hours' where id = ${b.id}`;
  seen.pickup = (await shopDo(b, 'pickup')).json.booking;
  for (const [what, x] of Object.entries(seen)) {
    assert.ok(x, what);
    assert.deepEqual(INTERNAL.filter((k) => k in x), [], what);
    for (const k of ['customerPaid', 'commissionAmount', 'commissionRate', 'guest', 'items', 'addons', 'totalAmount', 'payAtShopAmount', 'depositAmount', 'extension', 'status', 'pickAt', 'rules']) assert.ok(k in x, `${what} ${k}`);
  }
  const mine = await w.read(b.ref, b.who);
  assert.deepEqual([...INTERNAL, 'unconfirmed', 'customerPaid', 'commissionRate', 'commissionAmount'].filter((k) => k in mine), [], 'the traveller\'s: as before');
});
