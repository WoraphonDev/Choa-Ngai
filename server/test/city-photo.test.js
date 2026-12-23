/* A destination's cover photo (0076_city_cover_photo.sql, แบบ B in output/design/city-photos): an admin uploads it in
   หลังบ้าน › รายการตัวเลือก › จุดหมาย (server/admin/master.js), and the site's cards read it from /api/cities.
   Two destinations: one made here (it starts with no photo; archived after, its files taken off the storage), and
   Chiang Mai from the seed, which must come back to the photo it started with. Skipped without DATABASE_URL,
   DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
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
const png = (width, height, background = { r: 240, g: 120, b: 40 }) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const WHY = 'ทดสอบรูปปกจุดหมาย';

describe('a destination\'s cover photo', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support, city, storage;
  const call = async (a, path, { token, ...init } = {}) => {
    const isForm = init.body instanceof FormData;
    const res = await a.request(path, { ...init, headers: { ...(!isForm && init.body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: isForm ? init.body : init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const adm = (path, init = {}) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const form = (bytes, reason = WHY) => { const f = new FormData(); f.append('file', new Blob([bytes], { type: 'image/png' }), 'cover.png'); if (reason) f.append('reason', reason); return f; };
  const send = (id, bytes, token = staff) => call(admin, `/api/admin/catalog/cities/${id}/photo`, { token, method: 'POST', body: bytes instanceof FormData ? bytes : form(bytes) });
  const reset = (id, reason = WHY) => adm(`/catalog/cities/${id}/photo${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`, { method: 'DELETE' });
  const listed = async (id) => (await adm('/catalog/cities')).json.rows.find((c) => c.id === id);
  const shown = async (code) => (await call(app, '/api/cities')).json.cities.find((c) => c.code === code)?.photo;
  const keyOf = (url) => url.slice(url.indexOf('uploads/'));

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
    const letters = [...Date.now().toString(26)].map((ch) => String.fromCharCode(97 + parseInt(ch, 26))).join('').slice(-8);   // the code takes a–z only
    const made = await adm('/catalog/cities', { method: 'POST', body: { code: `t${letters}`, slug: `t-photo-${Date.now().toString(36)}`, nameTh: 'เมืองทดสอบรูป', nameEn: 'Photo Test Town',
      nameZh: null, centreNameTh: 'จุดทดสอบ', centreNameEn: 'Test Point', lat: 12.5, lng: 100.5, isIsland: false, sortOrder: 9000, reason: WHY } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    city = made.json.row;
  });
  after(async () => {
    if (city) {
      const keys = await adminDb`select md.storage_key from catalog.city_photos cp join content.media md on md.id = cp.media_id where cp.city_id = ${city.id} and md.storage_key like 'uploads/%'`;
      for (const k of keys) await storage.remove(k.storageKey).catch(() => {});
      await adminDb`update catalog.city_photos set archived_at = now() where city_id = ${city.id} and archived_at is null`;
      await adminDb`update catalog.cities set archived_at = now() where id = ${city.id}`;
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('gives a new destination a cover, replaces it, and takes it off again', async () => {
    assert.equal((await listed(city.id)).photo, null);
    assert.equal(await shown(city.code), null);

    const up = await send(city.id, await png(1400, 900));
    assert.equal(up.status, 201, JSON.stringify(up.json));
    const p = up.json.row.photo;
    assert.match(p.url, new RegExp(`/uploads/cities/${city.id}/[0-9a-f-]{36}\\.jpg$`));
    assert.deepEqual([p.own, p.canReset, p.width, p.height], [true, false, 1400, 900]);   // nothing to go back to: the button says ลบรูป
    assert.ok(p.by && p.at);
    assert.equal((await listed(city.id)).photo.url, p.url);
    assert.equal(await shown(city.code), p.url);
    const meta = await sharp(await storage.get(keyOf(p.url))).metadata();
    assert.deepEqual([meta.format, meta.width], ['jpeg', 1400]);

    /* the same picture again changes nothing */
    assert.equal((await send(city.id, await png(1400, 900))).json.error, 'unchanged');

    /* a bigger one is made 1600 px wide; it takes the old one's place, and the old file goes */
    const again = await send(city.id, await png(3000, 2000, { r: 20, g: 110, b: 200 }));
    assert.equal(again.status, 201, JSON.stringify(again.json));
    assert.equal(again.json.row.photo.width, 1600);
    assert.equal(await storage.get(keyOf(p.url)), null);
    assert.equal(await shown(city.code), again.json.row.photo.url);
    const [{ n }] = await adminDb`select count(*)::int as n from catalog.city_photos where city_id = ${city.id} and archived_at is null`;
    assert.equal(n, 1);

    const [log] = await adminDb`select action, reason, after from sys.audit_log where entity_type = 'catalog.cities' and entity_id = ${city.id} order by id desc limit 1`;
    assert.deepEqual([log.action, log.reason, log.after.photo], ['catalog.photo', WHY, keyOf(again.json.row.photo.url)]);
    /* the destination's own row did not change: a form opened before the upload still saves */
    assert.equal(again.json.row.rowVersion, city.rowVersion);

    assert.equal((await reset(city.id, '')).status, 422);   // taking a photo off needs a reason
    const gone = await reset(city.id);
    assert.equal(gone.status, 200, JSON.stringify(gone.json));
    assert.equal(gone.json.row.photo, null);
    assert.equal(await shown(city.code), null);
    assert.equal(await storage.get(keyOf(again.json.row.photo.url)), null);
    assert.equal((await reset(city.id)).json.error, 'unchanged');

    /* a real photo is bigger than the 1 MB every other request may send (lib/guard.js UPLOADS lets this route take it) */
    const noise = Buffer.alloc(1600 * 1000 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
    const heavy = await sharp(noise, { raw: { width: 1600, height: 1000, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    assert.ok(heavy.length > 2 * 1024 * 1024 && heavy.length < 5 * 1024 * 1024, `${heavy.length} bytes`);
    const big = await send(city.id, heavy);
    assert.equal(big.status, 201, JSON.stringify(big.json));
    assert.equal((await reset(city.id)).status, 200);

    /* a picture taken off before comes back with a new file */
    const back = await send(city.id, await png(3000, 2000, { r: 20, g: 110, b: 200 }), staff);
    assert.equal(back.status, 201, JSON.stringify(back.json));
    assert.ok(await storage.get(keyOf(back.json.row.photo.url)));
    assert.equal(await shown(city.code), back.json.row.photo.url);
  });

  it('puts a seeded destination back on the photo it started with', async () => {
    const cnx = (await adm('/catalog/cities')).json.rows.find((c) => c.code === 'cnx');
    assert.deepEqual([cnx.photo.url, cnx.photo.own, cnx.photo.canReset], ['/photos/places/cnx-1.jpg', false, false]);
    assert.ok(cnx.photo.credit);   // the photographer and licence of the Wikimedia Commons photo
    assert.equal((await reset(cnx.id)).json.error, 'unchanged');   // the starting photo cannot be taken off

    const up = await send(cnx.id, form(await png(1600, 1000, { r: 60, g: 160, b: 90 }), ''));
    assert.equal(up.status, 201, JSON.stringify(up.json));
    try {
      assert.deepEqual([up.json.row.photo.own, up.json.row.photo.canReset], [true, true]);
      assert.equal(await shown('cnx'), up.json.row.photo.url);
      const [log] = await adminDb`select reason, before from sys.audit_log where entity_type = 'catalog.cities' and entity_id = ${cnx.id} order by id desc limit 1`;
      assert.deepEqual([log.reason, log.before.photo], ['อัปโหลดรูปปกจุดหมาย', 'photos/places/cnx-1.jpg']);   // no reason sent: the log says what happened
    } finally {
      const back = await reset(cnx.id);
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.deepEqual([back.json.row.photo.url, back.json.row.photo.own], ['/photos/places/cnx-1.jpg', false]);
    }
    assert.equal(await shown('cnx'), '/photos/places/cnx-1.jpg');
    assert.equal(await storage.get(keyOf(up.json.row.photo.url)), null);
    const live = await adminDb`select sort_order from catalog.city_photos where city_id = ${cnx.id} and archived_at is null order by sort_order`;
    assert.deepEqual(live.map((r) => r.sortOrder), [0, 1, 2]);   // the other two photos were never touched
  });

  it('refuses what is not a photo, too small, upright, or from someone who is not an admin', async () => {
    const bad = async (bytes) => (await send(city.id, bytes)).json.error;
    assert.equal(await bad(Buffer.from('not a picture')), 'not_an_image');
    assert.equal(await bad(await png(1000, 800)), 'image_too_small');    // under 1200 px wide
    assert.equal(await bad(await png(1300, 700)), 'image_too_small');    // under 800 px high
    assert.equal(await bad(await png(900, 1300)), 'not_landscape');
    assert.equal(await bad(await png(1200, 1200)), 'not_landscape');
    const none = new FormData(); none.append('reason', WHY);
    assert.equal((await send(city.id, none)).json.error, 'no_file');
    assert.equal((await send('00000000-0000-7000-8000-000000000000', await png(1400, 900))).status, 404);
    if (support) {
      assert.equal((await send(city.id, await png(1400, 900), support)).status, 403);
      assert.equal((await call(admin, `/api/admin/catalog/cities/${city.id}/photo?reason=${encodeURIComponent(WHY)}`, { token: support, method: 'DELETE' })).status, 403);
    }
    /* nothing of the refused files stays in the storage or the tables */
    const [{ n }] = await adminDb`select count(*)::int as n from content.media where storage_key like ${`uploads/cities/${city.id}/%`} and archived_at is null`;
    assert.equal(n, 1);   // the one cover the first test left
  });
});
