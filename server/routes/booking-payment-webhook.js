/* Codex: finalize the reserved booking after verification, or release it on provider expiry. */
import { bodyLimit } from 'hono/body-limit';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { uuid } from '../lib/http.js';
import { hashPin } from '../lib/pin.js';
import { newPin } from '../lib/pricing.js';
import { signedStripeEvent } from '../lib/stripe-checkout.js';
import { exactBaht } from '../../src/data/baht.js';
import { queueDeliver } from '../pms/queue.js';
import { queueBookingMail, queueTeamMail } from './customer.js';

async function releasePending(tx, id, reason) {
  await tx`update booking.bookings set status='cancelled',cancelled_at=now(),cancelled_by='platform',
    cancel_reason=${reason},cancel_fee=0 where id=${id}`;
  await tx`select booking.release_inventory(${id})`;
}

/* The money arrived after the pick-up time (a bank transfer or a wallet that settles late): there is no booking left to
   confirm, so it is cancelled with no fee, and the traveller has paid for nothing. They are told by email and on the bell that
   it goes back; the shop is not, it never heard of a booking still waiting for its payment. The team finds it in the
   history and on คืนเงินและโอนให้ร้าน, which lists every paid booking that was cancelled. The refund itself is made there by
   two people, never here (docs/FINANCE-PLAN.md). */
async function releasePaidLate(tx, booking) {
  const code = 'payment_received_after_pickup', amount = Number(booking.amount);
  await releasePending(tx, booking.id, code);
  const after = { status: 'cancelled', cancelFee: 0, reasonCode: code, paid: amount };
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
    values (${booking.shopId}, ${booking.id}, 'cancelled', 'system', ${tx.json({ status: booking.status })}, ${tx.json(after)})`;
  const [b] = await tx`select ref_no, customer_id, (select language from core.users where id = customer_id) as language from booking.bookings where id = ${booking.id}`;
  const en = b.language === 'en', baht = exactBaht(amount / 100);
  await tx`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
    values (${booking.shopId}, 'booking.paid_late', 'booking.bookings', ${booking.id}::text, 'risky', ${tx.json({ status: booking.status })}, ${tx.json(after)},
            ${`เงิน ${baht} ของการจอง ${b.refNo} เข้าหลังเวลารับรถ ระบบยกเลิกการจองแล้ว ต้องคืนเงินลูกค้าที่หน้า คืนเงินและโอนให้ร้าน`}, 'worker:payments')`;
  await queueTeamMail(tx, 'cancelled', booking.id, { shop: false, cancelFee: 0, paidLate: true, refund: amount });
  await tx`insert into core.notifications (user_id, kind, title, body, link)
    values (${b.customerId}, 'booking', ${en ? 'Booking cancelled: your payment arrived after the pick-up time' : 'การจองถูกยกเลิก เพราะเงินเข้าหลังเวลารับรถ'},
            ${en ? `${b.refNo} · We will refund ${baht} in full` : `${b.refNo} · ทีมงานจะคืนเงิน ${baht} เต็มจำนวน`}, ${`#/trips/${b.refNo}`})`;
}

/* A checkout link is never shown before its session is stored. Unbound holds can expire locally. */
export async function expireUnboundBookingHolds(worker) {
  const rows = await worker`select b.id,b.customer_id from pay.booking_checkouts p join booking.bookings b on b.id=p.booking_id
    where b.status='awaiting_payment' and p.session_id is null and p.expires_at <= extract(epoch from now()) limit 100`;
  for (const row of rows) await withCtx(worker, {userId:row.customerId}, async (tx) => {
    const [booking] = await tx`select status from booking.bookings where id=${row.id} for update`;
    const [payment] = await tx`select session_id from pay.booking_checkouts where booking_id=${row.id}`;
    if (booking?.status === 'awaiting_payment' && !payment?.sessionId) await releasePending(tx,row.id,'checkout_expired');
  });
}

export function mountBookingPaymentWebhook(app, { worker, env, onQueued }) {
  app.post('/api/webhooks/stripe-bookings', bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
    const mode = env.STRIPE_BOOKING_MODE, secret = env.STRIPE_BOOKING_WEBHOOK_SECRET;
    if (!secret || !['test','live'].includes(mode)) fail(503, 'payments_not_ready');
    const event = signedStripeEvent(Buffer.from(await c.req.arrayBuffer()), c.req.header('stripe-signature'), secret);
    if (!event || event.livemode !== (mode === 'live')) fail(400, 'stripe_event_invalid');
    const session = event.data?.object;
    const parsed = uuid.safeParse(session?.metadata?.easy_rent_booking_checkout);
    if (!parsed.success || session.object !== 'checkout.session') return c.json({ ok: true });
    const expired = event.type === 'checkout.session.expired' && session.status === 'expired';
    const paid = event.type === 'checkout.session.completed' && session.mode === 'payment' && session.payment_status === 'paid';
    if (!expired && !paid) return c.json({ ok: true });
    const [target] = await worker`select customer_id from booking.bookings where id=${parsed.data}`;
    if (!target) fail(409, 'checkout_pending');
    await withCtx(worker, { userId: target.customerId }, async (tx) => {
      const [booking] = await tx`
        select b.id,b.status,b.shop_id,b.pick_at,p.amount,p.session_id,p.payment_intent
        from booking.bookings b join pay.booking_checkouts p on p.booking_id=b.id
        where b.id=${parsed.data} for update of b`;
      if (!booking || booking.sessionId !== session.id) fail(409, 'checkout_pending');
      if (booking.paymentIntent) return;
      if (booking.status !== 'awaiting_payment') {
        if (expired && booking.status === 'cancelled') return;
        fail(409, 'booking_payment_state');
      }
      if (expired) {
        await releasePending(tx,booking.id,'checkout_expired');
        return;
      }
      if (session.currency !== 'thb' || session.amount_total !== booking.amount
          || !/^pi_[A-Za-z0-9_]+$/.test(session.payment_intent || '')) fail(409, 'checkout_amount_mismatch');
      await tx`update pay.booking_checkouts set payment_intent=${session.payment_intent}, paid_at=now() where booking_id=${booking.id}`;
      if (new Date(booking.pickAt).getTime() <= Date.now()) {
        await releasePaidLate(tx, booking);
        return;
      }
      const pin = newPin();
      await tx`update booking.bookings set status='confirmed', pin_hash=${hashPin(pin)} where id=${booking.id}`;
      await tx`insert into booking.booking_events(shop_id,booking_id,kind,actor_type,after)
        values (${booking.shopId},${booking.id},'payment_confirmed','system',${tx.json({ amount: booking.amount })})`;
      await queueDeliver(tx, booking.id);
      await queueBookingMail(tx, 'confirmed', booking.id, { pin });
    });
    onQueued();
    return c.json({ ok: true });
  });
}
