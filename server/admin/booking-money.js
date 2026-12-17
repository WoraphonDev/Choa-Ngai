/* Codex: two distinct admins approve the exact refund or Connect transfer before sending.
   Cancelled → refund to the customer less the cancel fee; returned or no-show → transfer to the shop less the commission. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { weeklyBookingTransfers } from '../lib/weekly-booking-transfers.js';
import { stripeClientConfig } from '../lib/stripe-checkout.js';

const retryMs = 20 * 3600000;

async function stripeRequest(config, path, { params, key, request }) {
  let object;
  try {
    const response = await request('https://api.stripe.com/v1/' + path, {
      method: params ? 'POST' : 'GET', body: params && new URLSearchParams(params),
      headers: { Authorization: 'Bearer ' + config.key, ...(key ? { 'Idempotency-Key': key } : {}) },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) fail(502, 'stripe_money_unconfirmed');
    object = await response.json();
  } catch {
    fail(502, 'stripe_money_unconfirmed');
  }
  if (object.livemode !== (config.mode === 'live')) fail(502, 'stripe_money_unconfirmed');
  return object;
}

export function mountBookingMoney(r, { db, as, audit, adminOnly, env = process.env, stripeFetch = fetch }) {
  const note = (tx, c, shopId, id, action, after, why) => audit(tx, c, {
    shopId, action, entityType: 'pay.booking_money_operations', entityId: id, after, why, risky: true,
  });
  r.get('/weekly-booking-transfers', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => c.json(await weeklyBookingTransfers(tx, c.req.query())));
  });

  // Codex: this action only retrieves and confirms a previously sent provider object.
  r.post('/booking-money/:id/reconcile', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id')).toLowerCase();
    const { providerId } = parse(z.object({ providerId: z.string().trim().regex(/^(re|tr)_[A-Za-z0-9_]{1,90}$/) }), await body(c));
    const config = stripeClientConfig(env, 'STRIPE_BOOKING_MONEY_KEY', 'STRIPE_BOOKING_MODE');
    if (!config) fail(503, 'booking_money_lookup_disabled');
    const [op] = await db`select o.*,p.payment_intent,p.destination,b.shop_id
      from pay.booking_money_operations o join pay.booking_checkouts p on p.booking_id=o.booking_id
      join booking.bookings b on b.id=o.booking_id where o.id=${id}`;
    if (!op?.firstSentAt || !op.approvedBy || (op.providerId && op.providerId !== providerId)) fail(409, 'booking_money_lookup_mismatch');
    const refund = op.kind === 'refund';
    if (!providerId.startsWith(refund ? 're_' : 'tr_')) fail(409, 'booking_money_lookup_mismatch');
    const obj = await stripeRequest(config, (refund ? 'refunds/' : 'transfers/') + providerId, { request: stripeFetch });
    if (obj.id !== providerId || obj.currency !== 'thb' || obj.amount !== op.amount
        || obj.metadata?.easy_rent_operation !== id
        || (refund ? obj.payment_intent !== op.paymentIntent : obj.destination !== op.destination)) fail(409, 'booking_money_lookup_mismatch');
    if (!refund) {
      const payment = await stripeRequest(config, 'payment_intents/' + encodeURIComponent(op.paymentIntent), { request: stripeFetch });
      if (payment.id !== op.paymentIntent || !payment.latest_charge || payment.latest_charge !== obj.source_transaction) {
        fail(409, 'booking_money_lookup_mismatch');
      }
    }
    const reversed = refund ? 0 : obj.amount_reversed;
    if (!Number.isSafeInteger(reversed) || reversed < 0 || reversed > op.amount) fail(409, 'booking_money_lookup_mismatch');
    const status = refund ? obj.status === 'succeeded' ? 'succeeded' : ['failed', 'canceled'].includes(obj.status) ? 'failed' : 'pending' : 'succeeded';
    return as(db, c, async (tx) => {
      // Serialize verification with recording the send result. Never attach a second provider ID.
      const [current] = await tx`select provider_id, provider_status, reversed_amount
        from pay.booking_money_operations where id=${id} for update`;
      if ((current.providerId && current.providerId !== providerId) || reversed < current.reversedAmount
          || (['succeeded', 'failed'].includes(current.providerStatus) && status !== current.providerStatus)) fail(409, 'booking_money_lookup_mismatch');
      const [used] = await tx`select id from pay.booking_money_operations where provider_id=${providerId} and id<>${id}`;
      if (used) fail(409, 'booking_money_lookup_mismatch');
      await tx`update pay.booking_money_operations set provider_id=${providerId},provider_status=${status},
        reconciled_at=now(),reversed_amount=${reversed} where id=${id}`;
      await note(tx, c, op.shopId, id, 'booking_money.reconcile', { providerId, status, reversed }, 'ตรวจรายการเดิมกับ Stripe');
      return c.json({ providerId, status, reversed });
    });
  });
  r.get('/booking-money', (c) => {
    adminOnly(c);
    const { offset, filter } = parse(z.object({
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
      filter: z.enum(['all', 'reconcile', 'no_show']).default('all'),
    }), c.req.query());
    return as(db, c, async (tx) => {
      const rows = await tx`select b.id as booking_id,b.ref_no,b.status,s.name_th,p.amount,
        o.id,o.kind,o.amount as operation_amount,o.created_by,o.approved_by,o.provider_id,o.provider_status,o.first_sent_at,o.reconciled_at,o.reversed_amount,
        coalesce(o.first_sent_at + ${retryMs}::bigint * interval '1 millisecond' > now(),false) as within_retry_window
        from pay.booking_checkouts p join booking.bookings b on b.id=p.booking_id join shop.shops s on s.id=b.shop_id
        left join pay.booking_money_operations o on o.booking_id=b.id
        where p.paid_at is not null and b.status in ('cancelled','returned','no_show')
          and (${filter} = 'all' or (${filter} = 'no_show' and b.status = 'no_show') or
            (${filter} = 'reconcile' and o.first_sent_at is not null and
              (o.provider_status is distinct from 'succeeded' or o.reversed_amount > 0)))
        order by p.paid_at desc,b.id limit 51 offset ${offset}`;
      return c.json({ rows: rows.slice(0,50), hasMore: rows.length > 50, actor: c.get('userId') });
    });
  });
  r.post('/booking-money/:bookingId', async (c) => {
    adminOnly(c);
    const bookingId = parse(uuid,c.req.param('bookingId'));
    const { reason } = parse(z.object({ reason:z.string().trim().min(5).max(300) }),await body(c));
    return as(db,c,async (tx) => {
      const [booking] = await tx`select b.status,b.shop_id,b.commission_amount,b.cancel_fee,p.amount
        from booking.bookings b join pay.booking_checkouts p on p.booking_id=b.id
        where b.id=${bookingId} and p.payment_intent is not null`;
      // A no-show is settled like a return: the shop keeps what was paid, less the commission.
      if (!booking || !['cancelled','returned','no_show'].includes(booking.status)) fail(409,'booking_money_not_ready');
      const kind = booking.status === 'cancelled' ? 'refund' : 'transfer';
      const amount = booking.amount - (kind === 'refund' ? (booking.cancelFee || 0) : booking.commissionAmount);
      if (amount <= 0) fail(409,'booking_money_empty');
      const [row] = await tx`insert into pay.booking_money_operations(booking_id,kind,amount,created_by,reason)
        values (${bookingId},${kind},${amount},${c.get('userId')},${reason})
        on conflict (booking_id) do nothing returning id`;
      if (!row) fail(409,'booking_money_exists');
      await note(tx,c,booking.shopId,row.id,'booking_money.create',{kind,amount},reason);
      return c.json(row,201);
    });
  });
  r.post('/booking-money/:id/approve', (c) => {
    adminOnly(c);
    const id = parse(uuid,c.req.param('id'));
    return as(db,c,async (tx) => {
      const [row] = await tx`update pay.booking_money_operations set approved_by=${c.get('userId')}, approved_at=now()
        where id=${id} and created_by<>${c.get('userId')} and approved_by is null returning booking_id,kind,amount`;
      if (!row) fail(409,'independent_approval_required');
      const [booking] = await tx`select shop_id from booking.bookings where id=${row.bookingId}`;
      await note(tx,c,booking.shopId,id,'booking_money.approve',{kind:row.kind,amount:row.amount},'อนุมัติรายการ');
      return c.json({ok:true});
    });
  });
  r.post('/booking-money/:id/send', async (c) => {
    adminOnly(c);
    const id = parse(uuid,c.req.param('id')).toLowerCase();
    const config = stripeClientConfig(env,'STRIPE_BOOKING_MONEY_KEY','STRIPE_BOOKING_MODE');
    if (!config || env.BOOKING_MONEY_SEND !== 'on') fail(503,'booking_money_disabled');
    // Commit the first-send timestamp before the network call. Retries reuse the same provider key.
    const op = await as(db,c,async (tx) => {
      const [row] = await tx`select o.*,p.payment_intent,p.destination,p.amount as collected,b.shop_id,b.status,b.commission_amount,b.cancel_fee
        from pay.booking_money_operations o join pay.booking_checkouts p on p.booking_id=o.booking_id
        join booking.bookings b on b.id=o.booking_id where o.id=${id} for update of o`;
      if (!row || row.approvedBy !== c.get('userId') || row.approvedBy === row.createdBy) fail(409,'independent_approval_required');
      if (row.providerId) return row;
      const refund = row.kind === 'refund';
      if (!(refund ? ['cancelled'] : ['returned','no_show']).includes(row.status)
          || row.amount !== row.collected - (refund ? (row.cancelFee || 0) : row.commissionAmount)) fail(409,'booking_money_changed');
      if (row.firstSentAt && Date.now() - new Date(row.firstSentAt).getTime() > retryMs) fail(409,'booking_money_reconcile');
      if (!row.firstSentAt) {
        await tx`update pay.booking_money_operations set first_sent_at=now() where id=${id}`;
        await note(tx,c,row.shopId,id,'booking_money.send',{kind:row.kind,amount:row.amount},'ส่งรายการให้ผู้ให้บริการ');
      }
      return row;
    });
    if (op.providerId && op.providerStatus !== 'pending') return c.json({providerId:op.providerId,status:op.providerStatus});
    let result;
    if (op.providerId) {
      result = await stripeRequest(config,`refunds/${encodeURIComponent(op.providerId)}`,{request:stripeFetch});
    } else if (op.kind === 'refund') {
      result = await stripeRequest(config,'refunds',{request:stripeFetch,key:`easy-rent-booking-refund-${id}`,
        params:{payment_intent:op.paymentIntent,amount:op.amount,'metadata[easy_rent_operation]':id}});
    } else {
      const payment = await stripeRequest(config,`payment_intents/${encodeURIComponent(op.paymentIntent)}`,{request:stripeFetch});
      if (payment.id !== op.paymentIntent || payment.status !== 'succeeded' || payment.amount_received !== op.collected
           || payment.currency !== 'thb' || !/^ch_[A-Za-z0-9_]+$/.test(payment.latest_charge || '')) fail(409,'booking_money_changed');
      result = await stripeRequest(config,'transfers',{request:stripeFetch,key:`easy-rent-booking-transfer-${id}`,
        params:{amount:op.amount,currency:'thb',destination:op.destination,source_transaction:payment.latest_charge,'metadata[easy_rent_operation]':id}});
    }
    const refund = op.kind === 'refund';
    const validRef = (refund ? /^re_[A-Za-z0-9_]+$/ : /^tr_[A-Za-z0-9_]+$/).test(result.id || '');
    if (!validRef || result.amount !== op.amount || result.currency !== 'thb'
      || (refund ? result.payment_intent !== op.paymentIntent : result.destination !== op.destination)) fail(502,'stripe_money_unconfirmed');
    const status = refund ? result.status === 'succeeded' ? 'succeeded' : ['failed','canceled'].includes(result.status) ? 'failed' : 'pending' : 'succeeded';
    return as(db,c,async (tx) => {
      const [saved] = await tx`update pay.booking_money_operations set provider_id=${result.id},provider_status=${status}
        where id=${id} and (provider_id is null or (provider_id=${result.id} and provider_status='pending' and provider_status<>${status}))
        returning provider_id,provider_status`;
      if (saved) await note(tx,c,op.shopId,id,'booking_money.result',{providerId:result.id,status},'ผลจากผู้ให้บริการ');
      const [current] = saved ? [saved] : await tx`select provider_id,provider_status from pay.booking_money_operations where id=${id}`;
      return c.json({providerId:current.providerId,status:current.providerStatus});
    });
  });
}
