/* The papers a shop sends with its application (0021): uploaded on the join page's status card, kept in the private
   storage, seen only by the applicant (their list) and the back office (each view logged), cleared 90 days after the
   decision. Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';
import { purgeDocuments, sniff } from '../lib/documents.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const photo = (background = '#3a7') => sharp({ create: { width: 900, height: 600, channels: 3, background } })
  .withExif({ IFD0: { Copyright: 'owner name', Artist: 'someone' } }).jpeg().toBuffer();

describe('application documents', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, storage, dir, staff, owner, stranger, appId;
  const call = async (path, { token, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = async (path, { token, ...init } = {}) => {
    const res = await admin.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    return res;
  };
  const send = async (token, id, kind, bytes, name = 'file', type = 'application/octet-stream') => {
    const fd = new FormData();
    if (kind != null) fd.append('kind', kind);
    fd.append('file', new Blob([bytes], { type }), name);
    const res = await app.request(`/api/me/shop-applications/${id}/documents`, { method: 'POST', body: fd, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: res.status, json: await res.json() };
  };
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const newUser = async (tag) => {
    const email = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, ${`ทดสอบเอกสาร ${tag}`}, 'Doc')`;
    return login(email);
  };
  const apply = async (token, name) => {
    const r = await call('/shop-applications', { token, method: 'POST', body: { shopName: name, city: 'cnx', bikes: 4, phone: '0812345678' } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.application.id;
  };
  const files = async (id) => readdir(join(dir, '.private', 'applications', id)).catch(() => []);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-docs-'));
    storage = createStorage({ dir });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} }, storage });
    staff = await login('admin@example.com');
    owner = await newUser('docs-owner');
    stranger = await newUser('docs-other');
    appId = await apply(owner, 'ร้านเอกสารทดสอบอัตโนมัติ');
  });
  after(async () => {
    if (appId) await adm(`/applications/${appId}`, { token: staff, method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ เอาออก' } }).catch(() => {});
    await sql?.end(); await worker?.end(); await adminDb?.end(); await auth?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('knows a file by its first bytes, not its name', () => {
    assert.equal(sniff(PDF), 'pdf');
    assert.equal(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])), 'jpg');
    assert.equal(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
    assert.equal(sniff(Buffer.from('<html><script>alert(1)</script></html>')), null);
  });

  it('takes the papers on an open application: photos cleaned, PDFs kept, a new one replaces the old', async () => {
    assert.equal((await send(null, appId, 'id', await photo(), 'id.jpg', 'image/jpeg')).status, 401);
    const empty = await call(`/me/shop-applications/${appId}/documents`, { token: owner });
    assert.equal(empty.status, 200);
    assert.deepEqual([empty.json.documents.length, empty.json.complete, empty.json.missing, empty.json.open], [0, false, ['id', 'business'], true]);

    const id = await send(owner, appId, 'id', await photo(), 'บัตร ประชาชน.jpg', 'image/jpeg');
    assert.equal(id.status, 201, JSON.stringify(id.json));
    assert.equal(id.json.document.kind, 'id');
    assert.equal(id.json.document.fileName, 'บัตร ประชาชน.jpg');
    assert.equal(id.json.document.mime, 'image/jpeg');
    assert.deepEqual(id.json.missing, ['business']);
    const [row] = await worker`select storage_key, byte_size from shop.application_documents where id = ${id.json.document.id}`;
    assert.match(row.storageKey, new RegExp(`^private/applications/${appId}/[0-9a-f-]{36}\\.jpg$`));
    const kept = await storage.get(row.storageKey);
    assert.equal(kept.length, row.byteSize);
    assert.equal((await sharp(kept).metadata()).exif, undefined);          // nothing of the phone's file data
    assert.equal((await app.request(`/uploads/${row.storageKey.replace('private/', '')}`)).status, 404);   // no public address

    const biz = await send(owner, appId, 'business', PDF, 'reg.pdf', 'application/pdf');
    assert.equal(biz.status, 201);
    assert.equal(biz.json.complete, true);
    assert.ok((await storage.get((await worker`select storage_key from shop.application_documents where id = ${biz.json.document.id}`)[0].storageKey)).equals(PDF));   // as sent

    const again = await send(owner, appId, 'id', await photo('#a37'), 'id-2.jpg', 'image/jpeg');
    assert.equal(again.status, 201);
    const list = (await call(`/me/shop-applications/${appId}/documents`, { token: owner })).json;
    assert.deepEqual(list.documents.map((d) => d.kind), ['id', 'business']);
    assert.equal(list.documents[0].fileName, 'id-2.jpg');
    assert.equal((await files(appId)).length, 2);                          // the replaced photo's file is gone at once
  });

  it('refuses a wrong file type (422) and a file over 10 MB (413), and an unknown kind', async () => {
    assert.equal((await send(owner, appId, 'insurance', Buffer.from('MZ\x90\x00 not a document at all'), 'virus.pdf', 'application/pdf')).json.error, 'not_a_document');
    const html = await send(owner, appId, 'insurance', Buffer.from('<html><body>hi</body></html>'), 'page.png', 'image/png');
    assert.deepEqual([html.status, html.json.error], [422, 'not_a_document']);
    const broken = await send(owner, appId, 'insurance', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]), 'broken.jpg', 'image/jpeg');
    assert.deepEqual([broken.status, broken.json.error], [422, 'not_a_document']);   // looks like a JPEG, does not open as one
    const big = await send(owner, appId, 'insurance', Buffer.concat([PDF.subarray(0, 9), Buffer.alloc(11 * 1024 * 1024, 32), Buffer.from('%%EOF')]), 'big.pdf', 'application/pdf');
    assert.deepEqual([big.status, big.json.error], [413, 'file_too_large']);
    assert.equal((await send(owner, appId, 'passport', PDF, 'x.pdf', 'application/pdf')).status, 422);
    assert.equal((await files(appId)).length, 2);                          // nothing refused was kept
  });

  it('shows the papers only to their applicant; the back office needs its team, and logs each view', async () => {
    const [doc] = (await call(`/me/shop-applications/${appId}/documents`, { token: owner })).json.documents;
    /* another signed-in user: as if there were no such application */
    assert.equal((await call(`/me/shop-applications/${appId}/documents`, { token: stranger })).status, 404);
    assert.equal((await send(stranger, appId, 'insurance', PDF, 'x.pdf', 'application/pdf')).status, 404);
    assert.equal((await call(`/me/shop-applications/${appId}/documents/${doc.id}`, { token: stranger, method: 'DELETE' })).status, 404);
    /* the back office: not signed in, not on the team, then the team */
    const path = `/applications/${appId}/documents/${doc.id}/file`;
    assert.equal((await adm(path)).status, 401);
    assert.equal((await adm(path, { token: owner })).status, 403);
    assert.equal((await adm(`/applications/${appId}/documents`, { token: stranger })).status, 403);
    assert.equal((await app.request(`/api/admin${path}`, { headers: { authorization: `Bearer ${staff}` } })).status, 404);   // the customer API has no back office

    const listed = await (await adm('/applications?status=open&limit=100', { token: staff })).json();
    const mine = listed.applications.find((a) => a.id === appId);
    assert.deepEqual([mine.documents.length, mine.documentsComplete, mine.documentsMissing], [2, true, []]);
    const docs = await (await adm(`/applications/${appId}/documents`, { token: staff })).json();
    assert.deepEqual(docs.documents.map((d) => [d.kind, d.mime]), [['id', 'image/jpeg'], ['business', 'application/pdf']]);

    const before = (await adminDb`select count(*)::int as n from sys.audit_log where action = 'application.document.view' and entity_id = ${doc.id}`)[0].n;
    const res = await adm(path, { token: staff });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.match(res.headers.get('content-disposition'), /^inline/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; sandbox");   // never run as a page (QA L12)
    const [{ storageKey }] = await worker`select storage_key from shop.application_documents where id = ${doc.id}`;
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(await storage.get(storageKey)));
    const [log] = await adminDb`select actor_user_id, after, program_name from sys.audit_log where action = 'application.document.view' and entity_id = ${doc.id} order by id desc limit 1`;
    assert.equal((await adminDb`select count(*)::int as n from sys.audit_log where action = 'application.document.view' and entity_id = ${doc.id}`)[0].n, before + 1);
    assert.equal(log.programName, 'api:admin');
    assert.equal(log.after.applicationId, appId);
    assert.equal(log.actorUserId, (await adminDb`select id from core.users where email = 'admin@example.com'`)[0].id);
  });

  it('lets the applicant take a paper out (its file goes), and the database refuses anyone else', async () => {
    const [doc] = (await call(`/me/shop-applications/${appId}/documents`, { token: owner })).json.documents;
    const out = await call(`/me/shop-applications/${appId}/documents/${doc.id}`, { token: owner, method: 'DELETE' });
    assert.equal(out.status, 200);
    assert.deepEqual([out.json.complete, out.json.missing], [false, ['id']]);
    assert.equal((await files(appId)).length, 1);
    assert.equal((await call(`/me/shop-applications/${appId}/documents/${doc.id}`, { token: owner, method: 'DELETE' })).status, 404);
    assert.equal((await adm(`/applications/${appId}/documents/${doc.id}/file`, { token: staff })).status, 404);   // taken out: not for the team either
    /* the roles: neither the back office nor the worker may delete a row */
    await assert.rejects(adminDb`delete from shop.application_documents where false`, { code: '42501' });
    await assert.rejects(adminDb`update shop.application_documents set archived_at = now() where false`, { code: '42501' });
    await assert.rejects(worker`delete from shop.application_documents where false`, { code: '42501' });
  });

  it('stops uploads once the team decides, records an approval without the papers, and clears files 90 days on', async () => {
    const t = await newUser('docs-approve');
    const id = await apply(t, 'ร้านอนุมัติเอกสารไม่ครบทดสอบ');
    assert.equal((await send(t, id, 'id', await photo('#37a'), 'id.jpg', 'image/jpeg')).status, 201);
    const res = await adm(`/applications/${id}`, { token: staff, method: 'PUT', body: { status: 'approved', note: 'เห็นทะเบียนพาณิชย์ตัวจริงที่ร้าน' } });
    const ok = await res.json();
    assert.equal(res.status, 200, JSON.stringify(ok));
    try {
      const [log] = await adminDb`select reason, after from sys.audit_log where action = 'application.approved' and entity_id = ${id} order by id desc limit 1`;
      assert.match(log.reason, /เอกสารยังไม่ครบ.*ทะเบียนพาณิชย์/);
      assert.deepEqual(log.after.documents, { complete: false, missing: ['business'] });
      const closed = await send(t, id, 'business', PDF, 'reg.pdf', 'application/pdf');
      assert.deepEqual([closed.status, closed.json.error], [409, 'application_closed']);
      const [doc] = (await call(`/me/shop-applications/${id}/documents`, { token: t })).json.documents;
      assert.equal((await call(`/me/shop-applications/${id}/documents/${doc.id}`, { token: t, method: 'DELETE' })).json.error, 'application_closed');
      assert.equal((await call(`/me/shop-applications/${id}/documents`, { token: t })).json.open, false);

      /* not yet due: kept */
      await purgeDocuments({ worker, storage, log: { error: () => {} } });
      assert.equal((await files(id)).length, 1);
      /* decided 91 days ago (the back office role may set verified_at): the file goes, the row stays as history */
      await adminDb`update shop.applications set verified_at = now() - interval '91 days' where id = ${id}`;
      assert.ok(await purgeDocuments({ worker, storage, log: { error: () => {} } }) >= 1);
      assert.equal((await files(id)).length, 0);
      const [row] = await worker`select archived_at, purged_at from shop.application_documents where id = ${doc.id}`;
      assert.ok(row.archivedAt && row.purgedAt);
      assert.equal((await adm(`/applications/${id}/documents/${doc.id}/file`, { token: staff })).status, 404);
    } finally {
      if (ok.application?.shopId) await adm(`/shops/${ok.application.shopId}`, { token: staff, method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ ลบร้านที่สร้างจากใบสมัคร' } });
    }
  });
});
