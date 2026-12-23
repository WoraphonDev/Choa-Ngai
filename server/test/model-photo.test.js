/* A bike model's photos (0077_bike_model_photos_edit.sql, output/design/model-photos): an admin adds, changes and
   takes them off in หลังบ้าน › รายการตัวเลือก › รุ่นรถ (server/admin/master.js), at most four a model, and the site reads
   them from /api/models. Two models: one made here (it starts with no photo; archived after, its files taken off the
   storage), and Honda Scoopy i from the seed, which must come back to the two photos it started with.
   The pictures here are not the ones of city-photo.test.js: the same picture is stored once (content.media.sha256).
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const png = (width, height, background) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const RED = { r: 200, g: 30, b: 90 }, TEAL = { r: 10, g: 140, b: 150 }, SAND = { r: 220, g: 200, b: 150 }, PLUM = { r: 110, g: 40, b: 130 }, LIME = { r: 150, g: 210, b: 40 }, GREY = { r: 90, g: 96, b: 104 };
const WHY = 'ทดสอบรูปรุ่นรถ';
const NOBODY = '00000000-0000-7000-8000-000000000000';

describe('a bike model\'s photos', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support, model, storage;
  const call = async (a, path, { token, ...init } = {}) => {
    const isForm = init.body instanceof FormData;
    const res = await a.request(path, { ...init, headers: { ...(!isForm && init.body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: isForm ? init.body : init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const adm = (path, init = {}) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const form = (bytes, { reason = WHY, replace } = {}) => { const f = new FormData(); f.append('file', new Blob([bytes], { type: 'image/png' }), 'bike.png'); if (reason) f.append('reason', reason); if (replace) f.append('replace', replace); return f; };
  const send = (id, bytes, opts, token = staff) => call(admin, `/api/admin/catalog/bike-models/${id}/photos`, { token, method: 'POST', body: bytes instanceof FormData ? bytes : form(bytes, opts) });
  const why = (reason) => (reason ? `?reason=${encodeURIComponent(reason)}` : '');
  const drop = (id, photoId, reason = WHY, token = staff) => call(admin, `/api/admin/catalog/bike-models/${id}/photos/${photoId}${why(reason)}`, { token, method: 'DELETE' });
  const reset = (id, reason = WHY, token = staff) => call(admin, `/api/admin/catalog/bike-models/${id}/photos${why(reason)}`, { token, method: 'DELETE' });
  const listed = async (id) => (await adm('/catalog/bike-models')).json.rows.find((m) => m.id === id);
  const shown = async (code) => (await call(app, '/api/models')).json.models.find((m) => m.code === code)?.photos.map((p) => p.src);
  const keyOf = (url) => url.slice(url.indexOf('uploads/'));
  const urls = (row) => row.photos.map((p) => p.url);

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
    const type = (await adm('/catalog/bike-types')).json.rows.find((t) => !t.archivedAt);
    const made = await adm('/catalog/bike-models', { method: 'POST', body: { code: `t_photo_${Date.now().toString(36)}`, name: 'Photo Test 125', bikeTypeId: type.id, engineCc: 125, gear: 'auto',
      tankLitres: 5, seats: 2, descriptionTh: null, descriptionEn: null, reason: WHY } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    model = made.json.row;
  });
  after(async () => {
    if (model) {
      const keys = await adminDb`select md.id, md.storage_key from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id where bp.bike_model_id = ${model.id} and md.storage_key like 'uploads/%'`;
      for (const k of keys) await storage.remove(k.storageKey).catch(() => {});
      await adminDb`update catalog.bike_model_photos set archived_at = now() where bike_model_id = ${model.id} and archived_at is null`;
      if (keys.length) await adminDb`update content.media set archived_at = now() where id = any(${keys.map((k) => k.id)}::uuid[]) and archived_at is null`;
      await adminDb`update catalog.bike_models set archived_at = now() where id = ${model.id}`;
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('gives a new model photos up to four, changes one in its place, and takes one off', async () => {
    const start = await listed(model.id);
    assert.deepEqual([start.photos, start.maxPhotos, start.canResetPhotos], [[], 4, false]);
    assert.deepEqual(await shown(model.code), []);

    const up = await send(model.id, await png(1200, 900, RED));
    assert.equal(up.status, 201, JSON.stringify(up.json));
    const [p] = up.json.row.photos;
    assert.match(p.url, new RegExp(`/uploads/models/${model.id}/[0-9a-f-]{36}\\.jpg$`));
    assert.deepEqual([up.json.row.photos.length, p.own, p.width, p.height, p.credit], [1, true, 1200, 900, null]);
    assert.ok(p.id && p.by && p.at);
    assert.deepEqual(urls(await listed(model.id)), [p.url]);
    assert.deepEqual(await shown(model.code), [p.url]);
    const meta = await sharp(await storage.get(keyOf(p.url))).metadata();
    assert.deepEqual([meta.format, meta.width], ['jpeg', 1200]);
    /* the model's own row did not change: a form opened before the upload still saves */
    assert.equal(up.json.row.rowVersion, model.rowVersion);

    /* the same picture again changes nothing; a square one goes after the first */
    assert.equal((await send(model.id, await png(1200, 900, RED))).json.error, 'unchanged');
    const two = await send(model.id, await png(1000, 1000, TEAL));
    assert.equal(two.status, 201, JSON.stringify(two.json));
    assert.deepEqual([urls(two.json.row)[0], two.json.row.photos.length], [p.url, 2]);
    const second = two.json.row.photos[1];

    /* a bigger one in the first photo's place: made 1600 px wide, it stays first, and the old file goes */
    const swap = await send(model.id, await png(3200, 2400, SAND), { replace: p.id });
    assert.equal(swap.status, 201, JSON.stringify(swap.json));
    assert.deepEqual([swap.json.row.photos.length, swap.json.row.photos[0].width, swap.json.row.photos[1].url], [2, 1600, second.url]);
    assert.notEqual(swap.json.row.photos[0].url, p.url);
    assert.equal(await storage.get(keyOf(p.url)), null);
    assert.deepEqual(await shown(model.code), urls(swap.json.row));
    const [log] = await adminDb`select action, reason, before, after from sys.audit_log where entity_type = 'catalog.bike_models' and entity_id = ${model.id} order by id desc limit 1`;
    assert.deepEqual([log.action, log.reason, log.before.photo, log.after.photo], ['catalog.model_photo', WHY, keyOf(p.url), keyOf(swap.json.row.photos[0].url)]);
    assert.equal((await send(model.id, await png(1200, 900, PLUM), { replace: p.id })).json.error, 'changed');   // that photo is no longer there

    /* a real photo is bigger than the 1 MB every other request may send (lib/guard.js UPLOADS lets this route take it) */
    const noise = Buffer.alloc(1500 * 1100 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 6007) % 241;
    const heavy = await sharp(noise, { raw: { width: 1500, height: 1100, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    assert.ok(heavy.length > 2 * 1024 * 1024 && heavy.length < 5 * 1024 * 1024, `${heavy.length} bytes`);
    assert.equal((await send(model.id, heavy)).status, 201);
    const four = await send(model.id, await png(1200, 900, PLUM));
    assert.equal(four.status, 201, JSON.stringify(four.json));
    assert.equal(four.json.row.photos.length, 4);
    const full = await send(model.id, await png(1200, 900, LIME));
    assert.deepEqual([full.status, full.json.error, full.json.max], [409, 'too_many', 4]);
    /* a full model still takes a new photo in the place of one it has */
    const last = await send(model.id, await png(1200, 900, LIME), { replace: four.json.row.photos[3].id });
    assert.equal(last.status, 201, JSON.stringify(last.json));
    assert.deepEqual(urls(last.json.row).slice(0, 3), urls(four.json.row).slice(0, 3));

    /* taking one off needs a reason; its file goes, the others keep their order */
    assert.equal((await drop(model.id, second.id, '')).status, 422);
    const off = await drop(model.id, second.id);
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.deepEqual(urls(off.json.row), urls(last.json.row).filter((u) => u !== second.url));
    assert.equal(await storage.get(keyOf(second.url)), null);
    assert.deepEqual(await shown(model.code), urls(off.json.row));
    assert.equal((await drop(model.id, second.id)).status, 404);
    const [gone] = await adminDb`select action, before from sys.audit_log where entity_type = 'catalog.bike_models' and entity_id = ${model.id} order by id desc limit 1`;
    assert.deepEqual([gone.action, gone.before.photo], ['catalog.model_photo_remove', keyOf(second.url)]);

    /* a picture taken off before comes back with a new file, after the others */
    const back = await send(model.id, await png(1000, 1000, TEAL));
    assert.equal(back.status, 201, JSON.stringify(back.json));
    assert.ok(await storage.get(keyOf(back.json.row.photos[3].url)));
    assert.deepEqual(urls(back.json.row).slice(0, 3), urls(off.json.row));
    /* a model added later has no starting photos to go back to */
    assert.equal((await reset(model.id)).json.error, 'unchanged');
  });

  it('puts a seeded model back on the photos it started with', async () => {
    const START = ['/photos/models/scoopy-1.jpg', '/photos/models/scoopy-2.jpg'];
    const scoopy = (await adm('/catalog/bike-models')).json.rows.find((m) => m.code === 'scoopy');
    assert.deepEqual([urls(scoopy), scoopy.photos.map((p) => p.own), scoopy.canResetPhotos], [START, [false, false], false]);
    assert.ok(scoopy.photos.every((p) => p.credit && !p.by && !p.at));   // the photographer and licence of the Wikimedia Commons photo
    assert.deepEqual(await shown('scoopy'), START);
    assert.equal((await reset(scoopy.id)).json.error, 'unchanged');

    const up = await send(scoopy.id, form(await png(1280, 960, GREY), { reason: '', replace: scoopy.photos[0].id }));
    assert.equal(up.status, 201, JSON.stringify(up.json));
    try {
      assert.deepEqual([up.json.row.photos.map((p) => p.own), up.json.row.photos[1].url, up.json.row.canResetPhotos], [[true, false], START[1], true]);
      assert.deepEqual(await shown('scoopy'), urls(up.json.row));
      const [log] = await adminDb`select reason, before from sys.audit_log where entity_type = 'catalog.bike_models' and entity_id = ${scoopy.id} order by id desc limit 1`;
      assert.deepEqual([log.reason, log.before.photo], ['เปลี่ยนรูปรุ่นรถ', 'photos/models/scoopy-1.jpg']);   // no reason sent: the log says what happened
      /* the other starting photo taken off too: its file is the site's own and stays */
      const off = await drop(scoopy.id, up.json.row.photos[1].id);
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.deepEqual([urls(off.json.row), off.json.row.canResetPhotos], [[up.json.row.photos[0].url], true]);
    } finally {
      const back = await reset(scoopy.id);
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.deepEqual([urls(back.json.row), back.json.row.photos.map((p) => p.own), back.json.row.canResetPhotos], [START, [false, false], false]);
    }
    assert.deepEqual(await shown('scoopy'), START);
    assert.equal(await storage.get(keyOf(up.json.row.photos[0].url)), null);
    const live = await adminDb`select sort_order from catalog.bike_model_photos where bike_model_id = ${scoopy.id} and archived_at is null order by sort_order`;
    assert.deepEqual(live.map((r) => r.sortOrder), [0, 1]);
    const [log] = await adminDb`select action, after from sys.audit_log where entity_type = 'catalog.bike_models' and entity_id = ${scoopy.id} order by id desc limit 1`;
    assert.deepEqual([log.action, log.after.photos], ['catalog.model_photo_reset', START.map((u) => u.slice(1))]);
  });

  it('refuses what is not a photo, too small, upright, or from someone who is not an admin', async () => {
    const had = urls(await listed(model.id));
    const bad = async (bytes, opts) => (await send(model.id, bytes, opts)).json.error;
    assert.equal(await bad(Buffer.from('not a picture')), 'not_an_image');
    assert.equal(await bad(await png(940, 800, GREY)), 'image_too_small');    // under 960 px wide
    assert.equal(await bad(await png(1000, 700, GREY)), 'image_too_small');   // under 720 px high
    assert.equal(await bad(await png(900, 1300, GREY)), 'portrait');
    assert.equal(await bad(await png(1200, 900, GREY), { replace: NOBODY }), 'changed');   // a photo this model does not have
    assert.equal((await send(model.id, await png(1200, 900, GREY), { replace: 'x' })).status, 422);
    const none = new FormData(); none.append('reason', WHY);
    assert.equal((await send(model.id, none)).json.error, 'no_file');
    assert.equal((await send(NOBODY, await png(1200, 900, GREY))).status, 404);
    assert.equal((await drop(model.id, NOBODY)).status, 404);
    assert.equal((await drop(NOBODY, NOBODY)).status, 404);
    assert.equal((await reset(NOBODY)).status, 404);
    if (support) {
      assert.equal((await send(model.id, await png(1200, 900, GREY), {}, support)).status, 403);
      assert.equal((await drop(model.id, NOBODY, WHY, support)).status, 403);
      assert.equal((await reset(model.id, WHY, support)).status, 403);
    }
    /* nothing of the refused files stays in the storage or the tables */
    assert.deepEqual(urls(await listed(model.id)), had);
    const [{ n }] = await adminDb`select count(*)::int as n from content.media where storage_key like ${`uploads/models/${model.id}/%`} and archived_at is null`;
    assert.equal(n, had.length);
  });
});
