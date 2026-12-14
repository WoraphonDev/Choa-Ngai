/* where uploaded files live (server/lib/storage.js): the disk, and a bucket on the S3 API checked against a small
   in-process server that verifies every signature it is sent. No network, no database. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createS3Storage, createStorage, EMPTY_SHA256, mediaUrl, PRIVATE_KEY, SAFE_KEY, signV4, storageFromEnv } from '../lib/storage.js';
import { createApp } from '../app.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const pubKey = () => `uploads/shops/${randomUUID()}/${randomUUID()}.jpg`;
const privKey = (ext = 'pdf') => `private/applications/${randomUUID()}/${randomUUID()}.${ext}`;
const S3 = { S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com', S3_BUCKET: 'photos', S3_ACCESS_KEY_ID: 'AKID', S3_SECRET_ACCESS_KEY: 'secret', UPLOAD_PUBLIC_URL: 'https://img.example.com' };

describe('AWS Signature V4', () => {
  /* the published examples: docs.aws.amazon.com (aws-sig-v4-test-suite get-vanilla, and the S3 "Signature Calculations" examples) */
  it('signs get-vanilla as the AWS test suite does', () => {
    const h = signV4({ method: 'GET', url: 'https://example.amazonaws.com/', region: 'us-east-1', service: 'service',
      accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', date: new Date('2015-08-30T12:36:00Z') });
    assert.equal(h['x-amz-date'], '20150830T123600Z');
    assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, '
      + 'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    assert.ok(!('host' in h));   // fetch sets it from the URL
  });

  const S3_DOC = { region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', date: new Date('2013-05-24T00:00:00Z') };
  it('signs the S3 GET Object example', () => {
    const h = signV4({ ...S3_DOC, method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { Range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_SHA256 } });
    assert.match(h.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  });
  it('signs the S3 PUT Object example (a body, and a $ in the key)', () => {
    const body = 'Welcome to Amazon S3.';
    const h = signV4({ ...S3_DOC, method: 'PUT', url: 'https://examplebucket.s3.amazonaws.com/test$file.text', payloadHash: sha(body),
      headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY', 'x-amz-content-sha256': sha(body) } });
    assert.match(h.authorization, /Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/);
  });
});

describe('keys', () => {
  it('keeps public and private apart', () => {
    const p = pubKey(), q = privKey();
    assert.ok(SAFE_KEY.test(p) && !PRIVATE_KEY.test(p));
    assert.ok(PRIVATE_KEY.test(q) && !SAFE_KEY.test(q));
    for (const k of ['uploads/../private/applications/x.pdf', `uploads/.private/applications/${randomUUID()}/${randomUUID()}.jpg`,
      `uploads/shops/${randomUUID()}/${randomUUID()}.pdf`, `private/applications/${randomUUID()}/${randomUUID()}.webp`, `private/../uploads/a.jpg`])
      assert.ok(!SAFE_KEY.test(k) && !PRIVATE_KEY.test(k), k);
  });
});

describe('disk storage', () => {
  let dir, disk;
  before(async () => { dir = await mkdtemp(join(tmpdir(), 'cn-storage-')); disk = createStorage({ dir }); });
  after(() => rm(dir, { recursive: true, force: true }));

  it('puts, gets and removes public and private files; private ones under .private', async () => {
    const p = pubKey(), q = privKey();
    await disk.put(p, Buffer.from('photo'));
    await disk.put(q, Buffer.from('%PDF-1.7'));
    assert.equal(String(await disk.get(p)), 'photo');
    assert.equal(String(await disk.get(q)), '%PDF-1.7');
    assert.ok(disk.pathOf(q).startsWith(join(disk.root, '.private') + '/'));
    assert.deepEqual((await readdir(disk.root)).sort(), ['.private', 'shops']);
    await disk.remove(q);
    assert.equal(await disk.get(q), null);
    await disk.remove(q);                                   // gone already: no error
    assert.throws(() => disk.pathOf('uploads/../../etc/passwd'), /unsafe/);
  });

  it('url(): /<key> for a public file, refused for a private one', () => {
    const p = pubKey();
    assert.equal(disk.url(p), `/${p}`);
    assert.throws(() => disk.url(privKey()), /private file has no address/);
  });

  it('/uploads/* serves photos, never private papers, whatever the path tries', async () => {
    const app = createApp({ sql: null, auth: null, template: () => '', log: { error: () => {} }, storage: disk });
    const p = pubKey();
    await disk.put(p, Buffer.from('jpeg'));
    const ok = await app.request(`/${p}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/jpeg');
    /* a private file that is really there, in jpg too, so a path that reached it would show */
    const id = randomUUID(), f = randomUUID();
    for (const ext of ['pdf', 'jpg']) await disk.put(`private/applications/${id}/${f}.${ext}`, Buffer.from('secret'));
    /* and a file in the public tree that looks like a private key, to be sure no path climbs out of uploads/ */
    await mkdir(join(dir, 'private', 'applications', id), { recursive: true });
    await writeFile(join(dir, 'private', 'applications', id, `${f}.jpg`), 'secret');
    for (const path of [
      `/private/applications/${id}/${f}.pdf`,
      `/uploads/../private/applications/${id}/${f}.pdf`,
      `/uploads/%2e%2e/private/applications/${id}/${f}.pdf`,
      `/uploads/..%2fprivate/applications/${id}/${f}.jpg`,
      `/uploads/%2e%2e%2f.private/applications/${id}/${f}.jpg`,
      `/uploads/.private/applications/${id}/${f}.jpg`,
      `/uploads/%2eprivate/applications/${id}/${f}.jpg`,
      `/uploads/private/applications/${id}/${f}.jpg`,
      `/uploads/applications/${id}/${f}.pdf`,
      `/uploads/applications/${id}/${f}.jpg`,           // a SAFE_KEY: it names <root>/applications/..., where nothing is
    ]) {
      const res = await app.request(path);
      assert.equal(res.status, 404, path);
      assert.doesNotMatch(await res.text(), /secret/, path);
    }
  });
});

/* ---------- a tiny S3: checks each request's signature the way S3 would, keeps objects in memory ---------- */
function fakeS3({ accessKeyId, secretAccessKey, region }) {
  const objects = new Map(), seen = [];
  let mode = 'ok';
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method, path: req.url, headers: req.headers, body });
    if (mode === 'hang') return;                         // never answers
    if (mode === 'deny') { res.writeHead(403, { 'content-type': 'application/xml' }); return res.end('<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>'); }
    const auth = req.headers.authorization || '';
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=[0-9a-f]{64}$/.exec(auth);
    const amz = req.headers['x-amz-date'];
    const bad = (why) => { res.writeHead(403); res.end(`<Error><Code>SignatureDoesNotMatch</Code><Message>${why}</Message></Error>`); };
    if (!m || m[1] !== accessKeyId || m[3] !== region || !amz?.startsWith(m[2])) return bad('authorization header shape');
    if (req.headers['x-amz-content-sha256'] !== sha(body)) return bad('payload hash');
    const signed = m[4].split(';');
    for (const h of ['host', 'x-amz-date', 'x-amz-content-sha256']) if (!signed.includes(h)) return bad(`${h} not signed`);
    /* sign again from what arrived: the same answer only if method, path, headers and body all came through as signed */
    const date = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
    const headers = Object.fromEntries(signed.filter((h) => h !== 'host' && h !== 'x-amz-date').map((h) => [h, req.headers[h]]));
    const again = signV4({ method: req.method, url: `http://${req.headers.host}${req.url}`, headers, payloadHash: sha(body), region, accessKeyId, secretAccessKey, date });
    if (again.authorization !== auth) return bad('signature');
    const path = decodeURIComponent(req.url);
    if (req.method === 'PUT') { objects.set(path, { body, type: req.headers['content-type'], cache: req.headers['cache-control'] }); res.writeHead(200); return res.end(); }
    const o = objects.get(path);
    if (req.method === 'DELETE') { objects.delete(path); res.writeHead(204); return res.end(); }
    if (!o) { res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
    res.writeHead(200, { 'content-type': o.type, 'content-length': o.body.length });
    return res.end(req.method === 'HEAD' ? undefined : o.body);
  });
  return { server, objects, seen, set mode(v) { mode = v; } };
}

describe('s3 storage', () => {
  const creds = { accessKeyId: 'AKIDTEST', secretAccessKey: 'test/secret+key', region: 'auto' };
  let s3, endpoint, bucket;
  before(async () => {
    s3 = fakeS3(creds);
    await new Promise((ok) => s3.server.listen(0, '127.0.0.1', ok));
    endpoint = `http://127.0.0.1:${s3.server.address().port}`;
    bucket = createS3Storage({ ...creds, endpoint: `${endpoint}/`, bucket: 'photos', privateBucket: 'papers', publicUrl: 'https://img.example.com/', timeoutMs: 300 });
  });
  after(() => { s3.server.closeAllConnections(); return new Promise((ok) => s3.server.close(ok)); });

  it('PUTs a photo path-style, signed, with its type and a year of caching', async () => {
    const key = pubKey(), bytes = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    s3.seen.length = 0;
    await bucket.put(key, bytes);
    const [r] = s3.seen;
    assert.equal(r.method, 'PUT');
    assert.equal(r.path, `/photos/${key}`);
    assert.deepEqual(r.body, bytes);
    assert.equal(r.headers['content-type'], 'image/jpeg');
    assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(r.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    assert.deepEqual(s3.objects.get(`/photos/${key}`).body, bytes);
    assert.equal(await bucket.has(key), true);
    assert.deepEqual(await bucket.get(key), bytes);
  });

  it('DELETEs, and a missing key is no error', async () => {
    const key = pubKey();
    await bucket.put(key, Buffer.from('x'));
    s3.seen.length = 0;
    await bucket.remove(key);
    assert.equal(s3.seen[0].method, 'DELETE');
    assert.equal(s3.seen[0].path, `/photos/${key}`);
    assert.equal(s3.seen[0].body.length, 0);
    assert.equal(s3.objects.has(`/photos/${key}`), false);
    await bucket.remove(key);
    assert.equal(await bucket.has(key), false);
    assert.equal(await bucket.get(key), null);
  });

  it('keeps private papers in their own bucket, uncached, read back with a signed GET', async () => {
    const key = privKey('png');
    await bucket.put(key, Buffer.from('id card'));
    const o = s3.objects.get(`/papers/${key}`);
    assert.equal(String(o.body), 'id card');
    assert.equal(o.type, 'image/png');
    assert.equal(o.cache, 'private, no-store');
    assert.equal(s3.objects.has(`/photos/${key}`), false);
    s3.seen.length = 0;
    assert.equal(String(await bucket.get(key)), 'id card');
    assert.equal(s3.seen[0].method, 'GET');
    assert.match(s3.seen[0].headers.authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date,/);
    assert.throws(() => bucket.url(key), /private file has no address/);
    const noPrivate = createS3Storage({ ...creds, endpoint, bucket: 'photos', publicUrl: 'https://img.example.com' });
    await assert.rejects(noPrivate.put(privKey(), Buffer.from('x')), /S3_PRIVATE_BUCKET is not set/);
  });

  it('a refusal or no answer is a clear error', async () => {
    s3.mode = 'deny';
    await assert.rejects(bucket.put(pubKey(), Buffer.from('x')), /storage: PUT uploads\/shops\/.+ failed: 403 AccessDenied \(Access Denied\)/);
    s3.mode = 'hang';
    await assert.rejects(bucket.remove(pubKey()), /storage: DELETE .+ did not answer \(no reply in 300 ms\)/);
    s3.mode = 'ok';
    const wrong = createS3Storage({ ...creds, secretAccessKey: 'not-it', endpoint, bucket: 'photos', publicUrl: 'https://img.example.com' });
    await assert.rejects(wrong.put(pubKey(), Buffer.from('x')), /403 SignatureDoesNotMatch \(signature\)/);
    await assert.rejects(bucket.put('uploads/../../x.jpg', Buffer.from('x')), /unsafe storage key/);
  });

  it('url(): the bucket\'s public address; /uploads/* sends old links there, never for private keys', async () => {
    const key = pubKey();
    assert.equal(bucket.url(key), `https://img.example.com/${key}`);
    const app = createApp({ sql: null, auth: null, template: () => '', log: { error: () => {} }, storage: bucket });
    const res = await app.request(`/${key}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), `https://img.example.com/${key}`);
    assert.equal((await app.request(`/uploads/../${privKey()}`)).status, 404);
    assert.equal((await app.request(`/uploads/applications/${randomUUID()}/${randomUUID()}.pdf`)).status, 404);
  });
});

describe('mediaUrl', () => {
  it('uploads from the storage, the site\'s own photos/ from the site', () => {
    const s3 = storageFromEnv({ STORAGE: 's3', ...S3 }), disk = createStorage({ dir: tmpdir() });
    const key = pubKey();
    assert.equal(mediaUrl(s3, key), `https://img.example.com/${key}`);
    assert.equal(mediaUrl(disk, key), `/${key}`);
    assert.equal(mediaUrl(s3, 'photos/places/phuket-1.jpg'), '/photos/places/phuket-1.jpg');
    assert.equal(mediaUrl(null, key), `/${key}`);
    assert.equal(mediaUrl(s3, null), null);
    assert.throws(() => mediaUrl(s3, privKey()), /private file has no address/);
  });
});

describe('storageFromEnv', () => {
  it('disk unless STORAGE=s3', () => {
    assert.equal(storageFromEnv({}).kind, 'disk');
    assert.equal(storageFromEnv({ STORAGE: '', ...S3 }).kind, 'disk');
    const d = storageFromEnv({ STORAGE: 'disk', UPLOAD_DIR: '/var/tmp/cn-up' });
    assert.equal(d.root, '/var/tmp/cn-up');
    const s = storageFromEnv({ STORAGE: 'S3', ...S3, S3_PRIVATE_BUCKET: 'papers' });
    assert.equal(s.kind, 's3');
    assert.equal(s.bucket, 'photos');
    assert.equal(s.privateBucket, 'papers');
    assert.throws(() => storageFromEnv({ STORAGE: 'ftp' }), /STORAGE=ftp: use disk \(the default\) or s3/);
  });

  it('STORAGE=s3 stops at start, naming what is missing or wrong', () => {
    assert.throws(() => storageFromEnv({ STORAGE: 's3' }),
      { message: 'STORAGE=s3 needs S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, UPLOAD_PUBLIC_URL (see .env.example)' });
    assert.throws(() => storageFromEnv({ STORAGE: 's3', ...S3, S3_SECRET_ACCESS_KEY: ' ' }), /needs S3_SECRET_ACCESS_KEY \(/);
    assert.throws(() => storageFromEnv({ STORAGE: 's3', ...S3, UPLOAD_PUBLIC_URL: 'img.example.com' }), /UPLOAD_PUBLIC_URL must be an http\(s\) address/);
    assert.throws(() => storageFromEnv({ STORAGE: 's3', ...S3, S3_ENDPOINT: 'ftp://x' }), /S3_ENDPOINT must be an http\(s\) address/);
    assert.throws(() => storageFromEnv({ STORAGE: 's3', ...S3, S3_PRIVATE_BUCKET: 'photos' }), /S3_PRIVATE_BUCKET must be a bucket of its own/);
  });
});
