/* The connector to Beam (server/pay/), against the pretend one (mock-beam/core.js): what it sends, what it makes of each answer, and
   what it never says. Nothing here has a database, a real key or a network: a connection of any kind fails the test. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { inspect } from 'node:util';
import { createMockBeam } from '../../mock-beam/core.js';
import { createBeam, MAX_WEBHOOK } from '../pay/beam.js';
import { COMMANDS, PayError, payProvider } from '../pay/provider.js';

const real = { connect: net.Socket.prototype.connect, fetch: globalThis.fetch, log: {} }, said = [];
before(() => {
  net.Socket.prototype.connect = () => { throw new Error('a test of Beam opened a connection'); }; globalThis.fetch = () => { throw new Error('a test of Beam used the real fetch'); };
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { real.log[k] = console[k]; console[k] = (...a) => { said.push(a.map((x) => inspect(x, { depth: 8 })).join(' ')); }; }
});
after(() => { net.Socket.prototype.connect = real.connect; globalThis.fetch = real.fetch; Object.assign(console, real.log); });

const key = () => randomUUID(), HOUR = 3600_000;
const open = async (o) => { const mock = createMockBeam(o); return { mock, pay: await payProvider({ FEE_PAYMENTS: 'beam-mock' }, { mock, timeoutMs: 40 }) }; };
const ask = (over = {}) => ({ reference: randomUUID(), key: key(), amount: 13000, expiresAt: new Date(Date.now() + 15 * 60_000), description: 'ค่าจอง 5278.252.342', returnUrl: 'https://shop.example/#/booking-payment/5278.252.342', ...over });
const refundOf = (chargeId, over = {}) => ({ chargeId, amount: 13000, refundId: randomUUID(), key: key(), ...over });
/** it throws a PayError of this kind and code */
const is = (kind, code) => (e) => { assert.ok(e instanceof PayError, String(e)); assert.deepEqual([e.kind, code ? e.code : null], [kind, code ?? null], e.message); return true; };
const paid = async (b, how, over) => { const a = ask(over), l = await b.pay.createLink(a); return { a, l, chargeId: b.mock.pay(l.linkId, how) }; };
/** a connector whose every answer is this one */
const answered = (status, body, over = {}) => createBeam({ mode: 'mock', merchantId: 'mock-merchant', apiKey: 'mock-api-key', webhookKeys: [], fetch: async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }), timeoutMs: 40, ...over });

/* ---------- 1: said each time ---------- */
test('a link takes a card and PromptPay and nothing else, asks for no phone and no address, ends when we say, for the amount we say', async () => {
  const b = await open(), a = ask(), l = await b.pay.createLink(a), p = b.mock.page(l.linkId);
  assert.deepEqual(p, { status: 'ACTIVE', amount: 13000, methods: ['CARD', 'QR_PROMPT_PAY'], asksPhone: false, asksAddress: false, back: a.returnUrl, cancel: a.returnUrl });
  const sent = b.mock.requests[0].body; assert.deepEqual([sent.feeType, sent.expiresAt, sent.order.netAmount, sent.order.currency, sent.order.referenceId, sent.collectPhoneNumber], ['TRANSACTION_FEE', a.expiresAt.toISOString(), 13000, 'THB', a.reference, false]);
  for (const k of ['LINE_PAY', 'KRUNGSRI_APP', 'SPAY_LATER', 'CARD_INSTALLMENTS', 'ALIPAY']) assert.throws(() => b.mock.pay(l.linkId, { method: k }), /does not take/);
  b.mock.advance(15 * 60_000 + 1); assert.equal((await b.pay.readLink(l.linkId)).status, 'EXPIRED'); assert.throws(() => b.mock.pay(l.linkId), /EXPIRED/);
});
test('left to itself Beam gives the rest: every way of paying, a phone asked for, a link without an end, and all of a payment back', async () => {
  const mock = createMockBeam(), auth = `Basic ${Buffer.from(`${mock.settings.merchantId}:${mock.settings.apiKey}`).toString('base64')}`, post = async (path, body) => (await mock.fetch(`https://api.beam-mock.invalid/api/v1/${path}`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body) })).json();
  const { id } = await post('payment-links', { order: { currency: 'THB', netAmount: 5000 } }), p = mock.page(id); assert.ok(p.methods.length > 8 && p.asksPhone); mock.advance(1000 * HOUR); assert.equal(mock.page(id).status, 'ACTIVE');
  for (const body of [{}, { amount: 0 }]) { const c = mock.pay((await post('payment-links', { order: { currency: 'THB', netAmount: 5000 } })).id), before = mock.balance; await post('refunds', { chargeId: c, ...body }); assert.equal(before - mock.balance, 5000); }
});

/* ---------- 2: the amount that goes back ---------- */
test('a refund is whole satang above nothing, or it is stopped before it is asked; our number goes with it and comes back', async () => {
  const b = await open(), { chargeId } = await paid(b), before = b.mock.requests.length;
  for (const amount of [0, -1, 0.5, 100.01, NaN, Infinity, '13000', null, undefined, 2 ** 53]) await assert.rejects(b.pay.refund(refundOf(chargeId, { amount })), is('refused', 'amount'), String(amount));
  await assert.rejects(b.pay.refund(refundOf(chargeId, { refundId: 'R-1' })), is('refused', 'refund_id')); await assert.rejects(b.pay.refund(refundOf(chargeId, { refundId: undefined })), is('refused', 'refund_id')); assert.equal(b.mock.requests.length, before, 'nothing was sent');
  const r = refundOf(chargeId, { amount: 3000 }), { providerRefundId } = await b.pay.refund(r); assert.deepEqual(b.mock.requests.at(-1).body.amount, 3000);
  b.mock.finishRefund(providerRefundId); const seen = await b.pay.readRefund(providerRefundId); assert.deepEqual([seen.status, seen.amount, seen.refundId, seen.chargeId], ['SUCCEEDED', 3000, r.refundId, chargeId]);
});
test('part of it goes back for a card only; what each way of paying can give back is told with the payment', async () => {
  const b = await open(), card = await paid(b), qr = await paid(b, { method: 'QR_PROMPT_PAY' }); const [c] = (await b.pay.chargesOf({ linkId: card.l.linkId })).charges, [q] = (await b.pay.chargesOf({ linkId: qr.l.linkId })).charges; assert.deepEqual([c.refundable, q.refundable], ['part', 'full']);
  await b.pay.refund(refundOf(card.chargeId, { amount: 1000 })); await assert.rejects(b.pay.refund(refundOf(qr.chargeId, { amount: 1000 })), is('refused', 'API_VALIDATION_ERROR')); await b.pay.refund(refundOf(qr.chargeId));
  for (const m of ['LINE_PAY', 'TRUE_MONEY', 'SHOPEE_PAY', 'KRUNGTHAI_NEXT', 'SPAY_LATER', 'A_NEW_ONE']) { const one = { data: [{ ...shape(), paymentMethod: { paymentMethodType: m } }], totalCount: 1 }; assert.equal((await answered(200, one).chargesOf({ linkId: 'linkabc1' })).charges[0].refundable, 'none', m); }
});

/* ---------- 3: keys and asking twice ---------- */
test('no command that does something makes its own key, and none asks twice', async () => {
  const b = await open(), { l, chargeId } = await paid(b), n = b.mock.requests.length;
  for (const bad of [undefined, null, '', 'short', 'with space in the key', 'x'.repeat(256), 5]) { await assert.rejects(b.pay.createLink(ask({ key: bad })), is('refused', 'no_key')); await assert.rejects(b.pay.refund(refundOf(chargeId, { key: bad })), is('refused', 'no_key')); await assert.rejects(b.pay.disableLink(l.linkId, { key: bad }), is('refused', 'no_key')); }
  await assert.rejects(b.pay.disableLink(l.linkId), is('refused', 'no_key')); assert.equal(b.mock.requests.length, n);
  const acts = { createLink: () => b.pay.createLink(ask()), refund: () => b.pay.refund(refundOf(chargeId)), disableLink: () => b.pay.disableLink(l.linkId, { key: key() }), readLink: () => b.pay.readLink(l.linkId), chargesOf: () => b.pay.chargesOf({ linkId: l.linkId }), transactions: () => b.pay.transactions() };
  for (const [name, act] of Object.entries(acts)) for (const t of ['before', 'busy', 'server_error', 'slow']) { const at = b.mock.requests.length; b.mock.trouble(t); await assert.rejects(act(), PayError, `${name} ${t}`); assert.equal(b.mock.requests.length, at + 1, `${name} ${t}: once`); }
});
test('the same key is the same link and the same refund for 12 hours, another request with it is not known, and after 12 hours it pays twice', async () => {
  const b = await open(), a = ask(), one = await b.pay.createLink(a), two = await b.pay.createLink(a); assert.equal(one.linkId, two.linkId); await assert.rejects(b.pay.createLink({ ...a, amount: 14000 }), is('unknown', 'unexpected_answer'), 'what the key was used for may have been done');
  const { chargeId } = await paid(b), r = refundOf(chargeId, { amount: 1000 }), before = b.mock.balance; const first = await b.pay.refund(r); b.mock.finishRefund(first.providerRefundId); assert.equal((await b.pay.refund(r)).providerRefundId, first.providerRefundId); assert.equal(before - b.mock.balance, 1000);
  b.mock.advance(12 * HOUR); assert.notEqual((await b.pay.refund(r)).providerRefundId, first.providerRefundId); assert.equal(before - b.mock.balance, 2000, 'which is why it is looked for first');
});
test('a refund whose answer was lost is found again by our number', async () => {
  const b = await open(), { a, chargeId } = await paid(b), r = refundOf(chargeId); b.mock.trouble('after'); await assert.rejects(b.pay.refund(r), is('unknown', 'no_answer')); assert.equal((await b.pay.transactions({ reference: a.reference })).total, 1, 'nothing to see while it is on its way');
  await assert.rejects(b.pay.refund({ ...r, key: key() }), is('waiting', 'REFUND_PENDING')); const { providerRefundId } = await b.pay.refund(r); b.mock.finishRefund(providerRefundId);
  const back = (await b.pay.transactions({ reference: a.reference })).rows.filter((x) => x.type !== 'PAYMENT'); assert.equal(back.length, 1); assert.equal((await b.pay.readRefund(back[0].transactionId)).refundId, r.refundId);
});

/* ---------- 4: four kinds of trouble ---------- */
test('no answer to something that does: never known, whether it was done or not; to a question: ask again', async () => {
  const b = await open(), { l, chargeId } = await paid(b);
  const does = [() => b.pay.createLink(ask()), () => b.pay.refund(refundOf(chargeId)), () => b.pay.disableLink(l.linkId, { key: key() })], asks = [() => b.pay.readLink(l.linkId), () => b.pay.chargesOf({ linkId: l.linkId }), () => b.pay.transactions()];
  for (const [t, code, status] of [['before', 'no_answer', null], ['slow', 'timeout', null], ['server_error', 'server_error', 503]]) { for (const f of does) { b.mock.trouble(t); await assert.rejects(f(), (e) => is('unknown', code)(e) && e.status === status, t); } for (const f of asks) { b.mock.trouble(t); await assert.rejects(f(), is('retry', code), t); } }
  for (const t of ['after', 'server_error_after']) { b.mock.trouble(t); await assert.rejects(b.pay.createLink(ask()), is('unknown')); }
  for (const f of [...does, ...asks]) { b.mock.trouble('busy'); await assert.rejects(f(), is('retry', 'TOO_MANY_REQUESTS_ERROR')); for (const t of ['strange_code', 'redirect']) { b.mock.trouble(t); await assert.rejects(f(), is('unknown', 'unexpected_answer'), t); } }
  for (const f of [does[0], ...asks]) { b.mock.trouble('not_json'); await assert.rejects(f(), is('unknown', 'unexpected_answer')); }
});
test('a refusal is known by its status and its code together; every other answer is not known', async () => {
  const err = (errorCode) => ({ code: 1, message: 'm', error: { errorCode, errorMessage: 'm' } }), tell = (status, body) => answered(status, body).refund(refundOf('ch_abcd1234'));
  for (const [s, c] of [[400, 'API_VALIDATION_ERROR'], [400, 'INVALID_JSON_ERROR'], [401, 'INVALID_CREDENTIALS_ERROR'], [403, 'NO_PERMISSION_ERROR'], [403, 'OPERATION_NOT_ALLOWED_ERROR'], [404, 'NOT_FOUND_ERROR'], [422, 'MERCHANT_STATUS_INVALID_ERROR']]) await assert.rejects(tell(s, err(c)), is('refused', c));
  for (const c of ['CHARGE_PENDING', 'REFUND_PENDING']) await assert.rejects(tell(422, err(c)), is('waiting', c));
  for (const [s, body] of [[400, err('REFUND_PENDING')], [422, err('API_VALIDATION_ERROR')], [409, err('REQUEST_CONFLICT_ERROR')], [412, err('IDEMPOTENCY_KEY_ERROR')], [422, err('BALANCE')], [404, '<html>'], [403, {}], [429, 'slow down'], [400, { error: null }], [400, err(['API_VALIDATION_ERROR'])], [418, err('NOT_FOUND_ERROR')], [200, { refundId: 're_abcd1234' }], [202, {}]]) await assert.rejects(tell(s, body), is('unknown', 'unexpected_answer'), `${s} ${JSON.stringify(body)}`);
  const b = await open({ balance: 0 }), { chargeId } = await paid(b); b.mock.balance = 100; await assert.rejects(b.pay.refund(refundOf(chargeId)), is('unknown', 'unexpected_answer'), 'not enough in Beam: the guide names no code, so it is looked at');
  await assert.rejects(b.pay.readLink('nosuchlink'), is('refused', 'NOT_FOUND_ERROR'));
});

/* ---------- 5: what comes back is checked ---------- */
function shape(over = {}) { return { chargeId: 'ch_abcd1234', merchantId: 'mock-merchant', referenceId: 'someone-else', status: 'SUCCEEDED', currency: 'THB', amount: 13000, source: 'PAYMENT_LINK', sourceId: 'linkabc1', transactionTime: '2027-01-10T14:00:00.123+07:00', paymentMethod: { paymentMethodType: 'CARD' }, ...over }; }
test('a payment, a refund, a link or a transaction with anything out of place is not used', async () => {
  const charges = (over, total = 1) => answered(200, { data: [shape(over)], totalCount: total }).chargesOf({ linkId: 'linkabc1' }); const read = await charges({}), [ok] = read.charges; assert.deepEqual([read.paid, read.unread, read.doubtful], ['yes', 0, 0]); assert.deepEqual([ok.chargeId, ok.amount, ok.reference, ok.paidAt.toISOString()], ['ch_abcd1234', 13000, null, '2027-01-10T07:00:00.123Z']);
  for (const x of [{ currency: 'USD' }, { currency: undefined }, { amount: '13000' }, { amount: 130.5 }, { amount: 0 }, { amount: -1 }, { status: 'PAID' }, { chargeId: 'a b' }, { chargeId: null }, { merchantId: 'another' }, { sourceId: 'linkabc2' }, { source: 'API' }, { transactionTime: null }, { transactionTime: '10/01/2027' }, { transactionTime: '2027-01-10T14:00:00' }, { paymentMethod: null }]) { const y = await charges(x); assert.deepEqual([y.charges, y.paid, y.unread, y.doubtful], [[], 'unknown', 0, 1], JSON.stringify(x)); }
  await assert.rejects(charges({}, 2), is('unknown'), 'half a list'); await assert.rejects(answered(200, { data: null, totalCount: 0 }).chargesOf({ linkId: 'linkabc1' }), is('unknown', 'bad_answer')); await assert.rejects(answered(200, []).readLink('linkabc1'), is('unknown'));
  const link = { paymentLinkId: 'linkabc1', merchantId: 'mock-merchant', status: 'PAID', order: { netAmount: 100, currency: 'THB', referenceId: null }, expiresAt: null }; assert.equal((await answered(200, link).readLink('linkabc1')).status, 'PAID');
  for (const x of [{ status: 'OPEN' }, { paymentLinkId: 'linkabc2' }, { order: null }, { order: { ...link.order, currency: 'JPY' } }, { merchantId: 'x' }]) await assert.rejects(answered(200, { ...link, ...x }).readLink('linkabc1'), is('unknown', 'bad_answer'), JSON.stringify(x));
  const back = { refundId: 're_abcd1234', chargeId: 'ch_abcd1234', merchantId: 'mock-merchant', amount: 5, currency: 'THB', status: 'PENDING', refundReason: 'by hand' }; assert.equal((await answered(200, back).readRefund('re_abcd1234')).refundId, null);
  for (const x of [{ status: 'DONE' }, { amount: null }, { currency: 'EUR' }, { refundId: 're_other000' }]) await assert.rejects(answered(200, { ...back, ...x }).readRefund('re_abcd1234'), is('unknown', 'bad_answer')); await assert.rejects(answered(201, {}).refund(refundOf('ch_abcd1234')), is('unknown', 'bad_answer'));
});
test('the page to pay on is https at Beam’s own address for the mode, and of that very link', async () => {
  const make = (mode, url) => createBeam({ mode, merchantId: 'm-1', apiKey: 'mock-api-key', fetch: async () => new Response(JSON.stringify({ id: 'linkabc1', url }), { status: 201 }) }).createLink(ask());
  const live = 'https://pay.beamcheckout.com/m-1/linkabc1', play = 'https://playground-pay.beamcheckout.com/m-1/linkabc1'; assert.equal((await make('live', live)).url, live); assert.equal((await make('playground', play)).url, play);
  for (const [mode, url] of [['live', play], ['playground', live], ['live', live.replace('https', 'http')], ['live', 'https://pay.beamcheckout.com.evil.example/m-1/linkabc1'], ['live', 'https://evil.example/pay.beamcheckout.com/linkabc1'], ['live', 'https://pay.beamcheckout.com@evil.example/m-1/linkabc1'], ['live', 'https://a:b@pay.beamcheckout.com/m-1/linkabc1'], ['live', 'https://pay.beamcheckout.com:8443/m-1/linkabc1'], ['live', 'javascript:alert(1)//linkabc1'], ['live', 'https://pay.beamcheckout.com/m-1/another1'], ['live', null], ['mock', live]]) await assert.rejects(make(mode, url), is('unknown', 'bad_answer'), `${mode} ${url}`);
});
test('one row that is not right hides no other; whether money came in is never "no" while a row that may say so cannot be read', async () => {
  const of = (rows, total = rows.length) => answered(200, { data: rows, totalCount: total }).chargesOf({ linkId: 'linkabc1' }), good = shape(), n = (o) => ({ chargeId: `ch_${randomUUID()}`, ...o }), said4 = (r) => [r.charges.length, r.paid, r.unread, r.doubtful];
  const failed = shape(n({ status: 'FAILED', amount: null, transactionTime: null })), waits = shape(n({ status: 'PENDING', paymentMethod: null })), strange = shape(n({ status: 'SETTLED' })), silent = shape(n({ status: undefined })), broken = shape(n({ transactionTime: 'yesterday' }));
  assert.deepEqual(said4(await of([failed, good, waits])), [1, 'yes', 2, 0]); assert.equal((await of([failed, good])).charges[0].chargeId, good.chargeId); assert.deepEqual(said4(await of([failed, waits])), [0, 'no', 2, 0]); assert.deepEqual(said4(await of([])), [0, 'no', 0, 0]);
  for (const x of [strange, silent, broken, null, 'x', shape(n({ currency: 'USD' })), shape(n({ merchantId: 'another' })), shape(n({ sourceId: 'linkabc2' })), shape({ chargeId: '' })]) { assert.deepEqual(said4(await of([failed, x])), [0, 'unknown', 1, 1], JSON.stringify(x)); assert.deepEqual(said4(await of([good, x])), [1, 'yes', 0, 1], 'and still told when another came in'); }
  await assert.rejects(of([good, broken], 3), is('unknown', 'list_not_whole')); await assert.rejects(of([good, good], 2), is('unknown', 'list_not_whole'), 'the same one twice is one'); const many = Array.from({ length: 101 }, () => shape(n({ status: 'FAILED', failureCode: 'CH_CARD_DECLINED' }))), pages = (rows) => createBeam({ mode: 'mock', merchantId: 'mock-merchant', apiKey: 'mock-api-key', fetch: async (url) => { const from = Number(new URL(url).searchParams.get('offset')); return new Response(JSON.stringify({ data: rows.slice(from, from + 100), totalCount: rows.length }), { status: 200 }); } }).chargesOf({ linkId: 'linkabc1' });
  assert.deepEqual(said4(await pages([...many, good])), [102, 'yes', 0, 0]); await assert.rejects(pages([...many, shape({ chargeId: null })]), is('unknown', 'list_not_whole'), 'over pages, one with no number may be one seen twice');
});
test('all the tries at one link are seen, however many pages they take', async () => {
  const b = await open(), l = await b.pay.createLink(ask()); for (let i = 0; i < 130; i++) b.mock.pay(l.linkId, { succeeds: false }); const good = b.mock.pay(l.linkId); const { charges: all, paid: came } = await b.pay.chargesOf({ linkId: l.linkId }); assert.deepEqual([all.length, came], [131, 'yes']); assert.deepEqual(all.filter((c) => c.status === 'SUCCEEDED').map((c) => c.chargeId), [good]); assert.equal(all.find((c) => c.status === 'FAILED').failureCode, 'CH_CARD_DECLINED');
});

/* ---------- 6: messages ---------- */
const GUIDE = { key: 'KOFELguf5L1ltuDlkDHGUkPPnQhrgYYijTR4Fqh7APc=', signature: '1XzWtJHZ9Y1tmjkA/XZUIn1ZHrUQp1d0Ms0oDQfJBto=',   // the guide's own example (webhook-authentication), key and all: public, and of no account
  body: '{"chargeId":"ch_30GtUweMWec7r2hHIsV5xxQeJKp","merchantId":"m_2sHxsByPwESKYM4nMwdEBdhubPS","referenceId":"order#10001","status":"SUCCEEDED","currency":"THB","amount":3000000,"source":"PAYMENT_LINK","sourceId":"57Iot6c11o","transactionTime":"2025-07-23T10:16:12Z","paymentMethod":{"paymentMethodType":"CARD","card":{"last4":"1111","brand":"VISA"},"cardInstallments":null,"cardNetworkToken":null,"qrPromptPay":null,"alipay":null,"weChatPay":null,"trueMoney":null,"linePay":null,"shopeePay":null,"bangkokBankApp":null,"kPlus":null,"scbEasy":null,"krungsriApp":null},"failureCode":"","customer":{"primaryPhone":{"countryCode":"+66","number":"0958051075"},"email":"","deliveryAddress":{"contactName":"","phone":{"countryCode":"","number":""},"address":{"streetAddress":"","city":"","country":"","postCode":""}}},"createdAt":"2025-07-23T10:15:56.102401Z","updatedAt":"2025-07-23T10:16:17.418991Z"}' };
const hears = (webhookKeys, merchantId = 'm_2sHxsByPwESKYM4nMwdEBdhubPS') => createBeam({ mode: 'mock', merchantId, apiKey: 'mock-api-key', webhookKeys });
const heads = (event, signature) => new Headers({ 'x-beam-event': event, ...(signature !== undefined && { 'x-beam-signature': signature }) });
test('the guide’s own example is right, byte for byte, and only what is needed comes out of it', () => {
  const body = Buffer.from(GUIDE.body), other = randomBytes(32).toString('base64'), h = heads('charge.succeeded', GUIDE.signature), r = hears([GUIDE.key]).readWebhook({ body, headers: h });
  assert.deepEqual({ ...r, paidAt: r.paidAt.toISOString(), bodySha256: r.bodySha256.length }, { event: 'charge.succeeded', known: true, resourceId: 'ch_30GtUweMWec7r2hHIsV5xxQeJKp', bodySha256: 64, chargeId: 'ch_30GtUweMWec7r2hHIsV5xxQeJKp', status: 'SUCCEEDED', amount: 3000000, reference: null, linkId: '57Iot6c11o', method: 'CARD', refundable: 'part', paidAt: '2025-07-23T10:16:12.000Z', failureCode: null });
  for (const keys of [[other, GUIDE.key], [GUIDE.key, other]]) assert.equal(hears(keys).readWebhook({ body, headers: h }).known, true, 'the old key and the new one');
  const no = (keys, b, hh, code) => assert.throws(() => hears(keys).readWebhook({ body: b, headers: hh }), is('refused', code)); no([], body, h, 'no_key'); no([''], body, h, 'no_key'); no(['not base64!'], body, h, 'no_key'); no([other], body, h, 'bad_signature');
  no([GUIDE.key], Buffer.from(GUIDE.body.replace('3000000', '3000001')), h, 'bad_signature'); no([GUIDE.key], Buffer.from(`${GUIDE.body} `), h, 'bad_signature'); no([GUIDE.key], Buffer.from(JSON.stringify(JSON.parse(GUIDE.body), null, 1)), h, 'bad_signature');
  for (const s of [undefined, '', 'x', GUIDE.signature.slice(0, -1), `${GUIDE.signature}, ${GUIDE.signature}`, Buffer.alloc(32).toString('base64')]) no([GUIDE.key], body, heads('charge.succeeded', s), 'bad_signature');
  no([GUIDE.key], GUIDE.body, h, 'not_raw'); no([GUIDE.key], JSON.parse(GUIDE.body), h, 'not_raw'); no([GUIDE.key], Buffer.alloc(MAX_WEBHOOK + 1), h, 'too_large');
});
test('a signed message that cannot be read says which it was and why, in words of ours', async () => {
  const b = await open(); await paid(b); const [m] = b.mock.take(), c = JSON.parse(m.body), about = (over, event = 'charge.succeeded') => { try { b.pay.readWebhook(b.mock.sign(event, typeof over === 'string' ? over : JSON.stringify({ ...c, ...over }))); } catch (e) { return e.about; } return null; };
  for (const [over, why] of [[{ amount: null }, 'amount'], [{ currency: 'USD' }, 'currency'], [{ status: 'NEW' }, 'status'], [{ merchantId: 'x' }, 'merchant'], [{ chargeId: 'a b' }, 'id'], [{ transactionTime: '' }, 'time'], [{ paymentMethod: null }, 'method'], ['{', 'shape']]) { const a = about(over); assert.deepEqual([a.event, a.why, a.bodySha256.length, Object.keys(a).length], ['charge.succeeded', why, 64, 3]); }
  assert.deepEqual([about({}, 'mock.payer@example.com').event, about({}, 'x'.repeat(300)).event], [null, null], 'a name that is not one is not repeated'); assert.throws(() => b.pay.readWebhook({ ...m, body: Buffer.from('{}') }), (e) => e.about === undefined); assert.deepEqual([b.pay.provider, b.pay.mode], ['beam', 'mock']);
});
test('the name of the event is not signed, so the body has to bear it out; another merchant’s message and a broken one are not used', async () => {
  const b = await open(), { chargeId } = await paid(b, { succeeds: false }), [m] = b.mock.take(), as = (event, text = m.body.toString()) => { const s = b.mock.sign(event, text); return b.pay.readWebhook(s); }; assert.equal(as('charge.failed').chargeId, chargeId);
  for (const e of ['charge.succeeded', 'refund.succeeded', 'payment_link.paid', 'transaction.created', 'Not an event', '']) assert.throws(() => as(e), is('unknown', 'bad_answer'), e); const c = JSON.parse(m.body); assert.throws(() => as('charge.failed', JSON.stringify({ ...c, merchantId: 'x' })), is('unknown', 'bad_answer')); for (const t of ['', 'null', '[]', '{"a":']) assert.throws(() => as('charge.failed', t), is('unknown', 'bad_answer'));
  assert.deepEqual({ ...as('bolt_intent.paid'), bodySha256: 0 }, { event: 'bolt_intent.paid', known: false, bodySha256: 0 });
});
test('every message of a payment and a refund is read, twice and out of order the same, and a false one never', async () => {
  const b = await open(), { a, l, chargeId } = await paid(b), read = (list) => list.map((m) => b.pay.readWebhook(m)), first = read(b.mock.take({ twice: true, shuffle: true }));
  assert.equal(first.length, 6); assert.equal(new Set(first.map((x) => `${x.event} ${x.resourceId}`)).size, 3); const by = Object.fromEntries(first.map((x) => [x.event, x])); assert.deepEqual([by['charge.succeeded'].reference, by['charge.succeeded'].linkId, by['payment_link.paid'].linkId, by['payment_link.paid'].reference, by['transaction.created'].type, by['transaction.created'].transactionId], [a.reference, l.linkId, l.linkId, a.reference, 'PAYMENT', chargeId]);
  const r = refundOf(chargeId), { providerRefundId } = await b.pay.refund(r); b.mock.finishRefund(providerRefundId, false); const [f] = read(b.mock.take()); assert.deepEqual([f.event, f.refundId, f.status, f.failureCode], ['refund.failed', r.refundId, 'FAILED', 'RE_PROCESSING_FAILED']);
  await paid(b); for (const m of b.mock.take({ forge: true })) assert.throws(() => b.pay.readWebhook(m), is('refused', 'bad_signature')); await paid(b); assert.deepEqual(read(b.mock.take({ drop: 'charge.succeeded' })).map((x) => x.event), ['payment_link.paid', 'transaction.created']);
});

/* ---------- 7: what is never said ---------- */
test('no key, signature, body, person or page to pay on is in an error, in a log, or in what is handed on', async () => {
  const b = await open(), { l, chargeId } = await paid(b, { method: 'QR_PROMPT_PAY' }), out = [], keep = async (f) => { try { out.push(await f()); } catch (e) { out.push(e); } }, msgs = b.mock.take();
  const never = [b.mock.settings.apiKey, b.mock.settings.webhookKeys[0], Buffer.from(`${b.mock.settings.merchantId}:${b.mock.settings.apiKey}`).toString('base64'), 'Basic ', ...msgs.map((m) => m.headers.get('x-beam-signature')), 'MOCK PAYER NAME', '0800000000', 'mock.payer@example.com', '1 Mock Road', '4242', 'primaryPhone', l.url, 'pay.beam-mock.invalid', 'api.beam-mock.invalid'];
  for (const m of msgs) { await keep(() => b.pay.readWebhook(m)); await keep(() => b.pay.readWebhook({ ...m, body: Buffer.concat([m.body, Buffer.from(' ')]) })); await keep(() => b.pay.readWebhook(b.mock.sign('refund.failed', m.body.toString()))); }
  const acts = [() => b.pay.createLink(ask()), () => b.pay.readLink(l.linkId), () => b.pay.chargesOf({ linkId: l.linkId }), () => b.pay.refund(refundOf(chargeId)), () => b.pay.disableLink(l.linkId, { key: key() }), () => b.pay.transactions()];
  for (const t of [null, 'before', 'after', 'slow', 'server_error', 'strange_code', 'not_json', 'redirect', 'busy']) for (const f of acts) { if (t) b.mock.trouble(t); await keep(f); }
  await keep(() => createBeam({ mode: 'mock', ...b.mock.settings, apiKey: 'mock-other-key', fetch: b.mock.fetch }).transactions()); await keep(() => answered(200, { data: [shape({ currency: '4242', customer: { email: 'mock.payer@example.com' } })], totalCount: 1 }).chargesOf({ linkId: 'linkabc1' }));
  out.push(b.pay); console.error(...out); const all = [...said, ...out.map((x) => `${inspect(x, { depth: 8 })} ${JSON.stringify(x)} ${x?.stack ?? ''} ${String(x)}`)].join('\n'); assert.ok(out.length > 60 && out.filter((x) => x instanceof PayError).length > 40);
  for (const n of never) assert.equal(out.concat(all).some((x) => typeof x === 'string' && x.includes(n)), false, `said: ${n.slice(0, 12)}…`); assert.ok(out.filter((x) => x instanceof Error).every((e) => e.cause === undefined));
  assert.ok(l.url.startsWith('https://pay.beam-mock.invalid/'), 'whoever asks for it still gets it'); assert.doesNotMatch(JSON.stringify(l), /https/);
});

/* ---------- 8: where it goes ---------- */
test('it asks at the address of its mode, whatever the environment says, and never follows a redirect', async () => {
  const went = [], fetch = async (url, init) => { went.push([url, init.redirect]); return new Response(null, { status: 307, headers: { location: 'https://elsewhere.invalid' } }); }, base = { FEE_PAYMENTS: 'beam', BEAM_MERCHANT_ID: 'm-1234', BEAM_API_KEY: 'made-up-for-a-test', BEAM_WEBHOOK_KEY: randomBytes(32).toString('base64'), BEAM_API_URL: 'https://elsewhere.invalid', BEAM_URL: 'https://elsewhere.invalid' };
  for (const [env, host] of [[{ BEAM_MODE: 'live', PUBLIC_URL: 'https://kickrent.com' }, 'api.beamcheckout.com'], [{ BEAM_MODE: 'playground', SITE_KIND: 'trial', NODE_ENV: 'production' }, 'playground.api.beamcheckout.com']]) { const p = await payProvider({ ...base, ...env }, { fetch }); await assert.rejects(p.refund(refundOf('ch_abcd1234')), is('unknown', 'unexpected_answer')); assert.equal(new URL(went.at(-1)[0]).origin, `https://${host}`); assert.equal(went.at(-1)[1], 'manual'); }
  assert.equal(went.length, 2); assert.throws(() => createBeam({ mode: 'constructor' }), /no such mode/);
});

/* ---------- what Beam does, that the rest will stand on ---------- */
test('paid late, paid twice, declined, left and taken back: each is there to be seen', async () => {
  const b = await open(), long = { expiresAt: new Date(Date.now() + 5 * HOUR) }, l = await b.pay.createLink(ask()), left = b.mock.pay(l.linkId, { method: 'QR_PROMPT_PAY', leave: true }); const at = await b.pay.chargesOf({ linkId: l.linkId }); assert.deepEqual([at.paid, at.charges.map((c) => [c.status, c.paidAt])], ['no', [['PENDING', null]]]);
  const card = b.mock.pay(l.linkId); b.mock.advance(HOUR); b.mock.settle(left); const two = (await b.pay.chargesOf({ linkId: l.linkId })).charges; assert.deepEqual(two.map((c) => c.status), ['SUCCEEDED', 'SUCCEEDED'], 'one link, two payments'); assert.ok(two.find((c) => c.chargeId === left).paidAt > two.find((c) => c.chargeId === card).paidAt);
  const shut = await b.pay.createLink(ask(long)), q = b.mock.pay(shut.linkId, { method: 'QR_PROMPT_PAY', leave: true }); assert.deepEqual(await b.pay.disableLink(shut.linkId, { key: key() }), { accepted: true }); assert.equal((await b.pay.readLink(shut.linkId)).status, 'ACTIVE', 'asked for is not done'); b.mock.advance(2000); assert.equal((await b.pay.readLink(shut.linkId)).status, 'DISABLED'); b.mock.settle(q); assert.equal((await b.pay.readLink(shut.linkId)).status, 'PAID');
  b.mock.take(); b.mock.chargeback(card); assert.equal(b.mock.outbox.length, 0); assert.ok((await b.pay.transactions()).rows.some((x) => x.type === 'CHARGEBACK' && x.transactionId === card)); const no = await paid(b, { refundEnds: 'not_allowed' }, long); await assert.rejects(b.pay.refund(refundOf(no.chargeId)), is('refused', 'OPERATION_NOT_ALLOWED_ERROR'));
  const bad = await paid(b, { refundEnds: 'fails' }, long), { providerRefundId } = await b.pay.refund(refundOf(bad.chargeId)); assert.equal((await b.pay.readRefund(providerRefundId)).status, 'FAILED'); const wait = b.mock.pay((await b.pay.createLink(ask(long))).linkId, { leave: true, method: 'QR_PROMPT_PAY' }); await assert.rejects(b.pay.refund(refundOf(wait)), is('waiting', 'CHARGE_PENDING'));
});
test('a provider can do every command, and what a command is asked with is checked before it is sent', async () => {
  const b = await open(); assert.deepEqual(Object.keys(b.pay).sort(), [...COMMANDS].sort()); const n = b.mock.requests.length;
  for (const [x, code] of [[{ amount: 99 }, 'amount'], [{ amount: 130.5 }, 'amount'], [{ amount: undefined }, 'amount'], [{ expiresAt: undefined }, 'expires_at'], [{ expiresAt: 'soon' }, 'expires_at'], [{ reference: 'B-1' }, 'reference'], [{ returnUrl: 'javascript:alert(1)' }, 'return_url'], [{ returnUrl: undefined }, 'return_url'], [{ description: 'x'.repeat(501) }, 'description']]) await assert.rejects(b.pay.createLink(ask(x)), is('refused', code), JSON.stringify(x));
  for (const bad of ['', undefined, '../charges', 'a/b', 'a?b=c']) { await assert.rejects(b.pay.readLink(bad), is('refused')); await assert.rejects(b.pay.readRefund(bad), is('refused')); await assert.rejects(b.pay.disableLink(bad, { key: key() }), is('refused')); await assert.rejects(b.pay.refund(refundOf(bad)), is('refused')); } await assert.rejects(b.pay.chargesOf(), is('refused', 'which')); await assert.rejects(b.pay.transactions({ limit: 500 }), is('refused', 'page')); assert.equal(b.mock.requests.length, n);
});
