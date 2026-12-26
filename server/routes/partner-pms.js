/* จัดการร้าน › เชื่อมต่อ PMS, and the shop's answer to an overbooking. The shop's staff set the link up here (as
   themselves, under RLS); talking to the PMS is done by the worker (server/pms/engine.js), so the API key never goes back
   to the browser: it is sealed (server/pms/secrets.js) before it is stored, and only its last 4 characters are shown.
   Mounted inside partnerRoutes, so the X-Shop-Id check and asShop are the same. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, day, parse, ref, uuid } from '../lib/http.js';
import { diffDays } from '../lib/pricing.js';
import { bookingDetail, queueBookingMail } from './customer.js';
import { forShop } from '../lib/contact.js';
import { seal, open, newWebhookSecret, verify } from '../pms/secrets.js';
import { checkPmsUrl, UnsafeUrl } from '../pms/guard.js';
import { needFresh } from '../lib/reauth.js';
import { cancelForShop } from '../lib/cancel.js';
import { notifyShopSide } from '../lib/notify.js';
import { createPmsClient, MOCK_KEY } from '../pms/client.js';
import { pmsOpen } from '../lib/switches.js';
import { hideContacts } from '../lib/shop-text.js';

const MOCK_URL = 'mock://demo';

/* what went wrong with a PMS, as a code the shop's page can say in its own words. The PMS's own message stays on
   the server: it can carry its address, internal names or a stack, and it is not ours to show. */
export const pmsProblem = (e) => (e?.status === 401 || e?.status === 403 ? 'pms_unauthorized' : e?.code === 'timeout' ? 'pms_timeout'
  : e?.code === 'network' ? 'pms_unreachable' : e?.code === 'not_connected' ? 'not_connected' : e?.code === 'private_address' ? 'private_address' : 'pms_failed');

export function pmsRoutes(r, { asShop, audit, pms, siteUrl = '', onQueued = () => {} }) {
  const ready = () => pms || fail(503, 'pms_off');
  const role = async (tx) => (await tx`select app.shop_role() as role`)[0].role;
  const manager = async (tx) => { if (!['owner', 'manager'].includes(await role(tx))) fail(403, 'owner_only'); };
  const conn = async (tx, c) => (await tx`select * from pms.connections where shop_id = ${c.get('shopId')}`)[0] ?? null;
  const hookUrl = (id) => `${siteUrl.replace(/\/+$/, '')}/api/webhooks/pms/${id}`;

  /* closed for every shop (lib/switches.js): no page, no link made, tested, synced or mapped. The calendar page asks for the
     PMS's bikes first and draws the shop's own when there are none, so that one answers empty. Overbookings already open
     are settled as before (POST /bookings/:ref/overbooking below) */
  const whenOpen = (c, next) => (pmsOpen() ? next() : c.req.path.endsWith('/pms/calendar') ? c.json({ units: [], reservations: [] }) : fail(409, 'pms_closed'));
  r.use('/pms', whenOpen); r.use('/pms/*', whenOpen);

  /** what the page shows: the link (no key), the units and how they map, the lines to map to, the latest log */
  r.get('/pms', (c) => asShop(c, async (tx) => {
    const x = await conn(tx, c);
    const isManager = ['owner', 'manager'].includes(await role(tx));
    const [lines, models] = await Promise.all([
      tx`select f.id, m.code as model, m.name as model_name, f.units, f.source from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
         where f.shop_id = ${c.get('shopId')} and f.archived_at is null order by m.name`,
      tx`select m.code, m.name, t.code as type, m.engine_cc from catalog.bike_models m join catalog.bike_types t on t.id = m.bike_type_id
         where m.archived_at is null order by m.name`,
    ]);
    if (!x || x.archivedAt) return c.json({ connection: null, units: [], logs: [], lines, models, canManage: isManager });
    const [units, logs] = await Promise.all([
      tx`select u.id, u.external_id, u.name, u.model_name, u.bike_type, u.engine_cc, u.rate, u.status, u.mapping_mode, m.code as model, u.row_version
         from pms.units u left join shop.fleet_lines f on f.id = u.fleet_line_id left join catalog.bike_models m on m.id = f.bike_model_id
         where u.connection_id = ${x.id} and u.archived_at is null order by u.external_id`,
      tx`select level, message, created_at from pms.sync_logs where connection_id = ${x.id} order by id desc limit 60`,
    ]);
    return c.json({
      connection: { id: x.id, kind: x.kind, baseUrl: x.kind === 'mock' ? null : x.baseUrl, apiKeyHint: x.apiKeyHint, status: x.status, lastError: x.lastError,
        lastSyncAt: x.lastSyncAt, lastPullAt: x.lastPullAt, connectedAt: x.connectedAt, pullIntervalMinutes: x.pullIntervalMinutes, priceSource: x.priceSource,
        propertyName: x.propertyName, webhookUrl: hookUrl(x.id), webhookSecret: isManager ? open(x.webhookSecretRef) : null },
      units, logs, lines, models, canManage: isManager,
    });
  }));

  const LinkIn = z.object({
    kind: z.enum(['mock', 'rest']),
    baseUrl: z.string().trim().max(300).optional(),
    apiKey: z.string().trim().min(4).max(300).optional(),
    pullIntervalMinutes: z.union([z.literal(0), z.literal(1), z.literal(5), z.literal(15)]).default(5),
    priceSource: z.enum(['pms', 'chounngang']).default('pms'),
  });
  /** the address is safe and the PMS answers with this key → { baseUrl, apiKey, property } */
  async function check(input, old) {
    const p = ready();
    if (input.kind === 'mock') {
      if (!p.hasMock) fail(422, 'mock_off');   // production has no pretend PMS
      const h = await p.clientOf({ kind: 'mock' }).health();
      return { baseUrl: MOCK_URL, apiKey: MOCK_KEY, property: h.property };
    }
    const baseUrl = input.baseUrl || (old?.kind === 'rest' ? old.baseUrl : null);
    const apiKey = input.apiKey || (old?.kind === 'rest' && baseUrl === old.baseUrl ? open(old.apiKeyRef) : null);
    if (!baseUrl) fail(422, 'base_url_required');
    if (!apiKey) fail(422, 'api_key_required');
    try { await checkPmsUrl(baseUrl); } catch (e) { if (e instanceof UnsafeUrl) fail(422, e.code); throw e; }
    try {
      const h = await createPmsClient({ kind: 'rest', baseUrl, apiKey }, { retries: 0, timeout: 8000 }).health();
      return { baseUrl, apiKey, property: h?.property };
    } catch (e) {
      const code = pmsProblem(e);
      fail(422, code === 'pms_failed' ? 'pms_unreachable' : code, { status: e.status || null });
    }
  }

  /** try the address and key without saving them */
  r.post('/pms/test', async (c) => {
    const input = parse(LinkIn, await body(c));
    /* the server calls the address typed: a manager who signed in a few minutes ago, as for saving it (QA M6) */
    const old = await asShop(c, async (tx) => { await manager(tx); if (input.kind !== 'mock') needFresh(c); return conn(tx, c); });
    const ok = await check(input, old);
    return c.json({ ok: true, property: ok.property ?? null });
  });

  /** connect, or change the link: checked first, then saved, then the first sync */
  r.put('/pms', async (c) => {
    const input = parse(LinkIn, await body(c));
    const old = await asShop(c, async (tx) => { await manager(tx); return conn(tx, c); });
    if (input.kind !== 'mock') needFresh(c);   // a real PMS receives every booking's guest details: confirm it is you (the demo needs no address)
    const ok = await check(input, old);
    const saved = await asShop(c, async (tx) => {
      const keep = old && !old.archivedAt && old.kind === input.kind && (input.kind === 'mock' || ok.baseUrl === old.baseUrl);
      const fields = { kind: input.kind, baseUrl: ok.baseUrl, apiKeyRef: seal(ok.apiKey), apiKeyHint: input.kind === 'mock' ? null : ok.apiKey.slice(-4),
        pullIntervalMinutes: input.pullIntervalMinutes, priceSource: input.priceSource, status: 'connected', connectedAt: keep ? old.connectedAt : new Date(),
        webhookSecretRef: old?.webhookSecretRef ?? seal(newWebhookSecret()) };
      const [row] = old
        ? await tx`update pms.connections set ${tx({ ...fields, archivedAt: null, lastError: null, ...(keep ? {} : { eventCursor: null }) })} where id = ${old.id} returning id`
        : await tx`insert into pms.connections ${tx({ shopId: c.get('shopId'), ...fields })} returning id`;
      await audit(tx, c, old && !old.archivedAt ? 'pms.update' : 'pms.connect', 'pms.connections', row.id,
        old ? { kind: old.kind, baseUrl: old.baseUrl, priceSource: old.priceSource } : null, { kind: input.kind, baseUrl: ok.baseUrl, priceSource: input.priceSource });
      return row;
    });
    const sync = await pms.sync(c.get('shopId')).catch((e) => ({ error: pmsProblem(e) }));
    return c.json({ id: saved.id, property: ok.property ?? null, sync });
  });

  /** stop: the bikes stay on sale with the numbers they have, and the shop runs them by hand again */
  r.delete('/pms', (c) => asShop(c, async (tx) => {
    await manager(tx);
    needFresh(c);   // bookings stop reaching the shop's own system: confirm it is you
    const x = await conn(tx, c);
    if (!x || x.archivedAt) fail(404, 'not_connected');
    await tx`update pms.connections set status = 'disconnected', archived_at = now() where id = ${x.id}`;
    await tx`update shop.inventory_days i set units_blocked = 0 from shop.fleet_lines f
             where i.fleet_line_id = f.id and f.shop_id = ${c.get('shopId')} and f.source = 'pms' and i.day >= current_date`;
    await tx`update shop.fleet_lines set source = 'manual' where shop_id = ${c.get('shopId')} and source = 'pms'`;
    await audit(tx, c, 'pms.disconnect', 'pms.connections', x.id, { kind: x.kind }, null);
    return c.json({ ok: true });
  }));

  r.post('/pms/sync', async (c) => {
    ready();
    /* it rewrites the bike counts from the PMS: the owner's or a manager's, like connecting it (QA L9) */
    await asShop(c, async (tx) => { await manager(tx); if (!(await conn(tx, c))) fail(404, 'not_connected'); });
    try { return c.json(await pms.sync(c.get('shopId'))); }
    catch (e) { fail(502, 'pms_failed', { reason: pmsProblem(e), status: e.status || null }); }
  });

  /** a unit sold as another model, or not sold at all ('auto' = by its model name again) */
  const MapIn = z.object({ mode: z.enum(['auto', 'manual', 'ignore']), model: z.string().max(30).optional() });
  r.put('/pms/units/:id', async (c) => {
    ready();
    const input = parse(MapIn, await body(c));
    const id = parse(uuid, c.req.param('id'));
    await asShop(c, async (tx) => {
      await manager(tx);
      const [u] = await tx`select id, mapping_mode, fleet_line_id from pms.units where id = ${id} and archived_at is null`;
      if (!u) fail(404, 'unknown_unit');
      let lineId = null;
      if (input.mode === 'manual') {
        if (!input.model) fail(422, 'model_required');
        const [m] = await tx`select id from catalog.bike_models where code = ${input.model} and archived_at is null`;
        if (!m) fail(404, 'unknown_model');
        [{ id: lineId }] = await tx`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day, source)
          values (${c.get('shopId')}, ${m.id}, 0, 0, 'pms')
          on conflict (shop_id, bike_model_id) do update set source = 'pms', archived_at = null, is_on_sale = true returning id`;
        await tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
                 select ${c.get('shopId')}, ${lineId}, d::date, 0 from generate_series(current_date, current_date + 365, interval '1 day') d
                 on conflict (fleet_line_id, day) do nothing`;
      }
      if (input.mode !== 'auto') await tx`update pms.units set mapping_mode = ${input.mode}, fleet_line_id = ${lineId} where id = ${id}`;
      await audit(tx, c, 'pms.map_unit', 'pms.units', id, { mode: u.mappingMode }, input);
    });
    if (input.mode === 'auto') await pms.autoMap(c.get('shopId'), id);   // by its model name again (the worker may add the line)
    else await pms.refresh(c.get('shopId'));
    return c.json({ ok: true });
  });

  /** the pretend PMS only: what happens at the counter (a walk-in, a price change, a cancel) */
  r.post('/pms/simulate', async (c) => {
    ready();
    const what = parse(z.object({ kind: z.enum(['rate', 'walkin', 'drift', 'cancel']), unit: z.string().max(60).optional() }), await body(c));
    const x = await asShop(c, async (tx) => { await manager(tx); return conn(tx, c); });
    if (!x || x.archivedAt || x.kind !== 'mock') fail(409, 'mock_only');
    const unit = what.unit || (await pms.firstUnit(c.get('shopId')));
    try { await pms.clientOf(x).simulate(what.kind, unit); } catch (e) { fail(422, 'pms_failed', { reason: pmsProblem(e), status: e.status || null }); }
    const n = await pms.pull(c.get('shopId'));   // as if the PMS had sent its webhook
    onQueued();
    return c.json({ events: n });
  });

  /** the calendar of bikes: each PMS unit's closed days and our reservations on them */
  r.get('/pms/calendar', (c) => asShop(c, async (tx) => {
    const q = parse(z.object({ from: day, to: day }), c.req.query());
    if (diffDays(q.from, q.to) < 0 || diffDays(q.from, q.to) > 62) fail(422, 'bad_range');
    const x = await conn(tx, c);
    if (!x || x.archivedAt) return c.json({ units: [], reservations: [] });
    const [units, blocks, reservations] = await Promise.all([
      tx`select u.id, u.external_id, u.name, u.status, m.code as model, m.name as model_name from pms.units u
         left join shop.fleet_lines f on f.id = u.fleet_line_id left join catalog.bike_models m on m.id = f.bike_model_id
         where u.connection_id = ${x.id} and u.archived_at is null order by m.name nulls last, u.external_id`,
      tx`select unit_id, day::text as day from pms.unit_blocks where shop_id = ${c.get('shopId')} and day between ${q.from}::date and ${q.to}::date`,
      tx`select r.unit_id, b.ref_no, b.status, (b.pick_at at time zone 'Asia/Bangkok')::date::text as from_day, (b.return_at at time zone 'Asia/Bangkok')::date::text as to_day,
                coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest
         from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id join booking.bookings b on b.id = i.booking_id
         left join booking.booking_guests g on g.booking_id = b.id
         where r.shop_id = ${c.get('shopId')} and r.status = 'sent' and b.status in ('confirmed', 'picked_up', 'returned')
           and b.pick_at < (${q.to}::date + 1) and b.return_at >= ${q.from}::date`,
    ]);
    return c.json({ units, blocks, reservations });
  }));

  /** the shop has no bike for a confirmed booking ("จัดรถให้ไม่ได้", 0093): the one way a shop ends one, the owner's or a manager's,
      signed in again, with why. Nothing is cancelled here: from now the traveller chooses another shop or their money back,
      and at the pick-up time it cancels itself (lib/cancel.js). It is an overbooking past its time, so what the
      traveller and the team have for those works for it; no PMS is asked or told */
  r.post('/bookings/:ref/cannot-supply', async (c) => {
    const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(300) }), await body(c));
    const res = await asShop(c, async (tx) => {
      await manager(tx); needFresh(c);
      const at = tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.shop_id = ${c.get('shopId')} and not b.unconfirmed`;
      await tx`select b.id from booking.bookings b where ${at} for update`;
      const b = await bookingDetail(tx, at);
      if (!b) fail(404, 'unknown_booking');
      if (b.status !== 'confirmed') fail(409, 'wrong_status', { status: b.status });
      if (b.cannotSupplyAt) fail(409, 'already_told');
      await tx`select booking.cannot_supply(${b.id}, ${reason})`;   // checks all of it again: this row is one its traveller may write too
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
               values (${b.shopId}, ${b.id}, 'cannot_supply', 'shop', ${tx.json({ status: b.status })}, ${tx.json({ cannotSupply: true, reason })})`;
      await audit(tx, c, 'booking.cannot_supply', 'booking.bookings', b.id, { cannotSupply: false }, { cannotSupply: true }, reason);
      await queueBookingMail(tx, 'cannot_supply', b.id, { bell: false, cannotSupply: true, supplyReason: hideContacts(reason) });
      await notifyShopSide(tx, 'cannot_supply', b);
      return c.json({ booking: forShop(await bookingDetail(tx, at)) });
    });
    onQueued();
    return res;
  });

  /** an overbooking settled by the shop: a bike found outside the PMS ('replaced'), or the booking cancelled with no fee ('cancel') */
  r.post('/bookings/:ref/overbooking', async (c) => {
    const how = parse(z.object({ how: z.enum(['replaced', 'cancel']), note: z.string().trim().max(300).optional() }), await body(c));
    const res = await asShop(c, async (tx) => {
      if (how.how === 'cancel') { await manager(tx); needFresh(c); }   // staff may say a bike was found; cancelling a traveller's booking is the owner's or a manager's, confirmed
      /* the row locked first: two presses at once, or a hand-over at the same moment, wait for this one and then see its
         status, so the bikes go back on sale once and a bike handed over is never cancelled (pentest round 2, H5 H6) */
      await tx`select id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))} and shop_id = ${c.get('shopId')} for update`;   // one the traveller moved or cancelled meanwhile is no longer theirs to settle
      const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.shop_id = ${c.get('shopId')}`);
      if (!b) fail(404, 'unknown_booking');
      if (b.pmsStatus !== 'conflict' || b.status !== 'confirmed') fail(409, 'not_overbooked');
      if (b.cannotSupplyAt) {   // said by the owner or a manager: taken back by one, and never cancelled by the shop itself
        await manager(tx);
        if (how.how === 'cancel') fail(409, 'traveller_chooses');
        if (b.readAt >= b.pickAt) fail(409, 'choice_over');   // it is being cancelled
      }
      if (how.how === 'replaced') {
        if (b.cannotSupplyAt) await tx`select booking.supply_again(${b.id})`;
        else await tx`update booking.bookings set pms_status = 'resolved' where id = ${b.id}`;
        await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
                 values (${b.shopId}, ${b.id}, 'conflict_settled', 'shop', ${tx.json({ pmsStatus: 'conflict' })}, ${tx.json({ pmsStatus: 'resolved', how: 'replaced', note: how.note ?? null })})`;
        if (b.overbookingEscalatedAt) {   // the traveller was told the shop could not: tell them it can now
          await notifyShopSide(tx, 'supplied', b);
          await queueBookingMail(tx, 'supplied', b.id, { bell: false });
        }
      } else {
        const reason = how.note || 'ร้านไม่มีรถว่างตามที่จอง';
        const tripsGone = await cancelForShop(tx, b, { reason, by: 'shop', kind: 'conflict_settled', after: { how: 'cancel' } });
        await queueBookingMail(tx, 'cancelled', b.id, { cancelFee: 0, bell: false, tripsGone });
        await notifyShopSide(tx, 'cancelled', b);
      }
      await audit(tx, c, 'booking.overbooking', 'booking.bookings', b.id, { pmsStatus: 'conflict' }, how, how.note ?? null);
      return c.json({ booking: forShop(await bookingDetail(tx, tx`b.id = ${b.id}`)) });
    });
    onQueued();
    return res;
  });
}

/** the body as text, or null once it passes max bytes (the rest is not read) */
async function readCapped(req, max) {
  if (!req.body) return '';
  const reader = req.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

/** POST /api/webhooks/pms/:connectionId — an event from the shop's PMS, signed with the shop's secret (docs/PMS-API.md) */
export function pmsWebhook(app, { worker, pms }) {
  app.post('/api/webhooks/pms/:id', async (c) => {
    const id = c.req.param('id');
    if (!uuid.safeParse(id).success || !pms || !pmsOpen()) return c.json({ error: 'not_found' }, 404);
    /* at most 256 kB, checked before and while reading: a larger body is never held in memory (QA-06) */
    const MAX = 256 * 1024;
    if (Number(c.req.header('content-length') || 0) > MAX) return c.json({ error: 'too_large' }, 413);
    const raw = await readCapped(c.req.raw, MAX);
    if (raw == null) return c.json({ error: 'too_large' }, 413);
    const [x] = await worker`select * from pms.connections where id = ${id} and archived_at is null and status <> 'disconnected'`;
    if (!x) return c.json({ error: 'not_found' }, 404);
    if (!verify(open(x.webhookSecretRef), raw, c.req.header('x-chounngang-signature'), c.req.header('x-chounngang-timestamp'))) return c.json({ error: 'bad_signature' }, 401);
    let event;
    try { event = JSON.parse(raw); } catch { return c.json({ error: 'bad_json' }, 400); }
    const got = await pms.receive(x, event);
    if (got?.invalid) return c.json({ error: 'invalid_event', issues: got.invalid }, 422);
    return c.json({ ok: true, duplicate: got === 'duplicate', ...(got === 'ignored' ? { ignored: true } : {}) });
  });
}
