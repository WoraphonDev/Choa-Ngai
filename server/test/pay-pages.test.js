/* Where a traveller goes to pay and comes back from (server/routes/pay-link.js), what the pages are told afterwards, and the pretend provider's
   own page (mock-beam/page.js): each of its buttons, as a browser presses it, through our own webhook. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createPretend } from '../../mock-beam/page.js';
import { mountPayBack } from '../routes/pay-link.js';
import { Hono } from 'hono';
import { beamWorld } from './beam-world.js';
import { SKIP } from './hold-world.js';

let B, w, pretend; const timers = [];
before(async () => { if (SKIP) return; pretend = createPretend({ later: (fn, ms) => timers.push({ fn, ms }) }); B = await beamWorld({ pretend }); w = B.w; });
after(async () => { await B?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const facts = async (b, dates) => (await B.get(`/bookings/${b.ref}/pay${dates ? '?dates=1' : ''}`, b.who)).json;
/** a button of the page, as a browser sends it → where it goes next */
const button = async (url, what) => { const r = await B.app.request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `do=${what}` }); assert.equal(r.status, 303, `${what} ${r.status}`); await B.runner.runOnce(); return r.headers.get('location'); };
const page = async (url, app = B.app) => { const r = await app.request(url); return { status: r.status, text: await r.text(), h: r.headers }; };
const urlFor = async (b) => { const r = await B.press(b); assert.equal(r.status, 200, r.text); return r.json.url; };

test('the way back: a path with no #, on to the booking’s own page of this site and nowhere else, kept by nobody', async () => {
  const app = new Hono(); mountPayBack(app); const go = async (p) => { const r = await app.request(`http://site.example${p}`); return [r.status, r.headers.get('location'), r.headers.get('x-robots-tag'), r.headers.get('cache-control')]; }, kept = ['noindex, nofollow', 'no-store'];
  assert.deepEqual(await go('/pay/back/1234.567.890'), [302, '/#/booking-payment/1234.567.890?back=pay', ...kept]); assert.deepEqual(await go('/pay/back/1234.567.890/dates'), [302, '/#/trips/1234.567.890?back=pay', ...kept]);
  for (const p of ['/pay/back/https:%2F%2Fevil.example', '/pay/back/%2F%2Fevil.example', '/pay/back/x', '/pay/back/1234.567.890%0d%0aset-cookie:x', '/pay/back/..%2F..', '/pay/back/1234.567.890?next=https://evil.example&status=PAID']) { const [status, to] = await go(p); assert.equal(status, 302, p); assert.ok(['/#/trips', '/#/booking-payment/1234.567.890?back=pay'].includes(to), `${p} → ${to}`); }
  for (const p of ['/pay/back', '/pay/back/', '/pay/back/1234.567.890/other', '/pay']) assert.equal((await app.request(p)).status, 404, p);
});
T('each thing paid for comes back to its own page, and coming back changes nothing', async () => {
  for (const [kind, at] of [['booking', ''], ['part', ''], ['dates', '/dates']]) { const b = await B.made[kind](), url = await urlFor(b); assert.match(url, /^\/api\/mock-pay\/[0-9a-f]+$/); const { back, cancel } = B.mock.page(url.split('/').at(-1)); assert.equal(back, `https://site.example/pay/back/${b.ref}${at}`); assert.equal(cancel, back); const was = await B.state(b); await B.app.request(new URL(back).pathname); assert.equal(await B.state(b), was); }
});
T('what the pages are told: given a way to pay, answered, used, late, looked at by a person, and to nobody else', async () => {
  const b = await B.booking(), none = { linked: false, answered: null, used: false, late: false, review: false }; assert.deepEqual(await facts(b), none); assert.equal((await B.get(`/bookings/${b.ref}/payment`, b.who)).json.feePayment.linked, undefined);
  const url = await urlFor(b); assert.deepEqual(await facts(b), { ...none, linked: true }); for (const p of [`/bookings/${b.ref}`, `/bookings/${b.ref}/payment`]) assert.equal(((await B.get(p, b.who)).json.booking ?? (await B.get(p, b.who)).json).feePayment.linked, true, p);
  await B.post(`/bookings/${b.ref}/pay/check`, b.who); await B.runner.runOnce(); const x = await B.post(`/bookings/${b.ref}/pay/check`, b.who); assert.ok(x.json.answered >= 0 && x.json.answered < 5); assert.equal(x.json.used, false); assert.equal((await B.get(`/bookings/${b.ref}/pay`, await B.person())).status, 404); assert.equal((await B.app.request(`/api/bookings/${b.ref}/pay`)).status, 401);
  await button(url, 'card'); assert.deepEqual([(await facts(b)).used, (await facts(b)).late], [true, false]);
  const l = await B.booking(); await urlFor(l); const id = (await B.link(l)).providerLinkId; await B.expired(l); B.mock.pay(id); await B.WAYS.message(l); assert.deepEqual([(await facts(l)).used, (await facts(l)).late], [true, true]);
  const o = await B.booking(); B.mock.pay(await B.opened(o)); const [m] = B.mock.take(); await B.send(B.mock.sign('charge.succeeded', JSON.stringify({ ...JSON.parse(m.body), amount: 2900 }))); await B.runner.runOnce(); assert.equal((await facts(o)).review, true); assert.equal((await facts(o)).used, false);
  const d = await B.dates(); assert.equal((await facts(d, true)).linked, false); await button(await urlFor(d), 'promptpay'); assert.equal((await facts(d, true)).used, true); assert.equal((await facts(d, true)).ended, null, 'paid'); assert.equal((await facts(d)).linked, false, 'its own fee was pretended'); assert.doesNotMatch(JSON.stringify(await facts(d, true)), /[0-9a-f]{8,}|CARD|QR/);
});
T('new dates that ran out unpaid: how long ago, for the page to say so; and a booking whose dates were never changed says nothing', async () => {
  const d = await B.dates(); await urlFor(d); assert.equal((await facts(d, true)).ended, null, 'it still waits'); await w.owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update booking.date_changes set expires_at = now() - interval '1 minute' where booking_id = ${d.id}`; }); await w.owner`select booking.expire_due()`;
  const x = await facts(d, true); assert.deepEqual([x.linked, x.used], [true, false]); assert.ok(x.ended >= 0 && x.ended < 60, String(x.ended)); const b = await B.booking(); await urlFor(b); assert.deepEqual([(await facts(b, true)).linked, (await facts(b, true)).ended], [false, undefined], 'not its own fee taken for new dates');
});
T('the pretend page says so in both languages, asks for no card, looks like nobody’s, and is kept by nobody', async () => {
  const b = await B.booking(), p = await page(await urlFor(b)); assert.equal(p.status, 200); for (const s of [/หน้าจ่ายเงินจำลอง ไม่มีเงินจริง/, /Pretend payment page\. No real money/, /฿30/, new RegExp(b.ref)]) assert.match(p.text, s); assert.doesNotMatch(p.text, /beam|<input|<img|<script|https?:\/\/(?!site\.example)/i); assert.match(p.h.get('x-robots-tag'), /noindex/); assert.match(p.h.get('content-security-policy'), /default-src 'none'/);
  for (const what of ['card', 'promptpay', 'fail', 'leave', 'late', 'twice']) assert.match(p.text, new RegExp(`value="${what}"`)); assert.doesNotMatch(p.text, /value="arrive"/); assert.match(p.text, new RegExp(`href="https://site\\.example/pay/back/${b.ref}"`));
  const gone = await page('/api/mock-pay/nosuchlink'); assert.equal(gone.status, 404); assert.match(gone.text, /กลับไปกดจ่ายอีกครั้ง/); const bad = await B.app.request(await urlFor(b), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=constructor' }); assert.equal(bad.status, 303); assert.equal(await B.state(b), 'awaiting_payment');
});
T('its buttons, one by one, and what becomes of the booking', async () => {
  for (const what of ['card', 'promptpay']) { const b = await B.booking(), to = await button(await urlFor(b), what); assert.equal(to, `https://site.example/pay/back/${b.ref}`); assert.deepEqual([await B.state(b), await B.outcome(b)], ['confirmed', ['applied']], what); }
  { const b = await B.booking(), url = await urlFor(b); assert.match(await button(url, 'fail'), /said=fail$/); assert.equal(await B.state(b), 'awaiting_payment'); assert.match((await page(`${url}?said=fail`)).text, /ลองใหม่ได้/); await button(url, 'card'); assert.equal(await B.state(b), 'confirmed', 'the same link again'); assert.match((await page(url)).text, /จ่ายแล้ว/); assert.match(await button(url, 'card'), /said=over$/); assert.equal((await B.charges(b)).length, 1); }
  { const b = await B.booking(), url = await urlFor(b); await button(url, 'leave'); assert.equal(await B.state(b), 'awaiting_payment'); assert.match((await page(url)).text, /value="arrive"/); await B.expired(b); await button(url, 'arrive'); assert.deepEqual([await B.state(b), await B.outcome(b)], ['confirmed', ['applied late']]); }
  { const b = await B.booking(), url = await urlFor(b); timers.length = 0; await button(url, 'late'); assert.equal(timers.length, 1); assert.ok(timers[0].ms > 15 * 60_000 && timers[0].ms < 16 * 60_000, String(timers[0].ms)); await B.expired(b); await w.hold(b.shop, await B.person()); timers[0].fn(); await new Promise((r) => { setTimeout(r, 300); }); await B.runner.runOnce(); assert.deepEqual(await B.outcome(b), ['refund sold_out']); }
  { const b = await B.booking(); await button(await urlFor(b), 'twice'); assert.equal(await B.state(b), 'confirmed'); assert.deepEqual((await B.outcome(b)).sort(), ['applied', 'refund duplicate']); assert.equal((await B.get(`/bookings/${b.ref}`, b.who)).json.booking.feeMoney.returning, 3000); }
});
T('started again, its links are gone: nobody is left at one, a new press makes a new link, and what is over says nothing for ever', async () => {
  const open = await B.booking(), making = await B.booking(), closing = await B.booking(), paid = await B.booking(), first = await urlFor(open); await B.runner.links.prepare({ customerId: making.who.id, bookingId: making.id }); await urlFor(closing); await B.expired(closing); await button(await urlFor(paid), 'card');
  await createPretend().forgetLost(w.worker); assert.deepEqual([(await B.link(open)).status, (await B.link(making)).status, (await B.link(closing)).status, (await B.link(paid)).status], ['disabled', 'failed', 'disabled', 'paid']);
  assert.equal((await w.owner`select count(*)::int as n from pay.fee_links where mode = 'mock' and ask_at is not null`)[0].n, 0); const again = await urlFor(open); assert.notEqual(again, first); await button(again, 'card'); assert.equal(await B.state(open), 'confirmed'); assert.equal((await B.get(`/bookings/${closing.ref}`, closing.who)).json.booking.feeMoney, undefined, 'not "checking" with nobody to ask'); assert.equal(await B.state(paid), 'confirmed');
});
T('on any other machine there is no such page', async () => {
  const b = await B.booking(), url = await urlFor(b); for (const env of [{ FEE_PAYMENTS: 'simulate' }, { FEE_PAYMENTS: 'beam' }, {}]) { const app = w.make(env); assert.equal((await page(url, app)).status, 404); assert.equal((await app.request(url, { method: 'POST', body: 'do=card' })).status, 404); }
  assert.equal((await w.make({ FEE_PAYMENTS: 'simulate' }).request(`/pay/back/${b.ref}`)).status, 302, 'the way back is on all of them');
});
T('confirmed by a payment at the provider, in time or late: the shop’s phone may be read in the chat from that moment', async () => {
  for (const late of [false, true]) {
    const b = await B.booking(), first = await B.post('/me/threads', b.who, { shop: b.shop.slug, body: 'สอบถามครับ' }), id = first.json.threadId, read = async () => (await B.get(`/me/threads/${id}`, b.who)); assert.equal((await read()).json.open ?? (await read()).json.thread?.open, false); const url = await urlFor(b);
    const write = (body) => w.shopApi(b.shop, `/threads/${id}/messages`, { method: 'POST', body: { body } }); await write('โทร 081-234-5678 ได้เลย'); assert.doesNotMatch((await read()).text, /234-5678/);
    if (late) { await button(url, 'leave'); await B.expired(b); await button(url, 'arrive'); } else await button(url, 'card'); assert.equal(await B.state(b), 'confirmed'); assert.equal((await read()).json.open ?? (await read()).json.thread?.open, true, late ? 'late' : 'in time'); await write('โทร 081-234-5679 ได้เลย'); assert.match((await read()).text, /234-5679/);
  }
});
