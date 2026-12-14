/* Downloads the photos listed in scripts/photos.config.json from Wikimedia Commons into public/photos/
   and writes src/data/photos.json: for every photo its file, size, author, licence and source page (the credits).
   Run: npm run photos        (needs Node 18+ and a network connection; safe to run again, it overwrites) */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = { 'User-Agent': 'DemoPhotoFetch/1.0 (local prototype; freely licensed photos, credited)' };
const WIDTH = { models: 960, places: 1280 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (html = '') => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

async function get(url, as = 'json') {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: UA });
    if (res.ok) return as === 'json' ? res.json() : Buffer.from(await res.arrayBuffer());
    if (attempt >= 4) throw new Error(`${res.status} ${url}`);
    await wait(3000 * (attempt + 1));   // 429: asked too fast
  }
}

/** imageinfo for up to 50 titles at once → { 'File:x.jpg': info } */
async function info(titles, width) {
  const q = new URLSearchParams({ action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: width, titles: titles.map((t) => `File:${t}`).join('|') });
  const d = await get(`https://commons.wikimedia.org/w/api.php?${q}`);
  const norm = Object.fromEntries((d.query.normalized || []).map((n) => [n.to, n.from]));
  const out = {};
  for (const p of Object.values(d.query.pages)) if (p.imageinfo) out[(norm[p.title] || p.title).replace(/^File:/, '').replace(/_/g, ' ')] = p.imageinfo[0];
  return out;
}

const config = JSON.parse(await readFile(join(root, 'scripts/photos.config.json'), 'utf8'));
/* a photo already here under the same title is not fetched again (pass --force to fetch everything) */
const before = await readFile(join(root, 'src/data/photos.json'), 'utf8').then(JSON.parse).catch(() => ({}));
const force = process.argv.includes('--force');
const have = async (file) => readFile(join(root, 'public', file)).then((b) => b.length, () => 0);
const manifest = { models: {}, places: {} };
let bytes = 0, files = 0;
for (const kind of ['models', 'places']) {
  const all = Object.values(config[kind]).flat();
  const meta = await info(all, WIDTH[kind]);
  await mkdir(join(root, 'public/photos', kind), { recursive: true });
  for (const [key, titles] of Object.entries(config[kind])) {
    manifest[kind][key] = [];
    for (const [i, title] of titles.entries()) {
      const ii = meta[title];
      if (!ii) { console.warn(`!! not found on Commons: ${title}`); continue; }
      const m = ii.extmetadata || {};
      const ext = extname(new URL(ii.thumburl).pathname).toLowerCase() || '.jpg';
      const file = `photos/${kind}/${key}-${i + 1}${ext}`;
      const old = before[kind]?.[key]?.[i], kept = !force && old?.title === title.replace(/\.\w+$/, '') && old.src === file ? await have(file) : 0;
      const buf = kept ? null : await get(ii.thumburl, 'buffer');
      if (buf) await writeFile(join(root, 'public', file), buf);
      bytes += buf ? buf.length : kept; files++;
      manifest[kind][key].push({
        src: file, w: ii.thumbwidth, h: ii.thumbheight, title: title.replace(/\.\w+$/, ''),
        author: text(m.Artist?.value) || 'ไม่ระบุ', license: text(m.LicenseShortName?.value) || '?', licenseUrl: m.LicenseUrl?.value || '', page: ii.descriptionurl,
      });
      if (buf) { console.log(`${file}  ${(buf.length / 1024).toFixed(0)} kB  ${text(m.LicenseShortName?.value)}`); await wait(700); }
    }
  }
}
await writeFile(join(root, 'src/data/photos.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(`\n${files} files, ${(bytes / 1048576).toFixed(1)} MB → public/photos/, credits → src/data/photos.json`);
