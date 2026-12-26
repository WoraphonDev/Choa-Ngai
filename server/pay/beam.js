/* Beam (docs.beamcheckout.com, API 1.26.0): the only file that knows it. The commands and the four kinds of trouble are in
   provider.js. Nothing is logged here, and what is sent on is only what is named below: an answer of Beam's also holds the
   payer's name, phone, address and the last digits of the card, and none of that leaves this file.
   Whatever Beam would fill in by itself is said each time, since its defaults are not ours: with no linkSettings a link takes
   every way of paying of the account, some of which cannot be refunded; with no collectPhoneNumber it asks for the phone; a refund
   with no amount, or 0, gives back all that is left of the payment. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { PayError } from './errors.js';

/* where Beam is, by mode: never from a setting. mock is the pretend one: .invalid is an address no network has */
const PLACES = {
  live: { api: 'https://api.beamcheckout.com', pay: 'pay.beamcheckout.com' },
  playground: { api: 'https://playground.api.beamcheckout.com', pay: 'playground-pay.beamcheckout.com' },
  mock: { api: 'https://api.beam-mock.invalid', pay: 'pay.beam-mock.invalid' },
};
export const MAX_WEBHOOK = 64 * 1024;
const MAX_ANSWER = 2 * 1024 * 1024, TIMEOUT = 8000, PAGE = 100, PAGES = 10;
const REASON = 'Booking fee refund ';   // never changes: refunds sent before are found by it

/* a refusal is known by its status and its code together (get-started/error). Not here on purpose, so unknown: 412, the key was used for
   another request, and 409, a conflict: what they collided with may have been done */
const REFUSED = { 400: ['INVALID_JSON_ERROR', 'INVALID_XML_ERROR', 'API_VALIDATION_ERROR'], 401: ['INVALID_CREDENTIALS_ERROR'], 403: ['NO_PERMISSION_ERROR', 'OPERATION_NOT_ALLOWED_ERROR'],
  404: ['NOT_FOUND_ERROR'], 422: ['MERCHANT_STATUS_INVALID_ERROR'] };
const WAITING = { 422: ['CHARGE_PENDING', 'REFUND_PENDING'] };
const RETRY = { 429: ['TOO_MANY_REQUESTS_ERROR'] };

const LINK = ['ACTIVE', 'PAID', 'EXPIRED', 'DISABLED', 'VOIDED', 'REFUNDED'], DONE = ['PENDING', 'SUCCEEDED', 'FAILED'];
/* what can go back (refunds/refunds): part of it for a card only; every other way not named here, not at all */
const REFUNDABLE = { CARD: 'part', CARD_INSTALLMENTS: 'full', QR_PROMPT_PAY: 'full', ALIPAY: 'full', WECHAT_PAY: 'full' };

const ID = /^[A-Za-z0-9_-]{4,100}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, CODE = /^[A-Z][A-Z0-9_]{1,59}$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const ours = (x) => (typeof x === 'string' && UUID.test(x) ? x : null);   // a reference that is not one of ours is none

/* ---------- the settings ---------- */
const bytesOf = (key) => (/^[A-Za-z0-9+/]+={0,2}$/.test(key) && key.length % 4 === 0 ? Buffer.from(key, 'base64') : Buffer.alloc(0));
const keyOk = (key) => bytesOf(key).length >= 16;
/** { settings, problems } from the environment; a problem names the setting, never its value */
export function beamSettings(env) {
  const get = (k) => String(env[k] || '').trim(), problems = [];
  const merchantId = get('BEAM_MERCHANT_ID'), apiKey = get('BEAM_API_KEY'), now = get('BEAM_WEBHOOK_KEY'), old = get('BEAM_WEBHOOK_KEY_OLD');
  if (!ID.test(merchantId)) problems.push('BEAM_MERCHANT_ID is missing or not a merchant id');
  if (!/^[\x21-\x7e]{8,500}$/.test(apiKey)) problems.push('BEAM_API_KEY is missing or not a key');
  if (!keyOk(now)) problems.push('BEAM_WEBHOOK_KEY is missing or not a base64 key');
  if (old && !keyOk(old)) problems.push('BEAM_WEBHOOK_KEY_OLD is not a base64 key');
  return { problems, settings: { merchantId, apiKey, webhookKeys: [now, old].filter(Boolean) } };
}

export function createBeam({ mode, merchantId, apiKey, webhookKeys = [], fetch = globalThis.fetch, timeoutMs = TIMEOUT }) {
  const place = Object.hasOwn(PLACES, mode) ? PLACES[mode] : null;
  if (!place) throw new Error('Beam has no such mode');
  const auth = `Basic ${Buffer.from(`${merchantId}:${apiKey}`).toString('base64')}`, keys = webhookKeys.filter(keyOk).map(bytesOf);

  /* ---------- asking ---------- */
  /** the answer's text, or null past MAX_ANSWER */
  async function textOf(res) {
    if (!res.body) return '';
    const parts = []; let n = 0;
    for await (const part of res.body) { n += part.length; if (n > MAX_ANSWER) return null; parts.push(part); }
    return Buffer.concat(parts).toString('utf8');
  }
  /** one request, once. want: the status the guide gives for "done". An answer that is anything else is trouble (provider.js) */
  async function ask(command, method, path, { want, body, key } = {}) {
    const writes = method !== 'GET', bad = (kind, code, status = null) => new PayError(kind, code, { command, status });
    let res, text;
    try {
      res = await fetch(`${place.api}/api/v1/${path}`, { method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
        headers: { authorization: auth, accept: 'application/json', ...(body && { 'content-type': 'application/json' }), ...(key && { 'x-beam-idempotency-key': key }) }, ...(body && { body: JSON.stringify(body) }) });
      text = await textOf(res);
    } catch (e) {   // no answer, or half of one. What fetch says of it holds the address, so it goes no further
      throw bad(writes ? 'unknown' : 'retry', e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'no_answer');
    }
    const status = res.status;
    if (status >= 500) throw bad(writes ? 'unknown' : 'retry', 'server_error', status);
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON: seen below */ }
    if (status === want && (command === 'disableLink' || isObject(json))) return json;
    const code = json?.error?.errorCode, said = (list) => typeof code === 'string' && !!list[status]?.includes(code);
    if (said(REFUSED)) throw bad('refused', code, status);
    if (said(WAITING)) throw bad('waiting', code, status);
    if (said(RETRY)) throw bad('retry', code, status);
    throw bad('unknown', 'unexpected_answer', status);   // its own code is not repeated: it is not one we know
  }

  /* ---------- checking what goes out and what comes back ---------- */
  const need = (command, ok, code) => { if (!ok) throw new PayError('refused', code, { command }); };   // stopped here: nothing was sent
  const keyed = (command, key) => need(command, typeof key === 'string' && /^[\x21-\x7e]{16,255}$/.test(key), 'no_key');
  const is = (command, ok) => { if (!ok) throw new PayError('unknown', 'bad_answer', { command }); };
  const idOf = (c, x) => { is(c, typeof x === 'string' && ID.test(x)); return x; };
  const satang = (c, x, least = 1) => { is(c, Number.isSafeInteger(x) && x >= least); return x; };
  const timeOf = (c, x) => { is(c, typeof x === 'string' && TIME.test(x) && !Number.isNaN(Date.parse(x))); return new Date(x); };
  const mine = (c, x) => is(c, isObject(x) && x.merchantId === merchantId);
  const failure = (x) => (typeof x === 'string' && CODE.test(x) ? x : null);

  function payUrl(c, url, linkId) {
    let u = null;
    try { u = new URL(url); } catch { /* seen below */ }
    is(c, !!u && u.protocol === 'https:' && u.hostname === place.pay && !u.port && !u.username && !u.password && u.pathname.split('/').at(-1) === linkId);
    return u.href;
  }
  function chargeOf(c, x) {
    mine(c, x);
    is(c, DONE.includes(x.status) && x.currency === 'THB');
    const method = x.paymentMethod?.paymentMethodType;
    is(c, typeof method === 'string' && /^[A-Z_]{2,40}$/.test(method));
    return { chargeId: idOf(c, x.chargeId), status: x.status, amount: satang(c, x.amount), reference: ours(x.referenceId), linkId: x.source === 'PAYMENT_LINK' ? idOf(c, x.sourceId) : null,
      method, refundable: Object.hasOwn(REFUNDABLE, method) ? REFUNDABLE[method] : 'none', paidAt: x.status === 'SUCCEEDED' ? timeOf(c, x.transactionTime) : null, failureCode: x.status === 'FAILED' ? failure(x.failureCode) : null };
  }
  function refundOf(c, x) {
    mine(c, x);
    is(c, DONE.includes(x.status) && x.currency === 'THB');
    const reason = typeof x.refundReason === 'string' && x.refundReason.startsWith(REASON) ? x.refundReason.slice(REASON.length) : null;
    return { providerRefundId: idOf(c, x.refundId), status: x.status, chargeId: idOf(c, x.chargeId), amount: satang(c, x.amount), refundId: ours(reason), failureCode: x.status === 'FAILED' ? failure(x.failureCode) : null };
  }
  function linkOf(c, x) {
    mine(c, x);
    is(c, LINK.includes(x.status) && isObject(x.order) && x.order.currency === 'THB');
    return { linkId: idOf(c, x.paymentLinkId), status: x.status, amount: satang(c, x.order.netAmount), reference: ours(x.order.referenceId), expiresAt: x.expiresAt == null ? null : timeOf(c, x.expiresAt) };
  }
  function transactionOf(c, x) {
    mine(c, x);
    is(c, x.currency === 'THB' && typeof x.transactionType === 'string' && /^[A-Z_]{2,40}$/.test(x.transactionType));   // a new type is a row to look at, not trouble
    const n = (v) => satang(c, v, -Number.MAX_SAFE_INTEGER);
    return { transactionId: idOf(c, x.transactionId), type: x.transactionType, gross: n(x.grossAmount), fee: n(x.feeAmount), vat: n(x.vatAmount), net: n(x.netAmount), reference: ours(x.referenceId),
      linkId: x.chargeSource === 'PAYMENT_LINK' ? idOf(c, x.sourceId) : null, at: timeOf(c, x.transactionTime) };
  }
  const listOf = (c, json, one) => { is(c, Array.isArray(json.data) && Number.isSafeInteger(json.totalCount) && json.totalCount >= json.data.length); return { rows: json.data.map((x) => one(c, x)), total: json.totalCount }; };

  /* ---------- the commands ---------- */
  const webUrl = (x) => { try { return ['https:', 'http:'].includes(new URL(x).protocol); } catch { return false; } };
  return Object.freeze({
    async createLink({ reference, key, amount, expiresAt, description = '', returnUrl } = {}) {
      const c = 'createLink', until = new Date(expiresAt ?? NaN);
      keyed(c, key); need(c, !!ours(reference), 'reference'); need(c, Number.isSafeInteger(amount) && amount >= 100, 'amount');   // 1 baht is the least Beam takes
      need(c, !Number.isNaN(until.getTime()), 'expires_at'); need(c, webUrl(returnUrl), 'return_url'); need(c, typeof description === 'string' && description.length <= 500, 'description');
      const on = { isEnabled: true }, off = { isEnabled: false };
      const json = await ask(c, 'POST', 'payment-links', { want: 201, key, body: {
        order: { currency: 'THB', netAmount: amount, referenceId: reference, description },
        linkSettings: { card: on, qrPromptPay: on, cardInstallments: off, eWallets: off, mobileBanking: off, buyNowPayLater: off },
        collectPhoneNumber: false, collectDeliveryAddress: false, feeType: 'TRANSACTION_FEE', expiresAt: until.toISOString(),
        redirectUrl: returnUrl, cancelUrl: returnUrl,   // both only bring them back: neither says that anything was paid or called off
      } });
      const linkId = idOf(c, json.id);
      return Object.defineProperty({ linkId }, 'url', { value: payUrl(c, json.url, linkId), enumerable: false });   // there for who asks, and not in a log of the whole
    },
    async readLink(linkId) {
      const c = 'readLink'; need(c, ID.test(linkId ?? ''), 'link_id');
      const l = linkOf(c, await ask(c, 'GET', `payment-links/${linkId}`, { want: 200 })); is(c, l.linkId === linkId); return l;
    },
    async disableLink(linkId, { key } = {}) {
      const c = 'disableLink'; keyed(c, key); need(c, ID.test(linkId ?? ''), 'link_id');
      await ask(c, 'PATCH', `payment-links/${linkId}/disable`, { want: 202, key }); return { accepted: true };
    },
    async chargesOf({ linkId, reference } = {}) {
      const c = 'chargesOf'; need(c, linkId ? ID.test(linkId) : !!ours(reference), 'which');
      const which = linkId ? { source_in: 'PAYMENT_LINK', sourceId: linkId } : { referenceId: reference }, all = new Map();
      for (let i = 0; i < PAGES; i++) {
        const { rows, total } = listOf(c, await ask(c, 'GET', `charges?${new URLSearchParams({ ...which, limit: PAGE, offset: i * PAGE })}`, { want: 200 }), chargeOf);
        for (const x of rows) { is(c, linkId ? x.linkId === linkId : x.reference === reference); all.set(x.chargeId, x); }
        if (all.size >= total) return [...all.values()];
        if (!rows.length) break;
      }
      throw new PayError('unknown', 'list_not_whole', { command: c });   // half a list would say that a payment is not there
    },
    async refund({ chargeId, amount, refundId, key } = {}) {
      const c = 'refund'; keyed(c, key); need(c, ID.test(chargeId ?? ''), 'charge_id'); need(c, Number.isSafeInteger(amount) && amount > 0, 'amount'); need(c, !!ours(refundId), 'refund_id');
      const json = await ask(c, 'POST', 'refunds', { want: 201, key, body: { chargeId, amount, reason: REASON + refundId } }); return { providerRefundId: idOf(c, json.refundId) };
    },
    async readRefund(providerRefundId) {
      const c = 'readRefund'; need(c, ID.test(providerRefundId ?? ''), 'refund_id');
      const r = refundOf(c, await ask(c, 'GET', `refunds/${providerRefundId}`, { want: 200 })); is(c, r.providerRefundId === providerRefundId); return r;
    },
    async transactions({ reference, offset = 0, limit = PAGE } = {}) {
      const c = 'transactions'; need(c, reference === undefined || !!ours(reference), 'reference'); need(c, Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit >= 1 && limit <= PAGE, 'page');
      const out = listOf(c, await ask(c, 'GET', `transactions?${new URLSearchParams({ ...(reference && { referenceId: reference }), offset, limit })}`, { want: 200 }), transactionOf);
      is(c, !reference || out.rows.every((x) => x.reference === reference)); return out;
    },

    /** a message from Beam. body: the bytes as they came (Buffer), before anything read them · headers: a Headers. The signature is over
        the body alone: the event's name beside it is not signed, so the body has to bear it out; nor is a time, so an old message
        can come again and the caller keeps what it has seen. → { event, known, resourceId, bodySha256, … } */
    readWebhook({ body, headers } = {}) {
      const c = 'readWebhook', no = (code) => new PayError('refused', code, { command: c });
      if (!keys.length) throw no('no_key');
      if (!(body instanceof Uint8Array)) throw no('not_raw');
      if (body.length > MAX_WEBHOOK) throw no('too_large');
      const said = String(headers?.get?.('x-beam-signature') ?? ''), given = /^[A-Za-z0-9+/]{43}=$/.test(said) ? Buffer.from(said, 'base64') : Buffer.alloc(32);
      let right = false;
      for (const key of keys) right = timingSafeEqual(createHmac('sha256', key).update(body).digest(), given) || right;   // every key each time
      if (!right) throw no('bad_signature');
      const event = String(headers.get('x-beam-event') ?? ''), bodySha256 = createHash('sha256').update(body).digest('hex');
      if (!/^[a-z_]{2,40}\.[a-z_]{2,40}$/.test(event)) throw new PayError('unknown', 'bad_answer', { command: c });
      let x = null;
      try { x = JSON.parse(Buffer.from(body).toString('utf8')); } catch { /* seen by the readers below */ }
      mine(c, x);
      const says = (status) => is(c, x.status === status), out = (resourceId, more) => ({ event, known: true, resourceId, bodySha256, ...more });
      switch (event) {
        case 'charge.succeeded': case 'charge.failed': { says(event === 'charge.succeeded' ? 'SUCCEEDED' : 'FAILED'); const y = chargeOf(c, x); return out(y.chargeId, y); }
        case 'refund.succeeded': case 'refund.failed': { says(event === 'refund.succeeded' ? 'SUCCEEDED' : 'FAILED'); const y = refundOf(c, x); return out(y.providerRefundId, y); }
        case 'payment_link.paid': { const y = linkOf(c, x); return out(y.linkId, y); }   // no number of the payment in it: chargesOf has it
        case 'transaction.created': { const y = transactionOf(c, x); return out(y.transactionId, y); }
        default: return { event, known: false, bodySha256 };
      }
    },
  });
}
