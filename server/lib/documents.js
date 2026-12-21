/* The papers a shop sends with its application (0021, "แบบ B" of item 11): the owner's ID card, the business
   registration, and a sample of the bikes' insurance. They are kept in the private area of the storage
   (lib/storage.js: private/applications/<application>/<uuid>.pdf|jpg|png), which has no address: the applicant's API
   (routes/applications.js) writes them, the back office (admin/app.js) reads them back, logging every view.

   A file is what it says it is or it is refused: its first bytes must be a PDF, JPEG or PNG. Photos are written again
   with sharp (upright, no EXIF: the GPS position and camera in a phone's photo are gone), PDFs are kept as they are.
   Files go 90 days after the team approved or turned down the application (purgeDocuments, run by server/reminders.js). */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { oneOfFew } from './images.js';

/** kind → required for the team to check the shop. The page words them (partner-join.js, admin applications.js). */
export const KINDS = { id: true, business: true, insurance: false };
export const REQUIRED = Object.keys(KINDS).filter((k) => KINDS[k]);
/** for the change history (the back office's audit reason when it approves without them) */
export const KIND_NAMES = { id: 'บัตรประชาชนเจ้าของร้าน', business: 'ทะเบียนพาณิชย์หรือหนังสือรับรองบริษัท', insurance: 'ประกันภัยรถ' };
export const MAX_DOC = 10 * 1024 * 1024;
/** uploads an application may make in all (replacing counts too), so one account cannot fill the storage */
export const MAX_UPLOADS = 30;
/** days a decided application's files are kept */
export const KEEP_DAYS = 90;

const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** what the first bytes say the file is: 'pdf' | 'jpg' | 'png' | null */
export function sniff(b) {
  if (!b || b.length < 8) return null;
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' };

/**
 * bytes → { bytes, ext, mime, sha256 } ready to store; throws { code: 'not_a_document' | 'file_too_large' | 'empty_file' }.
 * A photo keeps its format and enough pixels to read small print (3000 px on the long side), nothing else of the file.
 */
export const cleanDocument = (input) => oneOfFew(() => document(input));
async function document(input) {
  if (!input?.length) fail('empty_file');
  if (input.length > MAX_DOC) fail('file_too_large');
  const ext = sniff(input);
  if (!ext) fail('not_a_document');
  if (ext === 'pdf') {
    /* a real PDF ends with %%EOF (some writers add a few bytes after it) */
    if (!input.subarray(Math.max(0, input.length - 2048)).toString('latin1').includes('%%EOF')) fail('not_a_document');
    return { bytes: input, ext, mime: MIME.pdf, sha256: sha256(input) };
  }
  let meta;
  try { meta = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).metadata(); } catch { meta = null; }
  if (!meta || meta.format !== (ext === 'jpg' ? 'jpeg' : 'png')) fail('not_a_document');
  const img = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).rotate()
    .resize({ width: 3000, height: 3000, fit: 'inside', withoutEnlargement: true });
  const bytes = await (ext === 'jpg' ? img.jpeg({ quality: 88, mozjpeg: true }) : img.png({ compressionLevel: 9 })).toBuffer();   // no withMetadata()
  if (bytes.length > MAX_DOC) fail('file_too_large');
  return { bytes, ext, mime: MIME[ext], sha256: sha256(bytes) };
}

/** a name to show: no folders, no control characters, at most 120 characters */
export const cleanName = (name, ext) => {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>"]/g, '').trim().slice(-120);
  return base || `document.${ext}`;
};

/** an application's documents in use, oldest kind first: [{ id, kind, fileName, mime, byteSize, createdAt }] */
export const documentsOf = (tx, applicationId) => tx`
  select id, kind, file_name, mime, byte_size, created_at from shop.application_documents
  where application_id = ${applicationId} and archived_at is null
  order by array_position(array['id', 'business', 'insurance'], kind)`;

/** { complete, missing: ['id', 'business'] } from the documents in use */
export const completeness = (docs) => {
  const have = new Set(docs.map((d) => d.kind));
  const missing = REQUIRED.filter((k) => !have.has(k));
  return { complete: missing.length === 0, missing };
};

/**
 * Remove from the storage the files that are not needed any more, then mark their rows (purged_at). On the worker
 * connection (it reads every application). Each pass takes at most `batch` rows:
 *  - a file the applicant took out or replaced (the API removes it at once; this catches one whose removal failed)
 *  - every file of an application approved or turned down more than KEEP_DAYS ago, or taken out as spam that long ago
 * Returns how many files went.
 */
export async function purgeDocuments({ worker, storage, log = console, batch = 50, keepDays = KEEP_DAYS }) {
  if (!storage) return 0;
  return worker.begin(async (tx) => {
    const due = await tx`
      select d.id, d.storage_key from shop.application_documents d join shop.applications a on a.id = d.application_id
      where d.purged_at is null and (
        d.archived_at is not null
        or (a.status in ('approved', 'rejected') and a.verified_at < now() - make_interval(days => ${keepDays}))
        or a.archived_at < now() - make_interval(days => ${keepDays}))
      order by d.created_at limit ${batch} for update of d skip locked`;
    let n = 0;
    for (const d of due) {
      try { await storage.remove(d.storageKey); } catch (e) { log.error?.('documents: could not remove', d.storageKey, e.message); continue; }
      await tx`update shop.application_documents set purged_at = now(), archived_at = coalesce(archived_at, now()) where id = ${d.id}`;
      n++;
    }
    return n;
  });
}
