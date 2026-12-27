/* What the provider's books say against ours, every day (KickRent spec 3.13, 3.15; 0125_books_and_alerts.sql). Run by runner.js, on every copy; one of them has the day's
   round in its hands at a time (lease_until), and another goes on with it where it was when that one dies.
     reading    the whole list, a page at a time, every day anew: what came late or was put in between is not missed. When fewer were seen than the provider says there
                are, or one that an earlier round saw is missing from among them (pay.books_lost), it is not all of it, and it is read once more
     gone       as many as the provider says there are, and still one is missing: it is asked for by its own number. Not there: it is gone for good, the round is whole
                without it, and it is matched as any other (0164). There, or no answer: missing as before. A kind that has no number to ask by is gone when two rounds
                in a row are without it. More than 20 at once is trouble of the provider's, and none of them is gone
     disputes   taken back through a bank, after we gave it back too: written on the payment, and what of it has not gone back is stopped (disputes.js)
     matching   pay.match_books: theirs and not ours, ours and not theirs, another amount, one that cannot be read, a kind we do not know. Said once, and over when a
                later round does not find it any more. No money and no booking is changed by it
     unknown    a payment that never reached us is decided on as any other (settle.js) */
import { again } from '../lib/db-again.js';
import { patiently } from './db.js';
import { hearDispute } from './disputes.js';
import { PayError } from './errors.js';
import { codeOf, tellTeam, waitFor } from './links.js';

const PAGE = 100, PAGES_A_ROUND = 3, PASSES = 5, STUCK = 6, FROM_HOUR = 4;   // from four in the morning, Thai time: yesterday is over at the provider's too

/** whether the provider has this payment, and that it went through. Throws when it does not say */
export async function cameIn(pay, chargeId) {
  try { return (await pay.readCharge(chargeId)).status === 'SUCCEEDED'; } catch (e) { if (e instanceof PayError && e.kind === 'refused' && e.code === 'NOT_FOUND_ERROR') return false; throw e; }
}
/** whether the provider has this refund, of whatever payment, and that it went through. Throws when it does not say */
async function isThere(pay, refundId) {
  try { return (await pay.readRefund(refundId)).status === 'SUCCEEDED'; } catch (e) { if (e instanceof PayError && e.kind === 'refused' && e.code === 'NOT_FOUND_ERROR') return false; throw e; }
}
/** whether the provider has this refund of this payment, and that it went through */
async function wentBack(pay, { refundId, chargeId }) {
  try { const r = await pay.readRefund(refundId); return r.status === 'SUCCEEDED' && r.chargeId === chargeId; } catch (e) { if (e instanceof PayError && e.kind === 'refused' && e.code === 'NOT_FOUND_ERROR') return false; throw e; }
}
/** no answer is an answer to none of them: after so many the rest is not asked either, and is asked for at the next round */
const NO_ANSWERS = 3;
export function createBooks({ worker, pay, take, hour = FROM_HOUR }) {
  const mine = (tx) => tx`provider = ${pay.provider} and mode = ${pay.mode}`;
  const begin = () => worker`insert into pay.book_runs (provider, mode, day) select ${pay.provider}, ${pay.mode}, pay.today() where extract(hour from clock_timestamp() at time zone 'Asia/Bangkok') >= ${hour} on conflict (provider, mode, day) do nothing`;
  const claim = async () => (await worker`update pay.book_runs set lease_until = clock_timestamp() + interval '2 minutes' where id = (select id from pay.book_runs where status <> 'done' and (lease_until is null or lease_until <= clock_timestamp()) and ${mine(worker)} order by day limit 1 for update skip locked) returning *`)[0];

  async function read(run) {
    let { nextOffset: offset, pass, unread } = run;
    for (let i = 0; i < PAGES_A_ROUND; i++) {
      const page = await pay.transactions({ offset, limit: PAGE }), got = page.rows.length + page.unread;
      const over = await worker.begin(async (tx) => {
        for (const x of page.rows) await tx`insert into pay.provider_transactions (provider, mode, transaction_id, type, gross_amount, fee_amount, vat_amount, net_amount, reference_id, source_id, transaction_at, seen_run_id, seen_pass)
          values (${pay.provider}, ${pay.mode}, ${x.transactionId}, ${x.type}, ${x.gross}, ${x.fee}, ${x.vat}, ${x.net}, ${x.reference}, ${x.linkId}, ${x.at}, ${run.id}, ${pass})
          on conflict (provider, mode, transaction_id, type, transaction_at, gross_amount) do update set seen_run_id = excluded.seen_run_id, seen_pass = excluded.seen_pass`;
        offset += got; unread += page.unread;
        let status = 'reading';
        if (!got || offset >= page.total) {
          const [{ n }] = await tx`select count(*)::int as n from pay.provider_transactions where seen_run_id = ${run.id} and seen_pass = ${pass}`, [{ lost }] = await tx`select pay.books_lost(${run.id}, ${pass}) as lost`, short = Math.max(page.total - n - unread, lost - unread);
          if (short > 0 && pass < PASSES) { pass++; offset = 0; unread = 0; } else { status = 'matching'; unread += Math.max(0, short); }   // still not all there: said as rows nobody could read
        }
        await tx`update pay.book_runs set status = ${status}, pass = ${pass}, next_offset = ${offset}, total = ${page.total}, unread = ${unread}, tries = 0, last_error = null, lease_until = ${status === 'reading' ? tx`clock_timestamp() + interval '2 minutes'` : null} where id = ${run.id}`;
        return status !== 'reading';
      });
      if (over) return;
    }
    await worker`update pay.book_runs set lease_until = null where id = ${run.id}`;   // the rest at the next round
  }

  /** which of those missing the provider does not have any more → their ids */
  async function goneOf(run) {
    const gone = []; let silent = 0;
    for (const t of await worker`select id, type, transaction_id from pay.books_absent(${run.id}) where type in ('PAYMENT', 'REFUND', 'VOID') order by md5(id::text || ${run.id})`) {   // another order each round: those that never answer do not keep the others waiting for good
      if (silent >= NO_ANSWERS) break;
      try { if (!(t.type === 'PAYMENT' ? await cameIn(pay, t.transactionId) : await isThere(pay, t.transactionId))) gone.push(t.id); } catch { silent++; }
    }
    return gone;
  }
  async function match(run) {
    const gone = run.unread > 0 ? await goneOf(run) : [];
    await again(() => patiently(worker, (tx) => tx`select pay.books_gone(${run.id}, ${gone}::uuid[])`));
    for (const t of await worker`select * from pay.provider_transactions where seen_run_id = ${run.id} and type = 'CHARGEBACK' order by transaction_at, id`) {
      const id = await hearDispute(worker, pay, { transactionId: t.transactionId, at: t.transactionAt, gross: t.grossAmount, linkId: t.sourceId, reference: t.referenceId }, 'books');
      if (id) await worker`update pay.provider_transactions set fee_charge_id = ${id} where id = ${t.id} and fee_charge_id is null`;
    }
    const unknown = await worker`select transaction_id from pay.provider_transactions t where seen_run_id = ${run.id} and type = 'PAYMENT' and transaction_at < ${run.createdAt}::timestamptz - interval '1 hour' and not exists (select 1 from pay.fee_charges c where c.provider = t.provider and c.mode = t.mode and c.charge_id = t.transaction_id) order by transaction_at`;
    await again(() => patiently(worker, (tx) => tx`select pay.link_books(${run.id})`));
    /* ours and not in their list: late to be written there, perhaps. Asked for by its own number before it is said. No answer: the round waits, and nothing is said yet */
    const there = [];
    for (const c of await worker`select * from pay.books_missing(${run.id})`) if (await cameIn(pay, c.chargeId)) there.push(c.id);
    for (const s of await worker`select * from pay.books_missing_refunds(${run.id})`) if (await wentBack(pay, s)) there.push(s.id);
    await again(() => patiently(worker, (tx) => tx`select pay.match_books(${run.id}, ${there}::uuid[])`));
    for (const t of unknown) { const x = await pay.readCharge(t.transactionId); if (x.status === 'SUCCEEDED') await take(x); }   // it could not be asked about now: tomorrow's round finds it again
  }

  /** a little of the day's round */
  async function step() {
    /* refunds stopped because the provider did not have the payment, and a whole round since has it. Every time, and not only after a round: one that died between the two leaves none behind */
    await again(() => worker`select pay.release_received(${pay.provider}, ${pay.mode})`);
    await begin();
    const run = await claim();
    if (!run) return;
    try {
      if (run.status === 'reading') await read(run); else await match(run);
    } catch (e) {
      const [r] = await worker`update pay.book_runs set tries = least(tries + 1, 30000), last_error = ${codeOf(e)}, lease_until = clock_timestamp() + make_interval(secs => ${Math.max(60, waitFor(run.tries + 1))}) where id = ${run.id} and status <> 'done' returning tries`;
      if (r?.tries >= STUCK) await worker.begin((tx) => tellTeam(tx, { action: 'payment.stuck', entityType: 'pay.book_runs', entityId: run.id, after: { status: run.status, code: codeOf(e) }, reason: 'เทียบยอดกับผู้ให้บริการไม่สำเร็จหลายครั้ง ระบบยังลองต่อ ต้องให้คนตรวจ' }));
    }
  }
  return { step };
}
