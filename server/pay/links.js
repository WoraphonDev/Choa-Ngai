/* The page a traveller pays the booking fee on (pay.fee_links; KickRent spec 3.3, 3.13): made, asked about and closed at the
   payment provider (provider.js). What a payment does to a booking is settle.js.
     made      1. the booking is locked, the row written as `creating`, and committed. 2. the provider is asked, with nothing
               locked and no transaction open. 3. the booking is locked again and the answer written down
     no answer the same row and the same key again, here or by whoever comes next (runner.js): never a second link. The
               traveller sees that it is being prepared
     refused   ends the row only when no other asking may have made the link: each is numbered (asks), and the first whose end is not
               known is kept (doubt_ask), as the refunds' are. Otherwise it is asked for again, or closed once its number is known
     over      the booking ended while the provider was thinking: the link is closed as soon as its number is known, and its
               address is told to nobody
   work_at is the turn: whoever takes a row moves it on, so two servers do not ask at once and a dead one does not hold it. */
import { BRAND } from '../../src/data/brand.js';
import { withCtx } from '../db.js';
import { again } from '../lib/db-again.js';
import { busy } from './db.js';
import { PayError } from './errors.js';

/** how long one asking may take (the provider is given 8 seconds for each request) */
export const LEASE = 20;
/** seconds until the next try, the n-th having failed: 5, 10, 20 ... an hour, and never not at all */
export const waitFor = (n) => Math.min(3600, 5 * 2 ** Math.min(Math.max(n, 1) - 1, 10));
export const STUCK = 10;   // tries after which a person is told. It goes on trying
/** what went wrong, as a code: never a sentence of the provider's or of the database's */
export const codeOf = (e) => { const c = e instanceof PayError ? e.code : e?.code ? `db_${e.code}` : e?.name; return String(c || 'error').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60); };

/** into the team's history (หลังบ้าน › ประวัติการแก้ไข), once for each thing */
export async function tellTeam(tx, { action, entityType, entityId, after = {}, reason, risk = 'risky' }) {
  await tx`select pg_advisory_xact_lock(hashtextextended('payments-note:' || ${action} || ${entityId}, 0))`;
  await tx`insert into sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
    select ${action}, ${entityType}, ${entityId}, ${risk}, ${tx.json(after)}, ${reason}, 'worker:payments'
     where not exists (select 1 from sys.audit_log where action = ${action} and entity_type = ${entityType} and entity_id = ${entityId})`;
}

/** the booking locked in the one order everybody takes it in (0126): the rental's first one, then this. Its fee and its change of dates are only ever
    written with it locked, by the database's own functions → { status, unconfirmed, partOf, due, expiresAt, open, waiting } */
export async function lockDue(tx, bookingId, changeId = null) {
  await tx`select 1 from booking.bookings where id = (select rental_id from booking.bookings where id = ${bookingId}) for update`;
  const [b] = await tx`select id, ref_no, status, unconfirmed, rental_id, customer_id, shop_id, bike_count, pick_at, return_at from booking.bookings where id = ${bookingId} for update`;
  const [d] = changeId ? await tx`select status, due_amount as due, expires_at, booking.hold_open(expires_at) as open from booking.date_changes where id = ${changeId} and booking_id = ${bookingId}`
    : await tx`select fee_amount as due, expires_at, booking.hold_open(expires_at) as open, paid_at from booking.booking_fees where booking_id = ${bookingId}`;
  if (!b || !d) return null;
  return { ...b, due: d.due, expiresAt: d.expiresAt, open: d.open === true, waiting: changeId ? d.status === 'awaiting_payment' : b.status === 'awaiting_payment' && b.unconfirmed && !d.paidAt,
    ranOut: changeId ? d.status === 'expired' : b.status === 'payment_expired' };
}

export function createLinks({ worker, pay, siteUrl, log = console }) {
  const ours = { provider: pay.provider, mode: pay.mode };
  const target = (tx, bookingId, changeId) => (changeId ? tx`change_id = ${changeId}` : tx`booking_id = ${bookingId} and change_id is null`);

  /** → { state: 'open', link } · 'preparing' · 'make' (this caller asks for it now: make()) · or why there is none: 'off', 'expired',
      'not_needed', 'checking', 'unavailable' */
  const prepare = async (o) => { let askedAt; let r; try { r = await again(() => { askedAt = Date.now(); return prepared(o); }); } catch (e) { if (!busy(e)) throw e; return { state: 'preparing' }; } if (r.link) r.link.askedAt = askedAt; return r; };   // askedAt: when its turn was asked for. A machine that slept on it asks again
  const prepared = ({ customerId, bookingId, changeId = null }) => withCtx(worker, { userId: customerId }, async (tx) => {
    const b = await lockDue(tx, bookingId, changeId);
    if (!b || b.customerId !== customerId) return { state: 'not_needed' };
    if (b.ranOut || (b.waiting && !b.open)) return { state: 'expired' };
    if (!b.waiting) return { state: 'not_needed' };
    if (!(await tx`select pay.switch_on('money.collect_on') as is_on`)[0].isOn) return { state: 'off' };
    /* money came in for this already and a person is looking at it: not asked for twice */
    if ((await tx`select 1 from pay.fee_charges where target_id = ${changeId ?? bookingId} and outcome in ('pending', 'review') limit 1`).length) return { state: 'checking' };
    const [live] = await tx`select *, work_at > clock_timestamp() as taken from pay.fee_links where ${target(tx, bookingId, changeId)} and status in ('creating', 'open', 'closing') for update`;
    if (live) {
      if (live.mode !== ours.mode || live.provider !== ours.provider) return { state: 'unavailable' };   // made by another system than the one that takes money now: its address is told to nobody, and it ends with its time
      if (live.status === 'open') return { state: 'open', link: live };
      if (live.status !== 'creating' || live.taken) return { state: 'preparing' };
      const [link] = await tx`update pay.fee_links set work_at = clock_timestamp() + make_interval(secs => ${LEASE}), work_tries = work_tries + 1, asks = asks + 1, doubt_ask = coalesce(doubt_ask, asks + 1) where id = ${live.id} returning *`;
      return { state: 'make', link };
    }
    const [refused] = await tx`select 1 from pay.fee_links where ${target(tx, bookingId, changeId)} and status = 'failed' and updated_at > clock_timestamp() - interval '10 seconds' limit 1`;
    if (refused) return { state: 'unavailable' };
    const [link] = await tx`insert into pay.fee_links (provider, mode, booking_id, kind, change_id, amount, expires_at, work_at, work_tries, asks, doubt_ask)
      select ${ours.provider}, ${ours.mode}, ${bookingId}, ${changeId ? 'dates' : b.rentalId ? 'part' : 'booking'}, ${changeId}, ${b.due}, x.expires_at, clock_timestamp() + make_interval(secs => ${LEASE}), 1, 1, 1
        from (select expires_at from ${changeId ? tx`booking.date_changes where id = ${changeId}` : tx`booking.booking_fees where booking_id = ${bookingId}`}) x returning *`;   // the time as the database has it: through JavaScript it would lose its microseconds
    return { state: 'make', link };
  });

  const whose = async (link) => (await worker`select customer_id, ref_no from booking.bookings where id = ${link.bookingId}`)[0];
  /** ask the provider for this link (its turn is the caller's) → { state: 'open', link } or 'preparing', 'unavailable'. Asked again, it says
      word for word the same: with the same key anything else is refused */
  async function make(link) {
    try { const r = await ask(link); if (r.shut) await pay.disableLink(r.shut, { key: `${link.idemKey}-close` }).catch(() => {}); return r; } catch (e) { log.error?.('[payments] link:', codeOf(e)); return { state: 'preparing' }; }   // asked for, and not written down: the same again at its next turn. A code only: the database's own words may hold the row
  }
  async function ask(link) {
    const { customerId, refNo } = await whose(link), back = `${siteUrl}/pay/back/${encodeURIComponent(refNo)}${link.kind === 'dates' ? '/dates' : ''}`;   // routes/pay-link.js
    let made = null, wrong = null;
    try { made = await pay.createLink({ reference: link.id, key: link.idemKey, amount: link.amount, expiresAt: link.expiresAt, description: `${BRAND} ${refNo}`, returnUrl: back, asked: link.askedAt }); } catch (e) { wrong = e; }
    if (made?.url.length > 500) { made = null; wrong = { name: 'url_too_long' }; }   // more than its column holds
    return again(() => withCtx(worker, { userId: customerId }, async (tx) => {
      const b = await lockDue(tx, link.bookingId, link.changeId), [now] = await tx`select * from pay.fee_links where id = ${link.id} for update`;
      if (made) {
        if (!now.providerLinkId) await tx`update pay.fee_links set provider_link_id = ${made.linkId}, url = ${made.url}, last_error = null, work_at = clock_timestamp(), work_tries = 0 where id = ${link.id}`;
        /* given up on, and made after all: nobody has its address, and nobody will */
        if (now.status === 'failed') { await tellTeam(tx, { action: 'payment.link_left_open', entityType: 'pay.fee_links', entityId: link.id, after: { kind: link.kind, booking: refNo }, reason: 'ลิงก์ที่ระบบเลิกใช้แล้วถูกสร้างขึ้นที่ผู้ให้บริการ ไม่มีใครได้ที่อยู่ ระบบสั่งปิดแล้ว' }); return { state: 'unavailable', shut: made.linkId }; }
        if (now.status !== 'creating') return { state: now.status === 'open' ? 'open' : 'preparing', link: now };   // closing: its number is known now, and runner.js closes it
        const good = b.waiting && b.open && (await tx`select pay.switch_on('money.collect_on') as is_on`)[0].isOn;
        const [is] = await tx`update pay.fee_links set status = ${good ? 'open' : 'closing'} where id = ${link.id} returning *`;
        return good ? { state: 'open', link: is } : { state: 'preparing' };
      }
      const code = codeOf(wrong), not = wrong instanceof PayError && wrong.kind !== 'unknown', sure = not && now.asks === link.asks && now.doubtAsk === link.asks;   // sure: no other asking, before or after this one, may have made it
      if (sure) await tx`update pay.fee_links set doubt_ask = null where id = ${link.id}`;
      if (sure && wrong.kind === 'refused' && !now.providerLinkId && ['creating', 'closing'].includes(now.status)) {
        await tx`update pay.fee_links set status = 'failed', last_error = ${code} where id = ${link.id}`;
        await tellTeam(tx, { action: 'payment.link_refused', entityType: 'pay.fee_links', entityId: link.id, after: { code, kind: link.kind, booking: refNo }, reason: 'ผู้ให้บริการไม่รับคำขอสร้างลิงก์จ่ายเงิน ลูกค้าจึงจ่ายค่าจองไม่ได้ ต้องให้คนตรวจ' });
        return { state: 'unavailable' };
      }
      await tx`update pay.fee_links set last_error = ${code}, work_at = clock_timestamp() + make_interval(secs => ${waitFor(now.workTries)}) where id = ${link.id}`;
      return { state: 'preparing' };
    }));
  }

  /** ask for this link to be closed, and what became of it. Only the provider's own word ends it */
  async function close(link) {
    let says = null, wrong = null;
    try { await pay.disableLink(link.providerLinkId, { key: `${link.idemKey}-close` }); } catch (e) { wrong = e; }
    try { says = (await pay.readLink(link.providerLinkId)).status; } catch (e) { wrong = e; }
    const over = { DISABLED: 'disabled', EXPIRED: 'expired' }[says];
    await worker.begin(async (tx) => {
      if (over) return tx`update pay.fee_links set status = ${over}, last_error = null, ask_at = least(ask_at, clock_timestamp()) where id = ${link.id} and status = 'closing'`;   // paid at the last moment? asked at once
      /* PAID, or given back since: the payment itself says what to do (settle.js), so it is asked for. ACTIVE: not closed yet */
      await tx`update pay.fee_links set last_error = ${wrong ? codeOf(wrong) : 'not_closed_yet'}, work_at = clock_timestamp() + make_interval(secs => ${waitFor(link.workTries)}),
        ask_at = ${says && says !== 'ACTIVE' ? tx`least(ask_at, clock_timestamp())` : tx`ask_at`} where id = ${link.id} and status = 'closing'`;
    });
    return over ?? 'closing';
  }

  return { prepare, make, close };
}
