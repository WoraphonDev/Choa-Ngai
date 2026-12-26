/* รถแต่ละคัน (/partner/#/fleet › รถแต่ละคัน) and the photos of a hand-over (/partner/#/bookings/<ref>), 0054, lib/handover.js.
     GET    /partner/bikes                         the shop's bikes, with the booking each is out on
     POST   /partner/bikes                         add a bike (owner or manager)
     PATCH  /partner/bikes/:id                     change it (owner or manager, rowVersion)
     DELETE /partner/bikes/:id                     take it out of the list (not while it is out)
     GET    /partner/bookings/:ref/handover        the hand-over on record, the photos taken so far, the bikes that can go out
     POST   /partner/bookings/:ref/photos          a photo of one side of one bike (multipart: file, stage, slot, side); a new one replaces the old
     GET    /partner/bookings/:ref/photos/:id      the photo, shown in place
   The hand-over itself is saved with the booking's step: POST /partner/bookings/:ref/pickup|return { handover } (routes/partner.js). */
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { FIRST } from '../lib/rental-parts.js';
import { fail } from '../lib/errors.js';
import { body, parse, ref, uuid } from '../lib/http.js';
import { MAX_DOC, cleanDocument } from '../lib/documents.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { BikeIn, SIDES, bikesOf, handoverOf, notReady, photosOf } from '../lib/handover.js';
import { teamReturnOf } from '../lib/late-return.js';
import { bookHeaders } from './partner-business.js';

const shownBike = (k) => ({ ...k, ready: !notReady(k) });

export function bikesRoutes(r, { asShop, audit, storage, manager }) {
  r.get('/bikes', (c) => asShop(c, async (tx) => c.json({ bikes: (await bikesOf(tx, c.get('shopId'))).map(shownBike) })));

  const row = (v) => ({ fleet_line_id: v.fleetLineId, plate_no: v.plateNo, plate_province: v.plateProvince, model_year: v.modelYear, color: v.color,
    odometer_km: v.odometerKm, insurance_expires_on: v.insuranceExpiresOn, tax_expires_on: v.taxExpiresOn, status: v.status,
    status_note: v.status === 'repair' ? v.statusNote : null });
  const lineOf = async (tx, c, id) => {
    const [f] = await tx`select id from shop.fleet_lines where id = ${id} and shop_id = ${c.get('shopId')} and archived_at is null`;
    if (!f) fail(422, 'unknown_model');
  };
  const samePlate = (e) => { if (e?.code === '23505' && e.constraint_name === 'bikes_plate') fail(409, 'plate_taken'); throw e; };

  r.post('/bikes', async (c) => {
    const v = parse(BikeIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      await lineOf(tx, c, v.fleetLineId);
      const [k] = await tx`insert into shop.bikes ${tx({ shop_id: c.get('shopId'), ...row(v) })} returning id`.catch(samePlate);
      const [after] = await bikesOf(tx, c.get('shopId'), tx`k.id = ${k.id}`);
      await audit(tx, c, 'bike.create', 'shop.bikes', k.id, null, row(v));
      return c.json({ bike: shownBike(after) }, 201);
    });
  });

  r.patch('/bikes/:id', async (c) => {
    const id = parse(uuid, c.req.param('id')), v = parse(BikeIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const [before] = await bikesOf(tx, c.get('shopId'), tx`k.id = ${id}`);
      if (!before) fail(404, 'unknown_bike');
      if (v.rowVersion != null && v.rowVersion !== before.rowVersion) fail(409, 'changed_by_someone_else', { rowVersion: before.rowVersion });
      await lineOf(tx, c, v.fleetLineId);
      await tx`update shop.bikes set ${tx(row(v))} where id = ${id}`.catch(samePlate);
      const [after] = await bikesOf(tx, c.get('shopId'), tx`k.id = ${id}`);
      await audit(tx, c, 'bike.update', 'shop.bikes', id, before, after);
      return c.json({ bike: shownBike(after) });
    });
  });

  r.delete('/bikes/:id', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const id = parse(uuid, c.req.param('id'));
    const [k] = await bikesOf(tx, c.get('shopId'), tx`k.id = ${id}`);
    if (!k) fail(404, 'unknown_bike');
    if (k.outRef) fail(409, 'bike_out', { ref: k.outRef });
    await tx`update shop.bikes set archived_at = now() where id = ${id}`;
    await audit(tx, c, 'bike.archive', 'shop.bikes', id, k, null);
    return c.json({ ok: true });
  }));

  /* ---------- the hand-over of one booking ---------- */
  const bookingOf = async (tx, c) => {
    const [b] = await tx`select id, status, bike_count, deposit_amount from booking.bookings
                         where id = ${FIRST(tx, tx`x.ref_no = ${parse(ref, c.req.param('ref'))}`)} and shop_id = ${c.get('shopId')} and not unconfirmed and status <> 'awaiting_payment'`;
    return b || fail(404, 'unknown_booking');
  };

  r.get('/bookings/:ref/handover', (c) => asShop(c, async (tx) => {
    const b = await bookingOf(tx, c);
    const [handover, photos, teamReturn, opens, bikes] = await Promise.all([handoverOf(tx, b.id), photosOf(tx, b.id), teamReturnOf(tx, b.id), tx`select d::text as day from booking.opens_on_return(${b.id}) d order by 1`,
      b.status === 'confirmed' ? bikesOf(tx, c.get('shopId')) : []]);
    /* opens: the days others could book the moment the bikes are marked as back (0114) */
    return c.json({ handover, photos, teamReturn, opens: opens.map((x) => x.day), bikes: bikes.map((k) => ({ ...shownBike(k), why: notReady(k) })) });
  }));

  const PhotoIn = z.object({ stage: z.enum(['out', 'in']), slot: z.coerce.number().int().min(0).max(49), side: z.enum(SIDES) });
  r.post('/bookings/:ref/photos', bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    const at = parse(PhotoIn, { stage: form.stage, slot: form.slot, side: form.side });
    const file = form.file;
    if (!file || typeof file === 'string') fail(422, 'no_file');
    if (file.size > MAX_DOC) fail(413, 'file_too_large');
    /* the booking first: a photo for a booking that cannot take it is not stored at all */
    await asShop(c, async (tx) => {
      const b = await bookingOf(tx, c);
      if (b.status !== (at.stage === 'out' ? 'confirmed' : 'picked_up')) fail(409, 'wrong_status', { status: b.status });
      if (at.slot >= b.bikeCount) fail(422, 'bike_count', { bikes: b.bikeCount });
    });
    const img = await cleanDocument(Buffer.from(await file.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_an_image'));
    if (img.ext === 'pdf') fail(422, 'not_an_image');
    const sid = c.get('shopId'), key = `private/handovers/${sid}/${randomUUID()}.${img.ext}`;
    await storage.put(key, img.bytes);
    let old = null;
    try {
      const out = await asShop(c, async (tx) => {
        const b = await bookingOf(tx, c);
        if (b.status !== (at.stage === 'out' ? 'confirmed' : 'picked_up')) fail(409, 'wrong_status', { status: b.status });
        const [prev] = await tx`update booking.handover_photos set archived_at = now()
          where booking_id = ${b.id} and stage = ${at.stage} and slot = ${at.slot} and side = ${at.side} and archived_at is null returning file_key`;
        old = prev?.fileKey ?? null;
        const [p] = await tx`insert into booking.handover_photos ${tx({ shop_id: sid, booking_id: b.id, stage: at.stage, slot: at.slot, side: at.side,
          file_key: key, file_mime: img.mime, file_size: img.bytes.length, file_sha256: img.sha256 })} returning id, stage, slot, side`;
        return p;
      });
      if (old) await storage.remove(old).catch(() => {});
      return c.json({ photo: out }, 201);
    } catch (e) {
      await storage.remove(key).catch(() => {});
      throw e;
    }
  });

  r.get('/bookings/:ref/photos/:id', (c) => asShop(c, async (tx) => {
    const b = await bookingOf(tx, c);
    const [p] = await tx`select file_key, file_mime from booking.handover_photos where id = ${parse(uuid, c.req.param('id'))} and booking_id = ${b.id}`;
    if (!p || !PRIVATE_KEY.test(p.fileKey) || !storage) fail(404, 'not_found');
    const bytes = await storage.get(p.fileKey);
    if (!bytes) fail(404, 'file_missing');
    return c.body(bytes, 200, { ...bookHeaders(p.fileMime, bytes.length, p.fileKey), 'content-disposition': p.fileMime === 'application/pdf' ? 'attachment' : 'inline' });
  }));
}
