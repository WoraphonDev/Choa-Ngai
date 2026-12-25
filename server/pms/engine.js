/* The server's side of a shop's PMS link (docs/PMS-API.md), on the worker connection (chounngang_worker: it works for
   every shop, before or after any person asks). What the browser did in the demo (src/api/pms.js), done where the API
   key can stay secret, and kept in the database:
   - sync: the PMS's units → pms.units, matched to a model the shop sells (shop.fleet_lines); each unit's blocked days →
     pms.unit_blocks; then the calendar the marketplace sells from (shop.inventory_days) is worked out again:
     units_total = active units of the model, units_blocked = units the PMS has blocked that day, not counting the days a
     unit is blocked for one of OUR reservations (those are already in units_sold)
   - events (webhook or GET /events): availability.updated, unit.updated, reservation.cancelled; one that fails is tried
     again by tick() (5 tries, waiting longer each time), then the shop is told in the sync log
   - bookings: confirmed to the traveller first, then delivered (one reservation per bike). A 409 tries the next free bike;
     none left → overbooking: the shop has pms.overbooking_hours to settle it (and no later than
     pms.overbooking_before_pickup_hours before pick-up). Past that, the traveller is told they can cancel free or move.
   While PMS links are closed (lib/switches.js) no shop counts as linked: nothing is sent or read, work left in the outbox
   ends at its next try (a booking still 'pending' becomes 'not_required'), and only overbookings already open run on.
   Work on one booking is serialised with an advisory lock, so a cancel never races its own delivery. */
import { createPmsClient, ApiError, CHANNEL, MOCK_KEY } from './client.js';
import { open } from './secrets.js';
import { addDays, MIN_DAY_PRICE } from '../lib/pricing.js';
import { z } from 'zod';
import { CALENDAR_DAYS, todayTh } from '../lib/http.js';
import { cancelPackageTrip } from '../routes/tours.js';
import { settingsOf } from '../lib/settings.js';
import { pmsOpen } from '../lib/switches.js';
import { bookingDetail, queueBookingMail } from '../routes/customer.js';

/* what an event from the PMS must hold (docs/PMS-API.md), checked before it is kept (QA-04) */
const ext = z.union([z.string().trim().min(1).max(100), z.number().int().nonnegative()]).transform(String);
const EventHead = z.object({ id: ext, type: z.string().trim().min(1).max(60) });
const UnitEvent = z.object({ id: ext, name: z.string().trim().min(1).max(100), model: z.string().max(100).optional(), type: z.string().max(30).optional(),
  cc: z.number().int().min(0).max(5000).nullish(), rate: z.number().min(0).max(1_000_000), status: z.string().max(30) }).passthrough();
const DATA = {
  'availability.updated': z.object({ unit_id: ext, blocked: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(800).default([]), reason: z.string().max(200).optional() }),
  'unit.updated': z.object({ unit: UnitEvent }),
  'reservation.cancelled': z.object({ id: ext, external_id: z.string().max(200).optional() }),
};
const issuesOf = (err) => err.issues.slice(0, 5).map((x) => ({ path: x.path.join('.'), message: x.message }));

const AHEAD = CALENDAR_DAYS;   // days of calendar kept in step: as far as a booking can reach (lib/http.js, FIX-02)
const baht = (satang) => Math.round(Number(satang) / 100);
const satang = (thb) => (thb == null ? null : Math.round(Number(thb) * 100));
const lockKey = (s) => `pms:${s}`;

export function createPmsEngine({ worker, mock = null, log = console, onQueued = () => {}, fetch: send } = {}) {
  const clientOf = (conn) => createPmsClient({ kind: conn.kind, baseUrl: conn.baseUrl, apiKey: conn.kind === 'mock' ? MOCK_KEY : open(conn.apiKeyRef) },
    { mock, fetch: send });

  const connOf = async (tx, shopId) => (!pmsOpen() ? null : (await tx`select * from pms.connections where shop_id = ${shopId} and archived_at is null and status <> 'disconnected'`)[0] ?? null);
  const note = (tx, conn, level, message, meta = null) => tx`
    insert into pms.sync_logs (shop_id, connection_id, level, message, meta) values (${conn.shopId}, ${conn.id}, ${level}, ${message.slice(0, 500)}, ${meta ? tx.json(meta) : null})`;

  /** One thing at a time for a key (a booking or a shop), across every API copy: a session advisory lock on a connection
      of its own. Waiters for the same key wait here, not on a connection, and at most SLOTS keys hold a lock at once, so
      the work inside (which needs more connections from the same pool) never finds the pool used up by waiting locks. */
  const SLOTS = 2, waiting = [], chains = new Map();
  let free = SLOTS;
  const slot = () => (free > 0 ? (free--, Promise.resolve()) : new Promise((r) => waiting.push(r)));
  const unslot = () => { const next = waiting.shift(); if (next) next(); else free++; };
  async function serial(key, fn) {
    const before = chains.get(key) || Promise.resolve();
    let done; const gate = new Promise((r) => { done = r; }), mine = before.then(() => gate);
    chains.set(key, mine);
    await before;
    try {
      await slot();
      try {
        const db = await worker.reserve();
        try {
          await db`select pg_advisory_lock(hashtext(${key}))`;
          try { return await fn(); } finally { await db`select pg_advisory_unlock(hashtext(${key}))`; }
        } finally { db.release(); }
      } finally { unslot(); }
    } finally { done(); if (chains.get(key) === mine) chains.delete(key); }
  }

  /* ---------- units → model lines ---------- */

  /** the shop's line for a catalog model: made when a PMS unit is the first of its model at this shop */
  async function lineFor(tx, shopId, modelId, rate) {
    const [have] = await tx`select id, archived_at from shop.fleet_lines where shop_id = ${shopId} and bike_model_id = ${modelId}`;
    if (have && !have.archivedAt) return have.id;
    /* with no usable rate the line waits off sale until the shop sets a price (QA M8: never ฿0 in search) */
    const priced = rate >= MIN_DAY_PRICE;
    const [line] = await tx`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day, source, is_on_sale)
      values (${shopId}, ${modelId}, 0, ${priced ? rate : 0}, 'pms', ${priced})
      on conflict (shop_id, bike_model_id) do update set archived_at = null, is_on_sale = shop.fleet_lines.base_price_per_day >= ${MIN_DAY_PRICE}, source = 'pms'
      returning id`;
    await tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
             select ${shopId}, ${line.id}, d::date, 0 from generate_series(current_date, current_date + ${AHEAD}::int, interval '1 day') d
             on conflict (fleet_line_id, day) do update set archived_at = null`;
    return line.id;
  }

  /** PMS units → pms.units (new ones matched by model name; the shop's own choices kept). all: units missing from the list are gone */
  async function saveUnits(tx, conn, units, { all = false } = {}) {
    const unknown = [];
    for (const u of units) {
      const [model] = await tx`select id from catalog.bike_models where lower(name) = lower(${u.model || ''}) and archived_at is null`;
      const [old] = await tx`select id, mapping_mode, fleet_line_id from pms.units where connection_id = ${conn.id} and external_id = ${u.id}`;
      const fields = { name: String(u.name || u.id).slice(0, 100), modelName: String(u.model || u.name || '').slice(0, 100), bikeType: u.type ?? null,
        engineCc: u.cc ?? null, rate: satang(u.rate), status: u.status === 'active' ? 'active' : 'maintenance' };
      let mapping = old ? { mappingMode: old.mappingMode, fleetLineId: old.fleetLineId } : null;
      if (!mapping || mapping.mappingMode === 'auto') {
        mapping = model ? { mappingMode: 'auto', fleetLineId: await lineFor(tx, conn.shopId, model.id, satang(u.rate)) } : { mappingMode: 'ignore', fleetLineId: null };
        if (!model && !old) unknown.push(fields.modelName);
      }
      if (mapping.fleetLineId) await tx`update shop.fleet_lines set source = 'pms' where id = ${mapping.fleetLineId} and source <> 'pms'`;
      if (old) await tx`update pms.units set ${tx({ ...fields, ...mapping, archivedAt: null })} where id = ${old.id}`;
      else await tx`insert into pms.units ${tx({ shopId: conn.shopId, connectionId: conn.id, externalId: String(u.id), ...fields, ...mapping })}`;
    }
    if (all) await tx`update pms.units set archived_at = now() where connection_id = ${conn.id} and archived_at is null and not (external_id = any(${units.map((u) => String(u.id))}::text[]))`;
    if (unknown.length) await note(tx, conn, 'warn', `รุ่นที่ยังไม่มีในแคตตาล็อก: ${[...new Set(unknown)].join(', ')} · ไม่ได้ขายรถเหล่านี้ เลือกรุ่นที่ใกล้เคียงในตารางจับคู่ หรือขอทีมงานเพิ่มรุ่น`);
  }

  /** one unit's blocked days from today on, replaced */
  async function saveBlocks(tx, conn, unitExternalId, days) {
    const [u] = await tx`select id from pms.units where connection_id = ${conn.id} and external_id = ${String(unitExternalId)}`;
    if (!u) return null;
    const today = todayTh(), last = addDays(today, AHEAD);
    const keep = [...new Set(days.filter((d) => d >= today && d <= last))];
    await tx`delete from pms.unit_blocks where unit_id = ${u.id} and day >= ${today}::date`;
    if (keep.length) await tx`insert into pms.unit_blocks (shop_id, unit_id, day) select ${conn.shopId}, ${u.id}, d from unnest(${keep}::date[]) d on conflict (unit_id, day) do nothing`;
    return u.id;
  }

  /** shop.fleet_lines and shop.inventory_days of the shop's PMS lines, from its units and blocked days */
  async function recompute(tx, conn) {
    const shopId = conn.shopId;
    await tx`
      with lines as (select id from shop.fleet_lines where shop_id = ${shopId} and source = 'pms' and archived_at is null),
      live as (select u.* from pms.units u where u.shop_id = ${shopId} and u.connection_id = ${conn.id} and u.archived_at is null
                 and u.status = 'active' and u.mapping_mode <> 'ignore'),
      counts as (select l.id, count(u.id)::int as n, min(u.rate) as rate from lines l left join live u on u.fleet_line_id = l.id group by l.id)
      update shop.fleet_lines f set units = c.n,
        base_price_per_day = case when ${conn.priceSource} = 'pms' and c.rate >= ${MIN_DAY_PRICE} then c.rate else f.base_price_per_day end   -- a rate under ฿10 is not taken (QA M8)
      from counts c where f.id = c.id`;
    await tx`
      insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
      select f.shop_id, f.id, d::date, f.units from shop.fleet_lines f, generate_series(current_date, current_date + ${AHEAD}::int, interval '1 day') d
      where f.shop_id = ${shopId} and f.source = 'pms' and f.archived_at is null
      on conflict (fleet_line_id, day) do nothing`;
    /* blocked = units of the line the PMS has closed that day, not counting a unit closed for one of OUR reservations
       (that bike is in units_sold already) */
    await tx`
      with ours as materialized (
        select r.unit_id, d as day from pms.reservations r
          join booking.booking_items i on i.id = r.booking_item_id join booking.bookings b on b.id = i.booking_id,
          lateral booking.rental_dates(b.pick_at, b.rental_days) d
        where r.shop_id = ${shopId} and r.status = 'sent' and b.status in ('confirmed', 'picked_up')),
      blocked as (
        select u.fleet_line_id, k.day, count(distinct u.id)::int as n
        from pms.unit_blocks k join pms.units u on u.id = k.unit_id
        where k.shop_id = ${shopId} and k.day >= current_date and u.connection_id = ${conn.id} and u.archived_at is null
          and u.status = 'active' and u.mapping_mode <> 'ignore'
          and not exists (select 1 from ours o where o.unit_id = k.unit_id and o.day = k.day)
        group by u.fleet_line_id, k.day)
      update shop.inventory_days i set units_total = f.units,
        units_blocked = coalesce((select bl.n from blocked bl where bl.fleet_line_id = f.id and bl.day = i.day), 0)
      from shop.fleet_lines f
      where i.fleet_line_id = f.id and f.shop_id = ${shopId} and f.source = 'pms' and i.day >= current_date`;
  }

  /* ---------- sync, events ---------- */

  /** everything again: units, each unit's blocked days for a year, the calendar. → { units, linked, models } */
  async function sync(shopId) {
    return serial(lockKey(shopId), async () => {
      const conn = await connOf(worker, shopId);
      if (!conn) throw new ApiError('not connected', { code: 'not_connected' });
      const pms = clientOf(conn);
      try {
        const health = await pms.health().catch(() => null);
        const units = await pms.units();
        const today = todayTh(), last = addDays(today, AHEAD);
        await worker.begin(async (tx) => {
          await saveUnits(tx, conn, units, { all: true });
          if (health?.property?.name) await tx`update pms.connections set property_name = ${String(health.property.name).slice(0, 150)} where id = ${conn.id}`;
        });
        const linked = await worker`select external_id from pms.units where connection_id = ${conn.id} and archived_at is null and mapping_mode <> 'ignore'`;
        const calendars = [];
        for (const u of linked) calendars.push([u.externalId, (await pms.availability(u.externalId, today, last)).blocked || []]);
        const out = await worker.begin(async (tx) => {
          for (const [id, days] of calendars) await saveBlocks(tx, conn, id, days);
          await recompute(tx, conn);
          await tx`update pms.connections set status = 'connected', last_sync_at = now(), last_error = null where id = ${conn.id}`;
          const [{ models }] = await tx`select count(distinct fleet_line_id)::int as models from pms.units where connection_id = ${conn.id} and archived_at is null and fleet_line_id is not null`;
          await note(tx, conn, 'good', `ซิงก์สำเร็จ: ${units.length} คันใน PMS · ขายเป็น ${models} รุ่น · ไม่ซิงก์ ${units.length - linked.length} คัน`);
          return { units: units.length, linked: linked.length, models };
        });
        return out;
      } catch (e) {
        await failed(conn, e);
        throw e;
      }
    });
  }

  async function failed(conn, e) {
    const msg = e.status === 401 ? 'API key ไม่ถูกต้อง' : e.code === 'timeout' ? 'PMS ตอบช้าเกินไป' : e.code === 'network' ? 'ติดต่อ PMS ไม่ได้' : String(e.message || e);
    await worker.begin(async (tx) => {
      await tx`update pms.connections set status = 'error', last_error = ${msg.slice(0, 500)} where id = ${conn.id}`;
      await note(tx, conn, 'bad', `ซิงก์ไม่สำเร็จ: ${msg}`);
    }).catch(() => {});
  }

  /** read new events (GET /events after the cursor) and apply each once → how many were new */
  async function pull(shopId) {
    const conn = await connOf(worker, shopId);
    if (!conn) return 0;
    let events;
    try { events = await clientOf(conn).events(conn.eventCursor || undefined); }
    catch (e) { await failed(conn, e); throw e; }
    let n = 0;
    for (const e of events) n += (await receive(conn, e)) === 'new' ? 1 : 0;
    await worker`update pms.connections set last_pull_at = now(), event_cursor = ${events.length ? String(events[events.length - 1].id) : conn.eventCursor},
                   status = 'connected', last_error = null where id = ${conn.id}`;
    return n;
  }

  /** one event from the PMS (a webhook or a pull): kept once (pms.inbound_events), then applied → true when new */
  /** an event from the PMS → 'new' (taken), 'duplicate' (its id was taken before), 'ignored' (a type we do not use) or
      { invalid: issues } (missing or wrong fields: nothing kept, so the shop's log never reads "undefined", QA-04).
      Each answer is its own, so the PMS is not told "duplicate" for an event it never sent before (QA-05) */
  async function receive(conn, raw) {
    const head = EventHead.safeParse(raw);
    if (!head.success) return { invalid: issuesOf(head.error) };
    const e = head.data;
    if (!DATA[e.type]) { await note(worker, conn, 'info', `ได้รับเหตุการณ์ ${e.type.slice(0, 40)} (ไม่ได้ใช้)`); return 'ignored'; }
    const data = DATA[e.type].safeParse(raw.data);
    if (!data.success) return { invalid: issuesOf(data.error) };
    const ev = { ...raw, id: e.id, type: e.type, data: data.data };
    const [row] = await worker`insert into pms.inbound_events (shop_id, connection_id, external_event_id, event_type, payload)
      values (${conn.shopId}, ${conn.id}, ${e.id}, ${e.type}, ${worker.json(ev)}) on conflict (connection_id, external_event_id) do nothing returning id`;
    if (!row) return 'duplicate';
    await attempt(conn, { id: row.id, attempts: 0 }, ev);
    return 'new';
  }

  /* An event that fails is tried again by tick(): TRIES times in all, the wait after try n is WAIT[n-1] minutes. After the
     last one the shop is told in the sync log (a cancel the PMS made may have left a booking confirmed here). */
  const TRIES = 5, WAIT = [1, 5, 15, 60];
  const KIND = { 'availability.updated': 'ปิดวันว่าง', 'unit.updated': 'อัปเดตรถ', 'reservation.cancelled': 'ยกเลิกการจอง' };
  /* said to the shop in plain words: which booking of ours to check (it knows the PMS number, not ours); the technical
     error stays in the log row's meta, not in the message */
  const gaveUp = (e, tries, ref) => (e.type === 'reservation.cancelled'
    ? `PMS ยกเลิกการจอง ${e.data?.id ?? ''}${ref ? ` (การจอง ${ref})` : ''} แต่เช่าง่ายยกเลิกตามไม่ได้ (ลอง ${tries} ครั้งแล้ว) · การจองอาจยังยืนยันอยู่ ตรวจสอบและยกเลิกเอง`
    : `ใช้เหตุการณ์${KIND[e.type] || ''}จาก PMS ไม่ได้ (ลอง ${tries} ครั้งแล้ว) · กด ซิงก์ตอนนี้ เพื่อดึงข้อมูลล่าสุด`);

  /** apply a stored event once more; marked used in the same transaction → true when applied */
  async function attempt(conn, row, e) {
    const tries = row.attempts + 1;
    let after;
    try {
      after = await serial(lockKey(conn.shopId), () => worker.begin(async (tx) => {
        const next = await apply(tx, conn, e);
        await tx`update pms.inbound_events set processed_at = now(), attempts = ${tries}, error = null, retry_at = null where id = ${row.id}`;
        return next;
      }));
    } catch (err) {
      const msg = String(err.message || err).slice(0, 500), last = tries >= TRIES;
      await worker.begin(async (tx) => {
        await tx`update pms.inbound_events set attempts = ${tries}, error = ${msg},
                   retry_at = now() + make_interval(mins => ${last ? null : WAIT[tries - 1]}::int) where id = ${row.id}`;   // null: given up
        if (last) {
          const [b] = e.type === 'reservation.cancelled' && e.data?.id != null
            ? await tx`select b.ref_no from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id join booking.bookings b on b.id = i.booking_id
                        where r.shop_id = ${conn.shopId} and r.external_id = ${String(e.data.id)} order by r.created_at desc limit 1` : [];
          await note(tx, conn, 'warn', gaveUp(e, tries, b?.refNo), { event: e.id, attempts: tries, error: msg, ...(b && { booking: b.refNo }) });
        }
      });
      log.warn?.('[pms] event', e.type, `try ${tries}/${TRIES}`, err);
      return false;
    }
    if (after) { try { await after(); } catch (err) { log.warn?.('[pms] event follow-up', e.type, err); } }
    return true;
  }

  /** failed events whose wait is over, oldest first; claimed first (retry_at pushed on) so two API copies never try one together → how many applied */
  async function retry() {
    if (!pmsOpen()) return 0;
    const rows = await worker`update pms.inbound_events e set retry_at = now() + interval '10 minutes'
      where e.id in (select x.id from pms.inbound_events x join pms.connections c on c.id = x.connection_id
                     where x.processed_at is null and x.error is not null and x.retry_at <= now()
                       and c.archived_at is null and c.status <> 'disconnected'
                     order by x.id limit 50 for update of x skip locked)
      returning e.id, e.connection_id, e.attempts, e.payload`;
    rows.sort((a, b) => Number(a.id) - Number(b.id));
    let n = 0;
    for (const r of rows) {
      const [conn] = await worker`select * from pms.connections where id = ${r.connectionId}`;
      if (await attempt(conn, r, r.payload)) n++;
    }
    return n;
  }

  /** → an optional follow-up to run after the transaction (other PMS calls) */
  async function apply(tx, conn, e) {
    const d = e.data || {};
    if (e.type === 'availability.updated') {
      const id = await saveBlocks(tx, conn, d.unit_id, d.blocked || []);
      await recompute(tx, conn);
      const [u] = id ? await tx`select name from pms.units where id = ${id}` : [];
      await note(tx, conn, 'info', `PMS ปิดวันว่าง ${u?.name || d.unit_id}${d.reason ? ` (${String(d.reason).slice(0, 100)})` : ''}`, { event: e.id });
      return null;
    }
    if (e.type === 'unit.updated' && d.unit) {
      await saveUnits(tx, conn, [d.unit]);
      await recompute(tx, conn);
      await note(tx, conn, 'info', `PMS อัปเดต ${d.unit.name}: ฿${d.unit.rate}/วัน · ${d.unit.status === 'active' ? 'พร้อมเช่า' : 'ไม่พร้อมเช่า'}`, { event: e.id });
      return null;
    }
    if (e.type === 'reservation.cancelled') {
      /* only the newest one with that number: a PMS that was reset or swapped can give a number out again, and a match on
         every row would mark another booking's record cancelled while that booking stays confirmed here */
      const [r] = await tx`update pms.reservations set status = 'cancelled', cancelled_at = now()
        where id = (select id from pms.reservations where shop_id = ${conn.shopId} and external_id = ${String(d.id)} and status <> 'cancelled'
                    order by created_at desc limit 1)
        returning booking_item_id`;
      if (!r) { await note(tx, conn, 'info', `PMS ยกเลิก ${d.id} (ไม่ใช่การจองจากเช่าง่าย)`, { event: e.id }); return null; }
      const [b] = await tx`select b.id, b.ref_no, b.status from booking.bookings b join booking.booking_items i on i.booking_id = b.id where i.id = ${r.bookingItemId}`;
      await note(tx, conn, 'warn', `PMS ยกเลิกการจอง ${d.id} (การจอง ${b.refNo})`, { event: e.id, booking: b.refNo });
      if (b.status !== 'confirmed') return null;
      /* the booking is one thing to the traveller: cancelled by the shop, no fee; its other bikes are released in the PMS too */
      await cancelByShop(tx, b.id, 'ร้านยกเลิกในระบบหลังร้าน (PMS)');
      return () => queue('cancel', b.id);
    }
    return null;
  }

  /* ---------- bookings → reservations ---------- */

  /** the booking's bikes that live in the PMS: items on a line whose stock comes from it */
  const pmsItems = (tx, bookingId) => tx`
    select i.id, i.quantity, i.fleet_line_id, m.name as model, i.rate_plan_code
    from booking.booking_items i join shop.fleet_lines f on f.id = i.fleet_line_id join catalog.bike_models m on m.id = i.bike_model_id
    where i.booking_id = ${bookingId} and f.source = 'pms' order by i.id`;

  /** a free unit of a line for these days: active, mapped, no block, no reservation of ours on them */
  const freeUnits = (tx, conn, lineId, days, skip) => tx`
    select u.id, u.external_id, u.name from pms.units u
    where u.connection_id = ${conn.id} and u.fleet_line_id = ${lineId} and u.archived_at is null and u.status = 'active' and u.mapping_mode <> 'ignore'
      and not (u.id = any(${skip}::uuid[]))
      and not exists (select 1 from pms.unit_blocks k where k.unit_id = u.id and k.day = any(${days}::date[]))
    order by u.external_id`;

  /**
   * Deliver a confirmed booking: one reservation per bike. 409 → mark that bike taken on those days, try the next;
   * none left → overbooking. A network failure throws (the outbox tries again later; reservations are idempotent on
   * external_id, so one that reached the PMS is not made twice).
   */
  async function deliver(bookingId) {
    return serial(`booking:${bookingId}`, async () => {
      const [b] = await worker`select b.id, b.ref_no, b.shop_id, b.status, b.pick_at, b.return_at, b.rental_days, b.total_amount, b.bike_count, b.pms_status,
          to_char(b.pick_at at time zone 'Asia/Bangkok', 'HH24:MI') as pick, to_char(b.return_at at time zone 'Asia/Bangkok', 'HH24:MI') as drop,
          (b.pick_at at time zone 'Asia/Bangkok')::date::text as from_day, (b.return_at at time zone 'Asia/Bangkok')::date::text as to_day,
          coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest, g.phone
        from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id where b.id = ${bookingId}`;
      if (!b || !['confirmed', 'picked_up'].includes(b.status) || ['synced', 'resolved'].includes(b.pmsStatus)) return null;
      const conn = await connOf(worker, b.shopId);
      if (!conn) { await worker`update booking.bookings set pms_status = 'not_required' where id = ${b.id}`; return null; }
      const pms = clientOf(conn);
      const days = Array.from({ length: b.rentalDays }, (_, i) => addDays(b.fromDay, i));   // the days as booked, whatever the late-day setting is now
      const items = await pmsItems(worker, b.id);
      const short = [];
      for (const it of items) {
        const made = await worker`select unit_id from pms.reservations where booking_item_id = ${it.id} and status = 'sent'`;
        let need = it.quantity - made.length;
        const tried = made.map((r) => r.unitId);
        while (need > 0) {
          const [unit] = await freeUnits(worker, conn, it.fleetLineId, days, tried);
          if (!unit) { short.push({ model: it.model, qty: need }); break; }
          tried.push(unit.id);
          const n = it.quantity - need + 1;
          try {
            const r = await pms.createReservation({
              external_id: `${b.refNo}/${it.id.slice(-6)}/${n}`, unit_id: unit.externalId, start: days[0], end: days[days.length - 1],
              pickup_time: b.pick, return_time: b.drop, guest: { name: b.guest, phone: b.phone },
              total: baht(b.totalAmount / b.bikeCount), currency: 'THB', plan: it.ratePlanCode, channel: CHANNEL,
            });
            await worker.begin(async (tx) => {
              await tx`insert into pms.reservations (shop_id, booking_item_id, unit_id, external_id, status, attempts, sent_at)
                       values (${b.shopId}, ${it.id}, ${unit.id}, ${String(r.id)}, 'sent', 1, now())`;
              await tx`insert into pms.unit_blocks (shop_id, unit_id, day) select ${b.shopId}, ${unit.id}, d from unnest(${days}::date[]) d on conflict (unit_id, day) do nothing`;
            });
            need--;
          } catch (e) {
            if (e.status !== 409) { await failed(conn, e); throw e; }
            /* our copy of that bike's calendar was out of date: it is taken on those days */
            await worker`insert into pms.unit_blocks (shop_id, unit_id, day) select ${b.shopId}, ${unit.id}, d from unnest(${days}::date[]) d on conflict (unit_id, day) do nothing`;
          }
        }
      }
      return worker.begin(async (tx) => {
        await recompute(tx, conn);
        if (!short.length) {
          await tx`update booking.bookings set pms_status = 'synced' where id = ${b.id}`;
          await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after) values (${b.shopId}, ${b.id}, 'pms_sent', 'system', ${tx.json({ items: items.length })})`;
          await note(tx, conn, 'good', `ส่งการจอง ${b.refNo} เข้า PMS แล้ว`, { booking: b.refNo });
          return { status: 'synced' };
        }
        const s = await settingsOf(tx);
        const [{ deadline }] = await tx`select greatest(now(), least(now() + make_interval(hours => ${s['pms.overbooking_hours'] ?? 2}),
                                          ${b.pickAt}::timestamptz - make_interval(hours => ${s['pms.overbooking_before_pickup_hours'] ?? 3}))) as deadline`;
        await tx`update booking.bookings set pms_status = 'conflict', overbooked_at = coalesce(overbooked_at, now()),
                   overbooking_deadline = coalesce(overbooking_deadline, ${deadline}), overbooking_short = ${tx.json(short)} where id = ${b.id}`;
        await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after) values (${b.shopId}, ${b.id}, 'pms_conflict', 'system', ${tx.json({ short, deadline })})`;
        await note(tx, conn, 'bad', `จองซ้อน: การจอง ${b.refNo} ยืนยันกับลูกค้าแล้ว แต่ PMS ไม่มี ${short.map((x) => `${x.model} ${x.qty} คัน`).join(', ')} ว่าง · ร้านต้องจัดการก่อน ${new Date(deadline).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' })}`, { booking: b.refNo });
        await asCustomer(tx, b.id, () => queueBookingMail(tx, 'overbooking', b.id, { bell: false, short, deadline }));   // the shop's email and the team's bell (lib/shop-bell.js)
        return { status: 'conflict', short, deadline };
      }).finally(() => onQueued());
    });
  }

  /** the booking's reservations in the PMS are cancelled (it was cancelled here, or moved to other dates) */
  async function cancel(bookingId) {
    return serial(`booking:${bookingId}`, async () => {
      const rows = await worker`select r.id, r.external_id, r.shop_id from pms.reservations r join booking.booking_items i on i.id = r.booking_item_id
                                where i.booking_id = ${bookingId} and r.status in ('sent', 'pending')`;
      if (!rows.length) return 0;
      const conn = await connOf(worker, rows[0].shopId);
      if (!conn) return 0;
      const pms = clientOf(conn);
      for (const r of rows) {
        if (r.externalId) {
          try { await pms.cancelReservation(r.externalId); }
          catch (e) { if (e.status !== 404) { await failed(conn, e); throw e; } }   // 404: already gone there
        }
        await worker.begin(async (tx) => {
          const [x] = await tx`update pms.reservations set status = 'cancelled', cancelled_at = now() where id = ${r.id} returning unit_id`;
          if (x?.unitId) await tx`delete from pms.unit_blocks k using booking.booking_items i join booking.bookings b on b.id = i.booking_id
                                  where i.booking_id = ${bookingId} and k.unit_id = ${x.unitId}
                                    and k.day = any(array(select booking.rental_dates(b.pick_at, b.rental_days)))`;
          await note(tx, conn, 'info', `ยกเลิก ${r.externalId || 'reservation'} ใน PMS แล้ว`);
        });
      }
      await worker.begin((tx) => recompute(tx, conn));
      return rows.length;
    });
  }

  /** moved to other dates: the old reservations go, new ones are delivered */
  async function redeliver(bookingId) {
    await cancel(bookingId);
    await worker`update booking.bookings set pms_status = 'pending', overbooked_at = null, overbooking_deadline = null, overbooking_escalated_at = null, overbooking_short = null
                 where id = ${bookingId} and pms_status <> 'not_required'`;
    return deliver(bookingId);
  }

  /** a price set on the marketplace → every unit of that model in the PMS (when the shop chose this as the source of prices) */
  async function pushRate(shopId, lineId) {
    const conn = await connOf(worker, shopId);
    if (!conn || conn.priceSource !== 'chounngang') return 0;
    const [line] = await worker`select base_price_per_day from shop.fleet_lines where id = ${lineId}`;
    const units = await worker`select external_id from pms.units where fleet_line_id = ${lineId} and connection_id = ${conn.id} and archived_at is null`;
    const pms = clientOf(conn);
    for (const u of units) await pms.updateUnit(u.externalId, { rate: baht(line.basePricePerDay) });
    await worker`update pms.units set rate = ${line.basePricePerDay} where fleet_line_id = ${lineId} and connection_id = ${conn.id}`;
    await note(worker, conn, 'info', `ส่งราคา ฿${baht(line.basePricePerDay)}/วัน ไป PMS (${units.length} คัน)`);
    return units.length;
  }

  /* ---------- the shop, the traveller ---------- */

  /** run fn as the booking's traveller (the emails and the bell go through the same code as the traveller's own changes) */
  async function asCustomer(tx, bookingId, fn) {
    const [{ customerId }] = await tx`select customer_id from booking.bookings where id = ${bookingId}`;
    await tx`select set_config('app.user_id', ${customerId}, true), set_config('timezone', 'Asia/Bangkok', true)`;
    try { return await fn(); } finally { await tx`select set_config('app.user_id', '', true)`; }
  }

  /** the shop's system cancelled it: no fee, the bikes go back, the traveller and the shop are told */
  async function cancelByShop(tx, bookingId, reason) {
    await tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'shop', cancel_reason = ${reason}, cancel_fee = 0 where id = ${bookingId}`;
    const [b] = await tx`select shop_id, total_amount from booking.bookings where id = ${bookingId}`;
    await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after, amount_change)
             values (${b.shopId}, ${bookingId}, 'cancelled', 'system', ${tx.json({ status: 'cancelled', cancelFee: 0, by: 'shop', reason })}, ${-b.totalAmount})`;
    await tx`select booking.release_inventory(${bookingId})`;
    await asCustomer(tx, bookingId, async () => {
      const tripsGone = await cancelPackageTrip(tx, bookingId, { by: 'shop', reason });   // a package's trip goes with its bike (0027)
      await queueBookingMail(tx, 'cancelled', bookingId, { cancelFee: 0, tripsGone });
    });
  }

  /** overbookings past their time: the traveller may now cancel free or move, and is told; the team sees them */
  async function escalate() {
    const due = await worker`select id from booking.bookings where pms_status = 'conflict' and status = 'confirmed'
                               and overbooking_escalated_at is null and overbooking_deadline <= now() order by overbooking_deadline limit 50`;
    for (const { id } of due) {
      await worker.begin(async (tx) => {
        const [b] = await tx`update booking.bookings set overbooking_escalated_at = now() where id = ${id} and overbooking_escalated_at is null returning shop_id, ref_no`;
        if (!b) return;
        await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, after) values (${b.shopId}, ${id}, 'conflict_escalated', 'system', ${tx.json({ freeCancel: true })})`;
        await asCustomer(tx, id, async () => {
          await queueBookingMail(tx, 'overbooked', id, { bell: false });
          const d = await bookingDetail(tx, tx`b.id = ${id}`);
          await tx`insert into core.notifications (user_id, kind, title, body, link, created_by)
                   values (app.user_id(), 'booking', ${`${d.shopName} ยังยืนยันรถให้ไม่ได้`}, 'ยกเลิกฟรี หรือย้ายไปร้านอื่นที่มีรถว่างได้จากหน้าการจอง', ${`#/trips/${d.refNo}`}, app.user_id())`;
        });
        await tx`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, after, reason, program_name)
                 values (${b.shopId}, 'booking.overbooking_escalated', 'booking.bookings', ${id}, 'risky', ${tx.json({ ref: b.refNo })},
                         'ร้านไม่ได้จัดการจองซ้อนภายในเวลา: ลูกค้ายกเลิกฟรีหรือย้ายร้านได้', 'worker:pms')`;
      });
    }
    if (due.length) onQueued();
    return due.length;
  }

  /** a unit back to "by its model name": matched again now (a line is made when the shop has none of that model) */
  async function autoMap(shopId, unitId) {
    await serial(lockKey(shopId), () => worker.begin(async (tx) => {
      const conn = await connOf(tx, shopId);
      const [u] = await tx`select id, model_name from pms.units where id = ${unitId} and shop_id = ${shopId}`;
      if (!conn || !u) return;
      const [model] = await tx`select id from catalog.bike_models where lower(name) = lower(${u.modelName}) and archived_at is null`;
      const lineId = model ? await lineFor(tx, shopId, model.id, null) : null;
      await tx`update pms.units set mapping_mode = ${lineId ? 'auto' : 'ignore'}, fleet_line_id = ${lineId} where id = ${u.id}`;
      await recompute(tx, conn);
    }));
  }
  /** the calendar again from what is stored (after the shop changed a mapping) */
  const refresh = (shopId) => serial(lockKey(shopId), () => worker.begin(async (tx) => { const conn = await connOf(tx, shopId); if (conn) await recompute(tx, conn); }));
  const firstUnit = async (shopId) => (await worker`select external_id from pms.units where shop_id = ${shopId} and archived_at is null and status = 'active' and mapping_mode <> 'ignore' order by external_id limit 1`)[0]?.externalId;

  /* ---------- work queued from requests (sys.outbox 'pms.*', sent by server/outbox.js) ---------- */
  const ACTIONS = { deliver, cancel, redeliver };
  async function queue(action, bookingId) {
    await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${`pms.${action}`}, 'booking.bookings', ${bookingId}, ${worker.json({ bookingId })})`;
    onQueued();
  }
  /** the outbox sender for 'pms.' events: { raw: true } gets the payload as it is */
  const sender = Object.assign(async (payload, { type }) => {
    const action = type.slice('pms.'.length);
    if (action === 'rate') return String(await pushRate(payload.shopId, payload.fleetLineId));
    const fn = ACTIONS[action];
    if (!fn) throw Object.assign(new Error(`unknown pms action ${action}`), { permanent: true });
    const r = await fn(payload.bookingId);
    return r?.status ?? null;
  }, { raw: true });

  /** connections due for a pull, and a full sync every few hours (fixes what events missed); failed events tried again */
  async function tick() {
    if (!pmsOpen()) { await escalate(); return; }
    const due = await worker`select shop_id, (last_sync_at is null or last_sync_at < now() - interval '6 hours') as full
      from pms.connections where archived_at is null and status <> 'disconnected' and pull_interval_minutes > 0
        and (last_pull_at is null or last_pull_at < now() - make_interval(mins => pull_interval_minutes))`;
    for (const c of due) {
      try { await pull(c.shopId); if (c.full) await sync(c.shopId); } catch (e) { log.warn?.(`[pms] ${c.shopId}: ${e.message}`); }
    }
    try { await retry(); } catch (e) { log.warn?.(`[pms] retry: ${e.message}`); }
    await escalate();
  }
  let timer = null, stopped = true, running = null;
  const loop = async () => { if (stopped) return; running = tick().catch((e) => log.error?.('[pms]', e)); await running; running = null; if (!stopped) timer = setTimeout(loop, 30_000); };

  return {
    hasMock: !!mock, sync, pull, receive, retry, deliver, cancel, redeliver, pushRate, escalate, recompute, queue, sender, clientOf, connOf, tick, cancelByShop, autoMap, refresh, firstUnit,
    start() { if (stopped) { stopped = false; timer = setTimeout(loop, 5_000); } return this; },
    async stop() { stopped = true; clearTimeout(timer); await Promise.race([running, new Promise((r) => setTimeout(r, 5000))]); },   // never hold up a restart
  };
}
