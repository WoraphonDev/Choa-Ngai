/* The back office keeps files where the API does. In production each container has only the settings that
   deploy/docker-compose.yml names, so these tests run the two servers with exactly those: a setting left out of that file
   fails here, not on the VPS. The bucket is a small S3 in this process (fake-s3.js); no real key or bucket is used.
   The parts that need the database are skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { checkProductionConfig } from '../../scripts/check-production-config.mjs';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { createStorage, storageFromEnv } from '../lib/storage.js';
import { fakeS3 } from './fake-s3.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
/** the environment: lines of one service in docker-compose.yml: { NAME: 'the value as written' } */
function written(service) {
  const compose = read('deploy/docker-compose.yml');
  const at = compose.indexOf(`\n  ${service}:\n`), block = compose.slice(at, compose.indexOf('\n\n', at));
  const env = block.slice(block.indexOf('\n    environment:\n'));
  return Object.fromEntries([...env.matchAll(/^ {6}([A-Z][A-Z0-9_]*): (.*?)(?:\s+#.*)?$/gm)].map((m) => [m[1], m[2].replace(/^"(.*)"$/, '$1')]));
}
/** what that container is given for a deploy/.env */
const given = (service, dotenv) => Object.fromEntries(Object.entries(written(service))
  .map(([k, v]) => [k, v.replace(/\$\{([A-Z0-9_]+)(?::([-?])([^}]*))?\}/g, (_, name, how, word = '') => dotenv[name] || (how === '-' ? word : ''))]));

const API_KEY = ['AKIDAPI', 'api/secret+key'], ADMIN_KEY = ['AKIDADMIN', 'admin/secret+key'];
const SECRET = 'test-secret-'.padEnd(40, 'x');
const WHY = 'ทดสอบที่เก็บไฟล์หลังบ้าน';
const dotenv = (endpoint = 'https://acc.r2.cloudflarestorage.com') => ({
  NODE_ENV: 'production', TRUST_PROXY: '2', BETTER_AUTH_SECRET: SECRET, ADMIN_URL: 'https://admin.example.com', DB_ADMIN_PASSWORD: 'x',
  STORAGE: 's3', S3_ENDPOINT: endpoint, S3_REGION: 'auto', S3_BUCKET: 'photos', S3_PRIVATE_BUCKET: 'papers', UPLOAD_PUBLIC_URL: 'https://img.example.com',
  S3_ACCESS_KEY_ID: API_KEY[0], S3_SECRET_ACCESS_KEY: API_KEY[1], ADMIN_S3_ACCESS_KEY_ID: ADMIN_KEY[0], ADMIN_S3_SECRET_ACCESS_KEY: ADMIN_KEY[1],
});

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

describe('files, with the two servers set up as docker-compose.yml does', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let s3, dir, env, sql, worker, adminDb, auth, app, admin, staff, appId, model;
  const login = async (email) => (await (await app.request('/api/auth/dev/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })).json()).token;
  const call = (server, path, token, method = 'GET', body) => server.request(path, { method, body: body instanceof FormData ? body : body && JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) && { 'content-type': 'application/json' }) } });
  const upload = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); return f; };
  const signedBy = (r) => /Credential=([^/]+)\//.exec(r.headers.authorization)?.[1];

  before(async () => {
    s3 = fakeS3({ keys: Object.fromEntries([API_KEY, ADMIN_KEY]), region: 'auto' });
    await new Promise((done) => s3.server.listen(0, '127.0.0.1', done));
    dir = await mkdtemp(join(tmpdir(), 'cn-admin-disk-'));   // the back office's own disk, where nothing should end up
    env = dotenv(`http://127.0.0.1:${s3.server.address().port}`);
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage: storageFromEnv(given('api', env)) });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} }, storage: storageFromEnv({ ...given('admin', env), UPLOAD_DIR: dir }) });
    staff = await login('admin@example.com');
  });
  after(async () => {
    if (appId) await call(admin, `/api/admin/applications/${appId}`, staff, 'DELETE', { reason: WHY });
    if (model) {
      await adminDb`update catalog.bike_model_photos set archived_at = now() where bike_model_id = ${model} and archived_at is null`;
      await adminDb`update content.media set archived_at = now() where storage_key like ${`uploads/models/${model}/%`} and archived_at is null`;
      await adminDb`update catalog.bike_models set archived_at = now() where id = ${model}`;
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end(), auth?.close()]);
    s3?.server.closeAllConnections(); s3?.server.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('the team opens a paper a shop sent through the API', async () => {
    const email = `admin-storage-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ทดสอบที่เก็บไฟล์', 'Files')`;
    const owner = await login(email);
    const applied = await (await call(app, '/api/shop-applications', owner, 'POST', { shopName: 'ร้านทดสอบที่เก็บไฟล์', city: 'cnx', bikes: 4, phone: '0812345678' })).json();
    appId = applied.application.id;
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
    const sent = await call(app, `/api/me/shop-applications/${appId}/documents`, owner, 'POST', upload({ kind: 'business', file: new Blob([pdf], { type: 'application/pdf' }) }));
    assert.equal(sent.status, 201);
    const { document } = await sent.json();

    s3.seen.length = 0;
    const opened = await call(admin, `/api/admin/applications/${appId}/documents/${document.id}/file`, staff);
    const bytes = Buffer.from(await opened.arrayBuffer());
    assert.equal(opened.status, 200, String(bytes));
    assert.deepEqual(bytes, pdf);
    assert.deepEqual(s3.seen.map((r) => [r.method, r.path.split('/')[1], signedBy(r)]), [['GET', 'papers', ADMIN_KEY[0]]]);   // with its own key
  });

  it('a photo the team uploads is where the customer site loads it from', async () => {
    const type = (await (await call(admin, '/api/admin/catalog/bike-types', staff)).json()).rows.find((t) => !t.archivedAt);
    const code = `t_store_${Date.now().toString(36)}`;
    const made = await (await call(admin, '/api/admin/catalog/bike-models', staff, 'POST', { code, name: 'Storage Test 125', bikeTypeId: type.id, engineCc: 125, gear: 'auto',
      tankLitres: 5, seats: 2, descriptionTh: null, descriptionEn: null, reason: WHY })).json();
    model = made.row.id;
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 17, g: 93, b: 201 } } }).png().toBuffer();
    const sent = await call(admin, `/api/admin/catalog/bike-models/${model}/photos`, staff, 'POST', upload({ file: new Blob([png], { type: 'image/png' }), reason: WHY }));
    assert.equal(sent.status, 201);

    const { models } = await (await app.request('/api/models')).json();
    const [{ src }] = models.find((m) => m.code === code).photos;
    assert.ok(src.startsWith(`https://img.example.com/uploads/models/${model}/`), src);
    assert.ok(s3.objects.has(src.replace('https://img.example.com', '/photos')), `the customer site loads ${src}, which is not in the bucket`);
    assert.deepEqual(await readdir(dir), []);   // nothing on the back office's disk

    /* files from before, on the disk both containers mount: scripts/storage/copy-to-bucket.mjs moves them (deploy/README.md) */
    const old = `uploads/cities/${randomUUID()}/${randomUUID()}.jpg`;
    await createStorage({ dir }).put(old, Buffer.from('jpeg'));
    const copy = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/storage/copy-to-bucket.mjs', import.meta.url))], { env: { PATH: process.env.PATH, ...given('api', env), UPLOAD_DIR: dir } });
    assert.equal(await new Promise((done) => copy.on('close', done)), 0);
    assert.ok(s3.objects.has(`/photos/${old}`));
  });
});

describe('deploy/: the back office is given the API\'s storage', () => {
  it('every storage setting of the API, with a key of its own', () => {
    const api = written('api'), admin = written('admin');
    const names = Object.keys(api).filter((k) => /^(STORAGE|S3_.+|UPLOAD_.+)$/.test(k));
    assert.ok(names.length >= 8, names.join());
    for (const k of names) assert.equal(admin[k], /ACCESS_KEY/.test(k) ? `\${ADMIN_${k}:-}` : api[k], k);
    assert.ok(!Object.values(api).some((v) => v.includes('ADMIN_S3_')));      // neither container holds the other's key (QA M15)
    assert.ok(!Object.values(admin).some((v) => /\$\{S3_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)\b/.test(v)));
  });

  it('.env.example names every one, and the image has the script that moves old files', () => {
    const example = read('deploy/.env.example');
    for (const v of Object.values(written('admin')).filter((x) => /\{(STORAGE|ADMIN_S3_|S3_|UPLOAD_)/.test(x))) {
      const name = /\{([A-Z0-9_]+)/.exec(v)[1];
      assert.match(example, new RegExp(`^${name}=`, 'm'), name);
    }
    assert.match(read('Dockerfile'), /\/app\/scripts\/storage\/copy-to-bucket\.mjs/);
  });

  it('the config check passes what each container is given, and says what is missing', () => {
    const admin = (extra) => checkProductionConfig({ ...given('admin', { ...dotenv(), ...extra }) }, { service: 'admin' }).errors;
    assert.deepEqual(admin(), []);
    assert.deepEqual(admin({ ADMIN_S3_ACCESS_KEY_ID: '', ADMIN_S3_SECRET_ACCESS_KEY: '' }),
      ['Missing S3_ACCESS_KEY_ID (ADMIN_S3_ACCESS_KEY_ID in deploy/.env)', 'Missing S3_SECRET_ACCESS_KEY (ADMIN_S3_SECRET_ACCESS_KEY in deploy/.env)']);
    assert.ok(admin({ STORAGE: '' }).some((m) => m.includes('STORAGE=s3')));
    assert.ok(admin({ S3_PRIVATE_BUCKET: '' }).includes('Missing S3_PRIVATE_BUCKET'));
    /* deploy/.env as a whole: the back office's key is there, and is not the API's */
    const whole = (extra) => checkProductionConfig({ ...dotenv(), ...extra }).errors.filter((m) => /S3_/.test(m));
    assert.deepEqual(whole(), []);
    assert.deepEqual(whole({ ADMIN_S3_SECRET_ACCESS_KEY: '' }), ['Missing ADMIN_S3_SECRET_ACCESS_KEY']);
    const same = whole({ ADMIN_S3_ACCESS_KEY_ID: API_KEY[0], ADMIN_S3_SECRET_ACCESS_KEY: API_KEY[1] });
    assert.equal(same.length, 1);
    assert.match(same[0], /ADMIN_S3_ACCESS_KEY_ID must be a key of its own/);
    assert.ok(!same[0].includes(API_KEY[0]));   // no value is printed
    assert.ok(checkProductionConfig({ ADMIN_S3_SECRET_ACCESS_KEY: 'x' }, { service: 'api' }).errors.some((m) => m.startsWith('ADMIN_S3_SECRET_ACCESS_KEY must not be set')));
  });
});

describe('server/admin/index.js does not start on the disk without a word', () => {
  /** starts it as the container does; ends at its first word that it listens, or when it stops by itself */
  const start = (extra) => new Promise((done) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('../admin/index.js', import.meta.url))],
      { env: { PATH: process.env.PATH, ...given('admin', { ...dotenv(), ...extra }), ADMIN_PORT: String(20000 + Math.floor(Math.random() * 20000)) } });
    let err = '', up = false;
    const timer = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.stderr.on('data', (d) => { err += d; });
    p.stdout.on('data', () => { up = true; p.kill('SIGKILL'); });
    p.on('close', () => { clearTimeout(timer); done({ up, err }); });
  });

  it('STORAGE not set: stops, and says how to set it', async () => {
    const r = await start({ STORAGE: '' });
    assert.equal(r.up, false);
    assert.match(r.err, /STORAGE must be set in production/);
  });
  it('STORAGE=s3 without its key: stops, naming the line in deploy/.env', async () => {
    const r = await start({ ADMIN_S3_ACCESS_KEY_ID: '', ADMIN_S3_SECRET_ACCESS_KEY: '' });
    assert.equal(r.up, false);
    assert.match(r.err, /ADMIN_S3_ACCESS_KEY_ID/);
    assert.ok(!r.err.includes(API_KEY[1]));
  });
  it('starts with everything set, and with STORAGE=disk said out loud', async () => {
    for (const extra of [{}, { STORAGE: 'disk' }]) { const r = await start(extra); assert.equal(r.up, true, r.err); }
  });
});
