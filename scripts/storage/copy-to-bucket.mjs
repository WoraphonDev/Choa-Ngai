/* Moving an install's files from the disk to a bucket (server/lib/storage.js):
     node --env-file-if-exists=.env scripts/storage/copy-to-bucket.mjs [--dry-run]
   Reads every file under UPLOAD_DIR (default ./uploads) and puts it in the bucket under the same key, skipping keys
   the bucket has already (HEAD), so it can run again after a stop or just before switching over. Needs the S3_* and
   UPLOAD_PUBLIC_URL settings (STORAGE itself may still be disk while copying). Private papers (<UPLOAD_DIR>/.private)
   go to S3_PRIVATE_BUCKET; with none set they are left where they are and counted as skipped.
   Files are only copied: the disk keeps its copy until you remove it yourself. */
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { createS3Storage, createStorage, diskDir, PRIVATE_KEY, s3FromEnv, SAFE_KEY } from '../../server/lib/storage.js';

const dryRun = process.argv.includes('--dry-run');
const disk = createStorage({ dir: diskDir() });
const s3cfg = s3FromEnv(process.env);
const bucket = createS3Storage(s3cfg);

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch((err) => { if (err.code === 'ENOENT') return []; throw err; })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}
/** <root>/shops/a/b.jpg → uploads/shops/a/b.jpg · <root>/.private/x/a/b.pdf → private/x/a/b.pdf */
const keyOf = (file) => {
  const rel = relative(disk.root, file).split(sep).join('/');
  return rel.startsWith('.private/') ? `private/${rel.slice('.private/'.length)}` : `uploads/${rel}`;
};

const n = { copied: 0, there: 0, skipped: 0, failed: 0 };
const files = [];
for await (const f of walk(disk.root)) files.push(f);
console.log(`${files.length} files under ${disk.root} → ${s3cfg.endpoint} bucket ${s3cfg.bucket}${s3cfg.privateBucket ? ` (private: ${s3cfg.privateBucket})` : ''}${dryRun ? ' · dry run' : ''}`);

async function one(file) {
  const key = keyOf(file);
  if (!SAFE_KEY.test(key) && !PRIVATE_KEY.test(key)) { n.skipped++; console.log(`skip  ${key} (not a stored file: a .tmp left by a stop, or something else)`); return; }
  if (PRIVATE_KEY.test(key) && !s3cfg.privateBucket) { n.skipped++; console.log(`skip  ${key} (no S3_PRIVATE_BUCKET)`); return; }
  try {
    if (await bucket.has(key)) { n.there++; return; }
    if (!dryRun) await bucket.put(key, await disk.get(key));
    n.copied++;
    console.log(`${dryRun ? 'would copy' : 'copied'}  ${key}`);
  } catch (e) {
    n.failed++;
    console.error(`FAILED ${key}: ${e.message}`);
  }
}
/* a few at a time: quick enough, and kind to the bucket's rate limits */
const queue = [...files];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await one(queue.shift()); }));

console.log(`${dryRun ? 'would copy' : 'copied'} ${n.copied} · already there ${n.there} · skipped ${n.skipped} · failed ${n.failed}`);
if (n.failed) process.exit(1);
