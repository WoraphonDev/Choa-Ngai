import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { calmNumbers } from './wheel.js';

/* what the browser does with a turn of the wheel: the listeners first, then the box being typed in steps, unless it is read-only */
const doc = { activeElement: null }, page = new EventTarget(), heard = [];
calmNumbers({ addEventListener: (type, fn, options) => { heard.push([type, options]); page.addEventListener(type, fn); } });
const input = (x = {}) => ({ tagName: 'INPUT', type: 'number', value: '12000', readOnly: false, ownerDocument: doc, ...x });
const turn = (box) => { const e = new Event('wheel', { cancelable: true }); Object.defineProperty(e, 'target', { value: box }); page.dispatchEvent(e); if (box === doc.activeElement && box.type === 'number' && !box.readOnly) box.value = String(Number(box.value) - 1); return e; };

test('the box being typed in keeps its number, its focus and its state, and the page still scrolls (รล-20)', async () => {
  const box = input(); doc.activeElement = box;
  for (let i = 0; i < 5; i++) assert.equal(turn(box).defaultPrevented, false);
  assert.equal(box.value, '12000'); await sleep(5);
  assert.deepEqual([box.readOnly, box.value, doc.activeElement === box], [false, '12000', true]);
  turn(box); await sleep(5); assert.deepEqual([box.value, box.readOnly], ['12000', false]);
  assert.deepEqual(heard[0], ['wheel', { capture: true, passive: true }]);
});

test('a key pressed while the wheel still turns is not lost', () => {
  const box = input(); doc.activeElement = box; turn(box); assert.equal(box.readOnly, true);
  page.dispatchEvent(new Event('keydown')); assert.deepEqual([box.readOnly, box.value], [false, '12000']);
  turn(box); assert.equal(box.value, '12000');
});

test('the wheel on a second box before the timer of the first leaves neither read-only', async () => {
  const a = input(), b = input({ value: '2000' }); doc.activeElement = a; turn(a); doc.activeElement = b; turn(b);
  assert.deepEqual([a.readOnly, b.readOnly], [false, true]); await sleep(5);
  assert.deepEqual([a.readOnly, b.readOnly, a.value, b.value], [false, false, '12000', '2000']);
});

test('a read-only box stays read-only; other boxes and other fields are left alone', async () => {
  const fixed = input({ readOnly: true }); doc.activeElement = fixed; turn(fixed); await sleep(5); assert.equal(fixed.readOnly, true);
  doc.activeElement = null; const idle = input(); turn(idle); assert.equal(idle.readOnly, false);
  const range = input({ type: 'range' }); doc.activeElement = range; turn(range); assert.equal(range.readOnly, false);
});

test('all three apps load it, through the shell they share', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('./apps/shell.js'), /import '\.\.\/wheel\.js';/);
  for (const app of ['customer', 'partner', 'admin']) assert.match(read(`./apps/${app}/main.js`), /from '\.\.\/shell\.js'/, app);
});
