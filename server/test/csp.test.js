/* The pages' Content-Security-Policy is written once (csp.config.js) and reaches the browser twice: in each built page and
   as a header from Caddy (FIX-26). Reads files only. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { caddyFile, csp } from '../../csp.config.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('FIX-26 · the content policy', () => {
  it('lets in this site, the map and the photo bucket, and nothing else', () => {
    const p = Object.fromEntries(csp({}).split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
    assert.deepEqual(p['default-src'], ["'self'"]);
    assert.deepEqual(p['script-src'], ["'self'"]);
    assert.deepEqual([p['form-action'], p['base-uri'], p['object-src'], p['frame-src']], [["'self'"], ["'self'"], ["'none'"], ['blob:']]);   // blob: a PDF the page fetched itself (src/pdf-view.js)
    assert.deepEqual([...csp({}).matchAll(/https?:[^ ;]*/g)].map(String), ['https://tiles.openfreemap.org']);
    assert.match(csp({ UPLOAD_PUBLIC_URL: 'https://img.example.com/x' }), /img-src 'self' data: blob: https:\/\/img\.example\.com;/);
  });

  it('is one text: the build and Caddy both take it from there', () => {
    const vite = read('vite.config.js'), caddy = read('deploy/Caddyfile');
    assert.doesNotMatch(vite, /script-src/);
    assert.match(vite, /fileName: 'csp\.caddy', source: caddyFile\(CSP\)/);
    assert.match(caddy, /\n\timport \/srv\/dist\/csp\.caddy\n/);
    assert.doesNotMatch(caddy.replace(/#.*/g, ''), /script-src/);
    assert.equal(caddyFile("default-src 'self'").split('\n')[1], `header Content-Security-Policy "default-src 'self'; frame-ancestors 'none'"`);
  });

  it('only the PDF viewer draws a frame, and nothing an <object>', () => {
    const files = readdirSync(new URL('../../src', import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
    assert.ok(files.length > 100);
    assert.deepEqual(files.filter((f) => /<(iframe|object|embed)\b/.test(read(`src/${f}`).replace(/\/\*[\s\S]*?\*\//g, ''))), ['pdf-view.js']);
  });

  it('no page has a script written into it: the header would stop it', () => {
    for (const p of ['index.html', 'partner/index.html', 'admin/index.html', 'public/guide/index.html']) {
      for (const m of read(p).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) assert.ok(/\bsrc="/.test(m[1]) && !m[2].trim(), `${p}: ${m[0].slice(0, 80)}`);
      assert.doesNotMatch(read(p), /\son[a-z]+="/, p);
    }
  });
});
