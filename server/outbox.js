/* Sends what is waiting in sys.outbox: rows are written in the same transaction as the change they report (a
   sign-in code, later a booking), and this sends them afterwards, so a slow or failing provider never blocks a
   request and nothing is lost if it is down.
   - senders: { 'email.': fn, 'sms.': fn, 'pms.': fn }: an event is sent by the sender its type starts with; types with no
     sender stay waiting (an SMS provider is not chosen yet, so SMS codes wait). A sender marked raw (fn.raw = true) gets
     the payload instead of a rendered message: the PMS work of server/pms/engine.js
   - each round claims a few rows with FOR UPDATE SKIP LOCKED and leases them for 2 minutes, so any number of API
     copies can run this and a row is sent once (Resend also gets an idempotency key per row)
   - a failure waits longer each time (BACKOFF); a refusal that will not change (bad address, 4xx) or a code that
     has expired is given up at once; given up = attempts at MAX_ATTEMPTS with last_error, published_at null
   - once sent, sign-in codes, booking PINs and the codes in tax-invoice links are removed from the row (scrub), so the table keeps none. A row that
     never goes (an SMS while no provider is chosen, an email while Resend is not set up) loses them after a day too,
     and is given up: a code is long dead by then, and a PIN is on the booking page (sweep, QA LM2) */
import { render } from './messages.js';

export const MAX_ATTEMPTS = 8;
const BACKOFF = [10, 30, 60, 300, 900, 3600, 3 * 3600, 12 * 3600];   // seconds, after the 1st, 2nd... failure
const LEASE = '2 minutes';

/* the database is not there, whichever way it is told: refused, cut off, closing or still starting up (postgres.js, Node and PostgreSQL's own codes) */
const DB_AWAY = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'CONNECT_TIMEOUT', '57P01', '57P02', '57P03', '08006', '08001']);

const SECRETS = ['code', 'pin', 'openToken'];   // removed from a row once it is sent or given up

export function createOutbox({ worker, senders = {}, siteUrl = 'http://localhost:5192', partnerUrl, log = console, batch = 10, every = 2000, scrub = true, remind = 60_000 }) {
  const prefixes = Object.keys(senders);
  const senderOf = (type) => senders[prefixes.find((p) => type.startsWith(p))];
  let timer = null, running = null, again = false, stopped = true;

  const done = (id, { payload, ...fields }) => worker`update sys.outbox set ${worker({ ...fields, ...(payload ? { payload: worker.json(payload) } : {}) })} where id = ${id}`;
  const clean = (payload) => (scrub ? Object.fromEntries(Object.entries(payload).filter(([k]) => !SECRETS.includes(k))) : payload);

  /* a link to the shop site says which shop it is about, when someone in its team works for another shop too: their page may be open
     as that one (src/shop-choice.js). Everybody else's links stay as they were */
  const SHOP_IN = ['booking.bookings', 'tour.bookings', 'booking.complaints', 'shop.shop_invites'];
  /* the letter matters more than that: when it cannot be told which shop, the link names none and the letter goes all the same */
  const shopOf = (row) => shopOfRow(row).catch((e) => { log.warn?.(`[outbox] ${row.eventType} #${row.id} shop_not_found ${/^[A-Za-z0-9_]{1,40}$/.test(e?.code ?? '') ? e.code : 'unknown'}`); return null; });
  const shopOfRow = async ({ eventType, aggregateType: of, aggregateId: id, payload }) => {
    if (!eventType.startsWith('email.')) return null;
    const name = payload.shopName || payload.shop;   // a letter to one person of the team names the shop only by its name
    const which = of === 'shop.shops' ? worker`s.id = ${id}` : SHOP_IN.includes(of) ? worker`s.id = (select shop_id from ${worker(of)} where id = ${id})`
      : of === 'core.users' && typeof name === 'string' ? worker`${name} in (s.name_th, s.name_en) and exists (select 1 from shop.shop_members m where m.shop_id = s.id and m.user_id = ${id} and m.archived_at is null)` : null;
    if (!which) return null;
    const found = await worker`
      select s.slug from shop.shops s
      where ${which}
        and exists (select 1 from shop.shop_members m join shop.shop_members o on o.user_id = m.user_id and o.shop_id <> m.shop_id and o.archived_at is null
                    where m.shop_id = s.id and m.archived_at is null)`;
    return found.length === 1 ? found[0].slug : null;
  };

  async function deliver(row) {
    const { id, eventType, payload, attempts } = row;
    if (payload.expiresAt && new Date(payload.expiresAt) < new Date()) {
      await done(id, { attempts: MAX_ATTEMPTS, lastError: 'expired before it could be sent', payload: clean(payload) });
      return 'expired';
    }
    try {
      const send = senderOf(eventType);   // a raw sender (work, not a message: 'pms.') gets the payload as it is
      const sentId = await send(send.raw ? payload : render(eventType, payload, { siteUrl, partnerUrl, shop: await shopOf(row) }), { key: `chounngang-outbox-${id}`, type: eventType });
      await done(id, { publishedAt: new Date(), lastError: null, payload: { ...clean(payload), ...(sentId ? { sentId } : {}) } });
      return 'sent';
    } catch (e) {
      const giveUp = e.permanent || attempts >= MAX_ATTEMPTS;
      const wait = BACKOFF[Math.min(attempts, BACKOFF.length) - 1];
      await done(id, {
        lastError: String(e.message || e).slice(0, 1000),
        ...(giveUp ? { attempts: MAX_ATTEMPTS, payload: clean(payload) } : { nextAttemptAt: new Date(Date.now() + wait * 1000) }),
      });
      (giveUp ? log.error : log.warn)?.(`[outbox] ${eventType} #${id} ${giveUp ? 'ส่งไม่สำเร็จ เลิกส่ง' : `ส่งไม่สำเร็จ ลองใหม่ใน ${wait} วินาที`}: ${e.message}`);
      return giveUp ? 'failed' : 'retry';
    }
  }

  /** one round: claim what is due, send it. Returns what happened to each row, for tests and logs. */
  async function once() {
    if (!prefixes.length) return [];
    const rows = await worker`
      with due as (
        select id from sys.outbox
        where published_at is null and next_attempt_at <= now() and attempts < ${MAX_ATTEMPTS}
          and event_type like any(${prefixes.map((p) => `${p}%`)}::text[])
        order by id limit ${batch}
        for update skip locked)
      update sys.outbox o set attempts = o.attempts + 1, next_attempt_at = now() + ${LEASE}::interval
      from due where o.id = due.id
      returning o.id, o.event_type, o.payload, o.attempts, o.aggregate_type, o.aggregate_id`;
    const results = await Promise.all(rows.map((r) => deliver(r).then((result) => ({ id: r.id, result }))));
    return results;
  }

  /** codes and PINs out of every row older than a day, sent or not: nothing waiting that long still needs them */
  async function sweep() {
    const rows = await worker`
      update sys.outbox set payload = payload - ${SECRETS}::text[],
             attempts = case when published_at is null then ${MAX_ATTEMPTS} else attempts end,
             last_error = case when published_at is null then coalesce(last_error, 'not sent within a day: code or PIN removed') else last_error end
      where created_at < now() - interval '1 day' and payload ?| ${SECRETS}::text[]
      returning id`;
    return rows.length;
  }
  let swept = 0;

  /* while the database is away every look fails: the first is said in full, then one line a minute, and one when it is back.
     Only what is said changes: the looks go on as often as ever. Any other error is said in full, each time */
  let away = 0, said = 0;
  const failed = (tag, e) => {
    if (!DB_AWAY.has(e?.code)) { log.error?.(tag, e); return; }
    const now = Date.now();
    if (!away) { away = said = now; log.error?.(tag, e); return; }
    if (now - said >= remind) { said = now; log.error?.(`[outbox] ฐานข้อมูลยังไม่กลับมา (${e.code}) ผ่านไป ${Math.round((now - away) / 60_000)} นาที`); }
  };
  const well = () => { if (away) { away = 0; (log.info || log.warn)?.call(log, '[outbox] ฐานข้อมูลกลับมาแล้ว'); } };

  /* keep going while there is work; otherwise look again every `every` ms, or sooner when nudged */
  async function loop() {
    timer = null;
    if (stopped) return;
    running = (async () => {
      do { again = false; try { if ((await once()).length === batch) again = true; if (prefixes.length) well(); } catch (e) { failed('[outbox]', e); } } while (again && !stopped);
      if (scrub && Date.now() - swept > 10 * 60_000) { swept = Date.now(); await sweep().then(well, (e) => failed('[outbox sweep]', e)); }   // every 10 minutes
    })();
    await running; running = null;
    if (!stopped) timer = setTimeout(loop, every);
  }

  return {
    once,
    sweep,
    senders: prefixes,
    start() { if (stopped && (prefixes.length || scrub)) { stopped = false; loop(); } return this; },   // with no sender, still sweeps
    /** something was just queued: send it now rather than at the next look */
    nudge() { if (stopped) return; if (running) { again = true; return; } clearTimeout(timer); loop(); },
    async stop() { stopped = true; clearTimeout(timer); await running; },
  };
}
