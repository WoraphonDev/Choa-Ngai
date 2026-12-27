/* The photos of a hand-over, taken one by one before the step is saved (0054): a booking's (/partner/bookings/:ref) and a rental at the
   counter's (/partner/walk-ins/:id, 0160), the same way.
     POST <base>/photos       one side of one bike (multipart: file, stage, slot, side); a new one replaces the old
     GET  <base>/photos/:id   the photo, shown in place
   of: the column of booking.handover_photos that says whose it is
   owner(tx, c): { id, status, bikes: how many, stage: which photos it takes now ('out', 'in' or none) }, or its own 404 for one that is not this shop's */
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fail } from './errors.js';
import { parse, uuid } from './http.js';
import { MAX_DOC, cleanDocument } from './documents.js';
import { PRIVATE_KEY } from './storage.js';
import { SIDES } from './handover.js';
import { bookHeaders } from '../routes/partner-business.js';

const PhotoIn = z.object({ stage: z.enum(['out', 'in']), slot: z.coerce.number().int().min(0).max(49), side: z.enum(SIDES) });

export function photoRoutes(r, { asShop, storage, base, of, owner }) {
  r.post(`${base}/photos`, bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    const at = parse(PhotoIn, { stage: form.stage, slot: form.slot, side: form.side });
    const file = form.file;
    if (!file || typeof file === 'string') fail(422, 'no_file');
    if (file.size > MAX_DOC) fail(413, 'file_too_large');
    /* whose it is first: a photo for one that cannot take it is not stored at all */
    await asShop(c, async (tx) => {
      const b = await owner(tx, c);
      if (b.stage !== at.stage) fail(409, 'wrong_status', { status: b.status });
      if (at.slot >= b.bikes) fail(422, 'bike_count', { bikes: b.bikes });
    });
    const img = await cleanDocument(Buffer.from(await file.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_an_image'));
    if (img.ext === 'pdf') fail(422, 'not_an_image');
    const sid = c.get('shopId'), key = `private/handovers/${sid}/${randomUUID()}.${img.ext}`;
    await storage.put(key, img.bytes);
    let old = null;
    try {
      const out = await asShop(c, async (tx) => {
        const b = await owner(tx, c);
        if (b.stage !== at.stage) fail(409, 'wrong_status', { status: b.status });
        const [prev] = await tx`update booking.handover_photos set archived_at = now()
          where ${tx(of)} = ${b.id} and stage = ${at.stage} and slot = ${at.slot} and side = ${at.side} and archived_at is null returning file_key`;
        old = prev?.fileKey ?? null;
        const [p] = await tx`insert into booking.handover_photos ${tx({ shop_id: sid, [of]: b.id, stage: at.stage, slot: at.slot, side: at.side,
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

  r.get(`${base}/photos/:photo`, (c) => asShop(c, async (tx) => {
    const b = await owner(tx, c);
    const [p] = await tx`select file_key, file_mime from booking.handover_photos where id = ${parse(uuid, c.req.param('photo'))} and ${tx(of)} = ${b.id}`;
    if (!p || !PRIVATE_KEY.test(p.fileKey) || !storage) fail(404, 'not_found');
    const bytes = await storage.get(p.fileKey);
    if (!bytes) fail(404, 'file_missing');
    return c.body(bytes, 200, { ...bookHeaders(p.fileMime, bytes.length, p.fileKey), 'content-disposition': p.fileMime === 'application/pdf' ? 'attachment' : 'inline' });
  }));
}
