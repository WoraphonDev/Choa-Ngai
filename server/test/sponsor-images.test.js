/* A sponsor's logo and ad picture (0068_sponsor_images.sql, แบบ B in output/design/sponsor-images): the back office
   uploads them (server/admin/content.js), the site gets their addresses from /api/sponsors. Makes a sponsor of its own
   (no ad placements, so no ad shows it) and archives it after, with its files taken off the storage: a demo sponsor's
   real pictures are never touched (a new picture removes the one before it). Skipped without DATABASE_URL,
   DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';
import { cleanLogo } from '../lib/images.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const png = (width, height, alpha = true) => sharp({ create: { width, height, channels: alpha ? 4 : 3, background: alpha ? { r: 37, g: 99, b: 235, alpha: 0.9 } : { r: 240, g: 120, b: 40 } } }).png().toBuffer();

describe('a logo is made a transparent square', () => {
  it('keeps a wide logo whole on a 512 px square, as WebP', async () => {
    const out = await cleanLogo(await png(600, 200));
    const meta = await sharp(out.bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ['webp', 512, 512, true]);
    await assert.rejects(cleanLogo(await png(120, 120)), { code: 'image_too_small' });
    await assert.rejects(cleanLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), { code: 'not_an_image' });
  });
});

describe('sponsor pictures', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support, sponsor, storage;
  const call = async (a, path, { token, ...init } = {}) => {
    const isForm = init.body instanceof FormData;
    const res = await a.request(path, { ...init, headers: { ...(!isForm && init.body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: isForm ? init.body : init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const adm = (path, init = {}) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const form = async (bytes, name = 'pic.png', type = 'image/png') => { const f = new FormData(); f.append('file', new Blob([bytes], { type }), name); f.append('reason', 'ทดสอบรูปของแบรนด์'); return f; };
  const listed = async () => (await adm('/sponsors')).json.sponsors.find((s) => s.id === sponsor.id);
  const shown = async () => (await call(app, '/api/sponsors')).json.sponsors.find((s) => s.code === sponsor.code);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    storage = createStorage({ dir: process.env.UPLOAD_DIR || './uploads' });
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, storage, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, storage, log: { error: () => {} } });
    staff = await login('admin@example.com');
    const [sup] = await adminDb`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'support' and p.archived_at is null limit 1`;
    support = sup ? await login(sup.email) : null;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    const made = await adm('/sponsors', { method: 'POST', body: { code: `t-img-${Date.now().toString(36)}`, name: 'Picture Test', tier: 'partner', categoryCode: 'net',
      icon: 'globe', color: '#2563eb', taglineTh: 'แบรนด์ทดสอบรูป', offerTh: 'ข้อเสนอทดสอบรูป', ctaTh: 'รับสิทธิ์', placements: [], adTitleTh: null, adTextTh: null,
      cityId: null, startsOn: today, endsOn: null, reason: 'ทดสอบรูปของแบรนด์' } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    [sponsor] = await adminDb`select id, code from ads.sponsors where id = ${made.json.sponsor.id}`;
  });
  after(async () => {
    if (sponsor) {
      const [now] = await adminDb`select logo_key, image_key from ads.sponsors where id = ${sponsor.id}`;
      for (const k of [now?.logoKey, now?.imageKey]) if (k) await storage.remove(k).catch(() => {});
      await adminDb`update ads.sponsors set logo_key = null, image_key = null, archived_at = now() where id = ${sponsor.id}`;
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('uploads a logo and an ad picture, shows them on the site, and takes them away', async () => {
    const up = await adm(`/sponsors/${sponsor.id}/pictures/logo`, { method: 'POST', body: await form(await png(400, 300)) });
    assert.equal(up.status, 201, JSON.stringify(up.json));
    assert.match(up.json.url, /\/uploads\/sponsors\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/);
    assert.equal((await listed()).logo, up.json.url);
    assert.equal((await shown()).logo, up.json.url);
    const key = up.json.url.slice(up.json.url.indexOf('uploads/'));
    assert.equal((await sharp(await storage.get(key)).metadata()).width, 512);

    /* a new logo takes the old one's place, and the old file goes */
    const again = await adm(`/sponsors/${sponsor.id}/pictures/logo`, { method: 'POST', body: await form(await png(300, 300)) });
    assert.equal(again.status, 201);
    assert.equal(await storage.get(key), null);

    const img = await adm(`/sponsors/${sponsor.id}/pictures/image`, { method: 'POST', body: await form(await png(1200, 900, false)) });
    assert.equal(img.status, 201, JSON.stringify(img.json));
    assert.match(img.json.url, /\.jpg$/);
    assert.equal((await shown()).image, img.json.url);

    const [log] = await adminDb`select action, reason from sys.audit_log where entity_type = 'ads.sponsors' and entity_id = ${sponsor.id} order by id desc limit 1`;
    assert.deepEqual([log.action, log.reason], ['sponsor.image', 'ทดสอบรูปของแบรนด์']);

    /* the row's version moved on: a save with the old one is refused, as for any change by someone else */
    assert.ok(img.json.sponsor.rowVersion > up.json.sponsor.rowVersion);

    const gone = await adm(`/sponsors/${sponsor.id}/pictures/image?reason=${encodeURIComponent('ทดสอบลบภาพ')}`, { method: 'DELETE' });
    assert.equal(gone.status, 200);
    assert.equal((await shown()).image, null);
    assert.equal((await adm(`/sponsors/${sponsor.id}/pictures/image`, { method: 'DELETE' })).json.error, 'unchanged');
  });

  it('refuses what is not a picture, too small, upright, or from someone who is not an admin', async () => {
    const send = (kind, bytes, token = staff) => call(admin, `/api/admin/sponsors/${sponsor.id}/pictures/${kind}`, { token, method: 'POST', body: bytes });
    assert.equal((await send('logo', await form(Buffer.from('not a picture'), 'x.png'))).json.error, 'not_an_image');
    assert.equal((await send('logo', await form(await png(100, 100)))).json.error, 'image_too_small');
    assert.equal((await send('image', await form(await png(700, 500, false)))).json.error, 'image_too_small');
    assert.equal((await send('image', await form(await png(900, 1200, false)))).json.error, 'not_landscape');
    assert.equal((await send('banner', await form(await png(300, 300)))).status, 404);
    if (support) assert.equal((await send('logo', await form(await png(300, 300)), support)).status, 403);
  });
});
