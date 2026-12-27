/* Giving money back (KickRent spec 3.3, 3.13, 3.15; 0122): what is owed is split into the payments it came in by, sent through the provider, and
   followed until the provider says how it ended. Run by runner.js, on every copy.
     planned     pay.plan_refund, once for each booking.fee_refunds, whenever it was written: what is left of each payment. The difference of new
                 dates that cost less is written down with them, ready to go (booking.refund_part, 0143), so one payment may go back in parts. A payment that was only pretended has nothing to send
     looked at   before every sending, the first too: the provider's own list of what moved for that payment. Taken back through the bank: never
                 given back by us as well. A refund of ours already there: written down, not sent. No answer, or one that cannot be read: it waits
     may it go   pay.begin_refund answers, each time: the team's stop, the pause, the cap of the day, the age of the payment, the eleven hours. It
                 is written down as sent, and in doubt, and committed; only then is the provider asked, with nothing locked
     no answer   the same request with the same key, for eleven hours (the provider remembers a key for twelve). After that nothing is ever sent
                 for that row again: found by our number, or left for a person. Not found does not mean not refunded
     refused     speaks of this asking alone. After one that ended in doubt, or with another begun since, it proves nothing: the database numbers
                 each asking and says so (pay.refund_answered, pay.refund_again)
     late        an answer of an asking that others have overtaken is never dropped: its number is kept, what took its place is stopped, and a
                 person is told. A leave to send is good for seconds by the clock on the wall: a machine that slept on it asks again (beam.js)
     disputed    taken back through their bank while it was on its way: never sent again, and asked about all the same until it is known (search). Given back after all:
                 written down so, and the team hears that the traveller may have it twice. Eleven hours without a word, and a person may decide (0154)
     failed      pay.refund_again: a new row with a new key in the same transaction, three times in all, then a person
   locks       pay.lock_money first, always, and all of it at once: the one order is written down in 0126_one_lock_order.sql
   The result is the same whether the provider told us (hear) or we asked (follow), and is checked against the row before it is believed. */
import { withCtx } from '../db.js';
import { again, clashed } from '../lib/db-again.js';
import { queueRefundSent } from '../routes/customer.js';
import { PayError } from './errors.js';
import { cameIn } from './books.js';
import { markOf } from './disputes.js';
import { handWork } from './hand.js';
import { codeOf, tellTeam, waitFor } from './links.js';

const PAGE = 100, PAGES = 10, MONEY_BACK = ['REFUND', 'VOID'];
/** the refusal that says this payment may not be given back. "Not currently", says the guide, and not what it says when the balance is short: so it is
    tried again as any other, and only a person says that it never will */
const CANNOT = ['OPERATION_NOT_ALLOWED_ERROR'];
const CLASHES = ['db_40P01', 'db_40001', 'db_0A000'];
/** the provider says that it has nothing of this number: an answer, unlike any other refusal or none */
const noSuch = (e) => e instanceof PayError && e.kind === 'refused' && e.code === 'NOT_FOUND_ERROR';
const FINAL = ['succeeded', 'failed', 'cancelled', 'transferred'];
const GIVE_UP = 11 * 3600;   // as pay.begin_refund and pay.decide_from have it

/** what is owed and not planned yet, and what has waited too long to go through the provider → how many. On every machine, with or without a provider */
export async function planRefunds(worker, log = console) {
  let n = 0;
  for (const x of await worker`select * from pay.refunds_to_plan()`) {   // each in a transaction of its own: one that cannot be planned holds up no other
    try { n += await again(async () => (x.refundId ? (await worker`select pay.plan_refund(${x.refundId}) as state`).length : (await worker`select pay.refund_too_old(${x.sendId}) as n`)[0].n)); } catch (e) { log.error?.('[payments] plan:', codeOf(e)); }
  }
  return n + await handWork(worker, log);   // those that the team transfers itself: asked for an account, told, and cleared
}

export function createRefunds({ worker, pay, onQueued = () => {} }) {
  const mine = (tx) => tx`provider = ${pay.provider} and mode = ${pay.mode}`;
  const chargeOf = async (s) => (await worker`select c.*, array(select x.charge_id from pay.fee_charges x where x.link_id = c.link_id) as of_link from pay.fee_charges c where c.id = ${s.feeChargeId}`)[0];
  /** its turn again in so many seconds · one that lost to another at the database: at once, it was not looked at */
  const later = (s, seconds, code) => worker`update pay.fee_refund_sends set lease_until = clock_timestamp() + make_interval(secs => ${CLASHES.includes(code) ? 1 : seconds}), last_error = ${code ?? null} where id = ${s.id} and status not in ('succeeded', 'failed', 'cancelled', 'transferred')`;
  const slowly = (s) => Math.max(60, waitFor(s.attempts || 1));   // a minute, two, four ... an hour
  const about = (s, more = {}) => ({ entityType: 'pay.fee_refund_sends', entityId: s.id, after: { amount: Number(s.amount), mode: s.mode, ...more } });
  /** all that is about this refund, in the one order (0126) */
  const locked = async (tx, id) => { await tx`select pay.lock_money(array[${id}]::uuid[])`; const [s] = await tx`select * from pay.fee_refund_sends where id = ${id}`, [c] = await tx`select * from pay.fee_charges where id = ${s.feeChargeId}`; return { c, s }; };
  const begin = (fn) => again(() => worker.begin(fn));

  /* ---------- for a person ---------- */
  const mismatch = async (tx, s, more) => {
    if (!FINAL.includes(s.status)) {
      if (s.status === 'sending') await tx`update pay.fee_refund_sends set status = 'unknown' where id = ${s.id}`;
      await tx`update pay.fee_refund_sends set stop_reason = 'mismatch' where id = ${s.id}`;
    }
    await tellTeam(tx, { ...about(s, more), action: 'payment.refund_mismatch', reason: 'ผลการคืนจากผู้ให้บริการไม่ตรงกับที่ระบบส่ง หรือมีการคืนก้อนนี้ที่ไม่ได้มาจากระบบ หยุดไว้ ต้องให้คนตรวจ' });
  };
  const disputed = (s, marks) => begin(async (tx) => {
    const { c, s: now } = await locked(tx, s.id);
    for (const m of marks) await tx`select pay.hear_dispute(${pay.provider}, ${pay.mode}, ${c.id}, ${m}, 'look')`;
    await tx`update pay.fee_charges set charged_back_at = coalesce(charged_back_at, clock_timestamp()), disputes = ${[...new Set([...c.disputes, ...marks])]} where id = ${c.id}`;
    if (!FINAL.includes(now.status) && now.status !== 'sent') await tx`update pay.fee_refund_sends set stop_reason = 'disputed' where id = ${s.id}`;
    await tellTeam(tx, { ...about(s), action: 'payment.disputed', reason: 'ลูกค้าโต้แย้งรายการนี้กับธนาคาร ระบบหยุดคืนก้อนนี้เพื่อไม่ให้จ่ายสองต่อ ต้องให้คนตัดสิน' });
  });

  /** the provider has no such payment: money that never came in is not given back. It goes on by itself when the day's books find it (0128); an admin
      may close it meanwhile, and it is opened again when the payment is found, by the books or by a message (0152) */
  const never = (s) => begin(async (tx) => {
    const { s: now } = await locked(tx, s.id); if (FINAL.includes(now.status)) return;
    await tx`update pay.fee_refund_sends set stop_reason = 'not_received' where id = ${s.id}`;
    await tellTeam(tx, { ...about(s), action: 'payment.refund_not_received', reason: 'ผู้ให้บริการไม่มีเงินก้อนนี้ ระบบไม่ส่งคืน ต้องให้คนตรวจ' });
  });

  /* ---------- what the provider says ---------- */
  /** a refund as the provider has it: { providerRefundId, status, chargeId, amount, refundId }, for our row `id` */
  const record = async (id, r) => {
    await begin(async (tx) => {
      const { c, s } = await locked(tx, id);
      return settle(tx, c, s, r);
    });
    onQueued();
  };
  /** two refunds of one payment for the same thing owed (debt_id, written by the database: 0145): one may stand in for the other. Those for something else are owed as well */
  const sameDebt = (a, b) => a.debtId === b.debtId;
  /** a: outside the rules, and it had failed when all of the fee became owed, so b, which is that, has its amount in it too (0153). Gone back after all, it is a part of b.
      Of another debt than b, whether its row has been moved to the full one since or not (pay.within_full, 0170) */
  const within = (a, b) => a.reason === 'off_rule' && a.status === 'failed' && b.reason !== 'off_rule' && !!b.feeRefundId && a.debtId !== b.debtId && (a.feeRefundId ?? b.feeRefundId) === b.feeRefundId;
  /** it was over by our books, and money went back by it, or may have: whatever took its place must not go out as well */
  const standIns = async (tx, c, s, which = (x) => (x.status !== 'manual' && sameDebt(x, s)) || within(s, x)) => {
    for (const x of (await tx`select * from pay.fee_refund_sends where fee_charge_id = ${c.id} and id <> ${s.id} and status in ('planned', 'needs_approval', 'ready', 'sending', 'sent', 'unknown', 'manual') order by id`).filter(which)) await mismatch(tx, x, { before: s.id });
  };
  /** both rows locked */
  const settle = async (tx, c, s, r) => {
    const same = r.refundId === s.id && r.chargeId === c.chargeId && Number(r.amount) === Number(s.amount) && (!s.providerRefundId || s.providerRefundId === r.providerRefundId);
    if (!same || ['planned', 'needs_approval', 'ready', 'manual'].includes(s.status)) {
      if (FINAL.includes(s.status) && r.refundId === s.id && r.status !== 'FAILED') await standIns(tx, c, s);
      return mismatch(tx, s, { said: r.status, refund: r.providerRefundId });
    }
    if (FINAL.includes(s.status)) {
      const known = s.providerRefundId === r.providerRefundId;
      /* the one in its place was moved to those the team transfers (0148): over, if it has not been; else the team hears that the traveller may have it twice */
      const [{ hand }] = s.status === 'failed' ? await tx`select pay.refunded_after_all(${s.id}, ${r.providerRefundId}, ${r.status}) as hand` : [{}];
      if (['twice', 'back', 'told'].includes(hand)) return null;   // told: it is a part of another refund by now, or a person has seen to it
      if (known && r.status === 'PENDING') await standIns(tx, c, s, (x) => within(s, x));
      if (r.status === 'FAILED' ? s.status !== 'succeeded' : known && (r.status === 'PENDING' || s.status === 'succeeded')) return null;   // told again
      /* one that was over has ended the other way, or was taken by the provider after all: its number is kept */
      if (!known && hand !== 'closed') await tx`update pay.fee_refund_sends set provider_refund_id = ${r.providerRefundId} where id = ${s.id}`;
      /* what waits and does not fit any more was stopped by the database, whatever its amount (pay.stop_over, 0170). Here: those on their way, or that the provider has not ended yet */
      if (r.status !== 'FAILED') await standIns(tx, c, s, (x) => (r.status !== 'SUCCEEDED' || ['sending', 'sent', 'unknown'].includes(x.status)) && ((x.status !== 'manual' && sameDebt(x, s)) || within(s, x)));
      const [b] = await tx`select ref_no from booking.bookings where id = ${s.bookingId}`;
      return tellTeam(tx, { ...about(s, { was: s.status, said: r.status, refund: r.providerRefundId, ...(b && { booking: b.refNo }) }), action: 'payment.refund_conflict', reason: 'ผู้ให้บริการแจ้งผลการคืนที่จบไปแล้วเปลี่ยนไปจากเดิม ต้องให้คนตรวจ' });
    }
    if (r.status === 'FAILED') return tx`select pay.refund_again(${s.id}, 'failed', ${r.providerRefundId})`;
    const status = r.status === 'SUCCEEDED' ? 'succeeded' : 'sent';
    if (s.status !== status) { await tx`update pay.fee_refund_sends set status = ${status}, provider_refund_id = ${r.providerRefundId}, stop_reason = null, last_error = null where id = ${s.id}`; await tx`select pay.keep_within(${s.id})`; }
    return null;
  };

  /** every movement of this payment's link, or of the payment itself when it has no link of ours. seen: the payment is there (only then is what is not there not so).
      unread: how many cannot be read, those the provider says there are and does not give too: with any, nothing is sent and nobody decides by it */
  async function movesOf(c) {
    if (!c.linkId) try { return await pay.movesOf({ chargeId: c.chargeId }); } catch (e) { if (noSuch(e)) return { rows: [], unread: 0, seen: false }; throw e; }   // no such payment there: that is an answer
    const rows = []; let unread = 0, total = 1;
    for (let i = 0; i * PAGE < total && i < PAGES; i++) {
      const page = await pay.transactions({ reference: c.linkId, offset: i * PAGE, limit: PAGE }); rows.push(...page.rows); unread += page.unread; total = page.total;
      if (!page.rows.length && !page.unread) break;
    }
    unread += Math.max(0, total - rows.length - unread);
    return { rows, unread, seen: rows.some((x) => x.type === 'PAYMENT' && x.transactionId === c.chargeId) };
  }
  const ofThis = (c, x) => x.transactionId === c.chargeId || !(c.ofLink.length ? c.ofLink : [c.chargeId]).includes(x.transactionId);   // one that names no payment of ours may be this one
  /** what the provider has written down for this payment: { mine, disputes, foreign, unread }. Throws when it does not answer
      came: our own books have seen the payment, so it is no doubt that it is not shown there any more (0165) */
  async function look(s, c, came = false) {
    const { rows, unread, seen: there } = await movesOf(c), seen = { never: !there && !(await cameIn(pay, c.chargeId)), mine: null, disputes: [], foreign: false, unread: unread + (c.linkId || there || came ? 0 : 1) };
    for (const x of rows) {
      if (x.type === 'PAYMENT') continue;
      if (x.type === 'CHARGEBACK') { if (ofThis(c, x)) seen.disputes.push(markOf(x)); continue; }
      if (!MONEY_BACK.includes(x.type)) { seen.unread++; continue; }   // a kind we do not know
      let r = null;
      try { r = await pay.readRefund(x.transactionId); } catch (e) { if (!(e instanceof PayError && e.kind === 'refused')) throw e; }
      if (r && r.chargeId !== c.chargeId) continue;   // of another payment by the same link
      if (r?.refundId === s.id) { seen.mine = r; continue; }
      const [ours] = await worker`select id, status, debt_id, reason, fee_refund_id from pay.fee_refund_sends where (id = ${r?.refundId ?? null}::uuid or provider_refund_id = ${x.transactionId}) and ${mine(worker)} order by status = 'succeeded' desc limit 1`;
      if (ours?.status === 'succeeded') continue;
      if (ours) await record(ours.id, r);   // one before this that had been given up on, or one for something else that is only now heard of
      if (ours && r?.status === 'SUCCEEDED') continue;   // it counts as gone out from now on: whether this one still fits is asked before it goes (pay.over_by)
      if (ours && !sameDebt(ours, s) && !(within(ours, s) && r?.status !== 'FAILED')) continue;   // the amount of this one never had that in it (pay.refund_rules)
      seen.foreign = true;
    }
    /* a person said that it had not gone back, or to give it back all the same: those of before whose number we have are asked about once more, for the list has only what is done.
       A number that is not there: nothing went back by it */
    if (s.needsPeople === 'not_refunded' || (s.needsPeople === 'dispute' && s.retryOf)) for (const x of await worker`select id, provider_refund_id from pay.fee_refund_sends where fee_charge_id = ${c.id} and id <> ${s.id} and status <> 'succeeded' and provider_refund_id is not null and debt_id = ${s.debtId}`) try { const r = await pay.readRefund(x.providerRefundId); if (r.status === 'SUCCEEDED') await record(x.id, r); else if (r.status !== 'FAILED') seen.foreign = true; } catch (e) { if (!noSuch(e)) throw e; }
    return seen;
  }
  /** a dispute nobody has decided on: more than what was there when a person said to go on (disputes_ok) */
  const undecided = (s, seen) => seen.disputes.length > 0 && !(s.disputesOk && seen.disputes.every((x) => s.disputesOk.includes(x)));

  /* ---------- sending ---------- */
  async function send(s) {
    const c = await chargeOf(s); let seen;
    try { seen = await look(s, c); } catch (e) { return later(s, slowly({ attempts: s.attempts + 1 }), codeOf(e)); }
    if (seen.mine) return record(s.id, seen.mine);
    if (seen.never) return never(s);
    if (undecided(s, seen)) return disputed(s, seen.disputes);
    if (seen.foreign) return begin(async (tx) => mismatch(tx, (await locked(tx, s.id)).s, { why: 'another_refund' }));
    if (seen.unread) {
      await worker.begin((tx) => tellTeam(tx, { ...about(s, { rows: seen.unread }), action: 'payment.doubtful', reason: 'รายการบัญชีของเงินก้อนนี้ที่ผู้ให้บริการมีส่วนที่อ่านไม่ออก จึงยังไม่ส่งคืน ต้องให้คนตรวจ' }));
      return later(s, 3600, 'unread_rows');
    }
    let asked, go; try { [go] = await again(() => { asked = Date.now(); return worker`select * from pay.begin_refund(${s.id})`; }); } catch (e) { if (!clashed(e)) throw e; return later(s, 1, codeOf(e)); }   // nobody has been asked yet
    const { step, attempt } = go;   // attempt: which sending this one is. Another may begin while it is on its way
    if (step === 'stopped' || step === 'paused' || step === 'day_full') return later(s, 300, step);   // day_full: sent again on another day, whose cap is reached
    if (step === 'waiting') return later(s, 30, step);   // another refund of this payment is on its way, and the provider takes one at a time
    if (!step.startsWith('go')) return onQueued();
    let got = null, wrong = null;
    try { got = await pay.refund({ chargeId: c.chargeId, amount: Number(s.amount), refundId: s.id, key: s.idemKey, asked }); } catch (e) { wrong = e; }
    if (got) return begin(async (tx) => {
      const { c: charge, s: now } = await locked(tx, s.id);
      await tx`select pay.refund_fine(${s.id})`;   // it takes them. A message about one it took before does not say so
      if (now.status !== 'sending') return settle(tx, charge, now, { ...got, status: 'PENDING', chargeId: c.chargeId, amount: s.amount, refundId: s.id });   // changed meanwhile: told already how it ended, or given up on
      await tx`update pay.fee_refund_sends set status = 'sent', provider_refund_id = ${got.providerRefundId}, last_error = null, lease_until = clock_timestamp() + interval '5 seconds' where id = ${s.id}`;
    });
    const kind = wrong instanceof PayError ? wrong.kind : 'unknown', code = codeOf(wrong), wait = code === 'allowed_too_long_ago' ? 5 : Math.max(60, waitFor(attempt));
    return begin(async (tx) => {
      const { s: now } = await locked(tx, s.id);
      if (now.status !== 'sending') return;
      const [{ sure }] = await tx`select pay.refund_answered(${s.id}, ${attempt}, ${kind !== 'unknown'}, ${code}, ${wait}) as sure`;   // sure: neither this asking nor any other, before or after it, can have done it
      /* a no, or no answer, may have nothing to do with this refund: our keys, our account, its balance. Three payments in a row and all of them wait */
      if (kind === 'unknown' || kind === 'refused') await tx`select pay.refund_trouble(${s.id})`;
      if (kind === 'refused' && sure) await tx`select pay.refund_again(${s.id}, ${CANNOT.includes(wrong.code) ? 'cannot' : 'refused'}, null, ${attempt})`;
    });
  }
  /** taken by the provider: how did it end? */
  async function follow(s) {
    const age = (Date.now() - s.firstSentAt) / 1000;
    try { await record(s.id, await pay.readRefund(s.providerRefundId)); } catch (e) { return later(s, slowly({ attempts: 3 }), codeOf(e)); }
    return worker`update pay.fee_refund_sends set lease_until = clock_timestamp() + make_interval(secs => ${Math.min(3600, Math.max(10, age / 4))}) where id = ${s.id} and status = 'sent'`;
  }
  /** never sent again: only looked for. One that is disputed is still `sending` until its eleven hours are over: often at first, then less and less */
  async function search(s) {
    const c = await chargeOf(s), age = (Date.now() - s.firstSentAt) / 1000, wait = s.status === 'sending' ? Math.min(3600, Math.max(60, age / 4)) : 3600; let foreign = false;
    try { const seen = await look(s, c); foreign = seen.foreign; if (seen.mine) return record(s.id, seen.mine); if (undecided(s, seen) && (s.stopReason !== 'disputed' || seen.disputes.some((m) => !c.disputes.includes(m)))) { await disputed(s, seen.disputes); if (s.status !== 'sending') return later(s, 6 * 3600, 'not_found_yet'); } } catch (e) { return later(s, wait, codeOf(e)); }
    if (s.status === 'sending' && age < GIVE_UP) return later(s, wait, 'not_found_yet');
    if (s.status === 'sending') await begin(async (tx) => { const { s: now } = await locked(tx, s.id); if (now.status === 'sending') await tx`update pay.fee_refund_sends set status = 'unknown' where id = ${s.id}`; });
    if (s.stopReason === 'disputed') return later(s, 6 * 3600, 'not_found_yet');   // the team knows of it, and can decide now
    if (foreign) return begin(async (tx) => { const { s: now } = await locked(tx, s.id); if (now.status === 'unknown' && !now.stopReason) await mismatch(tx, now, { why: 'another_refund' }); });   // a part of it went by hand there: its number is what a person goes on with (0170)
    await worker.begin((tx) => tellTeam(tx, { ...about(s), action: 'payment.refund_unknown', reason: 'ส่งคำขอคืนเงินแล้วไม่รู้ผลเกิน 11 ชั่วโมง และยังหารายการที่ผู้ให้บริการไม่พบ ระบบไม่ส่งซ้ำ ต้องให้คนตรวจกับผู้ให้บริการ' }));
    return later(s, 6 * 3600, 'not_found_yet');
  }

  /* ---------- asked for by the team ---------- */
  const toCheck = () => worker`update pay.money_checks set lease_until = clock_timestamp() + interval '1 minute' where id in (select id from pay.money_checks where status = 'waiting' and (lease_until is null or lease_until <= clock_timestamp()) order by for_transfer desc, created_at limit 5 for update skip locked) returning *`;   // one that somebody waits for on the page first
  /** the number is of another refund of ours, by the name it was sent with: written down there, whether we knew its number or not → that row as it is then, or null */
  const another = async (s, r) => {
    const [o] = r.refundId && r.refundId !== s.id ? await worker`select id, debt_id, status, reason, fee_refund_id from pay.fee_refund_sends where id = ${r.refundId}::uuid and ${mine(worker)}` : [];
    if (o) await record(o.id, r);
    return o ? (await worker`select id, debt_id, status, amount, reason, fee_refund_id from pay.fee_refund_sends where id = ${o.id}`)[0] : null;
  };
  /** what a person is to decide by (0124): the disputes and the refunds of this payment as they are now, or whether a refund whose number they found is this one's.
      Codes, numbers and amounts only. Not answered: said so, and they may ask again */
  /** before the team transfers one itself: the same look as before a sending (send), and it stops for the same reasons, told of as those are. Clear: the account may be opened (0165).
      A payment of long ago may not be shown there any more: our own books have seen it, and miss it now for nothing (pay.came_before) */
  async function beforeTransfer(s, c, end) {
    const STILL = (x) => x.status === 'manual' && (x.stopReason === null || ['over_days', 'cannot'].includes(x.stopReason));
    if (STILL(s)) {
      const [{ came }] = await worker`select pay.came_before(${c.id}) as came`, seen = await look(s, c, came);
      if (seen.mine) await record(s.id, seen.mine);
      else if (seen.never && !came) await never(s);
      else if (undecided(s, seen)) await disputed(s, seen.disputes);
      else if (seen.foreign) await begin(async (tx) => { const { s: now } = await locked(tx, s.id); if (!FINAL.includes(now.status) && now.stopReason !== 'mismatch') await mismatch(tx, now, { why: 'another_refund' }); });   // over already, by what was heard while asking: nothing is wrong with it
      else if (seen.unread) return end('no_answer', null, 'unclear');
    }
    await again(() => worker`select pay.keep_within(${s.id})`);   // more than came in, with what has gone out by any way: not to be transferred (0170)
    const [now] = await worker`select status, stop_reason, last_error from pay.fee_refund_sends where id = ${s.id}`;
    return STILL(now) ? end('done', {}, 'clear') : end('done', { why: now.stopReason === 'mismatch' && now.lastError === 'over_paid_in' ? 'over' : now.stopReason ?? now.status }, 'stopped');
  }
  async function check(k) {
    const [s] = await worker`select * from pay.fee_refund_sends where id = ${k.sendId} and ${mine(worker)}`;
    const end = (status, result, outcome = null) => worker`update pay.money_checks set status = ${status}, result = ${result && worker.json(result)}, outcome = ${outcome}, checked_at = clock_timestamp() where id = ${k.id} and status = 'waiting'`;
    if (!s) return end('no_answer', null, 'other_provider');
    const c = await chargeOf(s);
    try {
      if (k.forTransfer) return await beforeTransfer(s, c, end);
      if (k.number) {
        let r = null; try { r = await pay.readRefund(k.number); } catch (e) { if (!(e instanceof PayError && e.kind === 'refused')) throw e; }
        /* less than ours, which has never been sent: a part of it went back by hand. The database splits it, or says why not (0163) */
        /* a part of it: also of one that was sent, once nobody can have it by that: every asking was refused, or eleven hours are over and it is not to be found (pay.may_split, 0170) */
        const mayBe = !!s.firstSentAt && s.doubt, over11 = mayBe && Date.now() - s.firstSentAt >= GIVE_UP * 1000; if (mayBe && over11 && s.stopReason === 'mismatch') { const seen = await look(s, c); if (seen.mine) { await record(s.id, seen.mine); return end('done', { number: k.number, status: r?.status ?? null }, 'changed'); } if (seen.unread) return end('no_answer', null, 'unclear'); }
        const part = !!r && Number(r.amount) < Number(s.amount) && (!mayBe || over11) && s.stopReason === 'mismatch', o = r && r.chargeId === c.chargeId && r.status === 'SUCCEEDED' ? await another(s, r) : null;
        /* one of ours that had failed as far as we knew, and is not just what this one took the place of: as much of it as this one can take is written down as a part of this (0170) */
        const late = o?.status === 'failed' && !(sameDebt(o, s) && Number(o.amount) === Number(s.amount)) && !(within(o, s) && Number(o.amount) <= Number(s.amount));
        const why = !r || r.chargeId !== c.chargeId ? 'not_this' : r.status !== 'SUCCEEDED' ? 'not_done' : late ? null : Number(r.amount) !== Number(s.amount) && !part ? 'amount' : o && o.status !== 'failed' && !sameDebt(o, s) ? 'used' : null;
        const left = await begin(async (tx) => {
          /* made by hand there, and more than waits here, or not all of it written down yet (0170) */
          const [hand] = r && !o && r.chargeId === c.chargeId && r.status === 'SUCCEEDED' && (!mayBe || over11) ? await tx`select outcome, p_back as back, p_left as "left", p_over as over from pay.hand_found(${k.id}, ${Number(r.amount)})` : [];
          const [x] = hand?.outcome ? [hand] : why ? [{ outcome: why }] : late ? await tx`select outcome, p_back as back, p_left as "left", p_over as over from pay.late_found(${k.id})` : part ? await tx`select outcome, p_left as "left" from pay.refund_part_found(${k.id}, ${Number(r.amount)})` : await tx`select pay.refund_found(${k.id}) as outcome`, { outcome } = x;
          await tx`update pay.money_checks set status = 'done', result = ${tx.json({ number: k.number, status: r?.status ?? null, ...(outcome === 'part' && { back: Number(x.back ?? r.amount), left: Number(s.amount) - Number(x.back ?? r.amount), send: x.left }), ...(Number(x.over) > 0 && { over: Number(x.over) }) })}, outcome = ${outcome}, checked_at = clock_timestamp() where id = ${k.id} and status = 'waiting'`;
          return x.left ?? null;
        });
        await again(() => worker`select pay.keep_within(${s.id})`);   // what stopped because too much had gone out may fit now, by what the number was found to be
        /* another by hand, beside this one: what is left stops at once, for its number too. No answer: it is looked at again before it is sent */
        if (left) try { const [rest] = await worker`select * from pay.fee_refund_sends where id = ${left}`; if ((await look(rest, c)).foreign) await begin(async (tx) => { const { s: now } = await locked(tx, left); if (['needs_approval', 'manual'].includes(now.status) && now.stopReason !== 'disputed') await mismatch(tx, now, { why: 'another_refund' }); }); } catch { /* as above */ }
        return onQueued();
      }
      let itself = null; const { rows, unread, seen } = await movesOf(c), refunds = new Map(), of = async (id, ours = false) => { if (refunds.has(id)) return; let r = null; try { r = await pay.readRefund(id); } catch (e) { if (ours && noSuch(e)) return; if (!(e instanceof PayError && e.kind === 'refused')) throw e; } if (r?.chargeId === c.chargeId && r.refundId === s.id) itself = r; if (r?.chargeId === c.chargeId) refunds.set(id, { id, status: r.status, amount: Number(r.amount) }); else if (!r) odd++; };
      let odd = unread;
      for (const x of rows) if (MONEY_BACK.includes(x.type)) await of(x.transactionId); else if (!['PAYMENT', 'CHARGEBACK'].includes(x.type)) odd++;
      for (const x of await worker`select provider_refund_id as id from pay.fee_refund_sends where fee_charge_id = ${c.id} and provider_refund_id is not null`) await of(x.id, true);   // the list has only what is done: those on their way are asked for by their numbers. One that we have and they do not: nothing went back by it. One of their own list that they do not have: they contradict themselves, and nobody decides by that
      if (itself && ['sending', 'unknown'].includes(s.status) && (s.stopReason === 'disputed' || s.stopReason === null && s.status === 'sending')) await record(s.id, itself);   // it had gone back, and we had not heard
      const there = seen || await cameIn(pay, c.chargeId);   // by its own number: the list may be late, or never have it
      return end('done', { disputes: rows.filter((x) => x.type === 'CHARGEBACK' && ofThis(c, x)).map((x) => ({ mark: markOf(x), at: x.at.toISOString(), amount: Number(x.gross) })), refunds: [...refunds.values()], unread: odd, seen, there });
    } catch (e) { return end('no_answer', null, codeOf(e).toLowerCase().replace(/[^a-z_]/g, '_').slice(0, 40)); }
  }

  /* ---------- told ---------- */
  /** all that is needed to act on a message without asking */
  const whole = (e) => !!(e.sourceId && e.referenceId && e.amount);
  /** a message of a refund (webhook.js): the number, ours, the payment and the amount are in it, unless it is from before they were kept */
  async function hear(e, differs) {
    let r = { providerRefundId: e.resourceId, status: e.resourceStatus, chargeId: e.sourceId, amount: e.amount, refundId: e.referenceId };
    if (differs || !r.chargeId || !r.refundId || !r.amount) r = await pay.readRefund(e.resourceId);
    const [s] = await worker`select * from pay.fee_refund_sends where (id = ${r.refundId}::uuid or provider_refund_id = ${r.providerRefundId}) and ${mine(worker)} order by id = ${r.refundId}::uuid desc nulls last limit 1`;
    if (s) return record(s.id, r);
    /* not one of ours: made by hand at the provider. What we would still send of that payment waits for a person */
    return begin(async (tx) => {
      const [c] = await tx`select c.id, b.ref_no from pay.fee_charges c left join pay.fee_links l on l.id = c.link_id left join booking.bookings b on b.id = l.booking_id where c.charge_id = ${r.chargeId} and c.provider = ${pay.provider} and c.mode = ${pay.mode}`;
      if (c) await tx`select pay.lock_money('{}', '{}', array[${c.id}]::uuid[])`;
      if (c) for (const x of await tx`select * from pay.fee_refund_sends where fee_charge_id = ${c.id} and status in ('planned', 'needs_approval', 'ready', 'sending', 'sent', 'unknown', 'manual') order by id`) await mismatch(tx, x, { refund: r.providerRefundId });
      await tellTeam(tx, { action: 'payment.refund_not_ours', entityType: 'pay.provider_events', entityId: e.id, after: { refund: r.providerRefundId, amount: Number(r.amount), status: r.status, known: !!c, ...(c?.refNo && { booking: c.refNo }) }, reason: 'มีการคืนเงินที่ผู้ให้บริการซึ่งไม่ได้มาจากระบบนี้ ต้องให้คนตรวจ' });
    });
  }

  /* ---------- the traveller ---------- */
  /** one email and one line in the bell when the provider has said yes to all of it that it will be asked for: two payments of one booking are told of together,
      each difference of new dates by itself */
  const untold = () => worker`select distinct on (coalesce(s.fee_refund_id, s.part_refund_id, s.id)) s.id, s.fee_refund_id, s.part_refund_id, s.booking_id, b.customer_id from pay.fee_refund_sends s join booking.bookings b on b.id = s.booking_id
    where s.status = 'succeeded' and s.told_at is null and (s.fee_refund_id is null or not exists (select 1 from pay.refund_items i where i.fee_refund_id = s.fee_refund_id and i.state = 'going'))
      and (s.part_refund_id is null or not exists (select 1 from pay.refund_items i where i.part_refund_id = s.part_refund_id and i.state = 'going')) limit 50`;
  const tell = async () => {
    for (const u of await untold()) {
      const these = (tx) => (u.feeRefundId ? tx`fee_refund_id = ${u.feeRefundId}` : u.partRefundId ? tx`part_refund_id = ${u.partRefundId}` : tx`id = ${u.id}`);
      const did = await again(() => withCtx(worker, { userId: u.customerId }, async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtextextended('refund-told:' || ${u.feeRefundId ?? u.partRefundId ?? u.id}, 0))`;
        await tx`select pay.lock_money(array(select id from pay.fee_refund_sends where status = 'succeeded' and told_at is null and ${these(tx)}))`;
        const rows = await tx`update pay.fee_refund_sends set told_at = clock_timestamp() where status = 'succeeded' and told_at is null and ${these(tx)} returning amount`;
        if (rows.length) await queueRefundSent(tx, u.bookingId, { amount: rows.reduce((n, x) => n + Number(x.amount), 0), part: !!u.partRefundId });
        return rows.length;
      }));
      if (did) onQueued();
    }
  };

  /* ---------- whose turn ---------- */
  const claim = (statuses, limit, which = worker`status = any(${statuses}) and stop_reason is null`) => worker`update pay.fee_refund_sends set lease_until = clock_timestamp() + interval '2 minutes' where id in (select id from pay.fee_refund_sends where ${which}
    and (lease_until is null or lease_until <= clock_timestamp()) and ${mine(worker)} order by lease_until nulls first, id limit ${limit} for update skip locked) returning *`;
  return {
    /** one at a time: what stops one may be what stops them all */
    toSend: async () => { const [{ open }] = await worker`select pay.switch_on('money.send_on') and not exists (select 1 from pay.refund_pauses where mode = ${pay.mode} and paused_until > clock_timestamp()) as open`; return claim(open ? ['planned', 'ready', 'sending'] : ['sending'], 1); },
    toFollow: () => claim(['sent'], 10, worker`status = 'sent' and (stop_reason is null or stop_reason = 'disputed')`),
    toSearch: () => claim(['unknown'], 5, worker`(status = 'unknown' and stop_reason is null or status in ('sending', 'unknown') and stop_reason = 'disputed')`),
    toCheck, check, send, follow, search, hear, whole, tell, plan: () => planRefunds(worker),
  };
}
