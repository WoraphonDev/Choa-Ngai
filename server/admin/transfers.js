/* หลังบ้าน › โอนคืนเอง (KickRent spec 3.15; 0148): refunds the provider can no longer send back, transferred by the team to the account the traveller gave.
   Admins alone. The database decides each step on the row as it is then (pay.hand_state): the page shows, it does not judge.
     GET  /money/transfers ? done=1               → { owner: { set, me }, from, need, total, items: [{ send, state, amount, why, ref, shop, since, askedSteps, bookedName,
              account: { id, kind, name, bank, country, last4, nameMatch, since, readyAt }, by: [{ name, at }], mine, failed: [{ at, reason, bounced }] }] }
              state: account (the traveller has not given one) · wait (24 hours from when it was given) · approve · transfer · held (disputed, or money moved at the
              provider) · no_booking. nameMatch false: another language, compare it with bookedName.
              done=1: the last 100 that were transferred, with transfer: { id, bankRef, at, by, reason }
              nameMatch false: also a middle name more or less, or initials. account.enteredBy, enteredReason: an admin gave it for the traveller; that admin's yes is
              not one of the two (mayApprove false). canEnter: an account may be given for them now, as below
              because, canWithdraw: what it is given back for, and whether it is outside the rules and may be called off (money.js) · ?limit= the oldest first, 200 unless more are asked for; more: how
              many are left out
     POST /money/payout-accounts/:id/open         409 open_after_yes until it is approved in full: who approves sees the name, the bank and the last 4 alone. Opened: the
              traveller cannot change it for an hour → { number, swift, address, name, bank, country, items: [{ send, amount, ref }], total, apart: [{ send, amount, ref, state, why }] }. In the history each time
              items, total: what is to be transferred to it, read together with the number: the page uses these. apart: what this one has opened it for and is not to be transferred with it: state as of
              ?opened=1, why it is stopped (disputed | mismatch | not_received) or null. It is still to be answered
              Opened is on the way to being transferred, until somebody says what came of it (0157): done, failed or not-sent, below. Until then account.opened: { by, at, mine, others: [{ by, at }] } (one's own first), else null;
              and before: { id, name, bank, last4, opened } where it is the account they had before they gave this one: said first, with that id
              409 being_transferred { by, at }: another has it open. { again: true } opens it all the same, and every admin has an email · 409 answer_first { account, by, at }: `before`
              Who has it open answers for themselves alone; who has not, for everybody, and has to say so (0162): not-sent, failed and done answer 409 answer_for { opened: [{ by, at }] }
              and change nothing; the same again with forOthers: that very list does it, and every admin has an email. Somebody else has opened or answered since: asked again. While somebody still has it open the traveller cannot change it (for the hour), and an account
              that a transfer did not go through to is not given up
              After an hour with no word every admin has an email, once. unanswered: how many openings wait for word (rows of ?opened=1)
     GET  /money/transfers ? opened=1             → { unanswered, items: [{ send, ref, shop, amount, account: { id, name, bank, last4 }, opened: { by, at, mine }, outcome, endedBy, endedAt,
              reason, state, bounced: { at, reason } | null }] }: every opening of the last 90 days, those with no word yet first and for as long as it takes, the longest first; then those answered, the latest answer first. outcome: sent | failed | not_sent | null. Each may still be
              answered, or its transfer written down, whatever became of the refund. state: as above, or refunded (by the provider) · refunding · closed · cancelled
              bounced: of one answered `sent`, when the money of that very transfer came back, and why
              The provider is asked first, every time, about each refund that waits to be transferred to it, unless it has answered in the last ten minutes (0165). It takes a few
              seconds, and the request waits for it: 503 provider_no_answer, nothing has changed, try again · 409 refund_stopped { items: [{ send, amount, why }] }: these are not to
              be transferred now, and wait for a person. why: not_received | disputed | mismatch | over (with what has gone out by every way it would be more than came
              in, or more than is owed: 0170), or what became of it
              409 approver_too_new | approver_waits | owner_waits { from }: who may not approve money going out yet may not open a number either, until then (0169). Nothing is asked and
              nothing written down; what was opened before can still be answered
     POST /money/payout-accounts/:id/not-sent     { reason, forOthers?, sends? }  opened, and not transferred after all: any admin says so → { account, status: 'not_sent' }
              This and failed answer every opening of the account that is one's own, or everybody's when none is. sends: those that were shown: other than what is answered, 409 items_changed and nothing is
     POST /approvals { items: [{ id, amount, account }], reason }      an admin who is not the owner says yes → status 'transfer' once two have, else 'approve'
     POST /approvals/ask, /approvals/alone        the owner, the same items (approvals.js)
     POST /money/payout-accounts/:id/refuse       { why: name | not_theirs | other, reason }  one admin does not take the account they gave, before anything is transferred to it (0166): it is
              no longer used, no yes to it counts, and another is asked for, taken at once and 24 hours old before it is approved → { account, status: 'refused' }. The traveller is
              told which why, and never the reason typed; every admin has an email. 409 answer_first { account, by, at }: somebody has its number open · not_waiting | no_account
              refused in the list: [{ at, why, reason, by }], the accounts of that booking that were not taken, the first one first
     POST /money/transfers/done                   multipart: data { items: [{ send, amount }], total, account, bankRef, at, reason, confirmed?, forOthers? }, file (the bank's slip: PDF, JPEG or
              PNG) → { transfer, state }. One transfer at the bank, for one refund or several of the same booking to the same account: all are written down, or none
              422 slip_needed · 409 not_approved | wrong_total | bank_ref_used (compared by its letters and digits alone, 0166) | transfer_time | not_waiting | items_changed | never_opened | open_first: the number has to be opened here before it is transferred
              to, so that the provider was asked (0165). `at` is the slip's own time: after it was approved in full, though it may be before the number was opened
              409 answer_first { account, by, at }: to an account never opened, while the one before has no word yet
              409 answer_for comes before confirm_needed
              Money that has left the bank can always be written down, when the number was opened for it before: 409 confirm_needed { why: [...] } says what has changed since, and
              the same again with confirmed: [what of why was seen] writes it down; every admin has an email. why: account_changed · account_refused · said_failed · approval_lapsed · disputed ·
              refunded (at the provider) · transferred (somebody wrote one down already) · cancelled ·
              not_received (the provider does not have the payment) · slip_used (the very file was the slip of another transfer). What the day's books have found counts too, also when no message came. What they now have beyond what was owed is in `twice`
     POST /money/transfers/:send/account          the account as the traveller gives it (routes/payout.js) and reason: how they were known to be the customer. Only when they closed
              their account here, for as long as money waits; else 409 customer_gives_it. Every admin has an email; 24 hours and approval as ever → { state }
     GET /money/transfers also has twice: [{ transfer, amount, transferred, ref, shop, at, refund, heardAt }]: transferred, and they have it another way as well
              (refund: the provider's, if that is how). amount is what they have beyond what was owed: all of the transfer, or less, when a refund outside the rules that was
              part of it went through after all (0168); every reason not seen to yet together. transferred: the transfer itself. The traveller may have it twice: a person asks for it back, and then
     POST /money/transfers/twice/:transfer/done   { amount, reason }   seen to, by the amount that was seen: twice[].amount. Another by now: 409 items_changed, and nothing is closed. No money moves
     POST /money/transfers/:send/failed           { account, reason, transfer?, forOthers?, sends? } → { state }. Without transfer: the one on its way did not go through; what is written down as
              transferred is never touched. transfer (transfer.batch of ?done=1): the money of that one came back, for every refund in it. Another account is asked for once
              everybody who has the number open has answered
     GET  /money/transfers/slips/:transfer        the slip. In the history each time
   Satang. A number is never in a list, a log or the history. */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { again } from '../lib/db-again.js';
import { MAX_DOC, cleanDocument } from '../lib/documents.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { PRIVATE_KEY, contentType } from '../lib/storage.js';
import { limitOf } from './refunds.js';
import { openAccount, payoutKey } from '../pay/payout-secret.js';
import { AccountIn } from '../lib/payout.js';
import { queuePayoutMail } from '../routes/customer.js';
import { readyAccount } from '../routes/payout.js';

const reason = z.string().trim().min(5, 'reason').max(300);
/** whom this answer is for, as 409 answer_for said: sent back as it came */
const forOthers = z.array(z.object({ by: z.string().max(200).nullable(), at: z.string().datetime({ offset: true }) })).min(1).max(50).optional();
const mustSayFor = (o) => { if (o.for) fail(409, 'answer_for', { opened: o.for }); };
/** the refunds that an answer was shown to be of */
const sends = z.array(uuid).min(1).max(200).optional();
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
/** what is to be transferred to this account, and its amount: read in the transaction that gives the number, which holds every refund of the booking (pay.hold_payouts). The same as the opening wrote down, or
    there is no number */
async function toTransfer(tx, id, userId) {
  const mine = await tx`select o.send_id as send, s.amount, o.amount as opened, b.ref_no as ref, pay.hand_state(s.id) = 'transfer' and pay.hand_account(s.id) = o.account_id as now, pay.opening_state(s.id) as state,
      case when s.stop_reason not in ('over_days', 'cannot') then s.stop_reason when pay.dispute_open(s.fee_charge_id, s.disputes_ok) then 'disputed' end as why
    from pay.hand_openings o join pay.fee_refund_sends s on s.id = o.send_id left join booking.bookings b on b.id = s.booking_id where o.account_id = ${id} and o.ended_at is null and o.created_by = ${userId} order by o.send_id`;
  const waiting = await tx`select s.id from pay.fee_refund_sends s where s.status = 'manual' and pay.hand_account(s.id) = ${id} and pay.hand_state(s.id) = 'transfer'`;
  const now = mine.filter((x) => x.now); if (!now.length || now.some((x) => Number(x.amount) !== Number(x.opened)) || !sameSet(now.map((x) => x.send), waiting.map((x) => x.id))) fail(409, 'items_changed');
  return { items: now.map((x) => ({ send: x.send, amount: Number(x.amount), ref: x.ref })), total: now.reduce((n, x) => n + Number(x.amount), 0), apart: mine.filter((x) => !x.now).map((x) => ({ send: x.send, amount: Number(x.amount), ref: x.ref, state: x.state, why: x.why })) };
}
/** what this answer has just ended is what was shown, no more and no less; else nothing is written down */
async function asShown(tx, account, userId, shown) {
  if (!shown) return; const ended = await tx`select distinct send_id as send from pay.hand_openings where account_id = ${account} and ended_by = ${userId} and ended_at >= transaction_timestamp()`;
  if (!sameSet([...new Set(shown)], ended.map((x) => x.send))) fail(409, 'items_changed');
}
/** what may have changed of a refund since its account's number was opened, or be odd about the slip: each has to be seen and sent back before the transfer is written down (0157, 0165, 0166).
    The database takes the same ones, and each has its words in src/error-words.js, server/messages.js and src/apps/admin/audit-words.js (server/test/transfer-why.test.js) */
export const CONFIRM = ['account_changed', 'account_refused', 'said_failed', 'approval_lapsed', 'disputed', 'refunded', 'transferred', 'cancelled', 'not_received', 'slip_used'];
const DoneIn = z.object({ forOthers, items: z.array(z.object({ send: uuid, amount: z.number().int().min(1) })).min(1).max(50).refine((a) => new Set(a.map((x) => x.send)).size === a.length, 'duplicate'), total: z.number().int().min(1), account: uuid, confirmed: z.array(z.enum(CONFIRM)).max(CONFIRM.length).default([]), bankRef: z.string().trim().transform((s) => s.replace(/\s/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9][A-Z0-9/.:_+()-]{3,59}$/, 'bank_ref')), at: z.string().datetime({ offset: true }), reason });

/** how long the page waits for the provider's answer, which the runner of the API brings (pay/refunds.js), and how often it is looked for */
export const ASKING = { wait: 12_000, every: 300 };

export function mountTransfers(r, { db, as: once, audit, storage, adminOnly, adminRisky, env = process.env }) {
  const as = (...a) => again(() => once(...a)), state = async (tx, id) => (await tx`select pay.hand_state(${id}) as s`)[0].s;
  r.get('/money/transfers', (c) => {
    adminOnly(c); c.header('cache-control', 'no-store');
    const done = c.req.query('done') === '1', { limit } = parse(z.object({ limit: limitOf }), c.req.query());
    return as(db, c, async (tx) => {
      const [{ unanswered }] = await tx`select count(*)::int as unanswered from pay.hand_openings where ended_at is null`;
      if (c.req.query('opened') === '1') {
        const items = await tx`select o.send_id as send, b.ref_no as ref, sh.name_th as shop, o.amount, json_build_object('id', a.id, 'name', a.holder_name, 'bank', a.bank_name, 'last4', a.last4) as account,
            json_build_object('by', coalesce(u.display_name, u.email), 'at', o.created_at, 'mine', o.created_by is not distinct from ${c.get('userId')}::uuid) as opened, o.outcome, coalesce(e.display_name, e.email) as ended_by, o.ended_at, o.reason, pay.opening_state(o.send_id) as state,
            case when o.outcome = 'sent' then (select case when t.bounced_at is not null then json_build_object('at', t.bounced_at, 'reason', t.bounce_reason) end from pay.stand_ins(o.send_id) m
              join pay.hand_transfers t on t.send_id = m.id and t.account_id = o.account_id and t.status = 'done' and t.created_at <= o.ended_at order by t.created_at desc, t.id desc limit 1) end as bounced
          from pay.hand_openings o join pay.payout_accounts a on a.id = o.account_id join booking.bookings b on b.id = a.booking_id join shop.shops sh on sh.id = b.shop_id left join core.users u on u.id = o.created_by left join core.users e on e.id = o.ended_by
          where o.ended_at is null or o.created_at > now() - interval '90 days' order by o.ended_at is not null, case when o.ended_at is null then o.created_at end, o.ended_at desc, o.created_at desc, o.id`;
        return c.json({ unanswered, items: items.map((x) => ({ ...x, amount: Number(x.amount) })) });
      }
      const [o] = await tx`select user_id from core.owner_now()`, [{ from }] = await tx`select core.approves_from(${c.get('userId')}) as "from"`;   // when this one may approve (approvals.js)
      const rows = await tx`select count(*) over ()::int as n, s.id as send, s.reason as because, s.reason = 'off_rule' and s.fee_refund_id is null and s.stop_reason is distinct from 'closed' and s.stop_reason is distinct from 'mismatch' and s.status = 'manual' as can_withdraw, x.state, s.amount, s.stop_reason as why, s.manual_at as since, b.ref_no as ref, sh.name_th as shop, g.first_name || ' ' || g.last_name as booked_name,
          (select coalesce(array_agg(n.step order by n.step), '{}') from pay.payout_nudges n where n.booking_id = pay.payout_home(s.booking_id) and n.since >= s.manual_at) as asked_steps,
          case when a.id is not null then json_build_object('id', a.id, 'kind', a.kind, 'name', a.holder_name, 'bank', a.bank_name, 'country', a.country, 'last4', a.last4, 'nameMatch', a.name_match, 'since', a.created_at, 'readyAt', a.created_at + interval '24 hours',
            'enteredBy', (select u.display_name from core.users u where u.id = a.entered_by), 'enteredReason', a.entered_reason, 'mayApprove', a.entered_by is distinct from ${c.get('userId')}::uuid, 'opened', pay.opened_now(a.id)) end as account,
          (select json_build_object('id', w.id, 'name', w.holder_name, 'bank', w.bank_name, 'last4', w.last4, 'opened', pay.opened_now(w.id)) from pay.hand_openings p join pay.payout_accounts w on w.id = p.account_id where p.send_id = s.id and p.ended_at is null and w.id is distinct from a.id order by p.id limit 1) as before, pay.may_enter_account(pay.payout_home(s.booking_id)) as can_enter,
          coalesce((select json_agg(json_build_object('name', u.display_name, 'at', y.at) order by y.at) from pay.hand_yes(s.id, a.id) y join core.users u on u.id = y.user_id), '[]') as by,
          exists (select 1 from pay.hand_yes(s.id, a.id) y where y.user_id = ${c.get('userId')}) as mine,
          coalesce((select json_agg(json_build_object('at', coalesce(f.bounced_at, f.created_at), 'reason', coalesce(f.bounce_reason, f.reason), 'bounced', f.bounced_at is not null) order by f.created_at) from pay.hand_transfers f where f.send_id = s.id and (f.status = 'failed' or f.bounced_at is not null)), '[]') as failed
          , coalesce((select json_agg(json_build_object('at', w.replaced_at, 'why', w.refused_why, 'reason', l.reason, 'by', l.by) order by w.replaced_at) from pay.payout_accounts w
              left join lateral (select g.reason, coalesce(u.display_name, u.email) as by from sys.audit_log g left join core.users u on u.id = g.actor_user_id where g.entity_type = 'pay.payout_accounts' and g.entity_id = w.id::text and g.action = 'payment.payout_refused' limit 1) l on true
              where w.booking_id = pay.payout_home(s.booking_id) and w.replaced_why = 'refused'), '[]') as refused
          ${done ? tx`, json_build_object('id', t.id, 'batch', t.batch_id, 'total', (select sum(o.amount) from pay.hand_transfers o where o.batch_id = t.batch_id), 'oldAccount', t.old_account, 'confirmed', t.confirmed, 'bankRef', t.bank_ref, 'at', t.transferred_at, 'by', tu.display_name, 'reason', t.reason) as transfer` : tx``}
        from pay.fee_refund_sends s cross join lateral (select pay.hand_state(s.id) as state) x left join booking.bookings b on b.id = s.booking_id left join shop.shops sh on sh.id = b.shop_id left join booking.booking_guests g on g.booking_id = pay.payout_home(s.booking_id)
          ${done ? tx`join pay.hand_transfers t on t.send_id = s.id and t.status = 'done' and not t.extra and t.bounced_at is null left join core.users tu on tu.id = t.created_by left join pay.payout_accounts a on a.id = t.account_id where s.status = 'transferred' order by t.transferred_at desc, s.id limit 100`
            : tx`left join pay.payout_accounts a on a.id = pay.hand_account(s.id) where s.status = 'manual' and x.state is not null order by s.manual_at, s.id limit ${limit}`}`;
      const [{ n, total }] = await tx`select count(*)::int as n, coalesce(sum(s.amount), 0) as total from pay.fee_refund_sends s where s.status = 'manual' and coalesce(s.stop_reason, '') not in ('closed', 'never_came')`;
      const twice = await tx`select t.id as transfer, (case when x.whole then t.amount else 0 end + coalesce(l.amount, 0))::bigint as amount, t.amount as transferred, b.ref_no as ref, sh.name_th as shop, t.transferred_at as at, coalesce(case when x.whole then t.twice_refund end, l.refunds[1]) as refund, least(case when x.whole then t.twice_at end, l.at) as heard_at
          from pay.hand_transfers t cross join lateral (select t.twice_at is not null and t.twice_done_at is null as whole) x cross join lateral (select sum(r.amount - r.covered) as amount, min(r.created_at) as at, array_agg(r.refund_id order by r.created_at, r.id) as refunds from pay.late_refunds r where r.transfer_id = t.id and r.done_at is null) l join pay.fee_refund_sends s on s.id = t.send_id
          left join booking.bookings b on b.id = s.booking_id left join shop.shops sh on sh.id = b.shop_id where x.whole or l.amount is not null order by heard_at, t.id`;
      return c.json({ owner: { set: !!o, me: o?.userId === c.get('userId') }, from: from > new Date() ? from : null, need: 2, total: { count: n, amount: Number(total) }, items: rows.map(({ n: all, ...x }) => x), more: done ? 0 : Math.max(0, (rows[0]?.n ?? 0) - rows.length), twice, unanswered });
    });
  });

  r.post('/money/payout-accounts/:id/open', async (c) => {
    adminRisky(c); c.header('cache-control', 'no-store');
    const id = parse(uuid, c.req.param('id')), key = payoutKey(env);
    if (!key) fail(503, 'payout_off');
    const { again: sure } = parse(z.object({ again: z.boolean().default(false) }), await body(c));
    /* → the answer, or null when the provider has to be asked first */
    const open = () => as(db, c, async (tx) => {
      const [{ sealed, busy, answer, ask, wait, stopped }] = (await tx`select pay.open_payout_account(${id}, ${sure}) as o`).map((x) => x.o);
      if (wait) fail(409, wait.why, { from: wait.from });   // who may not approve yet
      if (busy) fail(409, 'being_transferred', busy);
      if (answer) fail(409, 'answer_first', answer);
      if (ask) return null;
      if (stopped) return { stopped };   // kept: said once this is written down
      const [a] = await tx`select holder_name as name, bank_name as bank, country, last4 from pay.payout_accounts where id = ${id}`;
      let x; try { x = openAccount(sealed, key); } catch { fail(409, 'account_unreadable'); }   // sealed with another key: the traveller gives it again
      if (x.number.slice(-4) !== a.last4) fail(409, 'account_unreadable');
      return c.json({ number: x.number, swift: x.swift, address: x.address, name: a.name, bank: a.bank, country: a.country, ...await toTransfer(tx, id, c.get('userId')) });
    });
    const said1 = (x) => (x?.stopped ? fail(409, 'refund_stopped', { items: x.stopped }) : x), now = said1(await open()); if (now) return now;
    const checks = await as(db, c, async (tx) => (await tx`select pay.ask_before_transfer(${id}) as ids`)[0].ids), until = Date.now() + ASKING.wait; let said;
    for (;;) {   // nothing is held meanwhile: no transaction, no lock
      said = await db`select k.status, k.outcome, k.result ->> 'why' as why, k.send_id as send, s.amount from pay.money_checks k join pay.fee_refund_sends s on s.id = k.send_id where k.id = any(${checks}::uuid[]) order by k.send_id`;
      if (said.every((k) => k.status !== 'waiting') || Date.now() >= until) break;
      await new Promise((ok) => { setTimeout(ok, ASKING.every); });
    }
    const stopped = said.filter((k) => k.outcome === 'stopped');
    if (stopped.length) fail(409, 'refund_stopped', { items: stopped.map((k) => ({ send: k.send, amount: Number(k.amount), why: k.why })) });
    if (said.some((k) => k.outcome !== 'clear')) fail(503, 'provider_no_answer');
    return said1(await open()) ?? fail(503, 'provider_no_answer');
  });

  r.post('/money/payout-accounts/:id/not-sent', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id')), x = parse(z.object({ reason, forOthers, sends }), await body(c));
    return as(db, c, async (tx) => { const [{ o }] = await tx`select pay.not_sent(${id}, ${x.forOthers ? tx.json(x.forOthers) : null}, ${x.reason}) as o`; mustSayFor(o); await asShown(tx, id, c.get('userId'), x.sends); return c.json({ account: id, status: 'not_sent' }); });
  });

  r.post('/money/payout-accounts/:id/refuse', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id')), x = parse(z.object({ why: z.enum(['name', 'not_theirs', 'other']), reason }), await body(c));
    return as(db, c, async (tx) => {
      const [{ o }] = await tx`select pay.refuse_account(${id}, ${x.why}, ${x.reason}) as o`; if (o.answer) fail(409, 'answer_first', o.answer);
      await queuePayoutMail(tx, 'refused', o.home, { amount: Number(o.amount), why: x.why, ...(o.closed && { closed: true }) }, o.customer);
      return c.json({ account: id, status: 'refused' });
    });
  });

  r.post('/money/transfers/done', bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    adminRisky(c);
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form')), f = form.file;
    let data; try { data = JSON.parse(String(form.data ?? '')); } catch { fail(400, 'bad_form'); }
    if (JSON.stringify(data).includes('\\u0000')) fail(422, 'invalid_text');
    const x = parse(DoneIn, data);
    if (!f || typeof f === 'string' || !f.size) fail(422, 'slip_needed');
    if (f.size > MAX_DOC) fail(413, 'file_too_large');
    const doc = await cleanDocument(Buffer.from(await f.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_a_document')), send = x.items[0].send, key = `private/slips/${send}/${randomUUID()}.${doc.ext}`;
    await storage.put(key, doc.bytes);   // before the row that names it: a row without its file could not be proved
    try {
      return await as(db, c, async (tx) => { const [{ o }] = await tx`select pay.record_transfer(${tx.json(x.items)}, ${x.account}, ${x.total}, ${x.bankRef}, ${x.at}::timestamptz, ${key}, ${doc.sha256}, ${x.confirmed}::text[], ${x.forOthers ? tx.json(x.forOthers) : null}, ${x.reason}) as o`; mustSayFor(o); if (o.answer) fail(409, 'answer_first', o.answer); if (o.confirm) fail(409, 'confirm_needed', { why: o.confirm }); return c.json({ transfer: o.id, state: await state(tx, send) }); });
    } catch (e) {
      /* the connection may have broken as it was committed: the file is the proof of a row that may be there. Asked, and waited for if it is not over yet; not known: it stays (0166) */
      let made; try { [{ made }] = await as(db, c, (tx) => tx`select pay.transfer_with_slip(${key}, ${doc.sha256}) as made`); } catch (x) { console.error('[transfers] is there a row for this slip?', x.code || x.message); throw e; }
      if (made) return c.json({ transfer: made, state: await as(db, c, (tx) => state(tx, send)) });
      await storage.remove(key).catch(() => {}); throw e;
    }
  });

  r.post('/money/transfers/twice/:id/done', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id')), x = parse(z.object({ amount: z.number().int().min(1), reason }), await body(c));
    return as(db, c, async (tx) => { await tx`select pay.twice_done(${id}, ${x.amount}, ${x.reason})`; return c.json({ transfer: id, status: 'done' }); });
  });

  r.post('/money/transfers/:send/failed', async (c) => {
    adminRisky(c);
    const send = parse(uuid, c.req.param('send')), x = parse(z.object({ account: uuid, reason, transfer: uuid.optional(), forOthers, sends }), await body(c));
    return as(db, c, async (tx) => { const [{ o }] = await tx`select pay.transfer_failed(${send}, ${x.account}, ${x.transfer ?? null}, ${x.forOthers ? tx.json(x.forOthers) : null}, ${x.reason}) as o`; mustSayFor(o); if (!x.transfer) await asShown(tx, x.account, c.get('userId'), x.sends); return c.json({ state: await state(tx, send) }); });
  });

  r.post('/money/transfers/:send/account', async (c) => {
    adminRisky(c); c.header('cache-control', 'no-store');
    const send = parse(uuid, c.req.param('send')), input = await body(c), x = parse(AccountIn, input), { reason: how } = parse(z.object({ reason }), input);
    return as(db, c, async (tx) => {
      const [b] = await tx`select g.first_name, g.last_name, g.booking_id as home, pay.may_enter_account(g.booking_id) as may from pay.fee_refund_sends s join booking.booking_guests g on g.booking_id = pay.payout_home(s.booking_id) where s.id = ${send}`;
      if (!b) fail(409, 'not_waiting');
      if (!b.may) fail(409, 'customer_gives_it');
      const k = await readyAccount(tx, x, b, env);
      await tx`select * from pay.enter_payout_account(${send}, ${x.kind}, ${x.name}, ${k.bankCode}, ${k.bank}, ${k.country}, ${k.sealed}, ${k.last4}, ${k.match}, ${how})`;
      await queuePayoutMail(tx, 'account', b.home, { bank: k.bank, bankCode: k.bankCode, last4: k.last4, closed: true });
      return c.json({ state: await state(tx, send) });
    });
  });

  r.get('/money/transfers/slips/:id', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const [t] = await tx`select t.id, t.slip_key, b.ref_no as ref from pay.hand_transfers t join pay.fee_refund_sends s on s.id = t.send_id left join booking.bookings b on b.id = s.booking_id where t.id = ${parse(uuid, c.req.param('id'))} and t.slip_key is not null`;
      if (!t || !PRIVATE_KEY.test(t.slipKey)) fail(404, 'not_found');
      const bytes = await storage.get(t.slipKey); if (!bytes) fail(404, 'file_missing');
      await audit(tx, c, { action: 'payment.slip_opened', entityType: 'pay.hand_transfers', entityId: t.id, after: { booking: t.ref } });
      const mime = contentType(t.slipKey);
      return c.body(bytes, 200, { 'content-type': mime, 'content-length': String(bytes.length), 'cache-control': 'private, no-store', 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff',
        'content-disposition': `${mime === 'application/pdf' ? 'attachment' : 'inline'}; filename="slip.${t.slipKey.split('.').pop()}"` });
    });
  });
}
