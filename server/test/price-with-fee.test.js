/* The price a traveller sees has the booking fee in it from the first page (KickRent 3.4; C-0310…C-0348, C-1107…C-1109):
   what the pages without dates say, a price a day, the budget, the pages for search engines, the confirmation email, finding a
   booking by its PIN, a package's card, and that no page says there is no booking fee, nor its rate. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { render } from '../messages.js';
import { SKIP, day, world } from './hold-world.js';

const RATE = /(12|6|50) ?%/, NONE = /ไม่มีค่าธรรมเนียมการจอง|ไม่เก็บค่าธรรมเนียมการจอง|no booking fee|do not charge you a booking fee|无预订/i;

describe('the price with the booking fee in it', { skip: SKIP }, () => {
  let w, A, u, q;
  const from = day(20), to = day(23);
  before(async () => { w = await world(); A = await w.newShop({ units: 6 }); u = await w.newUser('price'); q = `from=${from}&to=${to}&pick=10:00&drop=10:00`; });
  after(() => w.close());
  const found = async (extra = '', token) => (await w.api(`/search?${q}&city=cnx&all=1${extra}`, { token })).json.results.find((s) => s.slug === A.slug);
  const page = async (path) => (await w.call(w.app, path)).text;

  it('a total, its price a day, and the price of one day for pages without dates', async () => {
    const s = await found(), p = s.cheapest;
    assert.deepEqual([p.quote.total, p.bookingFee.amount, p.payTotal, p.payPerDay], [75000, 9000, 84000, 28000]);
    assert.equal(s.lines[0].oneDay.payTotal, 28000);   // 250 + 30
    const l = (await w.api('/shops')).json.shops.find((x) => x.slug === A.slug).lines[0];
    assert.equal(l.oneDay.payTotal, 28000);
    assert.equal(l.weekPerDay, Math.round((7 * 25000 * 1.12) / 7 / 100) * 100);
  });

  it('the price struck through is the full price with the fee on that price, and there is none without a discount', async () => {
    assert.equal((await found()).cheapest.payWas, 0);
    const S = await w.newShop({ units: 2 }); await w.owner`insert into shop.long_stay_discounts (shop_id, min_days, discount_pct, label_th) values (${S.id}, 7, 25, 'ดีล')`;
    const l = (await w.api(`/shops/${S.slug}?from=${day(20)}&to=${day(28)}&pick=10:00&drop=10:00`)), p = l.json.lines[0].plans[0];
    assert.deepEqual([p.quote.was, p.quote.total, p.bookingFee.amount, p.payTotal, p.payWas], [200000, 150000, 18000, 168000, 224000]);   // 2,000 + 240, not 2,000 + 180
    assert.doesNotMatch(l.text, /"(rate|feeRate|appliedRate)"/);
    assert.equal('payWas' in (await w.api(`/shops/${S.slug}`)).json.lines[0].plans[0], false);   // no dates, no price of a stay
  });

  it('the budget a day is met by the price as shown', async () => {
    assert.equal((await found('&maxPerDay=28000')).soldOut, false);
    assert.equal((await found('&maxPerDay=27900')).soldOut, true);   // the rent alone (฿250) would have passed
  });

  it('the pages for search engines say the same price, and that it is for one day', async () => {
    const th = await page(`/th/shop/${A.slug}`), en = await page(`/en/shop/${A.slug}`), city = await page('/th/rent/chiang-mai');
    assert.match(th, /เริ่มต้น ฿280 ราคารวมสำหรับ 1 วัน/); assert.match(en, /from ฿280, total price for 1 day/);
    assert.match(en, /"priceRange":"฿280–฿280"/);
    assert.match(city, /ราคารวมสำหรับ 1 วัน/);
    for (const L of ['th', 'en', 'zh']) for (const path of ['', '/rent/chiang-mai', '/rent/chiang-mai/nimman', `/shop/${A.slug}`]) assert.doesNotMatch(await page(`/${L}${path}`), NONE, `${L}${path}`);
  });

  it('the confirmation email has the rent, the fee and the total; the shop\'s has no fee; the booking is found with its total', async () => {
    const book = await w.book(A, u, { from, to, expected: { totalAmount: 75000, bookingFee: 9000 } });
    assert.equal(book.status, 201, book.text);
    const ref = book.json.booking.refNo, paid = (await w.pay(ref, u)).json;
    const mails = await w.mails(book.json.booking.id);
    const mine = mails.find((m) => m.eventType === 'email.booking_confirmed'), shop = mails.filter((m) => m.eventType.startsWith('email.shop_'));
    const ctx = { siteUrl: 'http://x', partnerUrl: 'http://x/partner' };
    for (const lang of ['th', 'en']) {
      const m = render('email.booking_confirmed', { ...mine.payload, lang }, ctx);
      for (const part of [m.text, m.html]) { for (const n of ['฿750', '฿90', '฿840']) assert.ok(part.includes(n), `${lang} ${n}`); assert.doesNotMatch(part, /VAT/); assert.doesNotMatch(part.replace(/width="100%"|style="[^"]*"/g, ''), RATE); }
    }
    assert.ok(shop.length);
    for (const m of shop) { assert.equal(m.payload.bookingFee, undefined); const r = render(m.eventType, m.payload, ctx); assert.doesNotMatch(r.text + r.html, /฿840|ค่าจอง|[Bb]ooking fee/); }   // (฿90 there is the commission of this test shop)
    const f = (await w.api('/bookings/find', { method: 'POST', body: { ref, pin: paid.booking.pin } })).json.booking;
    assert.deepEqual([f.totalAmount, f.bookingFee.amount, f.payTotal], [75000, 9000, 84000]);
    /* the same two proofs under a shop's session answer nothing */
    const [{ n }] = await w.owner.begin(async (tx) => { await tx`select set_config('app.shop_id', ${A.id}, true)`; return tx`select booking.find_booking_fee(${ref}, (select pin_hash from booking.bookings where ref_no = ${ref})) as n`; });
    assert.equal(n, null);
  });

  it('an email names the bike\'s plan only where there is something to tell it from: another plan is sold, or it is not the usual one', async () => {
    const b = (await w.book(A, u, { from, to })).json.booking; await w.pay(b.refNo, u);
    const mails = (await w.mails(b.id)).filter((m) => ['email.booking_confirmed', 'email.shop_booking_new'].includes(m.eventType)), was = process.env.SELL_PLANS;
    assert.equal(new Set(mails.map((m) => m.eventType)).size, 2); assert.equal(mails[0].payload.items[0].planCode, 'flex');
    const say = (m, lang, item) => { const r = render(m.eventType, { ...m.payload, lang, items: [{ ...m.payload.items[0], ...item }] }, { siteUrl: 'http://x', partnerUrl: 'http://x/partner', shopUrl: 'http://x/partner' }); return r.text + r.html; };
    try {
      for (const m of mails) for (const [lang, flex, full] of [['th', 'ยืดหยุ่น', 'ยืดหยุ่น + ประกันเต็มรูปแบบ'], ['en', 'Flexible', 'Flexible + full insurance']]) {
        delete process.env.SELL_PLANS;
        const one = say(m, lang, { plan: flex }); assert.doesNotMatch(one, /ยืดหยุ่น|Flexible/, `${m.eventType} ${lang}`); assert.doesNotMatch(one, /\(\)|\( *undefined|<span[^>]*> *·|<span[^>]*><\/span>/);   // no mark left where the name was
        assert.ok(say(m, lang, { plan: full, planCode: 'full' }).includes(full)); assert.ok(say(m, lang, { plan: 'NONREF', planCode: 'nonref' }).includes('NONREF'));   // booked on other terms: still said
        process.env.SELL_PLANS = 'full'; assert.ok(say(m, lang, { plan: flex }).includes(flex));
      }
    } finally { if (was === undefined) delete process.env.SELL_PLANS; else process.env.SELL_PLANS = was; }
  });

  it('a package\'s card has the fee on its rent less the discount', async () => {
    for (const p of (await w.api('/packages')).json.packages) {
      const rent = p.perDay * p.minDays, off = p.off.type === 'baht' ? p.off.value : Math.round(((rent + p.trip.adultPrice) * p.off.value) / 10000) * 100;
      assert.equal(p.bookingFee.amount, Math.max(3000, Math.floor(((rent - Math.min(rent, off)) * 0.12) / 1000 + 0.5) * 1000), p.id);
      assert.equal(p.payWas, rent + p.trip.adultPrice + Math.max(3000, Math.floor((rent * 0.12) / 1000 + 0.5) * 1000), p.id);   // booked apart: the fee on the whole rent
    }
  });

  it('the questions, the terms and the site\'s words: no "no booking fee", no rate', async () => {
    for (const f of (await w.api('/faqs')).json.faqs) for (const t of [f.answerTh, f.answerEn, f.answerZh]) { assert.doesNotMatch(t || '', NONE, f.code); assert.doesNotMatch(t || '', /12 ?%/, f.code); }
    const said = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    for (const f of ['legal.js', 'legal-en.js']) { const t = said(`src/apps/customer/pages/${f}`); assert.doesNotMatch(t, RATE, f); assert.doesNotMatch(t, /COMMISSION|\${[^}]*}%/, f); }
    for (const f of ['src/i18n/en.js', 'src/apps/customer/pages/legal-en.js', 'src/apps/customer/pages/legal.js', 'src/apps/customer/pages/home.js', 'src/apps/customer/pages/shop.js', 'src/apps/customer/footer.js', 'src/data/faqs.js', 'server/seo.js']) assert.doesNotMatch(said(f), NONE, f);
  });
});
