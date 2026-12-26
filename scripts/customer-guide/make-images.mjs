// raw PNGs (shoot.mjs) → public/guide/img/*.webp, only the screens build-guide.mjs uses; removes the rest.
import { readFileSync, readdirSync, unlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
const RAW = process.env.OUT || `${tmpdir()}/customer-guide-raw`;
const IMG = `${process.env.GUIDE_DIR || fileURLToPath(new URL('../../public/guide', import.meta.url))}/img`;   // GUIDE_DIR: make.sh --try, a copy to look at
const used = [...new Set([...readFileSync(new URL('./build-guide.mjs', import.meta.url), 'utf8').matchAll(/S\('([a-z0-9-]+)'/g)].map((m) => m[1]))];
mkdirSync(IMG, { recursive: true });
for (const f of readdirSync(IMG)) if (!used.includes(f.replace('.webp', ''))) unlinkSync(`${IMG}/${f}`);
for (const n of used) await sharp(`${RAW}/${n}.png`).resize(640).webp({ quality: 80 }).toFile(`${IMG}/${n}.webp`);
console.log(used.length, 'screens →', IMG);
