/* A photo from a shop, made safe to show: decoded (anything that is not a real JPEG, PNG, WebP, AVIF or HEIC image is
   refused), turned upright, at most 1600 px on the long side, and written again as a JPEG with no metadata: the GPS
   position, camera and owner in the file are gone. The hash names the result, so the same photo is stored once. */
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const MAX_UPLOAD = 15 * 1024 * 1024;   // phones' photos are 3–12 MB
const FORMATS = new Set(['jpeg', 'png', 'webp', 'avif', 'heif']);

/* A 60-megapixel photo takes ~240 MB while it is decoded. Many at once (a shop sending a batch, or someone sending big
   pictures on purpose) could use up the server's memory, so at most two are decoded at a time; the rest wait their
   turn (QA L17). Every photo, logo and document goes through here. */
const AT_ONCE = 2;
let busy = 0;
const waiting = [];
export async function oneOfFew(work) {
  if (busy >= AT_ONCE) await new Promise((go) => waiting.push(go));   // a finished one hands its place straight over
  else busy += 1;
  try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else busy -= 1; }
}

/** bytes → { bytes, width, height, mime, sha256 }; throws { code: 'not_an_image' | 'image_too_small' } */
export const cleanPhoto = (input, opts) => oneOfFew(() => photo(input, opts));
async function photo(input, { max = 1600, min = 400 } = {}) {
  let meta;
  try { meta = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).metadata(); } catch { meta = null; }
  if (!meta || !FORMATS.has(meta.format)) throw Object.assign(new Error('not_an_image'), { code: 'not_an_image' });
  const upright = (meta.orientation || 1) >= 5 ? { w: meta.height, h: meta.width } : { w: meta.width, h: meta.height };
  if (Math.min(upright.w, upright.h) < min) throw Object.assign(new Error('image_too_small'), { code: 'image_too_small' });
  const { data, info } = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 })
    .rotate()                                                       // by its EXIF orientation, before the EXIF goes
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .jpeg({ quality: 82, mozjpeg: true })                           // no withMetadata(): nothing of the original file is kept
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, mime: 'image/jpeg', sha256: createHash('sha256').update(data).digest('hex') };
}

/** a brand's logo (ads.sponsors.logo_key, 0068): decoded as cleanPhoto does, its long side at least `min` px, then
    centred on a transparent square of `size` px and written as WebP (a logo keeps its transparency, which JPEG loses).
    SVG is not taken: it can carry script. → { bytes, width, height, mime, sha256 } */
export const cleanLogo = (input, opts) => oneOfFew(() => logo(input, opts));
async function logo(input, { size = 512, min = 256 } = {}) {
  let meta;
  try { meta = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).metadata(); } catch { meta = null; }
  if (!meta || !FORMATS.has(meta.format)) throw Object.assign(new Error('not_an_image'), { code: 'not_an_image' });
  if (Math.max(meta.width, meta.height) < min) throw Object.assign(new Error('image_too_small'), { code: 'image_too_small' });
  const { data, info } = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 })
    .rotate()
    .resize({ width: size, height: size, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toColourspace('srgb')
    .webp({ quality: 90, alphaQuality: 100 })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, mime: 'image/webp', sha256: createHash('sha256').update(data).digest('hex') };
}
