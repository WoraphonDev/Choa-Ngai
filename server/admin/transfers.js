/* หลังบ้าน › โอนคืนเอง (KickRent spec 3.15; 0148): refunds the provider can no longer send back, transferred by the team to the account the traveller gave.
   Admins alone. The database decides each step on the row as it is then (pay.hand_state): the page shows, it does not judge.
     GET  /money/transfers ? done=1               → { owner: { set, me }, from, need, total, items: [{ send, state, amount, why, ref, shop, since, askedSteps, bookedName,
              account: { id, kind, name, bank, country, last4, nameMatch, since, readyAt }, by: [{ name, at }], mine, failed: [{ at, reason, bounced }] }] }
              state: account (the traveller has not given one) · wait (24 hours from when it was given) · approve · transfer · held (disputed, or money moved at the
              provider) · no_booking. nameMatch false: another language, compare it with bookedName.
              done=1: the last 100 that were transferred, with transfer: { id, bankRef, at, by, reason }
     POST /money/payout-accounts/:id/open         → { number, swift, address, name, bank, country }. In the history each time it is opened
     POST /approvals { items: [{ id, amount, account }], reason }      an admin who is not the owner says yes → status 'transfer' once two have, else 'approve'
     POST /approvals/ask, /approvals/alone        the owner, the same items (approvals.js)
     POST /money/transfers/:send/done             multipart: data { account, amount, bankRef, at, reason }, file (the bank's slip: PDF, JPEG or PNG) → { transfer, state }
              422 slip_needed · 409 not_approved | bank_ref_used | account_changed | transfer_time | not_waiting | items_changed
     GET /money/transfers also has twice: [{ transfer, amount, ref, shop, at, refund, heardAt }]: transferred, and then the provider said that its own refund went through.
              The traveller may have it twice: a person asks for it back, and then
     POST /money/transfers/twice/:transfer/done   { reason }           seen to. No money moves
     POST /money/transfers/:send/failed           { account, reason }  the bank would not take it, or it came back after it was written down as done → { state: 'account' }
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
import { openAccount, payoutKey } from '../pay/payout-secret.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const DoneIn = z.object({ account: uuid, amount: z.number().int().min(1), bankRef: z.string().trim().transform((s) => s.replace(/\s/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9-]{4,60}$/, 'bank_ref')), at: z.string().datetime({ offset: true }), reason });

export function mountTransfers(r, { db, as: once, audit, storage, adminOnly, adminRisky, env = process.env }) {
  const as = (...a) => again(() => once(...a)), state = async (tx, id) => (await tx`select pay.hand_state(${id}) as s`)[0].s;
  r.get('/money/transfers', (c) => {
    adminOnly(c); c.header('cache-control', 'no-store');
    const done = c.req.query('done') === '1';
    return as(db, c, async (tx) => {
      const [o] = await tx`select user_id from core.owner_now()`, [{ from }] = await tx`select core.approves_from(${c.get('userId')}) as "from"`;   // when this one may approve (approvals.js)
      const rows = await tx`select s.id as send, x.state, s.amount, s.stop_reason as why, s.manual_at as since, b.ref_no as ref, sh.name_th as shop, g.first_name || ' ' || g.last_name as booked_name,
          (select coalesce(array_agg(n.step order by n.step), '{}') from pay.payout_nudges n where n.booking_id = pay.payout_home(s.booking_id) and n.since >= s.manual_at) as asked_steps,
          case when a.id is not null then json_build_object('id', a.id, 'kind', a.kind, 'name', a.holder_name, 'bank', a.bank_name, 'country', a.country, 'last4', a.last4, 'nameMatch', a.name_match, 'since', a.created_at, 'readyAt', a.created_at + interval '24 hours') end as account,
          coalesce((select json_agg(json_build_object('name', u.display_name, 'at', h.created_at) order by h.created_at) from pay.hand_approvals h join core.users u on u.id = h.user_id
             join core.platform_staff p on p.user_id = h.user_id and p.role = 'admin' and p.archived_at is null and p.admin_since = h.admin_since where h.send_id = s.id and h.account_id = a.id and h.amount = s.amount), '[]') as by,
          exists (select 1 from pay.hand_approvals h where h.send_id = s.id and h.account_id = a.id and h.user_id = ${c.get('userId')}) as mine,
          coalesce((select json_agg(json_build_object('at', coalesce(f.bounced_at, f.created_at), 'reason', coalesce(f.bounce_reason, f.reason), 'bounced', f.bounced_at is not null) order by f.created_at) from pay.hand_transfers f where f.send_id = s.id and (f.status = 'failed' or f.bounced_at is not null)), '[]') as failed
          ${done ? tx`, json_build_object('id', t.id, 'bankRef', t.bank_ref, 'at', t.transferred_at, 'by', tu.display_name, 'reason', t.reason) as transfer` : tx``}
        from pay.fee_refund_sends s cross join lateral (select pay.hand_state(s.id) as state) x left join booking.bookings b on b.id = s.booking_id left join shop.shops sh on sh.id = b.shop_id left join booking.booking_guests g on g.booking_id = pay.payout_home(s.booking_id)
          ${done ? tx`join pay.hand_transfers t on t.send_id = s.id and t.status = 'done' and t.bounced_at is null left join core.users tu on tu.id = t.created_by left join pay.payout_accounts a on a.id = t.account_id where s.status = 'transferred' order by t.transferred_at desc, s.id limit 100`
            : tx`left join pay.payout_accounts a on a.id = pay.hand_account(s.id) where s.status = 'manual' and x.state is not null order by s.manual_at, s.id limit 200`}`;
      const [{ n, total }] = await tx`select count(*)::int as n, coalesce(sum(s.amount), 0) as total from pay.fee_refund_sends s where s.status = 'manual' and s.stop_reason is distinct from 'closed'`;
      const twice = await tx`select t.id as transfer, t.amount, b.ref_no as ref, sh.name_th as shop, t.transferred_at as at, t.twice_refund as refund, t.twice_at as heard_at from pay.hand_transfers t join pay.fee_refund_sends s on s.id = t.send_id
          left join booking.bookings b on b.id = s.booking_id left join shop.shops sh on sh.id = b.shop_id where t.twice_at is not null and t.twice_done_at is null order by t.twice_at`;
      return c.json({ owner: { set: !!o, me: o?.userId === c.get('userId') }, from: from > new Date() ? from : null, need: 2, total: { count: n, amount: Number(total) }, items: rows, twice });
    });
  });

  r.post('/money/payout-accounts/:id/open', async (c) => {
    adminRisky(c); c.header('cache-control', 'no-store');
    const id = parse(uuid, c.req.param('id')), key = payoutKey(env);
    if (!key) fail(503, 'payout_off');
    return as(db, c, async (tx) => {
      const [{ sealed }] = await tx`select pay.open_payout_account(${id}) as sealed`, [a] = await tx`select holder_name as name, bank_name as bank, country, last4 from pay.payout_accounts where id = ${id}`;
      let x; try { x = openAccount(sealed, key); } catch { fail(409, 'account_unreadable'); }   // sealed with another key: the traveller gives it again
      if (x.number.slice(-4) !== a.last4) fail(409, 'account_unreadable');
      return c.json({ number: x.number, swift: x.swift, address: x.address, name: a.name, bank: a.bank, country: a.country });
    });
  });

  r.post('/money/transfers/:send/done', bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    adminRisky(c);
    const send = parse(uuid, c.req.param('send')), form = await c.req.parseBody().catch(() => fail(400, 'bad_form')), f = form.file;
    let data; try { data = JSON.parse(String(form.data ?? '')); } catch { fail(400, 'bad_form'); }
    if (JSON.stringify(data).includes('\\u0000')) fail(422, 'invalid_text');
    const x = parse(DoneIn, data);
    if (!f || typeof f === 'string' || !f.size) fail(422, 'slip_needed');
    if (f.size > MAX_DOC) fail(413, 'file_too_large');
    const doc = await cleanDocument(Buffer.from(await f.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_a_document')), key = `private/slips/${send}/${randomUUID()}.${doc.ext}`;
    await storage.put(key, doc.bytes);   // before the row that names it: a row without its file could not be proved
    try {
      return await as(db, c, async (tx) => { const [{ id }] = await tx`select pay.record_transfer(${send}, ${x.account}, ${x.amount}, ${x.bankRef}, ${x.at}::timestamptz, ${key}, ${doc.sha256}, ${x.reason}) as id`; return c.json({ transfer: id, state: await state(tx, send) }); });
    } catch (e) { await storage.remove(key).catch(() => {}); throw e; }
  });

  r.post('/money/transfers/twice/:id/done', async (c) => {
    adminRisky(c);
    const id = parse(uuid, c.req.param('id')), x = parse(z.object({ reason }), await body(c));
    return as(db, c, async (tx) => { await tx`select pay.twice_done(${id}, ${x.reason})`; return c.json({ transfer: id, status: 'done' }); });
  });

  r.post('/money/transfers/:send/failed', async (c) => {
    adminRisky(c);
    const send = parse(uuid, c.req.param('send')), x = parse(z.object({ account: uuid, reason }), await body(c));
    return as(db, c, async (tx) => { await tx`select pay.transfer_failed(${send}, ${x.account}, ${x.reason})`; return c.json({ state: await state(tx, send) }); });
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
