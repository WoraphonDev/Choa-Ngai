/* What is done about booking fees with nobody waiting (KickRent spec 3.13): on every copy of the API, always, OUTBOX=off or not.
     told      the provider's messages (webhook.js) are acted on. One that is signed is enough to decide by, so this works with the
               provider's own API down, and never asks it anything
     told_ask  those it is not enough for: come again saying something else, no link of ours fits it, a link paid and no payment heard of. The provider is asked
               first, in a lane of their own, so that an answer that is slow to come keeps nobody waiting whose money can be used at once (0156)
     asking    each link is asked about whether or not a message came, from a minute before its end: ASKS. It never stops at a question that
               was not answered. A link whose number we never got is asked about by our reference
     links     those with no answer yet are asked for again, and those that are over are closed until the provider says so
     refunds   what is owed is given back (refunds.js)
     books     the provider's whole list against ours, once a day (books.js)
     stopped   money.collect_on off: open links are closed. Money that came in already is decided as ever
   Each kind of work has rounds of its own (JOBS): what is slow or stuck of one kind holds up no other, and least of all what a traveller waits for. `told` and
   `stopped` have connections of their own as well (front). Each says when it was last through (pay.runner_beats), and the team is told of one that is silent (0138).
   Every row is taken by moving its turn on (work_at, ask_at, next_attempt_at) with SKIP LOCKED: many copies share the work, and what a dead one
   had taken comes up again. One that fails waits longer each time, up to an hour, and the team hears of it: never given up, never in the way. */
import { createBooks } from './books.js';
import { hearDispute } from './disputes.js';
import { STUCK, LEASE, codeOf, createLinks, tellTeam, waitFor } from './links.js';
import { createRefunds } from './refunds.js';
import { linkOf, settle } from './settle.js';
import { TAKEN_BACK } from './webhook.js';

const MIN = 60, HOUR = 3600, DAY = 86400;
/** when a link is asked about, in seconds from its end; then every day, KEEP_ASKING days, or PENDING_DAYS while a payment is still on its way */
export const ASKS = [-MIN, 0, MIN, 3 * MIN, 7 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 16 * HOUR, DAY];
export const KEEP_ASKING = 7, PENDING_DAYS = 30;
const PENDING = 'payment_pending', ASK = Symbol('to be asked about');
/** the next time, or null: enough */
export function nextAsk(expiresAt, now, pending = false) {
  const end = new Date(expiresAt).getTime(), gone = (now - end) / 1000, next = ASKS.find((s) => s > gone + 1) ?? (Math.floor(gone / DAY) + 1) * DAY;
  return next > (pending ? PENDING_DAYS : KEEP_ASKING) * DAY ? null : new Date(end + next * 1000);
}
/** what a traveller waits for */
const FRONT = ['told', 'stop'];
const HEARD = ['charge.succeeded', 'charge.failed', 'payment_link.paid', 'refund.succeeded', 'refund.failed', 'transaction.created'];
const BATCH = 10;

/** front: the connections of what cannot wait (pay/db.js) */
export function createMoneyRunner({ worker, front = worker, pay, siteUrl, env = process.env, every = 5000, log = console, onQueued = () => {} }) {
  const links = createLinks({ worker, pay, siteUrl, log }), mine = (tx) => tx`provider = ${pay.provider} and mode = ${pay.mode}`;
  const refunds = createRefunds({ worker, pay, onQueued }), heard = createRefunds({ worker: front, pay, onQueued });
  /** money that came in and could not be dealt with: the team hears of it two minutes after the first time, once, however long the next try is away (pay.tell_undecided) */
  const waits = (about, e, db) => (e.waits ? null : (e.waits = db`select pay.money_waits(${pay.provider}, ${pay.mode}, ${about}, ${codeOf(e)})`.catch(() => {})));
  const take = async (charge, db = worker) => { let did; try { did = await settle({ worker: db, pay, env }, charge); } catch (e) { await waits(charge.chargeId, e, db); throw e; } if (did !== 'decided') onQueued(); return did; };

  const books = createBooks({ worker, pay, take });

  /* ---------- told ---------- */
  /** ask: those that the provider must be asked about, or those that need nothing but what was told */
  const events = (ask, db) => () => db`update pay.provider_events set attempts = least(attempts + 1, 30000), next_attempt_at = clock_timestamp() + interval '1 minute'
    where id in (select id from pay.provider_events where processed_at is null and next_attempt_at <= clock_timestamp() and event = any(${HEARD}) and to_ask = ${ask} and ${mine(db)} order by next_attempt_at, id limit ${BATCH} for update skip locked) returning *`;
  async function hear(e, db = front) {
    try {
      if (e.event !== 'charge.failed' && await (e.toAsk ? asking : act)(e) === ASK) {   // charge.failed: a try that failed, the link is still there for another
        await db`update pay.provider_events set to_ask = true, attempts = 0, next_attempt_at = clock_timestamp() where id = ${e.id} and processed_at is null`; if (timer) go('told_ask', true); return;
      }
      await db`update pay.provider_events set processed_at = clock_timestamp(), last_error = null where id = ${e.id} and processed_at is null`;
    } catch (x) {
      if (await decided(e, db).catch(() => false)) { await db`update pay.provider_events set processed_at = clock_timestamp(), last_error = null where id = ${e.id} and processed_at is null`; return; }   // while the provider was thinking
      const code = codeOf(x);
      if (['charge.succeeded', 'payment_link.paid'].includes(e.event)) await waits(e.resourceId, x, db);
      await db`update pay.provider_events set last_error = ${code}, next_attempt_at = clock_timestamp() + make_interval(secs => ${waitFor(e.attempts)}) where id = ${e.id}`;
      if (e.attempts >= STUCK) await stuck('pay.provider_events', e.id, { event: e.event, code }, db);
    }
  }
  const chargeOf = (e) => ({ chargeId: e.resourceId, amount: e.amount, method: e.method, paidAt: e.happenedAt, reference: e.referenceId, linkId: e.sourceId });
  const waysTo = (e) => (e.event === 'payment_link.paid' ? { linkId: e.resourceId } : e.sourceId ? { linkId: e.sourceId } : { reference: e.referenceId });
  const differsOf = async (e, db) => (await db`select 1 from sys.audit_log where action = 'payment.message_differs' and entity_type = 'pay.provider_events' and entity_id = ${e.id}`).length > 0;
  /** the payment by this link is dealt with: the message says nothing new */
  const decided = async (e, db) => e.event === 'payment_link.paid' && (await db`select 1 from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where l.provider = ${pay.provider} and l.mode = ${pay.mode} and l.provider_link_id = ${e.resourceId} and c.outcome <> 'pending' limit 1`).length > 0;
  /** from what was told alone → ASK when that is not enough. Nothing here may wait for the provider */
  async function act(e) {
    const charge = chargeOf(e), differs = await differsOf(e, front);
    if (e.event.startsWith('refund.')) return differs || !heard.whole(e) ? ASK : heard.hear(e, false);
    /* an entry in their books: of these only a payment taken back through the bank is news (disputes.js). The rest was told of by its own message, and is in the day's books */
    if (e.event === 'transaction.created') { const own = e.resourceId.startsWith(TAKEN_BACK); return e.resourceStatus === 'CHARGEBACK' ? hearDispute(front, pay, { transactionId: own ? e.sourceId : e.resourceId, at: e.happenedAt, gross: Number(e.amount), linkId: own ? null : e.sourceId, reference: e.referenceId }, 'message') : null; }
    if (e.event === 'charge.succeeded') {
      if (!differs && e.amount && e.method && e.happenedAt && await linkOf(front, pay, charge)) return take(charge, front);
    }
    const asked = waysTo(e); if (!asked.linkId && !asked.reference && charge.method && charge.paidAt) return take(charge, front);   // nothing to ask by: it goes to a person as it is
    return await decided(e, front) ? null : ASK;
  }
  /** the provider is asked, and then it is dealt with */
  async function asking(e) {
    if (e.event.startsWith('refund.')) return refunds.hear(e, await differsOf(e, worker));
    if (await decided(e, worker)) return null;   // heard of meanwhile
    const asked = waysTo(e), found = (await pay.chargesOf(asked)).charges.filter((c) => c.status === 'SUCCEEDED' && (e.event === 'payment_link.paid' || c.chargeId === e.resourceId));
    if (!found.length) throw Object.assign(new Error('the provider does not show it yet'), { name: 'not_there_yet' });
    for (const c of found) await take(c); return null;
  }

  /* ---------- links ---------- */
  const turn = async (status, more) => { const askedAt = Date.now(), rows = await claimed(status, more); for (const l of rows) l.askedAt = askedAt; return rows; };
  const claimed = (status, more) => worker`update pay.fee_links set work_tries = least(work_tries + 1, 30000), work_at = clock_timestamp() + make_interval(secs => ${LEASE}) ${status === 'creating' ? worker`, asks = asks + 1, doubt_ask = coalesce(doubt_ask, asks + 1)` : worker``}
    where id in (select id from pay.fee_links where status = ${status} and work_at <= clock_timestamp() and ${more} and ${mine(worker)} order by work_at, id limit ${BATCH} for update skip locked) returning *`;
  const again = (l) => (l.workTries >= STUCK ? stuck('pay.fee_links', l.id, { status: l.status, code: l.lastError }) : null);
  const making = async (l) => { if ((await links.make(l)).state === 'preparing') await again(l); };
  const closing = async (l) => { if (await links.close(l) === 'closing') await again(l); };
  /** a link that nobody has the number of cannot be closed, and nobody was given its address: it ends by itself */
  const nameless = () => worker`update pay.fee_links set status = 'expired' where id in (select id from pay.fee_links where status = 'closing' and provider_link_id is null and expires_at < clock_timestamp() - interval '1 minute' and ${mine(worker)} limit 100 for update skip locked)`;
  const stopped = async () => { if ((await stopping())?.count) go('close', true); };   // and closed there now, not at the next round
  const stopping = () => front.begin(async (tx) => {
    if ((await tx`select pay.switch_on('money.collect_on') as is_on`)[0].isOn) return null;
    return tx`update pay.fee_links set status = 'closing', work_at = clock_timestamp(), work_tries = 0 where id in (select id from pay.fee_links where status in ('creating', 'open') and ${mine(tx)} order by id limit 500 for update skip locked)`;
  });

  /* ---------- asking ---------- */
  const due = () => worker`update pay.fee_links set asked_at = clock_timestamp(), ask_at = clock_timestamp() + interval '1 minute'
    where id in (select id from pay.fee_links where ask_at <= clock_timestamp() and ${mine(worker)} order by ask_at, id limit ${BATCH} for update skip locked) returning *, clock_timestamp() as now, asked_at::text as asked`;
  async function ask(l) {
    try {
      const said = await pay.chargesOf(l.providerLinkId ? { linkId: l.providerLinkId } : { reference: l.id });
      for (const c of said.charges) if (c.status === 'SUCCEEDED') await take(c);
      if (said.doubtful) {
        await worker.begin((tx) => tellTeam(tx, { action: 'payment.doubtful', entityType: 'pay.fee_links', entityId: l.id, after: { rows: said.doubtful }, reason: 'ผู้ให้บริการมีรายการจ่ายของลิงก์นี้ที่ระบบอ่านไม่ออก อาจมีเงินเข้าแล้ว ต้องให้คนตรวจ' }));
        throw Object.assign(new Error('some of the payments cannot be read'), { name: 'doubtful' });   // no answer yet: asked again
      }
      /* one still on its way is no answer to whether money came in: until it ends the traveller is told that we are looking (pay.fee_money), and nobody asks them to pay again */
      const pending = said.charges.some((c) => c.status === 'PENDING') && !said.charges.some((c) => c.status === 'SUCCEEDED'), next = nextAsk(l.expiresAt, l.now.getTime(), pending);
      await worker`update pay.fee_links set answered_at = ${pending ? null : l.asked}::text::timestamptz, last_error = case when ${pending} then ${PENDING} when last_error = ${PENDING} then null else last_error end, ask_at = ${next} where id = ${l.id}`;
      if (pending && !next) await stuck('pay.fee_links', l.id, { status: l.status, code: PENDING });   // for so long: a person looks
    } catch (e) {
      /* as long again as it has gone unanswered: half a minute at least, an hour at most, and it does not end */
      const since = (l.now - (l.answeredAt ?? (l.lastError === PENDING ? l.now : Math.max(l.createdAt, new Date(l.expiresAt).getTime() - MIN * 1000)))) / 1000, wait = Math.min(HOUR, Math.max(30, since / 2));
      await worker`update pay.fee_links set ask_at = clock_timestamp() + make_interval(secs => ${wait}), last_error = ${codeOf(e)} where id = ${l.id}`;
      if (wait >= HOUR && !e.waits) await stuck('pay.fee_links', l.id, { status: l.status, code: codeOf(e) });
    }
  }

  /* ---------- the rounds ---------- */
  const stuck = (entityType, entityId, after, db = worker) => db.begin((tx) => tellTeam(tx, { action: 'payment.stuck', entityType, entityId, after, reason: 'งานเงินทำซ้ำหลายครั้งแล้วยังไม่สำเร็จ ระบบยังลองต่อ ต้องให้คนตรวจ' }));
  let timer = null, running = null, ended = false;
  const FAILED = Symbol('failed');
  const safe = async (what, fn) => { try { return await fn(); } catch (e) { log.error?.(`[payments] ${what}:`, codeOf(e)); return FAILED; } };
  /** through once more: written down at most every quarter of a minute, by whichever copy it was */
  const beat = (job) => safe('beat', () => (FRONT.includes(job) ? front : worker)`insert into pay.runner_beats (mode, lane) values (${pay.mode}, ${job})
    on conflict (mode, lane) do update set beat_at = clock_timestamp() where runner_beats.beat_at < clock_timestamp() - interval '15 seconds'`);
  /** all there is of one kind, a batch at a time, two of it at once. A batch that is through is a round: a long queue is no silence. What could not even be asked for is none */
  const lane = (what, claim, one, most = 20) => async (through) => {
    for (let i = 0; i < most && !ended; i++) {
      const rows = await safe(what, claim); if (rows === FAILED) return;
      const each = async () => { for (let r = rows.shift(); r; r = rows.shift()) await safe(what, () => one(r)); }, some = rows.length > 0;
      await Promise.all([each(), each()]); await through(); if (!some) return;
    }
  };
  const once = (what, fn) => async (through) => { if (await safe(what, fn) !== FAILED) await through(); };
  const JOBS = {
    told: lane('message', events(false, front), hear), told_ask: lane('message to ask about', events(true, worker), (e) => hear(e, worker)), stop: once('stop', stopped),
    link: lane('link', () => turn('creating', worker`true`), making), close: lane('close', () => turn('closing', worker`provider_link_id is not null`), closing), ask: lane('ask', due, ask), nameless: once('nameless', nameless),
    plan: once('plan', refunds.plan), refund: lane('refund', refunds.toSend, refunds.send, 100), follow: lane('refund sent', refunds.toFollow, refunds.follow), search: lane('refund lost', refunds.toSearch, refunds.search), check: lane('asked by the team', refunds.toCheck, refunds.check),
    books: once('books', books.step), tell: once('told', refunds.tell), alerts: once('alerts', async () => { if ((await worker`select pay.send_alerts() as n`)[0].n) onQueued(); }),
  };
  const now = new Map(), twice = new Set();
  /** one kind, never twice at once here · asked for while it runs: once more after it, when `more` */
  const go = (job, more = false) => {
    if (now.has(job)) { if (more) twice.add(job); return now.get(job); }
    const p = JOBS[job](() => beat(job)).finally(() => { now.delete(job); if (twice.delete(job) && !ended) go(job); });
    now.set(job, p); return p;
  };
  const rest = Object.keys(JOBS).filter((j) => !['stop', 'plan', 'told', 'told_ask', 'tell', 'alerts'].includes(j));
  /** all of it once, each after what it comes of, for whoever waits for the end (the tests): the rounds of start() wait for nothing */
  const all = async () => { await go('stop'); await go('plan'); await Promise.all([go('told').then(() => go('told_ask')), ...rest.map((j) => go(j))]); await go('tell'); await go('alerts'); };
  const runOnce = () => (running ??= all().finally(() => { running = null; }));
  const rounds = () => { if (!ended) for (const job of Object.keys(JOBS)) go(job); };
  return {
    links, runOnce, jobs: Object.keys(JOBS),
    /** there is something to do now */
    nudge() { if (!ended) for (const job of Object.keys(JOBS)) go(job, true); },
    start() { timer = setInterval(rounds, every); timer.unref?.(); rounds(); },
    async stop() { ended = true; clearInterval(timer); await running; await Promise.all(now.values()); },
  };
}
