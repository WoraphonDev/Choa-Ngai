/* The papers a shop sends with its application (0021, lib/documents.js): on the join page's status card
   (/partner/#/join), after the short application form. Only the applicant, signed in, and only while the application
   is open (new, contacted); RLS enforces the same. Files go to the private area of the storage, never to /uploads. */
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { parse, userId, uuid } from '../lib/http.js';
import { KINDS, MAX_DOC, MAX_UPLOADS, cleanDocument, cleanName, completeness, documentsOf } from '../lib/documents.js';

const OPEN = new Set(['new', 'contacted']);   // and needs_fix until its date (0058): the applicant may still change papers
const kind = z.enum(Object.keys(KINDS));

const audit = (tx, c, action, entityId, after) => tx`
  insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, program_name)
  values (${c.get('userId')}, ${action}, 'shop.application_documents', ${String(entityId)}, 'normal', ${after ? tx.json(after) : null}, 'api:customer')`;

export function applicationRoutes(sql, { storage = null } = {}) {
  const r = new Hono();
  const as = (c, fn) => withCtx(sql, { userId: userId(c) }, fn);
  /** the user's own application (RLS hides everyone else's: 404 for them too) */
  const mine = async (tx, c) => {
    const [a] = await tx`select id, status, fix_due_at, archived_at from shop.applications where id = ${parse(uuid, c.req.param('id'))}`;
    if (!a || a.archivedAt) fail(404, 'unknown_application');
    return a;
  };
  const isOpen = (a) => OPEN.has(a.status) || (a.status === 'needs_fix' && new Date(a.fixDueAt) > new Date());
  const answer = async (tx, a) => {
    const documents = await documentsOf(tx, a.id);
    return { documents, ...completeness(documents), open: isOpen(a) };
  };

  r.get('/me/shop-applications/:id/documents', (c) => as(c, async (tx) => c.json(await answer(tx, await mine(tx, c)))));

  /* multipart: file, kind · a new file of a kind replaces the one before (its file goes at once) */
  r.post('/me/shop-applications/:id/documents', bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    const a = await as(c, async (tx) => {                       // before the work of reading the file
      const app = await mine(tx, c);
      if (!isOpen(app)) fail(409, 'application_closed');
      const [{ n }] = await tx`select count(*)::int as n from shop.application_documents where application_id = ${app.id}`;
      if (n >= MAX_UPLOADS) fail(429, 'too_many_uploads');
      return app;
    });
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    const k = parse(kind, typeof form.kind === 'string' ? form.kind : '');
    const file = form.file;
    if (!file || typeof file === 'string') fail(422, 'no_file');
    if (file.size > MAX_DOC) fail(413, 'file_too_large');
    const doc = await cleanDocument(Buffer.from(await file.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_a_document'));
    const key = `private/applications/${a.id}/${randomUUID()}.${doc.ext}`;
    await storage.put(key, doc.bytes);
    let old = [];
    try {
      const out = await as(c, async (tx) => {
        const app = await mine(tx, c);
        if (!isOpen(app)) fail(409, 'application_closed');
        old = await tx`update shop.application_documents set archived_at = now()
                       where application_id = ${app.id} and kind = ${k} and archived_at is null returning id, storage_key`;
        const [d] = await tx`insert into shop.application_documents (application_id, kind, storage_key, file_name, mime, byte_size, sha256)
          values (${app.id}, ${k}, ${key}, ${cleanName(file.name, doc.ext)}, ${doc.mime}, ${doc.bytes.length}, ${doc.sha256})
          returning id, kind, file_name, mime, byte_size, created_at`;
        await audit(tx, c, 'application.document.add', d.id, { applicationId: app.id, kind: k, mime: doc.mime, byteSize: doc.bytes.length, replaced: old[0]?.id ?? null });
        return { document: d, ...(await answer(tx, app)) };
      });
      for (const o of old) await storage.remove(o.storageKey).catch(() => {});   // the job marks it purged (lib/documents.js)
      return c.json(out, 201);
    } catch (e) {
      await storage.remove(key).catch(() => {});
      throw e;
    }
  });

  r.delete('/me/shop-applications/:id/documents/:doc', async (c) => {
    const docId = parse(uuid, c.req.param('doc'));
    const { key, out } = await as(c, async (tx) => {
      const app = await mine(tx, c);
      if (!isOpen(app)) fail(409, 'application_closed');
      const [d] = await tx`update shop.application_documents set archived_at = now()
                           where id = ${docId} and application_id = ${app.id} and archived_at is null returning id, kind, storage_key`;
      if (!d) fail(404, 'unknown_document');
      await audit(tx, c, 'application.document.remove', d.id, { applicationId: app.id, kind: d.kind });
      return { key: d.storageKey, out: await answer(tx, app) };
    });
    if (storage) await storage.remove(key).catch(() => {});
    return c.json(out);
  });

  return r;
}
