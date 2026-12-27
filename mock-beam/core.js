/* A pretend Beam, for tests and a developer's machine: Payment Links, charges, refunds, transactions and webhooks as the guide
   says they are (docs.beamcheckout.com, API 1.26.0), in memory. It speaks HTTP through `fetch`, so server/pay/beam.js is tried whole,
   and it never opens a connection. It is not in the image of the site (Dockerfile, .dockerignore) and is loaded only with
   FEE_PAYMENTS=beam-mock on a developer's machine (server/pay/provider.js).
     const beam = createMockBeam()        beam.fetch, beam.settings go to createBeam
     beam.pay(linkId, { method })         the traveller pays · succeeds: false = declined, leave: true = a code scanned and left waiting
     beam.settle(chargeId, ok)            what was left waiting is paid after all, however late · ok: false = it ends unpaid
     beam.chargeback(chargeId)            they took it back through their bank
     beam.finishRefund(id, ok)            a refund ends; by itself it stays PENDING
     beam.balance = satang                what refunds are taken from · beam.short = [status, code]: what it says when that is not enough
     beam.advance(ms)                     its clock
     beam.outbox, beam.take({ … })        the messages it would send: twice, out of order, lost, or with a false signature
     beam.trouble(kind, { on })           the next request goes wrong: see TROUBLE
   Its defaults are Beam's, not ours: what the connector forgets to say, it gets.
   GUESS marks what the guide does not say. Each is guessed the way that is worse for us, so that nothing rests on Beam being kind. */
import { createHash, createHmac, randomBytes } from 'node:crypto';

const API = 'https://api.beam-mock.invalid', PAY = 'https://pay.beam-mock.invalid';
const HOUR = 3600_000, KEY_LIFE = 12 * HOUR;
const GROUPS = { card: ['CARD'], cardInstallments: ['CARD_INSTALLMENTS'], qrPromptPay: ['QR_PROMPT_PAY'], eWallets: ['LINE_PAY', 'TRUE_MONEY', 'ALIPAY', 'WECHAT_PAY', 'SHOPEE_PAY'],
  mobileBanking: ['KRUNGTHAI_NEXT', 'KRUNGSRI_APP', 'SCB_EASY'], buyNowPayLater: ['SPAY_LATER'] };
const REFUNDS = ['CARD', 'CARD_INSTALLMENTS', 'QR_PROMPT_PAY', 'ALIPAY', 'WECHAT_PAY'];
/* before: the request never got there · after: it was done, and the answer was lost · the rest: an answer that is no use */
const TROUBLE = ['before', 'after', 'server_error', 'server_error_after', 'busy', 'strange_code', 'not_json', 'redirect', 'slow', 'bad_key', 'bad_request'];
const id = (prefix) => `${prefix}${randomBytes(14).toString('hex')}`;

export function createMockBeam({ balance = 10_000_00, clock = Date.now } = {}) {
  /* made anew each time: there is no key to know, and none that looks like a real one */
  const settings = { merchantId: 'mock-merchant', apiKey: `mock-api-${randomBytes(12).toString('hex')}`, webhookKeys: [randomBytes(32).toString('base64')] };
  let ahead = 0, trouble = null, lasting = null;
  const now = () => clock() + ahead, iso = (t = now()) => new Date(t).toISOString();
  const links = new Map(), charges = new Map(), refunds = new Map(), transactions = [], keys = new Map(), outbox = [], requests = [];
  const answer = (status, body, headers = {}) => new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const error = (status, errorCode, errorMessage = errorCode) => answer(status, { code: status, message: errorMessage, error: { errorCode, errorMessage } });
  class Refuse extends Error { constructor(...a) { super(a[1]); this.answer = error(...a); } }

  /* ---------- as Beam shows them ---------- */
  const statusOf = (l) => (l.status !== 'ACTIVE' ? l.status : l.disabledAt && now() >= l.disabledAt ? 'DISABLED' : l.expiresAt && now() >= Date.parse(l.expiresAt) ? 'EXPIRED' : 'ACTIVE');
  const linkOut = ({ disabledAt, ...l }) => ({ ...l, status: statusOf({ disabledAt, ...l }) });
  const chargeOut = ({ refunded, refundEnds, ...c }) => c;
  const say = (event, resource) => outbox.push({ event, body: JSON.stringify(resource) });
  const record = (type, transactionId, c, gross) => {
    const fee = type === 'PAYMENT' ? Math.round(gross * 0.0325) : 0, vat = Math.round(fee * 0.07);
    const t = { transactionId, merchantId: settings.merchantId, referenceId: c.referenceId, transactionType: type, chargeSource: c.source, sourceId: c.sourceId, currency: 'THB', grossAmount: gross, feeAmount: fee, vatAmount: vat, netAmount: gross - fee - vat,
      feeStrategy: 'RATE', createdAt: iso(), transactionTime: iso() };
    transactions.unshift(t); return t;
  };

  /* ---------- the traveller, their bank, and time ---------- */
  const succeed = (c) => {
    c.status = 'SUCCEEDED'; c.transactionTime = c.updatedAt = iso();
    const l = links.get(c.sourceId); l.status = 'PAID'; const t = record('PAYMENT', c.chargeId, c, c.amount); beam.balance += t.netAmount;
    say('charge.succeeded', chargeOut(c)); say('payment_link.paid', linkOut(l)); say('transaction.created', t);
    return c.chargeId;
  };
  const waysOf = (l) => Object.entries(GROUPS).filter(([g]) => (l.linkSettings ? l.linkSettings[g]?.isEnabled === true : true)).flatMap(([, m]) => m);
  const beam = {
    settings, balance, outbox, requests, short: [422, 'MOCK_BALANCE_NOT_ENOUGH'],
    /** what the page of the link offers and asks for */
    page: (linkId) => { const l = links.get(linkId); return { status: statusOf(l), amount: l.order.netAmount, methods: waysOf(l), asksPhone: l.collectPhoneNumber, asksAddress: l.collectDeliveryAddress, back: l.redirectUrl ?? null, cancel: l.cancelUrl ?? null }; },
    label: (linkId) => { const l = links.get(linkId); return { about: l.order.description ?? '', until: l.expiresAt }; },
    pay(linkId, { method = 'CARD', succeeds = true, leave = false, refundEnds = null, failure = 'CH_CARD_DECLINED' } = {}) {
      const l = links.get(linkId);
      if (statusOf(l) !== 'ACTIVE') throw new Error(`the link is ${statusOf(l)}`);
      if (!waysOf(l).includes(method)) throw new Error(`the link does not take ${method}`);
      const c = { chargeId: id('ch_'), merchantId: settings.merchantId, referenceId: l.order.referenceId ?? '', status: 'PENDING', currency: 'THB', amount: l.order.netAmount, source: 'PAYMENT_LINK', sourceId: linkId, transactionTime: null,
        paymentMethod: { paymentMethodType: method, ...(method === 'CARD' && { card: { last4: '4242', brand: 'VISA', countryAlpha2: 'TH' } }), ...(method === 'QR_PROMPT_PAY' && { qrPromptPay: { payerName: 'MOCK PAYER NAME' } }) }, failureCode: '',
        customer: { primaryPhone: { countryCode: '+66', number: l.collectPhoneNumber ? '0800000000' : '' }, email: 'mock.payer@example.com', deliveryAddress: { contactName: 'MOCK PAYER NAME', address: { streetAddress: '1 Mock Road' } } }, createdAt: iso(), updatedAt: iso(), refunded: 0, refundEnds };
      charges.set(c.chargeId, c);
      if (leave) return c.chargeId;
      if (succeeds) return succeed(c);
      c.status = 'FAILED'; c.failureCode = failure; c.transactionTime = iso(); say('charge.failed', chargeOut(c));   // the link stays open: they may try again
      return c.chargeId;
    },
    /* GUESS: a code scanned while the link was open can be paid when it is not any more: run out, closed, or paid another way
       already, so that one link brings two payments. The guide says a very late success is possible, not whether of these */
    settle(chargeId, ok = true) {
      const c = charges.get(chargeId); if (c.status !== 'PENDING') throw new Error(`the charge is ${c.status}`);
      if (ok) return succeed(c);
      c.status = 'FAILED'; c.failureCode = 'CH_MOCK_NOT_PAID'; c.transactionTime = c.updatedAt = iso(); say('charge.failed', chargeOut(c)); return c.chargeId;
    },
    /* GUESS: no message comes of it, and its number is the payment's. The type is in the API's list and nowhere in the guide */
    /** taken back through their bank · tell: with a message, which the guide does not promise */
    chargeback(chargeId, amount = null, { tell = false } = {}) { const c = charges.get(chargeId), n = amount ?? c.amount; beam.balance -= n; const t = record('CHARGEBACK', chargeId, c, n); if (tell) say('transaction.created', t); },
    finishRefund(refundId, ok = true) {
      const r = refunds.get(refundId), c = charges.get(r.chargeId);
      if (r.status !== 'PENDING') throw new Error(`the refund is ${r.status}`);
      r.status = ok ? 'SUCCEEDED' : 'FAILED'; r.transactionTime = r.updatedAt = iso();
      if (ok) { c.refunded += r.amount; links.get(c.sourceId).status = 'REFUNDED'; say('refund.succeeded', r); say('transaction.created', record('REFUND', refundId, c, r.amount)); }
      else { r.failureCode = 'RE_PROCESSING_FAILED'; beam.balance += r.amount; say('refund.failed', r); }
    },
    /** it said that this one had failed, and it goes through after all · false: not as much is left of the payment, or it had not failed */
    goesAfterAll(refundId) {
      const r = refunds.get(refundId), c = charges.get(r.chargeId); if (r.status !== 'FAILED' || r.amount > c.amount - c.refunded) return false;
      r.status = 'SUCCEEDED'; r.failureCode = ''; r.transactionTime = r.updatedAt = iso(); c.refunded += r.amount; beam.balance -= r.amount; say('refund.succeeded', r); say('transaction.created', record('REFUND', refundId, c, r.amount)); return true;
    },
    /** as if it had never been paid: gone from the payments and from the list */
    forget(chargeId) { const c = charges.get(chargeId), t = transactions.filter((x) => x.transactionId === chargeId); charges.delete(chargeId); for (const x of t) transactions.splice(transactions.indexOf(x), 1); return () => { charges.set(chargeId, c); transactions.unshift(...t); }; },
    chargeIds: () => [...charges.keys()], moves: () => transactions.map((t) => t.transactionId),
    /** the links made with this reference of ours, as they are now */
    linksOf: (reference) => [...links.values()].filter((l) => l.order.referenceId === reference).map((l) => ({ id: l.paymentLinkId, status: statusOf(l) })),
    refundsOf: (chargeId) => [...refunds.values()].filter((r) => r.chargeId === chargeId).map((r) => ({ ...r })),
    /** every request of this kind goes wrong from now on (null: no more): as `trouble`, for longer */
    always(kind, { on = '' } = {}) { if (kind && !TROUBLE.includes(kind)) throw new Error(`no such trouble: ${kind}`); lasting = kind && { kind, on }; },
    /** the refunds still on their way, and since when */
    waitingRefunds: () => [...refunds.values()].filter((r) => r.status === 'PENDING').map((r) => ({ refundId: r.refundId, since: Date.parse(r.createdAt) })),
    /** a payment of before this memory began, with what was given back of it, as the site has it written down (page.js recall) */
    recall({ linkId, reference, amount, about, chargeId, method, paidAt, refunds: back = [] }) {
      if (!links.has(linkId)) links.set(linkId, { paymentLinkId: linkId, merchantId: settings.merchantId, url: `${PAY}/${settings.merchantId}/${linkId}`, status: 'PAID', order: { currency: 'THB', netAmount: amount, referenceId: reference, description: about }, linkSettings: null, expiresAt: null });
      const at = new Date(paidAt).toISOString(), c = { chargeId, merchantId: settings.merchantId, referenceId: reference, status: 'SUCCEEDED', currency: 'THB', amount, source: 'PAYMENT_LINK', sourceId: linkId, transactionTime: at, paymentMethod: { paymentMethodType: method }, failureCode: '', createdAt: at, updatedAt: at, refunded: 0, refundEnds: null };
      charges.set(chargeId, c); record('PAYMENT', chargeId, c, amount);
      for (const r of back) { refunds.set(r.refundId, { refundId: r.refundId, chargeId, merchantId: settings.merchantId, referenceId: reference, amount: r.amount, currency: 'THB', status: r.status, failureCode: r.status === 'FAILED' ? 'RE_PROCESSING_FAILED' : '', refundReason: r.reason, createdAt: iso(), updatedAt: iso(), transactionTime: null }); if (r.status === 'SUCCEEDED') { c.refunded += r.amount; record('REFUND', r.refundId, c, r.amount); } }
    },
    advance(ms) { ahead += ms; },
    trouble(kind, { on = '' } = {}) { if (!TROUBLE.includes(kind)) throw new Error(`no such trouble: ${kind}`); trouble = { kind, on }; },
    /** the messages waiting, signed as Beam signs them, and none left · twice: each comes again · shuffle: the other way round · drop:
        those of this event are lost · forge: signed with a key that is not ours */
    take({ twice = false, shuffle = false, drop = null, forge = false } = {}) {
      let list = outbox.splice(0).filter((m) => m.event !== drop);
      if (twice) list = [...list, ...list];
      if (shuffle) list.reverse();
      return list.map((m) => beam.sign(m.event, m.body, forge ? randomBytes(32).toString('base64') : undefined));
    },
    sign: (event, text, key = settings.webhookKeys[0]) => { const body = Buffer.from(text, 'utf8'); return { body, headers: new Headers({ 'content-type': 'application/json', 'x-beam-event': event, 'x-beam-signature': createHmac('sha256', Buffer.from(key, 'base64')).update(body).digest('base64') }) }; },
    fetch,
  };

  /* ---------- the API ---------- */
  const invalid = (what) => { throw new Refuse(400, 'API_VALIDATION_ERROR', what); };
  const find = (map, key) => map.get(key) ?? (() => { throw new Refuse(404, 'NOT_FOUND_ERROR'); })();
  const pageOf = (all, q) => { const n = Number(q.get('limit') ?? 10), from = Number(q.get('offset') ?? 0); if (!(n >= 1 && n <= 100) || !(from >= 0)) invalid('limit'); return answer(200, { data: all.slice(from, from + n), totalCount: all.length }); };

  function createLink(b) {
    const o = b.order;
    if (o?.currency !== 'THB' || !Number.isInteger(o.netAmount) || o.netAmount < 100) invalid('order');
    if ((o.referenceId ?? '').length > 100 || (o.description ?? '').length > 500) invalid('order');
    const paymentLinkId = randomBytes(8).toString('hex');
    links.set(paymentLinkId, { paymentLinkId, merchantId: settings.merchantId, url: `${PAY}/${settings.merchantId}/${paymentLinkId}`, status: 'ACTIVE', order: { ...o }, linkSettings: b.linkSettings ?? null,
      collectDeliveryAddress: b.collectDeliveryAddress ?? false, collectPhoneNumber: b.collectPhoneNumber ?? true, feeType: b.feeType ?? 'TRANSACTION_FEE', redirectUrl: b.redirectUrl, cancelUrl: b.cancelUrl, expiresAt: b.expiresAt ?? null });
    return answer(201, { id: paymentLinkId, url: links.get(paymentLinkId).url });
  }
  function disable(linkId) {
    const l = find(links, linkId);
    /* GUESS: accepted whatever the link is by now, and not at once: for two seconds it can still be paid */
    if (statusOf(l) === 'ACTIVE') l.disabledAt ??= now() + 2000;
    return answer(202, { code: 202, message: 'accepted' });
  }
  function createRefund(b) {
    const c = find(charges, b.chargeId), method = c.paymentMethod.paymentMethodType, left = c.amount - c.refunded;
    if (c.status === 'PENDING') throw new Refuse(422, 'CHARGE_PENDING');
    if (c.status !== 'SUCCEEDED' || !REFUNDS.includes(method) || c.refundEnds === 'not_allowed') throw new Refuse(403, 'OPERATION_NOT_ALLOWED_ERROR');
    if ([...refunds.values()].some((r) => r.chargeId === c.chargeId && r.status === 'PENDING')) throw new Refuse(422, 'REFUND_PENDING');
    if ((b.reason ?? '').length > 500 || (b.amount !== undefined && !(Number.isInteger(b.amount) && b.amount >= 0))) invalid('refund');
    const amount = b.amount || left;   // 0, or not said: all that is left
    if (amount > c.amount || amount <= 0) invalid('amount');
    if (method !== 'CARD' && amount !== c.amount) invalid('amount');
    if (amount > left) invalid('amount');   // GUESS: the code it says so with. A part that still fits goes out, however often it is asked for with new keys
    /* GUESS: what it says when the balance is not enough: the guide names no code for it */
    if (amount > beam.balance) throw new Refuse(...beam.short);
    beam.balance -= amount;
    const r = { refundId: id('re_'), chargeId: c.chargeId, merchantId: settings.merchantId, referenceId: c.referenceId, amount, currency: 'THB', status: 'PENDING', failureCode: '', refundReason: b.reason ?? '', createdAt: iso(), updatedAt: iso(), transactionTime: null };
    refunds.set(r.refundId, r);
    if (c.refundEnds === 'fails') beam.finishRefund(r.refundId, false);
    return answer(201, { refundId: r.refundId });
  }

  function route(method, path, q, body) {
    const [what, key, verb] = path.split('/');
    if (method === 'POST' && what === 'payment-links' && !key) return createLink(body);
    if (method === 'PATCH' && what === 'payment-links' && verb === 'disable') return disable(key);
    if (method === 'POST' && what === 'refunds' && !key) return createRefund(body);
    if (method !== 'GET') throw new Refuse(404, 'NOT_FOUND_ERROR');
    if (what === 'payment-links' && key) return answer(200, linkOut(find(links, key)));
    if (what === 'charges' && key) return answer(200, chargeOut(find(charges, key)));
    if (what === 'refunds' && key) return answer(200, find(refunds, key));
    const by = (k, v) => !q.has(k) || q.get(k) === v;
    if (what === 'charges') return pageOf([...charges.values()].reverse().filter((c) => by('referenceId', c.referenceId) && by('source_in', c.source) && by('sourceId', c.sourceId)).map(chargeOut), q);
    if (what === 'transactions') return pageOf(transactions.filter((t) => by('referenceId', t.referenceId)), q);
    throw new Refuse(404, 'NOT_FOUND_ERROR');
  }
  /** one that writes, with its key: the same again within 12 hours is given the first answer; after that it is done again */
  async function once(key, method, path, q, text) {
    const what = createHash('sha256').update(`${method} ${path} ${text}`).digest('hex'), had = key && keys.get(key);
    if (had && now() - had.at < KEY_LIFE) return had.what === what ? answer(had.status, had.body) : error(412, 'IDEMPOTENCY_KEY_ERROR');
    const res = route(method, path, q, text ? JSON.parse(text) : {});
    if (key) keys.set(key, { what, at: now(), status: res.status, body: await res.clone().text() });   // GUESS: a refusal is not kept, so the same key may be used once more
    return res;
  }
  async function fetch(url, { method = 'GET', headers = {}, body = '', signal } = {}) {
    const u = new URL(url), h = new Headers(headers), path = u.pathname.replace(/^\/api\/v1\//, '');
    if (u.origin !== API) throw new Error('the pretend Beam is asked at its own address only');
    requests.push({ method, path, search: u.search, key: h.get('x-beam-idempotency-key'), body: body ? JSON.parse(body) : null });
    const t = trouble && path.startsWith(trouble.on) ? trouble : lasting && path.startsWith(lasting.on) ? lasting : null; if (t && t === trouble) trouble = null;
    if (t?.kind === 'before') throw new TypeError('fetch failed');
    if (t?.kind === 'slow') return new Promise((_, no) => { const open = setTimeout(() => {}, 60_000); signal.addEventListener('abort', () => { clearTimeout(open); no(signal.reason); }); });   // a connection held open, as a real one is: the signal's own timer does not keep a process alive
    if (t?.kind === 'server_error') return answer(503, 'upstream');
    if (t?.kind === 'busy') return error(429, 'TOO_MANY_REQUESTS_ERROR');
    if (t?.kind === 'bad_key') return error(401, 'INVALID_CREDENTIALS_ERROR');
    if (t?.kind === 'bad_request') return error(400, 'API_VALIDATION_ERROR');
    if (t?.kind === 'strange_code') return error(422, 'SOMETHING_NEW_ERROR');
    if (t?.kind === 'redirect') return answer(302, undefined, { location: 'https://elsewhere.invalid/' });
    if (h.get('authorization') !== `Basic ${Buffer.from(`${settings.merchantId}:${settings.apiKey}`).toString('base64')}`) return error(401, 'INVALID_CREDENTIALS_ERROR');
    let res;
    try { res = method === 'GET' ? route(method, path, u.searchParams, null) : await once(h.get('x-beam-idempotency-key'), method, path, u.searchParams, body); }
    catch (e) { if (!(e instanceof Refuse)) throw e; res = e.answer; }
    if (t?.kind === 'after') throw new TypeError('terminated');
    if (t?.kind === 'server_error_after') return answer(502, 'upstream');
    if (t?.kind === 'not_json') return answer(res.status, '<html>ok</html>');
    return res;
  }
  return beam;
}
