/* The pretend provider's own page (core.js), where a link leads on a developer's machine: what a traveller could do there, as buttons. Loaded only
   with FEE_PAYMENTS=beam-mock on such a machine (server/index.js), and not in the image of the site: nowhere else is there such an address.
   It is plainly a pretence, in both languages, with no field for a card and nothing of Beam's look or name. What it does is told to
   the site as the real one tells it: signed, to POST /api/webhooks/payments, through the app itself.
     GET  /api/mock-pay/:link        the page
     POST /api/mock-pay/:link  do=card | promptpay | norefund | fail | leave | arrive | late | twice
   A refund goes through by itself a few seconds after it is asked for, and is told of as any other (norefund: that payment's never do).
   Its memory is the server's: started again, it knows no unpaid link of before (forgetLost). What was paid it is told of again (recall), so a booking
   of last week can still be cancelled and given back. */
import { REASON } from '../server/pay/beam.js';
import { createMockBeam } from './core.js';

const AT = '/api/mock-pay', HEAR = '/api/webhooks/payments', LATE = 20_000, REFUND = 4000;   // late: this long after the time to pay ran out · a refund: this long until it is done
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATE = { PAID: ['จ่ายแล้ว', 'Paid'], EXPIRED: ['หมดเวลาแล้ว', 'Out of time'], DISABLED: ['ปิดแล้ว', 'Closed'], REFUNDED: ['คืนเงินแล้ว', 'Refunded'], VOIDED: ['ยกเลิกแล้ว', 'Voided'] };
const SAID = { fail: ['จ่ายไม่ผ่าน (จำลอง) ลองใหม่ได้', 'The payment was declined (pretended). You can try again'], leave: ['สแกนแล้วยังไม่ได้จ่าย (จำลอง) เงินยังไม่เข้า', 'Scanned and not paid yet (pretended). No money has come in'],
  late: ['ตั้งให้เงินเข้าหลังหมดเวลา 20 วินาทีแล้ว (จำลอง)', 'Set to come in 20 seconds after the time runs out (pretended)'], over: ['ลิงก์นี้จ่ายไม่ได้แล้ว', 'This link takes no more payments'] };
const two = ([th, en]) => `${esc(th)}<small lang="en">${esc(en)}</small>`;

const html = (title, body) => `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:#eef0f2;--card:#fff;--text:#1d2126;--soft:#5b636d;--line:#cfd5db;--mark:#5a3f94}@media(prefers-color-scheme:dark){:root{--bg:#15181b;--card:#1f2327;--text:#eceff2;--soft:#aab2bb;--line:#3c434a;--mark:#c3adf2}}
*{box-sizing:border-box}body{margin:0;padding:16px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}main{max-width:460px;margin:0 auto;padding:20px;background:var(--card);border:2px dashed var(--mark);border-radius:12px}
h1{margin:0 0 4px;font-size:20px;color:var(--mark)}p{margin:0 0 12px}small{display:block;font-size:13px;font-weight:400;color:var(--soft)}.sum{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:12px 0;margin:12px 0;border:solid var(--line);border-width:1px 0}.sum b{font-size:24px}
form{display:grid;gap:8px}button,a.back{display:block;width:100%;min-height:48px;padding:8px 14px;border:1px solid var(--line);border-radius:10px;background:none;color:var(--text);font:600 15px/1.35 system-ui,sans-serif;text-align:left;text-decoration:none;cursor:pointer}button:hover,a.back:hover{border-color:var(--mark)}button:focus-visible,a.back:focus-visible{outline:3px solid var(--mark);outline-offset:2px}
h2{margin:18px 0 8px;font-size:14px;color:var(--soft)}.say{padding:10px 12px;border-left:4px solid var(--mark);background:var(--bg)}a.back{margin-top:14px;text-align:center}</style></head><body><main>${body}</main></body></html>`;

export function createPretend({ log = console, later = (fn, ms) => { setTimeout(fn, ms).unref?.(); }, every = (fn, ms) => { setInterval(fn, ms).unref?.(); } } = {}) {
  const beam = createMockBeam(), waiting = new Map();   // the codes scanned and left, by link
  const known = (id) => { try { return { ...beam.page(id), ...beam.label(id) }; } catch { return null; } };
  const urlOf = (url) => `${AT}/${encodeURIComponent(new URL(url).pathname.split('/').at(-1))}`;

  /** the links of a run before this one: nobody can pay by them any more, and nothing will ever be heard of them. Pressed again, a new one is made */
  const forgetLost = async (worker) => {
    await worker`update pay.fee_links set status = case status when 'creating' then 'failed' else 'disabled' end, last_error = 'mock_restarted' where provider = 'beam' and mode = 'mock' and status in ('creating', 'closing')`;
    await worker`update pay.fee_links set status = 'disabled', last_error = 'mock_restarted' where provider = 'beam' and mode = 'mock' and status = 'open'`;
    await worker`update pay.fee_links set ask_at = null, answered_at = greatest(clock_timestamp(), expires_at) where provider = 'beam' and mode = 'mock' and ask_at is not null`;
  };

  /** what was paid and given back before this run, from the site's own books: the pretended money is the site's word anyway */
  const recall = async (worker) => {
    const rows = await worker`select l.provider_link_id, l.id as reference, c.amount, c.charge_id, c.method, c.paid_at, coalesce((select json_agg(json_build_object('refundId', s.provider_refund_id, 'amount', s.amount, 'id', s.id,
        'status', case s.status when 'succeeded' then 'SUCCEEDED' when 'failed' then 'FAILED' else 'PENDING' end) order by s.id) from pay.fee_refund_sends s where s.fee_charge_id = c.id and s.provider_refund_id is not null), '[]') as back
      from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where c.provider = 'beam' and c.mode = 'mock' and l.provider_link_id is not null order by c.id`;
    for (const r of rows) beam.recall({ linkId: r.providerLinkId, reference: r.reference, amount: Number(r.amount), about: '', chargeId: r.chargeId, method: r.method, paidAt: r.paidAt, refunds: r.back.map((x) => ({ refundId: x.refundId, amount: Number(x.amount), status: x.status, reason: REASON + x.id })) });
    return rows.length;
  };

  function mount(app) {
    const tell = async () => { for (const m of beam.take()) { const r = await app.request(HEAR, { method: 'POST', body: m.body, headers: m.headers }); if (r.status !== 200) log.error?.('[mock-pay] the site did not take the message:', r.status); } };
    every(() => { const done = beam.waitingRefunds().filter((r) => Date.now() - r.since >= REFUND); for (const r of done) beam.finishRefund(r.refundId); if (done.length || beam.outbox.length) tell().catch(() => {}); }, 1000);
    const arrive = (id) => { const c = waiting.get(id)?.shift(); if (c) { beam.settle(c); return true; } return false; };
    const leave = (id, method = 'QR_PROMPT_PAY') => { const c = beam.pay(id, { method, leave: true }); waiting.set(id, [...waiting.get(id) ?? [], c]); };
    const DO = {
      card: (id) => { beam.pay(id, { method: 'CARD' }); return 'back'; },
      promptpay: (id) => { beam.pay(id, { method: 'QR_PROMPT_PAY' }); return 'back'; },
      norefund: (id) => { beam.pay(id, { method: 'CARD', refundEnds: 'fails' }); return 'back'; },
      fail: (id) => { beam.pay(id, { method: 'CARD', succeeds: false }); return 'fail'; },
      leave: (id) => { leave(id); return 'leave'; },
      arrive: (id) => (arrive(id) ? 'back' : 'over'),
      late: (id, p) => { leave(id); later(() => { if (arrive(id)) tell().catch(() => {}); }, Math.max(0, Date.parse(p.until) - Date.now()) + LATE); return 'late'; },
      twice: (id) => { leave(id); beam.pay(id, { method: 'CARD' }); arrive(id); return 'back'; },
    };
    const page = (c, body, status = 200) => { c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex, nofollow');
      c.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"); return c.html(html('หน้าจ่ายเงินจำลอง · Pretend payment page', body), status); };
    const top = `<h1>${two(['หน้าจ่ายเงินจำลอง ไม่มีเงินจริง', 'Pretend payment page. No real money'])}</h1><p>${two(['มีไว้ลองเว็บบนเครื่องนี้เท่านั้น ไม่ใช่หน้าของผู้ให้บริการจริง และไม่ต้องใส่เลขบัตร', 'Only for trying the site on this computer. It is not a real provider\'s page, and no card number is needed'])}</p>`;
    const lost = (c) => page(c, `${top}<p class="say">${two(['ไม่รู้จักลิงก์นี้แล้ว (เว็บลองถูกปิดแล้วเปิดใหม่) กลับไปกดจ่ายอีกครั้ง', 'This link is not known any more (the site was started again). Go back and press pay again'])}</p><a class="back" href="/#/trips">${two(['กลับไปที่การจองของฉัน', 'Back to my bookings'])}</a>`, 404);
    app.get(`${AT}/:link`, (c) => {
      const id = c.req.param('link'), p = known(id); if (!p) return lost(c);
      const said = Object.hasOwn(SAID, c.req.query('said') ?? '') ? SAID[c.req.query('said')] : null, held = waiting.get(id)?.length > 0, b = (what, th, en) => `<button name="do" value="${what}">${two([th, en])}</button>`;
      return page(c, `${top}<div class="sum"><span>${esc(p.about)}</span><b>฿${(p.amount / 100).toLocaleString('en-US')}</b></div>
        ${said ? `<p class="say" role="status">${two(said)}</p>` : ''}
        <form method="post">${p.status === 'ACTIVE' ? `${b('card', 'จ่ายสำเร็จด้วยบัตร', 'Pay by card: goes through')}${b('promptpay', 'จ่ายสำเร็จด้วยพร้อมเพย์', 'Pay by PromptPay: goes through')}${b('fail', 'จ่ายไม่ผ่าน', 'The payment is declined')}
          <h2>${two(['เรื่องที่เกิดได้จริงแต่ไม่บ่อย', 'Rarer things that can happen'])}</h2>${b('leave', 'สแกนแล้วทิ้งไว้ ยังไม่จ่าย', 'Scan the code and leave it unpaid')}${b('late', 'จ่ายช้า เงินเข้าหลังหมดเวลา', 'Pay late: the money comes in after the time runs out')}${b('twice', 'จ่ายซ้ำ เงินเข้าสองครั้ง', 'Pay twice: the money comes in two times')}${b('norefund', 'จ่ายสำเร็จ แต่คืนเงินทีหลังไม่ผ่าน', 'Goes through, but refunding it later fails')}` : `<p class="say">${two([`ลิงก์นี้${STATE[p.status]?.[0] ?? p.status}`, `This link: ${STATE[p.status]?.[1] ?? p.status}`])}</p>`}
        ${held ? b('arrive', 'ให้เงินที่สแกนค้างไว้เข้าเดี๋ยวนี้', 'Let the payment left waiting come in now') : ''}</form>
        <a class="back" href="${esc(p.back)}">${two(['กลับไปโดยไม่จ่าย', 'Go back without paying'])}</a>`);
    });
    app.post(`${AT}/:link`, async (c) => {
      const id = c.req.param('link'), p = known(id); if (!p) return lost(c);
      const what = String((await c.req.parseBody()).do ?? ''); let next = 'over';
      if (Object.hasOwn(DO, what) && (what === 'arrive' || p.status === 'ACTIVE')) next = DO[what](id, p);
      await tell();
      return c.redirect(next === 'back' ? p.back : `${AT}/${encodeURIComponent(id)}?said=${next}`, 303);
    });
  }
  return { beam, mount, urlOf, forgetLost, recall };
}
