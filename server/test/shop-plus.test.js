/* ร้านแนะนำพลัส (0103; KickRent 7.3 and 3.14 no. 8, 18): who may join, the 3% kept with each booking and billed once the bikes are
   back, the order of the search, the old 15% programme closed, and invoices paid by bank transfer. The codes are the test
   cases'. Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { byRecommended } from '../../src/rank.js';
import { invoiceCheckoutOpen } from '../lib/switches.js';
import { checkShops, removeBadge } from '../lib/shop-badge.js';
import { render } from '../messages.js';
import { day, SKIP, world } from './hold-world.js';

it('S-0600 · plus first, then the badge, then the rest, each by score and reviews', () => {
  const s = (id, score, more) => ({ id, score, reviews: 10, ...more });
  assert.deepEqual(byRecommended([s('plain', 10), s('badge', 9, { recommended: true }), s('plus-low', 8, { recommended: true, plus: true }), s('plus', 8.5, { recommended: true, plus: true })]).map((x) => x.id), ['plus', 'plus-low', 'badge', 'plain']);
});

describe('ร้านแนะนำพลัส', { skip: SKIP }, () => {
  let w;
  before(async () => { w = await world(); });
  after(async () => { await w?.close(); });
  const badge = (shop, on = true) => w.owner`update shop.shops set is_recommended = ${on}, in_plus = in_plus and ${on} where id = ${shop.id}`;
  const newShop = async (price = 75000) => { const s = await w.newShop({ units: 9 }); await badge(s); await w.owner`update shop.fleet_lines set base_price_per_day = ${price} where id = ${s.line}`; return s; };
  const plus = (shop, on, init = {}) => w.shopApi(shop, '/promote', { method: 'PUT', body: { plus: on }, ...init });
  const terms = async (ref) => (await w.owner`select p.rate::float8 as rate, booking.plus_amount(f.base_amount, p.rate) as amount, f.base_amount as base from booking.plus_terms p join booking.booking_fees f on f.booking_id = p.booking_id join booking.bookings b on b.id = p.booking_id where b.ref_no = ${ref}`)[0] ?? null;
  const booked = async (shop) => { const who = await w.newUser('plus'), b = await w.hold(shop, who); await w.pay(b.refNo, who); return { ref: b.refNo, who, b }; };
  /** the bikes came back in the month before this one */
  const back = (ref) => w.owner`update booking.bookings set status = 'returned', pick_at = date_trunc('month', now()) - interval '6 days', return_at = date_trunc('month', now()) - interval '5 days', picked_up_at = date_trunc('month', now()) - interval '6 days', returned_at = date_trunc('month', now()) - interval '5 days' where ref_no = ${ref}`;
  const LAST = () => { const [y, m] = day(0).split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
  const draft = async (shop) => { const r = await w.adm('/charge-drafts', { method: 'POST', body: { shopId: shop.id, month: LAST() } }); return r.status === 201 ? (await w.owner`select * from pay.shop_charge_drafts where id = ${r.json.id}`)[0] : r; };

  it('S-0503 · joins only with the badge, by the owner or a manager; the database refuses the rest too', async () => {
    const shop = await newShop(), staff = await w.newUser('staff'); await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${staff.id}, 'staff')`;
    await badge(shop, false); let r = await plus(shop, true); assert.deepEqual([r.status, r.json.error], [409, 'no_badge']);
    await badge(shop); r = await plus(shop, true, { token: staff.token }); assert.deepEqual([r.status, r.json.error], [403, 'owner_only']);
    await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${staff.id}, true), set_config('app.shop_id', ${shop.id}, true)`; await tx`select shop.set_plus(true)`; }), { code: '42501' });
    await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${shop.id}, true)`; await tx`update shop.shops set in_plus = true where id = ${shop.id}`; }), { code: '42501' });
    r = await plus(shop, true); assert.deepEqual([r.status, r.json.plus, r.json.plusRate, r.json.commissionRate], [200, true, 0.03, 0.12]);
    assert.equal((await w.api(`/shops/${shop.slug}`)).json.shop.isPlus, true);
    const [a] = await w.owner`select after from sys.audit_log where shop_id = ${shop.id} and action = 'shop.promote' order by created_at desc limit 1`; assert.equal(a.after.plus, true);
    assert.equal((await plus(shop, false)).json.plus, false);
  });

  it('the amounts of the spec, to the satang, half a satang up', async () => {
    for (const [base, due] of [[28000, 840], [75000, 2250], [85000, 2550], [112000, 3360], [150, 5], [116, 3], [0, 0]]) assert.equal((await w.owner`select booking.plus_amount(${base}, 0.03) as x`)[0].x, due, `${base}`);
  });

  it('C-0309 · the rate goes with a booking made while in plus: none before, still there after leaving; the traveller pays no more and sees nothing of it', async () => {
    const shop = await newShop(), before0 = await booked(shop); await plus(shop, true);
    const during = await booked(shop); await plus(shop, false); const later = await booked(shop);
    assert.deepEqual([await terms(before0.ref), await terms(later.ref)], [null, null]); const t = await terms(during.ref); assert.equal(t.rate, 0.03); assert.equal(t.amount, Math.floor(t.base * 0.03 + 0.5));
    assert.equal(during.b.payTotal, before0.b.payTotal); assert.doesNotMatch(JSON.stringify(await w.read(during.ref, during.who)), /"plus"/);
    const seen = (await w.shopApi(shop, `/bookings/${during.ref}`)).json.booking; assert.deepEqual(seen.plus, { rate: 0.03, amount: t.amount }); assert.equal((await w.shopApi(shop, `/bookings/${before0.ref}`)).json.booking.plus, null);
    assert.doesNotMatch(JSON.stringify(seen), /bookingFee|base_?amount/i);
    await w.set('plus.rate', 0.05); assert.equal((await terms(during.ref)).rate, 0.03); await w.set('plus.rate', 0.03);
  });

  it('billed once the bikes are back, on the fee\'s latest base, apart from the commission; a month of plus alone can be billed', async () => {
    const shop = await newShop(); await w.owner`update shop.shops set commission_rate = 0 where id = ${shop.id}`; await plus(shop, true);
    const [a, b, open, off] = [await booked(shop), await booked(shop), await booked(shop), await booked(shop)];
    await w.owner`update booking.bookings set status = 'cancelled', cancelled_by = 'guest', cancelled_at = date_trunc('month', now()) - interval '5 days' where ref_no = ${off.ref}`;
    assert.equal((await draft(shop)).json.error, 'empty_or_duplicate_draft');
    await back(a.ref); await back(b.ref);
    const sum = (await terms(a.ref)).amount + (await terms(b.ref)).amount, d = await draft(shop);
    assert.deepEqual([d.commission, d.advertising, d.plusFee, d.bookingCount], [0, 0, sum, 2]);
    const { rows } = (await w.adm(`/charge-drafts/${d.id}/bookings`)).json; assert.ok(!rows.some((r) => r.bookingRef === open.ref)); assert.deepEqual(rows.map((r) => [Number(r.plusRate), r.plusAmount]), [[0.03, sum / 2], [0.03, sum / 2]]);
    const report = (await w.shopApi(shop, `/commission-report?month=${LAST()}`)).json.rows[0], all = (await w.adm(`/commission-report?month=${LAST()}`)).json.rows.find((r) => r.shopId === shop.id);
    assert.deepEqual([report.plus, report.commission, all.plus], [sum, 0, sum]);
    /* what is drafted stays as it was, whatever changes after */
    await w.owner`update booking.plus_terms set rate = 0.5 where shop_id = ${shop.id}`; assert.equal((await w.owner`select plus_fee from pay.shop_charge_drafts where id = ${d.id}`)[0].plusFee, sum);
  });
  it('a base that changed with the dates is the one billed', async () => {
    const shop = await newShop(); await w.owner`update shop.shops set commission_rate = 0 where id = ${shop.id}`; await plus(shop, true); const a = await booked(shop);
    await w.owner`update booking.booking_fees set base_amount = 85000, fee_amount = floor(greatest(85000 * applied_rate, min_amount) / 100 + 0.5) * 100, net_amount = floor(greatest(85000 * applied_rate, min_amount) / 100 + 0.5) * 100 - vat_amount where booking_id = (select id from booking.bookings where ref_no = ${a.ref})`;
    await back(a.ref); assert.equal((await draft(shop)).plusFee, 2550);
  });

  /** a booking moved here from a shop at ฿3,000 a day; this one is ฿750 · how: the traveller moves it, or the team */
  const moved = async (how, from, to) => {
    const lines = [{ model: to.model, plan: 'flex', qty: 1 }];
    await w.shopApi(from.shop, `/bookings/${from.ref}/cannot-supply`, { method: 'POST', body: { reason: 'รถเสียก่อนวันรับ' } });
    const r = how === 'team' ? await w.adm(`/bookings/${from.ref}/move`, { method: 'POST', body: { shop: to.slug, lines, agreed: true, reason: 'โทรยืนยันกับลูกค้าและร้านแล้ว' } })
      : await w.api(`/bookings/${from.ref}/move`, { token: from.who.token, method: 'POST', body: { shop: to.slug, lines } });
    assert.ok([200, 201].includes(r.status), r.text);
    const [n] = await w.owner`select n.ref_no as ref, n.id from booking.bookings o join booking.bookings n on n.id = o.moved_to_booking_id where o.ref_no = ${from.ref}`;
    return { shop: to, who: from.who, ...n };
  };
  const shown = async (b) => (await w.shopApi(b.shop, `/bookings/${b.ref}`)).json.booking.plus;
  it('a booking moved here pays plus on what it costs at this shop, not at the one it left: the traveller moving it, the team, and twice', async () => {
    const dear = await newShop(300000), stop = await newShop(120000);
    for (const [how, twice] of [['guest'], ['team'], ['guest', 'guest'], ['team', 'guest'], ['guest', 'team']]) {
      const shop = await newShop(); await w.owner`update shop.shops set commission_rate = 0 where id = ${shop.id}`; await plus(shop, true);
      let b = { shop: dear, ...await booked(dear) }; if (twice) b = await moved(twice, b, stop);
      b = await moved(how, b, shop);
      const [fee] = await w.owner`select base_amount, fee_amount, paid_amount from booking.booking_fees where booking_id = ${b.id}`; assert.deepEqual([fee.baseAmount, fee.paidAmount], [300000, fee.feeAmount]);   // the booking fee is the one already paid
      assert.deepEqual(await shown(b), { rate: 0.03, amount: 2250 }, `${how} ${twice ?? ''}`);
      await back(b.ref); const d = await draft(shop); assert.equal(d.plusFee, 2250);
      const { rows } = (await w.adm(`/charge-drafts/${d.id}/bookings`)).json; assert.deepEqual(rows.map((r) => [r.plusBase, r.plusAmount]), [[75000, 2250]]);
      const report = (await w.shopApi(shop, `/commission-report?month=${LAST()}`)), all = (await w.adm(`/commission-report?month=${LAST()}`)).json.rows.find((r) => r.shopId === shop.id); assert.deepEqual([report.json.rows[0].plus, all.plus], [2250, 2250]);
      /* nothing the shop reads tells what the booking cost where it came from */
      assert.doesNotMatch((await w.shopApi(shop, `/bookings/${b.ref}`)).text + report.text, /300000|\b9000\b/);
    }
  });
  it('and on the new days once its dates change, a difference of the fee paid or none; an add-on added since is left out', async () => {
    const dear = await newShop(300000), shop = await newShop(); await plus(shop, true);
    const b = await moved('guest', { shop: dear, ...await booked(dear) }, shop);
    const change = async (days) => { const q = { from: day(40), to: day(40 + days), pick: '10:00', drop: '10:00' }, p = (await w.api(`/bookings/${b.ref}/change-dates?${new URLSearchParams(q)}`, { token: b.who.token })).json;
      const r = await w.api(`/bookings/${b.ref}/change-dates`, { token: b.who.token, method: 'POST', body: { ...q, expected: { totalAmount: p.totalAmount, due: p.due, freeEnds: p.freeEnds } } }); assert.ok([200, 202].includes(r.status), r.text);
      if (r.status === 202) { const s = await w.api(`/bookings/${b.ref}/change-dates/simulate-payment`, { token: b.who.token, method: 'POST', body: { id: r.json.booking.dateChange.id } }); assert.equal(s.status, 200, s.text); }
      return p.totalAmount; };
    /* to the very number the old shop's was: the fee does not change, the plus does */
    for (const days of [4, 6]) { const total = await change(days); assert.equal(total, 75000 * days); assert.equal((await shown(b)).amount, total * 0.03); }
  });

  it('losing the badge, either way, leaves plus in the same step and says so in the same email', async () => {
    for (const how of ['team', 'rule']) {
      const shop = await newShop(); await plus(shop, true);
      if (how === 'team') await w.worker.begin((tx) => removeBadge(tx, shop.id, 'ทดสอบถอดป้าย', w.boss.id));
      else { await w.owner`insert into shop.shop_badges (shop_id, warned_at, ends_on) values (${shop.id}, now() - interval '40 days', current_date - 1)`; await w.worker.begin((tx) => checkShops(tx, [shop.id], { end: true })); }
      const [s] = await w.owner`select is_recommended, in_plus from shop.shops where id = ${shop.id}`; assert.deepEqual([s.isRecommended, s.inPlus], [false, false]);
      const mails = await w.owner`select event_type, payload from sys.outbox where aggregate_id = ${shop.id} and event_type like 'email.shop_badge%'`; assert.equal(mails.length, 1); assert.equal(mails[0].payload.plus, true);
      for (const [lang, words] of [['th', /ออกจากร้านแนะนำพลัสด้วย/], ['en', /left Recommended Plus/]]) assert.match(render(mails[0].eventType, { ...mails[0].payload, lang }, { siteUrl: 'http://x' }).text, words);
      assert.equal(await terms((await booked(shop)).ref), null);
    }
  });
  it('joining while the badge is taken off: never in plus without it', async () => {
    for (let i = 0; i < 6; i++) {
      const shop = await newShop();
      const [r] = await Promise.all([plus(shop, true), w.worker.begin((tx) => removeBadge(tx, shop.id, 'ทดสอบพร้อมกัน', w.boss.id))]); assert.ok([200, 409].includes(r.status), r.text);
      const [s] = await w.owner`select is_recommended, in_plus from shop.shops where id = ${shop.id}`; assert.deepEqual([s.isRecommended, s.inPlus], [false, false]);
    }
  });
  it('badges switched off for the site: no fee on new bookings, no better place, nobody joins', async () => {
    const shop = await newShop(), other = await newShop(); await plus(shop, true); await w.set('badge.on', false);
    try {
      assert.equal(await terms((await booked(shop)).ref), null); assert.equal((await w.api(`/shops/${shop.slug}`)).json.shop.isPlus, false); assert.equal((await plus(other, true)).json.error, 'badges_off');
    } finally { await w.set('badge.on', true); }
    assert.ok(await terms((await booked(shop)).ref));
  });
  it('A-0533 S-0508 · the search puts plus before the badge alone', async () => {
    const [a, b] = [await newShop(), await newShop()]; await w.owner`update shop.shops set review_score = 9.9, review_count = 900, review_base_count = 900, review_base_sum = 8910 where id = ${a.id}`; await plus(b, true);
    const list = (await w.api('/search?city=cnx&from=2027-02-10&to=2027-02-11')).json.results.map((s) => s.slug); assert.ok(list.indexOf(b.slug) < list.indexOf(a.slug));
  });

  it('the old programme takes nobody new, on the page or in the database; its settings are gone from the back office', async () => {
    const shop = await newShop(); const r = await w.shopApi(shop, '/promote', { method: 'PUT', body: { preferred: true } }); assert.deepEqual([r.status, r.json.error], [409, 'programme_closed']);
    await assert.rejects(w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${w.boss.id}, true), set_config('app.shop_id', ${shop.id}, true)`; await tx`select ads.set_preferred(true)`; }), (e) => e.hint === 'programme_closed');
    const keys = (await w.adm('/settings')).json.settings.map((s) => s.key); for (const k of ['commission.preferred_rate', 'preferred.min_score']) assert.ok(!keys.includes(k));
    await w.owner`update shop.shops set is_preferred = true, commission_rate = 0.15 where id = ${shop.id}`; assert.equal((await w.shopApi(shop, '/promote')).json.commissionRate, 0.15);
  });

  it('invoices are paid by bank transfer: the account from the settings, or none; no online payment is offered nor started', async () => {
    const shop = await newShop(), get = async () => { const r = await w.shopApi(shop, '/invoices'); assert.equal(r.status, 200, r.text); return r.json; };
    assert.deepEqual([(await get()).transfer, (await get()).checkoutEnabled], [null, false]);
    await w.set('billing.bank_name', 'ธนาคารทดสอบ'); await w.set('billing.account_name', 'บริษัท ทดสอบ จำกัด'); assert.equal((await get()).transfer, null);
    await w.set('billing.account_no', '123-4-56789-0'); assert.deepEqual((await get()).transfer, { bank: 'ธนาคารทดสอบ', name: 'บริษัท ทดสอบ จำกัด', no: '123-4-56789-0' });
    assert.doesNotMatch((await w.api('/settings')).text, /billing\.|123-4-56789-0/);
    const stripe = w.make({ STRIPE_CHECKOUT_MODE: 'test', STRIPE_CHECKOUT_KEY: 'sk_test_fixture', INVOICE_CHECKOUT: '' });
    const r = await w.call(stripe, `/api/partner/invoices/${shop.id}/checkout`, { token: w.boss.token, shop: shop.id, method: 'POST' }); assert.deepEqual([r.status, r.json.error], [503, 'checkout_disabled']);
    assert.equal((await w.call(stripe, '/api/partner/invoices', { token: w.boss.token, shop: shop.id })).json.checkoutEnabled, false);
    assert.deepEqual([invoiceCheckoutOpen({}), invoiceCheckoutOpen({ INVOICE_CHECKOUT: '1' }), invoiceCheckoutOpen({ INVOICE_CHECKOUT: 'on' })], [false, false, true]);
    for (const k of ['bank_name', 'account_name', 'account_no']) await w.set(`billing.${k}`, '');
  });

  /* a stand-in for the browser that keeps the page it was asked to print */
  const printer = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cn-plus-')), chromium = join(dir, 'chromium');
    await writeFile(chromium, `#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) out="\${a#*=}";; file://*) in="\${a#file://}";; esac; done\ncp "$in" "${dir}/page.html"\nprintf '%%PDF-1.4 test' > "$out"\n`); await chmod(chromium, 0o755);
    return { chromium, page: () => readFile(join(dir, 'page.html'), 'utf8'), done: () => rm(dir, { recursive: true, force: true }) };
  };
  it('the PDF has plus on a line of its own, and an invoice of plus alone is issued for it with VAT', async () => {
    const { chromium, page: printed, done } = await printer(), was = {};
    try {
    const shop = await newShop(100000); await w.owner`update shop.shops set commission_rate = 0, address = '1 ถนนนิมมานเหมินท์ เชียงใหม่' where id = ${shop.id}`; await plus(shop, true); const a = await booked(shop); await back(a.ref);
    const { amount, base } = await terms(a.ref), d = await draft(shop); assert.equal(d.plusFee, amount);
    for (const [k, v] of Object.entries({ INVOICE_CHROMIUM: chromium, INVOICE_ISSUER_NAME: 'x', INVOICE_ISSUER_ADDRESS: 'x', INVOICE_ISSUER_TAX_ID: '0105500000001', INVOICE_VAT_BPS: '700' })) { was[k] = process.env[k]; process.env[k] = v; }
    const r = await w.adm(`/charge-drafts/${d.id}/invoice`, { method: 'POST', body: { dueOn: day(30), reviewed: true } }); assert.equal(r.status, 201, r.text);
    const baht = (n) => (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }), page = await printed(), vat = Math.round(amount * 0.07);
    assert.match(page, /ค่าร้านแนะนำพลัส · 1 รายการ/); for (const x of [`ฐาน ${baht(base)} บาท · อัตรา 3%`, `<td>${baht(amount)}</td>`, `<td>${baht(amount + vat)}</td>`]) assert.ok(page.includes(x), x);
    const [inv] = (await w.shopApi(shop, '/invoices')).json.invoices; assert.deepEqual([inv.plusFee, inv.commission, inv.subtotal, inv.vat, inv.balance], [amount, 0, amount, vat, amount + vat]);
    } finally { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } await done(); }
  });
});
