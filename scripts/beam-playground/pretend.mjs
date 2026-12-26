/* The pretend Beam (mock-beam/core.js) dressed as the trial system, for the rehearsal: the same addresses, reached at a port on this computer, and a person who presses
   what the steps say. For --mock and for the tests only. */
import { createServer } from 'node:http';
import { createMockBeam } from '../../mock-beam/core.js';

const MOCK = 'https://api.beam-mock.invalid', PAGE = 'https://pay.beam-mock.invalid', TRIAL = 'https://playground.api.beamcheckout.com', TRIAL_PAGE = 'https://playground-pay.beamcheckout.com';
/** what each trial card does there */
const CARDS = { good: {}, declined: { succeeds: false }, no_refund: { refundEnds: 'not_allowed' }, refund_fails: { refundEnds: 'fails' }, otp_wrong: { succeeds: false, failure: 'CH_AUTHENTICATION_FAILED' }, otp_right: {} };
const AFTER = 1200;   // a refund: this long until it is done

export async function createPretend() {
  const beam = createMockBeam({ balance: 0 }), left = new Map(), seen = new Map(); let hears = null; beam.balance = 0;
  const { merchantId, apiKey, webhookKeys } = beam.settings;
  const asTrial = async (res) => new Response(res.body === null ? null : (await res.text()).replaceAll(PAGE, TRIAL_PAGE), { status: res.status, headers: res.headers });
  /** as fetch, for this process */
  const fetch = async (url, init = {}) => {
    const u = String(url); if (u.startsWith('https://api.beamcheckout.com/')) return new Response(JSON.stringify({ code: 401, error: { errorCode: 'INVALID_CREDENTIALS_ERROR' } }), { status: 401 });
    if (!u.startsWith(`${TRIAL}/`)) throw new TypeError('fetch failed');
    return asTrial(await beam.fetch(MOCK + u.slice(TRIAL.length), init));
  };
  /* the same, for the server in its own process */
  const server = createServer(async (req, res) => {
    const parts = []; for await (const p of req) parts.push(p); const body = Buffer.concat(parts).toString('utf8');
    const r = await fetch(TRIAL + req.url, { method: req.method, headers: req.headers, body }).catch(() => new Response('', { status: 502 }));
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text());
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  const timer = setInterval(async () => {
    for (const { refundId } of beam.waitingRefunds()) { if (!seen.has(refundId)) seen.set(refundId, Date.now()); if (Date.now() - seen.get(refundId) >= AFTER) beam.finishRefund(refundId); }   // by our clock: its own may be ahead (pass)
    if (hears) for (const m of beam.take()) globalThis.fetch(hears, { method: 'POST', body: m.body, headers: m.headers }).then(async (r) => { await r.body?.cancel(); if (r.status >= 300) beam.outbox.push({ event: m.headers.get('x-beam-event'), body: m.body.toString('utf8') }); }).catch(() => {}); else beam.outbox.length = 0;
  }, 200); timer.unref();
  return {
    beam, fetch, at: `http://127.0.0.1:${server.address().port}`, keys: { merchantId, apiKey, webhookKey: webhookKeys[0] },
    pass(ms) { beam.advance(ms); },
    hear(url) { hears = url; },
    /** what the person is told to do, done: { card, linkId } · { scan, linkId } · { press, linkId } */
    do({ linkId, card, scan, press }) {
      if (card) return beam.pay(linkId, { method: 'CARD', ...CARDS[card] });
      if (scan) { const c = beam.pay(linkId, { method: 'QR_PROMPT_PAY', leave: true }); left.set(linkId, [...left.get(linkId) ?? [], c]); return c; }
      if (press) { const c = left.get(linkId)?.shift(); return c && beam.settle(c); }
      return null;
    },
    async close() { clearInterval(timer); await new Promise((ok) => { server.close(ok); server.closeAllConnections(); }); },
  };
}
