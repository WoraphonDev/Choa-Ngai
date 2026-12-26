/* A chat drawn again while someone is writing in it: the words, the cursor and what is picked stay, a word being put together is not cut
   off, and what is on the screen is read */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { keepChat } = await vite.ssrLoadModule('/src/chat-room.js');
  const heard = {};
  const newBox = () => ({ value: '', selectionStart: 0, selectionEnd: 0, selectionDirection: 'none', scrollTop: 0, dispatchEvent() { this.selectionStart = this.selectionEnd = this.value.length; }, focus() { document.activeElement = this; this.selectionStart = this.selectionEnd = this.value.length; }, setSelectionRange(a, b, w) { this.selectionStart = a; this.selectionEnd = b; this.selectionDirection = w; } });
  let box = newBox();
  globalThis.document = { visibilityState: 'visible', activeElement: null, querySelector: () => box, addEventListener: (k, f) => { (heard[k] ||= new Set()).add(f); }, removeEventListener: (k, f) => heard[k]?.delete(f) };
  const fire = (k, e) => [...(heard[k] || [])].forEach((f) => f(e)), wait = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));
  let messages = [{ id: 1, text: 'a' }], redraws = 0, seen = 0; const told = new Set(), out = {};
  const make = () => keepChat({ store: { on: (f) => { told.add(f); return () => told.delete(f); } }, read: () => ({ open: true, sendOpen: true, messages }), sync: async () => {}, seen: () => { seen++; }, redraw: () => { redraws++; box = newBox(); document.activeElement = null; make(); }, every: 1e6 });
  make(); await wait();
  const comes = (id) => { messages = [...messages, { id, text: 'm' + id }]; [...told].forEach((f) => f()); };
  const at = () => [box.value, box.selectionStart, box.selectionEnd, box.selectionDirection, document.activeElement === box];
  Object.assign(box, { value: 'สวัสดีครับร้าน', selectionStart: 6, selectionEnd: 6, scrollTop: 12 }); document.activeElement = box;
  comes(2); out.cursor = at(); out.scroll = box.scrollTop;
  box.setSelectionRange(2, 9, 'backward'); comes(3); out.picked = at();
  document.activeElement = null; comes(4); out.elsewhere = at();
  document.activeElement = box; const n = redraws, writing = box; fire('compositionstart', { type: 'compositionstart', target: box }); comes(5); out.during = [redraws - n, box === writing];
  box.value += 'かな'; box.setSelectionRange(3, 3, 'none'); fire('compositionend', { type: 'compositionend', target: box }); await wait(); out.after = [redraws - n, ...at().slice(0, 3)];
  out.seen = seen > 0; const s0 = seen; document.visibilityState = 'hidden'; comes(6); out.hidden = seen - s0; out.listeners = heard.compositionstart.size;
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let out;
before(async () => { out = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

test('the cursor and what is picked stay where they were', () => {
  assert.deepEqual(out.cursor, ['สวัสดีครับร้าน', 6, 6, 'none', true]); assert.equal(out.scroll, 12);
  assert.deepEqual(out.picked, ['สวัสดีครับร้าน', 2, 9, 'backward', true]);
  assert.equal(out.elsewhere[4], false, 'the keyboard is not taken from where it is');
});
test('nothing is drawn while a word is being put together, and it is once the word is done', () => {
  assert.deepEqual(out.during, [0, true]); assert.deepEqual(out.after, [1, 'สวัสดีครับร้านかな', 3, 3]);
});
test('what is looked at is read, and not while the tab is hidden; nothing keeps listening', () => assert.deepEqual([out.seen, out.hidden, out.listeners], [true, 0, 1]));
