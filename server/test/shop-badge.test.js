/* ป้ายร้านแนะนำ จากผลงาน (0102, lib/shop-badge.js, src/badge.js; KickRent 7.1 and 3.14 no. 19). The codes are the test cases'.
   Each shop here is its own, its bookings, reviews and chats put straight in the tables as old as a case needs. The 1st of a
   month comes by moving what the last check wrote (checked_month, ends_on), not the clock. Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { criteria, failsOf, limitsOf } from '../../src/badge.js';
import { SETTINGS } from '../../src/config.js';
import { byRecommended } from '../../src/rank.js';
import { isCourtesy } from '../../src/data/courtesy.js';
import { allowBadge, badgePass, checkShops, removeBadge } from '../lib/shop-badge.js';
import { render } from '../messages.js';
import { SKIP, world } from './hold-world.js';

const lim = limitsOf(SETTINGS), later = limitsOf({ ...SETTINGS, 'badge.stage': 'later' });
const GOOD = { reviews: 5, score: 9, rentals: 12, confirmed: 14, cancels: 0, returnsDue: 12, returnsOk: 12, chats: 4, chatsOk: 4, documents: true };

describe('the rule of the badge', () => {
  const fails = (over, l = lim) => failsOf({ ...GOOD, ...over }, l);
  it('A-0494 to A-0512 · each criterion at its edge, nothing rounded', () => {
    assert.deepEqual(fails({}), []);
    for (const [over, expected, l] of [
      [{ reviews: 2, rentals: 3, score: 8 }, []], [{ score: 7.95 }, ['score']], [{ score: 7.999999 }, ['score']], [{ reviews: 1, score: 10 }, ['score']], [{ reviews: 0, score: null }, ['score']],
      [{ rentals: 2 }, ['rentals']], [{ reviews: 4 }, ['score'], later], [{ rentals: 9 }, ['rentals'], later], [{ reviews: 5, rentals: 10 }, [], later],
      [{ returnsDue: 10, returnsOk: 9 }, []], [{ returnsDue: 9, returnsOk: 8 }, ['returns']], [{ chats: 10, chatsOk: 9 }, []], [{ chats: 9, chatsOk: 8 }, ['chat']], [{ chats: 0, chatsOk: 0 }, []],
      [{ documents: false }, ['documents']],
      ...[[1, 10, true], [2, 10, false], [2, 50, false], [1, 51, true], [2, 51, false], [2, 100, true], [3, 100, false]].map(([cancels, confirmed, ok]) => [{ cancels, confirmed }, ok ? [] : ['cancels']]),
    ]) assert.deepEqual(fails(over, l), expected, JSON.stringify(over));
  });
  it('S-0487 · the words: how far it is, and a score that is not rounded up', () => {
    const T = (th, v = {}) => th.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m), of = (over) => Object.fromEntries(criteria({ ...GOOD, ...over }, lim, T).map((x) => [x.key, x]));
    assert.equal(of({ rentals: 2 }).rentals.have, '2 จาก 3 ครั้ง'); assert.equal(of({ score: 7.999 }).score.have, 'เฉลี่ย 7.99 จาก 5 รีวิว');
    assert.deepEqual([of({}).rentals.ok, of({ rentals: 2 }).rentals.ok], [true, false]);
  });
  it('a message with nothing but thanks, "noted" or an emoji asks for no answer; anything more does', () => {
    for (const t of ['ขอบคุณครับ', 'ขอบคุณมากๆค่ะ 🙏', 'รับทราบครับ', 'โอเคค่ะ', '👍👍', 'Thank you so much!', 'ok thanks', 'Noted.', '谢谢', '好的，谢谢您']) assert.equal(isCourtesy(t), true, t);
    for (const t of ['ขอบคุณครับ มารับ 9 โมงนะ', 'ได้ไหมครับ', 'ไม่ได้ครับ', 'ok, what time', 'ok?', '?', '', 'thanks, 2 bikes', '谢谢，几点开门', 'okinawa']) assert.equal(isCourtesy(t), false, t);
  });
  it('S-0600 · recommended first, then by score and reviews; a new shop with fewer than two reviews stands in the middle of the ordinary ones', () => {
    const s = (id, score, reviews, more) => ({ id, score, reviews, ...more });
    const list = [s('new', null, 0, { isNew: true }), s('low', 7, 5), s('mid', 8, 20), s('top', 9.5, 300), s('badge', 8, 2, { recommended: true }), s('new-rated', 9.9, 2, { isNew: true }), s('old-empty', 0, 0)];
    assert.deepEqual(byRecommended(list).map((x) => x.id), ['badge', 'top', 'mid', 'new', 'new-rated', 'low', 'old-empty']);
    assert.deepEqual(byRecommended([s('new', null, 0, { isNew: true })]).map((x) => x.id), ['new']);
  });
});

describe('the badge of a shop', { skip: SKIP }, () => {
  let w;
  const was = {};
  before(async () => { w = await world(); for (const s of (await w.adm('/settings')).json.settings) if (s.key.startsWith('badge.')) was[s.key] = s.value; });
  after(async () => { if (!w) return; for (const [k, v] of Object.entries(was)) await w.set(k, v); await w.close(); });

  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 36e5), D = 24;
  const person = async (over = {}) => (await w.owner`insert into core.users ${w.owner({ email: `b-${Math.random().toString(36).slice(2)}@example.com`, display_name: 'B', ...over })} returning id`)[0].id;
  const booking = async (shop, over = {}, customer = null) => (await w.owner`insert into booking.bookings ${w.owner({ shop_id: shop.id, customer_id: customer || await person(), ref_no: `${1000 + Math.floor(Math.random() * 9000)}.${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}.${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`,
    pin_hash: 'x'.repeat(64), status: 'returned', pick_at: at(10 * D + 24), return_at: at(10 * D), returned_at: at(10 * D - 1), rental_days: 1, bike_count: 1, rent_amount: 25000, addons_amount: 0, discount_amount: 0, total_amount: 25000, pay_now_amount: 0, pay_at_shop_amount: 25000,
    deposit_amount: 0, commission_rate: 0, commission_amount: 0, payment_mode: 'at_shop', free_cancel_until: at(11 * D), created_at: at(12 * D), ...over })} returning id, ref_no, customer_id`)[0];
  const review = (shop, b, score, over = {}) => w.owner`insert into booking.reviews ${w.owner({ shop_id: shop.id, booking_id: b.id, customer_id: b.customerId, score, language: 'th', status: 'published', created_at: at(9 * D), ...over })}`;
  const papers = (shop, status = 'approved') => w.owner`insert into shop.business_profiles ${w.owner({ shop_id: shop.id, legal_name: 'สมชาย ใจดี', tax_id: '1101700230708', registered_address: '1 ถนนนิมมานเหมินท์ เชียงใหม่ 50200', submitted_at: at(99), verified_by: w.boss.id, verified_at: at(98), status })}`;
  /** a shop that passes the launch rule exactly: 3 rentals, 2 reviews of 8, papers approved */
  const passing = async ({ rentals = 3, scores = [8, 8] } = {}) => {
    const shop = await w.newShop({ units: 9 }); await papers(shop);
    for (let i = 0; i < rentals; i++) { const b = await booking(shop); if (scores[i] != null) await review(shop, b, scores[i]); }
    return shop;
  };
  const badge = async (shop) => { const r = await w.adm(`/shops/${shop.id}/badge`); assert.equal(r.status, 200, r.text); return r.json; };
  const has = async (shop) => (await w.owner`select is_recommended from shop.shops where id = ${shop.id}`)[0].isRecommended;
  const kept = async (shop) => (await w.owner`select *, ends_on::text as ends, checked_month::text as month from shop.shop_badges where shop_id = ${shop.id}`)[0];
  const mails = (shop) => w.owner`select event_type, payload from sys.outbox where aggregate_id = ${shop.id} and event_type like 'email.shop_badge%' order by id`;
  const kinds = async (shop) => (await mails(shop)).map((m) => m.eventType.replace('email.shop_badge_', ''));
  const pass = () => badgePass(w.worker);
  /** the 1st of a month has come: the last round was another month's */
  const nextMonth = (shop) => w.owner`update shop.shop_badges set checked_month = checked_month - interval '1 month' where shop_id = ${shop.id}`;
  const spoil = (shop) => w.owner`update booking.reviews set score = 5 where shop_id = ${shop.id}`;
  const mend = (shop) => w.owner`update booking.reviews set score = 9 where shop_id = ${shop.id}`;
  const today = async () => (await w.owner`select (now() at time zone 'Asia/Bangkok')::date::text as d`)[0].d;

  it('A-0524 S-0486 · the next pass gives it, once; the owner hears in their own language; it costs nothing and the 15% programme has nothing to do with it', async () => {
    const shop = await passing(), old = await w.newShop(); await w.owner`update shop.shops set is_preferred = true where id = ${old.id}`;
    await pass(); await pass();
    assert.deepEqual([await has(shop), await has(old)], [true, false]); assert.deepEqual(await kinds(shop), ['given']);
    const [m] = await mails(shop), bells = await w.owner`select title, link from core.notifications where shop_id = ${shop.id}`;
    assert.deepEqual([m.payload.lang, m.payload.to], ['th', w.boss.email]); assert.deepEqual(bells.map((b) => [b.title, b.link]), [['ร้านได้ป้ายร้านแนะนำแล้ว', '/partner/#/promote']]);
    const [s] = await w.owner`select commission_rate, in_plus from shop.shops where id = ${shop.id}`; assert.deepEqual([Number(s.commissionRate), s.inPlus], [0.12, false]);
    const mine = (await w.shopApi(shop, '/badge')).json; assert.deepEqual([mine.has, mine.shown, mine.failing], [true, true, []]);
    assert.equal((await w.api(`/shops/${shop.slug}`)).json.shop.isRecommended, true);
  });

  it('A-0494 A-0498 · real reviews of the 90 days alone: 7.95 fails, a hidden one or one of the shop\'s own is out', async () => {
    const shop = await passing({ rentals: 3, scores: [8, 7.9] }); assert.deepEqual((await badge(shop)).failing, ['score']);
    await w.owner`update shop.shops set review_base_count = 500, review_base_sum = 5000 where id = ${shop.id}`; assert.equal((await badge(shop)).numbers.reviews, 2);
    const own = await booking(shop, {}, w.boss.id); await review(shop, own, 10);
    const low = await booking(shop); await review(shop, low, 1, { status: 'hidden' }); const old = await booking(shop); await review(shop, old, 10, { created_at: at(91 * D) });
    const n = (await badge(shop)).numbers; assert.deepEqual([n.reviews, n.score], [2, 7.95]);
  });

  it('A-0513 to A-0520 A-0523 · returned bookings of the site only; not of the owner, the staff who left, nor another account with their email or phone', async () => {
    const shop = await passing(), staff = await person({ phone: '081-234-5678' });
    await w.owner`insert into shop.shop_members (shop_id, user_id, role, archived_at) values (${shop.id}, ${staff}, 'staff', now())`;
    await booking(shop, { status: 'cancelled', cancelled_by: 'guest', cancelled_at: at(5), returned_at: null }); await booking(shop, { status: 'no_show', no_show_at: at(5), returned_at: null });
    await booking(shop, { status: 'confirmed', returned_at: null, pick_at: at(-48), return_at: at(-72) });
    for (const who of [w.boss.id, staff, await person({ phone: '+66812345678' })]) await booking(shop, {}, who);
    assert.equal((await badge(shop)).numbers.rentals, 3);
    await booking(shop, { created_at: at(92 * D), pick_at: at(90 * D), return_at: at(89 * D), returned_at: at(89 * D) }); assert.equal((await badge(shop)).numbers.rentals, 4);
    await booking(shop, { created_at: at(94 * D), pick_at: at(92 * D), return_at: at(91 * D), returned_at: at(91 * D) }); assert.equal((await badge(shop)).numbers.rentals, 4);
  });

  it('A-0500 A-0501 A-0569 · a return in time is within 24 hours of the due time; one the team recorded, or nobody did, is late and listed', async () => {
    const shop = await passing({ rentals: 9 }), due = at(5 * D);
    const late = await booking(shop, { return_at: due, returned_at: new Date(+due + 24 * 36e5 + 60000) });
    let d = await badge(shop); assert.deepEqual([d.numbers.returnsOk, d.numbers.returnsDue, d.failing], [9, 10, []]);
    await w.owner`update booking.bookings set returned_at = ${new Date(+due + 24 * 36e5)} where id = ${late.id}`; assert.equal((await badge(shop)).numbers.returnsOk, 10);
    const team = await booking(shop, { return_at: due, returned_at: new Date(+due + 36e5) });
    await w.owner`insert into booking.team_returns (shop_id, booking_id, due_at, reason, created_by) values (${shop.id}, ${team.id}, ${due}, 'โทรยืนยันกับร้านแล้ว', ${w.boss.id})`;
    const out = await booking(shop, { status: 'picked_up', return_at: at(25), returned_at: null }); await booking(shop, { status: 'picked_up', return_at: at(23), returned_at: null });
    d = await badge(shop); assert.deepEqual([d.numbers.returnsOk, d.numbers.returnsDue, d.failing], [10, 12, ['returns']]);
    assert.deepEqual(d.late.map((x) => [x.kind, x.ref, !!x.byTeam]).sort(), [['return', out.refNo, false], ['return', team.refNo, true]].sort());
    assert.deepEqual((await w.shopApi(shop, '/badge')).json.late.length, 2);
  });

  it('A-0506 · "no bike" counts when it was not taken back, whichever way the booking ended', async () => {
    const shop = await passing(), no = { cannot_supply_at: at(30), cannot_supply_reason: 'รถเสียทุกคัน', returned_at: null, pick_at: at(-48), return_at: at(-72) };
    await booking(shop, { status: 'confirmed', ...no }); assert.deepEqual([(await badge(shop)).numbers.cancels, (await badge(shop)).failing], [1, []]);
    const back = await booking(shop, { status: 'cancelled', cancelled_by: 'shop', cancelled_at: at(20), ...no }); assert.deepEqual((await badge(shop)).failing, ['cancels']);
    await w.owner`update booking.bookings set cannot_supply_at = null, cannot_supply_reason = null, status = 'confirmed', cancelled_at = null, cancelled_by = null where id = ${back.id}`; assert.deepEqual((await badge(shop)).failing, []);
  });

  it('A-0506 · asking the team to cancel for them counts as pressing it themselves: once a booking, and the shop\'s page says the same', async () => {
    const shop = await passing(), numbers = async () => (await badge(shop)).numbers.cancels, live = { status: 'confirmed', returned_at: null, pick_at: at(-72), return_at: at(-96), free_cancel_until: at(-48) };
    const cancel = async (who, over = {}) => { const b = await booking(shop, { ...live, ...over }); await w.owner`insert into booking.booking_guests (shop_id, booking_id, first_name, last_name, email, phone, country_code, licence_type) values (${shop.id}, ${b.id}, 'สมชาย', 'ใจดี', 'guest@example.com', '0898765432', 'TH', 'th')`;
      const r = await w.adm(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: { who, reason: 'weather', fee: 'waive', waiveReason: 'ทดสอบเกณฑ์ป้าย' } }); assert.equal(r.status, 200, r.text); return b; };
    await cancel('guest'); await cancel('team'); assert.equal(await numbers(), 0);
    await cancel('shop'); assert.equal(await numbers(), 1);
    await cancel('shop', { cannot_supply_at: at(1), cannot_supply_reason: 'รถเสียทุกคัน' }); assert.equal(await numbers(), 2); assert.deepEqual((await badge(shop)).failing, ['cancels']);
    /* still waiting for the traveller to choose: counted by both; older than the days, or of the shop's own people: by neither */
    await booking(shop, { ...live, cannot_supply_at: at(1), cannot_supply_reason: 'รถเสียทุกคัน' }); await booking(shop, { ...live, status: 'cancelled', cancelled_by: 'shop', cancelled_at: at(1) }, w.boss.id);
    await booking(shop, { ...live, status: 'cancelled', cancelled_by: 'shop', cancelled_at: at(91 * D), pick_at: at(90 * D), return_at: at(89 * D), created_at: at(95 * D) });
    const list = (await w.adm(`/shops?q=${shop.slug}&status=all`)).json.shops.find((s) => s.id === shop.id), page = (await w.adm(`/shops/${shop.id}/page`)).json;
    assert.deepEqual([await numbers(), list.shopCancels30d, page.kpi.shopCancels], [3, 3, 3]);
  });

  /* ---------- the chat ---------- */
  const chat = async (shop, lines, customer = null) => {
    const who = customer || await person();
    const [t] = await w.owner`insert into msg.threads (shop_id, customer_id, last_message_at) values (${shop.id}, ${who}, now()) returning id`;
    for (const [type, hoursAgo, body = 'มีรถไหม', courtesy = false] of lines) await w.owner`insert into msg.messages (shop_id, thread_id, sender_type, body, created_at, is_courtesy) values (${shop.id}, ${t.id}, ${type}, ${body}, ${at(hoursAgo)}, ${courtesy})`;
    return t.id;
  };
  it('A-0502 A-0504 · from the first message not answered to the answer; one still inside its 24 hours is not counted; nobody writing passes', async () => {
    const shop = await passing(), n = async () => { const { chatsOk, chats } = (await badge(shop)).numbers; return [chatsOk, chats]; };
    assert.deepEqual(await n(), [0, 0]); assert.deepEqual((await badge(shop)).failing, []);
    await chat(shop, [['guest', 100], ['guest', 90], ['shop', 77]]); assert.deepEqual(await n(), [1, 1]);          // 23 hours after the first
    const late = await chat(shop, [['guest', 100], ['guest', 80], ['shop', 75]]); assert.deepEqual(await n(), [1, 2]);   // 25 hours after the first, 5 after the second
    await chat(shop, [['guest', 23]]); assert.deepEqual(await n(), [1, 2]);
    await chat(shop, [['guest', 25]]); assert.deepEqual(await n(), [1, 3]);
    await chat(shop, [['guest', 100], ['shop', 99], ['guest', 50], ['shop', 49]]); assert.deepEqual(await n(), [3, 5]);
    await chat(shop, [['guest', 100]], w.boss.id); assert.deepEqual(await n(), [3, 5]);
    assert.ok((await badge(shop)).late.some((x) => x.kind === 'chat' && x.threadId === late));
  });
  it('an automatic answer to the question counts, "we got your message" does not, and a closing "ขอบคุณครับ" starts nothing', async () => {
    const shop = await passing(); await w.owner`update shop.shops set auto_reply_enabled = true where id = ${shop.id}`;
    const say = async (who, body) => { const r = await w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body } }); assert.equal(r.status, 201, r.text); return r.json; };
    const [a, b, c] = [await w.newUser('a'), await w.newUser('b'), await w.newUser('c')];
    await say(a, 'มัดจำเท่าไหร่ครับ'); assert.ok((await say(b, 'สวัสดีครับ')).autoReply); await say(c, 'มัดจำเท่าไหร่ครับ'); await say(c, 'ขอบคุณครับ');
    await w.owner`update msg.messages set created_at = created_at - interval '30 hours' where shop_id = ${shop.id}`;
    const { chats, chatsOk } = (await badge(shop)).numbers; assert.deepEqual([chatsOk, chats], [2, 3]);
  });

  it('A-0505 · papers waiting for the team, or none, do not pass', async () => {
    const shop = await passing(); await w.owner`update shop.business_profiles set status = 'submitted' where shop_id = ${shop.id}`;
    assert.deepEqual((await badge(shop)).failing, ['documents']); await pass(); assert.equal(await has(shop), false);
  });

  /* ---------- warned, ended, cleared ---------- */
  it('A-0525 to A-0527 · on the 1st a shop that fails is warned with what and when, keeps the badge a month, then loses it; passing again first clears it', async () => {
    const [ends, mends] = [await passing(), await passing()]; await pass();
    for (const s of [ends, mends]) await spoil(s);
    await pass(); assert.deepEqual([(await kept(ends)).warnedAt, await has(ends)], [null, true]);            // not in the middle of a month
    for (const s of [ends, mends]) await nextMonth(s);
    await pass(); await pass();
    const k = await kept(ends), t = await today(); assert.ok(k.warnedAt); assert.deepEqual(k.failing, ['score']); assert.equal(await has(ends), true);
    assert.ok(/-01$/.test(k.ends) && Date.parse(k.ends) - Date.parse(t) >= 28 * 864e5 - 1 && Date.parse(k.ends) - Date.parse(t) <= 62 * 864e5, `${t} → ${k.ends}`);
    assert.deepEqual(await kinds(ends), ['given', 'warned']); const warned = (await mails(ends))[1].payload; assert.equal(warned.endsOn, k.ends); assert.equal(warned.failing.length, 1);
    await mend(mends); await pass(); assert.deepEqual([(await kept(mends)).warnedAt, await has(mends), await kinds(mends)], [null, true, ['given', 'warned']]);
    await w.owner`update shop.shop_badges set ends_on = ${t} where shop_id = ${ends.id}`; await w.owner`update shop.shops set in_plus = true where id = ${ends.id}`;
    await pass(); await pass(); assert.deepEqual([await has(ends), await kinds(ends)], [false, ['given', 'warned', 'ended']]);
    assert.equal((await w.owner`select in_plus from shop.shops where id = ${ends.id}`)[0].inPlus, false);
    const history = (await w.adm(`/shops/${ends.id}/page`)).json.history.map((h) => h.action); assert.deepEqual(history.filter((a) => /badge/.test(a)), ['shop.badge_ended', 'shop.badge_warned', 'shop.badge_given']);
    await mend(ends); await pass(); assert.equal(await has(ends), true);                                        // passes again: given back
  });

  it('the day it goes: the first 1st a month or more after the warning', async () => {
    const day = async (d) => (await w.owner`select (date_trunc('month', ${d}::date + interval '1 month' - interval '1 day') + interval '1 month')::date::text as x`)[0].x;
    for (const [d, x] of [['2027-01-01', '2027-02-01'], ['2027-01-02', '2027-03-01'], ['2027-01-31', '2027-03-01'], ['2027-02-01', '2027-03-01'], ['2027-12-15', '2028-02-01']]) assert.equal(await day(d), x, d);
  });

  it('the team may check at any time: it gives and warns, and takes nothing at once', async () => {
    const [a, b] = [await passing(), await passing()]; const check = async (s) => { const r = await w.adm(`/shops/${s.id}/badge/check`, { method: 'POST' }); assert.equal(r.status, 200, r.text); return r.json; };
    assert.deepEqual((await check(a)).did, { given: 1, warned: 0, cleared: 0, ended: 0 }); await check(b); await spoil(b);
    assert.equal((await check(b)).did.warned, 1); await w.owner`update shop.shop_badges set ends_on = current_date - 1 where shop_id = ${b.id}`;
    assert.deepEqual([(await check(b)).did.ended, await has(b)], [0, true]);
    assert.equal((await w.adm('/badges/check', { method: 'POST' })).status, 200);
    const list = (await w.adm('/badges')).json; assert.ok(list.shops.find((s) => s.id === b.id).warnedAt); assert.equal(list.shops[0].warnedAt != null, true);
  });

  it('A-0492 A-0570 A-0571 · the team takes it off with a reason: at once, the owner reads why, and it is not given back until they lift it', async () => {
    const shop = await passing(), REASON = 'ชวนลูกค้าโอนเงินนอกระบบ'; await pass();
    assert.equal((await w.adm(`/shops/${shop.id}/badge/remove`, { method: 'POST', body: { reason: ' ' } })).status, 422);
    assert.equal((await w.adm(`/shop-signals/${shop.id}/steps`, { method: 'POST', body: { step: 'badge', reason: REASON } })).status, 201);
    assert.equal(await has(shop), false); assert.equal((await mails(shop)).at(-1).payload.reason, REASON);
    assert.deepEqual([(await w.adm(`/shops/${shop.id}/badge/remove`, { method: 'POST', body: { reason: REASON } })).status], [409]);
    await pass(); await w.adm(`/shops/${shop.id}/badge/check`, { method: 'POST' }); assert.equal(await has(shop), false);
    const mine = (await w.shopApi(shop, '/badge')).json; assert.deepEqual([mine.removedReason, mine.removedBy], [REASON, undefined]);
    assert.equal((await w.adm(`/shops/${shop.id}/badge/allow`, { method: 'POST', body: { reason: 'ร้านแก้แล้ว' } })).status, 200); assert.equal(await has(shop), false);
    await pass(); assert.equal(await has(shop), true);
    const support = await w.newUser('support'); await w.owner`insert into core.platform_staff (user_id, role) values (${support.id}, 'support')`;
    assert.ok([401, 403].includes((await w.adm(`/shops/${shop.id}/badge/remove`, { method: 'POST', token: support.token, body: { reason: REASON } })).status));
  });

  it('suspended or closing: the badge does not show, nor counts; back when the shop is', async () => {
    const shop = await passing(); await pass(); const shown = async () => (await w.adm(`/shops/${shop.id}/badge`)).json.shown;
    for (const status of ['suspended', 'closing']) { await w.owner`update shop.shops set status = ${status} where id = ${shop.id}`; assert.equal(await shown(), false); const d = await w.shopApi(shop, '/promote'); assert.equal(d.json.recommended, false); }
    await w.owner`update shop.shops set status = 'active' where id = ${shop.id}`; assert.deepEqual([await shown(), await has(shop)], [true, true]);
  });

  /* ---------- the two sets, and the switch ---------- */
  it('A-0530 A-0531 A-0535 · the team switches the set: it is told how many fail, they are warned and keep the badge; nothing switches by itself', async () => {
    const [few, many] = [await passing(), await passing({ rentals: 10, scores: [9, 9, 9, 9, 9] })]; await pass(); assert.deepEqual([await has(few), await has(many)], [true, true]);
    const would = (await w.adm('/badges/preview', { method: 'POST', body: { changes: { 'badge.stage': 'later' } } })).json.shops.map((s) => s.id);
    assert.deepEqual([would.includes(few.id), would.includes(many.id)], [true, false]); assert.equal((await kept(few)).warnedAt, null);
    assert.equal(limitsOf(Object.fromEntries((await w.adm('/settings')).json.settings.map((s) => [s.key, s.value]))).stage, 'launch');
    await w.set('badge.stage', 'later');
    assert.deepEqual([!!(await kept(few)).warnedAt, await has(few), (await kept(few)).failing], [true, true, ['score', 'rentals']]); assert.equal((await kept(many)).warnedAt, null);
    await w.set('badge.stage', 'launch'); await pass(); assert.equal((await kept(few)).warnedAt, null);
    const s = (await w.adm('/settings')).json.settings.find((x) => x.key === 'badge.stage'); assert.equal((await w.adm('/settings/badge.stage', { method: 'PUT', body: { value: 'soon', reason: 'ทดสอบค่าอื่น', rowVersion: s.rowVersion } })).status, 422);
  });
  it('A-0537 · a shop neither changes the rule nor reads another shop\'s numbers', async () => {
    const [mine, other] = [await passing(), await passing()], stranger = await w.newUser('stranger');
    assert.ok((await w.shopApi(mine, '/settings/badge.stage', { method: 'PUT', body: { value: 'later' } })).status >= 400);
    assert.equal((await w.api('/partner/badge', { token: stranger.token, shop: other.id })).status, 403);
    const as = (fn) => w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${stranger.id}, true), set_config('app.shop_id', ${other.id}, true)`; return fn(tx); });
    assert.equal((await as((tx) => tx`select * from shop.my_badge_numbers(90, 24, 24)`)).length, 0);
    for (const q of [(tx) => tx`select * from shop.badge_numbers(array[${other.id}]::uuid[], 90, 24, 24)`, (tx) => tx`update shop.shops set is_recommended = true where id = ${other.id}`, (tx) => tx`select * from booking.shop_rentals`]) await assert.rejects(as(q), { code: '42501' });
  });
  it('switched off: no badge shows and none counts in the ranking; on again, it is as it was', async () => {
    const shop = await passing(); await pass(); const card = async () => (await w.api('/shops')).json.shops.find((s) => s.slug === shop.slug).isRecommended;
    assert.equal(await card(), true); await w.set('badge.on', false); assert.equal(await card(), false); await pass(); assert.equal(await has(shop), true);
    const cards = (await w.api('/search?city=cnx&from=2027-02-10&to=2027-02-11')).json.results; assert.ok(cards.every((s) => !s.isRecommended));
    await w.set('badge.on', true); assert.equal(await card(), true);
  });

  /* ---------- a new shop, and the order ---------- */
  it('A-0528 A-0529 C-0140 C-0141 · "ร้านใหม่" for 60 days, the day the team opened it being day 1, by Thai days', async () => {
    const shop = await w.newShop(), isNew = async (days, clock = '23:59') => {
      await w.owner`update shop.shops set listed_at = (((now() at time zone 'Asia/Bangkok')::date - ${days}::int) + ${clock}::time) at time zone 'Asia/Bangkok' where id = ${shop.id}`;
      return (await w.api(`/shops/${shop.slug}`)).json.shop.isNew; };
    assert.deepEqual([await isNew(0, '00:01'), await isNew(59, '00:01'), await isNew(60), await isNew(61)], [true, true, false, false]);
    await w.owner`update shop.shops set listed_at = null where id = ${shop.id}`; assert.equal((await w.api(`/shops/${shop.slug}`)).json.shop.isNew, false);
  });
  it('A-0533 · the search and the page for search engines put the badge first, in the same order; paying the old 15% moves nothing', async () => {
    const [good, paid] = [await passing(), await w.newShop()]; await w.owner`update shop.shops set is_preferred = true where id = ${paid.id}`; await pass();
    const list = (await w.api('/search?city=cnx&from=2027-02-10&to=2027-02-11')).json.results.filter((s) => !s.soldOut), at0 = (s) => list.findIndex((x) => x.slug === s.slug);
    assert.ok(at0(good) >= 0 && at0(good) < at0(paid)); const flags = list.map((s) => s.isRecommended); assert.deepEqual(flags, [...flags].sort((a, b) => b - a));
    const res = await w.app.request('/th/rent/chiang-mai'), html = await res.text(); assert.equal(res.status, 200); const place = (s) => html.indexOf(s.slug);
    assert.ok(place(good) > 0 && place(good) < place(paid));
  });

  /* ---------- at the same time ---------- */
  it('two passes at once give one badge and one email', async () => {
    const shops = []; for (let i = 0; i < 4; i++) shops.push(await passing());
    await Promise.all([pass(), pass(), pass()]); for (const s of shops) { assert.equal(await has(s), true); assert.deepEqual(await kinds(s), ['given']); }
    for (const s of shops) { await spoil(s); await nextMonth(s); }
    await Promise.all([pass(), pass(), pass()]); for (const s of shops) assert.deepEqual(await kinds(s), ['given', 'warned']);
  });
  it('the team taking it off while a pass is giving it: off, whichever came first', async () => {
    for (let i = 0; i < 6; i++) {
      const shop = await passing();
      await Promise.all([w.worker.begin((tx) => checkShops(tx, [shop.id], { end: true })), w.worker.begin((tx) => removeBadge(tx, shop.id, 'ทดสอบถอดพร้อมกัน', w.boss.id))]);
      await pass(); assert.equal(await has(shop), false); assert.ok((await kept(shop)).removedAt);
    }
  });

  it('travellers book and write to a shop while a pass, or the team, holds its row', async () => {
    const [a, b, c] = [await passing(), await passing(), await passing()], who = await w.newUser('meanwhile');
    for (const [shop, hold] of [[a, (tx) => checkShops(tx, [a.id], { end: true })], [b, (tx) => removeBadge(tx, b.id, 'ทดสอบล็อกร้าน', w.boss.id)], [c, async (tx) => { await removeBadge(tx, c.id, 'ทดสอบล็อกร้าน', w.boss.id); await allowBadge(tx, c.id, 'ทดสอบล็อกร้าน', w.boss.id); }]]) {
      let let_go; const held = new Promise((r) => { let_go = r; }); let ready; const locked = new Promise((r) => { ready = r; });
      const round = w.worker.begin(async (tx) => { await hold(tx); ready(); await held; });
      try {
        await Promise.race([locked, round]);
        const late = new Promise((_, no) => { setTimeout(() => no(new Error('waited for the pass')), 4000).unref(); });
        const [booked, wrote] = await Promise.race([Promise.all([w.book(shop, who), w.api('/me/threads', { token: who.token, method: 'POST', body: { shop: shop.slug, body: 'มีรถไหมครับ' } })]), late]);
        assert.deepEqual([booked.status, wrote.status], [201, 201], booked.text + wrote.text);
      } finally { let_go(); await round; }
    }
  });

  it('the emails read in Thai and English, with what fails and the reason', async () => {
    const failing = [{ name: 'X', need: 'N', have: 'H' }];
    for (const lang of ['th', 'en']) for (const [kind, want] of [['given', /ป้าย|badge/], ['warned', /H.*N/], ['ended', /H.*N/], ['removed', /เพราะแบบนี้/]]) {
      const m = render(`email.shop_badge_${kind}`, { to: 'a@b.c', lang, shopName: 'ร้านดี', failing, endsOn: '2027-02-01', reason: kind === 'removed' ? 'เพราะแบบนี้' : undefined }, { siteUrl: 'http://x', shopUrl: 'http://y/' });
      assert.match(m.text, want); assert.match(m.text, /http.*#\/promote/); if (kind === 'warned') assert.match(m.subject, /2027/); assert.doesNotMatch(m.text + m.subject, /undefined|\{/);
      if (lang === 'en') assert.doesNotMatch(m.text.replace(/ร้านดี|เพราะแบบนี้/g, ''), /[\u0e00-\u0e7f]/);
    }
    const shop = await passing(), en = await w.newUser('en', { language: 'en' }); await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${en.id}, 'owner')`; await pass(); await spoil(shop); await nextMonth(shop); await pass();
    const sent = (await mails(shop)).filter((m) => m.payload.to === en.email); assert.deepEqual(sent.map((m) => m.payload.lang), ['en', 'en']); assert.doesNotMatch(JSON.stringify(sent[1].payload.failing), /[\u0e00-\u0e7f]/);
  });
});
