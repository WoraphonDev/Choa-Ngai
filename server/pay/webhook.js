/* POST /api/webhooks/payments: what the payment provider (provider.js) tells us, written down and nothing more. No booking changes
   here and no money is decided on: a row of pay.provider_events with no processed_at is one that nobody has seen to yet.

     read       at most MAX_BODY bytes and READ_MS, stopped there whatever Content-Length says or leaves out
     signed     over the bytes as they came, before anything reads them or the database hears of it. Not signed by the
                provider: refused, and nothing is kept
     kept       committed first, answered after. It could not be: 5xx, so that it is sent again. Never "ok" for one not kept
     again      the same event of the same thing is one row, however many copies of this server hear it at once. Come again saying something
                else (its state, amount or our reference), the row stays as it was and the team's history has both
     not read   signed, but of a kind we do not know or with something missing: the team's history (หลังบ้าน › ประวัติการแก้ไข) has when it came, its
                kind, why, and the hash of its bytes, once for each. It is no work to be done, so it is not among the events
   The two stops (money.collect_on, money.send_on) are not asked: what already happened is written down either way.
   There is no limit on how often: one would hold up the provider's own messages as soon as someone sent false ones. A false one
   costs its bytes and a hash, and is one more in the count that is logged once a minute, and that the team hears of (alerts.js).
   Nobody is told what was wrong, and neither the log nor an error has anything of a message in it. */
import { createHash } from 'node:crypto';
import { siteOf } from '../lib/partner-site.js';
import { countFalse } from './alerts.js';
import { markOf } from './disputes.js';
import { PayError } from './errors.js';

export const PATH = '/api/webhooks/payments';
export const MAX_BODY = 64 * 1024, READ_MS = 10_000, KEEP_MS = 8000, LOG_MS = 60_000;
class NotKept extends Error {}

/** the body's bytes, or why there are none: 'too_large', 'slow', 'cut' */
async function readBody(req, max, ms) {
  if (Number(req.headers.get('content-length')) > max) return 'too_large';
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader(), parts = []; let n = 0, timer;
  const late = new Promise((ok) => { timer = setTimeout(ok, ms, 'slow'); });   // for the whole of it: a byte now and then does not start it again
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late]);
      if (next === 'slow') return 'slow';
      if (next.done) return Buffer.concat(parts, n);
      n += next.value.length;
      if (n > max) return 'too_large';
      parts.push(next.value);
    }
  } catch { return 'cut'; } finally { clearTimeout(timer); }
}

/** counts what happens and says it once in a while, in one line, only when there is something to say */
export function createTally({ log = console, every = LOG_MS } = {}) {
  let counts = {}, timer = null;
  const say = () => { timer = null; const text = Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', '); counts = {}; (log.warn ?? log.error)?.call(log, `[payments] messages from the provider in the last ${Math.round(every / 1000)} s: ${text}`); };
  return (what) => { counts[what] = (counts[what] ?? 0) + 1; if (!timer) { timer = setTimeout(say, every); timer.unref?.(); } };
}

/* the columns that say what a message was about, compared when it comes again */
const rowOf = (pay, m) => {
  const row = plain(pay, m);
  /* taken back through the bank: told of by the number of the payment itself, which has had a message of its own when it was paid. So this one goes by a number made of what it says, and has the payment's as its source */
  return m.type === 'CHARGEBACK' ? { ...row, resourceId: `${TAKEN_BACK}${createHash('sha256').update(markOf(m)).digest('hex').slice(0, 40)}`, sourceId: m.transactionId } : row;
};
export const TAKEN_BACK = 'taken-back_';
const plain = (pay, m) => ({ provider: pay.provider, mode: pay.mode, event: m.event, resourceId: m.resourceId, referenceId: m.reference ?? m.refundId ?? null, sourceId: m.linkId ?? (m.refundId !== undefined ? m.chargeId : null) ?? null,   // of a refund: our own number for it, and the payment it gives back
  resourceStatus: m.status ?? m.type ?? null, amount: m.amount ?? m.gross ?? null, bodySha256: m.bodySha256, method: m.method ?? null, happenedAt: m.paidAt ?? m.at ?? null });
const SAYS = ['resourceStatus', 'amount', 'referenceId', 'sourceId'];
const says = (row) => Object.fromEntries(SAYS.map((k) => [k, row[k] === null ? null : k === 'amount' ? Number(row[k]) : row[k]]));

/** once for each `hash`, whoever writes it at the same moment */
const note = async (tx, { action, entityId, hash, before = null, after, reason }) => {
  await tx`select pg_advisory_xact_lock(hashtextextended('payments-note:' || ${hash}, 0))`;
  const [had] = await tx`select 1 from sys.audit_log where entity_type = 'pay.provider_events' and entity_id = ${entityId} and action = ${action} and after->>'bodySha256' = ${hash}`;
  if (!had) await tx`insert into sys.audit_log (action, entity_type, entity_id, risk, before, after, reason, program_name)
    values (${action}, 'pay.provider_events', ${entityId}, 'risky', ${before && tx.json(before)}, ${tx.json({ ...after, bodySha256: hash })}, ${reason}, 'worker:payments')`;
};
/** a message that was read → 'kept', 'again' or 'differs' */
const keep = (worker, row) => worker.begin(async (tx) => {
  const [made] = await tx`insert into pay.provider_events ${tx(row)} on conflict (provider, mode, event, resource_id) do nothing returning id`;
  if (made) return 'kept';
  const [had] = await tx`select id, resource_status, amount, reference_id, source_id, body_sha256 from pay.provider_events
    where provider = ${row.provider} and mode = ${row.mode} and event = ${row.event} and resource_id = ${row.resourceId}`;
  const was = says(had), now = says(row);
  if (SAYS.every((k) => was[k] === now[k])) return 'again';
  await note(tx, { action: 'payment.message_differs', entityId: had.id, hash: row.bodySha256, before: { ...was, bodySha256: had.bodySha256 }, after: { event: row.event, ...now },
    reason: 'ผู้ให้บริการแจ้งเรื่องเดิมซ้ำด้วยข้อมูลที่ต่างจากครั้งแรก ระบบเก็บของครั้งแรกไว้ ต้องให้คนตรวจ' });
  return 'differs';
});
/** a signed message that cannot be read → 'unread' */
const keepUnread = (worker, pay, { event, bodySha256, why }) => worker.begin(async (tx) => {
  await note(tx, { action: 'payment.message_unread', entityId: bodySha256.slice(0, 40), hash: bodySha256, after: { event, why, mode: pay.mode },
    reason: why === 'new_kind' ? 'ผู้ให้บริการแจ้งเรื่องชนิดที่ระบบยังไม่รู้จัก ต้องให้คนตรวจ' : 'ผู้ให้บริการแจ้งเรื่องที่ระบบอ่านไม่ออก ต้องให้คนตรวจ' });
  return 'unread';
});

/** pay: the provider, or null: then there is no such address · onKept: there is a new one to act on (runner.js) */
export function mountPaymentWebhook(app, { pay = null, worker, partner = null, log = console, onKept = () => {}, maxBody = MAX_BODY, readMs = READ_MS, keepMs = KEEP_MS, logMs = LOG_MS } = {}) {
  if (!pay || !worker) return;
  const tally = createTally({ log, every: logMs }), isFalse = countFalse(worker, { log });
  const no = (c, status, what) => { tally(what); if (['too_large', 'slow', 'cut'].includes(what)) c.header('connection', 'close'); return c.json({ error: 'not_accepted' }, status); };   // the rest of the body is not waited for
  app.post(PATH, async (c) => {
    if (siteOf(c, partner) === 'partner') return c.json({ error: 'not_found' }, 404);   // at the main address only (deploy/Caddyfile says the same)
    const body = await readBody(c.req.raw, maxBody, readMs);
    if (typeof body === 'string') return no(c, { too_large: 413, slow: 408, cut: 400 }[body], body);
    let work;
    try {
      const m = pay.readWebhook({ body, headers: c.req.raw.headers });
      work = m.known ? () => keep(worker, rowOf(pay, m)) : () => keepUnread(worker, pay, { event: m.event, bodySha256: m.bodySha256, why: 'new_kind' });
    } catch (e) {
      if (!(e instanceof PayError) || !e.about?.bodySha256) { isFalse(); return no(c, 401, 'refused'); }
      work = () => keepUnread(worker, pay, e.about);
    }
    let timer;
    try {
      const late = new Promise((_, stop) => { timer = setTimeout(() => stop(new NotKept()), keepMs); }), done = work(); done.catch(() => {});   // written after all, later: the next one finds it there
      const what = await Promise.race([done, late]);
      if (what !== 'kept' && what !== 'again') tally(what); else if (what === 'kept') onKept();
      return c.json({ ok: true });
    } catch { return no(c, 503, 'not_kept'); } finally { clearTimeout(timer); }
  });
}
