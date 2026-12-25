/* A tiny S3 for the tests: checks each request's signature the way S3 would, keeps objects in memory (by /bucket/key).
   keys: { <access key id>: <secret> }, every key it lets in. */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { signV4 } from '../lib/storage.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');

export function fakeS3({ keys, region }) {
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
    const accessKeyId = m?.[1], secretAccessKey = Object.hasOwn(keys, accessKeyId ?? '') ? keys[accessKeyId] : null;
    if (!secretAccessKey || m[3] !== region || !amz?.startsWith(m[2])) return bad('authorization header shape');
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
