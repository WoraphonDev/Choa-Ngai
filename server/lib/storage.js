/* Where uploaded files live. Two drivers, picked by storageFromEnv:
   - disk (default): UPLOAD_DIR (default ./uploads), served by the API at /uploads/<key> (server/app.js)
   - s3 (STORAGE=s3): a bucket on any S3 API (Cloudflare R2, AWS S3, MinIO), so several copies of the API can run and
     files are not kept on the API's disk; pages load them from UPLOAD_PUBLIC_URL (the bucket's public address).
   Both have { kind, put, get, remove, url }; nothing else knows where files are.

   Two areas:
   - public  uploads/<kind>/<id>/<uuid>.(jpg|webp): shop photos, anyone may see them (url() gives their address)
   - private private/<kind>/<id>/<uuid>.(pdf|jpg|png): papers a shop sends when it applies (ID card, registration).
     Never reachable from outside: url() refuses them, the back office reads them with get() after its own checks.
     On disk they are kept under <UPLOAD_DIR>/.private/, a folder /uploads/* can never name (SAFE_KEY has no dots);
     with s3 they go to a bucket of their own (S3_PRIVATE_BUCKET), as a public bucket shows every key it holds. */
import { createHash, createHmac } from 'node:crypto';
import { mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/** keys are always uploads/<kind>/<id>/<uuid>.<ext>: nothing else may name a public file */
export const SAFE_KEY = /^uploads\/[a-z]+\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|webp)$/;
/** private/<kind>/<id>/<uuid>.<ext>: files only the API itself may read back */
export const PRIVATE_KEY = /^private\/[a-z]+\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|jpg|png)$/;

const TYPES = { jpg: 'image/jpeg', webp: 'image/webp', png: 'image/png', pdf: 'application/pdf' };
export const contentType = (key) => TYPES[key.slice(key.lastIndexOf('.') + 1)] || 'application/octet-stream';
/* a public file never changes under its name, so it may be kept a year; a private one is not kept by anything on the way */
const PUBLIC_CACHE = 'public, max-age=31536000, immutable';
const PRIVATE_CACHE = 'private, no-store';

const isPrivate = (key) => PRIVATE_KEY.test(key);
function checkKey(key) {
  if (!SAFE_KEY.test(key) && !PRIVATE_KEY.test(key)) throw new Error(`unsafe storage key: ${key}`);
  return key;
}
function publicKey(key) {
  if (isPrivate(key)) throw new Error(`a private file has no address: ${key}`);
  if (!SAFE_KEY.test(key)) throw new Error(`unsafe storage key: ${key}`);
  return key;
}

/* ---------- disk ---------- */
export function createStorage({ dir = './uploads' } = {}) {
  const root = resolve(dir);
  const privateRoot = join(root, '.private');
  /** uploads/shops/a/b.jpg → <root>/shops/a/b.jpg · private/applications/a/b.pdf → <root>/.private/applications/a/b.pdf */
  const pathOf = (key) => {
    checkKey(key);
    const [base, rest] = isPrivate(key) ? [privateRoot, key.slice('private/'.length)] : [root, key.slice('uploads/'.length)];
    const p = resolve(base, rest);
    if (!p.startsWith(base + sep)) throw new Error('outside the upload folder');
    return p;
  };
  return {
    kind: 'disk',
    root,
    pathOf,
    /** write the whole file, or nothing (a temporary name, then rename) */
    async put(key, bytes) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      await writeFile(tmp, bytes);
      await rename(tmp, p);
    },
    /** the file's bytes, or null when there is none */
    async get(key) {
      return readFile(pathOf(key)).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
    },
    async remove(key) { await rm(pathOf(key), { force: true }); },
    /** where pages load a public file: the API's own /uploads/* */
    url: (key) => `/${publicKey(key)}`,
  };
}

/* ---------- AWS Signature Version 4 (docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html) ---------- */
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
/** RFC 3986 encoding, as SigV4 wants it: everything but A-Z a-z 0-9 - _ . ~ */
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
export const EMPTY_SHA256 = sha256('');

/**
 * Sign one request. Returns the headers to send: the given ones, x-amz-date and authorization (host is signed but left
 * out, as fetch sets it itself from the URL). payloadHash: the body's SHA-256 in hex (S3 also wants it sent as
 * x-amz-content-sha256: put that in headers yourself).
 */
export function signV4({ method, url, headers = {}, payloadHash = EMPTY_SHA256, region, service = 's3', accessKeyId, secretAccessKey, date = new Date() }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');   // 20150830T123600Z
  const day = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), host: u.host, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((k) => `${k}:${String(all[k]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  /* the path as it is sent, each piece encoded once (S3 does not normalise it) */
  const path = u.pathname.split('/').map((p) => enc(decodeURIComponent(p))).join('/') || '/';
  const query = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = [method, path, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const { host, ...send } = all;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

/* ---------- s3 ---------- */
export function createS3Storage({ endpoint, region = 'auto', bucket, privateBucket = null, accessKeyId, secretAccessKey, publicUrl, timeoutMs = 20000, fetch: send = globalThis.fetch }) {
  const base = endpoint.replace(/\/+$/, '');
  const pub = publicUrl.replace(/\/+$/, '');
  /* path-style: <endpoint>/<bucket>/<key> (R2 and MinIO take it; AWS still does) */
  const objectUrl = (key) => {
    checkKey(key);
    const b = isPrivate(key) ? privateBucket : bucket;
    if (!b) throw new Error('S3_PRIVATE_BUCKET is not set: private files have nowhere to go');
    return `${base}/${b}/${key.split('/').map(enc).join('/')}`;
  };
  async function call(method, key, { body, headers = {} } = {}) {
    const url = objectUrl(key);
    const payloadHash = body ? sha256(body) : EMPTY_SHA256;
    const signed = signV4({ method, url, headers: { ...headers, 'x-amz-content-sha256': payloadHash }, payloadHash, region, accessKeyId, secretAccessKey });
    let res;
    try {
      res = await send(url, { method, headers: signed, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new Error(`storage: ${method} ${key} did not answer (${e.name === 'TimeoutError' ? `no reply in ${timeoutMs} ms` : e.message})`, { cause: e });
    }
    return res;
  }
  async function failed(method, key, res) {
    const text = await res.text().catch(() => '');
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
    const message = /<Message>([^<]+)<\/Message>/.exec(text)?.[1];
    const err = new Error(`storage: ${method} ${key} failed: ${res.status}${code ? ` ${code}` : ''}${message ? ` (${message})` : ''}`);
    err.status = res.status;
    return err;
  }
  return {
    kind: 's3',
    bucket,
    privateBucket,
    async put(key, bytes) {
      const res = await call('PUT', key, { body: bytes, headers: { 'content-type': contentType(key), 'cache-control': isPrivate(key) ? PRIVATE_CACHE : PUBLIC_CACHE } });
      if (!res.ok) throw await failed('PUT', key, res);
      await res.arrayBuffer().catch(() => {});
    },
    /** the file's bytes, or null when there is none */
    async get(key) {
      const res = await call('GET', key);
      if (res.status === 404) { await res.arrayBuffer().catch(() => {}); return null; }
      if (!res.ok) throw await failed('GET', key, res);
      return Buffer.from(await res.arrayBuffer());
    },
    /** is it there already (scripts/storage/copy-to-bucket.mjs) */
    async has(key) {
      const res = await call('HEAD', key);
      if (res.status === 404) return false;
      if (!res.ok) throw await failed('HEAD', key, res);
      return true;
    },
    async remove(key) {
      const res = await call('DELETE', key);
      if (!res.ok && res.status !== 404) throw await failed('DELETE', key, res);   // S3 answers 204 for a key that is not there
      await res.arrayBuffer().catch(() => {});
    },
    /** where pages load a public file: the bucket's public address */
    url: (key) => `${pub}/${publicKey(key)}`,
  };
}

/* ---------- which one ---------- */
const httpUrl = (name, v) => {
  let u;
  try { u = new URL(v); } catch { u = null; }
  if (!u || !/^https?:$/.test(u.protocol)) throw new Error(`${name} must be an http(s) address, not "${v}"`);
  return v;
};
/** the bucket settings from env; throws naming every one that is missing */
export function s3FromEnv(env = process.env) {
  const need = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'UPLOAD_PUBLIC_URL'];
  const missing = need.filter((k) => !env[k]?.trim());
  if (missing.length) throw new Error(`STORAGE=s3 needs ${missing.join(', ')} (see .env.example)`);
  if (env.S3_PRIVATE_BUCKET && env.S3_PRIVATE_BUCKET === env.S3_BUCKET) throw new Error('S3_PRIVATE_BUCKET must be a bucket of its own, not S3_BUCKET (that one is public)');
  return {
    endpoint: httpUrl('S3_ENDPOINT', env.S3_ENDPOINT.trim()),
    region: env.S3_REGION?.trim() || 'auto',
    bucket: env.S3_BUCKET.trim(),
    privateBucket: env.S3_PRIVATE_BUCKET?.trim() || null,
    accessKeyId: env.S3_ACCESS_KEY_ID.trim(),
    secretAccessKey: env.S3_SECRET_ACCESS_KEY.trim(),
    publicUrl: httpUrl('UPLOAD_PUBLIC_URL', env.UPLOAD_PUBLIC_URL.trim()),
  };
}
export const diskDir = (env = process.env) => env.UPLOAD_DIR || join(process.cwd(), 'uploads');
export function storageFromEnv(env = process.env) {
  const kind = (env.STORAGE || 'disk').trim().toLowerCase();
  if (kind === 's3') return createS3Storage(s3FromEnv(env));
  if (kind !== 'disk') throw new Error(`STORAGE=${env.STORAGE}: use disk (the default) or s3`);
  return createStorage({ dir: diskDir(env) });
}

/** the back office's (server/admin/index.js): the same storage as the API's. In production it must be said, disk included:
 *  the API on a bucket and this one quietly on its disk is papers the team cannot open and photos the site never shows */
export function adminStorageFromEnv(env = process.env) {
  if (env.NODE_ENV === 'production' && !env.STORAGE?.trim()) {
    throw new Error('STORAGE must be set in production, the same for the back office as for the API. '
      + 'In deploy/.env: STORAGE=s3 with the S3_* and ADMIN_S3_* settings, or STORAGE=disk to keep files on this machine (deploy/README.md, step 4)');
  }
  try { return storageFromEnv(env); } catch (e) {
    /* the container's S3_ACCESS_KEY_ID is another line of deploy/.env than the API's */
    if (/S3_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)/.test(e.message)) e.message += '. The back office has a key of its own: ADMIN_S3_ACCESS_KEY_ID and ADMIN_S3_SECRET_ACCESS_KEY in deploy/.env (deploy/README.md, step 4)';
    throw e;
  }
}

/**
 * The address a page shows a stored file at: shop uploads (uploads/...) where the storage serves them, anything else
 * (photos/... shipped in public/: city and bike photos, sample shops) on the site itself. null for no file.
 */
export const mediaUrl = (storage, key) => {
  if (!key) return null;
  if (key.startsWith('private/')) throw new Error(`a private file has no address: ${key}`);
  return key.startsWith('uploads/') && storage ? storage.url(key) : `/${key}`;
};
