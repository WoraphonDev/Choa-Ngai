// Tiny Chrome DevTools Protocol driver: launch headless Chrome, drive a page, save screenshots.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* the Chrome profiles made here (tens of MB each): each is deleted when its page is closed, and when the program ends or is stopped.
   One the caller passes in is theirs, and stays */
const open = new Map();   // folder → its Chrome
const nap = new Int32Array(new SharedArrayBuffer(4));
function drop(dir) {
  try { open.get(dir)?.kill('SIGKILL'); } catch {}
  open.delete(dir);
  /* Chrome's helpers may write for a moment after it is gone */
  for (let i = 0; i < 20; i++) { try { rmSync(dir, { recursive: true, force: true }); return; } catch { Atomics.wait(nap, 0, 0, 100); } }
}
const dropAll = () => [...open.keys()].forEach(drop);
let watching = false;
function watchEnd() {
  if (watching) return;
  watching = true;
  process.on('exit', dropAll);
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => process.exit(code));   // exit runs dropAll
}

export async function launch({ port = 9333, width = 390, height = 844, mobile = true, dpr = 2, profile } = {}) {
  const home = `${tmpdir()}/customer-guide-chrome`;
  mkdirSync(profile || home, { recursive: true });
  const dir = profile || mkdtempSync(`${home}/c-`);
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', '--lang=th-TH', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  if (!profile) { open.set(dir, proc); watchEnd(); }
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.find((t) => t.type === 'page')) break; } catch {} await sleep(200); }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const listeners = [];
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else listeners.forEach((f) => f(m)); });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  const logs = [];
  listeners.push((m) => { if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); });

  const api = {
    send, logs, width, height,
    async eval(expr) { const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
    async goto(url, wait = 1500) { await send('Page.navigate', { url }); await sleep(wait); },
    async hash(h, wait = 1200) { await api.eval(`location.hash = ${JSON.stringify(h)}; window.scrollTo(0,0);`); await sleep(wait); },
    sleep,
    /** click the first element matching css whose text includes `text` (optional) */
    async click(css, text, wait = 700) {
      const ok = await api.eval(`const els=[...document.querySelectorAll(${JSON.stringify(css)})].filter(e=>e.offsetParent!==null||e.getClientRects().length); const e=els.find(e=>${text ? `(e.innerText||e.textContent||e.value||'').includes(${JSON.stringify(text)})` : 'true'}); if(!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true;`);
      if (!ok) throw new Error(`no element ${css} ${text || ''}`);
      await sleep(wait);
    },
    async scrollTo(css, text, block = 'start', offset = 0) {
      const ok = await api.eval(`const els=[...document.querySelectorAll(${JSON.stringify(css)})]; const e=els.find(e=>${text ? `(e.innerText||e.textContent||'').includes(${JSON.stringify(text)})` : 'true'}); if(!e) return false; e.scrollIntoView({block:${JSON.stringify(block)}}); window.scrollBy(0, ${offset}); return true;`);
      if (!ok) throw new Error(`no element to scroll ${css} ${text || ''}`);
      await sleep(500);
    },
    async css(text) { await api.eval(`let s=document.getElementById('__shotcss'); if(!s){s=document.createElement('style');s.id='__shotcss';document.head.appendChild(s);} s.textContent=${JSON.stringify(text)};`); },
    /** box of an element in CSS px (page coords) */
    async box(css, text) { return api.eval(`const e=[...document.querySelectorAll(${JSON.stringify(css)})].find(e=>${text ? `(e.innerText||'').includes(${JSON.stringify(text)})` : 'true'}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x+scrollX,y:r.y+scrollY,w:r.width,h:r.height};`); },
    /** viewport screenshot (or a clip in page coords) */
    async shot(file, clip) {
      const p = { format: 'png', captureBeyondViewport: !!clip };
      if (clip) p.clip = { ...clip, scale: 1 };
      const r = await send('Page.captureScreenshot', p);
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async text() { return api.eval(`return document.querySelector('main')?.innerText || document.body.innerText`); },
    async close() { const done = new Promise((r) => proc.once('exit', r)); send('Browser.close').catch(() => {}); /* not waited for: Chrome may be gone before it answers */ const late = setTimeout(() => proc.kill(), 3000); await done; clearTimeout(late); if (!profile) drop(dir); },
  };
  return api;
}
